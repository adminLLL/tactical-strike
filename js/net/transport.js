/* ============================================================
   transport.js — 联机传输抽象层
   ------------------------------------------------------------
   设计目标：把"局域网联机"所需的全部网络能力收敛到这一层，
   上层（room.js / main.js）只依赖统一的 send/on 接口，
   后续要换 WebRTC / UDP / 其它协议时只需新增一个 Transport 实现。

   协议（JSON 消息）：
     { t:'hello',    name, room, ver }
     { t:'welcome',  id, room, roster }
     { t:'roster',   players:[{id,name,team,bot,ready}] }
     { t:'settings', mapId, ... }
     { t:'start',    mapId }
     { t:'state',    p:[{id,x,y,z,yaw,pitch,hp,armor,alive,slot,ammo}] }
     { t:'input',    id, keys }
     { t:'event',    kind:'kill'|'round'|'bomb', ... }
     { t:'chat',     text }
     { t:'ping',     ts } / { t:'pong', ts }
   全局命名空间: Transport
   ============================================================ */
(function (global) {
  'use strict';

  const Transport = {};
  const PROTOCOL_VERSION = 1;

  /* ===================== 基类 ===================== */
  function Base(kind) {
    this.kind = kind;
    this.state = 'closed';
    this.handlers = {};
    this.stats = { sent: 0, received: 0, bytes: 0 };
  }
  Base.prototype.on = function (ev, fn) {
    (this.handlers[ev] || (this.handlers[ev] = [])).push(fn);
    return this;
  };
  Base.prototype.emit = function (ev, data) {
    const arr = this.handlers[ev];
    if (!arr) return;
    for (const fn of arr.slice()) {
      try { fn(data); } catch (e) { console.error('[Transport]', e); }
    }
  };
  Base.prototype.connect = function () { this.state = 'connected'; this.emit('open'); };
  Base.prototype.send = function (msg) {
    if (this.state !== 'connected') return false;
    this.stats.sent++;
    this.stats.bytes += JSON.stringify(msg).length;
    return true;
  };
  Base.prototype.close = function () {
    if (this.state === 'closed') return;
    this.state = 'closed';
    this.emit('close');
  };
  Base.prototype.encode = function (msg) { return JSON.stringify(msg); };
  Base.prototype.decode = function (raw) {
    try { return JSON.parse(raw); } catch (e) { return null; }
  };

  /* ===================== 回环（离线自测） ===================== */
  /** 把消息回送给自身，用于本地演示与自动化测试 */
  function Loopback(opts) {
    Base.call(this, 'loopback');
    this.echo = (opts && opts.echo) !== false;
    this.latency = (opts && opts.latency) || 0;
  }
  Loopback.prototype = Object.create(Base.prototype);
  Loopback.prototype.constructor = Loopback;
  Loopback.prototype.send = function (msg) {
    if (this.state !== 'connected') return false;
    this.stats.sent++;
    const raw = this.encode(msg);
    this.stats.bytes += raw.length;
    const self = this;
    setTimeout(() => {
      if (self.echo) {
        self.stats.received++;
        self.emit('message', self.decode(raw));
      }
    }, this.latency);
    return true;
  };

  /* ===================== WebSocket（局域网直连） ===================== */
  function WebSocketTransport(opts) {
    Base.call(this, 'websocket');
    this.url = opts.url;
    this.ws = null;
    this.reconnectDelay = 800;
    this._closedByUser = false;
  }
  WebSocketTransport.prototype = Object.create(Base.prototype);
  WebSocketTransport.prototype.constructor = WebSocketTransport;
  WebSocketTransport.prototype.connect = function () {
    return new Promise((resolve, reject) => {
      let settled = false;
      try {
        this.ws = new WebSocket(this.url);
      } catch (e) { reject(e); return; }
      this.ws.onopen = () => {
        this.state = 'connected';
        this.emit('open');
        if (!settled) { settled = true; resolve(this); }
      };
      this.ws.onmessage = (ev) => {
        this.stats.received++;
        this.stats.bytes += (ev.data && ev.data.length) || 0;
        const msg = this.decode(ev.data);
        if (msg) this.emit('message', msg);
      };
      this.ws.onerror = (err) => {
        this.emit('error', err);
        if (!settled) { settled = true; reject(err); }
      };
      this.ws.onclose = () => {
        const was = this.state;
        this.state = 'closed';
        this.emit('close');
        if (was === 'connected' && !this._closedByUser) {
          setTimeout(() => { try { this.connect(); } catch (e) { /* ignore */ } }, this.reconnectDelay);
        }
      };
    });
  };
  WebSocketTransport.prototype.send = function (msg) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(this.encode(msg));
    this.stats.sent++;
    return true;
  };
  WebSocketTransport.prototype.close = function () {
    this._closedByUser = true;
    if (this.ws) { try { this.ws.close(); } catch (e) { /* ignore */ } }
    this.state = 'closed';
  };

  /* ===================== BroadcastChannel（同浏览器多标签联机） ===================== */
  function BroadcastTransport(opts) {
    Base.call(this, 'broadcast');
    this.channel = null;
    this.name = (opts && opts.name) || 'ts-room';
    this.supported = typeof global.BroadcastChannel !== 'undefined';
  }
  BroadcastTransport.prototype = Object.create(Base.prototype);
  BroadcastTransport.prototype.constructor = BroadcastTransport;
  BroadcastTransport.prototype.connect = function () {
    if (!this.supported) { this.emit('error', new Error('BroadcastChannel 不可用')); return false; }
    this.channel = new global.BroadcastChannel(this.name);
    this.channel.onmessage = (ev) => {
      this.stats.received++;
      this.emit('message', ev.data);
    };
    this.state = 'connected';
    this.emit('open');
    return true;
  };
  BroadcastTransport.prototype.send = function (msg) {
    if (!this.channel) return false;
    this.channel.postMessage(msg);
    this.stats.sent++;
    return true;
  };
  BroadcastTransport.prototype.close = function () {
    if (this.channel) { try { this.channel.close(); } catch (e) { /* ignore */ } }
    this.state = 'closed';
  };

  Transport.create = function (kind, opts) {
    switch (kind) {
      case 'loopback': return new Loopback(opts);
      case 'websocket': return new WebSocketTransport(opts);
      case 'broadcast': return new BroadcastTransport(opts);
      default: throw new Error('未知传输类型: ' + kind);
    }
  };
  Transport.PROTOCOL_VERSION = PROTOCOL_VERSION;

  global.Transport = Transport;
})(window);
