/* ============================================================
   bots.js — Bot 智能体（感知 / 寻路 / 瞄准 / 交火 / 战术）
   全局命名空间: BotController
   ============================================================ */
(function (global) {
  'use strict';

  /* ⚠️ 单一难度（不再分简单/普通/困难）——数值经过实测校准：
     反应时间 / 转身速度取原「普通」档。
     真正的「人类感」来自 aimAndShoot 里的两点：
       1) 默认瞄**躯干中心**（人体中心质量）而不是头，偶尔才瞄头/腰；
       2) 按距离增长的误差 + 持久随机偏移（每 1~2 秒重采样一次）。
     ⚠️ err 不要调太大：它会同时喂进「开枪门槛」的准心对齐判断，err 一大
     Bot 的准心一直在目标外晃，迟迟不开枪（观感就是「见到人不开枪」）。
     「随机性」主要由 aimPartBias（瞄胸/头/腰）承担，err 只做小幅抖动。 */
  const DIFF = { react: 0.42, err: 0.052, turn: 6.5, aggro: 0.72, hearing: 34, skillTime: 1.35 };

  /* ============================================================
     角色（Role）
     ------------------------------------------------------------
     在「区域安全度矩阵 + 队内情报共享」这套统一框架之上，再加一层性格差异：
     同一份情报，不同角色的 Bot 反应不同，而不是全队一个模子。

       突破侦察：主动找人、抢交火、买预算内最好的装备，目击情报第一时间共享
       支援防御：守点为主，等突破手的枪声/目击情报再压上去；CT 更爱买拆弹钳
       精确射手：攒钱买 AWP、蹲远点；敌我差距悬殊时避战保枪

     ⚠️ 角色分两层：
        baseRole —— 开局（或换边）按阵营配比分到的「这一局他是谁」
        roleNow() —— 当前生效角色：拿到 AWP 临时变精确射手，丢掉自动还原；
                     T 拿到 C4 临时变支援防御（护送/守包），交出 C4 后还原。
        记分板显示 baseRole，动态变化时显示成「支援 → 狙击」，一眼看得懂。
     ============================================================ */
  const ROLES = {
    breach: {
      id: 'breach', name: '突破侦察', short: '突破',
      // 交火效用**偏置**（叠在 scoreCombatModes 的基础分上，不是替换）
      pushBias: 1.5, peekBias: -0.1, kiteBias: -0.55,
      investigate: 1.45,   // >1 = 更愿意朝枪声/情报点跑
      roam: 1.55,          // 换区巡逻意愿（会去除 DWELL_LIMIT，越大越爱换区）
      buy: 'best'
    },
    support: {
      id: 'support', name: '支援防御', short: '支援',
      pushBias: -0.75, peekBias: 0.55, kiteBias: 0.45,
      investigate: 0.7,
      roam: 0.55,
      buy: 'safe'
    },
    sniper: {
      id: 'sniper', name: '精确射手', short: '狙击',
      pushBias: -1.7, peekBias: 0.95, kiteBias: 0.3,
      investigate: 0.5,
      roam: 0.4,
      buy: 'awp'
    }
  };

  /** 阵营角色配比（用户指定）：T 60/20/20，CT 40/40/20 */
  const ROLE_MIX = {
    T:  { breach: 0.60, support: 0.20, sniper: 0.20 },
    CT: { breach: 0.40, support: 0.40, sniper: 0.20 }
  };

  /**
   * 按阵营配比分配角色（最大余数法）
   * 先各自取整，剩余名额按小数部分从大到小补 —— 保证：
   *   ① 返回长度恰好等于 count
   *   ② 结果最接近目标比例（不会出现 4 人队分不出狙击手的情况）
   */
  function allocateRoles(team, count) {
    const mix = ROLE_MIX[team] || ROLE_MIX.T;
    const keys = ['breach', 'support', 'sniper'];
    if (count <= 0) return [];
    const items = keys.map(function (k) {
      const exact = (mix[k] || 0) * count;
      return { k: k, exact: exact, n: Math.floor(exact) };
    });
    let left = count - items.reduce(function (a, it) { return a + it.n; }, 0);
    items.slice().sort(function (a, b) {
      return (b.exact - b.n) - (a.exact - a.n);
    }).forEach(function (it) { if (left > 0) { it.n++; left--; } });
    const out = [];
    for (const it of items) for (let i = 0; i < it.n; i++) out.push(it.k);
    return out;
  }

  /** C4 是否「掉在地上可拾取」：安放后 / 有人携带 / 已爆炸一律不算。
   *  兼容诊断脚本里的简化 match 桩（没有 isDroppedBomb 方法）。 */
  /* ============================================================
     v2.0 团队大脑（Team Brain）
     - 只聚合「公开事件」与队友真实目击（teamIntel.reports 的 enemy/gunfire/death）
     - 不保存、不查询敌人实时坐标；所有数值都可从事件快照重建
     - 所有时间/进度都由确定性哈希或事件时间戳驱动，不额外消耗 Math.random
     ============================================================ */
  const ROLE_FIGHT = {
    breach: { react: 0.90, burst: 1.0, err: 1.05 },
    support: { react: 1.06, burst: 1.0, err: 0.94 },
    sniper: { react: 1.22, burst: 0.72, err: 0.88 }
  };
  function hash01(a, b) {
    const v = Math.sin((a | 0) * 12.9898 + (b | 0) * 78.233 + 4.1414) * 43758.5453;
    return v - Math.floor(v);
  }
  function teamBrain(m, team) {
    if (!m) return { round: -1, liveAt: -1, executeAt: 0, contactT: -99, contactPos: null,
      alive: 0, tradeAt: -99, nextNadeAt: -99, _at: -99 };
    let tb = m._teamBrain;
    if (!tb) tb = m._teamBrain = {};
    let b = tb[team];
    if (!b) b = tb[team] = { round: -1, liveAt: -1, executeAt: 0, contactT: -99,
      contactPos: null, alive: 0, tradeAt: -99, nextNadeAt: -99, _at: -99 };
    if (b.round !== m.round) {
      b.round = m.round; b.liveAt = -1; b.executeAt = 0; b.contactT = -99;
      b.contactPos = null; b.alive = 0; b.tradeAt = -99; b.nextNadeAt = -99; b._at = -99;
    }
    return b;
  }
  function syncTeamBrain(b, m, team, now) {
    if (now - b._at < 0.2) return b;
    b._at = now;
    const list = (m.teams && m.teams[team]) || [];
    let alive = 0;
    for (let i = 0; i < list.length; i++) if (list[i].alive) alive++;
    // 队友阵亡是公开事件（击杀播报）→ 触发「补枪/换位」窗口
    if (b.alive > 0 && alive < b.alive) b.tradeAt = now;
    b.alive = alive;
    if (m.phase === 'live' && b.liveAt < 0) b.liveAt = now;
    if (!b.executeAt && b.liveAt >= 0) {
      b.executeAt = b.liveAt + 9 + hash01(m.round || 0, team === 'T' ? 11 : 23) * 6;
    }
    if (m.teamIntel) {
      const it = m.teamIntel(team);
      const reps = it && it.reports;
      if (reps) {
        let ct = -99, cp = null;
        for (let i = reps.length - 1; i >= 0; i--) {
          const r = reps[i];
          if (r.kind !== 'enemy' || r.src === team) continue;
          if (r.t <= b.liveAt || r.t <= ct) continue;
          ct = r.t; cp = [r.pos[0], r.pos[1] || 0, r.pos[2]];
        }
        if (cp) {
          b.contactT = ct; b.contactPos = cp;
          // 有接触 → 提前执行（最早在回合开始 2.5 秒后），不靠全知
          if (ct >= b.liveAt) {
            const early = Math.max(b.liveAt + 2.5, ct + 1.6);
            if (b.executeAt && early < b.executeAt) b.executeAt = early;
          }
        }
      }
    }
    return b;
  }

  function bombDropped(m) {
    if (!m || !m.bomb) return false;
    if (m.isDroppedBomb) return m.isDroppedBomb();
    const b = m.bomb;
    return m.mode !== 'tdm' && !!b.dropped && !b.planted &&
      !b.carrier && !b.exploded && !!b.pos;
  }

  function BotController(entity, match, opts) {
    opts = opts || {};
    this.e = entity;
    this.match = match;
    this.cfg = DIFF;   // 统一难度，忽略任何遗留的 difficulty 参数
    // 基础角色：由 Match.assignRoles() 在开局 / 换边时按阵营配比分配
    this.baseRole = ROLES[opts.role] ? opts.role : 'support';
    this._adv = 0; this._advAt = -99;   // 敌我差距缓存
    this.state = 'idle';
    this.path = [];
    this.pathIndex = 0;
    this.repathTimer = 0;
    this.target = null;
    this.targetVisible = false;
    this.lostTime = 0;
    this.reactTimer = 0;
    this.aimTime = 0;
    this.perceptTimer = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1;
    this.strafeTimer = 0;
    this.stuckTimer = 0;
    this.lastPos = entity.pos.slice();
    this.objective = null;
    this.fireHold = 0;
    this.watchYaw = entity.yaw;
    this.burstPause = 0;
    this.burstCount = 0;
    this.plantTimer = 0;
    // ---- 战术智能（避免原地左右平移）----
    this.combatTimer = 0;        // 交火节奏计时
    this.combatMode = 'peek';    // push(前压) / kite(拉后) / peek(探头)
    this.settleTimer = 0;        // 急停瞄准计时（只停很短，不能一直站着）
    this.coverPoint = null;      // 缓存的掩体点
    this.coverTimer = 0;         // 掩体重算节流
    this.lastSoundPos = null;    // 最近一次枪声方位
    this.lastSoundTime = -99;
    this.lastStepPos = null;     // 最近一次脚步声方位（穿墙可闻，只用于查探）
    this.lastStepTime = -99;
    this._scatterCache = null;   // 分路点缓存（避免每帧跑 COL/NAV）
    this._scatterAt = -99;
    this.globalStuck = 0;        // 全局静止计时（任何状态都统计）
    this.lastPosForStuck = null;
    this.escapeTimer = 0;        // 脱困方向保持计时
    this.coverAge = 0;
    this.lastKnownPos = null;    // 目标失去视线时的最后位置（防透视）
    this.memAge = 0;             // 失去视线后过了多久（用于给"记忆"加不确定性）
    this.visStreak = 0;          // 连续看得见目标的时长（防"1 帧瞥见就开枪"）
    this.muzzleBlocked = 0;      // 枪口被挡计时（挡久了放下枪，别对着墙）
    this.stuckWindowTime = 0;    // 卡住滑动窗口计时
    this.stuckWindowStart = null;
    this.forcedObjective = null; // 脱困期间强制走向的新目标
    this.stuckEscapes = 0;
    // ---- 区域安全度 / 队内共享情报 / 换区巡逻 ----
    this.areaIdx = -1;           // 当前所在的矩阵格子
    this.areaDwell = 0;          // 在同一格子里待了多久
    this.patrolGoal = null;      // 换区目标
    this.patrolTimer = 0;
    this.intelReportTimer = 0;   // 目击敌人上报节流
    this.investigatePos = null;  // 枪声查探点
    this.evacGoal = null;        // C4 撤离点
    // ---- 投掷物战术 ----
    this.nadeTimer = 6 + Math.random() * 6;      // 开局错峰，别全队同一秒一起丢（也降低整体投掷频率）
    this.nadeAvoidUntil = -99;                   // HE 出手后短暂别往爆心冲
    this.nadeAvoidPos = null;
    this.lastNadeType = null;
    this.nadePlan = null;                        // 最近一次投掷决策（调试 / 断言用）
    // A* 边权：低安全度 / 高环境危险的格子更「贵」，Bot 自然绕开
    this.pathCost = (a, b) => {
      const mm = this.match;
      if (!mm || !mm.teamIntel) return 1;
      const it = mm.teamIntel(entity.team);
      return 1 + 0.55 * (1 - it.safetyAt(b)) + 1.7 * it.hazardAt(b);
    };
    // 瞄准误差：必须是**持久偏移**而不是每帧随机数。
    // 每帧 Math.random() 会让视角在 60Hz 下随机抖动 ——
    // 玩家死后观战 Bot 时看到的就是「视角疯狂抽搐」。
    this.aimOffYaw = 0;
    this.aimOffPitch = 0;
    this.aimOffTargetYaw = 0;
    this.aimOffTargetPitch = 0;
    this.aimOffTimer = 0;
    this.aimPartBias = 0;        // 「瞄哪一段身体」的持久垂直偏移（米），偶尔头/偶尔腰
    this.aimPartBiasTimer = 0;   // 下次重采样上述偏好的倒计时（1~2 秒，拟真微调）
    this.flinch = 0;             // 受击手抖强度 0..1，随时间衰减（拟真）
    this.scanPhase = 0;          // 守点扫视相位（确定性，用 spread 做去同步）
    this.scanGlance = 0;         // 守点「回头查身后」剩余时长
    this.scanGlanceDir = 0;      // 回头方向（±2.6 rad）
    this.scanGlanceCd = 4;       // 下次回头查身后的倒计时（确定性）
    // ---- v2.0 情报融合（多来源 + 置信度随时间衰减）----
    this.contacts = [];          // {kind:'sight'|'sound'|'step'|'gunfire'|'hurt', pos, t, conf, ttl}
    this.lastKnownTime = -99;    // 最后确认目击目标的时刻
    this.lastKnownConf = 0;      // 该记忆当前置信度（用于决策，不读目标实时位置）
    this.hurtAt = null;          // 最近受击时刻（只作事件，不携带攻击者坐标）
    this.hurtAimPos = null;      // 受击后结合合法线索推断的威胁方位（可能为 null）
    this.hurtAimUntil = -99;
    this.reloadTimer = 0;        // 脱战换弹检查节流
  }

  BotController.prototype.setDifficulty = function () { /* 已取消难度分级：统一难度，此方法保留为空实现供旧代码兼容 */ };

  /** 受击回执：被打中时短暂手抖（拟真），不接收攻击者坐标 —— 只影响自己的瞄准误差 */
  BotController.prototype.onDamaged = function (dmg) {
    // 伤害越大抖得越厉害；连续受击在 flinch 基础上叠加（上限 1.6）
    const kick = Math.min(1.0, 0.25 + (dmg || 10) / 60);
    this.flinch = Math.max(this.flinch, kick);
    // 记录受击时刻：navigate 用它做「被打中后短暂下蹲缩头」的反应（flinch 衰减太快不适合当计时器）
    const m = this.match;
    const now = m ? m.time : 0;
    this.lastHurtAt = now;
    this.hurtAt = now;
    // 受击方向不是服务器给的坐标：只结合「当时已经合法掌握」的枪声/脚步/队友目击报告
    // 来推断威胁大致方位（绝不读攻击者的实时坐标）。没有线索就不瞎指方向。
    let p = null;
    if (this.lastSoundPos && m && now - this.lastSoundTime < 2.5) p = this.lastSoundPos;
    if (!p && this.lastStepPos && m && now - this.lastStepTime < 1.5) p = this.lastStepPos;
    if (!p && m && m.teamIntel) {
      const reps = m.teamIntel(this.e.team).reports;
      if (reps) for (let i = reps.length - 1; i >= 0; i--) {
        const r = reps[i];
        if (r.kind !== 'enemy' && r.kind !== 'gunfire') continue;
        if (now - r.t > 2.5 || now - r.t < 0) continue;
        if (M.v3dist(this.e.pos, r.pos) > 40) continue;
        p = r.pos; break;
      }
    }
    if (p) {
      this.hurtAimPos = [p[0], p[1] || 0, p[2]];
      this.hurtAimUntil = now + 2.4;
      this.remember('hurt', p, 0.6, 4);
    }
  };

  /** 写入一条带置信度/时效的情报。同源近邻合并，避免长期堆积。 */
  BotController.prototype.remember = function (kind, pos, conf, ttl) {
    if (!pos || !isFinite(pos[0]) || !isFinite(pos[2])) return;
    const now = this.match ? this.match.time : 0;
    const c = { kind: kind, pos: [pos[0], pos[1] || 0, pos[2]], t: now,
      conf: conf, ttl: ttl || 6 };
    const list = this.contacts;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o.kind === kind &&
          Math.hypot(o.pos[0] - c.pos[0], o.pos[2] - c.pos[2]) < 3) { list[i] = c; return; }
    }
    list.push(c);
    if (list.length > 8) list.shift();
  };
  BotController.prototype.decayContacts = function () {
    const now = this.match ? this.match.time : 0;
    const list = this.contacts;
    for (let i = list.length - 1; i >= 0; i--) {
      if (now - list[i].t >= list[i].ttl) list.splice(i, 1);
    }
  };
  /** 当前置信度最高的情报（按 conf × (1 - age/ttl) 衰减） */
  BotController.prototype.bestContact = function (kind) {
    const now = this.match ? this.match.time : 0;
    let best = null, bs = 0;
    for (let i = 0; i < this.contacts.length; i++) {
      const c = this.contacts[i];
      if (kind && c.kind !== kind) continue;
      const age = now - c.t;
      const v = c.conf * (1 - age / c.ttl);
      if (v > bs) { bs = v; best = c; }
    }
    return best;
  };

  /* ---------------- 角色访问器 ---------------- */

  /**
   * 当前生效角色（动态覆盖）
   *   - 主武器槽是 AWP → 精确射手（丢掉 AWP 自动还原 baseRole）
   *   - T 方持有 C4 → 支援防御（护送/守包；交出 C4 后还原）
   * 用「主武器槽」而不是「手上拿的枪」判断 AWP：
   * 切手枪/刀不该算失去 AWP，切回来还是要蹲点打狙。
   */
  BotController.prototype.roleNow = function () {
    const e = this.e;
    const main = e && e.weapons ? e.weapons[1] : null;
    if (main && main.id === 'awp') return 'sniper';
    if (e && e.hasBomb && e.team === 'T') return 'support';
    return this.baseRole || 'support';
  };

  /** 当前角色的行为配置 */
  BotController.prototype.roleCfg = function () {
    return ROLES[this.roleNow()] || ROLES.support;
  };

  /** 当前角色中文名（记分板 / 调试用） */
  BotController.prototype.roleName = function () {
    return this.roleCfg().name;
  };

  /** 基础角色中文名 */
  BotController.prototype.baseRoleName = function () {
    return (ROLES[this.baseRole] || ROLES.support).name;
  };

  /**
   * 敌我差距：正数＝我方占优，负数＝劣势。
   * 用「存活人数 + 手上装备价值 + 是否有甲」粗略衡量，
   * 不读任何敌方视野信息（只用公开的存活状态与武器价格）。
   * 0.6 秒缓存，避免每帧遍历两队。
   */
  BotController.prototype.teamAdvantage = function () {
    const m = this.match;
    if (!m || !m.teams) return 0;
    const now = m.time || 0;
    if (now - this._advAt < 0.6) return this._adv;
    this._advAt = now;
    const foeTeam = this.e.team === 'T' ? 'CT' : 'T';
    const worth = function (arr) {
      let s = 0;
      for (const x of arr) {
        if (!x.alive) continue;
        const w = x.weapon ? x.weapon() : null;
        s += 1 + (w && w.price ? Math.min(2.2, w.price / 2600) : 0.45) + (x.armor > 0 ? 0.25 : 0);
      }
      return s;
    };
    const mine = worth(m.teams[this.e.team] || []);
    const foes = worth(m.teams[foeTeam] || []);
    this._adv = mine - foes;
    return this._adv;
  };

  /** 精确射手在「敌我差距悬殊」时是否应该避战保枪 */
  BotController.prototype.shouldAvoidFight = function () {
    if (this.roleNow() !== 'sniper') return false;
    // 差距超过约 1.5 个「人+装备」单位就判定为悬殊劣势
    return this.teamAdvantage() <= -1.5;
  };

  /* ---------------- 主循环 ---------------- */
  BotController.prototype.update = function (dt, ctx) {
    const e = this.e;
    if (!e.alive) {
      e.wish.f = 0; e.wish.r = 0; e.wish.fire = false;
      return;
    }
    // 购买阶段双方冻结：Bot 也不能提前跑出出生点（与本地玩家规则一致）
    const m = ctx && ctx.match;
    if (m && m.mode !== 'tdm' && m.phase === 'freeze') {
      e.wish.f = 0; e.wish.r = 0; e.wish.fire = false;
      e.wish.use = false; e.wish.jump = false; e.wish.crouch = false;
      e.vel[0] = 0; e.vel[2] = 0;
      return;
    }
    e.wish.use = false;
    // 每帧确认手上是最有利的武器：买枪后 / 换弹间隙 / 主武器打空时自动切
    // （只在真正需要换时才 switchSlot，避免反复触发切枪延迟）
    this.weaponCheckTimer = (this.weaponCheckTimer || 0) - dt;
    if (this.weaponCheckTimer <= 0) {
      this.weaponCheckTimer = 0.4;
      // ⚠️ 正在安放时不能换枪：安放要求 C4 拿在手上（slot 7），
      //    这里每 0.4 秒 selectBestWeapon 一次会把 C4 换成步枪，
      //    安放进度被反复打断 —— 表现为「Bot 到了包点却永远不下包」。
      if (this.state !== 'planting') e.selectBestWeapon();
    }
    this.fireHold = Math.max(0, (this.fireHold || 0) - dt);
    // v2.0：脱战且弹匣见底 → 提前换弹（不等到打空被反杀）；交火/下包/拆包时不换
    this.reloadTimer -= dt;
    if (this.reloadTimer <= 0) {
      this.reloadTimer = 0.8;
      const st = e.weaponState ? e.weaponState() : null;
      const wd = e.weaponDef && st ? e.weaponDef(st) : null;
      if (st && wd && wd.cls !== 'melee' && wd.mag > 0 && st.ammo > 0 && st.reserve > 0 &&
          st.ammo <= Math.max(1, Math.floor(wd.mag * 0.25)) && e.reloading <= 0 &&
          !(this.target && this.targetVisible) &&
          m && m.time - (e.lastFireVisual || -99) > 1.2 &&
          this.state !== 'planting' && this.state !== 'defuse') {
        e.reload();
      }
    }
    this.perceive(dt, ctx);
    this.decide(dt, ctx);
    this.tryGrenade(dt, ctx);   // 投掷物决策（不动 slot，不打断开火）
    this.navigate(dt, ctx);
    this.aimAndShoot(dt, ctx);
  };

  /* ---------------- 感知 ---------------- */
  BotController.prototype.perceive = function (dt, ctx) {
    const e = this.e;
    const eye = e.eyePos();
    const m = this.match;
    this.decayContacts();

    // 被闪光致盲：立刻失去视觉目标（仍能听到枪声/脚步），也不能再锁定新目标
    const blinded = e.flash > 0;
    if (blinded && this.target) {
      this.target = null;
      this.targetVisible = false;
      this.lastKnownPos = null;
      this.aimTime = 0; this.memAge = 0; this.visStreak = 0;
    }

    // 亲眼看见敌人 → 把这条情报上报给全队共享（只报确证可见的，绝不读敌人实时坐标）
    this.intelReportTimer -= dt;
    if (this.target && this.targetVisible && this.intelReportTimer <= 0 && m && m.reportIntel) {
      this.intelReportTimer = 0.45;
      m.reportIntel(e.team, {
        kind: 'enemy', pos: [this.target.pos[0], this.target.pos[1] || 0, this.target.pos[2]],
        t: m.time, src: this.target.team
      });
      this.lastKnownTime = m.time;
      this.lastKnownConf = 1;
      this.remember('sight', this.target.pos, 1, 6);
    }

    // 目标可见性每帧刷新（只对当前目标做一次射线）
    if (this.target) {
      // ⚠️ 目标已经死了 → 立刻解绑，别把尸体当威胁：
      //    以前要等 lostTime 攒到 1.8 秒才清 target，期间 Bot 会朝尸体方向
      //    警戒、把尸体位置写进 lastKnownPos，玩家看到的就是「对尸体有反应」。
      if (!this.target.alive) {
        this.target = null;
        this.targetVisible = false;
        this.lastKnownPos = null;
        this.aimTime = 0; this.memAge = 0; this.visStreak = 0;
        this.aimOffTargetYaw = 0; this.aimOffTargetPitch = 0;
      } else if (COL.visible(eye, this.target.eyePos())) {
        if (!this.targetVisible) {
          const rfx = ROLE_FIGHT[this.roleNow()] || ROLE_FIGHT.support;
          this.reactTimer = this.cfg.react * rfx.react * (0.7 + Math.random() * 0.6);
          this.aimTime = 0; this.aimPartBiasTimer = 0;
        }
        this.targetVisible = true;
        this.lostTime = 0;
        this.memAge = 0;
        this.visStreak += dt;
        this.aimTime += dt;
      } else {
        // 刚失去视线 → 记下最后已知位置；之后 Bot 只会看向这里，
        // 不会继续「透视」般精确跟着墙后的目标实时移动
        if (this.targetVisible) {
          this.lastKnownPos = [this.target.pos[0], this.target.pos[1], this.target.pos[2]];
          this.lastKnownTime = m.time;
          this.lastKnownConf = 1;
          this.remember('sight', this.target.pos, 0.95, 6);
        }
        this.lostTime += dt;
        this.memAge += dt;
        this.visStreak = 0;
        this.targetVisible = false;
        this.aimOffTargetYaw = 0; this.aimOffTargetPitch = 0;
        // 记忆窗口：默认 1.8 秒（墙后目标，久盯墙像透视）。
        // 被烟雾挡住（只挡烟、无墙）时拉长到 6 秒 —— 穿烟需要时间，
        // 别 1.8 秒就放弃目标，否则 Bot 走到烟边就折返。
        const smokeBlocked = global.COL && COL.smokeOnly && COL.smokeOnly(eye, this.target.eyePos());
        const memWindow = smokeBlocked ? 6.0 : 1.8;
        if (this.lostTime > memWindow) { this.target = null; this.aimTime = 0; this.lastKnownPos = null; this.memAge = 0; }
      }
    }

    // 全场扫描按频率节流，避免每帧做 N 次射线
    this.perceptTimer -= dt;
    if (this.perceptTimer > 0) return;
    this.perceptTimer = 0.08;

    // 第一遍：找最近的「刚开过枪」的敌人（枪声穿墙，所以不看视线）
    let sound = null, soundD = Infinity;
    for (const other of ctx.entities) {
      if (other === e || !other.alive || other.team === e.team) continue;
      const d = M.v3dist(eye, other.eyePos());
      if (d > this.cfg.hearing * 1.6) continue;
      if (m.time - (other.lastFireVisual || -99) < 0.7 && d < soundD) { sound = other; soundD = d; }
    }
    if (sound) {
      this.lastSoundPos = [sound.pos[0], sound.pos[1], sound.pos[2]];
      this.lastSoundTime = m.time;
      this.remember('sound', sound.pos, 0.75, 5);
    }
    // 脚步声感知：跑动 = 响、静步 = 轻、蹲行 = 无声（与 CS 的听觉规则一致，穿墙可闻）。
    // 和枪声一样是「事件快照」级别的线索：只给大概方向 + 误差，绝不精确锁定。
    let step = null, stepD = Infinity;
    for (const other of ctx.entities) {
      if (other === e || !other.alive || other.team === e.team) continue;
      if (other.crouching) continue;                       // 蹲行不发声
      const spd = other.speed ? other.speed() : 0;
      if (spd < 1.0) continue;                              // 基本没动，不产生脚步
      const quiet = !!other.walking;                        // 静步：可闻范围更小
      const r = (quiet ? 0.42 : 1.0) * this.cfg.hearing * 0.75;
      const d = M.v3dist(eye, other.eyePos());
      if (d > r) continue;
      if (d < stepD) { stepD = d; step = other; }
    }
    if (step) {
      // 加确定性「误差」：只给大概方向，避免精确锁定。用 id + 时间做散列，
      // 不消耗 Math.random —— 固定种子仿真对 RNG 消耗顺序敏感，必须确定性。
      let sid = 7;
      const sr = step.id != null ? step.id : 0;
      if (typeof sr === 'string') { for (let i = 0; i < sr.length; i++) sid = (sid * 31 + sr.charCodeAt(i)) | 0; }
      else sid = sr | 0;
      const b = Math.floor(m.time * 2);
      const jx = Math.sin(sid * 12.9898 + b * 78.233) * 2;
      const jz = Math.sin(sid * 39.425 + b * 39.425) * 2;
      this.lastStepPos = [step.pos[0] + jx, step.pos[1] || 0, step.pos[2] + jz];
      this.lastStepTime = m.time;
      this.remember('step', this.lastStepPos, 0.5, 3);
    }
    // 队内共享：队友听到 / 打出的枪声也会传到我这里。
    // 这是「事件快照」而不是敌人坐标，所以不算透视；连发越密的交火越吸引人。
    if (m && m.teamIntel) {
      const gf = m.teamIntel(e.team).bestGunfire(e.pos, m.time);
      if (gf && gf.t >= this.lastSoundTime) {
        this.lastSoundPos = gf.pos.slice();
        this.lastSoundTime = gf.t;
        this.lastSoundScore = gf.score;
        this.remember('gunfire', gf.pos, 0.7, 6);
      }
    }

    // 被闪光致盲：失去视觉，不能锁定新目标（上面的枪声/脚步线索仍保留）
    if (blinded) return;

    // 第二遍：只在「视野内 + 有视线」时锁定目标
    let best = null, bestD = Infinity;
    const fwd = e.forward();
    for (const other of ctx.entities) {
      if (other === e || !other.alive || other.team === e.team) continue;
      const oEye = other.eyePos();
      const d = M.v3dist(eye, oEye);
      if (d > this.cfg.hearing) continue;

      const dir = [oEye[0] - eye[0], oEye[1] - eye[1], oEye[2] - eye[2]];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const dot = (dir[0] * fwd[0] + dir[1] * fwd[1] + dir[2] * fwd[2]) / len;
      const ang = Math.acos(M.clamp(dot, -1, 1));
      // 视锥：正常约 ±70°；刚开过枪的（有枪声）放宽到 ±137°
      const coneLimit = (other === sound) ? 2.4 : 1.2;
      // ⚠️ 旧版「8 米内无视视锥」等于背后长眼：玩家绕后还没出声就被锁定。
      //    现在背后（>115°）只有在**极近（3.5m）或有枪声**时才会被察觉。
      if (ang > coneLimit) {
        const behind = ang > 2.0;
        if (!(other === sound || (behind && d < 3.5) || (!behind && d < 8))) continue;
      }
      if (!COL.visible(eye, oEye)) continue;
      if (d < bestD) { bestD = d; best = other; }
    }
    if (best && best !== this.target) {
      this.target = best;
      this.targetVisible = true;
      this.lostTime = 0;
      this.memAge = 0;
      this.visStreak = 0;      // 刚锁定还没"看清"，需要连续可见才能开枪
      this.aimTime = 0;
      this.aimPartBiasTimer = 0;   // 换目标立即重采样瞄准段位，避免沿袭上一目标的偏好
      const rfx = ROLE_FIGHT[this.roleNow()] || ROLE_FIGHT.support;
      this.reactTimer = this.cfg.react * rfx.react * (0.7 + Math.random() * 0.6);
    }
  };

  /* ---------------- 战术决策 ---------------- */
  BotController.prototype.decide = function (dt, ctx) {
    const e = this.e;
    const m = this.match;

    if (m.phase === 'warmup' || m.phase === 'freeze' || m.phase === 'end' || m.phase === 'over') {
      this.state = 'idle';
      e.wish.f = 0; e.wish.r = 0; e.wish.fire = false;
      return;
    }

    // ---- 优先级（从高到低）：保命撤离 > 交火枪声 > 换区巡逻 > 常规任务 ----
    this.trackDwell(dt, m);
    if (m.shouldEvacuateBomb && m.shouldEvacuateBomb(e)) {
      if (!this.evacGoal) this.evacGoal = m.evacPoint ? m.evacPoint(e) : null;
      this.state = 'evacuate';
      this.objective = this.evacGoal;
      this.patrolGoal = null;
      return;
    }
    this.evacGoal = null;

    // ---- 精确射手：敌我差距悬殊时避战保枪 ----
    // 需求：劣势时倾向于避免交战、躲避敌人、保存装备。
    // 只有敌人已经贴到脸上（9m 内且可见）才还手；否则往安全区退，
    // 把 AWP 和护甲留到下回合 / 下一波。
    if (this.shouldAvoidFight()) {
      const t = this.target;
      const closeThreat = !!(t && this.targetVisible && M.v3dist(e.pos, t.pos) < 9);
      if (!closeThreat) {
        const safe = m.pickPatrolArea ? m.pickPatrolArea(e, this.areaIdx) : null;
        if (safe) {
          this.state = 'retreat';
          this.objective = safe;
          this.patrolGoal = null;
          return;
        }
      }
    }

    // ---- v2.0：刚挨打（2.2 秒内）且没看到人 → 根据当时已有的合法线索反查/警戒 ----
    // 受击本身只提供一个「事件时刻」，不含攻击者坐标；方向来自枪声/脚步/队友目击。
    if (!this.targetVisible && this.hurtAt != null && m.time - this.hurtAt < 2.2 &&
        !this.criticalTask(m) && this.hurtAimPos && m.time <= this.hurtAimUntil) {
      const hp = this.hurtAimPos;
      const hd = M.v3dist(e.pos, hp);
      if (hd > 3 && hd < 30) {
        this.investigatePos = [hp[0], hp[1] || 0, hp[2]];
        this.state = 'investigate';
        this.objective = this.investigatePos;
        this.patrolGoal = null;
        return;
      }
    }

    if (this.tryInvestigate(m)) { this.patrolGoal = null; return; }
    // 穿烟：目标还活着但被烟雾挡住（只挡烟、没挡墙）→ 朝最后已知位置压过去。
    // 烟雾可通行，穿过去就能重新看到目标；否则 Bot 会在烟外傻站着不动（玩家
    // 一颗烟就把 Bot 全部废掉）。
    if (this.target && this.target.alive && !this.targetVisible && this.lastKnownPos &&
        !this.criticalTask(m) && global.COL && COL.smokeOnly) {
      const lp = this.lastKnownPos;
      if (COL.smokeOnly(e.eyePos(), [lp[0], (lp[1] || 0) + 1.2, lp[2]])) {
        const sd = M.v3dist(e.pos, lp);
        if (sd > 3 && sd < 35) {
          this.state = 'to_site';
          this.objective = [lp[0], lp[1] || 0, lp[2]];
          return;
        }
      }
    }
    // 脚步声查探：只在「闲逛/巡逻」（真正空闲）时循声摸过去查；守点/推点的 Bot
    // 不因一个脚步就离岗/放弃进攻（实测会拆散队伍、压低下包率）。脚步够近才去。
    if (!this.target && (this.state === 'idle' || this.state === 'patrol') &&
        this.lastStepPos && m.time - this.lastStepTime < 2.5 && !this.criticalTask(m)) {
      const sd = M.v3dist(e.pos, this.lastStepPos);
      if (sd > 3 && sd < 16) {
        this.investigatePos = [this.lastStepPos[0], this.lastStepPos[1] || 0, this.lastStepPos[2]];
        this.state = 'investigate';
        this.objective = this.investigatePos;
        return;
      }
    }
    if (this.tryRotateArea(dt, m)) return;
    this.patrolGoal = null;

    // ---- 回合剧本：开局分路 / 集结 / 架枪 ----
    if (this.applyPlan(dt, m, ctx)) return;

    // 团队竞技：没有包点概念，改为在地图上巡游找敌
    // （否则所有 Bot 会在唯一的中央包点挤成一团）
    if (m.mode === 'tdm') {
      if (this.state === 'patrol' && this.patrolTimer > 0 && this.objective) return;
      this.tdmRoamTimer = (this.tdmRoamTimer || 0) - dt;
      if (this.tdmRoamTimer <= 0 || !this.tdmRoamGoal) {
        this.tdmRoamTimer = 6 + Math.random() * 8;
        const p = NAV.randomPoint(e.pos, 28);
        this.tdmRoamGoal = p || [0, 0, 0];
      }
      this.state = 'to_site';
      this.objective = this.tdmRoamGoal;
      return;
    }

    // 炸弹已安放
    if (m.bombPlanted) {
      if (e.team === 'CT') {
        const bp = m.bombPos;
        if (!bp) { this.state = 'hold'; this.objective = null; return; }
        if (M.v3dist(e.pos, bp) < 1.7) { this.state = 'defuse'; e.wish.use = true; return; }
        // ⚠️ 旧版所有 CT 都把 objective 设成 C4 脚下，整队一窝蜂挤到爆心，
        //    观感就像「把已安放的 C4 当成了掉落物去捡」，而且倒计时一到全被炸死。
        //    现在只派一名拆弹手过去；其余 CT 不再原地发呆，而是去包点外围警戒
        //    （掩护拆弹手），否则垂直地图（运河 B 点二层）里拆弹手孤军爬坡
        //    会被 T 居高临下集火，反复送人头，观感就是「CT 不去拆弹」。
        if (this.chooseDefuser(m, ctx) === e) {
          this.state = 'defuse_move';
          this.objective = [bp[0], Math.max(0, (bp[1] || 0) - 0.1), bp[2]];
        } else {
          const gp = this.bombGuardPoint(m);
          this.state = 'hold';
          // ⚠️ 已安放后不要再 preferHighGround：那会用一个「之前守点缓存的高架目标」
          //    覆盖掉 A 点的守包点，导致 CT 掩护手赖在 B 附近不来 A 支援。
          this.objective = gp || [e.pos[0], e.pos[1], e.pos[2]];
        }
        return;
      }
      // T 方：C4 已安放 → 守包点**外围**，不再把 objective 设成 C4 脚下。
      // ⚠️ 旧版 T 的 objective 直接等于 bombPos，整队朝已安放的 C4 聚集，
      //    观感就是「匪徒被 C4 吸过去」，倒计时一到还会被自己的 C4 一起炸死。
      this.state = 'hold';
      {
        // ⚠️ 同样不要 preferHighGround：守包是硬任务，必须去包点外围；
        //    高架选择只用于「回合中守点」，已安放后要以包点为准，否则
        //    T 全在 B 时会被缓存的高架目标留在 B 不转点。
        this.objective = this.bombGuardPoint(m);
      }
      return;
    }

    // 听到枪声但没看到人 → 主动去查探（记忆保留 6.5 秒）
    // 这是「感知记忆」的轻量实现：Bot 不该在听到交火后继续原地发呆。
    if (!this.target && this.lastSoundPos && m.time - this.lastSoundTime < 6.5 &&
        this.state === 'hold') {
      const sd = M.v3dist(e.pos, this.lastSoundPos);
      if (sd > 5 && sd < 45) {
        this.state = 'to_site';
        this.objective = [this.lastSoundPos[0], this.lastSoundPos[1] || 0, this.lastSoundPos[2]];
        return;
      }
    }

    // 携带炸弹的 T → 去下包点
    if (e.team === 'T' && e.hasBomb) {
      const site = this.chooseSite(ctx);
      this.state = 'to_site';
      // ⚠️ 包匪必须直奔包点**中心**，不能用 scatter 撒点：
      //    scatter 的散布半径是 4~11 米，而安放要求距圆心 radius*0.75（约 3.75 米）内，
      //    撒到边缘的 Bot 会站在圈外干等，永远不下包（表现为"回合打光时间"）。
      // ⚠️ y 必须用包点的真实高度：雨林 B 点在 1.6m 高脚长屋、运河 B 点在 4m 二层，
      //    写死 0 会让包匪目标指向包点**正下方**的地面，siteAt 永远判不到，
      //    于是包匪卡在楼下永远不下包（上一轮运河 B 点移上二层后引入的同类 bug）。
      this.objective = [site.pos[0], site.pos[1] || 0, site.pos[2]];
      // 到达包点后开始安放
      if (M.v3dist(e.pos, site.pos) <= site.radius * 0.75) {
        // 安放要求 C4 拿在手上：先切到 7 号槽，否则按住 E 也不会有进度
        if (e.slot !== 7 && e.weapons[7]) e.switchSlot(7);
        e.wish.use = true;
        this.state = 'planting';
      } else if (e.slot === 7) {
        // 还没到包点就把枪换回来 —— 拿着 C4 跑路等于送
        e.selectBestWeapon();
      }
      return;
    }

    // ---- 炸弹掉在地上：离得最近的 T 去捡（其余人继续原来的任务）----
    // 只有「真的掉在地上且未安放」才算掉落物；CT 永远不参与拾取
    if (bombDropped(m) && e.team === 'T' && !e.hasBomb) {
      const bp = m.bomb.pos;
      let nearest = null, nd = Infinity;
      for (const mate of m.teams.T) {
        if (!mate.alive) continue;
        const d = M.v3dist(mate.pos, bp);
        if (d < nd) { nd = d; nearest = mate; }
      }
      if (nearest === e) {
        this.state = 'to_site';
        this.objective = [bp[0], bp[1] || 0, bp[2]];
        return;
      }
    }

    // ---- 手上没有主武器、附近又有掉在地上的枪 → 先去捡一把 ----
    if (!e.weapons[1] && m.groundItems && m.groundItems.length) {
      const W = global.WEAPONS;
      let best = null, bestD = 18;
      for (const it of m.groundItems) {
        const w = W ? W.get(it.id) : null;
        if (!w || w.slot !== 1) continue;        // 只捡主武器，手枪优先级太低
        const d = M.v3dist(e.pos, it.pos);
        if (d < bestD) { bestD = d; best = it; }
      }
      if (best) {
        this.state = 'to_site';
        this.objective = [best.pos[0], best.pos[1] || 0, best.pos[2]];
        return;
      }
    }

    if (e.team === 'T') {
      const site = this.chooseSite(ctx);
      this.state = 'to_site';
      this.objective = this.scatter(site.pos);
    } else {
      const site = this.chooseSite(ctx);
      const d = M.v3dist(e.pos, site.pos);
      if (d > 10) { this.state = 'to_site'; this.objective = this.scatter(site.pos); }
      else { this.state = 'hold'; this.objective = this.scatter(site.pos); }
    }
  };

  /** 记录「在同一块区域待了多久」
   *  ⚠️ 不能简单地「换格子就清零」：沿着 6m 网格边界来回蹭两下就会反复归零，
   *     实测 Bot 永远攒不满逗留时间。这里按 8.4m 半径的「区域」做迟滞，
   *     没有真正走远就算还待在同一块地方。 */
  BotController.prototype.trackDwell = function (dt, m) {
    if (!m || !m.teamIntel) return;
    const it = m.teamIntel(this.e.team);
    const idx = it.idxAt(this.e.pos);
    if (idx < 0) return;
    if (this.areaIdx < 0) { this.areaIdx = idx; this.areaDwell = 0; return; }
    if (idx !== this.areaIdx) {
      const c = it.cellCenter(this.areaIdx);
      const moved = Math.hypot(this.e.pos[0] - c[0], this.e.pos[2] - c[2]);
      if (moved > 8.4) { this.areaIdx = idx; this.areaDwell = 0; return; }
    }
    this.areaDwell += dt;
  };

  /** T 方守包点：在 C4 外围约 10m 挑一个不嵌墙的警戒点。
   *  以「自己相对 C4 的方向」为起点、左右交替找空位，于是几个 T 会沿包点外围铺开，
   *  而不是叠在 C4 身上。找不到空位就原地警戒。 */
  BotController.prototype.bombGuardPoint = function (m) {
    const bp = m && m.bombPos;
    if (!bp) return null;
    const e = this.e;
    // 稳定守位：用 per-bot 的 spread 相位（每局随机）作固定方位角，而不是
    // 「当前相对包的方向」。后者会随自身移动每帧变化，尤其 Bot 与包近乎
    // 对齐（dz≈0）时 atan2 会南北翻转，守点目标来回跳 → Bot 在包点外围
    // 反复横跳、永远走不到（观感就是「T 不去守包」）。spread 已被脱困逻辑
    // 用作扰动，这里取一个稳定的派生角，避免同队全部挤在同一个方向。
    const key = bp[0] + '/' + bp[2];
    const now = m.time;
    if (this._gpCache && this._gpCache.key === key && now - this._gpAt < 5) {
      return this._gpCache.p;
    }
    const base = (this.spread || 0) * 1.7;
    const R = 10;
    let best = null;
    for (let k = 0; k < 8; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
      const x = bp[0] + Math.cos(a) * R, z = bp[2] + Math.sin(a) * R;
      if (!m.spotFree || m.spotFree(x, z)) {
        // ⚠️ y 必须按 C4 所在的那一层取（运河的 B 点在二层钢板上）：
        //    写死 0 会让守卫点的目标跑到钢板正下方，Bot 一路走到楼下顶着楼板。
        let y = 0;
        if (global.NAV && NAV.groundYAt) y = NAV.groundYAt(x, z, bp[1] || 0);
        best = [x, y, z];
        break;
      }
    }
    if (!best) best = [e.pos[0], e.pos[1], e.pos[2]];
    this._gpCache = { key: key, p: best };
    this._gpAt = now;
    return best;
  };

  /** C4 已安放：从 Bot 里挑唯一一个拆弹手（带钳优先、距离次之、正在拆的人续任）。
   *  本地玩家不受 AI 调度，除非他已经在拆了 —— 否则 Bot 全体让位、
   *  玩家又没去，包就永远拆不掉。 */
  BotController.prototype.chooseDefuser = function (m, ctx) {
    const bp = m.bombPos;
    if (!bp) return null;
    const list = (m.teams && m.teams.CT) ||
      ((ctx && ctx.entities) ? ctx.entities.filter(x => x.team === 'CT') : []);
    const cur = m.bomb && m.bomb.defuser;
    let best = null, bs = -Infinity;
    for (const mate of list) {
      if (!mate.alive || mate.team !== 'CT') continue;
      if (mate.isLocal && cur !== mate) continue;
      const d = Math.hypot(mate.pos[0] - bp[0], mate.pos[2] - bp[2]);
      // ⚠️ 连续性至关重要：m.bomb.defuser 只在真正开始拆弹（贴近 C4）时才赋值，
      //    赶路阶段它是 null。若不额外给「正在赶路的那位」加分，chooseDefuser
      //    会每帧按距离重选 —— 拆弹手一旦在半路卡一下，就换成站在 10m 外
      //    守点的队友，来回交接，谁都不往前走（观感就是「CT 不去拆弹」）。
      const onTheWay = !!(mate.bot && (mate.bot.state === 'defuse_move' || mate.bot.state === 'defuse'));
      // 连续性加分取 15：足够压住 2~3m 的距离噪声（防反复交接），但低于
      // 「带拆弹钳 +40」，所以有钳的队友仍会接手（拆弹时间减半更有价值）。
      let s = (mate.hasDefuse ? 40 : 0) - d * 0.6 + (cur === mate ? 30 : 0) + (onTheWay ? 15 : 0);
      // v2.0：时间预算与风险（只看公开信息 + 自己的目视）
      if (m.bomb && typeof m.bomb.timer === 'number') {
        const need = (mate.hasDefuse ? 5.2 : 10.4) + d / 4.5;
        if (need > m.bomb.timer + 0.3) s -= 25;
      }
      if (mate.bot && mate.bot.target && mate.bot.targetVisible) s -= 8;
      if (s > bs) { bs = s; best = mate; }
    }
    return best;
  };

  /* ---------------- 投掷物 ---------------- */
  /**
   * 投掷目标点只能来自「亲眼看见」或「队内共享的事件快照」。
   * ⚠️ 绝不遍历 ctx.entities 拿墙后敌人的实时坐标 —— 那就是决策级透视，
   *    之前几轮刚把 Bot 感知收紧过，投掷决策必须遵守同一条边界。
   */
  BotController.prototype.grenadeTargetPoint = function (m) {
    if (this.target && this.targetVisible && this.target.alive) {
      return [this.target.pos[0], this.target.pos[1] || 0, this.target.pos[2]];
    }
    const it = m && m.teamIntel ? m.teamIntel(this.e.team) : null;
    if (it && it.bestGunfire) {
      const gf = it.bestGunfire(this.e.pos, m.time);
      if (gf && gf.pos && gf.score >= 0.16 && m.time - gf.t < 5) {
        return [gf.pos[0], gf.pos[1] || 0, gf.pos[2]];
      }
    }
    if (this.lastSoundPos && m.time - this.lastSoundTime < 5) {
      return [this.lastSoundPos[0], this.lastSoundPos[1] || 0, this.lastSoundPos[2]];
    }
    return null;
  };

  /**
   * 投掷物效用决策：HE 打中远距敌人 / 隔墙交火点，闪光配合前压，
   * 烟雾掩护拆弹、进攻包点与残血撤退。
   * 只写 wish.throwType / throwDir / throwPower，不切槽位，避免打断开火与安放。
   */
  BotController.prototype.tryGrenade = function (dt, ctx) {
    const e = this.e, m = this.match;
    this.nadeTimer -= dt;
    this.nadePlan = null;
    if (!e.alive || !m || e.grenadeCooldown > 0 || this.nadeTimer > 0) return false;
    if (m.phase && m.phase !== 'live') return false;
    if (this.state === 'idle' || this.state === 'planting' ||
        this.state === 'defuse' || this.state === 'evacuate') return false;
    if (this.escapeTimer > 0) return false;
    // v2.0：队内投掷错峰（避免同一秒全队一起丢雷）
    const tb = teamBrain(m, e.team);
    if (m.time < (tb.nextNadeAt || -99)) return false;

    const stock = e.grenades || {};
    const tp = this.grenadeTargetPoint(m);
    // 没有敌情也可以封烟的经典场景：去拆弹 / T 进攻包点 / 残血撤退
    const wantCoverSmoke = ((this.state === 'defuse_move') ||
      (this.state === 'to_site' && e.team === 'T' && m.mode !== 'tdm') ||
      (e.health < 38 && !!this.target)) && (stock.smoke || 0) > 0;
    if (!tp && !wantCoverSmoke) return false;

    const aim = tp || (this.state === 'defuse_move' && m.bombPos) || this.objective ||
      [e.pos[0] + Math.sin(e.yaw) * 12, e.pos[1], e.pos[2] - Math.cos(e.yaw) * 12];
    const dx = aim[0] - e.pos[0], dz = aim[2] - e.pos[2];
    const dist = Math.hypot(dx, dz);
    if (dist < 1 || dist > 34) return false;
    const visible = !!(this.target && this.targetVisible);
    const cand = [];

    // ① 高爆：中远距离；爆心离自己 ≥ 9.5m（半径 7.5m）且不能压在队友头上
    if ((stock.he || 0) > 0 && tp && dist >= 9.5 && dist <= 26) {
      let mateNear = false;
      for (const mate of ((m.teams && m.teams[e.team]) || [])) {
        if (!mate.alive || mate === e) continue;
        if (Math.hypot(mate.pos[0] - aim[0], mate.pos[2] - aim[2]) < 7.5) { mateNear = true; break; }
      }
      if (!mateNear) cand.push({ type: 'he', score: 3.2 + (visible ? 0.6 : 1.0) + (dist > 14 ? 0.4 : 0) });
    }
    // ② 闪光：中距离有明确敌情，投完准备前压
    if ((stock.flash || 0) > 0 && tp && dist >= 7 && dist <= 22) {
      cand.push({ type: 'flash', score: 2.4 + (visible ? 0.7 : 0) + (this.state === 'to_site' ? 0.5 : 0) });
    }
    // ③ 烟雾：掩护 / 远距离被压制
    if ((stock.smoke || 0) > 0 && (wantCoverSmoke || (visible && dist >= 14 && dist <= 30))) {
      cand.push({ type: 'smoke', score: wantCoverSmoke ? 4.0 : 1.8 });
    }
    if (!cand.length) return false;
    cand.sort((a, b) => b.score - a.score);
    const pick = cand[0];
    if (pick.score < 2.3) return false;

    // 略微上抛的抛物线。⚠️ GRENADES.throw 的 velY 也乘 power，
    // 所以落点不是线性的：实测 pitch=0.2 时 power 8/12/18/21 → 落点 7.9/11.0/18.6/23.0m，
    // 拟合 power ≈ 0.86×距离 + 1.2（早期按 dist×1.75 估算，12m 的雷飞到 23m 外，炸不到人）。
    const pitch = 0.20, cp = Math.cos(pitch);
    const dir = [dx / dist * cp, Math.sin(pitch), dz / dist * cp];
    const power = Math.max(8, Math.min(30, 0.86 * dist + 1.2));
    e.wish.throwGrenade = true;
    e.wish.throwType = pick.type;
    e.wish.throwDir = dir;
    e.wish.throwPower = power;
    this.nadeTimer = 16 + Math.random() * 8;
    tb.nextNadeAt = m.time + 1.4 + hash01(Math.floor(m.time * 10), 3) * 0.8;
    this.lastNadeType = pick.type;
    this.nadePlan = { type: pick.type, dist: dist, pos: [aim[0], aim[1] || 0, aim[2]], score: pick.score };
    if (pick.type === 'he') {
      this.nadeAvoidUntil = m.time + 3.2;
      this.nadeAvoidPos = [aim[0], aim[1] || 0, aim[2]];
    }
    return true;
  };

  /** 硬任务期间不许被枪声拉走：下包 / 拆包 / 守包 / 带包 / 捡包 */
  BotController.prototype.criticalTask = function (m) {
    const e = this.e;
    if (!m) return false;
    if (this.state === 'planting' || e.plantingT > 0) return true;
    if (this.state === 'defuse' || this.state === 'defuse_move' || this.state === 'evacuate') return true;
    if (e.hasBomb) return true;
    if (m.mode !== 'tdm' && m.bomb) {
      if (m.bomb.planted) return true;
      if (bombDropped(m) &&
          Math.hypot(e.pos[0] - m.bomb.pos[0], e.pos[2] - m.bomb.pos[2]) < 12) return true;
    }
    return false;
  };

  /**
   * 交火枪声吸引：优先度高于守点 / 转点 / 巡逻。
   * 用队内共享的事件快照，所以「没亲耳听到」的队友也会一起赶过去；
   * 敌方开火权重是友军的 2 倍多，连发越密、越近、越新 → 分数越高。
   */
  BotController.prototype.tryInvestigate = function (m) {
    const e = this.e;
    if (!m || !m.teamIntel) return false;
    if (this.target && this.targetVisible) return false;    // 正在对枪，已经有更高优先级
    if (this.criticalTask(m)) return false;
    const gf = m.teamIntel(e.team).bestGunfire(e.pos, m.time);
    // 角色决定「多愿意为一条枪声情报跑过去」：
    //   突破侦察 1.45 → 阈值约 0.11，听到动静就摸过去探
    //   精确射手 0.50 → 阈值约 0.32，非必要不离点
    const R = this.roleCfg();
    const need = 0.16 / (R.investigate || 1);
    if (gf && gf.score >= need) {
      if (gf.dist < 3) return false;    // 人已经在交火点上了，不必再「跑过去」
      this.investigatePos = [gf.pos[0], gf.pos[1] || 0, gf.pos[2]];
      this.state = 'investigate';
      this.objective = this.investigatePos;
      return true;
    }
    // v2.0 报点支援：队友「真实目击」产生的 enemy 报告（teamIntel 只保存可见事实）→
    // 突破手前往支援/反清；支援手只回应近处（≤26m）；精确射手不轻易离点。
    // 这里绝不遍历敌人的实时坐标。
    const iv = R.investigate || 0;
    if (iv >= 0.85) {
      const reps = m.teamIntel(e.team).reports;
      if (reps) {
        for (let i = reps.length - 1; i >= 0; i--) {
          const r = reps[i];
          if (r.kind !== 'enemy' || r.src === e.team) continue;
          const age = m.time - r.t;
          if (age > 4 || age < 0) continue;
          const dd = M.v3dist(e.pos, r.pos);
          if (dd < 4 || dd > 36) continue;
          if (iv < 1.0 && dd > 26) continue;
          this.investigatePos = [r.pos[0], r.pos[1] || 0, r.pos[2]];
          this.state = 'investigate';
          this.objective = this.investigatePos;
          return true;
        }
      }
    }
    return false;
  };

  /** 无交火、无安放/拆弹任务时，是否允许因长期逗留而换区 */
  BotController.prototype.canRoam = function (m) {
    const e = this.e;
    if (!e.alive || !m) return false;
    if (m.phase && m.phase !== 'live') return false;
    if (this.target) return false;
    if (this.state === 'defuse' || this.state === 'defuse_move' ||
        this.state === 'planting' || this.state === 'evacuate' ||
        this.state === 'investigate') return false;
    if (this.lastSoundPos && m.time - this.lastSoundTime < 7.5) return false;
    // 直接查共享情报，别只依赖 perceive 写进来的私有字段：
    // 有交火（哪怕自己刚好没扫描到）就不该算「无交火」而去闲逛
    if (m.teamIntel) {
      const gf = m.teamIntel(e.team).bestGunfire(e.pos, m.time);
      if (gf && gf.score >= 0.16) return false;
    }
    if (m.mode !== 'tdm' && m.bomb) {
      if (m.bomb.planted || e.hasBomb) return false;
      if (bombDropped(m) &&
          Math.hypot(e.pos[0] - m.bomb.pos[0], e.pos[2] - m.bomb.pos[2]) < 18) return false;
    }
    return true;
  };

  /**
   * 长时间蹲同一块区域 → 换到别的格子巡逻（安全度高的优先）。
   * 目标会保持 5~9 秒或直到走到，避免每帧换点导致原地抽搐。
   */
  BotController.prototype.tryRotateArea = function (dt, m) {
    if (!m || !m.pickPatrolArea) return false;
    // 角色决定「多久挪一次窝」：突破手满地图找机会，狙击手/支援手在一个点长期蹲守
    const R = this.roleCfg();
    const baseLimit = (global.Match && Match.DWELL_LIMIT) || 8;
    const limit = baseLimit / (R.roam || 1);
    const keep = this.state === 'patrol' && this.patrolGoal && this.patrolTimer > 0;
    if (this.areaDwell < limit) {
      if (!keep) return false;
    } else if (!this.canRoam(m)) {
      return false;
    } else {
      this.patrolTimer -= dt;
      const reached = this.patrolGoal &&
        Math.hypot(this.patrolGoal[0] - this.e.pos[0], this.patrolGoal[2] - this.e.pos[2]) < 2.5;
      if (!this.patrolGoal || this.patrolTimer <= 0 || reached) {
        this.patrolGoal = m.pickPatrolArea(this.e, this.areaIdx);
        this.patrolTimer = 5 + Math.random() * 4;
        if (!this.patrolGoal) return false;
      }
    }
    this.state = 'patrol';
    this.objective = this.patrolGoal;
    return true;
  };

  /**
   * 回合战术剧本：开局给每个 Bot 一个「这一回合怎么打」的安排。
   *
   * ⚠️ 之前所有 Bot 都走 `chooseSite()` → 直奔包点，于是开局全队一条直线
   *    涌向中路，观感上完全没有战术。这里按基础角色与槽位分成三种开局：
   *      rush      突破侦察：立刻出发（沿用原有的最短路）
   *      stage     支援防御：先到「集结位」（出生点→包点连线的 45%~65% 处，
   *                并且按槽位向两侧错开 5~11m）等 4~9 秒，等突破手接火 / 探明
   *                信息之后再压上。不同槽位的集结位左右分开，开局自然分成几路。
   *      overwatch 精确射手：留在自己半场 30% 路程处架枪，16~26 秒不主动前压。
   *    CT 是防守方，支援手的集结位取 72%~85%（靠近但要站在点外），
   *    避免警察一开局就全部冲进包点挤成一团。
   */
  BotController.prototype.tacticalPlan = function (m) {
    if (this._planRound === m.round && this._plan) return this._plan;
    this._planRound = m.round;
    this._plan = null;
    if (!m || m.mode === 'tdm') return null;
    if (!m.map || !m.map.sites || !m.map.sites.length) return null;
    if (m.phase !== 'live') return null;

    const e = this.e;
    const role = this.baseRole || 'support';
    const slot = this.slot || 0;
    const site = this.chooseSite({ entities: m.entities });
    if (!site) return null;

    const sp = e.pos;
    const dx = site.pos[0] - sp[0], dz = site.pos[2] - sp[2];
    const dist = Math.hypot(dx, dz) || 1;

    // 沿「出生点 → 包点」的连线取一点，再沿垂直方向错开 side 米，最后吸附到最近路点
    const stageWp = (t, side) => {
      const px = sp[0] + dx * t + (-dz / dist) * side;
      const pz = sp[2] + dz * t + (dx / dist) * side;
      if (!global.NAV || !NAV.nodes || !NAV.nodes.length) return [px, 0, pz];
      let best = null, bd = Infinity;
      for (const n of NAV.nodes) {
        const d = Math.hypot(n.p[0] - px, n.p[2] - pz);
        if (d < bd) { bd = d; best = n; }
      }
      return best ? [best.p[0], best.p[1], best.p[2]] : [px, 0, pz];
    };

    const isCT = e.team === 'CT';
    // v2.0 团队节奏（只依赖公开事件：回合开始时间、队友目击报告、阵亡播报）
    const tb = syncTeamBrain(teamBrain(m, e.team), m, e.team, m.time);
    const execIn = tb.executeAt ? Math.max(0, tb.executeAt - m.time) : 0;
    let kind = 'stage', at = null, hold = 0;
    if (role === 'breach') {
      // 突破手多数直接出发；T 方每队安排一名「二线突破」晚 2.5~3.5 秒压上，
      // 形成一真一假/一快一慢的波次（由槽位决定，不消耗随机数）。
      if (!isCT && (slot % 4) === 3) {
        kind = 'stage';
        at = stageWp(0.62, (slot % 2 ? 1 : -1) * 7);
        hold = 2.6 + (slot % 3) * 0.5;
      } else {
        return null;
      }
    } else if (role === 'sniper') {
      kind = 'overwatch';
      at = stageWp(0.28 + (slot % 3) * 0.05, (slot % 2 ? 1 : -1) * 8);
      hold = 16 + (slot % 3) * 5;
    } else if (isCT) {
      // 警察：站在包点外围守（不是冲进去），等队友报点
      at = stageWp(0.74 + (slot % 3) * 0.06, (slot % 2 ? 1 : -1) * (6 + (slot % 3) * 2));
      hold = 9 + (slot % 4) * 2.5;
    } else {
      at = stageWp(0.46 + (slot % 3) * 0.07, (slot % 2 ? 1 : -1) * (5 + (slot % 3) * 3));
      hold = 4 + (slot % 4) * 1.7;
      // T 支援：集结到团队执行时刻（没有接触时 9~15 秒）后统一压上，
      // 有队友目击/交火会提前触发（syncTeamBrain 只读事件，不读敌人坐标）。
      if (execIn > 0) hold = Math.min(hold, execIn + 1.2);
    }
    this._plan = { kind: kind, at: at, site: site, until: m.time + hold };
    return this._plan;
  };

  /** 执行剧本；返回 true 表示本帧的目标已由剧本接管 */
  BotController.prototype.applyPlan = function (dt, m, ctx) {
    const plan = this.tacticalPlan(m);
    if (!plan || !plan.at) return false;
    if (m.time >= plan.until) return false;
    // 已经看见近处敌人 → 剧本让位于交火
    if (this.targetVisible && this.target &&
        M.v3dist(this.e.pos, this.target.pos) < 24) return false;
    // 包相关的紧急任务优先（包匪 / 掉包 / 已安放）
    if (m.bombPlanted || this.e.hasBomb || bombDropped(m)) return false;

    const reached = M.v3dist(this.e.pos, plan.at) < 3.2;
    this.state = reached ? 'hold' : 'to_site';
    this.objective = plan.at;
    return true;
  };

  BotController.prototype.chooseSite = function (ctx) {
    const e = this.e;
    const sites = this.match.map.sites;
    let best = sites[0], bestScore = -Infinity;
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      let score = 0;
      score -= M.v3dist(e.pos, s.pos) * 0.05;
      // 偏好位：让不同 Bot 分守不同点
      if (i % 2 === (this.sitePref || 0)) score += 2.2;
      // 队友已经占了这个点就换一个
      let taken = 0;
      for (const other of ctx.entities) {
        if (other === e || other.team !== e.team || !other.alive) continue;
        if (M.v3dist(other.pos, s.pos) < 8) taken++;
      }
      score -= taken * 1.5;
      // ⚠️ 这里绝对不能读敌人的真实坐标 —— 那等于全图透视：
      //    玩家躲 A 点，全队 Bot 就"恰好"都去 B 点，玩家会觉得 Bot 在看他屏幕。
      //    只用 Bot 自己掌握过的线索（最近枪声 / 最后看到的位置）。
      const know = (this.lastSoundPos && this.match.time - this.lastSoundTime < 8)
        ? this.lastSoundPos
        : this.lastKnownPos;
      if (know && M.v3dist(know, s.pos) < 9) score += 0.6;
      if (e.team === 'T' && e.hasBomb) score += 2.0;
      score += Math.random() * 0.8;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  };

  /**
   * 在目标点附近取一个错开的站位（分路推进）
   *
   * ⚠️ 上一版把半径直接从 2~5.5m 加大到 4~11m，结果 **28% 的点嵌在墙体里**，
   *    Bot 朝墙里走就卡住 —— 实测 canal_yard / ice_world 有 8/9 的 Bot 静止 75~88 秒。
   *    所以生成后必须做碰撞校验，嵌墙就逐步缩小半径重试。
   *    decide() 每帧都会调用本方法，故加 1.5 秒缓存，避免每帧跑 COL/NAV。
   */
  BotController.prototype.scatter = function (target) {
    const now = this.match ? this.match.time : 0;
    const c = this._scatterCache;
    if (c && c.tx === target[0] && c.tz === target[2] && now - this._scatterAt < 1.5) {
      return c.p;
    }
    const a = this.spread;
    const r0 = 4.0 + (this.spread % 1) * 7.0;
    let best = [target[0], target[1], target[2]];
    for (let k = 0; k < 6; k++) {
      const r = r0 * (1 - k * 0.16);
      const p = [target[0] + Math.cos(a) * r, target[1], target[2] + Math.sin(a) * r];
      const hits = [];
      COL.overlap([p[0] - 0.45, p[1] + 0.1, p[2] - 0.45],
        [p[0] + 0.45, p[1] + 1.8, p[2] + 0.45], hits);
      if (hits.length) continue;                 // 嵌在墙里 → 缩小半径重试
      const path = NAV.path(this.e.pos, p);
      if (!path || !path.length) continue;        // 无路可达 → 也重试
      best = p;
      break;
    }
    this._scatterCache = { tx: target[0], tz: target[2], p: best };
    this._scatterAt = now;
    return best;
  };

  /**
   * 找掩体：在附近找一个能挡住威胁视线的箱子背面站位。
   * 用于换弹 / 弹尽 / 残血时撤退，而不是站在原地挨打。
   * ⚠️ 掩体点同样要做碰撞校验，否则会把 Bot 引到箱子内部卡死。
   */
  BotController.prototype.findCover = function (ctx, threat) {
    const e = this.e;
    const boxes = this.match.map && this.match.map.boxes;
    if (!boxes || !threat) return null;
    let best = null, bestScore = -Infinity;
    for (const b of boxes) {
      if (b.solid === false) continue;      // 地面装饰不算掩体
      if (!b.s || b.s[1] < 0.9) continue;   // 太矮挡不住
      const dx = b.p[0] - e.pos[0], dz = b.p[2] - e.pos[2];
      const d = Math.hypot(dx, dz);
      if (d > 9 || d < 0.8) continue;
      // 掩体点 = 箱子中心沿「威胁→箱子」方向再往外一点（躲在背面）
      const tx = b.p[0] - threat[0], tz = b.p[2] - threat[2];
      const tl = Math.hypot(tx, tz) || 1;
      const r = Math.max(b.s[0], b.s[2]) * 0.5 + 0.85;
      const cx = b.p[0] + tx / tl * r, cz = b.p[2] + tz / tl * r;
      const eyeY = e.pos[1] + 1.2;
      if (COL.visible([cx, eyeY, cz], [threat[0], threat[1] + 1.2, threat[2]])) continue;
      // 站位本身不能嵌在碰撞体里
      const hits = [];
      COL.overlap([cx - 0.45, e.pos[1] + 0.1, cz - 0.45],
        [cx + 0.45, e.pos[1] + 1.8, cz + 0.45], hits);
      if (hits.length) continue;
      const score = 12 - d;
      if (score > bestScore) { bestScore = score; best = [cx, e.pos[1], cz]; }
    }
    return best;
  };

  /* ---------------- 移动 ---------------- */
  BotController.prototype.navigate = function (dt, ctx) {
    const e = this.e;
    const w = e.wish;
    w.f = 0; w.r = 0; w.jump = false; w.crouch = false; w.walk = false;

    if (this.state === 'idle') { this.path = []; return; }
    if (this.state === 'defuse' || this.state === 'planting') {
      // 站定执行目标动作（拆弹 / 下包）。
      // ⚠️ 必须在这里 return，不能落到下面的「卡住脱困」逻辑：
      //    安放要 3.2 秒原地不动，而脱困判定是「1.2 秒位移 < 0.42m 就算卡住」，
      //    于是 Bot 刚下包 1.2 秒就被判定卡住、走开去别处 —— 进度直接清零，
      //    表现为「Bot 到了包点却永远下不了包」。
      w.f = 0; w.r = 0;
      this.stuckWindowTime = 0;
      this.stuckWindowStart = e.pos.slice();
      return;
    }

    // ---- 全局卡住脱困（滑动窗口）----
    // ⚠️ 不能用「连续静止帧数」：贴墙时 Bot 常有 0.01~0.02m 的微小抖动，
    //    会把计时器反复清零，导致顶着墙卡 40+ 秒也不触发。
    //    改成每 1.2 秒统计一次**窗口内总位移**，低于 0.42m 就判定卡住。
    //    而且 decide() 每帧重算 objective，所以脱困目标必须在这里覆盖回去。
    this.stuckWindowTime += dt;
    if (!this.stuckWindowStart) this.stuckWindowStart = e.pos.slice();
    if (this.stuckWindowTime >= 1.2) {
      const winMoved = M.v3dist(e.pos, this.stuckWindowStart);
      this.stuckWindowTime = 0;
      this.stuckWindowStart = e.pos.slice();
      // ⚠️ 正在爬坡/上楼梯（目标 y 比脚下高出 0.5m 以上）时，水平位移慢是
      //    正常的：垂直地图（运河二层）的拆弹手沿坡道上升，水平速度会被
      //    垂直分量吃掉，若按 0.42m 判卡住就会在半坡被「脱困」随机弹走，
      //    于是拆弹手永远上不了二层 —— 这就是「CT 不拆弹」的底层原因之一。
      const climbing = this.objective && this.objective[1] - e.pos[1] > 0.5;
      if (winMoved < 0.42 && !climbing) {
        this.stuckEscapes++;
        this.spread += 1.7 + Math.random() * 1.2;   // 换一个分路角度
        this._scatterCache = null;
        this.coverPoint = null; this.coverAge = 0;
        this.repathTimer = 0; this.path = []; this.pathIndex = 0;
        this.strafe = -this.strafe;
        // 朝一个明显不同的方向找新目标，而不是继续顶着原来的墙
        const alt = NAV.randomPoint(e.pos, 12 + this.stuckEscapes * 3);
        this.forcedObjective = alt || null;
        this.escapeTimer = 0.9;
        w.jump = true;
      } else if (winMoved < 0.42 && climbing) {
        // 爬坡中「原地不动」：重置窗口，但不清 forcedObjective，继续沿坡走
        this.stuckEscapes = 0;
        this.forcedObjective = null;
      } else {
        this.stuckEscapes = 0;
        this.forcedObjective = null;
      }
    }
    // 脱困期间：用新目标覆盖 decide() 每帧重算的 objective，并直接朝它走
    if (this.escapeTimer > 0) {
      this.escapeTimer -= dt;
      if (this.forcedObjective) {
        this.objective = this.forcedObjective;
        const dx = this.forcedObjective[0] - e.pos[0];
        const dz = this.forcedObjective[2] - e.pos[2];
        const len = Math.hypot(dx, dz) || 1;
        // ⚠️ 不要在这里直接改 e.yaw：aimAndShoot 稍后也会按角速度上限转一次，
        //    两者叠加会让单帧转角超过上限（观战视角会一顿一顿的）。
        //    这里只记录"想朝向哪"，由 aimAndShoot 统一平滑。
        this.escapeYaw = Math.atan2(dx, -dz);
        const loc = this.toLocal(dx / len, dz / len);
        w.f = loc.f; w.r = loc.r;
      } else {
        // 没有可用目标时朝侧后方强行走
        const ang = e.yaw + (this.stuckEscapes % 2 ? 1.9 : -1.9);
        const loc = this.toLocal(Math.sin(ang) * 0.9, -Math.cos(ang) * 0.9);
        w.f = loc.f; w.r = loc.r;
      }
      return;
    }

    // ---- 前进方向：沿路径 ----
    let nx = 0, nz = 0, hasDir = false;
    if (this.objective) {
      this.repath(dt, this.objective);
      let wp = null;
      if (this.path.length) {
        while (this.pathIndex < this.path.length) {
          const p = this.path[this.pathIndex];
          const d = Math.hypot(p[0] - e.pos[0], p[2] - e.pos[2]);
          const dy = Math.abs((p[1] || 0) - e.pos[1]);
          if (d < 1.2 && dy < 1.6) { this.pathIndex++; continue; }
          wp = p;
          break;
        }
        if (!wp) {
          // 路径走完 → 直接朝目标
          this.path = [];
          wp = this.objective;
        }
      } else {
        wp = this.objective;
      }
      const dx = wp[0] - e.pos[0], dz = wp[2] - e.pos[2];
      const len = Math.hypot(dx, dz);
      if (len > 0.05) { nx = dx / len; nz = dz / len; hasDir = true; }
    }

    // ---- 拆弹手：能直接看到 C4 就直线冲过去 ----
    // ⚠️ 部分地图（运河货场 A 点）的 A* 图很稀疏，CT→A 会被导去绕西侧一大圈，
    //    拆弹手沿路爬坡 / 卡在中间反复重寻路，最后 30 秒都到不了包点。
    //    能看到 C4 时直接朝它走，绕开这个绕路问题；看不到（隔墙）才退回 A*。
    if (this.state === 'defuse_move' && this.match.bomb && this.match.bomb.pos) {
      const bp = this.match.bomb.pos;
      const target = [bp[0], (bp[1] || 0) + 0.4, bp[2]];
      if (COL.visible(e.eyePos(), target)) {
        const dx = bp[0] - e.pos[0], dz = bp[2] - e.pos[2];
        const len = Math.hypot(dx, dz);
        if (len > 0.05) { nx = dx / len; nz = dz / len; hasDir = true; }
        this.path = []; this.pathIndex = 0;
      }
    }

    // ---- 交战移动：有前后节奏 + 掩体，而不是原地左右平移 ----
    // ⚠️ 早期版本在准心对准目标时把 forwardAmt 直接置 0，只剩 strafe 横向分量，
    //    实测 100% 的帧都完全不前进 —— 观感就是 Bot 只会左右晃。
    //    CS 里 Bot 应该会前压找角度、拉后撤、探头急停、找掩体换弹。
    let strafe = 0;
    let coverOverride = null;
    const inCombat = this.target && this.targetVisible && this.state !== 'defuse';
    if (inCombat) {
      const dist = M.v3dist(e.pos, this.target.pos);
      // 战术节奏：每 1.1~2.0 秒在「前压 / 拉后 / 探头」之间切换
      this.combatTimer -= dt;
      if (this.combatTimer <= 0) {
        this.combatTimer = 0.45 + Math.random() * 0.35;
        // 每 0.5~0.8 秒重新评估一次态势（效用打分，不是随机）
        this.combatMode = this.scoreCombatModes(ctx);
      }
      // 横向拉扯：周期更长、幅度更小，不再主导移动
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = (0.8 + Math.random() * 0.9) * (this.roleNow() === 'sniper' ? 1.35 : 1);
        this.strafe = -this.strafe;
      }
      strafe = this.strafe * 0.50;
      // 开火瞬间站定：既符合「站定射击更准」，也让观战视角不再像是原地抽搐
      if (this.match.time - (e.lastFireVisual || -9) < 0.28) strafe *= 0.15;
      // v2.0 点射瞬间：移动速度进一步压低（急停射击），之后立刻恢复拉扯
      if (this.fireHold > 0) strafe *= 0.35;

      // 换弹 / 弹尽 / 残血 → 优先撤退到掩体（节流重算，别每帧做射线）
      const st = e.weaponState();
      const needRetreat = e.reloading > 0 || (st && st.ammo <= 0) || e.health < 32;
      this.coverTimer -= dt;
      if (needRetreat) {
        if (this.coverTimer <= 0 || !this.coverPoint) {
          this.coverTimer = 0.8;
          this.coverPoint = this.findCover(ctx, this.target.pos);
          this.coverAge = 0;
        }
        // 掩体撤退最多持续 1.6 秒，超时就放弃 —— 否则 Bot 会一直朝
        // 同一个（可能已到达或被挡住的）点走，看起来就是卡在墙角不动
        this.coverAge = (this.coverAge || 0) + dt;
        if (this.coverAge > 1.6) { this.coverPoint = null; this.coverAge = 0; }
        else coverOverride = this.coverPoint;
      } else {
        this.coverPoint = null; this.coverAge = 0;
      }

      // ---- 依托掩体下蹲躲避：交火时缩小受弹面积 ----
      // 1) 残血/换弹/弹尽往掩体后撤 → 蹲下低姿态移动（更不容易被打中）；
      // 2) 刚被打中（1.3 秒内）→ 缩头下蹲（除非正在前压找角度）；
      // 3) 中距离探头对枪 → 周期性短蹲，像「探头—缩回」的节奏。
      let wantCrouch = false;
      if (needRetreat) {
        wantCrouch = true;
      } else if (this.lastHurtAt != null && this.match.time - this.lastHurtAt < 1.3) {
        // 刚被打中 → 立刻缩头下蹲（无论前压还是探头，挨打先躲）
        wantCrouch = true;
      } else if (this.combatMode === 'peek' && dist > 8) {
        // 用确定性相位去同步（spread 每局随机），避免整队同频蹲起
        const ph = (this.match.time * 0.6 + this.spread) % 2.2;
        wantCrouch = ph < 0.45;
      }
      w.crouch = wantCrouch;
    }

    if (!hasDir) {
      // 站桩：守点 / 查探 / 换区到位时小幅游走（不再纯原地），并朝向来路预瞄
      if ((this.state === 'hold' || this.state === 'investigate' || this.state === 'patrol') && this.objective) {
        const d = M.v3dist(e.pos, this.objective);
        if (d > 4) {
          const dx = this.objective[0] - e.pos[0], dz = this.objective[2] - e.pos[2];
          const len = Math.hypot(dx, dz) || 1;
          const f = this.toLocal(dx / len, dz / len);
          w.f = f.f * 0.6; w.r = f.r * 0.6;
        } else {
          // 周期性的小范围游走 + 前后成分，避免看起来像卡住
          const t = this.match.time * 0.7 + this.spread;
          const fx = Math.sin(t) * 0.35, fz = Math.cos(t * 0.83) * 0.35;
          const f = this.toLocal(fx, fz);
          w.f = f.f; w.r = f.r;
        }
      }
      return;
    }

    // 组合：前进 + 横向（前进始终有非零成分）
    let forwardAmt = 1;
    if (inCombat) {
      const dist = M.v3dist(e.pos, this.target.pos);
      if (dist < 5) forwardAmt = -0.7;                       // 贴脸 → 拉距离
      else if (dist > 18) forwardAmt = 0.85;                 // 远距离 → 前压找角度
      else if (this.combatMode === 'push') forwardAmt = 0.70;
      else if (this.combatMode === 'kite') forwardAmt = -0.40;
      else forwardAmt = 0.45;                                // peek 小幅进退

      // 只有刀（弹药打光或还没买枪）时不能站在远处挥空 —— 直接贴脸
      const curW = e.weapon();
      if (curW && curW.cls === 'melee') {
        forwardAmt = 1;
        strafe *= 0.35;
        this.settleTimer = 0;
      }

      // 准心对准时短暂急停提高精度，但只停 0.22 秒（不能一直站着不动）
      const angErr = Math.abs(M.wrapAngle(Math.atan2(
        this.target.pos[0] - e.pos[0], -(this.target.pos[2] - e.pos[2])) - e.yaw));
      if (angErr < 0.10 && dist < 26) {
        this.settleTimer += dt;
        forwardAmt *= (this.settleTimer < 0.22) ? 0.15 : 0.55;
      } else this.settleTimer = 0;
      if (this.fireHold > 0) forwardAmt *= 0.35;

      // 枪口顶着墙（准心对了但子弹会打在墙上）→ 先退开半步拉开角度，
      // 而不是原地对着墙持续扫射
      if (this.muzzleBlocked > 0.4) { forwardAmt = -0.85; strafe *= 1.5; }
    }

    // 刚丢出 HE：爆炸不分敌我，别自己冲进爆心（3.2 秒内往后拉）
    if (this.nadeAvoidUntil > this.match.time && this.nadeAvoidPos) {
      const bd = Math.hypot(e.pos[0] - this.nadeAvoidPos[0], e.pos[2] - this.nadeAvoidPos[2]);
      if (bd < 9) forwardAmt = -0.55;
    }

    // 撤退覆盖：直接朝掩体点走，覆盖掉交火时的前后/横向
    if (coverOverride) {
      const cx = coverOverride[0] - e.pos[0], cz = coverOverride[2] - e.pos[2];
      const cl = Math.hypot(cx, cz) || 1;
      const local = this.toLocal(cx / cl, cz / cl);
      w.f = local.f; w.r = local.r;
      return;
    }

    const rx = -nz * strafe, rz = nx * strafe;
    let wx = nx * forwardAmt + rx * 0.70;
    let wz = nz * forwardAmt + rz * 0.70;
    // v2.0：避免队友挤成一团（纯几何分离，不做射线；只影响非交战推进/站位）
    if (!inCombat) {
      const mates = this.match && this.match.teams && this.match.teams[e.team];
      if (mates) {
        let sx = 0, sz = 0;
        for (let i = 0; i < mates.length; i++) {
          const o = mates[i];
          if (o === e || !o.alive) continue;
          const ddx = e.pos[0] - o.pos[0], ddz = e.pos[2] - o.pos[2];
          const dd = Math.hypot(ddx, ddz);
          if (dd < 1.6 && dd > 0.01) { sx += ddx / dd; sz += ddz / dd; }
        }
        if (sx || sz) { wx += sx * 0.55; wz += sz * 0.55; }
      }
    }
    const local = this.toLocal(wx, wz);
    w.f = local.f; w.r = local.r;

    // 卡住检测 → 跳一下 / 重新寻路
    const moved = M.v3dist(e.pos, this.lastPos);
    this.lastPos = e.pos.slice();
    if (moved < 0.015) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 0.5) {
        this.stuckTimer = 0;
        w.jump = true;
        this.repathTimer = 0;
        this.strafe = -this.strafe;
        // 目标不可达时换一个目标
        if (this.objective) {
          const alt = NAV.randomPoint(this.objective, 14);
          if (alt) this.objective = alt;
        }
      }
    } else this.stuckTimer = 0;

    // 需要跳上高台
    if (this.objective && e.onGround) {
      const dy = this.objective[1] - e.pos[1];
      if (dy > 0.6) {
        // 前方有台阶就跳
        const probe = [e.pos[0] + nx * 0.8, e.pos[1] + 0.3, e.pos[2] + nz * 0.8];
        const hits = [];
        COL.overlap([probe[0] - 0.4, probe[1], probe[2] - 0.4], [probe[0] + 0.4, probe[1] + 0.6, probe[2] + 0.4], hits);
        if (hits.length) w.jump = true;
      }
    }
  };

  /**
   * 守点时是否要走高处。
   * 每 5~9 秒重新掷一次，避免 objective 每帧抖动导致 Bot 在楼梯上来回摇摆。
   * 只在「高架离守点不远（≤16m）且高出 2m 以上」时才考虑。
   */
  BotController.prototype.preferHighGround = function (base) {
    const m = this.match;
    if (!base) return null;
    if (this._hgUntil == null || m.time > this._hgUntil) {
      // 周期必须够长：上二层要绕到楼梯再爬 9 级，5 秒根本走不到，
      // 目标就会被重掷掉（实测 150 秒里从没上过二层）。
      this._hgUntil = m.time + 14 + Math.random() * 6;
      this._hgGoal = Math.random() < 0.35 ? this.findHighGround(base) : null;
    }
    return this._hgGoal;
  };

  BotController.prototype.findHighGround = function (base) {
    if (!global.NAV || !NAV.nodes || !NAV.nodes.length) return null;
    let best = null, bd = Infinity;
    for (const n of NAV.nodes) {
      if (n.p[1] < base[1] + 2.0) continue;        // 至少高 2m 才算「二层」
      const d = Math.hypot(n.p[0] - base[0], n.p[2] - base[2]);
      if (d > 24 || d >= bd) continue;
      bd = d;
      best = n.p;
    }
    return best ? [best[0], best[1], best[2]] : null;
  };

  /** 世界向量 -> 实体局部(前, 右) */
  BotController.prototype.toLocal = function (wx, wz) {
    const e = this.e;
    const sy = Math.sin(e.yaw), cy = Math.cos(e.yaw);
    // forward = (sin yaw, -cos yaw), right = (cos yaw, sin yaw)
    return { f: wx * sy - wz * cy, r: wx * cy + wz * sy };
  };

  BotController.prototype.repath = function (dt, target) {
    this.repathTimer -= dt;
    if (this.repathTimer > 0 && this.path.length) return;
    this.repathTimer = 0.7 + Math.random() * 0.5;
    // 第三参数是「区域安全度」边权：危险格子更贵，A* 会绕开
    this.path = NAV.path(this.e.pos, target, this.pathCost);
    this.pathIndex = 0;
  };

  /**
   * 战斗行为效用打分（Utility AI）
   *
   * 为什么不用随机轮换：早期是 `roll < 0.38 ? push : ...`，
   * 结果 Bot 的行为与战场态势完全无关（残血也会压上去送）。
   * 业界主流做法（Dave Mark 的 Utility AI、F.E.A.R. 的 GOAP、
   * 以及《最后生还者2》的分层感知）都是「给候选行为打分，取最高」。
   * 这里用轻量版：3 个候选行为 × 若干态势权重。
   *   前压 push：血够 / 有弹 / 距离远 / 对方残血 / 拿近战或冲锋枪
   *   探头 peek：中距离对峙的默认解，有掩体、有队友时更优
   *   拉后 kite：残血 / 换弹 / 被贴脸时保命
   * 随机项幅度很小，只用来避免全队完全同步。
   */
  BotController.prototype.scoreCombatModes = function (ctx) {
    const e = this.e, t = this.target;
    const w = e.weapon();
    const st = e.weaponState();
    const ammo = st ? st.ammo : 0;
    const reloading = e.reloading > 0 || ammo <= 0;
    const lowHp = e.health < 45, veryLow = e.health < 25;
    const dist = t ? M.v3dist(e.pos, t.pos) : 20;
    const threatLow = !!(t && t.health < 45);
    const melee = !!(w && w.cls === 'melee');
    const closeRange = !!(w && (w.cls === 'smg' || w.cls === 'shotgun'));
    const sniper = !!(w && w.cls === 'sniper');
    const mates = (this.match.teams[e.team] || []).filter(x => x.alive && x !== e).length;

    const sc = { push: 0, peek: 0, kite: 0 };
    sc.push += lowHp ? -2.2 : 0.6;
    sc.push += veryLow ? -2.0 : 0;
    sc.push += reloading ? -3.5 : 0.5;
    sc.push += dist > 16 ? 1.2 : 0;
    sc.push += threatLow ? 1.0 : 0;
    sc.push += melee ? 2.6 : 0;
    sc.push += closeRange ? 0.8 : 0;

    sc.peek += 1.0;
    sc.peek += (dist >= 6 && dist <= 24) ? 0.9 : 0;
    sc.peek += reloading ? -1.5 : 0.4;
    sc.peek += sniper ? 0.8 : 0;
    sc.peek += mates >= 2 ? 0.45 : 0;

    sc.kite += lowHp ? 2.2 : 0;
    sc.kite += veryLow ? 1.4 : 0;
    sc.kite += reloading ? 2.8 : 0;
    sc.kite += dist < 9 ? 1.0 : 0;
    sc.kite += melee ? -2.0 : 0;

    // ---- 角色偏置 ----
    // 同一份战场信息（血量/弹药/距离/队友数），不同角色给出不同的选择：
    //   突破手更敢压上去，支援手偏探头稳住，狙击手几乎不主动推
    const R = this.roleCfg();
    sc.push += R.pushBias;
    sc.peek += R.peekBias;
    sc.kite += R.kiteBias;

    // 精确射手在敌我差距悬殊时：不打对枪，先保枪保命。
    // （需求：劣势时倾向于避免交战、躲避敌人、保存装备）
    if (this.shouldAvoidFight()) {
      sc.push -= 3.0;
      sc.peek -= 1.6;
      sc.kite += 3.2;
    }

    // 极小随机项（≤0.35，远小于主要权重差），避免全队同步
    sc.push += Math.random() * 0.35;
    sc.peek += Math.random() * 0.35;
    sc.kite += Math.random() * 0.35;

    this.utility = sc;
    let best = 'peek', bv = -Infinity;
    for (const k in sc) if (sc[k] > bv) { bv = sc[k]; best = k; }
    return best;
  };

  /* ---------------- 瞄准与射击 ---------------- */
  BotController.prototype.aimAndShoot = function (dt, ctx) {
    const e = this.e;
    const w = e.weapon();
    if (!w) return;
    // 受击手抖随时间衰减：被打中后短暂「枪口发飘」，之后恢复
    this.flinch = Math.max(0, this.flinch - dt * 2.5);
    // 被闪光致盲：无法瞄准/开火
    if (e.flash > 0) { e.wish.fire = false; return; }

    let desiredYaw = e.yaw, desiredPitch = 0;
    let hasTarget = false;

    // 脱困期间优先朝脱困方向看（正在从墙角蹭出来，不是交战）
    if (this.escapeTimer > 0 && this.escapeYaw != null) {
      desiredYaw = this.escapeYaw;
      desiredPitch = 0;
    } else if (this.target && this.target.alive) {
      hasTarget = true;
      const eye = e.eyePos();
      let teye;
      if (this.targetVisible) {
        teye = this.target.eyePos();
        this.lastKnownPos = [this.target.pos[0], this.target.pos[1], this.target.pos[2]];
      } else {
        // ⚠️ 不能在看不见时还读 target.eyePos()：那样 Bot 会精确朝墙后的
        //    玩家转身，看起来就是「透视」。只朝最后已知位置缓慢扫视。
        const p = this.lastKnownPos;
        teye = p ? [p[0], p[1] + 1.62, p[2]] : [eye[0], eye[1], eye[2] - 5];
      }
      // 默认瞄**躯干中心**（人体中心质量），而不是头：
      //   站姿眼高 1.62 → 胸心约 1.25（眼 -0.37）；蹲姿眼高 1.08 → 胸心约 0.82（眼 -0.26）。
      // 再叠一个「瞄哪一段身体」的持久偏好（aimPartBias），偶尔瞄头、偶尔瞄腰。
      const tCrouch = this.target.crouching;
      const chestY = teye[1] - (tCrouch ? 0.26 : 0.37);
      this.aimPartBiasTimer -= dt;
      if (this.aimPartBiasTimer <= 0) {
        this.aimPartBiasTimer = 1.2 + Math.random() * 1.0;
        const r = Math.random();
        // 约 60% 瞄胸、25% 偏上（颈/头）、15% 偏下（腹/腿）
        this.aimPartBias = r < 0.60 ? (Math.random() - 0.5) * 0.08
          : r < 0.85 ? 0.26 + Math.random() * 0.12
          : -(0.20 + Math.random() * 0.28);
      }
      const aimPoint = [teye[0], chestY + this.aimPartBias, teye[2]];
      const dx = aimPoint[0] - eye[0], dy = aimPoint[1] - eye[1], dz = aimPoint[2] - eye[2];
      desiredYaw = Math.atan2(dx, -dz);
      desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

      // 误差随跟踪时间衰减；距离越远误差越大（远距离不再激光枪）
      const skill = Math.min(1, this.aimTime / this.cfg.skillTime);
      const distErr = 1 + Math.min(1.2, M.v3dist(e.pos, this.target.pos) / 28);
      // 看不见目标时：偏差放大，并且**随时间继续变大** ——
      // 这样它是在"记忆中那个大致方向慢慢扫"，而不是死死盯着墙上的一个点
      // （玩家视角里"隔着墙精确对视"是最像透视的表现）
      const memPenalty = this.targetVisible ? 1 : (2.2 + Math.min(3, this.memAge * 3));
      const rfA = ROLE_FIGHT[this.roleNow()] || ROLE_FIGHT.support;
      const err = this.cfg.err * rfA.err * distErr * (1 - skill * 0.85) * memPenalty * (1 + this.flinch * 0.6);

      // 人类手抖：**持久偏移**，每 0.35~0.7 秒重采样一次，再平滑过渡过去。
      // ⚠️ 绝不能每帧 Math.random()：那样 60Hz 下视角会疯狂抽搐
      //    （玩家阵亡后观战 Bot 时最明显），而且命中判定也会变得像随机数。
      this.aimOffTimer -= dt;
      if (this.aimOffTimer <= 0) {
        this.aimOffTimer = 0.35 + Math.random() * 0.35;
        const moving = e.speed() > 2.5 ? 1.6 : 1;
        this.aimOffTargetYaw = (Math.random() - 0.5) * err * 2 * moving;
        this.aimOffTargetPitch = (Math.random() - 0.5) * err * 1.2 * moving;
      }
      const offK = Math.min(1, dt * 8);   // 约 0.12 秒收敛，肉眼看不到跳变
      this.aimOffYaw += (this.aimOffTargetYaw - this.aimOffYaw) * offK;
      this.aimOffPitch += (this.aimOffTargetPitch - this.aimOffPitch) * offK;
      desiredYaw += this.aimOffYaw;
      desiredPitch += this.aimOffPitch;
    } else if (this.state === 'to_site' || this.state === 'defuse_move' ||
               this.state === 'patrol' || this.state === 'investigate' ||
               this.state === 'evacuate') {
      // ⚠️ 移动时必须把视角转向行进方向。
      //    早期无目标时 desiredYaw 保持原值，Bot 会一直「侧着身子横移」
      //    (wish.f=0, wish.r=1)；侧面一贴墙就完全动不了，实测可卡 40+ 秒。
      const wp = (this.path && this.path[this.pathIndex]) || this.objective;
      if (wp) {
        const dx = wp[0] - e.pos[0], dz = wp[2] - e.pos[2];
        if (Math.hypot(dx, dz) > 0.5) desiredYaw = Math.atan2(dx, -dz);
      }
    } else if (this.state === 'hold') {
      // 守点预瞄：优先朝最近的枪声方向，否则朝敌方出生点（可能的来路），
      // 而不是傻盯着脚下那个 objective 点
      const m = this.match;
      let px = null, pz = null;
      if (this.lastSoundPos && m.time - this.lastSoundTime < 3.5) {
        px = this.lastSoundPos[0]; pz = this.lastSoundPos[2];
      } else {
        // v2.0：按置信度衰减后的最新情报预瞄（队友报点/受击方位），而不是死盯一个方向
        const bc = this.bestContact();
        if (bc && m.time - bc.t < 4) { px = bc.pos[0]; pz = bc.pos[2]; }
      }
      if (px === null) {
        const spawns = m.map && m.map.spawns && m.map.spawns[e.team === 'T' ? 'CT' : 'T'];
        if (spawns && spawns.length) { px = spawns[0][0]; pz = spawns[0][1]; }
      }
      if (px !== null) {
        const dx = px - e.pos[0], dz = pz - e.pos[2];
        if (Math.hypot(dx, dz) > 0.5) { desiredYaw = Math.atan2(dx, -dz); desiredPitch = 0; }
      }
      // 没有明确威胁方向时做「扫视」：缓慢左右扫动视线，偶尔快速回头查身后。
      // 让守点的 Bot 像活人在警戒，而不是一尊盯着一个点的雕像。
      if (!(this.lastSoundPos && m.time - this.lastSoundTime < 3.5) &&
          !(this.bestContact() && m.time - this.bestContact().t < 4)) {
        this.scanPhase += dt;
        desiredYaw += Math.sin(this.scanPhase * 0.5 + this.spread) * 0.5;
        // 定期回头查身后：周期由 spread 决定（4~7s），避免全队同步；不消耗 Math.random
        this.scanGlanceCd -= dt;
        if (this.scanGlance > 0) {
          this.scanGlance -= dt;
          desiredYaw += this.scanGlanceDir;
        } else if (this.scanGlanceCd <= 0) {
          this.scanGlanceCd = 4 + (Math.floor(this.spread * 10) % 4);
          this.scanGlance = 0.5;
          this.scanGlanceDir = ((Math.floor(this.spread * 10) % 2) ? 1 : -1) * 2.6;
        }
      }
    }

    // 平滑转向
    const turn = this.cfg.turn * (this.targetVisible ? 1.25 : 0.8);
    const dyaw = M.wrapAngle(desiredYaw - e.yaw);
    const maxTurn = turn * dt;
    e.yaw += M.clamp(dyaw, -maxTurn, maxTurn);
    e.pitch += M.clamp(desiredPitch - e.pitch, -maxTurn, maxTurn);
    e.pitch = M.clamp(e.pitch, -1.45, 1.45);
    this.watchYaw = e.yaw;

    // 射击判定
    e.wish.fire = false;
    if (!hasTarget || !this.targetVisible) return;
    // 必须「连续看见」一小会儿才开枪：防止玩家在墙缝里露出一帧、
    // Bot 就瞬间甩枪命中（玩家会认为这是透视/自瞄）
    if (this.visStreak < 0.12) return;
    if (this.reactTimer > 0) { this.reactTimer -= dt; return; }
    if (this.burstPause > 0) { this.burstPause -= dt; return; }
    if (!e.canFire()) return;

    const dist = M.v3dist(e.pos, this.target.pos);
    const angErr = Math.abs(M.wrapAngle(desiredYaw - e.yaw));
    if (angErr > 0.14) return;                         // 准心还没对过去
    // 远距离射击纪律：22m 外只打点射。
    // 实测（test/bot-wall-diag.js）Bot 在 25m 左右开火时 yaw 偏差中位 1.4°、
    // P90 4°，在目标处已是 1~2m 的落点误差 —— 连发时几乎整梭子都飞到墙
    // 上，玩家看到的就是「站在那儿对着墙扫射」。改成 3 发一组既保留压制感，
    // 又不会把弹道铺满整面墙。
    const farShot = dist > 22;
    if (farShot && this.burstCount >= 3) {
      this.burstCount = 0;
      this.burstPause = 0.55 + Math.random() * 0.45;
      return;
    }

    const eye = e.eyePos();
    const teye = this.target.eyePos();
    // ⚠️ 开枪前再复核一次视线（这一发就要打出去了，不能信任上一帧的缓存）
    if (!COL.visible(eye, teye)) {
      this.targetVisible = false;
      this.visStreak = 0;
      return;
    }
    // 准心门槛要跟「实际瞄准点」一致（躯干中心 + 段位偏好），
    // 否则瞄腿/瞄腹时 dir 仍指向眼睛，近距离会因夹角偏大而被误判「没对准」。
    const aimY = teye[1] - (this.target.crouching ? 0.26 : 0.37) + this.aimPartBias;
    const dir = [teye[0] - eye[0], aimY - eye[1], teye[2] - eye[2]];
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const fwd = e.forward();
    const dot = (dir[0] * fwd[0] + dir[1] * fwd[1] + dir[2] * fwd[2]) / len;
    // 距离越远，准心必须对得越正（近距离给人类似的容错）
    const dotMin = dist > 24 ? 0.9988 : (dist > 14 ? 0.997 : 0.995);
    if (dot < dotMin) return;                         // 目标不在准心附近
    // 开火前复核枪口正前方：若近距离就是墙，绝不开枪
    // （COL.visible 只查 eye→eye 一条线，贴着墙角时仍可能朝墙倾泻子弹）
    const muzzle = [eye[0] + fwd[0] * 0.5, eye[1] + fwd[1] * 0.5, eye[2] + fwd[2] * 0.5];
    if (COL.raycast(muzzle, fwd, 1.2).hit) {
      // 枪口顶着墙：别在原地对着墙扫射，标记一下让 decide 换个角度
      this.muzzleBlocked += dt;
      return;
    }
    this.muzzleBlocked = 0;

    const auto = w.fire === 'auto';
    if (auto) {
      e.wish.fire = true;
      this.fireHold = 0.10;
      // v2.0 点射/连发控制：近距离可压制，中远距离短点射（3~5 发）+ 节奏停顿；
      // 角色修正（狙击手基础武器也会更克制），不再一口气扫空整梭子
      this.burstCount++;
      const rfB = ROLE_FIGHT[this.roleNow()] || ROLE_FIGHT.support;
      const closeQ = w.cls === 'smg' || w.cls === 'shotgun';
      let maxBurst = dist > 24 ? 3 : (dist > 15 ? 4 : (closeQ ? 10 : 7));
      maxBurst = Math.max(2, Math.round(maxBurst * rfB.burst));
      if (this.burstCount >= maxBurst) {
        this.burstCount = 0;
        this.burstPause = (dist > 20 ? 0.45 : 0.24) + Math.random() * 0.3;
      }
    } else {
      e.wish.fire = true; e.firePressed = true;
      this.burstCount = 0;
      this.burstPause = 0.1 + Math.random() * 0.22;
      this.fireHold = 0.10;
    }
  };

  global.BotController = BotController;
  global.BOT_DIFF = DIFF;
  // 角色表与分配器：Match.assignRoles() / 测试脚本会用到
  global.BOT_ROLES = ROLES;
  global.BOT_ROLE_MIX = ROLE_MIX;
  BotController.ROLES = ROLES;
  BotController.ROLE_MIX = ROLE_MIX;
  BotController.allocateRoles = allocateRoles;
})(window);
