/* ============================================================
   nav.js — 路点图 + A* 寻路（Bot 导航）
   全局命名空间: NAV
   ============================================================ */
(function (global) {
  'use strict';
  const NAV = {};

  let nodes = [];   // {p:[x,y,z], links:[idx]}
  let mapRef = null;

  // 与 entities.js 的 PHYS.stepHeight（0.46）对齐，留 2cm 容差
  const STEP_TOL = 0.48;

  /**
   * 某点「可站立面」的高度：从 fromY 附近向上的窗口里找最高顶面。
   * ⚠️ 必须排除「顶面明显高于窗口」的盒子（墙）：墙的底面也在窗口里，
   *    只用 overlap 的相交测试会把 5m 高的墙顶当成可站立面，于是任何一条
   *    擦过墙垛的边都会被判成「上台阶」而误删，整张路点图会被切碎。
   */
  NAV.groundYAt = function (x, z, fromY) {
    const hits = [];
    const r = 0.06;
    // ⚠️ 窗口上沿必须高于地图里常见的高台（1.2~1.6m），否则从地面往上看，
    //    1.6m 的平台完全在窗口之外、被当作「地面高度 0」，于是
    //    「从地面直接走上台面」这种物理上不可能的边会被连上，
    //    Bot 沿着它一路顶着台体侧壁——就是玩家看到的「卡在台阶/台边」。
    const lo = fromY - 0.40, hi = fromY + 1.95;
    COL.overlap([x - r, lo, z - r], [x + r, hi, z + r], hits);
    let top = -Infinity;
    for (const b of hits) {
      if (b.max[1] > hi) continue;        // 高墙 / 柱子：不算可站立面
      if (b.max[1] > top) top = b.max[1];
    }
    return top === -Infinity ? 0 : top;
  };

  /**
   * 这条边能不能「走过去」。
   * ⚠️ 只看 eye 高度（+1.5m）的视线是不够的：
   *    荒漠据点中路有一座 1.0m 高的平台，1.5m 的视线正好从平台上方掠过，
   *    于是路点图把「穿平台」连成了一条边。Bot 沿这条边直走，撞在平台
   *    垂直侧壁上 —— 玩家看到的就是「Bot 一直在蹭墙」。
   *    跳跃高度只有 0.85m，1.0m 平台跳不上去，必须绕台阶。
   *    这里沿边每 0.3m 采样一次地面高度（采样间距必须小于最窄踏面 0.5m），
   *    连续两个采样点都比起点高出台阶高度，才判定这条边被挡住。
   *    只高一个采样点的是「擦着障碍边角飞过」的测量尖峰，不算堵。
   */
  function walkable(a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const d = Math.hypot(dx, dz);
    if (d < 0.01) return true;
    // 跨洞（竖井/天井/电梯井）一律不连：这类边只看地面高度会被「洞底在下面」骗过
    if (voidBetween(a, b)) return false;
    // ⚠️ 两端高差过大的边一律不连。
    //    垂直地图上「二层路点」和「正下方面的一层路点」水平只差几米，
    //    而 groundYAt 的搜索窗口只有 ±1.4m —— 从一层往上看，头顶的钢板
    //    完全在窗口之外，于是被当成「地面高度 0」，两边都被判成可走，
    //    连出一条「从二层直接走下去 / 从一层直接走上二层」的假边。
    //    Bot 一旦选中就会走到沿口掉下去，或者对着钢板底面原地推。
    //    真正的坡道 / 楼梯每隔 2m 就有中继路点，高差远小于这个阈值。
    if (Math.abs(b[1] - a[1]) > 1.8) return false;
    const n = Math.max(1, Math.ceil(d / 0.3));
    const baseY = a[1];
    let prevY = baseY, highRun = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      // 一律以起点高度为搜索基准：用 prevY 会被尖峰污染，后续采样窗口整体错位
      const g = NAV.groundYAt(a[0] + dx * t, a[2] + dz * t, baseY);
      if (g - prevY > STEP_TOL) highRun++;
      else if (g - baseY > STEP_TOL && highRun > 0) highRun++;
      else highRun = 0;
      if (highRun >= 2) return false;
      prevY = g;
    }
    return true;
  }

  /**
   * 连通性保底。
   *
   * walkable 是**有方向**的（平台→地面可以走下来，地面→平台上不去），
   * 而路点图是无向图；再加上部分地图的路点本来就稀疏（平台上只有几个点、
   * 出口又被箱子挡住），严格判据会把整张图切成好几块，Bot 于是「哪都去不了」。
   *
   * 处理：以最大连通分量为骨干，把其余分量的点按「最近的、视线通畅的骨干点」
   * 接回去。这等于承认「这段路地图上没给足路点，先用最宽松的判据兜住」，
   * 并不会把被切断的穿平台边重新接上（那条边本来就有大把替代路径）。
   */
  /**
   * 从 yMax 往下找「最高的可站立面」（2.2m 窗口）。
   * 只用于判断「有没有洞」：groundYAt 的窗口 [-0.4, +1.95] 在跨层时摸不到地板，
   * 会返回 0，拿来做洞检测会把正常的台阶边全判死。
   */
  function topBelow(x, z, yMax) {
    const hits = [];
    COL.overlap([x - 0.06, yMax - 2.2, z - 0.06], [x + 0.06, yMax + 0.001, z + 0.06], hits);
    let top = -Infinity;
    for (const b of hits) if (b.max[1] > top) top = b.max[1];
    return top;
  }

  /**
   * 这条直线是否跨过「洞」（竖井 / 天井 / 电梯井）。
   * 例：垂直塔楼的竖井洞口，光靠 +1.5m 视线的视线和原 walkable 都看不见
   * （groundYAt 的向上窗口会把洞里 3m 以下的地面当作不存在），
   * 于是路点图会连出「从洞的一边直接跨到另一边」的边。
   * 判据：沿线采样，某点最高的地板顶面比两端都低 >1.2m → 中间是空的。
   */
  function voidBetween(a, b) {
    const yLo = Math.min(a[1], b[1]);
    const yMax = Math.max(a[1], b[1]) + 0.3;
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const d = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(d / 0.3));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      if (topBelow(a[0] + dx * t, a[2] + dz * t, yMax) < yLo - 1.2) return true;
    }
    return false;
  }

  function ensureConnected() {
    const n = nodes.length;
    if (n === 0) return;
    for (let round = 0; round < 8; round++) {
      const comp = new Int32Array(n).fill(-1);
      let c = 0;
      for (let i = 0; i < n; i++) {
        if (comp[i] >= 0) continue;
        const q = [i]; comp[i] = c;
        while (q.length) {
          const k = q.pop();
          for (const nb of nodes[k].links) if (comp[nb] < 0) { comp[nb] = c; q.push(nb); }
        }
        c++;
      }
      if (c <= 1) return;
      const size = new Array(c).fill(0);
      for (let i = 0; i < n; i++) size[comp[i]]++;
      let main = 0;
      for (let k = 1; k < c; k++) if (size[k] > size[main]) main = k;

      let added = 0;
      for (let i = 0; i < n; i++) {
        if (comp[i] === main) continue;
        let best = -1, bd = Infinity;
        for (let j = 0; j < n; j++) {
          if (comp[j] !== main) continue;
          const a = nodes[i].p, b = nodes[j].p;
          const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
          if (d >= bd) continue;
          if (Math.abs(a[1] - b[1]) > 1.8) continue;   // 不许跨层兜底
          if (!COL.visible([a[0], a[1] + 1.5, a[2]], [b[0], b[1] + 1.5, b[2]])) continue;
          if (voidBetween(a, b)) continue;
          bd = d; best = j;
        }
        if (best >= 0) { nodes[i].links.push(best); nodes[best].links.push(i); added++; }
      }
      if (!added) return;
    }
  }

  /** 该位置能不能站下一个实体（身体不与任何碰撞体重叠） */
  function standable(p) {
    const hits = [];
    COL.overlap(
      [p[0] - 0.42, p[1] + 0.02, p[2] - 0.42],
      [p[0] + 0.42, p[1] + 1.78, p[2] + 0.42], hits);
    return hits.length === 0;
  }

  /**
   * 把「埋在墙里 / 箱子里」的路点吸附到最近的空地。
   * ⚠️ 冰封禁区有 8 个路点直接写在墙体和箱子的包围盒内。
   *    以前 raycast 在射线终点那个格子会漏检，这些点反而能连上边，所以
   *    「看起来没问题」；射线修好之后它们立刻变成零连接的死点，Bot 寻路
   *    一旦选中就会卡死在墙里。地图数据改起来容易漏，这里做几何兜底。
   */
  function snapToOpen(p, out) {
    if (standable(p)) return p;
    for (let r = 0.3; r <= 2.4; r += 0.3) {
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4;
        const x = p[0] + Math.cos(a) * r;
        const z = p[2] + Math.sin(a) * r;
        // ⚠️ 高度必须沿用路点自己的 y，不能用 groundYAt 重新采样：
        //    垂直地图（运河二层 y=3.6）上贴着护栏的路点会被判非法，
        //    一旦按地面重采样就会把整层路点拉回 y=0，二层直接废掉。
        const q = [x, p[1], z];
        if (standable(q)) {
          if (out) {
            out.moved++;
            const d = Math.hypot(x - p[0], z - p[2]);
            if (d > out.maxDist) out.maxDist = d;
            if (out.list) out.list.push([p, q, +d.toFixed(2)]);
          }
          return q;
        }
      }
    }
    return p;
  }

  NAV.build = function (map) {
    mapRef = map;
    nodes = [];
    const raw = map.waypoints || [];
    const fix = { moved: 0, maxDist: 0, list: [] };
    for (const w of raw) {
      const p = w.length >= 3 ? [w[0], w[1], w[2]] : [w[0], 0, w[1]];
      nodes.push({ p: snapToOpen(p, fix), links: [] });
    }
    NAV.fixedWaypoints = fix.moved;
    NAV.fixMaxDist = fix.maxDist;
    NAV.fixList = fix.list;

    // 自动连线：距离阈值 + 视线通畅 + 地面可走
    const MAXD = 12.0;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i].p, b = nodes[j].p;
        const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
        if (d > MAXD) continue;
        const pa = [a[0], a[1] + 1.5, a[2]];
        const pb = [b[0], b[1] + 1.5, b[2]];
        if (!COL.visible(pa, pb)) continue;
        // ⚠️ 两个方向都要能走才算一条边。
        //    walkable 是有方向的：从 1.0m 平台边缘走下去没问题，从地面往上走
        //    就是撞侧壁。图是**无向**的，只测一个方向的话，Bot 完全可能按反
        //    方向走这条边，又一次顶在平台侧面。
        if (!walkable(a, b) || !walkable(b, a)) continue;
        nodes[i].links.push(j);
        nodes[j].links.push(i);
      }
    }
    ensureConnected();
    NAV.nodes = nodes;
    return nodes;
  };

  /**
   * 找到离 pos 最近的路点。
   *
   * ⚠️ 必须把**高度**算进去。只比水平距离的话，站在吊桥（y=3.0）上的 Bot
   *    会吸附到桥正下方河岸的路点（y=0），于是 A* 每次都告诉它"你该在下面"，
   *    Bot 就顺着桥沿走下去、爬上来、再走下去 —— 实测在雨林吊桥口反复震荡
   *    40 秒以上，玩家看到的就是"Bot 卡在桥上"。
   *    高差超过 1.8m 的节点直接视为"另一层"，不参与就近匹配。
   */
  NAV.nearest = function (pos) {
    let best = -1, bd = Infinity;
    let fb = -1, fd = Infinity;      // 兜底：所有节点都在别的层时用纯水平距离
    const py = pos[1] || 0;
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i].p;
      const dh = Math.hypot(p[0] - pos[0], p[2] - pos[2]);
      if (dh < fd) { fd = dh; fb = i; }
      const dy = Math.abs(p[1] - py);
      if (dy > 1.8) continue;
      const d = dh + dy * 1.6;
      if (d < bd) { bd = d; best = i; }
    }
    return best >= 0 ? best : fb;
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

  // 供诊断脚本 / 单测直接验证「这条边能不能走」
  NAV._walkable = walkable;
  NAV._voidBetween = voidBetween;

  global.NAV = NAV;
})(window);
