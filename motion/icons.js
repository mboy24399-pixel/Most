'use strict';
/* Motion Engine v2 - line icons drawn in a 100x100 box centred on (0,0). Names are part of the writer's schema. */

const ICONS = (() => {
  const P = Math.PI;
  const star = (n, r1, r2, rot = -P / 2) => {
    const pts = [];
    for (let i = 0; i < n * 2; i++) { const r = i % 2 ? r2 : r1, a = rot + i * P / n; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  };
  const D = {
    phone: (g, K) => { K.rect(-25, -44, 50, 88, 11); K.line(-8, -35, 8, -35); K.dot(0, 34, 4); },
    laptop: (g, K) => { K.rect(-36, -32, 72, 50, 6); K.poly([[-48, 26], [48, 26], [42, 35], [-42, 35]], true); },
    screen: (g, K) => { K.rect(-44, -36, 88, 58, 6); K.line(0, 23, 0, 34); K.line(-20, 36, 20, 36); },
    wifi: (g, K) => { for (const r of [48, 32, 16]) K.arc(0, 26, r, -P * 0.78, -P * 0.22); K.dot(0, 26, 5.5); },
    lock: (g, K) => {
      K.rect(-30, -6, 60, 48, 9);
      g.beginPath(); g.moveTo(-19, -6); g.lineTo(-19, -20); g.arc(0, -20, 19, P, 0); g.lineTo(19, -6); g.stroke();
      K.dot(0, 13, 5.5); K.line(0, 13, 0, 26);
    },
    unlock: (g, K) => {
      K.rect(-30, -6, 60, 48, 9);
      g.beginPath(); g.moveTo(-19, -6); g.lineTo(-19, -28); g.arc(0, -28, 19, P, 0); g.lineTo(19, -20); g.stroke();
      K.dot(0, 13, 5.5); K.line(0, 13, 0, 26);
    },
    key: (g, K) => { K.circle(-24, 0, 16); K.line(-8, 0, 44, 0); K.line(28, 0, 28, 14); K.line(40, 0, 40, 11); },
    chip: (g, K) => {
      K.rect(-28, -28, 56, 56, 7); K.frect(-12, -12, 24, 24, 3);
      for (const i of [-16, 0, 16]) { K.line(i, -28, i, -42); K.line(i, 28, i, 42); K.line(-28, i, -42, i); K.line(28, i, 42, i); }
    },
    cloud: (g, K) => {
      g.beginPath(); g.moveTo(-24, 26); g.lineTo(28, 26);
      g.arc(28, 10, 16, P / 2, -P / 2, true); g.arc(4, -4, 22, -0.18, -2.8, true); g.arc(-24, 8, 18, -1.3, P / 2, true);
      g.closePath(); g.stroke();
    },
    battery: (g, K) => { K.rect(-42, -22, 78, 44, 9); K.frect(38, -9, 9, 18, 3); K.frect(-33, -13, 42, 26, 4); },
    globe: (g, K) => { K.circle(0, 0, 40); K.ell(0, 0, 17, 40); K.line(-40, 0, 40, 0); K.line(-34, -20, 34, -20); K.line(-34, 20, 34, 20); },
    satellite: (g, K) => {
      K.rect(-12, -14, 24, 28, 5); K.rect(-46, -9, 26, 18, 2); K.rect(20, -9, 26, 18, 2);
      K.line(-20, 0, -12, 0); K.line(12, 0, 20, 0); K.line(0, -14, 0, -28); K.dot(0, -31, 4.5);
    },
    brain: (g, K) => {
      K.ell(-15, -2, 22, 32); K.ell(15, -2, 22, 32); K.line(0, -32, 0, 30);
      K.arc(-15, -10, 9, P * 0.2, P * 1.2); K.arc(15, 8, 9, P * 1.2, P * 2.2);
    },
    robot: (g, K) => {
      K.rect(-32, -22, 64, 50, 13); K.dot(-13, 0, 6); K.dot(13, 0, 6); K.line(-11, 15, 11, 15);
      K.line(0, -22, 0, -36); K.dot(0, -39, 5); K.line(-32, 2, -41, 2); K.line(32, 2, 41, 2);
    },
    camera: (g, K) => { K.rect(-42, -24, 84, 58, 11); K.circle(0, 5, 16); K.rect(-20, -35, 22, 11, 3); },
    image: (g, K) => { K.rect(-42, -34, 84, 68, 9); K.poly([[-32, 24], [-9, -2], [8, 15], [18, 5], [34, 24]]); K.circle(18, -14, 7); },
    mic: (g, K) => { K.rect(-13, -42, 26, 48, 13); K.arc(0, -2, 24, 0, P); K.line(0, 22, 0, 36); K.line(-15, 38, 15, 38); },
    shield: (g, K) => {
      g.beginPath(); g.moveTo(0, -43); g.lineTo(34, -31); g.lineTo(31, 8);
      g.quadraticCurveTo(25, 32, 0, 44); g.quadraticCurveTo(-25, 32, -31, 8); g.lineTo(-34, -31); g.closePath(); g.stroke();
      K.poly([[-14, 0], [-3, 12], [16, -10]]);
    },
    warning: (g, K) => { K.poly([[0, -42], [46, 38], [-46, 38]], true); K.line(0, -14, 0, 12); K.dot(0, 25, 4.5); },
    search: (g, K) => { K.circle(-9, -9, 27); K.line(11, 11, 39, 39); },
    chat: (g, K) => {
      g.beginPath(); g.roundRect(-44, -36, 88, 58, 16); g.stroke();
      K.poly([[-18, 22], [-28, 40], [2, 22]]); K.dot(-17, -7, 5); K.dot(0, -7, 5); K.dot(17, -7, 5);
    },
    code: (g, K) => { K.poly([[-18, -24], [-40, 0], [-18, 24]]); K.poly([[18, -24], [40, 0], [18, 24]]); K.line(9, -32, -9, 32); },
    database: (g, K) => {
      K.ell(0, -28, 36, 12); K.line(-36, -28, -36, 28); K.line(36, -28, 36, 28);
      K.ell(0, 0, 36, 12, 0, P); K.ell(0, 28, 36, 12, 0, P);
    },
    server: (g, K) => {
      K.rect(-40, -40, 80, 32, 7); K.rect(-40, 6, 80, 32, 7); K.dot(24, -24, 4.5); K.dot(24, 22, 4.5);
      K.line(-28, -24, 4, -24); K.line(-28, 22, 4, 22);
    },
    user: (g, K) => { K.circle(0, -16, 17); K.arc(0, 44, 34, P * 1.08, P * 1.92); },
    users: (g, K) => { K.circle(-14, -16, 15); K.arc(-14, 42, 30, P * 1.1, P * 1.9); K.circle(20, -22, 12); K.arc(20, 28, 24, P * 1.2, P * 1.85); },
    eye: (g, K) => {
      g.beginPath(); g.moveTo(-46, 0); g.quadraticCurveTo(0, -40, 46, 0); g.quadraticCurveTo(0, 40, -46, 0); g.stroke();
      K.circle(0, 0, 13); K.dot(0, 0, 5);
    },
    bolt: (g, K) => { K.poly([[8, -45], [-26, 6], [0, 6], [-8, 45], [26, -6], [0, -6]], true); },
    clock: (g, K) => { K.circle(0, 0, 41); K.line(0, 0, 0, -25); K.line(0, 0, 19, 9); },
    check: (g, K) => { K.poly([[-32, 2], [-9, 25], [34, -24]]); },
    cross: (g, K) => { K.line(-28, -28, 28, 28); K.line(28, -28, -28, 28); },
    star: (g, K) => { K.poly(star(5, 44, 19), true); },
    gear: (g, K) => {
      K.circle(0, 0, 13);
      g.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = i * P / 8, r = i % 2 ? 31 : 42;
        const a0 = a - P / 16, a1 = a + P / 16;
        if (i === 0) g.moveTo(Math.cos(a0) * r, Math.sin(a0) * r); else g.lineTo(Math.cos(a0) * r, Math.sin(a0) * r);
        g.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
      }
      g.closePath(); g.stroke();
    },
    signal: (g, K) => { [[-36, 22], [-15, 6], [6, -10], [27, -28]].forEach(([x, y]) => K.frect(x, y, 14, 38 - y, 4)); },
    bluetooth: (g, K) => { K.poly([[-18, -21], [18, 15], [0, 35], [0, -35], [18, -15], [-18, 21]]); },
    pin: (g, K) => {
      g.beginPath(); g.moveTo(0, 44); g.bezierCurveTo(-12, 26, -34, 6, -34, -12); g.arc(0, -12, 34, P, 0);
      g.bezierCurveTo(34, 6, 12, 26, 0, 44); g.stroke(); K.circle(0, -12, 12);
    },
    file: (g, K) => { K.poly([[-28, -43], [14, -43], [31, -26], [31, 43], [-28, 43]], true); K.poly([[14, -43], [14, -26], [31, -26]]); },
    zip: (g, K) => {
      K.poly([[-28, -43], [14, -43], [31, -26], [31, 43], [-28, 43]], true);
      for (let y = -36; y < 10; y += 11) K.line(y % 22 ? -4 : 4, y, y % 22 ? 4 : -4, y);
      K.rect(-8, 12, 16, 18, 3);
    },
    mail: (g, K) => { K.rect(-44, -30, 88, 60, 7); K.poly([[-42, -26], [0, 7], [42, -26]]); },
    bug: (g, K) => {
      K.ell(0, 6, 20, 30); K.line(0, -14, 0, 36); K.circle(0, -30, 10);
      for (const y of [-6, 8, 22]) { K.line(-20, y, -38, y - 8); K.line(20, y, 38, y - 8); }
      K.line(-5, -39, -14, -48); K.line(5, -39, 14, -48);
    },
    speaker: (g, K) => { K.poly([[-40, -12], [-22, -12], [2, -32], [2, 32], [-22, 12], [-40, 12]], true); K.arc(6, 0, 18, -P / 3, P / 3); K.arc(6, 0, 34, -P / 3, P / 3); },
    link: (g, K) => {
      g.save(); g.rotate(-P / 4);
      K.rect(-44, -14, 50, 28, 14); K.rect(-6, -14, 50, 28, 14);
      g.restore();
    },
    fingerprint: (g, K) => { for (const r of [10, 20, 30, 40]) K.arc(0, 8, r, P * 1.05, P * 1.95 + (r % 20 ? 0.6 : 0)); K.line(0, 8, 0, 36); },
    sparkle: (g, K) => { K.poly(star(4, 40, 11, 0), true); g.save(); g.translate(30, -30); K.poly(star(4, 14, 4, 0), true); g.restore(); },
    download: (g, K) => { K.line(0, -38, 0, 18); K.poly([[-20, -2], [0, 18], [20, -2]]); K.line(-36, 38, 36, 38); },
    upload: (g, K) => { K.line(0, 18, 0, -38); K.poly([[-20, -18], [0, -38], [20, -18]]); K.line(-36, 38, 36, 38); },
    bulb: (g, K) => { K.arc(0, -12, 27, P * 0.78, P * 2.22); K.poly([[-15, 10], [-13, 22], [13, 22], [15, 10]]); K.line(-12, 32, 12, 32); K.line(-7, 41, 7, 41); },
    memory: (g, K) => {
      K.rect(-46, -20, 92, 34, 5);
      for (const x of [-34, -12, 10]) K.frect(x, -12, 18, 18, 2);
      for (let x = -38; x <= 38; x += 10) K.line(x, 14, x, 24);
    },
    disk: (g, K) => { K.rect(-40, -32, 80, 64, 9); K.circle(10, 0, 16); K.dot(10, 0, 4); K.line(-28, 20, -16, 20); },
    play: (g, K) => { K.poly([[-16, -28], [28, 0], [-16, 28]], true); },
    headphones: (g, K) => { K.arc(0, 8, 38, P, 0); K.rect(-46, 6, 16, 34, 6); K.rect(30, 6, 16, 34, 6); },
    sun: (g, K) => { K.circle(0, 0, 17); for (let i = 0; i < 8; i++) { const a = i * P / 4; K.line(Math.cos(a) * 28, Math.sin(a) * 28, Math.cos(a) * 42, Math.sin(a) * 42); } },
    moon: (g, K) => { g.beginPath(); g.arc(0, 0, 38, P * 0.35, P * 1.65); g.arc(18, -2, 30, P * 1.45, P * 0.55, true); g.closePath(); g.stroke(); },
    heart: (g, K) => {
      g.beginPath(); g.moveTo(0, 38); g.bezierCurveTo(-52, 2, -32, -42, 0, -18); g.bezierCurveTo(32, -42, 52, 2, 0, 38); g.stroke();
    },
    hash: (g, K) => { K.line(-12, -38, -20, 38); K.line(16, -38, 8, 38); K.line(-34, -12, 38, -12); K.line(-38, 14, 34, 14); },
    trash: (g, K) => { K.poly([[-30, -24], [-24, 42], [24, 42], [30, -24]]); K.line(-40, -26, 40, -26); K.rect(-12, -40, 24, 14, 4); },
    router: (g, K) => { K.rect(-44, 0, 88, 32, 8); K.line(-26, 0, -34, -36); K.line(26, 0, 34, -36); K.dot(-24, 16, 4); K.dot(-8, 16, 4); },
    lightning: (g, K) => { K.poly([[8, -45], [-26, 6], [0, 6], [-8, 45], [26, -6], [0, -6]], true); },
    ai: (g, K) => { K.rect(-40, -40, 80, 80, 18); K.poly(star(4, 22, 6, 0), true); },
    target: (g, K) => { K.circle(0, 0, 40); K.circle(0, 0, 25); K.dot(0, 0, 8); },
    layers: (g, K) => { K.poly([[0, -36], [44, -14], [0, 8], [-44, -14]], true); K.poly([[-44, 6], [0, 28], [44, 6]]); K.poly([[-44, 24], [0, 46], [44, 24]]); },
  };
  return D;
})();
const ICON_NAMES = Object.keys(ICONS);

function icon(g, name, x, y, size, color, o = {}) {
  const fn = ICONS[name] || ICONS.sparkle;
  g.save();
  g.translate(x, y);
  g.rotate(o.rot || 0);
  const s = size / 100;
  g.scale(s, s);
  g.lineWidth = (o.lw || 7) ;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = color; g.fillStyle = color;
  g.globalAlpha *= o.alpha === undefined ? 1 : clamp(o.alpha);
  if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = (o.blur || 24) / s; }
  const K = (gg => ({
    rect: (x1, y1, w, h, r = 6) => { gg.beginPath(); gg.roundRect(x1, y1, w, h, r); gg.stroke(); },
    frect: (x1, y1, w, h, r = 4) => { gg.beginPath(); gg.roundRect(x1, y1, w, h, r); gg.fill(); },
    line: (x1, y1, x2, y2) => { gg.beginPath(); gg.moveTo(x1, y1); gg.lineTo(x2, y2); gg.stroke(); },
    circle: (x1, y1, r) => { gg.beginPath(); gg.arc(x1, y1, r, 0, TAU); gg.stroke(); },
    arc: (x1, y1, r, a0, a1, ccw = false) => { gg.beginPath(); gg.arc(x1, y1, r, a0, a1, ccw); gg.stroke(); },
    ell: (x1, y1, rx, ry, a0 = 0, a1 = TAU) => { gg.beginPath(); gg.ellipse(x1, y1, rx, ry, 0, a0, a1); gg.stroke(); },
    poly: (pts, close = false) => {
      gg.beginPath(); gg.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) gg.lineTo(pts[i][0], pts[i][1]);
      if (close) gg.closePath(); gg.stroke();
    },
    fpoly: pts => { gg.beginPath(); gg.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) gg.lineTo(p[0], p[1]); gg.closePath(); gg.fill(); },
    dot: (x1, y1, r) => { gg.beginPath(); gg.arc(x1, y1, r, 0, TAU); gg.fill(); },
  }))(g);
  fn(g, K);
  g.restore();
}
