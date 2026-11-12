/* WebSocket 中继测试（零依赖客户端） */
'use strict';
const http = require('http'), crypto = require('crypto');
const PORT = parseInt(process.argv[2] || '8899', 10);
function mk(room, onMsg, onReady) {
  const key = crypto.randomBytes(16).toString('base64');
  const req = http.request({
    port: PORT, host: '127.0.0.1', path: '/ws', headers: {
      'Connection': 'Upgrade', 'Upgrade': 'websocket',
      'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13'
    }
  });
  req.on('upgrade', (res, socket) => {
    const enc = crypto.randomBytes(4);
    socket.send = function (str) {
      const p = Buffer.from(str, 'utf8'); let h;
      if (p.length < 126) { h = Buffer.alloc(2); h[1] = 0x80 | p.length; }
      else { h = Buffer.alloc(4); h[1] = 0x80 | 126; h.writeUInt16BE(p.length, 2); }
      h[0] = 0x81; const m = Buffer.from(p);
      for (let i = 0; i < m.length; i++) m[i] ^= enc[i & 3];
      socket.write(Buffer.concat([h, enc, m]));
    };
    let buf = Buffer.alloc(0);
    socket.on('data', c => {
      buf = Buffer.concat([buf, c]);
      while (buf.length >= 2) {
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) break;
        const pl = buf.slice(off, off + len).toString('utf8'); buf = buf.slice(off + len);
        try { onMsg(JSON.parse(pl)); } catch (e) { }
      }
    });
    onReady(null, { socket });
  });
  req.on('error', e => onReady(e)); req.end();
}
let fail = 0;
const gotA = [], gotB = [];
const check = (n, c, x) => { console.log((c ? '  ✓ ' : '  ✗ ') + n + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); if (!c) fail++; };
mk('TEST01', (m) => gotA.push(m), (err, a) => {
  if (err) { console.error('连接失败', err); process.exit(1); }
  a.socket.send(JSON.stringify({ t: 'hello', name: '主机', room: 'TEST01' }));
  setTimeout(() => {
    mk('TEST01', (m) => gotB.push(m), (err2, b) => {
      if (err2) { console.error('连接失败', err2); process.exit(1); }
      b.socket.send(JSON.stringify({ t: 'hello', name: '客机', room: 'TEST01' }));
      setTimeout(() => {
        b.socket.send(JSON.stringify({ t: 'chat', text: '来自客机的消息' }));
        setTimeout(() => {
          console.log('\n=== WebSocket 中继测试 ===');
          check('主机收到 welcome', gotA.some(m => m.t === 'welcome'), gotA.map(m => m.t));
          check('主机收到 peerJoin', gotA.some(m => m.t === 'peerJoin'));
          check('客机收到 welcome', gotB.some(m => m.t === 'welcome'));
          check('客机消息被转发给主机', gotA.some(m => m.t === 'chat' && m.text === '来自客机的消息'),
            gotA.filter(m => m.t === 'chat'));
          check('消息不会被发回发送者', !gotB.some(m => m.t === 'chat' && m.text === '来自客机的消息'));
          http.get(`http://127.0.0.1:${PORT}/health`, res => {
            let d = ''; res.on('data', c => d += c); res.on('end', () => {
              const h = JSON.parse(d);
              check('房间列表包含 TEST01', h.rooms.some(r => r.code === 'TEST01' && r.clients === 2), h.rooms);
              console.log(fail === 0 ? '\n全部通过 ✅' : `\n${fail} 项失败 ❌`);
              process.exit(fail === 0 ? 0 : 1);
            });
          });
        }, 400);
      }, 300);
    });
  }, 300);
});
setTimeout(() => { console.log('超时'); process.exit(1); }, 5000);
