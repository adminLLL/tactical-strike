/* ============================================================
   mobilecheck.js — 手机视口下检查虚拟按键是否越界 / 互相遮挡
   用法: node test/mobilecheck.js [url] [宽] [高]
   默认 iPhone 12 横屏 844x390
   ============================================================ */
'use strict';
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const URL_ = process.argv[2] || 'http://127.0.0.1:8899/';
const VW = parseInt(process.argv[3] || '844', 10);
const VH = parseInt(process.argv[4] || '390', 10);
const CDPPORT = 9337;
const OUT = path.resolve(__dirname, '..', '..', 'shot_mobile_' + VW + 'x' + VH + '.png');

/* ---------------- 极简 WS 客户端 ---------------- */
function wsConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    const mod = u.protocol === 'wss:' ? https : http;
    const req = mod.request({
      port: u.port, host: u.hostname, path: u.pathname + u.search, headers: {
        'Connection': 'Upgrade', 'Upgrade': 'websocket',
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13'
      }
    });
    req.on('upgrade', (res, socket) => {
      const enc = crypto.randomBytes(4);
      let buf = Buffer.alloc(0);
      const handlers = [];
      socket.on('data', c => {
        buf = Buffer.concat([buf, c]);
        while (buf.length >= 2) {
          let len = buf[1] & 0x7f, off = 2;
          if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
          else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
          if (buf.length < off + len) break;
          const pl = buf.slice(off, off + len).toString('utf8');
          buf = buf.slice(off + len);
          try { const m = JSON.parse(pl); handlers.forEach(h => h(m)); } catch (e) { }
        }
      });
      socket.on('error', reject);
      resolve({
        socket,
        send(obj) {
          const p = Buffer.from(JSON.stringify(obj), 'utf8');
          let h;
          if (p.length < 126) { h = Buffer.alloc(2); h[1] = 0x80 | p.length; }
          else if (p.length < 65536) { h = Buffer.alloc(4); h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
          else { h = Buffer.alloc(10); h[1] = 0x80 | 127; h.writeBigUInt64BE(BigInt(p.length), 2); }
          h[0] = 0x81;
          const m = Buffer.from(p);
          for (let i = 0; i < m.length; i++) m[i] ^= enc[i & 3];
          socket.write(Buffer.concat([h, enc, m]));
        },
        on(fn) { handlers.push(fn); },
        close() { try { socket.destroy(); } catch (e) { } }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
];
function findBrowser() {
  for (const p of EDGE_CANDIDATES) if (fs.existsSync(p)) return p;
  return null;
}
function getJSON(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const exe = findBrowser();
  if (!exe) { console.log('未找到浏览器，跳过'); process.exit(0); }
  const profile = path.join(require('os').tmpdir(), 'ts_mobile_' + Date.now());
  spawn(exe, [
    '--headless=new', '--remote-debugging-port=' + CDPPORT,
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--window-size=' + VW + ',' + VH, '--hide-scrollbars',
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    'about:blank'
  ], { stdio: 'ignore' });

  const killBrowser = () => {
    try {
      const ps = [
        '$p = Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'"',
        "  | Where-Object { $_.CommandLine -like '*" + profile + "*' }",
        '  | Select-Object -ExpandProperty ProcessId;',
        'if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }'
      ].join(' ');
      require('child_process').spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps],
        { stdio: 'ignore', timeout: 20000 });
    } catch (e) { }
  };
  process.on('exit', killBrowser);
  process.on('uncaughtException', (e) => { console.error(e); killBrowser(); process.exit(1); });

  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(400);
    try {
      const list = await getJSON(`http://127.0.0.1:${CDPPORT}/json/list`);
      target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch (e) { }
  }
  if (!target) { console.log('无法连接浏览器'); killBrowser(); process.exit(1); }

  const ws = await wsConnect(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.on(m => {
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push((d.exception && (d.exception.description || d.exception.value)) || d.text);
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console.error: ' + (m.params.args || []).map(a => a.value !== undefined ? a.value : a.description).join(' '));
    }
  });
  const cmd = (method, params) => new Promise(res => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send({ id: mid, method, params: params || {} });
  });
  const evaluate = async (expr) => {
    const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { error: (r.result.exceptionDetails.exception || {}).description || 'error' };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await cmd('Runtime.enable');
  await cmd('Page.enable');
  await cmd('Emulation.setDeviceMetricsOverride', {
    width: VW, height: VH, deviceScaleFactor: 2, mobile: true,
    screenOrientation: { type: VW >= VH ? 'landscapePrimary' : 'portraitPrimary', angle: VW >= VH ? 90 : 0 }
  });
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cmd('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__TS_MUTE_AUDIO = true;'
  });

  await cmd('Page.navigate', { url: URL_ + (URL_.includes('?') ? '&' : '?') + 'touch=1' });
  await sleep(2600);

  // 进游戏
  await evaluate(`(function(){
    var b = Array.prototype.slice.call(document.querySelectorAll('button'))
      .filter(function(x){ return /单人练习/.test(x.textContent); })[0];
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(3000);

  const layout = await evaluate(`(function(){
    var out = { vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
                touchOn: document.getElementById('touch-ui') && document.getElementById('touch-ui').classList.contains('on'),
                items: [] };
    var root = document.getElementById('touch-ui');
    if (!root) return { error: 'no touch-ui' };
    var nodes = root.querySelectorAll('.tbtn, #stick, #stick-knob');
    for (var i = 0; i < nodes.length; i++) {
      var e = nodes[i];
      var r = e.getBoundingClientRect();
      var cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      out.items.push({
        id: e.id || (e.textContent || '').trim().slice(0, 4),
        l: Math.round(r.left), t: Math.round(r.top),
        r: Math.round(r.right), b: Math.round(r.bottom),
        w: Math.round(r.width), h: Math.round(r.height),
        off: r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5
      });
    }
    // 也被 HUD 影响：雷达 / 弹药 / 比分
    var hudIds = ['radar-wrap','bottom-left','score-strip','hud'];
    out.hud = [];
    hudIds.forEach(function(id){
      var e = document.getElementById(id);
      if (!e) return;
      var r = e.getBoundingClientRect();
      out.hud.push({ id: id, l: Math.round(r.left), t: Math.round(r.top),
        r: Math.round(r.right), b: Math.round(r.bottom),
        off: r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 });
    });
    return out;
  })()`);

  const shot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shot.result && shot.result.data) fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));

  // ---- 购买菜单在手机上是否装得下 ----
  // ⚠️ 虚拟按键绑的是 touchstart（不是 click），合成 MouseEvent 不会触发
  const buyBtn = await evaluate(`(function(){
    var b = document.querySelector('#touch-ui [data-tact="buy"]');
    if (!b) return 'no-btn';
    try {
      var r = b.getBoundingClientRect();
      var t = new Touch({ identifier: 1, target: b,
        clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
      b.dispatchEvent(new TouchEvent('touchstart',
        { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
      return 'touch';
    } catch (err) {
      if (window.App && App.touchAction) { App.touchAction('buy'); return 'fallback:' + err.message; }
      return 'fail:' + err.message;
    }
  })()`);
  await sleep(800);
  const buyBox = await evaluate(`(function(){
    var e = document.getElementById('buy-menu');
    if (!e) return null;
    var r = e.getBoundingClientRect();
    return { shown: !e.classList.contains('hidden'),
             l: Math.round(r.left), t: Math.round(r.top),
             r: Math.round(r.right), b: Math.round(r.bottom),
             w: Math.round(r.width), h: Math.round(r.height),
             off: r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 };
  })()`);
  const buyShot = await cmd('Page.captureScreenshot', { format: 'png' });
  const outBuy = OUT.replace('.png', '_buy.png');
  if (buyShot.result && buyShot.result.data) fs.writeFileSync(outBuy, Buffer.from(buyShot.result.data, 'base64'));

  const rotate = await evaluate(`(function(){
    var e = document.getElementById('touch-rotate');
    if (!e) return null;
    var cs = getComputedStyle(e);
    return { shown: cs.display !== 'none' && cs.visibility !== 'hidden', w: innerWidth, h: innerHeight };
  })()`);

  console.log('视口 ' + VW + 'x' + VH + ' (inner ' + (layout && layout.vw) + 'x' + (layout && layout.vh) + ')');
  console.log('触屏 UI 已启用: ' + (layout && layout.touchOn));
  const bad = [];

  // ---- 空白区两段式射击：第一下只转视角，松开后再点即开火 ----
  // 用合成 TouchEvent 走完整 touchstart/touchmove/touchend 链路，
  // 断言 App.mouseDown（readInput 会把它变成持续开火意图）。
  await evaluate(`(function(){
    if (globalThis.BUYMENU && BUYMENU.open && App.closeBuyMenu) App.closeBuyMenu();
    var m = App.match;
    if (m && m.local) { m.local.alive = true; m.local.health = 100; }
    if (App._cancelBlankFire) App._cancelBlankFire();
    App._blankArmed = false; App.mouseDown = false;
    return true;
  })()`);
  await sleep(350);
  const sendTouch = (type, id, x, y) => evaluate(`(function(){
    var el = document.getElementById('touch-look');
    var t = new Touch({ identifier: ${id}, target: el, clientX: ${x}, clientY: ${y} });
    var end = '${type}' === 'touchend';
    el.dispatchEvent(new TouchEvent('${type}', {
      touches: end ? [] : [t], targetTouches: end ? [] : [t],
      changedTouches: [t], bubbles: true, cancelable: true }));
    return App.mouseDown;
  })()`);
  const fireState = () => evaluate('App.mouseDown === true');

  // ① 第一下：只转视角，绝不开火
  await sendTouch('touchstart', 21, 430, 150);
  await sleep(220);
  const firstDown = await fireState();
  await sendTouch('touchend', 21, 430, 150);
  await sleep(70);
  // ② 松开后再点：应当击发
  await sendTouch('touchstart', 22, 430, 150);
  await sleep(220);
  const secondDown = await fireState();
  await sendTouch('touchend', 22, 430, 150);
  await sleep(70);
  // ③ 明显拖动：判定为只想转视角，本次不开火
  await sendTouch('touchstart', 23, 430, 150);
  await sendTouch('touchmove', 23, 500, 185);
  await sleep(220);
  const dragDown = await fireState();
  await sendTouch('touchend', 23, 500, 185);
  await evaluate('App.mouseDown = false; if (App._cancelBlankFire) App._cancelBlankFire();');

  const tapOK = firstDown === false && secondDown === true && dragDown === false;
  console.log('\n--- 空白区两段式射击 ---');
  console.log('  第一下（视角）不开火: ' + (firstDown === false ? '✓' : '✗ 走火'));
  console.log('  松开后再点击开火    : ' + (secondDown === true ? '✓' : '✗ 没开火'));
  console.log('  拖动转视角不开火    : ' + (dragDown === false ? '✓' : '✗ 走火'));
  if (!tapOK) bad.push('blank-tap-fire');
  if (layout && layout.items) {
    console.log('\n--- 虚拟按键 ---');
    layout.items.forEach(it => {
      console.log('  ' + (it.off ? '✗ 越界 ' : '✓      ') + (it.id + '            ').slice(0, 12) +
        ' x:' + it.l + '~' + it.r + '  y:' + it.t + '~' + it.b + '  ' + it.w + '×' + it.h);
      if (it.off) bad.push(it.id);
    });
  }
  // 互相遮挡：两个按键重叠面积超过较小者的 25% 就算问题（摇杆与旋钮除外）
  const overlaps = [];
  if (layout && layout.items) {
    const list = layout.items.filter(i => i.id !== 'stick-knob');
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b2 = list[j];
        const w = Math.min(a.r, b2.r) - Math.max(a.l, b2.l);
        const h = Math.min(a.b, b2.b) - Math.max(a.t, b2.t);
        if (w > 0 && h > 0) {
          const inter = w * h;
          const smaller = Math.min(a.w * a.h, b2.w * b2.h);
          if (inter > smaller * 0.25) overlaps.push(a.id + '×' + b2.id + '(' + Math.round(inter / smaller * 100) + '%)');
        }
      }
    }
  }
  if (overlaps.length) console.log('\n✗ 按键互相遮挡: ' + overlaps.join('  '));
  // HUD 与按键的遮挡（血量/弹药被按钮压住是最影响可读性的）
  const hudHit = [];
  if (layout && layout.hud && layout.items) {
    layout.hud.filter(h => h.id !== 'hud').forEach(h => {
      layout.items.forEach(it => {
        if (it.id === 'stick-knob') return;
        const w = Math.min(h.r, it.r) - Math.max(h.l, it.l);
        const hh = Math.min(h.b, it.b) - Math.max(h.t, it.t);
        if (w > 4 && hh > 4) hudHit.push(it.id + ' 压住 ' + h.id);
      });
    });
  }
  if (hudHit.length) console.log('\n✗ HUD 被按键遮挡: ' + hudHit.join('  '));
  if (layout && layout.hud) {
    console.log('\n--- HUD ---');
    layout.hud.forEach(h => {
      console.log('  ' + (h.off ? '✗ 越界 ' : '✓      ') + h.id + ' x:' + h.l + '~' + h.r + ' y:' + h.t + '~' + h.b);
    });
  }
  if (errors.length) console.log('\n控制台错误:\n  ' + errors.slice(0, 5).join('\n  '));
  if (buyBox) {
    console.log('\n--- 购买菜单 ---');
    console.log('  ' + (buyBox.off ? '✗ 越界 ' : '✓      ') + 'x:' + buyBox.l + '~' + buyBox.r +
      '  y:' + buyBox.t + '~' + buyBox.b + '  ' + buyBox.w + '×' + buyBox.h);
    if (buyBox.off) bad.push('buy-menu');
  } else console.log('\n购买菜单: 打不开（点「购买」无响应）');

  // ---- 手机横屏下的击杀卡：竖向窄版不能超出屏幕（尤其矮屏 320px 机型）----
  const kc = await evaluate(`(function(){
    var m = App.match, e = m && m.local;
    if (!m || !e) return JSON.stringify({ skip: true });
    var killer = m.entities.find(function(x){ return x !== e && x.alive; }) || e;
    killer.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: MODS.getLoadout('ak47') };
    killer.kills = 7; killer.deaths = 3; killer.score = 1240;
    HUD.showKillCard(killer, m);
    var c = document.querySelector('.kc-card');
    if (!c) return JSON.stringify({ skip: true });
    var r = c.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height),
      l: Math.round(r.left), rr: Math.round(r.right),
      t: Math.round(r.top), b: Math.round(r.bottom), vw: innerWidth, vh: innerHeight });
  })()`);
  {
    const k = typeof kc === 'string' ? JSON.parse(kc) : kc;
    if (!k.skip) {
      const fit = k.t >= 0 && k.b <= k.vh && k.l >= 0 && k.rr <= k.vw;
      console.log('\n--- 击杀卡（手机横屏）---');
      console.log('  ' + (fit ? '✓' : '✗') + ' ' + k.w + '×' + k.h +
        '  x:' + k.l + '~' + k.rr + '/' + k.vw + '  y:' + k.t + '~' + k.b + '/' + k.vh);
      if (!fit) bad.push('killcard-offscreen');
    }
    await evaluate('HUD.hideKillCard();');
  }

  // ---- 手机横屏观战：两角「观战 · 名字」标签要完整落在屏幕内 ----
  const specTags = await evaluate(`(function(){
    var m = App.match, e = m && m.local;
    if (!m || !e) return JSON.stringify({skip: true});
    var mates = App.spectateMates(m, e);
    if (!mates.length) return JSON.stringify({skip: true});
    var wasAlive = e.alive, wasHp = e.health;
    e.alive = false; e.health = 0;
    HUD.update(0.016, m, e, 60, mates[0]);
    var tags = ['stat-owner', 'ammo-owner'].map(function(id){
      var el = document.getElementById(id), r = el.getBoundingClientRect();
      return {id: id, l: Math.round(r.left), r: Math.round(r.right),
              t: Math.round(r.top), b: Math.round(r.bottom),
              text: el.textContent, hidden: el.classList.contains('hidden')};
    });
    e.alive = wasAlive; e.health = wasHp;
    HUD.update(0.016, m, e, 60, e);
    return JSON.stringify({vw: innerWidth, vh: innerHeight, tags: tags, name: mates[0].name});
  })()`);
  {
    const s = typeof specTags === 'string' ? JSON.parse(specTags) : specTags;
    if (!s) {
      // 浏览器首次启动慢时页内 evaluate 可能返回 undefined，
      // 这里给明确失败项而不是直接抛 TypeError 崩掉整个脚本
      console.log('\n--- 观战标签（手机横屏）---');
      console.log('  ✗ 页面数据未返回（浏览器可能还没就绪）');
      bad.push('spectate-owner-tags:no-data');
    } else if (!s.skip) {
      const fit = s.tags.every(t => !t.hidden && t.l >= 0 && t.r <= s.vw &&
        t.t >= 0 && t.b <= s.vh && t.text === '观战 · ' + s.name);
      console.log('\n--- 观战标签（手机横屏）---');
      s.tags.forEach(t => console.log('  ' + (fit ? '✓' : '✗') + ' ' + t.id +
        ' x:' + t.l + '~' + t.r + ' y:' + t.t + '~' + t.b + '  ' + t.text));
      if (!fit) bad.push('spectate-owner-tags');
    }
  }

  // ---- 手机横屏装备图标：C4 / 拆弹器小图标不能顶出屏幕 ----
  const eqFit = await evaluate(`(function(){
    var e = App.match && App.match.local;
    if (!e) return JSON.stringify({skip: true});
    var s = {b: e.hasBomb, d: e.hasDefuse};
    e.hasBomb = true; e.hasDefuse = true;
    HUD.updateStats(App.match, e, e);
    var box = document.getElementById('bottom-left').getBoundingClientRect();
    var chips = [].slice.call(document.querySelectorAll('#equip-val .eq-item'));
    var out = {vw: innerWidth, vh: innerHeight,
      box: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)],
      chips: chips.map(function(c){
        var r = c.getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
      }),
      bomb: !!document.querySelector('#equip-val .eq-bomb svg'),
      defuse: !!document.querySelector('#equip-val .eq-defuse svg')};
    e.hasBomb = s.b; e.hasDefuse = s.d;
    HUD.updateStats(App.match, e, e);
    return JSON.stringify(out);
  })()`);
  {
    const q = typeof eqFit === 'string' ? JSON.parse(eqFit) : eqFit;
    if (!q.skip) {
      const fit = q.bomb && q.defuse && q.chips.length >= 2 &&
        q.box[1] >= 0 && q.chips.every(c => c[0] >= 0 && c[2] <= q.vw && c[1] >= 0 && c[3] <= q.vh);
      console.log('\n--- 装备图标（手机横屏）---');
      console.log('  ' + (fit ? '✓' : '✗') + ' chips=' + q.chips.length +
        ' box=' + q.box.join(',') + ' / ' + q.vw + 'x' + q.vh);
      if (!fit) bad.push('equip-icons-offscreen');
    }
  }

  // ---- 手机横屏左上角 FPS：现在不再隐藏，必须完整在屏内且不压摇杆 ----
  const fpsFit = await evaluate(`(function(){
    var f = document.getElementById('fps-meter'), r = f.getBoundingClientRect();
    return JSON.stringify({vw:innerWidth, vh:innerHeight,
      display:getComputedStyle(f).display,
      box:[Math.round(r.left),Math.round(r.top),Math.round(r.right),Math.round(r.bottom)],
      text:f.textContent});
  })()`);
  {
    const q = typeof fpsFit === 'string' ? JSON.parse(fpsFit) : fpsFit;
    const fit = q.display !== 'none' && q.box[0] >= 0 && q.box[1] >= 0 &&
      q.box[2] <= q.vw && q.box[3] <= q.vh;
    console.log('\n--- 左上角 FPS（手机横屏）---');
    console.log('  ' + (fit ? '✓' : '✗') + ' ' + q.text + ' box=' + q.box.join(',') +
      ' / ' + q.vw + 'x' + q.vh);
    if (!fit) bad.push('fps-offscreen');
  }

  if (rotate && rotate.shown) console.log('\n竖屏提示层: 显示中（' + rotate.w + 'x' + rotate.h + '）');
  console.log('\n截图: ' + OUT);
  console.log('购买菜单截图: ' + outBuy);
  console.log(bad.length ? '\n越界元素 ' + bad.length + ' 个: ' + bad.join(', ') : '\n所有虚拟按键都在屏幕内 ✅');

  try { await cmd('Browser.close', {}); } catch (e) { }
  await sleep(900);
  try { ws.close(); } catch (e) { }
  killBrowser();
  process.exit(bad.length ? 1 : 0);
})();
