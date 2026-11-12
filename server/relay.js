#!/usr/bin/env node
/* ============================================================
   relay.js — 零依赖局域网中继服务器
   ------------------------------------------------------------
   功能：
     1) 静态文件服务：把游戏目录通过 http 提供出去，方便局域网内其它设备访问
     2) WebSocket 中继：按房间号转发消息（房名 -> 客户端集合）
   用法：
     node server/relay.js            # 默认 0.0.0.0:8787
     node server/relay.js 9000       # 指定端口
   启动后，局域网内访问 http://<本机IP>:8787/ 即可打开游戏。
   ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const PORT = parseInt(process.argv[2] || process.env.PORT || '8787', 10);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8'
};

/* ---------------- 房间表 ---------------- */
const rooms = new Map();   // code -> Set<client>
function getRoom(code) {
  let r = rooms.get(code);
  if (!r) { r = new Set(); rooms.set(code, r); }
  return r;
}

/* ---------------- HTTP ---------------- */
const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/api/rooms') {
    const list = [];
    for (const [code, set] of rooms) list.push({ code, clients: set.size });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: list, uptime: process.uptime() }));
    return;
  }
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^([/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
});

/* ---------------- WebSocket（最小实现，RFC6455） ---------------- */
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);

  const client = { socket, room: null, alive: true, id: 'c' + crypto.randomBytes(4).toString('hex') };
  let buf = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      const frame = parseFrame(buf);
      if (!frame) break;
      buf = buf.slice(frame.total);
      handleFrame(client, frame);
    }
  });

  socket.on('close', () => leave(client));
  socket.on('error', () => leave(client));
});

function parseFrame(buf) {
  if (buf.length < 2) return null;
  const b0 = buf[0], b1 = buf[1];
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) === 0x80;
  let len = b1 & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < offset + 2) return null;
    len = buf.readUInt16BE(offset); offset += 2;
  } else if (len === 127) {
    if (buf.length < offset + 8) return null;
    len = Number(buf.readBigUInt64BE(offset)); offset += 8;
  }
  let mask = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    mask = buf.slice(offset, offset + 4); offset += 4;
  }
  if (buf.length < offset + len) return null;
  const payload = Buffer.from(buf.slice(offset, offset + len));
  if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
  return { opcode, payload, total: offset + len };
}

function handleFrame(client, frame) {
  if (frame.opcode === 0x8) { client.socket.end(); return; }        // close
  if (frame.opcode === 0x9) { sendFrame(client.socket, 0xA, frame.payload); return; }  // ping
  if (frame.opcode === 0xA) return;                                   // pong
  if (frame.opcode !== 0x1 && frame.opcode !== 0x2) return;            // text/binary
  let msg;
  try { msg = JSON.parse(frame.payload.toString('utf8')); } catch (e) { return; }
  if (!msg || !msg.t) return;

  switch (msg.t) {
    case 'hello': {
      const code = (msg.room || 'LOBBY').toUpperCase();
      removeFromRoom(client);
      client.room = code;
      getRoom(code).add(client);
      log(`+ ${code} 房间现有 ${rooms.get(code).size} 人`);
      send(client, { t: 'welcome', id: client.id, room: code });
      broadcast(code, { t: 'peerJoin', name: msg.name, id: client.id }, client);
      break;
    }
    case 'ping':
      send(client, { t: 'pong', ts: msg.ts });
      break;
    default:
      if (client.room) broadcast(client.room, msg, client);
  }
}

function removeFromRoom(client) {
  if (client.room && rooms.has(client.room)) {
    const set = rooms.get(client.room);
    set.delete(client);
    if (set.size === 0) rooms.delete(client.room);
    else broadcast(client.room, { t: 'peerLeave', id: client.id });
    log(`- ${client.room} 剩余 ${set.size} 人`);
  }
  client.room = null;
}

function leave(client) {
  removeFromRoom(client);
  try { client.socket.destroy(); } catch (e) { /* ignore */ }
}

function send(client, obj) {
  sendFrame(client.socket, 0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
}

function broadcast(code, obj, except) {
  const set = rooms.get(code);
  if (!set) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  for (const c of set) {
    if (c === except) continue;
    sendFrame(c.socket, 0x1, payload);
  }
}

function sendFrame(socket, opcode, payload) {
  if (!socket || socket.destroyed) return;
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | opcode;
  try { socket.write(Buffer.concat([header, payload])); } catch (e) { /* ignore */ }
}

function log(msg) {
  const t = new Date().toTimeString().slice(0, 8);
  console.log('[' + t + '] ' + msg);
}

function lanIPs() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name in ifs) {
    for (const it of ifs[name]) {
      if (it.family === 'IPv4' && !it.internal) out.push(it.address);
    }
  }
  return out;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  TACTICAL STRIKE 局域网中继已启动');
  console.log('  ------------------------------------------');
  console.log('  本机:   http://localhost:' + PORT + '/');
  for (const ip of lanIPs()) console.log('  局域网: http://' + ip + ':' + PORT + '/');
  console.log('  中继:   ws://<地址>:' + PORT + '/ws');
  console.log('  ------------------------------------------');
  console.log('  局域网内的玩家打开上面的地址 → 加入房间 → 填主机地址即可联机');
  console.log('');
});

process.on('SIGINT', () => { console.log('\n已停止中继服务器'); process.exit(0); });
