/* ============================================================
   renderer.js — 自研 WebGL2 渲染器
   通道：
     1) 天空（全屏渐变）
     2) 静态关卡几何（一次性烘焙 + 顶点 AO，1 次 draw）
     3) 实例化动态实体（玩家/Bot/掉落物，1 次 draw）
     4) 精灵（枪口火焰/弹孔/血花，1 次 draw）
     5) 视角模型（独立投影，1 次 draw）
   全局命名空间: Renderer
   ============================================================ */
(function (global) {
  'use strict';

  const WHITE = [1, 1, 1, 1];
  const INST_FLOATS = 21;  // mat4(16) + layer(1) + tint(4)
  const INST_STRIDE = INST_FLOATS * 4;
  const SPR_FLOATS = 12;   // center(3) size(1) uv(2) layer(1) tint(4) rot(1)
  const SPR_STRIDE = SPR_FLOATS * 4;

  const R = {
    gl: null, canvas: null,
    renderScale: 1.0, baseScale: 0.85, quality: 'medium',
    stats: { drawCalls: 0, tris: 0, instances: 0 }
  };

  /* ===================== 着色器 ===================== */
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

  /* ===================== 批次 ===================== */
  function Batch(gl, cap, floatsPerInst) {
    this.gl = gl; this.cap = cap; this.floats = floatsPerInst;
    this.data = new Float32Array(cap * floatsPerInst);
    this.count = 0;
    this.buf = gl.createBuffer();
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

  /* ===================== 初始化 ===================== */
  R.init = function (canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false
    });
    if (!gl) return false;
    R.gl = gl; R.canvas = canvas;

    R.progStatic = GLU.program(gl, VS_STATIC, FS_STATIC, 'static');
    R.progInst = GLU.program(gl, VS_INST, FS_INST, 'inst');
    R.progSprite = GLU.program(gl, VS_SPRITE, FS_SPRITE, 'sprite');
    R.progSky = GLU.program(gl, VS_SKY, FS_SKY, 'sky');

    const atlas = TEX.build(gl);
    R.tex = atlas.tex;
    R.layer = TEX.layerIndex;

    R.cube = buildCube();

    /* --- 静态关卡 --- */
    R.staticVAO = gl.createVertexArray();
    R.staticPos = gl.createBuffer(); R.staticNrm = gl.createBuffer();
    R.staticUv = gl.createBuffer(); R.staticLayer = gl.createBuffer();
    R.staticLight = gl.createBuffer(); R.staticIdx = gl.createBuffer();
    R.staticIndexCount = 0;

    /* --- 实例化 --- */
    R.instVAO = buildInstVAO(R.cube);
    R.worldBatch = new InstBatch(gl, 4096);
    R.viewBatch = new InstBatch(gl, 256);
    R.transBatch = new InstBatch(gl, 2048);

    /* --- 精灵 --- */
    R.spriteVAO = buildSpriteVAO();
    R.spriteBatch = new SpriteBatch(gl, 1024);
    R.viewSpriteBatch = new SpriteBatch(gl, 64);

    /* --- 天空 --- */
    R.skyVAO = gl.createVertexArray();
    const sb = gl.createBuffer();
    gl.bindVertexArray(R.skyVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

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
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, GLU.buffer(gl, gl.ARRAY_BUFFER, cube.pos));
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, GLU.buffer(gl, gl.ARRAY_BUFFER, cube.nrm));
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, GLU.buffer(gl, gl.ARRAY_BUFFER, cube.uv));
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, GLU.buffer(gl, gl.ELEMENT_ARRAY_BUFFER, cube.idx));
    // 实例属性统一指向同一个交错缓冲区（每帧重绑）
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, 4096 * INST_STRIDE, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(3 + i);
      gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, INST_STRIDE, i * 16);
      gl.vertexAttribDivisor(3 + i, 1);
    }
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 1, gl.FLOAT, false, INST_STRIDE, 64); gl.vertexAttribDivisor(7, 1);
    gl.enableVertexAttribArray(8); gl.vertexAttribPointer(8, 4, gl.FLOAT, false, INST_STRIDE, 68); gl.vertexAttribDivisor(8, 1);
    gl.bindVertexArray(null);
    return { vao };
  }

  function buildSpriteVAO() {
    const gl = R.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, GLU.buffer(gl, gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1])));
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, 1024 * SPR_STRIDE, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, SPR_STRIDE, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPR_STRIDE, 12); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, SPR_STRIDE, 16); gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, SPR_STRIDE, 24); gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, SPR_STRIDE, 28); gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 1, gl.FLOAT, false, SPR_STRIDE, 44); gl.vertexAttribDivisor(6, 1);
    gl.bindVertexArray(null);
    return { vao };
  }

  /* ===================== 关卡烘焙 ===================== */
  R.buildLevel = function (map) {
    const gl = R.gl;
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

    gl.bindVertexArray(R.staticVAO);
    const bset = (buf, arr, loc, n) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    };
    bset(R.staticPos, pos, 0, 3);
    bset(R.staticNrm, nrm, 1, 3);
    bset(R.staticUv, uv, 2, 2);
    bset(R.staticLayer, lay, 3, 1);
    bset(R.staticLight, lit, 4, 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.staticIdx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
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
    R.env.fogDensity = R.baseFog * QUALITY[R.quality].fogMul;
    R.resize();
  };
  R.setRenderScale = function (s) { R.renderScale = M.clamp(s, 0.4, 1.0); R.resize(); };

  R.resize = function () {
    if (!R.gl) return;
    const cv = R.canvas;
    const dpr = Math.min(global.devicePixelRatio || 1, 1.5);
    const w = Math.max(320, Math.floor(cv.clientWidth * dpr * R.renderScale * R.baseScale));
    const h = Math.max(240, Math.floor(cv.clientHeight * dpr * R.renderScale * R.baseScale));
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
  }
  function bindSpriteAttrs(gl, buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, SPR_STRIDE, 0);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPR_STRIDE, 12);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, SPR_STRIDE, 16);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, SPR_STRIDE, 24);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, SPR_STRIDE, 28);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, SPR_STRIDE, 44);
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
    gl.bindVertexArray(R.skyVAO);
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
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.tex);

    /* --- 静态关卡 --- */
    if (R.staticIndexCount) {
      const p = R.progStatic;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uViewProj, false, R.viewProj);
      gl.uniform3fv(p.u.uCamPos, R.camPos);
      gl.uniform3fv(p.u.uSunDir, R.env.sunDir);
      gl.uniform3fv(p.u.uSunColor, R.env.sunColor);
      gl.uniform3fv(p.u.uAmbient, R.env.ambient);
      gl.uniform3fv(p.u.uFogColor, R.env.fogColor);
      gl.uniform1f(p.u.uFogDensity, R.env.fogDensity);
      gl.uniform1i(p.u.uTex, 0);
      gl.bindVertexArray(R.staticVAO);
      gl.drawElements(gl.TRIANGLES, R.staticIndexCount, gl.UNSIGNED_INT, 0);
      R.stats.drawCalls++;
    }

    /* --- 动态实体 --- */
    const pI = R.progInst;
    gl.useProgram(pI.prog);
    gl.uniformMatrix4fv(pI.u.uViewProj, false, R.viewProj);
    gl.uniform3fv(pI.u.uCamPos, R.camPos);
    gl.uniform3fv(pI.u.uSunDir, R.env.sunDir);
    gl.uniform3fv(pI.u.uSunColor, R.env.sunColor);
    gl.uniform3fv(pI.u.uAmbient, R.env.ambient);
    gl.uniform3fv(pI.u.uFogColor, R.env.fogColor);
    gl.uniform1f(pI.u.uFogDensity, R.env.fogDensity);
    gl.uniform1i(pI.u.uTex, 0);
    gl.bindVertexArray(R.instVAO.vao);
    if (R.worldBatch.count) {
      R.worldBatch.upload(); bindInstAttrs(gl, R.worldBatch.buf);
      gl.drawElementsInstanced(gl.TRIANGLES, R.cube.count, gl.UNSIGNED_SHORT, 0, R.worldBatch.count);
      R.stats.drawCalls++; R.stats.instances += R.worldBatch.count;
    }
    if (R.transBatch.count) {
      R.transBatch.upload(); bindInstAttrs(gl, R.transBatch.buf);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.drawElementsInstanced(gl.TRIANGLES, R.cube.count, gl.UNSIGNED_SHORT, 0, R.transBatch.count);
      gl.depthMask(true); gl.disable(gl.BLEND);
      R.stats.drawCalls++; R.stats.instances += R.transBatch.count;
    }

    /* --- 精灵 --- */
    const drawSprites = (batch, viewProj, camPos, right, up) => {
      if (!batch.count) return;
      const p = R.progSprite;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uViewProj, false, viewProj);
      gl.uniform3fv(p.u.uCamPos, camPos);
      gl.uniform3fv(p.u.uRight, right);
      gl.uniform3fv(p.u.uUp, up);
      gl.uniform3fv(p.u.uFogColor, R.env.fogColor);
      gl.uniform1f(p.u.uFogDensity, R.env.fogDensity);
      gl.uniform1i(p.u.uTex, 0);
      gl.bindVertexArray(R.spriteVAO.vao);
      batch.upload(); bindSpriteAttrs(gl, batch.buf);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.count);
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
        gl.bindVertexArray(R.instVAO.vao);
        R.viewBatch.upload(); bindInstAttrs(gl, R.viewBatch.buf);
        gl.drawElementsInstanced(gl.TRIANGLES, R.cube.count, gl.UNSIGNED_SHORT, 0, R.viewBatch.count);
        R.stats.drawCalls++;
      }
      if (R.viewSpriteBatch.count) {
        const p = R.progSprite;
        gl.useProgram(p.prog);
        gl.uniformMatrix4fv(p.u.uViewProj, false, R.vmProj);
        gl.uniform3fv(p.u.uCamPos, [0, 0, 0]);
        gl.uniform3fv(p.u.uRight, [1, 0, 0]);
        gl.uniform3fv(p.u.uUp, [0, 1, 0]);
        gl.uniform1i(p.u.uTex, 0);
        gl.bindVertexArray(R.spriteVAO.vao);
        R.viewSpriteBatch.upload(); bindSpriteAttrs(gl, R.viewSpriteBatch.buf);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, R.viewSpriteBatch.count);
        gl.depthMask(true); gl.disable(gl.BLEND);
        R.stats.drawCalls++;
      }
    }

    gl.bindVertexArray(null);
  };

  global.Renderer = R;
})(window);
