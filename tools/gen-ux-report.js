/* 生成「武器手感 / 狙击镜 / 弹痕 / 护甲 / 计分板 / Bot AI」报告
 * 用法：node tools/gen-ux-report.js
 * 产出：dist/ux-report.html（单文件、零外部依赖）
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
<title>TACTICAL STRIKE · 手感、界面与 Bot AI</title>
<style>
  :root{--fg:#e6eef3;--dim:#8ea0ad;--faint:#5d6e7c;--line:rgba(120,160,180,.16);
    --ok:#4fc08a;--bad:#e0705f;--accent:#46c8b8;--warn:#e0a55f;}
  *{box-sizing:border-box}
  body{margin:0;padding:34px 22px 60px;
    background:radial-gradient(1100px 620px at 15% 8%,rgba(70,200,184,.10),transparent 62%),
      linear-gradient(168deg,#0d141b,#0a0e13 60%,#0c1016);
    color:var(--fg);font:15px/1.75 "Segoe UI","Microsoft YaHei",-apple-system,sans-serif}
  .wrap{max-width:1000px;margin:0 auto}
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
  ul{margin:8px 0;padding-left:20px}li{margin:5px 0}
  .tag{display:inline-block;font-size:11px;letter-spacing:.08em;padding:1px 7px;border-radius:999px;
    border:1px solid var(--line);color:var(--dim);margin-right:6px}
</style>
</head>
<body><div class="wrap">
  <h1>手感、界面与 Bot AI</h1>
  <div class="sub">滚轮切枪 · 武器动画 · 狙击镜 · 弹痕 · Tab 计分板 · 护甲 · 击杀栏 · 换边 · Bot 智能</div>

  <div class="verdict">
    <span class="ico">✅</span>
    <span><b>全部完成并验证</b><br>
    <span class="dim">冒烟 27 项新断言全过 · Edge 端到端 0 控制台错误 · 开镜静止 3/3 命中 · Bot 视角抖动 1~2%</span></span>
  </div>

  <h2>1. 操作与武器手感</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:200px">项目</th><th>实现</th></tr></thead>
      <tbody>
        <tr><td><b>滚轮切枪</b></td><td>向前滚看上把、向后滚看下把；自动跳过空槽与没存货的投掷槽；切枪走 0.45s（狙击 0.85s）的收枪延迟</td></tr>
        <tr><td><b>切枪动画</b></td><td>枪身从画面下方抬起、枪口朝下再摆正（缓出曲线），狙击枪更慢</td></tr>
        <tr><td><b>换弹动画</b></td><td>枪身下压侧倾 + 弹匣掉出再插回（<code>magDrop</code> 正弦曲线）</td></tr>
        <tr><td><b>射击抖动</b></td><td>枪口上抬 0.17rad + 向后顶 0.085m + 随机横向晃（<code>vmKick</code> 独立于弹道，纯表现）</td></tr>
        <tr><td><b>匕首挥击</b></td><td>蓄力（右上抬）→ 斜劈（左下扫）→ 收势，三段位姿 + 6 段白色刀光弧线</td></tr>
        <tr><td><b>投掷动画</b></td><td>后收蓄力 → 前送甩出，越过出手点后手里立刻不显示手雷</td></tr>
      </tbody>
    </table>
    <p class="dim" style="font-size:13px;margin-bottom:0">实现方式：视图模型 20+ 个部件统一乘一个 <code>parent</code> 矩阵（绕枪身枢轴旋转 + 平移），
    而不是逐处改坐标 —— 避免漏部件，也方便以后加新动画。</p>
  </div>

  <h2>2. 狙击镜与开镜精度</h2>
  <div class="card">
    <ul>
      <li>纯 CSS 镜筒：一个圆形 <code>div</code> + <code>box-shadow: 0 0 0 100vmax #000</code>，<b>圆外全黑、圆内保持清晰</b>，任何分辨率都不露边</li>
      <li>中心细十字（中间留缺口不挡目标）+ 红色中心点 + 四向密位刻度 + 镜片反光</li>
      <li>开镜时隐藏腰射准星、灵敏度降至 42%；开火后<b>保持开镜</b>（和 AWP 一致），换枪/换弹才退出</li>
      <li><b>精度</b>：开镜且站着不动时 <code>currentSpread()</code> 返回 <b>0</b> —— 子弹严格沿准星中心飞行</li>
    </ul>
    <table>
      <thead><tr><th>状态</th><th>散布</th><th>说明</th></tr></thead>
      <tbody>
        <tr><td>腰射（AWP）</td><td class="bad">2.20°</td><td>跑动还会继续放大</td></tr>
        <tr><td>开镜静止</td><td class="ok">0.00°</td><td>30m 靶子连开 3 枪 <b>3/3 命中</b></td></tr>
        <tr><td>开镜移动</td><td>0.62°</td><td>仍远优于腰射</td></tr>
      </tbody>
    </table>
  </div>

  <h2>3. 弹痕（按表面法线贴花）</h2>
  <div class="card">
    <p style="margin-top:0">旧做法是把 <code>hole</code> 纹理当 billboard 精灵画 —— 从侧面看会「立」在墙上。现在改成
    <b>极薄立方体贴花</b>：法线指向哪个轴就把那个轴压扁到 0.004m，于是墙 / 地面 / 箱子上都是平贴的弹孔。</p>
    <ul>
      <li>命中瞬间额外生成 0.32 秒的灰尘 + 火星（<code>impactfx</code>），打击感更明确</li>
      <li>弹痕保留 26 秒；每发子弹都会留下痕迹，可用来判断敌人火力方向</li>
      <li>用 <code>transparent</code> 批次 + alpha 混合渲染，不写入深度，避免闪烁</li>
    </ul>
  </div>

  <h2>4. 界面</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:190px">功能</th><th>说明</th></tr></thead>
      <tbody>
        <tr><td><b>Tab 计分板</b></td><td>按住显示双方名单：玩家 / 击杀 / 死亡 / 助攻 / K·D / 金钱，按击杀降序，自己那一行高亮，阵亡标灰</td></tr>
        <tr><td><b>击杀信息栏</b></td><td>最多 5 条、5 秒消失、最新在最下面；只有新条目播放入场动画（旧版把 <code>age</code> 拼进签名导致每 100ms 重建 DOM，整栏一直在「抽搐」）</td></tr>
        <tr><td><b>我方阵营三角</b></td><td>自己那一侧比分牌下方显示白色小三角 + 「我方」，半场换边后自动跟随</td></tr>
        <tr><td><b>换边提示</b></td><td>半场横幅提示「你已换到 T 方（恐怖分子）/ CT 方（反恐精英）」并同步比分</td></tr>
      </tbody>
    </table>
  </div>

  <h2>5. 护甲（概率吸伤 + 耐久消耗）</h2>
  <div class="card">
    <table>
      <thead><tr><th>命中部位</th><th>条件</th><th>挡下概率</th><th>效果</th></tr></thead>
      <tbody>
        <tr><td>躯干</td><td>有护甲</td><td class="ok">55%</td><td>70% 伤害转为护甲耐久</td></tr>
        <tr><td>头部</td><td>护甲 + 头盔</td><td class="ok">80%</td><td>74% 伤害转为护甲耐久</td></tr>
        <tr><td>头部</td><td>只有护甲、无头盔</td><td class="bad">0%</td><td>不保护</td></tr>
        <tr><td>腿部</td><td>—</td><td class="bad">0%</td><td>不覆盖</td></tr>
      </tbody>
    </table>
    <p style="margin-bottom:0">挡下时「能挡多少扣多少」，剩余部分才进血（<b>总量守恒</b>）；没挡下也会掉少量磨损。
    实测：100 护甲能吃掉约 4~5 发步枪伤害；戴头盔可以硬扛一枪爆头（护甲直接见底）。</p>
  </div>

  <h2>6. Bot 智能（效用 AI + 感知记忆）</h2>
  <div class="card">
    <p style="margin-top:0">参考业界主流方案（Dave Mark 的 <b>Utility AI</b>、F.E.A.R. 的 <b>GOAP</b>、
    《最后生还者2》的<b>分层感知</b>）做了一次轻量升级 —— 不做完整规划器，但把「随机」换成了「打分」。</p>
    <table>
      <thead><tr><th style="width:170px">问题</th><th>修复</th></tr></thead>
      <tbody>
        <tr><td>视角疯狂抽搐</td><td>瞄准误差原本<b>每帧</b> <code>Math.random()</code>，60Hz 下就是随机噪声。改成<b>持久偏移</b>：每 0.35~0.7 秒重采样一次并平滑收敛 → 翻转率从 ~50% 降到 <b>1~2%</b></td></tr>
        <tr><td>隔墙开枪</td><td>AI 决策在 <code>bot.update</code>，移动在同一帧稍后 —— 可能「决策时看得见、开火时已绕到墙后」。现在<b>真正开火前</b>再验一次视线；且修掉开火门里漏判 <code>wish.fire</code> 的漏洞</td></tr>
        <tr><td>拿着匕首挥空</td><td>弹匣+备弹都空时旧枪仍占着 slot 1，<code>botBuy</code> 以为「已有主武器」不再补枪。改成按<b>弹药是否耗尽</b>判断，并在 TDM 里自动补买</td></tr>
        <tr><td>不会换弹</td><td>实测 145 帧（2.4s）完成换弹、30/60 正确扣备弹；失败原因是上面「弹药耗尽」链路，已一并修好</td></tr>
        <tr><td>行为与态势无关</td><td><code>roll &lt; 0.38 ? push : ...</code> 的随机轮换 → 改为 <b>效用打分</b>：血量、弹药、距离、对手血量、武器类型、队友数量共同决定前压/探头/拉后</td></tr>
        <tr><td>听到枪声发呆</td><td>没有目标但 6.5 秒内听到枪声 → 主动前往声源查探（感知记忆）</td></tr>
      </tbody>
    </table>
    <p class="dim" style="font-size:13px;margin-bottom:0">落地时的取舍：完整 GOAP 需要动作前置条件/效果表与规划搜索，对本项目（零依赖、单文件引擎）过重；
    效用打分能以几十行代码拿到「行为与态势相关」的主要收益，且可测、可调。</p>
  </div>

  <h2>7. 其它修复</h2>
  <div class="card">
    <ul>
      <li><b>切出浏览器不再暂停</b>：<code>visibilitychange</code> / <code>blur</code> 引起的指针锁定丢失不再触发 <code>pause()</code>，回到页面自动重新锁定；ESC 仍然是主动暂停</li>
      <li><b>换边比分不跟随</b>：换边时只换了 <code>teams</code> 与实体阵营，<code>score.T/CT</code> 没换 → 已同步交换</li>
      <li><b>C4 安放后 CT 全灭不判胜</b>：<code>checkWinConditions</code> 在 <code>planted</code> 分支只判了 T 全灭就 return，现在 CT 全灭立即判 T 胜</li>
    </ul>
  </div>

  <h2>8. 验证</h2>
  <div class="card">
    <table>
      <thead><tr><th style="width:250px">项目</th><th>结果</th></tr></thead>
      <tbody>
        <tr><td>语法检查</td><td class="ok">47 个文件全部通过</td></tr>
        <tr><td>冒烟测试</td><td class="ok">新增 27 项断言全过（含护甲概率、换边比分、击杀栏条数/过期、开镜精度）</td></tr>
        <tr><td>Edge 端到端</td><td class="ok">0 控制台错误；滚轮 1→2→1；开镜 3/3 命中；弹痕 1 个（法线 0,1,0）</td></tr>
        <tr><td>Bot 视角抖动</td><td class="ok">翻转率 1~2%，单帧最大 87mrad（上限 135mrad）</td></tr>
        <tr><td>Bot 隔墙开火</td><td class="ok">0 次（30 秒 4 Bot 混战）</td></tr>
        <tr><td>Bot 拿刀时长</td><td class="ok">90 秒混战 0 秒</td></tr>
      </tbody>
    </table>
  </div>

  <p class="dim" style="font-size:12.5px;margin-top:26px">TACTICAL STRIKE · 离线网页版战术竞技 · 零外部依赖</p>
</div></body></html>`;

fs.writeFileSync(path.join(OUT_DIR, 'ux-report.html'), html, 'utf8');
console.log('已生成 dist/ux-report.html  (' + (html.length / 1024).toFixed(1) + ' KB)');
