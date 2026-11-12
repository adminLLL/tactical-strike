/* 诊断脚本：实测复现 5 个用户报告的问题
 * 1. 后坐力太大
 * 2. 击中没有反馈
 * 3. TDM 达到击杀数没有结束
 * 4. TDM 死亡后能直接买枪
 * 5. TDM 金钱有限制
 * 用法：node test/tdm-diag.js
 */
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
const { MAPS, Match, COL, NAV, M, WEAPONS, MODS, BUYMENU } = window;

function line(t) { console.log('\n' + '='.repeat(66) + '\n' + t + '\n' + '='.repeat(66)); }

/* ================= 1. 后坐力 ================= */
line('【问题1】后坐力');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot1');
  m.startMatch();

  const e = m.local;
  e.slot = 1;
  e.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  e.deployTimer = 0;
  e.fireTimer = 0;
  e.yaw = 0; e.pitch = 0;
  e.alive = true; e.health = 100;

  const w = e.weapon();
  console.log('  AK-47 基础: recoilV=' + w.recoilV + ' recoilH=' + w.recoilH + ' spread=' + w.spread + ' rpm=' + w.rpm);

  // 连发 10 枪，记录准星抬升
  const pitches = [];
  const yaws = [];
  for (let i = 0; i < 10; i++) {
    e.fireTimer = 0;
    m.fire(e);
    pitches.push(e.pitch);
    yaws.push(e.yaw);
  }
  console.log('  连发 10 枪后 pitch 变化: ' + pitches.map(p => (p * 57.2958).toFixed(2)).join(' → '));
  const totalRise = (pitches[pitches.length - 1] - pitches[0]) * 57.2958;
  console.log('  总抬枪角: ' + totalRise.toFixed(2) + '°');
  console.log('  recoilPitch 内部值: ' + (e.recoilPitch * 57.2958).toFixed(2) + '°');
  console.log('  横向散布 yaw 变化: ' + yaws.map(p => (p * 57.2958).toFixed(2)).join(' → '));

  // 一枪的实际散布角度
  const spreadDeg = m.currentSpread(e) * 57.2958;
  console.log('  当前散布角: ' + spreadDeg.toFixed(3) + '°');
}

/* ================= 2. 命中反馈 ================= */
line('【问题2】命中反馈');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot1');
  m.startMatch();

  // 监听所有事件，看击杀时发出了什么
  const events = [];
  const origEmit = m.emit.bind(m);
  m.emit = function (k, d) { events.push(k); return origEmit(k, d); };

  const victim = m.entities.find(e => e.team === 'CT');
  const attacker = m.local;
  m.applyDamage(victim, 40, 'chest', attacker, WEAPONS.get('ak47'));

  console.log('  施加伤害后发出的事件: ' + (events.length ? events.join(', ') : '（无）'));
  console.log('  hitmarker 相关事件: ' + (events.filter(e => /hit|damage|marker/i.test(e)).join(', ') || '（无）'));
  console.log('  → HUD 有 showHitmarker 方法吗: ' + (typeof window.HUD.showHitmarker));
  console.log('  → HUD 有 updateHitmarker 调用点吗:');
  const hudSrc = fs.readFileSync(path.join(ROOT, 'js/ui/hud.js'), 'utf8');
  console.log('    updateHitmarker 在 update() 中被调用: ' + /updateHitmarker\(/.test(hudSrc));
  console.log('    是否有 showHitmarker 定义: ' + /showHitmarker\s*[:(]/.test(hudSrc));
  // 找谁在调用 showHitmarker
  const callers = [];
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    if (/showHitmarker/.test(src)) callers.push(f);
  }
  console.log('    提到 showHitmarker 的文件: ' + (callers.join(', ') || '（无）'));
}

/* ================= 3. TDM 达标不结束 ================= */
line('【问题3】TDM 达到击杀数没有结束');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 5, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot1');
  m.startMatch();

  console.log('  开局 phase=' + m.phase + ' score=' + JSON.stringify(m.score));

  const victim = m.entities.find(e => e.team === 'CT');
  const attacker = m.local;
  for (let i = 0; i < 5; i++) {
    victim.alive = true; victim.health = 100;
    m.applyDamage(victim, 200, 'chest', attacker, WEAPONS.get('ak47'));
    console.log('  第' + (i + 1) + '杀后: score=' + JSON.stringify(m.score) + ' phase=' + m.phase);
  }
  console.log('  → 5 杀后 phase 应为 over，实际是: ' + m.phase);

  // 再跑一帧 update 看会不会被判定
  m.update(0.016, { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 });
  console.log('  → 跑一帧 update 后 phase=' + m.phase);
}

/* ================= 4. 死亡后能买枪 ================= */
line('【问题4】TDM 死亡后能直接买枪');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot1');
  m.startMatch();

  const e = m.local;
  BUYMENU.setContext(e, m);
  console.log('  活着时 canBuy=' + BUYMENU.canBuy() + ' (phase=' + m.phase + ', alive=' + e.alive + ')');

  e.alive = false; e.health = 0; e.deadTime = 0;
  console.log('  死亡后 canBuy=' + BUYMENU.canBuy() + ' (phase=' + m.phase + ', alive=' + e.alive + ')');
  console.log('  → canBuy 是否检查 alive: ' + /alive/.test(fs.readFileSync(path.join(ROOT, 'js/game/buymenu.js'), 'utf8').split('canBuy()')[1].slice(0, 400)));

  // 实际尝试购买
  const moneyBefore = e.money;
  const ok = BUYMENU.buy('ak47');
  console.log('  死亡时 buy(ak47) 返回: ' + ok + ' | 金钱 ' + moneyBefore + ' → ' + e.money);
  console.log('  → 死亡后是否真买到枪: ' + (e.weapons[1] ? '是（BUG）' : '否 ✅'));
}

/* ================= 5. TDM 金钱限制 ================= */
line('【问题5】TDM 金钱限制');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot1');
  m.startMatch();

  const e = m.local;
  console.log('  开局金钱: ' + e.money);
  const w = WEAPONS.get('m4');
  console.log('  M4 价格: ' + (w ? w.price : '?') + ' | AK47: ' + WEAPONS.get('ak47').price);

  BUYMENU.setContext(e, m);
  // 尝试买满
  console.log('  canBuy=' + BUYMENU.canBuy());
  const r1 = BUYMENU.buy('ak47');
  console.log('  buy(ak47)=' + r1 + ' 金钱→' + e.money + ' 槽位1=' + JSON.stringify(e.weapons[1] && e.weapons[1].id));
  const r2 = BUYMENU.buy('m4');
  console.log('  buy(m4)=' + r2 + ' 金钱→' + e.money + ' 槽位2=' + JSON.stringify(e.weapons[2] && e.weapons[2].id));

  // 击杀后金钱
  const before = e.money;
  const victim = m.entities.find(e2 => e2.team === 'CT');
  m.applyDamage(victim, 200, 'chest', e, WEAPONS.get('ak47'));
  console.log('  击杀后金钱: ' + before + ' → ' + e.money);
  console.log('  → 16000 上限是否导致买不了贵装备:');
  console.log('    最贵武器价格: ' + Math.max(...Object.keys(WEAPONS.all ? WEAPONS.all() : {}).map(k => (WEAPONS.all ? WEAPONS.all() : {})[k].price || 0)));
}

/* ================= 汇总 ================= */
line('汇总');
console.log('  诊断完成');
