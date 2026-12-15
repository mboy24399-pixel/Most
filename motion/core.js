'use strict';
/* Motion Engine v2 - core: maths, easing, colour, text and drawing helpers shared by every layer. */

const W = 1080, H = 1920, FPS = 30, TAU = Math.PI * 2;
const SAFE = 80, CW = W - 2 * SAFE;
const TOP = 300, BOTTOM = 1210, MID = (TOP + BOTTOM) / 2;   // scene band; captions live below it

const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const inv = (a, b, x) => clamp((x - a) / (b - a));

const Ease = {
  lin: t => t,
  inQuad: t => t * t,
  outQuad: t => 1 - (1 - t) * (1 - t),
  inCubic: t => t * t * t,
  outCubic: t => 1 - Math.pow(1 - t, 3),
  inOutCubic: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuart: t => 1 - Math.pow(1 - t, 4),
  outQuint: t => 1 - Math.pow(1 - t, 5),
  inExpo: t => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outExpo: t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutExpo: t => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2),
  inOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: t => { if (t <= 0) return 0; const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outBackSoft: t => { if (t <= 0) return 0; const c1 = 0.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outElastic: t => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * TAU / 3) + 1),
};

/* deterministic randomness: every video is reproducible from its seed */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const hash01 = (a, b = 0) => { let x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
const norm = w => String(w).toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9']+/g, '').replace(/^'+|'+$/g, '');

/* colour */
function hexRgb(h) {
  if (Array.isArray(h)) return h;
  h = String(h).replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(h, a = 1) { const [r, g, b] = hexRgb(h); return `rgba(${r | 0},${g | 0},${b | 0},${clamp(a)})`; }
function mixc(a, b, t) { a = hexRgb(a); b = hexRgb(b); return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
function lum(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const [r, g, b] = hexRgb(c); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function hsl2rgb(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
function rgb2hsl(c) {
  let [r, g, b] = hexRgb(c).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
  }
  return [h, s, l];
}
/* a second accent: the main accent's hue turned 40-150 degrees, same punch */
function secondAccent(acc, r) {
  const [h, s, l] = rgb2hsl(acc);
  const turn = lerp(40, 150, r) * (r > 0.5 ? 1 : -1);
  return hsl2rgb((h + turn + 360) % 360, clamp(s, 0.55, 0.95), clamp(l, 0.55, 0.68));
}

/* text */
const _fit = new Map();
function setFont(g, fam, size) { g.font = `${Math.round(size)}px "${fam}"`; }
function textW(g, s, fam, size, track = 0) {
  setFont(g, fam, size); g.letterSpacing = '0px';
  return g.measureText(s).width + track * size * Math.max(0, s.length - 1);
}
function fitSize(g, s, fam, maxW, maxSize, minSize = 26, track = 0) {
  const key = `${s}|${fam}|${maxW}|${maxSize}|${track}`;
  if (_fit.has(key)) return _fit.get(key);
  let size = maxSize;
  while (size > minSize && textW(g, s, fam, size, track) > maxW) size -= 2;
  _fit.set(key, size);
  return size;
}
function wrap(g, s, fam, size, maxW) {
  const words = String(s).split(/\s+/).filter(Boolean), lines = [];
  let cur = '';
  for (const w of words) {
    const tryL = cur ? cur + ' ' + w : w;
    if (cur && textW(g, tryL, fam, size) > maxW) { lines.push(cur); cur = w; } else cur = tryL;
  }
  if (cur) lines.push(cur);
  return lines;
}
/* draw text; o = {fam,size,color,align,base,alpha,stroke,strokeW,glow,blur,track} */
function text(g, s, x, y, o) {
  if (!s) return;
  g.save();
  setFont(g, o.fam, o.size);
  g.textAlign = o.align || 'center';
  g.textBaseline = o.base || 'middle';
  g.letterSpacing = o.track ? `${(o.track * o.size).toFixed(1)}px` : '0px';
  g.globalAlpha *= o.alpha === undefined ? 1 : clamp(o.alpha);
  if (o.stroke) {
    g.lineJoin = 'round'; g.lineWidth = o.strokeW || Math.max(6, o.size * 0.12); g.strokeStyle = o.stroke;
    g.strokeText(s, x, y);
  }
  if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = o.blur || 36; }
  g.fillStyle = o.color || '#fff';
  g.fillText(s, x, y);
  g.restore();
}
/* scramble: deterministic random glyphs that settle into the real text as q goes 0 -> 1 */
const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#$%&@*+=?<>';
function scramble(s, q, salt = 0) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const settle = (i + 1) / (s.length + 1);
    if (s[i] === ' ' || q >= settle) out += s[i];
    else out += GLYPHS[Math.floor(hash01(i + salt, Math.floor(q * 24)) * GLYPHS.length)];
  }
  return out;
}

/* numbers: "72%" -> count-up parts; null when the value is not a plain number */
function parseNum(v) {
  const m = String(v).match(/^([^0-9\-]*?)(-?[0-9][0-9,]*\.?[0-9]*)(.*)$/);
  if (!m || /[0-9]/.test(m[3]) || /[\/:]/.test(String(v))) return null;
  const raw = m[2].replace(/,/g, ''), num = parseFloat(raw);
  if (!isFinite(num)) return null;
  const dec = raw.includes('.') ? raw.split('.')[1].length : 0;
  return { pre: m[1], num, dec, post: m[3], commas: m[2].includes(',') };
}
function fmtNum(p, q) {
  let n = p.num * q;
  let s = n.toFixed(p.dec);
  if (p.commas) s = Number(s).toLocaleString('en-US', { minimumFractionDigits: p.dec, maximumFractionDigits: p.dec });
  return p.pre + s + p.post;
}

/* shapes */
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); }
let MEASURING = false;                 /* set while the engine measures layouts: soft glows don't count */
function glow(g, x, y, r, color, a) {
  if (a <= 0.003 || MEASURING) return;
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, rgba(color, a)); gr.addColorStop(0.45, rgba(color, a * 0.35)); gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
}
/* glass panel used by most scenes */
function panel(g, th, x, y, w, h, r = 34, o = {}) {
  g.save();
  rr(g, x, y, w, h, r);
  const gr = g.createLinearGradient(x, y, x, y + h);
  gr.addColorStop(0, rgba(o.tint || th.text, o.a1 ?? 0.11));
  gr.addColorStop(1, rgba(o.tint || th.text, o.a2 ?? 0.035));
  g.fillStyle = gr; g.fill();
  if (o.solid) { g.fillStyle = o.solid; g.fill(); }
  g.lineWidth = o.lw || 2.5;
  g.strokeStyle = o.border || rgba(th.text, 0.16);
  g.stroke();
  /* top highlight */
  g.globalAlpha *= 0.5; rr(g, x + 3, y + 3, w - 6, Math.min(h * 0.45, 90), r - 3);
  const hl = g.createLinearGradient(x, y, x, y + Math.min(h * 0.45, 90));
  hl.addColorStop(0, rgba('#ffffff', 0.10)); hl.addColorStop(1, rgba('#ffffff', 0));
  g.fillStyle = hl; g.fill();
  g.restore();
}
function pill(g, th, cx, cy, s, o = {}) {
  const fam = o.fam || th.body, size = o.size || 38, track = o.track ?? 0.14;
  const w = textW(g, s, fam, size, track) + (o.padX || 34) * 2, h = size * 1.75;
  g.save();
  g.globalAlpha *= o.alpha ?? 1;
  rr(g, cx - w / 2, cy - h / 2, w, h, h / 2);
  g.fillStyle = o.fill || th.accent; g.fill();
  if (o.border) { g.lineWidth = 3; g.strokeStyle = o.border; g.stroke(); }
  g.restore();
  text(g, s, cx + (track * size) / 2, cy + 2, { fam, size, color: o.color || th.ink, track, alpha: o.alpha ?? 1 });
  return w;
}
/* arrow from (x1,y1) to (x2,y2), drawn up to progress q */
function arrow(g, x1, y1, x2, y2, q, color, lw = 8, head = 26) {
  if (q <= 0) return;
  const x = lerp(x1, x2, q), y = lerp(y1, y2, q), a = Math.atan2(y2 - y1, x2 - x1);
  g.save(); g.strokeStyle = color; g.fillStyle = color; g.lineWidth = lw; g.lineCap = 'round';
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x - Math.cos(a) * head * 0.6, y - Math.sin(a) * head * 0.6); g.stroke();
  g.beginPath(); g.moveTo(x, y);
  g.lineTo(x - Math.cos(a - 0.5) * head, y - Math.sin(a - 0.5) * head);
  g.lineTo(x - Math.cos(a + 0.5) * head, y - Math.sin(a + 0.5) * head); g.closePath(); g.fill();
  g.restore();
}
/* bump: a quick attack and smooth decay (camera punches, flashes) */
function bump(x, tau = 0.07) { return x < 0 ? 0 : (x / tau) * Math.exp(1 - x / tau); }

/* an offscreen canvas */
function layer(w = W, h = H) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  /* willReadFrequently keeps the canvas in CPU memory: each page rasterises on its own core instead of
     queueing behind the shared (software) GPU process, and toDataURL needs no read-back */
  const g = c.getContext('2d', { willReadFrequently: true });
  return { c, g };
}
