/* ============================================================
   glutil.js — WebGL 辅助封装（WebGL2 首选 / WebGL1 兼容）
   全局命名空间: GLU
   ------------------------------------------------------------
   v2.0：program() 增加可选 attribs（{名称: 位置}）参数，在 link 前
   bindAttribLocation —— WebGL1 / GLSL ES 1.00 没有 layout(location)，
   attribute 位置必须这样固定。WebGL2 路径传入或省略均不影响行为。
   编译/链接失败抛出的 Error 附带 glStage('compile'|'link')、glTag、glLog，
   供 Renderer 拼出可读的 failReason。
   ============================================================ */
(function (global) {
  'use strict';
  const GLU = {};

  GLU.compile = function (gl, type, src, tag) {
    const sh = gl.createShader(type);
    if (!sh) {
      const e0 = new Error('Shader create error: 无法创建着色器对象');
      e0.glStage = 'compile'; e0.glTag = tag || ''; e0.glLog = '无法创建着色器对象';
      throw e0;
    }
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) || '';
      console.error('[GL] 着色器编译失败 ' + (tag || '') + ':\n' + log + '\n---\n' +
        src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
      gl.deleteShader(sh);
      const err = new Error('Shader compile error: ' + log);
      err.glStage = 'compile';
      err.glTag = tag || '';
      err.glLog = String(log);
      throw err;
    }
    return sh;
  };

  /**
   * 创建 program，返回 {prog, u:{name->loc}, a:{name->loc}}
   * @param {object} [attribs] 可选 {属性名: 位置}，link 前 bindAttribLocation
   */
  GLU.program = function (gl, vsSrc, fsSrc, tag, attribs) {
    const vs = GLU.compile(gl, gl.VERTEX_SHADER, vsSrc, (tag || '') + ':vs');
    let fs = null;
    try {
      fs = GLU.compile(gl, gl.FRAGMENT_SHADER, fsSrc, (tag || '') + ':fs');
    } catch (e) {
      try { gl.deleteShader(vs); } catch (e2) { }
      throw e;
    }
    const prog = gl.createProgram();
    if (!prog) {
      try { gl.deleteShader(vs); gl.deleteShader(fs); } catch (e2) { }
      const e0 = new Error('Program create error: 无法创建着色器程序');
      e0.glStage = 'link'; e0.glTag = tag || ''; e0.glLog = '无法创建着色器程序';
      throw e0;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (attribs) {
      for (const name in attribs) {
        if (Object.prototype.hasOwnProperty.call(attribs, name)) {
          gl.bindAttribLocation(prog, attribs[name], name);
        }
      }
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || '';
      console.error('[GL] 程序链接失败 ' + (tag || '') + ': ' + log);
      try { gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); } catch (e2) { }
      const err = new Error('Program link error: ' + log);
      err.glStage = 'link';
      err.glTag = tag || '';
      err.glLog = String(log);
      throw err;
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    const u = {}, a = {};
    const nu = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (!info) continue;
      const name = info.name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(prog, name);
    }
    const na = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES) || 0;
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(prog, i);
      if (!info) continue;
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

  /** 由 canvas/Image 生成纹理（WebGL2 可用 sRGB 内部格式；WebGL1 退化为 RGBA） */
  GLU.texFromCanvas = function (gl, source, opts) {
    opts = opts || {};
    const isGL2 = !!(gl && gl.texStorage3D && gl.vertexAttribDivisor);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internal = (opts.srgb && isGL2 && gl.SRGB8_ALPHA8) ? gl.SRGB8_ALPHA8 : gl.RGBA;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal,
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
    return e;
  };

  global.GLU = GLU;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
