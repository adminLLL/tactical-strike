/* ============================================================
   weapons.js — 武器 / 装备数据表
   全局命名空间: WEAPONS
   ============================================================ */
(function (global) {
  'use strict';

  /* 伤害倍率 */
  const HIT = { head: 4.0, chest: 1.0, stomach: 1.25, arm: 0.75, leg: 0.75 };

  /* 投掷物上限（CS 规则：每类有限，总数 4） */
  const GRENADE_CAP = { he: 1, smoke: 1, flash: 2, total: 4 };

  const W = {
    /* ---------------- 手枪 ---------------- */
    glock: {
      id: 'glock', vmLayer: 'gun_polymer', name: '格洛克 17', short: '格洛克', cls: 'pistol', slot: 2,
      price: 200, damage: 26, armorPen: 0.47, rpm: 400, mag: 20, reserve: 120,
      reload: 2.2, spread: 0.55, moveMul: 1.0, recoilV: 1.15, recoilH: 0.55,
      recover: 7.0, fire: 'semi', kill: 300, shape: 'pistol', sound: 'pistol',
      desc: 'T 方默认手枪，射速快、伤害低，适合近身补枪。'
    },
    usp: {
      id: 'usp', vmLayer: 'gun_polymer', name: 'USP-S 消音版', short: 'USP-S', cls: 'pistol', slot: 2,
      price: 200, damage: 35, armorPen: 0.505, rpm: 352, mag: 12, reserve: 24,
      reload: 2.2, spread: 0.45, moveMul: 1.0, recoilV: 1.0, recoilH: 0.42,
      recover: 7.5, fire: 'semi', kill: 300, shape: 'pistol', sound: 'silenced',
      desc: 'CT 方默认手枪，消音版本，弹少但精准无声。'
    },
    deagle: {
      id: 'deagle', vmLayer: 'gun_metal', name: '沙漠之鹰', short: '沙鹰', cls: 'pistol', slot: 2,
      price: 700, damage: 54, armorPen: 0.93, rpm: 267, mag: 7, reserve: 35,
      reload: 2.2, spread: 1.1, moveMul: 0.98, recoilV: 3.4, recoilH: 1.3,
      recover: 6.0, fire: 'semi', kill: 300, shape: 'pistol', sound: 'deagle',
      desc: '一枪一个的价格，一发半血的威力。近身点射之王。'
    },
    /* ---------------- 冲锋枪 ---------------- */
    mp9: {
      id: 'mp9', vmLayer: 'gun_polymer', name: 'MP9 冲锋枪', short: 'MP9', cls: 'smg', slot: 1,
      price: 1250, damage: 26, armorPen: 0.60, rpm: 857, mag: 30, reserve: 120,
      reload: 2.1, spread: 0.85, moveMul: 1.04, recoilV: 0.85, recoilH: 0.62,
      recover: 8.5, fire: 'auto', kill: 600, shape: 'smg', sound: 'smg',
      desc: '高射速冲锋枪，机动性强，中距离泼水压制。'
    },
    /* ---------------- 步枪 ---------------- */
    ak47: {
      id: 'ak47', vmLayer: 'gun_wood', name: 'AK-47', short: 'AK', cls: 'rifle', slot: 1,
      team: 'T',                       // 仅 T 可购买
      price: 2700, damage: 36, armorPen: 0.775, rpm: 600, mag: 30, reserve: 90,
      reload: 2.4, spread: 0.62, moveMul: 0.96, recoilV: 1.75, recoilH: 0.85,
      recover: 6.5, fire: 'auto', kill: 300, shape: 'rifle', sound: 'rifle',
      desc: 'T 方主步枪，一枪头必杀；后坐力大，适合点射与压枪。'
    },
    m4: {
      id: 'm4', vmLayer: 'gun_polymer', name: 'M4A4', short: 'M4', cls: 'rifle', slot: 1,
      team: 'CT',                      // 仅 CT 可购买
      price: 3100, damage: 33, armorPen: 0.70, rpm: 666, mag: 30, reserve: 90,
      reload: 3.1, spread: 0.52, moveMul: 0.97, recoilV: 1.25, recoilH: 0.62,
      recover: 7.5, fire: 'auto', kill: 300, shape: 'rifle', sound: 'rifle',
      desc: 'CT 方主步枪，后坐力更小、精度更高，容错率大。'
    },
    galil: {
      id: 'galil', vmLayer: 'gun_metal', name: 'Galil AR', short: 'Galil', cls: 'rifle', slot: 1,
      price: 1800, damage: 30, armorPen: 0.725, rpm: 666, mag: 35, reserve: 90,
      reload: 3.0, spread: 0.68, moveMul: 0.95, recoilV: 1.7, recoilH: 0.95,
      recover: 6.2, fire: 'auto', kill: 300, shape: 'rifle', sound: 'rifle',
      desc: '廉价步枪，伤害略低但弹匣更大，适合预算有限时的主武器。'
    },
    /* ---------------- 狙击枪 ---------------- */
    awp: {
      id: 'awp', vmLayer: 'gun_wood', name: 'AWP 狙击枪', short: 'AWP', cls: 'sniper', slot: 1,
      price: 4750, damage: 115, armorPen: 0.975, rpm: 41, mag: 10, reserve: 30,
      reload: 3.7, spread: 2.2, moveMul: 0.72, recoilV: 5.0, recoilH: 0.8,
      recover: 5.0, fire: 'semi', kill: 100, scope: { fov: 26, zoom: 2.4 },
      shape: 'sniper', sound: 'sniper',
      desc: '一枪一个。开枪后需拉栓，无法连射，注意保持距离。'
    },
    /* ---------------- 重武器 ---------------- */
    xm1014: {
      id: 'xm1014', vmLayer: 'gun_wood', name: 'XM1014 霰弹枪', short: '霰弹枪', cls: 'heavy', slot: 1,
      price: 2000, damage: 26, pellets: 8, armorPen: 0.62, rpm: 171, mag: 7, reserve: 32,
      reload: 3.4, spread: 3.2, moveMul: 0.95, recoilV: 3.2, recoilH: 1.1,
      recover: 5.0, fire: 'semi', kill: 300, shape: 'shotgun', sound: 'shotgun',
      desc: '近距离毁灭级武器，一发可击倒多人，对霰弹散布敏感。'
    },
    m249: {
      id: 'm249', vmLayer: 'gun_metal', name: 'M249 机枪', short: 'M249', cls: 'heavy', slot: 1,
      price: 5200, damage: 32, armorPen: 0.80, rpm: 750, mag: 100, reserve: 200,
      reload: 5.7, spread: 1.4, moveMul: 0.90, recoilV: 1.3, recoilH: 1.0,
      recover: 6.0, fire: 'auto', kill: 300, shape: 'lmg', sound: 'lmg',
      desc: '100 发弹匣的压制武器，弹道扩散严重，需要长距离火力网。'
    },
    /* ---------------- 近战 ---------------- */
    knife: {
      id: 'knife', name: '战术匕首', short: '刀', cls: 'melee', slot: 3,
      price: 0, damage: 42, armorPen: 0.85, rpm: 90, mag: 0, reserve: 0,
      reload: 0, spread: 0, moveMul: 1.08, recoilV: 0.3, recoilH: 0.2,
      recover: 10, fire: 'semi', kill: 1500, shape: 'knife', sound: 'knife',
      desc: '无声的近战武器，背刺造成致命伤害。'
    },
    /* ---------------- 特殊装备（C4） ----------------
     * C4 不是"买"来的，而是每回合发给一名 T。
     * 它占一个武器槽（7），必须拿在手上才能安放；
     * 拿在手上时不能开火（canFire 直接拦掉）。 */
    c4: {
      id: 'c4', name: 'C4 炸弹', short: 'C4', cls: 'bomb', slot: 7,
      price: 0, damage: 0, armorPen: 0, rpm: 60, mag: 0, reserve: 0,
      reload: 0, spread: 0, moveMul: 1.0, recoilV: 0, recoilH: 0,
      recover: 8, fire: 'semi', kill: 0, shape: 'c4', sound: 'he',
      desc: '按 7 拿出 C4，站在包点按住 E 安放。安放后 40 秒引爆。'
    },
    /* ---------------- 投掷物 ---------------- */
    he: {
      id: 'he', name: '高爆手雷', short: 'HE', cls: 'grenade', slot: 4,
      price: 300, damage: 98, armorPen: 0.5, radius: 7.5, fuse: 2.6,
      shape: 'grenade', sound: 'he', desc: '延时 2.6 秒爆炸，最大伤害 98，范围 7.5 米。'
    },
    smoke: {
      id: 'smoke', name: '烟雾弹', short: '烟', cls: 'grenade', slot: 5,
      price: 300, damage: 0, radius: 6.5, fuse: 1.6, duration: 16,
      shape: 'grenade', sound: 'smoke', desc: '释放持续 16 秒的烟幕，完全阻断视线。'
    },
    flash: {
      id: 'flash', name: '闪光弹', short: '闪', cls: 'grenade', slot: 6,
      price: 200, damage: 0, radius: 12, fuse: 1.5, duration: 1.6,
      shape: 'grenade', sound: 'flash', desc: '致盲敌人，正面命中几乎全白。'
    }
  };

  /* ---------------- 装备 ---------------- */
  const GEAR = {
    kevlar: { id: 'kevlar', name: '防弹衣', price: 650, armor: 100, helmet: false, desc: '提供 100 点护甲，减伤但无法保护头部。' },
    kevlar_helmet: { id: 'kevlar_helmet', name: '防弹衣+头盔', price: 1000, armor: 100, helmet: true, desc: '100 点护甲并保护头部，全方位减伤。' },
    defuse: { id: 'defuse', name: '拆弹器', price: 400, defuse: true, team: 'CT', desc: '拆弹时间从 10 秒缩短至 5 秒（仅 CT 可购买）。' },
    ammo: { id: 'ammo', name: '弹药补给', price: 100, desc: '为所有武器补充弹药。' }
  };

  /* ---------------- 购买分类 ---------------- */
  const CATEGORIES = [
    {
      id: 'pistol', name: '手枪', items: [
        { id: 'glock', price: 200, name: '格洛克 17', desc: 'T 方默认手枪，射速快、伤害低，适合近身补枪。' },
        { id: 'usp', price: 200, name: 'USP-S 消音版', desc: 'CT 方默认手枪，消音版本，弹少但精准无声。' },
        { id: 'deagle', price: 700, name: '沙漠之鹰', desc: '一发半血的威力，近身点射之王。' }
      ]
    },
    {
      id: 'smg', name: '冲锋枪', items: [
        { id: 'mp9', price: 1250, name: 'MP9 冲锋枪', desc: '高射速冲锋枪，机动性强，中距离泼水压制。' }
      ]
    },
    {
      id: 'rifle', name: '步枪', items: [
        { id: 'galil', price: 1800, name: 'Galil AR', desc: '廉价步枪，弹匣更大，预算有限时的主武器。' },
        { id: 'ak47', price: 2700, name: 'AK-47', team: 'T', desc: 'T 方主步枪，一枪头必杀，后坐力大。' },
        { id: 'm4', price: 3100, name: 'M4A4', team: 'CT', desc: 'CT 方主步枪，后坐力小、精度高、容错大。' }
      ]
    },
    {
      id: 'sniper', name: '狙击枪', items: [
        { id: 'awp', price: 4750, name: 'AWP 狙击枪', desc: '一枪一个，开枪后需拉栓。' }
      ]
    },
    {
      id: 'heavy', name: '重型武器', items: [
        { id: 'xm1014', price: 2000, name: 'XM1014 霰弹枪', desc: '近距离毁灭级武器。' },
        { id: 'm249', price: 5200, name: 'M249 机枪', desc: '100 发弹匣的压制武器。' }
      ]
    },
    {
      id: 'gear', name: '装备', items: [
        { id: 'kevlar', price: 650, name: '防弹衣', desc: '100 点护甲。' },
        { id: 'kevlar_helmet', price: 1000, name: '防弹衣+头盔', desc: '100 点护甲并保护头部。' },
        { id: 'defuse', price: 400, name: '拆弹器', team: 'CT', desc: '拆弹时间 10 秒 → 5 秒（仅 CT）。' }
      ]
    },
    {
      id: 'grenade', name: '投掷物', items: [
        { id: 'he', price: 300, name: '高爆手雷', desc: '最大伤害 98，范围 7.5 米。' },
        { id: 'smoke', price: 300, name: '烟雾弹', desc: '持续 16 秒的烟幕，阻断视线。' },
        { id: 'flash', price: 200, name: '闪光弹', desc: '致盲敌人，正面命中几乎全白。' }
      ]
    }
  ];

  /* 分类顺序：手枪 / 冲锋枪 / 步枪 / 狙击枪 / 重型 / 装备 / 投掷物
   * （数字键现在只切武器，不再在购买阶段"快速购买"，
   *   所以菜单分类编号不会被误当作购买键 —— 不会再出现"想买手雷却买了 AWP"） */
  global.WEAPONS = {
    ALL: W,
    GEAR: GEAR,
    CATEGORIES: CATEGORIES,
    GRENADE_CAP: GRENADE_CAP,
    HIT: HIT,
    get: function (id) { return W[id] || null; },
    gear: function (id) { return GEAR[id] || null; },
    /** 射击间隔（秒） */
    interval: function (w) { return 60 / w.rpm; },
    /** 单发伤害（含部位倍率与护甲） */
    damage: function (w, part, hasArmor, helmet) {
      let mult = HIT[part] !== undefined ? HIT[part] : 1.0;
      let dmg = w.damage * mult;
      if (hasArmor) {
        // 有护甲：按穿透率减伤
        dmg = dmg * (w.armorPen !== undefined ? w.armorPen : 0.7);
        if (part === 'head' && !helmet) dmg *= 1.25;   // 无头盔时头部额外吃伤害
      }
      return Math.max(1, Math.round(dmg));
    },
    /** 击杀奖励 */
    killReward: function (w) { return w.kill || 300; }
  };

  global.WEAPONS = WEAPONS;
})(window);
