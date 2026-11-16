/* ============================================================
   waypoint-diag.js — 路点全量审计 + 实际行走仿真
   ------------------------------------------------------------
   审计两个维度：
     1) 高度对齐：路点声明的 y 是否等于它所在处「可站立面」的高度
        （早期 navdiag 用「向上 1.25m 盒子是否碰到碰撞体」判定，
          站在台阶上的路点必然蹭到相邻高一级台阶 → 大量误报）
     2) 身体嵌入：实体半径 0.42 / 高 1.80 站在路点处是否与碰撞体实质重叠
   对判定为有问题的路点，用 Bot 完全相同的寻路/推进逻辑实跑仿真，
   确认它到底是「真卡死」还是「仅数据不精确」。
   用法: node test/waypoint-diag.js
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const window = { document: { createElement: () => ({ getContext: () => ({}) }) }, devicePixelRatio: 1, addEventListener() { } };
window.window = window;
const ctx = vm.createContext(window);
for (const f of ['js/util/math.js', 'js/util/rng.js', 'js/game/collision.js', 'js/engine/nav.js',
  'js/game/maps.js', 'js/game/weapons.js', 'js/game/entities.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const { MAPS, COL, NAV, Entity } = window;

// 与 js/game/entities.js 的 PHYS 保持一致
const PHYS = { radius: 0.42, height: 1.80, stepHeight: 0.46 };
// 高度容差：0.26m。坡道路点写的是「坡面直线上的理想高度」，
// 而实际踏面是按 0.22m 一级的台阶，两者最多差一级（≈0.22m），属正常。
// 真正要抓的错误（把 1.2m 平台上的点写成 0）仍然会被这条卡住。
const TOL = 0.26;

const f2 = (v) => (v >= 0 ? ' ' : '') + v.toFixed(2);
const fmt = (p) => '[' + p.map(f2).join(', ') + ']';

/** 路点所在处的可站立面高度（顶面不高于 声明y + 台阶容差，排除天花板等） */
function standableSurface(p) {
  let surf = -Infinity;
  const list = [];
  for (const b of COL.boxes) {
    if (p[0] < b.min[0] || p[0] > b.max[0]) continue;
    if (p[2] < b.min[2] || p[2] > b.max[2]) continue;
    if (b.max[1] > p[1] + PHYS.stepHeight) continue;
    if (b.max[1] > surf) { surf = b.max[1]; }
    list.push(b);
  }
  return { surf, list };
}

/* ------------------------------------------------------------------
   仿真：让一个实体沿 NAV 路径走向目标，逻辑复刻 bots.js 的路径跟随
   ------------------------------------------------------------------ */
function walkTo(map, startPos, targetPos, maxSeconds) {
  COL.init(map);
  NAV.build(map);
  const e = new Entity({ x: startPos[0], y: startPos[1], z: startPos[2] });
  e.pos = [startPos[0], startPos[1], startPos[2]];
  const path = NAV.path(e.pos.slice(), targetPos.slice());
  let idx = 0;
  const dt = 1 / 60;
  const steps = Math.ceil(maxSeconds * 60);
  let stuckEvents = 0, stuckTime = 0, arrived = false, arrivedAt = 0;
  let lastPos = e.pos.slice();
  let stuckTimer = 0;

  for (let s = 0; s < steps; s++) {
    const t = s * dt;
    // ---- 复刻 bots.js 的路径跟随 ----
    e.wish.f = 0; e.wish.r = 0; e.wish.jump = false;
    let wp = null;
    while (idx < path.length) {
      const p = path[idx];
      const d = Math.hypot(p[0] - e.pos[0], p[2] - e.pos[2]);
      const dy = Math.abs((p[1] || 0) - e.pos[1]);
      if (d < 1.2 && dy < 1.6) { idx++; continue; }
      wp = p; break;
    }
    if (!wp) wp = targetPos;
    const dx = wp[0] - e.pos[0], dz = wp[2] - e.pos[2];
    const len = Math.hypot(dx, dz);
    if (len > 0.05) { e.yaw = Math.atan2(dx, -dz); e.wish.f = 1; e.wish.r = 0; }
    e.update(dt, null);

    // ---- 卡住检测（与 bots.js 同阈值）----
    const moved = Math.hypot(e.pos[0] - lastPos[0], e.pos[1] - lastPos[1], e.pos[2] - lastPos[2]);
    lastPos = e.pos.slice();
    if (moved < 0.015) {
      stuckTimer += dt; stuckTime += dt;
      if (stuckTimer > 0.5) { stuckTimer = 0; stuckEvents++; e.wish.jump = true; }
    } else stuckTimer = 0;

    const dd = Math.hypot(targetPos[0] - e.pos[0], targetPos[2] - e.pos[2]);
    if (dd < 1.5) { arrived = true; arrivedAt = t; break; }
  }
  return {
    arrived, arrivedAt, stuckEvents, stuckTime, endPos: e.pos.slice(),
    endDist: Math.hypot(targetPos[0] - e.pos[0], targetPos[2] - e.pos[2]),
    endDy: targetPos[1] - e.pos[1], pathLen: path.length,
  };
}

/* ------------------------------------------------------------------ */
let totalBad = 0, totalRealStuck = 0, totalEdgeOnly = 0;

for (const map of MAPS) {
  COL.init(map);
  NAV.build(map);

  const spT = (map.spawns && map.spawns.T) || [];
  const spCT = (map.spawns && map.spawns.CT) || [];
  const sites = map.sites || [];

  const problems = [];   // 高度错位 / 悬空
  const edgeOnly = [];   // 仅身体边缘与相邻高台轻微重叠（可接受）

  map.waypoints.forEach((w, i) => {
    const p = w.length >= 3 ? w : [w[0], 0, w[1]];
    const { surf } = standableSurface(p);
    const bodyHits = [];
    COL.overlap([p[0] - PHYS.radius, p[1], p[2] - PHYS.radius],
                 [p[0] + PHYS.radius, p[1] + PHYS.height, p[2] + PHYS.radius], bodyHits);
    if (surf === -Infinity) {
      problems.push({ i, p, kind: '悬空无地面', bodyHits });
    } else if (Math.abs(p[1] - surf) > TOL) {
      problems.push({ i, p, kind: '高度错位 声明y=' + p[1].toFixed(2) + ' 实际站立面=' + surf.toFixed(2), bodyHits, surf });
    } else if (bodyHits.length) {
      edgeOnly.push({ i, p, bodyHits });
    }
  });

  console.log('\n' + '='.repeat(78));
  console.log('地图 ' + map.name + '  (' + map.waypoints.length + ' 路点 | ' +
    problems.length + ' 高度问题, ' + edgeOnly.length + ' 贴边微蹭)');
  console.log('='.repeat(78));

  for (const pr of problems) {
    const { i, p, kind, bodyHits } = pr;
    totalBad++;
    const roles = [];
    const near = (list, label) => {
      for (const s of list) {
        const q = s.pos || s;
        if (Math.hypot(q[0] - p[0], (q[2] !== undefined ? q[2] : 0) - p[2]) < 1.5) { roles.push(label); break; }
      }
    };
    near(spT, 'T出生点'); near(spCT, 'CT出生点'); near(sites, '包点');

    console.log('\n  ❌ 路点 #' + i + '  ' + fmt(p) + (roles.length ? '   角色: ' + roles.join(' / ') : ''));
    console.log('     ' + kind);
    console.log('     身体占位命中: ' + (bodyHits.length ? bodyHits.length + ' 个碰撞体' : '无'));
    const { list } = standableSurface(p);
    console.log('     中心柱可站立面: ' + (list.length ? list.map(b => b.max[1].toFixed(2) + '(' + b.layer + ')').join(' , ') : '无'));

    // 动态仿真：从 3 个最近起点尝试走到该路点
    const clean = [];
    map.waypoints.forEach((w, j) => {
      if (j === i) return;
      const q = w.length >= 3 ? w : [w[0], 0, w[1]];
      const { surf: s2 } = standableSurface(q);
      if (s2 === -Infinity || Math.abs(q[1] - s2) > TOL) return;  // 起点也要干净
      clean.push({ j, q, d: Math.hypot(q[0] - p[0], q[2] - p[2]) });
    });
    clean.sort((a, b) => a.d - b.d);
    let anyArrived = false, minStuck = Infinity, worst = null;
    for (const st of clean.slice(0, 3)) {
      const r = walkTo(map, st.q, p, 25);
      if (r.arrived) anyArrived = true;
      if (r.stuckTime < minStuck) { minStuck = r.stuckTime; worst = { st, r }; }
    }
    if (!anyArrived) totalRealStuck++;
    console.log('     ▶ 仿真: ' + (anyArrived ? '✅ 可抵达，最长卡顿 ' + minStuck.toFixed(2) + 's' : '❌ 无法抵达（真卡死）'));
    if (worst) {
      const r = worst.r;
      console.log('       最近起点 #' + worst.st.j + ' ' + fmt(worst.st.q) +
        ' → 结束于 ' + fmt(r.endPos) + '  距目标 ' + r.endDist.toFixed(2) +
        'm  高度差 ' + r.endDy.toFixed(2) + '  卡住 ' + r.stuckEvents + ' 次');
    }
  }

  for (const eo of edgeOnly) {
    totalEdgeOnly++;
    const { i, p, bodyHits } = eo;
    console.log('  · 路点 #' + i + ' ' + fmt(p) + '  高度正确，仅身体边缘与相邻高台轻微重叠（' +
      bodyHits.length + ' 个，可接受）');
  }
}

console.log('\n' + '='.repeat(78));
console.log('汇总: 路点 ' + (MAPS.reduce((n, m) => n + m.waypoints.length, 0)) +
  ' 个 | 高度问题 ' + totalBad + ' 个 | 实际走不到 ' + totalRealStuck +
  ' 个 | 贴边微蹭 ' + totalEdgeOnly + ' 个');
console.log('='.repeat(78));
