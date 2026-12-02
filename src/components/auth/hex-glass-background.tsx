"use client";

import React, { useEffect, useRef, useState } from "react";

interface HexGlassBackgroundProps {
  background?: string;
  glow?: string;
  refraction?: number;
  irregular?: number;
  strength?: number;
}

const VERT_SRC = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

// Native WebGL port of HexGlassLite's hexagonal glass refraction shader
// (no Framer runtime dependency; restrained SCC navy/cyan palette).
const FRAG_SRC = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uMouse;
uniform float uDensity, uRefract, uBevel, uGrain, uMouseAmt, uSeam, uShine, uVignette, uIrreg, uWarp, uLight;
uniform vec3 uC0, uC1, uC2, uC3;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float g(vec2 p, vec2 c, float r){ vec2 d = p - c; return exp(-dot(d, d) / (r * r)); }

vec3 field(vec2 p){
  float a = uRes.x / uRes.y, t = uTime;
  vec2 c = vec2(a * .5, .5), q = p - c;
  float amp = uWarp * .02 + uWarp * uWarp * .22;
  for (int i = 1; i <= 5; i++) {
    float fi = float(i);
    q = mat2(.809, .588, -.588, .809) * q;
    q.x += amp * cos(fi * 2.2 * q.y + t * .35 + fi);
    q.y += amp * sin(fi * 2.2 * q.x - t * .3 + fi * 1.7);
  }
  p = c - q;
  float v = 0.;
  for (int i = 0; i < 6; i++) {
    float fi = float(i), h1 = fract(sin(fi * 12.9898) * 43758.5), h2 = fract(sin(fi * 78.233) * 43758.5);
    vec2 b = vec2(a * (.12 + .76 * h1 + .06 * sin(t * .11 + fi)), .5 + .48 * sin(t * (.09 + .05 * h2) + fi * 2.1));
    v += .55 * g(p, b, .13 + .09 * h2 + .03 * sin(t * .2 + fi * 3.));
  }
  v += uMouseAmt * .6 * g(p, uMouse, .2);
  vec3 col = mix(uC0, uC1, smoothstep(0., .5, v));
  col = mix(col, uC2, smoothstep(.25, .9, v));
  return mix(col, uC3, smoothstep(.7, 1.6, v));
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes.y;
  vec2 q = uv * uDensity;
  q += uIrreg * .35 * vec2(sin(q.y * .7 + sin(q.x * .4) * 1.3), cos(q.x * .6 + sin(q.y * .5) * 1.1));
  vec2 r = vec2(1., 1.7320508), h = r * .5;
  vec2 A = mod(q, r) - h, B = mod(q - h, r) - h;
  vec2 gv = dot(A, A) < dot(B, B) ? A : B;
  vec2 ap = abs(gv);
  float e = max(dot(ap, vec2(.5, .8660254)), ap.x) * 2.;
  vec2 dir = gv / max(length(gv), 1e-4);
  vec2 push = dir * pow(e, 1.8);
  vec2 id = q - gv;

  float rnd = hash(id);
  vec2 sp = uv + (push * uRefract * 1.7 * (.8 + .4 * rnd) + (vec2(rnd, hash(id + 7.)) - .5) * uIrreg * .3) / uDensity;
  vec3 col = field(sp);

  float s = smoothstep(1. - uBevel, 1., e);
  vec3 N = normalize(vec3(dir * s * .7 + gv * .35, 1.));
  float a = uRes.x / uRes.y;
  vec3 L = normalize(vec3(-.45 + (uMouse.x / a - .5) * .8 * uMouseAmt, .55 + (uMouse.y - .5) * .8 * uMouseAmt, .7));
  float sh = dot(N, L) - L.z;
  col *= 1. + uLight * sh * (sh < 0. ? .35 : 1.);
  float spec = pow(max(dot(N, normalize(L + vec3(0., 0., 1.))), 0.), 40.) * s * s;
  col += uC3 * spec * uShine;
  col *= mix(1., 1. - uSeam, smoothstep(.975, 1., e));

  vec2 vg = frag / uRes - .5;
  col *= 1. - dot(vg, vg) * uVignette * 1.5;
  col += (hash(frag + fract(uTime) * 100.) - .5) * uGrain * .15;
  gl_FragColor = vec4(col, 1.);
}
`;

function hexToRgbTuple(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.trim().replace("#", "");
  if (clean.length !== 6) return fallback;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback;
  return [r / 255, g / 255, b / 255];
}

export function HexGlassBackground({
  background = "#020617",
  glow = "#38BDF8",
  refraction = 0.32,
  irregular = 0.06,
  strength = 0.45
}: HexGlassBackgroundProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const box = hostRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;

    const gl = canvas.getContext("webgl", { antialias: false, powerPreference: "low-power" });
    if (!gl) return;

    const compileShader = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vs = compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return;
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const u = (name: string) =>
      name in uniforms ? uniforms[name] : (uniforms[name] = gl.getUniformLocation(prog, name));

    const reducedMotion =
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

    let t = 20;
    let last = performance.now();
    let raf = 0;
    let visible = true;
    let mx = -1;
    let my = 0.5;
    let tx = -1;
    let ty = 0.5;

    const bg = hexToRgbTuple(background, [2 / 255, 6 / 255, 23 / 255]);
    const k = 0.35 + 0.65 * strength;
    const hi = hexToRgbTuple(glow, [56 / 255, 189 / 255, 248 / 255]).map((v) => v * k);
    const mixColor = (w: number) => bg.map((v, i) => v + (hi[i] - v) * w);

    const resize = () => {
      const isMobile = window.innerWidth < 768;
      const dpr = isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(box.clientWidth * dpr));
      const h = Math.max(1, Math.round(box.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    const render = () => {
      resize();
      const aspect = canvas.width / Math.max(1, canvas.height);
      if (mx < 0) {
        mx = aspect / 2;
        tx = aspect / 2;
      }
      const density = Math.max(8, box.clientHeight / (window.innerWidth < 768 ? 64 : 56));

      gl.uniform2f(u("uRes"), canvas.width, canvas.height);
      gl.uniform1f(u("uTime"), t);
      gl.uniform2f(u("uMouse"), mx, my);
      gl.uniform1f(u("uDensity"), density);
      gl.uniform1f(u("uRefract"), refraction);
      gl.uniform1f(u("uBevel"), 0.25);
      gl.uniform1f(u("uShine"), 0.06);
      gl.uniform1f(u("uIrreg"), irregular);
      gl.uniform1f(u("uWarp"), 0.35);
      gl.uniform1f(u("uLight"), 0.06);
      gl.uniform1f(u("uSeam"), 0.04);
      gl.uniform1f(u("uMouseAmt"), reducedMotion ? 0 : 0.45);
      gl.uniform1f(u("uGrain"), 0.16);
      gl.uniform1f(u("uVignette"), 0.65);

      gl.uniform3fv(u("uC0"), bg);
      gl.uniform3fv(u("uC1"), mixColor(0.23));
      gl.uniform3fv(u("uC2"), mixColor(0.56));
      gl.uniform3fv(u("uC3"), hi);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const frame = (now: number) => {
      t += Math.min(now - last, 100) / 1000;
      last = now;
      mx += (tx - mx) * 0.04;
      my += (ty - my) * 0.04;
      render();
      raf = visible && !document.hidden ? requestAnimationFrame(frame) : 0;
    };

    const onMove = (e: PointerEvent) => {
      const rect = box.getBoundingClientRect();
      if (!rect.height) return;
      tx = (e.clientX - rect.left) / rect.height;
      ty = 1 - (e.clientY - rect.top) / rect.height;
    };

    const onVisibility = () => {
      if (!document.hidden && visible && !reducedMotion && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    render();
    setLive(true);

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (reducedMotion) render();
          })
        : null;
    ro?.observe(box);

    let io: IntersectionObserver | null = null;
    if (!reducedMotion) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("visibilitychange", onVisibility);
      raf = requestAnimationFrame(frame);

      if (typeof IntersectionObserver !== "undefined") {
        io = new IntersectionObserver((entries) => {
          visible = entries[entries.length - 1]?.isIntersecting ?? true;
          if (visible && !document.hidden && !raf) {
            last = performance.now();
            raf = requestAnimationFrame(frame);
          }
        });
        io.observe(box);
      }
    }

    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVisibility);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      setLive(false);
    };
  }, [background, glow, refraction, irregular, strength]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none overflow-hidden bg-[#020617]"
    >
      {!live && (
        <div
          className="absolute inset-0 opacity-70"
          style={{
            background: `radial-gradient(65% 65% at 50% 42%, rgba(56, 189, 248, 0.22) 0%, ${background} 100%)`
          }}
        />
      )}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, rgba(2, 6, 23, 0.22) 0%, rgba(2, 6, 23, 0.72) 100%)"
        }}
      />
    </div>
  );
}

