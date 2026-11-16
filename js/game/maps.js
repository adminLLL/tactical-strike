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
  B.prototype.decal = function (cx, cz, w, d, layer, y) {
    return this.box(cx, (y || 0.02), cz, w, 0.04, d, layer, { solid: false });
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

    b.decal(-20, -6, 9, 9, 'site_a');
    b.decal(20, -6, 9, 9, 'site_b');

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
     地图 2：运河货场 Canal Yard
     A 在西北，B 在东南，东西两侧长廊可轮转
     ============================================================ */
  function buildCanalYard() {
    const b = new B();
    b.floor(0, 0, 68, 54, 'concrete');
    b.wall(-33, -26, 33, -26, 8, 'concrete');
    b.wall(-33, 26, 33, 26, 8, 'concrete');
    b.wall(-33, -26, -33, 26, 8, 'concrete');
    b.wall(33, -26, 33, 26, 8, 'concrete');

    // CT 隔墙 z=-18（A门 / 中门 / 东廊门）
    b.wall(-33, -18, -30, -18, 6, 'brick');
    b.wall(-26, -18, -8, -18, 6, 'brick');
    b.wall(8, -18, 26, -18, 6, 'brick');
    b.wall(30, -18, 33, -18, 6, 'brick');
    // T 隔墙 z=18（西门 / 中门 / B门）
    b.wall(-33, 18, -30, 18, 6, 'brick');
    b.wall(-26, 18, -8, 18, 6, 'brick');
    b.wall(8, 18, 26, 18, 6, 'brick');
    b.wall(30, 18, 33, 18, 6, 'brick');

    /* ---- A 区（西北）x[-33,-20] z[-18,-2] ---- */
    b.wall(-20, -18, -20, -10, 6, 'brick');
    b.wall(-20, -6, -20, -2, 6, 'brick');
    b.wall(-33, -2, -30, -2, 5, 'brick');
    b.wall(-26, -2, -20, -2, 5, 'brick');
    b.box(-28, 1.3, -12, 4, 2.6, 2.6, 'metal');
    b.box(-24, 1.3, -14, 4, 2.6, 2.6, 'accent_ct');
    b.box(-24, 3.9, -14, 4, 2.6, 2.6, 'accent_ct');
    b.box(-31, 0.8, -6, 2.4, 1.6, 2.4, 'crate');
    b.platform(-27, -6, 5, 5, 0.9, 'concrete');
    b.stepsTo(-24.5, -6, 1, 0, 2, 0.45, 0.5, 'concrete', 3);

    /* ---- B 区（东南）x[20,33] z[2,18] ---- */
    b.wall(20, 2, 20, 8, 6, 'brick');
    b.wall(20, 12, 20, 18, 6, 'brick');
    b.wall(20, 2, 26, 2, 6, 'brick');
    b.box(24, 1.3, 6, 4, 2.6, 2.6, 'accent_t');
    b.box(28, 1.3, 9, 4, 2.6, 2.6, 'metal');
    b.box(28, 3.9, 9, 4, 2.6, 2.6, 'metal');
    
    b.platform(26, 14, 5, 5, 0.9, 'concrete');
    b.stepsTo(26, 11.5, 0, -1, 2, 0.45, 0.5, 'concrete', 3);

    /* ---- 侧廊 ---- */
    b.wall(26, -18, 26, 2, 6, 'brick');
    b.wall(-26, -2, -26, 18, 6, 'brick');

    /* ---- 中央货场 ---- */
    b.box(-4, 1.3, -4, 6, 2.6, 2.6, 'accent_t');
    b.box(4, 1.3, 4, 6, 2.6, 2.6, 'accent_ct');
    b.box(4, 3.9, 4, 6, 2.6, 2.6, 'accent_ct');
    b.box(-4, 3.9, -4, 6, 2.6, 2.6, 'accent_t');
    b.platform(0, 0, 7, 7, 1.2, 'metal');
    b.stepsTo(-3.5, 0, -1, 0, 3, 0.4, 0.5, 'metal', 5);
    b.stepsTo(3.5, 0, 1, 0, 3, 0.4, 0.5, 'metal', 5);
    b.box(-11, 0.8, 8, 2.4, 1.6, 2.4, 'crate');
    b.box(9, 0.8, -8, 2.4, 1.6, 2.4, 'crate');
    b.box(0, 0.8, 13, 3, 1.6, 3, 'crate');
    b.box(0, 0.8, -13, 3, 1.6, 3, 'crate');
    b.box(-12, 0.8, -6, 2.4, 1.6, 2.4, 'crate');
    b.box(12, 0.8, 6, 2.4, 1.6, 2.4, 'crate');

    // 出生点掩体（贴墙放置）
    b.box(-18, 1, -22, 3, 2, 3, 'crate');
    b.box(18, 1, -22, 3, 2, 3, 'crate');
    b.box(-18, 1, 22, 3, 2, 3, 'crate');
    b.box(18, 1, 22, 3, 2, 3, 'crate');
    b.box(-31, 0.8, -19, 2.4, 1.6, 2.4, 'crate');
    b.box(30, 0.8, 20, 2.4, 1.6, 2.4, 'crate');

    // 顶棚
    b.box(29.5, 4.6, -8, 6, 0.3, 18, 'metal');
    b.box(-29.5, 4.6, 8, 6, 0.3, 18, 'metal');

    b.decal(-27, -11, 9, 9, 'site_a');
    b.decal(27, 11, 9, 9, 'site_b');

    /* ============================================================
       垂直结构：工地钢构的二层（y=3.6）与三层平台（y=5.4）
       ------------------------------------------------------------
       一层是原来的货场，二层是一圈「回」字形钢格栅天桥（宽 3m），
       靠两部 9 级楼梯上去；三层是东南角一个 6×6 的观测平台，
       从二层再上 5 级。全部用 grate / scaffold / duct 三种工业材质。

       ⚠️ 走道是实心碰撞体，底面距一层地面 3.2m —— 玩家（1.8m）
          从下面穿过完全没问题，但它会挡住手雷的高抛弧线，
          这是有意的（垂直地图本来就该有「顶」的概念）。
       ============================================================ */
    const DECK = 3.4;         // 走道中心高度（顶面 3.6）
    const DECK_TOP = 3.6;
    const RAIL = 1.0;

    // ---- 四段走道（中心线）----
    // 北 / 南：沿 x 贯通
    b.box(0, DECK, -15.5, 48, 0.4, 3.0, 'grate');
    b.box(0, DECK, 15.5, 48, 0.4, 3.0, 'grate');
    // 西 / 东：沿 z 贯通
    b.box(-22.5, DECK, 0, 3.0, 0.4, 28, 'grate');
    b.box(22.5, DECK, 0, 3.0, 0.4, 28, 'grate');

    // ---- 护栏：走道内外两侧各一道 1m 矮墙（scaffold 钢管）----
    b.box(0, DECK_TOP + RAIL / 2, -17.0, 48, RAIL, 0.16, 'scaffold');
    b.box(0, DECK_TOP + RAIL / 2, -14.0, 48, RAIL, 0.16, 'scaffold');
    b.box(0, DECK_TOP + RAIL / 2, 17.0, 48, RAIL, 0.16, 'scaffold');
    b.box(0, DECK_TOP + RAIL / 2, 14.0, 48, RAIL, 0.16, 'scaffold');
    b.box(-24.0, DECK_TOP + RAIL / 2, 0, 0.16, RAIL, 28, 'scaffold');
    b.box(-21.0, DECK_TOP + RAIL / 2, 0, 0.16, RAIL, 28, 'scaffold');
    b.box(24.0, DECK_TOP + RAIL / 2, 0, 0.16, RAIL, 28, 'scaffold');
    b.box(21.0, DECK_TOP + RAIL / 2, 0, 0.16, RAIL, 28, 'scaffold');

    // ---- 支撑立柱：每 8m 一根，从地面顶到走道底面 ----
    // ⚠️ 立柱不能压在一层路点上：原来 (22.5, 6) 正好顶住 [22,0,6]，
    //    那一点四个方向全被柱子和货柜夹死，NAV 直接变成孤立点。
    const pillars = [[-21, -15.5], [-7, -15.5], [7, -15.5], [21, -15.5],
                     [-21, 15.5], [-7, 15.5], [7, 15.5], [21, 15.5],
                     [-22.5, -9], [-22.5, 9], [22.5, -9], [22.5, 9]];
    for (const q of pillars) {
      b.box(q[0], DECK / 2 - 0.1, q[1], 0.34, DECK - 0.2, 0.34, 'scaffold');
    }

    // ---- 上楼：两部 9 级钢梯，从走道**内侧边缘**往外挂 ----
    // ⚠️ 楼梯不能往墙那边铺：西侧走道外沿 x=-24 到砖墙 x=-26.5 只有 2.5m，
    //    4.5m 长的楼梯会顶进墙里；更不能铺在走道正下方（走道底面 3.2m，
    //    楼梯顶 3.6m，Bot 爬到顶会被走道底面挡住，永远上不去）。
    //    现在从 x=-21（走道内侧边）向中央货场方向铺，顶部与走道同高 3.6。
    b.stepsTo(-21, 4, 1, 0, 9, 0.4, 0.5, 'grate', 3.0);
    b.stepsTo(21, -4, -1, 0, 9, 0.4, 0.5, 'grate', 3.0);

    // ---- 三层：东南角观测台 + 5 级短梯 ----
    b.box(23.5, 5.2, 12, 7.0, 0.4, 6.0, 'grate');
    b.box(23.5, 5.4 + RAIL / 2, 15.0, 7.0, RAIL, 0.16, 'scaffold');
    b.box(27.0, 5.4 + RAIL / 2, 12, 0.16, RAIL, 6.0, 'scaffold');
    b.box(20.0, 5.4 + RAIL / 2, 12, 0.16, RAIL, 6.0, 'scaffold');
    b.stepsTo(23.5, 9.0, 0, -1, 5, 0.36, 0.42, 'grate', 3.0);

    // ---- 通风管：架空穿过中央货场的粗管（离地 2.6m，从底下走得过去）----
    // ⚠️ 千万别做成落地横管：第一版放在 z=±8 贴着地面，正好把 A/B 房
    //    门洞整个堵住，[21.5,6] 这种一层路点四个方向全被管壁封死。
    b.ductRun(-14, 2.6, 0, 13, 1.1, true, 'duct');
    b.ductRun(14, 2.6, 0, 13, 1.1, true, 'duct');
    // 竖管：贴墙从一层通到二层的视觉连接（纯装饰，不占通路）
    b.ductRun(-28, 1.6, -12, 3.2, 1.2, false, 'duct');
    b.ductRun(28, 1.6, 12, 3.2, 1.2, false, 'duct');

    const wp = [
      // CT 基地（北侧长廊）
      [-30, -22], [-24, -21], [-16, -22], [-8, -22], [0, -21],
      [8, -22], [16, -21], [24, -22], [30, -22],
      // CT 侧三个门洞
      [-28, -19], [-28, -15],
      [0, -19], [0, -15],
      [28, -19], [28, -14],
      // A 房
      [-31, -12], [-24.5, -11], [-21, -13], [-18, -13],
      [-31, -8], [-25, -9], [-22, -8], [-18, -8],
      [-26, 0.9, -6], [-24.25, 0.9, -6], [-23.75, 0.45, -6],
      // A 房东门（x=-20，z -10..-6）
      [-21, -8], [-19, -8],
      // A 房南门（z=-2，x -30..-26）→ 西廊
      [-28, -1], [-28, -3],
      // 中央货场
      [-9, -10], [-8, -4], [8, 4], [9, 8], [-9, 10], [0, 10], [13, -10],
      [-2, 1.2, 2], [2, 1.2, -2], [3.75, 1.2, 0], [4.25, 0.8, 0], [4.75, 0.4, 0],
      // 中场 → B 房西门（x=20，z 8..12）
      [16, 10], [19, 10], [22, 10],
      // B 房
      [21.5, 6], [25, 8.5], [30, 11], [30, 15], [21.5, 14],
      [26, 0.9, 14], [26, 0.9, 11.25], [26, 0.45, 10.75],
      // 东廊（CT → B）
      [29, -10], [29, -6], [29, 0], [29, 4],
      // 西廊
      [-29, 0], [-29, 6], [-29, 12],
      // T 基地（南侧长廊）
      [-30, 22], [-24, 21], [-16, 22], [-8, 21], [0, 22],
      [8, 21], [16, 22], [24, 21], [30, 22],
      // T 侧三个门洞
      [-28, 19], [-28, 15],
      [0, 19], [0, 15],
      [28, 19], [30, 15],

      // ---- 二层钢廊（y=3.6）----
      // 楼梯底（一层，钢梯最外级外侧）
      [-15.6, 0, 4], [15.6, 0, -4],
      // 楼梯顶 / 走道入口（走道内侧边缘）
      [-21.0, 3.6, 4], [21.0, 3.6, -4],
      // 钢梯中段（让 A* 有落脚点，别一步跨 4.5m）
      [-18.5, 2.0, 4], [18.5, 2.0, -4],
      // 西段（z=±14 是护栏位置，不能站人；z=12 让开）
      [-22.5, 3.6, 12], [-22.5, 3.6, 2], [-22.5, 3.6, -8], [-22.5, 3.6, -12],
      // 北段（走道中线 z=-15.5）
      [-14, 3.6, -15.5], [-5, 3.6, -15.5], [5, 3.6, -15.5], [14, 3.6, -15.5],
      // 东段（z=12 会被三层平台底面压到，净高只剩 1.4m，改放 z=6）
      [22.5, 3.6, -12], [22.5, 3.6, -8], [22.5, 3.6, 2], [22.5, 3.6, 6],
      // 南段
      [-14, 3.6, 15.5], [-5, 3.6, 15.5], [5, 3.6, 15.5], [14, 3.6, 15.5],
      // ---- 三层观测台（y=5.4）----
      [23.5, 5.4, 9.5], [23.5, 5.4, 13.5]
    ];

    return {
      id: 'canal_yard', name: '运河货场', tag: 'CANAL YARD', theme: '城市 · 垂直', bgm: 'canal', weather: 'dust',
      desc: '集装箱堆场，A/B 分居对角，东西长廊可做轮转，适合绕后战术。',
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
        { id: 'A', pos: [-27, 0, -11], radius: 5.0 },
        { id: 'B', pos: [27, 0, 11], radius: 5.0 }
      ],
      waypoints: wp
    };
  }

  /* ============================================================
     地图 3：雨林要塞 Jungle Fort
     中央大厅（带天井与二层回廊）+ 两侧 A/B 房间
     ============================================================ */
  function buildJungleFort() {
    const b = new B();
    b.floor(0, 0, 60, 50, 'moss_floor');
    b.wall(-29, -24, 29, -24, 9, 'bark');
    b.wall(-29, 24, 29, 24, 9, 'bark');
    b.wall(-29, -24, -29, 24, 9, 'bark');
    b.wall(29, -24, 29, 24, 9, 'bark');

    /* ---- 中央大厅 x[-12,12] z[-12,12]，四向门洞 ---- */
    b.wall(-12, -12, -2, -12, 6, 'bark');
    b.wall(2, -12, 12, -12, 6, 'bark');
    b.wall(-12, 12, -2, 12, 6, 'bark');
    b.wall(2, 12, 12, 12, 6, 'bark');
    b.wall(-12, -12, -12, -8, 6, 'bark');
    b.wall(-12, -4, -12, 12, 6, 'bark');
    b.wall(12, -12, 12, -4, 6, 'bark');
    b.wall(12, 8, 12, 12, 6, 'bark');
    // 屋顶（天井 x[-4,4] z[-4,4]）
    b.box(-8, 6.2, 0, 8, 0.4, 24, 'plank');
    b.box(8, 6.2, 0, 8, 0.4, 24, 'plank');
    b.box(0, 6.2, -8, 8, 0.4, 8, 'plank');
    b.box(0, 6.2, 8, 8, 0.4, 8, 'plank');
    // 二层回廊（东侧，高 1.6）
    b.platform(9, 0, 5, 9, 1.6, 'plank');
    b.stepsTo(6.5, 0, -1, 0, 4, 0.4, 0.5, 'plank', 3);
    // 大厅中央高台
    b.platform(0, 0, 6, 6, 1.2, 'plank');
    b.stepsTo(-3, 0, -1, 0, 3, 0.4, 0.5, 'plank', 4);
    b.box(-7, 1, -6, 2.4, 2, 2.4, 'crate');
    b.box(7, 1, 6, 2.4, 2, 2.4, 'crate');
    b.box(10.5, 2.6, 2.5, 2, 2, 2, 'crate');

    /* ---- A 房 x[-29,-15] z[-16,-4] ---- */
    b.wall(-15, -16, -15, -12, 5, 'bark');
    b.wall(-15, -8, -15, -4, 5, 'bark');
    b.wall(-29, -16, -23, -16, 5, 'bark');
    b.wall(-19, -16, -15, -16, 5, 'bark');
    b.wall(-29, -4, -25, -4, 5, 'bark');
    b.wall(-21, -4, -15, -4, 5, 'bark');
    b.box(-22, 1, -10, 2.4, 2, 2.4, 'crate');
    b.box(-22, 3, -10, 1.8, 2, 1.8, 'crate');
    b.box(-19, 1, -14, 2.4, 2, 2.4, 'crate');
    b.platform(-26, -6, 5, 5, 0.9, 'bark');
    b.stepsTo(-23.5, -6, 1, 0, 2, 0.45, 0.5, 'bark', 3);

    /* ---- B 房 x[15,29] z[4,16] ---- */
    b.wall(15, 4, 15, 8, 5, 'bark');
    b.wall(15, 12, 15, 16, 5, 'bark');
    b.wall(15, 4, 19, 4, 5, 'bark');
    b.wall(23, 4, 29, 4, 5, 'bark');
    b.wall(15, 16, 23, 16, 5, 'bark');
    b.wall(27, 16, 29, 16, 5, 'bark');
    b.box(22, 1, 10, 2.4, 2, 2.4, 'crate');
    b.box(22, 3, 10, 1.8, 2, 1.8, 'crate');
    b.box(26, 1, 14.5, 2.4, 2, 2.4, 'crate');
    b.platform(26, 6, 5, 5, 0.9, 'bark');
    b.stepsTo(26, 8.5, 0, 1, 2, 0.45, 0.5, 'bark', 3);

    // 出生区掩体
    b.box(-18, 1, -19, 3, 2, 3, 'crate');
    b.box(18, 1, -19, 3, 2, 3, 'crate');
    b.box(-18, 1, 19, 3, 2, 3, 'crate');
    b.box(18, 1, 19, 3, 2, 3, 'crate');
    b.box(-27, 0.8, 18, 2.4, 1.6, 2.4, 'crate');
    b.box(27.5, 0.8, -18, 2.4, 1.6, 2.4, 'crate');
    b.box(-8, 0.8, -20, 2.4, 1.6, 2.4, 'crate');
    b.box(8, 0.8, 20, 2.4, 1.6, 2.4, 'crate');

    b.decal(-22, -10, 8, 8, 'site_a');
    b.decal(22, 10, 8, 8, 'site_b');

    /* ==== 主题装饰：巨树、藤蔓、苔藓 ==== */
    b.decal(-22, -10, 11, 11, 'moss_floor', 0.03);
    b.decal(22, 10, 11, 11, 'moss_floor', 0.03);
    b.decal(0, 0, 14, 14, 'moss_floor', 0.03);

    // 巨树：靠边界与门洞两侧，树干有碰撞可当掩体，树冠纯装饰
    const treeSpots = [
      [-26, -21, 1.7, 17], [26, -21, 1.7, 16], [-28.5, 21, 1.8, 18], [26, 21, 1.7, 17],
      // ⚠️ 巨树只能贴边界放：CT/T 基地的路点之间本来就窄，
      //    夹在中间会把 [-10,-21] 这种路点彻底封死（射线四个方向全被挡）。
      [-28.5, 0, 1.5, 15], [28.5, 0, 1.5, 15],
      [-26.5, 6, 1.4, 14], [26.5, -6, 1.4, 15]
    ];
    for (let i = 0; i < treeSpots.length; i++) {
      const t = treeSpots[i];
      b.tree(t[0], t[1], t[2], t[3], 400 + i);
    }

    // 藤蔓帘：从高墙与顶棚边缘垂下来
    b.vines(-12, -9.2, 14, 6.0, 4.6, 501);
    b.vines(12, 9.2, 14, 6.0, 4.2, 503);
    b.vines(0, -12.2, 8, 6.0, 3.6, 505);
    b.vines(0, 12.2, 8, 6.0, 4.0, 507);
    b.vines(-25.4, 4, 10, 5.4, 3.2, 509);
    b.vines(25.4, -4, 10, 5.4, 3.4, 511);

    // 倒伏的巨木（横向掩体，有碰撞）
    b.box(-6, 0.55, -17, 7.0, 1.1, 1.3, 'bark');
    b.box(6, 0.55, 17, 7.0, 1.1, 1.3, 'bark');
    b.box(-17, 0.5, 0, 1.3, 1.0, 6.0, 'bark');

    const wp = [
      // CT 基地
      [-26, -21], [-18, -22], [-10, -21], [0, -22], [10, -21], [18, -22], [26, -21],
      // CT → A
      [-21, -17], [-21, -13],
      // CT → 大厅
      [0, -17], [0, -13],
      // A 房
      [-26, -13], [-19, -12], [-17, -8], [-13, -6], [-22, -6], [-25, 0.9, -6], [-22.75, 0.45, -6], [-21, -5],
      // A 房 → 大厅西廊
      [-13, -6], [-12, -6],
      // 大厅
      [-8, -8], [-6, -3], [6, 3], [8, 8], [-8, 8], [0, 1.2, 0], [0, -6], [0, 6],
      // 二层回廊
      [3.8, 0], [4.75, 0.4, 0], [5.25, 0.8, 0], [5.75, 1.2, 0], [7.5, 1.6, 0], [11, 1.6, 4], [11, 1.6, -4],
      // 大厅 → B 房
      [13, 6], [16, 10],
      // B 房
      [19, 6], [21, 4], [24, 10], [26, 0.9, 6], [26, 0.9, 8.75], [26, 0.45, 9.25], [27, 10.5], [27, 12], [20, 13],
      // B 房 → CT 侧
      [21, 2], [21, -4], [21, -12], [25, -18],
      // B 房 → T 侧
      [25, 18], [25, 21],
      // T 基地
      [-26, 21], [-20, 21.5], [-14, 22], [-8, 21], [-2, 21], [4, 22], [10, 22], [17, 21.5], [24, 21],
      // A 房南门 → 西侧通道
      [-23, -2], [-24, 4], [-24, 12], [-22, 19]
    ];

    return {
      id: 'jungle_fort', name: '雨林要塞', tag: 'JUNGLE FORT', theme: '雨林 · 湿热', bgm: 'jungle', weather: 'leaf',
      desc: '中央大厅带天井与二层回廊，A/B 房间三面出入口，掩体集中、交火密集。',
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
        { id: 'A', pos: [-22, 0, -10], radius: 4.5 },
        { id: 'B', pos: [22, 0, 10], radius: 4.5 }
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
    b.stepsTo(0, 7, 0, 1, 3, 0.4, 0.5, 'snow', 5);     // 南
    b.stepsTo(0, -7, 0, -1, 3, 0.4, 0.5, 'snow', 5);    // 北
    b.stepsTo(-8, 0, -1, 0, 3, 0.4, 0.5, 'snow', 5);    // 西
    b.stepsTo(8, 0, 1, 0, 3, 0.4, 0.5, 'snow', 5);      // 东

    /* ---- 东西两侧冰台 ---- */
    b.platform(-25, -5, 8, 8, 1.2, 'snow');         // x[-29,-21] z[-9,-1]
    b.stepsTo(-21, -5, 1, 0, 3, 0.4, 0.5, 'snow', 4);
    b.platform(25, 5, 8, 8, 1.2, 'snow');           // x[21,29] z[1,9]
    b.stepsTo(21, 5, -1, 0, 3, 0.4, 0.5, 'snow', 4);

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

    b.decal(0, 0, 12, 11, 'site_a');
    // 包点铺一层压实的冰面，和周围雪地区分开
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
      // 西侧冰台
      // 这两组点其实站在 1.2m 高的冰台上，y 必须写对（写 0 会被判「身体埋在台子里」）
      [-25, -13], [-25, -9], [-25, 1.2, -5], [-25, 1.2, -1], [-22, 1.2, -5], [-20.75, 1.2, -5],
      [-20.25, 0.8, -5], [-19.75, 0.4, -5],
      // 东侧冰台
      [25, 1.2, 1], [25, 1.2, 5], [25, 9], [25, 13], [22, 1.2, 5], [20.75, 1.2, 5],
      [20.25, 0.8, 5], [19.75, 0.4, 5],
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
      desc: '冰天雪地的开阔战场，中央高台即炸弹点，四面台阶上下，木箱掩体散布其间。',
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
        { id: 'A', pos: [0, 1.2, 0], radius: 6.0 }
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
