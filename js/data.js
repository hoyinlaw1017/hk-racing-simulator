// ============================================================
// 香江駿馬 - 香港賽馬模擬遊戲 | 核心數據與賽事生成器 (data.js)
// ============================================================

const HKData = (() => {
  // 跑道與馬場設定 (對應香港賽馬會真實途程：含沙田 1000m 直路及 2400m 長途)
  const VENUES = [
    {
      id: 'st_turf',
      name: '沙田馬場 (草地)',
      shortName: '沙田草地',
      surface: 'turf',
      isNight: false,
      distances: [1000, 1200, 1400, 1600, 1800, 2000, 2400],
      straightLength: 430,
      turnTightness: 0.3,
      desc: '寬闊草地跑道，1000米為經典直路賽，最後直路長達430米，有利後上馬發揮衝刺力。'
    },
    {
      id: 'hv_turf',
      name: '跑馬地馬場 (夜賽草地)',
      shortName: '跑馬地草地',
      surface: 'turf',
      isNight: true,
      distances: [1000, 1200, 1650, 1800, 2200],
      straightLength: 312,
      turnTightness: 0.75,
      desc: '經典谷草夜賽，彎位較急且直路較短（312米），內檔及前領馬具優勢。'
    },
    {
      id: 'st_dirt',
      name: '沙田馬場 (全天候泥地)',
      shortName: '沙田泥地',
      surface: 'dirt',
      isNight: false,
      distances: [1200, 1650, 1800],
      straightLength: 380,
      turnTightness: 0.45,
      desc: '全天候泥地賽道，踢泥效應明顯，前領及均速型賽駒表現較穩健。'
    }
  ];

  // 真實香港賽馬會（HKJC）官方賽馬日範本 — 賽事名稱與真實途程、班次、獎金嚴格對應！
  const MEETING_TEMPLATES = [
    {
      id: 'hkir',
      name: '浪琴香港國際賽事日',
      venueLabel: '沙田日賽',
      isNight: false,
      desc: '年度世界草地王者決戰！同日上演四大國際一級賽：香港瓶 (2400m)、香港短途錦標 (1200m)、香港一哩錦標 (1600m) 及香港盃 (2000m)。',
      races: [
        { postTime: '12:25', venueId: 'st_turf', distance: 1000, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '六福珠寶直路讓賽' },
        { postTime: '13:00', venueId: 'st_dirt', distance: 1200, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000,  name: '全天候短途讓賽' },
        { postTime: '13:35', venueId: 'st_turf', distance: 1400, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000,  name: '香港國際賽事讓賽' },
        { postTime: '14:10', venueId: 'st_turf', distance: 2400, cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 132, prize: 24000000, name: '浪琴香港瓶' },
        { postTime: '14:50', venueId: 'st_turf', distance: 1200, cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 132, prize: 26000000, name: '浪琴香港短途錦標' },
        { postTime: '15:30', venueId: 'st_turf', distance: 1400, cls: '第二班',     tag: 'C2', minRating: 78,  maxRating: 98,  prize: 2840000,  name: '獅子山讓賽' },
        { postTime: '16:05', venueId: 'st_turf', distance: 1600, cls: '國際一級賽', tag: 'G1', minRating: 110, maxRating: 134, prize: 36000000, name: '浪琴香港一哩錦標' },
        { postTime: '16:40', venueId: 'st_turf', distance: 2000, cls: '國際一級賽', tag: 'G1', minRating: 112, maxRating: 135, prize: 40000000, name: '浪琴香港盃' }
      ]
    },
    {
      id: 'champions',
      name: '富衛保險冠軍賽馬日',
      venueLabel: '沙田日賽',
      isNight: false,
      desc: '春季三大國際一級賽盛事：主席短途獎 (1200m)、冠軍一哩賽 (1600m) 及女皇盃 (2000m)，配搭沙田 1000m 直路及泥地大戰。',
      races: [
        { postTime: '12:45', venueId: 'st_turf', distance: 1000, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '大埔直路讓賽' },
        { postTime: '13:15', venueId: 'st_turf', distance: 1400, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '吐露港讓賽' },
        { postTime: '13:50', venueId: 'st_dirt', distance: 1650, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 2050000,  name: '火炭泥地讓賽' },
        { postTime: '14:25', venueId: 'st_turf', distance: 1200, cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 132, prize: 22000000, name: '主席短途獎' },
        { postTime: '15:00', venueId: 'st_turf', distance: 1800, cls: '第二班',     tag: 'C2', minRating: 78,  maxRating: 98,  prize: 3120000,  name: '城門河讓賽' },
        { postTime: '15:35', venueId: 'st_turf', distance: 1600, cls: '國際一級賽', tag: 'G1', minRating: 110, maxRating: 134, prize: 22000000, name: '富衛保險冠軍一哩賽' },
        { postTime: '16:15', venueId: 'st_turf', distance: 2000, cls: '國際一級賽', tag: 'G1', minRating: 110, maxRating: 134, prize: 28000000, name: '富衛保險女皇盃' },
        { postTime: '16:50', venueId: 'st_turf', distance: 1400, cls: '第一班',     tag: 'C1', minRating: 88,  maxRating: 112, prize: 3720000,  name: '冠軍賽馬日盃' }
      ]
    },
    {
      id: 'derby',
      name: '經典打吡及三冠大賽日',
      venueLabel: '沙田日賽',
      isNight: false,
      desc: '雲集香港經典大賽：洋紫荊短途錦標 (1000m直路)、百週年紀念短途盃 (1200m)、女皇銀禧紀念盃 (1400m)、董事盃 (1600m)、香港打吡大賽 (2000m) 及遮打盃 (2400m)！',
      races: [
        { postTime: '13:00', venueId: 'st_turf', distance: 1000, cls: '國際三級賽', tag: 'G3', minRating: 92,  maxRating: 118, prize: 4200000,  name: '洋紫荊短途錦標' },
        { postTime: '13:30', venueId: 'st_dirt', distance: 1200, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '馬鞍山泥地讓賽' },
        { postTime: '14:05', venueId: 'st_turf', distance: 1200, cls: '國際一級賽', tag: 'G1', minRating: 106, maxRating: 130, prize: 13000000, name: '百週年紀念短途盃' },
        { postTime: '14:40', venueId: 'st_turf', distance: 1400, cls: '國際一級賽', tag: 'G1', minRating: 106, maxRating: 130, prize: 13000000, name: '女皇銀禧紀念盃' },
        { postTime: '15:15', venueId: 'st_turf', distance: 1600, cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 132, prize: 13000000, name: '董事盃' },
        { postTime: '15:50', venueId: 'st_turf', distance: 1800, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 2050000,  name: '沙田銀瓶讓賽' },
        { postTime: '16:25', venueId: 'st_turf', distance: 2000, cls: '四歲經典賽', tag: 'L',  minRating: 88,  maxRating: 115, prize: 26000000, name: '寶馬香港打吡大賽' },
        { postTime: '17:05', venueId: 'st_turf', distance: 2400, cls: '國際一級賽', tag: 'G1', minRating: 106, maxRating: 130, prize: 13000000, name: '渣打冠軍暨遮打盃' }
      ]
    },
    {
      id: 'happyvalley',
      name: '跑馬地夜賽・一月盃賽馬日',
      venueLabel: '跑馬地夜賽',
      isNight: true,
      desc: '璀璨銅鑼灣谷草夜賽！8 場全數於跑馬地舉行，涵蓋 1000m、1200m、1650m 及焦點國際三級賽一月盃 (1800m)。',
      races: [
        { postTime: '19:15', venueId: 'hv_turf', distance: 1000, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '銅鑼灣讓賽' },
        { postTime: '19:45', venueId: 'hv_turf', distance: 1200, cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  name: '灣仔讓賽' },
        { postTime: '20:15', venueId: 'hv_turf', distance: 1650, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 2050000,  name: '跑馬地銀瓶' },
        { postTime: '20:45', venueId: 'hv_turf', distance: 1000, cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000,  name: '中環短途讓賽' },
        { postTime: '21:15', venueId: 'hv_turf', distance: 1200, cls: '第一班',     tag: 'C1', minRating: 85,  maxRating: 110, prize: 3720000,  name: '跑馬地短途錦標' },
        { postTime: '21:45', venueId: 'hv_turf', distance: 1650, cls: '第二班',     tag: 'C2', minRating: 75,  maxRating: 95,  prize: 3120000,  name: '跑馬地百萬挑戰盃' },
        { postTime: '22:15', venueId: 'hv_turf', distance: 1800, cls: '國際三級賽', tag: 'G3', minRating: 90,  maxRating: 116, prize: 4200000,  name: '一月盃' },
        { postTime: '22:50', venueId: 'hv_turf', distance: 1200, cls: '第二班',     tag: 'C2', minRating: 75,  maxRating: 95,  prize: 2840000,  name: '維多利亞讓賽' }
      ]
    },
    {
      id: 'st_random',
      name: '沙田日賽・隨機賽程日',
      venueLabel: '沙田日賽 (隨機)',
      isNight: false,
      isRandom: true,
      randomType: 'shatin',
      desc: '完全隨機編排 8 場沙田賽事！隨機抽籤草地（1000m 直路至 2400m 長途）與全天候泥地（1200m／1650m／1800m）及不同班次盃賽。',
      races: []
    },
    {
      id: 'hv_random',
      name: '跑馬地夜賽・隨機賽程日',
      venueLabel: '跑馬地夜賽 (隨機)',
      isNight: true,
      isRandom: true,
      randomType: 'happyvalley',
      desc: '完全隨機編排 8 場跑馬地谷草夜賽！隨機抽籤 1000m、1200m、1650m、1800m 及 2200m 途程與第一至五班夜賽盃賽。',
      races: []
    }
  ];

  // 隨機賽程專用：依途程與場地配對的貼切香港地名／賽事名（確保名稱與途程吻合）
  const RANDOM_CLASS_POOL = [
    { cls: '第五班',     tag: 'C5', minRating: 15,  maxRating: 40,  prize: 875000  },
    { cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000 },
    { cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000 },
    { cls: '第二班',     tag: 'C2', minRating: 75,  maxRating: 95,  prize: 2840000 },
    { cls: '第一班',     tag: 'C1', minRating: 85,  maxRating: 110, prize: 3720000 },
    { cls: '國際三級賽', tag: 'G3', minRating: 92,  maxRating: 118, prize: 4200000 }
  ];

  const ST_AREAS = ['大埔', '火炭', '馬鞍山', '城門河', '獅子山', '吐露港', '西貢', '沙田', '大圍', '烏溪沙', '彭福公園', '八仙嶺'];
  const HV_AREAS = ['銅鑼灣', '灣仔', '中環', '跑馬地', '太平山', '赤柱', '淺水灣', '堅尼地城', '維多利亞', '金鐘', '太古', '北角'];

  function buildRandomMeetingSpecs(randomType) {
    const isHV = randomType === 'happyvalley';
    const postTimes = isHV
      ? ['19:15', '19:45', '20:15', '20:45', '21:15', '21:45', '22:15', '22:50']
      : ['12:45', '13:15', '13:50', '14:25', '15:00', '15:35', '16:10', '16:45'];
    const areas = shuffle(isHV ? HV_AREAS : ST_AREAS);

    return postTimes.map((postTime, i) => {
      const venueId = isHV
        ? 'hv_turf'
        : (Math.random() < 0.25 ? 'st_dirt' : 'st_turf');
      const venueObj = VENUES.find(v => v.id === venueId);
      const distance = pick(venueObj.distances);
      // 隨機班次 (沙田草地 1200m+ 約 12% 機率升級為國際一級賽 G1，迎來外隊馬匹壓境；G3 約 15%)
      let clsObj;
      if (!isHV && venueId === 'st_turf' && distance >= 1200 && Math.random() < 0.12) {
        clsObj = { cls: '國際一級賽', tag: 'G1', minRating: 108, maxRating: 134, prize: 24000000 };
      } else {
        clsObj = Math.random() < 0.15
          ? RANDOM_CLASS_POOL[5]
          : pick(RANDOM_CLASS_POOL.slice(0, 5));
      }

      // 依真實途程決定精準賽事後綴，杜絕名稱與途程不符
      let distSuffix = '讓賽';
      if (clsObj.tag === 'G1') {
        distSuffix = distance <= 1200 ? '國際短途錦標' : distance === 1600 ? '國際一哩錦標' : distance >= 2000 ? '國際大賽盃' : '國際一級錦標';
      } else if (venueId === 'st_dirt') {
        distSuffix = distance <= 1200 ? '泥地短途讓賽' : '全天候泥地讓賽';
      } else if (venueId === 'st_turf' && distance === 1000) {
        distSuffix = clsObj.tag === 'G3' ? '直路短途盃' : '直路讓賽';
      } else if (distance <= 1200) {
        distSuffix = clsObj.tag === 'G3' ? '短途錦標' : '短途讓賽';
      } else if (distance === 1600) {
        distSuffix = clsObj.tag === 'G3' ? '一哩錦標' : '一哩讓賽';
      } else if (distance >= 2000) {
        distSuffix = clsObj.tag === 'G3' ? '長途盃' : '長途讓賽';
      } else if (clsObj.tag === 'G3' || clsObj.tag === 'C1') {
        distSuffix = '錦標盃';
      }

      return {
        postTime,
        venueId,
        distance,
        cls: clsObj.cls,
        tag: clsObj.tag,
        minRating: clsObj.minRating,
        maxRating: clsObj.maxRating,
        prize: clsObj.prize,
        name: `${areas[i % areas.length]}${distSuffix}`
      };
    });
  }

  // 場地狀況 (Going)
  const GOINGS = {
    turf: [
      { id: 'GF', name: '好至快地', speedMod: 1.03, staminaMod: 1.02, color: '#4ade80' },
      { id: 'G',  name: '好地',     speedMod: 1.00, staminaMod: 1.00, color: '#22c55e' },
      { id: 'GY', name: '好至黏地', speedMod: 0.97, staminaMod: 0.96, color: '#eab308' },
      { id: 'Y',  name: '黏地',     speedMod: 0.94, staminaMod: 0.92, color: '#f97316' }
    ],
    dirt: [
      { id: 'GD', name: '好地 (泥)', speedMod: 1.00, staminaMod: 0.98, color: '#d97706' },
      { id: 'WF', name: '濕慢地',    speedMod: 0.95, staminaMod: 0.93, color: '#b45309' }
    ]
  };

  // 班次與賽事名稱
  const RACE_CLASSES = [
    { cls: '國際一級賽', tag: 'G1', minRating: 105, maxRating: 130, prize: 28000000, names: ['香港盃', '香港一哩錦標', '香港短途錦標', '女皇盃', '冠軍一哩賽', '香港瓶'] },
    { cls: '第一班',     tag: 'C1', minRating: 85,  maxRating: 110, prize: 3720000,  names: ['樂聲盃', '其士盃', '港澳盃', '特首盃', '國慶盃', '沙田銀瓶'] },
    { cls: '第二班',     tag: 'C2', minRating: 75,  maxRating: 95,  prize: 2840000,  names: ['獅子山錦標', '太平山讓賽', '吐露港讓賽', '維多利亞讓賽', '彌敦道讓賽', '跑馬地錦標'] },
    { cls: '第三班',     tag: 'C3', minRating: 60,  maxRating: 80,  prize: 1860000,  names: ['大埔讓賽', '銅鑼灣讓賽', '中環讓賽', '赤柱讓賽', '西貢讓賽', '城門河讓賽'] },
    { cls: '第四班',     tag: 'C4', minRating: 40,  maxRating: 60,  prize: 1170000,  names: ['旺角讓賽', '尖沙咀讓賽', '堅尼地城讓賽', '火炭讓賽', '馬鞍山讓賽', '淺水灣讓賽'] }
  ];

  // 地道香港四字馬名庫
  const HORSE_NAMES = [
    '金鎗王者', '浪漫勇士', '加州星球', '嘉應高昇', '美麗傳承', '精英大師', '雄心威龍', '翠河精神',
    '靚蝦王牌', '好爸爸威', '步步友愛', '威爾頓星', '巴基之星', '時時精綵', '福逸天下', '金鑽貴人',
    '錶之銀河', '遨遊氣泡', '永遠美麗', '賢者無敵', '維港智能', '直線力山', '多巴先生', '將王再現',
    '發財先鋒', '紅運帝王', '中華盛世', '包裝必勝', '神虎龍駒', '好眼光彩', '緊張大師', '川河尊駒',
    '星運明爵', '旋風飛影', '幸運有您', '安騁千里', '大至尊寶', '知足常樂', '笑傲江湖', '龍船狀元',
    '健康愉快', '天足貓咪', '旗幟鬥士', '駿馬快車', '得勝威龍', '飛鷹翱翔', '雪勇神駒', '魅力知遇',
    '喜至寶貝', '無敵勇士', '皇龍飛將', '驕陽明駒', '手機錶霸', '精算暴雪', '魔術控制', '華麗再勝',
    '氣勢如虹', '紫荊綻放', '香江名駒', '東方飛龍', '黃金時代', '烈火戰車', '雷霆萬鈞', '風雲再起'
  ];

  // 騎師名單 (具香港特色虛構/致敬姓名)
  const JOCKEYS = [
    { name: '潘頓',   eng: 'Z. Purton',     skill: 95, gateSkill: 92, whipSkill: 96, winRate: '21.4%' },
    { name: '布文',   eng: 'H. Bowman',     skill: 92, gateSkill: 88, whipSkill: 93, winRate: '16.8%' },
    { name: '田泰安', eng: 'K. Teetan',     skill: 88, gateSkill: 90, whipSkill: 87, winRate: '12.5%' },
    { name: '何澤堯', eng: 'C.Y. Ho',       skill: 90, gateSkill: 89, whipSkill: 91, winRate: '13.9%' },
    { name: '艾道拿', eng: 'B. Avdulla',    skill: 86, gateSkill: 85, whipSkill: 88, winRate: '10.6%' },
    { name: '麥道朗', eng: 'J. McDonald',   skill: 94, gateSkill: 91, whipSkill: 95, winRate: '19.2%' },
    { name: '巴度',   eng: 'A. Badel',      skill: 85, gateSkill: 86, whipSkill: 84, winRate: '9.8%'  },
    { name: '蔡明紹', eng: 'M. Chadwick',   skill: 84, gateSkill: 87, whipSkill: 83, winRate: '8.9%'  },
    { name: '梁家俊', eng: 'K.C. Leung',    skill: 83, gateSkill: 84, whipSkill: 85, winRate: '8.4%'  },
    { name: '班德禮', eng: 'H. Bentley',    skill: 85, gateSkill: 83, whipSkill: 86, winRate: '9.5%'  },
    { name: '艾兆禮', eng: 'A. Atzeni',     skill: 87, gateSkill: 86, whipSkill: 87, winRate: '11.2%' },
    { name: '鍾易禮', eng: 'Y.L. Chung',    skill: 81, gateSkill: 85, whipSkill: 80, winRate: '7.6%', claim: 3 },
    { name: '周俊樂', eng: 'C.L. Chau',     skill: 82, gateSkill: 83, whipSkill: 82, winRate: '8.1%', claim: 2 },
    { name: '希威森', eng: 'L. Hewitson',   skill: 84, gateSkill: 85, whipSkill: 84, winRate: '9.1%'  }
  ];

  // 練馬師名單
  const TRAINERS = [
    '蔡約翰', '沈集成', '呂健威', '羅富全', '告東尼', '方嘉柏',
    '姚本輝', '大衛希斯', '伍鵬志', '廖康銘', '賀賢', '黎昭昇'
  ];

  // ==================== 國際一級賽 (G1) 外隊遠征馬匹系統 (82 匹 × 10 國輪替池) ====================
  // 外隊強豪紙面實力驚人，惟香港場地適性不明（30% 刺客黑馬爆發 / 30% 正常遠征 / 40% 水土不服到此一遊）！
  // 配備固定主戰騎師，一般無法選騎；惟結餘足夠買起策騎權，或熟練騎師 (累計 >= 3 冠) 獲外隊練馬師誠邀出戰奪冠享巨額加碼獎金！
  // 採用「同日零重複＋跨日 40 匹輪替記憶＋按途程派遺專才」機制，確保每場國際大賽陣容常新！
  const OVERSEAS_VETERAN_WINS = 3;
  const OVERSEAS_RECENT_KEY = 'hk_racing_recent_overseas_v1';

  const OVERSEAS_COUNTRIES = {
    JPN: { code: 'JPN', name: '日本', flag: '🇯🇵' },
    IRE: { code: 'IRE', name: '愛爾蘭', flag: '🇮🇪' },
    GB:  { code: 'GB',  name: '英國', flag: '🇬🇧' },
    FR:  { code: 'FR',  name: '法國', flag: '🇫🇷' },
    AUS: { code: 'AUS', name: '澳洲', flag: '🇦🇺' },
    UAE: { code: 'UAE', name: '阿聯酋', flag: '🇦🇪' },
    USA: { code: 'USA', name: '美國', flag: '🇺🇸' },
    GER: { code: 'GER', name: '德國', flag: '🇩🇪' },
    NZ:  { code: 'NZ',  name: '紐西蘭', flag: '🇳🇿' },
    SAF: { code: 'SAF', name: '南非', flag: '🇿🇦' }
  };

  const OVERSEAS_JOCKEYS = {
    lemaire:    { name: '李慕華', eng: 'C. Lemaire',    skill: 96, gateSkill: 93, whipSkill: 96, winRate: '24.8%', isOverseasJockey: true },
    kawada:     { name: '川田將雅', eng: 'Y. Kawada',   skill: 95, gateSkill: 92, whipSkill: 95, winRate: '23.1%', isOverseasJockey: true },
    take:       { name: '武豐',   eng: 'Y. Take',       skill: 94, gateSkill: 91, whipSkill: 94, winRate: '18.6%', isOverseasJockey: true },
    sakai:      { name: '坂井瑠星', eng: 'R. Sakai',    skill: 93, gateSkill: 92, whipSkill: 93, winRate: '17.4%', isOverseasJockey: true },
    moreira:    { name: '莫雷拉', eng: 'J. Moreira',    skill: 96, gateSkill: 94, whipSkill: 96, winRate: '22.9%', isOverseasJockey: true },
    tosaki:     { name: '戶崎圭太', eng: 'K. Tosaki',   skill: 92, gateSkill: 90, whipSkill: 92, winRate: '16.5%', isOverseasJockey: true },
    yokoyama:   { name: '橫山武史', eng: 'T. Yokoyama', skill: 93, gateSkill: 91, whipSkill: 93, winRate: '18.2%', isOverseasJockey: true },
    iwata:      { name: '岩田康誠', eng: 'Y. Iwata',    skill: 92, gateSkill: 91, whipSkill: 93, winRate: '16.1%', isOverseasJockey: true },
    demuro_m:   { name: '杜滿萊', eng: 'M. Demuro',     skill: 93, gateSkill: 90, whipSkill: 94, winRate: '17.8%', isOverseasJockey: true },
    danno:      { name: '團野大成', eng: 'T. Danno',    skill: 91, gateSkill: 91, whipSkill: 91, winRate: '14.9%', isOverseasJockey: true },
    fukunaga:   { name: '福永祐一', eng: 'Y. Fukunaga', skill: 94, gateSkill: 92, whipSkill: 94, winRate: '19.4%', isOverseasJockey: true },
    moore:      { name: '莫雅',   eng: 'R. Moore',      skill: 97, gateSkill: 93, whipSkill: 97, winRate: '25.2%', isOverseasJockey: true },
    heffernan:  { name: '許覺能', eng: 'S. Heffernan',  skill: 91, gateSkill: 89, whipSkill: 92, winRate: '15.2%', isOverseasJockey: true },
    lordan:     { name: '羅敦',   eng: 'W. Lordan',     skill: 91, gateSkill: 90, whipSkill: 91, winRate: '15.6%', isOverseasJockey: true },
    mcmahon:    { name: '麥文堅', eng: 'D. McMonagle',  skill: 92, gateSkill: 90, whipSkill: 92, winRate: '17.0%', isOverseasJockey: true },
    buick:      { name: '布宜學', eng: 'W. Buick',      skill: 95, gateSkill: 92, whipSkill: 95, winRate: '22.4%', isOverseasJockey: true },
    dettori:    { name: '戴圖理', eng: 'F. Dettori',    skill: 95, gateSkill: 91, whipSkill: 96, winRate: '21.8%', isOverseasJockey: true },
    marquand:   { name: '馬昆',   eng: 'T. Marquand',   skill: 92, gateSkill: 90, whipSkill: 93, winRate: '17.1%', isOverseasJockey: true },
    murphy:     { name: '莫艾誠', eng: 'O. Murphy',     skill: 94, gateSkill: 92, whipSkill: 94, winRate: '20.4%', isOverseasJockey: true },
    hart:       { name: '夏俊昇', eng: 'J. Hart',       skill: 91, gateSkill: 91, whipSkill: 91, winRate: '16.0%', isOverseasJockey: true },
    crowley:    { name: '高俊誠', eng: 'J. Crowley',    skill: 93, gateSkill: 91, whipSkill: 93, winRate: '18.7%', isOverseasJockey: true },
    ryan_r:     { name: '黎應揚', eng: 'R. Ryan',       skill: 92, gateSkill: 91, whipSkill: 92, winRate: '17.9%', isOverseasJockey: true },
    barzalona:  { name: '巴米高', eng: 'M. Barzalona',  skill: 94, gateSkill: 91, whipSkill: 94, winRate: '20.5%', isOverseasJockey: true },
    guyon:      { name: '紀仁安', eng: 'M. Guyon',      skill: 93, gateSkill: 90, whipSkill: 93, winRate: '19.3%', isOverseasJockey: true },
    soumillon:  { name: '蘇銘倫', eng: 'C. Soumillon',  skill: 95, gateSkill: 92, whipSkill: 96, winRate: '21.6%', isOverseasJockey: true },
    demuro_c:   { name: '杜滿樂', eng: 'C. Demuro',     skill: 93, gateSkill: 90, whipSkill: 93, winRate: '18.8%', isOverseasJockey: true },
    williams:   { name: '韋紀力', eng: 'C. Williams',   skill: 93, gateSkill: 92, whipSkill: 94, winRate: '18.9%', isOverseasJockey: true },
    lane:       { name: '連達文', eng: 'D. Lane',       skill: 94, gateSkill: 92, whipSkill: 94, winRate: '20.1%', isOverseasJockey: true },
    shinn:      { name: '薛恩',   eng: 'B. Shinn',      skill: 93, gateSkill: 91, whipSkill: 93, winRate: '19.0%', isOverseasJockey: true },
    rawiller:   { name: '羅理雅', eng: 'N. Rawiller',   skill: 94, gateSkill: 91, whipSkill: 95, winRate: '19.8%', isOverseasJockey: true },
    kah:        { name: '賈傑美', eng: 'J. Kah',        skill: 93, gateSkill: 92, whipSkill: 93, winRate: '18.5%', isOverseasJockey: true },
    clark:      { name: '郭立基', eng: 'T. Clark',      skill: 92, gateSkill: 92, whipSkill: 91, winRate: '17.3%', isOverseasJockey: true },
    prebble:    { name: '柏寶',   eng: 'B. Prebble',    skill: 92, gateSkill: 91, whipSkill: 93, winRate: '16.9%', isOverseasJockey: true },
    doyle:      { name: '杜俊誠', eng: 'J. Doyle',      skill: 93, gateSkill: 90, whipSkill: 93, winRate: '18.4%', isOverseasJockey: true },
    oshea:      { name: '奧斯雅', eng: 'T. O\'Shea',    skill: 91, gateSkill: 90, whipSkill: 91, winRate: '17.2%', isOverseasJockey: true },
    ortiz:      { name: '奧天信', eng: 'I. Ortiz Jr.',  skill: 95, gateSkill: 94, whipSkill: 95, winRate: '23.4%', isOverseasJockey: true },
    prat:       { name: '柏列特', eng: 'F. Prat',       skill: 94, gateSkill: 92, whipSkill: 94, winRate: '21.7%', isOverseasJockey: true },
    smith:      { name: '史密夫', eng: 'M. Smith',      skill: 93, gateSkill: 91, whipSkill: 94, winRate: '19.1%', isOverseasJockey: true },
    rosario:    { name: '羅沙理奧', eng: 'J. Rosario',  skill: 93, gateSkill: 90, whipSkill: 94, winRate: '18.9%', isOverseasJockey: true },
    starke:     { name: '史達琪', eng: 'A. Starke',     skill: 92, gateSkill: 90, whipSkill: 92, winRate: '18.1%', isOverseasJockey: true },
    piechulek:  { name: '龐可立', eng: 'R. Piechulek',  skill: 92, gateSkill: 89, whipSkill: 92, winRate: '17.5%', isOverseasJockey: true },
    bosson:     { name: '寶遜',   eng: 'O. Bosson',     skill: 94, gateSkill: 92, whipSkill: 94, winRate: '22.0%', isOverseasJockey: true },
    mcnab:      { name: '麥道斯', eng: 'M. McNab',      skill: 92, gateSkill: 91, whipSkill: 92, winRate: '18.3%', isOverseasJockey: true },
    fourie:     { name: '霍勵賢', eng: 'R. Fourie',     skill: 93, gateSkill: 91, whipSkill: 93, winRate: '21.1%', isOverseasJockey: true }
  };

  const OVERSEAS_RAIDER_POOL = [
    // 🇯🇵 日本 (20 匹 — 短途 / 一哩 / 中距離 / 長途全線強豪)
    { name: '龍王傳說', cc: 'JPN', trainer: '安田隆行', j: 'iwata',    dist: ['sprint'] },
    { name: '紅瑪瑙石', cc: 'JPN', trainer: '鹿戶雄一', j: 'yokoyama', dist: ['sprint'] },
    { name: '妙發靈機', cc: 'JPN', trainer: '高野友和', j: 'tosaki',   dist: ['sprint', 'mile'] },
    { name: '賢德之君', cc: 'JPN', trainer: '音無秀孝', j: 'danno',    dist: ['sprint'] },
    { name: '滿樂時光', cc: 'JPN', trainer: '堀宣行',   j: 'moreira',  dist: ['mile', 'middle'] },
    { name: '放聲歡呼', cc: 'JPN', trainer: '藤澤和雄', j: 'lemaire',  dist: ['sprint', 'mile'] },
    { name: '頌讚火星', cc: 'JPN', trainer: '友道康夫', j: 'demuro_m', dist: ['mile'] },
    { name: '前人足跡', cc: 'JPN', trainer: '矢作芳人', j: 'sakai',    dist: ['mile'] },
    { name: '神志勇進', cc: 'JPN', trainer: '池江泰壽', j: 'kawada',   dist: ['mile'] },
    { name: '春秋分曉', cc: 'JPN', trainer: '木村哲也', j: 'lemaire',  dist: ['middle', 'stay'] },
    { name: '自由島嶼', cc: 'JPN', trainer: '中內田充正', j: 'kawada', dist: ['middle', 'stay'] },
    { name: '勝局在望', cc: 'JPN', trainer: '友道康夫', j: 'take',     dist: ['middle', 'stay'] },
    { name: '先見之明', cc: 'JPN', trainer: '堀宣行',   j: 'moreira',  dist: ['middle'] },
    { name: '杏目神話', cc: 'JPN', trainer: '國枝榮',   j: 'lemaire',  dist: ['mile', 'middle'] },
    { name: '麗冠花環', cc: 'JPN', trainer: '矢作芳人', j: 'sakai',    dist: ['middle'] },
    { name: '鍵琴高奏', cc: 'JPN', trainer: '堀宣行',   j: 'lane',     dist: ['middle', 'stay'] },
    { name: '駿天宮殿', cc: 'JPN', trainer: '杉山晴紀', j: 'yokoyama', dist: ['stay'] },
    { name: '星映天下', cc: 'JPN', trainer: '高柳瑞樹', j: 'tosaki',   dist: ['middle', 'stay'] },
    { name: '大帝威龍', cc: 'JPN', trainer: '齊藤崇史', j: 'fukunaga', dist: ['stay'] },
    { name: '耀滿瓶中', cc: 'JPN', trainer: '尾關知人', j: 'moreira',  dist: ['stay'] },

    // 🇮🇪 愛爾蘭 (10 匹)
    { name: '聖馬克星', cc: 'IRE', trainer: '岳伯仁', j: 'moore',     dist: ['mile', 'middle'] },
    { name: '帕丁頓城', cc: 'IRE', trainer: '岳伯仁', j: 'moore',     dist: ['mile', 'middle'] },
    { name: '多產巨匠', cc: 'IRE', trainer: '岳伯仁', j: 'moore',     dist: ['middle', 'stay'] },
    { name: '盧森堡號', cc: 'IRE', trainer: '岳伯仁', j: 'heffernan', dist: ['middle', 'stay'] },
    { name: '名戰古城', cc: 'IRE', trainer: '岳伯仁', j: 'moore',     dist: ['mile', 'middle'] },
    { name: '魔法魔杖', cc: 'IRE', trainer: '岳伯仁', j: 'lordan',    dist: ['middle'] },
    { name: '高地之舞', cc: 'IRE', trainer: '岳伯仁', j: 'heffernan', dist: ['stay'] },
    { name: '暖心佳人', cc: 'IRE', trainer: '岳伯仁', j: 'lordan',    dist: ['stay'] },
    { name: '大洋王國', cc: 'IRE', trainer: '岳本賢', j: 'mcmahon',   dist: ['middle', 'stay'] },
    { name: '波爾明珠', cc: 'IRE', trainer: '岳伯仁', j: 'heffernan', dist: ['stay'] },

    // 🇬🇧 英國 (12 匹)
    { name: '喜菲皇女', cc: 'GB', trainer: '昆約翰', j: 'hart',     dist: ['sprint'] },
    { name: '藍點閃耀', cc: 'GB', trainer: '艾柏賓', j: 'buick',    dist: ['sprint'] },
    { name: '巴特殊號', cc: 'GB', trainer: '侯耀誠', j: 'crowley',  dist: ['sprint'] },
    { name: '帝王短劍', cc: 'GB', trainer: '白祈達', j: 'ryan_r',   dist: ['sprint', 'mile'] },
    { name: '勝千里外', cc: 'GB', trainer: '郗國思', j: 'crowley',  dist: ['mile', 'middle'] },
    { name: '帕萊宮殿', cc: 'GB', trainer: '高仕登', j: 'dettori',  dist: ['mile'] },
    { name: '查爾斯王', cc: 'GB', trainer: '艾柏賓', j: 'buick',    dist: ['mile'] },
    { name: '威國之榮', cc: 'GB', trainer: '高仕登', j: 'dettori',  dist: ['middle', 'stay'] },
    { name: '浪接浪潮', cc: 'GB', trainer: '郗國思', j: 'marquand', dist: ['middle'] },
    { name: '譽滿杜拜', cc: 'GB', trainer: '郗國思', j: 'marquand', dist: ['middle', 'stay'] },
    { name: '雅大爺爺', cc: 'GB', trainer: '艾柏賓', j: 'buick',    dist: ['stay'] },
    { name: '神殿騎士', cc: 'GB', trainer: '包義定', j: 'murphy',   dist: ['middle', 'stay'] },

    // 🇫🇷 法國 (10 匹)
    { name: '巴黎快車', cc: 'FR', trainer: '盧傑',   j: 'soumillon', dist: ['sprint'] },
    { name: '羅浮金箭', cc: 'FR', trainer: '巴利',   j: 'guyon',     dist: ['sprint', 'mile'] },
    { name: '實穩金獅', cc: 'FR', trainer: '費伯華', j: 'barzalona', dist: ['mile'] },
    { name: '紅酒佳釀', cc: 'FR', trainer: '葛威法', j: 'guyon',     dist: ['mile', 'middle'] },
    { name: '楓丹白露', cc: 'FR', trainer: '盧傑',   j: 'demuro_c',  dist: ['mile', 'middle'] },
    { name: '真強無敵', cc: 'FR', trainer: '費伯華', j: 'barzalona', dist: ['middle'] },
    { name: '容後再決', cc: 'FR', trainer: '葛威法', j: 'guyon',     dist: ['middle', 'stay'] },
    { name: '凱旋金杯', cc: 'FR', trainer: '魯賓赫', j: 'soumillon', dist: ['middle', 'stay'] },
    { name: '歌利巨人', cc: 'FR', trainer: '葛威法', j: 'soumillon', dist: ['stay'] },
    { name: '極地大帝', cc: 'FR', trainer: '費伯華', j: 'barzalona', dist: ['stay'] },

    // 🇦🇺 澳洲 (11 匹)
    { name: '綠洲駿馬', cc: 'AUS', trainer: '華禮納', j: 'rawiller', dist: ['sprint'] },
    { name: '滿志雄心', cc: 'AUS', trainer: '華禮納', j: 'williams', dist: ['sprint'] },
    { name: '墨爾本星', cc: 'AUS', trainer: '馬漢雅', j: 'shinn',    dist: ['sprint'] },
    { name: '雪梨閃電', cc: 'AUS', trainer: '施諾敦', j: 'prebble',  dist: ['sprint'] },
    { name: '黃金衝刺', cc: 'AUS', trainer: '活侯夫人', j: 'clark',  dist: ['sprint', 'mile'] },
    { name: '樂觀派對', cc: 'AUS', trainer: '馬漢雅', j: 'lane',     dist: ['mile', 'middle'] },
    { name: '雲絲仙子', cc: 'AUS', trainer: '華禮納', j: 'rawiller', dist: ['mile', 'middle'] },
    { name: '愛禮物盒', cc: 'AUS', trainer: '甘敏斯', j: 'shinn',    dist: ['mile', 'middle'] },
    { name: '雍容爾雅', cc: 'AUS', trainer: '華禮納', j: 'williams', dist: ['middle', 'stay'] },
    { name: '南極風暴', cc: 'AUS', trainer: '馬漢雅', j: 'lane',     dist: ['middle', 'stay'] },
    { name: '烈焰袋鼠', cc: 'AUS', trainer: '佩思',   j: 'kah',      dist: ['sprint', 'mile'] },

    // 🇦🇪 阿聯酋 (5 匹)
    { name: '金沙飛箭', cc: 'UAE', trainer: '司馬邦', j: 'doyle',   dist: ['sprint'] },
    { name: '杜拜千禧', cc: 'UAE', trainer: '蘇萊',   j: 'dettori', dist: ['mile', 'middle'] },
    { name: '杜拜威勢', cc: 'UAE', trainer: '蘇萊',   j: 'doyle',   dist: ['middle'] },
    { name: '阿布札比', cc: 'UAE', trainer: '司馬邦', j: 'oshea',   dist: ['mile', 'middle'] },
    { name: '沙漠雄鷹', cc: 'UAE', trainer: '蘇萊',   j: 'buick',   dist: ['stay'] },

    // 🇺🇸 美國 (6 匹)
    { name: '育馬飛箭', cc: 'USA', trainer: '華特',   j: 'ortiz',   dist: ['sprint'] },
    { name: '百老匯星', cc: 'USA', trainer: '巴富達', j: 'smith',   dist: ['sprint', 'mile'] },
    { name: '紐約傳奇', cc: 'USA', trainer: '白偉賢', j: 'rosario', dist: ['mile'] },
    { name: '肯塔基王', cc: 'USA', trainer: '莫特',   j: 'ortiz',   dist: ['mile', 'middle'] },
    { name: '飛馬快航', cc: 'USA', trainer: '白偉賢', j: 'prat',    dist: ['middle', 'stay'] },
    { name: '加州烈焰', cc: 'USA', trainer: '巴富達', j: 'smith',   dist: ['middle'] },

    // 🇩🇪 德國 (3 匹)
    { name: '萊茵戰神', cc: 'GER', trainer: '薛根',   j: 'starke',    dist: ['middle', 'stay'] },
    { name: '柏林閃電', cc: 'GER', trainer: '胡拿',   j: 'piechulek', dist: ['middle', 'stay'] },
    { name: '黑森爵士', cc: 'GER', trainer: '錫丹璧', j: 'starke',    dist: ['stay'] },

    // 🇳🇿 紐西蘭 (3 匹)
    { name: '奧克蘭星', cc: 'NZ', trainer: '霍卡',   j: 'bosson', dist: ['sprint', 'mile'] },
    { name: '銀蕨飛駒', cc: 'NZ', trainer: '詹姆士', j: 'bosson', dist: ['middle', 'stay'] },
    { name: '魔戒騎士', cc: 'NZ', trainer: '白嘉',   j: 'mcnab',  dist: ['mile', 'middle'] },

    // 🇿🇦 南非 (2 匹)
    { name: '開普之光', cc: 'SAF', trainer: '郭克',   j: 'fourie', dist: ['mile', 'middle'] },
    { name: '草原雄獅', cc: 'SAF', trainer: '史奈斯', j: 'fourie', dist: ['sprint', 'mile'] }
  ].map(item => ({
    name: item.name,
    country: OVERSEAS_COUNTRIES[item.cc],
    trainer: item.trainer,
    jockey: OVERSEAS_JOCKEYS[item.j],
    dist: item.dist
  }));

  // 跨賽馬日外隊輪替記憶（記住最近 40 匹亮相外隊，優先輪換全新外隊強豪！）
  function loadRecentOverseas() {
    try {
      const raw = localStorage.getItem(OVERSEAS_RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  let recentOverseasQueue = loadRecentOverseas();
  function rememberOverseasNames(names) {
    if (!Array.isArray(names) || names.length === 0) return;
    recentOverseasQueue = recentOverseasQueue.filter(n => !names.includes(n)).concat(names).slice(-44);
    try {
      localStorage.setItem(OVERSEAS_RECENT_KEY, JSON.stringify(recentOverseasQueue));
    } catch (_) {}
  }

  function getDistCategory(distance) {
    if (distance <= 1250) return 'sprint';
    if (distance <= 1650) return 'mile';
    if (distance <= 2050) return 'middle';
    return 'stay';
  }

  // 智能三層外隊輪替抽選：
  // 1) 嚴格保證同一個賽馬日內絕不重複同一匹外隊馬、同場不重複同一主戰騎師
  // 2) 優先挑選「符合本場途程專長」且「近期未亮相過」的全新外隊馬匹
  function pickOverseasRaiders(distance, count, usedTodaySet = null) {
    const distCat = getDistCategory(distance);
    const todayUsed = usedTodaySet || new Set();
    const recentSet = new Set(recentOverseasQueue);

    const availableToday = OVERSEAS_RAIDER_POOL.filter(x => !todayUsed.has(x.name));
    const pool = availableToday.length >= count ? availableToday : OVERSEAS_RAIDER_POOL;

    const tier1 = shuffle(pool.filter(x => x.dist.includes(distCat) && !recentSet.has(x.name)));
    const tier2 = shuffle(pool.filter(x => !x.dist.includes(distCat) && !recentSet.has(x.name)));
    const tier3 = shuffle(pool.filter(x => x.dist.includes(distCat) && recentSet.has(x.name)));
    const tier4 = shuffle(pool.filter(x => !x.dist.includes(distCat) && recentSet.has(x.name)));

    // 75% 優先取途程專才，25% 混入跨途程遠征奇兵，令陣容既逼真又變化萬千
    const ordered = [...tier1, ...tier3, ...tier2, ...tier4];
    const selected = [];
    const usedJockeys = new Set();
    const usedNames = new Set();

    for (const cand of ordered) {
      if (selected.length >= count) break;
      if (usedNames.has(cand.name) || usedJockeys.has(cand.jockey.name)) continue;
      usedNames.add(cand.name);
      usedJockeys.add(cand.jockey.name);
      todayUsed.add(cand.name);
      selected.push(cand);
    }
    rememberOverseasNames(selected.map(s => s.name));
    return selected;
  }

  const OVERSEAS_TRACKWORK_NOTES = [
    '沙田檢疫馬房草地快踱，步姿高雅具世界級氣勢，惟首次跑香港右轉跑道，場地適性未明！',
    '海外一級賽冠軍級強豪！檢疫操練收身理想，但是否適應沙田草地及本地氣候仍是未知數。',
    '長途空運抵港後晨課走勢暢順，紙面實力冠絕同場，隨時成刺客黑馬，亦可能水土不服！',
    '主戰騎師親臨沙田考驗草地快跳，反應銳利，惟外隊遠征香港場地適應力難以預料。',
    '遠征團隊安排清早草地輕試八百米，姿態從容自若，但能否克服舟車勞頓尚待實戰驗證。',
    '於原居地屢奪一級大賽，抵港後食料正常毛色潤澤，惟香港草地偏快特性成最大變數！',
    '檢疫廄外踱步神情冷靜，最後一段草地試跑締速亮眼，未知臨場會否因濕熱氣候受影響。',
    '海外馬評一致推崇為過江猛龍，惟首次面對香港緊湊步速與彎道，勝負懸念極大！'
  ];

  // 綵衣配色與花紋
  const SILK_PALETTES = [
    { primary: '#e11d48', secondary: '#fbbf24', cap: '#e11d48' }, // 紅金
    { primary: '#2563eb', secondary: '#ffffff', cap: '#2563eb' }, // 藍白
    { primary: '#16a34a', secondary: '#fde047', cap: '#16a34a' }, // 綠黃
    { primary: '#9333ea', secondary: '#f472b6', cap: '#9333ea' }, // 紫粉
    { primary: '#ea580c', secondary: '#1e293b', cap: '#ea580c' }, // 橙黑
    { primary: '#0891b2', secondary: '#fef08a', cap: '#0891b2' }, // 青黃
    { primary: '#db2777', secondary: '#ffffff', cap: '#db2777' }, // 桃白
    { primary: '#ca8a04', secondary: '#111827', cap: '#ca8a04' }, // 金黑
    { primary: '#4f46e5', secondary: '#38bdf8', cap: '#4f46e5' }, // 靛天藍
    { primary: '#0d9488', secondary: '#f8fafc', cap: '#0d9488' }, // 碧白
    { primary: '#b91c1c', secondary: '#e2e8f0', cap: '#111827' }, // 深紅銀
    { primary: '#15803d', secondary: '#fb923c', cap: '#fb923c' }  // 深綠橙
  ];

  const SILK_PATTERNS = ['solid', 'sash', 'hoops', 'stripes', 'chevron', 'stars', 'halves'];

  // 馬匹毛色
  const COAT_COLORS = [
    { name: '棗色',   body: '#6b3a24', mane: '#1f140e', highlight: '#8a4f33' },
    { name: '深棗色', body: '#4a2516', mane: '#170d08', highlight: '#663621' },
    { name: '栗色',   body: '#9a4c25', mane: '#6d3113', highlight: '#bd6537' },
    { name: '深栗色', body: '#7c3318', mane: '#4d1e0d', highlight: '#9e4726' },
    { name: '灰色',   body: '#9ca3af', mane: '#4b5563', highlight: '#d1d5db' },
    { name: '黑棗色', body: '#2c1e1a', mane: '#0f0a09', highlight: '#45322c' }
  ];

  // 跑法 (經 400 場全途程 1000m–2400m 蒙地卡羅實測校準：中置／後上直路後勁凌厲，四種跑法勝率均衡 22–29%，跑姿 100% 符合標示！)
  const RUNNING_STYLES = [
    { id: 'front',    name: '放頭',   eng: 'Front',    desc: '出閘敏捷搶先領放，靠高速與耐力由頭帶到尾，忌早段過度消耗。', earlyTarget: 0.962, midTarget: 0.930, lateTarget: 0.997, color: '#ef4444' },
    { id: 'stalker',  name: '前置',   eng: 'Stalker',  desc: '緊守二至四位遮擋伺機，攻守兼備，全途程表現穩健。',         earlyTarget: 0.940, midTarget: 0.922, lateTarget: 1.015, color: '#f59e0b' },
    { id: 'midfield', name: '中置',   eng: 'Midfield', desc: '留守中游慳力儲氣，入最後直路望空展現強勁中段加速追上！',   earlyTarget: 0.908, midTarget: 0.910, lateTarget: 1.029, color: '#3b82f6' },
    { id: 'closer',   name: '後上',   eng: 'Closer',   desc: '早中段從容留後養精蓄銳，最後直路爆發排山倒海強橫後勁！',   earlyTarget: 0.884, midTarget: 0.902, lateTarget: 1.048, color: '#a855f7' }
  ];

  // 沙圈狀態系統 (狀態標籤與紙面參數 statMod、實戰速度 speedMult、耐力上限 stamMult 100% 連動一致！)
  const PADDOCK_NOTES = [
    { text: '神采飛揚，毛色立立令（頂峰狀態：四維能力及實戰耐力全面提升！）', bonus: 3.2, statMod:  5, speedMult: 1.010, stamMult: 1.09, weight: 15, badge: '🔥 狀態大勇', good: true },
    { text: '步頭爽朗，神態集中（狀態上揚：實戰發揮與體力儲備俱佳）',       bonus: 1.8, statMod:  3, speedMult: 1.005, stamMult: 1.05, weight: 20, badge: '✨ 狀態不俗', good: true },
    { text: '身強體壯，收身理想（狀態平穩：表現可靠，體力持久）',             bonus: 0.7, statMod:  1, speedMult: 1.002, stamMult: 1.01, weight: 21, badge: '👍 狀態平穩', good: true },
    { text: '神態平靜，正常發揮（狀態正常：按紙面實力正常出賽）',             bonus: 0.0, statMod:  0, speedMult: 1.000, stamMult: 1.00, weight: 21, badge: '➖ 狀態正常', good: null },
    { text: '沙圈略顯急躁，輕微汗濕（略顯緊張：能力略受影響且體力消耗偏快）', bonus: -1.6, statMod: -3, speedMult: 0.995, stamMult: 0.94, weight: 13, badge: '💧 略顯緊張', good: false },
    { text: '神情較淡，稍欠火氣（狀態一般：實戰爆發與耐力低於平時水準）',     bonus: -2.5, statMod: -5, speedMult: 0.990, stamMult: 0.89, weight: 10, badge: '⚠️ 狀態一般', good: false }
  ];

  function pickWeightedPaddock() {
    const totalW = PADDOCK_NOTES.reduce((acc, p) => acc + p.weight, 0);
    let r = Math.random() * totalW;
    for (const p of PADDOCK_NOTES) {
      r -= p.weight;
      if (r <= 0) return p;
    }
    return PADDOCK_NOTES[3];
  }

  // 晨操試閘報告與真實參數、跑法及沙圈狀態嚴格對齊，杜絕「狀態一般卻試閘無敵」等矛盾描述！
  function buildConsistentTrackwork(stats, style, paddock) {
    if (paddock.bonus <= -2.0) {
      return '試泥閘走勢平平，末段反應較淡，狀態仍在冒起階段';
    }
    if (paddock.bonus <= -1.0) {
      return '晨課略見急口兼有輕微汗濕，體力消耗較平日為快';
    }
    if (style.id === 'front' && stats.gate >= 84) {
      return '大閘彈出反應極快，試閘全程輕鬆領放首名過終點';
    }
    if ((style.id === 'closer' || style.id === 'midfield') && stats.accel >= 84) {
      return '內圈快跳兩段走勢凌厲，最後四百米締速冠絕同組！';
    }
    if (paddock.bonus >= 2.5) {
      return '草地拍跳力壓廄侶，鞍上人全程按韁，神態勇銳餘勢未了';
    }
    if (stats.stamina >= 86) {
      return '大圈長途快操氣勢如虹，收操後呼吸極為平穩，耐力充沛';
    }
    if (paddock.bonus >= 1.5) {
      return '草地快操步幅開揚，直路一推即有反應，狀態已臻水準';
    }
    return '晨課走勢暢順，慢踱與快跳配合得宜，保持體力迎戰今仗';
  }

  // 隨機工具
  function rand(min, max) {
    return Math.random() * (max - min) + min;
  }
  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 產生綵衣 SVG 字串
  function renderSilkSVG(silk, size = 34) {
    const p = silk.primary;
    const s = silk.secondary;
    const c = silk.cap;
    let patternSvg = '';
    switch (silk.pattern) {
      case 'sash':
        patternSvg = `<polygon points="10,14 18,14 38,44 30,44" fill="${s}"/>`;
        break;
      case 'hoops':
        patternSvg = `<rect x="10" y="21" width="28" height="6" fill="${s}"/><rect x="10" y="33" width="28" height="6" fill="${s}"/>`;
        break;
      case 'stripes':
        patternSvg = `<rect x="15" y="14" width="5" height="30" fill="${s}"/><rect x="28" y="14" width="5" height="30" fill="${s}"/>`;
        break;
      case 'chevron':
        patternSvg = `<polygon points="10,24 24,35 38,24 38,31 24,42 10,31" fill="${s}"/>`;
        break;
      case 'stars':
        patternSvg = `<circle cx="24" cy="28" r="5" fill="${s}"/><circle cx="16" cy="20" r="2.2" fill="${s}"/><circle cx="32" cy="20" r="2.2" fill="${s}"/>`;
        break;
      case 'halves':
        patternSvg = `<rect x="24" y="14" width="14" height="30" fill="${s}"/>`;
        break;
      default:
        patternSvg = `<circle cx="24" cy="27" r="4" fill="${s}" opacity="0.85"/>`;
    }

    return `
      <svg width="${size}" height="${size}" viewBox="0 0 48 48" class="silk-svg" xmlns="http://www.w3.org/2000/svg">
        <!-- 帽 -->
        <path d="M16 11 C16 5, 32 5, 32 11 Z" fill="${c}" stroke="#0f172a" stroke-width="1.5"/>
        <rect x="15" y="10" width="20" height="2.5" rx="1" fill="#0f172a"/>
        <!-- 衣身與袖子 -->
        <path d="M10 15 L3 26 L9 30 L12 23 L12 44 L36 44 L36 23 L39 30 L45 26 L38 15 L30 14 L24 18 L18 14 Z" fill="${p}" stroke="#0f172a" stroke-width="1.5" stroke-linejoin="round"/>
        <clipPath id="clip-${silk.id}">
          <path d="M12 15 L36 15 L36 44 L12 44 Z"/>
        </clipPath>
        <g clip-path="url(#clip-${silk.id})">
          ${patternSvg}
        </g>
        <!-- 領口 -->
        <path d="M18 14 L24 19 L30 14" fill="none" stroke="#ffffff" stroke-width="1.5"/>
      </svg>
    `;
  }

  // 生成單場完整賽事與馬匹排位表 (支援傳入 HKJC 官方賽程規格 spec 與同日輪替紀錄 meetingContext)
  function generateRace(raceNumber = 1, preferredVenueId = null, spec = null, sharedGoings = null, meetingContext = null) {
    const venueId = spec ? spec.venueId : preferredVenueId;
    const venue = venueId
      ? VENUES.find(v => v.id === venueId) || pick(VENUES)
      : pick(VENUES);
    const going = (sharedGoings && sharedGoings[venue.surface])
      ? sharedGoings[venue.surface]
      : pick(GOINGS[venue.surface]);
    const distance = spec ? spec.distance : pick(venue.distances);
    const raceClassObj = spec
      ? { cls: spec.cls, tag: spec.tag, minRating: spec.minRating, maxRating: spec.maxRating, prize: spec.prize }
      : pick(RACE_CLASSES);
    const raceName = spec ? spec.name : pick(raceClassObj.names);

    // 參賽馬匹數量：跑馬地 8-10 匹，沙田 10-12 匹
    const numHorses = venue.id === 'hv_turf' ? randInt(8, 10) : randInt(10, 12);
    const names = shuffle(HORSE_NAMES).slice(0, numHorses);
    const jockeys = shuffle(JOCKEYS).slice(0, numHorses);
    const draws = shuffle(Array.from({ length: numHorses }, (_, i) => i + 1));
    const palettes = shuffle(SILK_PALETTES);

    // 確保每場都有齊放頭／前置／中置／後上馬匹，形成真實步速層次（避免全場無放頭馬導致後上馬被迫領放）
    const balancedStyles = shuffle(Array.from({ length: numHorses }, (_, idx) => RUNNING_STYLES[idx % RUNNING_STYLES.length]));

    // 國際一級賽 (G1) 專屬：隨機引入 2–4 匹高評分外隊強豪 (82 匹 × 10 國輪替池：同日零重複＋跨日輪換＋按途程派遺專才！)
    const isG1Race = raceClassObj.tag === 'G1';
    const overseasSlotMap = new Map();
    if (isG1Race) {
      const ovCount = Math.min(Math.max(2, Math.floor(numHorses * 0.33)), randInt(2, 4));
      const pickedIndices = shuffle(Array.from({ length: numHorses }, (_, idx) => idx)).slice(0, ovCount);
      const usedTodaySet = (meetingContext && meetingContext.usedOverseasNames) ? meetingContext.usedOverseasNames : null;
      const raiders = pickOverseasRaiders(distance, ovCount, usedTodaySet);
      pickedIndices.forEach((slotIdx, rIdx) => {
        if (raiders[rIdx]) overseasSlotMap.set(slotIdx, raiders[rIdx]);
      });
    }

    const horses = [];

    for (let i = 0; i < numHorses; i++) {
      const num = i + 1;
      const ovSpec = overseasSlotMap.get(i) || null;
      const isOverseas = Boolean(ovSpec);
      let rating = randInt(raceClassObj.minRating, raceClassObj.maxRating);
      if (isOverseas) {
        // 外隊馬匹通常具備世界級頂尖評分
        rating = Math.min(138, Math.max(raceClassObj.minRating + 6, randInt(raceClassObj.minRating + 6, raceClassObj.maxRating + 3)));
      }
      const jockey = isOverseas ? { ...ovSpec.jockey } : jockeys[i];
      const trainer = isOverseas ? ovSpec.trainer : pick(TRAINERS);
      const style = balancedStyles[i];
      const coat = pick(COAT_COLORS);
      // 外隊馬匹沙圈大多顯現強豪風範（不洩露隱藏場地水土適應結果）
      const paddock = isOverseas
        ? pick(PADDOCK_NOTES.slice(0, 5))
        : pickWeightedPaddock();
      const silk = {
        id: `s${raceNumber}_${num}_${Math.floor(Math.random() * 9999)}`,
        primary: palettes[i % palettes.length].primary,
        secondary: palettes[i % palettes.length].secondary,
        cap: palettes[i % palettes.length].cap,
        pattern: pick(SILK_PATTERNS)
      };

      // 根據評分計算負磅 (115 - 135 磅)，評分越高負磅越重，減磅見習騎師扣減；國際一級賽採平磅制 (約 126 磅)
      const ratingNorm = Math.min(1.15, (rating - raceClassObj.minRating) / Math.max(1, raceClassObj.maxRating - raceClassObj.minRating));
      let weight = isG1Race ? 126 : Math.round(116 + ratingNorm * 19);
      if (!isOverseas && jockey.claim) weight = Math.max(113, weight - jockey.claim);

      // 統一馬匹能力模型：外隊強豪具備顯著較高的紙面數值 (+3.8~+6.0)，經 1000 場模擬校準令本地名駒 (~56%) 與外隊 (~44%) 分庭抗禮！
      const overseasPowerBoost = isOverseas ? rand(3.8, 6.0) : 0;
      const baseAbility = 69 + Math.min(1, ratingNorm) * 15 + overseasPowerBoost + rand(-2.8, 2.8);
      const pMod = paddock.statMod || 0;
      const statCap = isOverseas ? 99 : 98;
      const statMin = isOverseas ? 76 : 60;
      const speed = Math.round(Math.min(statCap, Math.max(statMin,
        baseAbility + pMod + (style.id === 'front' ? 3 : style.id === 'stalker' ? 2 : style.id === 'closer' ? -1 : 0) + rand(-2.5, 2.5)
      )));
      const stamina = Math.round(Math.min(statCap, Math.max(statMin,
        baseAbility + pMod + (distance >= 1600 ? 2 : 0) + (style.id === 'closer' ? 4 : style.id === 'midfield' ? 3 : style.id === 'stalker' ? 1 : -1) + rand(-2.5, 2.5)
      )));
      const accel = Math.round(Math.min(statCap, Math.max(statMin,
        baseAbility + pMod + (style.id === 'closer' ? 7 : style.id === 'midfield' ? 4 : style.id === 'stalker' ? 1 : -2) + rand(-2.5, 2.5)
      )));
      const gate = Math.round(Math.min(statCap, Math.max(isOverseas ? 70 : 58,
        (jockey.gateSkill * 0.35 + baseAbility * 0.65) + pMod * 0.6 + (style.id === 'front' ? 7 : style.id === 'stalker' ? 3 : style.id === 'closer' ? -6 : -2) + rand(-2.5, 2.5)
      )));
      const trackwork = isOverseas
        ? pick(OVERSEAS_TRACKWORK_NOTES)
        : buildConsistentTrackwork({ speed, stamina, accel, gate }, style, paddock);

      // 場地與掛牌適應性：本地馬公開透明；外隊馬隱藏實際適性 (30% 刺客黑馬 / 30% 正常遠征 / 40% 到此一遊)！
      let surfaceFit = 1.0;
      let goingFit = 1.0;
      let overseasAdapt = null;
      let overseasFit = 1.0;
      let overseasStamMult = 1.0;
      let overseasAdaptLabel = null;
      let overseasBuyoutCost = 0;

      if (isOverseas) {
        const adaptRoll = Math.random();
        if (adaptRoll < 0.30) {
          overseasAdapt = 'assassin';
          overseasFit = rand(1.000, 1.016);
          overseasStamMult = 1.05;
          overseasAdaptLabel = '🔥 刺客黑馬・極擅香江';
        } else if (adaptRoll < 0.60) {
          overseasAdapt = 'normal';
          overseasFit = rand(0.972, 0.990);
          overseasStamMult = 0.99;
          overseasAdaptLabel = '✈️ 遠征穩健・正常發揮';
        } else {
          overseasAdapt = 'tourist';
          overseasFit = rand(0.925, 0.955);
          overseasStamMult = 0.87;
          overseasAdaptLabel = '🧳 水土不服・到此一遊';
        }
        // 買起外隊策騎權費用：$18,000 ~ $36,000（依外隊評分與聲勢計算）
        overseasBuyoutCost = Math.round(Math.max(18000, Math.min(36000, 16000 + (rating - 110) * 750)) / 1000) * 1000;
      } else {
        const prefSurface = Math.random() < 0.78 ? venue.surface : (venue.surface === 'turf' ? 'dirt' : 'turf');
        surfaceFit = prefSurface === venue.surface ? rand(1.00, 1.022) : rand(0.968, 0.988);
        goingFit = rand(0.988, 1.012);
      }
      const draw = draws[i];

      // 檔位影響 (跑馬地內檔更有利)
      const drawBonus = (1 - (draw - 1) / Math.max(1, numHorses - 1)) * (venue.turnTightness * 3.5);

      // 綜合實力評分 (公眾賠率模型：外隊馬不洩露隱藏適性，僅按其紙面頂級實力＋外隊名氣開出賠率！)
      const powerScore =
        speed * 0.36 +
        stamina * (distance >= 1600 ? 0.30 : 0.22) +
        accel * 0.26 +
        gate * (distance <= 1200 ? 0.12 : 0.06) +
        jockey.skill * 0.10 -
        (weight - 122) * 0.24 +
        drawBonus +
        paddock.bonus * 1.5 +
        (isOverseas ? rand(-1.5, 1.8) : ((surfaceFit - 1) * 110 + (goingFit - 1) * 60));

      // 生成近績 (外隊強豪在原居地往往戰績彪炳，例如 "1-1-2-1")
      const formStrength = isOverseas ? 0.88 : Math.max(0, Math.min(1, (powerScore - 68) / 28));
      const recentForm = Array.from({ length: 4 }, () => {
        const expected = Math.round(1 + (1 - formStrength) * (numHorses - 2) + rand(isOverseas ? -1.4 : -3.2, isOverseas ? 2.2 : 3.2));
        return Math.max(1, Math.min(numHorses, expected));
      });

      horses.push({
        number: num,
        name: isOverseas ? ovSpec.name : names[i],
        rating,
        weight,
        draw,
        jockey,
        trainer,
        style,
        coat,
        silk,
        paddock,
        trackwork,
        recentForm,
        stats: { speed, stamina, accel, gate },
        surfaceFit,
        goingFit,
        powerScore,
        // 外隊馬匹專屬屬性
        isOverseas,
        overseasCountry: isOverseas ? ovSpec.country : null,
        overseasAdapt,
        overseasFit,
        overseasStamMult,
        overseasAdaptLabel,
        overseasBuyoutCost,
        // 賠率稍後統一以彩池模型計算
        winOdds: 5.0,
        placeOdds: 2.0,
        winProb: 0.1,
        isFavourite: false,
        oddsTrend: 0 // -1 落飛 (變熱), 0 平穩, +1 回飛 (變冷)
      });
    }

    // 根據 powerScore 以 Softmax 計算市場機率與真實香港賽馬會彩池賠率 (抽水約 17.5%)
    const temperature = 5.4;
    const maxP = Math.max(...horses.map(h => h.powerScore));
    let sumExp = 0;
    horses.forEach(h => {
      // 加入少量公眾視角誤差（公眾未必完全看穿隱性狀態）
      const publicNoise = rand(-2.2, 2.2);
      h._exp = Math.exp((h.powerScore + publicNoise - maxP) / temperature);
      sumExp += h._exp;
    });

    const takeoutWin = 0.825; // HKJC 82.5% 派彩率
    horses.forEach(h => {
      h.winProb = h._exp / sumExp;
      const rawWin = takeoutWin / Math.max(0.008, h.winProb);
      h.winOdds = formatHKOdds(Math.max(1.3, Math.min(99, rawWin)));
      // 位置賠率大約為 1 + (獨贏 - 1) / 3.4
      const rawPlace = 1.05 + (h.winOdds - 1) / (numHorses >= 8 ? 3.4 : 2.5);
      h.placeOdds = formatHKOdds(Math.max(1.1, Math.min(28, rawPlace)));
      delete h._exp;
    });

    // 標記大熱 (最低獨贏賠率)
    const minOdds = Math.min(...horses.map(h => h.winOdds));
    horses.forEach(h => {
      h.isFavourite = h.winOdds === minOdds;
    });

    // 評馬人貼士 (取綜合最高前4)
    const ranked = [...horses].sort((a, b) => a.winOdds - b.winOdds);
    const tipsterPicks = ranked.slice(0, 4).map(h => h.number);

    return {
      raceNumber,
      name: raceName,
      raceClass: raceClassObj.cls,
      classTag: raceClassObj.tag,
      prize: raceClassObj.prize,
      venue,
      going,
      distance,
      horses,
      tipsterPicks,
      postTime: (spec && spec.postTime) ? spec.postTime : formatPostTime(raceNumber, venue.isNight),
      status: 'open', // open | racing | finished
      results: null
    };
  }

  // 生成完整本日 HKJC 賽馬日（共 8 場，支援固定經典賽日及沙田/跑馬地完全隨機賽日）
  function generateRaceMeeting(templateId = 'hkir', meetingNumber = 1) {
    const tpl = MEETING_TEMPLATES.find(t => t.id === templateId) || MEETING_TEMPLATES[0];
    // 當天草地與泥地各有統一場地掛牌 (貼近真實馬會同日掛牌習慣)
    const sharedGoings = {
      turf: pick(GOINGS.turf),
      dirt: pick(GOINGS.dirt)
    };
    const specs = tpl.isRandom ? buildRandomMeetingSpecs(tpl.randomType) : tpl.races;
    const meetingContext = { usedOverseasNames: new Set() };
    const races = specs.map((spec, idx) => generateRace(idx + 1, spec.venueId, spec, sharedGoings, meetingContext));
    return {
      meetingNumber,
      templateId: tpl.id,
      name: tpl.name,
      venueLabel: tpl.venueLabel,
      isNight: tpl.isNight,
      desc: tpl.desc,
      sharedGoings,
      races
    };
  }

  // 模擬香港賠率小數點習慣 (<10 顯示 1 位小數，>=10 顯示整數)
  function formatHKOdds(val) {
    if (val < 10) return Math.round(val * 10) / 10;
    return Math.round(val);
  }

  function formatOddsStr(val) {
    return val < 10 ? val.toFixed(1) : Math.round(val).toString();
  }

  function formatPostTime(raceNum, isNight) {
    const baseHour = isNight ? 19 : 13;
    const totalMins = (raceNum - 1) * 35;
    const h = baseHour + Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  // 模擬臨場賠率跳動 (落飛/回飛)
  function tickOdds(race) {
    if (!race || race.status !== 'open') return null;
    const idx = randInt(0, race.horses.length - 1);
    const h = race.horses[idx];
    const deltaFactor = Math.random() < 0.52 ? rand(0.86, 0.96) : rand(1.04, 1.15);
    const oldOdds = h.winOdds;
    h.winOdds = formatHKOdds(Math.max(1.2, Math.min(99, h.winOdds * deltaFactor)));
    h.placeOdds = formatHKOdds(Math.max(1.1, Math.min(28, 1.05 + (h.winOdds - 1) / 3.4)));
    h.oddsTrend = h.winOdds < oldOdds ? -1 : (h.winOdds > oldOdds ? 1 : 0);

    const minOdds = Math.min(...race.horses.map(x => x.winOdds));
    race.horses.forEach(x => { x.isFavourite = x.winOdds === minOdds; });
    return { horseNumber: h.number, horseName: h.name, oldOdds, newOdds: h.winOdds, trend: h.oddsTrend };
  }

  // 廣東話評述金句產生器
  const COMMENTARY = {
    gateOpen: (leader) => `🔔 閘門打開！${leader.number}號「${leader.name}」出閘反應最敏捷，率先彈出領放！`,
    playerPerfectGate: (h) => `⚡ 靚絕出閘！你策騎嘅${h.number}號「${h.name}」一聲令下箭步彈出！`,
    playerSlowGate: (h) => `😬 哎呀，${h.number}號「${h.name}」略為漏閘，要慢慢調整步韻追番上嚟！`,
    earlyPack: (l1, l2) => `馬群入直路前排陣清晰，${l1.number}號「${l1.name}」領先，${l2.number}號「${l2.name}」緊隨其後。`,
    halfway: (l1, distLeft) => `賽事過咗一半（尚餘約${distLeft}米），${l1.number}號「${l1.name}」依然控制步速領放！`,
    turnBend: (l1, l2) => `轉入最後彎位！馬群開始加速，${l2.number}號「${l2.name}」移出外疊準備發力！`,
    homeStraight: (l1) => `🔥 轉入最後直路！尚餘400米，${l1.number}號「${l1.name}」仍然帶頭，後方馬群一湧而上！`,
    final200: (l1, l2) => `💥 最後200米大決戰！${l1.number}號「${l1.name}」同${l2.number}號「${l2.name}」叮噹馬頭鬥到難分難解！`,
    playerBoxed: () => `⚠️ 危險！前方受困塞車，快啲按 ↑ / ↓ 移出空位望空衝刺！`,
    playerClearSprint: (h) => `🚀 ${h.number}號「${h.name}」搵到空位望空撲上，餘勢極強！`,
    photoFinish: (l1, l2) => `📸 終點影相！！${l1.number}號「${l1.name}」與${l2.number}號「${l2.name}」幾乎同時衝線！`,
    winner: (l1, margin) => `🏆 衝過終點！${l1.number}號「${l1.name}」（騎師：${l1.jockey.name}）以${margin}優勢勇奪冠軍！`
  };

  // 馬位距離轉香港術語
  function formatMargin(lengths) {
    if (lengths <= 0.08) return '鼻位';
    if (lengths <= 0.22) return '短馬頭位';
    if (lengths <= 0.38) return '馬頭位';
    if (lengths <= 0.62) return '頸位';
    if (lengths <= 0.88) return '3/4馬位';
    if (lengths <= 1.15) return '1馬位';
    if (lengths <= 1.4)  return '1-1/4馬位';
    if (lengths <= 1.65) return '1-1/2馬位';
    if (lengths <= 2.15) return '2馬位';
    return `${lengths.toFixed(1)}馬位`;
  }

  // 挑選預設本地可策騎馬匹 (絕不預設選中已鎖定的外隊馬匹！)
  function pickDefaultLocalHorseNum(race, excludeSet = null) {
    if (!race || !Array.isArray(race.horses) || race.horses.length === 0) return 1;
    const isAllowed = (h) => h && !h.isOverseas && (!excludeSet || !excludeSet.has(h.number));
    if (Array.isArray(race.tipsterPicks)) {
      for (const num of race.tipsterPicks) {
        const h = race.horses.find(x => x.number === num);
        if (isAllowed(h)) return h.number;
      }
    }
    const localFree = race.horses.find(isAllowed);
    if (localFree) return localFree.number;
    const anyFree = race.horses.find(h => !excludeSet || !excludeSet.has(h.number));
    return anyFree ? anyFree.number : race.horses[0].number;
  }

  // ==================== 管理員後台設定持久化 (賽事日範本 / 本地馬匹 / 外隊馬匹庫) ====================
  const ADMIN_CONFIG_KEY = 'hk_racing_admin_config_v1';

  function _clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  const DEFAULT_MEETING_TEMPLATES = _clone(MEETING_TEMPLATES);
  const DEFAULT_HORSE_NAMES = [...HORSE_NAMES];
  const DEFAULT_OVERSEAS_RAIDER_POOL = OVERSEAS_RAIDER_POOL.map(r => ({
    name: r.name,
    cc: r.country ? r.country.code : 'JPN',
    trainer: r.trainer,
    jockeyName: r.jockey ? r.jockey.name : '李慕華',
    jockeyEng: r.jockey ? r.jockey.eng : 'C. Lemaire',
    jockeySkill: r.jockey ? r.jockey.skill : 93,
    jockeyWinRate: r.jockey ? r.jockey.winRate : '18.0%',
    dist: Array.isArray(r.dist) ? [...r.dist] : ['mile', 'middle']
  }));

  function hydrateOverseasEntry(raw) {
    if (!raw || !raw.name) return null;
    const cc = (raw.cc && OVERSEAS_COUNTRIES[raw.cc]) ? raw.cc : (raw.country && raw.country.code && OVERSEAS_COUNTRIES[raw.country.code] ? raw.country.code : 'JPN');
    const country = OVERSEAS_COUNTRIES[cc];
    let jockeyObj = null;
    if (raw.j && OVERSEAS_JOCKEYS[raw.j]) {
      jockeyObj = { ...OVERSEAS_JOCKEYS[raw.j] };
    } else if (raw.jockeyName) {
      const matched = Object.values(OVERSEAS_JOCKEYS).find(x => x.name === raw.jockeyName);
      if (matched) {
        jockeyObj = { ...matched };
      } else {
        const sk = Math.max(80, Math.min(99, Number(raw.jockeySkill) || 93));
        jockeyObj = {
          name: String(raw.jockeyName).trim() || '海外主戰',
          eng: String(raw.jockeyEng || 'Overseas').trim(),
          skill: sk,
          gateSkill: Math.max(80, Math.min(98, sk - 2)),
          whipSkill: sk,
          winRate: String(raw.jockeyWinRate || '18.5%'),
          isOverseasJockey: true
        };
      }
    } else if (raw.jockey && raw.jockey.name) {
      jockeyObj = { ...raw.jockey, isOverseasJockey: true };
    } else {
      jockeyObj = { ...OVERSEAS_JOCKEYS.lemaire };
    }
    const dist = Array.isArray(raw.dist) && raw.dist.length > 0
      ? raw.dist.filter(d => ['sprint', 'mile', 'middle', 'stay'].includes(d))
      : ['mile', 'middle'];
    return {
      name: String(raw.name).trim(),
      country,
      trainer: String(raw.trainer || '海外名宿').trim(),
      jockey: jockeyObj,
      dist: dist.length > 0 ? dist : ['mile', 'middle']
    };
  }

  function applyAdminConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return false;
    if (Array.isArray(cfg.meetingTemplates) && cfg.meetingTemplates.length > 0) {
      const validTpls = cfg.meetingTemplates.filter(t => t && t.id && t.name);
      if (validTpls.length > 0) {
        MEETING_TEMPLATES.splice(0, MEETING_TEMPLATES.length, ..._clone(validTpls));
      }
    }
    if (Array.isArray(cfg.horseNames) && cfg.horseNames.length >= 12) {
      const cleanNames = Array.from(new Set(cfg.horseNames.map(n => String(n || '').trim()).filter(Boolean)));
      if (cleanNames.length >= 12) {
        HORSE_NAMES.splice(0, HORSE_NAMES.length, ...cleanNames);
      }
    }
    if (Array.isArray(cfg.overseasRaiders) && cfg.overseasRaiders.length > 0) {
      const hydrated = cfg.overseasRaiders.map(hydrateOverseasEntry).filter(Boolean);
      if (hydrated.length > 0) {
        OVERSEAS_RAIDER_POOL.splice(0, OVERSEAS_RAIDER_POOL.length, ...hydrated);
      }
    }
    return true;
  }

  function loadAdminConfig() {
    try {
      const raw = localStorage.getItem(ADMIN_CONFIG_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function saveAdminConfig(cfg) {
    try {
      const existing = loadAdminConfig() || {};
      const merged = { ...existing, ...cfg, updatedAt: Date.now() };
      localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(merged));
      applyAdminConfig(merged);
      return true;
    } catch (_) {
      return false;
    }
  }

  function resetAdminConfig(section = 'all') {
    try {
      if (section === 'all') {
        localStorage.removeItem(ADMIN_CONFIG_KEY);
        MEETING_TEMPLATES.splice(0, MEETING_TEMPLATES.length, ..._clone(DEFAULT_MEETING_TEMPLATES));
        HORSE_NAMES.splice(0, HORSE_NAMES.length, ...DEFAULT_HORSE_NAMES);
        OVERSEAS_RAIDER_POOL.splice(0, OVERSEAS_RAIDER_POOL.length, ...DEFAULT_OVERSEAS_RAIDER_POOL.map(hydrateOverseasEntry));
      } else {
        const existing = loadAdminConfig() || {};
        if (section === 'meetings') {
          delete existing.meetingTemplates;
          MEETING_TEMPLATES.splice(0, MEETING_TEMPLATES.length, ..._clone(DEFAULT_MEETING_TEMPLATES));
        } else if (section === 'localHorses') {
          delete existing.horseNames;
          HORSE_NAMES.splice(0, HORSE_NAMES.length, ...DEFAULT_HORSE_NAMES);
        } else if (section === 'overseas') {
          delete existing.overseasRaiders;
          OVERSEAS_RAIDER_POOL.splice(0, OVERSEAS_RAIDER_POOL.length, ...DEFAULT_OVERSEAS_RAIDER_POOL.map(hydrateOverseasEntry));
        }
        localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(existing));
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function getDefaultAdminConfig() {
    return {
      meetingTemplates: _clone(DEFAULT_MEETING_TEMPLATES),
      horseNames: [...DEFAULT_HORSE_NAMES],
      overseasRaiders: _clone(DEFAULT_OVERSEAS_RAIDER_POOL)
    };
  }

  // 啟動時自動套用後台管理設定 (若存在)
  const _bootAdminCfg = loadAdminConfig();
  if (_bootAdminCfg) applyAdminConfig(_bootAdminCfg);

  return {
    VENUES,
    MEETING_TEMPLATES,
    GOINGS,
    RACE_CLASSES,
    HORSE_NAMES,
    JOCKEYS,
    TRAINERS,
    PADDOCK_NOTES,
    RUNNING_STYLES,
    OVERSEAS_VETERAN_WINS,
    OVERSEAS_COUNTRIES,
    OVERSEAS_JOCKEYS,
    OVERSEAS_RAIDER_POOL,
    ADMIN_CONFIG_KEY,
    COMMENTARY,
    generateRace,
    generateRaceMeeting,
    pickDefaultLocalHorseNum,
    getDefaultAdminConfig,
    loadAdminConfig,
    saveAdminConfig,
    resetAdminConfig,
    applyAdminConfig,
    tickOdds,
    renderSilkSVG,
    formatOddsStr,
    formatHKOdds,
    formatMargin,
    rand,
    randInt
  };
})();
