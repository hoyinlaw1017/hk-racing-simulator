// ============================================================
// 香江駿馬 - 4 人跨裝置實時聯機引擎 (js/multiplayer.js)
// 採用 WSS MQTT 雲端實時通道 (EMQX / HiveMQ 雙通道備援)
// 完全免受手機 4G/5G CGNAT、Wi-Fi 防火牆或 WebRTC NAT 穿透失敗影響，
// 跨手機／電腦／不同網絡皆可秒連，最多 4 人同房比拼！
// ============================================================

const HKMultiplayer = (() => {
  const MAX_PLAYERS = 4;
  const TOPIC_ROOT = 'hkracing26/v8';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  // 雙免費公開 WSS MQTT 通道 (首字元 E = EMQX, H = HiveMQ，確保房主與好友必連同一節點)
  const BROKERS = {
    E: { name: 'EMQX WSS',   url: 'wss://broker.emqx.io:8084/mqtt' },
    H: { name: 'HiveMQ WSS', url: 'wss://broker.hivemq.com:8884/mqtt' }
  };

  let client = null;
  let role = null; // 'host' | 'guest' | null
  let myId = null;
  let myName = '馬迷';
  let roomCode = null;
  let room = null;
  let remoteProxy = null;
  let lastBroadcastMs = 0;

  let heartbeatTimer = null;
  let helloRetryTimer = null;
  let guestLastSeen = new Map(); // playerId -> timestamp
  let hostLastSeen = 0;

  let callbacks = {
    onStatus: () => {},
    onRoomUpdate: () => {},
    onMeetingSync: () => {},
    onRaceStart: () => {},
    onRaceFrame: () => {},
    onRaceClock: () => {},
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

  function randomId(prefix) {
    return prefix + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function generateRoomCode(brokerKey) {
    let s = brokerKey; // 首字元標記通道 (E 或 H)
    for (let i = 0; i < 5; i++) {
      s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return s;
  }

  function getTopics(code) {
    const base = `${TOPIC_ROOT}/${code}`;
    return {
      toHost: `${base}/to_host`,
      toAll: `${base}/to_all`,
      toPlayer: (pid) => `${base}/to_p/${pid}`
    };
  }

  function isInRoom() { return Boolean(room && role); }
  function isHost() { return role === 'host'; }
  function isGuest() { return role === 'guest'; }
  function getRoom() { return room; }
  function getMyId() { return myId; }
  function getRemoteProxy() { return remoteProxy; }

  function isMqttReady() {
    return typeof window !== 'undefined' && typeof window.mqtt !== 'undefined' && typeof window.mqtt.connect === 'function';
  }

  function _publish(topic, payload) {
    if (!client || !client.connected) return;
    try {
      client.publish(topic, JSON.stringify(payload), { qos: 0, retain: false });
    } catch (_) {}
  }

  function _broadcast(msg) {
    if (role !== 'host' || !roomCode) return;
    _publish(getTopics(roomCode).toAll, msg);
  }

  function _sendToPlayer(playerId, msg) {
    if (role !== 'host' || !roomCode) return;
    _publish(getTopics(roomCode).toPlayer(playerId), msg);
  }

  function _sendToHost(msg) {
    if (role !== 'guest' || !roomCode) return;
    _publish(getTopics(roomCode).toHost, { ...msg, from: myId });
  }

  function _cleanRoomForWire(r) {
    if (!r) return null;
    const { _meetingRef, ...wire } = r;
    return wire;
  }

  function _syncRoomToAll() {
    if (role === 'host' && room) {
      const wireRoom = _cleanRoomForWire(room);
      _broadcast({ type: 'room_state', room: wireRoom });
      callbacks.onRoomUpdate(room);
    }
  }

  // 連線至指定 WSS Broker (含逾時保護)
  function _connectBroker(brokerKey) {
    return new Promise((resolve, reject) => {
      const info = BROKERS[brokerKey] || BROKERS.E;
      let done = false;
      const cid = randomId('hkr');
      let c = null;
      try {
        c = window.mqtt.connect(info.url, {
          clientId: cid,
          clean: true,
          connectTimeout: 8000,
          reconnectPeriod: 2000,
          keepalive: 30
        });
      } catch (e) {
        reject(e);
        return;
      }

      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          try { c.end(true); } catch (_) {}
          reject(new Error(`連線 ${info.name} 逾時`));
        }
      }, 8500);

      c.once('connect', () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve({ client: c, brokerKey, clientId: cid });
        }
      });

      c.once('error', (err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          try { c.end(true); } catch (_) {}
          reject(err || new Error('通道連線錯誤'));
        }
      });
    });
  }

  async function _connectHostWithFallback() {
    try {
      return await _connectBroker('E');
    } catch (_) {
      callbacks.onStatus('主通道繁忙，正自動切換至備援通道...');
      return await _connectBroker('H');
    }
  }

  // ==================== 建立 4 人聯機房間 (房主) ====================
  async function createRoom({ playerName, mode, meetingTemplateId, initialMeeting }) {
    if (!isMqttReady()) {
      throw new Error('聯機模組 (MQTT) 載入失敗，請檢查網絡並重新整理頁面。');
    }
    leaveRoom(true);

    myName = (playerName || '房主').trim().slice(0, 12) || '房主';
    callbacks.onStatus('正在連線至雲端實時房間通道...');

    const conn = await _connectHostWithFallback();
    client = conn.client;
    role = 'host';
    myId = conn.clientId;
    roomCode = generateRoomCode(conn.brokerKey);
    const topics = getTopics(roomCode);

    room = {
      code: roomCode,
      hostId: myId,
      mode: mode || 'betting',
      meetingTemplateId: meetingTemplateId || 'hkir',
      locked: false,
      dayFinished: false,
      currentRaceIdx: 0,
      phase: 'lobby',
      players: [
        {
          id: myId,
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
      ],
      _meetingRef: initialMeeting || null
    };

    await new Promise((resolve, reject) => {
      client.subscribe(topics.toHost, { qos: 0 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    client.on('message', (topic, buf) => {
      if (topic !== topics.toHost || !room) return;
      let msg = null;
      try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
      if (!msg || !msg.from) return;
      _handleHostMessage(msg);
    });

    // 定期廣播心跳 + 清理長時間無回應的離線客端 (30秒逾時)
    heartbeatTimer = setInterval(() => {
      if (role !== 'host' || !room) return;
      _broadcast({ type: 'hb', ts: Date.now() });
      const now = Date.now();
      let changed = false;
      room.players = room.players.filter(p => {
        if (p.isHost) return true;
        const last = guestLastSeen.get(p.id) || now;
        if (now - last > 30000) {
          guestLastSeen.delete(p.id);
          changed = true;
          return false;
        }
        return true;
      });
      if (changed) _syncRoomToAll();
    }, 4000);

    callbacks.onStatus(`房間 ${roomCode} 已開啟（${BROKERS[conn.brokerKey].name}，跨網絡秒連）`);
    callbacks.onRoomUpdate(room);
    return room;
  }

  function _handleHostMessage(msg) {
    const pid = msg.from;
    guestLastSeen.set(pid, Date.now());

    if (msg.type === 'hb') return;

    if (msg.type === 'bye') {
      guestLastSeen.delete(pid);
      const before = room.players.length;
      room.players = room.players.filter(p => p.id !== pid);
      if (room.players.length !== before) _syncRoomToAll();
      return;
    }

    if (msg.type === 'hello') {
      // 若同一玩家重送 hello，直接重送狀態即可
      const existing = room.players.find(p => p.id === pid);
      if (existing) {
        if (room._meetingRef) {
          _sendToPlayer(pid, {
            type: 'meeting_sync',
            meeting: room._meetingRef,
            currentRaceIdx: room.currentRaceIdx
          });
        }
        _sendToPlayer(pid, { type: 'room_state', room: _cleanRoomForWire(room) });
        return;
      }

      if (room.players.length >= MAX_PLAYERS) {
        _sendToPlayer(pid, { type: 'reject', reason: '房間已滿（最多 4 人）！' });
        return;
      }
      if (room.locked) {
        _sendToPlayer(pid, { type: 'reject', reason: '該房間賽日已開跑並鎖定，請等待本賽日 8 場賽事完結後再加入！' });
        return;
      }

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

      if (room._meetingRef) {
        _sendToPlayer(pid, {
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
        _sendToPlayer(pid, { type: 'mount_rejected', reason: `${num}號馬已被其他玩家揀選，請改選另一匹座騎！` });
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
  }

  // ==================== 加入聯機房間 (客端玩家) ====================
  async function joinRoom({ roomCode: inputCode, playerName }) {
    if (!isMqttReady()) {
      throw new Error('聯機模組 (MQTT) 載入失敗，請檢查網絡並重新整理頁面。');
    }
    const cleanCode = (inputCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 5) {
      throw new Error('請輸入正確的 6 位房間代碼！');
    }
    leaveRoom(true);

    myName = (playerName || '馬迷').trim().slice(0, 12) || '馬迷';
    const brokerKey = BROKERS[cleanCode[0]] ? cleanCode[0] : 'E';
    callbacks.onStatus(`正在透過 ${BROKERS[brokerKey].name} 連線房間 ${cleanCode}...`);

    const conn = await _connectBroker(brokerKey);
    client = conn.client;
    role = 'guest';
    myId = conn.clientId;
    roomCode = cleanCode;
    hostLastSeen = Date.now();

    const topics = getTopics(roomCode);
    const myTopic = topics.toPlayer(myId);

    await new Promise((resolve, reject) => {
      client.subscribe([topics.toAll, myTopic], { qos: 0 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    return new Promise((resolve, reject) => {
      let settled = false;

      const finishReject = (message) => {
        if (!settled) {
          settled = true;
          clearInterval(helloRetryTimer);
          clearTimeout(joinTimeout);
          leaveRoom(true);
          reject(new Error(message));
        }
      };

      const joinTimeout = setTimeout(() => {
        finishReject(`找不到房間「${cleanCode}」或房主暫不在線，請確認房號及房主已開啟房間（並重新整理至最新版 v8）。`);
      }, 11000);

      client.on('message', (topic, buf) => {
        if (topic !== topics.toAll && topic !== myTopic) return;
        let msg = null;
        try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
        if (!msg || typeof msg !== 'object') return;
        hostLastSeen = Date.now();

        if (msg.type === 'hb') return;

        if (msg.type === 'host_bye') {
          callbacks.onDisconnect('房主已關閉房間，已返回單人模式。');
          leaveRoom(true);
          return;
        }

        if (msg.type === 'reject') {
          finishReject(msg.reason || '無法加入該房間');
          return;
        }

        if (msg.type === 'room_state') {
          room = msg.room;
          if (!settled) {
            settled = true;
            clearInterval(helloRetryTimer);
            clearTimeout(joinTimeout);
            callbacks.onStatus(`✅ 已成功加入房間 ${room.code}`);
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
        } else if (msg.type === 'race_clock') {
          callbacks.onRaceClock(msg.t);
        } else if (msg.type === 'race_commentary') {
          if (remoteProxy) remoteProxy.recordCommentary(msg.msg);
          callbacks.onRaceCommentary(msg.msg, msg.meta);
        } else if (msg.type === 'race_feedback') {
          callbacks.onRaceFeedback(msg.category, msg.ev);
        } else if (msg.type === 'race_finish') {
          room = msg.room;
          // 將客端本地錄製的重播影格補進 outcome，減少聯機封包體積同時保留完整 60fps 重播！
          const fullOutcome = { ...msg.outcome };
          if (!fullOutcome.replayData && remoteProxy) {
            fullOutcome.replayData = remoteProxy.exportLocalReplayData(msg.outcome.results);
          }
          callbacks.onRoomUpdate(room);
          callbacks.onRaceFinish(fullOutcome);
        } else if (msg.type === 'day_podium') {
          room = msg.room;
          callbacks.onRoomUpdate(room);
          callbacks.onDayPodium(room);
        }
      });

      // 立即發送 hello，並在未收到房主回覆前每 1.3 秒重試一次
      _sendToHost({ type: 'hello', name: myName });
      helloRetryTimer = setInterval(() => {
        if (!settled && role === 'guest') {
          _sendToHost({ type: 'hello', name: myName });
        }
      }, 1300);

      // 定期回報心跳給房主
      heartbeatTimer = setInterval(() => {
        if (role !== 'guest' || !room) return;
        _sendToHost({ type: 'hb' });
        if (Date.now() - hostLastSeen > 35000) {
          callbacks.onDisconnect('與房主連線逾時，已返回單人模式。');
          leaveRoom(true);
        }
      }, 4000);
    });
  }

  function leaveRoom(silent = false) {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (helloRetryTimer) { clearInterval(helloRetryTimer); helloRetryTimer = null; }
    if (client && client.connected && roomCode) {
      if (role === 'host') {
        _broadcast({ type: 'host_bye' });
      } else if (role === 'guest') {
        _sendToHost({ type: 'bye' });
      }
    }
    if (client) {
      try { client.end(true); } catch (_) {}
      client = null;
    }
    guestLastSeen.clear();
    role = null;
    myId = null;
    roomCode = null;
    room = null;
    remoteProxy = null;
    if (!silent) callbacks.onRoomUpdate(null);
  }

  // 關閉瀏覽器分頁時主動通知同房玩家
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      if (client && client.connected && roomCode) {
        if (role === 'host') _broadcast({ type: 'host_bye' });
        else if (role === 'guest') _sendToHost({ type: 'bye' });
      }
    });
  }

  // ==================== 房主操作 API ====================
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

  function hostStartRace(raceIdx, race, raceSeed) {
    if (role !== 'host' || !room) return null;
    room.locked = true; // 第 1 場開跑後鎖定直至全日 8 場完賽！
    room.phase = 'racing';
    room.currentRaceIdx = raceIdx;
    lastBroadcastMs = 0;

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
      raceSeed,
      humanPlayers
    });
    return humanPlayers;
  }

  function hostBroadcastFrame(engine) {
    if (role !== 'host' || !room) return;
    const now = performance.now();
    // 公眾下注模式：全員以同一組 raceSeed 本地 60fps 確定性運算，只需每 1.2 秒送出極輕量時鐘對齊，零延遲零卡頓！
    if (engine.mode === 'betting') {
      if (now - lastBroadcastMs < 1200) return;
      lastBroadcastMs = now;
      _broadcast({ type: 'race_clock', t: Math.round(engine.raceClockSec * 100) / 100 });
      return;
    }
    // 騎師實時對戰模式：每 55ms (~18Hz) 廣播精簡快照，客端配合 60fps 速度推算與本地轉向預測！
    if (now - lastBroadcastMs < 55 && engine.phase !== 'finished') return;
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

  function hostFinishRace(outcome) {
    if (role !== 'host' || !room) return;
    room.phase = 'results';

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

    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (room.currentRaceIdx + 1 >= totalRaces) {
      room.dayFinished = true;
      room.locked = false; // 全日完賽，解鎖房主設定！
    }

    // 精簡完賽封包 (移除龐大 replayData，由客端本地已接收影格重建重播，秒速送達！)
    const lightOutcome = {
      results: outcome.results,
      isPhotoFinish: outcome.isPhotoFinish,
      jockeyReports: outcome.jockeyReports
    };

    _syncRoomToAll();
    _broadcast({ type: 'race_finish', outcome: lightOutcome, room: _cleanRoomForWire(room) });
  }

  function hostAdvanceRace(nextIdx) {
    if (role !== 'host' || !room) return;
    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (nextIdx >= totalRaces) {
      room.dayFinished = true;
      room.locked = false;
      room.phase = 'podium';
      const wireRoom = _cleanRoomForWire(room);
      _syncRoomToAll();
      _broadcast({ type: 'day_podium', room: wireRoom });
      callbacks.onDayPodium(room);
      return;
    }

    room.currentRaceIdx = nextIdx;
    room.phase = 'lobby';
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

  // ==================== 通用 / 客端操作 API ====================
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
      _sendToHost({ type: 'pick_mount', horseNum });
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
      _sendToHost({ type: 'set_ready', ready: Boolean(ready), betCount });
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
      _sendToHost({ type: 'report_bet_prize', raceNumber, prizeWon: delta, balance });
    }
  }

  function sendGuestInput(inputObj) {
    if (role === 'guest') {
      _sendToHost({ type: 'jockey_input', input: inputObj });
    }
  }

  function sendGuestAction() {
    if (role === 'guest') {
      _sendToHost({ type: 'jockey_action' });
    }
  }

  // ==================== 客端 60fps 平滑插值代理 + 本地重播錄製 ====================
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
      localReplayFrames: [],
      localReplayEvents: [],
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

      recordCommentary(msg) {
        this.localReplayEvents.push({ t: this.raceClockSec, msg });
      },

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

          if (this.phase !== 'countdown') {
            this.localReplayFrames.push({
              t: snap.t,
              phase: snap.ph,
              runners: snap.r.map(row => ({
                n: row[0], x: row[1], l: row[2], s: row[3], sp: row[4],
                wb: row[7], wa: row[8],
                d: (row[9] & 1) ? 1 : 0, b: (row[9] & 2) ? 1 : 0, f: (row[9] & 8) ? 1 : 0
              }))
            });
          }
        }
      },

      exportLocalReplayData(results) {
        return {
          race: this.race,
          mode: this.mode,
          playerHorseNum: this.playerHorseNum,
          betHorseNums: Array.from(betSet),
          frames: this.localReplayFrames,
          events: this.localReplayEvents,
          winnerTime: results && results[0] ? results[0].finishTime : this.raceClockSec
        };
      },

      update(dt) {
        const clamped = Math.min(0.05, dt);
        this.elapsedReal += clamped;
        this.rhythmPhase += clamped * 4.4;
        this.rhythmValue = (Math.sin(this.rhythmPhase) + 1) * 0.5;
        if (this.whipCooldown > 0) this.whipCooldown = Math.max(0, this.whipCooldown - clamped);

        // 倒數階段於本地平滑遞減，消除跳秒感
        if (this.phase === 'countdown') {
          this.countdownTimer = Math.max(0, this.countdownTimer - clamped);
          return;
        }

        // 速度推算 (Dead-Reckoning)：封包到達空檔間以真實速度持續 60fps 推進馬匹，徹底根除走走停停卡頓！
        const speedMult = this.phase === 'photo_slowmo' ? 0.35 : 1.0;
        const simDt = clamped * 2.45 * speedMult; // 與 engine.js TIME_SCALE 同步
        if (this.phase !== 'finished') {
          this.raceClockSec += simDt;
        }

        const posBlend = Math.min(1, clamped * 8.5);
        const laneBlend = Math.min(1, clamped * 9.5);
        const myLaneBlend = Math.min(1, clamped * 4.5); // 自己座騎優先吃本地即時轉向預測

        for (const r of this.runners) {
          // 1. 連續速度積分 (本機位置與目標位置同步往前跑，絕不煞車卡頓!)
          const stepX = r.speed * simDt * (r.finished ? 0.7 : 1.0);
          r.x += stepX;
          r.targetX += stepX;
          r.stridePhase += r.speed * clamped * (r.finished ? 0.9 : 1.45);

          // 2. 平滑校正與房主之間的細微網絡誤差
          const dxErr = r.targetX - r.x;
          if (Math.abs(dxErr) > 10) r.x = r.targetX;
          else r.x += dxErr * posBlend;

          // 3. 自己座騎採用 0ms 本地移欄預測，手機操控即時跟手！
          if (r.isPlayer && !r.finished) {
            if (this.input.up) r.lane = Math.max(0.15, r.lane - 2.65 * clamped);
            if (this.input.down) r.lane = Math.min(6.15, r.lane + 2.65 * clamped);
            r.lane += (r.targetLane - r.lane) * myLaneBlend;
          } else {
            r.lane += (r.targetLane - r.lane) * laneBlend;
          }

          if (r.whipBoostTimer > 0) r.whipBoostTimer = Math.max(0, r.whipBoostTimer - clamped);
          if (r.whipAnimTimer > 0) r.whipAnimTimer = Math.max(0, r.whipAnimTimer - clamped);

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
