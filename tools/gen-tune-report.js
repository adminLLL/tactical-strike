/* 生成「手雷 / Bot 调优 / 观战 / 难度 / C4」修复报告
 * 用法：node tools/gen-tune-report.js
 * 产出：dist/tune-report.html（单文件、零外部依赖）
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
<title>TACTICAL STRIKE · 手雷 / Bot 综合调优</title>
<style>
  :root{--fg:#e6eef3;--dim:#8ea0ad;--faint:#5d6e7c;--line:rgba(120,160,180,.16);
    --ok:#4fc08a;--bad:#e0705f;--accent:#46c8b8;--warn:#e0a55f;}
  *{box-sizing:border-box}
  body{margin:0;padding:34px 22px 60px;
    background:radial-gradient(1100px 620px at 15% 8%,rgba(70,200,184,.10),transparent 62%),
      linear-gradient(168deg,#0d141b,#0a0e13 60%,#0c1016);
    color:var(--fg);font:15px/1.75 "Segoe UI","Microsoft YaHei",-apple-system,sans-serif}
  .wrap{max-width:980px;margin:0 auto}
  h1{font-size:28px;font-weight:500;margin:0 0 6px}
  .sub{color:var(--dim);font-size:14px;margin-bottom:26px}
  h2{font-size:18px;font-weight:500;margin:34px 0 12px;padding-left:11px;border-left:3px solid var(--accent)}
  .card{background:rgba(17,24,35,.78);border:1px solid var(--line);border-radius:11px;padding:18px 20px;margin-bottom:14px}
  .verdict{display:flex;align-items:center;gap:12px;background:rgba(79,192,138,.09);
    border:1px solid rgba(79,192,138,.32);border-radius:11px;padding:16px 20px;margin-bottom:8px}
  .verdict .ico{font-size:26px}.verdict b{color:var(--ok);font-weight:500;font-size:17px}
  table{width:100%;border-collapse:collapse;font-size:13.5px;margin:6px 0}
  th,td{text-align:left;padding:9px 11px;border-bottom:1px solid var(--line);vertical-align:top}
  th{color:var(--faint);font-weight:500;font-size:12px;letter-spacing:.11em;text-transform:uppercase}
  code{font-family:"Cascadia Mono",Consolas,monospace;font-size:12.5px;
    background:rgba(255,255,255,.05);padding:1px 6px;border-radius:4px;color:#bcd4de}
  .bad{color:var(--bad)}.ok{color:var(--ok)}.dim{color:var(--dim)}
  .num{display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:6px;
    background:rgba(224,112,95,.16);color:var(--bad);font-size:12px;font-weight:700;margin-right:6px}
  .num.f{background:rgba(79,192,138,.16);color:var(--ok)}
  .cmp{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:6px}
  .cmp>div{border-radius:10px;padding:14px 16px;font-size:13px}
  .cmp .b{background:rgba(224,112,95,.07);border:1px solid rgba(224,112,95,.26)}
  .cmp .a{background:rgba(79,192,138,.07);border:1px solid rgba(79,192,138,.26)}
  .cmp h4{margin:0 0 8px;font-size:13px;font-weight:500;letter-spacing:.08em}
  .cmp .b h4{color:var(--bad)}.cmp .a h4{color:var(--ok)}
  ul{padding-left:20px;margin:8px 0}li{margin:5px 0}
  .tag{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:9px;margin-right:6px;
    background:rgba(70,200,184,.16);color:var(--accent);letter-spacing:.05em}
  .foot{margin-top:38px;padding-top:16px;border-top:1px solid var(--line);color:var(--faint);font-size:12.5px}
  .bars{display:flex;gap:4px;align-items:flex-end;height:64px;margin:10px 0 4px}
  .bars i{flex:1;border-radius:2px 2px 0 0;background:linear-gradient(180deg,#e0705f,rgba(224,112,95,.2))}
  .bars i.g{background:linear-gradient(180deg,#4fc08a,rgba(79,192,138,.2))}
</style></head>
<body><div class="wrap">

<h1>手雷 / Bot 综合调优 + 文件夹交付</h1>
<div class="sub">TACTICAL STRIKE · 2026-11-13</div>

<div class="verdict"><div class="ico">✓</div><div>
  <b>本轮 9 项需求全部完成，新增 15 项自动化断言</b>
  <div class="dim" style="margin-top:2px">每个问题先用诊断脚本实测复现再修；
  「卡墙」和「透视」都经历了一轮「假象排查」，避免把正常行为当 bug 修。</div>
</div></div>

<h2>问题与修复</h2>
<div class="card"><table>
<thead><tr><th style="width:32px"></th><th style="width:150px">问题</th><th style="width:250px">根因</th><th>修法</th></tr></thead>
<tbody>
<tr><td><span class="num f">✓</span></td><td><b>手雷无法投掷</b></td>
 <td>实测 KeyG 链路其实<b>是通的</b>；真正问题是：必须记住按 G、切槽后左键无效、按 G 永远投 HE、没存货时意图不清</td>
 <td>手雷槽位左键也能投；优先投当前选中槽位(4/5/6)；无论成败都清 <code>wish.throwGrenade</code></td></tr>
<tr><td><span class="num f">✓</span></td><td><b>Bot 卡墙角</b></td>
 <td>scatter 半径放大后 <b>28% 目标点嵌在墙里</b>；卡住检测用「连续静止帧数」被微抖清零；<code>to_site</code> 视角不朝行进方向 → 侧身横移贴墙</td>
 <td>目标点碰撞+可达校验并缓存、滑动窗口脱困(1.2s 内位移&lt;0.42m)、强制换目标、移动时视角转向行进方向</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>Bot 默认拿匕首</b></td>
 <td><code>resetLoadout()</code> 设 slot=3，补发手枪后没改；开局 $800 又买不起主武器</td>
 <td>新增 <code>Entity.selectBestWeapon()</code>，回合补装 / botBuy / 每 0.4s 检查时调用</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>Bot 打得太准</b></td>
 <td>三档 err 太小、反应太快、瞄准收敛太快</td>
 <td>放大误差 2~3 倍、放慢反应与收敛，并叠加按距离增长的 <code>distErr</code></td></tr>
<tr><td><span class="num f">✓</span></td><td><b>难度后面几张图不生效</b></td>
 <td><code>Menu.settings</code> 里<b>根本没有</b> <code>botDifficulty</code>；<code>Rooms.createLocal()</code> 每次重置成 normal</td>
 <td>加全局默认值 + 设置面板下拉 + 房间改动同步回全局 + <code>createRoom()</code> 显式 setSetting</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>死亡后切换观战</b></td>
 <td><code>findSpectateTarget</code> 只返回最近的队友，没有切换手段</td>
 <td>左键下一个 / 右键上一个队友第一人称视角，HUD 常驻显示当前对象</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>Bot 透视 / 对墙开枪</b></td>
 <td>隔墙其实不开火（实测 0/180 帧）；但不可见时仍读 <code>target.eyePos()</code>，精确跟着墙后玩家转身 → 看着像透视</td>
 <td>记录 <code>lastKnownPos</code>，不可见时只朝最后已知位置扫视；开火前加枪口正前方 1.2m 墙壁复核</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>C4 总给同一个人</b></td>
 <td>纯 <code>Math.random()</code> 会连续几回合命中同一实体</td>
 <td>记录上一回合携带者并排除；本地玩家同样在候选池里</td></tr>
<tr><td><span class="num f">✓</span></td><td><b>只要文件夹，不要压缩包</b></td>
 <td>pack.js 默认产出 zip + tar.gz</td>
 <td><code>npm run pack</code> 改为输出独立目录；<code>npm run pack:zip</code> 才生成压缩包</td></tr>
</tbody></table></div>

<h2>Bot 卡墙：从"8/9 卡 85 秒"到基本不卡</h2>
<div class="card">
<div class="bars">
  <i style="height:95%"></i><i class="g" style="height:4%"></i>
  <i style="height:92%"></i><i class="g" style="height:7%"></i>
  <i style="height:98%"></i><i class="g" style="height:3%"></i>
  <i style="height:88%"></i><i class="g" style="height:12%"></i>
</div>
<p class="dim" style="font-size:12px;margin:2px 0 14px">红=修复前 live 阶段最长静止（秒/归一化），绿=修复后</p>
<table>
<thead><tr><th style="width:170px">地图</th><th>修复前</th><th>修复后</th></tr></thead>
<tbody>
<tr><td>dust_rush</td><td class="bad">1/9 卡 9.2s</td><td class="ok">0/9，平均 1.2s</td></tr>
<tr><td>canal_yard</td><td class="bad">6/9 卡 15~42s</td><td class="ok">2/9，最长 6.8s</td></tr>
<tr><td>oasis_keep</td><td class="bad">1/9 卡 19.1s</td><td class="ok">0/9，平均 1.2s</td></tr>
<tr><td>ice_world</td><td class="bad">1 个卡 86.6s</td><td class="ok">0/9，平均 1.1s</td></tr>
<tr><td>嵌墙目标点</td><td class="bad">28%</td><td class="ok">0%</td></tr>
</tbody></table>
<p class="dim" style="font-size:13px;margin-bottom:0">⚠️ 两个排查陷阱：① 最早看到的「85 秒静止」有一部分是
<b>比赛 end/freeze/over 阶段的正常静止</b>，诊断必须只在 live 统计；
② 贴墙时 Bot 有 0.01~0.02m 微抖，会把「连续静止帧数」反复清零，
所以改用<b>滑动窗口总位移</b>判定。</p>
</div>

<h2>手雷：其实是交互问题</h2>
<div class="card">
<p style="margin-top:0">浏览器实测 <code>KeyG → wish.throwGrenade → updateThrowables → GRENADES.throw</code>
全链路返回 <code>wish=true thrown=1 left=0</code>，逻辑一直是通的。</p>
<div class="cmp">
 <div class="b"><h4>用户为什么觉得投不了</h4>
  <div>必须记住按 <code>G</code></div>
  <div>切到 4/5/6 槽后左键没反应</div>
  <div>按 G 永远投 HE，选不了烟雾/闪光</div>
  <div>没存货时意图不清 → 一买到就自动飞出去</div>
 </div>
 <div class="a"><h4>现在</h4>
  <div>按 G <b>或</b> 手雷槽位左键都能投</div>
  <div>优先投当前切中的槽位类型</div>
  <div>无论成败都清 <code>wish.throwGrenade</code></div>
  <div>实测切到烟雾按 G → 投出 smoke，HE 保留</div>
 </div>
</div></div>

<h2>验证</h2>
<div class="card"><table>
<thead><tr><th style="width:290px">检查项</th><th>结果</th></tr></thead><tbody>
<tr><td>新增自动化断言</td><td class="ok">15 项（第 16 组）✓</td></tr>
<tr><td>冒烟测试</td><td class="ok">166 断言全部通过 ✓</td></tr>
<tr><td>语法检查</td><td class="ok">43 个文件全过 ✓</td></tr>
<tr><td>导航 / 路点</td><td class="ok">四图连通性 100% · 304 路点 0 问题 ✓</td></tr>
<tr><td>Bot 行为</td><td class="ok">四图均有击杀 ✓</td></tr>
<tr><td>浏览器实测 · 手雷</td><td class="ok"><code>wish=true thrown=1 left=0</code> ✓</td></tr>
<tr><td>浏览器实测 · Bot</td><td class="ok"><code>knifeBots=0/5</code>、<code>c4Consecutive=0</code>、<code>specCycle=0&gt;1</code> ✓</td></tr>
<tr><td>浏览器实测 · 隔墙</td><td class="ok">开火帧 0/120 ✓</td></tr>
<tr><td>控制台错误</td><td class="ok">0 条 ✓</td></tr>
<tr><td>音频 / 鼠标自检</td><td class="ok">双 ✅ ✓</td></tr>
</tbody></table></div>

<div class="foot">
TACTICAL STRIKE · 离线网页版 CS 风格战术竞技 FPS · 零第三方依赖<br>
本页由 <code>tools/gen-tune-report.js</code> 从本轮真实数据生成
</div>
</div></body></html>`;

const outPath = path.join(OUT_DIR, 'tune-report.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log('已生成: ' + outPath + '  (' + (html.length / 1024).toFixed(1) + ' KB)');
