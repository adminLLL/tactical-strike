/* ============================================================
   bgm.js — 程序化背景音乐（WebAudio 合成，零外部音频文件）
   全局命名空间: BGM

   为什么不用音频文件：项目原则是「零外部资源、双击即玩」。
   一个 30 秒的 ogg 循环也要 300KB+，四张图就是 1.2MB，而且还得处理
   自动播放策略、加载失败、解码延迟。用 WebAudio 现场合成反而更小更快：
   代码本身只有十几 KB，启动时零等待，音量与循环完全可控。

   四个主题：
     desert — 中东风格：Maqam Hijaz 音阶拨弦 + 手鼓 Dum/Tak + 持续低音
     jungle — 雨林：虫鸣、鸟叫、潮湿底噪
     canal  — 城市工地：低频机械轰鸣、金属敲击、远处汽笛
     ice    — 冰封：呼啸风声（滤波噪声 + 慢速调制）、偶发冰裂

   调度方式：用 AudioContext 的绝对时间提前排程（lookahead），
   而不是「到点才播」。这样即使页面被切到后台、setInterval 被浏览器
   节流到 1 秒一次，音乐也不会卡顿或错拍。
   ============================================================ */
(function (global) {
  'use strict';

  const BGM = {};
  let ctx = null, bus = null, master = null;
  let timer = null, nextT = 0, step = 0;
  let theme = null, playing = false;
  let noiseBuf = null;
  let vol = 0.55;

  // 持续音（风声 / 机械轰鸣）的节点，切主题时必须显式停掉
  let drones = [];

  const LOOKAHEAD = 1.2;      // 提前排程的秒数
  const TICK_MS = 200;

  /* ---------------- 基础构件 ---------------- */
  function envGain(peak, t, atk, dec) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + atk + dec);
    return g;
  }

  function tone(type, freq, t, atk, dec, peak, dest, freqEnd) {
    if (!ctx) return null;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + atk + dec);
    const g = envGain(peak, t, atk, dec);
    o.connect(g); g.connect(dest || bus);
    o.start(t); o.stop(t + atk + dec + 0.05);
    return o;
  }

  function noiseBurst(t, dur, peak, type, freq, q, dest) {
    if (!ctx) return null;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q || 1;
    const g = envGain(peak, t, 0.006, dur);
    s.connect(f); f.connect(g); g.connect(dest || bus);
    s.start(t); s.stop(t + dur + 0.08);
    return s;
  }

  /** 持续噪声层（风声 / 底噪 / 机械轰鸣），返回可停止的句柄 */
  function drone(type, freq, q, peak) {
    if (!ctx) return null;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(peak, ctx.currentTime + 2.5);
    s.connect(f); f.connect(g); g.connect(bus);
    s.start();
    const h = { s, f, g };
    drones.push(h);
    return h;
  }

  /** 拨弦音色（Oud / Qanun 的味道）：三角波 + 轻微失谐 + 低通快速下坠 */
  function pluck(freq, t, dur, peak, detune) {
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = freq * (1 + (detune || 0.004));
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(9000, freq * 7), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.6), t + dur);
    lp.Q.value = 1.4;
    const g = envGain(peak, t, 0.008, dur);
    const mixg = ctx.createGain();
    mixg.gain.value = 0.35;
    o.connect(lp); o2.connect(mixg); mixg.connect(lp);
    lp.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.06);
    o2.start(t); o2.stop(t + dur + 0.06);
  }

  /* ---------------- 主题：荒漠（中东） ----------------
     Maqam Hijaz：D  Eb  F#  G  A  Bb  C
     用半音偏移表示：0 1 4 5 7 8 10 —— 那个「b2 + 大三度」的结构
     就是中东音乐最标志性的增二度。 */
  const HIJAZ = [0, 1, 4, 5, 7, 8, 10, 12];
  const ROOT = 146.83;              // D3
  function hijazFreq(deg, oct) {
    const d = ((deg % 7) + 7) % 7;
    const extra = Math.floor(deg / 7) * 12;
    return ROOT * Math.pow(2, (HIJAZ[d] + extra + (oct || 0) * 12) / 12);
  }

  // 16 步旋律（-1 = 休止）。固定主题比纯随机更像「一首曲子」。
  const DESERT_MEL = [0, -1, 2, 3, 2, -1, 1, 0, 4, 3, 2, -1, 1, 2, -1, -1];

  const THEMES = {
    desert: {
      step: 0.385,          // 78 BPM 的八分音符
      start() {
        drone('lowpass', 180, 0.7, 0.030);
        drone('bandpass', 620, 0.8, 0.008);
      },
      tick(t, i) {
        const b = i % 8;
        // Dumbek：Dum（低） / Tak（高）
        if (b === 0 || b === 3 || b === 6) {
          tone('sine', 72, t, 0.004, 0.16, 0.28, bus, 44);
          noiseBurst(t, 0.05, 0.10, 'lowpass', 320, 0.8);
        }
        if (b === 2 || b === 4 || b === 7) {
          noiseBurst(t, 0.035, 0.075, 'bandpass', 2600, 2.2);
        }
        // 旋律
        const n = DESERT_MEL[i % DESERT_MEL.length];
        if (n >= 0) {
          const f = hijazFreq(n, 0);
          pluck(f, t, 0.9, 0.16, 0.005);
          // 每两小节加一个高八度装饰音，模仿 qanun 的碎音
          if (i % 32 === 12 || i % 32 === 28) {
            pluck(f * 2, t + 0.07, 0.4, 0.075, 0.008);
            pluck(f * 2 * Math.pow(2, 1 / 12), t + 0.14, 0.35, 0.055, 0.008);
          }
        }
        // 每 4 小节换一次低音
        if (i % 32 === 0) {
          const bass = [0, 3, 4, 3][Math.floor(i / 32) % 4];
          tone('triangle', hijazFreq(bass, -2), t, 0.03, 1.9, 0.12, bus);
        }
      }
    },

    jungle: {
      step: 0.62,
      start() {
        drone('lowpass', 420, 0.6, 0.020);
        drone('bandpass', 1800, 1.2, 0.005);
      },
      tick(t, i) {
        // 虫鸣：高频短脉冲，几个声部错开
        const voices = 3;
        for (let v = 0; v < voices; v++) {
          if (Math.random() < 0.42) {
            const f = 5200 + v * 900 + Math.random() * 700;
            const off = t + Math.random() * 0.5;
            const reps = 2 + Math.floor(Math.random() * 4);
            for (let k = 0; k < reps; k++) {
              tone('sine', f, off + k * 0.046, 0.004, 0.030, 0.030, bus);
            }
          }
        }
        // 鸟叫：一串滑音，间隔较长
        if (Math.random() < 0.06) {
          const base = 1900 + Math.random() * 900;
          const n = 2 + Math.floor(Math.random() * 4);
          for (let k = 0; k < n; k++) {
            tone('sine', base * (1 + k * 0.06), t + k * 0.10, 0.01, 0.075,
              0.055, bus, base * (1.5 + Math.random() * 0.5));
          }
        }
        // 远处低沉的咕咕声（大型鸟 / 猿）
        if (Math.random() < 0.025) {
          tone('sine', 300, t, 0.05, 0.5, 0.05, bus, 220);
          tone('sine', 300, t + 0.62, 0.05, 0.45, 0.04, bus, 210);
        }
      }
    },

    canal: {
      step: 0.55,
      start() {
        drone('lowpass', 110, 0.9, 0.055);       // 机械低频轰鸣
        drone('bandpass', 340, 1.5, 0.010);
      },
      tick(t, i) {
        // 金属敲击（远处工地），不规则
        if (Math.random() < 0.22) {
          const f = 700 + Math.random() * 2200;
          noiseBurst(t, 0.09 + Math.random() * 0.12, 0.05, 'bandpass', f, 6);
          // 短混响尾巴
          noiseBurst(t + 0.09, 0.25, 0.018, 'bandpass', f * 0.98, 5);
        }
        // 低频闷响（重物落地）
        if (Math.random() < 0.09) {
          tone('sine', 60, t, 0.005, 0.35, 0.18, bus, 38);
          noiseBurst(t, 0.18, 0.06, 'lowpass', 240, 0.7);
        }
        // 汽笛（每 20 秒左右）
        if (i % 36 === 0) {
          tone('sawtooth', 190, t, 0.35, 1.6, 0.035, bus, 150);
          tone('sawtooth', 192, t, 0.35, 1.6, 0.028, bus, 152);
        }
        // 脚步般的节拍底噪，让城市有「正在运转」的律动
        if (i % 4 === 0) noiseBurst(t, 0.06, 0.020, 'bandpass', 900, 1.8);
      }
    },

    ice: {
      step: 0.75,
      start() {
        // 风：两层带通噪声，一层低频底、一层高频呼啸
        const low = drone('lowpass', 220, 0.8, 0.045);
        const mid = drone('bandpass', 780, 1.4, 0.028);
        // 让中心频率缓慢摆动 = 风在「呜——呜——」地变化
        if (ctx && low) {
          const lfo = ctx.createOscillator();
          lfo.type = 'sine';
          lfo.frequency.value = 0.07;
          const lg = ctx.createGain();
          lg.gain.value = 380;
          lfo.connect(lg); lg.connect(mid.f.frequency);
          lfo.start();
          drones.push({ s: lfo, isLfo: true });
        }
      },
      tick(t, i) {
        // 阵风：偶尔把风声推高一下
        if (Math.random() < 0.18) {
          noiseBurst(t, 1.6 + Math.random(), 0.045, 'bandpass', 900 + Math.random() * 700, 1.1);
        }
        // 冰裂 / 落冰
        if (Math.random() < 0.045) {
          noiseBurst(t, 0.12, 0.075, 'highpass', 3800, 0.9);
          tone('sine', 1800, t, 0.004, 0.10, 0.035, t + 0.12);
          tone('sine', 120, t + 0.02, 0.01, 0.4, 0.06, bus, 70);
        }
      }
    }
  };

  /* ---------------- 生命周期 ---------------- */
  BGM.ensure = function (audioCtx, masterNode) {
    if (ctx === audioCtx && bus) return true;
    ctx = audioCtx;
    master = masterNode;
    bus = ctx.createGain();
    bus.gain.value = vol;
    bus.connect(master);

    const len = Math.floor(ctx.sampleRate * 2);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return true;
  };

  BGM.setVolume = function (v) {
    vol = Math.max(0, Math.min(1, v));
    if (bus) bus.gain.setTargetAtTime(vol, ctx.currentTime, 0.05);
  };
  BGM.volume = function () { return vol; };

  function clearDrones() {
    for (const h of drones) {
      try {
        h.g.gain.cancelScheduledValues(ctx.currentTime);
        h.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
        h.s.stop(ctx.currentTime + 0.9);
      } catch (e) { }
    }
    drones = [];
  }

  function schedule() {
    if (!playing || !ctx) return;
    const th = THEMES[theme];
    if (!th) return;
    const horizon = ctx.currentTime + LOOKAHEAD;
    // 排程落后太多（例如标签页被冻结很久）→ 直接跳到当前时刻，不要狂补
    if (nextT < ctx.currentTime - 1.0) nextT = ctx.currentTime + 0.05;
    while (nextT < horizon) {
      th.tick(nextT, step);
      nextT += th.step;
      step++;
    }
  }

  BGM.play = function (id) {
    if (!ctx) return false;
    if (!THEMES[id]) return false;
    if (playing && theme === id) return true;
    BGM.stop(true);
    theme = id;
    playing = true;
    step = 0;
    nextT = ctx.currentTime + 0.08;
    THEMES[id].start();
    schedule();
    if (timer) clearInterval(timer);
    timer = setInterval(schedule, TICK_MS);
    return true;
  };

  BGM.stop = function (keepCtx) {
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
    clearDrones();
    theme = null;
    if (!keepCtx) { /* 保留 bus 与 ctx，便于再次播放 */ }
  };

  BGM.current = function () { return theme; };
  BGM.playing = function () { return playing; };
  BGM.themes = Object.keys(THEMES);

  global.BGM = BGM;
})(window);
