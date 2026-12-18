'use strict';
/* Motion Engine v2 - scene templates. One scene per beat; each draws its own animation from the beat's
   local time, so any frame can be rendered on its own (parallel, deterministic). */

class SceneCtx {
  constructor(eng, beat, t, g) {
    this.eng = eng; this.g = g; this.th = eng.th; this.beat = beat; this.d = beat.card || {};
    this.off = beat.index === 0 ? 0.6 : 0;          // the hook is already on screen at frame 0
    this.t = t + this.off;
    this.dur = beat.span[1] - beat.span[0] + this.off;
    this.cues = beat.cues || [];
    this.v = beat.variant || 0;
    this.r = rng(beat.seed || 1);
    this.rec = eng.recording ? eng.recorded : null;
  }
  p(t0, dur) { return clamp((this.t - t0) / dur); }
  /* eased progress of an entrance; also records a sound event when the engine is listening */
  in(t0, dur = 0.45, ease = Ease.outCubic, kind = 'pop', len = 0) {
    if (this.rec && kind) this.rec.push({ t: this.beat.span[0] + Math.max(0, t0 - this.off), kind, len });
    return ease(this.p(t0, dur));
  }
  mark(t0, kind, len = 0) { if (this.rec && kind) this.rec.push({ t: this.beat.span[0] + Math.max(0, t0 - this.off), kind, len }); }
  /* time (scene-local) when `word` is spoken in this beat, else the fallback */
  cue(word, fb, need = 0.85) {
    if (!word) return fb;
    const w = norm(String(word).split(/\s+/)[0]);
    /* a word spoken late in the beat still leaves `need` seconds for what follows it before the cut */
    for (const [cw, ct] of this.cues) if (cw === w) return Math.max(0, Math.min(ct - 0.1 + this.off, this.dur - need));
    return Math.min(fb, Math.max(0.3, this.dur - need));
  }
  /* time of the k-th of n items: their cue, else spread over the first 60% of the beat */
  slot(item, k, n, start = 0.2) {
    const span = Math.max(0.6, (this.dur - start) * 0.6);
    return this.cue(item && item.cue, start + (n > 1 ? (k * span) / (n - 1) : 0) * 0.85);
  }
  float(k = 0, amp = 8, speed = 1) { return Math.sin(this.t * 1.6 * speed + k * 1.7) * amp; }
}

/* ---------- shared blocks ---------- */
/* a short label that never spills out of its box: one line if it reads well, else two lines, and as a
   last resort squeezed to the width */
function boxLabel(g, s, x, y, maxW, o) {
  s = String(s || '').trim();
  if (!s) return 0;
  const fam = o.fam, maxS = o.size || 44, minS = o.min || 22, col = o.color || '#fff';
  const one = fitSize(g, s, fam, maxW, maxS, minS);
  if (textW(g, s, fam, one) <= maxW && (one >= Math.min(maxS, 32) || !/\s/.test(s))) {
    text(g, s, x, y, { fam, size: one, color: col }); return one;
  }
  for (let sz = maxS; sz >= minS; sz -= 2) {
    const lines = wrap(g, s, fam, sz, maxW);
    if (lines.length <= 2 && lines.every(l => textW(g, l, fam, sz) <= maxW)) {
      lines.forEach((l, i) => text(g, l, x, y + i * sz * 1.08, { fam, size: sz, color: col }));
      return sz * (1 + 1.08 * (lines.length - 1));
    }
  }
  const lines = wrap(g, s, fam, minS, maxW).slice(0, 2);
  lines.forEach((l, i) => {
    const w = textW(g, l, fam, minS);
    g.save(); g.translate(x, y + i * minS * 1.08); if (w > maxW) g.scale(maxW / w, 1);
    text(g, l, 0, 0, { fam, size: minS, color: col }); g.restore();
  });
  return minS * (1 + 1.08 * (lines.length - 1));
}
function popPill(c, s, x, y, t0, o = {}) {
  if (!s) return 0;
  const q = c.in(t0, 0.42, Ease.outBack, o.kind === undefined ? 'pop' : o.kind);
  if (q <= 0) return 0;
  const g = c.g;
  g.save(); g.translate(x, y); g.scale(lerp(0.5, 1, q), lerp(0.5, 1, q));
  const w = pill(g, c.th, 0, 0, String(s).toUpperCase(), { alpha: clamp(q * 1.5), size: o.size || 36, fill: o.fill, color: o.color });
  g.restore();
  return w;
}
function heading(c, s, y, t0, o = {}) {
  if (!s) return;
  const g = c.g, th = c.th, up = String(s).toUpperCase();
  const size = fitSize(g, up, th.head, o.w || CW, o.size || 92, 40);
  const q = c.in(t0, 0.55, Ease.outExpo, o.kind === undefined ? 'whoosh_s' : o.kind);
  const sh = o.shadow || FULL_BLEED.includes(c.d.type);       /* over 3D, maps and particles: a dark halo */
  g.save(); g.beginPath(); g.rect(0, y - size * 0.7 - (sh ? 30 : 0), W, size * 1.4 + (sh ? 60 : 0)); g.clip();
  text(g, up, W / 2, y + (1 - q) * size, { fam: th.head, size, color: o.color || th.text, alpha: q, glow: sh && !MEASURING ? 'rgba(0,0,0,0.85)' : null, blur: 28 });
  g.restore();
}
function subText(c, s, y, t0, o = {}) {
  if (!s) return 0;
  const g = c.g, th = c.th, size = o.size || 46;
  const lines = wrap(g, s, th.body, size, o.w || CW - 60).slice(0, o.max || 2);
  const sh = o.shadow || FULL_BLEED.includes(c.d.type);
  lines.forEach((ln, i) => {
    const q = c.in(t0 + i * 0.07, 0.5, Ease.outCubic, null);
    text(g, ln, W / 2, y + i * size * 1.3 + (1 - q) * 26, { fam: th.body, size, color: o.color || (sh ? th.text : th.muted), alpha: q, glow: sh && !MEASURING ? 'rgba(0,0,0,0.9)' : null, blur: 22 });
  });
  return lines.length * size * 1.3;
}
function footer(c, s, y, t0) {
  if (!s) return;
  const g = c.g, th = c.th;
  const size = fitSize(g, s, th.body, CW - 120, 50, 30);
  const q = c.in(t0, 0.5, Ease.outBack, 'pop');
  if (q <= 0) return;
  const w = textW(g, s, th.body, size) + 80, h = size * 1.9;
  g.save(); g.translate(W / 2, y); g.scale(lerp(0.7, 1, q), lerp(0.7, 1, q)); g.globalAlpha *= clamp(q * 1.4);
  panel(g, th, -w / 2, -h / 2, w, h, h / 2, { border: rgba(th.accent, 0.6), lw: 3 });
  text(g, s, 0, 2, { fam: th.body, size, color: th.text });
  g.restore();
}
function burst(c, x, y, t0, r0, color) {
  const q = c.p(t0, 0.55);
  if (q <= 0 || q >= 1) return;
  const g = c.g;
  g.save(); g.globalAlpha = (1 - q) * 0.8; g.lineWidth = 6 * (1 - q) + 1; g.strokeStyle = color;
  g.beginPath(); g.arc(x, y, r0 + q * r0 * 0.9, 0, TAU); g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = i * TAU / 8 + 0.2, d0 = r0 * (1.05 + q * 0.7), d1 = d0 + 30 * (1 - q);
    g.beginPath(); g.moveTo(x + Math.cos(a) * d0, y + Math.sin(a) * d0); g.lineTo(x + Math.cos(a) * d1, y + Math.sin(a) * d1); g.stroke();
  }
  g.restore();
}
function strikeLine(c, x, y, w, q, color) {
  if (q <= 0) return;
  const g = c.g;
  g.save(); g.fillStyle = color; g.globalAlpha *= 0.95;
  rr(g, x, y - 5, w * q, 10, 5); g.fill(); g.restore();
}

/* ---------- scenes ---------- */
const SCENES = {};

SCENES.title = (c, d) => {
  const g = c.g, th = c.th;
  const lines = String(d.headline || d.big || '').split('\n').map(s => s.trim()).filter(Boolean).map(s => s.toUpperCase());
  if (!lines.length) lines.push('');
  const size = Math.min(170, ...lines.map(l => fitSize(g, l, th.head, CW, 170, 60)));
  const lh = size * 1.02;
  const kick = d.kicker ? String(d.kicker).toUpperCase() : '';
  const subs = d.sub ? wrap(g, d.sub, th.body, 48, CW - 60).slice(0, 2) : [];
  const hgt = (kick ? 120 : 0) + lines.length * lh + (d.strike ? 110 : 0) + (subs.length ? 36 + subs.length * 62 : 0);
  let y = MID - hgt / 2;
  glow(g, W / 2, y + (kick ? 120 : 0) + lines.length * lh / 2, 620, th.accent, 0.17 * c.in(0, 0.8, Ease.outCubic, null));
  if (c.v === 2 && lines[0]) {           /* giant outline echo behind the headline */
    const gs = Math.min(fitSize(g, lines[0], th.head, W * 1.25, size * 1.7, 60), size * 1.7);
    g.save(); setFont(g, th.head, gs); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.globalAlpha = 0.10 * c.in(0, 1, Ease.outCubic, null); g.lineWidth = 3; g.strokeStyle = th.text;
    g.strokeText(lines[0], W / 2 + Math.sin(c.t * 0.4) * 30, y + (kick ? 120 : 0) + lh * 0.5); g.restore();
  }
  if (kick) { popPill(c, kick, W / 2, y + 44, 0, { size: 36 }); y += 120; }
  lines.forEach((ln, i) => {
    const q = c.in(0.06 + i * 0.11, 0.6, Ease.outExpo, i === 0 ? 'impact' : null);
    const cy = y + lh * (i + 0.5);
    const accentLine = (c.v === 1 && i === lines.length - 1 && lines.length > 1) || (c.v === 0 && lines.length === 1 && false);
    g.save(); g.beginPath(); g.rect(0, cy - lh * 0.62, W, lh * 1.24); g.clip();
    text(g, ln, W / 2, cy + (1 - q) * lh, { fam: th.head, size, color: accentLine ? th.accent : th.text });
    g.restore();
  });
  y += lines.length * lh;
  if (d.strike) {
    const s = String(d.strike), sz = fitSize(g, s, th.body, CW - 100, 60, 30);
    const q = c.in(0.3, 0.45, Ease.outCubic, null);
    text(g, s, W / 2, y + 58, { fam: th.body, size: sz, color: th.muted, alpha: q });
    const w = textW(g, s, th.body, sz) + 34;
    strikeLine(c, W / 2 - w / 2, y + 60, w, c.in(c.cue(d.strike_cue, 0.85), 0.42, Ease.inOutCubic, 'swipe'), th.danger);
    y += 110;
  }
  if (subs.length) subText(c, d.sub, y + 36 + 31, 0.5, { size: 48 });
};

function statLike(c, d, alert) {
  const g = c.g, th = c.th, col = alert ? th.danger : th.accent;
  const cueT = c.cue(d.cue, 0.15), t0 = Math.min(cueT, 0.5);
  const val = String(d.value || ''), pn = parseNum(val);
  const qc = c.in(t0, 1.0, Ease.outExpo, pn ? 'count' : 'impact', pn ? 1.0 : 0);
  const shown = pn ? fmtNum(pn, qc) : val;
  const size = fitSize(g, val + (pn ? '0' : ''), th.head, CW - 60, 300, 90);
  const lab = d.label ? String(d.label).toUpperCase() : '';
  const ls = lab ? fitSize(g, lab, th.head, CW, 72, 34) : 0;
  const subN = d.sub ? Math.min(2, wrap(g, d.sub, th.body, 46, CW - 60).length) : 0;
  const total = (d.kicker ? 100 : 0) + (alert ? 210 : 0) + size * 0.9 + (lab ? ls + 46 : 0) + (subN ? 20 + subN * 60 : 0);
  let y = MID - total / 2;
  if (d.kicker) { popPill(c, d.kicker, W / 2, y + 30, 0, { fill: col }); y += 100; }
  if (alert) {
    const qi = c.in(Math.max(0, t0 - 0.15), 0.45, Ease.outBack, null), pulse = 1 + 0.06 * Math.sin(c.t * 8);
    icon(g, 'warning', W / 2, y + 90, 170 * qi * pulse, col, { lw: 8, glow: col });
    y += 210;
  }
  const cy = y + size * 0.45;
  if (c.t > t0) for (let k = 0; k < 3; k++) {
    const rq = ((c.t - t0) * 0.55 + k / 3) % 1;
    g.save(); g.globalAlpha = (1 - rq) * 0.30; g.lineWidth = 4; g.strokeStyle = col;
    g.beginPath(); g.arc(W / 2, cy, 170 + rq * 420, 0, TAU); g.stroke(); g.restore();
  }
  glow(g, W / 2, cy, 480, col, 0.24 * qc);
  const late = cueT > t0 + 0.25;
  if (late) c.mark(cueT, 'impact');
  const punch = late ? 0.14 * bump(c.t - cueT, 0.08) : 0;
  const sq = Ease.outBack(clamp((c.t - t0) / 0.55));
  const hitT = late ? cueT : t0;
  const shake = alert && c.t > hitT ? Math.sin(c.t * 70) * 16 * Math.exp(-(c.t - hitT) * 5) : 0;
  g.save(); g.translate(W / 2 + shake, cy); g.scale(lerp(0.35, 1, sq) + punch, lerp(0.35, 1, sq) + punch);
  text(g, shown, 0, 0, { fam: th.head, size, color: col, glow: col, blur: 46, alpha: clamp(sq * 1.6) });
  g.restore();
  y += size * 0.9;
  if (lab) {
    const q = c.in(t0 + 0.3, 0.5, Ease.outCubic, null);
    text(g, lab, W / 2, y + 23 + ls / 2 + (1 - q) * 30, { fam: th.head, size: ls, color: th.text, alpha: q });
    y += ls + 46;
  }
  if (subN) subText(c, d.sub, y + 20 + 23, t0 + 0.5);
  if (alert && c.t > hitT && !MEASURING) {             /* red edge pulse */
    const a = 0.22 * (0.5 + 0.5 * Math.sin(c.t * 5)) * clamp((c.t - hitT) * 3);
    const gr = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.75);
    gr.addColorStop(0, rgba(col, 0)); gr.addColorStop(1, rgba(col, a));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
  }
}
SCENES.stat = (c, d) => statLike(c, d, false);
SCENES.alert = (c, d) => statLike(c, d, true);

SCENES.ring = (c, d) => {
  const g = c.g, th = c.th, cy = MID - 40, R = 300;
  if (d.kicker) popPill(c, d.kicker, W / 2, TOP + 20, 0);
  const t0 = c.cue(d.cue, 0.2), sweep = clamp(Number(d.sweep ?? 1));
  const q = c.in(t0, 1.25, Ease.inOutCubic, 'count', 1.2);
  g.save(); g.lineCap = 'round';
  for (let i = 0; i < 60; i++) {           /* tick marks */
    const a = -Math.PI / 2 + i * TAU / 60, on = i / 60 <= sweep * q;
    g.strokeStyle = on ? rgba(th.accent, 0.9) : rgba(th.text, 0.12); g.lineWidth = i % 5 ? 3 : 6;
    const r0 = R + 44, r1 = R + (i % 5 ? 58 : 70);
    g.beginPath(); g.moveTo(W / 2 + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(W / 2 + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.stroke();
  }
  g.lineWidth = 36; g.strokeStyle = rgba(th.text, 0.08);
  g.beginPath(); g.arc(W / 2, cy, R, 0, TAU); g.stroke();
  const a1 = -Math.PI / 2 + TAU * sweep * q;
  const grd = g.createLinearGradient(W / 2 - R, cy - R, W / 2 + R, cy + R);
  grd.addColorStop(0, th.accent2c); grd.addColorStop(1, th.accent);
  g.strokeStyle = grd; g.shadowColor = th.accent; g.shadowBlur = 30;
  g.beginPath(); g.arc(W / 2, cy, R, -Math.PI / 2, a1); g.stroke();
  g.restore();
  if (q > 0) glow(g, W / 2 + Math.cos(a1) * R, cy + Math.sin(a1) * R, 70, th.accent, 0.9);
  const pn = parseNum(d.value);
  const shown = pn ? fmtNum(pn, q) : String(d.value || '');
  const size = fitSize(g, String(d.value || '') + '0', th.head, R * 1.45, 190, 60);
  text(g, shown, W / 2, cy, { fam: th.head, size, color: th.text, alpha: clamp(q * 3) });
  let y = cy + R + 140;
  if (d.label) {
    const s = String(d.label).toUpperCase(), ls = fitSize(g, s, th.head, CW, 66, 34);
    const ql = c.in(t0 + 0.4, 0.5, Ease.outCubic, null);
    text(g, s, W / 2, y + (1 - ql) * 26, { fam: th.head, size: ls, color: th.text, alpha: ql });
    y += ls + 34;
  }
  subText(c, d.sub, y, t0 + 0.6, { size: 42 });
};

SCENES.list = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 4), n = items.length || 1;
  const rowH = n > 3 ? 132 : 150, gap = 26;
  const total = n * rowH + (n - 1) * gap;
  let top = MID - total / 2 + (d.title ? 40 : 0);
  if (d.title) heading(c, d.title, top - 110, 0, { size: 80 });
  items.forEach((it, k) => {
    const t0 = c.slot(it, k, n, 0.25);
    const q = c.in(0.1 + k * 0.12, 0.5, Ease.outExpo, k ? null : 'whoosh_s');
    const ql = c.in(t0, 0.35, Ease.outCubic, 'pop');
    if (q <= 0) return;
    const y = top + k * (rowH + gap), x = SAFE + (1 - q) * 300;
    const lit = clamp(ql);
    g.save(); g.globalAlpha *= clamp(q * 1.4);
    if (lit > 0) glow(g, x + 70, y + rowH / 2, 160, it.strike ? th.danger : th.accent, 0.25 * lit * (1 - clamp((c.t - t0) / 1.2)));
    panel(g, th, x, y, CW, rowH, 30, it.strike ? { border: rgba(th.danger, 0.2 + 0.4 * lit) } : { border: rgba(lit > 0.5 ? th.accent : th.text, lit > 0.5 ? 0.45 : 0.14) });
    const bx = x + 70, by = y + rowH / 2;
    g.beginPath(); g.arc(bx, by, 40 * (1 + 0.15 * bump(c.t - t0, 0.08)), 0, TAU);
    g.fillStyle = rgba(mixc(th.muted, it.strike ? th.danger : th.accent, lit), lerp(0.35, 1, lit)); g.fill();
    text(g, String(k + 1), bx, by + 3, { fam: th.head, size: 46, color: th.ink });
    const s = String(it.text || ''), sz = fitSize(g, s, th.body, CW - 170, 54, 28);
    const ts = it.strike ? c.in(t0 + 0.45, 0.4, Ease.inOutCubic, 'swipe') : 0;
    const col = it.strike ? mixc(th.text, th.muted, ts) : mixc(th.muted, th.text, lit);
    text(g, s, x + 135, by + 2, { fam: th.body, size: sz, color: rgba(col, lerp(0.55, 1, lit)), align: 'left' });
    if (it.strike) strikeLine(c, x + 128, by + 2, textW(g, s, th.body, sz) + 16, ts, th.danger);
    g.restore();
  });
  footer(c, d.footer, top + total + 110, c.slot(null, n - 1, n, 0.25) + 0.7);
};

SCENES.pairs = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 3), n = items.length || 1;
  const rowH = 210, gap = 40, total = n * rowH + (n - 1) * gap;
  const top = MID - total / 2 + (d.title ? 50 : 0);
  if (d.title) heading(c, d.title, top - 110, 0, { size: 78 });
  items.forEach((it, k) => {
    const y = top + k * (rowH + gap), cy = y + rowH / 2;
    const t0 = c.cue(it.cue, 0.2 + k * 0.9), t1 = Math.max(t0 + 0.5, c.cue(it.to_cue, t0 + 0.7));
    const q0 = c.in(t0, 0.45, Ease.outCubic, 'pop');
    if (q0 <= 0) return;
    g.save(); g.globalAlpha *= clamp(q0 * 1.5);
    const fs = String(it.from || ''), ts = String(it.to || '');
    const lw = 360, rw = 400;
    const fsz = fitSize(g, fs, th.body, lw - 40, 50, 26), tsz = fitSize(g, ts.toUpperCase(), th.head, rw - 40, 62, 28);
    panel(g, th, SAFE, y + 30, lw, rowH - 60, 28);
    text(g, fs, SAFE + lw / 2, cy, { fam: th.body, size: fsz, color: th.muted });
    const qs = c.in(t0 + 0.35, 0.4, Ease.inOutCubic, 'swipe');
    const fwid = textW(g, fs, th.body, fsz) + 20;
    strikeLine(c, SAFE + lw / 2 - fwid / 2, cy + 2, fwid, qs, th.danger);
    const qa = c.in(t1 - 0.2, 0.4, Ease.outCubic, null);
    arrow(g, SAFE + lw + 16, cy, SAFE + lw + 104, cy, qa, th.accent, 9, 26);
    const q1 = c.in(t1, 0.5, Ease.outBack, 'pop');
    if (q1 > 0) {
      const x = W - SAFE - rw;
      g.save(); g.translate(x + rw / 2, cy); g.scale(lerp(0.6, 1, q1), lerp(0.6, 1, q1)); g.globalAlpha *= clamp(q1 * 1.5);
      rr(g, -rw / 2, -(rowH - 60) / 2, rw, rowH - 60, 28); g.fillStyle = th.accent; g.fill();
      text(g, ts.toUpperCase(), 0, 3, { fam: th.head, size: tsz, color: th.ink });
      g.restore();
      burst(c, x + rw / 2, cy, t1, 130, th.accent);
    }
    g.restore();
  });
};

SCENES.compare = (c, d) => {
  const g = c.g, th = c.th, L = d.left || {}, R = d.right || {};
  const colW = 440, gap = 40, x0 = W / 2 - colW - gap / 2, x1 = W / 2 + gap / 2;
  const rows = Math.max((L.rows || []).length, (R.rows || []).length, 1);
  const h = 170 + rows * 96 + 40, y = MID - h / 2 - 30;
  const win = d.winner;
  const col = (side, x, from, t0) => {
    const q = c.in(t0, 0.55, Ease.outExpo, 'whoosh_s');
    if (q <= 0) return;
    const isWin = win === side, isLose = win && win !== side;
    const qw = isWin ? c.in(t0 + 1.4, 0.5, Ease.outBack, 'impact') : 0;
    g.save(); g.translate((1 - q) * from * 380, 0); g.globalAlpha *= clamp(q * 1.4) * (isLose ? lerp(1, 0.55, c.p(t0 + 1.4, 0.5)) : 1);
    const sc = 1 + 0.035 * qw;
    g.translate(x + colW / 2, y + h / 2); g.scale(sc, sc); g.translate(-(x + colW / 2), -(y + h / 2));
    if (isWin) glow(g, x + colW / 2, y + h / 2, 420, th.accent, 0.25 * qw);
    panel(g, th, x, y, colW, h, 34, isWin ? { border: rgba(th.accent, 0.4 + 0.6 * qw), lw: 4 } : {});
    const s = String((side === 'left' ? L : R).title || '').toUpperCase();
    text(g, s, x + colW / 2, y + 80, { fam: th.head, size: fitSize(g, s, th.head, colW - 60, 64, 30), color: isWin ? th.accent : th.text });
    ((side === 'left' ? L : R).rows || []).slice(0, 4).forEach((r, k) => {
      const qr = c.in(t0 + 0.3 + k * 0.22, 0.4, Ease.outCubic, k ? null : 'pop');
      const ry = y + 170 + k * 96 + 30;
      g.save(); g.globalAlpha *= qr;
      icon(g, r.good ? 'check' : 'cross', x + 52, ry, 44, r.good ? th.good : th.danger, { lw: 13 });
      const tt = String(r.text || '');
      const one = fitSize(g, tt, th.body, colW - 120, 40, 22);
      if (one >= 28 || !/\s/.test(tt)) text(g, tt, x + 92, ry + 2, { fam: th.body, size: Math.max(one, 26), color: th.text, align: 'left' });
      else {                                     /* too long for one readable line: two lines instead */
        const ls = wrap(g, tt, th.body, 30, colW - 120).slice(0, 2), sz = Math.min(30, ...ls.map(l => fitSize(g, l, th.body, colW - 120, 30, 26)));
        ls.forEach((ln, j) => text(g, ln, x + 92, ry + 2 + (j - (ls.length - 1) / 2) * sz * 1.1, { fam: th.body, size: sz, color: th.text, align: 'left' }));
      }
      g.restore();
    });
    if (isWin && qw > 0) {
      g.save(); g.translate(x + colW / 2, y - 6); g.scale(qw, qw);
      g.beginPath(); g.arc(0, 0, 44, 0, TAU); g.fillStyle = th.accent; g.fill();
      icon(g, 'check', 0, 2, 50, th.ink, { lw: 14 });
      g.restore();
    }
    g.restore();
  };
  col('left', x0, -1, 0.1);
  col('right', x1, 1, 0.35);
  if (d.verdict) footer(c, d.verdict, y + h + 90, 1.9);
};

SCENES.bars = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 4), n = items.length || 1;
  const mx = Math.max(1e-6, ...items.map(it => Number(it.value) || 0));
  const rowH = 150, total = n * rowH, top = MID - total / 2 + (d.title ? 30 : 0);
  if (d.title) heading(c, d.title, top - 100, 0, { size: 78 });
  const best = items.reduce((b, it, k) => (Number(it.value) > Number(items[b].value) ? k : b), 0);
  items.forEach((it, k) => {
    const y = top + k * rowH;
    const t0 = c.slot(it, k, n, 0.2), q = c.in(t0, 0.4, Ease.outCubic, null), qb = c.in(t0 + 0.1, 0.9, Ease.outExpo, 'rise', 0.8);
    if (q <= 0) return;
    g.save(); g.globalAlpha *= q;
    const lab = String(it.label || '');
    text(g, lab, SAFE, y + 22, { fam: th.body, size: fitSize(g, lab, th.body, CW - 200, 44, 24), color: th.text, align: 'left' });
    const bw = CW, by = y + 56, bh = 64;
    rr(g, SAFE, by, bw, bh, bh / 2); g.fillStyle = rgba(th.text, 0.08); g.fill();
    const fw = Math.max(bh, bw * (Number(it.value) / mx) * qb);
    const grd = g.createLinearGradient(SAFE, 0, SAFE + fw, 0);
    const isBest = k === best;
    grd.addColorStop(0, rgba(isBest ? th.accent : mixc(th.accent, th.muted, 0.55), 0.75)); grd.addColorStop(1, isBest ? th.accent : rgba(mixc(th.accent, th.muted, 0.55), 1));
    rr(g, SAFE, by, fw, bh, bh / 2); g.fillStyle = grd; g.fill();
    if (isBest) glow(g, SAFE + fw, by + bh / 2, 90, th.accent, 0.7 * qb);
    const pn = parseNum(it.display || it.value);
    const disp = pn ? fmtNum(pn, qb) : String(it.display || it.value);
    const dsz = 40, dw = textW(g, disp, th.head, dsz);
    const inside = fw > dw + 70;
    text(g, disp, inside ? SAFE + fw - 30 : SAFE + fw + 20, by + bh / 2 + 2, { fam: th.head, size: dsz, color: inside ? th.ink : th.text, align: inside ? 'right' : 'left' });
    g.restore();
  });
  if (d.note) footer(c, d.note, top + total + 70, c.slot(null, n - 1, n, 0.2) + 1.0);
};

SCENES.equation = (c, d) => {
  const g = c.g, th = c.th, parts = (d.parts || []).slice(0, 7);
  const ops = new Set(['+', '-', '−', '×', 'x', '÷', '/', '=', '→', '->', '≈', '<', '>', '?', 'vs', 'VS']);
  const isOp = p => ops.has(String(p.text).trim());
  const size = 70;
  const widths = parts.map(p => isOp(p) ? 70 : Math.max(150, textW(g, String(p.text).toUpperCase(), th.head, size) + 70));
  /* wrap into rows that fit the content width */
  const rows = [[]]; let wsum = 0;
  parts.forEach((p, i) => { if (wsum + widths[i] > CW && rows[rows.length - 1].length) { rows.push([]); wsum = 0; } rows[rows.length - 1].push(i); wsum += widths[i] + 18; });
  const rowH = 210, top = MID - (rows.length * rowH) / 2 + 20;
  if (d.kicker) popPill(c, d.kicker, W / 2, top - 130, 0);
  rows.forEach((row, ri) => {
    const rw = row.reduce((s, i) => s + widths[i], 0) + (row.length - 1) * 18;
    let x = W / 2 - rw / 2;
    const cy = top + ri * rowH + rowH / 2 - 30;
    row.forEach(i => {
      const p = parts[i], w = widths[i], t0 = c.cue(p.cue, 0.15 + i * 0.28);
      const q = c.in(t0, 0.45, Ease.outBack, isOp(p) ? null : 'pop');
      if (q > 0) {
        g.save(); g.translate(x + w / 2, cy); g.scale(lerp(0.4, 1, q), lerp(0.4, 1, q)); g.globalAlpha *= clamp(q * 1.6);
        const s = String(p.text).toUpperCase();
        if (isOp(p)) text(g, s === '->' ? '→' : s, 0, 0, { fam: th.head, size: 80, color: th.muted });
        else {
          rr(g, -w / 2, -62, w, 124, 30);
          if (p.accent) { g.fillStyle = th.accent; g.fill(); } else { g.fillStyle = rgba(th.text, 0.08); g.fill(); g.lineWidth = 3; g.strokeStyle = rgba(th.text, 0.18); g.stroke(); }
          text(g, s, 0, 3, { fam: th.head, size: fitSize(g, s, th.head, w - 40, size, 30), color: p.accent ? th.ink : th.text });
          if (p.accent) glow(g, 0, 0, w * 0.9, th.accent, 0.25);
          if (p.label) text(g, String(p.label), 0, 104, { fam: th.body, size: 34, color: th.muted });
        }
        g.restore();
      }
      x += w + 18;
    });
  });
  if (d.note) footer(c, d.note, top + rows.length * rowH + 60, c.cue(parts.length ? parts[parts.length - 1].cue : '', 0.15 + parts.length * 0.28) + 0.7);
};

SCENES.grid = (c, d) => {
  const g = c.g, th = c.th;
  const cols = clamp(Math.round(Number(d.cols) || 5), 1, 10), rows = clamp(Math.round(Number(d.rows) || 4), 1, 8);
  const n = cols * rows, fill = clamp(Math.round(Number(d.fill) || 0), 0, n);
  const gap = 18, cell = Math.min((CW - (cols - 1) * gap) / cols, (700 - (rows - 1) * gap) / rows);
  const gw = cols * cell + (cols - 1) * gap, gh = rows * cell + (rows - 1) * gap;
  const x0 = W / 2 - gw / 2, y0 = MID - gh / 2 - 20;
  if (d.title) heading(c, d.title, y0 - 110, 0, { size: 76 });
  const t0 = c.cue(d.cue, 0.2);
  c.mark(t0, 'rise', 0.8);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols), k = i % cols;
    const q = c.in(t0 + (r + k) * 0.035, 0.35, Ease.outBack, null);
    const on = i < fill, qf = on ? c.p(t0 + 0.55 + i * 0.03, 0.25) : 0;
    if (q <= 0) continue;
    const x = x0 + k * (cell + gap), y = y0 + r * (cell + gap), s = cell * lerp(0.3, 1, q);
    rr(g, x + (cell - s) / 2, y + (cell - s) / 2, s, s, s * 0.22);
    g.fillStyle = on ? rgba(mixc(rgba(th.text, 1), th.accent, qf), lerp(0.1, 1, qf)) : rgba(th.text, 0.10); g.fill();
    if (on && qf > 0.95) glow(g, x + cell / 2, y + cell / 2, cell * 0.9, th.accent, 0.12);
  }
  if (d.label) {
    const s = String(d.label), ls = fitSize(g, s, th.head, CW, 60, 30);
    const ql = c.in(t0 + 0.9, 0.5, Ease.outCubic, null);
    text(g, s.toUpperCase(), W / 2, y0 + gh + 90 + (1 - ql) * 26, { fam: th.head, size: ls, color: th.text, alpha: ql });
  }
};

SCENES.timeline = (c, d) => {
  const g = c.g, th = c.th, parts = (d.parts || []).slice(0, 5);
  const y = MID + 40, x0 = SAFE + 60, x1 = W - SAFE - 60;
  /* parts as chips on top: one row when it fits the width, else the chips shrink together */
  let ps = 52, cw = [], tw = 0;
  for (; ps >= 28; ps -= 2) {
    cw = parts.map(p => textW(g, String(p.text).toUpperCase(), th.head, ps) + ps * 1.15);
    tw = cw.reduce((a, b) => a + b, 0) + Math.max(0, parts.length - 1) * 16;
    if (tw <= CW + 40) break;
  }
  let x = W / 2 - tw / 2;
  parts.forEach((p, i) => {
    const q = c.in(c.cue(p.cue, 0.1 + i * 0.25), 0.4, Ease.outBack, 'pop');
    if (q > 0) {
      g.save(); g.translate(x + cw[i] / 2, y - 300); g.scale(lerp(0.5, 1, q), lerp(0.5, 1, q)); g.globalAlpha *= clamp(q * 1.5);
      rr(g, -cw[i] / 2, -ps * 0.92, cw[i], ps * 1.85, 26); g.fillStyle = p.accent ? th.accent : rgba(th.text, 0.09); g.fill();
      text(g, String(p.text).toUpperCase(), 0, 3, { fam: th.head, size: ps, color: p.accent ? th.ink : th.text });
      g.restore();
    }
    x += cw[i] + 16;
  });
  const t0 = 0.5 + parts.length * 0.25;
  const ql = c.in(t0, 1.2, Ease.inOutCubic, 'rise', 1.1);
  g.save(); g.lineCap = 'round'; g.lineWidth = 10; g.strokeStyle = rgba(th.text, 0.12);
  g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
  g.strokeStyle = th.accent; g.shadowColor = th.accent; g.shadowBlur = 24;
  g.beginPath(); g.moveTo(x0, y); g.lineTo(lerp(x0, x1, ql), y); g.stroke(); g.restore();
  const node = (xx, it, qq, right) => {
    if (qq <= 0) return;
    g.beginPath(); g.arc(xx, y, 26 * qq, 0, TAU); g.fillStyle = right ? th.accent : th.text; g.fill();
    const v = String(it.value || ''), l = String(it.label || '');
    const vs = fitSize(g, v, th.head, 420, 84, 34), ls = fitSize(g, l, th.body, 420, 40, 26);
    const half = Math.max(textW(g, v, th.head, vs), textW(g, l, th.body, ls)) / 2;   /* labels stay inside the frame */
    const tx = clamp(xx, SAFE + half, W - SAFE - half);
    text(g, v, tx, y + 100, { fam: th.head, size: vs, color: right ? th.accent : th.text, alpha: qq });
    text(g, l, tx, y + 170, { fam: th.body, size: ls, color: th.muted, alpha: qq });
  };
  node(x0 + 60, d.left || {}, c.in(t0 - 0.1, 0.4, Ease.outBack, null), false);
  node(x1 - 60, d.right || {}, c.in(t0 + 1.1, 0.45, Ease.outBack, 'impact'), true);
  if (ql > 0 && ql < 1) glow(g, lerp(x0, x1, ql), y, 60, th.accent, 0.9);
  if (d.note) footer(c, d.note, y + 300, t0 + 1.6);
};

/* --- new scenes for AI & tech explainers --- */
SCENES.chat = (c, d) => {
  const g = c.g, th = c.th;
  const pw = 920, ph = 820, px = W / 2 - pw / 2, py = MID - ph / 2 - 10;
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  g.save(); g.translate(0, (1 - q) * 200); g.globalAlpha *= clamp(q * 1.4);
  panel(g, th, px, py, pw, ph, 44, { a1: 0.13, a2: 0.05 });
  /* header */
  g.beginPath(); g.arc(px + 80, py + 78, 38, 0, TAU); g.fillStyle = th.accent; g.fill();
  icon(g, 'sparkle', px + 80, py + 78, 46, th.ink, { lw: 9 });
  text(g, d.name || 'AI Assistant', px + 140, py + 66, { fam: th.body, size: 40, color: th.text, align: 'left' });
  g.beginPath(); g.arc(px + 150, py + 104, 7, 0, TAU); g.fillStyle = th.good; g.fill();
  text(g, 'online', px + 166, py + 104, { fam: th.body, size: 28, color: th.muted, align: 'left' });
  g.fillStyle = rgba(th.text, 0.10); g.fillRect(px + 30, py + 148, pw - 60, 2);
  /* user bubble */
  const u = String(d.user || ''), us = 44;
  const ul = wrap(g, u, th.body, us, 600).slice(0, 3);
  const uw = Math.max(...ul.map(l => textW(g, l, th.body, us)), 80) + 70, uh = ul.length * us * 1.3 + 50;
  const tu = 0.35, qu = c.in(tu, 0.45, Ease.outBack, 'pop');
  let y = py + 190;
  if (qu > 0) {
    g.save(); g.translate(px + pw - 40 - uw, y); g.scale(lerp(0.6, 1, qu), lerp(0.6, 1, qu)); g.globalAlpha *= clamp(qu * 1.5);
    rr(g, 0, 0, uw, uh, 34); g.fillStyle = th.accent; g.fill();
    ul.forEach((l, i) => text(g, l, 35, 25 + us * 0.65 + i * us * 1.3, { fam: th.body, size: us, color: th.ink, align: 'left' }));
    g.restore();
  }
  y += uh + 40;
  /* typing dots, then the answer typed out */
  const a = String(d.ai || ''), as = 44, ta = tu + 0.9;
  const al = wrap(g, a, th.body, as, 640).slice(0, 5);
  const total = al.join(' ').length, typeDur = Math.min(2.6, 0.035 * total + 0.4);
  const qt = c.in(ta, typeDur, Ease.lin, 'type', typeDur);
  const aw = Math.max(...al.map(l => textW(g, l, th.body, as)), 120) + 70, ah = al.length * as * 1.3 + 50;
  if (c.t > tu + 0.4) {
    g.save();
    if (c.t < ta) {
      rr(g, px + 40, y, 170, 90, 34); g.fillStyle = rgba(th.text, 0.12); g.fill();
      for (let i = 0; i < 3; i++) { const b = Math.sin(c.t * 9 - i * 0.9) * 8; g.beginPath(); g.arc(px + 85 + i * 40, y + 45 - Math.max(0, b), 10, 0, TAU); g.fillStyle = rgba(th.text, 0.7); g.fill(); }
    } else {
      rr(g, px + 40, y, aw, ah, 34); g.fillStyle = rgba(th.text, 0.12); g.fill();
      let left = Math.floor(total * qt);
      al.forEach((l, i) => {
        const s = l.slice(0, Math.max(0, left)); left -= l.length + 1;
        text(g, s, px + 75, y + 25 + as * 0.65 + i * as * 1.3, { fam: th.body, size: as, color: th.text, align: 'left' });
        if (s.length && s.length < l.length) {
          const cx = px + 75 + textW(g, s, th.body, as) + 6;
          if (Math.floor(c.t * 3) % 2 === 0) { g.fillStyle = th.accent; g.fillRect(cx, y + 25 + i * as * 1.3 + 4, 5, as); }
        }
      });
    }
    g.restore();
  }
  g.restore();
  /* verdict stamp */
  if (d.verdict) {
    const tv = Math.max(ta + typeDur + 0.15, c.cue(d.cue, 0)), qv = c.in(tv, 0.35, Ease.outBack, 'stamp');
    if (qv > 0) {
      const col = d.good ? th.good : th.danger, s = String(d.verdict).toUpperCase();
      const sz = fitSize(g, s, th.head, 560, 96, 40), w = textW(g, s, th.head, sz) + 90;
      g.save(); g.translate(W / 2 + 150, py + ph - 90); g.rotate(-0.16); g.scale(lerp(2.2, 1, qv), lerp(2.2, 1, qv)); g.globalAlpha *= clamp(qv * 1.3);
      rr(g, -w / 2, -sz * 0.85, w, sz * 1.7, 22); g.lineWidth = 9; g.strokeStyle = col; g.stroke();
      g.fillStyle = rgba(col, 0.16); g.fill();
      text(g, s, 0, 4, { fam: th.head, size: sz, color: col });
      g.restore();
    }
  }
};

SCENES.lock = (c, d) => {
  const g = c.g, th = c.th;
  const plain = String(d.plain || 'hello').slice(0, 18), cipher = String(d.cipher || '').slice(0, 18) || scramble(plain, 0, 7);
  const t0 = c.cue(d.cue, 0.9);
  const qs = c.in(t0, 0.9, Ease.lin, 'glitch', 0.9);
  const shown = qs <= 0 ? plain : qs >= 1 ? cipher : (qs < 0.5 ? scramble(plain, 1 - qs * 2, 3) : scramble(cipher, (qs - 0.5) * 2, 5));
  /* text box */
  const by = TOP + 90, q0 = c.in(0.1, 0.45, Ease.outBack, 'pop');
  const fsz = fitSize(g, shown + 'MM', 'DejaVuSans-Bold', CW - 160, 78, 34);
  if (q0 > 0) {
    g.save(); g.translate(W / 2, by); g.scale(lerp(0.6, 1, q0), lerp(0.6, 1, q0)); g.globalAlpha *= clamp(q0 * 1.5);
    const bw = Math.max(520, textW(g, cipher + 'MM', 'DejaVuSans-Bold', fsz) + 120);
    panel(g, th, -bw / 2, -80, bw, 160, 32, qs >= 1 ? { border: rgba(th.accent, 0.8), lw: 4 } : {});
    text(g, shown, 0, 4, { fam: 'DejaVuSans-Bold', size: fsz, color: qs >= 1 ? (d.unlock ? th.danger : th.accent) : th.text, track: 0.08 });
    g.restore();
  }
  /* padlock: the shackle drops shut when the text is encrypted (or springs open when it is cracked) */
  const ly = MID + 30, s = 1.8, ql = c.in(0.25, 0.5, Ease.outBack, null);
  const qk = c.in(t0 + 0.75, 0.3, Ease.outBack, 'impact'), open = !!d.unlock;
  const shut = open ? 1 - qk : qk, hot = open ? (qk > 0.5 ? th.danger : th.text) : (shut > 0.5 ? th.accent : th.text);
  g.save(); g.translate(W / 2, ly); g.scale(s * ql, s * ql);
  glow(g, 0, 0, 220, hot, 0.18 + 0.2 * qk);
  g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 16; g.strokeStyle = hot;
  const lift = (1 - shut) * 46;
  g.beginPath(); g.moveTo(-52, -10); g.lineTo(-52, -70 - lift); g.arc(0, -70 - lift, 52, Math.PI, 0); g.lineTo(52, -10 - lift); g.stroke();
  rr(g, -86, -14, 172, 140, 24); g.fillStyle = hot === th.text ? rgba(th.text, 0.92) : hot; g.fill();
  g.beginPath(); g.arc(0, 40, 16, 0, TAU); g.fillStyle = th.ink; g.fill();
  g.fillRect(-6, 46, 12, 34);
  g.restore();
  if (qk > 0) burst(c, W / 2, ly + 60, t0 + 0.75, 230, open ? th.danger : th.accent);
  let y = ly + 300;
  if (d.label) {
    const st = String(d.label).toUpperCase(), ls = fitSize(g, st, th.head, CW, 70, 32);
    const q = c.in(t0 + 1.0, 0.5, Ease.outCubic, null);
    text(g, st, W / 2, y + (1 - q) * 26, { fam: th.head, size: ls, color: th.text, alpha: q }); y += ls + 34;
  }
  subText(c, d.sub, y, t0 + 1.2, { size: 42 });
};

SCENES.flow = (c, d) => {
  const g = c.g, th = c.th, steps = (d.steps || []).slice(0, 4), n = Math.max(1, steps.length);
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 76 });
  /* positions: a row for 2-3 steps, a zig-zag for 4 */
  const pos = [];
  if (n <= 3) { const span = n === 1 ? 0 : 720; for (let i = 0; i < n; i++) pos.push([W / 2 - span / 2 + (n === 1 ? 0 : (i * span) / (n - 1)), MID + 10]); }
  else { pos.push([300, MID - 170], [780, MID - 170], [780, MID + 230], [300, MID + 230]); }
  const R = n <= 3 ? 112 : 100;
  const times = steps.map((s, i) => c.slot(s, i, n, 0.25));
  const tp = Math.min(times[0], 0.6) + 0.4, cycle = Math.max(1.2, 0.8 * (n - 1));
  /* connectors */
  for (let i = 0; i < n - 1; i++) {
    const [ax, ay] = pos[i], [bx, by] = pos[i + 1];
    const ql = c.in(times[i] + 0.25, 0.45, Ease.inOutCubic, null);
    const ang = Math.atan2(by - ay, bx - ax);
    const sx = ax + Math.cos(ang) * (R + 14), sy = ay + Math.sin(ang) * (R + 14);
    const ex = bx - Math.cos(ang) * (R + 14), ey = by - Math.sin(ang) * (R + 14);
    g.save(); g.setLineDash([20, 14]); g.lineDashOffset = -c.t * 70; g.lineWidth = 9; g.lineCap = 'round'; g.strokeStyle = rgba(th.accent, 0.75);
    g.beginPath(); g.moveTo(sx, sy); g.lineTo(lerp(sx, ex, ql), lerp(sy, ey, ql)); g.stroke(); g.restore();
  }
  steps.forEach((st, i) => {
    const q = c.in(0.1 + i * 0.12, 0.5, Ease.outBack, null);
    const lit = clamp(c.in(times[i], 0.35, Ease.outCubic, 'pop'));
    if (q <= 0) return;
    const [x, y] = pos[i];
    const hot = c.t > tp && n > 1 ? Math.max(0, 1 - Math.abs((((c.t - tp) / cycle) % 1) * (n - 1) - i) * 2.5) : 0;
    const sc = lerp(0.3, 1, q) * (1 + 0.08 * hot + 0.12 * bump(c.t - times[i], 0.08));
    g.save(); g.translate(x, y + c.float(i, 6)); g.scale(sc, sc); g.globalAlpha *= clamp(q * 1.5) * lerp(0.45, 1, lit);
    glow(g, 0, 0, R * 2, th.accent, 0.15 + 0.35 * hot);
    g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fillStyle = rgba(mixc(th.bg1, th.accent, 0.12 + 0.25 * hot), 0.96); g.fill();
    g.lineWidth = 5; g.strokeStyle = rgba(th.accent, 0.5 + 0.5 * hot); g.stroke();
    icon(g, st.icon || 'sparkle', 0, 0, R * 1.05, th.text, { lw: 8 });
    /* labels share the row without touching and stay inside the frame (outer ones slide inward) */
    const lab = String(st.label || '').toUpperCase(), lmax = n === 3 ? 280 : 340;
    const lw = Math.min(lmax, textW(g, lab, th.head, fitSize(g, lab, th.head, lmax, 46, 24)));
    const lx = clamp(x, SAFE + 10 + lw / 2, W - SAFE - 10 - lw / 2) - x;
    boxLabel(g, lab, lx / sc, R + 58, lmax, { fam: th.head, size: 46, min: 24, color: th.text });
    g.restore();
    burst(c, x, y, times[i], R + 10, th.accent);
  });
  /* travelling packet, drawn over the steps */
  if (c.t > tp && n > 1) {
    const u = ((c.t - tp) / cycle) % 1, seg = Math.min(n - 2, Math.floor(u * (n - 1))), f = Ease.inOutCubic(u * (n - 1) - seg);
    const [ax, ay] = pos[seg], [bx, by] = pos[seg + 1];
    const x = lerp(ax, bx, f), y = lerp(ay, by, f);
    for (let k = 1; k <= 5; k++) { const ff = Math.max(0, f - k * 0.035); glow(g, lerp(ax, bx, ff), lerp(ay, by, ff), 40 - k * 5, th.accent2c, 0.35 - k * 0.05); }
    glow(g, x, y, 70, th.accent2c, 0.9);
    if (d.packet) pill(g, th, x, y - R - 70, String(d.packet).toUpperCase(), { size: 30, fill: th.accent2c, color: th.ink });
    rr(g, x - 22, y - 22, 44, 44, 10); g.fillStyle = '#ffffff'; g.fill();
  }
  if (d.note) footer(c, d.note, (n <= 3 ? MID + 330 : MID + 460), times[n - 1] + 0.9);
};

SCENES.icons = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 4), n = Math.max(1, items.length);
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 80 });
  const pos = n === 1 ? [[W / 2, MID]] : n === 2 ? [[300, MID], [780, MID]] : n === 3 ? [[230, MID], [540, MID], [850, MID]]
    : [[300, MID - 190], [780, MID - 190], [300, MID + 220], [780, MID + 220]];
  const S = n === 1 ? 320 : n === 2 ? 280 : n === 3 ? 230 : 210;
  items.forEach((it, i) => {
    const t0 = c.slot(it, i, n, 0.2);
    const qg = c.in(0.08 + i * 0.1, 0.45, Ease.outBack, null);      /* placeholder in at once */
    const ql = c.in(t0, 0.4, Ease.outBack, 'pop');                   /* lights up when spoken */
    if (qg <= 0) return;
    const [x, y0] = pos[i], y = y0 + c.float(i, 7, 0.8);
    const sc = lerp(0.2, 1, qg) * (1 + 0.12 * bump(c.t - t0, 0.08));
    g.save(); g.translate(x, y); g.scale(sc, sc); g.globalAlpha *= clamp(qg * 1.5) * lerp(0.42, 1, clamp(ql));
    if (ql > 0) glow(g, 0, -20, S, th.accent, 0.22 * clamp(ql));
    panel(g, th, -S / 2, -S / 2 - 30, S, S, S * 0.24, { a1: 0.13, border: rgba(ql > 0.5 ? th.accent : th.text, ql > 0.5 ? 0.55 : 0.16) });
    icon(g, it.icon || 'sparkle', 0, -30, S * 0.5, rgba(mixc(th.muted, th.accent, clamp(ql)), 1), { lw: 8, glow: ql > 0.5 ? th.accent : '', blur: 18 });
    const lab = String(it.label || '').toUpperCase();
    boxLabel(g, lab, 0, S / 2 + 30, n === 3 ? 280 : 420, { fam: th.head, size: n === 3 ? 44 : 50, min: 22, color: th.text });
    g.restore();
    burst(c, x, y - 30, t0, S * 0.55, th.accent);
  });
  footer(c, d.footer, n <= 3 ? MID + S / 2 + 190 : MID + 220 + S / 2 + 150, c.slot(null, n - 1, n, 0.2) + 0.9);
};

const CODE_KW = new Set(['def', 'return', 'if', 'else', 'for', 'while', 'import', 'from', 'const', 'let', 'var', 'function', 'class', 'true', 'false', 'null', 'none', 'true;', 'print', 'await', 'async', 'new', 'in', 'and', 'or', 'not']);
SCENES.code = (c, d) => {
  const g = c.g, th = c.th, lines = (d.lines || []).slice(0, 6).map(String);
  const fs = Math.min(46, ...lines.map(l => fitSize(g, l || ' ', 'DejaVuSans-Bold', CW - 140, 46, 24)));
  const lh = fs * 1.55, bh = 120 + lines.length * lh + 50, bw = CW + 20, bx = W / 2 - bw / 2, by = MID - bh / 2 - 20;
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  g.save(); g.translate(0, (1 - q) * 160); g.globalAlpha *= clamp(q * 1.4);
  rr(g, bx, by, bw, bh, 30); g.fillStyle = rgba('#06080d', 0.9); g.fill(); g.lineWidth = 3; g.strokeStyle = rgba(th.text, 0.16); g.stroke();
  ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { g.beginPath(); g.arc(bx + 50 + i * 40, by + 50, 13, 0, TAU); g.fillStyle = col; g.fill(); });
  if (d.title) text(g, String(d.title), W / 2, by + 52, { fam: th.body, size: 34, color: th.muted });
  let tcur = 0.45;
  const chars = Math.max(1, lines.reduce((a, l) => a + l.length, 0));
  const perChar = Math.min(0.045, Math.max(0.012, (c.dur * 0.62 - 0.45 - 0.12 * lines.length) / chars));
  lines.forEach((ln, i) => {
    const dur = Math.max(0.2, ln.length * perChar);
    const qt = c.in(tcur, dur, Ease.lin, 'type', dur);
    const shownN = Math.floor(ln.length * qt), y = by + 120 + i * lh + lh / 2;
    let x = bx + 60;
    setFont(g, 'DejaVuSans-Bold', fs); g.textBaseline = 'middle'; g.textAlign = 'left';
    const toks = ln.match(/(\s+|"[^"]*"?|'[^']*'?|[A-Za-z_]+|[0-9.]+|#.*|\/\/.*|.)/g) || [];
    let used = 0;
    for (const tk of toks) {
      if (used >= shownN) break;
      const part = tk.slice(0, shownN - used); used += tk.length;
      let col = th.text;
      if (/^(#|\/\/)/.test(tk)) col = th.muted;
      else if (/^["']/.test(tk)) col = th.accent2c;
      else if (/^[0-9.]+$/.test(tk)) col = th.accent;
      else if (CODE_KW.has(tk.toLowerCase())) col = th.accent;
      else if (/^[$>]$/.test(tk)) col = th.muted;
      g.fillStyle = col; g.fillText(part, x, y);
      x += g.measureText(part).width;
    }
    if (qt > 0 && (qt < 1 || i === lines.length - 1) && Math.floor(c.t * 2.5) % 2 === 0) { g.fillStyle = th.accent; g.fillRect(x + 4, y - fs * 0.55, fs * 0.55, fs * 1.1); }
    tcur += dur + 0.12;
  });
  g.restore();
  if (d.note) footer(c, d.note, by + bh + 110, tcur + 0.2);
};

SCENES.neural = (c, d) => {
  const g = c.g, th = c.th;
  const layers = Array.isArray(d.layers) && d.layers.length >= 2 ? d.layers.slice(0, 5).map(v => clamp(Math.round(v), 1, 7)) : [3, 5, 5, 2];
  const x0 = SAFE + 130, x1 = W - SAFE - 130, cy = MID + 20, hgt = 620;
  const L = layers.length, nodes = layers.map((m, li) => Array.from({ length: m }, (_, k) => [lerp(x0, x1, li / (L - 1)), cy - hgt / 2 + (hgt * (k + 0.5)) / m]));
  if (d.label) heading(c, d.label, TOP + 10, 0, { size: 78 });
  const qn = c.in(0.15, 0.8, Ease.outCubic, 'rise', 0.7);
  g.save(); g.lineWidth = 2.5;
  for (let li = 0; li < L - 1; li++) for (const a of nodes[li]) for (const b of nodes[li + 1]) {
    g.strokeStyle = rgba(th.text, 0.10 * qn); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(lerp(a[0], b[0], qn), lerp(a[1], b[1], qn)); g.stroke();
  }
  g.restore();
  /* signals: waves of pulses from left to right */
  const tw = 0.9;
  if (c.t > tw) {
    const ph = ((c.t - tw) * 0.9) % 1;
    const r2 = rng(Math.floor((c.t - tw) * 0.9) * 13 + 5);
    for (let li = 0; li < L - 1; li++) {
      const f = clamp(ph * (L - 1) - li);
      if (f <= 0 || f >= 1) continue;
      for (let s = 0; s < 6; s++) {
        const a = nodes[li][Math.floor(r2() * nodes[li].length)], b = nodes[li + 1][Math.floor(r2() * nodes[li + 1].length)];
        const x = lerp(a[0], b[0], f), y = lerp(a[1], b[1], f);
        g.save(); g.strokeStyle = rgba(th.accent, 0.5); g.lineWidth = 4; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(x, y); g.stroke(); g.restore();
        glow(g, x, y, 26, th.accent2c, 0.9);
      }
    }
  }
  nodes.forEach((layer, li) => layer.forEach((p, k) => {
    const q = c.in(0.1 + li * 0.15 + k * 0.03, 0.4, Ease.outBack, null);
    if (q <= 0) return;
    const act = c.t > tw ? Math.max(0, 1 - Math.abs(((c.t - tw) * 0.9 % 1) * (L - 1) - li) * 1.8) * (hash01(li * 7 + k, Math.floor((c.t - tw) * 0.9)) > 0.35 ? 1 : 0.2) : 0;
    g.beginPath(); g.arc(p[0], p[1], 26 * q, 0, TAU);
    g.fillStyle = rgba(mixc(th.bg1, th.accent, 0.25 + 0.75 * act), 1); g.fill();
    g.lineWidth = 4; g.strokeStyle = rgba(th.accent, 0.6 + 0.4 * act); g.stroke();
    if (act > 0.3) glow(g, p[0], p[1], 60, th.accent, 0.5 * act);
  }));
  const qi = c.in(0.6, 0.4, Ease.outBack, null);
  if (d.input) { g.save(); g.globalAlpha *= qi; pill(g, th, x0, cy + hgt / 2 + 80, String(d.input).toUpperCase(), { size: 32, fill: rgba(th.text, 0.14), color: th.text }); g.restore(); }
  if (d.output) { const qo = c.in(1.3, 0.45, Ease.outBack, 'pop'); g.save(); g.globalAlpha *= qo; pill(g, th, Math.min(x1, 940 - textW(g, String(d.output).toUpperCase(), th.body, 32, 0.14) / 2 - 40), cy + hgt / 2 + 80, String(d.output).toUpperCase(), { size: 32 }); g.restore(); }
  subText(c, d.sub, cy + hgt / 2 + 170, 1.4, { size: 42 });
};

SCENES.globe = (c, d) => {
  const g = c.g, th = c.th;
  if (d.label) heading(c, d.label, TOP + 10, 0.1, { size: 80 });
  const q = c.in(0.05, 0.9, Ease.lin, 'rise', 0.8);
  drawGlobe(g, th, W / 2, MID + 40, 320, c.t, { q, seed: c.beat.seed % 7 + 1, yaw: c.beat.seed % 6 });
  subText(c, d.sub, MID + 480, 0.8, { size: 44 });
};

SCENES.chip = (c, d) => {
  const g = c.g, th = c.th, cy = MID + 40;
  if (d.label) heading(c, d.label, TOP + 10, 0.1, { size: 80 });
  const q = c.in(0.05, 0.8, Ease.outBack, 'impact');
  const sway = Math.sin(c.t * 0.6) * 0.25;
  /* traces on the board, with pulses */
  const qt = c.in(0.4, 0.8, Ease.outCubic, 'rise', 0.6);
  g.save(); g.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const a = i * TAU / 16 + 0.2, side = Math.floor(((a + Math.PI / 4) % TAU) / (Math.PI / 2));
    const r0 = 230, r1 = r0 + (170 + 120 * hash01(i, 3)) * qt;
    const bend = (hash01(i, 9) - 0.5) * 0.5;
    const x0 = W / 2 + Math.cos(a) * r0, y0 = cy + Math.sin(a) * r0 * 0.62;
    const xm = W / 2 + Math.cos(a) * (r0 + (r1 - r0) * 0.5), ym = cy + Math.sin(a) * (r0 + (r1 - r0) * 0.5) * 0.62;
    const x1 = W / 2 + Math.cos(a + bend) * r1, y1 = cy + Math.sin(a + bend) * r1 * 0.62;
    g.strokeStyle = rgba(th.accent, 0.35); g.lineWidth = 5;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(xm, ym); g.lineTo(x1, y1); g.stroke();
    g.beginPath(); g.arc(x1, y1, 9, 0, TAU); g.fillStyle = rgba(th.accent, 0.8); g.fill();
    const u = (c.t * 0.7 + hash01(i, 1)) % 1;
    if (qt > 0.9) {
      const px = u < 0.5 ? lerp(x0, xm, u * 2) : lerp(xm, x1, (u - 0.5) * 2), py = u < 0.5 ? lerp(y0, ym, u * 2) : lerp(ym, y1, (u - 0.5) * 2);
      glow(g, px, py, 26, th.accent2c, 0.9);
    }
    void side;
  }
  g.restore();
  glow(g, W / 2, cy, 380, th.accent, 0.25 * q);
  const box = drawBox(g, W / 2, cy, 300 * lerp(0.5, 1, q), [1, 0.10, 1], [-1.0, 0.75 + sway, 0], mixc(th.bg1, '#3a3f4b', 0.6), { alpha: clamp(q * 1.4) });
  /* gold pins along the visible edges, and the glowing core on top */
  const P = box.project;
  g.save(); g.globalAlpha *= clamp(q * 1.4);
  for (let k = -3; k <= 3; k++) {
    for (const [ax, az, bx, bz] of [[k * 0.25, 1.0, k * 0.25, 1.16], [1.0, k * 0.25, 1.16, k * 0.25], [k * 0.25, -1.0, k * 0.25, -1.16], [-1.0, k * 0.25, -1.16, k * 0.25]]) {
      const a = P([ax, 0, az]), b = P([bx, 0, bz]);
      g.strokeStyle = '#e8c26a'; g.lineWidth = 7 * a[3]; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
  }
  const core = [[-0.5, -0.11, -0.5], [0.5, -0.11, -0.5], [0.5, -0.11, 0.5], [-0.5, -0.11, 0.5]].map(P);
  g.beginPath(); core.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath();
  g.fillStyle = rgba(th.accent, 0.85 + 0.15 * Math.sin(c.t * 4)); g.shadowColor = th.accent; g.shadowBlur = 40; g.fill();
  g.restore();
  const label = String(d.core || 'AI').toUpperCase().slice(0, 6);
  const ct = P([0, -0.11, 0]);
  const ql = c.in(0.7, 0.5, Ease.outBack, 'pop');
  text(g, label, ct[0], ct[1] - 150 - (1 - ql) * 40, { fam: th.head, size: fitSize(g, label, th.head, 420, 150, 50), color: th.text, glow: th.accent, blur: 40, alpha: ql });
  subText(c, d.sub, MID + 480, 1.0, { size: 44 });
};

SCENES.phone = (c, d) => {
  const g = c.g, th = c.th, lines = (d.lines || []).slice(0, 3).map(String);
  const q = c.in(0.05, 0.7, Ease.outCubic, 'whoosh_s');
  const times = lines.map((_, i) => 0.55 + i * 0.5);
  const anyCard = lines.length && c.t > times[0];
  /* the phone: app header and placeholder rows; the messages pop out of it as big cards */
  drawPhone(g, th, W / 2, MID - 10, 800, c.t, q, (gg, x, y, w, h) => {
    const app = String(d.app || '').toUpperCase();
    text(gg, app, x + w / 2, y + 120, { fam: th.head, size: fitSize(gg, app, th.head, w - 80, 44, 22), color: th.text });
    for (let i = 0; i < 4; i++) {
      rr(gg, x + 24, y + 190 + i * 130, w - 48, 104, 24); gg.fillStyle = rgba(th.text, 0.07); gg.fill();
      gg.beginPath(); gg.arc(x + 80, y + 242 + i * 130, 26, 0, TAU); gg.fillStyle = rgba(th.text, 0.10); gg.fill();
    }
  });
  if (anyCard && !MEASURING) { g.save(); g.globalAlpha = 0.35 * clamp((c.t - times[0]) * 3); g.fillStyle = th.bg1; g.fillRect(0, 0, W, H); g.restore(); }
  const cw = 820, chh = 150, top = MID - ((lines.length - 1) * (chh + 26)) / 2 - 10;
  lines.forEach((ln, i) => {
    const qi = c.in(times[i], 0.5, Ease.outBack, 'pop');
    if (qi <= 0) return;
    const cy = top + i * (chh + 26), x = W / 2 - cw / 2;
    g.save(); g.translate(W / 2, lerp(MID, cy, Ease.outCubic(clamp(qi)))); g.scale(lerp(0.35, 1, qi), lerp(0.35, 1, qi)); g.globalAlpha *= clamp(qi * 1.6);
    g.translate(-W / 2, 0);
    rr(g, x, -chh / 2, cw, chh, 34); g.fillStyle = rgba(mixc(th.bg1, '#ffffff', 0.10), 0.96); g.fill();
    g.lineWidth = 3; g.strokeStyle = rgba(i === lines.length - 1 && lines.length > 1 ? th.danger : th.text, 0.25); g.stroke();
    g.beginPath(); g.arc(x + 80, 0, 42, 0, TAU); g.fillStyle = i === 0 ? th.accent : th.accent2c; g.fill();
    icon(g, d.icon || 'chat', x + 80, 0, 46, th.ink, { lw: 9 });
    const parts = ln.split(':'), who = parts.length > 1 ? parts[0].trim() : '', msg = parts.length > 1 ? parts.slice(1).join(':').trim() : ln;
    if (who) text(g, who, x + 145, -30, { fam: th.head, size: 34, color: th.muted, align: 'left' });
    const ms = fitSize(g, msg, th.body, cw - 190, 42, 26);
    text(g, msg, x + 145, who ? 22 : 0, { fam: th.body, size: ms, color: th.text, align: 'left' });
    g.restore();
  });
  if (d.label) {
    const s = String(d.label).toUpperCase(), ql = c.in(times[times.length - 1] + 0.6, 0.5, Ease.outBack, 'pop');
    const ps = Math.min(44, fitSize(g, s, th.body, 720, 44, 26, 0.14));          /* clear of the right-hand buttons */
    if (ql > 0) { g.save(); g.translate(W / 2, BOTTOM + 10); g.scale(lerp(0.6, 1, ql), lerp(0.6, 1, ql)); pill(g, th, 0, 0, s, { size: ps, alpha: clamp(ql * 1.5) }); g.restore(); }
  }
};

SCENES.wave = (c, d) => {
  const g = c.g, th = c.th, cy = MID + 10;
  if (d.label) heading(c, d.label, TOP + 20, 0.05, { size: 82 });
  const q = c.in(0.15, 0.8, Ease.outCubic, 'rise', 0.7);
  if (c.v % 2 === 0) {
    for (let L = 0; L < 4; L++) {
      g.save(); g.lineWidth = L === 0 ? 8 : 4; g.strokeStyle = L === 0 ? th.accent : rgba(L % 2 ? th.accent2c : th.text, 0.35 - L * 0.06);
      if (L === 0) { g.shadowColor = th.accent; g.shadowBlur = 26; }
      g.beginPath();
      for (let x = SAFE; x <= W - SAFE; x += 6) {
        const u = (x - SAFE) / CW, env = Math.sin(Math.PI * u);
        const y = cy + env * q * (150 - L * 28) * Math.sin(u * (10 + L * 3) - c.t * (4 + L)) * (0.7 + 0.3 * Math.sin(c.t * 2 + L + u * 4));
        x === SAFE ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke(); g.restore();
    }
  } else {
    const nb = 28, bw = CW / nb;
    for (let i = 0; i < nb; i++) {
      const hgt = q * (60 + 320 * Math.abs(Math.sin(i * 0.7 + c.t * 3.1) * Math.cos(i * 0.31 - c.t * 1.7)));
      rr(g, SAFE + i * bw + 4, cy - hgt / 2, bw - 8, hgt, (bw - 8) / 2);
      g.fillStyle = rgba(mixc(th.accent2c, th.accent, i / nb), 0.9); g.fill();
    }
  }
  subText(c, d.sub, cy + 330, 0.7, { size: 46 });
};

SCENES.kinetic = (c, d) => {
  const g = c.g, th = c.th;
  const words = String(d.text || '').toUpperCase().split(/\s+/).filter(Boolean).slice(0, 12);
  const accent = norm(d.accent || '');
  const size = Math.min(160, ...words.map(w => fitSize(g, w, th.head, CW, 160, 56)));
  /* greedy lines */
  const lines = []; let cur = [];
  for (const w of words) {
    const tryL = [...cur, w].join(' ');
    if (cur.length && textW(g, tryL, th.head, size) > CW) { lines.push(cur); cur = [w]; } else cur.push(w);
  }
  if (cur.length) lines.push(cur);
  const lh = size * 1.08, top = MID - (lines.length * lh) / 2;
  /* word timing: the cue for each word if it is spoken, else even spacing */
  const used = new Set();
  let idx = 0;
  lines.forEach((ln, li) => {
    const lw = textW(g, ln.join(' '), th.head, size);
    let x = W / 2 - lw / 2;
    ln.forEach(w => {
      const nw = norm(w);
      let t0 = 0.1 + idx * 0.22;
      for (const [cw, ct] of c.cues) if (cw === nw && !used.has(ct)) { t0 = Math.max(0, ct - 0.08 + c.off); used.add(ct); break; }
      const q = c.in(t0, 0.38, Ease.outBack, idx ? null : 'pop');
      const ww = textW(g, w, th.head, size);
      if (q > 0) {
        const isAcc = accent && nw === accent;
        g.save(); g.translate(x + ww / 2, top + li * lh + lh / 2); g.rotate((1 - q) * (idx % 2 ? 0.2 : -0.2)); g.scale(lerp(1.8, 1, q), lerp(1.8, 1, q)); g.globalAlpha *= clamp(q * 1.6);
        if (isAcc) { rr(g, -ww / 2 - 18, -size * 0.62, ww + 36, size * 1.16, 18); g.fillStyle = th.accent; g.fill(); }
        text(g, w, 0, 4, { fam: th.head, size, color: isAcc ? th.ink : th.text });
        g.restore();
        if (isAcc) c.mark(t0, 'impact');
      }
      x += ww + textW(g, ' ', th.head, size);
      idx++;
    });
  });
};

SCENES.reveal = (c, d) => {
  const g = c.g, th = c.th;
  const word = String(d.word || '?').toUpperCase().slice(0, 10);
  const cols = 44, rows = 22, cell = Math.floor(CW / cols), gw = cols * cell, gh = rows * cell;
  const x0 = W / 2 - gw / 2, y0 = MID - gh / 2 - 40;
  if (!c.eng._mask || c.eng._maskWord !== word) {            /* the word at grid resolution */
    const m = layer(cols, rows), mg = m.g;
    mg.fillStyle = '#000'; mg.fillRect(0, 0, cols, rows);
    mg.fillStyle = '#fff'; mg.textAlign = 'center'; mg.textBaseline = 'middle';
    const fs = fitSize(mg, word, th.head, cols - 2, rows * 0.9, 4);
    setFont(mg, th.head, fs); mg.fillText(word, cols / 2, rows / 2 + 1);
    c.eng._mask = mg.getImageData(0, 0, cols, rows).data; c.eng._maskWord = word;
  }
  const mask = c.eng._mask;
  /* the word starts surfacing from the noise at once, snaps clear on its cue, and the payoff always
     gets a good second on screen before the cut */
  const t0 = Math.max(0.5, Math.min(c.cue(d.cue, 0.9), c.dur - 1.9));
  const qe = 0.42 * Ease.inOutSine(c.p(0.35, Math.max(0.3, t0 - 0.35)));
  const qd = qe + (1 - qe) * c.in(t0, 0.75, Ease.outCubic, 'rise', 0.75);
  const q0 = c.in(0, 0.4, Ease.outCubic, 'glitch', 0.3);
  const frame = Math.floor(c.t * 12);
  g.save(); g.globalAlpha *= q0;
  panel(g, th, x0 - 24, y0 - 24, gw + 48, gh + 48, 26, { a1: 0.06, a2: 0.02 });
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const on = mask[(r * cols + k) * 4] > 110;
    const settle = hash01(r * 3.1 + k * 0.7, 11) * 0.7;          /* each pixel denoises at its own moment */
    const s = clamp((qd - settle) / 0.3);
    const noise = hash01(r * 17 + k, frame + r);
    let col, a;
    if (s >= 1) { col = on ? th.accent : th.bg1; a = on ? 1 : 0.25; }
    else {
      const nc = noise > 0.66 ? th.accent2c : noise > 0.33 ? th.text : th.muted;
      col = mixc(nc, on ? th.accent : th.bg1, s); a = lerp(0.55 + 0.4 * noise, on ? 1 : 0.25, s);
    }
    g.fillStyle = rgba(col, a); g.fillRect(x0 + k * cell + 1, y0 + r * cell + 1, cell - 2, cell - 2);
  }
  g.restore();
  const qg = c.in(t0 + 0.75, 0.5, Ease.outCubic, 'impact');
  if (qg > 0) glow(g, W / 2, y0 + gh / 2, 520, th.accent, 0.25 * qg);
  let y = y0 + gh + 110;
  if (d.label) {
    const s = String(d.label).toUpperCase(), ql = c.in(t0 + 0.6, 0.45, Ease.outCubic, null);
    text(g, s, W / 2, y + (1 - ql) * 26, { fam: th.head, size: fitSize(g, s, th.head, CW, 70, 32), color: th.text, alpha: ql }); y += 90;
  }
  subText(c, d.sub, y, t0 + 0.85, { size: 42 });
};

const SCENE_NAMES = Object.keys(SCENES);
