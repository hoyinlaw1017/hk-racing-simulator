// ============================================================
// 香江駿馬 - 主應用程式控制器 (js/app.js)
// 串聯：賽前排位表、公眾下注模式、騎師下場模式、實時動畫循環、派彩與存檔
// ============================================================

(() => {
  const SAVE_KEY = 'hk_racing_sim_save_v1';

  // 持久化玩家資料
  function loadProfile() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          balance: typeof parsed.balance === 'number' ? parsed.balance : 10000,
          raceNumber: parsed.raceNumber || 1,
          jockeyRides: parsed.jockeyRides || 0,
          jockeyWins: parsed.jockeyWins || 0,
          jockeyPlaces: parsed.jockeyPlaces || 0,
          jockeyEarnings: parsed.jockeyEarnings || 0,
          betTotalStake: parsed.betTotalStake || 0,
          betTotalReturn: parsed.betTotalReturn || 0,
          history: Array.isArray(parsed.history) ? parsed.history.slice(0, 40) : []
        };
      }
    } catch (_) {}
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

  function saveProfile() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state.profile));
    } catch (_) {}
  }

  // 全域狀態
  const state = {
    profile: loadProfile(),
    mode: 'betting', // 'betting' | 'jockey'
    venueId: 'st_turf',
    race: null,
    inspectedHorseNum: 1,
    jockeyMountNum: 1,
    jockeyViewMode: 'fpv', // 'fpv' (騎師第一人稱視角) | 'side' (橫向電視視角)
    paceMode: 'cruise',    // 'hold' (留力) | 'cruise' (順跑) | 'urge' (推騎) — 一鍵切換，毋須長按！
    // 下注模式暫存
    betType: 'WIN',
    betPicks: [],
    betStake: 100,
    tickets: [], // { id, type, picks, stake, estOdds }
    // 進行中引擎
    engine: null,
    renderer: null,
    rafId: null,
    lastFrameTime: 0,
    oddsTimer: null,
    toastTimer: null,
    // 終點影相與賽後重播狀態
    lastOutcome: null,
    pfZoom: 1,
    pfHighContrast: false,
    replayController: null
  };

  // DOM 參考
  const $ = (id) => document.getElementById(id);

  function fmtMoney(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  // ==================== 初始化 ====================
  function init() {
    state.renderer = new HKRaceRenderer.RaceRenderer($('race-canvas'));
    state.renderer.setViewMode(state.jockeyViewMode);
    initVoiceSystem();
    bindEvents();
    syncViewModeUI();
    startNewRace(state.profile.raceNumber, state.venueId);
    updateTopbar();
    startOddsTicker();
  }

  // 初始化廣東話語音旁述系統與語音選單
  function initVoiceSystem() {
    if (typeof HKCommentary === 'undefined') return;
    HKCommentary.setSpeakingCallback((speaking) => {
      const eq = $('voice-eq');
      if (eq) eq.classList.toggle('speaking', speaking);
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
          <li><kbd>Space</kbd> <strong>開閘反應 & 節奏打鞭</strong>：開閘瞬間按下搶先彈出；直路對準黃金區間打鞭爆發加速！</li>
          <li><kbd>←</kbd> <kbd>→</kbd> 或 <kbd>A</kbd> <kbd>D</kbd> <strong>左右移欄走位</strong>：向左貼近內欄慳位、向右移出外疊望空衝刺。</li>
          <li><kbd>↑</kbd> / <kbd>W</kbd> <strong>推騎推進</strong>：俯身積極催策加速佔取先機。</li>
          <li><kbd>↓</kbd> / <kbd>S</kbd> <strong>收韁留力</strong>：躲於前馬身後「遮擋」大幅節省 38% 體力。</li>
          <li><kbd>V</kbd> <strong>即時切換視角</strong>：隨時於「第一人稱」與「橫向視角」切換。</li>
        `
        : `
          <li><kbd>Space</kbd> <strong>開閘反應 & 節奏打鞭</strong>：開閘瞬間按下搶先彈出；直路對準黃金區間打鞭發揮最大加速！</li>
          <li><kbd>↑</kbd> <kbd>↓</kbd> 或 <kbd>W</kbd> <kbd>S</kbd> <strong>上下移欄走位</strong>：貼近內欄慳位、或移出外疊避開塞車望空衝刺。</li>
          <li><kbd>←</kbd> / <kbd>A</kbd> <strong>收韁留力</strong>：早段藏於馬群後方「遮擋」大幅節省體力。</li>
          <li><kbd>→</kbd> / <kbd>D</kbd> <strong>推騎推進</strong>：穩步催策馬匹加速佔取有利位置。</li>
          <li><kbd>V</kbd> <strong>即時切換視角</strong>：隨時切換至「騎師第一人稱視角」！</li>
        `;
    }

    // 賽中移欄雙鍵箭咀文字同步
    const padIn = $('pad-inner');
    const padOut = $('pad-outer');
    if (padIn && padOut) {
      padIn.querySelector('.steer-arrow').textContent = isFpv ? '◀' : '▲';
      padOut.querySelector('.steer-arrow').textContent = isFpv ? '▶' : '▼';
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
    }
  }

  // 依據目前視角，將方向輸入 (top/bottom/left/right) 對應至引擎動作 (up=內欄, down=外疊, hold=留力, urge=推騎)
  function mapDirectionToInput(dir) {
    if (state.jockeyViewMode === 'fpv') {
      if (dir === 'top') return 'urge';
      if (dir === 'bottom') return 'hold';
      if (dir === 'left') return 'up';
      if (dir === 'right') return 'down';
    } else {
      if (dir === 'top') return 'up';
      if (dir === 'bottom') return 'down';
      if (dir === 'left') return 'hold';
      if (dir === 'right') return 'urge';
    }
    return null;
  }

  function startNewRace(raceNum, venueId) {
    if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
    closeReplayModal();
    // 若有未開跑的退票處理 (換場時退回已扣注額)
    refundAllTickets();
    state.race = HKData.generateRace(raceNum, venueId);
    state.inspectedHorseNum = state.race.horses[0].number;
    // 騎師模式預設推薦一匹有競爭力的座騎 (或 1 號)
    state.jockeyMountNum = state.race.tipsterPicks[1] || 1;
    state.betPicks = [];
    state.tickets = [];

    showView('lobby');
    renderRaceBanner();
    renderRaceCard();
    renderInspector(state.inspectedHorseNum);
    renderBettingPanel();
    renderJockeyPanel();
  }

  function refundAllTickets() {
    if (state.tickets.length > 0 && state.race && state.race.status === 'open') {
      const refund = state.tickets.reduce((s, t) => s + t.stake, 0);
      state.profile.balance += refund;
      state.tickets = [];
      saveProfile();
      updateTopbar();
    }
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

  function updateMobileStickyBar() {
    const scrollBtn = $('btn-mobile-scroll-panel');
    const startBtn = $('btn-mobile-start-race');
    if (!scrollBtn || !startBtn || !state.race) return;

    if (state.mode === 'betting') {
      const cnt = state.tickets.length;
      scrollBtn.textContent = cnt > 0 ? `🎫 投注單 (${cnt}注)` : '🎫 前往投注';
      startBtn.textContent = cnt > 0 ? `🏁 開跑 (${cnt}注)` : '🏁 開始觀賽';
    } else {
      const h = state.race.horses.find(x => x.number === state.jockeyMountNum) || state.race.horses[0];
      scrollBtn.textContent = '👁️ 視角/操控';
      startBtn.textContent = h ? `🏇 騎 ${h.number}號 上陣！` : '🏇 策騎上陣！';
    }
  }

  function updateTopbar() {
    $('hud-balance').textContent = fmtMoney(state.profile.balance);
    $('hud-career').textContent = `${state.profile.jockeyWins}冠 / ${state.profile.jockeyRides}場`;
    $('btn-relief').classList.toggle('hidden', state.profile.balance >= 100);
    $('btn-mode-betting').classList.toggle('active', state.mode === 'betting');
    $('btn-mode-jockey').classList.toggle('active', state.mode === 'jockey');
    $('panel-betting').classList.toggle('hidden', state.mode !== 'betting');
    $('panel-jockey').classList.toggle('hidden', state.mode !== 'jockey');
    $('card-mode-hint').textContent = state.mode === 'betting'
      ? '點擊馬匹查看詳細能力與晨操，或點擊右側「選馬」加入投注'
      : '點擊「選為座騎」挑選你將親自下場策騎出戰的馬匹！';
    updateMobileStickyBar();
  }

  // ==================== 賽前大堂渲染 ====================
  function renderRaceBanner() {
    const r = state.race;
    $('banner-race-num').textContent = `第 ${r.raceNumber} 場`;
    $('banner-class').textContent = r.raceClass;
    $('banner-title').textContent = r.name;
    $('banner-time').textContent = `開跑時間 ${r.postTime}`;
    $('banner-venue').textContent = r.venue.name;
    $('banner-distance').textContent = `${r.distance}米`;
    $('banner-going').textContent = r.going.name;
    $('banner-going').style.color = r.going.color;
    $('banner-prize').textContent = fmtMoney(r.prize);
    $('banner-tips').textContent = r.tipsterPicks.join(' - ');
  }

  function renderRaceCard() {
    const tbody = $('racecard-tbody');
    tbody.innerHTML = '';

    for (const h of state.race.horses) {
      const isSelected = state.mode === 'jockey'
        ? h.number === state.jockeyMountNum
        : state.betPicks.includes(h.number);

      const tr = document.createElement('tr');
      if (h.number === state.inspectedHorseNum) tr.classList.add('selected-row');

      const winCls = h.isFavourite ? 'fav' : (h.oddsTrend === -1 ? 'drop' : h.oddsTrend === 1 ? 'rise' : '');
      const trendIcon = h.oddsTrend === -1 ? '↘' : h.oddsTrend === 1 ? '↗' : '';

      const actLabel = state.mode === 'jockey'
        ? (h.number === state.jockeyMountNum ? '✓ 已選座騎' : '策騎此駒')
        : (state.betPicks.includes(h.number) ? '✓ 已選' : '+ 選號');

      tr.innerHTML = `
        <td><span class="horse-num-box">${h.number}</span></td>
        <td>${HKData.renderSilkSVG(h.silk, 32)}</td>
        <td>
          <div class="horse-name-cell">
            <div class="horse-name-row">
              <span class="horse-name">${h.name}</span>
              <span class="style-pill" style="background:${h.style.color}">${h.style.name}</span>
            </div>
            <span class="mobile-horse-meta">${h.draw}檔・${h.jockey.name}・${h.weight}磅</span>
            <span class="paddock-mini">${h.paddock.badge}</span>
          </div>
        </td>
        <td><strong>${h.draw}</strong></td>
        <td>${h.weight}磅</td>
        <td>
          <div class="jockey-cell">
            <span class="jockey-name">${h.jockey.name}${h.jockey.claim ? ` (-${h.jockey.claim})` : ''}</span>
            <span class="trainer-name">${h.trainer}</span>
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
          <button class="btn-table-act ${isSelected ? 'active' : ''}" data-act-num="${h.number}">${actLabel}</button>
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
          state.jockeyMountNum = h.number;
          renderJockeyPanel();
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
    $('insp-name').textContent = `${h.number}號「${h.name}」`;
    $('insp-sub').textContent = `評分 ${h.rating} ｜ 負磅 ${h.weight}磅 ｜ 第 ${h.draw} 檔 ｜ 騎師：${h.jockey.name} (${h.jockey.winRate}) ｜ 練馬師：${h.trainer}`;

    const surfaceText = h.surfaceFit >= 1.0 ? '✅ 擅跑此場地' : '⚠️ 場地適應一般';
    $('insp-badges').innerHTML = `
      <span class="insp-badge" style="background:${h.style.color};color:#fff">${h.style.name}跑法</span>
      <span class="insp-badge">${h.paddock.badge}</span>
      <span class="insp-badge">${surfaceText}</span>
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

    $('insp-paddock').textContent = h.paddock.text;
    $('insp-trackwork').textContent = h.trackwork;
    $('insp-style-desc').textContent = h.style.desc;
  }

  // ==================== 公眾下注面板 ====================
  function renderBettingPanel() {
    const typeInfo = HKBetting.BET_TYPES[state.betType];
    $('bet-type-desc').textContent = typeInfo.desc;
    $('bet-pick-counter').textContent = `已選 ${state.betPicks.length} / ${typeInfo.pickCount}`;

    document.querySelectorAll('.bet-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === state.betType);
    });

    // 選號格子
    const grid = $('bet-number-grid');
    grid.innerHTML = '';
    for (const h of state.race.horses) {
      const btn = document.createElement('button');
      btn.className = 'num-pick-btn' + (state.betPicks.includes(h.number) ? ' picked' : '');
      btn.textContent = h.number;
      btn.title = `${h.number}號 ${h.name} (獨贏 ${HKData.formatOddsStr(h.winOdds)}倍)`;
      btn.addEventListener('click', () => {
        HKSound.playClick();
        toggleBetPick(h.number);
        state.inspectedHorseNum = h.number;
        renderInspector(h.number);
        renderRaceCard();
      });
      grid.appendChild(btn);
    }

    // 估算賠率與預計回報
    const estOdds = HKBetting.estimateOdds(state.race, state.betType, state.betPicks);
    $('bet-est-odds').textContent = estOdds > 0 ? `${HKData.formatOddsStr(estOdds)} 倍` : '-';
    const stake = Math.max(0, Number($('bet-stake-input').value) || 0);
    $('bet-est-return').textContent = estOdds > 0 ? fmtMoney(estOdds * stake) : '$0';

    // 注單列表
    const list = $('ticket-list');
    $('ticket-count').textContent = state.tickets.length;
    const totalStake = state.tickets.reduce((s, t) => s + t.stake, 0);
    $('ticket-total-stake').textContent = fmtMoney(totalStake);
    updateMobileStickyBar();

    if (state.tickets.length === 0) {
      list.innerHTML = `<div class="empty-tip">尚未加入任何注單（選號後按「加入投注單」，或直接免費觀賽）</div>`;
    } else {
      list.innerHTML = state.tickets.map(t => {
        const info = HKBetting.BET_TYPES[t.type];
        const names = t.picks.map(n => {
          const hh = state.race.horses.find(x => x.number === n);
          return `${n}號${hh ? hh.name : ''}`;
        }).join(' + ');
        return `
          <div class="ticket-item">
            <div class="ticket-item-meta">
              <div><span class="ticket-type-tag">${info.name}</span><strong>${names}</strong></div>
              <div class="ticket-sub">注額 ${fmtMoney(t.stake)} ｜ 參考賠率 ${HKData.formatOddsStr(t.estOdds)}倍</div>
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
            state.profile.balance += state.tickets[idx].stake;
            state.tickets.splice(idx, 1);
            saveProfile();
            updateTopbar();
            renderBettingPanel();
            HKSound.playClick();
          }
        });
      });
    }
  }

  function toggleBetPick(num) {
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
        // 替換最舊一個選擇，操作更流暢
        state.betPicks.shift();
        state.betPicks.push(num);
      }
    }
    renderBettingPanel();
  }

  function addTicket() {
    const info = HKBetting.BET_TYPES[state.betType];
    if (state.betPicks.length !== info.pickCount) {
      alert(`「${info.name}」需要選擇 ${info.pickCount} 匹馬！`);
      return;
    }
    const stake = Math.floor(Number($('bet-stake-input').value) / 10) * 10;
    if (!stake || stake < 10) {
      alert('每注最低投注額為 $10（以 $10 為單位）！');
      return;
    }
    if (stake > state.profile.balance) {
      alert('戶口結餘不足！請調低注額，或領取救濟金。');
      return;
    }

    const estOdds = HKBetting.estimateOdds(state.race, state.betType, state.betPicks);
    state.profile.balance -= stake;
    state.tickets.push({
      id: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      type: state.betType,
      picks: [...state.betPicks].sort((a, b) => a - b),
      stake,
      estOdds
    });

    state.betPicks = [];
    saveProfile();
    updateTopbar();
    renderBettingPanel();
    renderRaceCard();
    HKSound.playBetConfirm();
  }

  // ==================== 騎師簡報面板 ====================
  function renderJockeyPanel() {
    const h = state.race.horses.find(x => x.number === state.jockeyMountNum) || state.race.horses[0];
    if (!h) return;

    $('jockey-mount-preview').innerHTML = `
      <div class="mount-preview-top">
        ${HKData.renderSilkSVG(h.silk, 52)}
        <div>
          <h4>${h.number}號「${h.name}」</h4>
          <div class="insp-sub">第 ${h.draw} 檔 ｜ ${h.weight}磅 ｜ ${h.style.name}跑法 ｜ ${h.paddock.badge}</div>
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
    if (!state.race || state.race.status !== 'open') return;
    HKSound.playClick();

    // 若處於騎師模式但身上尚有退回的公眾注單，依馬會規例退還
    if (state.mode === 'jockey' && state.tickets.length > 0) {
      refundAllTickets();
    }

    state.race.status = 'racing';
    const betHorseNums = new Set();
    if (state.mode === 'betting') {
      state.tickets.forEach(t => t.picks.forEach(n => betHorseNums.add(n)));
    }

    // 設定渲染視角 (騎師模式依偏好，公眾下注模式固定橫向電視直播)
    state.renderer.setViewMode(state.mode === 'jockey' ? state.jockeyViewMode : 'side');
    syncViewModeUI();

    state.engine = new HKRaceEngine.RaceEngine(state.race, {
      mode: state.mode,
      playerHorseNum: state.mode === 'jockey' ? state.jockeyMountNum : null,
      betHorseNums: Array.from(betHorseNums),
      onCommentary: (msg, meta = {}) => {
        $('live-commentary').textContent = msg;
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
      onFinish: (outcome) => {
        setTimeout(() => showResultsScreen(outcome), 1300);
      }
    });

    // 準備直播 UI
    showView('race');
    const introText = typeof HKCommentary !== 'undefined'
      ? HKCommentary.SCRIPTS.preRaceIntro(state.race, Array.from(betHorseNums))
      : `${state.race.venue.name} 第${state.race.raceNumber}場「${state.race.name}」(${state.race.distance}米) 馬匹已入閘！`;
    $('live-commentary').textContent = `🎙️ ${introText}`;
    if (typeof HKCommentary !== 'undefined' && HKCommentary.isEnabled()) {
      HKCommentary.speak(introText, { priority: 2, excitement: 0.15 });
    }
    $('hud-jockey-controls').classList.toggle('hidden', state.mode !== 'jockey');
    $('hud-betting-controls').classList.toggle('hidden', state.mode !== 'betting');
    $('lb-camera-hint').textContent = state.mode === 'betting' ? '點擊鎖定鏡頭' : '即時走位';

    if (state.mode === 'jockey') {
      const mount = state.race.horses.find(h => h.number === state.jockeyMountNum);
      $('hud-mount-name').textContent = `${mount.number}號「${mount.name}」`;
      $('pad-whip-label').textContent = '準備出閘！';
      $('pad-whip-hint').textContent = '開閘即按！';
      applyPaceMode('cruise');
    } else {
      renderLiveBetsStrip();
      // 重置倍速按鈕
      document.querySelectorAll('.speed-btn').forEach(b => b.classList.toggle('active', b.dataset.speed === '1'));
      $('btn-cam-leader').classList.add('active');
      $('btn-cam-bet').classList.remove('active');
    }

    state.lastFrameTime = performance.now();
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = requestAnimationFrame(raceLoop);
  }

  function raceLoop(now) {
    const dt = (now - state.lastFrameTime) / 1000;
    state.lastFrameTime = now;

    if (!state.engine) return;
    state.engine.update(dt);
    state.renderer.render(state.engine);
    updateRaceHUD();

    if (state.engine.phase !== 'finished') {
      state.rafId = requestAnimationFrame(raceLoop);
    } else {
      // 完賽後再補繪幾幀讓馬匹緩步收韁
      let tailFrames = 45;
      const tailLoop = (t) => {
        if (!state.engine || tailFrames-- <= 0) return;
        state.engine.update(0.016);
        state.renderer.render(state.engine);
        requestAnimationFrame(tailLoop);
      };
      requestAnimationFrame(tailLoop);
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
      $('hud-rank-badge').textContent = `第 ${p.rank} 位 / ${eng.runners.length}`;
      $('hud-speed').textContent = `${(p.speed * 3.6).toFixed(1)} km/h`;

      const stamPct = Math.round((p.stamina / p.maxStamina) * 100);
      const fill = $('hud-stamina-fill');
      fill.style.width = `${stamPct}%`;
      fill.className = 'stamina-fill' + (stamPct < 22 ? ' low' : stamPct < 50 ? ' mid' : '');
      $('hud-stamina-val').textContent = `${stamPct}%`;

      // 節奏打鞭游標
      $('hud-rhythm-cursor').style.left = `${(eng.rhythmValue * 100).toFixed(1)}%`;
      $('hud-whip-left').textContent = `鞭 ${eng.maxWhips - eng.whipsUsed}/${eng.maxWhips}`;

      // 動作標籤與打鞭黃金發光同步提示 (讓右手免分神盯細條，見金光即按！)
      const whipBtn = $('pad-whip');
      const whipHint = $('pad-whip-hint');
      if (eng.phase === 'countdown') {
        $('pad-whip-label').textContent = '準備出閘';
        if (whipHint) whipHint.textContent = '等鈴聲響起...';
        if (whipBtn) whipBtn.classList.remove('sweet-glow');
      } else if (eng.phase === 'gate_window') {
        $('pad-whip-label').textContent = '立即出閘！';
        if (whipHint) whipHint.textContent = '🔔 快按衝出！';
        if (whipBtn) whipBtn.classList.add('sweet-glow');
      } else {
        $('pad-whip-label').textContent = '節奏打鞭';
        const inSweetSpot = Math.abs(eng.rhythmValue - 0.5) <= 0.135 && eng.whipCooldown <= 0 && eng.whipsUsed < eng.maxWhips && p.stamina >= 8;
        if (whipBtn) whipBtn.classList.toggle('sweet-glow', inSweetSpot);
        if (whipHint) {
          whipHint.textContent = eng.whipsUsed >= eng.maxWhips
            ? '鞭數已滿'
            : inSweetSpot ? '✨ 黃金時機！快按！' : '亮金光即按！';
        }
      }

      const tag = $('hud-status-tag');
      if (p.isBoxed) {
        tag.textContent = '⚠️ 前方塞車受阻！快移欄';
        tag.className = 'status-tag warn';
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
    if (state.tickets.length === 0) {
      strip.innerHTML = `<span class="muted">本場純觀賽（未落注）</span>`;
      return;
    }
    strip.innerHTML = state.tickets.map(t => {
      const info = HKBetting.BET_TYPES[t.type];
      return `<span class="live-bet-badge"><strong>${info.name}</strong> ${t.picks.join('-')}號 (${fmtMoney(t.stake)})</span>`;
    }).join('');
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

  function showResultsScreen(outcome) {
    const race = state.race;
    race.status = 'finished';
    race.results = outcome.results;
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

    // 切換模式按鈕文字
    $('btn-switch-mode-after').textContent = state.mode === 'betting'
      ? '🏇 下一場改玩騎師下場'
      : '🎫 下一場改玩公眾下注';

    // 官方名次表
    $('results-tbody').innerHTML = outcome.results.map(r => {
      const medalCls = r.rank <= 3 ? `rank-medal rank-${r.rank}` : '';
      const rowHighlight = r.isPlayer
        ? 'style="background:rgba(56,189,248,0.16)"'
        : r.isBacked ? 'style="background:rgba(251,191,36,0.12)"' : '';
      const badge = r.isPlayer ? ' <span class="style-pill" style="background:#0284c7">你策騎</span>'
                  : r.isBacked ? ' <span class="style-pill" style="background:#d97706">已投注</span>' : '';
      return `
        <tr ${rowHighlight}>
          <td><span class="${medalCls}">${r.rank}</span></td>
          <td><span class="horse-num-box">${r.horse.number}</span></td>
          <td>${HKData.renderSilkSVG(r.horse.silk, 28)}</td>
          <td><strong>${r.horse.name}</strong>${badge}</td>
          <td>${r.isPlayer ? '<strong>你 (客串騎師)</strong>' : r.horse.jockey.name}</td>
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

    // 依模式結算並寫入存檔
    if (state.mode === 'jockey' && outcome.jockeyReport) {
      $('res-jockey-card').classList.remove('hidden');
      $('res-my-payout-card').classList.add('hidden');
      const rep = outcome.jockeyReport;
      const mount = race.horses.find(h => h.number === state.jockeyMountNum);

      state.profile.jockeyRides++;
      if (rep.rank === 1) state.profile.jockeyWins++;
      if (rep.rank <= 3) state.profile.jockeyPlaces++;
      state.profile.jockeyEarnings += rep.totalEarn;
      state.profile.balance += rep.totalEarn;

      state.profile.history.unshift({
        mode: 'jockey',
        raceLabel: `第${race.raceNumber}場 ${race.venue.shortName} ${race.distance}m`,
        detail: `策騎 ${mount.number}號「${mount.name}」獲第 ${rep.rank} 名 (評級 ${rep.grade})`,
        net: rep.totalEarn
      });

      if (rep.rank === 1) HKSound.playFanfare(true);
      else if (rep.rank <= 3) HKSound.playFanfare(false);

      $('res-jockey-content').innerHTML = `
        <div class="jockey-grade-box">
          <div class="jockey-summary-top">
            <div class="grade-circle">${rep.grade}</div>
            <div>
              <h4 style="font-size:1.12rem">第 ${rep.rank} 名完賽！策騎評分 ${rep.score} 分</h4>
              <p class="muted" style="font-size:0.84rem">策騎費 ${fmtMoney(rep.ridingFee)} + 獎金分成 ${fmtMoney(rep.prizeShare)} ＝ <strong style="color:#6ee7b7">+${fmtMoney(rep.totalEarn)}</strong></p>
            </div>
          </div>
          <div class="jockey-metrics-grid">
            <div class="jm-box"><span>出閘反應</span><strong>${rep.stats.gateGrade}</strong></div>
            <div class="jm-box"><span>完美節奏打鞭</span><strong>${rep.stats.perfectWhips} / ${rep.stats.totalWhips} 次</strong></div>
            <div class="jm-box"><span>遮擋省力時間</span><strong>${rep.stats.draftSeconds.toFixed(1)} 秒</strong></div>
            <div class="jm-box"><span>受阻塞車時間</span><strong>${rep.stats.boxedSeconds.toFixed(1)} 秒</strong></div>
          </div>
        </div>
      `;
    } else {
      $('res-jockey-card').classList.add('hidden');
      $('res-my-payout-card').classList.remove('hidden');

      if (state.tickets.length === 0) {
        $('res-my-payout-content').innerHTML = `
          <div class="payout-summary-box">
            <div class="empty-tip">本場為純觀賽模式，沒有下注紀錄。準備好下一場小試牛刀嗎？</div>
          </div>
        `;
      } else {
        const settlement = HKBetting.settleTickets(state.tickets, dividends);
        state.profile.balance += settlement.totalPayout;
        state.profile.betTotalStake += settlement.totalStake;
        state.profile.betTotalReturn += settlement.totalPayout;

        state.profile.history.unshift({
          mode: 'betting',
          raceLabel: `第${race.raceNumber}場 ${race.venue.shortName} ${race.distance}m`,
          detail: `共投 ${settlement.tickets.length} 注 (注額 ${fmtMoney(settlement.totalStake)}，派彩 ${fmtMoney(settlement.totalPayout)})`,
          net: settlement.netProfit
        });

        if (settlement.totalPayout > 0) {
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
                總注額 ${fmtMoney(settlement.totalStake)} ｜ 總派彩 ${fmtMoney(settlement.totalPayout)}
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
          </div>
        `;
      }
      state.tickets = [];
    }

    state.profile.history = state.profile.history.slice(0, 40);
    state.profile.raceNumber = race.raceNumber + 1;
    saveProfile();
    updateTopbar();
    showView('results');
    // 畫面顯示後再渲染終點影相照片，確保 Canvas 取得正確寬度
    setTimeout(() => renderCurrentPhotoFinish(), 30);
  }

  // ==================== 第三人稱賽事重播彈窗控制 ====================
  function openReplayModal() {
    if (!state.lastOutcome || !state.lastOutcome.replayData || !state.lastOutcome.replayData.frames.length) {
      alert('暫時沒有可重播的賽事紀錄。');
      return;
    }
    if (typeof HKCommentary !== 'undefined') HKCommentary.stop();
    closeReplayModal();

    const replayData = state.lastOutcome.replayData;
    const race = replayData.race;
    $('replay-modal-title').textContent = `🎬 第 ${race.raceNumber} 場「${race.name}」(${race.distance}m) 第三人稱重播`;
    $('modal-replay').classList.remove('hidden');

    // 建立焦點馬匹下拉選單
    const focusSel = $('select-replay-focus');
    const winnerNum = state.lastOutcome.results[0].horse.number;
    const defaultTarget = replayData.playerHorseNum
      || (replayData.betHorseNums && replayData.betHorseNums[0])
      || winnerNum;

    focusSel.innerHTML = `<option value="">領先馬匹 (自動切換)</option>` +
      race.horses.map(h => {
        const tag = replayData.playerHorseNum === h.number ? ' ★你策騎'
                  : (replayData.betHorseNums && replayData.betHorseNums.includes(h.number)) ? ' 🎫已投注'
                  : h.number === winnerNum ? ' 🏆冠軍' : '';
        const sel = h.number === defaultTarget ? 'selected' : '';
        return `<option value="${h.number}" ${sel}>${h.number}號 ${h.name}${tag}</option>`;
      }).join('');

    // 初始化重播控制器
    state.replayController = new HKReplayPlayer.ReplayController($('replay-canvas'), replayData, {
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
    const modal = $('modal-replay');
    if (modal) modal.classList.add('hidden');
  }

  // ==================== 歷史紀錄彈窗 ====================
  function openHistoryModal() {
    const p = state.profile;
    const betPL = p.betTotalReturn - p.betTotalStake;
    const winRate = p.jockeyRides > 0 ? ((p.jockeyWins / p.jockeyRides) * 100).toFixed(1) + '%' : '0%';

    $('history-modal-body').innerHTML = `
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
    $('modal-history').classList.remove('hidden');
  }

  // ==================== 臨場賠率跳動定時器 ====================
  function startOddsTicker() {
    if (state.oddsTimer) clearInterval(state.oddsTimer);
    state.oddsTimer = setInterval(() => {
      if (state.race && state.race.status === 'open') {
        HKData.tickOdds(state.race);
        renderRaceCard();
        if (state.mode === 'betting') renderBettingPanel();
        else renderJockeyPanel();
      }
    }, 3400);
  }

  // ==================== 事件綁定 ====================
  function bindEvents() {
    // 模式切換
    ['betting', 'jockey'].forEach(m => {
      $(`btn-mode-${m}`).addEventListener('click', () => {
        if (state.race && state.race.status === 'racing') return;
        HKSound.playClick();
        if (m === 'jockey' && state.tickets.length > 0) {
          refundAllTickets();
        }
        state.mode = m;
        updateTopbar();
        renderRaceCard();
        if (m === 'betting') renderBettingPanel();
        else renderJockeyPanel();
      });
    });

    // 馬場切換 & 換一場
    $('select-venue').addEventListener('change', (e) => {
      if (state.race && state.race.status === 'racing') return;
      state.venueId = e.target.value;
      HKSound.playClick();
      startNewRace(state.profile.raceNumber, state.venueId);
    });

    $('btn-new-race').addEventListener('click', () => {
      if (state.race && state.race.status === 'racing') return;
      HKSound.playClick();
      startNewRace(state.profile.raceNumber, state.venueId);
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

    // 紀錄彈窗
    $('btn-history').addEventListener('click', () => { HKSound.playClick(); openHistoryModal(); });
    $('btn-close-history').addEventListener('click', () => $('modal-history').classList.add('hidden'));
    $('btn-close-history-2').addEventListener('click', () => $('modal-history').classList.add('hidden'));
    $('btn-reset-save').addEventListener('click', () => {
      if (confirm('確定重置所有結餘、投注紀錄及騎師生涯數據？（將恢復為 $10,000）')) {
        localStorage.removeItem(SAVE_KEY);
        state.profile = loadProfile();
        $('modal-history').classList.add('hidden');
        startNewRace(1, state.venueId);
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
          ? Math.floor(state.profile.balance / 10) * 10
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
    $('btn-mobile-start-race').addEventListener('click', startRace);
    $('btn-mobile-scroll-panel').addEventListener('click', () => {
      HKSound.playClick();
      const target = $('lobby-action-panel');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 賽後按鈕
    $('btn-next-race').addEventListener('click', () => {
      HKSound.playClick();
      startNewRace(state.profile.raceNumber, state.venueId);
    });
    $('btn-switch-mode-after').addEventListener('click', () => {
      HKSound.playClick();
      state.mode = state.mode === 'betting' ? 'jockey' : 'betting';
      updateTopbar();
      startNewRace(state.profile.raceNumber, state.venueId);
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
    $('btn-pf-replay').addEventListener('click', () => { HKSound.playClick(); openReplayModal(); });
    $('btn-close-replay').addEventListener('click', () => { HKSound.playClick(); closeReplayModal(); });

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

    // 鍵盤騎師操控 (同時支援一鍵/長按步速 + 移欄 + 按 V 切換視角)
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
      const handleDirKey = (dir) => {
        const prop = mapDirectionToInput(dir);
        if (!prop) return;
        if (prop === 'up') { state.engine.input.up = true; $('pad-inner').classList.add('active'); }
        else if (prop === 'down') { state.engine.input.down = true; $('pad-outer').classList.add('active'); }
        else if (prop === 'hold') { applyPaceMode('hold'); }
        else if (prop === 'urge') { applyPaceMode('urge'); }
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
        const prop = mapDirectionToInput(dir);
        if (!prop) return;
        if (prop === 'up') { state.engine.input.up = false; $('pad-inner').classList.remove('active'); }
        else if (prop === 'down') { state.engine.input.down = false; $('pad-outer').classList.remove('active'); }
        else if (prop === 'hold' && state.paceMode === 'hold') { applyPaceMode('cruise'); }
        else if (prop === 'urge' && state.paceMode === 'urge') { applyPaceMode('cruise'); }
      };
      if (key === 'arrowup' || key === 'w') releaseDirKey('top');
      if (key === 'arrowdown' || key === 's') releaseDirKey('bottom');
      if (key === 'arrowleft' || key === 'a') releaseDirKey('left');
      if (key === 'arrowright' || key === 'd') releaseDirKey('right');
    });

    // 左拇指無縫滑動移欄控制區 (按住左半=向內欄，右半=向外疊，拇指左右滑動即時切換方向毋須抬指！)
    const steerRocker = $('steer-rocker');
    if (steerRocker) {
      let steerPointerId = null;

      const updateSteerFromClientX = (clientX) => {
        if (!state.engine) return;
        const rect = steerRocker.getBoundingClientRect();
        const isLeftHalf = (clientX - rect.left) < rect.width * 0.5;
        state.engine.input.up = isLeftHalf;
        state.engine.input.down = !isLeftHalf;
        $('pad-inner').classList.toggle('active', isLeftHalf);
        $('pad-outer').classList.toggle('active', !isLeftHalf);
      };

      const stopSteer = (e) => {
        if (steerPointerId !== null && e && e.pointerId !== undefined && e.pointerId !== steerPointerId) return;
        steerPointerId = null;
        if (state.engine) {
          state.engine.input.up = false;
          state.engine.input.down = false;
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

    // 視窗縮放重設 Canvas 解析度
    window.addEventListener('resize', () => {
      if (state.renderer) state.renderer.resize();
      if (state.replayController) state.replayController.resize();
      if ($('view-results').classList.contains('active')) renderCurrentPhotoFinish();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
