'use strict';
/* Motion Engine v3 - real 3D (three.js r187, MIT, in motion/lib/three): device turntables, a textured
   Earth with pins and flight arcs, 3D bar charts and extruded 3D titles. One WebGL renderer per page
   (720 x 1280, scaled into the 1080 x 1920 layer) draws the beat's scene; labels are drawn in 2D on top
   so text stays sharp. Every object is placed from the beat's time alone (no state between frames).
   Without WebGL or three.js each scene falls back to its 2D cousin. */

const T3D = (() => {
  const S = { R: null, failed: false, cache: new Map(), err: '' };
  const W3 = 720, H3 = 1280;
  function envMap(THREE, r) {
    const sc = new THREE.Scene();
    const geo = new THREE.SphereGeometry(10, 32, 16), pos = geo.attributes.position, cols = [];
    for (let i = 0; i < pos.count; i++) { const y = pos.getY(i) / 10, v = 0.06 + 0.42 * Math.max(0, y) ** 1.5; cols.push(v, v, v * 1.08); }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    sc.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const panel = (x, y, z, w, h, k) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k), side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); sc.add(m);
    };
    panel(0, 6, 5, 9, 3, 4); panel(-7, 2, 3, 3, 7, 2.2); panel(7, 1, -2, 3, 6, 1.6); panel(0, -5, 6, 8, 1.5, 0.8);
    const pm = new THREE.PMREMGenerator(r), rt = pm.fromScene(sc, 0.035);
    pm.dispose();
    return rt.texture;
  }
  function get() {
    if (S.R || S.failed) return S.R;
    const THREE = window.THREE;
    if (!THREE) { S.failed = true; S.err = 'three.js not loaded'; return null; }
    try {
      const cv = document.createElement('canvas'); cv.width = W3; cv.height = H3;
      const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1); r.setSize(W3, H3, false); r.setClearColor(0x000000, 0);
      r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
      S.R = { THREE, r, cv, env: envMap(THREE, r) };
    } catch (e) { S.failed = true; S.R = null; S.err = String(e); }
    return S.R;
  }
  /* render the beat's scene into the layer; returns the scene state (true in the sound pass), or null.
     3D is rendered on a fixed 30 Hz time grid and reused in between (60 fps output, half the GL work);
     the 2D camera still moves every frame, so motion stays smooth. */
  function draw(c, kind, d, def) {
    const R = get();
    if (!R) return null;
    if (c.rec) return true;
    const key = `${c.beat.index}:${kind}`;
    let st = S.cache.get(key);
    if (!st) { st = def.build(R.THREE, R, c, d); S.cache.set(key, st); st.img = document.createElement('canvas'); st.img.width = W3; st.img.height = H3; st.tq = null; }
    const tq = MEASURING ? c.t : Math.floor(c.t * 30 + 1e-6) / 30;
    if (st.tq !== tq || MEASURING) {
      const tt = c.t; c.t = tq;
      def.update(R.THREE, st, c, d);
      c.t = tt;
      R.r.render(st.scene, st.cam);
      const ig = st.img.getContext('2d'); ig.clearRect(0, 0, W3, H3); ig.drawImage(R.cv, 0, 0);
      st.tq = MEASURING ? null : tq;
    }
    c.g.drawImage(st.img, 0, 0, W, H);
    return st;
  }
  /* a world point to layer pixels; z > 1 means behind the camera */
  function project(st, v) {
    const p = v.clone().project(st.cam);
    return [(p.x + 1) / 2 * W, (1 - p.y) / 2 * H, p.z];
  }
  function canvasTex(THREE, w, h, paint) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    paint(cv.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }
  function roundedShape(THREE, w, h, r) {
    const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
    s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }
  /* key + rim lights tinted by the theme */
  function lights(THREE, scene, th) {
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1c26, 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 4, 6); scene.add(key);
    const rim = new THREE.DirectionalLight(T3D.col3(th.accent), 2.4); rim.position.set(-5, 2, -4); scene.add(rim);
    const rim2 = new THREE.DirectionalLight(T3D.col3(th.accent2c), 1.4); rim2.position.set(5, -2, -3); scene.add(rim2);
  }
  /* a theme colour (hex or [r, g, b] 0-255) as a three.js colour, read as sRGB */
  const col3 = x => { const [r, g, b] = Array.isArray(x) ? x : hexRgb(x); return new window.THREE.Color().setRGB(r / 255, g / 255, b / 255, window.THREE.SRGBColorSpace); };
  /* world height (camera looking at y = 0) that shows at pixel row px */
  const W2Y = (px, dist, fov) => ((H / 2 - px) / H) * 2 * dist * Math.tan((fov * Math.PI) / 360);
  return { get, draw, project, canvasTex, roundedShape, lights, W2Y, col3, state: S };
})();

/* ---------- device3d: a phone, laptop, chip, server rack or satellite on a turntable ---------- */
function screenPaint(th, s, kind) {
  return (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, th.bg2); gr.addColorStop(1, th.bg1);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = rgba(th.accent, 0.9); g.fillRect(0, 0, w, h * 0.09);
    for (let i = 0; i < 4; i++) { g.fillStyle = rgba(th.text, 0.1); rr(g, w * 0.07, h * (0.58 + i * 0.09), w * 0.86, h * 0.065, 18); g.fill(); }
    const txt = String(s || '').toUpperCase();
    if (txt) {
      const size = Math.min(w * 0.22, fitSize(g, txt, th.head, w * 0.84, w * 0.3, 20));
      text(g, txt, w / 2, h * 0.36, { fam: th.head, size, color: th.text });
    } else icon(g, kind === 'laptop' ? 'code' : 'sparkle', w / 2, h * 0.36, w * 0.4, th.text, { lw: 8 });
  };
}
const DEV3D = {
  build(THREE, R, c, d) {
    const th = c.th, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 720 / 1280, 0.1, 100);
    scene.environment = R.env; T3D.lights(THREE, scene, th);
    const root = new THREE.Group(), g = new THREE.Group(); root.add(g); scene.add(root);
    const metal = new THREE.MeshPhysicalMaterial({ color: 0x1c2029, metalness: 0.75, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 });
    const kind = ['phone', 'laptop', 'chip', 'server', 'satellite'].includes(d.device) ? d.device : 'phone';
    if (kind === 'phone') {
      const body = new THREE.Mesh(new THREE.ExtrudeGeometry(T3D.roundedShape(THREE, 1.06, 2.2, 0.17), { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3, curveSegments: 12 }), metal);
      body.geometry.center(); g.add(body);
      const tex = T3D.canvasTex(THREE, 512, 1064, screenPaint(th, d.screen, kind));
      const scr = new THREE.Mesh(new THREE.ShapeGeometry(T3D.roundedShape(THREE, 0.98, 2.12, 0.13)), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      const uv = scr.geometry.attributes.uv, p = scr.geometry.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / 0.98 + 0.5, p.getY(i) / 2.12 + 0.5);
      scr.position.z = 0.072; g.add(scr);
      const bump = new THREE.Mesh(new THREE.ExtrudeGeometry(T3D.roundedShape(THREE, 0.42, 0.42, 0.1), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2 }), metal);
      bump.position.set(-0.24, 0.78, -0.12); g.add(bump);
      const glass = new THREE.MeshPhysicalMaterial({ color: 0x05070c, metalness: 0.2, roughness: 0.05, clearcoat: 1 });
      [[-0.33, 0.87], [-0.15, 0.87], [-0.33, 0.69]].forEach(([x, y]) => { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 24), glass); l.rotation.x = Math.PI / 2; l.position.set(x, y, -0.13); g.add(l); });
    } else if (kind === 'laptop') {
      const base = new THREE.Mesh(new THREE.ExtrudeGeometry(T3D.roundedShape(THREE, 2.6, 1.7, 0.1), { depth: 0.06, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 }), metal);
      base.geometry.center(); base.rotation.x = -Math.PI / 2; base.position.y = -0.55; g.add(base);
      const keys = T3D.canvasTex(THREE, 1024, 640, (gg, w, h) => { gg.fillStyle = '#12151c'; gg.fillRect(0, 0, w, h); gg.fillStyle = '#262b36'; for (let r = 0; r < 5; r++) for (let k = 0; k < 13; k++) { rr(gg, 40 + k * 73, 40 + r * 70, 62, 58, 8); gg.fill(); } rr(gg, 330, 420, 360, 170, 16); gg.fill(); });
      const kb = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5), new THREE.MeshStandardMaterial({ map: keys, roughness: 0.7 }));
      kb.rotation.x = -Math.PI / 2; kb.position.set(0, -0.515, 0); g.add(kb);
      const hinge = new THREE.Group(); hinge.position.set(0, -0.52, -0.84); g.add(hinge);
      const lid = new THREE.Mesh(new THREE.ExtrudeGeometry(T3D.roundedShape(THREE, 2.6, 1.65, 0.1), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2 }), metal);
      lid.geometry.center(); lid.position.set(0, 0.83, -0.02); hinge.add(lid);
      const tex = T3D.canvasTex(THREE, 1024, 640, screenPaint(th, d.screen, kind));
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.42, 1.48), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      scr.position.set(0, 0.83, 0.012); hinge.add(scr);
      hinge.rotation.x = -0.18; g.userData.hinge = hinge; g.position.y = 0.2; g.scale.setScalar(0.8);
    } else if (kind === 'chip') {
      const pcb = T3D.canvasTex(THREE, 1024, 1024, (gg, w, h) => {
        gg.fillStyle = '#0d2a22'; gg.fillRect(0, 0, w, h); gg.strokeStyle = '#d9b45a'; gg.lineWidth = 6; const r = rng(c.beat.seed);
        for (let i = 0; i < 46; i++) { const side = i % 4, k = 0.32 + 0.36 * r(); gg.beginPath(); const sx = side < 2 ? k * w : side === 2 ? 0.3 * w : 0.7 * w, sy = side < 2 ? (side ? 0.7 * h : 0.3 * h) : k * h; gg.moveTo(sx, sy); const ex = side < 2 ? sx + (r() - 0.5) * 200 : side === 2 ? 0 : w, ey = side < 2 ? (side ? h : 0) : sy + (r() - 0.5) * 200; gg.lineTo(side < 2 ? sx : (sx + ex) / 2, side < 2 ? (sy + ey) / 2 : sy); gg.lineTo(ex, ey); gg.stroke(); gg.beginPath(); gg.arc(ex, ey, 9, 0, TAU); gg.fillStyle = '#d9b45a'; gg.fill(); }
      });
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 2.6), [metal, metal, new THREE.MeshStandardMaterial({ map: pcb, roughness: 0.6, metalness: 0.2 }), metal, metal, metal]);
      g.add(board);
      const top = T3D.canvasTex(THREE, 512, 512, (gg, w, h) => { gg.fillStyle = '#15181f'; gg.fillRect(0, 0, w, h); gg.strokeStyle = rgba(th.accent, 0.8); gg.lineWidth = 8; rr(gg, 30, 30, w - 60, h - 60, 30); gg.stroke(); const s = String(d.screen || 'CPU').toUpperCase(); text(gg, s, w / 2, h / 2, { fam: th.head, size: fitSize(gg, s, th.head, w * 0.7, 170, 40), color: th.text }); });
      const pkg = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 1.3), [metal, metal, new THREE.MeshPhysicalMaterial({ map: top, roughness: 0.35, metalness: 0.4, clearcoat: 0.8 }), metal, metal, metal]);
      pkg.position.y = 0.13; g.add(pkg);
      const pin = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.04, 0.16), new THREE.MeshStandardMaterial({ color: 0xd9b45a, metalness: 1, roughness: 0.25 }), 64);
      const M4 = new THREE.Matrix4(); let k = 0;
      for (let side = 0; side < 4; side++) for (let i = 0; i < 16; i++) {
        const u = -0.56 + (i * 1.12) / 15, rot = side % 2 ? Math.PI / 2 : 0;
        const x = side === 0 ? u : side === 1 ? 0.72 : side === 2 ? u : -0.72, z = side === 0 ? 0.72 : side === 1 ? u : side === 2 ? -0.72 : u;
        M4.makeRotationY(rot).setPosition(x, 0.08, z); pin.setMatrixAt(k++, M4);
      }
      g.add(pin); g.rotation.x = 0.95; g.userData.spinAxis = 'y'; g.scale.setScalar(0.78);
    } else if (kind === 'server') {
      const rack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.5, 1.1), metal); g.add(rack);
      const face = T3D.canvasTex(THREE, 600, 1000, (gg, w, h) => { gg.fillStyle = '#0c0f15'; gg.fillRect(0, 0, w, h); for (let u = 0; u < 8; u++) { const y = 30 + u * 120; rr(gg, 24, y, w - 48, 104, 10); gg.fillStyle = '#1b2029'; gg.fill(); gg.fillStyle = '#2a303c'; for (let k = 0; k < 14; k++) gg.fillRect(60 + k * 22, y + 30, 12, 44); } });
      const fr = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.4), new THREE.MeshStandardMaterial({ map: face, roughness: 0.6, metalness: 0.3 }));
      fr.position.z = 0.551; g.add(fr);
      const leds = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.03, 0.01), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 24);
      const M4 = new THREE.Matrix4();
      for (let i = 0; i < 24; i++) { const u = Math.floor(i / 3), j = i % 3; M4.makeTranslation(0.42 + j * 0.09, 1.0 - u * 0.288, 0.556); leds.setMatrixAt(i, M4); leds.setColorAt(i, T3D.col3(th.accent)); }
      g.add(leds); g.userData.leds = leds;
    } else {
      const foil = new THREE.MeshStandardMaterial({ color: 0xf2c45c, metalness: 0.85, roughness: 0.3, emissive: 0x3a2600, envMapIntensity: 2 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.9), foil); g.add(body);
      const cells = T3D.canvasTex(THREE, 1024, 384, (gg, w, h) => { gg.fillStyle = '#0b1b3a'; gg.fillRect(0, 0, w, h); gg.strokeStyle = '#3e6fb0'; gg.lineWidth = 4; for (let x = 0; x <= w; x += 64) { gg.beginPath(); gg.moveTo(x, 0); gg.lineTo(x, h); gg.stroke(); } for (let y = 0; y <= h; y += 64) { gg.beginPath(); gg.moveTo(0, y); gg.lineTo(w, y); gg.stroke(); } });
      const panelM = new THREE.MeshStandardMaterial({ map: cells, metalness: 0.3, roughness: 0.3, emissive: 0x0a1a40, envMapIntensity: 1.6 });
      [-1, 1].forEach(sd => { const p = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.02, 0.62), [metal, metal, panelM, panelM, metal, metal]); p.position.x = sd * 1.25; g.add(p); const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.42, 8), metal); arm.rotation.z = Math.PI / 2; arm.position.x = sd * 0.56; g.add(arm); });
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.34, 32, 12, 0, TAU, 0, 1.1), new THREE.MeshStandardMaterial({ color: 0xe8ecf2, metalness: 0.3, roughness: 0.4, side: THREE.DoubleSide }));
      dish.rotation.x = Math.PI; dish.position.y = -0.58; g.add(dish);
      g.rotation.set(0.35, 0, 0.25); g.scale.setScalar(0.6);
    }
    g.traverse(o => { if (o.material && o.material.envMapIntensity !== undefined && o.material.envMapIntensity === 1) o.material.envMapIntensity = 1.2; });
    g.scale.multiplyScalar(kind === 'server' ? 0.78 : kind === 'phone' ? 0.9 : kind === 'laptop' ? 0.94 : 1);
    return { scene, cam, root, g, kind };
  },
  update(THREE, st, c, d) {
    const q = Ease.outCubic(clamp(c.t / 1.0)), tc = c.cue(d.cue, c.dur * 0.45), qp = Ease.inOutCubic(clamp((c.t - tc) / 0.9));
    const dist = lerp(10.2, 9.1, qp) + (1 - q) * 4;
    st.cam.position.set(Math.sin(c.t * 0.25) * 0.6, 0.35 + Math.sin(c.t * 0.3) * 0.15, dist);
    st.cam.lookAt(0, 0, 0);
    const yOff = T3D.W2Y(MID + 55, dist, 30);
    st.root.position.set(0, yOff + Math.sin(c.t * 1.4) * 0.05, 0);
    /* screens face the viewer: phones, laptops and racks sway around the front; chips and satellites turn */
    const spin = -0.55 + c.t * 0.42 + (1 - q) * 2.6, sway = -0.32 + Math.sin(c.t * 0.9) * 0.42 + (1 - q) * 2.6;
    if (st.g.userData.spinAxis === 'y') st.root.rotation.set(0, spin * 0.6, 0);
    else st.root.rotation.set(0.08 + Math.sin(c.t * 0.5) * 0.04, st.kind === 'satellite' ? spin : sway, 0);
    if (st.g.userData.hinge) st.g.userData.hinge.rotation.x = lerp(1.45, -0.2, Ease.outBack(clamp((c.t - 0.2) / 0.9)));
    if (st.g.userData.leds) {
      const L = st.g.userData.leds, col = new THREE.Color();
      for (let i = 0; i < 24; i++) { const on = hash01(i, Math.floor(c.t * 6 + i * 0.37)) > 0.35; col.set(on ? (i % 3 === 2 ? c.th.accent2c : c.th.accent) : '#203040'); L.setColorAt(i, col); }
      L.instanceColor.needsUpdate = true;
    }
  },
};
SCENES.device3d = (c, d) => {
  const kindFb = { chip: 'chip', satellite: 'globe' }[d.device];
  c.mark(0, 'whoosh_s');
  const st = T3D.draw(c, 'device3d', d, DEV3D);
  if (!st) return kindFb === 'chip' ? SCENES.chip(c, { core: d.screen || '', label: d.label || '', sub: d.sub || '' }) : kindFb === 'globe' ? SCENES.globe(c, { label: d.label || '', sub: d.sub || '' }) : SCENES.phone(c, { app: d.screen || '', lines: [], label: d.label || '', icon: 'chat' });
  if (d.label) { heading(c, d.label, TOP + 20, 0.3, { size: 80 }); c.mark(0.3, 'pop'); }
  if (d.sub) subText(c, d.sub, BOTTOM - 40, 0.7, { size: 46 });
};

/* ---------- globe3d: the Earth turns to the places named; pins rise, arcs fly between them ---------- */
function earthPaint(th) {
  return (g, w, h) => {
    const sea = g.createLinearGradient(0, 0, 0, h);
    sea.addColorStop(0, rgba(mixc(th.bg2, th.accent, 0.10))); sea.addColorStop(0.5, rgba(mixc(th.bg2, th.accent, 0.18))); sea.addColorStop(1, rgba(mixc(th.bg2, th.accent, 0.10)));
    g.fillStyle = sea; g.fillRect(0, 0, w, h);
    g.strokeStyle = rgba(th.text, 0.06); g.lineWidth = 2;
    for (let k = 1; k < 12; k++) { g.beginPath(); g.moveTo(k * w / 12, 0); g.lineTo(k * w / 12, h); g.stroke(); }
    for (let k = 1; k < 6; k++) { g.beginPath(); g.moveTo(0, k * h / 6); g.lineTo(w, k * h / 6); g.stroke(); }
    const Wd = worldData(); if (!Wd) return;
    for (const cn of Wd.countries) {
      g.beginPath();
      for (const ring of cn.r) ring.forEach(([lon, lat], i) => { const x = (lon + 180) / 360 * w, y = (90 - lat) / 180 * h; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.fillStyle = rgba(mixc(th.bg2, th.text, 0.55)); g.fill('evenodd');
      g.lineWidth = 1.5; g.strokeStyle = rgba(th.bg1, 0.7); g.stroke();
    }
  };
}
const GLOBE3D = {
  build(THREE, R, c, d) {
    const th = c.th, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 720 / 1280, 0.1, 100);
    scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const sun = new THREE.DirectionalLight(0xffffff, 2.6); sun.position.set(-4, 3, 5); scene.add(sun);
    const rim = new THREE.DirectionalLight(T3D.col3(th.accent), 1.6); rim.position.set(4, -1, -4); scene.add(rim);
    const root = new THREE.Group(); scene.add(root);
    const tex = T3D.canvasTex(THREE, 2048, 1024, earthPaint(th));
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.05 }));
    root.add(earth);
    const atm = new THREE.Mesh(new THREE.SphereGeometry(1.12, 64, 32), new THREE.ShaderMaterial({
      uniforms: { c: { value: T3D.col3(th.accent) } }, side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 c; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(clamp(1. - abs(dot(vN, vV)), 0., 1.), 2.2); gl_FragColor = vec4(c * f * 1.6, f); }',
    }));
    scene.add(atm);
    const places = (d.places || []).slice(0, 3).map(p => ({ ...p, at: findPlace(p.name) })).filter(p => p.at);
    const vec = (lat, lon, r = 1) => { const la = lat * D2R, lo = lon * D2R; return new THREE.Vector3(r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)); };
    const pins = places.map((p, i) => {
      const col = T3D.col3(i ? th.accent2c : th.accent), grp = new THREE.Group();
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 8), new THREE.MeshBasicMaterial({ color: col, toneMapped: false }));
      beam.position.y = 0.5; grp.add(beam);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: col, toneMapped: false })); grp.add(head);
      const n = vec(p.at.lat, p.at.lon); grp.position.copy(n); grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n.clone().normalize());
      root.add(grp);
      return { grp, beam, head, n, p };
    });
    const arcs = [];
    if (d.arcs && pins.length > 1) for (let i = 0; i < pins.length - 1; i++) {
      const a = pins[i].n, b = pins[i + 1].n, mid = a.clone().add(b).normalize().multiplyScalar(1 + 0.35 * a.distanceTo(b));
      const curve = new THREE.QuadraticBezierCurve3(a.clone().multiplyScalar(1.005), mid, b.clone().multiplyScalar(1.005));
      const geo = new THREE.TubeGeometry(curve, 64, 0.009, 8, false);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: T3D.col3(th.accent), toneMapped: false }));
      root.add(m); arcs.push({ m, n: geo.index.count, curve });
    }
    /* turn so the places face the camera */
    let target = new THREE.Vector3(0, 0.3, 1);
    if (pins.length) { target = pins.reduce((s, p) => s.add(p.n), new THREE.Vector3()).normalize(); }
    const lon = Math.atan2(target.x, target.z), lat = Math.asin(clamp(target.y, -1, 1));
    return { scene, cam, root, pins, arcs, lon, lat, earth };
  },
  update(THREE, st, c, d) {
    const q = Ease.outCubic(clamp(c.t / 1.3)), tz = c.cue(d.cue, c.dur * 0.35, 1.9), qz = Ease.inOutCubic(clamp((c.t - tz) / 1.2));
    const dist = lerp(7.6, st.pins.length ? 3.5 : 5.2, qz) + (1 - q) * 2;
    st.cam.position.set(0, 0, dist); st.cam.lookAt(0, 0, 0);
    st.root.position.y = T3D.W2Y(MID + 40, dist, 30);
    const spin = (1 - q) * 1.6 + Math.sin(c.t * 0.25) * 0.08 - (1 - qz) * 0.25;
    st.root.rotation.set(st.lat * qz * 0.9 + 0.15 * (1 - qz), -st.lon - spin, 0);
    st.pins.forEach((p, i) => {
      const t0 = tz + 0.8 + i * 0.35, k = Ease.outBack(clamp((c.t - t0) / 0.5));
      p.grp.visible = k > 0.001; p.beam.scale.y = Math.max(0.001, k * 0.35); p.beam.position.y = k * 0.175; p.head.position.y = k * 0.35;
    });
    st.arcs.forEach((a, i) => {
      const t0 = tz + 1.4 + i * 0.5, k = Ease.inOutCubic(clamp((c.t - t0) / 0.9));
      a.m.visible = k > 0; a.m.geometry.setDrawRange(0, Math.floor(a.n * k / 3) * 3);
    });
  },
};
SCENES.globe3d = (c, d) => {
  c.mark(0, 'whoosh_s');
  const st = T3D.draw(c, 'globe3d', d, GLOBE3D);
  if (!st) return SCENES.map(c, { title: d.label || '', countries: [], places: d.places || [], label: d.sub || '', cue: d.cue || '' });
  const tz = c.cue(d.cue, c.dur * 0.35, 1.9);
  (d.places || []).slice(0, 3).forEach((p, i) => {
    const t0 = tz + 0.8 + i * 0.35;
    c.mark(t0, 'pop');
    if (st === true) return;
    const pin = st.pins.find(x => x.p.name === p.name);
    if (!pin) return;
    const tip = pin.grp.localToWorld(new THREE.Vector3(0, pin.head.position.y, 0));
    const facing = tip.clone().sub(st.root.position).normalize().dot(st.cam.position.clone().sub(tip).normalize());
    const [x, y] = T3D.project(st, tip), ql = c.in(t0 + 0.3, 0.4, Ease.outBack, null);
    if (ql > 0 && facing > 0.1) {
      g2Pill(c, String(p.name).toUpperCase(), clamp(x, SAFE + 140, W - SAFE - 220), clamp(y - 60, TOP + 150, BOTTOM - 40), ql, i ? c.th.accent2c : c.th.accent);
    }
  });
  if (d.label) heading(c, d.label, TOP + 20, 0.2, { size: 80 });
  if (d.sub) subText(c, d.sub, BOTTOM - 30, tz + 1.2, { size: 46 });
};
function g2Pill(c, s, x, y, q, fill) {
  const g = c.g;
  g.save(); g.translate(x, y); g.scale(lerp(0.5, 1, q), lerp(0.5, 1, q));
  pill(g, c.th, 0, 0, s, { size: 40, fill, color: lum(fill) > 0.45 ? '#0B0E14' : '#ffffff', alpha: clamp(q * 1.5) });
  g.restore();
}

/* ---------- bars3d: glossy 3D columns rise in turn; the camera drifts around them ---------- */
const BARS3D = {
  build(THREE, R, c, d) {
    const th = c.th, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 720 / 1280, 0.1, 100);
    scene.environment = R.env; T3D.lights(THREE, scene, th);
    const root = new THREE.Group(); scene.add(root);
    const items = (d.items || []).slice(0, 5), n = Math.max(1, items.length), vmax = Math.max(1e-9, ...items.map(it => Math.abs(Number(it.value) || 0)));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 64), new THREE.MeshStandardMaterial({ color: T3D.col3(mixc(th.bg2, '#000000', 0.2)), roughness: 0.5, metalness: 0.3, transparent: true, opacity: 0.85 }));
    floor.rotation.x = -Math.PI / 2; root.add(floor);
    const grid = new THREE.GridHelper(6, 12, T3D.col3(th.accent), T3D.col3(th.muted)); grid.material.transparent = true; grid.material.opacity = 0.18; grid.position.y = 0.002; root.add(grid);
    const bars = items.map((it, i) => {
      const h = Math.max(0.05, 2.1 * Math.abs(Number(it.value) || 0) / vmax), col = T3D.col3(i % 2 ? th.accent2c : th.accent);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1, 0.68), new THREE.MeshStandardMaterial({ color: col, metalness: 0.2, roughness: 0.22 }));
      m.position.x = (i - (n - 1) / 2) * Math.min(1.0, 3.6 / n); root.add(m);
      return { m, h, it };
    });
    return { scene, cam, root, bars };
  },
  update(THREE, st, c, d) {
    const q = Ease.outCubic(clamp(c.t / 0.9)), az = lerp(-0.42, -0.12, Ease.inOutSine(clamp(c.t / c.dur))) + (1 - q) * 0.6;
    const dist = 10.6 - 0.6 * Ease.inOutSine(clamp(c.t / c.dur));
    st.cam.position.set(Math.sin(az) * dist, 2.6, Math.cos(az) * dist); st.cam.lookAt(0, 1.05, 0);
    st.root.position.y = T3D.W2Y(MID + 120, dist, 30);
    st.bars.forEach((b, i) => {
      const t0 = c.slot(b.it, i, st.bars.length, 0.4), k = Ease.outBack(clamp((c.t - t0) / 0.6));
      b.m.scale.y = Math.max(0.001, b.h * k); b.m.position.y = (b.h * k) / 2;
    });
  },
};
SCENES.bars3d = (c, d) => {
  const items = (d.items || []).slice(0, 5);
  items.forEach((it, i) => c.mark(c.slot(it, i, items.length, 0.4), 'pop'));
  const st = T3D.draw(c, 'bars3d', d, BARS3D);
  if (!st) return SCENES.bars(c, { title: d.title || '', items, note: d.note || '' });
  if (d.title) heading(c, d.title, TOP + 20, 0, { size: 76 });
  if (st !== true) st.bars.forEach((b, i) => {
    const t0 = c.slot(b.it, i, st.bars.length, 0.4), k = clamp((c.t - t0) / 0.6);
    if (k <= 0) return;
    const top = b.m.localToWorld(new THREE.Vector3(0, 0.5, 0)), base = b.m.localToWorld(new THREE.Vector3(0, -0.5, 0.31));
    const [tx, ty] = T3D.project(st, top), [bx, by] = T3D.project(st, base);
    const disp = String(b.it.display || b.it.value || '');
    text(c.g, disp, clamp(tx, SAFE + 80, 900), ty - 46, { fam: c.th.head, size: fitSize(c.g, disp, c.th.head, 200, 56, 26), color: c.th.text, alpha: clamp(k * 2) });
    const lab = String(b.it.label || '').toUpperCase();
    boxLabel(c.g, lab, clamp(bx, SAFE + 90, 880), by + 48, 160, { fam: c.th.body, size: 32, min: 20, color: c.th.muted });
  });
  if (d.note) footer(c, d.note, BOTTOM - 10, c.dur * 0.7);
};

/* ---------- text3d: a word as a solid 3D block; the camera swings around it ---------- */
const TEXT3D = {
  build(THREE, R, c, d) {
    const th = c.th, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 720 / 1280, 0.1, 100);
    const s = String(d.text || '').toUpperCase().slice(0, 14);
    const cvW = 2048, cvH = 640;
    const tex = T3D.canvasTex(THREE, cvW, cvH, (g, w, h) => { const size = Math.min(520, fitSize(g, s, th.head, w * 0.92, 520, 80)); text(g, s, w / 2, h / 2 + size * 0.04, { fam: th.head, size, color: '#ffffff' }); });
    const root = new THREE.Group(); scene.add(root);
    const pw = 1.72, ph = pw * cvH / cvW, layers = 24, depth = 0.2;
    const front = T3D.col3(th.text), side1 = T3D.col3(th.accent), side2 = T3D.col3(mixc(th.accent, '#000000', 0.7));
    for (let k = layers; k >= 0; k--) {
      const f = k / layers, col = k === 0 ? front : side1.clone().lerp(side2, f);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: tex, color: col, transparent: true, alphaTest: 0.45, toneMapped: false, side: THREE.DoubleSide }));
      m.position.z = -f * depth; root.add(m);
    }
    const glowTex = T3D.canvasTex(THREE, 256, 256, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, rgba(th.accent, 0.7)); gr.addColorStop(1, rgba(th.accent, 0)); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(pw * 1.5, pw * 1.5), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    halo.position.z = -depth - 0.4; root.add(halo);
    return { scene, cam, root, halo };
  },
  update(THREE, st, c, d) {
    const q = Ease.outExpo(clamp(c.t / 0.8)), tc = c.cue(d.cue, c.dur * 0.5), pk = bump(c.t - tc, 0.1);
    const yaw = lerp(-0.75, 0.32, Ease.inOutSine(clamp(c.t / c.dur))) + (1 - q) * 1.4, pitch = 0.18 + Math.sin(c.t * 0.6) * 0.05;
    const dist = 6.6 + (1 - q) * 6;
    st.cam.position.set(Math.sin(yaw) * dist, Math.sin(pitch) * dist, Math.cos(yaw) * dist); st.cam.lookAt(0, 0, 0);
    st.root.position.y = T3D.W2Y(MID - 30, dist, 30) * 0.9;
    const s = 1 + 0.08 * pk; st.root.scale.set(s, s, s); st.halo.visible = !MEASURING;
  },
};
SCENES.text3d = (c, d) => {
  c.mark(0, 'impact'); c.mark(c.cue(d.cue, c.dur * 0.5), 'hit');
  const st = T3D.draw(c, 'text3d', d, TEXT3D);
  if (!st) return SCENES.kinetic(c, { text: d.text || '', accent: d.text || '' });
  if (d.sub) subText(c, d.sub, MID + 330, 0.6, { size: 48 });
};
