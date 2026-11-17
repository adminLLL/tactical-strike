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
     地图 1：荒漠据点 Dust Rush
     T 在南(z+)，CT 在北(z-)，A 区在西北，B 区在东北，中路贯通
     ============================================================ */
  function buildDustRush() {
    const b = new B();
    b.floor(0, 0, 68, 54, 'dune_sand');
    b.wall(-33, -26, 33, -26, 7, 'sandstone');
    b.wall(-33, 26, 33, 26, 7, 'sandstone');
    b.wall(-33, -26, -33, 26, 7, 'sandstone');
    b.wall(33, -26, 33, 26, 7, 'sandstone');

    // CT 隔墙 z=-13：A门 / 中路 / B门
    b.wall(-30, -13, -24, -13, 5, 'sand_wall');
    b.wall(-20, -13, -10, -13, 5, 'sand_wall');
    b.wall(10, -13, 20, -13, 5, 'sand_wall');
    b.wall(24, -13, 30, -13, 5, 'sand_wall');
    // T 隔墙 z=13
    b.wall(-30, 13, -26, 13, 5, 'sand_wall');
    b.wall(-22, 13, -10, 13, 5, 'sand_wall');
    b.wall(10, 13, 22, 13, 5, 'sand_wall');
    b.wall(26, 13, 30, 13, 5, 'sand_wall');
    // 中路隔墙
    b.wall(-10, -13, -10, 2, 5, 'sand_wall');
    b.wall(-10, 6, -10, 13, 5, 'sand_wall');
    b.wall(10, -13, 10, -2, 5, 'sand_wall');
    b.wall(10, 2, 10, 13, 5, 'sand_wall');

    /* ---- A 区 ---- */
    b.box(-20, 1, -5, 2.2, 2, 2.2, 'crate');
    b.box(-17.4, 1, -5.8, 2.2, 2, 2.2, 'crate');
    b.box(-20, 3, -5, 1.8, 2, 1.8, 'crate');
    b.platform(-26, 2, 6, 6, 0.9, 'sandstone');
    b.stepsTo(-23, 2, 1, 0, 2, 0.45, 0.5, 'sandstone', 3);
    b.box(-28.5, 1.2, -8, 2.4, 2.4, 2.4, 'crate');
    b.box(-15, 0.6, 7, 1.6, 1.2, 1.6, 'crate');
    b.box(-27, 1.4, -10, 1.4, 2.8, 4.6, 'metal');

    /* ---- B 区 ---- */
    b.box(20, 1, -4, 2.2, 2, 2.2, 'crate');
    b.box(22.6, 1, -4.6, 2.2, 2, 2.2, 'crate');
    b.box(22.6, 3, -4.6, 1.8, 2, 1.8, 'crate');
    b.platform(26, 4, 6, 6, 0.9, 'sandstone');
    b.stepsTo(23, 4, -1, 0, 2, 0.45, 0.5, 'sandstone', 3);
    b.box(14.5, 0.6, -10, 1.6, 1.2, 1.6, 'crate');
    b.box(28.5, 1.4, -9, 1.4, 2.8, 4.6, 'metal');

    /* ---- 中路 ---- */
    b.platform(0, 0, 6, 6, 1.0, 'concrete');
    b.stepsTo(-3, 0, -1, 0, 2, 0.5, 0.5, 'concrete', 4);
    b.stepsTo(3, 0, 1, 0, 2, 0.5, 0.5, 'concrete', 4);
    b.box(-6.5, 1, -8.5, 2.2, 2, 2.2, 'crate');
    b.box(6.5, 1, 8.5, 2.2, 2, 2.2, 'crate');
    b.box(-6.5, 1, 8.5, 1.6, 2, 1.6, 'crate');
    b.box(6.5, 1, -8.5, 1.6, 2, 1.6, 'crate');

    /* ---- 出生区掩体（放在墙边，避免挡住主要走位）---- */
    b.box(-18, 1, -18, 3, 2, 3, 'crate');
    b.box(18, 1, -18, 3, 2, 3, 'crate');
    b.box(-29, 0.6, -16, 1.6, 1.2, 1.6, 'crate');
    b.box(29, 0.6, -16, 1.6, 1.2, 1.6, 'crate');
    b.box(-18, 1, 18, 3, 2, 3, 'crate');
    b.box(18, 1, 18, 3, 2, 3, 'crate');
    b.box(-29, 0.6, 16, 1.6, 1.2, 1.6, 'crate');
    b.box(29, 0.6, 16, 1.6, 1.2, 1.6, 'crate');

    b.decal(-20, -6, 9, 9, 'site_a', 0.02, { uvScale: 9 });
    b.decal(20, -6, 9, 9, 'site_b', 0.02, { uvScale: 9 });

    /* ==== 主题装饰：伊斯兰建筑群 + 沙丘 + 干谷岩壁 ==== */
    // 包点地面铺大理石与几何花纹砖，把 A/B 点做出「庭院」的感觉
    b.decal(-20, -6, 10, 10, 'marble', 0.03);
    b.decal(20, -6, 10, 10, 'marble', 0.03);
    b.decal(-20, -6, 6, 6, 'islam_tile', 0.05);
    b.decal(20, -6, 6, 6, 'islam_tile', 0.05);

    // 四角宣礼塔（靠外墙，不挡出生区通道）
    b.minaret(-31, -22, 2.0, 13, 'sandstone');
    b.minaret(31, -22, 2.0, 13, 'sandstone');
    b.minaret(-31, 22, 2.0, 13, 'sandstone');
    b.minaret(31, 22, 2.0, 13, 'sandstone');

    // A / B 包点旁的金顶小殿（实心，可当掩体）
    b.box(-31, 2.2, -1, 5.6, 4.4, 5.6, 'sandstone');
    b.dome(-31, -1, 3.0, 4.4, 3.4, 'gold_dome', 7);
    b.box(31, 2.2, -1, 5.6, 4.4, 5.6, 'sandstone');
    b.dome(31, -1, 3.0, 4.4, 3.4, 'gold_dome', 7);

    // 包点入口的尖拱门（贴墙立，不压缩主通路）
    b.archGate(-31, -8.5, 6.4, 4.6, 0.8, false, 'islam_tile');
    b.archGate(31, -8.5, 6.4, 4.6, 0.8, false, 'islam_tile');
    b.archGate(-31, 6.5, 6.4, 4.6, 0.8, false, 'islam_tile');
    b.archGate(31, 6.5, 6.4, 4.6, 0.8, false, 'islam_tile');

    // 中路两侧的纹样矮墙（半高掩体，装饰 + 战术）
    b.box(-6.5, 0.7, 0, 3.0, 1.4, 0.6, 'islam_tile');
    b.box(6.5, 0.7, 0, 3.0, 1.4, 0.6, 'islam_tile');

    // ---- 中路遮挡墙：两道错开的砂岩屏风 ----
    // 原来中路是 20m 宽的直线通道，双方出生点隔着 48m 直接对枪，
    // 开局第一秒就能看见对面。这里做成 S 形：北侧那道堵住左半边，
    // 南侧那道堵住右半边，任何直线都要拐两次。
    b.box(-3.5, 1.75, 2.0, 9.0, 3.5, 0.8, 'islam_tile');
    b.box(3.5, 1.75, -2.0, 9.0, 3.5, 0.8, 'islam_tile');
    // 墙顶压一道砂岩压顶，轮廓更厚实
    b.box(-3.5, 3.65, 2.0, 9.4, 0.30, 1.1, 'sandstone');
    b.box(3.5, 3.65, -2.0, 9.4, 0.30, 1.1, 'sandstone');

    // 地面沙丘起伏（纯装饰，不挡人）
    const duneSpots = [[-16, 16], [-4, 18], [8, 17], [22, 15], [-26, 10],
                       [16, -16], [-12, -17], [26, -16], [4, 9], [-8, -9]];
    for (let i = 0; i < duneSpots.length; i++) {
      const d = duneSpots[i];
      b.decal(d[0], d[1], 7.5, 6.5, 'dune_sand', 0.02);
      b.box(d[0], 0.16, d[1], 6.4, 0.34, 5.4, 'dune_sand', { solid: false });
      b.box(d[0] + 0.6, 0.34, d[1] - 0.5, 4.2, 0.28, 3.6, 'dune_sand', { solid: false });
    }

    // 外墙之外的干谷岩壁：从门洞望出去能看到嶙峋的山体轮廓
    b.canyon(0, -33, 62, 6, 11, 101);
    b.canyon(0, 33, 62, 6, 9, 103);
    b.canyon(-40, 0, 6, 50, 12, 107);
    b.canyon(40, 0, 6, 50, 10, 109);

    const wp = [
      // CT 基地（沿北侧长廊）
      [-30, -22], [-24, -21], [-12, -21], [-6, -22], [0, -21],
      [6, -22], [12, -21], [24, -21], [30, -22],
      // CT → A / 中路 / B
      [-24, -16], [-22, -12], [-16, -17], [0, -16], [0, -11],
      [16, -17], [22, -12], [24, -16],
      // A 区
      [-21, -9], [-19, -12], [-14, -8], [-13, -2], [-27, -4],
      [-24.5, 0.9, 2], [-22.25, 0.45, 2], [-27, 8], [-20, 10], [-24, 15],
      // B 区
      [21, -9], [19, -12], [14, -8], [13, -2], [26, -2],
      [24.5, 0.9, 4], [22.25, 0.45, 4], [27, 8], [20, 10], [24, 15],
      // 中路
      [0, -7], [-6, -3], [6, 3], [0, 7], [-6, 10], [6, 10],
      // A/B 中门
      [-13, 4], [-7, 4], [7, 4], [13, 4],
      // T 基地
      [-30, 22], [-24, 21], [-12, 21], [-6, 22], [0, 21],
      [6, 22], [12, 21], [24, 21], [30, 22]
    ];

    return {
      id: 'dust_rush', name: '荒漠据点', tag: 'DUST RUSH', theme: '沙漠 · 开阔', bgm: 'desert', weather: 'sand',
      desc: '经典沙漠双点位：中路有高低差，A/B 各有一座可俯瞰的高台。',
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
     地图 2：运河货场 Canal Yard（v2 · 垂直重做）
     ------------------------------------------------------------
     结构：
       一层  地面货场。A 点在**西侧地面**，四周是仓库墙与集装箱，
             南北两个入口是错开的，任何直线都要拐一次。
       二层  一整块「平坦大钢板」x[3,33] z[-14,14]，顶面 y=4.0。
             B 点就在二层正中央（17, 4.0, 0）。
       A↔B   二层西沿向 A 方向挂一条 6m 宽、12m 长的缓坡：
             从 B 下坡 20 米左右就到 A，反过来从 A 也能直冲上 B。
       上下   出生点旁各一条 6m 宽缓坡（T 侧 z24→14 / CT 侧 z-24→-14），
             另外 4 处陡梯（东南、东北、西侧南北各一）可以爬上二层。

     ⚠️ 为什么这次不用 stepsTo 上楼：
        stepsTo 每一级都是「从地面通到踏面」的实心方块，侧壁就是几米高的
        垂直墙。Bot 只要不是正对着楼梯轴线走，就会顶着楼梯侧面一直往前推，
        这就是之前「Bot 被楼梯卡住」的根因。现在全部改成 rampTo（每级 0.22m
        的缓坡）与 ladderRun（0.4m 级高 + 0.45m 踏面）；前者物理上等于地面
        缓缓抬起，后者踏步也小于 stepHeight，都不需要跳。
     ============================================================ */
  function buildCanalYard() {
    const b = new B();
    const wp = [];
    const SITE_B_Y = 4.0;

    b.floor(0, 0, 68, 54, 'concrete');
    b.wall(-33, -26, 33, -26, 8, 'concrete');
    b.wall(-33, 26, 33, 26, 8, 'concrete');
    b.wall(-33, -26, -33, 26, 8, 'concrete');
    b.wall(33, -26, 33, 26, 8, 'concrete');

    /* ================= 出生区隔墙 z = ±19 ================= */
    // 地面门 x[-10,-3]；坡道口 x[14,22]（坡道本体把这段填满，等同挡墙）
    b.wall(-33, 19, -10, 19, 5, 'brick');
    b.wall(-3, 19, 5, 19, 5, 'brick');
    b.wall(5, 19, 14, 19, 5, 'brick');
    b.wall(22, 19, 33, 19, 5, 'brick');
    b.wall(-33, -19, -10, -19, 5, 'brick');
    b.wall(-3, -19, 5, -19, 5, 'brick');
    b.wall(5, -19, 16.5, -19, 5, 'brick');
    b.wall(19.5, -19, 33, -19, 5, 'brick');

    /* ================= 二层大平台 ================= */
    b.box(18, 3.7, 0, 30, 0.6, 28, 'grate');       // 顶面 y=4.0
    // 立柱（避开站点与主要走位线）
    const pillars = [[7, -11], [7, 0], [7, 11], [17, -11], [17, 11], [27, -11], [27, 0], [27, 11]];
    for (const q of pillars) b.box(q[0], 1.7, q[1], 0.42, 3.4, 0.42, 'scaffold');
    // 二层边缘的钢护栏（留出坡道与陡梯口）
    b.box(18, 4.5, -14, 26.2, 1.0, 0.16, 'scaffold');
    b.box(18, 4.5, 14, 26.2, 1.0, 0.16, 'scaffold');

    /* ================= 上下二层的坡道 ================= */
    // ① T 出生点旁（南侧）：z 24 → 14，6m 宽
    b.rampTo(18, 24, 0, -1, 10, 6, 0, SITE_B_Y, 'grate');
    // ② CT 出生点旁（北侧）：z -24 → -14
    //    （收窄到 3m：形成 CT 可据守的咽喉，T 不易从北侧包抄 B 点，给 CT 防守优势）
    b.rampTo(18, -24, 0, 1, 10, 3, 0, SITE_B_Y, 'grate');
    // ③ A ↔ B 的快速坡道：二层西沿 x=3 向 A 方向下到地面 x=-9
    b.rampTo(3, 0, -1, 0, 12, 6, SITE_B_Y, 0, 'grate');
    // ④ 四处陡梯（爬上去的那种），分布在地图其他位置
    b.ladderRun(28, 18.6, 0, -1, 0, SITE_B_Y, 1.7, 'scaffold');   // 东南
    b.ladderRun(28, -18.6, 0, 1, 0, SITE_B_Y, 1.7, 'scaffold');   // 东北
    b.ladderRun(-1.6, 9, 1, 0, 0, SITE_B_Y, 1.7, 'scaffold');     // 西侧（南）
    b.ladderRun(-1.6, -9, 1, 0, 0, SITE_B_Y, 1.7, 'scaffold');    // 西侧（北）

    /* ================= A 点（西侧地面仓库） ================= */
    b.wall(-30, -8, -14, -8, 5, 'brick');           // 北墙西段
    b.wall(-11, -8, -6, -8, 5, 'brick');            // 北墙东段（缺口 x[-14,-11]）
    b.wall(-30, 8, -18, 8, 5, 'brick');             // 南墙西段
    b.wall(-15, 8, -6, 8, 5, 'brick');              // 南墙东段（缺口 x[-18,-15]）
    b.wall(-6, -8, -6, -3, 5, 'brick');             // 东墙上半
    b.wall(-6, 3, -6, 8, 5, 'brick');               // 东墙下半（缺口 z[-3,3] 正对 A 坡）
    b.decal(-19, 0, 10, 10, 'site_a', 0.06, { uvScale: 10 });
    // A 点：吊装完成的核电设备（已落地的重要设施，带核辐射标识）
    b.box(-23, 1.4, -4, 3.2, 2.8, 2.2, 'metal');      // 左设备主机
    b.box(-23, 1.4, 4, 3.2, 2.8, 2.2, 'metal');       // 右设备主机
    b.box(-23, 1.4, -4, 3.3, 3.0, 2.3, 'nuclear', { solid: false, uvScale: 2.3 });  // 核辐射标贴
    b.box(-23, 1.4, 4, 3.3, 3.0, 2.3, 'nuclear', { solid: false, uvScale: 2.3 });
    b.box(-15.5, 0.8, 0, 2.2, 1.6, 2.2, 'crate');     // 吊装垫木/托盘
    b.box(-19, 0.9, -5.5, 3.4, 0.9, 1.4, 'crate');
    // 地面核辐射警戒标（放在 A 字旁，不遮挡 A 标识）
    b.decal(-19, -6, 3, 3, 'nuclear', 0.04, { uvScale: 3 });

    /* ================= 中央走廊两侧的仓库墙（挡视线） ================= */
    b.wall(-16, 4, 2, 4, 5, 'brick');
    b.wall(-22, -4, -4, -4, 5, 'brick');

    /* ================= 一层货场（含二层底下） ================= */
    const crates = [
      [-27, 14, 5.0, 2.6, 2.6], [-27, -14, 5.0, 2.6, 2.6],
      [-20, 13, 4.0, 2.6, 2.2], [-20, -13, 4.0, 2.6, 2.2],
      [5, 6, 3.0, 1.6, 3.0], [5, -6, 3.0, 1.6, 3.0],
      [11, -4, 2.4, 1.6, 2.4], [11, 4, 2.4, 1.6, 2.4],
      [24, -12, 3.4, 1.6, 2.4], [24, 12, 3.4, 1.6, 2.4],
      [31, -10, 2.6, 2.6, 2.6], [31, 10, 2.6, 2.6, 2.6],
      [-27, 22, 3.0, 2.2, 3.0], [-27, -22, 3.0, 2.2, 3.0],
      [24, 22, 3.0, 2.2, 3.0], [24, -22, 3.0, 2.2, 3.0]
    ];
    for (const c of crates) b.box(c[0], c[3] / 2, c[1], c[2], c[3], c[4], 'accent_t');
    // 架空通风管（离地 3.0m，从下面走得过去）
    b.ductRun(-14, 3.0, 12, 8, 0.9, true, 'duct');
    b.ductRun(20, 3.0, -10, 8, 0.9, true, 'duct');

    /* ================= 二层 B 点 ================= */
    b.decal(17, 0, 10, 10, 'site_b', 4.03, { uvScale: 10 });
    // 龙门吊：两根立柱 + 横梁 + 小车，横跨 B 点正上方（B 点即吊起的核反应堆）
    b.box(11, 4.9, 0, 0.9, 9.8, 0.9, 'scaffold');       // 西立柱（架在二层上，顶到 9.8）
    b.box(23, 4.9, 0, 0.9, 9.8, 0.9, 'scaffold');       // 东立柱
    b.box(17, 9.8, 0, 12.8, 0.55, 0.7, 'scaffold');     // 横梁
    b.box(17, 9.3, 0, 2.6, 0.7, 1.1, 'metal');          // 起重小车
    b.box(17, 8.4, 0, 0.24, 1.8, 0.24, 'metal');        // 吊索（从横梁垂下）
    b.box(17, 8.4, 0, 0.24, 1.8, 0.24, 'metal', { solid: false });
    // B 点：吊在龙门吊上的核反应堆（贵重货物，悬在半空）
    //   反应堆底 6.2，离二层顶面 4.0 有 2.2m 净空，玩家（身高 1.78m）能
    //   直接从反应堆正下方穿过、站到 B 点中心下包，抬头就是吊着的反应堆。
    b.box(17, 7.3, 0, 3.4, 2.2, 3.4, 'metal');          // 反应堆主体（底 6.2，顶 8.4）
    b.box(17, 8.7, 0, 1.0, 0.6, 1.0, 'scaffold');       // 顶部吊耳（连接吊索）
    b.box(17, 7.3, 0, 3.5, 2.4, 3.5, 'nuclear', { solid: false, uvScale: 3.5 });  // 外侧核辐射标贴
    // 二层上的集装箱（给大钢板一点层次，也是掩体）
    b.box(9, 5.0, -10, 4.6, 2.0, 2.6, 'accent_t');
    b.box(26, 5.0, 9, 4.6, 2.0, 2.6, 'accent_ct');
    b.box(24, 4.7, -9, 3.0, 1.4, 2.0, 'crate');
    // 二层边缘的警示条（纯贴花，不挡人）
    b.decal(18, 13.4, 26.0, 0.6, 'hazard', 4.04);
    b.decal(18, -13.4, 26.0, 0.6, 'hazard', 4.04);
    for (let x = 5; x <= 31; x += 6) {
      b.box(x, 4.5, 14, 0.16, 1.0, 0.16, 'scaffold');
      b.box(x, 4.5, -14, 0.16, 1.0, 0.16, 'scaffold');
    }

    /* ================= 路点 ================= */
    const groundGrid = [
      [-30, -16], [-30, -8], [-30, 0], [-30, 8], [-30, 16],
      [-24, -16], [-24, -11], [-24, 0], [-24, 11], [-24, 16],
      [-16, -15], [-16, -11], [-15, 0], [-16, 11], [-16, 15],
      [-9, -16], [-9, -10], [-9, 0], [-9, 10], [-9, 16],
      // x=-4 那一列正好在 A↔B 坡道上面，不能再放地面路点
      [-4, -16], [-4, -10], [-4, 10], [-4, 16]
    ];
    for (const p of groundGrid) wp.push([p[0], 0, p[1]]);

    for (const x of [-8, 0, 8]) { wp.push([x, 0, 22]); wp.push([x, 0, -22]); }
    wp.push([-7, 0, 17]);  wp.push([0, 0, 16]);
    wp.push([-7, 0, -17]); wp.push([0, 0, -16]);
    wp.push([14, 0, 22]); wp.push([14, 0, -22]);
    // 二层沿口与陡梯底（这里离出生区木箱只有 4m，放 z=21 会被箱子挡住视线 = 死点）
    wp.push([20, 0, 17]); wp.push([20, 0, -17]);
    wp.push([28, 0, 17]); wp.push([28, 0, -17]);

    for (const x of [6, 13, 20, 27]) {
      for (const z of [-12, -6, 0, 6, 12]) wp.push([x, 0, z]);
    }

    const rampWp = (x0, z0, dx, dz, len, y0, y1) => {
      const n = Math.max(2, Math.round(len / 2.2));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        wp.push([+(x0 + dx * len * t).toFixed(2), +(y0 + (y1 - y0) * t).toFixed(2),
                 +(z0 + dz * len * t).toFixed(2)]);
      }
    };
    rampWp(18, 24, 0, -1, 10, 0, SITE_B_Y);
    rampWp(18, -24, 0, 1, 10, 0, SITE_B_Y);
    rampWp(3, 0, -1, 0, 12, SITE_B_Y, 0);

    // 陡梯中继点：y 必须等于该处踏面的真实高度（0.4m 一级）
    for (const L of [[28, 18.6, 0, -1], [28, -18.6, 0, 1]]) {
      wp.push([L[0], 1.6, L[1] + L[3] * 1.6]);
      wp.push([L[0], 2.8, L[1] + L[3] * 3.1]);
    }
    for (const z of [9, -9]) {
      wp.push([0.4, 2.0, z]);
      wp.push([1.6, 3.2, z]);
    }

    for (const x of [6, 11, 17, 23, 29]) {
      for (const z of [-12, -6, 0, 6, 12]) wp.push([x, SITE_B_Y, z]);
    }
    wp.push([4, SITE_B_Y, 0]);
    wp.push([31, SITE_B_Y, 10]);
    wp.push([31, SITE_B_Y, -10]);

    return {
      id: 'canal_yard', name: '运河货场', tag: 'CANAL YARD', theme: '城市 · 垂直', bgm: 'canal', weather: 'dust',
      desc: '两层货场：A 在西侧地面仓库，B 在二层大钢板正中；出生点旁各有缓坡，另有四处陡梯上二层。',
      env: {
        sunDir: [-0.35, 0.86, 0.36], sunColor: [0.70, 0.72, 0.74],
        ambient: [0.54, 0.57, 0.62], fogColor: [0.66, 0.70, 0.74],
        fogDensity: 0.015, skyTop: [0.36, 0.48, 0.62], skyBottom: [0.74, 0.78, 0.80]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 24], [-4, 25], [0, 24], [4, 25], [8, 24]],
        CT: [[-8, -24], [-4, -25], [0, -24], [4, -25], [8, -24]]
      },
      sites: [
        { id: 'A', pos: [-19, 0, 0], radius: 5.0 },
        { id: 'B', pos: [17, SITE_B_Y, 0], radius: 5.5 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 3：雨林要塞 Jungle Fort（v2 · 河流 / 吊桥 / 缓坡栈道）
     ------------------------------------------------------------
     一条南北向的河谷把战场切成东西两半：
       西岸  石垒与巨树，A 点在 (-20, 0, 0) 的苔石庭院里
       东岸  高脚长屋，B 点在 (20, 1.6, 0) 的木质平台上
       河床  逐级下沉到 -1.2m，可以涉水横穿，但只露个头（有代价的捷径）
       过河  南北各一座**吊桥**（桥面 y=3.0，两头接缓坡栈道），
             中间一段倒伏巨木横在河道上方，正好挡死出生点对穿视线
     A/B 到两个出生点的水平距离都是 30m，完全镜像。
     ============================================================ */
  function buildJungleFort() {
    const b = new B();
    const wp = [];

    /* ---- 地面：在河谷两侧分别铺板，中间留出河床 ---- */
    b.floor(0, 22.5, 60, 5, 'moss_floor');            // 南岸（T 侧）
    b.floor(0, -22.5, 60, 5, 'moss_floor');           // 北岸（CT 侧）
    b.floor(-18, 0, 24, 40, 'moss_floor');            // 西岸 x[-30,-6]
    b.floor(18, 0, 24, 40, 'moss_floor');             // 东岸 x[6,30]
    // 河床：-0.3 / -0.7 / -1.2 三级下沉，每级都在 stepHeight 之内，
    // 所以能走下去也能走上来（0.5 / 0.4 / 0.5），不会有人卡在河底。
    // ⚠️ 每级只能降 0.24m：stepHeight 是 0.46，降到 0.5m 一级后
    //    Bot 能走下去却爬不上来，会卡在河心反复挣扎（实测包匪在河岸来回蹭了 20 秒）。
    for (let i = 0; i < 5; i++) {
      const w = 1.2;
      const d = -0.24 * (i + 1);
      const off = 6 - w * (i + 0.5);
      b.floor(-off, 0, w, 40, 'riverbed', d);
      b.floor(off, 0, w, 40, 'riverbed', d);
    }
    b.floor(0, 0, 2.4, 40, 'riverbed', -1.2);
    // 水面（非碰撞，只是贴在 -0.30 的一层；河心水深约 0.9m）
    b.decal(0, 0, 11.8, 40, 'water', -0.30);

    /* ---- 外圈：雨林绝壁 ---- */
    b.wall(-30, -25, 30, -25, 9, 'bark');
    b.wall(-30, 25, 30, 25, 9, 'bark');
    b.wall(-30, -25, -30, 25, 9, 'bark');
    b.wall(30, -25, 30, 25, 9, 'bark');

    /* ============================================================
       南北两座吊桥：桥面 y=3.0，两头各接一条 6m 缓坡栈道
       ============================================================ */
    for (const bz of [-15, 15]) {
      const dir = bz > 0 ? -1 : 1;   // 缓坡往河心方向抬升
      b.rampTo(-13, bz, 1, 0, 6, 3.4, 0, 3.0, 'plank');      // 西岸上桥坡
      b.rampTo(13, bz, -1, 0, 6, 3.4, 0, 3.0, 'plank');      // 东岸上桥坡
      b.ropeBridge(-7, bz, 7, bz, 3.0, 3.4, 'plank');        // 吊桥本体
      // 桥头立柱（视觉锚点，也让桥看起来是"架"起来的）
      b.box(-7.4, 1.5, bz, 0.5, 3.0, 0.5, 'bark');
      b.box(7.4, 1.5, bz, 0.5, 3.0, 0.5, 'bark');
      void dir;
    }

    /* ---- 中央涉水点：河底的踏石 + 横在河上的倒伏巨木 ---- */
    // 巨木正好挡死「出生点顺着河道对穿」的视线（最高点 2.6m）
    // 用两段递减的树干叠出圆润的轮廓，看起来才是倒下的树而不是一堵墙
    b.box(0, 0.5, 3.6, 12.8, 3.0, 2.2, 'bark');
    b.box(0, 2.2, 3.6, 12.2, 0.9, 1.7, 'bark');
    b.box(0, 2.75, 3.6, 10.6, 0.4, 1.1, 'bark');
    // 树干上的青苔
    b.box(-3, 2.5, 3.6, 3.4, 0.22, 0.9, 'leaf', { solid: false });
    // 河床两侧的湿滑卵石
    for (let i = 0; i < 6; i++) {
      b.box(-5.2 + i * 2.1, -0.75, -2 - i * 5.2, 1.6, 0.5, 1.6, 'bark', { solid: false });
    }

    /* ============================================================
       A 点：西岸苔石庭院
       ============================================================ */
    b.wall(-26, 8, -14, 8, 4, 'bark');         // 南垒
    b.wall(-12, 8, -6, 8, 4, 'bark');
    b.wall(-26, -8, -17, -8, 4, 'bark');       // 北垒（缺口错开）
    b.wall(-15, -8, -6, -8, 4, 'bark');
    b.decal(-20, 0, 11, 11, 'site_a', 0.02, { uvScale: 11 });
    b.decal(-20, 0, 8, 8, 'moss_floor', 0.04);
    // 庭院里的石台（可站上去，高 0.9）
    b.platform(-20, 0, 5, 5, 0.9, 'sandstone');
    b.rampTo(-17.5, 0, 1, 0, 3.0, 2.4, 0.9, 0, 'sandstone');
    // 倒伏巨木当成掩体
    b.box(-24, 0.6, 4, 1.4, 1.2, 6.0, 'bark');
    b.box(-15, 0.6, -4, 1.4, 1.2, 5.0, 'bark');

    /* ============================================================
       B 点：东岸高脚长屋（1.6m 高的木台）
       ============================================================ */
    b.box(20.5, 0.8, 0, 11, 1.6, 14, 'plank');      // 台面 x[15,26] z[-7,7]
    for (const s of [[15.6, -6.4], [15.6, 6.4], [25.4, -6.4], [25.4, 6.4]]) {
      b.box(s[0], 0.4, s[1], 0.5, 0.8, 0.5, 'bark');
    }
    b.rampTo(15, 0, -1, 0, 5.0, 3.6, 1.6, 0, 'plank');    // 西侧缓坡下到河岸
    b.rampTo(20, -7, 0, -1, 4.0, 3.6, 1.6, 0, 'plank');   // 北侧缓坡下到岸上
    b.decal(20, 0, 9, 9, 'site_b', 1.63, { uvScale: 9 });
    // 长屋的顶棚（半开放，留出中间的采光口）
    b.box(20.5, 4.4, -5.4, 11, 0.3, 3.2, 'plank');
    b.box(20.5, 4.4, 5.4, 11, 0.3, 3.2, 'plank');
    // 台面上的木箱
    b.box(22, 2.4, -4, 2.0, 1.6, 2.0, 'crate');
    b.box(18, 2.4, 4, 2.0, 1.6, 2.0, 'crate');

    /* ============================================================
       两岸中段的石垒（挡住顺河对穿的斜线）
       ============================================================ */
    b.wall(-17, 6, -8, 6, 4, 'sandstone');
    b.wall(-22, -6, -12, -6, 4, 'sandstone');
    b.wall(9, 6, 17, 6, 4, 'sandstone');
    b.wall(13, -6, 22, -6, 4, 'sandstone');

    /* ============================================================
       出生区与掩体
       ============================================================ */
    b.box(-18, 1, -21, 3.4, 2, 2.6, 'crate');
    b.box(18, 1, -21, 3.4, 2, 2.6, 'crate');
    b.box(-18, 1, 21, 3.4, 2, 2.6, 'crate');
    b.box(18, 1, 21, 3.4, 2, 2.6, 'crate');
    b.box(-26, 0.6, -16, 2.0, 1.2, 2.0, 'crate');
    b.box(26, 0.6, 16, 2.0, 1.2, 2.0, 'crate');
    b.box(-9, 0.6, 12, 2.0, 1.2, 2.4, 'crate');
    b.box(9, 0.6, -12, 2.0, 1.2, 2.4, 'crate');

    /* ============================================================
       雨林装饰：巨树 / 藤蔓 / 落叶
       ============================================================ */
    const trees = [
      [-27, -20, 1.8, 16], [27, -20, 1.7, 15], [-27, 20, 1.8, 17], [27, 20, 1.7, 16],
      [-27.5, -2, 1.5, 14], [27.5, 2, 1.5, 14],
      [-9.5, -18, 1.3, 13], [9.5, 18, 1.3, 13],
      [-9.5, 18, 1.2, 12], [9.5, -18, 1.2, 12]
    ];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      b.tree(t[0], t[1], t[2], t[3], 600 + i);
    }
    b.vines(-29.4, 0, 40, 8.0, 3.2, 701);
    b.vines(29.4, 0, 40, 8.0, 3.0, 703);
    b.vines(0, -24.4, 24, 8.0, 2.8, 705);
    b.vines(0, 24.4, 24, 8.0, 2.6, 707);
    // 岸边蕨类（纯装饰）
    for (let i = 0; i < 10; i++) {
      b.box(-7.4, 0.35, -18 + i * 4, 1.4, 0.7, 1.4, 'leaf', { solid: false });
      b.box(7.4, 0.35, -16 + i * 4, 1.4, 0.7, 1.4, 'leaf', { solid: false });
    }

    /* ============================================================
       路点
       ============================================================ */
    // 出生区
    for (const x of [-8, 0, 8]) { wp.push([x, 0, 22]); wp.push([x, 0, -22]); }
    wp.push([-6, 0, 19]); wp.push([6, 0, 19]);
    wp.push([-6, 0, -19]); wp.push([6, 0, -19]);

    // 西岸地面
    // ⚠️ 别用 z=±14：那是 z=±15 吊桥引桥坡道的踏面范围，落点会被吸到坡上
    for (const x of [-26, -20, -14, -10]) {
      for (const z of [-20, -13, -2, 4, 10, 13, 20]) wp.push([x, 0, z]);
    }
    wp.push([-20, 0.9, 0]);   // A 点石台顶
    // 东岸地面
    // 高脚长屋占了 x[15,26] z[-7,7]（实心台体），网格必须绕开它
    for (const x of [10, 16, 22, 26]) {
      for (const z of [-20, -13, -9, 9, 13, 20]) wp.push([x, 0, z]);
    }
    wp.push([20, 1.6, 0]);    // B 点长屋台面
    wp.push([18, 1.6, -5]); wp.push([23, 1.6, 5]);

    // 河床（涉水）
    for (const z of [-12, -8, 0, 8, 12]) { wp.push([0, -1.2, z]); }
    wp.push([-4, -0.48, 0]); wp.push([4, -0.48, 0]);

    // 吊桥 + 引桥缓坡
    const rampWp = (x0, z0, dx, dz, len, y0, y1) => {
      const n = Math.max(2, Math.round(len / 2.2));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        wp.push([+(x0 + dx * len * t).toFixed(2), +(y0 + (y1 - y0) * t).toFixed(2),
                 +(z0 + dz * len * t).toFixed(2)]);
      }
    };
    for (const bz of [-15, 15]) {
      rampWp(-13, bz, 1, 0, 6, 0, 3.0);
      rampWp(13, bz, -1, 0, 6, 0, 3.0);
      wp.push([-3.5, 3.0, bz]); wp.push([0, 3.0, bz]); wp.push([3.5, 3.0, bz]);
    }
    // B 点台面的两条缓坡
    rampWp(15, 0, -1, 0, 5, 1.6, 0);
    rampWp(20, -7, 0, -1, 4, 1.6, 0);

    return {
      id: 'jungle_fort', name: '雨林要塞', tag: 'JUNGLE FORT', theme: '雨林 · 湿热', bgm: 'jungle', weather: 'leaf',
      desc: '河谷贯穿战场：A 在西岸苔石庭院，B 在东岸高脚长屋；南北两座吊桥跨河，中间可以踩踏石涉水。',
      env: {
        sunDir: [0.32, 0.74, 0.36], sunColor: [0.78, 0.86, 0.60],
        ambient: [0.44, 0.52, 0.42], fogColor: [0.50, 0.62, 0.46],
        fogDensity: 0.0150, skyTop: [0.26, 0.42, 0.30], skyBottom: [0.62, 0.72, 0.54]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 22], [-4, 23], [0, 22], [4, 23], [8, 22]],
        CT: [[-8, -22], [-4, -23], [0, -22], [4, -23], [8, -22]]
      },
      sites: [
        { id: 'A', pos: [-20, 0, 0], radius: 5.0 },
        { id: 'B', pos: [20, 1.6, 0], radius: 5.0 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 4：冰封禁区 Ice World（经典 CS Ice World 风格）
     中央高台即炸弹点，四面台阶上下，雪地开阔 + 木箱掩体
     ============================================================ */
  function buildIceWorld() {
    const b = new B();
    b.floor(0, 0, 68, 54, 'snow');

    // 外墙
    b.wall(-33, -26, 33, -26, 8, 'ice_wall');
    b.wall(-33, 26, 33, 26, 8, 'ice_wall');
    b.wall(-33, -26, -33, 26, 8, 'ice_wall');
    b.wall(33, -26, 33, 26, 8, 'ice_wall');

    // CT 隔墙 z=-13：门洞在 x = -20 / 0 / 20
    b.wall(-33, -13, -24, -13, 6, 'ice_wall');
    b.wall(-16, -13, -4, -13, 6, 'ice_wall');
    b.wall(4, -13, 16, -13, 6, 'ice_wall');
    b.wall(24, -13, 33, -13, 6, 'ice_wall');
    // T 隔墙 z=13：门洞同样在 x = -20 / 0 / 20
    b.wall(-33, 13, -24, 13, 6, 'ice_wall');
    b.wall(-16, 13, -4, 13, 6, 'ice_wall');
    b.wall(4, 13, 16, 13, 6, 'ice_wall');
    b.wall(24, 13, 33, 13, 6, 'ice_wall');

    /* ---- 中央高台（炸弹点就在正中间）---- */
    b.platform(0, 0, 16, 14, 1.2, 'snow');         // x[-8,8] z[-7,7]

    /* ---- 包点围墙：四面各留 5m 缺口，正好对齐四边的台阶 ----
       ⚠️ 缺口必须和 stepsTo 的位置一致，否则玩家上不了包点。
          台阶：南/北在 x[-2.5,2.5]，东/西在 z[-2.5,2.5]。
       高度 2.0m（台面 1.2 → 顶 3.2），既挡出生点的平视视线，
       又不会完全封死投掷物的抛射。 */
    b.box(-5.5, 2.2, -7, 5.0, 2.0, 0.7, 'ice_wall');
    b.box(5.5, 2.2, -7, 5.0, 2.0, 0.7, 'ice_wall');
    b.box(-5.5, 2.2, 7, 5.0, 2.0, 0.7, 'ice_wall');
    b.box(5.5, 2.2, 7, 5.0, 2.0, 0.7, 'ice_wall');
    b.box(-8, 2.2, -5, 0.7, 2.0, 4.0, 'ice_wall');
    b.box(-8, 2.2, 5, 0.7, 2.0, 4.0, 'ice_wall');
    b.box(8, 2.2, -5, 0.7, 2.0, 4.0, 'ice_wall');
    b.box(8, 2.2, 5, 0.7, 2.0, 4.0, 'ice_wall');

    /* ---- 包点内部的错位挡墙 ----
       ⚠️ 四面缺口都开在中间（台阶就在中间），光靠外墙挡不住出生点的
          直线：从 (0,±24) 拉一条线，正好从南北两个缺口穿过去。
          这里在缺口内侧再错一格：北侧挡左半边、南侧挡右半边，
          射线要拐两次，人走则从另一侧绕过。 */
    b.box(3.0, 2.2, -4.6, 8.0, 2.4, 1.4, 'ice_wall');    // 北墙挡右半边（x ≥ -1）
    b.box(-3.0, 2.2, 4.6, 8.0, 2.4, 1.4, 'ice_wall');    // 南墙挡左半边（x ≤ 1）
    // 两道墙在 x∈[-1,1] 上重叠 → 中线上的任何直线都必然撞到其中一道；
    // 想过去只能先进包点、横移到另一侧再出，通道因此变成 Z 字。
    // 四面用缓坡而不是台阶：台阶的侧壁是 1.2m 的竖直面，Bot 侧向接近会顶住
    b.rampTo(0, 7, 0, 1, 2.4, 5, 1.2, 0, 'snow');       // 南
    b.rampTo(0, -7, 0, -1, 2.4, 5, 1.2, 0, 'snow');     // 北
    b.rampTo(-8, 0, -1, 0, 2.4, 5, 1.2, 0, 'snow');     // 西
    b.rampTo(8, 0, 1, 0, 2.4, 5, 1.2, 0, 'snow');       // 东

    /* ---- 东西两侧冰台：两个包点 ----
       ⚠️ 原来全图只有一个中央包点，Bot 一开局只能全往中间冲，没有任何战术可言。
          现在改成**点对称的两个点**：A 在西台（CT 一侧近），B 在东台（T 一侧近），
          中央高台降级为争夺高地 —— 双方都够不到它，谁先占谁有视野。 */
    b.platform(-25, -5, 10, 10, 1.2, 'snow');       // x[-30,-20] z[-10,0]
    b.rampTo(-20, -5, 1, 0, 3.2, 4.5, 1.2, 0, 'snow');
    b.platform(25, 5, 10, 10, 1.2, 'snow');         // x[20,30] z[0,10]
    b.rampTo(20, 5, -1, 0, 3.2, 4.5, 1.2, 0, 'snow');
    // 台面上的冰墙掩体（打这个点时有地方躲）
    b.box(-27, 2.1, -8.5, 4.0, 1.8, 0.7, 'ice_wall');
    b.box(-27, 2.1, -1.5, 4.0, 1.8, 0.7, 'ice_wall');
    b.box(27, 2.1, 1.5, 4.0, 1.8, 0.7, 'ice_wall');
    b.box(27, 2.1, 8.5, 4.0, 1.8, 0.7, 'ice_wall');
    b.decal(-25, -5, 9, 9, 'site_a', 1.23, { uvScale: 9 });
    b.decal(25, 5, 9, 9, 'site_b', 1.23, { uvScale: 9 });

    /* ---- 高台上的木箱（站在顶面 1.2 上，底面贴台面）---- */
    b.box(-5, 2.2, -4, 2, 2, 2, 'crate');
    b.box(5, 2.2, 4, 2, 2, 2, 'crate');
    b.box(-5, 2.2, 4, 2, 2, 2, 'crate');
    b.box(5, 2.2, -4, 2, 2, 2, 'crate');

    /* ---- 雪地木箱掩体 ---- */
    b.box(-20, 1, -5, 2.4, 2, 2.4, 'crate');
    b.box(20, 1, 5, 2.4, 2, 2.4, 'crate');
    b.box(-13, 1, -9, 2.4, 2, 2.4, 'crate');
    b.box(13, 1, 9, 2.4, 2, 2.4, 'crate');
    b.box(-13, 1, 9, 2.4, 2, 2.4, 'crate');
    b.box(13, 1, -9, 2.4, 2, 2.4, 'crate');
    b.box(-25, 1, 10, 2.4, 2, 2.4, 'crate');
    b.box(25, 1, -10, 2.4, 2, 2.4, 'crate');

    /* ---- 出生区掩体 ---- */
    b.box(-24, 1, -21, 3, 2, 3, 'crate');
    b.box(24, 1, -21, 3, 2, 3, 'crate');
    b.box(-24, 1, 21, 3, 2, 3, 'crate');
    b.box(24, 1, 21, 3, 2, 3, 'crate');
    b.box(-29, 0.8, -16, 2.4, 1.6, 2.4, 'crate');
    b.box(29, 0.8, 16, 2.4, 1.6, 2.4, 'crate');

    // 包点铺一层压实的冰面，和周围雪地区分开（中央高台已是争夺高地，不再是包点）
    b.decal(0, 0, 12, 11, 'ice_wall', 0.035);

    /* ==== 主题装饰：雪丘、冰柱、冰墙 ==== */
    // 地面雪丘（纯装饰）
    const drifts = [[-16, 14], [-4, 17], [10, 15], [22, 12], [-26, 8],
                    [16, -16], [-12, -16], [26, -15], [6, 10], [-9, -8], [0, 20]];
    for (let i = 0; i < drifts.length; i++) {
      b.snowDrift(drifts[i][0], drifts[i][1], 4.2, 0.8, 700 + i);
    }

    // 冰墙掩体：半透明的冰棱块，既好看又能挡子弹
    b.box(-30, 1.1, -2, 1.2, 2.2, 6, 'ice_wall');
    b.box(30, 1.1, 2, 1.2, 2.2, 6, 'ice_wall');
    b.box(-6, 0.9, -18, 7, 1.8, 1.0, 'ice_wall');
    b.box(6, 0.9, 18, 7, 1.8, 1.0, 'ice_wall');

    // 外墙顶部的冰柱（从墙顶向下垂，纯装饰）
    b.icicles(-18, -25.4, 12, 8.0, 2.4, 801);
    b.icicles(14, 25.4, 12, 8.0, 2.2, 803);
    b.icicles(-32.4, -6, 14, 8.0, 2.6, 805);
    b.icicles(32.4, 8, 14, 8.0, 2.4, 807);

    // 中央高台四周的冰棱群（贴地，装饰）
    b.icicles(-8.6, 7.6, 3.2, 1.2, 0.9, 811);
    b.icicles(8.6, -7.6, 3.2, 1.2, 0.9, 813);

    // 高台上覆盖的积雪（薄层，纯装饰）
    b.box(0, 1.28, 0, 15.2, 0.16, 13.2, 'snow', { solid: false });
    b.box(-25, 1.28, -5, 7.4, 0.16, 7.4, 'snow', { solid: false });
    b.box(25, 1.28, 5, 7.4, 0.16, 7.4, 'snow', { solid: false });

    const wp = [
      // CT 基地（北侧长廊）
      [-28, -22], [-22, -22], [-16, -22], [-10, -22], [0, -22],
      [10, -22], [16, -22], [22, -22], [28, -22],
      // CT → 中场（三个门洞）
      [-20, -17], [-20, -13], [-20, -9],
      [0, -17], [0, -13], [0, -9],
      [20, -17], [20, -13], [20, -9],
      // 西侧长廊
      [-30, -18], [-30, -13], [-30, -8], [-30, -3], [-30, 3], [-30, 8], [-30, 13], [-30, 18],
      // 东侧长廊
      [30, -18], [30, -13], [30, -8], [30, -3], [30, 3], [30, 8], [30, 13], [30, 18],
      // 西侧冰台（A 点）：台面 x[-30,-20] z[-10,0]，y=1.2
      [-25, -13], [-25, -9],
      [-28, 1.2, -8], [-28, 1.2, -2], [-25, 1.2, -8], [-25, 1.2, -2], [-22, 1.2, -5],
      [-20.4, 1.2, -5], [-19.6, 1.0, -5], [-18.8, 0.6, -5], [-18.0, 0.2, -5],
      // 东侧冰台（B 点）：台面 x[20,30] z[0,10]，y=1.2
      [25, 1.2, 2], [25, 1.2, 8], [28, 1.2, 2], [28, 1.2, 8], [22, 1.2, 5],
      [20.4, 1.2, 5], [19.6, 1.0, 5], [18.8, 0.6, 5], [18.0, 0.2, 5],
      [25, 13],
      // 中央高台四周的地面环
      [-11, -10], [-11, -5], [-11, 0], [-11, 5], [-11, 10],
      [11, -10], [11, -5], [11, 0], [11, 5], [11, 10],
      [-11, -12], [-5, -12], [0, -12], [5, -12], [11, -12],
      [-11, 12], [-5, 12], [0, 12], [5, 12], [11, 12],
      // 中央台阶（南 / 北 / 西 / 东，每面三级）
      [0, 1.2, 7.25], [0, 0.8, 7.75], [0, 0.4, 8.25],
      [0, 1.2, -7.25], [0, 0.8, -7.75], [0, 0.4, -8.25],
      [-8.25, 1.2, 0], [-8.75, 0.8, 0], [-9.25, 0.4, 0],
      [8.25, 1.2, 0], [8.75, 0.8, 0], [9.25, 0.4, 0],
      // 中央高台顶面（炸弹点）
      [0, 1.2, 0], [-6, 1.2, -5], [6, 1.2, -5], [-6, 1.2, 5], [6, 1.2, 5],
      [-3, 1.2, -6], [3, 1.2, 6],
      // T 基地（南侧长廊）
      [-28, 22], [-22, 22], [-16, 22], [-10, 22], [0, 22],
      [10, 22], [16, 22], [22, 22], [28, 22],
      // T → 中场（三个门洞）
      [-20, 17], [-20, 13], [-20, 9],
      [0, 17], [0, 13], [0, 9],
      [20, 17], [20, 13], [20, 9]
    ];

    return {
      id: 'ice_world', name: '冰封禁区', tag: 'ICE WORLD', theme: '雪原 · 中庭', bgm: 'ice', weather: 'snow',
      desc: '冰天雪地的开阔战场：A/B 分踞东西两座冰台，中央高台是争夺高地，四面缓坡上下。',
      env: {
        // 光照压到 ~0.91：平铺地面正对太阳，系数超过 1.3 会把地面打爆成纯白
        sunDir: [-0.32, 0.58, 0.42], sunColor: [0.74, 0.82, 0.94],
        ambient: [0.40, 0.46, 0.58], fogColor: [0.82, 0.88, 0.96],
        fogDensity: 0.0205, skyTop: [0.36, 0.52, 0.76], skyBottom: [0.88, 0.93, 0.98]
      },
      boxes: b.boxes,
      spawns: {
        T: [[-8, 24], [-4, 25], [0, 24], [4, 25], [8, 24]],
        CT: [[-8, -24], [-4, -25], [0, -24], [4, -25], [8, -24]]
      },
      sites: [
        { id: 'A', pos: [-25, 1.2, -5], radius: 4.5 },
        { id: 'B', pos: [25, 1.2, 5], radius: 4.5 }
      ],
      waypoints: wp
    };
  }

  const MAPS = [buildDustRush(), buildJungleFort(), buildCanalYard(), buildIceWorld()];
  MAPS.forEach((m, i) => { m.index = i; });

  MAPS.get = function (id) {
    for (const m of MAPS) if (m.id === id) return m;
    return MAPS[0];
  };
  MAPS.byIndex = function (i) { return MAPS[Math.max(0, Math.min(MAPS.length - 1, i | 0))]; };

  global.MAPS = MAPS;
  global.MapBuilder = B;
})(window);
