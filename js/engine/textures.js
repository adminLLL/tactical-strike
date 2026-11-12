/* ============================================================
   textures.js — 程序化生成纹理数组（WebGL2 TEXTURE_2D_ARRAY）
   全部离线生成，零外部资源。
   全局命名空间: TEX
   ============================================================ */
(function (global) {
  'use strict';
  const TEX = {};
  const SIZE = 256;

  /* ---------- 可平铺噪声 ---------- */
  function wrapN(n, p) { return ((n % p) + p) % p; }
  function tnoise(x, y, period, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const x0 = wrapN(xi, period), x1 = wrapN(xi + 1, period);
    const y0 = wrapN(yi, period), y1 = wrapN(yi + 1, period);
    const a = RND.hash2(x0, y0, seed), b = RND.hash2(x1, y0, seed);
    const c = RND.hash2(x0, y1, seed), d = RND.hash2(x1, y1, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  function tfbm(x, y, period, oct, seed) {
    let amp = 1, f = 1, sum = 0, norm = 0, p = period;
    for (let i = 0; i < oct; i++) {
      sum += tnoise(x * f, y * f, p, seed + i * 37) * amp;
      norm += amp; amp *= 0.5; f *= 2; p *= 2;
    }
    return sum / norm;
  }

  /* ---------- 绘制工具 ---------- */
  const rgb = [0, 0, 0, 255];
  function px(ctx, fn) {
    const img = ctx.createImageData(SIZE, SIZE);
    const d = img.data;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        rgb[3] = 255;
        fn(x, y, rgb);
        const i = (y * SIZE + x) * 4;
        d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = rgb[3];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  function mix(a, b, t) { return a + (b - a) * t; }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  /** 基础颗粒面：底色 + 平铺噪声 */
  function grain(ctx, base, variance, scale, seed, oct = 3) {
    px(ctx, (x, y, c) => {
      const n = tfbm(x / scale, y / scale, Math.max(2, Math.round(SIZE / scale)), oct, seed);
      const n2 = tfbm(x / (scale * 0.25), y / (scale * 0.25), Math.max(2, Math.round(SIZE / (scale * 0.25))), 2, seed + 7);
      const t = (n - 0.5) * variance + (n2 - 0.5) * variance * 0.55;
      c[0] = clamp255(base[0] + t);
      c[1] = clamp255(base[1] + t);
      c[2] = clamp255(base[2] + t);
    });
  }

  /** 砖块图案（在已有底图上绘制接缝） */
  function bricks(ctx, seed, mortar, brickH = 32, brickW = 64, rowOff = 32) {
    const r = RND.make(seed);
    ctx.save();
    ctx.strokeStyle = mortar;
    ctx.lineWidth = 2;
    for (let row = 0; row < SIZE / brickH; row++) {
      const y = row * brickH;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SIZE, y); ctx.stroke();
      const off = (row % 2) * rowOff;
      for (let bx = off; bx < SIZE; bx += brickW) {
        ctx.beginPath(); ctx.moveTo(bx, y); ctx.lineTo(bx, y + brickH); ctx.stroke();
      }
      // 每行随机色差
      ctx.globalAlpha = 0.10 + r() * 0.12;
      ctx.fillStyle = r() < 0.5 ? '#000' : '#fff';
      ctx.fillRect(0, y + 1, SIZE, brickH - 2);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** 大块石材分缝 */
  function blocks(ctx, seed, mortar, bw = 128, bh = 64) {
    const r = RND.make(seed);
    ctx.save();
    ctx.strokeStyle = mortar; ctx.lineWidth = 3;
    for (let y = 0; y <= SIZE; y += bh) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SIZE, y); ctx.stroke();
      const off = ((y / bh) % 2) * (bw / 2);
      for (let x = off; x <= SIZE; x += bw) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + bh); ctx.stroke();
      }
      ctx.globalAlpha = 0.08 + r() * 0.10;
      ctx.fillStyle = r() < 0.5 ? '#000' : '#fff';
      ctx.fillRect(0, y + 2, SIZE, bh - 4);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /* ---------- 各类贴图 ---------- */
  const GENERATORS = {
    sand_wall(ctx) {
      grain(ctx, [201, 172, 122], 44, 18, 11);
      ctx.save(); ctx.globalAlpha = 0.20; ctx.strokeStyle = '#9b8459'; ctx.lineWidth = 2;
      for (let y = 24; y < SIZE; y += 52) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SIZE, y); ctx.stroke(); }
      ctx.restore();
    },
    sandstone(ctx) {
      grain(ctx, [196, 165, 116], 36, 22, 23);
      blocks(ctx, 23, 'rgba(120,100,64,0.55)', 128, 64);
    },
    sand_floor(ctx) {
      grain(ctx, [186, 158, 112], 40, 10, 31, 4);
      px(ctx, (x, y, c) => { // 细沙颗粒
        const s = RND.hash2(x, y, 77) * 30 - 15;
        c[0] = clamp255(c[0] + s); c[1] = clamp255(c[1] + s); c[2] = clamp255(c[2] + s);
      });
    },
    ceiling(ctx) { grain(ctx, [122, 118, 112], 26, 16, 41); },
    concrete(ctx) {
      grain(ctx, [140, 141, 143], 34, 26, 53);
      const r = RND.make(59); ctx.save(); ctx.strokeStyle = 'rgba(60,60,64,0.5)'; ctx.lineWidth = 1;
      for (let i = 0; i < 9; i++) {
        ctx.beginPath(); let x = r() * SIZE, y = r() * SIZE;
        ctx.moveTo(x, y);
        for (let k = 0; k < 5; k++) { x += (r() - 0.5) * 90; y += (r() - 0.5) * 90; ctx.lineTo(x, y); }
        ctx.stroke();
      }
      ctx.restore();
    },
    brick(ctx) {
      grain(ctx, [150, 92, 74], 26, 12, 67);
      bricks(ctx, 67, 'rgba(196,190,180,0.85)', 32, 64, 32);
    },
    crate(ctx) {
      grain(ctx, [146, 105, 58], 30, 14, 71);
      ctx.save();
      ctx.strokeStyle = 'rgba(70,46,22,0.75)'; ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, SIZE - 10, SIZE - 10);
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(10, 10); ctx.lineTo(SIZE - 10, SIZE - 10);
      ctx.moveTo(SIZE - 10, 10); ctx.lineTo(10, SIZE - 10); ctx.stroke();
      ctx.strokeStyle = 'rgba(60,58,54,0.55)'; ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, SIZE - 4, SIZE - 4);
      ctx.restore();
    },
    metal(ctx) {
      grain(ctx, [128, 132, 138], 22, 4, 83);
      ctx.save();
      ctx.strokeStyle = 'rgba(70,74,80,0.6)'; ctx.lineWidth = 3;
      ctx.strokeRect(6, 6, SIZE - 12, SIZE - 12);
      ctx.fillStyle = 'rgba(190,195,200,0.35)';
      [[20, 20], [SIZE - 20, 20], [20, SIZE - 20], [SIZE - 20, SIZE - 20]].forEach(p => {
        ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 7); ctx.fill();
      });
      ctx.restore();
    },
    dark_metal(ctx) {
      grain(ctx, [62, 64, 68], 18, 5, 89);
      ctx.save(); ctx.strokeStyle = 'rgba(20,20,22,0.7)'; ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, SIZE - 8, SIZE - 8); ctx.restore();
    },
    tile_floor(ctx) {
      grain(ctx, [172, 172, 168], 14, 10, 97);
      ctx.save(); ctx.strokeStyle = 'rgba(105,105,102,0.8)'; ctx.lineWidth = 3;
      for (let i = 0; i <= SIZE; i += 64) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, SIZE); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(SIZE, i); ctx.stroke();
      }
      ctx.restore();
    },
    gravel(ctx) {
      grain(ctx, [120, 116, 110], 52, 5, 103, 4);
      px(ctx, (x, y, c) => {
        const n = RND.hash2(x, y, 131);
        if (n > 0.86) { c[0] = clamp255(c[0] + 45); c[1] = clamp255(c[1] + 42); c[2] = clamp255(c[2] + 38); }
      });
    },
    plank(ctx) {
      grain(ctx, [122, 88, 52], 26, 8, 107);
      ctx.save(); ctx.strokeStyle = 'rgba(70,48,26,0.75)'; ctx.lineWidth = 3;
      for (let y = 0; y <= SIZE; y += 42) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SIZE, y); ctx.stroke(); }
      ctx.restore();
    },
    accent_t(ctx) {
      grain(ctx, [186, 132, 62], 24, 16, 113);
      ctx.save(); ctx.globalAlpha = .25; ctx.fillStyle = '#5a3c14';
      ctx.fillRect(0, SIZE * 0.42, SIZE, 14); ctx.restore();
    },
    accent_ct(ctx) {
      grain(ctx, [84, 126, 168], 22, 16, 127);
      ctx.save(); ctx.globalAlpha = .25; ctx.fillStyle = '#1d3550';
      ctx.fillRect(0, SIZE * 0.42, SIZE, 14); ctx.restore();
    },
    hazard(ctx) {
      grain(ctx, [176, 150, 60], 18, 12, 131);
      ctx.save(); ctx.strokeStyle = 'rgba(28,26,22,0.9)'; ctx.lineWidth = 22;
      for (let i = -SIZE; i < SIZE * 2; i += 62) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + SIZE, SIZE); ctx.stroke(); }
      ctx.restore();
    },
    glass(ctx) {
      ctx.fillStyle = '#7fa9c4'; ctx.fillRect(0, 0, SIZE, SIZE);
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE * 0.3, y - SIZE * 0.7);
        const v = 26 - d * 0.05 + RND.hash2(x, y, 137) * 14;
        c[0] = clamp255(v * 0.75); c[1] = clamp255(v * 0.95); c[2] = clamp255(v * 1.15);
      });
      ctx.save(); ctx.strokeStyle = '#3b3b3b'; ctx.lineWidth = 12; ctx.strokeRect(6, 6, SIZE - 12, SIZE - 12); ctx.restore();
    },
    skin(ctx) { grain(ctx, [201, 161, 128], 16, 8, 139); },
    shirt_t(ctx) { grain(ctx, [186, 122, 52], 18, 8, 149); },
    shirt_ct(ctx) { grain(ctx, [66, 96, 132], 18, 8, 151); },
    pants(ctx) { grain(ctx, [62, 64, 70], 16, 7, 157); },
    gun_metal(ctx) { grain(ctx, [58, 60, 64], 14, 3, 163); },
    steel(ctx) {
      grain(ctx, [186, 192, 200], 16, 3, 163);
      // 拉丝高光
      px(ctx, (x, y, c) => {
        const g = 1 + 0.18 * Math.sin(x * 0.9 + RND.noise2(x / 40, y / 40, 7) * 4);
        c[0] = clamp255(c[0] * g); c[1] = clamp255(c[1] * g); c[2] = clamp255(c[2] * g);
      });
    },
    gun_wood(ctx) { grain(ctx, [118, 74, 38], 20, 6, 167); },
    gun_polymer(ctx) { grain(ctx, [38, 39, 42], 12, 4, 173); },
    site_a(ctx) {
      grain(ctx, [178, 152, 108], 30, 12, 179);
      ctx.save(); ctx.globalAlpha = .78; ctx.fillStyle = '#d8492f';
      ctx.font = 'bold 190px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('A', SIZE / 2, SIZE / 2 + 6);
      ctx.restore();
    },
    site_b(ctx) {
      grain(ctx, [178, 152, 108], 30, 12, 181);
      ctx.save(); ctx.globalAlpha = .78; ctx.fillStyle = '#2f6fd8';
      ctx.font = 'bold 190px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('B', SIZE / 2, SIZE / 2 + 6);
      ctx.restore();
    },
    flash(ctx) {
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE / 2);
        const v = Math.max(0, 1 - d);
        const p = Math.pow(v, 2.2);
        c[0] = clamp255(255 * p); c[1] = clamp255(230 * p * p + 60 * p); c[2] = clamp255(90 * p * p);
        c[3] = Math.round(255 * Math.min(1, p * 1.6));
      });
    },
    hole(ctx) {
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE * 0.20);
        if (d < 1) {
          c[0] = 26; c[1] = 22; c[2] = 20;
          c[3] = Math.round(255 * Math.min(1, (1 - d) * 6));
        } else {
          c[3] = 0;
        }
      });
    },
    smoke(ctx) {
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE / 2);
        const n = tfbm(x / 30, y / 30, 9, 3, 193);
        const a = Math.max(0, 1 - d) * (0.55 + n * 0.6);
        c[0] = 226; c[1] = 228; c[2] = 232;
        c[3] = Math.round(235 * Math.min(1, a));
      });
    },
    blood(ctx) {
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE * 0.3);
        const n = tfbm(x / 7, y / 7, 36, 3, 197);
        const a = (1 - d) * (0.5 + n);
        if (a > 0.42) { c[0] = 128; c[1] = 16; c[2] = 14; c[3] = 230; }
        else { c[0] = 150; c[1] = 120; c[2] = 100; c[3] = 0; }
      });
    },
    glow(ctx) {
      px(ctx, (x, y, c) => {
        const d = Math.hypot(x - SIZE / 2, y - SIZE / 2) / (SIZE / 2);
        const v = Math.max(0, 1 - d);
        c[0] = 255; c[1] = clamp255(90 + 120 * v); c[2] = clamp255(30 * v);
        c[3] = Math.round(255 * Math.min(1, v * 1.4));
      });
    }
  };

  TEX.SIZE = SIZE;
  TEX.layerNames = Object.keys(GENERATORS);
  TEX.layerIndex = {};
  TEX.layerNames.forEach((n, i) => { TEX.layerIndex[n] = i; });

  /**
   * 构建纹理数组
   * @returns {tex, layers, names}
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

  global.TEX = TEX;
})(window);
