/* ============================================================
   device.js — 输入设备判定：桌面键鼠 vs 手机触屏
   全局命名空间: Device
   ------------------------------------------------------------
   为什么单独抽出来：
     这段判定决定整个界面走哪套布局（虚拟摇杆 vs 键鼠 HUD），
     判错的代价很大 —— 在电脑上给你一套虚拟摇杆，几乎没法玩。
     抽成纯函数才能用各种环境组合做单元测试。

   ⚠️ 判定原则：**只认「触摸是不是主输入方式」，不认屏幕大小。**
      桌面浏览器窗口高度 < 900px 是常态（1080p 屏开窗就 900 出头、
      笔记本 1366×768 更小），如果把「屏幕小」当判据，
      再叠加「设备有触摸屏」（Windows 触摸本很常见，
      部分桌面浏览器的 ontouchstart 甚至恒为 true），
      就会把电脑误判成手机。
   ============================================================ */
(function (global) {
  'use strict';

  // UA 里明确表示手机/平板的标识
  const MOBILE_UA = /Android|iPhone|iPad|iPod|Windows Phone|IEMobile|Opera Mini|Mobile/i;

  /**
   * 判断该不该用触屏模式（纯函数）
   * @param {object} env
   *   userAgent        字符串
   *   coarse           主指针是手指（pointer: coarse）
   *   fine             主指针是鼠标（pointer: fine）
   *   noHover          不能悬停（hover: none）
   *   anyFine          设备上**存在**精确指针（any-pointer: fine）→ 有鼠标/触控板/笔
   *   width / height   视口尺寸（**只用于诊断，不参与判定**）
   *   maxTouchPoints   触摸点数量（同样不单独作判据）
   * @returns {boolean}
   */
  function isTouch(env) {
    env = env || {};
    const ua = String(env.userAgent || '');

    // ① UA 明确是手机/平板 → 触屏。屏幕小、手指是主操作方式，优先。
    //    （iPadOS 13+ 默认请求桌面站点，UA 会伪装成 Macintosh，由 ③ 兜住）
    if (MOBILE_UA.test(ua)) return true;

    // ② 设备上**存在**精确指针（any-pointer: fine）→ 这是一台能正常用鼠标的机器，
    //    给键鼠操作。专门解决「Windows 触摸本把主指针识别成手指」的情况：
    //    哪怕 pointer: coarse 为 true，只要接了鼠标/有触控板，
    //    any-pointer: fine 就是 true，就不该给玩家塞一套虚拟摇杆。
    if (env.anyFine) return false;

    // ③ 主指针是手指，且设备不能悬停 → 手机 / 平板 / Windows 平板模式（无鼠标）
    if (env.coarse && env.noHover) return true;

    // ④ 其余一律按桌面键鼠处理。
    //    「有触摸点」「窗口小」都不足以说明玩家想用虚拟摇杆 ——
    //    这是之前把电脑误判成手机的直接原因。
    return false;
  }

  /** 从真实 window 采环境再判定 */
  function detect(win) {
    win = win || global;
    const nav = win.navigator || {};
    const mm = typeof win.matchMedia === 'function' ? win.matchMedia.bind(win) : null;
    const q = function (s) { return !!(mm && mm(s).matches); };
    return isTouch({
      userAgent: nav.userAgent || '',
      maxTouchPoints: nav.maxTouchPoints || 0,
      coarse: q('(pointer: coarse)'),
      fine: q('(pointer: fine)'),
      noHover: q('(hover: none)'),
      anyFine: q('(any-pointer: fine)'),
      width: win.innerWidth || 0,
      height: win.innerHeight || 0
    });
  }

  global.Device = {
    isTouch: isTouch,
    detect: detect,
    MOBILE_UA: MOBILE_UA
  };
})(window);
