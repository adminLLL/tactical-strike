/* ============================================================
   roundkeep-diag.js — 回合间装备/护甲保留诊断
   用户反馈：
     1) 回合结束后购买的装备会随机被刷掉
     2) 防弹衣剩余装甲没有保留
   用法: node test/roundkeep-diag.js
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
for (const f of ['js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js',
  'js/game/maps.js', 'js/game/weapons.js', 'js/game/mods.js', 'js/game/entities.js',
  'js/game/bots.js', 'js/game/grenades.js', 'js/game/match.js', 'js/game/buymenu.js',
  'js/ui/hud.js', 'js/ui/menu.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const { MAPS, Match, WEAPONS } = window;
const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, firePressed: false, use: false, yaw: 0, pitch: 0 };
const ok = (b) => b ? '✅' : '❌';

function setup() {
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  return { m, map };
}

/* ---------------- 1. 存活：武器 / 护甲 / 手雷 / 拆弹器 都要保留 ---------------- */
console.log('=== 1. 存活玩家跨回合保留 ===');
{
  const { m } = setup();
  const e = m.local;
  e.weapons[1] = { id: 'awp', ammo: 7, reserve: 20, mods: null };
  e.weapons[2] = { id: 'glock', ammo: 20, reserve: 120, mods: null };
  e.grenades = { he: 1, smoke: 1, flash: 1 };
  e.weapons[4] = { id: 'he', ammo: 0, reserve: 0 };
  e.weapons[5] = { id: 'smoke', ammo: 0, reserve: 0 };
  e.weapons[6] = { id: 'flash', ammo: 0, reserve: 0 };
  e.armor = 63; e.helmet = true;
  e.hasDefuse = true;
  e.alive = true;
  e.money = 9000;

  m.endRound('T', '全歼 CT');
  m.phaseTimer = 0;
  m.nextRound();

  console.log('  武器 slot1 =', e.weapons[1] && e.weapons[1].id, ok(e.weapons[1] && e.weapons[1].id === 'awp'));
  // 规则变更：每回合开局弹药补满（原来是「备弹不重置」）
  const awp = WEAPONS.get('awp');
  console.log('  弹药（应补满）=', e.weapons[1] && (e.weapons[1].ammo + '/' + e.weapons[1].reserve),
    ok(e.weapons[1] && e.weapons[1].ammo === awp.mag && e.weapons[1].reserve === awp.reserve));
  console.log('  护甲 =', e.armor, '头盔 =', e.helmet, ok(e.armor === 63 && e.helmet));
  console.log('  手雷 =', JSON.stringify(e.grenades), ok(e.grenades.he === 1 && e.grenades.smoke === 1));
  console.log('  拆弹器 =', e.hasDefuse, ok(e.hasDefuse === true));
  console.log('  金钱 =', e.money, ok(e.money > 9000));
}

/* ---------------- 2. 阵亡：装备全丢，但钱保留 ---------------- */
console.log('\n=== 2. 阵亡玩家跨回合丢失装备 ===');
{
  const { m } = setup();
  const e = m.local;
  e.weapons[1] = { id: 'awp', ammo: 7, reserve: 20, mods: null };
  e.grenades = { he: 2, smoke: 1, flash: 2 };
  e.armor = 88; e.helmet = true;
  e.hasDefuse = true;
  e.alive = false;             // 本回合阵亡
  e.money = 7000;

  m.endRound('CT', 'T 方全部阵亡');
  m.phaseTimer = 0;
  m.nextRound();

  console.log('  主武器 =', e.weapons[1] && e.weapons[1].id, ok(!e.weapons[1]));
  console.log('  手枪 =', e.weapons[2] && e.weapons[2].id, ok(e.weapons[2] && e.weapons[2].id === 'glock'));
  console.log('  护甲 =', e.armor, '头盔 =', e.helmet, ok(e.armor === 0 && e.helmet === false));
  console.log('  手雷 =', JSON.stringify(e.grenades), ok(e.grenades.he === 0 && e.grenades.flash === 0));
  console.log('  拆弹器 =', e.hasDefuse, ok(e.hasDefuse === false));
  console.log('  金钱保留 =', e.money, ok(e.money > 7000));
}

/* ---------------- 3. 连续多回合：装备不再"随机"消失 ---------------- */
console.log('\n=== 3. 连续 5 回合存活：AWP 一直在 ===');
{
  const { m } = setup();
  const e = m.local;
  e.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
  e.armor = 100; e.helmet = true;
  let lostAt = -1;
  for (let r = 0; r < 5; r++) {
    e.alive = true;               // 每回合都活下来
    e.armor = Math.max(20, e.armor - 15);   // 模拟掉一点甲
    m.endRound(r % 2 ? 'CT' : 'T', '测试');
    m.phaseTimer = 0;
    m.nextRound();
    if (!e.weapons[1] || e.weapons[1].id !== 'awp') { lostAt = r + 1; break; }
    if (r === 4) console.log('  第 5 回合武器仍为', e.weapons[1].id, ' 护甲', e.armor, ok(true));
  }
  console.log('  第几回合丢枪 =', lostAt === -1 ? '没丢 ✅' : (lostAt + ' ❌'));
}

console.log('\n诊断完成');
