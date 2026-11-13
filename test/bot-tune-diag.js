/* 诊断：Bot 透视/对墙开枪、难度是否全图生效、C4 分配、武器选择
 * 用法：node test/bot-tune-diag.js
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
  localStorage: { getItem: () => null, setItem: () => { } }, requestAnimationFrame: () => 0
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
const { MAPS, Match, COL, NAV, M, WEAPONS } = window;
function line(t) { console.log('\n' + '='.repeat(68) + '\n' + t + '\n' + '='.repeat(68)); }
const INPUT = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, use: false, firePressed: false, yaw: 0, pitch: 0 };

/* 1. 透视 / 对墙开枪 */
line('【透视】敌人在墙后时 Bot 是否开火');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map); m.addLocal('T', '玩家');
  for (let i = 0; i < 2; i++) m.addBot('CT', 'b' + i);
  m.startMatch(); m.phase = 'live'; m.phaseTimer = 9999;
  const botEnt = m.entities.find(x => x.isBot);
  const bot = botEnt.bot;
  // 找一堵高墙，把 Bot 放一侧、敌人放另一侧
  const wall = map.boxes.find(b => b.s && b.s[1] >= 2 && b.s[0] > 3 && b.s[2] < 1.5) ||
    map.boxes.find(b => b.s && b.s[1] >= 2 && b.s[2] > 3 && b.s[0] < 1.5);
  if (wall) {
    console.log('  使用墙体: p=' + wall.p.map(v => v.toFixed(1)) + ' s=' + wall.s.map(v => v.toFixed(1)));
    const alongX = wall.s[0] > wall.s[2];
    const off = 1.2;
    if (alongX) {
      botEnt.pos[0] = wall.p[0]; botEnt.pos[2] = wall.p[2] - off;
      m.local.pos[0] = wall.p[0]; m.local.pos[2] = wall.p[2] + off;
    } else {
      botEnt.pos[0] = wall.p[0] - off; botEnt.pos[2] = wall.p[2];
      m.local.pos[0] = wall.p[0] + off; m.local.pos[2] = wall.p[2];
    }
    botEnt.pos[1] = 0; m.local.pos[1] = 0;
    const visible = COL.visible(botEnt.eyePos(), m.local.eyePos());
    console.log('  视线是否通畅: ' + visible + '（应为 false）');
    let shots = 0, firedFrames = 0;
    const oldFire = m.fire.bind(m);
    m.fire = function (e) { if (e === botEnt) shots++; return oldFire(e); };
    const bctx = { entities: m.entities, match: m, local: m.local, effects: m.effects };
    for (let i = 0; i < 180; i++) {
      botEnt.wish.fire = false; botEnt.firePressed = false;
      bot.update(1 / 60, bctx);
      if (botEnt.wish.fire) firedFrames++;
    }
    console.log('  3 秒内 wish.fire=true 的帧数: ' + firedFrames + ' / 180');
    console.log('  targetVisible 终值: ' + bot.targetVisible);
    console.log('  → ' + (firedFrames > 0 ? '❌ 隔墙开火（透视）' : '✅ 隔墙不开火'));
  } else console.log('  没找到合适的墙，跳过');

  // COL.visible 自检
  console.log('\n  COL.visible 自检（同一堵墙两侧）:');
  if (wall) {
    const alongX = wall.s[0] > wall.s[2];
    const a = [wall.p[0] + (alongX ? 0 : -1.2), 1.6, wall.p[2] + (alongX ? -1.2 : 0)];
    const b = [wall.p[0] + (alongX ? 0 : 1.2), 1.6, wall.p[2] + (alongX ? 1.2 : 0)];
    console.log('    a=' + a.map(v => v.toFixed(1)) + ' b=' + b.map(v => v.toFixed(1)) +
      ' → visible=' + COL.visible(a, b));
  }
}

/* 2. 难度全图生效 */
line('【难度】四张地图的 Bot 是否都拿到设置的难度');
{
  for (const mapId of ['dust_rush', 'canal_yard', 'oasis_keep', 'ice_world']) {
    const out = [];
    for (const d of ['easy', 'normal', 'hard']) {
      const m = new Match(MAPS.get(mapId), { mode: 'bomb', maxRounds: 16, difficulty: d });
      m.setMap(MAPS.get(mapId));
      m.addLocal('T', 'p'); m.addBot('CT', 'b');
      m.startMatch();
      const b = m.entities.find(x => x.isBot);
      out.push(d + '→react=' + b.bot.cfg.react + '/err=' + b.bot.cfg.err);
    }
    console.log('  ' + mapId.padEnd(12) + ' ' + out.join('  '));
  }
  console.log('  说明：三档数值应各不相同，且四张图完全一致');
}

/* 3. C4 分配是否轮换 */
line('【C4】每回合是否分给不同的 T 队友（含本地玩家）');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map); m.addLocal('T', '玩家');
  for (let i = 0; i < 4; i++) m.addBot('T', 'b' + i);
  for (let i = 0; i < 3; i++) m.addBot('CT', 'c' + i);
  m.startMatch();
  const localInTAtStart = m.teams.T.includes(m.local);   // 开局确定性别
  const seq = [];
  for (let r = 0; r < 12; r++) {
    const c = m.bomb.carrier;
    seq.push(c ? (c.isLocal ? '我' : c.name) : '无');
    m.endRound('CT', '时间耗尽');
    m.phase = 'end'; m.phaseTimer = 0;
    m.nextRound();
  }
  console.log('  12 回合携带者: ' + seq.join(' → '));
  let sameConsecutive = 0;
  for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) sameConsecutive++;
  console.log('  连续两回合同一人: ' + sameConsecutive + ' 次（应为 0）');
  // 半局换阵营后本地玩家可能变成 CT，所以「拿到过」有随机性；
  // 用确定性判据：本地玩家必须在 T 队的候选池里，且排除规则不会误伤
  console.log('  开局本地玩家在 T 队候选池中: ' + localInTAtStart +
    ' | 12 回合中出现过我: ' + seq.includes('我'));
  console.log('  （换阵营后由原 CT 队友携带 C4 属正常规则）');
}

/* 4. Bot 武器选择 */
line('【武器】Bot 开局手上拿的是什么');
{
  const map = MAPS.get('dust_rush');
  const m = new Match(map, { mode: 'bomb', maxRounds: 16 });
  m.setMap(map); m.addLocal('T', '玩家');
  for (let i = 0; i < 4; i++) m.addBot('CT', 'b' + i);
  m.startMatch();
  const bots = m.entities.filter(x => x.isBot);
  bots.forEach(b => {
    const w = b.weapon();
    console.log('  ' + b.name.padEnd(6) + ' slot=' + b.slot + ' 武器=' + (w ? w.id : 'null') +
      ' | weapons=' + Object.keys(b.weapons).join(','));
  });
  const knifeCount = bots.filter(b => { const w = b.weapon(); return w && w.cls === 'melee'; }).length;
  console.log('  → 开局拿匕首的 Bot: ' + knifeCount + '/' + bots.length + (knifeCount ? ' ❌' : ' ✅'));

  // 给足钱再买一次
  bots.forEach(b => { b.money = 16000; m.botBuy(b); });
  const after = bots.map(b => { const w = b.weapon(); return w ? w.id : 'null'; });
  console.log('  发 $16000 购买后手上武器: ' + after.join(', '));
}

line('汇总');
console.log('  诊断完成');
