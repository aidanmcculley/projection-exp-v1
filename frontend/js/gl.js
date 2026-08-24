// WebGL2 context setup, capability probing, program/FBO helpers.

import { params } from './params.js';

export function initGL(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) throw new Error('WebGL2 is not available');

  const extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
  const extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_float_linear');
  const extHalfFloatLinear = gl.getExtension('OES_texture_half_float_linear');

  const caps = {
    // Can we render into half-float textures at all?
    floatRenderable: !!(extColorBufferFloat || extColorBufferHalfFloat),
    // Full 32-bit float rendering (particle position textures).
    supportFloat32Renderable: !!extColorBufferFloat,
    // Linear filtering of half-float textures is core WebGL2 for sampling,
    // but some drivers lie — probe below.
    supportLinearFiltering: true,
  };

  // Test hooks: exercise the degraded paths on capable hardware.
  if (params.FORCE_RGBA8) {
    caps.floatRenderable = false;
    caps.supportFloat32Renderable = false;
    console.warn('FORCE_RGBA8: pretending float rendering is unsupported');
  }

  if (!caps.floatRenderable) {
    console.warn('No float color buffer extension — falling back to RGBA8 (degraded visuals)');
  }

  // Probe: can we actually create + render into an RGBA16F FBO with LINEAR filtering?
  if (caps.floatRenderable) {
    caps.supportLinearFiltering = probeFormat(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR)
      || !!extHalfFloatLinear && probeFormat(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    if (!caps.supportLinearFiltering) {
      console.warn('Half-float linear filtering unsupported — using manual bilinear advection');
    }
  } else {
    caps.supportLinearFiltering = false;
  }
  if (params.FORCE_MANUAL && caps.supportLinearFiltering) {
    caps.supportLinearFiltering = false;
    console.warn('FORCE_MANUAL: pretending linear filtering is unsupported');
  }

  setupQuad(gl);
  return { gl, caps };
}

function probeFormat(gl, internalFormat, format, type, filter) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(tex);
  return ok;
}

// Fullscreen quad shared by every pass. The VAO handle is kept on the
// context so passes that bind their own VAO (droplet points) can restore it.
function setupQuad(gl) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.quadVao = vao;
}

export function blit(gl, target) {
  if (target == null) {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  } else {
    gl.viewport(0, 0, target.width, target.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

export function compileShader(gl, type, source, defines = []) {
  const header = source.startsWith('#version') ? '' : '#version 300 es\n';
  const defs = defines.map((d) => `#define ${d}\n`).join('');
  let src = source;
  if (src.startsWith('#version')) {
    const nl = src.indexOf('\n') + 1;
    src = src.slice(0, nl) + defs + src.slice(nl);
  } else {
    src = header + defs + src;
  }
  const shader = gl.createShader(type);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error('Shader compile error: ' + gl.getShaderInfoLog(shader) + '\n' + src);
  }
  return shader;
}

export class Program {
  constructor(gl, vertexSrc, fragmentSrc, defines = []) {
    this.gl = gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc, defines);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc, defines);
    this.program = gl.createProgram();
    gl.attachShader(this.program, vs);
    gl.attachShader(this.program, fs);
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      throw new Error('Program link error: ' + gl.getProgramInfoLog(this.program));
    }
    this.uniforms = {};
    const n = gl.getProgramParameter(this.program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(this.program, i).name;
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
  }

  bind() {
    this.gl.useProgram(this.program);
  }
}

export function createFBO(gl, w, h, internalFormat, format, type, filter) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  return {
    texture,
    fbo,
    width: w,
    height: h,
    texelSizeX: 1 / w,
    texelSizeY: 1 / h,
    attach(unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      return unit;
    },
    dispose() {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(fbo);
    },
  };
}

export function createDoubleFBO(gl, w, h, internalFormat, format, type, filter) {
  let fbo1 = createFBO(gl, w, h, internalFormat, format, type, filter);
  let fbo2 = createFBO(gl, w, h, internalFormat, format, type, filter);
  return {
    width: w,
    height: h,
    texelSizeX: fbo1.texelSizeX,
    texelSizeY: fbo1.texelSizeY,
    get read() { return fbo1; },
    get write() { return fbo2; },
    swap() { [fbo1, fbo2] = [fbo2, fbo1]; },
    dispose() { fbo1.dispose(); fbo2.dispose(); },
  };
}

// Pick texture formats based on capabilities.
export function getFormats(gl, caps) {
  if (caps.floatRenderable) {
    return {
      rgba: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT },
      rg: { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT },
      r: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT },
      filter: caps.supportLinearFiltering ? gl.LINEAR : gl.NEAREST,
    };
  }
  // Degraded fallback: everything RGBA8. The sim loses range but still runs.
  return {
    rgba: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE },
    rg: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE },
    r: { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE },
    filter: gl.LINEAR,
  };
}
