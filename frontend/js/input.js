// Pointer (mouse/touch) input — always active, so the visuals are
// explorable on any machine with no backend.

import { splat, glowColor } from './splat.js';

export function attachPointerInput(canvas, gl, fluid) {
  const pointers = new Map();

  function norm(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    const p = norm(e);
    pointers.set(e.pointerId, { ...p, t: performance.now() });
  });

  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = performance.now();
    const p = norm(e);
    const dt = Math.max((now - prev.t) / 1000, 1 / 240);
    const vx = (p.x - prev.x) / dt;
    const vy = (p.y - prev.y) / dt;
    const speed = Math.hypot(vx, vy);
    splat(gl, fluid, p.x, p.y, vx, vy, glowColor(Math.min(speed, 2), e.pointerId));
    pointers.set(e.pointerId, { ...p, t: now });
  });

  const clear = (e) => pointers.delete(e.pointerId);
  canvas.addEventListener('pointerup', clear);
  canvas.addEventListener('pointercancel', clear);
  canvas.addEventListener('pointerleave', clear);
}
