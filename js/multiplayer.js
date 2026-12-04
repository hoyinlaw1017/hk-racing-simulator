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
  let finishRetryTimers = [];
  let guestLastSeen = new Map(); // playerId -> timestamp
  let hostLastSeen = 0;
  let sentUnloadBye = false;
  let lastFinishedRace = null; // { raceIdx, outcome } 供房主快取完賽結果，隨時補發給重連/漏包參加者！
  let guestFinishedRaceIdx = -1; // 參加者已收到賽果的場次，防止重試封包重複觸發
  let lastFinishReqMs = 0;

  let callbacks = {
    onStatus: () => {},
    onRoomUpdate: () => {},
    onRoomNotice: () => {},
    onMeetingSync: () => {},
    onRaceAdvance: () => {},
    onRaceStart: () => {},
    onRaceFrame: () => {},
    onRaceClock: () => {},
    onRaceCommentary: () => {},
    onRaceFeedback: () => {},
    onRaceFinish: () => {},
    onGuestInput: () => {},
    onGuestAction: () => {},
    onMountRejected: () => {},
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

  function _publish(topic, payload, qos = 0, cb = null) {
    if (!client || !client.connected) {
      if (cb) cb();
      return;
    }
    try {
      client.publish(topic, JSON.stringify(payload), { qos, retain: false }, cb || undefined);
    } catch (_) {
      if (cb) cb();
    }
  }

  function _broadcast(msg, qos = 0, cb = null) {
    if (role !== 'host' || !roomCode) {
      if (cb) cb();
      return;
    }
    _publish(getTopics(roomCode).toAll, msg, qos, cb);
  }

  function _sendToPlayer(playerId, msg, qos = 1) {
    if (role !== 'host' || !roomCode) return;
    _publish(getTopics(roomCode).toPlayer(playerId), msg, qos);
  }

  function _sendToHost(msg, qos = 0, cb = null) {
    if (role !== 'guest' || !roomCode) {
      if (cb) cb();
      return;
    }
    _publish(getTopics(roomCode).toHost, { ...msg, from: myId }, qos, cb);
  }

  function _cleanRoomForWire(r) {
    if (!r) return null;
    const { _meetingRef, ...wire } = r;
    return wire;
  }

  // 清除大型重播影格 (savedReplayBundle) 與冗餘結果物件，避免 meeting_sync 膨脹至數百 KB 被公共 MQTT Broker 丟包！
  function _cleanMeetingForWire(meeting) {
    if (!meeting || !Array.isArray(meeting.races)) return meeting;
    return {
      ...meeting,
      races: meeting.races.map(race => {
        const { savedReplayBundle, ...rest } = race;
        const lightResults = Array.isArray(rest.results)
          ? rest.results.map(r => ({
              rank: r.rank,
              horseNum: r.horse ? r.horse.number : r.horseNum,
              timeStr: r.timeStr,
              marginStr: r.marginStr,
              lengthsBehind: r.lengthsBehind
            }))
          : null;
        return { ...rest, results: lightResults };
      })
    };
  }

  function _clearFinishRetries() {
    finishRetryTimers.forEach(t => clearTimeout(t));
    finishRetryTimers = [];
  }

  // 壓縮完賽結果封包 (僅傳 horseNum 與名次/時間/距離，免重傳整份 horse 物件，體積縮小 90%，大幅降低公共 MQTT 丟包風險！)
  function _packOutcomeForWire(outcome, raceIdx) {
        const compactResults = Array.isArray(outcome.results)
      ? outcome.results.map(r => ({
          rank: r.rank,
          horseNum: r.horse ? r.horse.number : r.horseNum,
          isPlayer: Boolean(r.isPlayer),
          vehicle: r.vehicle || 'horse',
          humanPlayerId: r.humanPlayerId || null,
          humanPlayerName: r.humanPlayerName || null,
          isBacked: Boolean(r.isBacked),
          finishTime: r.finishTime,
          timeStr: r.timeStr,
          lengthsBehind: r.lengthsBehind,
          marginStr: r.marginStr
        }))
      : [];
    return {
      raceIdx,
      results: compactResults,
      isPhotoFinish: Boolean(outcome.isPhotoFinish),
      jockeyReports: outcome.jockeyReports || {}
    };
  }

  function _emitRoomNotice(text) {
    if (!text) return;
    if (role === 'host' && roomCode) {
      _broadcast({ type: 'room_notice', text }, 1);
    }
    callbacks.onRoomNotice(text);
  }

  function _syncRoomToAll() {
    if (role === 'host' && room) {
      room.seq = (room.seq || 0) + 1;
      const wireRoom = _cleanRoomForWire(room);
      _broadcast({ type: 'room_state', room: wireRoom }, 1);
      callbacks.onRoomUpdate(room);
    }
  }

  function getUnreadyPlayers() {
    if (!room || !Array.isArray(room.players)) return [];
    return room.players.filter(p => !p.isHost && !p.ready);
  }

  function areAllPlayersReady() {
    return getUnreadyPlayers().length === 0;
  }

  // 連線至指定 WSS Broker (含逾時保護與 MQTT Last Will 斷線即時通知!)
  function _connectBroker(brokerKey, opts = {}) {
    return new Promise((resolve, reject) => {
      const info = BROKERS[brokerKey] || BROKERS.E;
      let done = false;
      const cid = opts.clientId || randomId('hkr');
      const connectOpts = {
        clientId: cid,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 1500,
        keepalive: 25
      };
      if (opts.will && opts.will.topic) {
        connectOpts.will = {
          topic: opts.will.topic,
          payload: JSON.stringify(opts.will.payload),
          qos: 1,
          retain: false
        };
      }

      let c = null;
      try {
        c = window.mqtt.connect(info.url, connectOpts);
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

  async function _connectHostWithFallback(cid) {
    const codeE = generateRoomCode('E');
    try {
      const conn = await _connectBroker('E', {
        clientId: cid,
        will: { topic: getTopics(codeE).toAll, payload: { type: 'host_bye' } }
      });
      return { ...conn, roomCode: codeE };
    } catch (_) {
      callbacks.onStatus('主通道繁忙，正自動切換至備援通道...');
      const codeH = generateRoomCode('H');
      const conn = await _connectBroker('H', {
        clientId: cid,
        will: { topic: getTopics(codeH).toAll, payload: { type: 'host_bye' } }
      });
      return { ...conn, roomCode: codeH };
    }
  }

  // ==================== 建立 4 人聯機房間 (房主) ====================
  async function createRoom({ playerName, mode, meetingTemplateId, initialMeeting }) {
    if (!isMqttReady()) {
      throw new Error('聯機模組 (MQTT) 載入失敗，請檢查網絡並重新整理頁面。');
    }
    leaveRoom(true);
    sentUnloadBye = false;

    myName = (playerName || '房主').trim().slice(0, 12) || '房主';
    callbacks.onStatus('正在連線至雲端實時房間通道...');

    const cid = randomId('hkr');
    const conn = await _connectHostWithFallback(cid);
    client = conn.client;
    role = 'host';
    myId = conn.clientId;
    roomCode = conn.roomCode;
    const topics = getTopics(roomCode);

    room = {
      code: roomCode,
      hostId: myId,
      seq: 1,
      meetingSeq: 1,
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
          mountNum: (initialMeeting && typeof HKData !== 'undefined' && typeof HKData.pickDefaultLocalHorseNum === 'function')
            ? HKData.pickDefaultLocalHorseNum(initialMeeting.races[0])
            : (initialMeeting ? (initialMeeting.races[0].tipsterPicks[0] || 1) : 1),
          vehicle: 'horse',
          overseasMode: null,
          betCount: 0,
          pickedHorses: [],
          totalPrize: 0,
          racePrizeDelta: 0,
          wins: 0,
          balance: 10000
        }
      ],
      _meetingRef: initialMeeting || null
    };

    await new Promise((resolve, reject) => {
      client.subscribe(topics.toHost, { qos: 1 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    // 若房主網絡短暫閃斷後自動重連，立即重新訂閱並廣播最新房間狀態
    client.on('connect', () => {
      if (role !== 'host' || !room) return;
      try { client.subscribe(topics.toHost, { qos: 1 }); } catch (_) {}
      _syncRoomToAll();
    });

    client.on('message', (topic, buf) => {
      if (topic !== topics.toHost || !room) return;
      let msg = null;
      try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
      if (!msg || !msg.from) return;
      _handleHostMessage(msg);
    });

    // 高頻 2 秒心跳 + 攜帶 phase/raceIdx/seq 供客端自動偵測完賽並補齊結果！
    heartbeatTimer = setInterval(() => {
      if (role !== 'host' || !room) return;
      _broadcast({
        type: 'hb',
        ts: Date.now(),
        seq: room.seq || 0,
        meetingSeq: room.meetingSeq || 1,
        pCount: room.players.length,
        phase: room.phase,
        raceIdx: room.currentRaceIdx
      }, 0);
      const now = Date.now();
      // 賽事進行中給予 24 秒寬限期 (防手機短暫訊號閃斷被誤踢)，大廳維持 12 秒快速反應離房！
      const timeoutMs = room.phase === 'racing' ? 24000 : 12000;
      const droppedNames = [];
      room.players = room.players.filter(p => {
        if (p.isHost) return true;
        const last = guestLastSeen.get(p.id) || now;
        if (now - last > timeoutMs) {
          guestLastSeen.delete(p.id);
          droppedNames.push(p.name);
          return false;
        }
        return true;
      });
      if (droppedNames.length > 0) {
        _syncRoomToAll();
        _emitRoomNotice(`⚠️ ${droppedNames.join('、')} 連線中斷，已自動離開房間 (${room.players.length}/${MAX_PLAYERS})`);
      }
    }, 2000);

    callbacks.onStatus(`房間 ${roomCode} 已開啟（${BROKERS[conn.brokerKey].name}，跨網絡秒連）`);
    callbacks.onRoomUpdate(room);
    return room;
  }

  function _handleHostMessage(msg) {
    const pid = msg.from;
    guestLastSeen.set(pid, Date.now());

    if (msg.type === 'hb') return;

    if (msg.type === 'sync_req') {
      const existing = room.players.find(p => p.id === pid);
      if (existing) {
        const wireRoom = _cleanRoomForWire(room);
        const needFreshMeeting = Boolean(msg.needMeeting)
          || (typeof msg.meetingSeq === 'number' && msg.meetingSeq !== (room.meetingSeq || 1));
        if (needFreshMeeting && room._meetingRef) {
          _sendToPlayer(pid, {
            type: 'meeting_sync',
            meeting: _cleanMeetingForWire(room._meetingRef),
            currentRaceIdx: room.currentRaceIdx,
            meetingSeq: room.meetingSeq || 1
          }, 1);
        }
        _sendToPlayer(pid, { type: 'room_state', room: wireRoom }, 1);
        // 若房主已完賽、已進下一場或已入頒獎台，主動補發精簡狀態，徹底根治卡在賽場或舊賽果頁！
        if (room.phase === 'results' && lastFinishedRace) {
          _sendToPlayer(pid, { type: 'race_finish', outcome: lastFinishedRace.outcome, room: wireRoom }, 1);
        } else if (room.phase === 'podium') {
          _sendToPlayer(pid, { type: 'day_podium', room: wireRoom }, 1);
        } else if (room.phase === 'lobby' && !needFreshMeeting && typeof msg.raceIdx === 'number' && msg.raceIdx !== room.currentRaceIdx) {
          _sendToPlayer(pid, {
            type: 'race_advance',
            currentRaceIdx: room.currentRaceIdx,
            meetingSeq: room.meetingSeq || 1,
            room: wireRoom
          }, 1);
        }
      } else {
        _sendToPlayer(pid, { type: 'kicked', reason: '你因切換背景或斷線已離開房間，請重新加入。' }, 1);
      }
      return;
    }

    if (msg.type === 'finish_sync_req') {
      const existing = room.players.find(p => p.id === pid);
      if (existing) {
        const wireRoom = _cleanRoomForWire(room);
        if (lastFinishedRace && (room.phase === 'results' || msg.raceIdx === lastFinishedRace.raceIdx)) {
          _sendToPlayer(pid, { type: 'race_finish', outcome: lastFinishedRace.outcome, room: wireRoom }, 1);
        } else if (room.phase === 'podium') {
          _sendToPlayer(pid, { type: 'day_podium', room: wireRoom }, 1);
        } else if (room.phase === 'lobby') {
          _sendToPlayer(pid, {
            type: 'race_advance',
            currentRaceIdx: room.currentRaceIdx,
            meetingSeq: room.meetingSeq || 1,
            room: wireRoom
          }, 1);
          _sendToPlayer(pid, { type: 'room_state', room: wireRoom }, 1);
        } else {
          _sendToPlayer(pid, { type: 'room_state', room: wireRoom }, 1);
        }
      }
      return;
    }

    if (msg.type === 'bye') {
      // 若為手動按離開 (explicit: true) 或非比賽中才立即移出；比賽中途若因網絡閃斷觸發 Last Will，留待 24 秒寬限讓其無縫重連！
      if (!msg.explicit && room.phase === 'racing') return;
      guestLastSeen.delete(pid);
      const leaving = room.players.find(p => p.id === pid);
      if (leaving) {
        room.players = room.players.filter(p => p.id !== pid);
        _syncRoomToAll();
        _emitRoomNotice(`🚪 ${leaving.name} 離開了房間 (${room.players.length}/${MAX_PLAYERS})`);
      }
      return;
    }

    if (msg.type === 'hello') {
      // 若同一玩家重送 hello，直接重送最新狀態即可
      const existing = room.players.find(p => p.id === pid);
      if (existing) {
        if (room._meetingRef) {
          _sendToPlayer(pid, {
            type: 'meeting_sync',
            meeting: _cleanMeetingForWire(room._meetingRef),
            currentRaceIdx: room.currentRaceIdx,
            meetingSeq: room.meetingSeq || 1
          }, 1);
        }
        _sendToPlayer(pid, { type: 'room_state', room: _cleanRoomForWire(room) }, 1);
        return;
      }

      if (room.players.length >= MAX_PLAYERS) {
        _sendToPlayer(pid, { type: 'reject', reason: '房間已滿（最多 4 人）！' }, 1);
        return;
      }
      if (room.locked) {
        _sendToPlayer(pid, { type: 'reject', reason: '該房間賽日已開跑並鎖定，請等待本賽日 8 場賽事完結後再加入！' }, 1);
        return;
      }

      const takenMounts = new Set(room.players.map(p => p.mountNum));
      const curRaceRef = room._meetingRef && room._meetingRef.races ? room._meetingRef.races[room.currentRaceIdx] : null;
      let defaultMount = (curRaceRef && typeof HKData !== 'undefined' && typeof HKData.pickDefaultLocalHorseNum === 'function')
        ? HKData.pickDefaultLocalHorseNum(curRaceRef, takenMounts)
        : 1;
      if (!curRaceRef) {
        while (takenMounts.has(defaultMount) && defaultMount < 12) defaultMount++;
      }

      const joinName = (msg.name || '玩家').trim().slice(0, 12) || '玩家';
      room.players.push({
        id: pid,
        name: joinName,
        isHost: false,
        ready: false,
        mountNum: defaultMount,
        vehicle: 'horse',
        overseasMode: null,
        betCount: 0,
        pickedHorses: [],
        totalPrize: 0,
        racePrizeDelta: 0,
        wins: 0,
        balance: 10000
      });

      if (room._meetingRef) {
        _sendToPlayer(pid, {
          type: 'meeting_sync',
          meeting: _cleanMeetingForWire(room._meetingRef),
          currentRaceIdx: room.currentRaceIdx,
          meetingSeq: room.meetingSeq || 1
        }, 1);
      }
      _syncRoomToAll();
      _emitRoomNotice(`👋 ${joinName} 加入了房間 (${room.players.length}/${MAX_PLAYERS})`);
      return;
    }

    const player = room.players.find(p => p.id === pid);
    if (!player) return;

    if (msg.type === 'set_ready') {
      const prevReady = player.ready;
      player.ready = Boolean(msg.ready);
      if (typeof msg.betCount === 'number') player.betCount = msg.betCount;
      if (Array.isArray(msg.pickedHorses)) {
        player.pickedHorses = Array.from(new Set(msg.pickedHorses.map(Number).filter(Boolean)));
      }
      _syncRoomToAll();
      if (prevReady !== player.ready) {
        _emitRoomNotice(player.ready
          ? `✅ ${player.name} 已準備就緒！`
          : `⏳ ${player.name} 取消了準備`);
      }
    } else if (msg.type === 'sync_picks') {
      if (typeof msg.betCount === 'number') player.betCount = msg.betCount;
      if (Array.isArray(msg.pickedHorses)) {
        player.pickedHorses = Array.from(new Set(msg.pickedHorses.map(Number).filter(Boolean)));
      }
      _syncRoomToAll();
    } else if (msg.type === 'pick_mount') {
      const num = Number(msg.horseNum);
      const ovMode = (msg.overseasMode === 'invited' || msg.overseasMode === 'buyout') ? msg.overseasMode : null;
      const alreadyTaken = room.players.some(p => p.id !== pid && p.mountNum === num);
      if (alreadyTaken) {
        _sendToPlayer(pid, { type: 'mount_rejected', horseNum: num, reason: `${num}號馬已被其他玩家揀選，請改選另一匹座騎！` }, 1);
      } else {
        player.mountNum = num;
        player.overseasMode = ovMode;
        _syncRoomToAll();
        if (ovMode === 'invited') {
          _emitRoomNotice(`📩 ${player.name} 獲外隊練馬師誠邀擔任 ${num}號主戰騎師！`);
        } else if (ovMode === 'buyout') {
          _emitRoomNotice(`💰 ${player.name} 斥資買起 ${num}號外隊強豪策騎權！`);
        }
      }
    } else if (msg.type === 'pick_vehicle') {
      const v = (msg.vehicle === 'moto' || msg.vehicle === 'f1') ? msg.vehicle : 'horse';
      player.vehicle = v;
      _syncRoomToAll();
      if (v !== 'horse') {
        _emitRoomNotice(`🤡 ${player.name} 切換成搞怪載具：${v === 'f1' ? '🏎️ F1跑車' : '🏍️ 電單車'}（本場無獎金）`);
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
    sentUnloadBye = false;

    myName = (playerName || '馬迷').trim().slice(0, 12) || '馬迷';
    const brokerKey = BROKERS[cleanCode[0]] ? cleanCode[0] : 'E';
    callbacks.onStatus(`正在透過 ${BROKERS[brokerKey].name} 連線房間 ${cleanCode}...`);

    const cid = randomId('hkr');
    const topics = getTopics(cleanCode);
    const conn = await _connectBroker(brokerKey, {
      clientId: cid,
      will: { topic: topics.toHost, payload: { type: 'bye', from: cid } }
    });
    client = conn.client;
    role = 'guest';
    myId = conn.clientId;
    roomCode = cleanCode;
    hostLastSeen = Date.now();

    const myTopic = topics.toPlayer(myId);

    await new Promise((resolve, reject) => {
      client.subscribe([topics.toAll, myTopic], { qos: 1 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    // 若客端網絡閃斷後重連，自動重新訂閱並請求房主同步最新成員與賽果狀態
    client.on('connect', () => {
      if (role !== 'guest' || !roomCode) return;
      try { client.subscribe([topics.toAll, myTopic], { qos: 1 }); } catch (_) {}
      if (room) _sendToHost({ type: 'sync_req', raceIdx: room.currentRaceIdx }, 1);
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
        finishReject(`找不到房間「${cleanCode}」或房主暫不在線，請確認房號及房主已開啟房間（並重新整理頁面）。`);
      }, 11000);

      client.on('message', (topic, buf) => {
        if (topic !== topics.toAll && topic !== myTopic) return;
        let msg = null;
        try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
        if (!msg || typeof msg !== 'object') return;
        hostLastSeen = Date.now();

        if (msg.type === 'hb') {
          // 自癒檢查：偵測房主已進入完賽/下一場/頒獎台或人數變動時，立即主動補齊狀態！
          if (room) {
            const hostFinishedThisRace = msg.phase === 'results' && guestFinishedRaceIdx !== msg.raceIdx;
            const phaseOrSeqDrift = (msg.seq && msg.seq > (room.seq || 0))
              || (msg.meetingSeq && msg.meetingSeq !== (room.meetingSeq || 1))
              || (typeof msg.pCount === 'number' && msg.pCount !== room.players.length)
              || (msg.phase && msg.phase !== room.phase)
              || (typeof msg.raceIdx === 'number' && msg.raceIdx !== room.currentRaceIdx);
            if (hostFinishedThisRace) {
              requestFinishSync(msg.raceIdx);
            } else if (phaseOrSeqDrift) {
              _sendToHost({
                type: 'sync_req',
                raceIdx: room.currentRaceIdx,
                meetingSeq: room.meetingSeq || 1
              }, 1);
            }
          }
          return;
        }

        if (msg.type === 'host_bye') {
          callbacks.onDisconnect('房主已關閉房間，已返回單人模式。');
          leaveRoom(true);
          return;
        }

        if (msg.type === 'kicked') {
          callbacks.onDisconnect(msg.reason || '已與房間中斷連線，返回單人模式。');
          leaveRoom(true);
          return;
        }

        if (msg.type === 'reject') {
          finishReject(msg.reason || '無法加入該房間');
          return;
        }

        if (msg.type === 'room_notice') {
          callbacks.onRoomNotice(msg.text);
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
          callbacks.onMeetingSync(msg.meeting, msg.currentRaceIdx, msg.meetingSeq || 1);
        } else if (msg.type === 'race_advance') {
          if (msg.room) room = msg.room;
          if (room) callbacks.onRoomUpdate(room);
          callbacks.onRaceAdvance(msg.currentRaceIdx, msg.meetingSeq || (room ? room.meetingSeq : 1));
        } else if (msg.type === 'mount_rejected') {
          callbacks.onMountRejected(msg.horseNum, msg.reason);
          alert(msg.reason);
        } else if (msg.type === 'race_start') {
          guestFinishedRaceIdx = -1;
          callbacks.onRaceStart(msg);
        } else if (msg.type === 'race_frame') {
          if (remoteProxy) remoteProxy.applySnapshot(msg.snap);
          callbacks.onRaceFrame(msg.snap);
        } else if (msg.type === 'race_clock') {
          callbacks.onRaceClock(msg.t);
        } else if (msg.type === 'race_commentary') {
          const resolvedMsg = (typeof HKCommentary !== 'undefined' && typeof HKCommentary.resolveForViewer === 'function')
            ? HKCommentary.resolveForViewer(msg.msg, myId)
            : msg.msg;
          if (remoteProxy) remoteProxy.recordCommentary(resolvedMsg, msg.meta);
          callbacks.onRaceCommentary(resolvedMsg, msg.meta);
        } else if (msg.type === 'race_feedback') {
          callbacks.onRaceFeedback(msg.category, msg.ev);
        } else if (msg.type === 'race_finish') {
          room = msg.room;
          const finishedIdx = (msg.outcome && typeof msg.outcome.raceIdx === 'number')
            ? msg.outcome.raceIdx
            : (room ? room.currentRaceIdx : -1);
          const alreadyProcessed = (finishedIdx >= 0 && guestFinishedRaceIdx === finishedIdx);
          guestFinishedRaceIdx = finishedIdx;
          // 將客端本地錄製的重播影格補進 outcome，減少聯機封包體積同時保留完整 60fps 重播！
          const fullOutcome = { ...msg.outcome };
          if (!fullOutcome.replayData && remoteProxy) {
            fullOutcome.replayData = remoteProxy.exportLocalReplayData(msg.outcome.results);
          }
          callbacks.onRoomUpdate(room);
          if (!alreadyProcessed) {
            callbacks.onRaceFinish(fullOutcome);
          }
        } else if (msg.type === 'day_podium') {
          room = msg.room;
          callbacks.onRoomUpdate(room);
          callbacks.onDayPodium(room);
        }
      });

      // 立即發送 QoS 1 hello，並在未收到房主回覆前每 1.2 秒重試一次
      _sendToHost({ type: 'hello', name: myName }, 1);
      helloRetryTimer = setInterval(() => {
        if (!settled && role === 'guest') {
          _sendToHost({ type: 'hello', name: myName }, 1);
        }
      }, 1200);

      // 每 2 秒回報心跳給房主；房主超過 22 秒無訊號才主動斷線返單人 (抗手機切頁短暫訊號閃斷)
      heartbeatTimer = setInterval(() => {
        if (role !== 'guest' || !room) return;
        _sendToHost({ type: 'hb' }, 0);
        if (Date.now() - hostLastSeen > 22000) {
          callbacks.onDisconnect('與房主連線逾時，已返回單人模式。');
          leaveRoom(true);
        }
      }, 2000);
    });
  }

  function leaveRoom(silent = false) {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (helloRetryTimer) { clearInterval(helloRetryTimer); helloRetryTimer = null; }
    _clearFinishRetries();

    const oldClient = client;
    const oldRole = role;
    const oldCode = roomCode;
    const oldId = myId;

    // 立即清理本地狀態讓介面零延遲切回單人
    client = null;
    guestLastSeen.clear();
    lastFinishedRace = null;
    guestFinishedRaceIdx = -1;
    role = null;
    myId = null;
    roomCode = null;
    room = null;
    remoteProxy = null;

    // 關鍵修正：先以 QoS 1 送出 bye/host_bye 並待封包送達 Broker 後再關閉連線，避免 end(true) 吃掉離房通知！
    if (oldClient) {
      if (oldClient.connected && oldCode && (oldRole === 'host' || oldRole === 'guest')) {
        const topics = getTopics(oldCode);
        const topic = oldRole === 'host' ? topics.toAll : topics.toHost;
        const payload = oldRole === 'host' ? { type: 'host_bye' } : { type: 'bye', from: oldId, explicit: true };
        let closed = false;
        const closeNow = (force) => {
          if (closed) return;
          closed = true;
          try { oldClient.end(force); } catch (_) {}
        };
        try {
          oldClient.publish(topic, JSON.stringify(payload), { qos: 1, retain: false }, () => closeNow(false));
        } catch (_) {
          closeNow(true);
        }
        setTimeout(() => closeNow(true), 350);
      } else {
        try { oldClient.end(true); } catch (_) {}
      }
    }

    if (!silent) callbacks.onRoomUpdate(null);
  }

  // 關閉瀏覽器分頁或手機切換/滑掉瀏覽器時，雙保險立即通知同房玩家 (支援 iOS Safari pagehide!)
  function _sendUnloadBye() {
    if (sentUnloadBye || !client || !client.connected || !roomCode) return;
    sentUnloadBye = true;
    try {
      if (role === 'host') _broadcast({ type: 'host_bye' }, 1);
      else if (role === 'guest') _sendToHost({ type: 'bye', explicit: true }, 1);
    } catch (_) {}
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', _sendUnloadBye);
    window.addEventListener('beforeunload', _sendUnloadBye);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && client && client.connected && room) {
        if (role === 'guest') {
          _sendToHost({ type: 'hb' }, 0);
          _sendToHost({ type: 'sync_req', raceIdx: room.currentRaceIdx }, 1);
        } else if (role === 'host') {
          _broadcast({ type: 'hb', ts: Date.now(), seq: room.seq || 0, pCount: room.players.length, phase: room.phase, raceIdx: room.currentRaceIdx }, 0);
        }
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
      room.meetingSeq = (room.meetingSeq || 1) + 1;
      room.currentRaceIdx = 0;
      room.dayFinished = false;
      room.phase = 'lobby';
      const firstRace = meeting && Array.isArray(meeting.races) ? meeting.races[0] : null;
      const used = new Set();
      room.players.forEach((p, i) => {
        p.totalPrize = 0;
        p.racePrizeDelta = 0;
        p.wins = 0;
        p.balance = 10000;
        p.ready = p.isHost;
        p.betCount = 0;
        p.pickedHorses = [];
        p.overseasMode = null;
        let mNum = (firstRace && typeof HKData !== 'undefined' && typeof HKData.pickDefaultLocalHorseNum === 'function')
          ? HKData.pickDefaultLocalHorseNum(firstRace, used)
          : (i + 1);
        while (used.has(mNum)) mNum++;
        used.add(mNum);
        p.mountNum = mNum;
      });
      _broadcast({
        type: 'meeting_sync',
        meeting: _cleanMeetingForWire(meeting),
        currentRaceIdx: 0,
        meetingSeq: room.meetingSeq
      }, 1);
    }
    _syncRoomToAll();
    return true;
  }

  function hostStartRace(raceIdx, race, raceSeed, hostPickedHorses = null) {
    if (role !== 'host' || !room) return null;
    // 嚴格開賽守衛：必須全體房內玩家皆已按下「準備就緒」方可開賽！
    if (getUnreadyPlayers().length > 0) return null;

    if (Array.isArray(hostPickedHorses)) {
      const hostP = room.players.find(p => p.id === myId);
      if (hostP) {
        hostP.pickedHorses = Array.from(new Set(hostPickedHorses.map(Number).filter(Boolean)));
      }
    }

    _clearFinishRetries();
    lastFinishedRace = null;
    room.locked = true; // 第 1 場開跑後鎖定直至全日 8 場完賽！
    room.phase = 'racing';
    room.currentRaceIdx = raceIdx;
    lastBroadcastMs = 0;

    const humanPlayers = [];
    if (room.mode === 'jockey') {
      const taken = new Set();
      room.players.forEach(p => {
        let m = p.mountNum || 1;
        const mHorse = race.horses.find(h => h.number === m);
        const lockedOverseas = Boolean(mHorse && mHorse.isOverseas && !p.overseasMode);
        if (!mHorse || taken.has(m) || lockedOverseas) {
          const freeLocal = race.horses.find(h => !h.isOverseas && !taken.has(h.number));
          const freeAny = race.horses.find(h => !taken.has(h.number));
          m = freeLocal ? freeLocal.number : (freeAny ? freeAny.number : 1);
          p.overseasMode = null;
        }
        taken.add(m);
        p.mountNum = m;
        humanPlayers.push({
          id: p.id,
          name: p.name,
          horseNum: m,
          vehicle: p.vehicle || 'horse',
          overseasMode: p.overseasMode || null
        });
      });
    }

    const roomBettors = room.mode === 'betting'
      ? room.players
          .filter(p => Array.isArray(p.pickedHorses) && p.pickedHorses.length > 0)
          .map(p => ({ id: p.id, name: p.name, horseNums: [...p.pickedHorses] }))
      : [];

    _syncRoomToAll();
    _broadcast({
      type: 'race_start',
      raceIdx,
      mode: room.mode,
      raceSeed,
      humanPlayers,
      roomBettors
    }, 1);
    return { humanPlayers, roomBettors };
  }

  function hostBroadcastFrame(engine) {
    if (role !== 'host' || !room) return;
    const now = performance.now();
    // 公眾下注模式：全員以同一組 raceSeed 本地 60fps 確定性運算，只需每 1.2 秒送出極輕量時鐘對齊，零延遲零卡頓！
    if (engine.mode === 'betting') {
      if (now - lastBroadcastMs < 1200) return;
      lastBroadcastMs = now;
      _broadcast({ type: 'race_clock', t: Math.round(engine.raceClockSec * 100) / 100 }, 0);
      return;
    }
    // 騎師實時對戰模式：每 75ms (~13.3Hz) 廣播精簡快照 (避開公共 Broker 限流，客端配合 60fps 速度推算與本地轉向預測仍極致順滑！)
    if (now - lastBroadcastMs < 75 && engine.phase !== 'finished') return;
    lastBroadcastMs = now;
    _broadcast({ type: 'race_frame', snap: engine.exportLiveSnapshot() }, 0);
  }

  function hostBroadcastCommentary(msg, meta) {
    if (role !== 'host') return;
    _broadcast({ type: 'race_commentary', msg, meta }, 0);
  }

  function hostSendFeedback(playerId, category, ev) {
    _sendToPlayer(playerId, { type: 'race_feedback', category, ev }, 0);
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
          if (rep.rank === 1 && !rep.isExhibition) p.wins++;
        }
      });
    }

    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (room.currentRaceIdx + 1 >= totalRaces) {
      room.dayFinished = true;
      room.locked = false; // 全日完賽，解鎖房主設定！
    }

    // 超精簡完賽封包 (~1.3KB，縮小 90% 防丟包) + 房主本地快取 + 兩次自動備援補發確保 100% 參加者收到！
    const compactOutcome = _packOutcomeForWire(outcome, room.currentRaceIdx);
    lastFinishedRace = { raceIdx: room.currentRaceIdx, outcome: compactOutcome };

    _syncRoomToAll();
    const wireRoom = _cleanRoomForWire(room);
    const finishMsg = { type: 'race_finish', outcome: compactOutcome, room: wireRoom };
    _broadcast(finishMsg, 1);

    // 備援重送機制：防止客端剛巧於衝線瞬間網絡閃斷或 Broker 掉包 (客端已去重，不會重複彈出)
    _clearFinishRetries();
    const expectedIdx = room.currentRaceIdx;
    [950, 2600].forEach(delayMs => {
      const tid = setTimeout(() => {
        if (role !== 'host' || !room || room.phase !== 'results' || room.currentRaceIdx !== expectedIdx || !lastFinishedRace) return;
        _broadcast({ type: 'race_finish', outcome: lastFinishedRace.outcome, room: _cleanRoomForWire(room) }, 1);
      }, delayMs);
      finishRetryTimers.push(tid);
    });
  }

  function hostAdvanceRace(nextIdx) {
    if (role !== 'host' || !room) return;
    _clearFinishRetries();
    lastFinishedRace = null;
    const totalRaces = room._meetingRef ? room._meetingRef.races.length : 8;
    if (nextIdx >= totalRaces) {
      room.dayFinished = true;
      room.locked = false;
      room.phase = 'podium';
      const wireRoom = _cleanRoomForWire(room);
      _syncRoomToAll();
      _broadcast({ type: 'day_podium', room: wireRoom }, 1);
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
      p.pickedHorses = [];
      p.racePrizeDelta = 0;
      p.overseasMode = null;
      let m = (nextRace && typeof HKData !== 'undefined' && typeof HKData.pickDefaultLocalHorseNum === 'function')
        ? HKData.pickDefaultLocalHorseNum(nextRace, used)
        : (nextRace && nextRace.tipsterPicks[idx] ? nextRace.tipsterPicks[idx] : (idx + 1));
      while (used.has(m)) m++;
      used.add(m);
      p.mountNum = m;
    });
    _syncRoomToAll();
    // 只需廣播超輕量 race_advance (~600 bytes)，免重傳整份 8 場賽程表及重播影格，零掉包且保留客端第 1 場重播檔！
    _broadcast({
      type: 'race_advance',
      currentRaceIdx: nextIdx,
      meetingSeq: room.meetingSeq || 1,
      room: _cleanRoomForWire(room)
    }, 1);
  }

  // ==================== 通用 / 客端操作 API ====================
  function pickMount(horseNum, overseasMode = null) {
    if (!room) return false;
    const ovMode = (overseasMode === 'invited' || overseasMode === 'buyout') ? overseasMode : null;
    if (role === 'host') {
      const taken = room.players.some(p => p.id !== myId && p.mountNum === horseNum);
      if (taken) {
        alert(`${horseNum}號馬已被其他玩家揀選，請選另一匹座騎！`);
        return false;
      }
      const me = room.players.find(p => p.id === myId);
      if (me) {
        me.mountNum = horseNum;
        me.overseasMode = ovMode;
      }
      _syncRoomToAll();
      if (ovMode === 'invited') {
        _emitRoomNotice(`📩 ${myName} 獲外隊練馬師誠邀擔任 ${horseNum}號主戰騎師！`);
      } else if (ovMode === 'buyout') {
        _emitRoomNotice(`💰 ${myName} 斥資買起 ${horseNum}號外隊強豪策騎權！`);
      }
      return true;
    } else if (role === 'guest') {
      _sendToHost({ type: 'pick_mount', horseNum, overseasMode: ovMode }, 1);
      return true;
    }
    return false;
  }

  function pickVehicle(vehicleType) {
    const v = (vehicleType === 'moto' || vehicleType === 'f1') ? vehicleType : 'horse';
    if (!room) return;
    if (role === 'host') {
      const me = room.players.find(p => p.id === myId);
      if (me) me.vehicle = v;
      _syncRoomToAll();
      if (v !== 'horse') {
        _emitRoomNotice(`🤡 ${myName} 切換成搞怪載具：${v === 'f1' ? '🏎️ F1跑車' : '🏍️ 電單車'}（本場無獎金）`);
      }
    } else if (role === 'guest') {
      _sendToHost({ type: 'pick_vehicle', vehicle: v }, 1);
    }
  }

  function setMyReady(ready, betCount = 0, pickedHorses = null) {
    if (!room) return;
    const cleanPicks = Array.isArray(pickedHorses)
      ? Array.from(new Set(pickedHorses.map(Number).filter(Boolean)))
      : null;
    if (role === 'host') {
      const me = room.players.find(p => p.id === myId);
      if (me) {
        me.ready = Boolean(ready);
        me.betCount = betCount;
        if (cleanPicks !== null) me.pickedHorses = cleanPicks;
      }
      _syncRoomToAll();
    } else if (role === 'guest') {
      _sendToHost({ type: 'set_ready', ready: Boolean(ready), betCount, pickedHorses: cleanPicks }, 1);
    }
  }

  function syncMyBetPicks(betCount = 0, pickedHorses = []) {
    if (!room) return;
    const cleanPicks = Array.from(new Set((pickedHorses || []).map(Number).filter(Boolean)));
    if (role === 'host') {
      const me = room.players.find(p => p.id === myId);
      if (me) {
        me.betCount = betCount;
        me.pickedHorses = cleanPicks;
      }
      _syncRoomToAll();
    } else if (role === 'guest') {
      _sendToHost({ type: 'sync_picks', betCount, pickedHorses: cleanPicks }, 1);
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
      _sendToHost({ type: 'report_bet_prize', raceNumber, prizeWon: delta, balance }, 1);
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

  function requestFinishSync(raceIdx = null) {
    if (role !== 'guest' || !room) return;
    const now = Date.now();
    if (now - lastFinishReqMs < 900) return;
    lastFinishReqMs = now;
    _sendToHost({
      type: 'finish_sync_req',
      raceIdx: typeof raceIdx === 'number' ? raceIdx : room.currentRaceIdx
    }, 1);
  }

  function requestRoomSync(opts = {}) {
    if (role !== 'guest' || !room) return;
    _sendToHost({
      type: 'sync_req',
      raceIdx: room.currentRaceIdx,
      needMeeting: Boolean(opts.needMeeting),
      meetingSeq: typeof opts.meetingSeq === 'number' ? opts.meetingSeq : undefined
    }, 1);
  }

  function requestMeetingSync() {
    if (role !== 'guest' || !room) return;
    const now = Date.now();
    if (now - lastFinishReqMs < 900) return;
    lastFinishReqMs = now;
    _sendToHost({ type: 'sync_req', raceIdx: room.currentRaceIdx, needMeeting: true }, 1);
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
      hostFinished: false,
      finishOutcomePending: false,
      lastSnapMs: performance.now(),
      lastStallSyncMs: 0,
      input: { up: false, down: false, hold: false, urge: false },
      particles: [],
      localReplayFrames: [],
      localReplayEvents: [],
      runners: race.horses.map(h => {
        const hm = (humanPlayers || []).find(hp => hp.horseNum === h.number);
        return {
          horse: h,
          isPlayer: Boolean(hm && hm.id === localPlayerId),
          vehicle: (hm && (hm.vehicle === 'moto' || hm.vehicle === 'f1')) ? hm.vehicle : 'horse',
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

      recordCommentary(msg, meta = {}) {
        this.localReplayEvents.push({
          t: Math.round(this.raceClockSec * 100) / 100,
          msg,
          priority: (meta && meta.priority) ?? 2,
          excitement: (meta && meta.excitement) ?? 0.5
        });
      },

      applySnapshot(snap) {
        if (!snap) return;
        this.lastSnapMs = performance.now();
        const prevPhase = this.phase;
        if (snap.ph === 'finished') {
          this.hostFinished = true;
          const myRunner = this.getPlayerRunner();
          // 若客端畫面上的座騎尚未視覺衝過終點線，先維持 running 讓座騎完整衝過終點再收韁！
          if (myRunner && myRunner.x < this.race.distance - 0.2) {
            if (this.phase === 'countdown') this.phase = 'running';
          } else {
            this.phase = 'finished';
            HKSound.stopRaceAmbience();
          }
        } else {
          this.phase = snap.ph;
        }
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
        const vehicleMap = {};
        this.runners.forEach(r => {
          if (r.vehicle === 'moto' || r.vehicle === 'f1') vehicleMap[r.horse.number] = r.vehicle;
        });
        return {
          race: this.race,
          mode: this.mode,
          playerHorseNum: this.playerHorseNum,
          vehicleMap,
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

        // 速度推算 (Dead-Reckoning)：封包到達空檔間以真實速度持續 60fps 推進馬匹；
        // 若房主尚未完賽但逾 2.5 秒無新影格，才自動平緩停步並請求同步，絕不在玩家衝線前誤煞車！
        const nowPerf = performance.now();
        const sinceSnapMs = nowPerf - (this.lastSnapMs || nowPerf);
        const awaitingFinishCross = Boolean(this.hostFinished || this.finishOutcomePending);
        const isStalled = this.phase !== 'finished' && !awaitingFinishCross && sinceSnapMs > 2500;
        const missingFinishPacket = this.hostFinished && !this.finishOutcomePending && sinceSnapMs > 2500;
        if ((isStalled || missingFinishPacket) && nowPerf - (this.lastStallSyncMs || 0) > 2000) {
          this.lastStallSyncMs = nowPerf;
          requestFinishSync();
          if (isStalled) requestRoomSync();
        }

        const speedMult = this.phase === 'photo_slowmo' ? 0.35 : 1.0;
        const simDt = clamped * 2.45 * speedMult; // 與 engine.js TIME_SCALE 同步
        if (this.phase !== 'finished' && !isStalled) {
          this.raceClockSec += simDt;
        }

        const posBlend = Math.min(1, clamped * 8.5);
        const laneBlend = Math.min(1, clamped * 9.5);
        const myLaneBlend = Math.min(1, clamped * 4.5); // 自己座騎優先吃本地即時轉向預測
        const maxPostFinishX = this.race.distance + 48;

        for (const r of this.runners) {
          const visuallyCrossed = r.x >= this.race.distance;
          // 只有「已視覺衝過終點線」或「真實斷流逾時」才收韁減速；未過線前絕不提前煞車！
          if (visuallyCrossed) {
            r.speed = Math.max(0, r.speed * (1 - clamped * 2.1));
          } else if (isStalled) {
            r.speed = Math.max(0, r.speed * (1 - clamped * 3.2));
          } else if (awaitingFinishCross && r.speed < 12.5) {
            // 房主已回傳完賽、但客端馬匹正衝刺最後數米：保持流暢步速衝過終點拱門
            r.speed = Math.max(r.speed, 13.0);
          }

          // 1. 連續速度積分 (本機位置與目標位置同步往前跑，過終點後限制於收韁區內)
          const stepX = r.speed * simDt * (visuallyCrossed ? 0.65 : 1.0);
          r.x = Math.min(maxPostFinishX, r.x + stepX);
          r.targetX = Math.min(maxPostFinishX, r.targetX + stepX);
          r.stridePhase += r.speed * clamped * (visuallyCrossed ? 0.85 : 1.45);

          // 2. 平滑校正與房主之間的細微網絡誤差 (衝線收尾時不瞬間跳越終點線，讓過線畫面自然完整)
          const dxErr = r.targetX - r.x;
          const snapThreshold = awaitingFinishCross ? 36 : 10;
          if (Math.abs(dxErr) > snapThreshold) r.x = r.targetX;
          else r.x += dxErr * posBlend;

          // 3. 自己座騎採用 0ms 本地移欄預測，衝過終點前手機操控即時跟手！
          if (r.isPlayer && !visuallyCrossed) {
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
    getUnreadyPlayers,
    areAllPlayersReady,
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
    pickVehicle,
    setMyReady,
    syncMyBetPicks,
    reportBetPrize,
    sendGuestInput,
    sendGuestAction,
    requestFinishSync,
    requestRoomSync,
    requestMeetingSync,
    createRemoteProxy
  };
})();
