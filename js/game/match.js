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

  /* ---------------- 提示文案：按当前输入方式选词 ----------------
   * 触屏玩家没有键盘，横幅里写「按 B / 按 7」会直接看不懂。
   * 调用时机在运行时（不是模块加载时），所以玩家中途在设置里切换操作方式也能立刻生效。
   */
  function hint(desktop, touch) {
    try {
      if (global.App && global.App.mobile) return touch;
    } catch (err) { /* 无头测试环境没有 App */ }
    return desktop;
  }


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

  /* ---------------- C4 计时（秒） ---------------- */
  const PLANT_TIME = 3.2;             // 安放耗时
  const DEFUSE_TIME = 10;             // 空手拆除耗时
  const DEFUSE_TIME_KIT = 5;          // 带拆弹器拆除耗时
  const BOMB_FUSE = 30;               // 安放后引爆倒计时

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
    // 地上的枪（按 G 丢弃 / 被击杀时掉出来的主武器），走过即捡
    this.groundItems = [];
    this.killFeed = [];
    this.events = [];
    this.friendlyFire = !!opts.friendlyFire;     // 友军伤害（默认关闭）
    this.time = 0;
    this.lifts = [];                              // 动态平台（塔楼电梯），见 initLifts
    this.roundTimeLimit = 115;
    this.buyTime = 15;
    this.listeners = {};
    this.spectateTarget = null;
    this.stats = { shotsFired: 0, shotsHit: 0 };
    // 两个阵营各一份区域安全度矩阵 + 共享情报（见下方 TeamIntel）
    this.initIntel();
  }

  // 便捷访问
  Object.defineProperty(Match.prototype, 'bombPlanted', { get: function () { return this.bomb.planted; } });
  Object.defineProperty(Match.prototype, 'bombPos', { get: function () { return this.bomb.pos; } });

  Match.PHASE = PHASE;
  Match.PLANT_TIME = PLANT_TIME;     // 供 HUD 算安放进度百分比
  Match.BOMB_FUSE = BOMB_FUSE;       // 供 HUD / 诊断脚本读取引爆倒计时（30s）

  /* ---------------- 曳光弹：随机白色弹道 ----------------
   * 逻辑层只给每发子弹打标记，是否高亮由 main.js 根据「当前第一人称镜头
   * 挂在谁身上」决定：自己活着时看自己的子弹，阵亡观战时看被观战队友的。
   * 其余子弹保留原来的橙黄短曳光，仍能分辨敌方火力方向。
   */
  const TRACER_CHANCE = 0.38;        // 每发变成白色曳光的概率
  const TRACER_LIFE = 0.26;          // 白色曳光停留秒数（普通 = 0.07）
  const TRACER_MAX_LEN = 60;         // 打空时线段上限（米），别画出 300m 长线
  const TRACER_LIFE_NORMAL = 0.07;
  Match.TRACER_CHANCE = TRACER_CHANCE;
  Match.TRACER_LIFE = TRACER_LIFE;
  Match.TRACER_MAX_LEN = TRACER_MAX_LEN;
  Match.TRACER_LIFE_NORMAL = TRACER_LIFE_NORMAL;

  /** 这条曳光是否要显示成白色弹道：必须确实是当前第一人称人物射出的那发。
   *  敌人的子弹即使抽中了白色标记也仍画作普通火光；C4 俯视 / 自由视角
   *  （fpOwner = null）时不显示白色弹道。 */
  Match.isFirstPersonTracer = function (tr, fpOwner) {
    return !!(tr && tr.white && fpOwner && tr.owner === fpOwner);
  };

  /* ---------------- 存活人物之间的碰撞体 ----------------
   * 半径与 Entity.PHYS.radius 一致；尸体完全不参与（既不挡人也不被推）。
   */
  const BODY_R = 0.42;
  const BODY_MIN_DIST = BODY_R * 2;  // 0.84m：两个活人圆心最小间距
  Match.BODY_MIN_DIST = BODY_MIN_DIST;

  /* ---------------- 区域安全度矩阵 / 队伍共享情报 ----------------
   * 每张地图按 6m 网格切成区域，每个阵营各持一份矩阵：
   *   safe[i]   : 0~1 战斗安全度，未知区域 = 0.5，队友存活 / 无敌情 → 升高
   *   hazard[i] : 0~1 环境危险（临近引爆的 C4 爆炸半径）
   * 矩阵每 0.25s 动态刷新：危险随时间衰减回中性、队友所在区域升高、
   * 枪声 / 目击敌人 / 队友阵亡把对应格子压低。
   * 队内共享的是「事件快照」（听得见的枪声、亲眼看见的敌人、队友倒下的位置），
   * 绝不读取敌人实时坐标 —— 否则又变成决策级透视。
   */
  const SAFETY_CELL = 6;          // 区域网格边长（米）
  const SAFETY_NEUTRAL = 0.50;    // 未知区域的安全度
  const SAFETY_CAP = 0.95;
  const SAFETY_FLOOR = 0.05;
  const SAFETY_DECAY_TAU = 9;     // 危险信息衰减时间常数（秒）
  const SAFETY_TICK = 0.25;       // 矩阵刷新间隔（秒）
  const INTEL_TTL = 8;            // 情报有效期
  const INTEL_GUNFIRE_TTL = 7.5;  // 枪声吸引有效期
  const SAFE_AREA_MIN = 0.56;     // 「安全度较高」的判定阈值
  const EVAC_WINDOW_MAX = 10;     // C4 倒计时进入 10 秒开始考虑撤离
  const EVAC_WINDOW_MIN = 5;      // 每个 CT 在 5~10 秒之间错峰开始撤
  const BOMB_BLAST_RADIUS = 13;   // C4 杀伤半径（与 explodeBomb 一致）
  const BOMB_EVAC_RADIUS = BOMB_BLAST_RADIUS + 3;
  const DWELL_LIMIT = 8;          // 同一区域最长逗留（秒）

  Match.SAFETY_CELL = SAFETY_CELL;
  Match.SAFETY_NEUTRAL = SAFETY_NEUTRAL;
  Match.SAFETY_CAP = SAFETY_CAP;
  Match.SAFETY_FLOOR = SAFETY_FLOOR;
  Match.SAFE_AREA_MIN = SAFE_AREA_MIN;
  Match.EVAC_WINDOW_MAX = EVAC_WINDOW_MAX;
  Match.EVAC_WINDOW_MIN = EVAC_WINDOW_MIN;
  Match.BOMB_BLAST_RADIUS = BOMB_BLAST_RADIUS;
  Match.BOMB_EVAC_RADIUS = BOMB_EVAC_RADIUS;
  Match.DWELL_LIMIT = DWELL_LIMIT;
  Match.INTEL_GUNFIRE_TTL = INTEL_GUNFIRE_TTL;

  function clampSafe(v) { return Math.max(SAFETY_FLOOR, Math.min(SAFETY_CAP, v)); }

  function TeamIntel(match, team) {
    this.match = match;
    this.team = team;
    this.cell = SAFETY_CELL;
    this.minX = 0; this.minZ = 0;
    this.cols = 0; this.rows = 0;
    this.safe = new Float32Array(0);
    this.hazard = new Float32Array(0);
    this.reports = [];
    this.build(match && match.map);
  }

  /** 从地图的碰撞盒 / 路点 / 出生点 / 包点推导网格边界 */
  TeamIntel.prototype.build = function (map) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const add = (x, z) => {
      if (!isFinite(x) || !isFinite(z)) return;
      x = Math.max(-120, Math.min(120, x)); z = Math.max(-120, Math.min(120, z));
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    };
    if (map) {
      for (const b of (map.boxes || [])) {
        if (!b || !b.p || !b.s) continue;
        add(b.p[0] - b.s[0] / 2, b.p[2] - b.s[2] / 2);
        add(b.p[0] + b.s[0] / 2, b.p[2] + b.s[2] / 2);
      }
      for (const w of (map.waypoints || [])) add(w[0], w.length >= 3 ? w[2] : w[1]);
      const sp = map.spawns || {};
      for (const t of ['T', 'CT']) for (const s of (sp[t] || [])) add(s[0], s[1]);
      for (const s of (map.sites || [])) if (s && s.pos) add(s.pos[0], s.pos[2]);
    }
    if (!isFinite(minX) || !isFinite(maxX)) { minX = -40; maxX = 40; minZ = -40; maxZ = 40; }
    const pad = this.cell * 2;
    this.minX = minX - pad; this.minZ = minZ - pad;
    this.cols = Math.max(1, Math.ceil((maxX - minX + pad * 2) / this.cell));
    this.rows = Math.max(1, Math.ceil((maxZ - minZ + pad * 2) / this.cell));
    const n = this.cols * this.rows;
    this.safe = new Float32Array(n); this.safe.fill(SAFETY_NEUTRAL);
    this.hazard = new Float32Array(n);
    this.reports = [];
  };

  TeamIntel.prototype.idxAt = function (pos) {
    if (!pos) return -1;
    const cx = Math.floor((pos[0] - this.minX) / this.cell);
    const cz = Math.floor((pos[2] - this.minZ) / this.cell);
    if (cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) return -1;
    return cz * this.cols + cx;
  };
  TeamIntel.prototype.cellCenter = function (i) {
    return [this.minX + (i % this.cols + 0.5) * this.cell,
            0,
            this.minZ + (Math.floor(i / this.cols) + 0.5) * this.cell];
  };
  TeamIntel.prototype.safetyAt = function (pos) {
    const i = this.idxAt(pos);
    return i < 0 ? SAFETY_NEUTRAL : this.safe[i];
  };
  TeamIntel.prototype.hazardAt = function (pos) {
    const i = this.idxAt(pos);
    return i < 0 ? 0 : this.hazard[i];
  };
  /** 遍历圆形范围内的格子，fn(idx, weight) */
  TeamIntel.prototype.eachIn = function (pos, radius, fn) {
    if (!pos || radius <= 0 || !this.cols) return;
    const c0 = Math.max(0, Math.floor((pos[0] - radius - this.minX) / this.cell));
    const c1 = Math.min(this.cols - 1, Math.floor((pos[0] + radius - this.minX) / this.cell));
    const r0 = Math.max(0, Math.floor((pos[2] - radius - this.minZ) / this.cell));
    const r1 = Math.min(this.rows - 1, Math.floor((pos[2] + radius - this.minZ) / this.cell));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        const p = this.cellCenter(i);
        const d = Math.hypot(p[0] - pos[0], p[2] - pos[2]);
        if (d > radius) continue;
        fn(i, 1 - d / radius);
      }
    }
  };
  TeamIntel.prototype.applyDanger = function (pos, amount, radius) {
    this.eachIn(pos, radius, (i, w) => { this.safe[i] = clampSafe(this.safe[i] - amount * w); });
  };
  TeamIntel.prototype.applyPresence = function (pos, radius, k) {
    this.eachIn(pos, radius, (i, w) => {
      this.safe[i] = clampSafe(this.safe[i] + (0.90 - this.safe[i]) * k * w);
    });
  };
  TeamIntel.prototype.applyHazard = function (pos, radius, strength) {
    this.eachIn(pos, radius, (i, w) => {
      const v = strength * (0.35 + 0.65 * w);
      if (v > this.hazard[i]) this.hazard[i] = Math.min(1, v);
    });
  };
  /** 一片区域的整体安全度：平均值与最差格子各占一半，避免单点拉高整体 */
  TeamIntel.prototype.areaSafety = function (pos, radius) {
    let sum = 0, min = 1, n = 0;
    this.eachIn(pos, radius || 9, (i) => {
      sum += this.safe[i]; if (this.safe[i] < min) min = this.safe[i]; n++;
    });
    return n ? (sum / n) * 0.6 + min * 0.4 : SAFETY_NEUTRAL;
  };
  /** 附近是否有「敌情报告」：有就不该把这片区域算成安全 */
  TeamIntel.prototype.enemyNear = function (pos, radius, now) {
    for (const r of this.reports) {
      if (now - r.t > INTEL_TTL) continue;
      if (r.kind === 'gunfire' && r.src === this.team) continue;
      if (Math.hypot(r.pos[0] - pos[0], r.pos[2] - pos[2]) <= radius) return true;
    }
    return false;
  };
  /** 队内共享一条情报；同类近距离枪声聚合成一处「交火」（连发越多越吸引人） */
  TeamIntel.prototype.report = function (rep) {
    const now = this.match ? this.match.time : (rep.t || 0);
    rep.t = rep.t != null ? rep.t : now;
    rep.pos = [rep.pos[0] || 0, rep.pos[1] || 0, rep.pos[2] || 0];
    if (rep.kind === 'gunfire' && rep.shots == null) rep.shots = 1;
    if (rep.kind === 'gunfire') {
      for (const old of this.reports) {
        if (old.kind !== 'gunfire' || old.src !== rep.src) continue;
        if (rep.t - old.t > 1.5) continue;
        if (Math.hypot(old.pos[0] - rep.pos[0], old.pos[2] - rep.pos[2]) > 6) continue;
        old.t = rep.t;
        old.shots = Math.min(9, (old.shots || 1) + (rep.shots || 1));
        // ⚠️ 只有敌方枪声才算危险：友军聚合连发时不能把自家矩阵也压低，
        //    否则「自己人开火 = 自己人所在区域变危险」，撤离判定会被误关掉。
        if (rep.src !== this.team) this.applyDanger(old.pos, 0.05, 8);
        return old;
      }
    }
    this.reports.push(rep);
    if (this.reports.length > 48) this.reports.splice(0, this.reports.length - 48);
    if (rep.kind === 'gunfire' && rep.src !== this.team) this.applyDanger(rep.pos, 0.24, 8);
    else if (rep.kind === 'enemy') this.applyDanger(rep.pos, 0.30, 7.5);
    else if (rep.kind === 'death') this.applyDanger(rep.pos, 0.42, 9);
    return rep;
  };
  /** 最值得去查探的枪声：敌方开火权重高于友军，越近越新越强 */
  TeamIntel.prototype.bestGunfire = function (pos, now) {
    let best = null, bestScore = -Infinity;
    for (const r of this.reports) {
      if (r.kind !== 'gunfire') continue;
      const age = now - r.t;
      if (age < 0 || age > INTEL_GUNFIRE_TTL) continue;
      const d = Math.hypot(r.pos[0] - pos[0], r.pos[2] - pos[2]);
      if (d > 48) continue;
      const hostile = r.src !== this.team;
      const burst = 0.72 + 0.14 * Math.min(6, r.shots || 1);
      const score = (hostile ? 1 : 0.45) * burst * (1 - age / INTEL_GUNFIRE_TTL) * (1 - d / 110);
      if (score > bestScore) {
        bestScore = score;
        best = { pos: r.pos.slice(), t: r.t, shots: r.shots || 1, age, dist: d, score, hostile };
      }
    }
    return best;
  };
  TeamIntel.prototype.tick = function (dt, now) {
    const k = 1 - Math.exp(-dt / SAFETY_DECAY_TAU);
    const hk = Math.exp(-dt / 2.2);
    for (let i = 0; i < this.safe.length; i++) {
      this.safe[i] += (SAFETY_NEUTRAL - this.safe[i]) * k;
      this.hazard[i] *= hk;
      if (this.hazard[i] < 0.002) this.hazard[i] = 0;
    }
    for (let i = this.reports.length - 1; i >= 0; i--) {
      if (now - this.reports[i].t > INTEL_TTL + 1) this.reports.splice(i, 1);
    }
    // 队友活着且当地没有敌情 → 这片区域被「侦察过」，安全度升高
    const list = (this.match.teams && this.match.teams[this.team]) || [];
    for (const e of list) {
      if (!e.alive || this.enemyNear(e.pos, 8, now)) continue;
      this.applyPresence(e.pos, 7, Math.min(1, dt * 1.1));
    }
    // C4 临近引爆：爆炸圈标成环境危险（不影响「战斗安全度」判定）
    const b = this.match.bomb;
    if (b && b.planted && b.pos && !b.defused && !b.exploded && b.timer <= EVAC_WINDOW_MAX + 2) {
      const urgency = Math.min(1, (EVAC_WINDOW_MAX + 2 - b.timer) / (EVAC_WINDOW_MAX + 2));
      this.applyHazard(b.pos, BOMB_BLAST_RADIUS + 2, 0.35 + 0.65 * urgency);
    }
  };
  TeamIntel.prototype.summary = function () {
    let s = 0, h = 0, mn = 1, mx = 0;
    for (let i = 0; i < this.safe.length; i++) {
      s += this.safe[i]; h += this.hazard[i];
      if (this.safe[i] < mn) mn = this.safe[i];
      if (this.safe[i] > mx) mx = this.safe[i];
    }
    const n = this.safe.length || 1;
    return { team: this.team, cols: this.cols, rows: this.rows, cell: this.cell,
      avgSafe: s / n, minSafe: mn, maxSafe: mx, avgHazard: h / n, reports: this.reports.length };
  };
  Match.TeamIntel = TeamIntel;

  Match.prototype.initIntel = function () {
    this.intel = { T: new TeamIntel(this, 'T'), CT: new TeamIntel(this, 'CT') };
    this._intelAccum = 0;
  };
  Match.prototype.teamIntel = function (team) {
    if (!this.intel) this.initIntel();
    return this.intel[team] || (this.intel[team] = new TeamIntel(this, team));
  };
  Match.prototype.reportIntel = function (team, rep) { return this.teamIntel(team).report(rep); };
  /** 枪声是双方都听得见的声音：给两个阵营各投一份（位置是开火瞬间的快照） */
  Match.prototype.shareGunfire = function (e) {
    const base = { kind: 'gunfire', pos: [e.pos[0], e.pos[1] || 0, e.pos[2]],
      t: this.time, src: e.team, shots: 1, srcId: e.id };
    this.reportIntel('T', Object.assign({}, base));
    this.reportIntel('CT', Object.assign({}, base));
  };
  /** 某实体阵亡：清掉它生前开火留下的枪声情报。
   *  ⚠️ 否则尸体位置的枪声会继续吸引队友去「查探」（TTL 长达 7.5 秒），
   *    玩家看到的就是「Bot 对着地上的尸体反复做出反应」。 */
  Match.prototype.clearGunfireBy = function (entity) {
    if (!entity || entity.id == null) return;
    for (const t of ['T', 'CT']) {
      const ti = this.teamIntel(t);
      for (let i = ti.reports.length - 1; i >= 0; i--) {
        if (ti.reports[i].kind === 'gunfire' && ti.reports[i].srcId === entity.id) {
          ti.reports.splice(i, 1);
        }
      }
    }
  };
  Match.prototype.tickIntel = function (dt) {
    this._intelAccum = (this._intelAccum || 0) + dt;
    if (this._intelAccum < SAFETY_TICK) return;
    const step = this._intelAccum; this._intelAccum = 0;
    for (const t of ['T', 'CT']) this.teamIntel(t).tick(step, this.time);
  };
  Match.prototype.areaIndexOf = function (team, pos) { return this.teamIntel(team).idxAt(pos); };

  /** C4 周边区域的「战斗安全度」（不含爆炸环境危险） */
  Match.prototype.bombAreaSafety = function (team, radius) {
    if (!this.bomb || !this.bomb.planted || !this.bomb.pos) return SAFETY_NEUTRAL;
    return this.teamIntel(team).areaSafety(this.bomb.pos, radius || 9);
  };

  /** 安全区里挑一个远离 C4 爆炸圈的落脚点（优先安全、避开 hazard、别跑太远） */
  Match.prototype.evacPoint = function (e) {
    const b = this.bomb;
    if (!b || !b.pos) return null;
    const bp = b.pos, intel = this.teamIntel(e.team);
    const nodes = global.NAV && NAV.nodes;
    let best = null, bestScore = -Infinity;
    if (nodes) {
      for (const node of nodes) {
        const p = node.p;
        const d = Math.hypot(p[0] - bp[0], p[2] - bp[2]);
        if (d < BOMB_EVAC_RADIUS + 2 || d > 42) continue;
        const from = Math.hypot(p[0] - e.pos[0], p[2] - e.pos[2]);
        const score = intel.safetyAt(p) * 3 - intel.hazardAt(p) * 4
          - from * 0.05 - Math.max(0, d - 28) * 0.05;
        if (score > bestScore) { bestScore = score; best = p; }
      }
    }
    if (best) return [best[0], best[1], best[2]];
    const dx = e.pos[0] - bp[0], dz = e.pos[2] - bp[2], l = Math.hypot(dx, dz) || 1;
    return [e.pos[0] + dx / l * 22, e.pos[1] || 0, e.pos[2] + dz / l * 22];
  };

  /**
   * CT 是否该在 C4 引爆前撤离：
   *   倒计时 5~10 秒（每人错峰） + 周边战斗安全度高 + 自己还在爆炸圈内 +
   *   没在交火 + 拆弹明显来不及 → 撤。
   * 「来得及拆完」时继续拆，否则 CT 会在平静局里永远放弃拆包、白送 T 一分。
   */
  /**
   * C4 快炸了要不要撤出爆炸圈。
   * ⚠️ 爆炸**不分敌我**，所以 T 和 CT 都要撤：旧版第一行 `e.team !== 'CT'` 就 return，
   *    T Bot 会在最后几秒守在自己包旁边一起被炸死。
   *    CT 多一条例外：正在 1.7m 内拆弹且来得及拆完 → 继续拆（不能白送这一分）。
   */
  Match.prototype.shouldEvacuateBomb = function (e) {
    if (!e || !e.alive) return false;
    if (e.team !== 'CT' && e.team !== 'T') return false;
    const b = this.bomb;
    if (this.mode === 'tdm' || !b || !b.planted || b.defused || b.exploded || !b.pos) return false;
    if (b.timer <= 0 || b.timer > EVAC_WINDOW_MAX) return false;
    // 安全度按自己阵营看：附近还在交火就不撤（T 继续守包、CT 继续打/拆）
    if (this.bombAreaSafety(e.team, 9) < SAFE_AREA_MIN) return false;
    const bot = e.bot;
    if (bot && bot.target && bot.targetVisible) return false;
    const d = Math.hypot(e.pos[0] - b.pos[0], e.pos[2] - b.pos[2]);
    if (d > BOMB_EVAC_RADIUS) return false;
    if (e.team === 'CT' && d < 1.7) {
      const need = this.defuseTime(e);
      const done = b.defuser === e ? (b.defuseProgress || 0) : 0;
      if (need - done + 0.35 < b.timer) return false;
    }
    if (e._evacAt == null) {
      e._evacAt = EVAC_WINDOW_MIN + Math.random() * (EVAC_WINDOW_MAX - EVAC_WINDOW_MIN);
    }
    return b.timer <= e._evacAt;
  };

  /** 换区巡逻：挑一个不同格子、安全、不挤队友的路点 */
  Match.prototype.pickPatrolArea = function (e, avoidIdx) {
    const nodes = global.NAV && NAV.nodes;
    if (!nodes || !nodes.length) return null;
    const intel = this.teamIntel(e.team);
    let best = null, bestScore = -Infinity;
    for (const node of nodes) {
      const p = node.p;
      if (intel.idxAt(p) === avoidIdx) continue;
      const d = Math.hypot(p[0] - e.pos[0], p[2] - e.pos[2]);
      if (d < 7 || d > 30) continue;
      let crowd = 0;
      for (const mate of (this.teams[e.team] || [])) {
        if (mate !== e && mate.alive &&
            Math.hypot(mate.pos[0] - p[0], mate.pos[2] - p[2]) < 6) crowd++;
      }
      const score = intel.safetyAt(p) * 2.2 - intel.hazardAt(p) * 3
        - Math.abs(d - 15) * 0.06 - crowd * 0.55 + Math.random() * 0.5;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best ? [best[0], best[1], best[2]] : null;
  };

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
    this.initIntel();          // 换地图 = 网格边界重算，情报不带到新图
    GRENADES.reset();
    COL.smokeBlocker = GRENADES.blocksLine;
    this.initLifts(map);
    if (global.Renderer && Renderer.gl) {
      Renderer.buildLevel(map);
      Renderer.setEnv(map.env);
    }
  };

  /* ---------------- 电梯（动态平台） ----------------
   * 地图里 map.lifts 声明的移动平台（目前只有塔楼的电梯）。
   * 轿厢的 y 是 match.time 的确定性函数（停靠 dwell 秒 / 按 speed 匀速走），
   * 不消耗随机数，固定种子仿真也可复现；轿厢盒交给 COL.setDynamic，
   * COL.overlap / COL.move / COL.raycast 都会看见它。
   */
  Match.prototype.initLifts = function (map) {
    this.lifts = [];
    const defs = (map && map.lifts) || [];
    for (const d of defs) {
      const stops = d.stops.slice().sort((a, b) => a - b);
      const speed = d.speed || 2.0;
      const dwell = d.dwell || 2.5;
      const segs = [];
      for (let i = 0; i < stops.length; i++) {
        segs.push({ from: stops[i], to: stops[i], t: dwell });
        if (i < stops.length - 1) {
          segs.push({ from: stops[i], to: stops[i + 1], t: Math.abs(stops[i + 1] - stops[i]) / speed });
        }
      }
      for (let i = stops.length - 1; i >= 1; i--) {
        if (i < stops.length - 1) segs.push({ from: stops[i], to: stops[i], t: dwell });
        segs.push({ from: stops[i], to: stops[i - 1], t: Math.abs(stops[i - 1] - stops[i]) / speed });
      }
      let total = 0;
      for (const s of segs) total += s.t;
      const lf = {
        id: d.id || 'lift', x: d.x, z: d.z,
        w: d.w || 2, d: d.d || 2, h: d.h || 0.25,
        segs: segs, total: total, y: stops[0],
        box: { min: [0, 0, 0], max: [0, 0, 0], layer: 'metal', tag: 'lift' }
      };
      this.lifts.push(lf);
      this.placeLift(lf, stops[0]);
    }
    COL.setDynamic(this.lifts.map(l => l.box));
  };

  Match.prototype.placeLift = function (lf, y) {
    lf.y = y;
    lf.box.min[0] = lf.x - lf.w / 2;
    lf.box.max[0] = lf.x + lf.w / 2;
    lf.box.min[1] = y - lf.h;
    lf.box.max[1] = y;
    lf.box.min[2] = lf.z - lf.d / 2;
    lf.box.max[2] = lf.z + lf.d / 2;
  };

  Match.prototype.updateLifts = function () {
    if (!this.lifts || !this.lifts.length) return;
    for (const lf of this.lifts) {
      let t = lf.total > 0 ? this.time % lf.total : 0;
      for (const s of lf.segs) {
        if (t <= s.t) {
          let y;
          if (s.from === s.to) y = s.from;
          else {
            const u = t / s.t;
            y = s.from + (s.to - s.from) * (u * u * (3 - 2 * u));   // 缓入缓出
          }
          this.placeLift(lf, y);
          break;
        }
        t -= s.t;
      }
    }
  };

  /* ---------------- Bot 角色分配 ---------------- */

  /** 单个 Bot 加入时的即时角色：按阵营配比随机抽一个。
   *  之后 assignRoles() 会在开局 / 换边时重新均衡（避免临时加入的人全撞同一种）。 */
  function sampleRole(team) {
    const mix = (global.BOT_ROLE_MIX && global.BOT_ROLE_MIX[team]) ||
      { breach: 0.5, support: 0.3, sniper: 0.2 };
    const r = Math.random();
    if (r < (mix.breach || 0)) return 'breach';
    if (r < (mix.breach || 0) + (mix.support || 0)) return 'support';
    return 'sniper';
  }

  /**
   * 给每个 Bot 分配基础角色（开局第 1 回合 / 半场换边时调用）。
   *
   * 配比（用户指定）：
   *   T  : 60% 突破侦察 / 20% 支援防御 / 20% 精确射手
   *   CT : 40% 突破侦察 / 40% 支援防御 / 20% 精确射手
   * 取整用最大余数法（BOT_ROLE_MIX 的分配器），保证 N 人队能分完且比例最接近目标。
   *
   * 每次分配前先打乱顺序 —— 否则永远同一批 Bot 拿狙击，换边后观感重复。
   * 只处理 isBot，本地玩家不参与。
   */
  Match.prototype.assignRoles = function () {
    const Bot = global.BotController;
    if (!Bot || !Bot.allocateRoles) return;
    for (const team of ['T', 'CT']) {
      const bots = (this.teams[team] || []).filter(e => e.isBot && e.bot);
      if (!bots.length) continue;
      const order = bots.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      const plan = Bot.allocateRoles(team, order.length);
      for (let i = 0; i < order.length; i++) {
        const b = order[i].bot;
        b.baseRole = plan[i] || 'support';
        b.roleAssignedRound = this.round;
      }
    }
    this.emit('roles', this);
  };

  /** 当前基础角色的中文名（记分板 / 调试） */
  Match.prototype.roleNameOf = function (e) {
    if (!e || !e.bot) return null;
    const R = global.BOT_ROLES || {};
    const c = R[e.bot.baseRole];
    return c ? c.name : null;
  };

  Match.prototype.addBot = function (team, name) {
    const e = new Entity({
      name: name || ('Bot_' + (this.teams[team].length + 1)),
      team, isBot: true
    });
    e.bot = new BotController(e, this);
    // 先按阵营配比抽一个初始角色；开局 / 换边时 assignRoles() 会重新均衡
    e.bot.baseRole = sampleRole(team);
    // 分站偏好：避免所有 Bot 挤在同一个点
    e.bot.sitePref = this.teams[team].length % 2;
    e.bot.spread = Math.random() * Math.PI * 2;
    // 队内槽位：战术剧本用它把各人的集结位左右错开（spread 会被脱困逻辑改写，
    // 不能当身份用）。0,1,2... 在同队内唯一且稳定。
    e.bot.slot = this.teams[team].length;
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
    this.initIntel();
    // 团队竞技：开局分配一次角色（TDM 不换边，全程沿用）
    this.assignRoles();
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
  /**
   * 把某个实体所有枪的弹匣 + 备弹补满。
   * 容量取「实际属性」（有改装就是派生值），所以装了扩容弹匣的枪也能补到 45 发，
   * 而不是按原厂 30 补 —— 后者会让玩家觉得"子弹根本没补满"。
   */
  Match.prototype.fillAmmo = function (e) {
    if (!e || !e.weapons) return;
    for (const s of [1, 2, 3]) {
      const st = e.weapons[s];
      if (!st) continue;
      const def = e.weaponDef ? e.weaponDef(st) : WEAPONS.get(st.id);
      if (!def || !def.mag) continue;             // 刀（mag=0）跳过
      st.ammo = def.mag;
      st.reserve = def.reserve;
    }
  };

  /**
   * 玩家在武器仓库里改了某把枪的配置 → 同步到场上「属于他自己」的那些枪。
   * 从地上捡来的枪带 fromGround 标记，改装属于落地那一刻，必须跳过；
   * 否则一改仓库，刚捡到的别人那把满配 AK 就被洗成自己的配置。
   */
  Match.prototype.refreshLoadout = function (weaponId, lo) {
    for (const e of this.entities) {
      // Bot 的枪是它自己的改装（botMods），不该被玩家改仓库洗掉
      if (e.isBot) continue;
      for (const k in e.weapons) {
        const st = e.weapons[k];
        if (!st || st.fromGround || st.id !== weaponId) continue;
        st.mods = Object.assign({}, lo || {});
        delete st._derived;
      }
    }
  };

  Match.prototype.resetEntityForTDM = function (e) {
    const team = e.team;
    const spawns = this.map.spawns[team];
    if (!spawns || !spawns.length) return;
    // 随机出生，并尽量远离最近的活着的敌人（避免一睁眼就被人贴脸）
    const sp = this.pickSpawn(team, null, 14);
    e.pos[0] = sp[0]; e.pos[1] = sp[1] || 0; e.pos[2] = sp[2];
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
    if (dp) {
      e.weapons[2] = {
        id: dp.id, ammo: dp.mag, reserve: dp.reserve,
        mods: e.isBot ? this.botMods(e, dp.id) : (global.MODS ? MODS.getLoadout(dp.id) : null)
      };
      e.slot = 2;
    }
    else e.slot = 3;
    this.fillAmmo(e);      // 复活也补满（手枪按改装后的容量给）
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
    this.emitMatchEnd(winner, '率先达到 ' + this.killTarget + ' 次击杀');
  };

  Match.prototype.nextRound = function () {
    this.round++;
    // 半局交换阵营
    // halfReset：换边后当作一场新的「手枪局」——
    //   武器只留默认手枪、护甲/拆弹器/投掷物全部清空、金钱回到 $800。
    let halfReset = false;
    if (this.round === Math.floor(this.maxRounds / 2) + 1) {
      const t = this.teams.T; this.teams.T = this.teams.CT; this.teams.CT = t;
      for (const e of this.entities) {
        e.team = e.team === 'T' ? 'CT' : 'T';
      }
      // ⚠️ 比分也要跟着阵营一起换：score.T / score.CT 记的是"队伍当下的身份"，
      //    不交换的话，玩家换边后会看到自己的分挂在对面那一栏（得分不跟随）。
      const sc = this.score.T; this.score.T = this.score.CT; this.score.CT = sc;
      halfReset = true;
      // 换边 = 经济重开：连败补偿也清零，否则带着 3400 的档位打手枪局
      this.lossStreak = { T: 0, CT: 0 };
      this.emit('teamswap', this);
    }
    // 新回合 = 情报清空、矩阵回到中性，Bot 的逗留 / 撤离 / 巡逻记忆也一起重置
    this.initIntel();
    // 重置炸弹
    this.bomb = {
      planted: false, pos: null, timer: 0, carrier: null,
      plantProgress: 0, planter: null, defuseProgress: 0, defuser: null,
      beep: 0, defused: false, exploded: false, dropped: false
    };
    // 重置实体
    for (const team of ['T', 'CT']) {
      const list = this.teams[team];
      const used = [];                 // 本回合已占用的出生位置，用于拉开间距
      list.forEach((e) => {
        const sp = this.pickSpawn(team, used);
        e.pos[0] = sp[0]; e.pos[1] = sp[1] || 0; e.pos[2] = sp[2];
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
        const kept = !halfReset && !!e.keepLoadout;
        if (halfReset) {
          // 换边手枪局：金钱回到起始资金（$800）
          e.money = 800;
        }
        if (!kept) {
          e.resetLoadout();
          // 阵亡：护甲 / 头盔 / 拆弹器 / 手雷全部丢失
          e.armor = 0; e.helmet = false;
          e.hasDefuse = false;
          e.grenades = { he: 0, smoke: 0, flash: 0 };
          // 默认手枪（CS 规则：出生即持有）
          const dp = WEAPONS.get(team === 'CT' ? 'usp' : 'glock');
          if (dp) {
            e.weapons[2] = {
              id: dp.id, ammo: dp.mag, reserve: dp.reserve,
              mods: e.isBot ? this.botMods(e, dp.id) : (global.MODS ? MODS.getLoadout(dp.id) : null)
            };
          }
        }
        // 每回合开局把弹药补满（弹匣 + 备弹）。
        // 上回合把子弹打光、这回合只能拿空枪上场的体验太差；钱和枪照旧跨回合保留。
        this.fillAmmo(e);
        // 存活：武器 / 剩余护甲 / 头盔 / 拆弹器 / 手雷全部带到下一回合
        e.keepLoadout = false;
        e._evacAt = null;
        if (e.bot) {
          const b = e.bot;
          b.areaIdx = -1; b.areaDwell = 0; b.patrolGoal = null; b.patrolTimer = 0;
          b.evacGoal = null; b.investigatePos = null;
          b.lastSoundPos = null; b.lastSoundTime = -99;
        }
        // 补发装备后立刻切到最有利的武器（此处 Bot 至少该拿手枪，不该停在匕首）
        if (e.isBot) e.selectBestWeapon();
      });
    }
    // 分配炸弹给一名 T：随机挑一名，且尽量避开上一回合的携带者
    // （纯 Math.random 会连续好几回合都给同一个人，包括本地玩家也应该有机会拿）
    // 先清掉所有人手里的 C4 槽位，避免上一回合的残留让两个人同时"拿着"炸弹
    for (const e of this.entities) { delete e.weapons[7]; e.hasBomb = false; e.plantingT = 0; }
    const ts = this.teams.T.filter(e => e.alive);
    if (ts.length) {
      let pool = ts;
      if (ts.length > 1 && this.lastBombCarrierId != null) {
        const others = ts.filter(e => e.id !== this.lastBombCarrierId);
        if (others.length) pool = others;
      }
      const carrier = pool[Math.floor(Math.random() * pool.length)];
      this.setBombCarrier(carrier, true);
      this.lastBombCarrierId = carrier.id;
    }
    // 购买阶段
    this.phase = PHASE.freeze;
    this.phaseTimer = this.buyTime;
    this.effects.length = 0;
    this.tracers.length = 0;
    this.killFeed.length = 0;
    this.groundItems.length = 0;      // 上一回合地上的枪不带到下一回合
    // 开局第 1 回合 / 半场换边 → 重新划分 Bot 角色。
    // ⚠️ 必须在 botBuy 之前：精确射手要靠角色身份决定「攒钱买 AWP」，
    //    顺序反了它会先按普通逻辑买一把步枪，攒钱就白搭了。
    if (this.round === 1 || halfReset) this.assignRoles();
    // Bot 自行购买
    for (const e of this.entities) if (e.isBot) this.botBuy(e);
    this.emit('phase', { phase: this.phase, round: this.round });
    this.emit('banner', {
      title: '第 ' + this.round + ' 回合',
      sub: hint('购买阶段 · 按 B 打开购买菜单', '购买阶段 · 点「购买」买装备'), dur: 3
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

  /* ---------------- 全场结束 ----------------
   * 爆破（比分打满）与团队竞技（击杀达标）统一走这里，
   * 最终 emit 一次 'matchend'，由 main.js 弹出胜利结算画面。
   */
  Match.prototype.finishMatch = function () {
    if (this.phase === PHASE.over) return;
    this.phase = PHASE.over;
    const winner = this.score.T > this.score.CT ? 'T'
      : (this.score.CT > this.score.T ? 'CT' : null);
    this.emit('banner', {
      title: winner ? ((winner === 'T' ? 'T 方' : 'CT 方') + ' 赢得比赛') : '比赛结束',
      sub: this.score.T + ' : ' + this.score.CT,
      dur: 8,
      color: winner === 'CT' ? '#6cb6f0' : '#e0a03a'
    });
    this.emitMatchEnd(winner, '先拿下 ' + (Math.floor(this.maxRounds / 2) + 1) + ' 分');
  };

  /**
   * 组装结算数据（纯数据，不碰 DOM）。
   * 胜利画面需要的东西一次给全：胜负、比分、逐人战绩、全场最佳、命中率。
   */
  Match.prototype.buildResult = function (winner, reason) {
    const rows = this.entities.map(function (e) {
      const deaths = e.deaths || 0;
      const kills = e.kills || 0;
      return {
        id: e.id, name: e.name, team: e.team,
        isBot: !!e.isBot, isLocal: !!e.isLocal,
        kills: kills, deaths: deaths, assists: e.assists || 0,
        damage: Math.round(e.score || 0),
        kd: (deaths > 0 ? kills / deaths : kills).toFixed(2),
        alive: !!e.alive
      };
    });
    // 全场最佳：击杀优先，其次伤害，死亡少者优先
    let mvp = null;
    for (const r of rows) {
      if (!mvp || r.kills > mvp.kills ||
        (r.kills === mvp.kills && r.damage > mvp.damage) ||
        (r.kills === mvp.kills && r.damage === mvp.damage && r.deaths < mvp.deaths)) mvp = r;
    }
    const mine = rows.find(function (r) { return r.isLocal; }) || null;
    const local = this.local;
    return {
      winner: winner || null,                        // 'T' | 'CT' | null（平局）
      win: !!(local && winner && winner === local.team),
      draw: !winner,
      mode: this.mode,                               // bomb | tdm
      mapName: (this.map && (this.map.name || this.map.id)) || '',
      score: { T: this.score.T, CT: this.score.CT },
      rounds: this.round,
      killTarget: this.killTarget,
      reason: reason || '',
      rows: rows,
      mvp: mvp,
      mine: mine,
      myTeam: local ? local.team : null,
      shotsFired: this.stats.shotsFired,
      shotsHit: this.stats.shotsHit,
      accuracy: this.stats.shotsFired > 0
        ? Math.round(this.stats.shotsHit / this.stats.shotsFired * 100) : 0
    };
  };

  /** 终局广播：胜负音效 + matchend（只应触发一次） */
  Match.prototype.emitMatchEnd = function (winner, reason) {
    if (this._matchEndSent) return;
    this._matchEndSent = true;
    const mineWin = !!(this.local && winner && winner === this.local.team);
    this.emit('sfx', { name: mineWin ? 'win' : 'lose' });
    this.emit('matchend', this.buildResult(winner, reason));
  };

  /* ---------------- 主更新 ---------------- */
  Match.prototype.update = function (dt, input) {
    this.time += dt;
    // 区域安全度矩阵 / 队内情报随时间衰减刷新（Bot 决策前先更新）
    this.tickIntel(dt);
    if (this.lifts && this.lifts.length) this.updateLifts();

    // 阶段计时（团队竞技没有回合阶段机，始终处于 live）
    if (this.mode === 'tdm') {
      // ⚠️ 不能无条件写 phase = live：比赛打到达标之后 phase 已经是 over，
      //    每帧重置回 live 会让 checkTDMWin 反复判定、反复弹「获胜」横幅，
      //    胜利结算画面也会跟着每帧重播（看起来像疯狂闪烁）。
      if (this.phase !== PHASE.over) this.phase = PHASE.live;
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
        // 滴答声随剩余时间越来越急促。
        // ⚠️ rate 是「距下一声的间隔」，必须随时间递减：旧公式 0.28+(1-t/40)*0.9
        //    写反了方向（30s 时 0.28s、0s 时 1.18s），实际是越来越慢。
        // 现在：刚安放 ≈1.0s → 剩 1/3 时 ≈0.29s → 临引爆 ≈0.12s。
        const remain = Math.max(0, this.bomb.timer) / BOMB_FUSE;   // 1 → 0
        const rate = 0.12 + 0.88 * Math.pow(remain, 1.5);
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
        // ⚠️ 「先得 N」的 N = maxRounds/2 + 1（标准 16 局 = 先得 9）。
        //    早期写成 Math.ceil(maxRounds/2) —— 16 局算出 8，于是赢下 8 回合就
        //    提前获胜，比「先得 9」少 1 分。必须用 floor()+1（与换边判定一致）。
        if (this.score.T >= Math.floor(this.maxRounds / 2) + 1 ||
            this.score.CT >= Math.floor(this.maxRounds / 2) + 1) {
          this.finishMatch();
        } else {
          this.nextRound();
        }
      }
    }

    // 先解开上一帧遗留的重叠：本帧开火 / 视线判定要用「已经分开」的位置，
    // 否则两人贴在一起时射线会从对方身体里穿过去。
    this.separateBodies();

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
      // ---- 按住左键安放 C4 时定住，不能边走边下包 ----
      // ⚠️ 必须在 e.update()（真正按 wish 移动）之前锁：
      //    updateBombInteraction 在循环末尾才跑，那时位置已经变了。
      //    本地玩家的 wish 每帧由 applyLocalInput 重新写入，事后清也没用。
      const plantHeld = e.alive && (e.wish.plant || (e.isBot && e.wish.use));
      const defuseHeld = e.alive && e.wish.use;
      const plantingNow = plantHeld && e.team === 'T' && e.hasBomb && e.slot === 7 &&
        e.onGround && this.mode !== 'tdm' && !!this.siteAt(e.pos);
      if (plantingNow || (this.bomb.planter === e && this.bomb.plantProgress > 0)) {
        e.wish.f = 0; e.wish.r = 0; e.wish.jump = false; e.wish.walk = false;
        e.vel[0] = 0; e.vel[2] = 0;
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
        // 手上是 C4 时左键只用于安放，别再走一次开火分支
        // （Entity.canFire 本来也拒绝 bomb，这里提前掐掉更干净）
        if (e.wish.fire && w && w.cls === 'bomb') e.wish.fire = false;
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
      // 炸弹交互：T 安放跟「按住左键」、CT 拆弹跟「按住 E」，两者独立。
      // Bot 没有鼠标，AI 的 wish.use 同时表示安放 / 拆弹意图，保持它原来的行为。
      // plantHeld / defuseHeld 已在循环开头算好（安放锁移动要用）。
      // 松手立刻作废，不能靠「停手」保住进度（两种意图分别清各自的进度）
      if (!defuseHeld && this.bomb.defuser === e) {
        this.bomb.defuser = null; this.bomb.defuseProgress = 0;
      }
      if (!plantHeld && this.bomb.planter === e) {
        this.bomb.planter = null; this.bomb.plantProgress = 0; e.plantingT = 0;
      }
      if (plantHeld || defuseHeld) {
        this.updateBombInteraction(e, dt, { plant: plantHeld, defuse: defuseHeld });
      }
    }

    // 本帧所有移动结束，再解一次重叠，杜绝「一步跨进对方身体」。
    this.separateBodies();

    GRENADES.update(dt, ctx);

    // 掉在地上的 C4：T 走过去自动拾取
    this.updateBombDrop();
    // 地上的枪：走过去自动捡（空槽位才捡）
    this.updateGroundItems(dt);

    // 效果
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.t += dt;
      if (fx.t > (fx.life || 0.35)) this.effects.splice(i, 1);
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt;
      // 白色曳光停留更久才淡出，普通曳光仍是 0.07s 的短促火光
      if (tr.t > (tr.life || TRACER_LIFE_NORMAL)) this.tracers.splice(i, 1);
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
    e.wish.use = frozen ? false : input.use;          // CT 拆弹（E）
    e.wish.plant = frozen ? false : !!input.plant;    // T 安放（鼠标左键）
    e.firePressed = frozen ? false : !!input.firePressed;
    // 视角始终允许转动（CS 的 freeze time 可以转头观察）
    e.yaw = input.yaw; e.pitch = input.pitch;
    if (frozen) { e.vel[0] = 0; e.vel[2] = 0; }   // 冻结时清掉残留速度
  };

  /* ---------------- 战斗 ---------------- */
  /**
   * 跑动抖动的强度 0~1。⚠️ 只有「正常跑动」才算：
   * 蹲下移动、按住 Shift 缓步、完全静止一律为 0（精度不受移动影响）。
   */
  Match.movementSway = function (e) {
    if (!e || !e.onGround || e.crouching || e.walking) return 0;
    const spd = e.speed();
    return spd > 0.8 ? Math.min(1, (spd - 0.8) / 3.2) : 0;
  };

  Match.prototype.currentSpread = function (e) {
    const w = e.weapon();
    // 开镜狙击：玩家的静止 / 蹲移 / 静步都严格瞄哪打哪；只有正常跑动开镜才略微散。
    // ⚠️ Bot 沿用旧判定，避免改变已经校准过的 AI 感知 / 命中基线。
    if (e.scoped && w && w.scope) {
      const steady = e.isBot
        ? (e.onGround && e.speed() < 0.45)
        : (e.onGround && (e.crouching || e.walking || e.speed() < 0.45));
      if (steady) return 0;
      return (w.spread || 0.5) * 0.28;
    }
    let s = w ? w.spread : 1;
    if (e.isBot) {
      // Bot 原模型：只看 speed，蹲 / 静步仍有精度加成
      if (e.speed() > 0.8) s *= 1 + Math.min(1.6, e.speed() / 3.2);
      if (!e.onGround) s *= 2.2;
      if (e.crouching) s *= 0.72;
      if (e.walking) s *= 0.82;
    } else {
      // 玩家：只罚正常跑动；蹲移 / 静步 / 静止三者精度完全一致
      // （旧版还给蹲下 ×0.72、静步 ×0.82，那会让「不受影响」变成「比站着还准」）
      if (Match.movementSway(e) > 0) s *= 1 + Math.min(1.6, e.speed() / 3.2);
      if (!e.onGround) s *= 2.2;
    }
    s += e.spread;
    return s;
  };

  Match.prototype.aimDir = function (e) {
    const yaw = e.yaw + (e.isBot ? 0 : e.recoilYaw);
    const pitch = e.pitch + (e.isBot ? 0 : e.recoilPitch);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return [Math.sin(yaw) * cp, sp, -Math.cos(yaw) * cp];
  };

  /* ============================================================
     存活人物之间的碰撞体积
     ------------------------------------------------------------
     规则：只有 alive 的实体互为障碍；尸体既不挡人，也不被推开。
     做法：每个人是 XZ 平面上一个圆盘（半径 = Entity.PHYS.radius），
           圆心距 < 0.84m 就沿连线把双方推开。每帧位移最多 ~0.1m，
           远小于圆盘直径，所以逐帧分离足以杜绝互相穿越，不需要 CCD。
     注意：只改 pos、不改 vel，否则 Bot 会被推得越跑越快；
           推开前检查目标位置是否卡进墙 / 箱子，卡墙就不推这一侧。
     ============================================================ */
  Match.prototype.separateBodies = function () {
    const alive = [];
    for (const e of this.entities) if (e.alive) alive.push(e);
    if (alive.length < 2) return;
    // 两轮迭代：多人挤成一团（例如出生点撞车）时一轮推不干净
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < alive.length; i++) {
        const a = alive[i];
        for (let j = i + 1; j < alive.length; j++) {
          const b = alive[j];
          const ha = a.crouching ? 1.25 : 1.80;
          const hb = b.crouching ? 1.25 : 1.80;
          // 上下错层（一个在箱子上 / 楼上）不算碰撞
          if (a.pos[1] >= b.pos[1] + hb - 0.10 || b.pos[1] >= a.pos[1] + ha - 0.10) continue;
          const dx = a.pos[0] - b.pos[0], dz = a.pos[2] - b.pos[2];
          const d = Math.hypot(dx, dz);
          if (d >= BODY_MIN_DIST) continue;
          let nx, nz, push;
          if (d < 1e-5) {
            // 完全重合（出生点撞车）：直接取一个按 id 确定的「单位」方向。
            // ⚠️ 不能写成 dx=cos(ang); dz=sin(ang); d=1e-5 再去除 —— 那会把
            //    方向放大 10 万倍，一帧把人推出地图（实测 84199m）。
            const ang = a.id * 2.399963 + b.id * 0.7;
            nx = Math.cos(ang); nz = Math.sin(ang);
            push = BODY_MIN_DIST + 0.002;
          } else {
            nx = dx / d; nz = dz / d;
            push = BODY_MIN_DIST - d + 0.002;
          }
          // 本地玩家「质量」更大：只让出两成，免得被 Bot 挤得镜头乱晃
          const wa = a.isLocal ? 0.2 : (b.isLocal ? 0.8 : 0.5);
          const wb = 1 - wa;
          const okA = this.nudgeBody(a, nx * push * wa, nz * push * wa, ha);
          const okB = this.nudgeBody(b, -nx * push * wb, -nz * push * wb, hb);
          // 有一侧贴墙推不动时，把它的份额全交给另一侧，保证仍分得开
          if (!okA && okB) this.nudgeBody(b, -nx * push * wa, -nz * push * wa, hb);
          else if (!okB && okA) this.nudgeBody(a, nx * push * wb, nz * push * wb, ha);
        }
      }
    }
  };

  /** 沿 XZ 推开一点；目标位置卡进静态几何体就放弃（返回 false） */
  Match.prototype.nudgeBody = function (e, dx, dz, height) {
    if (Math.abs(dx) < 1e-9 && Math.abs(dz) < 1e-9) return true;
    const x = e.pos[0] + dx, z = e.pos[2] + dz;
    const hits = [];
    // 从脚底往上抬 0.08m，避免把脚下的地面 / 台阶误判成「墙」
    COL.overlap([x - BODY_R, e.pos[1] + 0.08, z - BODY_R],
                [x + BODY_R, e.pos[1] + height - 0.05, z + BODY_R], hits);
    if (hits.length) return false;
    e.pos[0] = x; e.pos[2] = z;
    return true;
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
    // 枪声进队伍情报：双方都能听见，近距连发会聚合成一处「交火」并压低敌方区域安全度
    if (w.cls !== 'melee') this.shareGunfire(e);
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
    // 跑动时准心随步伐左右摆，弹道因此出现可见偏移；蹲移 / 静步 / 静止 sway = 0。
    // 相位用实体 id 错开，免得整队子弹同步摆动；偏移量很小（峰值约 0.6°）。
    const sway = e.isBot ? 0 : Match.movementSway(e);   // Bot 不加跑动摆动，保持 AI 基线
    if (sway > 0) {
      const phase = this.time * 9 + (e.id || 0) * 1.7;
      const off = Math.sin(phase) * 0.011 * sway;
      base[0] += Math.cos(e.yaw) * off;
      base[2] += Math.sin(e.yaw) * off;
      const len = Math.hypot(base[0], base[1], base[2]);
      base[0] /= len; base[1] /= len; base[2] /= len;
    }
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
        // 曳光：每发都生成（弹着反馈），按概率升级成更亮更久的白色弹道痕迹
        const white = Math.random() < TRACER_CHANCE;
        const from = [eye[0] + dir[0] * 0.4, eye[1] + dir[1] * 0.4 - 0.1, eye[2] + dir[2] * 0.4];
        let to = res.point || [eye[0] + dir[0] * maxRange, eye[1] + dir[1] * maxRange, eye[2] + dir[2] * maxRange];
        if (white) {
          // 朝天开枪时命中点在 300m 外，白色线会横穿整张地图；这里只截短
          // 「显示用」的终点，命中点 / 弹孔 / 伤害判定完全不受影响
          const seg = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
          if (seg > TRACER_MAX_LEN) {
            const k = TRACER_MAX_LEN / seg;
            to = [from[0] + (to[0] - from[0]) * k,
                  from[1] + (to[1] - from[1]) * k,
                  from[2] + (to[2] - from[2]) * k];
          }
        }
        this.tracers.push({
          from, to, t: 0,
          owner: e, white: white,
          life: white ? TRACER_LIFE : TRACER_LIFE_NORMAL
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

  /**
   * @param opts.blast 爆炸伤害：无视 friendlyFire 开关，对范围内所有人（含队友、自己）生效。
   *                   枪械 / 近战 / C4 不传，行为与以前完全一致。
   */
  Match.prototype.applyDamage = function (target, dmg, part, attacker, weapon, opts) {
    if (!target.alive) return;
    const blast = !!(opts && opts.blast);
    if (!blast && !this.friendlyFire && attacker && attacker.team === target.team) return;  // 关闭友军伤害
    const before = target.health;
    const friendlyKill = attacker && attacker !== target && attacker.team === target.team;
    target.applyDamage(dmg, part, attacker, this);
    const dealt = before - target.health;
    // 受击手抖（拟真）：Bot 被打中会短暂「枪口发飘」，命中率下降。只通知受害者本人，
    // 不给攻击者坐标（保持「不透视」边界）。
    if (target.bot && target.bot.onDamaged) target.bot.onDamaged(dealt);
    if (attacker && attacker !== target) {
      // 炸死队友不给分不给钱（否则开着手雷能刷经济），但击杀信息照常显示
      if (!friendlyKill) attacker.score += Math.round(dealt);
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
    // 队友倒下的位置 = 那里有敌人：共享给全队并把该区域安全度压低
    this.reportIntel(victim.team, {
      kind: 'death', pos: [victim.pos[0], victim.pos[1] || 0, victim.pos[2]],
      t: this.time, src: attacker ? attacker.team : null
    });
    // 死者生前开火留下的枪声不再有效 —— 否则尸体会继续「吸引」队友去查探
    this.clearGunfireBy(victim);
    // 击杀奖励（炸死队友 / 友军伤害误杀不计，避免刷钱刷击杀数）
    if (attacker && attacker !== victim && attacker.team !== victim.team) {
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
    // 手里的主武器掉在地上（不该凭空消失），匕首 / 投掷物不丢。
    // 落在尸体侧边，不然躺平的身体正好把枪盖住，谁也看不见
    if (victim.weapons[1]) this.dropWeapon(victim, 1, { besideCorpse: true });
    // 掉落武器
    victim.weapons = {};
    victim.weapons[3] = { id: 'knife', ammo: 0, reserve: 0 };
    victim.keepLoadout = false;
    if (victim.hasBomb) {
      // 携带者阵亡 → C4 掉在他倒下的地方，任何 T 走过去就能捡起来
      this.setBombCarrier(victim, false);
      this.bomb.dropped = true;
      this.bomb.pos = [victim.pos[0], 0.2, victim.pos[2]];
      this.bomb.plantProgress = 0;
      this.bomb.planter = null;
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
      const byName = { he: 4, smoke: 5, flash: 6 };
      // Bot 会指定投哪一颗 / 往哪投 / 用多大力（不切槽位，避免打断开火）
      const want = e.wish.throwType;
      let wname = null;
      if (want && byName[want] && (e.grenades[want] || 0) > 0) {
        wname = want;
      } else {
        // 玩家：优先投当前切到的手雷（4/5/6），否则回退到第一颗有存货的
        let type = 0;
        if (e.slot >= 4 && e.slot <= 6 && (e.grenades[names[e.slot]] || 0) > 0) type = e.slot;
        else type = e.grenadeSlot();
        if (type) wname = names[type];
      }
      if (wname && (e.grenades[wname] || 0) > 0) {
        e.grenades[wname]--;
        const dir = e.wish.throwDir || this.aimDir(e);
        const power = (e.wish.throwPower === undefined || e.wish.throwPower === null)
          ? 18 : e.wish.throwPower;
        GRENADES.throw(e, wname, e.eyePos(), dir, power);
        e.grenadeCooldown = 0.75;
        // 投掷动画（后收 → 前送 → 出手）
        e.throwAnimTotal = 0.5;
        e.throwAnim = e.throwAnimTotal;
        e._nadeOut = false;   // 新的一次投掷：重新蓄力，雷先回到手上（到出手点再消失）
        this.emit('sfx', { name: 'throw' });
        // 这一颗投完就没了 → 自动切回主武器，别一直举着不存在的手雷
        if ((e.grenades[wname] || 0) <= 0 && e.slot >= 4 && e.slot <= 6) e.selectBestWeapon();
      }
      // ⚠️ 无论投没投成功都要清意图：否则没存货时 wish 会一直是 true，
      //    之后一买到手雷就立刻自动飞出去
      e.wish.throwGrenade = false;
      e.wish.throwType = null;
      e.wish.throwDir = null;
      e.wish.throwPower = null;
    }
  };

  /* ---------------- 炸弹 ---------------- */
  /**
   * intents 可选：{ plant, defuse }。不传时回落到 e.wish.use ——
   * 兼容 Bot 仿真和直接调用本函数的诊断脚本（它们没有鼠标左键）。
   */
  Match.prototype.updateBombInteraction = function (e, dt, intents) {
    if (this.mode === 'tdm') return;   // 团队竞技没有炸弹
    const plantHeld = intents ? !!intents.plant : !!e.wish.use;
    const defuseHeld = intents ? !!intents.defuse : !!e.wish.use;
    // 安放：必须把 C4「拿在手上」（武器槽 7）站进包点后按住左键
    if (plantHeld && e.team === 'T' && e.hasBomb) {
      const site = this.siteAt(e.pos);
      const holding = e.slot === 7;
      if (site && e.onGround && holding) {
        this.bomb.plantProgress += dt;
        this.bomb.planter = e;
        // 进度 0→1，第一人称模型据此播放下压动作（像蹲下去放包）
        e.plantingT = Math.min(1, this.bomb.plantProgress / PLANT_TIME);
        if (this.bomb.plantProgress >= PLANT_TIME) {
          // 先记住脚下坐标，再交出 C4（setBombCarrier 会清掉 7 号槽并切枪）
          const px = e.pos[0], py = e.pos[1] + 0.1, pz = e.pos[2];
          this.setBombCarrier(e, false);
          this.bomb.planted = true;
          // ⚠️ 安放后这颗 C4 就不再是「掉在地上可拾取的道具」了。
          //    bomb.pos 现在指向安放点，若 dropped 残留 true，Bot 的掉落物
          //    判定会把整队人吸到 C4 脚下（看起来像围着掉落物打转）。
          this.bomb.dropped = false;
          this.bomb.carrier = null;
          this.bomb.pos = [px, py, pz];          // C4 模型生成在玩家脚下
          this.bomb.timer = BOMB_FUSE;
          this.emit('banner', {
            title: 'C4 已安放', sub: '倒计时 ' + BOMB_FUSE + ' 秒 · CT 按住 E 拆除', dur: 3, color: '#ff7a45'
          });
          this.emit('sfx', { name: 'plant' });
          this.emit('bombplanted', this.bomb);
        }
      }
    }
    // 拆除：CT 靠近 C4 按住 E，带拆弹器进度条走得更快
    if (defuseHeld && this.bomb.planted && e.team === 'CT' && !this.bomb.exploded) {
      const d = M.v3dist(e.pos, this.bomb.pos);
      if (d < 1.7 && e.onGround) {
        // ⚠️ 拆弹所有权必须唯一。
        //    一屋子 CT（尤其 Bot）同时按住 E 时，每个实体都会走一遍这里；
        //    早期实现只要「当前拆弹者不是自己」就把 defuser 改成自己并把进度清零，
        //    于是同一帧内被反复抢占 → defuseProgress 永远只等于 1 帧的量，
        //    表现就是「CT 怎么按都拆不掉包」（房间里有 CT Bot 时必现）。
        //    规则：当前拆弹者仍然有效时不许抢；只有本地玩家可以主动接手一次。
        const cur = this.bomb.defuser;
        const curValid = !!cur && cur !== e && cur.alive && cur.wish.use &&
          cur.team === 'CT' && M.v3dist(cur.pos, this.bomb.pos) < 1.7;
        // 本地玩家可以主动接手，但只在进度还很浅的时候 ——
        // 否则队友快拆完了你随手按一下 E，进度归零反而把包送掉。
        const canTake = !curValid || (e.isLocal && this.bomb.defuseProgress < 0.75);
        if (canTake) {
          const need = this.defuseTime(e);
          if (cur !== e) {
            this.bomb.defuser = e;
            this.bomb.defuseProgress = 0;   // 换了人重新开始（只发生一次）
            this.bomb.defuseNeed = need;
          }
          this.bomb.defuseProgress += dt;
          if (this.bomb.defuseProgress >= need) {
            this.bomb.defused = true;
            this.emit('sfx', { name: 'defuse' });
            this.endRound('CT', '炸弹已被拆除');
          }
        }
      } else if (this.bomb.defuser === e) {
        this.bomb.defuser = null; this.bomb.defuseProgress = 0;
      }
    }
  };

  /** 某个 CT 拆完这颗包需要多少秒（拆弹器减半） */
  Match.prototype.defuseTime = function (e) {
    return (e && e.hasDefuse) ? DEFUSE_TIME_KIT : DEFUSE_TIME;
  };

  /* ---------------- 随机出生点 ---------------- */

  /**
   * 随机出生点：每回合在同一阵营的出生区里随机取位置，不再按序号固定排。
   * @param {string} team
   * @param {Array} used  本回合已被占用的点（结果会 push 进去，用来拉开间距）
   * @param {number} minEnemyDist 与最近活敌人至少隔多远（团队竞技复活时用）
   */
  Match.prototype.pickSpawn = function (team, used, minEnemyDist) {
    const spawns = (this.map.spawns && this.map.spawns[team]) || [];
    if (!spawns.length) return [0, 0, 0];
    // 垂直地图：出生点整层抬高（塔楼 CT 出生在 4F）。spawnY 缺省为 0，旧地图不受影响。
    const spawnY = (this.map.spawnY && this.map.spawnY[team]) || 0;
    used = used || [];
    const MIN_GAP = 1.2;
    const enemyTeam = team === 'T' ? 'CT' : 'T';
    const enemies = minEnemyDist ? (this.teams[enemyTeam] || []).filter(x => x.alive) : [];
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 14; i++) {
      const base = spawns[(Math.random() * spawns.length) | 0];
      // 在出生点周围做小幅抖动：同一侧出生区，但每回合站位都不一样
      const x = base[0] + (Math.random() - 0.5) * 2.4;
      const z = base[1] + (Math.random() - 0.5) * 2.4;
      if (!this.spotFree(x, z, spawnY)) continue;
      let gap = Infinity;
      for (const u of used) gap = Math.min(gap, Math.hypot(u[0] - x, u[2] - z));
      let enemyGap = Infinity;
      for (const en of enemies) enemyGap = Math.min(enemyGap, Math.hypot(en.pos[0] - x, en.pos[2] - z));
      if (gap >= MIN_GAP && enemyGap >= (minEnemyDist || 0)) {
        used.push([x, spawnY, z]);
        return [x, spawnY, z];
      }
      const score = Math.min(gap, 8) * 2 + Math.min(enemyGap, 30);
      if (score > bestScore) { bestScore = score; best = [x, spawnY, z]; }
    }
    if (!best) {
      const base = spawns[(Math.random() * spawns.length) | 0];
      best = [base[0], spawnY, base[1]];
    }
    used.push(best);
    return best;
  };

  /** 这个位置能不能站人（没卡在墙里 / 箱子里） */
  Match.prototype.spotFree = function (x, z, y) {
    y = y || 0;
    const hits = [];
    COL.overlap([x - 0.42, y + 0.10, z - 0.42], [x + 0.42, y + 1.70, z + 0.42], hits);
    return hits.length === 0;
  };

  /* ---------------- C4 携带 / 掉落 / 拾取 ---------------- */

  /**
   * 设置 / 清除某人携带 C4。
   * hasBomb 是逻辑真相，weapons[7] 是"手上能不能掏出来"的那件道具，
   * 两者必须一起维护：漏了 weapons[7] 按 7 切不出来，漏了 hasBomb 会判不了胜负。
   */
  Match.prototype.setBombCarrier = function (e, on) {
    if (!e) return;
    if (on) {
      // 全局只允许一个人携带（C4 只有一颗）。
      // 防御性清理：万一某条路径漏了清槽，也不会出现"两个人同时拿着炸弹"。
      for (const o of this.entities) {
        if (o === e || !o.hasBomb) continue;
        o.hasBomb = false;
        delete o.weapons[7];
        if (o.slot === 7) o.slot = 3;
      }
      e.hasBomb = true;
      e.weapons[7] = { id: 'c4', ammo: 0, reserve: 0 };
      this.bomb.carrier = e;
      this.bomb.dropped = false;
      return;
    }
    e.hasBomb = false;
    delete e.weapons[7];
    e.plantingT = 0;
    if (e.slot === 7) {
      // 手上正拿着 C4 却被拿走 / 已安放 → 自动切回最有利的武器
      e.slot = 3;
      if (e.isBot) e.selectBestWeapon();
      else if (e.weapons[2]) e.switchSlot(2);
      else if (e.weapons[1]) e.switchSlot(1);
    }
    if (this.bomb.carrier === e) this.bomb.carrier = null;
  };

  /** 「这颗 C4 是掉在地上、可以走过去捡的道具」——安放后 / 有人携带 / 已爆炸都不算。
   *  Bot 决策和拾取逻辑共用这一处判定，避免各写一套把已安放的 C4 当成掉落物。 */
  Match.prototype.isDroppedBomb = function () {
    const b = this.bomb;
    return this.mode !== 'tdm' && !!b && !!b.dropped && !b.planted &&
      !b.carrier && !b.exploded && !!b.pos;
  };

  /**
   * 掉在地上的 C4：T 走过去自动捡起（CS 里 C4 是踩上去就拿走的，不用按键）。
   */
  Match.prototype.updateBombDrop = function () {
    if (!this.isDroppedBomb()) return;
    const b = this.bomb;
    for (const e of this.teams.T) {
      if (!e.alive || e.hasBomb) continue;
      const d = Math.hypot(e.pos[0] - b.pos[0], e.pos[2] - b.pos[2]);
      if (d > 1.3) continue;
      this.setBombCarrier(e, true);
      b.pos = null;
      b.dropped = false;
      this.lastBombCarrierId = e.id;
      this.emit('bombpickup', { entity: e });
      this.emit('banner', {
        title: e.isLocal ? '你拾取了 C4' : (e.name + ' 拾取了 C4'),
        sub: hint('按 7 拿出炸弹 · 到包点按住 E 安放',
          '点「切枪」拿出炸弹 · 到包点按住「使用」安放'),
        dur: 2.4, color: '#f0a04a'
      });
      this.emit('sfx', { name: 'ui' });
      return;
    }
  };

  /* ---------------- 地上的枪：丢弃 / 拾取 ---------------- */

  /**
   * 阵亡掉枪的落点：尸体模型沿前后约 ±0.65m、左右 ±0.48m（见 Entity.drawCorpse），
   * 枪身长 0.72m（半长 0.36）。中心至少离尸体 0.84m 才不会被压在躯干下面。
   * 取 1.02m：既在尸体轮廓外，又仍在 1.15m 的自动拾取半径内（站尸体旁就能捡）。
   * 优先挑身体侧边，被墙/箱子占了就换方向，全被围死才退回原位附近。
   */
  Match.prototype.corpseDropPos = function (e) {
    const yaw = e.yaw || 0;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);      // 前
    const rx = Math.cos(yaw), rz = Math.sin(yaw);       // 右
    const R = 1.02;
    const side = Math.random() < 0.5 ? -1 : 1;
    const cand = [
      [side, 0], [-side, 0],
      [side * 0.8, 0.6], [-side * 0.8, 0.6],
      [side * 0.8, -0.6], [-side * 0.8, -0.6],
      [0, 1], [0, -1]
    ];
    for (const c of cand) {
      const x = e.pos[0] + rx * c[0] * R + fx * c[1] * R;
      const z = e.pos[2] + rz * c[0] * R + fz * c[1] * R;
      if (this.spotFree(x, z, e.pos[1])) return [x, e.pos[1] + 0.10, z];
    }
    // 八个方向都撞墙（贴着墙角倒下）→ 绕一圈再找空位，半径仍守住「不压尸体」
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      for (const r of [0.94, 1.06, 1.12]) {
        const x = e.pos[0] + Math.cos(a) * r;
        const z = e.pos[2] + Math.sin(a) * r;
        if (this.spotFree(x, z, e.pos[1])) return [x, e.pos[1] + 0.10, z];
      }
    }
    return [e.pos[0] + rx * side * 0.9, e.pos[1] + 0.10, e.pos[2] + rz * side * 0.9];
  };

  /**
   * 把某个槽位的枪丢到地上。匕首 / 投掷物 / C4 不给丢。
   * 不检查 alive：被击杀时也要能把手里的主武器掉出来（那时 alive 已经是 false 了）。
   * opts.besideCorpse：阵亡掉落时把枪挪到尸体旁边，别被尸体模型盖住。
   */
  Match.prototype.dropWeapon = function (e, slot, opts) {
    if (!e || !e.weapons) return false;
    const st = e.weapons[slot];
    if (!st) return false;
    const w = WEAPONS.get(st.id);
    if (!w) return false;
    if (w.cls === 'melee' || w.cls === 'grenade' || w.cls === 'bomb') return false;
    opts = opts || {};

    const pos = opts.besideCorpse
      ? this.corpseDropPos(e)
      : [e.pos[0], e.pos[1] + 0.10, e.pos[2]];

    this.groundItems.push({
      id: st.id,
      ammo: st.ammo || 0,
      reserve: st.reserve || 0,
      // ⚠️ 必须拷贝：直接引用 st.mods 的话，之后任何一处（改装仓库刷新、
      // 另一把同款枪）改动这个对象，地上这把枪的改装会跟着变，捡起来就不是落地时的配置了
      mods: st.mods ? Object.assign({}, st.mods) : null,
      pos: pos,
      // 阵亡掉落时横过来放：枪身长边与「尸体→枪」的偏移方向垂直，更不容易被盖住
      yaw: opts.besideCorpse ? (e.yaw || 0) + Math.PI / 2 : e.yaw,
      age: 0,
      ownerId: e.id        // 本人要先走开才能再捡回来（见 updateGroundItems）
    });

    delete e.weapons[slot];
    if (e.slot === slot) {
      // 手上的枪没了 → 自动切到还有的（Bot 走 selectBestWeapon，本地玩家优先手枪）
      e.slot = 3;
      if (e.isBot) e.selectBestWeapon();
      else if (e.weapons[2]) e.switchSlot(2);
      else if (e.weapons[1]) e.switchSlot(1);
    }
    return true;
  };

  /**
   * 地上的枪：活人走近 1.15 米自动捡起。
   * 只有"对应槽位是空的"才捡 —— 否则拿着一把 AK 路过一把手枪就被换掉，太反直觉。
   */
  Match.prototype.updateGroundItems = function (dt) {
    const items = this.groundItems;
    if (!items || !items.length) return;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      it.age += dt;

      // 丢枪的人必须先走开（2.5 米）才能再捡回自己的枪。
      // 否则槽位空了 → 站在原地立刻又被自动捡起来，等于丢不掉。
      if (it.ownerId != null) {
        let owner = null;
        for (const x of this.entities) { if (x.id === it.ownerId) { owner = x; break; } }
        if (!owner || !owner.alive) {
          it.ownerId = null;
        } else if (Math.hypot(owner.pos[0] - it.pos[0], owner.pos[2] - it.pos[2]) > 2.5) {
          it.ownerId = null;
        }
      }

      let taken = false;
      for (const e of this.entities) {
        if (!e.alive) continue;
        if (it.ownerId === e.id) continue;   // 还是"自己刚丢的那把"，先别急着捡回来
        const d = Math.hypot(e.pos[0] - it.pos[0], e.pos[2] - it.pos[2]);
        if (d > 1.15) continue;
        const w = WEAPONS.get(it.id);
        if (!w) continue;
        const slot = w.slot;
        if (slot !== 1 && slot !== 2) continue;
        if (e.weapons[slot]) continue;      // 该槽位已经有枪，不做自动替换

        // 弹药与改装都按「落地那一刻」原样带走：不补满、不套拾取者的仓库配置。
        // fromGround 让 App.refreshLoadout() 跳过这把枪，局内改装自己的仓库时
        // 不会把别人这把枪的改装洗掉。
        e.weapons[slot] = {
          id: it.id, ammo: it.ammo, reserve: it.reserve,
          mods: it.mods ? Object.assign({}, it.mods) : null,
          fromGround: true
        };
        // 捡到主武器就直接拿出来：玩家的直觉是「捡起来就等于换上了」。
        // 以前只在手里是刀的时候才切，结果捡了步枪还举着刀，得自己再按 1。
        // 副武器（手枪）仍只在手里是刀时才切 —— 路过别人的手枪不该顶掉步枪。
        if (e.isBot) e.selectBestWeapon();
        else if (slot === 1 || e.slot === 3) e.switchSlot(slot);
        items.splice(i, 1);
        taken = true;
        if (e.isLocal) {
          const modCount = it.mods ? Object.keys(it.mods).filter(k => it.mods[k]).length : 0;
          this.emit('banner', {
            title: '拾取了 ' + w.name,
            sub: it.ammo + ' / ' + it.reserve + ' 发 · ' +
              (modCount ? '保留 ' + modCount + ' 件改装' : '原厂配置'),
            dur: 1.5, color: '#8fd6a6'
          });
          if (this.audio && this.audio.play) this.audio.play('ui');
        }
        break;
      }
      if (taken) continue;
      // 太久没人捡就清掉，避免地图上积一堆垃圾
      if (it.age > 45) items.splice(i, 1);
    }
  };

  Match.prototype.siteAt = function (pos) {
    for (const s of this.map.sites) {
      const d = Math.hypot(pos[0] - s.pos[0], pos[2] - s.pos[2]);
      // 垂直地图（塔楼 A 在 2F、B 在 3F）：还要比对高度，不能把楼下同坐标算进包点
      if (d <= s.radius && Math.abs((pos[1] || 0) - (s.pos[1] || 0)) <= 1.8) return s;
    }
    return null;
  };

  /**
   * C4 爆炸：范围内人员直接被炸死（CS 规则），并产生爆炸特效
   */
  Match.prototype.explodeBomb = function () {
    const pos = this.bomb.pos || [0, 0, 0];
    const RADIUS = BOMB_BLAST_RADIUS;   // 杀伤半径（米），与撤离判定共用同一个常量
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
        if (e.hasBomb) this.setBombCarrier(e, false);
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

  /** 32 位字符串哈希（纯确定性，不消耗 Math.random） */
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h >>> 0;
  }

  /**
   * 给 Bot 生成一套「属于它自己」的改装。
   *
   * 以前所有 Bot（和玩家）都吃同一份 MODS.getLoadout(id) —— 玩家仓库里没存过就是
   * 空配置，于是满场十把 AK 一个样，看起来像复制粘贴。这里用「实体 id + 武器 id」
   * 算一个稳定哈希，给每把枪挑一套改件：同一个 Bot 的同一把枪永远是这套
   * （不会每局变脸），不同 Bot 之间不重样。
   *
   * ⚠️ 不走 Math.random()：固定种子的全图仿真对随机数消耗顺序极敏感，
   *    这里用纯哈希，不会挪动其他地方的随机序列。
   */
  Match.prototype.botMods = function (e, weaponId) {
    const MO = global.MODS;
    if (!MO || !MO.SLOTS || !MO.partsOf) return null;
    const w = global.WEAPONS ? WEAPONS.get(weaponId) : null;
    const seed = hashStr((e && e.id !== undefined ? e.id : 0) + ':' + weaponId);
    const out = {};
    let any = false;
    for (let i = 0; i < MO.SLOTS.length; i++) {
      const slot = MO.SLOTS[i];
      // 位不适配这把枪（手枪没有枪托/前握把/瞄具位之类）就跳过
      if (w && MO.slotApplies && !MO.slotApplies(slot.id, w)) continue;
      const list = MO.partsOf(slot.id);
      if (!list || list.length < 2) continue;
      const h = (seed ^ (i * 2654435761)) >>> 0;
      // 每个位 2/(n+2) 概率留原厂，其余在「非默认件」里挑一个
      const roll = h % (list.length + 2);
      if (roll < 2) continue;
      const idx = 1 + ((h >>> 8) % (list.length - 1));
      out[slot.id] = list[idx].id;
      any = true;
    }
    return any ? out : null;
  };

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
      else e.weapons[slot] = {
        id: w.id, ammo: w.mag, reserve: w.reserve,
        mods: this.botMods(e, w.id)
      };
      // 新枪按"实际容量"给满（改装过的扩容弹匣也算进去）
      this.fillAmmo(e);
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

    // ---- 角色：决定「买什么」 ----
    //   breach（best）: 预算内买最好的，有多少花多少
    //   support（safe）: CT 优先买拆弹钳，其余按常规
    //   sniper（awp）: 攒钱买 AWP，钱不够就憋着（差太远才买便宜的过渡枪）
    //
    // ⚠️ 这里用 baseRole 而不是 roleNow()：持 C4 的狙击手此刻行为上是「支援防御」
    //    （守包），但它长期定位仍是狙击手 —— 如果因为拿了包就改买 AK，
    //    交出 C4 之后角色就退化成步枪手了，永远等不到 AWP。
    //    行为用 roleNow（临时职责），购买用 baseRole（长期规划）。
    const baseRoleId = (e.bot && e.bot.baseRole) || 'support';
    const roleCfg = (global.BOT_ROLES && global.BOT_ROLES[baseRoleId]) || { buy: 'best' };

    // 主武器
    if (drySlot(1)) {
      if (e.weapons[1]) delete e.weapons[1];      // 打空的旧枪直接丢掉
      if (roleCfg.buy === 'awp') {
        // 精确射手：先把钱攒够 AWP（$4750）
        const awpW = WEAPONS.get('awp');
        const awpPrice = awpW ? awpW.price : 4750;
        if (moneyOf() >= awpPrice) {
          buy('awp');
        } else if (moneyOf() < awpPrice * 0.62) {
          // 离 AWP 还差一半以上 → 先弄把便宜枪，别空手去送
          if (moneyOf() >= 1250) buy('mp9');
        }
        // 中间档（约 $2950~$4749）故意什么都不买：下一回合就够 AWP 了
      } else if (e.team === 'CT') {
        // ⚠️ AK 只有 T 能买、M4 只有 CT 能买：
        //    这里绕过了 BUYMENU 的阵营校验（Bot 直接调本函数），所以必须自己判。
        if (moneyOf() >= 3100) buy('m4');
        else if (moneyOf() >= 1800) buy('galil');
        else if (moneyOf() >= 1250) buy('mp9');
      } else {
        if (moneyOf() >= 2700) buy('ak47');
        else if (moneyOf() >= 1800) buy('galil');
        else if (moneyOf() >= 1250) buy('mp9');
      }
    }
    // 手枪
    if (drySlot(2)) {
      if (e.weapons[2]) delete e.weapons[2];
      buy(e.team === 'CT' ? 'usp' : 'glock');
    }
    // 拆弹器：CT 支援防御手更看重它 → 提到护甲之前买
    if (e.team === 'CT' && baseRoleId === 'support' && !e.hasDefuse && moneyOf() >= 400) {
      buyGear('defuse');
    }
    // 护甲
    if (e.armor <= 0) {
      if (moneyOf() >= 1000) buyGear('kevlar_helmet');
      else if (moneyOf() >= 650) buyGear('kevlar');
    }
    // 拆弹器（其余角色按原来的顺序买）
    if (e.team === 'CT' && !e.hasDefuse && moneyOf() >= 400) buyGear('defuse');
    // 手雷（受每类上限与总数 4 限制，不能无限囤）
    const cap = WEAPONS.GRENADE_CAP || { he: 1, smoke: 1, flash: 2, total: 4 };
    const gTotal = () => (e.grenades.he || 0) + (e.grenades.smoke || 0) + (e.grenades.flash || 0);
    const canTake = (t) => (e.grenades[t] || 0) < (cap[t] || 1) && gTotal() < (cap.total || 4);
    // 正在攒 AWP 的精确射手不囤雷 —— 一颗雷就可能让 AWP 晚一整回合
    const savingForAwp = roleCfg.buy === 'awp' && !e.weapons[1];
    // 三种都补上：HE 炸人、闪光配合前压、烟雾掩护拆弹 / 进攻包点。
    // 以前只买 HE + 烟雾，Bot 手里永远没有闪光弹；门槛也从"一次性攒够 900"
    // 改成按单件价格判断，否则中等经济时 Bot 一颗雷都不买。
    if (!savingForAwp) {
      if (canTake('flash') && moneyOf() >= 200) buy('flash');
      if (canTake('flash') && moneyOf() >= 200) buy('flash');
      if (canTake('he') && moneyOf() >= 300) buy('he');
      if (canTake('smoke') && moneyOf() >= 300) buy('smoke');
    }
    // 买完统一切到最有利的武器（主武器 > 手枪 > 刀）
    e.selectBestWeapon();
  };

  global.Match = Match;
})(window);
