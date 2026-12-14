/* ============================================================
   device.js — 输入设备判定 + 平台检测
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

   v2.0 新增平台检测（银河麒麟 / 统信 UOS / Deepin 等国产 Linux 桌面）：
     Device.platform 是**惰性 getter**：每次读取时才从 navigator.userAgent
     取 UA 做判定，模块加载时不碰 document/window（vm 无头测试环境没有
     这些对象也能安全加载）。既有 isTouch/detect/MOBILE_UA 行为不变。
     Device.detectPlatform(ua) 是纯函数，可直接喂任意 UA 测试。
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

  /* ===================== 平台检测（v2.0） ===================== */

  // 国产 Linux 桌面标识：Kylin / 银河麒麟 / 中标麒麟 / openKylin / UOS / Deepin / UKUI
  const KYLIN_UA = /kylin|银河麒麟|中标麒麟|openkylin|uos|deepin|ukui/i;
  const LINUX_UA = /\blinux\b|x11|gnu/i;

  /**
   * 由 UA 判定平台（纯函数，不访问任何全局对象）
   * @param {string} ua navigator.userAgent
   * @returns {{os:string,isKylin:boolean,isLinux:boolean,isMobile:boolean,browser:string}}
   *   os: 'kylin' | 'windows' | 'linux' | 'mac' | 'android' | 'ios' | 'other'
   *   browser: 'edge' | 'chrome' | 'firefox' | 'safari' | 'opera' | 'other'
   */
  function detectPlatform(ua) {
    ua = String(ua || '');
    const isAndroid = /android/i.test(ua);
    const isIOS = /iphone|ipad|ipod/i.test(ua) ||
      (/macintosh/i.test(ua) && /mobile/i.test(ua) && !/windows/i.test(ua));
    const isKylin = KYLIN_UA.test(ua);
    const isWindows = /windows/i.test(ua);
    const isMac = /macintosh|mac os x/i.test(ua);
    let os = 'other';
    if (isAndroid) os = 'android';
    else if (isIOS) os = 'ios';
    else if (isWindows) os = 'windows';
    else if (isKylin) os = 'kylin';
    else if (isMac) os = 'mac';
    else if (LINUX_UA.test(ua) || /linux/i.test(ua)) os = 'linux';

    // 注意：Android 的 UA 里也带 Linux；isLinux 只指桌面 Linux（含国产桌面）
    const isLinux = isKylin || os === 'linux';
    const isMobile = MOBILE_UA.test(ua) || os === 'android' || os === 'ios';

    let browser = 'other';
    if (/edg\//i.test(ua)) browser = 'edge';
    else if (/opr\/|opera/i.test(ua)) browser = 'opera';
    else if (/firefox\/|fxios/i.test(ua)) browser = 'firefox';
    else if (/chrome\/|crios/i.test(ua)) browser = 'chrome';
    else if (/safari\//i.test(ua) && /version\//i.test(ua)) browser = 'safari';

    return { os: os, isKylin: isKylin, isLinux: isLinux, isMobile: isMobile, browser: browser };
  }

  /** 惰性取当前 UA：模块加载时不访问 navigator/window，读 platform 时才取 */
  function currentUA() {
    let win = null;
    if (typeof window !== 'undefined' && window) win = window;
    else if (typeof globalThis !== 'undefined' && globalThis) win = globalThis;
    try {
      return (win && win.navigator && win.navigator.userAgent) ? String(win.navigator.userAgent) : '';
    } catch (e) {
      return '';
    }
  }

  const Device = {
    isTouch: isTouch,
    detect: detect,
    MOBILE_UA: MOBILE_UA,
    detectPlatform: detectPlatform
  };

  // Device.platform：惰性 getter，每次读取按当前 UA 现算
  try {
    Object.defineProperty(Device, 'platform', {
      enumerable: true,
      configurable: true,
      get: function () { return detectPlatform(currentUA()); }
    });
  } catch (e) {
    Device.platform = detectPlatform(currentUA());
  }

  global.Device = Device;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
