# TACTICAL STRIKE 2.0 架构说明（多平台 / 银河麒麟可用性）

> 本文回答「应该采用怎样的架构，才能保证在国产 Linux（银河麒麟 Kylin）上也稳定可用」，
> 并说明 2.0 版本在地图、人物模型、Bot AI 与手机端的改造边界。麒麟上的具体操作步骤见
> [KYLIN.md](KYLIN.md)。

## 1. 结论：继续走「零依赖静态网页 + 运行时能力分级」

2.0 不引入 Electron、不引入构建工具、不引入任何原生二进制或 npm 运行时依赖，仍然是一个
**由 `index.html` 直接加载的纯静态资源目录**：

- 全部美术（贴图、地图、枪械与人物模型、音效、音乐）在运行时程序化生成，目录里没有需要
  解码的大资源文件；
- 纯原生 JavaScript（ES2017，IIFE + 全局命名空间），不使用 `import/export`、不使用
  `?.` / `??` / `async`，也不使用 WebAssembly / WebGPU / SIMD；
- 渲染器优先使用 WebGL2，缺少时自动回退到 WebGL1（图集纹理 + `ANGLE_instanced_arrays`），
  再不行给出明确的中文失败原因。

对银河麒麟这类国产 Linux 桌面来说，这套架构的核心优势是**架构无关**：x86_64、ARM64
（飞腾 / 鲲鹏）、LoongArch（龙芯）上跑的都是同一份 JS，唯一依赖是系统自带的浏览器与
它的 WebGL 驱动。不需要为每种 CPU 架构单独编译、单独分发。

### 被否决的方案

| 方案 | 否决原因 |
| --- | --- |
| Electron / Tauri 打包桌面版 | 每个 CPU 架构都要单独构建、体积上百 MB，麒麟的龙芯 / 飞腾上生态与依赖不全，升级和分发都更麻烦 |
| 原生 C++ / Rust + OpenGL | 需要交叉编译工具链与各架构依赖库，零依赖离线分发不现实 |
| 服务端渲染 / 在线版 | 用户要求离线可运行，且麒麟机器常处于内网 |
| WebAssembly 渲染/物理 | 需要工具链与多架构产物，收益远小于复杂度 |
| 强制 WebGL2 | 国产化环境的显卡驱动版本参差不齐，很多机器只有 WebGL1 或走软件渲染（llvmpipe），强制 WebGL2 等于直接打不开 |

## 2. 架构分层

```
index.html / styles.css            ← 唯一入口，静态页面与样式
  └─ js/util/device.js             ← 设备/平台探测（触屏、操作系统、麒麟识别）
  └─ js/util/math.js, rng.js       ← 数学与确定性随机
  └─ js/engine/glutil.js           ← 着色器/程序/矩阵等 GL 辅助
  └─ js/engine/textures.js         ← 47 层程序化贴图 + WebGL2 纹理数组 / WebGL1 图集
  └─ js/engine/renderer.js         ← 渲染器：WebGL2 优先 / WebGL1 回退 / 能力探测 / 画质分级
  └─ js/engine/nav.js              ← 路网构建与寻路
  └─ js/game/maps.js               ← 四张程序化地图
  └─ js/game/weapons.js, mods.js   ← 武器与改装件数据
  └─ js/game/collision.js          ← 碰撞与可见性
  └─ js/game/entities.js           ← 玩家/Bot 实体、人物模型、枪械积木、第一人称视图模型
  └─ js/game/bots.js               ← Bot AI
  └─ js/game/grenades.js           ← 投掷物
  └─ js/game/match.js              ← 回合、经济、下包/拆弹、战绩
  └─ js/game/buymenu.js, js/game/...  
  └─ js/audio/*.js, js/net/*.js    ← WebAudio 程序化音效/音乐；回环/局域网/BroadcastChannel
  └─ js/ui/*.js                    ← HUD、军械库、主菜单
  └─ js/main.js                    ← App 状态机、输入、主循环、观战
```

整个游戏通过 `window` 上的对象互相调用（`M`、`Device`、`TEX`、`Renderer`、`NAV`、`MAPS`、
`WEAPONS`、`MODS`、`COL`、`Entity`、`BotController`、`MATCH` …），加载顺序由
`index.html` 固定，**没有模块加载器，也没有构建步骤**。

## 3. 渲染能力分级（多平台可用性的核心）

启动时 `Renderer.init(canvas)` 按以下顺序尝试，并记录 `R.glVersion`（`webgl2` / `webgl1`）、
`R.caps`、`R.isSoftware` 与失败原因 `R.failReason`：

1. **WebGL2（首选）**：纹理数组（`TEXTURE_2D_ARRAY`，逐层 mipmap，无图集渗色）、
   原生 VAO、原生实例化、GLSL ES 3.00。
2. **WebGL1 回退**：GLSL ES 1.00；贴图改用 `TEX.buildAtlas(gl)` 生成的 8 列 `TEXTURE_2D`
   图集（层 `i` 在列 `i % 8`、行 `floor(i / 8)`，片元内按 `(offset + fract(uv)) / (8, rows)`
   取样并做半像素内缩避免渗色）；实例化使用 `ANGLE_instanced_arrays`，没有该扩展时逐实例
   循环绘制；VAO 使用 `OES_vertex_array_object` 或每次手动绑定；mipmap 关闭，线性过滤。
3. **全部失败**：把 `R.failReason` 显示在菜单状态栏，提示用户更新浏览器或开启硬件加速。

**软件渲染探测**：通过 `WEBGL_debug_renderer_info` 读取 GPU 标识，命中
`llvmpipe|softpipe|swiftshader|software|mesa|virtualbox|vmware` 判定为 `R.isSoftware`。
`R.recommendedQuality()` 给出建议画质：

| 环境 | 建议画质 |
| --- | --- |
| 真实 GPU + WebGL2 | `high` |
| 真实 GPU + WebGL1 | `medium` |
| 软件渲染（llvmpipe / SwiftShader 等，麒麟无独显或驱动缺失时常见） | `low` |

画质档位沿用现有 `QUALITY` 表：`low` 渲染缩放 0.60、`medium` 0.85、`high` 1.00（并相应
调整雾密度）。手机触屏模式额外把渲染分辨率封顶在 85%，用户手动设置分辨率时会覆盖回来。
设置项里的「画质」新增「自动」档：未手动指定时跟随 `R.recommendedQuality()`。

## 4. 启动路径

```
双击 index.html（file://）
  或 tools/kylin/start-kylin.sh（先起本地 http 静态服务，再挑一个可用浏览器打开）
      │
      ├─ App.init()：读设置 → 设备/触屏判定（打 body.touch-mode）
      ├─ Renderer.init()：WebGL2 → WebGL1 → 失败提示（带 failReason）
      ├─ 应用画质：设置=自动 → R.recommendedQuality()；触屏再封顶 85%
      ├─ 菜单 → 房间 → 对局
      └─ 主循环：固定 60Hz 逻辑 + 按需渲染
```

`file://` 下没有网络请求；音频在用户首次手势后解锁；后台驱动优先用 Worker，被
`file://` / CSP 拦住时自动退回主线程 `setInterval`。若某台麒麟机器上的浏览器对
`file://` 限制较多（Worker、localStorage 等），用 `tools/kylin/start-kylin.sh` 走本地
HTTP 即可，玩法与桌面 Chrome 完全一致。

## 5. 银河麒麟（Kylin）上的浏览器与驱动现实

- 麒麟 V10 自带浏览器通常是 Chromium 内核的麒麟浏览器，或用户自行安装的
  Firefox ESR / Chrome / Chromium；本作的 JS 级别是 ES2017，Chromium 58+ / Firefox 52+
  均可运行，不需要任何新语法。
- 麒麟上的图形栈可能是 Mesa（含 llvmpipe 软件渲染）或厂商闭源驱动。**WebGL2 不是必然
  存在**，尤其在龙芯 / 飞腾机型、虚拟机、远程桌面、没有装显卡驱动的机器上；因此 2.0 的
  WebGL1 回退是硬需求，而不是锦上添花。
- 某些浏览器默认关闭 WebGL 或限制 GPU 进程：启动脚本会带
  `--enable-webgl --ignore-gpu-blocklist` 等参数，并在文档里给出在浏览器 GPU 信息页确认
  硬件加速是否开启的方法。
- 全部资源走程序化生成，没有外部字体、图片、音频文件，不会因缺少字体/解码库出问题。

## 6. 手机端：只做低风险适配，不投入重做

- 触屏虚拟按键、竖屏旋转提示、触屏 HUD 重排已经存在，本次只做安全区（刘海/挖孔）与
  防误触、防页面回弹/双击缩放等样式级适配；
- 画质自动档在触屏上封顶，并保留玩家手动设置；
- 触屏模式继续不启用指针锁定，桌面键鼠逻辑不受影响。

## 7. 测试与验证

- `test/*.js`：约 35 个无头脚本（`vm.runInContext` + DOM 桩），覆盖物理、碰撞、寻路、
  四张地图连通性与多 seed 对局、Bot 视野/情报/伤害审计、枪械积木审计、UI 流程等；
- `test/browsercheck.js`：通过 CDP 驱动真实浏览器（本机 Edge）端到端验证并截图；
- `tools/kylin/` 下提供启动与诊断脚本，`docs/KYLIN.md` 提供操作与排障说明。

## 8. 已知边界

- WebGL1 下没有纹理数组，图集会在格子边缘有极小的采样损失（已用半像素内缩控制）；
  mipmap 关闭会略微增加远距离贴图噪点，属可接受折中。
- 软件渲染下即使 low 档，分辨率缩放后帧率仍取决于 CPU，建议 1280×720 窗口游玩；
  文档会给出预期与建议。
- 本作的联机仍是局域网 / 同浏览器标签 / WebSocket 房间，不依赖公网服务。
