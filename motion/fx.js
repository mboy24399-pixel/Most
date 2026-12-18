'use strict';
/* Motion Engine v3 - finishing passes.
   GLTrans: shader transitions between two full frames (zoom-through, ink bleed, cube, page curl, morph,
   whip pan, RGB-split glitch, luma match). Looks: bloom, light leaks, colour grade, focus pulls.
   Everything is a pure function of time, so any frame can be rendered on its own page. */

const GL_TRANSITIONS = ['zoomblur', 'ink', 'cube', 'curl', 'morph', 'whip', 'rgbsplit', 'luma'];

const GLT_HEAD = `#version 300 es
precision highp float;
uniform sampler2D uA, uB; uniform float uQ, uDir, uSeed, uAsp; uniform vec2 uRes, uC; uniform vec3 uAcc, uBg;
out vec4 o;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++){ v += a * vn(p); p = p * 2.03 + 1.7; a *= .5; } return v; }
vec3 A(vec2 p){ return texture(uA, p).rgb; }
vec3 B(vec2 p){ return texture(uB, p).rgb; }
float ioc(float x){ return x < .5 ? 4. * x * x * x : 1. - pow(-2. * x + 2., 3.) / 2.; }
`;

const GLT_SRC = {
  /* zoom-through: A rushes past the camera around its main element, B settles out of the blur */
  zoomblur: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  float q = uQ, za = 1. + 2.4 * q * q * q, zb = 1. + 2.4 * pow(1. - q, 3.);
  float m = smoothstep(.42, .58, q), s = sin(3.14159 * q) * .24;
  vec3 col = vec3(0.);
  for (int i = 0; i < 10; i++) { float k = float(i) / 9.; vec2 d = (uv - uC) * (1. - s * k);
    col += mix(A(uC + d / za), B(uC + d / zb), m); }
  col = col / 10. + uAcc * .16 * exp(-pow((q - .5) / .07, 2.));
  o = vec4(col, 1.); }`,
  /* ink bleed: a noisy edge spreads from the centre, rimmed in the accent colour */
  ink: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (uv - uC) * vec2(uAsp, 1.);
  float n = fbm(uv * vec2(5. * uAsp, 5.) + uSeed);
  float v = length(p) * 1.05 + (n - .5) * .55;
  float e = mix(-.3, 1.45, ioc(uQ));
  float rev = 1. - smoothstep(e - .01, e + .01, v);
  float live = step(uQ, .985) * step(.015, uQ);
  float rim = exp(-pow((v - e) / .022, 2.)) * live;
  vec3 col = mix(A(uv), B(uv), rev);
  col *= 1. - .4 * exp(-pow((e - v - .045) / .05, 2.)) * rev * live;
  col = mix(col, uAcc, clamp(rim, 0., 1.) * .92);
  o = vec4(col, 1.); }`,
  /* cube: the frame turns like a box, B on the side face */
  cube: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  float th = 1.5707963 * ioc(uQ), D = 3.4, k = 1. / (D - 1.), pull = 1. + .42 * sin(3.14159 * uQ);
  vec2 s = (uv * 2. - 1.) * pull; s.x *= uDir;
  vec3 ro = vec3(0., 0., D), rd = vec3(s.x * k, s.y * k, -1.);
  vec3 nA = vec3(-sin(th), 0., cos(th)), nB = vec3(cos(th), 0., sin(th)), tB = vec3(sin(th), 0., -cos(th));
  vec3 col = uBg * (1. - .25 * length(uv - .5)); float best = 1e9;
  float dA = dot(nA, rd);
  if (dA < 0.) { float t = (1. - dot(nA, ro)) / dA; vec3 X = ro + t * rd; float u = dot(X, nB), v = X.y;
    if (t > 0. && abs(u) <= 1. && abs(v) <= 1.) { best = t; col = A(vec2(u * uDir * .5 + .5, v * .5 + .5)) * (.4 + .6 * cos(th)); } }
  float dB = dot(nB, rd);
  if (dB < 0.) { float t = (1. - dot(nB, ro)) / dB; vec3 X = ro + t * rd; float u = dot(X, tB), v = X.y;
    if (t > 0. && t < best && abs(u) <= 1. && abs(v) <= 1.) col = B(vec2(u * uDir * .5 + .5, v * .5 + .5)) * (.4 + .6 * sin(th)); }
  o = vec4(col, 1.); }`,
  /* page curl: A peels off from a corner, its pale back folding over, B underneath */
  curl: `void main(){ vec2 uv = gl_FragCoord.xy / uRes; vec2 P = vec2(uv.x * uAsp, uv.y);
  vec2 n = normalize(vec2(-uDir, .6));
  float d0 = dot(vec2(0.), n), d1 = dot(vec2(uAsp, 0.), n), d2 = dot(vec2(0., 1.), n), d3 = dot(vec2(uAsp, 1.), n);
  float c0 = min(min(d0, d1), min(d2, d3)), c1 = max(max(d0, d1), max(d2, d3));
  float f = mix(c0, c1, ioc(uQ)), s = dot(P, n);
  vec3 col;
  if (s < f) col = B(uv) * (1. - .5 * exp(-(f - s) * 14.));
  else {
    vec2 R = P - 2. * (s - f) * n;
    if (R.x >= 0. && R.x <= uAsp && R.y >= 0. && R.y <= 1.) {
      vec3 back = mix(A(vec2(R.x / uAsp, R.y)), vec3(.93, .93, .95), .62);
      col = back * (.7 + .3 * smoothstep(0., .3, s - f));
    } else col = A(uv) * (1. - .3 * exp(-(s - f) * 9.) * step(.01, uQ));
  }
  o = vec4(col, 1.); }`,
  /* morph: each frame melts along the other's colours */
  morph: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  vec3 a = A(uv), b = B(uv);
  vec2 oa = vec2(a.r + a.b, a.g + a.b) - 1., ob = vec2(b.r + b.b, b.g + b.b) - 1.;
  vec2 oc = mix(oa, ob, .5) * .3 * sin(3.14159 * uQ);
  float q = ioc(uQ);
  o = vec4(mix(A(uv + oc * q), B(uv - oc * (1. - q)), smoothstep(.15, .85, q)), 1.); }`,
  /* whip pan: the camera swings to the next frame with a heavy motion smear */
  whip: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  float e = ioc(uQ), bl = .34 * pow(sin(3.14159 * uQ), 1.4);
  vec3 col = vec3(0.);
  for (int i = 0; i < 14; i++) { float k = float(i) / 13. - .5;
    float x = uv.x + uDir * (e + k * bl);
    col += (x >= 0. && x < 1.) ? A(vec2(x, uv.y)) : B(vec2(fract(x), uv.y)); }
  o = vec4(col / 14., 1.); }`,
  /* RGB split: torn scanlines and colour fringes, switching scenes mid-glitch */
  rgbsplit: `void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  float s = sin(3.14159 * uQ), f = floor(uQ * 22.), row = floor(uv.y * 34.);
  float on = step(.5, h21(vec2(row, f + uSeed)));
  uv.x += (h21(vec2(row * 1.7, f)) - .5) * .2 * s * on;
  float ca = .02 * s;
  bool useB = uQ > .55 || (uQ > .3 && h21(vec2(row, f * 3.)) < (uQ - .3) * 3.);
  vec3 c = useB ? vec3(B(uv + vec2(ca, 0.)).r, B(uv).g, B(uv - vec2(ca, 0.)).b)
                : vec3(A(uv + vec2(ca, 0.)).r, A(uv).g, A(uv - vec2(ca, 0.)).b);
  o = vec4(c + uAcc * on * s * .1, 1.); }`,
  /* luma match: the brightest shapes of A turn into B first, then the rest follows */
  luma: `void main(){ vec2 uv = gl_FragCoord.xy / uRes; vec3 a = A(uv), b = B(uv);
  float l = dot(a, vec3(.299, .587, .114)) + (fbm(uv * 9. + uSeed) - .5) * .12;
  float th = mix(1.1, -.25, ioc(uQ));
  float m = smoothstep(th - .06, th + .06, l);
  float rim = exp(-pow((l - th) / .03, 2.)) * step(.02, uQ) * step(uQ, .98);
  o = vec4(mix(mix(a, b, m), uAcc, rim * .7), 1.); }`,
};

class GLTrans {
  constructor(w, h) {
    this.w = w; this.h = h; this.progs = {}; this.gl = null;
    this.c = document.createElement('canvas'); this.c.width = w; this.c.height = h;
    try { this.gl = this.c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false, premultipliedAlpha: false }); } catch (e) { this.gl = null; }
    if (!this.gl) return;
    try {
      const gl = this.gl;
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.tex = [0, 1].map(() => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      });
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      this.prog('zoomblur');
    } catch (e) { console.warn('GL transitions off: ' + e.message); this.gl = null; }
  }
  prog(type) {
    if (this.progs[type]) return this.progs[type];
    const gl = this.gl;
    const sh = (k, src) => {
      const s = gl.createShader(k); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${type}: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, GLT_HEAD + GLT_SRC[type]));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (const n of ['uA', 'uB', 'uQ', 'uDir', 'uSeed', 'uAsp', 'uRes', 'uC', 'uAcc', 'uBg']) u[n] = gl.getUniformLocation(p, n);
    return (this.progs[type] = { p, u });
  }
  /* A, B: full frames (canvases). o: {dir, seed, cx, cy (0..1, y down), acc, bg} */
  draw(type, A, B, q, o) {
    const gl = this.gl, P = this.prog(type), u = P.u, f = c => hexRgb(c).map(v => v / 255);
    gl.viewport(0, 0, this.w, this.h); gl.useProgram(P.p);
    [A, B].forEach((src, k) => {
      gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, this.tex[k]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    });
    gl.uniform1i(u.uA, 0); gl.uniform1i(u.uB, 1);
    gl.uniform1f(u.uQ, clamp(q)); gl.uniform1f(u.uDir, o.dir < 0 ? -1 : 1); gl.uniform1f(u.uSeed, o.seed || 0);
    gl.uniform1f(u.uAsp, this.w / this.h); gl.uniform2f(u.uRes, this.w, this.h);
    gl.uniform2f(u.uC, o.cx ?? 0.5, 1 - (o.cy ?? 0.4));
    gl.uniform3fv(u.uAcc, f(o.acc || '#ffffff')); gl.uniform3fv(u.uBg, f(o.bg || '#000000'));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return this.c;
  }
}

/* ---------- looks: bloom, light leaks, grade, focus pulls ---------- */
const LOOKS = {
  /* name: bloom strength, leak strength, grade tint (shadows, highlights) */
  clean: { bloom: 0.22, leaks: 0.25, grade: ['#0B1830', '#FFE6C8'], gradeA: 0.10 },
  neon: { bloom: 0.42, leaks: 0.35, grade: ['#140A30', '#9BE8FF'], gradeA: 0.14 },
  film: { bloom: 0.30, leaks: 0.55, grade: ['#10241F', '#FFC98A'], gradeA: 0.16 },
  warm: { bloom: 0.30, leaks: 0.45, grade: ['#24140C', '#FFD7A0'], gradeA: 0.14 },
  cold: { bloom: 0.34, leaks: 0.30, grade: ['#06182A', '#C8F0FF'], gradeA: 0.14 },
  punch: { bloom: 0.38, leaks: 0.40, grade: ['#1A0820', '#FFD0E8'], gradeA: 0.15 },
};

class Looks {
  constructor(th, look, seed, beats) {
    const base = LOOKS[(look && look.name) || 'clean'] || LOOKS.clean;
    this.cfg = { ...base, ...(look || {}) };
    this.th = th; this.seed = seed; this.beats = beats;
    this.s = layer(270, 480); this.b = layer(270, 480);
    /* the grade: cool shadows at the top-left, warm light at the bottom-right, applied as soft-light */
    const G = layer(270, 480), gg = G.g, gr = gg.createLinearGradient(0, 0, 270, 480);
    gr.addColorStop(0, this.cfg.grade[0]); gr.addColorStop(1, this.cfg.grade[1]);
    gg.fillStyle = gr; gg.fillRect(0, 0, 270, 480);
    this.grade = G.c;
    this.leakCols = [th.accent, th.accent2, '#FFB36B'];
  }
  /* bloom + light leaks on a quarter-size copy, screened back over the frame */
  glow(g, src, t, tr) {
    const c = this.cfg, s = this.s.g, b = this.b.g;
    if (c.bloom <= 0 && c.leaks <= 0) return;
    s.reset(); s.imageSmoothingQuality = 'low'; s.drawImage(src, 0, 0, 270, 480);
    b.reset(); b.filter = 'brightness(0.55) contrast(2.6) blur(5px)'; b.drawImage(this.s.c, 0, 0); b.filter = 'none';
    if (c.leaks > 0) {
      b.globalCompositeOperation = 'lighter';
      const k = Math.floor(t / 4.5), ph = (t / 4.5) - k;
      for (let i = 0; i < 2; i++) {
        const sx = hash01(k + i * 7, this.seed % 101), side = (k + i) % 2;
        const x = side ? 270 + 30 - ph * 60 : -30 + ph * 60, y = 480 * (0.15 + 0.7 * sx) + Math.sin(t * 0.3 + i) * 30;
        const a = c.leaks * 0.32 * Math.sin(Math.PI * ph) * (tr ? 1.6 : 1);
        glowRaw(b, x, y, 210, this.leakCols[(k + i) % 3], a);
      }
      b.globalCompositeOperation = 'source-over';
    }
    g.save(); g.globalCompositeOperation = 'screen'; g.globalAlpha = Math.min(1, c.bloom + 0.25);
    g.imageSmoothingQuality = 'low'; g.drawImage(this.b.c, 0, 0, W, H); g.restore();
  }
  gradePass(g) {
    if (!(this.cfg.gradeA > 0)) return;
    g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = this.cfg.gradeA;
    g.drawImage(this.grade, 0, 0, W, H); g.restore();
  }
}
/* a radial glow that ignores MEASURING (looks run after measuring) */
function glowRaw(g, x, y, r, color, a) {
  if (a <= 0.003) return;
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, rgba(color, a)); gr.addColorStop(0.5, rgba(color, a * 0.3)); gr.addColorStop(1, rgba(color, 0));
  g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
}
/* a cheap soft copy of a layer (quarter size, scaled back up) for focus pulls */
function softCopy(dst, src, amount) {
  const g = dst.small.g;
  g.reset(); g.imageSmoothingQuality = 'low';
  g.filter = `blur(${(2 + 6 * amount).toFixed(1)}px)`; g.drawImage(src, 0, 0, 270, 480); g.filter = 'none';
  return dst.small.c;
}
