/* ============================================================
   bot-view-diag.js — Bot 视角抖动诊断
   背景：玩家反馈「Bot 视角疯狂抽搐」（阵亡后观战 Bot 时最明显）。
   根因：aimAndShoot 每帧都 Math.random() 加一次瞄准误差，
        60Hz 下 desiredYaw 变成随机噪声，视角自然抽搐。
   本脚本量化「转向抖动」：
     - 单帧最大转角（不应超过 turn*dt 的理论上限）
     - 方向翻转率（连续两帧转角符号相反的比例，正常瞄准应很低）
     - 二阶差分（jerk，衡量抖动剧烈程度）
   用法: node test/bot-view-diag.js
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
const { MAPS, Match, M } = window;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};

function measure(diff, label) {
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  m.addBot('CT', 'bot', { difficulty: diff });
  m.startMatch();
  m.phase = 'live'; m.phaseTimer = 9999;

  const e = m.local, botE = m.entities.find(x => x.isBot);
  const bot = botE.bot;
  // 玩家站在 Bot 正前方 12 米，双方静止（纯测瞄准平滑度）
  e.alive = true; e.health = 100;
  e.pos[0] = botE.pos[0]; e.pos[2] = botE.pos[2] - 12; e.pos[1] = botE.pos[1];
  botE.yaw = Math.PI;    // 先背对目标，看它转身的过程
  bot.target = e; bot.targetVisible = true; bot.state = 'hold';
  bot.objective = [botE.pos[0], botE.pos[1], botE.pos[2]];

  const bctx = { entities: m.entities, match: m, local: e, effects: m.effects };
  const deltas = [];
  let prevYaw = botE.yaw;

  for (let i = 0; i < 180; i++) {
    // 玩家固定在原位、静止
    e.pos[0] = botE.pos[0]; e.pos[2] = botE.pos[2] - 12; e.pos[1] = botE.pos[1];
    e.yaw = Math.PI; e.pitch = 0;
    botE.wish.f = 0; botE.wish.r = 0;
    bot.update(1 / 60, bctx);
    const d = M.wrapAngle(botE.yaw - prevYaw);
    deltas.push(d);
    prevYaw = botE.yaw;
  }

  // 跳过前 40 帧（转身过程），只统计已经对准之后的抖动
  const tail = deltas.slice(40);
  let flips = 0, maxD = 0, sumAbs = 0, maxJerk = 0;
  for (let i = 0; i < tail.length; i++) {
    const a = Math.abs(tail[i]);
    sumAbs += a;
    if (a > maxD) maxD = a;
    if (i > 0 && Math.abs(tail[i]) > 1e-6 && Math.abs(tail[i - 1]) > 1e-6) {
      if (Math.sign(tail[i]) !== Math.sign(tail[i - 1])) flips++;
    }
    if (i > 0) {
      const j = Math.abs(tail[i] - tail[i - 1]);
      if (j > maxJerk) maxJerk = j;
    }
  }
  const n = tail.length;
  const flipRatio = flips / Math.max(1, n - 1);
  // 理论单帧最大转角 = turn * dt（turn 单位 rad/s）
  const turnCap = bot.cfg.turn * (1 / 60) * 1.25;
  const pass = flipRatio < 0.35 && maxD <= turnCap * 1.15;

  console.log('  ' + label.padEnd(7) +
    ' 翻转率=' + (flipRatio * 100).toFixed(0) + '%' +
    '  平均|Δyaw|=' + (sumAbs / n * 1000).toFixed(1) + 'mrad' +
    '  单帧最大=' + (maxD * 1000).toFixed(1) + 'mrad' +
    '  jerk=' + (maxJerk * 1000).toFixed(1) +
    '  上限=' + (turnCap * 1000).toFixed(1) + '  ' + (pass ? '✅ 平滑' : '❌ 抽搐'));
  return pass;
}

console.log('=== Bot 视角平滑度（目标可见、静止对枪）===');
let all = true;
for (const d of ['easy', 'normal', 'hard']) all = measure(d, d) && all;

console.log('\n=== 判定 ===');
console.log('  视角无高频抖动: ' + (all ? '✅ 通过' : '❌ 仍有抽搐（检查是否又引入了每帧随机）'));
