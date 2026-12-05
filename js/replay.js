// ============================================================
// 香江駿馬 - 賽後第三人稱賽事重播控制器 (js/replay.js)
// 支援 60fps 影格插值、慢鏡重播 (0.25x~2x)、進度條拖曳、
// 直路400米快跳、第三人稱背後追隨(3D Chase) & 電視橫向全景切換
// ============================================================

const HKReplayPlayer = (() => {
  const TIME_SCALE = 2.45; // 與 engine.js 同步的基準流速

  class ReplayController {
    constructor(canvas, replayData, callbacks = {}) {
      this.canvas = canvas;
      this.data = replayData;
      this.race = replayData.race;
      this.frames = [];
      for (const frame of replayData.frames || []) {
        const last = this.frames[this.frames.length - 1];
        if (last && frame.t === last.t) this.frames[this.frames.length - 1] = frame;
        else this.frames.push(frame);
      }
      this.events = replayData.events || [];
      this.onUpdateUI = callbacks.onUpdateUI || (() => {});
      this.onCommentaryEvent = callbacks.onCommentaryEvent || (() => {});
      this.voiceEnabled = callbacks.voiceEnabled !== undefined ? Boolean(callbacks.voiceEnabled) : true;
      this._lastSpokenIdx = -1;

      this.renderer = new HKRaceRenderer.RaceRenderer(canvas);
      this.cameraMode = 'chase'; // 預設：第三人稱背後追隨 3D 鏡頭 ('chase' | 'side')
      this.renderer.setViewMode(this.cameraMode);

      this.playing = false;
      this.speed = 1.0;
      this.currentTime = this.frames.length > 0 ? this.frames[0].t : 0;
      this.startTime = this.currentTime;
      this.endTime = this.frames.length > 0 ? this.frames[this.frames.length - 1].t : 1;

      // 預設鏡頭焦點：騎師模式跟隨自己座騎，下注模式優先跟隨冠軍/投注馬
      this.cameraTargetNum = replayData.playerHorseNum
        || (replayData.betHorseNums && replayData.betHorseNums[0])
        || null;

      this.rafId = null;
      this.lastRealTs = 0;
      this.elapsedReal = 0;

      // 建構符合 renderer.render() 介面的虛擬引擎狀態物件
      const betSet = new Set(replayData.betHorseNums || []);
      const vMap = replayData.vehicleMap || {};
      this.mockEngine = {
        race: this.race,
        mode: replayData.mode,
        isReplay: true,
        replaySpeedLabel: '1x',
        phase: 'running',
        elapsedReal: 0,
        raceClockSec: 0,
        cameraTargetNum: this.cameraTargetNum,
        particles: [],
        runners: this.race.horses.map(h => ({
          horse: h,
          isPlayer: replayData.mode === 'jockey' && h.number === replayData.playerHorseNum,
          vehicle: vMap[h.number] || 'horse',
          isBacked: betSet.has(h.number),
          x: 0,
          lane: 0,
          speed: 0,
          stridePhase: 0,
          whipBoostTimer: 0,
          whipAnimTimer: 0,
          isDrafting: false,
          isBoxed: false,
          finished: false,
          rank: h.draw
        })),
        getSortedRunners: () => {
          return [...this.mockEngine.runners].sort((a, b) => {
            if (a.finished && b.finished && Number.isFinite(a.finishTime) && Number.isFinite(b.finishTime)) return a.finishTime - b.finishTime;
            if (a.finished !== b.finished) return a.finished ? -1 : 1;
            return b.x - a.x;
          });
        },
        getLeader: () => {
          return this.mockEngine.getSortedRunners()[0];
        },
        getPlayerRunner: () => {
          return this.mockEngine.runners.find(r => r.isPlayer) || null;
        }
      };

      // 預先計算「最後400米直路」的時間戳記，供一鍵快跳
      this.straightJumpTime = this._findStraightTime();

      this._applyFrameAt(this.currentTime);
    }

    _findStraightTime() {
      const targetX = Math.max(0, this.race.distance - Math.max(400, this.race.venue.straightLength));
      for (const f of this.frames) {
        const maxX = Math.max(...f.runners.map(r => r.x));
        if (maxX >= targetX) return f.t;
      }
      return this.startTime + (this.endTime - this.startTime) * 0.65;
    }

    resize() {
      this.renderer.resize();
      this.renderer.render(this.mockEngine);
    }

    setCameraMode(mode) {
      this.cameraMode = mode === 'side' ? 'side' : 'chase';
      this.renderer.setViewMode(this.cameraMode);
      this.renderer.render(this.mockEngine);
    }

    setCameraTarget(horseNum) {
      this.cameraTargetNum = horseNum ? Number(horseNum) : null;
      this.mockEngine.cameraTargetNum = this.cameraTargetNum;
      this.renderer.render(this.mockEngine);
    }

    setSpeed(spd) {
      this.speed = spd;
      this.mockEngine.replaySpeedLabel = spd < 1 ? `${spd}x 慢鏡` : `${spd}x`;
      if (!this.playing) this.renderer.render(this.mockEngine);
    }

    setVoiceEnabled(flag) {
      this.voiceEnabled = Boolean(flag);
      if (!this.voiceEnabled) {
        if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
      } else if (this.playing) {
        // 開啟重播旁述時，立即補播當前最近一條旁述，給玩家即時反饋
        const idx = this._findEventIndexAt(this.currentTime + 0.15);
        if (idx >= 0) {
          this._lastSpokenIdx = idx;
          this._speakEvent(this.events[idx]);
        }
      }
      return this.voiceEnabled;
    }

    isVoiceEnabled() {
      return this.voiceEnabled;
    }

    _findEventIndexAt(t) {
      let found = -1;
      for (let i = 0; i < this.events.length; i++) {
        if (this.events[i].t <= t) found = i;
        else break;
      }
      return found;
    }

    _speakEvent(ev) {
      if (!ev || !ev.msg || !this.voiceEnabled) return;
      const frac = Math.max(0, Math.min(1, (ev.t - this.startTime) / Math.max(0.1, this.endTime - this.startTime)));
      const inferredExc = Math.min(1, 0.38 + frac * 0.62);
      const isKey = /閘門|開閘|最後直路|最後兩百米|影相|過終點|冠軍/.test(ev.msg);
      const meta = {
        priority: ev.priority ?? (isKey ? 3 : 2),
        excitement: ev.excitement ?? inferredExc
      };
      this.onCommentaryEvent(ev.msg, meta);
    }

    seekFraction(frac01) {
      const f = Math.max(0, Math.min(1, frac01));
      this.currentTime = this.startTime + f * Math.max(0.01, this.endTime - this.startTime);
      if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
      this._lastSpokenIdx = this._findEventIndexAt(this.currentTime - 0.05);
      this._applyFrameAt(this.currentTime);
      this.renderer.snapCamera();
      this.renderer.render(this.mockEngine);
      this._notifyUI();
    }

    jumpToStart() {
      this.currentTime = this.startTime;
      if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
      this._lastSpokenIdx = -1;
      this.mockEngine.particles = [];
      this._applyFrameAt(this.currentTime);
      this.renderer.snapCamera();
      this.renderer.render(this.mockEngine);
      this._notifyUI();
    }

    jumpToStraight() {
      this.currentTime = this.straightJumpTime;
      if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
      // 定位至直路前一個事件索引，讓跳到直路時馬上自動播報「轉入最後直路啦！」
      this._lastSpokenIdx = this._findEventIndexAt(this.currentTime - 0.6);
      this.mockEngine.particles = [];
      this._applyFrameAt(this.currentTime);
      this.renderer.snapCamera();
      this.renderer.render(this.mockEngine);
      this._notifyUI();
      if (!this.playing) this.play();
    }

    play() {
      if (this.playing) return;
      if (this.currentTime >= this.endTime - 0.05) {
        this.currentTime = this.startTime;
        this._lastSpokenIdx = -1;
      }
      this.playing = true;
      this.lastRealTs = performance.now();
      this._checkAndTriggerCommentary();
      this.rafId = requestAnimationFrame((ts) => this._loop(ts));
      this._notifyUI();
    }

    pause() {
      this.playing = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
      this._notifyUI();
    }

    togglePlay() {
      if (this.playing) this.pause();
      else this.play();
    }

    destroy() {
      this.pause();
    }

    _checkAndTriggerCommentary() {
      const idx = this._findEventIndexAt(this.currentTime + 0.15);
      if (idx > this._lastSpokenIdx) {
        this._lastSpokenIdx = idx;
        this._speakEvent(this.events[idx]);
      }
    }

    _loop(ts) {
      if (!this.playing) return;
      const dtReal = Math.min(0.05, (ts - this.lastRealTs) / 1000);
      this.lastRealTs = ts;
      this.elapsedReal += dtReal;

      // 推進重播時間軸
      this.currentTime += dtReal * TIME_SCALE * this.speed;
      if (this.currentTime >= this.endTime) {
        this.currentTime = this.endTime;
        this._applyFrameAt(this.currentTime);
        this._checkAndTriggerCommentary();
        this.renderer.render(this.mockEngine);
        // 播畢時保留最後一句「過終點奪冠！」繼續講完，不要強行切斷！
        this.playing = false;
        if (this.rafId) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        this._notifyUI();
        return;
      }

      this._applyFrameAt(this.currentTime);
      this._checkAndTriggerCommentary();
      this._updateReplayParticles(dtReal * this.speed);
      this.renderer.render(this.mockEngine);
      this._notifyUI();

      this.rafId = requestAnimationFrame((nextTs) => this._loop(nextTs));
    }

    // 在兩個相鄰錄製關鍵影格之間進行 60fps 平滑線性插值
    _applyFrameAt(t) {
      if (this.frames.length === 0) return;

      let idx = 0;
      // 二分搜尋定位相鄰影格
      let lo = 0;
      let hi = this.frames.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (this.frames[mid].t <= t) lo = mid;
        else hi = mid;
      }
      idx = lo;

      const fA = this.frames[idx];
      const fB = this.frames[Math.min(this.frames.length - 1, idx + 1)];
      const span = Math.max(0.0001, fB.t - fA.t);
      const alpha = Math.max(0, Math.min(1, (t - fA.t) / span));

      this.mockEngine.raceClockSec = t;
      this.mockEngine.elapsedReal = this.elapsedReal;
      this.mockEngine.phase = fA.phase === 'photo_slowmo' ? 'photo_slowmo' : 'running';

      for (let i = 0; i < this.mockEngine.runners.length; i++) {
        const runner = this.mockEngine.runners[i];
        const a = fA.runners.find(r => r.n === runner.horse.number);
        const b = fB.runners.find(r => r.n === runner.horse.number);
        if (!a || !b) continue;
        runner.x = a.x + (b.x - a.x) * alpha;
        runner.lane = a.l + (b.l - a.l) * alpha;
        runner.speed = a.s + (b.s - a.s) * alpha;
        runner.stridePhase = a.sp + (b.sp - a.sp) * alpha;
        runner.whipBoostTimer = a.wb + (b.wb - a.wb) * alpha;
        runner.whipAnimTimer = a.wa + (b.wa - a.wa) * alpha;
        const discrete = alpha >= 1 ? b : a;
        runner.isDrafting = Boolean(discrete.d);
        runner.isBoxed = Boolean(discrete.b);
        runner.finishTime = Number.isFinite(b.ft) ? b.ft : Number.isFinite(a.ft) ? a.ft : null;
        runner.finished = runner.finishTime !== null ? t >= runner.finishTime : Boolean(discrete.f);
        if (Number.isFinite(a.st) && Number.isFinite(b.st)) {
          runner.stamina = a.st + (b.st - a.st) * alpha;
          runner.maxStamina = a.ms + (b.ms - a.ms) * alpha;
        }
      }

      const sorted = this.mockEngine.getSortedRunners();
      sorted.forEach((r, rankIdx) => { r.rank = rankIdx + 1; });
    }

    _updateReplayParticles(dt) {
      const isDirt = this.race.venue.surface === 'dirt';
      for (const r of this.mockEngine.runners) {
        if (Math.random() < 0.25 * (r.speed / 16)) {
          this.mockEngine.particles.push({
            x: r.x - 1.2,
            lane: r.lane + (Math.random() - 0.5) * 0.24,
            vx: -r.speed * 0.25,
            vy: -10,
            life: 0.35,
            maxLife: 0.35,
            size: 2.5 + Math.random() * 2,
            color: isDirt ? '#b4834b' : '#2d6a3e'
          });
        }
      }
      for (let i = this.mockEngine.particles.length - 1; i >= 0; i--) {
        const p = this.mockEngine.particles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        if (p.life <= 0) this.mockEngine.particles.splice(i, 1);
      }
    }

    getCurrentCommentary() {
      let msg = `🎬 第 ${this.race.raceNumber} 場「${this.race.name}」賽事重播中...`;
      for (const ev of this.events) {
        if (ev.t <= this.currentTime + 0.15) msg = ev.msg;
        else break;
      }
      return msg;
    }

    _notifyUI() {
      const frac = (this.currentTime - this.startTime) / Math.max(0.01, this.endTime - this.startTime);
      this.onUpdateUI({
        playing: this.playing,
        currentTime: this.currentTime,
        endTime: this.endTime,
        fraction: Math.max(0, Math.min(1, frac)),
        commentary: this.getCurrentCommentary(),
        sorted: this.mockEngine.getSortedRunners()
      });
    }
  }

  return { ReplayController };
})();
