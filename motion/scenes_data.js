'use strict';
/* Motion Engine v3 - data stories and type: bar-chart race, growing line, donut split, size scale,
   kinetic typography 2.0, particle swarm into a word, hyperspace warp. */

const PALETTE = th => [th.accent, th.accent2c, th.good, '#FFC24A', th.muted];
function fmtVal(v, ref) {
  const p = parseNum(ref);
  if (p) return fmtNum({ ...p, num: v }, 1);
  const a = Math.abs(v);
  return a >= 100 ? Math.round(v).toLocaleString('en-US') : a >= 10 ? v.toFixed(0) : v.toFixed(1);
}

/* ---------- race: bars re-rank as the years tick by ---------- */
SCENES.race = (c, d) => {
  const g = c.g, th = c.th, per = (d.periods || []).slice(0, 4).map(String);
  const items = (d.items || []).slice(0, 5).filter(it => Array.isArray(it.values) && it.values.length);
  if (!items.length) return SCENES.title(c, { headline: d.title || '' });
  const P = Math.max(1, Math.min(per.length || 1, ...items.map(it => it.values.length)));
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const t0 = 0.7, t1 = Math.max(t0 + 0.8 * (P - 1), c.dur * 0.82);
  const pos = P > 1 ? clamp((c.t - t0) / (t1 - t0)) * (P - 1) : 0, k = Math.min(P - 2, Math.floor(pos)), f = P > 1 ? Ease.inOutCubic(pos - Math.max(0, k)) : 0;
  for (let j = 1; j < P; j++) c.mark(t0 + (j - 0.5) * (t1 - t0) / (P - 1), 'count', 0.3);
  const val = (it, j) => Number(it.values[Math.min(j, it.values.length - 1)]) || 0;
  const cur = items.map(it => P > 1 ? lerp(val(it, Math.max(0, k)), val(it, Math.max(0, k) + 1), f) : val(it, 0));
  const rankAt = j => { const o = items.map((it, i) => [val(it, j), i]).sort((a, b) => b[0] - a[0]); const r = []; o.forEach(([, i], n) => { r[i] = n; }); return r; };
  const r0 = rankAt(Math.max(0, k)), r1 = P > 1 ? rankAt(Math.max(0, k) + 1) : r0;
  const vmax = Math.max(1e-9, ...cur), n = items.length, bh = 74, gap = 84, y0 = MID - ((n - 1) * (bh + gap)) / 2 + 40;
  const x0 = SAFE + 10, maxL = CW - 20, pal = PALETTE(th);
  items.forEach((it, i) => {
    const qi = c.in(0.2 + i * 0.1, 0.5, Ease.outCubic, i ? null : 'whoosh_s');
    if (qi <= 0) return;
    const rk = lerp(r0[i], r1[i], f), y = y0 + rk * (bh + gap);
    const vs = fmtVal(cur[i], it.values[0]) + (d.unit ? ' ' + d.unit : '');
    const vw = textW(g, vs, MONO, 42);
    const L = Math.max(40, (maxL - vw - 30) * (cur[i] / vmax)) * Ease.outCubic(qi);
    const col = pal[i % pal.length];
    g.save(); g.globalAlpha *= clamp(qi * 1.4);
    const gr = g.createLinearGradient(x0, 0, x0 + L, 0);
    gr.addColorStop(0, rgba(mixc(col, th.bg1, 0.35), 1)); gr.addColorStop(1, rgba(col, 1));
    rr(g, x0, y - bh / 2, L, bh, 18); g.fillStyle = gr; g.fill();
    const lab = String(it.label || '').toUpperCase();
    text(g, lab, x0 + 4, y - bh / 2 - 30, { fam: th.head, size: fitSize(g, lab, th.head, maxL, 42, 24), color: th.text, align: 'left' });
    g.restore();
    text(g, vs, x0 + L + 18, y + 2, { fam: MONO, size: 42, color: th.text, align: 'left', alpha: qi });
  });
  if (per.length) {
    const lab = per[Math.min(per.length - 1, Math.round(pos))];
    text(g, lab, SAFE + 6, y0 + (n - 1) * (bh + gap) + bh / 2 + 110, { fam: th.head, size: 110, color: th.accent, align: 'left', alpha: c.in(0.4, 0.5, Ease.outCubic, null) });
  }
};

/* ---------- line: a line grows across the chart and lands on the number ---------- */
SCENES.line = (c, d) => {
  const g = c.g, th = c.th, pts = (d.points || []).slice(0, 8).filter(p => isFinite(Number(p.y)));
  if (pts.length < 2) return SCENES.stat(c, { value: d.display || '', label: d.label || d.title || '' });
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const ys = pts.map(p => Number(p.y)), lo = Math.min(0, ...ys), hi = Math.max(...ys) * 1.12 || 1;
  const X0 = SAFE + 40, X1 = W - SAFE - 40, Y0 = MID + 260, Y1 = MID - 240;
  const P = pts.map((p, i) => [lerp(X0, X1, i / (pts.length - 1)), lerp(Y0, Y1, (Number(p.y) - lo) / (hi - lo))]);
  const qa = c.in(0.1, 0.5, Ease.outCubic, null);
  g.save(); g.globalAlpha *= qa;
  g.lineWidth = 3; g.strokeStyle = rgba(th.text, 0.12);
  for (let k = 0; k <= 4; k++) { const y = lerp(Y0, Y1, k / 4); g.beginPath(); g.moveTo(X0, y); g.lineTo(X1, y); g.stroke(); }
  g.lineWidth = 5; g.strokeStyle = rgba(th.text, 0.4); g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X1, Y0); g.stroke();
  [0, Math.floor((pts.length - 1) / 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i).forEach(i => {
    const s = String(pts[i].x || ''); if (s) text(g, s, P[i][0], Y0 + 52, { fam: th.body, size: 36, color: th.muted });
  });
  g.restore();
  const tA = 0.5, tB = Math.max(tA + 0.8, c.dur * 0.7), q = Ease.inOutCubic(clamp((c.t - tA) / (tB - tA)));
  c.mark(tA, 'rise', tB - tA);
  const segs = pts.length - 1, pos = q * segs, kk = Math.min(segs - 1, Math.floor(pos)), ff = pos - kk;
  const head = q >= 1 ? P[segs] : [lerp(P[kk][0], P[kk + 1][0], ff), lerp(P[kk][1], P[kk + 1][1], ff)];
  if (q > 0) {
    g.save();
    g.beginPath(); g.moveTo(P[0][0], Y0); g.lineTo(P[0][0], P[0][1]);
    for (let i = 1; i <= kk; i++) g.lineTo(P[i][0], P[i][1]);
    g.lineTo(head[0], head[1]); g.lineTo(head[0], Y0); g.closePath();
    const ar = g.createLinearGradient(0, Y1, 0, Y0); ar.addColorStop(0, rgba(th.accent, 0.35)); ar.addColorStop(1, rgba(th.accent, 0));
    g.fillStyle = ar; g.fill();
    g.beginPath(); g.moveTo(P[0][0], P[0][1]); for (let i = 1; i <= kk; i++) g.lineTo(P[i][0], P[i][1]); g.lineTo(head[0], head[1]);
    g.lineWidth = 12; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = th.accent; g.shadowColor = th.accent; g.shadowBlur = MEASURING ? 0 : 24; g.stroke();
    g.restore();
    glow(g, head[0], head[1], 120, th.accent, 0.6);
    g.beginPath(); g.arc(head[0], head[1], 18, 0, TAU); g.fillStyle = '#ffffff'; g.fill();
  }
  if (d.display) {
    const qd = c.in(tB, 0.45, Ease.outBack, 'pop');
    if (qd > 0) {
      const s = String(d.display), x = clamp(head[0], SAFE + 140, W - SAFE - 140), y = Math.max(Y1 - 40, head[1] - 110);
      g.save(); g.translate(x, y); g.scale(lerp(0.4, 1, qd), lerp(0.4, 1, qd)); pill(g, th, 0, 0, s, { size: 54, alpha: clamp(qd * 1.5) }); g.restore();
    }
  }
  if (d.label) subText(c, d.label, Y0 + 130, 0.5, { size: 44 });
};

/* ---------- donut: a whole split into parts, each slice labelled ---------- */
SCENES.donut = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 4).filter(it => Number(it.value) > 0);
  if (!items.length) return SCENES.ring(c, { value: d.center || '', label: d.title || '', sweep: 0.5 });
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const tot = items.reduce((a, it) => a + Number(it.value), 0), cx = W / 2, cy = MID + 50, R = 215, lw = 92, pal = PALETTE(th);
  const labels = [];
  let a = -Math.PI / 2;
  const qIn = c.in(0.1, 0.4, Ease.outCubic, 'whoosh_s');
  g.save(); g.globalAlpha *= qIn; g.lineWidth = lw; g.strokeStyle = rgba(th.text, 0.08); g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.stroke(); g.restore();
  items.forEach((it, i) => {
    const frac = Number(it.value) / tot, t0 = c.slot(it, i, items.length, 0.4);
    const q = c.in(t0, 0.55, Ease.outCubic, 'swipe');
    const a1 = a + frac * TAU * q;
    if (q > 0) {
      g.save(); g.lineWidth = lw * (1 + 0.08 * bump(c.t - t0 - 0.4, 0.1)); g.lineCap = 'butt'; g.strokeStyle = pal[i % pal.length];
      g.beginPath(); g.arc(cx, cy, R, a + 0.012, Math.max(a + 0.013, a1 - 0.012)); g.stroke(); g.restore();
      const am = a + frac * TAU / 2, ql = c.in(t0 + 0.35, 0.4, Ease.outBack, null);
      if (ql > 0) labels.push([am, ql, frac, it, i]);
    }
    a += frac * TAU;
  });
  for (const [am, ql, frac, it, i] of labels) {
    const lx = cx + Math.cos(am) * (R + lw / 2 + 105), ly = cy + Math.sin(am) * (R + lw / 2 + 70);
    const pct = `${Math.round(frac * 100)}%`, lab = String(it.label || '').toUpperCase();
    const x = clamp(lx, SAFE + 110, W - SAFE - 110);
    g.save(); g.globalAlpha *= clamp(ql * 1.5);
    text(g, pct, x, ly - 24, { fam: th.head, size: 62, color: pal[i % pal.length] });
    boxLabel(g, lab, x, ly + 30, 230, { fam: th.body, size: 34, min: 22, color: th.text });
    g.restore();
  }
  if (d.center) {
    const s = String(d.center), qc = c.in(0.5, 0.6, Ease.outBack, null), p = parseNum(s);
    const shown = p ? fmtNum(p, Ease.outCubic(clamp((c.t - 0.5) / 1.2))) : s;
    text(g, shown, cx, cy + 4, { fam: th.head, size: fitSize(g, s, th.head, R * 1.4, 110, 40) * lerp(0.5, 1, qc), color: th.text, alpha: qc });
  }
};

/* ---------- scale: things side by side by real size; the camera pulls back for each bigger one ---------- */
SCENES.scale = (c, d) => {
  const g = c.g, th = c.th, items = (d.items || []).slice(0, 4).filter(it => Number(it.value) > 0);
  if (!items.length) return SCENES.title(c, { headline: d.title || '' });
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const rs = items.map(it => Math.sqrt(Number(it.value)));      /* area shows the value */
  const times = items.map((it, i) => c.slot(it, i, items.length, 0.4));
  /* zoom so the newest item fills ~300 px radius; log-smooth between steps */
  let z = 300 / rs[0];
  for (let i = 1; i < items.length; i++) {
    const q = Ease.inOutCubic(clamp((c.t - times[i] + 0.1) / 0.6));
    if (q > 0) z = Math.exp(lerp(Math.log(z), Math.log(300 / Math.max(rs[i], ...rs.slice(0, i))), q));
  }
  const base = MID + 270, pal = PALETTE(th), shownAt = times.map((t, i) => (i ? t + 0.4 : t));
  /* lay them out left to right, touching, centred on the group's width at the current zoom */
  const shownR = rs.map(r => r * z), totalW = shownR.reduce((a, r, i) => a + (c.t >= shownAt[i] ? 2 * r + 40 : 0), 0);
  let x = W / 2 - Math.min(totalW, 99999) / 2;
  items.forEach((it, i) => {
    const q = c.in(shownAt[i], 0.55, Ease.outBack, i ? 'pop' : 'whoosh_s');
    if (q <= 0) return;
    const r = shownR[i] * q, cx = x + shownR[i];
    x += 2 * shownR[i] + 40;
    if (cx - r > W + 200) return;
    g.save();
    if (r > 3) {
      glow(g, cx, base - r, r * 1.6, pal[i % pal.length], 0.2);
      const gr = g.createRadialGradient(cx - r * 0.35, base - r * 1.35, r * 0.1, cx, base - r, r);
      gr.addColorStop(0, rgba(mixc(pal[i % pal.length], '#ffffff', 0.35), 1)); gr.addColorStop(1, rgba(pal[i % pal.length], 1));
      g.beginPath(); g.arc(cx, base - r, r, 0, TAU); g.fillStyle = gr; g.fill();
    } else { g.beginPath(); g.arc(cx, base - 3, 3, 0, TAU); g.fillStyle = pal[i % pal.length]; g.fill(); }
    g.restore();
    const vis = clamp((shownR[i] - 30) / 40);
    if (vis > 0) {
      const lab = String(it.label || '').toUpperCase(), disp = String(it.display || '');
      const lx = clamp(cx, SAFE + 130, W - SAFE - 130);
      g.save(); g.globalAlpha *= vis * clamp(q * 1.5);
      if (disp) text(g, disp, lx, base + 52, { fam: th.head, size: fitSize(g, disp, th.head, 300, 56, 26), color: pal[i % pal.length] });
      boxLabel(g, lab, lx, base + (disp ? 108 : 52), 300, { fam: th.body, size: 36, min: 22, color: th.text });
      g.restore();
    }
  });
  if (d.note) footer(c, d.note, base + 190, shownAt[shownAt.length - 1] + 0.7);
};

/* ---------- typo: kinetic typography 2.0 - every word arrives its own way, on its own word ---------- */
SCENES.typo = (c, d) => {
  const g = c.g, th = c.th, raw = String(d.text || '').trim();
  const words = raw.split(/\s+/).filter(Boolean).slice(0, 9).map(w => w.toUpperCase());
  if (!words.length) return;
  const acc = norm(String(d.accent || ''));
  /* layout: lines of up to ~14 characters, sized so the longest line fills the width */
  const lines = []; let cur = [];
  for (const w of words) { if (cur.length && (cur.join(' ') + ' ' + w).length > 13) { lines.push(cur); cur = []; } cur.push(w); }
  if (cur.length) lines.push(cur);
  const size = Math.min(200, ...lines.map(l => fitSize(g, l.join(' '), th.head, CW, 200, 60)));
  const lh = size * 1.06, y0 = MID - ((lines.length - 1) * lh) / 2;
  const sp = textW(g, ' ', th.head, size);
  /* when each word lands: its spoken cue, else spread over the first part of the beat */
  let wi = 0; const cueUsed = new Set();
  const when = words.map((w, i) => {
    if (c.beat.index === 0) return 0.05 + i * Math.min(0.09, 0.8 / words.length);
    const nw = norm(w);
    for (let k = 0; k < c.cues.length; k++) if (!cueUsed.has(k) && c.cues[k][0] === nw) { cueUsed.add(k); return Math.max(0, Math.min(c.cues[k][1] - 0.05 + c.off, c.dur - 0.8)); }
    return 0.1 + i * Math.min(0.28, (c.dur * 0.55) / words.length);
  });
  lines.forEach((ln, li) => {
    const lw = ln.reduce((a, w) => a + textW(g, w, th.head, size), 0) + sp * (ln.length - 1);
    let x = W / 2 - lw / 2;
    const y = y0 + li * lh;
    ln.forEach(w => {
      const i = wi++, ww = textW(g, w, th.head, size), t0 = when[i], isAcc = acc && norm(w) === acc;
      const mode = isAcc ? 4 : (i + c.v) % 4;
      const q = c.in(t0, 0.42, mode === 1 ? Ease.outBack : Ease.outExpo, i === 0 ? 'whoosh_s' : (isAcc ? 'impact' : 'pop'));
      const col = isAcc ? th.accent : th.text;
      if (q > 0) {
        g.save();
        const cx = x + ww / 2;
        if (mode === 0) {            /* mask reveal: rises out of a slot */
          g.beginPath(); g.rect(x - 10, y - size * 0.62, ww + 20, size * 1.24); g.clip();
          text(g, w, cx, y + (1 - q) * size * 1.1, { fam: th.head, size, color: col });
        } else if (mode === 1) {     /* scale punch */
          g.translate(cx, y); g.scale(lerp(1.8, 1, q), lerp(1.8, 1, q)); text(g, w, 0, 0, { fam: th.head, size, color: col, alpha: clamp(q * 2) });
        } else if (mode === 2) {     /* flip in on the X axis */
          g.translate(cx, y); g.scale(1, Math.max(0.02, q)); g.transform(1, 0, (1 - q) * 0.4, 1, 0, 0); text(g, w, 0, 0, { fam: th.head, size, color: col, alpha: clamp(q * 1.5) });
        } else if (mode === 3) {     /* slide in from the side with a smear */
          const dx = (1 - q) * 260 * (i % 2 ? 1 : -1);
          for (let k = 3; k >= 1; k--) text(g, w, cx + dx * (1 + k * 0.35), y, { fam: th.head, size, color: col, alpha: clamp(q * 1.5) * 0.12 * (1 - q) });
          text(g, w, cx + dx, y, { fam: th.head, size, color: col, alpha: clamp(q * 1.5) });
        } else {                     /* the accent word: slams in, gets underlined, shakes once */
          const sh = Math.sin((c.t - t0) * 70) * 9 * Math.exp(-(c.t - t0) * 9) * (c.t > t0 ? 1 : 0);
          g.translate(cx + sh, y); g.scale(lerp(2.4, 1, q), lerp(2.4, 1, q));
          text(g, w, 0, 0, { fam: th.head, size, color: col, alpha: clamp(q * 2), glow: MEASURING ? null : rgba(th.accent, 0.6), blur: 40 });
          const qu = c.in(t0 + 0.25, 0.35, Ease.inOutCubic, null);
          if (qu > 0) { g.fillStyle = th.accent; rr(g, -ww / 2, size * 0.5, ww * qu, size * 0.09, size * 0.045); g.fill(); }
        }
        g.restore();
      }
      x += ww + sp;
    });
  });
};

/* ---------- swarm: hundreds of particles fly together into a word ---------- */
SCENES.swarm = (c, d) => {
  const g = c.g, th = c.th, s = String(d.text || '').toUpperCase().slice(0, 12);
  const P = memo(c, 'swarm:' + s, () => {
    const L = layer(W, 600), gg = L.g, size = fitSize(gg, s, th.head, CW - 40, 330, 80);
    setFont(gg, th.head, size); gg.textAlign = 'center'; gg.textBaseline = 'middle'; gg.fillStyle = '#fff'; gg.fillText(s, W / 2, 300);
    const px = gg.getImageData(0, 0, W, 600).data, pts = [];
    const step = Math.max(7, Math.round(size / 26));
    for (let y = 0; y < 600; y += step) for (let x = 0; x < W; x += step) if (px[(y * W + x) * 4 + 3] > 140) pts.push([x, y - 300]);
    const r = rng(c.beat.seed + 21), out = [];
    const keep = Math.min(1, 1400 / Math.max(1, pts.length));
    for (const p of pts) if (r() < keep) out.push({ x: p[0], y: p[1], a: r() * TAU, rad: 300 + r() * 700, d: r() * 0.5, sp: 0.6 + r() * 0.8, k: r() });
    return { pts: out, size };
  });
  const tA = 0.15, tB = Math.max(tA + 0.9, Math.min(c.dur * 0.55, 1.6)), tC = c.cue(d.cue, -1);
  c.mark(tA, 'rise', tB - tA); c.mark(tB, 'impact');
  const cy = MID - 40;
  g.save(); if (!MEASURING) g.globalCompositeOperation = 'lighter';
  for (const p of P.pts) {
    const q = Ease.inOutCubic(clamp((c.t - tA - p.d * 0.6) / (tB - tA - 0.3)));
    const ang = p.a + c.t * p.sp * (1 - q) * 1.5;
    let x = lerp(W / 2 + Math.cos(ang) * p.rad, p.x, q), y = lerp(cy + Math.sin(ang) * p.rad * 0.8, cy + p.y, q);
    if (q >= 1) { x += Math.sin(c.t * 3 + p.k * 20) * 1.6; y += Math.cos(c.t * 2.6 + p.k * 17) * 1.6; }
    if (tC > tB && c.t > tC) {          /* a shock wave passes through on the cue word */
      const wv = (c.t - tC) * 1400, dd = Math.hypot(x - W / 2, y - cy), kick = Math.exp(-Math.pow((dd - wv) / 70, 2));
      x += (x - W / 2) / (dd + 1) * kick * 40; y += (y - cy) / (dd + 1) * kick * 40;
    }
    const sz = q >= 1 ? 6 : 4 + 3 * (1 - q);
    g.fillStyle = p.k < 0.25 ? th.accent2c : p.k < 0.75 ? th.accent : '#ffffff';
    g.globalAlpha = 0.35 + 0.65 * q;
    g.fillRect(x - sz / 2, y - sz / 2, sz, sz);
  }
  g.restore();
  if (tC > tB) c.mark(tC, 'hit');
  if (d.sub) subText(c, d.sub, cy + 330, tB + 0.2, { size: 46 });
};

/* ---------- warp: hyperspace streaks; the word flies out of the vanishing point ---------- */
SCENES.warp = (c, d) => {
  const g = c.g, th = c.th, s = String(d.text || '').toUpperCase();
  const cx = W / 2, cy = MID - 20, r = rng(c.beat.seed + 5);
  const tIn = Math.max(0.35, c.cue(d.cue, 0.6)), sp = 0.3 + 1.7 * Ease.inOutSine(clamp(c.t / tIn)) - 1.3 * Ease.outCubic(clamp((c.t - tIn) / 0.8));
  c.mark(0.05, 'rise', tIn); c.mark(tIn, 'impact');
  g.save(); g.lineCap = 'round';
  for (let i = 0; i < 170; i++) {
    const a = r() * TAU, z0 = r(), v = 0.5 + r();
    const z = (z0 + c.t * v * 0.55 * Math.max(0.2, sp)) % 1, rad = 40 + z * z * 1400, len = 20 + z * z * 600 * sp;
    const x1 = cx + Math.cos(a) * rad, y1 = cy + Math.sin(a) * rad, x0 = cx + Math.cos(a) * Math.max(20, rad - len), y0 = cy + Math.sin(a) * Math.max(20, rad - len);
    g.globalAlpha = clamp(z * 1.6) * 0.8; g.lineWidth = 2 + z * 6; g.strokeStyle = i % 5 ? '#ffffff' : th.accent;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }
  g.restore();
  if (s) {
    const q = clamp((c.t - (tIn - 0.45)) / 0.45), e = Ease.inExpo(q), size = fitSize(g, s, th.head, CW, 190, 60);
    if (q > 0) {
      for (let k = 4; k >= 1; k--) text(g, s, cx, cy, { fam: th.head, size: size * lerp(0.05, 1, Math.max(0, e - k * 0.06)), color: th.accent, alpha: 0.18 * (1 - q * 0.6) });
      const sh = c.t > tIn ? Math.sin((c.t - tIn) * 60) * 10 * Math.exp(-(c.t - tIn) * 8) : 0;
      text(g, s, cx + sh, cy, { fam: th.head, size: size * lerp(0.05, 1, e) * (1 + 0.06 * bump(c.t - tIn, 0.08)), color: th.text, alpha: clamp(q * 3), glow: MEASURING ? null : rgba(th.accent, 0.7), blur: 50 });
    }
  }
  if (d.sub) footer(c, d.sub, cy + 230, tIn + 0.3);
};
