/* ============================================================
   bot-wall-diag.js — 荒漠据点「Bot 蹭墙 / 敌人对墙开枪」体检
   用户反馈：在 dust_rush 上 Bot 老是蹭墙，然后敌人在对着墙开枪，
            怀疑碰撞体积穿过墙、被敌方错误感知。

   本脚本用真实模拟数据回答四个问题：
     Q1  Bot 的 AABB 真的会嵌进墙里吗？（每帧 overlap 检测 + 穿透深度）
     Q2  敌人「看得见」时，eye→eye 这条射线中间是否真的穿过了实体墙？
         （沿线每 0.25m 采样 pointSolid，独立于 raycast 的实现）
     Q3  Bot 开出的子弹，有多少在到达目标之前就打在墙上了？
     Q4  贴墙停滞（蹭墙）到底有多频繁、发生在哪一片区域？
   用法: node test/bot-wall-diag.js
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
// 固定随机种子：否则每次运行的 Bot 行为差异极大，无法做前后对比
const SEED = parseInt(process.env.DIAG_SEED || '20261116', 10);
vm.runInContext(`Math.random = (function(){ let a=${SEED}|0; return function(){ a|=0; a=(a+0x6D2B79F5)|0; let t=Math.imul(a^(a>>>15),1|a); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; }; })();`, ctx);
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
const { MAPS, Match, COL, M } = window;

const INPUT = {
  f: 0, r: 0, jump: false, crouch: false, walk: false,
  fire: false, firePressed: false, use: false, yaw: 0, pitch: 0
};
const line = (t) => console.log('\n' + '='.repeat(68) + '\n' + t + '\n' + '='.repeat(68));
const PHYS_R = 0.42, PHYS_H = 1.80;

/* ---------- 工具 ---------- */
// AABB 与 solid box 的相交深度（返回 0 表示不相交；否则为穿入深度，米）
function penDepth(min, max, b, out) {
  if (b.max[0] <= min[0] || b.min[0] >= max[0]) return 0;
  if (b.max[1] <= min[1] || b.min[1] >= max[1]) return 0;
  if (b.max[2] <= min[2] || b.min[2] >= max[2]) return 0;
  const dx = Math.min(max[0] - b.min[0], b.max[0] - min[0]);
  const dy = Math.min(max[1] - b.min[1], b.max[1] - min[1]);
  const dz = Math.min(max[2] - b.min[2], b.max[2] - min[2]);
  if (out) { out.dx = dx; out.dy = dy; out.dz = dz; }
  return Math.min(dx, dy, dz);
}
// 沿线采样：射线中间有没有实体
function pathBlocked(a, bgt, step) {
  step = step || 0.25;
  const d = [bgt[0] - a[0], bgt[1] - a[1], bgt[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 0.2) return false;
  const n = Math.floor(len / step);
  for (let i = 1; i < n; i++) {
    const t = (i * step) / len;
    if (COL.pointSolid([a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t])) return true;
  }
  return false;
}

/* ============================================================
   主实验：dust_rush 4v4 全 Bot，跑 120 秒
   ============================================================ */
line('【0】环境');
const map = MAPS.get('dust_rush');
{
  COL.init(map);
  const solids = COL.boxes.length;
  let thin = 0;
  for (const b of COL.boxes) {
    if ((b.max[0] - b.min[0]) < 0.3 || (b.max[2] - b.min[2]) < 0.3) thin++;
  }
  console.log('  地图: ' + map.name + '  碰撞盒 ' + solids + ' 个（其中厚度<0.3m 的 ' + thin + ' 个）');
  console.log('  实体碰撞: 半径 ' + PHYS_R + 'm  身高 ' + PHYS_H + 'm');
}

const m = new Match(map, { mode: 'tdm', killTarget: 9999, respawnDelay: 3 });
m.setMap(map);
for (let i = 0; i < 8; i++) m.addBot(i < 4 ? 'T' : 'CT', (i < 4 ? 'T' : 'CT') + (i % 4 + 1));
m.startMatch();

const bots = m.entities.filter(x => x.isBot);
console.log('  Bot: ' + bots.map(b => b.name).join(' '));

/* ---------- 包装 fire：统计打在墙上的子弹 ---------- */
let totalShots = 0, shotsAtWall = 0, shotsNoVisible = 0;
const wallShotSamples = [];
const aimErrs = [];        // 开火瞬间 yaw 与「目标方向」的水平夹角（度）
const pitchErrs = [];
const origFire = m.fire.bind(m);
m.fire = function (e) {
  if (e.isBot) {
    const w = e.weapon();
    if (w && w.cls !== 'melee') {
      totalShots++;
      const bot = e.bot;
      const tgt = bot && bot.target;
      if (tgt && tgt.alive) {
        const eye = e.eyePos();
        const te = [tgt.pos[0], tgt.pos[1] + 1.0, tgt.pos[2]];
        const distEnt = Math.hypot(te[0] - eye[0], te[1] - eye[1], te[2] - eye[2]);
        const dir = m.aimDir(e);
        // 瞄准偏差：e.yaw 与「指向目标」的水平角
        const wantYaw = Math.atan2(te[0] - eye[0], -(te[2] - eye[2]));
        aimErrs.push(Math.abs(M.wrapAngle(wantYaw - e.yaw)) / Math.PI * 180);
        const wantPitch = Math.atan2(te[1] - eye[1], Math.hypot(te[0] - eye[0], te[2] - eye[2]));
        pitchErrs.push(Math.abs(wantPitch - e.pitch) / Math.PI * 180);
        const tr = m.traceShot(eye, dir, 300, e);
        if (tr.type !== 'entity' || tr.dist < distEnt - 0.6) {
          shotsAtWall++;
          if (wallShotSamples.length < 12) {
            wallShotSamples.push({
              who: e.name, tgt: tgt.name, t: m.time.toFixed(1),
              hit: tr.type, dist: tr.dist.toFixed(1), toTgt: distEnt.toFixed(1),
              eyeVisible: COL.visible(eye, tgt.eyePos()) ? 1 : 0,
              bodyVisible: COL.visible(eye, te) ? 1 : 0,
              yawErr: (Math.abs(M.wrapAngle(wantYaw - e.yaw)) / Math.PI * 180).toFixed(1)
            });
          }
        }
        if (!COL.visible(eye, tgt.eyePos())) shotsNoVisible++;
      }
    }
  }
  return origFire(e);
};

/* ---------- visible() 同刻复检：返回 true 时立刻用密采样验证 ---------- */
let visCalls = 0, visTrue = 0, visBad = 0;
const realVisible = COL.visible.bind(COL);
COL.visible = function (a, b, tag) {
  const r = realVisible(a, b, tag);
  visCalls++;
  if (r) {
    visTrue++;
    if (pathBlocked(a, b, 0.22)) {
      visBad++;
      if (sawSamples.length < 10) {
        sawSamples.push({
          t: m.time.toFixed(1),
          a: a.map(v => v.toFixed(1)).join(','),
          b: b.map(v => v.toFixed(1)).join(',')
        });
      }
    }
  }
  return r;
};

/* ---------- 逐帧采样 ---------- */
let frames = 0;
const N = 60 * 120;
let embeddedFrames = 0;           // 有 Bot 的 AABB 嵌进墙
let embeddedMax = 0;              // 最大穿透深度
const embedHot = new Map();       // 嵌墙热点（按 4m 网格）
let eyeInSolidFrames = 0;
const sawSamples = [];

let stickFrames = 0;              // 想走但走不动
const stickHot = new Map();
let nearWallFrames = 0;           // 离墙 < 0.55m
let wallWishFrames = 0;           // 贴墙且想动
let headOnFrames = 0;             // 正面顶墙
let obliqueFrames = 0;            // 斜向挤墙
let alongWallFrames = 0;          // 沿墙滑行
const headHot = new Map();        // 正面顶墙热点

const gunThroughWall = new Set();

for (let f = 0; f < N; f++) {
  m.update(1 / 60, INPUT);
  frames++;

  for (const b of bots) {
    if (!b.alive) continue;
    const r = PHYS_R, h = b.crouching ? 1.32 : PHYS_H;
    const min = [b.pos[0] - r, b.pos[1] + 0.02, b.pos[2] - r];
    const max = [b.pos[0] + r, b.pos[1] + h - 0.02, b.pos[2] + r];
    const hits = [];
    COL.overlap(min, max, hits);
    if (hits.length) {
      embeddedFrames++;
      let deep = 0;
      const o = {};
      for (const hb of hits) deep = Math.max(deep, penDepth(min, max, hb, o));
      embeddedMax = Math.max(embeddedMax, deep);
      const k = Math.round(b.pos[0] / 4) + ',' + Math.round(b.pos[2] / 4);
      embedHot.set(k, (embedHot.get(k) || 0) + 1);
    }
    // 眼睛是否在实体里
    if (COL.pointSolid(b.eyePos())) eyeInSolidFrames++;

    // 蹭墙：wish 有前进意图但 0.3 秒内的水平位移几乎为 0
    const wishMag = Math.hypot(b.wish.f, b.wish.r);
    const wg = nearestWallGap(b);
    const gap = wg.gap;
    if (gap < 0.55) nearWallFrames++;
    if (wishMag > 0.5 && gap < 0.55 && b.onGround) {
      // 把局部 wish 转成世界方向，看它是「正面顶墙」还是「沿墙滑行」
      const sy = Math.sin(b.yaw), cy = Math.cos(b.yaw);
      const wx = b.wish.f * sy + b.wish.r * cy;
      const wz = -b.wish.f * cy + b.wish.r * sy;
      const wl = Math.hypot(wx, wz) || 1;
      const into = (wx / wl) * (-wg.nx) + (wz / wl) * (-wg.nz);   // 朝墙里的分量
      if (into > 0.6) {
        headOnFrames++;
        const hk = Math.round(b.pos[0] / 4) + ',' + Math.round(b.pos[2] / 4);
        headHot.set(hk, (headHot.get(hk) || 0) + 1);
      } else if (into > 0.15) obliqueFrames++;
      else alongWallFrames++;
      wallWishFrames++;

      if (!b._stickStart) b._stickStart = b.pos.slice();
      if (!b._stickT) b._stickT = 0;
      b._stickT++;
      // 0.35 秒（21 帧）没有移动 0.08m
      if (b._stickT >= 21) {
        const moved = Math.hypot(b.pos[0] - b._stickStart[0], b.pos[2] - b._stickStart[2]);
        if (moved < 0.08) {
          stickFrames++;
          const k = Math.round(b.pos[0] / 4) + ',' + Math.round(b.pos[2] / 4);
          stickHot.set(k, (stickHot.get(k) || 0) + 1);
          b._stickT = 0;
          b._stickStart = b.pos.slice();
        }
      }
    } else { b._stickStart = null; b._stickT = 0; }

    // 第三人称枪管是否穿墙（视觉瑕疵，不参与命中判定）
    if (b.weapon() && b.weapon().cls !== 'melee') {
      const fx = Math.sin(b.yaw), fz = -Math.cos(b.yaw);
      const gx = b.pos[0] + fx * 0.42, gz = b.pos[2] + fz * 0.42;
      if (COL.pointSolid([gx, b.pos[1] + 1.2, gz])) gunThroughWall.add(b.name);
    }
  }
}

/* ---------- 最近墙面距离 + 墙面外法线 ---------- */
function nearestWallGap(e) {
  const probe = [];
  const pad = 0.9;
  COL.overlap([e.pos[0] - pad, e.pos[1] + 0.3, e.pos[2] - pad],
    [e.pos[0] + pad, e.pos[1] + 1.6, e.pos[2] + pad], probe);
  let best = 9, nx = 0, nz = 0;
  for (const b of probe) {
    const dx = Math.max(b.min[0] - e.pos[0], 0, e.pos[0] - b.max[0]);
    const dz = Math.max(b.min[2] - e.pos[2], 0, e.pos[2] - b.max[2]);
    const d = Math.hypot(dx, dz) - PHYS_R;
    if (d < best) {
      best = d;
      // 从墙指向实体的方向（外法线）
      const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
      const vx = e.pos[0] - cx, vz = e.pos[2] - cz;
      const vl = Math.hypot(vx, vz) || 1;
      nx = vx / vl; nz = vz / vl;
    }
  }
  return { gap: best, nx, nz };
}

/* ============================================================ */
line('【Q1】碰撞体积有没有穿墙');
console.log('  采样帧数: ' + frames + '   实体·帧总数: ' + (frames * bots.filter(b => b.alive).length));
console.log('  AABB 与墙体相交的「实体·帧」: ' + embeddedFrames +
  '  最大穿透深度 ' + embeddedMax.toFixed(4) + 'm  ' + (embeddedMax > 0.01 ? '❌ 会嵌墙' : '✅ 不嵌墙'));
console.log('  眼睛点落在实体内的帧: ' + eyeInSolidFrames + '  ' + (eyeInSolidFrames === 0 ? '✅' : '❌'));
if (embedHot.size) {
  const top = [...embedHot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  console.log('  嵌墙热点(4m网格 x,z): ' + top.map(([k, v]) => k + '×' + v).join('  '));
}

line('【Q2】「看得见」的判定有没有穿墙');
console.log('  visible() 调用 ' + visCalls + ' 次，判定可见 ' + visTrue + ' 次');
console.log('  其中同一刻密采样发现线上有实体: ' + visBad +
  '  ' + (visBad === 0 ? '✅ 感知不穿墙' : '❌ 感知穿墙'));
for (const s of sawSamples) {
  console.log('    @' + s.t + 's  ' + s.a + ' → ' + s.b);
}

line('【Q3】子弹有没有打在墙上');
const pct = (arr, p) => { if (!arr.length) return 0; const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))]; };
if (aimErrs.length) {
  console.log('  开火瞬间瞄准偏差（yaw，度）: 中位 ' + pct(aimErrs, 0.5).toFixed(2) +
    '  P90 ' + pct(aimErrs, 0.9).toFixed(2) + '  最大 ' + Math.max(...aimErrs).toFixed(2));
  console.log('  开火瞬间瞄准偏差（pitch，度）: 中位 ' + pct(pitchErrs, 0.5).toFixed(2) +
    '  P90 ' + pct(pitchErrs, 0.9).toFixed(2));
}
console.log('  Bot 射击总数: ' + totalShots);
console.log('  其中「未命中目标、先撞墙」: ' + shotsAtWall +
  ' (' + (totalShots ? (shotsAtWall / totalShots * 100).toFixed(1) : 0) + '%)');
console.log('  开火瞬间 eye→eye 不可见（严重）: ' + shotsNoVisible + '  ' + (shotsNoVisible === 0 ? '✅' : '❌'));
for (const s of wallShotSamples) {
  console.log('    ' + s.who + '→' + s.tgt + ' @' + s.t + 's  命中=' + s.hit +
    ' 距离=' + s.dist + 'm 到目标=' + s.toTgt + 'm  眼可见=' + s.eyeVisible + ' 身可见=' + s.bodyVisible + ' yaw偏差=' + s.yawErr + '°');
}

line('【Q4】蹭墙频率');
const totalBotFrames = frames * bots.length;
console.log('  离墙 <0.55m 的实体·帧占比: ' + (nearWallFrames / totalBotFrames * 100).toFixed(1) + '%');
console.log('  贴墙且想动: ' + wallWishFrames + ' 帧  → 正面顶墙 ' + headOnFrames +
  ' / 斜向挤墙 ' + obliqueFrames + ' / 沿墙滑行 ' + alongWallFrames);
if (headHot.size) {
  const top = [...headHot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('  正面顶墙热点(4m网格 x,z): ' + top.map(([k, v]) => k + '×' + v).join('  '));
}
console.log('  「想走却卡住」的实体·帧: ' + stickFrames + '  (' +
  (stickFrames / totalBotFrames * 100).toFixed(2) + '% 的实体·帧)');
if (stickHot.size) {
  const top = [...stickHot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('  卡住热点(4m网格 x,z, 计数):');
  for (const [k, v] of top) console.log('    ' + k + '  ×' + v);
}
console.log('  第三人称枪管穿墙的 Bot: ' + (gunThroughWall.size ? [...gunThroughWall].join(' ') : '无'));

line('结论速览');
const bad = [];
if (embeddedMax > 0.01) bad.push('AABB 嵌墙 ' + embeddedMax.toFixed(3) + 'm');
if (eyeInSolidFrames > 0) bad.push('眼睛嵌墙 ' + eyeInSolidFrames + ' 帧');
if (visBad > 0) bad.push('感知穿墙 ' + visBad + ' 次');
if (shotsNoVisible > 0) bad.push('盲射 ' + shotsNoVisible + ' 发');
if (shotsAtWall > totalShots * 0.25) bad.push('打墙率 ' + (shotsAtWall / totalShots * 100).toFixed(0) + '%');
console.log(bad.length ? '  ⚠️ ' + bad.join(' / ') : '  ✅ 四项均无异常');
