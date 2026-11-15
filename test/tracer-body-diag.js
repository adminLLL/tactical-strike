/**
 * 白色曳光弹道 + 存活人物碰撞体积 —— 审计
 *
 * 需求：
 *  1) 第一人称视角里那个人射出的子弹，随机一部分带白色曳光痕迹，用来显示弹道。
 *  2) 活着的人物之间有碰撞体积、不能互相穿越；死后没有碰撞体积。
 *
 * 跑法：node test/tracer-body-diag.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');

const C = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean,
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

const { Match, Entity, COL } = C;
const dt = 1 / 60;
const GAP = Match.BODY_MIN_DIST;          // 0.84
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}
const d2 = (a, b) => Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]);
const finite = (p) => p.every(v => Number.isFinite(v));
// 「分开了」必须同时有下限和上限：只判下限的话，把人推出地图 84199m 也会通过
const sepOK = (d, upper) => d >= GAP - 1e-6 && d < (upper || GAP + 0.25);

/** 一张干净的测试地图：平地 + 右侧一堵墙（x = 7.5~8.5），没有 Bot 路点 */
function diagMap() {
  return {
    name: 'diag', env: 'dust',
    boxes: [
      { p: [0, -0.5, 0], s: [80, 1, 80], layer: 'floor' },
      { p: [8, 1.5, 0], s: [1, 3, 12], layer: 'wall' }
    ],
    spawns: { T: [[0, 0]], CT: [[2, 0]] },
    sites: [], waypoints: [], lights: []
  };
}

function fresh() {
  const map = diagMap();
  const m = new Match(map, { maxRounds: 16 });
  m.setMap(map);
  const local = m.addLocal('T', '本地');
  m.phase = 'warmup'; m.phaseTimer = 999;   // 不跑回合结算 / 不复活
  return { m, local, map };
}
function addBody(m, team, name, x, z, y) {
  const e = new Entity({ name, team, x: x, y: y || 0, z: z });
  m.entities.push(e); m.teams[team].push(e);
  return e;
}
function armLocal(e) {
  e.slot = 1;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90 };
  e.fireTimer = 0; e.reloading = 0; e.deployTimer = 0;
  e.scoped = false; e.spread = 0;
  e.recoilPitch = 0; e.recoilYaw = 0; e.recoilIndex = 0; e.recoilLastShot = -99;
  e.alive = true; e.wish.fire = false;
  return e;
}
const zeroInput = { f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, reload: false, use: false, plant: false,
  yaw: 0, pitch: 0 };
const walkInput = Object.assign({}, zeroInput, { f: 1, yaw: Math.PI / 2 });

const realRandom = Math.random;
const stubRandom = (v) => { Math.random = () => v; };
const unstubRandom = () => { Math.random = realRandom; };

console.log('\n=== 1. 白色曳光弹道 ===');
{
  const { m, local } = fresh();
  armLocal(local);
  local.pos = [0, 0, 0];
  // 朝天开枪：不会打到任何人 / 任何墙，命中点落在 300m 外
  local.yaw = 0; local.pitch = 1.40;
  addBody(m, 'CT', '远处的敌人', 30, 30);

  check('曳光概率 / 白色寿命 / 普通寿命 / 长度上限常量就位',
    Match.TRACER_CHANCE === 0.38 && Match.TRACER_LIFE === 0.26 &&
    Match.TRACER_LIFE_NORMAL === 0.07 && Match.TRACER_MAX_LEN === 60,
    'chance=' + Match.TRACER_CHANCE + ' life=' + Match.TRACER_LIFE);

  stubRandom(0);
  check('[打桩] vm 内的 Math.random 已生效', C.Math.random() === 0);
  m.tracers.length = 0;
  m.fire(local);
  const w = m.tracers[0];
  check('每发子弹都生成一条曳光（弹着反馈不丢）', m.tracers.length === 1);
  check('随机命中 → 标记为白色曳光', !!w && w.white === true);
  check('白色曳光记录射出者 owner', !!w && w.owner === local);
  check('白色曳光寿命 0.26s', !!w && w.life === 0.26);
  check('白色曳光起点在枪口前方、终点有效',
    !!w && finite(w.from) && finite(w.to) && w.to[1] > w.from[1],
    w ? 'from=' + w.from.map(v => v.toFixed(2)).join(',') : 'null');
  const wLen = w ? Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1], w.to[2] - w.from[2]) : -1;
  check('打空时白色弹道截短到 60m（不横穿整张地图）', wLen > 0 && wLen <= 60.01,
    wLen.toFixed(2) + 'm');

  stubRandom(0.99);
  armLocal(local);          // 上一发留下了 fireTimer，必须重置才能再开一枪
  m.tracers.length = 0;
  m.fire(local);
  const n = m.tracers[0];
  check('[打桩] 未抽中 → 仍是普通橙黄短曳光', !!n && n.white === false && n.life === 0.07);
  const nLen = n ? Math.hypot(n.to[0] - n.from[0], n.to[1] - n.from[1], n.to[2] - n.from[2]) : -1;
  check('普通曳光的判定终点仍是 300m 外（截断只影响显示）', nLen > 250, nLen.toFixed(1) + 'm');
  unstubRandom();

  // 不打桩：统计真实随机比例，证明是「随机一部分」而不是全有 / 全无
  m.tracers.length = 0;
  let whiteCount = 0, total = 0;
  for (let i = 0; i < 300; i++) {
    armLocal(local);
    m.tracers.length = 0;
    m.fire(local);
    for (const tr of m.tracers) { total++; if (tr.white) whiteCount++; }
  }
  const ratio = whiteCount / total;
  check('300 发中白色曳光占比接近 38%（随机且有上限）',
    ratio > 0.22 && ratio < 0.55 && whiteCount > 0 && whiteCount < total,
    whiteCount + '/' + total + ' = ' + (ratio * 100).toFixed(1) + '%');

  // 概率阈值本身也要锁住，别让「随机」悄悄变成全有 / 全无
  stubRandom(0.379); armLocal(local); m.tracers.length = 0; m.fire(local);
  check('[阈值] random=0.379 < 0.38 → 白色弹道', m.tracers[0].white === true);
  stubRandom(0.381); armLocal(local); m.tracers.length = 0; m.fire(local);
  check('[阈值] random=0.381 > 0.38 → 普通火光', m.tracers[0].white === false);
  unstubRandom();

  // 打中墙：白色曳光终点必须就是弹着点，伤害 / 弹孔判定不受影响
  m.tracers.length = 0; m.effects.length = 0;
  armLocal(local);
  local.pos = [0, 0, 0]; local.yaw = Math.PI / 2; local.pitch = 0;
  stubRandom(0);
  m.fire(local);
  unstubRandom();
  const hw = m.tracers[0];
  check('[回归] 精确轴向射线也能命中墙（浮点尾巴不再让 DDA 走错格子）',
    (function () {
      const r = COL.raycast([0, 1.62, 0], [1, 0, 0], 300);
      return r.hit && Math.abs(r.dist - 7.5) < 0.05;
    })());
  check('命中墙面时白色弹道终点 = 弹着点（近距离不截断）',
    !!hw && Math.abs(hw.to[0] - 7.5) < 0.05 && hw.to[0] < 60,
    hw ? 'x=' + hw.to[0].toFixed(2) : 'null');
  check('白色曳光不影响命中判定（墙面弹孔照常生成）',
    m.effects.some(fx => fx.type === 'hole'));

  // 渲染判定（含观战切换 / 敌方子弹 / C4 俯视）
  const mate = addBody(m, 'T', '队友', 12, 12);
  const enemy = m.entities.find(e => e.team === 'CT');
  const whiteTr = { white: true, owner: local };
  const botTr = { white: true, owner: mate };
  check('自己射出的白色子弹 → 显示白色弹道', Match.isFirstPersonTracer(whiteTr, local) === true);
  check('敌人射出的白色子弹 → 仍画普通火光',
    Match.isFirstPersonTracer({ white: true, owner: enemy }, local) === false);
  check('未抽中白色的子弹 → 不显示白色弹道',
    Match.isFirstPersonTracer({ white: false, owner: local }, local) === false);
  check('C4 俯视 / 自由视角（fpOwner=null）→ 不显示白色弹道',
    Match.isFirstPersonTracer(whiteTr, null) === false);
  check('观战切到队友 → 白色弹道跟着切到队友射出的子弹',
    Match.isFirstPersonTracer(botTr, mate) === true && Match.isFirstPersonTracer(botTr, local) === false);

  // 寿命：普通 0.07s 先消失，白色 0.26s 才淡出
  const { m: m2, local: l2 } = fresh();
  armLocal(l2); l2.pos = [0, 0, 0];
  m2.tracers.push({ from: [0, 1.6, 0], to: [0, 20, 0], t: 0, white: false, owner: l2, life: 0.07 });
  m2.tracers.push({ from: [0, 1.6, 0], to: [0, 20, 0], t: 0, white: true, owner: l2, life: 0.26 });
  m2.update(0.10, zeroInput);
  check('0.10s 后普通曳光已消失、白色弹道仍在',
    m2.tracers.length === 1 && m2.tracers[0].white === true,
    '剩余=' + m2.tracers.length);
  m2.update(0.20, zeroInput);
  check('0.30s 后白色弹道也淡出（不会永久留在画面上）', m2.tracers.length === 0);
}

console.log('\n=== 2. 存活人物碰撞体积 ===');
{
  const { m, local } = fresh();

  check('人物碰撞体直径常量 = 0.84m', Math.abs(GAP - 0.84) < 1e-9, GAP.toFixed(2));

  // 两人相距 0.2m
  const b = addBody(m, 'T', '队友A', 0.2, 0);
  local.pos = [0, 0, 0];
  m.separateBodies();
  check('两个活人重叠 → 被推开到 ≥ 0.84m', sepOK(d2(local, b)), d2(local, b).toFixed(3) + 'm');

  // 完全重合（出生点撞车）
  local.pos = [0, 0, 0]; b.pos = [0, 0, 0];
  m.separateBodies();
  check('完全重合也能分开，且不产生 NaN',
    sepOK(d2(local, b)) && finite(local.pos) && finite(b.pos),
    d2(local, b).toFixed(3) + 'm');

  // 三人挤成一团
  const c = addBody(m, 'CT', '敌人C', 0.1, 0.1);
  local.pos = [0, 0, 0]; b.pos = [0.1, 0, 0.1]; c.pos = [0.2, 0, 0];
  m.separateBodies();
  check('三人挤成一团 → 两两都分开（多轮迭代收敛）',
    sepOK(d2(local, b), 3) && sepOK(d2(local, c), 3) && sepOK(d2(b, c), 3),
    [d2(local, b), d2(local, c), d2(b, c)].map(v => v.toFixed(2)).join(' / '));

  // 本地玩家「质量」更大
  c.pos = [30, 0, 30];
  local.pos = [0, 0, 0]; b.pos = [0.2, 0, 0];
  const la = local.pos.slice(), ba = b.pos.slice();
  m.separateBodies();
  const moveL = Math.hypot(local.pos[0] - la[0], local.pos[2] - la[2]);
  const moveB = Math.hypot(b.pos[0] - ba[0], b.pos[2] - ba[2]);
  check('本地玩家更难被 Bot 挤动（只让 20%）', moveL < moveB * 0.5,
    '玩家 ' + moveL.toFixed(3) + 'm / Bot ' + moveB.toFixed(3) + 'm');

  // 上下错层不算碰撞
  local.pos = [0, 3, 0]; b.pos = [0, 0, 0];
  m.separateBodies();
  check('上下错层（楼上 / 楼下）不互相推开', d2(local, b) < 1e-9, d2(local, b).toFixed(3) + 'm');

  // 墙边分离：不能把人挤进墙里
  local.pos = [6.8, 0, 0]; b.pos = [7.0, 0, 0];
  m.separateBodies();
  check('贴墙分离后两人都没卡进墙里',
    m.spotFree(local.pos[0], local.pos[2]) && m.spotFree(b.pos[0], b.pos[2]),
    'x=' + local.pos[0].toFixed(2) + ' / ' + b.pos[0].toFixed(2));
  check('贴墙一侧推不动时，份额转给另一侧，仍然分得开',
    sepOK(d2(local, b)), d2(local, b).toFixed(3) + 'm');

  // 尸体：完全不参与碰撞
  const dead = addBody(m, 'CT', '尸体', 0, 0);
  dead.alive = false;
  local.pos = [0, 0, 0]; b.pos = [30, 0, 30];
  m.separateBodies();
  check('活人与尸体重合 → 活人不会被推开',
    Math.abs(local.pos[0]) < 1e-9 && Math.abs(local.pos[2]) < 1e-9,
    'pos=' + local.pos.map(v => v.toFixed(2)).join(','));
  check('尸体本身也不会被推开', dead.pos[0] === 0 && dead.pos[2] === 0);

  // 动态穿过尸体：主循环里跑 1.5 秒，活人应能越过尸体所在位置
  armLocal(local);
  local.pos = [-3, 0, 0]; local.yaw = Math.PI / 2;
  dead.pos = [0, 0, 0]; dead.alive = false;
  b.alive = false; c.alive = false;
  for (let i = 0; i < 90; i++) m.update(dt, walkInput);
  check('正常走路能穿过尸体所在位置（尸体不挡路）', local.pos[0] > 2,
    'x=' + local.pos[0].toFixed(2) + 'm');

  // 主循环自动调用分离（不是只有手动调才生效）
  const { m: m3, local: l3 } = fresh();
  const x = addBody(m3, 'CT', '贴脸敌人', 0.15, 0);
  l3.pos = [0, 0, 0];
  m3.update(dt, zeroInput);
  check('主循环 update() 里自动分离，杜绝一步跨进对方身体',
    sepOK(d2(l3, x)), d2(l3, x).toFixed(3) + 'm');

  // 两个活人不能互相穿越：持续朝对方走，最终仍保持间距
  const { m: m4, local: l4 } = fresh();
  const blocker = addBody(m4, 'CT', '挡路者', 2, 0);
  l4.pos = [-2, 0, 0];
  for (let i = 0; i < 150; i++) m4.update(dt, walkInput);
  check('持续朝活人冲过去也穿不过去（始终 ≥ 0.84m）',
    d2(l4, blocker) >= GAP - 0.02 && d2(l4, blocker) < GAP + 0.6,
    'x=' + l4.pos[0].toFixed(2) + ' 间距=' + d2(l4, blocker).toFixed(3) + 'm');
}

console.log('\n=== 3. 反向验证（旧行为应被抓到）===');
{
  const orig = C.Match.prototype.separateBodies;
  C.Match.prototype.separateBodies = function () {};
  const { m, local } = fresh();
  const b = addBody(m, 'T', '队友', 0.2, 0);
  local.pos = [0, 0, 0];
  m.separateBodies();
  check('[反向] 摘掉分离逻辑后两人依旧重叠（上面的断言确实有效）',
    d2(local, b) < GAP, d2(local, b).toFixed(3) + 'm');
  C.Match.prototype.separateBodies = orig;

  check('[反向] 旧样式曳光（无 white / owner）不会被判成白色弹道',
    Match.isFirstPersonTracer({ from: [0, 0, 0], to: [1, 1, 1], t: 0 },
      { id: 1 }) === false);
  check('[反向] 恢复分离逻辑后同一场景能正常分开',
    (function () {
      const f = fresh();
      const q = addBody(f.m, 'T', '队友', 0.2, 0);
      f.local.pos = [0, 0, 0];
      f.m.separateBodies();
      return sepOK(d2(f.local, q));
    })());
}

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌') + '（通过 ' + pass + ' 项）\n');
process.exit(fail === 0 ? 0 : 1);
