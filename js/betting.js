// ============================================================
// 香江駿馬 - 香港賽馬會公眾投注及派彩引擎 (betting.js)
// 支援：獨贏 (WIN)、位置 (PLA)、連贏 (Q)、位置Q (PQ)、單T (TRIO)
// ============================================================

const HKBetting = (() => {
  const BET_TYPES = {
    WIN: {
      code: 'WIN',
      name: '獨贏',
      eng: 'WIN',
      pickCount: 1,
      desc: '選中第 1 名衝線馬匹即可獲派彩'
    },
    PLACE: {
      code: 'PLACE',
      name: '位置',
      eng: 'PLACE',
      pickCount: 1,
      desc: '選中前 3 名馬匹（7匹或以下為前2名）即中彩'
    },
    QUINELLA: {
      code: 'QUINELLA',
      name: '連贏 (Q)',
      eng: 'QUINELLA',
      pickCount: 2,
      desc: '選中第 1 及第 2 名馬匹（毋須順序）'
    },
    QUINELLA_PLACE: {
      code: 'QUINELLA_PLACE',
      name: '位置Q (PQ)',
      eng: 'QUINELLA PLACE',
      pickCount: 2,
      desc: '選中前 3 名內任何 2 匹馬（毋須順序）'
    },
    TRIO: {
      code: 'TRIO',
      name: '單T',
      eng: 'TRIO',
      pickCount: 3,
      desc: '選中前 3 名馬匹（毋須順序），高倍回報！'
    },
    ALLUP: {
      code: 'ALLUP',
      name: '過關',
      eng: 'ALL UP',
      pickCount: 0,
      desc: '混合過關 (2串1 / 3串1 / 4串1)：跨場串聯 2–4 場獨贏或位置，倍數相乘博取巨額派彩！'
    }
  };

  // 估算複式/組合賠率 (每 $10 一注派彩倍數)
  function estimateOdds(race, type, picks) {
    if (!race || !picks || picks.length === 0) return 0;
    const horses = picks.map(num => race.horses.find(h => h.number === num)).filter(Boolean);
    if (horses.length !== BET_TYPES[type].pickCount) return 0;

    if (type === 'WIN') {
      return horses[0].winOdds;
    }
    if (type === 'PLACE') {
      return horses[0].placeOdds;
    }
    if (type === 'QUINELLA') {
      // 連贏估算倍數
      const combined = horses[0].winOdds * horses[1].winOdds * 0.42;
      return HKData.formatHKOdds(Math.max(2.2, Math.min(350, combined)));
    }
    if (type === 'QUINELLA_PLACE') {
      // 位置Q大約為連贏的三分之一
      const combined = horses[0].winOdds * horses[1].winOdds * 0.145 + 1.1;
      return HKData.formatHKOdds(Math.max(1.4, Math.min(120, combined)));
    }
    if (type === 'TRIO') {
      // 單T估算倍數
      const combined = horses[0].winOdds * horses[1].winOdds * horses[2].winOdds * 0.12;
      return HKData.formatHKOdds(Math.max(6.0, Math.min(1800, combined)));
    }
    return 1;
  }

  // 根據完賽結果計算官方各項派彩 (每 $10 一注)
  function calculateOfficialDividends(race, finishOrder) {
    const top1 = finishOrder[0].horse;
    const top2 = finishOrder[1].horse;
    const top3 = finishOrder[2].horse;
    const placeSlots = race.horses.length >= 8 ? 3 : 2;

    const winDiv = Math.round(top1.winOdds * 10);
    const placeDivs = finishOrder.slice(0, placeSlots).map(entry => ({
      horse: entry.horse,
      dividend: Math.round(entry.horse.placeOdds * 10)
    }));

    const qOdds = estimateOdds(race, 'QUINELLA', [top1.number, top2.number]);
    const qDiv = Math.round(qOdds * 10);

    const pqPairs = [
      [top1, top2],
      [top1, top3],
      [top2, top3]
    ].map(([a, b]) => {
      const nums = [a.number, b.number].sort((x, y) => x - y);
      const odds = estimateOdds(race, 'QUINELLA_PLACE', nums);
      return {
        pair: nums,
        dividend: Math.round(odds * 10)
      };
    });

    const trioNums = [top1.number, top2.number, top3.number].sort((x, y) => x - y);
    const trioOdds = estimateOdds(race, 'TRIO', trioNums);
    const trioDiv = Math.round(trioOdds * 10);

    return {
      win: { horse: top1, dividend: winDiv },
      place: placeDivs,
      quinella: { pair: [top1.number, top2.number].sort((a, b) => a - b), dividend: qDiv },
      quinellaPlace: pqPairs,
      trio: { nums: trioNums, dividend: trioDiv }
    };
  }

  // 結算玩家所有注單
  function settleTickets(tickets, dividends) {
    let totalStake = 0;
    let totalPayout = 0;

    const settled = tickets.map(ticket => {
      totalStake += ticket.stake;
      const units = ticket.stake / 10; // 每注 $10 基準
      let won = false;
      let payout = 0;
      const sortedPicks = [...ticket.picks].sort((a, b) => a - b);

      if (ticket.type === 'WIN') {
        if (sortedPicks[0] === dividends.win.horse.number) {
          won = true;
          payout = Math.round(units * dividends.win.dividend);
        }
      } else if (ticket.type === 'PLACE') {
        const hit = dividends.place.find(p => p.horse.number === sortedPicks[0]);
        if (hit) {
          won = true;
          payout = Math.round(units * hit.dividend);
        }
      } else if (ticket.type === 'QUINELLA') {
        if (sortedPicks[0] === dividends.quinella.pair[0] && sortedPicks[1] === dividends.quinella.pair[1]) {
          won = true;
          payout = Math.round(units * dividends.quinella.dividend);
        }
      } else if (ticket.type === 'QUINELLA_PLACE') {
        const hit = dividends.quinellaPlace.find(
          p => p.pair[0] === sortedPicks[0] && p.pair[1] === sortedPicks[1]
        );
        if (hit) {
          won = true;
          payout = Math.round(units * hit.dividend);
        }
      } else if (ticket.type === 'TRIO') {
        if (
          sortedPicks[0] === dividends.trio.nums[0] &&
          sortedPicks[1] === dividends.trio.nums[1] &&
          sortedPicks[2] === dividends.trio.nums[2]
        ) {
          won = true;
          payout = Math.round(units * dividends.trio.dividend);
        }
      }

      totalPayout += payout;
      return {
        ...ticket,
        won,
        payout,
        profit: payout - ticket.stake
      };
    });

    return {
      tickets: settled,
      totalStake,
      totalPayout,
      netProfit: totalPayout - totalStake
    };
  }

  // ==================== 混合過關 (All-Up / Parlay) 引擎 ====================
  // 計算多關相乘預計總倍數 (依當下最新賠率實時估算)
  function estimateAllUpMultiplier(meeting, legs) {
    if (!meeting || !legs || legs.length < 2) return 0;
    let mult = 1;
    for (const leg of legs) {
      const race = meeting.races.find(r => r.raceNumber === leg.raceNumber);
      if (!race) return 0;
      const h = race.horses.find(x => x.number === leg.horseNumber);
      if (!h) return 0;
      const odds = leg.pool === 'PLACE' ? h.placeOdds : h.winOdds;
      mult *= odds;
    }
    return Math.round(mult * 10) / 10;
  }

  // 每場完賽後，自動檢核所有進行中的過關注單並派彩
  function evaluateAllUpAfterRace(allUpTickets, raceNumber, dividends) {
    const newlyWon = [];
    const progressed = [];
    const newlyLost = [];
    let totalPayout = 0;

    for (const ticket of allUpTickets) {
      if (ticket.status !== 'active') continue;
      const leg = ticket.legs.find(l => l.raceNumber === raceNumber && l.status === 'pending');
      if (!leg) continue;

      let legWon = false;
      let actualMult = 0;

      if (leg.pool === 'WIN') {
        if (dividends.win.horse.number === leg.horseNumber) {
          legWon = true;
          actualMult = dividends.win.dividend / 10;
        }
      } else if (leg.pool === 'PLACE') {
        const hit = dividends.place.find(p => p.horse.number === leg.horseNumber);
        if (hit) {
          legWon = true;
          actualMult = hit.dividend / 10;
        }
      }

      if (legWon) {
        leg.status = 'won';
        leg.actualMult = Math.round(actualMult * 10) / 10;
        ticket.accumulatedMult = (ticket.accumulatedMult || 1) * actualMult;

        const remaining = ticket.legs.filter(l => l.status === 'pending').length;
        if (remaining === 0) {
          ticket.status = 'won';
          ticket.payout = Math.round(ticket.stake * ticket.accumulatedMult);
          totalPayout += ticket.payout;
          newlyWon.push(ticket);
        } else {
          progressed.push({ ticket, leg, remaining });
        }
      } else {
        leg.status = 'lost';
        ticket.status = 'lost';
        ticket.payout = 0;
        newlyLost.push({ ticket, leg });
      }
    }

    return {
      newlyWon,
      progressed,
      newlyLost,
      totalPayout
    };
  }

  return {
    BET_TYPES,
    estimateOdds,
    calculateOfficialDividends,
    settleTickets,
    estimateAllUpMultiplier,
    evaluateAllUpAfterRace
  };
})();
