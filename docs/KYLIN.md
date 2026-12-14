# TACTICAL STRIKE 在银河麒麟（国产 Linux 桌面）上的运行指南

本文面向银河麒麟桌面版（V10 / V10 SP1 / openKylin，以及统信 UOS、Deepin 等 Debian/Ubuntu 系国产桌面）用户，说明如何启动游戏、需要什么环境、渲染器如何自动降级，以及常见问题怎么处理。

TACTICAL STRIKE 是零依赖、可离线运行的纯前端游戏：所有贴图、地图几何、音效都在浏览器里运行时生成，不联网、不需要安装、不需要 Node.js。你只需要一个带 WebGL 的浏览器和项目目录。

---

## 1. 运行方式

### 方式 A：直接双击 `index.html`

这是最简单的用法：在文件管理器里进入项目目录，双击 `index.html`，用系统默认浏览器打开即可（地址形如 `file:///.../index.html`）。

- 优点：零依赖、零配置，离线可用。
- 前提：浏览器的 `file://` 页面允许运行本地脚本（本项目不加载任何外部资源、不使用 `fetch` / `XMLHttpRequest`，一般不会被同源策略拦）。
- 如果双击后页面空白、控制台报策略/权限错误，或浏览器把本地文件当成不受信任页面，请改用方式 B。

### 方式 B：启动脚本（推荐给不熟悉终端的用户）

```bash
chmod +x tools/kylin/start-kylin.sh tools/kylin/serve.sh   # 从 Windows 拷贝后首次需要
tools/kylin/start-kylin.sh
```

脚本会：

1. 依次探测 `chromium`、`chromium-browser`、`google-chrome`、`kylin-browser`、`kylinbrowser`、`deepin-browser`、`qaxbrowser`、`microsoft-edge`、`firefox`、`firefox-esr` 等浏览器；
2. 默认先用 `file://` 打开 `index.html`（与双击等价）；
3. 如果浏览器进程以非 0 状态退出，自动回退：用 `python3 -m http.server` 在 `127.0.0.1:8080` 起本地静态服务器，再用浏览器打开 `http://127.0.0.1:8080/index.html`；
4. 给 Chromium 系浏览器带上 WebGL 启动参数：
   `--enable-webgl --ignore-gpu-blocklist --enable-webgl-draft-extensions --enable-unsafe-swiftshader`；
5. 打印一份诊断信息：系统、CPU 架构、桌面会话、浏览器、启动参数、是否检测到硬件加速相关参数、`lspci` 显卡、`glxinfo` 渲染器（如果安装了 `mesa-utils`）等。

常用选项：

```bash
tools/kylin/start-kylin.sh --file            # 只用 file://（失败不自动回退）
tools/kylin/start-kylin.sh --serve           # 直接起本地 HTTP 服务器再打开
tools/kylin/start-kylin.sh --serve --port 9000
tools/kylin/start-kylin.sh --browser /usr/bin/chromium
tools/kylin/start-kylin.sh --help
```

环境变量：

- `KYLIN_EXTRA_FLAGS="..."`：追加给 Chromium 系浏览器的参数。例如驱动显示异常时可能需要 `--use-gl=egl` 或 `--use-angle=gl`，请一次只加一个、确认有效再保留（不要默认加，不同显卡/驱动上可能反而黑屏或崩溃）。
- `KYLIN_SKIP_FORCE_WEBGL=1`：不让 Firefox 启动 profile 强制启用 WebGL（只使用 Firefox 默认设置）。
- `KYLIN_BROWSER=/path/to/browser`：不通过 `--browser` 时的浏览器路径兜底。

> 说明：`--enable-unsafe-swiftshader` 只用于让 Chromium 在硬件 WebGL 不可用时还能用软件渲染兜底（画质会被推荐为 low）。它不是"开启硬件加速"，真正的硬件加速取决于显卡驱动和浏览器设置。

### 方式 C：只起本地 HTTP 服务

```bash
tools/kylin/serve.sh            # 默认 127.0.0.1:8080
tools/kylin/serve.sh 9000       # 换端口
HOST=0.0.0.0 tools/kylin/serve.sh 8080   # 允许局域网其它机器访问（注意安全）
```

然后在浏览器打开 `http://127.0.0.1:8080/index.html`。`serve.sh` 优先找 `python3`（找不到时尝试 Python 3 的 `python`）。按 `Ctrl+C` 停止。

> 端口被占用时换一个端口，例如 `--port 8081` 或 `tools/kylin/serve.sh 8081`。

### 方式 D：其它静态服务器

`file://` 受限时也可以用 nginx、caddy、Node 的 `http-server` 等把项目目录作为静态根提供，访问 `/index.html` 即可。游戏本身不依赖任何服务器端接口。

---

## 2. 硬件与浏览器要求

### 浏览器

| 浏览器 | 支持情况 | 说明 |
|---|---|---|
| Chromium / Google Chrome / Microsoft Edge（较新版本） | 最佳 | 首选 WebGL2；启动脚本会带 WebGL 参数 |
| 银河麒麟自带浏览器（kylin-browser）/ Deepin 浏览器等 Chromium 系 | 一般可用 | 取决于内置 Chromium 内核版本和 GPU 驱动；内核过旧可能只能走 WebGL1 或失败 |
| Firefox / Firefox ESR | 可用 | WebGL 由 Firefox 自身管理；启动脚本用临时 profile 写入 WebGL 首选项，若无效可在 `about:config` 里设置 `webgl.force-enabled = true` |
| 其它非常旧或定制内核浏览器 | 不保证 | 需要至少支持 WebGL1；若连 WebGL1 都没有则无法运行 |

建议使用项目目录里能获得的较新版本 Chromium / Firefox。游戏要求浏览器支持：

- **首选**：WebGL2（GLSL ES 3.00、`TEXTURE_2D_ARRAY`、原生实例化与 VAO、32 位索引）；
- **回退**：WebGL1（GLSL ES 1.00、`TEXTURE_2D` 图集、`ANGLE_instanced_arrays` / `OES_vertex_array_object` / `OES_element_index_uint` 扩展；缺少实例化扩展时逐实例绘制）。

### 图形环境

- 需要一个能创建 WebGL 上下文的浏览器（桌面会话为 X11 或 Wayland 均可）。
- 硬件加速推荐开启；没有硬件加速时 Chromium 可能使用软件渲染 `SwiftShader`，Mesa 环境可能使用 `llvmpipe`，游戏仍可运行，但会被建议使用 **low** 画质。
- 不要求独立显卡：核显（Intel / AMD）即可；没有可用 GPU 驱动时会退化为软件渲染。
- 内存建议至少 2 GB 可用；分辨率越高越吃填充率。
- 纯离线运行：不需要网络、不需要 Node.js、不需要 Python（只有 `--serve` 回退服务器需要 python3）。

### 国产 CPU 架构

银河麒麟可能运行在 x86_64、aarch64（飞腾/鲲鹏等）、loongarch64（龙芯）等架构上：

- 浏览器与 Mesa 驱动必须安装对应架构的包；
- 龙芯/飞腾等平台上若没有可用的硬件 GPU 驱动，通常会落到软件渲染（llvmpipe），这属于正常现象，能运行但帧率较低，请按第 5 节降低画质；
- 这些架构上不要盲目加 `--use-gl=...` / `--use-angle=...` 之类参数，不同 Mesa 版本行为可能不同；先用启动脚本默认参数，确认 `about:gpu` / `glxinfo -B` 后再针对性调整。

---

## 3. 渲染降级链与诊断字段

渲染器（`js/engine/renderer.js`）按以下顺序自动尝试：

```
WebGL2（首选，行为与原版完全一致）
   ↓ 创建 webgl2 上下文失败 / 初始化失败
WebGL1（GLSL ES 1.00 + 纹理图集 + 扩展）
   ↓ 仍失败
初始化失败：R.failReason 给出中文原因
```

### 3.1 WebGL2 路径

- 上下文：`canvas.getContext('webgl2', opts)`；
- 着色器：4 套 GLSL ES 3.00 程序（静态关卡 / 实例化实体 / 精灵 / 天空）；
- 纹理：`TEX.build(gl)` 返回的 `TEXTURE_2D_ARRAY`（47 层 256×256 程序化贴图）；
- 实例化：原生 `gl.drawElementsInstanced` / `gl.drawArraysInstanced` + `vertexAttribDivisor`；
- VAO：原生 `gl.createVertexArray`；
- 索引：32 位（`UNSIGNED_INT`）。

### 3.2 WebGL1 回退路径

- 上下文：`getContext('webgl', opts) || getContext('experimental-webgl', opts)`；
- 着色器：同样 4 套效果，改写为 GLSL ES 1.00（`attribute` / `varying` / `texture2D` / `gl_FragColor`）；片元精度在 `GL_FRAGMENT_PRECISION_HIGH` 可用时用 highp，否则用 mediump 兜底；fog、光照、uniform 语义与 WebGL2 一致；
- 纹理：`TEX.buildAtlas(gl)` 返回的 `TEXTURE_2D` 图集，契约：

  ```js
  { tex, cols: 8, rows: Math.ceil(layers / 8), layers, names, size: 256 }
  ```

  第 `i` 层位于 `col = i % 8`，`row = Math.floor(i / 8)`。片元里先把 UV 用 `fract()` 取格内平铺坐标，再对格子做半像素内缩（`0.5 / size`），避免线性过滤采样到相邻格子造成边缘渗色；图集不生成 mipmap；
- 实例化：
  - 有 `ANGLE_instanced_arrays`：用 `vertexAttribDivisorANGLE` + `drawElementsInstancedANGLE` / `drawArraysInstancedANGLE`；
  - 没有该扩展：退化为**逐实例循环绘制**——每次 `drawElements` 前通过 `vertexAttrib4f/1f` 常量顶点属性传入该实例的矩阵、层号、颜色，然后单独画一个立方体；
- VAO：
  - 有 `OES_vertex_array_object`：使用扩展 VAO；
  - 没有：每次绘制前手动 `bindBuffer` + `enableVertexAttribArray` + `vertexAttribPointer`；
- 索引：有 `OES_element_index_uint` 用 32 位索引；没有则用 16 位索引（当前七张地图顶点数均小于 65535，满足 16 位上限；若未来地图超过上限且扩展缺失，会在控制台报错并跳过静态关卡绘制）。

> 回退完全是自动的，玩家无需选择。`Renderer.glVersion` 会是 `'webgl2'` 或 `'webgl1'`。

### 3.3 渲染器诊断字段（供页面/HUD/控制台排查）

初始化后可在浏览器控制台查看 `Renderer`：

| 字段 | 含义 |
|---|---|
| `Renderer.gl` | 当前 WebGL 上下文（未初始化时为 `null`） |
| `Renderer.glVersion` | `'webgl2'` 或 `'webgl1'`；未初始化为 `null` |
| `Renderer.caps` | `{ webgl2, webgl1, instanced, vao, uint32Index, texArray, atlas }` |
| `Renderer.failReason` | 初始化失败时的中文原因（成功后为空字符串） |
| `Renderer.isSoftware` | 是否检测为软件渲染 |
| `Renderer.gpuRenderer` | 从 `WEBGL_debug_renderer_info` 或 `RENDERER` 取到的 GPU 字符串 |
| `Renderer.recommendedQuality()` | 推荐画质：`'high'` / `'medium'` / `'low'` |
| `Renderer.quality` | 当前画质（默认 `'medium'`） |

常见 `failReason`：

- `当前浏览器或显卡驱动不支持 WebGL（WebGL2 与 WebGL1 均不可用），请启用硬件加速或更换浏览器`
- `纹理图集不可用`（WebGL1 回退时 `TEX.buildAtlas` 不存在或返回空）
- `纹理图集尺寸超出显卡上限（... > ...）`
- `纹理构建器不可用（TEX 未加载）`（WebGL2）
- `着色器编译/链接失败：...`（带具体阶段/着色器 tag 与驱动日志摘要）
- `WebGL 上下文已丢失，请刷新页面或重启浏览器`

`Renderer.init(canvas)` 可重复调用（上下文恢复/重试），每次会先释放上一次已创建的程序、缓冲、VAO、纹理，不泄漏。

---

## 4. 软件渲染与推荐画质

渲染器会尝试用 `WEBGL_debug_renderer_info` 的 `UNMASKED_RENDERER_WEBGL`（取不到时退回 `gl.RENDERER`）判断是否软件渲染，并设置 `Renderer.isSoftware`。

- 明确属于软件/虚拟 GPU 的字符串一律判定为软件渲染：`llvmpipe`、`softpipe`、`swiftshader`、`software`、`virtualbox`、`vmware`。
- `mesa` 需要特别处理：银河麒麟等 Linux 桌面上，**真实 Intel/AMD 显卡走 Mesa 开源驱动时 renderer 字符串里也会带 "Mesa"**（例如 `ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 ...)`）。如果简单地把含 `mesa` 的字符串全判成软件渲染，会把真显卡误降为 low。因此实现上：
  - 命中 `llvmpipe` / `softpipe` / `swiftshader` / `software` / `virtualbox` / `vmware` → 直接算软件渲染；
  - 仅命中 `mesa` 时，若字符串里还能找到硬件厂商特征（`Intel`、`AMD`、`NVIDIA`、`GeForce`、`Radeon`、`Iris`、`nouveau`、`Mali`、`Adreno`、`Apple`、`PowerVR` 等）则视为真实 GPU；否则视为软件渲染。

`Renderer.recommendedQuality()` 规则：

| 环境 | 推荐画质 |
|---|---|
| `R.isSoftware` 为 true（软件渲染，如 llvmpipe / SwiftShader / 虚拟机 GPU） | `low` |
| 真实 GPU + `glVersion === 'webgl2'` | `high` |
| 真实 GPU + `glVersion === 'webgl1'` | `medium` |
| 其它/未初始化 | `medium`（不崩，安全兜底） |

为什么软件渲染建议 `low`：

- llvmpipe/SwiftShader 用 CPU 跑顶点/片元着色，性能比真实 GPU 低一个数量级以上；
- 本游戏是全屏 3D FPS：逐像素光照、fog、全屏天空、程序化贴图、实例化几何、DPR 缩放都会放大填充率开销；
- `low` 画质把渲染分辨率降到约 60%、雾距略微增大（远处更快隐入雾中），能显著减少 CPU 填充像素数；`medium` 约 85%，`high` 100%；
- 画质只影响渲染分辨率与雾浓度，不改变游戏逻辑/碰撞/网络同步，可以随时在设置里修改；`Renderer.setRenderScale()` 也可以进一步降低内部渲染比例。

> 注意：渲染器初始化本身**不会**自动改画质（`init` 仍以 `'medium'` 起步，保持与旧版行为兼容）。页面启动时（`js/main.js`）应在 `Renderer.init` 成功后读取 `Renderer.recommendedQuality()` 并调用 `Renderer.setQuality(...)`，玩家仍可在设置中覆盖。详情见第 7 节。

手动/控制台检查：

```js
Renderer.glVersion                 // 'webgl2' 或 'webgl1'
Renderer.caps                      // 扩展能力
Renderer.isSoftware                // true/false
Renderer.gpuRenderer               // GPU 字符串
Renderer.recommendedQuality()      // 'high' / 'medium' / 'low'
Renderer.failReason                // 失败原因
```

---

## 5. 银河麒麟上常见问题

### 5.1 提示"当前浏览器不支持 WebGL" / 黑屏

1. **先看浏览器 GPU 状态页**：Chromium/Chrome/Edge/麒麟浏览器打开 `about:gpu`；Firefox 打开 `about:support`，查看 "WebGL" 与图形加速状态，以及 "Problems Detected" 是否被 blocklist 拦截。
2. **确认浏览器开启了硬件加速**：Chromium 系在设置里搜索"硬件加速"并开启后完全退出浏览器（包括托盘常驻进程）再重开。
3. **用启动脚本带参数启动**：`tools/kylin/start-kylin.sh` 会加 `--enable-webgl --ignore-gpu-blocklist --enable-webgl-draft-extensions --enable-unsafe-swiftshader`。其中 `--ignore-gpu-blocklist` 可以让被浏览器黑名单拦截的驱动尝试工作；`--enable-unsafe-swiftshader` 允许在硬件 WebGL 不可用时用软件渲染兜底（画质会低）。
4. **检查启动参数是否生效**：`about:gpu` 顶部可看到命令行；或脚本诊断输出里"WebGL 启动参数"。
5. **查看游戏内失败文案**：`Renderer.failReason` 会说明是"WebGL 完全不可用"还是"纹理/着色器失败"；页面状态栏若仍显示旧版"WebGL2 不可用"字样，说明 `main.js` 还没更新为兼容文案（这是已知的集成点，见第 7 节）。

### 5.2 双击 `index.html` 打不开 / 页面空白

- 改用 `tools/kylin/start-kylin.sh --serve` 或 `tools/kylin/serve.sh`，访问 `http://127.0.0.1:8080/index.html`。
- 确认端口没有被占用（换 `--port 9000`）。
- 检查浏览器控制台（F12）是否有本地文件访问策略错误；某些麒麟定制浏览器会限制 `file://` 下运行脚本，HTTP 方式可以绕过。
- 确认整个项目目录（含 `js/`、`index.html`）完整复制，不要只复制 `index.html`。

### 5.3 缺少 libGL / libGLES 或显示 `libGL error`、`libEGL error`

银河麒麟基于 Debian/Ubuntu，Mesa 包名一般为：

```bash
sudo apt update
sudo apt install libgl1-mesa-dri libglx-mesa0 libegl1 libgles2 mesa-utils pciutils
```

（不同麒麟版本包名可能略有差异，可用 `apt-cache search mesa`、`apt-cache search libgl` 查找对应包。）

安装后：

```bash
glxinfo -B            # 看 OpenGL renderer / OpenGL version / direct rendering
lspci | grep -Ei 'vga|3d|display'
```

- 若 `glxinfo -B` 显示 `direct rendering: Yes` 且 renderer 是 `i915` / `iris` / `amdgpu` / `radeon` / `nouveau` / NVIDIA 等硬件驱动，说明硬件渲染正常；
- 若 renderer 是 `llvmpipe` 或 `softpipe`，说明当前走的是软件渲染（游戏仍可运行，画质被建议 low）；
- 若报 `libGL error: ...` / `failed to load driver`，通常是 Mesa 驱动包没装全或显卡驱动版本不匹配，按 `lspci` 查到的显卡安装对应驱动（Intel/AMD 用 Mesa，NVIDIA 用官方驱动，国产 GPU 用厂商驱动）。

### 5.4 有独立显卡但仍显示软件渲染（llvmpipe）

- 检查是否安装了厂商驱动；NVIDIA 可用 `nvidia-smi` 确认驱动是否工作，Mesa 下确认 `glxinfo -B` 的 renderer；
- Chromium 在 X11/Wayland 下可能需要 `--use-gl=egl` 或 `--use-angle=gl` 才能走硬件路径（**不要默认加**，确认 `about:gpu` 显示硬件加速被 blocklist 拦截时再试）：

  ```bash
  KYLIN_EXTRA_FLAGS="--use-gl=egl" tools/kylin/start-kylin.sh --serve
  ```

- 确保没有设置 `LIBGL_ALWAYS_SOFTWARE=1`（它会让 Mesa 强制使用软件渲染，只应在驱动坏掉、需要临时兜底时设置）；
- 虚拟机（VirtualBox / VMware）里的虚拟 GPU 也会被判定为软件渲染，这是预期的。

### 5.5 龙芯 / 飞腾 / 鲲鹏等国产架构

- 确认浏览器与 Mesa 驱动是当前架构的包（`dpkg --print-architecture`、`uname -m`）；
- 这类平台很多时候只有软件渲染：能跑，但帧率低。请接受 `low` 推荐画质，必要时在设置里进一步降低 `res` 渲染比例、缩小浏览器窗口/全屏分辨率；
- 若启动脚本加了额外 `--use-gl` 等参数导致崩溃/黑屏，去掉 `KYLIN_EXTRA_FLAGS`，恢复默认参数；
- 关注 Chromium/Firefox 是否有针对该架构的较新版本；非常旧的内核版本可能缺少 `ANGLE_instanced_arrays` 等扩展，此时渲染器会自动进入逐实例循环绘制，速度更慢但画面正确。

### 5.6 浏览器崩溃 / 黑屏 / 花屏

- 先去掉 `KYLIN_EXTRA_FLAGS` 全部自定义参数，用脚本默认值重启浏览器（彻底退出后重开）；
- 临时禁用硬件加速验证是否是驱动问题（注意：完全禁用 GPU 可能让 WebGL 不可用；Chromium 可能仍通过 SwiftShader 提供软件 WebGL，需看 `about:gpu`）；
- 驱动问题严重时临时 `LIBGL_ALWAYS_SOFTWARE=1` 走 llvmpipe，游戏会非常卡但可用于确认页面逻辑正常；
- 查看浏览器控制台（F12）中 `[GL] 着色器编译失败` / `程序链接失败` 的错误日志，并反馈 `Renderer.failReason` 与 `Renderer.gpuRenderer`。

### 5.7 帧率低 / 卡顿

1. 设置菜单把画质调为 `low`；或 `Renderer.recommendedQuality()` 为 `low` 时让页面自动应用；
2. 降低渲染分辨率比例（设置里的渲染比例 / `Renderer.setRenderScale`），窗口不要开得过大；
3. 关闭其它占用 GPU 的标签页/应用；
4. 确认不是软件渲染（`Renderer.isSoftware === false` 且 `glxinfo -B` 显示硬件渲染）；
5. 更新/切换浏览器版本，或使用硬件加速更好的 Chromium 系浏览器。

### 5.8 Firefox 特有问题

- Firefox 打开 `about:support` 查看 "WebGL 1 Driver Renderer / WebGL 2 Driver Renderer" 和 "WebGL 1/2 Driver Version"；
- 如果 WebGL 被禁用，可在 `about:config` 里设置：
  - `webgl.disabled = false`
  - `webgl.force-enabled = true`
- 启动脚本会创建临时 Firefox profile 并写入 `webgl.disabled=false`、`webgl.force-enabled=true`（默认还会写 `layers.acceleration.force-enabled=true`、`gfx.webrender.all=true`）；脚本退出时清理该临时 profile。若不想强制启用，可设 `KYLIN_SKIP_FORCE_WEBGL=1`；
- 若 Firefox 已有实例在运行，脚本使用 `-no-remote -profile 临时目录` 启动新实例；个别旧版本若提示参数错误，可手动把 `user.js` 内容复制到自己的 profile 后直接双击 `index.html`。

---

## 6. 性能与画质建议

| 场景 | 建议 |
|---|---|
| 真实 GPU + WebGL2 | `high`（推荐默认），可尝试高分辨率 |
| 真实 GPU + WebGL1 | `medium`，扩展缺失时实例化/VAO 走兼容路径，CPU 开销略高 |
| 软件渲染（llvmpipe / SwiftShader / 虚拟机） | `low`，并适当降低渲染比例/窗口大小 |
| 国产 CPU 软件渲染（龙芯/飞腾等） | `low` + 降低渲染比例；避免全屏高分辨率 |

- 画质档位只改变内部渲染分辨率（low ≈ 60%、medium ≈ 85%、high ≈ 100%）与雾浓度（low 雾更浓、更早剔除远处视觉效果），不改变玩家/Bot 逻辑与网络同步；
- 游戏窗口最小内部尺寸有下限（约 320×240 逻辑像素），高 DPI 屏上 `devicePixelRatio` 被限制在 1.5，以控制填充率；
- `file://` 与 HTTP 运行性能相同，HTTP 只是兼容性兜底。

---

## 7. 给集成方（需要 lead 在 `index.html` / `js/main.js` 做的改动）

本次平台改造**没有**修改 `index.html`、`js/main.js`、`js/ui/menu.js`。为了让新能力对玩家生效，建议集成以下改动：

1. **失败提示文案不要写死 "WebGL2"**：`js/main.js` 当前在 `Renderer.init(canvas)` 失败时写的是
   `'WebGL2 不可用，无法启动渲染器'`；应改为使用 `Renderer.failReason`（例如 `'无法启动渲染器：' + (Renderer.failReason || '未知原因')`），或至少改成"浏览器不支持 WebGL，无法启动渲染器"。`js/ui/menu.js` 的 `updateStatus()` 同样应使用 `Renderer.glVersion` 与 `Renderer.isSoftware`：
   - 可用：`WebGL2 已就绪` / `WebGL1 兼容模式已就绪`；软件渲染时可附 `（软件渲染，建议 low 画质）`；
   - 不可用：显示 `Renderer.failReason` 或"当前浏览器不支持 WebGL"。
2. **启动时应用推荐画质**：`Renderer.init` 成功后、`Menu.loadSettings()` 已拿到玩家设置后：
   - 若玩家没有显式保存过画质设置（或设置里没有该项），调用 `Renderer.setQuality(Renderer.recommendedQuality())`；
   - 若已有保存设置，尊重玩家设置（`quality` → `Renderer.setQuality(v)`，`res` → `Renderer.setRenderScale(v/100)` 保持现有逻辑）；建议在启动时也把已保存的 `settings.quality` 应用到 `Renderer`（目前 `main.js` 只在用户改设置时调用 `setQuality`，初始化后默认一直是 `'medium'`）。
3. **启动入口**：`docs/KYLIN.md` + `tools/kylin/start-kylin.sh` / `serve.sh` 已就绪，可在 README/发布说明里链接；`start-kylin.sh` 的 `--serve` 是 `file://` 受限时的兜底。若希望在页面里给出"用脚本启动"的提示，可在检测到 `location.protocol === 'file:'` 或有 `failReason` 时显示。
4. **可选**：在 HUD/设置页显示 `Renderer.glVersion`、是否软件渲染，以及 `Renderer.recommendedQuality()` 的一键应用按钮。

---

## 8. 已知限制与未验证项

- 本仓库开发环境为 Windows + Node.js，**没有真实 WebGL 上下文**，因此 WebGL2/WebGL1 着色器的实际编译与在银河麒麟硬件驱动上的视觉效果**未在真机验证**；已在 Node 中用模拟 WebGL 上下文覆盖了初始化/回退/渲染调用路径与资源释放，并对着色器源码做了 GLSL ES 1.00 改写。
- `TEX.buildAtlas(gl)` 由另一项改动提供；在它合入前，WebGL1 回退会得到 `R.failReason = '纹理图集不可用'`（这是预期行为，WebGL2 不受影响）。
- 不同麒麟版本的浏览器内核、Mesa 版本、显卡驱动可能对 WebGL1 扩展和图集过滤行为有差异；若遇到花屏/黑屏，请把 `Renderer.failReason`、`Renderer.gpuRenderer`、`about:gpu`/`about:support` 信息一起反馈。
- 开发机为 Windows 且未安装 Git Bash / WSL，**没有可用的 bash**，因此 `start-kylin.sh` / `serve.sh` 未能在真实 bash 中执行，也未运行 `bash -n` 语法检查（脚本按 Debian/Ubuntu 标准 bash 语法编写并人工复查，在银河麒麟上首次运行前建议先执行一次 `bash -n tools/kylin/start-kylin.sh && bash -n tools/kylin/serve.sh` 确认）；从 Windows 拷贝到 Linux 后需 `chmod +x tools/kylin/*.sh`（仓库索引里已尝试标记可执行位）。
