/* ============================================================
   mapv2-diag.js — 新版地图 / 战术剧本诊断
   ------------------------------------------------------------
   验证四件事：
     ① Bot 会不会被楼梯 / 坡道 / 河床卡住（"想走但 1.2 秒内位移 < 0.42m"）
     ② 运河货场：Bot 会不会真的用上二层（B 点在二层钢板上）
     ③ 开局战术：开局各 Bot 的目标点分歧度（越大越不像"一窝蜂冲中路"）
     ④ 下包：整局跑下来 T 方至少成功下包一次

   运行：node test/mapv2-diag.js [地图id]
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const window = {
  document: { createElement: () => ({ getContext: () => ({}) }) },
  devicePixelRatio: 1, addEventListener() { }
};
window.window = window;
const ctx = vm.createContext(window);

// 固定随机种子：地图对局里 Bot 行为差异极大，不固定就没法对比前后
const SEED = parseInt(process.env.DIAG_SEED || '20261117', 10);
vm.runInContext(`Math.random = (function(){ let a=${SEED}|0; return function(){ a|=0; a=(a+0x6D2B79F5)|0; let t=Math.imul(a^(a>>>15),1|a); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; }; })();`, ctx);

const FILES = [
  'js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js',
  'js/game/maps.js', 'js/game/weapons.js', 'js/game/mods.js', 'js/game/entities.js',
  'js/game/bots.js', 'js/game/grenades.js', 'js/game/match.js', 'js/game/buymenu.js',
  'js/ui/hud.js', 'js/ui/menu.js'
];
for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });

const { MAPS, Match, COL, NAV } = window;
const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};

const only = process.argv[2];
const ids = only ? [only] : ['dust_rush', 'jungle_fort', 'canal_yard', 'ice_world'];

let bad = 0;

for (const id of ids) {
  const map = MAPS.get(id);
  COL.init(map);
  NAV.build(map);

  const m = new Match(map, { mode: 'bomb', maxRounds: 40, freezeTime: 3, roundTime: 95 });
  m.setMap(map);
  for (let i = 0; i < 4; i++) m.addBot('T', 'T' + i);
  for (let i = 0; i < 4; i++) m.addBot('CT', 'CT' + i);
  m.startMatch();

  const bots = m.entities.filter(e => e.isBot);
  let botFrames = 0, stuckWindows = 0;
  let upFrames = 0, upTotal = 0;
  let plants = 0, lastPlanted = false;
  const plantSites = [];
  let objSpread = null;
  let liveStart = -1;

  for (let f = 0; f < 60 * 210; f++) {
    m.update(1 / 60, INPUT);
    if (m.phase === 'live' && liveStart < 0) liveStart = m.time;
    if (m.bomb.planted && !lastPlanted) {
      plants++;
      const s = m.siteAt(m.bomb.pos);
      if (s) plantSites.push(s.id);
    }
    lastPlanted = m.bomb.planted;

    for (const e of bots) {
      if (!e.alive) continue;
      botFrames++;
      if (e.pos[1] > 3.4) upFrames++;
      upTotal++;
      if (!e.bot._wStart) { e.bot._wStart = e.pos.slice(); e.bot._wT = 0; }
      e.bot._wT += 1 / 60;
      if (e.bot._wT >= 1.2) {
        const moved = Math.hypot(e.pos[0] - e.bot._wStart[0], e.pos[2] - e.bot._wStart[2]);
        const wish = Math.hypot(e.wish.f, e.wish.r);
        if (wish > 0.45 && e.onGround && moved < 0.42) stuckWindows++;
        e.bot._wStart = e.pos.slice();
        e.bot._wT = 0;
      }
    }

    // 开局 4 秒：各人目标点的分歧度（不是位置，而是"想去的地方"）
    if (objSpread === null && liveStart > 0 && m.time - liveStart > 4.0) {
      const g = {};
      for (const e of bots) {
        if (!e.alive || !e.bot.objective) continue;
        (g[e.team] = g[e.team] || []).push(e.bot.objective);
      }
      const avg = (arr) => {
        let s = 0, n = 0;
        for (let i = 0; i < arr.length; i++) {
          for (let j = i + 1; j < arr.length; j++) {
            s += Math.hypot(arr[i][0] - arr[j][0], arr[i][2] - arr[j][2]); n++;
          }
        }
        return n ? s / n : 0;
      };
      objSpread = { T: avg(g.T || []), CT: avg(g.CT || []) };
    }
  }

  const stuckPct = stuckWindows / Math.max(1, botFrames) * 100;
  console.log('\n【' + map.name + '】' + map.tag);
  console.log('  对局 ' + m.time.toFixed(0) + 's / ' + m.round + ' 回合  比分 T ' + m.score.T + ' : ' + m.score.CT);
  console.log('  Bot 卡住窗口: ' + stuckWindows + ' 次（' + stuckPct.toFixed(3) + '% 实体·秒）' +
    (stuckPct < 0.6 ? '  ✅' : '  ❌ 仍有明显卡住'));
  if (stuckPct >= 0.6) bad++;

  const upPct = upFrames / Math.max(1, upTotal) * 100;
  const needUp = (id === 'canal_yard');
  console.log('  二层以上占用: ' + upPct.toFixed(2) + '%' + (needUp ? (upPct > 2 ? '  ✅' : '  ❌ Bot 不上二层') : ''));
  if (needUp && upPct <= 2) bad++;

  if (objSpread) {
    console.log('  开局目标分歧度: T ' + objSpread.T.toFixed(1) + 'm / CT ' + objSpread.CT.toFixed(1) + 'm' +
      (Math.max(objSpread.T, objSpread.CT) > 8 ? '  ✅ 有分路' : '  ❌ 全挤同一个目标'));
    if (Math.max(objSpread.T, objSpread.CT) <= 8) bad++;
  }

  console.log('  下包: ' + plants + ' 次' + (plantSites.length ? '（' + plantSites.join('/') + '）' : '') +
    (plants > 0 ? '  ✅' : '  ❌ 整局没下过包'));
  if (!plants) bad++;
  if (NAV.fixedWaypoints) console.log('  路点吸附: ' + NAV.fixedWaypoints + ' 个');
}

console.log('\n结论: ' + (bad === 0 ? '✅ 全部通过' : '❌ ' + bad + ' 项异常'));
process.exit(bad === 0 ? 0 : 1);
