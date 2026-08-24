// All GLSL sources (WebGL2 / GLSL ES 3.00). The `#version` line is prepended
// by gl.js's compileShader, along with any #defines (e.g. MANUAL_FILTERING).

export const baseVertex = `
precision highp float;
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
out vec2 vL;
out vec2 vR;
out vec2 vT;
out vec2 vB;
uniform vec2 texelSize;

void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const copyFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;

void main () {
  fragColor = texture(uTexture, vUv);
}
`;

export const clearFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;
uniform float uValue;

void main () {
  fragColor = uValue * texture(uTexture, vUv);
}
`;

export const splatFrag = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTarget;
uniform float uAspectRatio;
uniform vec3 uColor;
uniform vec2 uPoint;
uniform float uRadius;
uniform float uHardness;

void main () {
  vec2 p = vUv - uPoint;
  p.x *= uAspectRatio;
  // uHardness 1.0 = classic gaussian; >1 flattens the core and steepens the
  // skirt, producing sheet-like blobs with a defined rim.
  vec3 splat = exp(-pow(dot(p, p) / uRadius, uHardness)) * uColor;
  vec3 base = texture(uTarget, vUv).xyz;
  fragColor = vec4(base + splat, 1.0);
}
`;

export const advectionFrag = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform vec2 dyeTexelSize;
uniform float dt;
uniform float dissipation;

vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {
  vec2 st = uv / tsize - 0.5;
  vec2 iuv = floor(st);
  vec2 fuv = fract(st);
  vec4 a = texture(sam, (iuv + vec2(0.5, 0.5)) * tsize);
  vec4 b = texture(sam, (iuv + vec2(1.5, 0.5)) * tsize);
  vec4 c = texture(sam, (iuv + vec2(0.5, 1.5)) * tsize);
  vec4 d = texture(sam, (iuv + vec2(1.5, 1.5)) * tsize);
  return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);
}

void main () {
#ifdef MANUAL_FILTERING
  vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;
  vec4 result = bilerp(uSource, coord, dyeTexelSize);
#else
  vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize;
  vec4 result = texture(uSource, coord);
#endif
  float decay = 1.0 + dissipation * dt;
  fragColor = result / decay;
}
`;

// MacCormack/BFECC correction pass. Pass 1 (the plain advection shader with
// dissipation 0) produces phiHat in a temp buffer; this pass corrects it by
// half the round-trip error and clamps to the source neighborhood so the
// scheme can't overshoot. Linear filtering only — gated off otherwise.
export const advectionMacCormackFrag = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform sampler2D uPhiN;     // dye at time t
uniform sampler2D uPhiHat;   // forward-advected dye (pass 1 output)
uniform vec2 texelSize;      // velocity texel size
uniform vec2 dyeTexelSize;
uniform float dt;
uniform float dissipation;

void main () {
  vec2 v = texture(uVelocity, vUv).xy;
  vec2 coordBack = vUv - dt * v * texelSize;
  vec2 coordFwd  = vUv + dt * v * texelSize;

  vec4 phiHatN1 = texture(uPhiHat, vUv);
  vec4 phiHatN  = texture(uPhiHat, coordFwd);
  vec4 phiN     = texture(uPhiN, vUv);

  vec4 result = phiHatN1 + 0.5 * (phiN - phiHatN);

  // Clamp to the 4 source texels around the back-trace point (no overshoot).
  vec2 st = coordBack / dyeTexelSize - 0.5;
  vec2 iuv = floor(st);
  vec4 a = texture(uPhiN, (iuv + vec2(0.5, 0.5)) * dyeTexelSize);
  vec4 b = texture(uPhiN, (iuv + vec2(1.5, 0.5)) * dyeTexelSize);
  vec4 c = texture(uPhiN, (iuv + vec2(0.5, 1.5)) * dyeTexelSize);
  vec4 d = texture(uPhiN, (iuv + vec2(1.5, 1.5)) * dyeTexelSize);
  result = clamp(result, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));

  fragColor = max(result, 0.0) / (1.0 + dissipation * dt);
}
`;

export const curlFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uVelocity;

void main () {
  float L = texture(uVelocity, vL).y;
  float R = texture(uVelocity, vR).y;
  float T = texture(uVelocity, vT).x;
  float B = texture(uVelocity, vB).x;
  float vorticity = R - L - T + B;
  fragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}
`;

export const vorticityFrag = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;

void main () {
  float L = texture(uCurl, vL).x;
  float R = texture(uCurl, vR).x;
  float T = texture(uCurl, vT).x;
  float B = texture(uCurl, vB).x;
  float C = texture(uCurl, vUv).x;

  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;

  vec2 velocity = texture(uVelocity, vUv).xy;
  velocity += force * dt;
  velocity = min(max(velocity, -1000.0), 1000.0);
  fragColor = vec4(velocity, 0.0, 1.0);
}
`;

export const divergenceFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uVelocity;

void main () {
  float L = texture(uVelocity, vL).x;
  float R = texture(uVelocity, vR).x;
  float T = texture(uVelocity, vT).y;
  float B = texture(uVelocity, vB).y;

  vec2 C = texture(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }

  float div = 0.5 * (R - L + T - B);
  fragColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

export const pressureFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;

void main () {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  float divergence = texture(uDivergence, vUv).x;
  float pressure = (L + R + B + T - divergence) * 0.25;
  fragColor = vec4(pressure, 0.0, 0.0, 1.0);
}
`;

export const gradientSubtractFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;

void main () {
  float L = texture(uPressure, vL).x;
  float R = texture(uPressure, vR).x;
  float T = texture(uPressure, vT).x;
  float B = texture(uPressure, vB).x;
  vec2 velocity = texture(uVelocity, vUv).xy;
  velocity.xy -= vec2(R - L, T - B);
  fragColor = vec4(velocity, 0.0, 1.0);
}
`;

// Writes a constant value — used to initialize particle state textures.
export const constFrag = `
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec4 uValue;

void main () {
  fragColor = uValue;
}
`;

// ---- droplet particles -----------------------------------------------------
// State lives in two ping-pong textures indexed by particle id:
//   posvel = [x, y, vx, vy]   (positions in GL uv space, velocities uv/s)
//   meta   = [age, life, seed, size]
// Spawning is a ring buffer: the CPU passes a window [uSpawnStart,
// uSpawnStart+uSpawnCount) of particle indices to respawn this frame at one
// of up to 8 spawn points. Both update shaders share this logic so their
// respawn decisions agree.

const particleCommon = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uPosVel;
uniform sampler2D uMeta;
uniform sampler2D uVelocity;
uniform vec2 uSimTexel;
uniform float dt;
uniform float uTime;
uniform float uGravity;
uniform float uDrag;
uniform float uDamp;
uniform float uLifeBase;
uniform int uTexSide;
uniform int uRingSize;
uniform int uSpawnStart;
uniform int uSpawnCount;
uniform int uNumSpawn;
uniform vec4 uSpawnPos[8];
uniform float uSpawnSpeed[8];

float phash (float n) { return fract(sin(n) * 43758.5453123); }

int spawnSlot (int idx) {
  if (idx >= uRingSize || uSpawnCount == 0) { return -1; }
  int rel = idx - uSpawnStart;
  rel = rel < 0 ? rel + uRingSize : rel;
  return rel < uSpawnCount ? rel : -1;
}
`;

export const particlePosVelFrag = particleCommon + `
void main () {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  int idx = tc.y * uTexSide + tc.x;
  vec4 pv = texelFetch(uPosVel, tc, 0);
  vec4 m = texelFetch(uMeta, tc, 0);

  int slot = spawnSlot(idx);
  if (slot >= 0) {
    int pi = slot - (slot / uNumSpawn) * uNumSpawn;
    vec4 sp = uSpawnPos[pi];
    float r1 = phash(float(idx) * 0.371 + uTime);
    float r2 = phash(float(idx) * 1.093 + uTime * 1.7);
    float ang = 6.2831853 * r1;
    vec2 dir = vec2(cos(ang), sin(ang));
    // Ejection: splat direction plus a random cone, scaled by splat speed.
    vec2 eject = normalize(sp.zw + 1e-5) * (0.4 + 0.6 * r2) + dir * (0.3 + 0.7 * r2);
    pv = vec4(sp.xy + dir * 0.01 * r2, eject * uSpawnSpeed[pi] * 0.35);
  } else if (m.x >= m.y) {
    pv = vec4(-10.0, -10.0, 0.0, 0.0);
  } else {
    vec2 vFluid = texture(uVelocity, pv.xy).xy * uSimTexel;
    vec2 vel = pv.zw;
    vel += (vFluid - vel) * min(uDrag * dt, 1.0);
    vel.y -= uGravity * dt;
    vel *= max(1.0 - uDamp * dt, 0.0);
    pv = vec4(pv.xy + vel * dt, vel);
  }
  fragColor = pv;
}
`;

export const particleMetaFrag = particleCommon + `
void main () {
  ivec2 tc = ivec2(gl_FragCoord.xy);
  int idx = tc.y * uTexSide + tc.x;
  vec4 m = texelFetch(uMeta, tc, 0);

  int slot = spawnSlot(idx);
  if (slot >= 0) {
    float r1 = phash(float(idx) * 0.371 + uTime);
    float r2 = phash(float(idx) * 1.093 + uTime * 1.7);
    m = vec4(0.0, uLifeBase * (0.7 + 0.6 * r1), r1, 1.0 + 3.0 * r2);
  } else if (m.x < m.y) {
    m.x += dt;
  }
  fragColor = m;
}
`;

export const dropletVertex = `
precision highp float;
precision highp sampler2D;
uniform sampler2D uPosVel;
uniform sampler2D uMeta;
uniform int uTexSide;
uniform float uPointScale;
out float vFade;

void main () {
  ivec2 tc = ivec2(gl_VertexID % uTexSide, gl_VertexID / uTexSide);
  vec4 pv = texelFetch(uPosVel, tc, 0);
  vec4 m = texelFetch(uMeta, tc, 0);
  float t = m.y > 0.0 ? m.x / m.y : 2.0;
  bool dead = t >= 1.0;
  vFade = dead ? 0.0 : (1.0 - t) * (1.0 - t);
  gl_Position = dead ? vec4(-10.0, -10.0, 0.0, 1.0)
                     : vec4(pv.xy * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = dead ? 1.0 : max(m.w * uPointScale * mix(1.0, 0.35, t), 1.0);
}
`;

export const dropletFrag = `
precision highp float;
in float vFade;
out vec4 fragColor;
uniform float uIntensity;

void main () {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  float core = exp(-r2 * 18.0);
  vec3 col = mix(vec3(0.45, 0.95, 1.0), vec3(1.0), core * 0.8);
  fragColor = vec4(col * core * vFade * uIntensity, 1.0);
}
`;

export const bloomPrefilterFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;
uniform vec3 curve;
uniform float threshold;

void main () {
  vec3 c = texture(uTexture, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float rq = clamp(br - curve.x, 0.0, curve.y);
  rq = curve.z * rq * rq;
  c *= max(rq, br - threshold) / max(br, 0.0001);
  fragColor = vec4(c, 0.0);
}
`;

export const bloomBlurFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uTexture;

void main () {
  vec4 sum = vec4(0.0);
  sum += texture(uTexture, vL);
  sum += texture(uTexture, vR);
  sum += texture(uTexture, vT);
  sum += texture(uTexture, vB);
  fragColor = sum * 0.25;
}
`;

export const bloomFinalFrag = `
precision mediump float;
precision mediump sampler2D;
in vec2 vL;
in vec2 vR;
in vec2 vT;
in vec2 vB;
out vec4 fragColor;
uniform sampler2D uTexture;
uniform float intensity;

void main () {
  vec4 sum = vec4(0.0);
  sum += texture(uTexture, vL);
  sum += texture(uTexture, vR);
  sum += texture(uTexture, vT);
  sum += texture(uTexture, vB);
  fragColor = sum * 0.25 * intensity;
}
`;

// Bioluminescent display: dark deep-water base, dye treated as a water
// heightfield with Blinn-Phong specular crests and fresnel rims ("sculpted
// water"), lit from within by the algae palette; plankton sparkles, bloom,
// soft tonemap. uShading 0 falls back to the legacy pure-glow look.
export const displayFrag = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTexture;
uniform sampler2D uBloom;
uniform vec2 uDyeTexel;
uniform float uTime;
uniform float uBackgroundLevel;
uniform float uSparkles;
uniform float uBloomEnabled;
uniform float uShading;
uniform float uHeightScale;
uniform float uSpecPower;
uniform float uSpecIntensity;
uniform vec3 uLightDir;
uniform float uEdgeThreshold;
uniform float uEdgeSharpness;
uniform float uGlowMix;

float hash12 (vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Cheap value noise for the water depth wobble.
float vnoise (vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec3 palette (float g) {
  vec3 deepTeal = vec3(0.0, 0.08, 0.12);
  vec3 cyan     = vec3(0.10, 0.75, 0.85);
  vec3 pale     = vec3(0.75, 1.00, 0.90);
  vec3 c = mix(vec3(0.0), deepTeal, smoothstep(0.0, 0.15, g));
  c = mix(c, cyan, smoothstep(0.12, 0.65, g));
  c = mix(c, pale, smoothstep(0.6, 1.1, g));
  return c;
}

float height (vec2 uv) {
  vec3 d = texture(uTexture, uv).rgb;
  return dot(d, vec3(0.55, 0.3, 0.15));
}

void main () {
  vec4 dye = texture(uTexture, vUv);

  // Glow magnitude: mostly R (intensity), G/B carry per-person hue variation.
  float lum = dot(dye.rgb, vec3(0.55, 0.3, 0.15));
  float g = pow(max(lum, 0.0), 1.6);

  // Deep water background with slow drifting depth noise.
  float depth = vnoise(vUv * 3.0 + vec2(uTime * 0.015, uTime * 0.011));
  vec3 water = vec3(0.004, 0.012, 0.022) * (0.9 + 0.2 * depth) * uBackgroundLevel;

  vec3 glow = palette(min(g, 1.4));
  // Let per-person hue channels tint the glow subtly.
  glow += vec3(dye.g * 0.10, dye.b * 0.08, dye.g * 0.05);

  vec3 color;
  if (uShading > 0.5) {
    // Heightfield normal from the dye gradient.
    float hL = height(vUv - vec2(uDyeTexel.x, 0.0));
    float hR = height(vUv + vec2(uDyeTexel.x, 0.0));
    float hB = height(vUv - vec2(0.0, uDyeTexel.y));
    float hT = height(vUv + vec2(0.0, uDyeTexel.y));
    vec3 N = normalize(vec3(-(hR - hL) * uHeightScale, -(hT - hB) * uHeightScale, 1.0));
    float slope = 1.0 - N.z;

    // Crisp coverage: density -> opacity with a hard shoreline.
    float alpha = smoothstep(uEdgeThreshold, uEdgeThreshold + 1.0 / uEdgeSharpness, g);

    // Interior emissive: thick cores glow hard, thin sheets read translucent;
    // flat saturated interiors dim so light concentrates on sculpted relief.
    vec3 emissive = glow * mix(0.35, 1.0, smoothstep(0.15, 0.9, g));
    emissive *= 0.55 + 0.45 * smoothstep(0.02, 0.18, slope);

    // Blinn-Phong "moon" light: white crests only on steep, dense relief.
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 H = normalize(uLightDir + V);
    float spec = pow(max(dot(N, H), 0.0), uSpecPower) * uSpecIntensity;
    spec *= smoothstep(0.06, 0.25, g) * smoothstep(0.02, 0.15, slope);
    float diff = max(dot(N, uLightDir), 0.0);
    vec3 lit = vec3(0.05, 0.12, 0.14) * diff + vec3(1.0, 0.98, 0.92) * spec;

    // Fresnel-ish rim where the surface turns away — defines silhouettes.
    vec3 rim = vec3(0.35, 0.9, 0.95) * pow(slope, 1.5) * alpha * 0.6;

    color = water + alpha * emissive * uGlowMix + alpha * lit + rim;
  } else {
    color = water + glow;
  }

  // Plankton sparkles: tiny flickering glints, only inside glowing regions.
  if (uSparkles > 0.5) {
    vec2 cell = floor(vUv * vec2(640.0, 360.0));
    float h = hash12(cell);
    if (h > 0.995) {
      float flicker = 0.5 + 0.5 * sin(uTime * (4.0 + 8.0 * fract(h * 57.0)) + h * 100.0);
      float amount = smoothstep(0.05, 0.3, g) * flicker;
      color += vec3(0.6, 1.0, 0.9) * amount * 0.8;
    }
  }

  if (uBloomEnabled > 0.5) {
    vec3 bloom = texture(uBloom, vUv).rgb;
    color += palette(min(pow(dot(bloom, vec3(0.55, 0.3, 0.15)), 1.2), 1.2)) * 0.35 + bloom * 0.25;
  }

  // Soft filmic-ish tonemap + slight blue lift in the shadows.
  color = color / (1.0 + color);
  color += vec3(0.0, 0.002, 0.005);

  fragColor = vec4(color, 1.0);
}
`;
