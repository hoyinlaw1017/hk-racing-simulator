// ============================================================
// 香江駿馬 - 實時賽事物理與 AI / 騎師操控引擎 (engine.js)
// ============================================================

const HKRaceEngine = (() => {
  const NUM_LANES = 7; // 0 = 最內欄 (慳位), 6 = 最外疊
  const TIME_SCALE = 2.45; // 模擬倍速 (讓 1200m 約 29 秒完成，節奏緊湊刺激)
  const HORSE_LENGTH_M = 2.45; // 1 個馬位約 2.45 米
  const HORSE_SPEED_LIMIT = 19.7; // m/s; provisional calibration, not a biological absolute
  const LANE_CLEARANCE = 0.48; // renderer lane units; gate spacing is at least 0.50
  const LANE_WIDTH_M = 1.0; // approximate physical lane width, not a surveyed track
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const FIXED_DT = 1 / 60; // 固定 60Hz 物理步長，確保多裝置以相同種子運算 100% 結果完全一致！

  // 高品質 32-bit 確定性偽隨機數生成器 (Mulberry32)
  function createSeededRng(seed) {
    let a = (seed >>> 0) || 1337;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class RaceEngine {
    constructor(race, options = {}) {
      this.race = race;
      this.mode = options.mode || 'betting'; // 'jockey' | 'betting'
      this.seed = typeof options.seed === 'number' ? (options.seed >>> 0) : Math.floor(Math.random() * 0x7fffffff);
      this._rng = createSeededRng(this.seed);
      this._stepAccum = 0;
      this._clockSyncMult = 1.0; // 聯機確定性同步微調倍速 (0.92 ~ 1.08)
      this.localPlayerId = options.localPlayerId || 'local';
      this.playerHorseNum = options.playerHorseNum || null;
      this.betHorseNums = new Set(options.betHorseNums || []);
      // 聯機公眾下注模式全員投注名單 [{ name, horseNums }]，供廣東話旁述公平點名所有玩家心水馬！
      this.roomBettors = Array.isArray(options.roomBettors) ? options.roomBettors : [];
      this.onCommentary = options.onCommentary || (() => {});
      this.onFinish = options.onFinish || (() => {});
      this.onGateEvent = options.onGateEvent || (() => {});
      this.onWhipFeedback = options.onWhipFeedback || (() => {});
      this.onRemoteFeedback = options.onRemoteFeedback || (() => {});

      // 多人聯機騎師控制器表 (單人模式時自動建立 local 單一控制器，支援搞怪載具 horse | moto | f1 及外隊策騎模式 invited | buyout)
      const defaultVehicle = (options.vehicleType === 'moto' || options.vehicleType === 'f1') ? options.vehicleType : 'horse';
      const defaultOverseasMode = options.overseasMode || null;
      const humanList = Array.isArray(options.humanPlayers) && options.humanPlayers.length > 0
        ? options.humanPlayers.map(hp => ({
            ...hp,
            vehicle: (hp.vehicle === 'moto' || hp.vehicle === 'f1') ? hp.vehicle : 'horse',
            overseasMode: hp.overseasMode || null
          }))
        : (this.mode === 'jockey' && this.playerHorseNum
          ? [{ id: this.localPlayerId, name: '你', horseNum: this.playerHorseNum, vehicle: defaultVehicle, overseasMode: defaultOverseasMode }]
          : []);
      this.humanPlayers = humanList;
      this.controllers = {};
      humanList.forEach(hp => {
        this.controllers[hp.id] = {
          id: hp.id,
          name: hp.name || '騎師',
          horseNum: hp.horseNum,
          vehicle: hp.vehicle || 'horse',
          overseasMode: hp.overseasMode || null,
          input: { up: false, down: false, hold: false, urge: false },
          whipCooldown: 0,
          whipsUsed: 0,
          maxWhips: 12,
          gatePressed: false,
          gateQuality: null,
          stats: {
            gateGrade: '普通',
            perfectWhips: 0,
            totalWhips: 0,
            draftSeconds: 0,
            boxedSeconds: 0,
            innerRailSeconds: 0
          }
        };
      });
      if (!this.playerHorseNum && this.controllers[this.localPlayerId]) {
        this.playerHorseNum = this.controllers[this.localPlayerId].horseNum;
      }

      this.phase = 'countdown'; // countdown | gate_window | running | photo_slowmo | finished
      this.countdownTimer = 3.0;
      this.lastCountdownSec = 4;
      this.gateOpenTime = 0;
      this.gateWindowDuration = 0.60;

      this.elapsedReal = 0;      // 真實經過秒數
      this.raceClockSec = 0;     // 模擬賽事顯示秒數 (真實馬賽時間感)
      this.playbackSpeed = 1.0;  // 觀賽倍速 (僅限公眾下注模式)
      this.cameraTargetNum = this.playerHorseNum; // 鏡頭跟隨馬匹 (null = 領先馬)

      // 本機玩家輸入與節奏相容參考
      const localCtrl = this.controllers[this.localPlayerId];
      this.input = localCtrl ? localCtrl.input : { up: false, down: false, hold: false, urge: false };
      this.rhythmPhase = 0;
      this.rhythmValue = 0.5;
      this.whipCooldown = 0;
      this.whipsUsed = 0;
      this.maxWhips = 12;
      this.jockeyStats = localCtrl ? localCtrl.stats : {
        gateGrade: '普通', perfectWhips: 0, totalWhips: 0, draftSeconds: 0, boxedSeconds: 0, innerRailSeconds: 0
      };

      // 評述進度標記
      this.milestones = {
        early: false,
        halfway: false,
        bend: false,
        straight: false,
        final200: false,
        photo: false,
        boxedWarnTimer: 0
      };

      this.isPhotoFinish = false;
      this.photoSnapshotTaken = false;
      this.finishOrder = [];
      this._winnerCrossing = null;
      this.particles = [];

      // 賽事重播關鍵影格錄製 (約 12.5 fps 採樣，重播時 60fps 線性插值)
      this.replayFrames = [];
      this.replayEvents = [];
      this._replaySampleAccum = 0;

      this._initRunners();
    }

    _rand(min, max) {
      return this._rng() * (max - min) + min;
    }

    // 供聯機客端依房主時間軸作極微細速度對齊，全程流暢無跳格 (支援倒數階段被分頁節流時自動開閘追上!)
    syncRemoteClock(hostRaceClockSec) {
      if (this.phase === 'finished') return;
      if (this.phase === 'countdown') {
        if (hostRaceClockSec > 0.35) {
          this.countdownTimer = 0;
          this._openGates();
        } else {
          return;
        }
      }
      const diff = hostRaceClockSec - this.raceClockSec;
      if (diff > 2.0) {
        // 若客端分頁曾休眠落後超過 2 秒，快速補算固定步長追上進度
        let guard = 360;
        while (this.raceClockSec < hostRaceClockSec - 0.15 && this.phase !== 'finished' && guard-- > 0) {
          this._stepFixed(FIXED_DT);
        }
        this._clockSyncMult = 1.0;
      } else if (Math.abs(diff) > 0.2) {
        this._clockSyncMult = Math.max(0.92, Math.min(1.08, 1 + diff * 0.12));
      } else {
        this._clockSyncMult = 1.0;
      }
    }

    _emitCommentary(rawMsg, meta = {}) {
      const localMsg = (typeof HKCommentary !== 'undefined' && typeof HKCommentary.resolveForViewer === 'function')
        ? HKCommentary.resolveForViewer(rawMsg, this.localPlayerId)
        : rawMsg;
      if (this.replayEvents) {
        this.replayEvents.push({
          t: Math.round(this.raceClockSec * 100) / 100,
          msg: localMsg,
          priority: meta.priority ?? 2,
          excitement: meta.excitement ?? 0.5
        });
      }
      this.onCommentary(localMsg, { ...meta, rawMsg });
    }

    _recordReplayFrame(force = false) {
      if (!force && this._replaySampleAccum < 0.10) return;
      this._replaySampleAccum = 0;
      const frame = {
        t: this.raceClockSec,
        phase: this.phase,
        runners: this.runners.map(r => ({
          n: r.horse.number,
          x: r.x,
          l: r.lane,
          s: r.speed,
          sp: r.stridePhase,
          st: r.stamina,
          ms: r.maxStamina,
          ft: r.finishTime,
          wb: r.whipBoostTimer,
          wa: r.whipAnimTimer,
          d: r.isDrafting ? 1 : 0,
          b: r.isBoxed ? 1 : 0,
          f: r.finished ? 1 : 0
        }))
      };
      const last = this.replayFrames[this.replayFrames.length - 1];
      if (last && last.t === frame.t) this.replayFrames[this.replayFrames.length - 1] = frame;
      else this.replayFrames.push(frame);
    }

    _initRunners() {
      const dist = this.race.distance;
      const going = this.race.going;
      const numHorses = this.race.horses.length;

      this.runners = this.race.horses.map((horse) => {
        const humanMatch = this.mode === 'jockey'
          ? this.humanPlayers.find(hp => hp.horseNum === horse.number)
          : null;
        const isPlayer = Boolean(humanMatch && humanMatch.id === this.localPlayerId);
        const vehicle = (humanMatch && (humanMatch.vehicle === 'moto' || humanMatch.vehicle === 'f1'))
          ? humanMatch.vehicle
          : 'horse';
        // 檔位對應初始跑道 (內檔靠 0 欄，外檔靠外疊)
        const startLane = ((horse.draw - 1) / Math.max(1, numHorses - 1)) * (NUM_LANES - 1.4) + 0.2;

        // 計算馬匹最高基準速度 (與賽前四維參數及沙圈狀態高度一致！)
        const weightPenalty = (horse.weight - 122) * 0.015;
        const paddockSpdMult = (horse.paddock && typeof horse.paddock.speedMult === 'number')
          ? horse.paddock.speedMult
          : (1 + ((horse.paddock && horse.paddock.bonus) || 0) * 0.003);
        const paddockStamMult = (horse.paddock && typeof horse.paddock.stamMult === 'number')
          ? horse.paddock.stamMult
          : (1 + ((horse.paddock && horse.paddock.bonus) || 0) * 0.025);

        const baseTopSpeed =
          15.50 +
          (horse.stats.speed - 60) * 0.044 +
          (horse.jockey.skill - 80) * 0.011 -
          weightPenalty;

        // 外隊馬匹採用隱藏香港場地適性 (刺客黑馬爆發 vs 水土不服到此一遊)；本地馬沿用透明場地/掛牌適性
        const trackAdaptSpeedMult = horse.isOverseas
          ? (typeof horse.overseasFit === 'number' ? horse.overseasFit : 1.0)
          : (horse.surfaceFit * horse.goingFit);
        const trackAdaptStamMult = horse.isOverseas
          ? (typeof horse.overseasStamMult === 'number' ? horse.overseasStamMult : 1.0)
          : 1.0;

        let maxSpeed = baseTopSpeed * going.speedMod * trackAdaptSpeedMult * paddockSpdMult;
        // 體力上限 & 耐力消耗效率 (耐力 90 分真正具備持久鐵肺，與耐力 65 分有顯著差別！)
        let maxStamina = (82 + (horse.stats.stamina - 60) * 1.45) * going.staminaMod * paddockStamMult * trackAdaptStamMult;
        let stamEff = Math.max(0.76, Math.min(1.18, 1.14 - ((horse.stats.stamina - 60) / 38) * 0.34));
        // 加速度與爆發力
        let accelPower = 0.85 + (horse.stats.accel - 60) * 0.016;
        // 臨場正常浮動 (±2%) + 11% 真實爆冷火花 (讓大熱與大勇馬表現可靠，同時保留真實賽馬爆冷魅力！)
        const upsetSpark = this._rng() < 0.11 ? (this._rng() < 0.60 ? 0.032 : -0.020) : 0.0;
        let raceDayForm = this._rand(0.980, 1.020) + upsetSpark;

        // 搞怪娛樂模式載具物理覆寫 (電單車 ~92-125 km/h、F1 跑車 ~125-180 km/h，純娛樂不設任何獎金！)
        if (vehicle === 'moto') {
          maxSpeed = 25.4;
          maxStamina = 180;
          stamEff = 0.72;
          accelPower = 2.6;
          raceDayForm = 1.0;
        } else if (vehicle === 'f1') {
          maxSpeed = 33.8;
          maxStamina = 240;
          stamEff = 0.60;
          accelPower = 3.8;
          raceDayForm = 1.0;
        }

        return {
          horse,
          isPlayer,
          vehicle,
          humanPlayerId: humanMatch ? humanMatch.id : null,
          humanPlayerName: humanMatch ? humanMatch.name : null,
          isBacked: this.betHorseNums.has(horse.number),
          x: 0,                     // 已跑距離 (米)
          lane: startLane,          // 當前跑道線 (0 = 內欄, 6 = 外疊)
          targetLane: startLane,
          speed: 0,                 // 當前速度 (m/s)
          maxSpeed: maxSpeed * raceDayForm,
          stamina: maxStamina,
          maxStamina,
          stamEff,
          accelPower,
          stridePhase: this._rng() * Math.PI * 2,
          whipBoostTimer: 0,
          whipAnimTimer: 0,
          whipPower: 0,
          isDrafting: false,
          isBoxed: false,
          isFatigued: false,
          finished: false,
          finishTime: null,
          finishSpeed: null,
          distanceTravelled: 0,
          rank: horse.draw,
          // AI 決策計時器 (使用確定性種子 RNG)
          aiLaneTimer: this._rand(0.6, 1.6),
          aiWhipTimer: this._rand(1.0, 2.2),
          aiTargetEffort: horse.style.earlyTarget,
          // 決定這匹馬在最後衝刺區何時發力 (按途程 30% 比例縮放，確保 1000m–2400m 中置／後上充裕空間加速！)
          aiKickDist: Math.round(Math.max(270, Math.min(680, dist * 0.30)) * (
            horse.style.id === 'closer' ? this._rand(0.98, 1.12)
            : horse.style.id === 'midfield' ? this._rand(0.95, 1.07)
            : this._rand(0.88, 0.98)
          ))
        };
      });
    }

    // 設定遠端聯機玩家操控輸入
    setRemoteInput(playerId, inputObj) {
      const ctrl = this.controllers[playerId];
      if (!ctrl || !inputObj) return;
      ctrl.input.up = Boolean(inputObj.up);
      ctrl.input.down = Boolean(inputObj.down);
      ctrl.input.hold = Boolean(inputObj.hold);
      ctrl.input.urge = Boolean(inputObj.urge);
    }

    // 輸出精簡即時賽事快照 (供房主以 ~18Hz 廣播給所有聯機成員)
    exportLiveSnapshot() {
      const ctrls = {};
      Object.keys(this.controllers).forEach(pid => {
        const c = this.controllers[pid];
        ctrls[pid] = { wc: c.whipCooldown, wu: c.whipsUsed, mw: c.maxWhips };
      });
      return {
        ph: this.phase,
        cd: Math.round(this.countdownTimer * 100) / 100,
        t: Math.round(this.raceClockSec * 100) / 100,
        er: Math.round(this.elapsedReal * 100) / 100,
        rp: Math.round(this.rhythmPhase * 100) / 100,
        rv: Math.round(this.rhythmValue * 1000) / 1000,
        pf: this.isPhotoFinish ? 1 : 0,
        ctrls,
        r: this.runners.map(r => [
          r.horse.number,
          Math.round(r.x * 100) / 100,
          Math.round(r.lane * 100) / 100,
          Math.round(r.speed * 100) / 100,
          Math.round(r.stridePhase * 100) / 100,
          Math.round(r.stamina * 10) / 10,
          Math.round(r.maxStamina * 10) / 10,
          Math.round(r.whipBoostTimer * 100) / 100,
          Math.round(r.whipAnimTimer * 100) / 100,
          (r.isDrafting ? 1 : 0) | (r.isBoxed ? 2 : 0) | (r.isFatigued ? 4 : 0) | (r.finished ? 8 : 0)
        ])
      };
    }

    // 玩家輸入：出閘 / 打鞭 (支援單人或聯機多位騎師 playerId)
    triggerAction(playerId = this.localPlayerId) {
      if (this.mode !== 'jockey') return null;
      const ctrl = this.controllers[playerId];
      if (!ctrl) return null;
      const runner = this.runners.find(r => r.humanPlayerId === playerId);
      if (!runner || runner.finished) return null;
      const isLocal = playerId === this.localPlayerId;

      const emitFeedback = (category, ev) => {
        if (isLocal) {
          if (category === 'gate') this.onGateEvent(ev);
          else this.onWhipFeedback(ev);
        } else {
          this.onRemoteFeedback(playerId, category, ev);
        }
        return { category, ...ev };
      };

      // 1. 倒數搶閘 (太早按)
      if (this.phase === 'countdown') {
        if (this.countdownTimer < 0.7 && !ctrl.gatePressed) {
          ctrl.gatePressed = true;
          ctrl.gateQuality = 'early';
          ctrl.stats.gateGrade = '搶閘受阻';
          if (isLocal) HKSound.playClick();
          return emitFeedback('gate', { type: 'early', text: '⚠️ 過早搶閘！出閘微受阻' });
        }
        return null;
      }

      // 2. 開閘瞬間反應視窗
      if (this.phase === 'gate_window' && !ctrl.gatePressed) {
        ctrl.gatePressed = true;
        const reaction = this.elapsedReal - this.gateOpenTime;
        const isMoto = runner.vehicle === 'moto';
        const isF1 = runner.vehicle === 'f1';
        if (isMoto || isF1) {
          ctrl.gateQuality = 'perfect';
          ctrl.stats.gateGrade = isF1 ? 'F1 彈射起步 (S)' : '重機彈離合 (S)';
          runner.speed = Math.max(runner.speed, isF1 ? 21.0 : 15.5);
          runner.whipBoostTimer = 1.15;
          runner.whipPower = isF1 ? 1.24 : 1.18;
          if (isLocal && typeof HKSound.playEngineRev === 'function') HKSound.playEngineRev(runner.vehicle);
          this._spawnBoostParticles(runner, true);
          return emitFeedback('gate', {
            type: 'perfect',
            text: isF1 ? '🏎️ 五燈熄滅彈射起步！轟鳴衝出！' : '🏍️ 彈離合器燒胎彈出！'
          });
        }
        if (reaction <= 0.24) {
          ctrl.gateQuality = 'perfect';
          ctrl.stats.gateGrade = '神速出閘 (S)';
          runner.speed = Math.max(runner.speed, 4.8);
          runner.whipBoostTimer = 0.9;
          runner.whipPower = 1.045;
          if (isLocal) {
            HKSound.playWhip(true);
            // 多人聯機時不將個人出閘評述廣播成「你」，只於單人模式播報
            if (this.humanPlayers.length <= 1) {
              this._emitCommentary(HKData.COMMENTARY.playerPerfectGate(runner.horse), { priority: 2, excitement: 0.5 });
            }
          }
          return emitFeedback('gate', { type: 'perfect', text: '⚡ 神速出閘！完美反應！' });
        } else {
          ctrl.gateQuality = 'good';
          ctrl.stats.gateGrade = '穩健出閘 (A)';
          runner.speed = Math.max(runner.speed, 3.8);
          if (isLocal) HKSound.playClick();
          return emitFeedback('gate', { type: 'good', text: '👍 穩健出閘！' });
        }
      }

      // 3. 比賽途中：節奏打鞭衝刺 (進入最後 200 米解鎖「車輪鞭」：無須管節奏條，按 Space 即 100% 完美加速，且不受 12 鞭上限限制，更利後上／中置馬爆發！)
      if (this.phase === 'running' || this.phase === 'photo_slowmo') {
        if (ctrl.whipCooldown > 0) return null;
        const remaining = this.race.distance - runner.x;
        const inWheelWhipZone = remaining <= 200 && remaining > 0;
        const whipEff = runner.stamEff || 1.0;

        // 搞怪載具專屬：電單車氮氣噴射 / F1 DRS+ERS 渦輪全開 (毋須睇節奏條，隨時加速狂飆！)
        if (runner.vehicle === 'moto' || runner.vehicle === 'f1') {
          if (runner.stamina < 4) {
            return emitFeedback('whip', {
              type: 'tired',
              text: runner.vehicle === 'f1' ? '🔋 ERS 電量耗盡，略收油回充！' : '⛽ 油箱見底，略收油滑行！'
            });
          }
          const isF1 = runner.vehicle === 'f1';
          ctrl.stats.totalWhips++;
          ctrl.stats.perfectWhips++;
          ctrl.whipCooldown = inWheelWhipZone ? (isF1 ? 0.18 : 0.20) : (isF1 ? 0.30 : 0.35);
          if (isLocal) this.whipCooldown = ctrl.whipCooldown;
          runner.whipAnimTimer = 0.28;
          runner.whipBoostTimer = 1.05;
          runner.whipPower = isF1 ? (inWheelWhipZone ? 1.38 : 1.30) : (inWheelWhipZone ? 1.28 : 1.22);
          runner.stamina = Math.max(0, runner.stamina - (isF1 ? 3.2 : 2.8));
          if (isLocal && typeof HKSound.playEngineRev === 'function') HKSound.playEngineRev(runner.vehicle);
          this._spawnBoostParticles(runner, true);
          return emitFeedback('whip', {
            type: 'perfect',
            text: isF1
              ? (inWheelWhipZone ? '🏎️🔥 最後200米 DRS+ERS 終極超頻！' : '🏎️⚡ DRS 開啟！ERS 渦輪全開！')
              : (inWheelWhipZone ? '🏍️🔥 最後200米 紅線全油門狂飆！' : '🏍️🔥 催盡油門！氮氣噴射！')
          });
        }

        if (inWheelWhipZone) {
          if (runner.stamina < 4) {
            return emitFeedback('whip', { type: 'tired', text: '馬匹體力耗盡，無法再催策！' });
          }
          ctrl.stats.totalWhips++;
          ctrl.stats.perfectWhips++;
          ctrl.whipCooldown = 0.48; // 保留車輪鞭玩法，限制可重複爆發
          if (isLocal) {
            this.whipCooldown = ctrl.whipCooldown;
          }
          runner.whipAnimTimer = 0.24;
          runner.whipBoostTimer = 0.95;
          const stId = runner.horse.style.id;
          // 後上／中置馬留夠體力於最後 200 米出車輪鞭，衝刺爆發最凌厲！
          runner.whipPower = stId === 'closer' ? 1.065
            : stId === 'midfield' ? 1.060
            : stId === 'stalker' ? 1.055
            : 1.05;
          runner.stamina = Math.max(0, runner.stamina - 3.0 * whipEff);
          if (isLocal) HKSound.playWhip(true);
          this._spawnBoostParticles(runner, true);
          return emitFeedback('whip', { type: 'perfect', text: '🔥 車輪鞭完美爆發！全力衝線！' });
        }

        if (ctrl.whipsUsed >= ctrl.maxWhips) {
          return emitFeedback('whip', { type: 'limit', text: '已達規例鞭數上限（最後200米可解鎖車輪鞭）！' });
        }
        if (runner.stamina < 8) {
          return emitFeedback('whip', { type: 'tired', text: '馬匹體力透支，無法加速！' });
        }

        ctrl.whipsUsed++;
        ctrl.stats.totalWhips++;
        ctrl.whipCooldown = 0.55;
        if (isLocal) {
          this.whipsUsed = ctrl.whipsUsed;
          this.whipCooldown = ctrl.whipCooldown;
        }
        runner.whipAnimTimer = 0.35;

        // 檢查節奏條是否命中黃金甜蜜區 (0.37 ~ 0.63)，鞭策耗力按馬匹耐力效率縮放
        const distFromCenter = Math.abs(this.rhythmValue - 0.5);
        if (distFromCenter <= 0.135) {
          ctrl.stats.perfectWhips++;
          runner.whipBoostTimer = 1.35;
          runner.whipPower = 1.065;
          runner.stamina = Math.max(0, runner.stamina - 3.4 * whipEff);
          if (isLocal) HKSound.playWhip(true);
          this._spawnBoostParticles(runner, true);
          return emitFeedback('whip', { type: 'perfect', text: '🔥 完美鞭策！步幅大開！' });
        } else if (distFromCenter <= 0.25) {
          runner.whipBoostTimer = 0.92;
          runner.whipPower = 1.04;
          runner.stamina = Math.max(0, runner.stamina - 5.4 * whipEff);
          if (isLocal) HKSound.playWhip(false);
          this._spawnBoostParticles(runner, false);
          return emitFeedback('whip', { type: 'good', text: '⚡ 有效催策！' });
        } else {
          runner.whipBoostTimer = 0.55;
          runner.whipPower = 1.025;
          runner.stamina = Math.max(0, runner.stamina - 8.5 * whipEff);
          if (isLocal) HKSound.playWhip(false);
          return emitFeedback('whip', { type: 'miss', text: '💦 節奏失準！體力消耗大增' });
        }
      }
      return null;
    }

    getPlayerRunner() {
      if (!this.playerHorseNum) return null;
      return this.runners.find(r => r.horse.number === this.playerHorseNum) || null;
    }

    setPlaybackSpeed(spd) {
      if (this.mode === 'betting') {
        this.playbackSpeed = spd;
      }
    }

    setCameraTarget(horseNum) {
      this.cameraTargetNum = horseNum;
    }

    // 主更新循環 (採用 60Hz 固定物理步長累加器，令 60Hz/120Hz 手機與電腦算出的賽果 100% 精準一致！)
    update(dtReal) {
      const clampedDt = Math.min(0.08, Math.max(0, dtReal)) * this._clockSyncMult;
      const rate = this.phase === 'countdown' ? 1 : this.phase === 'photo_slowmo' ? 0.35 : this.mode === 'betting' ? clamp(this.playbackSpeed, 0.25, 8) : 1;
      this._stepAccum += clampedDt * rate;
      let steps = 0;
      while (this._stepAccum >= FIXED_DT && steps < 48) {
        this._stepFixed(FIXED_DT);
        this._stepAccum -= FIXED_DT;
        steps++;
      }
    }

    _stepFixed(clampedDt) {
      this.elapsedReal += clampedDt;

      // 更新節奏打鞭條及所有聯機騎師冷卻時間
      this.rhythmPhase += clampedDt * 4.4;
      this.rhythmValue = (Math.sin(this.rhythmPhase) + 1) * 0.5;
      Object.values(this.controllers).forEach(c => {
        if (c.whipCooldown > 0) c.whipCooldown = Math.max(0, c.whipCooldown - clampedDt);
      });
      const localC = this.controllers[this.localPlayerId];
      if (localC) {
        this.whipCooldown = localC.whipCooldown;
        this.whipsUsed = localC.whipsUsed;
      }

      // 1. 倒數開閘階段
      if (this.phase === 'countdown') {
        this.countdownTimer -= clampedDt;
        const sec = Math.ceil(this.countdownTimer);
        if (sec < this.lastCountdownSec && sec > 0) {
          this.lastCountdownSec = sec;
          HKSound.playCountdown(false);
        }
        if (this.countdownTimer <= 0) {
          this._openGates();
        }
        return;
      }

      if (this.phase === 'finished') {
        this._updateParticles(clampedDt);
        return;
      }

      // 檢查所有人類騎師是否錯過出閘反應視窗
      if (this.phase === 'gate_window') {
        if (this.elapsedReal - this.gateOpenTime > this.gateWindowDuration) {
          this.phase = 'running';
          if (this.mode === 'jockey') {
            Object.values(this.controllers).forEach(ctrl => {
              if (!ctrl.gatePressed) {
                ctrl.gateQuality = 'slow';
                ctrl.stats.gateGrade = '略為漏閘 (C)';
                if (ctrl.id === this.localPlayerId) {
                  const p = this.getPlayerRunner();
                  this.onGateEvent({ type: 'slow', text: '😬 略為漏閘！快推騎追趕' });
                  if (p && this.humanPlayers.length <= 1) {
                    this._emitCommentary(HKData.COMMENTARY.playerSlowGate(p.horse), { priority: 2, excitement: 0.4 });
                  }
                } else {
                  this.onRemoteFeedback(ctrl.id, 'gate', { type: 'slow', text: '😬 略為漏閘！快推騎追趕' });
                }
              }
            });
          }
        }
      }

      // Playback changes the number of fixed steps, never their physical duration.
      const simDt = clampedDt * TIME_SCALE;
      this.raceClockSec += simDt;

      // 判斷彎道與馬場圈長 (與 renderer.js 真實馬場環形小地圖 100% 同步！)
      const dist = this.race.distance;
      const venue = this.race.venue;
      const straightLen = venue.straightLength;
      const isHV = venue.id === 'hv_turf';
      const isStraightCourse = venue.id === 'st_turf' && dist === 1000;
      const lapLen = isHV ? 1450 : 1900;
      const homeBendLen = isHV ? 388 : 470;
      const backStraightLen = isHV ? 360 : 500;

      // 先取得目前領先群位置供 AI 戰術跑法控速參考 (確保後上馬真留後、放頭馬真領放！)
      const packSorted = this.getSortedRunners();
      const packInfo = {
        leadX: packSorted[0] ? packSorted[0].x : 0,
        secondX: packSorted[1] ? packSorted[1].x : 0,
        total: this.runners.length,
        hasFront: this.runners.some(x => x.horse.style.id === 'front')
      };

      // 更新每一匹馬的狀態
      const maxPostFinishX = dist + 48;
      const before = new Map(this.runners.map(r => [r, {x:r.x, lane:r.lane, speed:r.speed, finished:r.finished}]));
      const resolved = new Set();
      const updateOrder = [...this.runners].sort((a,b) => before.get(b).x - before.get(a).x || a.horse.number - b.horse.number);
      for (const r of updateOrder) {
        if (r.finished) {
          // 過終點後自然減速收韁於終點後收韁區，平順等候其餘人類騎師衝線！
          r.speed = Math.max(2.5, r.speed * (1 - clampedDt * 1.9));
          r.x = Math.min(maxPostFinishX, r.x + r.speed * simDt * 0.65);
          r.stridePhase += r.speed * clampedDt * 0.85;
          continue;
        }

        const remaining = dist - r.x;
        const progress = r.x / dist;
        const modRem = ((remaining % lapLen) + lapLen) % lapLen;
        const inBend = !isStraightCourse && remaining > 0 && (
          (modRem > straightLen && modRem < straightLen + homeBendLen) ||
          (modRem > straightLen + homeBendLen + backStraightLen)
        );

        // 偵測遮擋 (Drafting) 與 前方受阻 (Boxed-in)
        let traffic = this._checkTraffic(r, before);
        r.isDrafting = traffic.drafting;
        r.isBoxed = traffic.boxed;

        const kickZone = Math.round(Math.max(270, Math.min(680, dist * 0.30)));
        const inStraightKickZone = remaining <= kickZone + 30;

        // 玩家操控 (支援單人或聯機多位人類騎師) vs AI 操控
        let effort = 0.90;
        const humanCtrl = r.humanPlayerId ? this.controllers[r.humanPlayerId] : null;
        if (humanCtrl) {
          const inp = humanCtrl.input;
          const isVehicle = r.vehicle === 'moto' || r.vehicle === 'f1';
          const laneSpeed = r.vehicle === 'f1' ? 3.60 : r.vehicle === 'moto' ? 3.25 : 2.65;
          if (inp.up) r.lane = Math.max(0.15, r.lane - laneSpeed * clampedDt);
          if (inp.down) r.lane = Math.min(NUM_LANES - 0.85, r.lane + laneSpeed * clampedDt);
          r.targetLane = r.lane;

          // 玩家三段步速：搞怪載具支援慢駛(0.68)／巡航(0.92)／全油門(1.08)；正式賽馬依跑法解放直路後勁！
          const curStamPct = r.stamina / r.maxStamina;
          if (isVehicle) {
            if (inp.hold) effort = 0.68;
            else if (inp.urge) effort = 1.08;
            else effort = 0.92;
          } else if (inp.hold) {
            effort = 0.892;
          } else if (inp.urge) {
            if (inStraightKickZone && curStamPct > 0.22) {
              const stId = r.horse.style.id;
              effort = stId === 'closer' ? 1.058 : stId === 'midfield' ? 1.044 : stId === 'stalker' ? 1.032 : 1.022;
            } else {
              effort = 1.015;
            }
          } else {
            effort = 0.935;
          }

          if (r.isDrafting) humanCtrl.stats.draftSeconds += clampedDt;
          if (r.isBoxed) humanCtrl.stats.boxedSeconds += clampedDt;
          if (r.lane < 1.65) humanCtrl.stats.innerRailSeconds += clampedDt;

          if (r.isPlayer && r.isBoxed && this.milestones.boxedWarnTimer <= 0 && remaining < 600) {
            this.milestones.boxedWarnTimer = 5.5;
            if (this.humanPlayers.length <= 1) {
              this._emitCommentary(HKData.COMMENTARY.playerBoxed(), { priority: 2, excitement: 0.65 });
            }
          }
        } else {
          effort = this._updateAI(r, remaining, progress, inBend, clampedDt, traffic, packInfo);
        }

        // Reject a lateral move into occupied space; both proposed and prior
        // lanes are considered, with a stable front-to-back resolution order.
        const prior = before.get(r);
        if (r.vehicle === 'horse') {
          for (const other of this.runners) {
            const old = before.get(other);
            if (other === r || old.finished || other.vehicle !== 'horse') continue;
            const otherLane = resolved.has(other) ? other.lane : old.lane;
            if (Math.abs(old.x - prior.x) < HORSE_LENGTH_M + 0.8 &&
                Math.abs(otherLane - r.lane) < LANE_CLEARANCE &&
                Math.abs(otherLane - r.lane) < Math.abs(otherLane - prior.lane)) {
              r.lane = prior.lane;
              break;
            }
          }
          traffic = this._checkTraffic(r, before);
          r.isDrafting = traffic.drafting;
          r.isBoxed = traffic.boxed;
        }

        // 處理鞭策爆發
        let boostMult = 1.0;
        if (r.whipBoostTimer > 0) {
          r.whipBoostTimer = Math.max(0, r.whipBoostTimer - clampedDt);
          boostMult = r.whipPower;
        }
        if (r.whipAnimTimer > 0) {
          r.whipAnimTimer = Math.max(0, r.whipAnimTimer - clampedDt);
        }

        // Style determines tactical effort, not a stack of independent speed bonuses.
        // Curve geometry is an approximate centreline model; lane units map to metres.
        const turnRadius = homeBendLen / Math.PI;
        const isHorse = r.vehicle === 'horse';
        const curveRatio = inBend ? turnRadius / (turnRadius + r.lane * LANE_WIDTH_M) : 1;
        const effectiveEffort = clamp(effort, 0.70, isHorse ? 1.08 : 1.12);
        let drainRate;
        if (isHorse) {
          const highEffort = Math.max(0, (effectiveEffort - 0.84) / 0.24);
          drainRate = (0.20 + 1.02 * highEffort * highEffort +
            0.25 * Math.max(0, boostMult - 1) / 0.065) * r.stamEff;
          if (r.isDrafting) drainRate *= 0.78;
          // No net recovery at gallop: a hold conserves energy rather than generating it.
        } else {
          drainRate = effectiveEffort > 0.895 ? 1.2 * r.stamEff : -0.6;
        }
        r.stamina = clamp(r.stamina - drainRate * simDt, 0, r.maxStamina);
        const stamPct = r.stamina / r.maxStamina;
        r.isFatigued = stamPct < 0.20;
        const fatigueMult = isHorse
          ? (stamPct >= 0.35 ? 1 : 0.72 + 0.28 * Math.sqrt(stamPct / 0.35))
          : (stamPct >= 0.20 ? 1 : 0.86 + 0.14 * stamPct / 0.20);
        // Whip and reserve assist access to a bounded peak, rather than multiplying
        // several full speed bonuses. Keep entertainment vehicles exempt.
        const reserve = inStraightKickZone ? clamp((stamPct - 0.15) / 0.65, 0, 1) : 0;
        const reserveKick = isHorse ? 0.035 * reserve * clamp((r.horse.stats.accel - 60) / 38, 0, 1) : 0;
        const peak = isHorse ? Math.min(HORSE_SPEED_LIMIT, r.maxSpeed * 1.13) : Infinity;
        let targetSpeed = Math.min(peak, r.maxSpeed * (effectiveEffort + reserveKick + Math.max(0, boostMult - 1)) * fatigueMult);

        // 若正前方受阻 (塞車)，速度被前馬限制
        if (traffic.boxed && traffic.blockerSpeed < targetSpeed) {
          targetSpeed = Math.min(targetSpeed, Math.max(0, traffic.blockerSpeed * 0.985));
        }

        // Acceleration is expressed per simulated second. Physical speed and
        // centreline progress differ on a bend (and during a lateral move).
        const accelLimit = (isHorse ? 3.0 : 5.0) * r.accelPower;
        r.speed = Math.max(0, r.speed + clamp(targetSpeed - r.speed, -5.5 * simDt, accelLimit * simDt));
        if (isHorse) r.speed = Math.min(r.speed, HORSE_SPEED_LIMIT);
        const prevX = r.x;
        const travel = (prior.speed + r.speed) * 0.5 * simDt;
        const lateral = Math.abs(r.lane - prior.lane) * LANE_WIDTH_M;
        const forward = Math.sqrt(Math.max(0, travel * travel - lateral * lateral)) * (isHorse ? curveRatio : 1);
        let nextX = prevX + forward;
        if (isHorse) {
          for (const other of resolved) {
            if (other.finished || other.vehicle !== 'horse' || Math.abs(other.lane - r.lane) >= LANE_CLEARANCE) continue;
            if (before.get(other).x < prevX) continue;
            const clearance = Math.max(prevX, other.x - HORSE_LENGTH_M);
            if (nextX > clearance) {
              nextX = clearance;
              r.speed = Math.min(r.speed, (nextX - prevX) / simDt / Math.max(0.1, curveRatio));
              r.isBoxed = true;
            }
          }
        }
        r.x = nextX;
        r.distanceTravelled += Math.hypot((r.x - prevX) / (isHorse ? curveRatio : 1), lateral);
        r.stridePhase += r.speed * clampedDt * 1.45;
        resolved.add(r);

        // 揚起草皮/泥塵粒子
        if (Math.random() < 0.35 * (r.speed / 16)) {
          this.particles.push({
            x: r.x - 1.2,
            lane: r.lane + HKData.rand(-0.12, 0.12),
            vx: -r.speed * 0.25 + HKData.rand(-1, 1),
            vy: HKData.rand(-18, -5),
            life: HKData.rand(0.25, 0.5),
            maxLife: 0.5,
            size: HKData.rand(2, 4.5),
            color: this.race.venue.surface === 'dirt' ? '#b4834b' : '#2d6a3e'
          });
        }

        // 檢查是否衝過終點
        if (r.x >= dist && !r.finished) {
          r.finished = true;
          // 精確插值過終點時間
          const overshoot = r.x - dist;
          const frac = overshoot / Math.max(0.01, r.x - prevX);
          r.finishTime = this.raceClockSec - frac * simDt;
          r.finishSpeed = r.speed;
          this.finishOrder.push(r);
        }
      }

      // Store every runner's position at the earliest nose crossing, before
      // post-finish deceleration can corrupt margins. Same-tick ties use interpolation.
      if (!this._winnerCrossing && this.finishOrder.length) {
        const winner = [...this.finishOrder].sort((a,b) => a.finishTime - b.finishTime)[0];
        const alpha = clamp((winner.finishTime - (this.raceClockSec - simDt)) / simDt, 0, 1);
        this._winnerCrossing = new Map(this.runners.map(r => [r, Math.max(0, dist - lerp(before.get(r).x, r.x, alpha)) / HORSE_LENGTH_M]));
      }
      if (this.milestones.boxedWarnTimer > 0) {
        this.milestones.boxedWarnTimer -= clampedDt;
      }

      // 更新即時排名
      this._updateRankings();
      this._updateCommentaryAndEvents();
      this._updateParticles(clampedDt);

      // 錄製重播影格
      this._replaySampleAccum += simDt;
      this._recordReplayFrame(false);

      // 觀眾歡呼聲隨進度增強
      const leadProgress = Math.min(1, this.getLeader().x / dist);
      HKSound.setCrowdIntensity(leadProgress);

      // 檢查終點影相慢動作觸發
      const sorted = this.getSortedRunners();
      if (this.phase === 'running' && sorted.length >= 2) {
        const l1 = sorted[0];
        const l2 = sorted[1];
        const distLeft = dist - l1.x;
        if (distLeft < 34 && distLeft > 0 && (l1.x - l2.x) < 2.6 && !l1.finished) {
          this.phase = 'photo_slowmo';
          this.isPhotoFinish = true;
          if (!this.milestones.photo) {
            this.milestones.photo = true;
            const photoMsg = typeof HKCommentary !== 'undefined'
              ? HKCommentary.SCRIPTS.photoFinish(l1.horse, l2.horse)
              : HKData.COMMENTARY.photoFinish(l1.horse, l2.horse);
            this._emitCommentary(`📸 ${photoMsg}`, { priority: 3, excitement: 1.0 });
          }
        }
      }

      // Never fabricate finish times. Continue actual physics until every runner crosses.
      if (this.finishOrder.length === this.runners.length) {
        this._finalizeRace();
      } else if (this.finishOrder.length && this.phase === 'photo_slowmo') {
        this.phase = 'running';
      }
    }

    _openGates() {
      this.phase = this.mode === 'jockey' ? 'gate_window' : 'running';
      this.gateOpenTime = this.elapsedReal;
      HKSound.playGateBell();
      HKSound.startRaceAmbience(this.race.venue.surface === 'dirt');

      // 所有 AI 馬匹依出閘能力與跑法意圖彈出（放頭搶先彈出、後上從容留後）；人類騎師等待反應視窗
      for (const r of this.runners) {
        const hCtrl = r.humanPlayerId ? this.controllers[r.humanPlayerId] : null;
        if (hCtrl) {
          r.speed = r.vehicle !== 'horse' ? (hCtrl.gateQuality === 'early' ? 6.2 : 7.6) : (hCtrl.gateQuality === 'early' ? 1.5 : 2.4);
        } else {
          const stId = r.horse.style.id;
          const gateStyleMod = stId === 'front' ? 1.50
            : stId === 'stalker' ? 0.65
            : stId === 'midfield' ? -0.45
            : -1.35;
          const gateBurst = 7.4 + (r.horse.stats.gate - 60) * 0.075 + gateStyleMod + this._rand(-0.6, 0.8);
          r.speed = clamp(gateBurst * 0.36, 1.8, 4.2);
        }
      }

      const localC = this.controllers[this.localPlayerId];
      if (this.mode === 'jockey' && localC && !localC.gatePressed) {
        this.onGateEvent({ type: 'open', text: '🔔 閘門打開！立即按 [打鞭 / 空白鍵] 出閘！' });
      }

      const outSorted = [...this.runners].sort((a, b) => b.speed - a.speed);
      const isMpJockey = this.mode === 'jockey' && this.humanPlayers.length > 1;
      const gateMsg = typeof HKCommentary !== 'undefined'
        ? HKCommentary.SCRIPTS.gateOpen(
            outSorted[0].horse,
            outSorted[1].horse,
            isMpJockey && outSorted[0].humanPlayerId ? { id: outSorted[0].humanPlayerId, name: outSorted[0].humanPlayerName } : null,
            isMpJockey && outSorted[1].humanPlayerId ? { id: outSorted[1].humanPlayerId, name: outSorted[1].humanPlayerName } : null
          )
        : HKData.COMMENTARY.gateOpen(outSorted[0].horse);
      this._emitCommentary(`🔔 ${gateMsg}`, { priority: 3, excitement: 0.55 });
      this._recordReplayFrame(true);
    }

    _checkTraffic(runner, snapshot = null) {
      let drafting = false;
      let boxed = false;
      let blockerSpeed = 999;

      for (const other of this.runners) {
        if (other === runner || (snapshot ? snapshot.get(other).finished : other.finished)) continue;
        const old = snapshot && snapshot.get(other);
        const own = snapshot && snapshot.get(runner);
        const dx = (old ? old.x : other.x) - (own ? own.x : runner.x);
        const dl = Math.abs((old ? old.lane : other.lane) - runner.lane);

        // 前方 2.2m ~ 10.5m 內且同線附近 = 遮擋省力
        if (dx > 2.2 && dx < 10.5 && dl < 0.65) {
          drafting = true;
        }
        // 正前方 0.5m ~ 3.1m 內且跑道重疊 = 塞車受阻
        if (dx > 0.5 && dx < 3.1 && dl < 0.48) {
          boxed = true;
          if (other.speed < blockerSpeed) blockerSpeed = other.speed;
        }
      }
      return { drafting, boxed, blockerSpeed };
    }

    _updateAI(r, remaining, progress, inBend, dt, traffic, packInfo) {
      const style = r.horse.style;
      const stId = style.id;
      const dist = this.race.distance;
      const straightLen = this.race.venue.straightLength;
      const stamPct = r.stamina / r.maxStamina;

      // 1. 決定目標努力度 (戰術定位控速：嚴格確保放頭搶先領放、後上早中段留後蓄力，直路爆發追擊！)
      const kickZone = Math.round(Math.max(270, Math.min(680, dist * 0.30)));
      let targetEffort = style.midTarget;

      if (remaining <= r.aiKickDist) {
        // 最後直路衝刺階段：全面解除留力限制，發揮最強末段後勁！
        targetEffort = style.lateTarget;
        if (stamPct > 0.25 && remaining < kickZone * 0.75) {
          targetEffort += 0.022;
        }
        // AI 直路打鞭
        r.aiWhipTimer -= dt;
        if (r.aiWhipTimer <= 0 && stamPct > 0.16 && remaining < kickZone) {
          r.aiWhipTimer = this._rand(1.3, 2.3);
          r.whipAnimTimer = 0.35;
          r.whipBoostTimer = 0.78;
          r.whipPower = clamp(1.035 + (r.horse.jockey.whipSkill - 80) * 0.0015, 1.02, 1.065);
          r.stamina = Math.max(0, r.stamina - 3.0 * (r.stamEff || 1.0));
        }
      } else {
        targetEffort = progress < 0.30 ? style.earlyTarget : style.midTarget;
        const leadX = packInfo ? packInfo.leadX : r.x;
        const secondX = packInfo ? packInfo.secondX : r.x;
        const nTotal = packInfo ? packInfo.total : this.runners.length;
        const hasFront = packInfo ? packInfo.hasFront : true;
        const gap = leadX - r.x;
        const rankRatio = (r.rank - 1) / Math.max(1, nTotal - 1);
        const shortFactor = dist <= 1050 ? 0.62 : dist <= 1250 ? 0.78 : 1.0;

        if (stId === 'front') {
          if (r.rank > 2 || gap > 2.8) {
            targetEffort += Math.min(0.062, 0.028 + gap * 0.0045);
          } else if (r.rank === 1 && (r.x - secondX) > 5.5) {
            targetEffort -= 0.025; // 領先逾兩個馬位時懂得按韁順跑留力
          }
        } else if (stId === 'stalker') {
          const maxGap = 7.8 * shortFactor;
          if (hasFront && r.rank === 1 && progress < 0.56) {
            targetEffort -= 0.036; // 禮讓放頭馬帶頭，自己守住二三位
          } else if (gap > maxGap || rankRatio > 0.45) {
            targetEffort += Math.min(0.048, 0.022 + Math.max(0, gap - maxGap) * 0.0035);
          }
        } else if (stId === 'midfield') {
          const minGap = 7.0 * shortFactor;
          const maxGap = 15.0 * shortFactor;
          if (rankRatio < 0.34 || gap < minGap) {
            targetEffort -= Math.min(0.085, 0.036 + Math.max(0, minGap - gap) * 0.0075);
          } else if (gap > maxGap || rankRatio > 0.76) {
            targetEffort += Math.min(0.042, 0.018 + Math.max(0, gap - maxGap) * 0.0032);
          }
        } else if (stId === 'closer') {
          const minGap = 11.0 * shortFactor;
          const maxGap = 19.5 * shortFactor;
          if (rankRatio < 0.62 || gap < minGap) {
            // 後上馬早中段由騎師主動收韁留後，哪怕評分極高亦穩居馬群後方蓄力！
            targetEffort -= Math.min(0.115, 0.050 + Math.max(0, minGap - gap) * 0.008);
          } else if (gap > maxGap) {
            targetEffort += Math.min(0.048, 0.020 + (gap - maxGap) * 0.0038);
          }
        }
        targetEffort = Math.max(0.79, Math.min(1.015, targetEffort));
      }

      // 2. 聰明選線 (慳位 vs 望空)
      r.aiLaneTimer -= dt;
      if (r.aiLaneTimer <= 0 || traffic.boxed) {
        r.aiLaneTimer = this._rand(0.7, 1.5);
        if (traffic.boxed) {
          // 塞車時嘗試向外或向內找空位
          const canGoOut = r.lane < NUM_LANES - 1.3;
          const canGoIn = r.lane > 1.0;
          if (remaining < straightLen + 100 && canGoOut) {
            r.targetLane = Math.min(NUM_LANES - 0.9, r.lane + this._rand(1.1, 1.8));
          } else if (canGoIn && this._rng() < 0.45) {
            r.targetLane = Math.max(0.3, r.lane - this._rand(1.0, 1.4));
          } else if (canGoOut) {
            r.targetLane = Math.min(NUM_LANES - 0.9, r.lane + this._rand(1.0, 1.6));
          }
        } else if (remaining > straightLen) {
          // 直路前盡量向內欄慳位
          const desiredInner = style.id === 'front' ? this._rand(0.25, 1.1) : this._rand(0.4, 2.8);
          r.targetLane = desiredInner;
        } else if (remaining <= straightLen && (style.id === 'closer' || style.id === 'midfield')) {
          // 後上馬入直路傾向移出中檔/外疊望空
          if (r.lane < 1.8) {
            r.targetLane = this._rand(2.5, 4.8);
          }
        }
      }

      // 平滑移線
      const laneDiff = r.targetLane - r.lane;
      r.lane += Math.sign(laneDiff) * Math.min(Math.abs(laneDiff), 1.85 * dt);

      if (stamPct < 0.25 && remaining > 200) targetEffort = Math.min(targetEffort, 0.93 + stamPct * 0.2);
      return clamp(targetEffort, 0.79, 1.08);
    }

    _spawnBoostParticles(runner, isPerfect) {
      const count = isPerfect ? 10 : 5;
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: runner.x - 1.0,
          lane: runner.lane + HKData.rand(-0.22, 0.22),
          vx: -runner.speed * 0.45 + HKData.rand(-3, 0),
          vy: HKData.rand(-25, 5),
          life: HKData.rand(0.3, 0.65),
          maxLife: 0.65,
          size: isPerfect ? HKData.rand(3, 6) : HKData.rand(2, 4),
          color: isPerfect ? '#fbbf24' : '#38bdf8'
        });
      }
    }

    _updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.vy += 45 * dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
    }

    _updateRankings() {
      const sorted = this.getSortedRunners();
      sorted.forEach((r, idx) => {
        r.rank = idx + 1;
      });
    }

    getSortedRunners() {
      return [...this.runners].sort((a, b) => {
        if (a.finished && b.finished) return a.finishTime - b.finishTime;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.x - a.x;
      });
    }

    getLeader() {
      return this.getSortedRunners()[0];
    }

    _getHighlightRunner(sorted) {
      if (this.mode === 'jockey') {
        return this.humanPlayers.length > 1 ? null : this.getPlayerRunner();
      }
      // 單人或本機個人公眾下注模式：優先點名本機玩家排名最高的投注馬
      return sorted.find(r => r.isBacked) || null;
    }

    // 取得聯機房內所有玩家的重點馬匹清單 (附帶 playerId，讓每位玩家各自聽到「你嘅座騎」及隊友名字！)
    _getMultiplayerCommentaryRunners(sorted) {
      if (this.mode === 'jockey' && this.humanPlayers.length > 1) {
        return sorted
          .filter(r => r.humanPlayerId)
          .map(r => ({ id: r.humanPlayerId, label: r.humanPlayerName, runner: r }));
      }
      if (this.mode === 'betting' && this.roomBettors.length > 0) {
        const list = [];
        for (const bettor of this.roomBettors) {
          if (!bettor.horseNums || bettor.horseNums.length === 0) continue;
          const set = new Set(bettor.horseNums);
          const best = sorted.find(r => set.has(r.horse.number));
          if (best) list.push({ id: bettor.id || null, label: bettor.name, runner: best });
        }
        return list.length > 0 ? list.sort((a, b) => a.runner.rank - b.runner.rank) : null;
      }
      return null;
    }

    _updateCommentaryAndEvents() {
      const sorted = this.getSortedRunners();
      const l1 = sorted[0];
      const l2 = sorted[1];
      const l3 = sorted[2];
      const dist = this.race.distance;
      const remaining = dist - l1.x;
      const straightLen = this.race.venue.straightLength;
      const highlight = this._getHighlightRunner(sorted);
      const mpRunners = this._getMultiplayerCommentaryRunners(sorted);
      const hasScripts = typeof HKCommentary !== 'undefined';

      const isStraightCourse = this.race.venue.id === 'st_turf' && dist === 1000;
      const homeBendLen = this.race.venue.id === 'hv_turf' ? 388 : 470;

      if (!this.milestones.early && l1.x > dist * 0.22) {
        this.milestones.early = true;
        const msg = hasScripts
          ? HKCommentary.SCRIPTS.midCall(sorted, remaining, highlight, mpRunners)
          : HKData.COMMENTARY.earlyPack(l1.horse, l2.horse);
        this._emitCommentary(msg, { priority: 1, excitement: 0.42 });
      } else if (!this.milestones.halfway && l1.x > dist * 0.48 && (isStraightCourse || remaining > straightLen + homeBendLen * 0.85)) {
        this.milestones.halfway = true;
        const msg = hasScripts
          ? HKCommentary.SCRIPTS.midCall(sorted, remaining, highlight, mpRunners)
          : HKData.COMMENTARY.halfway(l1.horse, Math.round(remaining / 50) * 50);
        this._emitCommentary(msg, { priority: 2, excitement: 0.56 });
      } else if (!this.milestones.bend && !isStraightCourse && remaining < straightLen + homeBendLen * 0.85 && remaining > straightLen + 40) {
        this.milestones.bend = true;
        const msg = hasScripts
          ? HKCommentary.SCRIPTS.bendCall(l1.horse, l2.horse)
          : HKData.COMMENTARY.turnBend(l1.horse, l2.horse);
        this._emitCommentary(`🌀 ${msg}`, { priority: 2, excitement: 0.74 });
      } else if (!this.milestones.straight && remaining < straightLen) {
        this.milestones.straight = true;
        const msg = hasScripts
          ? HKCommentary.SCRIPTS.homeStraight(l1.horse, l2.horse, l3 ? l3.horse : null, highlight, mpRunners)
          : HKData.COMMENTARY.homeStraight(l1.horse);
        this._emitCommentary(`🔥 ${msg}`, { priority: 3, excitement: 0.88 });
      } else if (!this.milestones.final200 && remaining < 210) {
        this.milestones.final200 = true;
        const msg = hasScripts
          ? HKCommentary.SCRIPTS.final200(sorted, highlight, mpRunners)
          : HKData.COMMENTARY.final200(l1.horse, l2.horse);
        this._emitCommentary(`💥 ${msg}`, { priority: 3, excitement: 1.00 });
      }
    }

    _finalizeRace() {
      if (this.phase === 'finished') return;
      this.phase = 'finished';
      HKSound.stopRaceAmbience();

      this.finishOrder.sort((a, b) => a.finishTime - b.finishTime);
      const winner = this.finishOrder[0];
      const second = this.finishOrder[1];

      // 計算與冠軍馬位差距
      const results = this.finishOrder.map((r, idx) => {
        const dt = r.finishTime - winner.finishTime;
        const lengthsBehind = idx === 0 ? 0 : (this._winnerCrossing?.get(r) ?? (dt * (winner.finishSpeed || 16) / HORSE_LENGTH_M));
        return {
          rank: idx + 1,
          horse: r.horse,
          isPlayer: r.isPlayer,
          vehicle: r.vehicle || 'horse',
          humanPlayerId: r.humanPlayerId,
          humanPlayerName: r.humanPlayerName,
          isBacked: r.isBacked,
          finishTime: r.finishTime,
          timeStr: formatRaceTime(r.finishTime),
          lengthsBehind,
          marginStr: idx === 0 ? '-' : HKData.formatMargin(lengthsBehind)
        };
      });

      const marginWin = results[1] ? results[1].marginStr : '大勝';
      this.isPhotoFinish = Boolean(results[1] && results[1].lengthsBehind <= 0.35);

      const isMultiJockey = this.mode === 'jockey' && this.humanPlayers.length > 1;
      const winnerBackers = (this.mode === 'betting' && this.roomBettors.length > 0)
        ? this.roomBettors
            .filter(b => Array.isArray(b.horseNums) && b.horseNums.includes(winner.horse.number))
            .map(b => ({ id: b.id || null, name: b.name }))
        : null;
      const winnerHuman = isMultiJockey && winner.humanPlayerId
        ? { id: winner.humanPlayerId, name: winner.humanPlayerName }
        : null;
      const winMsg = typeof HKCommentary !== 'undefined'
        ? HKCommentary.SCRIPTS.winnerCall(
            winner.horse,
            marginWin,
            !isMultiJockey && winner.isPlayer,
            winnerHuman,
            winnerBackers,
            winner.vehicle || 'horse'
          )
        : HKData.COMMENTARY.winner(winner.horse, marginWin);
      this._emitCommentary(`🏆 ${winMsg}`, { priority: 3, excitement: 0.98 });
      this._recordReplayFrame(true);

      // 計算所有人類騎師的賽後評分及獎金分成 (搞怪電單車／F1 跑車屬純娛樂賽，嚴格不設策騎費及任何獎金！)
      const jockeyReports = {};
      if (this.mode === 'jockey') {
        Object.values(this.controllers).forEach(ctrl => {
          const pRes = results.find(r => r.humanPlayerId === ctrl.id);
          const rank = pRes ? pRes.rank : results.length;
          const isExhibition = ctrl.vehicle === 'moto' || ctrl.vehicle === 'f1';
          let sharePct = 0;
          if (rank === 1) sharePct = 0.05;
          else if (rank === 2) sharePct = 0.022;
          else if (rank === 3) sharePct = 0.011;
          else if (rank === 4) sharePct = 0.005;

          const ridingFee = isExhibition ? 0 : 2200;
          const prizeShare = isExhibition ? 0 : Math.round(this.race.prize * sharePct * 0.12);
          // 熟練騎師受外隊練馬師誠邀策騎且成功奪冠（必須為正式賽馬），獲發豐厚國際一級賽主戰奪冠加碼獎金 (+60% 分成 + $50,000 特別獎金)！
          const isInvitedOverseasWin = !isExhibition
            && rank === 1
            && ctrl.overseasMode === 'invited'
            && Boolean(pRes && pRes.horse && pRes.horse.isOverseas);
          const overseasBonus = isInvitedOverseasWin ? (Math.round(prizeShare * 0.60) + 50000) : 0;
          const totalEarn = ridingFee + prizeShare + overseasBonus;

          let score = 60;
          if (rank === 1) score += 26;
          else if (rank <= 3) score += 15;
          else if (rank <= 5) score += 6;
          if (ctrl.gateQuality === 'perfect') score += 8;
          score += Math.min(10, ctrl.stats.perfectWhips * 2.5);
          score += Math.min(6, ctrl.stats.draftSeconds * 0.8);
          score -= Math.min(12, ctrl.stats.boxedSeconds * 3);
          score = Math.max(35, Math.min(100, Math.round(score)));

          const grade = isExhibition ? '🤡' : (score >= 90 ? 'S' : score >= 78 ? 'A' : score >= 65 ? 'B' : 'C');
          jockeyReports[ctrl.id] = {
            playerId: ctrl.id,
            playerName: ctrl.name,
            horseNum: ctrl.horseNum,
            vehicle: ctrl.vehicle || 'horse',
            overseasMode: ctrl.overseasMode || null,
            isExhibition,
            rank,
            grade,
            score,
            ridingFee,
            prizeShare,
            overseasBonus,
            totalEarn,
            stats: { ...ctrl.stats }
          };
        });
      }
      const jockeyReport = jockeyReports[this.localPlayerId] || null;

      const vehicleMap = {};
      this.runners.forEach(r => {
        if (r.vehicle === 'moto' || r.vehicle === 'f1') vehicleMap[r.horse.number] = r.vehicle;
      });

      this.onFinish({
        results,
        isPhotoFinish: this.isPhotoFinish,
        jockeyReport,
        jockeyReports,
        replayData: {
          race: this.race,
          mode: this.mode,
          playerHorseNum: this.playerHorseNum,
          vehicleMap,
          betHorseNums: Array.from(this.betHorseNums),
          frames: this.replayFrames,
          events: this.replayEvents,
          winnerTime: winner.finishTime,
          engineVersion: 2,
          marginBasis: 'distance-at-winner-crossing'
        }
      });
    }
  }

  function formatRaceTime(sec) {
    const cs = Math.max(0, Math.round(sec * 100));
    const mins = Math.floor(cs / 6000);
    const rem = Math.floor(cs % 6000 / 100);
    return `${mins}:${String(rem).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
  }

  return {
    RaceEngine,
    NUM_LANES,
    formatRaceTime
  };
})();
