/* ============================================================
   radar-diag.js — 雷达「地图」和「红点」是否同向旋转
   做法：用一个记录变换矩阵的假 canvas ctx 跑一次真实的 HUD.updateRadar，
   拿到同一世界坐标在两条绘制路径上的屏幕位置：
     1) 墙体：走 ctx.translate/rotate/scale 的变换栈
     2) 红点：走 atan2(dx,-dz)-yaw + (sin,-cos) 的公式
   两者必须重合，否则玩家会看到「红点转了、地图没转」。
   用法: node test/radar-diag.js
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

/* ---------- 记录矩阵的假 canvas 2D 上下文 ---------- */
function makeCtx() {
  // 2x3 仿射矩阵: x' = a·x + c·y + e ; y' = b·x + d·y + f
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const rects = [];      // {x, z, screen:[sx,sy]}
  const ctx = {
    canvas: { width: 240, height: 240 },
    save() { stack.push(m.slice()); },
    restore() { m = stack.pop() || [1, 0, 0, 1, 0, 0]; },
    clearRect() { },
    beginPath() { }, closePath() { }, fill() { }, stroke() { }, clip() { },
    arc() { }, moveTo() { }, lineTo() { }, fillText() { }, set font(v) { }, get font() { return ''; },
    set fillStyle(v) { }, get fillStyle() { return ''; },
    set textAlign(v) { }, set textBaseline(v) { },
    translate(tx, ty) {
      m = [m[0], m[1], m[2], m[3],
        m[0] * tx + m[2] * ty + m[4],
        m[1] * tx + m[3] * ty + m[5]];
    },
    scale(sx, sy) { m = [m[0] * sx, m[1] * sx, m[2] * sy, m[3] * sy, m[4], m[5]]; },
    rotate(th) {
      const c = Math.cos(th), s = Math.sin(th);
      m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s,
      -m[0] * s + m[2] * c, -m[1] * s + m[3] * c, m[4], m[5]];
    },
    fillRect(x, y, w, h) {
      // 背景底色是 fillRect(0,0,240,240)，不是墙 —— 跳过
      if (w >= 235 && h >= 235) return;
      // 墙体是在变换后的坐标系里按 (世界x, 世界z) 画的
      const sx = m[0] * x + m[2] * y + m[4];
      const sy = m[1] * x + m[3] * y + m[5];
      rects.push({ x, z: y, screen: [sx, sy] });
    },
    // 给测试用
    __rects: rects,
    __matrix: () => m.slice()
  };
  return ctx;
}

/* ---------- 装载被测代码 ---------- */
const ROOT = path.resolve(__dirname, '..', 'js');
const ctx = {
  console, Math, Date, JSON, Set, Map, Object, Array, String, Number, Boolean,
  performance: { now: () => 0 }
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = {
  getElementById: () => null,
  createElement: () => ({ style: {}, classList: { add() { }, remove() { }, toggle() { } }, appendChild() { } }),
  addEventListener() { }, body: {}
};
ctx.devicePixelRatio = 1;
vm.createContext(ctx);
['util/math.js', 'util/rng.js', 'engine/nav.js', 'game/collision.js', 'game/maps.js',
  'game/weapons.js', 'game/mods.js', 'game/entities.js', 'game/bots.js',
  'game/grenades.js', 'game/match.js', 'ui/hud.js'].forEach(f => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  });

const HUD = ctx.HUD;
const match = new ctx.Match(ctx.MAPS[0], { mode: 'tdm' });
match.setMap(ctx.MAPS[0]);
const local = match.addLocal('T', '玩家');
match.addBot('CT', '敌人');
match.startMatch();

// 直接驱动 HUD 的雷达绘制
HUD.map = ctx.MAPS[0];
HUD.range = 40;
const mock = makeCtx();
HUD.ctx = mock;

console.log('========================================');
console.log(' 雷达旋转一致性');
console.log('========================================\n');

// 覆盖多个朝向：0 / 90 / 180 / 270 / 随机
const yaws = [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.73, 2.31];
const p = [{ x: 3, z: -24 }, { x: -12, z: 8 }, { x: 20, z: -6 }];

for (const yaw of yaws) {
  local.pos[0] = p[0].x; local.pos[1] = 0; local.pos[2] = p[0].z;
  local.yaw = yaw;
  mock.__rects.length = 0;
  // 清空变换栈（每次调用都以 save 开始、restore 结束）
  HUD.updateRadar(match, local);

  // 取一个墙体顶点，比较"地图路径"与"红点公式"的屏幕坐标
  let worst = 0, sample = null;
  for (const r of mock.__rects.slice(0, 40)) {
    const dx = r.x - local.pos[0], dz = r.z - local.pos[2];
    const dist = Math.hypot(dx, dz);
    if (dist < 1) continue;                 // 脚下的墙点没意义
    const scale = 120 / HUD.range;
    const ang = Math.atan2(dx, -dz) - yaw;  // 与 updateRadar 里红点完全一致的公式
    const sx = 120 + Math.sin(ang) * dist * scale;
    const sy = 120 - Math.cos(ang) * dist * scale;
    const e = Math.hypot(sx - r.screen[0], sy - r.screen[1]);
    if (e > worst) { worst = e; sample = { world: [r.x, r.z], map: r.screen.map(v => +v.toFixed(1)), dot: [+sx.toFixed(1), +sy.toFixed(1)] }; }
  }
  const ok = worst < 0.6;
  console.log('  yaw=' + (yaw * 180 / Math.PI).toFixed(0).padStart(4) + '°  最大偏差 ' + worst.toFixed(3) + 'px' +
    (ok ? '' : '   ← 地图与红点不同向  例:' + JSON.stringify(sample)));
  if (!ok) fail++;
}

// 朝向改变时，同一面墙在屏幕上必须移动（防止"地图根本没转"）
local.pos[0] = 0; local.pos[2] = 0;
local.yaw = 0;
mock.__rects.length = 0;
HUD.updateRadar(match, local);
const a = mock.__rects.length ? mock.__rects[mock.__rects.length - 1].screen.slice() : null;
mock.__rects.length = 0;
local.yaw = Math.PI / 2;
HUD.updateRadar(match, local);
const b = mock.__rects.length ? mock.__rects[mock.__rects.length - 1].screen.slice() : null;

console.log('');
check('转视角时地图跟着转（墙体屏幕位置变化）',
  !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) > 5,
  a && b ? '位移 ' + Math.hypot(a[0] - b[0], a[1] - b[1]).toFixed(1) + 'px' : 'no-wall');

// 观战：雷达中心要跟着观战对象走
const mate = match.teams.T[0] === local ? match.addBot('T', '队友') : match.teams.T[0];
mate.pos[0] = 18; mate.pos[2] = -18; mate.yaw = 1.1;
mock.__rects.length = 0;
HUD.updateRadar(match, local, mate);
const withMate = mock.__rects.length ? mock.__rects.slice() : [];
mock.__rects.length = 0;
local.pos[0] = 18; local.pos[1] = 0; local.pos[2] = -18; local.yaw = 1.1;
HUD.updateRadar(match, local);
const withSelf = mock.__rects.slice();
let diff = 0;
for (let i = 0; i < Math.min(withMate.length, withSelf.length); i++) {
  diff += Math.hypot(withMate[i].screen[0] - withSelf[i].screen[0],
    withMate[i].screen[1] - withSelf[i].screen[1]);
}
check('观战时雷达以被观战队友为中心（与直接站在那儿一致）', diff < 1,
  diff.toFixed(3) + 'px');

console.log('\n' + (fail === 0 ? '全部通过 ✅' : fail + ' 项失败 ❌'));
process.exit(fail === 0 ? 0 : 1);
