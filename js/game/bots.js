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
  }

  BotController.prototype.setDifficulty = function (d) { this.cfg = DIFF[d] || DIFF.normal; };

  /* ---------------- 主循环 ---------------- */
  BotController.prototype.update = function (dt, ctx) {
    const e = this.e;
    if (!e.alive) {
      e.wish.f = 0; e.wish.r = 0; e.wish.fire = false;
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
    for (const other of ctx.entities) {
      if (other === e || !other.alive) continue;
      if (other.team === e.team) continue;
      const d = M.v3dist(eye, other.eyePos());
      if (d > this.cfg.hearing) continue;
      // 先用视锥粗筛，再做视线射线（省射线）
      const dir = [other.eyePos()[0] - eye[0], other.eyePos()[1] - eye[1], other.eyePos()[2] - eye[2]];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const fwd = e.forward();
      const dot = (dir[0] * fwd[0] + dir[1] * fwd[1] + dir[2] * fwd[2]) / len;
      const ang = Math.acos(M.clamp(dot, -1, 1));
      if (ang > 1.4 && d > 8) continue;
      if (!COL.visible(eye, other.eyePos())) continue;
      if (d < bestD) { bestD = d; best = other; }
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

  /** 在目标点附近取一个错开的站位，避免叠在一起 */
  BotController.prototype.scatter = function (target) {
    const r = 2.0 + (this.spread % 1) * 3.5;
    const a = this.spread;
    return [target[0] + Math.cos(a) * r, target[1], target[2] + Math.sin(a) * r];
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

    // ---- 交战时的横向拉扯 ----
    let strafe = 0;
    if (this.target && this.targetVisible && this.state !== 'defuse') {
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 0.45 + Math.random() * 0.85;
        this.strafe = -this.strafe;
      }
      strafe = this.strafe;
    }

    if (!hasDir) {
      // 站桩：守点时小幅移动
      if (this.state === 'hold' && this.objective) {
        const d = M.v3dist(e.pos, this.objective);
        if (d > 4) {
          const dx = this.objective[0] - e.pos[0], dz = this.objective[2] - e.pos[2];
          const len = Math.hypot(dx, dz) || 1;
          const f = this.toLocal(dx / len, dz / len);
          w.f = f.f; w.r = f.r;
        } else {
          // 小范围游走
          const a = this.watchYaw + Math.PI * 0.5;
          const f = this.toLocal(Math.sin(a) * 0.25, -Math.cos(a) * 0.25);
          w.f = f.f; w.r = f.r;
        }
      }
      return;
    }

    // 组合：前进 + 横向
    let forwardAmt = 1;
    if (this.target && this.targetVisible) {
      const dist = M.v3dist(e.pos, this.target.pos);
      if (dist < 6) forwardAmt = -0.35;       // 太近则后撤
      else if (dist > 20) forwardAmt = 1.0;
      else forwardAmt = 0.45;
      // 准心接近目标时停下射击以提高精度
      const angErr = Math.abs(M.wrapAngle(Math.atan2(this.target.pos[0] - e.pos[0], -(this.target.pos[2] - e.pos[2])) - e.yaw));
      if (dist < 26 && angErr < 0.10) forwardAmt = 0;
    }
    const rx = -nz * strafe, rz = nx * strafe;
    const wx = nx * forwardAmt + rx * 0.85;
    const wz = nz * forwardAmt + rz * 0.85;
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
    } else if (this.state === 'hold' && this.objective) {
      // 守点：看向来路
      const dx = this.objective[0] - e.pos[0], dz = this.objective[2] - e.pos[2];
      if (Math.hypot(dx, dz) > 0.5) { desiredYaw = Math.atan2(dx, -dz); desiredPitch = 0; }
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
