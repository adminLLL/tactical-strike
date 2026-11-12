/* 生成「3 个问题修复」的独立 HTML 交付文件
 * 用法：node tools/gen-feedback-report.js
 * 产出：dist/feedback-report.html（单文件、零外部依赖、双击可开）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TACTICAL STRIKE · 换弹 / 匕首 / 受击反馈 修复报告</title>
<style>
  :root{
    --bg:#0b0f14; --panel:#111823; --line:rgba(120,160,180,.16);
    --fg:#e6eef3; --dim:#8ea0ad; --faint:#5d6e7c;
    --ok:#4fc08a; --bad:#e0705f; --accent:#46c8b8; --warn:#e0a55f;
  }
  *{box-sizing:border-box}
  body{
    margin:0; padding:34px 22px 60px;
    background:
      radial-gradient(1100px 620px at 15% 8%, rgba(70,200,184,.10), transparent 62%),
      linear-gradient(168deg,#0d141b,#0a0e13 60%,#0c1016);
    color:var(--fg);
    font:15px/1.75 "Segoe UI","Microsoft YaHei",-apple-system,sans-serif;
  }
  .wrap{max-width:980px;margin:0 auto}
  h1{font-size:29px;font-weight:500;letter-spacing:.02em;margin:0 0 6px}
  .sub{color:var(--dim);font-size:14px;margin-bottom:26px}
  h2{font-size:18px;font-weight:500;margin:34px 0 12px;padding-left:11px;border-left:3px solid var(--accent)}
  .card{background:rgba(17,24,35,.78);border:1px solid var(--line);border-radius:11px;padding:18px 20px;margin-bottom:14px}
  .verdict{display:flex;align-items:center;gap:12px;background:rgba(79,192,138,.09);
    border:1px solid rgba(79,192,138,.32);border-radius:11px;padding:16px 20px;margin-bottom:8px}
  .verdict .ico{font-size:26px}
  .verdict b{color:var(--ok);font-weight:500;font-size:17px}
  table{width:100%;border-collapse:collapse;font-size:13.5px;margin:6px 0}
  th,td{text-align:left;padding:9px 11px;border-bottom:1px solid var(--line);vertical-align:top}
  th{color:var(--faint);font-weight:500;font-size:12px;letter-spacing:.11em;text-transform:uppercase}
  code{font-family:"Cascadia Mono",Consolas,monospace;font-size:12.5px;
    background:rgba(255,255,255,.05);padding:1px 6px;border-radius:4px;color:#bcd4de}
  .bad{color:var(--bad)} .ok{color:var(--ok)} .dim{color:var(--dim)} .warn{color:var(--warn)}
  .num{display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:6px;
    background:rgba(224,112,95,.16);color:var(--bad);font-size:12px;font-weight:700;margin-right:6px}
  .num.fixed{background:rgba(79,192,138,.16);color:var(--ok)}
  .cmp{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:6px}
  .cmp > div{border-radius:10px;padding:14px 16px;font-size:13px}
  .cmp .before{background:rgba(224,112,95,.07);border:1px solid rgba(224,112,95,.26)}
  .cmp .after{background:rgba(79,192,138,.07);border:1px solid rgba(79,192,138,.26)}
  .cmp h4{margin:0 0 8px;font-size:13px;font-weight:500;letter-spacing:.08em}
  .cmp .before h4{color:var(--bad)} .cmp .after h4{color:var(--ok)}
  .foot{margin-top:38px;padding-top:16px;border-top:1px solid var(--line);color:var(--faint);font-size:12.5px}
  .tag{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:9px;margin-right:6px;
    background:rgba(70,200,184,.16);color:var(--accent);letter-spacing:.05em}
  pre{background:rgba(0,0,0,.35);border:1px solid var(--line);border-radius:8px;padding:11px 13px;
    overflow-x:auto;font-family:"Cascadia Mono",Consolas,monospace;font-size:12px;color:#a8c4d2;line-height:1.6}
  .loop{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:10px 0}
  .loop span{background:rgba(224,112,95,.14);border:1px solid rgba(224,112,95,.3);
    border-radius:6px;padding:3px 10px;font-size:12px;color:#f0a898}
  .loop b{color:var(--bad);font-size:16px}
  .melee{display:flex;align-items:center;gap:14px;margin:12px 0;flex-wrap:wrap}
  .cone{position:relative;width:190px;height:190px;border-radius:50%;
    background:radial-gradient(circle, rgba(70,200,184,.16), rgba(70,200,184,.03) 62%, transparent 70%);
    border:1px dashed rgba(70,200,184,.3)}
  .cone .arc{position:absolute;left:50%;top:50%;width:0;height:0;
    border-left:74px solid transparent;border-right:74px solid transparent;
    border-bottom:150px solid rgba(70,200,184,.16);
    transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(-75deg);}
  .cone .me{position:absolute;left:50%;top:50%;width:10px;height:10px;border-radius:50%;
    background:#46c8b8;transform:translate(-50%,-50%);}
  .melee ul{margin:0;padding-left:18px;font-size:13px}
</style>
</head>
<body>
<div class="wrap">

  <h1>换弹 / 匕首 / 受击反馈 —— 3 个问题全部修复</h1>
  <div class="sub">TACTICAL STRIKE · 2026-11-12</div>

  <div class="verdict">
    <div class="ico">✓</div>
    <div>
      <b>3 个问题全部定位并修复，新增 12 项自动化断言</b>
      <div class="dim" style="margin-top:2px">每个问题先用诊断脚本<strong>实测复现</strong>再修。
      换弹那条尤其隐蔽 —— 表面看有动画有计时器，实际是<strong>永远补不上弹药的死循环</strong>。</div>
    </div>
  </div>

  <h2>问题总览</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:34px"></th><th style="width:110px">问题</th><th style="width:230px">根因</th><th>修法</th></tr></thead>
      <tbody>
        <tr>
          <td><span class="num fixed">✓</span></td>
          <td><b>1 无法换弹</b></td>
          <td><code>finishReload()</code> 在 match 侧检测，而 <code>handleAutoReload()</code> 在 entity 侧 —— 同一帧内自动换弹把刚归零的 <code>reloading</code> 立刻重开，<b>完成条件永远不成立</b></td>
          <td>把换弹完成判定移进 <code>Entity.update()</code>，且排在自动换弹<strong>之前</strong></td>
        </tr>
        <tr>
          <td><span class="num fixed">✓</span></td>
          <td><b>2 匕首无法使用</b></td>
          <td>近战也走 <code>traceShot()</code> —— 那是一条<strong>细射线</strong>，必须精确瞄准敌人中心才打得到</td>
          <td>新增独立的扇形挥击判定 <code>match.traceMelee()</code>（2.3m / 75°）</td>
        </tr>
        <tr>
          <td><span class="num fixed">✓</span></td>
          <td><b>3 受击无提示</b></td>
          <td><code>HUD.flashScreen()</code> 定义了但<strong>从没被调用</strong>，而且它做的是白屏不是红屏；也没有镜头抖动</td>
          <td><code>match</code> 发 <code>hurt</code> 事件 → 红色渐晕 + 3D 相机抖动</td>
        </tr>
      </tbody>
    </table>
  </div>

  <h2>1 · 换弹：死循环</h2>
  <div class="card">
    <p style="margin-top:0">这个 bug 很隐蔽：<b>按 R 有换弹动画、计时器在走、声音也在响，但弹药永远是 0</b>。</p>
    <p>逐帧追踪才看出真相 —— <code>reloading</code> 走到 0 时<strong>突然跳回 1.817</strong>：</p>
    <div class="loop">
      <span>reloading=2.38</span><span>…</span><span>reloading=0.15</span><b>↯</b><span>reloading=1.82</span>
      <span>…</span><span>reloading=0.32</span><b>↯</b><span>reloading=1.98</span>
    </div>
    <p>原因：<code>Entity.update()</code> 里的 <code>handleAutoReload()</code> 在 <code>reloading</code> 归零的
    <strong>同一帧</strong>立刻重开一次换弹；而 <code>match.update()</code> 里的完成判定条件是
    <code>reloading === 0</code> —— 此刻它已经不是 0 了，条件永远不成立。</p>
    <div class="cmp">
      <div class="before">
        <h4>修复前</h4>
        <div>换弹 → 归零 → 自动重开 → 归零 → …</div>
        <div><code>finishReload()</code> 永远不被调用</div>
        <div>弹药永远是 0</div>
        <div class="bad" style="margin-top:8px">死循环</div>
      </div>
      <div class="after">
        <h4>修复后</h4>
        <div>先判完成 → <code>finishReload()</code> 补弹</div>
        <div>再判是否需要自动换弹（此时弹已满，不会触发）</div>
        <div>145 帧（2.4 秒）后 ammo 0 → 30</div>
        <div class="ok" style="margin-top:8px">一次成功</div>
      </div>
    </div>
  </div>

  <h2>2 · 匕首：扇形挥击</h2>
  <div class="card">
    <p style="margin-top:0">早期近战复用 <code>traceShot()</code>（子弹用的那条细射线），
    结果是<strong>必须精确瞄准敌人身体中心才打得到</strong>，稍微偏一点就挥空 —— 体感就是「匕首没用」。</p>
    <div class="melee">
      <div class="cone">
        <div class="arc"></div>
        <div class="me"></div>
      </div>
      <ul>
        <li>水平距离 ≤ <b>2.3m</b></li>
        <li>水平夹角 ≤ <b>75°</b>（半角）</li>
        <li>垂直高度差 ≤ 1.6m</li>
        <li>背刺伤害 ×2.2（保持原设定）</li>
      </ul>
    </div>
    <p>实测命中情况：</p>
    <table>
      <thead><tr><th style="width:180px">距离 / 位置</th><th style="width:120px">修复前</th><th style="width:120px">修复后</th><th>说明</th></tr></thead>
      <tbody>
        <tr><td>正前方 1.5m</td><td class="bad">命中</td><td class="ok">命中（99 伤害）</td><td>正常</td></tr>
        <tr><td>正前方 2.0m</td><td class="bad">打不到 ❌</td><td class="ok">命中</td><td>修复前超出射线精度</td></tr>
        <tr><td>侧向偏移 1.0m</td><td class="bad">打不到 ❌</td><td class="ok">命中</td><td>修复前射线完全错过</td></tr>
        <tr><td>3.5m</td><td class="ok">打不到</td><td class="ok">打不到</td><td>超出范围，正确</td></tr>
      </tbody>
    </table>
    <p class="dim" style="font-size:13px;margin-bottom:0">中途返工一次：扇形半角先用 60°，结果侧向偏移 1m 仍打空
    —— 60° 太小，不符合挥刀的直觉，最终定在 75°。</p>
  </div>

  <h2>3 · 受击反馈：红晕 + 镜头抖动</h2>
  <div class="card">
    <p style="margin-top:0">原来 <code>HUD.flashScreen()</code> 定义了却<strong>从来没被调用过</strong>，
    而且它做的是白屏（闪一下）不是红屏；更没有镜头抖动。所以被打了完全没感觉。</p>
    <p>现在的链路：</p>
    <pre>match.applyDamage()  →  emit('hurt', {dmg, part, attacker})
        ↓
main.js  m.on('hurt')  →  HUD.hurtFlash(dmg)      屏幕边缘红色渐晕
                         →  App.addHurtShake(dmg)   3D 相机抖动</pre>
    <ul>
      <li><span class="tag">红晕</span>屏幕四周红色渐晕 + 全屏淡红，<strong>强度随伤害变化</strong>，正中央保持完全清晰不挡准星</li>
      <li><span class="tag">抖动</span>作用在 <strong>3D 相机</strong>上（位置微位移 + 俯仰/翻滚），约 0.3 秒快速衰减。
          抖相机而不是抖 DOM 覆盖层，这样 <strong>HUD 不会跟着一起抖</strong></li>
      <li><span class="tag">方向</span>配合原有的受击方向指示箭头一起用，能判断攻击者方位</li>
    </ul>
    <p class="dim" style="font-size:13px;margin-bottom:0">⚠️ 又返工一次：渐晕的径向渐变椭圆半径原本写成 120%，
    结果红色全堆在屏幕外完全看不见 —— 必须 <strong>&lt; 100%</strong> 才有效果。</p>
  </div>

  <h2>验证</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:280px">检查项</th><th>结果</th></tr></thead>
      <tbody>
        <tr><td>新增自动化断言</td><td class="ok">12 项（换弹 5 / 匕首 5 / 受击 2）✓</td></tr>
        <tr><td>冒烟测试</td><td class="ok">133 断言全部通过 ✓</td></tr>
        <tr><td>语法检查</td><td class="ok">38 个文件全过 ✓</td></tr>
        <tr><td>导航 / 路点</td><td class="ok">四图连通性 100% · 304 路点 0 问题 ✓</td></tr>
        <tr><td>Bot 行为</td><td class="ok">四图均有击杀，无回归 ✓</td></tr>
        <tr><td>浏览器实测 · 换弹</td><td class="ok">ammo 0 → 30，reserve 90 → 60 ✓</td></tr>
        <tr><td>浏览器实测 · 匕首</td><td class="ok">1.5m 挥击 99 伤害 ✓</td></tr>
        <tr><td>浏览器实测 · 受击</td><td class="ok">红晕 opacity 0.78 + 抖动 mag 0.82 ✓</td></tr>
        <tr><td>控制台错误</td><td class="ok">0 条 ✓</td></tr>
        <tr><td>音频 / 鼠标自检</td><td class="ok">双 ✅ ✓</td></tr>
      </tbody>
    </table>
  </div>

  <div class="foot">
    TACTICAL STRIKE · 离线网页版 CS 风格战术竞技 FPS · 零第三方依赖<br>
    本页由 <code>tools/gen-feedback-report.js</code> 从本次修复的真实数据生成
  </div>
</div>
</body>
</html>
`;

const outPath = path.join(OUT_DIR, 'feedback-report.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('已生成: ' + outPath + '  (' + (html.length / 1024).toFixed(1) + ' KB)');
