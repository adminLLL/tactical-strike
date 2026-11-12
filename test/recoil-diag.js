/* 后坐力手感实测：不同枪型的连发抬枪曲线 + 压枪能力
 * 用法：node test/recoil-diag.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

const window = {
  document: {
    createElement: () => ({ getContext: () => ({}), style: {}, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } } }),
    body: { addEventListener() { }, appendChild() { } },
    getElementById: () => null, querySelectorAll: () => [], addEventListener() { }
  },
  devicePixelRatio: 1, addEventListener() { },
  localStorage: { getItem: () => null, setItem: () => { } },
  requestAnimationFrame: () => 0
};
window.window = window;
const ctx = vm.createContext(window);
const FILES = [
  'js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js',
  'js/game/maps.js', 'js/game/weapons.js', 'js/game/mods.js',
  'js/game/entities.js', 'js/game/bots.js', 'js/game/grenades.js',
  'js/game/match.js', 'js/game/buymenu.js', 'js/ui/hud.js', 'js/ui/menu.js'
];
for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const { MAPS, Match, WEAPONS } = window;
const DEG = 180 / Math.PI;

function testGun(id, shots, label) {
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm' });
  m.setMap(map);
  m.addLocal('T', 'p');
  m.startMatch();
  const e = m.local;
  const w = WEAPONS.get(id);
  e.slot = 1;
  e.weapons[1] = { id: id, ammo: w.mag, reserve: w.reserve, mods: null };
  e.deployTimer = 0; e.fireTimer = 0; e.alive = true; e.health = 100;
  e.yaw = 0; e.pitch = 0; e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;

  const curve = [];
  for (let i = 0; i < shots; i++) {
    e.fireTimer = 0;
    m.fire(e);
    curve.push(+(e.recoilPitch * DEG).toFixed(2));
  }
  // 停火 0.5 秒后的回正
  for (let i = 0; i < 30; i++) {
    e.update(1 / 60, { entities: m.entities, match: m, local: m.local, effects: m.effects });
  }
  const after = +(e.recoilPitch * DEG).toFixed(2);
  console.log('  ' + label.padEnd(14) + 'recoilV=' + String(w.recoilV).padStart(4) +
    ' | 抬枪曲线: ' + curve.join(' ') + '°');
  console.log('  ' + ''.padEnd(14) + '停火 0.5s 后回正到 ' + after + '°' +
    ' | 散布 ' + (e.spread).toFixed(2) + '°');
  return { curve, after };
}

console.log('=== 连发抬枪曲线（每发之间不衰减，模拟按住扳机）===\n');
console.log('  [说明] 玩家在连发时准星会被抬起来，压枪 = 手动把 pitch 压回去]\n');

const results = {};
for (const [id, n, label] of [
  ['glock', 10, '格洛克'],
  ['usp', 10, 'USP-S'],
  ['deagle', 8, '沙漠之鹰'],
  ['mp9', 15, 'MP9'],
  ['ak47', 10, 'AK-47'],
  ['m4', 10, 'M4A1'],
  ['galil', 10, '加利尔'],
  ['awp', 5, 'AWP']
]) {
  results[id] = testGun(id, n, label);
  console.log('');
}

console.log('\n=== 关键指标 ===');
for (const [id, label] of [['ak47', 'AK-47'], ['m4', 'M4A1'], ['galil', '加利尔'], ['awp', 'AWP']]) {
  const r = results[id];
  const peak = Math.max(...r.curve);
  console.log('  ' + label.padEnd(10) + '峰值抬枪 ' + peak.toFixed(1) + '°' +
    '  |  停火 0.5s 残余 ' + r.after.toFixed(1) + '°');
}
