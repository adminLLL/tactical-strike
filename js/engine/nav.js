/* ============================================================
   nav.js — 路点图 + A* 寻路（Bot 导航）
   全局命名空间: NAV
   ============================================================ */
(function (global) {
  'use strict';
  const NAV = {};

  let nodes = [];   // {p:[x,y,z], links:[idx]}
  let mapRef = null;

  NAV.build = function (map) {
    mapRef = map;
    nodes = [];
    const raw = map.waypoints || [];
    for (const w of raw) {
      if (w.length >= 3) nodes.push({ p: [w[0], w[1], w[2]], links: [] });
      else nodes.push({ p: [w[0], 0, w[1]], links: [] });
    }

    // 自动连线：距离阈值 + 视线通畅
    const MAXD = 12.0;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i].p, b = nodes[j].p;
        const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
        if (d > MAXD) continue;
        const pa = [a[0], a[1] + 1.5, a[2]];
        const pb = [b[0], b[1] + 1.5, b[2]];
        if (!COL.visible(pa, pb)) continue;
        nodes[i].links.push(j);
        nodes[j].links.push(i);
      }
    }
    NAV.nodes = nodes;
    return nodes;
  };

  NAV.nearest = function (pos) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i].p;
      const d = (p[0] - pos[0]) * (p[0] - pos[0]) + (p[2] - pos[2]) * (p[2] - pos[2]);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  };

  /**
   * A*：返回节点索引数组（含起点与终点）
   * costFn(fromPoint, toPoint) 可选：返回该条边的里程权重（≥1）。
   * 不传时退化为纯距离最短路；传了就能让 Bot 绕开低安全度 / 高危险区域。
   * ⚠️ 权重只加在 g 上、不动启发式，A* 仍然可采纳（w ≥ 1）。
   */
  NAV.findNodePath = function (start, goal, costFn) {
    if (start < 0 || goal < 0) return [];
    if (start === goal) return [start];
    const n = nodes.length;
    const g = new Float64Array(n).fill(Infinity);
    const f = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const open = [start];
    const inOpen = new Uint8Array(n);
    const closed = new Uint8Array(n);
    g[start] = 0;
    f[start] = heuristic(start, goal);
    inOpen[start] = 1;

    let guard = 0;
    while (open.length && guard++ < 4000) {
      // 取 f 最小
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f[open[i]] < f[open[bi]]) bi = i;
      const cur = open.splice(bi, 1)[0];
      inOpen[cur] = 0;
      if (cur === goal) {
        const path = [];
        let c = cur;
        while (c !== -1) { path.push(c); c = prev[c]; }
        return path.reverse();
      }
      closed[cur] = 1;
      for (const nb of nodes[cur].links) {
        if (closed[nb]) continue;
        let w = 1;
        if (costFn) w = Math.max(1, costFn(nodes[cur].p, nodes[nb].p));
        const tg = g[cur] + dist(nodes[cur].p, nodes[nb].p) * w;
        if (tg < g[nb]) {
          prev[nb] = cur;
          g[nb] = tg;
          f[nb] = tg + heuristic(nb, goal);
          if (!inOpen[nb]) { open.push(nb); inOpen[nb] = 1; }
        }
      }
    }
    return [];
  };

  function heuristic(a, b) {
    const pa = nodes[a].p, pb = nodes[b].p;
    return Math.hypot(pa[0] - pb[0], pa[2] - pb[2]);
  }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[2] - b[2]); }

  /** 由世界坐标求路径点数组（不含起点）；第三参数可传安全度权重函数 */
  NAV.path = function (fromPos, toPos, costFn) {
    const s = NAV.nearest(fromPos);
    const t = NAV.nearest(toPos);
    const idxPath = NAV.findNodePath(s, t, costFn);
    if (!idxPath.length) return [toPos.slice()];
    const pts = [];
    for (let i = 1; i < idxPath.length; i++) {
      const p = nodes[idxPath[i]].p;
      pts.push([p[0], p[1], p[2]]);
    }
    pts.push([toPos[0], toPos[1], toPos[2]]);
    return pts;
  };

  /** 随机可达点（巡逻用） */
  NAV.randomPoint = function (nearPos, radius) {
    if (!nodes.length) return null;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i].p;
      const d = Math.hypot(p[0] - nearPos[0], p[2] - nearPos[2]);
      if (d > radius) continue;
      const score = Math.abs(d - radius * 0.6) + Math.random() * 2;
      if (score < bestScore) { bestScore = score; best = p; }
    }
    return best ? [best[0], best[1], best[2]] : null;
  };

  global.NAV = NAV;
})(window);
