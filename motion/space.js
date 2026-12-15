'use strict';
/* Motion Engine v2 - lightweight 3D. Points are rotated and projected in JS and drawn with Canvas 2D
   (painter's order): a dot globe with flight arcs and an orbit, shaded boxes (chips, blocks) and a phone. */

const rotX = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; };
const rotY = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; };
const rotZ = (p, a) => { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; };
const v3len = p => Math.hypot(p[0], p[1], p[2]);
const v3n = p => { const l = v3len(p) || 1; return [p[0] / l, p[1] / l, p[2] / l]; };
/* camera on -z looking at +z; returns [x, y, depth, scale] */
function proj(p, cx, cy, size, dist = 4) { const f = dist / (p[2] + dist); return [cx + p[0] * size * f, cy + p[1] * size * f, p[2], f]; }

const SPHERE = (() => {
  const n = 1500, pts = [], ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = ga * i;
    pts.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  return pts;
})();
/* blobby "continents" from a few sine waves, so the globe reads as a world without a map texture */
function isLand(p, seed = 0) {
  const s = seed * 0.37;
  const v = Math.sin(3.1 * p[0] + 1.3 + s) * Math.sin(2.6 * p[1] + 0.4) * Math.sin(3.4 * p[2] + 2.1 + s)
    + 0.55 * Math.sin(5.7 * p[0] - 2.2 * p[2] + s) * Math.sin(4.9 * p[1] + 1.1)
    + 0.30 * Math.sin(9.1 * p[1] + 3.3 * p[0] + s * 2);
  return v > 0.18;
}

function slerpLift(a, b, s, lift) {
  const d = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) || 1e-4;
  const k1 = Math.sin((1 - s) * d) / Math.sin(d), k2 = Math.sin(s * d) / Math.sin(d);
  const p = [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2];
  const h = 1 + lift * Math.sin(Math.PI * s);
  return [p[0] * h, p[1] * h, p[2] * h];
}

/* the dot globe; q (0..1) is its entry progress */
function drawGlobe(g, th, cx, cy, R, t, o = {}) {
  const q = o.q ?? 1, seed = o.seed || 1;
  const yaw = t * 0.30 + (o.yaw || 0), tilt = -0.36;
  const tr = p => rotX(rotY(p, yaw), tilt);
  const Rr = R * (0.65 + 0.35 * Ease.outBack(q));
  g.save();
  g.globalAlpha *= clamp(q * 1.4);
  glow(g, cx, cy, Rr * 1.65, th.accent, 0.20);
  /* orbit ring: back half first */
  const ring = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * TAU;
    let p = [Math.cos(a) * 1.42, 0, Math.sin(a) * 1.42];
    p = rotX(rotZ(p, 0.42), -0.95);
    ring.push(p);
  }
  const drawRing = front => {
    g.lineWidth = 3;
    for (let i = 0; i < ring.length - 1; i++) {
      const p = ring[i], p2 = ring[i + 1];
      if ((p[2] < 0) !== front) continue;
      g.strokeStyle = rgba(th.accent2, front ? 0.55 : 0.18);
      g.beginPath(); g.moveTo(cx + p[0] * Rr, cy + p[1] * Rr); g.lineTo(cx + p2[0] * Rr, cy + p2[1] * Rr); g.stroke();
    }
    const sa = t * 0.9 + 1.0;
    let sp = [Math.cos(sa) * 1.42, 0, Math.sin(sa) * 1.42];
    sp = rotX(rotZ(sp, 0.42), -0.95);
    if ((sp[2] < 0) === front) {
      const x = cx + sp[0] * Rr, y = cy + sp[1] * Rr;
      glow(g, x, y, 60, th.accent2, front ? 0.55 : 0.2);
      icon(g, 'satellite', x, y, front ? 64 : 46, front ? th.text : rgba(th.text, 0.35), { lw: 8 });
    }
  };
  drawRing(false);
  /* body */
  g.beginPath(); g.arc(cx, cy, Rr, 0, TAU);
  const gr = g.createRadialGradient(cx - Rr * 0.35, cy - Rr * 0.4, Rr * 0.05, cx, cy, Rr);
  gr.addColorStop(0, rgba(mixc(th.accent, th.bg1, 0.55), 0.95)); gr.addColorStop(1, rgba(th.bg1, 0.95));
  g.fillStyle = gr; g.fill();
  /* dots */
  for (const pt of SPHERE) {
    const p = tr(pt);
    if (p[2] > 0.05) continue;                       // back side hidden behind the body
    const d = clamp(-p[2]), land = isLand(pt, seed);
    if (!land && hash01(pt[0] * 97, pt[1] * 31) > 0.45) continue;
    const s = land ? lerp(2.4, 6.4, d) : lerp(1.2, 2.6, d);
    g.fillStyle = land ? rgba(th.accent, 0.30 + 0.70 * d) : rgba(th.text, 0.05 + 0.13 * d);
    g.beginPath(); g.arc(cx + p[0] * Rr, cy + p[1] * Rr, s * 0.5 * (Rr / 330), 0, TAU); g.fill();
  }
  /* flight arcs with travelling packets */
  const r = rng(seed * 7 + 3), lands = SPHERE.filter(p => isLand(p, seed));
  for (let k = 0; k < 6 && lands.length > 2; k++) {
    const a = lands[Math.floor(r() * lands.length)], b = lands[Math.floor(r() * lands.length)];
    const ph = r(), lift = 0.16 + 0.18 * r();
    const head = (t * 0.32 + ph) % 1;
    let prev = null;
    for (let i = 0; i <= 28; i++) {
      const s = i / 28;
      if (s > head || s < head - 0.42) { prev = null; continue; }
      const p = tr(slerpLift(a, b, s, lift));
      const pt = [cx + p[0] * Rr, cy + p[1] * Rr];
      if (prev && p[2] < 0.2) {
        g.strokeStyle = rgba(th.accent2, 0.85 * (1 - (head - s) / 0.42)); g.lineWidth = 4;
        g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(pt[0], pt[1]); g.stroke();
      }
      prev = pt;
    }
    const hp = tr(slerpLift(a, b, head, lift));
    if (hp[2] < 0.2) { glow(g, cx + hp[0] * Rr, cy + hp[1] * Rr, 34, th.accent2, 0.9); }
  }
  /* rim light */
  g.lineWidth = 4; g.strokeStyle = rgba(th.accent, 0.55);
  g.beginPath(); g.arc(cx, cy, Rr, 0, TAU); g.stroke();
  drawRing(true);
  g.restore();
}

/* a shaded box centred at the origin; dims are half sizes; returns projected top-face corners */
function drawBox(g, cx, cy, size, dims, rot, base, o = {}) {
  const V = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) V.push([x * dims[0], y * dims[1], z * dims[2]]);
  const tf = p => rotX(rotY(rotZ(p, rot[2] || 0), rot[1] || 0), rot[0] || 0);
  const R = V.map(tf), P = R.map(p => proj(p, cx, cy, size, o.dist || 5));
  const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  const L = v3n([-0.45, -0.75, -0.55]);
  const vis = [];
  for (const f of faces) {
    const c = [0, 1, 2].map(i => f.reduce((s, k) => s + R[k][i], 0) / 4);
    const n = v3n(c);
    if (n[2] > 0.02) continue;
    const shade = 0.35 + 0.65 * Math.max(0, -(n[0] * L[0] + n[1] * L[1] + n[2] * L[2]));
    vis.push({ f, z: c[2], shade, n });
  }
  vis.sort((a, b) => b.z - a.z);
  g.save();
  g.globalAlpha *= o.alpha ?? 1;
  for (const v of vis) {
    g.beginPath();
    v.f.forEach((k, i) => (i ? g.lineTo(P[k][0], P[k][1]) : g.moveTo(P[k][0], P[k][1])));
    g.closePath();
    const c = mixc(base, v.shade > 0.6 ? '#ffffff' : '#000000', Math.abs(v.shade - 0.6) * 0.9);
    g.fillStyle = rgba(c, 1); g.fill();
    g.lineWidth = 2.5; g.strokeStyle = rgba(o.edge || '#ffffff', 0.22 * v.shade); g.stroke();
  }
  g.restore();
  /* top face (y = -dims[1]) corners in drawing order */
  const topIdx = [0, 4, 5, 1].map(i => i);   // y=-1 vertices: indices with y=-1 are 0,1,4,5
  const top = [0, 4, 5, 1].map(k => P[k]);
  return { top, project: p => proj(tf(p), cx, cy, size, o.dist || 5), topIdx };
}

/* phone: 2.5D body with thickness, glare and a clipped screen drawn by screenFn(g, x, y, w, h) */
function drawPhone(g, th, cx, cy, h, t, q, screenFn) {
  const w = h * 0.49, r = h * 0.085;
  const yaw = Math.sin(t * 0.7) * 0.16 + (1 - q) * 0.9;
  const sx = Math.max(0.15, Math.cos(yaw)), side = Math.sin(yaw) * h * 0.04;
  g.save();
  g.translate(cx, cy + (1 - Ease.outCubic(q)) * 220);
  g.globalAlpha *= clamp(q * 1.6);
  glow(g, 0, h * 0.06, h * 0.78, th.accent, 0.20);
  g.save(); g.translate(side, 0); g.scale(sx, 1);
  rr(g, -w / 2, -h / 2, w, h, r); g.fillStyle = rgba(mixc(th.bg1, '#000000', 0.5), 1); g.fill();
  g.restore();
  g.save(); g.scale(sx, 1);
  rr(g, -w / 2, -h / 2, w, h, r);
  const body = g.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  body.addColorStop(0, '#2a2f3a'); body.addColorStop(1, '#101219');
  g.fillStyle = body; g.fill();
  g.lineWidth = 5; g.strokeStyle = rgba('#ffffff', 0.25); g.stroke();
  const m = h * 0.028;
  g.save();
  rr(g, -w / 2 + m, -h / 2 + m, w - 2 * m, h - 2 * m, r * 0.78); g.clip();
  const scr = g.createLinearGradient(0, -h / 2, 0, h / 2);
  scr.addColorStop(0, rgba(mixc(th.bg1, '#ffffff', 0.06), 1)); scr.addColorStop(1, rgba(mixc(th.bg2, '#000000', 0.2), 1));
  g.fillStyle = scr; g.fillRect(-w / 2, -h / 2, w, h);
  screenFn(g, -w / 2 + m, -h / 2 + m, w - 2 * m, h - 2 * m);
  /* glare */
  const gx = Math.sin(yaw) * w * 1.6;
  const gl = g.createLinearGradient(gx - w, -h / 2, gx + w * 0.2, h / 2);
  gl.addColorStop(0, rgba('#ffffff', 0)); gl.addColorStop(0.5, rgba('#ffffff', 0.09)); gl.addColorStop(0.62, rgba('#ffffff', 0));
  g.fillStyle = gl; g.fillRect(-w / 2, -h / 2, w, h);
  g.restore();
  rr(g, -w * 0.14, -h / 2 + m * 1.6, w * 0.28, m * 1.5, m); g.fillStyle = '#05060a'; g.fill();
  g.restore();
  g.restore();
}
