'use strict';
/* Motion Engine v3 - hand-drawn and map scenes: whiteboard doodles drawn stroke by stroke with a marker,
   scribble annotations over a statement, Vox-style maps (globe -> region zoom, highlighted countries,
   dropping pins) and routes (great-circle arcs with a travelling plane or packet).
   Map data: Natural Earth 1:110m (public domain), loaded as motion/data/world.json. */

/* ---------- doodles: our own simple line drawings in a 100 x 100 box ---------- */
const DOODLES = {
  person: [['c', 50, 26, 13], ['l', 50, 39, 50, 68], ['l', 28, 54, 50, 47, 72, 54], ['l', 50, 68, 35, 90], ['l', 50, 68, 65, 90]],
  user: 'person',
  users: [['c', 34, 30, 11], ['l', 34, 41, 34, 66], ['l', 18, 54, 34, 48, 48, 54], ['l', 34, 66, 24, 86], ['l', 34, 66, 44, 86],
    ['c', 68, 34, 10], ['l', 68, 44, 68, 68], ['l', 54, 56, 68, 51, 82, 56], ['l', 68, 68, 60, 86], ['l', 68, 68, 76, 86]],
  phone: [['r', 30, 8, 40, 84, 9], ['l', 44, 17, 56, 17], ['c', 50, 82, 3.5]],
  laptop: [['r', 22, 16, 56, 40, 4], ['l', 12, 64, 88, 64, 82, 74, 18, 74, 12, 64]],
  screen: [['r', 12, 16, 76, 52, 6], ['l', 50, 68, 50, 80], ['l', 36, 82, 64, 82]],
  cloud: [['a', 31, 58, 15, 90, 270], ['a', 50, 44, 20, 195, 345], ['a', 71, 56, 16, 260, 450], ['l', 71, 72, 31, 73]],
  lock: [['r', 26, 44, 48, 40, 6], ['a', 50, 38, 15, 180, 360], ['l', 35, 38, 35, 44], ['l', 65, 38, 65, 44], ['c', 50, 60, 5], ['l', 50, 65, 50, 74]],
  unlock: [['r', 26, 44, 48, 40, 6], ['a', 50, 30, 15, 180, 360], ['l', 35, 30, 35, 44], ['l', 65, 30, 65, 34], ['c', 50, 60, 5], ['l', 50, 65, 50, 74]],
  key: [['c', 28, 50, 14], ['l', 42, 50, 88, 50], ['l', 76, 50, 76, 62], ['l', 86, 50, 86, 60]],
  bulb: [['a', 50, 40, 22, 130, 410], ['l', 35, 56, 38, 68, 62, 68, 65, 56], ['l', 40, 76, 60, 76], ['l', 43, 84, 57, 84], ['l', 43, 50, 47, 42, 51, 50, 55, 42]],
  globe: [['c', 50, 50, 34], ['e', 50, 50, 14, 34], ['l', 16, 50, 84, 50], ['q', 22, 32, 50, 40, 78, 32], ['q', 22, 68, 50, 60, 78, 68]],
  server: [['r', 24, 12, 52, 22, 4], ['r', 24, 39, 52, 22, 4], ['r', 24, 66, 52, 22, 4], ['c', 34, 23, 2.5], ['c', 34, 50, 2.5], ['c', 34, 77, 2.5],
    ['l', 46, 23, 66, 23], ['l', 46, 50, 66, 50], ['l', 46, 77, 66, 77]],
  database: [['e', 50, 22, 28, 10], ['l', 22, 22, 22, 78], ['l', 78, 22, 78, 78], ['q', 22, 50, 50, 64, 78, 50], ['q', 22, 78, 50, 94, 78, 78]],
  chat: [['r', 14, 16, 72, 50, 12], ['l', 30, 66, 26, 84, 46, 66], ['l', 30, 34, 70, 34], ['l', 30, 48, 58, 48]],
  eye: [['q', 10, 50, 50, 16, 90, 50], ['q', 10, 50, 50, 84, 90, 50], ['c', 50, 50, 12], ['c', 50, 50, 4]],
  shield: [['l', 50, 10, 82, 22, 80, 52], ['q', 80, 52, 74, 78, 50, 90], ['q', 50, 90, 26, 78, 20, 52], ['l', 20, 52, 18, 22, 50, 10], ['l', 36, 50, 46, 60, 64, 40]],
  brain: [['a', 37, 40, 16, 140, 300], ['a', 57, 32, 16, 200, 345], ['a', 70, 50, 14, 270, 450], ['a', 57, 67, 15, 0, 160], ['a', 36, 63, 15, 60, 220], ['l', 50, 30, 50, 78]],
  robot: [['r', 26, 28, 48, 40, 8], ['c', 40, 46, 5], ['c', 60, 46, 5], ['l', 42, 58, 58, 58], ['l', 50, 28, 50, 16], ['c', 50, 12, 3], ['l', 26, 48, 18, 48], ['l', 74, 48, 82, 48], ['r', 34, 70, 32, 18, 4]],
  ai: [['l', 20, 78, 35, 22, 50, 78], ['l', 26, 58, 44, 58], ['l', 68, 22, 68, 78], ['l', 60, 22, 76, 22], ['l', 60, 78, 76, 78]],
  wifi: [['a', 50, 74, 12, 225, 315], ['a', 50, 74, 26, 225, 315], ['a', 50, 74, 40, 225, 315], ['c', 50, 74, 3]],
  signal: [['l', 22, 82, 22, 66], ['l', 40, 82, 40, 52], ['l', 58, 82, 58, 38], ['l', 76, 82, 76, 22]],
  clock: [['c', 50, 50, 34], ['l', 50, 50, 50, 28], ['l', 50, 50, 64, 58]],
  check: [['l', 18, 52, 40, 74, 82, 26]],
  cross: [['l', 24, 24, 76, 76], ['l', 76, 24, 24, 76]],
  warning: [['l', 50, 12, 88, 82, 12, 82, 50, 12], ['l', 50, 36, 50, 58], ['c', 50, 70, 3]],
  search: [['c', 42, 42, 24], ['l', 60, 60, 84, 84]],
  mail: [['r', 14, 26, 72, 48, 6], ['l', 14, 28, 50, 56, 86, 28]],
  star: [['l', 50, 10, 61, 38, 90, 38, 66, 56, 75, 86, 50, 68, 25, 86, 34, 56, 10, 38, 39, 38, 50, 10]],
  sparkle: [['l', 50, 10, 57, 43, 90, 50, 57, 57, 50, 90, 43, 57, 10, 50, 43, 43, 50, 10]],
  heart: [['a', 35, 38, 16, 140, 360], ['a', 65, 38, 16, 180, 400], ['l', 22, 49, 50, 84, 78, 49]],
  chip: [['r', 28, 28, 44, 44, 6], ['r', 39, 39, 22, 22, 3], ['l', 38, 18, 38, 28], ['l', 50, 18, 50, 28], ['l', 62, 18, 62, 28], ['l', 38, 72, 38, 82], ['l', 50, 72, 50, 82], ['l', 62, 72, 62, 82],
    ['l', 18, 38, 28, 38], ['l', 18, 50, 28, 50], ['l', 18, 62, 28, 62], ['l', 72, 38, 82, 38], ['l', 72, 50, 82, 50], ['l', 72, 62, 82, 62]],
  memory: [['r', 10, 32, 80, 32, 4], ['r', 20, 40, 14, 16, 2], ['r', 43, 40, 14, 16, 2], ['r', 66, 40, 14, 16, 2], ['l', 18, 64, 18, 74], ['l', 34, 64, 34, 74], ['l', 50, 64, 50, 74], ['l', 66, 64, 66, 74], ['l', 82, 64, 82, 74]],
  disk: [['c', 50, 50, 34], ['c', 50, 50, 9], ['a', 50, 50, 22, 200, 290]],
  battery: [['r', 16, 32, 62, 36, 6], ['l', 82, 44, 82, 56], ['l', 28, 42, 28, 58], ['l', 38, 42, 38, 58], ['l', 48, 42, 48, 58]],
  camera: [['r', 14, 30, 72, 48, 8], ['c', 50, 54, 14], ['l', 30, 30, 36, 20, 64, 20, 70, 30]],
  image: [['r', 14, 20, 72, 60, 6], ['l', 22, 72, 42, 48, 56, 62, 66, 52, 80, 72], ['c', 66, 36, 6]],
  mic: [['r', 38, 12, 24, 44, 12], ['a', 50, 46, 22, 0, 180], ['l', 50, 68, 50, 84], ['l', 38, 86, 62, 86]],
  speaker: [['l', 18, 40, 32, 40, 52, 22, 52, 78, 32, 60, 18, 60, 18, 40], ['a', 56, 50, 14, 300, 420], ['a', 56, 50, 26, 300, 420]],
  headphones: [['a', 50, 56, 30, 180, 360], ['r', 14, 54, 14, 28, 5], ['r', 72, 54, 14, 28, 5]],
  bolt: [['l', 56, 10, 30, 54, 50, 54, 42, 90, 72, 42, 52, 42, 56, 10]],
  lightning: 'bolt',
  bug: [['e', 50, 58, 18, 24], ['c', 50, 28, 9], ['l', 32, 46, 20, 38], ['l', 68, 46, 80, 38], ['l', 32, 60, 18, 60], ['l', 68, 60, 82, 60], ['l', 34, 74, 22, 82], ['l', 66, 74, 78, 82], ['l', 50, 36, 50, 82]],
  code: [['l', 34, 30, 14, 50, 34, 70], ['l', 66, 30, 86, 50, 66, 70], ['l', 56, 24, 44, 76]],
  link: [['r', 10, 38, 46, 24, 12], ['r', 44, 38, 46, 24, 12]],
  fingerprint: [['a', 50, 56, 8, 200, 340], ['a', 50, 56, 16, 190, 350], ['a', 50, 56, 24, 185, 355], ['a', 50, 56, 32, 195, 335], ['l', 42, 56, 44, 76], ['l', 58, 56, 56, 82]],
  trash: [['l', 22, 26, 78, 26], ['r', 28, 26, 44, 58, 4], ['l', 40, 18, 60, 18], ['l', 40, 38, 40, 72], ['l', 50, 38, 50, 72], ['l', 60, 38, 60, 72]],
  pin: [['a', 50, 38, 22, 150, 390], ['l', 31, 49, 50, 88, 69, 49], ['c', 50, 38, 7]],
  target: [['c', 50, 50, 34], ['c', 50, 50, 20], ['c', 50, 50, 6]],
  download: [['l', 50, 14, 50, 62], ['l', 32, 46, 50, 64, 68, 46], ['l', 18, 72, 18, 86, 82, 86, 82, 72]],
  upload: [['l', 50, 64, 50, 16], ['l', 32, 32, 50, 14, 68, 32], ['l', 18, 72, 18, 86, 82, 86, 82, 72]],
  play: [['l', 34, 20, 80, 50, 34, 80, 34, 20]],
  sun: [['c', 50, 50, 15], ['l', 50, 14, 50, 24], ['l', 50, 76, 50, 86], ['l', 14, 50, 24, 50], ['l', 76, 50, 86, 50], ['l', 25, 25, 32, 32], ['l', 68, 68, 75, 75], ['l', 75, 25, 68, 32], ['l', 32, 68, 25, 75]],
  moon: [['a', 50, 50, 32, 70, 290], ['q', 61, 20, 36, 50, 61, 80]],
  bluetooth: [['l', 30, 34, 68, 66, 50, 84, 50, 16, 68, 34, 30, 66]],
  satellite: [['r', 38, 38, 24, 24, 4], ['r', 6, 40, 26, 20, 2], ['r', 68, 40, 26, 20, 2], ['l', 32, 50, 38, 50], ['l', 62, 50, 68, 50], ['l', 50, 62, 50, 74], ['a', 50, 84, 10, 180, 360]],
  router: [['r', 14, 50, 72, 30, 6], ['l', 30, 50, 26, 22], ['l', 70, 50, 74, 22], ['c', 30, 65, 3], ['c', 44, 65, 3]],
  hash: [['l', 38, 16, 30, 84], ['l', 66, 16, 58, 84], ['l', 18, 38, 84, 38], ['l', 16, 62, 82, 62]],
  layers: [['l', 50, 16, 86, 34, 50, 52, 14, 34, 50, 16], ['l', 14, 50, 50, 68, 86, 50], ['l', 14, 66, 50, 84, 86, 66]],
  file: [['l', 24, 10, 60, 10, 76, 26, 76, 90, 24, 90, 24, 10], ['l', 60, 10, 60, 26, 76, 26], ['l', 34, 46, 66, 46], ['l', 34, 60, 66, 60], ['l', 34, 74, 56, 74]],
  zip: [['l', 24, 10, 76, 10, 76, 90, 24, 90, 24, 10], ['l', 46, 10, 46, 18, 54, 18, 54, 26, 46, 26, 46, 34, 54, 34, 54, 42], ['r', 42, 46, 16, 20, 3]],
  gear: [['c', 50, 50, 14], ['c', 50, 50, 30], ['l', 50, 12, 50, 20], ['l', 50, 80, 50, 88], ['l', 12, 50, 20, 50], ['l', 80, 50, 88, 50], ['l', 23, 23, 29, 29], ['l', 71, 71, 77, 77], ['l', 77, 23, 71, 29], ['l', 29, 71, 23, 77]],
};
const _dpts = new Map();
/* sample a doodle into polylines (hand wobble included), cached */
function doodlePts(name, seed) {
  let def = DOODLES[name];
  if (typeof def === 'string') def = DOODLES[def];
  if (!def) return null;
  const key = name + ':' + seed;
  if (_dpts.has(key)) return _dpts.get(key);
  const strokes = [];
  const arc = (cx, cy, rx, ry, a0, a1) => { const pts = [], n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / 6)); for (let i = 0; i <= n; i++) { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return pts; };
  for (const s of def) {
    const [k, ...v] = s;
    let pts = [];
    if (k === 'l') for (let i = 0; i < v.length; i += 2) pts.push([v[i], v[i + 1]]);
    else if (k === 'c') pts = arc(v[0], v[1], v[2], v[2], -100, 275);
    else if (k === 'e') pts = arc(v[0], v[1], v[2], v[3], -100, 275);
    else if (k === 'a') pts = arc(v[0], v[1], v[2], v[2], v[3], v[4]);
    else if (k === 'q') for (let i = 0; i <= 16; i++) { const t = i / 16, u = 1 - t; pts.push([u * u * v[0] + 2 * u * t * v[2] + t * t * v[4], u * u * v[1] + 2 * u * t * v[3] + t * t * v[5]]); }
    else if (k === 'r') {
      const [x, y, w, h, r] = v;
      pts = [...arc(x + r, y + r, r, r, 180, 270), ...arc(x + w - r, y + r, r, r, 270, 360), ...arc(x + w - r, y + h - r, r, r, 0, 90), ...arc(x + r, y + h - r, r, r, 90, 180), [x, y + r + 2]];
    }
    /* densify and wobble like a hand */
    const out = []; let sl = 0;
    const ph = hash01(strokes.length, seed) * 20;
    for (let i = 0; i < pts.length; i++) {
      if (i) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], d = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.ceil(d / 2.5));
        for (let j = 1; j <= m; j++) { const t = j / m; sl += d / m; out.push([lerp(ax, bx, t) + Math.sin(sl * 0.11 + ph) * 0.9, lerp(ay, by, t) + Math.sin(sl * 0.083 + ph * 1.7) * 0.9]); }
      } else out.push([pts[0][0] + Math.sin(ph) * 0.9, pts[0][1] + Math.sin(ph * 1.7) * 0.9]);
    }
    let L = 0; for (let i = 1; i < out.length; i++) L += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]);
    strokes.push({ pts: out, len: L });
  }
  const res = { strokes, len: strokes.reduce((a, s) => a + s.len, 0) };
  _dpts.set(key, res);
  return res;
}
/* draw a doodle up to progress q (0..1) at (x, y) with size px; returns the pen tip or null */
function drawDoodle(g, name, x, y, size, q, color, lw, seed) {
  const D = doodlePts(name, seed);
  const s = size / 100;
  if (!D) {                                  /* no line drawing: wipe the icon on instead */
    g.save(); g.beginPath(); g.rect(x - size / 2 - 10, y - size / 2 - 10, (size + 20) * q, size + 20); g.clip();
    icon(g, name, x, y, size, color, { lw: 7 }); g.restore();
    return q > 0 && q < 1 ? [x - size / 2 + size * q, y + size * 0.3] : null;
  }
  let left = q * D.len, tip = null;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = lw; g.strokeStyle = color;
  for (const st of D.strokes) {
    if (left <= 0) break;
    g.beginPath();
    const p0 = st.pts[0]; g.moveTo(x + (p0[0] - 50) * s, y + (p0[1] - 50) * s);
    for (let i = 1; i < st.pts.length; i++) {
      const [ax, ay] = st.pts[i - 1], [bx, by] = st.pts[i], d = Math.hypot(bx - ax, by - ay);
      if (left < d) { const t = left / d; tip = [x + (lerp(ax, bx, t) - 50) * s, y + (lerp(ay, by, t) - 50) * s]; g.lineTo(tip[0], tip[1]); left = 0; break; }
      left -= d; g.lineTo(x + (bx - 50) * s, y + (by - 50) * s);
    }
    g.stroke();
  }
  g.restore();
  return q > 0 && q < 1 ? tip : null;
}
/* a marker pen held at an angle, its tip at (x, y) */
function markerPen(g, x, y, color) {
  g.save(); g.translate(x, y); g.rotate(-0.75);
  g.fillStyle = '#2A2F3A'; rr(g, 6, -14, 30, 28, 6); g.fill();
  g.beginPath(); g.moveTo(0, 0); g.lineTo(10, -9); g.lineTo(10, 9); g.closePath(); g.fillStyle = color; g.fill();
  const body = g.createLinearGradient(0, -20, 0, 20); body.addColorStop(0, '#F4F6FA'); body.addColorStop(1, '#B9C0CC');
  rr(g, 34, -19, 170, 38, 12); g.fillStyle = body; g.fill();
  rr(g, 196, -21, 60, 42, 10); g.fillStyle = color; g.fill();
  g.restore();
}
/* handwritten text that is written out left to right */
function handText(c, s, x, y, t0, o = {}) {
  if (!s) return 0;
  const g = c.g, size = fitSize(g, s, HAND, o.w || CW - 120, o.size || 64, 30), w = textW(g, s, HAND, size);
  const dur = clamp(s.length * 0.045, 0.35, 1.1), q = c.in(t0, dur, Ease.lin, o.kind === undefined ? 'swipe' : o.kind, dur);
  if (q <= 0) return size;
  const x0 = o.align === 'left' ? x : x - w / 2;
  g.save(); g.beginPath(); g.rect(x0 - 20, y - size, (w + 40) * q, size * 2); g.clip();
  text(g, s, x0, y, { fam: HAND, size, color: o.color || '#1B2230', align: 'left' });
  g.restore();
  return size;
}
const inkOn = col => (lum(col) > 0.32 ? rgba(mixc(col, '#000000', 0.45)) : col);

/* ---------- whiteboard: a pale board; doodles drawn with a marker as they are named ---------- */
SCENES.whiteboard = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 3), n = Math.max(1, items.length);
  const bw = CW + 40, bh = 900, bx = W / 2 - bw / 2, by = MID - bh / 2;
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  const ink = '#1B2230', acc = inkOn(th.accent);
  g.save(); g.translate(0, (1 - q) * 200); g.globalAlpha *= clamp(q * 1.5);
  if (!MEASURING) { g.save(); g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 50; g.shadowOffsetY = 20; rr(g, bx, by, bw, bh, 26); g.fillStyle = '#F3F0E8'; g.fill(); g.restore(); }
  rr(g, bx, by, bw, bh, 26); g.fillStyle = '#F3F0E8'; g.fill(); g.lineWidth = 14; g.strokeStyle = '#C9CED6'; g.stroke();
  g.globalAlpha *= 0.05; for (let k = 0; k < 6; k++) { g.fillStyle = '#7A6A50'; g.fillRect(bx + 30, by + 120 + k * 140, bw - 60, 2); }
  g.restore();
  if (q < 0.3) return;
  let tip = null;
  if (d.title) {
    handText(c, String(d.title), W / 2, by + 110, 0.35, { size: 76, color: ink, w: bw - 120 });
    const tw = Math.min(bw - 160, textW(g, String(d.title), HAND, fitSize(g, String(d.title), HAND, bw - 120, 76, 30)));
    const qu = c.in(0.35 + clamp(String(d.title).length * 0.045, 0.35, 1.1), 0.3, Ease.inOutCubic, null);
    if (qu > 0) { g.save(); g.lineCap = 'round'; g.lineWidth = 9; g.strokeStyle = acc; g.beginPath(); g.moveTo(W / 2 - tw / 2, by + 160); g.quadraticCurveTo(W / 2, by + 168, W / 2 - tw / 2 + tw * qu, by + 158); g.stroke(); g.restore(); }
  }
  const size = n === 1 ? 340 : n === 2 ? 290 : 240;
  const pos = n === 1 ? [[W / 2, MID + 20]] : n === 2 ? [[W / 2 - 225, MID + 10]] .concat([[W / 2 + 225, MID + 10]]) : [[W / 2 - 310, MID + 20], [W / 2, MID + 20], [W / 2 + 310, MID + 20]];
  const times = items.map((it, i) => c.slot(it, i, n, 0.8));
  items.forEach((it, i) => {
    const [x, y] = pos[i], dur = 0.85, qd = clamp((c.t - times[i]) / dur);
    c.mark(times[i], 'swipe', dur);
    const t = drawDoodle(g, it.icon || 'sparkle', x, y, size, Ease.inOutSine(qd), ink, n === 1 ? 10 : 9, c.beat.seed + i);
    if (t) tip = t;
    if (it.label) handText(c, String(it.label), x, y + size / 2 + 75, times[i] + dur, { size: n === 3 ? 56 : 64, color: acc, w: n === 1 ? bw - 160 : (bw - 60) / n - 10, kind: null });
    if (d.arrows && i < n - 1) {
      const ta = times[i] + dur + 0.2, qa = c.in(ta, 0.35, Ease.inOutCubic, null), [x2, y2] = pos[i + 1];
      if (qa > 0) {
        const sx = x + size * 0.45, ex = x2 - size * 0.45, my = y - size * 0.62;
        g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 8; g.strokeStyle = acc;
        g.beginPath(); const N = 20;
        for (let k = 0; k <= N * qa; k++) { const u = k / N, px = (1 - u) * (1 - u) * sx + 2 * u * (1 - u) * ((sx + ex) / 2) + u * u * ex, py = (1 - u) * (1 - u) * (y - size * 0.3) + 2 * u * (1 - u) * my + u * u * (y2 - size * 0.3); k ? g.lineTo(px, py) : g.moveTo(px, py); }
        g.stroke();
        if (qa >= 1) { g.beginPath(); g.moveTo(ex - 26, y2 - size * 0.3 - 26); g.lineTo(ex, y2 - size * 0.3); g.lineTo(ex - 32, y2 - size * 0.3 + 8); g.stroke(); }
        g.restore();
      }
    }
  });
  if (tip && !MEASURING) markerPen(g, tip[0], tip[1], ink);
};

/* ---------- scribble: a statement, then a marker circles the key word and scrawls a note ---------- */
SCENES.scribble = (c, d) => {
  const g = c.g, th = c.th, s = String(d.text || '').toUpperCase();
  if (!s) return;
  const size = Math.min(130, fitSize(g, s, th.head, CW * 1.9, 130, 60));
  let lines = wrap(g, s, th.head, size, CW);
  let fs = size; while (lines.length > 3 && fs > 56) { fs -= 8; lines = wrap(g, s, th.head, fs, CW); }
  const lh = fs * 1.08, y0 = MID - 80 - ((lines.length - 1) * lh) / 2;
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  lines.forEach((ln, i) => {
    g.save(); g.beginPath(); g.rect(0, y0 + i * lh - lh * 0.62, W, lh * 1.24); g.clip();
    text(g, ln, W / 2, y0 + i * lh + (1 - c.in(0.05 + i * 0.1, 0.5, Ease.outExpo, null)) * lh, { fam: th.head, size: fs, color: th.text });
    g.restore();
  });
  if (q < 0.5) return;
  /* where the marked word sits */
  const mk = norm(String(d.mark || '').split(/\s+/)[0] || '');
  let box = null;
  lines.forEach((ln, i) => {
    const ws = ln.split(' '), sp = textW(g, ' ', th.head, fs), lw = textW(g, ln, th.head, fs);
    let x = W / 2 - lw / 2;
    for (const w of ws) { const ww = textW(g, w, th.head, fs); if (!box && mk && norm(w) === mk) box = [x, y0 + i * lh, ww]; x += ww + sp; }
  });
  const tC = Math.max(0.6, c.cue(d.cue || d.mark, c.dur * 0.35, 1.7)), acc = th.accent;
  if (box) {
    const [bx, by, bw] = box, rx = bw / 2 + 34, ry = fs * 0.68, cx = bx + bw / 2;
    const qc = clamp((c.t - tC) / 0.6);
    c.mark(tC, 'swipe', 0.6);
    if (qc > 0) {
      g.save(); g.lineCap = 'round'; g.lineWidth = 11; g.strokeStyle = acc; g.beginPath();
      const N = 60;
      for (let k = 0; k <= N * Ease.inOutSine(qc); k++) {
        const a = -2.4 + (k / N) * (TAU + 0.5), wob = 1 + 0.05 * Math.sin(k * 0.4 + c.beat.seed);
        const px = cx + Math.cos(a) * rx * wob, py = by + Math.sin(a) * ry * wob - k * 0.15;
        k ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke(); g.restore();
    }
    if (d.note) {
      const tn = tC + 0.7, ny = Math.min(BOTTOM - 40, y0 + lines.length * lh + 120), qa = c.in(tn, 0.35, Ease.inOutCubic, null);
      if (qa > 0) {
        const ax = clamp(cx + 160, SAFE + 200, W - SAFE - 60), ay = ny - 60;
        g.save(); g.lineCap = 'round'; g.lineWidth = 8; g.strokeStyle = acc; g.beginPath(); g.moveTo(ax, ay);
        const ex = cx + rx * 0.4, ey = by + ry + 12;
        g.quadraticCurveTo(ax + 40, lerp(ay, ey, 0.5), lerp(ax, ex, qa), lerp(ay, ey, qa)); g.stroke();
        if (qa >= 1) { g.beginPath(); g.moveTo(ex - 8, ey + 34); g.lineTo(ex, ey); g.lineTo(ex + 30, ey + 22); g.stroke(); }
        g.restore();
      }
      handText(c, String(d.note), W / 2, ny + 20, tn + 0.35, { size: 72, color: acc, w: CW - 40 });
    }
  } else if (d.note) handText(c, String(d.note), W / 2, y0 + lines.length * lh + 120, tC, { size: 72, color: acc, w: CW - 40 });
};

/* ---------- world data and an orthographic projection ---------- */
const HUBS = [['San Jose', 37.34, -121.89], ['Silicon Valley', 37.39, -122.06], ['Seattle', 47.61, -122.33], ['Shenzhen', 22.54, 114.06],
  ['Bangalore', 12.97, 77.59], ['Bengaluru', 12.97, 77.59], ['Hyderabad', 17.39, 78.49], ['Austin', 30.27, -97.74], ['Boston', 42.36, -71.06],
  ['Hsinchu', 24.80, 120.97], ['Zurich', 47.38, 8.54], ['Delhi', 28.70, 77.10], ['Cupertino', 37.32, -122.03], ['Mountain View', 37.39, -122.08],
  ['Redmond', 47.67, -122.12], ['Sao Paulo', -23.55, -46.63], ['Frankfurt', 50.11, 8.68], ['Chennai', 13.08, 80.27], ['Pune', 18.52, 73.86],
  ['Washington', 38.91, -77.04], ['Washington DC', 38.91, -77.04], ['Las Vegas', 36.17, -115.14], ['Dallas', 32.78, -96.80], ['Atlanta', 33.75, -84.39],
  ['Denver', 39.74, -104.99], ['Osaka', 34.69, 135.50], ['Munich', 48.14, 11.58], ['Barcelona', 41.39, 2.17], ['Manchester', 53.48, -2.24]];
const COUNTRY_ALIAS = { usa: 'USA', us: 'USA', 'united states': 'USA', america: 'USA', uk: 'GBR', britain: 'GBR', 'great britain': 'GBR', england: 'GBR', russia: 'RUS',
  'south korea': 'KOR', korea: 'KOR', 'north korea': 'PRK', uae: 'ARE', china: 'CHN', india: 'IND', japan: 'JPN', germany: 'DEU', france: 'FRA', taiwan: 'TWN' };
function worldData() { return window.WORLD || null; }
function findCountry(s) {
  const Wd = worldData(); if (!Wd || !s) return null;
  const k = String(s).trim(), lk = k.toLowerCase();
  const iso = /^[A-Z]{3}$/.test(k) ? k : COUNTRY_ALIAS[lk];
  return Wd.countries.find(cn => (iso && cn.iso === iso) || cn.n.toLowerCase() === lk) || Wd.countries.find(cn => cn.n.toLowerCase().startsWith(lk)) || null;
}
/* a place by city name (Natural Earth cities, then our tech hubs), else a country's label point */
function findPlace(s) {
  if (!s) return null;
  const lk = String(s).trim().toLowerCase().replace(/[.,]/g, '');
  const Wd = worldData();
  const cty = Wd && Wd.cities.find(ci => ci.n.toLowerCase().replace(/[.,]/g, '') === lk);
  if (cty) return { name: s, lat: cty.lat, lon: cty.lon };
  const hb = HUBS.find(h => h[0].toLowerCase() === lk);
  if (hb) return { name: s, lat: hb[1], lon: hb[2] };
  const cn = findCountry(s);
  if (cn) return { name: s, lat: cn.ly, lon: cn.lx };
  return null;
}
const D2R = Math.PI / 180;
function orthoProj(lon0, lat0, s, cx, cy) {
  const sl0 = Math.sin(lat0 * D2R), cl0 = Math.cos(lat0 * D2R);
  return (lon, lat, h = 1) => {
    const la = lat * D2R, dl = (lon - lon0) * D2R, cla = Math.cos(la), sla = Math.sin(la), cd = Math.cos(dl);
    const vis = sl0 * sla + cl0 * cla * cd;
    return [cx + s * h * cla * Math.sin(dl), cy - s * h * (cl0 * sla - sl0 * cla * cd), vis];
  };
}
/* the globe at the given view: ocean, graticule, land, highlighted countries */
function drawWorld(g, th, P, s, cx, cy, hi) {
  const Wd = worldData();
  g.save();
  const oc = g.createRadialGradient(cx - s * 0.3, cy - s * 0.35, s * 0.1, cx, cy, s);
  oc.addColorStop(0, rgba(mixc(th.bg2, th.accent, 0.12), 1)); oc.addColorStop(1, rgba(mixc(th.bg1, '#000000', 0.25), 1));
  g.beginPath(); g.arc(cx, cy, s, 0, TAU); g.fillStyle = oc; g.fill();
  g.lineWidth = 2; g.strokeStyle = rgba(th.text, 0.06);
  for (let lat = -60; lat <= 60; lat += 30) { g.beginPath(); let pen = false; for (let lon = -180; lon <= 180; lon += 4) { const [x, y, v] = P(lon, lat); if (v > 0) { pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; } else pen = false; } g.stroke(); }
  for (let lon = -180; lon < 180; lon += 30) { g.beginPath(); let pen = false; for (let lat = -88; lat <= 88; lat += 4) { const [x, y, v] = P(lon, lat); if (v > 0) { pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; } else pen = false; } g.stroke(); }
  if (Wd) {
    const land = rgba(mixc(th.bg2, th.text, 0.2), 1), edge = rgba(th.text, 0.22);
    for (const cn of Wd.countries) {
      const h = hi ? hi.get(cn.iso) : 0;
      g.beginPath(); let any = false;
      for (const ring of cn.r) {
        let anyVis = false; const pts = [];
        for (const [lon, lat] of ring) { const p = P(lon, lat); if (p[2] > 0) anyVis = true; pts.push(p); }
        if (!anyVis) continue;
        any = true;
        pts.forEach((p, i) => {
          let [x, y] = p;
          if (p[2] <= 0) { const dx = x - cx, dy = y - cy, dd = Math.hypot(dx, dy) || 1; x = cx + dx / dd * s; y = cy + dy / dd * s; }
          i ? g.lineTo(x, y) : g.moveTo(x, y);
        });
        g.closePath();
      }
      if (!any) continue;
      g.fillStyle = h > 0 ? rgba(mixc(mixc(th.bg2, th.text, 0.2), th.accent, h), 1) : land; g.fill();
      g.lineWidth = h > 0 ? 3 : 1.6; g.strokeStyle = h > 0 ? rgba(th.accent, 0.9) : edge; g.stroke();
    }
  }
  const rim = g.createRadialGradient(cx, cy, s * 0.92, cx, cy, s * 1.12);
  rim.addColorStop(0, rgba(th.accent, 0)); rim.addColorStop(0.45, rgba(th.accent, MEASURING ? 0 : 0.28)); rim.addColorStop(1, rgba(th.accent, 0));
  g.fillStyle = rim; g.beginPath(); g.arc(cx, cy, s * 1.12, 0, TAU); g.fill();
  g.restore();
}
/* a map pin that drops in with a bounce */
function mapPin(c, x, y, t0, label, col) {
  const g = c.g, th = c.th, q = c.in(t0, 0.5, Ease.outBack, 'pop');
  if (q <= 0) return;
  const drop = (1 - Ease.outCubic(clamp((c.t - t0) / 0.35))) * 140;
  g.save(); g.translate(x, y - drop);
  if (!MEASURING) glow(g, 0, drop, 70, col, 0.5);
  g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-26, -30, -30, -50, -30, -64); g.arc(0, -64, 30, Math.PI, 0); g.bezierCurveTo(30, -50, 26, -30, 0, 0); g.fillStyle = col; g.fill();
  g.beginPath(); g.arc(0, -64, 11, 0, TAU); g.fillStyle = '#ffffff'; g.fill();
  g.restore();
  if (label) {
    const ql = c.in(t0 + 0.25, 0.4, Ease.outBack, null), s = String(label).toUpperCase();
    if (ql > 0) { g.save(); g.translate(clamp(x, SAFE + 150, W - SAFE - 150), y - drop - 140); g.scale(lerp(0.5, 1, ql), lerp(0.5, 1, ql)); pill(g, th, 0, 0, s, { size: 38, fill: '#ffffff', color: '#10131A', alpha: clamp(ql * 1.5) }); g.restore(); }
  }
}
/* the view that frames a set of lat/lon points: centre and zoom */
function frameView(pts, maxS) {
  if (!pts.length) return { lon: 10, lat: 20, s: 340 };
  const v = pts.map(p => [Math.cos(p.lat * D2R) * Math.cos(p.lon * D2R), Math.cos(p.lat * D2R) * Math.sin(p.lon * D2R), Math.sin(p.lat * D2R)]);
  const m = v.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0]), ml = Math.hypot(...m) || 1;
  const lat = Math.asin(m[2] / ml) / D2R, lon = Math.atan2(m[1], m[0]) / D2R;
  const ang = Math.max(...v.map(p => Math.acos(clamp((p[0] * m[0] + p[1] * m[1] + p[2] * m[2]) / ml, -1, 1))));
  return { lon, lat, s: clamp(330 / Math.max(Math.sin(Math.min(ang, 1.4)), 0.06), 340, maxS) };
}
function lerpView(a, b, q) {
  let dl = b.lon - a.lon; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
  return { lon: a.lon + dl * q, lat: lerp(a.lat, b.lat, q), s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), q)) };
}

/* ---------- map: the globe turns and zooms to a region; countries light up, pins drop ---------- */
SCENES.map = (c, d) => {
  const g = c.g, th = c.th;
  const cs = (d.countries || []).slice(0, 6).map(findCountry).filter(Boolean);
  const ps = (d.places || []).slice(0, 4).map(p => ({ ...p, at: findPlace(p.name) })).filter(p => p.at);
  const pts = [...ps.map(p => p.at), ...cs.map(cn => ({ lat: cn.ly, lon: cn.lx }))];
  const target = frameView(pts, 2600);
  const start = { lon: target.lon - 70, lat: clamp(target.lat * 0.3, -30, 30), s: 330 };
  const tz = Math.max(0.5, c.cue(d.cue, 0.5, 2.0)), qz = Ease.inOutCubic(clamp((c.t - tz) / 1.4));
  c.mark(tz, 'whoosh_s');
  const view = lerpView(start, target, qz), cx = W / 2, cy = MID + 60;
  const P = orthoProj(view.lon, view.lat, view.s, cx, cy);
  const hi = new Map();
  cs.forEach((cn, i) => { const t0 = tz + 1.1 + i * 0.25; hi.set(cn.iso, Ease.outCubic(clamp((c.t - t0) / 0.4))); c.mark(t0, i ? null : 'pop'); });
  const qIn = c.in(0, 0.6, Ease.outCubic, null);
  g.save(); g.globalAlpha *= qIn; drawWorld(g, th, P, view.s, cx, cy, hi); g.restore();
  ps.forEach((p, i) => {
    const [x, y, v] = P(p.at.lon, p.at.lat);
    if (v > 0.05) mapPin(c, x, y, Math.max(tz + 1.0 + i * 0.3, c.cue(p.cue, 0) || 0), p.name, i ? th.accent2c : th.accent);
  });
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  if (d.label) footer(c, d.label, BOTTOM - 10, tz + 1.6);
};

/* ---------- route: an arc flies from one place to another ---------- */
SCENES.route = (c, d) => {
  const g = c.g, th = c.th;
  const A = findPlace(d.from), B = findPlace(d.to);
  if (!A || !B) return SCENES.flow(c, { title: d.label || '', steps: [{ icon: 'pin', label: d.from || '' }, { icon: 'pin', label: d.to || '' }], packet: '', note: '' });
  const view0 = frameView([A, B], 900), view = { ...view0, s: view0.s * 0.82 };
  const start = { lon: view.lon + 50, lat: view.lat * 0.4, s: 330 };
  const qv = Ease.inOutCubic(clamp((c.t - 0.1) / 1.0)), V = lerpView(start, view, qv), cx = W / 2, cy = MID + 40;
  const P = orthoProj(V.lon, V.lat, V.s, cx, cy);
  drawWorld(g, th, P, V.s, cx, cy, null);
  /* great circle between the two, lifted into an arc */
  const va = [Math.cos(A.lat * D2R) * Math.cos(A.lon * D2R), Math.cos(A.lat * D2R) * Math.sin(A.lon * D2R), Math.sin(A.lat * D2R)];
  const vb = [Math.cos(B.lat * D2R) * Math.cos(B.lon * D2R), Math.cos(B.lat * D2R) * Math.sin(B.lon * D2R), Math.sin(B.lat * D2R)];
  const om = Math.acos(clamp(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2], -1, 1)) || 1e-6;
  const at = u => { const s0 = Math.sin((1 - u) * om) / Math.sin(om), s1 = Math.sin(u * om) / Math.sin(om); const v = [0, 1, 2].map(k => s0 * va[k] + s1 * vb[k]); return P(Math.atan2(v[1], v[0]) / D2R, Math.asin(clamp(v[2], -1, 1)) / D2R, 1 + 0.22 * Math.sin(Math.PI * u) * Math.min(1, om)); };
  const t0 = Math.max(1.0, c.cue(d.cue, 1.1, 1.6)), t1 = Math.max(t0 + 0.9, Math.min(c.dur * 0.72, c.dur - 0.6)), q = Ease.inOutCubic(clamp((c.t - t0) / (t1 - t0)));
  c.mark(t0, 'whoosh_s'); c.mark(t1, 'impact');
  mapPin(c, ...P(A.lon, A.lat).slice(0, 2), 0.9, d.from, th.accent);
  if (q > 0) {
    g.save(); g.lineCap = 'round'; g.lineWidth = 8; g.strokeStyle = th.accent; g.setLineDash([2, 16]);
    g.beginPath(); const N = 60; for (let k = 0; k <= N * q; k++) { const [x, y] = at(k / N); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.restore();
    const [hx, hy] = at(q), [px, py] = at(Math.max(0, q - 0.02));
    if (q < 1) {
      glow(g, hx, hy, 90, th.accent2c, 0.8);
      const ang = Math.atan2(hy - py, hx - px);
      g.save(); g.translate(hx, hy); g.rotate(ang);
      if (d.mode === 'packet') { rr(g, -22, -22, 44, 44, 10); g.fillStyle = '#ffffff'; g.fill(); }
      else { g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(34, 0); g.lineTo(-18, -9); g.lineTo(-26, -34); g.lineTo(-34, -34); g.lineTo(-30, -6); g.lineTo(-40, -4); g.lineTo(-46, -16); g.lineTo(-52, -16); g.lineTo(-48, 0); g.lineTo(-52, 16); g.lineTo(-46, 16); g.lineTo(-40, 4); g.lineTo(-30, 6); g.lineTo(-34, 34); g.lineTo(-26, 34); g.lineTo(-18, 9); g.closePath(); g.fill(); }
      g.restore();
    }
  }
  if (c.t >= t1 - 0.05) mapPin(c, ...P(B.lon, B.lat).slice(0, 2), t1 - 0.05, d.to, th.accent2c);
  if (d.label) {
    const ql = c.in(t1 + 0.2, 0.45, Ease.outBack, null);
    if (ql > 0) { g.save(); g.translate(W / 2, BOTTOM - 20); g.scale(lerp(0.5, 1, ql), lerp(0.5, 1, ql)); pill(g, th, 0, 0, String(d.label).toUpperCase(), { size: 50, alpha: clamp(ql * 1.5) }); g.restore(); }
  }
};
