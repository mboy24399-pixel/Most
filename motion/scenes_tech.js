'use strict';
/* Motion Engine v3 - tech scenes: terminal, code diff, sorting, network, hardware path, app mock-up,
   search, meter and quiz. All interfaces are our own generic mock-ups (no real brands or logos).
   Like every scene, each is a pure function of the beat's local time. */

const MONO = 'IBMPlexMono-Bold', HAND = 'Kalam-Bold';
const _memo = new Map();                       /* per-beat precomputed data (same on every page) */
function memo(c, key, fn) {
  const k = `${c.beat.index}:${key}`;
  if (!_memo.has(k)) _memo.set(k, fn());
  return _memo.get(k);
}
/* a generic app window: dark glass with three theme-coloured dots and a title */
function winFrame(g, th, x, y, w, h, title) {
  rr(g, x, y, w, h, 30); g.fillStyle = rgba('#06080d', 0.92); g.fill();
  g.lineWidth = 3; g.strokeStyle = rgba(th.text, 0.16); g.stroke();
  g.save(); g.beginPath(); g.roundRect(x, y, w, 82, [30, 30, 0, 0]); g.fillStyle = rgba(th.text, 0.06); g.fill(); g.restore();
  [th.accent, th.accent2c, th.muted].forEach((col, i) => { g.beginPath(); g.arc(x + 44 + i * 36, y + 41, 11, 0, TAU); g.fillStyle = rgba(col, 0.9); g.fill(); });
  if (title) text(g, String(title), x + w / 2, y + 43, { fam: th.body, size: fitSize(g, String(title), th.body, w - 300, 32, 20), color: th.muted });
}
/* a pointer cursor with a tap ripple (press: 0..1 since the tap) */
function pointer(g, x, y, s, press = -1, color = '#ffffff') {
  if (press >= 0 && press < 1) {
    g.save(); g.globalAlpha *= (1 - press) * 0.8; g.lineWidth = 6; g.strokeStyle = color;
    g.beginPath(); g.arc(x, y, 18 + press * 70, 0, TAU); g.stroke(); g.restore();
  }
  const k = press >= 0 && press < 0.25 ? 0.88 : 1;
  g.save(); g.translate(x, y); g.scale(s * k, s * k);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 58); g.lineTo(15, 45); g.lineTo(26, 70); g.lineTo(37, 65); g.lineTo(26, 41); g.lineTo(44, 40); g.closePath();
  g.fillStyle = '#0B0E14'; g.lineWidth = 9; g.lineJoin = 'round'; g.strokeStyle = '#0B0E14'; g.stroke();
  g.fillStyle = color; g.fill();
  g.restore();
}
/* "3 GB/s", "50 ms", "1.5 TB" -> a comparable number (0 when there is none) */
function unitVal(s) {
  const m = String(s || '').replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)\s*([kmgtp]?)(i?b|bit|bps|hz)?/i);
  if (!m) return 0;
  const mul = { '': 1, k: 1e3, m: 1e6, g: 1e9, t: 1e12, p: 1e15 }[m[2].toLowerCase()] || 1;
  return Math.abs(parseFloat(m[1])) * mul;
}
/* chars of s shown by time t (typing from t0 at cps), with 'type' sound */
function typed(c, s, t0, dur) {
  const q = c.in(t0, Math.max(0.05, dur), Ease.lin, s.length > 1 ? 'type' : null, dur);
  return s.slice(0, Math.floor(s.length * q + 1e-6));
}

/* ---------- terminal: commands typed out, output lines answered back ---------- */
SCENES.terminal = (c, d) => {
  const g = c.g, th = c.th;
  const lines = (d.lines || []).slice(0, 6).map(s => String(s)).filter(s => s.trim());
  if (!lines.length) lines.push('$ ' + String(d.title || 'run'));
  const fs = Math.min(52, ...lines.map(l => fitSize(g, l, MONO, CW - 110, 52, 24)));
  const lh = fs * 1.55, bw = CW + 30, bh = 130 + lines.length * lh + 40, bx = W / 2 - bw / 2, by = MID - bh / 2;
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  g.save(); g.translate(0, (1 - q) * 150); g.globalAlpha *= clamp(q * 1.4);
  glow(g, W / 2, MID, 700, th.accent, 0.10);
  winFrame(g, th, bx, by, bw, bh, d.title || 'terminal');
  const cmdChars = lines.filter(l => /^[$>] /.test(l)).reduce((a, l) => a + l.length - 2, 0) || 1;
  const per = clamp((c.dur * 0.6 - 0.5 - 0.25 * lines.length) / cmdChars, 0.018, 0.06);
  let tc = 0.45, cursor = null;
  lines.forEach((ln, i) => {
    const cmd = /^[$>] /.test(ln), body = cmd ? ln.slice(2) : ln, y = by + 130 + i * lh;
    let shown;
    if (cmd) { const dur = Math.max(0.2, body.length * per); shown = typed(c, body, tc, dur); if (c.t >= tc) cursor = [i, shown]; tc += dur + 0.2; }
    else { shown = c.t >= tc ? body : ''; c.mark(tc, i % 2 ? 'hit' : null); tc += 0.28; if (shown) cursor = [i, '']; }
    if (c.t < tc - (cmd ? 0 : 0.28) && !shown) return;
    let x = bx + 56;
    setFont(g, MONO, fs); g.textAlign = 'left'; g.textBaseline = 'middle';
    if (cmd) { g.fillStyle = th.accent; g.fillText('$', x, y); x += textW(g, '$ ', MONO, fs); }
    const bad = /error|denied|fail|blocked|warning/i.test(body), ok = /\b(ok|done|success|saved|secure)\b|✓/i.test(body);
    g.fillStyle = cmd ? th.text : bad ? th.danger : ok ? th.good : th.muted;
    g.fillText(shown, x, y);
    if (cursor && cursor[0] === i) cursor = [i, shown, x + textW(g, shown, MONO, fs), y];
  });
  if (cursor && cursor.length === 4 && Math.floor(c.t * 2.4) % 2 === 0) { g.fillStyle = th.accent; g.fillRect(cursor[2] + 4, cursor[3] - fs * 0.55, fs * 0.55, fs * 1.1); }
  g.restore();
};

/* ---------- diff: old lines struck out in red, new lines typed in green ---------- */
SCENES.diff = (c, d) => {
  const g = c.g, th = c.th;
  const rem = (d.removed || []).slice(0, 3).map(String), add = (d.added || []).slice(0, 3).map(String);
  const all = [...rem, ...add];
  if (!all.length) return SCENES.title(c, { headline: d.title || '' });
  const fs = Math.min(40, ...all.map(l => fitSize(g, l || ' ', MONO, CW - 170, 40, 22)));
  const lh = fs * 1.75, bw = CW + 30, bh = 130 + all.length * lh + 30, bx = W / 2 - bw / 2, by = MID - bh / 2 - (d.note ? 50 : 0);
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  const tStrike = Math.max(0.7, c.cue(d.cue, c.dur * 0.3, 1.8)), tAdd = tStrike + 0.45;
  g.save(); g.translate((1 - q) * -120, 0); g.globalAlpha *= clamp(q * 1.4);
  winFrame(g, th, bx, by, bw, bh, d.title || 'changes');
  const per = clamp((c.dur * 0.78 - tAdd) / Math.max(1, add.reduce((a, l) => a + l.length, 0)), 0.015, 0.05);
  let ta = tAdd;
  all.forEach((ln, i) => {
    const isAdd = i >= rem.length, y = by + 120 + i * lh + lh / 2;
    const col = isAdd ? th.good : th.danger;
    let shown = ln, qa = 1;
    if (isAdd) { const dur = Math.max(0.2, ln.length * per); qa = c.in(ta, 0.3, Ease.outCubic, null); shown = typed(c, ln, ta, dur); ta += dur + 0.15; if (qa <= 0) return; }
    else qa = c.in(0.25 + i * 0.12, 0.35, Ease.outCubic, null);
    const qs = isAdd ? 0 : c.in(tStrike + i * 0.1, 0.35, Ease.inOutCubic, i === 0 ? 'swipe' : null);
    g.save(); g.globalAlpha *= clamp(qa) * (isAdd ? 1 : 1 - 0.45 * qs);
    rr(g, bx + 18, y - lh / 2 + 6, (bw - 36) * (isAdd ? Ease.outCubic(clamp(qa)) : 1), lh - 12, 12); g.fillStyle = rgba(col, isAdd ? 0.16 : 0.08 + 0.1 * qs); g.fill();
    setFont(g, MONO, fs); g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillStyle = col; g.fillText(isAdd ? '+' : '-', bx + 40, y);
    g.fillStyle = isAdd ? th.text : rgba(th.text, 0.85); g.fillText(shown, bx + 90, y);
    if (!isAdd && qs > 0) strikeLine(c, bx + 84, y + 2, Math.min(bw - 130, textW(g, ln, MONO, fs) + 14) , qs, th.danger);
    g.restore();
  });
  g.restore();
  if (d.note) footer(c, d.note, by + bh + 90, ta + 0.2);
};

/* ---------- sort: bars swap into order, each swap a rising tone ---------- */
SCENES.sort = (c, d) => {
  const g = c.g, th = c.th;
  const S = memo(c, 'sort', () => {
    const r = rng(c.beat.seed + 3), n = 9;
    let v = Array.from({ length: n }, (_, i) => (i + 1) / n);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [v[i], v[j]] = [v[j], v[i]]; }
    if (v.every((x, i) => i === 0 || v[i - 1] <= x)) [v[0], v[n - 1]] = [v[n - 1], v[0]];
    const steps = [], a = v.slice();
    for (let i = 0; i < n; i++) for (let j = 0; j < n - 1 - i; j++) if (a[j] > a[j + 1]) { steps.push([j, a.slice()]); [a[j], a[j + 1]] = [a[j + 1], a[j]]; }
    return { start: v, steps, n, done: a };
  });
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 76 });
  const t0 = 0.6, span = Math.max(1.2, c.dur * 0.62 - t0), dt = clamp(span / Math.max(1, S.steps.length), 0.07, 0.34);
  const k = Math.floor((c.t - t0) / dt), f = Ease.inOutCubic(clamp(((c.t - t0) / dt) - k));
  const nst = S.steps.length, tEnd = t0 + nst * dt;
  S.steps.forEach((s, i) => { if (i < 18) c.mark(t0 + i * dt, 'tone', s[1][s[0]]); });
  let arr, swap = -1;
  if (c.t < t0 || !nst) arr = S.start; else if (k >= nst) arr = S.done; else { arr = S.steps[k][1]; swap = S.steps[k][0]; }
  const bw = 88, gap = 16, tot = S.n * bw + (S.n - 1) * gap, x0 = W / 2 - tot / 2, base = MID + 300, hmax = 560;
  const qIn = c.in(0.1, 0.6, Ease.outCubic, 'whoosh_s');
  const sweep = c.t > tEnd ? clamp((c.t - tEnd) / 0.6) : 0;
  if (sweep > 0) c.mark(tEnd + 0.05, 'rise', 0.6);
  for (let i = 0; i < S.n; i++) {
    let x = x0 + i * (bw + gap);
    if (i === swap) x += (bw + gap) * f; else if (i === swap + 1) x -= (bw + gap) * f;
    const h = hmax * arr[i] * Ease.outBack(clamp(qIn * 1.2 - i * 0.03));
    const active = i === swap || i === swap + 1, done = sweep * S.n > i;
    const col = done ? th.good : active ? th.accent2c : th.accent;
    g.save();
    if (active) glow(g, x + bw / 2, base - h / 2, 180, th.accent2c, 0.35);
    const gr = g.createLinearGradient(0, base - h, 0, base);
    gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(1, rgba(mixc(col, th.bg1, 0.55), 1));
    rr(g, x, base - h, bw, h, 16); g.fillStyle = gr; g.fill();
    g.restore();
  }
  const lab = String(d.label || 'SWAPS').toUpperCase();
  const cnt = Math.min(nst, Math.max(0, c.t < t0 ? 0 : k + (k < nst ? 0 : 0)));
  text(g, `${lab}: ${cnt}`, W / 2, base + 80, { fam: MONO, size: fitSize(g, `${lab}: 000`, MONO, CW, 46, 26), color: th.muted, alpha: qIn });
};

/* ---------- network: a packet hops router to router from sender to receiver ---------- */
SCENES.network = (c, d) => {
  const g = c.g, th = c.th, hops = clamp(Math.round(Number(d.hops) || 3), 2, 4);
  const from = d.from || {}, to = d.to || {};
  const L = memo(c, 'net', () => {
    const r = rng(c.beat.seed + 9), nodes = [];
    nodes.push([210, MID - 250]); nodes.push([870, MID + 200]);
    const path = [0];
    for (let i = 0; i < hops; i++) {
      const f = (i + 1) / (hops + 1);
      nodes.push([lerp(260, 820, f) + (r() - 0.5) * 160, lerp(MID - 230, MID + 230, f) + (i % 2 ? 1 : -1) * (90 + r() * 60)]);
      path.push(nodes.length - 1);
    }
    path.push(1);
    for (let i = 0; i < 4; i++) nodes.push([180 + r() * 720, MID - 330 + r() * 660]);
    const edges = [];
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const dd = Math.hypot(nodes[i][0] - nodes[j][0], nodes[i][1] - nodes[j][1]);
      if (dd < 360) edges.push([i, j]);
    }
    for (let i = 0; i < path.length - 1; i++) edges.push([path[i], path[i + 1]]);
    return { nodes, path, edges };
  });
  const qIn = c.in(0.05, 0.5, Ease.outCubic, 'whoosh_s');
  const t0 = Math.max(0.8, c.cue(d.cue, 0.9, 1.6)), hopT = clamp((c.dur * 0.7 - t0) / (L.path.length - 1), 0.35, 0.9);
  g.save(); g.globalAlpha *= clamp(qIn * 1.3);
  g.lineWidth = 4;
  for (const [i, j] of L.edges) {
    const [ax, ay] = L.nodes[i], [bx, by] = L.nodes[j];
    g.strokeStyle = rgba(th.text, 0.12); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  }
  const seg = (c.t - t0) / hopT, sk = Math.floor(seg), sf = Ease.inOutCubic(clamp(seg - sk));
  for (let i = 0; i < L.path.length - 1; i++) {
    const qd = clamp(seg - i);
    if (qd <= 0) break;
    const [ax, ay] = L.nodes[L.path[i]], [bx, by] = L.nodes[L.path[i + 1]];
    g.save(); g.lineWidth = 9; g.lineCap = 'round'; g.strokeStyle = th.accent; g.shadowColor = th.accent; g.shadowBlur = MEASURING ? 0 : 18;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(lerp(ax, bx, Ease.inOutCubic(qd)), lerp(ay, by, Ease.inOutCubic(qd))); g.stroke(); g.restore();
  }
  L.nodes.forEach(([x, y], i) => {
    const onPath = L.path.indexOf(i), end = i < 2;
    const lit = onPath >= 0 ? clamp(seg - onPath + 1) : 0;
    if (onPath > 0) c.mark(t0 + (onPath - 1) * hopT + hopT, i === 1 ? 'impact' : 'pop');
    const R = end ? 92 : 40;
    g.save(); g.translate(x, y + c.float(i, 5));
    const qn = Ease.outBack(clamp(qIn * 1.6 - i * 0.06));
    g.scale(qn, qn);
    if (lit > 0) glow(g, 0, 0, R * 2.4, end ? th.accent : th.accent2c, 0.3 * lit);
    g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fillStyle = rgba(mixc(th.bg1, end ? th.accent : th.accent2c, 0.15 + 0.3 * lit), 0.97); g.fill();
    g.lineWidth = end ? 6 : 4; g.strokeStyle = rgba(end ? th.accent : th.text, end ? 0.9 : 0.3 + 0.6 * lit); g.stroke();
    if (end) icon(g, (i === 0 ? from.icon : to.icon) || (i === 0 ? 'laptop' : 'server'), 0, 0, R * 1.05, th.text, { lw: 8 });
    else icon(g, 'router', 0, 0, R * 1.1, rgba(th.text, 0.5 + 0.5 * lit), { lw: 9 });
    g.restore();
  });
  [[0, from.label], [1, to.label]].forEach(([i, s]) => {
    if (!s) return;
    const [x, y] = L.nodes[i], up = i === 0 ? -1 : 1;
    const lab = String(s).toUpperCase(), lx = clamp(x, SAFE + 170, W - SAFE - 170);
    boxLabel(g, lab, lx, y + up * 140, 330, { fam: th.head, size: 46, min: 24, color: th.text });
  });
  if (c.t >= t0 && sk < L.path.length - 1) {
    const [ax, ay] = L.nodes[L.path[sk]], [bx, by] = L.nodes[L.path[sk + 1]];
    const x = lerp(ax, bx, sf), y = lerp(ay, by, sf);
    glow(g, x, y, 90, th.accent2c, 0.9);
    rr(g, x - 26, y - 26, 52, 52, 12); g.fillStyle = '#ffffff'; g.fill();
    if (d.packet) pill(g, th, x, y - 70, String(d.packet).toUpperCase(), { size: 28, fill: th.accent2c, color: th.ink });
  } else if (seg >= L.path.length - 1) burst(c, L.nodes[1][0], L.nodes[1][1], t0 + (L.path.length - 1) * hopT, 100, th.good);
  g.restore();
  if (d.label) footer(c, d.label, BOTTOM + 10, t0 + (L.path.length - 1) * hopT + 0.2);
};

/* ---------- hardware: data streams between parts at their real relative speeds ---------- */
SCENES.hardware = (c, d) => {
  const g = c.g, th = c.th, parts = (d.parts || []).slice(0, 4), n = Math.max(1, parts.length);
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 76 });
  const vals = parts.map(p => unitVal(p.value));
  const vmax = Math.max(1, ...vals);
  const gapY = n <= 2 ? 360 : n === 3 ? 270 : 210, y0 = MID + 30 - (gapY * (n - 1)) / 2;
  const tHot = c.cue(d.cue, c.dur * 0.55);
  const slow = vals.some(v => v > 0) ? vals.indexOf(Math.min(...vals.filter(v => v > 0))) : -1;
  parts.forEach((p, i) => {
    const y = y0 + i * gapY, q = c.in(0.15 + i * 0.18, 0.5, Ease.outBack, 'pop');
    if (q <= 0) return;
    if (i < n - 1) {               /* the bus to the next part: dots flow at a speed set by the slower end */
      const ql = c.in(0.4 + i * 0.18, 0.4, Ease.inOutCubic, null), ny = y0 + (i + 1) * gapY;
      const sp = 0.3 + 2.6 * Math.sqrt(Math.min(vals[i] || vmax * 0.3, vals[i + 1] || vmax * 0.3) / vmax);
      g.save(); g.lineWidth = 6; g.strokeStyle = rgba(th.text, 0.18);
      g.beginPath(); g.moveTo(W / 2 - 120, y + 70); g.lineTo(W / 2 - 120, lerp(y + 70, ny - 70, ql)); g.stroke();
      g.beginPath(); g.moveTo(W / 2 + 120, y + 70); g.lineTo(W / 2 + 120, lerp(y + 70, ny - 70, ql)); g.stroke();
      if (ql >= 1) for (let k = 0; k < 6; k++) {
        const u = ((c.t * sp + k / 6) % 1), yy = lerp(y + 70, ny - 70, u);
        const hot = slow === i || slow === i + 1 ? clamp((c.t - tHot) * 3) : 0;
        g.fillStyle = hot > 0 ? th.danger : th.accent;
        rr(g, W / 2 - 132, yy - 10, 24, 20, 6); g.fill();
        rr(g, W / 2 + 108, lerp(ny - 70, y + 70, u) - 10, 24, 20, 6); g.fill();
      }
      g.restore();
    }
    const hot = i === slow ? clamp((c.t - tHot) * 3) : 0;
    if (i === slow) c.mark(tHot, 'hit');
    g.save(); g.translate(W / 2, y); g.scale(lerp(0.5, 1, q), lerp(0.5, 1, q)); g.globalAlpha *= clamp(q * 1.5);
    const bw = 760, bh = 140;
    if (hot > 0) glow(g, 0, 0, 420, th.danger, 0.25 * hot);
    panel(g, th, -bw / 2, -bh / 2, bw, bh, 34, { border: rgba(hot > 0 ? th.danger : th.accent, 0.35 + 0.5 * hot), lw: 4 });
    rr(g, -bw / 2 + 22, -48, 96, 96, 24); g.fillStyle = rgba(hot > 0 ? th.danger : th.accent, 0.95); g.fill();
    icon(g, p.icon || 'chip', -bw / 2 + 70, 0, 66, th.ink, { lw: 9 });
    const lab = String(p.label || '').toUpperCase();
    text(g, lab, -bw / 2 + 150, 0, { fam: th.head, size: fitSize(g, lab, th.head, 300, 48, 24), color: th.text, align: 'left' });
    const vs = String(p.value || '');
    if (vs) text(g, vs, bw / 2 - 30, 0, { fam: MONO, size: fitSize(g, vs, MONO, 280, 44, 22), color: hot > 0 ? th.danger : th.accent, align: 'right' });
    g.restore();
  });
  if (d.note) footer(c, d.note, y0 + (n - 1) * gapY + 170, tHot + 0.4);
};

/* ---------- mockui: a generic settings app, a pointer taps each step and its switch turns on ---------- */
SCENES.mockui = (c, d) => {
  const g = c.g, th = c.th, steps = (d.steps || []).slice(0, 4), n = Math.max(1, steps.length);
  const q = c.in(0.05, 0.6, Ease.outCubic, 'whoosh_s');
  const times = steps.map((s, i) => c.slot(s, i, n, 0.7));
  const ph = 940, pw = ph * 0.49, cx = W / 2, cy = MID - 10;
  const rowY = i => -ph / 2 + ph * 0.028 + 250 + i * 150, tipX = cx + pw / 2 - 72;
  let px = cx + 260, py = cy + 380, press = -1;
  /* the pointer glides to the next row before its tap */
  for (let i = 0; i < n; i++) {
    const ta = times[i], tm = ta - 0.45;
    if (c.t >= tm) {
      const prev = i ? [tipX, cy + rowY(i - 1)] : [cx + 260, cy + 380];
      const k = Ease.inOutCubic(clamp((c.t - tm) / 0.4));
      px = lerp(prev[0], tipX, k); py = lerp(prev[1], cy + rowY(i), k);
      if (c.t >= ta) press = clamp((c.t - ta) / 0.45);
    }
    c.mark(ta, 'click');
  }
  drawPhone(g, th, cx, cy, ph, c.t * 0.3, q, (gg, x, y, w, h) => {
    const app = String(d.app || 'Settings');
    text(gg, app, x + w / 2, y + 110, { fam: th.head, size: fitSize(gg, app, th.head, w - 80, 46, 24), color: th.text });
    steps.forEach((s, i) => {
      const on = clamp((c.t - times[i]) / 0.25), ry = y + 160 + i * 150 + 20;
      rr(gg, x + 22, ry, w - 44, 120, 26); gg.fillStyle = rgba(on > 0 ? th.accent : th.text, on > 0 ? 0.14 : 0.07); gg.fill();
      const lab = String(s.label || '');
      boxLabel(gg, lab, x + 26 + (w - 170) / 2, ry + 60 - (textW(gg, lab, th.head, 40) > w - 180 ? 18 : 0), w - 180, { fam: th.head, size: 40, min: 24, color: th.text });
      const sx = x + w - 120, sy = ry + 60;
      rr(gg, sx - 4, sy - 26, 92, 52, 26); gg.fillStyle = on > 0 ? rgba(th.good, 0.5 + 0.5 * on) : rgba(th.text, 0.2); gg.fill();
      gg.beginPath(); gg.arc(sx + 22 + 44 * Ease.outBack(on), sy, 21, 0, TAU); gg.fillStyle = '#ffffff'; gg.fill();
    });
  });
  if (q > 0.6 && c.t >= times[0] - 0.5) pointer(g, px, py, 1.15, press);
  if (d.result) {
    const tr = times[n - 1] + 0.7, qr = c.in(tr, 0.5, Ease.outBack, 'ding');
    if (qr > 0) {
      const s = String(d.result).toUpperCase();
      g.save(); g.translate(W / 2, cy + ph / 2 + 40); g.scale(lerp(0.5, 1, qr), lerp(0.5, 1, qr));
      pill(g, th, 0, 0, s, { size: 48, fill: th.good, color: '#06120C', alpha: clamp(qr * 1.5) }); g.restore();
    }
  }
};

/* ---------- search: a query types into a search bar, results appear, one gets flagged ---------- */
SCENES.search = (c, d) => {
  const g = c.g, th = c.th, res = (d.results || []).slice(0, 4).map(String), flag = Number.isInteger(d.flag) ? d.flag : -1;
  const qy = String(d.query || '');
  const q = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  const bw = CW + 20, bx = W / 2 - bw / 2;
  const tt = 0.45, dur = clamp(qy.length * 0.045, 0.4, 1.6);
  const tRes = tt + dur + 0.35, n = Math.max(1, res.length), rh = 150, y0 = MID - 300;
  const tFlag = Math.max(tRes + 0.4 * n + 0.2, c.cue(d.cue, tRes + 0.4 * n + 0.3));
  g.save(); g.translate(0, (1 - q) * -120); g.globalAlpha *= clamp(q * 1.4);
  rr(g, bx, y0 - 60, bw, 120, 60); g.fillStyle = rgba('#ffffff', 0.95); g.fill();
  icon(g, 'search', bx + 70, y0, 54, '#5A6070', { lw: 10 });
  const shown = typed(c, qy, tt, dur), fs = fitSize(g, qy || ' ', th.body, bw - 200, 44, 24);
  text(g, shown, bx + 125, y0 + 2, { fam: th.body, size: fs, color: '#10131A', align: 'left' });
  if (c.t < tRes && Math.floor(c.t * 2.4) % 2 === 0) { g.fillStyle = th.accent; g.fillRect(bx + 130 + textW(g, shown, th.body, fs), y0 - fs * 0.55, 5, fs * 1.1); }
  g.restore();
  res.forEach((s, i) => {
    const qi = c.in(tRes + i * 0.4, 0.45, Ease.outBack, 'pop');
    if (qi <= 0) return;
    const y = y0 + 150 + i * (rh + 24), isF = i === flag, qf = isF ? c.in(tFlag, 0.4, Ease.outBack, 'stamp') : 0;
    const shake = isF && qf > 0 ? Math.sin(c.t * 60) * 8 * Math.exp(-(c.t - tFlag) * 6) : 0;
    g.save(); g.translate(shake, (1 - qi) * 60); g.globalAlpha *= clamp(qi * 1.5) * (flag >= 0 && !isF && c.t > tFlag ? 0.55 : 1);
    panel(g, th, bx, y, bw, rh, 28, { border: rgba(isF && qf > 0 ? th.danger : th.text, isF && qf > 0 ? 0.9 : 0.16), lw: isF && qf > 0 ? 6 : 2.5 });
    rr(g, bx + 30, y + 34, 42, 42, 12); g.fillStyle = rgba(th.accent, 0.8); g.fill();
    rr(g, bx + 90, y + 46, 220, 18, 9); g.fillStyle = rgba(th.text, 0.18); g.fill();
    const ts = fitSize(g, s, th.body, bw - (isF ? 300 : 80), 40, 22);
    text(g, s, bx + 34, y + 108, { fam: th.body, size: ts, color: th.text, align: 'left' });
    if (isF && qf > 0) { g.save(); g.translate(bx + bw - 110, y + 55); g.rotate(-0.12); g.scale(lerp(1.8, 1, qf), lerp(1.8, 1, qf)); pill(g, th, 0, 0, String(d.label || 'FAKE').toUpperCase(), { size: 34, fill: th.danger, color: '#ffffff', alpha: clamp(qf * 2) }); g.restore(); }
    g.restore();
  });
};

/* ---------- meter: a gauge needle swings to the value ---------- */
SCENES.meter = (c, d) => {
  const g = c.g, th = c.th, zones = (d.zones || []).slice(0, 3).map(String);
  const val = clamp(Number(d.value) || 0), cx = W / 2, cy = MID + 190, R = 370;
  const q = c.in(0.05, 0.5, Ease.outBack, 'whoosh_s');
  const t1 = Math.max(0.6, c.cue(d.cue, c.dur * 0.35, 1.4)), qn = c.in(t1, 1.1, Ease.outElastic, 'rise', 1.0);
  c.mark(t1 + 0.9, 'stamp');
  const cols = zones.length === 2 ? [th.danger, th.good] : [th.danger, '#FFC24A', th.good];
  const nz = Math.max(2, zones.length || 3);
  g.save(); g.translate(cx, cy); g.scale(lerp(0.6, 1, q), lerp(0.6, 1, q)); g.globalAlpha *= clamp(q * 1.4);
  glow(g, 0, -R * 0.4, R * 1.5, th.accent, 0.12);
  for (let k = 0; k < nz; k++) {
    const a0 = Math.PI + (k / nz) * Math.PI + 0.02, a1 = Math.PI + ((k + 1) / nz) * Math.PI - 0.02;
    g.lineWidth = 64; g.lineCap = 'butt'; g.strokeStyle = rgba(cols[k % cols.length], 0.9);
    g.beginPath(); g.arc(0, 0, R, a0, a1); g.stroke();
    if (zones[k]) {
      const am = (a0 + a1) / 2, s = zones[k].toUpperCase();
      text(g, s, Math.cos(am) * (R + 82), Math.sin(am) * (R + 82), { fam: th.head, size: fitSize(g, s, th.head, 240, 40, 22), color: th.text });
    }
  }
  for (let k = 0; k <= 20; k++) {
    const a = Math.PI + (k / 20) * Math.PI, r0 = R - 52, r1 = R - (k % 5 ? 70 : 88);
    g.lineWidth = k % 5 ? 3 : 6; g.strokeStyle = rgba(th.text, 0.5);
    g.beginPath(); g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); g.stroke();
  }
  const a = Math.PI + Math.PI * val * qn + Math.sin(c.t * 9) * 0.006;
  g.save(); g.rotate(a); g.fillStyle = th.text; g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = MEASURING ? 0 : 20;
  g.beginPath(); g.moveTo(-30, -14); g.lineTo(R - 70, -3); g.lineTo(R - 70, 3); g.lineTo(-30, 14); g.closePath(); g.fill(); g.restore();
  g.beginPath(); g.arc(0, 0, 34, 0, TAU); g.fillStyle = th.accent; g.fill();
  g.restore();
  const disp = String(d.display || ''), lab = String(d.label || '').toUpperCase();
  if (disp) { const qd = c.in(t1 + 0.6, 0.45, Ease.outBack, null); text(g, disp, cx, cy + 120, { fam: th.head, size: fitSize(g, disp, th.head, CW, 120, 50) * lerp(0.6, 1, qd), color: cols[Math.min(nz - 1, Math.floor(val * nz * 0.999))], alpha: qd }); }
  if (lab) heading(c, lab, TOP + 20, 0.1, { size: 72 });
};

/* ---------- quiz: a question, two answers, a countdown, then the reveal ---------- */
SCENES.quiz = (c, d) => {
  const g = c.g, th = c.th, opts = (d.options || []).slice(0, 2).map(String), ans = d.answer === 1 ? 1 : 0;
  const qs = String(d.question || ''), qq = c.in(0, 0.5, Ease.outExpo, 'whoosh_s');
  const fs = wrap(g, qs.toUpperCase(), th.head, 70, CW - 40).length > 2 ? 56 : 70;
  const tRev = Math.max(1.6, c.cue(d.cue, c.dur * 0.6, 1.0));
  g.save(); g.globalAlpha *= qq;
  wrap(g, qs.toUpperCase(), th.head, fs, CW - 40).slice(0, 3).forEach((l, i) => text(g, l, W / 2, TOP + 60 + i * fs * 1.12 + (1 - qq) * 40, { fam: th.head, size: fs, color: th.text }));
  g.restore();
  const ow = 440, oh = 300, gy = MID + 90;
  opts.forEach((o, i) => {
    const qi = c.in(0.35 + i * 0.15, 0.5, Ease.outBack, 'pop');
    if (qi <= 0) return;
    const x = W / 2 + (i ? 1 : -1) * (ow / 2 + 18), rev = clamp((c.t - tRev) / 0.3), right = i === ans;
    const col = rev > 0 ? (right ? th.good : th.danger) : th.accent;
    g.save(); g.translate(x, gy); const s = lerp(0.5, 1, qi) * (rev > 0 && right ? 1 + 0.08 * bump(c.t - tRev, 0.1) : 1);
    g.scale(s, s); g.globalAlpha *= clamp(qi * 1.5) * (rev > 0 && !right ? 1 - 0.45 * rev : 1);
    if (rev > 0 && right) glow(g, 0, 0, 360, th.good, 0.35 * rev);
    panel(g, th, -ow / 2, -oh / 2, ow, oh, 40, { border: rgba(col, 0.5 + 0.5 * rev), lw: 5 + 3 * rev });
    pill(g, th, 0, -oh / 2 + 10, i ? 'B' : 'A', { size: 40, fill: col, color: th.ink });
    boxLabel(g, o.toUpperCase(), 0, 20 - (textW(g, o.toUpperCase(), th.head, 52) > ow - 60 ? 26 : 0), ow - 60, { fam: th.head, size: 52, min: 26, color: th.text });
    if (rev > 0) icon(g, right ? 'check' : 'cross', ow / 2 - 50, oh / 2 - 50, 70 * Ease.outBack(rev), right ? th.good : th.danger, { lw: 14 });
    g.restore();
  });
  /* countdown ring: three ticks before the answer */
  const qc = clamp((c.t - (tRev - 1.5)) / 1.5);
  if (c.t > tRev - 1.6 && c.t < tRev + 0.2) {
    for (let k = 0; k < 3; k++) c.mark(tRev - 1.5 + k * 0.5, 'count', 0.06);
    const n = 3 - Math.floor(qc * 3), cy2 = gy + oh / 2 + 130;
    g.save(); g.lineWidth = 12; g.strokeStyle = rgba(th.text, 0.18); g.beginPath(); g.arc(W / 2, cy2, 62, 0, TAU); g.stroke();
    g.strokeStyle = th.accent; g.beginPath(); g.arc(W / 2, cy2, 62, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - qc)); g.stroke(); g.restore();
    if (n > 0) text(g, String(n), W / 2, cy2 + 3, { fam: th.head, size: 66, color: th.text });
  }
  c.mark(tRev, 'ding');
  if (d.verdict) {
    const qv = c.in(tRev + 0.35, 0.45, Ease.outBack, 'stamp');
    if (qv > 0) { g.save(); g.translate(W / 2, gy + oh / 2 + 130); g.rotate(-0.06); g.scale(lerp(1.8, 1, qv), lerp(1.8, 1, qv)); pill(g, th, 0, 0, String(d.verdict).toUpperCase(), { size: 50, fill: ans >= 0 ? th.good : th.accent, color: '#06120C', alpha: clamp(qv * 2) }); g.restore(); }
  }
};
