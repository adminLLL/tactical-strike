/* ============================================================
   fx-diag.js — 武器动画 / 开镜精度 / 弹痕 的实测诊断
   运行: node test/fx-diag.js
   说明: 只做纯逻辑验证（不需要浏览器）。视图模型的视觉表现
         由 test/browsercheck.js 的截图验证。
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

const window = {
  document: {
    createElement: () => ({ getContext: () => ({}), style: {}, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } } }),
    body: { addEventListener() { }, appendChild() { } },
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener() { }
  },
  devicePixelRatio: 1,
  addEventListener() { },
  localStorage: { getItem: () => null, setItem: () => { } },
  requestAnimationFrame: () => 0
};
window.window = window;
const ctx = vm.createContext(window);
const FILES = [
  'js/util/math.js', 'js/util/rng.js',
  'js/game/collision.js', 'js/engine/nav.js', 'js/game/maps.js',
  'js/game/weapons.js', 'js/game/mods.js',
  'js/game/entities.js', 'js/game/bots.js', 'js/game/grenades.js',
  'js/game/match.js', 'js/game/buymenu.js',
  'js/ui/hud.js', 'js/ui/menu.js'
];
for (const f of FILES) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const { MAPS, Match, WEAPONS, M } = window;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};

function line(t) { console.log('\n—— ' + t + ' ——'); }
function ok(b) { return b ? '✅' : '❌'; }

/* ---------------- 1. 狙击开镜精度 ---------------- */
line('1. 狙击开镜精度');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', '靶子');
  m.startMatch();
  const e = m.local;
  const foe = m.entities.find(x => x.isBot);
  e.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
  e.slot = 1; e.deployTimer = 0; e.fireTimer = 0; e.reloading = 0;
  e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;

  // 把靶子放到正前方 25m，玩家瞄胸口
  e.pos[0] = 0; e.pos[2] = 0; e.yaw = 0; e.pitch = -0.0128;
  foe.pos[0] = 0; foe.pos[2] = -25; foe.pos[1] = 0;
  foe.alive = true; foe.health = 100;

  const w = WEAPONS.get('awp');
  // 腰射
  e.scoped = false;
  const spHip = m.currentSpread(e);
  // 开镜静止
  e.scoped = true; e.zoom = w.scope.zoom;
  const spScope = m.currentSpread(e);
  // 开镜移动
  const oldSpeed = e.speed;
  e.speed = () => 3.0;
  const spMove = m.currentSpread(e);
  e.speed = oldSpeed;

  console.log('  腰射散布      = ' + spHip.toFixed(3) + '°');
  console.log('  开镜静止散布  = ' + spScope.toFixed(3) + '°  ' + ok(spScope === 0));
  console.log('  开镜移动散布  = ' + spMove.toFixed(3) + '°  ' + ok(spMove > 0 && spMove < spHip));

  // 开镜静止开火 → 必中
  e.scoped = true; e.fireTimer = 0; e.deployTimer = 0;
  const hp0 = foe.health;
  const fired = m.fire(e);
  console.log('  开镜开火: fired=' + fired + ' 靶子掉血=' + (hp0 - foe.health) +
    '  ' + ok(hp0 - foe.health > 0));
  console.log('  开火后仍保持开镜: ' + ok(e.scoped === true));

  // 连续 5 发全部命中（开镜静止 = 必中）
  let hits = 0;
  for (let i = 0; i < 5; i++) {
    foe.health = 100; foe.alive = true;
    e.scoped = true; e.fireTimer = 0; e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;
    m.fire(e);
    if (foe.health < 100) hits++;
  }
  console.log('  静止开镜连开 5 发命中: ' + hits + '/5  ' + ok(hits === 5));
}

/* ---------------- 2. 开火后坐视觉 / 切枪 / 换弹动画计时 ---------------- */
line('2. 动画计时');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  const e = m.local;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.weapons[2] = { id: 'glock', ammo: 20, reserve: 60, mods: null };
  e.slot = 1; e.deployTimer = 0; e.fireTimer = 0;

  // 开火 → vmKick
  m.fire(e);
  console.log('  开火后 vmKick = ' + e.vmKick.toFixed(2) + '  ' + ok(e.vmKick > 0.9));
  const ctx = { entities: m.entities, match: m, local: m.local, effects: m.effects };
  for (let i = 0; i < 20; i++) e.update(1 / 60, ctx);
  console.log('  0.33 秒后 vmKick = ' + e.vmKick.toFixed(2) + '（应衰减到 0）  ' + ok(e.vmKick === 0));

  // 切枪 → deployTotal
  e.fireTimer = 0;
  e.switchSlot(2);
  console.log('  切枪 deployTimer/Total = ' + e.deployTimer.toFixed(2) + '/' + e.deployTotal.toFixed(2) +
    '  ' + ok(e.deployTimer > 0 && e.deployTotal === e.deployTimer));
  for (let i = 0; i < 40; i++) e.update(1 / 60, ctx);
  console.log('  0.66 秒后 deployTimer = ' + e.deployTimer.toFixed(2) + '  ' + ok(e.deployTimer === 0));

  // 换弹 → reloadTotal
  e.slot = 1;
  e.weapons[1].ammo = 0;
  e.reloading = 0;
  const began = e.reload();
  console.log('  换弹开始 reloadTotal = ' + e.reloadTotal.toFixed(2) + '  ' +
    ok(began && e.reloadTotal > 0 && e.reloading === e.reloadTotal));
}

/* ---------------- 3. 匕首挥击 / 投掷动画 ---------------- */
line('3. 挥刀与投掷动画');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  const e = m.local;
  e.slot = 3; e.deployTimer = 0; e.fireTimer = 0;
  m.fire(e);
  console.log('  挥刀 meleeSwing/Total = ' + e.meleeSwing.toFixed(2) + '/' + e.meleeSwingTotal.toFixed(2) +
    '  ' + ok(e.meleeSwing > 0));
  const ctx = { entities: m.entities, match: m, local: m.local, effects: m.effects };
  for (let i = 0; i < 30; i++) e.update(1 / 60, ctx);
  console.log('  0.5 秒后 meleeSwing = ' + e.meleeSwing.toFixed(2) + '  ' + ok(e.meleeSwing === 0));

  // 投掷
  e.grenades.he = 2;
  e.grenadeCooldown = 0;
  e.slot = 1; e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.wish.throwGrenade = true;
  m.update(1 / 60, INPUT);
  console.log('  投掷 throwAnim/Total = ' + e.throwAnim.toFixed(2) + '/' + e.throwAnimTotal.toFixed(2) +
    '  ' + ok(e.throwAnim > 0));
  console.log('  手雷数量 2 → ' + e.grenades.he + '  ' + ok(e.grenades.he === 1));
}

/* ---------------- 4. 弹痕（法线 / 尺寸） ---------------- */
line('4. 弹痕数据');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.startMatch();
  const e = m.local;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.slot = 1; e.deployTimer = 0; e.fireTimer = 0;
  e.pos[0] = 0; e.pos[2] = 0; e.yaw = 0; e.pitch = -0.05;
  e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;

  m.effects.length = 0;
  m.fire(e);
  const holes = m.effects.filter(f => f.type === 'hole');
  const fx = m.effects.filter(f => f.type === 'impactfx');
  console.log('  弹痕数 = ' + holes.length + ' 灰尘特效 = ' + fx.length);
  if (holes.length) {
    const h = holes[0];
    const axis = Math.abs(h.normal[1]) > 0.7 ? 'Y(地面)' :
      Math.abs(h.normal[0]) > 0.7 ? 'X(墙)' : 'Z(墙)';
    console.log('  法线 = [' + h.normal.map(v => v.toFixed(2)) + '] → ' + axis +
      '  尺寸 = ' + h.size + '  ' + ok(!!h.normal && h.size > 0));
  }
  // 朝地面打
  e.pitch = -1.2;
  e.fireTimer = 0;
  m.effects.length = 0;
  m.fire(e);
  const gh = m.effects.filter(f => f.type === 'hole')[0];
  console.log('  朝地面射击: 法线 = ' + (gh ? '[' + gh.normal.map(v => v.toFixed(2)) + ']' : '无') +
    '  ' + ok(!!gh && Math.abs(gh.normal[1]) > 0.7));
}

console.log('\n诊断完成');
