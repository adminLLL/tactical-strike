/* ============================================================
   botvision-diag.js — Bot 是否「透视」：隔墙场景下的行为审计
   1) 找一对被墙隔开的点位（直线距离近但互相看不见）
   2) Bot 放在 A，敌人放在 B（敌人不动、不开枪）
   3) 跑若干秒，统计：
      - Bot 是否在看不见敌人时开火（穿墙射击）
      - Bot 的朝向是否一直精确指向敌人（透视）
      - Bot 是否直接朝敌人位置直线冲过来
   用法: node test/botvision-diag.js
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', 'js');
const ctx = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean,
  performance: { now: () => 0 }
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = {
  getElementById: () => null,
  createElement: () => ({
    style: {}, classList: { add() { }, remove() { }, toggle() { } },
    addEventListener() { }, appendChild() { }
  }),
  addEventListener() { }, body: {}
};
ctx.devicePixelRatio = 1;
vm.createContext(ctx);
['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js', 'game/maps.js',
  'game/weapons.js', 'game/mods.js', 'game/entities.js', 'game/bots.js',
  'game/grenades.js', 'game/match.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });

const M = ctx.M;
const COL = ctx.COL;
const dt = 1 / 60;
let fail = 0;
const check = (name, ok, extra) => {
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + name + (extra !== undefined ? '  → ' + extra : ''));
  if (!ok) fail++;
};

/** 该点能否站人（脚下 y=0，人高 1.8，半宽 0.35） */
function freeAt(x, z) {
  const out = [];
  ctx.COL.overlap([x - 0.35, 0.05, z - 0.35], [x + 0.35, 1.75, z + 0.35], out);
  return out.length === 0;
}

/** [x,z] → 眼睛坐标（⚠️ 采样点是 [x,z] 两个分量，别取 p[2]） */
function eyeOf(p) { return [p[0], 1.62, p[1]]; }

/** 在图上找一对被墙隔开的点位 */
function findBlockedPair(map) {
  const pts = [];
  for (let x = -34; x <= 34; x += 2) {
    for (let z = -34; z <= 34; z += 2) {
      if (freeAt(x, z)) pts.push([x, z]);
    }
  }
  console.log('  可站立采样点 ' + pts.length + ' 个');
  const cand = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i], b = pts[j];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (d < 5 || d > 12) continue;
      if (COL.visible(eyeOf(a), eyeOf(b))) continue;      // 能互相看见的不算
      cand.push({ a, b, d });
      if (cand.length >= 200) break;
    }
    if (cand.length >= 200) break;
  }
  return cand;
}

function runCase(map, pair, secs) {
  const m = new ctx.Match(map, { mode: 'tdm', killTarget: 99 });
  m.setMap(map);
  const bot = m.addBot('T', 'BOT');
  const foe = m.addBot('CT', '假人');
  m.startMatch();
  m.phase = 'live';
  // 敌人关掉 AI，不开枪，只当靶子
  foe.isBot = false;
  foe.bot = null;
  foe.wish.fire = false;

  bot.pos = [pair.a[0], 0, pair.a[1]];
  bot.vel[0] = bot.vel[1] = bot.vel[2] = 0;
  foe.pos = [pair.b[0], 0, pair.b[1]];
  foe.vel[0] = foe.vel[1] = foe.vel[2] = 0;
  bot.alive = foe.alive = true;
  bot.health = foe.health = 100;

  let fireWhileBlind = 0, frames = 0, blindFrames = 0;
  let tracksReal = 0;            // 朝向更贴近「真实位置」而不是「最后已知位置」的帧
  let dmgWhileBlind = 0;         // 看不见敌人时敌人却掉血（穿墙伤害）
  let minDist = Infinity;
  const startDist = Math.hypot(bot.pos[0] - foe.pos[0], bot.pos[2] - foe.pos[2]);
  // 靶子在墙后横向来回移动：Bot 若仍能精确跟随，就是真透视
  // （静止靶的话「最后已知位置」本来就等于真实位置，测不出问题）
  const amp = 4.5, period = 5.5;
  let sawFoeEver = false;
  let lastHp = foe.health;

  const yawTo = (from, to) => Math.atan2(to[0] - from[0], -(to[2] - from[2]));

  for (let i = 0; i < secs * 60; i++) {
    const t = i / 60;
    const ph = Math.sin(t / period * Math.PI * 2);
    // 沿垂直于「A→B」的方向摆动，保证它始终藏在墙后
    const vx = pair.b[0] - pair.a[0], vz = pair.b[1] - pair.a[1];
    const vl = Math.hypot(vx, vz) || 1;
    foe.pos[0] = pair.b[0] + (-vz / vl) * amp * ph;
    foe.pos[2] = pair.b[1] + (vx / vl) * amp * ph;
    foe.vel[0] = foe.vel[1] = foe.vel[2] = 0;

    m.update(dt, {
      f: 0, r: 0, jump: false, crouch: false, walk: false,
      fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
    });

    if (!bot.alive) break;
    frames++;
    const canSee = COL.visible(bot.eyePos(), foe.eyePos());
    if (foe.health < lastHp) {
      // 掉血这一帧到底看不看得见 —— 看不见就是穿墙伤害
      if (!canSee) dmgWhileBlind++;
      lastHp = foe.health;
    }
    if (canSee) { sawFoeEver = true; continue; }
    blindFrames++;
    if (bot.wish.fire) fireWhileBlind++;
    // 只有「Bot 曾经看见过它」之后才开始统计：一开始就没见过时，
    // 它往哪走都是巧合，不能算透视
    if (!sawFoeEver) continue;
    const lk = bot.bot && bot.bot.lastKnownPos;
    const dReal = Math.abs(ctx.M.wrapAngle(yawTo(bot.pos, foe.pos) - bot.yaw));
    const dLast = lk
      ? Math.abs(ctx.M.wrapAngle(yawTo(bot.pos, lk) - bot.yaw))
      : dReal;
    // 朝真实位置比朝记忆位置更准 → 它"知道"敌人往哪动了
    if (Math.hypot(foe.pos[0] - bot.pos[0], foe.pos[2] - bot.pos[2]) > 2 &&
        dReal + 0.06 < dLast) tracksReal++;
    minDist = Math.min(minDist, Math.hypot(bot.pos[0] - foe.pos[0], bot.pos[2] - foe.pos[2]));
  }

  return {
    startDist, minDist, frames, blindFrames,
    fireWhileBlind, tracksReal, dmgWhileBlind,
    hpFoe: foe.health
  };
}

console.log('========================================');
console.log(' Bot 隔墙行为审计');
console.log('========================================');

const map = ctx.MAPS[0];
// ⚠️ COL.init(map) 是在 Match.setMap 里调的：不先建一场比赛，
// 碰撞网格是空的，COL.visible 会永远返回 true（看起来"全场都能互相看见"）
new ctx.Match(map, { mode: 'tdm', killTarget: 99 }).setMap(map);
const pairs = findBlockedPair(map);
console.log('\n找到 ' + pairs.length + ' 对隔墙点位（' + map.name + '）');
if (!pairs.length) { console.log('找不到隔墙点位，换张图'); process.exit(2); }

let totalFire = 0, totalTrack = 0, totalBlind = 0, totalDmg = 0, worst = [];
const N = Math.min(6, pairs.length);
for (let i = 0; i < N; i++) {
  const r = runCase(map, pairs[i], 6);
  totalFire += r.fireWhileBlind;
  totalTrack += r.tracksReal;
  totalBlind += r.blindFrames;
  totalDmg += r.dmgWhileBlind;
  worst.push(r);
  console.log('\n[' + (i + 1) + '] 距离 ' + r.startDist.toFixed(1) + 'm → 最近 ' + r.minDist.toFixed(1) + 'm' +
    ' | 失明帧 ' + r.blindFrames + ' | 穿墙开火 ' + r.fireWhileBlind +
    ' | 跟随真实位置 ' + Math.round(r.tracksReal / Math.max(1, r.blindFrames) * 100) + '%' +
    ' | 失明掉血 ' + r.dmgWhileBlind + ' 次' +
    ' | 敌人剩血 ' + r.hpFoe);
}

console.log('\n----------------------------------------');
console.log('汇总（' + N + ' 个隔墙场景，每个 6 秒）');
console.log('  看不见敌人的帧数              : ' + totalBlind);
console.log('  其中开火的帧数                : ' + totalFire);
console.log('  其中朝向更贴近"真实位置"的帧数: ' + totalTrack);
console.log('  看不见却掉血的次数            : ' + totalDmg);
console.log('');

check('看不见敌人时绝不开火（0 帧）', totalFire === 0, totalFire + ' 帧');
const trackPct = totalTrack / Math.max(1, totalBlind);
check('隔墙时不追踪敌人的真实移动（<8% 帧）', trackPct < 0.08, (trackPct * 100).toFixed(1) + '%');
check('隔墙时敌人不掉血（0 次）', totalDmg === 0, totalDmg + ' 次');

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌'));
process.exit(fail === 0 ? 0 : 1);
