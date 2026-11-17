/**
 * 左上角 FPS / 击杀卡枪械居中 / C4 30s·深绿·滴答加速 / 移动射击精度 —— 审计
 *
 * 跑法：node test/ui-c4-accuracy-diag.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FILES = ['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js',
  'game/maps.js', 'game/weapons.js', 'game/mods.js', 'game/entities.js',
  'game/bots.js', 'game/grenades.js', 'game/match.js'];

function load(overrides) {
  const C = {
    console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean,
    performance: { now: () => 0 },
    localStorage: {
      _d: {}, getItem(k) { return this._d[k] || null; },
      setItem(k, v) { this._d[k] = v; }, removeItem(k) { delete this._d[k]; }
    }
  };
  C.window = C; C.globalThis = C;
  C.document = {
    getElementById: () => null,
    createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, appendChild() {} }),
    addEventListener() {}, body: {}
  };
  vm.createContext(C);
  for (const f of FILES) {
    let code = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8');
    if (overrides && overrides[f]) code = overrides[f](code);
    vm.runInContext(code, C, { filename: f });
  }
  return C;
}
/** 旧版滴答公式：间隔随时间递增（越来越慢），测试必须能抓到 */
function legacyBeep(src) {
  const a = 'const rate = 0.12 + 0.88 * Math.pow(remain, 1.5);';
  if (src.indexOf(a) < 0) throw new Error('反向验证锚点失效（滴答公式）');
  return src.replace(a, 'const rate = 0.28 + (1 - remain) * 0.9;');
}
/** 旧版移动散布：蹲移 / 静步也吃满跑动惩罚 */
function legacySpread(src) {
  const a = 'if (Match.movementSway(e) > 0) s *= 1 + Math.min(1.6, e.speed() / 3.2);';
  if (src.indexOf(a) < 0) throw new Error('反向验证锚点失效（移动散布）');
  return src.replace(a, 'if (e.speed() > 0.8) s *= 1 + Math.min(1.6, e.speed() / 3.2);');
}

const C = load();
const L = load({ 'game/match.js': (s) => legacySpread(legacyBeep(s)) });
const dt = 1 / 60;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const entitiesSrc = fs.readFileSync(path.join(ROOT, 'js', 'game', 'entities.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');

function diagMap() {
  return {
    name: 'diag', env: 'dust',
    boxes: [{ p: [0, -0.5, 0], s: [80, 1, 80], layer: 'floor' }],
    spawns: { T: [[0, 0]], CT: [[30, 0]] },
    sites: [{ name: 'A', pos: [0, 0, 0], radius: 5 }], waypoints: [], lights: []
  };
}
function fresh(K) {
  const map = diagMap();
  const m = new K.Match(map, { maxRounds: 16 });
  m.setMap(map);
  m.phase = 'live'; m.phaseTimer = 999;
  return { m, map };
}
const zeroInput = { f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, plant: false, yaw: 0, pitch: 0 };

console.log('\n=== 1. 左上角 FPS ===');
{
  const seg = css.slice(css.indexOf('#fps-meter {'), css.indexOf('#fps-meter {') + 320);
  check('页面里有 fps-meter 元素', html.indexOf('id="fps-meter"') >= 0);
  check('FPS 固定在左上角（left/top，不再是 right/50%）',
    /left:\s*14px/.test(seg) && /top:\s*12px/.test(seg), seg.slice(0, 90).replace(/\s+/g, ' '));
  check('手机端也显示 FPS（不再 display:none）',
    !/body\.touch-mode #fps-meter \{ display: none/.test(css) &&
    /body\.touch-mode #fps-meter \{ display: block/.test(css));
  const hud = fs.readFileSync(path.join(ROOT, 'js', 'ui', 'hud.js'), 'utf8');
  check('HUD 每帧把当前帧数写进元素（元素名必须与 init 注册一致）',
    /el\['fps-meter'\]\.textContent = \(fps \| 0\)/.test(hud));
}

console.log('\n=== 2. 击杀卡枪械图居中 ===');
{
  const seg = css.slice(css.indexOf('.kc-sil {'), css.indexOf('.kc-info'));
  check('剪影容器用 flex 水平 + 垂直居中',
    /display:\s*flex/.test(seg) && /align-items:\s*center/.test(seg) &&
    /justify-content:\s*center/.test(seg));
  check('容器有固定视觉中心（min-height）', /min-height:\s*118px/.test(seg));
  check('SVG 等比且限高，不会撑破居中', /max-height:\s*96px/.test(seg));
}

console.log('\n=== 3. C4：30s / 深绿 / 滴答加速 ===');
{
  check('引爆常量改为 30 秒', C.Match.BOMB_FUSE === 30, String(C.Match.BOMB_FUSE));
  const { m, map } = fresh(C);
  const local = m.addLocal('T', '本地');
  local.pos = [map.sites[0].pos[0], 0, map.sites[0].pos[2]];
  m.setBombCarrier(local, true); local.slot = 7;
  for (let i = 0; i < 60 * 4; i++) {
    if (m.bomb.planted) break;
    m.updateBombInteraction(local, dt, { plant: true });
  }
  check('安放后倒计时 = 30 秒', m.bomb.planted === true && m.bomb.timer === 30,
    'timer=' + m.bomb.timer);
}
{
  // 背后 C4 的束带（原深灰近黑）与手持 C4 电路板都要是深绿；红灯不能丢
  check('背后 C4 束带改成深绿', /0\.10, 0\.32, 0\.16/.test(entitiesSrc));
  check('第一人称 C4 电路板改成深绿', /0\.10, 0\.42, 0\.22/.test(entitiesSrc));
  check('安放后的世界 C4 也有深绿束带', /R\.addInstance\(mat, 'pants', \[0\.10, 0\.32, 0\.16/.test(mainSrc));
  check('红灯闪烁层保留', /'glow', \[1, 0\.2, 0\.1, blink\]/.test(mainSrc) &&
    /'gun_metal', \[1, 0\.10 \+ blink/.test(entitiesSrc));
  check('提示文案不再写死 40 秒', html.indexOf('倒计时 40 秒') < 0 &&
    fs.readFileSync(path.join(ROOT, 'js', 'game', 'weapons.js'), 'utf8').indexOf('40 秒引爆') < 0);
}
function beepGaps(K) {
  const { m } = fresh(K);
  const local = m.addLocal('T', '本地'); local.pos = [0, 0, 0];
  const ct = new K.Entity({ name: 'CT', team: 'CT', x: 40, y: 0, z: 0 });
  m.entities.push(ct); m.teams.CT.push(ct);
  m.bomb.planted = true; m.bomb.pos = [0, 0.1, 0];
  m.bomb.timer = K.Match.BOMB_FUSE; m.bomb.beep = 0;
  const times = [];
  m.on('sfx', (s) => { if (s.name === 'bombbeep') times.push(m.time); });
  for (let i = 0; i < 60 * 31 && m.bomb.timer > 0; i++) m.update(dt, zeroInput);
  return times.slice(1).map((t, i) => t - times[i]);
}
{
  const gaps = beepGaps(C);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const early = avg(gaps.slice(0, 5)), late = avg(gaps.slice(-5));
  check('滴答声随剩余时间越来越急促（间隔递减）',
    gaps.length > 15 && late < early * 0.4,
    '前段 ' + early.toFixed(2) + 's → 后段 ' + late.toFixed(2) + 's');
  check('首声间隔约 1s、临引爆约 0.12s',
    gaps[0] > 0.9 && gaps[0] < 1.1 && gaps[gaps.length - 1] < 0.2,
    gaps[0].toFixed(2) + ' → ' + gaps[gaps.length - 1].toFixed(2));
  const legacy = beepGaps(L);
  const lEarly = avg(legacy.slice(0, 5)), lLate = avg(legacy.slice(-5));
  check('反向验证：旧公式其实是越来越慢（测试能抓到）', lLate > lEarly * 2,
    '前段 ' + lEarly.toFixed(2) + 's → 后段 ' + lLate.toFixed(2) + 's');
}

console.log('\n=== 4. 移动射击精度 ===');
{
  const { m } = fresh(C);
  const e = m.addLocal('T', '射手');
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.slot = 1; e.onGround = true;
  const setVel = (v) => { e.vel = [v, 0, 0]; };
  setVel(0);
  const still = m.currentSpread(e), stillSway = C.Match.movementSway(e);
  setVel(4.0);
  const run = m.currentSpread(e), runSway = C.Match.movementSway(e);
  e.crouching = true;
  const crouch = m.currentSpread(e), crouchSway = C.Match.movementSway(e);
  e.crouching = false; e.walking = true;
  const walk = m.currentSpread(e), walkSway = C.Match.movementSway(e);
  check('完全静止：无抖动、基础精度', stillSway === 0, 'spread=' + still.toFixed(3));
  check('正常跑动：抖动 > 0 且散布明显变大', runSway > 0 && run > still * 1.8,
    'sway=' + runSway.toFixed(2) + ' spread ' + still.toFixed(2) + ' → ' + run.toFixed(2));
  check('蹲下移动：抖动 0、精度与静止一致', crouchSway === 0 && Math.abs(crouch - still) < 1e-9,
    'spread=' + crouch.toFixed(3));
  check('Shift 缓步：抖动 0、精度与静止一致', walkSway === 0 && Math.abs(walk - still) < 1e-9,
    'spread=' + walk.toFixed(3));
  e.walking = false; e.scoped = true; e.weapon = () => ({ spread: 0.5, scope: true, cls: 'sniper' });
  setVel(0); const scopeStill = m.currentSpread(e);
  setVel(4.0); e.walking = true; const scopeWalk = m.currentSpread(e);
  check('开镜时静止 / 静步仍然瞄哪打哪', scopeStill === 0 && scopeWalk === 0,
    scopeStill + '/' + scopeWalk);
}
{
  const { m } = fresh(L);
  const e = m.addLocal('T', '射手');
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.slot = 1; e.onGround = true;
  e.vel = [0, 0, 0]; const still = m.currentSpread(e);
  e.vel = [4, 0, 0]; e.crouching = true; const crouch = m.currentSpread(e);
  check('反向验证：旧版蹲着走也会吃移动惩罚', crouch > still * 1.5,
    still.toFixed(2) + ' → ' + crouch.toFixed(2));
}
{
  // 真正开火：把散布打桩为 0，只观察跑动带来的确定性弹道偏移
  const { m } = fresh(C);
  const e = m.addLocal('T', '射手');
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.slot = 1; e.onGround = true; e.yaw = 0; e.pitch = 0;
  const origSpread = m.currentSpread;
  m.currentSpread = () => 0;
  let captured = null;
  const origCone = m.coneDir;
  m.coneDir = function (base, sp) { captured = base.slice(); return origCone.call(this, base, sp); };
  const aim = m.aimDir(e);
  // 每次都清掉后坐力，否则测到的是 recoilYaw 而不是移动摆动
  e.vel = [0, 0, 0]; e.fireTimer = 0; e.recoilYaw = 0; e.recoilPitch = 0; m.fire(e);
  const idleOff = Math.hypot(captured[0] - aim[0], captured[2] - aim[2]);
  e.vel = [4, 0, 0]; e.fireTimer = 0; e.recoilYaw = 0; e.recoilPitch = 0; m.fire(e);
  const runOff = Math.hypot(captured[0] - aim[0], captured[2] - aim[2]);
  e.vel = [4, 0, 0]; e.crouching = true; e.fireTimer = 0;
  e.recoilYaw = 0; e.recoilPitch = 0; m.fire(e);
  const crouchOff = Math.hypot(captured[0] - aim[0], captured[2] - aim[2]);
  m.currentSpread = origSpread; m.coneDir = origCone;
  check('静止开火：弹道不偏移', idleOff < 1e-9, idleOff.toFixed(6));
  check('跑动开火：弹道确实偏移', runOff > 0.001, runOff.toFixed(4));
  check('蹲移开火：弹道不偏移', crouchOff < 1e-9, crouchOff.toFixed(6));
}

console.log('\n=== 5. T Bot：不被已安放 C4 吸引 + 引爆前也撤离 ===');
function legacyBotObjective(src) {
  const a = 'this.objective = this.preferHighGround(gp) || gp;';
  if (src.indexOf(a) < 0) throw new Error('反向验证锚点失效（T 守点）');
  return src.replace(a, 'this.objective = m.bombPos ? [m.bombPos[0], 0, m.bombPos[2]] : null;');
}
function legacyEvacTeam(src) {
  const a = "if (e.team !== 'CT' && e.team !== 'T') return false;";
  if (src.indexOf(a) < 0) throw new Error('反向验证锚点失效（撤离阵营）');
  return src.replace(a, "if (e.team !== 'CT') return false;");
}
const L2 = load({ 'game/match.js': legacyEvacTeam, 'game/bots.js': legacyBotObjective });
function tPlanted(K) {
  const { m } = fresh(K);
  const t1 = m.addBot('T', 'T1'); t1.pos = [5, 0, 0];
  const t2 = m.addBot('T', 'T2'); t2.pos = [9, 0, 0];
  const c1 = m.addBot('CT', 'C1'); c1.pos = [30, 0, 0];
  m.bomb.planted = true; m.bomb.dropped = false;
  m.bomb.pos = [0, 0.1, 0]; m.bomb.timer = 20;
  const ctx = { entities: m.entities, match: m, local: null };
  [t1, t2].forEach((b) => b.bot.decide(dt, ctx));
  return { m, t1, t2, c1, ctx };
}
{
  const N = tPlanted(C);
  const d = (b) => b.bot.objective ? Math.hypot(b.bot.objective[0], b.bot.objective[2]) : -1;
  check('T Bot 的守点目标不再是 C4 脚下（距离 ≥ 6m）',
    d(N.t1) >= 6 && d(N.t2) >= 6, 'd=' + d(N.t1).toFixed(1) + '/' + d(N.t2).toFixed(1));
  check('T Bot 守点落在外围一圈（8~12m）',
    d(N.t1) <= 12 && d(N.t2) <= 12, d(N.t1).toFixed(1) + '/' + d(N.t2).toFixed(1));
  const O = tPlanted(L2);
  const od = (b) => b.bot.objective ? Math.hypot(b.bot.objective[0], b.bot.objective[2]) : -1;
  check('反向验证：旧版 T 的 objective 就是 C4 坐标（会被吸过去）',
    od(O.t1) < 1 && od(O.t2) < 1, 'd=' + od(O.t1).toFixed(2) + '/' + od(O.t2).toFixed(2));
}
{
  const N = tPlanted(C);
  N.m.bomb.timer = 5;
  N.m.teamIntel('T').safe.fill(0.9);
  N.t1.pos = [5, 0, 0];
  check('T Bot 在引爆前也撤离（爆炸不分敌我）',
    N.m.shouldEvacuateBomb(N.t1) === true);
  N.t1.bot.decide(dt, N.ctx);
  check('T Bot 决策进入撤离状态', N.t1.bot.state === 'evacuate', N.t1.bot.state);
  const O = tPlanted(L2);
  O.m.bomb.timer = 5;
  O.m.teamIntel('T').safe.fill(0.9);
  O.t1.pos = [5, 0, 0];
  check('反向验证：旧版 T 永远不会撤离', O.m.shouldEvacuateBomb(O.t1) === false);
}
{
  // 用真实地图：evacPoint() 依赖 NAV 路点，诊断地图没有 waypoints 会选不出撤离点
  const map = C.MAPS.get('dust_rush');
  const m = new C.Match(map, { maxRounds: 16 }); m.setMap(map);
  m.phase = 'live'; m.phaseTimer = 999;
  const site = map.sites[0].pos;
  const t = m.addBot('T', 'T1');
  t.pos = [site[0] + 5, 0, site[2]];
  const c = m.addBot('CT', 'C1'); c.pos = [site[0] + 30, 0, site[2]];
  m.bomb.planted = true; m.bomb.dropped = false;
  m.bomb.pos = [site[0], 0.1, site[2]]; m.bomb.timer = 8;
  m.teamIntel('T').safe.fill(0.9);
  let maxD = 5;
  for (let i = 0; i < 60 * 8 && m.bomb.timer > 0.2; i++) {
    m.update(dt, zeroInput);
    maxD = Math.max(maxD, Math.hypot(t.pos[0] - m.bomb.pos[0], t.pos[2] - m.bomb.pos[2]));
  }
  check('[主循环] T Bot 真的跑到爆炸半径外', maxD > 13, 'maxDist=' + maxD.toFixed(1) + 'm');
}

console.log('\n' + (fail === 0 ? '全部通过 ✅  (通过 ' + pass + ' 项)' : fail + ' 项失败 ❌ (通过 ' + pass + ' 项)'));
process.exit(fail === 0 ? 0 : 1);
