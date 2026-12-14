/* ============================================================
   renderer.js — 自研 WebGL 渲染器（WebGL2 优先，WebGL1 自动回退）
   通道：
     1) 天空（全屏渐变）
     2) 静态关卡几何（一次性烘焙 + 顶点 AO，1 次 draw）
     3) 实例化动态实体（玩家/Bot/掉落物，1 次 draw）
     4) 精灵（枪口火焰/弹孔/血花，1 次 draw）
     5) 视角模型（独立投影，1 次 draw）
   全局命名空间: Renderer

   v2.0 多平台：
     - 首选 WebGL2（GLSL ES 3.00 + TEXTURE_2D_ARRAY + 原生实例化/VAO），
       行为与旧版完全一致。
     - WebGL2 不可用时回退 WebGL1（GLSL ES 1.00 + TEX.buildAtlas 图集），
       实例化用 ANGLE_instanced_arrays；没有该扩展时逐实例循环绘制；
       VAO 用 OES_vertex_array_object，否则每次绘制手动绑定 buffer/attrib。
     - 软件渲染（llvmpipe / SwiftShader 等）标记 R.isSoftware，
       R.recommendedQuality() 给出推荐画质。
     - R.failReason 记录失败原因（中文），R.init 可重复调用不泄漏。
   ============================================================ */
(function (global) {
  'use strict';

  const WHITE = [1, 1, 1, 1];
  const INST_FLOATS = 21;  // mat4(16) + layer(1) + tint(4)
  const INST_STRIDE = INST_FLOATS * 4;
  const SPR_FLOATS = 12;   // center(3) size(1) uv(2) layer(1) tint(4) rot(1)
  const SPR_STRIDE = SPR_FLOATS * 4;
  const ATLAS_COLS = 8;    // TEX.buildAtlas 契约：每行 8 层
  const MAX_ATTRS = 9;     // 本渲染器最多用到 location 8

  const R = {
    gl: null, canvas: null,
    glVersion: null,          // 'webgl2' | 'webgl1' | null
    caps: { webgl2: false, webgl1: false, instanced: false, vao: false, uint32Index: false, texArray: false, atlas: false },
    isSoftware: false,        // 软件渲染（llvmpipe / SwiftShader 等）
    gpuRenderer: '',          // GPU renderer 字符串（诊断用）
    failReason: '',           // init 失败时的中文原因
    renderScale: 1.0, baseScale: 0.85, quality: 'medium',
    stats: { drawCalls: 0, tris: 0, instances: 0 }
  };

  /* ---- WebGL1 扩展句柄（仅当前上下文有效） ---- */
  let instExt = null;   // ANGLE_instanced_arrays
  let vaoExt = null;    // OES_vertex_array_object
  let uintExt = null;   // OES_element_index_uint

  /* ---- 资源登记：R.init 可重复调用（重试 / 上下文恢复）不泄漏 ---- */
  const owned = { programs: [], buffers: [], vaos: [], textures: [] };
  function trackProgram(p) { if (p) owned.programs.push(p); }
  function trackBuffer(b) { if (b) owned.buffers.push(b); }
  function trackVAO(v) { if (v) owned.vaos.push(v); }
  function trackTexture(t) { if (t) owned.textures.push(t); }

  /* ===================== 着色器（WebGL2 / GLSL ES 3.00） ===================== */
  const VS_STATIC = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in float aLayer;
layout(location=4) in vec3 aLight;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
out vec3 vNormal; out vec2 vUv; out float vLayer; out vec3 vLight; out float vDist;
void main(){
  vNormal=aNormal; vUv=aUv; vLayer=aLayer; vLight=aLight;
  vDist = distance(aPos, uCamPos);
  gl_Position = uViewProj * vec4(aPos,1.0);
}`;

  const FS_STATIC = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec3 uSunDir, uSunColor, uAmbient, uFogColor;
uniform float uFogDensity;
in vec3 vNormal; in vec2 vUv; in float vLayer; in vec3 vLight; in float vDist;
out vec4 fragColor;
void main(){
  vec4 t = texture(uTex, vec3(vUv, vLayer));
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 light = uAmbient + uSunColor * (ndl * 0.9 + 0.12);
  vec3 c = t.rgb * light * vLight;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
  fragColor = vec4(c, 1.0);
}`;

  const VS_INST = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec4 iM0;
layout(location=4) in vec4 iM1;
layout(location=5) in vec4 iM2;
layout(location=6) in vec4 iM3;
layout(location=7) in float iLayer;
layout(location=8) in vec4 iTint;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
out vec3 vNormal; out vec2 vUv; out float vLayer; out vec4 vTint; out float vDist;
void main(){
  mat4 model = mat4(iM0,iM1,iM2,iM3);
  vec4 wp = model * vec4(aPos,1.0);
  vNormal = mat3(model) * aNormal;
  vUv = aUv; vLayer = iLayer; vTint = iTint;
  vDist = distance(wp.xyz, uCamPos);
  gl_Position = uViewProj * wp;
}`;

  const FS_INST = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec3 uSunDir, uSunColor, uAmbient, uFogColor;
uniform float uFogDensity;
in vec3 vNormal; in vec2 vUv; in float vLayer; in vec4 vTint; in float vDist;
out vec4 fragColor;
void main(){
  vec4 t = texture(uTex, vec3(vUv, vLayer));
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 light = uAmbient + uSunColor * (ndl * 0.9 + 0.12);
  vec3 c = t.rgb * light * vTint.rgb;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
  fragColor = vec4(c, t.a * vTint.a);
}`;

  const VS_SPRITE = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 iCenter;
layout(location=2) in float iSize;
layout(location=3) in vec2 iUv;
layout(location=4) in float iLayer;
layout(location=5) in vec4 iTint;
layout(location=6) in float iRot;
uniform mat4 uViewProj;
uniform vec3 uCamPos, uRight, uUp;
out vec2 vUv; out float vLayer; out vec4 vTint; out float vDist;
void main(){
  float c = cos(iRot), s = sin(iRot);
  vec2 p = vec2(aCorner.x*c - aCorner.y*s, aCorner.x*s + aCorner.y*c) * iSize;
  vec3 w = iCenter + uRight*p.x + uUp*p.y;
  vUv=iUv; vLayer=iLayer; vTint=iTint;
  vDist = distance(w, uCamPos);
  gl_Position = uViewProj * vec4(w,1.0);
}`;

  const FS_SPRITE = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform vec3 uFogColor;
uniform float uFogDensity;
in vec2 vUv; in float vLayer; in vec4 vTint; in float vDist;
out vec4 fragColor;
void main(){
  vec4 t = texture(uTex, vec3(vUv, vLayer));
  if(t.a < 0.03) discard;
  vec3 c = t.rgb * vTint.rgb;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f,0.0,1.0)*0.85);
  fragColor = vec4(c, t.a*vTint.a);
}`;

  const VS_SKY = `#version 300 es
layout(location=0) in vec2 aNdc;
out vec2 vNdc;
void main(){ vNdc = aNdc; gl_Position = vec4(aNdc, 1.0, 1.0); }`;

  const FS_SKY = `#version 300 es
precision highp float;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos, uSunDir, uSkyTop, uSkyBottom, uSunColor;
in vec2 vNdc;
out vec4 fragColor;
void main(){
  vec4 p = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz/p.w - uCamPos);
  float t = clamp(dir.y*1.9 + 0.16, 0.0, 1.0);
  vec3 c = mix(uSkyBottom, uSkyTop, pow(t, 0.75));
  float sd = max(dot(dir, normalize(uSunDir)), 0.0);
  c += uSunColor * (pow(sd, 220.0)*1.6 + pow(sd, 12.0)*0.16);
  fragColor = vec4(c, 1.0);
}`;

  /* ===================== 着色器（WebGL1 / GLSL ES 1.00） =====================
     与上面 4 套逐行对应：
       - layout(location) 改为在 link 前 gl.bindAttribLocation（见 ATTRIBS_*）
       - in/out → attribute/varying，texture() → texture2D()，fragColor → gl_FragColor
       - sampler2DArray → sampler2D 图集，层号换算见 sampleLayer()
       - 片元精度：支持 highp 就用 highp，否则 mediump 兜底
     图集契约（TEX.buildAtlas）：{tex, cols:8, rows:ceil(layers/8), layers, names, size:256}
       层 i 在 col=i%8, row=floor(i/8)；UV 先 fract(vUv) 得到单元格内平铺坐标，
       并做半像素内缩，避免线性过滤采到相邻格子造成渗色。
  ======================================================================== */
  const FRAG_PRECISION = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif`;

  const VS_STATIC_1 = `precision highp float;
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute float aLayer;
attribute vec3 aLight;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
/* varying 显式 mediump：GLSL ES 1.00 要求顶点/片元两侧 varying 精度一致；
   片元侧在不支持 highp 的设备上只能 mediump，所以两侧统一 mediump。 */
varying mediump vec3 vNormal; varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec3 vLight; varying mediump float vDist;
void main(){
  vNormal=aNormal; vUv=aUv; vLayer=aLayer; vLight=aLight;
  vDist = distance(aPos, uCamPos);
  gl_Position = uViewProj * vec4(aPos,1.0);
}`;

  const FS_STATIC_1 = FRAG_PRECISION + `
uniform sampler2D uTex;
uniform vec2 uAtlasGrid;
uniform float uAtlasInset;
uniform vec3 uSunDir, uSunColor, uAmbient, uFogColor;
uniform float uFogDensity;
varying mediump vec3 vNormal; varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec3 vLight; varying mediump float vDist;
vec4 sampleLayer(vec2 uv, float layer){
  vec2 f = clamp(fract(uv), vec2(uAtlasInset), vec2(1.0 - uAtlasInset));
  vec2 cell = vec2(mod(layer, uAtlasGrid.x), floor(layer / uAtlasGrid.x));
  return texture2D(uTex, (cell + f) / uAtlasGrid);
}
void main(){
  vec4 t = sampleLayer(vUv, vLayer);
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 light = uAmbient + uSunColor * (ndl * 0.9 + 0.12);
  vec3 c = t.rgb * light * vLight;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
}`;

  const VS_INST_1 = `precision highp float;
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute vec4 iM0;
attribute vec4 iM1;
attribute vec4 iM2;
attribute vec4 iM3;
attribute float iLayer;
attribute vec4 iTint;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
varying mediump vec3 vNormal; varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec4 vTint; varying mediump float vDist;
void main(){
  mat4 model = mat4(iM0, iM1, iM2, iM3);
  vec4 wp = model * vec4(aPos,1.0);
  mat3 m3 = mat3(model[0].xyz, model[1].xyz, model[2].xyz);
  vNormal = m3 * aNormal;
  vUv = aUv; vLayer = iLayer; vTint = iTint;
  vDist = distance(wp.xyz, uCamPos);
  gl_Position = uViewProj * wp;
}`;

  const FS_INST_1 = FRAG_PRECISION + `
uniform sampler2D uTex;
uniform vec2 uAtlasGrid;
uniform float uAtlasInset;
uniform vec3 uSunDir, uSunColor, uAmbient, uFogColor;
uniform float uFogDensity;
varying mediump vec3 vNormal; varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec4 vTint; varying mediump float vDist;
vec4 sampleLayer(vec2 uv, float layer){
  vec2 f = clamp(fract(uv), vec2(uAtlasInset), vec2(1.0 - uAtlasInset));
  vec2 cell = vec2(mod(layer, uAtlasGrid.x), floor(layer / uAtlasGrid.x));
  return texture2D(uTex, (cell + f) / uAtlasGrid);
}
void main(){
  vec4 t = sampleLayer(vUv, vLayer);
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 light = uAmbient + uSunColor * (ndl * 0.9 + 0.12);
  vec3 c = t.rgb * light * vTint.rgb;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
  gl_FragColor = vec4(c, t.a * vTint.a);
}`;

  const VS_SPRITE_1 = `precision highp float;
attribute vec2 aCorner;
attribute vec3 iCenter;
attribute float iSize;
attribute vec2 iUv;
attribute float iLayer;
attribute vec4 iTint;
attribute float iRot;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform vec3 uRight;
uniform vec3 uUp;
varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec4 vTint; varying mediump float vDist;
void main(){
  float c = cos(iRot), s = sin(iRot);
  vec2 p = vec2(aCorner.x*c - aCorner.y*s, aCorner.x*s + aCorner.y*c) * iSize;
  vec3 w = iCenter + uRight*p.x + uUp*p.y;
  vUv=iUv; vLayer=iLayer; vTint=iTint;
  vDist = distance(w, uCamPos);
  gl_Position = uViewProj * vec4(w,1.0);
}`;

  const FS_SPRITE_1 = FRAG_PRECISION + `
uniform sampler2D uTex;
uniform vec2 uAtlasGrid;
uniform float uAtlasInset;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying mediump vec2 vUv; varying mediump float vLayer; varying mediump vec4 vTint; varying mediump float vDist;
vec4 sampleLayer(vec2 uv, float layer){
  vec2 f = clamp(fract(uv), vec2(uAtlasInset), vec2(1.0 - uAtlasInset));
  vec2 cell = vec2(mod(layer, uAtlasGrid.x), floor(layer / uAtlasGrid.x));
  return texture2D(uTex, (cell + f) / uAtlasGrid);
}
void main(){
  vec4 t = sampleLayer(vUv, vLayer);
  if(t.a < 0.03) discard;
  vec3 c = t.rgb * vTint.rgb;
  float f = 1.0 - exp(-pow(vDist * uFogDensity, 2.0));
  c = mix(c, uFogColor, clamp(f,0.0,1.0)*0.85);
  gl_FragColor = vec4(c, t.a*vTint.a);
}`;

  const VS_SKY_1 = `precision highp float;
attribute vec2 aNdc;
varying mediump vec2 vNdc;
void main(){ vNdc = aNdc; gl_Position = vec4(aNdc, 1.0, 1.0); }`;

  const FS_SKY_1 = FRAG_PRECISION + `
uniform mat4 uInvViewProj;
uniform vec3 uCamPos, uSunDir, uSkyTop, uSkyBottom, uSunColor;
varying mediump vec2 vNdc;
void main(){
  vec4 p = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz/p.w - uCamPos);
  float t = clamp(dir.y*1.9 + 0.16, 0.0, 1.0);
  vec3 c = mix(uSkyBottom, uSkyTop, pow(t, 0.75));
  float sd = max(dot(dir, normalize(uSunDir)), 0.0);
  c += uSunColor * (pow(sd, 220.0)*1.6 + pow(sd, 12.0)*0.16);
  gl_FragColor = vec4(c, 1.0);
}`;

  /* WebGL1 用 bindAttribLocation 固定 attribute 位置，与 VAO/manual 绑定一致 */
  const ATTRIBS_STATIC = { aPos: 0, aNormal: 1, aUv: 2, aLayer: 3, aLight: 4 };
  const ATTRIBS_INST = { aPos: 0, aNormal: 1, aUv: 2, iM0: 3, iM1: 4, iM2: 5, iM3: 6, iLayer: 7, iTint: 8 };
  const ATTRIBS_SPRITE = { aCorner: 0, iCenter: 1, iSize: 2, iUv: 3, iLayer: 4, iTint: 5, iRot: 6 };
  const ATTRIBS_SKY = { aNdc: 0 };

  /* ===================== 批次 ===================== */
  function Batch(gl, cap, floatsPerInst) {
    this.gl = gl; this.cap = cap; this.floats = floatsPerInst;
    this.data = new Float32Array(cap * floatsPerInst);
    this.count = 0;
    this.buf = gl.createBuffer();
    trackBuffer(this.buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
  }
  Batch.prototype.reset = function () { this.count = 0; };
  Batch.prototype.upload = function () {
    if (!this.count) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data.subarray(0, this.count * this.floats));
  };

  function InstBatch(gl, cap) {
    Batch.call(this, gl, cap, INST_FLOATS);
  }
  InstBatch.prototype = Object.create(Batch.prototype);
  InstBatch.prototype.constructor = InstBatch;
  InstBatch.prototype.add = function (m, layer, tint) {
    if (this.count >= this.cap) return;
    const o = this.count * INST_FLOATS, d = this.data;
    for (let i = 0; i < 16; i++) d[o + i] = m[i];
    d[o + 16] = layer;
    d[o + 17] = tint[0]; d[o + 18] = tint[1]; d[o + 19] = tint[2]; d[o + 20] = tint[3];
    this.count++;
  };

  function SpriteBatch(gl, cap) {
    Batch.call(this, gl, cap, SPR_FLOATS);
  }
  SpriteBatch.prototype = Object.create(Batch.prototype);
  SpriteBatch.prototype.constructor = SpriteBatch;
  SpriteBatch.prototype.add = function (pos, size, layer, tint, rot) {
    if (this.count >= this.cap) return;
    const o = this.count * SPR_FLOATS, d = this.data;
    d[o] = pos[0]; d[o + 1] = pos[1]; d[o + 2] = pos[2];
    d[o + 3] = size;
    d[o + 4] = 0; d[o + 5] = 0;
    d[o + 6] = layer;
    d[o + 7] = tint[0]; d[o + 8] = tint[1]; d[o + 9] = tint[2]; d[o + 10] = tint[3];
    d[o + 11] = rot || 0;
    this.count++;
  };

  /* ===================== GL 能力适配（VAO / 实例化 / 图集） ===================== */
  function createVAO() {
    const gl = R.gl;
    let v = null;
    if (R.glVersion === 'webgl2') v = gl.createVertexArray();
    else if (vaoExt) v = vaoExt.createVertexArrayOES();
    trackVAO(v);
    return v;
  }
  function bindVAO(vao) {
    const gl = R.gl;
    if (R.glVersion === 'webgl2') gl.bindVertexArray(vao);
    else if (vaoExt) vaoExt.bindVertexArrayOES(vao);
    /* 无 OES_vertex_array_object：不绑定，绘制前 setup*State() 手动设置 */
  }
  function deleteVAO(v) {
    if (!v) return;
    const gl = R.gl;
    try {
      if (R.glVersion === 'webgl2') gl.deleteVertexArray(v);
      else if (vaoExt) vaoExt.deleteVertexArrayOES(v);
    } catch (e) { /* 上下文丢失时忽略 */ }
  }
  function setDivisor(loc, d) {
    const gl = R.gl;
    if (R.glVersion === 'webgl2') gl.vertexAttribDivisor(loc, d);
    else if (instExt) instExt.vertexAttribDivisorANGLE(loc, d);
  }
  function drawElementsInstanced(mode, count, type, offset, primcount) {
    const gl = R.gl;
    if (R.glVersion === 'webgl2') gl.drawElementsInstanced(mode, count, type, offset, primcount);
    else instExt.drawElementsInstancedANGLE(mode, count, type, offset, primcount);
  }
  function drawArraysInstanced(mode, first, count, primcount) {
    const gl = R.gl;
    if (R.glVersion === 'webgl2') gl.drawArraysInstanced(mode, first, count, primcount);
    else instExt.drawArraysInstancedANGLE(mode, first, count, primcount);
  }

  function setAtlasUniforms(p) {
    if (!R.atlas) return;
    const gl = R.gl;
    if (p.u && p.u.uAtlasGrid) gl.uniform2f(p.u.uAtlasGrid, R.atlas.cols, R.atlas.rows);
    if (p.u && p.u.uAtlasInset) gl.uniform1f(p.u.uAtlasInset, 0.5 / R.atlas.size);
  }

  /* ===================== 软件渲染检测 ===================== */
  const SW_RENDERER_RE = /llvmpipe|softpipe|swiftshader|software|mesa|virtualbox|vmware/i;
  const SW_FORCE_RE = /llvmpipe|softpipe|swiftshader|software|virtualbox|vmware|swrast/i;
  const HW_RENDERER_RE = /intel|amd|radeon|nvidia|geforce|iris|nouveau|panfrost|mali|adreno|apple|powervr|vivante|loongson|phytium/i;

  function detectRendererString(gl) {
    let s = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) s = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '';
      if (!s) s = gl.getParameter(gl.RENDERER) || '';
    } catch (e) { s = ''; }
    return String(s || '');
  }
  /**
   * 是否软件渲染。
   * 说明：题设给的正则是 /llvmpipe|softpipe|swiftshader|software|mesa|virtualbox|vmware/i，
   * 但 Linux（含银河麒麟）上真实 Intel/AMD GPU 走 Mesa 开源驱动时 renderer 里也带 "Mesa"
   * （如 "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 ...)"），
   * 直接匹配 mesa 会把真显卡误判成软件渲染并降成 low。
   * 因此：llvmpipe/softpipe/swiftshader/software/virtualbox/vmware 一律算软件渲染；
   *       "mesa" 只有在字符串里找不到硬件厂商特征时才算软件渲染。
   */
  function isSoftwareRenderer(str) {
    if (!str) return false;
    if (SW_FORCE_RE.test(str)) return true;
    if (SW_RENDERER_RE.test(str) && !HW_RENDERER_RE.test(str)) return true;
    return false;
  }

  /* ===================== 初始化 ===================== */
  function errorText(e) {
    if (!e) return '未知错误';
    let s = e.glLog ? String(e.glLog) : (e.message || String(e));
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length > 180) s = s.slice(0, 180) + '…';
    return s;
  }
  function shaderErrorText(e) {
    const stage = e && e.glStage === 'link' ? '链接' : ((e && e.glStage === 'compile') ? '编译' : '');
    const tag = (e && e.glTag) ? '（' + e.glTag + '）' : '';
    return stage + tag + '失败：' + errorText(e);
  }
  function failInit(msg) {
    R.failReason = msg;
    R.dispose();
    return false;
  }

  /** 层名 → 层号：优先 TEX.layerIndex，缺失时用 buildAtlas/build 返回的 names 兜底 */
  function buildLayerMap(index, atlas) {
    const map = {};
    if (atlas && atlas.names) {
      for (let i = 0; i < atlas.names.length; i++) map[atlas.names[i]] = i;
    }
    if (index) {
      for (const k in index) if (Object.prototype.hasOwnProperty.call(index, k)) map[k] = index[k];
    }
    return map;
  }

  /** 释放所有已登记的 GL 资源并回到未初始化状态（failReason / quality 由调用方管理） */
  R.dispose = function () {
    const gl = R.gl;
    if (gl) {
      for (let i = 0; i < owned.programs.length; i++) { try { gl.deleteProgram(owned.programs[i]); } catch (e) { } }
      for (let i = 0; i < owned.buffers.length; i++) { try { gl.deleteBuffer(owned.buffers[i]); } catch (e) { } }
      for (let i = 0; i < owned.vaos.length; i++) deleteVAO(owned.vaos[i]);
      for (let i = 0; i < owned.textures.length; i++) { try { gl.deleteTexture(owned.textures[i]); } catch (e) { } }
    }
    owned.programs.length = 0; owned.buffers.length = 0; owned.vaos.length = 0; owned.textures.length = 0;
    R.progStatic = R.progInst = R.progSprite = R.progSky = null;
    R.staticVAO = R.skyVAO = null;
    R.instVAO = R.spriteVAO = null;
    R.staticPos = R.staticNrm = R.staticUv = R.staticLayer = R.staticLight = R.staticIdx = null;
    R.staticIndexCount = 0;
    R.skyBuf = null;
    R.worldBatch = R.viewBatch = R.transBatch = R.spriteBatch = R.viewSpriteBatch = null;
    R.tex = null; R.atlas = null; R.layer = null; R.cube = null;
    R.stats.drawCalls = 0; R.stats.tris = 0; R.stats.instances = 0;
    R.gl = null; R.canvas = null; R.glVersion = null;
    R.isSoftware = false; R.gpuRenderer = '';
    R.caps = { webgl2: false, webgl1: false, instanced: false, vao: false, uint32Index: false, texArray: false, atlas: false };
    instExt = null; vaoExt = null; uintExt = null;
  };

  R.init = function (canvas) {
    R.failReason = '';
    R.dispose();
    if (!canvas || typeof canvas.getContext !== 'function') {
      R.failReason = '找不到画布元素，无法启动渲染器';
      return false;
    }
    const opts = {
      antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false
    };

    /* ① WebGL2 优先；失败再试 WebGL1（含 experimental-webgl） */
    let gl = null, version = null;
    try {
      gl = canvas.getContext('webgl2', opts);
      if (gl) version = 'webgl2';
    } catch (e) { gl = null; }
    if (!gl) {
      try {
        gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
        if (gl) version = 'webgl1';
      } catch (e) { gl = null; }
    }
    if (!gl) {
      R.failReason = '当前浏览器或显卡驱动不支持 WebGL（WebGL2 与 WebGL1 均不可用），请启用硬件加速或更换浏览器';
      return false;
    }
    R.gl = gl; R.canvas = canvas; R.glVersion = version;

    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      return failInit('WebGL 上下文已丢失，请刷新页面或重启浏览器');
    }

    /* ② 扩展与能力 */
    if (version === 'webgl1') {
      try {
        instExt = gl.getExtension('ANGLE_instanced_arrays');
        vaoExt = gl.getExtension('OES_vertex_array_object');
        uintExt = gl.getExtension('OES_element_index_uint');
      } catch (e) { instExt = vaoExt = uintExt = null; }
      R.caps = {
        webgl2: false, webgl1: true,
        instanced: !!instExt,
        vao: !!vaoExt,
        uint32Index: !!uintExt,
        texArray: false,
        atlas: true
      };
    } else {
      R.caps = {
        webgl2: true, webgl1: false,
        instanced: true, vao: true, uint32Index: true, texArray: true, atlas: false
      };
    }

    /* ③ GPU / 软件渲染识别 */
    R.gpuRenderer = detectRendererString(gl);
    R.isSoftware = isSoftwareRenderer(R.gpuRenderer);

    /* ④ 着色器程序（编译/链接失败写 failReason 并返回 false）
       每建成一个就登记，后续任一步失败时 dispose 都能释放，不泄漏。 */
    try {
      if (version === 'webgl2') {
        R.progStatic = GLU.program(gl, VS_STATIC, FS_STATIC, 'static');
        trackProgram(R.progStatic.prog);
        R.progInst = GLU.program(gl, VS_INST, FS_INST, 'inst');
        trackProgram(R.progInst.prog);
        R.progSprite = GLU.program(gl, VS_SPRITE, FS_SPRITE, 'sprite');
        trackProgram(R.progSprite.prog);
        R.progSky = GLU.program(gl, VS_SKY, FS_SKY, 'sky');
        trackProgram(R.progSky.prog);
      } else {
        R.progStatic = GLU.program(gl, VS_STATIC_1, FS_STATIC_1, 'static', ATTRIBS_STATIC);
        trackProgram(R.progStatic.prog);
        R.progInst = GLU.program(gl, VS_INST_1, FS_INST_1, 'inst', ATTRIBS_INST);
        trackProgram(R.progInst.prog);
        R.progSprite = GLU.program(gl, VS_SPRITE_1, FS_SPRITE_1, 'sprite', ATTRIBS_SPRITE);
        trackProgram(R.progSprite.prog);
        R.progSky = GLU.program(gl, VS_SKY_1, FS_SKY_1, 'sky', ATTRIBS_SKY);
        trackProgram(R.progSky.prog);
      }
    } catch (e) {
      return failInit('着色器' + shaderErrorText(e));
    }

    /* ⑤ 纹理：WebGL2 用纹理数组，WebGL1 用图集 */
    if (version === 'webgl2') {
      if (!global.TEX || typeof TEX.build !== 'function') return failInit('纹理构建器不可用（TEX 未加载）');
      let atlas = null;
      try { atlas = TEX.build(gl); } catch (e) { return failInit('纹理构建失败：' + errorText(e)); }
      if (!atlas || !atlas.tex) return failInit('纹理构建失败');
      R.tex = atlas.tex;
      R.layer = buildLayerMap(TEX.layerIndex, atlas);
      trackTexture(atlas.tex);
    } else {
      if (!global.TEX || typeof TEX.buildAtlas !== 'function') return failInit('纹理图集不可用');
      let atlas = null;
      try { atlas = TEX.buildAtlas(gl); } catch (e) { return failInit('纹理图集构建失败：' + errorText(e)); }
      if (!atlas || !atlas.tex) return failInit('纹理图集不可用');
      const cols = Math.max(1, atlas.cols || ATLAS_COLS);
      const layers = atlas.layers || ((TEX.layerNames && TEX.layerNames.length) || 0);
      const rows = Math.max(1, atlas.rows || Math.ceil(layers / cols));
      const size = atlas.size || TEX.SIZE || 256;
      let maxTex = 0;
      try { maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0; } catch (e) { maxTex = 0; }
      if (maxTex && (cols * size > maxTex || rows * size > maxTex)) {
        try { gl.deleteTexture(atlas.tex); } catch (e) { }
        return failInit('纹理图集尺寸超出显卡上限（' + (cols * size) + '×' + (rows * size) + ' > ' + maxTex + '）');
      }
      R.tex = atlas.tex;
      R.layer = buildLayerMap(TEX.layerIndex, atlas);
      R.atlas = { cols: cols, rows: rows, layers: layers, size: size };
      trackTexture(atlas.tex);
      /* 图集是单个 TEXTURE_2D：自己设定采样参数。线性过滤 + 夹边，
         不做 mipmap（图集没有格间 padding，mip 会把相邻层混在一起），
         平铺由片元里的 fract(vUv) + 半像素内缩完成。 */
      gl.bindTexture(gl.TEXTURE_2D, R.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    R.cube = buildCube();

    /* ⑥ 静态关卡缓冲 */
    R.staticVAO = createVAO();
    R.staticPos = gl.createBuffer(); trackBuffer(R.staticPos);
    R.staticNrm = gl.createBuffer(); trackBuffer(R.staticNrm);
    R.staticUv = gl.createBuffer(); trackBuffer(R.staticUv);
    R.staticLayer = gl.createBuffer(); trackBuffer(R.staticLayer);
    R.staticLight = gl.createBuffer(); trackBuffer(R.staticLight);
    R.staticIdx = gl.createBuffer(); trackBuffer(R.staticIdx);
    R.staticIndexCount = 0;
    R.idxType = R.caps.uint32Index ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

    /* ⑦ 实例化 */
    R.instVAO = buildInstVAO(R.cube);
    R.worldBatch = new InstBatch(gl, 4096);
    R.viewBatch = new InstBatch(gl, 256);
    R.transBatch = new InstBatch(gl, 2048);

    /* ⑧ 精灵 */
    R.spriteVAO = buildSpriteVAO();
    R.spriteBatch = new SpriteBatch(gl, 1024);
    R.viewSpriteBatch = new SpriteBatch(gl, 64);

    /* ⑨ 天空 */
    R.skyVAO = createVAO();
    R.skyBuf = gl.createBuffer(); trackBuffer(R.skyBuf);
    if (R.skyVAO) bindVAO(R.skyVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    if (R.skyVAO) {
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      bindVAO(null);
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }

    R.proj = M.mat4(); R.view = M.mat4(); R.viewProj = M.mat4();
    R.vmProj = M.mat4(); R.invViewProj = M.mat4();
    R.camPos = M.v3(); R.camRight = M.v3(1, 0, 0); R.camUp = M.v3(0, 1, 0);
    R.camFwd = M.v3(0, 0, -1);   // 相机朝向（供 HUD 做世界坐标→屏幕投影）
    R.fov = 75;                  // 当前垂直 FOV（度）

    R.env = {
      sunDir: M.v3norm(M.v3(), M.v3(0.45, 0.80, 0.35)),
      sunColor: M.v3(0.60, 0.57, 0.50),
      ambient: M.v3(0.47, 0.48, 0.53),
      fogColor: M.v3(0.62, 0.64, 0.68),
      fogDensity: 0.016,
      skyTop: M.v3(0.32, 0.50, 0.72),
      skyBottom: M.v3(0.74, 0.76, 0.78)
    };
    R.baseFog = 0.016;

    R.setQuality('medium');
    R.resize();
    return true;
  };

  /* ===================== 几何 ===================== */
  function buildCube() {
    const faces = [
      { n: [0, 0, 1], v: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
      { n: [0, 0, -1], v: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
      { n: [1, 0, 0], v: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
      { n: [-1, 0, 0], v: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
      { n: [0, 1, 0], v: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
      { n: [0, -1, 0], v: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] }
    ];
    const pos = [], nrm = [], uv = [], idx = [];
    let base = 0;
    faces.forEach(f => {
      const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
      for (let i = 0; i < 4; i++) {
        pos.push(f.v[i][0], f.v[i][1], f.v[i][2]);
        nrm.push(f.n[0], f.n[1], f.n[2]);
        uv.push(uvs[i][0], uvs[i][1]);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      base += 4;
    });
    return {
      pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv),
      idx: new Uint16Array(idx), count: idx.length
    };
  }

  function buildInstVAO(cube) {
    const gl = R.gl;
    const posBuf = GLU.buffer(gl, gl.ARRAY_BUFFER, cube.pos); trackBuffer(posBuf);
    const nrmBuf = GLU.buffer(gl, gl.ARRAY_BUFFER, cube.nrm); trackBuffer(nrmBuf);
    const uvBuf = GLU.buffer(gl, gl.ARRAY_BUFFER, cube.uv); trackBuffer(uvBuf);
    const idxBuf = GLU.buffer(gl, gl.ELEMENT_ARRAY_BUFFER, cube.idx); trackBuffer(idxBuf);
    const instBuf = gl.createBuffer(); trackBuffer(instBuf);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 4096 * INST_STRIDE, gl.DYNAMIC_DRAW);

    const vao = createVAO();
    if (vao) {
      bindVAO(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      if (R.caps.instanced) {
        // 实例属性统一指向同一个交错缓冲区（每帧重绑）
        gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
        for (let i = 0; i < 4; i++) {
          gl.enableVertexAttribArray(3 + i);
          gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, INST_STRIDE, i * 16);
          setDivisor(3 + i, 1);
        }
        gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 1, gl.FLOAT, false, INST_STRIDE, 64); setDivisor(7, 1);
        gl.enableVertexAttribArray(8); gl.vertexAttribPointer(8, 4, gl.FLOAT, false, INST_STRIDE, 68); setDivisor(8, 1);
      } else {
        // 逐实例循环：3..8 保持禁用，用常量顶点属性传实例数据
        for (let i = 3; i <= 8; i++) gl.disableVertexAttribArray(i);
      }
      bindVAO(null);
    }
    return { vao: vao, posBuf: posBuf, nrmBuf: nrmBuf, uvBuf: uvBuf, idxBuf: idxBuf, instBuf: instBuf };
  }

  function buildSpriteVAO() {
    const gl = R.gl;
    const cornerBuf = GLU.buffer(gl, gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1])); trackBuffer(cornerBuf);
    const instBuf = gl.createBuffer(); trackBuffer(instBuf);
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 1024 * SPR_STRIDE, gl.DYNAMIC_DRAW);

    const vao = createVAO();
    if (vao) {
      bindVAO(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      if (R.caps.instanced) {
        gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, SPR_STRIDE, 0); setDivisor(1, 1);
        gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPR_STRIDE, 12); setDivisor(2, 1);
        gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, SPR_STRIDE, 16); setDivisor(3, 1);
        gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, SPR_STRIDE, 24); setDivisor(4, 1);
        gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, SPR_STRIDE, 28); setDivisor(5, 1);
        gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, SPR_STRIDE, 44); setDivisor(6, 1);
      } else {
        for (let i = 1; i <= 8; i++) gl.disableVertexAttribArray(i);
      }
      bindVAO(null);
    }
    return { vao: vao, cornerBuf: cornerBuf, instBuf: instBuf };
  }

  /* ---- 无 VAO 扩展时每次绘制手动绑定属性 ---- */
  function setupSkyState() {
    const gl = R.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, R.skyBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    for (let i = 1; i < MAX_ATTRS; i++) gl.disableVertexAttribArray(i);
  }
  function setupStaticState() {
    const gl = R.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, R.staticPos);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.staticNrm);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.staticUv);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.staticLayer);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.staticLight);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.staticIdx);
    for (let i = 5; i < MAX_ATTRS; i++) gl.disableVertexAttribArray(i);
  }
  function setupInstState(instanced, batchBuf) {
    const gl = R.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, R.instVAO.posBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.instVAO.nrmBuf);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.instVAO.uvBuf);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.instVAO.idxBuf);
    if (instanced) {
      gl.bindBuffer(gl.ARRAY_BUFFER, batchBuf);
      for (let i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(3 + i);
        gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, INST_STRIDE, i * 16);
        setDivisor(3 + i, 1);
      }
      gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 1, gl.FLOAT, false, INST_STRIDE, 64); setDivisor(7, 1);
      gl.enableVertexAttribArray(8); gl.vertexAttribPointer(8, 4, gl.FLOAT, false, INST_STRIDE, 68); setDivisor(8, 1);
    } else {
      for (let i = 3; i <= 8; i++) gl.disableVertexAttribArray(i);
    }
  }
  function setupSpriteState(instanced, batchBuf) {
    const gl = R.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, R.spriteVAO.cornerBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    if (instanced) {
      gl.bindBuffer(gl.ARRAY_BUFFER, batchBuf);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, SPR_STRIDE, 0); setDivisor(1, 1);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPR_STRIDE, 12); setDivisor(2, 1);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, SPR_STRIDE, 16); setDivisor(3, 1);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, SPR_STRIDE, 24);
      setDivisor(4, 1);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, SPR_STRIDE, 28); setDivisor(5, 1);
      gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, SPR_STRIDE, 44); setDivisor(6, 1);
      for (let i = 7; i < MAX_ATTRS; i++) gl.disableVertexAttribArray(i);
    } else {
      for (let i = 1; i < MAX_ATTRS; i++) gl.disableVertexAttribArray(i);
    }
  }

  /* ===================== 关卡烘焙 ===================== */
  R.buildLevel = function (map) {
    const gl = R.gl;
    if (!gl) return;
    const boxes = map.boxes;
    const pos = [], nrm = [], uv = [], lay = [], lit = [], idx = [];
    let vbase = 0;

    // 六个面各自的轴映射：u 轴 × v 轴 = 面法线（保证外侧是正面，不会被背面剔除）
    //   na=法线轴  ns=法线符号  ua=u轴  va=v轴  uva/uvb=贴图用的两个切向轴
    const faces = [
      { na: 2, ns: 1, ua: 0, va: 1, uva: 0, uvb: 1 },   // +z
      { na: 2, ns: -1, ua: 1, va: 0, uva: 0, uvb: 1 },  // -z
      { na: 0, ns: 1, ua: 1, va: 2, uva: 2, uvb: 1 },   // +x
      { na: 0, ns: -1, ua: 2, va: 1, uva: 2, uvb: 1 },  // -x
      { na: 1, ns: 1, ua: 2, va: 0, uva: 0, uvb: 2 },   // +y（顶面）
      { na: 1, ns: -1, ua: 0, va: 2, uva: 0, uvb: 2 }   // -y（底面）
    ];

    // 大面细分：地面这种 68×54 的单个四边形只有 4 个顶点，
    // 顶点 AO / 雾距离都只能从四角插值（角落贴着墙 → 整块地面被压暗）。
    const SEG_MAX = 12;   // 每个方向最多 12 段
    const SEG_LEN = 6;    // 每段约 6 米

    for (const b of boxes) {
      const layer = R.layer[b.layer] !== undefined ? R.layer[b.layer] : R.layer.sand_wall;
      const sc = b.uvScale || 2;
      const h = [b.s[0] / 2, b.s[1] / 2, b.s[2] / 2];
      for (const f of faces) {
        const start = vbase;
        const fn = [0, 0, 0];
        fn[f.na] = f.ns;
        const segU = Math.max(1, Math.min(SEG_MAX, Math.ceil(2 * h[f.ua] / SEG_LEN)));
        const segV = Math.max(1, Math.min(SEG_MAX, Math.ceil(2 * h[f.va] / SEG_LEN)));
        for (let iv = 0; iv <= segV; iv++) {
          for (let iu = 0; iu <= segU; iu++) {
            const cu = (iu / segU) * 2 - 1;
            const cv = (iv / segV) * 2 - 1;
            const p3 = [0, 0, 0];
            p3[f.na] = b.p[f.na] + f.ns * h[f.na];
            p3[f.ua] = b.p[f.ua] + cu * h[f.ua];
            p3[f.va] = b.p[f.va] + cv * h[f.va];
            pos.push(p3[0], p3[1], p3[2]);
            nrm.push(fn[0], fn[1], fn[2]);
            // 顶面（+y）：支持 uvOff 让贴图从贴花左前角开始平铺（单个标识）。
            // 其他面保持「世界坐标 / uvScale」的绝对平铺（墙砖、地面纹理等）。
            if (f.na === 1 && f.ns === 1 && b.uvOff) {
              uv.push((p3[f.uva] - b.uvOff[0]) / sc, (p3[f.uvb] - b.uvOff[1]) / sc);
            } else {
              uv.push(p3[f.uva] / sc, p3[f.uvb] / sc);
            }
            lay.push(layer);
            const ao = computeAO(p3[0], p3[1], p3[2], boxes, b);
            lit.push(ao, ao, ao);
          }
        }
        const row = segU + 1;
        for (let iv = 0; iv < segV; iv++) {
          for (let iu = 0; iu < segU; iu++) {
            const a = start + iv * row + iu;
            const c = a + 1, d = a + row, e = d + 1;
            idx.push(a, c, e, a, e, d);
          }
        }
        vbase += row * (segV + 1);
      }
    }

    const attached = !!R.staticVAO;
    if (attached) bindVAO(R.staticVAO);
    const bset = (buf, arr, loc, n) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
      if (attached) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
      }
    };
    bset(R.staticPos, pos, 0, 3);
    bset(R.staticNrm, nrm, 1, 3);
    bset(R.staticUv, uv, 2, 2);
    bset(R.staticLayer, lay, 3, 1);
    bset(R.staticLight, lit, 4, 3);

    const vertexCount = pos.length / 3;
    if (!R.caps.uint32Index && vertexCount > 65535) {
      console.error('[Renderer] 关卡顶点数 ' + vertexCount + ' 超过 WebGL1 16 位索引上限，且缺少 OES_element_index_uint');
      if (attached) bindVAO(null);
      R.staticIndexCount = 0;
      R.stats.tris = 0;
      return;
    }
    const idxData = R.caps.uint32Index ? new Uint32Array(idx) : new Uint16Array(idx);
    R.idxType = R.caps.uint32Index ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.staticIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxData, gl.STATIC_DRAW);
    if (attached) bindVAO(null);
    R.staticIndexCount = idx.length;
    R.stats.tris = idx.length / 3;
  };

  /** 简易顶点 AO：靠近其它箱体处变暗 */
  function computeAO(x, y, z, boxes, self) {
    let occ = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b === self) continue;
      const dx = Math.max(Math.abs(x - b.p[0]) - b.s[0] / 2, 0);
      const dy = Math.max(Math.abs(y - b.p[1]) - b.s[1] / 2, 0);
      const dz = Math.max(Math.abs(z - b.p[2]) - b.s[2] / 2, 0);
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1.35) {
        const w = 1 - d / 1.35;
        occ += w * w * (b.p[1] > y - 0.05 ? 1.0 : 0.4);
      }
    }
    const ao = 1 - Math.min(occ, 1) * 0.42;
    return Math.max(ao, 0.52);
  }

  /* ===================== 画质 / 尺寸 ===================== */
  const QUALITY = {
    low: { scale: 0.60, fogMul: 1.35 },
    medium: { scale: 0.85, fogMul: 1.0 },
    high: { scale: 1.00, fogMul: 0.78 }
  };
  R.setQuality = function (q) {
    R.quality = QUALITY[q] ? q : 'medium';
    R.baseScale = QUALITY[R.quality].scale;
    if (R.env) R.env.fogDensity = R.baseFog * QUALITY[R.quality].fogMul;
    R.resize();
  };
  R.setRenderScale = function (s) { R.renderScale = M.clamp(s, 0.4, 1.0); R.resize(); };

  /** 推荐初始画质：真实 GPU + WebGL2 → high；真实 GPU + WebGL1 → medium；软件渲染 → low */
  R.recommendedQuality = function () {
    if (R.isSoftware) return 'low';
    if (R.glVersion === 'webgl2') return 'high';
    if (R.glVersion === 'webgl1') return 'medium';
    return 'medium';
  };

  R.resize = function () {
    if (!R.gl) return;
    const cv = R.canvas;
    const dpr = Math.min(global.devicePixelRatio || 1, 1.5);
    const w = Math.max(320, Math.floor((cv.clientWidth || 0) * dpr * R.renderScale * R.baseScale));
    const h = Math.max(240, Math.floor((cv.clientHeight || 0) * dpr * R.renderScale * R.baseScale));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    R.gl.viewport(0, 0, w, h);
  };

  /* ===================== 相机 ===================== */
  R.setCamera = function (cam) {
    const cp = cam.pos, yaw = cam.yaw, pitch = cam.pitch, roll = cam.roll || 0;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp2 = Math.cos(pitch), sp = Math.sin(pitch);
    const fwd = [sy * cp2, sp, -cy * cp2];
    const r0 = [cy, 0, sy];
    let up = M.v3cross(M.v3(), r0, fwd);
    M.v3norm(up, up);
    let right = r0;
    if (roll) {
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const cr1 = M.v3cross(M.v3(), fwd, r0);
      const cr2 = M.v3cross(M.v3(), fwd, up);
      right = [r0[0] * cr + cr1[0] * sr, r0[1] * cr + cr1[1] * sr, r0[2] * cr + cr1[2] * sr];
      up = [up[0] * cr + cr2[0] * sr, up[1] * cr + cr2[1] * sr, up[2] * cr + cr2[2] * sr];
      M.v3norm(right, right); M.v3norm(up, up);
    }
    const center = [cp[0] + fwd[0], cp[1] + fwd[1], cp[2] + fwd[2]];
    M.mat4lookAt(R.view, cp, center, up);
    const aspect = R.gl.drawingBufferWidth / Math.max(1, R.gl.drawingBufferHeight);
    M.mat4perspective(R.proj, cam.fov * M.DEG, aspect, 0.05, 400);
    M.mat4mul(R.viewProj, R.proj, R.view);
    M.mat4invert(R.invViewProj, R.viewProj);
    R.camPos[0] = cp[0]; R.camPos[1] = cp[1]; R.camPos[2] = cp[2];
    R.camRight[0] = right[0]; R.camRight[1] = right[1]; R.camRight[2] = right[2];
    R.camUp[0] = up[0]; R.camUp[1] = up[1]; R.camUp[2] = up[2];
    R.camFwd[0] = fwd[0]; R.camFwd[1] = fwd[1]; R.camFwd[2] = fwd[2];
    R.fov = cam.fov;
  };

  R.setEnv = function (env) {
    if (!R.env) return;
    Object.assign(R.env, env);
    if (env.fogDensity) {
      R.baseFog = env.fogDensity;
      R.env.fogDensity = env.fogDensity * QUALITY[R.quality].fogMul;
    }
  };

  /* ===================== 提交 API ===================== */
  R.beginFrame = function () {
    R.worldBatch.reset(); R.viewBatch.reset(); R.transBatch.reset();
    R.spriteBatch.reset(); R.viewSpriteBatch.reset();
    R.stats.drawCalls = 0; R.stats.instances = 0;
  };

  R.addInstance = function (m, layerName, tint, opts) {
    opts = opts || {};
    const layer = R.layer[layerName] !== undefined ? R.layer[layerName] : 0;
    const t = tint || WHITE;
    if (opts.view) R.viewBatch.add(m, layer, t);
    else if (opts.transparent) R.transBatch.add(m, layer, t);
    else R.worldBatch.add(m, layer, t);
  };

  R.addSprite = function (pos, size, layerName, tint, rot, view) {
    const layer = R.layer[layerName] !== undefined ? R.layer[layerName] : 0;
    const t = tint || WHITE;
    if (view) R.viewSpriteBatch.add(pos, size, layer, t, rot || 0);
    else R.spriteBatch.add(pos, size, layer, t, rot || 0);
  };

  /* ===================== 渲染 ===================== */
  function bindInstAttrs(gl, buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, INST_STRIDE, 0);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INST_STRIDE, 16);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INST_STRIDE, 32);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, INST_STRIDE, 48);
    gl.vertexAttribPointer(7, 1, gl.FLOAT, false, INST_STRIDE, 64);
    gl.vertexAttribPointer(8, 4, gl.FLOAT, false, INST_STRIDE, 68);
    if (R.glVersion !== 'webgl2' && R.caps.instanced) {
      // OES VAO 是否保存 divisor 依赖实现，WebGL1 每次重绑都显式设一遍
      for (let i = 3; i <= 8; i++) setDivisor(i, 1);
    }
  }
  function bindSpriteAttrs(gl, buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, SPR_STRIDE, 0);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPR_STRIDE, 12);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, SPR_STRIDE, 16);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, SPR_STRIDE, 24);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, SPR_STRIDE, 28);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, SPR_STRIDE, 44);
    if (R.glVersion !== 'webgl2' && R.caps.instanced) {
      for (let i = 1; i <= 6; i++) setDivisor(i, 1);
    }
  }

  /** 画一批实例立方体（调用前 progInst + uniform 已设置好） */
  function issueInstDraw(batch) {
    const gl = R.gl;
    batch.upload();
    if (R.caps.instanced) {
      if (R.caps.vao) { bindVAO(R.instVAO.vao); bindInstAttrs(gl, batch.buf); }
      else setupInstState(true, batch.buf);
      drawElementsInstanced(gl.TRIANGLES, R.cube.count, gl.UNSIGNED_SHORT, 0, batch.count);
    } else {
      // 没有 ANGLE_instanced_arrays：逐实例设常量属性 + drawElements
      if (R.caps.vao) bindVAO(R.instVAO.vao); else setupInstState(false, null);
      const d = batch.data, n = batch.count, cubeCount = R.cube.count;
      for (let i = 0; i < n; i++) {
        const b = i * INST_FLOATS;
        gl.vertexAttrib4f(3, d[b], d[b + 1], d[b + 2], d[b + 3]);
        gl.vertexAttrib4f(4, d[b + 4], d[b + 5], d[b + 6], d[b + 7]);
        gl.vertexAttrib4f(5, d[b + 8], d[b + 9], d[b + 10], d[b + 11]);
        gl.vertexAttrib4f(6, d[b + 12], d[b + 13], d[b + 14], d[b + 15]);
        gl.vertexAttrib1f(7, d[b + 16]);
        gl.vertexAttrib4f(8, d[b + 17], d[b + 18], d[b + 19], d[b + 20]);
        gl.drawElements(gl.TRIANGLES, cubeCount, gl.UNSIGNED_SHORT, 0);
      }
    }
  }

  /** 画一批精灵（调用前 progSprite + uniform 已设置好） */
  function issueSpriteDraw(batch) {
    const gl = R.gl;
    batch.upload();
    if (R.caps.instanced) {
      if (R.caps.vao) { bindVAO(R.spriteVAO.vao); bindSpriteAttrs(gl, batch.buf); }
      else setupSpriteState(true, batch.buf);
      drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.count);
    } else {
      if (R.caps.vao) bindVAO(R.spriteVAO.vao); else setupSpriteState(false, null);
      const d = batch.data;
      for (let i = 0; i < batch.count; i++) {
        const o = i * SPR_FLOATS;
        gl.vertexAttrib3f(1, d[o], d[o + 1], d[o + 2]);
        gl.vertexAttrib1f(2, d[o + 3]);
        gl.vertexAttrib2f(3, d[o + 4], d[o + 5]);
        gl.vertexAttrib1f(4, d[o + 6]);
        gl.vertexAttrib4f(5, d[o + 7], d[o + 8], d[o + 9], d[o + 10]);
        gl.vertexAttrib1f(6, d[o + 11]);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }
  }

  R.render = function () {
    const gl = R.gl;
    if (!gl) return;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);

    /* --- 天空 --- */
    gl.depthMask(false);
    gl.useProgram(R.progSky.prog);
    setAtlasUniforms(R.progSky);
    if (R.caps.vao) bindVAO(R.skyVAO); else setupSkyState();
    gl.uniformMatrix4fv(R.progSky.u.uInvViewProj, false, R.invViewProj);
    gl.uniform3fv(R.progSky.u.uCamPos, R.camPos);
    gl.uniform3fv(R.progSky.u.uSunDir, R.env.sunDir);
    gl.uniform3fv(R.progSky.u.uSkyTop, R.env.skyTop);
    gl.uniform3fv(R.progSky.u.uSkyBottom, R.env.skyBottom);
    gl.uniform3fv(R.progSky.u.uSunColor, R.env.sunColor);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    R.stats.drawCalls++;
    gl.depthMask(true);

    gl.activeTexture(gl.TEXTURE0);
    if (R.glVersion === 'webgl2') gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.tex);
    else gl.bindTexture(gl.TEXTURE_2D, R.tex);

    /* --- 静态关卡 --- */
    if (R.staticIndexCount) {
      const p = R.progStatic;
      gl.useProgram(p.prog);
      setAtlasUniforms(p);
      gl.uniformMatrix4fv(p.u.uViewProj, false, R.viewProj);
      gl.uniform3fv(p.u.uCamPos, R.camPos);
      gl.uniform3fv(p.u.uSunDir, R.env.sunDir);
      gl.uniform3fv(p.u.uSunColor, R.env.sunColor);
      gl.uniform3fv(p.u.uAmbient, R.env.ambient);
      gl.uniform3fv(p.u.uFogColor, R.env.fogColor);
      gl.uniform1f(p.u.uFogDensity, R.env.fogDensity);
      gl.uniform1i(p.u.uTex, 0);
      if (R.caps.vao) bindVAO(R.staticVAO); else setupStaticState();
      gl.drawElements(gl.TRIANGLES, R.staticIndexCount, R.idxType, 0);
      R.stats.drawCalls++;
    }

    /* --- 动态实体 --- */
    const pI = R.progInst;
    gl.useProgram(pI.prog);
    setAtlasUniforms(pI);
    gl.uniformMatrix4fv(pI.u.uViewProj, false, R.viewProj);
    gl.uniform3fv(pI.u.uCamPos, R.camPos);
    gl.uniform3fv(pI.u.uSunDir, R.env.sunDir);
    gl.uniform3fv(pI.u.uSunColor, R.env.sunColor);
    gl.uniform3fv(pI.u.uAmbient, R.env.ambient);
    gl.uniform3fv(pI.u.uFogColor, R.env.fogColor);
    gl.uniform1f(pI.u.uFogDensity, R.env.fogDensity);
    gl.uniform1i(pI.u.uTex, 0);
    if (R.worldBatch.count) {
      issueInstDraw(R.worldBatch);
      R.stats.drawCalls++; R.stats.instances += R.worldBatch.count;
    }
    if (R.transBatch.count) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      issueInstDraw(R.transBatch);
      gl.depthMask(true); gl.disable(gl.BLEND);
      R.stats.drawCalls++; R.stats.instances += R.transBatch.count;
    }

    /* --- 精灵 --- */
    const drawSprites = (batch, viewProj, camPos, right, up) => {
      if (!batch.count) return;
      const p = R.progSprite;
      gl.useProgram(p.prog);
      setAtlasUniforms(p);
      gl.uniformMatrix4fv(p.u.uViewProj, false, viewProj);
      gl.uniform3fv(p.u.uCamPos, camPos);
      gl.uniform3fv(p.u.uRight, right);
      gl.uniform3fv(p.u.uUp, up);
      gl.uniform3fv(p.u.uFogColor, R.env.fogColor);
      gl.uniform1f(p.u.uFogDensity, R.env.fogDensity);
      gl.uniform1i(p.u.uTex, 0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      issueSpriteDraw(batch);
      gl.depthMask(true); gl.disable(gl.BLEND);
      R.stats.drawCalls++;
    };
    drawSprites(R.spriteBatch, R.viewProj, R.camPos, R.camRight, R.camUp);

    /* --- 视角模型（独立 FOV 与深度）--- */
    if (R.viewBatch.count || R.viewSpriteBatch.count) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const aspect = gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight);
      M.mat4perspective(R.vmProj, 58 * M.DEG, aspect, 0.01, 12);
      if (R.viewBatch.count) {
        gl.useProgram(pI.prog);
        gl.uniformMatrix4fv(pI.u.uViewProj, false, R.vmProj);
        issueInstDraw(R.viewBatch);
        R.stats.drawCalls++;
      }
      if (R.viewSpriteBatch.count) {
        const p = R.progSprite;
        gl.useProgram(p.prog);
        setAtlasUniforms(p);
        gl.uniformMatrix4fv(p.u.uViewProj, false, R.vmProj);
        gl.uniform3fv(p.u.uCamPos, [0, 0, 0]);
        gl.uniform3fv(p.u.uRight, [1, 0, 0]);
        gl.uniform3fv(p.u.uUp, [0, 1, 0]);
        gl.uniform1i(p.u.uTex, 0);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        issueSpriteDraw(R.viewSpriteBatch);
        gl.depthMask(true); gl.disable(gl.BLEND);
        R.stats.drawCalls++;
      }
    }

    if (R.caps.vao) bindVAO(null);
  };

  global.Renderer = R;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
