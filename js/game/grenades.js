/* ============================================================
   grenades.js — 投掷物（高爆 / 烟雾 / 闪光）+ 烟雾视线遮挡
   全局命名空间: GRENADES
   ============================================================ */
(function (global) {
  'use strict';

  const G = {
    list: [],
    smokes: [],
    reset() { this.list.length = 0; this.smokes.length = 0; },
  };

  const GRAV = 15.0;

  /**
   * 投掷
   * @param owner  投掷者实体
   * @param type   'he' | 'smoke' | 'flash'
   */
  G.throw = function (owner, type, origin, dir, power) {
    const w = WEAPONS.get(type);
    if (!w) return null;
    const speed = power === undefined ? 17 : power;
    const g = {
      type, owner,
      pos: [origin[0] + dir[0] * 0.5, origin[1] + dir[1] * 0.5, origin[2] + dir[2] * 0.5],
      vel: [dir[0] * speed, dir[1] * speed + 2.2, dir[2] * speed],
      fuse: w.fuse,
      spin: Math.random() * 6,
      rest: false,
      dead: false
    };
    G.list.push(g);
    return g;
  };

  G.update = function (dt, ctx) {
    for (let i = G.list.length - 1; i >= 0; i--) {
      const g = G.list[i];
      if (g.dead) { G.list.splice(i, 1); continue; }
      g.fuse -= dt;
      if (!g.rest) {
        g.vel[1] -= GRAV * dt;
        const next = [g.pos[0] + g.vel[0] * dt, g.pos[1] + g.vel[1] * dt, g.pos[2] + g.vel[2] * dt];
        // 简易碰撞：逐轴
        const r = 0.12;
        const hit = COL.raycast(g.pos, [g.vel[0] * dt, g.vel[1] * dt, g.vel[2] * dt],
          Math.hypot(g.vel[0] * dt, g.vel[1] * dt, g.vel[2] * dt) + 0.01);
        if (hit.hit) {
          const n = hit.normal;
          // 反弹
          const dot = g.vel[0] * n[0] + g.vel[1] * n[1] + g.vel[2] * n[2];
          g.vel[0] -= 1.45 * dot * n[0];
          g.vel[1] -= 1.45 * dot * n[1];
          g.vel[2] -= 1.45 * dot * n[2];
          g.vel[0] *= 0.55; g.vel[1] *= 0.55; g.vel[2] *= 0.55;
          g.pos[0] += n[0] * 0.06; g.pos[1] += n[1] * 0.06; g.pos[2] += n[2] * 0.06;
          g.spin += 4 * dt;
        } else {
          g.pos[0] = next[0]; g.pos[1] = next[1]; g.pos[2] = next[2];
        }
        if (g.pos[1] <= 0.12) {
          g.pos[1] = 0.12;
          g.vel[1] = 0;
          g.vel[0] *= 0.72; g.vel[2] *= 0.72;
          if (Math.hypot(g.vel[0], g.vel[2]) < 0.35) { g.rest = true; g.vel[0] = 0; g.vel[2] = 0; }
        }
      }
      if (g.fuse <= 0) {
        G.explode(g, ctx);
        // ⚠️ 爆炸当帧就把建模从列表里摘掉，不要留到下一帧：
        //    G.draw() 会遍历 G.list，多留一帧玩家就会看到"炸完了雷还躺在地上"。
        g.dead = true;
        G.list.splice(i, 1);
      }
    }

    // 烟雾衰减
    for (let i = G.smokes.length - 1; i >= 0; i--) {
      const s = G.smokes[i];
      s.ttl -= dt;
      if (s.ttl <= 0) G.smokes.splice(i, 1);
    }
  };

  G.explode = function (g, ctx) {
    const w = WEAPONS.get(g.type);
    if (!w) return;
    if (g.type === 'he') {
      if (ctx && ctx.audio) ctx.audio.explosion(g.pos);
      // ---- 球形伤害范围：以爆心为球心，半径 w.radius，越靠近圆心伤害越高 ----
      // ⚠️ 旧版用「脚底到爆心」的 3D 距离 + (1-d/R)² 衰减：
      //    ① 爆心在空中时脚底距离被高估；② 平方衰减太陡，5m 外只剩几点伤害，
      //    玩家体感就是「高爆手雷没有伤害」；③ 走 applyDamage 被 friendlyFire
      //    开关挡掉，队友和自己完全不掉血。
      // 现在：躯干中心算 3D 距离、1-(d/R)² 平滑衰减、范围内至少 1 点伤害，
      // 且无视敌我（爆炸不看阵营，也不看 friendlyFire 设置）。
      const R = w.radius || 7.5;
      for (const e of ctx.entities) {
        if (!e.alive) continue;
        const center = [e.pos[0], e.pos[1] + 0.9, e.pos[2]];   // 躯干中心
        const d = M.v3dist(center, g.pos);
        if (d > R) continue;
        const t = d / R;
        let dmg = (w.damage || 98) * (1 - t * t);
        if (e.armor > 0) dmg *= 0.55;
        dmg = Math.max(1, Math.round(dmg));
        // blast 标记：跳过 applyDamage 里的友军伤害开关，对范围内所有人一视同仁
        if (ctx.match) ctx.match.applyDamage(e, dmg, 'chest', g.owner, w, { blast: true });
      }
      if (ctx.effects) ctx.effects.push({
        type: 'explosion', pos: g.pos.slice(), t: 0,
        life: 0.85, radius: R, big: false, seed: Math.random() * 6.283
      });
    } else if (g.type === 'smoke') {
      G.smokes.push({ pos: [g.pos[0], Math.max(g.pos[1], 0.9), g.pos[2]], radius: w.radius, ttl: w.duration, max: w.duration, seed: Math.random() * 10 });
      if (ctx.audio) ctx.audio.smoke(g.pos);
    } else if (g.type === 'flash') {
      if (ctx.audio) ctx.audio.flashbang();
      for (const e of ctx.entities) {
        if (!e.alive) continue;
        const eye = e.eyePos();
        const dir = [g.pos[0] - eye[0], g.pos[1] - eye[1], g.pos[2] - eye[2]];
        const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
        const toG = [dir[0] / len, dir[1] / len, dir[2] / len];
        const fwd = e.forward();
        const dot = toG[0] * fwd[0] + toG[1] * fwd[1] + toG[2] * fwd[2];
        if (dot < 0.1) continue;
        if (!COL.visible(eye, g.pos)) continue;
        const strength = Math.max(0, 1 - len / w.radius) * dot;
        const dur = w.duration * strength * strength;
        if (dur > 0.05) {
          e.flash = Math.max(e.flash, dur);
          if (e === ctx.local) { if (ctx.audio) ctx.audio.earring(); }
        }
      }
      if (ctx.effects) ctx.effects.push({ type: 'flash', pos: g.pos.slice(), t: 0 });
    }
  };

  /** 烟雾是否遮挡 a→b 的视线 */
  G.blocksLine = function (a, b) {
    if (!G.smokes.length) return false;
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return false;
    const ux = dx / len, uy = dy / len, uz = dz / len;
    for (const s of G.smokes) {
      // 射线到球心的最短距离
      const wx = s.pos[0] - a[0], wy = s.pos[1] - a[1], wz = s.pos[2] - a[2];
      let t = wx * ux + wy * uy + wz * uz;
      t = M.clamp(t, 0, len);
      const px = a[0] + ux * t - s.pos[0];
      const py = a[1] + uy * t - s.pos[1];
      const pz = a[2] + uz * t - s.pos[2];
      const d = Math.hypot(px, py, pz);
      if (d < s.radius * 0.92) return true;
    }
    return false;
  };

  /** 绘制手雷与烟雾 */
  G.draw = function (R) {
    const m = M.mat4();
    for (const g of G.list) {
      if (g.dead) continue;              // 已爆炸的雷不再有建模
      M.mat4compose(m, g.pos, g.spin, g.spin * 0.6, 0, 0.13, 0.16, 0.13);
      R.addInstance(m, 'gun_polymer', [0.45, 0.55, 0.42, 1]);
    }
    for (const s of G.smokes) {
      const fade = Math.min(1, s.ttl / 2.5) * Math.min(1, (s.max - s.ttl) / 1.2);
      const alpha = 0.72 * fade;
      for (let i = 0; i < 9; i++) {
        const a = s.seed + i * 0.7;
        const rr = s.radius * (0.42 + 0.34 * ((i * 37) % 10) / 10);
        const ox = Math.cos(a) * s.radius * 0.42;
        const oz = Math.sin(a * 1.3) * s.radius * 0.42;
        const oy = 0.4 + (i % 3) * 0.75;
        M.mat4compose(m, [s.pos[0] + ox, s.pos[1] + oy - 0.6, s.pos[2] + oz], a, 0, 0, rr, rr, rr);
        R.addInstance(m, 'smoke', [0.95, 0.96, 0.98, alpha], { transparent: true });
      }
    }
  };

  global.GRENADES = G;
})(window);
