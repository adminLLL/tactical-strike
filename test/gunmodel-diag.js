/**
 * 枪械积木（gunBlocks）审计
 *
 * 需求：第一人称视角模型 / Bot 第三人称手持 / 地上掉落的枪
 *       三处必须用「同一套积木」画出来，不能各写一份简化版。
 *
 * 跑法：node test/gunmodel-diag.js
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

const { Match, MAPS, WEAPONS, Entity } = C;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  console.log('  ' + (cond ? '✓' : '✗') + ' ' + name + (detail !== undefined ? '  → ' + detail : ''));
  if (cond) pass++; else fail++;
}

const GUNS = ['glock', 'usp', 'deagle', 'mp9', 'ak47', 'm4', 'galil', 'awp', 'xm1014', 'm249'];
const src = (rel) => fs.readFileSync(path.join(__dirname, '..', 'js', rel), 'utf8');
const entSrc = src('game/entities.js');

// ---------------------------------------------------------------- 1
console.log('\n=== 1. 每把枪都能拆出积木，且数值合法 ===');
{
  check('Entity.gunBlocks 已对外暴露', typeof Entity.gunBlocks === 'function');
  check('Entity.emitGunBlocks 已对外暴露', typeof Entity.emitGunBlocks === 'function');
  let bad = [], minN = Infinity, maxN = 0;
  for (const id of GUNS) {
    const w = WEAPONS.get(id);
    const blocks = Entity.gunBlocks(w, null);
    if (!blocks.length) { bad.push(id + ':空'); continue; }
    minN = Math.min(minN, blocks.length); maxN = Math.max(maxN, blocks.length);
    for (const b of blocks) {
      if (b.length < 8) { bad.push(id + ':字段不足'); break; }
      for (let i = 0; i < 6; i++) {
        if (!isFinite(b[i])) { bad.push(id + ':非有限数'); break; }
      }
      for (let i = 3; i < 6; i++) {
        if (!(b[i] > 0)) { bad.push(id + ':尺寸<=0 ' + b[i]); break; }
      }
      if (typeof b[6] !== 'string' || !b[6]) { bad.push(id + ':缺材质层'); break; }
      if (!Array.isArray(b[7]) || b[7].length !== 4) { bad.push(id + ':缺颜色'); break; }
    }
  }
  check('10 把枪全部拆出积木', bad.length === 0, bad.slice(0, 6).join(' | ') || 'ok');
  check('积木数量落在合理区间（4~20 块）', minN >= 4 && maxN <= 20, minN + '~' + maxN + ' 块');
}

// ---------------------------------------------------------------- 2
console.log('\n=== 2. 型号识别件真的存在（不是所有枪都长一样）===');
{
  const layerOf = (id) => {
    const b = Entity.gunBlocks(WEAPONS.get(id), null);
    return b.map(x => x[6]);
  };
  const ak = layerOf('ak47'), m4 = layerOf('m4'), awp = layerOf('awp');
  check('AK 有木质部件（木护木 / 木枪托）', ak.filter(l => l === 'gun_wood').length >= 2,
    ak.filter(l => l === 'gun_wood').length + ' 件木质');
  check('M4 没有木质部件（全金属 / 聚合物）', m4.indexOf('gun_wood') < 0,
    m4.join(','));
  check('AWP 有木质部件（大枪托）', awp.indexOf('gun_wood') >= 0, awp.join(','));
  // 每把枪的积木签名（材质层 + 尺寸）必须互不相同
  const sigs = new Set();
  let dup = [];
  for (const id of GUNS) {
    const s = Entity.gunBlocks(WEAPONS.get(id), null)
      .map(b => b[6] + ':' + [3, 4, 5].map(i => b[i].toFixed(3)).join('/')).join('|');
    if (sigs.has(s)) dup.push(id); else sigs.add(s);
  }
  check('10 把枪的积木签名互不重复', dup.length === 0, dup.join(',') || sigs.size + ' 种');
  // 长度：AWP 应该明显比手枪长
  const len = (id) => Entity.gunBlocks(WEAPONS.get(id), null).reduce((a, b) => a + b[5], 0);
  check('AWP 总长度 > 手枪总长度', len('awp') > len('glock') * 1.8,
    len('awp').toFixed(2) + ' vs ' + len('glock').toFixed(2) + ' m');
}

// ---------------------------------------------------------------- 3
console.log('\n=== 3. 改装件会改变积木（不是摆设）===');
{
  const base = Entity.gunBlocks(WEAPONS.get('ak47'), null).length;
  const withOpt = Entity.gunBlocks(WEAPONS.get('ak47'), { optic: 'optic_x4' }).length;
  const withSil = Entity.gunBlocks(WEAPONS.get('ak47'), { barrel: 'barrel_silencer' }).length;
  const withExt = Entity.gunBlocks(WEAPONS.get('ak47'), { magazine: 'mag_ext' }).length;
  check('装 4 倍镜后多出瞄具积木', withOpt > base, base + ' → ' + withOpt);
  check('装消音器后多出枪口装置', withSil > base, base + ' → ' + withSil);
  const blocks = Entity.gunBlocks(WEAPONS.get('ak47'), { magazine: 'mag_ext' });
  const shortBlocks = Entity.gunBlocks(WEAPONS.get('ak47'), { magazine: 'mag_quick' });
  const magH = (bs) => Math.max.apply(null, bs.filter(b => b[6] === 'gun_polymer').map(b => b[4]));
  check('扩容弹匣比快速弹匣更长', magH(blocks) > magH(shortBlocks),
    magH(blocks).toFixed(3) + ' vs ' + magH(shortBlocks).toFixed(3));
  check('默认弹匣没被改件顶掉', withExt === base, base + ' → ' + withExt);
  // 换弹时弹匣下坠（第一人称 opt.magDrop）
  const dropped = Entity.gunBlocks(WEAPONS.get('ak47'), null, { magDrop: 0.242 });
  const yOf = (bs) => Math.min.apply(null, bs.map(b => b[1]));
  check('magDrop 会让弹匣往下掉', yOf(dropped) < yOf(Entity.gunBlocks(WEAPONS.get('ak47'), null)),
    yOf(dropped).toFixed(3) + ' < ' + yOf(Entity.gunBlocks(WEAPONS.get('ak47'), null)).toFixed(3));
}

// ---------------------------------------------------------------- 4
console.log('\n=== 4. emitGunBlocks 逐块输出，缩放只影响大小 ===');
{
  const calls = [];
  const emit = (mat, layer, tint) => calls.push({ snap: mat.slice(), layer, tint });
  const base = C.M.mat4();
  const blocks = Entity.gunBlocks(WEAPONS.get('m4'), null);
  Entity.emitGunBlocks(blocks, base, 1, emit);
  check('每个积木都 emit 了一次', calls.length === blocks.length, calls.length + '/' + blocks.length);
  // emitBlocks 复用同一个 mat4 对象（R.addInstance 会拷贝），所以这里要比「emit 那一刻的快照」
  check('每块积木的位置互不相同', new Set(calls.map(c => c.snap.join(','))).size === calls.length,
    new Set(calls.map(c => c.snap.join(','))).size + ' 个不同位置');

  // 缩放 0.62（第一人称）后，世界坐标的包围盒应该正好缩到 62%
  const spread = (scale) => {
    const out = [];
    Entity.emitGunBlocks(Entity.gunBlocks(WEAPONS.get('m4'), null), C.M.mat4(), scale,
      (m) => out.push(m.slice()));
    let lo = Infinity, hi = -Infinity;
    for (const m of out) {
      for (const i of [12, 13, 14]) { lo = Math.min(lo, m[i]); hi = Math.max(hi, m[i]); }
    }
    return hi - lo;
  };
  const s1 = spread(1), s062 = spread(0.62);
  check('缩放到 0.62 后包围盒同步缩小', Math.abs(s062 / s1 - 0.62) < 0.02,
    (s062 / s1).toFixed(3));
}

// ---------------------------------------------------------------- 5
console.log('\n=== 5. 三处渲染确实共用同一套积木（反相验证）===');
{
  check('第一人称用 gunBlocks（带 VM_SCALE）',
    entSrc.indexOf('emitBlocks(gunBlocks(w, w.mods || {}, { magDrop: magDrop }), baseFp, VM_SCALE') >= 0);
  check('第三人称用 gunBlocks（scale = 1）',
    entSrc.indexOf('emitBlocks(gunBlocks(w, w.mods || {}), base, 1') >= 0);
  const mainSrc = src('main.js');
  check('地上掉落的枪用 emitGunBlocks',
    mainSrc.indexOf('E.emitGunBlocks(E.gunBlocks(w, it.mods), gBase, 1') >= 0);
  check('[反向] 旧的手写识别件表 GUN_ACCENT 已彻底移除',
    entSrc.indexOf('GUN_ACCENT') < 0);
  check('[反向] 第三人称不再自己拼枪管/枪托',
    entSrc.indexOf("MGet('stock')") < 0);
  const matchSrc = src('game/match.js');
  check('[反向] 捡到主武器必须自动切过去',
    matchSrc.indexOf('else if (slot === 1 || e.slot === 3) e.switchSlot(slot);') >= 0);
  check('[反向] 旧行为（只在拿刀时才切）已不存在',
    matchSrc.indexOf('else if (e.slot === 3) e.switchSlot(slot);') < 0);
}

// ---------------------------------------------------------------- 6
console.log('\n=== 6. 第一人称真的画出木质部件（AK）===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 16 });
  m.setMap(map);
  const e = m.addLocal('T', '射手');
  m.startMatch();
  e.alive = true;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.slot = 1;
  e.bob = 0; e.bobAmount = 0;
  const got = [];
  const R = {
    addInstance(mat, layer, tint, opts) { got.push({ layer, view: !!(opts && opts.view) }); },
    addSprite() {}
  };
  e.drawViewModel(R, { recoilKick: 0, swayX: 0, swayY: 0 });
  const viewOnly = got.filter(g => g.view);
  const wood = got.filter(g => g.layer === 'gun_wood');
  check('第一人称画出了多个部件', viewOnly.length >= 5, viewOnly.length + ' 块');
  check('AK 在第一人称有木质部件', wood.length >= 2, wood.length + ' 块木质');
  check('所有部件都进的是视角模型批次（view）', viewOnly.length === got.length,
    viewOnly.length + '/' + got.length);
  const muzzle = e.vmMuzzle;
  check('枪口位置被算出（供枪口火焰对齐）',
    !!muzzle && isFinite(muzzle[0]) && isFinite(muzzle[1]) && isFinite(muzzle[2]),
    muzzle.map(v => v.toFixed(3)).join(', '));
  check('枪口在相机前上方（-z 前 / y 略低）',
    muzzle[2] < -0.5 && muzzle[1] < 0 && muzzle[1] > -0.6,
    'y=' + muzzle[1].toFixed(3) + ' z=' + muzzle[2].toFixed(3));
}

console.log('\n----------------------------------------');
console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
