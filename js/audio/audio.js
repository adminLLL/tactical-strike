/* ============================================================
   audio.js — WebAudio 程序化音效（零外部资源）
   全局命名空间: Audio
   ============================================================ */
(function (global) {
  'use strict';

  const A = {
    ctx: null, master: null, enabled: true, volume: 0.7,
    bgmVolume: 0.55,          // 背景音乐音量，独立于音效总音量
    listener: [0, 0, 0], maxDist: 55,

    init() {
      if (this.ctx) return true;
      // 静音开关（自动化 / 无头测试用）：完全不创建音频上下文，不碰音频硬件
      if (global.__TS_MUTE_AUDIO) { this.enabled = false; return false; }
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) { this.enabled = false; return false; }
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 8;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      // 噪声缓冲
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      return true;
    },

    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
    setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; },

    /* ---------------- 背景音乐（委托给 BGM 模块） ---------------- */
    /**
     * 按地图主题播放背景音乐。
     * 主题 id 与地图 theme 字段一致：desert / jungle / canal / ice。
     * ⚠️ 浏览器要求「用户手势后才能出声」，所以这里只是建链 + 排程，
     *    真正 resume() 由首次点击 / 按键触发（见 main.js 的 unlockAudio）。
     */
    startBgm(theme) {
      if (!this.enabled) return false;
      if (!this.ctx) this.init();
      if (!this.ctx || !global.BGM) return false;
      global.BGM.ensure(this.ctx, this.master);
      global.BGM.setVolume(this.bgmVolume);
      return global.BGM.play(theme);
    },
    stopBgm() { if (global.BGM) global.BGM.stop(); },
    setBgmVolume(v) {
      this.bgmVolume = Math.max(0, Math.min(1, v));
      if (global.BGM) global.BGM.setVolume(this.bgmVolume);
    },

    /* ---------------- 基础构件 ---------------- */
    noise(dur, gain, filterType, freq, q, dest) {
      const c = this.ctx;
      if (!c) return null;      // 静音模式 / 未初始化：直接跳过
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = filterType || 'bandpass';
      f.frequency.value = freq || 1000;
      f.Q.value = q || 1;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(dest || this.master);
      const t = c.currentTime;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      src.start(t);
      src.stop(t + dur + 0.02);
      return { src, g, f };
    },

    tone(freq, dur, gain, type, dest, freqEnd) {
      const c = this.ctx;
      // 音频上下文可能不存在（静音模式 / 未初始化 / 浏览器不支持）
      // —— 没有它时直接跳过，绝不能抛异常打断游戏逻辑
      if (!c) return null;
      const o = c.createOscillator();
      o.type = type || 'sine';
      const g = c.createGain();
      const t = c.currentTime;
      o.frequency.setValueAtTime(freq, t);
      if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + dur);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g); g.connect(dest || this.master);
      o.start(t); o.stop(t + dur + 0.02);
      return { o, g };
    },

    /** 根据距离计算音量 */
    gainAt(pos) {
      if (!pos) return 1;
      const d = Math.hypot(pos[0] - this.listener[0], pos[1] - this.listener[1], pos[2] - this.listener[2]);
      if (d > this.maxDist) return 0;
      return Math.max(0, 1 - d / this.maxDist) ** 1.6;
    },

    setListener(p) { this.listener = p; },

    /* ---------------- 音效 ---------------- */
    shot(weaponName, pos, local) {
      if (!this.enabled || !this.ctx) return;
      const g = local ? 0.55 : this.gainAt(pos) * 0.55;
      if (g <= 0.004) return;
      const cfg = {
        rifle: { freq: 1400, dur: 0.16, body: 150 },
        smg: { freq: 1900, dur: 0.11, body: 190 },
        pistol: { freq: 1700, dur: 0.11, body: 180 },
        silenced: { freq: 900, dur: 0.08, body: 120 },
        deagle: { freq: 1100, dur: 0.22, body: 110 },
        sniper: { freq: 900, dur: 0.34, body: 85 },
        shotgun: { freq: 800, dur: 0.28, body: 95 },
        lmg: { freq: 1300, dur: 0.14, body: 140 },
        knife: { freq: 2400, dur: 0.06, body: 300 }
      }[weaponName] || { freq: 1500, dur: 0.14, body: 150 };

      this.noise(cfg.dur, g * 0.85, 'bandpass', cfg.freq, 0.8);
      this.noise(cfg.dur * 1.5, g * 0.30, 'lowpass', 700, 0.7);
      this.tone(cfg.body, cfg.dur * 0.8, g * 0.35, 'square', null, cfg.body * 0.4);
      // 远处回声
      if (!local) {
        setTimeout(() => { if (this.ctx) this.noise(cfg.dur * 2, g * 0.10, 'lowpass', 420, 0.6); }, 120);
      }
    },

    impact(pos) {
      const g = this.gainAt(pos) * 0.30;
      if (g <= 0.004) return;
      this.noise(0.06, g, 'highpass', 2600, 1.2);
    },

    hurt(pos, local) {
      const g = local ? 0.4 : this.gainAt(pos) * 0.3;
      if (g <= 0.004) return;
      this.tone(220, 0.14, g, 'sine', null, 120);
      this.noise(0.09, g * 0.4, 'lowpass', 500, 0.7);
    },

    death(pos) {
      const g = this.gainAt(pos) * 0.4;
      if (g <= 0.004) return;
      this.tone(180, 0.4, g, 'sawtooth', null, 60);
      this.noise(0.3, g * 0.3, 'lowpass', 400, 0.6);
    },

    reload(pos) {
      const g = this.gainAt(pos) * 0.25;
      if (g <= 0.004) return;
      this.noise(0.05, g, 'bandpass', 2600, 3);
      setTimeout(() => this.noise(0.06, g, 'bandpass', 1500, 3), 260);
    },

    footstep(pos, quiet) {
      const g = this.gainAt(pos) * (quiet ? 0.08 : 0.17);
      if (g <= 0.004) return;
      this.noise(0.07, g, 'bandpass', quiet ? 700 : 1200, 1.4);
    },

    bombbeep(pos) {
      const g = this.gainAt(pos || this.listener) * 0.4;
      if (g <= 0.004) return;
      this.tone(2400, 0.07, g, 'square');
    },

    explosion(pos) {
      const g = this.gainAt(pos) * 0.9;
      if (g <= 0.004) return;
      this.noise(0.9, g, 'lowpass', 900, 0.5);
      this.tone(90, 0.8, g * 0.7, 'sawtooth', null, 28);
      this.noise(1.6, g * 0.25, 'lowpass', 260, 0.4);
    },

    plant(pos) {
      this.tone(880, 0.08, 0.25, 'square');
      setTimeout(() => this.tone(1180, 0.1, 0.25, 'square'), 110);
    },
    defuse(pos) {
      this.tone(660, 0.1, 0.25, 'square');
      setTimeout(() => this.tone(990, 0.14, 0.28, 'square'), 130);
    },
    smoke(pos) {
      const g = this.gainAt(pos) * 0.35;
      if (g <= 0.004) return;
      this.noise(1.1, g, 'highpass', 1800, 0.5);
    },
    flashbang(pos) {
      const g = this.gainAt(pos) * 0.7;
      if (g <= 0.004) return;
      this.noise(0.22, g, 'highpass', 3200, 0.6);
    },
    earring() {
      this.tone(3800, 1.4, 0.16, 'sine');
      this.tone(4200, 1.1, 0.10, 'sine');
    },
    hitmarker() {
      this.tone(1500, 0.05, 0.22, 'square');
    },
    headshot() {
      this.tone(2100, 0.06, 0.24, 'square');
      setTimeout(() => this.tone(2800, 0.07, 0.2, 'square'), 55);
    },
    buy() {
      this.tone(1200, 0.05, 0.18, 'square');
    },
    throwSfx() {
      this.noise(0.08, 0.16, 'bandpass', 900, 1.5);
    },
    win() {
      const notes = [523, 659, 784, 1047];
      notes.forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 0.2, 'triangle'), i * 120));
    },
    lose() {
      const notes = [392, 349, 294];
      notes.forEach((f, i) => setTimeout(() => this.tone(f, 0.35, 0.18, 'triangle'), i * 150));
    },
    ui() { this.tone(800, 0.04, 0.12, 'square'); }
  };

  /** 统一入口：name + 可选参数 */
  A.play = function (name, arg) {
    arg = arg || {};
    if (!this.enabled) return;
    if (!this.ctx) this.init();
    if (!this.ctx) return;
    switch (name) {
      case 'shot': this.shot(arg.weapon ? arg.weapon.sound : 'rifle', arg.pos, arg.local); break;
      case 'impact': this.impact(arg.pos); break;
      case 'hurt': this.hurt(arg.pos, arg.local); break;
      case 'death': this.death(arg.pos); break;
      case 'reload': this.reload(arg.pos); break;
      case 'footstep': this.footstep(arg.pos, arg.quiet); break;
      case 'bombbeep': this.bombbeep(arg.pos); break;
      case 'explosion': this.explosion(arg.pos); break;
      case 'plant': this.plant(arg.pos); break;
      case 'defuse': this.defuse(arg.pos); break;
      case 'smoke': this.smoke(arg.pos); break;
      case 'flash': this.flashbang(arg.pos); break;
      case 'throw': this.throwSfx(); break;
      case 'buy': this.buy(); break;
      case 'win': this.win(); break;
      case 'lose': this.lose(); break;
      case 'ui': this.ui(); break;
    }
  };

  global.Audio = A;
})(window);
