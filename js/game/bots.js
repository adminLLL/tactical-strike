/* ============================================================
   bots.js — Bot 智能体（感知 / 寻路 / 瞄准 / 交火 / 战术）
   全局命名空间: BotController
   ============================================================ */
(function (global) {
  'use strict';

  const DIFF = {
    easy: { react: 0.42, err: 0.045, turn: 5.5, aggro: 0.55, hearing: 30, skillTime: 1.3 },
    normal: { react: 0.24, err: 0.020, turn: 8.0, aggro: 0.78, hearing: 38, skillTime: 0.8 },
    hard: { react: 0.15, err: 0.013, turn: 11.0, aggro: 0.92, hearing: 48, skillTime: 0.55 }
  };

  function BotController(entity, match, opts) {
    opts = opts || {};
    this.e = entity;
    this.match = match;
    this.cfg = DIFF[opts.difficulty] || DIFF.normal;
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
  }

  BotController.prototype.setDifficulty = function (d) { this.cfg = DIFF[d] || DIFF.normal; };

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
    this.perceive(dt, ctx);
    this.decide(dt, ctx);
    this.navigate(dt, ctx);
    this.aimAndShoot(dt, ctx);
  };

  /* ---------------- 感知 ---------------- */
  BotController.prototype.perceive = function (dt, ctx) {
    const e = this.e;
    const eye = e.eyePos();

    // 目标可见性每帧刷新（只对当前目标做一次射线）
    if (this.target) {
      if (this.target.alive && COL.visible(eye, this.target.eyePos())) {
        if (!this.targetVisible) { this.reactTimer = this.cfg.react * (0.7 + Math.random() * 0.6); this.aimTime = 0; }
        this.targetVisible = true;
        this.lostTime = 0;
        this.aimTime += dt;
      } else {
        this.lostTime += dt;
        this.targetVisible = false;
        if (this.lostTime > 2.5) { this.target = null; this.aimTime = 0; }
      }
    }

    // 全场扫描按频率节流，避免每帧做 N 次射线
    this.perceptTimer -= dt;
    if (this.perceptTimer > 0) return;
    this.perceptTimer = 0.08;

    let best = null, bestD = Infinity;
    let sound = null, soundD = Infinity;
    for (const other of ctx.entities) {
      if (other === e || !other.alive) continue;
      if (other.team === e.team) continue;
      const d = M.v3dist(eye, other.eyePos());
      if (d > this.cfg.hearing) continue;

      // 听声定位：最近 0.7 秒内开过火的敌人，即使不在视锥里也能判断方位
      const m = this.match;
      if (m.time - (other.lastFireVisual || -99) < 0.7 && d < this.cfg.hearing * 1.6 && d < soundD) {
        sound = other; soundD = d;
      }

      // 先用视锥粗筛，再做视线射线（省射线）
      const dir = [other.eyePos()[0] - eye[0], other.eyePos()[1] - eye[1], other.eyePos()[2] - eye[2]];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const fwd = e.forward();
      const dot = (dir[0] * fwd[0] + dir[1] * fwd[1] + dir[2] * fwd[2]) / len;
      const ang = Math.acos(M.clamp(dot, -1, 1));
      // 刚开过枪的敌人放宽视锥（转身查看枪声方向）
      const coneLimit = (other === sound) ? 2.4 : 1.4;
      if (ang > coneLimit && d > 8) continue;
      if (!COL.visible(eye, other.eyePos())) continue;
      if (d < bestD) { bestD = d; best = other; }
    }
    if (sound) {
      this.lastSoundPos = [sound.pos[0], sound.pos[1], sound.pos[2]];
      this.lastSoundTime = this.match.time;
    }
    if (best && best !== this.target) {
      this.target = best;
      this.targetVisible = true;
      this.lostTime = 0;
      this.aimTime = 0;
      this.reactTimer = this.cfg.react * (0.7 + Math.random() * 0.6);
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

    // 团队竞技：没有包点概念，改为在地图上巡游找敌
    // （否则所有 Bot 会在唯一的中央包点挤成一团）
    if (m.mode === 'tdm') {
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
        if (M.v3dist(e.pos, bp) < 1.7) { this.state = 'defuse'; e.wish.use = true; return; }
        this.state = 'defuse_move';
        this.objective = [bp[0], 0, bp[2]];
        return;
      }
      this.state = 'hold';
      this.objective = m.bombPos ? [m.bombPos[0], 0, m.bombPos[2]] : null;
      return;
    }

    // 携带炸弹的 T → 去下包点
    if (e.team === 'T' && e.hasBomb) {
      const site = this.chooseSite(ctx);
      this.state = 'to_site';
      this.objective = this.scatter(site.pos);
      // 到达包点后开始安放
      if (M.v3dist(e.pos, site.pos) <= site.radius * 0.75) {
        e.wish.use = true;
        this.state = 'planting';
      }
      return;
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
      for (const other of ctx.entities) {
        if (other.team === e.team || !other.alive) continue;
        if (M.v3dist(other.pos, s.pos) < 9) score -= 1.2;
      }
      if (e.team === 'T' && e.hasBomb) score += 2.0;
      score += Math.random() * 0.8;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  };

  /** 在目标点附近取一个错开的站位，避免全队叠在一起（分路推进） */
  BotController.prototype.scatter = function (target) {
    // 半径从 2~5.5m 加大到 4~11m，让队友真正分散开而不是挤成一团
    const r = 4.0 + (this.spread % 1) * 7.0;
    const a = this.spread;
    return [target[0] + Math.cos(a) * r, target[1], target[2] + Math.sin(a) * r];
  };

  /**
   * 找掩体：在附近找一个能挡住威胁视线的箱子背面站位。
   * 用于换弹 / 弹尽 / 残血时撤退，而不是站在原地挨打。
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
    if (this.state === 'defuse') {
      // 站在炸弹旁拆弹
      w.f = 0; w.r = 0;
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
        this.combatTimer = 1.1 + Math.random() * 0.9;
        const roll = Math.random();
        this.combatMode = roll < 0.38 ? 'push' : (roll < 0.72 ? 'peek' : 'kite');
      }
      // 横向拉扯：周期更长、幅度更小，不再主导移动
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 0.8 + Math.random() * 0.9;
        this.strafe = -this.strafe;
      }
      strafe = this.strafe * 0.50;

      // 换弹 / 弹尽 / 残血 → 优先撤退到掩体（节流重算，别每帧做射线）
      const st = e.weaponState();
      const needRetreat = e.reloading > 0 || (st && st.ammo <= 0) || e.health < 32;
      this.coverTimer -= dt;
      if (needRetreat) {
        if (this.coverTimer <= 0 || !this.coverPoint) {
          this.coverTimer = 0.8;
          this.coverPoint = this.findCover(ctx, this.target.pos);
        }
        coverOverride = this.coverPoint;
      } else {
        this.coverPoint = null;
      }
    }

    if (!hasDir) {
      // 站桩：守点时小幅游走（不再纯原地），并朝向枪声/来路预瞄
      if (this.state === 'hold' && this.objective) {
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

      // 准心对准时短暂急停提高精度，但只停 0.22 秒（不能一直站着不动）
      const angErr = Math.abs(M.wrapAngle(Math.atan2(
        this.target.pos[0] - e.pos[0], -(this.target.pos[2] - e.pos[2])) - e.yaw));
      if (angErr < 0.10 && dist < 26) {
        this.settleTimer += dt;
        forwardAmt *= (this.settleTimer < 0.22) ? 0.15 : 0.55;
      } else this.settleTimer = 0;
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
    const wx = nx * forwardAmt + rx * 0.70;
    const wz = nz * forwardAmt + rz * 0.70;
    const local = this.toLocal(wx, wz);
    w.f = local.f; w.r = local.r;

    // 卡住检测 → 跳一下 / 重新寻路
    const moved = M.v3dist(e.pos, this.lastPos);
    this.lastPos = e.pos.slice();
    if (moved < 0.015 && forwardAmt > 0) {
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
    this.path = NAV.path(this.e.pos, target);
    this.pathIndex = 0;
  };

  /* ---------------- 瞄准与射击 ---------------- */
  BotController.prototype.aimAndShoot = function (dt, ctx) {
    const e = this.e;
    const w = e.weapon();
    if (!w) return;

    let desiredYaw = e.yaw, desiredPitch = 0;
    let hasTarget = false;

    if (this.target && this.target.alive) {
      hasTarget = true;
      const eye = e.eyePos();
      const teye = this.target.eyePos();
      const aimPoint = [teye[0], teye[1] - 0.15, teye[2]];
      const dx = aimPoint[0] - eye[0], dy = aimPoint[1] - eye[1], dz = aimPoint[2] - eye[2];
      desiredYaw = Math.atan2(dx, -dz);
      desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

      // 误差随跟踪时间衰减
      const skill = Math.min(1, this.aimTime / this.cfg.skillTime);
      const err = this.cfg.err * (1 - skill * 0.85) * (this.targetVisible ? 1 : 2.2);
      desiredYaw += (Math.random() - 0.5) * err * 2;
      desiredPitch += (Math.random() - 0.5) * err * 1.2;

      if (e.speed() > 2.5) {
        desiredYaw += (Math.random() - 0.5) * err;
        desiredPitch += (Math.random() - 0.5) * err * 0.6;
      }
    } else if (this.state === 'hold') {
      // 守点预瞄：优先朝最近的枪声方向，否则朝敌方出生点（可能的来路），
      // 而不是傻盯着脚下那个 objective 点
      const m = this.match;
      let px = null, pz = null;
      if (this.lastSoundPos && m.time - this.lastSoundTime < 3.5) {
        px = this.lastSoundPos[0]; pz = this.lastSoundPos[2];
      } else {
        const spawns = m.map && m.map.spawns && m.map.spawns[e.team === 'T' ? 'CT' : 'T'];
        if (spawns && spawns.length) { px = spawns[0][0]; pz = spawns[0][1]; }
      }
      if (px !== null) {
        const dx = px - e.pos[0], dz = pz - e.pos[2];
        if (Math.hypot(dx, dz) > 0.5) { desiredYaw = Math.atan2(dx, -dz); desiredPitch = 0; }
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
    if (this.reactTimer > 0) { this.reactTimer -= dt; return; }
    if (this.burstPause > 0) { this.burstPause -= dt; return; }
    if (!e.canFire()) return;

    const dist = M.v3dist(e.pos, this.target.pos);
    const angErr = Math.abs(M.wrapAngle(desiredYaw - e.yaw));
    if (angErr > 0.14) return;                         // 准心还没对过去

    const eye = e.eyePos();
    const teye = this.target.eyePos();
    const dir = [teye[0] - eye[0], teye[1] - eye[1], teye[2] - eye[2]];
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const fwd = e.forward();
    const dot = (dir[0] * fwd[0] + dir[1] * fwd[1] + dir[2] * fwd[2]) / len;
    if (dot < 0.995) return;                          // 目标不在准心附近

    const auto = w.fire === 'auto';
    if (auto) {
      e.wish.fire = true;
      // 连发控制：避免倾泻弹药
      this.burstCount++;
      if (this.burstCount > 12) { this.burstCount = 0; this.burstPause = 0.25 + Math.random() * 0.4; }
    } else {
      e.wish.fire = true; e.firePressed = true;
      this.burstCount = 0;
      this.burstPause = 0.1 + Math.random() * 0.22;
    }
  };

  global.BotController = BotController;
  global.BOT_DIFF = DIFF;
})(window);
