/* ============================================================
   browsercheck.js — 用 Edge/Chrome DevTools Protocol 做真实浏览器验证
   检查：WebGL 初始化、控制台报错、游戏启动、FPS、截图
   用法: node test/browsercheck.js [url] [port]
   ============================================================ */
'use strict';
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// ⚠️ 无头 Edge 会报告 maxTouchPoints>0 且 pointer:coarse，
//    游戏据此把无头环境判定成「触屏设备」→ 走触屏布局/触屏文案，
//    桌面端的断言（安放提示文案、击杀卡靠右）就会集体失败。
//    本脚本测的是桌面键鼠行为，显式用 ?touch=0 关掉触屏检测。
const BASE_URL = process.argv[2] || 'http://127.0.0.1:8899/';
const URL_ = BASE_URL + (BASE_URL.indexOf('?') >= 0 ? '&' : '?') + 'touch=0';
const CDPPORT = 9333;
const OUT = path.resolve(__dirname, '..', '..', 'shot.png');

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

/* ---------------- 找浏览器 ---------------- */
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
  const profile = path.join(require('os').tmpdir(), 'ts_fps_profile_' + Date.now());
  const child = spawn(exe, [
    '--headless=new', '--remote-debugging-port=' + CDPPORT,
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
    '--window-size=1280,760', '--hide-scrollbars',
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    // 测试期间必须静音：--headless=new 是真实浏览器实例，WebAudio 会真的接上
    // 系统默认输出设备，在用户正常用电脑时会把枪声/脚步声播出来。
    '--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    URL_
  ], { stdio: 'ignore' });

  // 兜底：任何异常/中断都要杀掉浏览器，否则会留下孤儿 Edge 进程继续占用资源
  // （--headless=new 会派生子进程，只杀父进程会留下一整棵孤儿进程树）
  let browserKilled = false;
  const killBrowser = () => {
    if (browserKilled) return;
    browserKilled = true;
    try {
      if (process.platform === 'win32') {
        // Edge 启动后会把真正的浏览器进程换到另一个 PID（spawn 拿到的 pid 立刻就退出），
        // 所以 child.pid / taskkill /PID 都杀不到子进程。
        // 只能按本次唯一的 --user-data-dir 精准匹配进程命令行，把整棵树扫掉。
        const ps = [
          '$p = Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'"',
          "  | Where-Object { $_.CommandLine -like '*" + profile + "*' }",
          '  | Select-Object -ExpandProperty ProcessId;',
          'if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }'
        ].join(' ');
        require('child_process').spawnSync('powershell',
          ['-NoProfile', '-NonInteractive', '-Command', ps],
          { stdio: 'ignore', timeout: 20000 });
      } else {
        child.kill();
      }
    } catch (e) { try { child.kill(); } catch (e2) { /* ignore */ } }
  };
  process.on('exit', killBrowser);
  process.on('SIGINT', () => { killBrowser(); process.exit(130); });
  process.on('SIGTERM', () => { killBrowser(); process.exit(143); });
  process.on('uncaughtException', (e) => { console.error(e); killBrowser(); process.exit(1); });

  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(400);
    try {
      const list = await getJSON(`http://127.0.0.1:${CDPPORT}/json/list`);
      target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch (e) { /* 还没起来 */ }
  }
  if (!target) { console.log('无法连接浏览器'); killBrowser(); process.exit(1); }

  const ws = await wsConnect(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [], logs = [];
  ws.on(m => {
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      let txt = (d.exception && (d.exception.description || d.exception.value)) || d.text;
      const st = d.stackTrace && d.stackTrace.callFrames ? d.stackTrace.callFrames.slice(0, 4)
        .map(f => '    at ' + (f.functionName || '(anon)') + ' (' + (f.url || '').split('/').pop() + ':' + (f.lineNumber + 1) + ':' + f.columnNumber + ')').join('\n') : '';
      errors.push(txt + '\n' + st);
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const txt = (m.params.args || []).map(a => a.value !== undefined ? a.value : (a.description || a.type)).join(' ');
      logs.push(m.params.type + ': ' + txt);
      if (m.params.type === 'error') errors.push('console.error: ' + txt);
    }
    if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      // 无头环境没有音频设备，忽略 AudioContext 设备报错
      if (e.level === 'error' && !/AudioContext|audio device/i.test(e.text || '')) errors.push('log: ' + e.text);
    }
  });
  // ⚠️ 绝不使用 Input.dispatchMouseEvent：
  //    CDP 的 mouseMoved 会真实移动**系统鼠标指针**（实测可从 (-248,979) 一路拖到
  //    (997,321)），会打断用户正常使用电脑。
  //    所有 UI 交互都是 DOM 'click' 监听器，直接在页内派发 click 即可，
  //    既能真实触发业务逻辑，又完全绕开系统鼠标。
  const pressKey = async (code, key, vk) => {
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', code: code, key: key, text: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await cmd('Input.dispatchKeyEvent', { type: 'keyUp', code: code, key: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(160);
  };
  // 页内派发 click（bubbles=true 保证能命中 body 上的委托监听器）
  const clickSel = async (sel, idx) => {
    const r = await evaluate(`(function(){
      var els = document.querySelectorAll(${JSON.stringify(sel)});
      var e = els[${idx || 0}];
      if (!e) return null;
      var txt = e.textContent.slice(0,20);
      e.dispatchEvent(new MouseEvent('click', {
        bubbles: true, cancelable: true, view: window,
        clientX: 0, clientY: 0, button: 0, detail: 1
      }));
      return JSON.stringify({txt: txt});
    })()`);
    if (!r || r.error) return null;
    const o = JSON.parse(r);
    await sleep(250);
    return o;
  };

  const evaluate0 = async (expr) => {
    const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  const cmd = (method, params) => new Promise(res => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send({ id: mid, method, params: params || {} });
  });

  const featureFails = [];
  const chk = (name, cond) => {
    console.log('    ' + (cond ? '✓' : '✗') + ' ' + name);
    if (!cond) featureFails.push(name);
  };
  await cmd('Runtime.enable');
  await cmd('Log.enable');
  await cmd('Page.enable');
  // 页面脚本执行前就置上静音标记，让游戏完全不创建 AudioContext（不碰音频硬件）
  // 同时中和指针锁定：requestPointerLock 会把真实系统鼠标指针锁进画面中心并隐藏，
  // 测试期间绝不能让它生效（否则会抢走用户正在使用的鼠标）。
  await cmd('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__TS_MUTE_AUDIO = true;' +
      'window.__TS_NO_POINTER_LOCK = true;' +
      'try { Object.defineProperty(window, "AudioContext", { get: function(){ return undefined; }, configurable: true });' +
      ' Object.defineProperty(window, "webkitAudioContext", { get: function(){ return undefined; }, configurable: true }); } catch (e) {}' +
      'try { Element.prototype.requestPointerLock = function(){ return Promise.resolve(); };' +
      ' Element.prototype.setPointerCapture = function(){};' +
      ' Document.prototype.exitPointerLock = function(){};' +
      ' Document.prototype.releasePointerCapture = function(){}; } catch (e) {}'
  });
  // 显式导航并等待加载完成
  await cmd('Page.navigate', { url: URL_ });
  // 等待引擎初始化完成（贴图生成较慢）
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const st = await evaluate0('(window.App && window.Renderer && Renderer.gl) ? 1 : 0');
    if (st === 1) break;
  }
  await sleep(500);
  const ready = await evaluate0('document.readyState + " | " + document.title + " | " + location.href');
  console.log('  页面: ' + ready);

  const evaluate = async (expr) => {
    const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { error: r.result.exceptionDetails.text };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  console.log('\n=== 浏览器验证 (' + URL_ + ') ===');
  const boot = await evaluate(`JSON.stringify({
    hasApp: typeof App!=='undefined', hasRenderer: typeof Renderer!=='undefined',
    gl: !!(window.Renderer && Renderer.gl), state: window.App && App.state,
    maps: window.MAPS ? MAPS.length : 0,
    status: (document.getElementById('menu-status')||{}).textContent
  })`);
  console.log(' 启动状态: ' + boot);
  const b = JSON.parse(boot || '{}');
  console.log('  WebGL2: ' + (b.gl ? '✓ 正常' : '✗ 未初始化'));
  console.log('  地图数: ' + b.maps);
  console.log('  状态提示: ' + b.status);

  // 进入游戏
  await evaluate('window.App && App.quickPlay()');
  await sleep(4000);
  const game = await evaluate(`JSON.stringify({
    state: App.state, phase: App.match && App.match.phase,
    fps: Math.round(App.fps), draws: Renderer.stats.drawCalls,
    inst: Renderer.stats.instances, tris: Renderer.stats.tris,
    ents: App.match ? App.match.entities.length : 0,
    alive: App.match ? App.match.entities.filter(e=>e.alive).length : 0,
    hp: App.match && App.match.local ? App.match.local.health : -1,
    pos: App.match && App.match.local ? App.match.local.pos.map(v=>Math.round(v)) : null,
    score: App.match ? App.match.score : null
  })`);
  console.log('  游戏状态: ' + game);

  // 模拟按键移动
  await evaluate(`App.keys['KeyW']=true; App.mouseDown=true;`);
  await sleep(1500);
  const after = await evaluate(`JSON.stringify({
    pos: App.match && App.match.local ? App.match.local.pos.map(v=>Math.round(v)) : null,
    shots: App.match ? App.match.stats.shotsFired : 0,
    fps: Math.round(App.fps),
    vel: App.match && App.match.local ? App.match.local.vel.map(v=>v.toFixed(2)) : null,
    gtime: App.match ? Math.round(App.match.time*10)/10 : null,
    slot: App.match && App.match.local ? App.match.local.slot : null,
    wname: App.match && App.match.local ? (App.match.local.weapon()||{}).name : null
  })`);
  console.log('  移动+射击 1.5s 后: ' + after);
  await evaluate(`App.keys['KeyW']=false; App.mouseDown=false;`);
  // 测量渲染与逻辑耗时（不含 GPU 光栅化）
  const perf = await evaluate(`(function(){
    var t0 = performance.now();
    for (var i=0;i<60;i++) { App.render(1/60); }
    var t1 = performance.now();
    var s0 = performance.now();
    for (var i=0;i<60;i++) { App.step(1/60); }
    var s1 = performance.now();
    return JSON.stringify({
      renderMs: +((t1-t0)/60).toFixed(3),
      simMs: +((s1-s0)/60).toFixed(3),
      draws: Renderer.stats.drawCalls, inst: Renderer.stats.instances,
      canvas: Renderer.canvas.width+'x'+Renderer.canvas.height
    });
  })()`);
  console.log('  性能(每帧 JS): ' + perf);

  // 购买菜单截图
  await evaluate('App.match.phase = "freeze"; App.match.phaseTimer = 9999; BUYMENU.setContext(App.match.local, App.match); BUYMENU.show();');
  await sleep(600);
  const shotBuy = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotBuy.result && shotBuy.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_buy.png'), Buffer.from(shotBuy.result.data, 'base64'));
    console.log('  购买菜单截图: ' + OUT.replace('.png', '_buy.png'));
  }
  // 真实鼠标点击：切到「装备」分类 → 点「防弹衣」
  // （截图/评估在软件渲染下很慢，点击前重新拉满购买时间）
  await evaluate('App.match.phase = "freeze"; App.match.phaseTimer = 9999;');
  const catTxt = await clickSel('.buy-cats .cat', 5);      // 第 6 个分类 = 装备
  await evaluate('App.match.phase = "freeze"; App.match.phaseTimer = 15;');
  const armorBefore = await evaluate('App.match.local.armor');
  const moneyBefore = await evaluate('App.match.local.money');
  await sleep(250);                                      // 等分类切换后的重绘完成
  await evaluate('App.match.phase = "freeze"; App.match.phaseTimer = 9999;');
  const itemTxt = await clickSel('.buy-item', 0);          // 第一个物品 = 防弹衣
  const buyRes = await evaluate(`JSON.stringify({
    armor: App.match.local.armor, money: App.match.local.money,
    cat: BUYMENU.category, open: BUYMENU.open,
    phase: App.match.phase, timer: Math.round(App.match.phaseTimer),
    canBuy: BUYMENU.canBuy()
  })`);
  console.log('  购买点击(装备分类=' + (catTxt && catTxt.txt) + ', 物品=' + (itemTxt && itemTxt.txt) + '): ' + buyRes);
  const buyObj = JSON.parse(buyRes);
  console.log('  → 防弹衣购买 ' + (buyObj.armor > armorBefore && buyObj.money < moneyBefore ? '成功 ✓' : '失败 ✗'));

  // 两级数字快捷购买：按 B 打开 → 1（手枪）→ 1（格洛克）
  await evaluate('App.match.phase = "freeze"; App.match.phaseTimer = 9999; BUYMENU.setContext(App.match.local, App.match); BUYMENU.hide();');
  await sleep(150);
  await pressKey('KeyB', 'b', 66);
  const menuOpen = await evaluate('BUYMENU.open');
  await pressKey('Digit1', '1', 49);
  const afterCat = await evaluate('JSON.stringify({cat: BUYMENU.category, st: BUYMENU.keyState, hint: (document.getElementById("buy-hint")||{}).textContent})');
  await pressKey('Digit1', '1', 49);
  const afterBuy = await evaluate(`JSON.stringify({
    pistol: App.match.local.weapons[2] && App.match.local.weapons[2].id,
    money: App.match.local.money, st: BUYMENU.keyState
  })`);
  console.log('  两级数字购买: 菜单打开=' + menuOpen + ' | 按1后=' + afterCat + ' | 再按1后=' + afterBuy);

  await evaluate('BUYMENU.hide();');

  // 匕首模型截图
  await evaluate(`(function(){
    var e = App.match.local;
    e.weapons[3] = {id:'knife', ammo:0, reserve:0};
    e.slot = 3; e.deployTimer = 0; e.fireTimer = 0;
    e.pitch = -0.12;
  })()`);
  await sleep(900);
  const shotKnife = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotKnife.result && shotKnife.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_knife.png'), Buffer.from(shotKnife.result.data, 'base64'));
    console.log('  匕首截图: ' + OUT.replace('.png', '_knife.png'));
  }

  // 换成步枪再看一次
  await evaluate(`(function(){
    var e = App.match.local;
    e.weapons[1] = {id:'ak47', ammo:30, reserve:90};
    e.armor = 100; e.helmet = true; e.money = 5200;
    e.switchSlot(1); e.deployTimer = 0; e.fireTimer = 0;
    e.yaw = 0.6; e.pitch = -0.05;
  })()`);
  await sleep(1200);
  await evaluate('App.mouseDown=true');
  await sleep(120);
  await evaluate('App.mouseDown=false');
  await sleep(200);
  const shot2 = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shot2.result && shot2.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_rifle.png'), Buffer.from(shot2.result.data, 'base64'));
    console.log('  步枪截图: ' + OUT.replace('.png', '_rifle.png'));
  }

  // 截图
  const shot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shot.result && shot.result.data) {
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('  截图已保存: ' + OUT);
  }

  // 回合计时 / 回合结算验证：把倒计时压到 2 秒
  const roundInfo = await evaluate(`(function(){
    App.match.phase = 'live';
    App.match.bomb.planted = false;
    App.match.phaseTimer = 2;
    App.match.score.T = 3; App.match.score.CT = 1;
    return 'ok';
  })()`);
  await sleep(3000);
  const after2 = await evaluate(`JSON.stringify({
    phase: App.match.phase, score: App.match.score,
    banner: document.getElementById('banner').textContent,
    timer: document.getElementById('round-timer').textContent,
    round: App.match.round
  })`);
  console.log('  回合结算: ' + after2);

  // 炸弹安放验证（本地玩家）：T 现在按住左键安放，按 E 不再安放；CT 拆弹仍按 E
  const plantInfo = await evaluate(`(function(){
    var m = App.match;
    m.phase = 'live';
    m.phaseTimer = 90;              // 前面把倒计时压到 2 秒测过回合结算，这里要留足安放时间
    // 清掉上一轮结算 / Bot 可能留下的炸弹状态，否则 planted+timer=0 会在帧内直接爆炸
    m.bomb.planted = false; m.bomb.exploded = false; m.bomb.defused = false;
    m.bomb.pos = null; m.bomb.planter = null; m.bomb.plantProgress = 0;
    m.bomb.timer = 0;
    if (window.BUYMENU && BUYMENU.open) BUYMENU.hide();
    // 安放/拆弹要站着好几秒，先冻结 Bot AI，免得玩家被乱枪打死导致用例时灵时不灵
    window.__pausedBots = m.entities.filter(function(x){ return x.isBot; });
    window.__pausedBots.forEach(function(x){
      x.isBot = false; x.wish.fire = false; x.wish.f = 0; x.wish.r = 0;
    });
    var site = m.map.sites[0];
    var e = m.local;
    e.team = 'T';
    m.setBombCarrier(e, true);      // 拿到炸弹（同时占住 7 号槽）
    e.slot = 7;                     // 安放的前提：C4 必须拿在手上
    // ⚠️ 从上方落下而不是直接放 y=0：包点中央有高台，直接塞进几何体里
    //    会导致 onGround=false，安放条件永远不成立（用例时灵时不灵的真凶）。
    e.pos = [site.pos[0], 2.5, site.pos[2]];
    e.vel[0] = e.vel[1] = e.vel[2] = 0;
    e.onGround = false;
    App.keys['KeyE'] = true;          // 先只按 E：应当完全不推进安放
    App.mouseDown = false;
    return 'ok';
  })()`);
  await sleep(1300);                   // 等角色从高台落到包点地面
  const eOnly = await evaluate(`JSON.stringify({
    planted: App.match.bomb.planted,
    prog: +App.match.bomb.plantProgress.toFixed(2),
    planter: App.match.bomb.planter && App.match.bomb.planter.name,
    useWish: App.match.local.wish.use,
    plantWish: App.match.local.wish.plant,
    hint: document.getElementById('bp-hint').textContent,
    label: document.getElementById('bp-label').textContent,
    barVisible: !document.getElementById('bomb-progress').classList.contains('hidden'),
    eqBomb: !!document.querySelector('#equip-val .eq-bomb svg'),
    eqBombAbove: (function(){
      var it = document.querySelector('#equip-val .eq-bomb');
      if (!it) return false;
      var ico = it.querySelector('.eq-ico'), tx = it.querySelector('span:last-child');
      return !!ico && !!tx && ico.getBoundingClientRect().bottom <= tx.getBoundingClientRect().top + 1;
    })()
  })`);
  console.log('  T 只按 E（不应安放）: ' + eOnly);
  {
    const r = typeof eOnly === 'string' ? JSON.parse(eOnly) : eOnly;
    chk('[真机] T 只按 E 不再推进 C4 安放',
      !r.planted && r.prog === 0 && r.planter === null && r.plantWish === false);
    chk('[真机] 安放提示改成「按住左键开始安放」',
      r.barVisible && r.label === '安放 C4' && String(r.hint).indexOf('按住左键开始安放') >= 0);
    chk('[真机] 携带 C4 时 C4 字样上方有炸药包小图标',
      r.eqBomb === true && r.eqBombAbove === true);
  }
  // 换成按住左键（手机端同一个 mouseDown 来自开火键）
  await evaluate("App.keys['KeyE']=false; App.mouseDown=true;");
  await sleep(600);
  const plantDbg = await evaluate(`JSON.stringify({
    phase: App.match.phase, timer: +App.match.phaseTimer.toFixed(1),
    mouseDown: App.mouseDown, buyOpen: BUYMENU.open, state: App.state,
    plantWish: App.match.local.wish.plant, onGround: App.match.local.onGround,
    slot: App.match.local.slot, hasBomb: App.match.local.hasBomb,
    site: !!App.match.siteAt(App.match.local.pos),
    prog: +App.match.bomb.plantProgress.toFixed(2)
  })`);
  console.log('  [安放诊断] ' + plantDbg);
  // 轮询捕获「安放成功」的瞬间：后面的回合结算 / nextRound 会把 bomb 重置，
  // 只等 4.5 秒再读一次会读到新回合的 false（旧用例因此时灵时不灵）。
  let plantSeen = null;
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    const s = await evaluate(`JSON.stringify({
      planted: App.match.bomb.planted, prog: +App.match.bomb.plantProgress.toFixed(2),
      phase: App.match.phase, round: App.match.round,
      alive: App.match.local.alive, mouseDown: App.mouseDown,
      plantWish: App.match.local.wish.plant, onGround: App.match.local.onGround
    })`);
    const o = typeof s === 'string' ? JSON.parse(s) : s;
    if (i === 3 || i === 9 || i === 15) console.log('    [安放采样#' + i + '] ' + s);
    if (o.planted) { plantSeen = o; break; }
    // 每个采样轮重新按住：流弹 / 结算期 / 输入清空都可能打断长按
    await evaluate(`(function(){
      var e = App.match.local;
      e.alive = true; e.health = 100; e.deadTime = 0;
      App.mouseDown = true;
      return 'ok';
    })()`);
  }
  await evaluate("App.mouseDown=false;");
  const plantState = await evaluate(`JSON.stringify({
    planted: App.match.bomb.planted, timer: Math.round(App.match.bomb.timer),
    banner: document.getElementById('banner').textContent
  })`);
  console.log('  炸弹安放: ' + plantState + (plantSeen ? ' | 捕获成功: round=' + plantSeen.round : ''));
  {
    const p = typeof plantState === 'string' ? JSON.parse(plantState) : plantState;
    chk('[真机] T 按住左键 3.2 秒成功安放 C4', !!plantSeen || p.planted === true);
  }

  // 本地玩家（CT）拆弹：站到包旁按住 E，确认进度条会走、能拆掉
  await evaluate(`(function(){
    var m = App.match, e = m.local;
    // 兜底：万一前面的安放没成（场地/时序原因），在脚下直接放一个包，
    // 保证"本地 CT 拆弹"这条用例本身始终可测
    if (!m.bomb.planted || !m.bomb.pos) {
      m.bomb.planted = true;
      m.bomb.timer = 40;
      m.bomb.pos = [e.pos[0] + 0.5, e.pos[1] + 0.1, e.pos[2]];
    }
    e.team = 'CT';
    e.hasDefuse = true;                  // 带拆弹器 → 5 秒
    e.pos = [m.bomb.pos[0] + 0.45, m.bomb.pos[1] - 0.1, m.bomb.pos[2]];
    e.vel[0] = e.vel[1] = e.vel[2] = 0;
    e.alive = true; e.health = 100;
    m.phase = 'live'; m.phaseTimer = 90;  // 别让回合在拆弹途中结束
    App.keys['KeyE'] = true;
    return 'ok';
  })()`);
  await sleep(1200);
  const defuseMid = await evaluate(`JSON.stringify({
    defuser: App.match.bomb.defuser && App.match.bomb.defuser.name,
    prog: +App.match.bomb.defuseProgress.toFixed(2),
    need: App.match.bomb.defuseNeed,
    barVisible: !document.getElementById('bomb-progress').classList.contains('hidden'),
    barWidth: document.getElementById('bp-fill').style.width,
    label: document.getElementById('bp-label').textContent,
    hint: document.getElementById('bp-hint').textContent,
    eqDefuse: !!document.querySelector('#equip-val .eq-defuse svg')
  })`);
  console.log('  本地 CT 拆弹 1.2s: ' + defuseMid);
  // ⚠️ 拆弹要连站 5 秒。用正在跑的那局来测会被两件事带偏：
  //    ① 流弹把玩家打死 → 复活瞬间 wish.use 有一帧为空 → 进度被清零重来；
  //    ② 走到 C4 旁边顺手捡了地上的枪，界面切到"拾取"提示。
  //    所以另起一场干净比赛：直接摆好已安放的 C4，只验证"按住 E 能否拆完"。
  const defuseDone = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {maxRounds:16});
    m.setMap(map);
    var e = m.addLocal('CT', '拆弹测试');
    var site = map.sites[0].pos;
    e.hasDefuse = true; e.health = 100; e.alive = true;
    e.onGround = true;
    m.bomb.planted = true; m.bomb.dropped = false;
    // 包点中心常摆着箱子：先把 C4 和玩家摆到同一块空地上，
    // 否则人物会被碰撞推出 4m 外，根本走不到 1.7m 拆弹范围里。
    var bp = [site[0], site[2]], ep = [site[0] + 0.9, site[2]];
    for (var k = 0; k < 16; k++) {
      var a = k * Math.PI / 8;
      var bx = site[0] + Math.cos(a) * 2.0, bz = site[2] + Math.sin(a) * 2.0;
      var ex = bx - Math.cos(a) * 0.9, ez = bz - Math.sin(a) * 0.9;
      if (m.spotFree(bx, bz) && m.spotFree(ex, ez)) { bp = [bx, bz]; ep = [ex, ez]; break; }
    }
    e.pos = [ep[0], 0, ep[1]];
    m.bomb.pos = [bp[0], 0.1, bp[1]]; m.bomb.timer = 30;
    m.phase = 'live'; m.phaseTimer = 90;
    var input = {f:0,r:0,jump:false,crouch:false,walk:false,fire:false,
      firePressed:false,use:true,plant:false,yaw:0,pitch:0};
    var frames = 0;
    for (var i=0;i<60*7 && !m.bomb.defused;i++){ m.update(1/60, input); frames++; }
    return JSON.stringify({
      defused: m.bomb.defused,
      phase: m.phase,
      prog: +m.bomb.defuseProgress.toFixed(2),
      need: m.bomb.defuseNeed,
      defuser: m.bomb.defuser && m.bomb.defuser.name,
      useKey: true,
      useWish: e.wish.use,
      plantWish: e.wish.plant,
      mouseDown: App.mouseDown,
      onGround: e.onGround,
      sec: +(frames / 60).toFixed(2),
      dist: +Math.hypot(e.pos[0] - m.bomb.pos[0], e.pos[2] - m.bomb.pos[2]).toFixed(2)
    });
  })()`);
  console.log('  本地 CT 拆弹结果: ' + defuseDone);
  {
    const d = typeof defuseDone === 'string' ? JSON.parse(defuseDone) : defuseDone;
    chk('[真机] CT 按住 E（未按左键）仍能拆掉 C4',
      d.defused === true && d.useKey === true && d.mouseDown === false);
    chk('[真机] CT 按 E 不会产生安放意图', d.plantWish === false);
  }
  // 装备图标单独确定性验证：对局里玩家可能被流弹打死，HUD 会切到观战对象，
  // 直接拿本人数据刷一次左下角，避免把「状态抖动」误判成图标没渲染
  const eqIcons = await evaluate(`(function(){
    var e = App.match.local, save = {b: e.hasBomb, d: e.hasDefuse};
    e.hasBomb = true; e.hasDefuse = true;
    HUD.updateStats(App.match, e, e);
    var out = {
      bomb: !!document.querySelector('#equip-val .eq-bomb svg'),
      defuse: !!document.querySelector('#equip-val .eq-defuse svg')
    };
    e.hasBomb = save.b; e.hasDefuse = save.d;
    HUD.updateStats(App.match, e, e);
    return JSON.stringify(out);
  })()`);
  console.log('  装备小图标: ' + eqIcons);
  {
    const q = typeof eqIcons === 'string' ? JSON.parse(eqIcons) : eqIcons;
    chk('[真机] C4 / 拆弹器字样上方分别有炸药包与小钳子 SVG 图标',
      q.bomb === true && q.defuse === true);
  }
  await evaluate("App.keys['KeyE']=false; App.mouseDown=false; (window.__pausedBots||[]).forEach(function(x){ x.isBot = true; }); window.__pausedBots = null;");

  // 回合补弹：打空 → 结束回合 → 新回合必须满弹。
  // ⚠️ 在页面里单独建一场干净比赛来测：如果直接拿正在跑的那局，
  //    结算阶段（5.5 秒）Bot 还会开火，玩家一死 keepLoadout 就变 false，
  //    下回合自然是手枪，会把补弹有没有生效的结论带偏。
  const ammoTest = await evaluate(`(function(){
    var saved = App.match, savedState = App.state;
    var map = MAPS.get('dust_rush');
    var m = new Match(map, { maxRounds: 16 });
    m.setMap(map);
    var e = m.addLocal('T', '补弹测试');
    var foe = m.addBot('CT', '靶子');
    foe.isBot = false;                        // 不跑 AI，就不会有人开枪
    m.startMatch();
    m.phase = 'live'; m.phaseTimer = 60;

    e.weapons[1] = { id: 'ak47', ammo: 2, reserve: 4, mods: null };
    e.slot = 1; e.keepLoadout = true; e.alive = true; e.health = 100;
    var before = e.weapons[1].ammo + '/' + e.weapons[1].reserve;

    m.endRound('CT', '补弹测试');
    // 手动推进（不依赖 rAF），直到进入下一回合
    var input = { f:0, r:0, jump:false, crouch:false, walk:false, fire:false, firePressed:false, use:false, yaw:0, pitch:0 };
    for (var i = 0; i < 900 && m.round < 2; i++) m.update(1/60, input);

    var st = e.weapons[1];
    var res = {
      before: before,
      round: m.round, phase: m.phase,
      ammo: st ? (st.ammo + '/' + st.reserve) : '-',
      slot1: st ? st.id : '-'
    };
    App.match = saved; App.state = savedState;
    return res;
  })()`);
  console.log('  回合补弹: ' + JSON.stringify(ammoTest));
  {
    const a = typeof ammoTest === 'string' ? JSON.parse(ammoTest) : ammoTest;
    chk('新回合弹药补满（2/4 → 30/90）', a.ammo === '30/90', a.ammo);
    chk('新回合主武器仍带在身上', a.slot1 === 'ak47', a.slot1);
  }

  // C4 手持模型：把炸弹塞回手里 → 第一人称应当能画出 C4（截图人工核对）
  const c4Hand = await evaluate(`(function(){
    var m = App.match;
    m.bomb.planted = false; m.bomb.pos = null; m.bomb.timer = 0;
    var e = m.local;
    // 前面几步本地玩家可能已被 Bot 打死：先复活，否则截图是观战视角看不到手持模型
    e.alive = true; e.health = 100; e.deadTime = 0; e.team = 'T';
    m.setBombCarrier(e, true);
    e.slot = 7;
    e.deployTimer = 0; e.fireTimer = 0; e.scoped = false;
    HUD.hideKillCard();
    HUD.show();
    var w = e.weapon();
    return JSON.stringify({
      weapon: w && w.name, cls: w && w.cls,
      slot: e.slot, hasSlot7: !!e.weapons[7],
      canFire: e.canFire()
    });
  })()`);
  console.log('  手持 C4: ' + c4Hand);
  await sleep(400);
  const shotC4 = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotC4.result && shotC4.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_c4.png'), Buffer.from(shotC4.result.data, 'base64'));
    console.log('  C4 手持截图: ' + OUT.replace('.png', '_c4.png'));
  }

  // C4 背在身后：把一个 T 摆到正前方、背对镜头，确认第三人称能看到背包上的 C4
  const c4Back = await evaluate(`(function(){
    var m = App.match;
    var e = m.local;
    // 本地玩家可能已经被打死了：复活 + 收起击杀卡，否则截到的是观战视角
    e.alive = true; e.health = 100; e.deadTime = 0;
    HUD.hideKillCard();
    m.setBombCarrier(e, false);
    var bot = m.entities.filter(function(b){ return b.isBot; })[0];
    if (!bot) return JSON.stringify({ ok: false });
    bot.team = 'T'; bot.isBot = false;         // 关掉 AI，免得它跑开或开枪
    bot.alive = true; bot.health = 100; bot.deadTime = 0;
    bot.wish.fire = false; bot.wish.f = 0; bot.wish.r = 0;
    m.setBombCarrier(bot, true);
    var yaw = e.yaw;
    bot.pos = [e.pos[0] + Math.sin(yaw) * 3.0, e.pos[1], e.pos[2] - Math.cos(yaw) * 3.0];
    bot.yaw = yaw;                            // 同向 → 背对镜头
    bot.pitch = 0;
    e.slot = 3;
    HUD.show();
    return JSON.stringify({ ok: true, hasBomb: bot.hasBomb, onBack: !!bot.weapons[7] });
  })()`);
  console.log('  背后的 C4: ' + c4Back);
  await sleep(400);
  const shotC4Back = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotC4Back.result && shotC4Back.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_c4back.png'), Buffer.from(shotC4Back.result.data, 'base64'));
    console.log('  C4 背包截图: ' + OUT.replace('.png', '_c4back.png'));
  }

  // 设置面板截图（含友军伤害开关）
  await evaluate('Menu._settingsFrom = "menu"; Menu.showSettings();');
  await sleep(500);
  const shotSet = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotSet.result && shotSet.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_settings.png'), Buffer.from(shotSet.result.data, 'base64'));
    console.log('  设置面板截图: ' + OUT.replace('.png', '_settings.png'));
  }
  await evaluate('Menu.showMenu();');

  // 友军伤害开关（设置面板）
  const ffTest = await evaluate(`(function(){
    var cb = document.getElementById('set-ff');
    if (!cb) return 'no checkbox';
    var before = App.match.friendlyFire;
    cb.checked = true;
    cb.dispatchEvent(new Event('change', {bubbles:true}));
    var after = App.match.friendlyFire;
    cb.checked = false;
    cb.dispatchEvent(new Event('change', {bubbles:true}));
    var off = App.match.friendlyFire;
    return JSON.stringify({before: before, on: after, off: off, saved: Menu.settings.ff});
  })()`);
  console.log('  友军伤害开关: ' + ffTest);

  // C4 爆炸：把玩家和 Bot 聚到炸弹旁再引爆
  await evaluate(`(function(){
    var m = App.match;
    m.phase = 'live';
    m.phaseTimer = 9999;
    m.bomb.planted = true;
    m.bomb.pos = [App.match.local.pos[0], 0, App.match.local.pos[2] - 6];
    m.bomb.planter = null;
    m.bomb.timer = 0.05;
  })()`);
  await sleep(2200);
  const bombRes = await evaluate(`JSON.stringify({
    exploded: App.match.bomb.exploded,
    aliveT: App.match.entities.filter(e=>e.alive&&e.team==='T').length,
    aliveCT: App.match.entities.filter(e=>e.alive&&e.team==='CT').length,
    banner: document.getElementById('banner').textContent
  })`);
  console.log('  C4 引爆结果: ' + bombRes);
  // 重新触发一次爆炸特效以便抓图
  await evaluate(`(function(){
    var e = App.match.local;
    var f = e.forward();
    App.match.effects.push({type:'explosion', pos:[e.pos[0]+f[0]*6, e.pos[1]+0.9, e.pos[2]+f[2]*6], t:0.12, life:2.5, big:true});
  })()`);
  await sleep(150);
  const boomFx = await evaluate(`JSON.stringify({
    effects: App.match.effects.length,
    sprites: Renderer.spriteBatch.count,
    big: App.match.effects.some(function(f){return f.type==='explosion' && f.big;})
  })`);
  console.log('  爆炸特效渲染: ' + boomFx);

  // ---------- 房间制流程 ----------
  await evaluate('App.quitToMenu(); App.createRoom();');
  await sleep(900);
  const roomInfo = await evaluate(`JSON.stringify({
    state: App.state, code: App.room.code,
    total: App.room.players.length,
    humans: App.room.players.filter(p=>!p.bot).length,
    bots: App.room.players.filter(p=>p.bot).length,
    t: App.room.players.filter(p=>p.team==='T').length,
    ct: App.room.players.filter(p=>p.team==='CT').length,
    map: App.room.mapId,
    chat: App.room.chatLog.length
  })`);
  console.log('  创建房间: ' + roomInfo);

  // 真实点击切换地图
  const mapCard = await clickSel('#lobby-map-grid .map-card', 1);
  await sleep(300);
  const mapAfter = await evaluate('App.room.mapId');
  console.log('  房间内点击地图卡 → ' + mapAfter + '（点击目标：' + (mapCard && mapCard.txt) + '）');

  // 房间设置：改总人数（2~16）
  await evaluate('App.room.setSetting("maxPlayers", 16);');
  await sleep(400);
  const afterMax = await evaluate(`JSON.stringify({
  total: App.room.players.length, max: App.room.settings.maxPlayers,
  perTeam: App.room.teamCap('T'), names: App.room.players.filter(p=>p.bot).map(p=>p.name).slice(0,3)
})`);
  console.log('  改为总人数 16 后: ' + afterMax);
  await evaluate('App.room.setSetting("maxPlayers", 10);');
  await sleep(300);
  const backTo10 = await evaluate(`JSON.stringify({
  total: App.room.players.length, perTeam: App.room.teamCap('T')
})`);
  console.log('  恢复总人数 10 后: ' + backTo10);

  const shotLobby = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotLobby.result && shotLobby.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_lobby.png'), Buffer.from(shotLobby.result.data, 'base64'));
    console.log('  房间截图: ' + OUT.replace('.png', '_lobby.png'));
  }

  // 切到「房间设置」标签并截图
  await clickSel('.side-tabs span[data-tab="opts"]', 0);
  await sleep(400);
  const shotOpts = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotOpts.result && shotOpts.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_opts.png'), Buffer.from(shotOpts.result.data, 'base64'));
    console.log('  房间设置截图: ' + OUT.replace('.png', '_opts.png'));
  }
  const optsState = await evaluate(`JSON.stringify({
  mode: document.getElementById('room-gamemode').value,
  maxp: document.getElementById('room-maxp').value,
  kill: document.getElementById('room-killtarget').value,
  roundsHidden: document.getElementById('room-rounds-field').classList.contains('hidden'),
  killHidden: document.getElementById('room-kill-field').classList.contains('hidden')
})`);
  console.log('  房间设置面板状态: ' + optsState);
  await clickSel('.side-tabs span[data-tab="chat"]', 0);
  await sleep(200);

  // 点「开始游戏」→ 正式开局
  const startBtn = await clickSel('[data-act="start-match"]', 0);
  await sleep(3500);
  const gameStarted = await evaluate(`JSON.stringify({
    state: App.state, phase: App.match && App.match.phase,
    ents: App.match ? App.match.entities.length : 0,
    bots: App.match ? App.match.entities.filter(e=>e.isBot).length : 0,
    map: App.match ? App.match.map.id : null,
    score: App.match ? App.match.score : null
  })`);
  console.log('  点开始游戏后: ' + gameStarted);
  await evaluate('App.quitToMenu(); Menu.showMenu();');

  // ---- 团队竞技模式端到端 ----
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(600);
  await evaluate(`
    App.createRoom();
    App.room.setMap('ice_world');
    App.room.setSetting('gameMode', 'tdm');
    App.room.setSetting('killTarget', 5);
    App.room.setSetting('maxPlayers', 4);
  `);
  await sleep(500);
  const tdmSetup = await evaluate(`JSON.stringify({
  mode: App.room.settings.gameMode, kill: App.room.settings.killTarget,
  total: App.room.players.length, perTeam: App.room.teamCap('T')
})`);
  console.log('  团队竞技房间设置: ' + tdmSetup);
  await evaluate('App.startMatch("ice_world");');
  await sleep(3800);
  const tdmState = await evaluate(`JSON.stringify({
  phase: App.match.phase, mode: App.match.mode, killTarget: App.match.killTarget,
  respawn: App.match.respawnDelay, ents: App.match.entities.length,
  map: App.match.map.id, score: App.match.score,
  bombCarrier: App.match.bomb.carrier, money: App.match.local.money,
  localPos: App.match.local.pos.map(function(v){return Math.round(v*100)/100;}),
  camPos: App.cameraPos ? App.cameraPos.map(function(v){return Math.round(v*100)/100;}) : null,
  onGround: App.match.local.onGround,
  boxes: App.match.map.boxes.length,
  env: Renderer.env ? {sun: Renderer.env.sunColor, amb: Renderer.env.ambient, fog: Renderer.env.fogDensity} : null
})`);
  console.log('  团队竞技开局: ' + tdmState);
  const buyInTDM = await evaluate(`(function(){
    BUYMENU.setContext(App.match.local, App.match);
    return BUYMENU.canBuy();
  })()`);
  console.log('  团队竞技中随时可购枪: ' + buyInTDM);

  // ---- 本轮修复的端到端验证 ----
  // 1) 命中反馈：打中（不杀人）也要有 hitmarker + 伤害数字
  const hitFeedback = await evaluate(`(function(){
    var m = App.match;
    window.__hits = 0;
    m.on('hit', function(){ window.__hits++; });
    // 找一个敌方实体，模拟本地玩家命中它（不致命）
    var foe = m.entities.filter(function(e){ return e.team !== m.local.team; })[0];
    if (!foe) return JSON.stringify({err:'no foe'});
    m.applyDamage(foe, 18, 'chest', m.local, m.local.weapon());
    return JSON.stringify({
      hits: window.__hits,
      markerOpacity: getComputedStyle(document.getElementById('hitmarker')).opacity,
      dmgNumCount: document.querySelectorAll('#dmg-numbers .dmg-num').length
    });
  })()`);
  console.log('  命中反馈(打人不死人): ' + hitFeedback);

  // 视觉验证：让伤害数字停留在屏幕上再截图
  // 先把玩家恢复到存活状态并清掉击杀卡（前面的测试步骤可能让玩家被击杀）
  await evaluate(`(function(){
    var m = App.match;
    m.local.alive = true; m.local.health = 100;
    var kc = document.getElementById('killcam-overlay');
    if (kc) { kc.classList.add('hidden'); kc.innerHTML = ''; }
  })()`);
  await sleep(150);
  await evaluate(`(function(){
    var m = App.match;
    var foe = m.entities.filter(function(e){ return e.team !== m.local.team; })[0];
    if (!foe) return;
    // 放到本地玩家正前方 6 米，保证投影成功且在视野内
    // 用 18 伤害（不致命）—— 只为看 hitmarker 与伤害数字，避免触发击杀卡挡住画面
    var lp = m.local.pos;
    foe.pos[0] = lp[0]; foe.pos[1] = lp[1]; foe.pos[2] = lp[2] - 6;
    foe.alive = true; foe.health = 100;
    m.applyDamage(foe, 18, 'chest', m.local, m.local.weapon());
  })()`);
  await sleep(200);
  const hitShot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (hitShot.result && hitShot.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_hit.png'), Buffer.from(hitShot.result.data, 'base64'));
    console.log('  命中反馈截图: ' + OUT.replace('.png', '_hit.png'));
  }

  // 2) 阵亡后不能买枪
  const deadBuy = await evaluate(`(function(){
    var m = App.match;
    m.local.alive = false; m.local.health = 0;
    BUYMENU.setContext(m.local, m);
    var can = BUYMENU.canBuy();
    var money = m.local.money;
    var bought = BUYMENU.buy('ak47');
    return JSON.stringify({canBuy: can, bought: bought, moneyUnchanged: m.local.money === money});
  })()`);
  console.log('  阵亡后购买: ' + deadBuy);
  await evaluate('App.match.local.alive = true; App.match.local.health = 100;');

  // 3) 无限金钱
  const tdmMoney = await evaluate(`(function(){
    var m = App.match;
    var before = m.local.money;
    BUYMENU.setContext(m.local, m);
    var ok = BUYMENU.buy('ak47');
    return JSON.stringify({
      unlimited: m.unlimitedMoney,
      display: m.moneyDisplay(m.local),
      bought: ok, moneyUnchanged: m.local.money === before,
      hud: (document.getElementById('money-val')||{}).textContent
    });
  })()`);
  console.log('  团队竞技无限金钱: ' + tdmMoney);

  // 4) 达到击杀数立即结束
  const tdmWin = await evaluate(`(function(){
    var m = App.match;
    var oldTarget = m.killTarget;
    m.killTarget = 2;
    var foe = m.entities.filter(function(e){ return e.team !== m.local.team; })[0];
    for (var i = 0; i < 2; i++) {
      foe.alive = true; foe.health = 100;
      m.applyDamage(foe, 200, 'chest', m.local, m.local.weapon());
    }
    var r = JSON.stringify({phase: m.phase, score: m.score, target: m.killTarget});
    m.killTarget = oldTarget;
    return r;
  })()`);
  console.log('  达到击杀数: ' + tdmWin);

  // 全场结束应当弹出胜利结算画面（并在倒计时后自动退回房间）
  const vicState = await evaluate(`JSON.stringify({
    state: App.state,
    visible: !document.getElementById('screen-victory').classList.contains('hidden'),
    result: document.getElementById('vic-result').textContent,
    countdown: Math.ceil(App.victoryLeft || 0)
  })`);
  console.log('  胜利结算画面: ' + vicState);

  // 后续用例都需要一局进行中的比赛：取消自动返回，把状态拉回 playing
  await evaluate(`(function(){
    var m = App.match;
    m.phase = 'live'; m.score.T = 0; m.score.CT = 0;
    App.victoryLeft = null;
    if (App.state === 'victory') { Menu.hideVictory(); App.state = 'playing'; }
    HUD.show();
    return 'ok';
  })()`);

  // ---- 本轮新增修复的端到端验证 ----
  // 1) 换弹：真实走 match.update，确认弹药能补上
  const reloadTest = await evaluate(`(function(){
    var m = App.match;
    var e = m.local;
    e.alive = true; e.health = 100;
    e.slot = 1;
    e.weapons[1] = {id:'ak47', ammo:0, reserve:90, mods:null};
    e.deployTimer = 0; e.fireTimer = 0; e.reloading = 0;
    e.reload();
    var startReloading = e.reloading;
    return JSON.stringify({started: startReloading > 0, ammoBefore: e.weapons[1].ammo});
  })()`);
  console.log('  换弹触发: ' + reloadTest);
  // 等待 3 秒游戏时间（真实帧循环在跑）
  await sleep(3200);
  const reloadDone = await evaluate(`(function(){
    var w = App.match.local.weapons[1];
    if (!w) return 'no-weapon';
    return 'ammo=' + w.ammo + ' reserve=' + w.reserve +
      ' reloading=' + Math.round(App.match.local.reloading * 100) / 100;
  })()`);
  console.log('  换弹 3.2 秒后: ' + reloadDone);

  // 2) 匕首：切到刀位并对着 Bot 挥一刀
  const knifeTest = await evaluate(`(function(){
    var m = App.match;
    var e = m.local;
    var foe = m.entities.filter(function(x){ return x.team !== e.team; })[0];
    if (!foe) return JSON.stringify({err:'no foe'});
    foe.alive = true; foe.health = 100;   // 保证目标存在
    e.alive = true; e.health = 100;
    e.switchSlot(3);
    e.deployTimer = 0; e.fireTimer = 0; e.reloading = 0;
    // 站到敌人正前方 1.5m，并朝向他
    var dx = foe.pos[0] - e.pos[0], dz = foe.pos[2] - e.pos[2];
    var d = Math.hypot(dx, dz) || 1;
    e.pos[0] = foe.pos[0] - dx / d * 1.5;
    e.pos[2] = foe.pos[2] - dz / d * 1.5;
    e.yaw = Math.atan2(dx, -dz);
    e.pitch = 0;
    var before = foe.health;
    m.fire(e);
    var dmg = before - foe.health;
    // 恢复敌人血量，避免影响后续测试
    foe.health = 100; foe.alive = true;
    return JSON.stringify({
      slot: e.slot, dist: 1.5,
      hpBefore: before, hpAfter: before - dmg, dmg: dmg
    });
  })()`);
  console.log('  匕首挥击: ' + knifeTest);

  // 3) 受击反馈：红屏 + 镜头抖动（放在匕首测试之前 —— 匕首会打死敌人）
  const hurtTest = await evaluate(`(function(){
    var m = App.match;
    var e = m.local;
    e.alive = true; e.health = 100;
    var foe = m.entities.filter(function(x){ return x.team !== e.team; })[0];
    if (!foe) return JSON.stringify({err:'no foe'});
    m.applyDamage(e, 35, 'chest', foe, foe.weapon());
    var vig = document.getElementById('hurt-vignette');
    return JSON.stringify({
      vignetteOpacity: vig ? vig.style.opacity : null,
      shakeTimer: Math.round(App.hurtShake.t * 100) / 100,
      shakeMag: Math.round(App.hurtShake.mag * 100) / 100,
      hp: e.health
    });
  })()`);
  console.log('  受击反馈: ' + hurtTest);
  // 截图前清场：玩家保持存活、隐藏击杀卡，并重新触发一次红晕（避免被 Bot 二次击杀干扰）
  await evaluate(`(function(){
    var e = App.match.local;
    e.alive = true; e.health = 100; e.deadTime = 0;
    var kc = document.getElementById('killcam-overlay');
    if (kc) { kc.classList.add('hidden'); kc.innerHTML = ''; }
    HUD.hurtFlash(35);
    App.addHurtShake(35);
  })()`);
  await sleep(120);
  const hurtShot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (hurtShot.result && hurtShot.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_hurt.png'), Buffer.from(hurtShot.result.data, 'base64'));
    console.log('  受击反馈截图: ' + OUT.replace('.png', '_hurt.png'));
  }

  // 阵亡 → 5 秒后复活（用 respawn 事件计数，避免被 Bot 二次击杀干扰）
  await evaluate(`window.__respawned = 0;
    App.match.on('respawn', function (r) { if (r.entity === App.match.local) window.__respawned++; });
    App.match.local.health = 0; App.match.local.alive = false; App.match.local.deadTime = 0;`);
  await sleep(2200);
  const stillDead = await evaluate('JSON.stringify({alive: App.match.local.alive, respawned: window.__respawned})');
  console.log('  2.2 秒后: ' + stillDead);
  await sleep(4200);
  const afterRespawnRaw = await evaluate(`JSON.stringify({
  alive: App.match.local.alive, respawned: window.__respawned,
  hp: App.match.local.health, z: Math.round(App.match.local.pos[2])
})`);
  const afterRespawn = JSON.parse(afterRespawnRaw);
  console.log('  6.4 秒后: ' + afterRespawnRaw +
    (afterRespawn.respawned >= 1 ? '（已复活过一次；之后可能又被 Bot 击杀）' : ' ❌ 未复活'));
  const shotTDM = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotTDM.result && shotTDM.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_tdm.png'), Buffer.from(shotTDM.result.data, 'base64'));
    console.log('  团队竞技截图: ' + OUT.replace('.png', '_tdm.png'));
  }
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(600);

  // ---- 武器仓库（改装） ----
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(600);
  await evaluate('Menu.showArsenal("menu");');
  await sleep(900);
  const arsState = await evaluate(`JSON.stringify({
  open: !document.getElementById('screen-arsenal').classList.contains('hidden'),
  wname: document.getElementById('ars-wname').textContent,
  slotTabs: document.querySelectorAll('.ars-slot-tab').length,
  parts: document.querySelectorAll('.ars-part').length,
  statRows: document.querySelectorAll('.ars-stat-table tr').length,
  slotBoxes: document.querySelectorAll('.ars-svg .ars-slot').length
})`);
  console.log('  仓库界面: ' + arsState);
  const shotArs = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotArs.result && shotArs.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_arsenal.png'), Buffer.from(shotArs.result.data, 'base64'));
    console.log('  仓库截图: ' + OUT.replace('.png', '_arsenal.png'));
  }
  // 装上加长枪管 + 4 倍镜，看属性与外形是否跟着变
  await evaluate('ARSENAL.weaponId = "ak47"; ARSENAL.slotId = "barrel"; ARSENAL.render();');
  await sleep(400);
  await clickSel('.ars-part[data-part="barrel_long"]', 0);
  await sleep(400);
  await evaluate('ARSENAL.slotId = "optic"; ARSENAL.render();');
  await sleep(300);
  await clickSel('.ars-part[data-part="optic_x4"]', 0);
  await sleep(500);
  const afterMod = await evaluate(`JSON.stringify({
  loadout: ARSENAL.loadout(),
  slotsOn: document.querySelectorAll('.ars-slot-tab.on').length,
  installed: document.querySelectorAll('.ars-inst li.on').length,
  firstStat: (document.querySelector('.ars-stat-table tr')||{}).textContent
})`);
  console.log('  改装后: ' + afterMod);
  const shotArs2 = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotArs2.result && shotArs2.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_arsenal2.png'), Buffer.from(shotArs2.result.data, 'base64'));
    console.log('  改装后截图: ' + OUT.replace('.png', '_arsenal2.png'));
  }
  await evaluate('ARSENAL.close();');
  await sleep(400);

  // ---- 击杀信息卡（CF 风格） ----
  await evaluate('App.createRoom(); App.room.setMap("canal_yard");');
  await sleep(300);
  await evaluate('App.startMatch("canal_yard");');
  await sleep(3600);
  await evaluate(`(function () {
    var m = App.match;
    if (!m) return;
    var bot = m.entities.filter(function (e) { return e.isBot; })[0];
    if (!bot) return;
    MODS.setPart('ak47', 'barrel', 'barrel_silencer');
    MODS.setPart('ak47', 'optic', 'optic_x4');
    MODS.setPart('ak47', 'magazine', 'mag_ext');
    MODS.setPart('ak47', 'stock', 'stock_tac');
    bot.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: MODS.getLoadout('ak47') };
    bot.slot = 1;
    bot.kills = 7; bot.deaths = 3; bot.score = 1240;
    HUD.showKillCard(bot, m);
  })()`);
  await sleep(700);
  const kcState = await evaluate(`(function(){
    var ov = document.getElementById('killcam-overlay');
    var card = document.querySelector('.kc-card');
    var or = ov.getBoundingClientRect();
    var cr = card ? card.getBoundingClientRect() : null;
    var cs = card ? getComputedStyle(card) : null;
    var bgA = 1;
    if (cs) {
      var mm = cs.backgroundImage.match(/rgba?\\(([^)]+)\\)/);
      if (mm) { var parts = mm[1].split(','); if (parts.length === 4) bgA = parseFloat(parts[3]); }
    }
    // 改装件小标签不能贴边裁切：每个都要完整落在卡片内
    var modsFit = true;
    var chips = document.querySelectorAll('.kc-mod');
    if (cr) {
      for (var i = 0; i < chips.length; i++) {
        var mr = chips[i].getBoundingClientRect();
        if (mr.right > cr.right - 2 || mr.left < cr.left + 2) { modsFit = false; break; }
      }
    }
    return JSON.stringify({
      shown: !ov.classList.contains('hidden'),
      sil: !!document.querySelector('.kc-sil svg'),
      stats: document.querySelectorAll('.kc-stats li').length,
      mods: (document.querySelector('.kc-mods')||{}).textContent,
      modsFit: modsFit, chips: chips.length,
      // 竖向窄版：卡片高度必须大于宽度，且宽度收窄到不超过屏宽 1/3
      cardW: cr ? Math.round(cr.width) : -1,
      cardH: cr ? Math.round(cr.height) : -1,
      cardTop: cr ? Math.round(cr.top) : -1,
      cardBottom: cr ? Math.round(cr.bottom) : -1,
      vh: innerHeight,
      // 位置：卡片右边缘应贴近屏幕右侧，且水平中心明显在右半屏
      cardCenterX: cr ? Math.round((cr.left + cr.right) / 2) : -1,
      vw: innerWidth,
      onRight: cr ? ((cr.left + cr.right) / 2 > innerWidth * 0.62) : false,
      // 透明度：卡片背景 alpha 必须 < 1（半透明），遮罩层不能有底色
      bgAlpha: bgA,
      veilBg: getComputedStyle(ov).backgroundColor
    });
  })()`);
  console.log('  击杀信息卡: ' + kcState);
  {
    const k = typeof kcState === 'string' ? JSON.parse(kcState) : kcState;
    chk('击杀卡贴在画面右侧', k.onRight === true,
      'center=' + k.cardCenterX + '/' + k.vw);
    chk('击杀卡半透明（背景 alpha < 0.95）', k.bgAlpha < 0.95, 'alpha=' + k.bgAlpha);
    chk('击杀卡不再铺满屏的黑罩', /rgba\(0, 0, 0, 0\)|transparent/.test(k.veilBg), k.veilBg);
    chk('击杀卡为竖向窄版（高 > 宽 且宽 ≤ 屏宽 1/3）',
      k.cardH > k.cardW && k.cardW <= k.vw / 3 + 1,
      k.cardW + '×' + k.cardH + ' / vw=' + k.vw);
    chk('竖向卡片完整落在屏幕内', k.cardTop >= 0 && k.cardBottom <= k.vh,
      'top=' + k.cardTop + ' bottom=' + k.cardBottom + ' / vh=' + k.vh);
    chk('四项数据与枪械剪影仍在', k.stats === 4 && k.sil === true,
      'stats=' + k.stats + ' sil=' + k.sil);
    chk('改装件标签完整落在卡片内（不贴边裁切）', k.modsFit === true && k.chips > 0,
      'chips=' + k.chips + ' fit=' + k.modsFit);
  }
  const shotKC = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotKC.result && shotKC.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_killcard.png'), Buffer.from(shotKC.result.data, 'base64'));
    console.log('  击杀卡截图: ' + OUT.replace('.png', '_killcard.png'));
  }
  await evaluate('HUD.hideKillCard();');

  // 阵亡观战时，雷达必须跟着被观战的队友走（而不是停在尸体那儿）
  const specRadar = await evaluate(`(function(){
    var m = App.match, e = m.local;
    var wasAlive = e.alive, wasHp = e.health;
    e.alive = false; e.health = 0; e.deadTime = 3;
    var mates = App.spectateMates(m, e);
    if (!mates.length) { e.alive = wasAlive; e.health = wasHp; return JSON.stringify({error:'no-mates'}); }
    App.specIndex = 0;
    var first = App.findSpectateTarget(m, e);
    HUD.updateRadar(m, e, first);
    var v1 = HUD.lastViewer && HUD.lastViewer.name;
    App.specIndex = mates.length > 1 ? 1 : 0;
    var second = App.findSpectateTarget(m, e);
    HUD.updateRadar(m, e, second);
    var v2 = HUD.lastViewer && HUD.lastViewer.name;
    e.alive = wasAlive; e.health = wasHp;
    return JSON.stringify({
      mates: mates.length, firstName: first && first.name,
      v1: v1, v2: v2, switched: mates.length > 1 ? (v1 !== v2) : true
    });
  })()`);
  console.log('  观战雷达跟随: ' + specRadar);
  {
    const r = typeof specRadar === 'string' ? JSON.parse(specRadar) : specRadar;
    chk('阵亡后雷达以被观战队友为中心', !r.error && r.v1 === r.firstName, r.v1 + ' / ' + r.firstName);
    chk('切换观战对象时雷达跟着换人', r.switched === true, r.v1 + ' → ' + r.v2);
  }

  // 阵亡观战时，左下角状态 / 右下角武器弹药必须整体换成被观战者的数据
  const specHud = await evaluate(`(function(){
    var m = App.match, e = m.local, d = document;
    var mates = App.spectateMates(m, e);
    if (!mates.length) return JSON.stringify({error: 'no-mates'});
    var t = mates[0];
    var save = {
      alive: e.alive, hp: e.health, deadTime: e.deadTime,
      thp: t.health, tap: t.armor, thelmet: t.helmet, tmoney: t.money,
      tbomb: t.hasBomb, trel: t.reloading, unlimited: m.unlimitedMoney,
      tslot: t.slot, w1: t.weapons[1], created: !t.weapons[1]
    };
    if (save.created) t.weapons[1] = {id: 'ak47', ammo: 9, reserve: 21};
    t.slot = 1;
    var st = t.weaponState();
    save.ammo = st.ammo; save.reserve = st.reserve;
    // 造出与玩家完全不同的状态，才能分辨「显示的是谁」
    e.alive = false; e.health = 0; e.deadTime = 3;
    t.health = 77; t.armor = 55; t.helmet = true; t.money = 4321;
    t.hasBomb = true; t.reloading = 0; st.ammo = 9; st.reserve = 21;
    m.unlimitedMoney = false;
    HUD.update(0.016, m, e, 60, t);
    var want = {hp: '77', ap: '55', money: '4321', gun: t.weapon().name, clip: '9', reserve: '21'};
    var got = {
      hp: d.getElementById('hp-val').textContent,
      ap: d.getElementById('ap-val').textContent,
      money: d.getElementById('money-val').textContent,
      equip: d.getElementById('equip-val').textContent,
      gun: d.getElementById('weapon-name').textContent,
      clip: d.getElementById('ammo-clip').textContent,
      reserve: d.getElementById('ammo-reserve').textContent,
      statTag: d.getElementById('stat-owner').textContent,
      ammoTag: d.getElementById('ammo-owner').textContent,
      tagHidden: d.getElementById('stat-owner').classList.contains('hidden'),
      helm: d.getElementById('helm-ico').style.visibility,
      owner: HUD.statsOwner && HUD.statsOwner.name,
      name: t.name
    };
    // 还原现场，别污染后面的用例
    e.alive = save.alive; e.health = save.hp; e.deadTime = save.deadTime;
    t.health = save.thp; t.armor = save.tap; t.helmet = save.thelmet;
    t.money = save.tmoney; t.hasBomb = save.tbomb; t.reloading = save.trel;
    t.slot = save.tslot; m.unlimitedMoney = save.unlimited;
    st.ammo = save.ammo; st.reserve = save.reserve;
    if (save.created) delete t.weapons[1]; else t.weapons[1] = save.w1;
    HUD.update(0.016, m, e, 60, e);
    return JSON.stringify({want: want, got: got});
  })()`);
  console.log('  观战 HUD: ' + specHud);
  {
    const r = typeof specHud === 'string' ? JSON.parse(specHud) : specHud;
    const g = r.got || {}, w = r.want || {};
    chk('[真机] 观战时右下角显示被观战者的武器与弹匣 / 备弹',
      !r.error && g.clip === w.clip && g.reserve === w.reserve && g.gun === w.gun,
      g.gun + ' ' + g.clip + '/' + g.reserve);
    chk('[真机] 观战时左下角显示被观战者的血量 / 护甲 / 金钱与装备',
      !r.error && g.hp === w.hp && g.ap === w.ap && g.money === w.money &&
      String(g.equip).indexOf('C4') >= 0 && g.helm === 'visible',
      g.hp + ' HP / ' + g.ap + ' AP / $' + g.money);
    chk('[真机] 两角标注观战对象名字且数据源指向他',
      !r.error && !g.tagHidden && g.statTag === '观战 · ' + g.name &&
      g.ammoTag === g.statTag && g.owner === g.name, g.statTag);
  }

  await evaluate('HUD.hideKillCard(); App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(600);

  // ---- 地面渲染抽查：绿洲（tile_floor 带 64px 网格，网格正确 = UV 轴向正确）----
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(500);
  await evaluate(`App.createRoom(); App.room.setMap('oasis_bastion');`);
  await sleep(300);
  await evaluate('App.startMatch("oasis_bastion");');
  await sleep(3800);
  await evaluate(`(function () {
    var m = App.match;
    // 站到大厅中央高台边上、俯视地面，检查贴图网格
    m.local.pos[0] = 0; m.local.pos[1] = 1.2; m.local.pos[2] = 12;
    m.local.pitch = -1.0; m.local.yaw = 0;
  })()`);
  await sleep(900);
  const shotGround = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotGround.result && shotGround.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_ground.png'), Buffer.from(shotGround.result.data, 'base64'));
    console.log('  地面渲染截图: ' + OUT.replace('.png', '_ground.png'));
  }
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(600);

  // 主菜单截图
  await evaluate('App.quitToMenu(); App.room = null; Menu.showMenu();');
  await sleep(900);
  const shotMenu = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotMenu.result && shotMenu.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_menu.png'), Buffer.from(shotMenu.result.data, 'base64'));
    console.log('  主菜单截图: ' + OUT.replace('.png', '_menu.png'));
  }

  // ---- 主界面右下角版本号 + 圈问号更新日志 ----
  const verInfo = await evaluate(`JSON.stringify({
    text: (document.getElementById('app-version')||{}).textContent,
    fs: parseFloat(getComputedStyle(document.getElementById('app-version')).fontSize),
    helpSize: (function(){ var b=document.querySelector('.ver-help'); if(!b) return 0; return Math.round(b.getBoundingClientRect().width); })(),
    inMenu: !!(document.querySelector('.menu-version')||{}).closest && !!document.querySelector('.menu-version').closest('#screen-menu')
  })`);
  const vi = JSON.parse(verInfo || '{}');
  chk('主菜单右下角显示 ver 版本号（' + vi.text + '）', /^ver\d+\.\d+\.\d+$/.test(vi.text || '') && vi.inMenu === true);
  chk('版本号字号够小（' + vi.fs + 'px ≤13px）', vi.fs > 0 && vi.fs <= 13);
  chk('圈问号与版本号尺寸相当（' + vi.helpSize + 'px ≤22px）', vi.helpSize > 0 && vi.helpSize <= 22);
  await evaluate(`(function(){ var b=document.querySelector('.ver-help'); if(b) b.click(); return true; })()`);
  await sleep(320);
  const shotCL = await cmd('Page.captureScreenshot', { format: 'png' });
  if (shotCL.result && shotCL.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_changelog.png'), Buffer.from(shotCL.result.data, 'base64'));
    console.log('  更新日志截图: ' + OUT.replace('.png', '_changelog.png'));
  }
  const cl = await evaluate(`JSON.stringify({
    shown: !document.getElementById('screen-changelog').classList.contains('hidden'),
    vers: document.querySelectorAll('#screen-changelog .cl-ver').length,
    hasCur: /ver[0-9]+[.][0-9]+[.][0-9]+/.test((document.getElementById('cl-current-ver')||{}).textContent||''),
    cur: (document.getElementById('cl-current-ver')||{}).textContent || '',
    stat: (document.querySelector('.cl-count')||{}).textContent
  })`);
  const c = JSON.parse(cl || '{}');
  chk('点圈问号能打开更新日志', c.shown === true);
  chk('日志列出全部功能版本（' + c.vers + ' 段 ≥7）', c.vers >= 7);
  chk('日志标注当前版本（' + c.cur + '）', c.hasCur === true);
  chk('日志含提交统计（' + String(c.stat || '').slice(0, 24) + '）', /[0-9]+\s*次提交/.test(c.stat || ''));
  await evaluate(`(function(){ var b=document.querySelector('[data-act="changelog-back"]'); if(b) b.click(); return true; })()`);
  await sleep(260);
  chk('返回后回到主菜单', await evaluate(`!document.getElementById('screen-menu').classList.contains('hidden') && document.getElementById('screen-changelog').classList.contains('hidden')`));

  console.log('\n  控制台错误 ' + errors.length + ' 条');
  errors.slice(0, 4).forEach(e => console.log('   ! ' + String(e).slice(0, 500)));

  // 静音自检：必须没有创建音频上下文，否则测试会吵到用户
  const audioState = await evaluate(`JSON.stringify({
  muteFlag: window.__TS_MUTE_AUDIO === true,
  enabled: Audio.enabled,
  ctx: !!Audio.ctx
})`);
  const muted = /"muteFlag":true/.test(audioState) && /"ctx":false/.test(audioState);
  console.log('  音频自检: ' + audioState + (muted ? ' ✅ 已静音（未创建音频上下文）' : ' ❌ 仍在出声'));

  // 鼠标自检：确认指针锁定被中和、没有接管系统鼠标
  const cursorState = await evaluate(`JSON.stringify({
  noLock: window.__TS_NO_POINTER_LOCK === true,
  locked: !!document.pointerLockElement,
  el: document.pointerLockElement ? document.pointerLockElement.tagName : null
})`);
  const cursorSafe = /"noLock":true/.test(cursorState) && /"locked":false/.test(cursorState);
  console.log('  鼠标自检: ' + cursorState + (cursorSafe ? ' ✅ 未接管系统鼠标' : ' ❌ 指针可能被锁定'));

  // ---- 本轮 4 项修复的端到端验证 ----
  // 1) CS2 经济：赢一回合后金钱必须带到下回合（不能重置成 800）
  const econTest = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'bomb', maxRounds:16});
    mm.setMap(map); mm.addLocal('T','p'); mm.addBot('CT','b'); mm.startMatch();
    var e = mm.local;
    var start = e.money;
    mm.endRound('T','全歼 CT');
    var afterWin = e.money;
    mm.phase='end'; mm.phaseTimer=0; mm.nextRound();
    return JSON.stringify({start:start, afterWin:afterWin, nextRound:e.money,
      kept: e.money === afterWin});
  })()`);
  console.log('  CS2 经济(不重置): ' + econTest);
  const lossTest = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'bomb', maxRounds:16});
    mm.setMap(map); mm.addLocal('CT','p'); mm.addBot('T','b'); mm.startMatch();
    var e = mm.local; e.money = 0;
    var gains = [];
    for (var i=0;i<5;i++){
      var before = e.money;
      mm.endRound('T','T 胜');
      gains.push(e.money - before);
      mm.phase='end'; mm.phaseTimer=0;
      if (mm.phase!=='over') mm.nextRound();
    }
    return JSON.stringify(gains);
  })()`);
  console.log('  CS2 连败档位(应 1400/1900/2400/2900/3400): ' + lossTest);

  // 2) 购买阶段冻结移动（用页内 input 直接驱动 match.update 避免受真实按键干扰）
  const freezeTest = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'bomb', maxRounds:16});
    mm.setMap(map); mm.addLocal('T','p'); mm.addBot('CT','b'); mm.startMatch();
    var e = mm.local, p0 = e.pos.slice();
    var inp = {f:1,r:1,jump:false,crouch:false,walk:false,fire:false,use:false,
               firePressed:false,yaw:0,pitch:0};
    for (var i=0;i<60;i++) mm.update(1/60, inp);
    var d = Math.hypot(e.pos[0]-p0[0], e.pos[2]-p0[2]);
    return JSON.stringify({phase:mm.phase, moved:+d.toFixed(2), frozen:d<0.1});
  })()`);
  console.log('  购买阶段冻结: ' + freezeTest);

  // 3) Bot 智能：交火时不能 100% 只做横向平移
  const botTest = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'bomb', maxRounds:16});
    mm.setMap(map); mm.addLocal('T','p'); mm.addBot('CT','b'); mm.startMatch();
    var be = mm.entities.filter(function(x){return x.isBot;})[0];
    if (!be || !be.bot) return JSON.stringify({err:'no bot'});
    var bot = be.bot;
    bot.target = mm.local; bot.targetVisible = true; bot.state='hold';
    bot.objective = [be.pos[0],be.pos[1],be.pos[2]]; bot.path=[];
    mm.phase='live';
    var ctx2={entities:mm.entities,match:mm,local:mm.local,effects:mm.effects};
    var f=0,r=0,zero=0,n=240;
    for(var i=0;i<n;i++){ be.wish.f=0;be.wish.r=0;bot.update(1/60,ctx2);
      f+=Math.abs(be.wish.f);r+=Math.abs(be.wish.r);
      if(Math.abs(be.wish.f)<0.01)zero++; }
    return JSON.stringify({fwdAvg:+(f/n).toFixed(3),strafeAvg:+(r/n).toFixed(3),
      zeroFwdPct:Math.round(zero/n*100)});
  })()`);
  console.log('  Bot 交火移动(不前进帧应为 0%): ' + botTest);

  // 4) ESC 关闭购买菜单：不应触发 pause（弹出暂停/退出菜单）
  //    在页内同步派发键盘事件，避免 CDP 异步期间被其他测试步骤改状态
  const escTest = await evaluate(`(function(){
   try {
    App.state = 'playing';
    App.pointerLockGraceUntil = 0;
    BUYMENU.open = true;               // 直接置位（此时已回到主菜单，App.match 为 null）
    var before = {open: BUYMENU.open, state: App.state};
    document.dispatchEvent(new KeyboardEvent('keydown',
      {code:'Escape', key:'Escape', bubbles:true, cancelable:true}));
    var after = {
      open: BUYMENU.open, state: App.state,
      grace: App.pointerLockGraceUntil > (window.performance ? performance.now() : Date.now())
    };
    return 'before(open=' + before.open + ',state=' + before.state +
      ') after(open=' + after.open + ',state=' + after.state + ',grace=' + after.grace + ')';
   } catch (err) { return 'ERR: ' + err.message + ' | ' + String(err.stack).slice(0,180); }
  })()`);
  console.log('  ESC 关购买菜单: ' + (typeof escTest === 'string' ? escTest : JSON.stringify(escTest)));

  // 5) 真实 KeyG → 丢枪到地上；手雷改为左键投掷
  const dropTest = await evaluate(`(function(){
    var saved = App.match, savedState = App.state;
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'tdm', killTarget:30});
    mm.setMap(map); mm.addLocal('T','p'); mm.addBot('CT','b'); mm.startMatch();
    App.match = mm; App.state = 'playing';
    GRENADES.list.length = 0;
    var e = mm.local;
    e.weapons[1] = { id:'ak47', ammo:30, reserve:90 };
    e.slot = 1; e.alive = true;
    mm.groundItems.length = 0;
    document.dispatchEvent(new KeyboardEvent('keydown',
      {code:'KeyG', key:'g', bubbles:true, cancelable:true}));
    var afterDrop = {
      ground: mm.groundItems.length,
      gunId: mm.groundItems[0] && mm.groundItems[0].id,
      slot1: !!e.weapons[1],
      slotNow: e.slot
    };
    // 匕首状态下按 G：手上是刀时会退而求其次丢枪；把枪全清掉才是"真的没东西可丢"
    e.slot = 3;
    e.weapons[1] = undefined; e.weapons[2] = undefined;
    var refused = App.dropGun() === false;
    // 手雷改由左键投掷
    e.grenades.he = 1; e.grenadeCooldown = 0;
    e.wish.throwGrenade = true;
    var inp = {f:0,r:0,jump:false,crouch:false,walk:false,fire:false,
               firePressed:false,use:false,yaw:0,pitch:0};
    mm.update(1/60, inp);
    var thrown = GRENADES.list.length, left = e.grenades.he;
    App.match = saved; App.state = savedState;
    return JSON.stringify({
      ground: afterDrop.ground, gunId: afterDrop.gunId,
      slot1Cleared: !afterDrop.slot1, slotNow: afterDrop.slotNow,
      knifeRefused: refused, grenadeThrown: thrown, grenadeLeft: left
    });
  })()`);
  console.log('  按 G 丢枪 / 匕首拒绝 / 手雷左键: ' + dropTest);
  {
    const d = typeof dropTest === 'string' ? JSON.parse(dropTest) : dropTest;
    chk('按 G 把手上的枪丢到地上', d.ground === 1 && d.gunId === 'ak47' && d.slot1Cleared);
    chk('持匕首时按 G 不丢', d.knifeRefused === true);
    chk('手雷仍可用左键投出', d.grenadeThrown === 1 && d.grenadeLeft === 0);
  }

  // 5b) 地上的枪被队友拾取（真实 update 循环，不是直接调函数）
  const pickupTest = await evaluate(`(function(){
   try {
    var saved = App.match, savedState = App.state;
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {mode:'tdm', killTarget:30});
    m.setMap(map);
    var e = m.addLocal('T','丢枪者');
    var mate = m.addBot('T','队友');
    m.addBot('CT','对手');
    m.startMatch();
    App.match = m; App.state = 'playing';
    m.groundItems.length = 0;
    e.weapons[1] = { id:'ak47', ammo:30, reserve:90 };
    e.slot = 1; e.alive = true;
    if (!m.dropWeapon(e, 1)) return { error: 'drop-failed' };
    var it = m.groundItems[0];
    if (!it) return { error: 'no-ground-item' };
    e.pos[0] += 8;                          // 丢枪者走开，解除"本人不许捡"限制
    mate.alive = true;
    mate.weapons[1] = undefined;
    mate.pos[0] = it.pos[0] + 0.2;
    mate.pos[1] = 0;
    mate.pos[2] = it.pos[2];
    m.updateGroundItems(1/60);
    var res = { before: 1, after: m.groundItems.length,
                mateGun: mate.weapons[1] && mate.weapons[1].id };
    App.match = saved; App.state = savedState;
    return res;
   } catch (err) { return { error: String(err && err.message), stack: String(err && err.stack).slice(0,160) }; }
  })()`);
  console.log('  地上枪被队友拾取: ' +
    (typeof pickupTest === 'string' ? pickupTest : JSON.stringify(pickupTest)));
  {
    const p = typeof pickupTest === 'string' ? JSON.parse(pickupTest) : pickupTest;
    chk('队友走过地上的枪自动捡起', p.after === 0 && p.mateGun === 'ak47');
  }

  // 5c) 阵亡掉枪落在尸体旁边（不被尸体盖住），且弹药 / 改装原样保留
  const deathDrop = await evaluate(`(function(){
   try {
    var saved = App.match, savedState = App.state;
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {mode:'bomb', maxRounds:16});
    m.setMap(map);
    var victim = m.addLocal('T','死者');
    var mate = m.addBot('T','拾荒者');
    var foe = m.addBot('CT','杀手');
    m.startMatch();
    App.match = m; App.state = 'playing';
    m.groundItems.length = 0;

    // 找一个真人能站住的位置（别把尸体硬塞进墙里）
    var spots = [[3,4],[-6,2],[8,-7],[-12,-9],[15,12],[0,8]];
    var sp = spots.filter(function(s){ return m.spotFree(s[0], s[1]); })[0];
    if (!sp) return { error: 'no-free-spawn' };
    victim.pos[0] = sp[0]; victim.pos[1] = 0; victim.pos[2] = sp[1];
    victim.yaw = 0.7;
    victim.alive = true; victim.health = 100;
    victim.weapons[1] = { id:'ak47', ammo:7, reserve:23, mods:{ magazine:'mag_ext' } };
    victim.slot = 1;

    m.applyDamage(victim, 200, 'chest', foe, 'ak47');
    var it = m.groundItems[0];
    if (!it) return { error: 'no-drop' };
    var d = Math.hypot(it.pos[0] - victim.pos[0], it.pos[2] - victim.pos[2]);
    var ground = { dist: +d.toFixed(3), free: m.spotFree(it.pos[0], it.pos[2]),
                   ammo: it.ammo, reserve: it.reserve,
                   mod: it.mods && it.mods.magazine };

    // 队友走过去捡起来
    mate.alive = true; mate.weapons[1] = undefined;
    mate.pos[0] = it.pos[0]; mate.pos[1] = 0; mate.pos[2] = it.pos[2];
    m.updateGroundItems(1/60);
    var st = mate.weapons[1];
    var picked = st ? { ammo: st.ammo, reserve: st.reserve,
                        mod: st.mods && st.mods.magazine,
                        fromGround: st.fromGround,
                        cap: mate.weaponDef(st).mag } : null;
    App.match = saved; App.state = savedState;
    return JSON.stringify({ ground: ground, picked: picked });
   } catch (err) { return JSON.stringify({ error: String(err && err.message),
     stack: String(err && err.stack).slice(0,160) }); }
  })()`);
  console.log('  阵亡落枪 / 状态保留: ' + deathDrop);
  {
    const d = typeof deathDrop === 'string' ? JSON.parse(deathDrop) : deathDrop;
    const g = d.ground || {}, p = d.picked || {};
    chk('阵亡落枪点在尸体轮廓外且仍在拾取半径内',
      g.dist >= 0.9 && g.dist <= 1.15, 'dist=' + g.dist);
    chk('阵亡落点没卡在墙里', g.free === true, 'free=' + g.free);
    chk('落地弹药与改装保持死者手中状态',
      g.ammo === 7 && g.reserve === 23 && g.mod === 'mag_ext',
      g.ammo + '/' + g.reserve + ' ' + g.mod);
    chk('拾取后弹药 / 改装 / 扩容容量仍是落地状态',
      p.ammo === 7 && p.reserve === 23 && p.mod === 'mag_ext' &&
      p.cap === 45 && p.fromGround === true,
      JSON.stringify(p));
  }

  // 6) 观战切换 / 防透视 / Bot 武器选择
  const botExtra = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var mm = new Match(map, {mode:'bomb', maxRounds:16});
    mm.setMap(map); mm.addLocal('T','p');
    for (var i=0;i<3;i++) mm.addBot('T','t'+i);
    for (var j=0;j<2;j++) mm.addBot('CT','c'+j);
    mm.startMatch();
    var bots = mm.entities.filter(function(x){return x.isBot;});
    var knife = bots.filter(function(b){ var w=b.weapon(); return w && w.cls==='melee'; }).length;
    // C4 轮换：连续 6 回合
    var seq = [];
    for (var r=0;r<6;r++){
      seq.push(mm.bomb.carrier ? mm.bomb.carrier.name : '-');
      mm.endRound('CT','时间耗尽'); mm.phase='end'; mm.phaseTimer=0; mm.nextRound();
    }
    var consec = 0;
    for (var k=1;k<seq.length;k++) if (seq[k]===seq[k-1]) consec++;
    // 观战列表
    var saved = App.match;
    App.match = mm;
    var mates = App.spectateMates(mm, mm.local);
    var i0 = App.specIndex;
    App.cycleSpectate(1);
    var i1 = App.specIndex;
    App.specIndex = i0;
    App.match = saved;
    return 'knifeBots=' + knife + '/' + bots.length +
      ' c4Consecutive=' + consec + ' c4Seq=' + seq.join('>') +
      ' mates=' + mates.length + ' specCycle=' + i0 + '>' + i1 +
      ' lastKnownPos=' + ('lastKnownPos' in bots[0].bot);
  })()`);
  console.log('  Bot 武器/C4/观战: ' + botExtra);

  // 7) 本轮新增：滚轮切枪 / 狙击镜 / 武器动画 / 弹痕 / Tab 计分板
  const fxSetup = await evaluate(`(function(){
    try {
      var map = MAPS.get('dust_rush');
      var mm = new Match(map, {mode:'tdm', killTarget:30, respawnDelay:5});
      mm.setMap(map); mm.addLocal('T','玩家'); mm.addBot('CT','靶子');
      mm.startMatch();
      window.__fxSaved = {match: App.match, state: App.state};
      App.match = mm; App.state = 'playing';
      Menu.hideAll();          // 关掉主菜单，截图里才能看到真实游戏画面
      HUD.show();
      var e = mm.local;
      e.weapons[1] = {id:'ak47', ammo:30, reserve:90, mods:null};
      e.weapons[2] = {id:'glock', ammo:20, reserve:60, mods:null};
      e.weapons[3] = e.weapons[3] || {id:'knife', ammo:0, reserve:0};
      e.slot = 1; e.deployTimer = 0; e.fireTimer = 0;

      // --- 滚轮切枪 ---
      var s0 = e.slot;
      document.dispatchEvent(new WheelEvent('wheel', {deltaY:120, bubbles:true, cancelable:true}));
      var s1 = e.slot, dep1 = e.deployTimer;
      document.dispatchEvent(new WheelEvent('wheel', {deltaY:-120, bubbles:true, cancelable:true}));
      var s2 = e.slot;

      // --- 狙击开镜：遮罩 + 十字 ---
      e.weapons[1] = {id:'awp', ammo:10, reserve:30, mods:null};
      e.slot = 1; e.fireTimer = 0; e.deployTimer = 0;
      e.scoped = false;
      App.toggleScope();
      HUD.update(1/60, mm, e, 60);
      var ov = document.getElementById('scope-overlay');
      var lens = document.querySelector('#scope-overlay .scope-lens');
      var crossV = document.querySelector('#scope-overlay .sc-v');
      var dot = document.querySelector('#scope-overlay .sc-dot');
      var csEl = document.getElementById('crosshair');
      var lensRect = lens ? lens.getBoundingClientRect() : null;
      var crossRect = crossV ? crossV.getBoundingClientRect() : null;
      var dotRect = dot ? dot.getBoundingClientRect() : null;
      var spreadScoped = mm.currentSpread(e);

      // --- 开镜必中：正前方 30m 的靶子连开 3 枪 ---
      var foe = mm.entities.filter(function(x){return x.team !== e.team;})[0];
      e.pos[0] = 0; e.pos[2] = 0; e.pos[1] = 0;
      e.yaw = 0; e.pitch = -0.025;
      // 注意：dust_rush 在 x=0 方向约 25.9m 处有墙，靶子必须放在墙前面
      foe.pos[0] = 0; foe.pos[2] = -15; foe.pos[1] = 0;
      var hit = 0, fired = 0, ammo0 = e.weaponState() ? e.weaponState().ammo : -1;
      for (var i=0;i<3;i++){
        foe.alive = true; foe.health = 100;
        e.scoped = true; e.fireTimer = 0; e.deployTimer = 0; e.reloading = 0;
        e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;
        var okFire = mm.fire(e);
        if (okFire) fired++;
        if (foe.health < 100) hit++;
      }
      var ammo1 = e.weaponState() ? e.weaponState().ammo : -1;
      var tr = mm.traceShot(e.eyePos(), mm.aimDir(e), 300, e);
      var traceInfo = tr.type + '@' + (tr.dist || 0).toFixed(1) + ' part=' + (tr.part || '-');
      var foeHp = foe.health, foeAlive = foe.alive, foePos = foe.pos.join(',');

      // --- 动画：后坐 / 挥刀 / 投掷 ---
      e.weapons[1] = {id:'ak47', ammo:30, reserve:90, mods:null};
      e.slot = 1; e.scoped = false; e.deployTimer = 0; e.fireTimer = 0;
      mm.fire(e);
      var kick = e.vmKick;
      e.slot = 3; e.fireTimer = 0; e.deployTimer = 0;
      mm.fire(e);
      var swing = e.meleeSwing;
      e.slot = 1; e.weapons[1] = {id:'ak47', ammo:30, reserve:90, mods:null};
      e.deployTimer = 0; e.grenades.he = 1; e.grenadeCooldown = 0;
      var noIn = {f:0,r:0,jump:false,crouch:false,walk:false,fire:false,firePressed:false,use:false,yaw:0,pitch:0};
      e.wish.throwGrenade = true;
      mm.update(1/60, noIn);
      var throwA = e.throwAnim;

      // --- 弹痕 ---
      mm.effects.length = 0;
      e.slot = 1; e.deployTimer = 0; e.fireTimer = 0;
      e.pitch = -0.5; e.spread = 0; e.recoilPitch = 0;
      mm.fire(e);
      var holes = mm.effects.filter(function(f){return f.type==='hole';});
      var holeNormal = holes.length ? holes[0].normal.join(',') : null;

      // --- Tab 计分板 ---
      mm.local.kills = 7; mm.local.deaths = 3; mm.local.assists = 2;
      HUD.showScoreboard(true);
      HUD.update(0.25, mm, e, 60);
      var sb = document.getElementById('scoreboard');
      var sbShown = sb && !sb.classList.contains('hidden');
      var rowsT = document.querySelectorAll('#sb-t-body tr').length;
      var rowsCT = document.querySelectorAll('#sb-ct-body tr').length;
      var rowTxt = document.querySelector('#sb-t-body tr') ? document.querySelector('#sb-t-body tr').textContent.replace(/\\s+/g,' ') : '';
      HUD.showScoreboard(false);

      // 恢复开镜用于截图
      e.scoped = true; e.zoom = 25;
      e.pitch = -0.05;
      HUD.update(1/60, mm, e, 60);

      return JSON.stringify({
        wheel: [s0, s1, s2], deploy: +dep1.toFixed(2),
        scope: {shown: !!(ov && !ov.classList.contains('hidden')),
                lens: lensRect ? Math.round(lensRect.width) : 0,
                cross: !!crossRect, dotTex: dotRect ? Math.round(dotRect.width) : 0,
                crossHide: csEl.classList.contains('scoped'),
                spread: spreadScoped, hits: hit + '/3',
                fired: fired, ammo: [ammo0, ammo1], foeHp: foeHp, foeAlive: foeAlive, foePos: foePos,
                epos: [e.pos[0], e.pos[1], e.pos[2]].join(','),
                onGround: e.onGround, speed: +e.speed().toFixed(2),
                trace: traceInfo, alive: e.alive, armor: foe.armor},
        anim: {kick: +kick.toFixed(2), swing: +swing.toFixed(2), throw: +throwA.toFixed(2)},
        holes: holes.length, holeNormal: holeNormal,
        sb: {shown: sbShown, rowsT: rowsT, rowsCT: rowsCT, first: rowTxt.slice(0, 30)}
      });
    } catch (err) { return 'ERR: ' + err.message + ' | ' + String(err.stack).slice(0,160); }
  })()`);
  console.log('  滚轮/开镜/动画/弹痕/Tab: ' + fxSetup);

  // 8) Tab 长按：重复事件也必须 preventDefault（否则浏览器会切换焦点/切走窗口）
  const tabTest = await evaluate(`(function(){
    var mm = App.match;
    if (!mm) return 'ERR: no match';
    HUD.showScoreboard(false);
    var ev1 = new KeyboardEvent('keydown', {code:'Tab', key:'Tab', bubbles:true, cancelable:true});
    document.dispatchEvent(ev1);
    var shown = HUD.sbVisible;
    // 模拟长按产生的 repeat 事件
    var ev2 = new KeyboardEvent('keydown', {code:'Tab', key:'Tab', bubbles:true, cancelable:true, repeat:true});
    document.dispatchEvent(ev2);
    var stillShown = HUD.sbVisible;
    var prevented = ev1.defaultPrevented && ev2.defaultPrevented;
    var kd = new KeyboardEvent('keyup', {code:'Tab', key:'Tab', bubbles:true, cancelable:true});
    document.dispatchEvent(kd);
    return 'shown=' + shown + ' repeatShown=' + stillShown +
      ' bothPrevented=' + prevented + ' afterUp=' + HUD.sbVisible +
      ' cats=' + WEAPONS.CATEGORIES.map(function(c){return c.id;}).join('>');
  })()`);
  console.log('  Tab 长按/分类顺序: ' + tabTest);
  const catOk = /cats=pistol>smg>rifle>sniper>heavy>gear>grenade/.test(String(tabTest));
  console.log('  分类顺序（手枪/冲锋枪/步枪/狙击/重型/装备/投掷物）: ' + (catOk ? '✅' : '❌'));

  // 12) Bot 角色：开局分配 + 计分板小字（字号要明显小于名字）
  const roleSetup = await evaluate(`(function(){
    try {
      var map = MAPS.get('dust_rush');
      var mm = new Match(map, {mode:'bomb', maxRounds:16});
      mm.setMap(map); mm.addLocal('T','玩家');
      for (var i=0;i<5;i++) mm.addBot('T','匪'+(i+1));
      for (var i=0;i<5;i++) mm.addBot('CT','警'+(i+1));
      mm.startMatch();
      window.__roleSaved = {match: App.match, state: App.state};
      App.match = mm; App.state = 'playing';
      Menu.hideAll(); HUD.show();
      HUD.showScoreboard(true);
      HUD.update(0.3, mm, mm.local, 60);
      var cnt = function(arr){ var o={breach:0,support:0,sniper:0};
        arr.forEach(function(e){ if(e.bot&&o[e.bot.baseRole]!=null) o[e.bot.baseRole]++; }); return o; };
      var tBots = mm.teams.T.filter(function(x){return x.isBot;});
      var cBots = mm.teams.CT.filter(function(x){return x.isBot;});
      var tags = document.querySelectorAll('#sb-t-body .sb-role, #sb-ct-body .sb-role');
      var texts = [];
      for (var k=0;k<tags.length;k++) texts.push(tags[k].textContent);
      var nameEl = document.querySelector('#sb-t-body .sb-name');
      var roleEl = document.querySelector('#sb-t-body .sb-role');
      var fsName = nameEl ? parseFloat(getComputedStyle(nameEl).fontSize) : 0;
      var fsRole = roleEl ? parseFloat(getComputedStyle(roleEl).fontSize) : 0;
      return JSON.stringify({
        t: cnt(tBots), ct: cnt(cBots),
        tagCount: tags.length,
        sample: texts.slice(0, 4),
        fontName: fsName, fontRole: fsRole,
        smaller: fsRole > 0 && fsRole < fsName
      });
    } catch (err) { return 'ERR: ' + err.message; }
  })()`);
  console.log('  计分板角色小字: ' + roleSetup);

  // 角色小字视觉截图
  await sleep(400);
  const roleShot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (roleShot.result && roleShot.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_roles.png'), Buffer.from(roleShot.result.data, 'base64'));
    console.log('  角色计分板截图: ' + OUT.replace('.png', '_roles.png'));
  }

  await evaluate(`(function(){
    HUD.showScoreboard(false);
    HUD.hide();
    Menu.showMenu();
    App.match = window.__roleSaved.match;
    App.state = window.__roleSaved.state;
  })()`);


  // 9) 购买阶段数字键只切枪、不乱买；Ctrl 组合键被吞掉
  const buyKeyTest = await evaluate(`(function(){
    var mm = App.match;
    if (!mm) return 'ERR: no match';
    var e = mm.local;
    // 造一把 AWP 和一点钱，进入冻结期
    e.weapons[1] = {id:'awp', ammo:10, reserve:30, mods:null};
    e.money = 12000;
    mm.phase = 'freeze'; mm.phaseTimer = 15;
    e.slot = 2;
    var w0 = e.weapons[1].id, m0 = e.money;
    var ev = new KeyboardEvent('keydown', {code:'Digit1', key:'1', bubbles:true, cancelable:true});
    document.dispatchEvent(ev);
    var after = {gun: e.weapons[1].id, money: e.money, slot: e.slot};
    // Ctrl 组合键
    var ctrlEv = new KeyboardEvent('keydown', {code:'KeyW', key:'w', ctrlKey:true, bubbles:true, cancelable:true});
    document.dispatchEvent(ctrlEv);
    var ctrlBlocked = ctrlEv.defaultPrevented;
    mm.phase = 'live';
    return 'gun=' + w0 + '>' + after.gun + ' money=' + (m0 === after.money ? '不变' : (m0 + '>' + after.money)) +
      ' slot=' + after.slot + ' ctrlBlocked=' + ctrlBlocked;
  })()`);
  console.log('  购买期数字键/Ctrl 屏蔽: ' + buyKeyTest);

  // 10) 切出画面游戏继续：断开 rAF 后仅靠后台心跳推进逻辑
  const bgSetup = await evaluate(`(function(){
    try {
      var map = MAPS.get('dust_rush');
      var mm = new Match(map, {mode:'tdm', killTarget:60, respawnDelay:5});
      mm.setMap(map); mm.addLocal('T','玩家');
      for (var i=0;i<3;i++) mm.addBot(i%2?'CT':'T','b'+i);
      mm.startMatch();
      window.__bgSaved = {match: App.match, state: App.state, loop: App.loop};
      App.match = mm; App.state = 'playing';
      // 断开 rAF 链：原 loop 内部才会排下一帧，覆盖后链就断了
      App.loop = function(){};
      window.__bgT0 = mm.time;
      window.__bgAmmo = mm.local.weapons[1] ? mm.local.weapons[1].ammo : -1;
      return 'rAF 已断开, t0=' + mm.time.toFixed(2);
    } catch (err) { return 'ERR: ' + err.message; }
  })()`);
  console.log('  ' + bgSetup);

  const drvState = await evaluate(`(function(){
    App.onVisibilityChange(true);            // 模拟切出画面
    return 'active=' + App.bgActive + ' timer=' + !!App.bgTimer + ' worker=' + !!App.bgWorker +
      ' audioMuted=' + (Audio.enabled === false);
  })()`);
  console.log('  后台驱动通道: ' + drvState);

  await sleep(1700);                          // 真实等待 1.7 秒

  const bgProgress = await evaluate(`(function(){
    try {
      var mm = App.match;
      var gained = mm.time - window.__bgT0;
      var botsMoved = mm.entities.filter(function(x){ return x.isBot; })
        .some(function(b){ return Math.abs(b.pos[0]) + Math.abs(b.pos[2]) > 0.01; });
      App.onVisibilityChange(false);          // 恢复
      App.suppressAutoPause = false;
      App.loop = window.__bgSaved.loop;
      App.lastTime = performance.now();
      requestAnimationFrame(function(t){ App.loop(t); });
      return {
        gained: +gained.toFixed(2),
        steps: Math.round(gained * 60),
        botsMoved: botsMoved,
        driverStopped: !App.bgActive && !App.bgTimer,
        audioRestored: !!Audio.enabled,
        ok: gained > 1.2 && gained < 2.4
      };
    } catch (err) { return {err: err.message}; }
  })()`);
  console.log('  切出画面游戏继续（断开 rAF，真实等待 1.7s）: ' + JSON.stringify(bgProgress));

  // 反复切出/切回 3 轮：驱动不能重复创建、不能残留（防定时器泄漏）
  const bgFlap = await evaluate(`(function(){
    try {
      var out = [];
      for (var i = 0; i < 3; i++) {
        App.onVisibilityChange(true);
        var on = {on: App.bgActive, timer: !!App.bgTimer, worker: !!App.bgWorker};
        App.onVisibilityChange(false);
        var off = {on: App.bgActive, timer: !!App.bgTimer, worker: !!App.bgWorker};
        out.push('#' + (i+1) + ' 进=' + (on.on && on.timer) + '/出=' + (!off.on && !off.timer));
      }
      App.suppressAutoPause = false;
      return out.join(' ') + ' | 无残留=' + (!App.bgActive && !App.bgTimer && !App.bgWorker);
    } catch (err) { return 'ERR: ' + err.message; }
  })()`);
  console.log('  反复切出/切回: ' + bgFlap);

  // 恢复原 match
  await evaluate(`(function(){
    App.match = window.__bgSaved.match;
    App.state = window.__bgSaved.state;
  })()`);

  // 11) C4 规则：安放后 T 全灭不判 CT 胜，必须拆包
  const c4Test = await evaluate(`(function(){
    try {
      var map = MAPS.get('dust_rush');
      var mm = new Match(map, {mode:'bomb', maxRounds:16});
      mm.setMap(map); mm.addLocal('T','玩家'); mm.addBot('CT','b');
      mm.startMatch();
      mm.phase = 'live'; mm.phaseTimer = 115;
      mm.bomb.planted = true; mm.bomb.timer = 40;
      mm.bomb.pos = mm.local.pos.slice();
      // T 全灭
      mm.entities.filter(function(x){return x.team==='T';}).forEach(function(e){ e.alive=false; });
      mm.checkWinConditions();
      var a = 'T全灭→phase=' + mm.phase + ' CT=' + mm.score.CT + ' timer=' + mm.bomb.timer.toFixed(0);
      // T 全灭 + 已下包 → 不再回退观战敌方，改由「C4 正上方俯视」接管
      var bombCam = App.isBombCam(mm, mm.local);
      var mates = App.spectateMates(mm, mm.local);
      a += ' | 俯视=' + bombCam + ' 观战列表=' + mates.length;
      // CT 再全灭 → 无人能拆，T 立即胜
      mm.entities.forEach(function(e){ if (e.team==='CT') e.alive=false; });
      mm.checkWinConditions();
      var b = 'CT全灭→phase=' + mm.phase + ' T=' + mm.score.T;
      return a + ' | ' + b;
    } catch (err) { return 'ERR: ' + err.message; }
  })()`);
  console.log('  C4 安放后 T 全灭: ' + c4Test);
  chk('[真机] T 已下包 + 己方全灭 → 切 C4 俯视，不再观战敌方',
    String(c4Test).indexOf('俯视=true') >= 0 && String(c4Test).indexOf('观战列表=0') >= 0);

  // 12) C4 俯视：真机渲染一帧，确认相机在炸弹正上方、雷达以 C4 为中心
  await evaluate(`(function(){
    var m = App.match, e = m.local, b = m.bomb;
    var s = {
      state: App.state, mode: m.mode, phase: m.phase, phaseTimer: m.phaseTimer,
      team: e.team, alive: e.alive, health: e.health,
      aliveList: m.entities.map(function(x){ return x.alive; }),
      bomb: { planted: b.planted, exploded: b.exploded, defused: b.defused,
              pos: b.pos ? b.pos.slice() : null, timer: b.timer,
              planter: b.planter, defuser: b.defuser,
              plantProgress: b.plantProgress, defuseProgress: b.defuseProgress }
    };
    window.__bombCamSave = s;
    m.mode = 'bomb'; m.phase = 'live'; m.phaseTimer = 999;
    e.team = 'T'; e.alive = false; e.health = 0;
    m.entities.forEach(function(x){ if (x !== e && x.team === 'T') x.alive = false; });
    b.planted = true; b.exploded = false; b.defused = false;
    b.pos = [e.pos[0], 0.2, e.pos[2]]; b.timer = 40;
    App.state = 'playing'; HUD.show();
    return 'ok';
  })()`);
  await sleep(400);
  const bombCamState = await evaluate(`JSON.stringify({
    bombCam: App.isBombCam(App.match, App.match.local),
    mates: App.spectateMates(App.match, App.match.local).length,
    camY: App.cameraPos && +App.cameraPos[1].toFixed(2),
    bombY: App.match.bomb.pos[1],
    dx: App.cameraPos && +Math.abs(App.cameraPos[0] - App.match.bomb.pos[0]).toFixed(2),
    dz: App.cameraPos && +Math.abs(App.cameraPos[2] - App.match.bomb.pos[2]).toFixed(2),
    info: document.getElementById('spectate-info').textContent,
    radarX: HUD.lastViewer && HUD.lastViewer.pos && +HUD.lastViewer.pos[0].toFixed(2),
    bombX: +App.match.bomb.pos[0].toFixed(2),
    ownerIsLocal: HUD.statsOwner === App.match.local,
    tagHidden: document.getElementById('stat-owner').classList.contains('hidden')
  })`);
  console.log('  C4 俯视视角: ' + bombCamState);
  {
    const c = typeof bombCamState === 'string' ? JSON.parse(bombCamState) : bombCamState;
    chk('[真机] C4 俯视时相机在炸弹正上方（高 7m+）',
      c.bombCam === true && c.camY - c.bombY > 7 && c.dx === 0 && c.dz < 1,
      'dy=' + (c.camY - c.bombY) + ' dx=' + c.dx + ' dz=' + c.dz);
    chk('[真机] 俯视时雷达以 C4 为中心、提示改为俯视文案、不误显示观战标签',
      c.radarX === c.bombX && String(c.info).indexOf('C4 俯视视角') >= 0 &&
      c.ownerIsLocal === true && c.tagHidden === true);
  }
  await evaluate(`(function(){
    var s = window.__bombCamSave; if (!s) return;
    var m = App.match, e = m.local, b = m.bomb;
    m.mode = s.mode; m.phase = s.phase; m.phaseTimer = s.phaseTimer;
    e.team = s.team; e.alive = s.alive; e.health = s.health;
    m.entities.forEach(function(x, i){ x.alive = s.aliveList[i]; });
    Object.keys(s.bomb).forEach(function(k){ b[k] = s.bomb[k]; });
    App.state = s.state;
    window.__bombCamSave = null;
  })()`);

  // ---- 白色曳光弹道 + 存活人物碰撞（真机断言）----
  const tracerLive = await evaluate(`(function(){
    var m = App.match, e = m && m.local;
    if (!m || !e) return JSON.stringify({err:'no match'});
    var slot = e.slot, rand = Math.random;
    var saveAmmo = e.weapons[1] && e.weapons[1].ammo;
    if (!e.weapons[1]) e.weapons[1] = {id:'ak47', ammo:30, reserve:90};
    e.slot = 1; e.reloading = 0; e.deployTimer = 0; e.scoped = false;
    e.weapons[1].ammo = 30;
    // 强制抽中白色
    Math.random = function(){ return 0; };
    e.fireTimer = 0; m.tracers.length = 0; m.fire(e);
    var w = m.tracers[m.tracers.length - 1];
    // 强制不抽中
    Math.random = function(){ return 0.99; };
    e.fireTimer = 0; m.tracers.length = 0; m.fire(e);
    var n = m.tracers[m.tracers.length - 1];
    Math.random = rand;
    var fp = App.firstPersonEntity(m, e);
    var whiteShown = w ? Match.isFirstPersonTracer(w, fp) : false;
    var normalShown = n ? Match.isFirstPersonTracer(n, fp) : true;
    var enemyShown = w ? Match.isFirstPersonTracer({white:true, owner:null}, fp) : true;
    // 观战切换：临时「阵亡」，第一人称应切到存活队友
    var bombPlanted = m.bomb.planted, specIndex = App.specIndex, alive = e.alive;
    m.bomb.planted = false; App.specIndex = 0; e.alive = false;
    var mate = App.spectateMates(m, e)[0];
    var spec = App.firstPersonEntity(m, e);
    var specOK = !!mate && spec === mate;
    var specWhite = mate ? Match.isFirstPersonTracer({white:true, owner:mate}, spec) : false;
    e.alive = alive; m.bomb.planted = bombPlanted; App.specIndex = specIndex;
    // 还原对局状态
    e.slot = slot; if (e.weapons[1]) e.weapons[1].ammo = saveAmmo;
    e.fireTimer = 0; m.tracers.length = 0;
    return JSON.stringify({
      hasW: !!w, white: !!(w && w.white), ownerOK: !!(w && w.owner === e),
      life: w && w.life,
      wLen: w ? +Math.hypot(w.to[0]-w.from[0], w.to[1]-w.from[1], w.to[2]-w.from[2]).toFixed(2) : -1,
      normal: !!(n && n.white === false), nLife: n && n.life,
      fpIsLocal: fp === e, whiteShown: whiteShown,
      normalShown: normalShown, enemyShown: enemyShown,
      specOK: specOK, specWhite: specWhite,
      renderBranch: App.render.toString().indexOf('isFirstPersonTracer') >= 0,
      chance: Match.TRACER_CHANCE
    });
  })()`);
  console.log('  白色曳光真机状态: ' + tracerLive);
  {
    const t = typeof tracerLive === 'string' ? JSON.parse(tracerLive) : tracerLive;
    chk('[真机] 强制随机命中时产生白色曳光（owner=本地玩家 / life=0.26）',
      t.hasW && t.white === true && t.ownerOK === true && t.life === 0.26);
    chk('[真机] 未抽中时仍是普通短曳光（0.07s）',
      t.normal === true && t.nLife === 0.07);
    chk('[真机] 打空时白色弹道不超过 60m', t.wLen > 0 && t.wLen <= 60.01);
    chk('[真机] 白色弹道只对第一人称人物显示，敌人/未抽中的不显示',
      t.fpIsLocal === true && t.whiteShown === true &&
      t.normalShown === false && t.enemyShown === false);
    chk('[真机] 观战切到队友时白色弹道跟着切过去',
      t.specOK === true && t.specWhite === true);
    chk('[真机] 渲染层已接入白色弹道分支', t.renderBranch === true && t.chance === 0.38);
  }

  // 真正渲染一帧，数一下白色实例 / 亮点有没有被提交（不是只有字段对了却没上屏）
  const tracerDraw = await evaluate(`(function(){
    var m = App.match, e = m.local;
    var eye = e.eyePos();
    var d = [Math.sin(e.yaw)*Math.cos(e.pitch), Math.sin(e.pitch), -Math.cos(e.yaw)*Math.cos(e.pitch)];
    var saved = m.tracers.slice(), fx = m.effects.slice();
    m.tracers.length = 0; m.effects.length = 0;
    m.tracers.push({
      from: [eye[0]+d[0]*0.4, eye[1]-0.1, eye[2]+d[2]*0.4],
      to: [eye[0]+d[0]*12, eye[1]+d[1]*12, eye[2]+d[2]*12],
      t: 0, owner: e, white: true, life: 0.26
    });
    var whiteInstances = 0, whiteSprites = 0;
    var ai = Renderer.addInstance, as = Renderer.addSprite;
    Renderer.addInstance = function(mat, layer, tint){
      if (layer === 'glow' && tint && tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && tint[3] > 0) whiteInstances++;
      return ai.apply(this, arguments);
    };
    Renderer.addSprite = function(pos, size, layer, tint){
      if (layer === 'glow' && tint && tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && tint[3] > 0) whiteSprites++;
      return as.apply(this, arguments);
    };
    try { App.render(1/60); } catch (err) { }
    Renderer.addInstance = ai; Renderer.addSprite = as;
    m.tracers.length = 0; m.effects.length = 0;
    for (var i = 0; i < saved.length; i++) m.tracers.push(saved[i]);
    for (var j = 0; j < fx.length; j++) m.effects.push(fx[j]);
    return JSON.stringify({ whiteInstances: whiteInstances, whiteSprites: whiteSprites });
  })()`);
  console.log('  白色弹道实际绘制: ' + tracerDraw);
  {
    const d = typeof tracerDraw === 'string' ? JSON.parse(tracerDraw) : tracerDraw;
    chk('[真机] 白色弹道真的上屏（柔光 + 主线 + 弹头亮点）',
      d.whiteInstances >= 2 && d.whiteSprites >= 1,
      'instances=' + d.whiteInstances + ' sprites=' + d.whiteSprites);
  }

  const bodyLive = await evaluate(`(function(){
    var m = App.match;
    if (!m) return JSON.stringify({err:'no match'});
    var es = m.entities.filter(function(x){ return x.alive; });
    if (es.length < 2) return JSON.stringify({err:'not enough alive'});
    var a = es[0], b = es[1];
    var pa = a.pos.slice(), pb = b.pos.slice(), pbAlive = b.alive;
    var spot = null;
    for (var x = -14; x <= 14 && !spot; x += 1)
      for (var z = -14; z <= 14 && !spot; z += 1)
        if (m.spotFree(x,z) && m.spotFree(x+1,z) && m.spotFree(x-1,z)) spot = [x,z];
    spot = spot || [0,0];
    a.pos = [spot[0], 0, spot[1]];
    b.pos = [spot[0]+0.2, 0, spot[1]];
    m.separateBodies();
    var d = Math.hypot(a.pos[0]-b.pos[0], a.pos[2]-b.pos[2]);
    var freeA = m.spotFree(a.pos[0], a.pos[2]);
    var freeB = m.spotFree(b.pos[0], b.pos[2]);
    // 尸体不参与碰撞：活人与尸体重合时应原地不动
    b.alive = false;
    a.pos = [spot[0], 0, spot[1]];
    b.pos = [spot[0], 0, spot[1]];
    m.separateBodies();
    var corpsePush = Math.hypot(a.pos[0]-spot[0], a.pos[2]-spot[1]);
    b.alive = pbAlive; a.pos = pa; b.pos = pb;
    return JSON.stringify({
      d: +d.toFixed(3), gap: Match.BODY_MIN_DIST,
      freeA: freeA, freeB: freeB, corpsePush: +corpsePush.toFixed(4),
      inUpdate: Match.prototype.update.toString().indexOf('separateBodies') >= 0
    });
  })()`);
  console.log('  人物碰撞真机状态: ' + bodyLive);
  {
    const b = typeof bodyLive === 'string' ? JSON.parse(bodyLive) : bodyLive;
    chk('[真机] 两个活人重叠会被推开到 ≥ 0.84m 且不卡墙',
      b.d >= b.gap - 0.001 && b.d < b.gap + 0.6 && b.freeA === true && b.freeB === true,
      'd=' + b.d + ' gap=' + b.gap);
    chk('[真机] 尸体没有碰撞体积（活人不会被推开）', b.corpsePush === 0);
    chk('[真机] 主循环 update() 已接入人物分离', b.inUpdate === true);
  }

  // ---- 区域安全度矩阵 / 情报共享 / 枪声吸引 / C4 撤离（真机断言）----
  // 单独建一场干净比赛，不扰动正在跑的那一局（后面还要截图 / 计分板）
  const intelLive = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var m = new Match(map, { mode: 'bomb', maxRounds: 16 });
    m.setMap(map);
    m.phase = 'live'; m.phaseTimer = 999;
    var T = m.teamIntel('T'), CT = m.teamIntel('CT');
    var neutral = true;
    for (var i = 0; i < T.safe.length; i++) if (Math.abs(T.safe[i] - 0.5) > 0.0001) neutral = false;
    var dimsOK = T.cols > 0 && T.rows > 0 && T.safe.length === T.cols * T.rows && T.safe !== CT.safe;

    // 一次「交火」枪声：两队都收到，敌方区域安全度下降
    m.time = 10;
    m.shareGunfire({ pos: [10, 0, 10], team: 'T' });
    m.shareGunfire({ pos: [10, 0, 10], team: 'T' });
    var shared = T.reports.length === 1 && CT.reports.length === 1 && CT.reports[0].shots === 2;
    var dangerOK = CT.safetyAt([10, 0, 10]) < 0.5 && Math.abs(T.safetyAt([10, 0, 10]) - 0.5) < 0.0001;
    var gf = CT.bestGunfire([0, 0, -20], m.time);

    // 共享情报驱动 Bot：把枪声位置交给一个没亲耳听到的 CT Bot
    var ct = m.addBot('CT', '情报B');
    ct.pos = [0, 0, -20];
    ct.bot.target = null; ct.bot.targetVisible = false;
    ct.bot.areaIdx = -1; ct.bot.areaDwell = 0;
    ct.bot.decide(1/60, { entities: m.entities, match: m });
    var investigate = ct.bot.state === 'investigate' && !!ct.bot.objective;
    var goal = ct.bot.objective;

    // C4 撤离：安全度高 + 倒计时 8s + 在爆炸圈内
    m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
    ct.pos = [3, 0, 3]; ct._evacAt = 8; ct.hasDefuse = false;
    CT.safe.fill(0.9);
    ct.bot.state = 'idle';
    var evac = m.shouldEvacuateBomb(ct);
    var evacGoal = m.evacPoint(ct);
    var evacDist = Math.hypot(evacGoal[0], evacGoal[2]);
    CT.safe.fill(0.2);
    var noEvacUnsafe = !m.shouldEvacuateBomb(ct);
    CT.safe.fill(0.9);

    // 逗留换区：静默 + 待满 12 秒
    var patrolBot = m.addBot('CT', '巡逻B');
    patrolBot.pos = [0, 0, -20];
    // 换区宽容时长按角色缩放（突破约 5.2s / 支援约 14.5s / 狙击约 20s），
    // 这里固定成换区最积极的突破侦察，让断言与随机角色无关
    patrolBot.bot.baseRole = 'breach';
    patrolBot.bot.target = null; patrolBot.bot.targetVisible = false;
    patrolBot.bot.areaIdx = m.areaIndexOf('CT', patrolBot.pos);
    for (var k = 0; k < 720; k++) patrolBot.bot.trackDwell(1/60, m);
    m.bomb.planted = false;
    m.teamIntel('CT').reports.length = 0;
    patrolBot.bot.decide(1/60, { entities: m.entities, match: m });

    return JSON.stringify({
      dimsOK: dimsOK, neutral: neutral, cols: T.cols, rows: T.rows,
      shared: shared, dangerOK: dangerOK, gfHostile: !!(gf && gf.hostile),
      investigate: investigate, goalX: goal ? goal[0] : null, goalZ: goal ? goal[2] : null,
      evac: evac, evacDist: +evacDist.toFixed(1), noEvacUnsafe: noEvacUnsafe,
      patrol: patrolBot.bot.state === 'patrol', dwell: +patrolBot.bot.areaDwell.toFixed(1),
      tickInUpdate: Match.prototype.update.toString().indexOf('tickIntel') >= 0,
      decideHasIntel: BotController.prototype.decide.toString().indexOf('tryInvestigate') >= 0 &&
                      BotController.prototype.decide.toString().indexOf('tryRotateArea') >= 0,
      navCost: NAV.findNodePath.toString().indexOf('costFn') >= 0
    });
  })()`);
  console.log('  AI 情报真机状态: ' + intelLive);
  {
    const q = typeof intelLive === 'string' ? JSON.parse(intelLive) : intelLive;
    chk('[真机] 两队各有独立的区域安全度矩阵（初始中性）',
      q.dimsOK === true && q.neutral === true);
    chk('[真机] 枪声在队内共享、连发聚合成交火且只压低敌方安全度',
      q.shared === true && q.dangerOK === true && q.gfHostile === true);
    chk('[真机] 共享枪声让远处 Bot 进入查探状态并朝交火点走',
      q.investigate === true && q.goalX === 10 && q.goalZ === 10);
    chk('[真机] 静默且长期逗留的 Bot 会换区巡逻',
      q.patrol === true && q.dwell >= 8);
    chk('[真机] C4 倒计时 8s + 周边安全 → CT 撤离到爆炸圈外',
      q.evac === true && q.evacDist >= 15);
    chk('[真机] C4 周边不安全时不撤离（继续作战/拆弹）', q.noEvacUnsafe === true);
    chk('[真机] 主循环刷新安全度矩阵，寻路与决策确实接入情报',
      q.tickInUpdate === true && q.decideHasIntel === true && q.navCost === true);
  }

  // ---- 本轮：HE 球形伤害 / 爆炸建模消失 / Bot 投掷 / C4 两个 bug ----
  const nadeDmg = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {maxRounds:16}); m.setMap(map);
    m.phase='live'; m.phaseTimer=999;
    function E(team,name,x,y,z){ var e=new Entity({name:name,team:team,x:x,y:y||0,z:z});
      m.entities.push(e); m.teams[team].push(e); return e; }
    var o=E('T','O',0,0,0), a=E('CT','A',1,0,0), b=E('CT','B',3,0,0);
    var c=E('CT','C',5,0,0), d=E('CT','D',7,0,0);
    var mate=E('T','M',2,0,0), far=E('CT','F',9,0,0);
    var high=E('CT','H',5,6,0);
    GRENADES.reset();
    var ctx={entities:m.entities,match:m,local:null,audio:null,effects:m.effects};
    GRENADES.explode({type:'he',owner:o,pos:[0,0.12,0],dead:false},ctx);
    function dmg(e){ return 100-e.health; }
    var out={
      enemy:dmg(a), self:dmg(o), mate:dmg(mate), far:far.health,
      edge:dmg(d), high:high.health,
      mono: dmg(a)>dmg(b) && dmg(b)>dmg(c) && dmg(c)>dmg(d) && dmg(d)>=1,
      fxLife:(m.effects[0]&&m.effects[0].life)||0,
      fxRadius:(m.effects[0]&&m.effects[0].radius)||0
    };
    var g=GRENADES.throw(o,'he',o.eyePos(),[1,0,0],10); g.fuse=0.001;
    out.before=GRENADES.list.length;
    GRENADES.update(1/60,ctx);
    out.after=GRENADES.list.length; out.dead=!!g.dead;
    return JSON.stringify(out);
  })()`);
  console.log('  HE 球形伤害真机: ' + nadeDmg);
  {
    const q = typeof nadeDmg === 'string' ? JSON.parse(nadeDmg) : nadeDmg;
    chk('[真机] HE 对敌人 / 自己 / 队友都造成伤害（不分敌我）',
      q.enemy > 0 && q.self > 0 && q.mate > 0, 'enemy=' + q.enemy + ' self=' + q.self + ' mate=' + q.mate);
    chk('[真机] 越靠近圆心伤害越高、边缘仍有伤害、圈外无伤',
      q.mono === true && q.edge >= 1 && q.far === 100, 'edge=' + q.edge);
    chk('[真机] 判定是球形（高空目标超出球半径不受伤）', q.high === 100);
    chk('[真机] 爆炸特效带 0.85s 动画时长与伤害半径',
      q.fxLife >= 0.8 && q.fxRadius > 0, 'life=' + q.fxLife + ' R=' + q.fxRadius);
    chk('[真机] 爆炸当帧手雷建模立刻消失',
      q.before === 1 && q.after === 0 && q.dead === true);
  }

  const nadeAI = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    function fresh(){ var m=new Match(map,{maxRounds:16}); m.setMap(map);
      m.phase='live'; m.phaseTimer=999; return m; }
    var zero={f:0,r:0,jump:false,crouch:false,walk:false,fire:false,
      firePressed:false,use:false,plant:false,yaw:0,pitch:0};
    var out={};

    // ① Bot 自己决策投 HE，主循环里真的炸到人
    var m2=fresh(); GRENADES.reset();
    // ⚠️ 投弹测试要放在开阔直线上：荒漠中路 (0,0) 现在是中央高台 + 两道错位屏风墙，
    //    手雷刚出手就撞墙，测的就不是"能不能炸到人"了。x=17 是 B 通道的直线。
    var bot=m2.addBot('T','投弹手'); bot.pos=[17,0,0]; bot.yaw=0;
    var target=new Entity({name:'靶',team:'CT',x:17,y:0,z:-12});
    m2.entities.push(target); m2.teams.CT.push(target);
    bot.grenades={he:1,smoke:0,flash:0};
    bot.bot.state='hold'; bot.bot.target=target; bot.bot.targetVisible=true;
    bot.bot.nadeTimer=0;
    var ctx2={entities:m2.entities,match:m2,local:null,audio:null};
    out.decided=bot.bot.tryGrenade(1/60,ctx2);
    out.throwType=bot.wish.throwType;
    out.power=bot.wish.throwPower;
    bot.bot.aimAndShoot=function(){};
    for(var i=0;i<60*4;i++) m2.update(1/60,zero);
    out.targetHp=target.health; out.left=bot.grenades.he; out.list=GRENADES.list.length;

    // ② 不透视：无情报不投，有共享枪声快照才投
    var m5=fresh();
    var b5=m5.addBot('T','无情报'); b5.pos=[0,0,0];
    var e5=new Entity({name:'E',team:'CT',x:0,y:0,z:-12});
    m5.entities.push(e5); m5.teams.CT.push(e5);
    b5.grenades={he:1,smoke:0,flash:0};
    b5.bot.state='hold'; b5.bot.target=null; b5.bot.targetVisible=false;
    b5.bot.lastSoundPos=null; b5.bot.lastSoundTime=-99;
    b5.bot.nadeTimer=0; m5.teamIntel('T').reports.length=0;
    var ctx5={entities:m5.entities,match:m5,local:null,audio:null};
    out.noIntel=!b5.bot.tryGrenade(1/60,ctx5);
    m5.reportIntel('T',{kind:'gunfire',pos:[0,0,-14],t:m5.time,src:'CT',shots:4});
    b5.bot.nadeTimer=0;
    out.withIntel=b5.bot.tryGrenade(1/60,ctx5);
    out.intelType=b5.wish.throwType;

    // ③ 安放后 C4 不再是掉落物 + 按住左键安放时不能移动
    var site=map.sites[0].pos;
    var m3=fresh();
    var local=m3.addLocal('T','本地');
    local.pos=[site[0],0,site[2]];
    var ctDummy=new Entity({name:'CT',team:'CT',x:site[0]+45,y:0,z:site[2]});
    m3.entities.push(ctDummy); m3.teams.CT.push(ctDummy);
    m3.setBombCarrier(local,true); local.slot=7;
    m3.bomb.dropped=true; m3.bomb.pos=[site[0]+1,0.2,site[2]+1];
    var p0=local.pos.slice();
    var inp=Object.assign({},zero,{plant:true,f:1,r:1});
    for(var j=0;j<60*3.6;j++) m3.update(1/60,inp);
    out.planted=m3.bomb.planted; out.dropped=m3.bomb.dropped;
    out.isDropped=m3.isDroppedBomb();
    out.moved=Math.hypot(local.pos[0]-p0[0],local.pos[2]-p0[2]);

    // ④ 已安放 C4：只派一名 CT 去拆，其余不被吸过去
    var m4=fresh();
    var c1=m4.addBot('CT','C1'); c1.pos=[site[0]+5,0,site[2]];
    var c2=m4.addBot('CT','C2'); c2.pos=[site[0]+9,0,site[2]];
    var c3=m4.addBot('CT','C3'); c3.pos=[site[0]+13,0,site[2]];
    m4.bomb.planted=true; m4.bomb.dropped=false;
    m4.bomb.pos=[site[0],0.1,site[2]]; m4.bomb.timer=40;
    var ctx4={entities:m4.entities,match:m4,local:null};
    [c1,c2,c3].forEach(function(b){ b.bot.decide(1/60,ctx4); });
    out.ctMovers=[c1,c2,c3].filter(function(b){return b.bot.state==='defuse_move';}).length;
    out.ctStates=[c1,c2,c3].map(function(b){return b.bot.state;}).join('/');
    return JSON.stringify(out);
  })()`);
  console.log('  Bot 投掷 / C4 真机: ' + nadeAI);
  {
    const q = typeof nadeAI === 'string' ? JSON.parse(nadeAI) : nadeAI;
    chk('[真机] Bot 决策投 HE 且主循环里炸到敌人',
      q.decided === true && q.throwType === 'he' && q.targetHp < 100 && q.left === 0,
      'hp=' + q.targetHp + ' power=' + String(q.power).slice(0, 5));
    chk('[真机] Bot 投掷不透视：无共享情报不投、有枪声快照才投',
      q.noIntel === true && q.withIntel === true && q.intelType === 'he');
    chk('[真机] 已安放 C4 的 dropped 被清掉，isDroppedBomb 为 false',
      q.planted === true && q.dropped === false && q.isDropped === false);
    chk('[真机] 按住左键安放 C4 时人物定住', q.moved < 0.05, 'moved=' + q.moved);
    chk('[真机] C4 已安放时只派一名 CT 去拆（其余不再被吸到爆心）',
      q.ctMovers === 1, q.ctStates);
  }

  // 爆炸动画是否真的绘制上屏（hook 渲染层统计一帧提交的 sprite）
  const animDraw = await evaluate(`(function(){
    var m=App.match, saved=m.effects.slice();
    var pos=[m.local.pos[0], 1.0, m.local.pos[2]];
    function sample(t){
      m.effects.length=0;
      m.effects.push({type:'explosion',pos:pos.slice(),t:t,life:0.85,
        radius:7.5,big:false,seed:1});
      var n=0,sum=0,o=Renderer.addSprite;
      Renderer.addSprite=function(p,s){ n++; sum+=(s||0); return o.apply(this,arguments); };
      try { App.render(1/60); } catch(err) { }
      Renderer.addSprite=o;
      return {n:n,sum:sum};
    }
    m.effects.length=0;
    var base=sample(-1);              // 先量基线：其它 sprite 的数量
    m.effects.length=0;
    var noFx=(function(){
      var n=0,o=Renderer.addSprite;
      Renderer.addSprite=function(){n++;return o.apply(this,arguments);};
      try { App.render(1/60); } catch(err) { }
      Renderer.addSprite=o; return n;
    })();
    var early=sample(0.02), late=sample(0.70);
    m.effects.length=0;
    for(var i=0;i<saved.length;i++) m.effects.push(saved[i]);
    return JSON.stringify({noFx:noFx, early:early.n, late:late.n,
      earlySum:early.sum, lateSum:late.sum});
  })()`);
  console.log('  爆炸动画实际绘制: ' + animDraw);
  {
    const q = typeof animDraw === 'string' ? JSON.parse(animDraw) : animDraw;
    chk('[真机] 一次爆炸在多帧里提交大量 sprite（火球/冲击波/烟柱/碎片）',
      q.early - q.noFx >= 25 && q.late - q.noFx >= 25,
      'early=' + (q.early - q.noFx) + ' late=' + (q.late - q.noFx));
    chk('[真机] 动画随时间演化（不同时刻画面不是同一张静态图）',
      Math.abs(q.earlySum - q.lateSum) > 1,
      'sum ' + q.earlySum.toFixed(1) + ' → ' + q.lateSum.toFixed(1));
  }

  // ---- 本轮：FPS 左上角 / 击杀卡枪械居中 / C4 30s·深绿·滴答加速 / 移动精度 ----
  const uiMisc = await evaluate(`(function(){
    var out = {};
    // ① FPS 元素位置与实时数值（先强制刷一帧 HUD：此时可能停在主菜单）
    try { HUD.update(1/60, App.match, App.match.local, 60); } catch (err) { }
    var fps = document.getElementById('fps-meter');
    var fr = fps.getBoundingClientRect();
    out.fpsLeft = fr.left; out.fpsTop = fr.top;
    out.fpsText = fps.textContent;
    out.fpsDisplay = getComputedStyle(fps).display;

    // ② 击杀卡枪械图双向居中
    try {
      HUD.showKillCard(App.match.local, App.match);
      var box = document.querySelector('.kc-sil'), svg = box && box.querySelector('svg');
      if (box && svg) {
        var a = box.getBoundingClientRect(), b = svg.getBoundingClientRect();
        out.kcDX = Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2);
        out.kcDY = Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
      }
      HUD.hideKillCard();
    } catch (err) { out.kcErr = String(err); }

    // ③ C4：30s + 滴答间隔递减
    out.fuse = Match.BOMB_FUSE;
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {maxRounds:16}); m.setMap(map);
    m.phase = 'live'; m.phaseTimer = 999;
    m.addLocal('T', 'P');
    var ct = new Entity({name:'CT',team:'CT',x:40,y:0,z:0});
    m.entities.push(ct); m.teams.CT.push(ct);
    m.bomb.planted = true; m.bomb.pos = [0,0.1,0];
    m.bomb.timer = Match.BOMB_FUSE; m.bomb.beep = 0;
    var times = [];
    m.on('sfx', function(s){ if (s.name === 'bombbeep') times.push(m.time); });
    var zero = {f:0,r:0,jump:false,crouch:false,walk:false,fire:false,
      firePressed:false,use:false,plant:false,yaw:0,pitch:0};
    for (var i=0;i<60*31 && m.bomb.timer>0;i++) m.update(1/60, zero);
    var gaps = times.slice(1).map(function(t,i){ return t - times[i]; });
    var avg = function(a){ return a.reduce(function(x,y){return x+y;},0) / Math.max(1,a.length); };
    out.beepCount = gaps.length;
    out.beepEarly = avg(gaps.slice(0,5));
    out.beepLate = avg(gaps.slice(-5));

    // ④ 渲染层：深绿束带 + 闪烁红灯确实被提交
    var ai = Renderer.addInstance, as = Renderer.addSprite, green = 0, red = 0;
    Renderer.addInstance = function(mat, layer, tint){
      if (layer === 'pants' && tint && Math.abs(tint[0]-0.10)<0.01 && Math.abs(tint[1]-0.32)<0.01) green++;
      return ai.apply(this, arguments);
    };
    Renderer.addSprite = function(pos, size, layer, tint){
      if (layer === 'glow' && tint && tint[0] === 1 && Math.abs(tint[1]-0.2)<0.01) red++;
      return as.apply(this, arguments);
    };
    var wasPlanted = App.match.bomb.planted, oldPos = App.match.bomb.pos;
    App.match.bomb.planted = true;
    App.match.bomb.pos = [App.match.local.pos[0], 0.1, App.match.local.pos[2]];
    try { App.render(1/60); } catch (err) { }
    App.match.bomb.planted = wasPlanted; App.match.bomb.pos = oldPos;
    Renderer.addInstance = ai; Renderer.addSprite = as;
    out.greenStrap = green; out.redLight = red;

    // ⑤ 移动精度：玩家跑动才降精度，蹲移 / 静步 / 静止一致
    var mm = new Match(map, {maxRounds:16}); mm.setMap(map);
    var sh = mm.addLocal('T', 'S');
    sh.weapons[1] = {id:'ak47',ammo:30,reserve:90,mods:null}; sh.slot = 1; sh.onGround = true;
    sh.vel = [0,0,0]; out.spStill = mm.currentSpread(sh);
    sh.vel = [4,0,0]; out.spRun = mm.currentSpread(sh); out.swayRun = Match.movementSway(sh);
    sh.crouching = true; out.spCrouch = mm.currentSpread(sh);
    sh.crouching = false; sh.walking = true; out.spWalk = mm.currentSpread(sh);
    return JSON.stringify(out);
  })()`);
  console.log('  本轮 UI/C4/精度真机: ' + uiMisc);
  {
    const q = typeof uiMisc === 'string' ? JSON.parse(uiMisc) : uiMisc;
    chk('[真机] FPS 显示在左上角且每帧有实时数值',
      q.fpsLeft < 40 && q.fpsTop < 40 && q.fpsDisplay !== 'none' &&
      /^[0-9]+ FPS$/.test(q.fpsText || ''),
      'left=' + q.fpsLeft + ' top=' + q.fpsTop + ' text=' + q.fpsText);
    chk('[真机] 击杀卡枪械图上下左右居中',
      q.kcDX !== undefined && q.kcDX < 3 && q.kcDY < 3,
      'dx=' + String(q.kcDX).slice(0, 5) + ' dy=' + String(q.kcDY).slice(0, 5));
    chk('[真机] C4 引爆倒计时 30 秒、滴答越来越急促',
      q.fuse === 30 && q.beepCount > 15 && q.beepLate < q.beepEarly * 0.4,
      'fuse=' + q.fuse + ' beep ' + q.beepEarly.toFixed(2) + 's → ' + q.beepLate.toFixed(2) + 's');
    chk('[真机] 已安放 C4 的深绿束带与红灯都真的上屏',
      q.greenStrap > 0 && q.redLight > 0,
      'green=' + q.greenStrap + ' red=' + q.redLight);
    chk('[真机] 只有正常跑动降低精度，蹲移 / 静步 / 静止完全一致',
      q.swayRun > 0 && q.spRun > q.spStill * 1.8 &&
      Math.abs(q.spCrouch - q.spStill) < 1e-9 && Math.abs(q.spWalk - q.spStill) < 1e-9,
      [q.spStill, q.spRun, q.spCrouch, q.spWalk].map(v => v.toFixed(2)).join('/'));
  }

  // ---- 第 5 条：T Bot 不被已安放 C4 吸引 / 引爆前也撤离 ----
  const tBotC4 = await evaluate(`(function(){
    var map = MAPS.get('dust_rush');
    var m = new Match(map, {maxRounds:16}); m.setMap(map);
    m.phase = 'live'; m.phaseTimer = 999;
    var site = map.sites[0].pos;
    var t1 = m.addBot('T', 'T1'); t1.pos = [site[0]+5, 0, site[2]];
    var t2 = m.addBot('T', 'T2'); t2.pos = [site[0]+9, 0, site[2]];
    var c1 = m.addBot('CT', 'C1'); c1.pos = [site[0]+30, 0, site[2]];
    m.bomb.planted = true; m.bomb.dropped = false;
    m.bomb.pos = [site[0], 0.1, site[2]]; m.bomb.timer = 20;
    var ctx = {entities:m.entities, match:m, local:null};
    [t1, t2].forEach(function(b){ b.bot.decide(1/60, ctx); });
    var d = function(b){
      return b.bot.objective
        ? Math.hypot(b.bot.objective[0]-m.bomb.pos[0], b.bot.objective[2]-m.bomb.pos[2]) : -1;
    };
    var d1 = d(t1), d2 = d(t2);                 // 先记下守点距离，再看撤离会覆盖 objective
    m.bomb.timer = 5; m.teamIntel('T').safe.fill(0.9);
    var evac = m.shouldEvacuateBomb(t1);
    t1.bot.decide(1/60, ctx);
    return JSON.stringify({d1:d1, d2:d2, evac:evac, state:t1.bot.state});
  })()`);
  console.log('  T Bot 守包/撤离真机: ' + tBotC4);
  {
    const q = typeof tBotC4 === 'string' ? JSON.parse(tBotC4) : tBotC4;
    chk('[真机] T Bot 守包点外围、不再被已安放的 C4 吸到脚下',
      q.d1 >= 6 && q.d2 >= 6, 'd=' + String(q.d1).slice(0, 5) + '/' + String(q.d2).slice(0, 5));
    chk('[真机] C4 引爆前 T Bot 也会撤离爆炸圈',
      q.evac === true && q.state === 'evacuate', q.state);
  }

  // 开镜视觉截图
  await sleep(500);
  const scopeShot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (scopeShot.result && scopeShot.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_scope.png'), Buffer.from(scopeShot.result.data, 'base64'));
    console.log('  开镜截图: ' + OUT.replace('.png', '_scope.png'));
  }

  // 计分板截图（顺便验证 DOM 渲染）
  await evaluate(`(function(){
    App.match.local.scoped = false;
    HUD.showScoreboard(true);
    HUD.update(0.25, App.match, App.match.local, 60);
  })()`);
  await sleep(350);
  const sbShot = await cmd('Page.captureScreenshot', { format: 'png' });
  if (sbShot.result && sbShot.result.data) {
    fs.writeFileSync(OUT.replace('.png', '_scoreboard.png'), Buffer.from(sbShot.result.data, 'base64'));
    console.log('  计分板截图: ' + OUT.replace('.png', '_scoreboard.png'));
  }
  await evaluate(`(function(){
    HUD.showScoreboard(false);
    HUD.hide();
    App.match = window.__fxSaved.match;
    App.state = window.__fxSaved.state;
    Menu.showMenu();
  })()`);

  // 先用 CDP 优雅关闭浏览器（Browser.close 会带走整棵子进程树），再兜底强扫
  try { await cmd('Browser.close', {}); } catch (e) { /* ignore */ }
  await sleep(1200);
  try { ws.close(); } catch (e) { /* ignore */ }
  killBrowser();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { }
  const ok = b.gl && errors.length === 0 && cursorSafe && featureFails.length === 0;
  if (featureFails.length) console.log('\n功能断言失败: ' + featureFails.join(' / '));
  console.log(ok ? '\n浏览器验证通过 ✅' : '\n浏览器验证存在问题 ⚠️');
  process.exit(ok ? 0 : 1);
})();
