/* ============================================================
   entities.js — 玩家 / Bot 实体（移动、武器、命中盒、模型渲染）
   全局命名空间: Entity
   ============================================================ */
(function (global) {
  'use strict';

  const PHYS = {
    radius: 0.42,
    height: 1.80,
    crouchHeight: 1.25,
    eye: 1.62,
    crouchEye: 1.08,
    runSpeed: 6.0,
    walkSpeed: 2.6,
    crouchSpeed: 2.1,
    accel: 58,
    airAccel: 7,
    friction: 8.5,
    gravity: 16.0,
    jumpVel: 5.2,
    stepHeight: 0.46
  };

  let NEXT_ID = 1;

  function Entity(opts) {
    opts = opts || {};
    this.id = NEXT_ID++;
    this.name = opts.name || 'Player';
    this.team = opts.team || 'T';
    this.isBot = !!opts.isBot;
    this.isLocal = !!opts.isLocal;
    this.remote = !!opts.remote;

    this.pos = M.v3(opts.x || 0, opts.y || 0, opts.z || 0);
    this.vel = M.v3();
    this.yaw = opts.yaw || 0;
    this.pitch = 0;
    this.roll = 0;

    this.health = 100;
    this.armor = 0;
    this.helmet = false;
    this.money = opts.money === undefined ? 800 : opts.money;
    this.alive = true;
    this.deadTime = 0;

    this.crouching = false;
    this.walking = false;
    this.onGround = true;
    this.bob = 0;
    this.bobAmount = 0;
    this.landDip = 0;

    this.weapons = {};         // slot -> {id, ammo, reserve}
    this.slot = 3;             // 当前槽位 1主武 2手枪 3刀 4-6 投掷物
    this.reloading = 0;
    this.fireTimer = 0;
    this.deployTimer = 0;
    this.deployTotal = 0;       // 切枪动画总时长（用于算动画进度）
    this.reloadTotal = 0;       // 换弹动画总时长
    this.meleeSwing = 0;        // 匕首挥击动画剩余时间
    this.meleeSwingTotal = 0;
    this.throwAnim = 0;         // 投掷动画剩余时间
    this.throwAnimTotal = 0;
    this.vmKick = 0;            // 枪身后坐视觉强度 0~1（纯表现，不影响弹道）
    this.vmKickYaw = 0;         // 本发后坐的横向偏移方向（-1~1）
    this.vmMuzzle = [0, 0, 0];  // 视图空间枪口位置（供枪口火焰对齐）
    this.shotsFired = 0;
    this.lastShotTime = -99;
    this.spread = 0;
    this.recoilPitch = 0;       // 当前后坐力抬枪量（弧度）
    this.recoilYaw = 0;
    this.recoilVel = 0;
    this.recoilIndex = 0;       // 连发计数：用于后坐力曲线（连射越久抬得越多但有上限）
    this.recoilLastShot = -99;  // 上次开火时刻（用于判定是否同一连发）
    this.zoom = 1;
    this.scoped = false;
    this.flash = 0;            // 闪光致盲计时
    this.burning = 0;

    this.hasBomb = false;
    this.hasDefuse = false;
    this.grenades = { he: 0, smoke: 0, flash: 0 };
    this.grenadeCooldown = 0;

    this.kills = 0; this.deaths = 0; this.assists = 0; this.score = 0;

    // 控制器写入的意图
    // plant：T 安放 C4 的意图（本地玩家 = 按住左键；Bot = AI 的 use）
    // use  ：CT 拆弹的意图（本地玩家 = 按住 E；Bot = AI 的 use）
    // throwType / throwDir / throwPower：Bot 的投掷意图（玩家留空，走"当前槽位 + 准心方向"）
    this.wish = { f: 0, r: 0, jump: false, crouch: false, walk: false, fire: false, reload: false,
      use: false, plant: false, throwGrenade: false,
      throwType: null, throwDir: null, throwPower: null };
    this.firePressed = false;
    this.aimAt = null;         // Bot 目标
    this.desiredYaw = null;
    this.desiredPitch = 0;

    this.footstepAcc = 0;
    this.lastDamageTime = -99;
    this.lastAttacker = null;
    this.damagedBy = new Map();

    this.walkCycle = 0;
    this.punchTime = 0;

    if (opts.weapons) this.loadout(opts.weapons);
    else this.resetLoadout();
  }

  Entity.PHYS = PHYS;

  Entity.prototype.resetLoadout = function () {
    this.weapons = {};
    this.weapons[3] = { id: 'knife', ammo: 0, reserve: 0 };
    this.slot = 3;
  };

  /**
   * 选当前最有利的武器（Bot 用）
   * 优先：主武器（有弹/有备弹）→ 手枪 → 刀。
   * ⚠️ 早期 resetLoadout() 把 slot 设成 3（刀），之后补发默认手枪却没改 slot，
   *    导致 Bot 整场拿着匕首晃。切枪有 deployTimer，所以只在确实要换时才切。
   */
  Entity.prototype.selectBestWeapon = function () {
    for (const s of [1, 2, 3]) {
      const st = this.weapons[s];
      if (!st) continue;
      const w = WEAPONS.get(st.id);
      if (!w) continue;
      if (w.cls === 'melee') {
        if (this.slot !== 3) this.switchSlot(3);
        return 3;
      }
      // 有子弹，或弹匣空但还有备弹（可以换弹）→ 值得拿在手上
      if (st.ammo > 0 || st.reserve > 0) {
        if (this.slot !== s) this.switchSlot(s);
        return s;
      }
    }
    return this.slot;
  };

  Entity.prototype.loadout = function (list) {
    this.weapons = {};
    this.weapons[3] = { id: 'knife', ammo: 0, reserve: 0 };
    for (const item of list) {
      const w = WEAPONS.get(item.id);
      if (!w) continue;
      if (w.cls === 'grenade') {
        this.grenades[w.id] = (this.grenades[w.id] || 0) + (item.count || 1);
        continue;
      }
      const slot = w.slot;
      if (!this.weapons[slot]) this.weapons[slot] = { id: w.id, ammo: w.mag, reserve: w.reserve };
      else this.weapons[slot].reserve += w.reserve;
    }
    this.slot = this.weapons[1] ? 1 : (this.weapons[2] ? 2 : 3);
  };

  /** 某个武器槽的"实际属性"：有改装就用派生值（弹匣容量等），否则原厂 */
  Entity.prototype.weaponDef = function (st) {
    if (!st) return null;
    const base = WEAPONS.get(st.id);
    if (!base) return null;
    if (!st.mods || !global.MODS) return base;
    if (!st._derived) st._derived = MODS.applyMods(base, st.mods);
    return st._derived;
  };

  Entity.prototype.weapon = function () {
    const s = this.weapons[this.slot];
    if (!s) return WEAPONS.get('knife');
    const def = this.weaponDef(s);
    return def || WEAPONS.get('knife');
  };
  Entity.prototype.weaponState = function () { return this.weapons[this.slot] || null; };

  Entity.prototype.eyePos = function () {
    return [this.pos[0], this.pos[1] + (this.crouching ? PHYS.crouchEye : PHYS.eye), this.pos[2]];
  };

  Entity.prototype.forward = function () {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    return [Math.sin(this.yaw) * cp, sp, -Math.cos(this.yaw) * cp];
  };

  Entity.prototype.right = function () { return [Math.cos(this.yaw), 0, Math.sin(this.yaw)]; };

  Entity.prototype.speed = function () { return Math.hypot(this.vel[0], this.vel[2]); };

  /* ---------------- 主更新 ---------------- */
  Entity.prototype.update = function (dt, ctx) {
    if (!this.alive) {
      this.deadTime += dt;
      this.flash = Math.max(0, this.flash - dt);
      return;
    }
    this.fireTimer = Math.max(0, this.fireTimer - dt);
    this.reloading = Math.max(0, this.reloading - dt);
    this.deployTimer = Math.max(0, this.deployTimer - dt);
    this.grenadeCooldown = Math.max(0, this.grenadeCooldown - dt);
    this.flash = Math.max(0, this.flash - dt);
    this.burning = Math.max(0, this.burning - dt);
    this.punchTime = Math.max(0, this.punchTime - dt);
    // 视角模型动画计时（切枪/换弹/挥刀/投掷/后坐）
    this.meleeSwing = Math.max(0, this.meleeSwing - dt);
    this.throwAnim = Math.max(0, this.throwAnim - dt);
    this.vmKick = this.vmKick > 0 ? Math.max(0, this.vmKick - dt * 9.5) : 0;

    // ⚠️ 换弹完成的判定必须放在这里、且必须在 handleAutoReload 之前。
    //    早期版本把 finishReload 放在 match.update() 里、而 handleAutoReload
    //    在本函数里 —— 同一帧内 handleAutoReload 会把归零的 reloading 立刻重开成 2.4s，
    //    导致 match 侧的「reloading === 0」条件永远不成立 → **换弹永远无法完成**，
    //    弹药永远是 0（死循环：换弹→归零→自动重开→归零→…）。
    if (this.reloading === 0 && this._wasReloading) {
      this.finishReload();
      if (ctx && ctx.onReloadComplete) ctx.onReloadComplete(this);
    }
    this._wasReloading = this.reloading > 0;

    if (this.reloading === 0 && this.deployTimer === 0) this.handleAutoReload(ctx);

    this.updateMovement(dt, ctx);
    this.updateWeaponTimers(dt, ctx);
  };

  Entity.prototype.updateMovement = function (dt, ctx) {
    const w = this.weapon();
    const wish = this.wish;

    // 蹲下状态（有空间才能站起）
    if (wish.crouch) {
      if (!this.crouching) {
        this.crouching = true;
      }
    } else if (this.crouching) {
      // 尝试站起
      const tmp = [this.pos[0], this.pos[1], this.pos[2]];
      const hits = [];
      COL.overlap(
        [this.pos[0] - PHYS.radius, this.pos[1] + PHYS.crouchHeight, this.pos[2] - PHYS.radius],
        [this.pos[0] + PHYS.radius, this.pos[1] + PHYS.height, this.pos[2] + PHYS.radius], hits);
      let blocked = false;
      for (const b of hits) if (b.min[1] < this.pos[1] + PHYS.height - 0.02 && b.max[1] > this.pos[1] + PHYS.crouchHeight + 0.05) blocked = true;
      if (!blocked) this.crouching = false;
    }
    const height = this.crouching ? PHYS.crouchHeight : PHYS.height;

    // 期望速度
    let maxSpeed = PHYS.runSpeed;
    if (w && w.moveMul) maxSpeed *= w.moveMul;
    if (this.scoped) maxSpeed *= 0.45;
    if (this.crouching) maxSpeed = PHYS.crouchSpeed;
    else if (wish.walk) maxSpeed = PHYS.walkSpeed;
    if (this.burning > 0) maxSpeed *= 0.85;

    const f = wish.f, r = wish.r;
    const flen = Math.hypot(f, r);
    let wx = 0, wz = 0;
    if (flen > 0.01) {
      const nf = f / Math.max(1, flen), nr = r / Math.max(1, flen);
      const fx = Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = Math.sin(this.yaw);
      wx = (fx * nf + rx * nr) * maxSpeed;
      wz = (fz * nf + rz * nr) * maxSpeed;
    }

    const accel = this.onGround ? PHYS.accel : PHYS.airAccel;
    if (this.onGround) {
      // 摩擦
      const sp = Math.hypot(this.vel[0], this.vel[2]);
      if (sp > 0.01) {
        const drop = Math.max(sp, 2.5) * PHYS.friction * dt;
        const k = Math.max(0, sp - drop) / sp;
        this.vel[0] *= k; this.vel[2] *= k;
      }
    }
    // 加速（仅在有输入时）
    if (flen > 0.01) {
      const cur = [this.vel[0], this.vel[2]];
      const want = [wx, wz];
      const dvx = want[0] - cur[0], dvz = want[1] - cur[1];
      const dl = Math.hypot(dvx, dvz);
      if (dl > 0.001) {
        const add = Math.min(dl, accel * dt);
        this.vel[0] += dvx / dl * add;
        this.vel[2] += dvz / dl * add;
      }
    }

    // 重力 / 跳跃
    if (this.onGround && wish.jump) {
      this.vel[1] = PHYS.jumpVel;
      this.onGround = false;
      this.wish.jump = false;
    }
    this.vel[1] -= PHYS.gravity * dt;
    if (this.vel[1] < -40) this.vel[1] = -40;

    const wasGround = this.onGround;
    const fallSpeed = this.vel[1];
    COL.setDelta(dt);
    const res = COL.move(this.pos, this.vel, PHYS.radius, height, PHYS.stepHeight);
    this.onGround = res.onGround;
    if (!wasGround && res.onGround && fallSpeed < -3) {
      this.landDip = Math.min(0.18, -fallSpeed * 0.018);
      if (ctx && ctx.onLand) ctx.onLand(this, -fallSpeed);
    }
    this.landDip = Math.max(0, this.landDip - dt * 0.8);

    // 视角摇摆
    const sp = this.speed();
    this.bobAmount = M.damp(this.bobAmount, this.onGround ? Math.min(1, sp / 5.5) : 0, 8, dt);
    this.bob += dt * sp * 1.5;
    this.walkCycle += dt * sp * 1.35;

    // 脚步声
    if (this.onGround && sp > 0.6) {
      this.footstepAcc += sp * dt;
      const stride = this.crouching ? 2.2 : (wish.walk ? 1.9 : 1.35);
      if (this.footstepAcc > stride) {
        this.footstepAcc = 0;
        if (ctx && ctx.onFootstep) ctx.onFootstep(this, wish.walk || this.crouching);
      }
    }

    // 后坐力回正
    // 停火后回正更快（CS 的手感：松开扳机枪口就往下压回来）
    const firing = wish.fire || this.fireTimer > 0;
    const rec = (w && w.recover) ? w.recover : 7;
    const k = firing ? rec : rec * 2.1;      // 停火时回正速度 ×2.1
    this.recoilPitch = M.damp(this.recoilPitch, 0, k, dt);
    this.recoilYaw = M.damp(this.recoilYaw, 0, k * 0.85, dt);
    this.spread = M.damp(this.spread, 0, firing ? 5.0 : 9.0, dt);
    // 停火一段时间后重置连发序号
    if (!firing) this.recoilIndex = 0;
  };

  Entity.prototype.updateWeaponTimers = function (dt, ctx) {
    // 拉栓等特殊机制在开火时统一处理
  };

  Entity.prototype.handleAutoReload = function (ctx) {
    const st = this.weaponState();
    if (!st) return;
    const w = WEAPONS.get(st.id);
    if (!w || w.mag === 0) return;
    if (st.ammo <= 0 && st.reserve > 0) this.reload();
  };

  /* ---------------- 武器操作 ---------------- */
  Entity.prototype.canFire = function () {
    if (!this.alive || this.reloading > 0 || this.deployTimer > 0 || this.fireTimer > 0) return false;
    const st = this.weaponState();
    if (!st) return false;
    const w = WEAPONS.get(st.id);
    // 手雷和 C4 都不是"开火"的武器：C4 拿在手上只能安放
    if (!w || w.cls === 'grenade' || w.cls === 'bomb') return false;
    if (w.cls === 'melee') return true;          // 近战不需要弹药
    if (st.ammo <= 0) { this.reload(); return false; }
    return true;
  };

  Entity.prototype.reload = function () {
    const st = this.weaponState();
    if (!st) return false;
    // 用"实际属性"：装了扩容弹匣的枪，弹匣上限是派生值（45），
    // 否则原厂 30 就判定"已满"，扩容弹匣永远装不满
    const w = this.weaponDef(st);
    if (!w || !w.mag) return false;
    if (this.reloading > 0) return false;
    if (st.ammo >= w.mag || st.reserve <= 0) return false;
    this.reloading = w.reload;
    this.reloadTotal = w.reload;
    return true;
  };

  Entity.prototype.finishReload = function () {
    const st = this.weaponState();
    if (!st) return;
    const w = this.weaponDef(st);
    if (!w) return;
    const need = w.mag - st.ammo;
    const take = Math.min(need, st.reserve);
    st.ammo += take;
    st.reserve -= take;
  };

  Entity.prototype.switchSlot = function (slot) {
    if (slot === this.slot) return false;
    const st = this.weapons[slot];
    if (!st) return false;
    this.slot = slot;
    this._nadeOut = false;      // 重新掏出手雷时，手里重新有雷（清除「已出手」标记）
    this.reloading = 0;
    this.scoped = false;
    this.zoom = 1;
    const w = WEAPONS.get(st.id);
    this.deployTimer = w ? (w.cls === 'sniper' ? 0.85 : 0.45) : 0.2;
    this.deployTotal = this.deployTimer;
    this.fireTimer = this.deployTimer;
    return true;
  };

  Entity.prototype.hasSlot = function (slot) { return !!this.weapons[slot]; };

  /* ---------------- 命中盒 ---------------- */
  Entity.prototype.hitboxes = function () {
    const p = this.pos;
    const r = PHYS.radius;
    const h = this.crouching ? PHYS.crouchHeight : PHYS.height;
    const headY = h - 0.30, headH = 0.30;
    const chestTop = h - 0.30, chestBot = h * 0.56;
    const stomBot = h * 0.32;
    return [
      { part: 'head', min: [p[0] - 0.16, p[1] + headY, p[2] - 0.16], max: [p[0] + 0.16, p[1] + headY + headH, p[2] + 0.16] },
      { part: 'chest', min: [p[0] - r, p[1] + chestBot, p[2] - r], max: [p[0] + r, p[1] + chestTop, p[2] + r] },
      { part: 'stomach', min: [p[0] - r, p[1] + stomBot, p[2] - r], max: [p[0] + r, p[1] + chestBot, p[2] + r] },
      { part: 'leg', min: [p[0] - r, p[1], p[2] - r], max: [p[0] + r, p[1] + stomBot, p[2] + r] }
    ];
  };

  /* ---------------- 受伤 ---------------- */
  /**
   * 护甲吸伤：按命中部位给一个概率，被挡下的伤害转化为护甲耐久消耗。
   *   - 躯干（胸/腹）：55% 概率被护甲挡下
   *   - 头部：**戴头盔**时 80% 概率挡下；没头盔则完全不保护
   *   - 腿部：不覆盖，直接吃伤害
   * 挡下时：能挡多少就从护甲扣多少，剩下的才进血量（总量守恒）。
   * 没挡下时：正常受伤，护甲仍会掉一点磨损。
   * 返回实际进入血量的伤害。
   */
  Entity.prototype.absorbWithArmor = function (dmg, part) {
    if (this.armor <= 0) return dmg;
    const head = part === 'head';
    const torso = part === 'chest' || part === 'stomach';
    if (!head && !torso) return dmg;
    if (head && !this.helmet) return dmg;

    const chance = head ? 0.80 : 0.55;
    if (Math.random() > chance) {
      // 没挡住：全额进血，护甲轻微磨损（打在身上总会有损耗）
      const wear = Math.min(this.armor, dmg * 0.15);
      this.armor = Math.max(0, this.armor - wear);
      return dmg;
    }
    // 挡住了：穿透率越低，护甲吃得越多
    const pen = head ? 0.26 : 0.30;
    const wantAbsorb = dmg * (1 - pen);
    const armorLost = Math.min(this.armor, wantAbsorb);
    this.armor = Math.max(0, this.armor - armorLost);
    // 护甲不足时，缺口部分照样进血
    return Math.max(1, Math.round(dmg - armorLost));
  };

  Entity.prototype.applyDamage = function (amount, part, attacker, ctx) {
    if (!this.alive) return 0;
    const raw = Math.round(amount);
    const dmg = this.absorbWithArmor(raw, part);
    this.health -= dmg;
    this.lastDamageTime = 0;
    this.lastAttacker = attacker;
    if (attacker && attacker !== this) {
      this.damagedBy.set(attacker.id, (this.damagedBy.get(attacker.id) || 0) + dmg);
      if (!attacker.damagedBy) attacker.damagedBy = new Map();
      attacker.damagedBy.set(this.id, (attacker.damagedBy.get(this.id) || 0) + dmg);
    }
    if (this.health <= 0) {
      this.health = 0;
      this.alive = false;
      this.deaths++;
      this.deadTime = 0;
      if (ctx && ctx.onDeath) ctx.onDeath(this, attacker, part);
    }
    return dmg;
  };

  /* ---------------- 模型渲染 ---------------- */
  const TINT = {
    T: [1, 1, 1, 1], CT: [1, 1, 1, 1]
  };
  const WHITE = [1, 1, 1, 1];              // 不变色的部件（用材质本身的纹理色）
  const POLY_DARK = [0.34, 0.34, 0.37, 1]; // 消音器 / 深色聚合物

  /* ---------------- 枪械识别度（打破「黑块块」） ----------------
   * 每把枪的枪身主色调 + 若干标志性部件，让枪一眼能认出来。
   *
   * ⚠️ 这套积木是「第一人称 / Bot 手持 / 地上掉落」三处共用的（见 gunBlocks）：
   *    以前三名玩家各画各的，第一人称有识别件、第三人称只有一个方块、
   *    地上的枪干脆只有一个变色长条，同一把 AK 三个地方长得完全不一样。
   *    现在统一在枪身局部空间描述：原点 = 枪身中心，+x 右，+y 上，-z 前（枪口）；
   *    单位是真实米制，第一人称渲染时整体乘 VM_SCALE 缩到画面里。
   */
  const VM_SCALE = 0.62;                 // 第一人称视角模型整体缩放

  const BODY_TINT = {
    ak47: [1.06, 0.82, 0.56, 1],     // AK 暖木
    m4: [0.80, 0.82, 0.86, 1],       // M4 深灰聚合物
    galil: [0.96, 0.86, 0.70, 1],    // Galil 暖钢
    awp: [0.60, 0.76, 0.53, 1],      // AWP 绿木
    mp9: [0.66, 0.68, 0.72, 1],      // MP9 深聚合物
    xm1014: [0.86, 0.58, 0.38, 1],   // 霰弹枪 棕木
    m249: [0.74, 0.72, 0.68, 1],     // M249 军用钢
    deagle: [1.10, 1.10, 1.16, 1],   // 沙鹰 亮银
    glock: [0.58, 0.60, 0.64, 1],    // 格洛克 黑聚合物
    usp: [0.50, 0.55, 0.62, 1]       // USP 蓝黑
  };
  // 型号识别件：[dx, dy, dz, sx, sy, sz, layer, tint, ryaw, rpitch]（真实米制）
  //
  // ⚠️ 贴装铁律（ver1.10.7 修的就是这个）：
  //   1) 完全埋在枪身里的件**看不见**（被不透明主块挡掉），等于白画；
  //   2) 完全离开枪身的件会**浮空**（格洛克消音器曾悬在枪口前 9cm）；
  //   所以每个件都必须「骑」在枪身或相邻件的表面上，压进去 5~20mm。
  //   枪身半尺寸见 WEAPON_SHAPE：步枪 ±0.045/±0.09/±0.39、狙击 ±0.045/±0.095/±0.49、
  //   冲锋枪 ±0.0425/±0.085/±0.26、霰弹 ±0.055/±0.10/±0.38、机枪 ±0.07/±0.11/±0.45、
  //   手枪 ±0.0375/±0.08/±0.15。
  const GUN_KIT = {
    ak47: [
      [0, 0.022, -0.245, 0.104, 0.146, 0.270, 'gun_wood', [1.02, 0.78, 0.50, 1]],        // 木护木（比枪身宽 7mm，包住枪管）
      [0, 0.012, 0.500, 0.082, 0.135, 0.260, 'gun_wood', [0.90, 0.66, 0.44, 1]],         // 木枪托
      [0, 0.108, -0.340, 0.024, 0.050, 0.024, 'gun_metal', [0.88, 0.88, 0.90, 1]],       // 前准星座
      [0, 0.097, 0.020, 0.022, 0.038, 0.024, 'gun_metal', [0.88, 0.88, 0.90, 1]],        // 后照门
      [0, -0.190, -0.070, 0.070, 0.212, 0.075, 'gun_metal', [0.60, 0.46, 0.30, 1], 0, 0.22] // 弯弹匣
    ],
    m4: [
      [0, 0.094, 0.000, 0.046, 0.028, 0.300, 'gun_metal', [0.72, 0.75, 0.80, 1]],        // 顶部导轨
      [0, 0.022, -0.250, 0.098, 0.140, 0.250, 'gun_polymer', [0.34, 0.36, 0.40, 1]],     // 前护木
      [0, 0.126, 0.075, 0.030, 0.060, 0.085, 'gun_metal', [0.60, 0.63, 0.68, 1]],        // 提把 / 后照门
      [0, 0.005, 0.480, 0.046, 0.078, 0.220, 'gun_polymer', [0.30, 0.32, 0.35, 1]]       // 缓冲管
    ],
    galil: [
      [0, 0.012, 0.485, 0.034, 0.100, 0.230, 'gun_metal', [0.52, 0.54, 0.58, 1]],        // 折叠枪托
      [0, 0.020, -0.245, 0.100, 0.138, 0.250, 'gun_metal', [0.92, 0.86, 0.74, 1]],       // 前护木
      [0, 0.101, -0.330, 0.022, 0.048, 0.022, 'gun_metal', [0.88, 0.88, 0.90, 1]]        // 准星座
    ],
    awp: [
      [0, 0.030, -0.700, 0.048, 0.048, 0.460, 'gun_metal', [0.80, 0.80, 0.86, 1]],       // 长枪管（后段插进枪身 20mm）
      [0, 0.010, 0.620, 0.088, 0.150, 0.300, 'gun_wood', [0.50, 0.66, 0.46, 1]],         // 大枪托
      [0, -0.075, 0.420, 0.062, 0.090, 0.140, 'gun_wood', [0.48, 0.62, 0.44, 1]]         // 拇指孔握把
    ],
    mp9: [
      [0, 0.010, 0.335, 0.034, 0.085, 0.190, 'gun_polymer', [0.30, 0.32, 0.35, 1]],      // 折叠枪托
      [0, 0.088, -0.030, 0.044, 0.026, 0.200, 'gun_metal', [0.70, 0.72, 0.76, 1]],       // 顶部短轨
      [0, -0.115, -0.130, 0.032, 0.100, 0.032, 'gun_polymer', [0.30, 0.32, 0.35, 1]]     // 折叠前握把
    ],
    xm1014: [
      [0, 0.018, -0.250, 0.124, 0.150, 0.260, 'gun_wood', [0.84, 0.58, 0.38, 1]],        // 泵动护木（包住枪管）
      [0, 0.055, -0.520, 0.062, 0.062, 0.300, 'gun_metal', [0.75, 0.75, 0.80, 1]],       // 粗枪管
      [0, -0.030, -0.510, 0.054, 0.054, 0.280, 'gun_metal', [0.66, 0.68, 0.72, 1]],      // 管状弹仓
      [0, 0.010, 0.500, 0.092, 0.155, 0.280, 'gun_wood', [0.78, 0.54, 0.36, 1]]          // 木枪托
    ],
    m249: [
      [0, 0.1425, -0.050, 0.104, 0.095, 0.190, 'gun_polymer', [0.44, 0.50, 0.34, 1]],    // 顶置弹箱
      [-0.032, -0.1675, -0.340, 0.032, 0.175, 0.032, 'gun_metal', [0.80, 0.82, 0.85, 1]], // 两脚架（左）
      [0.032, -0.1675, -0.340, 0.032, 0.175, 0.032, 'gun_metal', [0.80, 0.82, 0.85, 1]],  // 两脚架（右）
      [0, -0.140, -0.090, 0.085, 0.100, 0.170, 'gun_polymer', [0.44, 0.50, 0.34, 1]],    // 下挂弹袋
      [0, 0.012, 0.535, 0.060, 0.105, 0.210, 'gun_polymer', [0.40, 0.44, 0.30, 1]]       // 枪托
    ],
    deagle: [
      [0, 0.100, -0.020, 0.082, 0.062, 0.280, 'gun_metal', [1.12, 1.12, 1.18, 1]],       // 大滑套（骑在枪身顶部）
      [0, 0.100, -0.185, 0.048, 0.048, 0.070, 'gun_metal', [1.00, 1.00, 1.06, 1]]        // 枪口制退器
    ],
    glock: [
      [0, 0.092, -0.015, 0.080, 0.052, 0.270, 'gun_metal', [0.72, 0.74, 0.78, 1]],       // 滑套
      [0, 0.092, -0.170, 0.052, 0.044, 0.055, 'gun_metal', [0.60, 0.62, 0.66, 1]]        // 套筒前段
    ],
    usp: [
      [0, 0.090, -0.010, 0.078, 0.050, 0.265, 'gun_metal', [0.68, 0.70, 0.76, 1]],       // 滑套
      [0, 0.120, 0.060, 0.024, 0.020, 0.030, 'gun_metal', [0.88, 0.88, 0.92, 1]]         // 高照门
    ]
  };
  // 这些枪的弹匣由 GUN_KIT 自己提供（AK 的弯弹匣），不要再叠一个通用直弹匣
  const GUN_KIT_NO_MAG = { ak47: 1 };

  /**
   * 尸体：平躺在地上的一具身体。
   *
   * ⚠️ 以前是「拿活着的那套站姿模型 + 把四肢拧一下」当尸体，
   * 结果人死了还杵在原地、只是歪着，看起来像抽搐。
   * 这里单独画一个躺平的低多边形身体（几个盒子，和整体风格一致）。
   */
  Entity.prototype.drawCorpse = function (R) {
    const p = this.pos;
    const yaw = this.yaw;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw);    // 前
    const rx = Math.cos(yaw), rz = Math.sin(yaw);     // 右
    const shirt = this.team === 'CT' ? 'shirt_ct' : 'shirt_t';
    const tint = this.team === 'CT' ? [0.78, 0.86, 1.0, 1] : [1.0, 0.86, 0.72, 1];
    const m = M.mat4();

    // 刚倒下时有一个很快的"拍地"过渡（0.18 秒），不至于看起来像凭空躺下
    const k = Math.min(1, this.deadTime * 5.5);
    const drop = (1 - k) * 0.55;      // 还没落地的高度

    const put = (forward, right, y, sx, sy, sz, layer, t) => {
      const cx = p[0] + fx * forward + rx * right;
      const cz = p[2] + fz * forward + rz * right;
      M.mat4compose(m, [cx, p[1] + y + drop, cz], yaw, 0, 0, sx, sy, sz);
      R.addInstance(m, layer, t);
    };

    // 躯干（沿前后方向长）
    put(0, 0, 0.17, 0.50, 0.24, 0.62, shirt, tint);
    // 头（朝前）
    put(0.40, 0, 0.15, 0.26, 0.26, 0.26, 'skin', [1, 1, 1, 1]);
    // 双腿（朝后）
    put(-0.44, 0.13, 0.11, 0.40, 0.19, 0.22, 'pants', tint);
    put(-0.44, -0.13, 0.11, 0.40, 0.19, 0.22, 'pants', tint);
    // 手臂（摊在身体两侧）
    put(0.02, 0.31, 0.10, 0.34, 0.14, 0.14, shirt, tint);
    put(0.02, -0.31, 0.10, 0.34, 0.14, 0.14, shirt, tint);

    // 地上的血迹（贴在身体下方，轻微一点，不要抢视线）
    if (R.addSprite) {
      R.addSprite([p[0], p[1] + 0.02, p[2]], 0.62, 'blood',
        [0.9, 0.1, 0.1, 0.35 * k]);
    }
  };

  /**
   * 绘制角色模型（远端玩家 / Bot）
   */
  Entity.prototype.drawModel = function (R, opts) {
    opts = opts || {};
    // 阵亡 → 走尸体模型（躺在地上），不再用站姿模型歪一下充当尸体
    if (!this.alive) { this.drawCorpse(R); return; }

    const p = this.pos;
    const yaw = this.yaw;
    const crouch = this.crouching;
    const m = M.mat4();
    const tint = this.team === 'CT' ? [0.78, 0.86, 1.0, 1] : [1.0, 0.86, 0.72, 1];

    const legH = crouch ? 0.42 : 0.86;
    const bodyY = crouch ? 0.42 : 0.86;
    const bodyH = crouch ? 0.52 : 0.60;
    const headY = bodyY + bodyH;

    // 这套模型现在只给活人用，倒塌位移恒为 0（保留变量是为了不改动下面一堆 put 的算式）
    const deadFlat = 0;

    const swing = Math.sin(this.walkCycle) * 0.32 * Math.min(1, this.speed() / 4.5) * (this.onGround ? 1 : 0);

    const put = (px, py, pz, sx, sy, sz, layer, t, pitch, roll) => {
      M.mat4compose(m, [px, py, pz], yaw, pitch || 0, roll || 0, sx, sy, sz);
      R.addInstance(m, layer, t);
    };

    // 腿
    const legOff = 0.13;
    const legSwing = swing;
    put(p[0] + Math.cos(yaw) * legOff, p[1] + legH / 2 - deadFlat * legH * 0.85, p[2] + Math.sin(yaw) * legOff,
      0.24, legH, 0.26, 'pants', tint, 0, deadFlat * 1.2 + legSwing);
    put(p[0] - Math.cos(yaw) * legOff, p[1] + legH / 2 - deadFlat * legH * 0.85, p[2] - Math.sin(yaw) * legOff,
      0.24, legH, 0.26, 'pants', tint, 0, deadFlat * 1.2 - legSwing);

    // 躯干
    put(p[0], p[1] + bodyY + bodyH / 2 - deadFlat * 0.3, p[2], 0.54, bodyH, 0.32,
      this.team === 'CT' ? 'shirt_ct' : 'shirt_t', tint, 0, deadFlat * 1.2);

    // 头
    put(p[0], p[1] + headY + 0.15 - deadFlat * 0.55, p[2], 0.28, 0.30, 0.28,
      'skin', [1, 1, 1, 1], 0, deadFlat * 1.4);

    // 手臂
    const armY = bodyY + bodyH * 0.72;
    const armPitch = this.alive ? -0.9 : 0;
    put(p[0] + Math.cos(yaw) * 0.34, p[1] + armY - deadFlat * 0.3, p[2] + Math.sin(yaw) * 0.34,
      0.16, 0.52, 0.18, this.team === 'CT' ? 'shirt_ct' : 'shirt_t', tint, armPitch, deadFlat * 1.2);
    put(p[0] - Math.cos(yaw) * 0.30, p[1] + armY - deadFlat * 0.3, p[2] - Math.sin(yaw) * 0.30,
      0.16, 0.52, 0.18, this.team === 'CT' ? 'shirt_ct' : 'shirt_t', tint, armPitch + 0.25, deadFlat * 1.2);

    // ---- 背后的 C4：携带炸弹的玩家第三人称能直接看出来 ----
    if (this.alive && this.hasBomb) {
      const ox = Math.sin(yaw), oz = -Math.cos(yaw);      // 前方
      const bx = p[0] - ox * 0.21, bz = p[2] - oz * 0.21; // 背后
      const by = p[1] + bodyY + bodyH * 0.55;
      // 包体（橄榄绿，比衣服亮一档才看得出来）
      put(bx, by, bz, 0.30, 0.17, 0.20, 'gun_polymer', [1.35, 1.24, 0.55, 1], 0, 0);
      // 束带（原来是近黑的深灰，按需求改成深绿；红色指示灯保持不变）
      put(bx, by + 0.11, bz, 0.33, 0.035, 0.23, 'pants', [0.10, 0.32, 0.16, 1], 0, 0);
      // 红色指示灯（闪烁）
      const on = (Math.floor(Date.now() / 500) % 2) === 0;
      put(bx - ox * 0.11, by + 0.02, bz - oz * 0.11, 0.06, 0.06, 0.06,
        'gun_metal', on ? [1.6, 0.16, 0.10, 1] : [0.55, 0.12, 0.09, 1], 0, 0);
    }

    // 手中的武器：以"当前槽位里实际装着什么"为准
    if (this.alive) {
      const stHand = this.weaponState();
      const w = stHand ? this.weapon() : null;
      if (w && w.cls === 'bomb') {
        // 手持 C4（安放时被其他玩家看到）
        const fx = Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = Math.sin(yaw);
        const gx = p[0] + fx * 0.34 + rx * 0.10;
        const gy = p[1] + (crouch ? 0.72 : 1.06);
        const gz = p[2] + fz * 0.34 + rz * 0.10;
        put(gx, gy, gz, 0.26, 0.14, 0.20, 'gun_polymer', [0.86, 0.78, 0.30, 1], 0, 0);
      } else if (w && w.cls !== 'grenade') {
        const fx = Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = Math.sin(yaw);
        const gx = p[0] + fx * 0.42 + rx * 0.16;
        const gy = p[1] + armY - 0.02;
        const gz = p[2] + fz * 0.42 + rz * 0.16;
        if (w.cls === 'melee') {
          // 匕首：细长刀身
          put(gx, gy, gz, 0.006, 0.022, 0.32, 'steel', [1, 1, 1, 1], 0, 0);
          put(gx - 0.03, gy - 0.01, gz + 0.17, 0.030, 0.034, 0.09, 'gun_polymer', [0.2, 0.2, 0.22, 1], 0, 0);
        } else {
          // 与第一人称共用同一套积木（gunBlocks）：
          // Bot 手里的枪和玩家自己看到的完全一致 —— 以前这里是一份手写的简化版，
          // 既没有型号识别件（AK 木护木、AWP 长枪管…），尺寸也和第一人称对不上。
          const base = M.mat4();
          M.mat4compose(base, [gx, gy, gz], yaw, 0, 0, 1, 1, 1);
          emitBlocks(gunBlocks(w, w.mods || {}), base, 1,
            (mm, layer, t) => R.addInstance(mm, layer, t));
        }
      }
    }
  };

  /* ---------------- 视角模型（第一人称武器） ---------------- */
  const WEAPON_SHAPE = {
    pistol: { w: 0.075, h: 0.16, l: 0.30, layer: 'gun_metal' },
    smg: { w: 0.085, h: 0.17, l: 0.52, layer: 'gun_polymer' },
    rifle: { w: 0.09, h: 0.18, l: 0.78, layer: 'gun_metal' },
    sniper: { w: 0.09, h: 0.19, l: 0.98, layer: 'gun_wood' },
    shotgun: { w: 0.11, h: 0.20, l: 0.76, layer: 'gun_wood' },
    lmg: { w: 0.14, h: 0.22, l: 0.90, layer: 'gun_metal' },
    knife: { w: 0.03, h: 0.05, l: 0.34, layer: 'gun_metal' },
    grenade: { w: 0.10, h: 0.14, l: 0.10, layer: 'gun_polymer' },
    c4: { w: 0.14, h: 0.075, l: 0.11, layer: 'gun_polymer' }
  };

  const GUN_CLASSES = { pistol: 1, smg: 1, rifle: 1, sniper: 1, heavy: 1 };

  /**
   * 把一把枪拆成「积木」列表（真实米制，枪身局部空间）。
   *
   * 第一人称视角模型 / Bot 第三个手持 / 地上掉落的枪，三处都调这一个函数，
   * 所以同一把 AK 在三个地方长得完全一样 —— 以前是三份各自硬编码的代码。
   *
   * @param {object} w     WEAPONS.get() 拿到的武器定义
   * @param {object} mods  该枪的改装配置 { slotId: partId }
   * @param {object} opt   { magDrop } 换弹时弹匣下坠量（米，只有第一人称会传）
   * @returns {Array} 元素：[dx, dy, dz, sx, sy, sz, layer, tint, ryaw, rpitch]
   */
  function gunBlocks(w, mods, opt) {
    const out = [];
    if (!w) return out;
    opt = opt || {};
    const shape = WEAPON_SHAPE[w.shape] || WEAPON_SHAPE.rifle;
    const cls = w.cls;
    const push = (dx, dy, dz, sx, sy, sz, layer, tint, ryaw, rpitch) => {
      out.push([dx, dy, dz, sx, sy, sz, layer, tint || WHITE, ryaw || 0, rpitch || 0]);
    };

    // ---- 枪身主块 ----
    push(0, 0, 0, shape.w, shape.h, shape.l,
      w.vmLayer || shape.layer || 'gun_metal', BODY_TINT[w.id] || WHITE);

    // ---- 型号识别件（AK 木护木、AWP 长枪管、M249 弹箱…）----
    const kit = GUN_KIT[w.id];
    if (kit) for (let i = 0; i < kit.length; i++) out.push(kit[i]);

    if (!GUN_CLASSES[cls]) return out;      // 刀 / 投掷物 / C4 没有枪械部件

    const MO = global.MODS;
    const part = (slot) => (MO ? MO.getPart(slot, mods && mods[slot]) : null);
    const halfL = shape.l * 0.5;
    const halfH = shape.h * 0.5;
    const isPistol = cls === 'pistol';

    // ---- 枪管 / 枪口装置 ----
    // 枪管后段一律**插进枪身 20mm**：以前按「枪身半长 + 偏移」摆，
    // 装加长枪管/消音器时偏移算错就会看到一根浮在枪口前的管子。
    let bLen = 0.160, bW = 0.042;
    const bp = part('barrel');
    if (bp) {
      if (bp.id === 'barrel_long') { bLen = 0.300; bW = 0.038; }
      else if (bp.id === 'barrel_short') { bLen = 0.090; bW = 0.046; }
      else if (bp.id === 'barrel_flash') { bLen = 0.190; bW = 0.044; }
      else if (bp.id === 'barrel_silencer') { bLen = 0.160; bW = 0.046; }
    }
    const bY = halfH * 0.30;            // 枪管轴线（略高于枪身中线）
    const bz = -(halfL + bLen * 0.5 - 0.02);
    const muzzlePart = bp && (bp.id === 'barrel_flash' || bp.id === 'barrel_silencer') ? bp : null;
    if (isPistol) {
      // 手枪滑套已经到枪口了，只有装消音/消焰器时前面才多一截（紧贴枪口，压进去 12mm）
      if (muzzlePart) {
        const isSil = muzzlePart.id === 'barrel_silencer';
        const mLen = isSil ? 0.200 : 0.090;
        const mW = isSil ? 0.070 : 0.060;
        push(0.004, bY, -(halfL + mLen * 0.5 - 0.012), mW, mW, mLen,
          isSil ? 'gun_polymer' : 'gun_metal', isSil ? POLY_DARK : WHITE);
      }
    } else {
      push(0, bY, bz, bW, bW, bLen, 'gun_metal', WHITE);
      if (muzzlePart) {
        // 枪口装置接在枪管前端（压进去 12mm），不会悬空
        const isSil = muzzlePart.id === 'barrel_silencer';
        const mLen = isSil ? 0.220 : 0.100;
        const mW = isSil ? 0.076 : 0.070;
        push(0, bY, bz - bLen * 0.5 - mLen * 0.5 + 0.012, mW, mW, mLen,
          isSil ? 'gun_polymer' : 'gun_metal', isSil ? POLY_DARK : WHITE);
      }
    }

    // ---- 握把（顶端插进枪身 30mm）----
    const rg = part('rearGrip');
    const light = rg && rg.id === 'rear_light';
    const gW = light ? 0.052 : 0.061;
    const gH = light ? 0.150 : 0.177;
    const gy = -halfH - gH * 0.5 + 0.03;
    if (isPistol) {
      push(0.006, gy + 0.02, halfL * 0.55, gW, gH, 0.100, 'gun_polymer', WHITE, 0, 0.26);
    } else {
      push(-0.020, gy, halfL * 0.58, gW, gH, 0.098, 'gun_polymer', WHITE, 0, 0.28);
    }

    if (isPistol) {
      // 手枪没有弹匣井/前握把/枪托这些位，瞄具照常
      emitOptic(push, shape, part, cls);
      return out;
    }

    // ---- 弹匣（换弹时第一人称会传 magDrop 让它掉出来）----
    let magH = 0.226;
    const mp = part('magazine');
    if (mp) {
      if (mp.id === 'mag_ext') magH = 0.315;
      else if (mp.id === 'mag_quick') magH = 0.169;
    }
    const drop = opt.magDrop || 0;
    if (!GUN_KIT_NO_MAG[w.id]) {
      push(0.013, -halfH - magH * 0.5 + 0.05 - drop, halfL * 0.10, 0.070, magH, 0.121,
        'gun_polymer', WHITE, 0, 0.30 + drop);
    }

    // ---- 前握把改装（顶端插进枪身 20~30mm）----
    const fg = part('foregrip');
    if (fg && fg.id !== 'grip_std') {
      const fz = -halfL * 0.58;
      if (fg.id === 'grip_laser') {
        push(-0.004, -halfH - 0.008, fz, 0.050, 0.050, 0.110, 'gun_metal', [0.35, 0.85, 0.80, 1]);
      } else if (fg.id === 'grip_bipod') {
        push(-0.030, -halfH - 0.055, fz, 0.030, 0.175, 0.030, 'gun_metal', [0.80, 0.82, 0.85, 1]);
        push(0.030, -halfH - 0.055, fz, 0.030, 0.175, 0.030, 'gun_metal', [0.80, 0.82, 0.85, 1]);
      } else {
        push(-0.020, -halfH - 0.055, fz, 0.048, 0.170, 0.055, 'gun_polymer', WHITE, 0,
          fg.id === 'grip_angled' ? 0.42 : 0);
      }
    }

    // ---- 枪托改装（前端压进枪身 20mm）----
    const sp = part('stock');
    if (sp && sp.id !== 'stock_std') {
      const stLen = sp.id === 'stock_none' ? 0 : sp.id === 'stock_fold' ? 0.180 : 0.275;
      if (stLen > 0) {
        push(0, 0.016, halfL + stLen * 0.5 - 0.02,
          sp.id === 'stock_buffer' ? 0.094 : 0.077, 0.116, stLen, 'gun_polymer', [0.62, 0.64, 0.68, 1]);
      }
    }

    emitOptic(push, shape, part, cls);
    return out;
  }

  /**
   * 瞄具（含狙击枪默认自带的那支）
   *
   * 以前瞄具按「枪身半高 + 固定偏移」摆，4 倍镜会悬在枪身上方 4cm。
   * 现在拆成「底座 + 镜筒」两段：底座压进枪身上沿，镜筒压在底座上，
   * 像真的镜桥一样有东西托着。
   */
  function emitOptic(push, shape, part, cls) {
    const halfH = shape.h * 0.5;
    const op = part('optic');
    if (op && op.id !== 'optic_std') {
      const isX = op.id === 'optic_x4' || op.id === 'optic_x2';
      const oLen = op.id === 'optic_x4' ? 0.320 : op.id === 'optic_x2' ? 0.250 : 0.130;
      const oR = op.id === 'optic_x4' ? 0.032 : op.id === 'optic_x2' ? 0.029 : 0.024;
      const oZ = isX ? -0.060 : -0.010;
      const baseTop = halfH + 0.004;
      push(0, baseTop - 0.012, oZ, 0.044, 0.024, Math.min(0.180, oLen * 0.6),
        'gun_metal', [0.62, 0.63, 0.68, 1]);                                   // 镜桥底座
      push(0, baseTop - 0.014 + oR, oZ, oR, oR, oLen,
        'gun_metal', [0.72, 0.72, 0.78, 1]);                                   // 镜筒
      if (!isX) push(0, baseTop - 0.014 + oR, oZ - oLen * 0.5 - 0.006, 0.026, 0.026, 0.022,
        'gun_metal', [0.55, 0.60, 0.70, 1]);                                   // 前置红点
    } else if (cls === 'sniper') {
      const oR = 0.034;
      const baseTop = halfH + 0.004;
      push(0, baseTop - 0.012, -0.040, 0.048, 0.024, 0.160, 'gun_metal', [0.62, 0.63, 0.68, 1]);
      push(0, baseTop - 0.014 + oR, -0.040, oR, oR, 0.330, 'gun_metal', [0.72, 0.72, 0.78, 1]);
    }
  }

  /**
   * 把 gunBlocks() 的积木批量塞进渲染器。
   * @param {Array} blocks  gunBlocks 的返回值
   * @param {mat4}  base    基矩阵（位置 / 朝向）
   * @param {number} scale  整体缩放（第一人称 VM_SCALE，手持 / 掉落为 1）
   * @param {function} emit (mat, layerName, tint) => void
   */
  function emitBlocks(blocks, base, scale, emit) {
    const local = M.mat4();
    const world = M.mat4();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      M.mat4compose(local,
        [b[0] * scale, b[1] * scale, b[2] * scale],
        b[8] || 0, b[9] || 0, 0,
        b[3] * scale, b[4] * scale, b[5] * scale);
      M.mat4mul(world, base, local);
      emit(world, b[6], b[7]);
    }
  }

  /**
   * 视角模型整体位姿（相机空间）
   * 返回 { dx, dy, dz, yaw, pitch, roll } —— 施加在整把枪/刀/雷上。
   *
   * 设计要点：
   *   - 切枪：枪从画面下方抬起（deployTimer 归零前一直有效）
   *   - 换弹：下压 + 侧倾 + 轻微右转，配合弹匣下坠，读起来像"在换弹"
   *   - 挥刀：蓄力（右上抬起）→ 快速斜劈（左下）→ 收势
   *   - 投掷：先向后下方收，再向前上方送
   *   - 后坐：枪口上抬 + 向后 + 一点点随机横向抖动
   * 这些都只是表现，不参与弹道计算（弹道只看 recoil / spread）。
   */
  Entity.prototype._vmPose = function () {
    const p = { dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, roll: 0 };

    // ---- 切枪：从下方抬起 ----
    if (this.deployTimer > 0 && this.deployTotal > 0) {
      const k = this.deployTimer / this.deployTotal;   // 1 → 0
      const e = k * k;                                 // 缓出（开头掉得快，末段轻放）
      p.dy -= 0.34 * e;
      p.dz += 0.12 * e;
      p.dx -= 0.05 * e;
      p.pitch += 0.80 * e;
      p.roll += 0.30 * e;
    }

    // ---- 换弹：下压侧倾 ----
    if (this.reloading > 0 && this.reloadTotal > 0) {
      const t = 1 - this.reloading / this.reloadTotal; // 0 → 1
      const s = Math.sin(Math.PI * t);                 // 0→1→0
      p.pitch += 0.34 * s;
      p.roll += 0.46 * s;
      p.yaw += 0.12 * s;
      p.dy -= 0.085 * s;
      p.dx -= 0.055 * s;
    }

    // ---- 投掷：后收 → 前送 ----
    if (this.throwAnim > 0 && this.throwAnimTotal > 0) {
      const t = 1 - this.throwAnim / this.throwAnimTotal;  // 0 → 1
      // 前 55% 向后下方蓄力，后 45% 向前甩出
      const wind = Math.min(1, t / 0.55);
      const send = Math.max(0, (t - 0.5) / 0.5);
      p.dz += 0.20 * wind - 0.34 * send;
      p.dy -= 0.14 * wind - 0.10 * send;
      p.pitch += 0.45 * wind - 0.85 * send;
    }

    // ---- 开火后坐（视觉）----
    const k = this.vmKick;
    if (k > 0) {
      p.pitch -= 0.17 * k;              // 枪口上抬
      p.dz += 0.085 * k;                // 向后顶
      p.dy += 0.014 * k;
      p.roll += (this.vmKickYaw || 0) * 0.055 * k;
      p.yaw += (this.vmKickYaw || 0) * 0.022 * k;
    }

    // ---- 安放 / 拆除 C4：整体下压（像蹲下去放包）----
    // plantingT 由 match 在安放进度里写入 0→1
    if (this.plantingT > 0) {
      const t = Math.min(1, this.plantingT);
      const s = Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9));
      p.dy -= 0.30 * s;
      p.dz += 0.09 * s;
      p.pitch += 0.55 * s;
      p.roll += 0.16 * s;
    }

    // ---- 匕首挥击：蓄力 → 斜劈 ----
    if (this.meleeSwing > 0 && this.meleeSwingTotal > 0) {
      const t = 1 - this.meleeSwing / this.meleeSwingTotal;   // 0 → 1
      const wind = Math.min(1, t / 0.26);                     // 抬刀蓄力
      const slash = M.clamp((t - 0.26) / 0.32, 0, 1);
      const ease = slash * slash * (3 - 2 * slash);           // smoothstep
      p.dx += 0.20 * wind - 0.50 * ease;
      p.dy += 0.12 * wind - 0.20 * ease;
      p.dz -= 0.10 * ease;
      p.roll += 0.60 * wind - 1.45 * ease;
      p.yaw += 0.40 * wind - 0.95 * ease;
      p.pitch += -0.30 * wind + 0.70 * ease;
    }
    // ---- 跳跃：手臂/枪随身体腾空而下沉（不跟随会显得「手臂留在原地」）----
    if (!this.onGround) {
      const v = M.clamp(this.vel[1] / PHYS.jumpVel, -1.5, 1.5);
      p.dy -= 0.04 + 0.03 * Math.max(0, v);
    }
    return p;
  };

  /**
   * 第一人称武器模型
   * @param view 视角状态 {bob, sway, recoil, ...}
   */
  Entity.prototype.drawViewModel = function (R, view) {
    const w = this.weapon();
    if (!w) return;
    const shape = WEAPON_SHAPE[w.shape] || WEAPON_SHAPE.rifle;
    const m = M.mat4();
    const bobX = Math.sin(this.bob * 2) * 0.012 * this.bobAmount;
    const bobY = Math.abs(Math.cos(this.bob * 2)) * 0.010 * this.bobAmount;
    const kick = view.recoilKick || 0;

    // 基础位姿（相机空间：x右 y上 -z前）
    // 让枪身近端始终离相机约 0.34m，避免模型贴脸放大
    const VS = VM_SCALE;                   // 视角模型整体缩放
    const near = (w.cls === 'melee' ? 0.46 : 0.50);
    const sw = shape.w * VS, sh = shape.h * VS, sl = shape.l * VS;
    const px = 0.13 + sw * 0.5 + bobX + (view.swayX || 0);
    const py = -0.15 - sh * 0.5 + bobY + (view.swayY || 0) - kick * 0.04;
    const pz = -(near + sl * 0.5) + kick * 0.05;

    /* ---- 动画位姿：以枪身中心为枢轴，对整个模型做平移+旋转 ----
     * 场景里 20+ 个 addInstance 各自算绝对坐标；与其逐处改坐标，
     * 不如算一个 parent 矩阵统一左乘，既好维护也不会漏部件。
     */
    const pose = this._vmPose();
    const pivotPos = [px, py, pz];
    const mRot = M.mat4();
    M.mat4compose(mRot, [0, 0, 0], pose.yaw, pose.pitch, pose.roll, 1, 1, 1);
    const mToPivot = M.mat4();
    M.mat4compose(mToPivot, [-pivotPos[0], -pivotPos[1], -pivotPos[2]], 0, 0, 0, 1, 1, 1);
    const mBack = M.mat4();
    M.mat4compose(mBack, [pivotPos[0] + pose.dx, pivotPos[1] + pose.dy, pivotPos[2] + pose.dz], 0, 0, 0, 1, 1, 1);
    const mRT = M.mat4();
    M.mat4mul(mRT, mRot, mToPivot);          // 绕枢轴旋转
    const parent = M.mat4();
    M.mat4mul(parent, mBack, mRT);           // 平移回原位（含动画偏移）
    const tmpM = M.mat4();
    const put = (mm, layer, tint) => {
      M.mat4mul(tmpM, parent, mm);
      // ⚠️ 这里必须直接调 R.addInstance：批量替换 R.addInstance→put 时
      //    把这一行也换掉了，会导致 put 自己递归调用自己（栈溢出）。
      R.addInstance(tmpM, layer, tint, { view: true });
    };

    if (w.cls === 'melee') {
      // ---- 战术匕首：手柄 + 护手 + 长而薄的刀身 + 刀尖（经典斜举姿势）----
      const ky = 0.46, kp = 0.67, kr = 0.28;            // 刀身指向：左上前方
      const cp = Math.cos(kp);
      const fx = -Math.sin(ky) * cp, fy = Math.sin(kp), fz = -Math.cos(ky) * cp;
      const hx = px + 0.08, hy = py - 0.10, hz = pz + 0.02;
      const at = (d) => [hx + fx * d, hy + fy * d, hz + fz * d];
      // 手柄（深色聚合物）
      M.mat4compose(m, [hx, hy, hz], ky, kp, kr, 0.026, 0.030, 0.105);
      put(m, 'gun_polymer', [0.22, 0.22, 0.25, 1], { view: true });
      // 护手
      M.mat4compose(m, at(0.056), ky, kp, kr, 0.046, 0.013, 0.016);
      put(m, 'gun_metal', [0.55, 0.57, 0.60, 1], { view: true });
      // 刀身（两段略有重叠，避免断裂感）
      M.mat4compose(m, at(0.150), ky, kp, kr, 0.008, 0.030, 0.170);
      put(m, 'steel', [1.25, 1.25, 1.3, 1], { view: true });
      M.mat4compose(m, at(0.258), ky, kp, kr, 0.006, 0.021, 0.120);
      put(m, 'steel', [1.3, 1.3, 1.35, 1], { view: true });
      // 刀尖
      M.mat4compose(m, at(0.320), ky, kp, kr, 0.005, 0.012, 0.055);
      put(m, 'steel', [1.35, 1.35, 1.4, 1], { view: true });
      return;
    }

    if (w.cls === 'grenade') {
      // 手雷：自带球体模型，不画枪身
      // 投掷动画越过出手点（约 45%）后手里就没有雷了；保持隐藏直到下次投掷/换枪。
      // ⚠️ 早期只在 55%~100% 动画段隐藏，动画一结束（throwAnim 归 0）雷又画回来，
      //    看起来就是「丢出去了手里还留着一颗」。
      if (this.throwAnim > 0 && this.throwAnimTotal > 0 &&
          1 - this.throwAnim / this.throwAnimTotal > 0.45) this._nadeOut = true;
      if (this._nadeOut) return;
      M.mat4compose(m, [px + 0.02, py - 0.02, pz], 0.4, 0.3, 0, 0.085, 0.115, 0.085);
      put(m, 'gun_polymer', [0.5, 0.6, 0.45, 1], { view: true });
      M.mat4compose(m, [px + 0.02, py + 0.045, pz], 0.4, 0.3, 0, 0.03, 0.03, 0.03);
      put(m, 'gun_metal', [0.7, 0.7, 0.72, 1], { view: true });
      return;
    }

    if (w.cls === 'bomb') {
      // ---- C4：军绿方盒 + 绿色电路板 + 闪烁红色指示灯 + 红/蓝引线 ----
      // 尺寸控制在"手心能托住"的量级，别贴脸糊掉半个屏幕
      const blink = (Math.floor(Date.now() / 420) % 2) === 0 ? 1 : 0.2;
      const bx = px - 0.005, by = py + 0.035, bz = pz + 0.03;
      const bYaw = 0.34, bPitch = -0.16;
      // 包体（橄榄绿）
      M.mat4compose(m, [bx, by, bz], bYaw, bPitch, 0.05, 0.135, 0.072, 0.108);
      put(m, 'gun_polymer', [1.30, 1.16, 0.52, 1], { view: true });
      // 顶面电路板（深绿）
      M.mat4compose(m, [bx, by + 0.040, bz], bYaw, bPitch, 0.05, 0.096, 0.012, 0.065);
      put(m, 'gun_metal', [0.10, 0.42, 0.22, 1], { view: true });
      // 指示灯（红 / 暗交替）
      M.mat4compose(m, [bx - 0.032, by + 0.048, bz + 0.008], bYaw, bPitch, 0, 0.020, 0.009, 0.020);
      put(m, 'gun_metal', [1, 0.10 + blink * 0.15, 0.08, 1], { view: true });
      // 引线（红 / 蓝两根，从顶部往前垂）
      M.mat4compose(m, [bx + 0.030, by + 0.032, bz - 0.061], 0.45, 0.50, 0, 0.005, 0.005, 0.083);
      put(m, 'gun_polymer', [0.85, 0.14, 0.10, 1], { view: true });
      M.mat4compose(m, [bx + 0.043, by + 0.030, bz - 0.056], 0.18, 0.50, 0, 0.005, 0.005, 0.076);
      put(m, 'gun_polymer', [0.15, 0.38, 0.85, 1], { view: true });
      return;
    }

    // ---- 枪械通用主体（近战/手雷/C4 已单独返回）----
    // 积木表由 gunBlocks 统一生成：第一人称 / Bot 手持 / 地上掉落 三处同源。
    // 以前这里是 110 行手写坐标，第三人称和掉落物各有一份简化版，
    // 于是同一把枪在三个地方长得不一样、尺寸也对不上。
    let magDrop = 0;
    if (this.reloading > 0 && this.reloadTotal > 0) {
      const rt = 1 - this.reloading / this.reloadTotal;
      magDrop = Math.sin(Math.PI * Math.min(1, rt * 1.12)) * 0.242;
    }
    const baseLocal = M.mat4();
    M.mat4compose(baseLocal, pivotPos, 0.05, -0.02, 0, 1, 1, 1);
    const baseFp = M.mat4();
    M.mat4mul(baseFp, parent, baseLocal);
    emitBlocks(gunBlocks(w, w.mods || {}, { magDrop: magDrop }), baseFp, VM_SCALE,
      (mm, layer, tint) => R.addInstance(mm, layer, tint, { view: true }));

    // 枪口位置（视图空间，已套用动画位姿）——供枪口火焰对齐
    M.mat4transformPoint(this.vmMuzzle, baseFp,
      [0, 0.019 * VM_SCALE, -(shape.l * 0.5 + (w.cls === 'pistol' ? 0.194 : 0.161)) * VM_SCALE]);
  };

  Entity.prototype.grenadeCount = function () {
    return (this.grenades.he || 0) + (this.grenades.smoke || 0) + (this.grenades.flash || 0);
  };

  Entity.prototype.grenadeSlot = function () {
    if ((this.grenades.he || 0) > 0) return 4;
    if ((this.grenades.smoke || 0) > 0) return 5;
    if ((this.grenades.flash || 0) > 0) return 6;
    return 0;
  };

  // 枪械积木对外暴露：main.js 画地上掉落的枪时要用同一套
  Entity.gunBlocks = gunBlocks;
  Entity.emitGunBlocks = emitBlocks;

  global.Entity = Entity;
})(window);
