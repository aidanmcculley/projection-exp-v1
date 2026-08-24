// All tunables in one place. Every numeric/boolean param can be overridden
// with a URL query param of the same (case-insensitive) name or its alias,
// e.g.  ?curl=35&dye=720&bloom=0&fake=1

const DEFAULTS = {
  SIM_RESOLUTION: 256,        // longest axis of the velocity/pressure grid
  DYE_RESOLUTION: 1024,       // longest axis of the dye/glow field (use ?dye=720 on Jetson)
  DENSITY_DISSIPATION: 1.1,   // higher = trails fade faster
  VELOCITY_DISSIPATION: 0.25, // lower = swirls coast longer after you stop
  PRESSURE: 0.8,              // pressure ping-pong warm-start decay
  PRESSURE_ITERATIONS: 20,
  CURL: 32,                   // vorticity confinement strength — organic swirling
  SPLAT_RADIUS: 0.18,         // base splat radius (fraction-ish, aspect corrected)
  SPLAT_FORCE: 5500,          // velocity impulse scale
  SPLAT_HARDNESS: 1.35,       // splat falloff exponent; 1.0 = soft gaussian, >1 = defined rim
  DYE_PER_SPEED: 0.9,         // glow injected per unit of keypoint speed
  DYE_MAX: 1.2,               // cap on glow per splat
  SPEED_DEADZONE: 0.03,       // keypoints slower than this emit nothing
  LIMB_SPLATS: true,          // interpolate splats along limb segments
  MACCORMACK: true,           // BFECC dye advection (crisp trails); needs linear filtering
  // surface shading ("sculpted water")
  SHADING: true,              // heightfield lighting; off = legacy pure-glow look
  HEIGHT_SCALE: 3.5,          // dye gradient -> normal steepness
  SPEC_POWER: 90,             // Blinn-Phong exponent (60-120)
  SPEC_INTENSITY: 0.85,       // white crest brightness
  LIGHT_DIR_X: -0.35,         // fixed "moon" light direction (normalized in JS)
  LIGHT_DIR_Y: 0.45,
  LIGHT_DIR_Z: 0.82,
  EDGE_THRESHOLD: 0.1,        // density where water "exists"
  EDGE_SHARPNESS: 3.0,        // opacity curve steepness (hard shoreline)
  GLOW_MIX: 0.75,             // interior emissive vs surface-lit balance
  // droplet spray
  DROPLETS: true,
  DROPLET_RES: 128,           // particle texture side; count = res^2 (128->16k, 256->64k)
  DROPLET_LIFE: 1.0,          // base lifetime seconds (randomized 0.7-1.3x)
  DROPLET_GRAVITY: 0.25,      // uv/s^2 downward
  DROPLET_DRAG: 2.5,          // 1/s pull toward fluid velocity
  DROPLET_DAMP: 0.6,          // 1/s velocity damping
  SPAWN_PER_SPLAT: 6,         // droplets per qualifying splat, speed-scaled
  DROPLET_SPEED_MIN: 0.35,    // splat speed gate for spawning
  DROPLET_DEPOSIT: 0.12,      // wake intensity written into the dye field
  BLOOM: true,
  BLOOM_INTENSITY: 0.6,
  BLOOM_THRESHOLD: 0.6,
  BLOOM_SOFT_KNEE: 0.7,
  BLOOM_ITERATIONS: 6,
  SPARKLES: true,             // plankton glints inside glowing regions
  AUTODEGRADE: true,          // FPS-based quality ladder (off for benchmarking/tuning)
  BACKGROUND_LEVEL: 1.0,      // scales the deep-water base color (0 = pure black)
  FAKE: false,                // synthetic skeletons (also key F)
  DEBUG: false,               // keypoint overlay (also key D)
  WS_URL: '',                 // override websocket url, e.g. ?ws=ws://jetson:8000/ws
  FORCE_MANUAL: false,        // test hook: pretend linear filtering is unsupported
  FORCE_RGBA8: false,         // test hook: pretend float rendering is unsupported
};

const ALIASES = {
  dye: 'DYE_RESOLUTION',
  sim: 'SIM_RESOLUTION',
  curl: 'CURL',
  ws: 'WS_URL',
  fake: 'FAKE',
  debug: 'DEBUG',
  bloom: 'BLOOM',
  force: 'SPLAT_FORCE',
  radius: 'SPLAT_RADIUS',
  hard: 'SPLAT_HARDNESS',
  mac: 'MACCORMACK',
  shading: 'SHADING',
  spec: 'SPEC_INTENSITY',
  height: 'HEIGHT_SCALE',
  droplets: 'DROPLETS',
  dropres: 'DROPLET_RES',
  forcemanual: 'FORCE_MANUAL',
  forcergba8: 'FORCE_RGBA8',
  degrade: 'AUTODEGRADE',
};

export const params = { ...DEFAULTS };

export function applyUrlOverrides(search = window.location.search) {
  const q = new URLSearchParams(search);
  for (const [rawKey, rawVal] of q.entries()) {
    const key = ALIASES[rawKey.toLowerCase()] ??
      Object.keys(DEFAULTS).find((k) => k.toLowerCase() === rawKey.toLowerCase());
    if (!key) continue;
    const def = DEFAULTS[key];
    if (typeof def === 'boolean') {
      params[key] = !(rawVal === '0' || rawVal === 'false' || rawVal === '');
    } else if (typeof def === 'number') {
      const n = parseFloat(rawVal);
      if (!Number.isNaN(n)) params[key] = n;
    } else {
      params[key] = rawVal;
    }
  }
  return params;
}

export function readout(extra = {}) {
  return [
    `sim ${params.SIM_RESOLUTION}  dye ${params.DYE_RESOLUTION}`,
    `curl ${params.CURL}  pressure_iters ${params.PRESSURE_ITERATIONS}`,
    `dissipation dye ${params.DENSITY_DISSIPATION} vel ${params.VELOCITY_DISSIPATION}`,
    `splat force ${params.SPLAT_FORCE} radius ${params.SPLAT_RADIUS} hard ${params.SPLAT_HARDNESS}`,
    `maccormack ${extra.maccormack ?? (params.MACCORMACK ? 'on' : 'off')}  shading ${params.SHADING ? 'on' : 'off'}`,
    `droplets ${extra.droplets ?? (params.DROPLETS ? 'on' : 'off')}`,
    `bloom ${params.BLOOM ? params.BLOOM_INTENSITY : 'off'}  sparkles ${params.SPARKLES ? 'on' : 'off'}`,
  ].join('\n');
}
