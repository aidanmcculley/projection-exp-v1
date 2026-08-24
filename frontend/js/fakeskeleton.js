// Synthetic skeletons for laptop development: two "dancers" whose keypoints
// ride Lissajous curves. Emits packets in the exact pose-service schema and
// feeds them through the same SkeletonInput.handlePacket path.

import { KP } from './skeleton.js';

// Rough body offsets (normalized units) relative to a person's centroid,
// [dx, dy]: y grows downward like the packet convention.
const BODY = {
  [KP.NOSE]: [0, -0.16],
  [KP.L_SHOULDER]: [-0.05, -0.10], [KP.R_SHOULDER]: [0.05, -0.10],
  [KP.L_ELBOW]: [-0.09, -0.03], [KP.R_ELBOW]: [0.09, -0.03],
  [KP.L_WRIST]: [-0.12, 0.04], [KP.R_WRIST]: [0.12, 0.04],
  [KP.L_HIP]: [-0.04, 0.05], [KP.R_HIP]: [0.04, 0.05],
  [KP.L_KNEE]: [-0.05, 0.14], [KP.R_KNEE]: [0.05, 0.14],
  [KP.L_ANKLE]: [-0.05, 0.22], [KP.R_ANKLE]: [0.05, 0.22],
};

const PEOPLE = [
  { id: 1, cx: 0.32, cy: 0.5, ax: 0.18, ay: 0.22, fx: 0.21, fy: 0.16, phase: 0 },
  { id: 2, cx: 0.68, cy: 0.5, ax: 0.16, ay: 0.20, fx: 0.17, fy: 0.23, phase: 2.1 },
];

// Limbs wave with their own phase so arms sweep rather than translate rigidly.
const LIMB_WAVE = {
  [KP.L_WRIST]: 2.2, [KP.R_WRIST]: 2.6,
  [KP.L_ELBOW]: 1.4, [KP.R_ELBOW]: 1.7,
  [KP.L_ANKLE]: 0.9, [KP.R_ANKLE]: 1.1,
};

export class FakeSkeleton {
  constructor(skeletonInput) {
    this.skeletonInput = skeletonInput;
    this.prev = new Map(); // `${personId}:${kpIndex}` -> {x, y}
    this.seq = 0;
    this.lastT = null;
  }

  update(timeSec) {
    const dt = this.lastT == null ? 1 / 60 : Math.max(timeSec - this.lastT, 1 / 240);
    this.lastT = timeSec;

    const people = PEOPLE.map((p) => {
      const cx = p.cx + p.ax * Math.sin(2 * Math.PI * p.fx * timeSec + p.phase);
      const cy = p.cy + p.ay * Math.sin(2 * Math.PI * p.fy * timeSec + p.phase * 1.3);
      const kp = [];
      for (const [iStr, [dx, dy]] of Object.entries(BODY)) {
        const i = Number(iStr);
        const wave = LIMB_WAVE[i] ?? 0.3;
        const wob = 0.03 * wave;
        const x = cx + dx + wob * Math.sin(timeSec * (1.5 + wave) + i + p.phase);
        const y = cy + dy + wob * Math.cos(timeSec * (1.2 + wave) + i * 1.7 + p.phase);
        const key = `${p.id}:${i}`;
        const prev = this.prev.get(key);
        const vx = prev ? (x - prev.x) / dt : 0;
        const vy = prev ? (y - prev.y) / dt : 0;
        this.prev.set(key, { x, y });
        kp.push({ i, x, y, vx, vy, c: 0.95 });
      }
      return { id: p.id, score: 0.9, kp };
    });

    this.skeletonInput.handlePacket({
      t: Date.now(),
      seq: this.seq++,
      fps: 30,
      people,
    });
  }
}
