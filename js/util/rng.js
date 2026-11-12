/* ============================================================
   rng.js — 确定性随机与噪声（用于程序化贴图 / 地图细节）
   全局命名空间: RND
   ============================================================ */
(function (global) {
  'use strict';
  const RND = {};

  /** mulberry32：快速确定性 PRNG */
  RND.make = function (seed) {
    let a = (seed >>> 0) || 1;
    const f = function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    f.range = (lo, hi) => lo + f() * (hi - lo);
    f.int = (lo, hi) => Math.floor(lo + f() * (hi - lo + 1));
    f.pick = (arr) => arr[Math.floor(f() * arr.length) % arr.length];
    f.sign = () => (f() < 0.5 ? -1 : 1);
    f.chance = (p) => f() < p;
    return f;
  };

  /** 2D 整数哈希 → [0,1) */
  RND.hash2 = function (x, y, seed) {
    let h = (x * 374761393 + y * 668265263 + (seed | 0) * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  };

  /** 平滑值噪声 */
  RND.noise2 = function (x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = RND.hash2(xi, yi, seed), b = RND.hash2(xi + 1, yi, seed);
    const c = RND.hash2(xi, yi + 1, seed), d = RND.hash2(xi + 1, yi + 1, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };

  /** 分形噪声 */
  RND.fbm2 = function (x, y, seed, octaves = 4, lac = 2, gain = 0.5) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += RND.noise2(x * freq, y * freq, seed + i * 101) * amp;
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  };

  global.RND = RND;
})(window);
