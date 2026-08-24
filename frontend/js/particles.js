// GPU droplet spray: 16k+ point-sprite droplets living in ping-pong state
// textures, spawned by fast splats (ring buffer, no CPU readback), flung by
// the fluid velocity field, and rendered twice per frame — a faint deposit
// into the dye (wakes that advect and bloom) and a crisp additive overlay.

import { Program, createDoubleFBO, blit } from './gl.js';
import * as S from './shaders.js';
import { params } from './params.js';

const MAX_SPAWN_POINTS = 8;

export class ParticleSystem {
  constructor(gl, caps) {
    this.gl = gl;
    // Needs float state textures; on the RGBA8 degraded path droplets are off.
    this.enabled = caps.floatRenderable;
    if (!this.enabled) {
      console.warn('Droplets disabled: no float render targets');
      return;
    }

    const type = caps.supportFloat32Renderable ? gl.FLOAT : gl.HALF_FLOAT;
    const internal = caps.supportFloat32Renderable ? gl.RGBA32F : gl.RGBA16F;
    if (!caps.supportFloat32Renderable) {
      console.warn('Droplet positions in half floats (~1px jitter)');
    }

    this.res = Math.max(16, Math.round(params.DROPLET_RES));
    this.numParticles = this.res * this.res;
    this.drawCount = this.numParticles; // auto-degrade lever (also ring size)
    this.cursor = 0;
    this.pending = [];

    this.posvel = createDoubleFBO(gl, this.res, this.res, internal, gl.RGBA, type, gl.NEAREST);
    this.meta = createDoubleFBO(gl, this.res, this.res, internal, gl.RGBA, type, gl.NEAREST);

    this.programs = {
      const: new Program(gl, S.baseVertex, S.constFrag),
      posvel: new Program(gl, S.baseVertex, S.particlePosVelFrag),
      meta: new Program(gl, S.baseVertex, S.particleMetaFrag),
      droplet: new Program(gl, S.dropletVertex, S.dropletFrag),
    };

    this.emptyVao = gl.createVertexArray();

    const maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
    if (maxPoint < 4) console.warn(`Small max point size (${maxPoint}) — droplets may look uniform`);

    this.reset();
  }

  reset() {
    const gl = this.gl;
    const c = this.programs.const;
    c.bind();
    gl.disable(gl.BLEND);
    gl.uniform2f(c.uniforms.texelSize, 1 / this.res, 1 / this.res);
    // Park everything offscreen, dead (age 1 >= life 0).
    gl.uniform4f(c.uniforms.uValue, -10, -10, 0, 0);
    blit(gl, this.posvel.read);
    blit(gl, this.posvel.write);
    gl.uniform4f(c.uniforms.uValue, 1, 0, 0, 1);
    blit(gl, this.meta.read);
    blit(gl, this.meta.write);
    this.cursor = 0;
  }

  // Called from splat.js for every splat; x/y/vx/vy in GL coords (y up), uv/s.
  queueSpawn(x, y, vx, vy, speed) {
    if (!this.enabled || !params.DROPLETS) return;
    if (speed < params.DROPLET_SPEED_MIN) return;
    this.pending.push({ x, y, vx, vy, speed });
  }

  update(dt, fluid, timeSec) {
    if (!this.enabled) return;
    if (!params.DROPLETS) {
      this.pending.length = 0;
      return;
    }
    const gl = this.gl;

    // Keep the strongest spawn points this frame.
    this.pending.sort((a, b) => b.speed - a.speed);
    const points = this.pending.slice(0, MAX_SPAWN_POINTS);
    const totalScale = points.reduce((s, e) => s + Math.min(e.speed / 1.5, 1), 0);
    const maxSpawn = Math.floor(this.drawCount / 40);
    const spawnCount = Math.min(Math.round(params.SPAWN_PER_SPLAT * totalScale), maxSpawn);
    this.pending.length = 0;

    const spawnPos = new Float32Array(MAX_SPAWN_POINTS * 4);
    const spawnSpeed = new Float32Array(MAX_SPAWN_POINTS);
    for (let i = 0; i < points.length; i++) {
      spawnPos.set([points[i].x, points[i].y, points[i].vx, points[i].vy], i * 4);
      spawnSpeed[i] = Math.min(points[i].speed, 2.5);
    }

    gl.disable(gl.BLEND);
    for (const name of ['posvel', 'meta']) {
      const p = this.programs[name];
      p.bind();
      gl.uniform2f(p.uniforms.texelSize, 1 / this.res, 1 / this.res);
      gl.uniform1i(p.uniforms.uPosVel, this.posvel.read.attach(0));
      gl.uniform1i(p.uniforms.uMeta, this.meta.read.attach(1));
      gl.uniform1i(p.uniforms.uVelocity, fluid.velocity.read.attach(2));
      gl.uniform2f(p.uniforms.uSimTexel, fluid.velocity.texelSizeX, fluid.velocity.texelSizeY);
      gl.uniform1f(p.uniforms.dt, dt);
      gl.uniform1f(p.uniforms.uTime, timeSec % 1000);
      gl.uniform1f(p.uniforms.uGravity, params.DROPLET_GRAVITY);
      gl.uniform1f(p.uniforms.uDrag, params.DROPLET_DRAG);
      gl.uniform1f(p.uniforms.uDamp, params.DROPLET_DAMP);
      gl.uniform1f(p.uniforms.uLifeBase, params.DROPLET_LIFE);
      gl.uniform1i(p.uniforms.uTexSide, this.res);
      gl.uniform1i(p.uniforms.uRingSize, this.drawCount);
      gl.uniform1i(p.uniforms.uSpawnStart, this.cursor);
      gl.uniform1i(p.uniforms.uSpawnCount, points.length ? spawnCount : 0);
      gl.uniform1i(p.uniforms.uNumSpawn, Math.max(points.length, 1));
      gl.uniform4fv(p.uniforms['uSpawnPos[0]'], spawnPos);
      gl.uniform1fv(p.uniforms['uSpawnSpeed[0]'], spawnSpeed);
      blit(gl, name === 'posvel' ? this.posvel.write : this.meta.write);
    }
    this.posvel.swap();
    this.meta.swap();

    if (points.length && spawnCount > 0) {
      this.cursor = (this.cursor + spawnCount) % this.drawCount;
    }
  }

  // Faint wakes into the dye field (advected next frame, feeds bloom).
  deposit(fluid) {
    if (!this.active()) return;
    this.drawPoints(fluid.dye.read, params.DROPLET_DEPOSIT, fluid.dye.read.height / 1080);
  }

  // Crisp spray over the tonemapped image.
  renderOverlay() {
    if (!this.active()) return;
    this.drawPoints(null, 1.0, this.gl.drawingBufferHeight / 1080);
  }

  active() {
    return this.enabled && params.DROPLETS;
  }

  drawPoints(target, intensity, pointScale) {
    const gl = this.gl;
    const p = this.programs.droplet;
    p.bind();
    gl.uniform1i(p.uniforms.uPosVel, this.posvel.read.attach(0));
    gl.uniform1i(p.uniforms.uMeta, this.meta.read.attach(1));
    gl.uniform1i(p.uniforms.uTexSide, this.res);
    gl.uniform1f(p.uniforms.uPointScale, Math.max(pointScale, 0.25) * 2.0);
    gl.uniform1f(p.uniforms.uIntensity, intensity);

    if (target == null) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      gl.viewport(0, 0, target.width, target.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.POINTS, 0, this.drawCount);
    gl.bindVertexArray(gl.quadVao);
    gl.disable(gl.BLEND);
  }

  dispose() {
    if (!this.enabled) return;
    this.posvel.dispose();
    this.meta.dispose();
  }
}
