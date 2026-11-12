/* ============================================================
   gen-arsenal-demo.js — 生成「武器仓库」独立演示 HTML（单文件、零依赖）
   ------------------------------------------------------------
   从真实源码抽取 mods.js / arsenal.js / 样式，保证演示页与游戏内完全一致。
   用法: node tools/gen-arsenal-demo.js [输出路径]
   ============================================================ */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || path.join(ROOT, 'dist', 'arsenal-demo.html');

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/* ---------- 抽取样式段 ---------- */
function cssBetween(css, startMark, endMark) {
  const i = css.indexOf(startMark);
  if (i < 0) return '';
  // endMark 往往是 startMark 的前缀，必须从 startMark 之后开始找，
  // 否则 indexOf 会命中起点自己，slice(i, i) 得到空串
  const from = i + startMark.length;
  const j = endMark ? css.indexOf(endMark, from) : -1;
  return css.slice(i, j < 0 ? css.length : j);
}
const styles = read('styles.css');
const cssArsenal = cssBetween(styles, '/* ===================== 武器仓库（改装） ===================== */', '/* =====================');
const cssKill = cssBetween(styles, '/* ===================== 击杀信息卡（CF 风格） ===================== */', '/* ===================== 武器仓库');

/* ---------- 抽取脚本 ---------- */
const jsWeapons = read('js/game/weapons.js');
const jsMods = read('js/game/mods.js');
const jsArsenal = read('js/ui/arsenal.js');

/* ---------- 页面骨架（与 index.html 的仓库屏一致） ---------- */
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TACTICAL STRIKE · 武器仓库（改装）</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: 100%; height: 100%; overflow: hidden; background: #0b0d11; }
body {
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  color: #e8ecf2; user-select: none; -webkit-user-select: none;
}
#app { position: fixed; inset: 0; }
.hidden { display: none !important; }
button, input, select { font-family: inherit; color: inherit; }
.screen { position: absolute; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center; }
.btn {
  display: inline-block; white-space: nowrap; padding: 8px 14px; background: rgba(255,255,255,.05);
  border: 1px solid rgba(255,255,255,.12); border-radius: 8px; cursor: pointer; font-size: 13px;
  transition: background .12s, border-color .12s;
}
.btn:hover { background: rgba(70,200,184,.14); border-color: rgba(70,200,184,.5); }
.btn.sm { padding: 6px 12px; font-size: 12px; }
.btn.ghost { background: transparent; }
.ars-demo-bar {
  position: absolute; left: 0; right: 0; bottom: 0; z-index: 30;
  display: flex; gap: 10px; align-items: center; justify-content: center;
  padding: 8px; background: linear-gradient(0deg, rgba(6,9,13,.95), transparent);
}
.ars-demo-bar span { font-size: 11px; color: #5d6e7c; letter-spacing: .08em; }
.ars-inner { padding-bottom: 44px; }
${cssArsenal}
${cssKill}
</style>
</head>
<body>
<div id="app">
  <div id="screen-arsenal" class="screen">
    <div class="ars-inner">
      <div class="ars-head">
        <div class="ars-tabs"><span class="on">改装</span></div>
        <div class="ars-wtitle"><b id="ars-wname">—</b><span id="ars-wtag"></span></div>
        <div class="ars-head-right">
          <button class="btn sm ghost" data-act="arsenal-reset">恢复原厂</button>
          <button class="btn sm" id="btn-kc">击杀信息卡预览</button>
        </div>
      </div>
      <div class="ars-body">
        <div class="ars-col-list">
          <div class="ars-col-title">武器</div>
          <div class="ars-list" id="ars-list"></div>
        </div>
        <div class="ars-col-stage">
          <div class="ars-stage" id="ars-stage"></div>
        </div>
        <div class="ars-col-side">
          <div class="ars-stats" id="ars-stats"></div>
          <div class="ars-installed" id="ars-installed"></div>
        </div>
      </div>
      <div class="ars-foot">
        <div class="ars-slot-tabs" id="ars-slots"></div>
        <div class="ars-parts" id="ars-parts"></div>
        <div class="ars-hint" id="ars-hint"></div>
      </div>
    </div>
  </div>

  <div id="killcam-overlay" class="hidden"></div>

  <div class="ars-demo-bar">
    <span>TACTICAL STRIKE · 武器仓库演示（单文件离线版）</span>
    <button class="btn sm" id="btn-kc2">击杀信息卡预览</button>
  </div>
</div>

<script>
${jsWeapons}
</script>
<script>
${jsMods}
</script>
<script>
${jsArsenal}
</script>
<script>
/* ---------------- 演示页启动 ---------------- */
(function () {
  ARSENAL.init({});
  ARSENAL.weaponId = 'ak47';
  ARSENAL.render();

  // 击杀信息卡预览（复刻游戏内 HUD.showKillCard 的结构）
  function showKillCard() {
    const w = WEAPONS.get('ak47');
    const lo = MODS.getLoadout('ak47');
    const svg = MODS.gunSVG(w.shape, lo, { simple: true, w: 300 });
    const mods = [];
    for (const s of MODS.SLOTS) {
      const pid = lo[s.id];
      if (pid) { const p = MODS.getPart(s.id, pid); if (p) mods.push(p.name); }
    }
    const el = document.getElementById('killcam-overlay');
    el.innerHTML =
      '<div class="kc-card">' +
      '<div class="kc-head">你被 <b>赤焰</b> 击杀</div>' +
      '<div class="kc-body">' +
      '<div class="kc-sil">' + svg + '</div>' +
      '<div class="kc-info">' +
      '<div class="kc-wname">' + w.name + '</div>' +
      '<div class="kc-mods' + (mods.length ? '' : ' none') + '">' + (mods.length ? mods.join(' · ') : '原厂配置') + '</div>' +
      '<ul class="kc-stats">' +
      '<li><span>击杀</span><b>7</b></li><li><span>死亡</span><b>3</b></li>' +
      '<li><span>K/D</span><b>2.33</b></li><li><span>伤害</span><b>1240</b></li>' +
      '</ul></div></div>' +
      '<div class="kc-foot">观战中</div></div>';
    el.classList.remove('hidden');
  }
  document.getElementById('btn-kc').addEventListener('click', showKillCard);
  document.getElementById('btn-kc2').addEventListener('click', showKillCard);
  document.getElementById('killcam-overlay').addEventListener('click', function () {
    this.classList.add('hidden');
  });
  // 首次进来先装一套示例改装，方便看到外形差异
  MODS.setPart('ak47', 'barrel', 'barrel_silencer');
  MODS.setPart('ak47', 'optic', 'optic_x4');
  MODS.setPart('ak47', 'magazine', 'mag_ext');
  MODS.setPart('ak47', 'stock', 'stock_tac');
  ARSENAL.render();
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
console.log('已生成: ' + OUT);
console.log('大小: ' + (fs.statSync(OUT).size / 1024).toFixed(1) + ' KB');
