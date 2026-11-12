/* ============================================================
   room.js — 房间系统（本地房间 + 局域网房间）
   ------------------------------------------------------------
   上层只依赖 Room 的事件与消息接口，联机与单机共用一套逻辑。
   局域网模式通过 Transport 交换房间名单与状态快照；
   主机负责权威模拟，客户端发送输入、接收状态。
   全局命名空间: Rooms
   ============================================================ */
(function (global) {
  'use strict';

  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function randomCode(n) {
    let s = '';
    for (let i = 0; i < (n || 6); i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return s;
  }

  function Room(opts) {
    opts = opts || {};
    this.code = opts.code || randomCode(6);
    this.name = opts.name || '房间';
    this.mapId = opts.mapId || MAPS[0].id;
    this.mode = opts.mode || 'local';        // local | lan
    this.isHost = opts.isHost !== false;
    this.players = [];                        // {id,name,team,bot,ready,score,ping}
    this.settings = Object.assign({
      maxRounds: 16, botDifficulty: 'normal', friendlyFire: false,
      timeLimit: 115, buyTime: 15, maxPlayers: 5, autoFill: true
    }, opts.settings || {});
    this.chatLog = [];
    this.botSeq = 0;
    this.transport = opts.transport || null;
    this.handlers = {};
    this.localId = opts.localId || 'p' + Math.floor(Math.random() * 100000);
    this.started = false;
    this.state = 'idle';
  }

  Room.prototype.on = function (ev, fn) {
    (this.handlers[ev] || (this.handlers[ev] = [])).push(fn);
    return this;
  };
  Room.prototype.emit = function (ev, data) {
    const arr = this.handlers[ev];
    if (!arr) return;
    for (const fn of arr.slice()) { try { fn(data); } catch (e) { console.error('[Room]', e); } }
  };

  /** 内部添加（不触发自动补齐） */
  Room.prototype._push = function (p) {
    const player = Object.assign({
      id: p.id || randomCode(8), name: p.name || '玩家',
      team: p.team || 'T', bot: !!p.bot, ready: false,
      score: 0, ping: p.ping || 0
    }, p);
    this.players.push(player);
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
    return player;
  };

  /** 内部移除 */
  Room.prototype._remove = function (id, silent) {
    const i = this.players.findIndex(p => p.id === id);
    if (i < 0) return false;
    this.players.splice(i, 1);
    if (!silent) {
      this.emit('roster', this.players);
      this.broadcast({ t: 'roster', players: this.players });
    }
    return true;
  };

  Room.prototype.addPlayer = function (p) {
    const player = this._push(p);
    this.fillBots();
    return player;
  };

  Room.prototype.addBot = function (team) {
    this.botSeq++;
    return this._push({
      id: 'bot' + this.botSeq + '_' + randomCode(4),
      name: 'Bot_' + this.botSeq,
      team: team || 'T', bot: true, ready: true
    });
  };

  Room.prototype.removePlayer = function (id) {
    const ok = this._remove(id);
    if (ok) this.fillBots();
    return ok;
  };

  /** 该队当前 Bot 数量 / 真人数量 */
  Room.prototype.botsOf = function (team) {
    let n = 0;
    for (const p of this.players) if (p.bot && p.team === team) n++;
    return n;
  };
  Room.prototype.humansOf = function (team) {
    let n = 0;
    for (const p of this.players) if (!p.bot && p.team === team) n++;
    return n;
  };

  /**
   * 按空位自动补齐 Bot（两队尽量均衡；真人变少时自动回收多余 Bot）
   */
  Room.prototype.fillBots = function () {
    if (!this.settings.autoFill) return;
    const max = Math.max(1, this.settings.maxPlayers || 5);
    // 先回收多余 Bot
    for (const team of ['T', 'CT']) {
      const keep = Math.max(0, max - this.humansOf(team));
      const bots = this.players.filter(p => p.bot && p.team === team);
      for (let i = bots.length - 1; i >= keep; i--) this._remove(bots[i].id, true);
    }
    // 再补齐空位
    let guard = 0;
    while (guard++ < 40) {
      const emptyT = max - this.humansOf('T') - this.botsOf('T');
      const emptyCT = max - this.humansOf('CT') - this.botsOf('CT');
      if (emptyT <= 0 && emptyCT <= 0) break;
      this.addBot(emptyT >= emptyCT ? 'T' : 'CT');
    }
    this.renumberBots();
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
  };

  /** Bot 重新连续编号（删除后不留下空号） */
  Room.prototype.renumberBots = function () {
    const n = { T: 0, CT: 0 };
    for (const p of this.players) {
      if (!p.bot) continue;
      n[p.team] = (n[p.team] || 0) + 1;
      p.name = 'Bot_' + n[p.team];
    }
  };

  /** 清空所有 Bot */
  Room.prototype.removeBots = function () {
    let n = 0;
    for (const p of this.players.slice()) {
      if (p.bot) { this._remove(p.id, true); n++; }
    }
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
    return n;
  };

  /** 准备 / 取消准备 */
  Room.prototype.setReady = function (id, ready) {
    const p = this.players.find(x => x.id === id);
    if (!p) return false;
    p.ready = !!ready;
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
    return true;
  };

  /** 聊天 */
  Room.prototype.pushChat = function (text, from, sys) {
    if (!text) return null;
    const msg = { text: String(text).slice(0, 120), from: from || '系统', sys: !!sys, time: Date.now() };
    this.chatLog.push(msg);
    if (this.chatLog.length > 60) this.chatLog.shift();
    this.emit('chat', msg);
    this.broadcast({ t: 'chat', text: msg.text, from: msg.from, sys: msg.sys });
    return msg;
  };

  Room.prototype.setTeam = function (id, team) {
    const p = this.players.find(x => x.id === id);
    if (!p) return false;
    p.team = team;
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
    return true;
  };

  Room.prototype.setMap = function (mapId) {
    this.mapId = mapId;
    this.emit('map', mapId);
    this.broadcast({ t: 'settings', mapId, settings: this.settings });
  };

  Room.prototype.setSetting = function (k, v) {
    this.settings[k] = v;
    if (k === 'maxPlayers' || k === 'autoFill') this.fillBots();
    this.broadcast({ t: 'settings', mapId: this.mapId, settings: this.settings });
  };

  Room.prototype.start = function () {
    this.started = true;
    this.state = 'playing';
    this.emit('start', { mapId: this.mapId });
    this.broadcast({ t: 'start', mapId: this.mapId });
  };

  /* ---------------- 消息收发 ---------------- */
  Room.prototype.broadcast = function (msg) {
    if (!this.transport) return;
    this.transport.send(msg);
  };
  Room.prototype.send = function (msg) {
    if (!this.transport) return;
    this.transport.send(msg);
  };

  Room.prototype.bindTransport = function () {
    if (!this.transport) return;
    this.transport.on('message', (msg) => {
      if (!msg || !msg.t) return;
      switch (msg.t) {
        case 'hello':
          this.emit('peerJoin', msg);
          break;
        case 'roster':
          this.players = msg.players || this.players;
          this.emit('roster', this.players);
          break;
        case 'state':
          this.emit('state', msg);
          break;
        case 'input':
          this.emit('input', msg);
          break;
        case 'event':
          this.emit('netevent', msg);
          break;
        case 'chat':
          this.emit('chat', msg);
          break;
        case 'start':
          this.emit('start', { mapId: msg.mapId });
          break;
        case 'settings':
          this.mapId = msg.mapId;
          this.settings = Object.assign(this.settings, msg.settings || {});
          this.emit('map', msg.mapId);
          break;
      }
    });
    this.transport.on('open', () => this.emit('transport', { state: 'open' }));
    this.transport.on('close', () => this.emit('transport', { state: 'closed' }));
    this.transport.on('error', (e) => this.emit('error', e));
  };

  Room.prototype.close = function () {
    if (this.transport) this.transport.close();
    this.state = 'closed';
    this.emit('closed');
  };

  /* ---------------- 房间管理 ---------------- */
  const Rooms = {
    list: [],

    createLocal(opts) {
      const r = new Room(Object.assign({ mode: 'local', isHost: true }, opts));
      Rooms.list.push(r);
      return r;
    },

    createLan(opts) {
      const r = new Room(Object.assign({ mode: 'lan', isHost: true }, opts));
      if (opts.transport) { r.transport = opts.transport; r.bindTransport(); }
      Rooms.list.push(r);
      return r;
    },

    joinLan(opts) {
      const r = new Room(Object.assign({ mode: 'lan', isHost: false }, opts));
      if (opts.transport) { r.transport = opts.transport; r.bindTransport(); }
      Rooms.list.push(r);
      return r;
    },

    get(code) {
      const c = (code || '').toUpperCase();
      return Rooms.list.find(r => r.code === c) || null;
    },

    remove(room) {
      const i = Rooms.list.indexOf(room);
      if (i >= 0) Rooms.list.splice(i, 1);
    }
  };

  Rooms.Room = Room;
  Rooms.randomCode = randomCode;

  global.Rooms = Rooms;
})(window);
