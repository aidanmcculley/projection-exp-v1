// Display: bloom mip chain over the dye field, then the bioluminescent
// grading pass to the screen.

import { Program, createFBO, getFormats, blit } from './gl.js';
import * as S from './shaders.js';
import { params } from './params.js';

export class Renderer {
  constructor(gl, caps) {
    this.gl = gl;
    this.caps = caps;
    this.formats = getFormats(gl, caps);
    this.programs = {
      bloomPrefilter: new Program(gl, S.baseVertex, S.bloomPrefilterFrag),
      bloomBlur: new Program(gl, S.baseVertex, S.bloomBlurFrag),
      bloomFinal: new Program(gl, S.baseVertex, S.bloomFinalFrag),
      display: new Program(gl, S.baseVertex, S.displayFrag),
    };
    this.bloomFramebuffers = [];
    this.initBloomFramebuffers();
  }

  initBloomFramebuffers() {
    const gl = this.gl;
    const f = this.formats;
    let res = { width: gl.drawingBufferWidth >> 1, height: gl.drawingBufferHeight >> 1 };

    for (const fb of this.bloomFramebuffers) fb.dispose();
    this.bloom?.dispose();
    this.bloomFramebuffers = [];

    this.bloom = createFBO(gl, res.width, res.height, f.rgba.internal, f.rgba.format, f.rgba.type, gl.LINEAR);
    for (let i = 0; i < params.BLOOM_ITERATIONS; i++) {
      const width = res.width >> (i + 1);
      const height = res.height >> (i + 1);
      if (width < 2 || height < 2) break;
      this.bloomFramebuffers.push(
        createFBO(gl, width, height, f.rgba.internal, f.rgba.format, f.rgba.type, gl.LINEAR)
      );
    }
  }

  applyBloom(source, destination) {
    const gl = this.gl;
    const p = this.programs;
    if (this.bloomFramebuffers.length < 2) return;

    gl.disable(gl.BLEND);

    const knee = params.BLOOM_THRESHOLD * params.BLOOM_SOFT_KNEE + 0.0001;
    p.bloomPrefilter.bind();
    gl.uniform2f(p.bloomPrefilter.uniforms.texelSize, source.texelSizeX, source.texelSizeY);
    gl.uniform3f(p.bloomPrefilter.uniforms.curve,
      params.BLOOM_THRESHOLD - knee, knee * 2, 0.25 / knee);
    gl.uniform1f(p.bloomPrefilter.uniforms.threshold, params.BLOOM_THRESHOLD);
    gl.uniform1i(p.bloomPrefilter.uniforms.uTexture, source.attach(0));
    let last = destination;
    blit(gl, last);

    p.bloomBlur.bind();
    for (const dest of this.bloomFramebuffers) {
      gl.uniform2f(p.bloomBlur.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
      gl.uniform1i(p.bloomBlur.uniforms.uTexture, last.attach(0));
      blit(gl, dest);
      last = dest;
    }

    gl.blendFunc(gl.ONE, gl.ONE);
    gl.enable(gl.BLEND);
    for (let i = this.bloomFramebuffers.length - 2; i >= 0; i--) {
      const baseTex = this.bloomFramebuffers[i];
      gl.uniform2f(p.bloomBlur.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
      gl.uniform1i(p.bloomBlur.uniforms.uTexture, last.attach(0));
      blit(gl, baseTex);
      last = baseTex;
    }
    gl.disable(gl.BLEND);

    p.bloomFinal.bind();
    gl.uniform2f(p.bloomFinal.uniforms.texelSize, last.texelSizeX, last.texelSizeY);
    gl.uniform1i(p.bloomFinal.uniforms.uTexture, last.attach(0));
    gl.uniform1f(p.bloomFinal.uniforms.intensity, params.BLOOM_INTENSITY);
    blit(gl, destination);
  }

  render(fluid, timeSec) {
    const gl = this.gl;
    const p = this.programs;
    const bloomOn = params.BLOOM && this.bloomFramebuffers.length >= 2;

    if (bloomOn) this.applyBloom(fluid.dye.read, this.bloom);

    gl.disable(gl.BLEND);
    p.display.bind();
    gl.uniform2f(p.display.uniforms.texelSize, 1 / gl.drawingBufferWidth, 1 / gl.drawingBufferHeight);
    gl.uniform1i(p.display.uniforms.uTexture, fluid.dye.read.attach(0));
    gl.uniform1i(p.display.uniforms.uBloom, bloomOn ? this.bloom.attach(1) : fluid.dye.read.attach(0));
    gl.uniform1f(p.display.uniforms.uTime, timeSec);
    gl.uniform1f(p.display.uniforms.uBackgroundLevel, params.BACKGROUND_LEVEL);
    gl.uniform1f(p.display.uniforms.uSparkles, params.SPARKLES ? 1 : 0);
    gl.uniform1f(p.display.uniforms.uBloomEnabled, bloomOn ? 1 : 0);
    gl.uniform2f(p.display.uniforms.uDyeTexel, fluid.dye.texelSizeX, fluid.dye.texelSizeY);
    gl.uniform1f(p.display.uniforms.uShading, params.SHADING ? 1 : 0);
    gl.uniform1f(p.display.uniforms.uHeightScale, params.HEIGHT_SCALE);
    gl.uniform1f(p.display.uniforms.uSpecPower, params.SPEC_POWER);
    gl.uniform1f(p.display.uniforms.uSpecIntensity, params.SPEC_INTENSITY);
    const lx = params.LIGHT_DIR_X, ly = params.LIGHT_DIR_Y, lz = params.LIGHT_DIR_Z;
    const ll = Math.hypot(lx, ly, lz) || 1;
    gl.uniform3f(p.display.uniforms.uLightDir, lx / ll, ly / ll, lz / ll);
    gl.uniform1f(p.display.uniforms.uEdgeThreshold, params.EDGE_THRESHOLD);
    gl.uniform1f(p.display.uniforms.uEdgeSharpness, params.EDGE_SHARPNESS);
    gl.uniform1f(p.display.uniforms.uGlowMix, params.GLOW_MIX);
    blit(gl, null);
  }
}
