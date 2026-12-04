// ============================================================
// 香江駿馬 - Web Audio 音效引擎 (audio.js)
// 純 Web Audio API 合成，無需外部音效檔案
// ============================================================

const HKSound = (() => {
  let ctx = null;
  let muted = false;
  let ducked = false;
  let lastCrowdProgress = 0;
  let crowdNode = null;
  let crowdGain = null;
  let hoofTimer = null;

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function setMuted(m) {
    muted = m;
    if (muted) stopRaceAmbience();
    return muted;
  }

  function isMuted() {
    return muted;
  }

  // 介面點擊聲
  function playClick() {
    const c = ensureCtx();
    if (!c) return;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, c.currentTime);
    osc.frequency.exponentialRampToValueAtTime(420, c.currentTime + 0.05);
    g.gain.setValueAtTime(0.08, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.055);
    osc.connect(g).connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.06);
  }

  // 下注落飛聲
  function playBetConfirm() {
    const c = ensureCtx();
    if (!c) return;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'triangle';
      const t = c.currentTime + i * 0.06;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.10, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  // 倒數提示音
  function playCountdown(final = false) {
    const c = ensureCtx();
    if (!c) return;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(final ? 1046.5 : 523.25, c.currentTime);
    g.gain.setValueAtTime(0.14, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + (final ? 0.35 : 0.14));
    osc.connect(g).connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + (final ? 0.36 : 0.15));
  }

  // 開閘響鈴 + 鐵閘彈開聲
  function playGateBell() {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    // 經典馬場開閘鈴聲 (快速連響)
    for (let i = 0; i < 6; i++) {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'square';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(1480 + (i % 2) * 120, t);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.002, t + 0.06);
      osc.connect(g).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.065);
    }
    // 鐵閘彈開低頻撞擊
    const bufferSize = c.sampleRate * 0.25;
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.05));
    }
    const noise = c.createBufferSource();
    noise.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 320;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.28, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    noise.connect(filter).connect(ng).connect(c.destination);
    noise.start(now);
  }

  // 打鞭 / 節奏加速聲
  function playWhip(perfect = false) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const bufferSize = Math.floor(c.sampleRate * 0.12);
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.025));
    }
    const noise = c.createBufferSource();
    noise.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = perfect ? 1400 : 900;
    const g = c.createGain();
    g.gain.setValueAtTime(perfect ? 0.22 : 0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    noise.connect(filter).connect(g).connect(c.destination);
    noise.start(now);

    if (perfect) {
      const osc = c.createOscillator();
      const og = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.11);
      og.gain.setValueAtTime(0.09, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(og).connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    }
  }

  // 搞怪載具專屬音效：電單車引擎轟鳴 / F1 高轉 V10 引擎尖嘯＋渦輪增壓！
  function playEngineRev(vehicleType = 'moto') {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const isF1 = vehicleType === 'f1';
    const dur = isF1 ? 0.42 : 0.34;

    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    const filter = c.createBiquadFilter();
    const g = c.createGain();

    osc1.type = 'sawtooth';
    osc2.type = isF1 ? 'square' : 'triangle';

    if (isF1) {
      osc1.frequency.setValueAtTime(380, now);
      osc1.frequency.exponentialRampToValueAtTime(1080, now + 0.18);
      osc1.frequency.exponentialRampToValueAtTime(820, now + dur);
      osc2.frequency.setValueAtTime(760, now);
      osc2.frequency.exponentialRampToValueAtTime(1620, now + 0.20);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.Q.value = 1.6;
    } else {
      osc1.frequency.setValueAtTime(95, now);
      osc1.frequency.exponentialRampToValueAtTime(255, now + 0.16);
      osc1.frequency.exponentialRampToValueAtTime(165, now + dur);
      osc2.frequency.setValueAtTime(190, now);
      osc2.frequency.exponentialRampToValueAtTime(420, now + 0.18);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(780, now);
    }

    const peak = ducked ? 0.08 : 0.16;
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.002, now + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(g).connect(c.destination);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.02);
    osc2.stop(now + dur + 0.02);
  }

  // 單下馬蹄聲
  function playHoofbeat(isDirt = false) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const bufferSize = Math.floor(c.sampleRate * 0.045);
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.012));
    }
    const noise = c.createBufferSource();
    noise.buffer = buffer;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = isDirt ? 320 : 210;
    const g = c.createGain();
    g.gain.setValueAtTime(ducked ? 0.028 : 0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    noise.connect(filter).connect(g).connect(c.destination);
    noise.start(now);
  }

  // 開始比賽背景音 (馬蹄節奏 + 觀眾歡呼聲)
  function startRaceAmbience(isDirt = false) {
    stopRaceAmbience();
    const c = ensureCtx();
    if (!c) return;

    // 循環觀眾粉紅噪音
    const bufferSize = c.sampleRate * 2;
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const output = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      output[i] = (b0 + b1 + b2 + white * 0.05) * 0.5;
    }
    crowdNode = c.createBufferSource();
    crowdNode.buffer = buffer;
    crowdNode.loop = true;

    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 650;
    filter.Q.value = 0.7;

    crowdGain = c.createGain();
    crowdGain.gain.setValueAtTime(0.03, c.currentTime);

    crowdNode.connect(filter).connect(crowdGain).connect(c.destination);
    crowdNode.start();

    // 馬蹄聲循環
    let step = 0;
    hoofTimer = setInterval(() => {
      if (muted) return;
      if (step % 4 !== 3) playHoofbeat(isDirt);
      step++;
    }, 115);
  }

  // 隨衝線距離提升觀眾歡呼聲量 (旁述發聲時自動微降音量以免遮蓋人聲)
  function setCrowdIntensity(progress01) {
    lastCrowdProgress = Math.max(0, Math.min(1, progress01));
    if (!crowdGain || !ctx || muted) return;
    const baseLevel = 0.025 + Math.pow(lastCrowdProgress, 2.2) * 0.14;
    const level = ducked ? baseLevel * 0.45 : baseLevel;
    crowdGain.gain.setTargetAtTime(level, ctx.currentTime, 0.2);
  }

  function setDucking(isDucked) {
    ducked = Boolean(isDucked);
    setCrowdIntensity(lastCrowdProgress);
  }

  function stopRaceAmbience() {
    if (hoofTimer) {
      clearInterval(hoofTimer);
      hoofTimer = null;
    }
    if (crowdNode) {
      try { crowdNode.stop(); } catch (_) {}
      crowdNode = null;
    }
    crowdGain = null;
  }

  // 勝出 / 中彩號角
  function playFanfare(bigWin = false) {
    const c = ensureCtx();
    if (!c) return;
    const notes = bigWin
      ? [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5]
      : [523.25, 659.25, 783.99, 1046.5];
    const durs = bigWin ? [0.11, 0.11, 0.11, 0.22, 0.11, 0.42] : [0.12, 0.12, 0.12, 0.35];
    let t = c.currentTime;
    notes.forEach((freq, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + durs[i]);
      osc.connect(g).connect(c.destination);
      osc.start(t);
      osc.stop(t + durs[i] + 0.02);
      t += durs[i] * 0.92;
    });
  }

  return {
    setMuted,
    isMuted,
    playClick,
    playBetConfirm,
    playCountdown,
    playGateBell,
    playWhip,
    playEngineRev,
    startRaceAmbience,
    setCrowdIntensity,
    setDucking,
    stopRaceAmbience,
    playFanfare
  };
})();
