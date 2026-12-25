'use strict';
/* Motion Engine v3 - the compositor. Per frame: shader background -> scene layer(s) with a camera and
   transitions (2D or GL shader) -> bloom, light leaks, grade, vignette, grain -> kinetic captions.
   Exposed to Python as window.MOTION. Any frame renders on its own, so pages work in parallel. */

const TRANSITIONS = ['slide', 'zoom', 'iris', 'wipe', 'glitch', 'flash', 'spin', 'push', 'blinds', 'focus'];
const TR_IN = 0.20, TR_OUT = 0.30;           /* transition window around each cut */
const SCENES_3D = ['device3d', 'globe3d', 'bars3d', 'text3d'];
/* pattern interrupts: a scene that breaks the rhythm, or a hard cut; one at least every 6-8 s */
const INTERRUPT_SCENES = ['quiz', 'collapse', 'dominoes', 'pile', 'warp', 'swarm', 'text3d', 'device3d', 'globe3d', 'bars3d',
  'map', 'route', 'whiteboard', 'scribble', 'reveal', 'alert'];
const HARD_CUTS = ['flash', 'glitch', 'zoom', 'spin', 'zoomblur', 'rgbsplit', 'whip'];
const CAP_W = 800;                            /* caption lines stay clear of Facebook's button rail (x > 960) */
/* scenes framed by their own camera (3D, maps, particles): never auto-shrunk, they may fill the frame */
const FULL_BLEED = [...SCENES_3D, 'map', 'route', 'warp', 'swarm'];

const MOTION = (() => {
  const E = {
    tl: null, th: null, beats: [], chunks: [], cap: null, recording: false, recorded: [], errors: [],
    main: null, A: null, B: null, bg: null, grain: [], vign: null, imgs: new Map(), punches: [],
    stats: { n: 0, bg: 0, scene: 0, over: 0, cap: 0, enc: 0 }, fps: 30, glt: null, looks: null, audit: null,
  };
  const fam = f => String(f || '').replace(/\.(ttf|otf|woff2?)$/i, '');
  const toHex = c => '#' + hexRgb(c).map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');

  function themeFrom(tl) {
    const s = tl.theme || {}, r = rng((tl.seed || 1) + 11);
    const accent = s.accent || '#FF7A6B';
    const a2 = s.accent2 || toHex(secondAccent(accent, r()));
    const bg1 = s.bg_top || '#0B0F1A';
    return {
      bg1, bg2: s.bg_bottom || '#16203A', accent, accent2: a2, accent2c: a2,
      text: s.text || '#FFFFFF', muted: s.muted || '#9AA3B5',
      ink: lum(accent) > 0.3 ? bg1 : '#FFFFFF', danger: '#FF5A5F', good: '#3DDC97',
      head: fam(s.font_head || 'Montserrat-Black.ttf'), body: fam(s.font_body || 'Poppins-SemiBold.ttf'),
      bgIntensity: s.bg_intensity ?? 1,
    };
  }

  function buildChunks(tokens, maxWords) {
    const raw = []; let cur = [];
    for (const tk of tokens) {
      const prev = cur[cur.length - 1];
      if (cur.length && (cur.length >= maxWords || prev.beat !== tk.beat || tk.start - prev.end > 0.45 || /[.!?;:,]$/.test(prev.display))) { raw.push(cur); cur = []; }
      cur.push(tk);
    }
    if (cur.length) raw.push(cur);
    return raw.map((ws, i) => {
      const next = raw[i + 1];
      return { words: ws, start: ws[0].start - 0.06, end: Math.min(ws[ws.length - 1].end + 0.4, next ? next[0].start - 0.06 : 1e9) };
    });
  }

  async function init(tl) {
    E.tl = tl; E.th = themeFrom(tl); E.errors = []; E.fps = Number(tl.fps) > 0 ? Number(tl.fps) : 30;
    const capStyle = tl.captions.style || {};
    const wf = tl.world || {};
    const files = new Set([tl.theme.font_head, tl.theme.font_body, capStyle.font, 'DejaVuSans-Bold.ttf', 'Poppins-Black.ttf',
      'Montserrat-Black.ttf', 'Poppins-SemiBold.ttf', 'Kalam-Bold.ttf', 'IBMPlexMono-Bold.ttf',
      wf.font ? `${wf.font}.ttf` : '', wf.body ? `${wf.body}.ttf` : ''].filter(Boolean));
    await Promise.all([...files].map(async f => {
      try { const ff = new FontFace(fam(f), `url("${tl.fontBase}/${f}")`); await ff.load(); document.fonts.add(ff); }
      catch (e) { E.errors.push(`font ${f}: ${e}`); }
    }));
    const r = rng(tl.seed || 1), look = tl.look || {};
    E.beats = tl.beats.map((b, i) => ({ ...b, index: i, seed: hash(`${tl.slug}:${i}`), variant: hash(`${tl.slug}:v${i}`) % 3 }));
    /* shader transitions when WebGL works (half the cuts), the 2D set otherwise */
    if (tl.glTransitions !== false) {
      try { E.glt = new GLTrans(Number(tl.gltW) || 720, Number(tl.gltH) || 1280); if (!E.glt.gl) E.glt = null; }
      catch (e) { E.glt = null; E.errors.push(`gl transitions: ${e}`); }
    }
    const pool2 = (look.transitions2d || TRANSITIONS).filter(x => TRANSITIONS.includes(x));
    const poolGL = E.glt ? (look.transitionsGL || GL_TRANSITIONS).filter(x => GL_TRANSITIONS.includes(x)) : [];
    /* a transition per cut, never the same twice in a row; the first cut (out of the hook) hits hard */
    let last = '';
    E.beats.forEach((b, i) => {
      if (i === 0) return;
      const pool = poolGL.length && (i % 2 === 1) ? poolGL : pool2;
      let tr = i === 1 ? pick(r, poolGL.length ? ['zoomblur', 'rgbsplit', 'whip'] : ['zoom', 'flash', 'glitch']) : pick(r, pool);
      if (tr === last) tr = pool[(pool.indexOf(tr) + 1 + Math.floor(r() * 3)) % pool.length];
      const forced = tl.transition && (TRANSITIONS.includes(tl.transition) || (E.glt && GL_TRANSITIONS.includes(tl.transition))) ? tl.transition : '';
      b.transition = forced || tr; b.dir = r() > 0.5 ? 1 : -1; last = tr;
    });
    /* no stretch longer than ~6-8 s without an interrupt: force a hard cut where one is due, a scene
       early when waiting for the next scene change would run past 8 s (planJolts covers long scenes) */
    E.interrupts = [0];
    E.beats.forEach((b, i) => {
      if (i === 0) return;
      const t0 = b.span[0], scene = INTERRUPT_SCENES.includes(b.card && b.card.type), last = E.interrupts[E.interrupts.length - 1];
      const due = t0 - last >= 6 || (b.span[1] - last > 8 && t0 - last >= 2.5);
      if (!scene && !HARD_CUTS.includes(b.transition) && due && !tl.transition) {
        const hard = (poolGL.length ? ['zoomblur', 'rgbsplit', 'whip'].filter(x => poolGL.includes(x)) : []).concat(['flash', 'glitch', 'zoom']);
        const prev = E.beats[i - 1].transition;
        b.transition = hard.find(x => x !== prev && (GL_TRANSITIONS.includes(x) ? !!E.glt : true)) || 'flash';
      }
      if (scene || HARD_CUTS.includes(b.transition)) E.interrupts.push(Math.round(t0 * 100) / 100);
    });
    E.cap = {
      fam: fam(capStyle.font || 'Poppins-Black.ttf'), size: Number(capStyle.size || 80) * 1.02, y: Number(capStyle.y || 1390),
      upper: capStyle.upper !== false, mode: capStyle.mode || 'box', maxWords: Number(capStyle.max_words || 3),
    };
    E.chunks = buildChunks(tl.captions.tokens || [], E.cap.maxWords);
    E.punches = (tl.captions.tokens || []).filter(t => t.emphasis).map(t => t.start);
    const bgPool = (look.bg || BG_STYLES).filter(x => BG_STYLES.includes(x));
    E.bg = new Background(E.th, tl.bgStyle || pick(r, bgPool.length ? bgPool : BG_STYLES), tl.seed || 1, E.beats.map(b => b.span[0]));
    E.main = layer(); E.A = layer(); E.B = layer(); E.S = layer(); E.BG = layer(); E.bgCPU = layer(540, 960);
    E.FA = layer(); E.FB = layer(); E.small = layer(270, 480); E.WA = layer(720, 1280);
    E.looks = tl.looks === false ? null : new Looks(E.th, look, tl.seed || 1, E.beats);
    E.grain = [0, 1, 2].map(k => {
      const L = layer(360, 640), img = L.g.createImageData(360, 640), rr2 = rng((tl.seed || 1) + k * 101);
      for (let i = 0; i < img.data.length; i += 4) { const v = 110 + rr2() * 145; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
      L.g.putImageData(img, 0, 0); return L.c;
    });
    const V = layer(), vg = V.g.createRadialGradient(W / 2, H * 0.46, H * 0.28, W / 2, H * 0.5, H * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    V.g.fillStyle = vg; V.g.fillRect(0, 0, W, H); E.vign = V.c;
    await document.fonts.ready;
    /* 3D scenes need three.js (an ES module, loaded last); map scenes need the world outlines */
    const types = new Set(E.beats.map(b => b.card && b.card.type));
    E.world = null; E.worldErr = '';
    if ((tl.world && tl.world.name) || [...types].some(x => SCENES_3D.includes(x))) for (let i = 0; i < 100 && !window.THREE; i++) await new Promise(res => setTimeout(res, 50));
    /* World Engine (v4): the whole video is one 3D world; any failure here leaves the 2D engine in charge */
    if (tl.world && tl.world.name) {
      try {
        if (!window.THREE) throw new Error('three.js not loaded');
        E.world = new W3.World(E, tl).build();
        E.errors.push(...E.world.errors.slice(0, 10));
        worldCuts(tl);
      } catch (e) {
        E.world = null; E.worldErr = String(e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e).slice(0, 400);
        E.errors.push(`world: ${E.worldErr}`);
      }
    }
    if (!E.world && [...types].some(x => ['map', 'route', 'globe3d'].includes(x)) && !window.WORLD) {
      try { window.WORLD = await (await fetch('data/world.json')).json(); } catch (e) { E.errors.push(`world data: ${e}`); }
    }
    if (!E.world) measure();
    planCuts(tl.captions.tokens || []);
    planJolts(tl.captions.tokens || []);
    planHoldFix();
    if (E.world) {
      try { E.world.direct(); }
      catch (e) { E.errors.push(`world director: ${e}`); E.world = null; E.worldErr = `director: ${e}`; return init({ ...tl, world: null }); }
    }
    return { ok: true, world: E.world ? E.world.summary() : null, worldError: E.worldErr, fps: E.fps, interrupts: E.interrupts, jolts: E.jolts, series: (tl.series || {}).name || '', beats: E.beats.length, bg: E.bg.style, webgl: !!E.bg.gl, glTransitions: !!E.glt, three: !!window.THREE, looks: E.looks ? E.looks.cfg.name || 'clean' : 'off', transitions: E.beats.map(b => b.transition || ''), cuts: E.beats.map(b => (b.cuts || []).map(c => +(b.span[0] + c.t).toFixed(2))), fit: E.beats.map(b => +b.fit.toFixed(3)), zoom: E.beats.map(b => +b.zoom.toFixed(3)), errors: E.errors };
  }

  /* World mode: every cut is a camera flight to the next set piece (or, now and then, a shader cut);
     a hard flight (barrel roll, dive, zip) where a pattern interrupt is due */
  function worldCuts(tl) {
    const wc = tl.world || {}, r = rng((tl.seed || 1) + 23);
    const flies = (wc.flies || W3.FLIES).filter(x => W3.FLIES.includes(x));
    const pool = flies.length ? flies : W3.FLIES;
    const glPool = E.glt ? (wc.gl || ['luma', 'morph', 'rgbsplit', 'zoomblur', 'ink']).filter(x => GL_TRANSITIONS.includes(x)) : [];
    const glShare = wc.cuts === 'flights' ? 0 : wc.cuts === 'shader' ? 0.45 : 0.22;
    let last = '';
    E.beats.forEach((b, i) => {
      b.fit = 1; b.zoom = 1.06; b.box = [W / 2 - 330, MID - 330, W / 2 + 330, MID + 330];
      if (i === 0) return;
      const gl = glPool.length && i > 1 && r() < glShare;
      let tr = gl ? pick(r, glPool) : pick(r, pool);
      if (tr === last) tr = gl ? glPool[(glPool.indexOf(tr) + 1) % glPool.length] : pool[(pool.indexOf(tr) + 1) % pool.length];
      b.transition = tl.transition || tr; b.dir = r() > 0.5 ? 1 : -1; last = tr;
    });
    E.interrupts = [0];
    E.beats.forEach((b, i) => {
      if (i === 0) return;
      const t0 = b.span[0], scene = INTERRUPT_SCENES.includes(b.card && b.card.type), lastI = E.interrupts[E.interrupts.length - 1];
      const hard = () => W3.HARD_FLIES.includes(b.transition) || HARD_CUTS.includes(b.transition);
      const due = t0 - lastI >= 6 || (b.span[1] - lastI > 8 && t0 - lastI >= 2.5);
      if (!scene && !hard() && due && !tl.transition) b.transition = pick(r, W3.HARD_FLIES.filter(x => x !== E.beats[i - 1].transition));
      if (scene || hard()) E.interrupts.push(Math.round(t0 * 100) / 100);
    });
  }

  const beatAt = t => { let k = 0; for (let i = 0; i < E.beats.length; i++) if (t >= E.beats[i].span[0]) k = i; return k; };
  function transitionAt(t) {
    for (let k = 1; k < E.beats.length; k++) {
      const tb = E.beats[k].span[0];
      if (t >= tb - TR_IN && t < tb + TR_OUT) return { k, q: (t - (tb - TR_IN)) / (TR_IN + TR_OUT), type: E.beats[k].transition, dir: E.beats[k].dir };
    }
    return null;
  }

  /* A long beat never sits still: every ~2.6 s the camera re-frames (a quick punch-in, landing on a
     spoken word - an emphasised one when close), the way an editor cuts a talking head. It eases back
     to the wide frame just before the scene changes, so transitions stay smooth. */
  const FRAMINGS = [{ a: 1, x: 10, y: -6 }, { a: 0.45, x: -9, y: 4 }, { a: 0.8, x: 0, y: -2 }];
  const CUT_EASE = 0.18, SETTLE = 0.45;
  function planCuts(tokens) {
    /* one re-frame every ~2 s (every ~1.5 s in dense mode, used when a render was caught holding still);
       any beat of 2.4 s or more gets at least one, so short beats never sit still for long */
    const dense = !!(E.tl && E.tl.dense);
    const every = dense ? 1.5 : 2.0, gapMin = dense ? 1.1 : 1.4, first = dense ? 1.0 : 1.2;
    E.beats.forEach((b, k) => {
      const d = b.span[1] - b.span[0], lo = first, hi = d - TR_IN - SETTLE - 0.5;
      const n = hi < lo ? 0 : Math.max(1, Math.round((d - 1.8) / every));
      const words = tokens.filter(w => w.beat === k || (w.start >= b.span[0] && w.start < b.span[1]));
      const near = (tc, lim, pred) => words.filter(w => pred(w) && Math.abs(w.start - tc) <= lim)
        .sort((p, q) => Math.abs(p.start - tc) - Math.abs(q.start - tc))[0];
      b.cuts = [];
      for (let i = 1; i <= n; i++) {
        const tc = b.span[0] + (d * i) / (n + 1);
        const w = near(tc, 0.6, w => w.emphasis) || near(tc, 0.45, () => true);
        let lt = (w ? w.start : tc) - b.span[0];
        if (lt < lo || lt > hi) lt = Math.min(hi, Math.max(lo, tc - b.span[0]));   /* the word was outside: keep the even spot */
        if (b.cuts.length && lt - b.cuts[b.cuts.length - 1].t < gapMin) continue;
        if (E.tl.grid) {                        /* Phase 3: move the re-frame onto the music's beat when close */
          const g = snapGrid(b.span[0] + lt, 0.12) - b.span[0];
          if (g >= lo && g <= hi && !(b.cuts.length && g - b.cuts[b.cuts.length - 1].t < gapMin)) lt = g;
        }
        const F = FRAMINGS[(k + b.cuts.length) % FRAMINGS.length];
        /* every re-frame is a clear change (about 6% or more): a full punch-in when the scene has room,
           else a pull-back; within a beat they alternate in and out */
        const room = (b.zoom || 1.05) - 1, prev = b.cuts.length ? b.cuts[b.cuts.length - 1].f.s : 1;
        const goIn = room >= 0.045 && prev <= 1.0;
        /* a pull-back is followed by the wide frame again (never the same scale twice); dense mode moves more */
        const sc = goIn ? 1 + room : prev > 1 ? 0.97 : prev < 1 ? 1.0 : (dense ? 0.9 : 0.94);
        const m = (goIn ? 1 : 2) * (dense ? 1.6 : 1);
        b.cuts.push({ t: lt, f: { s: sc, x: F.x * m, y: F.y * m } });
      }
    });
  }
  /* A stretch still longer than 8 s (one long scene, or a fixed transition style) gets a jolt where
     it is due: a white flash and a hard punch-in, on one of the scene's re-frames (or a spoken word),
     with an impact sound. Jolts count as pattern interrupts. */
  const JOLT_MAX = 8, JOLT_EVERY = 6.2;
  /* QA found a stretch that looked still (tl.holds, from an earlier render): jolts every ~1.1 s inside it */
  function planHoldFix() {
    const starts = E.beats.map(b => b.span[0]);
    for (const [a, z] of (E.tl.holds || [])) {
      for (let t = a + 1.0; t < z - 0.2; t += 1.1) {
        const tj = snapGrid(t, 0.12);
        if (tj > E.tl.duration - 0.8 || starts.some(s0 => Math.abs(s0 - tj) < 0.35) || E.jolts.some(j => Math.abs(j - tj) < 0.6)) continue;
        E.jolts.push(Math.round(tj * 1000) / 1000);
      }
    }
    E.jolts.sort((p, q) => p - q);
    E.interrupts = [...new Set([...E.interrupts, ...E.jolts])].sort((p, q) => p - q);
  }
  /* the nearest point of the music's eighth-note grid within `tol` s (Phase 3), else t itself */
  function snapGrid(t, tol) {
    const G = E.tl && E.tl.grid;
    if (!G) return t;
    const e = G.eighth, p = Math.round((t - G.phase) / e) * e + G.phase;
    return Math.abs(p - t) <= tol ? p : t;
  }
  function planJolts(tokens) {
    E.jolts = [];
    const dur = E.tl.duration, beatStarts = E.beats.map(b => b.span[0]);
    const reframes = [];
    E.beats.forEach(b => (b.cuts || []).forEach(c => reframes.push(b.span[0] + c.t)));
    const marks = [...E.interrupts, dur];
    for (let m = 0; m + 1 < marks.length; m++) {
      const a = marks[m], z = marks[m + 1], L = z - a;
      if (L <= JOLT_MAX) continue;
      const n = Math.ceil(L / JOLT_EVERY) - 1;
      for (let j = 1; j <= n; j++) {
        const want = a + (L * j) / (n + 1);
        const ok = x => x > a + 2 && x < z - 2 && beatStarts.every(s => Math.abs(x - s) > 0.5) && x < dur - 0.8;
        const near = (list, lim) => list.filter(x => ok(x) && Math.abs(x - want) <= lim).sort((p, q) => Math.abs(p - want) - Math.abs(q - want))[0];
        const scan = () => { for (let e = 0.1; e <= 2.05; e += 0.1) for (const x of [want - e, want + e]) if (ok(x)) return x; return null; };
        let tj = near(reframes, 1.2) ?? near(tokens.map(w => w.start), 0.7) ?? (ok(want) ? want : scan());
        if (tj != null && ok(snapGrid(tj, 0.12))) tj = snapGrid(tj, 0.12);
        if (tj != null) E.jolts.push(Math.round(tj * 1000) / 1000);
      }
    }
    E.interrupts = [...E.interrupts, ...E.jolts].sort((p, q) => p - q);
  }

  /* Measure each scene's solid content (text, icons, shapes) near the end of its beat. A scene that
     spills out of the frame - say a long label from the script - is shrunk to fit, and the camera gets
     a per-beat limit on how far it may punch in without cropping anything. */
  const KEEP = 455;                                   /* content stays within 455 px of the centre line */
  function measure() {
    MEASURING = true;
    try { measureBeats(); } finally { MEASURING = false; }
  }
  function measureBeats() {
    const g = E.S.g;
    E.beats.forEach(b => {
      const d = Math.max(0.6, b.span[1] - b.span[0]);
      if (FULL_BLEED.includes(b.card && b.card.type)) { b.fit = 1; b.zoom = 1.04; b.box = [W / 2 - 300, MID - 300, W / 2 + 300, MID + 300]; return; }
      let D = Infinity, up = Infinity, down = Infinity, box = null;
      /* two looks near the end (the finished layout); the smaller of the two ignores a passing effect */
      for (const f of [0.88, 0.97]) {
        g.reset();
        try { (SCENES[b.card && b.card.type] || SCENES.title)(new SceneCtx(E, b, d * f, g), b.card || {}); }
        catch (e) { continue; }
        const px = g.getImageData(0, 0, W, H).data;
        let x0 = W, x1 = -1, y0 = H, y1 = -1;
        for (let y = 0; y < H; y += 3) {
          const row = y * W * 4;
          for (let x = 0; x < W; x += 3) if (px[row + x * 4 + 3] > 60) {
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
        if (x1 < 0) continue;
        D = Math.min(D, Math.max(W / 2 - x0, x1 + 3 - W / 2, 1));
        up = Math.min(up, Math.max(1, MID - y0)); down = Math.min(down, Math.max(1, y1 + 3 - MID));
        box = [x0, y0, x1, y1];
      }
      g.reset();
      if (!box) { b.fit = 1; b.zoom = 1.08; return; }
      b.fit = clamp(Math.min(KEEP / D, (MID - 140) / up, (1300 - MID) / down), 0.72, 1);
      const m = 1.064 * b.fit;                        /* slow push-in x emphasis punch */
      b.zoom = clamp(Math.min((W / 2 - 30) / (D * m), (MID - 110) / (up * m), (1330 - MID) / (down * m)), 1, 1.1);
      b.box = box;
    });
  }

  function framing(b, lt) {
    const id = { s: 1, x: 0, y: 0 }, cuts = b.cuts || [];
    let j = -1;
    for (let i = 0; i < cuts.length; i++) if (lt >= cuts[i].t) j = i;
    if (j < 0) return id;
    const from = j > 0 ? cuts[j - 1].f : id, to = cuts[j].f, q = Ease.outCubic(clamp((lt - cuts[j].t) / CUT_EASE));
    let f = { s: lerp(from.s, to.s, q), x: lerp(from.x, to.x, q), y: lerp(from.y, to.y, q) };
    const end = b.span[1] - b.span[0] - TR_IN, qs = Ease.inOutSine(clamp((lt - (end - SETTLE)) / SETTLE));
    if (qs > 0) f = { s: lerp(f.s, 1, qs), x: lerp(f.x, 0, qs), y: lerp(f.y, 0, qs) };
    return f;
  }

  function camera(t) {
    const k = beatAt(t), b = E.beats[k], lt = t - b.span[0], d = Math.max(0.5, b.span[1] - b.span[0]);
    const f = framing(b, lt);
    let s = (1 + Ease.inOutSine(clamp(lt / d)) * 0.035) * f.s;
    let x = Math.sin(t * 0.37 + k) * 10 + f.x, y = Math.cos(t * 0.29 + k * 1.3) * 8 + f.y + (H / 2 - MID) * (f.s - 1);
    const rot = Math.sin(t * 0.21 + k * 2) * 0.004;
    for (const p of E.punches) {
      const dt = t - p;
      if (dt > -0.02 && dt < 0.7) { s += 0.028 * bump(dt, 0.07); x += Math.sin(dt * 80) * 7 * Math.exp(-dt * 14); }
    }
    for (const j of E.jolts || []) {
      const dt = t - j;
      if (dt > -0.02 && dt < 0.8) { s += 0.07 * bump(dt, 0.06); y += Math.sin(dt * 70) * 9 * Math.exp(-dt * 12); }
    }
    if (t < 0.7) s += 0.08 * (1 - Ease.outCubic(t / 0.7));      /* punch-in on the hook */
    return { s, x, y, rot };
  }

  async function image(url) {
    if (E.imgs.has(url)) return E.imgs.get(url);
    const im = new Image(); im.src = url;
    try { await im.decode(); } catch (e) { E.errors.push(`image ${url}`); return null; }
    if (E.imgs.size > 120) E.imgs.delete(E.imgs.keys().next().value);
    E.imgs.set(url, im);
    return im;
  }

  async function drawScene(L, k, t) {
    const g = L.g, b = E.beats[k];
    g.reset();
    const lt = Math.max(0, t - b.span[0]);
    if (b.broll && b.broll.count) {
      const idx = Math.floor(lt * (b.broll.fps || 30)) % b.broll.count;
      const im = await image(`${b.broll.base}/${String(idx + 1).padStart(4, '0')}.jpg`);
      if (im) {
        g.drawImage(im, 0, 0, W, H);
        g.fillStyle = rgba(E.th.bg1, 0.58); g.fillRect(0, 0, W, H);
        const gr = g.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, rgba(E.th.bg1, 0.55)); gr.addColorStop(0.35, rgba(E.th.bg1, 0.05)); gr.addColorStop(0.65, rgba(E.th.bg1, 0.1)); gr.addColorStop(1, rgba(E.th.bg1, 0.85));
        g.fillStyle = gr; g.fillRect(0, 0, W, H);
      }
    }
    const fn = SCENES[b.card && b.card.type] || SCENES.title;
    if (b.fit && b.fit < 0.999) { g.translate(W / 2, MID); g.scale(b.fit, b.fit); g.translate(-W / 2, -MID); }
    try {
      fn(new SceneCtx(E, b, lt, g), b.card || {});
    } catch (e) {
      g.reset();
      if (E.errors.length < 50) E.errors.push(`scene ${b.card && b.card.type} beat ${k}: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`);
      g.save(); SCENES.title(new SceneCtx(E, b, lt, g), { headline: String((b.card && (b.card.headline || b.card.label || b.card.title || b.card.value)) || '') }); g.restore();
    }
  }

  function blit(g, c, cam, o = {}) {
    g.save(); g.imageSmoothingQuality = 'medium';
    g.globalAlpha = o.alpha ?? 1;
    g.translate(W / 2 + cam.x + (o.dx || 0), H / 2 + cam.y + (o.dy || 0));
    g.rotate(cam.rot + (o.rot || 0));
    const s = cam.s * (o.s || 1); g.scale(s, s);
    g.drawImage(c, -W / 2, -H / 2);
    g.restore();
  }
  /* a fast-moving layer gets a short motion trail */
  function blitMoving(g, c, cam, dx, dy, vx, vy, alpha = 1) {
    const sp = Math.hypot(vx, vy);
    if (sp < 300) { blit(g, c, cam, { dx, dy, alpha }); return; }
    /* a short smear behind the layer: about one frame of travel, spread over 6 faint copies */
    const n = 6, span = Math.min(1 / E.fps, 140 / sp);
    for (let i = n; i >= 1; i--) blit(g, c, cam, { dx: dx - vx * span * (i / n), dy: dy - vy * span * (i / n), alpha: alpha * 0.10 });
    blit(g, c, cam, { dx, dy, alpha: alpha * 0.85 });
  }

  function composite(g, A, B, tr, cam, t) {
    const q = tr.q, d = tr.dir;
    switch (tr.type) {
      case 'slide': case 'push': {
        const horiz = tr.type === 'slide', span = horiz ? W : H;
        const qa = Ease.inExpo(clamp(q / 0.55)), qb = Ease.outExpo(clamp((q - 0.3) / 0.7));
        const win = TR_IN + TR_OUT;      /* px per second, from the easing slopes */
        const va = q < 0.55 ? span * (Ease.inExpo(clamp((q + 0.02) / 0.55)) - qa) / (0.02 * win) : 0;
        const vb = q > 0.3 ? span * (Ease.outExpo(clamp((q + 0.02 - 0.3) / 0.7)) - qb) / (0.02 * win) : 0;
        if (q < 0.55) blitMoving(g, A, cam, horiz ? -d * span * qa : 0, horiz ? 0 : -d * span * qa, horiz ? -d * va : 0, horiz ? 0 : -d * va);
        if (q > 0.3) blitMoving(g, B, cam, horiz ? d * span * (1 - qb) : 0, horiz ? 0 : d * span * (1 - qb), horiz ? -d * vb : 0, horiz ? 0 : -d * vb);
        break;
      }
      case 'zoom': {
        const qa = Ease.inExpo(clamp(q / 0.5)), qb = Ease.outExpo(clamp((q - 0.35) / 0.65));
        if (q < 0.5) blit(g, A, cam, { s: 1 + qa * 0.6, alpha: 1 - qa });
        if (q > 0.35) blit(g, B, cam, { s: lerp(0.78, 1, qb), alpha: clamp(qb * 1.3) });
        break;
      }
      case 'spin': {
        const qa = Ease.inCubic(clamp(q / 0.5)), qb = Ease.outBack(clamp((q - 0.35) / 0.65));
        if (q < 0.5) blit(g, A, cam, { s: 1 + qa * 0.3, rot: d * qa * 0.25, alpha: 1 - qa });
        if (q > 0.35) blit(g, B, cam, { s: lerp(0.85, 1, qb), rot: -d * (1 - qb) * 0.2, alpha: clamp(qb * 1.5) });
        break;
      }
      case 'iris': {
        blit(g, A, cam);
        const qr = Ease.inOutCubic(clamp((q - 0.1) / 0.8)), R = qr * H * 0.75;
        if (R > 1) {
          g.save(); g.beginPath(); g.arc(W / 2, MID, R, 0, TAU); g.clip();
          g.drawImage(E.BG.c, 0, 0); blit(g, B, cam); g.restore();
          g.save(); g.lineWidth = 14; g.strokeStyle = E.th.accent; g.globalAlpha = 1 - qr;
          g.beginPath(); g.arc(W / 2, MID, R, 0, TAU); g.stroke(); g.restore();
        }
        break;
      }
      case 'wipe': {
        const p = lerp(-0.35, 1.35, Ease.inOutCubic(q)) * (W + H * 0.4);
        const band = 200, sl = H * 0.36;
        const poly = (x) => { g.beginPath(); g.moveTo(x - sl, H); g.lineTo(x, 0); g.lineTo(-W, 0); g.lineTo(-W, H); g.closePath(); };
        blit(g, A, cam);
        g.save(); poly(d > 0 ? p : W - p); g.clip();
        g.drawImage(E.BG.c, 0, 0); blit(g, B, cam); g.restore();
        g.save(); g.beginPath();
        const x0 = d > 0 ? p : W - p;
        g.moveTo(x0 - sl, H); g.lineTo(x0, 0); g.lineTo(x0 + band, 0); g.lineTo(x0 + band - sl, H); g.closePath();
        g.fillStyle = E.th.accent; g.fill(); g.restore();
        break;
      }
      case 'blinds': {
        blit(g, A, cam);
        const n = 8, bw = W / n;
        g.save(); g.beginPath();
        for (let i = 0; i < n; i++) { const qi = Ease.inOutCubic(clamp((q - i * 0.05) / 0.55)); g.rect(i * bw, 0, bw * qi + 1, H); }
        g.clip(); g.drawImage(E.BG.c, 0, 0); blit(g, B, cam); g.restore();
        break;
      }
      case 'glitch': {
        const src = q < 0.45 ? A : B, f = Math.floor(t * 30), r = rng(f * 31 + 7);
        blit(g, src, cam);
        const amt = Math.sin(Math.PI * q);
        for (let i = 0; i < 6; i++) {
          const y = r() * H, h = 16 + r() * 90, dx = (r() - 0.5) * 160 * amt;
          g.save(); g.beginPath(); g.rect(0, y, W, h); g.clip();
          g.drawImage(E.BG.c, 0, 0); blit(g, src, cam, { dx });
          g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.12 * amt; g.fillStyle = i % 2 ? E.th.accent : E.th.accent2;
          g.fillRect(0, y, W, h); g.restore();
        }
        break;
      }
      case 'focus': {      /* rack focus: A drifts out of focus, B comes into it */
        const qa = clamp(q / 0.5), qb = clamp((q - 0.5) / 0.5);
        const src = q < 0.5 ? A : B, amt = q < 0.5 ? Ease.inCubic(qa) : 1 - Ease.outCubic(qb);
        const soft = softCopy(E, src, amt);
        blit(g, src, cam, { alpha: 1 - amt * 0.85, s: q < 0.5 ? 1 + 0.03 * qa : 1.03 - 0.03 * qb });
        g.save(); g.globalAlpha = amt; g.imageSmoothingQuality = 'low';
        g.translate(W / 2 + cam.x, H / 2 + cam.y); g.rotate(cam.rot); g.scale(cam.s * (q < 0.5 ? 1 + 0.03 * qa : 1.03 - 0.03 * qb), cam.s * (q < 0.5 ? 1 + 0.03 * qa : 1.03 - 0.03 * qb));
        g.drawImage(soft, -W / 2, -H / 2, W, H); g.restore();
        break;
      }
      default: {           /* flash */
        const qb = Ease.outCubic(clamp((q - 0.4) / 0.6));
        if (q < 0.4) blit(g, A, cam, { s: 1 + Ease.inCubic(q / 0.4) * 0.08 }); else blit(g, B, cam, { s: lerp(1.08, 1, qb) });
      }
    }
  }

  function overlays(g, t, tr) {
    const f = Math.floor(t * 30);           /* grain and glitch keep a 30 Hz rhythm at any frame rate */
    if (tr && !tr.gl) {                     /* light sweep and flash around each 2D cut */
      const a = Math.sin(Math.PI * tr.q);
      g.save(); g.globalCompositeOperation = 'lighter';
      glow(g, lerp(-200, W + 200, tr.q), MID - 200, 700, E.th.accent2, 0.11 * a);
      if (tr.type === 'flash' || tr.type === 'zoom') { g.globalAlpha = 0.45 * bump(tr.q - 0.36, 0.05); g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); }
      g.restore();
    }
    for (const j of E.jolts || []) {          /* a jolt: two frames of white, fading fast */
      const dt = t - j;
      if (dt >= 0 && dt < 0.15) { g.save(); g.globalAlpha = 0.4 * (1 - dt / 0.15); g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); g.restore(); }
    }
    if (E.looks) {
      try { E.looks.glow(g, E.main.c, t, tr); E.looks.gradePass(g); }
      catch (e) { if (E.errors.length < 50) E.errors.push(`looks: ${e}`); E.looks = null; }
    }
    g.save(); g.globalAlpha = 1; g.drawImage(E.vign, 0, 0); g.restore();
    /* film grain: subtle, and it only changes every third frame (noise is costly to encode); the 3D worlds
       go without it (clean CG, and a quicker render) */
    if (!E.world) {
      const fg = Math.floor(f / 3);
      g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.045;
      const gr = E.grain[fg % 3], ox = (fg * 97) % 360, oy = (fg * 61) % 640;
      for (let y = -oy; y < H; y += 640) for (let x = -ox; x < W; x += 360) g.drawImage(gr, x, y);
      g.restore();
    }
    if (E.tl.progress) {
      g.save(); g.fillStyle = rgba(E.th.text, 0.18); g.fillRect(0, 0, W, 8);
      g.fillStyle = E.th.accent; g.fillRect(0, 0, W * clamp(t / E.tl.duration), 8); g.restore();
    }
  }

  function drawCaptions(g, t) {
    const C = E.cap, ch = E.chunks.find(c => t >= c.start && t < c.end);
    if (!ch) return;
    const th = E.th, size = C.size;
    const words = ch.words.map(w => (C.upper ? String(w.display).toUpperCase() : String(w.display)));
    const sp = textW(g, ' ', C.fam, size) + size * 0.28;    /* room for strokes, boxes and pops */
    const ws = words.map(w => textW(g, w, C.fam, size));
    /* one line if it fits, else two balanced lines; shrink if still too wide */
    let lines = [words.map((_, i) => i)];
    const lineW = idx => idx.reduce((s, i) => s + ws[i], 0) + sp * (idx.length - 1);
    if (lineW(lines[0]) > CAP_W && words.length > 1) {
      let best = 1, bestD = 1e9;
      for (let k = 1; k < words.length; k++) { const d = Math.abs(lineW(lines[0].slice(0, k)) - lineW(lines[0].slice(k))); if (d < bestD) { bestD = d; best = k; } }
      lines = [lines[0].slice(0, best), lines[0].slice(best)];
    }
    const sc = Math.min(1, ...lines.map(l => CAP_W / Math.max(1, lineW(l))));
    const lh = size * 1.18 * sc;
    const q0 = Ease.outCubic(clamp((t - ch.start) / 0.18));
    lines.forEach((idx, li) => {
      let x = W / 2 - (lineW(idx) * sc) / 2;
      const y = C.y + (li - (lines.length - 1) / 2) * lh + (1 - q0) * 18;
      idx.forEach(i => {
        const w = ch.words[i], s = words[i], ww = ws[i] * sc;
        const qa = clamp((t - w.start + 0.05) / 0.16);
        const pop = Ease.outBack(qa);
        const active = t >= w.start - 0.02 && t < w.end + 0.06;
        const fs = size * sc;
        if (qa > 0) {
          g.save(); g.translate(x + ww / 2, y);
          const scl = lerp(0.55, 1, pop) * (active && C.mode === 'pop' ? 1.12 : 1);
          g.scale(scl, scl); g.globalAlpha = clamp(qa * 1.6);
          let col = th.text;
          if (w.emphasis) col = th.accent;
          if (active && C.mode === 'box') {
            rr(g, -ww / 2 - 16, -fs * 0.62, ww + 32, fs * 1.24, 18); g.fillStyle = th.accent; g.fill();
            col = th.ink;
          } else if (active && (C.mode === 'color' || C.mode === 'pop')) col = w.emphasis ? th.text : th.accent;
          setFont(g, C.fam, fs); g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '0px';
          if (!(active && C.mode === 'box')) { g.lineJoin = 'round'; g.lineWidth = fs * 0.2; g.strokeStyle = 'rgba(0,0,0,0.88)'; g.strokeText(s, 0, fs * 0.04); }
          g.fillStyle = col; g.fillText(s, 0, fs * 0.04);
          g.restore();
        }
        x += ww + sp * sc;
      });
    });
  }

  /* World mode: the engine's punches and jolts squeeze the lens (the 2D camera is not used) */
  function worldCam(t) {
    let s = 1;
    for (const p of E.punches) { const dt = t - p; if (dt > -0.02 && dt < 0.7) s += 0.022 * bump(dt, 0.07); }
    for (const j of E.jolts || []) { const dt = t - j; if (dt > -0.02 && dt < 0.8) s += 0.07 * bump(dt, 0.06); }
    if (t < 0.7) s += 0.07 * (1 - Ease.outCubic(t / 0.7));      /* punch-in on the hook */
    return { s };
  }
  function worldFrame(i) {
    const t = i / E.fps, g = E.main.g, S = E.stats, now = () => performance.now();
    let t0 = now();
    g.reset();
    const tr = transitionAt(t), wcam = worldCam(t);
    if (tr && E.glt && GL_TRANSITIONS.includes(tr.type)) tr.gl = true;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    if (tr && tr.gl) {
      const a = E.world.render(t, wcam, tr.k - 1);
      E.WA.g.drawImage(a, 0, 0);
      const b = E.world.render(t, wcam, tr.k);
      try {
        const out = E.glt.draw(tr.type, E.WA.c, b, tr.q, { dir: tr.dir, seed: (E.beats[tr.k].seed % 997) / 37, acc: E.world.P.a1, bg: E.world.P.sky[0], cx: 0.5, cy: 0.39 });
        g.drawImage(out, 0, 0, W, H);
      } catch (e) {
        if (E.errors.length < 50) E.errors.push(`gl transition ${tr.type}: ${e}`);
        E.glt = null; g.drawImage(tr.q < 0.5 ? E.WA.c : b, 0, 0, W, H);
      }
    } else {
      const c = E.world.render(t, wcam);
      g.drawImage(c, 0, 0, W, H);
      const sp = E.world.speed || 0;
      if (sp > 0.05) {                       /* flying: a short radial smear from the content's centre */
        g.save(); g.globalAlpha = 0.16 * sp;
        for (const k of [1.03, 1.065, 1.1]) g.drawImage(c, W * (1 - k) / 2, H * 0.39 * (1 - k), W * k, H * k);
        g.restore();
      }
    }
    S.scene += now() - t0; t0 = now();
    overlays(g, t, tr && !tr.gl ? { ...tr, type: 'fly' } : tr);
    drawBadge(g, t);
    S.over += now() - t0; t0 = now();
    drawCaptions(g, t);
    S.cap += now() - t0; t0 = now();
    const url = E.main.c.toDataURL('image/jpeg', 0.93);
    S.enc += now() - t0; S.n++;
    return url;
  }

  async function frame(i) {
    if (E.world) return worldFrame(i);
    const t = i / E.fps, g = E.main.g, S = E.stats, now = () => performance.now();
    let t0 = now();
    g.reset();
    const tr = transitionAt(t), cam = camera(t);
    if (tr && E.glt && GL_TRANSITIONS.includes(tr.type)) tr.gl = true;
    const pulse = tr ? Math.sin(Math.PI * tr.q) : 0;
    /* the shader background moves slowly: draw it at 15 fps (30 around a cut) and keep a CPU copy */
    /* drawn at the start of its time slot, so every page draws the same background for a frame */
    const hz = pulse > 0.01 ? 30 : E.bg.hz || 15, bk = Math.floor(t * hz + 1e-6);
    if (E.bgK !== bk || E.bgP !== (pulse > 0.01)) {
      const tb = bk / hz, trb = transitionAt(tb);
      const glc = E.bg.draw(tb, trb ? Math.sin(Math.PI * trb.q) : 0);
      E.bgCPU.g.drawImage(glc, 0, 0, 540, 960);
      E.bgK = bk; E.bgP = pulse > 0.01;
    }
    const bgc = E.bgCPU.c;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'medium';
    const bs = 1.03 + (cam.s - 1) * 0.35, bgg = E.BG.g;
    bgg.reset(); bgg.imageSmoothingQuality = 'low';
    bgg.translate(W / 2 + cam.x * 0.3, H / 2 + cam.y * 0.3); bgg.scale(bs, bs); bgg.drawImage(bgc, -W / 2, -H / 2, W, H);
    g.drawImage(E.BG.c, 0, 0);
    S.bg += now() - t0; t0 = now();
    if (tr && tr.gl) {
      await drawScene(E.A, tr.k - 1, t);
      await drawScene(E.B, tr.k, t);
      try { glComposite(g, tr, cam, t); }
      catch (e) { if (E.errors.length < 50) E.errors.push(`gl transition ${tr.type}: ${e}`); E.glt = null; composite(g, E.A.c, E.B.c, { ...tr, type: 'zoom' }, cam, t); }
    } else if (tr) {
      await drawScene(E.A, tr.k - 1, t);
      await drawScene(E.B, tr.k, t);
      composite(g, E.A.c, E.B.c, tr, cam, t);
    } else {
      await drawScene(E.A, beatAt(t), t);
      blit(g, E.A.c, cam);
    }
    S.scene += now() - t0; t0 = now();
    overlays(g, t, tr);
    drawBadge(g, t);
    S.over += now() - t0; t0 = now();
    drawCaptions(g, t);
    S.cap += now() - t0; t0 = now();
    const url = E.main.c.toDataURL('image/jpeg', 0.93);
    S.enc += now() - t0; S.n++;
    return url;
  }

  /* the series' intro motif: the same badge opens every video of a series (gone after ~3 s) */
  const BADGE_ICON = { stamp: 'warning', gear: 'gear', alarm: 'warning', phone: 'phone', ticker: 'ai' };
  function drawBadge(g, t) {
    const S = E.tl.series;
    if (!S || !S.name || t > 3.3) return;
    const th = E.th, motif = S.motif || 'gear', q = clamp(t / 0.4), out = clamp((t - 2.7) / 0.5);
    if (out >= 1) return;
    const name = String(S.name).toUpperCase(), col = motif === 'alarm' ? th.danger : motif === 'stamp' ? th.accent2c : th.accent;
    const fs = 38, tw = textW(g, name, th.head, fs, 0.06), w = tw + 130, h = 78;
    const sc = motif === 'stamp' ? lerp(1.9, 1, Ease.outBack(q)) : lerp(0.5, 1, Ease.outBack(q));
    AUDIT.layer = 'badge';
    g.save();
    g.globalAlpha = clamp(q * 2) * (1 - out);
    g.translate(W / 2, 205 - 70 * Ease.inCubic(out)); g.scale(sc, sc);
    if (motif === 'stamp') g.rotate(-0.05);
    rr(g, -w / 2, -h / 2, w, h, h / 2); g.fillStyle = rgba('#0A0C12', 0.88); g.fill();
    g.lineWidth = 5; g.strokeStyle = col; g.stroke();
    const ix = -w / 2 + 50;
    g.save(); g.translate(ix, 0);
    if (motif === 'gear') g.rotate(t * 2.6);
    const blink = motif === 'alarm' || motif === 'ticker' ? (Math.floor(t * 4) % 2 ? 0.35 : 1) : 1;
    g.globalAlpha *= blink;
    if (motif === 'ticker') { g.beginPath(); g.arc(0, 0, 13, 0, TAU); g.fillStyle = th.danger; g.fill(); }
    else icon(g, BADGE_ICON[motif] || 'sparkle', 0, 0, 46, col, { lw: 8 });
    g.restore();
    text(g, name, ix + 40 + tw / 2, 3, { fam: th.head, size: fs, color: th.text, track: 0.06 });
    if (motif === 'ticker') { g.fillStyle = col; g.fillRect(-w / 2 + 30, h / 2 - 9, (w - 60) * clamp(t / 2.4), 4); }
    g.restore();
    AUDIT.layer = null;
  }

  /* a shader transition: both scenes over their own copy of the background, then the GL pass */
  function glComposite(g, tr, cam, t) {
    const a = E.beats[tr.k - 1], b = E.beats[tr.k];
    for (const [F, L] of [[E.FA, E.A], [E.FB, E.B]]) {
      F.g.reset(); F.g.drawImage(E.BG.c, 0, 0); blit(F.g, L.c, cam);
    }
    const box = a.box || [W / 2 - 200, MID - 200, W / 2 + 200, MID + 200];
    const out = E.glt.draw(tr.type, E.FA.c, E.FB.c, tr.q, {
      dir: tr.dir, seed: (b.seed % 997) / 37, acc: E.th.accent, bg: E.th.bg1,
      cx: clamp((box[0] + box[2]) / 2 / W, 0.25, 0.75), cy: clamp((box[1] + box[3]) / 2 / H, 0.2, 0.7),
    });
    g.save(); g.imageSmoothingQuality = 'high'; g.drawImage(out, 0, 0, W, H); g.restore();
  }
  function setFps(f) { E.fps = Number(f) > 0 ? Number(f) : 30; return E.fps; }

  /* QA text audit: render the frames at `times` and report every readable text on them, where it lands
     after the camera, its size, opacity, and its contrast with the pixels behind it */
  async function audit(times) {
    const out = [];
    for (const t0 of times) {
      const i = Math.round(t0 * E.fps), t = i / E.fps;
      AUDIT.rec = []; AUDIT.on = true;
      try { await frame(i); } finally { AUDIT.on = false; }
      const cam = camera(t), k = beatAt(t);
      const ct = new DOMMatrix().translate(W / 2 + cam.x, H / 2 + cam.y).rotate(cam.rot * 180 / Math.PI).scale(cam.s).translate(-W / 2, -H / 2);
      const seen = new Map();
      for (const r of AUDIT.rec) {
        const onMain = r.canvas === E.main.c, onScene = !E.world && r.canvas === E.A.c;
        if (!onMain && !onScene) continue;
        const pts = onScene ? r.pts.map(([x, y]) => { const p = ct.transformPoint(new DOMPoint(x, y)); return [p.x, p.y]; }) : r.pts;
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const key = `${r.s}|${Math.round(box[0] / 6)}|${Math.round(box[1] / 6)}`, prev = seen.get(key);
        if (prev) {
          if (r.kind === 'stroke') prev.outlined = true;
          if (r.kind === 'fill' && !prev.color) prev.color = r.color;
          prev.alpha = Math.max(prev.alpha, r.alpha); prev.shadow = prev.shadow || r.shadow;
          continue;
        }
        seen.set(key, { s: r.s, box, size: r.size * (onScene ? cam.s : 1), color: r.kind === 'fill' ? r.color : null, alpha: r.alpha,
          layer: r.tag || (onMain ? 'caption' : 'scene'), outlined: r.kind === 'stroke', shadow: r.shadow, additive: r.op !== 'source-over' });
      }
      if (E.world) for (const it of E.world.auditItems(t)) seen.set(`w3|${it.s}|${Math.round(it.box[0] / 6)}|${Math.round(it.box[1] / 6)}`, it);
      const items = [...seen.values()].filter(it => it.alpha >= 0.6 && !it.additive && it.size >= 6);
      for (const it of items) {
        const Lt = it.color ? relLum(it.color) : null;
        it.contrast = Lt === null ? null : boxContrast(E.main.g, it.box, Lt);
        if (it.contrast !== null) it.contrast = Math.round(it.contrast * 100) / 100;
        it.box = it.box.map(v => Math.round(v)); it.size = Math.round(it.size * 10) / 10; it.alpha = Math.round(it.alpha * 100) / 100;
        delete it.additive; delete it.w3d;
      }
      out.push({ t: Math.round(t * 1000) / 1000, beat: k, type: (E.beats[k].card || {}).type || 'title', transition: !!transitionAt(t), items });
    }
    return out;
  }

  /* sound cues for the mixer: cuts, entrances, counters, typing, stamps */
  function events() {
    E.recording = true; E.recorded = [];
    E.beats.forEach((b, k) => {
      const g = E.S.g; g.reset();
      if (E.world) { try { E.world.pieces[k].update(new SceneCtx(E, b, b.span[1] - b.span[0] + 2, null)); } catch (e) { /* sounds are optional */ } }
      else {
        try { const fn = SCENES[b.card && b.card.type] || SCENES.title; fn(new SceneCtx(E, b, b.span[1] - b.span[0] + 2, g), b.card || {}); }
        catch (e) { g.reset(); }
      }
      if (k > 0) {
        const tt = b.transition;
        const kind = (tt === 'glitch' || tt === 'rgbsplit') ? 'glitch' : (tt === 'flash' || tt === 'dive') ? 'impact' : tt === 'focus' || tt === 'luma' || tt === 'morph' ? 'whoosh_s' : 'whoosh';
        E.recorded.push({ t: b.span[0] - 0.02, kind, len: 0 });
      }
    });
    E.recording = false;
    const out = [];
    const ev = E.recorded.filter(e => e.t < E.tl.duration - 0.2).sort((a, b) => a.t - b.t);
    for (const e of ev) {
      const dup = out.find(o => o.kind === e.kind && Math.abs(o.t - e.t) < 0.12);
      if (!dup) out.push({ t: Math.round(e.t * 1000) / 1000, kind: e.kind, len: e.len || 0 });
    }
    for (const p of E.punches) out.push({ t: p, kind: 'hit', len: 0 });
    for (const j of E.jolts || []) out.push({ t: j, kind: 'impact', len: 0 });
    /* Phase 3: every camera re-frame gets a soft thump; the series badge gets its own sting */
    E.beats.forEach(b => (b.cuts || []).forEach(c => {
      const t = b.span[0] + c.t;
      if (!(E.jolts || []).some(j => Math.abs(j - t) < 0.05)) out.push({ t: Math.round(t * 1000) / 1000, kind: 'reframe', len: 0 });
    }));
    if (E.tl.series && E.tl.series.motif) out.push({ t: 0.02, kind: 'badge_' + E.tl.series.motif, len: 0 });
    return out.sort((a, b) => a.t - b.t);
  }

  function captionRef(t) {
    const g = E.S.g;
    g.reset(); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    drawCaptions(g, t);
    return E.S.c.toDataURL('image/jpeg', 0.95);
  }

  const stats = () => { const S = E.stats, n = Math.max(1, S.n); return { frames: S.n, bg: S.bg / n, scene: S.scene / n, over: S.over / n, cap: S.cap / n, enc: S.enc / n }; };
  return { init, frame, events, captionRef, stats, setFps, audit, errors: () => E.errors, _E: E };
})();
window.MOTION = MOTION;
