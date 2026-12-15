/* ============================================================
   maps.js — 地图数据（离线内置，无需外部资源）
   全局命名空间: MAPS
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- 关卡构建器 ---------- */
  function B() { this.boxes = []; }
  B.prototype.box = function (cx, cy, cz, w, h, d, layer, opts) {
    const o = Object.assign({ p: [cx, cy, cz], s: [w, h, d], layer: layer }, opts || {});
    this.boxes.push(o);
    return o;
  };
  /** 轴对齐墙段：沿 X 或 Z 自动判断 */
  B.prototype.wall = function (x0, z0, x1, z1, h, layer, thick, y) {
    thick = thick || 1; y = y || 0;
    if (Math.abs(x1 - x0) >= Math.abs(z1 - z0)) {
      return this.box((x0 + x1) / 2, y + h / 2, z0, Math.abs(x1 - x0), h, thick, layer);
    }
    return this.box(x0, y + h / 2, (z0 + z1) / 2, thick, h, Math.abs(z1 - z0), layer);
  };
  /** 地面板（顶面 y=0） */
  B.prototype.floor = function (cx, cz, w, d, layer, y) {
    y = y || 0;
    return this.box(cx, y - 0.5, cz, w, 1, d, layer);
  };
  /** 平台（底面 y=0） */
  B.prototype.platform = function (cx, cz, w, d, h, layer) {
    return this.box(cx, h / 2, cz, w, h, d, layer);
  };
  /**
   * 台阶：贴着平台边缘向"外侧"铺开
   * @param ex,ez  平台边缘点
   * @param dirX,dirZ 指向远离平台的方向
   * 最高一级紧贴平台，往外逐级降低
   */
  B.prototype.stepsTo = function (ex, ez, dirX, dirZ, steps, rise, run, layer, width) {
    const w = width || 3;
    for (let i = 0; i < steps; i++) {
      const h = rise * (steps - i);
      const off = run * (i + 0.5);
      const cx = ex + dirX * off;
      const cz = ez + dirZ * off;
      this.box(cx, h / 2, cz, dirX ? run : w, h, dirZ ? run : w, layer);
    }
  };
  /** 地面贴花（非碰撞） */
  B.prototype.decal = function (cx, cz, w, d, layer, y, opts) {
    const o = Object.assign({ solid: false }, opts || {});
    // 顶面贴花的 UV 基准：让纹理从贴花的 (cx - w/2, cz - d/2) 开始平铺，
    // 这样 uvScale = 贴花尺寸时，整张贴图恰好铺满一次（单个 A/B 标识 + 范围框）。
    if (o.uvScale && o.uvOff === undefined) {
      o.uvOff = [cx - w / 2, cz - d / 2];
    }
    return this.box(cx, (y || 0.02), cz, w, 0.04, d, layer, o);
  };

  /**
   * 楼板（带矩形洞口）。
   * @param x0,x1,z0,z1 楼板外沿
   * @param y   踏面高度（楼板厚 0.4，占据 y-0.4 ~ y）
   * @param holes 洞口数组 [[x0,x1,z0,z1], ...]
   */
  B.prototype.deck = function (x0, x1, z0, z1, y, holes, layer) {
    const th = 0.4;
    const L = layer || 'concrete';
    const hs = holes || [];
    const xs = [x0, x1], zs = [z0, z1];
    for (const h of hs) {
      xs.push(Math.max(x0, Math.min(x1, h[0])), Math.max(x0, Math.min(x1, h[1])));
      zs.push(Math.max(z0, Math.min(z1, h[2])), Math.max(z0, Math.min(z1, h[3])));
    }
    xs.sort((a, b) => a - b); zs.sort((a, b) => a - b);
    const ux = [], uz = [];
    for (const v of xs) if (!ux.length || v - ux[ux.length - 1] > 1e-4) ux.push(v);
    for (const v of zs) if (!uz.length || v - uz[uz.length - 1] > 1e-4) uz.push(v);
    for (let zi = 0; zi < uz.length - 1; zi++) {
      let start = null;
      for (let xi = 0; xi < ux.length - 1; xi++) {
        const cx = (ux[xi] + ux[xi + 1]) / 2;
        const cz = (uz[zi] + uz[zi + 1]) / 2;
        const hole = hs.some(h => cx > h[0] && cx < h[1] && cz > h[2] && cz < h[3]);
        if (!hole && start === null) start = ux[xi];
        if (hole && start !== null) {
          this.box((start + ux[xi]) / 2, y - th / 2, cz,
            ux[xi] - start, th, uz[zi + 1] - uz[zi], L);
          start = null;
        }
      }
      if (start !== null) {
        const xe = ux[ux.length - 1];
        this.box((start + xe) / 2, y - th / 2, (uz[zi] + uz[zi + 1]) / 2,
          xe - start, th, uz[zi + 1] - uz[zi], L);
      }
    }
  };

  /**
   * 楼层间楼梯：从 (x0,z0) 的踏面高度 y0 起，沿 ±X/±Z 方向升到 y1。
   * 每级升 ≤0.40m，踏面宽 W（默认 1.8）。两侧实心扶手从 y0 立到 y1+1.1；
   * 低端再加一道横栏，封住上层楼板洞口的低端（高端出口敞开）。
   * 与 ladderRun 的区别：ladderRun 从地面 y=0 实心起，跨楼层必须用本函数。
   */
  B.prototype.stairFlight = function (x0, z0, dirX, dirZ, y0, y1, w, layer) {
    const L = layer || 'scaffold';
    const rise = y1 - y0;
    const n = Math.max(3, Math.ceil(Math.abs(rise) / 0.40));
    const run = 0.45;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    const W = w || 1.8;
    const stepRise = rise / n;
    for (let i = 0; i < n; i++) {
      const top = y0 + stepRise * (i + 1);
      const cx = x0 + dxs * run * (i + 0.5);
      const cz = z0 + dzs * run * (i + 0.5);
      this.box(cx, (y0 + top) / 2, cz, dxs ? run : W, top - y0, dzs ? run : W, L);
    }
    const len = run * n;
    const midX = x0 + dxs * len / 2, midZ = z0 + dzs * len / 2;
    const off = W / 2 + 0.07;
    // 楼梯井围栏做到上层地面以上 2.6m：
    //   1.1m 的护栏挡不住视线——从楼梯中段（y=2.4，眼高 3.9）能看到二层地板上的路点
    //   （眼高 5.1），路点图会连出「楼梯中段→二层地板」的假边，Bot 沿直线走会先掉下楼梯，
    //   再对着地板底面顶（塔楼实测包匪在楼梯上来回震荡）。围到 2.6m 以上，假视线全被挡掉。
    const railTop = 2.6;
    const railH = (y1 - y0) + railTop;
    const railY = (y0 + y1 + railTop) / 2;
    for (const s of [-1, 1]) {
      if (dxs) this.box(midX, railY, midZ + s * off, len, railH, 0.14, L);
      else this.box(midX + s * off, railY, midZ, 0.14, railH, len, L);
    }
    if (dxs) this.box(x0, y1 + railTop / 2, z0, 0.16, railTop, W + 0.28, L);
    else this.box(x0, y1 + railTop / 2, z0, W + 0.28, railTop, 0.16, L);
  };

  /* ============================================================
     主题装饰构件
     ------------------------------------------------------------
     渲染器只有立方体实例 + 面片精灵，没有球体与圆柱。所有"圆弧"
     都用多层递缩的方块叠出来（低多边形 / 体素风格的常见做法）：
     层数给够时轮廓足够圆，而且和场景里其他方块掩体是同一套语言。
     ============================================================ */

  /** 半球穹顶：从 baseY 起向上叠 layers 层，每层半径按 √(1-t²) 收缩 */
  B.prototype.dome = function (cx, cz, radius, baseY, height, layer, layers) {
    const N = layers || 7;
    for (let i = 0; i < N; i++) {
      const t = (i + 0.55) / N;
      const r = radius * Math.sqrt(Math.max(0.03, 1 - t * t));
      const y = baseY + height * (i / N);
      this.box(cx, y + height / (2 * N), cz, r * 2, height / N, r * 2, layer || 'gold_dome');
    }
    // 顶上的小尖顶
    this.box(cx, baseY + height + 0.35, cz, 0.22, 0.9, 0.22, 'gold_dome');
  };

  /** 宣礼塔：细高塔身 + 两道挑檐 + 顶球 */
  B.prototype.minaret = function (cx, cz, w, h, layer) {
    const L = layer || 'sandstone';
    this.box(cx, h / 2, cz, w, h, w, L);
    // 两道环状挑檐（比塔身宽一圈）
    this.box(cx, h * 0.42, cz, w * 1.35, 0.30, w * 1.35, 'marble');
    this.box(cx, h * 0.74, cz, w * 1.30, 0.30, w * 1.30, 'marble');
    // 顶部敞廊 + 小穹顶
    this.box(cx, h + 0.45, cz, w * 1.15, 0.9, w * 1.15, 'islam_tile');
    this.dome(cx, cz, w * 0.85, h + 0.9, w * 1.1, 'gold_dome', 5);
  };

  /** 尖拱门：两侧墩柱 + 上方逐级内收的拱券（沿 Z 或 X 方向） */
  B.prototype.archGate = function (cx, cz, span, height, thick, alongX, layer) {
    const L = layer || 'islam_tile';
    const pier = 0.9;
    const hw = span / 2;
    if (alongX) {
      this.box(cx - hw + pier / 2, height / 2, cz, pier, height, thick, L);
      this.box(cx + hw - pier / 2, height / 2, cz, pier, height, thick, L);
      // 拱券：4 级内收
      let inner = span - pier * 2;
      for (let i = 0; i < 4; i++) {
        const w = inner * (1 - i * 0.22);
        this.box(cx, height + 0.30 + i * 0.55, cz, Math.max(0.5, w), 0.55, thick, L);
      }
    } else {
      this.box(cx, height / 2, cz - hw + pier / 2, thick, height, pier, L);
      this.box(cx, height / 2, cz + hw - pier / 2, thick, height, pier, L);
      let inner = span - pier * 2;
      for (let i = 0; i < 4; i++) {
        const d = inner * (1 - i * 0.22);
        this.box(cx, height + 0.30 + i * 0.55, cz, thick, 0.55, Math.max(0.5, d), L);
      }
    }
  };

  /** 干谷岩壁：锯齿状砂岩柱，纯装饰不挡人 */
  B.prototype.canyon = function (cx, cz, w, d, h, seed) {
    const r = RND.make(seed || 7);
    const n = Math.max(2, Math.round(w / 3));
    for (let i = 0; i < n; i++) {
      const x = cx - w / 2 + (i + 0.5) * (w / n) + (r() - 0.5) * 0.8;
      const hh = h * (0.55 + r() * 0.75);
      const ww = (w / n) * (0.9 + r() * 0.6);
      const dd = d * (0.75 + r() * 0.5);
      this.box(x, hh / 2, cz + (r() - 0.5) * d * 0.35, ww, hh, dd, 'sandstone');
      // 顶部风化的小尖块
      if (r() < 0.5) this.box(x, hh + 0.4, cz, ww * 0.5, 0.9, dd * 0.5, 'sandstone');
    }
  };

  /** 巨大树木：树干（有碰撞）+ 3 层树冠 + 板根 */
  B.prototype.tree = function (cx, cz, trunkW, h, seed) {
    const r = RND.make(seed || 11);
    this.box(cx, h / 2, cz, trunkW, h, trunkW, 'bark');
    // 板根：四个方向的楔形
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4;
      const rx = Math.cos(a), rz = Math.sin(a);
      this.box(cx + rx * trunkW * 0.85, 0.55, cz + rz * trunkW * 0.85,
        trunkW * 1.05, 1.1, trunkW * 1.05, 'bark');
    }
    // 树冠：三层错开缩小的叶团
    const crowns = [
      { y: h * 0.78, r: trunkW * 2.9 },
      { y: h * 0.90, r: trunkW * 2.1 },
      { y: h * 1.00, r: trunkW * 1.3 }
    ];
    for (const c of crowns) {
      for (let k = 0; k < 3; k++) {
        const a = r() * 6.28, rad = c.r * 0.42 * r();
        this.box(cx + Math.cos(a) * rad, c.y + (r() - 0.5) * 0.8, cz + Math.sin(a) * rad,
          c.r * (0.85 + r() * 0.4), c.r * 0.55, c.r * (0.85 + r() * 0.4), 'leaf', { solid: false });
      }
    }
  };

  /** 藤蔓帘：从 yTop 垂到地面附近，纯装饰 */
  B.prototype.vines = function (cx, cz, w, yTop, len, seed) {
    const r = RND.make(seed || 13);
    const n = Math.max(2, Math.round(w / 0.55));
    for (let i = 0; i < n; i++) {
      const x = cx - w / 2 + (i + 0.5) * (w / n);
      const l = len * (0.55 + r() * 0.6);
      this.box(x, yTop - l / 2, cz + (r() - 0.5) * 0.3,
        0.16 + r() * 0.14, l, 0.16, 'vine', { solid: false });
    }
  };

  /** 检修梯：把一段陡台阶画成梯子（有碰撞，Bot 能爬上去） */
  B.prototype.ladder = function (cx, cz, baseY, topY, alongX, layer) {
    const L = layer || 'scaffold';
    const rise = topY - baseY;
    const n = Math.max(3, Math.ceil(rise / 0.42));
    for (let i = 0; i < n; i++) {
      const y = baseY + rise * (i + 0.6) / n;
      if (alongX) this.box(cx, y, cz, 0.85, rise / n * 0.8, 0.34, L);
      else this.box(cx, y, cz, 0.34, rise / n * 0.8, 0.85, L);
    }
  };

  /**
   * 缓坡道（实心堤道）。
   *
   * ⚠️ 不要用 stepsTo 做「上楼」：stepsTo 每级都是一根从地面通到踏面的**实心方块**，
   *    侧壁等于一堵几米高的墙。Bot 只要不是正对着轴线走，就会顶在楼梯侧面拼命
   *    往前推 —— 这就是「Bot 被楼梯卡住」的真正原因（导航连线是对的，卡的是物理）。
   *    这里每级只升 0.22m（远低于 stepHeight 0.46），物理上等于地面在缓缓抬起，
   *    从任何角度走上去都不会撞到台阶侧面；导航采样每 0.3m 最多跨一级 → 判据也过。
   *
   * @param x0,z0   坡底起点
   * @param dirX,dirZ 指向坡顶的单位方向（只会用符号，长度靠 len）
   * @param len     水平长度
   * @param w       宽度
   * @param y0,y1   坡底 / 坡顶的**踏面**高度
   */
  B.prototype.rampTo = function (x0, z0, dirX, dirZ, len, w, y0, y1, layer) {
    const rise = y1 - y0;
    const n = Math.max(2, Math.ceil(Math.abs(rise) / 0.22));
    const run = len / n;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    for (let i = 0; i < n; i++) {
      const top = y0 + rise * (i + 1) / n;
      const cx = x0 + dxs * run * (i + 0.5);
      const cz = z0 + dzs * run * (i + 0.5);
      if (top >= 0) {
        this.box(cx, top / 2, cz, dxs ? run * 1.02 : w, Math.max(0.22, top), dzs ? run * 1.02 : w, layer);
      } else {
        // 负高度（往河床里降）时方块要往下沉，不能从 0 起
        this.box(cx, top - 0.3, cz, dxs ? run * 1.02 : w, 0.6, dzs ? run * 1.02 : w, layer);
      }
    }
  };

  /**
   * 检修梯 / 陡梯道：0.4m 一级、0.45m 一踏，外观像工地的钢梯，
   * 物理上仍然是「踏步 ≤ stepHeight」的楼梯，Bot 能正常上下（不需要跳）。
   * 单级 0.4 + 踏面 0.45 的组合刚好卡在导航判据内：
   *   采样间距 0.3m 不可能跨过两级 → 单次高差 0.4 < 0.48（STEP_TOL）。
   */
  B.prototype.ladderRun = function (x0, z0, dirX, dirZ, y0, y1, w, layer) {
    const L = layer || 'scaffold';
    const rise = y1 - y0;
    const n = Math.max(3, Math.ceil(Math.abs(rise) / 0.40));
    const run = 0.45;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    const W = w || 1.7;
    for (let i = 0; i < n; i++) {
      const top = y0 + rise * (i + 1) / n;
      const cx = x0 + dxs * run * (i + 0.5);
      const cz = z0 + dzs * run * (i + 0.5);
      this.box(cx, top / 2, cz, dxs ? run : W, Math.max(0.2, top), dzs ? run : W, L);
    }
    // 两侧立杆：只是扶手，不影响通行
    const midX = x0 + dxs * run * n * 0.5;
    const midZ = z0 + dzs * run * n * 0.5;
    const halfW = (W / 2) + 0.12;
    for (const s of [-1, 1]) {
      if (dxs) this.box(midX, (y0 + y1) / 2 + 0.55, midZ + s * halfW, run * n, 1.1, 0.12, L);
      else this.box(midX + s * halfW, (y0 + y1) / 2 + 0.55, midZ, 0.12, 1.1, run * n, L);
    }
    return n * run;
  };

  /**
   * 吊桥：两条主索 + 逐块桥板 + 侧向吊索，纯木/藤材质。
   * 桥板之间留 4cm 缝（视觉上是吊桥，物理上 Bot 也不会掉下去）。
   */
  B.prototype.ropeBridge = function (x0, z0, x1, z1, y, w, layer) {
    const L = layer || 'plank';
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const ux = dx / len, uz = dz / len;
    const n = Math.max(3, Math.round(len / 1.05));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      // 轻微的中间下垂，桥看起来才是「吊」着的
      const sag = Math.sin(t * Math.PI) * 0.30;
      const cx = x0 + dx * t, cz = z0 + dz * t;
      const bw = ux ? len / n - 0.06 : w;
      const bd = uz ? len / n - 0.06 : w;
      this.box(cx, y - sag, cz, bw, 0.14, bd, L);
    }
    // 两侧扶手索 + 立柱
    for (const s of [-1, 1]) {
      const ox = uz * s * (w / 2), oz = -ux * s * (w / 2);
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const sag = Math.sin(t * Math.PI) * 0.30;
        this.box(x0 + dx * t + ox, y - sag + 0.55, z0 + dz * t + oz, 0.10, 1.1, 0.10, L, { solid: false });
      }
      this.box(x0 + dx * 0.5 + ox, y + 0.55 - 0.30, z0 + dz * 0.5 + oz,
        ux ? len : 0.10, 0.10, uz ? len : 0.10, L, { solid: false });
    }
  };

  /** 通风管：沿某一轴铺一截方管（可走进管内） */
  B.prototype.ductRun = function (cx, cy, cz, len, size, alongX, layer) {
    const L = layer || 'duct';
    const half = size / 2;
    if (alongX) {
      this.box(cx, cy + half, cz, len, 0.18, size, L);                 // 顶
      this.box(cx, cy - 0.02, cz, len, 0.14, size, L);                 // 底
      this.box(cx, cy + half, cz - half + 0.08, len, size, 0.16, L);   // 侧
      this.box(cx, cy + half, cz + half - 0.08, len, size, 0.16, L);
    } else {
      this.box(cx, cy + half, cz, size, 0.18, len, L);
      this.box(cx, cy - 0.02, cz, size, 0.14, len, L);
      this.box(cx - half + 0.08, cy + half, cz, 0.16, size, len, L);
      this.box(cx + half - 0.08, cy + half, cz, 0.16, size, len, L);
    }
  };

  /** 雪堆：低矮的圆滑雪丘（装饰，不挡人） */
  B.prototype.snowDrift = function (cx, cz, w, h, seed) {
    const r = RND.make(seed || 17);
    for (let i = 0; i < 3; i++) {
      this.box(cx + (r() - 0.5) * w * 0.5, h * (0.5 + i * 0.35),
        cz + (r() - 0.5) * w * 0.5,
        w * (1 - i * 0.26), h * (0.9 - i * 0.2), w * (0.9 - i * 0.24),
        'snow', { solid: false });
    }
  };

  /** 冰柱：从 yTop 向下垂的锥形 */
  B.prototype.icicles = function (cx, cz, w, yTop, len, seed) {
    const r = RND.make(seed || 19);
    const n = Math.max(2, Math.round(w / 0.8));
    for (let i = 0; i < n; i++) {
      const x = cx - w / 2 + (i + 0.5) * (w / n);
      const l = len * (0.4 + r() * 0.8);
      const bw = 0.12 + r() * 0.22;
      this.box(x, yTop - l * 0.3, cz, bw, l * 0.6, bw, 'ice_wall');
      this.box(x, yTop - l * 0.72, cz, bw * 0.6, l * 0.5, bw * 0.6, 'ice_wall');
    }
  };

  /* ============================================================
     路点辅助：为 rampTo / ladderRun 生成高度精确的中继路点
     ------------------------------------------------------------
     rampTo 每级升高 ≤0.22m，但「从脚下高度到几米外高台」的直线边
     会被 NAV.walkable 判成不可走；所以坡道上必须按踏面中心补点。
     ladderRun 由于单级 0.4m 台阶，也按两级一补点。
     ============================================================ */
  function wpRamp(wp, x0, z0, dirX, dirZ, len, y0, y1) {
    const rise = y1 - y0;
    const n = Math.max(2, Math.ceil(Math.abs(rise) / 0.22));
    const run = len / n;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    const step = Math.abs(rise) / n;
    const stride = Math.max(1, Math.floor(0.42 / step));
    const idx = [];
    for (let i = stride - 1; i < n; i += stride) idx.push(i);
    if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
    for (const i of idx) {
      let top = y0 + rise * (i + 1) / n;
      // 与 rampTo 的箱体保持一致：0<顶面<0.22 时箱体高被垫到 0.22，顶面 = top/2+0.11
      if (top > 0 && top < 0.22) top = top / 2 + 0.11;
      wp.push([x0 + dxs * run * (i + 0.5), top, z0 + dzs * run * (i + 0.5)]);
    }
  }
  function wpLadder(wp, x0, z0, dirX, dirZ, y0, y1) {
    const rise = y1 - y0;
    const n = Math.max(3, Math.ceil(Math.abs(rise) / 0.40));
    const run = 0.45;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    const last = n - 1;
    for (let i = 1; i < n; i += 2) {
      let top = y0 + rise * (i + 1) / n;
      if (top > 0 && top < 0.2) top = top / 2 + 0.1;
      wp.push([x0 + dxs * run * (i + 0.5), top, z0 + dzs * run * (i + 0.5)]);
    }
    if ((last - 1) % 2 !== 0) {
      let top = y1;
      if (top > 0 && top < 0.2) top = top / 2 + 0.1;
      wp.push([x0 + dxs * run * (last + 0.5), top, z0 + dzs * run * (last + 0.5)]);
    }
  }

  /**
   * 楼层间楼梯（stairFlight）的路点。
   * ⚠️ 路点必须放在**踏面靠低端**的位置（along = run*i + 0.01），不能放踏面中心：
   *    身体盒前沿 +0.42m 会碰到上一级台阶的立面，standable 判定失败后路点会被
   *    snapToOpen 挪走（skyline 实测 29 个路点被挪）。同时补顶步与出口落点。
   */
  function wpStair(wp, x0, z0, dirX, dirZ, y0, y1) {
    const rise = y1 - y0;
    const n = Math.max(3, Math.ceil(Math.abs(rise) / 0.40));
    const run = 0.45;
    const dxs = dirX ? Math.sign(dirX) : 0;
    const dzs = dirZ ? Math.sign(dirZ) : 0;
    for (let i = 1; i < n; i += 2) {
      wp.push([x0 + dxs * (run * i + 0.01), y0 + rise * (i + 1) / n,
        z0 + dzs * (run * i + 0.01)]);
    }
    if ((n - 1) % 2 === 0) {
      wp.push([x0 + dxs * (run * (n - 1) + 0.01), y1,
        z0 + dzs * (run * (n - 1) + 0.01)]);
    }
    wp.push([x0 + dxs * (run * n + 0.9), y1, z0 + dzs * (run * n + 0.9)]);
  }

  /* ============================================================
     地图 1：荒漠据点 Dust Rush（v2）
     ------------------------------------------------------------
     68×54。T 在南 z+，CT 在北 z-。
     西巷（A 点）与东巷（B 点）长度对称，中路是带高台与尖拱的中央广场。
     北侧有一道横贯中路的城垛墙（CT 需从两侧绕入），也保证出生点互不可见。
     中路 x=0 的南北直道保持通畅（旧版测试与枪线习惯）。
     ============================================================ */
  function buildDustRush() {
    const b = new B();
    const wp = [];
    b.floor(0, 0, 68, 54, 'dune_sand');
    b.wall(-33, -26, 33, -26, 7, 'sandstone');
    b.wall(-33, 26, 33, 26, 7, 'sandstone');
    b.wall(-33, -26, -33, 26, 7, 'sandstone');
    b.wall(33, -26, 33, 26, 7, 'sandstone');

    // ---- T 侧集市铺面 / CT 侧要塞 ----
    b.box(-18, 2.0, 21.5, 7, 4.0, 8, 'sand_wall');
    b.box(19, 2.2, 22, 8, 4.4, 7, 'sandstone');
    b.box(-22, 2.2, -21, 8, 4.4, 8, 'sandstone');
    b.box(22, 2.0, -22, 9, 4.0, 6, 'sand_wall');

    // ---- CT-中路隔墙：城垛 + 两端塔楼 ----
    b.wall(-12, -17, 12, -17, 5.5, 'sand_wall', 1.0);
    b.box(-12.4, 3.2, -17, 2.4, 6.4, 2.6, 'sandstone');
    b.box(12.4, 3.2, -17, 2.4, 6.4, 2.6, 'sandstone');
    for (let i = -3; i <= 3; i++) b.box(i * 3.1, 5.9, -17, 1.4, 0.8, 1.1, 'sandstone');

    // ---- 中路两侧的铺面（夹出中路与侧巷的层次）----
    b.box(-12, 2.4, 3, 4, 4.8, 9, 'sand_wall');
    b.box(12, 2.0, -9.5, 4, 4.0, 5, 'sandstone');
    // A/B 北侧长屋（给 CT 回防路线留出掩体）
    b.box(-24, 2.0, -15, 10, 4.0, 4, 'sand_wall');
    b.box(26, 2.2, -15, 9, 4.4, 4, 'sandstone');

    // ---- A 点（西北，地面 y=0）----
    b.box(-26, 0.8, -5, 2.4, 1.6, 2.4, 'crate');
    b.box(-26.4, 2.2, -4.6, 1.6, 1.2, 1.6, 'crate');
    b.box(-20, 0.75, -11, 5, 1.5, 1.0, 'islam_tile');
    b.box(-13.5, 0.75, -7, 1.0, 1.5, 4.0, 'sand_wall');
    b.box(-23, 1.6, 0.5, 1.4, 3.2, 1.4, 'sandstone');
    b.archGate(-20, 2.5, 8, 4.2, 0.8, true, 'islam_tile');
    b.decal(-20, -6, 11, 11, 'site_a', 0.02, { uvScale: 11 });

    // ---- B 点（东北，地面 y=0）----
    b.box(26.9, 0.8, -4.2, 2.4, 1.6, 2.4, 'crate');
    b.box(26.9, 2.2, -4.2, 1.6, 1.2, 1.6, 'crate');
    b.box(20, 0.75, -11, 5, 1.5, 1.0, 'sandstone');
    b.box(15, 0.75, -7, 1.0, 1.5, 4.0, 'islam_tile');
    b.box(23, 1.6, 0.5, 1.4, 3.2, 1.4, 'sandstone');
    b.archGate(20, 2.5, 8, 4.2, 0.8, true, 'sandstone');
    b.decal(20, -6, 11, 11, 'site_b', 0.02, { uvScale: 11 });

    // ---- 中路：西侧石砌高台（+1.0m 平台 / 缓坡）+ 东侧低墙箱堆 ----
    b.box(-7, 0.5, 3.5, 6, 1.0, 8, 'sandstone');
    b.rampTo(-7, 10.5, 0, -1, 3.0, 4, 0, 1.0, 'sandstone');
    b.box(-9, 1.6, 1, 1.6, 1.2, 1.6, 'crate');
    b.box(5.5, 0.75, 6, 1.0, 1.5, 5.0, 'sand_wall');
    b.box(6.2, 0.7, 0, 2.0, 1.4, 2.0, 'crate');
    b.box(4.8, 0.6, -8, 2.2, 1.2, 2.2, 'crate');
    b.box(-5, 0.7, -6, 2.4, 1.4, 3.0, 'islam_tile');
    b.box(-4.6, 0.6, 13.2, 2.0, 1.2, 2.0, 'crate');
    b.box(4.6, 0.6, 13.2, 2.2, 1.2, 2.2, 'crate');
    b.box(-5, 0.7, -13, 2.0, 1.4, 2.0, 'crate');
    b.archGate(0, 16, 12.5, 4.4, 0.8, true, 'islam_tile');
    b.decal(0, -5, 8, 8, 'islam_tile', 0.02, { uvScale: 8 });

    // ---- 装饰：穹顶 / 宣礼塔 / 干谷岩壁 / 沙丘 ----
    b.dome(-22, -21, 2.6, 4.4, 2.4, 'gold_dome', 6);
    b.dome(-18, 21.5, 2.2, 4.0, 2.0, 'gold_dome', 5);
    b.minaret(-30.8, 23.8, 2.0, 13, 'sandstone');
    b.minaret(30.2, -23.6, 2.0, 14, 'sandstone');
    b.canyon(0, -32, 62, 6, 11, 101);
    b.canyon(0, 32, 62, 6, 9, 103);
    b.canyon(-39, 0, 6, 50, 12, 107);
    b.canyon(39, 0, 6, 50, 10, 109);
    const dunes = [[-28, 11], [28, 12], [-13, 21], [13, 20], [-28, -2], [27, -7], [0, 21]];
    for (let i = 0; i < dunes.length; i++) {
      const d = dunes[i];
      b.box(d[0], 0.14, d[1], 5.5, 0.28, 4.5, 'dune_sand', { solid: false });
      b.box(d[0] + 0.5, 0.32, d[1] - 0.4, 3.6, 0.24, 3.0, 'dune_sand', { solid: false });
    }

    // ---- 路点 ----
    wp.push(
      // T 出生区
      [-10, 23.5], [-4, 24.5], [0, 23.5], [4, 24.5], [10, 23.5],
      [-8, 19], [0, 19.5], [8, 19], [-11, 16.5], [11, 16.5], [0, 16.8],
      // 西侧通道 → A
      [-15.5, 15.5], [-21, 15.5], [-25.5, 13], [-26.5, 8], [-25, 3.5], [-27, -2], [-26, -8.5], [-26, -12],
      [-20, 5.5], [-20, 2.5], [-20, -1.5], [-20, -6], [-20, -9.5], [-24, -7.5], [-16.5, -5], [-24, -2], [-16.5, -9],
      [-15.5, -12.5], [-16, -15.5], [-16, -18.8], [-16, -21.5],
      // CT 出生区
      [-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5], [0, -20.5], [-8, -20.5], [8, -20.5],
      // 东侧通道 → B
      [15.5, -21.5], [15.5, -18.5], [15.5, -14.5], [15.5, -10.5], [17.5, -7.5], [19, -2.5], [20, 5], [24.5, 5], [26, 0.5], [27.5, -2], [26, -9], [20, -9.5], [26, -12], [20, -14.5], [20, 4],
      // 侧巷与中路的连接
      [-12, -6], [-12, -3.5], [-8, -3.5], [-12, -11], [-16.5, -9],
      [8, -10], [12, -5.8], [12, 2.5], [16, 4.5],
      // 中路主轴与两侧
      [0, 13.5], [0, 9], [0, 4], [0, -1], [0, -6], [0, -11], [0, -14.5],
      [3.5, 10.5], [8, 12], [8.6, 5.5], [8.6, 0], [8, -4], [8, -14], [-8, 12], [-7.5, -3], [-8, -11]
    );
    // 西侧高台（y=1.0）以及缓坡中继点
    wp.push([-6.5, 1.0, 2], [-6.5, 1.0, 6], [-7, 0, 11.2]);
    wpRamp(wp, -7, 10.5, 0, -1, 3.0, 0, 1.0);

    return {
      id: 'dust_rush', name: '荒漠据点', tag: 'DUST RUSH', theme: '沙漠 · 集市', bgm: 'desert', weather: 'sand',
      desc: '重做的沙漠集市：中路是带高台与尖拱门的长街，东西两条巷子分别通往 A/B 两个包点，北侧城垛隔墙让 CT 需要从两侧回防。',
      env: {
        sunDir: [0.42, 0.82, 0.38], sunColor: [0.80, 0.68, 0.46],
        ambient: [0.56, 0.49, 0.40], fogColor: [0.88, 0.79, 0.60],
        fogDensity: 0.0140, skyTop: [0.62, 0.545, 0.395], skyBottom: [0.93, 0.85, 0.68]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 24], [-4, 25], [0, 24], [4, 25], [8, 24]],
        CT: [[-8, -24], [-4, -25], [0, -24], [4, -25], [8, -24]]
      },
      sites: [
        { id: 'A', pos: [-20, 0, -6], radius: 5.0 },
        { id: 'B', pos: [20, 0, -6], radius: 5.0 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 2：雨林要塞 Jungle Fort（v2）
     ------------------------------------------------------------
     64×52。一条东西向的河谷（z 6~14，河床 -1.2m）把地图切成南北两岸；
     西桥、中桥、东桥是三条主过河路，另外四段河床各有南北两条缓坡可以下河。
     B 点是东岸高台（y=1.6，木板要塞），A 点是西岸营地；
     北岸是 CT 一侧，南岸是 T 一侧。
     ============================================================ */
  function buildJungleFort() {
    const b = new B();
    const wp = [];
    // 地面：南北两岸 y=0，中间河床 y=-1.2
    b.box(0, -0.6, -10, 64, 1.2, 32, 'moss_floor');
    b.box(0, -0.6, 20, 64, 1.2, 12, 'moss_floor');
    b.floor(0, 10, 64, 8, 'riverbed', -1.2);
    b.decal(0, 10, 64, 8, 'water', -1.13);
    // 外层木栅栏
    b.wall(-32, -26, 32, -26, 7, 'bark');
    b.wall(-32, 26, 32, 26, 7, 'bark');
    b.wall(-32, -26, -32, 26, 7, 'bark');
    b.wall(32, -26, 32, 26, 7, 'bark');

    // ---- CT 侧：石墙隔断 + 两端门楼 + 营房 ----
    b.wall(-10, -17, 10, -17, 5, 'concrete', 1.0);
    b.box(-10.3, 2.8, -17, 1.6, 5.6, 2.0, 'bark');
    b.box(10.3, 2.8, -17, 1.6, 5.6, 2.0, 'bark');
    b.box(-22, 2, -21, 10, 4, 8, 'concrete');
    b.box(23, 2, -22.5, 9, 4, 5, 'concrete');
    // 南岸 T 侧草棚
    b.box(-18, 1.8, 21, 7, 3.6, 7, 'plank');
    b.box(19, 2.0, 22, 7, 4.0, 6, 'concrete');

    // ---- 三座桥（桥面顶 y=0）----
    b.box(-20, -0.15, 10, 6, 0.3, 9.4, 'plank');
    b.box(0, -0.15, 10, 5, 0.3, 9.4, 'plank');
    b.box(18, -0.15, 10, 6, 0.3, 9.4, 'plank');
    b.box(-22, 0.6, 10, 2.0, 1.2, 2.0, 'crate');
    b.box(1.6, 0.5, 8.5, 1.4, 1.0, 1.4, 'crate');
    b.box(19.8, 0.6, 9, 1.8, 1.2, 1.8, 'crate');

    // ---- 河床缓坡（四段河床各两条）----
    const RR = [
      [-28.5, 6.0, 0, 1], [-26.5, 14.0, 0, -1],
      [-13.5, 6.0, 0, 1], [-6.5, 14.0, 0, -1],
      [6.5, 6.0, 0, 1], [11.5, 14.0, 0, -1],
      [24.5, 6.0, 0, 1], [28.5, 14.0, 0, -1]
    ];
    for (const r of RR) b.rampTo(r[0], r[1], r[2], r[3], 2.4, 2.6, 0, -1.2, 'plank');

    // ---- A 点（西岸营地，地面 y=0）----
    b.box(-26, 0.8, -4, 2.4, 1.6, 2.4, 'crate');
    b.box(-25.7, 2.1, -4.4, 1.6, 1.0, 1.6, 'crate');
    b.box(-21, 0.8, -6, 5, 1.6, 1.0, 'concrete');
    b.box(-16.5, 0.8, -1, 1.0, 1.6, 4.0, 'concrete');
    b.decal(-21, 0, 11, 11, 'site_a', 0.02, { uvScale: 11 });

    // ---- B 点：东岸木制高台（y=1.6）+ 两条缓坡 + 西侧陡梯 ----
    b.box(21, 0.8, -6, 14, 1.6, 14, 'plank');
    b.decal(21, -6, 10, 10, 'site_b', 1.62, { uvScale: 10 });
    b.rampTo(18, 4.6, 0, -1, 3.6, 4.0, 0, 1.6, 'plank');
    b.rampTo(24, -16.6, 0, 1, 3.6, 3.0, 0, 1.6, 'plank');
    b.ladderRun(12.2, -8, 1, 0, 0, 1.6, 1.7, 'scaffold');
    b.box(26, 2.35, -10, 2.2, 1.5, 2.2, 'crate');
    b.box(25.7, 3.55, -9.8, 1.4, 0.9, 1.4, 'crate');
    b.box(14.4, 2.1, -3, 0.5, 1.0, 4.0, 'plank');
    b.box(17, 2.1, -12.7, 4.0, 1.0, 0.5, 'plank');
    b.box(18, 2.2, -10.5, 1.8, 1.2, 1.8, 'crate');

    // ---- 北岸中路掩体（x=0 的南北向通道保留）----
    b.box(4, 0.7, -2, 2.0, 1.4, 2.0, 'crate');
    b.box(-5, 0.8, -3, 1.0, 1.6, 4.0, 'concrete');
    b.box(-3, 0.6, 2.5, 1.8, 1.2, 1.8, 'crate');
    b.box(3, 0.8, -10.5, 4.0, 1.6, 0.9, 'concrete');

    // ---- 树木 / 藤蔓 / 装饰 ----
    b.tree(-29.5, 3.5, 1.5, 5.5, 21);
    b.tree(8, 2, 1.5, 5.5, 33);
    b.tree(-26, 20, 1.6, 6, 41);
    b.tree(27.5, 18.5, 1.4, 5.5, 43);
    b.vines(-20, -25.25, 6, 6.5, 3.5, 51);
    b.vines(20, -25.25, 6, 6.5, 3.5, 53);
    b.vines(0, 25.25, 8, 6.5, 3.0, 55);
    b.decal(0, 0, 10, 10, 'moss_floor', 0.02);
    b.decal(-21, 0, 12, 12, 'gravel', 0.03);
    b.decal(21, -6, 12, 12, 'moss_floor', 0.03);

    // ---- 路点 ----
    wp.push(
      // T 出生区
      [-8, 23], [-4, 24], [0, 23], [4, 24], [8, 23],
      [-10, 19], [0, 19.5], [10, 19], [-12, 22], [12, 22],
      // 南岸沿河（桥头 / 缓坡口）
      [-30, 20], [-30, 15.2], [-26.5, 15.2], [-24, 15.2], [-20, 15.2], [-15.5, 15.2], [-11, 15.2], [-6.5, 15.2],
      [0, 15.2], [5, 15.2], [11.5, 15.2], [17.5, 15.2], [24.5, 15.2], [28.5, 15.2], [30, 20],
      // 三座桥面
      [-20, 5.2], [-20, 10], [0, 5.2], [0, 10], [18, 5.2], [18, 10],
      // 北岸：A 区
      [-21, -3], [-21, 2.5], [-26, -1], [-26, 2], [-18, 2], [-18, -2], [-26, -8], [-21, -9],
      [-15.5, -10.5], [-21, -12.5], [-26, -11], [-20, -12.5], [-15.5, -13.5],
      // 北岸：CT 基地与西回廊
      [-13.5, -15.5], [-13.5, -18.5], [-13.5, -21.5],
      [-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5], [0, -21],
      // 北岸：东回廊
      [14, -21.5], [14, -18.5], [14, -15.5], [15, -17.5],
      // 北岸：中路
      [-9, -4], [-9, -8], [-4, -8], [-13.5, -3.5],
      [0, 4.2], [0, 0], [0, -4], [0, -8], [0, -12], [0, -14.5],
      [-8, -15.2], [8, -15.2], [-12, -15.2], [12, -15.2],
      // 北岸：沿河与 B 高台周边
      [5, 4.8], [11, 4.5], [18, 5.4], [21, 5.2], [14.5, 4.8],
      [11.4, -8], [11.3, -4.5], [12, 0], [12, 2.5], [13.5, 4.5], [11.5, -11.5],
      [20, -17.2], [24, -17.6], [29.8, -15], [29.8, -10], [29.8, -5], [29.8, 0], [29.8, 4.5]
    );
    // 河床 y=-1.2 及缓坡中继点
    for (const r of RR) {
      wpRamp(wp, r[0], r[1], r[2], r[3], 2.4, 0, -1.2);
      if (r[3] > 0) {
        wp.push([r[0], 5.0]);
        wp.push([r[0], -1.2, 9.0]);
      } else {
        wp.push([r[0], 15.0]);
        wp.push([r[0], -1.2, 11.0]);
      }
    }
    // B 高台顶面（y=1.6）与两条缓坡、西梯
    wp.push(
      [18, 1.6, 0.5], [18, 4.8], [24, 1.6, -12.4], [24, -17.4],
      [21, 1.6, -6], [21, 1.6, -3], [21, 1.6, -1.8], [25, 1.6, -1.5], [16, 1.6, -2], [16, 1.6, -5],
      [16, 1.6, -9.5], [20.5, 1.6, -10.5], [14.6, 1.6, -8],
      [18, 1.6, 0.5], [18, 5.4]
    );
    wpRamp(wp, 18, 4.6, 0, -1, 3.6, 0, 1.6);
    wpRamp(wp, 24, -16.6, 0, 1, 3.6, 0, 1.6);
    wpLadder(wp, 12.2, -8, 1, 0, 0, 1.6);
    // 修正：台上落点 / 坡底地面点（与缓坡首尾踏面高度匹配）
    wp.push([24, -17.4], [18, 5.4]);

    return {
      id: 'jungle_fort', name: '雨林要塞', tag: 'JUNGLE FORT', theme: '雨林 · 河谷', bgm: 'jungle', weather: 'rain',
      desc: '重做的雨林要塞：一条河谷横贯地图，三座木桥和四段河床缓坡构成多层通道；B 点是东岸木制高台，A 点是西岸密林营地。',
      env: {
        sunDir: [0.28, 0.72, 0.44], sunColor: [0.62, 0.78, 0.56],
        ambient: [0.38, 0.48, 0.38], fogColor: [0.58, 0.72, 0.60],
        fogDensity: 0.0300, skyTop: [0.30, 0.48, 0.40], skyBottom: [0.72, 0.84, 0.70]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 23], [-4, 24], [0, 23], [4, 24], [8, 23]],
        CT: [[-8, -23], [-4, -24], [0, -23], [4, -24], [8, -23]]
      },
      sites: [
        { id: 'A', pos: [-21, 0, 0], radius: 5.0 },
        { id: 'B', pos: [21, 1.6, -6], radius: 5.0 }
      ],
      waypoints: wp
    };
  }


  /* ============================================================
     地图 3：运河货场 Canal Yard（v2）
     ------------------------------------------------------------
     68×54。东侧大半是一整块 28×28 的钢板二层（顶面 y=4.0），
     B 点在钢板正中；A 点在西侧地面货场。
     一层钢板下是带承重柱与集装箱的室内货道，可穿行；
     南侧 5m 宽 T 缓坡、北侧 4m 宽 CT 缓坡、西侧 6m 宽 A↔B 缓坡，
     外加东南 / 西南 / 东北三处陡梯上二层。
     场中 z=7 有一道 20m 宽的砖砌货仓隔墙，把出生点视线完全切断。
     ============================================================ */
  function buildCanalYard() {
    const b = new B();
    const wp = [];
    b.floor(0, 0, 68, 54, 'concrete');
    b.wall(-33, -26, 33, -26, 8, 'concrete');
    b.wall(-33, 26, 33, 26, 8, 'concrete');
    b.wall(-33, -26, -33, 26, 8, 'concrete');
    b.wall(33, -26, 33, 26, 8, 'concrete');

    // ---- 二层大钢板（x[2,30] z[-14,14]，顶面 y=4.0）----
    b.box(16, 3.7, 0, 28, 0.6, 28, 'grate');
    // 承重柱（避开 (17,0,0) 一线）
    const SUPPORTS = [[6, -7], [6, 11], [12, -11], [12, 11], [20, -11], [20, 11], [26.5, -7], [26.5, 7], [29, -12], [29, 12]];
    for (const s of SUPPORTS) b.box(s[0], 1.7, s[1], 0.9, 3.4, 0.9, 'concrete');
    // 货仓隔墙：z=7，x[-10,10]，顶到钢板底面
    b.box(0, 1.7, 7, 20, 3.4, 1.2, 'brick');
    b.box(0, 3.5, 7, 20.4, 0.2, 1.4, 'steel', { solid: false });
    b.box(0, 2.9, 7.65, 18, 0.5, 0.06, 'hazard', { solid: false });

    // ---- 二层 B 点（y=4.0）----
    b.decal(16, 0, 11, 11, 'site_b', 4.02, { uvScale: 11 });
    b.box(25.5, 5.2, -8, 5, 2.4, 2.4, 'accent_ct');
    b.box(25.5, 5.2, 9, 5, 2.4, 2.4, 'accent_t');
    b.box(9, 5.2, 10.5, 5, 2.4, 2.4, 'accent_ct');
    b.box(8, 5.2, -10.5, 4, 2.4, 2.4, 'accent_t');
    b.box(21.5, 4.75, 0, 2.0, 1.5, 2.0, 'crate');
    b.box(11.5, 4.7, -4, 2.0, 1.4, 2.0, 'crate');
    b.box(11.5, 4.7, 4.5, 2.0, 1.4, 2.0, 'crate');
    b.box(16, 4.55, 7.5, 4.0, 1.1, 0.6, 'metal');
    b.box(16, 4.55, -7.5, 4.0, 1.1, 0.6, 'metal');
    b.box(8, 7.5, -4, 1.6, 7, 1.6, 'steel');
    b.box(8.9, 10.9, -4, 3.4, 0.4, 0.5, 'steel', { solid: false });
    b.box(7.8, 11.3, -4, 0.6, 0.5, 0.6, 'hazard', { solid: false });

    // ---- 一层 A 点（西侧地面，y=0）----
    b.decal(-19, 0, 11, 11, 'site_a', 0.02, { uvScale: 11 });
    b.box(-26, 1.3, -7, 2.6, 2.6, 8, 'accent_t');
    b.box(-27, 1.3, 6.5, 2.6, 2.6, 6, 'accent_ct');
    b.box(-19, 0.75, -8, 2.0, 1.5, 2.0, 'crate');
    b.box(-15, 0.6, 4, 2.2, 1.2, 2.2, 'crate');
    b.box(-22.5, 1.2, -1.5, 1.2, 2.4, 1.2, 'metal');
    b.box(-21, 0.65, 5.5, 3.5, 1.3, 0.8, 'concrete');
    b.box(-20, 5.8, 0, 18, 0.4, 0.6, 'steel', { solid: false });
    b.box(-20, 4.2, 0, 0.4, 4.0, 0.4, 'steel', { solid: false });

    // ---- 钢板下的一层货道掩体 ----
    b.box(11, 0.8, -9, 3, 1.6, 3, 'crate');
    b.box(22, 1.25, 9, 5, 2.5, 2.5, 'accent_ct');
    b.box(24, 0.9, -10, 3, 1.8, 2.4, 'metal');

    // ---- 南侧 T 广场 / 北侧 CT 广场 ----
    b.box(-18, 1.3, 21, 7, 2.6, 2.6, 'accent_t');
    b.box(21, 1.3, 21.5, 2.6, 2.6, 8, 'accent_ct');
    b.box(-17, 1.6, -21, 6, 3.2, 4, 'brick');
    b.box(18, 1.3, -21, 5, 2.6, 2.6, 'accent_ct');

    // ---- 上下二层：缓坡 + 陡梯 ----
    b.rampTo(12, 24.0, 0, -1, 10.0, 5, 0, 4.0, 'grate');
    b.rampTo(26, -24.0, 0, 1, 10.0, 4, 0, 4.0, 'grate');
    b.rampTo(2, 0, -1, 0, 10.3, 6, 4.0, 0.2, 'grate');
    b.ladderRun(27, 18.5, 0, -1, 0, 4.0, 1.7, 'scaffold');
    b.ladderRun(5, 18.5, 0, -1, 0, 4.0, 1.7, 'scaffold');
    b.ladderRun(8, -18.5, 0, 1, 0, 4.0, 1.7, 'scaffold');
    // 坡道 / 梯口护栏（非碰撞装饰）
    b.box(12, 1.05, 19, 5.2, 0.14, 0.14, 'steel', { solid: false });
    b.box(26, 1.05, -19, 4.2, 0.14, 0.14, 'steel', { solid: false });

    // ---- 远景 / 装饰 ----
    b.decal(-29.5, -12, 5, 16, 'hazard', 0.02);
    b.decal(17, 0, 26, 2.2, 'hazard', 0.02);
    b.box(31.6, 5.2, 22.5, 1.2, 10.4, 1.2, 'steel');
    b.box(31.6, 10.6, 22.5, 2.0, 0.6, 2.0, 'steel', { solid: false });
    b.box(-31.6, 4.6, -23, 1.4, 9.2, 1.4, 'steel');
    b.box(-31.6, 9.4, -23, 2.2, 0.6, 2.2, 'steel', { solid: false });
    b.decal(-25, 17, 12, 6, 'gravel', 0.02);
    b.decal(25, 18, 10, 6, 'gravel', 0.02);

    // ---- 路点 ----
    wp.push(
      // T 出生区 / 南广场
      [-8, 23.5], [-4, 24.5], [0, 23.5], [4, 24.5], [8, 23.5],
      [-12, 22], [-12, 17], [-17, 16], [-24, 15], [-29, 13.5],
      [-5, 12.5], [-5, 16], [0, 20], [0, 16.5], [5, 16], [17, 16.2], [17, 22],
      [12, 24.75], [18.5, 16.5],
      // 西侧外廊 / A 点（y=0）
      [-30.5, 11], [-30.5, 6], [-30.5, 0], [-30.5, -6], [-30.5, -10], [-30.5, -12],
      [-19, -4.5], [-19, -1], [-19, 3.5], [-25.5, -1], [-16, -9], [-23.5, -9], [-14.5, -0.5], [-14.5, -5], [-14.5, 1.5],
      [-9.3, 0], [-5, -2], [-11, -5], [-11.8, 4.5], [-11.8, 9],
      // CT 出生区 / 北广场 / 西回廊
      [-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5], [0, -20.5], [-8, -20.5], [8, -20.5],
      [-11, -20.5], [-11, -17], [-21, -16], [-26, -16], [-27, -12],
      [17, -23.5], [22, -23.8], [26, -24.75], [29.3, -24.75],
      // 东侧外廊
      [31.2, -20], [31.2, -12], [31.2, -6], [31.2, 0], [31.2, 6], [31.2, 12], [31.2, 17], [31.2, 21],
      // 钢板下一层货道
      [12, 0], [17, 0], [23, 0], [28, 0], [17, -6], [17, 6],
      [5, -12.5], [12, -12.5], [18.5, -12.5], [25.5, -12.5], [18.5, -16.5],
      [5, 12.5], [12, 12.5], [18.5, 12.5], [25.5, 12.5],
      [11, 4], [11, 8]
    );
    // 二层顶面路点（y=4.0）
    wp.push(
      [16, 4, 0], [3.5, 4, 0], [6, 4, 0], [5, 4, -8], [5, 4, 5], [5, 4, 10],
      [10, 4, -7], [10, 4, -1], [9.8, 4, 6], [13, 4, 12.5], [12, 4, 13.2], [26, 4, -13.2],
      [16, 4, 4.5], [16, 4, -4.5], [19.5, 4, 3.5], [19.5, 4, -4.5], [14.5, 4, 0],
      [25, 4, 3.5], [26, 4, -2], [22, 4, -5], [27, 4, 13.4], [5, 4, 13.4], [8, 4, -13.2]
    );
    // 坡道 / 梯子中继点
    wpRamp(wp, 12, 24.0, 0, -1, 10.0, 0, 4.0);
    wpRamp(wp, 26, -24.0, 0, 1, 10.0, 0, 4.0);
    wpRamp(wp, 2, 0, -1, 0, 10.3, 4.0, 0.2);
    wpLadder(wp, 27, 18.5, 0, -1, 0, 4.0);
    wpLadder(wp, 5, 18.5, 0, -1, 0, 4.0);
    wpLadder(wp, 8, -18.5, 0, 1, 0, 4.0);
    wp.push([27, 19.2], [5, 19.2], [8, -19.2]);

    return {
      id: 'canal_yard', name: '运河货场', tag: 'CANAL YARD', theme: '运河 · 货场', bgm: 'canal', weather: 'rain',
      desc: '重做的运河货场：东侧是一整块 28×28 的二层钢板，B 点位于钢板正中，一层货道可从钢板下穿行；A 点在西侧地面集装箱堆场，五条上下通道把两层连成一体。',
      env: {
        sunDir: [0.30, 0.78, 0.34], sunColor: [0.66, 0.70, 0.72],
        ambient: [0.42, 0.46, 0.50], fogColor: [0.62, 0.66, 0.68],
        fogDensity: 0.0260, skyTop: [0.40, 0.46, 0.52], skyBottom: [0.74, 0.78, 0.80]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 23.5], [-4, 24.5], [0, 23.5], [4, 24.5], [8, 23.5]],
        CT: [[-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5]]
      },
      sites: [
        { id: 'A', pos: [-19, 0, 0], radius: 5.2 },
        { id: 'B', pos: [16, 4, 0], radius: 5.5 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 4：冰封禁区 Ice World（v2）
     ------------------------------------------------------------
     68×54 雪原。A/B 两座冰台分踞西南（-25,1.2,-4）与东南偏东（25,1.2,6），
     地图正中是一座 +2.4m 的中央冰台（南北双坡 + 西侧陡梯），
     北侧 CT 侧有一道冰墙隔断（两端绕行），出生点互不可见。
     ============================================================ */
  function buildIceWorld() {
    const b = new B();
    const wp = [];
    b.floor(0, 0, 68, 54, 'snow');
    b.wall(-33, -26, 33, -26, 7, 'ice_wall');
    b.wall(-33, 26, 33, 26, 7, 'ice_wall');
    b.wall(-33, -26, -33, 26, 7, 'ice_wall');
    b.wall(33, -26, 33, 26, 7, 'ice_wall');

    // ---- CT 侧冰墙 + 两端门塔 + 营房 ----
    b.wall(-11, -16, 11, -16, 5, 'ice_wall', 1.0);
    b.box(-11.8, 3, -16, 2.0, 6, 2.2, 'concrete');
    b.box(11.8, 3, -16, 2.0, 6, 2.2, 'concrete');
    b.box(-22, 2, -21, 9, 4, 9, 'ice_wall');
    b.box(22, 2.2, -21.5, 8, 4.4, 8, 'concrete');
    // T 侧雪屋
    b.box(-18, 1.8, 21, 7, 3.6, 7, 'concrete');
    b.box(19, 2.0, 22, 7, 4.0, 6, 'ice_wall');

    // ---- A 点冰台（y=1.2）：x[-30,-20] z[-9,1] ----
    b.box(-25, 0.6, -4, 10, 1.2, 10, 'ice_wall');
    b.decal(-25, -4, 10, 10, 'site_a', 1.22, { uvScale: 10 });
    b.rampTo(-25, 5.2, 0, -1, 4.2, 4.2, 0, 1.2, 'concrete');
    b.rampTo(-28, -13.2, 0, 1, 4.2, 3.8, 0, 1.2, 'concrete');
    b.box(-28.5, 1.95, -6.5, 2.0, 1.5, 2.0, 'crate');
    b.box(-28.5, 3.0, -6.5, 1.4, 0.6, 1.4, 'crate');
    b.box(-22.5, 1.8, -7.5, 0.6, 1.2, 3.0, 'ice_wall');

    // ---- B 点冰台（y=1.2）：x[20,30] z[1,11] ----
    b.box(25, 0.6, 6, 10, 1.2, 10, 'ice_wall');
    b.decal(25, 6, 10, 10, 'site_b', 1.22, { uvScale: 10 });
    b.rampTo(25, -3.2, 0, 1, 4.2, 4.2, 0, 1.2, 'concrete');
    b.rampTo(28, 15.2, 0, -1, 4.2, 3.8, 0, 1.2, 'concrete');
    b.box(28.3, 1.95, 8.5, 2.0, 1.5, 2.0, 'crate');
    b.box(28.3, 3.0, 8.5, 1.4, 0.6, 1.4, 'crate');
    b.box(21.5, 1.8, 3.5, 0.6, 1.2, 3.0, 'ice_wall');

    // ---- 中央冰台（y=2.4）：x[-6,6] z[-5,5] ----
    b.box(0, 1.2, 0, 12, 2.4, 10, 'ice_wall');
    b.rampTo(0, 9.5, 0, -1, 4.5, 4.5, 0, 2.4, 'concrete');
    b.rampTo(0, -9.5, 0, 1, 4.5, 4.5, 0, 2.4, 'concrete');
    b.ladderRun(-8.7, 2.0, 1, 0, 0, 2.4, 1.7, 'ice_wall');
    b.box(-3.8, 3.0, 3.5, 1.6, 1.2, 1.6, 'crate');
    b.box(3.8, 3.1, -3.5, 1.8, 1.4, 1.8, 'ice_wall');

    // ---- 中路 / 北广场地面掩体 ----
    b.box(5.5, 0.6, 8, 2.0, 1.2, 2.0, 'crate');
    b.box(-6, 0.8, 8, 1.0, 1.6, 4.0, 'ice_wall');
    b.box(-8.5, 0.6, -2.5, 2.0, 1.2, 2.0, 'crate');
    b.box(7, 0.6, -4, 2.0, 1.2, 2.0, 'crate');
    b.box(-8, 0.8, -8, 1.0, 1.6, 3.0, 'concrete');
    b.box(4, 0.7, -12, 2.4, 1.4, 2.4, 'crate');
    b.box(-5, 0.8, -12.5, 3.0, 1.6, 0.9, 'ice_wall');

    // ---- 装饰：角楼 / 雪堆 / 冰柱 ----
    b.box(-31.3, 6, 24.2, 2.2, 12, 2.2, 'ice_wall');
    b.box(-31.3, 12.4, 24.2, 2.8, 0.8, 2.8, 'ice_wall', { solid: false });
    b.box(31.3, 6, -24.2, 2.2, 12, 2.2, 'ice_wall');
    b.box(31.3, 12.4, -24.2, 2.8, 0.8, 2.8, 'ice_wall', { solid: false });
    b.snowDrift(-29, 10, 5, 1.4, 61);
    b.snowDrift(28, -8, 5, 1.2, 63);
    b.snowDrift(11, 23, 6, 1.2, 65);
    b.snowDrift(-11, -22, 5, 1.1, 67);
    b.snowDrift(12, -6, 4, 1.0, 69);
    b.snowDrift(-14, 6, 4, 0.9, 71);
    b.icicles(-20, -25.2, 8, 6.4, 1.5, 81);
    b.icicles(16, -25.2, 8, 6.4, 1.4, 83);
    b.icicles(-4, 25.2, 8, 6.4, 1.5, 85);
    b.icicles(24, 25.2, 6, 6.4, 1.3, 87);
    b.icicles(0, -16, 8, 4.9, 1.0, 89);
    b.decal(0, 0, 14, 12, 'hazard', 0.020, { uvScale: 12 });

    // ---- 路点 ----
    wp.push(
      // T 出生区
      [-8, 23.5], [-4, 24.5], [0, 23.5], [4, 24.5], [8, 23.5],
      [-11, 19], [0, 19.5], [11, 19], [-12, 15.5], [12, 15.5],
      // 西侧 / A 外围
      [-16, 15.2], [-24, 16], [-25, 15], [-25, 10], [-25, 5.9],
      [-29, 18], [-29, 22], [-31.2, 4], [-31.2, -3], [-31.2, -12],
      [-30, -14], [-30, -18.5], [-30, -21],
      // CT 出生区 / 西回廊
      [-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5], [0, -20.5], [-8, -20.5], [8, -20.5],
      [-15, -21], [-15, -18], [-15, -14.5],
      // 东回廊
      [15, -21.5], [15, -18.5], [15, -14.5],
      // A 点外围 / 北路
      [-18, -4], [-18, 2], [-19, 6], [-18, -10], [-22, -11], [-20, -14.5],
      [-28, -13.9], [-28, -15.5], [-15, -13.5],
      // 北侧连接 / B 外围
      [-10, -13.5], [0, -13.5], [0, -11.5], [8, -13.8], [15, -13.5], [20, -8], [20, -4], [25, -3.9],
      // 中路地面
      [0, 15.5], [0, 13], [0, 11.5],
      [-9.5, 2], [-10, 6], [-12, 2], [-12, -4], [-10, -6], [-12, -10], [-10, -12],
      [9, 12], [9, 6], [8, 2], [9, -1], [9, -8], [9, -12],
      // 南侧连接 / B 南坡
      [-12, 13], [17, 13], [17, 15.5], [22, 13], [24, 15.5], [28, 15.9],
      [17, 2], [17, 8],
      // 东外廊 / 东北角
      [31.2, 0], [31.2, 4], [31.2, 9], [31.2, 15], [31.2, 16.5],
      [30, -14.5], [29.5, -19], [29.5, -23]
    );
    // 平台顶面路点
    wp.push(
      // A 台（y=1.2）
      [-25, 1.2, -4], [-28, 1.2, -3], [-22, 1.2, -3], [-26, 1.2, -1], [-25, 1.2, 0.2], [-28, 1.2, -8.5],
      // B 台（y=1.2）
      [25, 1.2, 6], [24, 1.2, 3.5], [25, 1.2, 9], [22, 1.2, 6], [28, 1.2, 4], [25, 1.2, 1.8], [28, 1.2, 10.4],
      // 中央冰台（y=2.4）
      [0, 2.4, 4.4], [0, 2.4, 0], [0, 2.4, -4.4], [-3, 2.4, 1], [3, 2.4, -1],
      [3.5, 2.4, 1.5], [-3.5, 2.4, -1.5], [-5.3, 2.4, 2]
    );
    // 坡道 / 梯子中继点
    wpRamp(wp, -25, 5.2, 0, -1, 4.2, 0, 1.2);
    wpRamp(wp, -28, -13.2, 0, 1, 4.2, 0, 1.2);
    wpRamp(wp, 25, -3.2, 0, 1, 4.2, 0, 1.2);
    wpRamp(wp, 28, 15.2, 0, -1, 4.2, 0, 1.2);
    wpRamp(wp, 0, 9.5, 0, -1, 4.5, 0, 2.4);
    wpRamp(wp, 0, -9.5, 0, 1, 4.5, 0, 2.4);
    wpLadder(wp, -8.7, 2.0, 1, 0, 0, 2.4);

    return {
      id: 'ice_world', name: '冰封禁区', tag: 'ICE WORLD', theme: '雪原 · 冰台', bgm: 'ice', weather: 'snow',
      desc: '重做的冰封禁区：西南石砌冰台是 A 点，东南雪原冰台是 B 点，中间新增一座 2.4m 高的中央冰台（南北双坡 + 西侧陡梯）作为争夺高地；北侧冰墙隔断让 CT 从两翼回防。',
      env: {
        sunDir: [-0.32, 0.58, 0.42], sunColor: [0.74, 0.82, 0.94],
        ambient: [0.40, 0.46, 0.58], fogColor: [0.82, 0.88, 0.96],
        fogDensity: 0.0205, skyTop: [0.36, 0.52, 0.76], skyBottom: [0.88, 0.93, 0.98]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 23.5], [-4, 24.5], [0, 23.5], [4, 24.5], [8, 23.5]],
        CT: [[-8, -23.5], [-4, -24.5], [0, -23.5], [4, -24.5], [8, -23.5]]
      },
      sites: [
        { id: 'A', pos: [-25, 1.2, -4], radius: 5.0 },
        { id: 'B', pos: [25, 1.2, 6], radius: 5.0 }
      ],
      waypoints: wp
    };
  }


  /* ============================================================
     地图 5：铁港码头 Iron Harbor
     ------------------------------------------------------------
     L 形不对称码头：南带（x[-36,36] z[-2,28]）+ 东北块（x[-4,36] z[-28,-2]），
     西北是一整块不可进入的仓库区 —— 出生点互不可见，也没有一条能直穿全图的
     "对枪大道"。T 在西南集装箱堆场出生，CT 在东北出生。
     A 点西南地面堆场；B 点东北 +1.8m 高台（西/南双坡道 + 东梯）。
     中央 y=2.4 集装箱山带钢板天桥：南坡上左堆、北梯上右堆、桥跨两堆——
     从桥上可以俯瞰 A 场地与北面通道。
     ============================================================ */
  function buildIronHarbor() {
    const b = new B();
    const wp = [];

    // 地面（L 形两块）
    b.floor(0, 13, 72, 30, 'concrete');
    b.floor(16, -15, 40, 26, 'concrete');

    // 外墙：沿 L 形走一圈，西北缺口用围墙封死
    b.wall(-36, 28, 36, 28, 8, 'concrete');
    b.wall(-36, -28, -36, 28, 8, 'concrete');
    b.wall(-36, -28, 36, -28, 8, 'concrete');
    b.wall(36, -28, 36, 28, 8, 'concrete');
    b.wall(-4, -28, -4, -2, 8, 'concrete');
    b.wall(-36, -2, -4, -2, 8, 'brick');

    // 西北非游玩区：巨型仓库 + 航吊（远景，被围墙隔开）
    b.box(-20, 4.5, -15, 28, 9, 22, 'brick');
    b.box(-20, 9.2, -15, 26, 0.5, 20, 'dark_metal', { solid: false });
    b.box(-31, 6, -22, 1.8, 12, 1.8, 'steel');
    b.box(-28.2, 11.2, -22, 6.2, 0.45, 0.65, 'steel', { solid: false });
    b.box(-25.2, 10.4, -22, 0.18, 1.1, 0.18, 'steel', { solid: false });

    // 西侧两座仓库（贴外墙），中间 6m 巷
    b.box(-33, 2, 7, 6, 4, 10, 'brick');
    b.box(-33, 2, 22, 6, 4, 8, 'brick');
    b.box(-33, 4.3, 7, 6.4, 0.5, 10.4, 'dark_metal', { solid: false });
    b.box(-33, 4.3, 22, 6.4, 0.5, 8.4, 'dark_metal', { solid: false });

    // A 点：西南集装箱堆场（y=0）
    b.decal(-22, 10, 11, 11, 'site_a', 0.02, { uvScale: 11 });
    b.box(-26.5, 1.25, 5.5, 2.6, 2.5, 5.5, 'accent_t');
    b.box(-19.5, 1.25, 8.0, 2.6, 2.5, 4.0, 'accent_ct');
    b.box(-24.5, 0.8, 14.2, 1.9, 1.6, 1.9, 'crate');
    b.box(-19.6, 0.7, 14.6, 1.6, 1.4, 1.6, 'crate');
    b.box(-22.4, 0.65, 2.6, 3.2, 1.3, 1.0, 'concrete');

    // 中央集装箱山（y=2.4）：左堆 + 右堆 + 钢板天桥
    b.box(-11, 1.2, 12, 5, 2.4, 12, 'steel');
    b.box(4, 1.2, 12, 5, 2.4, 6, 'steel');
    b.box(-11, 2.55, 8, 4.6, 0.3, 1.0, 'hazard', { solid: false });
    b.box(4, 2.55, 11, 4.6, 0.3, 1.0, 'hazard', { solid: false });
    b.box(-3.5, 2.32, 12, 11, 0.16, 2.0, 'plank');
    b.box(-4, 1.2, 11, 0.6, 2.4, 0.6, 'steel');
    b.box(0, 1.2, 13, 0.6, 2.4, 0.6, 'steel');
    b.box(-3.5, 2.72, 11.05, 11, 0.6, 0.08, 'steel', { solid: false });
    b.box(-3.5, 2.72, 12.95, 11, 0.6, 0.08, 'steel', { solid: false });
    b.rampTo(-11, 22.0, 0, -1, 4.0, 3.0, 0, 2.4, 'steel');
    b.ladderRun(4, 6.3, 0, 1, 0, 2.4, 1.7, 'scaffold');
    b.box(-11.5, 3.0, 16.0, 1.6, 1.2, 1.6, 'crate');
    b.box(4.4, 3.0, 13.6, 1.6, 1.2, 1.6, 'crate');

    // 东南场地：集装箱 + 仓库
    b.box(21, 1.25, 20.5, 10, 2.5, 3, 'hazard');
    b.box(28, 1.25, 9, 3, 2.5, 10, 'steel');
    b.box(33, 2, 24, 6, 4, 6, 'brick');
    b.box(33, 4.3, 24, 6.4, 0.5, 6.4, 'dark_metal', { solid: false });
    b.box(14, 0.7, 8, 1.7, 1.4, 1.7, 'crate');
    b.box(31.6, 0.8, 16, 2.0, 1.6, 2.0, 'crate');
    b.decal(27, 22.5, 6, 6, 'gravel', 0.02);

    // 东北块：B 点高台（+1.8m）+ 西/南坡道 + 东梯
    b.box(22, 0.9, -15, 16, 1.8, 14, 'concrete');
    b.decal(22, -15, 10, 10, 'site_b', 1.82, { uvScale: 10 });
    b.rampTo(10, -15, 1, 0, 4.0, 4.0, 0, 1.8, 'concrete');
    b.rampTo(22, -4.0, 0, -1, 4.0, 4.0, 0, 1.8, 'concrete');
    b.ladderRun(32, -15, -1, 0, 0, 1.8, 1.7, 'scaffold');
    b.box(18, 2.55, -18, 1.8, 1.5, 1.8, 'crate');
    b.box(26, 2.5, -11, 1.8, 1.4, 1.8, 'crate');
    b.box(22, 2.35, -21.4, 4.0, 1.1, 0.6, 'metal');
    b.box(28, 2.35, -8.6, 4.0, 1.1, 0.6, 'metal');
    b.box(25.5, 2.4, -15, 0.9, 1.2, 2.6, 'metal');

    // 东北块西侧仓库 + 掩体
    b.box(0, 2, -17, 8, 4, 14, 'brick');
    b.box(0, 4.3, -17, 8.4, 0.5, 14.4, 'dark_metal', { solid: false });
    b.box(7, 0.8, -6, 1.8, 1.6, 1.8, 'crate');
    b.box(8.5, 0.7, -20, 1.8, 1.4, 1.8, 'crate');
    b.box(12, 0.65, -24.5, 3.0, 1.3, 1.0, 'metal');
    b.decal(22, -25.5, 10, 4, 'gravel', 0.02);

    // ---- 路点 ----
    wp.push(
      // T 出生区 / 西南堆场
      [-26, 24], [-22, 25], [-18, 24], [-14, 25], [-10, 24],
      [-26, 20], [-22, 20], [-18, 18], [-26, 14], [-22, 14], [-22, 10], [-26, 10], [-18, 10], [-18, 14],
      [-22, 6], [-16, 10], [-16, 6], [-16, 16], [-24, 4], [-16, 20],
      [-32, 0.3], [-27, 0.3], [-22, 0.3], [-17, 0.3], [-12, 0.3], [-7, 0.3], [-2, 0.3],
      [-33, 14.5], [-28, 14.5],
      // 中央坡道 / 地面
      [-15, 24], [-13.5, 23], [-11, 23], [-16, 22],
      [-6, 8], [-6, 12], [-2, 12], [0.5, 12], [-6, 16], [-2, 16], [0.5, 16], [-6, 9], [-2, 9], [0.5, 9],
      [4, 5.5], [0.5, 6.5], [4, 16.5], [9, 16], [9, 12], [9, 8], [8, 16], [12, 16],
      // 南带东侧 / 集装箱与仓库
      [12, 20], [12, 24], [16, 24], [20, 24], [24, 24], [28, 24],
      [14, 12], [14, 17], [18, 17], [22, 17], [26, 17], [28, 17],
      [20, 26], [26, 26], [30, 18], [32, 17], [32, 12], [32, 8], [32, 4], [32, 1],
      [4, 3], [8, 3], [12, 3], [16, 3], [20, 3], [24, 3], [28, 3],
      // 东北块：中街 / 北廊 / 东廊
      [8, -2.5], [12, -2.5], [16, -2.5], [20, -2.5], [24, -2.5], [28, -2.5], [32, -2.5],
      [12, -3], [16, -3], [20, -3], [24, -3], [28, -3], [32, -3],
      [8, -22], [8, -19], [8, -16], [8, -13], [8, -10], [8, -7], [8, -4],
      [12, -9], [12, -6], [12, -3],
      [33, -25], [33, -20], [33, -15], [33, -11], [33, -8], [33, -5],
      [16, -25.5], [20, -24.5], [24, -25.5], [28, -24.5], [32, -25],
      [8, -25], [4, -25], [0, -25.5], [12, -25.5],
      [16, -5], [18, -4], [22, -3], [26, -4], [30, -4], [30, -7]
    );
    // B 高台顶面（y=1.8）
    wp.push(
      [16, 1.8, -15], [19, 1.8, -15], [22, 1.8, -15], [24, 1.8, -15], [28, 1.8, -15],
      [28, 1.8, -13], [28, 1.8, -18], [18, 1.8, -20], [22, 1.8, -18], [16, 1.8, -11],
      [18, 1.8, -12], [24, 1.8, -10], [27, 1.8, -16], [20, 1.8, -20], [22, 1.8, -10]
    );
    wpRamp(wp, 10, -15, 1, 0, 4.0, 0, 1.8);
    wpRamp(wp, 22, -4.0, 0, -1, 4.0, 0, 1.8);
    wpLadder(wp, 32, -15, -1, 0, 0, 1.8);
    wp.push([33, -15]);
    // 集装箱山
    wpRamp(wp, -11, 22.0, 0, -1, 4.0, 0, 2.4);
    wpLadder(wp, 4, 6.3, 0, 1, 0, 2.4);
    wp.push([4, 5.2]);
    wp.push(
      [-12.5, 2.4, 8], [-12.5, 2.4, 11], [-12.5, 2.4, 14], [-10, 2.4, 9], [-10, 2.4, 12],
      [-9.5, 2.4, 16.5], [-11, 2.4, 17.5],
      [2.5, 2.4, 10.5], [2.5, 2.4, 13], [6, 2.4, 10], [6, 2.4, 13], [5.8, 2.4, 14.5],
      [4, 2.4, 9.5], [4, 2.4, 11], [4, 2.4, 14.7],
      [-7, 2.4, 12], [-4, 2.4, 12], [-1, 2.4, 12], [1.5, 2.4, 12]
    );

    return {
      id: 'iron_harbor', name: '铁港码头', tag: 'IRON HARBOR', theme: '港口 · 集装箱', bgm: 'canal', weather: 'rain',
      desc: '不对称的 L 形码头：T 从西南堆场出发，CT 守在东北。A 点在西南集装箱堆场，B 点在东北 +1.8m 高台（双坡道 + 东梯）；中央 2.4m 集装箱山架着钢板天桥，可从桥上横跨中场并俯瞰全场。',
      env: {
        sunDir: [-0.24, 0.74, 0.36], sunColor: [0.62, 0.66, 0.70],
        ambient: [0.40, 0.44, 0.48], fogColor: [0.60, 0.64, 0.68],
        fogDensity: 0.0250, skyTop: [0.38, 0.44, 0.50], skyBottom: [0.70, 0.74, 0.78]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-26, 24], [-22, 25], [-18, 24], [-14, 25], [-10, 24]],
        CT: [[16, -25.5], [20, -24.5], [24, -25.5], [28, -24.5], [32, -25]]
      },
      sites: [
        { id: 'A', pos: [-22, 0, 10], radius: 5.2 },
        { id: 'B', pos: [22, 1.8, -15], radius: 5.5 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 6：石巷老城 Old Town
     ------------------------------------------------------------
     靴形 L 布局：主城 x[-34,34] z[-26,14] + 东南长巷 x[8,34] z[14,26]。
     T 从东南长巷出生，CT 在西北角。A 点东北高台（+1.5m，西坡 + 南梯），
     B 点西南石台（+0.9m，南坡 + 东坡）；城中央一座 2.6m 石砌高台
     （南梯 + 西梯）可俯视中路。七栋建筑把主干道切成三条不对称走廊。
     ============================================================ */
  function buildOldTown() {
    const b = new B();
    const wp = [];

    b.floor(0, -6, 68, 40, 'sand_floor');   // 主城 x[-34,34] z[-26,14]
    b.floor(21, 20, 26, 12, 'sand_floor');  // 东南长巷 x[8,34] z[14,26]

    // 外墙
    b.wall(-34, 14, 8, 14, 8, 'sand_wall');
    b.wall(8, 14, 8, 26, 8, 'sand_wall');
    b.wall(8, 26, 34, 26, 8, 'sand_wall');
    b.wall(34, -26, 34, 26, 8, 'sand_wall');
    b.wall(-34, -26, -34, 14, 8, 'sand_wall');
    b.wall(-34, -26, 34, -26, 8, 'sand_wall');

    // 建筑群
    b.box(-14, 3, -16, 8, 6, 8, 'brick');      // B1 x[-18,-10] z[-20,-12]
    b.box(2, 3, -18, 8, 6, 8, 'brick');        // B2 x[-2,6] z[-22,-14]
    b.box(-4, 3, -2, 8, 6, 8, 'brick');        // B3 x[-8,0] z[-6,2]
    b.box(-30, 3, 8, 8, 6, 10, 'brick');       // B4 x[-34,-26] z[3,13]
    b.box(-10, 3, 9, 10, 6, 8, 'brick');       // B5 x[-15,-5] z[5,13]
    b.box(31, 3, 5, 6, 6, 10, 'brick');        // B6 x[28,34] z[0,10]
    b.box(14, 3, 6, 8, 6, 8, 'brick');         // B8 x[10,18] z[2,10]
    // 屋顶压边（装饰）
    for (const roof of [[-14, -16, 8, 8], [2, -18, 8, 8], [-4, -2, 8, 8], [-30, 8, 8, 10], [-10, 9, 10, 8], [31, 5, 6, 10], [14, 6, 8, 8]]) {
      b.box(roof[0], 6.3, roof[1], roof[2] + 0.5, 0.35, roof[3] + 0.5, 'sandstone', { solid: false });
    }

    // ---- A 点：东北高台 y=1.5（x[14,28] z[-20,-8]）----
    b.box(21, 0.75, -14, 14, 1.5, 12, 'sandstone');
    b.decal(21, -14, 9, 9, 'site_a', 1.52, { uvScale: 9 });
    b.rampTo(10, -14, 1, 0, 4.0, 4.0, 0, 1.5, 'sandstone');
    b.ladderRun(21, -6.2, 0, -1, 0, 1.5, 1.7, 'scaffold');
    b.box(17, 2.05, -18, 1.8, 1.1, 1.8, 'crate');
    b.box(25, 2.0, -12, 1.8, 1.0, 1.8, 'crate');
    b.box(21, 1.95, -14, 2.2, 0.9, 2.2, 'marble');
    b.box(21, 1.75, -19.7, 10, 0.5, 0.12, 'sandstone', { solid: false });
    b.box(27.8, 1.75, -14, 0.12, 0.5, 8, 'sandstone', { solid: false });

    // ---- B 点：西南石台 y=0.9（x[-30,-14] z[-12,0]）----
    b.box(-22, 0.45, -6, 16, 0.9, 12, 'sandstone');
    b.decal(-22, -6, 10, 10, 'site_b', 0.92, { uvScale: 10 });
    b.rampTo(-22, 4.0, 0, -1, 4.0, 4.0, 0, 0.9, 'sandstone');
    b.rampTo(-10, -6, -1, 0, 4.0, 3.5, 0, 0.9, 'sandstone');
    b.box(-26, 1.35, -9, 1.8, 0.9, 1.8, 'crate');
    b.box(-17, 1.3, -3, 1.8, 0.8, 1.8, 'crate');
    b.box(-22, 1.25, -6, 1.6, 0.7, 1.6, 'crate');
    b.box(-22, 1.15, -11.7, 12, 0.5, 0.12, 'sandstone', { solid: false });

    // ---- 中央石台 y=2.6（x[1,9] z[-11,-3]）----
    b.box(5, 1.3, -7, 8, 2.6, 8, 'sandstone');
    b.ladderRun(5, 0.15, 0, -1, 0, 2.6, 1.7, 'scaffold');
    b.ladderRun(-2.15, -7, 1, 0, 0, 2.6, 1.7, 'scaffold');
    b.box(7, 3.3, -9.5, 1.6, 1.4, 1.6, 'crate');
    b.box(2.6, 3.2, -6.5, 0.9, 1.2, 2.2, 'metal');

    // ---- 街巷掩体 ----
    b.box(11, 0.8, -21, 2.0, 1.6, 2.0, 'crate');
    b.box(11, 0.75, -6, 1.9, 1.5, 1.9, 'crate');
    b.box(-2, 0.8, 8, 2.4, 1.6, 2.4, 'crate');
    b.box(-10.5, 0.6, -9.2, 1.6, 1.2, 2.4, 'plank');
    b.box(-4, 0.7, -16, 2.2, 1.4, 2.2, 'crate');
    b.box(16, 0.7, 20, 1.8, 1.4, 1.8, 'crate');
    b.box(26, 0.8, 18, 2.0, 1.6, 2.0, 'crate');

    // 地面铺装贴花
    b.decal(0, -18, 8, 12, 'gravel', 0.021);
    b.decal(-22, 6, 8, 6, 'gravel', 0.021);
    b.decal(20, 16, 8, 6, 'gravel', 0.021);

    // ---- 路点 ----
    wp.push(
      // CT 出生区 / 北廊
      [-28, -23], [-24, -24], [-20, -23], [-16, -24], [-26, -21],
      [-30, -24], [-26, -24], [-22, -24], [-18, -24], [-14, -24], [-10, -24], [-6, -24], [-2, -24],
      [2, -24], [6, -24], [10, -24], [14, -24], [18, -24], [22, -24], [26, -24], [30, -24],
      // 西侧外廊（B 台西侧）
      [-32, -18], [-32, -13], [-32, -8], [-32, -3], [-32, 1.5],
      [-26, -15], [-22, -15], [-19, -14],
      [-30, 1.5], [-28, 1.5], [-26, 1.5], [-19, 1.5], [-16, 1.5],
      // 东侧外廊（A 台东侧）
      [31, -20], [31, -16], [31, -12], [31, -9], [31, -5], [31, -1.5],
      [26, -4], [26, 0], [26, 4], [26, 8], [26, 12.5],
      // 南侧走廊 / 中央区
      [12, 12.5], [18, 12.5], [24, 12.5], [30, 12.5], [8, 12.5],
      [8, 3.8], [4, 3.8], [0, 3.8], [-4, 3.8], [-9, 3.8], [-14, 3.8], [-18, 3.6], [-19, 3.6],
      [0, 6], [4, 6], [8, 6], [22, 4], [22, 8], [26, 6],
      [-6, -10], [-2, -12], [2, -12], [6, -12], [9, -12], [9, -14], [8, -14],
      [8, -10], [8, -7], [10.5, -8], [10.5, -5], [10.5, -2], [10.5, 0],
      [0, -9], [-2, -9], [2, -1], [5, 1], [-2.8, -7],
      [-4, -13], [-4, -10], [-8, -15], [-8, -12],
      [8, -20], [8, -16], [12, -24], [12, -20],
      [22, -2], [22, 0], [18, -5], [18, -8],
      [21, -5], [22, -8],
      // 东南长巷（T）
      [14, 22], [18, 23], [22, 22], [26, 23], [30, 22],
      [12, 20], [12, 16.5], [16, 15.5], [20, 15.5], [24, 15.5], [30, 15.5],
      [30, 20], [24, 20], [20, 20], [16, 17], [20, 17], [24, 17], [28, 21]
    );
    // A 高台顶面（y=1.5）
    wp.push(
      [15.5, 1.5, -14], [18, 1.5, -13.5], [20, 1.5, -18.5], [23, 1.5, -17.5],
      [26.5, 1.5, -14], [27, 1.5, -18.5], [20, 1.5, -10], [23, 1.5, -10.5],
      [25.5, 1.5, -15.5], [26.5, 1.5, -17], [24, 1.5, -14], [15.5, 1.5, -17]
    );
    // B 石台顶面（y=0.9）
    wp.push(
      [-28, 0.9, -10.5], [-28, 0.9, -6], [-27, 0.9, -2], [-23, 0.9, -9], [-24.5, 0.9, -4],
      [-20, 0.9, -10], [-19, 0.9, -5], [-17, 0.9, -10], [-15.5, 0.9, -7], [-15.5, 0.9, -1.5]
    );
    // 中央石台顶面（y=2.6）
    wp.push(
      [3, 2.6, -4.5], [5, 2.6, -5.5], [3, 2.6, -9.5], [5, 2.6, -8], [7, 2.6, -4.5]
    );
    wpRamp(wp, 10, -14, 1, 0, 4.0, 0, 1.5);
    wpLadder(wp, 21, -6.2, 0, -1, 0, 1.5);
    wpRamp(wp, -22, 4.0, 0, -1, 4.0, 0, 0.9);
    wpRamp(wp, -10, -6, -1, 0, 4.0, 0, 0.9);
    wpLadder(wp, 5, 0.15, 0, -1, 0, 2.6);
    wpLadder(wp, -2.15, -7, 1, 0, 0, 2.6);

    return {
      id: 'old_town', name: '石巷老城', tag: 'OLD TOWN', theme: '老城 · 石巷', bgm: 'desert', weather: 'leaf',
      desc: '靴形 L 布局：T 从东南长巷出发，CT 守西北。A 点是东北 +1.5m 高台（西坡 + 南梯），B 点是西南 +0.9m 石台（南坡 + 东坡），城中央还有一座 2.6m 石台，登顶可俯视中路；七栋建筑把主路切成三条不对称巷子。',
      env: {
        sunDir: [0.52, 0.52, 0.28], sunColor: [0.92, 0.78, 0.58],
        ambient: [0.46, 0.42, 0.38], fogColor: [0.78, 0.70, 0.58],
        fogDensity: 0.0180, skyTop: [0.45, 0.55, 0.72], skyBottom: [0.92, 0.80, 0.64]
      },
      boxes: b.boxes,
      spawns: {
        T: [[14, 22], [18, 23], [22, 22], [26, 23], [30, 22]],
        CT: [[-28, -23], [-24, -24], [-20, -23], [-16, -24], [-26, -21]]
      },
      sites: [
        { id: 'A', pos: [21, 1.5, -14], radius: 5.2 },
        { id: 'B', pos: [-22, 0.9, -6], radius: 5.2 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 7：钢架塔 Skyline
     ------------------------------------------------------------
     十字形平面：中央塔区 x[-18,18] z[-24,24] + 东西两翼各伸 12m（z[-10,10]）。
     四角留空，视线被真正切开，没有一条"南北大道"能直通。
     T 在南端、CT 在北端；A 点西翼地面广场，B 点东翼 +2.4m 高台（中央侧坡道 + 北梯）。
     正中脚手架塔顶层 y=2.6（南坡 + 北梯两路上塔），塔顶向东架钢板桥直通 B 高台，
     形成一条 地面 → 塔 → 桥 → B 点 的垂直进攻链。
     ============================================================ */
  function buildSkyline() {
    const b = new B();
    const wp = [];

    b.floor(0, 0, 36, 48, 'concrete');     // 中央 x[-18,18] z[-24,24]
    b.floor(24, 0, 12, 20, 'concrete');    // 东翼 x[18,30] z[-10,10]
    b.floor(-24, 0, 12, 20, 'concrete');   // 西翼 x[-30,-18] z[-10,10]

    // 外墙（十字）
    b.wall(-18, 24, 18, 24, 8, 'concrete');
    b.wall(-18, -24, 18, -24, 8, 'concrete');
    b.wall(-18, -24, -18, -10, 8, 'concrete');
    b.wall(-18, 10, -18, 24, 8, 'concrete');
    b.wall(18, -24, 18, -10, 8, 'concrete');
    b.wall(18, 10, 18, 24, 8, 'concrete');
    b.wall(-30, -10, -18, -10, 8, 'concrete');
    b.wall(-30, 10, -18, 10, 8, 'concrete');
    b.wall(-30, -10, -30, 10, 8, 'concrete');
    b.wall(18, -10, 30, -10, 8, 'concrete');
    b.wall(18, 10, 30, 10, 8, 'concrete');
    b.wall(30, -10, 30, 10, 8, 'concrete');

    // 四角装饰高楼（地图外，视线遮挡）
    b.box(-26, 9, -20, 12, 18, 12, 'dark_metal');
    b.box(26, 9, -20, 12, 18, 12, 'dark_metal');
    b.box(-26, 9, 20, 12, 18, 12, 'dark_metal');
    b.box(26, 9, 20, 12, 18, 12, 'dark_metal');
    b.box(-26, 18.6, -20, 3, 1.2, 3, 'steel', { solid: false });
    b.box(26, 18.6, -20, 3, 1.2, 3, 'steel', { solid: false });
    b.box(-26, 18.6, 20, 3, 1.2, 3, 'steel', { solid: false });
    b.box(26, 18.6, 20, 3, 1.2, 3, 'steel', { solid: false });

    // B 点高台（东翼，y=2.4）：x[20,28] z[-6,6]
    b.box(24, 1.2, 0, 8, 2.4, 12, 'concrete');
    b.decal(24, 0, 7, 10, 'site_b', 2.42, { uvScale: 10 });
    b.rampTo(16, 0, 1, 0, 4.0, 4.0, 0, 2.4, 'concrete');
    b.ladderRun(24, -8.5, 0, 1, 0, 2.4, 1.7, 'scaffold');
    b.box(21.5, 3.0, -5.0, 1.5, 1.2, 1.5, 'crate');
    b.box(26.5, 3.0, 5.0, 1.5, 1.2, 1.5, 'crate');
    b.box(26.5, 3.0, -5.0, 1.5, 1.2, 1.5, 'crate');

    // 中央脚手架塔：下层 y=2.6（x[-4,4] z[-6,2]）+ 上层装饰 y=5.2
    b.box(0, 1.3, -2, 8, 2.6, 8, 'scaffold');
    b.box(0, 3.9, -2, 4.4, 2.6, 4.4, 'steel');
    b.rampTo(0, 6.0, 0, -1, 4.0, 3.4, 0, 2.6, 'steel');
    b.ladderRun(0, -9.15, 0, 1, 0, 2.6, 1.7, 'scaffold');
    // 塔顶 → B 高台的钢板桥（顶面 2.5，两端各 0.1 落差，可走）
    b.box(12, 2.4, -2, 16, 0.2, 2.2, 'plank');
    b.box(14, 1.2, -1.2, 0.5, 2.4, 0.5, 'steel');
    b.box(8, 1.2, -2.8, 0.5, 2.4, 0.5, 'steel');
    b.box(12, 2.8, -3.02, 16, 0.6, 0.08, 'steel', { solid: false });
    b.box(12, 2.8, -0.98, 16, 0.6, 0.08, 'steel', { solid: false });

    // A 点：西翼地面广场（y=0）
    b.decal(-24, 0, 8, 8, 'site_a', 0.02, { uvScale: 8 });
    b.box(-29, 1.25, -6, 2.4, 2.5, 4.0, 'accent_t');
    b.box(-21, 1.25, 6, 2.2, 2.5, 3.4, 'accent_ct');
    b.box(-25, 0.75, -3, 1.8, 1.5, 1.8, 'crate');
    b.box(-22, 0.7, 2, 1.6, 1.4, 1.6, 'crate');
    b.box(-27.5, 0.75, 3, 1.8, 1.5, 1.8, 'crate');

    // 中路掩体
    b.box(0, 0.8, 12, 3.2, 1.6, 0.8, 'metal');
    b.box(-10, 0.75, 4, 1.8, 1.5, 1.8, 'crate');
    b.box(10, 0.75, -8, 1.8, 1.5, 1.8, 'crate');
    b.box(-10, 0.9, -12, 3.2, 1.8, 1.2, 'metal');
    b.box(10, 0.8, 14, 2.0, 1.6, 2.0, 'crate');
    b.box(0, 0.9, 18, 4.0, 1.8, 1.0, 'metal');
    // 中段两座集装箱堆：切断 T/CT 出生点之间的直射视线，同时给中路提供硬掩体
    b.box(-7, 1.35, 0, 4.0, 2.7, 6.0, 'steel');
    b.box(7, 1.25, 0, 4.0, 2.5, 6.0, 'accent_ct');
    b.box(-7, 2.78, 0, 3.0, 0.16, 4.0, 'metal', { solid: false });
    b.box(7, 2.58, 0, 3.0, 0.16, 4.0, 'metal', { solid: false });

    // ---- 路点 ----
    wp.push(
      // T 出生区 / 南半场
      [-8, 21.5], [-4, 22.5], [0, 21.5], [4, 22.5], [8, 21.5],
      [-14, 21], [-12, 17], [-7, 18], [-2, 19], [2, 17], [8, 18], [13, 20], [14, 21],
      [-15, 15], [-10, 14.5], [-6, 14.5], [4, 15], [8, 15], [13, 15],
      [-14, 10], [-9, 10], [-4, 10], [4, 10], [9, 10], [14, 10],
      [-13, 7.5], [5, 7.5], [0, 8], [4, 8], [-8, 8], [8, 8],
      // 塔周（中路改走集装箱外侧）
      [-12, 4], [-12, 0], [-12, -4], [-12, -8], [12, 4], [12, 0], [12, -4], [12, -8],
      [-6, -9], [0, -9.7], [-4, -9], [4, -9], [6, -9],
      // 北半场 / CT 出生区
      [-8, -21.5], [-4, -22.5], [0, -21.5], [4, -22.5], [8, -21.5],
      [-15, -20], [-10, -20], [-5, -20], [0, -20], [5, -20], [10, -20], [15, -20],
      [-14, -16], [-9, -16], [-4, -16], [4, -16], [9, -16], [14, -16],
      [-15, -12], [-10, -12], [-5, -12], [0, -12], [5, -12], [10, -12], [15, -12],
      [-15, -8], [-15, 0], [-15, 8], [-10, 0], [-10, 8], [14, 0],
      // 西翼（A）
      [-19, -4], [-19, 0], [-19, 4], [-21, -8], [-25, -8], [-28, -8],
      [-28, -2], [-27, 0], [-28, 6], [-24, 7], [-21, 8], [-17, 8], [-17, -8],
      // 东翼（B 地面层）
      [19, -4], [19, 4], [22, -8], [26, -8], [29, -8], [29, -4], [29, 0], [29, 4], [29, 8],
      [26, 8], [22, 8], [19, 8], [24, -9.0]
    );
    // B 高台顶面（y=2.4）
    wp.push(
      [22, 2.4, -3], [25, 2.4, -3], [22, 2.4, 0], [25, 2.4, 0], [22, 2.4, 3], [25, 2.4, 3],
      [27, 2.4, -2], [27, 2.4, 2], [21, 2.4, 0], [24, 2.4, -3.2], [24, 2.4, 3.2],
      [24, 2.4, -5.2]
    );
    // 中央塔顶（y=2.6）与钢板桥（y=2.5）
    wp.push(
      [-3.2, 2.6, -5], [-3.2, 2.6, -2], [-3.2, 2.6, 1],
      [3.2, 2.6, -5], [3.2, 2.6, -2], [3.2, 2.6, 1],
      [0, 2.6, 1.2], [0, 2.6, -5.2],
      [6, 2.5, -2], [9, 2.5, -2], [12, 2.5, -2], [15, 2.5, -2], [18, 2.5, -2]
    );
    wpRamp(wp, 16, 0, 1, 0, 4.0, 0, 2.4);
    wpLadder(wp, 24, -8.5, 0, 1, 0, 2.4);
    wpRamp(wp, 0, 6.0, 0, -1, 4.0, 0, 2.6);
    wpLadder(wp, 0, -9.15, 0, 1, 0, 2.6);

    return {
      id: 'skyline', name: '钢架塔', tag: 'SKYLINE', theme: '钢架 · 高层', bgm: 'canal', weather: 'sand',
      desc: '十字形非对称平面：中央塔区 + 东西两翼，四角留空切断视线。T 在南、CT 在北；A 点在西翼地面广场，B 点在东翼 +2.4m 高台（中央侧坡道 + 北梯）；中央 2.6m 脚手架塔可爬两层，塔顶钢板桥直通 B 高台。',
      env: {
        sunDir: [-0.36, 0.62, 0.30], sunColor: [0.80, 0.74, 0.62],
        ambient: [0.42, 0.44, 0.50], fogColor: [0.66, 0.64, 0.60],
        fogDensity: 0.0240, skyTop: [0.34, 0.44, 0.58], skyBottom: [0.80, 0.76, 0.68]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 21.5], [-4, 22.5], [0, 21.5], [4, 22.5], [8, 21.5]],
        CT: [[-8, -21.5], [-4, -22.5], [0, -21.5], [4, -22.5], [8, -21.5]]
      },
      sites: [
        { id: 'A', pos: [-24, 0, 0], radius: 5.2 },
        { id: 'B', pos: [24, 2.4, 0], radius: 5.2 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 8：垂直塔楼 Tower（v2.3）
     ------------------------------------------------------------
     纯垂直结构：44×44 底、楼板逐层收窄（F2 43m → F3 39m → F4 31m）。
       F1 y=0      T 出生 / 入口层
       F2 y=3.6    A 包点（东侧）—— 层高 4.8m（比原来高一截）
       F3 y=8.4    B 包点（西侧）
       F4 y=12.0   CT 出生
     中央 12×12 天井贯通三层；两条天桥（F2 东西向、F3 南北向）横跨天井互相卡位。
     两座 2.8×2.8 竖井（S1 东南 / S2 西北）贯通三层、0.55m 矮护墙 —— 垂直互射点；
     电梯井（9,6）载人直通四层。楼梯：六段交错主梯 + 两条中央直通梯
     CS1(1F→2F) / CS2(2F→3F) + 两段窄梯 L1(F2→F3) / L2(F3→F4)。
     每层外沿与天井都有实心护栏（1.05~1.1m：挡不住视线，但挡得住脚）。
     ============================================================ */
  function buildTower() {
    const b = new B();
    const wp = [];
    const F1 = 0, F2 = 3.6, F3 = 8.4, F4 = 12.0;
    const S1 = [6.6, 9.4, 10.7, 13.5];       // 竖井 S1（东南）
    const S2 = [-10.4, -7.6, -6.9, -4.1];    // 竖井 S2（西北）
    const LF = [7.9, 10.1, 4.9, 7.1];        // 电梯井（东侧）

    // 地面与外壳
    b.floor(0, 0, 44, 44, 'concrete');
    b.wall(-22, -22, 22, -22, 14.7, 'concrete', 1);
    b.wall(-22, 22, 22, 22, 14.7, 'concrete', 1);
    b.wall(-22, -22, -22, 22, 14.7, 'concrete', 1);
    b.wall(22, -22, 22, 22, 14.7, 'concrete', 1);

    // 楼板（中庭天井 + 楼梯洞口 + 竖井 + 电梯井）
    b.deck(-21.5, 21.5, -21.5, 21.5, F2, [
      [-6, 6, -6, 6],
      [-16.9, -15.1, 12.0, 16.05],
      [15.1, 16.9, 12.0, 16.05],
      [-0.9, 0.9, 12.0, 16.05],     // CS1 直通梯
      S1, S2, LF
    ], 'concrete');
    b.deck(-19.5, 19.5, -19.5, 19.5, F3, [
      [-6, 6, -6, 6],
      [-16.9, -15.1, -16.05, -10.2],
      [15.1, 16.9, -17.85, -12.0],
      [-0.9, 0.9, -16.05, -10.2],     // CS2 直通梯
      [-8.45, -7.55, -16.05, -10.2],  // L1 窄梯
      S1, S2, LF
    ], 'concrete');
    b.deck(-15.5, 15.5, -15.5, 15.5, F4, [
      [-6, 6, -6, 6],
      [-8.9, -7.1, 7.95, 12.0],
      [9.1, 10.9, -12.0, -7.95],
      [5.55, 6.45, -12.0, -7.95],     // L2 窄梯
      S1, S2, LF
    ], 'concrete');

    // 六段交错楼梯 + 两条中央直通楼梯 + 两段窄梯
    b.stairFlight(-16, 16.05, 0, -1, F1, F2, 1.8, 'scaffold');
    b.stairFlight(16, 12.0, 0, 1, F1, F2, 1.8, 'scaffold');
    b.stairFlight(-16, -16.05, 0, 1, F2, F3, 1.8, 'scaffold');
    b.stairFlight(16, -12.0, 0, -1, F2, F3, 1.8, 'scaffold');
    b.stairFlight(-8, 12.0, 0, -1, F3, F4, 1.8, 'scaffold');
    b.stairFlight(10, -12.0, 0, 1, F3, F4, 1.8, 'scaffold');
    b.stairFlight(0, 16.05, 0, -1, F1, F2, 1.8, 'scaffold');   // CS1 1F→2F
    b.stairFlight(0, -16.05, 0, 1, F2, F3, 1.8, 'scaffold');   // CS2 2F→3F
    b.stairFlight(-8, -16.05, 0, 1, F2, F3, 0.9, 'scaffold');  // L1 窄梯
    b.stairFlight(6, -12.0, 0, 1, F3, F4, 0.9, 'scaffold');    // L2 窄梯

    // 两条天桥：F2 东西向横跨中庭（z=0）、F3 南北向横跨（x=0）
    b.box(0, F2 - 0.15, 0, 12.6, 0.3, 2.4, 'steel');
    for (const s of [-1, 1]) b.box(0, F2 + 0.50, s * 1.27, 12.6, 1.0, 0.14, 'metal');
    b.box(0, F3 - 0.15, 0, 2.4, 0.3, 12.6, 'steel');
    for (const s of [-1, 1]) b.box(s * 1.27, F3 + 0.50, 0, 0.14, 1.0, 12.6, 'metal');

    // 竖井矮护墙（0.55m）+ 电梯井（朝南 +z 一侧敞开门）
    for (const h of [S1, S2, LF]) {
      const cx = (h[0] + h[1]) / 2, cz = (h[2] + h[3]) / 2;
      const w = h[1] - h[0], d = h[3] - h[2];
      for (const y of [F2, F3, F4]) {
        const openSouth = (h === LF);
        b.box(cx, y + 0.275, h[2] - 0.07, w + 0.28, 0.55, 0.14, 'metal');
        if (!openSouth) b.box(cx, y + 0.275, h[3] + 0.07, w + 0.28, 0.55, 0.14, 'metal');
        b.box(h[0] - 0.07, y + 0.275, cz, 0.14, 0.55, d + 0.28, 'metal');
        b.box(h[1] + 0.07, y + 0.275, cz, 0.14, 0.55, d + 0.28, 'metal');
      }
    }

    // 每层外沿护栏（1.1m）
    for (const [e, y] of [[21.3, F2], [19.3, F3], [15.3, F4]]) {
      b.wall(-e, -e, e, -e, 1.1, 'metal', 0.4, y);
      b.wall(-e, e, e, e, 1.1, 'metal', 0.4, y);
      b.wall(-e, -e, -e, e, 1.1, 'metal', 0.4, y);
      b.wall(e, -e, e, e, 1.1, 'metal', 0.4, y);
    }
    // 中庭天井护栏（每层）——天桥接入处留口：F2 东西向桥开 x=±6.15 竖栏，F3 南北向桥开 z=±6.15 横栏
    for (const y of [F2, F3, F4]) {
      const gapZ = (y === F2), gapX = (y === F3);
      for (const s of [-1, 1]) {
        const X = s * 6.15, Z = s * 6.15;
        if (gapZ) {
          b.wall(X, -6.3, X, -1.5, 1.05, 'metal', 0.3, y);
          b.wall(X, 1.5, X, 6.3, 1.05, 'metal', 0.3, y);
        } else {
          b.wall(X, -6.3, X, 6.3, 1.05, 'metal', 0.3, y);
        }
        if (gapX) {
          b.wall(-6.3, Z, -1.5, Z, 1.05, 'metal', 0.3, y);
          b.wall(1.5, Z, 6.3, Z, 1.05, 'metal', 0.3, y);
        } else {
          b.wall(-6.3, Z, 6.3, Z, 1.05, 'metal', 0.3, y);
        }
      }
    }

    // ---- F1 掩体 ----
    for (const p of [[-6.5, -6.5], [7.5, -6.5], [-6.5, 7.5], [7.5, 7.5]]) {
      b.box(p[0], 1.6, p[1], 1.0, 3.2, 1.0, 'concrete');
    }
    b.box(0.5, 0.75, -13.5, 2.4, 1.5, 2.4, 'crate');
    b.box(-13.5, 1.25, 0.5, 3.6, 2.5, 7.0, 'steel');
    b.box(14.5, 1.25, -6.5, 3.0, 2.5, 6.5, 'accent_ct');
    b.box(0.5, 0.6, 0.5, 3.2, 1.2, 0.8, 'metal');
    b.box(-13.5, 0.75, 14.5, 2.4, 1.5, 2.4, 'crate');
    b.box(7.5, 0.75, 14.5, 2.0, 1.5, 2.0, 'crate');
    b.box(-13.5, 0.6, -13.5, 3.4, 1.2, 0.8, 'metal');

    // ---- F2 掩体（A 点在东侧 12,0，半径 4.6）----
    b.box(-13.5, F2 + 0.75, -6.5, 3.0, 1.5, 2.4, 'crate');
    b.box(14.0, F2 + 1.25, 6.0, 3.0, 2.5, 6.0, 'steel');
    b.box(5.0, F2 + 0.75, -13.5, 2.2, 1.5, 2.2, 'crate');   // 让开 CS2 直通梯
    b.box(-13.5, F2 + 0.55, 0.5, 0.8, 1.1, 3.2, 'metal');
    b.box(7.5, F2 + 0.55, -6.5, 0.8, 1.1, 3.2, 'metal');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.box(sx * 13.5, F2 + 1.6, sz * 13.5, 1.0, 3.2, 1.0, 'concrete');
    }

    // ---- F3 掩体（B 点在西侧 -12,0，半径 4.6）----
    b.box(-13.5, F3 + 0.75, 0.5, 2.2, 1.5, 2.2, 'crate');
    b.box(-13.5, F3 + 1.25, -6.5, 2.4, 2.5, 2.4, 'accent_t');
    b.box(6.5, F3 + 1.25, -14.5, 3.0, 2.5, 2.0, 'steel');
    b.box(0.5, F3 + 0.75, 14.5, 2.4, 1.5, 2.4, 'crate');
    b.box(-13.5, F3 + 0.75, 7.5, 2.2, 1.5, 2.2, 'crate');
    b.box(8.5, F3 + 0.55, 0.5, 0.8, 1.1, 3.0, 'metal');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.box(sx * 13.5, F3 + 1.6, sz * 13.5, 1.0, 3.2, 1.0, 'concrete');
    }

    // ---- F4 掩体（CT 侧）----
    b.box(0, F4 + 0.6, -9.5, 3.0, 1.2, 0.8, 'metal');
    b.box(-11.5, F4 + 0.75, -3, 1.8, 1.5, 1.8, 'crate');
    b.box(11.5, F4 + 0.75, 3, 1.8, 1.5, 1.8, 'crate');
    b.box(4.5, F4 + 0.75, 11.5, 2.0, 1.5, 2.0, 'crate');
    b.box(-4.5, F4 + 0.75, -11.5, 2.4, 1.5, 1.6, 'crate');

    // 包点标识贴花
    b.decal(12, 0, 8, 8, 'site_a', F2 + 0.02, { uvScale: 8 });
    b.decal(-12, 0, 8, 8, 'site_b', F3 + 0.02, { uvScale: 8 });

    // ---- 路点 ----
    // F1 网格 + T 出生 + 两处楼梯入口
    for (const x of [-17, -10, -3, 4, 11, 17]) {
      for (const z of [-17, -10, -3, 4, 11, 17]) wp.push([x, F1, z]);
    }
    wp.push([-8, F1, 19.5], [-4, F1, 20.3], [0, F1, 19.5], [4, F1, 20.3], [8, F1, 19.5]);
    wp.push([-16, F1, 17.4], [16, F1, 10.5]);
    wp.push([0, F1, 17.4]);                        // CS1 直通梯入口

    // F2 网格（挖掉中庭四角）+ 出口/入口
    for (const x of [-17, -10, -3, 4, 11, 17]) {
      for (const z of [-17, -10, -3, 4, 11, 17]) {
        if (Math.abs(x) < 6.6 && Math.abs(z) < 6.6) continue;
        wp.push([x, F2, z]);
      }
    }
    wp.push([-16, F2, 11.1], [16, F2, 16.95]);
    wp.push([-16, F2, -17.4], [16, F2, -10.5]);
    wp.push([14, F2, 0]);
    wp.push([0, F2, -17.4], [-8, F2, -17.4]);      // CS2 / L1 入口
    wp.push([-6.9, F2, 0], [-4, F2, 0], [0, F2, 0], [4, F2, 0], [6.9, F2, 0]);   // F2 天桥

    // F3 网格（东侧 x=13 避开 S3b 楼梯洞）+ 出口/入口 + B 点周边
    for (const x of [-17, -10, -3, 4, 13, 17]) {
      for (const z of [-17, -10, -3, 4, 11, 17]) {
        if (Math.abs(x) < 6.6 && Math.abs(z) < 6.6) continue;
        wp.push([x, F3, z]);
      }
    }
    wp.push([-8, F3, 13.4], [10, F3, -13.4]);
    wp.push([-14, F3, -4], [-14, F3, 4], [-9, F3, 0]);
    wp.push([6, F3, -13.0]);                       // L2 窄梯入口
    wp.push([0, F3, -6.9], [0, F3, -4], [0, F3, 0], [0, F3, 4], [0, F3, 6.9]);   // F3 天桥

    // F4 环廊 + CT 出生 + 楼梯落点
    for (const p of [
      [-8, -13], [-4, -14], [0, -13], [4, -14], [8, -13],
      [-12, -12], [0, -12], [12, -12],
      [-12, -6], [12, -6], [-12, 0], [12, 0], [-12, 6], [12, 6],
      [-12, 12], [0, 12], [12, 12],
      [-8, -8], [0, -8], [8, -8], [-8, 0], [8, 0], [-11, 8], [0, 8], [8, 8],
      [-8, 7.05], [10, -7.05]
    ]) wp.push([p[0], F4, p[1]]);

    // 六段楼梯的中继点 + 顶步 + 出口落点
    wpStair(wp, -16, 16.05, 0, -1, F1, F2);
    wpStair(wp, 16, 12.0, 0, 1, F1, F2);
    wpStair(wp, -16, -16.05, 0, 1, F2, F3);
    wpStair(wp, 16, -12.0, 0, -1, F2, F3);
    wpStair(wp, -8, 12.0, 0, -1, F3, F4);
    wpStair(wp, 10, -12.0, 0, 1, F3, F4);
    wpStair(wp, 0, 16.05, 0, -1, F1, F2);     // CS1 1F→2F
    wpStair(wp, 0, -16.05, 0, 1, F2, F3);     // CS2 2F→3F
    wpStair(wp, -8, -16.05, 0, 1, F2, F3);    // L1 窄梯
    wpStair(wp, 6, -12.0, 0, 1, F3, F4);      // L2 窄梯

    return {
      id: 'tower', name: '垂直塔楼', tag: 'TOWER', theme: '塔楼 · 垂直', bgm: 'canal', weather: 'sand',
      desc: '纯垂直四层：T 出生在 1F、CT 在 12m 的 4F；A 点在 2F 东侧、B 点在 3F 西侧（二层层高 4.8m）；中央 12×12 天井贯通，东西/南北两条天桥横跨；两座竖井可上下对射，一部电梯直通四层；楼梯、直通梯、窄梯与天井护栏交错。',
      env: {
        sunDir: [-0.30, 0.74, 0.28], sunColor: [0.84, 0.80, 0.70],
        ambient: [0.50, 0.52, 0.58], fogColor: [0.70, 0.70, 0.70],
        fogDensity: 0.0200, skyTop: [0.36, 0.46, 0.60], skyBottom: [0.82, 0.80, 0.74]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 19.5], [-4, 20.3], [0, 19.5], [4, 20.3], [8, 19.5]],
        CT: [[-8, -13], [-4, -14], [0, -13], [4, -14], [8, -13]]
      },
      spawnY: { T: F1, CT: F4 },
      lifts: [
        { id: 'elevator', x: 9, z: 6, w: 2.0, d: 2.0, h: 0.25,
          stops: [F1, F2, F3, F4], speed: 2.0, dwell: 2.6 }
      ],
      sites: [
        { id: 'A', pos: [12, F2, 0], radius: 4.6 },
        { id: 'B', pos: [-12, F3, 0], radius: 4.6 }
      ],
      waypoints: wp
    };
  }

  const MAPS = [buildDustRush(), buildJungleFort(), buildCanalYard(), buildIceWorld(),
    buildIronHarbor(), buildOldTown(), buildSkyline(), buildTower()];
  MAPS.forEach((m, i) => { m.index = i; });

  MAPS.get = function (id) {
    for (const m of MAPS) if (m.id === id) return m;
    return MAPS[0];
  };
  MAPS.byIndex = function (i) { return MAPS[Math.max(0, Math.min(MAPS.length - 1, i | 0))]; };

  global.MAPS = MAPS;
  global.MapBuilder = B;
})(window);
