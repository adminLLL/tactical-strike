/* ============================================================
   collision.js — 空间哈希 + AABB 移动 / 射线检测
   全局命名空间: COL
   ============================================================ */
(function (global) {
  'use strict';
  const COL = {};

  const CELL = 4.0;
  let boxes = [];        // 含 min/max 的碰撞体
  let grid = new Map();
  let worldMin = [0, 0, 0], worldMax = [0, 0, 0];
  let stamp = 0, marks = new Int32Array(0);
  let dynBoxes = [];     // 动态碰撞体（电梯轿厢等）：不参与空间哈希，逐个直查

  COL.EPS = 0.001;

  function key(ix, iy, iz) { return ix + ',' + iy + ',' + iz; }

  COL.init = function (map) {
    boxes = [];
    dynBoxes = [];
    const src = map.boxes || [];
    for (const b of src) {
      if (b.solid === false) continue;
      boxes.push({
        min: [b.p[0] - b.s[0] / 2, b.p[1] - b.s[1] / 2, b.p[2] - b.s[2] / 2],
        max: [b.p[0] + b.s[0] / 2, b.p[1] + b.s[1] / 2, b.p[2] + b.s[2] / 2],
        layer: b.layer, tag: b.tag || ''
      });
    }
    // 空间哈希
    grid = new Map();
    let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
    boxes.forEach((b, i) => {
      const x0 = Math.floor(b.min[0] / CELL), x1 = Math.floor(b.max[0] / CELL);
      const y0 = Math.floor(b.min[1] / CELL), y1 = Math.floor(b.max[1] / CELL);
      const z0 = Math.floor(b.min[2] / CELL), z1 = Math.floor(b.max[2] / CELL);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const k = key(x, y, z);
            let arr = grid.get(k);
            if (!arr) { arr = []; grid.set(k, arr); }
            arr.push(i);
          }
      mnx = Math.min(mnx, b.min[0]); mny = Math.min(mny, b.min[1]); mnz = Math.min(mnz, b.min[2]);
      mxx = Math.max(mxx, b.max[0]); mxy = Math.max(mxy, b.max[1]); mxz = Math.max(mxz, b.max[2]);
    });
    worldMin = [mnx, mny, mnz]; worldMax = [mxx, mxy, mxz];
    marks = new Int32Array(boxes.length);
    // ⚠️ 必须从 1 开始：marks 初值全 0，stamp=0 时第一次 overlap/raycast
    //    会把每个盒子都当成"已处理"而全部跳过 —— 也就是每张地图加载后的
    //    第一条射线永远「什么都没打到」（第一次视线判定能看穿全图）。
    stamp = 1;
    COL.boxes = boxes;
  };

  COL.clear = function () { boxes = []; grid = new Map(); marks = new Int32Array(0); };

  /**
   * 动态碰撞体（移动平台 / 电梯轿厢）。每个对象形如 {min:[x,y,z], max:[x,y,z]}，
   * 由使用者原地更新数值。它们不放进空间哈希，overlap / raycast 里单独遍历。
   */
  COL.setDynamic = function (list) { dynBoxes = list || []; };

  /** 查询 AABB 覆盖到的碰撞体索引 */
  COL.overlap = function (min, max, out) {
    out = out || [];
    out.length = 0;
    const x0 = Math.floor(min[0] / CELL), x1 = Math.floor(max[0] / CELL);
    const y0 = Math.floor(min[1] / CELL), y1 = Math.floor(max[1] / CELL);
    const z0 = Math.floor(min[2] / CELL), z1 = Math.floor(max[2] / CELL);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const arr = grid.get(key(x, y, z));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const idx = arr[i];
            if (marks[idx] === stamp) continue;
            marks[idx] = stamp;
            const b = boxes[idx];
            if (b.max[0] <= min[0] || b.min[0] >= max[0]) continue;
            if (b.max[1] <= min[1] || b.min[1] >= max[1]) continue;
            if (b.max[2] <= min[2] || b.min[2] >= max[2]) continue;
            out.push(b);
          }
        }
    // 动态盒（电梯轿厢等）不在网格里，逐个做 AABB 相交（数量极少）
    for (let i = 0; i < dynBoxes.length; i++) {
      const b = dynBoxes[i];
      if (b.max[0] <= min[0] || b.min[0] >= max[0]) continue;
      if (b.max[1] <= min[1] || b.min[1] >= max[1]) continue;
      if (b.max[2] <= min[2] || b.min[2] >= max[2]) continue;
      out.push(b);
    }
    stamp++;
    return out;
  };

  /** 单点所在碰撞体（用于地面判定） */
  COL.pointSolid = function (p) {
    const arr = [];
    COL.overlap([p[0], p[1], p[2]], [p[0], p[1], p[2]], arr);
    return arr.length > 0;
  };

  /**
   * 射线检测（3D DDA 网格遍历）
   * @returns {hit:bool, dist:number, point:[x,y,z], normal:[x,y,z], box}
   */
  COL.raycast = function (ro, rd, maxDist) {
    const res = { hit: false, dist: maxDist, point: null, normal: null, box: null };
    const len = Math.hypot(rd[0], rd[1], rd[2]) || 1;
    // ⚠️ 把浮点尾巴钳成 0：yaw 正好落在 0 / 90 / 180 / 270° 时，
    //    cos() 给出 ~1e-16 的极小分量，除以它会得到「负的巨大 tDelta」，
    //    DDA 于是一路沿这个轴乱步进、永远走不到目标格子 → 子弹打不中墙，
    //    曳光也会一直画到 300m 外。钳零后该轴的 tMax 变成 Infinity，遍历正常。
    const AXIS_EPS = 1e-9;
    const ax = rd[0] / len, ay = rd[1] / len, az = rd[2] / len;
    const dx = Math.abs(ax) < AXIS_EPS ? 0 : ax;
    const dy = Math.abs(ay) < AXIS_EPS ? 0 : ay;
    const dz = Math.abs(az) < AXIS_EPS ? 0 : az;

    let ix = Math.floor(ro[0] / CELL), iy = Math.floor(ro[1] / CELL), iz = Math.floor(ro[2] / CELL);
    const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const tDeltaX = dx !== 0 ? Math.abs(CELL / dx) : Infinity;
    const tDeltaY = dy !== 0 ? Math.abs(CELL / dy) : Infinity;
    const tDeltaZ = dz !== 0 ? Math.abs(CELL / dz) : Infinity;
    let tMaxX = dx !== 0 ? ((dx > 0 ? (ix + 1) * CELL : ix * CELL) - ro[0]) / dx : Infinity;
    let tMaxY = dy !== 0 ? ((dy > 0 ? (iy + 1) * CELL : iy * CELL) - ro[1]) / dy : Infinity;
    let tMaxZ = dz !== 0 ? ((dz > 0 ? (iz + 1) * CELL : iz * CELL) - ro[2]) / dz : Infinity;

    let best = maxDist, bestIdx = -1, bestAxis = -1, bestSign = 1;
    let dynBest = null;
    // 动态碰撞体（电梯轿厢等）先测一遍：它们不在空间网格里，所以不能靠 DDA 碰到
    for (let i = 0; i < dynBoxes.length; i++) {
      const db = dynBoxes[i];
      const t = rayBox(ro, dx, dy, dz, db.min, db.max, best);
      if (t >= 0 && t < best) { best = t; dynBest = db; bestIdx = -1; }
    }
    let guard = 0;

    while (guard++ < 512) {
      // 当前格子
      const arr = grid.get(key(ix, iy, iz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const idx = arr[i];
          if (marks[idx] === stamp) continue;
          marks[idx] = stamp;
          const b = boxes[idx];
          const t = rayBox(ro, dx, dy, dz, b.min, b.max, best);
          if (t >= 0 && t < best) {
            best = t; bestIdx = idx; dynBest = null;
          }
        }
      }
      if ((bestIdx >= 0 || dynBest) && best < Math.min(tMaxX, tMaxY, tMaxZ)) break;

      // 下一个格子的入口距离超出射程 → 结束。
      // ⚠️ 必须在**步进之前**判断，且步进后不能再 break：
      //    旧版在两处都写了 `if (tMax > maxDist) break`，于是射线一踏进
      //    终点所在的格子就立刻退出，那个格子里的碰撞体从头到尾没被检测。
      //    后果是「任何位于射线最后 4m（一个 CELL）内的墙都隐形」——
      //    Bot 视线判定因此能穿墙锁定敌人，子弹也会打穿贴脸的薄墙。
      const tNext = Math.min(tMaxX, tMaxY, tMaxZ);
      if (tNext >= maxDist) break;

      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        ix += stepX; tMaxX += tDeltaX;
      } else if (tMaxY < tMaxZ) {
        iy += stepY; tMaxY += tDeltaY;
      } else {
        iz += stepZ; tMaxZ += tDeltaZ;
      }
    }
    stamp++;

    if (bestIdx >= 0 || dynBest) {
      const b = dynBest || boxes[bestIdx];
      res.hit = true;
      res.dist = best;
      res.box = b;
      res.point = [ro[0] + dx * best, ro[1] + dy * best, ro[2] + dz * best];
      // 法线：根据命中点所在面估算
      const n = [0, 0, 0];
      const eps = 0.02;
      const p = res.point;
      if (Math.abs(p[0] - b.min[0]) < eps) n[0] = -1;
      else if (Math.abs(p[0] - b.max[0]) < eps) n[0] = 1;
      else if (Math.abs(p[1] - b.min[1]) < eps) n[1] = -1;
      else if (Math.abs(p[1] - b.max[1]) < eps) n[1] = 1;
      else if (Math.abs(p[2] - b.min[2]) < eps) n[2] = -1;
      else if (Math.abs(p[2] - b.max[2]) < eps) n[2] = 1;
      res.normal = n;
    }
    return res;
  };

  /** 返回命中距离 t 或 -1 */
  function rayBox(ro, dx, dy, dz, min, max, maxT) {
    let tmin = 0, tmax = maxT;
    let axis = -1, sign = 1;
    // X
    if (Math.abs(dx) < 1e-9) { if (ro[0] < min[0] || ro[0] > max[0]) return -1; }
    else {
      const inv = 1 / dx;
      let t1 = (min[0] - ro[0]) * inv, t2 = (max[0] - ro[0]) * inv, s = -1;
      if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
      if (t1 > tmin) { tmin = t1; axis = 0; sign = s; }
      if (t2 < tmax) tmax = t2;
      if (tmax < tmin) return -1;
    }
    if (Math.abs(dy) < 1e-9) { if (ro[1] < min[1] || ro[1] > max[1]) return -1; }
    else {
      const inv = 1 / dy;
      let t1 = (min[1] - ro[1]) * inv, t2 = (max[1] - ro[1]) * inv, s = -1;
      if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
      if (t1 > tmin) { tmin = t1; axis = 1; sign = s; }
      if (t2 < tmax) tmax = t2;
      if (tmax < tmin) return -1;
    }
    if (Math.abs(dz) < 1e-9) { if (ro[2] < min[2] || ro[2] > max[2]) return -1; }
    else {
      const inv = 1 / dz;
      let t1 = (min[2] - ro[2]) * inv, t2 = (max[2] - ro[2]) * inv, s = -1;
      if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
      if (t1 > tmin) { tmin = t1; axis = 2; sign = s; }
      if (t2 < tmax) tmax = t2;
      if (tmax < tmin) return -1;
    }
    if (tmin < 0) return -1;
    return tmin;
  }

  /** 视线是否通畅 */
  COL.visible = function (a, b, ignoreTag) {
    if (COL.smokeBlocker && COL.smokeBlocker(a, b)) return false;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 0.01) return true;
    d[0] /= len; d[1] /= len; d[2] /= len;
    const r = COL.raycast(a, d, len - 0.05);
    return !r.hit;
  };

  /** 视线是否「只被烟雾」遮挡（没有墙）：Bot 据此决定「穿烟压上」——
   *  烟雾可通行，穿过去就能重新看到目标；墙则不可通行，不该硬冲。 */
  COL.smokeOnly = function (a, b) {
    if (!COL.smokeBlocker || !COL.smokeBlocker(a, b)) return false;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 0.01) return false;
    d[0] /= len; d[1] /= len; d[2] /= len;
    const r = COL.raycast(a, d, len - 0.05);
    return !r.hit;
  };

  /**
   * AABB 实体移动（分轴 + 台阶）
   * @param pos 脚下位置 [x,y,z]
   * @param vel 速度
   * @param half 水平半宽
   * @param height 身高
   * @param stepHeight 可跨越高度
   */
  const _hits = [];
  COL.move = function (pos, vel, half, height, stepHeight) {
    const out = { onGround: false, hitWall: false, hitCeil: false, groundY: 0 };
    stepHeight = stepHeight === undefined ? 0.45 : stepHeight;

    // 水平移动分步（避免穿墙）
    const dx = vel[0] * _dt, dz = vel[2] * _dt;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.22));
    for (let s = 0; s < steps; s++) {
      moveAxis(pos, 0, dx / steps, half, height, stepHeight);
      moveAxis(pos, 2, dz / steps, half, height, stepHeight);
    }

    // 垂直
    const dy = vel[1] * _dt;
    pos[1] += dy;
    _hits.length = 0;
    COL.overlap(
      [pos[0] - half, pos[1], pos[2] - half],
      [pos[0] + half, pos[1] + height, pos[2] + half], _hits);
    if (_hits.length) {
      if (dy <= 0) {
        let top = -Infinity;
        for (const b of _hits) if (b.max[1] > top) top = b.max[1];
        pos[1] = top;
        out.onGround = true;
        out.groundY = top;
        vel[1] = 0;
      } else {
        let bot = Infinity;
        for (const b of _hits) if (b.min[1] < bot) bot = b.min[1];
        pos[1] = bot - height - 0.001;
        out.hitCeil = true;
        vel[1] = 0;
      }
    }
    return out;
  };

  let _dt = 1 / 60;

  COL.setDelta = function (dt) { _dt = dt; };

  function moveAxis(pos, axis, delta, half, height, stepHeight) {
    if (delta === 0) return;
    const before = pos[axis];
    pos[axis] += delta;
    _hits.length = 0;
    COL.overlap(
      [pos[0] - half, pos[1], pos[2] - half],
      [pos[0] + half, pos[1] + height, pos[2] + half], _hits);
    if (!_hits.length) return;

    let blocked = false;
    let stepTo = null;
    for (const b of _hits) {
      const top = b.max[1];
      const rise = top - pos[1];
      // 可跨越的矮台阶 → 抬升
      if (rise > 0 && rise <= stepHeight && top > (stepTo === null ? -1e9 : stepTo)) {
        // 需要头顶空间
        const testMin = [pos[0] - half, top, pos[2] - half];
        const testMax = [pos[0] + half, top + height, pos[2] + half];
        const tmp = [];
        COL.overlap(testMin, testMax, tmp);
        let blockedUp = false;
        for (const o of tmp) if (o.max[1] > top + 0.05) blockedUp = true;
        if (!blockedUp) { stepTo = top; continue; }
      }
      blocked = true;
    }
    if (stepTo !== null) {
      pos[1] = stepTo;
      return;
    }
    if (blocked) {
      // 回退并贴墙
      pos[axis] = before;
      // 沿轴分离
      const min = [pos[0] - half, pos[1], pos[2] - half];
      const max = [pos[0] + half, pos[1] + height, pos[2] + half];
      _hits.length = 0;
      COL.overlap(min, max, _hits);
      let limit = delta > 0 ? Infinity : -Infinity;
      for (const b of _hits) {
        if (axis === 0) {
          if (delta > 0) limit = Math.min(limit, b.min[0] - half - 0.001);
          else limit = Math.max(limit, b.max[0] + half + 0.001);
        } else {
          if (delta > 0) limit = Math.min(limit, b.min[2] - half - 0.001);
          else limit = Math.max(limit, b.max[2] + half + 0.001);
        }
      }
      if (limit !== Infinity && limit !== -Infinity) pos[axis] = limit;
    }
  }

  global.COL = COL;
})(window);
