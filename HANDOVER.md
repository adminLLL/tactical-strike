# TACTICAL STRIKE · 开发交接说明

> 交接日期：2026-11-12
> 交接人：WorkBuddy AI 助手
> 目标读者：接手本项目继续开发的开发者（就是你自己，另一台电脑）
> 配套文档：玩家/使用者向说明见 [`README.md`](README.md)

---

## 0. 三分钟速览

| 项 | 值 |
|---|---|
| 项目名 | TACTICAL STRIKE（离线网页版 CS 风格 FPS） |
| 位置 | `offline-fps/` |
| 技术栈 | 原生 HTML + CSS + JavaScript（ES2017 语法，无框架）**零第三方依赖** |
| 图形 | 自研 WebGL2 渲染器（无 three.js 等引擎） |
| 资源 | **全部代码生成**——贴图、地图、音效均由运行时程序化生成，无任何图片/音频文件 |
| 运行方式 | 双击 `index.html`（file:// 已实测可玩）；或 `node server/relay.js` 起服务 |
| 代码量 | ~8500 行（js/ 6300 + server/ 230 + test/ 1400 + html/css 700） |
| 测试 | `node test/smoke.js` 90+ 项断言；真实 Edge 无头端到端验证 0 报错 |
| 目标性能 | 1080p 60 FPS，实测每帧 JS ≈ 1.3ms 渲染 + 3.5ms 逻辑 |
| 地图 | **4 张**：荒漠据点 / 运河货场 / 绿洲要塞 / 冰封禁区（Ice World，炸弹点在正中） |
| 模式 | **2 种**：爆破（MR8 回合制）/ 团队竞技（杀敌数获胜 + 5 秒复活 + 无限购枪） |
| 房间人数 | 总人数 2~16，默认 10；Bot 使用随机昵称 |
| 当前完成度 | 单机玩法 **基本完整**；局域网联机 **传输层/房间层/协议/中继服务器已完成**，主机权威同步待做 |

---

## 1. 换机器后怎么继续（重要）

### 1.1 传过去
本目录已打包成 `dist/` 下的五个产物：

| 文件 | 大小 | 用途 |
|---|---|---|
| `tactical-strike-2026-11-12.zip` | 1.9 MB | **主交付**（代码 + 截图 + 文档），Windows 双击解压 |
| `tactical-strike-2026-11-12.tar.gz` | 1.9 MB | 同上，Linux / macOS 用 `tar -xzf` |
| `tactical-strike-2026-11-12-code.zip` | 130 KB | **纯代码包**（不含 1.9MB 截图），只想带走源码时用 |
| `tactical-strike-2026-11-12-code.tar.gz` | 114 KB | 同上，Linux / macOS 用 |
| `tactical-strike-2026-11-12.bundle` | 2 MB | **git 历史包**，换机器后 `git clone` 即可恢复完整版本历史 |

```bash
# Windows（资源管理器 / PowerShell）：解压 zip
# Windows 11 / Linux / macOS：解压 tar.gz
tar -xzf tactical-strike-2026-11-12.tar.gz
# 用 git bundle 恢复版本历史（会生成一个含完整历史的 tactical-strike 目录）
git clone tactical-strike-2026-11-12.bundle tactical-strike
```

> 两个压缩包的顶层目录名统一为 `tactical-strike/`，内部路径用正斜杠，跨平台安全。
> 重新打包：在项目根目录执行 `node tools/pack.js`（加 `--code` 出纯代码包）。

> 源码是纯文本，直接解压即可，**不需要 npm install**（本项目没有任何依赖）。
> 唯一需要的是 **Node.js 18+**（只用于跑服务器和测试；游戏本身浏览器直接打开就能玩）。

### 1.2 环境自检
```bash
node -v                 # 需要 >= 18（开发用 22）
cd offline-fps
node tools/syntax-check.js   # 语法全量检查
node test/smoke.js           # 逻辑冒烟测试，应输出「全部通过 ✅」
node test/navdiag.js         # 三张图导航连通性，应为 56/56、75/75、66/66
node test/waypoint-diag.js   # 路点高度全量审计，应为「高度问题 0 个」
```

### 1.3 第一次跑起来
```bash
# 方式 1：最简单，双击 index.html
# 方式 2：起本地服务（局域网联机用）
node server/relay.js
# 终端会打印：
#   本机:   http://localhost:8787/
#   局域网: http://192.168.x.x:8787/
```

浏览器打开后：首页点「创建房间」→ 房间自动补齐 Bot（1 真人 + 9 Bot，5v5）→ 选图 → 点「开始游戏」→ 正式进入购买阶段。

### 1.4 版本控制
本目录**已初始化 git 仓库并提交了基线**（见 §9）。换机器后：

```bash
cd tactical-strike
git log                 # 应该能看到基线提交
git status              # 干净
```

建议工作流：
```bash
git checkout -b feature/xxx   # 每开一个功能开分支
git add -A && git commit -m "描述"
```
如果两台机器都要改，用远程仓库（GitHub/Gitee）同步最省事：
```bash
git remote add origin <你的仓库地址>
git push -u origin main
```

---

## 2. 工程结构与模块职责

### 2.1 目录树
```
offline-fps/
├─ index.html              入口：所有界面 DOM（菜单/房间/购买/HUD/设置）+ 脚本加载顺序
├─ styles.css              全部样式（分区注释：菜单 / 房间 / 购买 / HUD / 设置）
├─ package.json            npm 脚本别名（test / start / lint …）
├─ README.md               使用者向文档
├─ HANDOVER.md             本文件（开发者向）
├─ js/
│  ├─ util/math.js         M      —— vec3/mat4（列主序）/ rayAABB / 角度工具
│  ├─ util/rng.js          RND    —— 确定性随机 + 值噪声/fbm（贴图与 AI 都靠它）
│  ├─ engine/glutil.js     GLU    —— 着色器编译、VAO、FBO 等 WebGL2 封装
│  ├─ engine/textures.js   TEX    —— 30 层 TEXTURE_2D_ARRAY 程序化贴图
│  ├─ engine/renderer.js   Renderer —— 静态烘焙 + 实例化 + 精灵 + 天空
│  ├─ engine/nav.js        NAV    —— 路点图 + A* 寻路
│  ├─ game/maps.js         MAPS / MapBuilder —— 3 张地图数据与关卡构建器
│  ├─ game/weapons.js      WEAPONS —— 武器/装备数据表 + 伤害公式 + 分类
│  ├─ game/mods.js         MODS   —— 改装件数据（6 位 × 5 件）+ 属性派生 + 枪械剪影 SVG
│  ├─ game/collision.js    COL    —— 4m 空间哈希 + AABB 滑动 + 射线检测
│  ├─ game/entities.js     Entity —— 玩家/Bot 共用实体（移动/武器/命中盒/模型）
│  ├─ game/bots.js         BotController —— Bot AI（感知/决策/瞄准/交火）
│  ├─ game/grenades.js     GRENADES —— 手雷/烟雾/闪光 + 烟雾视线遮挡
│  ├─ game/match.js        Match  —— 回合流程/经济/战斗/炸弹（核心）
│  ├─ game/buymenu.js      BUYMENU —— 购买菜单 + 两级数字快捷购买
│  ├─ audio/audio.js       Audio  —— WebAudio 实时合成音效
│  ├─ net/transport.js     Transport —— 传输抽象（Loopback/WebSocket/BroadcastChannel）
│  ├─ net/room.js          Rooms —— 房间（名单/队伍/地图/设置/聊天/自动补Bot）
│  ├─ ui/hud.js            HUD    —— 血量/弹药/雷达/击杀信息卡/伤害指示
│  ├─ ui/arsenal.js        ARSENAL —— 武器仓库（改装）界面
│  ├─ ui/menu.js           Menu   —— 主菜单/房间界面/设置/操作说明
│  └─ main.js              App    —— 状态机/输入/主循环/渲染/观战
├─ server/relay.js         零依赖 RFC6455 WebSocket 中继 + 静态文件服务
├─ test/                   5 个测试脚本（见 §6）
├─ tools/
│  ├─ syntax-check.js      node --check 全量封装
│  └─ pack.js              零依赖打包（tar.gz）
└─ docs/                   7 张实拍截图
```

### 2.2 模块加载顺序（**不可随意调整**）
`index.html` 底部按依赖顺序用 `<script src>` 顺序加载（非 ES Module，无 import/export）：

```
math → rng → glutil → textures → renderer → nav
     → maps → weapons → collision → entities → bots → grenades
     → match → buymenu → audio → transport → room → hud → menu → main
```

依赖要点：
- `maps` 必须在 `collision` 之前（`COL.init(map)` 要用地图数据）
- `weapons` 必须在 `entities` 之前（实体依赖武器表）
- `entities` 必须在 `bots` 之前（Bot 控制器操作实体）
- `match` 依赖以上全部
- `main` 永远最后

### 2.3 全局命名空间（每个模块是 IIFE，挂一个全局符号）
| 符号 | 来源 | 说明 |
|---|---|---|
| `M` | util/math | 向量矩阵库 |
| `RND` | util/rng | 随机/噪声 |
| `GLU` | engine/glutil | GL 辅助 |
| `TEX` | engine/textures | 贴图 |
| `Renderer` | engine/renderer | 渲染器 |
| `NAV` | engine/nav | 导航 |
| `MAPS` / `MapBuilder` | game/maps | 地图 |
| `WEAPONS` | game/weapons | 武器表 |
| `COL` | game/collision | 碰撞 |
| `Entity` | game/entities | 实体 |
| `BotController` / `BOT_DIFF` | game/bots | Bot |
| `GRENADES` | game/grenades | 投掷物 |
| `Match` | game/match | 比赛 |
| `BUYMENU` | game/buymenu | 购买菜单 |
| `Audio` | audio/audio | 音效 |
| `Transport` | net/transport | 传输 |
| `Rooms` | net/room | 房间 |
| `HUD` | ui/hud | HUD |
| `Menu` | ui/menu | 界面 |
| `App` | main | 主程序 |

---

## 3. 核心机制速查

### 3.1 回合状态机
```
warmup ──startMatch()──► freeze(15s 购买) ──► live(115s 回合) ──► end(5.5s 结算) ──► live … 
                                        ▲                                              │
                                        └──────────────── 比赛结束(先得9分) ──────────┘
```
- 赛制 MR8：16 回合先得 9 分，第 9 回合交换阵营
- `Match.PHASE` 常量在 `js/game/match.js` 顶部

### 3.2 胜负判定（`checkWinConditions`）
| 阵营 | 条件 |
|---|---|
| T | 消灭全部 CT / C4 引爆 |
| CT | 消灭全部 T / 拆除 C4 / 时间耗尽且炸弹未安放 |

### 3.3 C4 流程
- 安放 3.2s（按住鼠标左键 / 手机开火键，需站在包点半径内且 C4 拿在手上）→ 30s 引爆倒计时（滴答间隔 1.0s→0.12s 越来越急促）
- 拆除 10s（有拆弹器 5s）
- 引爆：`Match.explodeBomb()` —— **13 米内一律炸死**（敌方记安放者人头，自家算自杀），**不受友伤开关影响**

### 3.4 伤害模型（`WEAPONS.damage`）
```
部位倍率 head×4 / chest×1 / stomach×1.25 / arm×0.75 / leg×0.75
有护甲 → 伤害 × 武器 armorPen（默认 0.7）
无护甲 → 伤害 × 0.62
爆头有头盔再 ×0.5
距离衰减：max(0.55, 1 - dist/90)
```
效果：AK 一枪头必杀、AWP 一枪一个、霰弹 8 弹丸、背刺 ×2.2。

### 3.5 经济
- 出生 $800，击杀奖励按武器（AK $300 / AWP $100 / 匕首 $1500）
- 回合胜负奖金、连败递增奖励（1400 → 1900 → 2400 → 2900 → 3400）
- 买枪按槽位替换，退 30% 差价

### 3.6 Bot AI（`js/game/bots.js`）
状态机：`perceive()` → `decide()` → `act()`
- **感知**：视锥粗筛 → 视线射线（`COL.visible`），全场扫描节流 12.5 次/秒
- **难度分级**（`BOT_DIFF`）：easy / normal / hard，反应时间 0.42/0.24/0.15s，瞄准误差 0.045/0.020/0.013
- **行为**：分站推进（`chooseSite` + `scatter` 避免挤一起）、停下射击提高精度、A* 寻路、卡住自动绕行、**会安放与拆除 C4**

### 3.7 房间系统（`js/net/room.js`）
- **总人数语义**：`settings.maxPlayers` 是**总人数**（2~16，默认 10），不是每队人数。
  - `Room.prototype.totalCap()` → 钳制后的总人数
  - `Room.prototype.teamCap(team)` → 每队上限（奇数总数时 T 多一个位置）
- **Bot 随机命名**：`BOT_NAMES` 是 48 个中英混排昵称池；`pickBotName()` 取未占用的随机昵称，
  `dedupeBotNames()` 保证同房间内不重名。
- `Room.fillBots()`：按 `teamCap` 补满 → 真人减少时先回收多余 Bot 再补空位 → Bot 重新分配昵称
- 设置项：`maxRounds` / `botDifficulty` / `friendlyFire` / `buyTime` / `maxPlayers` / `autoFill`
  / `gameMode`（bomb | tdm）/ `killTarget`
- 事件：`roster` / `chat` / `map` / `settings`

### 3.8 武器仓库与改装系统
入口：主菜单「武器仓库（改装）」与房间界面「武器仓库」都能进（`Menu.showArsenal(from)`）。

**数据层 `js/game/mods.js`**：
- `MODS.SLOTS` —— 6 个改装位：枪管 / 前握把 / 瞄准镜 / 弹匣 / 枪托 / 后握把
  （前握把、瞄准镜、枪托按武器分类 `cls` 限制，手枪只有 4 个位可用，界面显示「不适用」）
- `MODS.PARTS[slotId]` —— 每个位 1 个默认件（`def:true`）+ 4 个改件
- 改件用**倍率**描述影响：`damage / rpm / recoilV / recoilH / spread / moveMul / mag /
  reload / armorPen / soundMul / deploy`
  > ⚠️ **`sound` 是武器的音效类型字段（'rifle'），不能拿来当音量倍率**，音量用 `soundMul`。
- `MODS.applyMods(base, loadout)` —— 派生改装枪（倍率相乘后逐字段套用）
- `MODS.getLoadout/setPart/resetLoadout` —— 配置存在 localStorage `ts_fps_loadouts`
- `MODS.gunLayout(shape, mods)` —— 返回 `{g, anchors, scale}`，枪械剪影用 SVG 画；
  `MODS.gunSVG(shape, mods, {simple})` —— 拼成可直接嵌入的 `<svg>`

**属性如何生效**：
- 购买时把配置挂到武器记录上：`e.weapons[slot] = {id, ammo, reserve, mods}`
- `Entity.prototype.weapon()` 检测到 `s.mods` 就调 `MODS.applyMods()` 派生属性（结果缓存 `_derived`）
- 改了配置要调 `App.refreshLoadout(weaponId)` 同步到已持有该武器的实体并清掉缓存

**外形可视化**（改件在游戏里看得出来）：
- 第一人称：`Entity.drawViewModel()` 按改装件改枪管长度/消焰器/消音器、弹匣高度、瞄具、枪托、前握把、后握把
- 第三人称：角色手持武器同样加装这些盒体（枪管、瞄具、弹匣、枪托）
- 击杀信息卡：`HUD.showKillCard(killer, match)` 显示击杀者数据 + 枪械剪影 + 改装件列表

### 3.9 团队竞技模式（TDM）
模式开关在 `Match` 构造参数 `opts.mode`（`'bomb'` 默认 / `'tdm'`），另有
`opts.killTarget`（获胜杀敌数，默认 30）与 `opts.respawnDelay`（复活秒数，默认 5）。

| 差异点 | 爆破 | 团队竞技 |
|---|---|---|
| 阶段机 | warmup→freeze→live→end 循环 | **无阶段机**，`update()` 里恒为 `live` |
| 炸弹 | 分配炸弹、可安放可拆除 | `updateBombInteraction()` 直接 return，**不分配炸弹** |
| 购枪时间 | `freeze` 阶段 15 秒 | **无限**：`BUYMENU.canBuy()` 在 tdm 下恒为 true |
| 阵亡 | 本回合不再复活 | `updateRespawn()` → 满 5 秒后 `resetEntityForTDM()` 复活 |
| 计分 | `score` = 回合分 | `score` = **队伍击杀数**（`onKill` 里累加） |
| 胜负 | `checkWinConditions()` | `checkTDMWin()`：任一队 `score >= killTarget` |
| 初始资金 | $800 | $16000 |
| Bot 行为 | 占点 / 守包 | **地图游走**（`bots.js` 里 `m.mode === 'tdm'` 分支，每 6~14 秒换一个随机路点） |

**复活规则**：保留金钱 / 护甲 / 手雷，武器重置为默认手枪（格洛克或 USP-S）+ 刀，
出生点轮流取（`spawnCursor`）避免多人叠在一起。

### 3.10 全场结束 → 胜利结算 → 返回房间

**流程**：`Match` 判出胜方 → `emit('matchend', result)` → `App.onMatchEnd()`
→ `Menu.showVictory()` 弹出结算层 → 倒计时结束（或玩家按 Enter / Esc / 点按钮）
→ `App.exitToRoom()` 回到房间大厅。

| 环节 | 位置 | 说明 |
|---|---|---|
| 终局判定（爆破） | `Match.finishMatch()` | 比分先到 `ceil(maxRounds/2)` 即结束，`phase = over` |
| 终局判定（TDM） | `Match.finishTeamDeathmatch()` | 击杀数达标，达标当帧结束 |
| 结算数据 | `Match.buildResult(winner, reason)` | 纯数据：胜负 / 比分 / 逐人 K/D/A / 伤害 / 全场最佳 |
| 事件出口 | `Match.emitMatchEnd()` | 播放胜负音 + `emit('matchend')`，`_matchEndSent` 保证只发一次 |
| 结算画面 | `js/ui/menu.js` → `Menu.showVictory()` | 渲染 `#screen-victory` |
| 状态与倒计时 | `js/main.js` → `onMatchEnd()` / `updateVictoryTimer()` | `App.state = 'victory'` |
| 返回房间 | `App.exitToRoom()` | `match = null` → `state = 'lobby'` → `Menu.renderRoom/showLobby` |

**可调参数**：`js/main.js` 顶部的 `VICTORY_AUTO_SEC`（默认 6 秒，设 0 或负数则只等玩家手动返回）。

**状态机新增 `victory`**：该状态下主循环**不再推进逻辑**，只用静止的 3D 场景当背景，
并推进返回倒计时（`app.js` 里 `loop()` 的第二个分支）。`simulate()` 内部的子步循环
也会检查 `state`，因为终局是在 `Match.update` 里同步抛上来的，不中断的话本帧剩余子步会继续跑。

### 3.11 C4 全流程 / 随机出生 / 换边手枪局

**C4 是「双份状态」**，必须同步维护：

| 字段 | 含义 |
|---|---|
| `entity.hasBomb` | 逻辑真相：胜负判定、HUD 装备栏、Bot 战术都看它 |
| `entity.weapons[7]` | 手上那把道具：按 `7` 能不能掏出来、能不能安放 |

统一入口是 **`Match.setBombCarrier(e, on)`**（会顺手做全局唯一清理、切枪、清 `plantingT`）。
不要再直接写 `e.hasBomb = true`。

| 环节 | 位置 | 说明 |
|---|---|---|
| 发炸弹 | `nextRound()` | 随机一名 T，避开上一回合的携带者 |
| 掏出 | `App.selectSlot(7)` | 没有 C4 时按 7 只弹提示 |
| 安放 | `Match.updateBombInteraction()` | **要求 `e.slot === 7`**，站在包点按住左键（`e.wish.plant`），3.2 秒；Bot 走 `e.wish.use` |
| 安放动画 | `Entity._vmPose()` 里读 `plantingT` | 0→1 的进度驱动第一人称下压 |
| 模型落点 | 同上 | 完成瞬间把 C4 生成在**脚下**（`bomb.pos`） |
| 掉落 | `Match.onKill()` | 携带者阵亡 → `bomb.dropped = true` + 记下坐标 |
| 拾取 | `Match.updateBombDrop()` | T 走进 1.3 米内**自动**捡起（不用按键） |
| 拆除 | `updateBombInteraction()` | CT 按住 E，`defuseTime()` 决定 10s / 带拆弹器 5s |
| 进度条 | `HUD.updateBombUI()` | 只显示与自己相关的进度，不漏敌方情报 |
| 渲染 | `App.render()` | 已安放（原地闪烁）/ 已掉落（脉冲红光）两套模型 |

**随机出生**：`Match.pickSpawn(team, used, minEnemyDist)` —— 在出生点周围 ±1.2 米抖动，
用 `COL.overlap` 校验不卡墙，再按"离已占位最近距离"挑一个，保证彼此 ≥1.2 米。
`nextRound` / `resetEntityForTDM` 都走它（`spawnCursor` 已废弃）。

**换边手枪局**：`nextRound()` 里 `halfReset` 标记，命中时强制 `kept = false` +
`e.money = 800` + `lossStreak` 归零，于是武器只剩默认手枪、护甲/拆弹器/手雷全清。

### 3.12 掉落武器 / 尸体 / 每回合补弹

| 功能 | 位置 | 说明 |
|---|---|---|
| 地上武器列表 | `match.groundItems` | 每项 `{ id, ammo, reserve, mods, pos, yaw, ownerId, age }` |
| 丢枪（G） | `Match.dropWeapon(e, slot)` | 匕首 / 投掷物 / C4 直接拒绝；清掉槽位并自动切枪 |
| 自动拾取 | `Match.updateGroundItems(dt)` | 1.15 米内捡起，**只有对应槽位为空时才捡** |
| 自己的枪 | 同上 | `ownerId` 必须先离开 2.5 米才允许再捡，否则原地丢 = 没丢 |
| 阵亡掉落 | `Match.onKill` | 只掉 slot 1 的主武器（匕首/手枪不掉） |
| 渲染 | `App.render`「地上的枪」段 | 按武器类别给盒子尺寸，材质用 `w.vmLayer`，配淡蓝微光 |
| 尸体 | `Entity.drawCorpse` | 平躺的低多边形身体 + 血迹；`drawModel` 开头阵亡直接转过去 |
| 每回合补弹 | `nextRound` 实体循环 | 每个槽位的 `ammo/reserve` 重置为该枪满值 |

**雷达**：`HUD.updateRadar` 里，C4 掉落时画一个脉动菱形；超出雷达半径会贴在圆边上（不直接消失）。

---

## 4. 怎么加东西（继续开发最常做的事）

### 4.1 加一把武器
编辑 `js/game/weapons.js`：
```js
// 1) 在 const W = { ... } 里加一条
'newgun': {
  id: 'newgun', name: '新枪', cls: 'rifle', shape: 'rifle',
  price: 2700, damage: 36, armorPen: 0.78, rpm: 600,
  mag: 30, reserve: 90, reload: 2.5,
  recoilV: 1.0, recoilH: 0.42, spread: 0.12, moveSpeed: 0.94,
  pellets: 1, auto: true, killReward: 300,
  vmLayer: 'gun_metal',              // 视角模型贴图层
  desc: '描述文字'
},
// 2) 在 CATEGORIES 里挂到某个分类的 items 数组（id / price / name / desc）
// 3) 若新分类，同步在 index.html 买菜单与 styles.css 里检查分类标签数量
```
武器会自动出现在购买菜单、两级快捷购买、Bot 购买逻辑里，无需改其它文件。

### 4.2 加一张地图
编辑 `js/game/maps.js`，用 `MapBuilder` 搭关卡：
```js
b.floor(cx, cz, w, d, 'sand_floor');          // 地面
b.wall(x0, z0, x1, z1, h, 'sand_wall', thick); // 墙（沿一条线）
b.box(cx, cy, cz, w, h, d, 'crate');          // 箱体（中心 + 尺寸）
b.platform(cx, cz, w, d, h, 'concrete');      // 高台
b.stepsTo(ex, ez, dirX, dirZ, steps, rise, run, layer, width); // 台阶
b.decal(cx, cz, w, d, 'site_a');              // 地面贴花（包点标记）
```
地图对象还需：`id / name / tag / theme / spawns{T,CT} / sites[{id,pos,radius}] / waypoints[]`
**waypoints 是导航路点**，格式 `[x, z]`（地面）或 `[x, y, z]`（有高度时），必须显式穿过门洞。

> ⚠️ **必做校验**：加完跑 `node test/navdiag.js`，三张图连通分量必须都是 100%。
> 若出现「不可达 / 孤立 / 高度错位」，按诊断输出的编号改路点位置。
> 掩体挪位时**极易切断路点图连通性**——这是本项目最容易踩的坑。

**路点高度约定（重要）**：路点声明的 `y` 必须**正好等于它所在处可站立面的高度**。
台阶用 `b.stepsTo()` 生成时，每一级台阶是一个 box，路点要落在**该级的中心**：
```
b.stepsTo(-23.5, -6, 1, 0, 2, 0.45, 0.5, 'sandstone', 3);
//   → 第 0 级 box x[-23.5,-23.0] 顶面 0.9  → 路点 x = -23.25, y = 0.9
//   → 第 1 级 box x[-23.0,-22.5] 顶面 0.45 → 路点 x = -22.75, y = 0.45
```
把 x 写成台阶边界（或写进上一级里）会导致路点悬空或埋进台阶——**症状是 Bot 看着卡在楼梯上**。
改完用 `node test/waypoint-diag.js` 全量复核，它会把每个路点的声明高度与实际站立面逐个比对。

### 4.3 加一层贴图
编辑 `js/engine/textures.js`，在 `LAYERS` 映射表里加一条：
```js
my_tex(ctx) {
  px(ctx, (x, y, c) => { c[0]=..; c[1]=..; c[2]=..; c[3]=255; });
},
```
- 贴图是 1024×1024 的 `TEXTURE_2D_ARRAY` 层，**必须写 alpha 通道**（`c[3]`），否则会渲染成灰方块
- 名字即图层名，用法：`R.addInstance(m, 'my_tex', [1,1,1,1], {view:true})`
- 现有 30 层：sand_wall / sandstone / sand_floor / ceiling / concrete / brick / crate / metal / dark_metal / tile_floor / gravel / plank / accent_t / accent_ct / hazard / glass / skin / shirt_t / shirt_ct / pants / gun_metal / steel / gun_wood / gun_polymer / site_a / site_b / flash / hole / smoke / blood / glow

### 4.4 加一个音效
编辑 `js/audio/audio.js`，在 `A.play(name, arg)` 的 switch 里加分支，用 WebAudio 合成波形。

### 4.5 加一个 UI 界面元素
1. `index.html` 加 DOM（注意给 `id`）
2. `styles.css` 加样式（每个区块都有分区注释）
3. `js/ui/menu.js` 或 `js/ui/hud.js` 里 `this.el.xxx = document.getElementById('xxx')` 并渲染

### 4.6 加一个改装件
编辑 `js/game/mods.js` 的 `PARTS`：
```js
barrel: [
  { id: 'barrel_std', name: '普通枪管', def: true, desc: '原厂枪管，不增不减。', mul: {} },
  { id: 'barrel_new', name: '新枪管', desc: '伤害 +10% · 枪声 -20%',
    mul: { damage: 1.10, soundMul: 0.80 } }
]
```
- `mul` 里能用的键：`damage / rpm / recoilV / recoilH / spread / moveMul / mag /
  reload / armorPen / soundMul / deploy`
- 想让外形跟着变，还要在 `MODS.gunLayout()` 里加对应的几何分支（消焰器/消音器/瞄具/枪托…）
- 改完跑 `node test/smoke.js` 校验倍率方向

### 4.7 改玩法数值
| 想改什么 | 改哪里 |
|---|---|
| 回合时长 / 购买时长 / 回合数 | `js/game/match.js` 顶部（`roundTimeLimit` / `buyTime` / `opts.maxRounds`） |
| 武器价格/伤害/后坐力 | `js/game/weapons.js` |
| Bot 难度参数 | `js/game/bots.js` 顶部 `DIFF` |
| C4 杀伤半径 | `js/game/match.js` 的 `explodeBomb()` 里 `RADIUS` |
| 经济数值 | `js/game/match.js` 的 `endRound()` / `botBuy()` |
| 团队竞技获胜杀敌数 / 复活秒数 | `js/game/match.js` 的 `killTarget` / `respawnDelay`（房间里也能改） |
| 房间人数上下限 | `js/net/room.js` 的 `MIN_PLAYERS` / `MAX_PLAYERS` / `DEFAULT_PLAYERS` |
| Bot 昵称池 | `js/net/room.js` 的 `BOT_NAMES` |
| 地图光照（**容易踩坑**） | `js/game/maps.js` 每张图的 `env`。渲染器是 `light = ambient + sunColor*(ndl*0.9+0.12)`，
  **平铺地面正对太阳时系数超过 1.3 就会把地面打爆成纯白**，新地图调光照要压到 ~0.9 |

---

## 5. 渲染与性能（改渲染前必读）

### 5.1 三层批处理（决定 draw call 数量）
| 批次 | 内容 | draw call |
|---|---|---|
| 静态关卡 | 整张地图箱体合并成 1 个 VBO（顶点 AO 烘焙期算完） | 1 |
| 实例化立方体 | 角色、枪模、曳光弹、掉落物 | 1 |
| 精灵（带 alpha） | 枪口火焰 / 弹孔 / 血迹 / 烟雾 / 爆炸 | 1 |
| 天空 + 视角模型 | | 2 |

**全场景 5~6 次 draw call。** 新增可见物体时优先复用这三条通道，别自己开新 draw call。

### 5.2 性能预算
- 每帧 JS：渲染 ~1.3ms + 逻辑 ~3.5ms（10 实体含 Bot AI）
- 逻辑固定 60Hz 步进，最多 5 子步，掉帧不失控
- 画质预设（低/中/高 = 渲染缩放 60%/85%/100%）+ 分辨率滑杆
- 碰撞与射线走 4m 空间哈希，复杂度与场景大小无关
- **Bot 感知必须保持节流**（12.5 次/秒），改成每帧全场射线会立刻掉帧

### 5.3 渲染性能自检
```bash
node test/browsercheck.js http://127.0.0.1:8787/
```
会输出每帧 JS 耗时、draw call 数、canvas 尺寸，并生成截图。

---

## 6. 测试体系

| 命令 | 作用 | 期望结果 |
|---|---|---|
| `node tools/syntax-check.js` | 全量语法检查 | 全部通过 |
| `node test/smoke.js` | 逻辑冒烟测试（90+ 断言） | 「全部通过 ✅」 |
| `node test/navdiag.js` | 三图导航连通性 + 路点高度错位诊断 | 56/56、75/75、66/66，「高度错位：无」 |
| `node test/waypoint-diag.js` | 197 个路点全量高度审计 + Bot 行走仿真 | 「高度问题 0 个 / 实际走不到 0 个」 |
| `node test/botdiag.js` | Bot 行为质量与模拟性能 | 每图有击杀、回合推进 |
| `node test/spectate-hud-diag.js` | 观战 HUD：两角数值 / 归属标签是否跟随视角拥有者 | 「全部通过 ✅」 |
| `node test/plant-input-diag.js` | 安放左键 / 拆弹 E：意图分离、松手中断、Bot 兼容 | 「全部通过 ✅」 |
| `node test/tracer-body-diag.js` | 白色曳光随机性 / 观战归属 + 活人碰撞、尸体不挡路（39 项，含反向验证） | 「全部通过 ✅」 |
| `node test/ai-intel-diag.js` | 区域安全度矩阵 / 队内情报共享 / 枪声吸引 / 换区巡逻 / C4 撤离（65 项，含反向验证 + 主循环实跑） | 「全部通过 ✅」 |
| `node test/grenade-diag.js` | HE 球形伤害 / 不分敌我 / 爆炸动画 / 建模清理 + Bot 三种投掷物 + C4 掉落物与安放锁定（53 项，含旧行为反向验证） | 「全部通过 ✅」 |
| `node test/c4-diag.js` | C4 安放 / 引爆 / 拆弹 / 胜负判定（倒计时按 `Match.BOMB_FUSE`） | 24/24 |
| `node test/ui-c4-accuracy-diag.js` | 左上角 FPS / 击杀卡枪械居中 / C4 30s·深绿·滴答加速 / 移动精度 / T 守包外围与撤离（33 项，含反向验证） | 「全部通过 ✅」 |
| `node test/radar-diag.js` / `node test/pickup-diag.js` | 雷达旋转一致性 / 地上枪状态保真 | 「全部通过 ✅」 |
| `node test/wstest.js 8787` | WebSocket 中继转发（需先起服务器） | 全部通过 |
| `node test/browsercheck.js http://127.0.0.1:8787/` | 真实 Edge 无头端到端 + 截图 | 0 控制台报错 |
| `node tools/pngsample.js <截图.png>` | 采样截图像素颜色（排查渲染问题用） | — |

也可以用 npm 脚本：`npm test` / `npm run test:nav` / `npm run test:browser` / `npm run lint`。

### 6.1 测试是怎么写的（无头运行浏览器逻辑）
`test/smoke.js` 用 Node 的 `vm` 模块 + 手写 DOM 桩加载游戏模块，无需浏览器即可测逻辑：
```js
const window = { document: {...}, localStorage: {...}, devicePixelRatio: 1, addEventListener(){} };
const ctx = vm.createContext(window);
for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT,f),'utf8'), ctx, {filename:f});
const { MAPS, Match, COL } = window;   // 从 window 上取全局符号
```
**改动了 `js/` 下的全局符号名，测试会立刻报错**——这是好事，说明测试在盯着你。

### 6.2 真实浏览器验证（`test/browsercheck.js`）
零依赖 CDP 客户端：启动 Edge 无头 → 连接 DevTools 协议 → 导航 → 等引擎就绪 →
在**页内**派发 DOM 事件 → 读控制台报错 → 截屏。

> ⚠️ **这个脚本会开一个真实的浏览器实例**（`--headless=new` 不是"无音频"的沙箱），
> WebAudio 会真的接上系统默认输出设备 —— 在你正常用电脑时会把枪声/爆炸声播出来。
> 现在有**三重静音**兜底：
> 1. Edge 启动参数 `--mute-audio --disable-audio-output`
> 2. `Page.addScriptToEvaluateOnNewDocument` 注入 `window.__TS_MUTE_AUDIO = true`
>    并把 `AudioContext` 置为 undefined
> 3. `js/audio/audio.js` 的 `init()` 识别 `__TS_MUTE_AUDIO` 后**完全不创建音频上下文**
>
> 测试结束会打印「音频自检」，必须看到 `"ctx":false` 才说明确实没出声。

> ⚠️⚠️ **不要用 `Input.dispatchMouseEvent`**：
> 它属于「程序化注入输入」这一类 API，**存在移动真实系统鼠标指针的风险**
> （Chromium 无头实例仍是完整浏览器，事件注入走系统级输入路径）。
> **正确做法**：所有 UI 交互都是 DOM `click` 监听器，在页内派发即可
> ```js
> el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
> ```
> `bubbles:true` 能命中 `document.body` 上的委托监听器（`[data-act]` / `[data-part]` 等）。
> 游戏本身不依赖 `clientX/clientY`，安全。
>
> ⚠️ **验证这类问题要非常小心**：系统光标位置的变化**无法区分**是程序移动
> 还是用户自己动鼠标。曾有一次把「用户正在操作鼠标」误判成「测试抢了鼠标」，
> 写进了结论。正确做法是用**静态判据**（代码里根本不出现 `dispatchMouseEvent`）
> 而不是靠观察光标 —— 见 §6.4。
>
> 同样要小心 **`requestPointerLock()`**：游戏开局会调用它，会把真实鼠标锁进画面并隐藏。
> 测试里已通过注入脚本把 `requestPointerLock` / `exitPointerLock` /
> `setPointerCapture` / `releasePointerCapture` 全部中和为 no-op，
> 并置 `window.__TS_NO_POINTER_LOCK = true` 标记，测试结束会打印「鼠标自检」。

> ✅ **光标守卫**：`python tools/cursor-guard.py watch <秒> <命令...>`
> 用 ctypes 只读采样系统光标位置，测试期间持续比对，结束后给出
> 「光标是否被移动」的明确结论。npm 脚本：`npm run test:browser:safe`。
> 该脚本用临时文件接子进程输出（**不要用 `subprocess.PIPE`**——管道缓冲写满会死锁）。

> ⚠️ **清理浏览器进程有个坑**：Edge 启动后会把真正的浏览器进程换到另一个 PID
> （`spawn()` 拿到的 pid 立刻就退出），所以 `child.kill()` / `taskkill /PID` 都杀不到子进程，
> 会留下一整棵孤儿进程树持续占内存。正确做法是
> **先 `Browser.close`（CDP，能带走整棵树），再按本次唯一的 `--user-data-dir`
> 扫进程命令行强杀兜底**。

关键技巧：
- 用 `Page.navigate` 显式导航；等待 `window.App && window.Renderer && Renderer.gl` 就绪再操作
- 无头软件渲染**很慢**，测试里要把 `phaseTimer` 拉长做稳定化
- 无头环境没有音频设备，`AudioContext` 报错属于正常（已过滤）

### 6.3 交付打包（`tools/pack.js`）
零依赖打包工具，把整个工程打成 **zip（Windows 双击解压）+ tar.gz（Linux/macOS）**：
```
npm run pack
→ ../dist/tactical-strike-YYYY-MM-DD.zip
→ ../dist/tactical-strike-YYYY-MM-DD.tar.gz
```
- **自带 zip 实现**（只用 Node 内置 zlib），因为 Windows 的 `Compress-Archive`
  会写反斜杠路径，在 macOS/Linux 解压会散架 —— 这里统一用正斜杠
- 排除 `dist/` `node_modules/` `.git/` 与所有 `.zip/.tgz`
- 会把 `dist/*.html` 的独立交付物一并收进 `docs/deliverables/`
- 打包后建议解压到临时目录跑一遍 `test/smoke.js` + `test/browsercheck.js`，
  确认交付物本身可用（不要只验证工作区）

### 6.4 光标守卫（`tools/cursor-guard.py`）
用户明确要求：**后台测试不得动他正在用的电脑**。

| 子命令 | 用途 | 可靠性 |
|---|---|---|
| `scan <文件...>` | 静态扫描：查测试代码里有没有 `dispatchMouseEvent` 等禁用 API | ✅ **确定性主判据** |
| `watch <秒> <命令>` | 动态采样系统光标位置 | ⚠️ 仅辅助参考 |
| `sample` | 打印当前光标坐标 | — |

> ⚠️ **动态采样无法区分「程序移动」和「用户自己动鼠标」** ——
> 两者都会让坐标变化。曾出现"采样到大量位移、但注入根本不复现"的情况，
> 原因是采样窗口正好撞上用户在操作鼠标。
> 所以主判据是 `scan`（静态、与用户行为无关）+
> `browsercheck` 运行时的「鼠标自检」（检查指针锁定被中和）。
>
> 运行时自检输出应看到：
> `鼠标自检: {"noLock":true,"locked":false,"el":null} ✅ 未接管系统鼠标`

---

## 7. 已知问题 & 下一步（重要）

### 7.1 当前**未完成**的部分
| 项 | 现状 | 下一步建议 |
|---|---|---|
| **局域网联机主体** | 传输层 / 房间层 / 协议 / 中继服务器**已完成并测通**；但**主机权威状态同步与客户端插值没做**——两个客户端能建房间、能聊天，但还打不了对方 | 实现 `state` / `input` 消息的收发与插值；`Match` 已经预留 `entities` 状态导出位 |
| Bot 高级行为 | 规则式战术，没有声音定位、没有烟幕规避、没有丢雷预判 | 可在 `bots.js` 的 `decide()` 里扩展 |
| 角色模型 | 方块低多边形风格 | 可换更精细的程序化模型 |
| 地图 | 4 张（荒漠 / 运河 / 绿洲 / 冰封禁区） | `maps.js` 里按 §4.2 的套路加 |
| 团队竞技的联机 | 模式逻辑已完整实现并测通，但**只在本地/单机跑过**——联机同步本身还没做（见上一行） | 等主机权威同步落地后，模式层无需再改 |
| 观战 | 死亡后自动切到队友视角 | 可加自由观察/自由摄像机 |

### 7.2 已知小瑕疵（不影响玩）
- Bot 语音/击杀语音没有（角色是静音的）
- 霰弹枪的 8 弹丸命中判定略粗（用锥形散布近似）
- 手雷投掷轨迹是简化的抛物线，未做反弹
- 联机时房间设置是主机说了算，客户端改设置不会生效（设计如此）

---

## 8. 踩过的坑清单（**改代码前务必看一眼**）

这几条都是本项目实际踩过并修好的，重犯会浪费时间：

1. **开火顺序**：必须**先算弹道再叠加后坐力**。反过来第一枪就偏离准星。
2. **命中判定要跳过自己**：`traceShot(eye, dir, maxDist, ignore)` 必须传 `ignore`，否则开枪者自己被击中（表现为武器凭空消失）。
3. **回合计时不能在每帧重置**：`phaseTimer` 只在进入阶段时赋值一次，每帧重置会让回合永不结束。
4. **Bot 局部坐标换算**：世界向量 → 实体局部(前/右)必须用点积分解：
   `forward=(sin yaw, -cos yaw)`，`right=(cos yaw, sin yaw)`。写错会导致 Bot 全员原地不动。
5. **实例批次类必须继承原型**：`InstBatch.prototype = Object.create(Batch.prototype)`，否则 `reset/upload` 方法丢失。
6. **精灵贴图必须有 alpha**：弹孔/枪火/烟雾的贴图不写 `c[3]` 会渲染成灰色方块。
7. **导航路点必须显式穿过门洞**：隐式连线会被墙挡；改掩体位置极易切断路点图连通性 → 用 `navdiag.js` 的 BFS 检查定位。
8. **购买菜单打开时不能抢鼠标**：`main.js` 的全局 `mousedown` 里若菜单开着要**直接 return**，否则会立刻 `lockPointer()` 把点击吃掉（表现为"买不了装备"）。
9. **视角模型分支要提前 return**：匕首/手雷分支必须在画通用枪身盒体**之前** `return`，否则模型上会多粘一个方块。
10. **`Audio.play(name)` 允许省略第二参数**：内部要 `arg = arg || {}`。
11. **测试文件是 CRLF 换行**：用 Python 做字符串补丁时要先 `replace('\r\n','\n')` 归一化再写回，否则补丁匹配不上。
12. **不要写随机性断言**：Bot 是否相遇取决于随机选点，写死断言会间歇性失败。要么放宽，要么构造确定性场景（如两 Bot 在开阔处正对放置）。
13. **路点高度必须等于可站立面高度**：早期 `navdiag` 用「路点上方 1.25m 的盒子是否碰到任何碰撞体」判断是否卡在障碍里 —— 站在台阶上的路点**必然蹭到相邻高一级台阶**，导致 11 个假报警。正确判据是「声明的 y 是否等于中心柱上顶面不高于 y+0.46 的那一层」。已修正为「高度错位」判据。
14. **关卡几何的六个面，绕序必须与法线一致**：早期 `renderer.js` 的 `buildLevel()` 里
    `corners[i][2]` 越界（`corners` 只有 2 个分量）→ **顶/底面与 ±x 面算出 NaN 顶点，整面被丢弃**；
    同时只有 +z 面的绕序正确，其余五面朝内被背面剔除。
    **后果：整个地面和所有 X 朝向的墙从来没有被绘制过，玩家看到的"地板"其实是天空的底色**
    （交接截图里那片没有纹理的纯色地面就是它）。
    修复要点：
    - 逐面指定「u 轴 × v 轴 = 面法线」，保证外侧是正面、不被剔除
    - 大面（地面 68×54）必须细分，否则顶点 AO / 雾距离只能从地图四角插值，整块地面被压暗
    - 排查这类问题时，**别相信"看起来像地面"的颜色**——用 `tools/pngsample.js` 采样像素，
      若像素值恰好等于 `skyBottom` 就说明那是天空而不是地面
15. **后台测试不得干扰用户正在用的电脑**：无头 Edge（`--headless=new`）是**完整浏览器实例**，
    有两条通道可能真的动到用户机器：
    - `Input.dispatchMouseEvent`（尤其 `mouseMoved`）→ **可能真实移动系统鼠标指针**
    - `requestPointerLock()` → **把真实鼠标锁进画面并隐藏**
    - `AudioContext` → 真实播放音效（见 §6.2 的三重静音）
    结论：**无头 ≠ 沙箱**。凡是要"动"用户设备的 API 都要在测试里显式封死，
    而不是假设无头环境天然隔离。
    ⚠️ 验证这类问题**不能靠观察光标**——用户自己动鼠标会让坐标同样变化，
    极易误判。必须用**确定性判据**：静态扫描代码里有没有禁用 API（§6.4 `scan`）
    + 运行时检查指针锁定状态（「鼠标自检」）。
16. **后坐力必须有硬上限**：早期 `recoilPitch += w.recoilV * rec` **无限累加**，
    只靠 `M.damp` 衰减回正 —— 连发 10 枪能累积到 **948°**，完全失控。
    正确做法是「连发曲线 + 硬上限」：
    - 第 N 发的抬枪量按递减曲线累加（不是每发固定值）
    - `recoilPitch` 封顶 `RECOIL_PITCH_MAX`（11°）
    - 停火后回正速度 ×2.1（CS 手感：松扳机枪口就压回来）
    - `recoilIndex` 用「距上次开火 < 0.35s」判定是否同一连发
    ⚠️ 曲线系数**不能太陡**，否则所有枪型都会撞到同一个上限、手感全一样。
    校准工具：`node test/recoil-diag.js`（打印各枪型抬枪曲线）。
17. **命中反馈不能只挂在击杀事件上**：早期 `HUD.hit()` 只在 `kill` 事件里调用，
    于是**打中但没杀死时完全没有反馈**——玩家不知道子弹有没有打中。
    正确做法：`applyDamage()` 每次命中都发 `hit` 事件（含 dmg / part / head），
    由 `main.js` 统一转成 hitmarker + 伤害数字。
    伤害数字需要世界坐标→屏幕投影：渲染器要暴露 `camFwd` / `fov`，
    HUD 用相机基向量（`camRight`/`camUp`/`camFwd`）做透视投影
    （比反矩阵 `invViewProj` 的列主序索引更不容易出错）。
18. **经济数值不能散落在各处 `Math.min(16000, ...)`**：团队竞技要无限金钱时，
    每个封顶点都要单独改，很容易漏。正确做法是统一走
    `match.addMoney(e, n)` / `match.spendMoney(e, n)` / `match.moneyOf(e)` /
    `match.moneyDisplay(e)`，由 `match.unlimitedMoney` 决定行为。
    ⚠️ 还要注意**闭包缓存金钱**的坑：`botBuy` 里 `const money = e.money`
    缓存后，购买扣钱不会更新这个变量 → 判定与实际余额脱节。必须用 getter。
19. **换弹完成的判定必须在 Entity 内部，且必须在自动换弹之前**：
    早期把 `finishReload()` 放在 `match.update()` 里，而 `handleAutoReload()`
    在 `Entity.update()` 里 —— 同一帧内 `handleAutoReload` 会把刚归零的
    `reloading` **立刻重开成 2.4s**，导致 match 侧「reloading === 0」条件
    **永远不成立** → 换弹变成死循环（换弹→归零→自动重开→…），**弹药永远是 0**。
    症状很奇怪：按 R 有换弹动画、计时器在走，但打完的子弹永远补不回来。
    正确做法：`Entity.update()` 里先判 `reloading === 0 && _wasReloading` →
    `finishReload()` → 再考虑 `handleAutoReload()`。
20. **近战不能用射线判定**：`traceShot()` 是一条细射线，近战用它就变成
    "必须精确瞄准敌人中心才打得到"，稍微偏一点就挥空 —— 体感是「匕首没用」。
    正确做法：独立的扇形挥击判定 `match.traceMelee()`
    （水平距离 ≤ 2.3m + 水平夹角 ≤ 75° + 垂直差 ≤ 1.6m）。
    ⚠️ 半角别太小：60° 时侧向偏移 1m 就打空了，75° 才符合挥刀直觉。
21. **受击反馈不能只做声音**：`HUD.flashScreen()` 定义了但**从没被调用**，
    而且它做的是白屏不是红屏。正确做法：
    - `match.applyDamage()` 在本地玩家受击时发 `hurt` 事件（带 dmg）
    - `HUD.hurtFlash(dmg)` → 屏幕边缘红色渐晕（强度随伤害）
    - `App.addHurtShake(dmg)` + `updateHurtShake(dt)` → **3D 相机抖动**
      （抖相机而不是抖 DOM，否则 HUD 会跟着一起抖）
    ⚠️ 径向渐晕的椭圆半径必须 **< 100%**，用 120% 的话红色全堆在屏幕外看不见。
22. **经济系统的钱绝不能在 nextRound 里重置**：早期 `resetLoadout()` 旁边写了
    `e.money = 800` —— 赢了 $3250 下回合又被打回原点，连败补偿也永远看不到。
    **CS2 规则是金钱永不重置**（阵亡只丢装备，钱照样带走）。
    参考 17173《科普篇2|CS2的经济系统究竟是怎么算的？》，本项目实现：
    - 起始 $800 / 上限 $16000
    - 胜 $3250；负 $1400 起，连败每回合 +$500，档位 1400/1900/2400/2900/3400 封顶
      ⚠️ `lossStreak` 在结算前已 +1，所以首败要用 `streak - 1` 才是 $1400（off-by-one）
    - 炸弹爆炸胜 / 拆弹胜 $3500；被拆弹负 / 炸弹爆炸负 $1900
    - 击杀奖励：刀 1500 / SMG 600 / 步枪·手枪·霰弹·机枪 300 / AWP 100
    - C4 爆炸给 T 方存活玩家 +$300；T 超时未下包 → 存活 T 该回合 0 收入
23. **freeze 阶段必须冻结双方移动**：`applyLocalInput()` 早期无条件写 wish，
    玩家在购买时间就能跑出出生点（实测 1 秒 5.89m）。
    正确做法：freeze 时把 f/r/jump/crouch/fire/use 清零并清残留速度，
    **但保留 yaw/pitch**（CS 的 freeze time 可以转头、买枪），Bot 同步冻结。
24. **Bot 交火别把 forwardAmt 置 0**：早期「准心对准目标时停下射击」直接
    `forwardAmt = 0`，只剩 strafe 横向分量 —— 实测 **100% 的帧完全不前进**，
    观感就是 Bot 只会原地左右平移。
    正确做法：前压(push)/拉后(kite)/探头(peek) 三种节奏轮换、急停只停 0.22 秒、
    换弹/弹尽/残血时找掩体撤退（`findCover` 用 COL.visible 找箱子背面）、
    听声定位（敌人 `lastFireVisual` 0.7 秒内放宽视锥）、守点朝枪声/敌方出生点预瞄、
    `scatter` 半径加大到 4~11m 真正分路。
25. **ESC 关购买菜单会误弹暂停菜单**：`BUYMENU.hide()` 把 open 置 false 后
    立刻 `lockPointer()`，但浏览器在 ESC 刚按下时**拒绝** requestPointerLock，
    于是 `pointerlockchange` 带着 open=false 触发，被误判成「用户退出指针锁定」
    → 自动 `pause()` 弹出暂停/退出菜单。
    正确做法：统一 `App.closeBuyMenu()`，给 pointerlockchange 加 1.2 秒宽限期，
    延迟 180ms 再请求锁定，失败时由 mousedown 兜底重新锁定。
26. **scatter 放大分路半径会把 Bot 送进墙里**：把 2~5.5m 直接改成 4~11m 后，
    **28% 的目标点嵌在碰撞盒中**，canal_yard / ice_world 有 8/9 的 Bot 静止 75~88 秒。
    要点：① 生成后必须做 `COL.overlap` 校验 + `NAV.path` 可达性校验，嵌墙就缩小半径重试；
    ② `decide()` 每帧调 scatter，要加缓存（1.5s）否则每帧跑射线；
    ③ **卡住检测不能用「连续静止帧数」** —— 贴墙时有 0.01~0.02m 微抖会反复清零计时器，
       实测顶墙 40+ 秒不触发。改用滑动窗口（1.2s 内总位移 < 0.42m 判卡住），
       并在 `navigate()` 里用 `forcedObjective` 覆盖 `decide()` 每帧重算的目标；
    ④ `to_site`/`defuse_move` 状态必须把视角转向行进方向，否则 Bot 一直
       `wish.f=0, wish.r=1` 侧身横移，侧面贴墙就彻底不动。
    ⚠️ 诊断脚本统计「静止」时**必须只在 live 阶段统计** —— end/freeze/over 阶段
       Bot 本来就该站着不动，否则会看到整齐的 85 秒假阳性。
27. **Bot 默认拿匕首**：`resetLoadout()` 把 slot 设为 3，之后补发默认手枪却没改 slot；
    开局只有 $800 又买不起主武器 → Bot 整场拿刀晃。
    修法：新增 `Entity.selectBestWeapon()`（主武器 > 手枪 > 刀，弹匣空但有备弹仍保留），
    在 nextRound 补装后 / botBuy 末尾 / Bot 每 0.4s 检查时都调用。
28. **Bot 透视感来自「不可见时仍读目标实时坐标」**：`aimAndShoot()` 在
    `targetVisible=false` 时还调 `target.eyePos()`，于是精确跟着墙后玩家转身。
    修法：记录 `lastKnownPos`，不可见时只朝最后已知位置缓慢扫视；
    再加一道开火前枪口复核（正前方 1.2m 有墙就不开枪）。
29. **房间设置重建时会丢**：`Rooms.createLocal()` 每次都把 `botDifficulty`
    重置成 `'normal'`，而 `Menu.settings` 里压根没这个字段 → 快速开始永远是普通难度。
    修法：`Menu.settings.botDifficulty` 作为全局默认，设置面板加下拉，
    房间改动同步回全局，`createRoom()` 显式 `setSetting` 一次。
30. **手雷「投不了」多半是交互问题，不是逻辑问题**：实测 KeyG → wish →
    `updateThrowables` → `GRENADES.throw` 全链路是通的。
    真正的坑：① 必须记住按 G，切到 4/5/6 槽后左键没反应；
    ② 按 G 永远投 HE（`grenadeSlot()` 只返回第一个有存货的）；
    ③ 没存货时 `wish.throwGrenade` 不清 → 一买到手雷就自动飞出去。
    修法：手雷槽位左键也转投掷、优先投当前选中槽位、无论成败都清意图。
31. **交付方式**：用户明确要求**不要压缩包，生成一个新文件夹就行**。
    `npm run pack` 默认输出 `../dist/tactical-strike-YYYY-MM-DD/`（普通目录，
    双击 index.html 即玩），`npm run pack:zip` 才生成压缩包。
32. **视图模型动画要用「父矩阵」，不要在 20+ 个部件上逐处改坐标**：
    第一人称武器由二十多个 `addInstance` 拼出来，如果给每个部件单独算动画偏移，
    很容易漏件（弹匣没动、准星歪了）。正确做法：算一个 `parent = T(pivot+offset) · R · T(-pivot)`，
    所有部件统一左乘它。
    ⚠️ **批量替换时要小心把辅助函数自己也替换掉**：把 `R.addInstance(` 全局换成 `put(`
    会把 `put` 内部的实现也换掉 → `put` 递归调用自己 → `RangeError: Maximum call stack size exceeded`，
    浏览器里每帧 200+ 条报错。改完一定要跑一遍浏览器测试看控制台错误数。
33. **Bot 的瞄准误差不能每帧随机**：`desiredYaw += (Math.random()-0.5)*err` 在 60Hz 下
    就是随机噪声 —— 玩家阵亡后观战 Bot 时看到的是「视角疯狂抽搐」。
    正确做法：误差是**持久偏移**，每 0.35~0.7 秒重采样一次，再用 `dt*8` 平滑收敛。
    另外脱困逻辑不要再单独 `e.yaw +=` 一次，否则和 `aimAndShoot` 的角速度上限叠加，
    单帧转角会超过上限（一顿一顿）。统一交给 `aimAndShoot`。
34. **「隔墙打人」的真凶是开火门漏判**：AI 在 `bot.update` 里置 `wish.fire=true`，
    开火在稍后的 `match.update` 里执行；即便中间加了视线校验，若开火语句写成
    `} else if (w && (w.fire==='auto' || e.firePressed)) this.fire(e);`
    没再判一次 `e.wish.fire`，校验就等于没写。**校验后必须让后续分支重新读这个标志**。
35. **击杀信息栏抽搐 = 签名里带了会变的字段**：早期 `sig` 拼了 `k.age.toFixed(1)`，
    每 100ms 变一次 → innerHTML 重建 → 入场动画不停重播。
    签名只应该有「条目 id 序列」；动画只加在新出现的行上（`.kf.in`）。
36. **护甲别只做「固定减伤」**：`WEAPONS.damage(...armorPen)` 那种写法让护甲永不损耗、
    玩家感觉「护甲没用」。改成在 `Entity.applyDamage` 里按部位概率吸伤并把伤害转成耐久消耗
    （躯干 55%、戴头盔头部 80%、腿部/无头盔 0%），才能既有存在感又会用光。
    ⚠️ 改了吸伤位置后，原来的 `WEAPONS.damage(w, part, hasArmor, ...)` 调用要改成
    `false` 传护甲位，否则会双重减伤。
37. **换边只换阵营不换比分**：`nextRound()` 半场交换 `teams.T/CT` 与 `e.team` 后，
    `score.T/CT` 还记着旧身份 → 换边后玩家的分挂到对面那栏。比分必须一起交换。
38. **切出浏览器不该等于暂停**：丢指针锁定有好几种原因（ESC / 关购买菜单 / 切标签页 / Alt-Tab），
    早期一律 `pause()`，于是「切出去看一眼」回来就变暂停菜单。
    用 `document.hidden` + `suppressAutoPause` 区分，并在 `visibilitychange` 回来时重新锁定指针。
39. **购买菜单的分类编号必须和购买期数字键对齐**：早期 CATEGORIES 是
    `pistol/smg/rifle/sniper/heavy/gear/grenade`，于是菜单里按 `4` 是「狙击枪」，
    再按 `1` 就买了 AWP —— 玩家以为在买手雷，结果**主武器被顶掉**。
    现在统一为 `rifle/pistol/gear/grenade/smg/sniper/heavy`，前 4 个与
    「1 主武器 / 2 手枪 / 3 装备 / 4 手雷」一一对应。
40. **投掷物必须有上限**：早期只判 `moneyOf()`，同一颗手雷可以无限买。
    上限放在 `WEAPONS.GRENADE_CAP = { he:1, smoke:1, flash:2, total:4 }`，
    并且**必须在扣钱之前判断**，否则买满后仍会白扣钱。
    `owns()` 也要按上限判断，菜单才会显示「已装备」。
41. **Tab 的 preventDefault 必须在重复事件之前**：`if (e.repeat) return;` 写在
    keydown 最前面时，长按 Tab 产生的 repeat 事件会直接 return，
    preventDefault 没执行 → 浏览器开始切换焦点，长按久了焦点跑出画布甚至切走窗口。
    Tab 分支要提到 repeat 判断之前，并且无条件 preventDefault。
42. **数字键千万不要在购买阶段改语义**：早期「freeze 时数字键 = 快速购买」，
    于是玩家下一回合想按 `1` 切回主武器，实际买了一把 AK47 —— AWP 被顶掉还扣钱。
    数字键应当**永远**只做「切武器」；买东西统一走 `B` 菜单。
43. **浏览器快捷键会吃掉游戏操作**：Ctrl 蹲 + WASD 很容易触发 Ctrl+W（关标签）、
    Ctrl+S（保存）等。`keydown` 里对 `ctrlKey/metaKey` 组合统一 preventDefault
    （输入框内除外）；Ctrl+W 拦不住，用 `beforeunload` 二次确认兜底，
    全屏时再调 `navigator.keyboard.lock()`（Keyboard Lock API）。
44. **`keepLoadout` 从来没人置 true**：`nextRound()` 里写的是
    「`if (!e.keepLoadout) 重置装备`」，但全项目只有把它置 false 的地方，
    于是**每个回合所有人的枪都被刷掉**（买了 AWP 下一回合直接消失）。
    正确做法：`endRound()` 里按存活状态写 `e.keepLoadout = !!e.alive`。
45. **护甲/头盔不能无条件清零**：`nextRound()` 里 `e.armor = 0; e.helmet = false;`
    写在统一重置段，存活玩家也会掉甲。要把护甲、头盔、手雷、拆弹器的丢失
    放到「阵亡分支」里，存活者保留剩余护甲数值。
46. **「不弹暂停」≠「游戏继续」**：这是做这条需求时最容易搞错的地方。
    浏览器在标签页隐藏 / 窗口被完全遮挡时会**彻底停掉 `requestAnimationFrame`**，
    所以只去掉自动 `pause()` 是不够的 —— 主循环一步都不走，回来时像时间被抽走。
    正确做法：把逻辑推进从 rAF 里抽成 `App.simulate(realDt, maxSteps)`，
    页面隐藏时用**后台心跳**驱动它：
    - Web Worker 里的 `setInterval(100ms)`（后台节流比主线程宽松）
    - 主线程 `setInterval(250ms)` 兜底（Worker 被 CSP / file:// 拦掉时仍能跑）
    - 两条通道都按「距上次 tick 的真实时间差」推进，同时触发也不会重复计时
    - 心跳只跑逻辑不渲染，且 `maxSteps` 给大值（可能被节流到 1 秒才醒）
    ⚠️ 三个必须配套处理的点：
      ① 切出时 `clearInputState()` —— `keyup`/`mouseup` 收不到，回来人物会自己跑
      ② 后台静音（`Audio.enabled = false` 并备份原值，回来还原，
         注意测试静音模式下原值本来就是 false，不能硬置 true）
      ③ `stopBgDriver()` 要 `terminate()` Worker + `revokeObjectURL` + `clearInterval`，
         否则反复切出会累积定时器
    验证方式：在页内把 `App.loop` 覆盖成空函数断开 rAF 链，再等 1.7 秒，
    看 `match.time` 是否推进约 1.7 秒、Bot 是否移动（这才是真证据）。
47. **C4 安放后「T 全灭」绝不能判 CT 胜**：这是 CS 的核心规则 ——
    炸弹一旦安放，T 方目标已从「活下来」变成「让它炸」，
    所以 T 全员阵亡时回合必须继续，CT 得真去拆包。
    早期 `checkWinConditions()` 写了
    `if (!aliveT.length) endRound('CT', 'T 方全部阵亡')`，
    结果 T 刚下完包就被团灭时 CT 立刻获胜，玩家根本没机会拆。
    正确分支（顺序很重要）：
    1. `bomb.planted` → 只判 `!aliveCT.length` → T 胜；T 全灭则**什么都不做**
    2. 未安放 → 双方全灭判 CT 胜（否则永久僵住）→ CT 全灭判 T 胜 → T 全灭判 CT 胜
    ⚠️ 两处配套：
      ① 经济：炸弹安放后 T 以任何方式获胜都是 $3500（含"全歼 CT"），
         CT 输掉也补偿 $1900 —— 不能只按 reason 文本正则匹配
      ② 观战：己方全灭且**炸弹已安放（T 方）**时改走 `isBombCam()` 的 C4 俯视；
         其余情况 `spectateMates` 仍回退到**敌方**，
         否则掉进"自由视角"且 `spec.pos` 可能还在地图原点，玩家会以为游戏卡死
    排查坑：诊断脚本里**不要手动给 Bot 设坐标**——
    随便挑的坐标很可能悬空，`onGround=false` 会让拆弹判定永远不通过。
48. **TDM 的 `phase` 不能被每帧重置成 `live`**：`Match.update()` 里原本是
    `if (this.mode === 'tdm') { this.phase = PHASE.live; }` —— 无条件。
    比赛打到达标后 `finishTeamDeathmatch()` 把 `phase` 置成 `over`，
    **下一帧又被改回 `live`**，于是 `checkTDMWin()` 每帧都判定一次「达标」：
    获胜横幅疯狂重弹、胜负音效连绵不绝。做胜利结算画面时这个 bug 会放大成
    「结算层每帧重建」的闪烁。正确写法：
    `if (this.phase !== PHASE.over) this.phase = PHASE.live;`
    ⚠️ 同一个坑的镜像版本：`App.simulate()` 的子步 `while` 里也要
    `if (this.state !== 'playing') break;` —— 终局是在 `Match.update` 内部
    同步 emit 上来的，不中断的话这一帧剩下的子步会继续推进。

49. **`onKill()` 本身不会把人置死**：真实流程是 `applyDamage()` 先把 `alive=false`，
    再回调 `ctx.onDeath → onKill`。在测试里手工调 `onKill(victim, ...)` 前**必须先
    `victim.alive = false`**，否则"尸体"还活着 —— 他会自己把掉在地上的 C4 又捡回去。
    （写这条测试时踩过：表现为「拾取成功但拿到的不是预期那个人」。）
50. **C4 加进武器槽 7 之后，所有"直接写 hasBomb"的旧测试都会失效**：安放现在要求
    `slot === 7`。`test/smoke.js` 和 `test/browsercheck.js` 里已经改成走
    `m.setBombCarrier(e, true)` + `e.slot = 7`；新写用例请照抄。
51. **`startMatch()` 会随机发一次炸弹**：写"掉落 / 拾取"这类用例前先
    `for (const e of m.teams.T) m.setBombCarrier(e, false)` 清干净，
    否则随机命中会导致用例时灵时不灵（`setBombCarrier` 内部虽然有全局唯一清理，
    但"谁拿着"仍然不可控）。
52. **包匪不能用 `scatter()` 定目标点**：`scatter` 的散布半径是 4~11 米，
    而安放要求距包点圆心 `radius*0.75`（约 3.75 米）内 —— 撒到边缘的 Bot
    会站在圈外干等，**永远不下包**。包匪的 `objective` 必须直接是包点中心。
53. **`planting` 必须和 `defuse` 一样在 `navigate()` 里提前 return**：
    安放要原地站 3.2 秒，而「卡住脱困」的判定是"1.2 秒位移 < 0.42m 就算卡住"，
    于是 Bot 刚下包 1.2 秒就被判定卡住、走开换目标，进度直接清零。
    表现就是「Bot 到了包点却永远下不了包」—— 而且这个坑极难从日志看出来，
    因为状态机看起来完全正常。同理，`weaponCheckTimer` 每 0.4 秒的
    `selectBestWeapon()` 也要在 planting 状态跳过，否则会把 C4 换成步枪。
54. **拆弹的所有权必须唯一（重要，曾导致"CT 完全拆不掉包"）**：
    `updateBombInteraction` 是按实体逐个调用的。早期实现是
    「只要当前拆弹者不是自己，就把 `defuser` 改成自己并把 `defuseProgress` 清零」——
    一屋子 CT（尤其 4 个 CT Bot 全冲包时）会在**同一帧内互相抢占**，
    进度被反复清零，永远只等于 1 帧的量（实测 12 秒只涨了 0.017）。
    现在的规则：
      - 当前拆弹者仍然有效（活着 / 按着 E / 在 1.7 米内）时，**谁都不许抢**；
      - 只有本地玩家可以主动接手，且只在进度 < 0.75 秒时（避免误按 E 把队友快拆完的包清零）。
    回归用例见 `test/smoke.js` 第 13 节「三人同时按 E 也能拆掉」。
55. **HUD 进度条要先判拆弹、再判安放**：两个身份在同一帧可能同时为真
    （换边后 handoff 的时序），顺序反了会出现「CT 正在拆弹，进度条却写着安放 C4 并且满格」。

56. **自动拾取必须判「槽位为空」**：`updateGroundItems` 如果无脑覆盖，
    拿着一把 AK 路过地上的手枪就会被换掉，玩家会觉得"我的枪被偷了"。
    同理，**丢枪的人自己要先走开才能捡回来**（`ownerId` + 2.5 米），
    否则槽位一空、下一帧就被自动吸回手里，G 等于没按。
57. **尸体不能复用站姿模型**：早期是「站姿模型 + 把四肢拧一下」当尸体，
    人死了还杵在原地歪着，看起来像抽搐。现在 `drawModel` 开头阵亡直接转
    `drawCorpse()`，画一具平躺的盒子身体。
58. **第三人称枪械材质要用 `w.vmLayer`**：以前写死 `shape.layer`，
    结果 AK（木质）在别人眼里也是金属灰，所有步枪长得一模一样，
    玩家完全看不出对方拿的是什么枪。
59. **手机 UI 千万不要用固定 px**：横屏手机高度只有 320~430px，
    `58px` 的按钮 + `bottom:128px` 的竖排在 320 高的机器上直接顶出屏幕。
    现在全部走 `#touch-ui` 上的 `--tb-*` 变量（`clamp(最小, vh 比例, 最大)`），
    改一处就能整体缩放。
60. **`#touch-ui` 必须 `position: fixed`，不能 `absolute`**：它的父级是 `<body>`，
    absolute + `inset:0` 会以整个文档为基准，页面稍长（或移动端地址栏收放）
    按钮就 anchor 到屏幕外了。
61. **触屏下 HUD 必须重排**：桌面 HUD 把血量放左下、弹药放右下 —— 这两块
    正好被摇杆和开火键压住。`applyInputMode()` 会给 `<body>` 加 `touch-mode`，
    CSS 里把血条/弹药挪到屏幕正下方居中、雷达按屏高缩到 40%~52%。
62. **提示文案不能写死键名**：`按 B` / `按 7` / `松开 E` 对触屏玩家完全无效。
    `match.js` 和 `hud.js` 各有一个 `hint(桌面文案, 触屏文案)` 小函数，
    运行时读 `App.mobile`（中途切操作方式也能立刻生效）。
    ⚠️ `hud.js` 里这个函数**不能叫 `hint`** —— `updateBombProgress` 里有
    `const hint = this.el['bp-hint']` 会把它遮蔽掉，报 `hint is not a function`
    （一次就刷 192 条控制台错误）。所以那边叫 `keyHint`。
63. **测试里触发虚拟按键要用 `touchstart`**：按键监听的是 `touchstart`
    （不是 `click`），合成 `MouseEvent('click')` 完全没反应。见 `test/mobilecheck.js`。
64. **Bot 的「视觉」只有一条 eye→eye 射线**，`COL.visible()` 就是这个。想验证
    "会不会穿墙"必须拿真实对局去审计，不能靠读代码：
    - `test/matchaudit.js`：跑全 Bot 对局，逐次开火/伤害核对视线
    - `test/botvision-diag.js`：手工摆隔墙场景（靶子要在墙后**横向移动**，
      静止靶测不出来 —— 静止时"最后已知位置"本来就等于真实位置）
    - `test/botaware-diag.js`：玩家静默潜伏，看 Bot 会不会凭空找过来
    ⚠️ 这些脚本**必须先建一场 Match 调 setMap()**：`COL.init(map)` 是在
    `Match.setMap` 里调用的，漏了它碰撞网格是空的 → `COL.visible` 永远返回 true，
    看起来"全场透视"（我自己先踩了一次）。
65. **Bot 的"像透视"主要来自三个地方，都不在射击判定里**：
    - 决策层读敌人真实坐标：`chooseSite()` 原来按"敌人离包点多近"给包点扣分，
      等于玩家躲 A 点全队就都去 B 点。现在只允许用 `lastSoundPos` / `lastKnownPos`。
    - 失去视线后仍死盯那个点：现在记忆窗口 1.8 秒，且瞄准偏差随 `memAge` 增长
      （在"大致方向"上扫，而不是隔着墙和玩家对视）。
    - 视锥之外的感知：旧版「8 米内无视视锥」等于背后长眼，玩家绕后还没开枪就被锁定。
      现在背后（>115°）只有 ≤3.5 米或有枪声时才会察觉。
66. **开枪前要复核三件事**（都在 `aimAndShoot` 里）：
    `visStreak >= 0.12s`（防墙缝露一帧就被甩枪）、`COL.visible(eye, teye)`（防缓存过期）、
    枪口前 1.2 米无墙（防贴墙扫射）。枪口被挡超过 0.4 秒会让 `navigate` 主动后退拉角度。
67. **雷达的「地图」和「红点」必须同向旋转**：墙体走 canvas 变换栈
    （`translate(cx,cy) → rotate(±yaw) → scale → translate(-p)`），红点走
    `ang = atan2(dx,-dz) - yaw` 再按 `(sin(ang), -cos(ang))` 摆。这两条路径数学上
    都是 `屏幕 = R(-yaw)·世界偏移`，所以墙体必须是 `rotate(-yaw)`。
    写成 `rotate(+yaw)` 时两者朝相反方向转 —— 表现就是「红点转了、地图不转」。
    `test/radar-diag.js` 用一个记录矩阵的假 ctx 把两条路径的屏幕坐标对起来验证
    （实测 ±90° 时会差 367px，修复后 0.000px）。
68. **静态托管要打版本号**：没有指纹文件名时浏览器会按 Last-Modified 缓存，
    玩家更新后可能还在跑旧 JS/CSS（症状是"新功能没生效"、"改了没变化"）。
    发布前跑 `node tools/stamp.js`，它会给 index.html 里 styles.css 与 js/**.js
    统一加上 `?v=YYYYMMDDHHmm`。`server/relay.js` 已经会剥掉查询串，不受影响。
69. **弹药相关的容量必须用「派生的实际属性」**：`MODS.applyMods()` 会给改装枪算出
    新的 `mag`（扩容弹匣 ×1.5 → AK 45 发），但早期 `reload()` / `finishReload()` /
    每回合补弹都写死 `WEAPONS.get(id).mag`（原厂 30）。结果：装过扩容弹匣的枪
    永远补不满，而且 `reload()` 在 30 发时就判定"已满"，扩容等于纯装饰。
    现在统一走 `Entity.weaponDef(st)`（有改装返回派生值）与 `Match.fillAmmo(e)`
    （回合开始 / TDM 复活 / 买枪 / 捡枪后都调它）。
70. **`nextRound()` 是按 `this.teams[T/CT]` 名单遍历的**：实体若不在名单里
    （测试里手动改 `e.team` 却没同步数组就会这样），就永远轮不到补弹 / 补装备，
    而 `endRound()` 是按 `this.entities` 遍历的 —— 两套遍历口径不一致。
    写测试时要么保持名单一致，要么新建一场干净的比赛来测。

71. **触屏「空白处点击即射击」要延迟判别，不能按下就开火**：`touchstart` 时还不知道
    玩家是要轻点还是拖动转视角，立刻置 `mouseDown` 会走火。现在延迟 90ms：期间位移
    >12px 就判为「只想转视角」并取消开火；否则置 `mouseDown=true`（按住连发，
    之后拖动仍能转视角）。反过来说，<90ms 就抬手的极短轻点 `readInput` 一帧都采不到，
    必须补 80ms 的按住才打得出一发。进入对局 / 退出 / 开购买菜单时统一走
    `_cancelBlankFire()` 收掉计时器与按住状态，并重置 `_blankArmed`。

72. **写在 `evaluate()` 模板字符串里的正则会被 Node 先吃掉反斜杠**：
    `/ver\d+\.\d+\.\d+/` 传进浏览器会变成 `/verd+.d+.d+/`，断言恒假且不报错。
    要么写 `[0-9]` / `[.]`，要么把文本取回 Node 端再判。这次就踩了这个坑。

73. **版本号要单点维护**：`js/ui/menu.js` 的 `M.version` 在 `init()` 里同时写
    `#app-version` 和日志面板的 `#cl-current-ver`。新增一个 `screen` 时记得把它加进
    `Menu.hideAll()` 的名单，否则返回主菜单时那个面板关不掉。

74. **C4 掉落提示框是三处联动**：`index.html` 的 `#bomb-drop-hint`、`styles.css` 的
    两条规则（含 `body.touch-mode` 那条）、`hud.js` 里 `this.el` 的 id 列表与
    `updateBomb` 分支，漏一处就会留下 undefined 引用。位置改由雷达 + 世界标记显示。

75. **击杀卡改竖版时别把 SVG 写死高度**：`MODS.gunSVG()` 出来的 viewBox 是
    `0 0 330 152`（≈2.17:1），且自带 `width/height` 属性。窄卡里要用
    `width:100%; height:auto` 让它按 viewBox 等比缩放；写死 `height:52px` 会变成
    一小条横图，看着像被压扁。另外改装件用「·」连成一串在 216px 宽卡里会被
    挤成断行，改成 `flex-wrap` 的小标签更整齐。
    卡片升版时 `M.version`、日志统计文本、`browsercheck` 里的统计断言要一起改
    （断言已放宽成 `/[0-9]+\s*次提交/`，不要再写死 26）。

76. **地上枪的 `mods` 必须两头都拷贝**：`dropWeapon` 落地时只存 `st.mods` 引用，
    拾取时又把它直接塞进 `e.weapons[slot]`，于是「原枪 / 地上 / 新主人」共享同一个对象；
    任何一处（改装仓库、另一把同款枪）改动都会串改，捡起来就不是落地状态了。
    现在落地 `Object.assign({}, st.mods)`、拾取再拷一次，并给捡来的枪打
    `fromGround: true`；`Match.refreshLoadout()`（由 `App.refreshLoadout` 调用）
    会跳过带标记的枪，否则玩家局内一改仓库就把别人那把满配枪洗成自己的配置。
    测试见 `test/pickup-diag.js`（含旧行为反向验证）。

77. **阵亡掉枪别放在 `e.pos` 正中**：`Entity.drawCorpse()` 的尸体沿前后约 ±0.65m、
    左右 ±0.48m，枪身长 0.72m（半长 0.36），中心至少离 0.84m 才不会被盖住。
    `Match.corpseDropPos()` 取 1.02m（既在轮廓外，又仍在 1.15m 拾取半径内），
    优先身体侧边、用现成的 `spotFree()` 逐个方向试，贴墙角时再绕一圈找空位，
    枪的 yaw 转 90° 让长边与偏移方向垂直。按 G 主动丢枪仍落在脚下（没这问题）。

78. **观战 HUD 别只让雷达跟随 `viewer`**：`App.render` 早就把 `viewer`（阵亡时是被观战者）
    传进 `HUD.update`，但 `updateStats()` 一直只吃 `local`，于是雷达转过去了、
    左下角还显示尸体的 0 HP、右下角还显示自己死前那把枪。现在 `updateStats(match, local, viewer)`
    里统一用 `viewer` 取血量 / 护甲 / 头盔 / 金钱 / 装备 / 投掷物 / 武器 / 弹匣备弹，
    并给两角挂「观战 · 名字」标签；`HUD.statsOwner` 记录当前归属方便断言。
    ⚠️ 顺带发现 `init()` 的 id 名单漏了 `ammo` 和 `helm-ico` —— 低弹药红字与头盔图标
    写好了却因为 `this.el.ammo === undefined` 一直不生效。凡是新增 HUD 元素，
    先检查它有没有进 `init()` 的 ids。
    测试：`test/spectate-hud-diag.js`（含去掉 viewer 的反向验证）、`browsercheck.js` 真机断言、
    `mobilecheck.js` 手机横屏标签不越界。

79. **安放和拆弹别共用一个 `wish.use`**：把 T 安放从 `E` 改到左键时，
    若只是简单地把「E 的映射」换成左键，CT 拆弹也会跟着变成左键（需求是仍用 E）。
    现在 `input.plant`（左键 / 手机开火键）与 `input.use`（E / 手机「使用」）
    分别写进 `e.wish.plant` / `e.wish.use`；`Match.update` 里各自判持有、各自清进度，
    松开左键只清 `plantProgress`，不会把别人正在拆的进度抹掉。
    ⚠️ Bot 没有鼠标：AI 的 `wish.use` 既表示安放也表示拆弹，所以
    `plantHeld = e.wish.plant || (e.isBot && e.wish.use)`；
    `updateBombInteraction(e, dt, intents)` **不传 intents 时必须回落到 `e.wish.use`**，
    否则 `test/smoke.js` 里直接调用本函数的炸弹流程（设置 `t.wish.use = true`）全挂。
    另外手持 C4 时左键要提前掐掉开火分支（`w.cls === 'bomb'`），别再空跑一次 `fire()`。
    测试：`test/plant-input-diag.js`、`browsercheck.js` 的安放 / 拆弹真机用例。

80. **C4 俯视别把伪 viewer 喂给两角 HUD**：为了让雷达以炸弹为圆心，
    `bombCam` 时传给 `HUD.update` 的 viewer 只有 `pos/yaw/team/eyePos`，
    **没有 `health` / `weapon()`**。若 `updateStats` 照常拿它当观战对象，
    左下角会显示 NaN、右下角直接抛异常。所以 `HUD.update` 加第 6 参数 `bombCam`：
    为真时两角回落到 local、观战标签隐藏、`updateSpectate` 换成专属文案；
    `App.spectateMates()` 同时返回 []（俯视时左右键不切人）。
    旧用例「T 全灭应回退观战敌方」的期望也要跟着改成「切 C4 俯视」。
    ⚠️ 装备栏改成 `innerHTML` 的 chip 后，无头测试里手写的 DOM 桩必须让
    `innerHTML` 同步 `textContent`，否则旧的 textContent 断言永远读到空串。

81. **白色曳光只认「当前第一人称的人」射出的子弹**：`Match.fire()` 对所有实体
    （含 Bot）都会 push tracer，若直接在渲染里按 `tr.white` 上白色，敌人子弹也会变白、
    观战时还会看到自己尸体的旧弹道。现在 tracer 带 `owner`，渲染用
    `Match.isFirstPersonTracer(tr, fpOwner)`；`fpOwner` 来自新增的
    `App.firstPersonEntity(m, local)`（活着=自己 / 观战=队友 / C4 俯视=null），
    HUD 的 viewer 也复用它，观战切人时两角数值与弹道一起切。
    ⚠️ 每发仍要 push tracer（普通橙黄短火光是弹着反馈，`smoke.js` 断言 `length > 0`），
    白色只是**按概率升级**同一条，不要改成「抽中才生成」。
    ⚠️ 打空时 `res.point` 在 300m 外，白色线会横穿整张地图；只在生成 tracer 时
    把 `to` 截到 60m，命中点 / 弹孔 / 伤害判定仍用原始 `res.point`。
    寿命从写死的 `0.07` 改成按 `tr.life` 回收，否则白色 0.26s 会在 0.07s 被提前清掉。
    测试：`test/tracer-body-diag.js`、`browsercheck.js` 真机断言。

82. **人物碰撞分离：完全重合时别把单位向量再除一次**：`d < 1e-5` 分支若写成
    `dx = cos(ang); dz = sin(ang); d = 1e-5;` 再算 `nx = dx / d`，方向会被放大 10 万倍，
    一帧把人推出地图（实测 84199m），而「只判下限 `>= 0.84`」的断言还会误判通过。
    现在重合分支直接给单位方向 `nx/nz` 且 `push = 0.842`，普通分支才用 `dx/d`。
    单元测试的「分开了」断言必须**同时有上下限**（`sepOK`）。
    另：`nudgeBody()` 推开前用 `COL.overlap` 查目标位置是否卡墙（AABB 从脚底 +0.08 起，
    别把地面误判成墙），一侧推不动就把份额全转给另一侧；本地玩家质量更大只让 20%；
    上下错层不碰撞；`alive` 过滤天然实现「死后没有碰撞体积」。
    `Match.update()` 在实体循环**前后各调一次** `separateBodies()`：前一次保证开火判定
    用的是分开后的位置，后一次处理本帧移动产生的重叠。

83. **`COL.raycast` 精确轴向会打不中墙**：yaw 正好 0/90/180/270° 时
    `cos()` 给出 ~1e-16 的极小方向分量，除以它得到「负的巨大 tDelta」，
    DDA 于是一路沿这个轴乱步进（guard 512 次都走不到目标格子），`raycast` 返回
    `hit=false`，子弹打不中墙、曳光画到 300m 外。现在归一化后把
    `|ax/ay/az| < 1e-9` 的分量钳成 0，该轴 `tMax` 变 Infinity，遍历正常。
    ⚠️ 有散布（`coneDir`）时方向带随机偏移通常不复现，所以这个 bug 藏了很久；
    无头用例里 `Math.random = () => 0` 会让散布恰好为 0，正好把它逼出来。
    改完跑全量 `test:all`（含 `matchaudit` 视线审计）确认 Bot 感知没回归。

84. **区域安全度矩阵别做成新文件**：十几个诊断脚本各自用 `vm.runInContext`
    按固定清单加载 `js/game/*.js`，新增 `safety.js` 会让所有脚本都报
    `TeamIntel is not defined`。所以 `TeamIntel` 类直接写在 `match.js` 里，
    Bot 只通过 `m.teamIntel(team)` / `m.reportIntel()` 访问。
    ⚠️ `Match.setMap()` 与 `nextRound()` 都要重建矩阵，否则换图后网格边界
    还是上一张图的，情报也串到下一回合。
    ⚠️ 枪声聚合连发时 `applyDanger` 必须先判 `rep.src !== this.team`：
    第一发走的是「敌方才扣安全度」的分支，聚合分支若漏判，友军连发会把
    自家矩阵压低（真机断言抓到 `T.safetyAt ≠ 0.5`）。
85. **逗留计时不能「换格子就清零」**：6m 网格下 Bot 沿边界小幅游走会
    反复跨格，`areaDwell` 永远攒不到 8 秒（实测静默 40 秒也不换区）。
    `trackDwell()` 用 8.4m 半径做迟滞：没真正走出这块区域就继续累加。
    另外 `canRoam()` 必须直接查 `teamIntel.bestGunfire()`，不能只依赖
    `perceive()` 写进来的私有 `lastSoundPos`（无头用例直接调 `decide()` 时
    `perceive` 根本没跑，会误判成「无交火」）。
86. **C4 撤离不能把「平静局」判成必撤**：如果倒计时 5~10 秒一律撤离，
    CT 会在没人威胁时永远放弃拆包、白送 T 一分。`shouldEvacuateBomb()` 里
    必须留一条「正在 1.7m 内拆弹且 `defuseTime - progress + 0.35 < timer`
    → 继续拆」的例外；同时用 `bombAreaSafety('CT', 9) >= 0.56` 保证
    「周边安全度较高」才撤，T 正在交火时矩阵会被压低、CT 不会跑。
    爆炸半径统一用 `Match.BOMB_BLAST_RADIUS`（撤离判定与 `explodeBomb()` 共用）。
87. **HE 手雷「没有伤害」的真因不是没爆炸**：`GRENADES.explode()` 走
    `Match.applyDamage()`，被 `friendlyFire=false` 的友军过滤整条挡掉（自己 / 队友 0 伤害），
    加上 `(1-d/R)²` 衰减在 5m 处只剩 11 点，玩家体感就是没伤害。修法：
    给 `applyDamage` 加第 6 参数 `opts.blast` 跳过友军开关、衰减改 `1-(d/R)²`、
    距离基准从脚底换成躯干中心（+0.9m）、范围内保底 1 点，并传武器对象而不是字符串 `'he'`
    （旧写法会让击杀信息栏显示 `undefined`）。⚠️ `matchaudit.js` 的伤害 hook 也要跳过
    `opts.blast`，否则隔墙爆炸会被误报成「透视伤害」。另外 Bot 开始投烟雾后，
    `COL.visible()` 会因 `smokeBlocker` 返回 false，但子弹走的 `COL.raycast` 不检查烟雾
    —— 穿烟命中是正常交火，审计必须用「临时摘掉 smokeBlocker 的纯几何视线」判定，
    否则 `test:all` 会概率性报 1~4 次假「透视伤害」（实测 6 连跑才定位到）。
88. **爆炸建模必须当帧删**：`G.update()` 里只设 `g.dead=true`、等下一帧开头才 splice，
    爆炸那一帧 `G.draw()` 仍会画出这颗雷。改成爆炸分支里立刻 `G.list.splice(i,1)`，
    `draw()` 再加 `dead` 兜底。另外特效的 `life` 必须与 `match.js` 回收用的
    `fx.life || 0.35` 一致（旧版渲染按 0.4 算淡出、逻辑 0.35 就删了，尾巴被切掉）。
89. **Bot 投掷力度别拍脑袋**：`GRENADES.throw()` 的 `velY = dir[1]*power + 2.2`，
    power 同时放大初速和滞空时间，落点是超线性的。实测 pitch=0.2 时
    power 8/12/18/21 → 落点 7.9/11.0/18.6/23.0m，拟合 `power ≈ 0.86×距离 + 1.2`；
    早期按 `距离×1.75` 估算把 12m 的雷丢到 23m 外，真机用例「敌人没掉血」就是这么来的。
    同理，安放锁移动必须在 `e.update()`（真正按 wish 移动）**之前**做：
    `updateBombInteraction()` 在循环末尾才跑，那时位置早变了，而且本地玩家 wish
    每帧由 `applyLocalInput` 重写，事后清零根本没用。
90. **已安放的 C4 不是掉落物**：安放成功只设了 `planted=true` / `bomb.pos`，
    没显式清 `dropped`；更明显的是所有 CT Bot 在 `bombPlanted` 分支里都把
    objective 设成 C4 脚下，整队一窝蜂挤到爆心，观感就是「被掉落物吸过去」，
    倒计时一到集体被炸死。修法：`Match.isDroppedBomb()` 做单一判定（安放 /
    携带 / 爆炸一律 false）、安放时清 `dropped` 与 `carrier`、
    `BotController.chooseDefuser()` 只派一名拆弹手（带钳优先、正在拆的续任），
    其余 CT 留在原位警戒。
91. **T 侧同样要撤、同样不能被 C4 吸住**（#90 只修了 CT，漏了 T）：
    ① `shouldEvacuateBomb()` 第一行 `e.team !== 'CT'` 直接 return，T Bot 永远不撤，
    倒计时最后几秒守在自己包旁边一起被炸死；改成 CT/T 都判，CT 保留「来得及拆完就继续拆」例外，
    安全度也按自己阵营查。
    ② `decide()` 的 `bombPlanted` 分支里 T 的 objective 直接写成 `bombPos`，整队朝已安放的 C4
    聚成一堆 —— 这才是「匪徒被 C4 吸引」的真因。新增 `BotController.bombGuardPoint()`：
    沿自己相对 C4 的方向、左右交替找不嵌墙的点，落在外围约 10m。
    测试：`ui-c4-accuracy-diag.js` 第 5 节（含旧版 objective/撤离阵营的源码回放反验证 + 主循环实跑）。
    另外真机拆弹用例已改成独立干净对局：用正在跑的那局会被流弹打死（复活瞬间进度清零）
    或被包点箱子挤开 4m，属于测试环境问题而非产品 bug。
92. **帧率一直不刷新**：`HUD.init()` 注册的是 `el['fps-meter']`，`update()` 却写 `el.fps`
    （undefined），所以 `<div id="fps-meter">` 的初始 `-- FPS` 从来没被替换过。
    改 UI 文本类元素时务必核对注册名与读取名一致。
93. **C4 滴答方向写反**：`rate = 0.28 + (1 - timer/40) * 0.9` 里 rate 是「距下一声的间隔」，
    时间越少 rate 越大 → 实际越来越慢。改成 `0.12 + 0.88 * remain^1.5`（remain = timer/BOMB_FUSE），
    30s 时 ≈1.0s、临引爆 ≈0.12s。改这类公式先想清楚变量方向。
94. **移动精度只罚"正常跑动"**：旧的 `if (speed > 0.8)` 对蹲移 / 静步同样生效，
    且蹲下 ×0.72、静步 ×0.82 会让「不受移动影响」变成「比站着还准」。
    现在玩家：`Match.movementSway()` 只在非蹲非静步且速度 >0.8 时返回 >0，
    蹲移/静步/静止三者 `currentSpread` 完全相等，跑动时再叠加一个确定性的准心摆动
    （约 0.6°，只作用于玩家，Bot 保持原模型以免动到已校准的 AI 基线）。
95. **Bot 角色要分「基础角色」和「当前角色」两层**：
    `baseRole` 是开局按配比分到的长期定位，`roleNow()` 才是当下生效的角色
    （拿 AWP → 精确射手、T 拿 C4 → 支援防御，丢了自动还原）。
    ⚠️ **购买必须用 `baseRole`**：如果用 `roleNow()`，持包的狙击手会被判成支援防御，
    按支援手逻辑买一把 AK，交出 C4 后就永远等不到 AWP 了（角色退化）。
    行为用 `roleNow()`（临时职责），购买用 `baseRole`（长期规划）。
96. **角色比例要用最大余数法分配，不能按概率随机**：
    `Math.random() < 0.6 ? breach : ...` 在小队伍里经常分不出狙击手（5 人队可能 5 个突破）。
    用「先取整、剩余名额按小数部分从大到小补」，保证返回长度 === 人数且比例最接近目标，
    顺带保证「每次分配前先洗牌」，否则永远同一批 Bot 拿狙。
97. **换区/查探的行为阈值改成按角色缩放后，旧测试会概率性失败**：
    `DWELL_LIMIT = 8` 被改成 `8 / role.roam`（突破 5.2s / 支援 14.5s / 狙击 20s），
    于是原本「逗留 12 秒必定换区」的断言在随机到狙击手时不成立了。
    修法是**让断言与角色无关**：要么显式指定 `baseRole = 'breach'`，
    要么把灌进去的逗留时长提到超过所有角色的上限（26 秒）。
    同类问题还出现在 browsercheck 的「真机换区巡逻」断言上。
98. **无头浏览器会被游戏判定成触屏设备**：Headless Edge 报告
    `navigator.maxTouchPoints = 10` 且 `matchMedia('(pointer: coarse)')` 匹配，
    游戏据此走 `body.touch-mode`，于是
    「安放提示文案」变成触屏版（「按住「开火」」而不是「按住左键」）、
    「击杀卡」从靠右变成居中 —— 桌面断言集体失败，但产品行为其实是对的。
    修法：桌面端测试显式加 URL 参数 `?touch=0`（`App.detectTouchDevice()` 支持强制覆盖）。

99. **触屏判定绝不能拿「屏幕小」当判据**：旧代码是
    `hasTouch && (coarse || Math.min(innerWidth, innerHeight) <= 900)`，
    两个条件叠加就必然误判：
    - 桌面窗口高度 < 900 是常态（1080p 开窗 ~900、笔记本 1366×768 更小）
    - Windows 触摸本 `maxTouchPoints > 0`，部分桌面浏览器 `ontouchstart` 甚至恒为 true
    → 电脑上打开却进了「手机操作模式」，一屏虚拟摇杆，几乎没法玩。
    正确判据（`js/util/device.js`）按优先级：
      ① UA 是手机/平板 → 触屏
      ② **`any-pointer: fine`（设备上存在鼠标/触控板/笔）→ 键鼠**
         （这条专治「触摸本把主指针识别成手指」：只要接了鼠标/有触控板就判键鼠）
      ③ `pointer: coarse` + `hover: none` → 触屏
      ④ 其余 → 键鼠
    ⚠️ 无头浏览器会报 `coarse + noHover + anyFine:false`（它确实没有鼠标），
       所以判定为触屏是「技术上正确」的 —— 桌面自动化测试要继续用 `?touch=0`。
    配套：运行时兜底 —— 触屏模式下按下物理键盘就自动切键鼠（虚拟按键是直接写
    `this.keys`，不触发 keydown，所以 keydown 只可能来自真实键盘）。

100. **射线 DDA 会在「终点所在的格子」里漏检碰撞体**（本项目最严重的碰撞 bug）：
    `COL.raycast` 的网格步进里写了两道 `if (tMax > maxDist) break;`——一道在
    步进前、一道在步进后。步进已经把 `ix/iz` 移到新格子了，第二道 break 直接
    退出循环，**这个新格子从头到尾没有被查询**。而它恰好是射线终点所在的格子，
    于是「射程最后 4m（一个 CELL）内的墙全部隐形」。
    症状（很容易被误判成 AI 问题）：
      - Bot 隔着墙锁定你：`perceive` 的 `COL.visible(eye→eye)` 走的是同一条射线
      - 子弹打穿贴脸的薄墙：`traceShot` 先 raycast 取墙距，漏检就直接打到人
      - 观感是「敌方对着墙开枪」——其实它真的「看见」了你
    实测：4000 条随机射线里 **8.8% 漏掉了本应命中的墙**（旧实现）。
    修法：只保留**步进前**的那一道判断（`if (tNext >= maxDist) break;`），
    步进后不再 break，让循环体下一轮自然查询新格子。
    验证：`test/smoke.js` 第 20 组 + `test/bot-wall-diag.js`。

101. **空间哈希的 `stamp` 不能从 0 开始**：`marks = new Int32Array(n)` 初值全 0，
    `stamp = 0` 时第一次 `overlap` / `raycast` 会命中
    `if (marks[idx] === stamp) continue` → **所有碰撞体被当成「本轮已处理」全部跳过**。
    表现为「每张地图加载后的第一条射线什么都打不到」（第一条视线能看穿全图）。
    修法：`COL.init` 里 `stamp = 1`。
    注意 `overlap` 与 `raycast` **共用** `marks` 和 `stamp`，各自的 `stamp++`
    互不干扰；只要不从 0 起就不会撞车。

102. **路点自动连线只看「1.5m 高的视线」会把平台当成能穿过去**：
    `NAV.build` 原本用 `COL.visible(a+1.5, b+1.5)` 判连通。荒漠据点中路那座
    **1.0m 高**的平台，1.5m 的视线正好从平台上方掠过 → 一条「直接穿平台」的边
    被连上，A* 认为能走，Bot 沿直线撞在平台垂直侧壁上，就是玩家说的「蹭墙」。
    ⚠️ 跳跃高度只有 0.85m（`jumpVel 5.2 / gravity 16`），1.0m 平台**跳不上去**。
    修法：连线时沿边每 0.3m 采样一次地面高度（`NAV.groundYAt`），连续两个
    采样点都比起点高出台阶高度（0.46m）才拒绝；只高一个采样点的是「擦着障碍
    边角飞过」的测量尖峰，不算堵。
    ⚠️ `walkable` **有方向性**（平台→地面能走下来，地面→平台走不上去），
       而导航图是**无向**的，所以必须两个方向都测。

103. **地图路点可能直接写在墙体和箱子内部**：冰封禁区有 8 个路点
    （如 `[-30,0,-13]` 落在 z=-13 的砖墙包围盒里、`[-20,0,-5]` 落在箱子里）。
    以前 raycast 在终点格子漏检，这些点反而「看起来」连着边，问题被完全掩盖；
    射线修好后它们立刻变成零连接的死点，Bot 寻路选中就卡死在墙里。
    修法：`NAV.build` 里对每个路点做 `standable()` 校验，非法就按 0.3m 步长、
    8 个方向向外吸附到最近空地（`snapToOpen`）。四张图吸附数：3 / 4 / 5 / 30，
    最大位移 1.5m（正好把埋在墙里的点推出墙面）。
    配套：`ensureConnected()` 用最大连通分量为骨干，把稀疏地图里因严格判据
    而分裂出去的点接回来，保证导航图 100% 连通。

104. **远距离连发是「对着墙扫射」的另一半原因**：射线修好后 Bot 不会再隔墙
    锁定，但实测 25m 左右开火时瞄准偏差中位 1.4°、P90 4°，在目标处就是
    1~2m 落点误差，连发时几乎整梭子都铺在墙上。修法：22m 外只打 3 发一组的
    点射，且准心容差随距离收紧（`dotMin` 0.995 → 0.9988）。修完偏差 P90 从
    4.0° 降到 2.8°，射击总数减少一半，观感上不再「站在原地泼水」。
    ⚠️ 不要靠「提高精度」来解决——玩家之前明确反馈过「Bot 拿枪后打太准」。

105. **诊断脚本一定要固定随机种子**：`bot-wall-diag.js` 早期用裸 `Math.random`，
    同一份代码连跑三次「正面顶墙」分别是 3145 / 2143 / 1527 帧，完全无法判断
    改动有没有用。现在在 vm context 里注入 mulberry32（`DIAG_SEED` 环境变量），
    同种子下可做 A/B（例如禁用某段逻辑再跑一次）。
    另外统计口径要排除跳跃帧：`b.onGround` 为假时 bot 本来就在位移，不能算蹭墙。


---

## 9. 版本控制状态

已在 `offline-fps/` 内初始化 git 仓库并提交基线：
- 分支：`main`
- 基线提交信息：`TACTICAL STRIKE v0.1.0 — 离线网页版 CS 风格 FPS 基线交接`
- `.gitignore` 已排除 `dist/`、`node_modules/`、编辑器文件

换机器后建议：
```bash
git clone <你的远程仓库>     # 如果推到了远程
# 或直接解压 tar.gz，然后：
git status && git log        # 确认基线在
```

---

## 10. 常见问题速查

**Q：双击 index.html 打不开游戏 / 黑屏？**
A：检查浏览器控制台。多半是 WebGL2 不可用（老显卡或禁用硬件加速）。换 Chrome/Edge 最新版，或在设置里开硬件加速。测试里可用 `node test/browsercheck.js` 复现并拿到堆栈。

**Q：想加联机，但不知道怎么开始？**
A：看 §3 的协议表和 `js/net/transport.js`。新增传输方式只需实现 `send/on` 两个接口；上层 `Room` 不用改。当前缺的是 `state`/`input` 的实际同步逻辑，入口在 `Match` 里。

**Q：改完代码不确定有没有坏？**
A：`node tools/syntax-check.js` → `node test/smoke.js` → `node test/navdiag.js` → 改到渲染/UI 再跑 `node test/browsercheck.js`。四个都过基本就安全。

**Q：帧率掉了？**
A：先用 `npm run test:browser` 看每帧 JS 耗时和 draw call 数。常见原因：① 新增物体没走实例化通道而是单独 draw；② Bot 感知改成每帧全场射线了；③ 贴图层数暴增导致纹理数组过大。

**Q：贴图看着不对（糊/串色/黑块）？**
A：WebGL2 `TEXTURE_2D_ARRAY` 每层独立 mipmap，不会串色。黑块通常是贴图没写 alpha 或尺寸不是 1024。

---

## 11. AI 助手上下文续接

本项目的**完整开发上下文**已经打进包里：`docs/dev-notes.md`

内容包含三轮迭代的完整记录：
- 每轮的用户需求原文与实现方案
- **每个 bug 的根因与修复方案**（含被否掉的错误猜测）
- 性能实测数据（draw call、每帧 JS 耗时、Bot 模拟速度）
- 导航连通性排查的完整过程与修复手法

如果后续需要 AI 助手继续协助，把这个文件放到新工作区的 `.workbuddy/memory/` 下，
或直接把 `docs/dev-notes.md` 作为上下文提供，即可无缝续接。

> 原件在工作区的 `.workbuddy/memory/2026-11-12.md`（已剔除其它项目内容后复制过来）。
