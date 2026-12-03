/**
 * Abyssal WebGL2 Underwater Engine
 * Synthesizes:
 *  - Ping-Pong 2D Wave Heightfield PDE (WebGL Water)
 *  - Procedural Caustics + Beer-Lambert Depth Absorption (The Deep Sea)
 *  - Smooth-minimum Refractive Metaball Lens with RGB dispersion (Liquid Glass)
 *  - Edge-only Chromatic Fringe early-out (DomGL Cloth)
 */

const SIM_SIZE = 256;

const FULLSCREEN_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

const WAVE_UPDATE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrev;
uniform vec2 uTexel;
uniform vec2 uDropPos;
uniform float uDropStrength;
uniform float uDropRadius;
uniform float uDamping;

void main() {
  vec4 info = texture(uPrev, vUv);
  float n = texture(uPrev, vUv + vec2(0.0, uTexel.y)).r;
  float s = texture(uPrev, vUv - vec2(0.0, uTexel.y)).r;
  float e = texture(uPrev, vUv + vec2(uTexel.x, 0.0)).r;
  float w = texture(uPrev, vUv - vec2(uTexel.x, 0.0)).r;

  float avg = (n + s + e + w) * 0.25;
  float vel = info.g + (avg - info.r) * 1.92;
  vel *= uDamping;
  float height = info.r + vel;

  if (uDropStrength > 0.0001) {
    float d = length(vUv - uDropPos);
    float drop = max(0.0, 1.0 - d / uDropRadius);
    drop = 0.5 - cos(drop * 3.14159265) * 0.5;
    height += drop * uDropStrength;
  }

  height = clamp(height, -1.5, 1.5);
  fragColor = vec4(height, vel, 0.0, 1.0);
}`;

const RENDER_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uWave;
uniform vec2 uResolution;
uniform vec2 uPointer;
uniform float uTime;
uniform float uDepth;
uniform float uPulse;
uniform float uVelocity;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// Smooth-minimum metaball SDF (inspired by Liquid Glass VFX-JS)
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Layered interference caustics
float caustics(vec2 uv, float t) {
  vec2 p = uv * 5.2;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i) + 1.0;
    vec2 q = p * (0.85 + fi * 0.35);
    q += vec2(sin(q.y * 1.3 + t * (0.55 + fi * 0.14)), cos(q.x * 1.2 - t * (0.48 + fi * 0.11)));
    float wave = abs(sin(q.x + sin(q.y + t * 0.4)));
    c += pow(1.0 - clamp(wave, 0.0, 1.0), 4.5) / fi;
  }
  return clamp(c * 0.72, 0.0, 1.4);
}

// Bioluminescent marine snow & drifting plankton layers
vec3 planktonLayer(vec2 uv, float t, float scale, float seed, vec3 tint) {
  vec2 g = uv * scale;
  g.y -= t * (0.08 + seed * 0.05);
  g.x += sin(uv.y * 3.0 + t * 0.4 + seed * 6.0) * 0.35;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float rnd = hash21(id + seed * 19.31);
  vec2 offset = vec2(rnd - 0.5, fract(rnd * 17.3) - 0.5) * 0.65;
  float d = length(f - offset);
  float glow = smoothstep(0.22, 0.0, d) * step(0.76, rnd);
  float twinkle = 0.55 + 0.45 * sin(t * (1.8 + rnd * 3.0) + rnd * 31.4);
  return tint * glow * twinkle;
}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // Sample wave heightfield gradient -> analytic water normal
  vec2 texel = vec2(1.0 / 256.0);
  float hL = texture(uWave, uv - vec2(texel.x, 0.0)).r;
  float hR = texture(uWave, uv + vec2(texel.x, 0.0)).r;
  float hD = texture(uWave, uv - vec2(0.0, texel.y)).r;
  float hU = texture(uWave, uv + vec2(0.0, texel.y)).r;
  vec2 grad = vec2(hR - hL, hU - hD);
  vec3 waterNormal = normalize(vec3(-grad.x * 2.4, -grad.y * 2.4, 1.0));

  // Beer-Lambert deep-sea color absorption across depth [0..1]
  vec3 twilightTop = vec3(0.025, 0.14, 0.21);
  vec3 midnightMid = vec3(0.010, 0.048, 0.105);
  vec3 abyssDeep   = vec3(0.004, 0.012, 0.038);

  vec3 baseCol = mix(twilightTop, midnightMid, smoothstep(0.0, 0.55, uDepth));
  baseCol = mix(baseCol, abyssDeep, smoothstep(0.45, 1.0, uDepth));
  baseCol *= mix(0.65, 1.18, uv.y);

  // Refracted caustics (strongest near twilight surface, faint in abyss unless pulsed)
  vec2 refractedUv = uv + grad * 0.045;
  float cVal = caustics(vec2(refractedUv.x * aspect, refractedUv.y), uTime);
  float surfaceFade = mix(0.65, 0.08, uDepth) * smoothstep(0.0, 0.95, uv.y);
  vec3 causticCol = vec3(0.08, 0.82, 0.95) * cVal * (surfaceFade + uPulse * 0.35);

  // Ripple specular highlights
  vec3 lightDir = normalize(vec3(-0.35, 0.65, 0.72));
  float spec = pow(max(dot(waterNormal, lightDir), 0.0), 28.0);
  vec3 rippleGlow = vec3(0.14, 0.95, 1.0) * (length(grad) * 1.4 + spec * 0.35);

  // Multi-depth bioluminescent plankton (brighter as we descend into midnight/abyss)
  float bioBoost = mix(0.45, 1.35, uDepth) + uPulse * 1.1;
  vec2 aspUv = vec2(refractedUv.x * aspect, refractedUv.y);
  vec3 bio = vec3(0.0);
  bio += planktonLayer(aspUv, uTime, 12.0, 1.0, vec3(0.13, 0.95, 1.0));
  bio += planktonLayer(aspUv, uTime, 22.0, 2.7, vec3(0.42, 0.45, 1.0));
  bio += planktonLayer(aspUv, uTime, 34.0, 4.9, vec3(0.08, 0.88, 0.78));
  bio *= bioBoost;

  // Smooth-minimum refractive metaball bubble lens following pointer
  vec2 pDelta = (uv - uPointer) * vec2(aspect, 1.0);
  float dMain = length(pDelta) - 0.068;
  float dOrbit1 = length(pDelta - vec2(cos(uTime * 1.4), sin(uTime * 1.1)) * 0.062) - 0.024;
  float dOrbit2 = length(pDelta - vec2(sin(uTime * 1.7 + 2.1), cos(uTime * 1.3)) * 0.075) - 0.018;
  float meta = smin(dMain, smin(dOrbit1, dOrbit2, 0.04), 0.045);

  float rim = smoothstep(0.016, 0.0, abs(meta));
  float inside = smoothstep(0.008, -0.025, meta);
  vec3 bubbleCol = vec3(0.18, 0.96, 1.0) * rim * 0.42 + vec3(0.45, 0.35, 1.0) * inside * 0.09;

  // Edge-only chromatic fringe (DomGL Cloth early-out pattern: keep center 66% tack-sharp)
  vec2 q = uv - 0.5;
  float edgeK = smoothstep(0.66, 1.0, abs(q.y) * 2.0) * (0.25 + min(abs(uVelocity), 1.0) * 0.75);
  vec3 col = baseCol + causticCol + rippleGlow + bio + bubbleCol;
  if (edgeK > 0.001) {
    float rShift = caustics(vec2((refractedUv.x + 0.006 * edgeK) * aspect, refractedUv.y), uTime);
    float bShift = caustics(vec2((refractedUv.x - 0.006 * edgeK) * aspect, refractedUv.y), uTime);
    col.r += rShift * 0.06 * edgeK;
    col.b += bShift * 0.14 * edgeK;
    col *= 1.0 - edgeK * 0.22;
  }

  // Bioluminescent radial pulse wave
  if (uPulse > 0.01) {
    float ring = smoothstep(0.12, 0.0, abs(length(pDelta) - (1.0 - uPulse) * 0.95));
    col += vec3(0.13, 0.95, 1.0) * ring * uPulse * 0.55;
  }

  fragColor = vec4(col, 1.0);
}`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
  }
  return s;
}

function createProgram(gl, vsSrc, fsSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || 'Program link error');
  }
  return p;
}

function createSimTarget(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const floatExt = gl.getExtension('EXT_color_buffer_float');
  const internalFormat = floatExt ? gl.RGBA16F : gl.RGBA8;
  const type = floatExt ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, SIM_SIZE, SIM_SIZE, 0, gl.RGBA, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fbo };
}

export function createAbyssEngine(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;

  const updateProg = createProgram(gl, FULLSCREEN_VS, WAVE_UPDATE_FS);
  const renderProg = createProgram(gl, FULLSCREEN_VS, RENDER_FS);
  const vao = gl.createVertexArray();

  let targetA = createSimTarget(gl);
  let targetB = createSimTarget(gl);

  const state = {
    pointerX: 0.5,
    pointerY: 0.5,
    dropX: 0.5,
    dropY: 0.5,
    dropStrength: 0,
    dropRadius: 0.045,
    depth: 0,
    pulse: 0,
    velocity: 0,
    time: 0,
    paused: false,
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  }
  resize();
  window.addEventListener('resize', resize);

  function addDrop(nx, ny, strength = 0.45, radius = 0.045) {
    state.dropX = nx;
    state.dropY = ny;
    state.dropStrength = Math.max(state.dropStrength, strength);
    state.dropRadius = radius;
  }

  function step(dt) {
    if (!state.paused) {
      state.time += dt;
      state.pulse = Math.max(0, state.pulse - dt * 0.65);
    }

    gl.bindVertexArray(vao);

    // 1. Ping-Pong Wave Heightfield PDE update
    if (!state.paused) {
      gl.viewport(0, 0, SIM_SIZE, SIM_SIZE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetB.fbo);
      gl.useProgram(updateProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targetA.tex);
      gl.uniform1i(gl.getUniformLocation(updateProg, 'uPrev'), 0);
      gl.uniform2f(gl.getUniformLocation(updateProg, 'uTexel'), 1 / SIM_SIZE, 1 / SIM_SIZE);
      gl.uniform2f(gl.getUniformLocation(updateProg, 'uDropPos'), state.dropX, state.dropY);
      gl.uniform1f(gl.getUniformLocation(updateProg, 'uDropStrength'), state.dropStrength);
      gl.uniform1f(gl.getUniformLocation(updateProg, 'uDropRadius'), state.dropRadius);
      gl.uniform1f(gl.getUniformLocation(updateProg, 'uDamping'), 0.984);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const tmp = targetA;
      targetA = targetB;
      targetB = tmp;
      state.dropStrength = 0;
    }

    // 2. Final Underwater Render Pass
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(renderProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targetA.tex);
    gl.uniform1i(gl.getUniformLocation(renderProg, 'uWave'), 0);
    gl.uniform2f(gl.getUniformLocation(renderProg, 'uResolution'), canvas.width, canvas.height);
    gl.uniform2f(gl.getUniformLocation(renderProg, 'uPointer'), state.pointerX, state.pointerY);
    gl.uniform1f(gl.getUniformLocation(renderProg, 'uTime'), state.time);
    gl.uniform1f(gl.getUniformLocation(renderProg, 'uDepth'), state.depth);
    gl.uniform1f(gl.getUniformLocation(renderProg, 'uPulse'), state.pulse);
    gl.uniform1f(gl.getUniformLocation(renderProg, 'uVelocity'), state.velocity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return { state, addDrop, step };
}
