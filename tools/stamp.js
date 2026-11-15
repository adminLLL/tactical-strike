/* ============================================================
   stamp.js — 给 index.html 里的 styles.css / js/*.js 打上版本号
   为什么需要：静态托管没有指纹文件名，浏览器会按 Last-Modified 缓存，
   玩家更新后仍可能跑旧 JS（典型症状：新加的功能"没反应"）。
   每次发布前跑一次，所有资源都变成 xxx?v=<时间戳>，强制重新下载。

   用法: node tools/stamp.js
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const file = path.join(ROOT, 'index.html');
const html = fs.readFileSync(file, 'utf8');

// 时间戳取本地时间的 YYYYMMDDHHmm
const d = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const tag = '' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + p2(d.getHours()) + p2(d.getMinutes());

let count = 0;
// styles.css 与 js/**.js 都打（js/ 里可能有多级目录）
const out = html
  .replace(/(href=")(styles\.css)(\?v=[^"]*)?(")/g, (m, a, b, _v, c) => { count++; return a + b + '?v=' + tag + c; })
  .replace(/(src=")(js\/[^"?]+\.js)(\?v=[^"]*)?(")/g, (m, a, b, _v, c) => { count++; return a + b + '?v=' + tag + c; });

fs.writeFileSync(file, out);
console.log('已打版本号 ' + tag + '，共 ' + count + ' 个资源');
