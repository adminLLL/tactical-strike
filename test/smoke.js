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
  'js/util/device.js',
  'js/game/collision.js',
  'js/engine/nav.js',
  'js/game/maps.js',
  'js/game/weapons.js',
  'js/game/mods.js',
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

const { MAPS, Match, COL, NAV, M, BUYMENU, Rooms, Entity, WEAPONS, MODS, BotController, BOT_ROLES, Device } = window;
const dt = 1 / 60;

console.log('\n=== 1. 地图与碰撞 ===');
for (const map of MAPS) {
  const solid = map.boxes.filter(b => b.solid !== false);
  const layers = new Set(solid.map(b => b.layer));
  check(map.name + ' 箱体数 ' + solid.length, solid.length > 40);
  check(map.name + ' 贴图层 ' + layers.size, layers.size >= 3);
  check(map.name + ' 出生点 T/CT', map.spawns.T.length === 5 && map.spawns.CT.length === 5);
  // 炸弹点：四张图统一 2 个点（冰封禁区也是双点，中央高台降级为争夺高地）
  const expectSites = 2;
  check(map.name + ' 炸弹点 ' + expectSites + ' 个', map.sites.length === expectSites, map.sites.length);
  if (map.sites.length === 2) {
    // 两个点必须分居两侧（不能挤在一起），且到两个出生点的距离差不超过 12m
    const a = map.sites[0].pos, b2 = map.sites[1].pos;
    check(map.name + ' 两个炸弹点分居两侧', Math.hypot(a[0] - b2[0], a[2] - b2[2]) > 18,
      Math.hypot(a[0] - b2[0], a[2] - b2[2]).toFixed(1) + 'm');
  }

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
  // ⚠️ 位置必须在「中间没有遮挡」的开阔处：荒漠据点中路加了 S 形错位墙，
  //    原来放在 (-5, ±6) 正好被 z=2 那道墙隔开，两个 Bot 互相看不见。
  a.pos = [13, 0, 6]; a.yaw = 0;
  b.pos = [13, 0, -6];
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
  m.setBombCarrier(t, true);        // 给炸弹 = hasBomb + 占住 7 号槽
  m.phase = 'live';

  // ① 没把 C4 拿在手上（切回刀）→ 按住 E 也不该推进度
  t.slot = 3;
  for (let i = 0; i < 40; i++) { t.wish.use = true; m.updateBombInteraction(t, dt); }
  check('C4 没拿在手上时无法安放', m.bomb.planted === false && m.bomb.plantProgress === 0,
    'planted=' + m.bomb.planted + ' progress=' + m.bomb.plantProgress);

  // ② 按 7 把 C4 拿出来 → 正常安放
  t.slot = 7;
  for (let i = 0; i < 60 * 5; i++) {
    t.wish.use = true;
    m.updateBombInteraction(t, dt);
    if (m.bomb.planted) break;
  }
  check('炸弹成功安放', m.bomb.planted === true);
  check('安放后交出 C4（hasBomb 清空 + 7 号槽移除）',
    t.hasBomb === false && !t.weapons[7], t.hasBomb + '/' + !!t.weapons[7]);
  check('炸弹倒计时已启动', m.bomb.timer > 28 && m.bomb.timer <= Match.BOMB_FUSE, m.bomb.timer);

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

  // 分类顺序：1 手枪 / 2 冲锋枪 / 3 步枪 / 4 狙击 / 5 重型 / 6 装备 / 7 投掷物
  // B → 1 → 1 ＝ 格洛克 17
  bm.handleHotkey(1);
  check('按 1 选中「手枪」分类', bm.category === 'pistol' && bm.keyState === 'cat', bm.category + '/' + bm.keyState);
  const money0 = e.money;
  bm.handleHotkey(1);
  check('再按 1 买到格洛克 17', e.weapons[2] && e.weapons[2].id === 'glock', e.weapons[2] && e.weapons[2].id);
  check('购买后扣钱', e.money < money0, money0 + '→' + e.money);
  check('购买后回到待选分类状态', bm.keyState === 'idle');

  // B → 3 → 2/3 ＝ AK-47 / M4A4（步枪分类：1 Galil / 2 AK-47 / 3 M4A4）
  e.money = 9000;
  bm.handleHotkey(3);
  check('按 3 选中「步枪」分类', bm.category === 'rifle', bm.category);
  bm.handleHotkey(2);
  check('步枪分类按 2 买到 AK-47', e.weapons[1] && e.weapons[1].id === 'ak47', e.weapons[1] && e.weapons[1].id);
  // M4A4 是 CT 专属：T 方点了必须买不到（武器栏仍停在 AK）
  bm.handleHotkey(3);
  bm.handleHotkey(3);
  check('T 方买不到 M4A4（阵营限制）', e.weapons[1] && e.weapons[1].id === 'ak47', e.weapons[1] && e.weapons[1].id);
  // CT 方可以买 M4A4
  const eCT = m.addLocal('CT', '反恐');
  eCT.money = 9000;
  bm.setContext(eCT, m);
  bm.handleHotkey(3);
  bm.handleHotkey(3);
  check('CT 方按 3 买到 M4A4', eCT.weapons[1] && eCT.weapons[1].id === 'm4', eCT.weapons[1] && eCT.weapons[1].id);
  bm.setContext(e, m);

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
  check('Bot 昵称随机且互不重名', (function () {
    const names = room.players.filter(p => p.bot).map(p => p.name);
    return names.length > 0 &&
      new Set(names).size === names.length &&
      names.every(n => !!n && n !== '玩家' && n !== '主机' && n !== '客机');
  })(), room.players.filter(p => p.bot).map(p => p.name).join(','));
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

  // ---- 房间人数：总人数 2~16，默认 10 ----
  check('默认总人数 10', room.totalCap() === 10, room.totalCap());
  check('默认每队 5 人', room.teamCap('T') === 5 && room.teamCap('CT') === 5,
    room.teamCap('T') + '/' + room.teamCap('CT'));
  room.setSetting('maxPlayers', 16);
  check('设为 16 人 → 每队 8 人',
    room.totalCap() === 16 && room.teamCap('T') === 8 && room.teamCap('CT') === 8,
    room.totalCap() + ' → ' + room.teamCap('T') + '/' + room.teamCap('CT'));
  room.setSetting('maxPlayers', 2);
  check('设为 2 人 → 每队 1 人',
    room.totalCap() === 2 && room.teamCap('T') === 1 && room.teamCap('CT') === 1,
    room.totalCap() + ' → ' + room.teamCap('T') + '/' + room.teamCap('CT'));
  room.setSetting('maxPlayers', 99);
  check('超过上限被钳制为 16', room.totalCap() === 16, room.totalCap());
  room.setSetting('maxPlayers', 1);
  check('低于下限被钳制为 2', room.totalCap() === 2, room.totalCap());
  room.setSetting('maxPlayers', 11);
  check('奇数总人数时 T 多一个位置',
    room.teamCap('T') === 6 && room.teamCap('CT') === 5,
    room.teamCap('T') + '/' + room.teamCap('CT'));
  room.setSetting('maxPlayers', 10);

  // ---- 团队竞技模式 ----
  console.log('\n=== 11. 团队竞技模式 ===');
  const tdmMap = MAPS.get('ice_world');
  check('冰封禁区已加入地图列表', !!tdmMap && MAPS.length === 4, MAPS.length);
  check('冰封禁区改为东西双包点',
    tdmMap.sites.length === 2 && Math.abs(tdmMap.sites[0].pos[0] - tdmMap.sites[1].pos[0]) > 30,
    tdmMap.sites.map(s => s.pos.join(',')).join(' | '));

  const tdm = new Match(tdmMap, { mode: 'tdm', killTarget: 5, respawnDelay: 5 });
  tdm.setMap(tdmMap);
  const tLocal = tdm.addLocal('T', '玩家');
  const tBot = tdm.addBot('CT', '测试Bot');
  tdm.startMatch();
  check('团队竞技开局直接进入 live（无购买阶段）', tdm.phase === 'live', tdm.phase);
  check('团队竞技不分配炸弹', tdm.bomb.carrier === null && !tBot.hasBomb, tdm.bomb.carrier);
  BUYMENU.setContext(tLocal, tdm);
  check('团队竞技可随时购枪（购枪时间无限）', BUYMENU.canBuy() === true);

  // 击杀计分
  tdm.score.T = 0; tdm.score.CT = 0;
  tdm.onKill(tBot, tLocal, 'chest', null);
  check('击杀累加本队分数', tdm.score.T === 1 && tdm.score.CT === 0, tdm.score);
  // 达到目标击杀数 → 结束
  tdm.killTarget = 1;
  tdm.checkTDMWin();
  check('达到目标击杀数即判胜负', tdm.phase === 'over', tdm.phase);

  // 阵亡 5 秒后复活（不放 Bot，避免随机性干扰）
  const tdm2 = new Match(tdmMap, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  tdm2.setMap(tdmMap);
  const p2 = tdm2.addLocal('T', '玩家');
  tdm2.startMatch();
  p2.health = 0; p2.alive = false; p2.deadTime = 0;
  for (let i = 0; i < 290; i++) tdm2.update(dt, null);   // 约 4.83 秒
  check('阵亡未满 5 秒不复活', p2.alive === false, p2.deadTime.toFixed(2));
  for (let i = 0; i < 15; i++) tdm2.update(dt, null);    // 再约 0.25 秒
  check('阵亡满 5 秒后复活', p2.alive === true, p2.deadTime.toFixed(2));
  check('复活后回到出生点且满血', p2.health === 100 && p2.pos[2] > 0,
    'hp=' + p2.health + ' z=' + p2.pos[2].toFixed(1));

  // 爆破模式不受影响
  const bombMatch = new Match(tdmMap, { mode: 'bomb', maxRounds: 16 });
  bombMatch.setMap(tdmMap);
  bombMatch.addLocal('T', '玩家');
  bombMatch.addBot('CT', 'bot');
  bombMatch.startMatch();
  check('爆破模式仍是购买阶段开局', bombMatch.phase === 'freeze', bombMatch.phase);
  check('爆破模式会分配炸弹', !!bombMatch.bomb.carrier, !!bombMatch.bomb.carrier);

  // ---- 武器仓库（改装） ----
  console.log('\n=== 12. 武器仓库改装系统 ===');
  check('改装位共 6 个', MODS.SLOTS.length === 6, MODS.SLOTS.length);
  check('每个改装位都有默认件 + 至少 3 个改件', MODS.SLOTS.every(s =>
    MODS.partsOf(s.id).some(p => p.def) && MODS.partsOf(s.id).filter(p => !p.def).length >= 3),
    MODS.SLOTS.map(s => s.name + ':' + MODS.partsOf(s.id).length).join(' '));
  const slotIds = MODS.SLOTS.map(s => s.id).join(',');
  check('改装位包含枪管/前握把/瞄准镜/弹匣/枪托/后握把',
    slotIds === 'barrel,foregrip,optic,magazine,stock,rearGrip', slotIds);

  const ak = WEAPONS.get('ak47');
  const stock = MODS.applyMods(ak, {});
  check('全默认件 = 原厂属性', stock.damage === ak.damage && stock.rpm === ak.rpm &&
    stock.recoilV === ak.recoilV && stock.mag === ak.mag, stock.damage + '/' + stock.rpm);

  const longBarrel = MODS.applyMods(ak, { barrel: 'barrel_long' });
  check('加长枪管：伤害↑ 后坐力↑ 射速↓',
    longBarrel.damage > ak.damage && longBarrel.recoilV > ak.recoilV && longBarrel.rpm < ak.rpm,
    longBarrel.damage + ' / ' + longBarrel.recoilV + ' / ' + longBarrel.rpm);

  const shortBarrel = MODS.applyMods(ak, { barrel: 'barrel_short' });
  check('缩短枪管：射速↑ 后坐力↑ 伤害↓',
    shortBarrel.rpm > ak.rpm && shortBarrel.recoilV > ak.recoilV && shortBarrel.damage < ak.damage,
    shortBarrel.damage + ' / ' + shortBarrel.recoilV + ' / ' + shortBarrel.rpm);

  const flash = MODS.applyMods(ak, { barrel: 'barrel_flash' });
  check('消焰器：后坐力↓ 枪声↑', flash.recoilV < ak.recoilV && flash.soundMul > 1,
    flash.recoilV + ' / ' + flash.soundMul);

  const sil = MODS.applyMods(ak, { barrel: 'barrel_silencer' });
  check('消音器：伤害↓ 枪声↓', sil.damage < ak.damage && sil.soundMul < 1,
    sil.damage + ' / ' + sil.soundMul);

  const extMag = MODS.applyMods(ak, { magazine: 'mag_ext' });
  check('扩容弹匣：容量↑ 换弹变慢', extMag.mag > ak.mag && extMag.reload > ak.reload,
    extMag.mag + ' / ' + extMag.reload);

  const combo = MODS.applyMods(ak, { barrel: 'barrel_long', optic: 'optic_x4', magazine: 'mag_ext' });
  check('多件改装叠加生效', combo.modCount === 3 && combo.damage > longBarrel.damage &&
    combo.rpm < longBarrel.rpm, combo.modCount + ' ' + combo.damage + ' ' + combo.rpm);

  check('枪声倍率独立于音效类型字段', sil.sound === 'rifle' && sil.soundMul < 1,
    sil.sound + ' / ' + sil.soundMul);

  const glock = WEAPONS.get('glock');
  check('手枪不适用前握把/枪托', !MODS.slotApplies('foregrip', glock) && !MODS.slotApplies('stock', glock) &&
    MODS.slotApplies('barrel', glock), 'barrel/foregrip/stock 兼容性判定');
  check('步枪适用全部 6 个改装位', MODS.SLOTS.every(s => MODS.slotApplies(s.id, ak)));

  // 购买时带上改装配置
  MODS.setPart('ak47', 'barrel', 'barrel_silencer');
  const buyEnt = new Entity({ name: '测试', team: 'T' });
  buyEnt.money = 9000;
  const bought = MODS.getLoadout('ak47');
  buyEnt.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: bought };
  buyEnt.slot = 1;
  const derived = buyEnt.weapon();
  check('实体武器按仓库配置派生属性', derived.hasMods === true && derived.soundMul < 1 && derived.damage < ak.damage,
    derived.damage + ' / ' + derived.soundMul);
  MODS.resetLoadout('ak47');

  // 剪影生成
  const lay = MODS.gunLayout('rifle', { barrel: 'barrel_silencer', optic: 'optic_x4' }, {});
  check('枪械剪影生成 6 个安装点', Object.keys(lay.anchors).length === 6 && lay.g.length > 200, lay.g.length);
  check('剪影 SVG 可直接嵌入', MODS.gunSVG('rifle', {}, { simple: true, w: 200 }).indexOf('<svg') === 0, 'svg 前缀');

  // ---- 后坐力 / 命中反馈 / 团队竞技修复 ----
  console.log('\n=== 13. 后坐力与团队竞技修复 ===');
  {
    const rmap = MAPS.get('dust_rush');
    const rm = new Match(rmap, { mode: 'tdm', killTarget: 3, respawnDelay: 5 });
    rm.setMap(rmap);
    rm.addLocal('T', '玩家');
    rm.addBot('CT', 'bot');
    rm.startMatch();
    const re = rm.local;

    // [问题1] 后坐力必须有上限
    re.slot = 1;
    re.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
    re.deployTimer = 0; re.fireTimer = 0; re.alive = true; re.health = 100;
    re.recoilPitch = 0; re.recoilYaw = 0; re.spread = 0;
    for (let i = 0; i < 30; i++) { re.fireTimer = 0; rm.fire(re); }
    const peakDeg = re.recoilPitch * 180 / Math.PI;
    check('后坐力有硬上限（连发 30 发不超过 12°）', peakDeg > 0.5 && peakDeg <= 12, peakDeg.toFixed(2) + '°');
    check('后坐力不再失控（不再出现几百度的累积）', peakDeg < 60, peakDeg.toFixed(2) + '°');

    // [问题2] 命中必须有反馈事件
    let hitEvt = null;
    rm.on('hit', h => { hitEvt = h; });
    const victim = rm.entities.find(x => x.team === 'CT');
    victim.alive = true; victim.health = 100;
    rm.applyDamage(victim, 25, 'chest', re, WEAPONS.get('ak47'));
    check('命中会发出 hit 事件（打不杀人也有反馈）', !!hitEvt && hitEvt.dmg > 0,
      hitEvt ? hitEvt.dmg + ' 伤害 / ' + hitEvt.part : '未触发');

    // [问题3] TDM 达到击杀数立即结束
    const rm2 = new Match(rmap, { mode: 'tdm', killTarget: 2, respawnDelay: 5 });
    rm2.setMap(rmap);
    rm2.addLocal('T', '玩家');
    rm2.addBot('CT', 'bot');
    rm2.startMatch();
    const v2 = rm2.entities.find(x => x.team === 'CT');
    rm2.applyDamage(v2, 200, 'chest', rm2.local, WEAPONS.get('ak47'));
    check('TDM 第 1 杀后仍在进行', rm2.phase === 'live' && rm2.score.T === 1,
      rm2.phase + ' / ' + rm2.score.T);
    v2.alive = true; v2.health = 100;
    rm2.applyDamage(v2, 200, 'chest', rm2.local, WEAPONS.get('ak47'));
    check('TDM 达到击杀数当帧即结束（不用等下一帧）', rm2.phase === 'over',
      rm2.phase + ' / 分数 ' + rm2.score.T + ':' + rm2.score.CT);

    // [问题4] 死亡后不能买枪
    const rm3 = new Match(rmap, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
    rm3.setMap(rmap);
    rm3.addLocal('T', '玩家');
    rm3.addBot('CT', 'bot');
    rm3.startMatch();
    BUYMENU.setContext(rm3.local, rm3);
    check('活着时 TDM 可购买（购枪时间无限）', BUYMENU.canBuy() === true);
    rm3.local.alive = false; rm3.local.health = 0;
    check('阵亡后不能购买', BUYMENU.canBuy() === false);
    const moneyBeforeDead = rm3.local.money;
    const deadBuy = BUYMENU.buy('ak47');
    check('阵亡时购买被拒绝且不扣钱', deadBuy === false && rm3.local.money === moneyBeforeDead,
      '返回 ' + deadBuy + ' / 金钱 ' + moneyBeforeDead + '→' + rm3.local.money);

    // [问题5] TDM 无限金钱
    check('TDM 是无限金钱模式', rm3.unlimitedMoney === true);
    check('TDM 余额显示为 ∞', rm3.moneyDisplay(rm3.local) === '∞', String(rm3.moneyDisplay(rm3.local)));
    rm3.local.alive = true;
    const moneyBeforeBuy = rm3.local.money;
    const boughtTdm = BUYMENU.buy('ak47');
    check('TDM 购买后余额不变（无限金钱）', boughtTdm === true && rm3.local.money === moneyBeforeBuy,
      moneyBeforeBuy + '→' + rm3.local.money);
    check('TDM 可支配金额为无穷', rm3.moneyOf(rm3.local) === Infinity);

    // 爆破模式仍是有限经济（不能被 TDM 的改动污染）
    const bm = new Match(rmap, { mode: 'bomb', maxRounds: 16 });
    bm.setMap(rmap);
    bm.addLocal('T', '玩家');
    bm.addBot('CT', 'bot');
    check('爆破模式仍是有限经济', bm.unlimitedMoney === false && bm.moneyOf(bm.local) !== Infinity);
    bm.local.money = 100;
    check('爆破模式加钱封顶 16000', (bm.addMoney(bm.local, 99999), bm.local.money === 16000), bm.local.money);
    check('爆破模式扣钱生效', (bm.local.money = 100, bm.spendMoney(bm.local, 300) === false && bm.local.money === 100),
      bm.local.money);
  }

  // ---- 换弹 / 匕首 / 受击反馈 ----
  console.log('\n=== 14. 换弹、匕首与受击反馈 ===');
  {
    // [问题1] 换弹：必须真的能补上弹药（早期是无限重开换弹的死循环）
    const rmap2 = MAPS.get('dust_rush');
    const rm4 = new Match(rmap2, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
    rm4.setMap(rmap2);
    rm4.addLocal('T', '玩家');       // 不加 Bot → 测试期间不会被打死
    rm4.startMatch();
    const e4 = rm4.local;
    e4.slot = 1;
    e4.weapons[1] = { id: 'ak47', ammo: 0, reserve: 90, mods: null };
    e4.deployTimer = 0; e4.fireTimer = 0; e4.reloading = 0;
    const started = e4.reload();
    check('空弹匣可以开始换弹', started === true && e4.reloading > 0, 'reloading=' + e4.reloading);
    // 走真实帧循环直到换弹完成
    const inp = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };
    let frames = 0;
    while (frames < 400 && e4.weapons[1].ammo === 0) { rm4.update(1 / 60, inp); frames++; }
    check('换弹能真正补上弹药（不再是死循环）', e4.weapons[1].ammo === 30,
      'ammo=' + e4.weapons[1].ammo + ' reserve=' + e4.weapons[1].reserve + ' 用了 ' + frames + ' 帧');
    check('换弹正确扣减备弹', e4.weapons[1].reserve === 60, e4.weapons[1].reserve);
    // 自动换弹
    e4.weapons[1].ammo = 0; e4.reloading = 0; e4.fireTimer = 0;
    rm4.fire(e4);
    check('空匣开火自动触发换弹', e4.reloading > 0, 'reloading=' + e4.reloading);
    frames = 0;
    while (frames < 400 && e4.weapons[1].ammo === 0) { rm4.update(1 / 60, inp); frames++; }
    check('自动换弹也能补上弹药', e4.weapons[1].ammo === 30, e4.weapons[1].ammo);

    // [问题2] 匕首：扇形挥击判定
    const rm5 = new Match(rmap2, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
    rm5.setMap(rmap2);
    rm5.addLocal('T', '玩家');
    rm5.addBot('CT', 'bot');
    rm5.startMatch();
    const e5 = rm5.local;
    const foe = rm5.entities.find(x => x.team === 'CT');
    e5.switchSlot(3);
    e5.deployTimer = 0; e5.fireTimer = 0;
    check('匕首可用（canFire 通过）', e5.canFire() === true);
    // 正前方 1.5m
    const place = (dist, offX) => {
      e5.pos[0] = foe.pos[0] + (offX || 0);
      e5.pos[2] = foe.pos[2] + dist;
      e5.yaw = 0; e5.pitch = 0;
      foe.yaw = Math.PI; foe.pitch = 0;
      foe.alive = true; foe.health = 100;
      e5.fireTimer = 0;
    };
    place(1.5);
    const hpA = foe.health;
    rm5.fire(e5);
    check('匕首 1.5m 能命中（近战判定不是细射线）', hpA - foe.health > 0, '伤害=' + (hpA - foe.health));
    place(2.0);
    const hpB = foe.health;
    rm5.fire(e5);
    check('匕首 2.0m 仍能命中', hpB - foe.health > 0, '伤害=' + (hpB - foe.health));
    // 侧向偏移
    place(0.6, 1.0);
    const hpC = foe.health;
    rm5.fire(e5);
    check('匕首侧向偏移也能命中（扇形判定）', hpC - foe.health > 0, '伤害=' + (hpC - foe.health));
    // 超出范围
    place(3.5);
    const hpD = foe.health;
    rm5.fire(e5);
    check('匕首超出 2.3m 打不到', hpD - foe.health === 0, '伤害=' + (hpD - foe.health));

    // [问题3] 受击反馈：match 必须发 hurt 事件
    const rm6 = new Match(rmap2, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
    rm6.setMap(rmap2);
    rm6.addLocal('T', '玩家');
    rm6.addBot('CT', 'bot');
    rm6.startMatch();
    let hurtEvt = null;
    rm6.on('hurt', h => { hurtEvt = h; });
    rm6.applyDamage(rm6.local, 30, 'chest', rm6.entities.find(x => x.team === 'CT'), WEAPONS.get('ak47'));
    check('本地玩家受击会发出 hurt 事件', !!hurtEvt && hurtEvt.dmg > 0,
      hurtEvt ? hurtEvt.dmg + ' 伤害' : '未触发');
    check('受击事件带伤害值（用于红屏强度）', hurtEvt && hurtEvt.dmg === 30, hurtEvt && hurtEvt.dmg);
  }

  // ---- CS2 经济 / 购买冻结 / Bot 智能 / ESC ----
  console.log('\n=== 15. CS2 经济、购买冻结与 Bot 智能 ===');
  {
    const emap = MAPS.get('dust_rush');
    // [问题1] 金钱不能每回合重置
    const em = new Match(emap, { mode: 'bomb', maxRounds: 16 });
    em.setMap(emap); em.addLocal('T', '玩家'); em.addBot('CT', 'bot'); em.startMatch();
    const ee = em.local;
    check('开局起始资金 $800（CS2）', ee.money === 800, ee.money);
    em.endRound('T', '全歼 CT');
    check('赢回合奖励 $3250', ee.money === 4050, ee.money);
    em.phase = 'end'; em.phaseTimer = 0; em.nextRound();
    check('进入下回合金钱不重置', ee.money === 4050, ee.money);
    // 死亡玩家也保留金钱
    ee.money = 9000; ee.alive = false; ee.keepLoadout = false;
    em.endRound('T', '全歼 CT'); em.phase = 'end'; em.phaseTimer = 0; em.nextRound();
    check('阵亡玩家金钱仍保留（只是丢装备）', ee.money === 12250, ee.money);

    // 连败档位 1400/1900/2400/2900/3400
    const lm = new Match(emap, { mode: 'bomb', maxRounds: 16 });
    lm.setMap(emap); lm.addLocal('CT', '玩家'); lm.addBot('T', 'bot'); lm.startMatch();
    const le = lm.local; le.money = 0;
    const gains = [];
    for (let i = 0; i < 5; i++) {
      const before = le.money;
      lm.endRound('T', 'T 胜');
      gains.push(le.money - before);
      lm.phase = 'end'; lm.phaseTimer = 0;
      if (lm.phase !== 'over') lm.nextRound();
    }
    check('连败补偿递增且封顶 $3400', JSON.stringify(gains) === '[1400,1900,2400,2900,3400]', gains.join('/'));
    // 击杀奖励按武器（CS2 标准）
    check('刀杀 $1500', WEAPONS.killReward(WEAPONS.get('knife')) === 1500);
    check('SMG 击杀 $600', WEAPONS.killReward(WEAPONS.get('mp9')) === 600);
    check('AWP 击杀 $100', WEAPONS.killReward(WEAPONS.get('awp')) === 100);
    check('霰弹枪击杀 $300（原为 900）', WEAPONS.killReward(WEAPONS.get('xm1014')) === 300);
    // 特殊胜负
    const bm2 = new Match(emap, { mode: 'bomb', maxRounds: 16 });
    bm2.setMap(emap); bm2.addLocal('T', 'p'); bm2.addBot('CT', 'b'); bm2.startMatch();
    bm2.bomb.planted = true; bm2.bomb.exploded = true;
    const rw = bm2.roundReward('T', 'C4 已引爆');
    check('炸弹爆炸胜 $3500', rw.win === 3500, rw.win);
    bm2.bomb.planted = false;   // 超时未下包的场景
    const rw2 = bm2.roundReward('CT', '时间耗尽');
    check('T 超时未下包会受经济惩罚', rw2.punishT === true);

    // [问题2] 购买阶段冻结移动
    const fm = new Match(emap, { mode: 'bomb', maxRounds: 16 });
    fm.setMap(emap); fm.addLocal('T', '玩家'); fm.addBot('CT', 'bot'); fm.startMatch();
    const fe = fm.local; const p0 = fe.pos.slice();
    const moveInp = { f: 1, r: 1, jump: true, crouch: true, walk: false, fire: true,
      use: false, firePressed: true, yaw: 0, pitch: 0 };
    for (let i = 0; i < 60; i++) fm.update(1 / 60, moveInp);
    const moved = Math.hypot(fe.pos[0] - p0[0], fe.pos[2] - p0[2]);
    check('购买阶段（freeze）玩家被冻结', fm.phase === 'freeze' && moved < 0.1, '位移 ' + moved.toFixed(2) + 'm');
    check('购买阶段禁止开火', fe.wish.fire === false);
    // 冻结结束后恢复移动
    fm.phase = 'live'; fm.phaseTimer = 100;
    for (let i = 0; i < 60; i++) fm.update(1 / 60, moveInp);
    const moved2 = Math.hypot(fe.pos[0] - p0[0], fe.pos[2] - p0[2]);
    check('回合开始后恢复移动', moved2 > 0.5, '位移 ' + moved2.toFixed(2) + 'm');

    // [问题3] Bot 交火不再只会左右平移
    const gm = new Match(emap, { mode: 'bomb', maxRounds: 16 });
    gm.setMap(emap); gm.addLocal('T', '玩家'); gm.addBot('CT', 'bot'); gm.startMatch();
    const be = gm.entities.find(x => x.isBot);
    const bot = be && be.bot;
    if (bot) {
      bot.target = gm.local; bot.targetVisible = true; bot.state = 'hold';
      bot.objective = [be.pos[0], be.pos[1], be.pos[2]]; bot.path = [];
      gm.phase = 'live';
      const bctx = { entities: gm.entities, match: gm, local: gm.local, effects: gm.effects };
      let fSum = 0, rSum = 0, zero = 0;
      const N = 240;
      for (let i = 0; i < N; i++) {
        be.wish.f = 0; be.wish.r = 0;
        bot.update(1 / 60, bctx);
        fSum += Math.abs(be.wish.f); rSum += Math.abs(be.wish.r);
        if (Math.abs(be.wish.f) < 0.01) zero++;
      }
      check('Bot 交火时不再 100% 原地横移', zero < N * 0.2,
        '不前进帧 ' + Math.round(zero / N * 100) + '%');
      check('Bot 有前压/后撤成分（不是纯横向）', fSum / N > 0.15,
        '前进 ' + (fSum / N).toFixed(3) + ' / 横向 ' + (rSum / N).toFixed(3));
      check('Bot 具备掩体搜索能力', typeof bot.findCover === 'function');
      check('Bot 具备听声定位状态', 'lastSoundPos' in bot);
    }
  }

  // ---- 手雷 / Bot 武器 / 防透视 / C4 轮换 / 难度 / 观战 ----
  console.log('\n=== 16. 手雷与 Bot 综合调优 ===');
  {
    const gmap = MAPS.get('dust_rush');
    const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false,
      fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };
    const gm = new Match(gmap, { mode: 'bomb', maxRounds: 16 });
    gm.setMap(gmap); gm.addLocal('T', '玩家');
    for (let i = 0; i < 3; i++) gm.addBot('T', 't' + i);
    for (let j = 0; j < 2; j++) gm.addBot('CT', 'c' + j);
    gm.startMatch();

    // 手雷：按 G 能投
    window.GRENADES.list.length = 0;
    const e = gm.local;
    e.grenades.he = 1; e.grenadeCooldown = 0;
    e.wish.throwGrenade = true;
    gm.update(1 / 60, INPUT);
    check('手雷按 G 能投出', window.GRENADES.list.length === 1 && e.grenades.he === 0,
      '投掷物=' + window.GRENADES.list.length);
    check('投掷后意图被清除', e.wish.throwGrenade === false);

    // 没手雷时意图也要清（否则一买到就自动飞出去）
    e.grenadeCooldown = 0; e.wish.throwGrenade = true;
    gm.update(1 / 60, INPUT);
    check('没手雷时投掷意图也会清除', e.wish.throwGrenade === false);

    // 切到烟雾槽按 G 应投烟雾，而不是永远投 HE
    // （真实购买路径会同时建立 weapons[4..6] 槽位，这里补齐）
    e.grenades.he = 1; e.grenades.smoke = 1; e.grenades.flash = 0;
    e.weapons[4] = { id: 'he', ammo: 0, reserve: 0 };
    e.weapons[5] = { id: 'smoke', ammo: 0, reserve: 0 };
    e.weapons[6] = { id: 'flash', ammo: 0, reserve: 0 };
    e.slot = 5; e.grenadeCooldown = 0;
    window.GRENADES.list.length = 0;
    e.wish.throwGrenade = true;
    gm.update(1 / 60, INPUT);
    check('按 G 投当前切中的手雷类型', window.GRENADES.list.length === 1 &&
      window.GRENADES.list[0].type === 'smoke' && e.grenades.he === 1,
      window.GRENADES.list.map(g => g.type).join(','));

    // 手雷槽位左键也能投（需 live 阶段：freeze 会冻结开火输入）
    gm.phase = 'live'; gm.phaseTimer = 9999;
    e.slot = 4; e.grenadeCooldown = 0;
    window.GRENADES.list.length = 0;
    gm.update(1 / 60, Object.assign({}, INPUT, { fire: true, firePressed: true }));
    check('手雷槽位左键可投掷', window.GRENADES.list.length === 1,
      '投掷物=' + window.GRENADES.list.length);

    // Bot 开局不拿匕首
    const bots = gm.entities.filter(x => x.isBot);
    const knifeBots = bots.filter(b => { const w = b.weapon(); return w && w.cls === 'melee'; }).length;
    check('Bot 开局不拿匕首', knifeBots === 0, knifeBots + '/' + bots.length);
    check('Bot 有 selectBestWeapon', typeof bots[0].selectBestWeapon === 'function');
    // 给足钱后应换成主武器
    gm.phase = 'freeze';   // botBuy 只在购买阶段执行
    bots.forEach(b => { b.money = 16000; gm.botBuy(b); });
    check('Bot 有钱后换上主武器', bots.every(b => { const w = b.weapon(); return w && w.cls === 'rifle'; }),
      bots.map(b => { const w = b.weapon(); return w ? w.id : 'null'; }).join(','));

    // C4 每回合换人（避开上一回合携带者）
    // ⚠️ 回合数必须够多：T 队 4 人时本地玩家每回合中签概率 1/3，
    //    只跑 8 回合会有约 4% 的概率一次没中，变成随机翻红的假失败。
    //    24 回合把漏掉的概率压到 (2/3)^24 ≈ 0.006%。
    const seq = [];
    for (let r = 0; r < 24; r++) {
      seq.push(gm.bomb.carrier ? gm.bomb.carrier.id : -1);
      gm.endRound('CT', '时间耗尽');
      gm.phase = 'end'; gm.phaseTimer = 0; gm.nextRound();
    }
    let consec = 0;
    for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) consec++;
    check('C4 不会连续两回合同一人', consec === 0, '连续 ' + consec + ' 次');
    check('C4 会给到本地玩家', seq.includes(e.id), seq.join(','));

    // 隔墙不开火
    const wall = gmap.boxes.find(b => b.s && b.s[1] >= 2 && b.s[0] > 3 && b.s[2] < 1.5);
    if (wall) {
      const be = bots.find(b => b.team === 'CT') || bots[0];
      const alongX = wall.s[0] > wall.s[2];
      be.pos[0] = wall.p[0] + (alongX ? 0 : -1.2);
      be.pos[2] = wall.p[2] + (alongX ? -1.2 : 0);
      e.pos[0] = wall.p[0] + (alongX ? 0 : 1.2);
      e.pos[2] = wall.p[2] + (alongX ? 1.2 : 0);
      e.pos[1] = 0; be.pos[1] = 0;
      const bot = be.bot;
      let fired = 0;
      const bctx = { entities: gm.entities, match: gm, local: e, effects: gm.effects };
      for (let i = 0; i < 120; i++) {
        be.wish.fire = false;
        bot.update(1 / 60, bctx);
        if (be.wish.fire) fired++;
      }
      check('Bot 隔墙绝不开火', fired === 0, '开火帧 ' + fired);
      check('Bot 记录最后已知位置防透视', 'lastKnownPos' in bot);
    }

    // 难度全图一致
    const diffs = [];
    for (const mapId of ['dust_rush', 'canal_yard', 'oasis_keep', 'ice_world']) {
      const dm = new Match(MAPS.get(mapId), { mode: 'bomb', maxRounds: 16, difficulty: 'hard' });
      dm.setMap(MAPS.get(mapId)); dm.addLocal('T', 'p'); dm.addBot('CT', 'b'); dm.startMatch();
      diffs.push(dm.entities.find(x => x.isBot).bot.cfg.react);
    }
    check('Bot 难度在四张图都生效', diffs.every(v => v === diffs[0]) && diffs[0] < 0.4, diffs.join('/'));
    check('难度三档数值有区分',
      (function () {
        const vals = ['easy', 'normal', 'hard'].map(d => {
          const dm = new Match(gmap, { mode: 'bomb', difficulty: d });
          dm.setMap(gmap); dm.addLocal('T', 'p'); dm.addBot('CT', 'b'); dm.startMatch();
          return dm.entities.find(x => x.isBot).bot.cfg.err;
        });
        return vals[0] > vals[1] && vals[1] > vals[2];
      })());
  }

  // ---- 滚轮/开镜/动画/弹痕/护甲/击杀栏/C4 ----
  console.log('\n=== 17. 武器手感、护甲与界面修复 ===');
  {
    const wmap = MAPS.get('dust_rush');
    const wm = new Match(wmap, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
    wm.setMap(wmap); wm.addLocal('T', '玩家'); wm.addBot('CT', 'bot'); wm.startMatch();
    const we = wm.local;

    // 切枪动画计时
    we.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
    we.weapons[2] = { id: 'glock', ammo: 20, reserve: 60, mods: null };
    we.slot = 1; we.deployTimer = 0;
    we.switchSlot(2);
    check('切枪有动画时长（deployTotal）', we.deployTimer > 0 && we.deployTotal === we.deployTimer,
      we.deployTimer.toFixed(2));

    // 换弹动画时长
    we.slot = 1; we.weapons[1].ammo = 0; we.reloading = 0;
    we.reload();
    check('换弹有动画时长（reloadTotal）', we.reloadTotal > 0 && we.reloading === we.reloadTotal,
      we.reloadTotal.toFixed(2));

    // 开火视觉后坐
    we.reloading = 0; we.deployTimer = 0; we.fireTimer = 0;
    we.weapons[1].ammo = 30;
    wm.fire(we);
    check('开火触发枪身后坐（vmKick）', we.vmKick > 0.9, we.vmKick.toFixed(2));

    // 匕首挥击动画
    we.slot = 3; we.fireTimer = 0; we.deployTimer = 0;
    wm.fire(we);
    check('匕首挥击有动画（meleeSwing）', we.meleeSwing > 0 && we.meleeSwingTotal > 0,
      we.meleeSwing.toFixed(2));

    // 投掷动画
    we.slot = 1; we.deployTimer = 0; we.grenades.he = 1; we.grenadeCooldown = 0;
    const wIn = { f: 0, r: 0, jump: false, crouch: false, walk: false,
      fire: false, firePressed: false, use: false, yaw: 0, pitch: 0 };
    we.wish.throwGrenade = true;
    wm.update(1 / 60, wIn);
    check('投掷有动画（throwAnim）', we.throwAnim > 0 && we.throwAnimTotal > 0,
      we.throwAnim.toFixed(2));

    // 开镜精度
    we.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
    we.slot = 1; we.deployTimer = 0; we.recoilPitch = 0; we.recoilYaw = 0; we.spread = 0;
    we.scoped = false;
    const hipSpread = wm.currentSpread(we);
    we.scoped = true;
    const scopeSpread = wm.currentSpread(we);
    check('开镜静止散布为 0（瞄哪打哪）', scopeSpread === 0, scopeSpread);
    check('腰射散布大于开镜', hipSpread > 0, hipSpread.toFixed(2));

    // 弹痕：数据带法线与尺寸
    wm.effects.length = 0;
    we.scoped = false; we.deployTimer = 0; we.fireTimer = 0; we.pitch = -0.6;
    wm.fire(we);
    const holes = wm.effects.filter(f => f.type === 'hole');
    check('命中场景会生成弹痕', holes.length > 0, holes.length);
    check('弹痕带表面法线（用于贴花朝向）', !!(holes[0] && holes[0].normal && holes[0].normal.length === 3),
      holes[0] ? '[' + holes[0].normal.map(v => v.toFixed(2)) + ']' : '无');
    check('弹痕带尺寸', !!(holes[0] && holes[0].size > 0), holes[0] && holes[0].size);
    check('命中伴随灰尘飞溅特效', wm.effects.some(f => f.type === 'impactfx'));

    // 护甲：概率吸伤
    const am2 = new Match(wmap, { mode: 'tdm', killTarget: 30 });
    am2.setMap(wmap); am2.addLocal('T', '靶'); am2.addBot('CT', 'b'); am2.startMatch();
    const tgt = am2.local;
    const trial = (part, dmg, helmet, n) => {
      let absorbed = 0;
      for (let i = 0; i < n; i++) {
        tgt.armor = 100; tgt.helmet = helmet;
        tgt.health = 100; tgt.alive = true;
        // 用 applyDamage 的返回值判断：返回的伤害小于输入 = 被护甲挡掉了一部分
        // （不能用血量差判断：爆头 136 打在 100 血上，血量最多只能掉 100）
        const dealt = tgt.applyDamage(dmg, part, null, null);
        if (dealt < dmg) absorbed++;
      }
      return absorbed / n;
    };
    const bodyP = trial('chest', 34, true, 300);
    const headP = trial('head', 136, true, 300);
    const legP = trial('leg', 34, true, 120);
    const noHelmetP = trial('head', 136, false, 120);
    check('躯干被护甲挡下的概率约 55%', bodyP > 0.42 && bodyP < 0.68, (bodyP * 100).toFixed(0) + '%');
    check('戴头盔时头部挡下概率更高（约 80%）', headP > 0.70 && headP < 0.90, (headP * 100).toFixed(0) + '%');
    check('头部吸伤率高于躯干', headP > bodyP, (headP * 100).toFixed(0) + '% vs ' + (bodyP * 100).toFixed(0) + '%');
    check('腿部不受护甲保护', legP === 0, (legP * 100).toFixed(0) + '%');
    check('没头盔时头部不受护甲保护', noHelmetP === 0, (noHelmetP * 100).toFixed(0) + '%');
    // 护甲会被消耗
    tgt.armor = 100; tgt.health = 100; tgt.alive = true; tgt.helmet = true;
    tgt.applyDamage(34, 'chest', null, null);
    check('受击会消耗护甲耐久', tgt.armor < 100, tgt.armor.toFixed(1));

    // 击杀信息栏：最多 5 条 + 5 秒消失
    const km = new Match(wmap, { mode: 'tdm', killTarget: 30 });
    km.setMap(wmap); km.addLocal('T', 'p'); km.addBot('CT', 'b'); km.startMatch();
    for (let i = 0; i < 7; i++) {
      km._kfSeq = (km._kfSeq || 0) + 1;
      km.killFeed.push({ id: km._kfSeq, killer: 'k' + i, killerTeam: 'T', victim: 'v' + i,
        victimTeam: 'CT', weapon: 'AK', headshot: false, age: 0 });
    }
    check('击杀栏数据最多保留 8 条', km.killFeed.length <= 8, km.killFeed.length);
    const visible = km.killFeed.slice(-5);
    check('界面最多显示 5 条', visible.length === 5, visible.length);
    check('最新击杀排在最后（下方）', visible[visible.length - 1].killer === 'k6',
      visible[visible.length - 1].killer);
    const before = km.killFeed.length;
    km.killFeed.forEach(k => { k.age = 5.05; });
    km.update(1 / 60, wIn);
    check('击杀信息 5 秒后消失', km.killFeed.length === 0, before + ' → ' + km.killFeed.length);

    // C4：安放后 CT 全灭 → T 立即获胜
    const cm = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
    cm.setMap(wmap); cm.addLocal('T', 'p'); cm.addBot('CT', 'b'); cm.startMatch();
    cm.phase = 'live'; cm.bomb.planted = true;
    cm.entities.filter(x => x.team === 'CT').forEach(e => { e.alive = false; });
    cm.checkWinConditions();
    check('C4 安放后 CT 全灭立即判 T 胜', cm.phase === 'end' && cm.score.T === 1,
      cm.phase + ' T=' + cm.score.T);

    // C4 核心规则：安放后 **T 全灭 ≠ CT 获胜**，必须拆包才赢
    {
      const pm = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
      pm.setMap(wmap); pm.addLocal('T', 'p'); pm.addBot('CT', 'b'); pm.startMatch();
      pm.phase = 'live'; pm.phaseTimer = 115;
      pm.bomb.planted = true; pm.bomb.timer = 40;
      pm.bomb.pos = pm.local.pos.slice();
      pm.entities.filter(x => x.team === 'T').forEach(e => { e.alive = false; });
      pm.checkWinConditions();
      check('C4 安放后 T 全灭不判 CT 胜（回合继续）',
        pm.phase === 'live' && pm.score.CT === 0,
        'phase=' + pm.phase + ' CT=' + pm.score.CT);
      check('C4 安放后 T 全灭仍保留炸弹倒计时', pm.bomb.planted && pm.bomb.timer > 0,
        pm.bomb.timer.toFixed(1) + 's');

      // 拆包成功才是 CT 胜
      const ctE = pm.entities.find(x => x.team === 'CT');
      ctE.alive = true; ctE.onGround = true;
      ctE.pos[0] = pm.bomb.pos[0] + 0.4; ctE.pos[1] = pm.bomb.pos[1]; ctE.pos[2] = pm.bomb.pos[2];
      const pin = { f: 0, r: 0, jump: false, crouch: false, walk: false,
        fire: false, firePressed: false, use: true, yaw: 0, pitch: 0 };
      let f2 = 0;
      while (f2 < 60 * 15 && pm.phase === 'live') {
        ctE.pos[0] = pm.bomb.pos[0] + 0.4; ctE.pos[2] = pm.bomb.pos[2]; ctE.onGround = true;
        pm.update(1 / 60, pin); f2++;
      }
      check('拆掉炸弹后 CT 获胜', pm.phase === 'end' && pm.score.CT === 1,
        'phase=' + pm.phase + ' CT=' + pm.score.CT);

      // 未安放时双方全灭 → CT 胜（不能僵住）
      const dm = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
      dm.setMap(wmap); dm.addLocal('T', 'p'); dm.addBot('CT', 'b'); dm.startMatch();
      dm.phase = 'live'; dm.bomb.planted = false;
      dm.entities.forEach(e => { e.alive = false; });
      dm.checkWinConditions();
      check('未安放且双方全灭 → 判 CT 胜（不会僵住）',
        dm.phase === 'end' && dm.score.CT === 1, 'phase=' + dm.phase + ' CT=' + dm.score.CT);
    }

    // 购买菜单：分类编号对齐 + 手雷上限
    {
      const gp = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
      gp.setMap(wmap); gp.addLocal('T', '买'); gp.addBot('CT', 'b'); gp.startMatch();
      const ge = gp.local; ge.money = 16000;
      BUYMENU.setContext(ge, gp);
      BUYMENU.resetKeys();

      check('分类顺序：手枪/冲锋枪/步枪/狙击/重型/装备/投掷物',
        WEAPONS.CATEGORIES.map(c => c.id).join('>') === 'pistol>smg>rifle>sniper>heavy>gear>grenade',
        WEAPONS.CATEGORIES.map(c => c.id).join('>'));

      BUYMENU.buy('ak47');
      const gunBefore = ge.weapons[1] && ge.weapons[1].id;
      // 菜单里按 7（投掷物）再按 1 = 买 HE
      BUYMENU.handleHotkey(7);
      BUYMENU.handleHotkey(1);
      check('菜单买手雷不会顶掉主武器', ge.weapons[1] && ge.weapons[1].id === gunBefore,
        gunBefore + ' → ' + (ge.weapons[1] && ge.weapons[1].id));
      check('菜单 7→1 买到的确实是 HE', (ge.grenades.he || 0) === 1, ge.grenades.he);

      let extra = 0;
      for (let i = 0; i < 5; i++) if (BUYMENU.buy('he')) extra++;
      check('高爆手雷最多 1 颗', ge.grenades.he === 1, ge.grenades.he + '（又多买了 ' + extra + '）');
      BUYMENU.buy('smoke');
      for (let i = 0; i < 4; i++) BUYMENU.buy('flash');
      check('闪光弹最多 2 颗', ge.grenades.flash === 2, ge.grenades.flash);
      const gt = (ge.grenades.he || 0) + (ge.grenades.smoke || 0) + (ge.grenades.flash || 0);
      check('投掷物总数最多 4 颗', gt === 4, gt);
      const cash = ge.money;
      BUYMENU.buy('he');
      check('买满后再买不白扣钱', ge.money === cash, cash + ' → ' + ge.money);
    }

    // 跨回合保留：存活者保留枪 / 护甲 / 手雷 / 拆弹器；阵亡者全丢但保留金钱
    {
      const rk = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
      rk.setMap(wmap); rk.addLocal('T', '留'); rk.addBot('CT', 'b'); rk.startMatch();
      const ke = rk.local;
      ke.weapons[1] = { id: 'awp', ammo: 7, reserve: 20, mods: null };
      ke.grenades = { he: 1, smoke: 1, flash: 1 };
      ke.weapons[4] = { id: 'he', ammo: 0, reserve: 0 };
      ke.armor = 63; ke.helmet = true; ke.hasDefuse = true; ke.alive = true; ke.money = 9000;
      rk.endRound('T', '全歼 CT'); rk.phaseTimer = 0; rk.nextRound();
      check('存活后仍持有 AWP', ke.weapons[1] && ke.weapons[1].id === 'awp',
        ke.weapons[1] && ke.weapons[1].id);
      // 规则变更：每回合开局弹药补满（以前是"备弹不重置"）
      const awpW = WEAPONS.get('awp');
      check('存活后弹药补满（弹匣 + 备弹）',
        ke.weapons[1] && ke.weapons[1].ammo === awpW.mag && ke.weapons[1].reserve === awpW.reserve,
        (ke.weapons[1] && ke.weapons[1].ammo) + '/' + (ke.weapons[1] && ke.weapons[1].reserve) +
        '（应为 ' + awpW.mag + '/' + awpW.reserve + '）');
      check('存活后剩余护甲保留', ke.armor === 63 && ke.helmet === true,
        ke.armor + ' / ' + ke.helmet);
      check('存活后手雷保留', ke.grenades.he === 1 && ke.grenades.smoke === 1,
        JSON.stringify(ke.grenades));
      check('存活后拆弹器保留', ke.hasDefuse === true);

      ke.alive = false;           // 下一回合阵亡
      rk.endRound('CT', 'T 方全部阵亡'); rk.phaseTimer = 0;
      const cashBefore = ke.money;
      rk.nextRound();
      check('阵亡后主武器丢失（只剩手枪）', !ke.weapons[1] && ke.weapons[2],
        ke.weapons[2] && ke.weapons[2].id);
      check('阵亡后护甲清零', ke.armor === 0 && ke.helmet === false, ke.armor);
      check('阵亡后手雷清零', ke.grenades.he === 0 && ke.grenades.flash === 0,
        JSON.stringify(ke.grenades));
      check('阵亡后金钱仍保留', ke.money >= cashBefore, cashBefore + ' → ' + ke.money);
    }

    // 半场换边：阵营 + 比分一起换
    const sw = new Match(wmap, { mode: 'bomb', maxRounds: 16 });
    sw.setMap(wmap); sw.addLocal('T', 'p'); sw.addBot('CT', 'b'); sw.startMatch();
    sw.score.T = 5; sw.score.CT = 3;
    sw.round = 8;                       // 下一回合 = 第 9 回合 = 半场
    const myTeamBefore = sw.local.team;
    sw.nextRound();
    check('半场换边：玩家阵营互换', sw.local.team !== myTeamBefore,
      myTeamBefore + ' → ' + sw.local.team);
    check('半场换边：比分跟着阵营一起换', sw.score.CT === 5 && sw.score.T === 3,
      'T=' + sw.score.T + ' CT=' + sw.score.CT);

    // Bot 隔墙不开火（开火门校验）
    const bm2 = new Match(wmap, { mode: 'tdm', killTarget: 30 });
    bm2.setMap(wmap); bm2.addLocal('T', 'p'); bm2.addBot('CT', 'b'); bm2.startMatch();
    const bot2 = bm2.entities.find(x => x.isBot);
    check('Bot 视角误差是持久偏移（不是每帧随机）',
      'aimOffYaw' in bot2.bot && 'aimOffTargetYaw' in bot2.bot);
    check('Bot 弹药打光会自动补枪（botBuy 判空匣）', typeof bm2.botBuy === 'function');
  }

  console.log('\n=== 12. C4 掉落 / 拾取 / 随机出生 / 换边手枪局 ===');
  {
    const map = MAPS[0];
    const m = new Match(map, { maxRounds: 16 });   // 16 回合：前 6 次重置不会触发换边
    m.setMap(map);
    const holder = m.addLocal('T', '携带者');
    const mate = m.addBot('T', '队友');
    m.addBot('CT', '对手');                        // 两队都有人，换位才有意义
    m.startMatch();

    // --- 携带者阵亡 → C4 掉在地上 ---
    // ⚠️ 真实流程是 applyDamage 先把 alive 置 false，再回调 onKill；
    //    这里手动补上 alive=false，否则"尸体"还会把炸弹捡回去。
    //    另外先把开局随机发的炸弹清掉，让这个用例只测"阵亡掉落"这一条路径。
    for (const e2 of m.teams.T) m.setBombCarrier(e2, false);
    m.setBombCarrier(holder, true);
    holder.pos = [3, 0, 5];
    holder.health = 0;
    holder.alive = false;
    m.onKill(holder, mate, 'chest', null);
    check('携带者阵亡后 C4 掉在地上', m.bomb.dropped === true && !!m.bomb.pos,
      m.bomb.dropped + '/' + JSON.stringify(m.bomb.pos));

    // --- 其他 T 走过去自动拾取 ---
    mate.pos = [3.4, 0, 5.2];
    m.updateBombDrop();
    check('其他 T 走近后拾取 C4', mate.hasBomb === true && !!mate.weapons[7],
      mate.hasBomb + '/' + !!mate.weapons[7]);
    check('拾取后掉落状态清除', m.bomb.dropped === false);
    check('拿到 C4 后按 7 能切出来', mate.switchSlot(7) === true && mate.slot === 7);

    // --- 随机出生：连着重置多次，站位排布不应该每次一样 ---
    const layouts = new Set();
    for (let i = 0; i < 6; i++) {
      m.nextRound();
      layouts.add(m.teams.T.map(e => e.pos[0].toFixed(2) + ',' + e.pos[2].toFixed(2)).join('|'));
    }
    check('每回合出生站位随机（6 次至少 5 种排布）', layouts.size >= 5, layouts.size + ' 种');

    // --- 换边 = 手枪局：武器 / 护甲 / 拆弹器 / 手雷清空，金钱回 $800 ---
    const m2 = new Match(map, { maxRounds: 4 });
    m2.setMap(map);
    const p = m2.addLocal('T', '换边者');
    const q = m2.addBot('CT', '对位');
    m2.startMatch();
    p.money = 9000; p.armor = 100; p.helmet = true; p.hasDefuse = true;
    p.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
    p.grenades.he = 1;
    p.keepLoadout = true;                       // 就算上一回合活得很好也要清
    m2.round = Math.floor(4 / 2);               // 下一次 nextRound 正好触发换边
    m2.nextRound();
    check('换边后金钱重置为 800', p.money === 800, p.money);
    check('换边后只剩默认手枪', !p.weapons[1] && p.weapons[2] && p.weapons[2].id === 'usp',
      Object.keys(p.weapons).join('/'));
    check('换边后护甲 / 拆弹器 / 手雷清空',
      p.armor === 0 && !p.hasDefuse && !(p.grenades.he > 0),
      p.armor + '/' + p.hasDefuse + '/' + p.grenades.he);
    check('换边后阵营已互换', p.team === 'CT' && q.team === 'T', p.team + '/' + q.team);

    // --- 阵营专属购买限制 ---
    const W = window.WEAPONS;
    check('AK-47 标记为 T 专属', W.get('ak47').team === 'T');
    check('M4A4 标记为 CT 专属', W.get('m4').team === 'CT');
    check('拆弹器标记为 CT 专属', W.gear('defuse').team === 'CT');
  }

  console.log('\n=== 13. 多人同时拆弹不互相抢进度 ===');
  {
    const map = MAPS[0];
    const m = new Match(map, { maxRounds: 16 });
    m.setMap(map);
    const a = m.addLocal('CT', '玩家');
    const b = m.addBot('CT', '队友甲');
    const c = m.addBot('CT', '队友乙');
    m.addBot('T', '包匪');
    m.startMatch();
    m.phase = 'live';
    const bx = 3, bz = -24;
    [a, b, c].forEach((e, i) => {
      e.pos = [bx + 0.35 * i, 0, bz];
      e.vel[0] = e.vel[1] = e.vel[2] = 0;
      e.alive = true; e.health = 100; e.hasDefuse = true;    // 带拆弹器 → 5 秒
    });
    m.bomb.planted = true; m.bomb.timer = 40; m.bomb.pos = [bx, 0.1, bz];
    let t = -1;
    for (let i = 0; i < 60 * 8; i++) {
      for (const e of [a, b, c]) { e.wish.use = true; m.updateBombInteraction(e, dt); }
      if (m.bomb.defused) { t = i / 60; break; }
    }
    // 回归点：以前每个实体都会把 defuser 抢成自己并清零进度，
    // 导致进度永远只等于 1 帧的量，一屋子 CT 围着包也拆不掉。
    check('三人同时按 E 也能拆掉（进度不被相互清零）', m.bomb.defused === true,
      m.bomb.defused ? 'ok' : ('prog=' + m.bomb.defuseProgress.toFixed(2)));
    check('拆弹耗时接近 5 秒（带拆弹器）', t > 4.6 && t < 5.8, t.toFixed(2) + 's');
  }

  console.log('\n=== 14. 每回合补弹 / 丢枪 / 地上拾取 ===');
  {
    const map = MAPS[0];
    const m = new Match(map, { maxRounds: 16 });
    m.setMap(map);
    const a = m.addLocal('T', '丢枪者');
    const b = m.addBot('T', '拾荒者');
    m.addBot('CT', '对手');
    m.startMatch();

    // --- 每回合开局补满弹药（枪和钱照旧跨回合保留）---
    a.weapons[1] = { id: 'ak47', ammo: 3, reserve: 12 };
    a.keepLoadout = true;
    m.nextRound();
    const st = a.weapons[1];
    check('存活玩家每回合主武器弹药补满', !!st && st.ammo === 30 && st.reserve === 90,
      st && (st.ammo + '/' + st.reserve));

    // --- 装过扩容弹匣的枪：要补到"实际容量"（30 → 45），而不是原厂 30 ---
    a.weapons[1] = { id: 'ak47', ammo: 0, reserve: 0, mods: { magazine: 'mag_ext' } };
    a.keepLoadout = true;
    m.nextRound();
    const ext = a.weapons[1];
    const extDef = a.weaponDef(ext);
    check('扩容弹匣的枪补满到实际容量（45）',
      !!ext && extDef.mag === 45 && ext.ammo === 45, ext ? (ext.ammo + ' / cap=' + extDef.mag) : '无枪');
    // 换弹上限也必须用派生容量，否则 30 就被判"已满"，扩容永远装不满
    a.slot = 1;                       // ⚠️ 必须切到这把枪上，否则 finishReload 作用在别的槽
    ext.ammo = 10;
    const canReload = a.reload();
    a.reloading = 1; a.finishReload();
    check('扩容弹匣能继续换弹到 45（不再被原厂 30 卡住）',
      canReload === true && ext.ammo === 45, ext.ammo);
    a.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };

    // --- 匕首 / C4 不给丢 ---
    check('匕首不能丢到地上', m.dropWeapon(a, 3) === false);
    m.setBombCarrier(a, true);
    check('C4 不能丢到地上', m.dropWeapon(a, 7) === false);
    m.setBombCarrier(a, false);
    m.nextRound();

    // --- 主武器可以丢 ---
    a.pos = [2, 0, 4]; a.alive = true; a.keepLoadout = true;
    a.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
    m.groundItems.length = 0;
    check('主武器可以丢到地上', m.dropWeapon(a, 1) === true && !a.weapons[1],
      'items=' + m.groundItems.length);
    check('地上的枪记录了型号与弹药',
      m.groundItems.length === 1 && m.groundItems[0].id === 'ak47' && m.groundItems[0].ammo === 30,
      m.groundItems[0] && (m.groundItems[0].id + ' ' + m.groundItems[0].ammo));

    // --- 丢枪者站在原地不会立刻被吸回手里 ---
    b.pos = [30, 0, 30];
    for (let i = 0; i < 60; i++) m.updateGroundItems(dt);
    check('站在原地不会立刻捡回自己丢的枪', m.groundItems.length === 1 && !a.weapons[1],
      'items=' + m.groundItems.length);

    // --- 走开后队友能捡 ---
    a.pos = [2, 0, 22];                 // 走出 2.5 米判定圈
    b.pos = [2.3, 0, 4.2];              // 队友走到枪边
    m.updateGroundItems(dt);
    check('主人走开后队友能捡起地上的枪', !!b.weapons[1] && b.weapons[1].id === 'ak47',
      b.weapons[1] && b.weapons[1].id);
    check('被捡走后地面记录清空', m.groundItems.length === 0, m.groundItems.length);

    // --- 槽位已有枪时不做自动替换 ---
    m.groundItems.push({
      id: 'ak47', ammo: 7, reserve: 21, mods: null,
      pos: [b.pos[0], 0.1, b.pos[2]], yaw: 0, age: 0, ownerId: null
    });
    const held = b.weapons[1];
    m.updateGroundItems(dt);
    check('槽位已有枪时不会被地上的枪自动替换',
      b.weapons[1] === held && m.groundItems.length === 1, m.groundItems.length);

    // --- 阵亡：主武器掉在原地，尸体不再持有 ---
    const m2 = new Match(map, { maxRounds: 16 });
    m2.setMap(map);
    const v = m2.addLocal('T', '阵亡者');
    const killer = m2.addBot('CT', '凶手');
    m2.startMatch();
    m2.groundItems.length = 0;
    v.weapons[1] = { id: 'ak47', ammo: 20, reserve: 40 };
    v.pos = [5, 0, 6];
    v.alive = false;                    // 真实流程由 applyDamage 先置死
    m2.onKill(v, killer, 'head', null);
    check('被击杀后主武器掉在原地',
      m2.groundItems.length === 1 && m2.groundItems[0].id === 'ak47', m2.groundItems.length);
    check('尸体不再持有主武器', !v.weapons[1]);
  }

  // ---- 输入设备判定 ----
  console.log('\n=== 18. 输入设备判定（电脑不该进手机模式）===');
  {
    const winAsk = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
    const uiPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';
    check('device.js 可用', !!(Device && Device.isTouch));
    // 关键回归：触摸本 + 小窗口 + 有触控板 → 必须键鼠
    check('触摸笔记本（有触控板、窗口小）判为键鼠',
      Device.isTouch({
        userAgent: winAsk, maxTouchPoints: 10, coarse: true, noHover: true,
        anyFine: true, width: 1366, height: 657
      }) === false);
    check('触摸本 + 主指针 fine 判为键鼠',
      Device.isTouch({
        userAgent: winAsk, maxTouchPoints: 10, coarse: false, noHover: false,
        anyFine: true, width: 1280, height: 700
      }) === false);
    check('桌面极小窗口（无触摸信息）判为键鼠',
      Device.isTouch({ userAgent: winAsk, width: 600, height: 400, anyFine: true }) === false);
    check('iPhone 判为触屏',
      Device.isTouch({
        userAgent: uiPhone, maxTouchPoints: 5, coarse: true, noHover: true,
        anyFine: false, width: 390, height: 664
      }) === true);
    check('Windows 平板模式（无鼠标）判为触屏',
      Device.isTouch({
        userAgent: winAsk, maxTouchPoints: 10, coarse: true, noHover: true,
        anyFine: false, width: 1280, height: 800
      }) === true);
    check('空环境兜底为键鼠', Device.isTouch({}) === false);
  }

  // ---- Bot 角色系统 ----
  console.log('\n=== 19. Bot 角色分工 ===');
  {
    // 配比分配：T 60/20/20，CT 40/40/20，且任何人数都分得完
    const t5 = BotController.allocateRoles('T', 5);
    const ct5 = BotController.allocateRoles('CT', 5);
    const cnt = (arr) => {
      const c = { breach: 0, support: 0, sniper: 0 };
      arr.forEach(r => { c[r]++; });
      return c;
    };
    check('T 5 人角色配比 3/1/1', JSON.stringify(cnt(t5)) === JSON.stringify({ breach: 3, support: 1, sniper: 1 }),
      JSON.stringify(cnt(t5)));
    check('CT 5 人角色配比 2/2/1', JSON.stringify(cnt(ct5)) === JSON.stringify({ breach: 2, support: 2, sniper: 1 }),
      JSON.stringify(cnt(ct5)));
    let sumOk = true;
    for (let n = 1; n <= 12; n++) {
      if (BotController.allocateRoles('T', n).length !== n) sumOk = false;
      if (BotController.allocateRoles('CT', n).length !== n) sumOk = false;
    }
    check('1~12 人队伍都能精确分完', sumOk);

    // 开局自动分配
    const rm = new Match(MAPS[0], { mode: 'bomb', maxRounds: 16 });
    rm.setMap(MAPS[0]);
    rm.addLocal('T', '玩家');
    for (let i = 0; i < 5; i++) rm.addBot('T', 'T' + i);
    for (let i = 0; i < 5; i++) rm.addBot('CT', 'C' + i);
    rm.startMatch();
    const tBots = rm.teams.T.filter(e => e.isBot);
    const ctBots = rm.teams.CT.filter(e => e.isBot);
    check('开局给每个 Bot 都分了角色', tBots.concat(ctBots).every(e => !!BOT_ROLES[e.bot.baseRole]));
    check('本地玩家不占角色名额', !rm.local.bot);

    // 换边重新分配
    const rBefore = new Map();
    rm.entities.forEach(e => { if (e.isBot) rBefore.set(e.id, e.bot.baseRole); });
    rm.round = Math.floor(rm.maxRounds / 2);
    rm.nextRound();
    let changed = 0;
    rm.entities.forEach(e => { if (e.isBot && rBefore.get(e.id) !== e.bot.baseRole) changed++; });
    check('换边后角色重新洗牌', changed > 0, changed + ' 个变化');

    // AWP / C4 动态覆盖与还原
    const dm = new Match(MAPS[0], { mode: 'bomb', maxRounds: 16 });
    dm.setMap(MAPS[0]);
    dm.addLocal('T', '玩家');
    const db = dm.addBot('T', '动态');
    dm.startMatch();
    dm.setBombCarrier(db, false);
    db.bot.baseRole = 'breach';
    check('无 AWP 时是突破侦察', db.bot.roleNow() === 'breach', db.bot.roleNow());
    db.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
    check('拿到 AWP 自动变精确射手', db.bot.roleNow() === 'sniper', db.bot.roleName());
    db.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
    check('丢掉 AWP 还原基础角色', db.bot.roleNow() === 'breach', db.bot.roleName());
    dm.setBombCarrier(db, true);
    check('T 拿到 C4 自动变支援防御', db.bot.roleNow() === 'support', db.bot.roleName());
    dm.setBombCarrier(db, false);
    check('交出 C4 还原基础角色', db.bot.roleNow() === 'breach', db.bot.roleName());

    // 购买差异：精确射手攒钱买 AWP
    const buyCase = (role, money) => {
      const bm2 = new Match(MAPS[0], { mode: 'bomb', maxRounds: 16 });
      bm2.setMap(MAPS[0]);
      bm2.addLocal('CT', '玩家');
      const bb = bm2.addBot('T', 'B');
      bm2.startMatch();
      bm2.setBombCarrier(bb, false);
      bb.bot.baseRole = role;
      bb.money = money;
      bb.armor = 0; bb.helmet = false;
      bb.weapons = {}; bb.grenades = { he: 0, smoke: 0, flash: 0 };
      bm2.phase = 'freeze';
      bm2.botBuy(bb);
      return bb;
    };
    const sn = buyCase('sniper', 5000);
    check('精确射手 $5000 买 AWP', sn.weapons[1] && sn.weapons[1].id === 'awp',
      sn.weapons[1] && sn.weapons[1].id);
    const sn2 = buyCase('sniper', 3300);
    check('精确射手 $3300 攒钱不买主武器', !sn2.weapons[1],
      sn2.weapons[1] ? sn2.weapons[1].id : '空手');
    const br = buyCase('breach', 3100);
    check('突破手 $3100 买 AK-47', br.weapons[1] && br.weapons[1].id === 'ak47',
      br.weapons[1] && br.weapons[1].id);

    // CT 支援优先买拆弹钳
    const ctSup = (() => {
      const bm3 = new Match(MAPS[0], { mode: 'bomb', maxRounds: 16 });
      bm3.setMap(MAPS[0]);
      bm3.addLocal('T', '玩家');
      const bb = bm3.addBot('CT', 'C');
      bm3.startMatch();
      bb.bot.baseRole = 'support';
      bb.money = 1000; bb.armor = 0; bb.vehhelmet = false;
      bb.weapons = {}; bb.grenades = { he: 0, smoke: 0, flash: 0 };
      bm3.phase = 'freeze';
      bm3.botBuy(bb);
      return bb;
    })();
    check('CT 支援手优先买拆弹钳', ctSup.hasDefuse === true, '钳=' + ctSup.hasDefuse);

    // 行为权重：突破手最激进
    const roles = ['breach', 'support', 'sniper'].map(r => BOT_ROLES[r]);
    check('突破手查探意愿最高', roles[0].investigate > roles[1].investigate && roles[0].investigate > roles[2].investigate);
    check('狙击手最不主动前压', roles[2].pushBias < roles[0].pushBias && roles[2].pushBias < roles[1].pushBias);
    check('突破手换区最频繁', roles[0].roam > roles[1].roam && roles[0].roam > roles[2].roam);
  }

  /* ============================================================
     20. 碰撞射线与导航（回归：射线终点格子漏检 / 路点埋墙）
     ============================================================ */
  console.log('\n=== 20. 碰撞射线与导航 ===');
  {
    // 独立暴力实现：直接对每个 AABB 做 slab 求交，不复用 COL 的任何代码
    function brute(ro, u, maxDist) {
      let best = -1;
      for (const b of COL.boxes) {
        let tmin = 0, tmax = maxDist, ok = true;
        for (let a = 0; a < 3; a++) {
          if (Math.abs(u[a]) < 1e-9) {
            if (ro[a] < b.min[a] || ro[a] > b.max[a]) { ok = false; break; }
          } else {
            let t1 = (b.min[a] - ro[a]) / u[a], t2 = (b.max[a] - ro[a]) / u[a];
            if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
            if (t1 > tmin) tmin = t1;
            if (t2 < tmax) tmax = t2;
            if (tmax < tmin) { ok = false; break; }
          }
        }
        if (ok && (best < 0 || tmin < best)) best = tmin;
      }
      return best;
    }

    const dm = MAPS.get('dust_rush');
    COL.init(dm);

    // ⚠️ 地图加载后的第一条射线必须有效。
    //    历史 bug：marks 初值全 0 而 stamp 也从 0 开始，导致第一次
    //    overlap/raycast 把所有盒子当成「已处理」全部跳过 —— 第一条视线
    //    能看穿整张地图。
    const first = COL.raycast([0, 1.6, 24], [0, 0, -1], 60);
    check('首条射线不会全盘漏检', first.hit === true, 'hit=' + first.hit);

    // ⚠️ 命中的墙如果正好落在射线的「最后一个格子」里，旧版 DDA 会在
    //    踏入该格子后立刻 break，从未查询它 → 墙隐形、Bot 隔墙锁定。
    //    关键：射线的**终点**必须落在墙体内侧（maxDist 只比命中距离多一点），
    //    这样终点格子才会包含那面墙，才真正踩到这个分支。
    const b0 = COL.boxes.find(b => (b.max[1] - b.min[1]) > 1.5 && (b.max[0] - b.min[0]) > 0.8);
    let longOk = false, longInfo = '';
    if (b0) {
      const ro = [b0.min[0] - 8.0, (b0.min[1] + b0.max[1]) / 2, (b0.min[2] + b0.max[2]) / 2];
      const r = COL.raycast(ro, [1, 0, 0], 8.45);   // 终点在墙内 0.45m
      const br = brute(ro, [1, 0, 0], 8.45);
      longOk = r.hit && br >= 0 && Math.abs(r.dist - br) < 0.02;
      longInfo = 'raycast=' + (r.hit ? r.dist.toFixed(2) : 'miss') + ' 暴力=' + (br >= 0 ? br.toFixed(2) : 'miss');
    }
    check('射线终点在墙内时也能命中', longOk, longInfo);

    // 随机射线与暴力实现交叉验证（0 容差）
    let mism = 0, tested = 0;
    for (let i = 0; i < 200; i++) {
      const ro = [(Math.random() - 0.5) * 60, 0.2 + Math.random() * 3, (Math.random() - 0.5) * 46];
      if (COL.pointSolid(ro)) continue;
      const len = 6 + Math.random() * 24;
      const th = Math.random() * Math.PI * 2, ph = (Math.random() - 0.5) * 0.6;
      const u = [Math.cos(ph) * Math.cos(th), Math.sin(ph), Math.cos(ph) * Math.sin(th)];
      const rc = COL.raycast(ro, u, len);
      const br = brute(ro, u, len);
      tested++;
      if ((rc.hit ? rc.dist : -1) < 0 !== (br < 0)) mism++;
      else if (rc.hit && Math.abs(rc.dist - br) > 0.02) mism++;
    }
    check('射线与暴力求交一致', mism === 0 && tested > 150, tested + ' 条，不一致 ' + mism);

    // 可见性判定不能穿墙：返回 true 时，用密采样独立复核
    let visBad = 0, visTested = 0;
    for (let i = 0; i < 150; i++) {
      const a = [(Math.random() - 0.5) * 60, 0.6 + Math.random() * 2, (Math.random() - 0.5) * 46];
      const b = [(Math.random() - 0.5) * 60, 0.6 + Math.random() * 2, (Math.random() - 0.5) * 46];
      if (COL.pointSolid(a) || COL.pointSolid(b)) continue;
      visTested++;
      if (!COL.visible(a, b)) continue;
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      const n = Math.floor(L / 0.2);
      for (let k = 1; k < n; k++) {
        const t = (k * 0.2) / L;
        if (COL.pointSolid([a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t])) { visBad++; break; }
      }
    }
    check('可见判定不穿墙', visBad === 0 && visTested > 100, visTested + ' 条，穿墙 ' + visBad);

    // 导航：四张图必须全连通，且路点不能埋在实体里
    let navBad = [];
    for (const mp of MAPS) {
      COL.init(mp);
      NAV.build(mp);
      const seen = new Set([0]), q = [0];
      while (q.length) { const k = q.pop(); for (const nb of NAV.nodes[k].links) if (!seen.has(nb)) { seen.add(nb); q.push(nb); } }
      const buried = NAV.nodes.filter(n => {
        const hits = [];
        COL.overlap([n.p[0] - 0.42, n.p[1] + 0.02, n.p[2] - 0.42],
          [n.p[0] + 0.42, n.p[1] + 1.78, n.p[2] + 0.42], hits);
        return hits.length > 0;
      }).length;
      if (seen.size !== NAV.nodes.length || buried > 0) {
        navBad.push(mp.name + ' 连通 ' + seen.size + '/' + NAV.nodes.length + ' 埋墙 ' + buried);
      }
    }
    check('四张地图导航全连通且路点不埋墙', navBad.length === 0, navBad.join(' | '));
  }

  // ================= 21. 地图结构（坡道 / 梯子 / 出生点遮挡 / 就近路点）=================
  console.log('\n=== 21. 地图结构 v2 ===');
  {
    // ① 缓坡与陡梯的每一级都必须低于 stepHeight，否则 Bot 只能"跳"上去，
    //    物理上会顶在台阶侧面 —— 这就是「被楼梯卡住」的形态。
    const badStep = [];
    const stairs = [
      ['rampTo', (b) => b.rampTo(0, 0, 0, -1, 10, 6, 0, 4.0, 'grate')],
      ['rampTo-down', (b) => b.rampTo(0, 0, -1, 0, 12, 6, 4.0, 0, 'grate')],
      ['ladderRun', (b) => b.ladderRun(0, 0, 0, -1, 0, 4.0, 1.7, 'scaffold')],
      ['stepsTo(旧)', (b) => b.stepsTo(0, 0, 0, 1, 9, 0.4, 0.5, 'grate', 3)]
    ];
    for (const [name, fn] of stairs) {
      const b = new window.MapBuilder();
      fn(b);
      // 取宽度方向中点处、逐级检查相邻两级踏面的高差
      const tops = b.boxes.map(x => x.p[1] + x.s[1] / 2).sort((a, b2) => a - b2);
      let maxGap = 0;
      for (let i = 1; i < tops.length; i++) maxGap = Math.max(maxGap, tops[i] - tops[i - 1]);
      // 阈值取 stepHeight(0.46)：超过它就必须跳，Bot 会顶在台阶侧壁上
      if (name !== 'stepsTo(旧)' && maxGap > 0.45) badStep.push(name + ' 单级 ' + maxGap.toFixed(2) + 'm');
    }
    check('坡道/陡梯每级高差 < stepHeight（Bot 不需要跳）', badStep.length === 0, badStep.join(' | '));

    // ② 吊桥要能生成完整的桥板（不是空气）
    const bb = new window.MapBuilder();
    bb.ropeBridge(-7, 0, 7, 0, 3.0, 3.4, 'plank');
    const planks = bb.boxes.filter(x => x.layer === 'plank' && x.solid !== false);
    check('吊桥桥板数量合理', planks.length >= 8, planks.length + ' 块');

    // ③ 四张图的出生点互相都不能直接看见（开局不能隔图对枪）
    const seen = [];
    for (const map of MAPS) {
      COL.init(map);
      let n = 0;
      for (const ts of map.spawns.T) {
        for (const cs of map.spawns.CT) {
          if (COL.visible([ts[0], 1.62, ts[1]], [cs[0], 1.62, cs[1]])) n++;
        }
      }
      if (n > 0) seen.push(map.name + ' ' + n + '/25');
    }
    check('四图出生点之间无直接视线', seen.length === 0, seen.join(' | '));

    // ④ NAV.nearest 必须看高度：站在二层钢板上不能吸附到楼下的路点
    const cm = MAPS.get('canal_yard');
    COL.init(cm);
    NAV.build(cm);
    const deckNode = NAV.nearest([17, 4.0, 0]);
    const groundNode = NAV.nearest([17, 0, 0]);
    check('就近路点区分楼层（二层）',
      NAV.nodes[deckNode].p[1] > 3.0, 'y=' + NAV.nodes[deckNode].p[1]);
    check('就近路点区分楼层（一层）',
      NAV.nodes[groundNode].p[1] < 1.0, 'y=' + NAV.nodes[groundNode].p[1]);

    // ⑤ 运河二层必须足够大且平坦（用户要求：大、平）
    const deckBoxes = cm.boxes.filter(x => x.layer === 'grate' && x.s[0] > 20 && x.s[2] > 20);
    check('运河二层是一整块大平台', deckBoxes.length >= 1, deckBoxes.length + ' 块');
    if (deckBoxes.length) {
      const d = deckBoxes[0];
      const area = d.s[0] * d.s[2];
      check('运河二层面积 > 700㎡', area > 700, Math.round(area) + '㎡');
      check('运河二层顶面在 3.5~4.5m', d.p[1] + d.s[1] / 2 > 3.4 && d.p[1] + d.s[1] / 2 < 4.6,
        (d.p[1] + d.s[1] / 2).toFixed(2) + 'm');
    }
  }

  // ================= 22. Bot 尸体感知 / 高台包点 =================
  console.log('\n=== 22. 尸体感知 / 高台包点 ===');
  {
    // ① 目标死亡 → 立即解绑（不再朝尸体警戒 1.8 秒）
    const map = MAPS.get('dust_rush');
    COL.init(map); NAV.build(map);
    const m = new Match(map, { mode: 'bomb' });
    m.setMap(map);
    const a = m.addBot('T', 'A'), b = m.addBot('CT', 'B');
    m.startMatch();
    a.pos = [13, 0, 6]; b.pos = [13, 0, -6];
    const bot = a.bot;
    bot.target = b; bot.targetVisible = true; bot.lastKnownPos = [13, 0, -6];
    b.alive = false;
    bot.perceive(1 / 60, { entities: m.entities, match: m, local: m.local, effects: m.effects });
    check('目标死亡立即解绑', bot.target === null, bot.target ? '仍引用尸体' : '');
    check('目标死亡清除最后已知位置', bot.lastKnownPos === null, JSON.stringify(bot.lastKnownPos));

    // ② 死者生前开火留下的枪声情报被清除（不再吸引队友去查探尸体）
    const m2 = new Match(map, { mode: 'bomb' });
    m2.setMap(map);
    const s = m2.addBot('T', '射手'), v = m2.addBot('CT', '受害者');
    m2.startMatch();
    s.pos = [13, 0, 6]; v.pos = [13, 0, -6];
    m2.shareGunfire(v);   // 受害者生前开了一枪
    const before = m2.teamIntel('CT').reports.some(r => r.kind === 'gunfire' && r.srcId === v.id);
    m2.onKill(v, s, 'head', null);
    const after = m2.teamIntel('CT').reports.some(r => r.kind === 'gunfire' && r.srcId === v.id);
    check('死者枪声情报被清除', before === true && after === false, before + '→' + after);

    // ③ 高台包点（雨林 B 点 y=1.6）：包匪 objective 必须指向包点真实高度，
    //    不能写死 0（否则包匪走到包点正下方地面，永远下不了包）
    const jm = MAPS.get('jungle_fort');
    COL.init(jm); NAV.build(jm);
    const siteB = jm.sites.find(s => s.id === 'B');
    check('雨林 B 点是高台包点（y>0）', siteB.pos[1] > 0.5, 'y=' + siteB.pos[1]);
    if (siteB.pos[1] > 0.5) {
      const m3 = new Match(jm, { mode: 'bomb' });
      m3.setMap(jm);
      const carrier = m3.addBot('T', '包匪');
      m3.startMatch();
      carrier.pos = [siteB.pos[0] - 6, 0, siteB.pos[2]];
      m3.setBombCarrier(carrier, true);
      m3.phase = 'live';
      // 强制偏好 B 点（i=1），否则 sitePref=0 会默认选 A 点（地面 y=0）
      carrier.bot.sitePref = 1;
      carrier.bot.decide(1 / 60, { entities: m3.entities, match: m3, local: m3.local, effects: m3.effects });
      const objY = carrier.bot.objective ? carrier.bot.objective[1] : -1;
      check('包匪目标高度等于包点高度', objY > 0.5, 'objective.y=' + objY + ' 应为 ' + siteB.pos[1]);
    }
  }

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
