/**
 * Unified match-format control layer (orthogonal to presets and the round engine).
 *
 * Supported formats:
 *  - endless : infinite rounds, never reaches a final ranking
 *  - east    : East 1..East 4 dealer rotation (dealer wins/draw repeat with honba)
 *  - south   : East 1..South 4 (8 dealer positions) half-match
 *
 * Progress is a tiny pure JSON object:
 *   { windRound: 0..1, dealerIndex: 0..3, honba: 0.., finished: boolean, rankings: null|Entry[] }
 */

export const MATCH_FORMATS = ['endless', 'east', 'south'];

export const DEFAULT_MATCH_FORMAT = 'endless';

export const MATCH_FORMAT_META = {
  endless: { id: 'endless', name: '无尽模式', short: '无尽', maxWind: Infinity },
  east: { id: 'east', name: '东风战', short: '东风', maxWind: 0 },
  south: { id: 'south', name: '半庄战', short: '半庄', maxWind: 1 },
};

const WINDS = ['东', '南'];

export function isValidMatchFormat(format) {
  return MATCH_FORMATS.includes(format);
}

export function createMatchProgress({
  matchFormat = DEFAULT_MATCH_FORMAT,
  dealer = 0,
  windRound = 0,
  dealerIndex = null,
  honba = 0,
  finished = false,
  rankings = null,
  finishReason = null,
  bustedSeats = null,
} = {}) {
  if (!isValidMatchFormat(matchFormat)) {
    throw new Error(`Unknown match format: ${matchFormat}`);
  }
  const progress = {
    windRound: Math.max(0, Math.min(1, Number(windRound) || 0)),
    dealerIndex:
      dealerIndex === null
        ? Math.max(0, Math.min(3, Number(dealer) || 0)) % 4
        : Math.max(0, Math.min(3, Number(dealerIndex) || 0)) % 4,
    honba: Math.max(0, Math.floor(Number(honba) || 0)),
    finished: Boolean(finished),
    rankings: rankings === null || rankings === undefined ? null : cloneRankings(rankings),
  };
  if (finishReason === 'bust' || finishReason === 'normal') {
    progress.finishReason = finishReason;
  }
  if (Array.isArray(bustedSeats) && bustedSeats.length > 0) {
    progress.bustedSeats = bustedSeats.filter((s) => Number.isInteger(s) && s >= 0 && s <= 3);
  }
  return progress;
}

function cloneRankings(rankings) {
  return rankings.map((r) => ({ rank: r.rank, seat: r.seat, score: r.score }));
}

export function computeRankings(scores) {
  return [0, 1, 2, 3]
    .map((seat) => ({ seat, score: Number(scores?.[seat]) || 0 }))
    .sort((a, b) => b.score - a.score || a.seat - b.seat)
    .map((entry, idx) => ({ rank: idx + 1, seat: entry.seat, score: entry.score }));
}

export function getWindLabel(windRound) {
  return WINDS[Math.max(0, Math.min(1, Number(windRound) || 0))];
}

export function getRoundLabel(progress) {
  const p = progress || createMatchProgress();
  return `${getWindLabel(p.windRound)}${p.dealerIndex + 1}`;
}

export function getHonbaLabel(honba) {
  return honba > 0 ? `${honba}本` : '';
}

export function getMatchFormatLabel(matchFormat) {
  return MATCH_FORMAT_META[matchFormat]?.name || '无尽模式';
}

export function getMatchRestartLabel(matchFormat) {
  if (matchFormat === 'east') return '再来一轮东风';
  if (matchFormat === 'south') return '再来一轮半庄';
  return '开启新一大局';
}

/**
 * Compact mode capsule text: `大众·无尽`, `大众·东2(1本场)`, `大众·南4`.
 * Sichuan collapses into a 3-character prefix so 360px portrait keeps the
 * right-most 听 toggle visible: 川血战 / 川血流.
 */
export function formatMatchBadge(shortName, matchFormat, progress, { variant = null } = {}) {
  let name = shortName || '大众';
  if (name === '四川') name = variant === 'xuezhou' ? '川血流' : '川血战';
  if (matchFormat === 'endless') return `${name}·无尽`;
  const p = progress || createMatchProgress({ matchFormat });
  const honba = getHonbaLabel(p.honba);
  // Honba is abbreviated (1本, not 1本场) so the 360px top bar keeps 听:开 visible.
  return `${name}·${getRoundLabel(p)}${honba ? `·${honba}` : ''}`;
}

/**
 * Advances match progress after a hand settles.
 *
 * dealerStays is true for a dealer win or an exhaustive draw (honba +1).
 * For east/south, a non-dealer win rotates the dealer; finishing the last
 * dealer position ends the match and freezes rankings.
 */
export function advanceMatchProgress(progress, { matchFormat, dealerStays, scores, drawHonba = false }) {
  const format = isValidMatchFormat(matchFormat) ? matchFormat : DEFAULT_MATCH_FORMAT;
  const base = createMatchProgress({ matchFormat: format, ...(progress || {}) });
  const next = {
    windRound: base.windRound,
    dealerIndex: base.dealerIndex,
    honba: base.honba,
    finished: base.finished,
    rankings: base.rankings,
  };
  if (base.finishReason) next.finishReason = base.finishReason;
  if (base.bustedSeats) next.bustedSeats = base.bustedSeats.slice();

  if (next.finished) return next;

  const bustedSeats = Array.isArray(scores)
    ? [0, 1, 2, 3].filter((s) => Number(scores[s]) < 0)
    : [];

  if (dealerStays) {
    next.honba += 1;
  } else {
    // 日麻荒牌流局：庄家不听也要 +1 本场（honba），与“连庄 +1”相互独立。
    next.honba = drawHonba ? base.honba + 1 : 0;
    next.dealerIndex = (next.dealerIndex + 1) % 4;

    if (format === 'endless') {
      // Infinite play never rotates the wind; keep dealerIndex bounded forever.
      next.windRound = 0;
    } else {
      if (next.dealerIndex === 0) {
        next.windRound += 1;
      }
      const maxWind = MATCH_FORMAT_META[format].maxWind;
      if (next.windRound > maxWind) {
        next.finished = true;
        // Freeze on the last dealer position of the match (East 4 / South 4).
        next.windRound = maxWind;
        next.dealerIndex = 3;
        next.rankings = computeRankings(scores);
      }
    }
  }

  if (bustedSeats.length > 0) {
    next.finished = true;
    next.finishReason = 'bust';
    next.bustedSeats = bustedSeats;
    next.rankings = computeRankings(scores);
  }

  return next;
}

/** True when START_NEXT_ROUND must be refused and the final board shown. */
export function isMatchFinished(matchProgress) {
  return Boolean(matchProgress?.finished);
}

export function normalizeMatchProgress(raw, { matchFormat = DEFAULT_MATCH_FORMAT, dealer = 0 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createMatchProgress({ matchFormat, dealer });
  }
  const format = isValidMatchFormat(matchFormat) ? matchFormat : DEFAULT_MATCH_FORMAT;
  return createMatchProgress({
    matchFormat: format,
    dealerIndex: raw.dealerIndex,
    windRound: raw.windRound,
    honba: raw.honba,
    finished: raw.finished,
    rankings: raw.rankings,
    finishReason: raw.finishReason,
    bustedSeats: raw.bustedSeats,
  });
}

export function isValidMatchProgress(raw, { matchFormat = DEFAULT_MATCH_FORMAT } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  if (!Number.isInteger(raw.windRound) || raw.windRound < 0 || raw.windRound > 1) return false;
  if (!Number.isInteger(raw.dealerIndex) || raw.dealerIndex < 0 || raw.dealerIndex > 3) return false;
  if (!Number.isInteger(raw.honba) || raw.honba < 0) return false;
  if (typeof raw.finished !== 'boolean') return false;
  if (raw.finished && raw.rankings === null) return false;
  if (raw.finishReason !== undefined && raw.finishReason !== null) {
    if (!['normal', 'bust'].includes(raw.finishReason)) return false;
    if (raw.finishReason === 'bust' && !raw.finished) return false;
  }
  if (raw.bustedSeats !== undefined && raw.bustedSeats !== null) {
    if (!Array.isArray(raw.bustedSeats)) return false;
    if (!raw.bustedSeats.every((s) => Number.isInteger(s) && s >= 0 && s <= 3)) return false;
    if (new Set(raw.bustedSeats).size !== raw.bustedSeats.length) return false;
  }
  if (raw.rankings !== null) {
    if (!Array.isArray(raw.rankings) || raw.rankings.length !== 4) return false;
    const seats = new Set();
    for (const r of raw.rankings) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
      if (!Number.isInteger(r.rank) || r.rank < 1 || r.rank > 4) return false;
      if (!Number.isInteger(r.seat) || r.seat < 0 || r.seat > 3 || seats.has(r.seat)) return false;
      if (!Number.isInteger(r.score) || !Number.isFinite(r.score)) return false;
      seats.add(r.seat);
    }
    if (!raw.finished) return false;
  }
  return true;
}