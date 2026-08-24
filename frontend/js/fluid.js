// GPU stable-fluids sim: FBO ownership + the per-frame step.
// Pass order: curl -> vorticity -> divergence -> pressure clear ->
// Jacobi iterations -> gradient subtract -> advect velocity -> advect dye.

import { Program, createFBO, createDoubleFBO, getFormats, blit } from './gl.js';
import * as S from './shaders.js';
import { params } from './params.js';

export class Fluid {
  constructor(gl, caps) {
    this.gl = gl;
    this.caps = caps;
    this.formats = getFormats(gl, caps);

    const defines = caps.supportLinearFiltering ? [] : ['MANUAL_FILTERING'];
    this.programs = {
      copy: new Program(gl, S.baseVertex, S.copyFrag),
      clear: new Program(gl, S.baseVertex, S.clearFrag),
      splat: new Program(gl, S.baseVertex, S.splatFrag),
      advection: new Program(gl, S.baseVertex, S.advectionFrag, defines),
      curl: new Program(gl, S.baseVertex, S.curlFrag),
      vorticity: new Program(gl, S.baseVertex, S.vorticityFrag),
      divergence: new Program(gl, S.baseVertex, S.divergenceFrag),
      pressure: new Program(gl, S.baseVertex, S.pressureFrag),
      gradientSubtract: new Program(gl, S.baseVertex, S.gradientSubtractFrag),
    };

    this.initFramebuffers();
  }

  getResolution(request) {
    const gl = this.gl;
    let aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
    if (aspect < 1) aspect = 1 / aspect;
    const max = Math.round(request * aspect);
    const min = Math.round(request);
    return gl.drawingBufferWidth > gl.drawingBufferHeight
      ? { width: max, height: min }
      : { width: min, height: max };
  }

  initFramebuffers() {
    const gl = this.gl;
    const f = this.formats;
    const sim = this.getResolution(params.SIM_RESOLUTION);
    const dye = this.getResolution(params.DYE_RESOLUTION);

    this.velocity?.dispose();
    this.dye?.dispose();
    this.curl?.dispose();
    this.divergence?.dispose();
    this.pressure?.dispose();

    this.velocity = createDoubleFBO(gl, sim.width, sim.height, f.rg.internal, f.rg.format, f.rg.type, f.filter);
    this.dye = createDoubleFBO(gl, dye.width, dye.height, f.rgba.internal, f.rgba.format, f.rgba.type, f.filter);
    this.curl = createFBO(gl, sim.width, sim.height, f.r.internal, f.r.format, f.r.type, gl.NEAREST);
    this.divergence = createFBO(gl, sim.width, sim.height, f.r.internal, f.r.format, f.r.type, gl.NEAREST);
    this.pressure = createDoubleFBO(gl, sim.width, sim.height, f.r.internal, f.r.format, f.r.type, gl.NEAREST);
  }

  resizeIfNeeded() {
    const dye = this.getResolution(params.DYE_RESOLUTION);
    if (dye.width !== this.dye.width || dye.height !== this.dye.height) {
      this.initFramebuffers();
    }
  }

  step(dt) {
    const gl = this.gl;
    const p = this.programs;
    const velocity = this.velocity;

    gl.disable(gl.BLEND);

    p.curl.bind();
    gl.uniform2f(p.curl.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.curl.uniforms.uVelocity, velocity.read.attach(0));
    blit(gl, this.curl);

    p.vorticity.bind();
    gl.uniform2f(p.vorticity.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.vorticity.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(p.vorticity.uniforms.uCurl, this.curl.attach(1));
    gl.uniform1f(p.vorticity.uniforms.curl, params.CURL);
    gl.uniform1f(p.vorticity.uniforms.dt, dt);
    blit(gl, velocity.write);
    velocity.swap();

    p.divergence.bind();
    gl.uniform2f(p.divergence.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.divergence.uniforms.uVelocity, velocity.read.attach(0));
    blit(gl, this.divergence);

    p.clear.bind();
    gl.uniform2f(p.clear.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.clear.uniforms.uTexture, this.pressure.read.attach(0));
    gl.uniform1f(p.clear.uniforms.uValue, params.PRESSURE);
    blit(gl, this.pressure.write);
    this.pressure.swap();

    p.pressure.bind();
    gl.uniform2f(p.pressure.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.pressure.uniforms.uDivergence, this.divergence.attach(0));
    for (let i = 0; i < params.PRESSURE_ITERATIONS; i++) {
      gl.uniform1i(p.pressure.uniforms.uPressure, this.pressure.read.attach(1));
      blit(gl, this.pressure.write);
      this.pressure.swap();
    }

    p.gradientSubtract.bind();
    gl.uniform2f(p.gradientSubtract.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    gl.uniform1i(p.gradientSubtract.uniforms.uPressure, this.pressure.read.attach(0));
    gl.uniform1i(p.gradientSubtract.uniforms.uVelocity, velocity.read.attach(1));
    blit(gl, velocity.write);
    velocity.swap();

    p.advection.bind();
    gl.uniform2f(p.advection.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
    if (!this.caps.supportLinearFiltering) {
      gl.uniform2f(p.advection.uniforms.dyeTexelSize, velocity.texelSizeX, velocity.texelSizeY);
    }
    const velId = velocity.read.attach(0);
    gl.uniform1i(p.advection.uniforms.uVelocity, velId);
    gl.uniform1i(p.advection.uniforms.uSource, velId);
    gl.uniform1f(p.advection.uniforms.dt, dt);
    gl.uniform1f(p.advection.uniforms.dissipation, params.VELOCITY_DISSIPATION);
    blit(gl, velocity.write);
    velocity.swap();

    if (!this.caps.supportLinearFiltering) {
      gl.uniform2f(p.advection.uniforms.dyeTexelSize, this.dye.texelSizeX, this.dye.texelSizeY);
    }
    gl.uniform1i(p.advection.uniforms.uVelocity, velocity.read.attach(0));
    gl.uniform1i(p.advection.uniforms.uSource, this.dye.read.attach(1));
    gl.uniform1f(p.advection.uniforms.dissipation, params.DENSITY_DISSIPATION);
    blit(gl, this.dye.write);
    this.dye.swap();
  }
}
