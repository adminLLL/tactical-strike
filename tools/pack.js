/* ============================================================
   pack.js — 零依赖打包工具：把整个工程打成 .tar.gz
   用法:
     node tools/pack.js            # 输出到 ../dist/tactical-strike-<日期>.tar.gz
     node tools/pack.js --out x.tgz
   说明:
     - 不依赖任何三方库，只用 Node 内置 zlib + 手写 tar 格式
     - 自动排除 dist/ 、node_modules/ 、.git/ 、截图等大文件（用 --all 保留全部）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(ROOT, '..', 'dist');
const INCLUDE_ALL = process.argv.includes('--all');
const CODE_ONLY = process.argv.includes('--code');   // 只打包代码，不含 docs/ 截图

// 需要打包的顶层内容
const ENTRIES = [
  'index.html', 'styles.css', 'package.json', 'README.md', 'HANDOVER.md',
  'js', 'server', 'test', 'tools', 'docs', '.gitignore'
];
const EXCLUDE_DIRS = new Set(['dist', 'node_modules', '.git', '.cache']);
const EXCLUDE_EXT = new Set(['.zip', '.tgz', '.tar.gz']);

/* ---------------- tar 格式写入 ---------------- */
const BLOCK = 512;

function tarHeader(name, size, mtime, mode, type) {
  const buf = Buffer.alloc(BLOCK, 0);
  buf.write(name.slice(0, 100), 0, 'utf8');           // name
  buf.write((mode || '0000644') + '\0', 100, 8);        // mode
  buf.write('0000000\0', 108, 8);                      // uid
  buf.write('0000000\0', 116, 8);                      // gid
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124, 12); // size
  buf.write(Math.floor(mtime / 1000).toString(8).padStart(11, '0') + '\0', 136, 12); // mtime
  buf.write('        ', 148, 8);                       // checksum 占位
  buf.write(type || '0', 156, 1);                      // typeflag
  buf.write('ustar\0', 257, 6);                        // magic
  buf.write('00', 263, 2);                             // version
  buf.write('root', 265, 32);                          // uname
  buf.write('root', 297, 32);                          // gname
  // checksum = 所有头字节之和（校验字段本身当空格）
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += buf[i];
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return buf;
}

function collect(target, base, out) {
  const st = fs.statSync(target);
  if (st.isDirectory()) {
    if (EXCLUDE_DIRS.has(path.basename(target))) return;
    for (const name of fs.readdirSync(target).sort()) {
      collect(path.join(target, name), base, out);
    }
  } else {
    const lower = target.toLowerCase();
    if (EXCLUDE_EXT.has(path.extname(lower))) return;
    const rel = path.relative(base, target).replace(/\\/g, '/');
    out.push({ abs: target, rel: rel, size: st.size, mtime: st.mtimeMs });
  }
}

/* ---------------- 主流程 ---------------- */
const files = [];
for (const e of ENTRIES) {
  const p = path.join(ROOT, e);
  if (!fs.existsSync(p)) continue;
  if (e === 'docs' && CODE_ONLY) continue;   // --code 模式跳过截图目录
  collect(p, ROOT, files);
}

const PREFIX = 'tactical-strike';
const chunks = [];
for (const f of files) {
  chunks.push(tarHeader(PREFIX + '/' + f.rel, f.size, f.mtime, '0000644', '0'));
  const data = fs.readFileSync(f.abs);
  chunks.push(data);
  const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
  if (pad) chunks.push(Buffer.alloc(pad, 0));
}
// tar 结束标记：两段 512 字节 0
chunks.push(Buffer.alloc(BLOCK * 2, 0));

const tar = Buffer.concat(chunks);
const gz = zlib.gzipSync(tar, { level: 9 });

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const outArgIdx = process.argv.indexOf('--out');
const outPath = outArgIdx >= 0 && process.argv[outArgIdx + 1]
  ? path.resolve(process.argv[outArgIdx + 1])
  : path.join(OUT_DIR, PREFIX + '-' + stamp + (CODE_ONLY ? '-code' : '') + '.tar.gz');

fs.writeFileSync(outPath, gz);

const totalRaw = files.reduce((a, f) => a + f.size, 0);
console.log('打包完成');
console.log('  文件数: ' + files.length);
console.log('  原始大小: ' + (totalRaw / 1024).toFixed(1) + ' KB');
console.log('  压缩后:   ' + (gz.length / 1024).toFixed(1) + ' KB');
console.log('  输出:     ' + outPath);
console.log('\n解压: tar -xzf ' + path.basename(outPath) + '   (Windows 11 自带 tar，7-Zip 亦可)');
