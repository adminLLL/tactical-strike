#!/usr/bin/env node
/**
 * platform-diag.js — v2.0 多平台（银河麒麟 / WebGL1 回退）诊断测试
 *
 * 分三部分：
 *   1) 源码级断言：renderer.js / glutil.js / device.js 里确实存在 WebGL1 回退、
 *      纹理图集、ANGLE_instanced_arrays、推荐画质、failReason 等路径；
 *      tools/kylin 脚本与 docs/KYLIN.md 存在且为 LF 文本。
 *   2) device.js：vm 沙盒加载（无 window/document/navigator），平台检测与旧 API 行为。
 *   3) 渲染器功能测试：用纯 JS 模拟 WebGL 上下文（不依赖真实 GPU），验证
 *      WebGL2 首选、WebGL1 回退（有/无实例化扩展、有/无 VAO、experimental-webgl）、
 *      图集、逐实例循环绘制、软件渲染识别与 recommendedQuality、各失败路径的
 *      failReason、以及重复 init 不泄漏 GL 资源。
 *
 * 用法: node test/platform-diag.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n' + '─'.repeat(72) + '\n' + t); }

/* ============================================================
   1. 源码级断言
   ============================================================ */
section('1. 源码级断言（renderer / glutil / device / 脚本 / 文档）');

const rendererSrc = read('js/engine/renderer.js');
const glutilSrc = read('js/engine/glutil.js');
const deviceSrc = read('js/util/device.js');

check('renderer 先请求 webgl2 上下文', rendererSrc.indexOf("getContext('webgl2'") >= 0);
check('renderer 有 webgl 上下文回退', rendererSrc.indexOf("getContext('webgl'") >= 0);
check('renderer 有 experimental-webgl 回退', rendererSrc.indexOf("'experimental-webgl'") >= 0);
check('renderer 记录 glVersion', /glVersion\s*=/.test(rendererSrc));
check('renderer 记录 caps', /caps\s*=/.test(rendererSrc) && /instanced\s*:/.test(rendererSrc) && /vao\s*:/.test(rendererSrc));
check('renderer 记录 failReason', /failReason/.test(rendererSrc));
check('renderer 调用 TEX.buildAtlas', rendererSrc.indexOf('TEX.buildAtlas') >= 0);
check('renderer 图集不可用时 failReason=纹理图集不可用', rendererSrc.indexOf("'纹理图集不可用'") >= 0);
check('renderer 使用 ANGLE_instanced_arrays', rendererSrc.indexOf("'ANGLE_instanced_arrays'") >= 0);
check('renderer 使用 OES_vertex_array_object', rendererSrc.indexOf("'OES_vertex_array_object'") >= 0);
check('renderer 使用 OES_element_index_uint', rendererSrc.indexOf("'OES_element_index_uint'") >= 0);
check('renderer 使用 WEBGL_debug_renderer_info', rendererSrc.indexOf("'WEBGL_debug_renderer_info'") >= 0);
check('renderer 有 isSoftware 标记', /isSoftware\s*=/.test(rendererSrc));
check('renderer 有 recommendedQuality()', /recommendedQuality\s*=\s*function/.test(rendererSrc));
check('renderer 保留 #version 300 es 着色器', rendererSrc.indexOf('#version 300 es') >= 0 && rendererSrc.indexOf('sampler2DArray') >= 0);
check('renderer 有 GLSL ES 1.00 着色器标记', /attribute\s+vec/.test(rendererSrc) && /varying\s+mediump/.test(rendererSrc) &&
  /gl_FragColor/.test(rendererSrc) && /texture2D\(/.test(rendererSrc) && /GL_FRAGMENT_PRECISION_HIGH/.test(rendererSrc));
check('renderer 图集 UV 有 fract + 半像素内缩 uniform', /fract\(/.test(rendererSrc) && /uAtlasGrid/.test(rendererSrc) &&
  /uAtlasInset/.test(rendererSrc) && /0\.5\s*\/\s*R\.atlas\.size/.test(rendererSrc));
check('renderer 无实例化扩展时有逐实例循环 + 常量属性', /vertexAttrib4f\(/.test(rendererSrc) && /drawElements\(gl\.TRIANGLES/.test(rendererSrc));
check('renderer 无 VAO 扩展时有手动属性绑定', /function setupInstState/.test(rendererSrc) && /function setupStaticState/.test(rendererSrc) &&
  /function setupSpriteState/.test(rendererSrc) && /function setupSkyState/.test(rendererSrc));
check('renderer 软件渲染识别包含关键模式', /llvmpipe/.test(rendererSrc) && /softpipe/.test(rendererSrc) &&
  /swiftshader/.test(rendererSrc) && /mesa/.test(rendererSrc) && /virtualbox/.test(rendererSrc) && /vmware/.test(rendererSrc));
check('renderer 存在 dispose/重复 init 清理', /R\.dispose\s*=\s*function/.test(rendererSrc) && /owned\.programs/.test(rendererSrc));
check('glutil 支持 bindAttribLocation（WebGL1 attribute 定位）', glutilSrc.indexOf('bindAttribLocation') >= 0);
check('glutil 编译/链接失败附带 glStage/glTag/glLog', /glStage/.test(glutilSrc) && /glTag/.test(glutilSrc) && /glLog/.test(glutilSrc));
check('glutil 纹理生成对 WebGL1 用 RGBA 兜底', /isGL2/.test(glutilSrc) && /gl\.RGBA/.test(glutilSrc));
check('device.js 暴露 detectPlatform 与惰性 platform', /detectPlatform/.test(deviceSrc) && /defineProperty\(Device,\s*'platform'/.test(deviceSrc));
check('device.js 覆盖麒麟/UOS/Deepin/Linux', /kylin/.test(deviceSrc) && /银河麒麟/.test(deviceSrc) && /uos/.test(deviceSrc) && /deepin/.test(deviceSrc) && /Linux/.test(deviceSrc));
check('device.js 源码不直接访问 document', deviceSrc.indexOf('document.') < 0 && deviceSrc.indexOf('getElementById') < 0);

const scriptSrc = read('tools/kylin/start-kylin.sh');
const serveSrc = read('tools/kylin/serve.sh');
const docSrc = read('docs/KYLIN.md');

check('start-kylin.sh 存在且有 bash shebang', scriptSrc.indexOf('#!/usr/bin/env bash') === 0 || scriptSrc.indexOf('#!/bin/bash') === 0);
check('start-kylin.sh 为 LF 换行', scriptSrc.indexOf('\r') < 0);
check('serve.sh 为 LF 换行', serveSrc.indexOf('\r') < 0);
check('start-kylin.sh 探测多种浏览器', /chromium/.test(scriptSrc) && /google-chrome/.test(scriptSrc) &&
  /kylin-browser/.test(scriptSrc) && /firefox/.test(scriptSrc));
check('start-kylin.sh 带 WebGL 启动参数', /--enable-webgl/.test(scriptSrc) && /--ignore-gpu-blocklist/.test(scriptSrc) &&
  /--enable-webgl-draft-extensions/.test(scriptSrc));
check('start-kylin.sh 支持本地 HTTP 静态服务器回退', /python3/.test(scriptSrc) && /http\.server/.test(scriptSrc) &&
  /--serve/.test(scriptSrc) && /8080/.test(scriptSrc));
check('start-kylin.sh 打印诊断信息', /print_diagnostics/.test(scriptSrc) && /glxinfo/.test(scriptSrc) && /lspci/.test(scriptSrc));
check('serve.sh 仅起 http.server', /http\.server/.test(serveSrc) && /python3/.test(serveSrc) && !/chromium/.test(serveSrc));
check('docs/KYLIN.md 为 LF 且覆盖关键主题', docSrc.indexOf('\r') < 0 && /WebGL2/.test(docSrc) && /WebGL1/.test(docSrc) &&
  /llvmpipe/.test(docSrc) && /recommendedQuality/.test(docSrc) && /buildAtlas/.test(docSrc) &&
  /about:gpu/.test(docSrc) && /chmod \+x/.test(docSrc) && /apt/.test(docSrc));

/* ============================================================
   2. device.js 平台检测（vm 无头加载）
   ============================================================ */
section('2. device.js 平台检测');

function loadDeviceNoWindow(extra) {
  const sb = Object.assign({}, extra || {});
  const ctx = vm.createContext(sb);
  vm.runInContext(read('js/util/device.js'), ctx, { filename: 'device.js' });
  return sb;
}
function loadDeviceWithWindow(nav) {
  const w = { navigator: nav || { userAgent: '' } };
  w.window = w;
  const ctx = vm.createContext(w);
  vm.runInContext(read('js/util/device.js'), ctx, { filename: 'device.js' });
  return w.Device;
}

const bare = loadDeviceNoWindow({});
const DeviceBare = bare.Device;
check('无 window/document/navigator 可加载 device.js', !!DeviceBare);
check('加载时未访问 document/window（不抛异常）', !!DeviceBare && typeof DeviceBare.isTouch === 'function');
check('无 navigator 时 platform 为 other 且不抛异常', !!DeviceBare && DeviceBare.platform.os === 'other' &&
  !DeviceBare.platform.isKylin && DeviceBare.platform.browser === 'other');
const desc = Object.getOwnPropertyDescriptor(DeviceBare, 'platform');
check('Device.platform 是惰性 getter', !!desc && typeof desc.get === 'function');

const UA = {
  kylinChrome: 'Mozilla/5.0 (X11; Kylin; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.5414.119 Safari/537.36',
  kylinZh: 'Mozilla/5.0 (X11; 银河麒麟; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.84 Safari/537.36',
  uos: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/87.0.4280.141 Safari/537.36 UOS',
  deepin: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.69 Safari/537.36 Deepin',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
};

function platform(ua) { return DeviceBare.detectPlatform(ua); }
let p = platform(UA.kylinChrome);
check('Kylin Chrome UA → os=kylin/isKylin/isLinux/chrome', p.os === 'kylin' && p.isKylin && p.isLinux && !p.isMobile && p.browser === 'chrome');
p = platform(UA.kylinZh);
check('含「银河麒麟」的 UA → os=kylin', p.os === 'kylin' && p.isKylin && p.isLinux);
p = platform(UA.uos);
check('UOS UA → 国产桌面 kylin/isKylin', p.os === 'kylin' && p.isKylin && p.isLinux && p.browser === 'chrome');
p = platform(UA.deepin);
check('Deepin UA → 国产桌面 kylin/isKylin', p.os === 'kylin' && p.isKylin && p.isLinux);
p = platform(UA.winChrome);
check('Windows Chrome UA → windows/chrome', p.os === 'windows' && !p.isKylin && !p.isLinux && p.browser === 'chrome');
p = platform(UA.winEdge);
check('Edge UA → browser=edge', p.os === 'windows' && p.browser === 'edge');
p = platform(UA.linuxFirefox);
check('普通 Linux Firefox UA → linux/firefox/isLinux', p.os === 'linux' && p.isLinux && !p.isKylin && p.browser === 'firefox');
p = platform(UA.macSafari);
check('macOS Safari UA → mac/safari', p.os === 'mac' && !p.isLinux && p.browser === 'safari');
p = platform(UA.iphone);
check('iPhone UA → ios/isMobile/safari', p.os === 'ios' && p.isMobile && p.browser === 'safari');
p = platform(UA.android);
check('Android UA → android/isMobile，且不误判为桌面 Linux', p.os === 'android' && p.isMobile && !p.isLinux && !p.isKylin && p.browser === 'chrome');
p = platform('');
check('空 UA → other/other', p.os === 'other' && p.browser === 'other' && !p.isMobile && !p.isLinux);

const sbDyn = loadDeviceNoWindow({ navigator: { userAgent: UA.kylinChrome } });
const Ddyn = sbDyn.Device;
check('Device.platform 按当前 navigator UA 判定（Kylin）', Ddyn.platform.os === 'kylin' && Ddyn.platform.isKylin);
sbDyn.navigator.userAgent = UA.winChrome;
check('Device.platform 惰性：UA 改变后重新计算', Ddyn.platform.os === 'windows' && !Ddyn.platform.isKylin);

const Dwin = loadDeviceWithWindow({ userAgent: UA.kylinChrome });
check('有 window 对象时 Device.platform 也能读 UA', Dwin.platform.os === 'kylin' && Dwin.platform.browser === 'chrome');

/* 原有 isTouch/detect/MOBILE_UA 行为不变 */
const D = DeviceBare;
check('MOBILE_UA 仍是可用的正则', typeof D.MOBILE_UA === 'object' && typeof D.MOBILE_UA.test === 'function' &&
  D.MOBILE_UA.test('Android') === true && D.MOBILE_UA.test('Windows NT 10.0') === false);
check('isTouch: 空 UA → false', D.isTouch({ userAgent: '' }) === false);
check('isTouch: Android UA → true', D.isTouch({ userAgent: UA.android }) === true);
check('isTouch: 触屏 Windows 本有精确指针 → false', D.isTouch({ userAgent: UA.winChrome, anyFine: true, coarse: true, noHover: true }) === false);
check('isTouch: coarse+noHover → true', D.isTouch({ userAgent: '', coarse: true, noHover: true }) === true);
check('isTouch: 小窗口不参与判定', D.isTouch({ userAgent: '', width: 375, height: 667 }) === false);
check('detect: 麒麟桌面（无触屏媒体查询）→ false', D.detect({
  navigator: { userAgent: UA.kylinChrome }, innerWidth: 1920, innerHeight: 1080,
  matchMedia: function () { return { matches: false }; }
}) === false);

/* ============================================================
   3. 渲染器功能测试（纯 JS 模拟 WebGL）
   ============================================================ */
section('3. 渲染器功能测试（模拟 WebGL 上下文）');

function makeFakeGL(version, cfg) {
  cfg = cfg || {};
  const C = {
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88E4, DYNAMIC_DRAW: 0x88E8,
    FLOAT: 0x1406, UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, UNSIGNED_BYTE: 0x1401,
    TRIANGLES: 0x0004, TEXTURE_2D: 0x0DE1, TEXTURE_2D_ARRAY: 0x8C1A,
    TEXTURE0: 0x84C0, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601, LINEAR_MIPMAP_LINEAR: 0x2703, NEAREST: 0x2600, CLAMP_TO_EDGE: 0x812F, REPEAT: 0x2901,
    VERTEX_SHADER: 0x8B31, FRAGMENT_SHADER: 0x8B30, COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82,
    ACTIVE_UNIFORMS: 0x8B86, ACTIVE_ATTRIBUTES: 0x8B89,
    DEPTH_TEST: 0x0B71, LEQUAL: 0x0203, CULL_FACE: 0x0B44, BACK: 0x0405, BLEND: 0x0BE2,
    SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303, DEPTH_BUFFER_BIT: 0x0100,
    MAX_TEXTURE_SIZE: 0x0D33, RENDERER: 0x1F01, NO_ERROR: 0, VERSION: 0x1F02, SHADING_LANGUAGE_VERSION: 0x8B8C
  };
  const UNMASKED_RENDERER_WEBGL = 0x9246, UNMASKED_VENDOR_WEBGL = 0x9245;
  const rendererString = cfg.rendererString || 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 Direct3D11 vs_5_0 ps_5_0)';
  const calls = {
    extensions: [], shaderSrcs: [], bindAttribs: [], compiled: 0, linked: 0,
    useProgram: 0, bufferData: 0, bufferDataType: [], bufferSubData: 0, attribPointers: 0,
    divisors: 0, divisorsANGLE: 0,
    draws: [], drawsInstanced: [], drawsArrays: [], drawsArraysInstanced: [],
    deletes: { program: 0, buffer: 0, texture: 0, shader: 0, vao: 0 },
    viewports: [], enabled: new Set(), enabledCaps: new Set(),
    attrib4f: 0, attrib3f: 0, attrib2f: 0, attrib1f: 0, uniformCalls: 0, clearCalls: 0,
    texParams: [], bindTextures: [], programsCreated: 0
  };
  const alive = { programs: new Set(), buffers: new Set(), textures: new Set(), shaders: new Set(), vaos: new Set() };
  let uid = 0, compileCount = 0, linkCount = 0;
  const gl = Object.assign({}, C);
  gl.drawingBufferWidth = 800;
  gl.drawingBufferHeight = 600;

  function enabledSnapshot() { return Array.from(calls.enabled); }

  gl.getExtension = function (name) {
    calls.extensions.push(name);
    if (name === 'WEBGL_debug_renderer_info') {
      return cfg.noDebugExtension ? null : { UNMASKED_RENDERER_WEBGL: UNMASKED_RENDERER_WEBGL, UNMASKED_VENDOR_WEBGL: UNMASKED_VENDOR_WEBGL };
    }
    if (version === 'webgl2') return null;
    if (cfg.noCapExtensions) return null;
    if (name === 'ANGLE_instanced_arrays') {
      return {
        vertexAttribDivisorANGLE: function (loc, d) { calls.divisorsANGLE++; },
        drawElementsInstancedANGLE: function (mode, count, type, offset, primcount) {
          calls.drawsInstanced.push({ mode: mode, count: count, type: type, offset: offset, primcount: primcount, via: 'ANGLE', enabled: enabledSnapshot() });
        },
        drawArraysInstancedANGLE: function (mode, first, count, primcount) {
          calls.drawsArraysInstanced.push({ mode: mode, first: first, count: count, primcount: primcount, via: 'ANGLE', enabled: enabledSnapshot() });
        }
      };
    }
    if (name === 'OES_vertex_array_object') {
      return {
        createVertexArrayOES: function () { const v = { __id: ++uid, oes: true }; alive.vaos.add(v); return v; },
        bindVertexArrayOES: function (v) { },
        deleteVertexArrayOES: function (v) { if (v) { alive.vaos.delete(v); calls.deletes.vao++; } }
      };
    }
    if (name === 'OES_element_index_uint') return {};
    return null;
  };
  gl.getParameter = function (pname) {
    if (pname === UNMASKED_RENDERER_WEBGL || pname === C.RENDERER) return rendererString;
    if (pname === C.MAX_TEXTURE_SIZE) return cfg.maxTextureSize || 4096;
    if (pname === C.VERSION) return version === 'webgl2' ? 'WebGL 2.0' : 'WebGL 1.0';
    if (pname === C.SHADING_LANGUAGE_VERSION) return version === 'webgl2' ? 'WebGL GLSL ES 3.00' : 'WebGL GLSL ES 1.00';
    return 0;
  };
  gl.isContextLost = function () { return !!cfg.contextLost; };

  gl.createShader = function (type) { const s = { __id: ++uid, type: type, ok: true }; alive.shaders.add(s); return s; };
  gl.shaderSource = function (s, src) { calls.shaderSrcs.push({ type: s.type, src: src }); };
  gl.compileShader = function (s) {
    calls.compiled++; compileCount++;
    let bad = false;
    if (cfg.failCompile === true) bad = true;
    else if (typeof cfg.failCompileAt === 'number' && compileCount >= cfg.failCompileAt) bad = true;
    s.ok = !bad;
  };
  gl.getShaderParameter = function (s, pname) { return pname === C.COMPILE_STATUS ? !!s.ok : true; };
  gl.getShaderInfoLog = function (s) { return s && s.ok ? '' : 'fake shader compile error'; };
  gl.deleteShader = function (s) { if (s) { alive.shaders.delete(s); calls.deletes.shader++; } };

  gl.createProgram = function () { calls.programsCreated++; const pr = { __id: ++uid, shaders: [], ok: true }; alive.programs.add(pr); return pr; };
  gl.attachShader = function (pr, s) { pr.shaders.push(s); };
  gl.bindAttribLocation = function (pr, index, name) { calls.bindAttribs.push({ index: index, name: name }); };
  gl.linkProgram = function (pr) {
    calls.linked++; linkCount++;
    let bad = !!cfg.failLink;
    if (typeof cfg.failLinkAt === 'number' && linkCount >= cfg.failLinkAt) bad = true;
    pr.ok = !bad;
  };
  gl.getProgramParameter = function (pr, pname) {
    if (pname === C.LINK_STATUS) return !!pr.ok;
    return 0;   // ACTIVE_UNIFORMS / ACTIVE_ATTRIBUTES = 0（测试不依赖真实 uniform 表）
  };
  gl.getProgramInfoLog = function (pr) { return pr && pr.ok ? '' : 'fake program link error'; };
  gl.getActiveUniform = function () { return null; };
  gl.getActiveAttrib = function () { return null; };
  gl.getUniformLocation = function () { return null; };
  gl.getAttribLocation = function () { return 0; };
  gl.useProgram = function (pr) { calls.useProgram++; };
  gl.deleteProgram = function (pr) { if (pr) { alive.programs.delete(pr); calls.deletes.program++; } };

  gl.createBuffer = function () { const b = { __id: ++uid }; alive.buffers.add(b); return b; };
  gl.bindBuffer = function (target, b) { };
  gl.bufferData = function (target, data, usage) {
    calls.bufferData++;
    calls.bufferDataType.push(data && data.constructor ? data.constructor.name : typeof data);
  };
  gl.bufferSubData = function (target, offset, data) { calls.bufferSubData++; };
  gl.deleteBuffer = function (b) { if (b) { alive.buffers.delete(b); calls.deletes.buffer++; } };

  gl.enableVertexAttribArray = function (loc) { calls.enabled.add(loc); };
  gl.disableVertexAttribArray = function (loc) { calls.enabled.delete(loc); };
  gl.vertexAttribPointer = function () { calls.attribPointers++; };
  gl.vertexAttrib1f = function () { calls.attrib1f++; };
  gl.vertexAttrib2f = function () { calls.attrib2f++; };
  gl.vertexAttrib3f = function () { calls.attrib3f++; };
  gl.vertexAttrib4f = function () { calls.attrib4f++; };

  gl.createTexture = function () { const t = { __id: ++uid }; alive.textures.add(t); return t; };
  gl.bindTexture = function (target, t) { calls.bindTextures.push({ target: target, tex: !!t }); };
  gl.texParameteri = function (t, pname, v) { calls.texParams.push([t, pname, v]); };
  gl.activeTexture = function () { };
  gl.generateMipmap = function () { };
  gl.pixelStorei = function () { };
  gl.deleteTexture = function (t) { if (t) { alive.textures.delete(t); calls.deletes.texture++; } };

  gl.drawElements = function (mode, count, type, offset) {
    calls.draws.push({ mode: mode, count: count, type: type, offset: offset, enabled: enabledSnapshot() });
  };
  gl.drawArrays = function (mode, first, count) {
    calls.drawsArrays.push({ mode: mode, first: first, count: count, enabled: enabledSnapshot() });
  };

  if (version === 'webgl2') {
    gl.createVertexArray = function () { const v = { __id: ++uid }; alive.vaos.add(v); return v; };
    gl.bindVertexArray = function (v) { };
    gl.deleteVertexArray = function (v) { if (v) { alive.vaos.delete(v); calls.deletes.vao++; } };
    gl.vertexAttribDivisor = function (loc, d) { calls.divisors++; };
    gl.drawElementsInstanced = function (mode, count, type, offset, primcount) {
      calls.drawsInstanced.push({ mode: mode, count: count, type: type, offset: offset, primcount: primcount, via: 'native', enabled: enabledSnapshot() });
    };
    gl.drawArraysInstanced = function (mode, first, count, primcount) {
      calls.drawsArraysInstanced.push({ mode: mode, first: first, count: count, primcount: primcount, via: 'native', enabled: enabledSnapshot() });
    };
  }
  /* 注意：WebGL1 的假上下文故意不提供 createVertexArray / vertexAttribDivisor /
     drawElementsInstanced / drawArraysInstanced —— 若渲染器在 WebGL1 误调原生 API 会直接抛错。 */

  gl.viewport = function (x, y, w, h) { calls.viewports.push([x, y, w, h]); };
  gl.enable = function (cap) { calls.enabledCaps.add(cap); };
  gl.disable = function (cap) { calls.enabledCaps.delete(cap); };
  gl.depthFunc = function () { };
  gl.cullFace = function () { };
  gl.depthMask = function () { };
  gl.clear = function () { calls.clearCalls++; };
  gl.blendFunc = function () { };
  gl.uniformMatrix4fv = function () { calls.uniformCalls++; };
  gl.uniform3fv = function () { calls.uniformCalls++; };
  gl.uniform2f = function () { calls.uniformCalls++; };
  gl.uniform1f = function () { calls.uniformCalls++; };
  gl.uniform1i = function () { calls.uniformCalls++; };
  gl.getError = function () { return C.NO_ERROR; };

  return { gl: gl, calls: calls, alive: alive, rendererString: rendererString };
}

const SMALL_MAP = { boxes: [{ p: [0, 1, 0], s: [2, 2, 2], layer: 'sand_wall', uvScale: 2 }] };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function createRendererEnv(opts) {
  opts = opts || {};
  const version = opts.version || null;
  const fake = makeFakeGL(version === 'webgl2' ? 'webgl2' : 'webgl1', opts.gl || {});
  const requests = [];
  const allowed = opts.contextTypes ||
    (version === 'webgl2' ? ['webgl2'] : (version === 'webgl1' ? ['webgl'] : []));
  const canvas = {
    clientWidth: 800, clientHeight: 600, width: 300, height: 150,
    getContext: function (type, attrs) {
      requests.push(type);
      return allowed.indexOf(type) >= 0 ? fake.gl : null;
    }
  };
  const texState = { buildCalls: 0, buildAtlasCalls: 0, lastBuildGl: false, lastAtlasGl: false };
  let TEX;
  if (opts.TEX !== 'none') {
    TEX = {
      layerIndex: { sand_wall: 0, spark: 1, other: 2 },
      layerNames: ['sand_wall', 'spark', 'other'],
      SIZE: 256
    };
    if (opts.build !== false) {
      TEX.build = function (g) {
        texState.buildCalls++; texState.lastBuildGl = (g === fake.gl);
        const tex = g.createTexture();
        return { tex: tex, names: TEX.layerNames, layers: TEX.layerNames.length };
      };
    }
    if (opts.buildAtlas !== false) {
      TEX.buildAtlas = function (g) {
        texState.buildAtlasCalls++; texState.lastAtlasGl = (g === fake.gl);
        const tex = g.createTexture();
        return {
          tex: tex, cols: 8, rows: Math.ceil(TEX.layerNames.length / 8),
          layers: TEX.layerNames.length, names: TEX.layerNames, size: 256
        };
      };
    }
  }
  const logs = [];
  const sandbox = {
    console: {
      log: function () { },
      warn: function () { },
      error: function () { logs.push(Array.prototype.slice.call(arguments).join(' ')); }
    },
    devicePixelRatio: 1
  };
  sandbox.window = sandbox;
  if (TEX) sandbox.TEX = TEX;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(read('js/util/math.js'), ctx, { filename: 'math.js' });
  vm.runInContext(read('js/engine/glutil.js'), ctx, { filename: 'glutil.js' });
  vm.runInContext(read('js/engine/renderer.js'), ctx, { filename: 'renderer.js' });
  return { R: sandbox.Renderer, sandbox: sandbox, canvas: canvas, fake: fake, requests: requests, texState: texState, logs: logs };
}

/* ---- 3.1 WebGL2 首选路径（真实 GPU） ---- */
(function testWebGL2() {
  const env = createRendererEnv({
    version: 'webgl2',
    gl: { rendererString: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)' }
  });
  const R = env.R, gl = env.fake.gl, calls = env.fake.calls, alive = env.fake.alive;
  const ok = R.init(env.canvas);
  check('WebGL2: init 返回 true', ok === true);
  check('WebGL2: glVersion=webgl2, failReason 为空', R.glVersion === 'webgl2' && R.failReason === '');
  check('WebGL2: caps（webgl2/instanced/vao/uint32/texArray）', R.caps.webgl2 && R.caps.instanced && R.caps.vao &&
    R.caps.uint32Index && R.caps.texArray && !R.caps.atlas && !R.caps.webgl1);
  check('WebGL2: 只请求 webgl2 上下文', env.requests.join(',') === 'webgl2', env.requests.join(','));
  check('WebGL2: TEX.build 被调用，buildAtlas 不被调用', env.texState.buildCalls === 1 &&
    env.texState.buildAtlasCalls === 0 && env.texState.lastBuildGl);
  check('WebGL2: 8 个着色器源码，#version 300 es + sampler2DArray', calls.shaderSrcs.length === 8 &&
    calls.shaderSrcs.every(function (s) { return s.src.indexOf('#version 300 es') >= 0; }) &&
    calls.shaderSrcs.some(function (s) { return s.src.indexOf('sampler2DArray') >= 0; }));
  check('WebGL2: 不使用 bindAttribLocation', calls.bindAttribs.length === 0);
  check('WebGL2: 真实 GPU 不标记软件渲染', R.isSoftware === false && /GeForce/.test(R.gpuRenderer));
  check('推荐画质：真实 GPU + WebGL2 → high', R.recommendedQuality() === 'high');

  R.buildLevel(SMALL_MAP);
  check('WebGL2: buildLevel 用 Uint32Array 索引', R.staticIndexCount > 0 && R.idxType === gl.UNSIGNED_INT &&
    calls.bufferDataType.indexOf('Uint32Array') >= 0);
  R.beginFrame();
  R.addInstance(IDENTITY, 'sand_wall', [1, 1, 1, 1]);
  R.addSprite([0, 1, 0], 0.4, 'spark', [1, 1, 1, 1], 0, false);
  R.setCamera({ pos: [0, 2, 5], yaw: 0, pitch: 0, fov: 75 });
  R.render();
  check('WebGL2: 实例化走原生 drawElementsInstanced', calls.drawsInstanced.length === 1 &&
    calls.drawsInstanced[0].via === 'native' && calls.drawsInstanced[0].primcount === 1);
  check('WebGL2: 精灵走原生 drawArraysInstanced', calls.drawsArraysInstanced.length === 1 &&
    calls.drawsArraysInstanced[0].via === 'native' && calls.drawsArraysInstanced[0].count === 6);
  check('WebGL2: 静态关卡 drawElements(Uint32) 被调用', calls.draws.length === 1 && calls.draws[0].type === gl.UNSIGNED_INT &&
    calls.draws[0].count === R.staticIndexCount);
  check('WebGL2: 有 drawCalls 统计', R.stats.drawCalls >= 3 && R.stats.instances === 1, R.stats.drawCalls);
  check('WebGL2: 天空/精灵使用 TEXTURE_2D_ARRAY 绑定', calls.bindTextures.some(function (b) {
    return b.target === gl.TEXTURE_2D_ARRAY && b.tex === true;
  }));

  const first = { p: alive.programs.size, b: alive.buffers.size, t: alive.textures.size, v: alive.vaos.size };
  check('WebGL2: 资源计数（program 4 / texture 1 / vao 4）', first.p === 4 && first.t === 1 && first.v === 4, JSON.stringify(first));
  const det = Object.assign({}, calls.deletes);
  check('WebGL2: 重复 init 返回 true', R.init(env.canvas) === true && R.glVersion === 'webgl2');
  check('WebGL2: 重复 init 释放旧资源', calls.deletes.program >= det.program + 4 &&
    calls.deletes.buffer >= det.buffer + first.b && calls.deletes.texture >= det.texture + 1 &&
    calls.deletes.vao >= det.vao + first.v);
  check('WebGL2: 重复 init 后资源数量不增长', alive.programs.size === first.p && alive.buffers.size === first.b &&
    alive.textures.size === first.t && alive.vaos.size === first.v,
    JSON.stringify({ p: alive.programs.size, b: alive.buffers.size, t: alive.textures.size, v: alive.vaos.size }));

  R.setQuality('high');
  check('setQuality(high) 生效', R.quality === 'high' && R.baseScale === 1);
  R.setQuality('不存在的画质');
  check('setQuality 非法值回退 medium', R.quality === 'medium');
  R.dispose();
  check('dispose 后 GL 资源全部释放', alive.programs.size === 0 && alive.buffers.size === 0 &&
    alive.textures.size === 0 && alive.vaos.size === 0 && alive.shaders.size === 0);
  check('dispose 后状态归零、recommendedQuality 不崩', R.gl === null && R.glVersion === null &&
    R.caps.webgl2 === false && R.isSoftware === false && R.recommendedQuality() === 'medium');
})();

/* ---- 3.2 软件渲染识别与推荐画质 ---- */
(function testSoftwareDetection() {
  function envWith(version, rendererString, extraGl) {
    const g = Object.assign({ rendererString: rendererString }, extraGl || {});
    const env = createRendererEnv({ version: version, gl: g });
    const ok = env.R.init(env.canvas);
    return { env: env, ok: ok, R: env.R };
  }
  let t = envWith('webgl2', 'llvmpipe (LLVM 15.0.7, 256 bits)');
  check('llvmpipe → isSoftware + low', t.ok && t.R.isSoftware === true && t.R.recommendedQuality() === 'low');
  t = envWith('webgl2', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)');
  check('SwiftShader → isSoftware + low', t.ok && t.R.isSoftware === true && t.R.recommendedQuality() === 'low');
  t = envWith('webgl2', 'ANGLE (VMware, VMware SVGA 3D (Microsoft Corporation), D3D11)');
  check('VMware 虚拟 GPU → isSoftware + low', t.ok && t.R.isSoftware === true && t.R.recommendedQuality() === 'low');
  t = envWith('webgl2', 'Mesa X11');
  check('纯 Mesa（无硬件厂商特征）→ isSoftware + low', t.ok && t.R.isSoftware === true && t.R.recommendedQuality() === 'low');
  t = envWith('webgl2', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6 (Core Profile) Mesa 21.2.6)');
  check('Mesa Intel 真 GPU 不误判为软件渲染 → high', t.ok && t.R.isSoftware === false && t.R.recommendedQuality() === 'high');
  t = envWith('webgl2', 'ANGLE (AMD, AMD Radeon RX 580 Series, OpenGL 4.6.0)');
  check('AMD 真 GPU + WebGL2 → high', t.ok && t.R.isSoftware === false && t.R.recommendedQuality() === 'high');
  t = envWith('webgl1', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660, OpenGL 4.6.0)');
  check('真实 GPU + WebGL1 → medium', t.ok && t.R.glVersion === 'webgl1' && t.R.isSoftware === false && t.R.recommendedQuality() === 'medium');
  t = envWith('webgl1', 'llvmpipe (LLVM 15.0.7, 256 bits)');
  check('WebGL1 + llvmpipe → low', t.ok && t.R.isSoftware === true && t.R.recommendedQuality() === 'low');
  t = envWith('webgl2', 'llvmpipe (LLVM 15.0.7, 256 bits)', { noDebugExtension: true });
  check('无 WEBGL_debug_renderer_info 时回退 gl.RENDERER 识别软件渲染', t.ok && t.R.isSoftware === true &&
    t.R.gpuRenderer.indexOf('llvmpipe') >= 0);
})();

/* ---- 3.3 WebGL1 回退（有 ANGLE_instanced_arrays / OES VAO / uint 扩展） ---- */
(function testWebGL1Full() {
  const env = createRendererEnv({
    version: 'webgl1',
    gl: { rendererString: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660, OpenGL 4.6.0)' }
  });
  const R = env.R, gl = env.fake.gl, calls = env.fake.calls, alive = env.fake.alive;
  const ok = R.init(env.canvas);
  check('WebGL1: 先试 webgl2 再回退 webgl', ok === true && env.requests.join(',') === 'webgl2,webgl', env.requests.join(','));
  check('WebGL1: glVersion=webgl1、failReason 为空', R.glVersion === 'webgl1' && R.failReason === '');
  check('WebGL1: caps（webgl1/instanced/vao/uint32/atlas）', R.caps.webgl1 && R.caps.instanced && R.caps.vao &&
    R.caps.uint32Index && R.caps.atlas && !R.caps.webgl2 && !R.caps.texArray);
  check('WebGL1: 请求三类 WebGL1 扩展 + 调试信息', ['ANGLE_instanced_arrays', 'OES_vertex_array_object',
    'OES_element_index_uint', 'WEBGL_debug_renderer_info'].every(function (n) { return calls.extensions.indexOf(n) >= 0; }));
  check('WebGL1: 用 TEX.buildAtlas，不调用 TEX.build', env.texState.buildAtlasCalls === 1 && env.texState.buildCalls === 0 &&
    env.texState.lastAtlasGl);
  check('WebGL1: 图集结构 {cols:8, rows, layers, size}', R.atlas && R.atlas.cols === 8 && R.atlas.rows === 1 &&
    R.atlas.layers === 3 && R.atlas.size === 256);
  check('WebGL1: 层名映射建立', R.layer.sand_wall === 0 && R.layer.spark === 1 && R.layer.other === 2);
  check('WebGL1: 8 个着色器源码均为 GLSL ES 1.00（无 #version 300 es / layout）', calls.shaderSrcs.length === 8 &&
    calls.shaderSrcs.every(function (s) {
      return s.src.indexOf('#version 300 es') < 0 && s.src.indexOf('layout(location') < 0 &&
        s.src.indexOf('precision ') >= 0 && s.src.indexOf(' #version') < 0;
    }));
  const vsSrc = calls.shaderSrcs.filter(function (s) { return s.type === gl.VERTEX_SHADER; });
  const fsSrc = calls.shaderSrcs.filter(function (s) { return s.type === gl.FRAGMENT_SHADER; });
  check('WebGL1: 顶点着色器用 attribute/varying', vsSrc.length === 4 && vsSrc.every(function (s) {
    return /\battribute\s+/.test(s.src) && /varying\s+mediump/.test(s.src) && !/\bgl_FragColor\b/.test(s.src);
  }));
  check('WebGL1: 片元着色器用 varying/gl_FragColor + highp/mediump 兜底', fsSrc.length === 4 && fsSrc.every(function (s) {
    return /\bvarying\s+mediump/.test(s.src) && /\bgl_FragColor\b/.test(s.src) &&
      /GL_FRAGMENT_PRECISION_HIGH/.test(s.src) && s.src.indexOf('sampler2DArray') < 0 && s.src.indexOf('texture(') < 0;
  }));
  check('WebGL1: 3 个需要采样图集的片元着色器使用 texture2D', fsSrc.filter(function (s) {
    return s.src.indexOf('texture2D(') >= 0;
  }).length === 3);
  check('WebGL1: 图集片元着色器含 uAtlasGrid/uAtlasInset/fract 内缩', fsSrc.filter(function (s) {
    return s.src.indexOf('uAtlasGrid') >= 0 && s.src.indexOf('uAtlasInset') >= 0 && s.src.indexOf('fract(') >= 0 &&
      s.src.indexOf('mod(layer') >= 0 && s.src.indexOf('floor(layer') >= 0;
  }).length === 3);
  check('WebGL1: 4 个 program 都 bindAttribLocation（共 22 个属性）', calls.bindAttribs.length === 22,
    calls.bindAttribs.length);
  check('WebGL1: 属性位置已固定（aPos=0/iM0=3/iTint=8 等）', calls.bindAttribs.some(function (b) {
    return b.name === 'aPos' && b.index === 0;
  }) && calls.bindAttribs.some(function (b) {
    return b.name === 'iM0' && b.index === 3;
  }) && calls.bindAttribs.some(function (b) {
    return b.name === 'iTint' && b.index === 8;
  }) && calls.bindAttribs.some(function (b) {
    return b.name === 'aNdc' && b.index === 0;
  }));
  check('WebGL1: 真实 GPU → 推荐 medium', R.isSoftware === false && R.recommendedQuality() === 'medium');
  check('WebGL1: 图集纹理按 TEXTURE_2D 设置采样参数（非数组纹理）', calls.texParams.length >= 4 &&
    calls.bindTextures.some(function (b) { return b.target === gl.TEXTURE_2D && b.tex === true; }) &&
    !calls.bindTextures.some(function (b) { return b.target === gl.TEXTURE_2D_ARRAY; }));

  R.buildLevel(SMALL_MAP);
  check('WebGL1: buildLevel 用 Uint32Array 索引（有 OES_element_index_uint）', R.staticIndexCount > 0 &&
    R.idxType === gl.UNSIGNED_INT && calls.bufferDataType.indexOf('Uint32Array') >= 0);
  R.beginFrame();
  R.addInstance(IDENTITY, 'sand_wall', [1, 1, 1, 1]);
  R.addSprite([0, 1, 0], 0.4, 'spark', [1, 1, 1, 1], 0, false);
  R.setCamera({ pos: [0, 2, 5], yaw: 0, pitch: 0, fov: 75 });
  R.render();
  check('WebGL1: 实例化走 ANGLE drawElementsInstancedANGLE', calls.drawsInstanced.length === 1 &&
    calls.drawsInstanced[0].via === 'ANGLE' && calls.drawsInstanced[0].primcount === 1);
  check('WebGL1: 精灵走 ANGLE drawArraysInstancedANGLE(6 顶点)', calls.drawsArraysInstanced.length === 1 &&
    calls.drawsArraysInstanced[0].via === 'ANGLE' && calls.drawsArraysInstanced[0].count === 6);
  check('WebGL1: 设置实例属性 divisor（vertexAttribDivisorANGLE）', calls.divisorsANGLE > 0 && calls.divisors === 0);
  check('WebGL1: 静态关卡 drawElements 使用 32 位索引', calls.draws.length === 1 && calls.draws[0].type === gl.UNSIGNED_INT);
  check('WebGL1: 不调用原生实例化 API', calls.drawsInstanced.every(function (d) { return d.via === 'ANGLE'; }));
})();

/* ---- 3.4 WebGL1 无任何扩展：VAO 手动绑定 + 逐实例循环绘制 ---- */
(function testWebGL1NoExtensions() {
  const env = createRendererEnv({
    version: 'webgl1',
    gl: { noCapExtensions: true, rendererString: 'llvmpipe (LLVM 15.0.7, 256 bits)' }
  });
  const R = env.R, gl = env.fake.gl, calls = env.fake.calls, alive = env.fake.alive;
  const ok = R.init(env.canvas);
  check('WebGL1 无扩展: init 仍成功（软件渲染）', ok === true && R.glVersion === 'webgl1');
  check('WebGL1 无扩展: caps 正确退化', R.caps.instanced === false && R.caps.vao === false && R.caps.uint32Index === false &&
    R.caps.atlas === true && R.caps.webgl1 === true);
  check('WebGL1 无扩展: 软件渲染 → recommendedQuality=low', R.isSoftware === true && R.recommendedQuality() === 'low');
  check('WebGL1 无扩展: 无 VAO 对象、索引降为 UNSIGNED_SHORT', alive.vaos.size === 0 &&
    R.idxType === gl.UNSIGNED_SHORT && R.staticVAO === null);

  R.buildLevel(SMALL_MAP);
  check('WebGL1 无扩展: buildLevel 用 Uint16Array（无 32 位索引扩展）', R.staticIndexCount > 0 &&
    calls.bufferDataType.indexOf('Uint16Array') >= 0 && calls.bufferDataType.indexOf('Uint32Array') < 0);

  R.beginFrame();
  R.addInstance(IDENTITY, 'sand_wall', [1, 1, 1, 1]);
  R.addInstance(IDENTITY, 'other', [0.5, 0.5, 0.5, 1]);
  R.addSprite([1, 2, 3], 0.5, 'spark', [1, 1, 1, 1], 0, false);
  R.setCamera({ pos: [0, 2, 6], yaw: 0, pitch: 0, fov: 75 });
  let threw = null;
  try { R.render(); } catch (e) { threw = e; }
  check('WebGL1 无扩展: render 不抛异常', threw === null, threw && threw.message);
  check('WebGL1 无扩展: 逐实例循环 drawElements（2 实例 + 1 静态 = 3 次）', calls.draws.length === 3,
    calls.draws.length);
  check('WebGL1 无扩展: 全部 drawElements 用 UNSIGNED_SHORT', calls.draws.every(function (d) { return d.type === gl.UNSIGNED_SHORT; }));
  /* 静态 draw 走 setupStaticState（属性 3/4 已启用并绑定实例缓冲）；逐实例 draw 会禁用属性 3..8
     改用常量属性，因此用 enabled 快照区分静态与实例化绘制（两者索引数同为立方体面数 36）。 */
  const instDraws = calls.draws.filter(function (d) { return d.enabled.indexOf(3) < 0; });
  const staticDraws = calls.draws.filter(function (d) { return d.enabled.indexOf(3) >= 0; });
  check('WebGL1 无扩展: 静态关卡绘制 1 次（属性 3/4 启用）', staticDraws.length === 1 &&
    staticDraws[0].count === R.staticIndexCount);
  check('WebGL1 无扩展: 每个实例单独一次 drawElements（数量等于立方体索引数）', instDraws.length === 2 &&
    instDraws[0].count === instDraws[1].count && instDraws[0].count === 36, instDraws.length ? instDraws[0].count : 'n/a');
  check('WebGL1 无扩展: 逐实例用常量顶点属性传矩阵/层/颜色', calls.attrib4f >= 2 * 5 && calls.attrib3f >= 1 &&
    calls.attrib2f >= 1 && calls.attrib1f >= 1, 'a4f=' + calls.attrib4f + ' a1f=' + calls.attrib1f);
  check('WebGL1 无扩展: 逐实例 draw 时属性 3..8 必须禁用（常量属性才生效）', instDraws.every(function (d) {
    return [3, 4, 5, 6, 7, 8].every(function (a) { return d.enabled.indexOf(a) < 0; });
  }));
  const spriteDraws = calls.drawsArrays.filter(function (d) { return d.count === 6; });
  check('WebGL1 无扩展: 精灵逐实例 drawArrays（1 次 6 顶点）', spriteDraws.length === 1 && calls.drawsArrays.length === 2);
  check('WebGL1 无扩展: 精灵 draw 时属性 1..6 禁用', spriteDraws.length === 1 && [1, 2, 3, 4, 5, 6].every(function (a) {
    return spriteDraws[0].enabled.indexOf(a) < 0;
  }));
  check('WebGL1 无扩展: 无原生/ANGLE 实例化调用', calls.drawsInstanced.length === 0 &&
    calls.drawsArraysInstanced.length === 0 && calls.divisors === 0 && calls.divisorsANGLE === 0);
  check('WebGL1 无扩展: 手动属性绑定确实发生', calls.attribPointers > 0 && calls.enabled.has(0));
  R.dispose();
  check('WebGL1 无扩展: dispose 释放全部资源', alive.programs.size === 0 && alive.buffers.size === 0 &&
    alive.textures.size === 0);
})();

/* ---- 3.5 experimental-webgl 回退 ---- */
(function testExperimental() {
  const env = createRendererEnv({
    version: 'webgl1', contextTypes: ['experimental-webgl'],
    gl: { rendererString: 'ANGLE (Intel, Intel(R) UHD Graphics 630, OpenGL 4.6.0)' }
  });
  const ok = env.R.init(env.canvas);
  check('experimental-webgl: webgl/webgl2 都失败后仍能初始化', ok === true &&
    env.requests.join(',') === 'webgl2,webgl,experimental-webgl' && env.R.glVersion === 'webgl1',
    env.requests.join(','));
})();

/* ---- 3.6 失败路径与 failReason / 资源清理 ---- */
(function testFailures() {
  let env = createRendererEnv({ version: null, contextTypes: [] });
  let ok = env.R.init(env.canvas);
  check('无任何 WebGL 上下文: init false + 中文 failReason', ok === false && /WebGL/.test(env.R.failReason) &&
    /WebGL2/.test(env.R.failReason) && /WebGL1/.test(env.R.failReason), env.R.failReason);
  check('无任何 WebGL 上下文: 按 webgl2→webgl→experimental-webgl 依次尝试',
    env.requests.join(',') === 'webgl2,webgl,experimental-webgl', env.requests.join(','));
  check('无任何 WebGL 上下文: gl/glVersion 为 null', env.R.gl === null && env.R.glVersion === null);

  env = createRendererEnv({ version: 'webgl2' });
  ok = env.R.init(null);
  check('canvas 为 null: init false + failReason', ok === false && /找不到画布/.test(env.R.failReason), env.R.failReason);

  env = createRendererEnv({ version: 'webgl1', buildAtlas: false, gl: { rendererString: 'ANGLE (Intel, Real)' } });
  ok = env.R.init(env.canvas);
  check('WebGL1 无 TEX.buildAtlas: init false + failReason=纹理图集不可用', ok === false &&
    env.R.failReason === '纹理图集不可用', env.R.failReason);
  check('WebGL1 图集失败: 已创建的程序/着色器全部释放', env.fake.alive.programs.size === 0 &&
    env.fake.alive.shaders.size === 0 && env.R.gl === null && env.R.glVersion === null);

  const envNoTEX = createRendererEnv({ version: 'webgl2', TEX: 'none' });
  ok = envNoTEX.R.init(envNoTEX.canvas);
  check('WebGL2 无 TEX: init false + 中文 failReason', ok === false && /纹理构建器不可用/.test(envNoTEX.R.failReason),
    envNoTEX.R.failReason);
  check('WebGL2 无 TEX: 程序资源释放', envNoTEX.fake.alive.programs.size === 0);

  env = createRendererEnv({ version: 'webgl1', gl: { maxTextureSize: 256, rendererString: 'ANGLE (Intel, Real)' } });
  ok = env.R.init(env.canvas);
  check('WebGL1 图集超 MAX_TEXTURE_SIZE: init false + failReason', ok === false &&
    /纹理图集尺寸超出显卡上限/.test(env.R.failReason), env.R.failReason);
  check('WebGL1 图集超限: 纹理与程序被释放', env.fake.alive.textures.size === 0 && env.fake.alive.programs.size === 0);

  env = createRendererEnv({ version: 'webgl2', gl: { failCompile: true } });
  ok = env.R.init(env.canvas);
  check('着色器编译失败: init false + failReason 含 着色器/编译', ok === false &&
    /着色器/.test(env.R.failReason) && /编译/.test(env.R.failReason) && /fake shader compile error/.test(env.R.failReason),
    env.R.failReason);
  check('着色器编译失败: 无残留 program/shader', env.fake.alive.programs.size === 0 && env.fake.alive.shaders.size === 0 &&
    env.R.gl === null);

  env = createRendererEnv({ version: 'webgl1', gl: { failLinkAt: 2 } });
  ok = env.R.init(env.canvas);
  check('程序链接失败（第 2 个, inst）: init false + failReason 含 链接（inst）', ok === false &&
    /着色器/.test(env.R.failReason) && /链接/.test(env.R.failReason) && /inst/.test(env.R.failReason) &&
    /fake program link error/.test(env.R.failReason), env.R.failReason);
  check('程序链接失败: 已建成的第 1 个程序也释放、无缓冲泄漏', env.fake.alive.programs.size === 0 &&
    env.fake.alive.shaders.size === 0 && env.fake.alive.buffers.size === 0 && env.R.gl === null);

  env = createRendererEnv({ version: 'webgl2', gl: { contextLost: true } });
  ok = env.R.init(env.canvas);
  check('上下文丢失: init false + failReason 含 丢失', ok === false && /丢失/.test(env.R.failReason), env.R.failReason);
})();

/* ============================================================
   汇总
   ============================================================ */
console.log('\n' + '='.repeat(72));
console.log((fail ? '❌' : '✅') + ' platform-diag: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
