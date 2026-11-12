// 语法检查：对 js/ server/ test/ tools/ 下所有 .js 执行 node --check
// 用法: node tools/syntax-check.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['js', 'server', 'test', 'tools'];

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = [];
for (const d of DIRS) walk(path.join(ROOT, d), files);

let fail = 0;
for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    console.log('  ✓ ' + rel);
  } catch (e) {
    fail++;
    console.log('  ✗ ' + rel);
    console.log('    ' + String(e.stderr || e.message).split('\n').slice(0, 4).join('\n    '));
  }
}
console.log('\n共 ' + files.length + ' 个文件，' + (fail ? fail + ' 个失败' : '全部通过 ✅'));
process.exit(fail ? 1 : 0);
