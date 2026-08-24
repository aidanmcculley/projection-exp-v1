// Boot + frame loop: GL init, sim step, render, inputs, keyboard, and the
// FPS-based auto-degrade that keeps the Jetson smooth.

import { params, applyUrlOverrides, readout } from './params.js';
import { initGL } from './gl.js';
import { Fluid } from './fluid.js';
import { Renderer } from './render.js';
import { ParticleSystem } from './particles.js';
import { attachPointerInput } from './input.js';
import { SkeletonInput, drawDebugOverlay } from './skeleton.js';
import { FakeSkeleton } from './fakeskeleton.js';

applyUrlOverrides();

const canvas = document.getElementById('glcanvas');
const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const readoutEl = document.getElementById('readout');
const errorEl = document.getElementById('error');

let gl, caps, fluid, renderer, particles, skeleton, fake;

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.floor(canvas.clientWidth * dpr);
  const h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    overlay.width = w;
    overlay.height = h;
    return true;
  }
  return false;
}

try {
  resizeCanvas();
  ({ gl, caps } = initGL(canvas));
  fluid = new Fluid(gl, caps);
  renderer = new Renderer(gl, caps);
  particles = new ParticleSystem(gl, caps);
  fluid.particles = particles; // splat.js spawns droplets through this handle
  attachPointerInput(canvas, gl, fluid);
  skeleton = new SkeletonInput(gl, fluid, statusEl);
  skeleton.connect();
  fake = new FakeSkeleton(skeleton);
  // Console/debug handle (also used by automated tests).
  window.__biolum = {
    gl, caps, fluid, renderer, particles, skeleton, params,
    // Float readback of any FBO region — verification helper.
    readFBO(fbo, x, y, w, h) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fbo);
      const buf = new Float32Array(w * h * 4);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, buf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return Array.from(buf);
    },
  };
} catch (e) {
  errorEl.textContent = String(e.message || e);
  errorEl.style.display = 'block';
  throw e;
}

// ---- keyboard -------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  switch (e.key.toLowerCase()) {
    case 'f':
      params.FAKE = !params.FAKE;
      break;
    case 'd':
      params.DEBUG = !params.DEBUG;
      if (!params.DEBUG) overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
      break;
    case 'g':
      readoutEl.style.display = readoutEl.style.display === 'block' ? 'none' : 'block';
      break;
    case 'b':
      params.BLOOM = !params.BLOOM;
      break;
    case 'm':
      params.MACCORMACK = !params.MACCORMACK;
      break;
    case 's':
      params.SHADING = !params.SHADING;
      break;
    case 'p':
      params.DROPLETS = !params.DROPLETS;
      break;
  }
});

// ---- auto-degrade ---------------------------------------------------------
// Ordered ladder: one step per sustained (2s) dip below 45fps. Droplets and
// MacCormack are the new marginal costs and go first; shading is the
// headline look, so it goes last.
const DEGRADE_LADDER = [
  ['droplets 8k', () => particles.enabled && (particles.drawCount = Math.floor(particles.numParticles / 2))],
  ['droplets 4k', () => particles.enabled && (particles.drawCount = Math.floor(particles.numParticles / 4))],
  ['maccormack off', () => params.MACCORMACK && !(params.MACCORMACK = false)],
  ['dye 720', () => params.DYE_RESOLUTION > 720 && (params.DYE_RESOLUTION = 720, fluid.initFramebuffers(), true)],
  ['droplets off', () => params.DROPLETS && !(params.DROPLETS = false)],
  ['dye 512', () => params.DYE_RESOLUTION > 512 && (params.DYE_RESOLUTION = 512, fluid.initFramebuffers(), true)],
  ['bloom off', () => params.BLOOM && !(params.BLOOM = false)],
  ['shading off', () => params.SHADING && !(params.SHADING = false)],
];
let degradeStep = 0;
let slowSince = null;
let fpsEMA = 60;

function autoDegrade(now, dt) {
  fpsEMA = 0.95 * fpsEMA + 0.05 * (1 / dt);
  if (!params.AUTODEGRADE) return;
  if (fpsEMA < 45) {
    if (slowSince == null) slowSince = now;
    if (now - slowSince > 2000) {
      while (degradeStep < DEGRADE_LADDER.length) {
        const [label, apply] = DEGRADE_LADDER[degradeStep++];
        if (apply()) {
          console.warn(`auto-degrade: ${label}`);
          break;
        }
      }
      slowSince = null;
      fpsEMA = 60;
    }
  } else {
    slowSince = null;
  }
}

// ---- frame loop -----------------------------------------------------------
let lastTime = performance.now();

function frame(nowMs) {
  const dt = Math.min((nowMs - lastTime) / 1000, 1 / 30);
  lastTime = nowMs;
  const timeSec = nowMs / 1000;

  if (resizeCanvas()) {
    fluid.initFramebuffers();
    renderer.initBloomFramebuffers();
  }

  if (params.FAKE) fake.update(timeSec);

  const simDt = dt > 0 ? dt : 1 / 60;
  fluid.step(simDt);
  particles.update(simDt, fluid, timeSec);
  particles.deposit(fluid);          // faint wakes into the dye (pre-bloom)
  renderer.render(fluid, timeSec);
  particles.renderOverlay();         // crisp spray above the tonemap

  if (params.DEBUG) {
    drawDebugOverlay(overlay.getContext('2d'), skeleton.lastPacket);
  }
  if (readoutEl.style.display === 'block') {
    readoutEl.textContent = `fps ${fpsEMA.toFixed(0)}\n${readout({
      maccormack: params.MACCORMACK && fluid.canMacCormack ? 'on' : 'off',
      droplets: particles.active() ? `${particles.drawCount}/${particles.numParticles}` : 'off',
    })}`;
  }

  autoDegrade(nowMs, dt > 0 ? dt : 1 / 60);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
