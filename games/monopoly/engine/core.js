const query = new URL(import.meta.url).search;
const { produce } = await import(new URL(`../../../vendor/immer.mjs${query}`, import.meta.url).href);
const { maps, board, choices, here, isProperty, place, fixedLevel, previous } = await import(
  new URL(`../data/maps.js${query}`, import.meta.url).href
);
const { cards, spirits, badGod, stocks, arcadeGames } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { active, name, note, owned, random, draw, detain, allied, disband, cardDefaults } = await import(
  new URL(`./base.js${query}`, import.meta.url).href
);
const {
  cost,
  worth,
  pay,
  rent,
  benefits,
  levelOf,
  purchase,
  property,
  trade,
  openingMarket,
  openMarket,
  borrow,
  repay,
  settleLoans,
  bid,
  newLottery,
  buyTicket,
  midMonth,
} = await import(new URL(`./economy.js${query}`, import.meta.url).href);
const { useCard, event, pass, spawn, possess, clearRoad, damage, improve } = await import(
  new URL(`./effects.js${query}`, import.meta.url).href
);

export const defaults = { map: 'taiwan', count: 4, role: 0, mode: 'knockout', limit: 90, target: 150000 };
export function newGame(config = {}, seed = Date.now()) {
  const { map, count, role, mode, limit, target } = { ...defaults, ...config };
  const tiles = board({ map });
  const starts = maps[map].starts || [maps[map].start];
  const players = Array.from({ length: count }, (_, id) => {
    const pos = starts[id % starts.length];
    return {
      id,
      role: (role + id) % 4,
      pos,
      prev: previous(tiles[pos]),
      reverse: false,
      cash: 24000,
      bank: 10000,
      loanDebt: 0,
      loanDue: 0,
      stay: false,
      points: 60,
      out: false,
      shares: stocks.map(() => 0),
      basis: stocks.map(() => 0),
      hand: ['遥控骰子', '路障', '请神卡'],
      dice: 1,
      ride: 0,
      control: 0,
      slow: 0,
      free: false,
      god: '',
      days: 0,
      hospital: 0,
      jail: 0,
      sleep: 0,
      ...cardDefaults,
      bomb: 0,
    };
  });
  const state = {
    v: 1,
    map,
    mode,
    limit,
    target,
    players,
    day: 1,
    turn: 0,
    left: 0,
    used: false,
    phase: 'ready',
    seed: seed >>> 0,
    market: openingMarket(seed),
    lottery: newLottery(),
    arcade: null,
    auction: null,
    drive: 0,
    plots: {},
    spirits: {},
    traps: {},
    log: ['四路出发，你从' + tiles[starts[0]].city + '启程，先用卡或掷骰子'],
    peak: 34000,
    winner: -1,
  };
  for (let i = 0; i < 5; i++) spawn(state);
  return state;
}
export const fare = (s, t) => (t.kind === 'airport' ? 800 : s.map === 'taiwan' ? 0 : 300);
export const ranking = (s) => s.players.slice().sort((a, b) => worth(s, b) - worth(s, a) || a.id - b.id);
function result(s, timeout = false) {
  s.peak = Math.max(s.peak, worth(s, s.players[0]));
  const alive = s.players.filter((p) => !p.out);
  if (
    !timeout &&
    !s.players[0].out &&
    alive.length > 1 &&
    !(s.mode === 'goal' && alive.some((p) => worth(s, p) >= s.target))
  )
    return false;
  s.winner = (ranking(s).find((p) => !p.out) || ranking(s)[0]).id;
  s.arcade = null;
  s.phase = 'over';
  s.left = 0;
  return true;
}
function dawn(s, cues) {
  if (s.day % 30 === 0) {
    for (const p of s.players)
      if (!p.out) {
        p.bank += Math.floor(p.bank / 10);
        p.points += 30;
        draw(s, p);
      }
    note(s, '月结到账 · 存款利息一成，宝箱送 30 点券和一张卡');
  }
  if (s.mode === 'time' && s.day >= s.limit) {
    result(s, true);
    return;
  }
  s.day++;
  openMarket(s);
  if (s.day % 30 === 15) midMonth(s, cues);
  spawn(s);
  for (const lot of Object.values(s.plots)) {
    if (lot.closed) lot.closed--;
    else if (!lot.loan) {
      const owner = s.players[lot.owner];
      if (lot.type === 'land') continue;
      const { labDays, labPoints, parkPoints } = benefits(levelOf(lot));
      if (lot.type === 'lab' && s.day % labDays === 0) {
        draw(s, owner);
        owner.points += labPoints;
      }
      if (lot.type === 'park') owner.points += parkPoints;
    }
  }
  for (const p of s.players)
    if (!p.out) {
      if (p.allyDays && p.id < p.ally) {
        if (p.allyDays === 1) disband(s, p);
        else s.players[p.ally].allyDays = --p.allyDays;
      }
      if (p.god === '小福神') p.points += 10;
      if (p.days && !--p.days) possess(s, p, '');
      if (p.bomb && !--p.bomb) {
        const hit = damage(s.plots[p.pos]);
        detain(s, p, 'hospital');
        const text = name(p) + '的定时炸弹爆炸，住院 2 天' + (hit ? '，所在建筑降了一级' : '');
        note(s, text);
        if (!p.id && !cues.alert) cues.alert = { actor: p.id, tag: '定时炸弹', text, hostile: true };
      }
    }
  settleLoans(s);
}
function beginTurn(s) {
  const p = active(s);
  s.phase = p.hospital || p.sleep ? 'skip' : p.jail ? 'bail' : p.stay ? 'stay' : 'ready';
}
function next(s, cues) {
  s.left = s.drive = 0;
  s.used = false;
  do {
    s.turn = (s.turn + 1) % s.players.length;
    if (!s.turn) {
      dawn(s, cues);
      if (s.auction || s.phase === 'over' || result(s)) return;
    }
  } while (active(s).out);
  beginTurn(s);
}
function land(s, cues = null) {
  const p = active(s),
    t = here(s),
    lot = s.plots[t.id];
  s.phase = 'end';
  if (lot?.type === 'gas') return; // Fuel was charged once on crossing the entrance.
  if (isProperty(t)) {
    if (p.god === '土地公') {
      if (!lot && !t.plaza) {
        s.plots[t.id] = { owner: p.id, level: 0, loan: 0, closed: 0, type: 'land' };
        note(s, '土地公显灵，帮' + name(p) + '免费收下了' + t.landmark + '空地');
        if (cues && p.id === 0) cues.pop = { tile: t.id, text: '土地公收地', tone: 'good' };
        return;
      }
      if (lot && lot.owner !== p.id && !lot.loan) {
        lot.owner = p.id;
        note(s, '土地公显灵，帮' + name(p) + '免费占领了' + t.landmark);
        if (cues && (p.id === 0 || lot.owner === 0)) cues.pop = { tile: t.id, text: '土地公占领', tone: 'good' };
        return;
      }
    }
    if (!lot || lot.owner === p.id) {
      if (lot && lot.owner === p.id && !lot.loan && !lot.closed) {
        if (p.god === '大福神' && improve(lot)) {
          if (random(s, 3) === 0) draw(s, p);
          note(s, '大福神显灵，帮' + name(p) + '免费加盖了' + t.landmark);
          if (cues && p.id === 0) cues.pop = { tile: t.id, text: '福神加盖', tone: 'good' };
          return;
        }
        if (p.god === '小福神' && !lot.level && improve(lot)) {
          note(s, '小福神显灵，帮' + name(p) + '免费建起平房');
          if (cues && p.id === 0) cues.pop = { tile: t.id, text: '福神建房', tone: 'good' };
          return;
        }
      }
      if (!lot || (!lot.loan && !lot.closed)) {
        if (lot?.type === 'lab') draw(s, p);
        if (!fixedLevel(lot?.type) && levelOf(lot) < 5) s.phase = 'offer';
      }
    } else {
      const owner = s.players[lot.owner];
      if (allied(p, owner)) {
        note(s, name(p) + '与' + name(owner) + '结盟，免交租金');
        return;
      }
      if (rent(s, t) > 0 && p.free && p.god !== '大财神') {
        p.free = false;
        const text = name(p) + '出示免费卡，免交租金';
        note(s, text);
        if (cues && p.id === 0) cues.alert = { actor: 0, tag: '免租', text, hostile: false };
      } else {
        const amount = rent(s, t, p);
        if (amount) {
          const paid = pay(s, p, amount, owner);
          if (!p.out && lot.type === 'hotel') {
            const { stay, hotelPoints } = benefits(levelOf(lot));
            owner.points += hotelPoints;
            detain(s, p, 'sleep', stay);
            const text = `${name(p)}入住${name(owner)}的大旅馆，交租 ${paid} 并休息 ${stay} 天`;
            s.log[0] = text;
            if (cues) cues.pop = { tile: t.id, text: '-' + paid, tone: 'bad' };
            if (cues && p.id === 0) cues.alert = { actor: 0, tag: '旅馆', text, hostile: true };
          } else {
            const text = name(p) + '向' + name(owner) + '交租 ' + paid;
            note(s, text);
            if (cues)
              cues.pop = {
                tile: t.id,
                text: owner.id === 0 ? '收租 +' + paid : '交租 -' + paid,
                tone: owner.id === 0 ? 'good' : 'bad',
              };
            if (cues && (p.id === 0 || owner.id === 0))
              cues.alert = { actor: p.id, tag: p.id === 0 ? '交租' : '收租', text, hostile: p.id === 0 };
          }
        } else note(s, name(p) + '免交租金');
      }
    }
    return;
  }
  switch (t.kind) {
    case 'shop':
    case 'magic':
    case 'bank':
      s.phase = t.kind;
      break;
    case 'port':
    case 'airport':
      s.phase = 'travel';
      break;
    case 'arcade': {
      if (p.id) awardArcade(s, p, 20 + random(s, 31), cues);
      else {
        const games = Object.keys(arcadeGames);
        s.arcade = { game: games[random(s, games.length)], seed: s.seed };
        s.phase = 'arcade';
      }
      break;
    }
    case 'chest':
      p.points += 30;
      draw(s, p);
      note(s, name(p) + '开宝箱，获得 30 点券和一张卡');
      if (cues) cues.pop = { tile: t.id, text: '+30 券 +1卡', tone: 'good' };
      break;
    case 'jail':
    case 'hospital':
      s.phase = t.kind;
      break;
    default:
      event(s, p, t.kind, cues);
  }
}
function arrive(s, cues = null) {
  const t = here(s),
    p = active(s);
  if (!pass(s, p, t, cues)) {
    s.left = 0;
    s.phase = 'end';
    return;
  }
  if (!s.left) {
    land(s, cues);
    return;
  }
  if (t.kind === 'bank') s.phase = 'bank';
  else if (t.travel.length) s.phase = 'travel';
  else s.phase = 'move';
}
function roll(s, p) {
  const dice = Array.from({ length: p.dice }, () => random(s, 6) + 1);
  s.left = p.slow ? 1 : p.control || dice.reduce((a, b) => a + b);
  s.drive = p.dice > 1 ? s.left : 0;
  const faces = p.control || p.slow ? [s.left] : dice;
  note(s, name(p) + '掷出 ' + faces.join(' + ') + '，出发');
  p.control = 0;
  if (p.slow) p.slow--;
  if (p.ride && !--p.ride) p.dice = 1;
  s.phase = 'move';
  return faces;
}
function awardArcade(s, p, points, cues) {
  p.points += points;
  note(s, name(p) + (points ? '在路边游戏亭赢得 ' + points + ' 点券' : '离开了路边游戏亭'));
  if (points && cues) cues.pop = { tile: p.pos, text: '+' + points + ' 点券', tone: 'good' };
  s.arcade = null;
  s.phase = 'end';
}

// Both the human scheduler and AI follow this blind route, without evaluating rivals or retaining cash.
export function sleepwalkAction(s) {
  const p = active(s);
  if (!p.sleepwalk || s.auction || ['arcade', 'over'].includes(s.phase)) return null;
  switch (s.phase) {
    case 'ready':
      return { type: 'roll' };
    case 'move':
      return { type: 'step', id: choices(s)[0] };
    case 'offer': {
      const t = here(s);
      const lot = s.plots[t.id];
      if (p.cash < cost(s, p, t) || lot?.loan || lot?.closed || fixedLevel(lot?.type) || levelOf(lot) >= 5)
        return { type: 'done' };
      return t.plaza && !s.plots[t.id] ? { type: 'buy', building: 'hotel' } : { type: 'buy' };
    }
    case 'stay':
    case 'skip':
    case 'end':
      return { type: 'next' };
    default:
      return { type: 'done' };
  }
}
function apply(s, c, cues) {
  const p = active(s),
    t = here(s);
  if (s.phase === 'over') return false;
  if (s.phase === 'auction') {
    const bankruptcy = s.players[s.auction.lot.owner].out;
    if (c.type !== 'bid' || !bid(s, c.n)) return false;
    if (!s.auction) {
      if (bankruptcy) s.phase = 'end';
      else beginTurn(s);
    }
    return true;
  }
  if (s.phase === 'arcade') {
    if (c.type !== 'arcade' || !Number.isSafeInteger(c.points) || c.points < 0 || c.points > 90) return false;
    awardArcade(s, p, c.points, cues);
    return true;
  }
  const automatic = sleepwalkAction(s);
  if (automatic) {
    if (automatic.type !== c.type) return false;
    c = automatic;
  }
  if (c.type === 'ticket' && !p.out && !['skip', 'stay', 'end', 'bail'].includes(s.phase))
    return buyTicket(s, p, c.n);
  if (c.type === 'trade' && ['ready', 'offer', 'bank'].includes(s.phase)) return trade(s, p, c.i, c.buy, c.n);
  if (c.type === 'property' && ['ready', 'offer', 'bank'].includes(s.phase))
    return property(s, p, c.id, c.action);
  if (
    c.type === 'done' &&
    ['bank', 'travel', 'offer', 'shop', 'magic', 'jail', 'hospital', 'bail'].includes(s.phase)
  ) {
    if (s.phase === 'bail') s.phase = 'skip';
    else s.phase = s.left ? 'move' : 'end';
    return true;
  }
  switch (s.phase) {
    case 'ready':
      if (c.type === 'roll') cues.faces = roll(s, p);
      else if (c.type === 'card' && useCard(s, c, cues)) {
        if (s.phase === 'land') land(s, cues);
        if (s.phase === 'arrive') arrive(s, cues);
      } else return false;
      break;
    case 'move': {
      const options = choices(s);
      const id = c.id ?? (options.length === 1 ? options[0] : null);
      if (c.type !== 'step' || !options.includes(id)) return false;
      cues.to = id;
      p.prev = p.pos;
      p.pos = id;
      p.reverse = false;
      s.left--;
      const destination = here(s);
      if (!s.left || s.traps[id] || destination.kind === 'bank' || destination.travel.length)
        note(s, name(p) + '到达 · ' + place(destination));
      arrive(s, cues);
      break;
    }
    case 'bank': {
      if (c.type === 'borrow') return borrow(s, p, c.n);
      if (c.type === 'repay') return repay(s, p);
      if (c.type !== 'bank' || !Number.isSafeInteger(c.n) || !c.n || c.n > p.cash || -c.n > p.bank)
        return false;
      p.cash -= c.n;
      p.bank += c.n;
      break;
    }
    case 'offer': {
      const before = p.cash;
      if (c.type !== 'buy' || !purchase(s, p, t, { building: c.building })) return false;
      const spent = before - p.cash;
      const lot = s.plots[t.id];
      const tag = lot.level ? '升至 Lv.' + lot.level : '购地';
      cues.pop = { tile: t.id, text: `${tag} -${spent}`, tone: 'gold' };
      s.phase = 'end';
      break;
    }
    case 'travel': {
      const fee = fare(s, t);
      if (c.type !== 'travel' || !t.travel.includes(c.id) || p.cash < fee) return false;
      p.cash -= fee;
      cues.to = c.id;
      p.pos = c.id;
      p.prev = -1;
      p.reverse = false;
      note(s, name(p) + '抵达' + here(s).city + '，交通费 ' + fee);
      if (!pass(s, p, here(s), cues)) s.left = 0;
      s.phase = s.left ? 'move' : 'end';
      break;
    }
    case 'magic':
      if (c.type !== 'spell' || p.points < 25 || !['bless', 'draw', 'slow'].includes(c.spell)) return false;
      p.points -= 25;
      if (c.spell === 'bless') possess(s, p, spirits[random(s, 6)], cues);
      if (c.spell === 'draw') draw(s, p, 2);
      if (c.spell === 'slow') for (const a of s.players) if (!a.out && a.id !== p.id) a.slow = 2;
      s.phase = 'end';
      break;
    case 'jail': {
      const others = s.players.filter((a) => !a.out && a.id !== p.id);
      if (c.type !== 'facility' || !['thief', 'robber'].includes(c.kind) || !others.length) return false;
      if (c.kind === 'thief') {
        if (p.points < 60) return false;
        p.points -= 60;
        const victim = others.slice().sort((a, b) => b.points - a.points || a.id - b.id)[0];
        const stolen = Math.floor(victim.points / 2);
        victim.points -= stolen;
        p.points += stolen;
        clearRoad(s, p);
        const text = `${name(p)}在监狱保释小偷，偷走${name(victim)} ${stolen} 点券并清除了前方障碍`;
        note(s, text);
        cues.alert = { actor: p.id, tag: '小偷', text, hostile: victim.id === 0 };
        cues.pop = { tile: t.id, text: stolen ? `+${stolen} 券` : '清障完成', tone: 'good' };
      } else {
        if (p.points < 80) return false;
        p.points -= 80;
        const victim = others.slice().sort((a, b) => b.cash - a.cash || a.id - b.id)[0];
        const cash = Math.floor((victim.cash * 15) / 100);
        pay(s, victim, cash, p);
        let cardNote = '';
        if (victim.hand.length && p.hand.length < 8) {
          const [card] = victim.hand.splice(random(s, victim.hand.length), 1);
          p.hand.push(card);
          cardNote = `并抢走「${card}」`;
        }
        const text = `${name(p)}在监狱保释强盗，抢走${name(victim)} ${cash} 现金${cardNote}`;
        note(s, text);
        cues.alert = { actor: p.id, tag: '强盗', text, hostile: victim.id === 0 };
        cues.pop = { tile: t.id, text: `+${cash}`, tone: 'gold' };
      }
      s.phase = 'end';
      break;
    }
    case 'hospital': {
      const others = s.players.filter((a) => !a.out && a.id !== p.id);
      if (c.type !== 'facility' || !['cure', 'thug'].includes(c.kind)) return false;
      if (c.kind === 'cure') {
        if (p.points < 30 || (!badGod(p.god) && !p.bomb)) return false;
        p.points -= 30;
        const removed = [];
        if (badGod(p.god)) {
          removed.push(p.god);
          possess(s, p, '');
        }
        if (p.bomb) {
          removed.push('定时炸弹');
          p.bomb = 0;
        }
        const text = `${name(p)}在医院急诊驱邪，送走了${removed.join('与')}`;
        note(s, text);
        cues.alert = { actor: p.id, tag: '驱邪', text, hostile: false };
        cues.pop = { tile: t.id, text: '已清除厄运', tone: 'good' };
      } else {
        if (p.points < 70 || !others.length) return false;
        p.points -= 70;
        const victim = others
          .slice()
          .sort((a, b) => owned(s, b).length - owned(s, a).length || a.id - b.id)[0];
        const fee = Math.max(1000, owned(s, victim).length * 500);
        const got = pay(s, victim, fee, p);
        const text = `${name(p)}在医院雇佣流氓，向${name(victim)}收走保护费 ${got}`;
        note(s, text);
        cues.alert = { actor: p.id, tag: '流氓', text, hostile: victim.id === 0 };
        cues.pop = { tile: t.id, text: `+${got}`, tone: 'gold' };
      }
      s.phase = 'end';
      break;
    }
    case 'shop':
      if (
        c.type !== 'shop' ||
        !Object.hasOwn(cards, c.card) ||
        p.points < cards[c.card][1] ||
        p.hand.length >= 8
      )
        return false;
      p.points -= cards[c.card][1];
      p.hand.push(c.card);
      note(s, name(p) + '在道具屋购入「' + c.card + '」（-' + cards[c.card][1] + '点券）');
      break;
    case 'bail':
      if (c.type === 'card' && c.card === '免罪卡' && useCard(s, c, cues)) {
        beginTurn(s);
        break;
      }
      if (c.type !== 'bail' || p.cash < 1200) return false;
      p.cash -= 1200;
      p.jail = 0;
      beginTurn(s);
      break;
    case 'stay':
      if (c.type !== 'next') return false;
      p.stay = false;
      land(s, cues);
      break;
    case 'skip': {
      if (c.type !== 'next') return false;
      const reason = p.hospital
        ? `住院休养中（余 ${p.hospital} 天）`
        : p.sleep
          ? `休息中（余 ${p.sleep} 天）`
          : p.jail
            ? `服刑中（余 ${p.jail} 天）`
            : '暂停一回合';
      const text = name(p) + reason + '，本回合跳过';
      note(s, text);
      if (p.id === 0)
        cues.alert = { actor: 0, tag: p.hospital ? '住院' : p.jail ? '服刑' : '休息', text, hostile: true };
      for (const key of ['sleep', 'hospital', 'jail']) if (p[key]) p[key]--;
      s.phase = 'end';
      break;
    }
    case 'end':
      if (c.type !== 'next') return false;
      if (p.sleepwalk) p.sleepwalk--;
      next(s, cues);
      break;
    default:
      return false;
  }
  return true;
}
// Presentation cues are derived in the same transition as the save, never replayed into it.
export function transition(s, c) {
  const cues = {};
  const game = produce(s, (draft) => {
    if (!apply(draft, c, cues)) return s;
    if (draft.auction) {
      draft.phase = 'auction';
      draft.left = 0;
    } else if (draft.phase !== 'over') result(draft);
  });
  return { game, ...cues };
}
export function dispatch(s, c) {
  return transition(s, c).game;
}
