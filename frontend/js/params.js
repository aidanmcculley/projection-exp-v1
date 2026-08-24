// All tunables in one place. Every numeric/boolean param can be overridden
// with a URL query param of the same (case-insensitive) name or its alias,
// e.g.  ?curl=35&dye=720&bloom=0&fake=1

const DEFAULTS = {
  SIM_RESOLUTION: 256,        // longest axis of the velocity/pressure grid
  DYE_RESOLUTION: 1024,       // longest axis of the dye/glow field (use ?dye=720 on Jetson)
  DENSITY_DISSIPATION: 0.8,   // higher = trails fade faster
  VELOCITY_DISSIPATION: 0.25, // lower = swirls coast longer after you stop
  PRESSURE: 0.8,              // pressure ping-pong warm-start decay
  PRESSURE_ITERATIONS: 20,
  CURL: 28,                   // vorticity confinement strength — organic swirling
  SPLAT_RADIUS: 0.22,         // base splat radius (fraction-ish, aspect corrected)
  SPLAT_FORCE: 5500,          // velocity impulse scale
  DYE_PER_SPEED: 0.9,         // glow injected per unit of keypoint speed
  DYE_MAX: 1.2,               // cap on glow per splat
  SPEED_DEADZONE: 0.03,       // keypoints slower than this emit nothing
  LIMB_SPLATS: true,          // interpolate splats along limb segments
  BLOOM: true,
  BLOOM_INTENSITY: 0.6,
  BLOOM_THRESHOLD: 0.5,
  BLOOM_SOFT_KNEE: 0.7,
  BLOOM_ITERATIONS: 6,
  SPARKLES: true,             // plankton glints inside glowing regions
  BACKGROUND_LEVEL: 1.0,      // scales the deep-water base color (0 = pure black)
  FAKE: false,                // synthetic skeletons (also key F)
  DEBUG: false,               // keypoint overlay (also key D)
  WS_URL: '',                 // override websocket url, e.g. ?ws=ws://jetson:8000/ws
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

export function readout() {
  return [
    `sim ${params.SIM_RESOLUTION}  dye ${params.DYE_RESOLUTION}`,
    `curl ${params.CURL}  pressure_iters ${params.PRESSURE_ITERATIONS}`,
    `dissipation dye ${params.DENSITY_DISSIPATION} vel ${params.VELOCITY_DISSIPATION}`,
    `splat force ${params.SPLAT_FORCE} radius ${params.SPLAT_RADIUS}`,
    `bloom ${params.BLOOM ? params.BLOOM_INTENSITY : 'off'}  sparkles ${params.SPARKLES ? 'on' : 'off'}`,
  ].join('\n');
}
