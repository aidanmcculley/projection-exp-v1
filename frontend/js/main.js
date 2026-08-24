// Boot + frame loop: GL init, sim step, render, inputs, keyboard, and the
// FPS-based auto-degrade that keeps the Jetson smooth.

import { params, applyUrlOverrides, readout } from './params.js';
import { initGL } from './gl.js';
import { Fluid } from './fluid.js';
import { Renderer } from './render.js';
import { attachPointerInput } from './input.js';
import { SkeletonInput, drawDebugOverlay } from './skeleton.js';
import { FakeSkeleton } from './fakeskeleton.js';

applyUrlOverrides();

const canvas = document.getElementById('glcanvas');
const overlay = document.getElementById('overlay');
const statusEl = document.getElementById('status');
const readoutEl = document.getElementById('readout');
const errorEl = document.getElementById('error');

let gl, caps, fluid, renderer, skeleton, fake;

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
  attachPointerInput(canvas, gl, fluid);
  skeleton = new SkeletonInput(gl, fluid, statusEl);
  skeleton.connect();
  fake = new FakeSkeleton(skeleton);
  // Console/debug handle (also used by automated tests).
  window.__biolum = { gl, caps, fluid, renderer, skeleton, params };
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
  }
});

// ---- auto-degrade ---------------------------------------------------------
const DYE_STEPS = [1024, 720, 512];
let slowSince = null;
let fpsEMA = 60;

function autoDegrade(now, dt) {
  fpsEMA = 0.95 * fpsEMA + 0.05 * (1 / dt);
  if (fpsEMA < 45) {
    if (slowSince == null) slowSince = now;
    if (now - slowSince > 2000) {
      const idx = DYE_STEPS.findIndex((r) => r < params.DYE_RESOLUTION);
      if (idx >= 0) {
        params.DYE_RESOLUTION = DYE_STEPS[idx];
        fluid.initFramebuffers();
        console.warn(`auto-degrade: dye resolution -> ${params.DYE_RESOLUTION}`);
      } else if (params.BLOOM) {
        params.BLOOM = false;
        console.warn('auto-degrade: bloom off');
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

  fluid.step(dt > 0 ? dt : 1 / 60);
  renderer.render(fluid, timeSec);

  if (params.DEBUG) {
    drawDebugOverlay(overlay.getContext('2d'), skeleton.lastPacket);
  }
  if (readoutEl.style.display === 'block') {
    readoutEl.textContent = `fps ${fpsEMA.toFixed(0)}\n${readout()}`;
  }

  autoDegrade(nowMs, dt > 0 ? dt : 1 / 60);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
