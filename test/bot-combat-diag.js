/* ============================================================
   bot-combat-diag.js — Bot 战斗行为体检
   针对用户反馈：
     1) 隔墙打人（打不到却一直朝墙开枪）
     2) 原地左右抽搐射击
     3) 手里还是匕首
     4) 不会换弹
   用法: node test/bot-combat-diag.js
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
const { MAPS, Match, COL, WEAPONS } = window;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};
const line = (t) => console.log('\n' + '='.repeat(64) + '\n' + t + '\n' + '='.repeat(64));

/* ==================== 1. 长时间 TDM：武器 / 弹药 / 换弹 ==================== */
line('【1】TDM 30 秒：Bot 手里到底是什么武器');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 200, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', '玩家');
  for (let i = 0; i < 4; i++) m.addBot(i % 2 ? 'CT' : 'T', 'bot' + i);
  m.startMatch();

  let reloadStarts = 0;
  const seenReload = new Map();
  m.on('sfx', (s) => { if (s && s.name === 'reload') reloadStarts++; });

  const knifeFrames = {};
  const noAmmoFrames = {};
  let wallShots = 0, totalShots = 0, blockViolations = 0;

  // 包一层 fire 统计"看不见目标还开枪"
  const origFire = m.fire.bind(m);
  m.fire = function (e) {
    totalShots++;
    const bot = e.bot;
    if (bot && bot.target && !bot.targetVisible) wallShots++;
    // 记录射击瞬间是否被墙挡住视线
    if (bot && bot.target) {
      const eye = e.eyePos(), te = bot.target.eyePos();
      if (!COL.visible(eye, te)) blockViolations++;
    }
    return origFire(e);
  };

  const N = 60 * 30;
  for (let f = 0; f < N; f++) {
    m.update(1 / 60, INPUT);
    for (const b of m.entities) {
      if (!b.isBot || !b.alive) continue;
      const w = b.weapon();
      if (w && w.cls === 'melee') knifeFrames[b.name] = (knifeFrames[b.name] || 0) + 1;
      const st = b.weaponState();
      if (st && st.ammo <= 0 && st.reserve <= 0 && w && w.cls !== 'melee') {
        noAmmoFrames[b.name] = (noAmmoFrames[b.name] || 0) + 1;
      }
      if (b.reloading > 0 && !seenReload.has(b.name)) seenReload.set(b.name, true);
    }
  }

  const bots = m.entities.filter(x => x.isBot);
  console.log('  Bot 数: ' + bots.length);
  for (const b of bots) {
    const w = b.weapon(), st = b.weaponState();
    const kf = knifeFrames[b.name] || 0;
    console.log('   ' + b.name.padEnd(6) +
      ' 当前武器=' + (w ? w.id : '-') + '(' + (w ? w.cls : '-') + ')' +
      ' 弹药=' + (st ? st.ammo + '/' + st.reserve : '-') +
      ' 拿刀帧=' + (kf / 60).toFixed(1) + 's' +
      ' 空匣空备帧=' + ((noAmmoFrames[b.name] || 0) / 60).toFixed(1) + 's' +
      ' 换弹过=' + (seenReload.get(b.name) ? '是' : '否'));
  }
  console.log('  期间换弹次数: ' + reloadStarts);
  console.log('  开火总数: ' + totalShots);
  console.log('  「看不见目标还开火」次数: ' + wallShots + '  ' + (wallShots === 0 ? '✅' : '❌ 隔墙开枪'));
  console.log('  「开火瞬间视线被墙挡」次数: ' + blockViolations + '  ' + (blockViolations === 0 ? '✅' : '❌ 打穿墙'));
}

/* ==================== 2. 静止对枪：是否原地抽搐 ==================== */
line('【2】交火时的移动成分（是不是纯原地左右平移）');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 200, respawnDelay: 5 });
  m.setMap(map);
  m.addLocal('T', 'player');
  m.addBot('CT', 'bot');
  m.startMatch();
  m.phase = 'live'; m.phaseTimer = 9999;

  const e = m.local, be = m.entities.find(x => x.isBot), bot = be.bot;
  // 双方隔空对峙（无遮挡），Bot 有枪有弹
  e.alive = true; e.health = 100;
  e.pos[0] = 0; e.pos[2] = 0; e.pos[1] = 0;
  be.pos[0] = 0; be.pos[2] = -14; be.pos[1] = 0;
  be.weapons[1] = { id: 'ak47', ammo: 30, reserve: 90, mods: null };
  be.slot = 1; be.deployTimer = 0; be.fireTimer = 0;
  bot.target = e; bot.targetVisible = true; bot.state = 'hold';
  bot.objective = [be.pos[0], be.pos[1], be.pos[2]];

  const bctx = { entities: m.entities, match: m, local: e, effects: m.effects };
  let fSum = 0, rSum = 0, fZero = 0;
  const shotsBefore = m.stats.shotsFired;
  for (let i = 0; i < 240; i++) {
    be.wish.f = 0; be.wish.r = 0;
    if (be.deadTime) break;
    bot.update(1 / 60, bctx);
    fSum += Math.abs(be.wish.f);
    rSum += Math.abs(be.wish.r);
    if (Math.abs(be.wish.f) < 0.01) fZero++;
    e.health = 100;   // 不让他被打死，纯看行为
  }
  const shots = m.stats.shotsFired - shotsBefore;
  console.log('  前进分量=' + (fSum / 240).toFixed(3) +
    '  横移分量=' + (rSum / 240).toFixed(3) +
    '  不前进帧=' + Math.round(fZero / 240 * 100) + '%');
  console.log('  4 秒内开火: ' + shots + ' 发');
  console.log('  拿的武器: ' + be.weapon().id + ' 槽位=' + be.slot);
}

/* ==================== 3. 弹匣打空后是否会自动换弹 ==================== */
line('【3】弹匣打空 → 自动换弹');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'tdm', killTarget: 200 });
  m.setMap(map);
  m.addLocal('T', 'p');
  m.addBot('CT', 'bot');
  m.startMatch();
  const be = m.entities.find(x => x.isBot);
  be.weapons[1] = { id: 'ak47', ammo: 0, reserve: 90, mods: null };
  be.slot = 1; be.deployTimer = 0; be.fireTimer = 0; be.reloading = 0;

  const bctx = { entities: m.entities, match: m, local: m.local, effects: m.effects };
  be.update(1 / 60, bctx);
  const started = be.reloading > 0;
  let frames = 0;
  while (frames < 400 && be.reloading > 0) { be.update(1 / 60, bctx); frames++; }
  const st = be.weaponState();
  console.log('  空匣(reserve=90) → 触发换弹: ' + (started ? '✅' : '❌') +
    '  完成用 ' + frames + ' 帧');
  console.log('  换弹后弹药 = ' + st.ammo + '/' + st.reserve + '  ' + (st.ammo === 30 ? '✅' : '❌'));

  // 弹匣 + 备弹全空 → 团队竞技应自动补买新枪（而不是永远拿刀）
  const m2 = new Match(map, { mode: 'tdm', killTarget: 200 });
  m2.setMap(map);
  m2.addLocal('T', 'p2');
  m2.addBot('CT', 'bot2');
  m2.startMatch();
  const b2 = m2.entities.find(x => x.isBot);
  b2.weapons[1] = { id: 'ak47', ammo: 0, reserve: 0, mods: null };
  b2.slot = 1;
  b2.selectBestWeapon();                    // 会退到匕首
  const before = b2.weapon().id;
  for (let i = 0; i < 4; i++) m2.update(1 / 60, INPUT);
  const after = b2.weapon().id;
  console.log('  弹药彻底打光: 补买前=' + before + ' → 补买后=' + after +
    '  ' + (after !== 'knife' ? '✅ 自动补枪' : '❌ 仍是匕首'));
}

console.log('\n体检完成');
