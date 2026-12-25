'use strict';
/* World Engine (v4): the 3D object library (every icon the writer may name, built from primitives in
   the video's palette and finish) and the worlds the videos happen in. Nothing is loaded from disk. */

/* ------------------------------------------------------------------------------------------ objects */
W3.OBJ = {};
(() => {
  const V2 = (x, y) => new THREE.Vector2(x, y);
  const mesh = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); return m; };
  const box = (w, h, d, r = 0.06) => W3.rbox(w, h, d, r);
  const cyl = (rt, rb, h, s = 32) => new THREE.CylinderGeometry(rt, rb, h, s);
  const sph = (r, s = 32) => new THREE.SphereGeometry(r, s, Math.max(8, s / 2));
  const tor = (R, r, arc = Math.PI * 2, s = 48) => new THREE.TorusGeometry(R, r, 12, s, arc);
  const ext = (shape, d, bev = 0.04) => { const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev * 0.8, bevelSegments: 3, curveSegments: 10 }); g.center(); return g; };
  const poly = pts => new THREE.Shape(pts.map(([x, y]) => V2(x, y)));
  const star = (n, r0, r1) => poly(Array.from({ length: n * 2 }, (_, i) => { const a = Math.PI / 2 + i * Math.PI / n, r = i % 2 ? r1 : r0; return [Math.cos(a) * r, Math.sin(a) * r]; }));
  const heart = () => { const s = new THREE.Shape(); s.moveTo(0, -0.9); s.bezierCurveTo(-0.2, -0.65, -1, -0.2, -1, 0.3); s.bezierCurveTo(-1, 0.85, -0.35, 1.05, 0, 0.55); s.bezierCurveTo(0.35, 1.05, 1, 0.85, 1, 0.3); s.bezierCurveTo(1, -0.2, 0.2, -0.65, 0, -0.9); return s; };
  const check = () => poly([[-0.9, 0.05], [-0.55, 0.4], [-0.25, 0.1], [0.55, 0.9], [0.9, 0.55], [-0.25, -0.6]]);
  const bolt = () => poly([[0.15, 1], [-0.65, -0.1], [-0.05, -0.1], [-0.3, -1], [0.65, 0.2], [0.05, 0.2], [0.35, 1]]);
  const shieldShape = () => { const s = new THREE.Shape(); s.moveTo(0, 1); s.bezierCurveTo(0.45, 0.82, 0.75, 0.82, 0.9, 0.8); s.bezierCurveTo(0.9, 0.0, 0.7, -0.6, 0, -1); s.bezierCurveTo(-0.7, -0.6, -0.9, 0.0, -0.9, 0.8); s.bezierCurveTo(-0.75, 0.82, -0.45, 0.82, 0, 1); return s; };
  const triR = () => { const s = new THREE.Shape(), r = 0.16; const P = [[0, 1], [0.95, -0.72], [-0.95, -0.72]]; s.moveTo(P[0][0], P[0][1] - r); for (let i = 0; i < 3; i++) { const [x1, y1] = P[(i + 1) % 3]; const [x0, y0] = P[i]; s.lineTo(lerp(x0, x1, 0.85), lerp(y0, y1, 0.85)); const [x2, y2] = P[(i + 2) % 3]; s.quadraticCurveTo(x1, y1, lerp(x1, x2, 0.15), lerp(y1, y2, 0.15)); } return s; };
  const gearShape = (n = 10) => { const pts = []; for (let i = 0; i < n * 4; i++) { const a = i * Math.PI * 2 / (n * 4), r = (i % 4 < 2) ? 1 : 0.78; pts.push([Math.cos(a) * r, Math.sin(a) * r]); } const s = poly(pts); const h = new THREE.Path(); h.absarc(0, 0, 0.32, 0, Math.PI * 2, true); s.holes.push(h); return s; };
  const arrowShape = () => poly([[-0.25, -0.9], [0.25, -0.9], [0.25, 0.1], [0.6, 0.1], [0, 0.9], [-0.6, 0.1], [-0.25, 0.1]]);
  const moon = () => { const s = new THREE.Shape(); s.absarc(0, 0, 1, 0.9, Math.PI * 2 - 0.9, false); s.absarc(0.55, 0, 0.78, Math.PI * 2 - 1.35, 1.35, true); return s; };
  /* a generic screen: a gradient with a few UI blocks */
  const screenTex = (pal, kind = 'ui') => W3.canvasTex(256, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, pal.a1); gr.addColorStop(1, pal.a2);
    g.fillStyle = '#0c1220'; g.fillRect(0, 0, w, h); g.globalAlpha = 0.9; g.fillStyle = gr; g.fillRect(0, 0, w, h * 0.32); g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.85)';
    if (kind === 'ui') for (let i = 0; i < 5; i++) { g.beginPath(); g.roundRect(20, h * 0.38 + i * 58, w - 40, 42, 12); g.fill(); g.globalAlpha = 0.55 - i * 0.07; }
    g.globalAlpha = 1;
  });
  const B = {};
  /* each builder returns a Group about 1-2 units across; W3.obj() normalises the size */
  B.phone = (M, P, o = {}) => { const g = new THREE.Group(); g.add(mesh(box(1, 2, 0.12, 0.14), M.get('#1b1f2a', 'dark')));
    const scr = mesh(new THREE.PlaneGeometry(0.9, 1.86), new THREE.MeshBasicMaterial({ map: o.screen || screenTex(P), toneMapped: false }), 0, 0, 0.066); scr.name = 'screen'; g.add(scr);
    g.add(mesh(cyl(0.035, 0.035, 0.02, 16), M.get('#0a0c12', 'dark'), 0, 0.86, 0.07, Math.PI / 2)); return g; };
  B.screen = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2.2, 1.35, 0.08, 0.05), M.get('#1b1f2a', 'dark'), 0, 0.5));
    g.add(mesh(new THREE.PlaneGeometry(2.08, 1.23), new THREE.MeshBasicMaterial({ map: screenTex(P), toneMapped: false }), 0, 0.5, 0.045));
    g.add(mesh(cyl(0.06, 0.08, 0.6), M.get('#c8ced8', 'metal'), 0, -0.3)); g.add(mesh(box(0.8, 0.06, 0.45, 0.02), M.get('#c8ced8', 'metal'), 0, -0.6)); return g; };
  B.laptop = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 0.08, 1.35, 0.04), M.get('#c8ced8', 'metal'), 0, -0.5));
    const lid = new THREE.Group(); lid.position.set(0, -0.46, -0.66); lid.rotation.x = -0.28;
    lid.add(mesh(box(2, 1.3, 0.06, 0.04), M.get('#c8ced8', 'metal'), 0, 0.65)); lid.add(mesh(new THREE.PlaneGeometry(1.86, 1.16), new THREE.MeshBasicMaterial({ map: screenTex(P), toneMapped: false }), 0, 0.65, 0.032)); g.add(lid);
    g.add(mesh(new THREE.PlaneGeometry(1.6, 0.7), M.get('#20242e', 'dark'), 0, -0.455, 0.05, -Math.PI / 2)); return g; };
  B.wifi = (M, P) => { const g = new THREE.Group(); [0.45, 0.85, 1.25].forEach((R, i) => g.add(mesh(tor(R, 0.1, Math.PI / 2, 32), M.get(i === 2 ? P.a1 : P.a2), 0, -0.6, 0, 0, 0, Math.PI / 4)));
    g.add(mesh(sph(0.16), M.get(P.a3), 0, -0.6)); return g; };
  B.signal = (M, P) => { const g = new THREE.Group(); [0.4, 0.75, 1.1, 1.45].forEach((h, i) => g.add(mesh(box(0.3, h, 0.3, 0.05), M.get(i < 3 ? P.a1 : P.a2), -0.6 + i * 0.4, -0.7 + h / 2))); return g; };
  B.bluetooth = B.signal;
  B.lock = (M, P, o = {}) => { const g = new THREE.Group(); g.add(mesh(box(1.4, 1.1, 0.5, 0.14), M.get(P.a1), 0, -0.35));
    const sh = new THREE.Group(); sh.position.y = 0.2; sh.name = 'shackle';
    sh.add(mesh(tor(0.42, 0.11, Math.PI, 32), M.get('#c8ced8', 'metal'), 0, 0.35)); sh.add(mesh(cyl(0.11, 0.11, 0.4), M.get('#c8ced8', 'metal'), -0.42, 0.15)); sh.add(mesh(cyl(0.11, 0.11, 0.4), M.get('#c8ced8', 'metal'), 0.42, 0.15)); g.add(sh);
    if (o.open) { sh.position.y = 0.55; sh.rotation.y = 0.9; }
    g.add(mesh(cyl(0.11, 0.11, 0.1, 20), M.get('#151821', 'dark'), 0, -0.25, 0.25, Math.PI / 2)); g.add(mesh(box(0.08, 0.28, 0.1, 0.02), M.get('#151821', 'dark'), 0, -0.45, 0.26)); return g; };
  B.unlock = (M, P) => B.lock(M, P, { open: true });
  B.key = (M, P) => { const g = new THREE.Group(), m = M.get(P.a3, 'metal'); g.add(mesh(tor(0.38, 0.12), m, -0.75, 0)); g.add(mesh(cyl(0.09, 0.09, 1.3), m, 0.25, 0, 0, 0, 0, Math.PI / 2));
    g.add(mesh(box(0.12, 0.3, 0.12, 0.02), m, 0.65, -0.17)); g.add(mesh(box(0.12, 0.22, 0.12, 0.02), m, 0.4, -0.13)); return g; };
  B.chip = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.6, 1.6, 0.2, 0.06), M.get('#1d2230', 'dark')));
    const pin = M.get('#d4af37', 'metal'); for (let i = 0; i < 6; i++) { const p = -0.62 + i * 0.25; g.add(mesh(box(0.1, 0.3, 0.05, 0.01), pin, p, 0.92)); g.add(mesh(box(0.1, 0.3, 0.05, 0.01), pin, p, -0.92)); g.add(mesh(box(0.3, 0.1, 0.05, 0.01), pin, 0.92, p)); g.add(mesh(box(0.3, 0.1, 0.05, 0.01), pin, -0.92, p)); }
    g.add(mesh(box(0.8, 0.8, 0.08, 0.04), M.get(P.glow, 'glow'), 0, 0, 0.12)); return g; };
  B.memory = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2.2, 0.7, 0.06, 0.02), M.get('#0f5132'))); for (let i = 0; i < 4; i++) g.add(mesh(box(0.38, 0.4, 0.06, 0.02), M.get('#1b1f2a', 'dark'), -0.75 + i * 0.5, 0.05, 0.05));
    for (let i = 0; i < 16; i++) g.add(mesh(box(0.07, 0.12, 0.07, 0.005), M.get('#d4af37', 'metal'), -1.0 + i * 0.133, -0.36)); return g; };
  B.cloud = (M, P) => { const g = new THREE.Group(), m = M.get(P.light ? '#ffffff' : '#e8eefc'); [[-0.6, -0.1, 0.5], [0, 0.15, 0.7], [0.6, -0.05, 0.55], [0.25, -0.25, 0.5], [-0.3, -0.25, 0.45]].forEach(([x, y, r]) => g.add(mesh(sph(r), m, x, y))); g.scale.z = 0.7; return g; };
  B.battery = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.9, 0.95, 0.5, 0.16), M.get('#e8eaf0', 'glass', { opacity: 0.45 }))); g.add(mesh(box(0.14, 0.4, 0.3, 0.04), M.get('#c8ced8', 'metal'), 1.02, 0));
    for (let i = 0; i < 3; i++) g.add(mesh(box(0.42, 0.66, 0.32, 0.05), M.get(P.a3 || '#4ade80', 'glow'), -0.6 + i * 0.52, 0)); return g; };
  B.globe = (M, P) => { const g = new THREE.Group(); g.add(mesh(sph(1, 48), M.get(P.a1)));
    const line = M.get(P.glow, 'glow'); for (let i = -2; i <= 2; i++) { const r = Math.cos(i * 0.5); g.add(mesh(tor(r * 1.005, 0.012, Math.PI * 2, 64), line, 0, Math.sin(i * 0.5), 0, Math.PI / 2)); }
    for (let i = 0; i < 4; i++) g.add(mesh(tor(1.005, 0.012, Math.PI * 2, 64), line, 0, 0, 0, 0, i * Math.PI / 4)); g.rotation.z = 0.35; return g; };
  B.satellite = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(0.6, 0.6, 0.9, 0.06), M.get('#d4af37', 'metal'))); const pan = M.get(P.a1, 'dark');
    g.add(mesh(box(1.3, 0.05, 0.6, 0.02), pan, -1.05, 0)); g.add(mesh(box(1.3, 0.05, 0.6, 0.02), pan, 1.05, 0)); g.add(mesh(cyl(0.3, 0.05, 0.25, 24), M.get('#e8eaf0'), 0, 0.42, 0)); return g; };
  B.brain = (M, P) => { const g = new THREE.Group(), m = M.get(P.a2); [-0.42, 0.42].forEach(x => { const h = mesh(sph(0.72, 32), m, x, 0); h.scale.set(0.85, 0.82, 1.05); g.add(h); });
    const gv = M.get(W3.shade(P.a2, -0.35).getStyle(), 'dark'); for (let i = 0; i < 6; i++) g.add(mesh(tor(0.38 + (i % 3) * 0.12, 0.035, Math.PI * 1.2, 24), gv, i < 3 ? -0.45 : 0.45, 0.1 + (i % 3) * 0.12 - 0.2, 0.55, 0, 0, i * 0.8)); return g; };
  B.ai = (M, P) => { const g = B.chip(M, P); g.add(B.sparkle(M, P).translateZ(0.35).translateY(0)); g.children[g.children.length - 1].scale.setScalar(0.45); return g; };
  B.robot = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.3, 1.0, 1.0, 0.25), M.get('#e8eaf0'), 0, 0.35)); g.add(mesh(box(1.0, 0.45, 0.05, 0.12), M.get('#151821', 'dark'), 0, 0.38, 0.5));
    g.add(mesh(sph(0.1), M.get(P.glow, 'glow'), -0.22, 0.38, 0.53)); g.add(mesh(sph(0.1), M.get(P.glow, 'glow'), 0.22, 0.38, 0.53));
    g.add(mesh(cyl(0.03, 0.03, 0.35), M.get('#c8ced8', 'metal'), 0, 1.0)); g.add(mesh(sph(0.09), M.get(P.a2, 'glow'), 0, 1.2)); g.add(mesh(box(0.9, 0.7, 0.7, 0.2), M.get(P.a1), 0, -0.55)); return g; };
  B.camera = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.8, 1.1, 0.7, 0.15), M.get('#1b1f2a', 'dark'))); g.add(mesh(cyl(0.42, 0.45, 0.4, 40), M.get('#c8ced8', 'metal'), 0, 0, 0.5, Math.PI / 2));
    g.add(mesh(cyl(0.3, 0.3, 0.42, 40), M.get(P.a1, 'glass', { opacity: 0.7 }), 0, 0, 0.52, Math.PI / 2)); g.add(mesh(box(0.4, 0.2, 0.2, 0.04), M.get(P.a2), -0.55, 0.65)); return g; };
  B.image = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 1.5, 0.12, 0.06), M.get('#e8eaf0')));
    g.add(mesh(new THREE.PlaneGeometry(1.8, 1.3), M.get(P.sky[1], 'screen'), 0, 0, 0.065)); g.add(mesh(ext(poly([[-0.9, -0.65], [-0.2, 0.25], [0.3, -0.25], [0.9, -0.65]]), 0.05, 0), M.get(P.a1), 0, -0.05, 0.1)); g.add(mesh(sph(0.16), M.get(P.a3, 'glow'), 0.5, 0.35, 0.1)); return g; };
  B.mic = (M, P) => { const g = new THREE.Group(); g.add(mesh(new THREE.CapsuleGeometry(0.38, 0.6, 8, 24), M.get('#c8ced8', 'metal'), 0, 0.45)); g.add(mesh(tor(0.55, 0.05, Math.PI, 32), M.get('#1b1f2a', 'dark'), 0, 0.3, 0, 0, 0, Math.PI));
    g.add(mesh(cyl(0.05, 0.05, 0.6), M.get('#1b1f2a', 'dark'), 0, -0.55)); g.add(mesh(cyl(0.4, 0.4, 0.06, 32), M.get('#1b1f2a', 'dark'), 0, -0.85)); return g; };
  B.shield = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(shieldShape(), 0.3, 0.08), M.get(P.a1)));
    const c = mesh(ext(check(), 0.12, 0.03), M.get('#ffffff'), 0, 0, 0.22); c.scale.setScalar(0.5); g.add(c); return g; };
  B.warning = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(triR(), 0.3, 0.08), M.get(P.a3 === '#facc15' ? '#facc15' : '#fbbf24')));
    g.add(mesh(box(0.14, 0.62, 0.12, 0.05), M.get('#151821', 'dark'), 0, 0.02, 0.24)); g.add(mesh(sph(0.09), M.get('#151821', 'dark'), 0, -0.45, 0.24)); return g; };
  B.search = (M, P) => { const g = new THREE.Group(); g.add(mesh(tor(0.62, 0.13, Math.PI * 2, 48), M.get(P.a1), -0.2, 0.2)); g.add(mesh(cyl(0.6, 0.6, 0.04, 40), M.get('#ffffff', 'glass', { opacity: 0.35 }), -0.2, 0.2, 0, Math.PI / 2));
    g.add(mesh(new THREE.CapsuleGeometry(0.13, 0.7, 6, 16), M.get('#1b1f2a', 'dark'), 0.48, -0.5, 0, 0, 0, Math.PI / 4)); return g; };
  B.chat = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 1.25, 0.35, 0.4), M.get(P.a1))); g.add(mesh(new THREE.ConeGeometry(0.22, 0.45, 16), M.get(P.a1), -0.6, -0.72, 0, 0, 0, 0.5));
    [-0.45, 0, 0.45].forEach(x => g.add(mesh(sph(0.13), M.get('#ffffff'), x, 0, 0.2))); return g; };
  B.code = (M, P) => { const g = new THREE.Group(), m = M.get(P.a1); const br = poly([[-0.2, 0.7], [-0.75, 0], [-0.2, -0.7], [-0.05, -0.55], [-0.45, 0], [-0.05, 0.55]]);
    g.add(mesh(ext(br, 0.25, 0.05), m, -0.45, 0)); const r = mesh(ext(br, 0.25, 0.05), m, 0.45, 0, 0, 0, Math.PI); g.add(r); g.add(mesh(box(0.14, 1.5, 0.25, 0.05), M.get(P.a2), 0, 0, 0, 0, 0, -0.35)); return g; };
  B.database = (M, P) => { const g = new THREE.Group(); [0.6, 0, -0.6].forEach((y, i) => { g.add(mesh(cyl(0.9, 0.9, 0.48, 48), M.get(i === 0 ? P.a1 : P.a2), 0, y)); g.add(mesh(tor(0.9, 0.035, Math.PI * 2, 48), M.get(P.glow, 'glow'), 0, y + 0.24, 0, Math.PI / 2)); }); return g; };
  B.server = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.3, 2.1, 1, 0.06), M.get('#1b1f2a', 'dark'))); for (let i = 0; i < 5; i++) { g.add(mesh(box(1.1, 0.28, 0.05, 0.03), M.get('#2a3142', 'dark'), 0, 0.8 - i * 0.4, 0.51));
      g.add(mesh(sph(0.045, 12), M.get(i % 2 ? P.a1 : '#4ade80', 'glow'), 0.4, 0.8 - i * 0.4, 0.55)); } return g; };
  B.router = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 0.42, 1.1, 0.12), M.get('#e8eaf0'))); [-0.7, 0.7].forEach(x => g.add(mesh(cyl(0.05, 0.06, 1.1), M.get('#1b1f2a', 'dark'), x, 0.7, -0.4, 0.15)));
    for (let i = 0; i < 4; i++) g.add(mesh(sph(0.05, 12), M.get(i < 3 ? P.a1 : P.a2, 'glow'), -0.5 + i * 0.3, 0.05, 0.56)); return g; };
  B.user = (M, P) => { const g = new THREE.Group(); g.add(mesh(sph(0.42), M.get(P.a2), 0, 0.55)); g.add(mesh(new THREE.CapsuleGeometry(0.5, 0.5, 8, 24), M.get(P.a1), 0, -0.45)); return g; };
  B.users = (M, P) => { const g = new THREE.Group(); [[-0.75, -0.1, 0.8], [0.75, -0.1, 0.8], [0, 0, 1]].forEach(([x, z, s]) => { const u = B.user(M, P); u.position.set(x, 0, z - 0.4); u.scale.setScalar(s); g.add(u); }); return g; };
  B.eye = (M, P) => { const g = new THREE.Group(); const e = mesh(sph(0.95, 48), M.get('#f5f7fb')); e.scale.z = 0.7; g.add(e); g.add(mesh(cyl(0.42, 0.42, 0.06, 40), M.get(P.a1), 0, 0, 0.66, Math.PI / 2)); g.add(mesh(cyl(0.2, 0.2, 0.08, 32), M.get('#0b0d12', 'dark'), 0, 0, 0.7, Math.PI / 2)); return g; };
  B.bolt = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(bolt(), 0.3, 0.06), M.get(P.a3))); return g; };
  B.lightning = B.bolt;
  B.clock = (M, P) => { const g = new THREE.Group(); g.add(mesh(cyl(1, 1, 0.25, 48), M.get('#f5f7fb'), 0, 0, 0, Math.PI / 2)); g.add(mesh(tor(1, 0.09, Math.PI * 2, 48), M.get(P.a1)));
    const h = new THREE.Group(); h.name = 'hands'; h.position.z = 0.16; h.add(mesh(box(0.08, 0.55, 0.04, 0.02), M.get('#151821', 'dark'), 0, 0.25)); const m2 = mesh(box(0.06, 0.8, 0.04, 0.02), M.get(P.a2), 0, 0.38); const mm = new THREE.Group(); mm.add(m2); mm.rotation.z = -2.2; h.add(mm); g.add(h); return g; };
  B.check = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(check(), 0.3, 0.06), M.get('#22c55e'))); return g; };
  B.cross = (M, P) => { const g = new THREE.Group(), m = M.get('#ef4444'); g.add(mesh(box(0.38, 1.8, 0.32, 0.1), m, 0, 0, 0, 0, 0, Math.PI / 4)); g.add(mesh(box(0.38, 1.8, 0.32, 0.1), m, 0, 0, 0, 0, 0, -Math.PI / 4)); return g; };
  B.star = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(star(5, 1, 0.45), 0.3, 0.06), M.get(P.a3))); return g; };
  B.gear = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(gearShape(), 0.3, 0.04), M.get('#c8ced8', 'metal'))); return g; };
  B.pin = (M, P) => { const g = new THREE.Group(); g.add(mesh(sph(0.65), M.get(P.a2), 0, 0.45)); g.add(mesh(new THREE.ConeGeometry(0.42, 1.05, 32), M.get(P.a2), 0, -0.4, 0, Math.PI)); g.add(mesh(sph(0.25), M.get('#ffffff'), 0, 0.5, 0.45)); return g; };
  B.file = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.4, 1.8, 0.1, 0.04), M.get('#f5f7fb'))); for (let i = 0; i < 5; i++) g.add(mesh(box(i === 0 ? 0.6 : 1.0, 0.09, 0.03, 0.01), M.get(i === 0 ? P.a1 : '#9aa3b5'), i === 0 ? -0.2 : 0, 0.55 - i * 0.28, 0.06)); return g; };
  B.zip = (M, P) => { const g = B.file(M, P); for (let i = 0; i < 6; i++) g.add(mesh(box(0.18, 0.1, 0.04, 0.01), M.get('#c8ced8', 'metal'), i % 2 ? 0.08 : -0.08, 0.75 - i * 0.15, 0.08)); return g; };
  B.mail = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 1.3, 0.22, 0.06), M.get('#f5f7fb'))); g.add(mesh(ext(poly([[-1, 0.65], [1, 0.65], [0, -0.1]]), 0.03, 0.01), M.get(P.a1), 0, 0.28, 0.13)); return g; };
  B.bug = (M, P) => { const g = new THREE.Group(); const b = mesh(sph(0.7, 32), M.get('#22c55e'), 0, -0.1); b.scale.set(0.8, 1, 0.6); g.add(b); g.add(mesh(sph(0.35), M.get('#14532d', 'dark'), 0, 0.72));
    for (let i = 0; i < 3; i++) [-1, 1].forEach(s => g.add(mesh(cyl(0.04, 0.04, 0.7), M.get('#14532d', 'dark'), s * 0.65, 0.25 - i * 0.35, 0, 0, 0, s * (Math.PI / 2 - 0.3)))); return g; };
  B.speaker = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.1, 1.6, 0.8, 0.12), M.get('#1b1f2a', 'dark'))); g.add(mesh(cyl(0.38, 0.38, 0.1, 40), M.get(P.a1), 0, -0.25, 0.4, Math.PI / 2)); g.add(mesh(cyl(0.18, 0.18, 0.1, 32), M.get(P.a2), 0, 0.45, 0.4, Math.PI / 2));
    [0.35, 0.6].forEach(R => g.add(mesh(tor(R, 0.04, Math.PI / 2, 24), M.get(P.glow, 'glow'), 0.85, -0.25, 0.2, 0, 0, -Math.PI / 4))); return g; };
  B.link = (M, P) => { const g = new THREE.Group(), m = M.get('#c8ced8', 'metal'); const a = mesh(tor(0.5, 0.12, Math.PI * 2, 32), m, -0.35, 0); a.scale.x = 1.4; g.add(a); const b = mesh(tor(0.5, 0.12, Math.PI * 2, 32), M.get(P.a1, 'metal'), 0.35, 0, 0, Math.PI / 2); b.scale.x = 1.4; g.add(b); return g; };
  B.fingerprint = (M, P) => { const g = new THREE.Group(); for (let i = 0; i < 5; i++) g.add(mesh(tor(0.25 + i * 0.18, 0.04, Math.PI * (1.2 + (i % 2) * 0.3), 32), M.get(P.a1, i % 2 ? 'body' : 'glow'), 0, 0, 0, 0, 0, -0.2 + i * 0.15)); return g; };
  B.sparkle = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(star(4, 1, 0.28), 0.25, 0.05), M.get(P.a3))); const s2 = mesh(ext(star(4, 1, 0.28), 0.2, 0.04), M.get(P.a1), 0.85, 0.75); s2.scale.setScalar(0.38); g.add(s2); return g; };
  B.download = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(arrowShape(), 0.3, 0.05), M.get(P.a1), 0, 0.25, 0, 0, 0, Math.PI)); g.add(mesh(box(1.6, 0.2, 0.4, 0.08), M.get(P.a2), 0, -0.85)); return g; };
  B.upload = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(arrowShape(), 0.3, 0.05), M.get(P.a1), 0, 0.25)); g.add(mesh(box(1.6, 0.2, 0.4, 0.08), M.get(P.a2), 0, -0.85)); return g; };
  B.bulb = (M, P) => { const g = new THREE.Group(); g.add(mesh(sph(0.75, 40), M.get(P.a3, 'glow'), 0, 0.35)); g.add(mesh(cyl(0.38, 0.32, 0.5, 32), M.get('#c8ced8', 'metal'), 0, -0.6)); g.add(mesh(cyl(0.2, 0.15, 0.15, 24), M.get('#1b1f2a', 'dark'), 0, -0.92)); return g; };
  B.disk = (M, P) => { const g = new THREE.Group(); g.add(mesh(cyl(1, 1, 0.06, 64), M.get('#d8dde6', 'metal'), 0, 0, 0, Math.PI / 2)); g.add(mesh(cyl(0.18, 0.18, 0.08, 24), M.get('#1b1f2a', 'dark'), 0, 0, 0, Math.PI / 2)); g.add(mesh(tor(0.6, 0.02, Math.PI * 2, 48), M.get(P.a1, 'glow'), 0, 0, 0.04)); return g; };
  B.play = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.8, 1.3, 0.25, 0.3), M.get('#ef4444'))); g.add(mesh(ext(poly([[-0.25, 0.35], [0.4, 0], [-0.25, -0.35]]), 0.08, 0.02), M.get('#ffffff'), 0.05, 0, 0.16)); return g; };
  B.headphones = (M, P) => { const g = new THREE.Group(); g.add(mesh(tor(0.85, 0.08, Math.PI, 40), M.get('#1b1f2a', 'dark'), 0, 0.1)); [-0.85, 0.85].forEach(x => g.add(mesh(box(0.35, 0.7, 0.55, 0.15), M.get(P.a1), x, -0.2))); return g; };
  B.sun = (M, P) => { const g = new THREE.Group(); g.add(mesh(sph(0.6, 40), M.get('#fbbf24', 'glow'))); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; g.add(mesh(new THREE.ConeGeometry(0.1, 0.35, 12), M.get('#f59e0b'), Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0, 0, 0, a - Math.PI / 2)); } return g; };
  B.moon = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(moon(), 0.35, 0.06), M.get('#fde68a'))); return g; };
  B.heart = (M, P) => { const g = new THREE.Group(); g.add(mesh(ext(heart(), 0.35, 0.08), M.get('#f43f5e'))); return g; };
  B.hash = (M, P) => { const g = new THREE.Group(), m = M.get(P.a1); [-0.3, 0.3].forEach(x => g.add(mesh(box(0.2, 1.8, 0.25, 0.06), m, x, 0, 0, 0, 0, -0.15))); [-0.3, 0.3].forEach(y => g.add(mesh(box(1.8, 0.2, 0.25, 0.06), m, 0, y))); return g; };
  B.trash = (M, P) => { const g = new THREE.Group(); g.add(mesh(cyl(0.6, 0.5, 1.4, 32), M.get('#9aa3b5', 'metal'), 0, -0.2)); g.add(mesh(cyl(0.68, 0.68, 0.1, 32), M.get('#6b7280', 'metal'), 0, 0.55)); g.add(mesh(box(0.35, 0.1, 0.1, 0.03), M.get('#6b7280', 'metal'), 0, 0.65)); return g; };
  B.target = (M, P) => { const g = new THREE.Group(); [1, 0.7, 0.4].forEach((r, i) => g.add(mesh(cyl(r, r, 0.12 + i * 0.06, 48), M.get(i % 2 ? '#ffffff' : '#ef4444'), 0, 0, i * 0.04, Math.PI / 2))); g.add(mesh(cyl(0.035, 0.035, 1.4), M.get('#1b1f2a', 'dark'), 0.25, 0.25, 0.5, 1.0, 0, -0.6)); return g; };
  B.layers = (M, P) => { const g = new THREE.Group(); [P.a1, P.a2, P.a3].forEach((c, i) => { const s = mesh(box(1.6, 0.18, 1.6, 0.08), M.get(c), 0, -0.4 + i * 0.4); s.rotation.y = 0.3; g.add(s); }); return g; };
  /* things the writer may mention that are not icons */
  B.coin = (M, P) => { const g = new THREE.Group(); g.add(mesh(cyl(0.9, 0.9, 0.18, 48), M.get('#f5b301', 'metal'), 0, 0, 0, Math.PI / 2)); g.add(mesh(tor(0.72, 0.04, Math.PI * 2, 48), M.get('#d99a00', 'metal'), 0, 0, 0.1)); return g; };
  B.card = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2, 1.25, 0.06, 0.1), M.get(P.a1))); g.add(mesh(box(0.38, 0.3, 0.02, 0.04), M.get('#d4af37', 'metal'), -0.55, 0.12, 0.04)); g.add(mesh(box(1.4, 0.1, 0.02, 0.02), M.get('#ffffff'), 0, -0.3, 0.04)); return g; };
  B.wallet = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.8, 1.25, 0.4, 0.15), M.get('#7c4a1e'))); g.add(mesh(box(0.6, 0.4, 0.1, 0.1), M.get('#d4af37', 'metal'), 0.55, 0, 0.22)); return g; };
  B.rocket = (M, P) => { const g = new THREE.Group(); g.add(mesh(new THREE.CapsuleGeometry(0.4, 1.1, 8, 24), M.get('#f5f7fb'))); g.add(mesh(new THREE.ConeGeometry(0.4, 0.5, 24), M.get(P.a2), 0, 1.0)); g.add(mesh(sph(0.16), M.get(P.a1, 'glass', { opacity: 0.8 }), 0, 0.3, 0.36));
    [0, 2.1, 4.2].forEach(a => g.add(mesh(box(0.08, 0.5, 0.4, 0.03), M.get(P.a2), Math.cos(a) * 0.42, -0.6, Math.sin(a) * 0.42, 0, -a))); g.add(mesh(new THREE.ConeGeometry(0.25, 0.6, 16), M.get('#f97316', 'glow'), 0, -1.05, 0, Math.PI)); return g; };
  B.house = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(1.6, 1.1, 1.3, 0.05), M.get('#f5f7fb'), 0, -0.35)); const roof = mesh(new THREE.ConeGeometry(1.3, 0.8, 4), M.get(P.a2), 0, 0.6, 0, 0, Math.PI / 4); g.add(roof); g.add(mesh(box(0.35, 0.6, 0.05, 0.03), M.get(P.a1), 0, -0.6, 0.66)); return g; };
  B.car = (M, P) => { const g = new THREE.Group(); g.add(mesh(box(2.2, 0.55, 1.1, 0.2), M.get(P.a1), 0, -0.1)); g.add(mesh(box(1.2, 0.5, 1.0, 0.2), M.get(P.a1), -0.1, 0.4)); [-0.7, 0.7].forEach(x => [-0.55, 0.55].forEach(z => g.add(mesh(cyl(0.28, 0.28, 0.2, 24), M.get('#151821', 'dark'), x, -0.4, z, Math.PI / 2)))); return g; };
  B.trophy = (M, P) => { const g = new THREE.Group(), m = M.get('#f5b301', 'metal'); g.add(mesh(cyl(0.75, 0.35, 0.9, 40, 1), m, 0, 0.45)); [-1, 1].forEach(s => g.add(mesh(tor(0.3, 0.06, Math.PI, 24), m, s * 0.8, 0.5, 0, 0, 0, s * Math.PI / 2))); g.add(mesh(cyl(0.1, 0.12, 0.5), m, 0, -0.25)); g.add(mesh(box(0.9, 0.25, 0.6, 0.05), M.get('#1b1f2a', 'dark'), 0, -0.6)); return g; };
  B.question = (M, P) => { const g = new THREE.Group(); g.add(W3.text3d('?', 1.6, { fam: 'Montserrat-Black', face: M.get(P.a3), side: M.get(W3.shade(P.a3, -0.4).getStyle(), 'dark') })); return g; };
  B.bang = (M, P) => { const g = new THREE.Group(); g.add(W3.text3d('!', 1.6, { fam: 'Montserrat-Black', face: M.get(P.a2), side: M.get(W3.shade(P.a2, -0.4).getStyle(), 'dark') })); return g; };
  B.dollar = (M, P) => { const g = new THREE.Group(); g.add(W3.text3d('$', 1.6, { fam: 'Montserrat-Black', face: M.get('#22c55e'), side: M.get('#14532d', 'dark') })); return g; };
  B.hook = (M, P) => { const g = new THREE.Group(), m = M.get('#c8ced8', 'metal'); g.add(mesh(cyl(0.06, 0.06, 1.3), m, 0, 0.35)); g.add(mesh(tor(0.38, 0.06, Math.PI * 1.25, 32), m, 0.0, -0.32, 0, 0, 0, Math.PI * 0.95)); g.add(mesh(tor(0.12, 0.04, Math.PI * 2, 16), m, 0, 1.05)); return g; };
  B.tower = (M, P) => { const g = new THREE.Group(), m = M.get('#c8ced8', 'metal'); g.add(mesh(cyl(0.05, 0.35, 2.2, 4), m)); [0.45, 0.8, 1.15].forEach(R => g.add(mesh(tor(R, 0.04, Math.PI / 2, 24), M.get(P.glow, 'glow'), 0, 0.9, 0, 0, 0, Math.PI / 4))); return g; };
  B.bank = (M, P) => { const g = new THREE.Group(), m = M.get('#e8eaf0'); g.add(mesh(box(2, 0.2, 1, 0.04), m, 0, -0.8)); for (let i = 0; i < 4; i++) g.add(mesh(cyl(0.12, 0.12, 1.1, 20), m, -0.7 + i * 0.47, -0.15)); g.add(mesh(new THREE.ConeGeometry(1.3, 0.6, 3), M.get(P.a1), 0, 0.7, 0, 0, Math.PI / 2, 0)); return g; };
  B.badge = (M, P) => { const g = new THREE.Group(); g.add(mesh(cyl(0.95, 0.95, 0.25, 48), M.get(P.a1), 0, 0, 0, Math.PI / 2)); g.add(mesh(tor(0.95, 0.07, Math.PI * 2, 48), M.get(P.a3))); return g; };
  /* words in a card that suggest an object */
  W3.OBJ.KEYWORDS = [[/\b(phones?|apps?|texts?|sms|mobile|messages?)\b/, 'phone'], [/\b(laptops?|computers?|pcs?)\b/, 'laptop'],
    [/\b(scams?|fraud|fake|alerts?|warning|danger|risks?)\b/, 'warning'], [/\b(passwords?|locks?|locked|secure|encrypt\w*|private)\b/, 'lock'],
    [/\bkeys?\b/, 'key'], [/\b(wi-?fi|wireless|routers?)\b/, 'wifi'], [/\b(bluetooth|signals?|5g|4g|networks?)\b/, 'signal'],
    [/\b(ai|chatbots?|gpt|models?|agents?)\b/, 'sparkle'], [/\b(robots?|bots?)\b/, 'robot'], [/\b(brains?|think\w*|learn\w*)\b/, 'brain'],
    [/\b(money|pay\w*|banks?|cards?|fees?|prices?|costs?)\b|\$/, 'card'], [/\b(coins?|crypto|bitcoin)\b/, 'coin'],
    [/\b(clouds?|online|internet|web)\b/, 'cloud'], [/\b(battery|batteries|charg\w*|power)\b/, 'battery'],
    [/\b(cameras?|photos?|pictures?|images?)\b/, 'camera'], [/\b(e?mails?|inbox)\b/, 'mail'], [/\b(chats?|reply|talk\w*)\b/, 'chat'],
    [/\b(search\w*|google|find)\b/, 'search'], [/\b(code|program\w*|software|hack\w*)\b/, 'code'], [/\b(data|databases?|storage)\b/, 'database'],
    [/\bservers?\b/, 'server'], [/\b(chips?|processors?|cpus?|gpus?|transistors?)\b/, 'chip'],
    [/\b(satellites?|orbit\w*|space)\b/, 'satellite'], [/\b(globe|world|earth|countr\w*|gps|maps?|locations?)\b/, 'globe'],
    [/\b(time|clocks?|seconds?|minutes?|hours?)\b/, 'clock'], [/\b(eyes?|watch\w*|see|privacy|track\w*)\b/, 'eye'],
    [/\b(shields?|protect\w*|safe\w*)\b/, 'shield'], [/\b(bugs?|virus\w*|malware)\b/, 'bug'], [/\b(music|sound|audio|speakers?)\b/, 'speaker'],
    [/\b(headphones?|earbuds?)\b/, 'headphones'], [/\b(lights?|ideas?|bulbs?)\b/, 'bulb'], [/\b(rockets?|fast|speed|launch\w*)\b/, 'rocket'],
    [/\b(home|house)\b/, 'house'], [/\b(cars?|driv\w*)\b/, 'car'], [/\b(links?|urls?|click\w*)\b/, 'link'], [/\b(files?|documents?|pdf)\b/, 'file'],
    [/\b(stars?|ratings?|reviews?)\b/, 'star'], [/\b(hearts?|love|likes?)\b/, 'heart'], [/\b(troph\w*|win\w*|best)\b/, 'trophy'], [/\b(hooks?|phish\w*|bait)\b/, 'hook']];
  W3.OBJ.guess = (text, fb = 'sparkle') => { const s = String(text || '').toLowerCase(); for (const [re, n] of W3.OBJ.KEYWORDS) if (re.test(s)) return n; return fb; };
  W3.OBJ.B = B;
})();

/* an object by icon name, `size` units across, centred on its middle */
W3.obj = function (name, M, P, size = 1.6, o = {}) {
  const B = W3.OBJ.B;
  const fn = B[name] || B[{ image: 'image', screen: 'screen' }[name]] || B.badge;
  let g;
  try { g = fn(M, P, o); } catch (e) { g = B.badge(M, P); }
  const bx = new THREE.Box3().setFromObject(g), sz = new THREE.Vector3(), c = new THREE.Vector3();
  bx.getSize(sz); bx.getCenter(c);
  const k = size / Math.max(sz.x, sz.y, sz.z * 0.8, 1e-3);
  const wrap = new THREE.Group(); g.position.sub(c); wrap.add(g); wrap.scale.setScalar(k);
  wrap.userData.r = size / 2; wrap.userData.kind = name;
  return wrap;
};

/* ------------------------------------------------------------------------------------------- worlds
   Each world builds its environment along the camera path (x from x0 to x1) and may animate. */
W3.WORLDS = {};
(() => {
  const add = (sc, m) => { sc.add(m); return m; };
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };
  function sky(ctx, extra) { ctx.scene.background = W3.gradTex(ctx.P.sky[0], ctx.P.sky[1], extra); }
  function fog(ctx, near = 18, far = 75) { ctx.scene.fog = new THREE.Fog(new THREE.Color(ctx.P.fog), near, far); }
  function lights(ctx, o = {}) {
    const P = ctx.P, sc = ctx.scene;
    add(sc, new THREE.HemisphereLight(new THREE.Color(P.light ? '#ffffff' : P.sky[1]).lerp(new THREE.Color('#ffffff'), 0.4), new THREE.Color(P.floor), o.hemi ?? 1.1));
    const key = add(sc, new THREE.DirectionalLight(0xffffff, o.key ?? 2.2)); key.position.set(6, 12, 10);
    const rim = add(sc, new THREE.DirectionalLight(new THREE.Color(P.a1), o.rim ?? 1.6)); rim.position.set(-8, 5, -8);
    const fill = add(sc, new THREE.DirectionalLight(new THREE.Color(P.a2), o.fill ?? 0.7)); fill.position.set(-6, 2, 9);
    return { key, rim, fill };
  }
  /* a spot for decor that keeps clear of every set piece (and its framing) */
  function spot(ctx, zNear, zFar, pad = 7) {
    let x = 0, z = -zNear;
    for (let k = 0; k < 14; k++) {
      x = lerp(ctx.x0 - 15, ctx.x1 + 15, ctx.rnd()); z = -zNear - ctx.rnd() * (zFar - zNear);
      if ((ctx.path || []).every(p => Math.abs(x - p.x) > pad || z < p.z - 11)) break;
    }
    return [x, z];
  }
  function floor(ctx, mat, w = 400, d = 160) { const f = add(ctx.scene, new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat)); f.rotation.x = -Math.PI / 2; f.position.set((ctx.x0 + ctx.x1) / 2, ctx.floorY, 0); return f; }
  function dust(ctx, n = 900, size = 0.06, color) {
    const pos = new Float32Array(n * 3), r = ctx.rnd;
    for (let i = 0; i < n; i++) { pos[i * 3] = lerp(ctx.x0 - 20, ctx.x1 + 20, r()); pos[i * 3 + 1] = ctx.floorY + r() * 14; pos[i * 3 + 2] = (r() - 0.5) * 40; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const p = add(ctx.scene, new THREE.Points(g, new THREE.PointsMaterial({ size, color: new THREE.Color(color || ctx.P.glow), transparent: true, opacity: 0.7, depthWrite: false })));
    return p;
  }
  /* studio: a seamless backdrop, soft light, contact shadows */
  W3.WORLDS.studio = ctx => {
    sky(ctx); fog(ctx, 30, 110); lights(ctx, { hemi: 1.3 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: new THREE.Color(ctx.P.floor).lerp(new THREE.Color(ctx.P.sky[1]), 0.35), roughness: 0.55, metalness: 0.05, envMap: ctx.env, envMapIntensity: 0.4 }));
    const span = ctx.x1 - ctx.x0 + 140;
    const back = add(ctx.scene, new THREE.Mesh(new THREE.CylinderGeometry(span / 2, span / 2, 60, 96, 1, true), new THREE.MeshStandardMaterial({ color: new THREE.Color(ctx.P.sky[1]), roughness: 0.9, side: THREE.BackSide, fog: true })));
    back.position.set((ctx.x0 + ctx.x1) / 2, ctx.floorY + 29.9, 0);
    const d = dust(ctx, 500, 0.05);
    return { update: t => { d.rotation.y = t * 0.01; } };
  };
  /* neon: a glowing grid floor, a skyline of lit towers, a striped sun */
  W3.WORLDS.neon = ctx => {
    const P = ctx.P;
    sky(ctx, (g, w, h) => { const sg = g.createRadialGradient(w / 2, h * 0.92, 2, w / 2, h * 0.92, h * 0.5); sg.addColorStop(0, rgba(P.a2, 0.6)); sg.addColorStop(1, rgba(P.a2, 0)); g.fillStyle = sg; g.fillRect(0, 0, w, h); });
    fog(ctx, 16, 80); lights(ctx, { hemi: 0.7, key: 1.4, rim: 2.2 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: new THREE.Color(P.floor), roughness: 0.25, metalness: 0.6, envMap: ctx.env }));
    const grid = new THREE.GridHelper(400, 200, new THREE.Color(P.a1), new THREE.Color(P.a1)); grid.material.transparent = true; grid.material.opacity = 0.45; grid.material.toneMapped = false;
    grid.position.set((ctx.x0 + ctx.x1) / 2, ctx.floorY + 0.01, 0); add(ctx.scene, grid);
    const r = ctx.rnd, win = W3.canvasTex(64, 128, (g, w, h) => { g.fillStyle = '#05060c'; g.fillRect(0, 0, w, h); for (let y = 4; y < h; y += 10) for (let x = 4; x < w; x += 10) if (r() > 0.72) { g.fillStyle = r() > 0.5 ? P.a1 : P.a2; g.globalAlpha = 0.3 + r() * 0.35; g.fillRect(x, y, 5, 6); } g.globalAlpha = 1; });
    const towers = new THREE.Group(), tm = new THREE.MeshBasicMaterial({ map: win, color: new THREE.Color('#ffffff').multiplyScalar(0.8) });
    for (let x = ctx.x0 - 30; x < ctx.x1 + 30; x += 5 + r() * 6) {
      const h = 8 + r() * 26, w = 3 + r() * 5;
      towers.add(mesh(new THREE.BoxGeometry(w, h, w), tm, x, ctx.floorY + h / 2, -42 - r() * 20));
    }
    add(ctx.scene, W3.mergeStatic(towers));
    const sun = add(ctx.scene, new THREE.Mesh(new THREE.CircleGeometry(14, 48), new THREE.MeshBasicMaterial({ map: W3.canvasTex(256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, P.a3); gr.addColorStop(1, P.a2); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; for (let i = 0; i < 7; i++) g.fillRect(0, h * 0.55 + i * 16, w, 3 + i * 1.6); }), transparent: true, fog: false, toneMapped: false })));
    sun.position.set((ctx.x0 + ctx.x1) / 2, ctx.floorY + 9, -75);
    return { update: t => { grid.position.z = (t * 2.4) % 2; }, scrim: 0.72 };
  };
  /* space: stars, a ringed planet, drifting rocks */
  W3.WORLDS.space = ctx => {
    const P = ctx.P, r = ctx.rnd;
    ctx.scene.background = W3.gradTex('#010104', P.sky[0]); lights(ctx, { hemi: 0.5, key: 2.6, rim: 2.0 });
    const n = 2500, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const u = r() * 2 - 1, a = r() * Math.PI * 2, R = 90; pos[i * 3] = (ctx.x0 + ctx.x1) / 2 + Math.sqrt(1 - u * u) * Math.cos(a) * R; pos[i * 3 + 1] = u * R; pos[i * 3 + 2] = Math.sqrt(1 - u * u) * Math.sin(a) * R; }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    add(ctx.scene, new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.25, color: 0xffffff, fog: false })));
    const ptex = W3.canvasTex(256, 128, (g, w, h) => { for (let y = 0; y < h; y += 4) { g.fillStyle = rgba(r() > 0.5 ? P.a1 : P.a2, 0.4 + r() * 0.5); g.fillRect(0, y, w, 4); } });
    const planets = [];
    for (let i = 0, n = Math.max(2, Math.round((ctx.x1 - ctx.x0) / 70)); i < n; i++) {
      const R = 7 + r() * 9, p = add(ctx.scene, mesh(new THREE.SphereGeometry(R, 48, 24), new THREE.MeshStandardMaterial({ color: new THREE.Color(pick(r, [P.a1, P.a2, P.a3])).lerp(new THREE.Color('#888'), 0.35), roughness: 0.85, map: ptex }), lerp(ctx.x0, ctx.x1, (i + 0.5) / n) + (r() - 0.5) * 20, ctx.floorY + 34 + r() * 14, -130 - r() * 30));
      if (i % 2 === 0) { const ring = mesh(new THREE.RingGeometry(R * 1.3, R * 1.75, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.a3), transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })); ring.rotation.set(1.25, 0.2, 0.3); p.add(ring); }
      planets.push(p);
    }
    const planet = planets[0];
    const rm = new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.9, flatShading: true });
    const rocks = []; for (let i = 0; i < 26; i++) { const [x, z] = spot(ctx, 9, 34); const m = add(ctx.scene, mesh(new THREE.DodecahedronGeometry(0.3 + r() * 0.9, 0), rm, x, ctx.floorY + 1 + r() * 10, z)); rocks.push(m); }
    return { update: t => { planets.forEach((p, i) => { p.rotation.y = t * 0.04 * (i % 2 ? -1 : 1); }); rocks.forEach((m, i) => { m.rotation.x = t * 0.2 + i; m.rotation.y = t * 0.15 + i; }); }, scrim: 0.5 };
  };
  /* circuit: a printed-circuit floor whose traces light up */
  W3.WORLDS.circuit = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 18, 80); lights(ctx, { hemi: 0.8 });
    const tex = W3.canvasTex(512, 512, (g, w, h) => { g.fillStyle = P.floor; g.fillRect(0, 0, w, h); g.strokeStyle = rgba(P.a1, 0.55); g.lineWidth = 3;
      for (let i = 0; i < 60; i++) { let x = r() * w, y = r() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 4; k++) { if (r() > 0.5) x += (r() - 0.5) * 200; else y += (r() - 0.5) * 200; g.lineTo(x, y); } g.stroke(); g.fillStyle = rgba(P.a3, 0.8); g.beginPath(); g.arc(x, y, 5, 0, TAU); g.fill(); } });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(40, 16);
    const f = floor(ctx, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, metalness: 0.5, envMap: ctx.env, emissive: new THREE.Color(P.a1), emissiveIntensity: 0.25, emissiveMap: tex }));
    const chips = new THREE.Group();
    for (let i = 0; i < 30; i++) { const [x, z] = spot(ctx, 7, 37, 5); const c = W3.obj('chip', ctx.M, P, 1.5 + r() * 3); c.rotation.x = -Math.PI / 2; c.position.set(x, ctx.floorY + 0.15, z); chips.add(c); }
    add(ctx.scene, W3.mergeStatic(chips));
    return { update: t => { f.material.emissiveIntensity = 0.2 + 0.12 * Math.sin(t * 2.5); tex.offset.x = t * 0.02; } };
  };
  /* clay: pastel, soft, rounded shapes */
  W3.WORLDS.clay = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 28, 100); lights(ctx, { hemi: 1.6, key: 1.8, rim: 0.8, fill: 0.5 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: new THREE.Color(P.floor), roughness: 0.95 }));
    const cols = [P.a1, P.a2, P.a3, P.sky[1]];
    for (let i = 0; i < 40; i++) {
      const [x, z] = spot(ctx, 10, 38), s = 0.5 + r() * 2.5;
      const geo = [new THREE.SphereGeometry(s, 32, 16), new THREE.CapsuleGeometry(s * 0.5, s, 8, 16), new THREE.TorusGeometry(s * 0.7, s * 0.28, 16, 32), new THREE.ConeGeometry(s * 0.7, s * 1.6, 32)][i % 4];
      const m = add(ctx.scene, mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color(pick(r, cols)).lerp(new THREE.Color('#ffffff'), 0.35), roughness: 0.95 }), x, ctx.floorY + s * 0.8, z));
      m.rotation.set(r() * 3, r() * 3, 0);
      const b = W3.blob(s * 1.2, 0.25); b.position.set(x, ctx.floorY + 0.02, z); add(ctx.scene, b);
    }
    return { update: () => {} };
  };
  /* city: night blocks with lit windows and light trails */
  W3.WORLDS.city = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 14, 75); lights(ctx, { hemi: 0.6, key: 1.2, rim: 1.8 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: '#0a0c12', roughness: 0.35, metalness: 0.4, envMap: ctx.env }));
    const win = W3.canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#0b0d14'; g.fillRect(0, 0, w, h); for (let y = 6; y < h; y += 12) for (let x = 6; x < w; x += 12) if (r() > 0.7) { g.fillStyle = r() > 0.8 ? P.a1 : '#ffd9a0'; g.globalAlpha = 0.35 + r() * 0.35; g.fillRect(x, y, 6, 7); } g.globalAlpha = 1; });
    const blocks = new THREE.Group(), bm = new THREE.MeshBasicMaterial({ map: win });
    for (let row = 0; row < 3; row++) for (let x = ctx.x0 - 30; x < ctx.x1 + 30; x += 6 + r() * 5) {
      const h = 6 + r() * (14 + row * 10), w = 4 + r() * 3;
      blocks.add(mesh(new THREE.BoxGeometry(w, h, w), bm, x, ctx.floorY + h / 2, -20 - row * 14 - r() * 4));
    }
    add(ctx.scene, W3.mergeStatic(blocks));
    const trails = [];
    for (let i = 0; i < 18; i++) { const m = add(ctx.scene, mesh(new THREE.BoxGeometry(3 + r() * 4, 0.06, 0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(i % 2 ? '#ff4d4d' : '#fff3c4'), toneMapped: false }), 0, ctx.floorY + 0.15, -9 - (i % 3) * 0.8)); m.userData.v = (i % 2 ? -1 : 1) * (10 + r() * 14); m.userData.x0 = lerp(ctx.x0, ctx.x1, r()); trails.push(m); }
    const span = ctx.x1 - ctx.x0 + 60;
    return { update: t => trails.forEach(m => { m.position.x = ctx.x0 - 30 + ((m.userData.x0 - ctx.x0 + t * m.userData.v) % span + span) % span; }), scrim: 0.75 };
  };
  /* ocean: an undulating sea of data points */
  W3.WORLDS.ocean = ctx => {
    const P = ctx.P;
    sky(ctx); fog(ctx, 15, 70); lights(ctx, { hemi: 0.9 });
    const nx = 140, nz = 46, geo = new THREE.PlaneGeometry(ctx.x1 - ctx.x0 + 80, 70, nx - 1, nz - 1); geo.rotateX(-Math.PI / 2);
    const pts = add(ctx.scene, new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.12, color: new THREE.Color(P.glow), transparent: true, opacity: 0.85 })));
    pts.position.set((ctx.x0 + ctx.x1) / 2, ctx.floorY - 0.6, -18);
    const base = geo.attributes.position.array.slice();
    const fade = W3.canvasTex(4, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const glowPlane = add(ctx.scene, mesh(new THREE.PlaneGeometry(400, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.a1), map: fade, transparent: true, opacity: 0.16, fog: false }), (ctx.x0 + ctx.x1) / 2, ctx.floorY + 4, -60));
    glowPlane.material.depthWrite = false;
    return { update: t => { const a = geo.attributes.position.array; for (let i = 0; i < a.length; i += 3) a[i + 1] = Math.sin(base[i] * 0.25 + t * 1.2) * 0.6 + Math.cos(base[i + 2] * 0.3 + t) * 0.5; geo.attributes.position.needsUpdate = true; } };
  };
  /* sky: clouds and floating islands */
  W3.WORLDS.sky = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 30, 120); lights(ctx, { hemi: 1.5, key: 2.0, rim: 1.0 });
    const cm = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, transparent: true, opacity: 0.92 });
    const clouds = [];
    for (let i = 0; i < 26; i++) { const g = new THREE.Group(); for (let k = 0; k < 5; k++) g.add(mesh(new THREE.SphereGeometry(1 + r() * 1.5, 16, 10), cm, (k - 2) * 1.4, r() * 0.8, r() * 1.2)); g.position.set(lerp(ctx.x0 - 20, ctx.x1 + 20, r()), ctx.floorY - 4 + r() * 16, -14 - r() * 40); g.scale.setScalar(0.8 + r() * 1.6); add(ctx.scene, g); clouds.push(g); }
    for (let i = 0; i < 9; i++) { const g = new THREE.Group(); g.add(mesh(new THREE.ConeGeometry(2.6, 3.6, 7), new THREE.MeshStandardMaterial({ color: '#8b5e3c', roughness: 1, flatShading: true }), 0, -1.8, 0)); g.children[0].rotation.x = Math.PI;
      g.add(mesh(new THREE.CylinderGeometry(2.6, 2.6, 0.5, 7), new THREE.MeshStandardMaterial({ color: '#65c46e', roughness: 1, flatShading: true }), 0, 0.2, 0)); g.position.set(lerp(ctx.x0, ctx.x1, r()), ctx.floorY + 2 + r() * 8, -20 - r() * 25); add(ctx.scene, g); }
    return { update: t => clouds.forEach((g, i) => { g.position.x += Math.sin(t * 0.2 + i) * 0.002; }) };
  };
  /* crystal: a dark cave with glowing crystals */
  W3.WORLDS.crystal = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 14, 60); lights(ctx, { hemi: 0.5, key: 1.2, rim: 2.4 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: new THREE.Color(P.floor), roughness: 0.6, metalness: 0.3, envMap: ctx.env }));
    const mats = [P.a1, P.a2, P.a3].map(c => new THREE.MeshStandardMaterial({ color: new THREE.Color(c), emissive: new THREE.Color(c), emissiveIntensity: 0.6, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.9, flatShading: true }));
    const cave = new THREE.Group();
    for (let i = 0; i < 70; i++) {
      const h = 1 + r() * 6, [x, z] = spot(ctx, 9, 34);
      const m = mesh(new THREE.ConeGeometry(0.3 + r() * 0.8, h, 6), mats[i % 3], x, ctx.floorY + h / 2, z);
      m.rotation.z = (r() - 0.5) * 0.6; cave.add(m);
    }
    add(ctx.scene, W3.mergeStatic(cave));
    dust(ctx, 700, 0.07);
    return { update: t => mats.forEach((m, i) => { m.emissiveIntensity = 0.45 + 0.25 * Math.sin(t * 1.5 + i * 2.1); }) };
  };
  /* void: a gradient void with slow floating shapes */
  W3.WORLDS.void = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 20, 90); lights(ctx, { hemi: 1.0, rim: 2.0 });
    const geos = [new THREE.IcosahedronGeometry(1, 0), new THREE.TorusGeometry(1, 0.32, 16, 48), new THREE.OctahedronGeometry(1, 0), new THREE.TorusKnotGeometry(0.8, 0.24, 96, 12)];
    const shapes = [];
    for (let i = 0; i < 34; i++) { const [x, z] = spot(ctx, 10, 38); const m = add(ctx.scene, mesh(pick(r, geos), ctx.M.get(pick(r, [P.a1, P.a2, P.a3])), x, ctx.floorY + r() * 14, z)); m.scale.setScalar(0.4 + r() * 1.4); m.userData.s = r(); shapes.push(m); }
    return { update: t => shapes.forEach(m => { m.rotation.x = t * 0.3 + m.userData.s * 6; m.rotation.y = t * 0.2 + m.userData.s * 3; }) };
  };
  /* tunnel: glowing rings the camera flies through */
  W3.WORLDS.tunnel = ctx => {
    const P = ctx.P;
    ctx.scene.background = new THREE.Color(P.sky[0]); fog(ctx, 14, 70); lights(ctx, { hemi: 0.7, rim: 2.4 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: new THREE.Color(P.floor), roughness: 0.3, metalness: 0.6, envMap: ctx.env }));
    /* behind every set piece, a portal of glowing hexagons receding into the dark */
    const mats = [P.a1, P.a2].map(c => new THREE.MeshBasicMaterial({ color: new THREE.Color(c), toneMapped: false, transparent: true, opacity: 0.85 }));
    const portals = [];
    (ctx.path || []).forEach((p, k) => {
      const g = new THREE.Group();
      for (let j = 0; j < 7; j++) { const m = mesh(new THREE.TorusGeometry(7.5 + j * 0.6, 0.09, 6, 6), mats[j % 2], 0, 0, -j * 5); m.rotation.z = j * 0.18; g.add(m); }
      g.position.set(p.x, p.y + 0.5, p.z - 7); add(ctx.scene, g); portals.push(g);
    });
    return { update: t => portals.forEach((g, k) => { g.rotation.z = t * 0.12 * (k % 2 ? 1 : -1); mats.forEach((m, i) => { m.opacity = 0.65 + 0.3 * Math.sin(t * 2 + i * 1.6); }); }), scrim: 0.6 };
  };
  /* desk: a big warm desk top the set pieces stand on, with props */
  W3.WORLDS.desk = ctx => {
    const P = ctx.P, r = ctx.rnd;
    sky(ctx); fog(ctx, 30, 110); lights(ctx, { hemi: 1.4, key: 2.2, rim: 0.9 });
    floor(ctx, new THREE.MeshStandardMaterial({ color: P.light ? '#e8d5bd' : '#6b4630', roughness: 0.6, map: W3.canvasTex(512, 64, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x++) { g.fillStyle = `rgba(60,30,10,${0.06 + 0.12 * Math.sin(x * 0.12 + Math.sin(x * 0.02) * 4) ** 2})`; g.fillRect(x, 0, 1, h); } }) }));
    const props = ['phone', 'coin', 'clock', 'bulb', 'file', 'headphones', 'mail', 'battery'];
    const deco = new THREE.Group();
    for (let i = 0; i < 22; i++) { const [x, z] = spot(ctx, 9, 28); const o = W3.obj(pick(r, props), ctx.M, P, 1.2 + r() * 1.8); o.position.set(x, ctx.floorY + 0.8, z); o.rotation.y = r() * 6; deco.add(o); const b = W3.blob(1.2, 0.35); b.position.set(x, ctx.floorY + 0.01, z); deco.add(b); }
    add(ctx.scene, W3.mergeStatic(deco));
    return { update: () => {} };
  };
})();
W3.WORLD_NAMES = Object.keys(W3.WORLDS);
