'use strict';
/* Motion Engine v2 - the compositor. Per frame: shader background -> scene layer(s) with a camera and
   transitions -> grain/vignette/light -> kinetic captions. Exposed to Python as window.MOTION. */

const TRANSITIONS = ['slide', 'zoom', 'iris', 'wipe', 'glitch', 'flash', 'spin', 'push', 'blinds'];
const TR_IN = 0.20, TR_OUT = 0.30;           /* transition window around each cut */

const MOTION = (() => {
  const E = {
    tl: null, th: null, beats: [], chunks: [], cap: null, recording: false, recorded: [], errors: [],
    main: null, A: null, B: null, bg: null, grain: [], vign: null, imgs: new Map(), punches: [],
    stats: { n: 0, bg: 0, scene: 0, over: 0, cap: 0, enc: 0 },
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
    E.tl = tl; E.th = themeFrom(tl); E.errors = [];
    const capStyle = tl.captions.style || {};
    const files = new Set([tl.theme.font_head, tl.theme.font_body, capStyle.font, 'DejaVuSans-Bold.ttf', 'Poppins-Black.ttf',
      'Montserrat-Black.ttf', 'Poppins-SemiBold.ttf'].filter(Boolean));
    await Promise.all([...files].map(async f => {
      try { const ff = new FontFace(fam(f), `url("${tl.fontBase}/${f}")`); await ff.load(); document.fonts.add(ff); }
      catch (e) { E.errors.push(`font ${f}: ${e}`); }
    }));
    const r = rng(tl.seed || 1);
    E.beats = tl.beats.map((b, i) => ({ ...b, index: i, seed: hash(`${tl.slug}:${i}`), variant: hash(`${tl.slug}:v${i}`) % 3 }));
    /* a transition per cut, never the same twice in a row; the first cut (out of the hook) hits hard */
    let last = '';
    E.beats.forEach((b, i) => {
      if (i === 0) return;
      let tr = i === 1 ? pick(r, ['zoom', 'flash', 'glitch']) : pick(r, TRANSITIONS);
      if (tr === last) tr = TRANSITIONS[(TRANSITIONS.indexOf(tr) + 1 + Math.floor(r() * 3)) % TRANSITIONS.length];
      b.transition = tl.transition || tr; b.dir = r() > 0.5 ? 1 : -1; last = tr;
    });
    E.cap = {
      fam: fam(capStyle.font || 'Poppins-Black.ttf'), size: Number(capStyle.size || 80) * 1.02, y: Number(capStyle.y || 1390),
      upper: capStyle.upper !== false, mode: capStyle.mode || 'box', maxWords: Number(capStyle.max_words || 3),
    };
    E.chunks = buildChunks(tl.captions.tokens || [], E.cap.maxWords);
    E.punches = (tl.captions.tokens || []).filter(t => t.emphasis).map(t => t.start);
    E.bg = new Background(E.th, tl.bgStyle || pick(r, BG_STYLES), tl.seed || 1);
    E.main = layer(); E.A = layer(); E.B = layer(); E.S = layer(); E.BG = layer(); E.bgCPU = layer(540, 960);
    E.grain = [0, 1, 2].map(k => {
      const L = layer(360, 640), img = L.g.createImageData(360, 640), rr2 = rng((tl.seed || 1) + k * 101);
      for (let i = 0; i < img.data.length; i += 4) { const v = 110 + rr2() * 145; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
      L.g.putImageData(img, 0, 0); return L.c;
    });
    const V = layer(), vg = V.g.createRadialGradient(W / 2, H * 0.46, H * 0.28, W / 2, H * 0.5, H * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    V.g.fillStyle = vg; V.g.fillRect(0, 0, W, H); E.vign = V.c;
    await document.fonts.ready;
    measure();
    planCuts(tl.captions.tokens || []);
    return { ok: true, beats: E.beats.length, bg: E.bg.style, webgl: !!E.bg.gl, transitions: E.beats.map(b => b.transition || ''), cuts: E.beats.map(b => (b.cuts || []).map(c => +(b.span[0] + c.t).toFixed(2))), fit: E.beats.map(b => +b.fit.toFixed(3)), zoom: E.beats.map(b => +b.zoom.toFixed(3)), errors: E.errors };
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
  const CUT_EVERY = 2.6, CUT_EASE = 0.18, SETTLE = 0.45;
  function planCuts(tokens) {
    E.beats.forEach((b, k) => {
      const d = b.span[1] - b.span[0], n = Math.max(0, Math.round((d - 2.0) / CUT_EVERY));
      const words = tokens.filter(w => w.beat === k || (w.start >= b.span[0] && w.start < b.span[1]));
      const near = (tc, lim, pred) => words.filter(w => pred(w) && Math.abs(w.start - tc) <= lim)
        .sort((p, q) => Math.abs(p.start - tc) - Math.abs(q.start - tc))[0];
      b.cuts = [];
      for (let i = 1; i <= n; i++) {
        let tc = b.span[0] + (d * i) / (n + 1);
        const w = near(tc, 0.6, w => w.emphasis) || near(tc, 0.45, () => true);
        if (w) tc = w.start;
        const lt = tc - b.span[0];
        if (lt < 1.3 || lt > d - TR_IN - SETTLE - 0.5) continue;
        if (b.cuts.length && lt - b.cuts[b.cuts.length - 1].t < 1.4) continue;
        const F = FRAMINGS[(k + b.cuts.length) % FRAMINGS.length];
        b.cuts.push({ t: lt, f: { s: 1 + ((b.zoom || 1.05) - 1) * F.a, x: F.x, y: F.y } });
      }
    });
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
      const idx = Math.floor(lt * (b.broll.fps || FPS)) % b.broll.count;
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
    const n = 6, span = Math.min(1 / FPS, 140 / sp);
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
        const src = q < 0.45 ? A : B, f = Math.floor(t * FPS), r = rng(f * 31 + 7);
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
      default: {           /* flash */
        const qb = Ease.outCubic(clamp((q - 0.4) / 0.6));
        if (q < 0.4) blit(g, A, cam, { s: 1 + Ease.inCubic(q / 0.4) * 0.08 }); else blit(g, B, cam, { s: lerp(1.08, 1, qb) });
      }
    }
  }

  function overlays(g, t, tr) {
    const f = Math.floor(t * FPS);
    if (tr) {                               /* light sweep and flash around each cut */
      const a = Math.sin(Math.PI * tr.q);
      g.save(); g.globalCompositeOperation = 'lighter';
      glow(g, lerp(-200, W + 200, tr.q), MID - 200, 700, E.th.accent2, 0.11 * a);
      if (tr.type === 'flash' || tr.type === 'zoom') { g.globalAlpha = 0.45 * bump(tr.q - 0.36, 0.05); g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); }
      g.restore();
    }
    g.save(); g.globalAlpha = 1; g.drawImage(E.vign, 0, 0); g.restore();
    /* film grain: subtle, and it only changes every third frame (noise is costly to encode) */
    const fg = Math.floor(f / 3);
    g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.045;
    const gr = E.grain[fg % 3], ox = (fg * 97) % 360, oy = (fg * 61) % 640;
    for (let y = -oy; y < H; y += 640) for (let x = -ox; x < W; x += 360) g.drawImage(gr, x, y);
    g.restore();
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
    if (lineW(lines[0]) > 940 && words.length > 1) {
      let best = 1, bestD = 1e9;
      for (let k = 1; k < words.length; k++) { const d = Math.abs(lineW(lines[0].slice(0, k)) - lineW(lines[0].slice(k))); if (d < bestD) { bestD = d; best = k; } }
      lines = [lines[0].slice(0, best), lines[0].slice(best)];
    }
    const sc = Math.min(1, ...lines.map(l => 940 / Math.max(1, lineW(l))));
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

  async function frame(i) {
    const t = i / FPS, g = E.main.g, S = E.stats, now = () => performance.now();
    let t0 = now();
    g.reset();
    const tr = transitionAt(t), cam = camera(t);
    const pulse = tr ? Math.sin(Math.PI * tr.q) : 0;
    /* the shader background moves slowly: draw it at 15 fps and keep a CPU copy (one GPU read-back) */
    if (E.bgT === undefined || i - E.bgT >= 2 || i < E.bgT || pulse > 0.01) {
      const glc = E.bg.draw(t, pulse);
      E.bgCPU.g.drawImage(glc, 0, 0);
      E.bgT = i;
    }
    const bgc = E.bgCPU.c;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'medium';
    const bs = 1.03 + (cam.s - 1) * 0.35, bgg = E.BG.g;
    bgg.reset(); bgg.imageSmoothingQuality = 'low';
    bgg.translate(W / 2 + cam.x * 0.3, H / 2 + cam.y * 0.3); bgg.scale(bs, bs); bgg.drawImage(bgc, -W / 2, -H / 2, W, H);
    g.drawImage(E.BG.c, 0, 0);
    S.bg += now() - t0; t0 = now();
    if (tr) {
      await drawScene(E.A, tr.k - 1, t);
      await drawScene(E.B, tr.k, t);
      composite(g, E.A.c, E.B.c, tr, cam, t);
    } else {
      await drawScene(E.A, beatAt(t), t);
      blit(g, E.A.c, cam);
    }
    S.scene += now() - t0; t0 = now();
    overlays(g, t, tr);
    S.over += now() - t0; t0 = now();
    drawCaptions(g, t);
    S.cap += now() - t0; t0 = now();
    const url = E.main.c.toDataURL('image/jpeg', 0.93);
    S.enc += now() - t0; S.n++;
    return url;
  }

  /* sound cues for the mixer: cuts, entrances, counters, typing, stamps */
  function events() {
    E.recording = true; E.recorded = [];
    E.beats.forEach((b, k) => {
      const g = E.S.g; g.reset();
      try { const fn = SCENES[b.card && b.card.type] || SCENES.title; fn(new SceneCtx(E, b, b.span[1] - b.span[0] + 2, g), b.card || {}); }
      catch (e) { g.reset(); }
      if (k > 0) {
        const kind = b.transition === 'glitch' ? 'glitch' : b.transition === 'flash' ? 'impact' : 'whoosh';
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
    return out.sort((a, b) => a.t - b.t);
  }

  function captionRef(t) {
    const g = E.S.g;
    g.reset(); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    drawCaptions(g, t);
    return E.S.c.toDataURL('image/jpeg', 0.95);
  }

  const stats = () => { const S = E.stats, n = Math.max(1, S.n); return { frames: S.n, bg: S.bg / n, scene: S.scene / n, over: S.over / n, cap: S.cap / n, enc: S.enc / n }; };
  return { init, frame, events, captionRef, stats, errors: () => E.errors, _E: E };
})();
window.MOTION = MOTION;
