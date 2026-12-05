// ============================================================
// 香江駿馬 - 主應用程式控制器 (js/app.js)
// 串聯：賽前排位表、公眾下注模式、騎師下場模式、實時動畫循環、派彩與存檔
// ============================================================

(() => {
  const SAVE_KEY = 'hk_racing_sim_save_v1';
  const SESSION_SAVE_KEY = 'hk_racing_sim_session_v1';

  // 持久化玩家資料
  function normalizeProfile(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      return {
        balance: 10000,
        raceNumber: 1,
        jockeyRides: 0,
        jockeyWins: 0,
        jockeyPlaces: 0,
        jockeyEarnings: 0,
        betTotalStake: 0,
        betTotalReturn: 0,
        history: []
      };
    }
    return {
      balance: typeof parsed.balance === 'number' && Number.isFinite(parsed.balance) ? Math.max(0, Math.round(parsed.balance)) : 10000,
      raceNumber: parsed.raceNumber || 1,
      jockeyRides: Number(parsed.jockeyRides) || 0,
      jockeyWins: Number(parsed.jockeyWins) || 0,
      jockeyPlaces: Number(parsed.jockeyPlaces) || 0,
      jockeyEarnings: Number(parsed.jockeyEarnings) || 0,
      betTotalStake: Number(parsed.betTotalStake) || 0,
      betTotalReturn: Number(parsed.betTotalReturn) || 0,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 40) : []
    };
  }

  function loadProfile() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) return normalizeProfile(JSON.parse(raw));
    } catch (_) {}
    return normalizeProfile(null);
  }

  function saveProfile() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state.profile));
      state.lastSavedAt = Date.now();
    } catch (_) {}
  }

  function buildSessionPayload() {
    if (!state.meeting || !Array.isArray(state.meeting.races)) return null;
    // 移除大型重播影格避免超逾 localStorage 空間，並把若中途關閉的 racing 場次回復為 open
    const cleanRaces = state.meeting.races.map(r => {
      const { savedReplayBundle, ...rest } = r;
      return {
        ...rest,
        status: rest.status === 'racing' ? 'open' : rest.status
      };
    });
    return {
      version: 1,
      savedAt: Date.now(),
      mode: state.mode,
      jockeyViewMode: state.jockeyViewMode,
      meetingTemplateId: state.meetingTemplateId,
      currentRaceIdx: state.currentRaceIdx,
      meeting: {
        ...state.meeting,
        races: cleanRaces
      },
      tickets: state.tickets || [],
      allUpTickets: state.allUpTickets || [],
      allUpDraftLegs: state.allUpDraftLegs || [],
      overseasBuyouts: state.overseasBuyouts || {},
      overseasInvites: state.overseasInvites || {}
    };
  }

  function saveSessionState() {
    if (isMpRoom() || !state.meeting) return;
    try {
      const payload = buildSessionPayload();
      if (payload) {
        localStorage.setItem(SESSION_SAVE_KEY, JSON.stringify(payload));
        state.lastSavedAt = payload.savedAt;
      }
    } catch (_) {}
  }

  function saveAllProgress() {
    if (isMpRoom()) return;
    saveProfile();
    saveSessionState();
  }

  function applySessionPayload(parsed) {
    if (!parsed || !parsed.meeting || !Array.isArray(parsed.meeting.races) || parsed.meeting.races.length === 0) {
      return false;
    }
    state.mode = parsed.mode === 'jockey' ? 'jockey' : 'betting';
    state.jockeyViewMode = parsed.jockeyViewMode === 'side' ? 'side' : 'fpv';
    state.meetingTemplateId = parsed.meetingTemplateId || parsed.meeting.templateId || 'hkir';
    state.meeting = parsed.meeting;
    state.meeting.races.forEach(r => {
      if (r.status === 'racing') r.status = 'open';
    });
    const maxIdx = state.meeting.races.length - 1;
    state.currentRaceIdx = Math.max(0, Math.min(maxIdx, Number(parsed.currentRaceIdx) || 0));
    state.viewingRaceIdx = state.currentRaceIdx;
    state.tickets = Array.isArray(parsed.tickets) ? parsed.tickets : [];
    state.allUpTickets = Array.isArray(parsed.allUpTickets) ? parsed.allUpTickets : [];
    state.allUpDraftLegs = Array.isArray(parsed.allUpDraftLegs) ? parsed.allUpDraftLegs : [];
    state.overseasBuyouts = (parsed.overseasBuyouts && typeof parsed.overseasBuyouts === 'object') ? parsed.overseasBuyouts : {};
    state.overseasInvites = (parsed.overseasInvites && typeof parsed.overseasInvites === 'object') ? parsed.overseasInvites : {};
    state.lastSavedAt = parsed.savedAt || Date.now();

    const sel = $('select-meeting');
    if (sel) sel.value = state.meetingTemplateId;
    syncViewModeUI();
    viewRaceByIndex(state.currentRaceIdx, true);
    updateTopbar();
    return true;
  }

  function restoreSavedSession() {
    try {
      const raw = localStorage.getItem(SESSION_SAVE_KEY);
      if (!raw) return false;
      return applySessionPayload(JSON.parse(raw));
    } catch (_) {
      return false;
    }
  }

  // 全域狀態
  const state = {
    profile: loadProfile(),
    mode: 'betting', // 'betting' | 'jockey'
    meetingTemplateId: 'hkir',
    meeting: null,
    currentRaceIdx: 0,     // 本日下一場即將開跑的場次索引 (0..7)
    viewingRaceIdx: 0,     // 目前於大堂檢視的場次索引 (可預覽未來場次選過關)
    scheduleExpanded: false,
    race: null,            // 目前顯示中的場次 (等同 meeting.races[viewingRaceIdx])
    inspectedHorseNum: 1,
    jockeyMountNum: 1,
    jockeyVehicle: 'horse', // 'horse' (正式賽馬) | 'moto' (搞怪電單車・無獎金) | 'f1' (搞怪F1跑車・無獎金)
    overseasBuyouts: {},    // key: raceKey -> [{ horseNum, cost }] (已買起策騎權的外隊馬)
    overseasInvites: {},    // key: raceKey -> { horseNum, status: 'pending'|'accepted'|'declined'|'none', evaluatedAtWins }
    jockeyViewMode: 'fpv', // 'fpv' (騎師第一人稱視角) | 'side' (橫向電視視角)
    paceMode: 'cruise',    // 'hold' (留力) | 'cruise' (順跑) | 'urge' (推騎) — 一鍵切換，毋須長按！
    // 下注模式暫存
    betType: 'WIN',
    betPicks: [],
    betStake: 100,
    tickets: [],           // 本場單場注單 { id, raceNumber, type, picks, stake, estOdds }
    // 混合過關 (All-Up) 狀態
    allUpPool: 'WIN',      // 本關彩池 'WIN' | 'PLACE'
    allUpDraftLegs: [],    // 正在組裝的過關關次 [{ raceNumber, raceName, distance, pool, horseNumber, horseName, estOdds }]
    allUpTickets: [],      // 本日已確認的過關注單 (跨場追蹤至完賽)
    // 進行中引擎
    engine: null,
    renderer: null,
    rafId: null,
    raceLoopToken: 0,
    finishFallbackTimer: null,
    finishWaitInterval: null,
    pendingMpOutcome: null,
    lastFrameTime: 0,
    oddsTimer: null,
    toastTimer: null,
    mpNoticeTimer: null,
    // 終點影相與賽後重播狀態
    lastOutcome: null,
    activeReplayBundle: null,
    replayVoiceOn: true,
    lastSavedAt: null,
    pfZoom: 1,
    pfHighContrast: false,
    replayController: null,
    // 4 人聯機對戰專屬狀態
    mpBalance: 10000,
    mpCreateMode: 'betting',
    mpPodiumMode: 'betting',
    mpMyReady: false,
    mpMeetingSeq: 0,
    raceResultsShown: false,
    wheelWhipNotified: false
  };

  // DOM 參考
  const $ = (id) => document.getElementById(id);

  function fmtMoney(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function isMpRoom() {
    return typeof HKMultiplayer !== 'undefined' && HKMultiplayer.isInRoom();
  }
  function isMpHost() {
    return typeof HKMultiplayer !== 'undefined' && HKMultiplayer.isHost();
  }
  function isMpGuest() {
    return typeof HKMultiplayer !== 'undefined' && HKMultiplayer.isGuest();
  }
  function getActiveBalance() {
    return isMpRoom() ? state.mpBalance : state.profile.balance;
  }
  function setActiveBalance(val) {
    if (isMpRoom()) {
      state.mpBalance = Math.max(0, Math.round(val));
    } else {
      state.profile.balance = Math.max(0, Math.round(val));
      saveProfile();
    }
  }
  function isMpSettingsLocked() {
    if (!isMpRoom()) return false;
    if (isMpGuest()) return true;
    const rm = HKMultiplayer.getRoom();
    return Boolean(rm && rm.locked);
  }

  // 動態同步所有賽馬日下拉選單 (讓後台新增或修改的賽馬日即時於遊戲內生效！)
  function populateMeetingSelects() {
    const tpls = (typeof HKData !== 'undefined' && Array.isArray(HKData.MEETING_TEMPLATES)) ? HKData.MEETING_TEMPLATES : [];
    if (!tpls.length) return;
    const iconFor = (t) => {
      if (t.isRandom) return '🎲';
      if (t.isNight) return '🌃';
      if (t.id === 'hkir') return '🇭🇰';
      if (t.id === 'champions') return '🏆';
      if (t.id === 'derby') return '👑';
      return '🏟️';
    };
    ['select-meeting', 'mp-create-meeting', 'podium-next-meeting'].forEach(id => {
      const sel = $(id);
      if (!sel) return;
      const curVal = sel.value || state.meetingTemplateId;
      sel.innerHTML = tpls.map(t => {
        const raceCnt = t.isRandom ? 8 : (Array.isArray(t.races) ? t.races.length : 8);
        const label = `${iconFor(t)} ${t.venueLabel ? t.venueLabel.replace(/\s*\(隨機\)/, '') + '・' : ''}${t.name} (${raceCnt}場)`;
        return `<option value="${t.id}">${label}</option>`;
      }).join('');
      if (tpls.some(t => t.id === curVal)) sel.value = curVal;
      else sel.value = tpls[0].id;
    });
  }

  // ==================== 初始化 ====================
  function init() {
    populateMeetingSelects();
    state.renderer = new HKRaceRenderer.RaceRenderer($('race-canvas'));
    state.renderer.setViewMode(state.jockeyViewMode);
    initVoiceSystem();
    initMultiplayerSystem();
    bindEvents();
    syncViewModeUI();
    // 啟動時自動回復上次未完成的賽馬日、餘額、過關單及遊玩進度，關閉網頁絕不重置！
    if (!restoreSavedSession()) {
      startNewMeeting(state.meetingTemplateId);
    }
    updateTopbar();
    startOddsTicker();
    checkInviteUrlParam();
  }

  function getCurrentRace() {
    if (!state.meeting) return null;
    return state.meeting.races[state.currentRaceIdx] || state.meeting.races[0];
  }

  function getMyCurrentRaceBackedNums(targetRace = null) {
    const r = targetRace || getCurrentRace();
    if (!r || state.mode !== 'betting') return [];
    const set = new Set();
    state.tickets.forEach(t => {
      if (t.raceNumber === r.raceNumber) t.picks.forEach(n => set.add(n));
    });
    state.allUpTickets.filter(t => t.status === 'active').forEach(t => {
      t.legs.forEach(l => {
        if (l.raceNumber === r.raceNumber && l.status === 'pending') {
          set.add(l.horseNumber);
        }
      });
    });
    return Array.from(set);
  }

  function syncMyMpBets() {
    if (!isMpRoom()) return;
    const betCnt = state.tickets.length + state.allUpTickets.filter(x => x.status === 'active').length;
    HKMultiplayer.syncMyBetPicks(betCnt, getMyCurrentRaceBackedNums());
  }

  function showMpRoomNotice(text) {
    const el = $('mp-room-notice');
    if (!el || !text) return;
    el.textContent = text;
    el.classList.remove('hidden');
    try { HKSound.playClick(); } catch (_) {}
    if (state.mpNoticeTimer) clearTimeout(state.mpNoticeTimer);
    state.mpNoticeTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 5200);
  }

  // 初始化廣東話語音旁述系統與語音選單
  function initVoiceSystem() {
    if (typeof HKCommentary === 'undefined') return;
    HKCommentary.setSpeakingCallback((speaking) => {
      const eq = $('voice-eq');
      if (eq) eq.classList.toggle('speaking', speaking);
      const req = $('replay-voice-eq');
      if (req) req.classList.toggle('speaking', speaking);
    });
    populateVoiceSelect();
    window.addEventListener('hk-voices-ready', populateVoiceSelect);
    updateVoiceButtonUI();
  }

  function populateVoiceSelect() {
    const sel = $('select-voice');
    if (!sel || typeof HKCommentary === 'undefined') return;
    if (!HKCommentary.supported) {
      sel.innerHTML = '<option>瀏覽器不支援語音</option>';
      sel.disabled = true;
      return;
    }
    const list = HKCommentary.getVoices();
    if (!list.length) {
      sel.innerHTML = '<option value="">預設廣東話 (zh-HK)</option>';
      return;
    }
    const current = HKCommentary.getSelectedVoice();
    sel.innerHTML = list.map(v => {
      const hkTag = HKCommentary.isHKVoice(v) ? '🇭🇰 粵語・' : '';
      const selected = current && v.voiceURI === current.voiceURI ? 'selected' : '';
      return `<option value="${v.voiceURI}" ${selected}>${hkTag}${v.name}</option>`;
    }).join('');
  }

  function updateVoiceButtonUI() {
    const btn = $('btn-voice-toggle');
    if (!btn || typeof HKCommentary === 'undefined') return;
    const on = HKCommentary.isEnabled();
    btn.textContent = on ? '🎙️ 旁述開' : '🎙️ 旁述關';
    btn.classList.toggle('active-pill', on);
  }

  // 同步「第一人稱視角」與「橫向視角」的按鈕文字與操控指南
  function syncViewModeUI() {
    const isFpv = state.jockeyViewMode === 'fpv';
    if (state.renderer) state.renderer.setViewMode(state.jockeyViewMode);

    const btnFpv = $('btn-pref-fpv');
    const btnSide = $('btn-pref-side');
    if (btnFpv) btnFpv.classList.toggle('active', isFpv);
    if (btnSide) btnSide.classList.toggle('active', !isFpv);

    const liveBtn = $('btn-toggle-fpv-live');
    if (liveBtn) {
      liveBtn.textContent = isFpv ? '👁️ 第一人稱 [V]' : '📺 橫向視角 [V]';
      liveBtn.classList.toggle('active', isFpv);
    }

    // 賽前說明文字同步
    const guide = $('jockey-controls-guide');
    const list = $('jockey-controls-list');
    if (guide && list) {
      guide.querySelector('h4').textContent = isFpv
        ? '🎮 策騎操控說明 (第一人稱視角)'
        : '🎮 策騎操控說明 (電視橫向視角)';
      list.innerHTML = isFpv
        ? `
          <li><kbd>Space</kbd> <strong>開閘反應 & 節奏打鞭</strong>：開閘瞬間按下搶先彈出；中段對準黃金區間打鞭加速。</li>
          <li>🔥 <strong>最後 200 米「車輪鞭」解鎖</strong>：進入最後 200 米免睇節奏條且無上限，狂按 <kbd>Space</kbd> 必出完美打鞭，後上／中置馬爆發最強！</li>
          <li><kbd>←</kbd> <kbd>→</kbd> 或 <kbd>A</kbd> <kbd>D</kbd> <strong>左右移欄走位</strong>：香港右轉賽道向右貼近純白內欄慳位、向左移出外疊望空衝刺。</li>
          <li><kbd>↑</kbd> / <kbd>W</kbd> <strong>推騎</strong> ・ <kbd>↓</kbd> / <kbd>S</kbd> <strong>收韁留力</strong>：躲於前馬後「遮擋」回氣更快，留力入直路後勁驚人！</li>
          <li><kbd>V</kbd> <strong>即時切換視角</strong>：隨時於「第一人稱」與「橫向視角」之間切換。</li>
        `
        : `
          <li><kbd>Space</kbd> <strong>開閘反應 & 節奏打鞭</strong>：開閘瞬間按下搶先彈出；直路對準黃金區間打鞭加速。</li>
          <li>🔥 <strong>最後 200 米「車輪鞭」解鎖</strong>：進入最後 200 米無須管下鞭時機，狂按 <kbd>Space</kbd> 必中完美連打，極利後上馬反超！</li>
          <li><kbd>↑</kbd> <kbd>↓</kbd> 或 <kbd>W</kbd> <kbd>S</kbd> <strong>上下移欄走位</strong>：依鏡頭自動對應內外欄方向（對面直路內欄在下方，最後直路內欄在上方）。</li>
          <li><kbd>←</kbd> <kbd>→</kbd> 或 <kbd>A</kbd> <kbd>D</kbd> <strong>前推／收韁控速</strong>：順著馬匹奔跑方向按為推騎、反方向為收韁留力！</li>
          <li><kbd>V</kbd> <strong>即時切換視角</strong>：隨時切換至「騎師第一人稱視角」！</li>
        `;
    }

    // 賽中移欄雙鍵箭咀及標籤同步 (第一人稱香港右轉：左鍵=向外疊, 右鍵=向內欄；橫向視角：左鍵=向內欄, 右鍵=向外疊)
    const padIn = $('pad-inner');
    const padOut = $('pad-outer');
    const lblIn = $('lbl-pad-inner');
    const lblOut = $('lbl-pad-outer');
    if (padIn && padOut) {
      if (isFpv) {
        padIn.querySelector('.steer-arrow').textContent = '◀';
        padOut.querySelector('.steer-arrow').textContent = '▶';
        if (lblIn) lblIn.textContent = '向外疊';
        if (lblOut) lblOut.textContent = '向內欄';
        padIn.title = '移出外疊望空 (← / A)';
        padOut.title = '貼近內欄慳位 (→ / D)';
      } else {
        const ori = (state.renderer && typeof state.renderer.getSideViewOrientation === 'function')
          ? state.renderer.getSideViewOrientation()
          : { innerAtTop: true };
        padIn.querySelector('.steer-arrow').textContent = ori.innerAtTop ? '▲' : '▼';
        padOut.querySelector('.steer-arrow').textContent = ori.innerAtTop ? '▼' : '▲';
        if (lblIn) lblIn.textContent = '向內欄';
        if (lblOut) lblOut.textContent = '向外疊';
        padIn.title = '貼近內欄慳位';
        padOut.title = '移出外疊望空';
      }
    }

    // 切換視角時清空殘留移欄狀態，保留已選步速檔位
    if (state.engine) {
      state.engine.input.up = false;
      state.engine.input.down = false;
      applyPaceMode(state.paceMode);
      if (padIn) padIn.classList.remove('active');
      if (padOut) padOut.classList.remove('active');
    }
  }

  // 套用三段一鍵步速檔位 (留力 / 順跑 / 推騎)
  function applyPaceMode(mode) {
    state.paceMode = mode;
    document.querySelectorAll('.pace-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.pace === mode);
    });
    if (state.engine) {
      state.engine.input.hold = (mode === 'hold');
      state.engine.input.urge = (mode === 'urge');
      if (isMpGuest()) HKMultiplayer.sendGuestInput(state.engine.input);
    }
  }

  // 同步搞怪座駕選擇 UI (正式賽馬 / 電單車 / F1跑車)
  function syncVehicleUI() {
    const v = state.jockeyVehicle || 'horse';
    document.querySelectorAll('.vehicle-mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.vehicle === v);
    });
    const warn = $('vehicle-exhibition-notice');
    if (warn) warn.classList.toggle('hidden', v === 'horse');
    updateRaceStartButtons();
  }

  // 依據目前視角，將方向輸入 (top/bottom/left/right) 對應至引擎動作 (up=內欄 lane-, down=外疊 lane+, hold=留力, urge=推騎)
  function mapDirectionToInput(dir) {
    if (state.jockeyViewMode === 'fpv') {
      // 香港右轉賽道：畫面右側為內欄 (up)，左側為外疊 (down)
      if (dir === 'top') return 'urge';
      if (dir === 'bottom') return 'hold';
      if (dir === 'left') return 'down';
      if (dir === 'right') return 'up';
    } else {
      const ori = (state.renderer && typeof state.renderer.getSideViewOrientation === 'function')
        ? state.renderer.getSideViewOrientation()
        : { dir: -1, innerAtTop: true };
      if (dir === 'top') return ori.innerAtTop ? 'up' : 'down';
      if (dir === 'bottom') return ori.innerAtTop ? 'down' : 'up';
      if (dir === 'left') return ori.dir < 0 ? 'urge' : 'hold';
      if (dir === 'right') return ori.dir > 0 ? 'urge' : 'hold';
    }
    return null;
  }

  // 展開全新香港賽馬會賽馬日 (8 場完整真實賽程)
  function startNewMeeting(templateId = 'hkir', persist = true) {
    if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
    closeReplayModal();
    refundAllTickets(true); // 退還未開跑之單場注單及尚未開跑的過關單

    state.meetingTemplateId = templateId;
    const sel = $('select-meeting');
    if (sel) sel.value = templateId;

    state.meeting = HKData.generateRaceMeeting(templateId, state.profile.raceNumber || 1);
    state.currentRaceIdx = 0;
    state.viewingRaceIdx = 0;
    state.allUpDraftLegs = [];
    state.allUpTickets = [];
    state.tickets = [];
    state.overseasBuyouts = {};
    state.overseasInvites = {};

    viewRaceByIndex(0, true);
    if (persist) saveSessionState();
  }

  // ==================== 國際一級賽外隊馬匹：策騎權買起 & 熟練騎師邀請系統 ====================
  function getOverseasRaceKey(race) {
    if (!race) return '';
    const mId = state.meeting ? `${state.meeting.templateId}_${state.meeting.meetingNumber || 1}` : 'm1';
    const mpPrefix = isMpRoom() ? `mp_${(HKMultiplayer.getRoom() || {}).code || ''}_` : '';
    return `${mpPrefix}${mId}_r${race.raceNumber}`;
  }

  function hasBoughtOverseas(race, horseNum) {
    const key = getOverseasRaceKey(race);
    const list = state.overseasBuyouts && state.overseasBuyouts[key];
    return Array.isArray(list) && list.some(item => item.horseNum === horseNum);
  }

  function getOverseasInviteForRace(race) {
    if (!race || !Array.isArray(race.horses)) return null;
    const ovHorses = race.horses.filter(h => h.isOverseas);
    if (ovHorses.length === 0) return null;
    const key = getOverseasRaceKey(race);
    if (!state.overseasInvites) state.overseasInvites = {};
    const wins = Number(state.profile.jockeyWins) || 0;
    const threshold = HKData.OVERSEAS_VETERAN_WINS || 3;
    const existing = state.overseasInvites[key];

    // 已評估過：若已有邀請，直接沿用；若之前未獲邀請且本場仍未開跑、但玩家頭馬數已提升至門檻以上，容許依最新資歷重新評估一次！
    if (existing && (existing.horseNum || race.status !== 'open' || wins <= (existing.evaluatedAtWins || 0) || wins < threshold)) {
      return existing;
    }

    let prob = 0;
    if (wins >= 10) prob = 0.90;
    else if (wins >= 6) prob = 0.75;
    else if (wins >= threshold) prob = 0.55;

    let rec = { horseNum: null, status: 'none', evaluatedAtWins: wins };
    if (prob > 0 && Math.random() < prob) {
      const mpRoom = isMpRoom() ? HKMultiplayer.getRoom() : null;
      const myMpId = isMpRoom() ? HKMultiplayer.getMyId() : null;
      const takenByOthers = new Set(
        mpRoom ? mpRoom.players.filter(p => p.id !== myMpId).map(p => p.mountNum) : []
      );
      const freeOv = ovHorses.filter(h => !takenByOthers.has(h.number));
      const pool = freeOv.length > 0 ? freeOv : ovHorses;
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      rec = { horseNum: chosen.number, status: 'pending', evaluatedAtWins: wins };
    }
    state.overseasInvites[key] = rec;
    if (!isMpRoom()) saveSessionState();
    return rec;
  }

  function getOverseasRideStatus(race, horse) {
    if (!horse || !horse.isOverseas) {
      return { isOverseas: false, canRide: true, mode: null };
    }
    const inv = getOverseasInviteForRace(race);
    if (inv && inv.horseNum === horse.number) {
      if (inv.status === 'accepted') {
        return { isOverseas: true, canRide: true, mode: 'invited', invite: inv };
      }
      if (inv.status === 'pending' || inv.status === 'declined') {
        return { isOverseas: true, canRide: false, mode: 'invite_available', invite: inv };
      }
    }
    if (hasBoughtOverseas(race, horse.number)) {
      return { isOverseas: true, canRide: true, mode: 'buyout' };
    }
    const cost = horse.overseasBuyoutCost || 24000;
    return {
      isOverseas: true,
      canRide: false,
      mode: 'locked',
      cost,
      canAfford: getActiveBalance() >= cost
    };
  }

  function buyOverseasRidingRights(race, horse) {
    if (!race || race.status !== 'open' || !horse || !horse.isOverseas) return false;
    if (state.viewingRaceIdx !== state.currentRaceIdx) {
      viewRaceByIndex(state.currentRaceIdx, false);
      return false;
    }
    const st = getOverseasRideStatus(race, horse);
    if (st.mode === 'invite_available') {
      return acceptOverseasInvite(race);
    }
    if (st.canRide) {
      if (isMpRoom() && !HKMultiplayer.pickMount(horse.number, st.mode)) return false;
      state.jockeyMountNum = horse.number;
      renderRaceCard();
      renderInspector(horse.number);
      renderJockeyPanel();
      return true;
    }

    // 檢查聯機是否已被其他玩家搶先選中
    if (isMpRoom()) {
      const rm = HKMultiplayer.getRoom();
      const myMpId = HKMultiplayer.getMyId();
      const other = rm && rm.players.find(p => p.id !== myMpId && p.mountNum === horse.number);
      if (other) {
        alert(`${horse.number}號外隊馬「${horse.name}」已被 ${other.name} 揀選，無法買起策騎權！`);
        return false;
      }
    }

    const cost = st.cost || 24000;
    const bal = getActiveBalance();
    const threshold = HKData.OVERSEAS_VETERAN_WINS || 3;
    if (bal < cost) {
      alert(
        `戶口結餘不足！\n` +
        `買起 ${horse.overseasCountry.flag} ${horse.overseasCountry.name}外隊「${horse.number}號 ${horse.name}」策騎權需要 ${fmtMoney(cost)}（目前結餘 ${fmtMoney(bal)}）。\n\n` +
        `💡 熟練騎師貼士：當你的騎師生涯頭馬累計達 ${threshold} 場（目前 ${state.profile.jockeyWins} 冠），外隊練馬師將有機會免費誠邀你擔任主戰騎師，成功奪冠更可獲發巨額國際加碼獎金！`
      );
      return false;
    }

    const ok = confirm(
      `確認支付 ${fmtMoney(cost)} 買起 ${horse.overseasCountry.flag} ${horse.overseasCountry.name}外隊 ${horse.number}號「${horse.name}」本場策騎權？\n` +
      `（原固定主戰騎師：${horse.jockey.name}）\n\n` +
      `⚠️ 注意：外隊馬匹香港場地適性不明，有機會成為刺客黑馬橫掃全場，亦有機會水土不服！`
    );
    if (!ok) return false;

    if (isMpRoom()) {
      const picked = HKMultiplayer.pickMount(horse.number, 'buyout');
      if (!picked) return false;
    }

    setActiveBalance(bal - cost);
    const key = getOverseasRaceKey(race);
    if (!state.overseasBuyouts) state.overseasBuyouts = {};
    if (!Array.isArray(state.overseasBuyouts[key])) state.overseasBuyouts[key] = [];
    state.overseasBuyouts[key].push({ horseNum: horse.number, cost });
    state.jockeyMountNum = horse.number;

    HKSound.playBetConfirm();
    updateTopbar();
    renderRaceCard();
    renderInspector(horse.number);
    renderJockeyPanel();
    saveAllProgress();
    return true;
  }

  function acceptOverseasInvite(race) {
    if (!race || race.status !== 'open') return false;
    const inv = getOverseasInviteForRace(race);
    if (!inv || !inv.horseNum) return false;
    const horse = race.horses.find(h => h.number === inv.horseNum);
    if (!horse) return false;

    if (isMpRoom()) {
      const rm = HKMultiplayer.getRoom();
      const myMpId = HKMultiplayer.getMyId();
      const other = rm && rm.players.find(p => p.id !== myMpId && p.mountNum === horse.number);
      if (other) {
        alert(`${horse.number}號外隊馬「${horse.name}」已被 ${other.name} 揀選！`);
        return false;
      }
      const picked = HKMultiplayer.pickMount(horse.number, 'invited');
      if (!picked) return false;
    }

    inv.status = 'accepted';
    state.jockeyMountNum = horse.number;
    state.inspectedHorseNum = horse.number;
    HKSound.playFanfare(false);
    renderRaceCard();
    renderInspector(horse.number);
    renderJockeyPanel();
    saveSessionState();
    return true;
  }

  function declineOverseasInvite(race) {
    if (!race) return;
    const inv = getOverseasInviteForRace(race);
    if (!inv || !inv.horseNum) return;
    inv.status = 'declined';
    if (state.jockeyMountNum === inv.horseNum && !hasBoughtOverseas(race, inv.horseNum)) {
      const fallback = HKData.pickDefaultLocalHorseNum(race);
      state.jockeyMountNum = fallback;
      if (isMpRoom()) HKMultiplayer.pickMount(fallback, null);
    }
    HKSound.playClick();
    renderRaceCard();
    renderInspector(state.inspectedHorseNum);
    renderJockeyPanel();
    saveSessionState();
  }

  function ensureUnlockedJockeyMount(race) {
    if (!race || !Array.isArray(race.horses)) return;
    const curMount = race.horses.find(h => h.number === state.jockeyMountNum);
    const st = curMount ? getOverseasRideStatus(race, curMount) : { canRide: false };
    if (!curMount || !st.canRide) {
      const mpRoom = isMpRoom() ? HKMultiplayer.getRoom() : null;
      const myMpId = isMpRoom() ? HKMultiplayer.getMyId() : null;
      const taken = mpRoom ? new Set(mpRoom.players.filter(p => p.id !== myMpId).map(p => p.mountNum)) : null;
      state.jockeyMountNum = HKData.pickDefaultLocalHorseNum(race, taken);
    }
  }

  // 切換大堂檢視的場次 (支援預覽未來場次以組裝「過關」關次)
  function viewRaceByIndex(idx, showLobby = false) {
    if (!state.meeting) return;
    const clamped = Math.max(0, Math.min(state.meeting.races.length - 1, idx));
    state.viewingRaceIdx = clamped;
    state.race = state.meeting.races[clamped];
    state.inspectedHorseNum = state.race.horses[0].number;
    if (clamped === state.currentRaceIdx) {
      // 預先評估本場外隊邀請並確保預設座騎絕非已鎖定外隊馬
      getOverseasInviteForRace(state.race);
      ensureUnlockedJockeyMount(state.race);
    }
    state.betPicks = [];

    if (showLobby) showView('lobby');
    renderMeetingSchedule();
    renderRaceBanner();
    renderRaceCard();
    renderInspector(state.inspectedHorseNum);
    renderBettingPanel();
    renderJockeyPanel();
  }

  // 進入本日下一場賽事 (若 8 場已全部跑完則展開下一賽馬日；聯機房主同步推進或開頒獎台)
  function advanceToNextRace() {
    if (isMpGuest()) {
      alert('請等待房主切換至下一場賽事！');
      return;
    }
    if (!state.meeting) {
      startNewMeeting(state.meetingTemplateId);
      return;
    }
    if (isMpHost()) {
      const nextIdx = state.currentRaceIdx + 1;
      if (nextIdx >= state.meeting.races.length) {
        HKMultiplayer.hostAdvanceRace(nextIdx); // 觸發全日總決賽頒獎台並解鎖房主設定！
        return;
      }
      state.currentRaceIdx = nextIdx;
      state.tickets = [];
      const curRNum = getCurrentRace().raceNumber;
      state.allUpDraftLegs = state.allUpDraftLegs.filter(l => l.raceNumber >= curRNum);
      HKMultiplayer.hostAdvanceRace(nextIdx);
      const rm = HKMultiplayer.getRoom();
      const me = rm && rm.players.find(p => p.id === HKMultiplayer.getMyId());
      if (me && me.mountNum) state.jockeyMountNum = me.mountNum;
      viewRaceByIndex(state.currentRaceIdx, true);
      return;
    }
    if (state.currentRaceIdx + 1 < state.meeting.races.length) {
      state.currentRaceIdx++;
      state.tickets = [];
      // 清除草稿中已過期的場次
      const curRNum = getCurrentRace().raceNumber;
      state.allUpDraftLegs = state.allUpDraftLegs.filter(l => l.raceNumber >= curRNum);
      viewRaceByIndex(state.currentRaceIdx, true);
      saveSessionState();
    } else {
      // 全日 8 場完賽，輪換下一個經典賽馬日
      const templates = HKData.MEETING_TEMPLATES;
      const curIdx = templates.findIndex(t => t.id === state.meetingTemplateId);
      const nextTpl = templates[(curIdx + 1) % templates.length];
      startNewMeeting(nextTpl.id);
    }
  }

  function refundAllTickets(includeUnstartedAllUp = false) {
    let refund = 0;
    const curRace = getCurrentRace();
    if (state.tickets.length > 0 && curRace && curRace.status === 'open') {
      refund += state.tickets.reduce((s, t) => s + t.stake, 0);
      state.tickets = [];
    }
    if (includeUnstartedAllUp && state.allUpTickets.length > 0) {
      // 只退回「所有關次都尚未開跑」的過關單
      state.allUpTickets.forEach(t => {
        if (t.status === 'active' && t.legs.every(l => l.status === 'pending')) {
          refund += t.stake;
        }
      });
      state.allUpTickets = [];
    }
    // 切換新賽日前，若尚有未開跑場次已買起的外隊策騎權，原銀奉還！
    if (includeUnstartedAllUp && state.overseasBuyouts && state.meeting && Array.isArray(state.meeting.races)) {
      state.meeting.races.forEach(r => {
        if (r.status === 'open') {
          const key = getOverseasRaceKey(r);
          const list = state.overseasBuyouts[key];
          if (Array.isArray(list)) {
            list.forEach(item => { refund += Number(item.cost) || 0; });
          }
        }
      });
      state.overseasBuyouts = {};
      state.overseasInvites = {};
    }
    if (refund > 0) {
      setActiveBalance(getActiveBalance() + refund);
      updateTopbar();
    }
  }

  function stopActiveRaceLoop() {
    state.raceLoopToken++;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (state.finishFallbackTimer) {
      clearTimeout(state.finishFallbackTimer);
      state.finishFallbackTimer = null;
    }
    if (state.finishWaitInterval) {
      clearInterval(state.finishWaitInterval);
      state.finishWaitInterval = null;
    }
    state.pendingMpOutcome = null;
    state.wheelWhipNotified = false;
    HKSound.stopRaceAmbience();
  }

  // 將聯機精簡完賽封包 (僅含 horseNum) 還原補回完整 horse 物件，供名次表、派彩與終點影相使用
  function hydrateOutcome(outcome, race) {
    if (!outcome || !Array.isArray(outcome.results) || !race || !Array.isArray(race.horses)) return outcome;
    const byNum = new Map(race.horses.map(h => [h.number, h]));
    const hydratedResults = outcome.results
      .map(r => {
        const horse = (r.horse && r.horse.silk && r.horse.jockey)
          ? r.horse
          : (byNum.get(r.horseNum || (r.horse && r.horse.number)) || null);
        return horse ? { ...r, horse } : null;
      })
      .filter(Boolean);
    return { ...outcome, results: hydratedResults };
  }

  // 客端安全同步進入房主已切換的下一場大堂 (保留上一場本地重播檔，同時徹底切離賽果/賽道畫面！)
  function advanceGuestToLobbyRace(nextIdx) {
    if (!state.meeting || !Array.isArray(state.meeting.races)) return;
    const clampedIdx = Math.max(0, Math.min(state.meeting.races.length - 1, Number(nextIdx) || 0));
    stopActiveRaceLoop();
    state.engine = null;
    state.raceResultsShown = false;
    $('modal-podium').classList.add('hidden');
    closeReplayModal();

    state.currentRaceIdx = clampedIdx;
    state.viewingRaceIdx = clampedIdx;
    state.tickets = [];
    const curRNum = state.meeting.races[clampedIdx].raceNumber;
    state.allUpDraftLegs = state.allUpDraftLegs.filter(l => l.raceNumber >= curRNum);

    const rm = HKMultiplayer.getRoom();
    if (rm) {
      state.mode = rm.mode;
      const me = rm.players.find(p => p.id === HKMultiplayer.getMyId());
      if (me) {
        state.mpMyReady = Boolean(me.ready);
        if (me.mountNum) state.jockeyMountNum = me.mountNum;
      }
    }
    viewRaceByIndex(clampedIdx, true);
    updateTopbar();
    updateRaceStartButtons();
  }

  function showView(name) {
    ['lobby', 'race', 'results'].forEach(v => {
      $(`view-${v}`).classList.toggle('active', v === name);
    });
    document.body.classList.toggle('is-racing', name === 'race');
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (name === 'race') {
      setTimeout(() => state.renderer.resize(), 40);
    }
  }

  function vibrate(ms) {
    try {
      if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
    } catch (_) {}
  }

  // 統一更新電腦版與手機版「開跑 / 準備」按鈕狀態（嚴格執行聯機全員準備守衛！）
  function updateRaceStartButtons() {
    const curRace = getCurrentRace();
    const betBtn = $('btn-start-bet-race');
    const jockeyBtn = $('btn-start-jockey-race');
    const mobileBtn = $('btn-mobile-start-race');
    if (!curRace) return;

    if (isMpGuest()) {
      if (betBtn) {
        betBtn.textContent = `⏳ 等待房主開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
        betBtn.disabled = true;
        betBtn.classList.add('control-locked');
      }
      if (jockeyBtn) {
        jockeyBtn.textContent = `⏳ 等待房主開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
        jockeyBtn.disabled = true;
        jockeyBtn.classList.add('control-locked');
      }
      if (mobileBtn) {
        mobileBtn.disabled = false;
        mobileBtn.classList.remove('control-locked');
        mobileBtn.textContent = state.mpMyReady ? '✅ 已準備 (等房主)' : '✅ 點擊準備就緒';
      }
      return;
    }

    if (isMpHost()) {
      const rm = HKMultiplayer.getRoom();
      const unready = HKMultiplayer.getUnreadyPlayers();
      const totalP = rm ? rm.players.length : 1;
      const readyP = totalP - unready.length;

      if (unready.length > 0) {
        const names = unready.map(p => p.name).join('、');
        const waitTxt = `⏳ 等待全體準備 (${readyP}/${totalP}，尚欠：${names})`;
        if (betBtn) {
          betBtn.disabled = true;
          betBtn.classList.add('control-locked');
          betBtn.textContent = waitTxt;
        }
        if (jockeyBtn) {
          jockeyBtn.disabled = true;
          jockeyBtn.classList.add('control-locked');
          jockeyBtn.textContent = waitTxt;
        }
        if (mobileBtn) {
          mobileBtn.disabled = true;
          mobileBtn.classList.add('control-locked');
          mobileBtn.textContent = `⏳ 等準備 (${readyP}/${totalP})`;
        }
        return;
      }

      const readyPrefix = totalP > 1 ? `全員就緒 (${totalP}/${totalP})！` : '';
      if (betBtn) {
        betBtn.disabled = false;
        betBtn.classList.remove('control-locked');
        betBtn.textContent = totalP > 1
          ? `🏁 ${readyPrefix}開始第 ${curRace.raceNumber} 場「${curRace.name}」`
          : `🏁 截止投注・開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
      }
      if (jockeyBtn) {
        jockeyBtn.disabled = false;
        jockeyBtn.classList.remove('control-locked');
        jockeyBtn.textContent = totalP > 1
          ? `🏇 ${readyPrefix}開始第 ${curRace.raceNumber} 場「${curRace.name}」`
          : `🏇 策騎上陣！開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
      }
      if (mobileBtn) {
        mobileBtn.disabled = false;
        mobileBtn.classList.remove('control-locked');
        mobileBtn.textContent = totalP > 1
          ? `🏁 全員就緒！第${curRace.raceNumber}場開跑`
          : (state.mode === 'betting'
            ? `🏁 第${curRace.raceNumber}場開跑`
            : `🏇 第${curRace.raceNumber}場開跑`);
      }
      return;
    }

    // 單人模式
    if (betBtn) {
      betBtn.disabled = false;
      betBtn.classList.remove('control-locked');
      betBtn.textContent = `🏁 截止投注・開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
    }
    if (jockeyBtn) {
      jockeyBtn.disabled = false;
      jockeyBtn.classList.remove('control-locked');
      if (state.jockeyVehicle === 'f1') {
        jockeyBtn.textContent = `🏎️ 開 F1 跑車上陣！第 ${curRace.raceNumber} 場（搞怪無獎金）`;
      } else if (state.jockeyVehicle === 'moto') {
        jockeyBtn.textContent = `🏍️ 騎電單車上陣！第 ${curRace.raceNumber} 場（搞怪無獎金）`;
      } else {
        jockeyBtn.textContent = `🏇 策騎上陣！開始第 ${curRace.raceNumber} 場「${curRace.name}」`;
      }
    }
    if (mobileBtn) {
      mobileBtn.disabled = false;
      mobileBtn.classList.remove('control-locked');
      if (state.mode === 'betting') {
        mobileBtn.textContent = `🏁 第${curRace.raceNumber}場開跑`;
      } else if (state.jockeyVehicle === 'f1') {
        mobileBtn.textContent = `🏎️ 第${curRace.raceNumber}場 F1出擊`;
      } else if (state.jockeyVehicle === 'moto') {
        mobileBtn.textContent = `🏍️ 第${curRace.raceNumber}場 電單車`;
      } else {
        const h = curRace.horses.find(x => x.number === state.jockeyMountNum) || curRace.horses[0];
        mobileBtn.textContent = h ? `🏇 第${curRace.raceNumber}場 騎${h.number}號` : '🏇 策騎上陣！';
      }
    }
  }

  function updateMobileStickyBar() {
    const scrollBtn = $('btn-mobile-scroll-panel');
    const startBtn = $('btn-mobile-start-race');
    const curRace = getCurrentRace();
    if (!scrollBtn || !startBtn || !curRace) return;

    if (isMpGuest()) {
      scrollBtn.textContent = state.mode === 'betting' ? '🎫 投注/過關' : '🐎 選座騎';
    } else if (state.mode === 'betting') {
      const activeAllUp = state.allUpTickets.filter(t => t.status === 'active').length;
      const cnt = state.tickets.length + activeAllUp;
      scrollBtn.textContent = cnt > 0 ? `🎫 投注/過關 (${cnt})` : '🎫 前往投注';
    } else {
      scrollBtn.textContent = '👁️ 視角/操控';
    }
    updateRaceStartButtons();
  }

  function updateTopbar() {
    const bal = getActiveBalance();
    const inRoom = isMpRoom();
    const locked = isMpSettingsLocked();
    const rm = inRoom ? HKMultiplayer.getRoom() : null;

    $('hud-balance').textContent = fmtMoney(bal);
    $('hud-career').textContent = `${state.profile.jockeyWins}冠 / ${state.profile.jockeyRides}場`;
    // 聯機賽日禁用免費救濟金以保持比拼公平
    $('btn-relief').classList.toggle('hidden', inRoom || bal >= 100);
    $('btn-mode-betting').classList.toggle('active', state.mode === 'betting');
    $('btn-mode-jockey').classList.toggle('active', state.mode === 'jockey');
    $('panel-betting').classList.toggle('hidden', state.mode !== 'betting');
    $('panel-jockey').classList.toggle('hidden', state.mode !== 'jockey');

    // 聯機按鈕與設定鎖定視覺
    const mpBtn = $('btn-open-mp');
    if (mpBtn) {
      mpBtn.textContent = inRoom && rm ? `🌐 房 ${rm.code}` : '🌐 聯機';
      mpBtn.classList.toggle('in-room', inRoom);
    }
    ['btn-mode-betting', 'btn-mode-jockey', 'select-meeting', 'btn-new-race'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.classList.toggle('control-locked', locked);
      if (el.tagName === 'SELECT') el.disabled = locked;
    });

    $('card-mode-hint').textContent = state.mode === 'betting'
      ? '點擊馬匹查看詳細能力與晨操，或點擊右側「選馬」加入投注'
      : '點擊「策騎」挑選你將親自下場策騎出戰的馬匹！';
    updateMobileStickyBar();
  }

  // ==================== 本日賽程表渲染 ====================
  function renderMeetingSchedule() {
    if (!state.meeting) return;
    const m = state.meeting;
    $('schedule-venue-tag').textContent = m.venueLabel;
    $('schedule-meeting-name').textContent = `📅 本日賽程表：${m.name}（共 ${m.races.length} 場）`;
    const goingText = m.isNight
      ? `跑馬地草地：${m.sharedGoings.turf.name}`
      : `沙田草地：${m.sharedGoings.turf.name} ｜ 全天候泥地：${m.sharedGoings.dirt.name}`;
    $('schedule-going-summary').textContent = goingText;

    // 計算每個場次有幾條過關草稿／進行中過關
    const allUpRaceSet = new Set();
    state.allUpDraftLegs.forEach(l => allUpRaceSet.add(l.raceNumber));
    state.allUpTickets.filter(t => t.status === 'active').forEach(t => {
      t.legs.filter(l => l.status === 'pending').forEach(l => allUpRaceSet.add(l.raceNumber));
    });

    // 1. 互動場次卡片列
    const strip = $('schedule-strip');
    strip.innerHTML = m.races.map((r, idx) => {
      const isCur = idx === state.currentRaceIdx && r.status === 'open';
      const isView = idx === state.viewingRaceIdx;
      const isDone = r.status === 'finished';
      const clsStyle = r.classTag === 'G1' ? 'is-g1' : (['G2', 'G3', 'L'].includes(r.classTag) ? 'is-group' : '');
      const hasOv = Array.isArray(r.horses) && r.horses.some(h => h.isOverseas);
      const ovMini = hasOv ? `<span class="sched-overseas-tag">🌍外隊</span>` : '';
      const statusHtml = isDone
        ? `<span class="sched-status done">🏆 勝 #${r.results[0].horse.number} ${r.results[0].horse.name}</span>`
        : isCur
          ? `<span class="sched-status now">🔴 本場開跑</span>`
          : `<span class="sched-status">⏳ 預覽 / 選過關</span>`;
      const allUpDot = allUpRaceSet.has(r.raceNumber) ? `<span class="sched-allup-dot">過關</span>` : '';

      return `
        <button type="button" class="sched-item ${isCur ? 'is-current' : ''} ${isView ? 'is-viewing' : ''} ${isDone ? 'is-finished' : ''}" data-sched-idx="${idx}">
          ${allUpDot}
          <div class="sched-top">
            <span class="sched-rnum">第${r.raceNumber}場</span>
            <span class="sched-time">${r.postTime}</span>
            <span class="sched-cls ${clsStyle}">${r.classTag}</span>
          </div>
          <div class="sched-name" title="${r.name}">${r.name}${ovMini}</div>
          <div class="sched-meta">${r.venue.shortName} ${r.distance}米</div>
          ${statusHtml}
        </button>
      `;
    }).join('');

    strip.querySelectorAll('[data-sched-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        HKSound.playClick();
        viewRaceByIndex(Number(btn.dataset.schedIdx), false);
      });
    });

    // 2. 可展開全日詳細表
    const tbody = $('schedule-full-tbody');
    tbody.innerHTML = m.races.map((r, idx) => {
      const isView = idx === state.viewingRaceIdx;
      const isCur = idx === state.currentRaceIdx && r.status === 'open';
      const statusTxt = r.status === 'finished'
        ? `🏆 ${r.results[0].horse.number}號 ${r.results[0].horse.name} (${r.results[0].timeStr})`
        : isCur ? '🔴 本場準備開跑' : '⏳ 稍後開跑（可預先買過關）';
      return `
        <tr class="${isView ? 'is-viewing' : ''}" data-sched-row="${idx}">
          <td><strong>第 ${r.raceNumber} 場</strong></td>
          <td style="font-family:monospace">${r.postTime}</td>
          <td><strong>${r.name}</strong></td>
          <td>${r.raceClass}</td>
          <td>${r.venue.shortName}</td>
          <td><strong>${r.distance}米</strong>${r.venue.id === 'st_turf' && r.distance === 1000 ? ' (直路)' : ''}</td>
          <td style="color:${r.going.color}">${r.going.name}</td>
          <td style="font-family:monospace">${fmtMoney(r.prize)}</td>
          <td>${statusTxt}</td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-sched-row]').forEach(tr => {
      tr.addEventListener('click', () => {
        HKSound.playClick();
        viewRaceByIndex(Number(tr.dataset.schedRow), false);
      });
    });

    // 3. 預覽未來/過往場次橫幅提示 (已完賽且保留重播紀錄時，提供一鍵重播按鈕!)
    const previewBanner = $('preview-race-banner');
    const previewReplayBtn = $('btn-preview-replay-race');
    const curRace = getCurrentRace();
    if (state.viewingRaceIdx !== state.currentRaceIdx && curRace) {
      previewBanner.classList.remove('hidden');
      const viewR = state.race;
      $('preview-banner-text').textContent = viewR.status === 'finished'
        ? `📜 你正檢視已完賽的第 ${viewR.raceNumber} 場「${viewR.name}」`
        : `👀 你正預覽第 ${viewR.raceNumber} 場「${viewR.name} (${viewR.distance}米)」排位表（可直接點「🔥 過關」加入關次！）`;
      $('btn-back-current-race').textContent = `↩️ 返回本場 (第 ${curRace.raceNumber} 場)`;
      if (previewReplayBtn) {
        const hasSaved = Boolean(viewR.status === 'finished' && viewR.savedReplayBundle && viewR.savedReplayBundle.replayData);
        previewReplayBtn.classList.toggle('hidden', !hasSaved);
      }
    } else {
      previewBanner.classList.add('hidden');
      if (previewReplayBtn) previewReplayBtn.classList.add('hidden');
    }

    // 更新開跑按鈕狀態 (包含聯機全員準備守衛)
    updateRaceStartButtons();
  }

  // ==================== 賽前大堂渲染 ====================
  function renderRaceBanner() {
    const r = state.race;
    const ovCount = Array.isArray(r.horses) ? r.horses.filter(h => h.isOverseas).length : 0;
    $('banner-race-num').textContent = `第 ${r.raceNumber} 場`;
    $('banner-class').textContent = ovCount > 0 ? `${r.raceClass}・🌍外隊 ${ovCount} 匹` : r.raceClass;
    $('banner-title').textContent = r.name;
    $('banner-time').textContent = `開跑時間 ${r.postTime}`;
    $('banner-venue').textContent = r.venue.name;
    $('banner-distance').textContent = `${r.distance}米${r.venue.id === 'st_turf' && r.distance === 1000 ? ' (直路賽)' : ''}`;
    $('banner-going').textContent = r.going.name;
    $('banner-going').style.color = r.going.color;
    $('banner-prize').textContent = fmtMoney(r.prize);
    $('banner-tips').textContent = r.tipsterPicks.join(' - ');
  }

  function renderRaceCard() {
    const tbody = $('racecard-tbody');
    tbody.innerHTML = '';

    const mpRoom = isMpRoom() ? HKMultiplayer.getRoom() : null;
    const myMpId = isMpRoom() ? HKMultiplayer.getMyId() : null;

    for (const h of state.race.horses) {
      let isSelected = false;
      let takenByOther = null;
      if (state.mode === 'jockey') {
        isSelected = h.number === state.jockeyMountNum;
        if (mpRoom && state.viewingRaceIdx === state.currentRaceIdx) {
          takenByOther = mpRoom.players.find(p => p.id !== myMpId && p.mountNum === h.number) || null;
        }
      } else if (state.betType === 'ALLUP') {
        const leg = state.allUpDraftLegs.find(l => l.raceNumber === state.race.raceNumber);
        isSelected = Boolean(leg && leg.horseNumber === h.number);
      } else {
        isSelected = state.betPicks.includes(h.number);
      }

      const tr = document.createElement('tr');
      if (h.number === state.inspectedHorseNum) tr.classList.add('selected-row');

      const winCls = h.isFavourite ? 'fav' : (h.oddsTrend === -1 ? 'drop' : h.oddsTrend === 1 ? 'rise' : '');
      const trendIcon = h.oddsTrend === -1 ? '↘' : h.oddsTrend === 1 ? '↗' : '';
      const ovStatus = h.isOverseas ? getOverseasRideStatus(state.race, h) : { isOverseas: false, canRide: true, mode: null };

      let actLabel;
      let actExtraCls = '';
      let actTitle = '';
      if (state.mode === 'jockey') {
        if (takenByOther) {
          actLabel = `👤${takenByOther.name.slice(0, 4)}`;
        } else if (isSelected) {
          actLabel = ovStatus.mode === 'invited' ? '👑 主戰' : '✓ 座騎';
        } else if (ovStatus.mode === 'invite_available') {
          actLabel = '📩 接受邀請';
          actExtraCls = 'overseas-invite';
          actTitle = '練馬師免費誠邀你擔任主戰騎師，奪冠享巨額國際加碼獎金！';
        } else if (ovStatus.mode === 'buyout') {
          actLabel = '✓ 策騎';
          actExtraCls = 'overseas-buyout';
        } else if (ovStatus.mode === 'locked') {
          actLabel = ovStatus.canAfford ? '💰 買起' : '🔒 外隊';
          actExtraCls = ovStatus.canAfford ? 'overseas-buyout' : 'overseas-locked';
          actTitle = `固定主戰騎師：${h.jockey.name}｜買起策騎權需 ${fmtMoney(ovStatus.cost)}`;
        } else {
          actLabel = '策騎';
        }
      } else if (state.betType === 'ALLUP') {
        actLabel = isSelected ? '✓ 已入關' : '+ 入關';
      } else {
        actLabel = isSelected ? '✓ 已選' : '+ 選號';
      }

      const ovPillHtml = (h.isOverseas && h.overseasCountry)
        ? `<span class="overseas-pill">${h.overseasCountry.flag} ${h.overseasCountry.name}外隊</span>`
        : '';
      const paddockOrUnknown = h.isOverseas
        ? (state.race.status === 'finished' && h.overseasAdaptLabel
          ? `${h.paddock.badge}・${h.overseasAdaptLabel}`
          : `${h.paddock.badge}・❓適性不明`)
        : h.paddock.badge;
      const jockeyMetaHtml = h.isOverseas
        ? (ovStatus.mode === 'invited'
          ? `👑 你 (誠邀主戰)`
          : ovStatus.mode === 'invite_available'
            ? `📩 誠邀你主戰！`
            : ovStatus.mode === 'buyout'
              ? `💰 已買起策騎權`
              : `🔒 ${h.jockey.name} (固定主戰)`)
        : `${h.jockey.name}${h.jockey.claim ? ` (-${h.jockey.claim})` : ''}`;

      tr.innerHTML = `
        <td><span class="horse-num-box">${h.number}</span></td>
        <td>${HKData.renderSilkSVG(h.silk, 32)}</td>
        <td>
          <div class="horse-name-cell">
            <div class="horse-name-row">
              <span class="horse-name">${h.name}</span>
              ${ovPillHtml}
              <span class="style-pill" style="background:${h.style.color}">${h.style.name}</span>
            </div>
            <span class="mobile-horse-meta">${h.draw}檔・${h.jockey.name}・${h.weight}磅</span>
            <span class="paddock-mini">${paddockOrUnknown}</span>
          </div>
        </td>
        <td><strong>${h.draw}</strong></td>
        <td>${h.weight}磅</td>
        <td>
          <div class="jockey-cell">
            <span class="jockey-name">${jockeyMetaHtml}</span>
            <span class="trainer-name">${h.trainer}${h.isOverseas && h.overseasCountry ? ` (${h.overseasCountry.code})` : ''}</span>
          </div>
        </td>
        <td><span class="form-str">${h.recentForm.join('-')}</span></td>
        <td class="odds-cell">
          <span class="odds-box ${winCls}">${HKData.formatOddsStr(h.winOdds)}${trendIcon}</span>
          <span class="mobile-place-sub">位 ${HKData.formatOddsStr(h.placeOdds)}</span>
        </td>
        <td class="odds-cell">
          <span class="odds-box place-box">${HKData.formatOddsStr(h.placeOdds)}</span>
        </td>
        <td>
          <button class="btn-table-act ${isSelected ? 'active' : ''} ${actExtraCls}" data-act-num="${h.number}" title="${actTitle}">${actLabel}</button>
        </td>
      `;

      tr.addEventListener('click', (e) => {
        if (e.target.closest('[data-act-num]')) return;
        HKSound.playClick();
        state.inspectedHorseNum = h.number;
        renderRaceCard();
        renderInspector(h.number);
      });

      tr.querySelector('[data-act-num]').addEventListener('click', (e) => {
        e.stopPropagation();
        HKSound.playClick();
        state.inspectedHorseNum = h.number;
        if (state.mode === 'jockey') {
          if (state.viewingRaceIdx !== state.currentRaceIdx) {
            viewRaceByIndex(state.currentRaceIdx, false);
            return;
          }
          if (h.isOverseas) {
            const st = getOverseasRideStatus(state.race, h);
            if (st.mode === 'invite_available') {
              acceptOverseasInvite(state.race);
              return;
            }
            if (!st.canRide) {
              buyOverseasRidingRights(state.race, h);
              return;
            }
            if (isMpRoom()) {
              const ok = HKMultiplayer.pickMount(h.number, st.mode);
              if (!ok) return;
            }
            state.jockeyMountNum = h.number;
            renderJockeyPanel();
          } else {
            if (isMpRoom()) {
              const ok = HKMultiplayer.pickMount(h.number, null);
              if (!ok) return;
            }
            state.jockeyMountNum = h.number;
            renderJockeyPanel();
          }
        } else {
          toggleBetPick(h.number);
        }
        renderRaceCard();
        renderInspector(h.number);
      });

      tbody.appendChild(tr);
    }
  }

  function renderInspector(horseNum) {
    const h = state.race.horses.find(x => x.number === horseNum);
    if (!h) return;

    $('insp-silk').innerHTML = HKData.renderSilkSVG(h.silk, 44);
    $('insp-name').textContent = (h.isOverseas && h.overseasCountry)
      ? `${h.overseasCountry.flag} ${h.number}號「${h.name}」（${h.overseasCountry.name}外隊）`
      : `${h.number}號「${h.name}」`;
    $('insp-sub').textContent = `評分 ${h.rating} ｜ 負磅 ${h.weight}磅 ｜ 第 ${h.draw} 檔 ｜ ${h.isOverseas ? '固定主戰騎師' : '騎師'}：${h.jockey.name} (${h.jockey.winRate}) ｜ 練馬師：${h.trainer}`;

    const paddockStyle = h.paddock.good === true
      ? 'background:rgba(16,185,129,0.22);border:1px solid rgba(52,211,153,0.45);color:#6ee7b7'
      : h.paddock.good === false
        ? 'background:rgba(239,68,68,0.20);border:1px solid rgba(248,113,113,0.45);color:#fca5a5'
        : '';

    let fitBadgesHtml = '';
    if (h.isOverseas) {
      if (state.race.status === 'finished' && h.overseasAdaptLabel) {
        const revStyle = h.overseasAdapt === 'assassin'
          ? 'background:rgba(234,88,12,0.28);border:1px solid rgba(251,146,60,0.65);color:#fed7aa'
          : h.overseasAdapt === 'tourist'
            ? 'background:rgba(100,116,139,0.28);border:1px solid rgba(148,163,184,0.5);color:#cbd5e1'
            : 'background:rgba(14,165,233,0.24);border:1px solid rgba(56,189,248,0.55);color:#bae6fd';
        fitBadgesHtml = `<span class="insp-badge" style="${revStyle}">${h.overseasAdaptLabel}</span>`;
      } else {
        fitBadgesHtml = `
          <span class="insp-badge overseas-unknown-badge">❓ 場地適性不明（外隊遠征）</span>
          <span class="insp-badge overseas-jockey-badge">🔒 固定主戰：${h.jockey.name}</span>
        `;
      }
    } else {
      const surfaceText = h.surfaceFit >= 1.0 ? '✅ 擅跑此場地' : '⚠️ 場地適應一般';
      const goingText = h.goingFit >= 1.006 ? '💧 擅跑今日掛牌' : h.goingFit <= 0.992 ? '🌧️ 略嫌場地掛牌' : '';
      fitBadgesHtml = `
        <span class="insp-badge">${surfaceText}</span>
        ${goingText ? `<span class="insp-badge">${goingText}</span>` : ''}
      `;
    }

    $('insp-badges').innerHTML = `
      <span class="insp-badge" style="background:${h.style.color};color:#fff">${h.style.name}跑法</span>
      <span class="insp-badge" style="${paddockStyle}">${h.paddock.badge}</span>
      ${fitBadgesHtml}
    `;

    const statDefs = [
      { label: '⚡ 速度', val: h.stats.speed, color: '#ef4444' },
      { label: '🔋 耐力', val: h.stats.stamina, color: '#10b981' },
      { label: '🚀 爆發', val: h.stats.accel, color: '#f59e0b' },
      { label: '🔔 出閘', val: h.stats.gate, color: '#38bdf8' }
    ];
    $('insp-stats').innerHTML = statDefs.map(s => `
      <div class="stat-row">
        <span>${s.label}</span>
        <div class="stat-track"><div class="stat-fill" style="width:${s.val}%;background:${s.color}"></div></div>
        <strong>${s.val}</strong>
      </div>
    `).join('');

    $('insp-paddock').textContent = h.isOverseas
      ? `${h.paddock.text}（外隊遠征香港，實際場地與轉彎適應力開跑後方見分曉！）`
      : h.paddock.text;
    $('insp-trackwork').textContent = h.trackwork;
    $('insp-style-desc').textContent = h.style.desc;

    // 外隊馬匹專屬：在馬匹檢視卡底部顯示「買起策騎權／接受練馬師邀請」互動列
    const inspCard = $('horse-inspector');
    let ovBar = $('insp-overseas-bar');
    if (ovBar) ovBar.remove();
    if (h.isOverseas && state.race.status === 'open') {
      const ovSt = getOverseasRideStatus(state.race, h);
      const isCurRace = state.viewingRaceIdx === state.currentRaceIdx;
      ovBar = document.createElement('div');
      ovBar.id = 'insp-overseas-bar';
      ovBar.className = 'insp-overseas-bar';
      if (state.mode !== 'jockey') {
        ovBar.innerHTML = `
          <span>🌍 <strong>國際外隊強豪</strong>：紙面數值驚人惟場地適性未明（刺客黑馬／到此一遊）！公眾下注可直接投注，或切換至騎師模式買起策騎權／獲邀出戰。</span>
        `;
      } else if (ovSt.mode === 'invited') {
        ovBar.innerHTML = `
          <span>👑 <strong>已接受 ${h.overseasCountry.flag} 練馬師「${h.trainer}」誠邀！</strong>免費主戰出擊，奪冠享額外國際加碼獎金（+60% 分成 + $50,000）！</span>
        `;
      } else if (ovSt.mode === 'invite_available') {
        ovBar.innerHTML = `
          <span>📩 <strong>${h.overseasCountry.flag} 練馬師「${h.trainer}」誠邀你擔任主戰騎師！</strong>（奪冠可獲巨額額外國際獎金！）</span>
          ${isCurRace ? `<button type="button" class="btn-gold btn-sm" id="btn-insp-accept-invite">✅ 免費接受邀請</button>` : ''}
        `;
      } else if (ovSt.mode === 'buyout') {
        ovBar.innerHTML = `
          <span>💰 <strong>已買起本場策騎權！</strong>你可隨時選騎此外隊強豪出戰國際一級賽。</span>
        `;
      } else {
        const threshold = HKData.OVERSEAS_VETERAN_WINS || 3;
        const winProg = `${state.profile.jockeyWins} / ${threshold} 冠`;
        ovBar.innerHTML = `
          <span>🔒 固定主戰騎師：<strong>${h.jockey.name}</strong>｜買起策騎權需 <strong>${fmtMoney(ovSt.cost)}</strong>（或達 ${threshold} 冠獲練馬師免費邀請・目前 ${winProg}）</span>
          ${isCurRace ? `<button type="button" class="${ovSt.canAfford ? 'btn-gold' : 'btn-secondary'} btn-sm" id="btn-insp-buyout">${ovSt.canAfford ? `💰 支付 ${fmtMoney(ovSt.cost)} 買起策騎權` : `結餘不足 (${fmtMoney(ovSt.cost)})`}</button>` : ''}
        `;
      }
      inspCard.appendChild(ovBar);

      const btnAcc = $('btn-insp-accept-invite');
      if (btnAcc) btnAcc.addEventListener('click', () => acceptOverseasInvite(state.race));
      const btnBuy = $('btn-insp-buyout');
      if (btnBuy) btnBuy.addEventListener('click', () => buyOverseasRidingRights(state.race, h));
    }
  }

  // ==================== 公眾下注面板 (含單場彩池 + 混合過關) ====================
  function renderBettingPanel() {
    const typeInfo = HKBetting.BET_TYPES[state.betType];
    const isAllUp = state.betType === 'ALLUP';
    const curRace = getCurrentRace();
    const isViewingCurrent = state.viewingRaceIdx === state.currentRaceIdx;

    $('bet-type-desc').textContent = typeInfo.desc;
    $('allup-builder').classList.toggle('hidden', !isAllUp);
    $('btn-add-ticket').textContent = isAllUp ? '🔥 確認加入過關單' : '➕ 加入投注單';

    document.querySelectorAll('.bet-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === state.betType);
    });

    if (isAllUp) {
      $('bet-pick-title').textContent = `點選第 ${state.race.raceNumber} 場 (${state.allUpPool === 'PLACE' ? '位置' : '獨贏'}) 馬號入關`;
      $('bet-pick-counter').textContent = `已組 ${state.allUpDraftLegs.length} 關 (需 2–4 關)`;
      $('allup-cur-rnum').textContent = state.race.raceNumber;
      $('btn-allup-pool-win').classList.toggle('active', state.allUpPool === 'WIN');
      $('btn-allup-pool-place').classList.toggle('active', state.allUpPool === 'PLACE');

      const legCount = state.allUpDraftLegs.length;
      $('allup-formula-badge').textContent = legCount >= 2 ? `${legCount}串1 (${legCount}x1)` : `已選 ${legCount} / 2+ 關`;

      // 快速切換尚未開跑的場次按鈕 (R1..R8)
      const pillsEl = $('allup-race-pills');
      pillsEl.innerHTML = state.meeting.races.map((r, idx) => {
        if (r.status !== 'open') return '';
        const hasLeg = state.allUpDraftLegs.some(l => l.raceNumber === r.raceNumber);
        const isActive = idx === state.viewingRaceIdx;
        return `<button type="button" class="allup-rpill ${isActive ? 'active' : ''} ${hasLeg ? 'has-leg' : ''}" data-ap-idx="${idx}">R${r.raceNumber} ${r.distance}m${hasLeg ? ' ✓' : ''}</button>`;
      }).join('');
      pillsEl.querySelectorAll('[data-ap-idx]').forEach(b => {
        b.addEventListener('click', () => {
          HKSound.playClick();
          viewRaceByIndex(Number(b.dataset.apIdx), false);
        });
      });

      // 已選過關關次列表
      const draftList = $('allup-draft-list');
      if (state.allUpDraftLegs.length === 0) {
        draftList.innerHTML = `<div class="empty-tip" style="padding:8px">先選今場馬號，再按上方 R2 / R4 等按鈕選下一關（支援 2串1 至 4串1 混合過關）</div>`;
      } else {
        draftList.innerHTML = state.allUpDraftLegs.map(leg => {
          const poolTxt = leg.pool === 'PLACE' ? '位置' : '獨贏';
          return `
            <div class="allup-leg-row">
              <span><strong>R${leg.raceNumber}</strong> [${poolTxt}] ${leg.horseNumber}號${leg.horseName} <strong style="color:#fbbf24">${HKData.formatOddsStr(leg.estOdds)}x</strong></span>
              <button type="button" class="ticket-del" data-rm-leg="${leg.raceNumber}" title="移除此關">✕</button>
            </div>
          `;
        }).join('');
        draftList.querySelectorAll('[data-rm-leg]').forEach(btn => {
          btn.addEventListener('click', () => {
            const rNum = Number(btn.dataset.rmLeg);
            state.allUpDraftLegs = state.allUpDraftLegs.filter(l => l.raceNumber !== rNum);
            renderBettingPanel();
            renderMeetingSchedule();
            renderRaceCard();
            HKSound.playClick();
          });
        });
      }
    } else {
      $('bet-pick-title').textContent = isViewingCurrent
        ? `選擇第 ${state.race.raceNumber} 場心水馬號`
        : `預覽第 ${state.race.raceNumber} 場（單場投注只限本場 R${curRace.raceNumber}）`;
      $('bet-pick-counter').textContent = `已選 ${state.betPicks.length} / ${typeInfo.pickCount}`;
    }

    // 選號格子
    const grid = $('bet-number-grid');
    grid.innerHTML = '';
    const activeAllUpLeg = isAllUp
      ? state.allUpDraftLegs.find(l => l.raceNumber === state.race.raceNumber)
      : null;

    for (const h of state.race.horses) {
      const picked = isAllUp
        ? Boolean(activeAllUpLeg && activeAllUpLeg.horseNumber === h.number)
        : state.betPicks.includes(h.number);
      const btn = document.createElement('button');
      btn.className = 'num-pick-btn' + (picked ? ' picked' : '');
      btn.textContent = h.number;
      btn.title = `${h.number}號 ${h.name} (獨贏 ${HKData.formatOddsStr(h.winOdds)}倍 / 位置 ${HKData.formatOddsStr(h.placeOdds)}倍)`;
      btn.addEventListener('click', () => {
        HKSound.playClick();
        toggleBetPick(h.number);
        state.inspectedHorseNum = h.number;
        renderInspector(h.number);
        renderRaceCard();
      });
      grid.appendChild(btn);
    }

    // 估算賠率與預計回報 (單場 vs 過關複利相乘!)
    const stake = Math.max(0, Number($('bet-stake-input').value) || 0);
    let estOdds = 0;
    if (isAllUp) {
      estOdds = HKBetting.estimateAllUpMultiplier(state.meeting, state.allUpDraftLegs);
    } else {
      estOdds = HKBetting.estimateOdds(state.race, state.betType, state.betPicks);
    }
    $('bet-est-odds').textContent = estOdds > 0 ? `${HKData.formatOddsStr(estOdds)} 倍` : '-';
    $('bet-est-return').textContent = estOdds > 0 ? fmtMoney(estOdds * stake) : '$0';

    // 1. 本場單場注單列表
    const list = $('ticket-list');
    $('ticket-count').textContent = state.tickets.length;
    const totalStake = state.tickets.reduce((s, t) => s + t.stake, 0);
    $('ticket-total-stake').textContent = fmtMoney(totalStake);

    if (state.tickets.length === 0) {
      list.innerHTML = `<div class="empty-tip">本場（第 ${curRace.raceNumber} 場）尚未加入單場注單</div>`;
    } else {
      list.innerHTML = state.tickets.map(t => {
        const info = HKBetting.BET_TYPES[t.type];
        const names = t.picks.map(n => {
          const hh = curRace.horses.find(x => x.number === n);
          return `${n}號${hh ? hh.name : ''}`;
        }).join(' + ');
        return `
          <div class="ticket-item">
            <div class="ticket-item-meta">
              <div><span class="ticket-type-tag">${info.name}</span><strong>${names}</strong></div>
              <div class="ticket-sub">第${t.raceNumber}場 ｜ 注額 ${fmtMoney(t.stake)} ｜ 參考 ${HKData.formatOddsStr(t.estOdds)}倍</div>
            </div>
            <button class="ticket-del" data-del-id="${t.id}" title="取消此注單並退回注額">✕</button>
          </div>
        `;
      }).join('');

      list.querySelectorAll('[data-del-id]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.delId;
          const idx = state.tickets.findIndex(x => x.id === id);
          if (idx >= 0) {
            setActiveBalance(getActiveBalance() + state.tickets[idx].stake);
            state.tickets.splice(idx, 1);
            updateTopbar();
            renderBettingPanel();
            syncMyMpBets();
            saveSessionState();
            HKSound.playClick();
          }
        });
      });
    }

    // 2. 本日跨場過關注單列表
    const allUpSection = $('active-allup-section');
    const allUpList = $('active-allup-list');
    $('allup-active-count').textContent = state.allUpTickets.length;
    allUpSection.classList.toggle('hidden', state.allUpTickets.length === 0);

    if (state.allUpTickets.length > 0) {
      allUpList.innerHTML = state.allUpTickets.map(t => {
        const statusBadge = t.status === 'won'
          ? `<strong style="color:#4ade80">🏆 全過關 +${fmtMoney(t.payout)}</strong>`
          : t.status === 'lost'
            ? `<strong style="color:#f87171">❌ 已斷纜</strong>`
            : `<strong style="color:#fbbf24">🔥 進行中 (${t.accumulatedMult > 1 ? `已累積 ${t.accumulatedMult.toFixed(1)}x` : `預計 ${HKData.formatOddsStr(t.estMult)}x`})</strong>`;
        const canCancel = t.status === 'active' && t.legs.every(l => l.status === 'pending');
        const legsHtml = t.legs.map(l => {
          const icon = l.status === 'won' ? '✅' : l.status === 'lost' ? '❌' : '⏳';
          const pTxt = l.pool === 'PLACE' ? '位' : '贏';
          return `<span class="allup-leg-chip ${l.status}">${icon} R${l.raceNumber}[${pTxt}]#${l.horseNumber}${l.horseName}</span>`;
        }).join('');
        return `
          <div class="ticket-item" style="border-left-color:${t.status === 'won' ? '#10b981' : t.status === 'lost' ? '#ef4444' : '#f59e0b'}">
            <div class="ticket-item-meta" style="flex:1">
              <div><span class="ticket-type-tag">${t.legs.length}串1 過關</span> ${statusBadge}</div>
              <div>${legsHtml}</div>
              <div class="ticket-sub">注額 ${fmtMoney(t.stake)}</div>
            </div>
            ${canCancel ? `<button class="ticket-del" data-del-allup="${t.id}" title="退票並退回注額">✕</button>` : ''}
          </div>
        `;
      }).join('');

      allUpList.querySelectorAll('[data-del-allup]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.delAllup;
          const idx = state.allUpTickets.findIndex(x => x.id === id);
          if (idx >= 0 && state.allUpTickets[idx].legs.every(l => l.status === 'pending')) {
            setActiveBalance(getActiveBalance() + state.allUpTickets[idx].stake);
            state.allUpTickets.splice(idx, 1);
            updateTopbar();
            renderBettingPanel();
            renderMeetingSchedule();
            syncMyMpBets();
            saveSessionState();
            HKSound.playClick();
          }
        });
      });
    }

    updateMobileStickyBar();
  }

  function toggleBetPick(num) {
    if (state.race.status !== 'open') {
      alert('此場賽事已經完賽，請選擇尚未開跑的場次！');
      return;
    }

    // 過關模式：每個開放場次可選 1 匹馬（獨贏或位置），共 2-4 關
    if (state.betType === 'ALLUP') {
      const h = state.race.horses.find(x => x.number === num);
      if (!h) return;
      const existingIdx = state.allUpDraftLegs.findIndex(l => l.raceNumber === state.race.raceNumber);
      if (existingIdx >= 0 && state.allUpDraftLegs[existingIdx].horseNumber === num && state.allUpDraftLegs[existingIdx].pool === state.allUpPool) {
        // 再次點擊同一馬即取消此關
        state.allUpDraftLegs.splice(existingIdx, 1);
      } else {
        if (existingIdx < 0 && state.allUpDraftLegs.length >= 4) {
          alert('單張過關注單最多支援 4 關（4串1）！請先移除一關再加新場次。');
          return;
        }
        const legObj = {
          raceNumber: state.race.raceNumber,
          raceName: state.race.name,
          distance: state.race.distance,
          pool: state.allUpPool,
          horseNumber: h.number,
          horseName: h.name,
          estOdds: state.allUpPool === 'PLACE' ? h.placeOdds : h.winOdds
        };
        if (existingIdx >= 0) state.allUpDraftLegs[existingIdx] = legObj;
        else state.allUpDraftLegs.push(legObj);
        state.allUpDraftLegs.sort((a, b) => a.raceNumber - b.raceNumber);
      }
      renderBettingPanel();
      renderMeetingSchedule();
      return;
    }

    // 單場彩池：若正在預覽未來場次，自動提示切回本場
    if (state.viewingRaceIdx !== state.currentRaceIdx) {
      alert(`單場彩池僅限投注本場（第 ${getCurrentRace().raceNumber} 場）！如需跨場投注未來場次，請點選「🔥 過關」。`);
      viewRaceByIndex(state.currentRaceIdx, false);
      return;
    }

    const maxPicks = HKBetting.BET_TYPES[state.betType].pickCount;
    const idx = state.betPicks.indexOf(num);
    if (idx >= 0) {
      state.betPicks.splice(idx, 1);
    } else {
      if (maxPicks === 1) {
        state.betPicks = [num];
      } else if (state.betPicks.length < maxPicks) {
        state.betPicks.push(num);
      } else {
        state.betPicks.shift();
        state.betPicks.push(num);
      }
    }
    renderBettingPanel();
  }

  function addTicket() {
    const stake = Math.floor(Number($('bet-stake-input').value) / 10) * 10;
    if (!stake || stake < 10) {
      alert('每注最低投注額為 $10（以 $10 為單位）！');
      return;
    }
    if (stake > getActiveBalance()) {
      alert(isMpRoom() ? '聯機賽日籌碼不足！請調低注額。' : '戶口結餘不足！請調低注額，或領取救濟金。');
      return;
    }

    // 1. 過關投注單
    if (state.betType === 'ALLUP') {
      if (state.allUpDraftLegs.length < 2) {
        alert('「過關」最少需要選擇 2 個不同場次（2串1 至 4串1）！請按上方場次按鈕（例如 R2 / R4）再選另一場馬匹。');
        return;
      }
      const estMult = HKBetting.estimateAllUpMultiplier(state.meeting, state.allUpDraftLegs);
      setActiveBalance(getActiveBalance() - stake);
      if (!isMpRoom()) {
        state.profile.betTotalStake += stake;
        saveProfile();
      }
      state.allUpTickets.unshift({
        id: 'au_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        stake,
        estMult,
        accumulatedMult: 1,
        status: 'active', // active | won | lost
        payout: 0,
        legs: state.allUpDraftLegs.map(l => ({
          ...l,
          status: 'pending',
          actualMult: null
        }))
      });
      state.allUpDraftLegs = [];
      updateTopbar();
      renderBettingPanel();
      renderMeetingSchedule();
      renderRaceCard();
      syncMyMpBets();
      saveSessionState();
      HKSound.playBetConfirm();
      return;
    }

    // 2. 單場投注單
    const curRace = getCurrentRace();
    if (state.viewingRaceIdx !== state.currentRaceIdx) {
      viewRaceByIndex(state.currentRaceIdx, false);
      alert(`已切換回本場（第 ${curRace.raceNumber} 場），請重新點選本場馬號！`);
      return;
    }
    const info = HKBetting.BET_TYPES[state.betType];
    if (state.betPicks.length !== info.pickCount) {
      alert(`「${info.name}」需要選擇 ${info.pickCount} 匹馬！`);
      return;
    }

    const estOdds = HKBetting.estimateOdds(curRace, state.betType, state.betPicks);
    setActiveBalance(getActiveBalance() - stake);
    state.tickets.push({
      id: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      raceNumber: curRace.raceNumber,
      type: state.betType,
      picks: [...state.betPicks].sort((a, b) => a - b),
      stake,
      estOdds
    });

    state.betPicks = [];
    updateTopbar();
    renderBettingPanel();
    renderRaceCard();
    syncMyMpBets();
    saveSessionState();
    HKSound.playBetConfirm();
  }

  // ==================== 騎師簡報面板 ====================
  function renderJockeyPanel() {
    const curRace = getCurrentRace();
    if (!curRace) return;
    ensureUnlockedJockeyMount(curRace);
    const h = curRace.horses.find(x => x.number === state.jockeyMountNum) || curRace.horses[0];
    if (!h) return;

    // 國際一級賽外隊馬匹：練馬師邀請函 / 外隊策騎權狀態面板
    const ovBox = $('jockey-overseas-box');
    const ovHorses = curRace.horses.filter(x => x.isOverseas);
    if (ovBox) {
      if (ovHorses.length === 0) {
        ovBox.classList.add('hidden');
        ovBox.innerHTML = '';
      } else {
        const inv = getOverseasInviteForRace(curRace);
        const invHorse = (inv && inv.horseNum) ? curRace.horses.find(x => x.number === inv.horseNum) : null;
        const threshold = HKData.OVERSEAS_VETERAN_WINS || 3;
        const wins = state.profile.jockeyWins || 0;
        const minBuyout = Math.min(...ovHorses.map(x => x.overseasBuyoutCost || 24000));

        ovBox.classList.remove('hidden', 'is-invite', 'is-accepted');
        if (invHorse && inv.status === 'pending') {
          ovBox.classList.add('is-invite');
          ovBox.innerHTML = `
            <div class="overseas-panel-head">
              <h4>📩 外隊練馬師誠邀策騎！</h4>
              <span class="overseas-pill">${invHorse.overseasCountry.flag} ${invHorse.overseasCountry.name}外隊</span>
            </div>
            <div>
              <strong>${invHorse.trainer}</strong> 賞識你的熟練騎術（生涯 ${wins} 冠），誠邀你免費擔任 <strong>${invHorse.number}號「${invHorse.name}」</strong>（評分 ${invHorse.rating}・速度 ${invHorse.stats.speed} / 耐力 ${invHorse.stats.stamina} / 爆發 ${invHorse.stats.accel}）今仗主戰騎師！
            </div>
            <div class="overseas-bonus-pill">🏆 接受邀請並奪冠：獎金分成 1.6 倍 ＋ 額外 $50,000 國際大獎！（❓ 場地適性未明）</div>
            <div class="overseas-panel-actions">
              <button type="button" class="btn-gold" id="btn-jockey-accept-invite">✅ 接受邀請出戰</button>
              <button type="button" class="btn-secondary" id="btn-jockey-decline-invite">❌ 婉拒邀請</button>
            </div>
          `;
          $('btn-jockey-accept-invite').addEventListener('click', () => acceptOverseasInvite(curRace));
          $('btn-jockey-decline-invite').addEventListener('click', () => declineOverseasInvite(curRace));
        } else if (invHorse && inv.status === 'accepted') {
          ovBox.classList.add('is-accepted');
          const ridingInvited = state.jockeyMountNum === invHorse.number;
          ovBox.innerHTML = `
            <div class="overseas-panel-head">
              <h4>👑 已接受外隊主戰邀請！</h4>
              <span class="overseas-pill">${invHorse.overseasCountry.flag} ${invHorse.number}號 ${invHorse.name}</span>
            </div>
            <div>
              你將代表 <strong>${invHorse.trainer}</strong> 策騎外隊強豪出戰國際一級賽！正式策騎奪冠即獲 <strong>+60% 獎金分成 ＋ $50,000</strong> 額外國際獎金！
            </div>
            ${!ridingInvited ? `<div class="overseas-panel-actions"><button type="button" class="btn-gold" id="btn-jockey-reselect-invite">🏇 切回受邀座騎 ${invHorse.number}號</button></div>` : ''}
          `;
          const reBtn = $('btn-jockey-reselect-invite');
          if (reBtn) reBtn.addEventListener('click', () => acceptOverseasInvite(curRace));
        } else if (invHorse && inv.status === 'declined') {
          ovBox.innerHTML = `
            <div class="overseas-panel-head">
              <h4>🌍 國際一級賽・外隊強豪 (${ovHorses.length} 匹)</h4>
              <button type="button" class="pro-tips-link" id="btn-jockey-reaccept-invite">📩 重拾邀請</button>
            </div>
            <div class="muted">已婉拒 ${invHorse.overseasCountry.flag}「${invHorse.name}」練馬師邀請（開跑前隨時可重拾，或於左表支付 ${fmtMoney(minBuyout)}+ 買起其他外隊策騎權）。</div>
          `;
          $('btn-jockey-reaccept-invite').addEventListener('click', () => acceptOverseasInvite(curRace));
        } else {
          const inviteHint = wins >= threshold
            ? `你已達熟練騎師資格（${wins} 冠），今場外隊練馬師暫由原配騎師執韁；下場國際一級賽仍有機會收到免費主戰邀請！`
            : `熟練騎師進度：<strong>${wins} / ${threshold} 冠</strong>（達 ${threshold} 冠即有機會獲外隊練馬師免費誠邀出戰＋奪冠巨額加碼獎金！）`;
          ovBox.innerHTML = `
            <div class="overseas-panel-head">
              <h4>🌍 本場迎來 ${ovHorses.length} 匹外隊強豪！</h4>
              <span class="overseas-pill">❓ 場地適性不明</span>
            </div>
            <div>外隊馬匹數值驚人且配有固定主戰騎師，一般無法選騎。你可憑結餘於左表點擊 <strong>「💰 買起」</strong>（${fmtMoney(minBuyout)} 起）強行買起策騎權！</div>
            <div style="margin-top:4px;color:#fde68a;font-size:0.74rem">💡 ${inviteHint}</div>
          `;
        }
      }
    }

    const rideSt = getOverseasRideStatus(curRace, h);
    const ovMountTag = h.isOverseas && h.overseasCountry
      ? ` ${h.overseasCountry.flag} ${rideSt.mode === 'invited' ? '👑誠邀主戰' : '💰已買起外隊'}`
      : '';

    $('jockey-mount-preview').innerHTML = `
      <div class="mount-preview-top">
        ${HKData.renderSilkSVG(h.silk, 52)}
        <div>
          <h4>第${curRace.raceNumber}場・${h.number}號「${h.name}」${ovMountTag}</h4>
          <div class="insp-sub">第 ${h.draw} 檔 ｜ ${h.weight}磅 ｜ ${h.style.name}跑法 ｜ ${h.isOverseas ? '❓ 場地適性不明' : h.paddock.badge}</div>
        </div>
      </div>
      <div class="mount-preview-grid">
        <div class="mp-stat"><span>獨贏賠率</span><strong>${HKData.formatOddsStr(h.winOdds)}倍</strong></div>
        <div class="mp-stat"><span>速度 / 耐力</span><strong>${h.stats.speed} / ${h.stats.stamina}</strong></div>
        <div class="mp-stat"><span>爆發 / 出閘</span><strong>${h.stats.accel} / ${h.stats.gate}</strong></div>
      </div>
    `;
    updateMobileStickyBar();
  }

  // ==================== 賽事啟動與實時動畫循環 ====================
  function startRace() {
    if (isMpGuest()) {
      alert('請等待房主按下開始賽事！你可以先按「我已準備就緒」。');
      return;
    }
    if (isMpHost()) {
      const unready = HKMultiplayer.getUnreadyPlayers();
      if (unready.length > 0) {
        const names = unready.map(p => p.name).join('、');
        alert(`尚有玩家未準備完成（${names}）！請等待全體房內玩家皆按下「我已準備就緒」後再開賽。`);
        updateRaceStartButtons();
        return;
      }
    }
    const curRace = getCurrentRace();
    if (!curRace || curRace.status !== 'open') return;

    // 確保同步到本場準備開跑的賽事
    state.viewingRaceIdx = state.currentRaceIdx;
    state.race = curRace;
    HKSound.playClick();

    // 若處於騎師模式：退還本場單場注單，並嚴格核實所選座騎非未解鎖外隊馬
    let soloOverseasMode = null;
    if (state.mode === 'jockey') {
      if (state.tickets.length > 0) refundAllTickets(false);
      ensureUnlockedJockeyMount(curRace);
      const chosenMount = curRace.horses.find(x => x.number === state.jockeyMountNum);
      if (chosenMount && chosenMount.isOverseas) {
        const ovSt = getOverseasRideStatus(curRace, chosenMount);
        soloOverseasMode = ovSt.canRide ? ovSt.mode : null;
      }
    }

    const betHorseNumsArr = getMyCurrentRaceBackedNums(curRace);

    // 若為聯機房主：產生確定性隨機種子 raceSeed，鎖定第 1 場開始後的設定並同步給所有成員！
    state.raceResultsShown = false;
    const raceSeed = Math.floor(Math.random() * 0x7fffffff);
    let mpHumanPlayers = null;
    let mpRoomBettors = [];
    if (isMpHost()) {
      const startPack = HKMultiplayer.hostStartRace(state.currentRaceIdx, curRace, raceSeed, betHorseNumsArr);
      if (!startPack) {
        alert('尚有玩家未準備完成，無法開賽！');
        updateRaceStartButtons();
        return;
      }
      mpHumanPlayers = startPack.humanPlayers;
      mpRoomBettors = startPack.roomBettors || [];
      const myHp = mpHumanPlayers && mpHumanPlayers.find(hp => hp.id === HKMultiplayer.getMyId());
      if (myHp) state.jockeyMountNum = myHp.horseNum;
      updateTopbar();
    }

    curRace.status = 'racing';

    // 設定渲染視角 (騎師模式依偏好，公眾下注模式固定橫向電視直播)
    state.renderer.setViewMode(state.mode === 'jockey' ? state.jockeyViewMode : 'side');
    syncViewModeUI();

    state.engine = new HKRaceEngine.RaceEngine(state.race, {
      mode: state.mode,
      seed: raceSeed,
      localPlayerId: isMpHost() ? HKMultiplayer.getMyId() : 'local',
      playerHorseNum: state.mode === 'jockey' ? state.jockeyMountNum : null,
      vehicleType: state.mode === 'jockey' ? state.jockeyVehicle : 'horse',
      overseasMode: state.mode === 'jockey' ? soloOverseasMode : null,
      humanPlayers: mpHumanPlayers,
      betHorseNums: betHorseNumsArr,
      roomBettors: mpRoomBettors,
      onCommentary: (msg, meta = {}) => {
        $('live-commentary').textContent = msg;
        // 下注模式客端已用同種子本地 60fps 運算及自動旁述，只需於騎師模式廣播含玩家標記的原始語句供客端各自個人化解析！
        if (isMpHost() && state.mode === 'jockey') {
          HKMultiplayer.hostBroadcastCommentary(meta.rawMsg || msg, {
            priority: meta.priority ?? 2,
            excitement: meta.excitement ?? 0.5
          });
        }
        if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
          HKCommentary.speak(msg, {
            priority: meta.priority ?? 2,
            excitement: meta.excitement ?? 0.5
          });
        }
      },
      onGateEvent: (ev) => {
        showCanvasToast(ev.text, ev.type === 'perfect' ? '#fbbf24' : '#38bdf8', 1800);
      },
      onWhipFeedback: (ev) => {
        const col = ev.type === 'perfect' ? '#fbbf24' : ev.type === 'good' ? '#4ade80' : '#f87171';
        showCanvasToast(ev.text, col, 1100);
      },
      onRemoteFeedback: (pid, category, ev) => {
        if (isMpHost()) HKMultiplayer.hostSendFeedback(pid, category, ev);
      },
      onFinish: (outcome) => {
        if (isMpHost()) {
          HKMultiplayer.hostFinishRace(outcome);
        }
        if (state.finishFallbackTimer) clearTimeout(state.finishFallbackTimer);
        state.finishFallbackTimer = setTimeout(() => {
          state.finishFallbackTimer = null;
          showResultsScreen(outcome);
        }, 1300);
      }
    });

    // 準備直播 UI (聯機模式傳入全員資訊；單人搞怪載具或外隊策騎亦通知旁述開咪介紹！)
    const mpContext = isMpHost()
      ? { mode: state.mode, humanPlayers: mpHumanPlayers || [], roomBettors: mpRoomBettors }
      : (state.mode === 'jockey' && (state.jockeyVehicle !== 'horse' || soloOverseasMode)
        ? {
            mode: 'jockey',
            soloVehicle: state.jockeyVehicle !== 'horse' ? state.jockeyVehicle : null,
            soloOverseasMode,
            horseNum: state.jockeyMountNum
          }
        : null);
    _prepareLiveRaceUI(state.race, betHorseNumsArr, mpContext);

    state.lastFrameTime = performance.now();
    stopActiveRaceLoop();
    const myLoopToken = state.raceLoopToken;
    state.rafId = requestAnimationFrame((ts) => raceLoop(ts, myLoopToken));
  }

  // 聯機客端啟動同步賽事直播 (下注模式用同種子本地原生 60fps 運算，徹底零卡頓！)
  function startGuestRace(msg) {
    if (!state.meeting) return;
    stopActiveRaceLoop();
    state.raceResultsShown = false;
    state.currentRaceIdx = msg.raceIdx;
    state.viewingRaceIdx = msg.raceIdx;
    state.race = state.meeting.races[msg.raceIdx] || msg.race;
    state.mode = msg.mode || state.mode;
    state.race.status = 'racing';

    const myId = HKMultiplayer.getMyId();
    const myHp = (msg.humanPlayers || []).find(hp => hp.id === myId);
    if (myHp) state.jockeyMountNum = myHp.horseNum;

    const betHorseNumsArr = getMyCurrentRaceBackedNums(state.race);
    const mpRoomBettors = Array.isArray(msg.roomBettors) ? msg.roomBettors : [];

    state.renderer.setViewMode(state.mode === 'jockey' ? state.jockeyViewMode : 'side');
    syncViewModeUI();

    if (state.mode === 'betting' && typeof msg.raceSeed === 'number') {
      // ★ 關鍵突破：公眾下注模式直接使用房主傳來的 raceSeed 在本地原生 60fps 模擬完全一致的賽事！
      state.engine = new HKRaceEngine.RaceEngine(state.race, {
        mode: 'betting',
        seed: msg.raceSeed,
        localPlayerId: myId,
        betHorseNums: betHorseNumsArr,
        roomBettors: mpRoomBettors,
        onCommentary: (cMsg, meta = {}) => {
          $('live-commentary').textContent = cMsg;
          if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
            HKCommentary.speak(cMsg, {
              priority: meta.priority ?? 2,
              excitement: meta.excitement ?? 0.5
            });
          }
        },
        onFinish: (outcome) => {
          const finalOutcome = state.pendingMpOutcome
            ? { ...state.pendingMpOutcome, replayData: outcome.replayData }
            : outcome;
          if (state.finishFallbackTimer) clearTimeout(state.finishFallbackTimer);
          state.finishFallbackTimer = setTimeout(() => {
            state.finishFallbackTimer = null;
            showResultsScreen(finalOutcome);
          }, 1100);
        }
      });
    } else {
      // 騎師實時對戰模式：使用 60fps 速度推算 + 0ms 本地轉向預測代理
      state.engine = HKMultiplayer.createRemoteProxy(
        state.race,
        state.mode,
        myId,
        msg.humanPlayers || [],
        betHorseNumsArr
      );
    }

    const mpContext = {
      mode: state.mode,
      humanPlayers: msg.humanPlayers || [],
      roomBettors: mpRoomBettors
    };
    _prepareLiveRaceUI(state.race, betHorseNumsArr, mpContext);

    state.lastFrameTime = performance.now();
    const myLoopToken = state.raceLoopToken;
    state.rafId = requestAnimationFrame((ts) => raceLoop(ts, myLoopToken));
  }

  function _prepareLiveRaceUI(race, betHorseNumsArr, mpContext = null) {
    showView('race');
    const localViewerId = isMpRoom() ? HKMultiplayer.getMyId() : 'local';
    const introText = typeof HKCommentary !== 'undefined'
      ? HKCommentary.SCRIPTS.preRaceIntro(race, betHorseNumsArr, mpContext, localViewerId)
      : `${race.venue.name} 第${race.raceNumber}場「${race.name}」(${race.distance}米) 馬匹已入閘！`;
    $('live-commentary').textContent = `🎙️ ${introText}`;
    if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
      HKCommentary.speak(introText, { priority: 2, excitement: 0.15 });
    }
    $('hud-jockey-controls').classList.toggle('hidden', state.mode !== 'jockey');
    $('hud-betting-controls').classList.toggle('hidden', state.mode !== 'betting');
    $('lb-camera-hint').textContent = state.mode === 'betting' ? '點擊鎖定鏡頭' : '即時走位';

    if (state.mode === 'jockey') {
      const mount = race.horses.find(h => h.number === state.jockeyMountNum) || race.horses[0];
      const activeRunner = state.engine && typeof state.engine.getPlayerRunner === 'function' ? state.engine.getPlayerRunner() : null;
      const v = (activeRunner && activeRunner.vehicle) || state.jockeyVehicle || 'horse';
      const vBadge = v === 'f1' ? '🏎️ F1跑車・' : v === 'moto' ? '🏍️ 電單車・' : '';
      $('hud-mount-name').textContent = `${vBadge}${mount.number}號「${mount.name}」`;
      if ($('hud-stamina-label')) {
        $('hud-stamina-label').textContent = v === 'f1' ? '🔋 ERS電量' : v === 'moto' ? '⛽ 油箱能量' : '⚡ 體力值';
      }
      if ($('hud-rhythm-label')) {
        $('hud-rhythm-label').textContent = v === 'f1' ? '🏎️ DRS增壓' : v === 'moto' ? '🏍️ 氮氣催油' : '🎯 節奏打鞭';
      }
      $('pad-whip-label').textContent = v === 'f1' ? '準備起跑！' : v === 'moto' ? '準備彈出！' : '準備出閘！';
      $('pad-whip-hint').textContent = v === 'horse' ? '開閘即按！' : '開閘狂轟油門！';
      applyPaceMode('cruise');
    } else {
      renderLiveBetsStrip();
      document.querySelectorAll('.speed-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.speed === '1');
        // 聯機對戰鎖定 1x 同步速度，避免各玩家不同步
        b.disabled = isMpRoom() && b.dataset.speed !== '1';
        b.classList.toggle('control-locked', isMpRoom() && b.dataset.speed !== '1');
      });
      $('btn-cam-leader').classList.add('active');
      $('btn-cam-bet').classList.remove('active');
    }
  }

  function raceLoop(now, loopToken) {
    if (loopToken !== state.raceLoopToken || !state.engine) return;
    const dt = (now - state.lastFrameTime) / 1000;
    state.lastFrameTime = now;

    state.engine.update(dt);
    if (isMpHost()) {
      HKMultiplayer.hostBroadcastFrame(state.engine);
    }
    state.renderer.render(state.engine);
    updateRaceHUD();

    if (loopToken !== state.raceLoopToken || !state.engine) return;

    if (state.engine.phase !== 'finished') {
      state.rafId = requestAnimationFrame((ts) => raceLoop(ts, loopToken));
    } else {
      // 完賽後再補繪幾幀讓馬匹緩步收韁 (受 loopToken 保護，切入賽果頁即自動停止)
      let tailFrames = 45;
      const tailLoop = () => {
        if (loopToken !== state.raceLoopToken || !state.engine || tailFrames-- <= 0) return;
        state.engine.update(0.016);
        state.renderer.render(state.engine);
        state.rafId = requestAnimationFrame(tailLoop);
      };
      state.rafId = requestAnimationFrame(tailLoop);
    }
  }

  function updateRaceHUD() {
    const eng = state.engine;
    $('live-clock').textContent = HKRaceEngine.formatRaceTime(eng.raceClockSec);

    // 即時名次欄
    const sorted = eng.getSortedRunners();
    const lb = $('live-leaderboard-list');
    lb.innerHTML = sorted.map((r, i) => {
      const cls = [
        'lb-item',
        r.isPlayer ? 'is-player' : '',
        r.isBacked ? 'is-backed' : '',
        eng.cameraTargetNum === r.horse.number ? 'is-focused' : ''
      ].join(' ');
      return `
        <div class="${cls}" data-focus-num="${r.horse.number}">
          <span class="lb-pos">${i + 1}</span>
          <span class="lb-dot" style="background:${r.horse.silk.primary}"></span>
          <span class="lb-num">${r.horse.number}</span>
          <span class="lb-name">${r.horse.name}</span>
        </div>
      `;
    }).join('');

    if (state.mode === 'betting') {
      lb.querySelectorAll('[data-focus-num]').forEach(el => {
        el.addEventListener('click', () => {
          const num = Number(el.dataset.focusNum);
          eng.setCameraTarget(num);
          $('btn-cam-leader').classList.remove('active');
          $('btn-cam-bet').classList.remove('active');
        });
      });
    }

    // 騎師即時儀表板
    if (state.mode === 'jockey') {
      const p = eng.getPlayerRunner();
      if (!p) return;
      // 橫向視角下依對面直路/最後直路即時更新「向內欄/向外疊」按鈕箭咀方向
      if (state.jockeyViewMode === 'side' && state.renderer && typeof state.renderer.getSideViewOrientation === 'function') {
        const ori = state.renderer.getSideViewOrientation();
        const padIn = $('pad-inner');
        const padOut = $('pad-outer');
        if (padIn && padOut) {
          padIn.querySelector('.steer-arrow').textContent = ori.innerAtTop ? '▲' : '▼';
          padOut.querySelector('.steer-arrow').textContent = ori.innerAtTop ? '▼' : '▲';
        }
      }
      $('hud-rank-badge').textContent = `第 ${p.rank} 位 / ${eng.runners.length}`;
      $('hud-speed').textContent = `${(p.speed * 3.6).toFixed(1)} km/h`;

      const stamPct = Math.round((p.stamina / p.maxStamina) * 100);
      const fill = $('hud-stamina-fill');
      fill.style.width = `${stamPct}%`;
      fill.className = 'stamina-fill' + (stamPct < 22 ? ' low' : stamPct < 50 ? ' mid' : '');
      $('hud-stamina-val').textContent = `${stamPct}%`;

      const myHorseCrossed = p.x >= eng.race.distance;
      const myRemaining = eng.race.distance - p.x;
      const isVehicle = p.vehicle === 'moto' || p.vehicle === 'f1';
      const isF1 = p.vehicle === 'f1';
      const inWheelWhip = !myHorseCrossed
        && myRemaining <= 200
        && myRemaining > 0
        && eng.phase !== 'countdown'
        && eng.phase !== 'gate_window'
        && eng.phase !== 'finished';
      const otherHumansRacing = isMpRoom() && eng.runners.some(r => r.humanPlayerId && !r.isPlayer && !r.finished && r.x < eng.race.distance);

      // 首次進入最後 200 米自動彈出「車輪鞭解鎖」熱血提示！
      if (inWheelWhip && !state.wheelWhipNotified) {
        state.wheelWhipNotified = true;
        const wToast = isF1
          ? '🏎️🔥 最後 200 米！DRS+ERS 終極超頻模式！狂按 Space！'
          : isVehicle
            ? '🏍️🔥 最後 200 米！紅線全油門氮氣狂飆！狂按 Space！'
            : '🔥 最後 200 米！車輪鞭解鎖！狂按 Space 必完美！';
        showCanvasToast(wToast, '#ef4444', 2200);
        HKSound.playCountdown(false);
      }

      // 節奏打鞭游標 & 車輪鞭／載具全條發光狀態
      $('hud-rhythm-cursor').style.left = `${(eng.rhythmValue * 100).toFixed(1)}%`;
      const rhythmTrack = $('hud-rhythm-track');
      if (rhythmTrack) rhythmTrack.classList.toggle('wheel-whip-active', inWheelWhip || (isVehicle && eng.phase !== 'countdown'));
      $('hud-whip-left').textContent = isF1
        ? '🏎️ DRS ∞'
        : isVehicle
          ? '🏍️ 氮氣 ∞'
          : inWheelWhip
            ? '🔥 車輪鞭 ∞'
            : `鞭 ${eng.maxWhips - eng.whipsUsed}/${eng.maxWhips}`;

      // 動作標籤與打鞭黃金發光同步提示 (最後 200 米車輪鞭／搞怪載具氮氣全程發光，免睇節奏狂按！)
      const whipBtn = $('pad-whip');
      const whipHint = $('pad-whip-hint');
      if (eng.phase === 'countdown') {
        $('pad-whip-label').textContent = isVehicle ? '準備起跑' : '準備出閘';
        if (whipHint) whipHint.textContent = '等鈴聲響起...';
        if (whipBtn) { whipBtn.classList.remove('sweet-glow', 'wheel-whip-glow'); }
      } else if (eng.phase === 'gate_window') {
        $('pad-whip-label').textContent = isF1 ? '🏎️ 彈射起步！' : isVehicle ? '🏍️ 彈離合衝出！' : '立即出閘！';
        if (whipHint) whipHint.textContent = '🔔 快按衝出！';
        if (whipBtn) { whipBtn.classList.add('sweet-glow'); whipBtn.classList.remove('wheel-whip-glow'); }
      } else if (myHorseCrossed) {
        $('pad-whip-label').textContent = '🏁 已衝過終點';
        if (whipHint) whipHint.textContent = otherHumansRacing ? '等待其餘玩家衝線...' : '減速收韁中...';
        if (whipBtn) { whipBtn.classList.remove('sweet-glow', 'wheel-whip-glow'); }
      } else if (isVehicle) {
        $('pad-whip-label').textContent = isF1 ? '⚡ 開啟 DRS 渦輪！' : '🔥 催盡油門氮氣！';
        if (whipHint) whipHint.textContent = p.stamina < 4 ? '能量不足！' : (inWheelWhip ? '最後200m 終極超頻狂按！' : '無須睇節奏狂按加速！');
        if (whipBtn) {
          whipBtn.classList.toggle('wheel-whip-glow', inWheelWhip && p.stamina >= 4);
          whipBtn.classList.toggle('sweet-glow', !inWheelWhip && p.stamina >= 4);
        }
      } else if (inWheelWhip) {
        $('pad-whip-label').textContent = '🔥 車輪鞭連打！';
        if (whipHint) whipHint.textContent = p.stamina < 4 ? '體力已盡！' : '免睇節奏狂按必完美！';
        if (whipBtn) {
          whipBtn.classList.remove('sweet-glow');
          whipBtn.classList.toggle('wheel-whip-glow', p.stamina >= 4);
        }
      } else {
        $('pad-whip-label').textContent = '節奏打鞭';
        const inSweetSpot = Math.abs(eng.rhythmValue - 0.5) <= 0.135 && eng.whipCooldown <= 0 && eng.whipsUsed < eng.maxWhips && p.stamina >= 8;
        if (whipBtn) {
          whipBtn.classList.remove('wheel-whip-glow');
          whipBtn.classList.toggle('sweet-glow', inSweetSpot);
        }
        if (whipHint) {
          whipHint.textContent = eng.whipsUsed >= eng.maxWhips
            ? '等最後200m車輪鞭！'
            : inSweetSpot ? '✨ 黃金時機！快按！' : '亮金光即按！';
        }
      }

      const tag = $('hud-status-tag');
      if (myHorseCrossed) {
        tag.textContent = otherHumansRacing ? '🏁 已衝過終點！等待其餘玩家衝線...' : '🏁 已衝過終點！收韁緩步中';
        tag.className = 'status-tag draft';
      } else if (isVehicle) {
        tag.textContent = isF1
          ? (inWheelWhip ? '🏎️🔥 最後200米 DRS 全開極速衝線！' : '🏎️ F1 方程式搞怪出擊（娛樂賽無獎金）')
          : (inWheelWhip ? '🏍️🔥 最後200米 紅線全油門衝線！' : '🏍️ 重機電單車搞怪出擊（娛樂賽無獎金）');
        tag.className = 'status-tag boost';
      } else if (p.isBoxed) {
        tag.textContent = '⚠️ 前方塞車受阻！快移欄';
        tag.className = 'status-tag warn';
      } else if (inWheelWhip) {
        tag.textContent = '🔥 最後200米・車輪鞭解鎖！狂按衝線！';
        tag.className = 'status-tag boost';
      } else if (p.isFatigued) {
        tag.textContent = '💦 馬匹力弱，建議暫停打鞭';
        tag.className = 'status-tag warn';
      } else if (p.whipBoostTimer > 0) {
        tag.textContent = '🔥 衝刺加速中！';
        tag.className = 'status-tag boost';
      } else if (p.isDrafting) {
        tag.textContent = '🛡️ 遮擋省力中 (-38%消耗)';
        tag.className = 'status-tag draft';
      } else if (eng.input.hold) {
        tag.textContent = '🧘 收韁留力中';
        tag.className = 'status-tag';
      } else if (eng.input.urge) {
        tag.textContent = '🐎 積極推騎中';
        tag.className = 'status-tag boost';
      } else {
        tag.textContent = '✅ 望空順跑';
        tag.className = 'status-tag';
      }
    }
  }

  function renderLiveBetsStrip() {
    const strip = $('live-bets-strip');
    const curRNum = state.race.raceNumber;
    const allUpLegsThisRace = [];
    state.allUpTickets.filter(t => t.status === 'active').forEach(t => {
      t.legs.forEach(l => {
        if (l.raceNumber === curRNum && l.status === 'pending') {
          allUpLegsThisRace.push({ ticket: t, leg: l });
        }
      });
    });

    if (state.tickets.length === 0 && allUpLegsThisRace.length === 0) {
      strip.innerHTML = `<span class="muted">本場純觀賽（未落注）</span>`;
      return;
    }
    const singleHtml = state.tickets.map(t => {
      const info = HKBetting.BET_TYPES[t.type];
      return `<span class="live-bet-badge"><strong>${info.name}</strong> ${t.picks.join('-')}號 (${fmtMoney(t.stake)})</span>`;
    }).join('');
    const allUpHtml = allUpLegsThisRace.map(({ ticket, leg }) => {
      const pTxt = leg.pool === 'PLACE' ? '位置' : '獨贏';
      return `<span class="live-bet-badge" style="border-color:#ef4444;background:rgba(239,68,68,0.2)"><strong>🔥${ticket.legs.length}串1過關</strong> ${pTxt} ${leg.horseNumber}號 (${fmtMoney(ticket.stake)})</span>`;
    }).join('');
    strip.innerHTML = singleHtml + allUpHtml;
  }

  function showCanvasToast(text, borderColor = '#fbbf24', duration = 1400) {
    const toast = $('canvas-toast');
    toast.textContent = text;
    toast.style.borderColor = borderColor;
    toast.classList.remove('hidden');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.add('hidden'), duration);
  }

  // ==================== 賽果與派彩結算畫面 ====================
  function renderCurrentPhotoFinish() {
    if (!state.lastOutcome || !state.race) return;
    const results = state.lastOutcome.results;
    HKRaceRenderer.renderPhotoFinish($('photo-finish-canvas'), state.race, results, {
      zoom: state.pfZoom,
      highContrast: state.pfHighContrast
    });
    const zoomBtn = $('btn-pf-zoom');
    if (zoomBtn) {
      zoomBtn.textContent = state.pfZoom === 2 ? '🔍 恢復 1x 全景' : '🔎 2x 鼻位特寫';
      zoomBtn.classList.toggle('active', state.pfZoom === 2);
    }
    const hcBtn = $('btn-pf-contrast');
    if (hcBtn) hcBtn.classList.toggle('active', state.pfHighContrast);
  }

  function showResultsScreen(rawOutcome) {
    if (state.raceResultsShown) {
      renderMpResultsCard();
      return;
    }
    stopActiveRaceLoop();
    const race = state.race;
    if (!race) return;
    const outcome = hydrateOutcome(rawOutcome, race);
    if (!outcome || !Array.isArray(outcome.results) || outcome.results.length === 0) {
      showView('lobby');
      return;
    }
    state.raceResultsShown = true;
    race.status = 'finished';
    race.results = outcome.results;
    if (outcome.replayData && outcome.replayData.frames && outcome.replayData.frames.length > 0) {
      race.savedReplayBundle = {
        replayData: outcome.replayData,
        results: outcome.results,
        isPhotoFinish: Boolean(outcome.isPhotoFinish),
        meetingName: state.meeting ? state.meeting.name : '',
        imported: false
      };
    }
    state.lastOutcome = outcome;
    // 若勝負在 0.45 馬位內，預設自動啟動 2x 鼻位特寫讓玩家一眼看清勝負！
    state.pfZoom = (outcome.results[1] && outcome.results[1].lengthsBehind <= 0.45) ? 2 : 1;
    state.pfHighContrast = false;

    const dividends = HKBetting.calculateOfficialDividends(race, outcome.results);

    $('res-photo-badge').classList.toggle('hidden', !outcome.isPhotoFinish);
    $('res-title').textContent = `第 ${race.raceNumber} 場「${race.name}」官方賽果`;
    $('res-subtitle').textContent = `${race.venue.name} ・ ${race.distance}米 ・ ${race.going.name} ・ 頭馬時間 ${outcome.results[0].timeStr}`;
    const marginText = outcome.results[1]
      ? `冠亞軍距離：${outcome.results[1].marginStr}${outcome.isPhotoFinish ? '（終點影相判定）' : ''}`
      : '官方終點影相';
    $('pf-margin-pill').textContent = marginText;

    // 切換模式按鈕 (聯機對戰中嚴格鎖定不可切換)
    const switchBtn = $('btn-switch-mode-after');
    switchBtn.classList.toggle('hidden', isMpRoom());
    switchBtn.textContent = state.mode === 'betting'
      ? '🏇 下一場改玩騎師下場'
      : '🎫 下一場改玩公眾下注';

    // 官方名次表 (聯機騎師模式顯示每位玩家的真實暱稱！)
    const myMpId = isMpRoom() ? HKMultiplayer.getMyId() : null;
    $('results-tbody').innerHTML = outcome.results.map(r => {
      const isMe = isMpRoom()
        ? (r.humanPlayerId && r.humanPlayerId === myMpId)
        : r.isPlayer;
      const isOtherHuman = Boolean(r.humanPlayerName && !isMe);
      const medalCls = r.rank <= 3 ? `rank-medal rank-${r.rank}` : '';
      const rowHighlight = isMe
        ? 'style="background:rgba(56,189,248,0.16)"'
        : isOtherHuman
          ? 'style="background:rgba(16,185,129,0.14)"'
          : r.isBacked ? 'style="background:rgba(251,191,36,0.12)"' : '';
      const isVehEntry = r.vehicle === 'moto' || r.vehicle === 'f1';
      const vBadge = r.vehicle === 'f1'
        ? ' <span class="style-pill" style="background:#dc2626">🏎️F1跑車・無獎金</span>'
        : r.vehicle === 'moto'
          ? ' <span class="style-pill" style="background:#ea580c">🏍️電單車・無獎金</span>'
          : '';
      // 賽後揭曉外隊馬匹隱藏香港場地適性（刺客黑馬 / 遠征穩健 / 水土不服）！
      const ovRevealBadge = (r.horse.isOverseas && r.horse.overseasCountry)
        ? ` <span class="overseas-pill">${r.horse.overseasCountry.flag}外隊</span>` + (r.horse.overseasAdaptLabel
          ? `<span class="overseas-adapt-pill is-${r.horse.overseasAdapt || 'normal'}">${r.horse.overseasAdaptLabel}</span>`
          : '')
        : '';
      const badge = (isMe ? ` <span class="style-pill" style="background:#0284c7">${isVehEntry ? '你駕駛' : '你策騎'}</span>`
                  : isOtherHuman ? ` <span class="style-pill" style="background:#059669">👤${r.humanPlayerName}</span>`
                  : r.isBacked ? ' <span class="style-pill" style="background:#d97706">已投注</span>' : '') + vBadge + ovRevealBadge;
      const jockeyCol = isMe ? `<strong>你 (${r.vehicle === 'f1' ? 'F1車手' : r.vehicle === 'moto' ? '重機車手' : '客串騎師'})</strong>`
                      : isOtherHuman ? `<strong>${r.humanPlayerName}</strong>`
                      : r.horse.jockey.name;
      return `
        <tr ${rowHighlight}>
          <td><span class="${medalCls}">${r.rank}</span></td>
          <td><span class="horse-num-box">${r.horse.number}</span></td>
          <td>${HKData.renderSilkSVG(r.horse.silk, 28)}</td>
          <td><strong>${r.horse.name}</strong>${badge}</td>
          <td>${jockeyCol}</td>
          <td style="font-family:monospace">${r.timeStr}</td>
          <td>${r.marginStr}</td>
          <td style="font-family:monospace">${HKData.formatOddsStr(r.horse.winOdds)}</td>
        </tr>
      `;
    }).join('');

    // 官方派彩表 (每 $10)
    $('res-dividends-content').innerHTML = `
      <div class="div-row">
        <span class="div-pool">獨贏</span>
        <span class="div-combo">${dividends.win.horse.number}號 ${dividends.win.horse.name}</span>
        <span class="div-amt">${fmtMoney(dividends.win.dividend)}</span>
      </div>
      ${dividends.place.map((p, idx) => `
        <div class="div-row">
          <span class="div-pool">${idx === 0 ? '位置' : ''}</span>
          <span class="div-combo">${p.horse.number}號 ${p.horse.name}</span>
          <span class="div-amt">${fmtMoney(p.dividend)}</span>
        </div>
      `).join('')}
      <div class="div-row">
        <span class="div-pool">連贏 (Q)</span>
        <span class="div-combo">${dividends.quinella.pair.join(' , ')} 號</span>
        <span class="div-amt">${fmtMoney(dividends.quinella.dividend)}</span>
      </div>
      ${dividends.quinellaPlace.map((pq, idx) => `
        <div class="div-row">
          <span class="div-pool">${idx === 0 ? '位置Q' : ''}</span>
          <span class="div-combo">${pq.pair.join(' , ')} 號</span>
          <span class="div-amt">${fmtMoney(pq.dividend)}</span>
        </div>
      `).join('')}
      <div class="div-row">
        <span class="div-pool">單T</span>
        <span class="div-combo">${dividends.trio.nums.join(' , ')} 號</span>
        <span class="div-amt">${fmtMoney(dividends.trio.dividend)}</span>
      </div>
    `;

    // 檢核所有進行中「過關 (All-Up)」注單於本場的過關戰況！
    const allUpEval = HKBetting.evaluateAllUpAfterRace(state.allUpTickets, race.raceNumber, dividends);
    if (allUpEval.totalPayout > 0) {
      setActiveBalance(getActiveBalance() + allUpEval.totalPayout);
      if (!isMpRoom()) {
        state.profile.betTotalReturn += allUpEval.totalPayout;
        allUpEval.newlyWon.forEach(t => {
          state.profile.history.unshift({
            mode: 'betting',
            raceLabel: `🔥 ${t.legs.length}串1 混合過關 (${state.meeting.name})`,
            detail: `${t.legs.map(l => `R${l.raceNumber}#${l.horseNumber}`).join('×')} 全數過關！總倍數 ${t.accumulatedMult.toFixed(1)}倍`,
            net: t.payout - t.stake
          });
        });
      }
      HKSound.playFanfare(true);
      if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
        const biggest = allUpEval.newlyWon[0];
        setTimeout(() => {
          HKCommentary.speak(HKCommentary.SCRIPTS.allUpJackpot(biggest.legs.length, allUpEval.totalPayout), { priority: 3, excitement: 0.92 });
        }, 1200);
      }
    }

    const hasAllUpUpdate = allUpEval.newlyWon.length > 0 || allUpEval.progressed.length > 0 || allUpEval.newlyLost.length > 0;
    const allUpUpdateHtml = hasAllUpUpdate ? `
      <div style="margin-top:12px;border-top:1px solid rgba(148,163,184,0.2);padding-top:10px;display:flex;flex-direction:column;gap:6px">
        <div style="font-size:0.84rem;font-weight:800;color:#fbbf24">🔥 混合過關戰況更新</div>
        ${allUpEval.newlyWon.map(t => `
          <div class="ticket-item" style="border-left-color:#10b981;background:rgba(16,185,129,0.18)">
            <div class="ticket-item-meta">
              <div><strong style="color:#4ade80">🏆 ${t.legs.length}串1 全部過關！</strong> (${t.accumulatedMult.toFixed(1)}倍)</div>
              <div class="ticket-sub">注額 ${fmtMoney(t.stake)}</div>
            </div>
            <strong style="color:#4ade80;font-size:1.05rem">+${fmtMoney(t.payout)}</strong>
          </div>
        `).join('')}
        ${allUpEval.progressed.map(({ ticket, leg, remaining }) => `
          <div class="ticket-item" style="border-left-color:#fbbf24">
            <div class="ticket-item-meta">
              <div><strong style="color:#fde68a">✅ 第 ${leg.raceNumber} 場過關！</strong> (${leg.horseNumber}號${leg.horseName} ${leg.actualMult}x)</div>
              <div class="ticket-sub">${ticket.legs.length}串1 已累積 ${ticket.accumulatedMult.toFixed(1)}倍，尚餘 ${remaining} 關！</div>
            </div>
            <strong style="color:#fbbf24">衝刺中 🔥</strong>
          </div>
        `).join('')}
        ${allUpEval.newlyLost.map(({ ticket, leg }) => `
          <div class="ticket-item" style="border-left-color:#ef4444">
            <div class="ticket-item-meta">
              <div><strong style="color:#fca5a5">❌ ${ticket.legs.length}串1 於第 ${leg.raceNumber} 場斷纜</strong></div>
              <div class="ticket-sub">${leg.horseNumber}號${leg.horseName} 未能命中 (${fmtMoney(ticket.stake)})</div>
            </div>
            <strong style="color:#94a3b8">未過關</strong>
          </div>
        `).join('')}
      </div>
    ` : '';

    // 依模式結算並寫入存檔 (聯機騎師模式自動抓自己 playerId 的個人騎師報告！)
    const myJockeyReport = (isMpRoom() && outcome.jockeyReports && outcome.jockeyReports[myMpId])
      ? outcome.jockeyReports[myMpId]
      : outcome.jockeyReport;

    if (state.mode === 'jockey' && myJockeyReport) {
      $('res-jockey-card').classList.remove('hidden');
      $('res-my-payout-card').classList.toggle('hidden', !hasAllUpUpdate);
      if (hasAllUpUpdate) {
        $('res-my-payout-content').innerHTML = `<div class="payout-summary-box">${allUpUpdateHtml}</div>`;
      }
      const rep = myJockeyReport;
      const mount = race.horses.find(h => h.number === (rep.horseNum || state.jockeyMountNum)) || race.horses[0];
      const isExhibition = Boolean(rep.isExhibition || rep.vehicle === 'moto' || rep.vehicle === 'f1');

      if (!isExhibition) {
        state.profile.jockeyRides++;
        if (rep.rank === 1) state.profile.jockeyWins++;
        if (rep.rank <= 3) state.profile.jockeyPlaces++;
        state.profile.jockeyEarnings += rep.totalEarn;
        setActiveBalance(getActiveBalance() + rep.totalEarn);
      }

      const vName = rep.vehicle === 'f1' ? '🏎️ F1跑車' : rep.vehicle === 'moto' ? '🏍️ 電單車' : `${mount.number}號「${mount.name}」`;
      const ovBonus = Number(rep.overseasBonus) || 0;
      const ovDetailTag = !isExhibition && mount.isOverseas
        ? (ovBonus > 0 ? '・🌍受邀外隊奪冠加碼！' : rep.overseasMode === 'invited' ? '・🌍外隊受邀主戰' : '・💰買起外隊')
        : '';
      state.profile.history.unshift({
        mode: 'jockey',
        raceLabel: `第${race.raceNumber}場 ${race.venue.shortName} ${race.distance}m`,
        detail: isExhibition
          ? `🤡 搞怪駕駛 ${vName} 獲第 ${rep.rank} 名 (純娛樂無獎金)`
          : `策騎 ${mount.number}號「${mount.name}」獲第 ${rep.rank} 名 (評級 ${rep.grade}${ovDetailTag})`,
        net: isExhibition ? 0 : rep.totalEarn
      });

      if (rep.rank === 1) HKSound.playFanfare(true);
      else if (rep.rank <= 3) HKSound.playFanfare(false);

      const earnLine = isExhibition
        ? `<p style="font-size:0.84rem;color:#fca5a5;font-weight:700">🤡 搞怪娛樂模式（${vName}）：不設策騎費及獎金分成 ＝ <strong>$0</strong>（不計入正式勝場）</p>`
        : ovBonus > 0
          ? `<p style="font-size:0.84rem;color:#fde68a;font-weight:800">👑 受邀外隊主戰奪冠！策騎費 ${fmtMoney(rep.ridingFee)} + 分成 ${fmtMoney(rep.prizeShare)} + 🌍 國際奪冠加碼 <strong style="color:#fbbf24">+${fmtMoney(ovBonus)}</strong> ＝ <strong style="color:#4ade80;font-size:0.98rem">+${fmtMoney(rep.totalEarn)}</strong></p>`
          : `<p class="muted" style="font-size:0.84rem">策騎費 ${fmtMoney(rep.ridingFee)} + 獎金分成 ${fmtMoney(rep.prizeShare)} ＝ <strong style="color:#6ee7b7">+${fmtMoney(rep.totalEarn)}</strong></p>`;

      $('res-jockey-content').innerHTML = `
        <div class="jockey-grade-box">
          <div class="jockey-summary-top">
            <div class="grade-circle">${rep.grade}</div>
            <div>
              <h4 style="font-size:1.12rem">第 ${rep.rank} 名完賽！${isExhibition ? `${vName} 娛樂登場` : `策騎評分 ${rep.score} 分`}</h4>
              ${earnLine}
            </div>
          </div>
          <div class="jockey-metrics-grid">
            <div class="jm-box"><span>起步反應</span><strong>${rep.stats.gateGrade}</strong></div>
            <div class="jm-box"><span>${isExhibition ? '渦輪 / 氮氣加速' : '完美節奏打鞭'}</span><strong>${rep.stats.perfectWhips} / ${rep.stats.totalWhips} 次</strong></div>
            <div class="jm-box"><span>遮擋省力時間</span><strong>${rep.stats.draftSeconds.toFixed(1)} 秒</strong></div>
            <div class="jm-box"><span>受阻塞車時間</span><strong>${rep.stats.boxedSeconds.toFixed(1)} 秒</strong></div>
          </div>
        </div>
      `;
    } else {
      $('res-jockey-card').classList.add('hidden');
      $('res-my-payout-card').classList.remove('hidden');

      let raceBetPayoutTotal = allUpEval.totalPayout;

      if (state.tickets.length === 0) {
        $('res-my-payout-content').innerHTML = `
          <div class="payout-summary-box">
            ${hasAllUpUpdate ? '' : '<div class="empty-tip">本場為純觀賽模式，沒有單場下注紀錄。準備好下一場小試牛刀嗎？</div>'}
            ${allUpUpdateHtml}
          </div>
        `;
      } else {
        const settlement = HKBetting.settleTickets(state.tickets, dividends);
        raceBetPayoutTotal += settlement.totalPayout;
        setActiveBalance(getActiveBalance() + settlement.totalPayout);
        if (!isMpRoom()) {
          state.profile.betTotalStake += settlement.totalStake;
          state.profile.betTotalReturn += settlement.totalPayout;

          state.profile.history.unshift({
            mode: 'betting',
            raceLabel: `第${race.raceNumber}場 ${race.venue.shortName} ${race.distance}m`,
            detail: `共投 ${settlement.tickets.length} 注 (注額 ${fmtMoney(settlement.totalStake)}，派彩 ${fmtMoney(settlement.totalPayout)})`,
            net: settlement.netProfit
          });
        }

        if (settlement.totalPayout > 0 && allUpEval.totalPayout === 0) {
          HKSound.playFanfare(settlement.netProfit >= 500);
          if (settlement.netProfit > 0 && typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
            setTimeout(() => {
              HKCommentary.speak(HKCommentary.SCRIPTS.betWinCongrats(settlement.netProfit), { priority: 2, excitement: 0.72 });
            }, 900);
          }
        }

        const isWin = settlement.netProfit >= 0 && settlement.totalPayout > 0;
        $('res-my-payout-content').innerHTML = `
          <div class="payout-summary-box">
            <div class="profit-banner ${isWin ? 'win' : 'lose'}">
              <div style="font-size:0.84rem;color:#cbd5e1">
                本場單場注額 ${fmtMoney(settlement.totalStake)} ｜ 單場派彩 ${fmtMoney(settlement.totalPayout)}
              </div>
              <div class="profit-big" style="color:${settlement.netProfit >= 0 ? '#4ade80' : '#f87171'}">
                ${settlement.netProfit >= 0 ? '+' : ''}${fmtMoney(settlement.netProfit)}
              </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px">
              ${settlement.tickets.map(t => {
                const info = HKBetting.BET_TYPES[t.type];
                return `
                  <div class="ticket-item" style="border-left-color:${t.won ? '#10b981' : '#64748b'}">
                    <div>
                      <span class="ticket-type-tag">${info.name}</span>
                      <strong>${t.picks.join(' + ')} 號</strong>
                      <span class="muted"> (注 ${fmtMoney(t.stake)})</span>
                    </div>
                    <strong style="color:${t.won ? '#4ade80' : '#94a3b8'}">
                      ${t.won ? `中彩 +${fmtMoney(t.payout)}` : '未中'}
                    </strong>
                  </div>
                `;
              }).join('')}
            </div>
            ${allUpUpdateHtml}
          </div>
        `;
      }

      // 聯機下注模式：向房主回報本場贏得總獎金，即時更新房間排行榜！
      if (isMpRoom()) {
        HKMultiplayer.reportBetPrize(race.raceNumber, raceBetPayoutTotal, state.mpBalance);
      }
      state.tickets = [];
    }

    // 聯機房間排行榜顯示與「下一場」按鈕控制
    renderMpResultsCard();
    const isLastRaceOfDay = state.currentRaceIdx + 1 >= state.meeting.races.length;
    const nextBtn = $('btn-next-race');
    if (isMpGuest()) {
      nextBtn.disabled = true;
      nextBtn.classList.add('control-locked');
      nextBtn.textContent = isLastRaceOfDay
        ? '⏳ 等待房主揭曉賽日總決賽頒獎台...'
        : `⏳ 等待房主進入第 ${state.currentRaceIdx + 2} 場...`;
    } else {
      nextBtn.disabled = false;
      nextBtn.classList.remove('control-locked');
      nextBtn.textContent = isLastRaceOfDay
        ? (isMpHost() ? '🏆 揭曉賽日聯機總決賽頒獎台！' : '🌅 全日完賽・進入下個賽馬日')
        : `➡️ 進入第 ${state.currentRaceIdx + 2} 場「${state.meeting.races[state.currentRaceIdx + 1].name}」`;
    }

    state.profile.history = state.profile.history.slice(0, 40);
    saveAllProgress();
    updateTopbar();
    showView('results');
    setTimeout(() => renderCurrentPhotoFinish(), 30);
  }

  // ==================== 賽事回放檔下載與匯入 (.hkrace.json) + 存檔匯出/匯入 (.hksave.json) ====================
  function triggerJsonDownload(obj, filename) {
    const jsonStr = JSON.stringify(obj);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 200);
  }

  function formatStampForFile(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
  }

  function buildCompactReplayDownload(bundle) {
    const rd = bundle.replayData;
    const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const compactFrames = (rd.frames || []).map(f => ({
      t: round2(f.t),
      phase: f.phase,
      runners: (f.runners || []).map(r => ({
        n: r.n,
        x: round2(r.x),
        l: round2(r.l),
        s: round2(r.s),
        sp: round2(r.sp),
        ...(Number.isFinite(r.st) ? { st: round2(r.st), ms: round2(r.ms) } : {}),
        ...(Number.isFinite(r.ft) ? { ft: Math.round(r.ft * 10000) / 10000 } : {}),
        wb: round2(r.wb),
        wa: round2(r.wa),
        d: r.d ? 1 : 0,
        b: r.b ? 1 : 0,
        f: r.f ? 1 : 0
      }))
    }));
    const { savedReplayBundle, results: _oldRes, ...cleanRace } = rd.race || {};
    return {
      type: 'hk_racing_replay',
      version: rd.engineVersion === 2 ? 2 : 1,
      savedAt: new Date().toISOString(),
      meetingName: bundle.meetingName || (state.meeting ? state.meeting.name : ''),
      isPhotoFinish: Boolean(bundle.isPhotoFinish),
      results: Array.isArray(bundle.results) ? bundle.results.map(r => ({
        rank: r.rank,
        number: r.horse ? r.horse.number : r.number,
        name: r.horse ? r.horse.name : r.name,
        jockeyName: r.humanPlayerName || (r.horse && r.horse.jockey ? r.horse.jockey.name : ''),
        timeStr: r.timeStr,
        marginStr: r.marginStr
      })) : null,
      replayData: {
        race: cleanRace,
        mode: rd.mode || 'betting',
        playerHorseNum: rd.playerHorseNum || null,
        vehicleMap: rd.vehicleMap || {},
        betHorseNums: Array.isArray(rd.betHorseNums) ? rd.betHorseNums : [],
        frames: compactFrames,
        events: Array.isArray(rd.events) ? rd.events : [],
        winnerTime: rd.winnerTime || 0,
        engineVersion: rd.engineVersion || 1,
        marginBasis: rd.marginBasis || 'legacy'
      }
    };
  }

  function downloadReplayBundle(bundle = null) {
    const target = bundle || state.activeReplayBundle || (state.lastOutcome && state.lastOutcome.replayData ? {
      replayData: state.lastOutcome.replayData,
      results: state.lastOutcome.results,
      isPhotoFinish: state.lastOutcome.isPhotoFinish,
      meetingName: state.meeting ? state.meeting.name : ''
    } : null);

    if (!target || !target.replayData || !Array.isArray(target.replayData.frames) || target.replayData.frames.length === 0) {
      alert('暫時沒有可下載的賽事回放數據！');
      return;
    }
    const pkg = buildCompactReplayDownload(target);
    const race = pkg.replayData.race;
    const safeName = String(race.name || '賽事').replace(/[\\/:*?"<>|\s]/g, '');
    const filename = `香江駿馬_R${race.raceNumber || 1}_${safeName}_${race.distance || 1200}m_${formatStampForFile()}.hkrace.json`;
    triggerJsonDownload(pkg, filename);
    HKSound.playBetConfirm();
  }

  async function importReplayFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rd = parsed && parsed.replayData ? parsed.replayData : parsed;
      if (!rd || !rd.race || !Array.isArray(rd.race.horses) || !Array.isArray(rd.frames) || rd.frames.length === 0) {
        alert('檔案格式不正確！請選擇從《香江駿馬》下載的賽事回放檔 (.hkrace.json)。');
        return;
      }
      const modalHist = $('modal-history');
      if (modalHist) modalHist.classList.add('hidden');

      openReplayModal({
        replayData: rd,
        results: parsed.results || null,
        isPhotoFinish: Boolean(parsed.isPhotoFinish),
        meetingName: parsed.meetingName || '',
        imported: true,
        fileName: file.name
      });
      HKSound.playBetConfirm();
    } catch (err) {
      alert(`匯入賽事回放失敗：${err && err.message ? err.message : 'JSON 檔案損毀或格式錯誤'}`);
    }
  }

  function exportSaveFile() {
    saveAllProgress();
    const pkg = {
      type: 'hk_racing_save',
      version: 2,
      exportedAt: new Date().toISOString(),
      profile: state.profile,
      session: buildSessionPayload()
    };
    const filename = `香江駿馬_存檔_${formatStampForFile()}.hksave.json`;
    triggerJsonDownload(pkg, filename);
    HKSound.playBetConfirm();
  }

  async function importSaveFile(file) {
    if (!file) return;
    const curRace = getCurrentRace();
    if (curRace && curRace.status === 'racing') {
      alert('賽事進行中無法還原存檔，請待本場完賽後再匯入！');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || (!parsed.profile && typeof parsed.balance !== 'number')) {
        alert('存檔格式不正確！請選擇從《香江駿馬》匯出的存檔檔 (.hksave.json)。');
        return;
      }
      if (isMpRoom()) {
        HKMultiplayer.leaveRoom(false);
        $('modal-podium').classList.add('hidden');
        $('res-mp-card').classList.add('hidden');
      }
      const nextProfile = normalizeProfile(parsed.profile || parsed);
      state.profile = nextProfile;
      saveProfile();

      if (parsed.session && applySessionPayload(parsed.session)) {
        saveSessionState();
      } else {
        startNewMeeting(state.meetingTemplateId);
      }
      updateTopbar();
      openHistoryModal();
      HKSound.playBetConfirm();
      alert(`✅ 存檔已成功還原！\n目前戶口結餘：${fmtMoney(state.profile.balance)}（騎師 ${state.profile.jockeyWins}冠 / ${state.profile.jockeyRides}場）`);
    } catch (err) {
      alert(`匯入存檔失敗：${err && err.message ? err.message : '檔案損毀或格式錯誤'}`);
    }
  }

  function syncReplayVoiceButtonUI() {
    const btn = $('btn-replay-voice');
    if (!btn) return;
    btn.textContent = state.replayVoiceOn ? '🎙️ 旁述開' : '🔇 旁述關';
    btn.classList.toggle('active', state.replayVoiceOn);
  }

  // ==================== 第三人稱賽事重播彈窗控制 (支援賽日重播 + 匯入檔案 + 廣東話現場旁述!) ====================
  function openReplayModal(customBundle = null) {
    const bundle = customBundle || (state.lastOutcome && state.lastOutcome.replayData ? {
      replayData: state.lastOutcome.replayData,
      results: state.lastOutcome.results,
      isPhotoFinish: state.lastOutcome.isPhotoFinish,
      meetingName: state.meeting ? state.meeting.name : '',
      imported: false
    } : null);

    if (!bundle || !bundle.replayData || !Array.isArray(bundle.replayData.frames) || !bundle.replayData.frames.length) {
      alert('暫時沒有可重播的賽事紀錄。');
      return;
    }
    if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
    closeReplayModal();

    state.activeReplayBundle = bundle;
    const replayData = bundle.replayData;
    const race = replayData.race;
    const pill = $('replay-source-pill');
    if (pill) {
      pill.textContent = bundle.imported ? '📂 匯入回放' : '● REPLAY';
      pill.classList.toggle('is-imported', Boolean(bundle.imported));
    }
    const meetingPrefix = bundle.meetingName ? `${bundle.meetingName}・` : '';
    $('replay-modal-title').textContent = `🎬 ${meetingPrefix}第 ${race.raceNumber} 場「${race.name}」(${race.distance}m)`;
    $('modal-replay').classList.remove('hidden');

    // 預設沿用目前廣東話旁述開關狀態，並支援重播中隨時切換！
    state.replayVoiceOn = (typeof HKCommentary !== 'undefined') ? HKCommentary.isEnabled() : false;
    syncReplayVoiceButtonUI();

    // 建立焦點馬匹下拉選單 (兼容賽日重播與匯入檔案的賽果格式)
    const focusSel = $('select-replay-focus');
    let winnerNum = null;
    if (Array.isArray(bundle.results) && bundle.results.length > 0) {
      winnerNum = bundle.results[0].horse ? bundle.results[0].horse.number : bundle.results[0].number;
    }
    if (!winnerNum && replayData.frames.length > 0) {
      const lastFrame = replayData.frames[replayData.frames.length - 1];
      if (lastFrame && Array.isArray(lastFrame.runners) && lastFrame.runners.length > 0) {
        const top = [...lastFrame.runners].sort((a, b) => b.x - a.x)[0];
        if (top) winnerNum = top.n;
      }
    }
    const defaultTarget = replayData.playerHorseNum
      || (replayData.betHorseNums && replayData.betHorseNums[0])
      || winnerNum;

    focusSel.innerHTML = `<option value="">領先馬匹 (自動切換)</option>` +
      race.horses.map(h => {
        const tag = replayData.playerHorseNum === h.number ? ' ★策騎馬'
                  : (replayData.betHorseNums && replayData.betHorseNums.includes(h.number)) ? ' 🎫已投注'
                  : h.number === winnerNum ? ' 🏆冠軍' : '';
        const sel = h.number === defaultTarget ? 'selected' : '';
        return `<option value="${h.number}" ${sel}>${h.number}號 ${h.name}${tag}</option>`;
      }).join('');

    // 初始化重播控制器 (支援廣東話旁述實時同步發聲!)
    state.replayController = new HKReplayPlayer.ReplayController($('replay-canvas'), replayData, {
      voiceEnabled: state.replayVoiceOn,
      onCommentaryEvent: (msg, meta = {}) => {
        if (!state.replayVoiceOn || typeof HKCommentary === 'undefined') return;
        if (!HKCommentary.isEnabled()) {
          HKCommentary.setEnabled(true);
          updateVoiceButtonUI();
        }
        HKCommentary.speak(msg, {
          priority: meta.priority ?? 2,
          excitement: meta.excitement ?? 0.6
        });
      },
      onUpdateUI: (info) => {
        const tStr = HKRaceEngine.formatRaceTime(info.currentTime);
        const endStr = HKRaceEngine.formatRaceTime(info.endTime);
        $('replay-clock').textContent = tStr;
        $('replay-time-cur').textContent = tStr;
        $('replay-time-end').textContent = endStr;
        $('replay-scrubber').value = Math.round(info.fraction * 1000);
        $('replay-commentary').textContent = info.commentary;
        $('btn-replay-play').textContent = info.playing ? '⏸️ 暫停' : '▶️ 播放';

        // 更新重播右側排名榜 (點擊可即時切換第三人稱追隨焦點！)
        const lb = $('replay-lb-list');
        const curTarget = state.replayController ? state.replayController.cameraTargetNum : null;
        lb.innerHTML = info.sorted.map((r, i) => {
          const cls = [
            'lb-item',
            r.isPlayer ? 'is-player' : '',
            r.isBacked ? 'is-backed' : '',
            curTarget === r.horse.number ? 'is-focused' : ''
          ].join(' ');
          return `
            <div class="${cls}" data-rfocus="${r.horse.number}">
              <span class="lb-pos">${i + 1}</span>
              <span class="lb-dot" style="background:${r.horse.silk.primary}"></span>
              <span class="lb-num">${r.horse.number}</span>
              <span class="lb-name">${r.horse.name}</span>
            </div>
          `;
        }).join('');
        lb.querySelectorAll('[data-rfocus]').forEach(el => {
          el.addEventListener('click', () => {
            if (!state.replayController) return;
            const num = Number(el.dataset.rfocus);
            state.replayController.setCameraTarget(num);
            $('select-replay-focus').value = String(num);
          });
        });
      }
    });

    state.replayController.setCameraTarget(defaultTarget);
    // 重置按鈕狀態
    $('btn-replay-cam-chase').classList.add('active');
    $('btn-replay-cam-side').classList.remove('active');
    document.querySelectorAll('.replay-spd-btn').forEach(b => b.classList.toggle('active', b.dataset.rspd === '1'));

    setTimeout(() => {
      if (state.replayController) {
        state.replayController.resize();
        state.replayController.play();
      }
    }, 40);
  }

  function closeReplayModal() {
    if (state.replayController) {
      state.replayController.destroy();
      state.replayController = null;
    }
    state.activeReplayBundle = null;
    if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
    const modal = $('modal-replay');
    if (modal) modal.classList.add('hidden');
  }

  // ==================== 4 人聯機系統整合 (PeerJS P2P) ====================
  function initMultiplayerSystem() {
    if (typeof HKMultiplayer === 'undefined') return;

    // 載入已存暱稱
    const savedNick = localStorage.getItem('hk_racing_nickname');
    const nickEl = $('mp-nickname');
    if (nickEl) {
      nickEl.value = savedNick || `馬迷${Math.floor(1000 + Math.random() * 8999)}`;
    }

    HKMultiplayer.setCallbacks({
      onStatus: (text, isErr = false) => {
        const el = $('mp-modal-status');
        if (el) {
          el.textContent = text;
          el.classList.toggle('error', isErr);
        }
      },
      onRoomNotice: (text) => {
        showMpRoomNotice(text);
      },
      onRoomUpdate: (rm) => {
        renderMpRoomBar(rm);
        renderMpResultsCard();
        if (rm) {
          state.mode = rm.mode;
          state.meetingTemplateId = rm.meetingTemplateId;
          const sel = $('select-meeting');
          if (sel) sel.value = rm.meetingTemplateId;
          const me = rm.players.find(p => p.id === HKMultiplayer.getMyId());
          if (me) {
            state.mpMyReady = Boolean(me.ready);
            if (me.mountNum) state.jockeyMountNum = me.mountNum;
            if (me.vehicle && me.vehicle !== state.jockeyVehicle) {
              state.jockeyVehicle = me.vehicle;
              syncVehicleUI();
            }
          }
          updateTopbar();
          updateRaceStartButtons();
          if (state.race) {
            renderRaceCard();
            if (state.mode === 'jockey') renderJockeyPanel();
            else renderBettingPanel();
          }

          // 全方位防卡死自癒守衛 (涵蓋賽道直播頁 + 舊場賽果頁 + 新賽日切換 + 頒獎台！)
          if (isMpGuest()) {
            const inRaceView = $('view-race') && $('view-race').classList.contains('active');
            const inResultsView = $('view-results') && $('view-results').classList.contains('active');
            const needFreshMeeting = !state.meeting || (rm.meetingSeq && state.mpMeetingSeq && rm.meetingSeq !== state.mpMeetingSeq);

            if (needFreshMeeting) {
              HKMultiplayer.requestMeetingSync();
            } else if (rm.phase === 'lobby' && (inResultsView || inRaceView || rm.currentRaceIdx !== state.currentRaceIdx)) {
              advanceGuestToLobbyRace(rm.currentRaceIdx);
            } else if (rm.phase === 'results' && inRaceView && !state.raceResultsShown && !state.pendingMpOutcome) {
              showCanvasToast('🔄 正在同步房主官方賽果...', '#38bdf8', 1500);
              HKMultiplayer.requestFinishSync(rm.currentRaceIdx);
            } else if (rm.phase === 'podium' && $('modal-podium').classList.contains('hidden')) {
              stopActiveRaceLoop();
              state.engine = null;
              if (inRaceView) showView('lobby');
              showPodiumModal(rm);
            }
          }
        } else {
          updateTopbar();
          if (state.race) {
            renderMeetingSchedule();
            renderRaceCard();
          }
        }
      },
      onMeetingSync: (meeting, currentRaceIdx, meetingSeq = 1) => {
        // 客端收到房主同步的完整 8 場賽程表 (先確保中止舊場動畫循環，避免背景殘留空跑!)
        stopActiveRaceLoop();
        state.engine = null;
        state.raceResultsShown = false;
        $('modal-podium').classList.add('hidden');
        closeReplayModal();
        // 還原已精簡的既有場次 results.horse 參照 (若有)
        if (meeting && Array.isArray(meeting.races)) {
          meeting.races.forEach(r => {
            if (Array.isArray(r.results) && Array.isArray(r.horses)) {
              const byNum = new Map(r.horses.map(h => [h.number, h]));
              r.results = r.results
                .map(item => {
                  const horse = item.horse || byNum.get(item.horseNum) || null;
                  return horse ? { ...item, horse } : null;
                })
                .filter(Boolean);
            }
          });
        }
        state.meeting = meeting;
        state.mpMeetingSeq = meetingSeq || 1;
        state.meetingTemplateId = meeting.templateId;
        state.currentRaceIdx = currentRaceIdx || 0;
        state.viewingRaceIdx = state.currentRaceIdx;
        state.tickets = [];
        if (state.currentRaceIdx === 0) {
          // 全新聯機賽日開始：重置客端對戰籌碼、過關單與外隊邀請/買斷紀錄
          state.mpBalance = 10000;
          state.allUpTickets = [];
          state.allUpDraftLegs = [];
          state.overseasBuyouts = {};
          state.overseasInvites = {};
        }
        state.mpMyReady = false;
        const rm = HKMultiplayer.getRoom();
        if (rm) {
          state.mode = rm.mode;
          const me = rm.players.find(p => p.id === HKMultiplayer.getMyId());
          if (me && me.mountNum) state.jockeyMountNum = me.mountNum;
        }
        viewRaceByIndex(state.currentRaceIdx, true);
        updateTopbar();
      },
      onRaceAdvance: (nextIdx, meetingSeq) => {
        if (!state.meeting || (meetingSeq && state.mpMeetingSeq && meetingSeq !== state.mpMeetingSeq)) {
          HKMultiplayer.requestMeetingSync();
          return;
        }
        const inLobby = $('view-lobby') && $('view-lobby').classList.contains('active');
        if (!inLobby || state.currentRaceIdx !== nextIdx) {
          advanceGuestToLobbyRace(nextIdx);
        }
      },
      onRaceStart: (msg) => {
        startGuestRace(msg);
      },
      onRaceClock: (hostClockSec) => {
        if (state.engine && typeof state.engine.syncRemoteClock === 'function') {
          state.engine.syncRemoteClock(hostClockSec);
        }
      },
      onRaceCommentary: (msg, meta) => {
        // 下注模式已於本地確定性引擎即時旁述，免重複發聲
        if (state.mode === 'betting') return;
        $('live-commentary').textContent = msg;
        if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
          HKCommentary.speak(msg, {
            priority: (meta && meta.priority) ?? 2,
            excitement: (meta && meta.excitement) ?? 0.5
          });
        }
      },
      onRaceFeedback: (category, ev) => {
        if (!ev) return;
        const col = ev.type === 'perfect' ? '#fbbf24' : ev.type === 'good' ? '#4ade80' : '#f87171';
        showCanvasToast(ev.text, col, category === 'gate' ? 1800 : 1100);
        const me = state.engine && typeof state.engine.getPlayerRunner === 'function' ? state.engine.getPlayerRunner() : null;
        if (me && (me.vehicle === 'moto' || me.vehicle === 'f1') && typeof HKSound.playEngineRev === 'function') {
          HKSound.playEngineRev(me.vehicle);
        } else if (ev.type === 'perfect') HKSound.playWhip(true);
        else if (category === 'whip') HKSound.playWhip(false);
        else HKSound.playClick();
      },
      onRaceFinish: (outcome) => {
        if (state.raceResultsShown) {
          renderMpResultsCard();
          return;
        }
        if (state.meeting && typeof outcome.raceIdx === 'number' && state.meeting.races[outcome.raceIdx]) {
          state.currentRaceIdx = outcome.raceIdx;
          state.viewingRaceIdx = outcome.raceIdx;
          state.race = state.meeting.races[outcome.raceIdx];
        }
        state.pendingMpOutcome = outcome;

        // 1. 公眾下注模式：讓客端本地 60fps 確定性引擎自然跑過終點線再顯示賽果 (略微加速追趕，僅設 6.5 秒防分頁凍結保險)
        if (state.mode === 'betting' && state.engine && state.engine.phase !== 'finished') {
          if (typeof state.engine._clockSyncMult === 'number' && state.engine._clockSyncMult < 1.12) {
            state.engine._clockSyncMult = 1.12;
          }
          if (state.finishFallbackTimer) clearTimeout(state.finishFallbackTimer);
          state.finishFallbackTimer = setTimeout(() => {
            state.finishFallbackTimer = null;
            if (!state.raceResultsShown) {
              if (state.engine) state.engine.phase = 'finished';
              showResultsScreen(outcome);
            }
          }, 6500);
          return;
        }

        // 2. 騎師策騎模式：務必等「客端畫面上的自己座騎」視覺衝過終點線 + 收韁 1 秒，絕不提前強拉進賽果頁！
        if (state.mode === 'jockey' && state.engine) {
          state.engine.finishOutcomePending = true;
          state.engine.hostFinished = true;
          if (state.finishWaitInterval) clearInterval(state.finishWaitInterval);
          const waitStartMs = performance.now();
          const dist = state.race ? state.race.distance : 1200;

          const checkVisualCross = () => {
            if (state.raceResultsShown || !state.engine) {
              if (state.finishWaitInterval) { clearInterval(state.finishWaitInterval); state.finishWaitInterval = null; }
              return;
            }
            const myRunner = typeof state.engine.getPlayerRunner === 'function' ? state.engine.getPlayerRunner() : null;
            const crossed = !myRunner || myRunner.x >= dist;
            const timedOut = (performance.now() - waitStartMs) >= 3800;
            if (crossed || timedOut) {
              if (state.finishWaitInterval) { clearInterval(state.finishWaitInterval); state.finishWaitInterval = null; }
              state.engine.phase = 'finished';
              HKSound.stopRaceAmbience();
              if (state.finishFallbackTimer) clearTimeout(state.finishFallbackTimer);
              state.finishFallbackTimer = setTimeout(() => {
                state.finishFallbackTimer = null;
                showResultsScreen(outcome);
              }, 1000);
            }
          };

          checkVisualCross();
          if (!state.finishFallbackTimer && !state.raceResultsShown) {
            state.finishWaitInterval = setInterval(checkVisualCross, 60);
          }
          return;
        }

        if (state.engine) state.engine.phase = 'finished';
        HKSound.stopRaceAmbience();
        if (state.finishFallbackTimer) clearTimeout(state.finishFallbackTimer);
        state.finishFallbackTimer = setTimeout(() => {
          state.finishFallbackTimer = null;
          showResultsScreen(outcome);
        }, 1000);
      },
      onGuestInput: (pid, inputObj) => {
        if (state.engine && typeof state.engine.setRemoteInput === 'function') {
          state.engine.setRemoteInput(pid, inputObj);
        }
      },
      onGuestAction: (pid) => {
        if (state.engine && typeof state.engine.triggerAction === 'function') {
          state.engine.triggerAction(pid);
        }
      },
      onMountRejected: (horseNum) => {
        // 若兩名玩家於同一毫秒買起同一外隊馬而遭房主拒絕，立即原銀奉還並回復安全座騎！
        const curRace = getCurrentRace();
        if (curRace && horseNum) {
          const key = getOverseasRaceKey(curRace);
          const list = state.overseasBuyouts && state.overseasBuyouts[key];
          if (Array.isArray(list)) {
            const idx = list.findIndex(item => item.horseNum === Number(horseNum));
            if (idx >= 0) {
              const refunded = Number(list[idx].cost) || 0;
              list.splice(idx, 1);
              if (refunded > 0) {
                setActiveBalance(getActiveBalance() + refunded);
                updateTopbar();
              }
            }
          }
          const inv = state.overseasInvites && state.overseasInvites[key];
          if (inv && inv.horseNum === Number(horseNum) && inv.status === 'accepted') {
            inv.status = 'pending';
          }
          ensureUnlockedJockeyMount(curRace);
          renderRaceCard();
          renderJockeyPanel();
        }
      },
      onDayPodium: (rm) => {
        stopActiveRaceLoop();
        state.engine = null;
        if ($('view-race') && $('view-race').classList.contains('active')) {
          showView('lobby');
        }
        showPodiumModal(rm);
      },
      onDisconnect: (reason) => {
        // 斷線時務必清理進行中比賽畫面與動畫循環，確保參加者絕不被困在賽場無法操作！
        const wasRacingView = $('view-race') && $('view-race').classList.contains('active');
        stopActiveRaceLoop();
        if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
        state.engine = null;
        if (state.race && state.race.status === 'racing' && !state.race.results) {
          state.race.status = 'open';
        }
        $('mp-room-bar').classList.add('hidden');
        $('modal-podium').classList.add('hidden');
        $('res-mp-card').classList.add('hidden');
        if (wasRacingView) {
          showView('lobby');
        }
        updateTopbar();
        renderMeetingSchedule();
        if (state.race) {
          renderRaceCard();
          updateRaceStartButtons();
        }
        alert(reason || '已中斷聯機連線，已安全返回賽前大堂。');
      }
    });
  }

  function checkInviteUrlParam() {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('room');
      if (code && code.trim().length >= 4) {
        $('mp-join-code').value = code.trim().toUpperCase();
        $('modal-mp').classList.remove('hidden');
        const st = $('mp-modal-status');
        st.textContent = `已偵測好友邀請房間代碼「${code.trim().toUpperCase()}」，輸入暱稱後按「立即加入房間」！`;
        st.classList.remove('error');
      }
    } catch (_) {}
  }

  function renderMpRoomBar(rm) {
    const bar = $('mp-room-bar');
    if (!rm) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    $('mp-bar-code').textContent = rm.code;

    const modeTxt = rm.mode === 'jockey' ? '🏇 騎師策騎比拼' : '🎫 公眾下注比拼';
    const lockEl = $('mp-bar-lock');
    if (rm.locked) {
      lockEl.textContent = `🔒 ${modeTxt}｜第1場已開跑・設定鎖定至第8場完賽`;
      lockEl.classList.add('locked');
    } else if (rm.dayFinished) {
      lockEl.textContent = `🔓 ${modeTxt}｜全日已完賽・房主可更改模式/賽日`;
      lockEl.classList.remove('locked');
    } else {
      lockEl.textContent = `🔓 ${modeTxt}｜未開跑・房主可自由設定`;
      lockEl.classList.remove('locked');
    }

    const readyBtn = $('btn-mp-ready');
    readyBtn.classList.toggle('hidden', isMpHost() || rm.phase !== 'lobby');
    if (!isMpHost()) {
      readyBtn.textContent = state.mpMyReady ? '✅ 已準備 (點擊取消)' : '✅ 我已準備就緒';
    }

    // 4 位玩家槽位，依賽日獲得總獎金排序
    const myId = HKMultiplayer.getMyId();
    const sortedPlayers = [...rm.players].sort((a, b) => b.totalPrize - a.totalPrize);
    const strip = $('mp-players-strip');
    const slots = [];
    for (let i = 0; i < HKMultiplayer.MAX_PLAYERS; i++) {
      const p = sortedPlayers[i];
      if (p) {
        const isMe = p.id === myId;
        const crown = p.isHost ? '👑 ' : '';
        const vTag = p.vehicle === 'f1' ? '・🏎️F1' : p.vehicle === 'moto' ? '・🏍️重機' : '';
        const ovTag = p.overseasMode === 'invited' ? '・🌍受邀' : p.overseasMode === 'buyout' ? '・💰外隊' : '';
        const roleSub = rm.mode === 'jockey'
          ? `座騎 #${p.mountNum || '-'}${ovTag}${vTag}`
          : `籌碼 ${fmtMoney(p.balance ?? 10000)}${p.betCount > 0 ? `・${p.betCount}注` : ''}`;
        const readyHtml = p.isHost
          ? '<span class="mp-ready-ok">👑 房主就緒</span>'
          : (p.ready
            ? '<span class="mp-ready-ok">✅ 已準備</span>'
            : '<span class="mp-ready-wait">⏳ 未準備</span>');
        slots.push(`
          <div class="mp-player-card ${isMe ? 'is-me' : ''}">
            <div class="mp-p-top">
              <span class="mp-p-name">#${i + 1} ${crown}${p.name}${isMe ? ' (你)' : ''}</span>
              <span class="mp-p-prize">🏆${fmtMoney(p.totalPrize)}</span>
            </div>
            <div class="mp-p-meta">
              <span>${roleSub}</span>
              <span>${readyHtml}</span>
            </div>
          </div>
        `);
      } else {
        slots.push(`<div class="mp-player-card empty-slot">＋ 等待好友加入 (${rm.players.length}/4)</div>`);
      }
    }
    strip.innerHTML = slots.join('');
    updateRaceStartButtons();
  }

  function renderMpResultsCard() {
    const card = $('res-mp-card');
    if (!isMpRoom()) {
      card.classList.add('hidden');
      return;
    }
    const rm = HKMultiplayer.getRoom();
    if (!rm) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    const myId = HKMultiplayer.getMyId();
    const ranked = [...rm.players].sort((a, b) => b.totalPrize - a.totalPrize);
    $('res-mp-content').innerHTML = ranked.map((p, idx) => {
      const medals = ['🥇', '🥈', '🥉', '4️⃣'];
      const isMe = p.id === myId;
      return `
        <div class="ticket-item" style="border-left-color:${idx === 0 ? '#fbbf24' : isMe ? '#38bdf8' : '#475569'}">
          <div class="ticket-item-meta">
            <div><strong>${medals[idx] || (idx + 1)} ${p.isHost ? '👑 ' : ''}${p.name}${isMe ? ' (你)' : ''}</strong></div>
            <div class="ticket-sub">本場獲獎 ${fmtMoney(p.racePrizeDelta || 0)} ｜ 勝場 ${p.wins || 0}</div>
          </div>
          <strong style="color:#4ade80;font-family:monospace;font-size:1rem">總獎金 ${fmtMoney(p.totalPrize)}</strong>
        </div>
      `;
    }).join('');
  }

  function showPodiumModal(rm) {
    if (!rm) return;
    HKSound.playFanfare(true);
    const ranked = [...rm.players].sort((a, b) => b.totalPrize - a.totalPrize);
    const champ = ranked[0];
    const medals = ['🥇 總冠軍', '🥈 亞軍', '🥉 季軍', '🏅 第四名'];

    $('podium-winner-title').textContent = champ
      ? `🎉 賽日總冠軍：${champ.name}（總獎金 ${fmtMoney(champ.totalPrize)}）！`
      : '賽馬日圓滿結束！';
    $('podium-subtitle').textContent = `${state.meeting ? state.meeting.name : '本賽日'}（${rm.mode === 'jockey' ? '騎師策騎比拼' : '公眾下注比拼'}）全部 8 場賽事已完成！`;

    const myId = HKMultiplayer.getMyId();
    $('podium-ranking-list').innerHTML = ranked.map((p, idx) => `
      <div class="podium-row ${idx === 0 ? 'rank-top1' : ''}">
        <div>
          <strong style="font-size:1rem">${medals[idx] || `#${idx + 1}`} ${p.isHost ? '👑 ' : ''}${p.name}${p.id === myId ? ' (你)' : ''}</strong>
          <div class="muted" style="font-size:0.78rem">勝出／中彩場次：${p.wins || 0} 場${rm.mode === 'betting' ? ` ｜ 剩餘籌碼 ${fmtMoney(p.balance ?? 0)}` : ''}</div>
        </div>
        <div class="podium-prize">${fmtMoney(p.totalPrize)}</div>
      </div>
    `).join('');

    // 房主顯示解鎖後的新賽日設定區；客端顯示等待房主
    const hostBox = $('podium-host-controls');
    const guestWait = $('podium-guest-wait');
    if (isMpHost()) {
      hostBox.classList.remove('hidden');
      guestWait.classList.add('hidden');
      state.mpPodiumMode = rm.mode;
      $('podium-mode-betting').classList.toggle('active', state.mpPodiumMode === 'betting');
      $('podium-mode-jockey').classList.toggle('active', state.mpPodiumMode === 'jockey');
      $('podium-next-meeting').value = rm.meetingTemplateId;
    } else {
      hostBox.classList.add('hidden');
      guestWait.classList.remove('hidden');
    }

    $('modal-podium').classList.remove('hidden');
  }

  // ==================== 存檔管理與歷史紀錄彈窗 ====================
  function openHistoryModal() {
    const p = state.profile;
    const betPL = p.betTotalReturn - p.betTotalStake;
    const winRate = p.jockeyRides > 0 ? ((p.jockeyWins / p.jockeyRides) * 100).toFixed(1) + '%' : '0%';
    const savedTimeTxt = state.lastSavedAt
      ? new Date(state.lastSavedAt).toLocaleTimeString('zh-HK', { hour12: false })
      : '即時自動保存中';
    const curMeetInfo = state.meeting
      ? `${state.meeting.name}（第 ${state.currentRaceIdx + 1}/${state.meeting.races.length} 場）`
      : '尚未開賽';

    $('history-modal-body').innerHTML = `
      <div class="save-mgmt-card">
        <div class="save-mgmt-head">
          <h4>💾 遊戲存檔管理（自動持久化 + 跨裝置備份）</h4>
          <span class="save-status-pill" id="save-status-pill">✅ 已自動存檔・${savedTimeTxt}</span>
        </div>
        <p class="save-mgmt-desc">
          本機瀏覽器會自動保存你的<strong>結餘、戰績、當前賽日進度（${curMeetInfo}）及未結算過關單</strong>，關閉網頁不會重置。你亦可隨時下載存檔檔備份，或於其他裝置匯入還原！
        </p>
        <div class="save-mgmt-actions">
          <button type="button" id="btn-manual-save" class="btn-primary">💾 立即存檔</button>
          <button type="button" id="btn-export-save" class="btn-gold">⬇️ 下載存檔檔</button>
          <button type="button" id="btn-import-save" class="btn-secondary">⬆️ 匯入存檔還原</button>
          <button type="button" id="btn-history-import-replay" class="btn-secondary">🎞️ 匯入賽事回放</button>
        </div>
      </div>

      <div class="summary-kpi-grid">
        <div class="kpi-card"><span>戶口結餘</span><strong>${fmtMoney(p.balance)}</strong></div>
        <div class="kpi-card"><span>公眾投注總盈虧</span><strong style="color:${betPL >= 0 ? '#4ade80' : '#f87171'}">${betPL >= 0 ? '+' : ''}${fmtMoney(betPL)}</strong></div>
        <div class="kpi-card"><span>騎師勝率</span><strong>${p.jockeyWins}勝/${p.jockeyRides}場 (${winRate})</strong></div>
        <div class="kpi-card"><span>騎師總獎金</span><strong>${fmtMoney(p.jockeyEarnings)}</strong></div>
      </div>
      <h4 style="font-size:0.9rem;color:#fbbf24">近期賽事紀錄 (最近 40 場)</h4>
      ${p.history.length === 0
        ? `<div class="empty-tip">暫時未有完賽紀錄，立即體驗一場賽馬吧！</div>`
        : p.history.map(item => `
            <div class="ticket-item" style="border-left-color:${item.mode === 'jockey' ? '#38bdf8' : '#fbbf24'}">
              <div class="ticket-item-meta">
                <div><span class="ticket-type-tag">${item.mode === 'jockey' ? '🏇 騎師' : '🎫 投注'}</span><strong>${item.raceLabel}</strong></div>
                <div class="ticket-sub">${item.detail}</div>
              </div>
              <strong style="color:${item.net >= 0 ? '#4ade80' : '#f87171'}">${item.net >= 0 ? '+' : ''}${fmtMoney(item.net)}</strong>
            </div>
          `).join('')
      }
    `;

    // 綁定存檔管理按鈕
    const btnManual = $('btn-manual-save');
    if (btnManual) {
      btnManual.addEventListener('click', () => {
        saveAllProgress();
        HKSound.playBetConfirm();
        const pill = $('save-status-pill');
        if (pill) {
          const nowTxt = new Date().toLocaleTimeString('zh-HK', { hour12: false });
          pill.textContent = `✅ 手動存檔成功・${nowTxt}`;
        }
        btnManual.textContent = '✅ 已成功存檔！';
        setTimeout(() => { btnManual.textContent = '💾 立即存檔'; }, 1600);
      });
    }
    const btnExport = $('btn-export-save');
    if (btnExport) btnExport.addEventListener('click', () => exportSaveFile());
    const btnImport = $('btn-import-save');
    if (btnImport) btnImport.addEventListener('click', () => { HKSound.playClick(); $('input-import-save').click(); });
    const btnImpRep = $('btn-history-import-replay');
    if (btnImpRep) btnImpRep.addEventListener('click', () => { HKSound.playClick(); $('input-import-replay').click(); });

    $('modal-history').classList.remove('hidden');
  }

  // ==================== 臨場賠率跳動定時器 ====================
  function startOddsTicker() {
    if (state.oddsTimer) clearInterval(state.oddsTimer);
    state.oddsTimer = setInterval(() => {
      const curRace = getCurrentRace();
      if (!$('view-lobby').classList.contains('active')) return;
      if (isMpRoom()) return; // 聯機模式保持全員賠率一致，避免各端跳動不同步
      if (curRace && curRace.status === 'racing') return;
      if (state.race && state.race.status === 'open') {
        HKData.tickOdds(state.race);
        // 同步更新過關草稿中該場的參考賠率
        state.allUpDraftLegs.forEach(leg => {
          if (leg.raceNumber === state.race.raceNumber) {
            const h = state.race.horses.find(x => x.number === leg.horseNumber);
            if (h) leg.estOdds = leg.pool === 'PLACE' ? h.placeOdds : h.winOdds;
          }
        });
        renderRaceCard();
        if (state.mode === 'betting') renderBettingPanel();
        else renderJockeyPanel();
      }
    }, 3400);
  }

  // ==================== 事件綁定 ====================
  function bindEvents() {
    // 模式切換 (聯機模式：只有房主於第 1 場開跑前或全日結束後可切換！)
    ['betting', 'jockey'].forEach(m => {
      $(`btn-mode-${m}`).addEventListener('click', () => {
        const curRace = getCurrentRace();
        if (curRace && curRace.status === 'racing') return;
        if (isMpSettingsLocked()) {
          alert(isMpGuest()
            ? '遊玩模式由房主統一決定！'
            : '第 1 場比賽已開跑，遊玩模式已鎖定至全日 8 場賽事完結！');
          return;
        }
        HKSound.playClick();
        if (m === 'jockey' && state.tickets.length > 0) {
          refundAllTickets(false);
        }
        state.mode = m;
        if (isMpHost()) {
          HKMultiplayer.hostUpdateSettings({ mode: m });
        }
        saveSessionState();
        updateTopbar();
        if (m === 'jockey' && state.viewingRaceIdx !== state.currentRaceIdx) {
          viewRaceByIndex(state.currentRaceIdx, false);
          return;
        }
        renderRaceCard();
        if (m === 'betting') renderBettingPanel();
        else renderJockeyPanel();
      });
    });

    // 賽馬日切換 & 重新編排新賽日 (聯機模式同樣受第 1 場開跑鎖定保護！)
    $('select-meeting').addEventListener('change', (e) => {
      const curRace = getCurrentRace();
      if (curRace && curRace.status === 'racing') return;
      if (isMpSettingsLocked()) {
        e.target.value = state.meetingTemplateId;
        alert(isMpGuest()
          ? '賽馬日由房主統一決定！'
          : '第 1 場比賽已開跑，賽馬日已鎖定至全日 8 場賽事完結！');
        return;
      }
      HKSound.playClick();
      startNewMeeting(e.target.value);
      if (isMpHost()) {
        state.mpBalance = 10000;
        HKMultiplayer.hostUpdateSettings({ meetingTemplateId: e.target.value, meeting: state.meeting });
      }
    });

    $('btn-new-race').addEventListener('click', () => {
      const curRace = getCurrentRace();
      if (curRace && curRace.status === 'racing') return;
      if (isMpSettingsLocked()) {
        alert(isMpGuest()
          ? '只有房主可重新編排賽馬日！'
          : '第 1 場比賽已開跑，賽馬日已鎖定至全日 8 場賽事完結！');
        return;
      }
      HKSound.playClick();
      startNewMeeting(state.meetingTemplateId);
      if (isMpHost()) {
        state.mpBalance = 10000;
        HKMultiplayer.hostUpdateSettings({ meetingTemplateId: state.meetingTemplateId, meeting: state.meeting });
      }
    });

    // ==================== 聯機房間彈窗與按鈕事件 ====================
    $('btn-open-mp').addEventListener('click', () => {
      HKSound.playClick();
      if (isMpRoom()) {
        const rm = HKMultiplayer.getRoom();
        if (rm && rm.dayFinished) {
          showPodiumModal(rm);
        } else {
          $('mp-room-bar').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      $('mp-create-meeting').value = state.meetingTemplateId;
      $('modal-mp').classList.remove('hidden');
    });
    $('btn-close-mp').addEventListener('click', () => $('modal-mp').classList.add('hidden'));

    ['mp-pick-betting', 'mp-pick-jockey'].forEach(id => {
      $(id).addEventListener('click', (e) => {
        HKSound.playClick();
        state.mpCreateMode = e.currentTarget.dataset.mpmode;
        $('mp-pick-betting').classList.toggle('active', state.mpCreateMode === 'betting');
        $('mp-pick-jockey').classList.toggle('active', state.mpCreateMode === 'jockey');
      });
    });

    $('btn-mp-create').addEventListener('click', async () => {
      const nick = ($('mp-nickname').value || '房主').trim() || '房主';
      localStorage.setItem('hk_racing_nickname', nick);
      const tplId = $('mp-create-meeting').value;
      const mode = state.mpCreateMode;
      $('btn-mp-create').disabled = true;
      try {
        saveAllProgress(); // 進入聯機前先自動保存單人進度，離房後無縫還原！
        state.mode = mode;
        state.mpBalance = 10000;
        state.mpMyReady = true;
        startNewMeeting(tplId, false);
        const rm = await HKMultiplayer.createRoom({
          playerName: nick,
          mode,
          meetingTemplateId: tplId,
          initialMeeting: state.meeting
        });
        const me = rm.players.find(p => p.id === HKMultiplayer.getMyId());
        if (me && me.mountNum) state.jockeyMountNum = me.mountNum;
        $('modal-mp').classList.add('hidden');
        updateTopbar();
        renderMeetingSchedule();
        renderRaceCard();
        renderJockeyPanel();
        renderBettingPanel();
        HKSound.playBetConfirm();
      } catch (err) {
        const st = $('mp-modal-status');
        st.textContent = `❌ ${err.message || '建立房間失敗'}`;
        st.classList.add('error');
      } finally {
        $('btn-mp-create').disabled = false;
      }
    });

    $('btn-mp-join').addEventListener('click', async () => {
      const nick = ($('mp-nickname').value || '馬迷').trim() || '馬迷';
      localStorage.setItem('hk_racing_nickname', nick);
      const code = $('mp-join-code').value.trim().toUpperCase();
      $('btn-mp-join').disabled = true;
      try {
        state.mpBalance = 10000;
        state.mpMyReady = false;
        await HKMultiplayer.joinRoom({ roomCode: code, playerName: nick });
        $('modal-mp').classList.add('hidden');
        updateTopbar();
        HKSound.playBetConfirm();
      } catch (err) {
        const st = $('mp-modal-status');
        st.textContent = `❌ ${err.message || '加入房間失敗'}`;
        st.classList.add('error');
      } finally {
        $('btn-mp-join').disabled = false;
      }
    });

    $('btn-mp-copy').addEventListener('click', () => {
      const rm = HKMultiplayer.getRoom();
      if (!rm) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${rm.code}`;
      const copyTxt = `🏇 一齊玩《香江駿馬》4人聯機賽馬！\n房間代碼：${rm.code}\n點擊直接加入：${url}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(copyTxt).then(() => {
          $('btn-mp-copy').textContent = '✅ 已複製邀請！';
          setTimeout(() => { $('btn-mp-copy').textContent = '📋 複製邀請'; }, 2000);
        }).catch(() => prompt('複製以下邀請連結給朋友：', url));
      } else {
        prompt('複製以下邀請連結給朋友：', url);
      }
    });

    $('btn-mp-ready').addEventListener('click', () => {
      if (!isMpGuest()) return;
      HKSound.playClick();
      state.mpMyReady = !state.mpMyReady;
      $('btn-mp-ready').textContent = state.mpMyReady ? '✅ 已準備 (點擊取消)' : '✅ 我已準備就緒';
      const betCnt = state.tickets.length + state.allUpTickets.filter(x => x.status === 'active').length;
      HKMultiplayer.setMyReady(state.mpMyReady, betCnt, getMyCurrentRaceBackedNums());
      updateMobileStickyBar();
    });

    const doLeaveRoom = () => {
      if (confirm('確定離開目前聯機房間並返回單人模式？')) {
        HKMultiplayer.leaveRoom(false);
        $('modal-podium').classList.add('hidden');
        $('res-mp-card').classList.add('hidden');
        if (!restoreSavedSession()) {
          startNewMeeting(state.meetingTemplateId);
        }
        updateTopbar();
      }
    };
    $('btn-mp-leave').addEventListener('click', doLeaveRoom);
    $('btn-podium-leave').addEventListener('click', doLeaveRoom);
    $('btn-close-podium').addEventListener('click', () => $('modal-podium').classList.add('hidden'));
    $('btn-podium-close-2').addEventListener('click', () => $('modal-podium').classList.add('hidden'));

    // 頒獎台房主解鎖重新選擇模式與賽馬日
    ['podium-mode-betting', 'podium-mode-jockey'].forEach(id => {
      $(id).addEventListener('click', (e) => {
        HKSound.playClick();
        state.mpPodiumMode = e.currentTarget.dataset.pmode;
        $('podium-mode-betting').classList.toggle('active', state.mpPodiumMode === 'betting');
        $('podium-mode-jockey').classList.toggle('active', state.mpPodiumMode === 'jockey');
      });
    });

    $('btn-podium-new-day').addEventListener('click', () => {
      if (!isMpHost()) return;
      HKSound.playBetConfirm();
      const nextTpl = $('podium-next-meeting').value;
      const nextMode = state.mpPodiumMode;
      state.mode = nextMode;
      state.mpBalance = 10000;
      $('modal-podium').classList.add('hidden');
      startNewMeeting(nextTpl);
      HKMultiplayer.hostUpdateSettings({
        mode: nextMode,
        meetingTemplateId: nextTpl,
        meeting: state.meeting
      });
      updateTopbar();
    });

    // 本日賽程表展開/收合 & 預覽返回本場
    $('btn-toggle-schedule-table').addEventListener('click', () => {
      HKSound.playClick();
      state.scheduleExpanded = !state.scheduleExpanded;
      $('schedule-full-table-wrap').classList.toggle('hidden', !state.scheduleExpanded);
      $('btn-toggle-schedule-table').textContent = state.scheduleExpanded ? '📋 收合詳細賽程' : '📋 展開全日詳細表';
    });

    $('btn-back-current-race').addEventListener('click', () => {
      HKSound.playClick();
      viewRaceByIndex(state.currentRaceIdx, false);
    });

    $('btn-preview-replay-race').addEventListener('click', () => {
      if (state.race && state.race.savedReplayBundle) {
        HKSound.playClick();
        openReplayModal(state.race.savedReplayBundle);
      }
    });

    // 主頁匯入賽事回放按鈕 (頂部導覽列 + 大堂賽程表快捷列)
    ['btn-import-replay-nav', 'btn-import-replay-lobby'].forEach(id => {
      const el = $(id);
      if (el) {
        el.addEventListener('click', () => {
          HKSound.playClick();
          $('input-import-replay').click();
        });
      }
    });

    // 隱藏檔案選取器事件：匯入遊戲存檔 & 匯入賽事回放
    $('input-import-save').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) importSaveFile(file);
    });
    $('input-import-replay').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) importReplayFile(file);
    });

    // 過關本關彩池切換 (獨贏 / 位置)
    ['btn-allup-pool-win', 'btn-allup-pool-place'].forEach(id => {
      $(id).addEventListener('click', (e) => {
        HKSound.playClick();
        state.allUpPool = e.currentTarget.dataset.apool;
        renderBettingPanel();
      });
    });

    // 救濟金
    $('btn-relief').addEventListener('click', () => {
      state.profile.balance += 5000;
      saveProfile();
      updateTopbar();
      HKSound.playBetConfirm();
      alert('已領取馬迷救濟籌碼 $5,000！祝君好運！');
    });

    // 音效開關
    $('btn-sound').addEventListener('click', () => {
      const m = HKSound.setMuted(!HKSound.isMuted());
      $('btn-sound').textContent = m ? '🔇' : '🔊';
    });

    // 廣東話旁述開關與語音選單
    $('btn-voice-toggle').addEventListener('click', () => {
      if (typeof HKCommentary === 'undefined') return;
      const nowOn = HKCommentary.setEnabled(!HKCommentary.isEnabled());
      updateVoiceButtonUI();
      if (nowOn) {
        HKCommentary.speak('廣東話現場賽馬旁述已開啟，祝各位馬迷好運！', { priority: 3, excitement: 0.25 });
      }
    });

    $('select-voice').addEventListener('change', (e) => {
      if (typeof HKCommentary === 'undefined') return;
      HKCommentary.setVoiceByURI(e.target.value);
      if (HKCommentary.isEnabled()) {
        HKCommentary.speak('各位馬迷大家好，立即為你現場直擊香港賽馬！', { priority: 3, excitement: 0.25 });
      }
    });

    // 騎師視角切換 (賽前按鈕 + 賽中按鈕)
    ['btn-pref-fpv', 'btn-pref-side'].forEach(id => {
      const btn = $(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        HKSound.playClick();
        state.jockeyViewMode = btn.dataset.view;
        syncViewModeUI();
        saveSessionState();
      });
    });

    $('btn-toggle-fpv-live').addEventListener('click', () => {
      if (state.mode !== 'jockey') return;
      HKSound.playClick();
      state.jockeyViewMode = state.jockeyViewMode === 'fpv' ? 'side' : 'fpv';
      syncViewModeUI();
      showCanvasToast(
        state.jockeyViewMode === 'fpv' ? '👁️ 已切換：騎師第一人稱視角' : '📺 已切換：電視橫向視角',
        '#fbbf24',
        1200
      );
    });

    // 搞怪出賽座駕切換器 (正式賽馬 / 電單車 / F1跑車)
    document.querySelectorAll('.vehicle-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        HKSound.playClick();
        const v = btn.dataset.vehicle || 'horse';
        state.jockeyVehicle = (v === 'moto' || v === 'f1') ? v : 'horse';
        if (state.jockeyVehicle !== 'horse' && typeof HKSound.playEngineRev === 'function') {
          HKSound.playEngineRev(state.jockeyVehicle);
        }
        if (isMpRoom() && typeof HKMultiplayer.pickVehicle === 'function') {
          HKMultiplayer.pickVehicle(state.jockeyVehicle);
        }
        syncVehicleUI();
      });
    });

    // 玩法與致勝攻略彈窗
    const openGuideModal = () => {
      HKSound.playClick();
      const gm = $('modal-guide');
      if (gm) gm.classList.remove('hidden');
    };
    const closeGuideModal = () => {
      const gm = $('modal-guide');
      if (gm) gm.classList.add('hidden');
    };
    if ($('btn-open-guide')) $('btn-open-guide').addEventListener('click', openGuideModal);
    if ($('btn-bet-guide-link')) $('btn-bet-guide-link').addEventListener('click', openGuideModal);
    if ($('btn-jockey-guide-link')) $('btn-jockey-guide-link').addEventListener('click', openGuideModal);
    if ($('btn-close-guide')) $('btn-close-guide').addEventListener('click', closeGuideModal);
    if ($('btn-close-guide-2')) $('btn-close-guide-2').addEventListener('click', closeGuideModal);
    if ($('modal-guide')) {
      $('modal-guide').addEventListener('click', (e) => {
        if (e.target === $('modal-guide')) closeGuideModal();
      });
    }

    // 存檔與紀錄彈窗
    $('btn-history').addEventListener('click', () => { HKSound.playClick(); openHistoryModal(); });
    $('btn-close-history').addEventListener('click', () => $('modal-history').classList.add('hidden'));
    $('btn-close-history-2').addEventListener('click', () => $('modal-history').classList.add('hidden'));
    $('btn-reset-save').addEventListener('click', () => {
      if (confirm('確定重置所有存檔、結餘、當前賽日進度、投注紀錄及騎師生涯數據？（將恢復為 $10,000）')) {
        localStorage.removeItem(SAVE_KEY);
        localStorage.removeItem(SESSION_SAVE_KEY);
        state.profile = loadProfile();
        $('modal-history').classList.add('hidden');
        startNewMeeting(state.meetingTemplateId);
        updateTopbar();
      }
    });

    // 彩池 Tabs
    document.querySelectorAll('.bet-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        HKSound.playClick();
        state.betType = btn.dataset.type;
        state.betPicks = [];
        renderBettingPanel();
        renderRaceCard();
      });
    });

    // 注額籌碼
    document.querySelectorAll('.stake-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        HKSound.playClick();
        document.querySelectorAll('.stake-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        const val = chip.dataset.stake === 'ALL'
          ? Math.floor(getActiveBalance() / 10) * 10
          : Number(chip.dataset.stake);
        $('bet-stake-input').value = Math.max(10, val);
        renderBettingPanel();
      });
    });

    $('bet-stake-input').addEventListener('input', () => renderBettingPanel());
    $('btn-add-ticket').addEventListener('click', addTicket);

    // 開始賽事按鈕 & 手機底部快捷列
    $('btn-start-bet-race').addEventListener('click', startRace);
    $('btn-start-jockey-race').addEventListener('click', startRace);
    $('btn-mobile-start-race').addEventListener('click', () => {
      if (isMpGuest()) {
        $('btn-mp-ready').click();
      } else {
        startRace();
      }
    });
    $('btn-mobile-scroll-panel').addEventListener('click', () => {
      HKSound.playClick();
      const target = $('lobby-action-panel');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 賽後按鈕
    $('btn-next-race').addEventListener('click', () => {
      HKSound.playClick();
      advanceToNextRace();
    });
    $('btn-switch-mode-after').addEventListener('click', () => {
      HKSound.playClick();
      state.mode = state.mode === 'betting' ? 'jockey' : 'betting';
      updateTopbar();
      advanceToNextRace();
    });

    // 終點影相控制按鈕 & 重播入口
    $('btn-pf-zoom').addEventListener('click', () => {
      HKSound.playClick();
      state.pfZoom = state.pfZoom === 2 ? 1 : 2;
      renderCurrentPhotoFinish();
    });
    $('btn-pf-contrast').addEventListener('click', () => {
      HKSound.playClick();
      state.pfHighContrast = !state.pfHighContrast;
      renderCurrentPhotoFinish();
    });
    $('btn-open-replay').addEventListener('click', () => { HKSound.playClick(); openReplayModal(); });
    $('btn-download-replay').addEventListener('click', () => { HKSound.playClick(); downloadReplayBundle(); });
    $('btn-pf-replay').addEventListener('click', () => { HKSound.playClick(); openReplayModal(); });
    $('btn-close-replay').addEventListener('click', () => { HKSound.playClick(); closeReplayModal(); });

    // 重播彈窗內：廣東話旁述開關 + 下載回放檔
    $('btn-replay-voice').addEventListener('click', () => {
      HKSound.playClick();
      state.replayVoiceOn = !state.replayVoiceOn;
      syncReplayVoiceButtonUI();
      if (state.replayVoiceOn && typeof HKCommentary !== 'undefined' && !HKCommentary.isEnabled()) {
        HKCommentary.setEnabled(true);
        updateVoiceButtonUI();
      }
      if (state.replayController) {
        state.replayController.setVoiceEnabled(state.replayVoiceOn);
      }
    });
    $('btn-replay-download').addEventListener('click', () => {
      HKSound.playClick();
      downloadReplayBundle(state.activeReplayBundle);
    });

    // 重播播放器控制項
    $('btn-replay-play').addEventListener('click', () => {
      if (state.replayController) state.replayController.togglePlay();
    });
    $('btn-replay-restart').addEventListener('click', () => {
      if (state.replayController) {
        state.replayController.jumpToStart();
        state.replayController.play();
      }
    });
    $('btn-replay-straight').addEventListener('click', () => {
      if (state.replayController) state.replayController.jumpToStraight();
    });
    $('replay-scrubber').addEventListener('input', (e) => {
      if (state.replayController) {
        state.replayController.pause();
        state.replayController.seekFraction(Number(e.target.value) / 1000);
      }
    });
    $('btn-replay-cam-chase').addEventListener('click', () => {
      if (!state.replayController) return;
      state.replayController.setCameraMode('chase');
      $('btn-replay-cam-chase').classList.add('active');
      $('btn-replay-cam-side').classList.remove('active');
    });
    $('btn-replay-cam-side').addEventListener('click', () => {
      if (!state.replayController) return;
      state.replayController.setCameraMode('side');
      $('btn-replay-cam-side').classList.add('active');
      $('btn-replay-cam-chase').classList.remove('active');
    });
    $('select-replay-focus').addEventListener('change', (e) => {
      if (!state.replayController) return;
      state.replayController.setCameraTarget(e.target.value ? Number(e.target.value) : null);
    });
    document.querySelectorAll('.replay-spd-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.replayController) return;
        document.querySelectorAll('.replay-spd-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.replayController.setSpeed(Number(btn.dataset.rspd));
      });
    });

    // 公眾觀賽倍速與鏡頭
    document.querySelectorAll('.speed-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.engine) return;
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.engine.setPlaybackSpeed(Number(btn.dataset.speed));
      });
    });

    $('btn-cam-leader').addEventListener('click', () => {
      if (!state.engine) return;
      state.engine.setCameraTarget(null);
      $('btn-cam-leader').classList.add('active');
      $('btn-cam-bet').classList.remove('active');
    });

    $('btn-cam-bet').addEventListener('click', () => {
      if (!state.engine) return;
      const firstBet = Array.from(state.engine.betHorseNums)[0];
      if (firstBet) {
        state.engine.setCameraTarget(firstBet);
        $('btn-cam-bet').classList.add('active');
        $('btn-cam-leader').classList.remove('active');
      } else {
        showCanvasToast('本場尚未投注任何馬匹', '#94a3b8', 1100);
      }
    });

    // 三段一鍵步速檔位按鈕 (點一下即鎖定，毋須長按！)
    document.querySelectorAll('.pace-btn').forEach(btn => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        vibrate(12);
        applyPaceMode(btn.dataset.pace);
      });
    });

    // 鍵盤騎師操控 (同時支援一鍵/長按步速 + 移欄 + 按 V 切換視角；紀錄按鍵時動作防機位切換卡鍵！)
    const activeKeyPropMap = new Map();
    window.addEventListener('keydown', (e) => {
      if (!state.engine || state.mode !== 'jockey' || state.engine.phase === 'finished') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', ' '].includes(e.key) || e.code === 'Space') {
        e.preventDefault();
      }
      const key = e.key.toLowerCase();
      if (key === 'v' && !e.repeat) {
        state.jockeyViewMode = state.jockeyViewMode === 'fpv' ? 'side' : 'fpv';
        syncViewModeUI();
        showCanvasToast(
          state.jockeyViewMode === 'fpv' ? '👁️ 已切換：騎師第一人稱視角' : '📺 已切換：電視橫向視角',
          '#fbbf24',
          1200
        );
        return;
      }
      const getSteerPadForProp = (prop) => {
        if (state.jockeyViewMode === 'fpv') {
          return prop === 'down' ? $('pad-inner') : $('pad-outer');
        }
        return prop === 'up' ? $('pad-inner') : $('pad-outer');
      };
      const handleDirKey = (dir) => {
        const prop = activeKeyPropMap.get(key) || mapDirectionToInput(dir);
        if (!prop) return;
        activeKeyPropMap.set(key, prop);
        if (prop === 'up') { state.engine.input.up = true; getSteerPadForProp('up').classList.add('active'); }
        else if (prop === 'down') { state.engine.input.down = true; getSteerPadForProp('down').classList.add('active'); }
        else if (prop === 'hold') { applyPaceMode('hold'); }
        else if (prop === 'urge') { applyPaceMode('urge'); }
        if (isMpGuest()) HKMultiplayer.sendGuestInput(state.engine.input);
      };
      if (key === 'arrowup' || key === 'w') handleDirKey('top');
      if (key === 'arrowdown' || key === 's') handleDirKey('bottom');
      if (key === 'arrowleft' || key === 'a') handleDirKey('left');
      if (key === 'arrowright' || key === 'd') handleDirKey('right');
      if (e.code === 'Space' && !e.repeat) {
        state.engine.triggerAction();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (!state.engine) return;
      const key = e.key.toLowerCase();
      const releaseDirKey = (dir) => {
        const prop = activeKeyPropMap.get(key) || mapDirectionToInput(dir);
        activeKeyPropMap.delete(key);
        if (!prop) return;
        if (prop === 'up') {
          state.engine.input.up = false;
          $('pad-inner').classList.remove('active');
          $('pad-outer').classList.remove('active');
        } else if (prop === 'down') {
          state.engine.input.down = false;
          $('pad-inner').classList.remove('active');
          $('pad-outer').classList.remove('active');
        } else if (prop === 'hold' && state.paceMode === 'hold') { applyPaceMode('cruise'); }
        else if (prop === 'urge' && state.paceMode === 'urge') { applyPaceMode('cruise'); }
        if (isMpGuest()) HKMultiplayer.sendGuestInput(state.engine.input);
      };
      if (key === 'arrowup' || key === 'w') releaseDirKey('top');
      if (key === 'arrowdown' || key === 's') releaseDirKey('bottom');
      if (key === 'arrowleft' || key === 'a') releaseDirKey('left');
      if (key === 'arrowright' || key === 'd') releaseDirKey('right');
    });

    // 左拇指無縫滑動移欄控制區 (FPV：左半=向外疊、右半=向內欄；橫向視角：左半=向內欄、右半=向外疊，拇指左右滑動即時切換！)
    const steerRocker = $('steer-rocker');
    if (steerRocker) {
      let steerPointerId = null;

      const updateSteerFromClientX = (clientX) => {
        if (!state.engine) return;
        const rect = steerRocker.getBoundingClientRect();
        const isLeftHalf = (clientX - rect.left) < rect.width * 0.5;
        if (state.jockeyViewMode === 'fpv') {
          state.engine.input.down = isLeftHalf;
          state.engine.input.up = !isLeftHalf;
        } else {
          state.engine.input.up = isLeftHalf;
          state.engine.input.down = !isLeftHalf;
        }
        $('pad-inner').classList.toggle('active', isLeftHalf);
        $('pad-outer').classList.toggle('active', !isLeftHalf);
        if (isMpGuest()) HKMultiplayer.sendGuestInput(state.engine.input);
      };

      const stopSteer = (e) => {
        if (steerPointerId !== null && e && e.pointerId !== undefined && e.pointerId !== steerPointerId) return;
        steerPointerId = null;
        if (state.engine) {
          state.engine.input.up = false;
          state.engine.input.down = false;
          if (isMpGuest()) HKMultiplayer.sendGuestInput(state.engine.input);
        }
        $('pad-inner').classList.remove('active');
        $('pad-outer').classList.remove('active');
      };

      steerRocker.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (steerPointerId !== null) return;
        steerPointerId = e.pointerId;
        try { steerRocker.setPointerCapture(e.pointerId); } catch (_) {}
        vibrate(10);
        updateSteerFromClientX(e.clientX);
      });
      steerRocker.addEventListener('pointermove', (e) => {
        if (steerPointerId === null || e.pointerId !== steerPointerId) return;
        e.preventDefault();
        updateSteerFromClientX(e.clientX);
      });
      steerRocker.addEventListener('pointerup', stopSteer);
      steerRocker.addEventListener('pointercancel', stopSteer);
      steerRocker.addEventListener('lostpointercapture', stopSteer);
      steerRocker.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const whipEl = $('pad-whip');
    whipEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      whipEl.classList.add('active');
      vibrate(24);
      if (state.engine) state.engine.triggerAction();
    });
    const releaseWhip = () => whipEl.classList.remove('active');
    whipEl.addEventListener('pointerup', releaseWhip);
    whipEl.addEventListener('pointercancel', releaseWhip);
    whipEl.addEventListener('contextmenu', (e) => e.preventDefault());

    // 視窗縮放重設 Canvas 解析度 + 離開頁面自動存檔保護
    window.addEventListener('resize', () => {
      if (state.renderer) state.renderer.resize();
      if (state.replayController) state.replayController.resize();
      if ($('view-results').classList.contains('active')) renderCurrentPhotoFinish();
    });
    window.addEventListener('pagehide', saveAllProgress);
    window.addEventListener('beforeunload', saveAllProgress);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
