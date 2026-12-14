/* ============================================================
   textures.js — 程序化生成纹理数组（WebGL2 TEXTURE_2D_ARRAY）
   v2.0：47 层贴图全面重做（无缝平铺 + 明暗/颗粒/污渍/高光层次），
   并新增 WebGL1 回退用的 8 列图集 buildAtlas(gl)。
   全部离线生成，零外部资源。
   全局命名空间: TEX
   ============================================================ */
(function (global) {
  'use strict';
  const TEX = {};
  const SIZE = 256;
  const PIX = SIZE * SIZE;
  const TAU = Math.PI * 2;
  const hash2 = RND.hash2;

  /* ---------- 可平铺噪声（预生成小网格 + 双线性插值；周期为 2 的幂） ---------- */
  const _grids = new Map();
  function noiseGrid(pw, ph, seed) {
    const key = pw + ',' + ph + ',' + seed;
    let g = _grids.get(key);
    if (!g) {
      g = new Float32Array(pw * ph);
      for (let y = 0; y < ph; y++) {
        for (let x = 0; x < pw; x++) g[y * pw + x] = hash2(x, y, seed);
      }
      _grids.set(key, g);
    }
    return g;
  }

  /** 生成整幅 256×256 可平铺分形噪声场（约 0..1）。pw/ph 为横向/纵向基频格数 */
  function field(pw, ph, oct, seed) {
    const gs = [], sc = [], amps = [];
    let amp = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      const w = pw << i, h = ph << i;
      gs.push(noiseGrid(w, h, seed + i * 37));
      sc.push(w, h);
      amps.push(amp);
      norm += amp; amp *= 0.5;
    }
    const out = new Float32Array(PIX);
    for (let y = 0; y < SIZE; y++) {
      const yy = y + 0.5;
      for (let x = 0; x < SIZE; x++) {
        const xx = x + 0.5;
        let s = 0;
        for (let i = 0; i < oct; i++) {
          const w = sc[i * 2], h = sc[i * 2 + 1];
          const g = gs[i];
          const u = xx * w / SIZE, v = yy * h / SIZE;
          const xi = u | 0, yi = v | 0;
          const xf = u - xi, yf = v - yi;
          const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
          const x0 = xi & (w - 1), x1 = (x0 + 1) & (w - 1);
          const y0 = yi & (h - 1), y1 = (y0 + 1) & (h - 1);
          const r0 = y0 * w, r1 = y1 * w;
          const a = g[r0 + x0], b = g[r0 + x1], c = g[r1 + x0], d = g[r1 + x1];
          const top = a + (b - a) * sx, bot = c + (d - c) * sx;
          s += (top + (bot - top) * sy) * amps[i];
        }
        out[y * SIZE + x] = s / norm;
      }
    }
    return out;
  }

  /* ---------- 可平铺 Voronoi（卵石 / 裂纹 / 碎冰） ---------- */
  const VO = { d1: 0, d2: 0, id: 0, dx: 0, dy: 0 };
  function makeVoronoi(cells, seed, jitter) {
    const gx = noiseGrid(cells, cells, seed);
    const gy = noiseGrid(cells, cells, seed + 17);
    const gi = noiseGrid(cells, cells, seed + 53);
    const j = jitter === undefined ? 0.85 : jitter;
    return function (x, y) {
      const u = (x + 0.5) * cells / SIZE, v = (y + 0.5) * cells / SIZE;
      const cx = Math.floor(u), cy = Math.floor(v);
      let d1 = 1e9, d2 = 1e9, id = 0, ox = 0, oy = 0;
      for (let ay = -1; ay <= 1; ay++) {
        for (let ax = -1; ax <= 1; ax++) {
          const ccx = cx + ax, ccy = cy + ay;
          const wx = ((ccx % cells) + cells) % cells;
          const wy = ((ccy % cells) + cells) % cells;
          const k = wy * cells + wx;
          const pxo = ccx + 0.5 + (gx[k] - 0.5) * j;
          const pyo = ccy + 0.5 + (gy[k] - 0.5) * j;
          const ddx = pxo - u, ddy = pyo - v;
          const d = ddx * ddx + ddy * ddy;
          if (d < d1) { d2 = d1; d1 = d; id = gi[k]; ox = ddx; oy = ddy; }
          else if (d < d2) d2 = d;
        }
      }
      VO.d1 = d1; VO.d2 = d2; VO.id = id; VO.dx = ox; VO.dy = oy;
    };
  }

  /* ---------- 绘制工具 ---------- */
  const rgb = [0, 0, 0, 255];
  function px(ctx, fn) {
    const img = ctx.createImageData(SIZE, SIZE);
    const d = img.data;
    const c = rgb;
    let i = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++, i += 4) {
        c[3] = 255;
        fn(x, y, c);
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  /** 在已有像素上做后处理（读取→fn 修改 c→写回） */
  function shade(ctx, fn) {
    const img = ctx.getImageData(0, 0, SIZE, SIZE);
    const d = img.data;
    const c = rgb;
    let i = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++, i += 4) {
        c[0] = d[i]; c[1] = d[i + 1]; c[2] = d[i + 2]; c[3] = d[i + 3];
        fn(x, y, c);
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  /** 把当前图像按 fn(x,y)∈[0,1] 的磨损量混回 baseData（画字/画标后做掉漆） */
  function wearOver(ctx, baseData, fn) {
    const img = ctx.getImageData(0, 0, SIZE, SIZE);
    const d = img.data, bd = baseData.data;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const t = fn(x, y);
        if (t <= 0) continue;
        const i = (y * SIZE + x) * 4;
        d[i] = d[i] + (bd[i] - d[i]) * t;
        d[i + 1] = d[i + 1] + (bd[i + 1] - d[i + 1]) * t;
        d[i + 2] = d[i + 2] + (bd[i + 2] - d[i + 2]) * t;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  function mix(a, b, t) { return a + (b - a) * t; }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smooth(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  }
  /** 越界自动环绕的绘制（用于叶片、藤蔓等会跨贴图边界的图形） */
  function wrapTile(ctx, x, y, r, fn) {
    const xs = [x], ys = [y];
    if (x - r < 0) xs.push(x + SIZE);
    if (x + r > SIZE) xs.push(x - SIZE);
    if (y - r < 0) ys.push(y + SIZE);
    if (y + r > SIZE) ys.push(y - SIZE);
    for (let i = 0; i < xs.length; i++) {
      for (let j = 0; j < ys.length; j++) {
        ctx.save();
        ctx.translate(xs[i], ys[j]);
        fn(ctx);
        ctx.restore();
      }
    }
  }

  /* ---------- 共用子生成（布料 / 喷漆标识） ---------- */
  function accentCloth(ctx, br, bg, bb, dr, dg, db, seed) {
    const f = field(4, 4, 3, seed);
    const f2 = field(16, 16, 2, seed + 2);
    px(ctx, (x, y, c) => {
      const idx = y * SIZE + x;
      const n = f[idx], n2 = f2[idx], h = hash2(x, y, seed + 4);
      const weave = Math.sin(TAU * x / 4) * Math.sin(TAU * y / 4);
      const thread = (hash2(x >> 1, y, seed + 6) - 0.5) * 7;
      const fold = Math.sin(TAU * (x * 2 / SIZE) + n * 5.5) * 0.55
                 + Math.sin(TAU * (y * 1 / SIZE) + n2 * 4.5) * 0.45;
      let r = br + (n - 0.5) * 28 + (n2 - 0.5) * 14 + weave * 5 + thread + fold * 10 + (h - 0.5) * 8;
      let g = bg + (n - 0.5) * 24 + (n2 - 0.5) * 12 + weave * 4 + thread * 0.85 + fold * 8 + (h - 0.5) * 7;
      let b = bb + (n - 0.5) * 20 + (n2 - 0.5) * 10 + weave * 3.5 + thread * 0.75 + fold * 7 + (h - 0.5) * 6;
      // 中间深色织带
      const dy = Math.abs(y - 128);
      const band = smooth(15, 11, dy);
      if (band > 0) {
        const bx = 0.85 * band;
        r = mix(r, dr + (n - 0.5) * 16 + weave * 4, bx);
        g = mix(g, dg + (n - 0.5) * 14 + weave * 3, bx);
        b = mix(b, db + (n - 0.5) * 12 + weave * 3, bx);
      }
      // 织带两侧虚线缝线
      if (dy > 11.5 && dy < 14.5 && ((x & 7) < 4)) {
        const q = 0.6 + weave * 0.15;
        r = mix(r, 236, q * 0.35); g = mix(g, 210, q * 0.35); b = mix(b, 170, q * 0.35);
      }
      // 磨损发白
      const wear = smooth(0.66, 0.82, n2 * 0.55 + h * 0.45);
      r += wear * 14; g += wear * 12; b += wear * 10;
      c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
    });
  }

  function cloth(ctx, br, bg, bb, seed, twill) {
    const f = field(4, 4, 3, seed);
    const f2 = field(16, 16, 3, seed + 2);
    px(ctx, (x, y, c) => {
      const idx = y * SIZE + x;
      const n = f[idx], n2 = f2[idx], h = hash2(x, y, seed + 4);
      let weave;
      if (twill) {
        const w = Math.sin(TAU * (x + y * 2) / 6);
        weave = w * 0.7 + Math.sin(TAU * (x * 2 - y) / 12) * 0.3;
      } else {
        weave = Math.sin(TAU * x / 4) * Math.sin(TAU * y / 4);
      }
      const thread = (hash2(x >> 1, y, seed + 6) - 0.5) * 8;
      const fold = Math.sin(TAU * (x * 1 / SIZE) + n * 5.5) * 0.5
                 + Math.sin(TAU * (y * 2 / SIZE) + n2 * 4.5) * 0.5;
      let r = br + (n - 0.5) * 22 + (n2 - 0.5) * 16 + weave * 6 + thread + fold * 12 + (h - 0.5) * 7;
      let g = bg + (n - 0.5) * 18 + (n2 - 0.5) * 13 + weave * 5 + thread * 0.85 + fold * 10 + (h - 0.5) * 6;
      let b = bb + (n - 0.5) * 15 + (n2 - 0.5) * 11 + weave * 4 + thread * 0.75 + fold * 9 + (h - 0.5) * 5;
      // 磨损泛白
      const wear = smooth(0.64, 0.82, n2 * 0.5 + n * 0.5);
      r = mix(r, br + 30, wear * 0.26);
      g = mix(g, bg + 26, wear * 0.26);
      b = mix(b, bb + 24, wear * 0.26);
      // 水平接缝 + 双道缝线
      const dy = Math.abs(y - 128);
      if (dy < 1.2) {
        r *= 0.7; g *= 0.7; b *= 0.7;
      } else if (dy > 3 && dy < 5.5 && ((x & 7) < 4)) {
        r = mix(r, 235, 0.32); g = mix(g, 228, 0.32); b = mix(b, 210, 0.32);
      } else if (dy < 3) {
        r += 8; g += 7; b += 6;
      }
      c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
    });
  }

  function siteMark(ctx, seed, br, bg, bb, pr, pg, pb, letter) {
    const f = field(4, 4, 3, seed);
    const f2 = field(16, 16, 3, seed + 2);
    const f3 = field(64, 64, 2, seed + 4);
    px(ctx, (x, y, c) => {
      const idx = y * SIZE + x;
      const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, seed + 6);
      // 地面（混凝土/沥青）
      let lum = 0.88 + (n - 0.5) * 0.28 + (n2 - 0.5) * 0.18 + (n3 - 0.5) * 0.08 + (h - 0.5) * 0.07;
      let r = br * lum, g = bg * lum, b = bb * lum;
      // 裂缝
      const cr = Math.abs(Math.sin(TAU * (x * 1 + y * 2) / SIZE + n2 * 8.0 + n * 4.0));
      const crack = Math.pow(1 - cr, 36) * 0.42 * smooth(0.45, 0.62, f3[idx] * 0.5 + n2 * 0.5);
      r *= 1 - crack; g *= 1 - crack; b *= 1 - crack;
      // 碎石/孔点
      if (hash2(x, y, seed + 8) > 0.985) { r -= 18; g -= 18; b -= 18; }
      if (n2 > 0.62) { const t = (n2 - 0.62) * 1.2; r *= 1 - t * 0.16; g *= 1 - t * 0.16; b *= 1 - t * 0.14; }
      c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
    });
    const baseImg = ctx.getImageData(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 190px Arial';
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = 'rgb(' + pr + ',' + pg + ',' + pb + ')';
    ctx.fillText(letter, SIZE / 2, SIZE / 2 + 6);
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = 'rgb(' + pr + ',' + pg + ',' + pb + ')';
    ctx.lineWidth = 18;
    ctx.strokeRect(20, 20, SIZE - 40, SIZE - 40);
    ctx.restore();
    // 磨损：掉漆露出地面 + 透出地面颗粒
    wearOver(ctx, baseImg, (x, y) => {
      const idx = y * SIZE + x;
      const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, seed + 10);
      const big = smooth(0.56, 0.70, n2 * 0.55 + n3 * 0.45);
      const fine = smooth(0.62, 0.80, hash2(x >> 1, y >> 1, seed + 12) * 0.65 + h * 0.35);
      return clamp01((big * 0.8 + fine * 0.35) * 0.85);
    });
    // 喷漆颗粒
    shade(ctx, (x, y, c) => {
      const idx = y * SIZE + x;
      const n = f[idx], h = hash2(x, y, seed + 14);
      const k = 1 + (n - 0.5) * 0.10 + (h - 0.5) * 0.09;
      c[0] = clamp255(c[0] * k); c[1] = clamp255(c[1] * k); c[2] = clamp255(c[2] * k);
    });
  }

  /* ---------- 各类贴图（顺序固定） ---------- */
  const GENERATORS = {

    /* ===== 荒漠 / 砂岩 ===== */
    sand_wall(ctx) {
      const f = field(4, 4, 3, 1011);
      const fs = field(16, 2, 2, 1013); // 竖向流痕
      px(ctx, (x, y, c) => {
        const row = (y / 32) | 0;
        const off = (row & 1) * 32;
        const lx = (x + off) & 63;
        const ly = y & 31;
        const bx = ((x + off) >> 6) & 3;
        const h = hash2(bx, row, 1017);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = fs[idx], hh = hash2(x, y, 1021);
        const ex = lx < 2 ? lx : (lx > 61 ? 63 - lx : 9);
        const ey = ly < 2 ? ly : (ly > 29 ? 31 - ly : 9);
        let r, g, b;
        if (ex < 2 || ey < 2) {
          // 砂浆凹缝
          const m = 0.82 + n * 0.26 + (hh - 0.5) * 0.16;
          r = 122 * m; g = 106 * m; b = 78 * m;
          if ((ex === 1 && lx > 61) || (ey === 1 && ly > 29)) { r *= 0.78; g *= 0.78; b *= 0.78; }
        } else {
          const tone = (h - 0.5) * 28;
          r = 201 + tone + (n - 0.5) * 30 + (hh - 0.5) * 20;
          g = 172 + tone * 0.9 + (n - 0.5) * 28 + (hh - 0.5) * 20;
          b = 122 + tone * 0.7 + (n - 0.5) * 24 + (hh - 0.5) * 18;
          // 风蚀坑
          if (hash2(x, y, 1023) > 0.975) { r -= 26; g -= 24; b -= 20; }
          // 倒角
          if (ly >= 2 && ly < 6) { r += 15; g += 14; b += 12; }
          if (ly > 25) { r -= 18; g -= 17; b -= 14; }
          if (lx >= 2 && lx < 6) { r += 11; g += 10; b += 9; }
          if (lx > 57 && lx < 62) { r -= 14; g -= 13; b -= 11; }
          // 竖向雨痕污渍
          if (n2 > 0.58) {
            const t = (n2 - 0.58) * 0.55;
            r *= 1 - t; g *= 1 - t * 1.05; b *= 1 - t * 1.1;
          }
          // 砖底积灰
          if (ly > 20) { const t = (ly - 20) * 0.006; r *= 1 - t; g *= 1 - t; b *= 1 - t; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    sandstone(ctx) {
      const f = field(4, 4, 3, 1031);
      const f2 = field(16, 16, 3, 1033);
      px(ctx, (x, y, c) => {
        const row = (y / 64) | 0;
        const off = (row & 1) * 64;
        const lx = (x + off) & 127;
        const ly = y & 63;
        const bx = ((x + off) >> 7) & 1;
        const h = hash2(bx, row, 1035);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], hh = hash2(x, y, 1037);
        const ex = lx < 3 ? lx : (lx > 124 ? 127 - lx : 9);
        const ey = ly < 3 ? ly : (ly > 60 ? 63 - ly : 9);
        let r, g, b;
        if (ex < 3 || ey < 3) {
          const m = 0.78 + n * 0.28 + (hh - 0.5) * 0.18;
          r = 126 * m; g = 106 * m; b = 74 * m;
          // 缝隙内侧阴影
          const inner = (ex === 2 && lx > 124) || (ey === 2 && ly > 60);
          if (inner) { r *= 0.72; g *= 0.72; b *= 0.72; }
        } else {
          const tone = (h - 0.5) * 22;
          r = 196 + tone + (n - 0.5) * 32;
          g = 165 + tone * 0.9 + (n - 0.5) * 29;
          b = 116 + tone * 0.7 + (n - 0.5) * 24;
          // 沉积层理（横向波浪线，周期网格）
          const strata = Math.sin(TAU * y * 6 / SIZE + n * 6.0 + Math.sin(TAU * x / SIZE * 2 + row) * 1.2);
          r += strata * 7 + (n2 - 0.5) * 22 + (hh - 0.5) * 16;
          g += strata * 6 + (n2 - 0.5) * 20 + (hh - 0.5) * 15;
          b += strata * 4 + (n2 - 0.5) * 16 + (hh - 0.5) * 13;
          // 风化凹坑/麻点
          if (hh > 0.97) { r -= 28; g -= 26; b -= 22; }
          if (hash2(x, y, 1039) > 0.992) { r -= 40; g -= 38; b -= 32; }
          // 倒角
          if (ly >= 3 && ly < 8) { r += 16; g += 15; b += 12; }
          if (ly > 54) { r -= 20; g -= 19; b -= 16; }
          if (lx >= 3 && lx < 8) { r += 12; g += 11; b += 9; }
          if (lx > 118 && lx < 125) { r -= 15; g -= 14; b -= 12; }
          // 侵蚀暗斑
          const ero = smooth(0.53, 0.66, n * 0.65 + n2 * 0.35);
          r = mix(r, 150, ero * 0.3); g = mix(g, 124, ero * 0.3); b = mix(b, 86, ero * 0.3);
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    sand_floor(ctx) {
      const f = field(4, 4, 3, 1051);
      const f2 = field(16, 16, 3, 1053);
      const f3 = field(64, 64, 2, 1055);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1057);
        const wave = Math.sin(TAU * y * 4 / SIZE + TAU * x * 2 / SIZE + n * 9.0) * 0.62
                   + Math.sin(TAU * y * 7 / SIZE - TAU * x * 3 / SIZE + n2 * 7.0) * 0.38;
        const tone = wave * 10 + (n2 - 0.5) * 22 + (n3 - 0.5) * 10 + (h - 0.5) * 22;
        let r = 186 + tone + (n - 0.5) * 14;
        let g = 158 + tone * 0.92 + (n - 0.5) * 12;
        let b = 112 + tone * 0.8 + (n - 0.5) * 10;
        // 沙粒亮点
        if (h > 0.985) { r += 26; g += 24; b += 20; }
        if (h < 0.018) { r -= 24; g -= 22; b -= 18; }
        // 零星小砂砾
        if (n3 > 0.69 && hash2(x, y, 1059) > 0.8) {
          const t = (n3 - 0.69) * 3.0;
          r = mix(r, 118, t); g = mix(g, 102, t); b = mix(b, 78, t);
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    ceiling(ctx) {
      const f = field(4, 4, 3, 1061);
      const f2 = field(16, 16, 3, 1063);
      px(ctx, (x, y, c) => {
        const lx = x & 127, ly = y & 127;
        const slabX = (x >> 7) & 1, slabY = (y >> 7) & 1;
        const h = hash2(slabX, slabY, 1065);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], hh = hash2(x, y, 1067);
        const ex = lx < 2 ? lx : (lx > 125 ? 127 - lx : 9);
        const ey = ly < 2 ? ly : (ly > 125 ? 127 - ly : 9);
        let r, g, b;
        if (ex < 2 || ey < 2) {
          // 板缝
          const m = 0.74 + n * 0.22 + (hh - 0.5) * 0.16;
          r = 84 * m; g = 80 * m; b = 74 * m;
        } else {
          const tone = (h - 0.5) * 14;
          let lum = 0.86 + (n - 0.5) * 0.30 + (n2 - 0.5) * 0.20 + (hh - 0.5) * 0.10;
          r = (122 + tone) * lum;
          g = (118 + tone) * lum;
          b = (112 + tone) * lum;
          // 板面倒角：靠缝处亮线、内凹暗线
          if (ex === 2 || ey === 2) { r *= 0.78; g *= 0.78; b *= 0.78; }
          else if (ex < 5 || ey < 5) { r += 12; g += 11; b += 10; }
          // 水渍/霉斑
          const stain = smooth(0.55, 0.72, n * 0.7 + n2 * 0.3);
          if (stain > 0) { r = mix(r, 92, stain * 0.35); g = mix(g, 84, stain * 0.35); b = mix(b, 66, stain * 0.35); }
          // 水渍边缘（深一圈）
          const rim = smooth(0.52, 0.55, n) * (1 - smooth(0.55, 0.60, n));
          r -= rim * 12; g -= rim * 11; b -= rim * 9;
          // 骨料孔点
          if (hh > 0.985) { r -= 26; g -= 26; b -= 24; }
          if (hash2(x, y, 1069) > 0.99) { r += 22; g += 21; b += 19; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    /* ===== 荒漠 / 伊斯兰建筑 ===== */
    islam_tile(ctx) {
      const f = field(4, 4, 3, 1071);
      const f2 = field(32, 32, 2, 1073);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1075);
        const lum = 0.93 + (n - 0.5) * 0.16 + (n2 - 0.5) * 0.08 + (h - 0.5) * 0.05;
        c[0] = clamp255(206 * lum);
        c[1] = clamp255(180 * lum);
        c[2] = clamp255(138 * lum);
      });
      ctx.save();
      const cell = 64;
      // 砖缝
      ctx.strokeStyle = 'rgba(52,70,66,0.85)';
      ctx.lineWidth = 3;
      for (let i = 0; i <= SIZE; i += cell) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, SIZE); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(SIZE, i); ctx.stroke();
      }
      const star = (cx, cy, R, rot) => {
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const a = rot + k * Math.PI / 2;
          const sx = cx + Math.cos(a) * R, sy = cy + Math.sin(a) * R;
          if (k) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
        }
        ctx.closePath();
      };
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 4; gx++) {
          const cx = gx * cell + 32, cy = gy * cell + 32;
          // 八角星（两个错开 45° 的方块）：深青釉面
          ctx.fillStyle = 'rgba(42,104,104,0.90)';
          star(cx, cy, 23, Math.PI / 4); ctx.fill();
          star(cx, cy, 23, 0); ctx.fill();
          // 金色描边
          ctx.strokeStyle = 'rgba(198,150,66,0.92)';
          ctx.lineWidth = 2;
          star(cx, cy, 23, Math.PI / 4); ctx.stroke();
          star(cx, cy, 23, 0); ctx.stroke();
          // 内层米色小星
          ctx.fillStyle = 'rgba(232,210,168,0.94)';
          star(cx, cy, 10.5, Math.PI / 4); ctx.fill();
          star(cx, cy, 10.5, 0); ctx.fill();
          ctx.strokeStyle = 'rgba(42,104,104,0.85)';
          ctx.lineWidth = 1.5;
          star(cx, cy, 10.5, 0); ctx.stroke();
          star(cx, cy, 10.5, Math.PI / 4); ctx.stroke();
          // 中心金点
          ctx.fillStyle = 'rgba(178,132,58,0.95)';
          ctx.beginPath(); ctx.arc(cx, cy, 4.2, 0, TAU); ctx.fill();
        }
      }
      // 砖角小金菱形（共享角点）
      ctx.fillStyle = 'rgba(178,132,58,0.8)';
      ctx.strokeStyle = 'rgba(42,104,104,0.7)';
      ctx.lineWidth = 1.2;
      for (let gy = 0; gy <= 4; gy++) {
        for (let gx = 0; gx <= 4; gx++) {
          const cx = gx * cell, cy = gy * cell;
          ctx.beginPath();
          ctx.moveTo(cx, cy - 6); ctx.lineTo(cx + 6, cy); ctx.lineTo(cx, cy + 6); ctx.lineTo(cx - 6, cy);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }
      ctx.restore();
      // 釉面光泽 / 细裂纹 / 颗粒
      shade(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1077);
        const k = 0.94 + (n2 - 0.5) * 0.10 + (h - 0.5) * 0.06;
        let r = c[0] * k, g = c[1] * k, b = c[2] * k;
        // 斜向釉面高光
        const sheen = Math.sin(TAU * (x + y) / SIZE + n * 2.5) * 4;
        r += sheen; g += sheen; b += sheen * 0.9;
        // 釉面小磨损
        if (n2 > 0.72) { const t = (n2 - 0.72) * 0.8; r = mix(r, 214, t * 0.25); g = mix(g, 200, t * 0.25); b = mix(b, 172, t * 0.25); }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    dune_sand(ctx) {
      const f = field(4, 4, 3, 1091);
      const f2 = field(8, 16, 3, 1093);
      const f3 = field(64, 64, 2, 1095);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1097);
        // 大沙丘明暗
        const dune = (n - 0.5) * 34;
        // 风纹（细密波纹）
        const ripple = Math.sin(TAU * y * 12 / SIZE + TAU * x * 2 / SIZE + n * 8.0 + n2 * 3.0);
        const ripple2 = Math.sin(TAU * y * 7 / SIZE - TAU * x * 3 / SIZE + n2 * 6.0);
        const tone = dune + ripple * 7 + ripple2 * 4 + (n3 - 0.5) * 10 + (h - 0.5) * 16;
        let r = 196 + tone;
        let g = 168 + tone * 0.9;
        let b = 118 + tone * 0.78;
        // 沙粒亮点
        if (h > 0.988) { r += 22; g += 20; b += 16; }
        // 迎风面暖亮
        const crest = smooth(0.55, 0.9, 0.5 + 0.5 * ripple);
        r += crest * 8; g += crest * 6; b += crest * 3;
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    marble(ctx) {
      const f = field(4, 4, 4, 1081);
      const f2 = field(8, 8, 3, 1083);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx];
        const s1 = Math.sin(TAU * (x * 2 + y * 3) / SIZE + (n - 0.5) * 7.5 + (n2 - 0.5) * 3.0);
        const v1 = Math.pow(1 - Math.abs(s1), 16);
        const s2 = Math.sin(TAU * (x * 3 - y * 2) / SIZE + (n2 - 0.5) * 9.0 + (n - 0.5) * 4.0);
        const v2 = Math.pow(1 - Math.abs(s2), 26);
        const cloud = (n - 0.5) * 24 + (n2 - 0.5) * 12;
        const warm = smooth(0.42, 0.66, n2);
        let r = 214 + cloud + (n2 - 0.5) * 10 + warm * 8;
        let g = 210 + cloud + (n2 - 0.5) * 8 + warm * 2;
        let b = 202 + cloud + (n2 - 0.5) * 4 - warm * 10;
        r = mix(r, 146, v1 * 0.55); g = mix(g, 140, v1 * 0.55); b = mix(b, 132, v1 * 0.55);
        r = mix(r, 168, v2 * 0.42); g = mix(g, 164, v2 * 0.42); b = mix(b, 160, v2 * 0.42);
        const gr = (hash2(x, y, 1087) - 0.5) * 6;
        r += gr; g += gr; b += gr;
        // 板缝（128）
        const lx = x & 127, ly = y & 127;
        if (lx < 1 || ly < 1) { r -= 34; g -= 34; b -= 32; }
        else if (lx < 3 || ly < 3) { r += 7; g += 7; b += 7; }
        // 抛光高光条带
        const sheen = Math.sin(TAU * (x + y) / SIZE + 0.8) * 4;
        c[0] = clamp255(r + sheen); c[1] = clamp255(g + sheen); c[2] = clamp255(b + sheen);
      });
    },

    gold_dome(ctx) {
      const f = field(8, 8, 3, 1101);
      const f2 = field(32, 32, 2, 1103);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1105);
        const lx = (x & 31) / 32;
        // 竖向棱线（圆柱高光）
        const cyl = 0.55 + 0.45 * Math.cos(TAU * (lx - 0.28));
        const spec = Math.pow(Math.max(0, Math.cos(TAU * (lx - 0.22))), 18);
        const seam = 1 - smooth(0.0, 0.06, Math.min(lx, 1 - lx));
        const lum = 0.62 + cyl * 0.42 + spec * 0.42 + (n - 0.5) * 0.26 + (n2 - 0.5) * 0.14 + (h - 0.5) * 0.05;
        let r = 176 * lum + spec * 58 + (n - 0.5) * 12;
        let g = 136 * lum + spec * 46 + (n - 0.5) * 9;
        let b = 58 * lum + spec * 20;
        // 氧化暗斑
        if (n < 0.42) { const t = (0.42 - n) * 1.2; r *= 1 - t * 0.32; g *= 1 - t * 0.38; b *= 1 - t * 0.30; }
        // 棱线接缝凹槽
        r *= 1 - seam * 0.55; g *= 1 - seam * 0.55; b *= 1 - seam * 0.55;
        // 横向饰带（每 64px）
        const ly = y & 63;
        if (ly < 2) { r *= 0.74; g *= 0.74; b *= 0.74; }
        else if (ly < 4) { r += 18; g += 14; b += 5; }
        // 饰带上的小铆钉
        const rvx = ((x + 16) & 31) - 16;
        if (ly > 8 && ly < 20) {
          const dy = ly - 14;
          const dd = Math.sqrt(rvx * rvx + dy * dy);
          if (dd < 2.6) { r += 36; g += 30; b += 16; }
          else if (dd < 3.6) { r *= 0.72; g *= 0.72; b *= 0.72; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    /* ===== 雨林 ===== */
    bark(ctx) {
      const f = field(8, 2, 4, 1111);
      const f2 = field(32, 8, 3, 1113);
      const f3 = field(64, 64, 2, 1115);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1117);
        const sx = (x + Math.round((n2 - 0.5) * 28)) & 255;
        const v = f[y * SIZE + sx];
        const v2 = f2[y * SIZE + sx];
        const ridge = 1 - Math.abs(v * 2 - 1);
        const plate = Math.pow(ridge, 1.5);
        const crack = Math.pow(1 - ridge, 2.2);
        let lum = 0.44 + plate * 0.58 + (v2 - 0.5) * 0.32 + (n3 - 0.5) * 0.16 + (h - 0.5) * 0.10;
        const hi = smooth(0.55, 0.95, plate) * smooth(0.42, 0.66, v2) * 0.38;
        let r = 92 * lum + hi * 92 + 10 * plate;
        let g = 72 * lum + hi * 72 + 7 * plate;
        let b = 50 * lum + hi * 46;
        // 深沟发黑
        const dk = crack * 0.62;
        r *= 1 - dk; g *= 1 - dk; b *= 1 - dk;
        // 苔藓绿斑
        if (v2 > 0.62 && n3 > 0.52) {
          const t = Math.min(1, (v2 - 0.62) * 3.2) * (0.35 + plate * 0.4);
          r = mix(r, 62, t * 0.5); g = mix(g, 90, t * 0.5); b = mix(b, 44, t * 0.5);
        }
        // 细小横向裂纹
        const brk = Math.sin(TAU * y * 16 / SIZE + n2 * 9.0 + (n3 - 0.5) * 4.0);
        if (brk > 0.985) { r -= 24; g -= 20; b -= 14; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    leaf(ctx) {
      const f = field(4, 4, 3, 1121);
      const f2 = field(16, 16, 3, 1123);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1125);
        const lum = 0.8 + (n - 0.5) * 0.5 + (n2 - 0.5) * 0.3 + (h - 0.5) * 0.16;
        c[0] = clamp255(30 * lum + 12);
        c[1] = clamp255(62 * lum + 16);
        c[2] = clamp255(30 * lum + 10);
      });
      const r = RND.make(1127);
      const leaves = [];
      for (let i = 0; i < 74; i++) {
        leaves.push({
          x: r() * SIZE, y: r() * SIZE, a: r() * Math.PI,
          len: 20 + r() * 34, wid: 8 + r() * 13, t: r()
        });
      }
      leaves.sort((p, q) => p.t - q.t);
      for (let i = 0; i < leaves.length; i++) {
        const L = leaves[i];
        const t = L.t;
        let fill, vein, hi;
        if (t < 0.3) { fill = 'rgba(24,58,28,0.92)'; vein = 'rgba(96,142,74,0.30)'; hi = 'rgba(110,170,90,0.08)'; }
        else if (t < 0.62) { fill = 'rgba(42,92,38,0.92)'; vein = 'rgba(150,196,104,0.34)'; hi = 'rgba(160,210,110,0.11)'; }
        else if (t < 0.88) { fill = 'rgba(74,126,50,0.90)'; vein = 'rgba(190,222,128,0.40)'; hi = 'rgba(210,235,150,0.14)'; }
        else { fill = 'rgba(120,150,60,0.82)'; vein = 'rgba(214,232,150,0.45)'; hi = 'rgba(235,245,175,0.16)'; }
        wrapTile(ctx, L.x, L.y, L.len, (g) => {
          g.rotate(L.a);
          g.beginPath();
          g.ellipse(0, 0, L.len * 0.5, L.wid * 0.5, 0, 0, TAU);
          g.fillStyle = fill;
          g.fill();
          // 叶脉
          g.strokeStyle = vein;
          g.lineWidth = 1.1;
          g.beginPath();
          g.moveTo(-L.len * 0.44, 0); g.lineTo(L.len * 0.44, 0);
          for (let k = -2; k <= 2; k++) {
            const bx = k * L.len * 0.16;
            g.moveTo(bx, 0); g.lineTo(bx + L.len * 0.09, -L.wid * 0.32);
            g.moveTo(bx, 0); g.lineTo(bx + L.len * 0.09, L.wid * 0.32);
          }
          g.stroke();
          // 叶面高光
          g.fillStyle = hi;
          g.beginPath();
          g.ellipse(-L.len * 0.1, -L.wid * 0.16, L.len * 0.26, L.wid * 0.16, 0, 0, TAU);
          g.fill();
        });
      }
      shade(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], h = hash2(x, y, 1129);
        const k = 0.92 + (n - 0.5) * 0.18 + (h - 0.5) * 0.10;
        c[0] = clamp255(c[0] * k); c[1] = clamp255(c[1] * k); c[2] = clamp255(c[2] * k);
      });
    },

    vine(ctx) {
      const f = field(4, 4, 3, 1131);
      const f2 = field(16, 16, 3, 1133);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1135);
        const lum = 0.8 + (n - 0.5) * 0.42 + (n2 - 0.5) * 0.30 + (h - 0.5) * 0.16;
        c[0] = clamp255(40 * lum + 8);
        c[1] = clamp255(56 * lum + 10);
        c[2] = clamp255(32 * lum + 6);
      });
      const r = RND.make(1137);
      for (let i = 0; i < 11; i++) {
        const x0 = (i + 0.2 + r() * 0.6) * (SIZE / 11);
        const amp1 = 7 + r() * 9, k1 = 1 + ((r() * 2) | 0), ph1 = r() * TAU;
        const amp2 = 3 + r() * 4, k2 = 3 + ((r() * 3) | 0), ph2 = r() * TAU;
        const thick = 3.2 + r() * 3.6;
        const pts = [];
        for (let y = -10; y <= SIZE + 10; y += 8) {
          const xx = x0 + Math.sin(TAU * y / SIZE * k1 + ph1) * amp1
                   + Math.sin(TAU * y / SIZE * k2 + ph2) * amp2;
          pts.push([xx, y]);
        }
        const strokePts = (g, style, w, dx) => {
          g.strokeStyle = style; g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round';
          g.beginPath();
          for (let k = 0; k < pts.length; k++) {
            const p = pts[k];
            if (k) g.lineTo(p[0] + dx, p[1]); else g.moveTo(p[0] + dx, p[1]);
          }
          g.stroke();
        };
        for (let s = -1; s <= 1; s++) {
          ctx.save();
          ctx.translate(s * SIZE, 0);
          strokePts(ctx, 'rgba(22,36,18,0.85)', thick + 2.4, 0);
          strokePts(ctx, 'rgba(74,104,50,0.95)', thick, 0);
          strokePts(ctx, 'rgba(130,164,84,0.55)', Math.max(1, thick * 0.32), -thick * 0.18);
          ctx.restore();
        }
        // 藤蔓上的叶片
        const nl = 7;
        for (let j = 0; j < nl; j++) {
          const yy = 14 + (j + r() * 0.6) * ((SIZE - 28) / nl);
          const xx = x0 + Math.sin(TAU * yy / SIZE * k1 + ph1) * amp1
                   + Math.sin(TAU * yy / SIZE * k2 + ph2) * amp2;
          const side = r() < 0.5 ? -1 : 1;
          const ll = 13 + r() * 10, lw = 5 + r() * 5;
          const ang = side * (0.7 + r() * 0.5);
          const tone = r();
          const col = tone < 0.5 ? 'rgba(58,102,44,0.95)' : 'rgba(96,140,58,0.92)';
          for (let s = -1; s <= 1; s++) {
            ctx.save();
            ctx.translate(xx + s * SIZE, yy);
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.ellipse(ll * 0.5, 0, ll * 0.5, lw * 0.5, 0, 0, TAU);
            ctx.fillStyle = col; ctx.fill();
            ctx.strokeStyle = 'rgba(160,196,106,0.32)'; ctx.lineWidth = 0.9;
            ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ll * 0.9, 0); ctx.stroke();
            ctx.restore();
          }
        }
      }
      shade(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], h = hash2(x, y, 1139);
        const k = 0.92 + (n - 0.5) * 0.16 + (h - 0.5) * 0.10;
        c[0] = clamp255(c[0] * k); c[1] = clamp255(c[1] * k); c[2] = clamp255(c[2] * k);
      });
    },

    moss_floor(ctx) {
      const f = field(4, 4, 4, 1141);
      const f2 = field(16, 16, 3, 1143);
      const f3 = field(64, 64, 2, 1145);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1147);
        // 腐叶土
        let r = 64 + (n - 0.5) * 26 + (n2 - 0.5) * 20 + (h - 0.5) * 14;
        let g = 54 + (n - 0.5) * 22 + (n2 - 0.5) * 16 + (h - 0.5) * 12;
        let b = 36 + (n - 0.5) * 16 + (n2 - 0.5) * 12 + (h - 0.5) * 10;
        // 苔藓覆盖
        const moss = smooth(0.44, 0.62, n + (n2 - 0.5) * 0.26 + (n3 - 0.5) * 0.12);
        if (moss > 0) {
          const mg = 0.55 + n3 * 0.6 + (n2 - 0.5) * 0.34 + (h - 0.5) * 0.18;
          const mr = 44 * mg + 14;
          const mc = 82 * mg + 18;
          const mb = 34 * mg + 10;
          r = mix(r, mr, moss * 0.92); g = mix(g, mc, moss * 0.92); b = mix(b, mb, moss * 0.92);
          // 苔藓绒尖亮点
          if (moss > 0.5 && h > 0.94) { const q = (h - 0.94) * 6 * moss; r += q * 28; g += q * 36; b += q * 16; }
        }
        // 湿泥暗斑
        if (n2 > 0.62 && moss < 0.3) { const t = (n2 - 0.62) * 0.9; r *= 1 - t * 0.4; g *= 1 - t * 0.35; b *= 1 - t * 0.3; }
        // 小石粒
        if (n3 > 0.7 && h > 0.86) { const t = (n3 - 0.7) * 2.4; r = mix(r, 100, t * 0.6); g = mix(g, 96, t * 0.6); b = mix(b, 86, t * 0.6); }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
      // 散落枯叶/细枝
      const r = RND.make(1149);
      for (let i = 0; i < 26; i++) {
        const lx = r() * SIZE, ly = r() * SIZE;
        const a = r() * Math.PI, len = 6 + r() * 10, wid = 2 + r() * 3;
        const col = r() < 0.5 ? 'rgba(82,64,38,0.75)' : 'rgba(104,82,46,0.65)';
        wrapTile(ctx, lx, ly, len, (g) => {
          g.rotate(a);
          g.beginPath(); g.ellipse(0, 0, len * 0.5, wid * 0.5, 0, 0, TAU);
          g.fillStyle = col; g.fill();
          g.strokeStyle = 'rgba(40,32,20,0.5)'; g.lineWidth = 0.8;
          g.beginPath(); g.moveTo(-len * 0.45, 0); g.lineTo(len * 0.45, 0); g.stroke();
        });
      }
    },

    /* ===== 运河货场：工业 ===== */
    grate(ctx) {
      const f = field(8, 8, 3, 1151);
      const f2 = field(32, 4, 2, 1153);
      px(ctx, (x, y, c) => {
        const lx = x & 31, ly = y & 31;
        const dx = Math.min(lx, 31 - lx), dy = Math.min(ly, 31 - ly);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1155);
        let r, g, b;
        if (dx > 4 && dy > 4) {
          // 孔洞：深处渐变
          const gx = (lx - 15.5) / 12, gy = (ly - 15.5) / 12;
          const depth = 0.62 + 0.24 * (-gy) + 0.14 * (-gx) + (n - 0.5) * 0.22;
          r = 30 * depth; g = 34 * depth; b = 36 * depth;
          if (n2 > 0.68) { r += 9; g += 5; b += 2; }
          // 孔边阴影
          if (Math.min(dx - 4, dy - 4) < 2) { r *= 0.68; g *= 0.68; b *= 0.68; }
          // 孔底微光
          if (gy > 0.55 && Math.abs(gx) < 0.5) { r += 8; g += 10; b += 11; }
        } else {
          // 金属条
          const bx = dx <= 4, by = dy <= 4;
          let t;
          if (bx && !by) t = dx / 4;
          else if (by && !bx) t = dy / 4;
          else t = Math.min(dx, dy) / 4;
          const cross = bx && by;
          const base = 0.72 + 0.42 * (1 - t);
          const spec = cross ? 0.24 : Math.pow(1 - t, 3) * 0.22;
          r = 104 * base + 30 * spec + (n - 0.5) * 22 + (h - 0.5) * 14;
          g = 108 * base + 32 * spec + (n - 0.5) * 22 + (h - 0.5) * 14;
          b = 114 * base + 34 * spec + (n - 0.5) * 22 + (h - 0.5) * 14;
          if (!cross && t < 0.28) { r += 22; g += 24; b += 26; }
          // 锈迹（竖向流痕加强）
          const rust = smooth(0.58, 0.78, n * 0.55 + n2 * 0.45);
          if (rust > 0.04) {
            const q = Math.min(1, rust * 1.25);
            r = mix(r, 124, q * 0.78); g = mix(g, 82, q * 0.78); b = mix(b, 46, q * 0.78);
          }
          // 十字交点铆钉
          if (cross && dx < 3 && dy < 3) {
            const dd = Math.sqrt(dx * dx + dy * dy);
            if (dd < 2.8) { r += 16; g += 16; b += 17; }
            else if (dd < 3.8) { r *= 0.8; g *= 0.8; b *= 0.8; }
          }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    duct(ctx) {
      const f = field(2, 32, 3, 1161);   // 横向拉丝
      const f2 = field(4, 4, 3, 1163);   // 大块明暗
      const f3 = field(16, 16, 2, 1165); // 细斑/锈
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1167);
        const bandY = y & 63;
        let r = 146 + (n - 0.5) * 22 + (n2 - 0.5) * 20 + (n3 - 0.5) * 10 + (h - 0.5) * 8;
        let g = 150 + (n - 0.5) * 22 + (n2 - 0.5) * 20 + (n3 - 0.5) * 10 + (h - 0.5) * 8;
        let b = 156 + (n - 0.5) * 22 + (n2 - 0.5) * 20 + (n3 - 0.5) * 10 + (h - 0.5) * 8;
        // 横向接缝（每 64px 一道）
        if (bandY < 3) { const d = 0.60 + bandY * 0.07; r *= d; g *= d; b *= d; }
        else if (bandY < 5) { r += 16; g += 17; b += 18; }
        else if (bandY > 58) { r -= 8; g -= 8; b -= 8; }
        // 铆钉两排
        for (let rv = 0; rv < 2; rv++) {
          const cy = rv ? 46 : 14;
          const off = rv ? 32 : 0;
          const dyr = bandY - cy;
          if (dyr > -5 && dyr < 5) {
            const rx = ((x - off - 10) & 63) - 10;
            const dd = Math.sqrt(rx * rx + dyr * dyr);
            if (dd < 4.2) {
              if (dd > 3.1) { r *= 0.62; g *= 0.62; b *= 0.62; }
              else { const hl = (-rx - dyr) * 0.5; r += 22 + hl; g += 22 + hl; b += 24 + hl; }
            } else if (dd < 6) { r *= 0.9; g *= 0.9; b *= 0.9; }
          }
        }
        // 接缝附近的锈蚀
        const seamHeat = bandY < 10 ? (10 - bandY) / 10 : (bandY > 56 ? (bandY - 56) / 8 : 0);
        const rust = smooth(0.55, 0.78, n3 * 0.55 + n2 * 0.45) * (0.35 + seamHeat * 0.65);
        if (rust > 0.04) {
          const q = Math.min(1, rust * 1.15);
          r = mix(r, 126, q * 0.8); g = mix(g, 80, q * 0.8); b = mix(b, 44, q * 0.8);
        }
        // 竖向锈水痕
        if (n2 > 0.62 && n3 < 0.45) { const t = (n2 - 0.62) * 0.8; r = mix(r, 112, t * 0.45); g = mix(g, 86, t * 0.45); b = mix(b, 60, t * 0.45); }
        // 细小划痕
        if (h > 0.996) { r += 26; g += 26; b += 27; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    scaffold(ctx) {
      const f = field(2, 16, 3, 1171);   // 横向木纹
      const f2 = field(4, 4, 3, 1173);   // 漆面磨损
      const f3 = field(32, 32, 2, 1175); // 细锈
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1177);
        const row = y >> 6;
        const ly = y & 63;
        let r = 178 + (n - 0.5) * 20 + (n2 - 0.5) * 16 + (h - 0.5) * 10;
        let g = 132 + (n - 0.5) * 16 + (n2 - 0.5) * 12 + (h - 0.5) * 9;
        let b = 48 + (n - 0.5) * 10 + (n2 - 0.5) * 8 + (h - 0.5) * 7;
        // 透出的木纹
        const grain = Math.sin(n * 9.0 + ly * 0.42 + row * 1.3);
        r += grain * 5; g += grain * 4; b += grain * 2;
        // 木板缝（每 64px）
        if (ly < 2) { const q = 0.42 + ly * 0.1; r *= q; g *= q; b *= q; }
        else if (ly < 4) { r += 20; g += 16; b += 6; }
        else if (ly > 59) { r *= 0.82; g *= 0.82; b *= 0.82; }
        // 漆面剥落：露木/锈
        const wear = smooth(0.54, 0.68, n2 + (n3 - 0.5) * 0.35 + (h - 0.5) * 0.06);
        if (wear > 0) {
          let wr = 104 + (n - 0.5) * 36 + (h - 0.5) * 16;
          let wg = 74 + (n - 0.5) * 26 + (h - 0.5) * 12;
          let wb = 42 + (n - 0.5) * 16 + (h - 0.5) * 8;
          if (n3 > 0.58) { wr = 118 + (n3 - 0.5) * 40; wg = 70 + (n3 - 0.5) * 20; wb = 34 + (n3 - 0.5) * 12; }
          r = mix(r, wr, wear * 0.9); g = mix(g, wg, wear * 0.9); b = mix(b, wb, wear * 0.9);
        }
        // 钉头（每块板两端）
        const nx = Math.min(Math.abs(x - 12), Math.abs(x - 244));
        const ny = Math.min(Math.abs(ly - 16), Math.abs(ly - 48));
        const dd = Math.sqrt(nx * nx + ny * ny);
        if (dd < 3.4) {
          if (dd > 2.4) { r *= 0.55; g *= 0.55; b *= 0.55; }
          else { r = 98 + (3.4 - dd) * 14; g = 98 + (3.4 - dd) * 14; b = 100 + (3.4 - dd) * 14; }
        }
        // 细小划痕
        if (h > 0.993) { r += 22; g += 18; b += 8; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    /* ===== 雨林河谷 ===== */
    water(ctx) {
      const f = field(4, 4, 3, 1181);
      const f2 = field(8, 8, 3, 1183);
      const f3 = field(4, 4, 2, 1185);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1187);
        const wx = x / SIZE, wy = y / SIZE;
        let w = Math.sin(TAU * (wx * 2 + wy * 1) + n * 6.0)
              + 0.62 * Math.sin(TAU * (wx * 3 - wy * 2) + n2 * 6.0 + 1.3)
              + 0.42 * Math.sin(TAU * (wx * 1 + wy * 4) + (n + n2) * 4.0 + 2.1)
              + 0.28 * Math.sin(TAU * (wx * 5 - wy * 1) + n3 * 8.0);
        w /= 2.3;
        const crest = smooth(0.12, 0.72, w);
        const trough = smooth(0.12, 0.72, -w);
        let r = 28 + crest * 28 + (n - 0.5) * 12;
        let g = 74 + crest * 40 + (n2 - 0.5) * 16;
        let b = 78 + crest * 36 + (n - 0.5) * 16;
        r -= trough * 10; g -= trough * 18; b -= trough * 14;
        // 波峰高光
        const glint = smooth(0.70, 0.96, w) * smooth(0.40, 0.70, n2);
        r += glint * 150; g += glint * 160; b += glint * 150;
        // 细碎反光
        if (h > 0.996) { r += 55; g += 65; b += 60; }
        // 焦散细线
        const ca = Math.abs(Math.sin(TAU * (wx * 2 + wy * 3) + n * 9.0));
        const caust = Math.pow(1 - ca, 16) * 0.5;
        r += caust * 40; g += caust * 60; b += caust * 55;
        // 浮沫/微光
        if (crest > 0.82 && h > 0.86) { const q = (crest - 0.82) * 4; r += q * 30; g += q * 32; b += q * 30; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    riverbed(ctx) {
      const f = field(4, 4, 3, 1191);
      const f2 = field(16, 16, 2, 1193);
      const vor = makeVoronoi(13, 1195, 0.9);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        vor(x, y);
        const d1 = VO.d1, d2 = VO.d2, id = VO.id, dx = VO.dx, dy = VO.dy;
        const edge = d2 - d1;
        const border = 1 - smooth(0.0, 0.17, edge);
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1197);
        let br = 78 + id * 46 + (n2 - 0.5) * 20;
        let bg = 80 + id * 40 + (n2 - 0.5) * 18;
        let bb = 66 + id * 30 + (n2 - 0.5) * 16;
        const shade = clamp01(0.5 - dx * 0.75 - dy * 0.95);
        const lum = 0.62 + shade * 0.62 + (n - 0.5) * 0.22 + (h - 0.5) * 0.10;
        let r = br * lum, g = bg * lum, b = bb * lum;
        // 湿润高光
        const spec = Math.pow(shade, 5) * (0.5 + n2 * 0.5) * 1.6;
        r += spec * 90; g += spec * 100; b += spec * 100;
        // 石缝暗泥
        const q = border * 0.78;
        r = mix(r, 26, q); g = mix(g, 30, q); b = mix(b, 24, q);
        // 淤泥斑
        if (n > 0.6) { const t = (n - 0.6) * 0.8; r = mix(r, 58, t); g = mix(g, 62, t); b = mix(b, 42, t); }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    /* ===== 冰封 ===== */
    snow(ctx) {
      const f = field(4, 4, 3, 1211);
      const f2 = field(16, 16, 3, 1213);
      const f3 = field(64, 64, 2, 1215);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1217);
        // 雪丘起伏 + 风纹
        const drift = Math.sin(TAU * x / SIZE + TAU * y * 2 / SIZE + n * 7.0);
        const ripple = Math.sin(TAU * y * 10 / SIZE + TAU * x * 2 / SIZE + n2 * 9.0);
        let lum = 0.92 + (n - 0.5) * 0.10 + (n2 - 0.5) * 0.08 + drift * 0.03 + ripple * 0.035 + (n3 - 0.5) * 0.04 + (h - 0.5) * 0.03;
        let r = 228 * lum, g = 233 * lum, b = 241 * lum;
        // 蓝影
        const shadow = smooth(0.5, 0.82, n * 0.6 + n2 * 0.4) * 0.42;
        r = mix(r, 188, shadow); g = mix(g, 206, shadow); b = mix(b, 230, shadow);
        // 冰晶闪光
        if (h > 0.993) { const q = (h - 0.993) * 160; r += q; g += q; b += q; }
        if (h < 0.012) { r -= 14; g -= 12; b -= 8; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    ice_wall(ctx) {
      const f = field(4, 4, 3, 1221);
      const f2 = field(16, 16, 3, 1223);
      const vor = makeVoronoi(5, 1225, 0.9);
      const vor2 = makeVoronoi(11, 1227, 0.95);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1229);
        vor(x, y);
        const e1 = VO.d2 - VO.d1, id1 = VO.id, dx1 = VO.dx, dy1 = VO.dy;
        vor2(x, y);
        const e2 = VO.d2 - VO.d1;
        const crack1 = 1 - smooth(0.0, 0.07, e1);
        const crack2 = (1 - smooth(0.0, 0.05, e2)) * smooth(0.3, 0.6, n);
        // 冰体底色
        let r = 150 + (n - 0.5) * 34 + (n2 - 0.5) * 22 + (id1 - 0.5) * 14;
        let g = 184 + (n - 0.5) * 30 + (n2 - 0.5) * 20 + (id1 - 0.5) * 12;
        let b = 208 + (n - 0.5) * 24 + (n2 - 0.5) * 18 + (id1 - 0.5) * 10;
        // 冰体内部起伏
        const fac = clamp01(0.5 - dx1 * 0.6 - dy1 * 0.8);
        r += (fac - 0.5) * 18; g += (fac - 0.5) * 16; b += (fac - 0.5) * 14;
        // 霜斑
        const frost = smooth(0.56, 0.74, n * 0.5 + n2 * 0.5);
        r = mix(r, 222, frost * 0.55); g = mix(g, 236, frost * 0.55); b = mix(b, 248, frost * 0.55);
        // 深浅裂纹
        r = mix(r, 238, crack1 * 0.85); g = mix(g, 248, crack1 * 0.85); b = mix(b, 255, crack1 * 0.85);
        r = mix(r, 210, crack2 * 0.5); g = mix(g, 232, crack2 * 0.5); b = mix(b, 248, crack2 * 0.5);
        // 裂边暗影
        const crackEdge = (1 - smooth(0.07, 0.14, e1)) * (1 - crack1);
        r -= crackEdge * 22; g -= crackEdge * 18; b -= crackEdge * 12;
        // 气泡
        if (h > 0.995) { r += 30; g += 26; b += 20; }
        // 斜向反光
        const sheen = Math.sin(TAU * (x * 2 + y * 1) / SIZE + (n2 - 0.5) * 3.0) * 6;
        c[0] = clamp255(r + sheen); c[1] = clamp255(g + sheen); c[2] = clamp255(b + sheen);
      });
    },

    concrete(ctx) {
      const f = field(4, 4, 4, 1231);
      const f2 = field(16, 16, 3, 1233);
      const f3 = field(64, 64, 2, 1235);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1237), h2 = hash2(x, y, 1239);
        const lum = 0.86 + (n - 0.5) * 0.34 + (n2 - 0.5) * 0.22 + (n3 - 0.5) * 0.10 + (h - 0.5) * 0.08;
        let r = 140 * lum, g = 141 * lum, b = 143 * lum;
        // 骨料颗粒
        if (h2 > 0.955) { const t = 0.35 + (h2 - 0.955) * 8; r += 35 * t; g += 34 * t; b += 32 * t; }
        else if (h2 < 0.025) { r -= 26; g -= 26; b -= 26; }
        // 气孔
        if (n3 < 0.24 && n2 < 0.46) { r -= 22; g -= 22; b -= 22; }
        // 水渍/油渍
        const stain = smooth(0.56, 0.72, n);
        r = mix(r, 112, stain * 0.28); g = mix(g, 108, stain * 0.28); b = mix(b, 100, stain * 0.28);
        // 细裂缝
        const cr = Math.abs(Math.sin(TAU * (x * 1 + y * 2) / SIZE + n2 * 8.0 + n * 4.0));
        const crack = Math.pow(1 - cr, 36) * 0.42 * smooth(0.42, 0.62, n3 * 0.5 + n2 * 0.5);
        r *= 1 - crack; g *= 1 - crack; b *= 1 - crack;
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    brick(ctx) {
      const f = field(4, 4, 3, 1241);
      const f2 = field(16, 16, 2, 1243);
      px(ctx, (x, y, c) => {
        const row = (y / 32) | 0;
        const off = (row & 1) * 32;
        const lx = (x + off) & 63;
        const ly = y & 31;
        const bx = ((x + off) >> 6) & 3;
        const h = hash2(bx, row, 1245);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], hh = hash2(x, y, 1247);
        const ex = lx < 2 ? lx : (lx > 61 ? 63 - lx : 9);
        const ey = ly < 2 ? ly : (ly > 29 ? 31 - ly : 9);
        let r, g, b;
        if (ex < 2 || ey < 2) {
          const m = 0.88 + n * 0.22 + (hh - 0.5) * 0.18;
          r = 168 * m; g = 160 * m; b = 148 * m;
          if ((ex === 1 && lx > 61) || (ey === 1 && ly > 29)) { r *= 0.76; g *= 0.76; b *= 0.76; }
        } else {
          const tone = (h - 0.5) * 34;
          r = 150 + tone + (n - 0.5) * 26 + (n2 - 0.5) * 18 + (hh - 0.5) * 14;
          g = 92 + tone * 0.7 + (n - 0.5) * 20 + (n2 - 0.5) * 14 + (hh - 0.5) * 12;
          b = 74 + tone * 0.55 + (n - 0.5) * 16 + (n2 - 0.5) * 12 + (hh - 0.5) * 11;
          // 过火砖黑斑
          const burnt = smooth(0.62, 0.80, n * 0.55 + h * 0.45 + (n2 - 0.5) * 0.3);
          r = mix(r, 86, burnt * 0.45); g = mix(g, 58, burnt * 0.45); b = mix(b, 52, burnt * 0.45);
          // 倒角
          if (ly >= 2 && ly < 5) { r += 12; g += 10; b += 8; }
          if (ly > 26) { r -= 16; g -= 14; b -= 12; }
          if (lx >= 2 && lx < 5) { r += 8; g += 7; b += 6; }
          if (lx > 58 && lx < 62) { r -= 12; g -= 10; b -= 9; }
          // 崩角
          if ((lx < 6 || lx > 57) && (ly < 6 || ly > 25) && hash2(x, y, 1249) > 0.55) { r -= 18; g -= 14; b -= 12; }
          // 表面针孔
          if (hh > 0.985) { r -= 20; g -= 16; b -= 14; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    crate(ctx) {
      const gH = field(2, 20, 3, 1251); // 横纹
      const f2 = field(4, 4, 3, 1253);  // 大块明暗
      const f3 = field(32, 32, 2, 1255); // 细斑
      const nails = [
        [10, 10], [10, 128], [10, 246], [246, 10], [246, 128], [246, 246],
        [128, 10], [128, 246], [27, 27], [229, 229], [229, 27], [27, 229]
      ];
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = gH[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1257);
        const edgeX = Math.min(x, 255 - x), edgeY = Math.min(y, 255 - y);
        const inFrame = edgeX < 20 || edgeY < 20;
        // 斜撑判断（框内）
        const d1 = Math.abs(x - y), d2 = Math.abs(x + y - 256);
        const inBrace = !inFrame && (d1 < 13 || d2 < 13);
        let lum = 1.0 + (n - 0.5) * 0.34 + (n2 - 0.5) * 0.20 + (n3 - 0.5) * 0.10 + (h - 0.5) * 0.08;
        let r = 146 * lum, g = 105 * lum, b = 58 * lum;
        // 木纹沿构件方向
        if (inFrame) {
          // 左右框竖纹，上下框横纹
          if (edgeX < 20 && edgeX <= edgeY) {
            const v = gH[((y & 255)) * SIZE + ((x + 64) & 255)]; // 交换坐标 → 竖纹
            const q = (v - 0.5) * 30;
            r += q; g += q * 0.72; b += q * 0.42;
          } else {
            const q = (n - 0.5) * 30;
            r += q; g += q * 0.72; b += q * 0.42;
          }
          // 框板色调略深 + 边框线
          r *= 0.94; g *= 0.94; b *= 0.94;
          const innerEdge = Math.min(edgeX < 20 ? 20 - edgeX : 0, edgeY < 20 ? 20 - edgeY : 0);
          if (innerEdge === 0) { r *= 0.55; g *= 0.55; b *= 0.55; }
          else if (innerEdge < 3) { r += 18; g += 14; b += 8; }
          // 外角高光
          if (edgeX < 2 || edgeY < 2) { r += 10; g += 8; b += 5; }
        } else if (inBrace) {
          // 斜撑：沿对角线取木纹
          let v;
          if (d1 < d2) v = gH[((x + y) & 255) * SIZE + ((x - y + 512) & 255)];
          else v = gH[((y - x + 512) & 255) * SIZE + ((x + y - 256) & 255)];
          const q = (v - 0.5) * 34;
          r += q; g += q * 0.72; b += q * 0.42;
          r *= 0.98; g *= 0.98; b *= 0.98;
          const db = Math.min(d1, d2);
          if (db > 10) { r *= 0.62; g *= 0.62; b *= 0.62; }
          else if (db < 2.5) { r += 20; g += 16; b += 9; }
        } else {
          // 箱板：横向木板 + 板缝（每 64px）
          const ly = y & 63;
          if (ly < 2) { r *= 0.52; g *= 0.52; b *= 0.52; }
          else if (ly < 4) { r += 14; g += 11; b += 6; }
          else if (ly > 61) { r *= 0.8; g *= 0.8; b *= 0.8; }
          // 框投下的阴影
          if (edgeX < 28 || edgeY < 28) { const s = 1 - (Math.min(edgeX < 20 ? 20 : 28, edgeY < 20 ? 20 : 28) - 20) / 8; r *= 1 - s * 0.22; g *= 1 - s * 0.22; b *= 1 - s * 0.22; }
        }
        // 污渍/磨损
        if (n2 > 0.64) { const t = (n2 - 0.64) * 0.9; r *= 1 - t * 0.28; g *= 1 - t * 0.26; b *= 1 - t * 0.24; }
        if (n3 < 0.2) { r -= 12; g -= 10; b -= 7; }
        // 钉子
        if (x < 40 || x > 215 || y < 40 || y > 215) {
          for (let k = 0; k < nails.length; k++) {
            const nxp = nails[k][0], nyp = nails[k][1];
            const ddx = x - nxp, ddy = y - nyp;
            const dd = Math.sqrt(ddx * ddx + ddy * ddy);
            if (dd < 3.6) {
              if (dd > 2.6) { r *= 0.45; g *= 0.45; b *= 0.45; }
              else { const hl = (-ddx - ddy) * 4; r = 96 + hl; g = 98 + hl; b = 102 + hl; }
            }
          }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    metal(ctx) {
      const f = field(2, 32, 3, 1261); // 横向拉丝
      const f2 = field(4, 4, 3, 1263);
      const f3 = field(32, 32, 2, 1265);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1267);
        const bx = Math.min(x, 255 - x), by = Math.min(y, 255 - y);
        const frame = Math.min(bx, by);
        let lum = 0.86 + (n - 0.5) * 0.26 + (n2 - 0.5) * 0.20 + (n3 - 0.5) * 0.08 + (h - 0.5) * 0.06;
        let r = 128 * lum, g = 132 * lum, b = 138 * lum;
        // 边框（8px，分两半拼合成 16px 梁）
        if (frame < 8) {
          if (frame < 2) { r += 16; g += 16; b += 17; }
          else if (frame === 7) { r *= 0.5; g *= 0.5; b *= 0.5; }
          else if (frame === 6) { r += 12; g += 12; b += 13; }
          else if (frame > 2 && frame < 6) { r *= 0.92; g *= 0.92; b *= 0.92; }
          // 边框上的铆钉
          let nx, ny;
          if (bx <= by) { nx = bx - 3.5; ny = ((y + 16) & 63) - 16; }
          else { ny = by - 3.5; nx = ((x + 16) & 63) - 16; }
          const dd = Math.sqrt(nx * nx + ny * ny);
          if (dd < 3.6) {
            if (dd > 2.6) { r *= 0.55; g *= 0.55; b *= 0.55; }
            else { const hl = (-nx - ny) * 0.8; r += 26 + hl; g += 26 + hl; b += 27 + hl; }
          }
        } else {
          // 面板内侧：靠近边框的阴影
          if (frame < 13) { const q = 1 - (frame - 8) / 5; r *= 1 - q * 0.16; g *= 1 - q * 0.16; b *= 1 - q * 0.16; }
          // 斜向划痕
          const s1 = Math.abs(Math.sin(TAU * (x * 1 + y * 2) / SIZE + (n - 0.5) * 9.0));
          const scr = Math.pow(1 - s1, 60) * smooth(0.48, 0.68, n3) * 0.55;
          r += scr * 90; g += scr * 92; b += scr * 96;
          // 污渍
          if (n2 > 0.62) { const t = (n2 - 0.62) * 0.8; r *= 1 - t * 0.25; g *= 1 - t * 0.25; b *= 1 - t * 0.23; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    dark_metal(ctx) {
      const f = field(4, 16, 3, 1271);
      const f2 = field(4, 4, 3, 1273);
      const f3 = field(32, 32, 2, 1275);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1277);
        const lx = x & 127, ly = y & 127;
        const ex = Math.min(lx, 127 - lx), ey = Math.min(ly, 127 - ly);
        let lum = 0.86 + (n - 0.5) * 0.30 + (n2 - 0.5) * 0.22 + (n3 - 0.5) * 0.10 + (h - 0.5) * 0.05;
        let r = 62 * lum + 3, g = 64 * lum + 4, b = 68 * lum + 5;
        // 板缝（128 格）
        if (ex < 1 || ey < 1) { r *= 0.42; g *= 0.42; b *= 0.42; }
        else if (ex < 4 || ey < 4) { r += 12; g += 12; b += 13; }
        else {
          // 螺栓（每块板四角）
          const dxb = Math.min(Math.abs(lx - 20), Math.abs(lx - 108));
          const dyb = Math.min(Math.abs(ly - 20), Math.abs(ly - 108));
          const dd = Math.sqrt(dxb * dxb + dyb * dyb);
          if (dd < 4.4) {
            if (dd > 3.2) { r *= 0.55; g *= 0.55; b *= 0.55; }
            else { const hl = (ly < 64 ? 1 : 1) * (1 - dd / 4.4) * 16; r += hl; g += hl; b += hl + 2; }
          }
          // 轻微油膜反光
          const sheen = Math.sin(TAU * (x * 1 + y * 1) / SIZE + (n2 - 0.5) * 3.0);
          r += sheen * 4; g += sheen * 4; b += sheen * 5;
          // 细划痕
          const s1 = Math.abs(Math.sin(TAU * (x * 2 - y * 1) / SIZE + (n - 0.5) * 9.0));
          const scr = Math.pow(1 - s1, 70) * smooth(0.5, 0.7, n3) * 0.5;
          r += scr * 70; g += scr * 72; b += scr * 76;
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    tile_floor(ctx) {
      const f = field(4, 4, 3, 1281);
      const f2 = field(32, 32, 2, 1283);
      px(ctx, (x, y, c) => {
        const lx = x & 63, ly = y & 63;
        const tx = x >> 6, ty = y >> 6;
        const h = hash2(tx, ty, 1285);
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], hh = hash2(x, y, 1287);
        const ex = Math.min(lx, 63 - lx), ey = Math.min(ly, 63 - ly);
        let r, g, b;
        if (ex < 2 || ey < 2) {
          // 砖缝
          const m = 0.88 + n * 0.22 + (hh - 0.5) * 0.16;
          r = 96 * m; g = 94 * m; b = 90 * m;
          // 脏污
          if (n2 > 0.6) { const t = (n2 - 0.6) * 0.8; r *= 1 - t * 0.2; g *= 1 - t * 0.2; b *= 1 - t * 0.18; }
        } else {
          const tone = (h - 0.5) * 18;
          let lum = 0.90 + (n - 0.5) * 0.24 + (n2 - 0.5) * 0.12 + (hh - 0.5) * 0.08;
          r = (172 + tone) * lum;
          g = (172 + tone) * lum;
          b = (168 + tone * 0.9) * lum;
          // 砖面斑点（水磨石感）
          if (hh > 0.985) { r -= 24; g -= 24; b -= 22; }
          if (hash2(x, y, 1289) > 0.99) { r += 18; g += 18; b += 17; }
          // 倒角
          if (ex < 5 || ey < 5) { r += 13; g += 13; b += 12; }
          if (ex > 11 || ey > 11) { r -= 12; g -= 12; b -= 11; }
          // 靠缝积灰
          if (ex < 7 || ey < 7) { const t = 1 - Math.min(ex, ey) / 7; r *= 1 - t * 0.10; g *= 1 - t * 0.10; b *= 1 - t * 0.09; }
          // 高光条带
          const gl = Math.sin(TAU * (x + y) / SIZE + n * 2.5) * 4;
          r += gl; g += gl; b += gl;
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    gravel(ctx) {
      const f = field(4, 4, 3, 1291);
      const f2 = field(32, 32, 2, 1293);
      const vor = makeVoronoi(14, 1295, 0.92);
      const vorS = makeVoronoi(32, 1297, 0.95);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1299);
        vor(x, y);
        const d1 = VO.d1, d2 = VO.d2, id = VO.id, dx = VO.dx, dy = VO.dy;
        const edge = 1 - smooth(0.0, 0.14, d2 - d1);
        const shade = clamp01(0.5 - dx * 0.8 - dy * 1.0);
        let tone = 0.66 + id * 0.45 + shade * 0.5 + (n - 0.5) * 0.2 + (h - 0.5) * 0.12;
        let r = (112 + id * 36) * tone;
        let g = (108 + id * 30) * tone;
        let b = (102 + id * 24) * tone;
        const spec = Math.pow(shade, 6) * (0.4 + n2 * 0.7) * 1.2;
        r += spec * 70; g += spec * 70; b += spec * 66;
        // 石缝里的小碎石
        if (edge > 0.22) {
          vorS(x, y);
          const sd2 = VO.d2 - VO.d1, sid = VO.id, sdx = VO.dx, sdy = VO.dy;
          const sEdge = 1 - smooth(0.0, 0.2, sd2);
          const sShade = clamp01(0.5 - sdx * 0.8 - sdy * 1.0);
          const st = 0.5 + sid * 0.4 + sShade * 0.4 + (n2 - 0.5) * 0.2;
          const sr = (90 + sid * 34) * st, sg = (88 + sid * 28) * st, sb = (82 + sid * 22) * st;
          const k = edge;
          r = mix(r, sr, k); g = mix(g, sg, k); b = mix(b, sb, k);
          const dark = sEdge * 0.55 * k;
          r = mix(r, 34, dark); g = mix(g, 33, dark); b = mix(b, 30, dark);
        } else {
          const dark = edge * 0.5;
          r = mix(r, 34, dark); g = mix(g, 33, dark); b = mix(b, 30, dark);
        }
        // 缝隙泥土
        if (n2 > 0.62) { const t = (n2 - 0.62) * 0.7; r = mix(r, 70, t); g = mix(g, 66, t); b = mix(b, 58, t); }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    plank(ctx) {
      const gH = field(2, 16, 3, 1301);
      const f2 = field(4, 4, 3, 1303);
      const f3 = field(32, 32, 2, 1305);
      px(ctx, (x, y, c) => {
        const row = y >> 5;
        const ly = y & 31;
        const idx = y * SIZE + x;
        const n = gH[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1307);
        const hb = hash2(row, 0, 1309);
        let r = 122 + (hb - 0.5) * 24 + (n - 0.5) * 34 + (n2 - 0.5) * 18 + (h - 0.5) * 12;
        let g = 88 + (hb - 0.5) * 18 + (n - 0.5) * 26 + (n2 - 0.5) * 14 + (h - 0.5) * 10;
        let b = 52 + (hb - 0.5) * 12 + (n - 0.5) * 18 + (n2 - 0.5) * 10 + (h - 0.5) * 8;
        // 年轮纹
        const ring = Math.sin(ly * 0.55 + n * 9.0 + Math.sin(TAU * x * 2 / SIZE + row) * 1.2);
        r += ring * 7; g += ring * 5; b += ring * 3;
        // 板端对接缝（每块板一根竖缝）
        const jx = ((hb * 200 + 30) | 0) & 255;
        const dxj = Math.abs(x - jx), dJoin = Math.min(dxj, 256 - dxj);
        if (dJoin < 1.5) { r *= 0.58; g *= 0.58; b *= 0.58; }
        else if (dJoin < 3.2) { r += 10; g += 8; b += 5; }
        // 木节
        const kx = ((hb * 137 + 60) | 0) & 255;
        const kdx = ((x - kx + 384) & 255) - 128, kdy = ly - 16;
        const kd = Math.sqrt((kdx * 0.5) * (kdx * 0.5) + kdy * kdy);
        if (kd < 13) {
          const k = 1 - kd / 13;
          const kr = 10 + Math.cos(kd * 1.1) * 9;
          r -= kr * k; g -= kr * k * 0.75; b -= kr * k * 0.5;
        }
        // 板缝
        if (ly < 2) { const q = 0.42 + ly * 0.12; r *= q; g *= q; b *= q; }
        else if (ly < 4) { r += 15; g += 12; b += 7; }
        else if (ly > 29) { r *= 0.8; g *= 0.8; b *= 0.78; }
        // 钉子（每块板两端）
        const nx = Math.min(Math.abs(x - 10), Math.abs(x - 246));
        const ny = Math.abs(ly - 16);
        const dd = Math.sqrt(nx * nx + ny * ny);
        if (dd < 2.8) {
          if (dd > 2.0) { r *= 0.5; g *= 0.5; b *= 0.5; }
          else { r = 92 + (2.8 - dd) * 16; g = 92 + (2.8 - dd) * 16; b = 96 + (2.8 - dd) * 16; }
        }
        // 磨损/划痕
        if (n3 > 0.66) { const t = (n3 - 0.66) * 0.8; r += t * 16; g += t * 12; b += t * 7; }
        if (h > 0.994) { r += 24; g += 20; b += 12; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    accent_t(ctx) { accentCloth(ctx, 186, 132, 62, 86, 54, 18, 1311); },
    accent_ct(ctx) { accentCloth(ctx, 84, 126, 168, 28, 50, 82, 1321); },

    hazard(ctx) {
      const f = field(4, 4, 3, 1331);
      const f2 = field(16, 16, 3, 1333);
      const f3 = field(64, 64, 2, 1335);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1337);
        // 45° 黄黑条纹（周期 64，跨边界无缝）
        const s = (x + y) & 63;
        const isBlack = s < 32;
        const edge = isBlack ? Math.min(s, 32 - s) : Math.min(s - 32, 64 - s);
        const t = smooth(0, 1.6, edge);
        const blackAmt = isBlack ? t : 1 - t;
        // 黄漆
        const yn = 0.94 + (n - 0.5) * 0.20 + (n2 - 0.5) * 0.12 + (h - 0.5) * 0.06;
        let yr = 198 * yn, yg = 162 * yn, yb = 48 * yn;
        // 黑漆
        const kn = 0.9 + (n2 - 0.5) * 0.5 + (h - 0.5) * 0.12;
        let kr = 30 * kn, kg = 29 * kn, kb = 27 * kn;
        // 高光（黑漆微亮）
        if (blackAmt > 0.5 && n3 > 0.55) { const q = (n3 - 0.55) * 10; kr += q; kg += q; kb += q; }
        let r = mix(yr, kr, blackAmt), g = mix(yg, kg, blackAmt), b = mix(yb, kb, blackAmt);
        // 掉漆磨损 → 露金属/锈
        const wear = smooth(0.58, 0.72, n2 * 0.6 + n3 * 0.4 + (n - 0.5) * 0.16);
        if (wear > 0) {
          const metal = n > 0.52;
          let wr, wg, wb;
          if (metal) { wr = 116 + (n - 0.5) * 34; wg = 112 + (n - 0.5) * 30; wb = 104 + (n - 0.5) * 26; if (n3 > 0.6) { wr = 122; wg = 78; wb = 42; } }
          else { wr = 94 + (n - 0.5) * 24; wg = 68 + (n - 0.5) * 20; wb = 40 + (n - 0.5) * 16; }
          r = mix(r, wr, wear * 0.9); g = mix(g, wg, wear * 0.9); b = mix(b, wb, wear * 0.9);
        }
        // 划痕
        if (h > 0.995) { r += 30; g += 28; b += 22; }
        // 污垢
        if (n < 0.4) { const q = (0.4 - n) * 0.9; r *= 1 - q * 0.28; g *= 1 - q * 0.26; b *= 1 - q * 0.22; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    glass(ctx) {
      const f = field(4, 4, 3, 1341);
      const f2 = field(16, 16, 3, 1343);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1345);
        const bx = Math.min(x, 255 - x), by = Math.min(y, 255 - y);
        const inFrame = bx < 12 || by < 12;
        let r, g, b;
        if (inFrame) {
          const d = Math.min(bx, by);
          const edgeHi = smooth(8, 11, d);
          const outerDk = 1 - smooth(0, 2, d);
          const lum = 0.78 + (n2 - 0.5) * 0.16 + (h - 0.5) * 0.08 + edgeHi * 0.22 - outerDk * 0.25;
          r = 68 * lum; g = 70 * lum; b = 74 * lum;
          if (d > 10.8 && d < 12) { r *= 0.6; g *= 0.6; b *= 0.6; }
        } else {
          let lum = 0.85 + (n - 0.5) * 0.22 + (n2 - 0.5) * 0.12;
          r = 120 * lum; g = 164 * lum; b = 194 * lum;
          // 斜向反光带
          const refl = Math.sin(TAU * (x + y * 2) / SIZE + (n2 - 0.5) * 2.5);
          const band = smooth(0.55, 0.95, refl) * 0.38;
          r += band * 150; g += band * 150; b += band * 140;
          // 细反光线
          const refl2 = Math.pow(Math.max(0, Math.sin(TAU * (x * 2 - y) / SIZE + 0.8)), 12) * 0.28;
          r += refl2 * 120; g += refl2 * 130; b += refl2 * 130;
          // 污渍云斑
          const smudge = smooth(0.55, 0.75, n * 0.6 + n2 * 0.4);
          r = mix(r, 150, smudge * 0.22); g = mix(g, 170, smudge * 0.22); b = mix(b, 180, smudge * 0.22);
          // 内框阴影
          const inner = Math.min(x - 12, 243 - x, y - 12, 243 - y);
          const shadow = 1 - smooth(0, 10, inner);
          r *= 1 - shadow * 0.35; g *= 1 - shadow * 0.3; b *= 1 - shadow * 0.28;
          // 玻璃高光斜条
          const diag = Math.abs(((x * 2 + y) & 255) - 128);
          if (diag < 10) { const q = (1 - diag / 10) * 0.2; r += q * 200; g += q * 210; b += q * 215; }
          // 灰尘/划痕细点
          if (h > 0.997) { r += 30; g += 30; b += 30; }
          if (h < 0.01) { r -= 16; g -= 14; b -= 10; }
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    skin(ctx) {
      const f = field(4, 4, 3, 1351);
      const f2 = field(16, 16, 3, 1353);
      const f3 = field(64, 64, 2, 1355);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1357);
        const warm = (n - 0.5) * 18;
        let r = 201 + warm + (n2 - 0.5) * 12 + (n3 - 0.5) * 8 + (h - 0.5) * 9;
        let g = 161 + warm * 0.75 + (n2 - 0.5) * 10 + (n3 - 0.5) * 7 + (h - 0.5) * 8;
        let b = 128 + warm * 0.5 + (n2 - 0.5) * 9 + (n3 - 0.5) * 6 + (h - 0.5) * 7;
        // 毛孔/细纹
        if (h < 0.035) { r -= 16; g -= 14; b -= 12; }
        if (h > 0.975) { r += 10; g += 9; b += 8; }
        // 横向细皮纹
        const wr = Math.sin(TAU * y * 16 / SIZE + n2 * 5.0 + n * 2.0);
        r -= wr * 2.2; g -= wr * 1.8; b -= wr * 1.4;
        // 雀斑
        if (n3 > 0.68 && n2 > 0.55) {
          const t = Math.min(1, (n3 - 0.68) * 2.5);
          r = mix(r, 152, t * 0.5); g = mix(g, 112, t * 0.5); b = mix(b, 88, t * 0.5);
        }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    shirt_t(ctx) { cloth(ctx, 186, 122, 52, 1361, false); },
    shirt_ct(ctx) { cloth(ctx, 66, 96, 132, 1371, false); },
    pants(ctx) { cloth(ctx, 62, 64, 70, 1381, true); },

    gun_metal(ctx) {
      const f = field(2, 32, 3, 1391);
      const f2 = field(4, 4, 3, 1393);
      const f3 = field(32, 32, 2, 1395);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1397);
        const rowB = hash2(0, y, 1399) - 0.5;
        const lum = 0.82 + (n - 0.5) * 0.34 + rowB * 0.22 + (n2 - 0.5) * 0.24 + (n3 - 0.5) * 0.10 + (h - 0.5) * 0.06;
        let r = 58 * lum + 4, g = 60 * lum + 5, b = 66 * lum + 8;
        // 边缘磨亮
        const wear = smooth(0.6, 0.78, n2 * 0.6 + n3 * 0.4);
        r += wear * 26; g += wear * 27; b += wear * 30;
        // 细划痕
        const s1 = Math.abs(Math.sin(TAU * (x * 1 + y * 3) / SIZE + (n - 0.5) * 8.0));
        const scr = Math.pow(1 - s1, 60) * smooth(0.5, 0.7, n2) * 0.7;
        r += scr * 80; g += scr * 82; b += scr * 86;
        // 蓝钢高光
        const sheen = Math.sin(TAU * (x + y * 2) / SIZE + (n2 - 0.5) * 3.0);
        r += sheen * 3; g += sheen * 3.5; b += sheen * 5;
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    steel(ctx) {
      const f = field(2, 32, 3, 1401);
      const f2 = field(4, 4, 3, 1403);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1405);
        const rowB = hash2(0, y, 1407) - 0.5;
        const lum = 0.86 + (n - 0.5) * 0.22 + rowB * 0.18 + (n2 - 0.5) * 0.16 + (h - 0.5) * 0.05;
        let r = 186 * lum, g = 192 * lum, b = 200 * lum;
        // 斜向反光带
        const sheen = Math.sin(TAU * (x * 1 + y * 1) / SIZE + 0.6 + (n2 - 0.5) * 2.0);
        const hi = smooth(0.35, 0.95, sheen) * 0.16;
        r += hi * 120; g += hi * 125; b += hi * 130;
        // 细划痕
        const s1 = Math.abs(Math.sin(TAU * (x * 1 - y * 2) / SIZE + (n - 0.5) * 9.0));
        const scr = Math.pow(1 - s1, 70) * smooth(0.45, 0.7, n2) * 0.5;
        r -= scr * 60; g -= scr * 60; b -= scr * 58;
        // 污点
        if (hash2(x, y, 1409) > 0.997) { r -= 30; g -= 30; b -= 28; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    gun_wood(ctx) {
      const f = field(2, 16, 3, 1411);
      const f2 = field(4, 4, 3, 1413);
      const f3 = field(32, 32, 2, 1415);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1417);
        // 长木纹（横向波浪）
        const grain = Math.sin(TAU * y * 7 / SIZE + (n - 0.5) * 12.0 + Math.sin(TAU * x / SIZE + n2 * 3.0) * 1.6);
        const fine = Math.sin(TAU * y * 19 / SIZE + (n2 - 0.5) * 9.0 + (n3 - 0.5) * 3.0);
        const lum = 1.0 + (n - 0.5) * 0.30 + (n3 - 0.5) * 0.10 + (h - 0.5) * 0.05 + grain * 0.10 + fine * 0.045;
        let r = 118 * lum + grain * 10, g = 74 * lum + grain * 6, b = 38 * lum + grain * 2;
        // 深色木纹线
        const dark = smooth(0.45, 0.9, grain) * 0.25;
        r *= 1 - dark; g *= 1 - dark; b *= 1 - dark;
        // 清漆高光
        const sheen = smooth(0.55, 0.85, n2) * 0.5;
        const sp = Math.pow(Math.max(0, Math.sin(TAU * (x + y * 2) / SIZE + n * 3.0)), 10) * 0.15;
        r += sheen * 22 + sp * 50; g += sheen * 16 + sp * 36; b += sheen * 8 + sp * 18;
        // 磨损露浅木色
        if (n3 > 0.72) { const t = (n3 - 0.72) * 1.4; r = mix(r, 148, t * 0.4); g = mix(g, 108, t * 0.4); b = mix(b, 66, t * 0.4); }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    gun_polymer(ctx) {
      const f = field(4, 4, 3, 1421);
      const f2 = field(64, 64, 2, 1423);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], h = hash2(x, y, 1425);
        const grit = (h - 0.5) * 16 + (n2 - 0.5) * 14;
        const sheen = Math.sin(TAU * (x * 1 + y * 1) / SIZE + (n - 0.5) * 4.0) * 0.5 + 0.5;
        const lum = 0.90 + (n - 0.5) * 0.16 + sheen * 0.10;
        let r = 38 * lum + grit, g = 39 * lum + grit, b = 43 * lum + grit * 1.1;
        // 模压合缝线（每 128px）
        const sy = Math.abs((y & 127) - 64);
        if (sy < 1) { r *= 0.7; g *= 0.7; b *= 0.7; }
        else if (sy < 3) { r += 8; g += 8; b += 10; }
        // 磨亮
        const wear = smooth(0.62, 0.8, n);
        r += wear * 12; g += wear * 12; b += wear * 14;
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
    },

    /* ===== 地图标识 ===== */
    site_a(ctx) { siteMark(ctx, 1431, 168, 178, 196, 31, 102, 224, 'A'); },
    site_b(ctx) { siteMark(ctx, 1441, 196, 170, 162, 224, 41, 31, 'B'); },

    nuclear(ctx) {
      const f = field(4, 4, 3, 1451);
      const f2 = field(16, 16, 3, 1453);
      const f3 = field(64, 64, 2, 1455);
      px(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1457);
        let lum = 0.94 + (n - 0.5) * 0.16 + (n2 - 0.5) * 0.10 + (h - 0.5) * 0.06;
        let r = 236 * lum, g = 196 * lum, b = 58 * lum;
        if (n < 0.4) { const t = (0.4 - n) * 1.2; r *= 1 - t * 0.16; g *= 1 - t * 0.18; b *= 1 - t * 0.12; }
        if (n3 > 0.7) { const t = (n3 - 0.7) * 1.5; r *= 1 - t * 0.2; g *= 1 - t * 0.2; b *= 1 - t * 0.16; }
        c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b);
      });
      const baseImg = ctx.getImageData(0, 0, SIZE, SIZE);
      const cx = SIZE / 2, cy = SIZE / 2, R = SIZE * 0.38, r0 = SIZE * 0.13;
      ctx.save();
      ctx.fillStyle = 'rgba(26,25,22,0.94)';
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + k * TAU / 3;
        ctx.beginPath();
        ctx.arc(cx, cy, R, a - 0.52, a + 0.52);
        ctx.arc(cx, cy, r0, a + 0.52, a - 0.52, true);
        ctx.closePath(); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(cx, cy, r0 * 0.5, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(26,25,22,0.92)';
      ctx.lineWidth = 9;
      ctx.beginPath(); ctx.arc(cx, cy, SIZE * 0.44, 0, TAU); ctx.stroke();
      ctx.restore();
      wearOver(ctx, baseImg, (x, y) => {
        const idx = y * SIZE + x;
        const n = f[idx], n2 = f2[idx], n3 = f3[idx], h = hash2(x, y, 1459);
        const big = smooth(0.56, 0.70, n2 * 0.55 + n3 * 0.45);
        const fine = smooth(0.66, 0.82, hash2(x >> 1, y >> 1, 1461) * 0.7 + h * 0.3);
        return clamp01((big * 0.75 + fine * 0.35) * 0.8);
      });
      shade(ctx, (x, y, c) => {
        const idx = y * SIZE + x;
        const n = f[idx], h = hash2(x, y, 1463);
        const k = 1 + (n - 0.5) * 0.08 + (h - 0.5) * 0.07;
        c[0] = clamp255(c[0] * k); c[1] = clamp255(c[1] * k); c[2] = clamp255(c[2] * k);
      });
    },

    /* ===== 纯特效 ===== */
    flash(ctx) {
      px(ctx, (x, y, c) => {
        const dx = (x - SIZE / 2) / (SIZE / 2), dy = (y - SIZE / 2) / (SIZE / 2);
        const d = Math.sqrt(dx * dx + dy * dy);
        const v = Math.max(0, 1 - d);
        const a = Math.min(1, Math.pow(v, 1.8) * 1.35);
        c[0] = 255; c[1] = 255; c[2] = 255;
        c[3] = Math.round(255 * a);
      });
    },

    hole(ctx) {
      const rnd = RND.make(1471);
      const cracks = [];
      for (let i = 0; i < 11; i++) {
        cracks.push({
          a: rnd() * TAU, len: 24 + rnd() * 28,
          w: 0.035 + rnd() * 0.05, bend: (rnd() - 0.5) * 0.5
        });
      }
      px(ctx, (x, y, c) => {
        const dx = x - SIZE / 2, dy = y - SIZE / 2;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > 86) { c[0] = 0; c[1] = 0; c[2] = 0; c[3] = 0; return; }
        const ang = Math.atan2(dy, dx);
        const n = hash2(x >> 1, y >> 1, 1473);
        const wob = Math.sin(ang * 3 + 0.5) * 1.8 + Math.sin(ang * 5 + 2.1) * 1.2 + (n - 0.5) * 2.5;
        const hr = 15.0 + wob;
        const haloR = 30 + wob * 1.4;
        let r = 40, g = 36, b = 30, a = 0;
        if (d < hr) {
          const q = 1 - d / hr;
          r = 16 + q * 12; g = 14 + q * 10; b = 12 + q * 8;
          a = 255;
        } else if (d < haloR) {
          const t = (d - hr) / (haloR - hr);
          const chip = 0.5 + 0.5 * Math.sin(ang * 9 + n * 4);
          const baseR = 70 + (1 - t) * 30 + chip * 24;
          r = baseR; g = baseR * 0.94; b = baseR * 0.88;
          a = Math.round(235 * Math.pow(1 - t, 1.6));
        }
        // 放射裂纹
        let crackHit = 0;
        for (let k = 0; k < cracks.length; k++) {
          const cr = cracks[k];
          if (d >= hr + cr.len) continue;
          let da = ang - cr.a;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          const jitterArc = Math.sin(d * 0.25 + k * 1.7) * 0.04 + cr.bend * (d - hr) * 0.004;
          const dAng = Math.abs(da - jitterArc);
          const taper = 1 - Math.max(0, (d - cr.len) / 30);
          const wAng = cr.w * taper * (20 / Math.max(8, d));
          if (dAng < wAng) {
            const h2 = 1 - dAng / wAng;
            if (h2 > crackHit) crackHit = h2;
          }
        }
        if (crackHit > 0) {
          const ca = Math.min(1, crackHit * 2.2);
          if (a === 0) { r = 30; g = 26; b = 22; a = Math.round(210 * ca); }
          else {
            r = mix(r, 26, ca); g = mix(g, 24, ca); b = mix(b, 22, ca);
            a = Math.max(a, Math.round(210 * ca));
          }
        }
        if (a <= 0) { c[0] = 0; c[1] = 0; c[2] = 0; c[3] = 0; }
        else { c[0] = clamp255(r); c[1] = clamp255(g); c[2] = clamp255(b); c[3] = a; }
      });
    },

    smoke(ctx) {
      const f = field(8, 8, 3, 1481);
      px(ctx, (x, y, c) => {
        const dx = (x - SIZE / 2) / (SIZE / 2), dy = (y - SIZE / 2) / (SIZE / 2);
        const d = Math.sqrt(dx * dx + dy * dy);
        const n = f[y * SIZE + x];
        const ang = Math.atan2(dy, dx);
        const lobes = 0.5 + 0.5 * Math.sin(ang * 3 + n * 7.0 + d * 4.0);
        const shape = (1 - d) * (0.60 + n * 0.58 + lobes * 0.22);
        let a = smooth(0.10, 0.72, shape);
        a *= 1 - smooth(0.78, 1.0, d);
        const lum = 0.82 + n * 0.28 + (0.5 - d * 0.22);
        c[0] = clamp255(228 * lum); c[1] = clamp255(230 * lum); c[2] = clamp255(234 * lum);
        c[3] = Math.round(240 * Math.min(1, a * 1.15));
      });
    },

    blood(ctx) {
      const f = field(8, 8, 3, 1491);
      const rnd = RND.make(1493);
      const drops = [];
      for (let i = 0; i < 26; i++) {
        const ang = rnd() * TAU, dist = 26 + rnd() * 78;
        drops.push({
          x: SIZE / 2 + Math.cos(ang) * dist,
          y: SIZE / 2 + Math.sin(ang) * dist,
          r: 1.4 + rnd() * rnd() * 7.0
        });
      }
      px(ctx, (x, y, c) => {
        const dx = x - SIZE / 2, dy = y - SIZE / 2;
        const d = Math.sqrt(dx * dx + dy * dy);
        const n = f[y * SIZE + x];
        const ang = Math.atan2(dy, dx);
        const mainR = 44 + (n - 0.5) * 34 + Math.sin(ang * 5 + n * 4.0) * 8 + Math.sin(ang * 9 + 1.3) * 4;
        let ad = 0;
        if (d < mainR) ad = Math.min(1, (mainR - d) / 5.5);
        for (let i = 0; i < drops.length; i++) {
          const dr = drops[i];
          const ddx = x - dr.x, ddy = y - dr.y;
          const dd = Math.sqrt(ddx * ddx + ddy * ddy);
          if (dd < dr.r + 1.2) {
            const q = Math.min(1, (dr.r + 1.2 - dd) / 1.8);
            if (q > ad) ad = q;
          }
        }
        const h = hash2(x, y, 1495);
        if (d > 30 && d < 118) {
          const fine = smooth(0.972, 0.99, h) * (1 - smooth(80, 125, d));
          if (fine > ad) ad = Math.min(1, fine);
        }
        if (ad <= 0.01) { c[0] = 0; c[1] = 0; c[2] = 0; c[3] = 0; return; }
        const shade = 0.78 + n * 0.34 + (1 - Math.min(1, d / 70)) * 0.10;
        c[0] = clamp255(126 * shade + 14); c[1] = clamp255(14 * shade + 4); c[2] = clamp255(12 * shade + 3);
        c[3] = Math.round(238 * ad);
      });
    },

    glow(ctx) {
      px(ctx, (x, y, c) => {
        const dx = (x - SIZE / 2) / (SIZE / 2), dy = (y - SIZE / 2) / (SIZE / 2);
        const d = Math.sqrt(dx * dx + dy * dy);
        const v = Math.max(0, 1 - d);
        const a = Math.pow(v, 1.7);
        c[0] = 255; c[1] = 255; c[2] = 255;
        c[3] = Math.round(255 * Math.min(1, a * 1.25));
      });
    }
  };

  TEX.SIZE = SIZE;
  TEX.layerNames = Object.keys(GENERATORS);
  TEX.layerIndex = {};
  TEX.layerNames.forEach((n, i) => { TEX.layerIndex[n] = i; });

  /**
   * 构建纹理数组（WebGL2）
   * @returns {{tex: WebGLTexture, layers: number, names: string[]}}
   */
  TEX.build = function (gl) {
    const names = TEX.layerNames;
    const layers = names.length;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 5, gl.RGBA8, SIZE, SIZE, layers);

    const cnv = document.createElement('canvas');
    cnv.width = cnv.height = SIZE;
    const ctx = cnv.getContext('2d', { willReadFrequently: true });

    names.forEach((name, idx) => {
      ctx.clearRect(0, 0, SIZE, SIZE);
      GENERATORS[name](ctx);
      const data = ctx.getImageData(0, 0, SIZE, SIZE);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, idx, SIZE, SIZE, 1,
        gl.RGBA, gl.UNSIGNED_BYTE, data.data);
    });

    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    return { tex, layers, names };
  };

  /**
   * 构建 8 列图集（WebGL1 回退用，sampler2D）。
   * 层 i 位于 col=i%8, row=floor(i/8)；画布行 0 在上，与 TEX.build 的无 flipY
   * 约定一致（纹理 v=0 对应画布顶部）。没有 canvas / 2D context 时返回 null。
   * @returns {{tex: WebGLTexture, cols: number, rows: number, layers: number, names: string[], size: number}|null}
   */
  TEX.buildAtlas = function (gl) {
    try {
      if (typeof document === 'undefined' || !document.createElement) return null;
      const names = TEX.layerNames;
      const layers = names.length;
      const cols = 8;
      const rows = Math.ceil(layers / cols);
      const cnv = document.createElement('canvas');
      cnv.width = cols * SIZE;
      cnv.height = rows * SIZE;
      const ctx = cnv.getContext && cnv.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      const tmp = document.createElement('canvas');
      tmp.width = tmp.height = SIZE;
      const tctx = tmp.getContext && tmp.getContext('2d', { willReadFrequently: true });
      if (!tctx) return null;

      for (let i = 0; i < layers; i++) {
        tctx.clearRect(0, 0, SIZE, SIZE);
        GENERATORS[names[i]](tctx);
        const data = tctx.getImageData(0, 0, SIZE, SIZE);
        ctx.putImageData(data, (i % cols) * SIZE, Math.floor(i / cols) * SIZE);
      }

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      // 与 TEX.build 相同：不做 flipY（画布顶行 → v=0）
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cnv);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return { tex, cols, rows, layers, names, size: SIZE };
    } catch (e) {
      return null;
    }
  };

  global.TEX = TEX;
})(window);
