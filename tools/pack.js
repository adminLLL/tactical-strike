/* ============================================================
   pack.js — 零依赖打包工具

   ⚠️ 用户约定：**默认生成一个独立文件夹，不要压缩包**。
   用法:
     node tools/pack.js                    # 默认：../dist/tactical-strike-YYYY-MM-DD/
     node tools/pack.js --dir <路径>       # 指定输出文件夹
     node tools/pack.js --code             # 只打代码，不含 docs/ 截图
     node tools/pack.js --out x.zip        # 兼容旧用法：生成单个 zip（可选）
     node tools/pack.js --tgz              # 额外生成 tar.gz
   说明:
     - 文件夹模式直接复制文件，双击 index.html 即可玩，无需解压
     - zip 采用正斜杠路径分隔符（系统自带压缩工具会写反斜杠，
       在 macOS / Linux 上解压会散架，故自己实现）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(ROOT, '..', 'dist');
const CODE_ONLY = process.argv.includes('--code');
const WANT_TGZ = process.argv.includes('--tgz');
const OUT_ARG = (() => {
  const i = process.argv.indexOf('--out');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();
const DIR_ARG = (() => {
  const i = process.argv.indexOf('--dir');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

// 需要打包的顶层内容
const ENTRIES = [
  'index.html', 'styles.css', 'package.json', 'README.md', 'HANDOVER.md',
  'js', 'server', 'test', 'tools', 'docs', '.gitignore', '.gitattributes'
];
const EXCLUDE_DIRS = new Set(['dist', 'node_modules', '.git', '.cache']);
const EXCLUDE_EXT = new Set(['.zip', '.tgz', '.tar.gz']);

const PREFIX = 'tactical-strike';

// 附带的独立 HTML 交付物（单文件、双击可开），单独放到 docs/deliverables/
// —— 这些是给人看的说明页，不属于游戏运行所需文件
const DELIVERABLES = [
  { from: 'dist/arsenal-demo.html', to: 'docs/deliverables/arsenal-demo.html' },
  { from: 'dist/cursor-fix-report.html', to: 'docs/deliverables/cursor-fix-report.html' },
  { from: 'dist/fixes-report.html', to: 'docs/deliverables/fixes-report.html' },
  { from: 'dist/feedback-report.html', to: 'docs/deliverables/feedback-report.html' },
  { from: 'dist/econ-report.html', to: 'docs/deliverables/econ-report.html' },
  { from: 'dist/tune-report.html', to: 'docs/deliverables/tune-report.html' },
  { from: 'dist/ux-report.html', to: 'docs/deliverables/ux-report.html' }
];

/* =============== 文件收集 =============== */
function collect(target, base, out) {
  const st = fs.statSync(target);
  if (st.isDirectory()) {
    if (EXCLUDE_DIRS.has(path.basename(target))) return;
    for (const name of fs.readdirSync(target).sort()) {
      collect(path.join(target, name), base, out);
    }
  } else {
    const ext = path.extname(target.toLowerCase());
    if (EXCLUDE_EXT.has(ext)) return;
    const rel = path.relative(base, target).replace(/\\/g, '/');
    out.push({ abs: target, rel: rel, size: st.size, mtime: st.mtimeMs });
  }
}

const files = [];
for (const e of ENTRIES) {
  const p = path.join(ROOT, e);
  if (!fs.existsSync(p)) continue;
  if (e === 'docs' && CODE_ONLY) continue;
  collect(p, ROOT, files);
}

// 附加：独立 HTML 交付物（若存在）
const extra = [];
for (const d of DELIVERABLES) {
  const p = path.join(ROOT, d.from);
  if (!fs.existsSync(p)) continue;
  const st = fs.statSync(p);
  extra.push({ abs: p, rel: d.to, size: st.size, mtime: st.mtimeMs });
}
files.push(...extra);

/* =============== CRC32 =============== */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/* =============== ZIP 写入 =============== */
function dosDateTime(ms) {
  const d = new Date(ms);
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}

function writeZip(list) {
  const local = [];      // 各文件本地头 + 数据
  const central = [];    // 中央目录条目
  let offset = 0;

  for (const f of list) {
    const name = PREFIX + '/' + f.rel;           // 正斜杠
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = fs.readFileSync(f.abs);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    // 若压缩后反而更大，则用 store
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const { time, date } = dosDateTime(f.mtime);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);   // signature
    lh.writeUInt16LE(20, 4);           // version needed
    lh.writeUInt16LE(0x0800, 6);       // flags: UTF-8 名称
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);           // extra len
    local.push(lh, nameBuf, body);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);   // signature
    ch.writeUInt16LE(0x031E, 4);       // version made by (UNIX, 3.0)
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);           // extra
    ch.writeUInt16LE(0, 32);           // comment
    ch.writeUInt16LE(0, 34);           // disk start
    ch.writeUInt16LE(0, 36);           // internal attrs
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs (unix mode)
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + body.length;
  }

  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(list.length, 8);
  eocd.writeUInt16LE(list.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...local, cdBuf, eocd]);
}

/* =============== TAR 写入 =============== */
const BLOCK = 512;
function tarHeader(name, size, mtime, mode, type) {
  const buf = Buffer.alloc(BLOCK, 0);
  buf.write(name.slice(0, 100), 0, 'utf8');
  buf.write((mode || '0000644') + '\0', 100, 8);
  buf.write('0000000\0', 108, 8);
  buf.write('0000000\0', 116, 8);
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124, 12);
  buf.write(Math.floor(mtime / 1000).toString(8).padStart(11, '0') + '\0', 136, 12);
  buf.write('        ', 148, 8);
  buf.write(type || '0', 156, 1);
  buf.write('ustar\0', 257, 6);
  buf.write('00', 263, 2);
  buf.write('root', 265, 32);
  buf.write('root', 297, 32);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += buf[i];
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return buf;
}
function writeTarGz(list) {
  const chunks = [];
  for (const f of list) {
    chunks.push(tarHeader(PREFIX + '/' + f.rel, f.size, f.mtime, '0000644', '0'));
    const data = fs.readFileSync(f.abs);
    chunks.push(data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

/* =============== 主流程 =============== */
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const suffix = CODE_ONLY ? '-code' : '';

const totalRaw = files.reduce((a, f) => a + f.size, 0);
console.log('\n文件数: ' + files.length + '  |  原始 ' + (totalRaw / 1024).toFixed(1) + ' KB');

// 包内清单（按顶层分组），方便收到的人快速核对
const groups = {};
for (const f of files) {
  const parts = f.rel.split('/');
  const key = parts.length > 1 ? parts[0] + '/' : '(根目录)';
  groups[key] = (groups[key] || 0) + 1;
}
console.log('\n=== 交付清单 ===');
for (const k of Object.keys(groups).sort()) {
  console.log('  ' + k.padEnd(18) + groups[k] + ' 个文件');
}

/* ---------- 默认：输出独立文件夹（用户要求，不要压缩包） ---------- */
if (!OUT_ARG) {
  let dest = DIR_ARG ? path.resolve(DIR_ARG)
    : path.join(OUT_DIR, PREFIX + '-' + stamp + suffix);
  // 同名已存在时自动加 -r2/-r3，避免覆盖上一轮交付
  if (!DIR_ARG) {
    let n = 2;
    while (fs.existsSync(dest)) {
      const alt = path.join(OUT_DIR, PREFIX + '-' + stamp + '-r' + n + suffix);
      dest = alt; n++;
    }
  }
  for (const f of files) {
    const target = path.join(dest, f.rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(f.abs, target);
  }
  console.log('\n✅ 文件夹交付: ' + dest);
  console.log('   双击里面的 index.html 即可直接玩（无需解压）');
  if (WANT_TGZ) {
    const tgzOut = path.join(OUT_DIR, PREFIX + '-' + stamp + suffix + '.tar.gz');
    fs.writeFileSync(tgzOut, writeTarGz(files));
    console.log('   额外 TAR: ' + tgzOut);
  }
} else {
  /* ---------- 兼容旧用法：--out 指定单个 zip ---------- */
  const zipOut = path.resolve(OUT_ARG);
  fs.writeFileSync(zipOut, writeZip(files));
  console.log('\nZIP 输出: ' + zipOut + '  (' + (fs.statSync(zipOut).size / 1024).toFixed(1) + ' KB)');
  if (WANT_TGZ) {
    const tgzOut = zipOut.replace(/\.zip$/i, '.tar.gz');
    fs.writeFileSync(tgzOut, writeTarGz(files));
    console.log('TAR 输出: ' + tgzOut);
  }
}
console.log('运行: 双击 index.html 即可玩（file:// 已实测可玩），或 node server/relay.js 8787');
