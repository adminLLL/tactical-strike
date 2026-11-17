/* ============================================================
   matchaudit.js — 真实对局审计：Bot 有没有「透视」
   跑一场全 Bot 的团队竞技，逐次开火/受伤核对视线：
     1) 开火瞬间，射手能不能看见自己的目标（看不见 = 穿墙开火）
     2) 造成伤害瞬间，射手能不能看见受害者（看不见 = 透视打人）
   用法: node test/matchaudit.js [秒数] [模式]
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', 'js');
const SECS = parseInt(process.argv[2] || '120', 10);
const MODE = process.argv[3] || 'tdm';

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

const COL = ctx.COL;
const dt = 1 / 60;

const map = ctx.MAPS[0];
const m = new ctx.Match(map, { mode: MODE, killTarget: 100000 });
m.setMap(map);
// 4v4 全 Bot
for (let i = 0; i < 4; i++) m.addBot('T', 'T' + i);
for (let i = 0; i < 4; i++) m.addBot('CT', 'CT' + i);
m.startMatch();
m.phase = 'live';

const violations = { fireBlind: [], dmgBlind: [] };
let fireCount = 0, dmgCount = 0;

/* ---- 1) 开火审计 ---- */
const origFire = m.fire.bind(m);
m.fire = function (e) {
  const ok = origFire(e);
  if (!ok) return ok;
  fireCount++;
  const t = e.bot && e.bot.target;
  if (t && t.alive && t.team !== e.team) {
    if (!COL.visible(e.eyePos(), t.eyePos())) {
      if (violations.fireBlind.length < 12) {
        violations.fireBlind.push({
          t: +this.time.toFixed(2),
          who: e.name,
          at: t.name,
          dist: +ctx.M.v3dist(e.pos, t.pos).toFixed(2),
          botSaysVisible: !!e.bot.targetVisible
        });
      } else violations.fireBlind.push(null);
    }
  }
  return ok;
};

/* ---- 2) 伤害审计 ---- */
/* 纯几何视线：COL.visible() 里第一句就是 smokeBlocker，而烟雾**挡视线但不挡子弹**。
   Bot 会投烟雾之后，穿烟命中是正常交火，若仍用 COL.visible 会被误报成「穿墙伤害」。
   这里临时摘掉烟雾判定，只查墙体；隔墙命中依旧会被抓到。 */
function geomVisible(a, b) {
  const saved = COL.smokeBlocker;
  COL.smokeBlocker = null;
  const ok = COL.visible(a, b);
  COL.smokeBlocker = saved;
  return ok;
}
const origDmg = m.applyDamage.bind(m);
m.applyDamage = function (target, dmg, part, attacker, weapon, opts) {
  let blind = false;
  // 爆炸是球形范围伤害，爆心在别处、与投掷者视线无关，不属于「透视开火」。
  // 高爆手雷对范围内所有人（含墙后）一视同仁，这是明确的设计行为。
  if (!(opts && opts.blast) && attacker && attacker !== target && attacker.alive && target.alive) {
    // 检查「枪口 → 命中部位」的几何视线，而不是 eye→eye：
    // 散布子弹可能命中露在掩体外的小腿/躯干，而头部被墙挡住 —— 那是正常命中；
    // 若只看 eye→eye（头部）会被误报成「透视伤害」（实测 M4 远距散布命中即触发）。
    const hitY = part === 'head' ? target.pos[1] + 1.62
      : part === 'leg' ? target.pos[1] + 0.5
        : target.pos[1] + 1.1;   // chest / stomach
    const hp = [target.pos[0], hitY, target.pos[2]];
    if (attacker.team !== target.team && !geomVisible(attacker.eyePos(), hp)) {
      blind = true;
    }
  }
  const before = target.health;
  const r = origDmg(target, dmg, part, attacker, weapon, opts);
  if (blind && target.health < before) {
    dmgCount++;
    if (violations.dmgBlind.length < 12) {
      violations.dmgBlind.push({
        t: +this.time.toFixed(2),
        who: attacker.name,
        at: target.name,
        dmg: +(before - target.health).toFixed(1),
        dist: +ctx.M.v3dist(attacker.pos, target.pos).toFixed(2),
        weapon: weapon && (weapon.id || weapon.short || String(weapon)) || '?',
        blast: !!(opts && opts.blast)
      });
    } else violations.dmgBlind.push(null);
  } else if (target.health < before) dmgCount++;
  return r;
};

/* ---- 跑 ---- */
console.log('========================================');
console.log(' 真实对局透视审计  (' + MODE + ' · ' + map.name + ' · ' + SECS + 's)');
console.log('========================================');
const input = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};
const t0 = Date.now();
let frames = 0;
for (let i = 0; i < SECS * 60; i++) {
  m.update(dt, input);
  frames++;
  // 打满回合就重置，保持一直有交火
  if (m.phase === 'end' || m.phase === 'over') {
    m.phase = 'live';
    m.phaseTimer = 115;
    for (const e of m.entities) { if (!e.alive) { e.alive = true; e.health = 100; } }
  }
}
const realSec = ((Date.now() - t0) / 1000).toFixed(1);

const fireBlind = violations.fireBlind.filter(Boolean).length +
  Math.max(0, violations.fireBlind.length - 12);
const dmgBlind = violations.dmgBlind.filter(Boolean).length +
  Math.max(0, violations.dmgBlind.length - 12);

console.log('\n模拟 ' + SECS + 's（实际耗时 ' + realSec + 's，' + frames + ' 帧）');
console.log('  开火次数            : ' + fireCount);
console.log('  造成伤害次数        : ' + dmgCount);
console.log('  开火时看不见目标    : ' + fireBlind +
  (fireBlind ? '  (' + (fireBlind / Math.max(1, fireCount) * 100).toFixed(2) + '% 的开火)' : ''));
console.log('  伤害时看不见对方    : ' + dmgBlind +
  (dmgBlind ? '  (' + (dmgBlind / Math.max(1, dmgCount) * 100).toFixed(2) + '% 的伤害)' : ''));

if (fireBlind) {
  console.log('\n  穿墙开火样例:');
  violations.fireBlind.filter(Boolean).slice(0, 6).forEach(v =>
    console.log('    t=' + v.t + 's  ' + v.who + ' → ' + v.at + '  ' + v.dist + 'm' +
      '  (bot 自认为可见=' + v.botSaysVisible + ')'));
}
if (dmgBlind) {
  console.log('\n  透视伤害样例:');
  violations.dmgBlind.filter(Boolean).slice(0, 6).forEach(v =>
    console.log('    t=' + v.t + 's  ' + v.who + ' → ' + v.at + '  ' + v.dmg + ' 伤害  ' + v.dist +
      'm  [武器 ' + (v.weapon || '?') + (v.blast ? ' / blast' : '') + ']'));
}

// 「开火时看不见」是可靠判据（必须为 0）；「伤害时看不见」是近似判据 ——
// 命中盒比可视身体宽（横向半宽 0.42m），散布子弹命中露在掩体外的命中盒边缘是正常命中，
// 无法从中心点精确还原子弹路径，故允许 <5% 的误报，只拦「大面积穿透」这类真回归。
const dmgBlindRate = dmgCount > 0 ? dmgBlind / dmgCount : 0;
const pass = fireBlind === 0 && dmgBlindRate < 0.05;
console.log('\n' + (pass
  ? '全部通过 ✅ 没有发现穿透视线的开火/伤害'
  : '发现问题 ❌'));
process.exit(pass ? 0 : 1);
