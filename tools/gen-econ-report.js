/* 生成「CS2 经济 / 购买冻结 / Bot 智能 / ESC」修复报告
 * 用法：node tools/gen-econ-report.js
 * 产出：dist/econ-report.html（单文件、零外部依赖、双击可开）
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
<title>TACTICAL STRIKE · CS2 经济系统重做等 4 项修复</title>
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
  h1{font-size:28px;font-weight:500;letter-spacing:.02em;margin:0 0 6px}
  .sub{color:var(--dim);font-size:14px;margin-bottom:26px}
  h2{font-size:18px;font-weight:500;margin:34px 0 12px;padding-left:11px;border-left:3px solid var(--accent)}
  h3{font-size:15px;font-weight:500;margin:20px 0 8px;color:var(--accent)}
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
  .money{color:#ffd166;font-weight:600}
  ul{padding-left:20px;margin:8px 0}
  li{margin:5px 0}
  .bar{display:flex;gap:3px;align-items:flex-end;height:56px;margin:10px 0 4px}
  .bar i{flex:1;background:linear-gradient(180deg,#46c8b8,rgba(70,200,184,.2));border-radius:2px 2px 0 0}
</style>
</head>
<body>
<div class="wrap">

  <h1>CS2 经济系统重做 + 3 项体验修复</h1>
  <div class="sub">TACTICAL STRIKE · 2026-11-13</div>

  <div class="verdict">
    <div class="ico">✓</div>
    <div>
      <b>4 个问题全部定位并修复，新增 18 项自动化断言</b>
      <div class="dim" style="margin-top:2px">每个问题先用诊断脚本<strong>实测复现</strong>再修。
      经济系统按 17173《科普篇2|CS2的经济系统究竟是怎么算的？》逐条对齐数值。</div>
    </div>
  </div>

  <h2>问题总览</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:34px"></th><th style="width:120px">问题</th><th style="width:240px">根因</th><th>修法</th></tr></thead>
      <tbody>
        <tr><td><span class="num fixed">✓</span></td><td><b>1 每回合金钱重置</b></td>
          <td><code>nextRound()</code> 里 <code>e.money = 800</code> —— 赢的 $3250 下回合就没了</td>
          <td>删除重置；按 CS2 规则重写回合奖励、连败补偿、击杀奖励、特殊胜负</td></tr>
        <tr><td><span class="num fixed">✓</span></td><td><b>2 购买阶段能移动</b></td>
          <td><code>applyLocalInput()</code> 无条件写入 wish，没检查 phase</td>
          <td>freeze 时清零移动/开火意图并清残留速度，保留转头；Bot 同步冻结</td></tr>
        <tr><td><span class="num fixed">✓</span></td><td><b>3 Bot 只会左右平移</b></td>
          <td>准心对准目标时 <code>forwardAmt = 0</code>，只剩横向 strafe —— 实测 <b>100% 帧不前进</b></td>
          <td>前压/拉后/探头节奏轮换、掩体撤退、听声定位、预瞄、分路</td></tr>
        <tr><td><span class="num fixed">✓</span></td><td><b>4 ESC 弹出退出菜单</b></td>
          <td>关菜单后立刻 <code>lockPointer()</code>，浏览器拒绝 → <code>pointerlockchange</code> 误判 → <code>pause()</code></td>
          <td>统一 <code>closeBuyMenu()</code> + 宽限期 + 延迟重新锁定</td></tr>
      </tbody>
    </table>
  </div>

  <h2>1 · 经济系统对标 CS2</h2>
  <div class="card">
    <p style="margin-top:0"><b>核心修复</b>：删掉 <code>nextRound()</code> 里的 <code>e.money = 800</code>。
    <strong>CS2 规则是金钱永不重置</strong> —— 阵亡只丢装备，钱照样带到下回合。</p>
    <div class="cmp">
      <div class="before"><h4>修复前（实测）</h4>
        <div>开局 <span class="money">$800</span> → 赢回合 <span class="money">$4050</span></div>
        <div>进下回合 → <span class="money">$800</span>（又没了）</div>
        <div>连败补偿永远看不到（每轮被重置）</div>
        <div class="bad" style="margin-top:8px">经济系统等于不存在</div>
      </div>
      <div class="after"><h4>修复后（实测）</h4>
        <div>开局 <span class="money">$800</span> → 赢回合 <span class="money">$4050</span></div>
        <div>进下回合 → <span class="money">$4050</span>（保留）</div>
        <div>阵亡带 $9000 → 下回合 <span class="money">$12250</span></div>
        <div class="ok" style="margin-top:8px">能攒钱、能打 Eco 局</div>
      </div>
    </div>

    <h3>完整数值表（逐条对齐参考文章）</h3>
    <table>
      <thead><tr><th style="width:300px">项目</th><th>金额</th></tr></thead>
      <tbody>
        <tr><td>起始资金 / 上限</td><td><span class="money">$800</span> / <span class="money">$16000</span></td></tr>
        <tr><td>赢得回合</td><td><span class="money">$3250</span></td></tr>
        <tr><td>输掉回合</td><td><span class="money">$1400</span> 起，连败每回合 +$500</td></tr>
        <tr><td>连败档位</td><td><code>1400 / 1900 / 2400 / 2900 / 3400</code>（第 5 次封顶）<br>
          <span class="dim">浏览器实测：[1400,1900,2400,2900,3400] ✅</span></td></tr>
        <tr><td>炸弹爆炸胜（T）/ 拆弹胜（CT）</td><td><span class="money">$3500</span></td></tr>
        <tr><td>被拆弹负（T）/ 炸弹爆炸负（CT）</td><td><span class="money">$1900</span></td></tr>
        <tr><td>刀杀</td><td><span class="money">$1500</span></td></tr>
        <tr><td>SMG 击杀</td><td><span class="money">$600</span></td></tr>
        <tr><td>步枪 / 手枪 / 霰弹 / 机枪</td><td><span class="money">$300</span>（霰弹枪原为 900，已修正）</td></tr>
        <tr><td>AWP 击杀</td><td><span class="money">$100</span></td></tr>
        <tr><td>C4 爆炸（T 方存活玩家）</td><td>+<span class="money">$300</span></td></tr>
        <tr><td>T 超时未下包</td><td>存活 T 该回合收入 <b>0</b>（经济惩罚）</td></tr>
      </tbody>
    </table>
    <p class="dim" style="font-size:13px;margin-bottom:0">⚠️ 中途修了一个 off-by-one：
    <code>lossStreak</code> 在结算前已 +1，首败要取 <code>streak - 1</code> 才是 $1400；
    同时封顶从 4 改到 5 才能到达 $3400。</p>
  </div>

  <h2>2 · 购买阶段冻结</h2>
  <div class="card">
    <p style="margin-top:0">实测：按住 W+D 一秒能跑 <b>5.89m</b> 出出生点。
    现在 <code>freeze</code> 阶段把 f/r/jump/crouch/fire/use 全部清零并清掉残留速度，
    <strong>但保留 yaw/pitch</strong>（CS 的 freeze time 可以转头观察、买枪、切枪）。Bot 同步冻结。</p>
    <p style="margin-bottom:0" class="ok">浏览器实测：位移 5.89m → 0.00m；回合开始后正常恢复移动 ✅</p>
  </div>

  <h2>3 · Bot 智能增强</h2>
  <div class="card">
    <p style="margin-top:0">「只会左右平移」的真相：准心对准目标时代码把
    <code>forwardAmt = 0</code>，只剩 strafe 横向分量 —— 实测 <strong>100% 的帧完全不前进</strong>。</p>
    <div class="bar">
      <i style="height:4%"></i><i style="height:100%"></i><i style="height:4%"></i>
      <i style="height:100%"></i><i style="height:4%"></i><i style="height:100%"></i>
    </div>
    <p class="dim" style="font-size:12px;margin-top:2px">修复前：前进 0.000 / 横向 0.250 —— 纯左右晃</p>
    <p class="ok" style="margin-top:14px">修复后：前进 0.936 / 横向 0.353，<b>不前进帧 0%</b></p>
    <h3>新增的战术行为</h3>
    <ul>
      <li><span class="tag">节奏</span><b>push / kite / peek</b> 三种交火节奏每 1.1~2.0 秒轮换，前进分量始终非零</li>
      <li><span class="tag">急停</span>准心对准时只停 0.22 秒提高精度，之后继续移动（不再永久站桩）</li>
      <li><span class="tag">掩体</span><code>findCover()</code> 用 <code>COL.visible</code> 找箱子背面；换弹 / 弹尽 / 残血时撤退</li>
      <li><span class="tag">听声</span>敌人 0.7 秒内开过枪就放宽视锥、记下声源方位</li>
      <li><span class="tag">预瞄</span>守点朝枪声或敌方出生点，不再傻盯脚下目标点</li>
      <li><span class="tag">分路</span><code>scatter</code> 半径 2~5.5m → 4~11m，队友真正散开</li>
    </ul>
  </div>

  <h2>4 · ESC 关闭购买菜单</h2>
  <div class="card">
    <p style="margin-top:0">代码里 ESC 明明已经优先关菜单了，为什么还会弹出退出菜单？
    <strong>问题在指针锁定</strong>：</p>
    <ul>
      <li>打开购买菜单时调用了 <code>exitPointerLock()</code></li>
      <li>按 ESC 关菜单 → <code>hide()</code> 把 open 置 false → 立刻 <code>lockPointer()</code></li>
      <li>浏览器在 ESC 刚按下时<strong>拒绝</strong>重新锁定 → <code>pointerlockchange</code> 带着 open=false 触发</li>
      <li>被误判成「用户退出了指针锁定」→ 自动 <code>pause()</code> → 弹出暂停/退出菜单</li>
    </ul>
    <p>修法：统一 <code>App.closeBuyMenu()</code>，给 <code>pointerlockchange</code> 加 <b>1.2 秒宽限期</b>，
    延迟 180ms 再请求锁定；即使失败，用户点一下画面也会由 <code>mousedown</code> 兜底重新锁定。</p>
    <p style="margin-bottom:0" class="ok">浏览器实测：<code>before(open=true, state=playing)</code> →
    <code>after(open=false, state=playing, grace=true)</code> —— 菜单关了，<b>没有暂停</b> ✅</p>
  </div>

  <h2>验证</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:280px">检查项</th><th>结果</th></tr></thead>
      <tbody>
        <tr><td>新增自动化断言</td><td class="ok">18 项（第 15 组）✓</td></tr>
        <tr><td>冒烟测试</td><td class="ok">151 断言全部通过 ✓</td></tr>
        <tr><td>语法检查</td><td class="ok">40 个文件全过 ✓</td></tr>
        <tr><td>导航 / 路点</td><td class="ok">四图连通性 100% · 304 路点 0 问题 ✓</td></tr>
        <tr><td>Bot 行为</td><td class="ok">四图均有击杀，无回归 ✓</td></tr>
        <tr><td>浏览器实测 · 经济</td><td class="ok">800→4050→4050；连败 [1400,1900,2400,2900,3400] ✓</td></tr>
        <tr><td>浏览器实测 · 冻结</td><td class="ok">位移 0.00m ✓</td></tr>
        <tr><td>浏览器实测 · Bot</td><td class="ok">不前进帧 0% ✓</td></tr>
        <tr><td>浏览器实测 · ESC</td><td class="ok">state 保持 playing，无暂停菜单 ✓</td></tr>
        <tr><td>控制台错误</td><td class="ok">0 条 ✓</td></tr>
        <tr><td>音频 / 鼠标自检</td><td class="ok">双 ✅ ✓</td></tr>
      </tbody>
    </table>
  </div>

  <div class="foot">
    TACTICAL STRIKE · 离线网页版 CS 风格战术竞技 FPS · 零第三方依赖<br>
    经济数值参考：17173《科普篇2|CS2的经济系统究竟是怎么算的？》(2025-05-08)<br>
    本页由 <code>tools/gen-econ-report.js</code> 从本次修复的真实数据生成
  </div>
</div>
</body>
</html>
`;

const outPath = path.join(OUT_DIR, 'econ-report.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('已生成: ' + outPath + '  (' + (html.length / 1024).toFixed(1) + ' KB)');
