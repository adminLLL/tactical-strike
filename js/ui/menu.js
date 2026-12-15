/* ============================================================
   menu.js — 主菜单 / 房间大厅 / 设置 / 帮助 界面
   全局命名空间: Menu
   ============================================================ */
(function (global) {
  'use strict';

  const M = {
    // ⚠️ 这里是版本号的**唯一权威来源**：Menu 初始化时会把 app-version 和
    //    更新日志的「当前版本」两个节点都改写成 'ver' + version。
    //    index.html 里那两处静态文本只是没跑 JS 时的兜底，两边必须一起改，
    //    否则页面会显示成「静态写的新版本 + 运行时覆盖的旧版本」两份版本号。
    version: '2.3.0',
    hooks: {},
    selectedMapId: MAPS[0].id,
    settings: {
      quality: 'auto', res: 100, sens: 100, fov: 90, vol: 70, bgmVol: 55,
      cross: 4, invert: false, fastSwitch: true, ff: false,
      inputMode: 'auto'            // 操作方式：auto（自动识别）| touch（虚拟按键）| mouse（键鼠）
    },

    init(hooks) {
      this.hooks = hooks || {};
      this.el = {
        menu: document.getElementById('screen-menu'),
        lobby: document.getElementById('screen-lobby'),
        settings: document.getElementById('screen-settings'),
        help: document.getElementById('screen-help'),
        changelog: document.getElementById('screen-changelog'),
        pause: document.getElementById('screen-pause'),
        victory: document.getElementById('screen-victory'),
        loading: document.getElementById('screen-loading'),
        modalJoin: document.getElementById('modal-join'),
        mapGrid: document.getElementById('menu-map-grid'),
        status: document.getElementById('menu-status'),
        lobbyCode: document.getElementById('lobby-code'),
        lobbyName: document.getElementById('lobby-name'),
        lobbyMap: document.getElementById('lobby-map'),
        lobbyInfo: document.getElementById('lobby-info'),
        lobbyMode: document.getElementById('lobby-mode'),
        lobbyCount: document.getElementById('lobby-count'),
        lobbyMax: document.getElementById('lobby-max'),
        lobbyMapGrid: document.getElementById('lobby-map-grid'),
        roomChat: document.getElementById('room-chat'),
        chatInput: document.getElementById('chat-input'),
        roomOpts: document.getElementById('room-opts'),
        roomMapName: document.getElementById('room-map-name'),
        btnReady: document.getElementById('btn-ready'),
        roomFF: document.getElementById('room-ff'),
        roomAutoFill: document.getElementById('room-autofill'),
        roomMaxP: document.getElementById('room-maxp'),
        roomRounds: document.getElementById('room-rounds'),
        roomGameMode: document.getElementById('room-gamemode'),
        roomKillTarget: document.getElementById('room-killtarget'),
        roomRoundsField: document.getElementById('room-rounds-field'),
        roomKillField: document.getElementById('room-kill-field'),
        teamT: document.getElementById('team-t-list'),
        teamCT: document.getElementById('team-ct-list'),
        tCount: document.getElementById('t-count'),
        ctCount: document.getElementById('ct-count'),
        loadFill: document.getElementById('load-fill'),
        loadText: document.getElementById('load-text'),
        fpsMeter: document.getElementById('fps-meter')
      };
      this.loadSettings();
      this.bindStatic();
      this.renderMapGrid();
      this.renderLobbyMapSelect();
      this.applySettingsToUI();
      // 版本号与更新日志里的「当前版本」都从 M.version 取，避免两处写歪
      const verEl = document.getElementById('app-version');
      if (verEl) verEl.textContent = 'ver' + this.version;
      const clCur = document.getElementById('cl-current-ver');
      if (clCur) clCur.textContent = 'ver' + this.version;
    },

    /* ---------------- 屏幕切换 ---------------- */
    hideAll() {
      for (const k of ['menu', 'lobby', 'settings', 'help', 'changelog', 'pause', 'loading', 'victory']) {
        if (this.el[k]) this.el[k].classList.add('hidden');
      }
    },
    showScreen(name) {
      this.hideAll();
      if (this.el[name]) this.el[name].classList.remove('hidden');
    },
    showMenu() { this.showScreen('menu'); this.updateStatus(); },
    showLobby() { this.showScreen('lobby'); },
    showSettings() { this.showScreen('settings'); },
    showHelp() { this.showScreen('help'); },
    showChangelog() { this.showScreen('changelog'); },
    showLoading() { this.showScreen('loading'); },
    hideLoading() { this.el.loading.classList.add('hidden'); },
    /** 打开武器仓库（from: 'menu' | 'lobby'） */
    showArsenal(from) {
      this.hideAll();
      if (global.ARSENAL) ARSENAL.open(from || 'menu');
    },
    showPause(v) { if (this.el.pause) this.el.pause.classList.toggle('hidden', !v); },

    /* ---------------- 胜利结算画面 ---------------- */
    /**
     * 渲染并显示全场结算（结果对象来自 Match.buildResult()）。
     * @param {object} r 结算数据
     * @param {number} autoSec 自动返回房间的秒数（<=0 表示不自动返回）
     */
    showVictory(r, autoSec) {
      if (!r || !this.el.victory) return;
      const esc = (t) => String(t == null ? '' : t)
        .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const isTDM = r.mode === 'tdm';
      const winLabel = r.winner ? (r.winner === 'T' ? 'T 方' : 'CT 方') : null;

      // 标题：VICTORY / DEFEAT / DRAW
      const res = document.getElementById('vic-result');
      if (res) {
        res.textContent = r.draw ? 'DRAW' : (r.win ? 'VICTORY' : 'DEFEAT');
        res.className = 'vic-result ' + (r.draw ? 'draw' : (r.win ? 'win' : 'lose'));
      }
      const tag = document.getElementById('vic-tag');
      if (tag) tag.textContent = (isTDM ? '团队竞技' : '爆破模式') + ' · ' + (r.mapName || '—');

      const sub = document.getElementById('vic-sub');
      if (sub) {
        sub.innerHTML =
          '<b class="vs-team ' + (r.winner === 'CT' ? 'ct' : (r.winner === 'T' ? 't' : '')) + '">' +
          (winLabel ? winLabel + ' 获胜' : '平局') + '</b>' +
          ' · 比分 <b>' + r.score.T + ' : ' + r.score.CT + '</b>' +
          (isTDM ? ' 击杀' : ' 回合') +
          (r.reason ? '<span class="vs-reason">' + esc(r.reason) + '</span>' : '');
      }

      // 自己这一局的战绩
      const mine = r.mine;
      const stats = document.getElementById('vic-stats');
      if (stats) {
        const items = mine ? [
          ['击杀', mine.kills], ['死亡', mine.deaths], ['助攻', mine.assists],
          ['K/D', mine.kd], ['总伤害', mine.damage],
          ['阵营', mine.team === 'T' ? 'T 方' : 'CT 方']
        ] : [];
        stats.innerHTML = items.length
          ? items.map(it => '<li><span>' + it[0] + '</span><b>' + it[1] + '</b></li>').join('')
          : '<li class="none">未参战</li>';
      }

      // 全场名单（两队各一栏）
      const mvpEl = document.getElementById('vic-mvp');
      if (mvpEl) {
        mvpEl.textContent = r.mvp ? ('全场最佳 · ' + r.mvp.name + '（' + r.mvp.kills + ' 杀）') : '';
      }
      const teamsEl = document.getElementById('vic-teams');
      if (teamsEl) {
        const sortFn = (a, b) => b.kills - a.kills || b.damage - a.damage || a.deaths - b.deaths;
        const col = (team, label, cls) => {
          const list = r.rows.filter(p => p.team === team).sort(sortFn);
          const rows = list.map(p =>
            '<tr class="' + (p.isLocal ? 'me ' : '') + (r.mvp && p.id === r.mvp.id ? 'mvp ' : '') + '">' +
            '<td class="nm">' + esc(p.name) + (p.isBot ? '<i>BOT</i>' : '') + '</td>' +
            '<td>' + p.kills + '</td><td>' + p.deaths + '</td><td>' + p.assists + '</td>' +
            '<td class="kd">' + p.kd + '</td><td>' + p.damage + '</td></tr>'
          ).join('') || '<tr><td class="nm" colspan="6">—</td></tr>';
          return '<div class="vt-col ' + cls + '">' +
            '<div class="vt-head">' + label + '<b>' + (team === 'T' ? r.score.T : r.score.CT) + '</b></div>' +
            '<table><thead><tr><th class="nm">玩家</th><th>K</th><th>D</th><th>A</th><th>K/D</th><th>伤害</th></tr></thead>' +
            '<tbody>' + rows + '</tbody></table></div>';
        };
        teamsEl.innerHTML = col('T', 'T · 恐怖分子', 't') + col('CT', 'CT · 反恐精英', 'ct');
      }

      this.setVictoryCount(autoSec);
      this.showScreen('victory');
    },

    /** 更新「N 秒后返回房间」倒计时（n<=0 时改为提示可手动返回） */
    setVictoryCount(n) {
      const el = document.getElementById('vic-count');
      if (!el) return;
      if (n == null || n <= 0) el.textContent = '按 Enter / Esc 或点击按钮返回房间';
      else el.textContent = Math.ceil(n) + ' 秒后自动返回房间';
    },

    hideVictory() { if (this.el.victory) this.el.victory.classList.add('hidden'); },

    showModalJoin(v) { this.el.modalJoin.classList.toggle('hidden', !v); },

    setLoading(pct, text) {
      if (this.el.loadFill) this.el.loadFill.style.width = pct + '%';
      if (this.el.loadText && text) this.el.loadText.textContent = text;
    },

    updateStatus(msg) {
      if (!this.el.status) return;
      if (msg) { this.el.status.textContent = msg; return; }
      const ok = !!(global.Renderer && Renderer.gl);
      if (!ok) {
        const why = (global.Renderer && Renderer.failReason) ? Renderer.failReason : '';
        this.el.status.textContent =
          '当前浏览器无法启动 WebGL 渲染器' + (why ? '（' + why + '）' : '') +
          '，请使用较新版本的 Chrome / Edge / Firefox（银河麒麟可用 tools/kylin/start-kylin.sh 启动）';
        return;
      }
      const glv = (Renderer.glVersion === 'webgl1') ? 'WebGL1 兼容模式' : 'WebGL2';
      const sw = Renderer.isSoftware ? '（软件渲染）' : '';
      this.el.status.textContent =
        glv + sw + ' 已就绪 · ' + MAPS.length + ' 张地图 · 支持 Bot / 房间 / 局域网接口';
    },

    /* ---------------- 地图 ---------------- */
    renderMapGrid() {
      const grid = this.el.mapGrid;
      if (!grid) return;
      grid.innerHTML = '';
      for (const map of MAPS) {
        const card = document.createElement('div');
        card.className = 'map-card' + (map.id === this.selectedMapId ? ' sel' : '');
        const cv = document.createElement('canvas');
        cv.width = 260; cv.height = 170;
        this.drawMapPreview(cv, map);
        card.appendChild(cv);
        const name = document.createElement('div');
        name.className = 'mc-name';
        name.innerHTML = '<span>' + map.name + '</span><span class="mc-tag">' + map.tag + '</span>';
        card.appendChild(name);
        card.title = map.desc;
        card.addEventListener('click', () => {
          this.selectedMapId = map.id;
          this.renderMapGrid();
          this.renderLobbyMapSelect();
          if (this.hooks.onMapSelect) this.hooks.onMapSelect(map.id);
          if (global.Audio) Audio.play('ui');
        });
        grid.appendChild(card);
      }
    },

    drawMapPreview(cv, map) {
      const ctx = cv.getContext('2d');
      const W = cv.width, Hh = cv.height;
      ctx.clearRect(0, 0, W, Hh);
      // 背景
      ctx.fillStyle = '#0e1218';
      ctx.fillRect(0, 0, W, Hh);
      // 计算包围盒
      let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
      for (const b of map.boxes) {
        mnx = Math.min(mnx, b.p[0] - b.s[0] / 2); mxx = Math.max(mxx, b.p[0] + b.s[0] / 2);
        mnz = Math.min(mnz, b.p[2] - b.s[2] / 2); mxz = Math.max(mxz, b.p[2] + b.s[2] / 2);
      }
      const pad = 6;
      const sx = (W - pad * 2) / (mxx - mnx), sz = (Hh - pad * 2) / (mxz - mnz);
      const sc = Math.min(sx, sz);
      const ox = pad + ((W - pad * 2) - (mxx - mnx) * sc) / 2;
      const oz = pad + ((Hh - pad * 2) - (mxz - mnz) * sc) / 2;
      const X = (x) => ox + (x - mnx) * sc;
      const Z = (z) => oz + (z - mnz) * sc;
      for (const b of map.boxes) {
        if (b.solid === false) continue;
        ctx.fillStyle = b.s[1] < 1.2 ? 'rgba(120,135,155,0.35)' : 'rgba(165,185,210,0.72)';
        ctx.fillRect(X(b.p[0] - b.s[0] / 2), Z(b.p[2] - b.s[2] / 2), b.s[0] * sc, b.s[2] * sc);
      }
      for (const s of map.sites) {
        ctx.fillStyle = 'rgba(240,160,74,0.35)';
        ctx.beginPath();
        ctx.arc(X(s.pos[0]), Z(s.pos[2]), s.radius * sc, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f0a04a';
        ctx.font = 'bold 12px Arial';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s.id, X(s.pos[0]), Z(s.pos[2]));
      }
      // 出生点
      ctx.fillStyle = '#ff6b6b';
      for (const s of map.spawns.T) { ctx.fillRect(X(s[0]) - 2, Z(s[1]) - 2, 4, 4); }
      ctx.fillStyle = '#6cb6f0';
      for (const s of map.spawns.CT) { ctx.fillRect(X(s[0]) - 2, Z(s[1]) - 2, 4, 4); }
    },

    renderLobbyMapSelect() {
      const sel = this.el.lobbyMap;
      if (!sel) return;
      sel.innerHTML = '';
      for (const map of MAPS) {
        const o = document.createElement('option');
        o.value = map.id;
        o.textContent = map.name + ' · ' + map.tag;
        if (map.id === this.selectedMapId) o.selected = true;
        sel.appendChild(o);
      }
      sel.onchange = () => {
        this.selectedMapId = sel.value;
        this.renderMapGrid();
        if (this.hooks.onMapSelect) this.hooks.onMapSelect(this.selectedMapId);
      };
    },

    /* ---------------- 房间（CF 风格） ---------------- */
    renderRoom(room) {
      if (!room) return;
      const el = this.el;
      el.lobbyCode.textContent = room.code;
      if (document.activeElement !== el.lobbyName) el.lobbyName.value = room.name;
      el.lobbyMode.textContent = room.mode === 'lan'
        ? ('局域网房间 · ' + (room.isHost ? '主机' : '客户端'))
        : '本地房间（离线）';

      const capT = room.teamCap('T');
      const capCT = room.teamCap('CT');
      el.lobbyMax.textContent = room.totalCap();
      el.lobbyCount.textContent = room.players.length;

      // 队伍槽位
      const renderTeam = (team, target) => {
        const list = room.players.filter(p => p.team === team);
        const cap = room.teamCap(team);
        const box = el[team === 'T' ? 'teamT' : 'teamCT'];
        box.innerHTML = '';
        for (let i = 0; i < cap; i++) {
          const p = list[i];
          const li = document.createElement('li');
          if (!p) {
            li.className = 'empty';
            li.innerHTML = '<span class="pname">等待玩家…</span>';
          } else {
            li.className = (p.id === room.localId ? 'me ' : '') + (p.bot ? 'bot ' : '') + (p.ready ? 'ready' : '');
            li.innerHTML =
              '<span class="pname">' + p.name + '</span>' +
              (p.bot ? '<span class="badge bot">BOT</span>' : '') +
              (p.id === room.localId ? '<span class="badge host">我</span>' : '') +
              (p.ready && !p.bot ? '<span class="badge">已准备</span>' : '') +
              (p.id !== room.localId ? '<span class="x" data-id="' + p.id + '">✕</span>' : '');
            const x = li.querySelector('.x');
            if (x) x.addEventListener('click', () => this.hooks.onRemovePlayer && this.hooks.onRemovePlayer(p.id));
          }
          box.appendChild(li);
        }
        const count = el[team === 'T' ? 'tCount' : 'ctCount'];
        if (count) count.textContent = list.length + '/' + cap;
      };
      renderTeam('T', el.teamT);
      renderTeam('CT', el.teamCT);

      // 地图
      this.renderRoomMapGrid(room);

      // 房间设置
      if (el.roomFF) el.roomFF.checked = !!room.settings.friendlyFire;
      if (el.roomAutoFill) el.roomAutoFill.checked = room.settings.autoFill !== false;
      if (el.roomMaxP) el.roomMaxP.value = String(room.totalCap());
      if (el.roomRounds) el.roomRounds.value = String(room.settings.maxRounds || 16);
      if (el.roomGameMode) el.roomGameMode.value = room.settings.gameMode === 'tdm' ? 'tdm' : 'bomb';
      if (el.roomKillTarget) el.roomKillTarget.value = String(room.settings.killTarget || 30);
      // 团队竞技显示「获胜杀敌数」，爆破显示「回合数」
      const isTDM = room.settings.gameMode === 'tdm';
      if (el.roomRoundsField) el.roomRoundsField.classList.toggle('hidden', isTDM);
      if (el.roomKillField) el.roomKillField.classList.toggle('hidden', !isTDM);
      if (el.roomMapName) {
        const m = MAPS.get(room.mapId);
        el.roomMapName.textContent = m ? (m.name + ' · ' + m.tag) : '';
      }

      // 准备状态
      const me = room.players.find(p => p.id === room.localId);
      if (el.btnReady) {
        el.btnReady.textContent = me && me.ready ? '取消准备' : '准备';
        el.btnReady.className = 'btn sm' + (me && me.ready ? ' ok' : '');
      }
      const humans = room.players.filter(p => !p.bot);
      const allReady = humans.length > 0 && humans.every(p => p.ready || p.id === room.localId);
      const gmName = room.settings.gameMode === 'tdm' ? '团队竞技' : '爆破';
      el.lobbyInfo.textContent = '房间模式：' + (room.mode === 'lan' ? '局域网' : '本地') +
        ' · ' + gmName +
        ' · 真人 ' + humans.length + ' 人 + Bot ' + (room.players.length - humans.length) + ' 个' +
        (allReady ? ' · 已准备' : ' · 等待开始');

      this.renderChat(room);
    },

    renderRoomMapGrid(room) {
      const grid = this.el.lobbyMapGrid;
      if (!grid) return;
      if (grid._built) {
        const cards = grid.querySelectorAll('.map-card');
        cards.forEach(c => c.classList.toggle('sel', c.dataset.map === room.mapId));
        return;
      }
      grid.innerHTML = '';
      for (const map of MAPS) {
        const card = document.createElement('div');
        card.className = 'map-card' + (map.id === room.mapId ? ' sel' : '');
        card.dataset.map = map.id;
        const cv = document.createElement('canvas');
        cv.width = 260; cv.height = 170;
        this.drawMapPreview(cv, map);
        card.appendChild(cv);
        const name = document.createElement('div');
        name.className = 'mc-name';
        name.innerHTML = '<span>' + map.name + '</span><span class="mc-tag">' + map.tag + '</span>';
        card.appendChild(name);
        card.title = map.desc;
        card.addEventListener('click', () => {
          if (this.hooks.onRoomMap) this.hooks.onRoomMap(map.id);
          if (global.Audio) Audio.play('ui');
        });
        grid.appendChild(card);
      }
      grid._built = true;
    },

    renderChat(room) {
      const box = this.el.roomChat;
      if (!box) return;
      const html = (room.chatLog || []).map(m =>
        m.sys
          ? '<div class="msg sys">[' + m.from + '] ' + m.text + '</div>'
          : '<div class="msg"><b>' + m.from + '：</b>' + m.text + '</div>'
      ).join('');
      box.innerHTML = html || '<div class="msg sys">房间已创建，等待玩家加入…</div>';
      box.scrollTop = box.scrollHeight;
    },

    /* ---------------- 设置 ---------------- */
    bindStatic() {
      document.body.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        const h = this.hooks;
        switch (act) {
          case 'quickplay': if (h.onQuickPlay) h.onQuickPlay(); break;
          case 'create-room': if (h.onCreateRoom) h.onCreateRoom(); break;
          case 'join-room': this.showModalJoin(true); break;
          case 'join-cancel': this.showModalJoin(false); break;
          case 'join-confirm': this.doJoin(); break;
          case 'settings': this.showSettings(); break;
          case 'settings-back': this.showScreen(this._settingsFrom || 'menu'); break;
          case 'help': this.showHelp(); break;
          case 'help-back': this.showScreen(this._settingsFrom || 'menu'); break;
          case 'changelog': this.showChangelog(); break;
          case 'changelog-back': this.showMenu(); break;
          case 'fullscreen': this.toggleFullscreen(); break;
          case 'lobby-back': if (h.onLobbyBack) h.onLobbyBack(); else this.showMenu(); break;
          case 'open-settings': this._settingsFrom = 'lobby'; this.showSettings(); break;
          case 'start-match': if (h.onStartMatch) h.onStartMatch(); break;
          case 'add-bot-t': if (h.onAddBot) h.onAddBot('T'); break;
          case 'add-bot-ct': if (h.onAddBot) h.onAddBot('CT'); break;
          case 'move-to-t': if (h.onMoveSelf) h.onMoveSelf('T'); break;
          case 'move-to-ct': if (h.onMoveSelf) h.onMoveSelf('CT'); break;
          case 'fill-bots': if (h.onFillBots) h.onFillBots(); break;
          case 'remove-bots': if (h.onRemoveBots) h.onRemoveBots(); break;
          case 'room-ready': if (h.onRoomReady) h.onRoomReady(); break;
          case 'chat-send': this.sendChat(); break;
          case 'copy-code': this.copyCode(); break;
          case 'resume': if (h.onResume) h.onResume(); break;
          case 'pause-settings': this._settingsFrom = 'pause'; this.showSettings(); break;
          case 'quit-to-menu': if (h.onQuit) h.onQuit(); break;
          case 'victory-back': if (h.onVictoryBack) h.onVictoryBack(); break;
          case 'victory-menu': if (h.onVictoryMenu) h.onVictoryMenu(); break;
          case 'arsenal': this.showArsenal(btn.dataset.from || 'menu'); break;
        }
      });

      // 设置项
      const bind = (id, key, type, out) => {
        const el = document.getElementById(id);
        if (!el) return;
        const apply = () => {
          let v;
          if (type === 'bool') v = el.checked;
          else if (type === 'range') v = parseFloat(el.value);
          else v = el.value;
          this.settings[key] = v;
          if (out) {
            const o = document.getElementById(out);
            if (o) o.textContent = (type === 'bool') ? (v ? '开' : '关') : v;
          }
          this.saveSettings();
          if (this.hooks.onSetting) this.hooks.onSetting(key, v);
        };
        el.addEventListener('input', apply);
        el.addEventListener('change', apply);
      };
      bind('set-quality', 'quality', 'select');
      bind('set-res', 'res', 'range', 'out-res');
      bind('set-sens', 'sens', 'range', 'out-sens');
      bind('set-fov', 'fov', 'range', 'out-fov');
      bind('set-vol', 'vol', 'range', 'out-vol');
      bind('set-bgm', 'bgmVol', 'range', 'out-bgm');
      bind('set-cross', 'cross', 'range', 'out-cross');
      bind('set-ff', 'ff', 'bool');
      bind('set-invert', 'invert', 'bool');
      bind('set-toggle', 'fastSwitch', 'bool');
      bind('set-inputmode', 'inputMode', 'select');

      // ---- 房间界面绑定 ----
      const roomName = document.getElementById('lobby-name');
      if (roomName) roomName.addEventListener('input', () => {
        if (this.hooks.onRoomName) this.hooks.onRoomName(roomName.value);
      });
      const chatInput = document.getElementById('chat-input');
      if (chatInput) {
        chatInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); this.sendChat(); }
          e.stopPropagation();
        });
      }
      const bindRoomSel = (id, key, cast) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
          const v = cast === 'int' ? parseInt(el.value, 10) : el.value;
          if (this.hooks.onRoomSetting) this.hooks.onRoomSetting(key, v);
        });
      };
      bindRoomSel('room-maxp', 'maxPlayers', 'int');
      bindRoomSel('room-rounds', 'maxRounds', 'int');
      bindRoomSel('room-gamemode', 'gameMode', 'str');
      bindRoomSel('room-killtarget', 'killTarget', 'int');
      const bindRoomChk = (id, key) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
          if (this.hooks.onRoomSetting) this.hooks.onRoomSetting(key, el.checked);
        });
      };
      bindRoomChk('room-ff', 'friendlyFire');
      bindRoomChk('room-autofill', 'autoFill');
      // 侧栏切换
      const tabs = document.querySelectorAll('.side-tabs span');
      tabs.forEach((t) => {
        t.addEventListener('click', () => {
          tabs.forEach(x => x.classList.remove('on'));
          t.classList.add('on');
          const opts = document.getElementById('room-opts');
          const chat = document.getElementById('room-chat');
          const input = document.querySelector('.chat-input-row');
          const showOpts = t.dataset.tab === 'opts';
          if (opts) opts.classList.toggle('hidden', !showOpts);
          if (chat) chat.classList.toggle('hidden', showOpts);
          if (input) input.classList.toggle('hidden', showOpts);
        });
      });

      document.getElementById('join-confirm') && document.getElementById('join-confirm').addEventListener('click', () => this.doJoin());
      document.getElementById('join-host') && document.getElementById('join-host').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.doJoin();
      });
    },

    applySettingsToUI() {
      const s = this.settings;
      const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
      const chk = (id, v) => { const e = document.getElementById(id); if (e) e.checked = !!v; };
      set('set-quality', s.quality); set('set-res', s.res); set('set-sens', s.sens);
      set('set-fov', s.fov); set('set-vol', s.vol); set('set-cross', s.cross);
      set('set-bgm', s.bgmVol === undefined ? 55 : s.bgmVol);
      chk('set-ff', s.ff); chk('set-invert', s.invert); chk('set-toggle', s.fastSwitch);
      set('set-inputmode', s.inputMode || 'auto');
      const out = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      out('out-res', s.res + '%'); out('out-sens', (s.sens / 100).toFixed(2));
      out('out-fov', s.fov); out('out-vol', s.vol); out('out-cross', s.cross);
      out('out-bgm', s.bgmVol === undefined ? 55 : s.bgmVol);
    },

    saveSettings() {
      try { localStorage.setItem('ts_fps_settings', JSON.stringify(this.settings)); } catch (e) { /* ignore */ }
    },
    loadSettings() {
      try {
        const raw = localStorage.getItem('ts_fps_settings');
        if (raw) Object.assign(this.settings, JSON.parse(raw));
      } catch (e) { /* ignore */ }
    },

    doJoin() {
      const code = (document.getElementById('join-code').value || '').trim().toUpperCase();
      const name = (document.getElementById('join-name').value || '').trim() || '玩家';
      const mode = document.getElementById('join-mode').value;
      const host = (document.getElementById('join-host').value || '').trim();
      this.showModalJoin(false);
      if (this.hooks.onJoinRoom) this.hooks.onJoinRoom({ code, name, mode, host });
    },

    /** 发送聊天 */
    sendChat() {
      const input = this.el.chatInput;
      if (!input) return;
      const text = (input.value || '').trim();
      if (!text) return;
      input.value = '';
      if (this.hooks.onChatSend) this.hooks.onChatSend(text);
    },

    /** 复制房间号 */
    copyCode() {
      const code = this.el.lobbyCode ? this.el.lobbyCode.textContent : '';
      if (!code) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(
          () => HUD.banner('房间号已复制', code, '#8fd6a6', 1.6),
          () => HUD.banner('房间号：' + code, '复制失败，请手动记录', '#f0a04a', 3)
        );
      } else {
        HUD.banner('房间号：' + code, '请手动记录', '#f0a04a', 3);
      }
      if (global.Audio) Audio.play('ui');
    },

    toggleFullscreen() {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        (el.requestFullscreen || el.webkitRequestFullscreen || function () { })();
      } else {
        (document.exitFullscreen || document.webkitExitFullscreen || function () { })();
      }
    }
  };

  global.Menu = M;
})(window);
