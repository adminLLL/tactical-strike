/* 诊断脚本：实测复现 2 个新报告的问题
 * 1. 手雷无法投掷
 * 2. Bot 更笨了，容易卡在墙角不动（上一轮智能增强的回归）
 * 用法：node test/grenade-bot-diag.js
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
const { MAPS, Match, COL, NAV, M, WEAPONS, GRENADES } = window;

function line(t) { console.log('\n' + '='.repeat(68) + '\n' + t + '\n' + '='.repeat(68)); }
const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };

/* ================= 1. 手雷 ================= */
line('【问题1】手雷投掷');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 30, respawnDelay: 5 });
  m.setMap(map); m.addLocal('T', '玩家'); m.addBot('CT', 'bot'); m.startMatch();
  const e = m.local;
  GRENADES.list.length = 0;

  console.log('  初始手雷: ' + JSON.stringify(e.grenades));
  console.log('  grenadeSlot(): ' + e.grenadeSlot() + '（0 = 没有手雷）');

  // 场景A：没手雷时按 G
  e.wish.throwGrenade = true;
  m.update(1 / 60, INPUT);
  console.log('  没手雷按 G → 投掷物数=' + GRENADES.list.length +
    ' wish.throwGrenade=' + e.wish.throwGrenade);
  console.log('  ⚠️ 若 wish 仍为 true，之后买到手雷会立刻自动飞出去（意图没清）');

  // 场景B：买一颗 HE 再按 G
  e.wish.throwGrenade = false;
  e.grenades.he = 1;
  e.grenadeCooldown = 0;
  console.log('\n  给 1 颗 HE，grenadeSlot()=' + e.grenadeSlot());
  e.wish.throwGrenade = true;
  m.update(1 / 60, INPUT);
  console.log('  按 G → 投掷物数=' + GRENADES.list.length +
    ' 剩余 HE=' + e.grenades.he + ' wish=' + e.wish.throwGrenade);
  console.log('  → ' + (GRENADES.list.length > 0 ? '能投 ✅' : '投不出去 ❌'));

  // 场景C：通过购买菜单买手雷（真实路径）
  e.grenades.he = 0; e.wish.throwGrenade = false; e.grenadeCooldown = 0;
  GRENADES.list.length = 0;
  const bu = window.BUYMENU;
  bu.setContext(e, m);
  const bought = bu.buy('he');
  console.log('\n  BUYMENU.buy(he) = ' + bought + ' → grenades=' + JSON.stringify(e.grenades) +
    ' weapons[4]=' + JSON.stringify(e.weapons[4]));
  e.wish.throwGrenade = true;
  m.update(1 / 60, INPUT);
  console.log('  买完按 G → 投掷物数=' + GRENADES.list.length + ' 剩余 HE=' + e.grenades.he);
  console.log('  → ' + (GRENADES.list.length > 0 ? '能投 ✅' : '投不出去 ❌'));

  // 场景D：KeyG 链路 —— 检查 readInput 是否会覆盖 wish.throwGrenade
  const mainSrc = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  const readBody = mainSrc.slice(mainSrc.indexOf('readInput(e)'), mainSrc.indexOf('readInput(e)') + 1400);
  console.log('\n  readInput 里有 throwGrenade: ' + /throwGrenade/.test(readBody));
  const applyBody = fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8')
    .slice(fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8').indexOf('Match.prototype.applyLocalInput'),
      fs.readFileSync(path.join(ROOT, 'js/game/match.js'), 'utf8').indexOf('Match.prototype.applyLocalInput') + 900);
  console.log('  applyLocalInput 里有 throwGrenade: ' + /throwGrenade/.test(applyBody));
  console.log('  → KeyG 直接写 e2.wish.throwGrenade；若 applyLocalInput 不覆盖就能传到 updateThrowables');

  // 场景E：freeze 阶段投掷
  const bm = new Match(map, { mode: 'bomb', maxRounds: 16 });
  bm.setMap(map); bm.addLocal('T', 'p'); bm.addBot('CT', 'b'); bm.startMatch();
  const be = bm.local;
  be.grenades.he = 1; be.grenadeCooldown = 0;
  GRENADES.list.length = 0;
  be.wish.throwGrenade = true;
  bm.update(1 / 60, INPUT);
  console.log('\n  freeze(购买阶段)按 G → 投掷物数=' + GRENADES.list.length +
    ' 剩余=' + be.grenades.he);
}

/* ================= 2. Bot 卡墙角 ================= */
line('【问题2】Bot 卡墙角（统计各 Bot 的静止时长）');
{
  for (const mapId of ['dust_rush', 'canal_yard', 'oasis_keep', 'ice_world']) {
    const map = MAPS.get(mapId);
    const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
    m.setMap(map);
    m.addLocal('T', '玩家');
    for (let i = 0; i < 9; i++) m.addBot(i % 2 ? 'CT' : 'T', 'bot' + i);
    m.startMatch();
    m.phase = 'live'; m.phaseTimer = 9999;   // 一直打到回合结束

    const bots = m.entities.filter(x => x.isBot);
    const stat = bots.map(() => ({ still: 0, maxStill: 0, total: 0, moved: 0 }));
    const last = bots.map(b => b.pos.slice());
    const phaseFrames = {};
    const N = 60 * 90;    // 90 秒游戏时间
    for (let f = 0; f < N; f++) {
      m.update(1 / 60, INPUT);
      phaseFrames[m.phase] = (phaseFrames[m.phase] || 0) + 1;
      // ⚠️ 只在 live（正式交战）阶段统计静止：
      //    end / freeze / over 阶段 Bot 本来就该站着不动，不能算「卡住」
      const live = m.phase === 'live';
      bots.forEach((b, i) => {
        if (!live || !b.alive) { stat[i].still = 0; last[i] = b.pos.slice(); return; }
        const d = Math.hypot(b.pos[0] - last[i][0], b.pos[2] - last[i][2]);
        if (d < 0.008) {
          stat[i].still++;
          stat[i].maxStill = Math.max(stat[i].maxStill, stat[i].still);
        } else {
          stat[i].moved += d;
          stat[i].still = 0;
        }
        last[i] = b.pos.slice();
        stat[i].total++;
      });
    }
    const maxStills = stat.map(s => +(s.maxStill / 60).toFixed(1));
    const stuckCount = maxStills.filter(x => x > 4).length;
    const avg = (maxStills.reduce((a, b) => a + b, 0) / maxStills.length).toFixed(1);
    const ph = Object.keys(phaseFrames).map(k => k + ':' + (phaseFrames[k] / 60).toFixed(0) + 's').join(' ');
    console.log('  ' + mapId.padEnd(12) + ' live阶段最长静止(s): ' + maxStills.join(' ') +
      ' | 平均 ' + avg + 's | 卡住>4s: ' + stuckCount + '/' + bots.length);
    console.log('  ' + ''.padEnd(12) + ' phase 分布: ' + ph);
  }

  // scatter 生成的目标点是否落在墙里
  console.log('\n  scatter 目标点可达性抽样:');
  const map = MAPS.get('dust_rush');
  const m2 = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m2.setMap(map); m2.addLocal('T', 'p');
  for (let i = 0; i < 9; i++) m2.addBot(i % 2 ? 'CT' : 'T', 'b' + i);
  m2.startMatch();
  let inside = 0, unreachable = 0, total = 0;
  for (const b of m2.entities.filter(x => x.isBot)) {
    for (const site of map.sites) {
      for (let k = 0; k < 12; k++) {
        const p = b.bot.scatter(site.pos);
        total++;
        // 是否嵌在碰撞盒里
        const hits = [];
        COL.overlap([p[0] - 0.42, p[1], p[2] - 0.42], [p[0] + 0.42, p[1] + 1.8, p[2] + 0.42], hits);
        if (hits.length) inside++;
        // 能否寻到路
        const path = NAV.path(b.pos, p);
        if (!path || !path.length) unreachable++;
      }
    }
  }
  console.log('    抽样 ' + total + ' 个点: 嵌在墙里 ' + inside + ' (' +
    (inside / total * 100).toFixed(0) + '%) | 无路可达 ' + unreachable + ' (' +
    (unreachable / total * 100).toFixed(0) + '%)');
}

/* ================= 3. 卡住细节 ================= */
line('【卡住细节】canal_yard 静止最久的 Bot 在做什么');
{
  const map = MAPS.get('canal_yard');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map); m.addLocal('T', '玩家');
  for (let i = 0; i < 9; i++) m.addBot(i % 2 ? 'CT' : 'T', 'b' + i);
  m.startMatch(); m.phase = 'live'; m.phaseTimer = 9999;
  const bots = m.entities.filter(x => x.isBot);
  const last = bots.map(b => b.pos.slice());
  const still = bots.map(() => 0);
  let worst = -1, worstI = 0;
  const N = 60 * 45;
  for (let f = 0; f < N; f++) {
    m.update(1 / 60, INPUT);
    if (m.phase !== 'live') { bots.forEach((b, i) => last[i] = b.pos.slice()); continue; }
    bots.forEach((b, i) => {
      if (!b.alive) { still[i] = 0; last[i] = b.pos.slice(); return; }
      const d = Math.hypot(b.pos[0] - last[i][0], b.pos[2] - last[i][2]);
      still[i] = d < 0.008 ? still[i] + 1 : 0;
      if (still[i] > worst) { worst = still[i]; worstI = i; }
      last[i] = b.pos.slice();
    });
  }
  const b = bots[worstI], bot = b.bot;
  console.log('  最久静止: ' + (worst / 60).toFixed(1) + 's  Bot=' + b.name);
  console.log('  pos=' + b.pos.map(v => v.toFixed(2)) + ' state=' + bot.state +
    ' wish(f,r)=' + b.wish.f.toFixed(2) + ',' + b.wish.r.toFixed(2));
  console.log('  objective=' + (bot.objective ? bot.objective.map(v => v.toFixed(1)) : null) +
    ' pathLen=' + bot.path.length + ' pathIdx=' + bot.pathIndex);
  console.log('  globalStuck=' + (bot.globalStuck || 0).toFixed(2) +
    ' escapeTimer=' + (bot.escapeTimer || 0).toFixed(2) +
    ' target=' + (bot.target ? bot.target.name : null) + ' visible=' + bot.targetVisible);
  const near = [];
  COL.overlap([b.pos[0]-1, b.pos[1], b.pos[2]-1], [b.pos[0]+1, b.pos[1]+2, b.pos[2]+1], near);
  console.log('  身边碰撞盒数: ' + near.length + '（贴墙标志）');
}

line('汇总');
console.log('  诊断完成');
