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

  /* ---------------- 房间参数常量 ---------------- */
  const MIN_PLAYERS = 2;        // 最少人数（总人数）
  const MAX_PLAYERS = 16;       // 最多人数（总人数）
  const DEFAULT_PLAYERS = 10;   // 默认人数（总人数）

  /* ---------------- Bot 昵称池 ---------------- */
  const BOT_NAMES = [
    '孤狼', '疾风', '雷霆', '寒霜', '磐石', '烈焰', '破晓', '暗夜', '游龙', '断罪',
    '幽灵', '钢铁', '白鲨', '猎鹰', '毒蛇', '赤焰', '寒鸦', '狂澜', '银翼', '黑曜',
    'Fatale', 'Blaze', 'Viper', 'Cypher', 'Reaper', 'Nomad', 'Havoc', 'Drift',
    'Sable', 'Onyx', 'Raven', 'Kestrel', 'Talon', 'Aegis', 'Banshee', 'Ronin',
    'Pixel', 'Vector', 'Zenith', 'Quartz', 'Nimbus', 'Torrent', 'Mirage', 'Cobalt'
  ];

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
      timeLimit: 115, buyTime: 15,
      maxPlayers: DEFAULT_PLAYERS,            // 总人数（2~16）
      autoFill: true,
      gameMode: 'bomb',                       // bomb（爆破）| tdm（团队竞技）
      killTarget: 30                          // 团队竞技获胜杀敌数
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
      name: this.pickBotName(),
      team: team || 'T', bot: true, ready: true
    });
  };

  /** 随机取一个未被占用的 Bot 昵称 */
  Room.prototype.pickBotName = function () {
    const used = new Set(this.players.filter(p => p.bot).map(p => p.name));
    const free = BOT_NAMES.filter(n => !used.has(n));
    if (!free.length) return 'Bot_' + (this.botSeq + 1);
    return free[Math.floor(Math.random() * free.length)];
  };

  /** 保证 Bot 昵称唯一（重名时重新分配） */
  Room.prototype.dedupeBotNames = function () {
    const used = new Set();
    for (const p of this.players) {
      if (!p.bot) continue;
      if (used.has(p.name)) {
        const free = BOT_NAMES.filter(n =>
          !used.has(n) && !this.players.some(q => q.bot && q !== p && q.name === n));
        p.name = free.length ? free[Math.floor(Math.random() * free.length)] : ('Bot_' + p.id);
      }
      used.add(p.name);
    }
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

  /** 总人数上限（2~16） */
  Room.prototype.totalCap = function () {
    let v = parseInt(this.settings.maxPlayers, 10);
    if (isNaN(v)) v = DEFAULT_PLAYERS;
    return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, v));
  };

  /** 每队人数上限：总人数为奇数时 T 多一个位置 */
  Room.prototype.teamCap = function (team) {
    const total = this.totalCap();
    return team === 'T' ? Math.ceil(total / 2) : Math.floor(total / 2);
  };

  /**
   * 按空位自动补齐 Bot（两队尽量均衡；真人变少时自动回收多余 Bot）
   */
  Room.prototype.fillBots = function () {
    if (!this.settings.autoFill) return;
    // 先回收多余 Bot
    for (const team of ['T', 'CT']) {
      const keep = Math.max(0, this.teamCap(team) - this.humansOf(team));
      const bots = this.players.filter(p => p.bot && p.team === team);
      for (let i = bots.length - 1; i >= keep; i--) this._remove(bots[i].id, true);
    }
    // 再补齐空位
    let guard = 0;
    while (guard++ < 40) {
      const emptyT = this.teamCap('T') - this.humansOf('T') - this.botsOf('T');
      const emptyCT = this.teamCap('CT') - this.humansOf('CT') - this.botsOf('CT');
      if (emptyT <= 0 && emptyCT <= 0) break;
      this.addBot(emptyT >= emptyCT ? 'T' : 'CT');
    }
    this.dedupeBotNames();
    this.emit('roster', this.players);
    this.broadcast({ t: 'roster', players: this.players });
  };

  /** 兼容旧接口：保留昵称，仅保证唯一 */
  Room.prototype.renumberBots = function () {
    this.dedupeBotNames();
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
    if (k === 'maxPlayers') {
      let n = parseInt(v, 10);
      if (isNaN(n)) n = DEFAULT_PLAYERS;
      v = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, n));
    } else if (k === 'killTarget') {
      let n = parseInt(v, 10);
      if (isNaN(n)) n = 30;
      v = Math.max(5, Math.min(100, n));
    } else if (k === 'gameMode') {
      v = (v === 'tdm') ? 'tdm' : 'bomb';
    }
    this.settings[k] = v;
    if (k === 'maxPlayers' || k === 'autoFill') this.fillBots();
    this.emit('settings', this.settings);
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
  Rooms.MIN_PLAYERS = MIN_PLAYERS;
  Rooms.MAX_PLAYERS = MAX_PLAYERS;
  Rooms.DEFAULT_PLAYERS = DEFAULT_PLAYERS;
  Rooms.BOT_NAMES = BOT_NAMES;

  global.Rooms = Rooms;
})(window);
