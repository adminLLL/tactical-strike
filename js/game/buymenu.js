/* ============================================================
   buymenu.js — 购买菜单（CS 风格分类 + 快捷购买）
   全局命名空间: BUYMENU
   ============================================================ */
(function (global) {
  'use strict';

  const B = {
    open: false,
    category: 'rifle',
    entity: null,
    match: null,
    el: {},
    // 两级数字快捷键：'idle' 等待选分类 → 'cat' 等待选物品
    keyState: 'idle',
    keyCat: 0,

    /** 触屏模式：菜单里的「按 N 购买」这类键盘提示要换成点击说法 */
    mobile() {
      try { return !!(global.App && App.mobile); } catch (err) { return false; }
    },

    init() {
      this.el.root = document.getElementById('buy-menu');
      this.el.cats = document.getElementById('buy-cats');
      this.el.items = document.getElementById('buy-items');
      this.el.money = document.getElementById('buy-money');
      this.el.time = document.getElementById('buy-time');
      this.el.hint = document.getElementById('buy-hint');
      this.renderCats();
      // 手机端没有 B / ESC，必须有一个能点的关闭入口
      // （触屏模式下开菜单时虚拟按键整层隐藏，关闭只能靠这里）
      const closeBtn = document.getElementById('buy-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          if (global.App && App.closeBuyMenu) App.closeBuyMenu();
          else this.hide();
        });
      }
    },

    setContext(entity, match) { this.entity = entity; this.match = match; },

    /** 可支配金额（团队竞技下无限） */
    moneyOf(e) {
      if (!e) return 0;
      return (this.match && this.match.moneyOf) ? this.match.moneyOf(e) : e.money;
    },

    canBuy() {
      if (!this.entity || !this.match) return false;
      // 阵亡状态一律不能购买（团队竞技购枪时间无限，但死了就是死了）
      if (this.entity.alive === false) return false;
      // 比赛已结束不能购买
      if (this.match.phase === 'over') return false;
      // 团队竞技：购枪时间无限，随时可购买
      if (this.match.mode === 'tdm') return true;
      const p = this.match.phase;
      return p === 'freeze' || p === 'warmup';
    },

    show() {
      if (!this.canBuy()) {
        if (this.entity && this.match) {
          if (this.entity.alive === false) {
            if (global.Audio) Audio.play('ui');
            HUD.banner('无法购买', '阵亡中，复活后才能购买装备', '#ff9f6b', 2.0);
          } else if (this.match.phase === 'live') {
            if (global.Audio) Audio.play('ui');
            HUD.banner('购买时间已结束', '只能在前 15 秒的购买阶段购买装备', '#ff9f6b', 2.2);
          }
        }
        return false;
      }
      this.open = true;
      this.keyState = 'idle';
      this.el.root.classList.remove('hidden');
      this.render();
      return true;
    },
    hide() {
      this.open = false;
      this.keyState = 'idle';
      this.el.root.classList.add('hidden');
    },
    toggle() {
      if (this.open) { this.hide(); return false; }
      return this.show();
    },

    renderCats() {
      const frag = document.createDocumentFragment();
      WEAPONS.CATEGORIES.forEach((c, i) => {
        const d = document.createElement('div');
        d.className = 'cat' + (c.id === B.category ? ' on' : '');
        d.innerHTML = '<b>' + (i + 1) + '</b>' + c.name;
        d.dataset.cat = c.id;
        d.dataset.idx = i;
        d.addEventListener('click', () => {
          B.category = c.id;
          B.keyCat = i;
          B.keyState = 'cat';       // 点分类后可直接按数字选物品
          B.render();
          if (global.Audio) Audio.play('ui');
        });
        frag.appendChild(d);
      });
      this.el.cats.innerHTML = '';
      this.el.cats.appendChild(frag);
    },

    render() {
      if (!this.el.items) return;
      const e = this.entity;
      if (e) this.el.money.textContent = (this.match && this.match.moneyDisplay) ? this.match.moneyDisplay(e) : e.money;
      if (this.el.hint) {
        if (this._lastSwap) {
          // 明确告诉玩家「刚买的东西替换了手里的枪」，不再静默丢失
          this.el.hint.innerHTML = '已购买 <b>' + this._lastSwap.to + '</b> · 替换了 ' +
            this._lastSwap.from + '（主武器返还 30%）';
          this.el.hint.className = 'buy-hint active';
        } else if (this.keyState === 'cat') {
          const cat = WEAPONS.CATEGORIES[this.keyCat];
          this.el.hint.innerHTML = '已选 <b>' + cat.name + '</b> → 再按数字键选物品（1-' + cat.items.length + '）';
          this.el.hint.className = 'buy-hint active';
        } else {
          this.el.hint.innerHTML = B.mobile()
            ? '点下面的分类切页，点装备直接买'
            : ('按 <b>1-' + WEAPONS.CATEGORIES.length + '</b> 选分类，再按数字键买');
          this.el.hint.className = 'buy-hint';
        }
      }
      if (this.el.time && this.match) {
        if (this.match.mode === 'tdm') {
          this.el.time.textContent = '∞';
          this.el.time.style.color = '#8fd6a6';
        } else {
          const left = Math.max(0, Math.ceil(this.match.phaseTimer));
          this.el.time.textContent = this.match.phase === 'warmup' ? '练习' : (left + 's');
          this.el.time.style.color = left <= 5 ? '#ff6b6b' : '#f0a04a';
        }
      }
      const cat = WEAPONS.CATEGORIES.find(c => c.id === B.category) || WEAPONS.CATEGORIES[0];
      const frag = document.createDocumentFragment();
      cat.items.forEach((item, i) => {
        const owned = B.owns(item.id);
        // 阵营专属（AK 仅 T / M4 仅 CT / 拆弹器仅 CT）：不是自己阵营的直接锁住
        const locked = !!(item.team && e && item.team !== e.team);
        const poor = e && this.moneyOf(e) < item.price;
        const div = document.createElement('div');
        div.className = 'buy-item' + ((poor || locked) ? ' poor' : '') + (locked ? ' locked' : '');
        div.title = locked
          ? (item.team === 'T' ? '仅 T 方可以购买' : '仅 CT 方可以购买')
          : poor ? '金钱不足（需要 $' + item.price + '）' : '点击购买';
        div.innerHTML =
          '<div class="bi-name">' + item.name +
          (locked ? ' <span class="bi-team">仅 ' + item.team + '</span>' : '') +
          (owned ? ' <span style="color:#8fd6a6">· 已装备</span>' : '') + '</div>' +
          '<div class="bi-price">$' + item.price + '</div>' +
          '<div class="bi-desc">' + item.desc + '</div>' +
          '<div class="bi-bar"><i style="width:' + Math.min(100, item.price / 5200 * 100) + '%"></i></div>' +
          '<div class="bi-key">' + (B.mobile() ? '点击购买' : ('按 ' + (i + 1) + ' 购买')) + '</div>';
        if (!poor && !locked) div.addEventListener('click', () => B.buy(item.id));
        frag.appendChild(div);
      });
      this.el.items.innerHTML = '';
      this.el.items.appendChild(frag);
    },

    /** 手雷还能不能再拿一颗（每类有上限，总数 4） */
    canCarryMoreGrenade(id) {
      const e = this.entity;
      if (!e) return false;
      const cap = (WEAPONS.GRENADE_CAP && WEAPONS.GRENADE_CAP[id]) || 1;
      if ((e.grenades[id] || 0) >= cap) return false;
      const total = (e.grenades.he || 0) + (e.grenades.smoke || 0) + (e.grenades.flash || 0);
      const maxTotal = (WEAPONS.GRENADE_CAP && WEAPONS.GRENADE_CAP.total) || 4;
      return total < maxTotal;
    },

    owns(id) {
      const e = this.entity;
      if (!e) return false;
      const w = WEAPONS.get(id);
      if (!w) {
        const g = WEAPONS.gear(id);
        if (!g) return false;
        if (g.armor && e.armor > 0) return true;
        if (g.defuse && e.hasDefuse) return true;
        return false;
      }
      if (w.cls === 'grenade') {
        const cap = (WEAPONS.GRENADE_CAP && WEAPONS.GRENADE_CAP[w.id]) || 1;
        return (e.grenades[w.id] || 0) >= cap;      // 到上限才算"买满"
      }
      for (const k in e.weapons) if (e.weapons[k].id === id) return true;
      return false;
    },

    /**
     * 冻结时间的数字键快速购买（CS 风格）
     * 1 主武器 / 2 手枪 / 3 装备 / 4 手雷 / 5 拆弹器 / 6 投掷物
     */
    quickBuySlot(n) {
      const e = this.entity;
      if (!e || !this.canBuy()) return false;
      const team = e.team;
      let bought = false;
      switch (n) {
        case 1: {
          // 主武器：按预算从高到低挑（AK 仅 T / M4 仅 CT，不能互相顶）
          const list = team === 'CT'
            ? ['m4', 'galil', 'mp9']
            : ['ak47', 'galil', 'mp9'];
          for (const id of list) {
            const w = WEAPONS.get(id);
            if (w && this.moneyOf(e) >= w.price) { bought = this.buy(id); break; }
          }
          break;
        }
        case 2: {
          const list = team === 'CT' ? ['usp', 'deagle'] : ['glock', 'deagle'];
          for (const id of list) {
            const w = WEAPONS.get(id);
            if (w && this.moneyOf(e) >= w.price) { bought = this.buy(id); break; }
          }
          break;
        }
        case 3: {
          // 装备：优先防弹衣+头盔
          if (!e.helmet && this.moneyOf(e) >= WEAPONS.gear('kevlar_helmet').price) bought = this.buy('kevlar_helmet');
          else if (e.armor <= 0 && this.moneyOf(e) >= WEAPONS.gear('kevlar').price) bought = this.buy('kevlar');
          else if (team === 'CT' && !e.hasDefuse && this.moneyOf(e) >= WEAPONS.gear('defuse').price) bought = this.buy('defuse');
          break;
        }
        case 4:
          if (this.canCarryMoreGrenade('he') && this.moneyOf(e) >= WEAPONS.get('he').price) bought = this.buy('he');
          if (this.canCarryMoreGrenade('smoke') && this.moneyOf(e) >= WEAPONS.get('smoke').price) bought = this.buy('smoke');
          break;
        case 5:
          if (team === 'CT' && !e.hasDefuse && this.moneyOf(e) >= WEAPONS.gear('defuse').price) bought = this.buy('defuse');
          break;
        case 6:
          if (this.canCarryMoreGrenade('flash') && this.moneyOf(e) >= WEAPONS.get('flash').price) bought = this.buy('flash');
          break;
      }
      if (bought && global.Audio) Audio.play('buy');
      return bought;
    },

    /**
     * 两级数字快捷键：B → 1（选分类）→ 1（选物品购买）
     * @param n 数字键 1..9
     */
    handleHotkey(n) {
      const cats = WEAPONS.CATEGORIES;
      if (this.keyState === 'idle') {
        // 第一级：选分类
        if (n < 1 || n > cats.length) return false;
        this.keyCat = n - 1;
        this.category = cats[n - 1].id;
        this.keyState = 'cat';
        this.render();
        if (global.Audio) Audio.play('ui');
        return true;
      }
      // 第二级：选物品
      const cat = cats[this.keyCat];
      if (n >= 1 && n <= cat.items.length) {
        const item = cat.items[n - 1];
        this.keyState = 'idle';
        this.buy(item.id);
        return true;
      }
      // 数字超出该分类物品数 → 视为切换分类
      if (n >= 1 && n <= cats.length) {
        this.keyCat = n - 1;
        this.category = cats[n - 1].id;
        this.keyState = 'cat';
        this.render();
        if (global.Audio) Audio.play('ui');
        return true;
      }
      this.keyState = 'idle';
      this.render();
      return false;
    },

    /** 分类内数字快捷键（单级，保留兼容） */
    quickBuy(index) {
      const cat = WEAPONS.CATEGORIES.find(c => c.id === B.category) || WEAPONS.CATEGORIES[0];
      const item = cat.items[index];
      if (item) this.buy(item.id);
    },

    /** 重置两级快捷键状态 */
    resetKeys() { this.keyState = 'idle'; },

    buy(id) {
      const e = this.entity;
      if (!e || !this.canBuy()) return false;
      const w = WEAPONS.get(id);
      if (w) {
        // 阵营专属装备：AK 只有 T、M4 只有 CT（拆弹器同理，见下方 gear 分支）
        if (w.team && w.team !== e.team) { this.rejectTeam(w.team); return false; }
        // ⚠️ 手雷上限必须在扣钱**之前**判断，否则会白扣钱还买不到
        if (w.cls === 'grenade' && !this.canCarryMoreGrenade(w.id)) return false;
        // 用 match.spendMoney / moneyOf：团队竞技下是无限金钱，不该真的扣钱
        if (!this.match || !this.match.spendMoney(e, w.price)) return false;
        if (w.cls === 'grenade') {
          e.grenades[w.id] = (e.grenades[w.id] || 0) + 1;
          if (!e.weapons[w.slot]) e.weapons[w.slot] = { id: w.id, ammo: 0, reserve: 0 };
        } else {
          const slot = w.slot;
          const old = e.weapons[slot];
          this._lastSwap = null;
          if (old && old.id !== w.id) {
            // 换枪：丢弃旧枪（主武器返还 30%）
            const ow = WEAPONS.get(old.id);
            this._lastSwap = { from: ow ? ow.name : old.id, to: w.name };
            if (ow && slot === 1 && this.match) {
              this.match.addMoney(e, Math.floor(ow.price * 0.3));
            }
          }
          e.weapons[slot] = { id: w.id, ammo: w.mag, reserve: w.reserve, mods: global.MODS ? MODS.getLoadout(w.id) : null };
          // 刚买的枪按"实际容量"给满（改装过就是派生弹匣容量）
          if (this.match && this.match.fillAmmo) this.match.fillAmmo(e);
          e.slot = slot;
          e.reloading = 0;
          e.deployTimer = 0.35;
          e.fireTimer = 0.35;
        }
      } else {
        const g = WEAPONS.gear(id);
        if (!g) return false;
        if (g.team && g.team !== e.team) { this.rejectTeam(g.team); return false; }
        if (!this.match || !this.match.spendMoney(e, g.price)) return false;
        if (g.armor) { e.armor = g.armor; e.helmet = !!g.helmet; }
        if (g.defuse) e.hasDefuse = true;
      }
      this.render();
      if (global.Audio) Audio.play('buy');
      return true;
    },

    /** 阵营不符时给一句明确提示，而不是"点了没反应" */
    rejectTeam(team) {
      if (global.Audio) Audio.play('ui');
      if (global.HUD) {
        HUD.banner('无法购买',
          team === 'T' ? '这件装备只有 T 方可以购买' : '这件装备只有 CT 方可以购买',
          '#ff9f6b', 2.0);
      }
    }
  };

  global.BUYMENU = B;
})(window);
