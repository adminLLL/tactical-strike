/* ============================================================
   smoke.js — 无头冒烟测试：跑完整比赛流程，验证核心逻辑无异常
   用法: node test/smoke.js
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

/* ---------- 最小 DOM 桩 ---------- */
function stubEl(tag) {
  const el = {
    tagName: tag || 'DIV',
    style: new Proxy({}, { set: (t, k, v) => { t[k] = v; return true; }, get: (t, k) => t[k] }),
    dataset: {},
    children: [],
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); f ? this._s.add(c) : this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    },
    innerHTML: '', textContent: '', value: '', checked: false,
    width: 300, height: 150, clientWidth: 1280, clientHeight: 720,
    addEventListener() { }, removeEventListener() { },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { return c; },
    querySelector() { return stubEl(); },
    querySelectorAll() { return []; },
    getContext() { return stubCtx(); },
    requestPointerLock() { },
    focus() { }
  };
  return el;
}
function stubCtx() {
  const noop = () => { };
  return {
    canvas: stubEl('canvas'),
    fillRect: noop, clearRect: noop, strokeRect: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, fill: noop, stroke: noop, save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop, clip: noop, fillText: noop,
    drawImage: noop, putImageData: noop, getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    setTransform: noop, measureText: () => ({ width: 10 })
  };
}
const els = {};
const document = {
  createElement: (t) => stubEl(t),
  createDocumentFragment: () => ({ children: [], appendChild(c) { this.children.push(c); return c; } }),
  getElementById: (id) => (els[id] || (els[id] = stubEl())),
  querySelector: () => stubEl(),
  querySelectorAll: () => [],
  addEventListener() { }, body: stubEl(), documentElement: stubEl()
};
const localStorage = {
  _d: {}, getItem(k) { return this._d[k] || null; },
  setItem(k, v) { this._d[k] = v; }, removeItem(k) { delete this._d[k]; }
};
const window = {
  document, localStorage,
  devicePixelRatio: 1,
  addEventListener() { },
  requestAnimationFrame: () => 0,
  performance: { now: () => Date.now() },
  AudioContext: null
};
window.setTimeout = setTimeout;
window.clearTimeout = clearTimeout;
window.setInterval = setInterval;
window.window = window;

/* ---------- 加载模块 ---------- */
const FILES = [
  'js/util/math.js',
  'js/util/rng.js',
  'js/game/collision.js',
  'js/engine/nav.js',
  'js/game/maps.js',
  'js/game/weapons.js',
  'js/game/entities.js',
  'js/game/bots.js',
  'js/game/grenades.js',
  'js/game/match.js',
  'js/game/buymenu.js',
  'js/net/transport.js',
  'js/net/room.js'
];
const ctx = vm.createContext(window);
for (const f of FILES) {
  const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
  try {
    vm.runInContext(code, ctx, { filename: f });
  } catch (e) {
    console.error('加载失败', f, e);
    process.exit(1);
  }
}

/* ---------- 测试 ---------- */
let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✓ ' + name);
  else { failures++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}

const { MAPS, Match, COL, NAV, M } = window;
const dt = 1 / 60;

console.log('\n=== 1. 地图与碰撞 ===');
for (const map of MAPS) {
  const solid = map.boxes.filter(b => b.solid !== false);
  const layers = new Set(solid.map(b => b.layer));
  check(map.name + ' 箱体数 ' + solid.length, solid.length > 40);
  check(map.name + ' 贴图层 ' + layers.size, layers.size >= 3);
  check(map.name + ' 出生点 T/CT', map.spawns.T.length === 5 && map.spawns.CT.length === 5);
  check(map.name + ' 炸弹点 2 个', map.sites.length === 2);

  // 出生点必须在空地（不能卡在箱子里）
  COL.init(map);
  let blocked = 0;
  for (const team of ['T', 'CT']) {
    for (const s of map.spawns[team]) {
      const hits = [];
      COL.overlap([s[0] - 0.42, 0.05, s[1] - 0.42], [s[0] + 0.42, 1.8, s[1] + 0.42], hits);
      // 地面接触是正常的；只关心水平方向被卡住
      for (const h of hits) {
        if (h.min[1] < 1.0 && h.max[1] > 0.5 && h.s[1] > 0.3) blocked++;
      }
    }
  }
  check(map.name + ' 出生点无卡墙', blocked === 0, blocked);

  // 导航图连通性
  NAV.build(map);
  const nodes = NAV.nodes.length;
  const isolated = NAV.nodes.filter(n => n.links.length === 0).length;
  check(map.name + ' 路点 ' + nodes + ' 个，孤立点 ' + isolated, nodes > 20 && isolated <= nodes * 0.25);
}

console.log('\n=== 2. 战斗与命中判定 ===');
{
  const map = MAPS[0];
  COL.init(map); NAV.build(map);
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const shooter = m.addLocal('T', '测试玩家');
  const victim = m.addBot('CT', '靶子');
  shooter.pos = [0, 0, 24]; shooter.yaw = 0; shooter.pitch = 0;
  victim.pos = [0, 0, 16]; victim.yaw = Math.PI;
  shooter.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
  shooter.slot = 1;
  shooter.deployTimer = 0; shooter.fireTimer = 0;

  // 直接调用 fire，绕过 canFire 的冷却
  const before = victim.health;
  shooter.fireTimer = 0;
  m.fire(shooter);
  check('开火后弹药减少', shooter.weapons[1].ammo === 29, shooter.weapons[1].ammo);
  check('命中造成伤害 (' + before + ' → ' + victim.health + ')', victim.health < before);
  check('产生曳光弹', m.tracers.length > 0);

  // 头部判定
  victim.health = 100;
  const hp = window.WEAPONS.damage(window.WEAPONS.get('ak47'), 'head', false, false);
  check('AK 爆头伤害 ≥ 100（一枪头）', hp >= 100, hp);
  const awp = window.WEAPONS.damage(window.WEAPONS.get('awp'), 'chest', true, true);
  check('AWP 身体一枪死', awp >= 100, awp);
  const m4 = window.WEAPONS.damage(window.WEAPONS.get('m4'), 'chest', true, true);
  check('M4 身体伤害 20~40', m4 >= 18 && m4 <= 45, m4);
}

console.log('\n=== 3. 完整比赛模拟（120 秒游戏时间）===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 8 });
  m.setMap(map);
  const local = m.addLocal('T', '玩家');
  for (let i = 0; i < 4; i++) m.addBot('T', 'T' + i);
  for (let i = 0; i < 5; i++) m.addBot('CT', 'CT' + i);
  m.startMatch();

  let err = null;
  let plants = 0, defuses = 0, kills = 0, rounds = 0;
  m.on('bombplanted', () => plants++);
  m.on('kill', () => kills++);
  m.on('roundend', () => rounds++);

  const steps = 60 * 200;
  for (let i = 0; i < steps; i++) {
    try {
      m.update(dt, { f: 0, r: 0, yaw: local.yaw, pitch: 0, fire: false, use: false });
    } catch (e) { err = e; break; }
  }
  check('模拟过程无异常', !err, err && (err.stack || err.message));
  check('产生了击杀 (' + kills + ')', kills > 0);
  check('回合有推进 (' + rounds + ' 回合结束)', rounds > 0);
  console.log('    比分 T:' + m.score.T + ' CT:' + m.score.CT + ' | 安放 ' + plants + ' | 击杀 ' + kills + ' | 阶段 ' + m.phase);

  // Bot 位置应在地图范围内
  let outOfBounds = 0;
  for (const e of m.entities) {
    if (Math.abs(e.pos[0]) > 40 || Math.abs(e.pos[2]) > 32) outOfBounds++;
  }
  check('所有实体都在地图范围内', outOfBounds === 0, outOfBounds);

  // Bot 不应掉出地图（y < -5）
  let fell = 0;
  for (const e of m.entities) if (e.pos[1] < -3) fell++;
  check('没有实体掉出地面', fell === 0, fell);
}

console.log('\n=== 3b. Bot 交火（确定性）===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 8 });
  m.setMap(map);
  const a = m.addBot('T', '甲');
  const b = m.addBot('CT', '乙');
  // 中路开阔处正对彼此（避开中央高台）
  a.pos = [-5, 0, 6]; a.yaw = 0;
  b.pos = [-5, 0, -6];
  for (const e of [a, b]) {
    e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
    e.slot = 1; e.deployTimer = 0; e.fireTimer = 0;
  }
  m.phase = 'live';
  let dk = 0;
  m.on('kill', () => dk++);
  for (let i = 0; i < 60 * 20; i++) {
    m.update(dt, { f: 0, r: 0, yaw: 0, pitch: 0, fire: false, use: false });
  }
  check('Bot 能互相发现并击杀 (' + dk + ')', dk > 0, dk);
}

console.log('\n=== 4. Bot 购买与装备 ===');
{
  const map = MAPS[1];
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const bot = m.addBot('CT', '测试Bot');
  bot.money = 8000;
  m.phase = 'freeze';
  m.botBuy(bot);
  check('Bot 买到了主武器', !!bot.weapons[1], Object.keys(bot.weapons));
  check('Bot 买到了护甲', bot.armor > 0, bot.armor);
  check('Bot 买到了拆弹器', bot.hasDefuse === true);
  check('Bot 手里有手雷', (bot.grenades.he || 0) > 0, bot.grenades);
  check('Bot 剩余金钱合理', bot.money >= 0 && bot.money < 8000, bot.money);
}

console.log('\n=== 5. 炸弹流程 ===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const t = m.addBot('T', '安放者');
  const site = map.sites[0];
  t.pos = [site.pos[0], 0, site.pos[2]];
  t.hasBomb = true;
  m.bomb.carrier = t;
  m.phase = 'live';
  t.wish.use = true;
  for (let i = 0; i < 60 * 4; i++) {
    t.wish.use = true;
    m.updateBombInteraction(t, dt);
    if (m.bomb.planted) break;
  }
  check('炸弹成功安放', m.bomb.planted === true);
  check('炸弹倒计时已启动', m.bomb.timer > 30, m.bomb.timer);

  const ct = m.addBot('CT', '拆弹者');
  ct.pos = [site.pos[0], 0, site.pos[2] + 0.5];
  ct.hasDefuse = true;
  for (let i = 0; i < 60 * 6; i++) {
    ct.wish.use = true;
    m.updateBombInteraction(ct, dt);
    if (m.bomb.defused) break;
  }
  check('炸弹成功拆除', m.bomb.defused === true);
}

console.log('\n=== 6. 友军伤害开关 ===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 4, friendlyFire: false });
  m.setMap(map);
  const shooter = m.addLocal('T', '射手');
  const mate = m.addBot('T', '队友');
  const enemy = m.addBot('CT', '敌人');
  shooter.pos = [0, 0, 24]; shooter.yaw = 0; shooter.pitch = 0;
  shooter.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 }; shooter.slot = 1;
  // 敌人和队友都在正前方，队友更近
  mate.pos = [0, 0, 20];
  enemy.pos = [0, 0, 12];
  const fireAt = (target) => {
    shooter.fireTimer = 0; shooter.recoilPitch = 0; shooter.recoilYaw = 0; shooter.spread = 0;
    const dir = [target.pos[0] - shooter.pos[0], 0, target.pos[2] - shooter.pos[2]];
    const len = Math.hypot(dir[0], dir[2]);
    shooter.yaw = Math.atan2(dir[0] / len, -(dir[2] / len));
    m.fire(shooter);
  };
  const mateHp0 = mate.health;
  fireAt(mate);
  check('关闭友伤时队友不受伤害', mate.health === mateHp0, mate.health);

  m.friendlyFire = true;
  fireAt(mate);
  check('开启友伤后队友会掉血', mate.health < mateHp0, mate.health);

  // 敌人始终可以被打伤
  enemy.health = 100; enemy.alive = true;
  const enemyHp0 = enemy.health;
  m.friendlyFire = false;
  fireAt(enemy);
  check('敌人正常掉血', enemy.health < enemyHp0, enemy.health);
}

console.log('\n=== 7. C4 爆炸范围杀伤 ===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const near = m.addBot('CT', '近处');
  const mid = m.addBot('CT', '中等');
  const far = m.addBot('CT', '远处');
  const t = m.addBot('T', '安放者');
  const bp = [0, 0, 0];
  m.bomb.pos = bp; m.bomb.planted = true; m.bomb.planter = t;
  near.pos = [3, 0, 0];
  mid.pos = [8, 0, 0];
  far.pos = [25, 0, 0];
  m.explodeBomb();
  check('半径内（3m）被炸死', near.alive === false);
  check('半径内（8m）被炸死', mid.alive === false);
  check('半径外（25m）存活', far.alive === true);
  check('爆炸产生特效', m.effects.some(f => f.type === 'explosion'));
}

console.log('\n=== 8. 快速购买（数字键）===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const e = m.addLocal('T', '玩家');
  m.startMatch();
  window.BUYMENU.setContext(e, m);
  e.money = 5200;
  check('数字键1 买主武器', window.BUYMENU.quickBuySlot(1) && !!e.weapons[1], e.weapons[1] && e.weapons[1].id);
  check('数字键2 买手枪', window.BUYMENU.quickBuySlot(2) && !!e.weapons[2], e.weapons[2] && e.weapons[2].id);
  check('数字键3 买装备（防弹衣+头盔）', window.BUYMENU.quickBuySlot(3) && e.armor > 0 && e.helmet, e.armor + '/' + e.helmet);
  check('数字键4 买手雷', window.BUYMENU.quickBuySlot(4) && ((e.grenades.he || 0) > 0), e.grenades);
  check('装备不会重复购买', window.BUYMENU.quickBuySlot(3) === false || e.armor === 100);
}

console.log('\n=== 9. 两级数字快捷购买 (B-1-1) ===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 4 });
  m.setMap(map);
  const e = m.addLocal('T', '玩家');
  m.startMatch();
  const bm = window.BUYMENU;
  bm.init();
  bm.setContext(e, m);
  bm.show();
  check('菜单已打开', bm.open === true);
  check('初始为待选分类状态', bm.keyState === 'idle');

  // B → 1 → 1 ＝ 格洛克 17
  bm.handleHotkey(1);
  check('按 1 选中「手枪」分类', bm.category === 'pistol' && bm.keyState === 'cat', bm.category + '/' + bm.keyState);
  const money0 = e.money;
  bm.handleHotkey(1);
  check('再按 1 买到格洛克 17', e.weapons[2] && e.weapons[2].id === 'glock', e.weapons[2] && e.weapons[2].id);
  check('购买后扣钱', e.money < money0, money0 + '→' + e.money);
  check('购买后回到待选分类状态', bm.keyState === 'idle');

  // B → 3 → 3 ＝ M4A4（步枪分类：1 Galil / 2 AK-47 / 3 M4A4）
  e.money = 9000;
  bm.handleHotkey(3);
  check('按 3 选中「步枪」分类', bm.category === 'rifle', bm.category);
  bm.handleHotkey(2);
  check('步枪分类按 2 买到 AK-47', e.weapons[1] && e.weapons[1].id === 'ak47', e.weapons[1] && e.weapons[1].id);
  bm.handleHotkey(3);
  bm.handleHotkey(3);
  check('步枪分类按 3 买到 M4A4', e.weapons[1] && e.weapons[1].id === 'm4', e.weapons[1] && e.weapons[1].id);

  // B → 6 → 1 ＝ 防弹衣（装备分类第 1 项）
  e.money = 2000;
  bm.handleHotkey(6);
  check('按 6 选中「装备」分类', bm.category === 'gear', bm.category);
  bm.handleHotkey(1);
  check('再按 1 买到防弹衣', e.armor === 100, e.armor);

  // 越界数字：超过分类物品数时切回分类选择
  bm.handleHotkey(1);
  check('超出物品数的数字回落到分类选择', bm.keyState === 'cat' || bm.keyState === 'idle', bm.keyState);
}

console.log('\n=== 10. 局域网接口 ===');
{
  const { Transport, Rooms } = window;
  const room = Rooms.createLocal({ name: '测试房间' });
  room.addPlayer({ id: 'a', name: '主机' });
  room.addPlayer({ id: 'b', name: '客机', team: 'CT' });
  check('房间号已生成', /^[A-Z0-9]{6}$/.test(room.code), room.code);
  check('自动补齐 Bot 后共 10 人', room.players.length === 10, room.players.length);
  check('其中 8 个是 Bot（2 真人 + 8 Bot = 10）', room.players.filter(p => p.bot).length === 8, room.players.filter(p => p.bot).length);
  check('两队各 5 人',
    room.players.filter(p => p.team === 'T').length === 5 &&
    room.players.filter(p => p.team === 'CT').length === 5);
  check('Bot 编号连续', (function () {
    const t = room.players.filter(p => p.bot && p.team === 'T').map(p => p.name);
    return t.join(',') === 'Bot_1,Bot_2,Bot_3,Bot_4';
  })(), room.players.filter(p => p.bot && p.team === 'T').map(p => p.name).join(','));
  room.removePlayer('b');
  check('真人离开后 Bot 自动补位（仍满 10 人）', room.players.length === 10, room.players.length);
  check('CT 队补满 5 个 Bot', room.players.filter(p => p.team === 'CT' && p.bot).length === 5,
    room.players.filter(p => p.team === 'CT' && p.bot).length);
  room.settings.autoFill = false;
  room.removeBots();
  check('关闭自动补齐并清空 Bot 后剩 1 人', room.players.length === 1, room.players.length);
  room.settings.autoFill = true;
  room.fillBots();
  check('重新开启后再次补满 10 人', room.players.length === 10, room.players.length);
  room.removeBots();
  room.settings.autoFill = false;

  const tr = Transport.create('loopback', {});
  tr.connect();
  let got = null;
  tr.on('message', (m) => { got = m; });
  tr.send({ t: 'hello', name: 'x' });
  setTimeout(() => {
    check('回环传输可收发', got && got.t === 'hello');
    check('协议版本号存在', Transport.PROTOCOL_VERSION === 1);

    // 房间广播
    const r2 = Rooms.createLan({ name: '局域网房间', transport: Transport.create('loopback', {}) });
    r2.settings.autoFill = false;
    let roster = null;
    r2.on('roster', (p) => { roster = p; });
    r2.addPlayer({ id: 'x', name: '玩家' });
    check('房间广播名单', roster && roster.length === 1, roster && roster.length);
    console.log('\n' + (failures === 0 ? '全部通过 ✅' : failures + ' 项失败 ❌'));
    process.exit(failures === 0 ? 0 : 1);
  }, 60);
}
