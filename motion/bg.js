'use strict';
/* Motion Engine v3 - living backgrounds: GLSL fragment shaders on a half-size WebGL2 canvas (a quarter
   for the raymarched one), a seeded Game of Life on the CPU, and a Canvas-2D fallback without WebGL.
   Every style is a pure function of time (Life re-simulates from its seed), so pages stay in step. */

const BG_STYLES = ['aurora', 'grid', 'bokeh', 'mesh', 'circuit', 'rays', 'dots', 'ink', 'cells', 'turing', 'gyroid', 'warp', 'matrix', 'life'];
const BG_HZ = { warp: 30, matrix: 20, ink: 20, gyroid: 15 };

const BG_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime, uSeed, uPulse, uInt; uniform int uStyle;
uniform vec3 uC1, uC2, uA, uB; uniform vec3 uSp[10]; uniform int uNs;
out vec4 o;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++){ v += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= .5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;                 // y = 1 at the top
  float asp = uRes.x / uRes.y;
  vec3 col = mix(uC2, uC1, smoothstep(0., 1., uv.y));
  float t = uTime;
  if (uStyle == 0) {            // aurora: slow ribbons of light
    vec2 p = vec2(uv.x * 1.3, uv.y * 2.2);
    float n = fbm(p * 1.4 + vec2(t * .05, -t * .07) + uSeed);
    float b1 = smoothstep(.42, .95, fbm(vec2(p.x * 1.2 + n * 1.6, p.y * .55 - t * .06) + uSeed * 1.3));
    float b2 = smoothstep(.52, 1., fbm(vec2(p.x * .8 - n, p.y * .8 + t * .04) + 7. + uSeed));
    col += uA * b1 * .30 * uInt + uB * b2 * .20 * uInt;
  } else if (uStyle == 1) {     // grid: neon floor running to a glowing horizon
    float hor = .40;
    if (uv.y < hor) {
      float d = hor - uv.y, z = .11 / d;
      float x = (uv.x - .5) * z * 2.4, zz = z + t * .9;
      vec2 gl = abs(fract(vec2(x, zz)) - .5);
      vec2 w = fwidth(vec2(x, zz)) * 1.4;
      float line = max(1. - smoothstep(0., w.x, gl.x), 1. - smoothstep(0., w.y, gl.y));
      float fade = smoothstep(0., .1, d) * exp(-z * .09);
      col += uA * line * .45 * fade * uInt;
    } else {
      float s = step(.9975, h21(floor(gl_FragCoord.xy / 2.) + uSeed)) * (.5 + .5 * sin(t * 2. + h21(floor(gl_FragCoord.xy)) * 6.28));
      col += vec3(s) * .5;
    }
    col += uA * exp(-abs(uv.y - hor) * 26.) * .30 * uInt;
  } else if (uStyle == 2) {     // bokeh: soft discs drifting up
    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      vec2 c = vec2(h21(vec2(fi, uSeed)), fract(h21(vec2(fi * 1.7, 3.1 + uSeed)) + t * (.012 + .02 * h21(vec2(fi, 9.)))));
      c.x += .04 * sin(t * .3 + fi);
      float r = mix(.05, .13, h21(vec2(fi, 5.)));
      vec2 d = (uv - c) * vec2(asp, 1.);
      float m = smoothstep(r, r * .7, length(d));
      col += mix(uA, uB, h21(vec2(fi, 2.))) * m * .075 * uInt;
    }
  } else if (uStyle == 3) {     // mesh: drifting colour fields
    vec2 p = uv * vec2(asp, 1.);
    float s = t * .12;
    vec2 a = vec2(.25 + .18 * sin(s * 1.1 + uSeed), .75 + .12 * cos(s * .9));
    vec2 b = vec2(.75 + .15 * cos(s * 1.3), .35 + .16 * sin(s * .8 + uSeed));
    vec2 c = vec2(.45 + .2 * sin(s * .7 + 2.), .15 + .1 * cos(s * 1.2));
    col += uA * exp(-dot(p - a * vec2(asp, 1.), p - a * vec2(asp, 1.)) * 7.) * .17 * uInt;
    col += uB * exp(-dot(p - b * vec2(asp, 1.), p - b * vec2(asp, 1.)) * 6.) * .13 * uInt;
    col += uC2 * exp(-dot(p - c * vec2(asp, 1.), p - c * vec2(asp, 1.)) * 5.) * .22;
  } else if (uStyle == 4) {     // circuit: traces with travelling pulses
    vec2 g = gl_FragCoord.xy / 30.; vec2 id = floor(g), f = fract(g);
    float r = h21(id + uSeed);
    float line = 0.;
    if (r < .32) line = 1. - smoothstep(.04, .09, abs(f.y - .5));
    else if (r < .56) line = 1. - smoothstep(.04, .09, abs(f.x - .5));
    else if (r < .62) line = 1. - smoothstep(.10, .16, length(f - .5));
    float ph = fract(h21(id * 1.31) * 5. + t * .45 * (.5 + h21(id + 3.)));
    float pulse = smoothstep(.9, 1., ph);
    col += uA * line * (.05 + .55 * pulse) * uInt * smoothstep(1.1, .2, abs(uv.y - .5) * 2.);
  } else if (uStyle == 5) {     // rays: light from above
    vec2 d = (uv - vec2(.5, 1.12)) * vec2(asp, 1.);
    float a = atan(d.y, d.x);
    float rays = pow(.5 + .5 * sin(a * 16. + t * .35 + fbm(vec2(a * 3., t * .1)) * 3.), 5.);
    col += mix(uA, uB, .3) * rays * smoothstep(1.35, 0., length(d)) * .24 * uInt;
  } else if (uStyle == 6) {     // dots: halftone wave
    vec2 g = gl_FragCoord.xy / 18.; vec2 f = fract(g) - .5; vec2 id = floor(g);
    float wv = .5 + .5 * sin(id.x * .23 + id.y * .17 - t * 1.1);
    float r = .05 + .26 * wv * smoothstep(.0, 1., 1. - uv.y);
    col += uA * smoothstep(r, r - .07, length(f)) * .16 * uInt;
  } else if (uStyle == 7) {     // ink: fluid swirls; every scene change drops a splat of colour
    vec2 p = uv * vec2(asp, 1.);
    vec2 w = vec2(fbm(p * 2.2 + vec2(0., t * .05) + uSeed), fbm(p * 2.2 + vec2(5.2, -t * .04) + uSeed));
    vec3 ic = vec3(0.);
    for (int i = 0; i < 10; i++) {
      if (i >= uNs) break;
      float age = t - uSp[i].x;
      if (age < 0. || age > 7.) continue;
      vec2 d = p - vec2(uSp[i].y * asp, uSp[i].z) + (w - .5) * (.3 + age * .1);
      float r = .07 + age * .085;
      ic += mix(uA, uB, fract(float(i) * .37)) * exp(-dot(d, d) / (r * r)) * exp(-age * .5) * smoothstep(0., .25, age);
    }
    float sw = fbm(p * 3. + (w - .5) * 2.5 + vec2(t * .03, 0.));
    col += mix(uA, uB, sw) * smoothstep(.45, .9, sw) * .11 * uInt + ic * .34 * uInt;
  } else if (uStyle == 8) {     // cells: drifting Voronoi cells with glowing borders
    vec2 p = uv * vec2(asp, 1.) * 5.5; vec2 ip = floor(p), fp = fract(p);
    float d1 = 9., d2 = 9.; vec2 id1 = vec2(0.);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y)); vec2 o2 = vec2(h21(ip + g + uSeed), h21(ip + g + 7.1 + uSeed));
      o2 = .5 + .42 * sin(t * .35 + 6.2831 * o2);
      float d = length(g + o2 - fp);
      if (d < d1) { d2 = d1; d1 = d; id1 = ip + g; } else if (d < d2) d2 = d;
    }
    float edge = 1. - smoothstep(.0, .06, d2 - d1), shade = h21(id1 + uSeed);
    col += uA * edge * .2 * uInt + mix(uA, uB, shade) * .05 * smoothstep(.6, 1., shade) * uInt;
  } else if (uStyle == 9) {     // turing: a reaction-diffusion style labyrinth, slowly shifting
    vec2 p = uv * vec2(asp, 1.) * 3.2;
    float n = fbm(p + vec2(t * .02, -t * .015) + uSeed);
    float v = sin(n * 34. + fbm(p * 2.1 + uSeed) * 6. - t * .25);
    float m = smoothstep(.1, .5, v) * smoothstep(1.1, .2, length(uv - vec2(.5, .55)) * 1.4);
    col += mix(uA, uB, n) * m * .13 * uInt;
  } else if (uStyle == 10) {    // gyroid: flying through a glowing lattice (raymarched)
    vec2 sp = (uv - .5) * vec2(asp, 1.) * 2.;
    vec3 ro = vec3(0., 0., t * .35 + uSeed), rd = normalize(vec3(sp, 1.6));
    float tt = 0., glw = 0.;
    for (int i = 0; i < 28; i++) {
      vec3 q = ro + rd * tt;
      float dd = abs(dot(sin(q * 2.2), cos(q.yzx * 2.2))) / 2.2 - .03;
      glw += .012 / (.02 + abs(dd));
      tt += max(dd * .8, .02);
      if (tt > 6.) break;
    }
    col += mix(uA, uB, .5 + .5 * sin(tt)) * min(glw * .05, 1.) * .45 * uInt * exp(-tt * .18);
  } else if (uStyle == 11) {    // warp: hyperspace streaks from the centre
    vec2 d = (uv - vec2(.5, .6)) * vec2(asp, 1.); float r = length(d), a = atan(d.y, d.x);
    for (int L = 0; L < 3; L++) {
      float N = 70. + float(L) * 40., sec = floor((a + 3.14159) / 6.28318 * N);
      float ca = (sec + .5) / N * 6.28318 - 3.14159;
      float rs = fract(h21(vec2(sec, float(L) + uSeed)) + t * (.10 + .04 * float(L)));
      rs = rs * rs * 1.3;
      float len = .02 + rs * .25, on = step(.35, h21(vec2(sec * 1.3, float(L))));
      float s = smoothstep(.004 + .004 * rs, 0., abs(sin(a - ca)) * r) * smoothstep(rs - len, rs, r) * step(r, rs) * on;
      col += mix(uA, vec3(1.), .45) * s * (.22 + .3 * rs) * uInt;
    }
    col += uA * exp(-r * 6.) * .1 * uInt;
  } else {                      // matrix: falling columns of glyph blocks
    vec2 cell = vec2(18., 24.), g = floor(gl_FragCoord.xy / cell), f = fract(gl_FragCoord.xy / cell);
    float spd = .25 + .6 * h21(vec2(g.x, uSeed));
    float head = fract(h21(vec2(g.x, 3.1)) - t * spd * .12), y = g.y / (uRes.y / cell.y);
    float dist = fract(y - head), br = exp(-dist * 7.) * step(dist, .6);
    vec2 bb = floor(f * vec2(3., 4.));
    float bit = step(.42, h21(g * 1.31 + bb * 7.7 + floor(t * 5. + h21(g) * 9.)));
    float inside = step(.14, f.x) * step(f.x, .86) * step(.1, f.y) * step(f.y, .9);
    col += mix(uA, vec3(1.), step(dist, .02) * .7) * bit * inside * br * .3 * uInt;
  }
  col += uA * uPulse * .06;
  float v = length((uv - .5) * vec2(1., 1.25));
  col *= mix(.78, 1., smoothstep(.85, .25, v));
  o = vec4(col, 1.);
}`;

class Background {
  constructor(theme, style, seed, splats = []) {
    this.theme = theme; this.style = BG_STYLES.includes(style) ? style : 'aurora'; this.seed = seed;
    this.hz = BG_HZ[this.style] || 15;
    this.w = this.style === 'gyroid' ? 270 : 540; this.h = this.style === 'gyroid' ? 480 : 960;
    /* splats: where and when the ink style drops colour (one per scene change) */
    this.sp = new Float32Array(30);
    splats.slice(0, 10).forEach((t0, i) => this.sp.set([t0, 0.2 + 0.6 * hash01(i, seed % 89), 0.3 + 0.45 * hash01(i + 5, seed % 83)], i * 3));
    this.ns = Math.min(10, splats.length);
    this.c = document.createElement('canvas'); this.c.width = this.w; this.c.height = this.h;
    this.gl = null;
    if (this.style === 'life') { this._fallback(); this._lifeInit(); return; }
    try { this.gl = this.c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false }); } catch (e) { this.gl = null; }
    if (this.gl) this._setup(); else this._fallback();
  }
  /* Conway's Game of Life on a 45 x 80 torus, seeded; new life is dropped in on a fixed schedule */
  _lifeInit() {
    this.gw = 45; this.gh = 80;
    const r = rng(this.seed + 5), n = this.gw * this.gh;
    this.l0 = new Uint8Array(n); for (let i = 0; i < n; i++) this.l0[i] = r() < 0.3 ? 1 : 0;
    this._lifeReset();
  }
  _lifeReset() { this.lgen = 0; this.lcur = this.l0.slice(); this.lprev = this.l0.slice(); }
  _lifeStep() {
    const gw = this.gw, gh = this.gh, a = this.lcur, b = new Uint8Array(a.length);
    let alive = 0;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) s += a[((y + dy + gh) % gh) * gw + ((x + dx + gw) % gw)];
      const v = s === 3 || (s === 2 && a[y * gw + x]) ? 1 : 0; b[y * gw + x] = v; alive += v;
    }
    this.lgen++;
    if (this.lgen % 24 === 0 || alive < 260) {        /* keep it alive: a seeded patch of new cells */
      const r = rng(this.seed * 31 + this.lgen), cx = Math.floor(r() * gw), cy = Math.floor(r() * gh);
      for (let k = 0; k < 40; k++) { const x = (cx + Math.floor(r() * 9) - 4 + gw) % gw, y = (cy + Math.floor(r() * 9) - 4 + gh) % gh; b[y * gw + x] = r() < 0.6 ? 1 : 0; }
    }
    this.lprev = a; this.lcur = b;
  }
  _life(t) {
    const gen = Math.floor(t * 4), fr = t * 4 - gen, th = this.theme, g = this.g2;
    if (gen < this.lgen) this._lifeReset();
    while (this.lgen < gen) this._lifeStep();
    const gr = g.createLinearGradient(0, 0, 0, this.h);
    gr.addColorStop(0, rgba(th.bg1)); gr.addColorStop(1, rgba(th.bg2));
    g.fillStyle = gr; g.fillRect(0, 0, this.w, this.h);
    const cw = this.w / this.gw, ch = this.h / this.gh, a = this.lcur, p = this.lprev, I = (th.bgIntensity ?? 1);
    g.fillStyle = th.accent;
    for (let i = 0; i < a.length; i++) {
      if (!a[i] && !p[i]) continue;
      const al = a[i] ? (p[i] ? 0.2 : 0.2 * Math.min(1, 0.3 + fr * 3)) : 0.12 * (1 - fr);
      g.globalAlpha = al * I;
      const x = (i % this.gw) * cw, y = Math.floor(i / this.gw) * ch;
      g.fillRect(x + 1.5, y + 1.5, cw - 3, ch - 3);
    }
    g.globalAlpha = 1;
    return this.c;
  }
  _setup() {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;
    try {
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, BG_FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      this.prog = prog;
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      this.u = {};
      for (const n of ['uRes', 'uTime', 'uSeed', 'uPulse', 'uInt', 'uStyle', 'uC1', 'uC2', 'uA', 'uB', 'uSp', 'uNs']) this.u[n] = gl.getUniformLocation(prog, n);
    } catch (e) {
      console.warn('background shader failed, using 2D fallback: ' + e.message);
      this.gl = null; this._fallback();
    }
  }
  _fallback() {
    this.c = document.createElement('canvas'); this.c.width = this.w; this.c.height = this.h;
    this.g2 = this.c.getContext('2d');
  }
  draw(t, pulse = 0) {
    const th = this.theme;
    if (this.style === 'life' && this.g2) return this._life(t);
    if (this.gl) {
      const gl = this.gl, u = this.u, f = c => hexRgb(c).map(v => v / 255);
      gl.viewport(0, 0, this.w, this.h); gl.useProgram(this.prog);
      gl.uniform2f(u.uRes, this.w, this.h); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSeed, (this.seed % 1000) / 97);
      gl.uniform1f(u.uPulse, pulse); gl.uniform1f(u.uInt, th.bgIntensity ?? 1);
      gl.uniform1i(u.uStyle, Math.max(0, BG_STYLES.indexOf(this.style)));
      gl.uniform3fv(u.uC1, f(th.bg1)); gl.uniform3fv(u.uC2, f(th.bg2)); gl.uniform3fv(u.uA, f(th.accent)); gl.uniform3fv(u.uB, f(th.accent2));
      gl.uniform3fv(u.uSp, this.sp); gl.uniform1i(u.uNs, this.ns);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return this.c;
    }
    const g = this.g2, gr = g.createLinearGradient(0, 0, 0, this.h);
    gr.addColorStop(0, rgba(th.bg1)); gr.addColorStop(1, rgba(th.bg2));
    g.fillStyle = gr; g.fillRect(0, 0, this.w, this.h);
    for (let i = 0; i < 5; i++) {
      const x = this.w * (0.2 + 0.6 * hash01(i, this.seed % 97)) + Math.sin(t * 0.3 + i) * 30;
      const y = this.h * (0.15 + 0.7 * hash01(i + 9, this.seed % 89)) + Math.cos(t * 0.25 + i) * 40;
      glow(g, x, y, 260, i % 2 ? th.accent : th.accent2, 0.10 + pulse * 0.05);
    }
    return this.c;
  }
}
