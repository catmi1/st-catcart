/**
 * Adapter bridging CatCart's redacted Mahjong state into the official MIT
 * `@kobalab/majiang-core@1.4.1` + `@kobalab/majiang-ai@1.3.0` (電脳麻将) engine.
 *
 * Strictly redacted: only reads seat 0's hand/red-fives and public table info
 * (rivers, open melds, revealed dora indicators, remaining wall count, riichi).
 * Never inspects opponent hands or wall order.
 *
 * Hot-reload: propagates import.meta.url query string.
 */

const query = new URL(import.meta.url).search;
const { Majiang, MajiangAI } = await import(
  new URL(`../../../vendor/majiang-ai.mjs${query}`, import.meta.url).href
);
const { isNumberTile, tileSuit, countsFromTiles } = await import(
  new URL(`../tiles.js${query}`, import.meta.url).href
);

// Bijective mapping between CatCart tile IDs (0..33) and kobalab notation (m/s/p/z).
// Note: CatCart uses 31=中, 32=发, 33=白; kobalab uses z5=白, z6=發, z7=中.
export function tileIdToKoba(id, isRed = false) {
  if (id >= 0 && id <= 8) return `m${isRed && id === 4 ? 0 : id + 1}`;
  if (id >= 9 && id <= 17) return `s${isRed && id === 13 ? 0 : id - 9 + 1}`;
  if (id >= 18 && id <= 26) return `p${isRed && id === 22 ? 0 : id - 18 + 1}`;
  if (id >= 27 && id <= 30) return `z${id - 27 + 1}`;
  if (id === 31) return 'z7'; // 红中
  if (id === 32) return 'z6'; // 发财
  if (id === 33) return 'z5'; // 白板
  return null;
}

export function kobaToTileId(code) {
  if (!code || code.length < 2) return null;
  const s = code[0];
  const raw = Number(code[1]);
  if (!Number.isFinite(raw)) return null;
  const n = raw === 0 ? 5 : raw;
  if (s === 'm') return n - 1;
  if (s === 's') return 9 + n - 1;
  if (s === 'p') return 18 + n - 1;
  if (s === 'z') {
    if (n >= 1 && n <= 4) return 26 + n;
    if (n === 5) return 33; // 白板
    if (n === 6) return 32; // 发财
    if (n === 7) return 31; // 红中
  }
  return null;
}

function encodeHandSegment(tiles, redMap) {
  const buckets = { m: [], p: [], s: [], z: [] };
  const redLeft = redMap ? { ...redMap } : {};
  for (const id of tiles) {
    const useRed = Boolean(redLeft[id] > 0);
    if (useRed) redLeft[id] -= 1;
    const code = tileIdToKoba(id, useRed);
    if (!code) continue;
    buckets[code[0]].push(code[1]);
  }
  let out = '';
  for (const s of ['m', 'p', 's', 'z']) {
    if (buckets[s].length === 0) continue;
    buckets[s].sort((a, b) => (a === '0' ? 5.5 : Number(a)) - (b === '0' ? 5.5 : Number(b)));
    out += s + buckets[s].join('');
  }
  return out;
}

function encodeMeld(m, redLeft) {
  if (!m || !Array.isArray(m.tiles) || m.tiles.length < 3) return null;
  const firstCode = tileIdToKoba(m.tiles[0], false);
  if (!firstCode) return null;
  const suit = firstCode[0];
  const digits = m.tiles.map((id) => {
    const useRed = Boolean(redLeft && redLeft[id] > 0);
    if (useRed) redLeft[id] -= 1;
    const c = tileIdToKoba(id, useRed);
    return c ? c[1] : '1';
  });
  if (m.type === 'chi') {
    digits.sort((a, b) => (a === '0' ? 5 : Number(a)) - (b === '0' ? 5 : Number(b)));
    return `${suit}${digits[0]}-${digits[1]}${digits[2]}`;
  }
  if (m.type === 'an_gang') {
    return `${suit}${digits.slice(0, 4).join('')}`;
  }
  if (m.type === 'ming_gang' || m.type === 'bu_gang') {
    return `${suit}${digits.slice(0, 4).join('')}+`;
  }
  // pong
  return `${suit}${digits.slice(0, 3).join('')}+`;
}

function shoupaiToCatCart(shoupai, rongpai) {
  const handTiles = [];
  for (const s of ['m', 'p', 's', 'z']) {
    const arr = shoupai._bingpai[s];
    for (let n = 1; n < arr.length; n += 1) {
      const id = kobaToTileId(`${s}${n}`);
      if (id === null) continue;
      for (let k = 0; k < arr[n]; k += 1) handTiles.push(id);
    }
  }
  const melds = (shoupai._fulou || []).map((m) => {
    const suit = m[0];
    const digits = [...m.matchAll(/\d/g)].map((x) => kobaToTileId(`${suit}${x[0]}`));
    const hasDir = /[+\-=]/.test(m);
    const isChi = digits.length === 3 && digits[0] !== digits[1];
    let type = 'pong';
    if (isChi) type = 'chi';
    else if (digits.length === 4) type = hasDir ? 'ming_gang' : 'an_gang';
    return { type, tiles: digits, from: 3 };
  });
  let winTile = null;
  if (rongpai) {
    winTile = kobaToTileId(rongpai);
    if (winTile !== null) handTiles.push(winTile);
  } else if (shoupai._zimo) {
    winTile = kobaToTileId(shoupai._zimo);
  } else if (handTiles.length > 0) {
    winTile = handTiles[handTiles.length - 1];
  }
  return { handTiles, melds, winTile };
}

class PresetMajiangAI extends MajiangAI {
  constructor(seat, preset, state) {
    super(seat);
    this._catPreset = preset;
    this._catPresetId = preset?.id || state?.presetId || 'riichi';
    this._catState = state;
  }

  get_defen(shoupai, rongpai) {
    if (this._catPresetId === 'riichi') {
      return super.get_defen(shoupai, rongpai);
    }
    const key = shoupai.toString() + (rongpai || '');
    if (this._defen_cache[key] != null) return this._defen_cache[key];

    const scoreWin = this._catPreset?.scoring?.scoreWin;
    if (typeof scoreWin !== 'function') {
      this._defen_cache[key] = 1000;
      return 1000;
    }

    const { handTiles, melds, winTile } = shoupaiToCatCart(shoupai, rongpai);
    const dealer = this._catState?.dealer ?? 0;
    const windRound = this._catState?.matchProgress?.windRound ?? 0;
    const seatWind = (0 - dealer + 4) % 4;
    const dingqueSuit = this._catState?.dingqueSuits?.[0] ?? null;

    let score = 0;
    try {
      const bd = scoreWin({
        handTiles,
        melds,
        winTile,
        isSelfDraw: !rongpai,
        seat: 0,
        dealer,
        isWinnerDealer: dealer === 0,
        windRound,
        seatWind,
        dingqueSuit,
        flowers: this._catState?.flowers?.[0] || [],
      });
      if (this._catPresetId === 'guobiao') {
        score = bd && bd.meetsMinFan ? Math.max(8, bd.mainFan || 8) * 1000 : 0;
      } else if (this._catPresetId === 'sichuan') {
        score = bd ? Math.max(1, bd.singlePayment || 1) * 1000 : 0;
      } else {
        // hometown: scoreWin returns singlePayment / subtotal * multiplier
        const pay = bd ? (bd.singlePayment || ((bd.subtotal || 1) * (bd.multiplier || 1))) : 0;
        score = bd ? Math.max(1, pay) * 1000 : 0;
      }
    } catch {
      score = 0;
    }

    this._defen_cache[key] = score;
    return score;
  }
}

function buildPlayerSnapshot(state, preset) {
  const presetId = preset?.id || state.presetId || 'riichi';
  const dealer = state.dealer ?? 0;
  // In kobalab, seat wind menfeng = (id + 4 - qijia + 4 - jushu) % 4.
  // Setting id = 0, qijia = dealer, jushu = 0 makes seat 0 have exact seatWind = (4 - dealer) % 4.
  const menfeng = (4 - (dealer % 4)) % 4;
  const windRound = (state.matchProgress?.windRound ?? 0) % 4;
  const redEnabled = presetId === 'riichi' && state.redFives?.enabled !== false;

  const rule = Majiang.rule({
    '赤牌': redEnabled ? { m: 1, p: 1, s: 1 } : { m: 0, p: 0, s: 0 },
    'クイタンあり': true,
  });

  const player = new PresetMajiangAI(0, preset, state);
  player.kaiju({
    id: 0,
    rule,
    title: '',
    player: ['0', '1', '2', '3'],
    qijia: dealer % 4,
  });

  const rawHand = (state.hands?.[0] || []).slice();
  const melds = state.melds?.[0] || [];
  const handRedMap = redEnabled && state.redFives?.hands?.[0]
    ? { ...state.redFives.hands[0] }
    : {};
  const meldRedMap = redEnabled && state.redFives?.melds?.[0]
    ? { ...state.redFives.melds[0] }
    : {};

  // Separate drawn tile if it's currently player's discard turn (14 - 3*melds tiles)
  const needsDiscard = rawHand.length + melds.length * 3 === 14;
  let drawnCode = null;
  let baseHand = rawHand;
  if (needsDiscard && rawHand.length > 0) {
    const handCounts = countsFromTiles(rawHand);
    const drawTarget = state.drawnTile != null && rawHand.includes(state.drawnTile)
      ? state.drawnTile
      : rawHand[rawHand.length - 1];
    const idx = rawHand.lastIndexOf(drawTarget);
    baseHand = rawHand.slice(0, idx).concat(rawHand.slice(idx + 1));
    // If all copies of drawTarget in hand are red, the drawn copy must be red; otherwise keep red in baseHand
    const isDrawnRed = Boolean(handRedMap[drawTarget] > 0 && handCounts[drawTarget] <= handRedMap[drawTarget]);
    if (isDrawnRed) handRedMap[drawTarget] -= 1;
    drawnCode = tileIdToKoba(drawTarget, isDrawnRed);
  }

  const handStr = encodeHandSegment(baseHand, handRedMap);
  const meldStrs = melds.map((m) => encodeMeld(m, meldRedMap)).filter(Boolean);
  const fullShoupai = meldStrs.length ? `${handStr},${meldStrs.join(',')}` : handStr;

  const shoupaiArr = ['', '', '', ''];
  shoupaiArr[menfeng] = fullShoupai;

  const indicators = presetId === 'riichi' && Array.isArray(state.deadWall?.dora)
    ? state.deadWall.dora
      .slice(0, Math.max(1, Math.min(5, state.doraRevealed || 1)))
      .map((id) => tileIdToKoba(id, false))
      .filter(Boolean)
    : ['m1'];

  const defen = [0, 1, 2, 3].map((kSeat) => {
    const catSeat = (dealer + kSeat) % 4;
    return state.scores?.[catSeat] ?? 25000;
  });

  player.qipai({
    zhuangfeng: windRound,
    jushu: 0,
    changbang: state.matchProgress?.honba ?? 0,
    lizhibang: state.riichiSticks ?? 0,
    defen,
    baopai: indicators[0] || 'm1',
    shoupai: shoupaiArr,
  });

  for (let i = 1; i < indicators.length; i += 1) {
    player.kaigang({ baopai: indicators[i] });
  }

  // Feed public visible rivers & opponent open melds into SuanPai (strictly redacted)
  const safeDecrease = (code) => {
    if (!code) return;
    const s = code[0];
    const n = Number(code[1]);
    if (player._suanpai._paishu[s]?.[n] > 0) {
      player._suanpai._paishu[s][n] -= 1;
    }
    if (n === 0 && player._suanpai._paishu[s]?.[5] > 0) {
      player._suanpai._paishu[s][5] -= 1;
    }
  };

  for (const d of state.discards || []) {
    const code = tileIdToKoba(d.tile, false);
    if (!code) continue;
    const kSeat = (d.seat - dealer + 4) % 4;
    safeDecrease(code);
    player._suanpai._dapai[kSeat][code] = true;
    try {
      player._model.he[kSeat].dapai(code);
    } catch {
      // Ignore river overflow in endless custom setups
    }
  }

  for (let catSeat = 1; catSeat < 4; catSeat += 1) {
    const kSeat = (catSeat - dealer + 4) % 4;
    for (const m of state.melds?.[catSeat] || []) {
      if (m.type === 'an_gang') continue;
      for (const t of m.tiles || []) safeDecrease(tileIdToKoba(t, false));
    }
    if (presetId === 'riichi' && state.riichiSeats?.[catSeat]) {
      player._suanpai._lizhi[kSeat] = true;
      player._model.shoupai[kSeat]._lizhi = true;
    }
  }

  if (presetId === 'sichuan') {
    player._suanpai._paishu.z = [0, 0, 0, 0, 0, 0, 0, 0];
  }

  const wallRem = Math.max(1, state.wall?.length ?? 50);
  player._suanpai._n_zimo = wallRem;
  player._model.shan._paishu = wallRem;

  if (drawnCode) {
    player.zimo({ l: menfeng, p: drawnCode });
  }

  return { player, menfeng, dealer };
}

// Lightweight LRU cache so repeated UI re-renders within the same turn are O(1)
const CACHE = new Map();
const MAX_CACHE = 24;

function makeCacheKey(state, presetId, mode) {
  const hand = (state.hands?.[0] || []).join(',');
  const melds = (state.melds?.[0] || []).map((m) => `${m.type}:${(m.tiles || []).join('.')}`).join('|');
  const red = state.redFives?.hands?.[0] ? JSON.stringify(state.redFives.hands[0]) : '';
  const dora = state.doraRevealed || 0;
  const rx = state.pendingReaction ? `${state.pendingReaction.sourceSeat}:${state.pendingReaction.tile}:${state.pendingReaction.kind}` : '';
  const riichi = Array.isArray(state.riichiSeats) ? state.riichiSeats.map((v) => (v ? 1 : 0)).join('') : '';
  const dq = state.dingqueSuits?.[0] ?? '';
  return `${mode}|${presetId}|${state.phase}|${state.currentTurn}|${state.drawnTile}|${hand}|${melds}|${red}|${dora}|${(state.discards || []).length}|${state.wall?.length}|${rx}|${riichi}|${dq}`;
}

function getCached(key, compute) {
  if (CACHE.has(key)) {
    const val = CACHE.get(key);
    CACHE.delete(key);
    CACHE.set(key, val);
    return val;
  }
  const val = compute();
  CACHE.set(key, val);
  if (CACHE.size > MAX_CACHE) {
    const oldest = CACHE.keys().next().value;
    CACHE.delete(oldest);
  }
  return val;
}

/**
 * Runs `@kobalab/majiang-ai` for seat 0's turn (gang / riichi / discard).
 */
export function evaluateTurnWithKobalab(state, preset, legalTurnActions = []) {
  const presetId = preset?.id || state.presetId || 'riichi';
  const key = makeCacheKey(state, presetId, 'turn');
  return getCached(key, () => {
    const { player } = buildPlayerSnapshot(state, preset);
    const legalDiscards = new Set(
      legalTurnActions.filter((a) => a.type === 'DISCARD').map((a) => a.tile),
    );
    const legalAnGangs = new Set(
      legalTurnActions.filter((a) => a.type === 'AN_GANG').map((a) => a.tile),
    );
    const legalBuGangs = new Set(
      legalTurnActions.filter((a) => a.type === 'BU_GANG').map((a) => a.tile),
    );
    const riichiAct = legalTurnActions.find((a) => a.type === 'RIICHI_DECLARE') || null;
    const legalRiichiDiscards = new Set(riichiAct?.discards || []);

    // 1. Check gang first via kobalab select_gang
    if (legalAnGangs.size > 0 || legalBuGangs.size > 0) {
      const gangInfo = [];
      const gangMeld = player.select_gang(gangInfo);
      if (gangMeld) {
        const gTile = kobaToTileId(gangMeld.slice(0, 2));
        if (gTile !== null && legalAnGangs.has(gTile)) {
          return { action: 'an_gang', tile: gTile, shanten: Majiang.Util.xiangting(player.shoupai), ev: 0 };
        }
        if (gTile !== null && legalBuGangs.has(gTile)) {
          return { action: 'bu_gang', tile: gTile, shanten: Majiang.Util.xiangting(player.shoupai), ev: 0 };
        }
      }
    }

    // 2. Guard non-discard / partial mock states (e.g. 13-tile hand with no drawn tile)
    if (!player.get_dapai(player.shoupai)) {
      return {
        action: 'wait',
        tile: null,
        shanten: Math.max(0, Majiang.Util.xiangting(player.shoupai)),
        ev: 0,
        waits: 0,
        tingpai: [],
        weixian: null,
        isDefensive: false,
        brokeOutOfZeroEv: false,
        allCandidates: [],
      };
    }

    // 3. Run kobalab select_dapai(info)
    const info = [];
    const rawDapai = player.select_dapai(info);
    let chosenCode = rawDapai;
    let chosenEntry = info.find((x) => x.p === rawDapai?.slice(0, 2) && !x.m) || null;
    let brokeOutOfZeroEv = false;

    // 3. Zero-EV tenpai breakout (Guobiao <8-fan 差番 or open-hand no-yaku):
    // When all 0-shanten discards have EV === 0, invoke kobalab's own eval_backtrack
    // without the Riichi n_tingpai*6 gate so we find the highest-EV >=8-fan pivot!
    if (
      (presetId === 'guobiao' || presetId === 'riichi') &&
      chosenEntry &&
      chosenEntry.n_xiangting === 0 &&
      (chosenEntry.ev || 0) <= 0
    ) {
      const paishu = player._suanpai.get_paishu();
      let bestBackEv = 0;
      let bestBackCode = null;
      let bestBackWaits = 0;
      for (const p of player.get_dapai(player.shoupai)) {
        const tid = kobaToTileId(p);
        if (legalDiscards.size > 0 && !legalDiscards.has(tid)) continue;
        const s2 = player.shoupai.clone().dapai(p);
        const sh2 = Majiang.Util.xiangting(s2);
        if (sh2 !== 1) continue;
        const back = p[0] + (Number(p[1]) || 5);
        const ev = player.eval_backtrack(s2, paishu, back, 0);
        if (ev > bestBackEv) {
          bestBackEv = ev;
          bestBackCode = p;
          const waits = Majiang.Util.tingpai(s2);
          bestBackWaits = waits.reduce((acc, w) => acc + (player._suanpai._paishu[w[0]]?.[w[1]] || 0), 0);
        }
      }
      if (bestBackCode && bestBackEv > 0) {
        chosenCode = bestBackCode;
        chosenEntry = {
          p: bestBackCode.slice(0, 2),
          n_xiangting: 1,
          ev: bestBackEv,
          n_tingpai: bestBackWaits,
        };
        brokeOutOfZeroEv = true;
      }
    }

    const wantsRiichi = Boolean(rawDapai && rawDapai.endsWith('*') && !brokeOutOfZeroEv);
    let tile = kobaToTileId(chosenCode);

    // Ensure chosen discard is strictly legal (e.g. kuikae / furiten restrictions)
    if (legalDiscards.size > 0 && (tile === null || !legalDiscards.has(tile))) {
      const sorted = info
        .filter((x) => !x.m && legalDiscards.has(kobaToTileId(x.p)))
        .sort((a, b) => (b.ev || 0) - (a.ev || 0));
      if (sorted.length > 0) {
        chosenEntry = sorted[0];
        tile = kobaToTileId(sorted[0].p);
      } else {
        tile = [...legalDiscards][0];
      }
    }

    const wantsDeclareRiichi =
      presetId === 'riichi' &&
      tile !== null &&
      legalRiichiDiscards.has(tile) &&
      (wantsRiichi || (chosenEntry?.n_xiangting === 0 && (chosenEntry?.ev || 0) >= 350));

    const weixian = chosenEntry?.weixian ?? null;
    const isDefensive = Boolean(
      presetId === 'riichi' &&
      state.riichiSeats?.some((r, s) => s !== 0 && r) &&
      weixian !== null &&
      weixian <= 3.5,
    );

    return {
      action: wantsDeclareRiichi ? 'riichi' : 'discard',
      tile,
      shanten: chosenEntry?.n_xiangting ?? Math.max(0, Majiang.Util.xiangting(player.shoupai)),
      ev: chosenEntry?.ev ?? 0,
      waits: chosenEntry?.n_tingpai ?? 0,
      tingpai: Array.isArray(chosenEntry?.tingpai)
        ? chosenEntry.tingpai.map(kobaToTileId).filter((x) => x !== null)
        : [],
      weixian,
      isDefensive,
      brokeOutOfZeroEv,
      allCandidates: info,
    };
  });
}

/**
 * Runs `@kobalab/majiang-ai` for seat 0's reaction window (chi / pong / ming_gang / pass).
 */
export function evaluateReactionWithKobalab(state, preset) {
  const presetId = preset?.id || state.presetId || 'riichi';
  const rx = state.pendingReaction;
  const myOpts = rx?.optionsBySeat?.[0];
  if (!rx || !myOpts) return { action: 'pass', reason: 'no_options' };

  const key = makeCacheKey(state, presetId, 'rx');
  return getCached(key, () => {
    const { player, dealer } = buildPlayerSnapshot(state, preset);
    const sourceKSeat = ((rx.sourceSeat ?? 3) - dealer + 4) % 4;
    const tileCode = tileIdToKoba(rx.tile, false);
    if (!tileCode) return { action: 'pass' };

    player._model.lunban = sourceKSeat;
    const info = [];
    const meldStr = player.select_fulou({ l: sourceKSeat, p: tileCode }, info);
    if (!meldStr) {
      const passInfo = info.find((x) => x.m === '') || null;
      return {
        action: 'pass',
        ev: passInfo?.ev ?? 0,
        shanten: passInfo?.n_xiangting ?? Majiang.Util.xiangting(player.shoupai),
        info,
      };
    }

    const digits = [...meldStr.matchAll(/\d/g)].map((x) => kobaToTileId(`${meldStr[0]}${x[0]}`));
    const isQuad = digits.length === 4;
    const isChi = digits.length === 3 && digits[0] !== digits[1];
    const isPong = digits.length === 3 && digits[0] === digits[1];

    if (isQuad && myOpts.canMingGang) {
      return { action: 'ming_gang', tile: rx.tile, info };
    }
    if (isPong && myOpts.canPong) {
      return { action: 'pong', tile: rx.tile, info };
    }
    if (isChi && myOpts.canChi && presetId !== 'sichuan') {
      // Match the exact combo in myOpts.chiCombos (remove one copy of rx.tile from digits)
      const needed = digits.slice();
      const rmIdx = needed.indexOf(rx.tile);
      if (rmIdx >= 0) needed.splice(rmIdx, 1);
      needed.sort((a, b) => a - b);
      const matched = (myOpts.chiCombos || []).find((c) => {
        const s = c.slice().sort((a, b) => a - b);
        return s.length === 2 && s[0] === needed[0] && s[1] === needed[1];
      });
      if (matched) return { action: 'chi', tile: rx.tile, combo: matched, info };
    }

    return { action: 'pass', info };
  });
}

/**
 * Evaluates current hand shanten using kobalab's exact xiangting routine.
 */
export function evaluateHandSummaryWithKobalab(state, preset) {
  const presetId = preset?.id || state.presetId || 'riichi';
  const key = makeCacheKey(state, presetId, 'summary');
  return getCached(key, () => {
    const { player } = buildPlayerSnapshot(state, preset);
    const sh = Math.max(0, Majiang.Util.xiangting(player.shoupai));
    return { shanten: sh, menQing: Boolean(player.shoupai.menqian) };
  });
}

export function isSichuanDingqueTile(tile, dingqueSuit) {
  return Number.isInteger(dingqueSuit) && isNumberTile(tile) && tileSuit(tile) === dingqueSuit;
}
