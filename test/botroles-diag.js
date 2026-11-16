#!/usr/bin/env node
/**
 * botroles-diag.js — Bot 角色系统体检
 *
 * 覆盖：
 *  1. 分配比例（T 60/20/20，CT 40/40/20）与「N 人队一定能分完」
 *  2. 开局自动分配
 *  3. 半场换边后按新阵营重新分配
 *  4. 拿到 AWP 自动转精确射手 / 丢掉还原
 *  5. T 拿到 C4 自动转支援防御 / 交出还原
 *  6. 三种角色的购买差异（攒钱买 AWP / 优先拆弹钳 / 买最好的）
 *  7. 行为权重差异（查探意愿、换区节奏、劣势避险）
 *
 * 用法: node test/botroles-diag.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function stubEl() {
  return {
    style: {}, classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } },
    addEventListener() { }, appendChild() { }, innerHTML: '', textContent: '',
    className: '', title: '', querySelectorAll: () => [], querySelector: () => null
  };
}
const w = {
  document: {
    createElement: () => stubEl(), createDocumentFragment: () => stubEl(),
    body: { addEventListener() { }, appendChild() { } },
    getElementById: () => null, querySelectorAll: () => [], addEventListener() { }
  },
  devicePixelRatio: 1, addEventListener() { },
  localStorage: { getItem: () => null, setItem() { } },
  requestAnimationFrame: () => 0
};
w.window = w;
const ctx = vm.createContext(w);
const FILES = [
  'js/util/math.js', 'js/util/rng.js',
  'js/game/collision.js', 'js/engine/nav.js', 'js/game/maps.js',
  'js/game/weapons.js', 'js/game/mods.js',
  'js/game/entities.js', 'js/game/bots.js', 'js/game/grenades.js',
  'js/game/match.js', 'js/game/buymenu.js'
];
for (const f of FILES) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const { MAPS, Match, WEAPONS, BotController, BOT_ROLES } = w;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
}
function line(t) { console.log('\n' + '─'.repeat(66) + '\n' + t); }

function newMatch(mode, maxRounds) {
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: mode || 'bomb', maxRounds: maxRounds || 30 });
  m.setMap(map);
  return m;
}

/* ==================== 1. 分配比例 ==================== */
line('【1】角色配比：T 60/20/20，CT 40/40/20');
{
  const target = {
    T: { breach: 0.60, support: 0.20, sniper: 0.20 },
    CT: { breach: 0.40, support: 0.40, sniper: 0.20 }
  };
  let allSum = true, allClose = true;
  const detail = [];
  for (const team of ['T', 'CT']) {
    for (let n = 1; n <= 10; n++) {
      const plan = BotController.allocateRoles(team, n);
      if (plan.length !== n) allSum = false;
      const cnt = { breach: 0, support: 0, sniper: 0 };
      plan.forEach(r => cnt[r]++);
      // 容差：取整误差最多 1 人（大队伍按比例）
      for (const k of ['breach', 'support', 'sniper']) {
        if (Math.abs(cnt[k] / n - target[team][k]) > Math.max(0.26, 1.01 / n)) allClose = false;
      }
      if (n === 5) detail.push(team + ':' + n + '人=' + cnt.breach + '/' + cnt.support + '/' + cnt.sniper);
    }
  }
  check('任何人数都能分完（总和不丢人）', allSum);
  check('比例接近目标（最大余数法）', allClose, detail.join('  '));

  const p5t = BotController.allocateRoles('T', 5);
  const p5ct = BotController.allocateRoles('CT', 5);
  const c5t = { breach: 0, support: 0, sniper: 0 }; p5t.forEach(r => c5t[r]++);
  const c5ct = { breach: 0, support: 0, sniper: 0 }; p5ct.forEach(r => c5ct[r]++);
  check('T 5 人：3 突破 / 1 支援 / 1 精确', c5t.breach === 3 && c5t.support === 1 && c5t.sniper === 1,
    c5t.breach + '/' + c5t.support + '/' + c5t.sniper);
  check('CT 5 人：2 突破 / 2 支援 / 1 精确', c5ct.breach === 2 && c5ct.support === 2 && c5ct.sniper === 1,
    c5ct.breach + '/' + c5ct.support + '/' + c5ct.sniper);
}

/* ==================== 2. 开局分配 ==================== */
line('【2】开局自动给 Bot 划分角色（本地玩家不参与）');
{
  const m = newMatch('bomb', 16);
  m.addLocal('T', '玩家');
  for (let i = 0; i < 5; i++) m.addBot('T', 'T' + i);
  for (let i = 0; i < 5; i++) m.addBot('CT', 'C' + i);
  m.startMatch();

  const tBots = m.teams.T.filter(e => e.isBot);
  const ctBots = m.teams.CT.filter(e => e.isBot);
  const cnt = (arr) => {
    const c = { breach: 0, support: 0, sniper: 0 };
    arr.forEach(e => { if (e.bot && c[e.bot.baseRole] != null) c[e.bot.baseRole]++; });
    return c;
  };
  const ct1 = cnt(tBots), cc1 = cnt(ctBots);
  check('T 方 5 个 Bot 都分到角色', tBots.every(e => !!BOT_ROLES[e.bot.baseRole]),
    JSON.stringify(ct1));
  check('CT 方 5 个 Bot 都分到角色', ctBots.every(e => !!BOT_ROLES[e.bot.baseRole]),
    JSON.stringify(cc1));
  check('本地玩家没有 bot 控制器（不占角色名额）', !m.local.bot);
  check('T 方比例 3/1/1', ct1.breach === 3 && ct1.support === 1 && ct1.sniper === 1, JSON.stringify(ct1));
  check('CT 方比例 2/2/1', cc1.breach === 2 && cc1.support === 2 && cc1.sniper === 1, JSON.stringify(cc1));
}

/* ==================== 3. 换边重新分配 ==================== */
line('【3】半场换边后重新生成角色（按新阵营比例）');
{
  const m = newMatch('bomb', 16);
  m.addLocal('T', '玩家');
  for (let i = 0; i < 10; i++) m.addBot(i % 2 ? 'CT' : 'T', 'B' + i);
  m.startMatch();
  // 记录换边前的角色，确认换边后确实重新分配
  const before = new Map();
  m.entities.forEach(e => { if (e.isBot) before.set(e.id, e.bot.baseRole); });

  m.round = Math.floor(m.maxRounds / 2);   // 下一回合 = 半场
  m.nextRound();

  const cnt = (team) => {
    const c = { breach: 0, support: 0, sniper: 0 };
    (m.teams[team] || []).filter(e => e.isBot).forEach(e => { c[e.bot.baseRole]++; });
    return c;
  };
  const ctNow = cnt('CT');
  const nCT = (m.teams.CT || []).filter(e => e.isBot).length;
  check('换边后 CT 队按 40/40/20 重分',
    Math.abs(ctNow.breach / nCT - 0.4) < 0.26 &&
    Math.abs(ctNow.support / nCT - 0.4) < 0.26 &&
    Math.abs(ctNow.sniper / nCT - 0.2) < 0.26,
    nCT + '人 = ' + ctNow.breach + '/' + ctNow.support + '/' + ctNow.sniper);

  let changed = 0;
  m.entities.forEach(e => { if (e.isBot && before.get(e.id) !== e.bot.baseRole) changed++; });
  check('换边后角色会重新洗牌（不是沿用旧的）', changed > 0, changed + ' 个 Bot 角色变化');
}

/* ==================== 4. AWP 动态覆盖 ==================== */
line('【4】拿到 AWP 自动变精确射手，丢掉还原');
{
  const m = newMatch('bomb', 16);
  m.addLocal('T', '玩家');
  const b = m.addBot('T', '突破手');
  m.startMatch();
  const bot = b.bot;
  bot.baseRole = 'breach';
  // 开局 C4 可能随机落在它身上 —— 持包会（正确地）临时变支援防御，
  // 这里先清掉携带状态，单独验证 AWP 的覆盖规则
  m.setBombCarrier(b, false);

  check('基础角色是突破侦察', bot.baseRoleName() === '突破侦察', bot.baseRoleName());
  check('没 AWP 时生效角色仍是突破侦察', bot.roleNow() === 'breach', bot.roleNow());

  b.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
  check('拿到 AWP → 生效角色变精确射手', bot.roleNow() === 'sniper', bot.roleName());
  check('基础角色不变（丢枪要还原）', bot.baseRole === 'breach', bot.baseRole);

  b.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  check('换成 AK → 还原成突破侦察', bot.roleNow() === 'breach', bot.roleName());

  b.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
  delete b.weapons[1];
  check('AWP 被丢掉 → 还原成突破侦察', bot.roleNow() === 'breach', bot.roleName());
}

/* ==================== 5. C4 动态覆盖 ==================== */
line('【5】T 拿到 C4 自动变支援防御，交出还原');
{
  const m = newMatch('bomb', 16);
  m.addLocal('T', '玩家');
  const b = m.addBot('T', '狙击手');
  m.startMatch();
  const bot = b.bot;
  bot.baseRole = 'sniper';
  b.hasBomb = false;

  check('基础角色是精确射手', bot.roleNow() === 'sniper', bot.roleName());
  m.setBombCarrier(b, true);
  check('拿到 C4 → 变支援防御', bot.roleNow() === 'support', bot.roleName());
  check('基础角色仍是精确射手', bot.baseRole === 'sniper', bot.baseRole);

  m.setBombCarrier(b, false);
  check('交出 C4 → 还原精确射手', bot.roleNow() === 'sniper', bot.roleName());

  // CT 拿不到 C4，不该被影响
  const c = m.addBot('CT', 'CT手');
  c.bot.baseRole = 'breach';
  c.hasBomb = true;   // 极端伪造
  check('CT 即使 hasBomb 也不会变支援防御', c.bot.roleNow() === 'breach', c.bot.roleName());
}

/* ==================== 6. 购买差异 ==================== */
line('【6】购买差异：狙击手攒 AWP / CT 支援先买钳 / 突破买最好');
{
  const mk = (team, role, money) => {
    const m = newMatch('bomb', 16);
    m.addLocal(team === 'T' ? 'CT' : 'T', '玩家');
    const bot = m.addBot(team, 'B');
    m.startMatch();
    bot.bot.baseRole = role;
    bot.money = money;
    bot.armor = 0; bot.helmet = false; bot.hasDefuse = false;
    bot.weapons = {}; bot.grenades = { he: 0, smoke: 0, flash: 0 };
    m.phase = 'freeze';
    m.botBuy(bot);
    return { m, bot };
  };

  // 精确射手：钱够 → 买 AWP
  const a1 = mk('T', 'sniper', 5000);
  check('精确射手 $5000 → 买 AWP', a1.bot.weapons[1] && a1.bot.weapons[1].id === 'awp',
    a1.bot.weapons[1] && a1.bot.weapons[1].id);

  // 精确射手：中间档 → 攒钱（不买步枪）
  const a2 = mk('T', 'sniper', 3300);
  check('精确射手 $3300 → 攒钱不买主武器', !a2.bot.weapons[1],
    a2.bot.weapons[1] ? a2.bot.weapons[1].id : '空手攒钱');
  check('精确射手攒钱时也不囤手雷', (a2.bot.grenades.he || 0) === 0,
    JSON.stringify(a2.bot.grenades));

  // 精确射手：差太远 → 买便宜过渡枪
  const a3 = mk('T', 'sniper', 2000);
  check('精确射手 $2000 → 买 mp9 过渡', a3.bot.weapons[1] && a3.bot.weapons[1].id === 'mp9',
    a3.bot.weapons[1] && a3.bot.weapons[1].id);

  // CT 支援：先买拆弹钳
  const s1 = mk('CT', 'support', 1000);
  check('CT 支援 $1000 → 优先买拆弹钳', s1.bot.hasDefuse === true, '钳=' + s1.bot.hasDefuse);
  // CT 非支援同样金额：先买甲，买不了钳
  const s2 = mk('CT', 'breach', 1000);
  check('CT 突破 $1000 → 先买护甲（钳让给支援手）',
    s2.bot.armor > 0 && s2.bot.hasDefuse === false,
    '甲=' + s2.bot.armor + ' 钳=' + s2.bot.hasDefuse);

  // 突破手：钱够就买最好的
  const b1 = mk('T', 'breach', 3100);
  check('T 突破 $3100 → 买 AK-47（预算内最好）',
    b1.bot.weapons[1] && b1.bot.weapons[1].id === 'ak47',
    b1.bot.weapons[1] && b1.bot.weapons[1].id);
}

/* ==================== 7. 行为权重差异 ==================== */
line('【7】行为差异：查探意愿 / 换区节奏 / 劣势避险');
{
  const m = newMatch('tdm', 0);
  m.addLocal('T', '玩家');
  const bs = [];
  for (let i = 0; i < 3; i++) bs.push(m.addBot('T', 'B' + i));
  m.startMatch();
  const roles = ['breach', 'support', 'sniper'];
  bs.forEach((e, i) => { e.bot.baseRole = roles[i]; });

  const cfg = roles.map(r => bs.find(x => x.bot.baseRole === r).bot.roleCfg());
  check('突破手最愿意查探（investigate 最高）',
    cfg[0].investigate > cfg[1].investigate && cfg[0].investigate > cfg[2].investigate,
    cfg.map(c => c.investigate).join(' / '));
  check('突破手换区最频繁（roam 最高）',
    cfg[0].roam > cfg[1].roam && cfg[0].roam > cfg[2].roam,
    cfg.map(c => c.roam).join(' / '));
  check('狙击手最保守（pushBias 最低）',
    cfg[2].pushBias < cfg[0].pushBias && cfg[2].pushBias < cfg[1].pushBias,
    cfg.map(c => c.pushBias).join(' / '));

  // 交火效用：同样局面下突破手更想 push、狙击手更想 kite
  const util = (e) => {
    e.bot.target = m.entities.find(x => x.team !== e.team && x.alive && x !== e) || null;
    e.bot.targetVisible = true;
    const mode = e.bot.scoreCombatModes({ entities: m.entities, match: m });
    return { mode: mode, u: e.bot.utility };
  };
  const ub = util(bs[0]), us = util(bs[2]);
  check('同局面下突破手 push 分高于狙击手',
    ub.u.push > us.u.push, ub.u.push.toFixed(2) + ' vs ' + us.u.push.toFixed(2));
  check('同局面下狙击手 kite 分高于突破手',
    us.u.kite > ub.u.kite, us.u.kite.toFixed(2) + ' vs ' + ub.u.kite.toFixed(2));

  // 劣势避险：把狙击手一方打成 1 人打 4 人
  const m2 = newMatch('bomb', 16);
  m2.addLocal('T', '玩家');
  const sn = m2.addBot('T', '狙');
  for (let i = 0; i < 4; i++) m2.addBot('CT', 'C' + i);
  m2.startMatch();
  sn.bot.baseRole = 'sniper';
  sn.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
  m2.entities.filter(x => x.team === 'T' && x !== sn).forEach(x => { x.alive = false; });
  // 敌方满员且装备更好
  m2.entities.filter(x => x.team === 'CT').forEach(x => {
    x.alive = true; x.armor = 100;
    x.weapons[1] = { id: 'm4', ammo: 30, reserve: 90, mods: null };
  });
  sn.bot._advAt = -99;
  const adv = sn.bot.teamAdvantage();
  check('劣势判定：1 打 4 且对方装备更好 → advantage 明显为负', adv <= -1.5,
    adv.toFixed(2));
  check('狙击手在悬殊劣势下进入避战状态', sn.bot.shouldAvoidFight() === true);

  // 均势时不该避战
  sn.bot._advAt = -99;
  m2.entities.filter(x => x.team === 'CT').forEach(x => { x.alive = false; });
  check('均势/优势时狙击手正常交战', sn.bot.shouldAvoidFight() === false,
    sn.bot.teamAdvantage().toFixed(2));

  // decide 层面：劣势狙击手不冲枪声点，而是撤到安全区
  {
    const m3 = newMatch('bomb', 16);
    m3.addLocal('T', '玩家');
    const sn3 = m3.addBot('T', '狙');
    for (let i = 0; i < 4; i++) m3.addBot('CT', 'C' + i);
    m3.startMatch();
    m3.phase = 'live'; m3.phaseTimer = 115;
    sn3.bot.baseRole = 'sniper';
    sn3.weapons[1] = { id: 'awp', ammo: 10, reserve: 30, mods: null };
    m3.entities.filter(x => x.team === 'T' && x !== sn3).forEach(x => { x.alive = false; });
    m3.entities.filter(x => x.team === 'CT').forEach(x => { x.alive = true; x.armor = 100; });
    sn3.bot._advAt = -99;
    const bctx = { entities: m3.entities, match: m3, local: m3.local, effects: m3.effects };
    sn3.bot.decide(1 / 60, bctx);
    check('劣势狙击手 decide 进入 retreat 状态', sn3.bot.state === 'retreat', sn3.bot.state);
  }
}

line('汇总');
console.log('  通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
