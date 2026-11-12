/* 采样 PNG 指定像素（零依赖，仅用于验证截图颜色） */
'use strict';
const fs = require('fs'), zlib = require('zlib');

function decode(file) {
  const buf = fs.readFileSync(file);
  let p = 8, w = 0, h = 0, bd = 0, ct = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.slice(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bd = data[8]; ct = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 0 ? 1 : 0;
  const bpp = ch * (bd / 8), stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  let ri = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[ri++]; const line = raw.slice(ri, ri + stride); ri += stride;
    const o = y * stride, po = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0, b = y > 0 ? out[po + x] : 0, c = (x >= bpp && y > 0) ? out[po + x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      out[o + x] = v & 255;
    }
  }
  return {
    w, h, bpp, stride, out,
    px(x, y) { return [out[y * stride + x * bpp], out[y * stride + x * bpp + 1], out[y * stride + x * bpp + 2]]; }
  };
}

module.exports = { decode };

if (require.main === module) {
  const file = process.argv[2];
  const img = decode(file);
  console.log(file + '  ' + img.w + 'x' + img.h);
  const pts = process.argv.slice(3);
  if (!pts.length) {
    // 默认网格采样
    for (let y = Math.floor(img.h * 0.35); y < img.h; y += Math.floor(img.h * 0.12)) {
      const row = [];
      for (let x = 0; x < img.w; x += Math.floor(img.w * 0.12)) row.push(img.px(x, y).join('/'));
      console.log('y=' + y + '  ' + row.join('  '));
    }
  } else {
    for (const s of pts) {
      const [x, y] = s.split(',').map(Number);
      console.log('  (' + x + ',' + y + ') = ' + img.px(x, y).join(','));
    }
  }
}
