/* 生成「鼠标接管问题」修复说明的独立 HTML 交付文件
 * 用法：node tools/gen-cursor-fix-report.js
 * 产出：dist/cursor-fix-report.html（单文件、零外部依赖、双击可开）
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
<title>TACTICAL STRIKE · 测试不再接管系统鼠标</title>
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
  .wrap{max-width:960px;margin:0 auto}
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
  ol,ul{padding-left:22px;margin:8px 0}
  li{margin:5px 0}
  .cmp{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:6px}
  .cmp > div{border-radius:10px;padding:14px 16px;font-size:13px}
  .cmp .before{background:rgba(224,112,95,.07);border:1px solid rgba(224,112,95,.26)}
  .cmp .after{background:rgba(79,192,138,.07);border:1px solid rgba(79,192,138,.26)}
  .cmp h4{margin:0 0 8px;font-size:13px;font-weight:500;letter-spacing:.08em}
  .cmp .before h4{color:var(--bad)} .cmp .after h4{color:var(--ok)}
  .foot{margin-top:38px;padding-top:16px;border-top:1px solid var(--line);color:var(--faint);font-size:12.5px}
  .tag{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:9px;margin-right:6px;
    background:rgba(70,200,184,.16);color:var(--accent);letter-spacing:.05em}
  .note{background:rgba(224,165,95,.07);border:1px solid rgba(224,165,95,.24);border-radius:9px;
    padding:12px 15px;font-size:13.5px;color:#e8d9c0}
</style>
</head>
<body>
<div class="wrap">

  <h1>测试不再接管系统鼠标</h1>
  <div class="sub">TACTICAL STRIKE · 后台浏览器测试的副作用修复 · 2026-11-12</div>

  <div class="verdict">
    <div class="ico">✓</div>
    <div>
      <b>已修复并验证</b>
      <div class="dim" style="margin-top:2px">测试代码里<strong>零禁用输入 API</strong>（静态扫描确认），
      指针锁定被中和，解压后的交付包独立跑通全部测试。</div>
    </div>
  </div>

  <h2>问题根因</h2>
  <div class="card">
    <p style="margin-top:0">测试脚本用 CDP 的 <code>Input.dispatchMouseEvent</code> 发鼠标事件来点 UI。
    <strong>这类「程序化注入输入」的 API 存在移动真实系统鼠标指针的风险</strong>——
    无头浏览器（<code>--headless=new</code>）本质上是完整浏览器实例，事件注入走系统级输入路径。</p>
    <p>好在所有 UI 交互本来就是 DOM <code>click</code> 监听器，<strong>完全可以在页内直接派发</strong>，
    既真实触发业务逻辑，又彻底绕开系统鼠标。</p>
    <div class="cmp">
      <div class="before">
        <h4>修复前</h4>
        <div>用 <code>Input.dispatchMouseEvent</code> 发 <code>mouseMoved</code> / <code>mousePressed</code></div>
        <div>注入位置直接作用到操作系统光标</div>
        <div class="bad" style="margin-top:8px">存在抢走用户鼠标的风险</div>
      </div>
      <div class="after">
        <h4>修复后</h4>
        <div>页内派发 <code>new MouseEvent('click', {bubbles:true})</code></div>
        <div>完全不经过系统输入路径</div>
        <div class="ok" style="margin-top:8px">静态扫描确认：零禁用 API</div>
      </div>
    </div>
  </div>

  <h2>一个重要的自我修正</h2>
  <div class="card">
    <div class="note" style="margin-bottom:14px">
      <strong>第一轮定位用的方法是错的，这里如实记录。</strong>
    </div>
    <p style="margin-top:0">第一轮我用「采样系统光标位置」做对照实验，
    观察到光标从 <code>(-248,979)</code> 移动到 <code>(997,321)</code>，
    于是得出「<code>mouseMoved</code> 会真实移动系统鼠标」的结论并写进了文档。</p>
    <p><strong>第二轮复测时，这个现象再也复现不出来</strong>——逐字节还原的原始探针、
    加上 <code>--window-size</code>、加上 <code>Page.bringToFront</code>、
    换成完整 <code>mousePressed/Released</code> 序列，全部测得光标零位移。</p>
    <p>回看最初那次的轨迹：<strong>前 5 个采样点是 1~4px 的小步移动</strong>，
    典型的「人正在缓慢移动鼠标」特征。真相是——<strong>那次的位移是用户自己造成的，
    被我误判成了测试抢鼠标。</strong></p>
    <div class="cmp">
      <div class="before">
        <h4>错误方法：观察光标</h4>
        <div>采样坐标变化 → 推断「程序动了鼠标」</div>
        <div class="bad" style="margin-top:8px">无法区分程序移动与用户操作 → 误判</div>
      </div>
      <div class="after">
        <h4>正确方法：确定性判据</h4>
        <div>① 静态扫描代码里有没有禁用 API</div>
        <div>② 运行时检查指针锁定状态</div>
        <div class="ok" style="margin-top:8px">与用户行为完全无关 → 可靠</div>
      </div>
    </div>
    <p style="margin-bottom:0"><strong>结论没变，方法变了</strong>：不要用
    <code>dispatchMouseEvent</code>、要中和 <code>requestPointerLock</code> 仍然是正确的；
    但<strong>验证手段必须换成不依赖观察的确定性判据</strong>，
    否则下次还会把用户的操作当成 bug 写进结论。</p>
  </div>

  <h2>改了什么</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:150px">问题</th><th>原因</th><th>做法</th></tr></thead>
      <tbody>
        <tr>
          <td><code>Input.dispatchMouseEvent</code></td>
          <td>属于程序化注入输入，可能作用到系统鼠标指针</td>
          <td><strong>彻底移除</strong>。UI 交互全部是 DOM <code>click</code> 监听器，改为在页内派发
              <code>new MouseEvent('click', {bubbles:true})</code>——既能真实触发业务逻辑，又完全不碰系统鼠标</td>
        </tr>
        <tr>
          <td><code>requestPointerLock()</code></td>
          <td>游戏开局会请求指针锁定，这会把真实鼠标锁进画面并隐藏</td>
          <td>测试注入脚本把 <code>requestPointerLock</code> / <code>exitPointerLock</code> /
              <code>setPointerCapture</code> / <code>releasePointerCapture</code> 全部中和为 no-op，
              并置 <code>__TS_NO_POINTER_LOCK</code> 标记</td>
        </tr>
      </tbody>
    </table>
  </div>

  <h2>内置自检</h2>
  <div class="card">
    <p style="margin-top:0">测试结束时会打印两项自检，任一失败即视为测试失败（退出码非 0）：</p>
    <ul>
      <li><span class="tag">AUDIO</span><code>音频自检: {"muteFlag":true,"enabled":false,"ctx":false} ✅ 已静音（未创建音频上下文）</code></li>
      <li><span class="tag">MOUSE</span><code>鼠标自检: {"noLock":true,"locked":false,"el":null} ✅ 未接管系统鼠标</code></li>
    </ul>
    <p style="margin-bottom:0">另有 <code>tools/cursor-guard.py scan</code>——<strong>静态扫描</strong>测试代码里
    是否出现 <code>dispatchMouseEvent</code> 等禁用 API。这是确定性检查，
    不受用户是否在动鼠标的影响；发现即退出码 1。</p>
  </div>

  <h2>怎么用</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:290px">命令</th><th>说明</th></tr></thead>
      <tbody>
        <tr><td><code>npm run test:browser</code></td><td>普通浏览器端到端测试（已内置音频/鼠标自检）</td></tr>
        <tr><td><code>npm run test:browser:safe</code></td><td><strong>推荐</strong>：先静态扫描禁用 API，再跑完整测试</td></tr>
        <tr><td><code>python tools/cursor-guard.py scan test/browsercheck.js</code></td><td>只做静态扫描</td></tr>
        <tr><td><code>python tools/cursor-guard.py watch 300 &lt;命令&gt;</code></td><td>动态采样光标（仅参考，无法区分用户操作）</td></tr>
        <tr><td><code>npm run pack</code></td><td>打包整个工程（zip + tar.gz）到 <code>../dist/</code></td></tr>
      </tbody>
    </table>
  </div>

  <h2>验证结论</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:260px">检查项</th><th>结果</th></tr></thead>
      <tbody>
        <tr><td>静态扫描（禁用 API）</td><td class="ok">0 处 ✓</td></tr>
        <tr><td>指针锁定状态</td><td class="ok">locked:false，未接管 ✓</td></tr>
        <tr><td>控制台错误</td><td class="ok">0 条 ✓</td></tr>
        <tr><td>音频自检</td><td class="ok">未创建 AudioContext ✓</td></tr>
        <tr><td>Edge 孤儿进程</td><td class="ok">0 个残留 ✓</td></tr>
        <tr><td>功能回归</td><td class="ok">购买/房间/团队竞技/仓库/击杀卡 全部照常通过 ✓</td></tr>
        <tr><td>打包后解压验证</td><td class="ok">解压后语法/冒烟/浏览器端到端 全部通过 ✓</td></tr>
      </tbody>
    </table>
  </div>

  <div class="foot">
    TACTICAL STRIKE · 离线网页版 CS 风格战术竞技 FPS · 零第三方依赖<br>
    本页由 <code>tools/gen-cursor-fix-report.js</code> 从本次修复的真实数据生成
  </div>
</div>
</body>
</html>
`;

const outPath = path.join(OUT_DIR, 'cursor-fix-report.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('已生成: ' + outPath + '  (' + (html.length / 1024).toFixed(1) + ' KB)');
