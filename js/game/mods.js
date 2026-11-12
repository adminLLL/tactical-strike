/* ============================================================
   mods.js — 枪械改装（仓库）数据层
   ------------------------------------------------------------
   6 个改装位，每个位 = 1 个默认件 + 4 个改件。
   改件以「倍率」形式影响武器属性：伤害 / 射速 / 后坐力 /
   散布 / 移动速度 / 弹匣容量 / 换弹 / 破甲 / 枪声。
   本模块不依赖 DOM，可在无头测试里直接跑。
   全局命名空间: MODS
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------------- 改装位 ---------------- */
  const SLOTS = [
    { id: 'barrel',   name: '枪管',   short: '枪管', desc: '影响伤害、后坐力、射速与枪声' },
    { id: 'foregrip', name: '前握把', short: '前握', desc: '影响后坐力、散布与拔枪速度', cls: ['smg', 'rifle', 'sniper', 'heavy'] },
    { id: 'optic',    name: '瞄准镜', short: '瞄具', desc: '影响散布、伤害与开镜视野', cls: ['smg', 'rifle', 'sniper', 'heavy'] },
    { id: 'magazine', name: '弹匣',   short: '弹匣', desc: '影响弹匣容量、换弹与破甲' },
    { id: 'stock',    name: '枪托',   short: '枪托', desc: '影响后坐力与移动速度', cls: ['rifle', 'sniper', 'heavy'] },
    { id: 'rearGrip', name: '后握把', short: '后握', desc: '影响后坐力、拔枪与连射稳定性' }
  ];

  /* ---------------- 改件表 ---------------- */
  const PARTS = {
    barrel: [
      { id: 'barrel_std',      name: '普通枪管',   def: true, desc: '原厂枪管，不增不减。', mul: {} },
      { id: 'barrel_long',     name: '加长枪管',   desc: '伤害 +18% · 后坐力 +25% · 射速 -12%', mul: { damage: 1.18, recoilV: 1.25, recoilH: 1.25, rpm: 0.88, spread: 1.06 } },
      { id: 'barrel_short',    name: '缩短枪管',   desc: '射速 +15% · 后坐力 +20% · 伤害 -12%', mul: { rpm: 1.15, recoilV: 1.20, recoilH: 1.20, damage: 0.88, spread: 0.92 } },
      { id: 'barrel_flash',    name: '消焰器',     desc: '后坐力 -22% · 枪声 +15%', mul: { recoilV: 0.78, recoilH: 0.78, soundMul: 1.15 } },
      { id: 'barrel_silencer', name: '消音器',     desc: '伤害 -10% · 枪声 -70% · 后坐力 -8%', mul: { damage: 0.90, soundMul: 0.30, recoilV: 0.92, recoilH: 0.92 } }
    ],
    foregrip: [
      { id: 'grip_std',      name: '标准护木',   def: true, desc: '原厂护木，不增不减。', mul: {} },
      { id: 'grip_vert',     name: '垂直前握把', desc: '后坐力 -18% · 移速 -3%', mul: { recoilV: 0.82, recoilH: 0.82, moveMul: 0.97 } },
      { id: 'grip_angled',   name: '斜角前握把', desc: '拔枪 -20% · 散布 -8%', mul: { deploy: 0.80, spread: 0.92 } },
      { id: 'grip_laser',    name: '激光指示器', desc: '移速 +4% · 后坐力 +4%', mul: { moveMul: 1.04, recoilV: 1.04 } },
      { id: 'grip_bipod',    name: '两脚架',     desc: '后坐力 -30% · 移速 -8%', mul: { recoilV: 0.70, recoilH: 0.70, moveMul: 0.92 } }
    ],
    optic: [
      { id: 'optic_std',   name: '标准机械瞄具', def: true, desc: '原厂机械瞄具，不增不减。', mul: {} },
      { id: 'optic_red',   name: '红点镜',     desc: '散布 -12% · 开镜视野更好', mul: { spread: 0.88 } },
      { id: 'optic_holo',  name: '全息镜',     desc: '散布 -18% · 移速 -2%', mul: { spread: 0.82, moveMul: 0.98 } },
      { id: 'optic_x2',    name: '2 倍镜',     desc: '伤害 +8% · 射速 -8%', mul: { damage: 1.08, rpm: 0.92 } },
      { id: 'optic_x4',    name: '4 倍镜',     desc: '伤害 +15% · 射速 -14% · 移速 -4%', mul: { damage: 1.15, rpm: 0.86, moveMul: 0.96 } }
    ],
    magazine: [
      { id: 'mag_std',   name: '标准弹匣',   def: true, desc: '原厂弹匣，不增不减。', mul: {} },
      { id: 'mag_ext',   name: '扩容弹匣',   desc: '弹匣容量 +50% · 换弹 +15%', mul: { mag: 1.5, reload: 1.15 } },
      { id: 'mag_quick', name: '快速弹匣',   desc: '换弹 -25% · 容量 -20%', mul: { reload: 0.75, mag: 0.8 } },
      { id: 'mag_ap',    name: '穿甲弹匣',   desc: '破甲 +25% · 伤害 -8%', mul: { armorPen: 1.25, damage: 0.92 } },
      { id: 'mag_sub',   name: '亚音速弹匣', desc: '射速 -10% · 枪声 -35%', mul: { rpm: 0.9, soundMul: 0.65 } }
    ],
    stock: [
      { id: 'stock_std',    name: '标准枪托',   def: true, desc: '原厂枪托，不增不减。', mul: {} },
      { id: 'stock_tac',    name: '战术枪托',   desc: '后坐力 -14% · 移速 +6%', mul: { recoilV: 0.86, recoilH: 0.86, moveMul: 1.06 } },
      { id: 'stock_buffer', name: '缓冲枪托',   desc: '后坐力 -24% · 移速 -4%', mul: { recoilV: 0.76, recoilH: 0.76, moveMul: 0.96 } },
      { id: 'stock_fold',   name: '折叠枪托',   desc: '移速 +12% · 后坐力 +10%', mul: { moveMul: 1.12, recoilV: 1.10, recoilH: 1.10 } },
      { id: 'stock_none',   name: '无托枪身',   desc: '移速 +16% · 后坐力 +18% · 散布 -10%', mul: { moveMul: 1.16, recoilV: 1.18, recoilH: 1.18, spread: 0.90 } }
    ],
    rearGrip: [
      { id: 'rear_std',   name: '标准握把',     def: true, desc: '原厂握把，不增不减。', mul: {} },
      { id: 'rear_ergo',  name: '人体工学握把', desc: '后坐力 -12% · 换弹 +6%', mul: { recoilV: 0.88, recoilH: 0.88, reload: 1.06 } },
      { id: 'rear_tac',   name: '战术握把',     desc: '拔枪 -30% · 散布 -6%', mul: { deploy: 0.70, spread: 0.94 } },
      { id: 'rear_grip',  name: '防滑握把',     desc: '移速 +3% · 后坐力 +6%', mul: { moveMul: 1.03, recoilV: 1.06 } },
      { id: 'rear_light', name: '轻量握把',     desc: '后坐力 -8% · 移速 +2%', mul: { recoilV: 0.92, recoilH: 0.92, moveMul: 1.02 } }
    ]
  };

  /* ---------------- 属性面板定义 ---------------- */
  const STAT_ROWS = [
    { key: 'damage',   name: '伤害',     fmt: v => v.toFixed(1),          better: 'up',   note: '单发伤害' },
    { key: 'rpm',      name: '射速',     fmt: v => String(Math.round(v)), better: 'up',   note: '每分钟发射数' },
    { key: 'recoilV',  name: '垂直后坐力', fmt: v => v.toFixed(2),          better: 'down', note: '越低越稳' },
    { key: 'recoilH',  name: '水平后坐力', fmt: v => v.toFixed(2),          better: 'down' },
    { key: 'spread',   name: '散布',     fmt: v => v.toFixed(2),          better: 'down', note: '越低越准' },
    { key: 'moveMul',  name: '移动速度', fmt: v => (v * 100).toFixed(0) + '%', better: 'up' },
    { key: 'mag',      name: '弹匣容量', fmt: v => String(Math.round(v)), better: 'up' },
    { key: 'reload',   name: '换弹时间', fmt: v => v.toFixed(2) + 's',    better: 'down' },
    { key: 'armorPen', name: '破甲率',   fmt: v => (v * 100).toFixed(0) + '%', better: 'up' },
    { key: 'soundMul', name: '枪声',     fmt: v => (v * 100).toFixed(0) + '%', better: 'down' }
  ];

  /* ---------------- 查询 ---------------- */
  function slotOf(id) {
    for (const s of SLOTS) if (s.id === id) return s;
    return null;
  }
  function partsOf(slotId) {
    return PARTS[slotId] || [];
  }
  function getPart(slotId, partId) {
    for (const p of partsOf(slotId)) if (p.id === partId) return p;
    return null;
  }
  function defaultPart(slotId) {
    const list = partsOf(slotId);
    for (const p of list) if (p.def) return p;
    return list[0] || null;
  }
  /** 该改装位是否适用于这把枪（按武器分类 cls） */
  function slotApplies(slotId, weapon) {
    const s = slotOf(slotId);
    if (!s) return false;
    if (!s.cls) return true;
    if (!weapon) return true;
    return s.cls.indexOf(weapon.cls) >= 0;
  }

  /* ---------------- 属性派生 ---------------- */
  function baseDeploy(w) {
    if (w.deploy !== undefined) return w.deploy;
    return w.cls === 'sniper' ? 0.85 : 0.45;
  }

  /**
   * 把改装倍率套到基础武器上，派生出一把「改装枪」
   * @param base  WEAPONS.get() 得到的原始武器
   * @param loadout { slotId: partId }
   */
  function applyMods(base, loadout) {
    if (!base) return null;
    const out = Object.assign({}, base);
    const mul = {};
    let count = 0;
    for (const s of SLOTS) {
      const pid = loadout && loadout[s.id];
      if (!pid) continue;
      const part = getPart(s.id, pid);
      if (!part) continue;
      count++;
      for (const k in part.mul) mul[k] = (mul[k] || 1) * part.mul[k];
    }
    out.mods = Object.assign({}, loadout || {});
    out.modCount = count;
    for (const k in mul) {
      switch (k) {
        case 'mag':
          out.mag = Math.max(1, Math.round(base.mag * mul[k]));
          break;
        case 'armorPen':
          out.armorPen = Math.min(1, (base.armorPen !== undefined ? base.armorPen : 0.7) * mul[k]);
          break;
        case 'reload':
          out.reload = +(base.reload * mul[k]).toFixed(2);
          break;
        case 'deploy':
          out.deploy = +(baseDeploy(base) * mul[k]).toFixed(3);
          break;
        case 'soundMul':
          out.soundMul = +((base.soundMul !== undefined ? base.soundMul : 1) * mul[k]).toFixed(3);
          break;
        case 'moveMul':
          out.moveMul = +(base.moveMul * mul[k]).toFixed(4);
          break;
        case 'rpm':
          out.rpm = Math.max(30, Math.round(base.rpm * mul[k]));
          break;
        case 'damage':
          out.damage = +(base.damage * mul[k]).toFixed(1);
          break;
        default:
          out[k] = +(base[k] * mul[k]).toFixed(3);   // recoilV / recoilH / spread / sound
      }
    }
    if (out.soundMul === undefined) out.soundMul = 1;
    if (out.spread === undefined) out.spread = 0.5;
    if (out.armorPen === undefined) out.armorPen = 0.7;
    out.hasMods = count > 0;
    return out;
  }

  /** 汇总某把枪的全部改装倍率（用于界面展示） */
  function modSummary(loadout) {
    const mul = {};
    const used = [];
    for (const s of SLOTS) {
      const pid = loadout && loadout[s.id];
      if (!pid) continue;
      const part = getPart(s.id, pid);
      if (!part) continue;
      used.push({ slot: s, part });
      for (const k in part.mul) mul[k] = (mul[k] || 1) * part.mul[k];
    }
    return { mul, used };
  }

  /* ---------------- 改装配置存储 ---------------- */
  const KEY = 'ts_fps_loadouts';
  let loadouts = {};

  function load() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(KEY);
      if (raw) loadouts = JSON.parse(raw) || {};
    } catch (e) { loadouts = {}; }
  }
  function save() {
    try {
      if (global.localStorage) global.localStorage.setItem(KEY, JSON.stringify(loadouts));
    } catch (e) { /* ignore */ }
  }
  function getLoadout(weaponId) {
    return Object.assign({}, loadouts[weaponId] || {});
  }
  function setPart(weaponId, slotId, partId) {
    if (!weaponId || !slotOf(slotId)) return false;
    const l = Object.assign({}, loadouts[weaponId] || {});
    if (!partId || partId === defaultPart(slotId).id) delete l[slotId];
    else l[slotId] = partId;
    loadouts[weaponId] = l;
    save();
    return true;
  }
  function resetLoadout(weaponId) {
    delete loadouts[weaponId];
    save();
  }
  function allLoadouts() {
    return loadouts;
  }

  /* ============================================================
     枪械剪影（SVG）—— 仓库界面与击杀信息卡共用
     返回 { svg, anchors }，anchors 是 6 个安装点在 SVG 坐标系里的位置
     ============================================================ */
  const SHAPE_SCALE = { pistol: 0.60, smg: 0.76, rifle: 1.0, sniper: 1.14, shotgun: 0.95, lmg: 1.05, knife: 0.5, grenade: 0.4 };
  const SHAPE_STOCK = { pistol: false, smg: true, rifle: true, sniper: true, shotgun: true, lmg: true };

  const COL = {
    body: '#39414a', bodyDark: '#2a3038', line: '#171b20',
    metal: '#5a6470', metalDark: '#3f474f', poly: '#2e343b',
    accent: '#46c8b8', accentDim: '#2c6f68'
  };

  /**
   * @param shape  'rifle' | 'smg' | 'pistol' | 'sniper' | 'shotgun' | 'lmg'
   * @param mods   { slotId: partId }
   * @param opts   { simple:boolean 纯色剪影, w:number 输出宽度 }
   */
  function gunLayout(shape, mods, opts) {
    opts = opts || {};
    const simple = !!opts.simple;
    const m = mods || {};
    const sc = SHAPE_SCALE[shape] || 1;
    const hasStock = SHAPE_STOCK[shape] !== false;
    const isPistol = shape === 'pistol';

    // ---- 基础几何（未改装）----
    const G = {
      bodyL: 96, bodyR: 208, bodyT: 40, bodyB: 76,
      railT: 34, barrelT: 52, barrelB: 61,
      magX: 150, magW: 20, magTop: 76, magH: 40,
      gripX: 182, gripW: 16, gripTop: 76, gripH: 34,
      foreX: 104, foreW: 13,
      stockL: 208, stockLen: 62,
      opticX: 148
    };

    // ---- 枪管改装 ----
    const barrelPart = getPart('barrel', m.barrel) || defaultPart('barrel');
    let muzzleL = 30;                 // 枪口 x
    let muzzle = null;                // 枪口装置
    if (barrelPart.id === 'barrel_long') muzzleL = 8;
    else if (barrelPart.id === 'barrel_short') muzzleL = 44;
    else if (barrelPart.id === 'barrel_flash') { muzzleL = 24; muzzle = 'flash'; }
    else if (barrelPart.id === 'barrel_silencer') { muzzleL = 18; muzzle = 'silencer'; }

    // ---- 弹匣改装 ----
    const magPart = getPart('magazine', m.magazine) || defaultPart('magazine');
    let magH = G.magH;
    if (magPart.id === 'mag_ext') magH = G.magH * 1.45;
    else if (magPart.id === 'mag_quick') magH = G.magH * 0.78;

    // ---- 枪托改装 ----
    const stockPart = getPart('stock', m.stock) || defaultPart('stock');
    let stockLen = G.stockLen, stockThick = 1;
    if (stockPart.id === 'stock_tac') { stockLen = G.stockLen + 6; stockThick = 1.05; }
    else if (stockPart.id === 'stock_buffer') { stockLen = G.stockLen - 4; stockThick = 1.35; }
    else if (stockPart.id === 'stock_fold') { stockLen = G.stockLen - 22; stockThick = 0.9; }
    else if (stockPart.id === 'stock_none') { stockLen = 0; }

    // ---- 瞄准镜改装 ----
    const opticPart = getPart('optic', m.optic) || defaultPart('optic');
    let optic = 'std';
    if (opticPart.id === 'optic_red') optic = 'red';
    else if (opticPart.id === 'optic_holo') optic = 'holo';
    else if (opticPart.id === 'optic_x2') optic = 'x2';
    else if (opticPart.id === 'optic_x4') optic = 'x4';

    // ---- 前握把改装 ----
    const forePart = getPart('foregrip', m.foregrip) || defaultPart('foregrip');
    let fore = 'none';
    if (forePart.id === 'grip_vert') fore = 'vert';
    else if (forePart.id === 'grip_angled') fore = 'angled';
    else if (forePart.id === 'grip_laser') fore = 'laser';
    else if (forePart.id === 'grip_bipod') fore = 'bipod';

    // ---- 后握把改装 ----
    const rearPart = getPart('rearGrip', m.rearGrip) || defaultPart('rearGrip');
    let rear = 'std';
    if (rearPart.id === 'rear_ergo') rear = 'ergo';
    else if (rearPart.id === 'rear_tac') rear = 'tac';
    else if (rearPart.id === 'rear_grip') rear = 'knurl';
    else if (rearPart.id === 'rear_light') rear = 'light';

    const fill = (c) => simple ? COL.bodyDark : c;
    const stroke = simple ? 'none' : COL.line;
    const sw = simple ? 0 : 1;
    const p = [];

    // 枪身
    p.push(`<rect x="${G.bodyL}" y="${G.bodyT}" width="${G.bodyR - G.bodyL}" height="${G.bodyB - G.bodyT}" rx="3" fill="${fill(COL.body)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    // 上导轨
    p.push(`<rect x="${G.bodyL + 4}" y="${G.railT}" width="${G.bodyR - G.bodyL - 8}" height="7" rx="2" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    // 枪管
    p.push(`<rect x="${muzzleL}" y="${G.barrelT}" width="${G.bodyL - muzzleL}" height="${G.barrelB - G.barrelT}" fill="${fill(COL.metal)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    // 枪口装置
    if (muzzle === 'flash') {
      p.push(`<rect x="${muzzleL - 9}" y="${G.barrelT - 3}" width="11" height="${G.barrelB - G.barrelT + 6}" rx="2" fill="${fill(COL.metalDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    } else if (muzzle === 'silencer') {
      p.push(`<rect x="${muzzleL - 26}" y="${G.barrelT - 6}" width="28" height="${G.barrelB - G.barrelT + 12}" rx="5" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      p.push(`<rect x="${muzzleL - 26}" y="${G.barrelT + 1}" width="28" height="3" fill="${simple ? fill(COL.bodyDark) : COL.metalDark}"/>`);
    }
    // 护木
    p.push(`<rect x="${G.bodyL + 2}" y="${G.bodyT + 6}" width="34" height="${G.barrelB - G.barrelT + 8}" rx="2" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    // 扳机护圈
    p.push(`<path d="M${G.gripX - 12} ${G.bodyB} h20 v10 h-14" fill="none" stroke="${simple ? fill(COL.bodyDark) : COL.bodyDark}" stroke-width="3"/>`);
    // 弹匣
    p.push(`<rect x="${G.magX}" y="${G.magTop}" width="${G.magW}" height="${magH}" rx="2" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    if (magPart.id === 'mag_ap' && !simple) {
      p.push(`<rect x="${G.magX + 2}" y="${G.magTop + 6}" width="${G.magW - 4}" height="7" fill="${COL.accentDim}"/>`);
    }
    if (magPart.id === 'mag_sub' && !simple) {
      p.push(`<rect x="${G.magX + 3}" y="${G.magTop + 4}" width="${G.magW - 6}" height="10" fill="${COL.metalDark}"/>`);
    }
    // 后握把
    const rearAngle = (rear === 'ergo' || rear === 'tac') ? -0.22 : 0;
    const rearW = (rear === 'light') ? G.gripW - 4 : G.gripW;
    const gripSvg = `<rect x="${G.gripX}" y="${G.gripTop}" width="${rearW}" height="${G.gripH}" rx="${rear === 'knurl' ? 4 : 2}" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}"${rearAngle ? ` transform="rotate(${rearAngle * 180 / Math.PI} ${G.gripX + rearW / 2} ${G.gripTop})"` : ''}/>`;
    p.push(gripSvg);
    if (rear === 'knurl' && !simple) {
      for (let i = 0; i < 4; i++) {
        p.push(`<rect x="${G.gripX + 2}" y="${G.gripTop + 6 + i * 6}" width="${rearW - 4}" height="2" fill="${COL.metalDark}"/>`);
      }
    }
    // 前握把
    if (fore === 'vert') {
      p.push(`<rect x="${G.foreX}" y="${G.bodyB}" width="${G.foreW}" height="26" rx="2" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}"/>`);
    } else if (fore === 'angled') {
      p.push(`<rect x="${G.foreX}" y="${G.bodyB}" width="${G.foreW}" height="18" rx="2" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}" transform="rotate(-24 ${G.foreX + G.foreW / 2} ${G.bodyB})"/>`);
    } else if (fore === 'laser') {
      p.push(`<rect x="${G.foreX - 2}" y="${G.bodyB - 8}" width="${G.foreW + 4}" height="11" rx="2" fill="${fill(COL.metalDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      if (!simple) p.push(`<circle cx="${G.foreX + G.foreW / 2}" cy="${G.bodyB - 3}" r="2.2" fill="${COL.accent}"/>`);
    } else if (fore === 'bipod') {
      p.push(`<path d="M${G.foreX + 3} ${G.bodyB} L${G.foreX - 4} ${G.bodyB + 26} M${G.foreX + 9} ${G.bodyB} L${G.foreX + 17} ${G.bodyB + 26}" stroke="${simple ? fill(COL.bodyDark) : COL.metalDark}" stroke-width="3" fill="none"/>`);
    }
    // 枪托
    if (hasStock && stockLen > 0) {
      const th = (G.bodyB - G.bodyT) * 0.78 * stockThick;
      const ty = G.bodyT + (G.bodyB - G.bodyT - th) / 2;
      if (stockPart.id === 'stock_buffer') {
        p.push(`<rect x="${G.stockL}" y="${ty - 2}" width="${stockLen}" height="${th + 4}" rx="4" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      } else if (stockPart.id === 'stock_fold') {
        p.push(`<rect x="${G.stockL}" y="${ty + 3}" width="${stockLen}" height="${th * 0.55}" rx="3" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      } else {
        p.push(`<rect x="${G.stockL}" y="${ty}" width="${stockLen}" height="${th}" rx="3" fill="${fill(COL.body)}" stroke="${stroke}" stroke-width="${sw}"/>`);
        p.push(`<rect x="${G.stockL + stockLen - 6}" y="${ty - 3}" width="7" height="${th + 6}" rx="2" fill="${fill(COL.poly)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      }
    }
    // 瞄准镜
    if (optic === 'red' || optic === 'holo') {
      const w = optic === 'holo' ? 30 : 24, h = optic === 'holo' ? 20 : 16;
      p.push(`<rect x="${G.opticX - w / 2}" y="${G.railT - h}" width="${w}" height="${h}" rx="2" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      if (!simple) {
        p.push(`<rect x="${G.opticX - w / 2 + 3}" y="${G.railT - h + 3}" width="${w - 6}" height="${h - 6}" fill="${optic === 'holo' ? COL.accent : COL.accentDim}" opacity="0.55"/>`);
      }
    } else if (optic === 'x2' || optic === 'x4') {
      const len = optic === 'x4' ? 66 : 44, h = optic === 'x4' ? 22 : 18;
      p.push(`<rect x="${G.opticX - len / 2}" y="${G.railT - h}" width="${len}" height="${h}" rx="${h / 2}" fill="${fill(COL.bodyDark)}" stroke="${stroke}" stroke-width="${sw}"/>`);
      if (!simple) {
        p.push(`<circle cx="${G.opticX - len / 2 + 6}" cy="${G.railT - h / 2}" r="${h / 2 - 3}" fill="${COL.accentDim}"/>`);
        p.push(`<circle cx="${G.opticX + len / 2 - 6}" cy="${G.railT - h / 2}" r="${h / 2 - 4}" fill="${COL.accentDim}"/>`);
      }
      p.push(`<rect x="${G.opticX - 8}" y="${G.railT - 4}" width="16" height="5" fill="${fill(COL.metalDark)}"/>`);
    } else {
      // 机械瞄具：前后两个小凸起
      p.push(`<rect x="${G.opticX - 20}" y="${G.railT - 7}" width="4" height="8" fill="${fill(COL.metalDark)}"/>`);
      p.push(`<rect x="${G.opticX + 16}" y="${G.railT - 7}" width="4" height="8" fill="${fill(COL.metalDark)}"/>`);
    }

    const vb = [0, 0, 330, 152];
    const g = `<g>${p.join('')}</g>`;

    // 6 个安装点（基础坐标系，未缩放）
    const anchors = {
      barrel: [muzzleL + 6, G.barrelT - 10],
      foregrip: [G.foreX + G.foreW / 2, G.bodyB + 22],
      optic: [G.opticX, G.railT - 24],
      magazine: [G.magX + G.magW / 2, G.magTop + magH + 8],
      stock: [G.stockL + Math.max(12, stockLen / 2), G.bodyT - 12],
      rearGrip: [G.gripX + G.gripW / 2, G.gripTop + G.gripH + 8]
    };

    return { g, anchors, scale: sc, viewBox: vb, shape };
  }

  /** 生成一段自包含的枪械 SVG（击杀信息卡等处直接用） */
  function gunSVG(shape, mods, opts) {
    opts = opts || {};
    const L = gunLayout(shape, mods, opts);
    const w = opts.w || 320;
    const h = w * (L.viewBox[3] / L.viewBox[2]);
    const fill = opts.simple ? COL.bodyDark : '';
    return `<svg viewBox="${L.viewBox.join(' ')}" width="${w}" height="${Math.round(h)}" ` +
      `xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">` +
      `<g transform="scale(${L.scale})">${L.g}</g></svg>`;
  }

  /* ---------------- 导出 ---------------- */
  global.MODS = {
    SLOTS, PARTS, STAT_ROWS,
    slotOf, partsOf, getPart, defaultPart, slotApplies,
    applyMods, modSummary, baseDeploy,
    getLoadout, setPart, resetLoadout, allLoadouts,
    gunLayout, gunSVG,
    reload: load
  };
})(window);
