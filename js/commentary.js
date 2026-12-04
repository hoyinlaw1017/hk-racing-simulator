// ============================================================
// 香江駿馬 - 廣東話實時賽馬旁述引擎 (js/commentary.js)
// 採用 Web Speech API (優先選擇香港粵語 zh-HK 語音)，
// 依賽事階段自動調整語速與高昂語調，營造香港馬場直播臨場感！
// ============================================================

const HKCommentary = (() => {
  let enabled = true;
  let voices = [];
  let selectedVoice = null;
  let selectedVoiceURI = null;
  let isSpeaking = false;
  let lastPriority = 0;
  let lastExcitement = 0;
  let speakSeq = 0;
  let pendingSpeakTimer = null;
  let watchdogTimer = null;
  let resumeTimer = null;
  let currentUtter = null; // 強引用防止 Chromium/Edge GC 提前回收導致 onend 永不觸發！
  let onSpeakingChange = () => {};

  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  // 偵測並排序最適合的廣東話語音
  function loadVoices() {
    if (!supported) return [];
    const all = window.speechSynthesis.getVoices() || [];
    if (!all.length) return [];

    // 計算每個語音的廣東話優先分數
    const scored = all.map(v => {
      const lang = (v.lang || '').toLowerCase().replace('_', '-');
      const name = (v.name || '').toLowerCase();
      let score = 0;
      if (lang === 'zh-hk' || lang === 'yue-hk' || lang === 'yue-hant-hk') score += 100;
      else if (lang.startsWith('yue') || name.includes('cantonese') || name.includes('粵語') || name.includes('廣東') || name.includes('hong kong')) score += 90;
      else if (lang === 'zh-tw' || lang === 'zh-hant') score += 45;
      else if (lang.startsWith('zh')) score += 25;

      // 偏好較自然的男聲或著名香港語音 (如 Danny, WanLung, Sinji, Google 粵語)
      if (score >= 90) {
        if (name.includes('danny') || name.includes('wanlung') || name.includes('lung') || name.includes('google')) score += 15;
        if (name.includes('natural') || name.includes('online')) score += 10;
      }
      return { voice: v, score };
    });

    // 只保留中文/粵語語音供選擇，若完全沒有則保留全部
    const zhList = scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    voices = zhList.length > 0 ? zhList.map(x => x.voice) : all;

    if (selectedVoiceURI) {
      const liveMatch = voices.find(v => v.voiceURI === selectedVoiceURI || v.name === selectedVoiceURI);
      if (liveMatch) selectedVoice = liveMatch;
    }
    if (!selectedVoice && voices.length > 0) {
      selectedVoice = voices[0];
      selectedVoiceURI = selectedVoice.voiceURI || selectedVoice.name;
    }
    return voices;
  }

  if (supported) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = () => {
      loadVoices();
      window.dispatchEvent(new CustomEvent('hk-voices-ready'));
    };
  }

  function getVoices() {
    if (!voices.length) loadVoices();
    return voices;
  }

  function getSelectedVoice() {
    const list = getVoices();
    if (selectedVoiceURI) {
      const live = list.find(v => v.voiceURI === selectedVoiceURI || v.name === selectedVoiceURI);
      if (live) {
        selectedVoice = live;
        return live;
      }
    }
    return selectedVoice || list[0] || null;
  }

  function setVoiceByURI(uri) {
    const found = getVoices().find(v => v.voiceURI === uri || v.name === uri);
    if (found) {
      selectedVoice = found;
      selectedVoiceURI = found.voiceURI || found.name;
    }
  }

  function isHKVoice(v) {
    if (!v) return false;
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const name = (v.name || '').toLowerCase();
    return lang === 'zh-hk' || lang.startsWith('yue') || name.includes('hong kong') || name.includes('cantonese') || name.includes('粵語');
  }

  function setEnabled(flag) {
    enabled = Boolean(flag);
    if (!enabled) stop();
    return enabled;
  }

  function isEnabled() {
    return enabled && supported;
  }

  function setSpeakingCallback(fn) {
    onSpeakingChange = fn || (() => {});
  }

  function _setSpeaking(val) {
    isSpeaking = val;
    onSpeakingChange(val);
    if (typeof HKSound !== 'undefined' && HKSound.setDucking) {
      HKSound.setDucking(val);
    }
  }

  function _clearTimers() {
    if (pendingSpeakTimer) { clearTimeout(pendingSpeakTimer); pendingSpeakTimer = null; }
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
    if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = null; }
  }

  function _resetState() {
    _clearTimers();
    currentUtter = null;
    lastPriority = 0;
    lastExcitement = 0;
    _setSpeaking(false);
  }

  function stop() {
    if (!supported) return;
    speakSeq++;
    _resetState();
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }

  function _isCloudVoice(v) {
    if (!v) return false;
    const n = (v.name || '').toLowerCase();
    return v.localService === false || n.includes('online') || n.includes('natural') || n.includes('google');
  }

  function _dispatchUtterance(cleanText, priority, excitement, mySeq, retryCount = 0) {
    if (mySeq !== speakSeq || !enabled || !supported) return;
    try {
      const synth = window.speechSynthesis;
      if (synth.paused) {
        try { synth.resume(); } catch (_) {}
      }

      const utter = new SpeechSynthesisUtterance(cleanText);
      let v = getSelectedVoice();
      // 若雲端語音連續失敗一次，重試時自動切換至安全本機粵語語音保底不靜音
      if (retryCount > 0 && _isCloudVoice(v)) {
        const localFallback = getVoices().find(x => x.localService !== false && isHKVoice(x))
          || getVoices().find(x => x.localService !== false);
        if (localFallback) v = localFallback;
      }

      if (v) {
        utter.voice = v;
        utter.lang = v.lang || 'zh-HK';
      } else {
        utter.lang = 'zh-HK';
      }

      // 兼顧激昂評述節奏與雲端語音 (Microsoft Online/Natural、Google 粵語) 參數相容性！
      const isCloud = _isCloudVoice(v);
      if (retryCount > 0) {
        utter.rate = 1.15;
        utter.pitch = 1.0;
      } else if (isCloud) {
        utter.rate = Math.min(1.42, 1.06 + excitement * 0.36);
        utter.pitch = Math.min(1.16, 1.00 + excitement * 0.16);
      } else {
        utter.rate = Math.min(1.48, 1.08 + excitement * 0.40);
        utter.pitch = Math.min(1.22, 1.00 + excitement * 0.22);
      }
      utter.volume = 1.0;

      // 強引用保存 + 序號鎖定，防止 GC 回收或舊句 cancel 回調誤關新句狀態
      currentUtter = utter;
      lastPriority = priority;
      lastExcitement = excitement;
      _setSpeaking(true);

      // 安全看門狗：若部分瀏覽器/雲端語音播畢漏發 onend，超時後自動釋放狀態，絕不卡死後續旁述！
      const estMs = Math.max(5200, Math.round((cleanText.length * 360) / utter.rate) + 2800);
      watchdogTimer = setTimeout(() => {
        if (mySeq !== speakSeq) return;
        if (!synth.speaking && !synth.pending) {
          _resetState();
        } else {
          // 若 Chromium 雲端語音卡死在 speaking 狀態逾時，強制復位解鎖後續語句
          try { synth.cancel(); } catch (_) {}
          _resetState();
        }
      }, estMs);

      // 防止 Chromium 雲端語音朗讀中途自動暫停
      resumeTimer = setInterval(() => {
        if (mySeq !== speakSeq) return;
        try {
          if (synth.paused) synth.resume();
        } catch (_) {}
      }, 3000);

      utter.onstart = () => {
        if (mySeq !== speakSeq) return;
        _setSpeaking(true);
      };

      utter.onend = () => {
        if (mySeq !== speakSeq) return;
        _resetState();
      };

      utter.onerror = (ev) => {
        if (mySeq !== speakSeq) return;
        const errCode = ev && ev.error ? String(ev.error) : '';
        _resetState();
        // 非主動取消導致的合成失敗 (如部分雲端模型拒收參數/偶發超時)，自動以安全參數重試一次！
        if (retryCount === 0 && errCode !== 'canceled' && errCode !== 'interrupted') {
          pendingSpeakTimer = setTimeout(() => {
            _dispatchUtterance(cleanText, priority, excitement, mySeq, 1);
          }, 80);
        }
      };

      synth.speak(utter);
    } catch (_) {
      if (mySeq === speakSeq) _resetState();
    }
  }

  // 朗讀旁述
  // priority: 1 = 例行報馬位(正在播就略過), 2 = 中段重點(更高激昂度可順暢接棒), 3 = 關鍵時刻(開閘/直路/200m/衝線，立即插播!)
  // excitement: 0 (賽前平靜) ~ 1 (最後200米激昂高潮)
  function speak(text, options = {}) {
    if (!enabled || !supported || !text) return;

    const priority = options.priority ?? 2;
    const excitement = Math.max(0, Math.min(1, options.excitement ?? 0.35));
    const synth = window.speechSynthesis;

    // 若瀏覽器實際已停止發聲但先前漏發 onend，先自動糾正狀態避免永遠被卡住！
    if (isSpeaking && !synth.speaking && !synth.pending && !pendingSpeakTimer) {
      _resetState();
    }

    // 若正在講更高優先級、或同級且新語句未明顯更激昂，不打斷
    if (isSpeaking && priority < 3 && (priority < lastPriority || (priority === lastPriority && excitement <= lastExcitement + 0.08))) {
      return;
    }

    // 先確保任何未解析的聯機玩家標記已轉成自然文字，再清理 emoji 與特殊符號，避免語音引擎讀出怪字
    const cleanText = resolveForViewer(String(text), null)
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/[「」『』]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanText) return;

    const mySeq = ++speakSeq;
    _clearTimers();

    // 關鍵修復：只在真的有語音排隊或播放中才 cancel()，並延遲 70ms 再 speak()！
    // 徹底根治 Chrome/Edge 雲端語音 (如 Natural/Online/Google 粵語) 同幀 cancel+speak 後永遠靜音的瀏覽器缺陷！
    const needsCancel = Boolean(isSpeaking || synth.speaking || synth.pending);
    if (needsCancel) {
      try { synth.cancel(); } catch (_) {}
      pendingSpeakTimer = setTimeout(() => {
        pendingSpeakTimer = null;
        _dispatchUtterance(cleanText, priority, excitement, mySeq, 0);
      }, 70);
    } else {
      _dispatchUtterance(cleanText, priority, excitement, mySeq, 0);
    }
  }

  // ==================== 多人聯機「視角個人化」標記解析器 (防暱稱撞字，各玩家各自聽到「由你親自策騎／你嘅座騎」！) ====================
  function makePlayerToken(kind, id, name) {
    const safeName = String(name || '玩家').replace(/[|\]]/g, '').trim() || '玩家';
    const safeId = String(id || '').replace(/[|\]]/g, '').trim();
    if (!safeId) {
      if (kind === 'JOCKEY') return `騎師${safeName}策騎`;
      if (kind === 'MOUNT') return `${safeName}隻`;
      if (kind === 'RIDE') return `${safeName}騎`;
      return safeName;
    }
    return `[[${kind}:${safeId}|${safeName}]]`;
  }

  function resolveForViewer(text, localPlayerId = null) {
    if (!text || typeof text !== 'string' || !text.includes('[[')) return text;
    return text.replace(/\[\[(JOCKEY|MOUNT|RIDE|PLAYER):([^|\]]+)\|([^\]]+)\]\]/g, (_, kind, pid, name) => {
      const isMe = Boolean(localPlayerId && pid === localPlayerId);
      if (kind === 'JOCKEY') return isMe ? '由你親自策騎' : `騎師${name}策騎`;
      if (kind === 'MOUNT') return isMe ? '你嘅座騎' : `${name}隻`;
      if (kind === 'RIDE') return isMe ? '你騎' : `${name}騎`;
      return isMe ? '你' : name;
    });
  }

  // ==================== 地道香港廣東話賽馬旁述詞庫 (保留經典激昂評述風格，兼顧多人聯機各玩家個人化稱呼) ====================
  const SCRIPTS = {
    preRaceIntro(race, backedNums = [], mpContext = null, localPlayerId = null) {
      const fav = race.horses.find(h => h.isFavourite) || race.horses[0];
      let extra = `大熱門係${fav.number}號${fav.name}，獨贏${HKData.formatOddsStr(fav.winOdds)}倍。`;
      const overseasHorses = race.horses.filter(h => h.isOverseas);
      let overseasNote = '';
      if (overseasHorses.length > 0) {
        const countries = Array.from(new Set(overseasHorses.map(h => h.overseasCountry && h.overseasCountry.name).filter(Boolean)));
        overseasNote = `今場國際一級賽更有來自${countries.join('、')}共${overseasHorses.length}匹外隊強豪壓境，場地適性未明隨時誕生刺客黑馬！`;
      }

      if (mpContext && mpContext.soloVehicle && (mpContext.soloVehicle === 'moto' || mpContext.soloVehicle === 'f1')) {
        const vLabel = mpContext.soloVehicle === 'f1' ? '一架F1方程式跑車' : '一架重型電單車';
        extra = `嘩不得了呀！跑道上竟然駛入${vLabel}同全場駿馬同場競技，今場屬搞怪娛樂賽不設獎金，各位觀眾拭目以待！`;
      } else if (mpContext && mpContext.soloOverseasMode && mpContext.horseNum) {
        const mh = race.horses.find(x => x.number === mpContext.horseNum);
        if (mh && mh.isOverseas) {
          extra = mpContext.soloOverseasMode === 'invited'
            ? `今場焦點係你獲${mh.overseasCountry.name}練馬師${mh.trainer}誠邀執韁，策騎外隊強豪${mh.number}號${mh.name}衝擊豐厚奪冠獎金！`
            : `你斥資買起${mh.overseasCountry.name}外隊強豪${mh.number}號${mh.name}嘅策騎權，睇下今場係咪刺客黑馬！`;
        }
      } else if (mpContext && mpContext.mode === 'jockey' && Array.isArray(mpContext.humanPlayers) && mpContext.humanPlayers.length > 1) {
        const list = mpContext.humanPlayers.slice(0, 4).map(hp => {
          const h = race.horses.find(x => x.number === hp.horseNum);
          const rideTag = makePlayerToken('RIDE', hp.id, hp.name);
          const vExtra = hp.vehicle === 'f1' ? 'F1跑車取代' : hp.vehicle === 'moto' ? '電單車取代' : '';
          return `${rideTag}${vExtra}${hp.horseNum}號${h ? h.name : ''}`;
        }).join('、');
        extra = `今場由${list}同場較量！`;
      } else if (mpContext && mpContext.mode === 'betting' && Array.isArray(mpContext.roomBettors) && mpContext.roomBettors.length > 0) {
        const calls = mpContext.roomBettors.slice(0, 4).map(b => {
          const h = race.horses.find(x => x.number === b.horseNums[0]);
          const pTag = makePlayerToken('PLAYER', b.id, b.name);
          return h ? `${pTag}睇好${h.number}號${h.name}` : null;
        }).filter(Boolean);
        if (calls.length > 0) extra = `${calls.join('，')}！`;
      } else {
        const backedList = backedNums
          .slice(0, 2)
          .map(n => race.horses.find(h => h.number === n))
          .filter(Boolean);
        if (backedList.length > 0) {
          const names = backedList.map(h => `${h.number}號${h.name}`).join('同');
          extra = `各位馬迷留意你心水捧場嘅${names}！`;
        }
      }
      return resolveForViewer(
        `歡迎收睇${race.venue.shortName}第${race.raceNumber}場，${race.name}，途程${race.distance}米，場地${race.going.name}。${overseasNote}${extra}所有馬匹已經入閘，準備開跑！`,
        localPlayerId
      );
    },

    gateOpen(l1, l2, l1Human = null, l2Human = null) {
      const fmtHumanTag = (horse, hu) => {
        if (!hu) return `${horse.number}號${horse.name}`;
        const prefix = (typeof hu === 'object' && hu.id)
          ? makePlayerToken('MOUNT', hu.id, hu.name)
          : `${hu}隻`;
        return `${prefix}${horse.number}號${horse.name}`;
      };
      const tag1 = fmtHumanTag(l1, l1Human);
      const tag2 = fmtHumanTag(l2, l2Human);
      const phrases = [
        `閘門打開！出閘最醒目係${tag1}，即刻搶先彈出領放！緊隨其後係${tag2}！`,
        `開閘啦！${tag1}反應神速率先帶出，${tag2}拍住第二位！`
      ];
      return phrases[Math.floor(Math.random() * phrases.length)];
    },

    // 中段即時報馬位（自然地道粵語點名玩家座騎／心水馬，各玩家於自己裝置聽到「你嘅座騎」！）
    midCall(sorted, distLeft, highlightRunner = null, mpRunners = null) {
      const l1 = sorted[0].horse;
      const l2 = sorted[1].horse;
      const l3 = sorted[2] ? sorted[2].horse : null;
      const gap12 = (sorted[0].x - sorted[1].x) / 2.45;
      const gapDesc = gap12 < 0.6 ? '頸位' : gap12 < 1.3 ? '一個馬位' : `${Math.round(gap12)}個馬位`;

      let line = `尚餘${Math.round(distLeft / 50) * 50}米，${l1.number}號${l1.name}領先${gapDesc}，第二位係${l2.number}號${l2.name}`;
      if (l3) line += `，第三位${l3.number}號${l3.name}`;
      line += '。';

      if (mpRunners && mpRunners.length > 0) {
        const statusParts = mpRunners.slice(0, 3).map(item => {
          const r = item.runner;
          const h = r.horse;
          const prefix = item.id ? makePlayerToken('MOUNT', item.id, item.label) : `${item.label}隻`;
          if (r.rank <= 3) return `${prefix}${h.number}號${h.name}走勢好靚咬住前列`;
          if (r.rank <= 6) return `${prefix}${h.number}號留守第${r.rank}位等位發力`;
          return `${prefix}${h.number}號留後慳力準備後上`;
        });
        line += `${statusParts.join('，')}！`;
      } else if (highlightRunner && highlightRunner.rank > 3) {
        const h = highlightRunner.horse;
        const posText = highlightRunner.isPlayer ? '你嘅座騎' : '你捧場嘅';
        const laneText = highlightRunner.lane < 1.65 ? '守住內欄慳位' : highlightRunner.lane > 4.1 ? '走外疊望空' : '留守中檔等待機會';
        line += `${posText}${h.number}號${h.name}暫列第${highlightRunner.rank}位，${laneText}！`;
      } else if (highlightRunner && highlightRunner.rank <= 3) {
        const h = highlightRunner.horse;
        const posText = highlightRunner.isPlayer ? '你策騎嘅' : '你投注嘅';
        line += `${posText}${h.number}號${h.name}走勢好靚，咬住前列！`;
      }
      return line;
    },

    bendCall(l1, l2) {
      return `轉入最後大彎位啦！馬群全面加速！${l1.number}號${l1.name}依然貼欄帶頭，${l2.number}號${l2.name}移出外疊準備衝刺呀！`;
    },

    homeStraight(l1, l2, l3, highlightRunner = null, mpRunners = null) {
      let line = `轉入最後直路啦！尚餘四百米！${l1.number}號${l1.name}仲頂住領先，${l2.number}號${l2.name}同${l3 ? l3.number + '號' + l3.name : '後方馬群'}一齊撲上嚟呀！`;
      if (mpRunners && mpRunners.length > 0) {
        const movers = mpRunners.slice(0, 2).map(item => {
          const r = item.runner;
          const prefix = item.id ? makePlayerToken('MOUNT', item.id, item.label) : `${item.label}隻`;
          return r.rank <= 4
            ? `${prefix}${r.horse.number}號${r.horse.name}直路加速猛撲`
            : `${prefix}${r.horse.number}號由後追上`;
        });
        line += `${movers.join('，')}！`;
      } else if (highlightRunner && highlightRunner.rank <= 6) {
        const prefix = highlightRunner.isPlayer ? '你嘅座騎' : '你買中嘅';
        line += `${prefix}${highlightRunner.horse.number}號${highlightRunner.horse.name}直路開始發力殺上！`;
      }
      return line;
    },

    final200(sorted, highlightRunner = null, mpRunners = null) {
      const l1 = sorted[0].horse;
      const l2 = sorted[1].horse;
      const close = (sorted[0].x - sorted[1].x) < 3.0;
      let line = close
        ? `最後兩百米！叮噹馬頭呀！${l1.number}號${l1.name}同${l2.number}號${l2.name}鬥到難分難解，邊個頂到最後呀！`
        : `最後兩百米全面衝刺呀！${l1.number}號${l1.name}餘勢極強帶離馬群，${l2.number}號${l2.name}力追緊第二呀！`;
      if (mpRunners && mpRunners.length > 0) {
        const charging = mpRunners
          .filter(item => item.runner.rank <= 4 && item.runner.horse.number !== l1.number)
          .slice(0, 2);
        if (charging.length > 0) {
          line += charging.map(item => {
            const prefix = item.id ? makePlayerToken('MOUNT', item.id, item.label) : `${item.label}隻`;
            return `${prefix}${item.runner.horse.number}號從後如箭殺上`;
          }).join('，') + '！';
        }
      } else if (highlightRunner && highlightRunner.rank <= 4 && highlightRunner.horse.number !== l1.number && highlightRunner.horse.number !== l2.number) {
        line += `${highlightRunner.horse.number}號${highlightRunner.horse.name}從後如箭殺上！`;
      }
      return line;
    },

    photoFinish(l1, l2) {
      return `終點影相呀！${l1.number}號${l1.name}同${l2.number}號${l2.name}幾乎同時衝過終點線，影相判決勝負呀！`;
    },

    winnerCall(winner, marginStr, isPlayerWin = false, winnerHuman = null, winnerBackers = null, winnerVehicle = 'horse') {
      let jockeyStr;
      if (winnerHuman && typeof winnerHuman === 'object' && winnerHuman.id) {
        // 聯機騎師奪冠：冠軍本人聽到「由你親自策騎」，其餘玩家聽到「騎師XXX策騎」！
        jockeyStr = makePlayerToken('JOCKEY', winnerHuman.id, winnerHuman.name);
      } else if (winnerHuman) {
        jockeyStr = `騎師${winnerHuman}策騎`;
      } else {
        jockeyStr = isPlayerWin ? '由你親自策騎' : `騎師${winner.jockey.name}`;
      }
      if (winnerVehicle === 'f1') {
        return `過終點啦！一架F1方程式跑車一騎絕塵衝線，${jockeyStr}，以${marginStr}碾壓全場奪冠，搞怪娛樂賽不設獎金呀！`;
      }
      if (winnerVehicle === 'moto') {
        return `過終點啦！轟鳴嘅重型電單車率先衝線，${jockeyStr}，以${marginStr}勝出呢場搞怪娛樂賽，唔設獎金呀！`;
      }
      const backerTail = Array.isArray(winnerBackers) && winnerBackers.length > 0
        ? `恭喜${winnerBackers.map(b => (b && typeof b === 'object' && b.id ? makePlayerToken('PLAYER', b.id, b.name) : b)).join('、')}買中頭馬！`
        : '';
      if (winner.isOverseas && winner.overseasCountry) {
        return `過終點啦！來自${winner.overseasCountry.name}嘅外隊強豪${winner.number}號${winner.name}遠征香江成功，${jockeyStr}，以${marginStr}勇奪冠軍！${backerTail}`;
      }
      return `過終點啦！冠軍係${winner.number}號${winner.name}，${jockeyStr}，以${marginStr}勝出呢場賽事！${backerTail}`;
    },

    betWinCongrats(profit) {
      return `恭喜晒！今場成功命中派彩，淨賺${Math.round(profit)}蚊！手風極順呀！`;
    },

    allUpJackpot(legsCount, payout) {
      return `嘩不得了呀！恭喜你${legsCount}串1混合過關全部順利過關！勁贏巨額派彩${Math.round(payout)}蚊！`;
    }
  };

  return {
    supported,
    getVoices,
    getSelectedVoice,
    setVoiceByURI,
    isHKVoice,
    setEnabled,
    isEnabled,
    setSpeakingCallback,
    speak,
    stop,
    resolveForViewer,
    SCRIPTS
  };
})();
