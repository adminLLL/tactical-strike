/* ============================================================
   main.js — 应用入口：状态机 / 输入 / 主循环 / 渲染 / 观战
   全局命名空间: App
   ============================================================ */
(function (global) {
  'use strict';

  // === CONFIG ===
  // 胜利结算画面停留秒数，到点自动退回房间（0 或负数 = 不自动返回，只等玩家点按钮）
  const VICTORY_AUTO_SEC = 6;
  // 手机拖动转视角的灵敏度倍率（相对鼠标；像素级拖动比鼠标"短"，所以放大）
  const TOUCH_SENS_MUL = 2.2;

  const App = {
    // 天气粒子（雪 / 沙 / 落叶 / 尘埃）。跟随相机循环利用，不随场景释放。
    weather: { type: null, parts: [], t: 0 },
    state: 'menu',            // menu | lobby | playing | paused | victory
    match: null,
    room: null,
    canvas: null,
    keys: Object.create(null),
    mouseDX: 0, mouseDY: 0,
    mouseDown: false,
    rightDown: false,
    pointerLocked: false,
    lastTime: 0,
    acc: 0,
    fixed: 1 / 60,
    fps: 60, fpsAcc: 0, fpsCount: 0,
    spec: { yaw: 0, pitch: 0, pos: [0, 0, 0], target: null },
    specIndex: 0,          // 阵亡观战时当前看的队友序号
    freeCam: false,
    // 受击反馈：镜头抖动状态
    hurtShake: { t: 0, dur: 0, mag: 0, seed: 0 },
    // ESC 关闭购买菜单后，浏览器会短暂拒绝 requestPointerLock。
    // 这段宽限期内忽略 pointerlockchange 的自动暂停，避免误弹暂停/退出菜单。
    pointerLockGraceUntil: 0,
    // 触屏模式：true 时改用屏幕虚拟按键，并且完全不走指针锁定
    mobile: false,
    crouchToggled: false,  // 下蹲切换状态：按一下蹲、再按一下站起（不再是按住）
    _touchEl: null,        // { root, stick, knob, look }
    _touchShown: false,    // 虚拟按键当前是否已显示（避免每帧写 DOM）
    _touchActive: null,    // 虚拟按键当前是否可操作
    // 后台驱动：网页隐藏时 rAF 会被浏览器完全停掉，游戏会冻结。
    // 用 Worker 心跳 + setInterval 兜底继续推进逻辑（只算不回渲染）。
    bgWorker: null, bgTimer: null, bgLast: 0, bgActive: false,
    _audioWasEnabled: true,

    /* ============================================================
       启动
       ============================================================ */
    init() {
      // ① 前置设备检测：页面一加载就确定手机/桌面，立即打上 body.touch-mode 标记。
      //    不要等 Renderer.init（生成纹理/编译着色器，手机上要好几秒）跑完才检测 ——
      //    否则菜单/加载画面先按桌面布局渲染，进了游戏才切成触屏。
      if (global.Menu && Menu.loadSettings) Menu.loadSettings();
      this.applyInputMode();

      this.canvas = document.getElementById('gl');
      const ok = Renderer.init(this.canvas);
      if (!ok) {
        // v2.0：不再写死 WebGL2 —— 渲染器会先试 WebGL2，再回退 WebGL1（图集 + 实例化扩展），
        // 都失败时才真正失败，并把具体原因（failReason）显示出来。
        const why = (Renderer && Renderer.failReason) ? Renderer.failReason : '';
        document.getElementById('menu-status').textContent =
          '渲染器启动失败：当前浏览器/设备无法创建 WebGL 上下文。' +
          (why ? '（' + why + '）' : '') +
          ' 请更新浏览器（Chromium / Firefox）或在浏览器设置里开启硬件加速后重试。';
        return;
      }
      HUD.init();
      Menu.init({
        onQuickPlay: () => this.quickPlay(),
        onCreateRoom: () => this.createRoom(),
        onJoinRoom: (o) => this.joinRoom(o),
        onLobbyBack: () => {
          if (this.room) { this.room.pushChat('房间已解散', '系统', true); this.room.close(); }
          this.room = null;
          this.state = 'menu';
          Menu.showMenu();
        },
        onStartMatch: () => this.startMatch(),
        onAddBot: (team) => this.addBot(team),
        onRemovePlayer: (id) => this.removePlayer(id),
        onMoveSelf: (team) => this.moveSelf(team),
        onMapSelect: (id) => { if (this.room) this.room.setMap(id); },
        onRoomMap: (id) => { if (this.room) { this.room.setMap(id); Menu.renderRoom(this.room); } },
        onRoomName: (v) => { if (this.room) { this.room.name = v || '新建房间'; } },
        onRoomSetting: (k, v) => {
          if (!this.room) return;
          this.room.setSetting(k, v);
          Menu.renderRoom(this.room);
        },
        onFillBots: () => this.fillBots(),
        onRemoveBots: () => this.removeBots(),
        onRoomReady: () => this.toggleReady(),
        onChatSend: (t) => this.sendChat(t),
        onSetting: (k, v) => this.onSetting(k, v),
        onResume: () => this.resume(),
        onQuit: () => this.quitToMenu(),
        onVictoryBack: () => this.exitToRoom(),
        onVictoryMenu: () => this.exitToMenuFromVictory()
      });
      BUYMENU.init();
      if (global.ARSENAL) {
        ARSENAL.init({
          onClose: (from) => { if (from === 'lobby') Menu.showLobby(); else Menu.showMenu(); },
          onChange: (weaponId) => this.refreshLoadout(weaponId)
        });
      }
      // 前置检测已在 init 开头跑过；这里在 Renderer.init 之后再补一次，
      // 让渲染缩放（setRenderScale）生效——其余部分幂等，不会重复副作用。
      this.applyInputMode();
      this.initTouch();
      this.bindInput();
      global.addEventListener('resize', () => Renderer.resize());
      Menu.showMenu();
      this.lastTime = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    },

    /* ============================================================
       输入
       ============================================================ */
    bindInput() {
      const canvas = this.canvas;

      document.addEventListener('keydown', (e) => {
        const k = e.code;
        // ---- 输入方式自动纠偏 ----
        // 判定可能出错（比如把触摸笔记本当成手机）。如果当前是触屏模式，
        // 而玩家真的按下了物理键盘（虚拟按键是直接写 this.keys，不触发 keydown），
        // 那说明他在用键鼠 —— 立刻切回键鼠，别让他被一套虚拟摇杆困住。
        // 只作用于本次会话，不覆盖用户的「操作方式」设置。
        // 不限制 state：在菜单里按一下键同样能说明「这是电脑」
        if (this.mobile && !this._kbAutoSwitched) {
          const tag = e.target && e.target.tagName;
          if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
            this._kbAutoSwitched = true;
            this._forceMouse = true;
            this.applyInputMode();
            if (global.HUD && HUD.banner) {
              HUD.banner('已切换为键鼠操作', '检测到键盘输入 · 可在设置里改「操作方式」', '#6cb6f0', 2.6);
            }
          }
        }
        // ---- 浏览器快捷键防护 ----
        // 下蹲已改用 C（不再用 Ctrl）：Ctrl 是浏览器修饰键，Ctrl+R 刷新网页、
        // Ctrl+W 关标签、Ctrl+滚轮缩放、Ctrl+右键弹菜单 —— 这些浏览器保留快捷键
        // JS 拦不住（靠 beforeunload 二次确认 + 全屏键盘锁兜底，见下方）。
        // 这里对游戏内误触的 Ctrl/Cmd 组合键吞掉默认动作（Ctrl+S 保存、Ctrl+A 全选、
        // Ctrl+D 收藏等），但仍放行按键本身写入 keys，避免误伤输入。
        const inField = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
        if (!inField && (e.ctrlKey || e.metaKey) && this.state !== 'menu') {
          e.preventDefault();
          e.stopPropagation();
        }
        // ⚠️ Tab 的默认行为必须在**所有分支之前**无条件拦掉：
        //    原来 `if (e.repeat) return;` 写在最前面，长按 Tab 时重复事件的
        //    repeat=true 直接 return，preventDefault 没执行 → 浏览器开始切换焦点，
        //    长按久了焦点跑出画布甚至切走窗口。
        if (k === 'Tab') {
          e.preventDefault();
          if (this.state === 'playing' && !BUYMENU.open) {
            this.toggleScoreboard = true;
            if (global.HUD) HUD.showScoreboard(true);
          }
          this.keys[k] = true;
          return;
        }
        if (e.repeat) return;
        this.keys[k] = true;
        // 结算画面：Enter / Space / Esc 立刻返回房间，不用等倒计时
        if (this.state === 'victory') {
          if (k === 'Enter' || k === 'Space' || k === 'Escape') {
            e.preventDefault();
            this.exitToRoom();
          }
          return;
        }
        if (k === 'Escape') {
          e.preventDefault();
          // ESC 优先关闭购买菜单，绝不能触发 pause/resume
          if (BUYMENU.open) { this.closeBuyMenu(); return; }
          if (this.state === 'playing') this.pause();
          else if (this.state === 'paused') this.resume();
          return;
        }
        if (this.state !== 'playing') return;
        if (k === 'KeyB') {
          e.preventDefault();
          if (BUYMENU.open) { this.closeBuyMenu(); }
          else if (BUYMENU.show()) { document.exitPointerLock && document.exitPointerLock(); }
          return;
        }
        if (BUYMENU.open) {
          if (k.startsWith('Digit')) {
            const n = parseInt(k.slice(5), 10);
            if (n >= 1 && n <= 9) BUYMENU.handleHotkey(n);   // 两级：先选分类，再选物品
          }
          return;
        }
        const m = this.match;
        if (!m || !m.local) return;
        const e2 = m.local;
        // ⚠️ 数字键**永远**只切换武器，不再在购买阶段变成"快速购买"。
        //    早期这里是「freeze 阶段数字键=快速购买」，于是玩家下一回合想按 1
        //    切回主武器，实际却买了一把 AK47 —— AWP 被顶掉还扣了钱。
        //    现在买枪只能通过 B 打开购买菜单（或菜单里的数字快捷键）。
        switch (k) {
          case 'Digit1': this.selectSlot(1); break;
          case 'Digit2': this.selectSlot(2); break;
          case 'Digit3': this.selectSlot(3); break;
          case 'Digit4': this.selectSlot(4); break;
          case 'Digit5': this.selectSlot(5); break;
          case 'Digit6': this.selectSlot(6); break;
          case 'Digit7': this.selectSlot(7); break;
          case 'KeyR': e2.reload(); break;
          // C = 下蹲（切换）：按一下蹲、再按一下站起
          case 'KeyC': this.crouchToggled = !this.crouchToggled; break;
          // G 改成「丢枪到地上」（其他玩家/自己走过去能捡回来）。
          // 手雷仍然可直接用鼠标左键投掷，见 Match.update 里的 grenade 分支。
          case 'KeyG': this.dropGun(); break;
          case 'KeyF': e2.flashlight = !e2.flashlight; break;
          case 'F1':
            e.preventDefault();
            this.toggleBot();
            break;
        }
      });

      document.addEventListener('keyup', (e) => {
        this.keys[e.code] = false;
        if (e.code === 'Tab' && global.HUD) {
          this.toggleScoreboard = false;
          HUD.showScoreboard(false);
        }
      });

      // 滚轮切枪：向前滚（deltaY < 0）看上一个武器，向后滚看下一个
      document.addEventListener('wheel', (e) => {
        if (this.state !== 'playing') return;
        if (BUYMENU.open) return;               // 购买菜单开着时把滚轮留给菜单
        if (!this.match || !this.match.local) return;
        e.preventDefault();
        this.selectSlotDelta(e.deltaY > 0 ? 1 : -1);
      }, { passive: false });
      document.addEventListener('mousemove', (e) => {
        if (this.pointerLocked) {
          this.mouseDX += e.movementX || 0;
          this.mouseDY += e.movementY || 0;
        }
      });
      document.addEventListener('mousedown', (e) => {
        if (this.state !== 'playing') return;
        // 触屏模式：开火/开镜/观战切换全由虚拟按键负责，
        // 这里直接退出，避免触摸合成的 mouse 事件把指针锁定/开火状态搅乱
        if (this.mobile) return;
        // 购买菜单打开时指针已解锁，点击必须留给 UI，否则会重新锁定指针导致买不了
        if (BUYMENU.open) return;
        // 阵亡观战：左键看下一个队友 / 右键看上一个队友（第一人称）
        const local = this.match && this.match.local;
        if (local && !local.alive) {
          if (e.button === 0) { this.cycleSpectate(1); return; }
          if (e.button === 2) { this.cycleSpectate(-1); return; }
        }
        if (!this.mobile && !this.pointerLocked) { this.lockPointer(); return; }
        if (e.button === 0) this.mouseDown = true;
        if (e.button === 2) { this.rightDown = true; this.toggleScope(); }
      });
      document.addEventListener('mouseup', (e) => {
        if (e.button === 0) this.mouseDown = false;
        if (e.button === 2) this.rightDown = false;
      });
      document.addEventListener('contextmenu', (e) => e.preventDefault());

      // 比赛进行中关标签 / Ctrl+W 会被浏览器拦成"确认离开"，避免误关丢掉对局
      global.addEventListener('beforeunload', (ev) => {
        if (this.state === 'playing' && this.match) {
          ev.preventDefault();
          ev.returnValue = '比赛进行中，确定要离开吗？';
          return ev.returnValue;
        }
        return undefined;
      });

      // 全屏时尝试锁定键盘（Keyboard Lock API）：可以把 Ctrl+W 这类
      // 浏览器保留快捷键交给页面，是唯一能真正拦住它的官方手段。
      const tryLockKeyboard = () => {
        const kb = navigator.keyboard;
        if (!kb || !kb.lock) return;
        if (!document.fullscreenElement) { if (kb.unlock) kb.unlock(); return; }
        try {
          const p = kb.lock(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Escape', 'Tab', 'Space']);
          if (p && p.catch) p.catch(() => { });
        } catch (err) { /* 非全屏或不支持，忽略 */ }
      };
      document.addEventListener('fullscreenchange', tryLockKeyboard);

      document.addEventListener('pointerlockchange', () => {
        this.pointerLocked = (document.pointerLockElement === this.canvas);
        // 触屏模式本来就不锁指针，别把"没锁定"当成"玩家按了 ESC"去暂停
        if (this.mobile) return;
        // 刚关闭购买菜单时不要自动暂停（见 closeBuyMenu 的说明）
        const now = global.performance ? performance.now() : Date.now();
        if (now < this.pointerLockGraceUntil) return;
        // ⚠️ 切出浏览器（切标签页 / Alt-Tab / 最小化）也会丢指针锁定，
        //    但那不是玩家想暂停 —— 这种情况直接跳过自动暂停，
        //    否则「切出去看一眼」回来就变成暂停菜单了。
        if (document.hidden || this.suppressAutoPause) return;
        if (!this.pointerLocked && this.state === 'playing' && !BUYMENU.open) {
          this.pause();
        }
      });

      // 页面隐藏/恢复：保持 playing 状态，回来后自动重新锁定指针
      document.addEventListener('visibilitychange', () => {
        // 隐藏 → 游戏继续（后台心跳推进）；可见 → 恢复音频与指针锁定
        this.onVisibilityChange(!!document.hidden);
      });
      // 窗口失焦不算暂停（只影响指针锁定）
      global.addEventListener('blur', () => {
        this.blurred = true;
        // Alt-Tab 走了以后 keyup/mouseup 收不到，必须清掉按键状态，
        // 否则回来后人物会自己一直往前走
        this.clearInputState();
      });
      global.addEventListener('focus', () => {
        this.blurred = false;
        if (!this.mobile && this.state === 'playing' && !this.pointerLocked && !BUYMENU.open) this.lockPointer();
      });
    },

    /* ============================================================
       触屏 / 手机虚拟按键
       ------------------------------------------------------------
       设计原则：虚拟按键不碰游戏逻辑，只往三个地方写值 ——
         this.keys[code]  （等同按下键盘）
         this.mouseDX/DY  （等同鼠标移动）
         this.mouseDown   （等同左键按住）
       所以 Match / Entity 完全不知道自己在被触摸操作。
       ============================================================ */

    /** 判定是否触屏设备（URL 参数可强制覆盖：?touch=1 / ?touch=0，方便桌面调试与自动化测试）
     *
     *  ⚠️ 判定逻辑在 js/util/device.js（纯函数，可单测）。
     *     旧版写的是 `hasTouch && (coarse || small)` ——
     *     「窗口小」在桌面是常态（笔记本 1366×768、1080p 开窗都 < 900），
     *     再叠加「设备有触摸屏」（Windows 触摸本很常见），
     *     就会把电脑误判成手机，一进游戏就是一套虚拟摇杆。
     *     现在只认「触摸是不是主输入方式」：UA 是手机/平板，或 主指针 coarse + 不能悬停。
     */
    detectTouchDevice() {
      try {
        const q = new URLSearchParams((global.location && global.location.search) || '');
        if (q.get('touch') === '1') return true;
        if (q.get('touch') === '0') return false;
      } catch (err) { /* 极老浏览器没有 URLSearchParams，忽略 */ }
      if (global.Device && global.Device.detect) return global.Device.detect(global);
      // device.js 没加载时保守按桌面处理（宁可用键鼠，也不要给电脑塞一套摇杆）
      return false;
    },

    /** 按「设置 → 操作方式」决定是否启用触屏模式，切换后立即生效 */
    applyInputMode() {
      const mode = (global.Menu && Menu.settings && Menu.settings.inputMode) || 'auto';
      // _forceMouse：本次会话检测到真实键盘 → 强制键鼠（不改用户设置，下次打开仍按 auto 判定）
      const want = this._forceMouse ? false
        : mode === 'touch' ? true
          : mode === 'mouse' ? false
            : this.detectTouchDevice();
      this.mobile = want;
      // body 上打一个标记：HUD 的触屏重排（血量/弹药挪到屏幕下方居中、
      // 雷达缩小、横幅压扁）全部由 CSS 的 body.touch-mode 接管
      if (document.body) document.body.classList.toggle('touch-mode', want);
      // 画质与渲染分辨率统一交给 applyRendererQuality：
      //  - 「自动」画质跟随渲染器能力探测（WebGL1 / 软件渲染会自动降档）
      //  - 手机触屏模式把渲染分辨率封顶在 85% 保帧率（只影响本次运行，不改用户设置）
      // 只有渲染器已初始化（R.canvas 非空）才会真正生效：前置检测发生在 Renderer.init 之前。
      this.applyRendererQuality();
      // 换模式时先退出指针锁定，避免"锁着却收不到输入"
      if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
      if (this._touchEl) {
        this._touchEl.root.classList.remove('on');
        this._touchEl.root.classList.remove('inactive');
      }
      this._touchShown = false;
      this._touchActive = null;
      this.syncTouchUI();
      return want;
    },

    /** 应用画质与渲染分辨率（v2.0 多平台分级）。
     *  设置 quality='auto' 时跟随渲染器能力探测 Renderer.recommendedQuality()：
     *    真实 GPU + WebGL2 → high；真实 GPU + WebGL1 → medium；软件渲染 → low。
     *  手机触屏模式额外把分辨率封顶 85%，软件渲染在自动档下封顶 70%。
     *  只有渲染器已初始化（Renderer.canvas 非空）才生效：前置检测发生在 Renderer.init 之前。 */
    applyRendererQuality() {
      if (!global.Renderer || !Renderer.canvas) return;
      const s = (global.Menu && Menu.settings) || {};
      const wantAuto = !s.quality || s.quality === 'auto';
      let q = s.quality || 'auto';
      if (wantAuto) {
        q = (typeof Renderer.recommendedQuality === 'function' && Renderer.recommendedQuality())
          || (Renderer.isSoftware ? 'low' : 'medium');
      }
      if (Renderer.setQuality) Renderer.setQuality(q);
      let res = s.res || 100;
      if (wantAuto && Renderer.isSoftware) res = Math.min(res, 70);
      if (this.mobile) res = Math.min(res, 85);
      if (Renderer.setRenderScale) Renderer.setRenderScale(res / 100);
      this.updatePlatformInfo();
    },

    /** 平台中文名（由 Device 模块提供；缺省时返回空串，不影响其它逻辑） */
    platformLabel() {
      const D = global.Device;
      if (!D) return '';
      try {
        if (typeof D.platformInfo === 'function') {
          const p = D.platformInfo();
          if (p) return p.label || p.os || '';
        }
        if (D.platform && typeof D.platform === 'object') {
          return D.platform.label || D.platform.os || '';
        }
      } catch (err) { /* 平台信息只用于展示，失败忽略 */ }
      return '';
    },

    /** 设置面板底部的运行环境说明（平台 / 渲染后端 / 画质），麒麟排查时有用 */
    updatePlatformInfo() {
      const el = document.getElementById('platform-info');
      if (!el || !global.Renderer) return;
      const parts = [];
      const os = this.platformLabel();
      if (os) parts.push('平台：' + os);
      if (Renderer.glVersion) {
        parts.push(Renderer.glVersion === 'webgl1' ? 'WebGL1 兼容模式' : 'WebGL2');
      }
      if (typeof Renderer.isSoftware === 'boolean') {
        parts.push(Renderer.isSoftware ? '软件渲染' : '硬件加速');
      }
      if (Renderer.quality) {
        parts.push('画质：' + ({ low: '低', medium: '中', high: '高' }[Renderer.quality] || Renderer.quality));
      }
      el.textContent = parts.join(' · ');
    },

    /** 绑定虚拟按键（只绑一次） */
    initTouch() {
      const root = document.getElementById('touch-ui');
      if (!root) return;
      const stick = document.getElementById('stick');
      const knob = document.getElementById('stick-knob');
      const look = document.getElementById('touch-look');
      this._touchEl = { root, stick, knob, look };

      // 手机上音频必须由用户手势解锁（iOS 的 autoplay 限制）
      const unlockAudio = () => {
        if (!global.Audio) return;
        try { Audio.init(); Audio.resume(); } catch (err) { /* 忽略 */ }
      };

      /* ---------- 键位按钮：data-tkey ----------
       * mode=tap    → 按下后 150ms 自动松开（跳跃 / 换弹这类"按下即触发"）
       * mode=hold   → 按住期间持续为 true（使用等）
       * mode=toggle → 切换开关（下蹲：按一下蹲、再按一下站起） */
      root.querySelectorAll('[data-tkey]').forEach((btn) => {
        const code = btn.dataset.tkey;
        const mode = btn.dataset.mode || 'tap';
        let tapTimer = null;

        const press = (ev) => {
          if (ev) {
            if (ev.cancelable) ev.preventDefault();
            ev.stopPropagation();      // 别让 document 的 mousedown 去抢指针锁定
          }
          unlockAudio();
          if (mode === 'toggle') {
            this.crouchToggled = !this.crouchToggled;
            btn.classList.toggle('on', this.crouchToggled);
            return;
          }
          btn.classList.add('on');
          this.keys[code] = true;
          if (mode === 'tap') {
            if (tapTimer) clearTimeout(tapTimer);
            tapTimer = setTimeout(() => {
              this.keys[code] = false;
              btn.classList.remove('on');
              tapTimer = null;
            }, 150);
          }
        };
        const release = (ev) => {
          if (ev) {
            if (ev.cancelable) ev.preventDefault();
            ev.stopPropagation();
          }
          if (mode === 'toggle') return;   // 切换键：松开不清除
          if (mode === 'hold') {
            this.keys[code] = false;
            btn.classList.remove('on');
          }
        };
        btn.addEventListener('touchstart', press, { passive: false });
        btn.addEventListener('touchend', release, { passive: false });
        btn.addEventListener('touchcancel', release, { passive: false });
        // 桌面 / 带触屏的笔记本也能点（方便调试）
        btn.addEventListener('mousedown', press);
        btn.addEventListener('mouseup', release);
        btn.addEventListener('mouseleave', release);
      });

      /* ---------- 开火：按住即持续射击 ---------- */
      const fire = document.getElementById('tb-fire');
      if (fire) {
        const fOn = (ev) => {
          if (ev) {
            if (ev.cancelable) ev.preventDefault();
            ev.stopPropagation();
          }
          unlockAudio();
          if (this.state !== 'playing' || global.BUYMENU.open) return;
          fire.classList.add('on');
          this.mouseDown = true;
        };
        const fOff = (ev) => {
          if (ev) {
            if (ev.cancelable) ev.preventDefault();
            ev.stopPropagation();
          }
          fire.classList.remove('on');
          this.mouseDown = false;
        };
        fire.addEventListener('touchstart', fOn, { passive: false });
        fire.addEventListener('touchend', fOff, { passive: false });
        fire.addEventListener('touchcancel', fOff, { passive: false });
        fire.addEventListener('mousedown', fOn);
        fire.addEventListener('mouseup', fOff);
        fire.addEventListener('mouseleave', fOff);
      }

      /* ---------- 动作按钮：data-tact ---------- */
      root.querySelectorAll('[data-tact]').forEach((btn) => {
        const run = (ev) => {
          if (ev) {
            if (ev.cancelable) ev.preventDefault();
            ev.stopPropagation();
          }
          unlockAudio();
          btn.classList.add('on');
          setTimeout(() => btn.classList.remove('on'), 130);
          this.touchAction(btn.dataset.tact);
        };
        btn.addEventListener('touchstart', run, { passive: false });
        btn.addEventListener('mousedown', run);
      });

      /* ---------- 左摇杆：8 向数字移动 ---------- */
      let stickId = null, sx = 0, sy = 0;
      // 推动半径按底盘实际尺寸算：底盘放大后仍写死 46px 的话，
      // 大摇杆推到底也只有一点点行程，手感会发「紧」。
      const stickRadius = () => Math.max(46,
        (stick ? stick.getBoundingClientRect().width : 100) * 0.40);
      const DEAD = 0.24;       // 死区，防止"手一抖就漂移"

      const stickMove = (ev) => {
        let t = null;
        if (ev.changedTouches) {
          for (let i = 0; i < ev.changedTouches.length; i++) {
            if (ev.changedTouches[i].identifier === stickId) t = ev.changedTouches[i];
          }
          if (!t) return;
        } else t = ev;

        const R = stickRadius();
        let dx = t.clientX - sx, dy = t.clientY - sy;
        const len = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, len / R);
        const nx = (dx / len) * k, ny = (dy / len) * k;
        if (knob) {
          knob.style.transform = 'translate(' + (nx * R).toFixed(1) + 'px,' +
            (ny * R).toFixed(1) + 'px)';
        }
        // 屏幕上方 = 前进（clientY 向上递减）
        const f = Math.abs(ny) > DEAD ? (ny < 0 ? 1 : -1) : 0;
        const r = Math.abs(nx) > DEAD ? (nx > 0 ? 1 : -1) : 0;
        this.keys['KeyW'] = f > 0;
        this.keys['KeyS'] = f < 0;
        this.keys['KeyD'] = r > 0;
        this.keys['KeyA'] = r < 0;
      };

      const stickEnd = (ev) => {
        if (ev && ev.cancelable) ev.preventDefault();
        stickId = null;
        if (knob) knob.style.transform = '';
        this.keys['KeyW'] = this.keys['KeyA'] = this.keys['KeyS'] = this.keys['KeyD'] = false;
      };

      if (stick) {
        stick.addEventListener('touchstart', (ev) => {
          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
          if (stickId !== null) return;
          const t = ev.changedTouches[0];
          stickId = t.identifier;
          const rect = stick.getBoundingClientRect();
          sx = rect.left + rect.width / 2;
          sy = rect.top + rect.height / 2;
          stickMove(ev);
        }, { passive: false });
        stick.addEventListener('touchmove', (ev) => {
          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
          stickMove(ev);
        }, { passive: false });
        stick.addEventListener('touchend', stickEnd, { passive: false });
        stick.addEventListener('touchcancel', stickEnd, { passive: false });
      }

      /* ---------- 全屏空白区：第一下转视角，之后点击即射击 ----------
       * 玩家反馈：不想为了开火专门去够右下角那颗按钮。
       * 规则（每次进入对局 / 关闭购买菜单会重置一次）：
       *   ① 第一次触摸空白区：只转视角，绝不开火（防刚开局误触走火）
       *   ② 松开后进入「待击发」：下一次按下且没有明显拖动就开火，
       *      按住持续射击、抬手停火；期间拖动照样能转视角（可边扫边微调）
       *   ③ 明显的拖动永远判定为「只想转视角」，本次一发都不走火
       * 右下角 #tb-fire 保留作备用（长按扫射 / 老习惯），两条路径不冲突。
       */
      this._blankArmed = false;      // 是否已完成「第一下视角触摸」
      let lookId = null, lx = 0, ly = 0, lookMoved = 0;
      const TAP_SLOP = 12;           // 位移超过它就算拖动转视角
      const TAP_DELAY = 90;          // 轻点判别窗口（ms）
      let lookFire = false;          // 本次触摸是否已判定为开火
      let lookTimer = null;          // 轻点判别计时器
      let pendingShot = null;        // 极短轻点的「补一发」计时器
      let lookStart = 0;

      if (look) {
        /** 强制收掉空白区开火状态（退出对局 / 打开购买菜单时用） */
        this._cancelBlankFire = () => {
          if (lookTimer) { clearTimeout(lookTimer); lookTimer = null; }
          if (pendingShot) { clearTimeout(pendingShot); pendingShot = null; }
          if (lookFire) { lookFire = false; this.mouseDown = false; }
          lookId = null;
        };

        look.addEventListener('touchstart', (ev) => {
          if (lookId !== null) return;                 // 只跟第一根手指
          const t = ev.changedTouches[0];
          lookId = t.identifier; lx = t.clientX; ly = t.clientY; lookMoved = 0;
          lookStart = (global.performance ? performance.now() : Date.now());
          if (pendingShot) {
            clearTimeout(pendingShot); pendingShot = null;
            if (!lookFire) this.mouseDown = false;
          }
          if (lookTimer) { clearTimeout(lookTimer); lookTimer = null; }
          lookFire = false;
          if (ev.cancelable) ev.preventDefault();
          unlockAudio();

          const local = this.match && this.match.local;
          const canShoot = this._blankArmed && this.state === 'playing' &&
            !global.BUYMENU.open && local && local.alive;
          if (!canShoot) return;
          // 延迟 90ms 判别：期间手指有明显移动就当作「只想转视角」，一发都不走火
          lookTimer = setTimeout(() => {
            lookTimer = null;
            if (lookId === null || lookMoved > TAP_SLOP) return;
            lookFire = true;
            this.mouseDown = true;
          }, TAP_DELAY);
        }, { passive: false });

        look.addEventListener('touchmove', (ev) => {
          let t = null;
          for (let i = 0; i < ev.changedTouches.length; i++) {
            if (ev.changedTouches[i].identifier === lookId) t = ev.changedTouches[i];
          }
          if (!t) return;
          if (ev.cancelable) ev.preventDefault();
          const dx = t.clientX - lx, dy = t.clientY - ly;
          lx = t.clientX; ly = t.clientY;
          lookMoved += Math.abs(dx) + Math.abs(dy);
          if (lookMoved > TAP_SLOP && lookTimer) { clearTimeout(lookTimer); lookTimer = null; }
          this.mouseDX += dx * TOUCH_SENS_MUL;
          this.mouseDY += dy * TOUCH_SENS_MUL;
        }, { passive: false });

        const lookEnd = (ev) => {
          let mine = false;
          for (let i = 0; i < ev.changedTouches.length; i++) {
            if (ev.changedTouches[i].identifier === lookId) { lookId = null; mine = true; }
          }
          if (!mine) return;
          const wasTap = lookMoved < TAP_SLOP;
          // 判别窗口内就抬手的「极短轻点」也要打出一发：补 80ms 按住
          const earlyTap = !!lookTimer && wasTap;
          if (lookTimer) { clearTimeout(lookTimer); lookTimer = null; }
          if (lookFire) {
            this.mouseDown = false;
          } else if (earlyTap) {
            this.mouseDown = true;
            pendingShot = setTimeout(() => {
              pendingShot = null;
              if (!lookFire) this.mouseDown = false;
            }, 80);
          }
          lookFire = false;
          // 第一下（视角）结束 → 之后的空白区点击即可开火
          this._blankArmed = true;
          // 轻点（几乎没位移）且自己已阵亡 → 切换观战对象，对齐桌面端的点击行为
          if (wasTap && this.state === 'playing') {
            const local = this.match && this.match.local;
            if (local && !local.alive) this.cycleSpectate(1);
          }
        };
        look.addEventListener('touchend', lookEnd);
        look.addEventListener('touchcancel', lookEnd);
      }

      // 双指缩放 / 长按菜单会打断游戏，统一挡掉
      root.addEventListener('gesturestart', (ev) => ev.preventDefault(), { passive: false });
      root.addEventListener('contextmenu', (ev) => ev.preventDefault());
    },

    /** 动作按钮分发 */
    touchAction(name) {
      switch (name) {
        case 'scope': this.toggleScope(); break;
        // ⚠️ 换弹不能只往 keys 里写 KeyR：桌面端是在 keydown 里直接调 reload() 的，
        //    readInput 根本不读 KeyR。走按键状态会"点了没反应"。
        case 'reload':
          if (this.match && this.match.local) this.match.local.reload();
          break;
        case 'buy':
          if (global.BUYMENU.open) this.closeBuyMenu();
          else BUYMENU.show();
          break;
        case 'slot': this.selectSlotDelta(1); break;
        case 'drop': this.dropGun(); break;
        case 'score':
          this.toggleScoreboard = !this.toggleScoreboard;
          if (global.HUD) HUD.showScoreboard(this.toggleScoreboard);
          break;
        case 'pause': if (this.state === 'playing') this.pause(); break;
        default: break;
      }
    },

    /** 每帧同步虚拟按键的显示与可用状态（只在状态变化时写 DOM，开销可忽略） */
    syncTouchUI() {
      if (!this._touchEl || !this.mobile) return;
      const shown = this.state === 'playing';
      if (shown !== this._touchShown) {
        this._touchShown = shown;
        this._touchEl.root.classList.toggle('on', shown);
        if (!shown) this.clearTouchKeys();
        // 每次开局重新走「第一下只转视角」的防误触流程
        if (shown && this._cancelBlankFire) {
          this._cancelBlankFire();
          this._blankArmed = false;
        }
      }
      const active = shown && !global.BUYMENU.open;
      if (active !== this._touchActive) {
        this._touchActive = active;
        this._touchEl.root.classList.toggle('inactive', !active);
        if (!active) this.clearTouchKeys();
      }
    },

    /** 只清"虚拟按键写进去的那部分"状态，不影响物理键盘 */
    clearTouchKeys() {
      // 空白区两段式开火可能有计时器/按住状态残留，一并收掉
      if (this._cancelBlankFire) this._cancelBlankFire();
      const k = this.keys;
      k['KeyW'] = k['KeyA'] = k['KeyS'] = k['KeyD'] = false;
      k['KeyC'] = false;
      k['KeyE'] = false;
      this.mouseDown = false;
      if (this._touchEl) {
        if (this._touchEl.knob) this._touchEl.knob.style.transform = '';
        const on = this._touchEl.root.querySelectorAll('.tbtn.on');
        for (let i = 0; i < on.length; i++) on[i].classList.remove('on');
      }
    },

    lockPointer() {
      if (this.state !== 'playing') return;
      // 触屏模式没有"鼠标"可锁，锁了反而会让点击落空
      if (this.mobile) return;
      const p = this.canvas.requestPointerLock && this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => { });
    },

    /**
     * 统一关闭购买菜单（ESC / B / 购买时间结束都走这里）
     *
     * ⚠️ 早期版本直接 hide() + lockPointer()：
     *    浏览器在 ESC 刚按下时会**拒绝** requestPointerLock（用户手势限制），
     *    于是 pointerlockchange 带着 open=false 触发，
     *    被误判成「用户退出了指针锁定」→ 自动 pause() 弹出暂停/退出菜单。
     *    用户看到的正是「按 ESC 关购买菜单，却先弹出退出菜单」。
     * 修法：
     *    1) 给 pointerlockchange 加宽限期，期间不自动暂停
     *    2) 延迟重新锁定，避开 ESC 的默认行为窗口
     *    3) 即使锁定失败，用户点一下画面也会由 mousedown 兜底重新锁定
     */
    closeBuyMenu() {
      if (!BUYMENU.open) return;
      BUYMENU.hide();
      this.pointerLockGraceUntil = (global.performance ? performance.now() : Date.now()) + 1200;
      setTimeout(() => {
        if (this.state === 'playing' && !BUYMENU.open && !this.pointerLocked) this.lockPointer();
      }, 180);
    },

    /* ============================================================
       天气覆盖层（canvas 2D）
       ------------------------------------------------------------
       为什么不用 WebGL sprite：试过 R.addSprite 的路径，粒子确实进了
       spriteBatch（count 对得上），但无论怎么调尺寸、颜色、深度测试都
       不上屏。与其继续赌渲染管线，不如在 HUD 下面铺一层 2D canvas：
       完全独立、必然可见、性能可控，雪 / 沙 / 落叶在视觉上也更自然
       （可以画线段和椭圆，比方块贴图更像粒子）。
       ============================================================ */
    initWeather(map) {
      const w = this.weather;
      const type = (map && map.weather) || null;
      w.type = type;
      w.parts.length = 0;
      w.t = 0;
      w.cv = document.getElementById('fx-overlay');
      w.ctx = w.cv ? w.cv.getContext('2d') : null;
      if (!w.cv || !w.ctx) return;
      this.resizeFx(true);
      if (!type) { w.ctx.clearRect(0, 0, w.cv.width, w.cv.height); return; }
      const q = Menu.settings && Menu.settings.quality;
      const n = type === 'snow' ? (q === 'low' ? 110 : 220)
        : type === 'sand' ? (q === 'low' ? 80 : 160)
          : type === 'leaf' ? (q === 'low' ? 55 : 110)
            : (q === 'low' ? 60 : 130);
      for (let i = 0; i < n; i++) w.parts.push(this.spawnWeather());
    },

    resizeFx(force) {
      const w = this.weather;
      if (!w.cv) return;
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      const cw = Math.max(1, Math.floor(w.cv.clientWidth * dpr));
      const ch = Math.max(1, Math.floor(w.cv.clientHeight * dpr));
      if (force || w.cv.width !== cw || w.cv.height !== ch) {
        w.cv.width = cw; w.cv.height = ch;
        w.dpr = dpr;
      }
    },

    spawnWeather() {
      const c = this.camPos || [0, 2, 0];
      const R2 = 22;
      return {
        // 世界坐标（不是屏幕坐标）—— 转视角时粒子留在原地，才有「空气里有东西」的感觉
        x: c[0] + (Math.random() - 0.5) * R2 * 2,
        y: c[1] - 6 + Math.random() * 22,
        z: c[2] + (Math.random() - 0.5) * R2 * 2,
        size: 0.05 + Math.random() * 0.11,   // 世界尺寸（米）
        sp: 0.45 + Math.random() * 1.35,
        ph: Math.random() * 6.283,
        sw: 0.4 + Math.random() * 1.6,
        a: 0.30 + Math.random() * 0.55,
        rot: Math.random() * 6.283
      };
    },

    /**
     * 天气粒子（世界空间 + 透视投影）
     *
     * ⚠️ 必须用世界坐标再投影，不能直接画屏幕坐标：
     *    屏幕空间里粒子位置是 (0~1, 0~1) 的屏幕比例，玩家一转头粒子跟着画面平移，
     *    看上去像「贴在镜头玻璃上的脏点」，完全没有空间感（用户实际反馈就是这个）。
     *    现在每颗粒子有世界坐标，用 Renderer 的 viewProj 做一次投影，转视角时
     *    粒子在世界中固定、屏幕上自然滑过，近大远小也交给透视。
     */
    drawWeather(dt) {
      const w = this.weather;
      if (!w.ctx || !w.cv) return;
      this.resizeFx(false);
      const ctx = w.ctx, cv = w.cv;
      if (!w.type) return;
      const R = global.Renderer;
      if (!R || !R.viewProj || !R.camPos) return;
      const m = R.viewProj;
      const c = R.camPos;
      const W = cv.width, H = cv.height;
      const focal = H * 0.5;           // fov≈90° → tan(45°)=1，屏幕焦距就是半屏高
      const R2 = 22;
      w.t += dt;
      const t = w.t;
      const type = w.type;
      ctx.clearRect(0, 0, W, H);
      ctx.lineCap = 'round';

      const fall = type === 'snow' ? 1.6 : type === 'sand' ? 0.35 : type === 'leaf' ? 0.9 : 0.5;
      const windX = type === 'sand' ? 6.0 : type === 'snow' ? 0.35 : 0.6;

      for (let i = 0; i < w.parts.length; i++) {
        const p = w.parts[i];
        p.y -= fall * p.sp * dt;
        p.x += (Math.sin(t * 1.1 + p.ph) * 0.7 + windX) * dt;
        p.z += Math.cos(t * 0.85 + p.ph * 1.7) * 0.5 * dt;
        p.rot += dt * 1.4 * p.sw;

        // 以相机为中心回卷（超出范围就从对面补回来）
        if (p.x - c[0] > R2) p.x -= R2 * 2;
        else if (p.x - c[0] < -R2) p.x += R2 * 2;
        if (p.z - c[2] > R2) p.z -= R2 * 2;
        else if (p.z - c[2] < -R2) p.z += R2 * 2;
        if (p.y < c[1] - 7) {
          p.y = c[1] + 15;
          p.x = c[0] + (Math.random() - 0.5) * R2 * 2;
          p.z = c[2] + (Math.random() - 0.5) * R2 * 2;
        } else if (p.y > c[1] + 16) {
          p.y = c[1] - 6;
        }

        // 投影到裁剪空间（列主序 mat4）
        const cw = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
        if (cw <= 0.15) continue;                       // 相机背后
        const cx = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
        const cy = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
        const sx = (cx / cw * 0.5 + 0.5) * W;
        const sy = (0.5 - cy / cw * 0.5) * H;
        if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) continue;

        const rpx = Math.max(0.6, p.size * focal / cw);
        // 远处粒子淡出，避免密集时糊成一片
        const distFade = Math.min(1, 26 / cw);

        if (type === 'snow') {
          ctx.globalAlpha = p.a * 0.95 * distFade;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(sx, sy, rpx, 0, 6.283); ctx.fill();
        } else if (type === 'sand') {
          ctx.globalAlpha = p.a * 0.7 * distFade;
          ctx.strokeStyle = '#d8c08a';
          ctx.lineWidth = Math.max(1, rpx * 0.9);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - rpx * 7, sy + rpx * 1.1);
          ctx.stroke();
        } else if (type === 'leaf') {
          ctx.globalAlpha = p.a * 0.9 * distFade;
          ctx.fillStyle = i % 3 === 0 ? '#7d9c46' : (i % 3 === 1 ? '#5c7f38' : '#93a85a');
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(p.rot);
          ctx.beginPath(); ctx.ellipse(0, 0, rpx * 2.0, rpx * 0.9, 0, 0, 6.283); ctx.fill();
          ctx.restore();
        } else {
          ctx.globalAlpha = p.a * 0.22 * distFade;
          ctx.fillStyle = '#b6a894';
          ctx.beginPath(); ctx.arc(sx, sy, rpx * 0.8, 0, 6.283); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },

    onSetting(key, v) {
      switch (key) {
        // quality 可能是 'auto'（跟随能力探测）；res 变化也要重算触屏/软件封顶
        case 'quality': this.applyRendererQuality(); break;
        case 'res': this.applyRendererQuality(); break;
        case 'vol': if (global.Audio) Audio.setVolume(v / 100); break;
        case 'bgmVol': if (global.Audio && Audio.setBgmVolume) Audio.setBgmVolume(v / 100); break;
        case 'cross': HUD.setCrosshairSize(v); break;
        case 'ff':
          // 友军伤害开关实时生效
          if (this.match) this.match.friendlyFire = !!v;
          if (this.room) this.room.setSetting('friendlyFire', !!v);
          break;
        case 'fov': break;   // 运行时读取
        case 'inputMode': this.applyInputMode(); break;   // 立即切换键鼠 / 触屏
      }
    },

    /* ============================================================
       房间 / 比赛
       ============================================================ */
    createRoom() {
      this.room = Rooms.createLocal({ name: '新建房间', mapId: Menu.selectedMapId });
      this.room.localId = 'local';
      this.room.addPlayer({ id: 'local', name: '玩家', team: 'T', ready: true });
      this.bindRoom();
      this.room.pushChat('房间已创建，Bot 已按空位自动补齐', '系统', true);
      this.state = 'lobby';
      Menu.renderRoom(this.room);
      Menu.showLobby();
      if (global.Audio) Audio.play('ui');
    },

    bindRoom() {
      const r = this.room;
      if (!r || r._bound) return;
      r._bound = true;
      r.on('roster', () => { if (this.state === 'lobby') Menu.renderRoom(r); });
      r.on('chat', () => { if (this.state === 'lobby') Menu.renderChat(r); });
      r.on('map', () => { if (this.state === 'lobby') Menu.renderRoom(r); });
      r.on('settings', () => { if (this.state === 'lobby') Menu.renderRoom(r); });
    },

    /** 按空位补齐 Bot */
    fillBots() {
      if (!this.room) return;
      this.room.fillBots();
      Menu.renderRoom(this.room);
      this.room.pushChat('Bot 已补齐', '系统', true);
      if (global.Audio) Audio.play('ui');
    },

    removeBots() {
      if (!this.room) return;
      const n = this.room.removeBots();
      Menu.renderRoom(this.room);
      this.room.pushChat('已移除 ' + n + ' 个 Bot', '系统', true);
    },

    toggleReady() {
      if (!this.room) return;
      const me = this.room.players.find(p => p.id === this.room.localId);
      if (!me) return;
      this.room.setReady(me.id, !me.ready);
      Menu.renderRoom(this.room);
    },

    sendChat(text) {
      if (!this.room || !text) return;
      const me = this.room.players.find(p => p.id === this.room.localId);
      this.room.pushChat(text, me ? me.name : '玩家', false);
    },

    joinRoom(opt) {
      if (opt.mode === 'lan') {
        if (!opt.host) { alert('请填写主机地址，例如 ws://192.168.1.10:8787'); return; }
        const tr = Transport.create('websocket', { url: opt.host });
        this.room = Rooms.joinLan({ name: opt.name, code: opt.code, mapId: MAPS[0].id, transport: tr });
        this.room.localId = 'local';
        tr.connect().then(() => {
          tr.send({ t: 'hello', name: opt.name, room: opt.code, ver: Transport.PROTOCOL_VERSION });
        }).catch((e) => {
          alert('连接失败：' + (e && e.message ? e.message : '无法连接主机') + '\n请确认主机已运行 server/relay.js 且地址正确。');
          Menu.showMenu();
          this.state = 'menu';
        });
      } else {
        this.room = Rooms.createLocal({ name: opt.name + ' 的房间', code: opt.code, mapId: MAPS[0].id });
        this.room.localId = 'local';
        this.room.addPlayer({ id: 'local', name: opt.name, team: 'T' });
      }
      this.room.addPlayer({ id: 'local', name: opt.name || '玩家', team: 'T', ready: true });
      this.bindRoom();
      this.room.pushChat('加入房间 ' + (this.room.code || ''), '系统', true);
      this.state = 'lobby';
      Menu.renderRoom(this.room);
      Menu.showLobby();
    },

    addBot(team) {
      if (!this.room) return;
      const cap = this.room.teamCap(team);
      const n = this.room.players.filter(p => p.team === team).length;
      if (n >= cap) return;
      this.room.addBot(team);
      Menu.renderRoom(this.room);
      if (global.Audio) Audio.play('ui');
    },

    removePlayer(id) {
      if (!this.room) return;
      this.room.removePlayer(id);
      Menu.renderRoom(this.room);
    },

    moveSelf(team) {
      if (!this.room) return;
      this.room.setTeam(this.room.localId, team);
      Menu.renderRoom(this.room);
    },

    quickPlay() {
      // 单人练习：直接建房间并自动补齐 Bot，然后立即开局
      this.createRoom();
      this.startMatch();
    },

    startMatch(mapArg) {
      const room = this.room;
      const map = typeof mapArg === 'string' ? MAPS.get(mapArg)
        : (mapArg || (room ? MAPS.get(room.mapId) : MAPS.get(Menu.selectedMapId)));
      Menu.showLoading();
      Menu.setLoading(15, '正在生成地图几何…');
      setTimeout(() => {
        this.buildMatch(map);
        Menu.setLoading(70, '正在编译着色器与贴图…');
        setTimeout(() => {
          Menu.setLoading(100, '准备就绪');
          setTimeout(() => {
            Menu.hideLoading();
            HUD.show();
            this.state = 'playing';
            this.lockPointer();
            if (global.Audio) { Audio.init(); Audio.resume(); }
          }, 120);
        }, 30);
      }, 30);
    },

    buildMatch(map) {
      const rs = (this.room && this.room.settings) ? this.room.settings : {};
      const m = new Match(map, {
        maxRounds: rs.maxRounds || 16,
        friendlyFire: rs.friendlyFire !== undefined ? !!rs.friendlyFire : !!Menu.settings.ff,
        buyTime: rs.buyTime || 15,
        mode: rs.gameMode === 'tdm' ? 'tdm' : 'bomb',
        killTarget: rs.killTarget || 30
      });
      m.audio = global.Audio;
      this.match = m;

      // 队伍配置
      const room = this.room;
      const localTeam = (room && room.localId && room.players.find(p => p.id === room.localId)) ?
        room.players.find(p => p.id === room.localId).team : 'T';
      const local = m.addLocal(localTeam, '玩家');

      // Bot —— 沿用房间里分配好的随机昵称
      const botNames = { T: [], CT: [] };
      if (room) {
        for (const p of room.players) {
          if (p.bot) botNames[p.team].push(p.name);
        }
      } else {
        for (let i = 0; i < 4; i++) botNames.T.push('T_Bot_' + (i + 1));
        for (let i = 0; i < 5; i++) botNames.CT.push('CT_Bot_' + (i + 1));
      }
      for (const n of botNames.T) m.addBot('T', n);
      for (const n of botNames.CT) m.addBot('CT', n);

      // 事件
      m.on('banner', (b) => HUD.banner(b.title, b.sub, b.color, b.dur));
      m.on('sfx', (s) => {
        if (!global.Audio) return;
        if (s.name === 'shot') Audio.play('shot', s);
        else if (s.name === 'hurt') Audio.play('hurt', s);
        else if (s.name === 'death') Audio.play('death', s);
        else if (s.name === 'reload') Audio.play('reload', s);
        else if (s.name === 'bombbeep') Audio.play('bombbeep', s);
        else if (s.name === 'explosion') Audio.play('explosion', s);
        else if (s.name === 'plant') Audio.play('plant');
        else if (s.name === 'defuse') Audio.play('defuse');
        else if (s.name === 'win') Audio.play('win');
        else if (s.name === 'lose') Audio.play('lose');
      });
      m.on('buytimeover', () => {
        if (BUYMENU.open) { this.closeBuyMenu(); }
      });
      // 命中反馈：每次打中都触发 hitmarker（不只在击杀时）
      m.on('hit', (h) => {
        if (h.attacker !== m.local) return;
        HUD.hit(h.head);
        if (global.Audio) { if (h.head) Audio.headshot(); else Audio.hitmarker(); }
        HUD.damageNumber(h.target.pos, h.dmg, h.head);
      });
      // 受击反馈：本地玩家被打中 → 屏幕红晕 + 镜头抖动
      m.on('hurt', (hu) => {
        if (hu.target !== m.local) return;
        HUD.hurtFlash(hu.dmg);
        this.addHurtShake(hu.dmg);
      });
      m.on('kill', (k) => {
        if (k.attacker === m.local) {
          if (global.Audio) { if (k.part === 'head') Audio.headshot(); else Audio.hitmarker(); }
        }
        if (k.victim === m.local && global.Audio) Audio.play('hurt', { pos: k.victim.pos, local: true });
        if (k.victim === m.local && k.attacker) {
          HUD.damageFrom(k.attacker.pos, m.local.pos);
          HUD.showKillCard(k.attacker, m);   // CF 风格击杀信息卡
        }
      });

      // 半场换边：明确告诉玩家自己换到了哪一方
      m.on('teamswap', () => {
        const mine = m.local ? m.local.team : 'T';
        const label = mine === 'T' ? 'T 方（恐怖分子）' : 'CT 方（反恐精英）';
        HUD.banner('半场交换阵营', '你已换到 ' + label + ' · 比分已随阵营同步', '#9dc4e0', 4.5);
        if (global.Audio) Audio.play('ui');
      });

      // 全场结束：弹胜利结算画面，倒计时后自动回到房间
      m.on('matchend', (r) => this.onMatchEnd(r));

      m.setMap(map);
      HUD.setMap(map);
      this.initWeather(map);
      BUYMENU.setContext(local, m);
      m.startMatch();

      // 背景音乐：每张地图一个主题（desert / jungle / canal / ice），
      // 由 BGM 模块现场合成，不依赖任何音频文件。
      if (global.Audio && Audio.startBgm) {
        Audio.resume();
        Audio.setBgmVolume((Menu.settings.bgmVol === undefined ? 55 : Menu.settings.bgmVol) / 100);
        Audio.startBgm(map.bgm || 'desert');
      }

      // 练习模式：热身
      if (!room && Menu.settings.warmupOnly) {
        m.phase = 'warmup';
      }
    },

    /** 仓库里改了配置 → 同步到手上已经持有该武器的实体 */
    refreshLoadout(weaponId) {
      const m = this.match;
      if (!m || !global.MODS || !m.refreshLoadout) return;
      m.refreshLoadout(weaponId, MODS.getLoadout(weaponId));
    },

    toggleBot() {
      const m = this.match;
      if (!m) return;
      if (m.phase !== 'warmup') {
        HUD.banner('仅热身阶段可增删 Bot', '按 F1 回到练习模式', '#ff9f6b', 2);
        return;
      }
      const bots = m.entities.filter(e => e.isBot);
      if (bots.length >= 9) { HUD.banner('Bot 数量已达上限', '', '#ff9f6b', 1.6); return; }
      const team = m.local ? (Math.random() < 0.5 ? 'T' : 'CT') : 'T';
      m.addBot(team, 'Bot_' + (bots.length + 1));
      HUD.banner('已加入 Bot（' + team + '）', '', '#8fd6a6', 1.4);
    },

    pause() {
      if (this.state !== 'playing') return;
      this.state = 'paused';
      this.toggleScoreboard = false;
      if (global.HUD) HUD.showScoreboard(false);
      Menu.showPause(true);
      if (document.exitPointerLock) document.exitPointerLock();
    },
    resume() {
      if (this.state !== 'paused') return;
      this.state = 'playing';
      Menu.showPause(false);
      this.lockPointer();
    },
    quitToMenu() {
      this.state = 'menu';
      this.match = null;
      // 退出地图必须停 BGM：之前只在「比赛自然结束」时停，从暂停菜单退出
      // 或者回房间都会让上一张图的中东鼓点一直响在主菜单上。
      if (global.Audio && Audio.stopBgm) Audio.stopBgm();
      this.victoryLeft = null;
      this.acc = 0;
      this.stopBgDriver();
      this.toggleScoreboard = false;
      HUD.showScoreboard(false);
      HUD.hide();
      Menu.hideVictory();
      Menu.showPause(false);
      Menu.showMenu();
      if (document.exitPointerLock) document.exitPointerLock();
    },

    /* ============================================================
       全场结束 → 胜利结算画面 → 退回房间
       ============================================================ */

    /**
     * 收到 Match 的 'matchend' 事件：切到 victory 状态并弹出结算画面。
     * 顺序很重要：先收掉指针锁定与 HUD，再显示结算层 ——
     * 否则鼠标还锁在画布里，玩家根本点不到「返回房间」。
     */
    onMatchEnd(result) {
      if (!result || this.state === 'victory') return;
      this.victoryLeft = VICTORY_AUTO_SEC > 0 ? VICTORY_AUTO_SEC : null;
      this._victorySec = null;
      this.state = 'victory';
      this.acc = 0;
      this.stopBgDriver();
      this.clearInputState();
      this.toggleScoreboard = false;
      if (global.BUYMENU && BUYMENU.open) BUYMENU.hide();
      if (global.HUD) {
        HUD.showScoreboard(false);
        HUD.hideKillCard();
        HUD.hide();
      }
      Menu.showPause(false);
      if (document.exitPointerLock) document.exitPointerLock();
      Menu.showVictory(result, VICTORY_AUTO_SEC);
      if (global.Audio) {
        Audio.play('ui');
        if (Audio.stopBgm) Audio.stopBgm();
      }
    },

    /** 结算倒计时（只由 victory 状态下的主循环推进，不用定时器，免得反复进场累积） */
    updateVictoryTimer(dt) {
      if (this.victoryLeft == null) return;
      this.victoryLeft -= dt;
      const sec = Math.max(0, Math.ceil(this.victoryLeft));
      if (sec !== this._victorySec) {
        this._victorySec = sec;
        Menu.setVictoryCount(sec);
      }
      if (this.victoryLeft <= 0) this.exitToRoom();
    },

    /**
     * 结束结算、退回房间：保留房间名单 / 设置 / 地图，只把对局状态复位。
     * 没有房间时（理论上快速开始也会先建房）退回主菜单兜底。
     */
    exitToRoom() {
      if (this.state !== 'victory') return;
      this.victoryLeft = null;
      Menu.hideVictory();
      // ⚠️ 必须清空 match：否则主循环里 `this.state === 'victory' && this.match`
      //    不成立，但 paused 分支和其它残留引用仍会拿旧场景渲染，回房间后画面是「上一局的定格」
      this.match = null;
      this.acc = 0;
      this.toggleScoreboard = false;
      if (global.HUD) HUD.showScoreboard(false);
      if (global.BUYMENU && BUYMENU.open) BUYMENU.hide();
      Menu.showPause(false);
      if (document.exitPointerLock) document.exitPointerLock();

      if (global.Audio && Audio.stopBgm) Audio.stopBgm();
      if (this.room) {
        const me = this.room.players.find(p => p.id === this.room.localId);
        if (me) me.ready = true;         // 回房间后默认已准备，可以直接再开一局
        this.room.started = false;
        this.state = 'lobby';
        Menu.renderRoom(this.room);
        Menu.showLobby();
        this.room.pushChat('本局结束，已返回房间', '系统', true);
      } else {
        this.state = 'menu';
        Menu.showMenu();
      }
      if (global.Audio) Audio.play('ui');
    },

    /** 结算画面点「返回主菜单」 */
    exitToMenuFromVictory() {
      if (this.state !== 'victory') return;
      this.victoryLeft = null;
      Menu.hideVictory();
      this.quitToMenu();
    },

    /* ============================================================
       武器槽位
       ============================================================ */
    selectSlot(slot) {
      const m = this.match;
      if (!m || !m.local) return;
      const e = m.local;
      if (slot === 7) {
        // C4：只有携带炸弹的 T 才有这个槽，没拿炸弹时按 7 只给一句提示
        if (e.hasBomb && e.weapons[7]) e.switchSlot(7);
        else if (global.HUD) HUD.banner('没有 C4', '炸弹不在你身上', '#ff9f6b', 1.6);
        return;
      }
      if (slot >= 4) {
        const type = { 4: 'he', 5: 'smoke', 6: 'flash' }[slot];
        if ((e.grenades[type] || 0) > 0) {
          e.weapons[slot] = e.weapons[slot] || { id: type, ammo: 0, reserve: 0 };
          e.weapons[slot].id = type;
          e.switchSlot(slot);
          return;
        }
        // 没有该种投掷物时切到现有的
        const alt = e.grenadeSlot();
        if (alt) {
          const t2 = { 4: 'he', 5: 'smoke', 6: 'flash' }[alt];
          e.weapons[alt] = e.weapons[alt] || { id: t2, ammo: 0, reserve: 0 };
          e.switchSlot(alt);
        }
        return;
      }
      e.switchSlot(slot);
    },

    /** 按 G：把手上的枪丢到地上（匕首 / 投掷物 / C4 不能丢） */
    dropGun() {
      const m = this.match;
      if (!m || !m.local) return false;
      const e = m.local;
      if (!e.alive) return false;
      const W = global.WEAPONS;
      if (!W) return false;

      const isGun = (slot) => {
        const st = e.weapons[slot];
        if (!st) return false;
        const w = W.get(st.id);
        return !!w && w.cls !== 'melee' && w.cls !== 'grenade' && w.cls !== 'bomb';
      };

      // 优先丢手上那把；手上是刀 / 雷 / C4 时退而求其次丢主武器，别让 G 变成死键
      let slot = e.slot;
      let fellBack = false;
      if (!isGun(slot)) {
        if (isGun(1)) { slot = 1; fellBack = true; }
        else if (isGun(2)) { slot = 2; fellBack = true; }
        else {
          // 说清到底为什么不能丢：什么都不提示的话，玩家只会觉得"G 键坏了"
          const holding = e.weapon ? e.weapon() : null;
          const why = holding && holding.cls === 'bomb' ? 'C4 不能丢'
            : holding && holding.cls === 'grenade' ? '投掷物不能丢'
              : '匕首不能丢';
          if (global.HUD) HUD.banner('无法丢弃', why + '（手里也没有可丢的枪）', '#ff9f6b', 1.8);
          if (global.Audio) Audio.play('ui');
          return false;
        }
      }

      const w = W.get(e.weapons[slot].id);
      if (!m.dropWeapon(e, slot)) {
        if (global.HUD) HUD.banner('无法丢弃', '掉落失败，请再按一次 G', '#ff9f6b', 1.6);
        return false;
      }
      if (global.HUD) {
        HUD.banner('已丢弃 ' + w.name,
          fellBack ? '手上是刀/投掷物，改为丢主武器 · 走过去能捡回' : '走开一点再回来还能捡',
          '#9dc4e0', 1.8);
      }
      if (global.Audio) Audio.play('ui');
      return true;
    },

    /** 滚轮循环切枪：跳过没有的槽位（空枪槽 / 没手雷的投掷槽） */
    selectSlotDelta(dir) {
      const m = this.match;
      if (!m || !m.local) return;
      const e = m.local;
      const avail = [];
      for (let sl = 1; sl <= 3; sl++) if (e.weapons[sl]) avail.push(sl);
      const gname = { 4: 'he', 5: 'smoke', 6: 'flash' };
      for (let sl = 4; sl <= 6; sl++) if ((e.grenades[gname[sl]] || 0) > 0) avail.push(sl);
      if (e.hasBomb && e.weapons[7]) avail.push(7);
      if (!avail.length) return;
      let idx = avail.indexOf(e.slot);
      if (idx < 0) idx = 0;
      const next = avail[(idx + dir + avail.length) % avail.length];
      if (next !== e.slot) this.selectSlot(next);
    },

    toggleScope() {
      const m = this.match;
      if (!m || !m.local) return;
      const e = m.local;
      const w = e.weapon();
      if (!w || !w.scope) return;
      if (e.scoped) { e.scoped = false; e.zoom = 1; }
      else {
        e.scoped = true;
        e.zoom = w.scope.zoom;
        if (w.cls === 'sniper') e.fireTimer = Math.max(e.fireTimer, 0.3);
      }
    },

    /* ============================================================
       主循环
       ============================================================ */
    loop(now) {
      requestAnimationFrame((t) => this.loop(t));
      let dt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      if (dt > 0.25) dt = 0.25;

      // FPS
      this.fpsAcc += dt; this.fpsCount++;
      if (this.fpsAcc >= 0.5) {
        this.fps = this.fpsCount / this.fpsAcc;
        this.fpsAcc = 0; this.fpsCount = 0;
      }

      // 虚拟按键只在"正在打、且购买菜单没开"时可用
      this.syncTouchUI();

      if (this.state === 'playing' && this.match) {
        this.simulate(dt, 5);
        // 隐藏时不渲染（此时 rAF 本来也被浏览器停掉了，这里只是兜底）
        if (!document.hidden) this.render(dt);
      } else if (this.state === 'victory' && this.match) {
        // 结算画面：停掉逻辑推进，只保留静止的 3D 场景当背景 + 推进返回倒计时
        if (!document.hidden) this.render(dt);
        this.updateVictoryTimer(dt);
      } else if (this.match && this.state === 'paused') {
        this.render(dt);
      }
    },

    /**
     * 只推进游戏逻辑，不做渲染。
     * 前台由 rAF 驱动（maxSteps 小，防"螺旋死亡"）；
     * 后台由心跳驱动（maxSteps 大，因为可能被节流到 1 秒才醒一次）。
     * @param {number} realDt 距上次推进的真实经过秒数
     * @param {number} maxSteps 本次最多跑多少个定长步
     * @returns {number} 实际推进的步数
     */
    simulate(realDt, maxSteps) {
      if (this.state !== 'playing' || !this.match) return 0;
      let dt = realDt;
      if (!(dt > 0)) return 0;
      if (dt > 20) dt = 20;              // 极端情况（休眠/长时间冻结）不一次性补太多
      const limit = maxSteps || 5;
      this.acc += dt;
      let steps = 0;
      while (this.acc >= this.fixed && steps < limit) {
        // ⚠️ 终局是在 Match.update 内部同步抛上来的（击杀达标立刻判定），
        //    此时 state 已经切成 victory。不在这里中断的话，
        //    这一帧剩下的子步会继续推进——比赛结束后还在跑、还在开枪。
        if (this.state !== 'playing') { this.acc = 0; break; }
        this.step(this.fixed);
        this.acc -= this.fixed;
        steps++;
      }
      if (steps >= limit) this.acc = 0;
      return steps;
    },

    /* ---------------- 后台驱动：隐藏页面时游戏继续 ---------------- */

    /**
     * 启动后台心跳。为什么需要它：
     *   浏览器在标签页隐藏 / 窗口被完全遮挡时会**完全停止 requestAnimationFrame**，
     *   光靠「不弹暂停菜单」是没用的 —— 逻辑一步都不会走，回来时像时间被抽走了。
     * 这里用两条通道并存驱动：
     *   1) Web Worker 里的 setInterval（后台节流比主线程宽松，颗粒更细）
     *   2) 主线程 setInterval 兜底（Worker 被 CSP/文件协议拦掉时仍能跑）
     * 两条通道都用「距上次 tick 的真实时间差」推进，因此同时触发也不会重复计时。
     */
    startBgDriver() {
      if (this.bgActive) return;
      this.bgActive = true;
      const nowFn = () => (global.performance ? performance.now() : Date.now());
      this.bgLast = nowFn();

      const tick = () => {
        const now = nowFn();
        const dt = (now - this.bgLast) / 1000;
        this.bgLast = now;
        // 后台期间对局已经结束（退出/结算）→ 心跳自动收工，不要空转
        if (this.state !== 'playing' || !this.match) { this.stopBgDriver(); return; }
        // 后台推进不渲染，也不能吃输入残留：
        // 切出去时按住的键收不到 keyup，必须清零，否则回来人物自己在跑
        this.clearInputState();
        this.simulate(dt, 1200);
      };
      this._bgTick = tick;

      // 通道 1：Worker 心跳
      try {
        const src = 'var t=null;onmessage=function(e){' +
          'if(e&&e.data==="start"){if(t)clearInterval(t);t=setInterval(function(){postMessage(1)},100);}' +
          'else{if(t)clearInterval(t);t=null;}};';
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const wk = new Worker(url);
        wk.onmessage = tick;
        wk.postMessage('start');
        this.bgWorker = wk;
        this._bgWorkerUrl = url;
      } catch (err) {
        this.bgWorker = null;
      }

      // 通道 2：主线程兜底心跳
      this.bgTimer = setInterval(tick, 250);

      // 后台静音：玩家不在看画面时不该突然传出枪声
      if (global.Audio) {
        this._audioWasEnabled = Audio.enabled !== false;
        Audio.enabled = false;
      }
    },

    stopBgDriver() {
      if (!this.bgActive) return;
      this.bgActive = false;
      if (this.bgWorker) {
        try { this.bgWorker.postMessage('stop'); this.bgWorker.terminate(); } catch (err) { }
        this.bgWorker = null;
      }
      if (this._bgWorkerUrl) {
        try { URL.revokeObjectURL(this._bgWorkerUrl); } catch (err) { }
        this._bgWorkerUrl = null;
      }
      if (this.bgTimer) { clearInterval(this.bgTimer); this.bgTimer = null; }
      // 恢复音频（测试静音模式下本来就该是关的，用备份值还原）
      if (global.Audio && this._audioWasEnabled) Audio.enabled = true;
      // 回前台后从"现在"重新计时，避免把后台那段时间再补一遍
      this.bgLast = 0;
      this.lastTime = (global.performance ? performance.now() : Date.now());
      this.acc = 0;
    },

    /** 清空输入残留（切出画面时收不到 keyup / mouseup） */
    clearInputState() {
      for (const k in this.keys) this.keys[k] = false;
      this.mouseDX = 0; this.mouseDY = 0;
      this.mouseDown = false;
      this.rightDown = false;
      this.prevMouseDown = false;
      this.toggleScoreboard = false;
    },

    /** 页面显示/隐藏的统一处理（抽成方法便于测试） */
    onVisibilityChange(hidden) {
      if (hidden) {
        this.suppressAutoPause = true;
        this.clearInputState();
        if (this.state === 'playing') {
          this.hiddenWhilePlaying = true;
          this.startBgDriver();          // 隐藏期间游戏继续跑
        }
      } else {
        this.stopBgDriver();
        setTimeout(() => {
          this.suppressAutoPause = false;
          if (!this.mobile && this.state === 'playing' && !this.pointerLocked && !BUYMENU.open) {
            this.pointerLockGraceUntil = (global.performance ? performance.now() : Date.now()) + 600;
            this.lockPointer();
          }
        }, 260);
      }
    },

    step(dt) {
      const m = this.match;
      const e = m.local;
      const input = this.readInput(e);
      m.update(dt, input);
      // 脚步声 / 落地音效
      if (global.Audio) {
        Audio.setListener(this.cameraPos ? this.cameraPos : [0, 0, 0]);
      }
    },

    readInput(e) {
      const k = this.keys;
      // 阵亡时清掉「下蹲切换」状态：复活后从站立开始（CS 规则，别带着蹲姿重生）
      if (e && !e.alive) this.crouchToggled = false;
      // 开镜时按放大倍率降灵敏度（不然一毫米就甩过整个视野）
      const sensMul = (e && e.scoped) ? 0.42 : 1;
      const sens = (Menu.settings.sens / 100) * 0.0022 * sensMul;
      const inv = Menu.settings.invert ? -1 : 1;
      if (e && e.alive) {
        e.yaw += this.mouseDX * sens;
        e.pitch -= this.mouseDY * sens * inv;
        e.pitch = M.clamp(e.pitch, -1.553, 1.553);
      } else {
        this.spec.yaw += this.mouseDX * sens;
        this.spec.pitch = M.clamp(this.spec.pitch - this.mouseDY * sens * inv, -1.553, 1.553);
      }
      this.mouseDX = 0; this.mouseDY = 0;

      const input = {
        f: 0, r: 0,
        jump: false, crouch: false, walk: false,
        fire: false, firePressed: false, use: false, plant: false,
        yaw: e ? e.yaw : this.spec.yaw,
        pitch: e ? e.pitch : this.spec.pitch
      };
      if (k['KeyW']) input.f += 1;
      if (k['KeyS']) input.f -= 1;
      if (k['KeyD']) input.r += 1;
      if (k['KeyA']) input.r -= 1;
      if (k['Space']) input.jump = true;
      // 下蹲用 C（不用 Ctrl）：Ctrl 是浏览器修饰键，Ctrl+R 会刷新网页、Ctrl+W 会关标签、
      // Ctrl+滚轮会缩放、Ctrl+右键会弹菜单 —— 这些浏览器保留快捷键 JS 拦不住。
      // C 是「切换」而非「按住」：按一下蹲、再按一下站起。
      if (this.crouchToggled) input.crouch = true;
      if (k['ShiftLeft'] || k['ShiftRight']) input.walk = true;
      if (k['KeyE']) input.use = true;      // CT 拆弹：仍是按住 E（手机端「使用」键）
      input.fire = this.mouseDown && !BUYMENU.open;
      // T 安放 C4：按住左键；手机端同一个 mouseDown 由「开火」键 / 空白区点击写入
      input.plant = input.fire;
      input.firePressed = input.fire && !this.prevMouseDown;
      this.prevMouseDown = input.fire;
      return input;
    },

    /* ============================================================
       受击反馈（红屏 + 镜头抖动）
       ============================================================ */

    /** 触发一次镜头抖动，强度随伤害增加 */
    addHurtShake(dmg) {
      const s = this.hurtShake;
      const mag = Math.min(1, Math.max(0.18, (dmg || 10) / 45));
      // 取更强的一次（连续受击时叠加，不覆盖成更弱的）
      if (mag >= s.mag || s.t <= 0) {
        s.mag = mag;
        s.dur = 0.26 + mag * 0.16;
        s.t = s.dur;
        s.seed = Math.random() * 1000;
      }
    },

    /** 每帧推进抖动，返回本帧的相机偏移量 */
    updateHurtShake(dt) {
      const s = this.hurtShake;
      const zero = { px: 0, py: 0, pz: 0, yaw: 0, pitch: 0, roll: 0 };
      if (s.t <= 0) { s.mag = 0; return zero; }
      s.t -= dt;
      if (s.t <= 0) { s.mag = 0; return zero; }
      // 衰减曲线：开始最猛，快速衰减
      const k = s.t / s.dur;
      const decay = k * k;
      const amp = s.mag * decay;
      // 高频噪声（用时间驱动，不用随机数，保证平滑）
      const t = (s.dur - s.t) * 47 + s.seed;
      const nx = Math.sin(t * 1.7) * Math.sin(t * 0.61);
      const ny = Math.sin(t * 2.13 + 1.7) * Math.sin(t * 0.47);
      const nz = Math.sin(t * 1.31 + 3.1) * Math.sin(t * 0.83);
      return {
        px: nx * amp * 0.055,
        py: ny * amp * 0.045,
        pz: nz * amp * 0.020,
        yaw: nx * amp * 0.012,
        pitch: ny * amp * 0.016,
        roll: nz * amp * 0.020
      };
    },

    /* ============================================================
       渲染
       ============================================================ */
    render(dt) {
      const m = this.match;
      if (!m) return;
      const R = Renderer;
      const local = m.local;
      // 当前第一人称镜头挂在谁身上：白色曳光只显示这个人射出的子弹
      const fpOwner = this.firstPersonEntity(m, local);

      // ---- 相机 ----
      let cam;
      if (fpOwner && fpOwner.alive) {
        // 活着时是自己；阵亡观战时是被观战的队友。两者共用同一套第一人称相机，
        // 观战也有正常的起伏 / 落地下沉 / 开镜视野，而不是把镜头直接钉在队友眼睛上。
        const eye = fpOwner.eyePos();
        const bobX = Math.sin(fpOwner.bob * 2) * 0.035 * fpOwner.bobAmount;
        const bobY = Math.abs(Math.cos(fpOwner.bob * 2)) * 0.028 * fpOwner.bobAmount;
        const land = fpOwner.landDip;
        const zoom = fpOwner.scoped ? (fpOwner.weapon().scope ? fpOwner.weapon().scope.fov : Menu.settings.fov) : Menu.settings.fov;
        // 受击镜头抖动只作用在自己身上：观战队友时不能把本地尸体的抖动带进镜头
        const sh = fpOwner === local ? this.updateHurtShake(dt) : { px: 0, py: 0, pz: 0, yaw: 0, pitch: 0, roll: 0 };
        cam = {
          pos: [eye[0] + bobX + sh.px, eye[1] + bobY - land + sh.py, eye[2] + sh.pz],
          yaw: fpOwner.yaw + sh.yaw,
          pitch: fpOwner.pitch + fpOwner.recoilPitch + sh.pitch,
          roll: (fpOwner.landDip * 0.6) + (fpOwner.onGround ? 0 : 0) + sh.roll,
          fov: zoom
        };
      } else if (this.isBombCam(m, local)) {
        // T 已下包且己方全灭：镜头固定在 C4 正上方俯视，等它炸或被拆
        const bp = m.bomb.pos;
        cam = {
          pos: [bp[0], bp[1] + 7.5, bp[2] + 0.55],
          yaw: 0, pitch: -1.48, roll: 0, fov: Menu.settings.fov
        };
      } else {
        // 没有任何可观的活人：自由视角
        this.spec.pos[1] = 1.7;
        cam = { pos: this.spec.pos, yaw: this.spec.yaw, pitch: this.spec.pitch, roll: 0, fov: Menu.settings.fov };
        // 自由移动
        const sp = 8 * dt;
        const f = [Math.sin(this.spec.yaw) * Math.cos(this.spec.pitch), Math.sin(this.spec.pitch), -Math.cos(this.spec.yaw) * Math.cos(this.spec.pitch)];
        const r = [Math.cos(this.spec.yaw), 0, Math.sin(this.spec.yaw)];
        if (this.keys['KeyW']) { this.spec.pos[0] += f[0] * sp; this.spec.pos[1] += f[1] * sp; this.spec.pos[2] += f[2] * sp; }
        if (this.keys['KeyS']) { this.spec.pos[0] -= f[0] * sp; this.spec.pos[1] -= f[1] * sp; this.spec.pos[2] -= f[2] * sp; }
        if (this.keys['KeyD']) { this.spec.pos[0] += r[0] * sp; this.spec.pos[2] += r[2] * sp; }
        if (this.keys['KeyA']) { this.spec.pos[0] -= r[0] * sp; this.spec.pos[2] -= r[2] * sp; }
      }
      this.cameraPos = cam.pos;
      this.camPos = cam.pos;
      if (global.Audio) Audio.setListener(cam.pos);

      R.setCamera(cam);
      R.beginFrame();

      // ---- 实体 ----
      for (const e of m.entities) {
        // 第一人称镜头挂在谁身上就不画谁的身体：活着时是自己，观战队友时是队友，
        // 否则镜头会被画进被观战者的脑袋里。
        if (e === fpOwner) continue;
        e.drawModel(R);
      }
      // ---- 投掷物与烟雾 ----
      GRENADES.draw(R);

      // ---- 曳光弹 ----
      // 第一人称视角里那个人射出的子弹，随机一部分升级成白色曳光：更亮更粗、
      // 停留 0.26s（普通只有 0.07s），能完整看清这一发的弹道；再叠一个沿
      // 弹道飞过的白色亮点，看起来像真有颗弹头拖着尾迹。敌人的子弹仍是
      // 原来的橙黄短火光，方便分辨火力方向。
      const mat = M.mat4();
      for (const tr of m.tracers) {
        const dx = tr.to[0] - tr.from[0], dy = tr.to[1] - tr.from[1], dz = tr.to[2] - tr.from[2];
        const len = Math.hypot(dx, dy, dz) || 0.001;
        const yaw = Math.atan2(dx, dz);
        const pitch = -Math.asin(M.clamp(dy / len, -1, 1));
        const cx = (tr.from[0] + tr.to[0]) / 2, cy = (tr.from[1] + tr.to[1]) / 2, cz = (tr.from[2] + tr.to[2]) / 2;
        const life = tr.life || 0.07;
        const fade = Math.max(0, 1 - tr.t / life);
        const white = Match.isFirstPersonTracer(tr, fpOwner);
        if (white) {
          // 外层柔光 → 白色弹道主体 → 飞过的弹头亮点
          M.mat4compose(mat, [cx, cy, cz], yaw, pitch, 0, 0.075, 0.075, len);
          R.addInstance(mat, 'glow', [1, 1, 1, 0.20 * fade], { transparent: true });
          M.mat4compose(mat, [cx, cy, cz], yaw, pitch, 0, 0.028, 0.028, len);
          R.addInstance(mat, 'glow', [1, 1, 1, 0.95 * fade], { transparent: true });
          const u = Math.min(1, tr.t / 0.075);
          R.addSprite([tr.from[0] + dx * u, tr.from[1] + dy * u, tr.from[2] + dz * u],
            0.14, 'glow', [1, 1, 1, 0.9 * fade]);
        } else {
          M.mat4compose(mat, [cx, cy, cz], yaw, pitch, 0, 0.018, 0.018, len);
          R.addInstance(mat, 'glow', [1, 0.92, 0.6, 0.9 * fade], { transparent: true });
        }
      }

      // ---- 弹孔 / 血迹 / 爆炸 ----
      for (const fx of m.effects) {
        if (fx.type === 'hole') {
          // 弹痕按**表面法线**朝向绘制：贴花是一个极薄的立方体，
          // 法线指哪个轴就把那个轴压扁，于是墙/地/障碍物上的弹孔都是平贴的，
          // 不像 billboard 精灵那样从侧面看会"立"起来。
          const p = fx.pos || fx.point;
          const n = fx.normal || [0, 1, 0];
          const size = fx.size || 0.13;
          const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
          let sx = size, sy = size, sz = size;
          if (ay >= ax && ay >= az) sy = 0.004;        // 地面 / 天花板
          else if (ax >= az) sx = 0.004;               // X 朝向的墙
          else sz = 0.004;                             // Z 朝向的墙
          const off = 0.010;
          M.mat4compose(mat, [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off],
            0, 0, 0, sx, sy, sz);
          R.addInstance(mat, 'hole', [1, 1, 1, 0.95], { transparent: true });
        } else if (fx.type === 'impactfx') {
          // 命中瞬间的灰尘 / 碎屑（0.32 秒内沿法线喷出并淡出）
          const k = Math.max(0, 1 - fx.t / (fx.life || 0.32));
          const n = fx.normal || [0, 1, 0];
          const p = fx.pos;
          const d = (1 - k) * 0.15;
          R.addSprite([p[0] + n[0] * (0.03 + d), p[1] + n[1] * (0.03 + d), p[2] + n[2] * (0.03 + d)],
            0.09 + (1 - k) * 0.26, 'smoke', [0.80, 0.76, 0.68, k * 0.5]);
          R.addSprite([p[0] + n[0] * 0.02, p[1] + n[1] * 0.02, p[2] + n[2] * 0.02],
            0.09 + (1 - k) * 0.11, 'flash', [1, 0.86, 0.52, k * 0.75]);
        } else if (fx.type === 'blood') {
          R.addSprite(fx.pos, 0.22, 'blood', [1, 1, 1, Math.max(0, 1 - fx.t / 0.4)]);
        } else if (fx.type === 'explosion') {
          // ---- 爆炸动画：初闪 → 火球膨胀 → 冲击波环扩散 → 烟柱与碎片飞散 ----
          // 旧版只是三个同步放大的圆盘，看不出"炸开"的过程；现在按 t/life
          // 分段演化，且手雷建模在爆炸当帧已从 GRENADES.list 移除。
          const life = fx.life || 0.85;
          const u = Math.min(1, Math.max(0, fx.t / life));
          const k = 1 - u;
          const sc = fx.big ? 1.55 : 1;                 // C4 比手雷大
          const R0 = (fx.radius || (fx.big ? 9 : 7.5)) * sc;
          const seed = fx.seed || 0;
          const p = fx.pos;
          const grow = 1 - Math.pow(1 - Math.min(1, u / 0.55), 2);   // 前 55% 快速膨胀
          const fade1 = Math.pow(k, 1.4), fade2 = k * k;

          // ① 起爆瞬间的白光（只有前 18% 可见）
          if (u < 0.18) {
            const f = 1 - u / 0.18;
            R.addSprite(p, sc * (0.9 + 5.5 * u), 'flash', [1, 1, 0.92, f]);
          }
          // ② 三层火球：白核 → 橙焰 → 暗红外晕，随时间胀大再淡出
          R.addSprite(p, sc * (0.55 + 2.1 * grow), 'flash', [1, 0.96, 0.78, fade1 * 0.95]);
          R.addSprite(p, sc * (0.85 + 3.3 * grow), 'glow', [1, 0.55, 0.16, fade1 * 0.85]);
          R.addSprite(p, sc * (1.2 + 4.9 * grow), 'glow', [0.92, 0.26, 0.08, fade2 * 0.55]);
          // ③ 冲击波：12 个光点围成的圆环，半径按缓出曲线扩散到伤害半径
          const ring = R0 * (0.10 + 0.90 * (1 - k * k));
          for (let i = 0; i < 12; i++) {
            const a = seed + i * (Math.PI * 2 / 12);
            R.addSprite([p[0] + Math.cos(a) * ring, p[1] + 0.22 + u * 0.35, p[2] + Math.sin(a) * ring],
              sc * (0.30 + 0.95 * u), 'glow', [1, 0.72, 0.30, fade2 * 0.60]);
          }
          // ④ 上升烟柱：错层向上飘，先显后散
          for (let i = 0; i < 6; i++) {
            const a = seed + i * 1.7;
            const rise = u * (1.9 + (i % 3) * 0.7);
            R.addSprite([p[0] + Math.cos(a) * (0.25 + u * 1.1), p[1] + 0.4 + rise,
              p[2] + Math.sin(a) * (0.25 + u * 1.1)],
              sc * (0.65 + 1.7 * u), 'smoke', [0.42, 0.38, 0.34, 0.42 * (1 - u) * Math.min(1, u * 6)]);
          }
          // ⑤ 碎片火花：向外飞出并受重力下坠
          for (let i = 0; i < 8; i++) {
            const a = seed + i * (Math.PI * 2 / 8) + 0.3;
            const rr = R0 * 0.72 * u;
            const yy = 1.35 * u - 3.1 * u * u;
            R.addSprite([p[0] + Math.cos(a) * rr, p[1] + 0.3 + yy, p[2] + Math.sin(a) * rr],
              0.11 + 0.16 * k, 'glow', [1, 0.82, 0.35, Math.pow(k, 1.5) * 0.95]);
          }
        } else if (fx.type === 'flash') {
          R.addSprite(fx.pos, 1.2, 'flash', [1, 1, 1, Math.max(0, 1 - fx.t / 0.5)]);
        }
      }

      // ---- 炸弹模型 ----
      if (m.bomb.planted && m.bomb.pos) {
        M.mat4compose(mat, [m.bomb.pos[0], m.bomb.pos[1] + 0.12, m.bomb.pos[2]], m.time * 0.4, 0, 0, 0.3, 0.16, 0.22);
        R.addInstance(mat, 'gun_polymer', [0.9, 0.8, 0.25, 1]);
        // 主体束带：原来用近黑深灰，按需求改成深绿；红灯仍是独立的一层
        M.mat4compose(mat, [m.bomb.pos[0], m.bomb.pos[1] + 0.16, m.bomb.pos[2]], m.time * 0.4, 0, 0, 0.32, 0.03, 0.24);
        R.addInstance(mat, 'pants', [0.10, 0.32, 0.16, 1]);
        const blink = (Math.sin(m.time * (m.bomb.timer < 10 ? 22 : 8)) > 0) ? 1 : 0.15;
        R.addSprite([m.bomb.pos[0], m.bomb.pos[1] + 0.26, m.bomb.pos[2]], 0.10, 'glow', [1, 0.2, 0.1, blink]);
      }

      // ---- 掉在地上的 C4（携带者阵亡后）----
      if (!m.bomb.planted && m.bomb.dropped && m.bomb.pos) {
        const bp = m.bomb.pos;
        M.mat4compose(mat, [bp[0], 0.14, bp[2]], m.time * 0.25, 0, 0, 0.34, 0.18, 0.24);
        R.addInstance(mat, 'gun_polymer', [0.92, 0.84, 0.34, 1]);
        // 脉冲红光：掉在角落也能一眼看到
        const blink = (Math.sin(m.time * 6) > 0) ? 1 : 0.2;
        R.addSprite([bp[0], 0.34, bp[2]], 0.26, 'glow', [1, 0.25, 0.12, 0.55 * blink]);
        R.addSprite([bp[0], 0.34, bp[2]], 0.44, 'glow', [1, 0.2, 0.1, 0.20 * blink]);
      }

      // ---- 地上的枪（按 G 丢弃 / 阵亡掉落）----
      // 与第一人称、Bot 手持共用同一套积木（Entity.gunBlocks），
      // 所以地上的 AK 能看出木护木、AWP 能看出长枪管，而不是一根灰长条。
      if (m.groundItems && m.groundItems.length) {
        const W = global.WEAPONS, E = global.Entity;
        for (const it of m.groundItems) {
          const w = W ? W.get(it.id) : null;
          if (!w) continue;
          if (E && E.gunBlocks) {
            // 侧躺在地上：roll≈83° 把枪放倒，yaw+90° 让枪口朝原来的长轴方向
            const gBase = M.mat4();
            M.mat4compose(gBase, [it.pos[0], it.pos[1] + 0.055, it.pos[2]],
              it.yaw + Math.PI / 2, 0.04, 1.45, 1, 1, 1);
            E.emitGunBlocks(E.gunBlocks(w, it.mods), gBase, 1,
              (mm, layer, tint) => R.addInstance(mm, layer, tint));
          } else {
            const sz = w.cls === 'pistol' ? [0.30, 0.10, 0.14]
              : w.cls === 'sniper' ? [0.95, 0.12, 0.14]
                : w.cls === 'smg' ? [0.50, 0.12, 0.14]
                  : w.cls === 'heavy' ? [0.80, 0.16, 0.16]
                    : [0.72, 0.13, 0.14];
            M.mat4compose(mat, [it.pos[0], it.pos[1] + 0.10, it.pos[2]], it.yaw, 0, 0, sz[0], sz[1], sz[2]);
            R.addInstance(mat, w.vmLayer || 'gun_metal', [1, 1, 1, 1]);
          }
          // 淡蓝微光：掉在角落也能被找到（C4 是红光，别搞混）
          const pulse = 0.5 + 0.5 * Math.sin(m.time * 3.2 + it.pos[0] * 1.7);
          R.addSprite([it.pos[0], it.pos[1] + 0.24, it.pos[2]], 0.22, 'glow',
            [0.55, 0.85, 1.0, 0.10 + 0.16 * pulse]);
        }
      }

      // ---- 电梯轿厢（动态平台，见 match.js initLifts）----
      if (m.lifts && m.lifts.length) {
        for (const lf of m.lifts) {
          M.mat4compose(mat, [lf.x, lf.y - lf.h / 2, lf.z], 0, 0, 0, lf.w, lf.h, lf.d);
          R.addInstance(mat, 'metal', [0.60, 0.64, 0.70, 1]);
          M.mat4compose(mat, [lf.x, lf.y + 0.01, lf.z], 0, 0, 0, lf.w + 0.06, 0.02, lf.d + 0.06);
          R.addInstance(mat, 'steel', [0.78, 0.82, 0.88, 1]);
          // 四角警示灯：随升降闪烁，方便判断轿厢在哪一层
          const blink = (Math.sin(m.time * 4.0) > 0) ? 0.85 : 0.25;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            R.addSprite([lf.x + sx * lf.w * 0.42, lf.y + 0.16, lf.z + sz * lf.d * 0.42],
              0.10, 'glow', [1, 0.72, 0.22, blink]);
          }
        }
      }

      // ---- 视角模型 ----
      // 活着时是自己的第一人称手臂；阵亡观战时用被观战队友的第一人称模型，
      // 让队友视角和真正第一人称画面一致（有枪、换弹、后坐、刀光）
      const vmOwner = (fpOwner && fpOwner.alive) ? fpOwner : null;
      if (vmOwner && !vmOwner.scoped) {
        const w0 = vmOwner.weapon();
        vmOwner.drawViewModel(R, {
          recoilKick: vmOwner.vmKick || 0,
          swayX: 0, swayY: 0
        });
        // 枪口火焰：直接用模型算出的枪口位置，跟着换弹/切枪/后坐一起动
        const kick = vmOwner.vmKick || 0;
        if (kick > 0.05 && w0 && w0.cls !== 'melee' && w0.cls !== 'grenade') {
          const mp = vmOwner.vmMuzzle || [0.15, -0.15, -0.8];
          R.addSprite([mp[0], mp[1], mp[2]], 0.10 + kick * 0.11, 'flash', [1, 0.9, 0.6, kick], 0, true);
          R.addSprite([mp[0], mp[1], mp[2]], 0.17 + kick * 0.20, 'glow', [1, 0.55, 0.2, kick * 0.7], 0, true);
        }
        // 匕首挥击弧光：跟着挥刀进度扫过一道白色刀光
        if (w0 && w0.cls === 'melee' && vmOwner.meleeSwing > 0 && vmOwner.meleeSwingTotal > 0) {
          const mt = 1 - vmOwner.meleeSwing / vmOwner.meleeSwingTotal;
          const mk = M.clamp((mt - 0.24) / 0.42, 0, 1);
          if (mk > 0 && mk < 1) {
            const alpha = Math.sin(Math.PI * mk) * 0.55;
            for (let i = 0; i < 6; i++) {
              const u = i / 5;
              const ang = -0.78 + u * 1.72;
              const rad = 0.46 - u * 0.04;
              R.addSprite([0.10 + Math.sin(ang) * rad,
                -0.06 - Math.cos(ang) * rad * 0.52,
                -0.60],
                0.24 * (1 - u * 0.4), 'glow',
                [0.86, 0.95, 1, alpha * (0.35 + u * 0.6)], 0, true);
            }
          }
        }
      }

      R.render();
      this.drawWeather(dt);

      // ---- HUD ----
      // 雷达要跟着"当前看谁"转：活着时是自己，阵亡观战时是被观战的那个队友；
      // C4 俯视时给一个以炸弹为圆心的伪 viewer（两角数值仍回落到本地玩家）
      let viewer = local;
      const bombCam = !!(m && this.isBombCam(m, local));
      if (bombCam) {
        const bp = m.bomb.pos;
        viewer = {
          pos: bp, yaw: 0, team: local.team, name: 'C4',
          eyePos: () => [bp[0], bp[1] + 1.6, bp[2]]
        };
      } else if (m && local && !local.alive) {
        viewer = fpOwner || local;
      }
      HUD.update(dt, m, local, this.fps, viewer, bombCam);
      // 闪光弹致盲：全屏白屏，随 flash 衰减逐步恢复（CS 式）
      const fe = document.getElementById('flash-overlay');
      if (fe) {
        // 观战队友时显示队友的致盲程度，而不是本地尸体的
        const flashOwner = fpOwner || local;
        const f = flashOwner && flashOwner.flash > 0 ? Math.min(1, flashOwner.flash) : 0;
        if (fe.style.opacity !== String(f)) fe.style.opacity = String(f);
      }
    },

    /**
     * 当前第一人称镜头挂在谁身上：
     *   活着 = 自己；阵亡观战 = 被观战的队友；C4 俯视 / 自由视角 = null。
     * 白色曳光与两角 HUD 都以它为准，观战切人时一起跟着切。
     */
    firstPersonEntity(m, local) {
      if (!m || !local) return null;
      if (local.alive) return local;
      if (this.isBombCam(m, local)) return null;
      return this.findSpectateTarget(m, local) || null;
    },

    /**
     * T 方已下包 + 自己阵亡 + 己方再无活人 → 不再观战敌方，
     * 改成把镜头钉在 C4 正上方俯视，等它引爆或被 CT 拆掉。
     */
    isBombCam(m, local) {
      if (!m || !local || m.mode === 'tdm' || local.alive) return false;
      if (local.team !== 'T') return false;
      const b = m.bomb;
      if (!b.planted || !b.pos || b.exploded || b.defused) return false;
      const mine = m.teams[local.team] || [];
      return !mine.some(e => e !== local && e.alive);
    },

    /** 阵亡观战：己方存活队友列表（左右键循环切换） */
    spectateMates(m, local) {
      if (!local || !m) return [];
      if (this.isBombCam(m, local)) return [];   // C4 俯视视角，不观战任何人
      const mine = (m.teams[local.team] || []).filter(e => e.alive && e !== local);
      if (mine.length) return mine;
      // 己方全灭（典型场景：C4 已安放、T 队被打光，回合仍在等炸弹倒计时）：
      // 退而观战敌方存活玩家。否则会掉进「自由视角」，
      // 而自由视角的起点是 spec.pos（可能还在地图原点），玩家会以为游戏卡住。
      return m.entities.filter(e => e.alive && e !== local);
    },

    /** 当前观战对象是否为敌方（用于 HUD 文案） */
    isSpectatingEnemy(m, local) {
      if (!m || !local) return false;
      const mates = m.teams[local.team].filter(e => e.alive && e !== local);
      return mates.length === 0;
    },

    cycleSpectate(dir) {
      const m = this.match, local = m && m.local;
      const mates = this.spectateMates(m, local);
      if (!mates.length) return;
      this.specIndex = (this.specIndex + dir + mates.length) % mates.length;
      const t = mates[this.specIndex];
      HUD.banner('观战：' + t.name, '左键 / 右键切换队友视角', '#6cb6f0', 1.5);
    },

    findSpectateTarget(m, local) {
      const mates = this.spectateMates(m, local);
      if (!mates.length) return null;
      // 索引越界（队友阵亡）时自动收敛
      if (this.specIndex >= mates.length) this.specIndex = 0;
      return mates[this.specIndex] || null;
    }
  };

  global.App = App;

  document.addEventListener('DOMContentLoaded', () => {
    try {
      App.init();
    } catch (err) {
      console.error(err);
      const s = document.getElementById('menu-status');
      if (s) s.textContent = '启动失败：' + err.message;
    }
  });
})(window);
