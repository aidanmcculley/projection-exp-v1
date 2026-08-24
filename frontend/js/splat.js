// Splat injection: a velocity impulse plus glowing dye at a normalized point.
// Coordinates arrive with (0,0) = top-left (packet convention); GL textures
// are bottom-left, so y is flipped here — the single place that handles it.

import { blit } from './gl.js';
import { params } from './params.js';

export function splat(gl, fluid, x, y, dx, dy, color, radiusScale = 1) {
  const p = fluid.programs.splat;
  const glY = 1 - y;
  const aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
  const radius = correctRadius(params.SPLAT_RADIUS / 100 * radiusScale, aspect);

  p.bind();
  gl.uniform2f(p.uniforms.texelSize, fluid.velocity.texelSizeX, fluid.velocity.texelSizeY);
  gl.uniform1f(p.uniforms.uAspectRatio, aspect);
  gl.uniform2f(p.uniforms.uPoint, x, glY);
  gl.uniform1f(p.uniforms.uRadius, radius);
  gl.uniform1f(p.uniforms.uHardness, params.SPLAT_HARDNESS);

  // Velocity impulse: dx/dy are normalized-units-per-second; flip y for GL.
  gl.uniform1i(p.uniforms.uTarget, fluid.velocity.read.attach(0));
  gl.uniform3f(p.uniforms.uColor, dx * params.SPLAT_FORCE / 1000, -dy * params.SPLAT_FORCE / 1000, 0);
  blit(gl, fluid.velocity.write);
  fluid.velocity.swap();

  gl.uniform1i(p.uniforms.uTarget, fluid.dye.read.attach(0));
  gl.uniform3f(p.uniforms.uColor, color[0], color[1], color[2]);
  blit(gl, fluid.dye.write);
  fluid.dye.swap();

  // Droplet spray: every input path (pose, mouse, fake) funnels through here.
  fluid.particles?.queueSpawn(x, glY, dx, -dy, Math.hypot(dx, dy));
}

function correctRadius(radius, aspect) {
  return aspect > 1 ? radius * aspect : radius;
}

// Dye payload for a moving keypoint: intensity in R proportional to speed,
// subtle per-person hue in G/B.
export function glowColor(speed, hueSeed = 0) {
  const intensity = Math.min(speed * params.DYE_PER_SPEED, params.DYE_MAX);
  const g = intensity * (0.25 + 0.2 * Math.abs(Math.sin(hueSeed * 2.399)));
  const b = intensity * (0.25 + 0.2 * Math.abs(Math.cos(hueSeed * 1.713)));
  return [intensity, g, b];
}
