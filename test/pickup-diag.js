/**
 * 地上武器「状态保真」审计
 *
 * 需求：任何人捡起地上的枪，改装件与弹药（弹匣 + 备弹）都必须保持
 *       它被丢到地上那一刻的状态，不能变成原厂配置或满弹。
 *
 * 跑法：node test/pickup-diag.js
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

const { Match, MAPS, MODS, COL } = C;
const dt = 1 / 60;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}
const sig = (st) => st ? JSON.stringify({
  id: st.id, ammo: st.ammo, reserve: st.reserve, mods: st.mods || {}
}) : 'null';

function fresh() {
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 16 });
  m.setMap(map);
  const a = m.addLocal('T', '丢枪者');
  const b = m.addBot('T', '拾荒者');
  const foe = m.addBot('CT', '对手');
  m.startMatch();
  m.phase = 'live'; m.phaseTimer = 60;
  // 关掉拾荒者 / 对手的 AI，别让它们自己乱跑或开枪干扰
  b.isBot = false; b.bot = null;
  foe.isBot = false; foe.bot = null; foe.wish.fire = false;
  return { m, a, b, foe };
}

/** 走完「丢 → 主人走开 → 拾取者靠近 → 真实 update 循环」 */
function dropAndPick(m, owner, picker, itemPos) {
  owner.pos = [itemPos[0], 0, itemPos[1]];
  m.groundItems.length = 0;
  if (!m.dropWeapon(owner, 1)) throw new Error('dropWeapon 失败');
  const dropped = m.groundItems[0];
  const snapshot = {
    id: dropped.id, ammo: dropped.ammo, reserve: dropped.reserve,
    mods: Object.assign({}, dropped.mods || {})
  };
  owner.pos = [itemPos[0] + 9, 0, itemPos[1] + 9];   // 主人走开解锁
  picker.pos = [itemPos[0] + 0.3, 0, itemPos[1] + 0.3];
  picker.alive = true;
  picker.vel[0] = picker.vel[1] = picker.vel[2] = 0;
  const input = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, firePressed: false, use: false, yaw: 0, pitch: 0 };
  for (let i = 0; i < 30 && m.groundItems.length; i++) m.update(dt, input);
  return { snapshot, dropped, st: picker.weapons[1], left: m.groundItems.length };
}

// ---------------------------------------------------------------- 场景 1
console.log('\n=== 1. 改装枪 + 打掉弹药 → 丢下 → 队友捡起 ===');
{
  const { m, a, b } = fresh();
  a.weapons[1] = {
    id: 'ak47', ammo: 7, reserve: 23,
    mods: { magazine: 'mag_ext', optic: 'optic_4x' }
  };
  a.slot = 1;
  const before = sig(a.weapons[1]);
  const defBefore = a.weaponDef(a.weapons[1]);
  check('丢弃前改装生效（扩容后容量 45）', defBefore.mag === 45, 'mag=' + defBefore.mag);

  const r = dropAndPick(m, a, b, [2, 4]);
  check('队友确实捡起了这把枪', !!r.st && r.st.id === 'ak47' && r.left === 0, sig(r.st));
  check('弹匣弹药保持落地时的 7 发（没被补满）', r.st && r.st.ammo === 7, r.st && r.st.ammo);
  check('备弹保持落地时的 23 发', r.st && r.st.reserve === 23, r.st && r.st.reserve);
  check('改装件保持落地配置', r.st && JSON.stringify(r.st.mods || {}) === JSON.stringify(r.snapshot.mods),
    r.st && JSON.stringify(r.st.mods || {}));
  const defAfter = r.st && b.weaponDef(r.st);
  check('捡起后改装依然生效（容量仍是 45）', defAfter && defAfter.mag === 45, defAfter && defAfter.mag);
  check('落地快照与丢弃前一致', before === JSON.stringify({
    id: r.snapshot.id, ammo: r.snapshot.ammo, reserve: r.snapshot.reserve, mods: r.snapshot.mods
  }), before);
}

// ---------------------------------------------------------------- 场景 2
console.log('\n=== 2. 原厂枪 + 空弹匣，只剩备弹 ===');
{
  const { m, a, b } = fresh();
  a.weapons[1] = { id: 'ak47', ammo: 0, reserve: 11, mods: null };
  a.slot = 1;
  const r = dropAndPick(m, a, b, [-4, 6]);
  check('空弹匣状态保留（ammo=0）', r.st && r.st.ammo === 0, r.st && r.st.ammo);
  check('仅剩的 11 发备弹保留', r.st && r.st.reserve === 11, r.st && r.st.reserve);
  check('原厂配置保留（mods 不凭空长出改件）', r.st && !r.st.mods, JSON.stringify(r.st && r.st.mods));
}

// ---------------------------------------------------------------- 场景 3
console.log('\n=== 3. 阵亡掉落 → 别人捡起 ===');
{
  const { m, a, b, foe } = fresh();
  a.weapons[1] = { id: 'ak47', ammo: 19, reserve: 42, mods: { barrel: 'barrel_suppressor' } };
  a.slot = 1;
  a.pos = [3, 0, 3];
  // 走真实击杀路径（用 CT 当攻击者，否则友伤开关会把伤害挡掉）
  m.applyDamage(a, 200, 'chest', foe, 'ak47');
  const it = m.groundItems.find(x => x.id === 'ak47');
  check('阵亡时主武器掉在地上', !!it, m.groundItems.length + ' 件');
  check('落地弹药来自死者手中（19/42）', it && it.ammo === 19 && it.reserve === 42,
    it && (it.ammo + '/' + it.reserve));
  check('落地改装来自死者手中', it && it.mods && it.mods.barrel === 'barrel_suppressor',
    it && JSON.stringify(it.mods));
  if (it) {
    const d = Math.hypot(it.pos[0] - a.pos[0], it.pos[2] - a.pos[2]);
    check('落枪点在尸体轮廓外（≥0.9m，不被模型盖住）', d >= 0.9, d.toFixed(2) + 'm');
    check('仍在 1.15m 自动拾取半径内', d <= 1.15, d.toFixed(2) + 'm');
    check('落点没卡在墙里', m.spotFree(it.pos[0], it.pos[2]),
      it.pos[0].toFixed(1) + ',' + it.pos[2].toFixed(1));
    // 死者已不在 ownerId 判定（alive=false）→ 队友可立刻捡
    b.pos = [it.pos[0] + 0.3, 0, it.pos[2] + 0.3];
    const input = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, firePressed: false, use: false, yaw: 0, pitch: 0 };
    for (let i = 0; i < 30 && m.groundItems.length; i++) m.update(dt, input);
    const st = b.weapons[1];
    check('捡起后弹药仍是 19/42', st && st.ammo === 19 && st.reserve === 42,
      st && (st.ammo + '/' + st.reserve));
    check('捡起后改装仍是消音器', st && st.mods && st.mods.barrel === 'barrel_suppressor',
      st && JSON.stringify(st.mods));
  }
}

// ---------------------------------------------------------------- 场景 4
console.log('\n=== 4. mods 不能被共享引用串改 ===');
{
  const { m, a, b } = fresh();
  const lo = { magazine: 'mag_ext' };
  a.weapons[1] = { id: 'ak47', ammo: 5, reserve: 6, mods: lo };
  a.slot = 1;
  const r = dropAndPick(m, a, b, [6, -2]);
  check('落地对象不与原 mods 共享引用', r.dropped && r.dropped.mods !== lo,
    r.dropped && (r.dropped.mods === lo ? '同一对象' : '已拷贝'));
  check('捡到手里的枪也不与原 mods 共享引用', r.st && r.st.mods !== lo,
    r.st && (r.st.mods === lo ? '同一对象' : '已拷贝'));
  check('捡到的枪先带上落地改装', r.st && r.st.mods && r.st.mods.magazine === 'mag_ext',
    r.st && JSON.stringify(r.st.mods));
  // 落地对象还活着时改它的 mods，不该反向污染已经捡到手里的枪
  if (m.groundItems.length) m.groundItems[0].mods.magazine = 'mag_drum';
  // 反过来：丢弃者原对象也不该影响地上 / 手里的枪
  lo.magazine = 'mag_drum';
  check('原 mods 对象被改动后，捡到的枪不受影响（应是深拷贝）',
    r.st && r.st.mods.magazine === 'mag_ext', r.st && JSON.stringify(r.st.mods));
}

// ---------------------------------------------------------------- 场景 5
console.log('\n=== 5. 阵亡落枪点：多朝向 / 多位置都不被尸体盖住 ===');
{
  const { m, a, foe } = fresh();
  let minD = Infinity, maxD = 0, blocked = 0, n = 0;
  const badSpots = [];
  const spots = [[0, 0], [3, 4], [-6, 2], [8, -7], [-12, -9], [15, 12]];
  const yaws = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7];
  for (const s of spots) for (const yaw of yaws) {
    // 只测「人真的能站在这儿」的位置：把尸体硬塞进墙里不是真实场景
    if (!m.spotFree(s[0], s[1])) continue;
    a.alive = true; a.health = 100; a.deadTime = 0;
    a.pos = [s[0], 0, s[1]]; a.yaw = yaw;
    a.weapons[1] = { id: 'ak47', ammo: 10, reserve: 20, mods: null };
    a.slot = 1;
    m.groundItems.length = 0;
    m.applyDamage(a, 200, 'chest', foe, 'ak47');
    const it = m.groundItems[0];
    if (!it) continue;
    const d = Math.hypot(it.pos[0] - a.pos[0], it.pos[2] - a.pos[2]);
    minD = Math.min(minD, d); maxD = Math.max(maxD, d); n++;
    if (!m.spotFree(it.pos[0], it.pos[2])) {
      blocked++;
      if (badSpots.length < 8) badSpots.push([
        s[0], s[1], +yaw.toFixed(2),
        +it.pos[0].toFixed(1), +it.pos[2].toFixed(1),
        m.spotFree(s[0], s[1]) ? '起点可站' : '起点就在墙里'
      ]);
    }
  }
  check('覆盖多朝向 / 多位置样本', n >= 20, n + ' 例');
  check('所有落点都在尸体轮廓外（≥0.9m）', minD >= 0.9, '最近 ' + minD.toFixed(2) + 'm');
  check('所有落点仍在拾取半径内（≤1.15m）', maxD <= 1.15, '最远 ' + maxD.toFixed(2) + 'm');
  check('所有落点都不在墙里', blocked === 0,
    blocked + ' 处卡墙 ' + JSON.stringify(badSpots));
}

// ---------------------------------------------------------------- 场景 6
console.log('\n=== 6. 局内改装仓库不会把捡来的枪洗成自己的配置 ===');
{
  const { m, a, b } = fresh();
  a.weapons[1] = {
    id: 'ak47', ammo: 5, reserve: 6,
    mods: { barrel: 'barrel_suppressor' }
  };
  a.slot = 1;
  const r = dropAndPick(m, a, b, [-2, 8]);
  check('队友捡起带消音器的枪', r.st && r.st.mods && r.st.mods.barrel === 'barrel_suppressor',
    sig(r.st));
  check('捡来的枪带 fromGround 标记', r.st && r.st.fromGround === true,
    r.st && r.st.fromGround);
  // 丢枪者自己重新买一把 AK（属于他自己的仓库配置）
  a.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  m.refreshLoadout('ak47', { optic: 'optic_4x' });
  check('自己的枪同步成新仓库配置', a.weapons[1].mods && a.weapons[1].mods.optic === 'optic_4x',
    JSON.stringify(a.weapons[1].mods));
  check('捡来的枪改装没被洗掉', r.st && r.st.mods.barrel === 'barrel_suppressor' && !r.st.mods.optic,
    JSON.stringify(r.st && r.st.mods));
  check('捡来的枪弹药也没被补满', r.st && r.st.ammo === 5 && r.st.reserve === 6,
    r.st && (r.st.ammo + '/' + r.st.reserve));
}

// ---------------------------------------------------------------- 场景 7
console.log('\n=== 7. 捡到主武器自动切过去（捡手枪不顶掉手里的步枪）===');
{
  const input = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, firePressed: false, use: false, yaw: 0, pitch: 0 };
  /** 让 picker 走到 itemPos 上把枪捡起来 */
  const walkOnto = (m, picker, pos) => {
    picker.pos = [pos[0] + 0.3, 0, pos[1] + 0.3];
    picker.alive = true;
    picker.vel[0] = picker.vel[1] = picker.vel[2] = 0;
    for (let i = 0; i < 30 && m.groundItems.length; i++) m.update(dt, input);
  };

  // 7a：手里举着手枪 → 捡到 AK，应该直接换成 AK
  {
    const { m, a, b } = fresh();
    a.weapons[1] = { id: 'ak47', ammo: 8, reserve: 12, mods: null };
    a.slot = 1;
    delete b.weapons[1];                     // 主武器槽空出来才捡得起来
    b.weapons[2] = { id: 'glock', ammo: 20, reserve: 40, mods: null };
    b.slot = 2;
    const pos = [5, 1];
    a.pos = [pos[0], 0, pos[1]];
    m.groundItems.length = 0;
    m.dropWeapon(a, 1);
    a.pos = [pos[0] + 9, 0, pos[1] + 9];
    walkOnto(m, b, pos);
    check('7a 捡到了 AK', b.weapons[1] && b.weapons[1].id === 'ak47', sig(b.weapons[1]));
    check('7a 自动切到主武器槽（不再是手枪）', b.slot === 1, 'slot=' + b.slot);
  }

  // 7b：手里已经端着步枪 → 捡到地上的手枪，不该把手里的步枪顶掉
  {
    const { m, a, b } = fresh();
    a.weapons[2] = { id: 'glock', ammo: 20, reserve: 40, mods: null };
    a.slot = 2;
    delete b.weapons[2];                     // 副武器槽空出来才捡得起来
    b.weapons[1] = { id: 'm4', ammo: 30, reserve: 90, mods: null };
    b.slot = 1;
    const pos = [-3, 5];
    a.pos = [pos[0], 0, pos[1]];
    m.groundItems.length = 0;
    m.dropWeapon(a, 2);
    a.pos = [pos[0] + 9, 0, pos[1] + 9];
    walkOnto(m, b, pos);
    check('7b 捡到了手枪进副武器槽', !!b.weapons[2] && b.weapons[2].id === 'glock', sig(b.weapons[2]));
    check('7b 手里仍是步枪（手枪不顶枪）', b.slot === 1, 'slot=' + b.slot);
  }

  // 7c：手里是刀 → 捡到手枪应该切过去（这条是原有行为，别改坏）
  {
    const { m, a, b } = fresh();
    a.weapons[2] = { id: 'glock', ammo: 12, reserve: 30, mods: null };
    a.slot = 2;
    delete b.weapons[2];
    delete b.weapons[1];
    b.slot = 3;
    const pos = [7, -4];
    a.pos = [pos[0], 0, pos[1]];
    m.groundItems.length = 0;
    m.dropWeapon(a, 2);
    a.pos = [pos[0] + 9, 0, pos[1] + 9];
    walkOnto(m, b, pos);
    check('7c 捡到了手枪进副武器槽', !!b.weapons[2] && b.weapons[2].id === 'glock', sig(b.weapons[2]));
    check('7c 从刀切到副武器槽 2', b.slot === 2, 'slot=' + b.slot);
  }
}

console.log('\n----------------------------------------');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
