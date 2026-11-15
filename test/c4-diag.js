#!/usr/bin/env node
/**
 * c4-diag.js — C4 安放后的胜负判定体检
 *
 * 验证 CS 核心规则：**C4 一旦安放，T 方全灭不等于 CT 获胜**，
 * CT 必须真正拆掉炸弹才算赢；若炸弹爆炸则 T 胜（哪怕 T 一人不剩）。
 *
 * 用法: node test/c4-diag.js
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
const { MAPS, Match } = w;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
}

function newBombMatch() {
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 30 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('T', 'T-bot');
  m.addBot('CT', 'CT-bot');
  m.startMatch();
  m.phase = 'live';
  m.phaseTimer = 115;
  return m;
}

/** 把炸弹安放在一个合法位置并让指定队伍全灭 */
function plantAndWipe(m, wipeTeam) {
  m.bomb.planted = true;
  m.bomb.timer = Match.BOMB_FUSE;   // 与产品常量同步（30s）
  m.bomb.pos = m.local.pos.slice();
  m.bomb.defused = false;
  m.bomb.exploded = false;
  for (const e of m.entities) if (e.team === wipeTeam) e.alive = false;
}

function line(t) { console.log('\n' + '─'.repeat(64) + '\n' + t); }

/* ==================== 1. 安放后 T 全灭 → 回合必须继续 ==================== */
line('【1】C4 已安放 + T 方全灭 → 不应该判 CT 胜');
{
  const m = newBombMatch();
  plantAndWipe(m, 'T');
  m.checkWinConditions();
  check('回合没有结束（phase 仍是 live）', m.phase === 'live', m.phase);
  check('CT 没有得分', m.score.CT === 0, 'CT=' + m.score.CT);
  check('T 也没有得分', m.score.T === 0, 'T=' + m.score.T);

  // 继续跑一段时间（< 30 秒）：依然不该分出胜负
  for (let i = 0; i < 60 * 10; i++) m.update(1 / 60, INPUT);
  check('10 秒后仍在倒计时（回合未结束）', m.phase === 'live',
    'phase=' + m.phase + ' 剩余 ' + m.bomb.timer.toFixed(1) + 's');
  check('C4 倒计时在推进', m.bomb.timer < 21, m.bomb.timer.toFixed(1) + 's');
}

/* ==================== 2. 安放后 T 全灭 → C4 爆炸则 T 胜 ==================== */
line('【2】C4 已安放 + T 方全灭 + 无人拆弹 → 炸弹爆炸，T 方获胜');
{
  const m = newBombMatch();
  plantAndWipe(m, 'T');
  // 唯一存活的 CT 保持存活但不给 AI（否则它会跑去拆包，炸弹就不会炸）
  for (const e of m.entities) if (e.team === 'CT') e.bot = null;
  m.checkWinConditions();
  // 跑到炸弹爆炸（30 秒 + 余量）
  let frames = 0;
  while (frames < 60 * 35 && m.phase === 'live') { m.update(1 / 60, INPUT); frames++; }
  check('炸弹爆炸后回合结束', m.phase === 'end', m.phase);
  check('T 方获胜（即使全员阵亡）', m.score.T === 1 && m.score.CT === 0,
    'T=' + m.score.T + ' CT=' + m.score.CT);
  check('爆炸标记已置位', m.bomb.exploded === true);
  check('用了约 30 秒倒计时', frames / 60 > 28 && frames / 60 < 33, (frames / 60).toFixed(1) + 's');
}

/* ==================== 3. 安放后 T 全灭 → CT 拆弹成功则 CT 胜 ==================== */
line('【3】C4 已安放 + T 方全灭 → CT 跑去拆弹成功，CT 方获胜');
{
  const m = newBombMatch();
  plantAndWipe(m, 'T');
  m.checkWinConditions();
  const ct = m.teams.CT[0];
  // 把唯一存活的 CT 放到炸弹旁（拆弹判定：距离 < 1.7m 且在地面）
  ct.alive = true;
  ct.pos[0] = m.bomb.pos[0] + 0.5;
  ct.pos[1] = m.bomb.pos[1];
  ct.pos[2] = m.bomb.pos[2];
  ct.onGround = true;
  ct.hasDefuse = false;       // 无拆弹器 = 10 秒

  let frames = 0;
  while (frames < 60 * 15 && m.phase === 'live') {
    // 每帧把 CT 钉在炸弹旁（Bot 的 AI 可能把它带走，这里只测拆弹判定本身）
    ct.pos[0] = m.bomb.pos[0] + 0.5;
    ct.pos[2] = m.bomb.pos[2];
    ct.onGround = true;
    ct.wish.use = true;
    m.update(1 / 60, INPUT);
    frames++;
  }
  check('拆弹后回合结束', m.phase === 'end', m.phase);
  check('CT 方获胜', m.score.CT === 1 && m.score.T === 0,
    'T=' + m.score.T + ' CT=' + m.score.CT);
  check('拆弹用时约 10 秒', frames / 60 > 9 && frames / 60 < 13, (frames / 60).toFixed(1) + 's');
  check('炸弹未被引爆', m.bomb.exploded === false);
}

/* ==================== 4. 安放后 CT 全灭 → T 立即获胜 ==================== */
line('【4】C4 已安放 + CT 方全灭 → T 方应当立刻获胜（无人能拆）');
{
  const m = newBombMatch();
  plantAndWipe(m, 'CT');
  m.checkWinConditions();
  check('回合立刻结束', m.phase === 'end', m.phase);
  check('T 方获胜', m.score.T === 1 && m.score.CT === 0,
    'T=' + m.score.T + ' CT=' + m.score.CT);
}

/* ==================== 5. 未安放 + 双方全灭 → CT 胜（不再僵住） ==================== */
line('【5】未安放 + 双方全灭 → T 未完成目标，判 CT 胜');
{
  const m = newBombMatch();
  m.bomb.planted = false;
  for (const e of m.entities) e.alive = false;
  m.checkWinConditions();
  check('回合结束（不会永久僵住）', m.phase === 'end', m.phase);
  check('CT 方获胜', m.score.CT === 1 && m.score.T === 0,
    'T=' + m.score.T + ' CT=' + m.score.CT);
}

/* ==================== 6. 经济：安放后 T 方任何方式获胜都算 $3500 ==================== */
line('【6】经济奖励：安放后的胜负金额');
{
  const m = newBombMatch();
  m.bomb.planted = true;
  const r1 = m.roundReward('T', 'C4 已引爆');
  check('T 炸包胜 $3500', r1.win === 3500, r1.win);
  const r2 = m.roundReward('T', 'CT 方全部阵亡 · 无人拆弹');
  check('T 安放后全歼 CT 也是 $3500', r2.win === 3500, r2.win);

  const r3 = m.roundReward('CT', '炸弹已被拆除');
  check('CT 拆弹胜 $3500', r3.win === 3500, r3.win);

  const m2 = newBombMatch();
  m2.bomb.planted = false;
  const r4 = m2.roundReward('T', 'CT 方全部阵亡');
  check('未安放全歼 CT 是 $3250', r4.win === 3250, r4.win);
}

/* ==================== 7. Bot 会不会去拆包 ==================== */
line('【7】T 全灭后，存活的 CT Bot 会主动前往炸弹点拆包');
{
  const m = newBombMatch();
  // ⚠️ 不要手动搬 Bot 的位置：随便挑一个坐标很可能悬空或在地图外，
  //    Bot 会一直下落（onGround=false），拆弹判定永远不通过。
  //    直接用地图给它的合法出生点即可。
  const ctBot = m.entities.find(e => e.isBot && e.team === 'CT');
  plantAndWipe(m, 'T');
  m.checkWinConditions();

  let frames = 0, reachedDefuse = false, minDist = Infinity;
  const d0 = Math.hypot(ctBot.pos[0] - m.bomb.pos[0], ctBot.pos[2] - m.bomb.pos[2]);
  const trace = [];
  while (frames < 60 * 38 && m.phase === 'live') {
    m.update(1 / 60, INPUT);
    frames++;
    const d = Math.hypot(ctBot.pos[0] - m.bomb.pos[0], ctBot.pos[2] - m.bomb.pos[2]);
    minDist = Math.min(minDist, d);
    if (ctBot.bot && ctBot.bot.state === 'defuse') { reachedDefuse = true; }
    if (frames % 180 === 0) {
      trace.push('t=' + (frames / 60).toFixed(0) + 's d=' + d.toFixed(1) +
        ' st=' + (ctBot.bot ? ctBot.bot.state : '无AI') +
        ' use=' + ctBot.wish.use + ' onG=' + ctBot.onGround +
        ' prog=' + (m.bomb.defuseProgress || 0).toFixed(1) +
        ' timer=' + m.bomb.timer.toFixed(0));
    }
  }
  trace.forEach(t => console.log('     ' + t));
  check('CT Bot 主动朝炸弹移动', minDist < d0 - 3,
    d0.toFixed(1) + 'm → 最近 ' + minDist.toFixed(1) + 'm');
  check('CT Bot 进入拆弹状态', reachedDefuse || m.score.CT === 1,
    reachedDefuse ? 'state=defuse' : ('回合结果 T=' + m.score.T + ' CT=' + m.score.CT));
  check('回合最终有结果（未僵住）', m.phase === 'end', m.phase + ' @ ' + (frames / 60).toFixed(1) + 's');
}

line('汇总');
console.log('  通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
