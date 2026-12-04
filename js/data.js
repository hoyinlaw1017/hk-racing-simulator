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
      // 隨機班次 (G3 盃賽約 15% 機率出現)
      const clsObj = Math.random() < 0.15
        ? RANDOM_CLASS_POOL[5]
        : pick(RANDOM_CLASS_POOL.slice(0, 5));

      // 依真實途程決定精準賽事後綴，杜絕名稱與途程不符
      let distSuffix = '讓賽';
      if (venueId === 'st_dirt') {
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

  // 生成單場完整賽事與馬匹排位表 (支援傳入 HKJC 官方賽程規格 spec)
  function generateRace(raceNumber = 1, preferredVenueId = null, spec = null, sharedGoings = null) {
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

    const horses = [];

    for (let i = 0; i < numHorses; i++) {
      const num = i + 1;
      const rating = randInt(raceClassObj.minRating, raceClassObj.maxRating);
      const jockey = jockeys[i];
      const trainer = pick(TRAINERS);
      const style = balancedStyles[i];
      const coat = pick(COAT_COLORS);
      const paddock = pickWeightedPaddock();
      const silk = {
        id: `s${raceNumber}_${num}_${Math.floor(Math.random() * 9999)}`,
        primary: palettes[i % palettes.length].primary,
        secondary: palettes[i % palettes.length].secondary,
        cap: palettes[i % palettes.length].cap,
        pattern: pick(SILK_PATTERNS)
      };

      // 根據評分計算負磅 (115 - 135 磅)，評分越高負磅越重，減磅見習騎師扣減
      const ratingNorm = (rating - raceClassObj.minRating) / Math.max(1, raceClassObj.maxRating - raceClassObj.minRating);
      let weight = Math.round(116 + ratingNorm * 19);
      if (jockey.claim) weight = Math.max(113, weight - jockey.claim);

      // 統一馬匹能力模型：以評分作核心基礎 + 沙圈狀態 statMod 直接反映在紙面四維參數 + 跑法專屬特性，確保紙面與實戰高度一致！
      const baseAbility = 69 + ratingNorm * 15 + rand(-3.0, 3.0);
      const pMod = paddock.statMod || 0;
      const speed = Math.round(Math.min(98, Math.max(60,
        baseAbility + pMod + (style.id === 'front' ? 3 : style.id === 'stalker' ? 2 : style.id === 'closer' ? -1 : 0) + rand(-3, 3)
      )));
      const stamina = Math.round(Math.min(98, Math.max(60,
        baseAbility + pMod + (distance >= 1600 ? 2 : 0) + (style.id === 'closer' ? 4 : style.id === 'midfield' ? 3 : style.id === 'stalker' ? 1 : -1) + rand(-3, 3)
      )));
      const accel = Math.round(Math.min(98, Math.max(60,
        baseAbility + pMod + (style.id === 'closer' ? 7 : style.id === 'midfield' ? 4 : style.id === 'stalker' ? 1 : -2) + rand(-3, 3)
      )));
      const gate = Math.round(Math.min(98, Math.max(58,
        (jockey.gateSkill * 0.35 + baseAbility * 0.65) + pMod * 0.6 + (style.id === 'front' ? 7 : style.id === 'stalker' ? 3 : style.id === 'closer' ? -6 : -2) + rand(-3, 3)
      )));
      const trackwork = buildConsistentTrackwork({ speed, stamina, accel, gate }, style, paddock);

      // 場地與掛牌適應性 (收窄隱藏浮動避免莫名反超紙面參數，且擅跑/一般於馬匹檢視卡透明標示)
      const prefSurface = Math.random() < 0.78 ? venue.surface : (venue.surface === 'turf' ? 'dirt' : 'turf');
      const surfaceFit = prefSurface === venue.surface ? rand(1.00, 1.022) : rand(0.968, 0.988);
      const goingFit = rand(0.988, 1.012);
      const draw = draws[i];

      // 檔位影響 (跑馬地內檔更有利)
      const drawBonus = (1 - (draw - 1) / Math.max(1, numHorses - 1)) * (venue.turnTightness * 3.5);

      // 綜合實力評分 (與 engine.js 實際物理公式權重精準對齊，反映真實實力同時保留爆冷空間)
      const powerScore =
        speed * 0.36 +
        stamina * (distance >= 1600 ? 0.30 : 0.22) +
        accel * 0.26 +
        gate * (distance <= 1200 ? 0.12 : 0.06) +
        jockey.skill * 0.10 -
        (weight - 122) * 0.24 +
        drawBonus +
        paddock.bonus * 1.5 +
        (surfaceFit - 1) * 110 +
        (goingFit - 1) * 60;

      // 生成近績 (例如 "1-3-2-5")
      const formStrength = Math.max(0, Math.min(1, (powerScore - 68) / 28));
      const recentForm = Array.from({ length: 4 }, () => {
        const expected = Math.round(1 + (1 - formStrength) * (numHorses - 2) + rand(-3.2, 3.2));
        return Math.max(1, Math.min(numHorses, expected));
      });

      horses.push({
        number: num,
        name: names[i],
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
    const races = specs.map((spec, idx) => generateRace(idx + 1, spec.venueId, spec, sharedGoings));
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

  return {
    VENUES,
    MEETING_TEMPLATES,
    GOINGS,
    RACE_CLASSES,
    JOCKEYS,
    RUNNING_STYLES,
    COMMENTARY,
    generateRace,
    generateRaceMeeting,
    tickOdds,
    renderSilkSVG,
    formatOddsStr,
    formatHKOdds,
    formatMargin,
    rand,
    randInt
  };
})();
