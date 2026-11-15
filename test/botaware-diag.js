/* ============================================================
   botaware-diag.js — Bot 是否会「凭空知道你在哪」（决策级透视）
   场景：玩家躲在离包点很远、四面被墙挡住、不动也不开枪的位置。
   Bot 从出生点出发，正常应该去包点；如果它们径直摸到玩家藏身处，
   说明决策层用了玩家的真实坐标（透视）。
   用法: node test/botaware-diag.js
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
const check = (n, ok, extra) => {
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + n + (extra !== undefined ? '  → ' + extra : ''));
  if (!ok) fail++;
};

function freeAt(x, z) {
  const out = [];
  COL.overlap([x - 0.35, 0.05, z - 0.35], [x + 0.35, 1.75, z + 0.35], out);
  return out.length === 0;
}
const eyeOf = (p) => [p[0], 1.62, p[1]];

const map = ctx.MAPS[0];
const boot = new ctx.Match(map, { mode: 'tdm', killTarget: 99999 });
boot.setMap(map);

// 找一个「远离所有包点、且与所有出生点互相看不见」的角落
const sitePos = map.sites.map(s => s.pos);
const allSpawns = map.spawns.T.concat(map.spawns.CT);
let hide = null;
for (let x = -34; x <= 34 && !hide; x += 2) {
  for (let z = -34; z <= 34 && !hide; z += 2) {
    if (!freeAt(x, z)) continue;
    const p = [x, z];
    const farFromSites = sitePos.every(s => Math.hypot(s[0] - x, s[2] - z) > 16);
    if (!farFromSites) continue;
    const hidden = allSpawns.every(sp => !COL.visible(eyeOf(p), eyeOf(sp)));
    if (hidden) hide = p;
  }
}
if (!hide) { console.log('找不到合适的藏身点'); process.exit(2); }
console.log('藏身点: [' + hide[0] + ', ' + hide[1] + ']');
console.log('  与最近包点距离: ' + Math.min.apply(null, sitePos.map(s => Math.hypot(s[0] - hide[0], s[2] - hide[1]))).toFixed(1) + 'm');
console.log('  与所有出生点均无视线\n');

/** 跑一轮：玩家静默潜伏，统计 Bot 靠到多近 */
function trial(seed) {
  const m = new ctx.Match(map, { mode: 'tdm', killTarget: 99999 });
  m.setMap(map);
  const heroes = [];
  for (let i = 0; i < 3; i++) heroes.push(m.addBot('CT', 'BOT' + i));
  const player = m.addBot('T', '潜伏者');
  m.startMatch();
  m.phase = 'live';
  m.phaseTimer = 9999;

  // 玩家关掉 AI，站在藏身点一动不动、绝不开枪
  player.isBot = false;
  player.bot = null;
  player.pos = [hide[0], 0, hide[1]];
  player.vel[0] = player.vel[1] = player.vel[2] = 0;
  player.alive = true; player.health = 100;

  let minD = Infinity, targetFrames = 0, targetNoLosFrames = 0, acquireNoLos = 0;
  const input = {
    f: 0, r: 0, jump: false, crouch: false, walk: false,
    fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
  };
  for (let i = 0; i < 40 * 60; i++) {
    player.pos[0] = hide[0]; player.pos[2] = hide[1];
    player.vel[0] = player.vel[1] = player.vel[2] = 0;
    player.wish.fire = false;
    m.update(dt, input);
    for (const b of heroes) {
      if (!b.alive) continue;
      const d = Math.hypot(b.pos[0] - player.pos[0], b.pos[2] - player.pos[2]);
      if (d < minD) minD = d;
      const bot = b.bot;
      if (!bot) continue;
      const hasTarget = bot.target === player;
      const los = COL.visible(b.eyePos(), player.eyePos());
      if (hasTarget) {
        targetFrames++;
        if (!los) targetNoLosFrames++;
        if (!bot._wasTarget && !los) acquireNoLos++;
      }
      bot._wasTarget = hasTarget;
    }
    if (!player.alive) break;
  }
  return { minD, targetFrames, targetNoLosFrames, acquireNoLos, hp: player.health };
}

console.log('========================================');
console.log(' 静默潜伏 40 秒 × 3 轮（玩家不动、不开枪、全程无视线）');
console.log('========================================');

let worstMin = Infinity, totalNoLos = 0, totalAcquireBad = 0, totalTarget = 0;
for (let i = 0; i < 3; i++) {
  const r = trial(i);
  worstMin = Math.min(worstMin, r.minD);
  totalNoLos += r.targetNoLosFrames;
  totalAcquireBad += r.acquireNoLos;
  totalTarget += r.targetFrames;
  console.log('\n[第 ' + (i + 1) + ' 轮] Bot 最近靠到 ' + r.minD.toFixed(1) + 'm' +
    ' | 锁定玩家 ' + r.targetFrames + ' 帧（其中无视线 ' + r.targetNoLosFrames + '）' +
    ' | 无视线锁定玩家 ' + r.acquireNoLos + ' 次 | 玩家血量 ' + r.hp);
}

console.log('\n----------------------------------------');
check('不会在无视线时"锁定"玩家（首次锁定时必须有视线）', totalAcquireBad === 0, totalAcquireBad + ' 次');
// 失去视线后允许短暂保留目标（记忆），但不能超过 2.5 秒 = 150 帧 × 3 个 Bot
check('无视线仍锁定的帧数在记忆窗口内', totalNoLos <= 150 * 3 * 3, totalNoLos + ' 帧');
check('Bot 没有摸到藏身处（>6m）', worstMin > 6, '最近 ' + worstMin.toFixed(1) + 'm');

console.log('\n' + (fail === 0 ? '全部通过 ✅ 没有决策级透视' : fail + ' 项失败 ❌'));
process.exit(fail === 0 ? 0 : 1);
