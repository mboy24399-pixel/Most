'use strict';
/* World Engine (v4): more set pieces, so every card the writer can pick plays as real 3D (terminal, code,
   diff, search, phone, settings, equation, grid, scribble, sort, donut). Same contract as w3d_world.js:
   (world, beat, card) -> { root, update(c), r, ... }; every element is placed from the beat's time alone. */
(() => {
  const S = W3.SETS, H = W3.SH;
  const { group, mk, V3, text3, label, onSlab, slab, enter, heading, txtCol, slotT } = H;
  const T = () => window.THREE;
  const MONO = 'IBMPlexMono-Bold';
  /* a line of text that types itself out from the left (cropped, never squashed) */
  const typed = (w, s, cap, color, on, fam = MONO) => {
    const m = W3.label(s, cap, { fam, color: on ? W3.readable(color, [on], 3.4) : W3.readable(color, w.bgs) });
    const ww = m.userData.w;
    m.geometry.translate(ww / 2, 0, 0);
    m.userData.text.cx = ww / 2;
    return W3H.base(m);
  };
  const type = (m, q) => { W3H.reset(m); q = clamp(q); m.visible = q > 0.01; m.scale.x = Math.max(0.001, q); m.material.map.repeat.x = Math.max(0.001, q); };
  const fitW = (m, maxW) => { if (m.userData.w > maxW) { m.scale.multiplyScalar(maxW / m.userData.w); W3H.base(m); } return m; };

  /* ---------- terminal / code / diff: a 3D terminal window whose lines type themselves out */
  const term = (w, b, d, rows, o = {}) => {
    const g = group(), P = w.P, n = Math.max(1, rows.length);
    const lh = Math.min(0.9, 4.4 / n), Wd = 7.4, Ht = n * lh + 1.3;
    const win = group(); g.add(win);
    const bodyCol = '#0d1117';
    win.add(mk(W3.rbox(Wd, Ht, 0.34, 0.22), w.M.get(bodyCol, 'dark')));
    win.add(mk(W3.rbox(Wd, 0.5, 0.36, 0.2), w.M.get('#1f2633', 'dark'), 0, Ht / 2 - 0.25, 0.01));
    ['#ff5f56', '#ffbd2e', '#27c93f'].forEach((c, i) => { const dot = mk(new (T().SphereGeometry)(0.09, 16, 8), w.M.get(c, 'glow'), -Wd / 2 + 0.35 + i * 0.3, Ht / 2 - 0.25, 0.2); win.add(dot); });
    if (o.title) { const tt = label(w, String(o.title), 0.34, '#c9d1d9', null, '#1f2633'); tt.position.set(0.3, Ht / 2 - 0.25, 0.2); fitW(tt, Wd - 2.2); win.add(tt); }
    const lines = rows.map((r, i) => {
      const y = Ht / 2 - 0.85 - i * lh;
      const col = r.kind === 'del' ? '#ff7b72' : r.kind === 'add' ? '#7ee787' : r.kind === 'cmd' ? '#79c0ff' : '#e6edf3';
      const m = typed(w, (r.kind === 'del' ? '- ' : r.kind === 'add' ? '+ ' : '') + r.text, Math.min(0.62, lh * 0.66), col, bodyCol);
      m.position.set(-Wd / 2 + 0.4, y, 0.2);
      if (m.userData.w > Wd - 0.8) { const k = (Wd - 0.8) / m.userData.w; m.scale.set(k, k, 1); W3H.base(m); }
      win.add(m);
      let bar = null;
      if (r.kind === 'del') { bar = mk(new (T().BoxGeometry)(1, 0.05, 0.05), w.M.get('#ff7b72', 'glow')); bar.position.set(-Wd / 2 + 0.4, y, 0.24); win.add(W3H.base(bar)); }
      return { m, bar, r, w0: Math.min(Wd - 0.8, m.userData.w) };
    });
    const cursor = mk(new (T().BoxGeometry)(0.18, Math.min(0.62, lh * 0.66) * 0.9, 0.05), w.M.get('#e6edf3', 'glow')); win.add(cursor);
    const note = o.note ? label(w, o.note, 0.5, P.a3) : null;
    if (note) { note.position.set(0, -Ht / 2 - 0.65, 0.4); fitW(note, 7.2); g.add(note); }
    const prop = W3.obj(o.icon || 'code', w.M, P, 1.5); prop.position.set(Wd / 2 - 0.3, Ht / 2 + 0.6, -0.8); g.add(W3H.base(prop));
    W3H.base(win);
    return {
      root: g, r: 4.3,
      update(c) {
        enter(w, win, c.in(0, 0.55, Ease.outBack, 'whoosh_s'));
        win.rotation.y += Math.sin(c.t * 0.6) * 0.06;
        let t0 = 0.45, at = null;
        lines.forEach((L, i) => {
          const dur = Math.max(0.25, Math.min(0.9, L.r.text.length * 0.035));
          const ts = Math.max(t0, c.cue(L.r.cue, t0));
          const q = clamp((c.t - ts) / dur);
          type(L.m, q);
          if (q > 0 && q < 1) at = { L, q };
          c.mark(ts, L.r.kind === 'del' ? null : 'type', dur);
          if (L.bar) { const qb = clamp((c.t - ts - dur - 0.1) / 0.3); W3H.reset(L.bar); L.bar.visible = qb > 0; L.bar.scale.x = Math.max(0.001, L.w0 * qb); L.bar.position.x = L.bar.userData.p0.x + L.w0 * qb / 2; }
          t0 = ts + dur + (L.r.kind === 'del' ? 0.45 : 0.12);
        });
        const last = at || lines[lines.length - 1];
        const L = at ? at.L : last, q = at ? at.q : 1;
        cursor.visible = Math.floor(c.t * 3) % 2 === 0 || !!at;
        cursor.position.set(L.m.position.x + L.w0 * q + 0.12, L.m.position.y, 0.22);
        if (note) W3H.rise(note, c.in(Math.min(c.dur - 0.9, t0 + 0.1), 0.5, Ease.outCubic, null), -0.8);
        W3H.pop(prop, c.in(0.3, 0.5, Ease.outBack, null)); prop.rotation.y += Math.sin(c.t * 1.3) * 0.5;
      },
    };
  };
  const lineKind = s => (/^\s*\$/.test(s) ? 'cmd' : 'out');
  S.terminal = (w, b, d) => term(w, b, d, (d.lines || []).slice(0, 6).map(s => ({ text: String(s), kind: lineKind(String(s)) })), { title: d.title || 'terminal', icon: 'code' });
  S.code = (w, b, d) => term(w, b, d, (d.lines || []).slice(0, 5).map(s => ({ text: String(s), kind: 'out' })), { title: d.title, note: d.note, icon: 'code' });
  S.diff = (w, b, d) => term(w, b, d, [...(d.removed || []).slice(0, 3).map(s => ({ text: String(s), kind: 'del', cue: d.cue })),
    ...(d.added || []).slice(0, 3).map(s => ({ text: String(s), kind: 'add' }))], { title: d.title, note: d.note, icon: 'bug' });

  /* ---------- search: a search bar types the query, results drop in, one gets flagged */
  S.search = (w, b, d) => {
    const g = group(), P = w.P, res = (d.results || []).slice(0, 4), n = res.length;
    const bar = group(); bar.add(slab(w, 7.2, 1.05, '#ffffff', 0.32));
    const mag = W3.obj('search', w.M, P, 0.8); mag.position.set(-3.05, 0, 0.3); bar.add(mag);
    const q = typed(w, String(d.query || ''), 0.42, '#1f2937', '#ffffff', w.bodyFont); q.position.set(-2.55, 0, 0.2); fitW(q, 5.8); bar.add(q);
    bar.position.y = 2.6; g.add(W3H.base(bar));
    const flag = Number.isInteger(d.flag) ? d.flag : -1;
    const cards = res.map((r, i) => {
      const cd = group(), bad = i === flag, cc = bad ? '#3b0d12' : W3.shade(P.floor, 0.22).getStyle();
      cd.add(slab(w, 6.8, 0.95, cc, 0.22));
      if (bad) { const rim = mk(W3.rbox(7.0, 1.12, 0.12, 0.2), w.M.get('#ef4444', 'glow')); rim.position.z = -0.08; cd.add(rim); }
      const t = onSlab(w, String(r), 0.4, cc); t.position.set(0, 0, 0.16); fitW(t, 5.4); cd.add(t);
      let pill = null;
      if (bad && d.label) { pill = label(w, String(d.label).toUpperCase(), 0.42, '#ffffff', '#ef4444'); pill.position.set(2.7, 0.55, 0.4); cd.add(pill); }
      cd.position.set(0, 1.35 - i * 1.2, 0); g.add(W3H.base(cd));
      return { cd, pill, bad };
    });
    return {
      root: g, r: 4.3, flatText: true,
      update(c) {
        W3H.pop(bar, c.in(0, 0.45, Ease.outBack, 'pop'));
        const tq = clamp((c.t - 0.35) / Math.max(0.4, String(d.query || '').length * 0.05));
        type(q, tq); c.mark(0.35, 'type', 0.6);
        mag.rotation.z = Math.sin(c.t * 3) * 0.15;
        const t1 = 0.45 + Math.max(0.4, String(d.query || '').length * 0.05);
        cards.forEach((k, i) => {
          enter(w, k.cd, c.in(t1 + i * 0.22, 0.45, Ease.outBack, 'pop'));
          if (k.bad) {
            const tf = c.cue(d.cue, t1 + n * 0.22 + 0.4), qf = Ease.outBack(clamp((c.t - tf) / 0.4));
            c.mark(tf, 'stamp');
            k.cd.position.z += 0.6 * qf; k.cd.rotation.z = -0.05 * qf;
            if (k.pill) W3H.pop(k.pill, qf);
          }
        });
      },
    };
  };

  /* ---------- phone: a 3D phone, its messages popping out as bubbles */
  S.phone = (w, b, d) => {
    const g = group(), P = w.P, msgs = (d.lines || []).slice(0, 3);
    const ph = W3.obj('phone', w.M, P, 4.4); ph.position.set(-2.1, 0.2, -0.6); ph.rotation.y = 0.35; g.add(W3H.base(ph));
    const bubbles = msgs.map((m, i) => {
      const bb = group(), lines = W3H.lines(String(m), 20, 2), col = i % 2 ? P.a2 : P.a1;
      const ww = 4.4, hh = lines.length * 0.55 + 0.55;
      bb.add(slab(w, ww, hh, col, 0.26));
      if (d.icon) { const ic = W3.obj(d.icon, w.M, P, 0.7); ic.position.set(-ww / 2 + 0.1, hh / 2, 0.3); bb.add(ic); }
      lines.forEach((ln, k) => { const t = onSlab(w, ln, 0.4, col); t.position.set(0.15, ((lines.length - 1) / 2 - k) * 0.55, 0.16); fitW(t, ww - 0.6); bb.add(t); });
      bb.position.set(1.5, 2.0 - i * (hh + 0.35), 0.8); g.add(W3H.base(bb));
      return bb;
    });
    const lab = d.label ? text3(w, String(d.label), W3.fitH(W3H.lines(d.label, 18, 1), 0.7, 7, w.font), txtCol(w), P.a1, { depth: 0.14 }) : null;
    if (lab) { lab.position.set(0, -3.1, 0.6); g.add(lab); }
    return {
      root: g, r: 4.3,
      update(c) {
        W3H.spin(ph, c.in(0, 0.7, Ease.outBack, 'whoosh_s'));
        ph.rotation.y += Math.sin(c.t * 0.9) * 0.12;
        bubbles.forEach((bb, i) => W3H.pop(bb, c.in(0.5 + i * 0.45, 0.4, Ease.outBack, 'ding')));
        if (lab) W3H.rise(lab, c.in(0.6 + bubbles.length * 0.45, 0.5, Ease.outCubic, null), -1);
      },
    };
  };

  /* ---------- mockui: a settings panel; a pointer taps each switch on */
  S.mockui = (w, b, d) => {
    const g = group(), P = w.P, steps = (d.steps || []).slice(0, 4), n = Math.max(1, steps.length);
    const panelCol = W3.shade(P.floor, 0.14).getStyle();
    const pane = group(); pane.add(slab(w, 6.6, n * 1.15 + 1.5, panelCol, 0.3));
    const app = d.app ? label(w, String(d.app), 0.5, P.txt, null, panelCol) : null;
    if (app) { app.position.set(0, (n * 1.15 + 1.5) / 2 - 0.55, 0.2); fitW(app, 5.6); pane.add(app); }
    const rows = steps.map((s, i) => {
      const y = (n * 1.15 + 1.5) / 2 - 1.5 - i * 1.15;
      const t = onSlab(w, String(s.label || ''), 0.42, panelCol); t.position.set(-0.9, y, 0.2); fitW(t, 3.8); pane.add(t);
      const track = mk(new (T().CapsuleGeometry)(0.26, 0.6, 6, 16), w.M.get('#4b5563', 'dark')); track.rotation.z = Math.PI / 2; track.position.set(2.3, y, 0.2); pane.add(track);
      const knob = mk(new (T().SphereGeometry)(0.24, 24, 12), w.M.get('#ffffff')); knob.position.set(2.0, y, 0.42); pane.add(knob);
      return { track, knob, y, s };
    });
    const finger = W3.obj('target', w.M, P, 0.7); pane.add(finger);
    const res = d.result ? label(w, String(d.result).toUpperCase(), 0.6, P.light ? '#ffffff' : P.ink, '#22c55e') : null;
    if (res) { res.position.set(0, -(n * 1.15 + 1.5) / 2 - 0.7, 0.6); fitW(res, 6.4); g.add(res); }
    g.add(W3H.base(pane));
    const on = new (T().Color)('#22c55e'), off = new (T().Color)('#4b5563');
    return {
      root: g, r: 4.3, flatText: true,
      update(c) {
        enter(w, pane, c.in(0, 0.55, Ease.outBack, 'whoosh_s'));
        let last = 0.6;
        rows.forEach((r, i) => {
          const ts = c.slot(r.s, i, n, 0.7), q = Ease.outBack(clamp((c.t - ts) / 0.3));
          c.mark(ts, 'click');
          r.knob.position.x = 2.0 + 0.6 * clamp(q, 0, 1.1);
          r.track.material = q > 0.5 ? w.M.get('#22c55e', 'glow') : w.M.get('#4b5563', 'dark');
          if (c.t >= ts - 0.4) last = ts;
        });
        const k = rows.findIndex(r => c.t < c.slot(r.s, rows.indexOf(r), n, 0.7));
        const tgt = rows[k < 0 ? rows.length - 1 : k];
        if (tgt) { finger.visible = c.t > 0.3; finger.position.set(2.4, tgt.y - 0.35, 0.9 + Math.abs(Math.sin(c.t * 6)) * 0.15); }
        if (res) W3H.pop(res, c.in(Math.min(c.dur - 0.8, last + 0.5), 0.45, Ease.outBack, 'ding'));
      },
    };
  };

  /* ---------- equation: parts in a row, each popping in as it is said */
  S.equation = (w, b, d) => {
    const g = group(), P = w.P, parts = (d.parts || []).slice(0, 7), n = parts.length;
    const strs = parts.map(p => String(p.text || ''));
    const gap = 0.35, h0 = 1.2;
    let h = h0;
    const widthAt = hh => strs.reduce((s, x) => s + W3.textWidth(x || ' ', hh, w.font), 0) + gap * (n - 1);
    if (widthAt(h) > 7.4) h = h * 7.4 / widthAt(h);
    const opW = hh => strs.reduce((s2, x2) => s2 + (/^[=+\-−×x÷*/]$/.test(x2.trim()) ? hh * 0.8 - W3.textWidth(x2 || ' ', hh, w.font) : 0), 0);
    if (widthAt(h) + opW(h) > 7.4) h = h * 7.4 / (widthAt(h) + opW(h));
    let x = -(widthAt(h) + opW(h)) / 2;
    const opMesh = (o, hh) => {
      const gg = group(), M = w.M.get(P.a2), bar = (len, rot = 0) => { const m = mk(W3.rbox(len, hh * 0.16, hh * 0.2, hh * 0.06), M); m.rotation.z = rot; gg.add(m); return m; };
      const dot = (y) => { const m = mk(new (T().SphereGeometry)(hh * 0.12, 16, 8), M, 0, y, 0); gg.add(m); };
      if (o === '=') { bar(hh * 0.7).position.y = hh * 0.16; bar(hh * 0.7).position.y = -hh * 0.16; }
      else if (o === '+') { bar(hh * 0.7); bar(hh * 0.7, Math.PI / 2); }
      else if (o === '-' || o === '−') bar(hh * 0.7);
      else if (o === '÷' || o === '/') { bar(hh * 0.7); dot(hh * 0.3); dot(-hh * 0.3); }
      else { bar(hh * 0.7, Math.PI / 4); bar(hh * 0.7, -Math.PI / 4); }        /* × x * */
      gg.userData.text = { s: o, w: hh * 0.7, h: hh * 0.7, color: P.a2, solid: true };
      return W3H.base(gg);
    };
    const items = parts.map((p, i) => {
      const op = /^[=+\-−×x÷*/]$/.test(strs[i].trim());
      const wd = op ? h * 0.8 : W3.textWidth(strs[i] || ' ', h, w.font);
      const m = op ? opMesh(strs[i].trim(), h) : text3(w, strs[i] || ' ', h, p.accent ? P.a3 : txtCol(w), P.a1);
      m.position.set(x + wd / 2, 0.3, 0); g.add(m);
      let lb = null;
      if (p.label) { lb = label(w, String(p.label), 0.36, P.txt); lb.position.set(x + wd / 2, 0.3 - h * 0.8 - 0.35, 0.2); fitW(lb, Math.max(1.2, wd + 0.3)); g.add(lb); }
      x += wd + gap;
      return { m, lb, p };
    });
    const kick = d.kicker ? label(w, String(d.kicker).toUpperCase(), 0.46, P.light ? '#ffffff' : P.ink, P.a1) : null;
    if (kick) { kick.position.set(0, 0.3 + h * 0.8 + 0.6, 0.2); g.add(kick); }
    const note = d.note ? label(w, d.note, 0.48, P.a3) : null;
    if (note) { note.position.set(0, 0.3 - h * 0.8 - 1.25, 0.3); fitW(note, 7.2); g.add(note); }
    return {
      root: g, r: 4.2, flatText: true,
      update(c) {
        if (kick) W3H.pop(kick, c.in(0, 0.4, Ease.outBack, null));
        items.forEach((it, i) => {
          const ts = slotT(c, it.p, i, n, 0.2), q = c.in(ts, 0.45, Ease.outBack, 'pop');
          enter(w, it.m, q);
          if (it.p.accent) it.m.position.y += Math.sin(c.t * 2.2) * 0.06;
          if (it.lb) W3H.pop(it.lb, c.in(ts + 0.2, 0.35, Ease.outBack, null));
        });
        if (note) W3H.rise(note, c.in(Math.min(c.dur - 0.9, 0.5 + n * 0.3), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };

  /* ---------- grid: a field of blocks, `fill` of them rising and lighting up */
  S.grid = (w, b, d) => {
    const g = group(), P = w.P;
    const cols = clamp(Number(d.cols) || 10, 1, 10), rows = clamp(Number(d.rows) || 4, 1, 8);
    const total = Math.min(40, cols * rows), fill = clamp(Number(d.fill) || 0, 0, total);
    const cs = Math.min(6.8 / cols, 4.6 / rows), sz = cs * 0.78;
    const offM = w.M.get(W3.shade(P.floor, 0.3).getStyle(), 'dark'), onM = w.M.get(P.a1);
    const blocks = [];
    for (let i = 0; i < total; i++) {
      const cx = i % cols, cy = Math.floor(i / cols);
      const m = mk(W3.rbox(sz, sz, sz * 0.6, sz * 0.18), i < fill ? onM : offM, (cx - (cols - 1) / 2) * cs, ((rows - 1) / 2 - cy) * cs + 0.4, 0);
      g.add(W3H.base(m)); blocks.push(m);
    }
    const t = d.title ? heading(w, g, d.title, ((rows - 1) / 2) * cs + 0.4 + cs + 0.4) : null;
    const lab = d.label ? text3(w, String(d.label), W3.fitH(W3H.lines(d.label, 18, 1), 0.62, 7, w.font), P.a3, P.a2, { depth: 0.12 }) : null;
    if (lab) { lab.position.set(0, -((rows - 1) / 2) * cs + 0.4 - cs - 0.5, 0.3); g.add(lab); }
    return {
      root: g, r: 4.2,
      update(c) {
        if (t) W3H.pop(t, c.in(0, 0.4, Ease.outBack, null));
        blocks.forEach((m, i) => {
          W3H.pop(m, c.in(0.15 + i * 0.012, 0.3, Ease.outBack, i === 0 ? 'pop' : null));
          if (i < fill) { const q = Ease.outBack(clamp((c.t - 0.7 - i * 0.05) / 0.3)); m.position.z += q * 0.5; m.material = q > 0.3 ? onM : offM; }
        });
        if (fill) c.mark(0.7, 'count', fill * 0.05);
        if (lab) W3H.rise(lab, c.in(0.9 + fill * 0.05, 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };

  /* ---------- scribble: a statement; a glowing ring circles the marked word; a note points at it */
  S.scribble = (w, b, d) => {
    const g = group(), P = w.P;
    const lines = W3H.lines(String(d.text || ''), 14, 3), h = W3.fitH(lines, 1.0, 7.2, w.font);
    const mark = norm(String(d.mark || '').split(/\s+/)[0] || '');
    let target = null;
    lines.forEach((ln, li) => {
      const words = ln.split(' '), sp = h * 0.4, widths = words.map(x => W3.textWidth(x, h, w.font));
      let x = -(widths.reduce((a, v) => a + v, 0) + sp * (words.length - 1)) / 2;
      words.forEach((wd, i) => {
        const m = text3(w, wd, h, norm(wd) === mark ? P.a3 : txtCol(w), P.a1, { depth: 0.16 });
        m.position.set(x + widths[i] / 2, ((lines.length - 1) / 2 - li) * h * 1.4 + 0.5, 0); g.add(m);
        if (norm(wd) === mark && !target) target = { m, w: widths[i] };
        x += widths[i] + sp;
      });
    });
    const ringR = target ? Math.max(target.w * 0.62, h * 0.8) : 1;
    const ring = mk(new (T().TorusGeometry)(1, 0.06, 8, 64, 0.001), w.M.get('#ff3b5c', 'glow'));
    ring.scale.set(ringR, h * 0.95, 1); if (target) ring.position.copy(target.m.position).add(V3(0, 0, 0.3));
    g.add(ring);
    const note = d.note ? label(w, String(d.note), 0.5, '#ffffff', '#ff3b5c') : null;
    if (note) { note.position.set(0, -((lines.length - 1) / 2) * h * 1.4 + 0.5 - h - 1.0, 0.5); fitW(note, 6.8); g.add(note); }
    let last = -1;
    return {
      root: g, r: 4.2, flatText: true,
      update(c) {
        g.children.forEach(o => { if (o.userData.text && o.geometry && o.geometry.type === 'ExtrudeGeometry') enter(w, o, c.in(0.05, 0.5, Ease.outBack, null)); });
        const tm = c.cue(d.cue || d.mark, 0.9), q = Ease.inOutCubic(clamp((c.t - tm) / 0.6));
        c.mark(tm, 'swipe');
        const a = Math.max(0.001, TAU * 1.06 * q);
        if (Math.abs(a - last) > 0.03) { ring.geometry.dispose(); ring.geometry = new (T().TorusGeometry)(1, 0.06, 8, 64, a); last = a; }
        ring.visible = q > 0.01 && !!target; ring.rotation.z = 0.4;
        if (note) W3H.pop(note, c.in(tm + 0.55, 0.4, Ease.outBack, 'pop'));
      },
    };
  };

  /* ---------- sort: bars that sort themselves, swap by swap */
  S.sort = (w, b, d) => {
    const g = group(), P = w.P, r = rng(b.seed || 7), n = 7;
    const vals = Array.from({ length: n }, (_, i) => i + 1).sort(() => r() - 0.5);
    const swaps = [], a = vals.slice();
    for (let i = 0; i < n; i++) for (let j = 0; j < n - 1 - i; j++) if (a[j] > a[j + 1]) { swaps.push([j, j + 1]); [a[j], a[j + 1]] = [a[j + 1], a[j]]; }
    const bw = 0.72, gap = 0.95;
    const bars = vals.map((v, i) => { const m = mk(W3.rbox(bw, 1, bw, 0.1), w.M.get(v === n ? P.a3 : i % 2 ? P.a1 : P.a2)); m.userData.v = v; g.add(m); return m; });
    const t = heading(w, g, d.title, 3.3);
    const lab = label(w, `${d.label || 'swaps'}: 0`, 0.46, P.txt); lab.position.set(0, -2.9, 0.3); g.add(lab);
    const counters = swaps.length ? [0, ...swaps.map((_, i) => i + 1)] : [0];
    const labs = counters.map(k => { const L = label(w, `${d.label || 'swaps'}: ${k}`, 0.46, P.txt); L.position.set(0, -2.9, 0.3); L.visible = false; g.add(W3H.base(L)); return L; });
    lab.visible = false;
    return {
      root: g, r: 4.2,
      update(c) {
        if (t) W3H.pop(t, c.in(0, 0.4, Ease.outBack, null));
        const span = Math.max(1.2, c.dur - 1.2), per = span / Math.max(1, swaps.length);
        const order = vals.map((_, i) => i);
        let k = 0, frac = 0;
        for (; k < swaps.length; k++) { const ts = 0.5 + k * per; if (c.t < ts) break; frac = clamp((c.t - ts) / Math.min(0.3, per * 0.8)); if (frac < 1) break; const [p, q] = swaps[k]; [order[p], order[q]] = [order[q], order[p]]; }
        const pos = new Map(order.map((bi, slot) => [bi, slot]));
        const sw = k < swaps.length && frac > 0 && frac < 1 ? swaps[k] : null;
        bars.forEach((m, bi) => {
          const hh = 0.5 + m.userData.v * 0.55; let slot = pos.get(bi);
          let x = (slot - (n - 1) / 2) * gap, z = 0;
          if (sw) { const [p, q] = sw, e = Ease.inOutCubic(frac); if (order[p] === bi) { x = lerp((p - (n - 1) / 2) * gap, (q - (n - 1) / 2) * gap, e); z = Math.sin(Math.PI * e) * 0.8; } else if (order[q] === bi) { x = lerp((q - (n - 1) / 2) * gap, (p - (n - 1) / 2) * gap, e); z = -Math.sin(Math.PI * e) * 0.8; } }
          const qi = Ease.outBack(clamp((c.t - 0.1 - bi * 0.04) / 0.35));
          m.scale.set(1, Math.max(0.01, hh * qi), 1); m.position.set(x, -2.3 + hh * qi / 2, z);
        });
        for (let i = 0; i < swaps.length; i++) c.mark(0.5 + i * per, 'tone', (i % 5) / 4);
        const shown = Math.min(labs.length - 1, k);
        labs.forEach((L, i) => { L.visible = i === shown && c.t > 0.3; });
      },
    };
  };

  /* ---------- donut: a 3D ring chart; the slices grow round in turn, the biggest pops out */
  S.donut = (w, b, d) => {
    const g = group(), P = w.P, items = (d.items || []).slice(0, 4);
    const tot = items.reduce((s, it) => s + Math.max(0, Number(it.value) || 0), 0) || 1;
    const cols = [P.a1, P.a2, P.a3, W3.shade(P.a1, 0.35).getStyle()];
    let a0 = Math.PI / 2;
    const big = items.reduce((bi, it, i) => (Number(it.value) > Number(items[bi].value) ? i : bi), 0);
    const slices = items.map((it, i) => {
      const share = Math.max(0, Number(it.value) || 0) / tot, arc = Math.max(0.02, TAU * share - 0.04);
      const m = mk(new (T().TorusGeometry)(2.0, 0.55, 16, 64, 0.001), w.M.get(cols[i % 4]));
      m.rotation.z = a0; g.add(m);
      const mid = a0 + arc / 2;
      const lb = label(w, `${it.label || ''} ${Math.round(share * 100)}%`.trim(), 0.42, '#ffffff', W3.shade(cols[i % 4], -0.45).getStyle());
      lb.position.set(Math.cos(mid) * 3.25, Math.sin(mid) * 2.9, 0.6); fitW(lb, 3.2); g.add(lb);
      const s = { m, lb, arc, a0, mid, it, last: -1 };
      a0 += TAU * share;
      return s;
    });
    const ctr = d.center ? text3(w, String(d.center), W3.fitH([String(d.center)], 0.9, 2.6, w.font), txtCol(w), P.a1) : null;
    if (ctr) g.add(ctr);
    const t = d.title ? heading(w, g, d.title, 3.9) : null;
    return {
      root: g, r: 4.3,
      update(c) {
        if (t) W3H.pop(t, c.in(0, 0.4, Ease.outBack, null));
        slices.forEach((s, i) => {
          const ts = slotT(c, s.it, i, slices.length, 0.25), q = Ease.outCubic(clamp((c.t - ts) / 0.6));
          c.mark(ts, 'rise');
          const a = Math.max(0.001, s.arc * q);
          if (Math.abs(a - s.last) > 0.02) { s.m.geometry.dispose(); s.m.geometry = new (T().TorusGeometry)(2.0, 0.55, 16, 64, a); s.last = a; }
          s.m.visible = q > 0.01;
          const pop = i === big ? Ease.outBack(clamp((c.t - ts - 0.7) / 0.4)) * 0.35 : 0;
          s.m.position.set(Math.cos(s.mid) * pop, Math.sin(s.mid) * pop, 0);
          W3H.pop(s.lb, c.in(ts + 0.4, 0.35, Ease.outBack, null));
        });
        if (ctr) W3H.pop(ctr, c.in(0.3, 0.5, Ease.outBack, null));
        g.rotation.x = -0.15 + Math.sin(c.t * 0.6) * 0.05;
      },
    };
  };

  /* ---------- line: a 3D line chart that draws itself and lands on the value */
  S.line = (w, b, d) => {
    const g = group(), P = w.P, pts = (d.points || []).slice(-8);
    const n = Math.max(2, pts.length), ys = pts.map(p => Number(p.y) || 0), lo = Math.min(...ys, 0), hi = Math.max(...ys, 1e-9);
    const v = pts.map((p, i) => V3(-3.2 + 6.4 * i / (n - 1), -1.9 + 3.8 * ((Number(p.y) || 0) - lo) / (hi - lo || 1), 0));
    const curve = new (T().CatmullRomCurve3)(v.length > 1 ? v : [V3(-3, 0, 0), V3(3, 0, 0)], false, 'catmullrom', 0.2);
    const tube = mk(new (T().TubeGeometry)(curve, 120, 0.1, 8, false), w.M.get(P.a1, 'glow')); g.add(tube);
    const total = tube.geometry.index.count;
    const floorG = mk(W3.rbox(7.2, 0.12, 1.2, 0.05), w.M.get(W3.shade(P.floor, 0.25).getStyle(), 'dark'), 0, -2.3, 0); g.add(floorG);
    const dots = v.map((p, i) => { const m = mk(new (T().SphereGeometry)(0.17, 16, 8), w.M.get(P.a3, 'glow')); m.position.copy(p); g.add(W3H.base(m)); return m; });
    const xl = pts.map((p, i) => { const L = label(w, String(p.x || ''), 0.34, P.txt); L.position.set(v[i].x, -2.75, 0.5); fitW(L, 6.4 / n); g.add(L); return L; });
    const disp = d.display ? text3(w, String(d.display), W3.fitH([String(d.display)], 0.95, 4, w.font), P.a3, P.a2) : null;
    if (disp) { disp.position.set(Math.min(2.3, v[v.length - 1].x - 0.4), Math.min(2.1, v[v.length - 1].y + 0.95), 0.3); g.add(disp); }
    const t = heading(w, g, d.title, 3.4);
    const note = d.label ? label(w, String(d.label), 0.42, P.txt) : null;
    if (note) { note.position.set(0, -3.5, 0.4); fitW(note, 7); g.add(note); }
    return {
      root: g, r: 4.2,
      update(c) {
        if (t) W3H.pop(t, c.in(0, 0.4, Ease.outBack, null));
        const span = Math.max(1.0, Math.min(c.dur - 1.0, 2.2)), q = Ease.inOutSine(clamp((c.t - 0.3) / span));
        c.mark(0.3, 'rise', span);
        tube.geometry.setDrawRange(0, Math.floor(total * q / 3) * 3);
        dots.forEach((m, i) => W3H.pop(m, q >= i / (n - 1) - 1e-3 ? Ease.outBack(clamp((c.t - 0.3 - span * i / (n - 1)) / 0.25)) : 0));
        xl.forEach((L, i) => W3H.pop(L, c.in(0.3 + span * i / (n - 1), 0.3, Ease.outBack, null)));
        if (disp) W3H.pop(disp, c.in(0.3 + span, 0.45, Ease.outBack, 'impact'));
        if (note) W3H.rise(note, c.in(0.5 + span, 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };

  /* ---------- wave: a sound or radio wave of 3D bars around a speaker or antenna */
  S.wave = (w, b, d) => {
    const g = group(), P = w.P, n = 22;
    const bars = Array.from({ length: n }, (_, i) => { const m = mk(W3.rbox(0.22, 1, 0.22, 0.06), w.M.get(i % 2 ? P.a1 : P.a2)); m.position.x = (i - (n - 1) / 2) * 0.32; g.add(m); return m; });
    const src = W3.obj(/radio|signal|wifi|5g|antenna/i.test(`${d.label} ${d.sub}`) ? 'tower' : 'speaker', w.M, P, 1.6); src.position.set(0, 2.4, -0.6); g.add(W3H.base(src));
    const lab = d.label ? text3(w, String(d.label), W3.fitH(W3H.lines(d.label, 16, 1), 0.7, 7, w.font), txtCol(w), P.a1, { depth: 0.14 }) : null;
    if (lab) { lab.position.set(0, -2.2, 0.4); g.add(lab); }
    const sub = d.sub ? label(w, String(d.sub), 0.46, P.txt) : null;
    if (sub) { sub.position.set(0, -3.2, 0.4); fitW(sub, 7); g.add(sub); }
    return {
      root: g, r: 4.2,
      update(c) {
        const q = clamp(c.t / 0.6);
        bars.forEach((m, i) => { const x = i / (n - 1); const hgt = 0.2 + q * (0.6 + 1.6 * Math.abs(Math.sin(c.t * 5 + x * 9)) * Math.sin(Math.PI * x)); m.scale.y = hgt; m.position.y = 0; });
        c.mark(0.1, 'rise', 0.6);
        W3H.pop(src, c.in(0.1, 0.5, Ease.outBack, null)); src.rotation.y = Math.sin(c.t) * 0.4;
        if (lab) W3H.pop(lab, c.in(0.4, 0.45, Ease.outBack, null));
        if (sub) W3H.rise(sub, c.in(0.8, 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };
})();
