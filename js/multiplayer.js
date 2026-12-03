// ============================================================
// 香江駿馬 - 4 人聯機房間與即時同步引擎 (js/multiplayer.js)
// 採用 PeerJS (WebRTC P2P DataChannel) 房主權威架構，無需付費伺服器：
// - 最多 4 人同房（1 房主 + 最多 3 位玩家）
// - 支援「公眾下注比拼」與「騎師同場策騎比拼」
// - 房主於第 1 場開跑前可設定模式與賽馬日；第 1 場開跑後鎖定至全日 8 場完賽
// - 完整記錄賽日獲得總獎金並於全日結束進行頒獎台排名比拼
// ============================================================

const HKMultiplayer = (() => {
  const MAX_PLAYERS = 4;
  const ROOM_PREFIX = 'hkracing26-';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  let peer = null;
  let role = null; // 'host' | 'guest' | null
  let myId = null;
  let myName = '馬迷';
  let hostConn = null;        // Guest 用：連線至房主
  let guestConns = new Map(); // Host 用：peerId -> DataConnection
  let room = null;
  let remoteProxy = null;     // Guest 賽中 60fps 渲染插值代理
  let lastBroadcastMs = 0;

  let callbacks = {
    onStatus: () => {},
    onRoomUpdate: () => {},
    onMeetingSync: () => {},
    onRaceStart: () => {},
    onRaceFrame: () => {},
    onRaceCommentary: () => {},
    onRaceFeedback: () => {},
    onRaceFinish: () => {},
    onGuestInput: () => {},
    onGuestAction: () => {},
    onDayPodium: () => {},
    onDisconnect: () => {}
  };

  function setCallbacks(cbs) {
    callbacks = { ...callbacks, ...cbs };
  }

  function generateRoomCode() {
    let s = '';
    for (let i = 0; i < 6; i++) {
      s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return s;
  }

  function isInRoom() { return Boolean(room && role); }
  function isHost() { return role === 'host'; }
  function isGuest() { return role === 'guest'; }
  function getRoom() { return room; }
  function getMyId() { return myId; }
  function getRemoteProxy() { return remoteProxy; }

  function isPeerJsReady() {
    return typeof window !== 'undefined' && typeof window.Peer !== 'undefined';
  }

  function _send(conn, msg) {
    if (conn && conn.open) {
      try { conn.send(msg); } catch (_) {}
    }
  }

  function _broadcast(msg) {
    if (role !== 'host') return;
    guestConns.forEach(conn => _send(conn, msg));
  }

  function _sendToPlayer(playerId, msg) {
    if (role !== 'host') return;
    const conn = guestConns.get(playerId);
    if (conn) _send(conn, msg);
  }

  function _syncRoomToAll() {
    if (role === 'host' && room) {
      _broadcast({ type: 'room_state', room });
      callbacks.onRoomUpdate(room);
    }
  }

  // ==================== 建立 4 人聯機房間 (房主) ====================
  function createRoom({ playerName, mode, meetingTemplateId, initialMeeting }) {
    return new Promise((resolve, reject) => {
      if (!isPeerJsReady()) {
        reject(new Error('聯機模組 (PeerJS) 載入失敗，請檢查網絡後重新整理。'));
        return;
      }
      leaveRoom(true);

      myName = (playerName || '房主').trim().slice(0, 12) || '房主';
      const code = generateRoomCode();
      const peerId = ROOM_PREFIX + code;

      callbacks.onStatus('正在建立聯機房間...');
      try {
        peer = new window.Peer(peerId, {
          debug: 0,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' }
            ]
          }
        });
      } catch (err) {
        reject(err);
        return;
      }

      const timeout = setTimeout(() => {
        reject(new Error('建立房間逾時，請稍後再試。'));
        leaveRoom(true);
      }, 15000);

      peer.on('open', (id) => {
        clearTimeout(timeout);
        role = 'host';
        myId = id;
        room = {
          code,
          hostId: id,
          mode: mode || 'betting',
          meetingTemplateId: meetingTemplateId || 'hkir',
          locked: false,
          dayFinished: false,
          currentRaceIdx: 0,
          phase: 'lobby',
          players: [
            {
              id,
              name: myName,
              isHost: true,
              ready: true,
              mountNum: initialMeeting ? (initialMeeting.races[0].tipsterPicks[0] || 1) : 1,
              betCount: 0,
              totalPrize: 0,
              racePrizeDelta: 0,
              wins: 0,
              balance: 10000
            }
          ]
        };
        room._meetingRef = initialMeeting || null;
        callbacks.onStatus(`房間 ${code} 已開啟（最多 4 人）`);
        callbacks.onRoomUpdate(room);
        resolve(room);
      });

      peer.on('connection', (conn) => {
        _handleIncomingGuest(conn);
      });

      peer.on('error', (err) => {
        clearTimeout(timeout);
        if (!role) {
          reject(new Error(`連線錯誤：${err.type || err.message}`));
          leaveRoom(true);
        } else {
          callbacks.onStatus(`聯機訊號提示：${err.type || '網絡波動'}`);
        }
      });
    });
  }

  function _handleIncomingGuest(conn) {
    conn.on('open', () => {
      // 等待 guest 發送 hello
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object' || !room) return;
      const pid = conn.peer;

      if (msg.type === 'hello') {
        // 檢查人數上限 (最多 4 人) 與 賽日是否已鎖定開跑
        if (room.players.length >= MAX_PLAYERS) {
          _send(conn, { type: 'reject', reason: '房間已滿（最多 4 人）！' });
          setTimeout(() => { try { conn.close(); } catch (_) {} }, 300);
          return;
        }
        if (room.locked) {
          _send(conn, { type: 'reject', reason: '該房間賽日已開跑並鎖定，請等待本賽日 8 場賽事完結後再加入！' });
          setTimeout(() => { try { conn.close(); } catch (_) {} }, 300);
          return;
        }

        guestConns.set(pid, conn);
        const takenMounts = new Set(room.players.map(p => p.mountNum));
        let defaultMount = 1;
        while (takenMounts.has(defaultMount) && defaultMount < 12) defaultMount++;

        room.players.push({
          id: pid,
          name: (msg.name || '玩家').trim().slice(0, 12) || '玩家',
          isHost: false,
          ready: false,
          mountNum: defaultMount,
          betCount: 0,
          totalPrize: 0,
          racePrizeDelta: 0,
          wins: 0,
          balance: 10000
        });

        // 同步完整賽馬日排位表 + 房間狀態給新加入玩家
        if (room._meetingRef) {
          _send(conn, {
            type: 'meeting_sync',
            meeting: room._meetingRef,
            currentRaceIdx: room.currentRaceIdx
          });
        }
        _syncRoomToAll();
        return;
      }

      const player = room.players.find(p => p.id === pid);
      if (!player) return;

      if (msg.type === 'set_ready') {
        player.ready = Boolean(msg.ready);
        if (typeof msg.betCount === 'number') player.betCount = msg.betCount;
        _syncRoomToAll();
      } else if (msg.type === 'pick_mount') {
        const num = Number(msg.horseNum);
        const alreadyTaken = room.players.some(p => p.id !== pid && p.mountNum === num);
        if (alreadyTaken) {
          _send(conn, { type: 'mount_rejected', reason: `${num}號馬已被其他玩家揀選，請改選另一匹座騎！` });
        } else {
          player.mountNum = num;
          _syncRoomToAll();
        }
      } else if (msg.type === 'jockey_input') {
        callbacks.onGuestInput(pid, msg.input);
      } else if (msg.type === 'jockey_action') {
        callbacks.onGuestAction(pid);
      } else if (msg.type === 'report_bet_prize') {
        const delta = Math.max(0, Math.round(Number(msg.prizeWon) || 0));
        player.racePrizeDelta = delta;
        player.totalPrize += delta;
        if (delta > 0) player.wins++;
        if (typeof msg.balance === 'number') player.balance = msg.balance;
        _syncRoomToAll();
      }
    });

    conn.on('close', () => {
      const pid = conn.peer;
      guestConns.delete(pid);
      if (room) {
        room.players = room.players.filter(p => p.id !== pid);
        _syncRoomToAll();
      }
    });
  }

  // ==================== 加入聯機房間 (玩家) ====================
  function joinRoom({ roomCode, playerName }) {
    return new Promise((resolve, reject) => {
      if (!isPeerJsReady()) {
        reject(new Error('聯機模組 (PeerJS) 載入失敗，請檢查網絡後重新整理。'));
        return;
      }
      const cleanCode = (roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanCode.length < 4) {
        reject(new Error('請輸入正確的 6 位房間代碼！'));
        return;
      }
      leaveRoom(true);

      myName = (playerName || '馬迷').trim().slice(0, 12) || '馬迷';
      const targetPeerId = ROOM_PREFIX + cleanCode;
      callbacks.onStatus(`正在連線至房間 ${cleanCode}...`);

      try {
        peer = new window.Peer(undefined, {
          debug: 0,
          config: {
            iceServers: [
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' }
            ]
          }
        });
      } catch (err) {
        reject(err);
        return;
      }

      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('找不到該房間或連線逾時，請確認房間代碼及房主是否在線。'));
          leaveRoom(true);
        }
      }, 15000);

      peer.on('open', (id) => {
        myId = id;
        role = 'guest';
        hostConn = peer.connect(targetPeerId, { reliable: true });

        hostConn.on('open', () => {
          _send(hostConn, { type: 'hello', name: myName });
        });

        hostConn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'reject') {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              reject(new Error(msg.reason || '無法加入房間'));
            }
            leaveRoom(true);
            return;
          }
          if (msg.type === 'room_state') {
            room = msg.room;
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              callbacks.onStatus(`已加入房間 ${room.code}`);
              resolve(room);
            }
            callbacks.onRoomUpdate(room);
          } else if (msg.type === 'meeting_sync') {
            callbacks.onMeetingSync(msg.meeting, msg.currentRaceIdx);
          } else if (msg.type === 'mount_rejected') {
            alert(msg.reason);
          } else if (msg.type === 'race_start') {
            callbacks.onRaceStart(msg);
          } else if (msg.type === 'race_frame') {
            if (remoteProxy) remoteProxy.applySnapshot(msg.snap);
            callbacks.onRaceFrame(msg.snap);
          } else if (msg.type === 'race_commentary') {
            callbacks.onRaceCommentary(msg.msg, msg.meta);
          } else if (msg.type === 'race_feedback') {
            callbacks.onRaceFeedback(msg.category, msg.ev);
          } else if (msg.type === 'race_finish') {
            room = msg.room;
            callbacks.onRoomUpdate(room);
            callbacks.onRaceFinish(msg.outcome);
          } else if (msg.type === 'day_podium') {
            room = msg.room;
            callbacks.onRoomUpdate(room);
            callbacks.onDayPodium(room);
          }
        });

        hostConn.on('close', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error('與房主連線中斷'));
          } else {
            callbacks.onDisconnect('房主已關閉房間或斷線，已返回單人模式。');
          }
          leaveRoom(true);
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          const hint = err.type === 'peer-unavailable'
            ? `找不到房間代碼「${cleanCode}」，請確認房主已建立房間。`
            : `連線失敗：${err.type || err.message}`;
          reject(new Error(hint));
          leaveRoom(true);
        }
      });
    });
  }

  function leaveRoom(silent = false) {
    guestConns.forEach(c => { try { c.close(); } catch (_) {} });
    guestConns.clear();
    if (hostConn) { try { hostConn.close(); } catch (_) {} hostConn = null; }
    if (peer) { try { peer.destroy(); } catch (_) {} peer = null; }
    role = null;
    myId = null;
    room = null;
    remoteProxy = null;
    if (!silent) callbacks.onRoomUpdate(null);
  }

  // ==================== 房主操作 API ====================
  // 房主變更模式或賽馬日 (僅於第 1 場開跑前、或全日 8 場完賽解鎖後允許!)
  function hostUpdateSettings({ mode, meetingTemplateId, meeting }) {
    if (role !== 'host' || !room) return false;
    if (room.locked) return false; // 嚴格鎖定保護！

    if (mode) room.mode = mode;
    if (meetingTemplateId) room.meetingTemplateId = meetingTemplateId;
    if (meeting) {
      room._meetingRef = meeting;
      room.currentRaceIdx = 0;
      room.dayFinished = false;
      room.phase = 'lobby';
      // 重置所有玩家賽日分數與座騎
      const used = new Set();
      room.players.forEach((p, i) => {
        p.totalPrize = 0;
        p.racePrizeDelta = 0;
        p.wins = 0;
        p.balance = 10000;
        p.ready = p.isHost;
        p.betCount = 0;
        let mNum = i + 1;
        while (used.has(mNum)) mNum++;
        used.add(mNum);
        p.mountNum = mNum;
      });
      _broadcast({ type: 'meeting_sync', meeting, currentRaceIdx: 0 });
    }
    _syncRoomToAll();
    return true;
  }

  // 房主啟動本場賽事 (一旦第 1 場開跑即永久鎖定設定直至全日 8 場完賽！)
  function hostStartRace(raceIdx, race) {
    if (role !== 'host' || !room) return null;
    room.locked = true; // 鎖定遊玩模式與賽事日！
    room.phase = 'racing';
    room.currentRaceIdx = raceIdx;

    // 確保每位玩家在騎師模式下皆有唯一座騎
    const humanPlayers = [];
    if (room.mode === 'jockey') {
      const taken = new Set();
      room.players.forEach(p => {
        let m = p.mountNum || 1;
        if (!race.horses.some(h => h.number === m) || taken.has(m)) {
          const free = race.horses.find(h => !taken.has(h.number));
          m = free ? free.number : 1;
        }
        taken.add(m);
        p.mountNum = m;
        humanPlayers.push({ id: p.id, name: p.name, horseNum: m });
      });
    }

    _syncRoomToAll();
    _broadcast({
      type: 'race_start',
      raceIdx,
      mode: room.mode,
      humanPlayers,
      race
    });
    return humanPlayers;
  }

  function hostBroadcastFrame(engine) {
    if (role !== 'host' || !room) return;
    const now = performance.now();
    if (now - lastBroadcastMs < 52 && engine.phase !== 'finished') return; // ~19Hz 穩定頻寬
    lastBroadcastMs = now;
    _broadcast({ type: 'race_frame', snap: engine.exportLiveSnapshot() });
  }

  function hostBroadcastCommentary(msg, meta) {
    if (role !== 'host') return;
    _broadcast({ type: 'race_commentary', msg, meta });
  }

  function hostSendFeedback(playerId, category, ev) {
    _sendToPlayer(playerId, { type: 'race_feedback', category, ev });
  }

  // 房主於單場完賽後記錄策騎/下注獎金並廣播賽果
  function hostFinishRace(outcome) {
    if (role !== 'host' || !room) return;
    room.phase = 'results';

    // 若是騎師模式，直接由房主權威結算每位玩家的本場策騎獎金
    if (room.mode === 'jockey' && outcome.jockeyReports) {
      room.players.forEach(p => {
        const rep = outcome.jockeyReports[p.id];
        if (rep) {
          p.racePrizeDelta = rep.totalEarn;
          p.totalPrize += rep.totalEarn;
          if (rep.rank === 1) p.wins++;
        }
      });
    }

    // 檢查是否已完成全日最後一場 (第 8 場)
    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (room.currentRaceIdx + 1 >= totalRaces) {
      room.dayFinished = true;
      room.locked = false; // 全日完賽，解鎖房主設定權限！
    }

    _syncRoomToAll();
    _broadcast({ type: 'race_finish', outcome, room });
  }

  // 房主進入下一場或開啟全日頒獎台
  function hostAdvanceRace(nextIdx) {
    if (role !== 'host' || !room) return;
    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (nextIdx >= totalRaces) {
      room.dayFinished = true;
      room.locked = false; // 確保解鎖
      room.phase = 'podium';
      _syncRoomToAll();
      _broadcast({ type: 'day_podium', room });
      callbacks.onDayPodium(room);
      return;
    }

    room.currentRaceIdx = nextIdx;
    room.phase = 'lobby';
    // 重置每位玩家下一場準備狀態及分配不重疊預設座騎
    const nextRace = room._meetingRef ? room._meetingRef.races[nextIdx] : null;
    const used = new Set();
    room.players.forEach((p, idx) => {
      p.ready = p.isHost;
      p.betCount = 0;
      p.racePrizeDelta = 0;
      let m = nextRace && nextRace.tipsterPicks[idx] ? nextRace.tipsterPicks[idx] : (idx + 1);
      while (used.has(m)) m++;
      used.add(m);
      p.mountNum = m;
    });
    _syncRoomToAll();
    if (room._meetingRef) {
      _broadcast({ type: 'meeting_sync', meeting: room._meetingRef, currentRaceIdx: nextIdx });
    }
  }

  // ==================== 通用 / Guest 操作 API ====================
  function pickMount(horseNum) {
    if (!room) return false;
    if (role === 'host') {
      const taken = room.players.some(p => p.id !== myId && p.mountNum === horseNum);
      if (taken) {
        alert(`${horseNum}號馬已被其他玩家揀選，請選另一匹座騎！`);
        return false;
      }
      const me = room.players.find(p => p.id === myId);
      if (me) me.mountNum = horseNum;
      _syncRoomToAll();
      return true;
    } else if (role === 'guest') {
      _send(hostConn, { type: 'pick_mount', horseNum });
      return true;
    }
    return false;
  }

  function setMyReady(ready, betCount = 0) {
    if (!room) return;
    if (role === 'host') {
      const me = room.players.find(p => p.id === myId);
      if (me) {
        me.ready = Boolean(ready);
        me.betCount = betCount;
      }
      _syncRoomToAll();
    } else if (role === 'guest') {
      _send(hostConn, { type: 'set_ready', ready: Boolean(ready), betCount });
    }
  }

  function reportBetPrize(raceNumber, prizeWon, balance) {
    if (!room) return;
    const delta = Math.max(0, Math.round(prizeWon || 0));
    if (role === 'host') {
      const me = room.players.find(p => p.id === myId);
      if (me) {
        me.racePrizeDelta = delta;
        me.totalPrize += delta;
        if (delta > 0) me.wins++;
        if (typeof balance === 'number') me.balance = balance;
      }
      _syncRoomToAll();
    } else if (role === 'guest') {
      _send(hostConn, { type: 'report_bet_prize', raceNumber, prizeWon: delta, balance });
    }
  }

  function sendGuestInput(inputObj) {
    if (role === 'guest' && hostConn) {
      _send(hostConn, { type: 'jockey_input', input: inputObj });
    }
  }

  function sendGuestAction() {
    if (role === 'guest' && hostConn) {
      _send(hostConn, { type: 'jockey_action' });
    }
  }

  // ==================== Guest 賽中 60fps 平滑插值代理 ====================
  function createRemoteProxy(race, mode, localPlayerId, humanPlayers, betHorseNums) {
    const betSet = new Set(betHorseNums || []);
    const myHuman = (humanPlayers || []).find(hp => hp.id === localPlayerId);
    const localHorseNum = myHuman ? myHuman.horseNum : null;

    const proxy = {
      race,
      mode,
      isReplay: false,
      localPlayerId,
      playerHorseNum: localHorseNum,
      cameraTargetNum: localHorseNum,
      phase: 'countdown',
      countdownTimer: 3.0,
      raceClockSec: 0,
      elapsedReal: 0,
      rhythmPhase: 0,
      rhythmValue: 0.5,
      whipCooldown: 0,
      whipsUsed: 0,
      maxWhips: 12,
      isPhotoFinish: false,
      input: { up: false, down: false, hold: false, urge: false },
      particles: [],
      runners: race.horses.map(h => {
        const hm = (humanPlayers || []).find(hp => hp.horseNum === h.number);
        return {
          horse: h,
          isPlayer: Boolean(hm && hm.id === localPlayerId),
          humanPlayerId: hm ? hm.id : null,
          humanPlayerName: hm ? hm.name : null,
          isBacked: betSet.has(h.number),
          x: 0, targetX: 0,
          lane: ((h.draw - 1) / Math.max(1, race.horses.length - 1)) * 5.6 + 0.2,
          targetLane: ((h.draw - 1) / Math.max(1, race.horses.length - 1)) * 5.6 + 0.2,
          speed: 0,
          stridePhase: 0, targetStride: 0,
          stamina: 100, maxStamina: 100,
          whipBoostTimer: 0, whipAnimTimer: 0,
          isDrafting: false, isBoxed: false, isFatigued: false, finished: false,
          rank: h.draw
        };
      }),

      applySnapshot(snap) {
        if (!snap) return;
        const prevPhase = this.phase;
        this.phase = snap.ph;
        this.countdownTimer = snap.cd;
        this.raceClockSec = snap.t;
        this.elapsedReal = snap.er;
        this.rhythmPhase = snap.rp;
        this.rhythmValue = snap.rv;
        this.isPhotoFinish = Boolean(snap.pf);

        if (prevPhase === 'countdown' && this.phase !== 'countdown') {
          HKSound.playGateBell();
          HKSound.startRaceAmbience(this.race.venue.surface === 'dirt');
        }
        if (this.phase === 'finished') {
          HKSound.stopRaceAmbience();
        }

        if (snap.ctrls && snap.ctrls[this.localPlayerId]) {
          const c = snap.ctrls[this.localPlayerId];
          this.whipCooldown = c.wc;
          this.whipsUsed = c.wu;
          this.maxWhips = c.mw;
        }

        if (Array.isArray(snap.r)) {
          for (const row of snap.r) {
            const runner = this.runners.find(x => x.horse.number === row[0]);
            if (!runner) continue;
            runner.targetX = row[1];
            runner.targetLane = row[2];
            runner.speed = row[3];
            runner.targetStride = row[4];
            runner.stamina = row[5];
            runner.maxStamina = row[6] || 100;
            runner.whipBoostTimer = row[7];
            runner.whipAnimTimer = row[8];
            const flags = row[9] || 0;
            runner.isDrafting = Boolean(flags & 1);
            runner.isBoxed = Boolean(flags & 2);
            runner.isFatigued = Boolean(flags & 4);
            runner.finished = Boolean(flags & 8);
          }
        }
      },

      update(dt) {
        const clamped = Math.min(0.05, dt);
        this.elapsedReal += clamped;
        this.rhythmPhase += clamped * 4.4;
        this.rhythmValue = (Math.sin(this.rhythmPhase) + 1) * 0.5;
        if (this.whipCooldown > 0) this.whipCooldown = Math.max(0, this.whipCooldown - clamped);

        const lerpAlpha = Math.min(1, clamped * 16);
        for (const r of this.runners) {
          r.x += (r.targetX - r.x) * lerpAlpha;
          r.lane += (r.targetLane - r.lane) * lerpAlpha;
          r.stridePhase += (r.targetStride - r.stridePhase) * lerpAlpha;
          if (Math.random() < 0.25 * (r.speed / 16)) {
            this.particles.push({
              x: r.x - 1.2,
              lane: r.lane + (Math.random() - 0.5) * 0.2,
              vx: -r.speed * 0.25,
              vy: -10,
              life: 0.3,
              maxLife: 0.3,
              size: 2.8,
              color: this.race.venue.surface === 'dirt' ? '#b4834b' : '#2d6a3e'
            });
          }
        }
        for (let i = this.particles.length - 1; i >= 0; i--) {
          this.particles[i].life -= clamped;
          this.particles[i].x += this.particles[i].vx * clamped;
          if (this.particles[i].life <= 0) this.particles.splice(i, 1);
        }

        const sorted = this.getSortedRunners();
        sorted.forEach((r, idx) => { r.rank = idx + 1; });
        const leadProg = Math.min(1, sorted[0].x / this.race.distance);
        HKSound.setCrowdIntensity(leadProg);
      },

      getPlayerRunner() {
        return this.runners.find(r => r.isPlayer) || null;
      },
      getSortedRunners() {
        return [...this.runners].sort((a, b) => b.x - a.x);
      },
      getLeader() {
        return this.getSortedRunners()[0];
      },
      setCameraTarget(num) {
        this.cameraTargetNum = num;
      },
      setPlaybackSpeed() {},
      triggerAction() {
        sendGuestAction();
      }
    };

    remoteProxy = proxy;
    return proxy;
  }

  return {
    MAX_PLAYERS,
    setCallbacks,
    isInRoom,
    isHost,
    isGuest,
    getRoom,
    getMyId,
    getRemoteProxy,
    createRoom,
    joinRoom,
    leaveRoom,
    hostUpdateSettings,
    hostStartRace,
    hostBroadcastFrame,
    hostBroadcastCommentary,
    hostSendFeedback,
    hostFinishRace,
    hostAdvanceRace,
    pickMount,
    setMyReady,
    reportBetPrize,
    sendGuestInput,
    sendGuestAction,
    createRemoteProxy
  };
})();
