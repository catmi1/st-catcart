const query = new URL(import.meta.url).search;
const { board, here, choices, isProperty, fixedLevel } = await import(
  new URL(`./data/maps.js${query}`, import.meta.url).href
);
const { badGod, cards, vouchers, research, equipment, unlucky, spells } = await import(new URL(`./data/catalog.js${query}`, import.meta.url).href);
const { active, allied, name, openRoad, items, quantity, cheapest } = await import(new URL(`./engine/base.js${query}`, import.meta.url).href);
const { shopPrice } = await import(new URL(`./engine/shop.js${query}`, import.meta.url).href);
const { firm, leads, canSubscribe, availableShares, cardAllowed, companiesAt } = await import(new URL(`./engine/market.js${query}`, import.meta.url).href);
const { expansionPrice, cost, rent, worth, tradeLimit, closedMarket, value, bankMode, loanLimit, index } = await import(
  new URL(`./engine/economy.js${query}`, import.meta.url).href
);
const { nearby, nearest, previewClearRoad } = await import(new URL(`./engine/road.js${query}`, import.meta.url).href);
const { canBuild, blastZone, threatened } = await import(
  new URL(`./engine/effects.js${query}`, import.meta.url).href
);
const { inventory, partners, evaluateExchange } = await import(new URL(`./engine/exchange.js${query}`, import.meta.url).href);
const { dangerous, driving, available, hires } = await import(new URL(`./engine/roamers.js${query}`, import.meta.url).href);
const { targets } = await import(new URL(`./engine/magic.js${query}`, import.meta.url).href);
const { fare, sleepwalkAction, maxDice } = await import(new URL(`./engine/core.js${query}`, import.meta.url).href);

// Look ahead only as far as the visible roll. Passing mines is safe. Bombs attach even on intermediate tiles.
function score(s, p, id, prev, left, distance = s.drive || left) {
  const t = board(s)[id],
    lot = s.plots[id];
  if ((s.traps[id] === '地雷' && left === 1) || s.traps[id] === '定时炸弹' || s.roamers.some((r) => r.kind !== '间谍' && !(r.kind === '恶犬' && driving(p)) && !r.jail && !r.sleep && r.pos === id && dangerous(s, r, p))) return -9000;
  let bonus = s.spirits[id] ? (badGod(s.spirits[id]) ? -2500 : 1500) : 0;
  if (left > 1 && s.traps[id] !== '路障')
    return bonus + Math.max(...t.links.filter((i) => i !== prev).map((i) => score(s, p, i, id, left - 1, distance)));
  if (!s.cleared[id]) bonus += ({ chest: 5500, gift: 1000, points: t.points * 15, card: 900, arcade: 1900, lottery: p.cash >= 5500 ? 700 : 0 })[t.kind] || 0;
  if (isProperty(t) && p.god === '土地公' && (!lot || (lot.owner !== p.id && !allied(p, s.players[lot.owner]))))
    bonus += value(s, t);
  if (isProperty(t) && unlucky(p) && (!lot || lot.owner === p.id)) return bonus;
  if (lot) {
    if (lot.owner === p.id) return bonus + (lot.type === 'plot' || (lot.type === 'lab' && !lot.project) ? 2200 : 800);
    const view = lot.type === 'gas' && !s.drive ? { ...s, driveDice: p.dice, drive: distance } : s;
    return bonus - rent(view, t, p, null, false, lot.type === 'hotel' ? 3 : 4);
  }
  if (t.kind === 'land' && p.cash >= cost(s, p, t))
    return bonus + 1200 + rent(s, t, null, { type: 'land', owner: p.id, level: 0 });
  if (isProperty(t)) return bonus + (p.cash >= cost(s, p, t) ? 1200 : 0);
  return bonus + (t.kind === 'shop' && p.points > 20 ? 1000 : 300);
}
const HOSTILE_CARDS = new Set([
  '飞弹',
  '核子飞弹',
  '梦游卡',
  '恶魔卡', '拍卖卡', '换地卡', '换屋卡',
  '定时炸弹',
  '地雷',
  '路障',
  '抢夺卡',
  '陷害卡',
  '冬眠卡',
  '乌龟卡',
  '查税卡',
  '均贫卡',
  '拆屋卡',
  '怪兽卡',
  '查封卡',
  '购地卡',
]);
const HOSTILE_LOG_RE = /飞弹|核子飞弹|抢走|陷害|冬眠|梦游|乌龟|拆屋|怪兽|查封|恶魔|查税|均贫|换地|换屋|住院|入狱|定时炸弹|踩中地雷/;

function recentlyHitByAi(s, q) {
  const label = name(q);
  const recent = (s.log || []).slice(0, 6);
  return recent.some((line) => {
    if (!HOSTILE_LOG_RE.test(line)) return false;
    if (!line.startsWith(label) && line.includes(label)) return true;
    return line.startsWith(label + '住院') || line.startsWith(label + '入狱')
      || line.startsWith(label + '踩中地雷') || line.startsWith(label + '带上定时炸弹')
      || line.startsWith(label + '被');
  });
}

function rankRivals(s, p, others) {
  if (others.length <= 1) return others.slice();
  const order = (q) => (q.id + s.day + p.id) % s.players.length;
  const byWorth = others.slice().sort((a, b) => worth(s, b) - worth(s, a) || order(a) - order(b));
  const leader = byWorth[0];
  // 只有存活的 AI 轮流承担「盯防领跑者」角色，其余 AI 优先在彼此之间展开争夺，避免三家围殴同一人。
  const livingAis = s.players.filter((q) => !q.out && q.id > 0);
  const leaderHunterId = livingAis.length ? livingAis[(s.day + 2) % livingAis.length].id : -1;
  const isHunter = p.id === 0 || p.id === leaderHunterId;
  return others.slice().sort((a, b) => {
    const aRecent = p.id > 0 && recentlyHitByAi(s, a) ? 1 : 0;
    const bRecent = p.id > 0 && recentlyHitByAi(s, b) ? 1 : 0;
    if (aRecent !== bRecent) return aRecent - bRecent;
    const aDown = a.hospital || a.jail || a.sleep ? 1 : 0;
    const bDown = b.hospital || b.jail || b.sleep ? 1 : 0;
    if (aDown !== bDown) return aDown - bDown;
    if (!isHunter && others.length >= 2) {
      const aLead = a.id === leader.id ? 1 : 0;
      const bLead = b.id === leader.id ? 1 : 0;
      if (aLead !== bLead) return aLead - bLead;
      // 其余 AI 优先互打，并按日轮换目标避免老盯着同一家。
      const aPeer = (a.id * 3 + s.day + p.id * 5) % 7;
      const bPeer = (b.id * 3 + s.day + p.id * 5) % 7;
      return worth(s, b) - worth(s, a) || aPeer - bPeer;
    }
    return worth(s, b) - worth(s, a) || order(a) - order(b);
  });
}

function dollThreatScore(s, swept) {
  let pts = 0;
  for (const tileId of swept.path) {
    if (s.traps[tileId]) pts += 3;
    if (s.spirits[tileId] && badGod(s.spirits[tileId])) pts += 3;
    if (s.spirits[tileId] && !badGod(s.spirits[tileId])) pts -= 2;
    if (s.roamers.some((r) => r.pos === tileId)) pts += 2;
  }
  return pts;
}

function strategy(s, p) {
  const others = s.players.filter((q) => !q.out && q.id !== p.id && !allied(p, q));
  const rivals = rankRivals(s, p, others);
  const rival = rivals[0];
  if (!s.used) {
    const cashRivals = rivals.slice().sort((a, b) => {
      const aRecent = p.id > 0 && recentlyHitByAi(s, a) ? 1 : 0;
      const bRecent = p.id > 0 && recentlyHitByAi(s, b) ? 1 : 0;
      if (aRecent !== bRecent) return aRecent - bRecent;
      return b.cash - a.cash || rivals.indexOf(a) - rivals.indexOf(b);
    });
    const enemy = cashRivals[0];
    const priority = [['购地卡'], ['红卡'], ['抢夺卡', '冬眠卡'], ['飞弹', '定时炸弹', '地雷']][p.role];
    const bag = items(p);
    for (const card of new Set([...(badGod(p.god) ? ['送神卡'] : []), ...priority, ...bag])) {
      if (unlucky(p) && ['购地卡', '机器工人'].includes(card)) continue;
      if (!bag.includes(card) || cards[card][0] === 'passive') continue;
      // Opening grace period: let everyone establish positions on Days 1-2 before hostile card attacks.
      if (s.day <= 2 && HOSTILE_CARDS.has(card)) continue;
      if (!rival && (HOSTILE_CARDS.has(card) || ['同盟卡', '黑卡'].includes(card))) continue;
      let target = rival?.id;
      if (card === '遥控骰子') {
        if (p.slow || p.control) continue;
        const scores = Array.from({ length: 6 }, (_, i) =>
          Math.max(...choices(s).map((id) => score(s, p, id, p.pos, i + 1)))
        );
        target = scores.indexOf(Math.max(...scores)) + 1;
      } else if (card === '时光机') {
        const before = s.previous?.players[p.id];
        if (!before || !quantity(before, card) || worth(s.previous, before) <= worth(s, p) + 5000) continue;
        return { type: 'card', card };
      } else if (card === '传送机') {
        target = board(s).find((tile) => {
          const lot = s.plots[tile.id];
          return lot?.owner === p.id && !lot.loan && !lot.closed && !s.traps[tile.id] &&
            ((lot.type === 'plot' && p.cash >= cost(s, p, tile)) || (lot.type === 'lab' && !lot.project));
        })?.id;
        if (target === undefined) continue;
      } else if (['路障', '地雷', '定时炸弹'].includes(card)) {
        target = undefined;
        for (const r of rivals) {
          const spot = choices(s, r).find((i) => openRoad(s, i) && (card !== '路障' || nearby(s, p, i)));
          if (spot !== undefined) {
            target = spot;
            break;
          }
        }
        if (target === undefined) continue;
      } else if (card === '改建卡') {
        const home = s.plots[p.pos];
        if (home?.owner !== p.id || home.type !== 'land' || home.level !== 1 || home.chain || home.loan) continue;
        return { type: 'card', card, target: p.pos, building: 'chain' };
      } else if (card === '机器工人') {
        target = board(s).find((t) => s.plots[t.id]?.owner === p.id && canBuild(p, s.plots[t.id]) && nearby(s, p, t.id))?.id;
        if (target === undefined) continue;
      } else if (card === '机器娃娃') {
        const dirs = choices(s, p);
        let bestDir = null;
        let bestScore = 0;
        for (const dir of dirs) {
          const sc = dollThreatScore(s, previewClearRoad(s, p, dir));
          if (sc > bestScore) {
            bestScore = sc;
            bestDir = dir;
          }
        }
        if (bestDir == null) continue;
        target = bestDir;
      } else if (card === '核子飞弹') {
        const picked = rivals.find((r) => !r.hospital && !blastZone(s, r.pos).has(p.pos));
        if (!picked) continue;
        target = picked.pos;
      } else if (card === '飞弹') {
        const picked = rivals.find((r) => {
          const lot = s.plots[r.pos];
          return !blastZone(s, r.pos, 1).has(p.pos) && !r.hospital && (lot?.level || worth(s, r) > worth(s, p));
        });
        if (!picked) continue;
        target = picked.pos;
      } else if (card === '购地卡' || card === '拍卖卡') {
        const l = s.plots[p.pos];
        if (!l || l.owner === p.id || allied(p, s.players[l.owner]) || l.loan || l.closed ||
            (card === '购地卡' && cost(s, p, here(s)) + 2000 > p.cash) ||
            (card === '拍卖卡' && !others.some((a) => !a.hospital && !a.hotel && !a.sleep && !a.jail && !a.sleepwalk))) continue;
        target = p.pos;
      } else if (card === '换地卡' || card === '换屋卡') {
        const foot = s.plots[p.pos];
        if (foot?.owner !== p.id || foot.loan) continue;
        target = undefined;
        for (const r of rivals) {
          const found = board(s).find((t) => t.kind === here(s).kind && s.plots[t.id]?.owner === r.id &&
            !s.plots[t.id].loan && s.plots[t.id].level > foot.level)?.id;
          if (found != null) {
            target = found;
            break;
          }
        }
        if (target == null) continue;
      } else if (['天使卡', '恶魔卡', '涨价卡'].includes(card)) {
        const evil = card === '恶魔卡';
        if (evil) {
          target = undefined;
          for (const r of rivals) {
            const found = board(s).find((t) => {
              const l = s.plots[t.id];
              return l?.owner === r.id && l.type === 'land' && !l.chain && !l.loan && l.level > 0;
            })?.id;
            if (found != null) {
              target = found;
              break;
            }
          }
        } else {
          target = board(s).find((t) => {
            const l = s.plots[t.id];
            return l?.owner === p.id && l.type === 'land' && !l.chain && !l.loan &&
              (card === '涨价卡' ? !(s.districts[t.district] > 0) : l.level < 5);
          })?.id;
        }
        if (target == null) continue;
      } else if (['拆屋卡', '怪兽卡', '查封卡'].includes(card)) {
        target = undefined;
        for (const r of rivals) {
          const found = board(s).find((t) => {
            const l = s.plots[t.id];
            return (
              l?.owner === r.id &&
              !l.loan &&
              !l.closed &&
              (l.level || (card === '查封卡' && !t.plaza))
            );
          })?.id;
          if (found !== undefined) {
            target = found;
            break;
          }
        }
        if (target === undefined) continue;
      } else if (cards[card][0] === 'stock') {
        const pickedRival = card === '红卡' ? p : rivals.find((r) => r.shares.some((n) => n > 0)) || rival;
        const holdings = pickedRival.shares;
        const scores = holdings.map((n, i) => {
          const m = s.market[i], direction = card === '红卡' ? 1 : -1;
          if (!cardAllowed(s,m) || m.trend * direction > 0 || (direction < 0 && p.shares[i] >= n)) return 0;
          return n * m.price;
        });
        if (!Math.max(...scores)) continue;
        target = scores.indexOf(Math.max(...scores));
      } else if (card === '均贫卡') {
        const richCash = cashRivals.find((r) => r.cash > p.cash + 1500);
        if (!richCash) continue;
        target = richCash.id;
      } else if (card === '查税卡') {
        const taxTarget = rivals.find((r) => r.cash > 0) || enemy;
        if (!taxTarget) continue;
        target = taxTarget.id;
      } else if (card === '梦游卡') {
        const picked = rivals.find((r) => !r.sleepwalk);
        if (!picked) continue;
        target = picked.id;
      } else if (
        (card === '请神卡' && (nearest(s, p) == null || badGod(s.spirits[nearest(s, p)]))) ||
        (card === '送神卡' && !badGod(p.god) && !p.bombs.length) ||
        (card === '机车' && p.dice >= 2) || (card === '汽车' && p.dice === 3) ||
        (card === '工程车' && p.engineer) ||
        ['转向卡', '均富卡', '停留卡'].includes(card)
      )
        continue;
      if (['飞弹', '核子飞弹', '拆屋卡', '怪兽卡', '恶魔卡', '查封卡'].includes(card) &&
          threatened(s, card, target).some((a) => allied(p, a))) continue;
      if (card === '抢夺卡') {
        let stealTarget = null;
        let bestIdx = -1;
        for (const r of rivals) {
          const prices = items(r).map((c) => equipment.includes(c) && quantity(p, c) >= 9 ? -1 : cards[c][1]);
          if (Math.max(...prices) >= 0) {
            stealTarget = r;
            bestIdx = prices.indexOf(Math.max(...prices));
            break;
          }
        }
        if (!stealTarget) continue;
        return { type: 'card', card, target: stealTarget.id, cardIndex: bestIdx };
      }
      return { type: 'card', card, target };
    }
  }
  if (!s.expanded && leads(s,p,firm.construction)) {
    const id = board(s).find((t) => {
      const price = expansionPrice(s,p,t.id);
      return price && p.cash >= price + 4000;
    })?.id;
    if (id != null) return { type: 'expand', id };
  }
  if (closedMarket(s)) return { type: 'roll' };
  const i = p.shares.findIndex(
    (n, i) => n > 0 && !tradeLimit(s.market[i], false) && (p.bank < 1600 || s.market[i].trend < 0)
  );
  if (i >= 0) return { type: 'trade', i, buy: false, n: 0 };
  const picks = s.market
    .map((m, i) => ({ ...m, i }))
    .filter((m) => availableShares(s,p,m.i) >= 10 && m.trend >= 0 && m.profit >= 0 && m.price * 10 + 6000 <= p.bank)
    .sort((a, b) => b.trend - a.trend || b.profit - a.profit || b.change - a.change);
  if (picks.length && p.shares.every((n) => n === 0) && (p.role === 1 || picks[0].profit > 0 || picks[0].trend > 0))
    return { type: 'trade', i: picks[0].i, buy: true, n: 10 };
  return { type: 'roll' };
}
function chooseBusiness(s, p, t) {
  const linked = board(s).some(({ id, city }) => city === t.city &&
    s.plots[id]?.owner === p.id && s.plots[id].type === 'land' && !s.plots[id].chain);
  if (p.role === 3 && s.players.some((q) => !q.out && q.id !== p.id && q.ride && !allied(p, q))) return 'gas';
  if (p.role >= 2 && p.hand.length < 3) return 'lab';
  return p.role === 1 || (p.role === 0 && linked) ? 'mall' : 'hotel';
}
export function decide(s) {
  if (s.discards) return { type: 'discard', index: cheapest([...s.players[0].hand, s.discards[0]]) };
  if (s.pending) {
    const target = s.pending.targets.find((id) => !allied(s.players[0], s.players[id]));
    return { type: 'respond', card: s.pending.options.find((c) => c !== '嫁祸卡' || target != null), target };
  }
  const automatic = sleepwalkAction(s);
  if (automatic) return automatic;
  const p = active(s),
    t = here(s);
  if ((s.phase !== 'hospital' || p.points < vouchers.hire) && canSubscribe(s) && p.cash >= 7000 && s.day > 2) {
    for (const i of companiesAt(s)) {
      if (i === firm.insurance && !p.insured) return { type: 'insure' };
      const m = s.market[i];
      if (leads(s,p,i) || m.bought || m.profit < 0 || m.trend < 0) continue;
      const n = Math.min(availableShares(s,p,i,true), Math.floor((p.cash - 5000) / m.price),
        40, Math.max(...s.players.map((q) => q.shares[i])) + 1 - p.shares[i]);
      if (n > 0) return { type: 'subscribe', i, n };
    }
  }
  switch (s.phase) {
    case 'lottery': {
      const n = Array.from({ length: 36 }, (_, i) => 1 + (s.seed + i + p.id) % 36)
        .find((n) => s.lottery.tickets[n] == null);
      return n && p.cash >= 5500 ? { type: 'ticket', n } : { type: 'done' };
    }
    case 'auction': {
      const a = s.auction,
        bidder = s.players[a.queue[0]];
      const limit = Math.min(bidder.cash - 1500, value(s, board(s)[a.tile], a.lot.level));
      const n = a.bidder < 0 ? 0 : 500;
      return { type: 'bid', n: a.price + n <= limit ? n : -1 };
    }
    case 'arcade':
      return { type: 'arcade', action: 'skip', game: s.arcade.game };
    case 'ready': {
      const move = strategy(s, p);
      if (move.type === 'roll' && maxDice(p) > 1) {
        const nearBomb = p.bombs.some((steps) => steps < 12);
        move.dice = nearBomb || p.cash + p.bank < 3000 ? 1 : maxDice(p);
      }
      return move;
    }
    case 'move':
      return {
        type: 'step',
        id: choices(s).sort((a, b) => score(s, p, b, p.pos, s.left) - score(s, p, a, p.pos, s.left))[0],
      };
    case 'offer': {
      const lot = s.plots[t.id];
      if (lot?.closed || lot?.loan || lot?.chain || fixedLevel(lot?.type)) break;
      if (lot?.type === 'lab' && !lot.project) {
        const card = research.slice(0, lot.level).reverse().find((item) => !quantity(p, item));
        if (card) return { type: 'research', card };
      }
      if (unlucky(p) || lot?.level >= 5) break;
      if (p.cash >= cost(s, p, t) + (p.role === 0 ? 0 : 1200)) {
        if (lot?.type === 'plot') return { type: 'buy', building: chooseBusiness(s, p, t) };
        return { type: 'buy' };
      }
      break;
    }
    case 'bank':
      if (bankMode(s) === 'stayBank') {
        const liquid = p.cash + p.bank;
        if (p.loanDebt && liquid >= p.loanDebt + 5000) return { type: 'repay' };
        if (!p.loanDebt && liquid < 4000 && loanLimit(s, p))
          return { type: 'borrow', n: Math.min(10000, loanLimit(s, p)) };
      }
      if (p.cash < 4000 && p.bank) return { type: 'bank', n: -p.bank };
      if (p.cash > 12000) return { type: 'bank', n: p.cash - 9000 };
      break;
    case 'travel':
      if (p.cash >= fare(s, t) && (t.kind === 'airport' || s.map !== 'taiwan' || p.pos >= 78))
        return { type: 'travel', id: t.travel[s.day % t.travel.length] };
      break;
    case 'shop': {
      const surplus = items(p).find((c) => quantity(p, c) > 2 && !s.shelf.bought.includes(c));
      if (surplus && p.points < 35) return { type: 'sell', card: surplus };
      const desired = ['免费卡', '免罪卡', '遥控骰子', p.dice === 1 && '机车', '查税卡', '机器娃娃', ...s.shelf.list];
      const card = desired.find((c) => s.shelf.list.includes(c) && !s.shelf.bought.includes(c) &&
        !quantity(p, c) && shopPrice(s,p,c) <= p.points && (equipment.includes(c) || p.hand.length < 15));
      if (card) return { type: 'shop', card };
      break;
    }
    case 'magic': {
      const group = targets(s);
      if (group.some((q) => q.id === p.id || allied(p, q)) && group.some((q) => q.id !== p.id && !allied(p, q)))
        return { type: 'spell', spell: 'draw' };
      const scores = Object.keys(spells).map((spell) => {
        const score = group.reduce((sum, q) => {
          const ally = q.id === p.id || allied(p, q);
          const lot = s.plots[q.pos];
          const building = lot && (lot.owner === p.id || allied(p, s.players[lot.owner]) ? 1 : -1);
          if (spell === 'build') return sum + (lot && !lot.loan && !lot.chain && !fixedLevel(lot.type) &&
            lot.type !== 'plot' && lot.level < 5 ? building * 5 : 0);
          if (spell === 'damage') return sum - (lot?.level && !lot.loan ? building * 4 : 0);
          if (spell === 'auction') return sum - (lot && !lot.loan ? building * 3 : 0);
          const impact = { draw: q.hand.length < 15 ? 2 : 0, hospital: -4, jail: -4,
            stay: -1, deposit: q.cash > 3000 ? -2 : 0, reverse: -1,
            fate: badGod(q.god) ? -5 : q.god ? 3 : -1, sellcards: -q.hand.length,
            selltools: -Object.values(q.tools).reduce((a, b) => a + b, 0) }[spell];
          return sum + (ally ? impact : -impact);
        }, 0);
        return { spell, score };
      });
      const best = scores.sort((a, b) => b.score - a.score)[0];
      return { type: 'spell', spell: best.score > 0 ? best.spell : 'draw' };
    }
    case 'jail':
    case 'hospital': {
      const partner = s.players.find((q) => !q.out && q[s.phase] && allied(p, q));
      if (partner && p.points >= vouchers.release)
        return { type: 'facility', kind: 'release', target: partner.id };
      const rivals = s.players.filter((q) => !q.out && q.id !== p.id && !allied(p, q));
      if (s.day <= 2 || !rivals.length || p.points < vouchers.hire) break;
      const rich = rivals.some((q) => q.points >= vouchers.hire * 2);
      const income = s.market.some((m) => m.profit > 0) || Object.values(s.plots).some((lot) => lot.lastFee && rivals.some((q) => q.id === lot.owner));
      const order = s.phase === 'jail' ? (rich ? ['thief','robber'] : ['robber','thief'])
        : (income ? ['spy','thug'] : ['thug','spy']);
      const kind = order.find((key) => available(s, hires[key].kind));
      if (kind) return { type: 'facility', kind };
      break;
    }
    case 'stay':
    case 'skip':
    case 'end':
      return { type: 'next' };
  }
  return { type: 'done' };
}

// The bulletin is derived from today's holdings, without consuming a dice roll.
// Only bid occasionally (every 6 days, plus a 6-day cooldown after any deal/decline)
// so AI buyers do not nag the player every single turn.
export const OFFER_INTERVAL_DAYS = 6;
export function incomingOffer(s) {
  if (s.day < 3) return null;
  if ((s.day - 3) % OFFER_INTERVAL_DAYS !== 0) return null;
  if (s.offerDay != null && s.day - s.offerDay < OFFER_INTERVAL_DAYS) return null;
  const peers = partners(s);
  if (!peers.length) return null;
  const items = inventory(s, s.players[0]);
  for (let i = 0; i < peers.length; i++) {
    const peer = peers[(s.day + i) % peers.length];
    for (const item of items) {
      const { kind, id, price, max, key } = item;
      if (kind === 'plot' && !board(s).some((t) => t.city === board(s)[id].city &&
        s.plots[t.id]?.owner === peer.id && !s.plots[t.id].chain)) continue;
      if (kind === 'stock' && (!peer.shares[id] || s.market[id].change <= 0)) continue;
      if (kind === 'card' && (peer.hand.length >= 3 || quantity(peer, id))) continue;
      const qty = Math.min(10, max);
      const offer = { type: 'exchange', partner: peer.id, give: { key, qty }, take: null, cash: -price * qty };
      const { a, error } = evaluateExchange(s, offer);
      if (!error) return { offer, label: a.label };
    }
  }
  return null;
}
