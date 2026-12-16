/**
 * WebGLMeshRenderer.js
 * Zero-dependency WebGL 2D Deformable Triangle Mesh Renderer with Stencil Masking
 * (used for Live2D eye-sclera iris clipping) and smooth premultiplied/straight alpha blending.
 */

const VERT_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
uniform vec2 u_resolution;
varying vec2 v_uv;

void main() {
  vec2 clip = (a_pos / u_resolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_uv;
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_opacity;
uniform float u_alphaCutoff;
varying vec2 v_uv;

void main() {
  vec4 c = texture2D(u_tex, v_uv);
  float a = c.a * u_opacity;
  if (a <= u_alphaCutoff) discard;
  gl_FragColor = vec4(c.rgb * a, a);
}
`;

export class WebGLMeshRenderer {
  constructor(canvas, logicalWidth = 900, logicalHeight = 1050) {
    this.canvas = canvas;
    this.logicalWidth = logicalWidth;
    this.logicalHeight = logicalHeight;
    this.textures = new Map();
    this.images = new Map();

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      stencil: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    }) || canvas.getContext('experimental-webgl', {
      alpha: true,
      antialias: true,
      stencil: true,
      premultipliedAlpha: true,
    });

    this.gl = gl;
    this.isWebGL = Boolean(gl);

    if (this.isWebGL) {
      this._initGL();
    } else {
      this.ctx2d = canvas.getContext('2d');
    }
  }

  _initGL() {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('WebGL program link failed: ' + gl.getProgramInfoLog(prog));
    }

    this.program = prog;
    this.locPos = gl.getAttribLocation(prog, 'a_pos');
    this.locUv = gl.getAttribLocation(prog, 'a_uv');
    this.locRes = gl.getUniformLocation(prog, 'u_resolution');
    this.locTex = gl.getUniformLocation(prog, 'u_tex');
    this.locOpacity = gl.getUniformLocation(prog, 'u_opacity');
    this.locCutoff = gl.getUniformLocation(prog, 'u_alphaCutoff');

    this.posBuffer = gl.createBuffer();
    this.uvBuffer = gl.createBuffer();
    this.idxBuffer = gl.createBuffer();

    gl.useProgram(prog);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(s));
    }
    return s;
  }

  async loadTexture(src) {
    if (this.images.has(src)) {
      return this.images.get(src);
    }

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = (e) => reject(new Error(`Failed to load texture: ${src}`));
      el.src = src;
    });

    this.images.set(src, img);

    if (this.isWebGL) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      this.textures.set(src, tex);
    }

    return img;
  }

  getImageSize(src) {
    const img = this.images.get(src);
    return img ? { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height } : { width: 64, height: 64 };
  }

  resize(cssWidth, cssHeight, dpr = window.devicePixelRatio || 1) {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (this.isWebGL) {
      this.gl.viewport(0, 0, w, h);
    }
  }

  clear() {
    if (this.isWebGL) {
      const gl = this.gl;
      gl.stencilMask(0xff);
      gl.clearColor(0, 0, 0, 0);
      gl.clearStencil(0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    } else if (this.ctx2d) {
      this.ctx2d.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  /**
   * Render a list of evaluated mesh drawables in Z-order.
   * Supports stencil clipping masks (e.g. eye iris clipped inside eye sclera).
   */
  renderScene(drawables) {
    this.clear();

    if (!this.isWebGL) {
      this._renderFallback2D(drawables);
      return;
    }

    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform2f(this.locRes, this.logicalWidth, this.logicalHeight);
    gl.uniform1i(this.locTex, 0);
    gl.activeTexture(gl.TEXTURE0);

    // Map layerId -> drawable so clipped layers can write their mask to stencil buffer
    const byId = new Map();
    for (const d of drawables) {
      byId.set(d.id, d);
    }

    let stencilActive = false;

    for (const d of drawables) {
      if (!d.visible || d.opacity <= 0.004) continue;
      const tex = this.textures.get(d.src);
      if (!tex) continue;

      if (d.clipMask && byId.has(d.clipMask)) {
        const maskDrawable = byId.get(d.clipMask);
        const maskTex = this.textures.get(maskDrawable.src);
        if (maskDrawable.visible && maskDrawable.opacity > 0.01 && maskTex) {
          gl.enable(gl.STENCIL_TEST);
          gl.stencilMask(0xff);
          gl.clearStencil(0);
          gl.clear(gl.STENCIL_BUFFER_BIT);

          // Write mask alpha > 0.25 into stencil = 1 (without writing color)
          gl.colorMask(false, false, false, false);
          gl.stencilFunc(gl.ALWAYS, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          this._drawMesh(maskDrawable, maskTex, 1.0, 0.25);

          // Now draw clipped drawable ONLY where stencil == 1
          gl.colorMask(true, true, true, true);
          gl.stencilMask(0x00);
          gl.stencilFunc(gl.EQUAL, 1, 0xff);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
          stencilActive = true;
        }
      } else if (stencilActive) {
        gl.disable(gl.STENCIL_TEST);
        stencilActive = false;
      }

      this._drawMesh(d, tex, d.opacity, 0.004);
    }

    if (stencilActive) {
      gl.disable(gl.STENCIL_TEST);
    }
  }

  _drawMesh(drawable, tex, opacity, alphaCutoff) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1f(this.locOpacity, opacity);
    gl.uniform1f(this.locCutoff, alphaCutoff);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, drawable.positions, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.locPos);
    gl.vertexAttribPointer(this.locPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, drawable.uvs, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.locUv);
    gl.vertexAttribPointer(this.locUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, drawable.indices, gl.DYNAMIC_DRAW);

    gl.drawElements(gl.TRIANGLES, drawable.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  _renderFallback2D(drawables) {
    const ctx = this.ctx2d;
    const sx = this.canvas.width / this.logicalWidth;
    const sy = this.canvas.height / this.logicalHeight;
    ctx.save();
    ctx.scale(sx, sy);

    for (const d of drawables) {
      if (!d.visible || d.opacity <= 0.004) continue;
      const img = this.images.get(d.src);
      if (!img) continue;
      ctx.save();
      ctx.globalAlpha = d.opacity;
      ctx.translate(d.centerX, d.centerY);
      ctx.rotate(d.rotation);
      ctx.scale(d.flipX ? -d.scaleX : d.scaleX, d.scaleY);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      ctx.restore();
    }

    ctx.restore();
  }
}
