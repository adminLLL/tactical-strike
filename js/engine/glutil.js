/* ============================================================
   glutil.js — WebGL2 辅助封装
   全局命名空间: GLU
   ============================================================ */
(function (global) {
  'use strict';
  const GLU = {};

  GLU.compile = function (gl, type, src, tag) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error('[GL] 着色器编译失败 ' + (tag || '') + ':\n' + log + '\n---\n' +
        src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
      gl.deleteShader(sh);
      throw new Error('Shader compile error: ' + log);
    }
    return sh;
  };

  /**
   * 创建 program，返回 {prog, u:{name->loc}, a:{name->loc}}
   */
  GLU.program = function (gl, vsSrc, fsSrc, tag) {
    const vs = GLU.compile(gl, gl.VERTEX_SHADER, vsSrc, tag + ':vs');
    const fs = GLU.compile(gl, gl.FRAGMENT_SHADER, fsSrc, tag + ':fs');
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error('[GL] 程序链接失败 ' + (tag || '') + ': ' + log);
      throw new Error('Program link error: ' + log);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const u = {}, a = {};
    const nu = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(prog, i);
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(prog, name);
    }
    const na = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(prog, i);
      a[info.name] = gl.getAttribLocation(prog, info.name);
    }
    return { prog, u, a };
  };

  GLU.buffer = function (gl, target, data, usage) {
    const buf = gl.createBuffer();
    gl.bindBuffer(target, buf);
    gl.bufferData(target, data, usage || gl.STATIC_DRAW);
    return buf;
  };

  /** 由 canvas/Image 生成纹理 */
  GLU.texFromCanvas = function (gl, source, opts) {
    opts = opts || {};
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, opts.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA,
      source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const filter = opts.nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opts.mipmap === false ? filter : gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (opts.mipmap !== false) gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  };

  GLU.checkError = function (gl, tag) {
    const e = gl.getError();
    if (e !== gl.NO_ERROR) console.warn('[GL] 错误', tag, e);
  };

  global.GLU = GLU;
})(window);
