/* ============================================================
   hud.js — 平视显示层（血量/弹药/计分/雷达/击杀信息/命中标记）
   全局命名空间: HUD
   ============================================================ */
(function (global) {
  'use strict';

  const H = {
    el: {},
    map: null,
    hitTimer: 0,
    bannerTimer: 0,
    dmgMarks: [],
    lastHp: 100,
    killCardTimer: 0,

    init() {
      const ids = ['hp-val', 'ap-val', 'money-val', 'equip-val', 'ammo-clip', 'ammo-reserve',
        'weapon-name', 'round-timer', 'score-t', 'score-ct', 'alive-t', 'alive-ct',
        'killfeed', 'banner', 'radar', 'fps-meter', 'grenade-row', 'hitmarker',
        'freeze-hint', 'damage-indicators', 'hud', 'killcam-overlay', 'crosshair',
        'respawn-hint', 'respawn-sec'];
      for (const id of ids) this.el[id] = document.getElementById(id);
      this.ctx = this.el.radar.getContext('2d');
      this.dpr = Math.min(global.devicePixelRatio || 1, 2);
      this.el.radar.width = 240 * this.dpr;
      this.el.radar.height = 240 * this.dpr;
      this.el.radar.style.width = '240px';
      this.el.radar.style.height = '240px';
      this.ctx.scale(this.dpr, this.dpr);
      this.range = 26;   // 雷达显示半径（米）
    },

    show() { this.el.hud.classList.remove('hidden'); },
    hide() { this.el.hud.classList.add('hidden'); },

    setMap(map) { this.map = map; },

    /* ---------------- 主更新 ---------------- */
    update(dt, match, local, fps) {
      if (!match) return;
      this.updateStats(match, local);
      this.updateTimer(match);
      this.updateKillFeed(match);
      this.updateRadar(match, local);
      this.updateBanner(dt);
      this.updateHitmarker(dt);
      this.updateDamage(dt, local);
      this.updateRespawn(match, local);
      // 击杀信息卡自动隐藏
      if (this.killCardTimer > 0) {
        this.killCardTimer -= dt;
        if (this.killCardTimer <= 0) this.hideKillCard();
      }
      if (this.el.fps) this.el.fps.textContent = (fps | 0) + ' FPS';
    },

    /** 团队竞技：阵亡后显示复活倒计时 */
    updateRespawn(match, local) {
      const el = this.el['respawn-hint'];
      if (!el) return;
      const show = match.mode === 'tdm' && !!local && !local.alive;
      el.classList.toggle('hidden', !show);
      if (show && this.el['respawn-sec']) {
        const left = Math.max(0, Math.ceil(match.respawnDelay - local.deadTime));
        this.el['respawn-sec'].textContent = left;
      }
    },

    /**
     * 击杀信息卡（CF 风格）：显示击杀者的数据与枪械剪影
     */
    showKillCard(killer, match) {
      const el = this.el['killcam-overlay'];
      if (!el || !killer) return;
      const w = killer.weapon ? killer.weapon() : null;
      const svg = (w && global.MODS) ? MODS.gunSVG(w.shape, w.mods || {}, { simple: true, w: 300 }) : '';
      const kills = killer.kills || 0;
      const deaths = killer.deaths || 0;
      const kd = deaths > 0 ? (kills / deaths).toFixed(2) : kills.toFixed(2);
      const name = String(killer.name || '未知').replace(/[<>&"]/g, '');
      const wname = w ? String(w.name) : '徒手';
      const mods = [];
      if (w && w.mods) {
        for (const s of (global.MODS ? MODS.SLOTS : [])) {
          const pid = w.mods[s.id];
          if (pid) {
            const part = MODS.getPart(s.id, pid);
            if (part) mods.push(part.name);
          }
        }
      }
      el.innerHTML =
        '<div class="kc-card">' +
        '<div class="kc-head">你被 <b>' + name + '</b> 击杀</div>' +
        '<div class="kc-body">' +
        '<div class="kc-sil">' + svg + '</div>' +
        '<div class="kc-info">' +
        '<div class="kc-wname">' + wname + '</div>' +
        (mods.length ? '<div class="kc-mods">' + mods.join(' · ') + '</div>' : '<div class="kc-mods none">原厂配置</div>') +
        '<ul class="kc-stats">' +
        '<li><span>击杀</span><b>' + kills + '</b></li>' +
        '<li><span>死亡</span><b>' + deaths + '</b></li>' +
        '<li><span>K/D</span><b>' + kd + '</b></li>' +
        '<li><span>伤害</span><b>' + Math.round(killer.score || 0) + '</b></li>' +
        '</ul></div></div>' +
        '<div class="kc-foot">' + (match && match.mode === 'tdm' ? (match.respawnDelay || 5) + ' 秒后在出生点复活' : '观战中') + '</div>' +
        '</div>';
      el.classList.remove('hidden');
      this.killCardTimer = match && match.mode === 'tdm' ? (match.respawnDelay || 5) + 0.6 : 4.5;
    },

    hideKillCard() {
      const el = this.el['killcam-overlay'];
      if (el) el.classList.add('hidden');
      this.killCardTimer = 0;
    },

    updateStats(match, local) {
      const e = local;
      if (!e) return;
      const hp = Math.max(0, Math.round(e.health));
      if (this.el['hp-val']) {
        this.el['hp-val'].textContent = hp;
        this.el['hp-val'].parentElement.classList.toggle('low', hp <= 25);
      }
      if (this.el['ap-val']) this.el['ap-val'].textContent = Math.round(e.armor);
      if (this.el['money-val']) this.el['money-val'].textContent = e.money;
      if (this.el['helm-ico']) this.el['helm-ico'].style.visibility = e.helmet ? 'visible' : 'hidden';

      // 装备栏
      const eq = [];
      if (e.hasBomb) eq.push('C4');
      if (e.hasDefuse) eq.push('拆弹器');
      if (e.grenades.he) eq.push('HE×' + e.grenades.he);
      if (e.grenades.smoke) eq.push('烟×' + e.grenades.smoke);
      if (e.grenades.flash) eq.push('闪×' + e.grenades.flash);
      if (this.el['equip-val']) this.el['equip-val'].textContent = eq.join(' · ');

      // 武器与弹药
      const w = e.weapon();
      const st = e.weaponState();
      if (this.el['weapon-name']) this.el['weapon-name'].textContent = w ? (e.reloading > 0 ? '换弹中…' : w.name) : '-';
      if (this.el['ammo-clip']) this.el['ammo-clip'].textContent = st ? st.ammo : 0;
      if (this.el['ammo-reserve']) this.el['ammo-reserve'].textContent = st ? st.reserve : 0;
      if (this.el.ammo) this.el.ammo.classList.toggle('low', st && st.ammo <= Math.max(1, (w ? w.mag : 1) * 0.25));

      // 投掷物
      if (this.el['grenade-row']) {
        const parts = [];
        if (e.grenades.he) parts.push('<span class="gnd">HE ' + e.grenades.he + '</span>');
        if (e.grenades.smoke) parts.push('<span class="gnd">烟 ' + e.grenades.smoke + '</span>');
        if (e.grenades.flash) parts.push('<span class="gnd">闪 ' + e.grenades.flash + '</span>');
        this.el['grenade-row'].innerHTML = parts.join('');
      }

      // 准星大小
      const cs = this.el.crosshair;
      if (cs) {
        const size = (H.crossSize || 4);
        const gap = 5 + size;
        const t = cs.querySelector('.ch-line.t'), b = cs.querySelector('.ch-line.b');
        const l = cs.querySelector('.ch-line.l'), r = cs.querySelector('.ch-line.r');
        if (t) { t.style.top = (-gap - 7) + 'px'; }
        if (b) { b.style.top = gap + 'px'; }
        if (l) { l.style.left = (-gap - 7) + 'px'; }
        if (r) { r.style.left = gap + 'px'; }
      }
    },

    updateTimer(match) {
      let t = '';
      let warn = false;
      if (match.mode === 'tdm') {
        // 团队竞技：显示目标击杀数与本方进度
        const mine = (match.local ? match.local.team : 'T');
        const cur = match.score[mine] || 0;
        t = '目标 ' + match.killTarget + ' 杀';
        warn = cur >= match.killTarget - 5;
      } else if (match.phase === 'freeze') t = '购买 ' + Math.ceil(match.phaseTimer);
      else if (match.phase === 'live') {
        if (match.bomb.planted) {
          t = Math.max(0, match.bomb.timer).toFixed(1);
          warn = true;
        } else {
          const s = Math.max(0, Math.ceil(match.phaseTimer));
          t = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
          warn = s <= 15;
        }
      } else if (match.phase === 'end') t = '下一回合';
      else if (match.phase === 'over') t = '结束';
      else t = '热身';
      if (this.el['round-timer']) {
        this.el['round-timer'].textContent = t;
        this.el['round-timer'].classList.toggle('warn', warn);
      }
      if (this.el['score-t']) this.el['score-t'].textContent = match.score.T;
      if (this.el['score-ct']) this.el['score-ct'].textContent = match.score.CT;
      const aliveT = match.teams.T.filter(e => e.alive).length;
      const aliveCT = match.teams.CT.filter(e => e.alive).length;
      if (this.el['alive-t']) this.el['alive-t'].textContent = aliveT;
      if (this.el['alive-ct']) this.el['alive-ct'].textContent = aliveCT;
      if (this.el['freeze-hint']) {
        const buyOpen = global.BUYMENU && BUYMENU.open;
        this.el['freeze-hint'].classList.toggle('hidden', match.phase !== 'freeze' || buyOpen);
      }
    },

    updateKillFeed(match) {
      const el = this.el.killfeed;
      if (!el) return;
      const sig = match.killFeed.map(k => k.killer + '>' + k.victim + k.age.toFixed(1)).join('|');
      if (sig === this._kfSig) return;
      this._kfSig = sig;
      el.innerHTML = match.killFeed.map(k => {
        const kt = k.killerTeam === 'CT' ? 'ct' : 't';
        const vt = k.victimTeam === 'CT' ? 'ct' : 't';
        return '<div class="kf"><span class="' + kt + '">' + (k.killer || '世界') + '</span>' +
          '<span class="w">' + (k.headshot ? '<span class="hs">✖</span> ' : '') + k.weapon + '</span>' +
          '<span class="' + vt + '">' + k.victim + '</span></div>';
      }).join('');
    },

    /* ---------------- 雷达 ---------------- */
    updateRadar(match, local) {
      const ctx = this.ctx;
      if (!ctx || !this.map) return;
      const S = 240, R = 120, cx = R, cy = R;
      const scale = R / this.range;
      ctx.clearRect(0, 0, S, S);

      // 圆形裁剪
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = 'rgba(10,14,20,0.82)';
      ctx.fillRect(0, 0, S, S);

      const p = local ? local.pos : [0, 0, 0];
      const yaw = local ? local.yaw : 0;
      ctx.translate(cx, cy);
      ctx.rotate(yaw);          // 玩家朝向朝上
      ctx.scale(scale, scale);
      ctx.translate(-p[0], -p[2]);

      // 墙体
      ctx.fillStyle = 'rgba(140,160,185,0.40)';
      for (const b of this.map.boxes) {
        if (b.solid === false) continue;
        if (b.s[1] < 1.2) continue;      // 只画较高的障碍
        const w = b.s[0], d = b.s[2];
        ctx.fillRect(b.p[0] - w / 2, b.p[2] - d / 2, w, d);
      }
      // 炸弹点
      ctx.font = 'bold 4px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const s of this.map.sites) {
        ctx.fillStyle = 'rgba(240,160,74,0.22)';
        ctx.beginPath();
        ctx.arc(s.pos[0], s.pos[2], s.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(240,190,120,0.85)';
        ctx.fillText(s.id, s.pos[0], s.pos[2]);
      }
      ctx.restore();

      // 玩家朝向三角
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = '#4cff9a';
      ctx.beginPath();
      ctx.moveTo(0, -7); ctx.lineTo(5, 6); ctx.lineTo(-5, 6); ctx.closePath();
      ctx.fill();
      ctx.restore();

      // 队友 / 敌人 / 炸弹
      const seen = new Set();
      for (const e of match.entities) {
        if (!e.alive) continue;
        const dx = e.pos[0] - p[0], dz = e.pos[2] - p[2];
        const dist = Math.hypot(dx, dz);
        if (dist > this.range) continue;
        // 队友始终显示；敌人需在视野内或队友可见
        let visible = e.team === (local ? local.team : 'T');
        if (!visible && local) {
          const los = COL.visible(local.eyePos(), e.eyePos());
          if (los) visible = true;
        }
        if (!visible) continue;
        const ang = Math.atan2(dx, -dz) - yaw;
        const sx = cx + Math.sin(ang) * dist * scale;
        const sy = cy - Math.cos(ang) * dist * scale;
        ctx.fillStyle = e.team === 'CT' ? '#6cb6f0' : '#ff6b6b';
        ctx.beginPath();
        ctx.arc(sx, sy, e === local ? 4 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        if (e === local) { seen.add(e.id); }
      }
      // 炸弹
      if (match.bomb.planted && match.bomb.pos) {
        const dx = match.bomb.pos[0] - p[0], dz = match.bomb.pos[2] - p[2];
        const dist = Math.hypot(dx, dz);
        if (dist < this.range) {
          const ang = Math.atan2(dx, -dz) - yaw;
          const sx = cx + Math.sin(ang) * dist * scale;
          const sy = cy - Math.cos(ang) * dist * scale;
          ctx.save();
          ctx.translate(sx, sy); ctx.rotate(Math.PI / 4);
          ctx.fillStyle = match.bomb.timer < 10 ? '#ff4d4d' : '#ffd166';
          ctx.fillRect(-3, -3, 6, 6);
          ctx.restore();
        }
      }
    },

    /* ---------------- 提示与标记 ---------------- */
    banner(title, sub, color, dur) {
      const el = this.el.banner;
      if (!el) return;
      el.innerHTML = title + (sub ? '<span class="sub">' + sub + '</span>' : '');
      el.style.color = color || '#f0a04a';
      el.classList.add('show');
      this.bannerTimer = dur || 3;
    },

    updateBanner(dt) {
      if (this.bannerTimer > 0) {
        this.bannerTimer -= dt;
        if (this.bannerTimer <= 0) this.el.banner.classList.remove('show');
      }
    },

    hit(head) {
      const el = this.el.hitmarker;
      if (!el) return;
      el.classList.toggle('head', !!head);
      el.style.opacity = '1';
      this.hitTimer = 0.22;
    },
    updateHitmarker(dt) {
      if (this.hitTimer > 0) {
        this.hitTimer -= dt;
        if (this.hitTimer <= 0) this.el.hitmarker.style.opacity = '0';
      }
    },

    damageFrom(worldPos, localPos) {
      const dx = worldPos[0] - localPos[0], dz = worldPos[2] - localPos[2];
      const ang = Math.atan2(dx, -dz) - (localPos.yaw || 0);
      this.dmgMarks.push({ ang, t: 1.2 });
      const box = this.el['damage-indicators'];
      if (!box) return;
      const div = document.createElement('div');
      div.className = 'dmg';
      div.style.transform = 'rotate(' + (-ang * 180 / Math.PI) + 'deg)';
      div.style.borderTopColor = 'rgba(255,60,60,0.85)';
      div.style.opacity = '0.9';
      box.appendChild(div);
      setTimeout(() => div.remove(), 1200);
    },

    updateDamage(dt, local) {
      for (let i = this.dmgMarks.length - 1; i >= 0; i--) {
        this.dmgMarks[i].t -= dt;
        if (this.dmgMarks[i].t <= 0) this.dmgMarks.splice(i, 1);
      }
    },

    setCrosshairSize(n) { this.crossSize = n; },

    flashScreen(amount) {
      const el = document.body;
      if (!el) return;
      el.style.background = 'rgba(255,255,255,' + Math.min(0.92, amount) + ')';
      setTimeout(() => { el.style.background = ''; }, 60);
    }
  };

  global.HUD = H;
})(window);
