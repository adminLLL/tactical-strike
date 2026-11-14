/* ============================================================
   match.js — 比赛核心：回合流程 / 经济 / 战斗 / 炸弹
   全局命名空间: Match
   ============================================================ */
(function (global) {
  'use strict';

  const PHASE = {
    warmup: 'warmup',   // 练习（可加 Bot）
    freeze: 'freeze',   // 购买时间
    live: 'live',       // 回合进行
    end: 'end',         // 回合结算
    over: 'over'        // 全场结束
  };

  /* ---------------- 后坐力上限（弧度 / 度数）----------------
   * 后坐力必须有硬上限，否则连续扫射时抬枪量会累积到不可压。
   * RECOIL_PITCH_MAX ≈ 11°：足以惩罚长按扫射，但一扣扳机就能压回来。
   * 曲线系数经过实测校准（test/recoil-diag.js）：
   *   格洛克 10 打到顶 / MP9 10 打到顶 / AK-47 约 5~6 发到顶 / 沙鹰 2 发到顶 / AWP 1 发到顶
   */
  const DEG = Math.PI / 180;
  const RECOIL_PITCH_MAX = 11 * DEG;  // 最大抬枪 11°
  const RECOIL_YAW_MAX = 3.2 * DEG;   // 最大横向 3.2°
  const SPREAD_MAX = 2.6;             // 最大散布（度）

  function Match(map, opts) {
    opts = opts || {};
    this.map = map;
    this.opts = opts;
    this.entities = [];
    this.teams = { T: [], CT: [] };
    this.local = null;
    this.phase = PHASE.warmup;
    this.phaseTimer = 0;
    this.score = { T: 0, CT: 0 };
    this.round = 0;
    this.maxRounds = opts.maxRounds || 16;
    this.lossStreak = { T: 0, CT: 0 };
    // 比赛模式：bomb（爆破，占点拆弹）| tdm（团队竞技，杀敌数获胜）
    this.mode = opts.mode === 'tdm' ? 'tdm' : 'bomb';
    this.killTarget = opts.killTarget || 30;     // 团队竞技：获胜所需击杀数
    this.respawnDelay = opts.respawnDelay || 5; // 团队竞技：阵亡后复活秒数
    // 团队竞技：无限金钱（CF 团队竞技的规则 —— 随时买满装备，不受经济限制）
    this.unlimitedMoney = this.mode === 'tdm';
    this.spawnCursor = { T: 0, CT: 0 };
    this.bomb = {
      planted: false, pos: null, timer: 0, carrier: null,
      plantProgress: 0, planter: null, defuseProgress: 0, defuser: null,
      beep: 0, defused: false, exploded: false, dropped: false
    };
    this.effects = [];
    this.tracers = [];
    this.killFeed = [];
    this.events = [];
    this.botDifficulty = opts.difficulty || 'normal';
    this.friendlyFire = !!opts.friendlyFire;     // 友军伤害（默认关闭）
    this.time = 0;
    this.roundTimeLimit = 115;
    this.buyTime = 15;
    this.listeners = {};
    this.spectateTarget = null;
    this.stats = { shotsFired: 0, shotsHit: 0 };
  }

  // 便捷访问
  Object.defineProperty(Match.prototype, 'bombPlanted', { get: function () { return this.bomb.planted; } });
  Object.defineProperty(Match.prototype, 'bombPos', { get: function () { return this.bomb.pos; } });

  Match.PHASE = PHASE;

  /* ---------------- 事件 ---------------- */
  Match.prototype.on = function (ev, fn) {
    (this.listeners[ev] || (this.listeners[ev] = [])).push(fn);
    return this;
  };
  Match.prototype.emit = function (ev, data) {
    const arr = this.listeners[ev];
    if (!arr) return;
    for (const fn of arr) { try { fn(data); } catch (e) { console.error(e); } }
  };

  /* ---------------- 初始化 ---------------- */
  Match.prototype.setMap = function (map) {
    this.map = map;
    COL.init(map);
    NAV.build(map);
    GRENADES.reset();
    COL.smokeBlocker = GRENADES.blocksLine;
    if (global.Renderer && Renderer.gl) {
      Renderer.buildLevel(map);
      Renderer.setEnv(map.env);
    }
  };

  Match.prototype.addBot = function (team, name) {
    const e = new Entity({
      name: name || ('Bot_' + (this.teams[team].length + 1)),
      team, isBot: true
    });
    e.bot = new BotController(e, this, { difficulty: this.botDifficulty });
    // 分站偏好：避免所有 Bot 挤在同一个点
    e.bot.sitePref = this.teams[team].length % 2;
    e.bot.spread = Math.random() * Math.PI * 2;
    e.money = this.unlimitedMoney ? UNLIMITED_MONEY : 800;
    this.entities.push(e);
    this.teams[team].push(e);
    this.emit('roster', this);
    return e;
  };

  Match.prototype.addLocal = function (team, name) {
    const e = new Entity({ name: name || '玩家', team, isLocal: true });
    e.money = this.unlimitedMoney ? UNLIMITED_MONEY : 800;
    this.entities.push(e);
    this.teams[team].push(e);
    this.local = e;
    this.emit('roster', this);
    return e;
  };

  Match.prototype.removeBot = function (id) {
    const i = this.entities.findIndex(e => e.id === id);
    if (i < 0) return false;
    const e = this.entities[i];
    this.entities.splice(i, 1);
    for (const t of ['T', 'CT']) {
      const j = this.teams[t].indexOf(e);
      if (j >= 0) this.teams[t].splice(j, 1);
    }
    if (this.bomb.carrier === e) this.bomb.carrier = null;
    this.emit('roster', this);
    return true;
  };

  Match.prototype.setTeam = function (entity, team) {
    for (const t of ['T', 'CT']) {
      const j = this.teams[t].indexOf(entity);
      if (j >= 0) this.teams[t].splice(j, 1);
    }
    entity.team = team;
    this.teams[team].push(entity);
    this.emit('roster', this);
  };

  /* ---------------- 比赛流程 ---------------- */
  Match.prototype.startMatch = function () {
    this.round = 0;
    this.score.T = 0; this.score.CT = 0;
    this.lossStreak.T = 0; this.lossStreak.CT = 0;
    if (this.mode === 'tdm') { this.startTeamDeathmatch(); return; }
    this.nextRound();
  };

  /* ---------------- 团队竞技（TDM）---------------- */

  /** 团队竞技：无限金钱时的余额（实际不参与经济运算，只用于显示） */
  const UNLIMITED_MONEY = 99999;

  /** 加钱：爆破模式封顶 16000，团队竞技无限 */
  Match.prototype.addMoney = function (e, amount) {
    if (!e) return;
    if (this.unlimitedMoney) { e.money = UNLIMITED_MONEY; return; }
    e.money = Math.min(16000, e.money + amount);
  };

  /** 扣钱：团队竞技无限金钱时不实际扣（但仍要返回是否买得起） */
  Match.prototype.spendMoney = function (e, amount) {
    if (!e) return false;
    if (this.unlimitedMoney) return true;
    if (e.money < amount) return false;
    e.money -= amount;
    return true;
  };

  /** 当前可支配金额（无限金钱模式返回一个大数，供 UI 与购买判定使用） */
  Match.prototype.moneyOf = function (e) {
    if (!e) return 0;
    return this.unlimitedMoney ? Infinity : e.money;
  };

  /** 界面显示的余额（无限金钱显示 ∞） */
  Match.prototype.moneyDisplay = function (e) {
    if (!e) return 0;
    return this.unlimitedMoney ? '∞' : e.money;
  };

  /** 开局：全员就位直接开战。没有回合阶段机，购枪时间无限（随时可开购买菜单） */
  Match.prototype.startTeamDeathmatch = function () {
    this.phase = PHASE.live;
    this.phaseTimer = 0;
    for (const e of this.entities) {
      this.resetEntityForTDM(e);
      e.money = this.unlimitedMoney ? UNLIMITED_MONEY : 16000;   // 团队竞技是无限金钱
      if (e.isBot) this.botBuy(e);
    }
    this.emit('phase', { phase: this.phase, round: this.round });
    this.emit('banner', {
      title: '团队竞技',
      sub: '先取得 ' + this.killTarget + ' 次击杀获胜 · 阵亡 ' + this.respawnDelay +
        ' 秒后复活 · 无限金钱随时买枪',
      dur: 4.5
    });
  };

  /** 重置实体到出生点（保留金钱 / 护甲 / 手雷，武器重置为默认手枪） */
  Match.prototype.resetEntityForTDM = function (e) {
    const team = e.team;
    const spawns = this.map.spawns[team];
    if (!spawns || !spawns.length) return;
    // 轮流使用出生点，避免多人叠在一起
    this.spawnCursor[team] = ((this.spawnCursor[team] || 0) + 1) % spawns.length;
    const sp = spawns[this.spawnCursor[team]];
    e.pos[0] = sp[0]; e.pos[1] = 0; e.pos[2] = sp[1];
    e.vel[0] = e.vel[1] = e.vel[2] = 0;
    e.health = 100;
    e.alive = true; e.deadTime = 0;
    e.yaw = team === 'T' ? 0 : Math.PI;
    e.pitch = 0;
    e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;
    e.fireTimer = 0; e.reloading = 0; e.deployTimer = 0;
    e.scoped = false; e.zoom = 1; e.flash = 0;
    e.damagedBy = new Map();
    e.hasBomb = false; e.hasDefuse = false;
    e.keepLoadout = false;
    // 武器重置为默认手枪 + 刀
    e.weapons = {};
    e.weapons[3] = { id: 'knife', ammo: 0, reserve: 0 };
    const dp = WEAPONS.get(team === 'CT' ? 'usp' : 'glock');
    if (dp) { e.weapons[2] = { id: dp.id, ammo: dp.mag, reserve: dp.reserve, mods: global.MODS ? MODS.getLoadout(dp.id) : null }; e.slot = 2; }
    else e.slot = 3;
  };

  /** 阵亡超过复活时间后重新出生 */
  Match.prototype.updateRespawn = function () {
    for (const e of this.entities) {
      if (e.alive) continue;
      if (e.deadTime < this.respawnDelay) continue;
      this.resetEntityForTDM(e);
      this.emit('respawn', { entity: e, team: e.team });
      if (e.isBot) this.botBuy(e);
    }
  };

  /** 任意一队达到目标击杀数即获胜 */
  Match.prototype.checkTDMWin = function () {
    if (this.phase === PHASE.over) return;
    if (this.score.T >= this.killTarget) this.finishTeamDeathmatch('T');
    else if (this.score.CT >= this.killTarget) this.finishTeamDeathmatch('CT');
  };

  Match.prototype.finishTeamDeathmatch = function (winner) {
    if (this.phase === PHASE.over) return;
    this.phase = PHASE.over;
    this.emit('banner', {
      title: (winner === 'T' ? 'T 方' : 'CT 方') + ' 获胜',
      sub: this.score.T + ' : ' + this.score.CT + ' 击杀',
      dur: 8, color: winner === 'T' ? '#e0a03a' : '#6cb6f0'
    });
    this.emit('roundend', { winner, reason: '达成目标击杀数' });
    this.emit('sfx', { name: winner === (this.local ? this.local.team : 'T') ? 'win' : 'lose' });
  };

  Match.prototype.nextRound = function () {
    this.round++;
    // 半局交换阵营
    if (this.round === Math.floor(this.maxRounds / 2) + 1) {
      const t = this.teams.T; this.teams.T = this.teams.CT; this.teams.CT = t;
      for (const e of this.entities) {
        e.team = e.team === 'T' ? 'CT' : 'T';
      }
      // ⚠️ 比分也要跟着阵营一起换：score.T / score.CT 记的是"队伍当下的身份"，
      //    不交换的话，玩家换边后会看到自己的分挂在对面那一栏（得分不跟随）。
      const sc = this.score.T; this.score.T = this.score.CT; this.score.CT = sc;
      this.emit('teamswap', this);
    }
    // 重置炸弹
    this.bomb = {
      planted: false, pos: null, timer: 0, carrier: null,
      plantProgress: 0, planter: null, defuseProgress: 0, defuser: null,
      beep: 0, defused: false, exploded: false, dropped: false
    };
    // 重置实体
    for (const team of ['T', 'CT']) {
      const list = this.teams[team];
      const spawns = this.map.spawns[team];
      list.forEach((e, i) => {
        const sp = spawns[i % spawns.length];
        e.pos[0] = sp[0]; e.pos[1] = 0; e.pos[2] = sp[1];
        e.vel[0] = e.vel[1] = e.vel[2] = 0;
        e.health = 100;
        e.alive = true; e.deadTime = 0;
        // T 在南面向北(yaw=0)，CT 在北面向南(yaw=PI)
        e.yaw = team === 'T' ? 0 : Math.PI;
        e.pitch = 0;
        e.recoilPitch = 0; e.recoilYaw = 0; e.spread = 0;
        e.fireTimer = 0; e.reloading = 0; e.deployTimer = 0;
        e.scoped = false; e.zoom = 1; e.flash = 0;
        e.damagedBy = new Map();
        e.hasBomb = false;
        // 存活保留装备，死亡丢失（keepLoadout 由 endRound 按存活状态写入）
        // ⚠️ CS2 规则：**金钱永不重置**（死亡只是丢装备，钱照样带到下回合）。
        //    早期版本在这里写了 e.money = 800 —— 导致「每回合钱都会重置」，
        //    赢了 3250 下回合又被打回 800，连败补偿也永远看不到。
        const kept = !!e.keepLoadout;
        if (!kept) {
          e.resetLoadout();
          // 阵亡：护甲 / 头盔 / 拆弹器 / 手雷全部丢失
          e.armor = 0; e.helmet = false;
          e.hasDefuse = false;
          e.grenades = { he: 0, smoke: 0, flash: 0 };
          // 默认手枪（CS 规则：出生即持有）
          const dp = WEAPONS.get(team === 'CT' ? 'usp' : 'glock');
          if (dp) e.weapons[2] = { id: dp.id, ammo: dp.mag, reserve: dp.reserve, mods: global.MODS ? MODS.getLoadout(dp.id) : null };
        }
        // 存活：武器 / 剩余护甲 / 头盔 / 拆弹器 / 手雷全部带到下一回合
        e.keepLoadout = false;
        // 补发装备后立刻切到最有利的武器（此处 Bot 至少该拿手枪，不该停在匕首）
        if (e.isBot) e.selectBestWeapon();
      });
    }
    // 分配炸弹给一名 T：随机挑一名，且尽量避开上一回合的携带者
    // （纯 Math.random 会连续好几回合都给同一个人，包括本地玩家也应该有机会拿）
    const ts = this.teams.T.filter(e => e.alive);
    if (ts.length) {
      let pool = ts;
      if (ts.length > 1 && this.lastBombCarrierId != null) {
        const others = ts.filter(e => e.id !== this.lastBombCarrierId);
        if (others.length) pool = others;
      }
      const carrier = pool[Math.floor(Math.random() * pool.length)];
      carrier.hasBomb = true;
      this.bomb.carrier = carrier;
      this.lastBombCarrierId = carrier.id;
    }
    // 购买阶段
    this.phase = PHASE.freeze;
    this.phaseTimer = this.buyTime;
    this.effects.length = 0;
    this.tracers.length = 0;
    this.killFeed.length = 0;
    // Bot 自行购买
    for (const e of this.entities) if (e.isBot) this.botBuy(e);
    this.emit('phase', { phase: this.phase, round: this.round });
    this.emit('banner', {
      title: '第 ' + this.round + ' 回合',
      sub: '购买阶段 · 按 B 打开购买菜单', dur: 3
    });
  };

  /**
   * CS2 回合奖励（参考 17173《科普篇2|CS2的经济系统究竟是怎么算的？》）
   *
   * 基础收入：
   *   赢得回合 $3250；输掉回合 $1400 起
   *   连败补偿：每连续输一回合 +$500，封顶 $3400（第 5 次连败后）
   * 特殊胜负：
   *   T  炸弹爆炸胜 $3500 / 全歼 CT 胜 $3250 / 被拆弹负 $1900 / 被全歼负 $1400+连败
   *   CT 拆除炸弹胜 $3500 / 全歼 T  胜 $3250 / 炸弹爆炸负 $1900 / 被全歼负 $1400+连败
   * 额外：
   *   C4 爆炸给 T 方所有存活玩家 $300
   *   T 到时间不下包 → 存活的 T 该回合收入为 0（经济惩罚）
   */
  Match.prototype.roundReward = function (winner, reason) {
    const loser = winner === 'T' ? 'CT' : 'T';
    const lossStreak = this.lossStreak[loser];   // 本回合结算前已递增（1=首败）
    // CS2 连败档位：$1400 / 1900 / 2400 / 2900 / 3400（第 5 次连败后封顶）
    // ⚠️ streak=1 是第一次输，必须拿基础 1400，所以要 -1
    const lossBase = Math.min(3400, 1400 + Math.max(0, lossStreak - 1) * 500);
    const bombPlanted = !!this.bomb.planted;

    let win = 3250, lose = lossBase;

    if (winner === 'T') {
      // CS2：炸弹一旦安放，T 方以**任何方式**赢下回合都是 $3500
      // （爆炸 / 安放后消灭全部 CT），因为目标已经完成
      if (bombPlanted) win = 3500;
      if (/拆弹|被拆/.test(reason || '')) lose = 1900;                    // CT 拆弹赢时 T 的补偿
    } else {
      if (/拆弹|拆除/.test(reason || '')) win = 3500;                      // CT 拆弹胜
      // 炸弹安放后 CT 输掉回合（爆炸 / 被全歼）→ 补偿 $1900
      if (bombPlanted) lose = 1900;
    }

    // T 到时间没下包 → 存活的 T 收入为 0
    const punishT = (winner === 'CT' && !bombPlanted && /时间耗尽|超时/.test(reason || ''));
    return { win, lose, loser, punishT };
  };

  Match.prototype.endRound = function (winner, reason) {
    if (this.phase === PHASE.end || this.phase === PHASE.over) return;
    this.phase = PHASE.end;
    this.phaseTimer = 5.5;
    this.score[winner]++;
    // ⚠️ 必须在这里记录"谁能保留装备"：nextRound 会统一重置实体，
    //    早期从没把 keepLoadout 置 true，导致**每回合所有人的枪都被刷掉**
    //    （买了 AWP 下一回合直接没了）。
    for (const e of this.entities) e.keepLoadout = !!e.alive;
    this.lossStreak[winner] = 0;
    this.lossStreak[winner === 'T' ? 'CT' : 'T'] = Math.min(5, this.lossStreak[winner === 'T' ? 'CT' : 'T'] + 1);

    // 经济结算（CS2 规则）
    const r = this.roundReward(winner, reason);
    for (const e of this.entities) {
      if (r.punishT && e.team === 'T' && e.alive) continue;   // 没下包还活着 → 0 收入
      this.addMoney(e, e.team === winner ? r.win : r.lose);
    }
    // C4 爆炸：给 T 方所有存活玩家额外 $300
    if (this.bomb.exploded) {
      for (const e of this.teams.T) if (e.alive) this.addMoney(e, 300);
    }
    this.emit('banner', {
      title: (winner === 'T' ? 'T 方' : 'CT 方') + ' 获胜',
      sub: reason || '', dur: 4.5, color: winner === 'T' ? '#e0a03a' : '#6cb6f0'
    });
    this.emit('roundend', { winner, reason });
    // 胜负音
    this.emit('sfx', { name: winner === (this.local ? this.local.team : 'T') ? 'win' : 'lose' });
  };

  Match.prototype.finishMatch = function () {
    this.phase = PHASE.over;
    this.emit('banner', { title: '比赛结束', sub: this.score.T + ' : ' + this.score.CT, dur: 8 });
  };

  /* ---------------- 主更新 ---------------- */
  Match.prototype.update = function (dt, input) {
    this.time += dt;

    // 阶段计时（团队竞技没有回合阶段机，始终处于 live）
    if (this.mode === 'tdm') {
      this.phase = PHASE.live;
    } else if (this.phase === PHASE.freeze) {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = PHASE.live;
        this.phaseTimer = this.roundTimeLimit;
        this.emit('phase', { phase: this.phase });
        this.emit('banner', { title: '回合开始', sub: '购买时间结束', dur: 1.8 });
        this.emit('buytimeover', this);
      }
    } else if (this.phase === PHASE.live) {
      if (this.bomb.planted) {
        this.bomb.timer -= dt;
        // 滴答加速
        const rate = 0.28 + (1 - Math.max(0, this.bomb.timer) / 40) * 0.9;
        this.bomb.beep -= dt;
        if (this.bomb.beep <= 0) {
          this.bomb.beep = rate;
          this.emit('sfx', { name: 'bombbeep' });
        }
        if (this.bomb.timer <= 0) {
          this.bomb.exploded = true;
          this.explodeBomb();
          this.endRound('T', 'C4 已引爆');
        }
      } else {
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) this.endRound('CT', '时间耗尽');
      }
    } else if (this.phase === PHASE.end) {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        if (this.score.T >= Math.ceil(this.maxRounds / 2) || this.score.CT >= Math.ceil(this.maxRounds / 2)) {
          this.finishMatch();
        } else {
          this.nextRound();
        }
      }
    }

    // 实体更新
    const ctx = {
      entities: this.entities, match: this, local: this.local,
      audio: this.audio, effects: this.effects,
      // 换弹完成回调（在 Entity.update 内部触发，详见 entities.js 的注释）
      onReloadComplete: (ent) => { this.emit('sfx', { name: 'reload', pos: ent.pos }); }
    };

    for (const e of this.entities) {
      if (e.isLocal) {
        if (input) this.applyLocalInput(e, input);
      } else if (e.bot) {
        e.bot.update(dt, ctx);
      }
      e.update(dt, ctx);
      // ⚠️ 换弹完成的判定在 Entity.update 内部（finishReload），
      //    这里不要重复检测 —— 早期版本在这里检测会与 handleAutoReload 抢跑，
      //    导致换弹永远完不成（详见 entities.js Entity.prototype.update）
      // 开火
      if (e.wish.fire && e.alive) {
        const w = e.weapon();
        // ⚠️ Bot 的「隔墙打人」兜底：AI 是在 bot.update 里决定开火的，
        //    而移动发生在同一帧稍后 —— 它有可能刚好在这两步之间绕到墙角后面，
        //    于是「决策时看得见、开火时已经看不见」，子弹就打在墙上。
        //    这里在真正开火前再确认一次视线，看不见就绝不开枪。
        if (e.isBot && e.bot && e.bot.target && e.bot.target.alive &&
            !COL.visible(e.eyePos(), e.bot.target.eyePos())) {
          e.wish.fire = false;
        }
        if (e.wish.fire && e.isBot && w && w.cls === 'melee' &&
            e.bot.target && M.v3dist(e.pos, e.bot.target.pos) > 2.2) {
          // 手里只有刀时，远处不许"挥空气"
          e.wish.fire = false;
        }
        if (e.wish.fire && w && w.cls === 'grenade') {
          // 手雷槽位：鼠标左键直接当投掷（不用非得记住 G 键）
          e.wish.throwGrenade = true;
          e.wish.fire = false;
        } else if (e.wish.fire && w && (w.fire === 'auto' || e.firePressed)) {
          // ⚠️ 这里必须再判一次 e.wish.fire：上面的视线/近战校验会把它置 false，
          //    否则校验形同虚设 —— 子弹照样打出去（隔墙开枪的真凶）。
          this.fire(e);
        }
      }
      e.firePressed = false;

      // Bot 弹药彻底打光（弹匣 + 备弹都为 0）→ 团队竞技随时补买，
      // 否则它会一直握着匕首在远处"挥空气"，看起来就像「拿的还是刀」。
      if (e.isBot && e.alive && this.time - (e._lastRebuy || -99) > 1.2) {
        const st1 = e.weapons[1], st2 = e.weapons[2];
        const dry = (s) => !s || s.ammo + s.reserve <= 0;
        if (dry(st1) && dry(st2) && (this.mode === 'tdm' || this.phase === PHASE.freeze)) {
          e._lastRebuy = this.time;
          this.botBuy(e);
        }
      }
      // 投掷物
      this.updateThrowables(e, dt);
      // 炸弹交互
      if (e.alive && e.wish.use) this.updateBombInteraction(e, dt);
      else if (this.bomb.planted && this.bomb.defuser === e) {
        this.bomb.defuser = null; this.bomb.defuseProgress = 0;
      }
    }

    GRENADES.update(dt, ctx);

    // 效果
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.t += dt;
      if (fx.t > (fx.life || 0.35)) this.effects.splice(i, 1);
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt;
      if (tr.t > 0.07) this.tracers.splice(i, 1);
    }
    for (let i = this.killFeed.length - 1; i >= 0; i--) {
      this.killFeed[i].age += dt;
      if (this.killFeed[i].age > 5) this.killFeed.splice(i, 1);   // 5 秒后消失
    }

    // 胜负判定
    if (this.mode === 'tdm') {
      this.updateRespawn();
      this.checkTDMWin();
    } else if (this.phase === PHASE.live) this.checkWinConditions();
  };

  Match.prototype.applyLocalInput = function (e, input) {
    // 购买阶段（freeze time）：CS 规则是双方原地冻结，可以转头、买枪、切枪，
    // 但**不能移动/跳跃/蹲下/开火**。早期版本无条件写入 wish，
    // 导致玩家在购买时间就能跑出出生点（实测 1 秒跑 5.89m）。
    const frozen = this.mode !== 'tdm' && this.phase === PHASE.freeze;
    e.wish.f = frozen ? 0 : input.f;
    e.wish.r = frozen ? 0 : input.r;
    e.wish.jump = frozen ? false : input.jump;
    e.wish.crouch = frozen ? false : input.crouch;
    e.wish.walk = frozen ? false : input.walk;
    e.wish.fire = frozen ? false : input.fire;
    e.wish.use = frozen ? false : input.use;
    e.firePressed = frozen ? false : !!input.firePressed;
    // 视角始终允许转动（CS 的 freeze time 可以转头观察）
    e.yaw = input.yaw; e.pitch = input.pitch;
    if (frozen) { e.vel[0] = 0; e.vel[2] = 0; }   // 冻结时清掉残留速度
  };

  /* ---------------- 战斗 ---------------- */
  Match.prototype.currentSpread = function (e) {
    const w = e.weapon();
    // 开镜的狙击枪：站着不动时散布归零 —— 子弹严格沿准星中心飞行，
    // 也就是「瞄哪打哪」，这是玩家对开镜狙击的核心预期。
    if (e.scoped && w && w.scope) {
      const still = e.onGround && e.speed() < 0.45;
      if (still) return 0;
      // 移动中开镜：精度仍然大幅优于腰射，但不是绝对精准
      return (w.spread || 0.5) * 0.28;
    }
    let s = w ? w.spread : 1;
    if (e.speed() > 0.8) s *= 1 + Math.min(1.6, e.speed() / 3.2);
    if (!e.onGround) s *= 2.2;
    if (e.crouching) s *= 0.72;
    if (e.walking) s *= 0.82;
    s += e.spread;
    return s;
  };

  Match.prototype.aimDir = function (e) {
    const yaw = e.yaw + (e.isBot ? 0 : e.recoilYaw);
    const pitch = e.pitch + (e.isBot ? 0 : e.recoilPitch);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return [Math.sin(yaw) * cp, sp, -Math.cos(yaw) * cp];
  };

  Match.prototype.fire = function (e) {
    if (!e.canFire()) return false;
    const w = e.weapon();
    const st = e.weaponState();
    st.ammo--;
    // 开镜狙击开火后**保持开镜**（CS 的 AWP 就是这样：拉栓期间仍然贴着镜）；
    // 只有换枪 / 换弹 / 主动右键才退出开镜。
    if (e.scoped && w.cls === 'sniper') e.fireTimer = 0.95;
    else e.fireTimer = WEAPONS.interval(w);
    e.shotsFired++;
    this.stats.shotsFired++;
    e.lastFireVisual = this.time;
    // 视觉后坐：占位 0~1，由 Entity.update 按时间衰减
    e.vmKick = 1;
    e.vmKickYaw = (Math.random() - 0.5) * 2;
    // 匕首挥击动画
    if (w.cls === 'melee') {
      e.meleeSwingTotal = 0.38;
      e.meleeSwing = e.meleeSwingTotal;
    }

    // 弹道在"当前后坐力"下计算，开火后才叠加新的后坐力（与 CS 一致：第一枪精准，后续上跳）
    const eye = e.eyePos();
    const base = this.aimDir(e);
    const spreadDeg = this.currentSpread(e);
    const pellets = w.pellets || 1;
    let anyHit = false, hitEnt = null, hitPart = null;

    // 近战武器走独立的「扇形挥击」判定：
    // ⚠️ 早期版本近战也用 traceShot（一条细射线），导致必须精确瞄准敌人中心才打得到，
    //    稍微偏一点就挥空 —— 体感上就是「匕首没用」。
    //    现在改成：距离 ≤ 2.3m 且与视线夹角 ≤ 60° 的敌人都能被打到。
    if (w.cls === 'melee') {
      const res = this.traceMelee(e, eye, base);
      if (res) {
        anyHit = true;
        hitEnt = res.ent; hitPart = res.part;
        let dmg = WEAPONS.damage(w, res.part, false, res.ent.helmet);
        // 背后刺杀伤害更高
        const dot = res.ent.forward()[0] * -base[0] + res.ent.forward()[2] * -base[2];
        dmg = Math.round(dmg * (dot > 0.4 ? 2.2 : 1.0));
        // 近战不受距离衰减（90 米的衰减公式对 2 米内无意义）
        this.applyDamage(res.ent, dmg, res.part, e, w);
        const hp = [res.ent.pos[0], res.ent.pos[1] + 1.0, res.ent.pos[2]];
        this.effects.push({ type: 'blood', pos: hp.slice(), t: 0, life: 0.4, normal: null });
      } else {
        this.emit('sfx', { name: 'impact', pos: eye });
      }
    } else {
      const maxRange = 300;
      for (let p = 0; p < pellets; p++) {
        const dir = this.coneDir(base, spreadDeg);
        const res = this.traceShot(eye, dir, maxRange, e);
        // 曳光
        this.tracers.push({
          from: [eye[0] + dir[0] * 0.4, eye[1] + dir[1] * 0.4 - 0.1, eye[2] + dir[2] * 0.4],
          to: res.point, t: 0
        });
        if (res.type === 'entity') {
          anyHit = true;
          hitEnt = res.ent; hitPart = res.part;
          let dmg = WEAPONS.damage(w, res.part, false, res.ent.helmet);
          // 距离衰减
          const fall = Math.max(0.55, 1 - res.dist / 90);
          dmg = Math.round(dmg * fall);
          this.applyDamage(res.ent, dmg, res.part, e, w);
          this.effects.push({ type: 'blood', pos: res.point.slice(), t: 0, life: 0.4, normal: res.normal });
        } else if (res.point) {
          // 弹痕：几何体按表面法线朝向（见 main.js 的贴花绘制）
          this.effects.push({
            type: 'hole', pos: res.point.slice(), t: 0, life: 26,
            normal: (res.normal || [0, 1, 0]).slice(), size: 0.13
          });
          // 命中瞬间的灰尘/碎屑飞溅（短促，提升打击感）
          this.effects.push({
            type: 'impactfx', pos: res.point.slice(), t: 0, life: 0.32,
            normal: (res.normal || [0, 1, 0]).slice()
          });
          this.emit('sfx', { name: 'impact', pos: res.point });
        }
      }
    }
    if (anyHit) this.stats.shotsHit++;

    // 后坐力（影响后续射击与视角）
    // ⚠️ 不能无限累加：早期版本 recoilPitch 每发 +1.75 而只靠 damp 衰减，
    //    连续扫射会累积到 900°+ 完全失控。改成「连发曲线 + 硬上限」：
    //    第 N 发的抬枪量随连发序号递增但增速递减，累加值封顶在 RECOIL_PITCH_MAX。
    const rec = e.isBot ? 0.35 : 1.0;
    // 同一连发（间隔 < 0.35s）序号递增，否则重新开始
    if (this.time - e.recoilLastShot > 0.35) e.recoilIndex = 0;
    e.recoilLastShot = this.time;
    e.recoilIndex++;
    // 曲线：第1发 0.30×，第2发 0.52×，第3发 0.68×，之后每发 +0.16× 递减到 0.10×
    // 系数刻意做得平缓 —— 让不同枪型（手枪/步枪/狙击枪）能拉开手感差异，
    // 而不是全部撞到同一个上限。
    const idx = e.recoilIndex;
    const curve = idx === 1 ? 0.30
      : idx === 2 ? 0.52
        : idx === 3 ? 0.68
          : Math.max(0.10, 0.84 - (idx - 3) * 0.16);
    e.recoilPitch = Math.min(RECOIL_PITCH_MAX, e.recoilPitch + w.recoilV * 0.052 * curve * rec);
    e.recoilYaw = Math.max(-RECOIL_YAW_MAX, Math.min(RECOIL_YAW_MAX,
      e.recoilYaw + (Math.random() - 0.5) * w.recoilH * 0.14 * rec));
    e.spread = Math.min(SPREAD_MAX, e.spread + w.recoilH * 0.11 * rec);

    this.emit('sfx', { name: 'shot', weapon: w, pos: e.pos, local: e === this.local });
    return true;
  };

  Match.prototype.coneDir = function (dir, deg) {
    if (!deg) return dir.slice();
    const rad = deg * M.DEG;
    // 构造正交基
    const up = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const rx = dir[1] * up[2] - dir[2] * up[1];
    const ry = dir[2] * up[0] - dir[0] * up[2];
    const rz = dir[0] * up[1] - dir[1] * up[0];
    const rl = Math.hypot(rx, ry, rz) || 1;
    const r = [rx / rl, ry / rl, rz / rl];
    const u = [
      r[1] * dir[2] - r[2] * dir[1],
      r[2] * dir[0] - r[0] * dir[2],
      r[0] * dir[1] - r[1] * dir[0]
    ];
    const a = Math.random() * Math.PI * 2;
    const r2 = Math.sqrt(Math.random()) * Math.tan(rad);
    const x = Math.cos(a) * r2, y = Math.sin(a) * r2;
    return [
      dir[0] + r[0] * x + u[0] * y,
      dir[1] + r[1] * x + u[1] * y,
      dir[2] + r[2] * x + u[2] * y
    ];
  };

  Match.prototype.traceShot = function (eye, dir, maxDist, ignore) {
    const wh = COL.raycast(eye, dir, maxDist);
    let best = { type: 'world', dist: wh.hit ? wh.dist : maxDist, point: null, normal: null };
    if (wh.hit) { best.point = wh.point.slice(); best.normal = wh.normal.slice(); }
    for (const o of this.entities) {
      if (!o.alive) continue;
      if (ignore && o === ignore) continue;      // 不命中自己
      if (!this.friendlyFire && o.team === (ignore ? ignore.team : null)) continue;   // 不伤害队友
      const hbs = o.hitboxes();
      for (const hb of hbs) {
        const t = M.rayAABB(eye, dir, hb.min, hb.max);
        if (t > 0.01 && t < best.dist) {
          best = {
            type: 'entity', ent: o, part: hb.part, dist: t,
            point: [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t],
            normal: null
          };
        }
      }
    }
    if (!best.point) {
      best.point = [eye[0] + dir[0] * best.dist, eye[1] + dir[1] * best.dist, eye[2] + dir[2] * best.dist];
    }
    return best;
  };

  /**
   * 近战扇形挥击判定
   * 命中条件（水平面判定，更符合挥刀的直觉）：
   *   - 水平距离 ≤ 2.3m
   *   - 与视线方向的水平夹角 ≤ 75°
   *   - 垂直高度差 ≤ 1.6m（够得着上下，但不会砍到天花板上的东西）
   * 返回 {ent, part, dist} 或 null
   */
  Match.prototype.traceMelee = function (e, eye, dir) {
    const RANGE = 2.3;                              // 最大挥击距离（米）
    const ARC = Math.cos(75 * Math.PI / 180);       // 75° 扇形半角
    let best = null;
    for (const o of this.entities) {
      if (!o.alive) continue;
      if (o === e) continue;                                  // 不打自己
      if (!this.friendlyFire && o.team === e.team) continue;  // 不打队友
      const cx = o.pos[0], cy = o.pos[1] + 1.0, cz = o.pos[2];
      const dx = cx - eye[0], dy = cy - eye[1], dz = cz - eye[2];
      // 水平距离
      const distH = Math.hypot(dx, dz);
      if (distH > RANGE) continue;
      // 垂直高度差
      if (Math.abs(dy) > 1.6) continue;
      // 水平夹角（视线在水平面上的投影）
      const lenH = distH || 1e-6;
      const cosA = (dx * dir[0] + dz * dir[2]) / lenH;
      if (cosA < ARC) continue;
      const dist = Math.hypot(distH, dy);
      // 命中部位：按目标高度落在哪个命中盒
      let part = 'chest';
      for (const hb of o.hitboxes()) {
        if (cy >= hb.min[1] && cy <= hb.max[1]) { part = hb.part; break; }
      }
      if (!best || dist < best.dist) best = { ent: o, part: part, dist: dist };
    }
    return best;
  };

  Match.prototype.applyDamage = function (target, dmg, part, attacker, weapon) {
    if (!target.alive) return;
    if (!this.friendlyFire && attacker && attacker.team === target.team) return;  // 关闭友军伤害
    const before = target.health;
    target.applyDamage(dmg, part, attacker, this);
    const dealt = before - target.health;
    if (attacker && attacker !== target) {
      attacker.score += Math.round(dealt);
      // 命中反馈：每次打中都要有 hitmarker（打不杀人也要有），否则玩家不知道有没有打中
      this.emit('hit', {
        attacker: attacker, target: target, part: part,
        dmg: Math.round(dealt), head: part === 'head', killed: !target.alive
      });
    }
    this.emit('sfx', { name: 'hurt', pos: target.pos, local: target === this.local });
    // 受击反馈：本地玩家被打中时发事件（红屏渐晕 + 镜头抖动）
    if (target === this.local) {
      this.emit('hurt', { target: target, attacker: attacker, dmg: Math.round(dealt), part: part });
    }
    if (!target.alive) this.onKill(target, attacker, part, weapon);
  };

  Match.prototype.onKill = function (victim, attacker, part, weapon) {
    const w = weapon || (attacker && attacker.weapon());
    // 击杀奖励
    if (attacker && attacker !== victim) {
      const reward = w ? WEAPONS.killReward(w) : 300;
      this.addMoney(attacker, reward);
      attacker.kills++;
      // 团队竞技：队伍击杀数累加
      if (this.mode === 'tdm') {
        this.score[attacker.team]++;
        // 立刻判定：不能等到下一帧 update，否则「达到杀敌数」会有明显延迟
        this.checkTDMWin();
      }
      // 助攻
      for (const [id, dmg] of victim.damagedBy) {
        if (id === attacker.id) continue;
        const helper = this.entities.find(e => e.id === id);
        if (helper && helper.team === attacker.team) {
          helper.assists++; this.addMoney(helper, 100);
        }
      }
    }
    victim.deaths++;
    // 掉落武器
    victim.weapons = {};
    victim.weapons[3] = { id: 'knife', ammo: 0, reserve: 0 };
    victim.keepLoadout = false;
    if (victim.hasBomb) {
      victim.hasBomb = false;
      if (this.bomb.carrier === victim) {
        this.bomb.carrier = null;
        this.bomb.dropped = true;
        this.bomb.pos = [victim.pos[0], 0.2, victim.pos[2]];
      }
    }
    this._kfSeq = (this._kfSeq || 0) + 1;
    this.killFeed.push({
      id: this._kfSeq,                     // 唯一 id：HUD 用它判断"哪条是新的"
      killer: attacker ? attacker.name : null,
      killerTeam: attacker ? attacker.team : null,
      victim: victim.name, victimTeam: victim.team,
      weapon: w ? w.short : '炸弹',
      headshot: part === 'head',
      age: 0
    });
    // 只保留最近 8 条，避免长时间对局无限增长
    if (this.killFeed.length > 8) this.killFeed.splice(0, this.killFeed.length - 8);
    this.emit('sfx', { name: 'death', pos: victim.pos });
    this.emit('kill', { victim, attacker, part, weapon: w });
  };

  /* ---------------- 投掷物 ---------------- */
  Match.prototype.updateThrowables = function (e, dt) {
    if (!e.alive) return;
    if (e.wish.throwGrenade && e.grenadeCooldown <= 0) {
      const names = { 4: 'he', 5: 'smoke', 6: 'flash' };
      // 优先投当前切到的手雷（4/5/6），否则回退到第一颗有存货的
      let type = 0;
      if (e.slot >= 4 && e.slot <= 6 && (e.grenades[names[e.slot]] || 0) > 0) type = e.slot;
      else type = e.grenadeSlot();
      if (type) {
        const wname = names[type];
        if (e.grenades[wname] > 0) {
          e.grenades[wname]--;
          const dir = this.aimDir(e);
          GRENADES.throw(e, wname, e.eyePos(), dir, 18);
          e.grenadeCooldown = 0.75;
          // 投掷动画（后收 → 前送 → 出手）
          e.throwAnimTotal = 0.5;
          e.throwAnim = e.throwAnimTotal;
          this.emit('sfx', { name: 'throw' });
        }
      }
      // ⚠️ 无论投没投成功都要清意图：否则没存货时 wish 会一直是 true，
      //    之后一买到手雷就立刻自动飞出去
      e.wish.throwGrenade = false;
    }
  };

  /* ---------------- 炸弹 ---------------- */
  Match.prototype.updateBombInteraction = function (e, dt) {
    if (this.mode === 'tdm') return;   // 团队竞技没有炸弹
    // 安放
    if (e.team === 'T' && e.hasBomb) {
      const site = this.siteAt(e.pos);
      if (site && e.onGround) {
        this.bomb.plantProgress += dt;
        this.bomb.planter = e;
        if (this.bomb.plantProgress >= 3.2) {
          this.bomb.planted = true;
          this.bomb.pos = [e.pos[0], e.pos[1] + 0.1, e.pos[2]];
          this.bomb.timer = 40;
          this.bomb.carrier = null;
          e.hasBomb = false;
          this.emit('banner', { title: 'C4 已安放', sub: '炸弹倒计时 40 秒', dur: 3, color: '#ff7a45' });
          this.emit('sfx', { name: 'plant' });
          this.emit('bombplanted', this.bomb);
        }
      }
    }
    // 拆除
    if (this.bomb.planted && e.team === 'CT' && !this.bomb.exploded) {
      const d = M.v3dist(e.pos, this.bomb.pos);
      if (d < 1.7 && e.onGround) {
        if (this.bomb.defuser !== e) { this.bomb.defuser = e; this.bomb.defuseProgress = 0; }
        this.bomb.defuseProgress += dt;
        const need = e.hasDefuse ? 5 : 10;
        if (this.bomb.defuseProgress >= need) {
          this.bomb.defused = true;
          this.emit('sfx', { name: 'defuse' });
          this.endRound('CT', '炸弹已被拆除');
        }
      } else if (this.bomb.defuser === e) {
        this.bomb.defuser = null; this.bomb.defuseProgress = 0;
      }
    }
  };

  Match.prototype.siteAt = function (pos) {
    for (const s of this.map.sites) {
      const d = Math.hypot(pos[0] - s.pos[0], pos[2] - s.pos[2]);
      if (d <= s.radius) return s;
    }
    return null;
  };

  /**
   * C4 爆炸：范围内人员直接被炸死（CS 规则），并产生爆炸特效
   */
  Match.prototype.explodeBomb = function () {
    const pos = this.bomb.pos || [0, 0, 0];
    const RADIUS = 13.0;      // 杀伤半径（米）
    const planter = this.bomb.planter || null;
    this.emit('sfx', { name: 'explosion', pos: pos });
    for (const e of this.entities) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos[0] - pos[0], e.pos[1] - pos[1], e.pos[2] - pos[2]);
      if (d > RADIUS) continue;
      // C4 爆炸无视友伤开关，范围内一律炸死（与 CS 一致）
      e.health = 0;
      e.alive = false;
      e.deaths++;
      e.deadTime = 0;
      e.vel[0] = e.vel[2] = 0;
      if (planter && planter.team !== e.team) {
        // 敌方算击杀（安放者拿人头）
        this.onKill(e, planter, 'chest', null);
      } else {
        // 自家算自杀，不给击杀奖励
        this._kfSeq = (this._kfSeq || 0) + 1;
        this.killFeed.push({
          id: this._kfSeq,
          killer: null, killerTeam: null, victim: e.name, victimTeam: e.team,
          weapon: 'C4', headshot: false, age: 0
        });
        if (e.hasBomb) { e.hasBomb = false; }
      }
    }
    this.effects.push({ type: 'explosion', pos: [pos[0], pos[1] + 0.6, pos[2]], t: 0, life: 0.9, big: true });
  };

  /* ---------------- 胜负判定 ---------------- */
  Match.prototype.checkWinConditions = function () {
    const aliveT = this.teams.T.filter(e => e.alive);
    const aliveCT = this.teams.CT.filter(e => e.alive);
    if (this.bomb.exploded) return;
    if (this.bomb.defused) return;
    // ⚠️ 这里不能因为「双方都全灭」就提前 return ——
    //    未安放时同归于尽必须判 CT 胜，否则对局会永久僵住。
    if (this.bomb.planted) {
      // ⚠️ CS 核心规则：**C4 一旦安放，T 方全灭不等于 CT 获胜。**
      //    炸弹还在倒计时，CT 必须真正把它拆掉才算赢；若炸了则 T 胜
      //    （哪怕 T 一个人都不剩）。
      //    早期版本写了 `if (!aliveT.length) endRound('CT')` ——
      //    于是 T 刚下完包就被团灭时 CT 立刻获胜，玩家根本没机会去拆包。
      if (!aliveCT.length) this.endRound('T', 'CT 方全部阵亡 · 无人拆弹');
      // T 全灭但炸弹已安放：什么都不做，交给 C4 倒计时（爆炸=T 胜，拆掉=CT 胜）
      return;
    }
    // 未安放：双方全灭 → T 没完成目标，判 CT 胜（不能 return，否则对局永久僵住）
    if (!aliveT.length && !aliveCT.length) {
      this.endRound('CT', '双方全部阵亡 · T 未能完成目标');
      return;
    }
    if (!aliveCT.length) this.endRound('T', 'CT 方全部阵亡');
    else if (!aliveT.length) this.endRound('CT', 'T 方全部阵亡');
  };

  /* ---------------- Bot 购买策略 ---------------- */
  Match.prototype.botBuy = function (e) {
    // 团队竞技随时可以买枪（购枪时间无限）
    if (this.mode !== 'tdm' && this.phase !== PHASE.freeze) return;
    if (!e.alive) return;
    // ⚠️ 不能在这里缓存 money —— 购买后金钱会变，缓存会导致判定与实际余额脱节
    const moneyOf = () => this.moneyOf(e);
    const buy = (id) => {
      const w = WEAPONS.get(id);
      if (!w || moneyOf() < w.price) return false;
      this.spendMoney(e, w.price);
      if (w.cls === 'grenade') { e.grenades[w.id] = (e.grenades[w.id] || 0) + 1; return true; }
      const slot = w.slot;
      if (e.weapons[slot]) e.weapons[slot].reserve += w.reserve;
      else e.weapons[slot] = { id: w.id, ammo: w.mag, reserve: w.reserve, mods: global.MODS ? MODS.getLoadout(w.id) : null };
      if (slot === 1 || slot === 2) e.slot = slot;
      return true;
    };
    const buyGear = (id) => {
      const g = WEAPONS.gear(id);
      if (!g || moneyOf() < g.price) return false;
      this.spendMoney(e, g.price);
      if (g.armor) { e.armor = g.armor; e.helmet = !!g.helmet; }
      if (g.defuse) e.hasDefuse = true;
      return true;
    };

    // ⚠️ 判定「有没有主武器」不能只看槽位是否存在：
    //    弹匣和备弹都打光的旧枪仍然占着 slot 1，会导致 Bot 永远不再买枪，
    //    一路握着匕首在远处挥空（用户看到的就是「拿的还是匕首」）。
    const drySlot = (sl) => {
      const st = e.weapons[sl];
      return !st || (st.ammo + st.reserve) <= 0;
    };

    // 主武器
    if (drySlot(1)) {
      if (e.weapons[1]) delete e.weapons[1];      // 打空的旧枪直接丢掉
      if (moneyOf() >= 3100) buy(e.team === 'CT' ? 'm4' : 'ak47');
      else if (moneyOf() >= 2700) buy('ak47');
      else if (moneyOf() >= 1800) buy('galil');
      else if (moneyOf() >= 1250) buy('mp9');
    }
    // 手枪
    if (drySlot(2)) {
      if (e.weapons[2]) delete e.weapons[2];
      buy(e.team === 'CT' ? 'usp' : 'glock');
    }
    // 护甲
    if (e.armor <= 0) {
      if (moneyOf() >= 1000) buyGear('kevlar_helmet');
      else if (moneyOf() >= 650) buyGear('kevlar');
    }
    // 拆弹器
    if (e.team === 'CT' && !e.hasDefuse && moneyOf() >= 400) buyGear('defuse');
    // 手雷（受每类上限与总数 4 限制，不能无限囤）
    const cap = WEAPONS.GRENADE_CAP || { he: 1, smoke: 1, flash: 2, total: 4 };
    const gTotal = () => (e.grenades.he || 0) + (e.grenades.smoke || 0) + (e.grenades.flash || 0);
    const canTake = (t) => (e.grenades[t] || 0) < (cap[t] || 1) && gTotal() < (cap.total || 4);
    if (moneyOf() >= 600 && canTake('he')) { buy('he'); buy('smoke'); }
    // 买完统一切到最有利的武器（主武器 > 手枪 > 刀）
    e.selectBestWeapon();
  };

  global.Match = Match;
})(window);
