/* ============================================================
   hud.js — 平视显示层（血量/弹药/计分/雷达/击杀信息/命中标记）
   全局命名空间: HUD
   ============================================================ */
(function (global) {
  'use strict';

  /** 提示文案：触屏玩家没有 E / 数字键，换成按钮名（运行时判断，切模式能立刻生效） */
  function keyHint(desktop, touch) {
    try {
      if (global.App && global.App.mobile) return touch;
    } catch (err) { /* 无头测试环境没有 App */ }
    return desktop;
  }

  /** 左下角装备栏的小图标：C4 炸药包 / 拆弹钳（纯内联 SVG，零资源、跟随阵营配色） */
  const EQ_ICON = {
    bomb: '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="2" y="5" width="12" height="9" rx="1.5" fill="#242c38" stroke="#ffb066" stroke-width="1"/>' +
      '<rect x="3.7" y="7" width="5" height="3.2" rx=".5" fill="#ffb066"/>' +
      '<path d="M10 7.3h2.6M10 8.7h2.6M10 10.1h2.6" stroke="#8fa1b5" stroke-width=".7"/>' +
      '<path d="M5 5V3.1M8 5V2.5M11 5V3.1" stroke="#ff7a45" stroke-width="1" stroke-linecap="round"/>' +
      '<circle cx="8" cy="2.3" r="1" fill="#ffd166"/></svg>',
    defuse: '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M3 13.2 7 6.6M13 13.2 9 6.6" stroke="#8fc7f5" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M7 6.6 4.7 2.6M9 6.6 11.3 2.6" stroke="#8fc7f5" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M4.7 2.6 6.4 4.3M11.3 2.6 9.6 4.3" stroke="#dceaf8" stroke-width="1.1" stroke-linecap="round"/>' +
      '<circle cx="8" cy="6.8" r="1.2" fill="#242c38" stroke="#dceaf8" stroke-width=".8"/>' +
      '<path d="M2 13.2h2.6M11.4 13.2H14" stroke="#8fc7f5" stroke-width="1.7" stroke-linecap="round"/></svg>'
  };
  /** 装备 chip：图标在上、字样在下；无图标的投掷物用空 i 占位保持对齐 */
  function eqChip(cls, icon, text) {
    return '<span class="eq-item ' + cls + '"><i class="eq-ico">' + (icon || '') +
      '</i><span>' + text + '</span></span>';
  }

  const H = {
    el: {},
    map: null,
    hitTimer: 0,
    bannerTimer: 0,
    dmgMarks: [],
    lastHp: 100,
    killCardTimer: 0,
    dmgNumbers: [],
    hurtFlashLevel: 0,      // 受击红屏当前强度 0~1
    hurtFlashTimer: 0,      // 受击后保持不衰减的计时
    sbVisible: false,       // Tab 计分板是否显示
    sbTick: 0,              // 计分板刷新节流

    init() {
      const ids = ['hp-val', 'ap-val', 'money-val', 'equip-val', 'ammo-clip', 'ammo-reserve',
        'weapon-name', 'round-timer', 'score-t', 'score-ct', 'alive-t', 'alive-ct',
        'killfeed', 'banner', 'radar', 'fps-meter', 'grenade-row', 'hitmarker',
        'freeze-hint', 'damage-indicators', 'hud', 'killcam-overlay', 'crosshair',
        'respawn-hint', 'respawn-sec', 'dmg-numbers', 'hurt-vignette', 'spectate-info',
        'scope-overlay', 'scoreboard', 'sb-map', 'sb-mode', 'sb-t', 'sb-ct',
        'sb-t-body', 'sb-ct-body', 'sb-t-count', 'sb-ct-count',
        'tm-t', 'tm-ct', 'myt-t', 'myt-ct',
        'bomb-progress', 'bp-label', 'bp-fill', 'bp-hint',
        'ammo', 'helm-ico', 'stat-owner', 'ammo-owner', 'bottom-left', 'bottom-right'];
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
    update(dt, match, local, fps, viewer, bombCam) {
      if (!match) return;
      // viewer 同时也是左下 / 右下两块 HUD 的数据源：阵亡观战时显示
      // 「镜头里那个人」的状态与武器弹药，而不是尸体自己的 0 HP。
      // C4 俯视时 viewer 只是「以炸弹为圆心」的伪对象，仅给雷达用，两角回落到自己。
      this.updateStats(match, local, bombCam ? local : viewer);
      this.updateTimer(match);
      this.updateKillFeed(match);
      // viewer：雷达跟随的视角拥有者（阵亡观战时是被观战的队友）
      this.updateRadar(match, local, viewer);
      this.updateBanner(dt);
      this.updateHitmarker(dt);
      this.updateHurtFlash(dt);
      this.updateDamage(dt, local);
      this.updateRespawn(match, local);
      this.updateBombUI(match, local);
      // 阵亡观战队友时，镜罩跟着被观战者的开镜状态走
      this.updateScope(bombCam ? local : (viewer || local));
      this.updateScoreSide(local);
      this.updateScoreboard(dt, match, local);
      // 爆破模式阵亡 → 第一人称观战提示（App.specIndex 决定当前队友）
      const app = global.App;
      const mates = app && app.spectateMates ? app.spectateMates(match, local) : [];
      const specName = mates.length && app.specIndex < mates.length ? mates[app.specIndex].name : null;
      const specEnemy = !!(app && app.isSpectatingEnemy && app.isSpectatingEnemy(match, local));
      this.updateSpectate(match, local, specName, specEnemy, bombCam);
      // 击杀信息卡自动隐藏
      if (this.killCardTimer > 0) {
        this.killCardTimer -= dt;
        if (this.killCardTimer <= 0) this.hideKillCard();
      }
      // ⚠️ init() 里注册的是 'fps-meter'，不是 'fps' —— 旧写法读 this.el.fps
      //    永远是 undefined，左上角帧数一直停在 "-- FPS" 从未刷新过。
      if (this.el['fps-meter']) this.el['fps-meter'].textContent = (fps | 0) + ' FPS';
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
     * C4 进度条：安放（T）/ 拆除（CT）+ 掉落提示。
     * 只显示"与自己有关"的进度 —— 敌方正在拆包不该被 HUD 泄露。
     */
    updateBombUI(match, local) {
      const box = this.el['bomb-progress'];
      const fill = this.el['bp-fill'];
      const label = this.el['bp-label'];
      const hint = this.el['bp-hint'];
      const PLANT = (global.Match && Match.PLANT_TIME) || 3.2;
      let show = false, pct = 0, text = '', extra = '';

      if (match && match.mode !== 'tdm' && local) {
        const b = match.bomb;
        // ⚠️ 先判拆弹、再判安放：同一帧里两个身份可能同时为真
        //    （比如换边后 handoff 的短暂时序），
        //    早期顺序反了会出现「CT 正在拆弹，进度条却写着安放 C4 并且满格」。
        if (b.defuser === local && local.alive && !b.defused) {
          const need = b.defuseNeed || 10;
          show = true;
          pct = Math.min(1, b.defuseProgress / need);
          text = '拆除 C4';
          extra = (local.hasDefuse ? '拆弹器加速 · ' : '无拆弹器 · ') + Math.round(need) + ' 秒';
        } else if (b.planter === local && local.alive && !b.planted) {
          show = true;
          pct = Math.min(1, b.plantProgress / PLANT);
          text = '安放 C4';
          extra = keyHint('松开左键会中断', '松开「开火」会中断');
        } else if (local.alive && local.hasBomb && match.siteAt && match.siteAt(local.pos)) {
          // 站在包点但还没进入安放状态 → 直接告诉他差哪一步
          show = true; pct = 0; text = '安放 C4';
          extra = local.slot === 7
            ? keyHint('按住左键开始安放', '按住「开火」开始安放')
            : keyHint('先按 7 把 C4 拿在手上', '先用「切枪」把 C4 切到手上');
        }
      }

      if (box) box.classList.toggle('hidden', !show);
      if (show) {
        if (fill) fill.style.width = (pct * 100).toFixed(1) + '%';
        if (label) label.textContent = text;
        if (hint) hint.textContent = extra;
      }
      // 掉在地上的 C4 不再弹文字提示框：雷达上有脉动菱形、场景里有红光，
      // 足够了 —— 中间再来一块提示只会挡准星。
    },

    /* ---------------- Tab 计分板 ---------------- */
    showScoreboard(on) {
      this.sbVisible = !!on;
      this.sbTick = 0;
      const el = this.el['scoreboard'];
      if (el) el.classList.toggle('hidden', !this.sbVisible);
    },

    updateScoreboard(dt, match, local) {
      const el = this.el['scoreboard'];
      if (!el) return;
      if (!this.sbVisible) return;
      this.sbTick -= dt;
      if (this.sbTick > 0) return;
      this.sbTick = 0.2;                       // 5Hz 刷新足够，不浪费 DOM

      const esc = (t) => String(t == null ? '' : t)
        .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      // Bot 角色小字：显示「这一局他是什么角色」
      // 动态变化（拿到 AWP / 拿到 C4）时写成「支援防御 → 狙击」，一眼看出是临时变的
      const roleTag = (e) => {
        if (!e.bot) return '';
        const R = global.BOT_ROLES || {};
        const base = R[e.bot.baseRole];
        if (!base) return '';
        let now = base;
        try { now = R[e.bot.roleNow()] || base; } catch (err) { now = base; }
        const txt = (now.id !== base.id) ? base.name + ' → ' + now.short : base.name;
        return '<span class="sb-role">' + esc(txt) + '</span>';
      };
      const row = (e) => {
        const kd = e.deaths > 0 ? e.kills / e.deaths : e.kills;
        const money = (match.moneyDisplay ? match.moneyDisplay(e) : e.money);
        return '<tr class="' + (e === local ? 'me ' : '') + (e.alive ? '' : 'dead') + '">' +
          '<td class="nm"><span class="sb-name">' + esc(e.name) + '</span>' + roleTag(e) + '</td>' +
          '<td>' + (e.kills || 0) + '</td>' +
          '<td>' + (e.deaths || 0) + '</td>' +
          '<td>' + (e.assists || 0) + '</td>' +
          '<td class="kd">' + kd.toFixed(2) + '</td>' +
          '<td>' + money + '</td></tr>';
      };
      const sortFn = (a, b) => (b.kills || 0) - (a.kills || 0) || (a.deaths || 0) - (b.deaths || 0);
      const ts = (match.teams.T || []).slice().sort(sortFn);
      const cts = (match.teams.CT || []).slice().sort(sortFn);

      if (this.el['sb-map']) this.el['sb-map'].textContent = (match.map && (match.map.name || match.map.id)) || '—';
      if (this.el['sb-mode']) this.el['sb-mode'].textContent = match.mode === 'tdm' ? '团队竞技' : '爆破模式';
      if (this.el['sb-t']) this.el['sb-t'].textContent = (match.score && match.score.T) || 0;
      if (this.el['sb-ct']) this.el['sb-ct'].textContent = (match.score && match.score.CT) || 0;
      if (this.el['sb-t-count']) this.el['sb-t-count'].textContent = ts.filter(e => e.alive).length + '/' + ts.length + ' 存活';
      if (this.el['sb-ct-count']) this.el['sb-ct-count'].textContent = cts.filter(e => e.alive).length + '/' + cts.length + ' 存活';
      if (this.el['sb-t-body']) this.el['sb-t-body'].innerHTML = ts.map(row).join('') || '<tr><td class="nm">—</td><td colspan="5"></td></tr>';
      if (this.el['sb-ct-body']) this.el['sb-ct-body'].innerHTML = cts.map(row).join('') || '<tr><td class="nm">—</td><td colspan="5"></td></tr>';
    },

    /**
     * 我方阵营指示：在自己那一侧的比分牌下方点亮白色小三角 + 「我方」。
     * 半场换边后 local.team 会变，这里每帧跟着变，玩家一眼就能看出
     * 「哪一边的分数是我在拿」。
     */
    updateScoreSide(local) {
      const team = local ? local.team : null;
      const set = (id, on) => {
        const el = this.el[id];
        if (el) el.classList.toggle('hidden', !on);
      };
      set('tm-t', team === 'T');
      set('myt-t', team === 'T');
      set('tm-ct', team === 'CT');
      set('myt-ct', team === 'CT');
    },

    /**
     * 狙击镜：开镜时显示圆形遮罩 + 十字准星，同时隐藏腰射准星。
     * 遮罩是纯 CSS（圆外 100vmax 阴影涂黑），没有额外渲染开销。
     */
    updateScope(local) {
      const ov = this.el['scope-overlay'];
      const cs = this.el.crosshair;
      const on = !!(local && local.alive && local.scoped);
      if (ov) ov.classList.toggle('hidden', !on);
      if (cs) cs.classList.toggle('scoped', on);
    },

    /** 爆破模式阵亡：显示当前观战对象与切换提示（C4 俯视时换成专属文案） */
    updateSpectate(match, local, name, isEnemy, bombCam) {
      const el = this.el['spectate-info'];
      if (!el) return;
      const show = !!local && !local.alive && match.mode !== 'tdm';
      el.classList.toggle('hidden', !show);
      if (show) {
        if (bombCam) {
          el.innerHTML = 'C4 俯视视角 · 等待引爆 / 拆除';
        } else if (name) {
          el.innerHTML = (isEnemy ? '观战 <b>' + name + '</b>（敌方）' : '观战 <b>' + name + '</b>') +
            ' · 左键 / 右键切换视角';
        } else {
          el.innerHTML = '已全部阵亡 · 等待回合结束';
        }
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
      // 竖向窄卡里改装件改成逐项小标签：用「·」连成一串会被挤成断行，读不清
      const esc = (s) => String(s).replace(/[<>&"]/g, '');
      const modsHtml = mods.length
        ? '<div class="kc-mods">' + mods.map((m) => '<span class="kc-mod">' + esc(m) + '</span>').join('') + '</div>'
        : '<div class="kc-mods none">原厂配置</div>';
      el.innerHTML =
        '<div class="kc-card">' +
        '<div class="kc-head">你被 <b>' + name + '</b> 击杀</div>' +
        '<div class="kc-body">' +
        '<div class="kc-sil">' + svg + '</div>' +
        '<div class="kc-info">' +
        '<div class="kc-wname">' + wname + '</div>' +
        modsHtml +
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

    /**
     * 左下角状态 / 右下角武器弹药。
     * viewer = 当前镜头归属者：活着时就是 local；阵亡观战时是被观战的人。
     * 观战时两角数值全部换成他的 —— 血量、护甲、头盔、金钱、装备、投掷物、
     * 武器名与弹匣 / 备弹，并打上「观战 · 名字」，避免误读成自己的状态。
     * （雷达早就是这么跟随 viewer 的，这里把剩下两块 HUD 补齐。）
     */
    updateStats(match, local, viewer) {
      const spectating = !!(viewer && viewer !== local);
      const e = spectating ? viewer : local;
      if (!e) return;
      this.statsOwner = e;               // 供自测断言「这两角现在归谁」
      const hp = Math.max(0, Math.round(e.health));
      if (this.el['hp-val']) {
        this.el['hp-val'].textContent = hp;
        this.el['hp-val'].parentElement.classList.toggle('low', hp <= 25);
      }
      if (this.el['ap-val']) this.el['ap-val'].textContent = Math.round(e.armor);
      if (this.el['money-val']) {
        // 团队竞技：无限金钱显示 ∞
        this.el['money-val'].textContent = (match && match.moneyDisplay) ? match.moneyDisplay(e) : e.money;
      }
      if (this.el['helm-ico'] && this.el['helm-ico'].style)
        this.el['helm-ico'].style.visibility = e.helmet ? 'visible' : 'hidden';

      // 装备栏：C4 与拆弹器上方各挂一个小图标，其余投掷物用空图标占位对齐
      const eq = [];
      if (e.hasBomb) eq.push(eqChip('eq-bomb', EQ_ICON.bomb, 'C4'));
      if (e.hasDefuse) eq.push(eqChip('eq-defuse', EQ_ICON.defuse, '拆弹器'));
      if (e.grenades.he) eq.push(eqChip('', '', 'HE×' + e.grenades.he));
      if (e.grenades.smoke) eq.push(eqChip('', '', '烟×' + e.grenades.smoke));
      if (e.grenades.flash) eq.push(eqChip('', '', '闪×' + e.grenades.flash));
      if (this.el['equip-val']) this.el['equip-val'].innerHTML = eq.join('');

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

      this.updateOwnerTags(spectating, e);
    },

    /** 观战时给左下 / 右下两角挂「观战 · 名字」，退出观战立刻撤掉 */
    updateOwnerTags(spectating, e) {
      const label = spectating ? '观战 · ' + (e.name || '未知') : '';
      for (const id of ['stat-owner', 'ammo-owner']) {
        const el = this.el[id];
        if (!el) continue;
        if (spectating) el.textContent = label;
        el.classList.toggle('hidden', !spectating);
      }
      for (const id of ['bottom-left', 'bottom-right']) {
        const el = this.el[id];
        if (el) el.classList.toggle('spectating', spectating);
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
      // ⚠️ 只用「条目 id 序列」做签名，不要把 age 拼进去：
      //    age 每 0.1 秒变一次 → innerHTML 每 100ms 重建 → 入场动画反复重启，
      //    右上角看起来就是一直在抽搐。
      // 另外：最多显示 5 条，最新的排在最下面（按时间顺序追加）。
      const list = match.killFeed.slice(-5);
      const sig = list.map(k => k.id).join(',');
      if (sig === this._kfSig) return;
      this._kfSig = sig;
      const prev = this._kfSeen || {};
      const seen = {};
      el.innerHTML = list.map(k => {
        seen[k.id] = true;
        const kt = k.killerTeam === 'CT' ? 'ct' : 't';
        const vt = k.victimTeam === 'CT' ? 'ct' : 't';
        const isNew = !prev[k.id];
        // 只有真正新出现的条目才放入场动画
        return '<div class="kf' + (isNew ? ' in' : '') + '">' +
          '<span class="' + kt + '">' + (k.killer || '世界') + '</span>' +
          '<span class="w">' + (k.headshot ? '<span class="hs">✖</span> ' : '') + k.weapon + '</span>' +
          '<span class="' + vt + '">' + k.victim + '</span></div>';
      }).join('');
      this._kfSeen = seen;
    },

    /* ---------------- 雷达 ---------------- */
    /**
     * 雷达。viewer = 当前视角拥有者（活着时是本地玩家，阵亡观战时是被观战的队友）。
     * ⚠️ 地图和红点必须用**同一个旋转方向**：
     *    墙体走 canvas 的 rotate(-yaw)（等价于屏幕 = R(-yaw)·世界偏移），
     *    红点用 atan2(dx,-dz)-yaw 再按 (sin,-cos) 摆——两者数学上等价。
     *    以前墙体写成 rotate(+yaw)，地图和点在屏幕上朝相反方向转，
     *    表现就是「红点跟着转，地图不转」。
     */
    updateRadar(match, local, viewer) {
      const ctx = this.ctx;
      if (!ctx || !this.map) return;
      viewer = viewer || local;
      // 供自动化测试断言：雷达当前跟的是谁（阵亡观战时必须是队友，不是尸体）
      this.lastViewer = viewer || null;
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

      const p = viewer ? viewer.pos : (local ? local.pos : [0, 0, 0]);
      const yaw = viewer ? viewer.yaw : 0;
      ctx.translate(cx, cy);
      ctx.rotate(-yaw);         // 玩家朝向朝上（与下面的红点公式同向）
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
      const myTeam = viewer ? viewer.team : (local ? local.team : 'T');
      for (const e of match.entities) {
        if (!e.alive) continue;
        const dx = e.pos[0] - p[0], dz = e.pos[2] - p[2];
        const dist = Math.hypot(dx, dz);
        if (dist > this.range) continue;
        // 队友始终显示；敌人需在**当前视角**的视野内
        // （观战时用被观战队友的眼睛判断，而不是尸体的）
        let visible = e.team === myTeam;
        if (!visible && viewer) {
          const los = COL.visible(viewer.eyePos(), e.eyePos());
          if (los) visible = true;
        }
        if (!visible) continue;
        const ang = Math.atan2(dx, -dz) - yaw;
        const sx = cx + Math.sin(ang) * dist * scale;
        const sy = cy - Math.cos(ang) * dist * scale;
        ctx.fillStyle = e.team === 'CT' ? '#6cb6f0' : '#ff6b6b';
        ctx.beginPath();
        ctx.arc(sx, sy, e === viewer ? 4 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        if (e === viewer) { seen.add(e.id); }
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
      // 掉在地上的 C4：雷达上给个脉动菱形，T 方需要知道包落在哪
      if (!match.bomb.planted && match.bomb.dropped && match.bomb.pos) {
        const bp = match.bomb.pos;
        const dx = bp[0] - p[0], dz = bp[2] - p[2];
        const dist = Math.hypot(dx, dz);
        const ang = Math.atan2(dx, -dz) - yaw;
        // 超出雷达范围就贴在圆边上，别让它直接消失
        const rr = Math.min(dist, this.range) * scale;
        const sx0 = cx + Math.sin(ang) * rr;
        const sy0 = cy - Math.cos(ang) * rr;
        const blink = (Math.sin(match.time * 6) > 0) ? 1 : 0.35;
        ctx.save();
        ctx.translate(sx0, sy0);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = 'rgba(255, 209, 102, ' + (0.35 + 0.55 * blink).toFixed(2) + ')';
        ctx.fillRect(-4, -4, 8, 8);
        ctx.restore();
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
      // 伤害数字飘字
      for (let i = this.dmgNumbers.length - 1; i >= 0; i--) {
        const n = this.dmgNumbers[i];
        n.t -= dt;
        n.y -= n.rise * dt;
        if (n.el) {
          n.el.style.transform = 'translate(-50%,-50%) translate(' +
            n.x.toFixed(1) + 'px,' + n.y.toFixed(1) + 'px)';
          n.el.style.opacity = String(Math.max(0, Math.min(1, n.t / 0.35)));
        }
        if (n.t <= 0) {
          if (n.el && n.el.parentNode) n.el.parentNode.removeChild(n.el);
          this.dmgNumbers.splice(i, 1);
        }
      }
    },

    /** 世界坐标 → 屏幕像素
     *  用相机的 3D 基向量（camRight/camUp/camFwd）+ FOV 做透视投影。
     *  比反矩阵更直观，也避免 invViewProj 的列主序索引出错。
     *  返回 null 表示在相机背后或太远。
     */
    project(worldPos, out) {
      const R = global.Renderer;
      if (!R || !R.camPos) return null;
      const p = worldPos;
      const dx = p[0] - R.camPos[0], dy = p[1] - R.camPos[1], dz = p[2] - R.camPos[2];
      // 相机基向量
      const right = R.camRight, up = R.camUp;
      if (!right || !up) return null;
      // 相机朝向：从 camPos 指向目标的水平分量（R.fwd 若有则优先）
      let fx = 0, fz = -1;
      if (R.camFwd) { fx = R.camFwd[0]; fz = R.camFwd[2]; }
      const flen = Math.hypot(fx, fz) || 1;
      fx /= flen; fz /= flen;
      // 目标点在相机空间的坐标
      const camX = dx * right[0] + dy * right[1] + dz * right[2];
      const camY = dx * up[0] + dy * up[1] + dz * up[2];
      const camZ = dx * fx + dz * fz;              // 沿视线方向的深度（正值 = 在前方）
      if (camZ <= 0.05) return null;               // 在相机背后
      const cv = R.canvas;
      if (!cv) return null;
      // 垂直 FOV（渲染器用 cam.fov * DEG，这里取默认 75°；缩放时不敏感）
      const fov = (R.fov || 75) * Math.PI / 180;
      const h = cv.clientHeight || cv.height || 1;
      const w = cv.clientWidth || cv.width || 1;
      const tanHalf = Math.tan(fov * 0.5);
      const ndcY = camY / (camZ * tanHalf);
      const ndcX = camX / (camZ * tanHalf * (w / h));
      if (!isFinite(ndcX) || !isFinite(ndcY)) return null;
      out.x = (ndcX * 0.5 + 0.5) * w;
      out.y = (1 - (ndcY * 0.5 + 0.5)) * h;
      out.ok = true;
      return out;
    },

    /** 命中伤害数字：在被击中目标头顶飘出伤害值 */
    damageNumber(worldPos, dmg, head) {
      if (!dmg || dmg <= 0) return;
      const box = this.el['dmg-numbers'];
      if (!box) return;
      const p = this.project([worldPos[0], worldPos[1] + (head ? 1.9 : 1.55), worldPos[2]], {});
      if (!p) return;
      const div = document.createElement('div');
      div.className = 'dmg-num' + (head ? ' head' : '');
      div.textContent = String(Math.round(dmg));
      div.style.left = '0px'; div.style.top = '0px';
      div.style.transform = 'translate(-50%,-50%) translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px)';
      box.appendChild(div);
      this.dmgNumbers.push({
        el: div, x: p.x, y: p.y, t: 0.85,
        rise: 46 + Math.random() * 22,
        drift: (Math.random() - 0.5) * 26
      });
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

    /** 受击红屏：屏幕四周泛红，强度随伤害增加，随后自动淡出 */
    hurtFlash(dmg) {
      const el = this.el['hurt-vignette'];
      if (!el) return;
      const d = Math.min(1, Math.max(0, (dmg || 10) / 45));
      // 连续受击时取更强的一次，不覆盖成更弱的
      if (d >= this.hurtFlashLevel) {
        this.hurtFlashLevel = d;
        this.hurtFlashTimer = 0.55;
      }
      el.style.opacity = String(this.hurtFlashLevel);
    },

    updateHurtFlash(dt) {
      const el = this.el['hurt-vignette'];
      if (!el) return;
      if (this.hurtFlashTimer > 0) {
        this.hurtFlashTimer -= dt;
        if (this.hurtFlashTimer <= 0) this.hurtFlashLevel = 0;
      } else if (this.hurtFlashLevel > 0) {
        // 淡出：二次缓出，视觉上更柔和
        this.hurtFlashLevel = Math.max(0, this.hurtFlashLevel - dt * 1.9);
      }
      el.style.opacity = this.hurtFlashLevel.toFixed(3);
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
