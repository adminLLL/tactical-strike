/* 诊断脚本：实测复现 4 个用户报告的问题
 * 1. 每回合金钱重置（爆破模式经济）
 * 2. 购买阶段玩家能移动
 * 3. Bot 只会左右平移
 * 4. 购买菜单按 ESC 会先弹出退出/暂停菜单
 * 用法：node test/econ-diag.js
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
const { MAPS, Match, WEAPONS, M } = window;

function line(t) { console.log('\n' + '='.repeat(68) + '\n' + t + '\n' + '='.repeat(68)); }
const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };

/* ================= 1. 经济系统 ================= */
line('【问题1】爆破模式经济：每回合金钱是否重置');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  const e = m.local;
  console.log('  开局金钱: ' + e.money + '  phase=' + m.phase);

  // 赢一回合，看累计
  m.endRound('T', '全歼 CT');
  console.log('  赢第 1 回合后: ' + e.money + '（应 800+3250=4050）');
  m.phase = 'end'; m.phaseTimer = 0;
  m.nextRound();
  console.log('  进入第 2 回合后: ' + e.money + '  ← 关键：是否被重置成 800？');

  // 死亡玩家的钱
  e.money = 9000;
  e.alive = false; e.keepLoadout = false;
  m.endRound('T', '全歼 CT');
  m.phase = 'end'; m.phaseTimer = 0;
  m.nextRound();
  console.log('  死亡玩家携带 $9000 进下回合: ' + e.money + '（应保留，不该清零）');

  // 击杀奖励按武器
  console.log('\n  各武器击杀奖励（CSGO 标准：刀1500/SMG600/步枪300/AWP100）:');
  for (const id of ['knife', 'mp9', 'ak47', 'awp', 'glock', 'm249', 'xm1014']) {
    const w = WEAPONS.get(id);
    if (!w) continue;
    console.log('    ' + id.padEnd(10) + ' cls=' + String(w.cls).padEnd(8) +
      ' kill=' + w.kill + '  (CSGO 应: ' + ({
        knife: 1500, mp9: 600, ak47: 300, awp: 100, glock: 300, m249: 300, xm1014: 300
      })[id] + ')');
  }
  console.log('\n  连败补偿（CSGO: 1400/1900/2400/2900/3400）:');
  for (let i = 0; i < 6; i++) {
    const mm = new Match(map, { mode: 'bomb', maxRounds: 16 });
    mm.setMap(map); mm.addLocal('CT', '玩家'); mm.addBot('T', 'bot'); mm.startMatch();
    const you = mm.local;
    you.money = 0;
    for (let r = 0; r <= i; r++) {
      mm.endRound('T', 'T 胜');
      mm.phase = 'end'; mm.phaseTimer = 0;
      if (mm.phase !== 'over') mm.nextRound();
    }
    console.log('    连败 ' + (i + 1) + ' 回合累计收入: ' + you.money);
  }
}

/* ================= 2. 购买阶段移动 ================= */
line('【问题2】购买阶段（freeze）玩家能否移动');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  const e = m.local;
  console.log('  当前 phase: ' + m.phase + '（freeze=购买阶段）');
  const p0 = e.pos.slice();
  const move = Object.assign({}, INPUT, { f: 1, r: 1 });
  for (let i = 0; i < 60; i++) m.update(1 / 60, move);
  const d = Math.hypot(e.pos[0] - p0[0], e.pos[2] - p0[2]);
  console.log('  按住 W+D 跑 1 秒: 位移 ' + d.toFixed(2) + 'm');
  console.log('  → 购买阶段' + (d > 0.5 ? '能移动 ❌（应冻结）' : '已冻结 ✅'));
  console.log('  applyLocalInput 是否检查 phase: ' +
    /phase/.test(fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8')
      .slice(fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8').indexOf('Match.prototype.applyLocalInput'),
        fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8').indexOf('Match.prototype.applyLocalInput') + 400)));
}

/* ================= 3. Bot 智能 ================= */
line('【问题3】Bot 交火时的移动成分');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot');
  m.startMatch();
  // 让玩家死亡进入观战会很麻烦，直接取一个 Bot 观察
  const botEnt = m.entities.find(x => x.isBot);
  if (!botEnt || !botEnt.bot) { console.log('  没找到 Bot'); }
  else {
    const bot = botEnt.bot;
    // 人为设置一个可见目标，触发交火拉扯
    bot.target = m.local;
    bot.targetVisible = true;
    bot.state = 'hold';
    bot.objective = [botEnt.pos[0], botEnt.pos[1], botEnt.pos[2]];
    bot.path = [];
    m.phase = 'live';    // 让 decide 真正参与（真实链路）
    let fSum = 0, rSum = 0, fZero = 0, n = 0;
    const bctx = { entities: m.entities, match: m, local: m.local, effects: m.effects };
    for (let i = 0; i < 240; i++) {
      botEnt.wish.f = 0; botEnt.wish.r = 0;
      bot.update(1 / 60, bctx);
      fSum += Math.abs(botEnt.wish.f);
      rSum += Math.abs(botEnt.wish.r);
      if (Math.abs(botEnt.wish.f) < 0.01) fZero++;
      n++;
    }
    console.log('  交火 240 帧: |前进|平均 ' + (fSum / n).toFixed(3) +
      '  |横向|平均 ' + (rSum / n).toFixed(3));
    console.log('  完全不前进的帧占比: ' + (fZero / n * 100).toFixed(0) + '%');
    console.log('  → ' + (rSum > fSum * 2 ? '以横向平移为主 ❌（用户说的"只会左右平移"）' : '前进/横向较均衡'));
  }
  const src = fs.readFileSync(path.join(ROOT, 'js/game/bots.js'), 'utf8');
  console.log('\n  现有智能特性:');
  ['cover', '掩体', 'flank', '绕后', 'retreat', '撤退', 'peek', '预瞄', 'sound', '听声', 'split', '分路']
    .forEach(k => console.log('    ' + k + ': ' + (src.includes(k) ? '有' : '无 ❌')));
}

/* ================= 4. ESC ================= */
line('【问题4】购买菜单按 ESC');
{
  const mainSrc = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  const buySrc = fs.readFileSync(path.join(ROOT, 'js/game/buymenu.js'), 'utf8');
  const i = mainSrc.indexOf("k === 'Escape'");
  console.log('  Escape 分支源码:');
  mainSrc.slice(i, i + 320).split('\n').forEach(l => console.log('    ' + l.trim()));
  console.log('\n  pointerlockchange 处理:');
  const j = mainSrc.indexOf("pointerlockchange");
  mainSrc.slice(j, j + 260).split('\n').forEach(l => console.log('    ' + l.trim()));
  console.log('\n  BUYMENU.hide 是否操作指针: ' + /pointer/i.test(buySrc));
  console.log('  → 风险: hide() 后立刻 lockPointer()，但浏览器在 ESC 刚按下时');
  console.log('    会拒绝重新锁定 → pointerlockchange(open=false) → pause() 弹出暂停菜单');
}

line('汇总');
console.log('  诊断完成');
