'use strict';
/* Motion Engine v2 - animated backgrounds: GLSL fragment shaders on a half-size WebGL2 canvas,
   with a Canvas-2D fallback when WebGL is not available. */

const BG_STYLES = ['aurora', 'grid', 'bokeh', 'mesh', 'circuit', 'rays', 'dots'];

const BG_FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime, uSeed, uPulse, uInt; uniform int uStyle;
uniform vec3 uC1, uC2, uA, uB;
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
  } else {                      // dots: halftone wave
    vec2 g = gl_FragCoord.xy / 18.; vec2 f = fract(g) - .5; vec2 id = floor(g);
    float wv = .5 + .5 * sin(id.x * .23 + id.y * .17 - t * 1.1);
    float r = .05 + .26 * wv * smoothstep(.0, 1., 1. - uv.y);
    col += uA * smoothstep(r, r - .07, length(f)) * .16 * uInt;
  }
  col += uA * uPulse * .06;
  float v = length((uv - .5) * vec2(1., 1.25));
  col *= mix(.78, 1., smoothstep(.85, .25, v));
  o = vec4(col, 1.);
}`;

class Background {
  constructor(theme, style, seed) {
    this.theme = theme; this.style = style; this.seed = seed;
    this.w = 540; this.h = 960;
    this.c = document.createElement('canvas'); this.c.width = this.w; this.c.height = this.h;
    this.gl = null;
    try { this.gl = this.c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false }); } catch (e) { this.gl = null; }
    if (this.gl) this._setup(); else this._fallback();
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
      for (const n of ['uRes', 'uTime', 'uSeed', 'uPulse', 'uInt', 'uStyle', 'uC1', 'uC2', 'uA', 'uB']) this.u[n] = gl.getUniformLocation(prog, n);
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
    if (this.gl) {
      const gl = this.gl, u = this.u, f = c => hexRgb(c).map(v => v / 255);
      gl.viewport(0, 0, this.w, this.h); gl.useProgram(this.prog);
      gl.uniform2f(u.uRes, this.w, this.h); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSeed, (this.seed % 1000) / 97);
      gl.uniform1f(u.uPulse, pulse); gl.uniform1f(u.uInt, th.bgIntensity ?? 1);
      gl.uniform1i(u.uStyle, Math.max(0, BG_STYLES.indexOf(this.style)));
      gl.uniform3fv(u.uC1, f(th.bg1)); gl.uniform3fv(u.uC2, f(th.bg2)); gl.uniform3fv(u.uA, f(th.accent)); gl.uniform3fv(u.uB, f(th.accent2));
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
