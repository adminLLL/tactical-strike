/**
 * 区域安全度矩阵 / 队内情报共享 / 枪声吸引 / 换区巡逻 / C4 撤离 —— 审计
 *
 * 需求：
 *  1) 动态更新的区域安全程度矩阵，队友之间共享信息。
 *  2) 人物被交火的枪声吸引，且优先度较高。
 *  3) 无交火、无安放拆弹等任务时，不长期在同一块区域逗留。
 *  4) C4 即将爆炸的 5~10 秒内，若 C4 附近区域安全度较高，CT 撤离爆炸区。
 *
 * 每个模块都带「反向验证」：把关键函数摘掉，断言必须抓到行为回退。
 * 跑法：node test/ai-intel-diag.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const C = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean,
  isFinite, parseFloat, parseInt, Float32Array, Float64Array, Int32Array, Uint8Array,
  performance: { now: () => 0 },
  localStorage: {
    _d: {},
    getItem(k) { return this._d[k] || null; },
    setItem(k, v) { this._d[k] = v; },
    removeItem(k) { delete this._d[k]; }
  }
};
C.window = C; C.globalThis = C;
C.document = {
  getElementById: () => null,
  createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, appendChild() {} }),
  addEventListener() {}, body: {}
};
C.devicePixelRatio = 1;
vm.createContext(C);
['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js', 'game/maps.js',
  'game/weapons.js', 'game/mods.js', 'game/entities.js', 'game/bots.js',
  'game/grenades.js', 'game/match.js']
  .forEach(f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), C, { filename: f }));

const { Match, COL, NAV, Entity } = C;
const dt = 1 / 60;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}

/** 一张干净的平地测试图：8m 间隔路点 + 两个包点，便于确定性断言 */
function diagMap() {
  const wp = [];
  for (let x = -24; x <= 24; x += 8) {
    for (let z = -24; z <= 24; z += 8) wp.push([x, 0, z]);
  }
  return {
    name: 'intel-diag', env: 'dust',
    boxes: [{ p: [0, -0.5, 0], s: [80, 1, 80], layer: 'floor' }],
    spawns: { T: [[0, 24]], CT: [[0, -24]] },
    sites: [
      { pos: [-16, 0, 16], radius: 5, name: 'A' },
      { pos: [16, 0, -16], radius: 5, name: 'B' }
    ],
    waypoints: wp, lights: []
  };
}
function fresh(mode) {
  const map = diagMap();
  const m = new Match(map, { maxRounds: 16, mode: mode || 'bomb' });
  m.setMap(map);
  m.phase = 'live'; m.phaseTimer = 999; m.time = 10;
  return { m, map };
}
const ctxOf = (m) => ({ entities: m.entities, match: m });
function botAt(m, team, x, z) {
  const e = m.addBot(team, 'B' + m.entities.length);
  e.pos = [x, 0, z]; e.yaw = 0; e.pitch = 0;
  const b = e.bot;
  b.target = null; b.targetVisible = false;
  b.lastSoundPos = null; b.lastSoundTime = -99;
  b.areaIdx = -1; b.areaDwell = 0;
  b.state = 'idle'; b.patrolGoal = null; b.patrolTimer = 0;
  return e;
}
/** 让 Bot 在同一块区域「真实地」待满 n 秒 */
function ageDwell(m, e, seconds) {
  e.bot.areaIdx = m.areaIndexOf(e.team, e.pos);
  for (let i = 0; i < Math.ceil(seconds * 60); i++) e.bot.trackDwell(dt, m);
}
const zeroInput = { f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, reload: false, use: false, plant: false,
  yaw: 0, pitch: 0 };
const shooter = (x, z, team) => ({ pos: [x, 0, z], team: team || 'T' });

console.log('\n=== A. 区域安全度矩阵 ===');
{
  const { m, map } = fresh();
  const T = m.teamIntel('T'), CT = m.teamIntel('CT');
  check('两个阵营各持一份矩阵，互不共享引用', T !== CT && T.safe !== CT.safe);
  check('网格尺寸由地图范围推导', T.cols > 0 && T.rows > 0 && T.safe.length === T.cols * T.rows,
    T.cols + '×' + T.rows + ' = ' + T.safe.length + ' 格');
  let neutral = true;
  for (let i = 0; i < T.safe.length; i++) if (Math.abs(T.safe[i] - 0.5) > 1e-6) neutral = false;
  check('初始安全度全为中性 0.5', neutral);
  check('网格索引越界返回 -1', T.idxAt([999, 0, 999]) === -1);
  check('越界查询回退到中性值', Math.abs(T.safetyAt([999, 0, 999]) - 0.5) < 1e-6);
  T.safe[0] = 0.9;
  check('改 T 的格子不会污染 CT', CT.safe[0] === 0.5);
  T.safe[0] = 0.5;
  const before = T;
  m.setMap(map);
  check('换地图会按新边界重建矩阵', m.teamIntel('T') !== before);
}

console.log('\n=== B. 动态更新 + 队友情报共享 ===');
{
  const { m } = fresh();
  const s = shooter(10, 10, 'T');
  m.shareGunfire(s);
  const T = m.teamIntel('T'), CT = m.teamIntel('CT');
  check('枪声是双方都听得见的事件', T.reports.length === 1 && CT.reports.length === 1);
  check('CT 把 T 的枪声当敌情 → 该区域安全度下降', CT.safetyAt(s.pos) < 0.45,
    CT.safetyAt(s.pos).toFixed(3));
  check('T 不把队友开火当敌情', Math.abs(T.safetyAt(s.pos) - 0.5) < 1e-6);
  m.time = 10.2; m.shareGunfire(s);
  m.time = 10.4; m.shareGunfire(s);
  check('近距连发聚合成一处「交火」', CT.reports.length === 1 && CT.reports[0].shots >= 3,
    'shots=' + (CT.reports[0] && CT.reports[0].shots));
  check('聚合的友军连发不会误压低自家矩阵',
    Math.abs(T.safetyAt(s.pos) - 0.5) < 1e-6, T.safetyAt(s.pos).toFixed(3));
  const gf = CT.bestGunfire([12, 0, 12], m.time);
  check('CT 拿到敌方交火情报', !!gf && gf.hostile === true && gf.score > 0.2,
    gf ? 'score=' + gf.score.toFixed(3) : 'null');
  const gfT = T.bestGunfire([12, 0, 12], m.time);
  check('友军开火也共享，但吸引权重更低', !!gfT && gfT.hostile === false && gf && gfT.score < gf.score);
  check('过期枪声不再吸引', CT.bestGunfire([12, 0, 12], m.time + 9) === null);
  check('太远的枪声不吸引', CT.bestGunfire([100, 0, 100], m.time) === null);
}
{
  const { m } = fresh();
  const it = m.teamIntel('CT');
  const p = [0, 0, 0];
  it.safe.fill(0.5);
  it.report({ kind: 'enemy', pos: p, t: m.time, src: 'T' });
  const sEnemy = it.safetyAt(p);
  it.safe.fill(0.5);
  it.report({ kind: 'death', pos: p, t: m.time, src: 'T' });
  const sDeath = it.safetyAt(p);
  check('目击敌人压低区域安全度', sEnemy < 0.5, sEnemy.toFixed(3));
  check('队友阵亡比目击更危险', sDeath < sEnemy, sDeath.toFixed(3));
}
{
  const { m } = fresh();
  const it = m.teamIntel('CT');
  it.applyDanger([0, 0, 0], 0.4, 8);
  const before = it.safetyAt([0, 0, 0]);
  it.tick(20, m.time + 20);           // 队伍里没有活人 → 只有衰减
  const after = it.safetyAt([0, 0, 0]);
  check('危险信息随时间衰减回中性', after > before && Math.abs(after - 0.5) < 0.06,
    before.toFixed(3) + ' → ' + after.toFixed(3));
}
{
  const { m } = fresh();
  const ct = m.addBot('CT', 'CT1'); ct.pos = [0, 0, 0];
  const it = m.teamIntel('CT');
  it.safe.fill(0.5);
  for (let i = 0; i < 8; i++) it.tick(0.25, m.time + i * 0.25);
  check('队友活着且无敌情 → 当地安全度升高', it.safetyAt([0, 0, 0]) > 0.62,
    it.safetyAt([0, 0, 0]).toFixed(3));
  it.safe.fill(0.5);
  it.report({ kind: 'enemy', pos: [0, 0, 0], t: m.time, src: 'T' });
  for (let i = 0; i < 8; i++) it.tick(0.25, m.time + i * 0.25);
  check('有敌情时不把队友所在区域误判成安全', it.safetyAt([0, 0, 0]) < 0.56,
    it.safetyAt([0, 0, 0]).toFixed(3));
}
{
  const { m } = fresh();
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
  const it = m.teamIntel('CT');
  it.tick(0.25, m.time);
  check('C4 临近引爆 → 爆炸圈写入环境危险', it.hazardAt([0, 0, 0]) > 0.2,
    it.hazardAt([0, 0, 0]).toFixed(3));
  check('环境危险不改变「战斗安全度」', Math.abs(it.safetyAt([0, 0, 0]) - 0.5) < 0.02);
  m.bomb.timer = 40;
  for (let i = 0; i < 40; i++) it.tick(0.25, m.time + 1 + i * 0.25);
  check('危险随倒计时解除而消退', it.hazardAt([0, 0, 0]) < 0.02);
}
{
  const { m } = fresh();
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
  const it = m.teamIntel('CT');
  it.safe.fill(0.85);
  check('C4 周边安全度高时如实反映', m.bombAreaSafety('CT', 9) > 0.56,
    m.bombAreaSafety('CT', 9).toFixed(3));
  it.safe.fill(0.2);
  check('C4 周边安全度低时如实反映', m.bombAreaSafety('CT', 9) < 0.56,
    m.bombAreaSafety('CT', 9).toFixed(3));
}
{
  const { m } = fresh();
  const e = m.addLocal('T', '射手');
  e.pos = [4, 0, 4]; e.slot = 1;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
  e.fireTimer = 0; e.reloading = 0; e.deployTimer = 0; e.alive = true;
  e.scoped = false; e.spread = 0; e.recoilPitch = 0; e.recoilYaw = 0;
  e.recoilIndex = 0; e.recoilLastShot = -99; e.yaw = 0; e.pitch = 0;
  m.time = 20;
  const n = m.teamIntel('CT').reports.length;
  const fired = m.fire(e);
  check('真实开火自动把枪声写进两队情报',
    fired === true && m.teamIntel('CT').reports.length > n && m.teamIntel('T').reports.length > n);
}

console.log('\n=== C. 枪声吸引（高优先级） ===');
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  m.shareGunfire(shooter(10, 10, 'T'));   // 没有真的 enemy 实体，纯靠队内共享
  m.time = 30.1;
  ct.bot.decide(dt, ctxOf(m));
  check('队友共享的枪声让远处 Bot 奔赴交火点',
    ct.bot.state === 'investigate' &&
    Math.abs(ct.bot.objective[0] - 10) < 0.01 && Math.abs(ct.bot.objective[2] - 10) < 0.01,
    ct.bot.state + ' ' + JSON.stringify(ct.bot.objective));
  // 反向验证：摘掉枪声决策就回退到守点/转点
  ct.bot.tryInvestigate = () => false;
  ct.bot.decide(dt, ctxOf(m));
  check('[反向] 摘掉枪声决策 → 不再被吸引', ct.bot.state !== 'investigate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ct.bot.decide(dt, ctxOf(m));
  check('无枪声时维持常规战术，不乱跑', ct.bot.state !== 'investigate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ageDwell(m, ct, 26);   // 超过所有角色最长的换区容忍（狙击手约 20s），断言与角色无关
  m.shareGunfire(shooter(10, 10, 'T'));
  m.time = 30.1;
  ct.bot.decide(dt, ctxOf(m));
  check('枪声优先于「长期逗留换区」', ct.bot.state === 'investigate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const t = botAt(m, 'T', 0, -20);
  t.hasBomb = true;
  m.shareGunfire(shooter(10, 10, 'CT'));
  t.bot.decide(dt, ctxOf(m));
  check('携带 C4 的 T 不被枪声拐走（硬任务优先）', t.bot.state !== 'investigate', t.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 30;
  m.shareGunfire(shooter(10, 10, 'T'));
  ct.bot.decide(dt, ctxOf(m));
  check('C4 已安放时 CT 以拆弹为优先', ct.bot.state !== 'investigate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  const enemy = new Entity({ name: 'E', team: 'T' });
  ct.bot.target = enemy; ct.bot.targetVisible = true;
  m.shareGunfire(shooter(10, 10, 'T'));
  ct.bot.decide(dt, ctxOf(m));
  check('正在对枪时不分心去查枪声', ct.bot.state !== 'investigate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  m.shareGunfire(shooter(10, 10, 'T'));
  m.time = 40;                    // 枪声已过去 10 秒
  ct.bot.decide(dt, ctxOf(m));
  check('过期枪声不会让 Bot 一直惦记', ct.bot.state !== 'investigate', ct.bot.state);
}

console.log('\n=== D. 无交火时不长期逗留 ===');
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ageDwell(m, ct, 26);   // 超过所有角色最长的换区容忍（狙击手约 20s），断言与角色无关
  check('同一区域逗留计时会累加', ct.bot.areaDwell >= 8, ct.bot.areaDwell.toFixed(1) + 's');
  ct.bot.decide(dt, ctxOf(m));
  const home = ct.bot.areaIdx;
  check('静默且逗留超时 → 换区巡逻', ct.bot.state === 'patrol' && !!ct.bot.objective, ct.bot.state);
  const g = ct.bot.objective.slice();
  check('换区目标不在原格子', m.areaIndexOf('CT', g) !== home,
    'home=' + home + ' goal=' + m.areaIndexOf('CT', g));
  ct.bot.decide(dt, ctxOf(m));
  check('巡逻目标按帧保持稳定，不来回抽搐',
    ct.bot.state === 'patrol' && ct.bot.objective[0] === g[0] && ct.bot.objective[2] === g[2]);
  // 反向验证
  ct.bot.tryRotateArea = () => false;
  ct.bot.decide(dt, ctxOf(m));
  check('[反向] 摘掉换区逻辑 → 不再巡逻', ct.bot.state !== 'patrol', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ageDwell(m, ct, 26);   // 超过所有角色最长的换区容忍（狙击手约 20s），断言与角色无关
  m.shareGunfire(shooter(10, 10, 'T'));
  m.time = 30.1;
  check('有交火枪声时不触发换区', ct.bot.canRoam(m) === false);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ageDwell(m, ct, 26);   // 超过所有角色最长的换区容忍（狙击手约 20s），断言与角色无关
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 30;
  check('有拆弹任务时不触发换区', ct.bot.canRoam(m) === false);
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  ct.bot.target = new Entity({ name: 'E', team: 'T' });
  check('正在交火时不触发换区', ct.bot.canRoam(m) === false);
}
{
  const { m } = fresh('tdm'); m.time = 30;
  const ct = botAt(m, 'CT', 0, -20);
  // 换区容忍的逗留时长按角色缩放（突破手约 5.2s / 支援约 14.5s / 狙击约 20s）。
  // 这里显式选换区最积极的「突破侦察」，专门验证「TDM 也会换区」这条主逻辑。
  ct.bot.baseRole = 'breach';
  ageDwell(m, ct, 26);   // 超过所有角色最长的换区容忍（狙击手约 20s），断言与角色无关
  ct.bot.decide(dt, ctxOf(m));
  check('团队竞技同样会主动换区', ct.bot.state === 'patrol', ct.bot.state);
}
{
  // 真跑一局静默对局：不能只靠手工灌 dwell，必须证明主循环里真的会发生
  const { m } = fresh('tdm'); m.time = 0; m.phase = 'live'; m.phaseTimer = 999;
  const b = m.addBot('CT', '独狼'); b.pos = [0, 0, -20];
  // 钉住 TDM 的随机漫游目标，让「一直待在同一块区域」这个前提确定成立；
  // 否则随机目标可能一直把 Bot 带去别的格子，断言会概率性抖动。
  const origRandomPoint = NAV.randomPoint;
  NAV.randomPoint = () => [0, 0, -20];
  let sawPatrol = false, maxDwell = 0;
  for (let i = 0; i < 60 * 40; i++) {
    m.update(dt, zeroInput);
    if (b.bot.state === 'patrol') sawPatrol = true;
    if (b.bot.areaDwell > maxDwell) maxDwell = b.bot.areaDwell;
  }
  NAV.randomPoint = origRandomPoint;
  check('[主循环] 静默 40 秒内 Bot 真的会换区', sawPatrol, 'maxDwell=' + maxDwell.toFixed(1) + 's');
}
{
  // 主循环里验证「队友共享情报」真的驱动了另一个 Bot 的决策
  const { m } = fresh('tdm'); m.time = 0; m.phase = 'live'; m.phaseTimer = 999;
  m.checkWinConditions = () => {};
  const watcher = m.addBot('CT', '听风'); watcher.pos = [0, 0, -24];
  m.addBot('CT', '开火');
  m.addBot('T', '靶子');
  m.shareGunfire(shooter(0, 16, 'T'));
  let seen = false;
  for (let i = 0; i < 60 * 3; i++) {
    m.update(dt, zeroInput);
    if (watcher.bot.state === 'investigate') seen = true;
  }
  check('[主循环] 队友共享的枪声真的让远处 Bot 去查探', seen);
}

console.log('\n=== E. 寻路按安全度加权 ===');
{
  const map = {
    name: 'nav-diag', boxes: [{ p: [0, -0.5, 0], s: [80, 1, 80], layer: 'floor' }],
    spawns: { T: [], CT: [] }, sites: [],
    waypoints: [[0, 0, 0], [8, 0, 0], [0, 0, 8], [8, 0, 8]]
  };
  COL.init(map); NAV.build(map);
  const idxAt = (x, z) => NAV.nodes.findIndex(n => n.p[0] === x && n.p[2] === z);
  const a = idxAt(0, 0), d = idxAt(8, 8);
  const plain = NAV.findNodePath(a, d);
  const weighted = NAV.findNodePath(a, d, (from, to) =>
    (from[0] === 0 && from[2] === 0 && to[0] === 8 && to[2] === 8) ? 6 : 1);
  check('不传权重时仍是纯距离最短路', plain.length === 2, JSON.stringify(plain));
  check('把一条边标成危险 → A* 改走安全路线', weighted.length > plain.length,
    JSON.stringify(weighted));
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'game', 'bots.js'), 'utf8');
  check('Bot 的 repath 确实把安全度权重传给了 A*',
    /NAV\.path\(this\.e\.pos, target, this\.pathCost\)/.test(src));
  const { m } = fresh(); m.time = 10;
  const ct = botAt(m, 'CT', 0, -20);
  ct.bot.repathTimer = -1;
  ct.bot.repath(dt, [8, 0, 8]);
  check('Bot 寻路调用无异常且产出路径', Array.isArray(ct.bot.path) && ct.bot.path.length > 0);
}

console.log('\n=== F. C4 爆炸前 CT 撤离 ===');
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 3, 3);
  ct._evacAt = 8;
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
  m.teamIntel('CT').safe.fill(0.9);
  check('倒计时 8s + 周边安全 → 撤离', m.shouldEvacuateBomb(ct) === true,
    'safe=' + m.bombAreaSafety('CT', 9).toFixed(3));
  m.bomb.timer = 20;
  check('倒计时 20s（还没到最后 10 秒）→ 不撤', m.shouldEvacuateBomb(ct) === false);
  m.bomb.timer = 8;
  m.teamIntel('CT').safe.fill(0.2);
  check('C4 附近不安全（有 T 交火）→ 继续作战/拆弹', m.shouldEvacuateBomb(ct) === false);
  m.teamIntel('CT').safe.fill(0.9);
  ct.pos = [1, 0, 1];            // 拆弹要求站在 C4 1.7m 内
  m.bomb.defuser = ct; m.bomb.defuseProgress = 0; ct.hasDefuse = true;
  check('带钳且来得及拆完 → 继续拆包（不白送一分）', m.shouldEvacuateBomb(ct) === false);
  ct.hasDefuse = false;
  check('空手拆弹来不及 → 立刻撤离保命', m.shouldEvacuateBomb(ct) === true);
  m.bomb.defuser = null; m.bomb.defuseProgress = 0;
  ct.pos = [30, 0, 30];
  check('已在爆炸圈外 → 不用撤', m.shouldEvacuateBomb(ct) === false);
  ct.pos = [3, 0, 3];
  const t = botAt(m, 'T', 3, 3); t._evacAt = 8;
  check('只针对 CT，T 继续守包', m.shouldEvacuateBomb(t) === false);
  ct.bot.target = new Entity({ name: 'E', team: 'T' }); ct.bot.targetVisible = true;
  check('正在对枪时不撤', m.shouldEvacuateBomb(ct) === false);
  ct.bot.target = null; ct.bot.targetVisible = false;
  const goal = m.evacPoint(ct);
  check('撤离点在爆炸半径之外',
    !!goal && Math.hypot(goal[0], goal[2]) >= Match.BOMB_EVAC_RADIUS + 2 - 1e-6,
    goal ? Math.hypot(goal[0], goal[2]).toFixed(1) + 'm' : 'null');
}
{
  const { m } = fresh(); m.time = 30;
  const ct = botAt(m, 'CT', 3, 3);
  ct._evacAt = 8;
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
  m.teamIntel('CT').safe.fill(0.9);
  ct.bot.decide(dt, ctxOf(m));
  check('Bot 决策进入撤离状态', ct.bot.state === 'evacuate' && !!ct.bot.objective, ct.bot.state);
  check('撤离目标远离 C4',
    Math.hypot(ct.bot.objective[0], ct.bot.objective[2]) >= Match.BOMB_EVAC_RADIUS + 2 - 1e-6);
  // 反向验证：摘掉撤离判定就回退到拆弹
  m.shouldEvacuateBomb = () => false;
  ct.bot.decide(dt, ctxOf(m));
  check('[反向] 摘掉撤离判定 → 回到拆弹', ct.bot.state !== 'evacuate', ct.bot.state);
}
{
  const { m } = fresh(); m.time = 30;
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8; m.bomb.planter = null;
  const near = m.addBot('CT', '近'); near.pos = [12, 0, 0];
  const far = m.addBot('CT', '远'); far.pos = [14, 0, 0];
  m.explodeBomb();
  check('爆炸半径与撤离判定用同一个常量', !near.alive && far.alive,
    'RADIUS=' + Match.BOMB_BLAST_RADIUS);
}
{
  // 主循环里验证 CT 真的跑出爆炸圈（不是只测一个判定函数的返回值）
  const { m } = fresh(); m.time = 0; m.phase = 'live'; m.phaseTimer = 999;
  m.checkWinConditions = () => {};
  const ct = m.addBot('CT', '撤离'); ct.pos = [3, 0, 3];
  ct._evacAt = 8; ct.hasDefuse = false;
  m.teamIntel('CT').safe.fill(0.85);
  m.bomb.planted = true; m.bomb.pos = [0, 0.2, 0]; m.bomb.timer = 8;
  let sawEvac = false, maxDist = 0, finitePos = true;
  for (let i = 0; i < 60 * 10; i++) {
    m.bomb.timer = 8;                 // 钉在撤离窗口内，别让回合提前结算
    m.update(dt, zeroInput);
    if (ct.bot.state === 'evacuate') sawEvac = true;
    maxDist = Math.max(maxDist, Math.hypot(ct.pos[0], ct.pos[2]));
    if (!Number.isFinite(ct.pos[0]) || !Number.isFinite(ct.pos[2])) finitePos = false;
  }
  check('[主循环] 安全区里 CT 真的撤出爆炸半径',
    sawEvac && maxDist >= Match.BOMB_BLAST_RADIUS + 2 && finitePos,
    'maxDist=' + maxDist.toFixed(1) + 'm');
}
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'game', 'match.js'), 'utf8');
  check('枪声情报不读敌人实时坐标（只从开火事件取快照）',
    /Match\.prototype\.shareGunfire = function \(e\)/.test(src) &&
    /e\.pos\[0\], e\.pos\[1\] \|\| 0, e\.pos\[2\]/.test(src));
}

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌') + '  (通过 ' + pass + ' 项)');
process.exit(fail === 0 ? 0 : 1);
