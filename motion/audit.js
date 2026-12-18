'use strict';
/* Motion Engine v3 - text audit for the QA gate. On sampled frames every text draw is recorded (where it
   lands after the camera, its size, colour and opacity) and checked: inside the frame, clear of the
   Facebook Reels buttons and caption area, big enough to read, not overlapping other text, and in
   enough contrast with what is actually behind it. */

const AUDIT = { on: false, rec: [], layer: null };    /* layer: tags text drawn now (e.g. the series badge) */
/* Facebook Reels draws its own UI here (1080 x 1920): top bar, the button rail on the right, the
   page name and caption block at the bottom. Text must stay clear of these boxes. */
const FB_ZONES = [{ name: 'top bar', x0: 0, y0: 0, x1: W, y1: 120 }, { name: 'right buttons', x0: 960, y0: 1120, x1: W, y1: 1700 },
  { name: 'bottom caption area', x0: 0, y0: 1650, x1: W, y1: H }];
(function () {
  const P = CanvasRenderingContext2D.prototype, of = P.fillText, os = P.strokeText;
  P.fillText = function (s, x, y, mw) { if (AUDIT.on) auditRecord(this, s, x, y, 'fill'); return of.call(this, s, x, y, mw); };
  P.strokeText = function (s, x, y, mw) { if (AUDIT.on) auditRecord(this, s, x, y, 'stroke'); return os.call(this, s, x, y, mw); };
})();
function auditRecord(g, s, x, y, kind) {
  s = String(s);
  if (!s.trim()) return;
  const m = /(\d+(?:\.\d+)?)px/.exec(g.font), size = m ? parseFloat(m[1]) : 0;
  const mt = g.measureText(s), T = g.getTransform();
  const a = mt.actualBoundingBoxAscent, dd = mt.actualBoundingBoxDescent, l = mt.actualBoundingBoxLeft, r = mt.actualBoundingBoxRight;
  const pts = [[x - l, y - a], [x + r, y - a], [x + r, y + dd], [x - l, y + dd]].map(([px, py]) => [T.a * px + T.c * py + T.e, T.b * px + T.d * py + T.f]);
  AUDIT.rec.push({
    s, kind, canvas: g.canvas, pts, size: size * Math.sqrt(Math.abs(T.a * T.d - T.b * T.c)),
    color: typeof g.fillStyle === 'string' ? g.fillStyle : null, alpha: g.globalAlpha, op: g.globalCompositeOperation, tag: AUDIT.layer,
    shadow: g.shadowBlur > 0 && g.shadowColor !== 'rgba(0, 0, 0, 0)',
  });
}
/* WCAG relative luminance of a CSS colour string (hex or rgb[a]) */
function relLum(css) {
  let r, g, b;
  const mm = /^rgba?\(([^)]+)\)/.exec(css);
  if (mm) [r, g, b] = mm[1].split(',').map(v => parseFloat(v));
  else if (/^#/.test(css)) [r, g, b] = hexRgb(css);
  else return null;
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const _LUT = (() => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) { const v = i / 255; t[i] = v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } return t; })();
/* contrast of a text colour against the pixels behind it: the typical luminance of the box's pixels
   that are clearly not text-coloured (outline strokes and pill fills count as background) */
function boxContrast(g, box, Lt) {
  const pad = 0.15 * (box[3] - box[1]);
  const x0 = Math.max(0, Math.floor(box[0] - pad)), y0 = Math.max(0, Math.floor(box[1] - pad)), x1 = Math.min(W, Math.ceil(box[2] + pad)), y1 = Math.min(H, Math.ceil(box[3] + pad));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const px = g.getImageData(x0, y0, x1 - x0, y1 - y0).data, bg = [];
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  let n = 0;
  for (let yy = 0; yy < y1 - y0; yy += step) for (let xx = 0; xx < x1 - x0; xx += step) {
    const k = (yy * (x1 - x0) + xx) * 4, L = 0.2126 * _LUT[px[k]] + 0.7152 * _LUT[px[k + 1]] + 0.0722 * _LUT[px[k + 2]];
    n++;
    if (Math.abs(L - Lt) > 0.12) bg.push(L);
  }
  if (bg.length < n * 0.12) return 1.0;                 /* almost nothing differs from the text colour */
  /* glows and anti-aliasing sit next to the letters: judge by the quartile furthest from the text colour */
  bg.sort((p, q) => p - q);
  const Lb = bg[Math.floor(bg.length * (Lt > 0.4 ? 0.25 : 0.75))];
  return (Math.max(Lt, Lb) + 0.05) / (Math.min(Lt, Lb) + 0.05);
}
