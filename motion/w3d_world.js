'use strict';
/* World Engine (v4): the World (one 3D world per video), its set pieces (one per beat, by card type) and
   the camera director. Every beat is a real 3D set piece standing in the world; the camera frames it,
   moves while it plays and flies to the next one at each cut. Cards without their own 3D piece play on
   the screen of a 3D device, so nothing is ever flat. */

W3.SETS = {};
W3.SPACING = 22;                              /* distance between set pieces along the path */
W3.AIM_Y = 4;                                 /* set pieces float with their centre this high */
W3.BAND = 8.4;                                /* a set piece fits in a square this many units across */

/* ---------------------------------------------------------------------------------------- helpers */
const W3H = {
  base(o) { o.userData.p0 = o.position.clone(); o.userData.s0 = o.scale.clone(); o.userData.r0 = o.rotation.clone(); return o; },
  reset(o) { const u = o.userData; if (u.p0) { o.position.copy(u.p0); o.scale.copy(u.s0); o.rotation.copy(u.r0); } o.visible = true; },
  /* entrance styles; q is eased progress 0..1 */
  pop(o, q) { W3H.reset(o); const s = Math.max(1e-4, q); o.scale.multiplyScalar(s); o.visible = q > 0.002; },
  fly(o, q, dz = -7, ry = 0.7) { W3H.reset(o); o.position.z += (1 - q) * dz; o.rotation.y += (1 - q) * ry; o.scale.multiplyScalar(0.35 + 0.65 * Math.min(1, q)); o.visible = q > 0.002; },
  rise(o, q, dy = -2.2) { W3H.reset(o); o.position.y += (1 - q) * dy; o.rotation.x += (1 - q) * 0.9; o.scale.multiplyScalar(Math.max(1e-4, Math.min(1, q * 1.4))); o.visible = q > 0.002; },
  drop(o, q, dy = 5) { W3H.reset(o); const b = q < 1 ? Math.abs(Math.cos(q * Math.PI * 1.5)) * (1 - q) : 0; o.position.y += dy * (1 - Math.min(1, q * 1.15)) ** 2 + b * 0.6; o.visible = q > 0.002; },
  spin(o, q) { W3H.reset(o); o.rotation.y += (1 - q) * Math.PI * 1.5; o.scale.multiplyScalar(Math.max(1e-4, q)); o.visible = q > 0.002; },
  /* lines of at most `n` characters, keeping words whole (an explicit "\n" wins) */
  lines(s, n = 13, max = 3) {
    s = String(s || '').trim();
    if (s.includes('\n')) return s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, max);
    const words = s.split(/\s+/), out = [];
    let cur = '';
    for (const w of words) { if (cur && (cur + ' ' + w).length > n) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
    if (cur) out.push(cur);
    if (out.length > max) { const keep = out.slice(0, max - 1); keep.push(out.slice(max - 1).join(' ')); return keep; }
    return out;
  },
};

/* ------------------------------------------------------------------------------------------ World */
W3.FLIES = ['fly', 'swoop', 'barrel', 'dive', 'zip'];      /* camera flights between set pieces */
W3.HARD_FLIES = ['barrel', 'dive', 'zip'];                 /* the ones that hit hard (pattern interrupts) */
W3.World = class {
  constructor(E, tl) {
    this.E = E; this.tl = tl;
    const wc = tl.world || {};
    this.cfg = wc;
    this.P = { ...(W3.PALETTES[wc.palette] || W3.PALETTES.electric) };
    this.font = wc.font || 'Montserrat-Black';
    this.bodyFont = wc.body || 'Poppins-SemiBold';
    this.rnd = rng((tl.seed || 1) * 7 + 3);
    this.errors = [];
    this.speed = 0;
  }
  build() {
    const THREE = window.THREE, E = this.E, P = this.P;
    const cv = document.createElement('canvas'); cv.width = W3.RW; cv.height = W3.RH;
    const r = new THREE.WebGLRenderer({ canvas: cv, antialias: this.cfg.aa !== false && !window.W3_NOAA, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    r.setPixelRatio(1); r.setSize(W3.RW, W3.RH, false);
    r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = P.light ? 1.0 : 1.08;
    this.R = r; this.cv = cv;
    this.env = W3.envMap(r, P);
    this.M = new W3.Materials(this.cfg.finish || 'gloss', P, this.env);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(this.cfg.fov || 40, W3.RW / W3.RH, 0.1, 400);
    const n = E.beats.length;
    /* the path: where each set piece stands */
    const path = this.cfg.path || 'line', S = W3.SPACING;
    this.pos = E.beats.map((b, k) => {
      const z = path === 'zigzag' ? (k % 2 ? -4 : 3) : path === 'arc' ? -0.35 * (k - (n - 1) / 2) ** 2 + 6 : path === 'wave' ? Math.sin(k * 1.3) * 5 : 0;
      const y = path === 'stairs' ? W3.AIM_Y + k * 1.6 : W3.AIM_Y;
      return new THREE.Vector3(k * S, y, z);
    });
    const ctx = { THREE, scene: this.scene, P, M: this.M, env: this.env, rnd: rng((this.tl.seed || 1) + 99), x0: -18, x1: (n - 1) * S + 18, floorY: 0, path: this.pos };
    let wname = this.cfg.name || 'studio';
    if (!W3.WORLDS[wname]) wname = 'studio';
    this.wname = wname;
    this.bgs = [P.sky[0], P.sky[1], P.fog];
    try { this.ambient = W3.WORLDS[wname](ctx) || { update() {} }; }
    catch (e) { this.errors.push(`world ${wname}: ${e}`); this.wname = 'studio'; this.scene.clear(); this.ambient = W3.WORLDS.studio(ctx) || { update() {} }; }
    /* the world around the set pieces uses cheaper Phong shading (about a third faster on the CPU
       renderer); the set pieces keep the physically based materials */
    if (this.cfg.pbrWorld !== true) W3.cheapen(this.scene);
    /* set pieces */
    this.pieces = E.beats.map((b, k) => {
      const d = b.card || {}, kind = d.type || 'title';
      const fn = W3.SETS[kind] || W3.SETS.screen;
      let pc;
      try {
        pc = fn(this, b, d); pc.kind = W3.SETS[kind] ? kind : 'screen';
        /* builders place things after creating them: what they hold now is every animated part's rest pose */
        pc.root.traverse(o => { if (o.userData && o.userData.p0) W3H.base(o); });
      }
      catch (e) {
        this.errors.push(`set ${kind} beat ${k}: ${e && e.stack ? e.stack.split('\n').slice(0, 2).join(' | ') : e}`);
        pc = W3.SETS.title(this, b, { headline: String(d.headline || d.text || d.label || d.title || d.value || d.word || '').slice(0, 40) });
        pc.kind = 'title';
      }
      pc.root.position.copy(this.pos[k]);
      try { this.measure(pc, k); } catch (e) { this.errors.push(`measure ${pc.kind} beat ${k}: ${e}`); }
      const sa = this.ambient.scrim ?? 0.55;
      if (sa > 0 && pc.box) {
        const bx = pc.box, sc = W3.scrim((bx.max.x - bx.min.x) * 1.55 + 3, (bx.max.y - bx.min.y) * 1.45 + 3, P.light ? '#ffffff' : P.sky[0], sa);
        sc.position.set((bx.min.x + bx.max.x) / 2, (bx.min.y + bx.max.y) / 2, bx.min.z - 1.2);
        pc.root.add(sc);
      }
      if (pc.shadow !== false && !this.cfg.noShadows) { const bl = W3.blob(pc.r * 0.75, P.light ? 0.28 : 0.45); bl.position.set(this.pos[k].x, 0.03, this.pos[k].z); this.scene.add(bl); }
      this.scene.add(pc.root);
      pc.root.updateMatrixWorld(true);
      return pc;
    });
    return this;
  }
  /* the box (in the piece's own space) of what is on screen once the piece has played: at 75% and at the
     end of its beat (or at pc.fitAt), skipping anything marked noFit (particles, debris, orbiters) */
  measure(pc, k) {
    const THREE = window.THREE, b = this.E.beats[k], d = b.span[1] - b.span[0];
    const box = new THREE.Box3(), tmp = new THREE.Box3(), inv = new THREE.Matrix4();
    for (const f of pc.fitAt || [0.75, 1.0]) {
      const c = new SceneCtx(this.E, b, d * f, null); c.rec = null; c.rawT = d * f;
      pc.update(c);
      pc.root.updateMatrixWorld(true);
      inv.copy(pc.root.matrixWorld).invert();
      const walk = o => {
        if (!o.visible || (o.userData && o.userData.noFit)) return;
        if ((o.isMesh || o.isPoints) && o.geometry) {
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
          if (isFinite(tmp.min.x) && isFinite(tmp.max.x)) box.union(tmp);
        }
        o.children.forEach(walk);
      };
      pc.root.children.forEach(walk);
    }
    if (box.isEmpty()) { box.min.set(-3, -3, -1); box.max.set(3, 3, 1); }
    pc.box = box;
    return box;
  }
  /* after the engine planned its cuts (angle changes) and transitions */
  direct() { this.dir = new W3.Director(this); return this; }
  summary() { return { name: this.wname, palette: this.cfg.palette || '', finish: this.cfg.finish || 'gloss', camera: this.cfg.camera || 'glide', path: this.cfg.path || 'line', font: this.font, pieces: this.pieces.map(p => p.kind) }; }
  ctxFor(k, t) {
    const b = this.E.beats[k];
    const c = new SceneCtx(this.E, b, Math.max(0, t - b.span[0]), null);
    c.rec = null;
    c.rawT = t - b.span[0];
    return c;
  }
  /* draw the frame at time t; cam2d.s carries the engine's punches and jolts; `only` holds the camera on
     one beat's set piece (for shader transitions, which cut instead of flying) */
  render(t, cam2d, only) {
    const E = this.E, n = this.pieces.length;
    const k = beatAt(E, t);
    for (let i = 0; i < n; i++) {
      const pc = this.pieces[i], vis = Math.abs(i - k) <= 1;
      pc.root.visible = vis;
      if (!vis) continue;
      try { pc.update(this.ctxFor(i, t)); }
      catch (e) { if (this.errors.length < 30) this.errors.push(`update ${pc.kind} beat ${i}: ${e}`); }
    }
    try { this.ambient.update(t); } catch (e) { if (this.errors.length < 30) this.errors.push(`ambient: ${e}`); this.ambient = { update() {} }; }
    const pose = only == null ? this.dir.pose(t) : { ...this.dir.beatPose(only, clamp(t - E.beats[only].span[0], 0, E.beats[only].span[1] - E.beats[only].span[0])), speed: 0 };
    const cam = this.cam;
    cam.fov = pose.fov / Math.max(0.6, cam2d ? cam2d.s : 1);
    cam.position.copy(pose.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(pose.aim);
    if (pose.roll) cam.rotateZ(pose.roll);
    cam.updateProjectionMatrix();
    /* lift the optical centre so the set piece sits in the content band (y ~ 0.39 of the frame) */
    cam.projectionMatrix.elements[9] = -0.21;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.R.render(this.scene, cam);
    this.speed = pose.speed || 0;
    return this.cv;
  }
  /* screen-space boxes of every text on the visible set pieces (QA text audit) */
  auditItems(t) {
    const THREE = window.THREE, out = [], v = new THREE.Vector3();
    const k = beatAt(this.E, t);
    const proj = p => { v.copy(p).project(this.cam); return [(v.x + 1) / 2 * W, (1 - v.y) / 2 * H, v.z]; };
    for (let i = Math.max(0, k - 1); i <= Math.min(this.pieces.length - 1, k + 1); i++) {
      const pc = this.pieces[i];
      if (!pc.root.visible) continue;
      pc.root.updateMatrixWorld(true);
      pc.root.traverse(o => {
        const tx = o.userData && o.userData.text;
        if (!tx || !o.visible || !this._shown(o)) return;
        const hw = tx.w / 2, hh = tx.h / 2, cx = tx.cx || 0, pts = [];
        for (const [x, y] of [[cx - hw, -hh], [cx + hw, -hh], [cx + hw, hh], [cx - hw, hh]]) pts.push(proj(new THREE.Vector3(x, y, tx.z || 0).applyMatrix4(o.matrixWorld)));
        if (pts.some(p => p[2] > 1 || p[2] < -1)) return;
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        if (box[2] < 0 || box[0] > W || box[3] < 0 || box[1] > H) return;     /* a neighbour's text, out of the shot */
        if (box[2] - box[0] < 4) return;
        out.push({ s: tx.s, box, size: (box[3] - box[1]) / 0.72, color: tx.color, alpha: 1, layer: 'scene', outlined: false, shadow: !!tx.solid, w3d: true });
      });
      if (pc.screen && i === k) out.push(...pc.screen.audit(this, t));
    }
    return out;
  }
  _shown(o) { for (let p = o; p; p = p.parent) { if (!p.visible) return false; if (Math.abs(p.scale.x) < 0.35 || Math.abs(p.scale.y) < 0.35) return false; } return true; }
};

function beatAt(E, t) { let k = 0; for (let i = 0; i < E.beats.length; i++) if (t >= E.beats[i].span[0]) k = i; return k; }

/* ---------------------------------------------------------------------------------------- Director
   Shots: each beat starts with an establishing framing and moves (dolly, orbit, crane, drift); the
   engine's re-frame times change the angle (a quick whip, or a hard cut); at each beat change the camera
   flies to the next piece, unless that cut is a shader transition. */
W3.Director = class {
  constructor(world) {
    this.w = world; const E = world.E, THREE = window.THREE;
    this.style = world.cfg.camera || 'glide';
    this.angle = world.cfg.angle || 'whip';
    const r = rng((world.tl.seed || 1) + 5);
    this.fov = world.cfg.fov || 40;
    const tanH = Math.tan(this.fov * Math.PI / 360), asp = W3.RW / W3.RH;
    /* framing: the piece's measured box fills 84% of the width or 52% of the height (the content band
       between the top bar and the captions), whichever comes first */
    this.shots = E.beats.map((b, k) => {
      const pc = world.pieces[k], bx = pc.box || new THREE.Box3(new THREE.Vector3(-3, -3, -1), new THREE.Vector3(3, 3, 1));
      const ctr = new THREE.Vector3(); bx.getCenter(ctr);
      const aim = world.pos[k].clone().add(ctr);
      const bw = bx.max.x - bx.min.x, bh = bx.max.y - bx.min.y;
      const need = Math.max(bw / (0.84 * 2 * tanH * asp), bh / (0.52 * 2 * tanH));
      const dist = Math.max(5, (need + (bx.max.z - ctr.z)) * (pc.zoom || 1));
      const cuts = [0, ...(b.cuts || []).map(c => c.t)], span = b.span[1] - b.span[0];
      const variants = pc.flatText ? ['front', 'left', 'right'] : ['front', 'left', 'right', 'high', 'low'];
      let last = '';
      return cuts.map((t0, i) => {
        const v = i === 0 ? (k === 0 ? 'front' : pick(r, variants)) : pick(r, variants.filter(x => x !== last));
        last = v;
        return { t0, t1: i + 1 < cuts.length ? cuts[i + 1] : span + 0.4, v, aim, dist, k, seed: r() };
      });
    });
  }
  /* camera pose for one shot at local time lt */
  shotPose(sh, lt) {
    const THREE = window.THREE, st = this.style, dur = Math.max(0.5, sh.t1 - sh.t0);
    const q = Ease.inOutSine(clamp((lt - sh.t0) / dur));
    const yaw0 = { front: 0, left: -0.26, right: 0.26, high: 0.12, low: -0.1 }[sh.v];
    const pit0 = { front: 0.08, left: 0.11, right: 0.11, high: 0.3, low: -0.04 }[sh.v];
    let yaw = yaw0, pitch = pit0, dist = sh.dist * (1 + 0.05 * Math.abs(yaw0) / 0.26 + 0.04 * Math.abs(pit0) / 0.3), roll = 0;
    if (st === 'orbit') yaw += (q - 0.5) * 0.5 * (sh.seed > 0.5 ? 1 : -1);
    else if (st === 'crane') { pitch += (0.5 - q) * 0.3; dist *= 1.06 - 0.08 * q; }
    else if (st === 'handheld') { const tt = lt + sh.k * 3.1; yaw += Math.sin(tt * 1.3) * 0.025 + Math.sin(tt * 2.9) * 0.012; pitch += Math.sin(tt * 1.7 + 1) * 0.02; roll = Math.sin(tt * 1.1) * 0.012; dist *= 1.04 - 0.06 * q; }
    else if (st === 'snap') { const s = Ease.outExpo(clamp((lt - sh.t0 - dur * 0.55) / 0.35)); dist *= 1.08 - 0.14 * s; }
    else if (st === 'dutch') { roll = 0.06 * (sh.seed > 0.5 ? 1 : -1); dist *= 1.06 - 0.08 * q; yaw += (q - 0.5) * 0.14; }
    else { dist *= 1.1 - 0.13 * q; yaw += (q - 0.5) * 0.12; }                       /* glide */
    const aim = sh.aim;
    const pos = new THREE.Vector3(aim.x + Math.sin(yaw) * Math.cos(pitch) * dist, aim.y + Math.sin(pitch) * dist, aim.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    if (pos.y < 0.6) pos.y = 0.6;
    return { pos, aim: aim.clone(), fov: this.fov, roll };
  }
  beatPose(k, lt) {
    const shots = this.shots[k];
    let j = 0;
    for (let i = 0; i < shots.length; i++) if (lt >= shots[i].t0) j = i;
    const p = this.shotPose(shots[j], lt);
    /* a new angle: a quick whip from the old one (or a hard cut) */
    if (j > 0 && this.angle !== 'hard') {
      const q = clamp((lt - shots[j].t0) / 0.28);
      if (q < 1) {
        const p0 = this.shotPose(shots[j - 1], shots[j].t0), e = Ease.outCubic(q);
        p.pos.lerpVectors(p0.pos, p.pos, e); p.roll = lerp(p0.roll, p.roll, e);
      }
    }
    return p;
  }
  pose(t) {
    const E = this.w.E;
    /* the flight between pieces: 0.25 s before the cut to 0.35 s after it */
    for (let k = 1; k < E.beats.length; k++) {
      const b = E.beats[k], tb = b.span[0], a = tb - 0.25, z = tb + 0.35;
      if (t >= a && t < z && !GL_TRANSITIONS.includes(b.transition)) {
        const q = (t - a) / (z - a), e = Ease.inOutCubic(q);
        const p0 = this.beatPose(k - 1, a - E.beats[k - 1].span[0]), p1 = this.beatPose(k, z - tb);
        const style = b.transition || 'fly', dir = b.dir || 1;
        const pos = p0.pos.clone().lerp(p1.pos, e), aim = p0.aim.clone().lerp(p1.aim, e);
        const arc = Math.sin(Math.PI * q);
        let roll = lerp(p0.roll, p1.roll, e), fov = this.fov + 10 * arc;
        if (style === 'swoop') pos.y += 3.4 * arc;
        else if (style === 'barrel') roll += Math.PI * 2 * e * dir;
        else if (style === 'dive') { pos.y += 6 * arc; aim.y -= 1.5 * arc; fov += 8 * arc; }
        else if (style === 'zip') { fov += 16 * arc; pos.z -= 2 * arc; }
        else pos.z += 3 * arc;                                                          /* fly */
        return { pos, aim, fov, roll, speed: arc };
      }
    }
    const k = beatAt(E, t);
    return { ...this.beatPose(k, t - E.beats[k].span[0]), speed: 0 };
  }
};

/* ------------------------------------------------------------------------------------- set pieces
   Builders: (world, beat, card) -> { root, update(c), r, size?, aim?, flatText?, screen? } */
(() => {
  const S = W3.SETS;
  const T = () => window.THREE;
  /* text materials: bright faces that read under any light, a coloured extrusion */
  const faceMat = (w, color) => { const k = `face|${color}`; if (!w._tm) w._tm = new Map(); if (!w._tm.has(k)) { const c = new (T().Color)(color); w._tm.set(k, new (T().MeshStandardMaterial)({ color: c, emissive: c, emissiveIntensity: 0.62, roughness: 0.38, metalness: 0.05 })); } return w._tm.get(k); };
  const sideMat = (w, color) => w.M.get(W3.shade(color, w.P.light ? -0.15 : -0.32).getStyle(), 'body');
  const text3 = (w, s, h, color, side, o = {}) => { color = W3.readable(color, w.bgs); const m = W3.text3d(s, h, { fam: o.fam || w.font, face: faceMat(w, color), side: sideMat(w, side || w.P.a1), depth: o.depth, bevel: o.bevel }); m.userData.text.color = color; return W3H.base(m); };
  const label = (w, s, h, color, bg, on) => W3H.base(W3.label(s, h, { fam: w.bodyFont, color: bg ? W3.readable(color, [bg], 3.0) : on ? W3.readable(color, [on], 3.4) : W3.readable(color, w.bgs), bg }));
  /* text printed on a coloured slab: white, or dark when the slab is too light for white */
  const onSlab = (w, s, h, slabColor) => label(w, s, h, '#ffffff', null, slabColor);
  const txtCol = w => w.P.txt;
  const mk = (geo, mat, x = 0, y = 0, z = 0) => { const m = new (T().Mesh)(geo, mat); m.position.set(x, y, z); return m; };
  const group = () => new (T().Group)();
  const V3 = (x, y, z) => new (T().Vector3)(x, y, z);
  /* the entrance this video uses for most things */
  const enter = (w, o, q) => W3H[w.cfg.entrance || 'fly'](o, q);
  /* when item i appears: its spoken word, else spread over the beat; the first one never waits past 0.4 s */
  const slotT = (c, it, i, n, start) => (i === 0 ? Math.min(0.4, c.slot(it, i, n, start)) : c.slot(it, i, n, start));
  /* a heading line on top of a piece (3D text, fitted to the width) */
  const heading = (w, g, s, y, maxW = 7.6, hMax = 0.62, color) => {
    if (!s) return null;
    const lines = W3H.lines(s, 22, 2), h = W3.fitH(lines, hMax, maxW, w.font);
    const blk = group();
    lines.forEach((ln, i) => { const m = text3(w, ln, h, color || txtCol(w), w.P.a1, { depth: 0.16 }); m.position.y = -i * h * 1.35; blk.add(m); });
    blk.position.y = y; g.add(W3H.base(blk));
    return blk;
  };
  const pedestal = (w, r = 0.9, h = 0.35, color) => {
    const g = group(); g.add(mk(new (T().CylinderGeometry)(r, r * 1.08, h, 48), w.M.get(color || W3.shade(w.P.floor, 0.25).getStyle(), 'dark')));
    g.add(mk(new (T().TorusGeometry)(r * 1.02, 0.035, 8, 64), w.M.get(w.P.glow, 'glow'), 0, h / 2, 0)); g.children[1].rotation.x = Math.PI / 2;
    return g;
  };
  const slab = (w, wd, ht, color, d = 0.28) => mk(W3.rbox(wd, ht, d, Math.min(0.18, ht * 0.35)), w.M.get(color));

  /* ---------- title: an extruded headline, kicker and sub; a hero object behind it on the hook */
  S.title = (w, b, d) => {
    const g = group(), P = w.P;
    const lines = W3H.lines(d.headline || d.title || '', 11, 3);
    const h = W3.fitH(lines, lines.length > 2 ? 1.15 : 1.45, 7.6, w.font);
    const rows = lines.map((ln, i) => { const m = text3(w, ln, h, i === lines.length - 1 && lines.length > 1 ? P.a3 : txtCol(w), i % 2 ? P.a2 : P.a1); m.position.y = ((lines.length - 1) / 2 - i) * h * 1.32 + 0.2; g.add(W3H.base(m)); return m; });
    const top = (lines.length - 1) / 2 * h * 1.32 + h;
    const kick = d.kicker ? label(w, String(d.kicker).toUpperCase(), 0.5, P.light ? '#ffffff' : P.ink, P.a1) : null;
    if (kick) { kick.position.set(0, top + 0.75, 0.2); g.add(W3H.base(kick)); }
    const sub = d.sub ? label(w, d.sub, 0.46, P.txt) : null;
    if (sub) { sub.position.set(0, -top - 0.55, 0.2); g.add(W3H.base(sub)); if (sub.userData.w > 7.6) sub.scale.multiplyScalar(7.6 / sub.userData.w); W3H.base(sub); }
    let hero = null;
    if (b.index === 0 || w.rnd() > 0.45) {
      hero = W3.obj(W3.OBJ.guess(`${d.kicker || ''} ${d.headline || ''} ${d.sub || ''}`), w.M, P, 3.2);
      hero.position.set(w.rnd() > 0.5 ? 2.9 : -2.9, top + 0.9, -2.6); g.add(W3H.base(hero));
    }
    let strike = null;
    if (d.strike) { strike = mk(W3.rbox(7.4, 0.22, 0.3, 0.08), w.M.get('#ef4444', 'glow')); strike.position.set(0, rows[0].position.y, 0.5); strike.rotation.z = -0.06; g.add(W3H.base(strike)); }
    return {
      root: g, r: 4.2, flatText: true,
      update(c) {
        rows.forEach((m, i) => enter(w, m, c.in(0.05 + i * 0.12, 0.6, Ease.outBack, i ? null : 'swipe')));
        if (kick) W3H.pop(kick, c.in(0.0, 0.4, Ease.outBack, 'pop'));
        if (sub) W3H.rise(sub, c.in(0.55, 0.5, Ease.outCubic, null), -1);
        if (hero) { W3H.spin(hero, c.in(0.25, 0.8, Ease.outBack, 'whoosh_s')); hero.rotation.y += Math.sin(c.t * 1.1) * 0.45; hero.position.y = hero.userData.p0.y + Math.sin(c.t * 1.8) * 0.15; }
        if (strike) { const q = c.in(c.cue(d.cue || d.strike, 0.9), 0.3, Ease.outCubic, 'stamp'); W3H.reset(strike); strike.scale.x = Math.max(1e-3, q); strike.visible = q > 0.01; }
      },
    };
  };

  /* ---------- stat / alert: a huge 3D number that counts up, kicker and label */
  const statLike = (w, b, d, alert) => {
    const g = group(), P = w.P, val = String(d.value || '');
    const num = parseNum(val);
    const h = W3.fitH([val], 2.4, 7.4, w.font);
    const col = alert ? '#ff4d5e' : P.a1;
    /* counting: a few in-between numbers, shown in turn */
    const steps = [];
    if (num && num.n !== 0 && Math.abs(num.n) < 1e12) {
      for (let i = 1; i <= 6; i++) { const s = fmtNum(num, i / 6); const m = text3(w, s, h, txtCol(w), col); g.add(m); steps.push(m); }
    } else { const m = text3(w, val, h, txtCol(w), col); g.add(m); steps.push(m); }
    const kick = d.kicker ? label(w, String(d.kicker).toUpperCase(), 0.48, P.light ? '#ffffff' : P.ink, alert ? '#ff4d5e' : P.a2) : null;
    if (kick) { kick.position.set(0, h * 0.8 + 0.6, 0.2); g.add(W3H.base(kick)); }
    const lab = d.label ? text3(w, String(d.label), W3.fitH(W3H.lines(d.label, 18, 1), 0.62, 7.2, w.font), alert ? '#ffd0d4' : P.a3, P.a2, { depth: 0.14 }) : null;
    if (lab) { lab.position.set(0, -h * 0.75 - 0.5, 0); g.add(W3H.base(lab)); }
    const sub = d.sub ? label(w, d.sub, 0.4, P.txt) : null;
    if (sub) { sub.position.set(0, -h * 0.75 - 1.4, 0.2); if (sub.userData.w > 7.6) sub.scale.multiplyScalar(7.6 / sub.userData.w); g.add(W3H.base(sub)); }
    let icon = null, light = null;
    if (alert) {
      icon = W3.obj('warning', w.M, P, 2.4); icon.position.set(-3.2, h * 0.9 + 1.3, -1.5); g.add(W3H.base(icon));
      light = new (T().PointLight)(0xff3344, 0, 14); light.position.set(0, 1, 3); g.add(light);
    } else if (w.rnd() > 0.4) {
      icon = W3.obj(W3.OBJ.guess(`${d.label} ${d.kicker} ${d.sub}`, 'sparkle'), w.M, P, 2.2); icon.position.set(3.1, h * 0.9 + 1.2, -1.6); g.add(W3H.base(icon));
    }
    return {
      root: g, r: 4.2, flatText: true,
      update(c) {
        /* the number is on screen at once, counts up, and lands with a punch when its word is spoken */
        const t0 = c.cue(d.cue, 0.2), tA = 0.1, tB = Math.max(tA + 0.8, t0);
        const q = c.in(tA, 0.45, Ease.outBack, 'pop');
        const k = steps.length > 1 ? Math.min(steps.length - 1, Math.floor(clamp((c.t - tA) / (tB - tA)) * (steps.length - 1) + 1e-6)) : 0;
        if (steps.length > 1) c.mark(tA + 0.1, 'count', tB - tA);
        c.mark(tB, alert ? 'impact' : 'hit');
        const punch = 1 + 0.16 * bump(c.t - tB, 0.08);
        steps.forEach((m, i) => { if (i === k) { enter(w, m, q); m.scale.multiplyScalar(punch); } else m.visible = false; });
        if (kick) W3H.pop(kick, c.in(0, 0.4, Ease.outBack, null));
        if (lab) W3H.rise(lab, c.in(t0 + 0.35, 0.5, Ease.outCubic, null));
        if (sub) W3H.rise(sub, c.in(t0 + 0.6, 0.5, Ease.outCubic, null), -0.8);
        if (icon) { W3H.spin(icon, c.in(0.2, 0.7, Ease.outBack, null)); icon.rotation.y += Math.sin(c.t * 1.4) * 0.4; }
        if (light) light.intensity = 30 * (0.5 + 0.5 * Math.sin(c.t * 7)) * clamp(c.t / 0.3);
      },
    };
  };
  S.stat = (w, b, d) => statLike(w, b, d, false);
  S.alert = (w, b, d) => statLike(w, b, d, true);

  /* ---------- kinetic / typo / text3d / swarm / warp: words flying in on the spoken word */
  const kinetic = (w, b, d, o = {}) => {
    const g = group(), P = w.P;
    const text = String(d.text || d.word || '').replace(/\s+/g, ' ').trim();
    const lines = W3H.lines(text, o.wrap || 11, 3);
    const acc = String(d.accent || '').toLowerCase().split(/\s+/)[0];
    const h = W3.fitH(lines, o.hMax || 1.35, 7.6, w.font) * (lines.length === 1 ? 1.1 : 1);
    const words = [];
    lines.forEach((ln, li) => {
      const ws = ln.split(' '), sp = h * 0.42;
      const widths = ws.map(x => W3.textWidth(x, h, w.font));
      let x = -(widths.reduce((a, v) => a + v, 0) + sp * (ws.length - 1)) / 2;
      ws.forEach((wd, i) => {
        const isAcc = acc && norm(wd) === norm(acc);
        const m = text3(w, wd, h, isAcc ? P.a3 : txtCol(w), isAcc ? P.a2 : P.a1, { depth: isAcc ? 0.32 : 0.22 });
        m.position.set(x + widths[i] / 2, ((lines.length - 1) / 2 - li) * h * 1.35, 0);
        g.add(W3H.base(m)); words.push({ m, word: wd, acc: isAcc });
        x += widths[i] + sp;
      });
    });
    let sub = null;
    if (d.sub) { sub = label(w, d.sub, 0.42, P.txt); sub.position.set(0, -((lines.length - 1) / 2) * h * 1.35 - h - 0.6, 0.2); if (sub.userData.w > 7.4) sub.scale.multiplyScalar(7.4 / sub.userData.w); g.add(W3H.base(sub)); }
    /* swarm: particles that gather into the words */
    let swarm = null;
    if (o.swarm) {
      const N = 900, pos = new Float32Array(N * 3), from = new Float32Array(N * 3), to = new Float32Array(N * 3), r = rng(b.seed || 3);
      for (let i = 0; i < N; i++) { const wd = words[i % words.length].m; const ww = wd.userData.text.w, hh = wd.userData.text.h;
        to[i * 3] = wd.position.x + (r() - 0.5) * ww; to[i * 3 + 1] = wd.position.y + (r() - 0.5) * hh; to[i * 3 + 2] = (r() - 0.5) * 0.4;
        from[i * 3] = (r() - 0.5) * 30; from[i * 3 + 1] = (r() - 0.5) * 24; from[i * 3 + 2] = -10 + r() * 16; }
      const geo = new (T().BufferGeometry)(); geo.setAttribute('position', new (T().BufferAttribute)(pos, 3));
      swarm = new (T().Points)(geo, new (T().PointsMaterial)({ size: 0.09, color: new (T().Color)(P.glow), transparent: true }));
      swarm.userData.from = from; swarm.userData.to = to; g.add(swarm);
    }
    /* warp: streaks rushing past */
    let streaks = null;
    if (o.warp) {
      streaks = group(); const r = rng(b.seed || 4);
      for (let i = 0; i < 90; i++) { const a = r() * TAU, rad = 3 + r() * 9; const m = mk(new (T().BoxGeometry)(0.04, 0.04, 3 + r() * 5), w.M.get(i % 3 ? P.glow : P.a2, 'glow'), Math.cos(a) * rad, Math.sin(a) * rad, -20 + r() * 30); m.userData.z0 = m.position.z; streaks.add(m); }
      g.add(streaks);
    }
    return {
      root: g, r: 4.2, flatText: true, shadow: !o.warp,
      update(c) {
        const t0 = o.swarm ? 0.9 : 0;
        let prev = t0;
        words.forEach((it, i) => {
          const tw = Math.max(prev + 0.1, c.cue(it.word, t0 + 0.12 + i * 0.16, 0.6) - 0.08);
          prev = tw;
          const qg = c.in(t0 + 0.05 + i * 0.05, 0.35, Ease.outBack, i === 0 ? 'whoosh_s' : null);   /* the ghost */
          const q = c.in(tw, it.acc ? 0.5 : 0.35, Ease.outBack, it.acc ? 'impact' : 'pop');           /* spoken */
          if (o.spin && q > 0) W3H.spin(it.m, q);
          else {
            W3H.reset(it.m);
            const g0 = Math.max(1e-4, qg), on = clamp(q, 0, 1.2);
            it.m.scale.multiplyScalar(lerp(0.62 * g0, 1, on));
            it.m.position.z += lerp(-2.2, 0, Math.min(1, on));
            it.m.rotation.x += (1 - Math.min(1, on)) * 0.35;
            it.m.visible = qg > 0.002;
          }
          if (it.acc) it.m.position.y += Math.sin(c.t * 2.4) * 0.08;
        });
        if (sub) W3H.rise(sub, c.in(0.8, 0.5, Ease.outCubic, null), -0.8);
        if (swarm) {
          const q = Ease.inOutCubic(clamp(c.t / 1.0)), a = swarm.geometry.attributes.position.array, F = swarm.userData.from, To = swarm.userData.to;
          for (let i = 0; i < a.length; i++) a[i] = lerp(F[i], To[i], q);
          swarm.geometry.attributes.position.needsUpdate = true; swarm.material.opacity = 1 - clamp((c.t - 1.0) / 0.5) * 0.8;
          c.mark(0.05, 'rise');
        }
        if (streaks) streaks.children.forEach((m, i) => { m.position.z = ((m.userData.z0 + c.t * 26) % 30) - 20; });
      },
    };
  };
  S.kinetic = (w, b, d) => kinetic(w, b, d);
  S.typo = (w, b, d) => kinetic(w, b, d);
  S.text3d = (w, b, d) => kinetic(w, b, { text: d.text, accent: String(d.text || '').split(/\s+/)[0], sub: d.sub }, { hMax: 1.9, spin: true, wrap: 9 });
  S.swarm = (w, b, d) => kinetic(w, b, d, { swarm: true });
  S.warp = (w, b, d) => kinetic(w, b, d, { warp: true });
  S.reveal = (w, b, d) => {
    const g = group(), P = w.P;
    const card = group(); g.add(card);
    const front = slab(w, 5.6, 3.6, P.a2, 0.3); card.add(front);
    const q = text3(w, '?', 2.2, '#ffffff', P.a2); q.position.z = 0.25; card.add(q);
    const back = slab(w, 5.6, 3.6, P.a1, 0.3); back.position.z = -0.02; card.add(back);
    const word = String(d.word || d.label || '').toUpperCase();
    const wm = text3(w, word, W3.fitH([word], 1.3, 5.0, w.font), '#ffffff', P.a1); wm.rotation.y = Math.PI; wm.position.z = -0.25; card.add(wm);
    const lab = d.label && d.word ? label(w, d.label, 0.5, P.txt) : null; if (lab) { lab.position.set(0, 2.6, 0.3); g.add(W3H.base(lab)); }
    const sub = d.sub ? label(w, d.sub, 0.42, P.txt) : null; if (sub) { sub.position.set(0, -2.6, 0.3); if (sub.userData.w > 7.4) sub.scale.multiplyScalar(7.4 / sub.userData.w); g.add(W3H.base(sub)); }
    W3H.base(card);
    return {
      root: g, r: 4, flatText: true,
      update(c) {
        enter(w, card, c.in(0, 0.5, Ease.outBack, 'whoosh_s'));
        const tf = c.cue(d.cue || d.word, 0.9), f = Ease.inOutCubic(clamp((c.t - tf) / 0.6));
        c.mark(tf, 'swipe');
        card.rotation.y = f * Math.PI;
        q.visible = f < 0.5; wm.visible = f >= 0.5;
        if (lab) W3H.pop(lab, c.in(0.2, 0.4, Ease.outBack, null));
        if (sub) W3H.rise(sub, c.in(tf + 0.4, 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };

  /* ---------- list: plaques stacked, struck items crossed out */
  S.list = (w, b, d) => {
    const g = group(), P = w.P, items = (d.items || []).slice(0, 5), n = items.length;
    const head = heading(w, g, d.title, 3.4);
    const rowH = Math.min(1.25, 5.4 / Math.max(1, n)), plaques = [];
    items.forEach((it, i) => {
      const row = group(), y = 2.2 - i * rowH * 1.1 - rowH / 2;
      const s = String(it.text || it.label || it);
      const sc = it.strike ? W3.shade(P.floor, 0.3).getStyle() : P.a1;
      row.add(slab(w, 7.4, rowH * 0.86, sc, 0.24));
      const t = onSlab(w, s, rowH * 0.42, sc); t.position.z = 0.16; if (t.userData.w > 6.6) t.scale.multiplyScalar(6.6 / t.userData.w); row.add(W3H.base(t));
      let bar = null;
      if (it.strike) { bar = mk(W3.rbox(6.8, 0.12, 0.1, 0.05), w.M.get('#ef4444', 'glow')); bar.position.z = 0.3; row.add(W3H.base(bar)); }
      row.position.set(0, y, 0); g.add(W3H.base(row)); plaques.push({ row, bar, it });
    });
    const foot = d.footer ? label(w, d.footer, 0.42, P.a3) : null; if (foot) { foot.position.set(0, 2.2 - n * rowH * 1.1 - 0.6, 0.2); g.add(W3H.base(foot)); }
    return {
      root: g, r: 4.3, flatText: true,
      update(c) {
        if (head) W3H.pop(head, c.in(0, 0.4, Ease.outBack, null));
        plaques.forEach((p, i) => {
          const t0 = slotT(c, p.it, i, n, 0.25);
          enter(w, p.row, c.in(t0, 0.45, Ease.outBack, 'pop'));
          if (p.bar) { const q = c.in(t0 + 0.45, 0.3, Ease.outCubic, 'swipe'); W3H.reset(p.bar); p.bar.scale.x = Math.max(1e-3, q); p.bar.visible = q > 0.01; }
        });
        if (foot) W3H.rise(foot, c.in(Math.min(c.dur - 0.9, 0.4 + n * 0.5), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };

  /* ---------- icons / whiteboard / hardware: 3D objects on pedestals with labels */
  const objects = (w, b, items, title, footer, o = {}) => {
    const g = group(), P = w.P, n = Math.min(4, items.length);
    const head = heading(w, g, title, 3.6);
    const pos = n <= 3 ? Array.from({ length: n }, (_, i) => [(i - (n - 1) / 2) * (n === 3 ? 2.6 : 3.2), 0.1]) : [[-1.6, 1.0], [1.6, 1.0], [-1.6, -2.0], [1.6, -2.0]];
    const size = n <= 2 ? 2.4 : n === 3 ? 2.0 : 1.7, things = [];
    items.slice(0, n).forEach((it, i) => {
      const cell = group(), [x, y] = pos[i];
      const ob = W3.obj(it.icon || W3.OBJ.guess(it.label || it.text), w.M, P, size); ob.position.y = size * 0.55; cell.add(W3H.base(ob));
      const pd = pedestal(w, size * 0.42, 0.25); pd.position.y = -0.15; cell.add(pd);
      const lab = label(w, String(it.label || it.text || ''), 0.42, P.light ? '#ffffff' : P.ink, P.a1); lab.position.set(0, -0.75, 0.6);
      const maxW = n <= 2 ? 3.6 : n === 3 ? 2.5 : 3.0; if (lab.userData.w > maxW) lab.scale.multiplyScalar(maxW / lab.userData.w); cell.add(W3H.base(lab));
      if (o.values && it.value) { const v = text3(w, String(it.value), 0.42, P.a3, P.a2, { depth: 0.1 }); v.position.set(0, size * 1.25 + 0.2, 0); cell.add(W3H.base(v)); }
      cell.position.set(x, y - 0.6, 0); g.add(W3H.base(cell)); things.push({ cell, ob, it });
    });
    const foot = footer ? label(w, footer, 0.42, P.a3) : null; if (foot) { foot.position.set(0, n <= 3 ? -2.6 : -4.1, 0.3); if (foot.userData.w > 7.4) foot.scale.multiplyScalar(7.4 / foot.userData.w); g.add(W3H.base(foot)); }
    let arrows = null;
    if (o.arrows && n >= 2 && n <= 3) {
      arrows = group();
      for (let i = 0; i < n - 1; i++) { const a = mk(new (T().ConeGeometry)(0.2, 0.45, 16), w.M.get(P.a3, 'glow'), (pos[i][0] + pos[i + 1][0]) / 2, 0.6, 0); a.rotation.z = -Math.PI / 2; arrows.add(W3H.base(a)); }
      g.add(arrows);
    }
    return {
      root: g, r: 4.3,
      update(c) {
        if (head) W3H.pop(head, c.in(0, 0.4, Ease.outBack, null));
        things.forEach((th, i) => { const t0 = slotT(c, th.it, i, n, 0.2); W3H.drop(th.cell, c.in(t0, 0.7, Ease.lin, 'pop')); th.ob.rotation.y = th.ob.userData.r0.y + Math.sin(c.t * 1.2 + i) * 0.5; });
        if (arrows) arrows.children.forEach((a, i) => W3H.pop(a, c.in(slotT(c, things[i + 1].it, i + 1, n, 0.2) - 0.15, 0.3, Ease.outBack, null)));
        if (foot) W3H.rise(foot, c.in(Math.min(c.dur - 0.9, 0.5 + n * 0.45), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };
  S.icons = (w, b, d) => objects(w, b, d.items || [], d.title, d.footer);
  S.whiteboard = (w, b, d) => objects(w, b, d.items || [], d.title, null, { arrows: d.arrows !== false });
  S.hardware = (w, b, d) => objects(w, b, (d.parts || []).map(p => ({ icon: p.icon, label: p.label, value: p.value })), d.title, d.note, { values: true });

  /* ---------- flow / network / neural: stations joined by glowing tubes, a packet travels */
  const flow = (w, b, d, steps, o = {}) => {
    const g = group(), P = w.P, n = Math.min(4, steps.length);
    const head = heading(w, g, d.title || d.label, 3.6);
    const pts = Array.from({ length: n }, (_, i) => { const x = (i - (n - 1) / 2) * (n >= 4 ? 2.2 : 2.9); return V3(x, (i % 2 ? 0.9 : -0.4) * (n >= 3 ? 1 : 0), 0); });
    const stations = steps.slice(0, n).map((s, i) => {
      const cell = group(); const ob = W3.obj(s.icon || W3.OBJ.guess(s.label), w.M, P, n >= 4 ? 1.5 : 1.9); cell.add(W3H.base(ob));
      const lab = label(w, String(s.label || ''), 0.38, P.light ? '#ffffff' : P.ink, P.a1); lab.position.set(0, -1.25, 0.4); if (lab.userData.w > 2.2) lab.scale.multiplyScalar(2.2 / lab.userData.w); cell.add(W3H.base(lab));
      cell.position.copy(pts[i]); g.add(W3H.base(cell)); return { cell, ob, s };
    });
    const tubes = [];
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i], z = pts[i + 1], mid = a.clone().add(z).multiplyScalar(0.5).add(V3(0, 0.9, 0.8));
      const curve = new (T().QuadraticBezierCurve3)(a, mid, z);
      const tube = mk(new (T().TubeGeometry)(curve, 40, 0.07, 8, false), w.M.get(P.glow, 'glow')); g.add(tube);
      tube.geometry.setDrawRange(0, 0);
      const pk = mk(new (T().SphereGeometry)(0.2, 20, 12), w.M.get(P.a3, 'glow')); g.add(pk);
      tubes.push({ curve, tube, pk, total: tube.geometry.index.count });
    }
    const note = d.note ? label(w, d.note, 0.4, P.a3) : null; if (note) { note.position.set(0, -2.9, 0.3); if (note.userData.w > 7.4) note.scale.multiplyScalar(7.4 / note.userData.w); g.add(W3H.base(note)); }
    return {
      root: g, r: 4.3,
      update(c) {
        if (head) W3H.pop(head, c.in(0, 0.4, Ease.outBack, null));
        const times = stations.map((st, i) => slotT(c, st.s, i, n, 0.2));
        stations.forEach((st, i) => { W3H.pop(st.cell, c.in(times[i], 0.5, Ease.outBack, 'pop')); st.ob.rotation.y = Math.sin(c.t + i) * 0.4; });
        tubes.forEach((tb, i) => {
          const a = times[i] + 0.2, z = Math.max(a + 0.3, times[i + 1]);
          const q = clamp((c.t - a) / (z - a));
          tb.tube.geometry.setDrawRange(0, Math.floor(tb.total * q / 3) * 3);
          tb.pk.visible = q > 0 && q < 1; if (tb.pk.visible) tb.pk.position.copy(tb.curve.getPoint(q));
          c.mark(a, i === 0 ? 'whoosh_s' : null);
        });
        if (note) W3H.rise(note, c.in(Math.min(c.dur - 0.9, times[n - 1] + 0.4), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };
  S.flow = (w, b, d) => flow(w, b, d, d.steps || []);
  S.network = (w, b, d) => flow(w, b, { title: d.label, note: d.packet ? `${d.packet}` : '' }, [d.from || { icon: 'laptop', label: '' }, ...Array.from({ length: Math.min(2, Math.max(0, (d.hops || 1) - 1)) }, () => ({ icon: 'router', label: '' })), d.to || { icon: 'server', label: '' }]);
  S.neural = (w, b, d) => flow(w, b, { title: d.label, note: d.sub }, [{ icon: 'file', label: d.input || 'input' }, { icon: 'brain', label: 'model' }, { icon: 'sparkle', label: d.output || 'output' }]);
  S.pairs = (w, b, d) => flow(w, b, d, (d.items || []).slice(0, 2).flatMap(p => [{ label: p.from }, { label: p.to }]));

  /* ---------- compare: two pedestals, rows of ticks and crosses, the winner rises */
  S.compare = (w, b, d) => {
    const g = group(), P = w.P, sides = [d.left || {}, d.right || {}], cols = [];
    const nr = Math.max(1, ...sides.map(sd => Math.min(4, (sd.rows || []).length)));
    const pedY = 1.6 - nr * 1.0 - 0.15;
    sides.forEach((sd, i) => {
      const col = group(), x = i ? 2.05 : -2.05;
      const tt = String(sd.title || (i ? 'B' : 'A'));
      const t = text3(w, tt, W3.fitH([tt], 0.7, 3.5, w.font), txtCol(w), i ? P.a2 : P.a1, { depth: 0.16 }); t.position.set(0, 2.75, 0); col.add(t);
      const rows = (sd.rows || []).slice(0, 4).map((r, k) => {
        const row = group(); const ok = !!r.good;
        const ic = W3.obj(ok ? 'check' : 'cross', w.M, P, 0.6); ic.position.set(-1.4, 0, 0.3); row.add(W3H.base(ic));
        const lb = label(w, String(r.text || ''), 0.5, '#ffffff'); lb.position.set(0.28, 0, 0.3); if (lb.userData.w > 2.45) lb.scale.multiplyScalar(2.45 / lb.userData.w); row.add(W3H.base(lb));
        row.add(mk(W3.rbox(3.75, 0.84, 0.18, 0.14), w.M.get(W3.shade(i ? P.a2 : P.a1, -0.55).getStyle(), 'dark'), 0, 0, 0));
        row.position.set(0, 1.6 - k * 1.0, 0); col.add(W3H.base(row)); return row;
      });
      const pd = pedestal(w, 1.65, 0.3, i ? P.a2 : P.a1); pd.position.y = pedY; col.add(pd);
      col.position.x = x; g.add(W3H.base(col)); cols.push({ col, rows, sd });
    });
    const verdict = d.verdict ? label(w, d.verdict, 0.62, P.light ? '#ffffff' : P.ink, P.a3) : null;
    if (verdict) { verdict.position.set(0, pedY - 0.95, 0.8); if (verdict.userData.w > 7.2) verdict.scale.multiplyScalar(7.2 / verdict.userData.w); g.add(W3H.base(verdict)); }
    const win = d.winner === 'left' ? 0 : d.winner === 'right' ? 1 : -1;
    let crown = null;
    if (win >= 0) { crown = W3.obj('star', w.M, P, 0.9); crown.position.set(win ? 2.05 : -2.05, 3.75, 0.2); g.add(W3H.base(crown)); }
    return {
      root: g, r: 4.4,
      update(c) {
        cols.forEach((cl, i) => { enter(w, cl.col, c.in(i * 0.25, 0.55, Ease.outBack, 'whoosh_s')); cl.rows.forEach((r, k) => W3H.pop(r, c.in(0.5 + i * 0.25 + k * 0.3, 0.35, Ease.outBack, 'pop'))); });
        if (win >= 0) {
          const tw = c.cue(d.cue || d.verdict, Math.min(c.dur - 1.0, 1.8)), q = Ease.outCubic(clamp((c.t - tw) / 0.5));
          c.mark(tw, 'ding');
          cols[win].col.position.y = cols[win].col.userData.p0.y + q * 0.35; cols[win].col.position.z = q * 0.7;
          cols[1 - win].col.position.y = cols[1 - win].col.userData.p0.y - q * 0.2;
          cols[1 - win].col.scale.multiplyScalar(1 - 0.08 * q);
          W3H.spin(crown, c.in(tw, 0.6, Ease.outBack, null)); crown.position.y += q * 0.35; crown.position.z += q * 0.7;
        }
        if (verdict) W3H.pop(verdict, c.in(Math.min(c.dur - 0.8, 2.0), 0.4, Ease.outBack, null));
      },
    };
  };

  /* ---------- quiz: option tiles; the wrong ones fall away, the right one lights up */
  S.quiz = (w, b, d) => {
    const g = group(), P = w.P, opts = (d.options || []).slice(0, 3), n = opts.length, ans = clamp(Number(d.answer) || 0, 0, Math.max(0, n - 1));
    const qlines = W3H.lines(d.question || '', 24, 2);
    const qh = W3.fitH(qlines, 0.5, 7.0, w.font);
    const qb = group(); qb.add(slab(w, 7.6, qlines.length * qh * 1.45 + 0.6, W3.shade(P.floor, 0.22).getStyle(), 0.2));
    qlines.forEach((ln, i) => { const m = text3(w, ln, qh, txtCol(w), P.a1, { depth: 0.08 }); m.position.set(0, ((qlines.length - 1) / 2 - i) * qh * 1.45, 0.16); qb.add(W3H.base(m)); });
    qb.position.y = 2.7; g.add(W3H.base(qb));
    const tiles = opts.map((o, i) => {
      const t = group(), y = 0.9 - i * 1.45;
      const tc = i === ans ? P.a1 : W3.shade(P.a2, -0.1).getStyle();
      t.add(slab(w, 6.6, 1.15, tc, 0.3));
      const lb = onSlab(w, String(o), 0.5, tc); lb.position.z = 0.2; if (lb.userData.w > 5.6) lb.scale.multiplyScalar(5.6 / lb.userData.w); t.add(W3H.base(lb));
      t.position.set(0, y, 0); g.add(W3H.base(t)); return t;
    });
    const mark = W3.obj('check', w.M, P, 1.3); mark.position.set(3.4, tiles[ans] ? tiles[ans].position.y + 0.3 : 0, 0.8); g.add(W3H.base(mark));
    const vs = String(d.verdict || '').toUpperCase();
    const verdict = vs ? text3(w, vs, W3.fitH([vs], 1.3, 6.4, w.font), P.a3, P.a2) : null;
    if (verdict) { verdict.position.set(0, 0.9 - n * 1.45 - 0.55, 0.5); g.add(W3H.base(verdict)); }
    return {
      root: g, r: 4.4, flatText: true,
      update(c) {
        W3H.pop(qb, c.in(0, 0.45, Ease.outBack, 'pop'));
        tiles.forEach((t, i) => enter(w, t, c.in(0.35 + i * 0.2, 0.45, Ease.outBack, 'pop')));
        const ta = c.cue(d.cue || (opts[ans] || ''), Math.min(c.dur - 1.2, 0.5 * c.dur + 0.4)), q = clamp((c.t - ta) / 0.6);
        c.mark(ta, 'ding');
        tiles.forEach((t, i) => {
          if (q <= 0) return;
          if (i === ans) { t.position.z += Ease.outBack(q) * 0.9; t.scale.multiplyScalar(1 + 0.08 * Ease.outBack(q)); }
          else { t.position.y -= Ease.inQuad(q) * 2.5; t.rotation.x += q * 1.2; t.scale.multiplyScalar(1 - 0.8 * q); t.visible = q < 0.98; }
        });
        W3H.pop(mark, c.in(ta + 0.15, 0.4, Ease.outBack, null)); mark.rotation.y = Math.sin(c.t * 2) * 0.3;
        if (verdict) W3H.pop(verdict, c.in(ta + 0.3, 0.45, Ease.outBack, 'impact'));
      },
    };
  };

  /* ---------- chat: 3D speech bubbles */
  S.chat = (w, b, d) => {
    const g = group(), P = w.P;
    const bubble = (s, right, col) => {
      const lines = W3H.lines(s, 22, 3), bb = group(), lh = 0.44;
      const ww = Math.min(6.4, Math.max(2.4, Math.max(...lines.map(l => l.length)) * 0.26 + 0.9)), hh = lines.length * lh * 1.45 + 0.7;
      bb.add(slab(w, ww, hh, col, 0.3));
      const tail = mk(new (T().ConeGeometry)(0.25, 0.55, 12), w.M.get(col)); tail.position.set(right ? ww / 2 - 0.5 : -ww / 2 + 0.5, -hh / 2 - 0.15, 0); tail.rotation.z = right ? -0.5 : 0.5; bb.add(tail);
      lines.forEach((ln, i) => { const m = onSlab(w, ln, lh, col); m.position.set(0, ((lines.length - 1) / 2 - i) * lh * 1.45, 0.2); if (m.userData.w > ww - 0.6) m.scale.multiplyScalar((ww - 0.6) / m.userData.w); bb.add(W3H.base(m)); });
      bb.userData.ww = ww; bb.userData.hh = hh; return bb;
    };
    const ub = bubble(d.user || '', true, P.a2); ub.position.set(3.6 - ub.userData.ww / 2, 2.3, 0); g.add(W3H.base(ub));
    const ab = bubble(d.ai || '', false, W3.shade(P.a1, -0.15).getStyle()); ab.position.set(-3.6 + ab.userData.ww / 2, 2.3 - ub.userData.hh / 2 - 0.7 - ab.userData.hh / 2, 0); g.add(W3H.base(ab));
    const dots = group(); [-0.35, 0, 0.35].forEach(x => dots.add(mk(new (T().SphereGeometry)(0.12, 16, 8), w.M.get('#ffffff'), x, 0, 0.3)));
    dots.position.copy(ab.position); g.add(dots);
    const bot = W3.obj('robot', w.M, P, 1.4); bot.position.set(-3.4, ab.position.y + ab.userData.hh / 2 + 0.2, -1); g.add(W3H.base(bot));
    const verdict = d.verdict ? label(w, String(d.verdict), 0.5, P.light ? '#ffffff' : P.ink, d.good === false ? '#ef4444' : '#22c55e') : null;
    if (verdict) { verdict.position.set(0, ab.position.y - ab.userData.hh / 2 - 0.9, 0.5); g.add(W3H.base(verdict)); }
    return {
      root: g, r: 4.3, flatText: true,
      update(c) {
        W3H.rise(ub, c.in(0.1, 0.45, Ease.outBack, 'pop'));
        const ta = c.cue(d.cue, 1.2);
        dots.visible = c.t > 0.6 && c.t < ta;
        dots.children.forEach((s, i) => { s.position.y = Math.abs(Math.sin(c.t * 7 + i)) * 0.15; });
        W3H.rise(ab, c.in(ta, 0.45, Ease.outBack, 'pop'));
        W3H.pop(bot, c.in(0.5, 0.5, Ease.outBack, null)); bot.rotation.y = Math.sin(c.t * 1.5) * 0.35;
        if (verdict) W3H.pop(verdict, c.in(ta + 0.6, 0.4, Ease.outBack, 'stamp'));
      },
    };
  };

  /* ---------- lock: a padlock that snaps shut (or open); plain text turns into cipher */
  S.lock = (w, b, d) => {
    const g = group(), P = w.P;
    const lk = W3.obj(d.unlock ? 'unlock' : 'lock', w.M, P, 3.4); lk.position.y = 0.2; g.add(W3H.base(lk));
    const sh = lk.getObjectByName('shackle');
    const plain = d.plain ? label(w, String(d.plain), 0.5, P.txt, W3.shade(P.floor, 0.25).getStyle()) : null;
    if (plain) { plain.position.set(0, 2.9, 0.4); if (plain.userData.w > 7) plain.scale.multiplyScalar(7 / plain.userData.w); g.add(W3H.base(plain)); }
    const cipher = d.cipher ? label(w, String(d.cipher), 0.5, P.a3, W3.shade(P.floor, 0.1).getStyle()) : null;
    if (cipher) { cipher.position.set(0, -2.3, 0.6); if (cipher.userData.w > 7) cipher.scale.multiplyScalar(7 / cipher.userData.w); g.add(W3H.base(cipher)); }
    const lab = d.label ? text3(w, String(d.label), W3.fitH([String(d.label)], 0.62, 7.2, w.font), txtCol(w), P.a1, { depth: 0.14 }) : null;
    if (lab) { lab.position.set(0, -3.4, 0.2); g.add(W3H.base(lab)); }
    return {
      root: g, r: 4.2,
      update(c) {
        W3H.spin(lk, c.in(0, 0.7, Ease.outBack, 'whoosh_s'));
        lk.rotation.y += Math.sin(c.t * 1.1) * 0.25;
        const tl = c.cue(d.cue, Math.min(c.dur - 1, 1.3)), q = Ease.outBack(clamp((c.t - tl) / 0.4));
        c.mark(tl, 'stamp');
        if (sh) { const open = d.unlock ? q : 1 - q; sh.position.y = 0.2 + open * 0.35; sh.rotation.y = open * 0.9; }
        if (plain) W3H.pop(plain, c.in(0.3, 0.4, Ease.outBack, null));
        if (cipher) W3H.pop(cipher, c.in(tl + 0.15, 0.4, Ease.outBack, null));
        if (lab) W3H.rise(lab, c.in(0.6, 0.5, Ease.outCubic, null), -1);
      },
    };
  };

  /* ---------- device3d / phone / chip / globe: one hero object, big */
  const hero = (w, b, name, d, o = {}) => {
    const g = group(), P = w.P;
    let scr = null;
    if (o.screenText) scr = W3.canvasTex(256, 512, (x, ww, hh) => {
      const gr = x.createLinearGradient(0, 0, ww, hh); gr.addColorStop(0, P.a1); gr.addColorStop(1, P.a2);
      x.fillStyle = gr; x.fillRect(0, 0, ww, hh); x.fillStyle = '#ffffff'; x.textAlign = 'center';
      const words = W3H.lines(o.screenText, 8, 4); let sz = 52; x.font = `${sz}px "${w.font}"`;
      while (sz > 22 && words.some(l => x.measureText(l).width > ww - 30)) { sz -= 2; x.font = `${sz}px "${w.font}"`; }
      words.forEach((l, i) => x.fillText(l, ww / 2, hh / 2 + (i - (words.length - 1) / 2) * sz * 1.15 + sz * 0.35));
    });
    const ob = W3.obj(name, w.M, P, o.size || 4.6, { screen: scr }); ob.position.y = 0.2; g.add(W3H.base(ob));
    const lab = d.label ? text3(w, String(d.label), W3.fitH(W3H.lines(d.label, 16, 1), 0.66, 7.2, w.font), txtCol(w), P.a1, { depth: 0.14 }) : null;
    if (lab) { lab.position.set(0, 3.2, 0.3); g.add(W3H.base(lab)); }
    const sub = d.sub ? label(w, d.sub, 0.42, P.txt) : null;
    if (sub) { sub.position.set(0, -3.0, 0.5); if (sub.userData.w > 7.4) sub.scale.multiplyScalar(7.4 / sub.userData.w); g.add(W3H.base(sub)); }
    const orbit = group(); const r = rng(b.seed || 9);
    (o.orbiters || []).forEach((nm, i) => { const s = W3.obj(nm, w.M, P, 0.9); s.userData.a = i * TAU / Math.max(1, o.orbiters.length); orbit.add(s); });
    g.add(orbit);
    return {
      root: g, r: 4.2,
      update(c) {
        W3H.spin(ob, c.in(0, 0.8, Ease.outBack, 'whoosh_s'));
        ob.rotation.y += (o.turn ?? 0.35) * Math.sin(c.t * 0.9) + (o.spinRate || 0) * c.t;
        if (lab) W3H.pop(lab, c.in(0.3, 0.45, Ease.outBack, 'pop'));
        if (sub) W3H.rise(sub, c.in(c.cue(d.cue, 0.8), 0.5, Ease.outCubic, null), -0.8);
        orbit.children.forEach(s => { const a = s.userData.a + c.t * 0.8; s.position.set(Math.cos(a) * 3.2, Math.sin(a * 2) * 0.6 + 0.3, Math.sin(a) * 1.8); s.rotation.y = c.t; s.visible = c.t > 0.5; });
      },
    };
  };
  S.device3d = (w, b, d) => hero(w, b, { laptop: 'laptop', watch: 'clock', tablet: 'phone' }[d.device] || 'phone', d, { screenText: d.screen, orbiters: [] });
  S.chip = (w, b, d) => hero(w, b, 'chip', { label: d.label || d.core, sub: d.sub }, { orbiters: ['bolt', 'sparkle'], turn: 0.25 });
  S.globe3d = (w, b, d) => hero(w, b, 'globe', d, { orbiters: ['pin', 'satellite', 'pin'], spinRate: 0.4, turn: 0 });
  S.globe = S.globe3d;
  S.map = (w, b, d) => hero(w, b, 'globe', { label: d.title || d.label, sub: (d.places || []).map(p => p.name).join(' · ') }, { orbiters: ['pin', 'pin', 'pin'], spinRate: 0.35, turn: 0 });
  S.route = (w, b, d) => hero(w, b, 'globe', { label: d.label || `${d.from || ''} → ${d.to || ''}`, sub: `${d.from || ''} → ${d.to || ''}` }, { orbiters: ['rocket', 'pin'], spinRate: 0.35, turn: 0 });
  S.wave = (w, b, d) => hero(w, b, 'speaker', d, { orbiters: ['signal'] });

  /* ---------- bars / bars3d / race / scale: 3D bars that grow */
  const bars = (w, b, d, items) => {
    const g = group(), P = w.P, n = Math.min(5, items.length);
    const head = heading(w, g, d.title, 3.7);
    const vals = items.slice(0, n).map(it => Math.max(0, Number(it.value) || (parseNum(String(it.display || it.value || '')) || { n: 0 }).n || 0));
    const mx = Math.max(1e-9, ...vals), bw = Math.min(1.3, 6.4 / n - 0.3);
    const cols = [P.a1, P.a2, P.a3, W3.shade(P.a1, 0.3).getStyle(), W3.shade(P.a2, 0.3).getStyle()];
    const list = items.slice(0, n).map((it, i) => {
      const x = (i - (n - 1) / 2) * (bw + 0.35), hgt = 0.25 + 4.6 * vals[i] / mx;
      const bar = mk(W3.rbox(bw, 1, bw, Math.min(0.12, bw * 0.15)), w.M.get(cols[i % cols.length])); bar.position.set(x, -2.2, 0); g.add(bar);
      const val = text3(w, String(it.display || it.value || ''), Math.min(0.5, bw * 0.4), txtCol(w), cols[i % cols.length], { depth: 0.1 }); g.add(W3H.base(val));
      const lab = label(w, String(it.label || ''), 0.34, P.txt); lab.position.set(x, -2.65, 0.5); if (lab.userData.w > bw + 0.3) lab.scale.multiplyScalar((bw + 0.3) / lab.userData.w); g.add(W3H.base(lab));
      return { bar, val, lab, hgt, x, it };
    });
    const note = d.note ? label(w, d.note, 0.4, P.a3) : null; if (note) { note.position.set(0, -3.4, 0.5); if (note.userData.w > 7.4) note.scale.multiplyScalar(7.4 / note.userData.w); g.add(W3H.base(note)); }
    return {
      root: g, r: 4.3,
      update(c) {
        if (head) W3H.pop(head, c.in(0, 0.4, Ease.outBack, null));
        list.forEach((L, i) => {
          const t0 = slotT(c, L.it, i, n, 0.25), q = Ease.outCubic(c.in(t0, 0.8, Ease.lin, 'rise'));
          const hh = Math.max(0.02, L.hgt * q);
          L.bar.scale.set(1, hh, 1); L.bar.position.set(L.x, -2.2 + hh / 2, 0);
          L.val.position.set(L.x, -2.2 + hh + 0.4, 0.2); L.val.visible = q > 0.6; W3H.pop(L.lab, c.in(t0, 0.3, Ease.outBack, null)); L.lab.position.set(L.x, -2.65, 0.5);
        });
        if (note) W3H.rise(note, c.in(Math.min(c.dur - 0.9, 0.6 + n * 0.4), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };
  S.bars = (w, b, d) => bars(w, b, d, d.items || []);
  S.bars3d = S.bars;
  S.scale = S.bars;
  S.race = (w, b, d) => bars(w, b, d, (d.items || []).map(it => ({ label: it.label, value: (it.values || [])[Math.max(0, (it.values || []).length - 1)], display: String((it.values || []).slice(-1)[0] ?? '') + (d.unit ? ` ${d.unit}` : '') })));
  S.donut = (w, b, d) => bars(w, b, { title: d.title, note: d.center }, d.items || []);

  /* ---------- ring / meter: a ring that sweeps round, the value in the middle */
  const ring = (w, b, d, frac, value, o = {}) => {
    const g = group(), P = w.P;
    const track = mk(new (T().TorusGeometry)(2.6, 0.28, 16, 96), w.M.get(W3.shade(P.floor, 0.25).getStyle(), 'dark')); g.add(track);
    const arc = mk(new (T().TorusGeometry)(2.6, 0.32, 16, 96, 0.001), w.M.get(P.a1, 'glow')); arc.rotation.z = Math.PI / 2; g.add(arc);
    const v = text3(w, value, W3.fitH([value], 1.25, 3.6, w.font), txtCol(w), P.a1); g.add(W3H.base(v));
    const kick = d.kicker || d.label ? label(w, String(d.kicker || d.label), 0.45, P.light ? '#ffffff' : P.ink, P.a2) : null;
    if (kick) { kick.position.set(0, 3.5, 0.3); g.add(W3H.base(kick)); }
    const sub = d.sub || (o.zones ? o.zones.join(' · ') : '') ? label(w, d.sub || o.zones.join(' · '), 0.4, P.txt) : null;
    if (sub) { sub.position.set(0, -3.5, 0.3); if (sub.userData.w > 7.4) sub.scale.multiplyScalar(7.4 / sub.userData.w); g.add(W3H.base(sub)); }
    let last = -1;
    return {
      root: g, r: 4.2,
      update(c) {
        W3H.pop(track, c.in(0, 0.45, Ease.outBack, 'pop'));
        const t0 = c.cue(d.cue, 0.35), q = Ease.outCubic(clamp((c.t - t0) / 1.1));
        c.mark(t0, 'rise');
        const a = Math.max(0.001, TAU * frac * q);
        if (Math.abs(a - last) > 0.02) { arc.geometry.dispose(); arc.geometry = new (T().TorusGeometry)(2.6, 0.32, 16, 96, a); last = a; }
        arc.scale.set(-1, 1, 1);
        W3H.pop(v, c.in(t0 + 0.2, 0.5, Ease.outBack, null));
        if (kick) W3H.pop(kick, c.in(0.1, 0.4, Ease.outBack, null));
        if (sub) W3H.rise(sub, c.in(t0 + 0.6, 0.5, Ease.outCubic, null), -0.8);
        g.rotation.y = Math.sin(c.t * 0.8) * 0.15;
      },
    };
  };
  S.ring = (w, b, d) => { const s = Number(d.sweep); const f = s > 0 && s <= 1 ? s : s > 1 && s <= 100 ? s / 100 : ((parseNum(String(d.value || '')) || { n: 70 }).n % 101) / 100 || 0.7; return ring(w, b, d, f, String(d.value || '')); };
  S.meter = (w, b, d) => { const v = Number(d.value); const f = v > 1 ? clamp(v / 100) : clamp(v || 0.6); return ring(w, b, { label: d.label, cue: d.cue }, f, String(d.display || d.value || ''), { zones: d.zones || [] }); };

  /* ---------- timeline / line: a glowing path with milestones */
  S.timeline = (w, b, d) => {
    const g = group(), P = w.P, parts = (d.parts || []).slice(0, 4), n = Math.max(1, parts.length);
    const pts = Array.from({ length: 24 }, (_, i) => V3(-3.6 + 7.2 * i / 23, Math.sin(i / 23 * Math.PI * 1.3) * 0.8 - 0.4, Math.cos(i / 23 * Math.PI) * 0.8));
    const curve = new (T().CatmullRomCurve3)(pts);
    const tube = mk(new (T().TubeGeometry)(curve, 80, 0.09, 8, false), w.M.get(P.glow, 'glow')); g.add(tube);
    const total = tube.geometry.index.count;
    const marks = parts.map((p, i) => {
      const u = n === 1 ? 0.5 : i / (n - 1) * 0.9 + 0.05, at = curve.getPoint(u);
      const m = group(); m.add(mk(new (T().SphereGeometry)(0.28, 24, 12), w.M.get(p.accent ? P.a3 : P.a1, 'glow')));
      const lb = label(w, String(p.text || ''), 0.4, P.txt, W3.shade(P.floor, 0.2).getStyle()); lb.position.set(0, i % 2 ? -0.8 : 0.85, 0.3); if (lb.userData.w > 2.6) lb.scale.multiplyScalar(2.6 / lb.userData.w); m.add(W3H.base(lb));
      m.position.copy(at); g.add(W3H.base(m)); return { m, u, p };
    });
    const side = (s, x) => { if (!s || !(s.label || s.value)) return null; const lb = label(w, `${s.label || ''} ${s.value || ''}`.trim(), 0.4, P.light ? '#ffffff' : P.ink, P.a2); lb.position.set(x, 2.6, 0.4); if (lb.userData.w > 3.4) lb.scale.multiplyScalar(3.4 / lb.userData.w); g.add(W3H.base(lb)); return lb; };
    const L = side(d.left, -2), R = side(d.right, 2);
    const note = d.note ? label(w, d.note, 0.4, P.a3) : null; if (note) { note.position.set(0, -2.9, 0.4); if (note.userData.w > 7.4) note.scale.multiplyScalar(7.4 / note.userData.w); g.add(W3H.base(note)); }
    return {
      root: g, r: 4.2,
      update(c) {
        const q = clamp(c.t / Math.max(1.2, c.dur * 0.7));
        tube.geometry.setDrawRange(0, Math.floor(total * q / 3) * 3);
        c.mark(0.05, 'rise');
        marks.forEach((mk2, i) => W3H.pop(mk2.m, c.in(Math.max(0.1, mk2.u * Math.max(1.2, c.dur * 0.7)), 0.4, Ease.outBack, 'pop')));
        if (L) W3H.pop(L, c.in(0.2, 0.4, Ease.outBack, null)); if (R) W3H.pop(R, c.in(0.5, 0.4, Ease.outBack, null));
        if (note) W3H.rise(note, c.in(Math.min(c.dur - 0.9, 1.4), 0.5, Ease.outCubic, null), -0.8);
      },
    };
  };
  S.line = (w, b, d) => S.timeline(w, b, { parts: (d.points || []).slice(-4).map(p => ({ text: `${p.x}: ${p.y}` })), note: d.label || d.display, left: { label: d.title || '' } });

  /* ---------- dominoes / collapse / pile: things that fall */
  S.dominoes = (w, b, d) => {
    const g = group(), P = w.P, items = (d.items || []).slice(0, 5), n = Math.max(1, items.length);
    const ds = items.map((it, i) => {
      const dm = group(); const x = (i - (n - 1) / 2) * 1.5;
      const dc = i % 2 ? P.a1 : P.a2;
      dm.add(mk(W3.rbox(0.9, 2.6, 0.35, 0.08), w.M.get(dc)).translateY(1.3));
      const lb = onSlab(w, String(it), 0.32, dc); lb.position.set(0, 1.3, 0.2); lb.rotation.z = Math.PI / 2; if (lb.userData.w > 2.3) lb.scale.multiplyScalar(2.3 / lb.userData.w); dm.add(W3H.base(lb));
      dm.position.set(x - 0.45, -2.4, 0); g.add(W3H.base(dm)); return dm;
    });
    const rs = String(d.result || '').toUpperCase();
    const res = rs ? text3(w, rs, W3.fitH([rs], 1.25, 7, w.font), P.a3, P.a2) : null;
    if (res) { res.position.set(0, 2.2, 0.3); g.add(W3H.base(res)); }
    return {
      root: g, r: 4.2,
      update(c) {
        ds.forEach((dm, i) => W3H.pop(dm, c.in(0.08 * i, 0.35, Ease.outBack, i === 0 ? 'pop' : null)));
        const t0 = c.cue(d.cue, Math.min(c.dur - 1.6, 1.0));
        ds.forEach((dm, i) => { const ti = t0 + i * 0.18, q = clamp((c.t - ti) / 0.35); c.mark(ti, 'hit'); dm.rotation.z = -Ease.inQuad(q) * (i === ds.length - 1 ? 1.5 : 1.15); });
        if (res) W3H.pop(res, c.in(t0 + ds.length * 0.18 + 0.15, 0.45, Ease.outBack, 'impact'));
      },
    };
  };
  S.collapse = (w, b, d) => {
    const g = group(), P = w.P, blocks = (d.blocks || []).slice(0, 5), n = Math.max(1, blocks.length), r = rng(b.seed || 5);
    const bs = blocks.map((s, i) => { const m = group(); m.add(slab(w, 3.4, 0.8, i % 2 ? P.a1 : P.a2, 0.9)); const lb = onSlab(w, String(s), 0.36, i % 2 ? P.a1 : P.a2); lb.position.z = 0.48; if (lb.userData.w > 3.0) lb.scale.multiplyScalar(3.0 / lb.userData.w); m.add(W3H.base(lb));
      m.position.set((r() - 0.5) * 0.3, -2.4 + i * 0.85, 0); m.userData.v = V3((r() - 0.5) * 6, 2 + r() * 3, (r() - 0.2) * 4); m.userData.w = (r() - 0.5) * 6; g.add(W3H.base(m)); return m; });
    const title = d.title ? heading(w, g, d.title, 3.7) : null;
    const res = d.result ? label(w, String(d.result), 0.5, P.light ? '#ffffff' : P.ink, P.a3) : null; if (res) { res.position.set(0, -3.4, 0.8); g.add(W3H.base(res)); }
    return {
      root: g, r: 4.2,
      update(c) {
        if (title) W3H.pop(title, c.in(0, 0.4, Ease.outBack, null));
        bs.forEach((m, i) => W3H.drop(m, c.in(0.1 + i * 0.12, 0.6, Ease.lin, 'hit')));
        const t0 = c.cue(d.cue, Math.min(c.dur - 1.3, 1.4)), dt = c.t - t0;
        c.mark(t0, 'impact');
        if (dt > 0) bs.forEach(m => { const v = m.userData.v; m.position.x += v.x * dt; m.position.y += v.y * dt - 4.9 * dt * dt; m.position.z += v.z * dt; m.rotation.z += m.userData.w * dt; m.rotation.x += m.userData.w * 0.5 * dt; });
        if (res) W3H.pop(res, c.in(t0 + 0.5, 0.4, Ease.outBack, 'stamp'));
      },
    };
  };
  S.pile = (w, b, d) => {
    const g = group(), P = w.P, count = clamp(Number(d.count) || 12, 4, 24), r = rng(b.seed || 6);
    const coins = Array.from({ length: count }, (_, i) => { const o = W3.obj(W3.OBJ.guess(d.item || '', 'coin'), w.M, P, 1.1); const row = Math.floor(i / 5), col = i % 5; o.position.set((col - 2) * 1.1 + (r() - 0.5) * 0.2, -2.6 + row * 0.75, (r() - 0.5) * 0.6); o.rotation.set(r() * 0.4, r() * 6, r() * 0.4); g.add(W3H.base(o)); return o; });
    const disp = text3(w, String(d.display || count), W3.fitH([String(d.display || count)], 1.3, 6, w.font), txtCol(w), P.a1); disp.position.set(0, 2.2, 0.3); g.add(W3H.base(disp));
    const lab = d.label || d.title ? label(w, String(d.label || d.title), 0.45, P.txt) : null; if (lab) { lab.position.set(0, 3.4, 0.3); g.add(W3H.base(lab)); }
    return {
      root: g, r: 4.2,
      update(c) {
        coins.forEach((o, i) => W3H.drop(o, c.in(0.15 + i * 0.07, 0.55, Ease.lin, i % 3 === 0 ? 'count' : null), 6));
        W3H.pop(disp, c.in(0.3 + count * 0.07, 0.5, Ease.outBack, 'impact'));
        if (lab) W3H.pop(lab, c.in(0.1, 0.4, Ease.outBack, null));
      },
    };
  };

  /* ---------- screen: any other card plays on a 3D device (its 2D scene is the screen) */
  S.screen = (w, b, d) => {
    const g = group(), P = w.P;
    const kind = w.cfg.screen || 'phone';
    const cw = 432, ch = 768;
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const tex = new (T().CanvasTexture)(cv); tex.colorSpace = T().SRGBColorSpace; tex.anisotropy = 4;
    const scrW = 4.1, scrH = scrW * 16 / 9;
    const dev = group();
    const bez = kind === 'holo' ? 0.12 : 0.22;
    if (kind !== 'holo') dev.add(mk(W3.rbox(scrW + bez * 2, scrH + bez * 2, 0.34, 0.42), w.M.get('#151923', 'dark')));
    else dev.add(mk(W3.rbox(scrW + bez * 2, scrH + bez * 2, 0.08, 0.2), w.M.get(P.a1, 'glass', { opacity: 0.25 })));
    const screen = mk(new (T().PlaneGeometry)(scrW, scrH), new (T().MeshBasicMaterial)({ map: tex, toneMapped: false })); screen.position.z = kind === 'holo' ? 0.06 : 0.18; dev.add(screen);
    if (kind === 'phone') { const cam = mk(new (T().CylinderGeometry)(0.07, 0.07, 0.04, 16), w.M.get('#05070b', 'dark'), 0, scrH / 2 + bez * 0.55, 0.18); cam.rotation.x = Math.PI / 2; dev.add(cam); }
    if (kind === 'kiosk') { dev.add(mk(new (T().CylinderGeometry)(0.25, 0.4, 3, 24), w.M.get('#c8ced8', 'metal'), 0, -scrH / 2 - 1.5, -0.2)); }
    g.add(W3H.base(dev));
    const props = [];
    const guess = [];
    const txt = JSON.stringify(d).toLowerCase();
    for (const [re, nm] of W3.OBJ.KEYWORDS) if (re.test(txt) && !guess.includes(nm)) guess.push(nm);
    (guess.length ? guess : ['sparkle', 'bolt']).slice(0, 2).forEach((nm, i) => { const o = W3.obj(nm, w.M, P, 1.6); o.position.set(i ? 3.3 : -3.3, i ? -1.8 : 2.0, -0.6); g.add(W3H.base(o)); props.push(o); });
    const scrLayer = layer(W, H);
    /* scale so the screen device fits the band */
    g.scale.setScalar(Math.min(1, 7.6 / (scrH + 0.5)));
    W3H.base(g);
    const k = b.index;
    return {
      root: g, r: 4.3, size: 8.6, shadow: kind !== 'holo',
      screen: {
        mesh: screen, w: scrW, h: scrH,
        audit(world, t) {
          const THREE = window.THREE, out = [];
          screen.updateMatrixWorld(true);
          const corner = (u, v) => { const p = new THREE.Vector3((u - 0.5) * scrW, (0.5 - v) * scrH, 0).applyMatrix4(screen.matrixWorld).project(world.cam); return [(p.x + 1) / 2 * W, (1 - p.y) / 2 * H]; };
          const C = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
          const map = (x, y) => { const u = x / W, v = y / H, top = [lerp(C[0][0], C[1][0], u), lerp(C[0][1], C[1][1], u)], bot = [lerp(C[3][0], C[2][0], u), lerp(C[3][1], C[2][1], u)]; return [lerp(top[0], bot[0], v), lerp(top[1], bot[1], v)]; };
          for (const r of AUDIT.rec) {
            if (r.canvas !== scrLayer.c) continue;
            const pts = r.pts.map(([x, y]) => map(x, y)), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
            const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            const sc = (box[3] - box[1]) / Math.max(1, Math.max(...r.pts.map(p => p[1])) - Math.min(...r.pts.map(p => p[1])));
            out.push({ s: r.s, box, size: r.size * sc, color: r.kind === 'fill' ? r.color : null, alpha: r.alpha, layer: 'scene', outlined: r.kind === 'stroke', shadow: r.shadow, w3d: true });
          }
          return out;
        },
      },
      update(c) {
        enter(w, dev, c.in(0, 0.6, Ease.outBack, 'whoosh_s'));
        dev.rotation.y += Math.sin(c.t * 0.7) * 0.12;
        props.forEach((o, i) => { W3H.pop(o, c.in(0.4 + i * 0.2, 0.5, Ease.outBack, null)); o.rotation.y += c.t * (i ? -0.7 : 0.7); o.position.y = o.userData.p0.y + Math.sin(c.t * 1.6 + i) * 0.2; });
        if (c.rec) { const fn = SCENES[d.type] || SCENES.title; try { fn(new SceneCtx(w.E, b, c.t - c.off, scrLayer.g), d); } catch (e) { /* sounds only */ } return; }
        /* the card's own 2D scene, drawn into the screen */
        const gg = scrLayer.g; gg.reset();
        const gr = gg.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, w.E.th.bg1); gr.addColorStop(1, w.E.th.bg2); gg.fillStyle = gr; gg.fillRect(0, 0, W, H);
        gg.save(); gg.translate(0, -120); gg.translate(W / 2, H / 2); gg.scale(1.18, 1.18); gg.translate(-W / 2, -H / 2);
        try { const fn = SCENES[d.type] || SCENES.title; fn(new SceneCtx(w.E, b, Math.max(0, c.rawT), gg), d); } catch (e) { /* a broken 2D scene leaves the screen plain */ }
        gg.restore();
        const sg = cv.getContext('2d'); sg.drawImage(scrLayer.c, 0, 0, cw, ch);
        tex.needsUpdate = true;
      },
    };
  };
  /* shared with w3d_sets.js */
  W3.SH = { T, group, mk, V3, text3, label, onSlab, slab, enter, heading, pedestal, txtCol, faceMat, sideMat, slotT };
})();
