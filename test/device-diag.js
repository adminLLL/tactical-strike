#!/usr/bin/env node
/**
 * device-diag.js — 输入设备判定体检
 *
 * 背景：曾经在电脑上打开游戏，却进了「手机操作模式」（一屏虚拟摇杆）。
 * 根因是判定写成 `hasTouch && (coarse || small)`：
 *   - 桌面浏览器窗口高度 < 900px 是常态（笔记本 1366×768、1080p 开窗都 < 900）
 *   - Windows 触摸本很常见（maxTouchPoints > 0），部分桌面浏览器 ontouchstart 甚至恒为 true
 * 两个条件一叠加，电脑就被判成手机。
 *
 * 这里穷举各种设备组合，并把「旧逻辑」的结论一起打出来做对照。
 *
 * 用法: node test/device-diag.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadDevice() {
  const w = { navigator: { userAgent: '' }, innerWidth: 0, innerHeight: 0 };
  w.window = w;
  const ctx = vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/util/device.js'), 'utf8'), ctx, { filename: 'device.js' });
  return w.Device;
}

const Device = loadDevice();

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail !== undefined ? '  [' + detail + ']' : '')); }
}
function line(t) { console.log('\n' + '─'.repeat(72) + '\n' + t); }

/* 常见 UA */
const UA = {
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
};

/** 旧逻辑（复现 bug 用） */
function oldLogic(env) {
  const hasTouch = (env.maxTouchPoints || 0) > 0;
  const small = Math.min(env.width || 9999, env.height || 9999) <= 900;
  return !!(hasTouch && (env.coarse || small));
}

/* ==================== 1. 桌面场景（不该进触屏模式） ==================== */
line('【1】桌面 / 笔记本 —— 必须走键鼠');
{
  const cases = [
    {
      name: 'Windows 台式 Chrome（无触摸，1920×969）',
      env: { userAgent: UA.winChrome, maxTouchPoints: 0, coarse: false, noHover: false, anyFine: true, width: 1920, height: 969 }
    },
    {
      name: 'Windows 触摸笔记本（maxTouchPoints=10，1366×657）← 用户遇到的场景',
      env: { userAgent: UA.winEdge, maxTouchPoints: 10, coarse: false, noHover: false, anyFine: true, width: 1366, height: 657 }
    },
    {
      name: 'Windows 触摸笔记本 + 浏览器报 coarse（但能悬停）',
      env: { userAgent: UA.winEdge, maxTouchPoints: 10, coarse: true, noHover: false, anyFine: true, width: 1280, height: 700 }
    },
    {
      name: '★ 触摸本把主指针识别成手指（coarse+noHover），但有触控板',
      env: { userAgent: UA.winEdge, maxTouchPoints: 10, coarse: true, noHover: true, anyFine: true, width: 1366, height: 657 }
    },
    {
      name: 'Mac Safari（无触摸）',
      env: { userAgent: UA.macSafari, maxTouchPoints: 0, coarse: false, noHover: false, anyFine: true, width: 1440, height: 860 }
    },
    {
      name: '桌面极小窗口（600×400，无触摸）',
      env: { userAgent: UA.winChrome, maxTouchPoints: 0, coarse: false, noHover: false, anyFine: true, width: 600, height: 400 }
    },
    {
      name: '桌面 + 触摸屏 + 极小窗口（双重误判条件）',
      env: { userAgent: UA.winChrome, maxTouchPoints: 10, coarse: false, noHover: false, anyFine: true, width: 620, height: 380 }
    }
  ];
  for (const c of cases) {
    const got = Device.isTouch(c.env);
    const old = oldLogic(c.env);
    check(c.name, got === false,
      '判定=' + got + '（旧逻辑会判成 ' + old + '）');
  }
}

/* ==================== 2. 手机 / 平板场景（应该进触屏模式） ==================== */
line('【2】手机 / 平板 —— 必须走虚拟按键');
{
  const cases = [
    {
      name: 'iPhone Safari',
      env: { userAgent: UA.iphone, maxTouchPoints: 5, coarse: true, noHover: true, anyFine: false, width: 390, height: 664 }
    },
    {
      name: 'Android Chrome',
      env: { userAgent: UA.android, maxTouchPoints: 5, coarse: true, noHover: true, anyFine: false, width: 412, height: 780 }
    },
    {
      name: 'iPad 桌面模式（UA 伪装成 Mac，但 coarse + noHover）',
      env: { userAgent: UA.ipadDesktop, maxTouchPoints: 5, coarse: true, noHover: true, anyFine: false, width: 1024, height: 1366 }
    },
    {
      name: '手机横屏（尺寸变大，仍靠 UA 判出来）',
      env: { userAgent: UA.android, maxTouchPoints: 5, coarse: true, noHover: true, anyFine: false, width: 892, height: 412 }
    },
    {
      name: 'Windows 平板模式（无鼠标，coarse + noHover）',
      env: { userAgent: UA.winEdge, maxTouchPoints: 10, coarse: true, noHover: true, anyFine: false, width: 1280, height: 800 }
    }
  ];
  for (const c of cases) {
    check(c.name, Device.isTouch(c.env) === true, '判定=' + Device.isTouch(c.env));
  }
  check('手机连蓝牙鼠标（any-pointer: fine 变 true）仍走触屏 —— UA 优先',
    Device.isTouch({
      userAgent: UA.android, maxTouchPoints: 5, coarse: true, noHover: true,
      anyFine: true, width: 892, height: 412
    }) === true);
}

/* ==================== 3. 边界 / 异常环境 ==================== */
line('【3】边界与异常环境');
{
  check('空环境 → 桌面（保守兜底，不给电脑塞摇杆）', Device.isTouch({}) === false);
  check('null → 桌面', Device.isTouch(null) === false);
  check('未知 UA + coarse + noHover → 触屏',
    Device.isTouch({ userAgent: 'Whatever/1.0', coarse: true, noHover: true }) === true);
  check('未知 UA + 仅 coarse（能悬停）→ 桌面',
    Device.isTouch({ userAgent: 'Whatever/1.0', coarse: true, noHover: false }) === false);
  check('有触摸点但没有 pointer 信息 → 桌面（不靠触摸点数判）',
    Device.isTouch({ userAgent: UA.winChrome, maxTouchPoints: 10 }) === false);
  check('屏幕极小但没有 pointer 信息 → 桌面（不靠尺寸判）',
    Device.isTouch({ userAgent: UA.winChrome, width: 320, height: 480 }) === false);
}

/* ==================== 4. detect() 从 window 采值 ==================== */
line('【4】detect(window) 的采值逻辑');
{
  const mk = (ua, touch, coarse, noHover, anyFine, w, h) => {
    const win = {
      navigator: { userAgent: ua, maxTouchPoints: touch },
      innerWidth: w, innerHeight: h,
      matchMedia: (q) => ({
        matches: q.indexOf('any-pointer: fine') >= 0 ? anyFine
          : q.indexOf('pointer: fine') >= 0 ? !coarse
            : q.indexOf('pointer: coarse') >= 0 ? coarse
              : q.indexOf('hover: none') >= 0 ? noHover
                : false
      })
    };
    win.window = win;
    return Device.detect(win);
  };
  check('桌面触摸本（1366×657）→ 键鼠', mk(UA.winEdge, 10, false, false, true, 1366, 657) === false);
  check('触摸本主指针被识别成手指但有触控板 → 键鼠',
    mk(UA.winEdge, 10, true, true, true, 1366, 657) === false);
  check('iPhone → 触屏', mk(UA.iphone, 5, true, true, false, 390, 664) === true);
  check('没有 matchMedia 时按桌面兜底', (() => {
    const win = { navigator: { userAgent: UA.winChrome, maxTouchPoints: 10 }, innerWidth: 800, innerHeight: 600 };
    win.window = win;
    return Device.detect(win) === false;
  })());
  check('没有 navigator 也不崩', (() => {
    try {
      const win = { window: null, matchMedia: null };
      win.window = win;
      return Device.detect(win) === false;
    } catch (e) { return false; }
  })());
}

/* ==================== 5. 回归断言：旧逻辑确实会误判 ==================== */
line('【5】回归对照：旧逻辑在桌面触摸本上误判（证明修复有效）');
{
  const env = { userAgent: UA.winEdge, maxTouchPoints: 10, coarse: false, noHover: false, width: 1366, height: 657 };
  check('旧逻辑会把「触摸本 + 小窗口」判成手机', oldLogic(env) === true, 'old=' + oldLogic(env));
  check('新逻辑判成桌面', Device.isTouch(env) === false, 'new=' + Device.isTouch(env));
}

line('汇总');
console.log('  通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
