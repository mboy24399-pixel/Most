'use strict';
/* Motion Engine v3 - physics scenes (Matter.js, MIT): a labelled tower knocked down by a wrecking ball,
   items piling into a jar, a row of dominoes. Each beat's world is simulated once at a fixed 120 Hz step
   from a seeded start and recorded at 60 Hz, so every page sees exactly the same motion. Collision times
   from the simulation become the impact sounds. */

const PHYS_HZ = 120, REC_HZ = 60;
/* run a simulation: setup(M, eng) -> { bodies, spawn: [{t, body}], kicks: [{t, fn}] } */
function physRun(c, key, dur, setup) {
  return memo(c, 'phys:' + key, () => {
    const M = window.Matter;
    if (!M) return null;
    M.Common._seed = (c.beat.seed % 233280) + 1;
    const eng = M.Engine.create({ enableSleeping: false, positionIterations: 10, velocityIterations: 8 });
    eng.gravity.y = 1; eng.gravity.scale = 0.0024;
    const S = setup(M, eng);
    const bodies = S.bodies, nb = bodies.length, steps = Math.ceil(dur * PHYS_HZ), every = PHYS_HZ / REC_HZ;
    const rec = new Float32Array((Math.floor(steps / every) + 2) * nb * 3);
    const born = new Float32Array(nb).fill(-1);
    const spawn = (S.spawn || []).slice().sort((a, b) => a.t - b.t), kicks = (S.kicks || []).slice().sort((a, b) => a.t - b.t);
    const hits = [];
    M.Events.on(eng, 'collisionStart', ev => {
      const t = eng.timing.timestamp / 1000;
      for (const p of ev.pairs) {
        const v = Math.hypot(p.bodyA.velocity.x - p.bodyB.velocity.x, p.bodyA.velocity.y - p.bodyB.velocity.y);
        if (v > 6) hits.push([t, v]);
      }
    });
    bodies.forEach((b, i) => { if (!spawn.find(s => s.body === b)) { M.Composite.add(eng.world, b); born[i] = 0; } });
    let si = 0, ki = 0, r = 0;
    for (let k = 0; k <= steps; k++) {
      const t = k / PHYS_HZ;
      while (si < spawn.length && spawn[si].t <= t) { M.Composite.add(eng.world, spawn[si].body); born[bodies.indexOf(spawn[si].body)] = spawn[si].t; si++; }
      while (ki < kicks.length && kicks[ki].t <= t) { kicks[ki].fn(M); ki++; }
      if (k % every === 0) { for (let i = 0; i < nb; i++) { const b = bodies[i]; rec.set([b.position.x, b.position.y, b.angle], (r * nb + i) * 3); } r++; }
      M.Engine.update(eng, 1000 / PHYS_HZ);
    }
    /* the strongest few collisions, at least 0.12 s apart */
    const loud = [];
    hits.sort((a, b) => b[1] - a[1]).forEach(h => { if (loud.length < 8 && !loud.some(x => Math.abs(x[0] - h[0]) < 0.12)) loud.push(h); });
    return { rec, nb, rows: r, born, hits: loud.sort((a, b) => a[0] - b[0]), meta: S.meta || {} };
  });
}
/* body i at time t: [x, y, angle] (interpolated), or null before it exists */
function physAt(sim, i, t) {
  if (sim.born[i] < 0 || t < sim.born[i]) return null;
  const f = clamp(t, 0, (sim.rows - 1) / REC_HZ) * REC_HZ, k = Math.min(sim.rows - 2, Math.floor(f)), u = f - k;
  const a = (k * sim.nb + i) * 3, b = ((k + 1) * sim.nb + i) * 3, R = sim.rec;
  return [lerp(R[a], R[b], u), lerp(R[a + 1], R[b + 1], u), lerp(R[a + 2], R[b + 2], u)];
}
function physSounds(c, sim, kind = 'hit') { for (const [t, v] of sim.hits) c.mark(t, v > 18 ? 'impact' : kind); }

/* ---------- collapse: a tower of ideas; a wrecking ball knocks it down on the cue word ---------- */
SCENES.collapse = (c, d) => {
  const g = c.g, th = c.th, labels = (d.blocks || []).slice(0, 6).map(String);
  const n = Math.max(2, labels.length), bw = 540, bh = Math.min(118, 640 / n), floorY = MID + 360;
  const tC = Math.max(0.9, c.cue(d.cue, c.dur * 0.38, 1.8));
  const sim = physRun(c, 'collapse', c.dur + 0.5, (M, eng) => {
    const r = rng(c.beat.seed + 7), bodies = [];
    for (let i = 0; i < n; i++) {
      const y = floorY - bh / 2 - (n - 1 - i) * bh, x = W / 2 + (r() - 0.5) * 10;
      bodies.push(M.Bodies.rectangle(x, y, bw - 12 * ((n - 1 - i) % 2), bh - 2, { friction: 0.6, restitution: 0.05, density: 0.002, chamfer: { radius: 14 } }));
    }
    const ball = M.Bodies.circle(-200, floorY - bh * (n * 0.45), 80, { density: 0.03, frictionAir: 0, restitution: 0.2 });
    bodies.push(ball);
    const ground = M.Bodies.rectangle(W / 2, floorY + 60, W * 3, 120, { isStatic: true, friction: 0.8 });
    M.Composite.add(eng.world, ground);
    return { bodies, spawn: [{ t: tC - 0.25, body: ball }], kicks: [{ t: tC - 0.25, fn: MM => { MM.Body.setVelocity(ball, { x: 42, y: -4 }); MM.Body.setAngularVelocity(ball, 0.2); } }] };
  });
  if (!sim) return SCENES.list(c, { title: d.title || '', items: labels.map(s => ({ text: s, strike: true })), footer: d.result || '' });
  physSounds(c, sim); c.mark(tC - 0.3, 'whoosh');
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const qIn = c.in(0.05, 0.5, Ease.outBack, null), pal = [th.accent, th.accent2c];
  g.save(); g.fillStyle = rgba(th.text, 0.14); g.fillRect(SAFE - 40, floorY, CW + 80, 6); g.restore();
  for (let i = 0; i < n; i++) {
    const p = physAt(sim, i, c.t); if (!p) continue;
    const drop = (1 - Ease.outBack(clamp(qIn * 1.6 - (n - 1 - i) * 0.12))) * -500;
    g.save(); g.translate(p[0], p[1] + (c.t < tC - 0.3 ? drop : 0)); g.rotate(p[2]);
    const w = bw - 12 * ((n - 1 - i) % 2), h = bh - 2, col = pal[i % 2];
    const gr = g.createLinearGradient(0, -h / 2, 0, h / 2); gr.addColorStop(0, rgba(mixc(col, '#ffffff', 0.2), 1)); gr.addColorStop(1, rgba(mixc(col, th.bg1, 0.25), 1));
    rr(g, -w / 2, -h / 2, w, h, 14); g.fillStyle = gr; g.fill(); g.lineWidth = 3; g.strokeStyle = rgba('#000000', 0.25); g.stroke();
    boxLabel(g, (labels[i] || '').toUpperCase(), 0, 2, w - 60, { fam: th.head, size: Math.min(50, h * 0.48), min: 22, color: lum(col) > 0.45 ? '#0B0E14' : '#ffffff' });
    g.restore();
  }
  const pb = physAt(sim, n, c.t);
  if (pb) {
    g.save(); g.translate(pb[0], pb[1]); g.rotate(pb[2]);
    const gr = g.createRadialGradient(-26, -30, 8, 0, 0, 80); gr.addColorStop(0, '#8C93A3'); gr.addColorStop(1, '#1C2029');
    g.beginPath(); g.arc(0, 0, 80, 0, TAU); g.fillStyle = gr; g.fill(); g.restore();
  }
  if (d.result) {
    const qr = c.in(tC + 1.2, 0.45, Ease.outBack, 'stamp');
    if (qr > 0) { g.save(); g.translate(W / 2, MID - 120); g.rotate(-0.08); g.scale(lerp(1.8, 1, qr), lerp(1.8, 1, qr)); pill(g, th, 0, 0, String(d.result).toUpperCase(), { size: 58, fill: th.danger, color: '#ffffff', alpha: clamp(qr * 2) }); g.restore(); }
  }
};

/* ---------- pile: items pour into a jar while a counter runs ---------- */
SCENES.pile = (c, d) => {
  const g = c.g, th = c.th, N = clamp(Math.round(Number(d.count) || 24), 6, 40);
  const jw = 600, jh = 540, jx = W / 2, jb = MID + 330, R = N > 28 ? 38 : 46;
  const t0 = 0.35, t1 = Math.max(t0 + 1, c.dur * 0.62);
  const sim = physRun(c, 'pile', c.dur + 0.3, (M, eng) => {
    const r = rng(c.beat.seed + 11), bodies = [], spawn = [];
    const wall = (x, y, w, h) => M.Bodies.rectangle(x, y, w, h, { isStatic: true, friction: 0.3 });
    M.Composite.add(eng.world, [wall(jx, jb + 20, jw + 40, 40), wall(jx - jw / 2 - 10, jb - jh / 2, 20, jh + 40), wall(jx + jw / 2 + 10, jb - jh / 2, 20, jh + 40)]);
    for (let i = 0; i < N; i++) {
      const b = M.Bodies.circle(jx + (r() - 0.5) * (jw - 2 * R - 20), jb - jh - 120 - r() * 160, R * (0.9 + r() * 0.2), { restitution: 0.25, friction: 0.2, density: 0.0015 });
      M.Body.setAngle(b, r() * TAU); M.Body.setVelocity(b, { x: (r() - 0.5) * 4, y: 6 });
      bodies.push(b); spawn.push({ t: t0 + (t1 - t0) * (i / N), body: b });
    }
    return { bodies, spawn };
  });
  if (!sim) return SCENES.stat(c, { value: d.display || String(N), label: d.label || '' });
  physSounds(c, sim, 'pop');
  if (d.title) heading(c, d.title, TOP + 30, 0, { size: 74 });
  const qj = c.in(0.05, 0.5, Ease.outCubic, null);
  g.save(); g.globalAlpha *= qj;
  rr(g, jx - jw / 2 - 20, jb - jh, jw + 40, jh + 40, 40); g.fillStyle = rgba(th.text, 0.05); g.fill();
  g.lineWidth = 8; g.strokeStyle = rgba(th.text, 0.35); g.lineCap = 'round';
  g.beginPath(); g.moveTo(jx - jw / 2 - 20, jb - jh); g.lineTo(jx - jw / 2 - 20, jb + 4); g.quadraticCurveTo(jx - jw / 2 - 20, jb + 40, jx - jw / 2 + 20, jb + 40);
  g.lineTo(jx + jw / 2 - 20, jb + 40); g.quadraticCurveTo(jx + jw / 2 + 20, jb + 40, jx + jw / 2 + 20, jb + 4); g.lineTo(jx + jw / 2 + 20, jb - jh); g.stroke();
  g.restore();
  let landed = 0;
  for (let i = 0; i < N; i++) {
    const p = physAt(sim, i, c.t); if (!p) continue;
    if (p[1] > jb - jh) landed++;
    const col = i % 3 === 0 ? th.accent2c : th.accent;
    g.save(); g.translate(p[0], p[1]); g.rotate(p[2]);
    g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fillStyle = col; g.fill(); g.lineWidth = 3; g.strokeStyle = rgba('#000000', 0.25); g.stroke();
    icon(g, d.item || 'file', 0, 0, R * 1.15, lum(col) > 0.45 ? '#0B0E14' : '#ffffff', { lw: 10 });
    g.restore();
  }
  const disp = String(d.display || ''), pn = parseNum(disp), k = clamp(landed / N);
  const shown = pn ? fmtNum(pn, Ease.outCubic(clamp((c.t - t0) / (t1 - t0 + 0.4)))) : (disp || String(landed));
  for (let j = 0; j < 8; j++) c.mark(t0 + (t1 - t0) * j / 8, j % 2 ? null : 'count', 0.1);
  text(g, shown, W / 2, jb - jh - 80, { fam: th.head, size: fitSize(g, disp || '000', th.head, CW, 110, 50), color: th.accent, alpha: c.in(t0, 0.3, Ease.outCubic, null) });
  if (d.label) subText(c, d.label, jb + 120, t0 + 0.3, { size: 44 });
  void k;
};

/* ---------- dominoes: one push and every step knocks over the next ---------- */
SCENES.dominoes = (c, d) => {
  const g = c.g, th = c.th, labels = (d.items || []).slice(0, 6).map(String), n = Math.max(3, labels.length);
  const floorY = MID + 300, dh = 300, dw = 52, span = Math.min(880, (n - 1) * 190), x0 = W / 2 - span / 2;
  const tP = Math.max(0.8, c.cue(d.cue, c.dur * 0.3, 2.2));
  const sim = physRun(c, 'dominoes', c.dur + 0.4, (M, eng) => {
    const bodies = [];
    for (let i = 0; i < n; i++) bodies.push(M.Bodies.rectangle(x0 + (i * span) / (n - 1), floorY - dh / 2, dw, dh, { friction: 0.5, restitution: 0.02, density: 0.003, chamfer: { radius: 10 } }));
    M.Composite.add(eng.world, M.Bodies.rectangle(W / 2, floorY + 50, W * 3, 100, { isStatic: true, friction: 0.9 }));
    return { bodies, kicks: [{ t: tP, fn: MM => MM.Body.setAngularVelocity(bodies[0], 0.075) }] };
  });
  if (!sim) return SCENES.flow(c, { title: '', steps: labels.slice(0, 4).map(s => ({ icon: 'sparkle', label: s })), packet: '', note: d.result || '' });
  physSounds(c, sim, 'hit'); c.mark(tP, 'swipe');
  const qIn = c.in(0.05, 0.5, Ease.outBack, null);
  g.save(); g.fillStyle = rgba(th.text, 0.14); g.fillRect(SAFE - 40, floorY, CW + 80, 6); g.restore();
  const fallen = [];
  for (let i = 0; i < n; i++) {
    const p = physAt(sim, i, c.t); if (!p) continue;
    fallen[i] = Math.abs(p[2]) > 0.25;
    const pop = Ease.outBack(clamp(qIn * 1.5 - i * 0.08));
    g.save(); g.translate(p[0], p[1] + (1 - pop) * 300); g.rotate(p[2]);
    const col = fallen[i] ? th.accent : mixc(th.bg1, th.text, 0.85);
    const gr = g.createLinearGradient(-dw / 2, 0, dw / 2, 0); gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(1, rgba(mixc(col, '#000000', 0.3), 1));
    rr(g, -dw / 2, -dh / 2, dw, dh, 10); g.fillStyle = gr; g.fill();
    g.beginPath(); g.arc(0, -dh / 4, 8, 0, TAU); g.arc(0, dh / 4, 8, 0, TAU); g.fillStyle = rgba('#000000', 0.35); g.fill();
    g.restore();
  }
  labels.forEach((s, i) => {
    const x = x0 + (i * span) / (n - 1), y = floorY - dh - 70 - (i % 2) * 110, on = fallen[i];
    const ql = c.in(0.3 + i * 0.1, 0.4, Ease.outBack, null);
    if (ql <= 0) return;
    g.save(); g.translate(clamp(x, SAFE + 90, W - SAFE - 90), y); g.scale(lerp(0.5, 1, ql) * (on ? 1.06 : 1), lerp(0.5, 1, ql) * (on ? 1.06 : 1));
    pill(g, th, 0, 0, s.toUpperCase(), { size: n > 4 ? 32 : 38, fill: on ? th.accent : rgba(th.text, 0.14), color: on ? th.ink : th.text, alpha: clamp(ql * 1.5) });
    g.restore();
  });
  if (d.result) {
    const tr = sim.hits.length ? sim.hits[sim.hits.length - 1][0] + 0.3 : tP + 1.6, qr = c.in(tr, 0.45, Ease.outBack, 'stamp');
    if (qr > 0) { g.save(); g.translate(W / 2, floorY + 140); g.scale(lerp(1.6, 1, qr), lerp(1.6, 1, qr)); pill(g, th, 0, 0, String(d.result).toUpperCase(), { size: 52, alpha: clamp(qr * 2) }); g.restore(); }
  }
};
