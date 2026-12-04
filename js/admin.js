// ============================================================
// 香江駿馬 - 網頁後台控制台邏輯 (js/admin.js)
// 密碼：admin
// 僅含兩大指定功能：
//   1. 管理賽事日及所有馬匹（賽事日範本 / 外隊馬匹 / 本地馬匹 / 當前進行中賽日出賽馬匹）
//   2. 匯入遊玩記錄並進行修改（.hksave.json / .hkrace.json / 本機瀏覽器存檔）
// ============================================================

(() => {
  const ADMIN_PASSWORD = 'admin';
  const AUTH_KEY = 'hk_admin_authed_v1';
  const SAVE_KEY = 'hk_racing_sim_save_v1';
  const SESSION_SAVE_KEY = 'hk_racing_sim_session_v1';

  const CLASS_PRESETS = [
    { tag: 'G1', cls: '國際一級賽', minRating: 108, maxRating: 134, prize: 26000000 },
    { tag: 'G3', cls: '國際三級賽', minRating: 92,  maxRating: 118, prize: 4200000  },
    { tag: 'L',  cls: '四歲經典賽', minRating: 88,  maxRating: 115, prize: 26000000 },
    { tag: 'C1', cls: '第一班',     minRating: 85,  maxRating: 110, prize: 3720000  },
    { tag: 'C2', cls: '第二班',     minRating: 75,  maxRating: 95,  prize: 2840000  },
    { tag: 'C3', cls: '第三班',     minRating: 60,  maxRating: 80,  prize: 1860000  },
    { tag: 'C4', cls: '第四班',     minRating: 40,  maxRating: 60,  prize: 1170000  },
    { tag: 'C5', cls: '第五班',     minRating: 15,  maxRating: 40,  prize: 875000   }
  ];

  const ADAPT_META = {
    assassin: { fit: 1.010, stamMult: 1.05, label: '🔥 刺客黑馬・極擅香江' },
    normal:   { fit: 0.982, stamMult: 0.99, label: '✈️ 遠征穩健・正常發揮' },
    tourist:  { fit: 0.938, stamMult: 0.87, label: '🧳 水土不服・到此一遊' }
  };

  const $ = (id) => document.getElementById(id);
  let toastTimer = null;

  const state = {
    meetings: [],
    selectedMeetingIdx: 0,
    overseas: [],
    localHorses: [],
    liveSession: null,
    liveRaceIdx: 0,
    // 遊玩記錄修改狀態
    loadedSavePkg: null,   // { type: 'hk_racing_save', version: 2, profile, session }
    loadedSaveSource: '',
    loadedReplayPkg: null, // { type: 'hk_racing_replay', ... }
    loadedReplaySource: ''
  };

  function showToast(msg, isErr = false) {
    const el = $('admin-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', isErr);
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatStampForFile(date = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}`;
  }

  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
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

  // ==================== 密碼登入驗證 (admin) ====================
  function unlockConsole() {
    $('admin-login-screen').classList.add('hidden');
    $('admin-app').classList.remove('hidden');
    initAdminData();
  }

  function bindAuth() {
    if (sessionStorage.getItem(AUTH_KEY) === '1') {
      unlockConsole();
    }

    $('admin-login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const val = ($('admin-pwd-input').value || '').trim();
      if (val === ADMIN_PASSWORD) {
        sessionStorage.setItem(AUTH_KEY, '1');
        $('admin-login-error').classList.add('hidden');
        $('admin-pwd-input').value = '';
        unlockConsole();
      } else {
        $('admin-login-error').classList.remove('hidden');
        $('admin-pwd-input').focus();
        $('admin-pwd-input').select();
      }
    });

    $('btn-admin-logout').addEventListener('click', () => {
      sessionStorage.removeItem(AUTH_KEY);
      $('admin-app').classList.add('hidden');
      $('admin-login-screen').classList.remove('hidden');
      $('admin-pwd-input').value = '';
      $('admin-pwd-input').focus();
    });
  }

  // ==================== 初始化管理資料 ====================
  function syncFromHKData() {
    state.meetings = JSON.parse(JSON.stringify(HKData.MEETING_TEMPLATES || []));
    state.selectedMeetingIdx = Math.min(state.selectedMeetingIdx, Math.max(0, state.meetings.length - 1));
    state.localHorses = [...(HKData.HORSE_NAMES || [])];
    state.overseas = (HKData.OVERSEAS_RAIDER_POOL || []).map(r => ({
      name: r.name,
      cc: r.country ? r.country.code : 'JPN',
      trainer: r.trainer || '',
      jockeyName: r.jockey ? r.jockey.name : '李慕華',
      dist: Array.isArray(r.dist) ? [...r.dist] : ['mile', 'middle']
    }));
    updateCounts();
  }

  function updateCounts() {
    $('cnt-overseas').textContent = state.overseas.length;
    $('cnt-local').textContent = state.localHorses.length;
  }

  let initialized = false;
  function initAdminData() {
    syncFromHKData();
    populateStaticDropdowns();
    renderMeetingSidebar();
    renderMeetingEditor();
    renderOverseasTable();
    renderLocalHorsesGrid();
    loadLiveSessionEditor();

    if (!initialized) {
      initialized = true;
      bindMainTabs();
      bindMeetingEvents();
      bindOverseasEvents();
      bindLocalHorsesEvents();
      bindLiveSessionEvents();
      bindRecordEvents();
    }
  }

  function populateStaticDropdowns() {
    const countries = HKData.OVERSEAS_COUNTRIES || {};
    const ccOptions = Object.keys(countries).map(cc => {
      const c = countries[cc];
      return `<option value="${cc}">${c.flag} ${c.name} (${cc})</option>`;
    }).join('');
    $('ov-add-cc').innerHTML = ccOptions;
    $('ov-filter-cc').innerHTML = '<option value="">全部國家/地區</option>' + ccOptions;

    const jockeys = Object.values(HKData.OVERSEAS_JOCKEYS || {});
    $('ov-jockey-datalist').innerHTML = jockeys.map(j => `<option value="${escapeHtml(j.name)}">${escapeHtml(j.eng)} (${j.winRate})</option>`).join('');
  }

  // ==================== 主分頁與子分頁切換 ====================
  function bindMainTabs() {
    document.querySelectorAll('.main-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.maintab;
        document.querySelectorAll('.main-tab').forEach(b => b.classList.toggle('active', b === btn));
        $('panel-meetings-horses').classList.toggle('hidden', target !== 'meetings-horses');
        $('panel-meetings-horses').classList.toggle('active', target === 'meetings-horses');
        $('panel-records').classList.toggle('hidden', target !== 'records');
        $('panel-records').classList.toggle('active', target === 'records');
      });
    });

    document.querySelectorAll('.sub-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        const sub = btn.dataset.subtab;
        document.querySelectorAll('.sub-tab').forEach(b => b.classList.toggle('active', b === btn));
        ['meetings', 'overseas', 'local', 'live'].forEach(k => {
          const el = $(`subpanel-${k}`);
          if (el) {
            el.classList.toggle('hidden', k !== sub);
            el.classList.toggle('active', k === sub);
          }
        });
        if (sub === 'live') loadLiveSessionEditor();
      });
    });

    $('btn-reset-all-data').addEventListener('click', () => {
      if (!confirm('確定將全部賽事日範本、本地香港馬匹及國際外隊馬匹還原為系統預設值？')) return;
      HKData.resetAdminConfig('all');
      syncFromHKData();
      renderMeetingSidebar();
      renderMeetingEditor();
      renderOverseasTable();
      renderLocalHorsesGrid();
      showToast('✅ 已還原全部預設賽事日與馬匹資料！');
    });
  }

  // ==================== 1A. 賽事日範本管理 ====================
  function renderMeetingSidebar() {
    const list = $('meeting-list');
    list.innerHTML = state.meetings.map((m, idx) => {
      const active = idx === state.selectedMeetingIdx ? 'active' : '';
      const cnt = m.isRandom ? '隨機 8 場' : `${(m.races || []).length} 場`;
      const g1Cnt = !m.isRandom && Array.isArray(m.races) ? m.races.filter(r => r.tag === 'G1').length : 0;
      return `
        <button type="button" class="meeting-item ${active}" data-midx="${idx}">
          <strong>${escapeHtml(m.name)}</strong>
          <small>${escapeHtml(m.venueLabel || '')} ・ ${cnt}${g1Cnt > 0 ? ` ・ ${g1Cnt}場G1` : ''}</small>
        </button>
      `;
    }).join('');

    list.querySelectorAll('[data-midx]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedMeetingIdx = Number(btn.dataset.midx);
        renderMeetingSidebar();
        renderMeetingEditor();
      });
    });
  }

  function renderMeetingEditor() {
    const m = state.meetings[state.selectedMeetingIdx];
    if (!m) return;

    $('meeting-editor-title').textContent = `編輯賽事日：${m.name}`;
    $('m-edit-id').value = m.id || '';
    $('m-edit-name').value = m.name || '';
    $('m-edit-venueLabel').value = m.venueLabel || '';
    $('m-edit-desc').value = m.desc || '';

    let typeVal = 'day';
    if (m.isRandom) {
      typeVal = m.randomType === 'happyvalley' ? 'random_hv' : 'random_st';
    } else if (m.isNight) {
      typeVal = 'night';
    }
    $('m-edit-type').value = typeVal;

    const isRand = Boolean(m.isRandom);
    $('meeting-races-section').classList.toggle('hidden', isRand);
    $('meeting-random-notice').classList.toggle('hidden', !isRand);

    if (!isRand) {
      if (!Array.isArray(m.races)) m.races = [];
      $('m-race-count').textContent = m.races.length;
      const venueOpts = (HKData.VENUES || []).map(v => `<option value="${v.id}">${escapeHtml(v.shortName)}</option>`).join('');
      const clsOpts = CLASS_PRESETS.map(c => `<option value="${c.tag}">${c.tag}・${c.cls}</option>`).join('');

      const tbody = $('m-races-tbody');
      tbody.innerHTML = m.races.map((r, rIdx) => `
        <tr data-ridx="${rIdx}">
          <td><strong>R${rIdx + 1}</strong></td>
          <td><input type="text" data-rf="postTime" value="${escapeHtml(r.postTime || '13:00')}" /></td>
          <td><input type="text" data-rf="name" value="${escapeHtml(r.name || '')}" /></td>
          <td><select data-rf="venueId">${venueOpts}</select></td>
          <td><input type="number" data-rf="distance" step="50" min="1000" max="2400" value="${Number(r.distance) || 1200}" /></td>
          <td><select data-rf="tag">${clsOpts}</select></td>
          <td>
            <div class="rating-pair">
              <input type="number" data-rf="minRating" value="${Number(r.minRating) || 40}" />
              <span>-</span>
              <input type="number" data-rf="maxRating" value="${Number(r.maxRating) || 60}" />
            </div>
          </td>
          <td><input type="number" data-rf="prize" step="10000" value="${Number(r.prize) || 1170000}" /></td>
          <td><button type="button" class="btn-del-row" data-del-race="${rIdx}">✕</button></td>
        </tr>
      `).join('');

      // 設定 select 當前值並綁定即時更新
      tbody.querySelectorAll('tr[data-ridx]').forEach(tr => {
        const rIdx = Number(tr.dataset.ridx);
        const r = m.races[rIdx];
        const vSel = tr.querySelector('[data-rf="venueId"]');
        const tSel = tr.querySelector('[data-rf="tag"]');
        if (vSel) vSel.value = r.venueId || 'st_turf';
        if (tSel) tSel.value = r.tag || 'C4';

        tr.querySelectorAll('[data-rf]').forEach(inp => {
          inp.addEventListener('change', () => {
            const f = inp.dataset.rf;
            if (f === 'distance' || f === 'minRating' || f === 'maxRating' || f === 'prize') {
              r[f] = Math.max(0, Number(inp.value) || 0);
            } else if (f === 'tag') {
              const preset = CLASS_PRESETS.find(c => c.tag === inp.value);
              r.tag = inp.value;
              if (preset) {
                r.cls = preset.cls;
                r.minRating = preset.minRating;
                r.maxRating = preset.maxRating;
                r.prize = preset.prize;
                tr.querySelector('[data-rf="minRating"]').value = r.minRating;
                tr.querySelector('[data-rf="maxRating"]').value = r.maxRating;
                tr.querySelector('[data-rf="prize"]').value = r.prize;
              }
              renderMeetingSidebar();
            } else {
              r[f] = inp.value.trim();
            }
          });
        });

        const delBtn = tr.querySelector('[data-del-race]');
        if (delBtn) {
          delBtn.addEventListener('click', () => {
            if (m.races.length <= 1) {
              showToast('⚠️ 每個固定賽事日最少需保留 1 場賽事！', true);
              return;
            }
            m.races.splice(rIdx, 1);
            renderMeetingEditor();
            renderMeetingSidebar();
          });
        }
      });
    }
  }

  function bindMeetingEvents() {
    $('m-edit-id').addEventListener('input', (e) => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (m) m.id = e.target.value.trim();
    });
    $('m-edit-name').addEventListener('input', (e) => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (m) {
        m.name = e.target.value;
        $('meeting-editor-title').textContent = `編輯賽事日：${m.name}`;
        renderMeetingSidebar();
      }
    });
    $('m-edit-venueLabel').addEventListener('input', (e) => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (m) { m.venueLabel = e.target.value; renderMeetingSidebar(); }
    });
    $('m-edit-desc').addEventListener('input', (e) => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (m) m.desc = e.target.value;
    });
    $('m-edit-type').addEventListener('change', (e) => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (!m) return;
      const v = e.target.value;
      if (v === 'random_st') {
        m.isRandom = true; m.isNight = false; m.randomType = 'shatin';
      } else if (v === 'random_hv') {
        m.isRandom = true; m.isNight = true; m.randomType = 'happyvalley';
      } else if (v === 'night') {
        m.isRandom = false; m.isNight = true; delete m.randomType;
        if (!Array.isArray(m.races) || m.races.length === 0) {
          m.races = [{ postTime: '19:15', venueId: 'hv_turf', distance: 1200, cls: '第四班', tag: 'C4', minRating: 40, maxRating: 60, prize: 1170000, name: '銅鑼灣讓賽' }];
        }
      } else {
        m.isRandom = false; m.isNight = false; delete m.randomType;
        if (!Array.isArray(m.races) || m.races.length === 0) {
          m.races = [{ postTime: '13:00', venueId: 'st_turf', distance: 1600, cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 134, prize: 26000000, name: '香江國際錦標' }];
        }
      }
      renderMeetingEditor();
      renderMeetingSidebar();
    });

    $('btn-add-meeting').addEventListener('click', () => {
      const uid = 'custom_' + Date.now().toString(36).slice(-4);
      state.meetings.push({
        id: uid,
        name: '自訂香江大賽日',
        venueLabel: '沙田日賽',
        isNight: false,
        desc: '由後台管理員自訂編排的精選賽事日。',
        races: [
          { postTime: '13:00', venueId: 'st_turf', distance: 1200, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000,  name: '自訂短途讓賽' },
          { postTime: '13:35', venueId: 'st_turf', distance: 1600, cls: '第一班',     tag: 'C1', minRating: 85,  maxRating: 110, prize: 3720000,  name: '自訂一哩盃' },
          { postTime: '14:15', venueId: 'st_turf', distance: 2000, cls: '國際一級賽', tag: 'G1', minRating: 110, maxRating: 134, prize: 36000000, name: '自訂國際一級賽' }
        ]
      });
      state.selectedMeetingIdx = state.meetings.length - 1;
      renderMeetingSidebar();
      renderMeetingEditor();
      showToast('➕ 已新增自訂賽事日，編輯完成後請按「儲存賽事日設定」');
    });

    $('btn-add-race-row').addEventListener('click', () => {
      const m = state.meetings[state.selectedMeetingIdx];
      if (!m || m.isRandom) return;
      if (!Array.isArray(m.races)) m.races = [];
      const nextNum = m.races.length + 1;
      m.races.push({
        postTime: m.isNight ? `2${Math.min(3, Math.floor(nextNum / 2))}:15` : `${Math.min(18, 12 + Math.floor(nextNum / 2))}:30`,
        venueId: m.isNight ? 'hv_turf' : 'st_turf',
        distance: 1600,
        cls: '第二班',
        tag: 'C2',
        minRating: 75,
        maxRating: 95,
        prize: 2840000,
        name: `新增第${nextNum}場賽事`
      });
      renderMeetingEditor();
      renderMeetingSidebar();
    });

    $('btn-delete-meeting').addEventListener('click', () => {
      if (state.meetings.length <= 1) {
        showToast('⚠️ 系統最少需保留 1 個賽事日範本！', true);
        return;
      }
      const m = state.meetings[state.selectedMeetingIdx];
      if (!confirm(`確定刪除賽事日「${m.name}」？`)) return;
      state.meetings.splice(state.selectedMeetingIdx, 1);
      state.selectedMeetingIdx = Math.max(0, state.selectedMeetingIdx - 1);
      renderMeetingSidebar();
      renderMeetingEditor();
      showToast('🗑️ 已移除該賽事日（記得按「儲存賽事日設定」生效）');
    });

    $('btn-save-meetings').addEventListener('click', () => {
      const ids = new Set();
      for (const m of state.meetings) {
        if (!m.id || !m.name) {
          showToast('⚠️ 所有賽事日都必須填寫 ID 與名稱！', true);
          return;
        }
        if (ids.has(m.id)) {
          showToast(`⚠️ 發現重複賽事日 ID：「${m.id}」，請修改後再儲存！`, true);
          return;
        }
        ids.add(m.id);
      }
      HKData.saveAdminConfig({ meetingTemplates: state.meetings });
      showToast('✅ 賽事日設定已儲存！返回遊戲並點選賽馬日即刻生效！');
    });
  }

  // ==================== 1B. 國際外隊馬匹庫管理 ====================
  function renderOverseasTable() {
    const q = ($('ov-filter-q').value || '').trim().toLowerCase();
    const ccF = $('ov-filter-cc').value || '';
    const distF = $('ov-filter-dist').value || '';

    const countries = HKData.OVERSEAS_COUNTRIES || {};
    const ccOpts = Object.keys(countries).map(cc => `<option value="${cc}">${countries[cc].flag} ${countries[cc].name}</option>`).join('');

    const rows = [];
    state.overseas.forEach((item, idx) => {
      if (ccF && item.cc !== ccF) return;
      if (distF && (!Array.isArray(item.dist) || !item.dist.includes(distF))) return;
      if (q) {
        const hay = `${item.name} ${item.trainer} ${item.jockeyName} ${item.cc}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      rows.push({ item, idx });
    });

    $('ov-filter-count').textContent = `顯示 ${rows.length} / ${state.overseas.length} 匹`;
    const tbody = $('ov-tbody');
    tbody.innerHTML = rows.map(({ item, idx }, viewIdx) => {
      const has = (d) => Array.isArray(item.dist) && item.dist.includes(d) ? 'checked' : '';
      return `
        <tr data-oidx="${idx}">
          <td>${viewIdx + 1}</td>
          <td><input type="text" data-of="name" value="${escapeHtml(item.name)}" maxlength="12" /></td>
          <td><select data-of="cc">${ccOpts}</select></td>
          <td><input type="text" data-of="trainer" value="${escapeHtml(item.trainer)}" maxlength="12" /></td>
          <td><input type="text" data-of="jockeyName" list="ov-jockey-datalist" value="${escapeHtml(item.jockeyName)}" maxlength="12" /></td>
          <td>
            <div class="dist-checks">
              <label><input type="checkbox" data-odist="sprint" ${has('sprint')} />短途</label>
              <label><input type="checkbox" data-odist="mile" ${has('mile')} />一哩</label>
              <label><input type="checkbox" data-odist="middle" ${has('middle')} />中距</label>
              <label><input type="checkbox" data-odist="stay" ${has('stay')} />長途</label>
            </div>
          </td>
          <td><button type="button" class="btn-del-row" data-del-ov="${idx}">✕</button></td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr[data-oidx]').forEach(tr => {
      const idx = Number(tr.dataset.oidx);
      const item = state.overseas[idx];
      const ccSel = tr.querySelector('[data-of="cc"]');
      if (ccSel) ccSel.value = item.cc || 'JPN';

      tr.querySelectorAll('[data-of]').forEach(el => {
        el.addEventListener('change', () => {
          item[el.dataset.of] = el.value.trim();
        });
      });
      tr.querySelectorAll('[data-odist]').forEach(chk => {
        chk.addEventListener('change', () => {
          const checked = Array.from(tr.querySelectorAll('[data-odist]:checked')).map(x => x.dataset.odist);
          item.dist = checked.length > 0 ? checked : ['mile'];
        });
      });
      tr.querySelector('[data-del-ov]').addEventListener('click', () => {
        state.overseas.splice(idx, 1);
        updateCounts();
        renderOverseasTable();
      });
    });
  }

  function bindOverseasEvents() {
    $('ov-filter-q').addEventListener('input', renderOverseasTable);
    $('ov-filter-cc').addEventListener('change', renderOverseasTable);
    $('ov-filter-dist').addEventListener('change', renderOverseasTable);

    $('btn-add-overseas').addEventListener('click', () => {
      const name = ($('ov-add-name').value || '').trim();
      const cc = $('ov-add-cc').value || 'JPN';
      const trainer = ($('ov-add-trainer').value || '').trim() || '海外名宿';
      const jockeyName = ($('ov-add-jockey').value || '').trim() || '李慕華';
      const dist = Array.from($('ov-add-dists').querySelectorAll('input:checked')).map(x => x.value);
      if (!name) {
        showToast('⚠️ 請輸入新外隊馬名！', true);
        return;
      }
      if (state.overseas.some(x => x.name === name)) {
        showToast(`⚠️ 外隊庫已存在「${name}」！`, true);
        return;
      }
      state.overseas.unshift({
        name,
        cc,
        trainer,
        jockeyName,
        dist: dist.length > 0 ? dist : ['mile', 'middle']
      });
      $('ov-add-name').value = '';
      $('ov-add-trainer').value = '';
      updateCounts();
      renderOverseasTable();
      showToast(`➕ 已加入外隊馬「${name}」，記得按「儲存外隊馬匹庫」！`);
    });

    $('btn-save-overseas').addEventListener('click', () => {
      const clean = state.overseas.filter(x => x && x.name);
      if (clean.length === 0) {
        showToast('⚠️ 外隊馬匹庫不可為空！', true);
        return;
      }
      HKData.saveAdminConfig({ overseasRaiders: clean });
      showToast(`✅ 已儲存 ${clean.length} 匹國際外隊馬匹至遊戲！`);
    });

    $('btn-reset-overseas').addEventListener('click', () => {
      if (!confirm('確定還原為預設 82 匹國際外隊馬匹？')) return;
      HKData.resetAdminConfig('overseas');
      syncFromHKData();
      renderOverseasTable();
      showToast('✅ 已還原預設外隊馬匹庫！');
    });
  }

  // ==================== 1C. 本地香港馬匹庫管理 ====================
  function renderLocalHorsesGrid() {
    const q = ($('local-filter-q').value || '').trim().toLowerCase();
    const grid = $('local-horses-grid');
    const items = state.localHorses
      .map((name, idx) => ({ name, idx }))
      .filter(x => !q || x.name.toLowerCase().includes(q));

    grid.innerHTML = items.map(({ name, idx }) => `
      <div class="local-horse-chip" data-lidx="${idx}">
        <span class="muted" style="font-family:monospace;min-width:22px">${idx + 1}.</span>
        <input type="text" value="${escapeHtml(name)}" maxlength="12" />
        <button type="button" class="btn-del-row" data-del-local="${idx}" title="移除">✕</button>
      </div>
    `).join('');

    grid.querySelectorAll('.local-horse-chip').forEach(chip => {
      const idx = Number(chip.dataset.lidx);
      const inp = chip.querySelector('input');
      inp.addEventListener('change', () => {
        const val = inp.value.trim();
        if (val) state.localHorses[idx] = val;
        else inp.value = state.localHorses[idx];
      });
      chip.querySelector('[data-del-local]').addEventListener('click', () => {
        if (state.localHorses.length <= 12) {
          showToast('⚠️ 本地馬匹庫最少需保留 12 匹以供每場排位！', true);
          return;
        }
        state.localHorses.splice(idx, 1);
        updateCounts();
        renderLocalHorsesGrid();
      });
    });
  }

  function bindLocalHorsesEvents() {
    $('local-filter-q').addEventListener('input', renderLocalHorsesGrid);
    $('btn-add-local').addEventListener('click', () => {
      const name = ($('local-add-name').value || '').trim();
      if (!name) {
        showToast('⚠️ 請輸入新本地馬名！', true);
        return;
      }
      if (state.localHorses.includes(name)) {
        showToast(`⚠️ 本地馬匹庫已存在「${name}」！`, true);
        return;
      }
      state.localHorses.unshift(name);
      $('local-add-name').value = '';
      updateCounts();
      renderLocalHorsesGrid();
      showToast(`➕ 已加入本地馬「${name}」，記得按「儲存本地馬匹庫」！`);
    });

    $('btn-save-local').addEventListener('click', () => {
      const clean = Array.from(new Set(state.localHorses.map(n => n.trim()).filter(Boolean)));
      if (clean.length < 12) {
        showToast('⚠️ 本地馬匹庫最少需要 12 匹不同馬名！', true);
        return;
      }
      state.localHorses = clean;
      HKData.saveAdminConfig({ horseNames: clean });
      updateCounts();
      renderLocalHorsesGrid();
      showToast(`✅ 已儲存 ${clean.length} 匹本地香港馬匹！`);
    });

    $('btn-reset-local').addEventListener('click', () => {
      if (!confirm('確定還原為系統預設本地馬匹庫？')) return;
      HKData.resetAdminConfig('localHorses');
      syncFromHKData();
      renderLocalHorsesGrid();
      showToast('✅ 已還原預設本地馬匹庫！');
    });
  }

  // ==================== 1D. 當前進行中賽日出賽馬匹即時編輯 ====================
  function loadLiveSessionEditor() {
    try {
      const raw = localStorage.getItem(SESSION_SAVE_KEY);
      state.liveSession = raw ? JSON.parse(raw) : null;
    } catch (_) {
      state.liveSession = null;
    }

    const hasSession = Boolean(state.liveSession && state.liveSession.meeting && Array.isArray(state.liveSession.meeting.races) && state.liveSession.meeting.races.length > 0);
    $('live-empty-msg').classList.toggle('hidden', hasSession);
    $('live-editor-body').classList.toggle('hidden', !hasSession);
    if (!hasSession) return;

    const meeting = state.liveSession.meeting;
    $('live-meeting-title').textContent = `${meeting.name}（${meeting.venueLabel || ''}）`;
    $('live-meeting-sub').textContent = ` ・ 當前進度：第 ${(state.liveSession.currentRaceIdx || 0) + 1} / ${meeting.races.length} 場`;

    const sel = $('live-race-select');
    sel.innerHTML = meeting.races.map((r, idx) => {
      const stTxt = r.status === 'finished' ? '✅已完賽' : (idx === state.liveSession.currentRaceIdx ? '🔴本場' : '⏳未開跑');
      return `<option value="${idx}">第${r.raceNumber}場 ${escapeHtml(r.name)} (${r.distance}m・${r.classTag}) [${stTxt}]</option>`;
    }).join('');
    state.liveRaceIdx = Math.min(state.liveRaceIdx, meeting.races.length - 1);
    sel.value = String(state.liveRaceIdx);
    renderLiveRaceHorses();
  }

  function renderLiveRaceHorses() {
    if (!state.liveSession || !state.liveSession.meeting) return;
    const race = state.liveSession.meeting.races[state.liveRaceIdx];
    if (!race) return;

    $('live-r-name').value = race.name || '';
    $('live-r-dist').value = race.distance || 1200;
    $('live-r-prize').value = race.prize || 1170000;

    const surf = (race.venue && race.venue.surface) || 'turf';
    const goingList = (HKData.GOINGS && HKData.GOINGS[surf]) || HKData.GOINGS.turf;
    const gSel = $('live-r-going');
    gSel.innerHTML = goingList.map(g => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join('');
    gSel.value = (race.going && race.going.id) || goingList[0].id;

    const styleOpts = (HKData.RUNNING_STYLES || []).map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    const paddockOpts = (HKData.PADDOCK_NOTES || []).map((p, idx) => `<option value="${idx}">${escapeHtml(p.badge)}</option>`).join('');

    const tbody = $('live-horses-tbody');
    tbody.innerHTML = (race.horses || []).map((h, hIdx) => {
      const ovVal = !h.isOverseas ? 'local' : (h.overseasAdapt || 'normal');
      return `
        <tr data-hidx="${hIdx}">
          <td><strong>#${h.number}</strong></td>
          <td><input type="text" data-hf="name" value="${escapeHtml(h.name)}" /></td>
          <td><input type="number" data-hf="draw" min="1" max="14" value="${h.draw}" /></td>
          <td><input type="number" data-hf="rating" min="15" max="145" value="${h.rating}" /></td>
          <td><input type="number" data-hf="weight" min="110" max="140" value="${h.weight}" /></td>
          <td><select data-hf="style">${styleOpts}</select></td>
          <td><select data-hf="paddock">${paddockOpts}</select></td>
          <td><input type="number" data-hf="speed" min="40" max="99" value="${h.stats.speed}" /></td>
          <td><input type="number" data-hf="stamina" min="40" max="99" value="${h.stats.stamina}" /></td>
          <td><input type="number" data-hf="accel" min="40" max="99" value="${h.stats.accel}" /></td>
          <td><input type="number" data-hf="gate" min="40" max="99" value="${h.stats.gate}" /></td>
          <td><input type="number" data-hf="winOdds" step="0.1" min="1.1" max="99" value="${h.winOdds}" /></td>
          <td>
            <select data-hf="overseasMode">
              <option value="local">🇭🇰 本地馬</option>
              <option value="assassin">🌍 外隊・🔥刺客黑馬</option>
              <option value="normal">🌍 外隊・✈️遠征穩健</option>
              <option value="tourist">🌍 外隊・🧳水土不服</option>
            </select>
          </td>
          <td><input type="number" data-hf="overseasBuyoutCost" step="1000" min="0" value="${h.overseasBuyoutCost || 0}" ${h.isOverseas ? '' : 'disabled'} /></td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr[data-hidx]').forEach(tr => {
      const hIdx = Number(tr.dataset.hidx);
      const h = race.horses[hIdx];
      tr.querySelector('[data-hf="style"]').value = (h.style && h.style.id) || 'stalker';
      const pIdx = (HKData.PADDOCK_NOTES || []).findIndex(p => p.badge === (h.paddock && h.paddock.badge));
      tr.querySelector('[data-hf="paddock"]').value = String(pIdx >= 0 ? pIdx : 3);
      tr.querySelector('[data-hf="overseasMode"]').value = !h.isOverseas ? 'local' : (h.overseasAdapt || 'normal');

      tr.querySelectorAll('[data-hf]').forEach(el => {
        el.addEventListener('change', () => {
          const f = el.dataset.hf;
          if (f === 'name') {
            h.name = el.value.trim() || h.name;
          } else if (['draw', 'rating', 'weight'].includes(f)) {
            h[f] = Math.round(Number(el.value) || h[f]);
          } else if (['speed', 'stamina', 'accel', 'gate'].includes(f)) {
            h.stats[f] = Math.max(40, Math.min(99, Math.round(Number(el.value) || 75)));
          } else if (f === 'winOdds') {
            const o = Math.max(1.1, Math.min(99, Number(el.value) || 5.0));
            h.winOdds = HKData.formatHKOdds(o);
            h.placeOdds = HKData.formatHKOdds(Math.max(1.1, Math.min(28, 1.05 + (h.winOdds - 1) / 3.4)));
          } else if (f === 'style') {
            const st = HKData.RUNNING_STYLES.find(s => s.id === el.value);
            if (st) h.style = { ...st };
          } else if (f === 'paddock') {
            const pd = HKData.PADDOCK_NOTES[Number(el.value)];
            if (pd) h.paddock = { ...pd };
          } else if (f === 'overseasMode') {
            const buyInp = tr.querySelector('[data-hf="overseasBuyoutCost"]');
            if (el.value === 'local') {
              h.isOverseas = false;
              h.overseasCountry = null;
              h.overseasAdapt = null;
              h.overseasFit = 1.0;
              h.overseasStamMult = 1.0;
              h.overseasAdaptLabel = null;
              h.overseasBuyoutCost = 0;
              if (buyInp) { buyInp.value = '0'; buyInp.disabled = true; }
            } else {
              const meta = ADAPT_META[el.value] || ADAPT_META.normal;
              h.isOverseas = true;
              if (!h.overseasCountry) h.overseasCountry = { ...HKData.OVERSEAS_COUNTRIES.JPN };
              h.overseasAdapt = el.value;
              h.overseasFit = meta.fit;
              h.overseasStamMult = meta.stamMult;
              h.overseasAdaptLabel = meta.label;
              h.overseasBuyoutCost = h.overseasBuyoutCost || 24000;
              if (buyInp) { buyInp.value = String(h.overseasBuyoutCost); buyInp.disabled = false; }
            }
          } else if (f === 'overseasBuyoutCost') {
            h.overseasBuyoutCost = Math.max(0, Math.round(Number(el.value) || 0));
          }
        });
      });
    });
  }

  function bindLiveSessionEvents() {
    $('live-race-select').addEventListener('change', (e) => {
      state.liveRaceIdx = Number(e.target.value) || 0;
      renderLiveRaceHorses();
    });
    $('live-r-name').addEventListener('change', (e) => {
      const r = state.liveSession && state.liveSession.meeting.races[state.liveRaceIdx];
      if (r) r.name = e.target.value.trim() || r.name;
    });
    $('live-r-dist').addEventListener('change', (e) => {
      const r = state.liveSession && state.liveSession.meeting.races[state.liveRaceIdx];
      if (r) r.distance = Math.max(1000, Math.min(2400, Number(e.target.value) || 1200));
    });
    $('live-r-prize').addEventListener('change', (e) => {
      const r = state.liveSession && state.liveSession.meeting.races[state.liveRaceIdx];
      if (r) r.prize = Math.max(100000, Number(e.target.value) || 1170000);
    });
    $('live-r-going').addEventListener('change', (e) => {
      const r = state.liveSession && state.liveSession.meeting.races[state.liveRaceIdx];
      if (!r) return;
      const surf = (r.venue && r.venue.surface) || 'turf';
      const g = (HKData.GOINGS[surf] || HKData.GOINGS.turf).find(x => x.id === e.target.value);
      if (g) r.going = { ...g };
    });

    $('btn-reload-live').addEventListener('click', () => {
      loadLiveSessionEditor();
      showToast('🔄 已重新讀取目前進行中賽日！');
    });

    $('btn-save-live').addEventListener('click', () => {
      if (!state.liveSession || !state.liveSession.meeting) return;
      const race = state.liveSession.meeting.races[state.liveRaceIdx];
      if (race && Array.isArray(race.horses) && race.horses.length > 0) {
        const minOdds = Math.min(...race.horses.map(h => h.winOdds));
        race.horses.forEach(h => { h.isFavourite = h.winOdds === minOdds; });
        race.tipsterPicks = [...race.horses].sort((a, b) => a.winOdds - b.winOdds).slice(0, 4).map(h => h.number);
      }
      state.liveSession.savedAt = Date.now();
      localStorage.setItem(SESSION_SAVE_KEY, JSON.stringify(state.liveSession));
      showToast('✅ 已套用至進行中賽事！返回或重新整理遊戲主頁即見最新馬匹與參數！');
    });
  }

  // ==================== 功能 2：匯入與修改遊玩記錄 ====================
  function normalizeProfileObj(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return {
      balance: Math.max(0, Math.round(Number(p.balance) || 0)),
      raceNumber: Math.max(1, Math.round(Number(p.raceNumber) || 1)),
      jockeyRides: Math.max(0, Math.round(Number(p.jockeyRides) || 0)),
      jockeyWins: Math.max(0, Math.round(Number(p.jockeyWins) || 0)),
      jockeyPlaces: Math.max(0, Math.round(Number(p.jockeyPlaces) || 0)),
      jockeyEarnings: Math.max(0, Math.round(Number(p.jockeyEarnings) || 0)),
      betTotalStake: Math.max(0, Math.round(Number(p.betTotalStake) || 0)),
      betTotalReturn: Math.max(0, Math.round(Number(p.betTotalReturn) || 0)),
      history: Array.isArray(p.history) ? p.history.map(item => ({
        mode: item.mode === 'jockey' ? 'jockey' : 'betting',
        raceLabel: String(item.raceLabel || ''),
        detail: String(item.detail || ''),
        net: Math.round(Number(item.net) || 0)
      })) : []
    };
  }

  function openSaveRecordEditor(pkg, sourceLabel) {
    state.loadedSavePkg = {
      type: 'hk_racing_save',
      version: 2,
      exportedAt: pkg.exportedAt || new Date().toISOString(),
      profile: normalizeProfileObj(pkg.profile || pkg),
      session: pkg.session ? JSON.parse(JSON.stringify(pkg.session)) : null
    };
    state.loadedSaveSource = sourceLabel;
    state.loadedReplayPkg = null;

    $('replay-record-editor').classList.add('hidden');
    $('save-record-editor').classList.remove('hidden');
    $('save-source-label').textContent = `來源：${sourceLabel}`;

    const p = state.loadedSavePkg.profile;
    $('rec-balance').value = p.balance;
    $('rec-raceNumber').value = p.raceNumber;
    $('rec-jockeyWins').value = p.jockeyWins;
    $('rec-jockeyRides').value = p.jockeyRides;
    $('rec-jockeyPlaces').value = p.jockeyPlaces;
    $('rec-jockeyEarnings').value = p.jockeyEarnings;
    $('rec-betTotalStake').value = p.betTotalStake;
    $('rec-betTotalReturn').value = p.betTotalReturn;

    const sess = state.loadedSavePkg.session;
    const hasSess = Boolean(sess && sess.meeting && Array.isArray(sess.meeting.races));
    $('rec-session-box').classList.toggle('hidden', !hasSess);
    if (hasSess) {
      $('rec-sess-mode').value = sess.mode === 'jockey' ? 'jockey' : 'betting';
      $('rec-sess-meetingName').value = sess.meeting.name || sess.meetingTemplateId || '';
      const rSel = $('rec-sess-raceIdx');
      rSel.innerHTML = sess.meeting.races.map((r, idx) =>
        `<option value="${idx}">第 ${r.raceNumber} 場「${escapeHtml(r.name)}」(${r.classTag})</option>`
      ).join('');
      rSel.value = String(Math.max(0, Math.min(sess.meeting.races.length - 1, Number(sess.currentRaceIdx) || 0)));
      const tCnt = Array.isArray(sess.tickets) ? sess.tickets.length : 0;
      const aCnt = Array.isArray(sess.allUpTickets) ? sess.allUpTickets.length : 0;
      $('rec-sess-tickets-info').textContent = `單場 ${tCnt} 注 / 過關 ${aCnt} 張`;
    }

    renderSaveHistoryTable();
  }

  function renderSaveHistoryTable() {
    if (!state.loadedSavePkg) return;
    const hist = state.loadedSavePkg.profile.history;
    $('rec-history-count').textContent = hist.length;
    const tbody = $('rec-history-tbody');
    if (hist.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:16px">暫無歷史戰績紀錄（可按右上角「➕ 新增紀錄」）</td></tr>`;
      return;
    }
    tbody.innerHTML = hist.map((item, idx) => `
      <tr data-hist-idx="${idx}">
        <td>${idx + 1}</td>
        <td>
          <select data-hf="mode">
            <option value="betting" ${item.mode === 'betting' ? 'selected' : ''}>🎫 投注</option>
            <option value="jockey" ${item.mode === 'jockey' ? 'selected' : ''}>🏇 騎師</option>
          </select>
        </td>
        <td><input type="text" data-hf="raceLabel" value="${escapeHtml(item.raceLabel)}" /></td>
        <td><input type="text" data-hf="detail" value="${escapeHtml(item.detail)}" /></td>
        <td><input type="number" data-hf="net" value="${item.net}" /></td>
        <td><button type="button" class="btn-del-row" data-del-hist="${idx}">✕</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('tr[data-hist-idx]').forEach(tr => {
      const idx = Number(tr.dataset.histIdx);
      const item = hist[idx];
      tr.querySelectorAll('[data-hf]').forEach(el => {
        el.addEventListener('change', () => {
          const f = el.dataset.hf;
          if (f === 'net') item.net = Math.round(Number(el.value) || 0);
          else item[f] = el.value;
        });
      });
      tr.querySelector('[data-del-hist]').addEventListener('click', () => {
        hist.splice(idx, 1);
        renderSaveHistoryTable();
      });
    });
  }

  function collectSaveRecordEdits() {
    if (!state.loadedSavePkg) return null;
    const p = state.loadedSavePkg.profile;
    p.balance = Math.max(0, Math.round(Number($('rec-balance').value) || 0));
    p.raceNumber = Math.max(1, Math.round(Number($('rec-raceNumber').value) || 1));
    p.jockeyWins = Math.max(0, Math.round(Number($('rec-jockeyWins').value) || 0));
    p.jockeyRides = Math.max(0, Math.round(Number($('rec-jockeyRides').value) || 0));
    p.jockeyPlaces = Math.max(0, Math.round(Number($('rec-jockeyPlaces').value) || 0));
    p.jockeyEarnings = Math.max(0, Math.round(Number($('rec-jockeyEarnings').value) || 0));
    p.betTotalStake = Math.max(0, Math.round(Number($('rec-betTotalStake').value) || 0));
    p.betTotalReturn = Math.max(0, Math.round(Number($('rec-betTotalReturn').value) || 0));

    if (state.loadedSavePkg.session && state.loadedSavePkg.session.meeting) {
      state.loadedSavePkg.session.mode = $('rec-sess-mode').value === 'jockey' ? 'jockey' : 'betting';
      state.loadedSavePkg.session.currentRaceIdx = Number($('rec-sess-raceIdx').value) || 0;
      state.loadedSavePkg.session.savedAt = Date.now();
    }
    state.loadedSavePkg.exportedAt = new Date().toISOString();
    return state.loadedSavePkg;
  }

  function openReplayRecordEditor(pkg, sourceLabel) {
    state.loadedReplayPkg = JSON.parse(JSON.stringify(pkg));
    state.loadedReplaySource = sourceLabel;
    state.loadedSavePkg = null;

    $('save-record-editor').classList.add('hidden');
    $('replay-record-editor').classList.remove('hidden');
    $('replay-source-label').textContent = `來源：${sourceLabel}`;

    const rd = state.loadedReplayPkg.replayData || state.loadedReplayPkg;
    const race = rd.race || {};
    $('rep-meetingName').value = state.loadedReplayPkg.meetingName || '';
    $('rep-raceNumber').value = race.raceNumber || 1;
    $('rep-raceName').value = race.name || '';
    $('rep-distance').value = race.distance || 1200;

    const results = Array.isArray(state.loadedReplayPkg.results) ? state.loadedReplayPkg.results : [];
    const tbody = $('rep-results-tbody');
    if (results.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:14px">此回放檔未含名次摘要表（仍可修改上方賽事標題與資訊並匯出）</td></tr>`;
    } else {
      tbody.innerHTML = results.map((r, idx) => `
        <tr data-rep-idx="${idx}">
          <td><strong>#${r.rank || (idx + 1)}</strong></td>
          <td>${r.number || (r.horse && r.horse.number) || '-'}</td>
          <td><input type="text" data-rpf="name" value="${escapeHtml(r.name || (r.horse && r.horse.name) || '')}" /></td>
          <td><input type="text" data-rpf="jockeyName" value="${escapeHtml(r.jockeyName || '')}" /></td>
          <td><input type="text" data-rpf="timeStr" value="${escapeHtml(r.timeStr || '')}" /></td>
          <td><input type="text" data-rpf="marginStr" value="${escapeHtml(r.marginStr || '-')}" /></td>
        </tr>
      `).join('');

      tbody.querySelectorAll('tr[data-rep-idx]').forEach(tr => {
        const idx = Number(tr.dataset.repIdx);
        const row = results[idx];
        tr.querySelectorAll('[data-rpf]').forEach(el => {
          el.addEventListener('change', () => {
            const f = el.dataset.rpf;
            row[f] = el.value.trim();
            // 同步更新 replayData.race.horses 內的馬名
            if (f === 'name' && rd.race && Array.isArray(rd.race.horses)) {
              const h = rd.race.horses.find(x => x.number === (row.number || (row.horse && row.horse.number)));
              if (h) h.name = row.name;
            }
          });
        });
      });
    }
  }

  async function handleImportedRecordFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && (parsed.type === 'hk_racing_replay' || (parsed.replayData && Array.isArray(parsed.replayData.frames)))) {
        openReplayRecordEditor(parsed, file.name);
        showToast(`✅ 已匯入賽事回放記錄「${file.name}」！`);
      } else if (parsed && (parsed.profile || typeof parsed.balance === 'number')) {
        openSaveRecordEditor(parsed, file.name);
        showToast(`✅ 已匯入遊玩存檔記錄「${file.name}」！`);
      } else {
        showToast('❌ 檔案格式不符！請匯入 .hksave.json 或 .hkrace.json 記錄檔。', true);
      }
    } catch (err) {
      showToast(`❌ 無法解析檔案：${err && err.message ? err.message : 'JSON 格式錯誤'}`, true);
    }
  }

  function bindRecordEvents() {
    const fileInput = $('record-file-input');
    const dropzone = $('record-dropzone');

    $('btn-pick-record-file').addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) handleImportedRecordFile(f);
    });

    ['dragenter', 'dragover'].forEach(ev => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(ev => {
      dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
      });
    });
    dropzone.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleImportedRecordFile(f);
    });

    $('btn-load-browser-save').addEventListener('click', () => {
      let profile = null;
      let session = null;
      try {
        const rawP = localStorage.getItem(SAVE_KEY);
        if (rawP) profile = JSON.parse(rawP);
      } catch (_) {}
      try {
        const rawS = localStorage.getItem(SESSION_SAVE_KEY);
        if (rawS) session = JSON.parse(rawS);
      } catch (_) {}

      if (!profile && !session) {
        profile = { balance: 10000, raceNumber: 1, jockeyRides: 0, jockeyWins: 0, jockeyPlaces: 0, jockeyEarnings: 0, betTotalStake: 0, betTotalReturn: 0, history: [] };
      }
      openSaveRecordEditor({ profile, session }, '本機瀏覽器即時遊玩記錄');
      showToast('📥 已載入目前瀏覽器本機遊玩記錄！');
    });

    $('btn-clear-sess-tickets').addEventListener('click', () => {
      if (!state.loadedSavePkg || !state.loadedSavePkg.session) return;
      state.loadedSavePkg.session.tickets = [];
      state.loadedSavePkg.session.allUpTickets = [];
      state.loadedSavePkg.session.allUpDraftLegs = [];
      $('rec-sess-tickets-info').textContent = '單場 0 注 / 過關 0 張';
      showToast('🧹 已清空存檔內的未結算注單與過關單');
    });

    $('btn-add-history-row').addEventListener('click', () => {
      if (!state.loadedSavePkg) return;
      state.loadedSavePkg.profile.history.unshift({
        mode: 'jockey',
        raceLabel: '第1場 沙田草地 1600m',
        detail: '管理員手動新增戰績紀錄',
        net: 10000
      });
      renderSaveHistoryTable();
    });

    $('btn-clear-history').addEventListener('click', () => {
      if (!state.loadedSavePkg) return;
      if (!confirm('確定清空此存檔的全部歷史戰績紀錄？')) return;
      state.loadedSavePkg.profile.history = [];
      renderSaveHistoryTable();
    });

    $('btn-apply-save-browser').addEventListener('click', () => {
      const pkg = collectSaveRecordEdits();
      if (!pkg) return;
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(pkg.profile));
        if (pkg.session) {
          localStorage.setItem(SESSION_SAVE_KEY, JSON.stringify(pkg.session));
        }
        loadLiveSessionEditor();
        showToast('✅ 已寫入本機瀏覽器存檔！返回或重新整理遊戲主頁即刻生效！');
      } catch (err) {
        showToast(`❌ 寫入失敗：${err.message}`, true);
      }
    });

    $('btn-export-modified-save').addEventListener('click', () => {
      const pkg = collectSaveRecordEdits();
      if (!pkg) return;
      downloadJson(pkg, `香江駿馬_已修改存檔_${formatStampForFile()}.hksave.json`);
      showToast('⬇️ 已匯出修改後的 .hksave.json 遊玩存檔！');
    });

    $('btn-export-modified-replay').addEventListener('click', () => {
      if (!state.loadedReplayPkg) return;
      const rd = state.loadedReplayPkg.replayData || state.loadedReplayPkg;
      state.loadedReplayPkg.meetingName = $('rep-meetingName').value.trim();
      if (rd.race) {
        rd.race.raceNumber = Math.max(1, Number($('rep-raceNumber').value) || 1);
        rd.race.name = $('rep-raceName').value.trim() || rd.race.name;
        rd.race.distance = Math.max(1000, Math.min(2400, Number($('rep-distance').value) || 1200));
      }
      const safeName = String((rd.race && rd.race.name) || '賽事').replace(/[\\/:*?"<>|\s]/g, '');
      downloadJson(state.loadedReplayPkg, `香江駿馬_已修改回放_${safeName}_${formatStampForFile()}.hkrace.json`);
      showToast('⬇️ 已匯出修改後的 .hkrace.json 賽事記錄檔！');
    });
  }

  document.addEventListener('DOMContentLoaded', bindAuth);
})();
