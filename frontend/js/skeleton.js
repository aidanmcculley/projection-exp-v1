// WebSocket client + keypoint -> splat mapping. The same handlePacket path
// is used by the live pose service and by fakeskeleton.js, so laptop dev
// exercises exactly the production code.

import { splat, glowColor } from './splat.js';
import { params } from './params.js';

// COCO keypoint indices.
export const KP = {
  NOSE: 0, L_EYE: 1, R_EYE: 2, L_EAR: 3, R_EAR: 4,
  L_SHOULDER: 5, R_SHOULDER: 6, L_ELBOW: 7, R_ELBOW: 8,
  L_WRIST: 9, R_WRIST: 10, L_HIP: 11, R_HIP: 12,
  L_KNEE: 13, R_KNEE: 14, L_ANKLE: 15, R_ANKLE: 16,
};

// How strongly each keypoint stirs the water. Eyes/ears are skipped.
const WEIGHTS = {
  [KP.NOSE]: 0.4,
  [KP.L_SHOULDER]: 0.25, [KP.R_SHOULDER]: 0.25,
  [KP.L_ELBOW]: 0.5, [KP.R_ELBOW]: 0.5,
  [KP.L_WRIST]: 1.0, [KP.R_WRIST]: 1.0,
  [KP.L_HIP]: 0.25, [KP.R_HIP]: 0.25,
  [KP.L_KNEE]: 0.5, [KP.R_KNEE]: 0.5,
  [KP.L_ANKLE]: 0.7, [KP.R_ANKLE]: 0.7,
};

// Limb segments that get interpolated splats so sweeping arms leave ribbons.
const LIMBS = [
  [KP.L_WRIST, KP.L_ELBOW], [KP.L_ELBOW, KP.L_SHOULDER],
  [KP.R_WRIST, KP.R_ELBOW], [KP.R_ELBOW, KP.R_SHOULDER],
  [KP.L_ANKLE, KP.L_KNEE], [KP.L_KNEE, KP.L_HIP],
  [KP.R_ANKLE, KP.R_KNEE], [KP.R_KNEE, KP.R_HIP],
];

const LIMB_STEPS = 3;
const LIMB_STRENGTH = 0.4;

export class SkeletonInput {
  constructor(gl, fluid, statusEl) {
    this.gl = gl;
    this.fluid = fluid;
    this.statusEl = statusEl;
    this.lastPacket = null;
    this.ws = null;
    this.backoffIndex = 0;
    this.backoffs = [1000, 2000, 5000];
    this.closed = false;
    this.hideTimer = null;
  }

  connect() {
    const url = params.WS_URL ||
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.setStatus('reconnecting');
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.backoffIndex = 0;
      this.setStatus('connected');
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => this.statusEl?.classList.add('hidden'), 3000);
    };
    ws.onmessage = (ev) => {
      try {
        this.handlePacket(JSON.parse(ev.data));
      } catch (e) {
        console.warn('bad packet', e);
      }
    };
    ws.onclose = () => { if (!this.closed) this.scheduleReconnect(); };
    ws.onerror = () => ws.close();
  }

  scheduleReconnect() {
    this.setStatus('reconnecting');
    const delay = this.backoffs[Math.min(this.backoffIndex++, this.backoffs.length - 1)];
    setTimeout(() => this.connect(), delay);
  }

  setStatus(cls) {
    if (!this.statusEl) return;
    this.statusEl.classList.remove('connected', 'reconnecting', 'hidden');
    this.statusEl.classList.add(cls);
  }

  // packet: { t, seq, fps, people: [{id, score, kp: [{i,x,y,vx,vy,c}]}] }
  handlePacket(packet) {
    this.lastPacket = packet;
    if (!packet.people) return;
    for (const person of packet.people) {
      const byIndex = new Map();
      for (const kp of person.kp) byIndex.set(kp.i, kp);

      for (const kp of person.kp) {
        const weight = WEIGHTS[kp.i];
        if (!weight) continue;
        this.emitSplat(kp, weight, person.id);
      }

      if (params.LIMB_SPLATS) {
        for (const [a, b] of LIMBS) {
          const ka = byIndex.get(a);
          const kb = byIndex.get(b);
          if (!ka || !kb) continue;
          for (let s = 1; s <= LIMB_STEPS; s++) {
            const t = s / (LIMB_STEPS + 1);
            const interp = {
              i: -1,
              x: ka.x + (kb.x - ka.x) * t,
              y: ka.y + (kb.y - ka.y) * t,
              vx: ka.vx + (kb.vx - ka.vx) * t,
              vy: ka.vy + (kb.vy - ka.vy) * t,
            };
            this.emitSplat(interp, LIMB_STRENGTH, person.id);
          }
        }
      }
    }
  }

  emitSplat(kp, weight, personId) {
    if (kp.x < -0.05 || kp.x > 1.05 || kp.y < -0.05 || kp.y > 1.05) return;
    const speed = Math.hypot(kp.vx, kp.vy);
    if (speed < params.SPEED_DEADZONE) return;
    const clamped = Math.min(speed, 2);
    const radiusScale = (0.5 + 0.5 * Math.min(clamped / 1.5, 1)) * (0.6 + 0.4 * weight);
    splat(
      this.gl, this.fluid,
      kp.x, kp.y,
      kp.vx * weight, kp.vy * weight,
      glowColor(clamped * weight, personId ?? 0),
      radiusScale
    );
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

// Debug overlay: draws keypoints/IDs/velocity vectors of the last packet.
export function drawDebugOverlay(ctx, packet) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  if (!packet?.people) return;
  ctx.font = '14px monospace';
  for (const person of packet.people) {
    const hue = ((person.id ?? 0) * 47) % 360;
    ctx.fillStyle = `hsl(${hue} 80% 60%)`;
    ctx.strokeStyle = ctx.fillStyle;
    for (const kp of person.kp) {
      const x = kp.x * w;
      const y = kp.y * h;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + kp.vx * w * 0.25, y + kp.vy * h * 0.25);
      ctx.stroke();
    }
    const head = person.kp.find((k) => k.i === KP.NOSE) ?? person.kp[0];
    if (head) ctx.fillText(`#${person.id}`, head.x * w + 8, head.y * h - 8);
  }
}
