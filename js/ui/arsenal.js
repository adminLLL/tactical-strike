/* ============================================================
   arsenal.js — 武器仓库（改装）界面
   ------------------------------------------------------------
   平面 2D：左侧武器列表 / 中间枪械剪影 + 6 个改装位 / 右侧属性对比
   交互：选枪 → 点改装位 → 选改件 → 属性实时对比
   全局命名空间: ARSENAL
   ============================================================ */
(function (global) {
  'use strict';

  const CLS_NAME = { pistol: '手枪', smg: '冲锋枪', rifle: '步枪', sniper: '狙击枪', heavy: '重型武器' };
  const STAGE_W = 640, STAGE_H = 300;

  const A = {
    el: {},
    hooks: {},
    weaponId: 'ak47',
    slotId: 'barrel',
    _returnTo: 'menu',

    init(hooks) {
      this.hooks = hooks || {};
      this.el = {
        screen: document.getElementById('screen-arsenal'),
        list: document.getElementById('ars-list'),
        stage: document.getElementById('ars-stage'),
        wname: document.getElementById('ars-wname'),
        wtag: document.getElementById('ars-wtag'),
        stats: document.getElementById('ars-stats'),
        installed: document.getElementById('ars-installed'),
        slots: document.getElementById('ars-slots'),
        parts: document.getElementById('ars-parts'),
        hint: document.getElementById('ars-hint')
      };
      if (global.MODS) MODS.reload();
      this.bind();
      this.renderList();
    },

    /* ---------------- 开关 ---------------- */
    open(returnTo) {
      this._returnTo = returnTo || 'menu';
      if (this.el.screen) this.el.screen.classList.remove('hidden');
      this.render();
    },
    close() {
      if (this.el.screen) this.el.screen.classList.add('hidden');
      if (this.hooks.onClose) this.hooks.onClose(this._returnTo);
    },
    isOpen() {
      return this.el.screen && !this.el.screen.classList.contains('hidden');
    },

    /* ---------------- 事件 ---------------- */
    bind() {
      document.body.addEventListener('click', (ev) => {
        const act = ev.target.closest('[data-act]');
        if (act) {
          if (act.dataset.act === 'arsenal-back') { this.close(); return; }
          if (act.dataset.act === 'arsenal-reset') { this.resetWeapon(); return; }
        }
        const slotEl = ev.target.closest('[data-slot]');
        if (slotEl) { this.slotId = slotEl.dataset.slot; this.render(); return; }
        const partEl = ev.target.closest('[data-part]');
        if (partEl) { this.equip(partEl.dataset.part); return; }
        const wpnEl = ev.target.closest('[data-weapon]');
        if (wpnEl) { this.weaponId = wpnEl.dataset.weapon; this.render(); return; }
      });
    },

    /* ---------------- 数据 ---------------- */
    weapon() {
      return (global.WEAPONS && WEAPONS.get(this.weaponId)) || null;
    },
    loadout() {
      return MODS.getLoadout(this.weaponId);
    },
    equip(partId) {
      if (!this.weapon()) return;
      MODS.setPart(this.weaponId, this.slotId, partId);
      this.render();
      if (this.hooks.onChange) this.hooks.onChange(this.weaponId, this.loadout());
    },
    resetWeapon() {
      if (!this.weapon()) return;
      MODS.resetLoadout(this.weaponId);
      this.render();
      if (this.hooks.onChange) this.hooks.onChange(this.weaponId, this.loadout());
    },

    /* ---------------- 渲染：武器列表 ---------------- */
    renderList() {
      const box = this.el.list;
      if (!box || !global.WEAPONS) return;
      box.innerHTML = '';
      for (const cat of WEAPONS.CATEGORIES) {
        if (cat.id === 'gear' || cat.id === 'grenade') continue;
        const head = document.createElement('div');
        head.className = 'ars-cat';
        head.textContent = cat.name;
        box.appendChild(head);
        for (const it of cat.items) {
          const w = WEAPONS.get(it.id);
          if (!w) continue;
          const b = document.createElement('button');
          b.className = 'ars-wpn' + (it.id === this.weaponId ? ' on' : '');
          b.dataset.weapon = it.id;
          const lo = MODS.getLoadout(it.id);
          const n = Object.keys(lo).length;
          b.innerHTML = '<span class="aw-name">' + w.name + '</span>' +
            (n ? '<span class="aw-badge">' + n + '</span>' : '');
          box.appendChild(b);
        }
      }
    },

    /* ---------------- 渲染：中间舞台 ---------------- */
    renderStage() {
      const box = this.el.stage;
      if (!box) return;
      const w = this.weapon();
      if (!w) { box.innerHTML = ''; return; }
      const lo = this.loadout();
      const L = MODS.gunLayout(w.shape, lo, {});
      const sc = L.scale;
      // 把枪摆进舞台中央
      const gunW = 284 * sc, gunH = 124 * sc;
      const tx = (STAGE_W - gunW) / 2 + 8 * sc;
      const ty = (STAGE_H - gunH) / 2 - 10 * sc;

      // 6 个改装位方框的位置（舞台坐标）
      const BOX = {
        barrel: [34, 52], foregrip: [96, 214], optic: [268, 14],
        magazine: [236, 226], stock: [520, 40], rearGrip: [430, 214]
      };

      let s = `<svg viewBox="0 0 ${STAGE_W} ${STAGE_H}" class="ars-svg" xmlns="http://www.w3.org/2000/svg">`;
      s += `<defs><linearGradient id="arsGlow" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="#1b2733"/><stop offset="1" stop-color="#0f151b"/></linearGradient></defs>`;
      s += `<rect x="0" y="0" width="${STAGE_W}" height="${STAGE_H}" fill="url(#arsGlow)"/>`;
      // 地面参考线
      s += `<line x1="0" y1="${ty + gunH + 26}" x2="${STAGE_W}" y2="${ty + gunH + 26}" stroke="#22303c" stroke-width="1"/>`;
      // 枪
      s += `<g transform="translate(${tx},${ty}) scale(${sc})">${L.g}</g>`;

      // 改装位方框 + 引线
      for (const slot of MODS.SLOTS) {
        const a = L.anchors[slot.id];
        if (!a) continue;
        const ax = tx + a[0] * sc, ay = ty + a[1] * sc;
        const bx = BOX[slot.id][0], by = BOX[slot.id][1];
        const on = slot.id === this.slotId;
        const applies = MODS.slotApplies(slot.id, w);
        const pid = lo[slot.id];
        const part = pid ? MODS.getPart(slot.id, pid) : MODS.defaultPart(slot.id);
        const equipped = !!pid;

        // 引线：从方框边缘到安装点
        const ex = bx + 22, ey = by + 22;
        const cx = ax, cy = ay;
        const mx = ex + (cx - ex) * 0.55, my = ey;
        s += `<path d="M${ex} ${ey} L${mx} ${my} L${cx} ${cy}" fill="none" ` +
          `stroke="${on ? '#46c8b8' : (applies ? '#3a4a58' : '#232b33')}" stroke-width="${on ? 1.4 : 1}"/>`;
        // 安装点小圆点
        s += `<circle cx="${cx}" cy="${cy}" r="3" fill="${on ? '#46c8b8' : (applies ? '#5a6b7a' : '#2b333b')}"/>`;

        // 方框
        const boxFill = on ? '#17383a' : (applies ? '#151d24' : '#11161b');
        const boxStroke = on ? '#46c8b8' : (applies ? '#2f3d49' : '#1e252c');
        s += `<g class="ars-slot${on ? ' on' : ''}${applies ? '' : ' dis'}" data-slot="${slot.id}">`;
        s += `<rect x="${bx}" y="${by}" width="44" height="44" rx="5" fill="${boxFill}" stroke="${boxStroke}" stroke-width="${on ? 1.6 : 1}"/>`;
        s += A.slotIcon(slot.id, bx + 22, by + 22, on ? '#46c8b8' : (applies ? '#8fa3b5' : '#4a565f'), equipped);
        s += `<text x="${bx + 22}" y="${by - 7}" class="ars-slot-label" fill="${on ? '#46c8b8' : '#7b8c9c'}" text-anchor="middle">${slot.short}</text>`;
        s += `</g>`;
      }
      s += `</svg>`;
      box.innerHTML = s;
    },

    /* 改装位小图标 */
    slotIcon(id, cx, cy, color, filled) {
      const st = `stroke="${color}" stroke-width="2" fill="none" stroke-linecap="round"`;
      const f = filled ? `fill="${color}"` : '';
      switch (id) {
        case 'barrel':
          return `<g ${st}><line x1="${cx - 11}" y1="${cy}" x2="${cx + 11}" y2="${cy}"/>` +
            (filled ? `<rect x="${cx - 13}" y="${cy - 4}" width="5" height="8" ${f}/>` : `<rect x="${cx - 13}" y="${cy - 4}" width="5" height="8"/>`) + `</g>`;
        case 'foregrip':
          return `<g ${st}><line x1="${cx - 8}" y1="${cy - 8}" x2="${cx + 8}" y2="${cy - 8}"/><line x1="${cx}" y1="${cy - 8}" x2="${cx}" y2="${cy + 9}"/></g>`;
        case 'optic':
          return `<g ${st}><rect x="${cx - 9}" y="${cy - 6}" width="18" height="11" rx="2"/><line x1="${cx}" y1="${cy + 5}" x2="${cx}" y2="${cy + 9}"/></g>`;
        case 'magazine':
          return `<g ${st}><path d="M${cx - 5} ${cy - 9} h10 v13 l-3 5 h-4 l-3 -5 z"/></g>`;
        case 'stock':
          return `<g ${st}><line x1="${cx - 11}" y1="${cy - 6}" x2="${cx + 6}" y2="${cy - 6}"/><line x1="${cx + 6}" y1="${cy - 6}" x2="${cx + 6}" y2="${cy + 8}"/><line x1="${cx + 6}" y1="${cy + 8}" x2="${cx + 12}" y2="${cy + 8}"/></g>`;
        case 'rearGrip':
          return `<g ${st}><line x1="${cx - 8}" y1="${cy - 9}" x2="${cx + 8}" y2="${cy - 9}"/><line x1="${cx + 3}" y1="${cy - 9}" x2="${cx - 3}" y2="${cy + 8}"/></g>`;
      }
      return '';
    },

    /* ---------------- 渲染：右侧属性 ---------------- */
    renderStats() {
      const box = this.el.stats;
      if (!box) return;
      const w = this.weapon();
      if (!w) { box.innerHTML = ''; return; }
      const lo = this.loadout();
      const mod = MODS.applyMods(w, lo);
      const changed = mod.hasMods;
      let html = '<div class="ars-stats-head"><span>属性</span>' +
        (changed ? '<span class="ars-tag">已改装 ' + mod.modCount + ' 件</span>' : '<span class="ars-tag off">原厂</span>') +
        '</div>';
      html += '<table class="ars-stat-table"><tbody>';
      for (const r of MODS.STAT_ROWS) {
        const base = w[r.key] !== undefined ? w[r.key] : (r.key === 'soundMul' ? 1 : 0);
        const cur = mod[r.key] !== undefined ? mod[r.key] : base;
        const diff = cur - base;
        const better = r.better === 'up' ? diff > 0.0001 : diff < -0.0001;
        const worse = r.better === 'up' ? diff < -0.0001 : diff > 0.0001;
        const cls = better ? 'up' : (worse ? 'down' : '');
        const maxV = Math.max(Math.abs(base), Math.abs(cur), 0.0001) * 1.18;
        const wBase = Math.max(2, Math.abs(base) / maxV * 100);
        const wCur = Math.max(2, Math.abs(cur) / maxV * 100);
        const pct = base ? Math.round(diff / Math.abs(base) * 100) : 0;
        html += '<tr>' +
          '<td class="ast-name">' + r.name + (r.note ? '<em>' + r.note + '</em>' : '') + '</td>' +
          '<td class="ast-bar"><span class="ab-cur ' + cls + '" style="width:' + wCur.toFixed(1) + '%"></span>' +
          (changed && Math.abs(diff) > 0.0001 ? '<i class="ab-base" style="left:' + wBase.toFixed(1) + '%"></i>' : '') +
          '</td>' +
          '<td class="ast-val">' + r.fmt(base) +
          (changed && Math.abs(diff) > 0.0001 ? ' <b class="' + cls + '">→ ' + r.fmt(cur) + ' (' + (pct > 0 ? '+' : '') + pct + '%)</b>' : '') +
          '</td></tr>';
      }
      html += '</tbody></table>';
      box.innerHTML = html;
    },

    /* ---------------- 渲染：已装改装件 ---------------- */
    renderInstalled() {
      const box = this.el.installed;
      if (!box) return;
      const w = this.weapon();
      if (!w) { box.innerHTML = ''; return; }
      const lo = this.loadout();
      let html = '<div class="ars-stats-head"><span>已装配</span></div><ul class="ars-inst">';
      for (const slot of MODS.SLOTS) {
        const applies = MODS.slotApplies(slot.id, w);
        const pid = lo[slot.id];
        const part = pid ? MODS.getPart(slot.id, pid) : MODS.defaultPart(slot.id);
        html += '<li class="' + (pid ? 'on' : 'default') + (applies ? '' : ' dis') + '">' +
          '<span class="ai-slot">' + slot.short + '</span>' +
          '<span class="ai-part">' + (applies ? part.name : '不适用') + '</span>' +
          '</li>';
      }
      html += '</ul>';
      box.innerHTML = html;
    },

    /* ---------------- 渲染：底部改装位 + 改件 ---------------- */
    renderSlots() {
      const box = this.el.slots;
      if (!box) return;
      const w = this.weapon();
      if (!w) { box.innerHTML = ''; return; }
      const lo = this.loadout();
      let html = '';
      for (const slot of MODS.SLOTS) {
        const applies = MODS.slotApplies(slot.id, w);
        const pid = lo[slot.id];
        const part = pid ? MODS.getPart(slot.id, pid) : MODS.defaultPart(slot.id);
        html += '<button class="ars-slot-tab' + (slot.id === this.slotId ? ' on' : '') +
          (applies ? '' : ' dis') + '" data-slot="' + slot.id + '">' +
          '<b>' + slot.name + '</b><span>' + (applies ? part.name : '不适用') + '</span></button>';
      }
      box.innerHTML = html;
    },

    renderParts() {
      const box = this.el.parts;
      if (!box) return;
      const w = this.weapon();
      if (!w) { box.innerHTML = ''; return; }
      const slot = MODS.slotOf(this.slotId);
      const lo = this.loadout();
      const cur = lo[this.slotId];
      if (!MODS.slotApplies(this.slotId, w)) {
        box.innerHTML = '<div class="ars-parts-dis">' + slot.name + ' 不适用于「' + CLS_NAME[w.cls] + '」</div>';
        return;
      }
      let html = '<div class="ars-parts-title">' + slot.name + ' <em>' + slot.desc + '</em></div><div class="ars-part-list">';
      for (const part of MODS.partsOf(this.slotId)) {
        const on = (cur || MODS.defaultPart(this.slotId).id) === part.id;
        const equipped = cur === part.id;
        html += '<button class="ars-part' + (on ? ' on' : '') + (equipped ? ' eq' : '') + '" data-part="' + part.id + '">' +
          '<span class="ap-name">' + part.name + (equipped ? ' <i>已装</i>' : '') + '</span>' +
          '<span class="ap-desc">' + part.desc + '</span>' +
          '</button>';
      }
      html += '</div>';
      box.innerHTML = html;
    },

    /* ---------------- 总渲染 ---------------- */
    render() {
      const w = this.weapon();
      if (this.el.wname) this.el.wname.textContent = w ? w.name : '';
      if (this.el.wtag) this.el.wtag.textContent = w ? (CLS_NAME[w.cls] || w.cls) + ' · $' + w.price : '';
      if (this.el.hint) {
        this.el.hint.textContent = '点击枪身周围的改装位选择要改的部位，再在下方选择改件；改动会立刻反映到游戏内的枪械外形与属性。';
      }
      this.renderList();
      this.renderStage();
      this.renderStats();
      this.renderInstalled();
      this.renderSlots();
      this.renderParts();
    }
  };

  global.ARSENAL = A;
})(window);
