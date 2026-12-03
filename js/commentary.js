// ============================================================
// 香江駿馬 - 廣東話實時賽馬旁述引擎 (js/commentary.js)
// 採用 Web Speech API (優先選擇香港粵語 zh-HK 語音)，
// 依賽事階段自動調整語速與高昂語調，營造香港馬場直播臨場感！
// ============================================================

const HKCommentary = (() => {
  let enabled = true;
  let voices = [];
  let selectedVoice = null;
  let isSpeaking = false;
  let lastPriority = 0;
  let lastExcitement = 0;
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

    if (!selectedVoice && voices.length > 0) {
      selectedVoice = voices[0];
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
    if (!selectedVoice) loadVoices();
    return selectedVoice;
  }

  function setVoiceByURI(uri) {
    const found = getVoices().find(v => v.voiceURI === uri || v.name === uri);
    if (found) selectedVoice = found;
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

  function stop() {
    if (!supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
    lastPriority = 0;
    lastExcitement = 0;
    _setSpeaking(false);
  }

  // 朗讀旁述
  // priority: 1 = 例行報馬位(正在播就略過), 2 = 中段重點(更高激昂度可順暢接棒), 3 = 關鍵時刻(開閘/直路/200m/衝線，立即插播!)
  // excitement: 0 (賽前平靜) ~ 1 (最後200米激昂高潮)
  function speak(text, options = {}) {
    if (!enabled || !supported || !text) return;

    const priority = options.priority ?? 2;
    const excitement = Math.max(0, Math.min(1, options.excitement ?? 0.35));

    // 若正在講更高優先級、或同級且新語句未明顯更激昂，不打斷
    if (isSpeaking && priority < 3 && (priority < lastPriority || (priority === lastPriority && excitement <= lastExcitement + 0.08))) {
      return;
    }

    // 清理 emoji 與特殊符號，避免語音引擎讀出「火焰」「獎盃」等字眼
    const cleanText = text
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
      .replace(/[「」『』]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanText) return;

    try {
      if (isSpeaking || priority >= 3) {
        window.speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(cleanText);
      const v = getSelectedVoice();
      if (v) {
        utter.voice = v;
        utter.lang = v.lang || 'zh-HK';
      } else {
        utter.lang = 'zh-HK';
      }

      // 經典香港評馬人節奏：前段清晰明快，轉彎入直路與最後 200 米明顯加速拉高聲調，臨場感爆棚！
      utter.rate = 1.08 + excitement * 0.42;   // 1.08x ~ 1.50x
      utter.pitch = 1.00 + excitement * 0.24;  // 1.00 ~ 1.24
      utter.volume = 1.0;

      lastPriority = priority;
      lastExcitement = excitement;
      utter.onstart = () => _setSpeaking(true);
      utter.onend = () => {
        lastPriority = 0;
        lastExcitement = 0;
        _setSpeaking(false);
      };
      utter.onerror = () => {
        lastPriority = 0;
        lastExcitement = 0;
        _setSpeaking(false);
      };

      window.speechSynthesis.speak(utter);
    } catch (_) {
      _setSpeaking(false);
    }
  }

  // ==================== 地道香港廣東話賽馬旁述詞庫 (保留經典激昂評述風格，兼顧多人聯機自然點名) ====================
  const SCRIPTS = {
    preRaceIntro(race, backedNums = [], mpContext = null) {
      const fav = race.horses.find(h => h.isFavourite) || race.horses[0];
      let extra = `大熱門係${fav.number}號${fav.name}，獨贏${HKData.formatOddsStr(fav.winOdds)}倍。`;

      if (mpContext && mpContext.mode === 'jockey' && Array.isArray(mpContext.humanPlayers) && mpContext.humanPlayers.length > 1) {
        const list = mpContext.humanPlayers.slice(0, 4).map(hp => {
          const h = race.horses.find(x => x.number === hp.horseNum);
          return `${hp.name}騎${hp.horseNum}號${h ? h.name : ''}`;
        }).join('、');
        extra = `今場由${list}同場較量！`;
      } else if (mpContext && mpContext.mode === 'betting' && Array.isArray(mpContext.roomBettors) && mpContext.roomBettors.length > 0) {
        const calls = mpContext.roomBettors.slice(0, 4).map(b => {
          const h = race.horses.find(x => x.number === b.horseNums[0]);
          return h ? `${b.name}睇好${h.number}號${h.name}` : null;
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
      return `歡迎收睇${race.venue.shortName}第${race.raceNumber}場，${race.name}，途程${race.distance}米，場地${race.going.name}。${extra}所有馬匹已經入閘，準備開跑！`;
    },

    gateOpen(l1, l2, l1HumanName = null, l2HumanName = null) {
      const tag1 = l1HumanName ? `${l1HumanName}隻${l1.number}號${l1.name}` : `${l1.number}號${l1.name}`;
      const tag2 = l2HumanName ? `${l2HumanName}隻${l2.number}號${l2.name}` : `${l2.number}號${l2.name}`;
      const phrases = [
        `閘門打開！出閘最醒目係${tag1}，即刻搶先彈出領放！緊隨其後係${tag2}！`,
        `開閘啦！${tag1}反應神速率先帶出，${tag2}拍住第二位！`
      ];
      return phrases[Math.floor(Math.random() * phrases.length)];
    },

    // 中段即時報馬位（自然地道粵語點名玩家座騎／心水馬，絕不生硬！）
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
          if (r.rank <= 3) return `${item.label}隻${h.number}號${h.name}走勢好靚咬住前列`;
          if (r.rank <= 6) return `${item.label}隻${h.number}號留守第${r.rank}位等位發力`;
          return `${item.label}隻${h.number}號留後慳力準備後上`;
        });
        line += `${statusParts.join('，')}！`;
      } else if (highlightRunner && highlightRunner.rank > 3) {
        const h = highlightRunner.horse;
        const posText = highlightRunner.isPlayer ? '你嘅座騎' : '你捧場嘅';
        const laneText = highlightRunner.lane < 1.5 ? '守住內欄慳位' : highlightRunner.lane > 4.2 ? '走外疊望空' : '留守中檔等待機會';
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
          return r.rank <= 4
            ? `${item.label}隻${r.horse.number}號${r.horse.name}直路加速猛撲`
            : `${item.label}隻${r.horse.number}號由後追上`;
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
          line += charging.map(item => `${item.label}隻${item.runner.horse.number}號從後如箭殺上`).join('，') + '！';
        }
      } else if (highlightRunner && highlightRunner.rank <= 4 && highlightRunner.horse.number !== l1.number && highlightRunner.horse.number !== l2.number) {
        line += `${highlightRunner.horse.number}號${highlightRunner.horse.name}從後如箭殺上！`;
      }
      return line;
    },

    photoFinish(l1, l2) {
      return `終點影相呀！${l1.number}號${l1.name}同${l2.number}號${l2.name}幾乎同時衝過終點線，影相判決勝負呀！`;
    },

    winnerCall(winner, marginStr, isPlayerWin = false, winnerHumanName = null, winnerBackerNames = null) {
      const jockeyStr = winnerHumanName
        ? `騎師${winnerHumanName}策騎`
        : (isPlayerWin ? '由你親自策騎' : `騎師${winner.jockey.name}`);
      const backerTail = Array.isArray(winnerBackerNames) && winnerBackerNames.length > 0
        ? `恭喜${winnerBackerNames.join('、')}買中頭馬！`
        : '';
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
    SCRIPTS
  };
})();
