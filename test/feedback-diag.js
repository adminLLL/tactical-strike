/* 诊断脚本：实测复现 3 个用户报告的问题
 * 1. 无法换弹
 * 2. 匕首无法使用
 * 3. 玩家受到伤害无视觉提示
 * 用法：node test/feedback-diag.js
 *
 * 设计要点：每个场景用**最小化环境**隔离变量，
 * 避免 Bot 交火/手雷等干扰因素影响结论。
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
const { MAPS, Match, COL, NAV, M, WEAPONS, Entity } = window;

function line(t) { console.log('\n' + '='.repeat(68) + '\n' + t + '\n' + '='.repeat(68)); }
const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };

/* ================= 1. 换弹 ================= */
line('【问题1】换弹（无 Bot 干扰）');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');           // 不加 Bot → 没人能打死玩家
  m.startMatch();

  const e = m.local;
  e.slot = 1;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.deployTimer = 0; e.fireTimer = 0; e.reloading = 0;
  e.alive = true; e.health = 100;

  console.log('  初始: ammo=' + e.weapons[1].ammo + ' reserve=' + e.weapons[1].reserve);
  console.log('  满弹时 reload(): ' + e.reload() + '（预期 false）');

  for (let i = 0; i < 30; i++) { e.fireTimer = 0; m.fire(e); }
  console.log('  打空后: ammo=' + e.weapons[1].ammo + ' reserve=' + e.weapons[1].reserve);

  const ok = e.reload();
  console.log('  空弹匣 reload(): ' + ok + ' reloading=' + e.reloading.toFixed(2) + 's');

  const trace = [];
  let f = 0;
  while (f < 400 && e.weapons[1].ammo === 0) {
    m.update(1 / 60, INPUT);
    f++;
    if (f <= 2 || f % 45 === 0 || (e.reloading === 0 && f > 3)) {
      trace.push('f' + f + ' reloading=' + e.reloading.toFixed(3) +
        ' was=' + e._wasReloading + ' ammo=' + e.weapons[1].ammo);
    }
  }
  console.log('  逐帧轨迹:');
  trace.slice(0, 12).forEach(t => console.log('    ' + t));
  console.log('  → ' + f + ' 帧后 ammo=' + e.weapons[1].ammo + ' reserve=' + e.weapons[1].reserve +
    (e.weapons[1].ammo > 0 ? '  ✅ 换弹成功' : '  ❌ 换弹失败'));

  e.weapons[1].ammo = 0; e.reloading = 0; e.fireTimer = 0;
  m.fire(e);
  console.log('  空匣开火 → reloading=' + e.reloading.toFixed(2) + '（自动换弹触发）');
  f = 0;
  while (f < 400 && e.weapons[1].ammo === 0) { m.update(1 / 60, INPUT); f++; }
  console.log('  自动换弹后 ammo=' + e.weapons[1].ammo + (e.weapons[1].ammo > 0 ? ' ✅' : ' ❌'));

  e.weapons[1].ammo = 7; e.reloading = 0;
  e.reload();
  f = 0;
  while (f < 400 && e.weapons[1].ammo === 7) { m.update(1 / 60, INPUT); f++; }
  console.log('  部分换弹(7发) → ammo=' + e.weapons[1].ammo + ' reserve=' + e.weapons[1].reserve);

  e.weapons[2] = { id: 'glock', ammo: 0, reserve: 35 };
  e.switchSlot(2); e.deployTimer = 0; e.fireTimer = 0; e.reloading = 0;
  e.reload();
  f = 0;
  while (f < 400 && e.weapons[2].ammo === 0) { m.update(1 / 60, INPUT); f++; }
  console.log('  手枪换弹 → ammo=' + e.weapons[2].ammo + '/' + e.weapons[2].reserve);
}

/* ================= 2. 匕首 ================= */
line('【问题2】匕首');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();

  const e = m.local;
  const foe = m.entities.find(x => x.team === 'CT');
  const kw = WEAPONS.get('knife');
  console.log('  knife: cls=' + kw.cls + ' dmg=' + kw.damage + ' rpm=' + kw.rpm +
    ' mag=' + kw.mag + ' fire=' + kw.fire);

  e.switchSlot(3);
  e.deployTimer = 0; e.fireTimer = 0;
  console.log('  slot=' + e.slot + ' weaponState=' + JSON.stringify(e.weaponState()));
  console.log('  canFire(): ' + e.canFire());

  e.pos[0] = foe.pos[0]; e.pos[2] = foe.pos[2] + 1.2;
  e.yaw = 0; e.pitch = 0;
  foe.yaw = Math.PI; foe.pitch = 0;
  console.log('  玩家 ' + e.pos.map(v => v.toFixed(1)) + ' 朝向 ' + e.forward().map(v => v.toFixed(2)) +
    ' | 敌人 ' + foe.pos.map(v => v.toFixed(1)));

  e.fireTimer = 0; e.deployTimer = 0;
  const hp0 = foe.health;
  const fired = m.fire(e);
  console.log('  fire()=' + fired + ' 敌人 ' + hp0 + '→' + foe.health + ' 伤害=' + (hp0 - foe.health));

  foe.health = 100; foe.alive = true;
  e.pos[0] = foe.pos[0]; e.pos[2] = foe.pos[2] + 2.0;
  const hp1 = foe.health;
  e.fireTimer = 0; m.fire(e);
  console.log('  距离 2.0m → 伤害=' + (hp1 - foe.health));

  // 侧向偏移
  foe.health = 100; foe.alive = true;
  e.pos[0] = foe.pos[0] + 1.0; e.pos[2] = foe.pos[2] + 0.6;
  const hp2 = foe.health;
  e.fireTimer = 0; m.fire(e);
  console.log('  侧向偏移(1.0, 0.6) → 伤害=' + (hp2 - foe.health));

  // 正面（敌人面朝玩家）—— 应该是普通伤害而不是背刺
  foe.health = 100; foe.alive = true;
  foe.yaw = 0;   // 面朝 -z，玩家在它的 -z 方向 → 正面
  e.pos[0] = foe.pos[0]; e.pos[2] = foe.pos[2] + 1.2;
  e.yaw = 0; e.pitch = 0;
  const hpF = foe.health;
  e.fireTimer = 0; m.fire(e);
  console.log('  正面 1.2m → 伤害=' + (hpF - foe.health) + '（不应是背刺的 99）');

  foe.health = 100; foe.alive = true;
  e.pos[0] = foe.pos[0]; e.pos[2] = foe.pos[2] + 3.0;
  const hp3 = foe.health;
  e.fireTimer = 0; m.fire(e);
  console.log('  距离 3.0m（应打不到）→ 伤害=' + (hp3 - foe.health));

  console.log('  敌人命中盒:');
  foe.hitboxes().forEach(hb => console.log('    ' + hb.part + ' min=' + hb.min.map(v => v.toFixed(2)) +
    ' max=' + hb.max.map(v => v.toFixed(2))));
  console.log('  射线起点(eye) = ' + e.eyePos().map(v => v.toFixed(2)));
}

/* ================= 3. 受击反馈 ================= */
line('【问题3】玩家受击的视觉提示');
{
  const hudSrc = fs.readFileSync(path.join(ROOT, 'js/ui/hud.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  console.log('  HUD.flashScreen 定义: ' + /flashScreen\s*[:(]/.test(hudSrc));
  console.log('  HUD.flashScreen 被调用: ' + /flashScreen/.test(mainSrc));
  console.log('  HUD.damageFrom 被调用: ' + /damageFrom/.test(mainSrc));
  console.log('  有受击红屏 DOM: ' +
    (/hurt-flash|hurt-vignette|damage-vignette/.test(html) ? '有' : '无 ❌'));
  console.log('  有镜头抖动实现: ' + (/\bshake\b|cameraShake|recoilShake/.test(hudSrc + mainSrc) ? '有' : '无 ❌'));
  console.log('  main.js 玩家受击处理:');
  mainSrc.split('\n').forEach((l, i) => {
    if (/m\.on\('kill'|m\.on\('hit'|victim === m\.local/.test(l)) {
      console.log('    ' + (i + 1) + ': ' + l.trim());
    }
  });
  console.log('  flashScreen 源码:');
  const fs1 = hudSrc.slice(hudSrc.indexOf('flashScreen('));
  fs1.split('\n').slice(0, 9).forEach(l => console.log('    ' + l.trim()));

  const matchSrc = fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8');
  const evts = [...new Set([...matchSrc.matchAll(/this\.emit\('(\w+)'/g)].map(x => x[1]))];
  console.log('  match 事件: ' + evts.join(', '));
}

line('汇总');
console.log('  诊断完成');
