'use strict';
/* World Engine (v4) core: palettes, materials, real extruded 3D text and geometry helpers. Every video
   is a 3D world (three.js, software-rendered in headless Chrome, 720 x 1280 scaled to 1080 x 1920);
   this file has no state of its own. three.js is read from window.THREE (an ES module that loads last). */

const W3 = { RW: 720, RH: 1280 };

/* palettes: sky top/bottom, fog, floor, accents a1-a3, text on dark (txt), ink (dark text), glow.
   light: true marks bright worlds (dark text on them). */
W3.PALETTES = {
  electric: { sky: ['#070b1f', '#1b2a66'], fog: '#0f1738', floor: '#0b1230', a1: '#38bdf8', a2: '#f472b6', a3: '#facc15', txt: '#ffffff', ink: '#0b1026', glow: '#7dd3fc' },
  sunset: { sky: ['#1d0b3a', '#b4325c'], fog: '#4a1745', floor: '#22102e', a1: '#ffb86b', a2: '#ff5e7e', a3: '#7afcff', txt: '#ffffff', ink: '#1d0b3a', glow: '#ffcf8a' },
  mint: { sky: ['#03201f', '#0b4f4a'], fog: '#0a3532', floor: '#06221f', a1: '#5eead4', a2: '#fde047', a3: '#f0abfc', txt: '#ffffff', ink: '#02201e', glow: '#99f6e4' },
  ember: { sky: ['#140606', '#4a1208'], fog: '#2a0b06', floor: '#1a0705', a1: '#ff7a3d', a2: '#ffd166', a3: '#5ad1ff', txt: '#ffffff', ink: '#160605', glow: '#ffae70' },
  royal: { sky: ['#0c0626', '#3b1a8a'], fog: '#1f1050', floor: '#120a33', a1: '#a78bfa', a2: '#34d399', a3: '#fbbf24', txt: '#ffffff', ink: '#0c0626', glow: '#c4b5fd' },
  ocean: { sky: ['#020b1a', '#0b3d6b'], fog: '#06223d', floor: '#041526', a1: '#22d3ee', a2: '#fb7185', a3: '#a3e635', txt: '#ffffff', ink: '#020b1a', glow: '#67e8f9' },
  noir: { sky: ['#050505', '#2a2a2e'], fog: '#151517', floor: '#0c0c0d', a1: '#ffd60a', a2: '#ff3b30', a3: '#e5e5ea', txt: '#ffffff', ink: '#050505', glow: '#ffe066' },
  forest: { sky: ['#03140c', '#174d2c'], fog: '#0b2c19', floor: '#06180e', a1: '#86efac', a2: '#fcd34d', a3: '#f9a8d4', txt: '#ffffff', ink: '#03140c', glow: '#bbf7d0' },
  candy: { sky: ['#ffd6e8', '#c7d2fe'], fog: '#e9d5ff', floor: '#f5e1ff', a1: '#ec4899', a2: '#6366f1', a3: '#14b8a6', txt: '#1e1b4b', ink: '#1e1b4b', glow: '#f472b6', light: true },
  paper: { sky: ['#fff7e6', '#ffe4c4'], fog: '#fde8cf', floor: '#fbe3c6', a1: '#ef4444', a2: '#2563eb', a3: '#16a34a', txt: '#1f2937', ink: '#1f2937', glow: '#f97316', light: true },
  arctic: { sky: ['#dff3ff', '#9cc9ef'], fog: '#cfe6f7', floor: '#e8f4fc', a1: '#0ea5e9', a2: '#f43f5e', a3: '#8b5cf6', txt: '#0b2545', ink: '#0b2545', glow: '#38bdf8', light: true },
  lava: { sky: ['#0d0202', '#3d0a0a'], fog: '#240606', floor: '#160303', a1: '#ff4d2e', a2: '#ffc300', a3: '#ff8fab', txt: '#ffffff', ink: '#0d0202', glow: '#ff7b54' },
  cyber: { sky: ['#06000f', '#2b0a4a'], fog: '#17062b', floor: '#0b0216', a1: '#00f5d4', a2: '#f15bb5', a3: '#fee440', txt: '#ffffff', ink: '#06000f', glow: '#00f5d4' },
  gold: { sky: ['#0a0804', '#3a2a0c'], fog: '#211807', floor: '#120d05', a1: '#fbbf24', a2: '#e5e7eb', a3: '#f87171', txt: '#ffffff', ink: '#0a0804', glow: '#fde68a' },
  aurora: { sky: ['#020617', '#134e4a'], fog: '#0b2a33', floor: '#03101a', a1: '#4ade80', a2: '#a78bfa', a3: '#f472b6', txt: '#ffffff', ink: '#020617', glow: '#86efac' },
  rose: { sky: ['#1a0610', '#5c1236'], fog: '#350a22', floor: '#1f0713', a1: '#fb7185', a2: '#fde68a', a3: '#93c5fd', txt: '#ffffff', ink: '#1a0610', glow: '#fda4af' },
  slate: { sky: ['#0f172a', '#334155'], fog: '#1e293b', floor: '#0f172a', a1: '#60a5fa', a2: '#f59e0b', a3: '#10b981', txt: '#ffffff', ink: '#0f172a', glow: '#93c5fd' },
  peach: { sky: ['#ffe5d9', '#ffcad4'], fog: '#ffd8cf', floor: '#ffe9e1', a1: '#e63946', a2: '#457b9d', a3: '#2a9d8f', txt: '#1d3557', ink: '#1d3557', glow: '#f4a261', light: true },
  matrix: { sky: ['#000a02', '#022b0d'], fog: '#011a07', floor: '#000d03', a1: '#39ff14', a2: '#00e5ff', a3: '#ffea00', txt: '#ffffff', ink: '#000a02', glow: '#7dff6b' },
  dusk: { sky: ['#1b1036', '#e2725b'], fog: '#5a2d4f', floor: '#1e1431', a1: '#ffd29d', a2: '#7bdff2', a3: '#ff8fa3', txt: '#ffffff', ink: '#1b1036', glow: '#ffd29d' },
};

W3.col = c => new THREE.Color(c);
/* a colour moved towards white (k > 0) or black (k < 0) */
W3.shade = (c, k) => { const x = new THREE.Color(c); return k >= 0 ? x.lerp(new THREE.Color('#ffffff'), k) : x.lerp(new THREE.Color('#000000'), -k); };

/* WCAG contrast of two colours, and a text colour moved towards white or black until it reads on every
   background given (at least `min`:1) */
W3.contrast = (a, b) => { const L = c => { const x = new THREE.Color(c), f = v => v; return 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b; }; const la = L(a), lb = L(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
W3.readable = (c, bgs, min = 3.4) => {
  const worst = col => Math.min(...bgs.map(b => W3.contrast(col, b)));
  if (worst(c) >= min) return c;
  const dark = bgs.reduce((s2, b) => s2 + new THREE.Color(b).getHSL({}).l, 0) / bgs.length > 0.5;
  for (let k = 0.15; k <= 1.001; k += 0.15) { const x = W3.shade(c, dark ? -k : k).getStyle(); if (worst(x) >= min) return '#' + new THREE.Color(x).getHexString(); }
  return dark ? '#111111' : '#ffffff';
};
/* a soft oval of the sky's colour behind a set piece, so busy worlds never fight the text */
W3._scrim = new Map();
W3.scrim = function (w, h, color, alpha) {
  const key = `${color}|${alpha}`;
  if (!W3._scrim.has(key)) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const g = cv.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128), c = new THREE.Color(color);
    const rgb = `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`;
    gr.addColorStop(0, `rgba(${rgb},${alpha})`); gr.addColorStop(0.55, `rgba(${rgb},${alpha * 0.75})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    W3._scrim.set(key, new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), W3._scrim.get(key));
  m.userData.noFit = true; m.renderOrder = -1;
  return m;
};

/* materials in one of five finishes, picked per video: gloss, clay, metal, toon, glass */
W3.Materials = class {
  constructor(finish, pal, env) {
    this.finish = finish; this.pal = pal; this.env = env; this.cache = new Map();
    const g = document.createElement('canvas'); g.width = 4; g.height = 1;
    const gx = g.getContext('2d'); ['#555', '#999', '#ddd', '#fff'].forEach((c, i) => { gx.fillStyle = c; gx.fillRect(i, 0, 1, 1); });
    this.toonRamp = new THREE.CanvasTexture(g); this.toonRamp.minFilter = this.toonRamp.magFilter = THREE.NearestFilter;
  }
  /* role: body (main colour), dark, light, metal, glow (emissive), screen, glass */
  get(color, role = 'body', o = {}) {
    const key = `${color}|${role}|${o.opacity ?? 1}|${o.side ?? 0}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const c = new THREE.Color(color), f = this.finish;
    let m;
    if (role === 'glow') m = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
    else if (role === 'screen') m = new THREE.MeshBasicMaterial({ color: c });
    else if (role === 'glass') m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.08, metalness: 0.1, transparent: true, opacity: o.opacity ?? 0.32, envMap: this.env, envMapIntensity: 1.6, depthWrite: false });
    else if (f === 'toon') m = new THREE.MeshToonMaterial({ color: c, gradientMap: this.toonRamp });
    else {
      const base = { gloss: [0.28, 0.08, 1.0], clay: [0.92, 0.0, 0.35], metal: [0.3, 0.85, 1.4], glass: [0.12, 0.15, 1.2] }[f] || [0.35, 0.1, 1];
      let [rough, metal, envI] = base;
      if (role === 'metal') { rough = 0.32; metal = 0.9; envI = 1.5; }
      if (role === 'dark') { rough = Math.max(rough, 0.45); metal = Math.min(metal, 0.4); }
      m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal, envMap: this.env, envMapIntensity: envI });
      if (f === 'glass' && role === 'body') { m.transparent = true; m.opacity = 0.82; }
    }
    if (o.opacity !== undefined && role !== 'glass') { m.transparent = true; m.opacity = o.opacity; }
    if (o.side) m.side = THREE.DoubleSide;
    this.cache.set(key, m);
    return m;
  }
};

/* --------------------------------------------------------------------------------------------- 3D text
   Real extruded letters: the text is drawn on a canvas, its outline traced (marching squares with
   sub-pixel edges), simplified, turned into THREE.Shapes with holes and extruded with a bevel. */
W3._shapeCache = new Map();
W3.textShapes = function (str, fam, px = 200) {
  const key = `${fam}|${px}|${str}`;
  if (W3._shapeCache.has(key)) return W3._shapeCache.get(key);
  const pad = Math.ceil(px * 0.25);
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  g.font = `${px}px "${fam}"`;
  const tw = Math.ceil(g.measureText(str).width);
  cv.width = Math.max(8, tw + 2 * pad); cv.height = Math.ceil(px * 1.5) + 2 * pad;
  g.font = `${px}px "${fam}"`; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff';
  const base = pad + px * 1.08;
  g.fillText(str, pad, base);
  const Wd = cv.width, Hd = cv.height, A = g.getImageData(0, 0, Wd, Hd).data;
  const a = (x, y) => (x < 0 || y < 0 || x >= Wd || y >= Hd) ? 0 : A[(y * Wd + x) * 4 + 3];
  const T = 128;
  /* edge points keyed by edge id; segments link them */
  const pts = new Map(), nbr = new Map();
  const ep = (k, x, y) => { if (!pts.has(k)) pts.set(k, [x, y]); return k; };
  const hp = (x, y) => { const a0 = a(x, y), a1 = a(x + 1, y), u = a1 === a0 ? 0.5 : (T - a0) / (a1 - a0); return ep(`h${x},${y}`, x + clamp(u), y); };
  const vp = (x, y) => { const a0 = a(x, y), a1 = a(x, y + 1), u = a1 === a0 ? 0.5 : (T - a0) / (a1 - a0); return ep(`v${x},${y}`, x, y + clamp(u)); };
  const link = (p, q) => { (nbr.get(p) || nbr.set(p, []).get(p)).push(q); (nbr.get(q) || nbr.set(q, []).get(q)).push(p); };
  for (let y = 0; y < Hd - 1; y++) for (let x = 0; x < Wd - 1; x++) {
    const tl = a(x, y) >= T, tr = a(x + 1, y) >= T, br = a(x + 1, y + 1) >= T, bl = a(x, y + 1) >= T;
    const idx = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
    if (idx === 0 || idx === 15) continue;
    const Tp = () => hp(x, y), Bp = () => hp(x, y + 1), Lp = () => vp(x, y), Rp = () => vp(x + 1, y);
    switch (idx) {
      case 1: case 14: link(Lp(), Bp()); break;
      case 2: case 13: link(Bp(), Rp()); break;
      case 3: case 12: link(Lp(), Rp()); break;
      case 4: case 11: link(Tp(), Rp()); break;
      case 6: case 9: link(Tp(), Bp()); break;
      case 7: case 8: link(Lp(), Tp()); break;
      case 5: link(Lp(), Tp()); link(Bp(), Rp()); break;
      case 10: link(Tp(), Rp()); link(Lp(), Bp()); break;
    }
  }
  /* walk the loops */
  const seen = new Set(), loops = [];
  for (const start of nbr.keys()) {
    if (seen.has(start)) continue;
    const loop = []; let prev = null, cur = start;
    for (let guard = 0; guard < 200000; guard++) {
      seen.add(cur); loop.push(pts.get(cur));
      const nx = (nbr.get(cur) || []).find(n => n !== prev && !seen.has(n));
      if (!nx) break;
      prev = cur; cur = nx;
    }
    if (loop.length >= 6) loops.push(loop);
  }
  /* simplify (Ramer-Douglas-Peucker on the closed loop) */
  const rdp = (P, eps) => {
    if (P.length < 4) return P;
    const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
    const st = [[0, P.length - 1]];
    while (st.length) {
      const [i0, i1] = st.pop(); let dm = 0, im = -1;
      const [x0, y0] = P[i0], [x1, y1] = P[i1], dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1e-9;
      for (let i = i0 + 1; i < i1; i++) { const d = Math.abs(dy * P[i][0] - dx * P[i][1] + x1 * y0 - y1 * x0) / L; if (d > dm) { dm = d; im = i; } }
      if (dm > eps && im > 0) { keep[im] = 1; st.push([i0, im], [im, i1]); }
    }
    return P.filter((_, i) => keep[i]);
  };
  const eps = px * 0.004;
  const polys = loops.map(L => { const h = Math.floor(L.length / 2); const s = rdp(L.slice(0, h + 1), eps).concat(rdp(L.slice(h), eps).slice(1)); return s.length >= 3 ? s : L; });
  const area = P => { let s = 0; for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length]; s += x0 * y1 - x1 * y0; } return s / 2; };
  const inside = (pt, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi + 1e-12) + xi)) c = !c; } return c; };
  /* depth = how many other loops contain it: even = outline, odd = hole */
  const info = polys.map((P, i) => ({ P, i, A: Math.abs(area(P)), depth: 0, parent: -1 }));
  info.forEach(p => {
    let best = -1, bestA = Infinity;
    info.forEach(q => { if (q !== p && q.A > p.A && inside(p.P[0], q.P)) { p.depth++; if (q.A < bestA) { bestA = q.A; best = q.i; } } });
    p.parent = best;
  });
  const toV = P => P.map(([x, y]) => new THREE.Vector2(x - pad, base - y));   /* y up, baseline at 0 */
  const shapes = [];
  const outers = info.filter(p => p.depth % 2 === 0 && p.A > px * px * 0.0004);
  outers.forEach(o => {
    let v = toV(o.P); if (THREE.ShapeUtils.isClockWise(v)) v = v.reverse();
    const s = new THREE.Shape(v);
    info.filter(h => h.depth % 2 === 1 && h.parent === o.i).forEach(h => {
      let hv = toV(h.P); if (!THREE.ShapeUtils.isClockWise(hv)) hv = hv.reverse();
      s.holes.push(new THREE.Path(hv));
    });
    shapes.push(s);
  });
  const out = { shapes, w: tw, ascent: px * 0.74 };
  W3._shapeCache.set(key, out);
  return out;
};

/* an extruded line of text, `h` world units tall (cap height), centred on the origin */
W3.text3d = function (str, h, o = {}) {
  const fam = o.fam || 'Montserrat-Black', px = 180;
  const { shapes, w, ascent } = W3.textShapes(String(str), fam, px);
  const s = h / ascent;
  const depth = (o.depth ?? 0.22) * px, bev = (o.bevel ?? 0.035) * px;
  const geo = new THREE.ExtrudeGeometry(shapes.length ? shapes : [new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1, 0), new THREE.Vector2(0, 1)])],
    { depth, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev * 0.7, bevelSegments: 2, curveSegments: 2, steps: 1 });
  geo.translate(-w / 2, -ascent / 2, -depth / 2);
  geo.scale(s, s, s);
  const mesh = new THREE.Mesh(geo, [o.face, o.side || o.face]);
  /* solid: extruded letters carry their own darker sides, which the contrast audit must not read as background */
  mesh.userData.text = { s: String(str), w: w * s, h: ascent * s, color: o.color || '#ffffff', solid: true };
  return mesh;
};

/* several lines of 3D text (array or "\n"), each line its own mesh so it can animate */
W3.textBlock = function (str, h, o = {}) {
  const lines = (Array.isArray(str) ? str : String(str).split('\n')).map(x => x.trim()).filter(Boolean);
  const g = new THREE.Group(), gap = h * (o.lead ?? 1.32);
  lines.forEach((ln, i) => {
    const m = W3.text3d(ln, h, o);
    m.position.y = ((lines.length - 1) / 2 - i) * gap;
    g.add(m);
  });
  g.userData.lines = g.children;
  return g;
};

/* the widest a block of text may be (world units) for a given cap height */
W3.textWidth = (str, h, fam) => { const r = W3.textShapes(String(str), fam || 'Montserrat-Black', 180); return r.w * h / r.ascent; };
/* the largest cap height <= hMax that keeps every line within maxW */
W3.fitH = (lines, hMax, maxW, fam) => Math.min(hMax, ...lines.map(l => hMax * maxW / Math.max(1e-6, W3.textWidth(l, hMax, fam))));

/* ---------------------------------------------------------------------------- flat labels (sharp text)
   For smaller text: the words drawn on a transparent canvas texture on a plane. */
W3.label = function (str, h0, o = {}) {
  const fam = o.fam || 'Poppins-SemiBold', px = 96, s = String(str);
  const cv = document.createElement('canvas'), g = cv.getContext('2d');
  g.font = `${px}px "${fam}"`;
  const tw = Math.max(1, Math.ceil(g.measureText(s).width)), padX = o.bg ? px * 0.55 : px * 0.12, padY = o.bg ? px * 0.32 : px * 0.1;
  cv.width = Math.min(4096, tw + 2 * padX); cv.height = Math.ceil(px * 1.25 + 2 * padY);
  g.font = `${px}px "${fam}"`; g.textBaseline = 'middle';
  if (o.bg) { g.fillStyle = o.bg; g.beginPath(); g.roundRect(0, 0, cv.width, cv.height, cv.height * 0.5 * (o.round ?? 1)); g.fill(); }
  g.fillStyle = o.color || '#ffffff';
  g.fillText(s, padX, cv.height / 2 + px * 0.04);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  /* h0 is a nominal size: the letters' cap height is 0.68 h0 */
  const cap = h0 * 0.68, k = cap / (px * 0.72), ww = cv.width * k, h = cv.height * k;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(ww, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  m.userData.text = { s, w: tw * k, h: cap, color: o.color || '#ffffff', bg: o.bg || null };
  m.userData.w = ww;
  return m;
};

/* -------------------------------------------------------------------------------------- geometry */
W3.rrect = function (w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
};
/* a box with rounded edges (front, back and sides), centred */
W3.rbox = function (w, h, d, r = 0.08) {
  const b = Math.min(r, d / 2 - 0.001, w / 4, h / 4);
  const geo = new THREE.ExtrudeGeometry(W3.rrect(w - 2 * b, h - 2 * b, r), { depth: Math.max(0.001, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: 6 });
  geo.translate(0, 0, -(d - 2 * b) / 2);
  return geo;
};
/* a soft round shadow for the floor (no shadow maps needed) */
W3._blob = null;
W3.blob = function (r, k = 0.55) {
  if (!W3._blob) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.9)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    W3._blob = new THREE.CanvasTexture(cv);
  }
  W3._blobM = W3._blobM || new Map();
  const key = Math.round(k * 100);
  if (!W3._blobM.has(key)) W3._blobM.set(key, new THREE.MeshBasicMaterial({ map: W3._blob, transparent: true, opacity: k, depthWrite: false }));
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2 * r, 2 * r), W3._blobM.get(key));
  m.rotation.x = -Math.PI / 2;
  return m;
};
/* a canvas texture painted once */
W3.canvasTex = function (w, h, paint) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  paint(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
};
/* a vertical gradient (sky) as a texture */
W3.gradTex = (c0, c1, extra) => W3.canvasTex(16, 512, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, c0); gr.addColorStop(1, c1);
  g.fillStyle = gr; g.fillRect(0, 0, w, h); if (extra) extra(g, w, h);
});
/* an environment map for reflections, tinted by the palette */
W3.envMap = function (r, pal) {
  const sc = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 16), pos = geo.attributes.position, cols = [];
  const top = new THREE.Color(pal.sky[1]).lerp(new THREE.Color('#ffffff'), 0.25), bot = new THREE.Color(pal.floor);
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i) / 10, c = bot.clone().lerp(top, clamp((y + 1) / 2) ** 1.3); cols.push(c.r, c.g, c.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  sc.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const panel = (x, y, z, w, h, c, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); sc.add(m);
  };
  panel(0, 6, 5, 9, 3, '#ffffff', 3.2); panel(-7, 2, 3, 3, 7, pal.a1, 1.6); panel(7, 1, -2, 3, 6, pal.a2, 1.4); panel(0, -5, 6, 8, 1.5, '#ffffff', 0.6);
  const pm = new THREE.PMREMGenerator(r), rt = pm.fromScene(sc, 0.04);
  pm.dispose();
  return rt.texture;
};
/* easing helpers for 3D animation */
W3.pop = (c, t0, dur = 0.5) => Ease.outBack(c.p(t0, dur));
W3.rise = (c, t0, dur = 0.6) => Ease.outCubic(c.p(t0, dur));
/* many static meshes in one draw call per material (world decor): the meshes' world transforms are
   baked in; returns a group to add to the scene in place of `root` */
W3.mergeStatic = function (root) {
  root.updateMatrixWorld(true);
  const byMat = new Map();
  root.traverse(o => {
    if (!o.isMesh || Array.isArray(o.material) || (o.userData && o.userData.keep)) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const k = o.material.uuid;
    if (!byMat.has(k)) byMat.set(k, { mat: o.material, geos: [] });
    byMat.get(k).geos.push(g);
  });
  const out = new THREE.Group();
  for (const { mat, geos } of byMat.values()) {
    const names = ['position', 'normal', 'uv'].filter(n => geos.every(g => g.attributes[n] && g.attributes[n].array.length));
    const total = geos.reduce((s, g) => s + g.attributes.position.count, 0), merged = new THREE.BufferGeometry();
    for (const n of names) {
      const size = geos[0].attributes[n].itemSize, arr = new Float32Array(total * size);
      let off = 0;
      for (const g of geos) { const a = g.attributes[n]; for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) arr[off++] = a.getComponent(i, c); }
      merged.setAttribute(n, new THREE.BufferAttribute(arr, size));
    }
    merged.computeBoundingBox(); merged.computeBoundingSphere();
    out.add(new THREE.Mesh(merged, mat));
    geos.forEach(g => g.dispose());
  }
  return out;
};

/* Phong copies of the physically based materials under `root` (each material converted once; materials
   shared with set pieces are never changed in place) */
W3.cheapen = function (root) {
  const done = new Map();
  const conv = m => {
    if (!m || !m.isMeshStandardMaterial) return m;
    if (done.has(m.uuid)) return done.get(m.uuid);
    const rough = m.roughness ?? 0.5, metal = m.metalness ?? 0;
    const k = new THREE.MeshPhongMaterial({
      color: m.color, map: m.map, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity, emissiveMap: m.emissiveMap,
      transparent: m.transparent, opacity: m.opacity, side: m.side, flatShading: m.flatShading, depthWrite: m.depthWrite,
      shininess: 4 + (1 - rough) * (1 - rough) * 90, specular: new THREE.Color(0.06 + 0.3 * metal + 0.12 * (1 - rough), 0.06 + 0.3 * metal + 0.12 * (1 - rough), 0.06 + 0.3 * metal + 0.12 * (1 - rough)),
    });
    done.set(m.uuid, k);
    return k;
  };
  root.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material); });
  return done.size;
};
