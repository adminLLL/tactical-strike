/**
 * 高爆手雷伤害 / 爆炸动画 / 建模清理 / Bot 投掷物 / C4 两个 bug —— 审计
 *
 * 需求：
 *  1) HE 有伤害；球形范围，越靠近圆心伤害越高；范围内对所有人（含队友、自己）生效。
 *  2) 爆炸播放动画，爆炸后手雷建模消失。
 *  3) Bot 会使用 HE / 闪光 / 烟雾等投掷物。
 *  4) CT Bot 不能被已安放的 C4 当掉落物吸引。
 *  5) 按住左键安放 C4 时不能移动。
 *
 * 跑法：node test/grenade-diag.js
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

/* ---- 旧版 grenades.js：恢复「被友军开关过滤 + 平方衰减 + 晚一帧删建模」 ---- */
function legacyGrenades(src) {
  let n = 0;
  const sub = (a, b) => {
    if (src.indexOf(a) < 0) throw new Error('grenade-diag: 反向验证锚点失效 → ' + a);
    src = src.replace(a, b); n++;
  };
  sub("applyDamage(e, dmg, 'chest', g.owner, w, { blast: true })",
      "applyDamage(e, dmg, 'chest', g.owner, w)");
  sub('let dmg = (w.damage || 98) * (1 - t * t);',
      'let dmg = (w.damage || 98) * (1 - t) * (1 - t);');
  sub('        G.list.splice(i, 1);', '        /* legacy: 留到下一帧 */');
  if (n !== 3) throw new Error('grenade-diag: 反向验证替换数不对');
  return src;
}
/* ---- 旧版 bots.js：CT 全员朝已安放 C4 脚下冲 ---- */
function legacyBots(src) {
  const a = 'if (this.chooseDefuser(m, ctx) === e) {';
  if (src.indexOf(a) < 0) throw new Error('grenade-diag: bots 反向验证锚点失效');
  return src.replace(a, 'if (true) {');
}

const C = load();
const L = load({ 'game/grenades.js': legacyGrenades, 'game/bots.js': legacyBots });
const dt = 1 / 60;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}
function diagMap(withSite) {
  return {
    name: 'diag', env: 'dust',
    boxes: [{ p: [0, -0.5, 0], s: [120, 1, 120], layer: 'floor' }],
    spawns: { T: [[0, 0]], CT: [[30, 0]] },
    sites: withSite ? [{ name: 'A', pos: [0, 0, 0], radius: 5 }] : [],
    waypoints: [], lights: []
  };
}
function fresh(K, withSite) {
  const map = diagMap(withSite);
  const m = new K.Match(map, { maxRounds: 16 });
  m.setMap(map);
  m.phase = 'live'; m.phaseTimer = 999;   // 不跑回合结算
  return { m, map };
}
function body(K, m, team, name, x, y, z) {
  const e = new K.Entity({ name, team, x, y: y || 0, z });
  m.entities.push(e); m.teams[team].push(e);
  return e;
}
function blastCtx(m) {
  return { entities: m.entities, match: m, local: null, audio: null, effects: m.effects };
}
function explode(K, m, owner, pos) {
  K.GRENADES.explode({ type: 'he', owner, pos: pos.slice(), dead: false }, blastCtx(m));
}
const zeroInput = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, plant: false, yaw: 0, pitch: 0
};

console.log('\n=== 1. 球形伤害 / 不分敌我 / 距离衰减 ===');
{
  const { m } = fresh(C);
  const owner = body(C, m, 'T', '投掷者', 0, 0, 0);
  const enemy = body(C, m, 'CT', '敌人', 2, 0, 0);
  const mate = body(C, m, 'T', '队友', 3, 0, 0);
  const far = body(C, m, 'CT', '圈外', 9, 0, 0);
  explode(C, m, owner, [0, 0.12, 0]);
  check('敌人掉血（HE 确实有伤害）', enemy.health < 100, enemy.health + ' HP');
  check('自己也会被炸（friendlyFire=false 也生效）', owner.health < 100, owner.health + ' HP');
  check('队友也会被炸（不分敌我）', mate.health < 100, mate.health + ' HP');
  check('球形半径外完全不掉血', far.health === 100, far.health + ' HP');
  check('爆炸特效带动画时长与半径', m.effects.length === 1 &&
    m.effects[0].type === 'explosion' && m.effects[0].life >= 0.8 && m.effects[0].radius > 0,
    JSON.stringify(m.effects[0] || null));
}
{
  const { m } = fresh(C);
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const a = body(C, m, 'CT', 'A1m', 1, 0, 0);
  const b = body(C, m, 'CT', 'B3m', 3, 0, 0);
  const c = body(C, m, 'CT', 'C5m', 5, 0, 0);
  const d = body(C, m, 'CT', 'D7m', 7, 0, 0);
  explode(C, m, owner, [0, 0.12, 0]);
  const dmg = (e) => 100 - e.health;
  check('越靠近圆心伤害越高（1/3/5/7m 严格递减）',
    dmg(a) > dmg(b) && dmg(b) > dmg(c) && dmg(c) > dmg(d) && dmg(d) >= 1,
    [dmg(a), dmg(b), dmg(c), dmg(d)].join(' > '));
  check('范围边缘（7m）仍有伤害，不是"几乎没伤害"', dmg(d) >= 1, dmg(d) + ' 点');
}
{
  // 球形 vs 圆柱：水平 5m 在半径内，但抬高 6m 后 3D 距离 > 7.5m
  const { m } = fresh(C);
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const high = body(C, m, 'CT', '高空', 5, 6, 0);
  const near = body(C, m, 'CT', '同层', 5, 0, 0);
  explode(C, m, owner, [0, 0.12, 0]);
  check('判定是球形（高空目标超出球半径 → 不受伤）', high.health === 100 && near.health < 100,
    'high=' + high.health + ' near=' + near.health);
}
{
  const { m } = fresh(C);
  m.friendlyFire = true;
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const mate = body(C, m, 'T', '队友', 2, 0, 0);
  explode(C, m, owner, [0, 0.12, 0]);
  check('friendlyFire=true 时同样无差别生效', mate.health < 100, mate.health + ' HP');
}
{
  const { m } = fresh(C);
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const armored = body(C, m, 'CT', '有甲', 2, 0, 0);
  const naked = body(C, m, 'CT', '无甲', 2, 0, 2);
  armored.armor = 100;
  explode(C, m, owner, [0, 0.12, 0]);
  check('护甲仍能减伤', (100 - armored.health) < (100 - naked.health),
    (100 - armored.health) + ' < ' + (100 - naked.health));
}
{
  const { m } = fresh(C);
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const victim = body(C, m, 'T', '队友', 1, 0, 0);
  victim.health = 8;
  const money0 = m.moneyOf(owner), kills0 = owner.kills, score0 = owner.score;
  explode(C, m, owner, [0, 0.12, 0]);
  const last = m.killFeed[m.killFeed.length - 1];
  check('爆炸致死走正常击杀流程，武器显示为 HE', !victim.alive && !!last && last.weapon === 'HE',
    last ? last.weapon : 'null');
  check('炸死队友不给钱 / 击杀数 / 分数', m.moneyOf(owner) === money0 &&
    owner.kills === kills0 && owner.score === score0,
    [m.moneyOf(owner) - money0, owner.kills - kills0, owner.score - score0].join('/'));
}

console.log('\n=== 2. 旧行为反向验证（确认测试真的能抓到老 bug）===');
{
  const { m } = fresh(L);
  const owner = body(L, m, 'T', 'O', 0, 0, 0);
  const mate = body(L, m, 'T', '队友', 2, 0, 0);
  explode(L, m, owner, [0, 0.12, 0]);
  check('旧版：friendlyFire=false 时队友完全不掉血（正是"没有伤害"的来源）',
    mate.health === 100, mate.health + ' HP');
}
{
  const a = fresh(C), b = fresh(L);
  const oa = body(C, a.m, 'T', 'O', 0, 0, 0), ob = body(L, b.m, 'T', 'O', 0, 0, 0);
  const ea = body(C, a.m, 'CT', 'E', 5, 0, 0), eb = body(L, b.m, 'CT', 'E', 5, 0, 0);
  explode(C, a.m, oa, [0, 0.12, 0]);
  explode(L, b.m, ob, [0, 0.12, 0]);
  check('旧版平方衰减在 5m 处伤害明显偏低',
    (100 - eb.health) < (100 - ea.health) * 0.5,
    'legacy=' + (100 - eb.health) + ' new=' + (100 - ea.health));
}
{
  const { m } = fresh(L);
  const owner = body(L, m, 'T', 'O', 0, 0, 0);
  const g = L.GRENADES.throw(owner, 'he', owner.eyePos(), [1, 0, 0], 10);
  g.fuse = 0.001;
  L.GRENADES.update(dt, blastCtx(m));
  check('旧版：爆炸当帧手雷建模还在列表里（会看到炸完雷还躺在地上）',
    L.GRENADES.list.length === 1, 'list=' + L.GRENADES.list.length);
}

console.log('\n=== 3. 爆炸后建模立刻消失 ===');
{
  const { m } = fresh(C);
  const owner = body(C, m, 'T', 'O', 0, 0, 0);
  const g = C.GRENADES.throw(owner, 'he', owner.eyePos(), [1, 0, 0], 10);
  check('投掷后手雷建模存在', C.GRENADES.list.length === 1 && !g.dead);
  g.fuse = 0.001;
  C.GRENADES.update(dt, blastCtx(m));
  check('爆炸同帧即从 G.list 移除（不等下一帧）', C.GRENADES.list.length === 0 && g.dead === true,
    'list=' + C.GRENADES.list.length);
  let drawn = 0;
  C.GRENADES.draw({ addInstance() { drawn++; }, addSprite() {} });
  check('G.draw 不会再画已爆炸的雷', drawn === 0, 'drawn=' + drawn);
}

console.log('\n=== 4. 已安放 C4 不再被当掉落物 ===');
{
  const { m } = fresh(C, true);
  const local = m.addLocal('T', '本地');
  local.pos = [0, 0, 0];
  m.setBombCarrier(local, true);
  local.slot = 7;
  m.bomb.dropped = true;               // 故意模拟「之前掉过、捡起时漏清」的脏状态
  m.bomb.pos = [1, 0.2, 1];
  const input = Object.assign({}, zeroInput, { plant: true });
  for (let i = 0; i < 60 * 3.6; i++) m.update(dt, input);
  check('安放成功', m.bomb.planted === true);
  check('安放后 dropped 被显式清掉', m.bomb.dropped === false, 'dropped=' + m.bomb.dropped);
  check('isDroppedBomb() 对已安放 C4 返回 false', m.isDroppedBomb() === false);
  const ct = body(C, m, 'CT', 'CT拾取者', 0, 0, 0);
  m.updateBombDrop();
  check('updateBombDrop 不会让任何人（含 CT）捡走已安放的 C4',
    !ct.hasBomb && !local.hasBomb && m.bomb.planted === true);
  check('CT Bot 的掉落物分支也不成立', !(m.bomb.dropped && !m.bomb.planted));
}
{
  // 三个 CT Bot：只有一个去拆，其余不被吸到 C4 脚下
  const { m } = fresh(C, true);
  const c1 = m.addBot('CT', 'C1'); c1.pos = [5, 0, 0];
  const c2 = m.addBot('CT', 'C2'); c2.pos = [9, 0, 0];
  const c3 = m.addBot('CT', 'C3'); c3.pos = [13, 0, 0];
  const t1 = m.addBot('T', 'T1'); t1.pos = [35, 0, 0];
  m.bomb.planted = true; m.bomb.dropped = false;
  m.bomb.pos = [0, 0.1, 0]; m.bomb.timer = 40;
  const ctx = { entities: m.entities, match: m, local: null };
  for (const b of [c1, c2, c3]) b.bot.decide(dt, ctx);
  const movers = [c1, c2, c3].filter(x => x.bot.state === 'defuse_move');
  check('C4 已安放时只派一名 CT 去拆', movers.length === 1,
    [c1, c2, c3].map(x => x.bot.state).join('/'));
  const idle = [c1, c2, c3].filter(x => x.bot.state !== 'defuse_move');
  check('其余 CT 的 objective 不是 C4 脚下（不被吸过去）',
    idle.every(x => !x.bot.objective || Math.hypot(x.bot.objective[0], x.bot.objective[2]) > 3),
    idle.map(x => x.bot.objective && x.bot.objective.slice(0, 3).join(',')).join(' | '));
  check('chooseDefuser 带钳优先', (() => {
    c2.hasDefuse = true;
    return c1.bot.chooseDefuser(m, ctx) === c2 || c2.bot.chooseDefuser(m, ctx) === c2;
  })(), 'hasDefuse 加权 40');
}
{
  const { m } = fresh(L, true);
  const c1 = m.addBot('CT', 'C1'); c1.pos = [5, 0, 0];
  const c2 = m.addBot('CT', 'C2'); c2.pos = [9, 0, 0];
  const c3 = m.addBot('CT', 'C3'); c3.pos = [13, 0, 0];
  m.bomb.planted = true; m.bomb.dropped = false;
  m.bomb.pos = [0, 0.1, 0]; m.bomb.timer = 40;
  const ctx = { entities: m.entities, match: m, local: null };
  for (const b of [c1, c2, c3]) b.bot.decide(dt, ctx);
  check('反向验证：去掉限制后 3 个 CT 全朝 C4 脚下挤（旧 bug 可复现）',
    [c1, c2, c3].every(x => x.bot.state === 'defuse_move'),
    [c1, c2, c3].map(x => x.bot.state).join('/'));
}

console.log('\n=== 5. 按住左键安放 C4 时不能移动 ===');
{
  const { m } = fresh(C, true);
  const local = m.addLocal('T', '本地');
  local.pos = [0, 0, 0];
  body(C, m, 'CT', '远处CT', 40, 0, 0);   // 防止 CT 全灭立刻结算
  m.setBombCarrier(local, true);
  local.slot = 7;
  const p0 = local.pos.slice();
  const input = Object.assign({}, zeroInput, { plant: true, f: 1, r: 1 });
  for (let i = 0; i < 60 * 3.6; i++) m.update(dt, input);
  const moved = Math.hypot(local.pos[0] - p0[0], local.pos[2] - p0[2]);
  check('安放成功（锁移动没有把下包卡死）', m.bomb.planted === true,
    'progress=' + m.bomb.plantProgress.toFixed(2));
  check('按住左键期间人物完全定住', moved < 0.05, moved.toFixed(4) + 'm');
  const p1 = local.pos.slice();
  input.plant = false;
  for (let i = 0; i < 45; i++) m.update(dt, input);
  const moved2 = Math.hypot(local.pos[0] - p1[0], local.pos[2] - p1[2]);
  check('松开左键后立刻恢复移动', moved2 > 0.3, moved2.toFixed(3) + 'm');
}

console.log('\n=== 6. Bot 投掷物决策 ===');
function botScene(K, opt) {
  opt = opt || {};
  const { m } = fresh(K, true);
  const bot = m.addBot('T', '投弹手');
  bot.pos = [0, 0, 0]; bot.yaw = 0; bot.pitch = 0;
  bot.grenades = Object.assign({ he: 0, smoke: 0, flash: 0 }, opt.grenades || {});
  const enemy = body(K, m, 'CT', '敌人', 0, 0, -(opt.dist || 12));
  m.phase = 'live'; m.phaseTimer = 999;
  const ctx = { entities: m.entities, match: m, local: null };
  return { m, bot, enemy, ctx };
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 12 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = s.enemy; s.bot.bot.targetVisible = true;
  s.bot.bot.nadeTimer = 0;
  const did = s.bot.bot.tryGrenade(dt, s.ctx);
  check('看见 12m 外敌人 → 投 HE', did === true && s.bot.wish.throwType === 'he',
    s.bot.wish.throwType + ' / ' + JSON.stringify(s.bot.bot.nadePlan));
  check('投掷方向朝向目标（-Z），且略微上抛',
    s.bot.wish.throwDir[2] < -0.9 && s.bot.wish.throwDir[1] > 0.1,
    s.bot.wish.throwDir.map(x => x.toFixed(2)).join(','));
  check('力度按实测弹道拟合（12m → 约 11.5，不是拍脑袋的 21）',
    s.bot.wish.throwPower > 10 && s.bot.wish.throwPower < 14,
    s.bot.wish.throwPower);
  check('不切槽位（不打断当前武器）', s.bot.slot < 4, 'slot=' + s.bot.slot);
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 4 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = s.enemy; s.bot.bot.targetVisible = true;
  s.bot.bot.nadeTimer = 0;
  check('贴脸 4m 不投 HE（爆炸不分敌我，避免自炸）',
    s.bot.bot.tryGrenade(dt, s.ctx) === false && !s.bot.wish.throwGrenade);
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 12 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = null; s.bot.bot.targetVisible = false;
  s.bot.bot.lastSoundPos = null; s.bot.bot.lastSoundTime = -99;
  s.bot.bot.nadeTimer = 0;
  const it = s.m.teamIntel('T'); it.reports.length = 0;
  check('看不见敌人且队内无情报 → 不投（不读敌人实时坐标 / 不透视）',
    s.bot.bot.tryGrenade(dt, s.ctx) === false);
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 14 });
  s.bot.bot.state = 'hold';
  s.bot.bot.nadeTimer = 0;
  // 队内共享的枪声快照（事件，不是敌人实时坐标）
  s.m.reportIntel('T', { kind: 'gunfire', pos: [0, 0, -14], t: s.m.time,
    src: 'CT', shots: 4 });
  const did = s.bot.bot.tryGrenade(dt, s.ctx);
  check('敌人隔墙不可见，但共享枪声快照能引导投掷', did === true && s.bot.wish.throwType === 'he',
    s.bot.wish.throwType + ' / ' + (s.bot.bot.nadePlan && s.bot.bot.nadePlan.pos.join(',')));
}
{
  const s = botScene(C, { grenades: { flash: 2 }, dist: 12 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = s.enemy; s.bot.bot.targetVisible = true;
  s.bot.bot.nadeTimer = 0;
  check('有闪光无 HE → 投闪光弹',
    s.bot.bot.tryGrenade(dt, s.ctx) === true && s.bot.wish.throwType === 'flash',
    s.bot.wish.throwType);
}
{
  const s = botScene(C, { grenades: { smoke: 1 }, dist: 20 });
  s.bot.bot.state = 'defuse_move';
  s.bot.bot.nadeTimer = 0;
  check('拆弹路上 → 投烟雾掩护',
    s.bot.bot.tryGrenade(dt, s.ctx) === true && s.bot.wish.throwType === 'smoke',
    s.bot.wish.throwType);
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 12 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = s.enemy; s.bot.bot.targetVisible = true;
  s.bot.bot.nadeTimer = 0;
  s.bot.bot.tryGrenade(dt, s.ctx);
  check('投完进入 7~11 秒冷却，不会连投', s.bot.bot.nadeTimer >= 7 &&
    s.bot.bot.tryGrenade(dt, s.ctx) === false, s.bot.bot.nadeTimer.toFixed(1) + 's');
  check('HE 出手后记录避让点（不自己冲进爆心）',
    s.bot.bot.nadeAvoidUntil > s.m.time && !!s.bot.bot.nadeAvoidPos);
}

console.log('\n=== 7. 主循环端到端：Bot 真的把雷丢出去并炸到人 ===');
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 12 });
  s.bot.bot.state = 'hold';
  s.bot.bot.target = s.enemy; s.bot.bot.targetVisible = true;
  s.bot.bot.nadeTimer = 0;
  // 用 Bot 自己算出的方向 / 力度，而不是测试里手写一组数
  const did = s.bot.bot.tryGrenade(dt, s.ctx);
  check('Bot 自己决策投出 HE', did === true && s.bot.wish.throwType === 'he',
    s.bot.wish.throwType + ' power=' + s.bot.wish.throwPower);
  // 只关掉开火，免得 Bot 拿着刀把测试靶砍死；移动与物理照常走主循环
  s.bot.bot.aimAndShoot = function () {};
  const hp0 = s.enemy.health;
  let sawGrenade = false, boom = null;
  for (let i = 0; i < 60 * 4; i++) {
    s.m.update(dt, zeroInput);
    if (C.GRENADES.list.length) sawGrenade = true;
    const fx = s.m.effects.find(f => f.type === 'explosion');
    if (fx && !boom) boom = fx.pos.slice();
  }
  check('主循环里手雷确实被投出', sawGrenade === true && s.bot.grenades.he === 0,
    'he left=' + s.bot.grenades.he);
  check('落点落在目标附近（力度拟合正确，不是飞到 23m 外）',
    !!boom && Math.hypot(boom[0] - s.enemy.pos[0], boom[2] - s.enemy.pos[2]) < 7.5,
    boom ? '爆心=' + boom.map(v => v.toFixed(1)).join(',') : 'no explosion');
  check('爆炸后建模全部清空', C.GRENADES.list.length === 0,
    'list=' + C.GRENADES.list.length);
  check('敌人被炸掉血（球形伤害真的生效）', s.enemy.health < hp0,
    hp0 + ' → ' + s.enemy.health);
  check('爆炸动画特效在主循环里被回收（有 life 不会永久残留）',
    s.m.effects.every(f => f.type !== 'explosion'), JSON.stringify(s.m.effects.map(f => f.type)));
}
{
  const s = botScene(C, { grenades: { he: 1 }, dist: 12 });
  s.bot.slot = 4;
  s.bot.wish.throwGrenade = true;
  s.m.updateThrowables(s.bot, dt);
  check('最后一颗投完自动切回主武器，手上不再举着空手雷',
    s.bot.slot < 4 && s.bot.grenades.he === 0, 'slot=' + s.bot.slot);
}
{
  // Bot 购买：三种投掷物都要能拿得到
  const { m } = fresh(C, true);
  const b = m.addBot('CT', '买弹');
  m.mode = 'tdm';
  m.unlimitedMoney = true;      // TDM 是无限金钱，模拟中后期经济
  m.botBuy(b);
  check('Bot 会买 HE / 烟雾 / 闪光（投掷 AI 才有东西可用）',
    b.grenades.he > 0 && b.grenades.smoke > 0 && b.grenades.flash > 0,
    JSON.stringify(b.grenades));
}

console.log('\n=== 8. 爆炸动画渲染层接线（源码级） ===');
{
  const main = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8');
  const seg = main.slice(main.indexOf("fx.type === 'explosion'"), main.indexOf("fx.type === 'flash'"));
  check('渲染分支按 t/life 分段演化', seg.indexOf('fx.t / life') >= 0 && seg.indexOf('grow') >= 0);
  check('包含冲击波环 / 烟柱 / 碎片三层动画',
    seg.indexOf('冲击波') >= 0 && seg.indexOf('烟柱') >= 0 && seg.indexOf('碎片') >= 0);
  check('动画用的 life 与特效回收一致', seg.indexOf('fx.life || 0.85') >= 0);
  const gr = fs.readFileSync(path.join(ROOT, 'js', 'game', 'grenades.js'), 'utf8');
  check('HE 爆炸特效写入 life / radius（动画参数由逻辑层提供）',
    gr.indexOf('life: 0.85') >= 0 && gr.indexOf('radius: R') >= 0);
}

console.log('\n' + (fail === 0 ? '全部通过 ✅  (通过 ' + pass + ' 项)' : fail + ' 项失败 ❌ (通过 ' + pass + ' 项)'));
process.exit(fail === 0 ? 0 : 1);
