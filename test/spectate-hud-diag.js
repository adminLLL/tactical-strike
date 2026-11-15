/* ============================================================
   spectate-hud-diag.js — 阵亡观战时左下角状态 / 右下角武器弹药
   是否跟着「镜头里那个人」走。

   做法：vm 里加载真实的 Entity / Match / HUD，用一套会记录
   textContent / classList / style 的假 DOM 跑 HUD.update()，
   对比「活着」「观战队友」「切到敌方」「复活」四种状态下
   两角显示的数值与归属标签。

   用法: node test/spectate-hud-diag.js
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let fail = 0;
const check = (n, ok, extra) => {
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + n + (extra !== undefined ? '  → ' + extra : ''));
  if (!ok) fail++;
};

/* ---------- 会记账的假 DOM ---------- */
function classList() {
  const s = new Set();
  return {
    add(n) { s.add(n); }, remove(n) { s.delete(n); },
    contains(n) { return s.has(n); },
    toggle(n, on) { if (on) s.add(n); else s.delete(n); }
  };
}
function makeEl(id) {
  return {
    id, textContent: '', innerHTML: '', style: {},
    classList: classList(), parentElement: { classList: classList() },
    querySelector: () => null,
    getContext: () => ({ scale() { } })
  };
}
const els = {};
const document = {
  getElementById(id) { if (!els[id]) els[id] = makeEl(id); return els[id]; },
  createElement: () => makeEl('tmp'),
  addEventListener() { }, body: {}
};

const ctx = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean, Infinity,
  performance: { now: () => 0 }, document
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.devicePixelRatio = 1;
vm.createContext(ctx);
const ROOT = path.resolve(__dirname, '..', 'js');
['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js', 'game/maps.js',
  'game/weapons.js', 'game/mods.js', 'game/entities.js', 'game/bots.js',
  'game/grenades.js', 'game/match.js', 'ui/hud.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });

const HUD = ctx.HUD;
HUD.init();
HUD.map = null;                // 本用例只测两角数值，雷达绘制直接跳过

/* ---------- 造一局：玩家 + 队友 + 敌人，各自状态刻意不同 ---------- */
const match = new ctx.Match(ctx.MAPS[0], { mode: 'tdm' });
match.setMap(ctx.MAPS[0]);                  // 会执行 COL.init()
const local = match.addLocal('T', '玩家');
const mate = match.addBot('T', '队友甲');
const enemy = match.addBot('CT', '敌人乙');
match.startMatch();
match.unlimitedMoney = false;

function setup(e, o) {
  e.health = o.hp; e.armor = o.ap; e.helmet = o.helm; e.money = o.money;
  e.hasBomb = !!o.bomb; e.hasDefuse = false;
  e.grenades = { he: o.he, smoke: 0, flash: o.flash };
  e.reloading = 0;
  e.weapons = {
    1: { id: o.gun, ammo: o.ammo, reserve: o.reserve },
    2: { id: 'knife', ammo: 0, reserve: 0 },
    3: { id: 'knife', ammo: 0, reserve: 0 }
  };
  e.slot = 1;
  return e;
}
setup(local, { hp: 12, ap: 0, helm: false, money: 800, bomb: false, he: 2, flash: 0, gun: 'ak47', ammo: 1, reserve: 90 });
setup(mate, { hp: 87, ap: 65, helm: true, money: 3250, bomb: true, he: 0, flash: 1, gun: 'm4', ammo: 7, reserve: 43 });
setup(enemy, { hp: 44, ap: 20, helm: false, money: 1400, bomb: false, he: 1, flash: 0, gun: 'awp', ammo: 3, reserve: 12 });

const txt = (id) => String(els[id] ? els[id].textContent : '');
const hidden = (id) => !!(els[id] && els[id].classList.contains('hidden'));
const snap = () => ({
  hp: txt('hp-val'), ap: txt('ap-val'), money: txt('money-val'), equip: txt('equip-val'),
  gun: txt('weapon-name'), clip: txt('ammo-clip'), reserve: txt('ammo-reserve'),
  grenades: els['grenade-row'].innerHTML,
  helm: els['helm-ico'].style.visibility,
  statTag: txt('stat-owner'), ammoTag: txt('ammo-owner'),
  statTagHidden: hidden('stat-owner'), ammoTagHidden: hidden('ammo-owner'),
  leftSpectating: els['bottom-left'].classList.contains('spectating'),
  rightSpectating: els['bottom-right'].classList.contains('spectating'),
  owner: HUD.statsOwner
});

console.log('========================================');
console.log(' 观战 HUD：两角数值跟随视角拥有者');
console.log('========================================\n');

/* ---------- 1) 活着：显示自己 ---------- */
local.alive = true;
HUD.update(0.016, match, local, 60, local);
let s = snap();
console.log('  [活着] ' + JSON.stringify({ hp: s.hp, gun: s.gun, clip: s.clip, reserve: s.reserve }));
check('活着时左下角是自己的血量 / 金钱',
  s.hp === '12' && s.ap === '0' && s.money === '800' && s.owner === local,
  s.hp + ' HP / $' + s.money);
check('活着时右下角是自己的武器与弹药',
  s.gun === 'AK-47' && s.clip === '1' && s.reserve === '90',
  s.gun + ' ' + s.clip + '/' + s.reserve);
check('活着时不显示观战标签', s.statTagHidden && s.ammoTagHidden && !s.leftSpectating && !s.rightSpectating);
check('活着时装备 / 投掷物是自己的',
  s.equip.indexOf('HE×2') >= 0 && s.grenades.indexOf('HE 2') >= 0, s.equip);

/* ---------- 2) 阵亡观战队友：两角全换成队友 ---------- */
local.alive = false; local.deadTime = 3;
HUD.update(0.016, match, local, 60, mate);
s = snap();
console.log('  [观战队友] ' + JSON.stringify({ hp: s.hp, gun: s.gun, clip: s.clip, reserve: s.reserve }));
check('观战时 statsOwner 指向被观战者', s.owner === mate, s.owner && s.owner.name);
check('左下角换成队友血量 / 护甲 / 金钱',
  s.hp === '87' && s.ap === '65' && s.money === '3250',
  s.hp + ' HP / ' + s.ap + ' AP / $' + s.money);
check('右下角换成队友武器与弹匣 / 备弹',
  s.gun === 'M4A4' && s.clip === '7' && s.reserve === '43',
  s.gun + ' ' + s.clip + '/' + s.reserve);
check('装备与投掷物也跟着切（C4 / 闪光 / 不再显示自己的 HE）',
  s.equip.indexOf('C4') >= 0 && s.equip.indexOf('闪×1') >= 0 && s.grenades.indexOf('HE') < 0, s.equip);
check('队友有头盔 → 头盔图标可见', s.helm === 'visible', s.helm);
check('两角都标注「观战 · 队友甲」且可见',
  !s.statTagHidden && !s.ammoTagHidden &&
  s.statTag === '观战 · 队友甲' && s.ammoTag === '观战 · 队友甲', s.statTag);
check('两角容器打上 spectating 标记', s.leftSpectating && s.rightSpectating);

/* ---------- 3) 切到敌方观战：数值要跟着换人 ---------- */
HUD.update(0.016, match, local, 60, enemy);
s = snap();
console.log('  [观战敌方] ' + JSON.stringify({ hp: s.hp, gun: s.gun, clip: s.clip, reserve: s.reserve }));
check('切换观战后左下角改成敌方状态',
  s.hp === '44' && s.ap === '20' && s.money === '1400' && s.owner === enemy, s.hp + ' HP / $' + s.money);
check('切换观战后右下角改成敌方武器与弹药',
  s.gun === 'AWP 狙击枪' && s.clip === '3' && s.reserve === '12', s.gun + ' ' + s.clip + '/' + s.reserve);
check('标签跟着换成敌方名字', s.statTag === '观战 · 敌人乙' && s.ammoTag === '观战 · 敌人乙', s.statTag);
check('敌方没头盔 → 头盔图标隐藏', s.helm === 'hidden', s.helm);

/* ---------- 4) 观战对象换弹中：右下角显示换弹状态 ---------- */
enemy.reloading = 1.2;
HUD.update(0.016, match, local, 60, enemy);
check('观战对象换弹时右下角显示「换弹中…」', txt('weapon-name') === '换弹中…', txt('weapon-name'));
check('换弹提示期间弹药数仍是观战对象的', txt('ammo-clip') === '3' && txt('ammo-reserve') === '12');
enemy.reloading = 0;

/* ---------- 5) 复活：立刻回到自己，标签撤掉 ---------- */
local.alive = true;
HUD.update(0.016, match, local, 60, local);
s = snap();
check('复活后数值回到自己', s.hp === '12' && s.gun === 'AK-47' && s.clip === '1' && s.owner === local);
check('复活后观战标签与 spectating 标记都撤掉',
  s.statTagHidden && s.ammoTagHidden && !s.leftSpectating && !s.rightSpectating);

/* ---------- 6) 无观战对象（自由视角）时不能错误显示别人的数据 ---------- */
local.alive = false;
HUD.update(0.016, match, local, 60, local);
s = snap();
check('自由视角（viewer === local）回落到本地数据', s.owner === local && s.hp === '12' && s.statTagHidden);

/* ---------- 7) 低弹药红字：元素注册后确实生效 ---------- */
check('低弹药时 #ammo 带 low 类（旧代码漏注册该元素）', els.ammo.classList.contains('low'));
setup(mate, { hp: 100, ap: 100, helm: false, money: 0, bomb: false, he: 0, flash: 0, gun: 'ak47', ammo: 30, reserve: 90 });
HUD.update(0.016, match, local, 60, mate);
check('弹药充足时 low 类被清掉', !els.ammo.classList.contains('low'));

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌'));
process.exit(fail === 0 ? 0 : 1);
