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
  // ⚠️ 弹匣相关的断言必须用 m4：AK 的弹匣由 GUN_KIT 自己提供（弯弹匣），
  //    不走通用弹匣，用它测容量改件会测到那块固定尺寸的弯弹匣上。
  const blocks = Entity.gunBlocks(WEAPONS.get('m4'), { magazine: 'mag_ext' });
  const shortBlocks = Entity.gunBlocks(WEAPONS.get('m4'), { magazine: 'mag_quick' });
  const magH = (bs) => Math.max.apply(null, bs.filter(b => b[6] === 'gun_polymer').map(b => b[4]));
  check('扩容弹匣比快速弹匣更长', magH(blocks) > magH(shortBlocks),
    magH(blocks).toFixed(3) + ' vs ' + magH(shortBlocks).toFixed(3));
  check('默认弹匣没被改件顶掉', withExt === base, base + ' → ' + withExt);
  // 换弹时弹匣下坠（第一人称 opt.magDrop）
  const dropped = Entity.gunBlocks(WEAPONS.get('m4'), null, { magDrop: 0.242 });
  const yOf = (bs) => Math.min.apply(null, bs.map(b => b[1]));
  check('magDrop 会让弹匣往下掉', yOf(dropped) < yOf(Entity.gunBlocks(WEAPONS.get('m4'), null)),
    yOf(dropped).toFixed(3) + ' < ' + yOf(Entity.gunBlocks(WEAPONS.get('m4'), null)).toFixed(3));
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
// ---------------------------------------------------------------- 7
console.log('');
console.log('=== 7. 每个部件都贴在枪身上（不浮空、不埋没）===');
{
  // 用户反馈：「更改枪管，改件建模浮空了。比如格洛克装消音器，消音器浮空。」
  // 根因：部件按「枪身半长 + 固定偏移」摆，装长枪管/消音器时偏移没跟着走，
  //       于是零件飘在枪口前面。另一头的问题是零件完全埋在枪身里，直接看不见。
  // 这里用包围盒做两个硬断言：所有积木与枪身连通（不浮空），且没有一块完全藏在枪身内。
  const box = (b) => {
    const hx = b[3] / 2, hy = b[4] / 2, hz = b[5] / 2;
    const p = Math.abs(b[9] || 0), y = Math.abs(b[8] || 0);
    const ey = Math.abs(hy * Math.cos(p)) + Math.abs(hz * Math.sin(p));
    const ez = Math.abs(hz * Math.cos(p)) + Math.abs(hy * Math.sin(p));
    const ex = Math.abs(hx * Math.cos(y)) + Math.abs(ez * Math.sin(y));
    const ez2 = Math.abs(ez * Math.cos(y)) + Math.abs(hx * Math.sin(y));
    return { x0: b[0] - ex, x1: b[0] + ex, y0: b[1] - ey, y1: b[1] + ey, z0: b[2] - ez2, z1: b[2] + ez2 };
  };
  const touch = (a, b, t) =>
    a.x0 <= b.x1 + t && b.x0 <= a.x1 + t &&
    a.y0 <= b.y1 + t && b.y0 <= a.y1 + t &&
    a.z0 <= b.z1 + t && b.z0 <= a.z1 + t;

  const MODSETS = [
    {}, { barrel: 'barrel_long' }, { barrel: 'barrel_short' }, { barrel: 'barrel_flash' },
    { barrel: 'barrel_silencer' }, { foregrip: 'grip_bipod' }, { foregrip: 'grip_vert' },
    { foregrip: 'grip_laser' }, { foregrip: 'grip_angled' }, { optic: 'optic_x4' },
    { optic: 'optic_x2' }, { optic: 'optic_red' }, { optic: 'optic_holo' },
    { magazine: 'mag_ext' }, { magazine: 'mag_quick' }, { stock: 'stock_buffer' },
    { stock: 'stock_fold' }, { stock: 'stock_none' }, { rearGrip: 'rear_light' },
    { barrel: 'barrel_silencer', optic: 'optic_x4', foregrip: 'grip_bipod', magazine: 'mag_ext', stock: 'stock_buffer' }
  ];

  const float = [], buried = [];
  for (const id of GUNS) {
    const w = WEAPONS.get(id);
    for (const mods of MODSETS) {
      const bs = Entity.gunBlocks(w, mods);
      const abs = bs.map(box);
      // 连通性：从枪身出发，能摸到全部积木
      const seen = new Set([0]), q = [0];
      while (q.length) {
        const i = q.pop();
        for (let j = 0; j < abs.length; j++) {
          if (seen.has(j) || !touch(abs[i], abs[j], 0.004)) continue;
          seen.add(j); q.push(j);
        }
      }
      if (seen.size !== abs.length) {
        const lost = [];
        for (let j = 0; j < abs.length; j++) if (!seen.has(j)) lost.push(j);
        float.push(id + ' ' + JSON.stringify(mods) + ' → 块' + lost.join('/'));
      }
      // 埋没：完全落在枪身包围盒内部就永远看不见
      const body = abs[0];
      for (let j = 1; j < abs.length; j++) {
        const a = abs[j];
        if (a.x0 > body.x0 + 0.004 && a.x1 < body.x1 - 0.004 &&
            a.y0 > body.y0 + 0.004 && a.y1 < body.y1 - 0.004 &&
            a.z0 > body.z0 + 0.004 && a.z1 < body.z1 - 0.004) {
          buried.push(id + ' ' + JSON.stringify(mods) + ' → 块' + j);
        }
      }
    }
  }
  check('没有任何部件浮空（全部与枪身连通）', float.length === 0, float.slice(0, 4).join(' | ') || 'ok');
  check('没有部件完全埋在枪身里（否则等于没画）', buried.length === 0, buried.slice(0, 4).join(' | ') || 'ok');

  // 用户点名的那个例子：格洛克 + 消音器，消音器必须压住枪口
  const gl = Entity.gunBlocks(WEAPONS.get('glock'), { barrel: 'barrel_silencer' });
  const bodyG = box(gl[0]);
  const boxes = gl.map(box);
  // 取最靠前的那块（枪口装置），它必须往回收，跟枪口连上
  let front = 1;
  for (let j = 2; j < boxes.length; j++) if (boxes[j].z0 < boxes[front].z0) front = j;
  const overlap = bodyG.z0 - boxes[front].z1;   // >0 表示最前面的料已经退到枪口之后
  check('格洛克消音器紧贴枪口（这是用户报的那个 bug）', overlap < 0.004,
    '前端件 z0=' + boxes[front].z0.toFixed(3) + ' z1=' + boxes[front].z1.toFixed(3) +
    ' / 枪口 z=' + bodyG.z0.toFixed(3) + ' 重叠 ' + (-overlap * 1000).toFixed(1) + 'mm');
}

// ---------------------------------------------------------------- 8
console.log('');
console.log('=== 8. Bot 各自一套随机改装（不是人人同款）===');
{
  const map = MAPS[0];
  const m = new Match(map, { maxRounds: 16 });
  m.setMap(map);
  const mkBot = () => { const b = new Entity({ isBot: true, team: 'T', name: 'bot' }); m.entities.push(b); return b; };
  const bots = [mkBot(), mkBot(), mkBot(), mkBot(), mkBot(), mkBot()];

  const sets = bots.map(b => m.botMods(b, 'ak47'));
  const sig = sets.map(s => s ? JSON.stringify(s, Object.keys(s).sort()) : 'null');
  check('Bot 能拿到一套改装', sets.some(s => s && Object.keys(s).length > 0),
    sets.map(s => s ? Object.keys(s).length + '位' : '空').join(','));
  check('同一把枪在不同 Bot 手里不一样', new Set(sig).size >= 3,
    new Set(sig).size + ' 种 / ' + bots.length + ' 个 Bot');
  check('同一个 Bot 反复取到的永远是同一套（不会每局变脸）',
    JSON.stringify(m.botMods(bots[0], 'ak47')) === JSON.stringify(sets[0]));

  // 所有选出来的件都必须是这个位的合法件
  const illegal = [];
  for (const b of bots) {
    for (const gid of ['ak47', 'glock', 'awp', 'm249']) {
      const s = m.botMods(b, gid);
      if (!s) continue;
      const w = WEAPONS.get(gid);
      for (const slot in s) {
        if (C.MODS.slotApplies && !C.MODS.slotApplies(slot, w)) illegal.push(gid + ':' + slot);
        const p = C.MODS.getPart(slot, s[slot]);
        if (!p) illegal.push(gid + ':' + slot + '=' + s[slot]);
        else if (p.def) illegal.push(gid + ':默认件占位 ' + slot);
      }
    }
  }
  check('改装件的槽位与件 id 都合法（不含默认件）', illegal.length === 0, illegal.slice(0, 4).join(' | ') || 'ok');

  // 手枪没有枪托/前握把/瞄具位
  const pistolSet = m.botMods(bots[0], 'glock') || {};
  check('手枪不会被塞进枪托/前握把这些位',
    !pistolSet.stock && !pistolSet.foregrip && !pistolSet.optic,
    JSON.stringify(pistolSet));

  // 集成：出生时 Bot 的手枪就带着自己的改装
  m.startMatch();
  const bot = m.entities.filter(e => e.isBot)[0] || bots[0];
  m.resetEntityForTDM(bot);
  const pw = bot.weapons[2];
  check('Bot 出生自带的手枪带着自己的改装', !!pw && !!pw.mods,
    pw ? JSON.stringify(pw.mods) : '没手枪');
  check('Bot 的改装不是玩家仓库那份',
    JSON.stringify(pw && pw.mods) === JSON.stringify(m.botMods(bot, pw.id)));

  // 玩家改仓库不能把 Bot 的枪洗成自己的
  bot.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: m.botMods(bot, 'ak47') };
  const before = JSON.stringify(bot.weapons[1].mods);
  m.refreshLoadout('ak47', { barrel: 'barrel_long' });
  check('玩家改仓库不会洗掉 Bot 的改装', JSON.stringify(bot.weapons[1].mods) === before);
}

console.log('通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
