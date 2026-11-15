/* ============================================================
   plant-input-diag.js — C4 交互的「输入意图」体检

   需求：T 安放 C4 改成按住鼠标左键（手机 = 开火键），CT 拆弹仍是按住 E。
   本用例验证两条意图彼此独立、松手各自中断、Bot 的 AI 路径不受影响，
   以及手持 C4 时左键不会顺带开一枪。

   用法: node test/plant-input-diag.js
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let fail = 0;
const check = (n, ok, extra) => {
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + n + (extra !== undefined ? '  → ' + extra : ''));
  if (!ok) fail++;
};

const ctx = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean, Infinity,
  performance: { now: () => 0 }
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = {
  getElementById: () => null,
  createElement: () => ({ style: {}, classList: { add() { }, remove() { }, toggle() { } }, appendChild() { } }),
  addEventListener() { }, body: {}
};
ctx.devicePixelRatio = 1;
vm.createContext(ctx);
const ROOT = path.resolve(__dirname, '..', 'js');
['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js', 'game/maps.js',
  'game/weapons.js', 'game/mods.js', 'game/entities.js', 'game/bots.js',
  'game/grenades.js', 'game/match.js', 'ui/hud.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });

const DT = 1 / 60;
function blank(o) {
  return Object.assign({
    f: 0, r: 0, jump: false, crouch: false, walk: false,
    fire: false, firePressed: false, use: false, plant: false, yaw: 0, pitch: 0
  }, o || {});
}
/** 只留一个本地玩家的干净对局；物理与胜负判定都屏蔽，专注输入意图 */
function makeMatch(team) {
  const map = ctx.MAPS[0];
  const m = new ctx.Match(map, { maxRounds: 4 });
  m.setMap(map);                       // 会跑 COL.init()
  const e = m.addLocal(team, team === 'T' ? '匪徒' : '警察');
  m.startMatch();
  m.phase = 'live'; m.phaseTimer = 9999;
  m.checkWinConditions = function () { };
  m.endRound = function (winner) { this._ended = winner; };   // 拆弹成功别重置回合
  e.update = function () { };          // 不跑物理，onGround 由测试固定为 true
  e.onGround = true;
  return { m, e, site: map.sites[0], map };
}
function run(m, e, inp, seconds) {
  const n = Math.ceil(seconds / DT);
  for (let i = 0; i < n; i++) {
    e.onGround = true;
    m.update(DT, blank(inp));
  }
}
function armT(g) {
  const s = g.site;
  g.e.pos = [s.pos[0], 0, s.pos[2]];
  g.m.setBombCarrier(g.e, true);
  g.e.slot = 7;
  g.e.onGround = true;
  return g;
}
function plantC4(g) {
  const s = g.site;
  g.e.pos = [s.pos[0], 0, s.pos[2] + 0.5];
  g.m.bomb.planted = true;
  g.m.bomb.pos = [s.pos[0], 0.2, s.pos[2]];
  g.m.bomb.timer = 40;
  g.m.bomb.exploded = false;
  g.m.bomb.defused = false;
  g.m.bomb.defuser = null;
  g.m.bomb.defuseProgress = 0;
  g.e.hasDefuse = true;                // 5 秒拆弹
  g.e.onGround = true;
  return g;
}

console.log('========================================');
console.log(' C4：左键安放 / E 拆弹 意图分离');
console.log('========================================\n');

/* ---------- 1) 输入映射 ---------- */
{
  const g = makeMatch('T');
  g.m.applyLocalInput(g.e, blank({ fire: true, firePressed: true, plant: true, use: false }));
  check('按住左键 → wish.plant=true / wish.use=false',
    g.e.wish.plant === true && g.e.wish.use === false && g.e.wish.fire === true);
  g.m.applyLocalInput(g.e, blank({ fire: false, plant: false, use: true }));
  check('按住 E → wish.use=true / wish.plant=false',
    g.e.wish.use === true && g.e.wish.plant === false);
  g.m.phase = 'freeze';
  g.m.applyLocalInput(g.e, blank({ fire: true, plant: true, use: true }));
  check('购买冻结期两种意图都被屏蔽',
    g.e.wish.plant === false && g.e.wish.use === false && g.e.wish.fire === false);
}

/* ---------- 2) T：按住左键安放 ---------- */
{
  const g = armT(makeMatch('T'));
  const shotsBefore = g.m.stats.shotsFired;
  run(g.m, g.e, { fire: true, firePressed: true, plant: true, use: false }, 3.5);
  check('T 按住左键 3.2 秒成功安放 C4', g.m.bomb.planted === true,
    'progress=' + g.m.bomb.plantProgress.toFixed(2));
  check('手持 C4 按左键不会顺带开火',
    g.m.stats.shotsFired === shotsBefore, 'shots=' + (g.m.stats.shotsFired - shotsBefore));
  check('安放后交出 C4（7 号槽清空）',
    !g.e.hasBomb && !g.e.weapons[7], 'hasBomb=' + g.e.hasBomb);
}

/* ---------- 3) T：只按 E 不再安放（反向验证） ---------- */
{
  const g = armT(makeMatch('T'));
  run(g.m, g.e, { fire: false, plant: false, use: true }, 3.5);
  check('T 只按 E 不再推进安放',
    !g.m.bomb.planted && g.m.bomb.plantProgress === 0 && g.m.bomb.planter === null,
    'progress=' + g.m.bomb.plantProgress.toFixed(2));
}

/* ---------- 4) 松开左键：安放进度立刻作废 ---------- */
{
  const g = armT(makeMatch('T'));
  run(g.m, g.e, { fire: true, plant: true }, 1.0);
  const mid = g.m.bomb.plantProgress;
  check('按住左键 1 秒时进度在涨', mid > 0.8, mid.toFixed(2) + 's');
  run(g.m, g.e, { fire: false, plant: false, use: false }, 0.2);
  check('松开左键 → planter / 进度 / 下压动画都清零',
    g.m.bomb.planter === null && g.m.bomb.plantProgress === 0 && g.e.plantingT === 0);
  // 关键回归：仍按着 E（拆弹意图）时，安放进度也必须被清掉，
  // 否则「松开左键但没松 E」会把进度偷偷保住。
  run(g.m, g.e, { fire: true, plant: true }, 1.0);
  run(g.m, g.e, { fire: false, plant: false, use: true }, 0.2);
  check('松开左键但仍按 E 也不残留安放进度',
    g.m.bomb.plantProgress === 0 && g.m.bomb.planter === null,
    'progress=' + g.m.bomb.plantProgress.toFixed(2));
}

/* ---------- 5) CT：按住 E 拆弹（不变） ---------- */
{
  const g = plantC4(makeMatch('CT'));
  run(g.m, g.e, { fire: false, plant: false, use: true }, 5.4);
  check('CT 按住 E 仍能拆掉 C4', g.m.bomb.defused === true,
    'progress=' + g.m.bomb.defuseProgress.toFixed(2));
}

/* ---------- 6) CT：左键不拆弹；E + 左键同时按仍可拆 ---------- */
{
  const g = plantC4(makeMatch('CT'));
  run(g.m, g.e, { fire: true, plant: true, use: false }, 5.4);
  check('CT 只按左键不会拆弹',
    !g.m.bomb.defused && g.m.bomb.defuseProgress === 0 && g.m.bomb.defuser === null);
  const g2 = plantC4(makeMatch('CT'));
  run(g2.m, g2.e, { fire: true, plant: true, use: true }, 5.4);
  check('CT 同时按 E 与左键仍能拆弹（plant 不干扰 use）', g2.m.bomb.defused === true);
}

/* ---------- 7) Bot 兼容：AI 的 wish.use 仍能安放 / 拆弹 ---------- */
{
  const map = ctx.MAPS[0];
  const m = new ctx.Match(map, { maxRounds: 4 });
  m.setMap(map);
  const bot = m.addBot('T', 'Bot匪');
  m.startMatch();
  m.phase = 'live'; m.phaseTimer = 9999;
  m.checkWinConditions = function () { };
  const s = map.sites[0];
  bot.pos = [s.pos[0], 0, s.pos[2]];
  bot.onGround = true;
  m.setBombCarrier(bot, true);
  bot.slot = 7;
  bot.wish.use = true;                 // Bot 没有鼠标，AI 依旧只用 use
  for (let i = 0; i < 60 * 4; i++) {
    bot.onGround = true;
    m.updateBombInteraction(bot, DT);  // 不传 intents = smoke.js 的老调用方式
    if (m.bomb.planted) break;
  }
  check('Bot 用 wish.use 直接调 updateBombInteraction 仍能安放（兼容旧诊断）',
    m.bomb.planted === true);

  // 显式 intents 的语义：plant=false 的 T 不该安放，defuse=false 的 CT 不该拆
  const m2 = new ctx.Match(map, { maxRounds: 4 });
  m2.setMap(map);
  const t2 = m2.addLocal('T', 'T2');
  m2.startMatch(); m2.phase = 'live';
  m2.setBombCarrier(t2, true);
  t2.slot = 7; t2.onGround = true; t2.pos = [s.pos[0], 0, s.pos[2]];
  for (let i = 0; i < 60; i++) m2.updateBombInteraction(t2, DT, { plant: false, defuse: true });
  check('显式 {plant:false, defuse:true} 对 T 不推进安放', m2.bomb.plantProgress === 0);
}

/* ---------- 8) HUD 文案 ---------- */
{
  const src = fs.readFileSync(path.join(ROOT, 'ui/hud.js'), 'utf8');
  check('安放提示改成「按住左键 / 开火」，中断提示改成「松开左键」',
    src.indexOf('按住左键开始安放') >= 0 && src.indexOf('按住「开火」开始安放') >= 0 &&
    src.indexOf('松开左键会中断') >= 0 && src.indexOf('按住 E 开始安放') < 0);
}

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌'));
process.exit(fail === 0 ? 0 : 1);
