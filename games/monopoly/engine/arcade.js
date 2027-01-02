const query = new URL(import.meta.url).search;
const { random } = await import(new URL(`./base.js${query}`, import.meta.url).href);

export const duration = 12000, preview = 3000;
export const effects = ['×2', '÷2', '加速', '减速', '+2秒'];
export function course({ game, seed }) {
  const rng = { seed };
  if (game === 'dig') {
    const bag = [0,0,0,0,5,5,5,5,10,10,10,15];
    return Array.from({ length: 12 }, () => bag.splice(random(rng, bag.length), 1)[0]);
  }
  // Stagger five lanes. Each object has one crossing time or one hittable trajectory.
  const lane = random(rng, 5);
  return Array.from({ length: 44 }, (_, i) => {
    const x = 30 + ((lane + 3 * i) % 5) * 60;
    if (game === 'catch') {
      const roll = random(rng, 10);
      return { x, at: 1450 + i * 420, value: roll < 2 && i ? -1 : roll < 5 ? 2 : 1 };
    }
    const special = i % 4 === 3;
    return { x, start: i * 370 - 500, value: special ? effects[Math.floor(i / 4) % 5] : 1 + random(rng, 9) };
  });
}
export const balloonY = (item, travel) => 260 - (travel - item.start) / 10;
export const travelAt = (a, elapsed) => a.travel + Math.floor((elapsed - a.elapsed) * a.speed / 100);
export const earned = (a) => a.game === 'balloons' ? Math.floor(a.score / 2) : a.score;

// A visit is bound to one tile. Only inputs cross the UI boundary, never a reward.
export function play(a, c) {
  if (c.type !== 'arcade' || c.game !== a.game || 'points' in c) return false;
  if (c.action === 'skip') return { award: 0 };
  if (!Number.isSafeInteger(c.at) || c.at < 0) return false;
  if (c.action === 'start') {
    if (a.started != null) return false;
    Object.assign(a, { started: c.at, elapsed: 0, score: 0, used: [], inputs: [] });
    if (a.game === 'balloons') Object.assign(a, { speed: 100, travel: 0, duration });
    return {};
  }
  if (a.started == null || c.at < a.started + a.elapsed) return false;
  const elapsed = c.at - a.started;
  const items = course(a);
  if (a.game === 'dig') {
    if (elapsed < preview) return false;
    if (c.action === 'bank') return { award: a.score };
    if (c.action !== 'dig' || !Number.isInteger(c.id) || items[c.id] == null || a.used.includes(c.id)) return false;
    if (!items[c.id]) return { award: 0, bomb: true };
    a.score += items[c.id];
    a.used.push(c.id);
    a.inputs.push([elapsed, c.id]);
    a.elapsed = elapsed;
    return a.used.length === 8 ? { award: a.score } : {};
  }
  if (a.game === 'catch') {
    if (c.action !== 'catch' || !Number.isInteger(c.x) || c.x < 30 || c.x > 270) return false;
    const item = items[a.used.length];
    if (item.at > Math.min(duration, elapsed)) return elapsed >= duration ? { award: a.score } : false;
    a.inputs.push([elapsed, c.x]);
    // A delayed frame cannot retroactively use a new basket position for missed objects.
    while (items[a.used.length].at <= Math.min(duration, elapsed)) {
      const next = items[a.used.length];
      a.used.push(c.x);
      if (elapsed - next.at > 300 || Math.abs(next.x - c.x) > 33) continue;
      if (next.value < 0) return { award: a.score, bomb: true };
      a.score += 5 * next.value;
    }
    a.elapsed = elapsed;
    return elapsed >= duration ? { award: a.score } : {};
  }
  if (elapsed >= a.duration) return c.action === 'timeout' ? { award: earned(a) } : false;
  if (c.action !== 'shoot' || !Number.isInteger(c.x) || !Number.isInteger(c.y) ||
      c.x < 0 || c.x > 300 || c.y < 0 || c.y > 240) return false;
  const travel = travelAt(a, elapsed);
  const id = items.findLastIndex((item, i) => !a.used.includes(i) &&
    Math.hypot(item.x - c.x, balloonY(item, travel) - c.y) <= 23);
  if (id < 0) return false;
  a.inputs.push([elapsed, c.x, c.y]);
  a.travel = travel;
  a.elapsed = elapsed;
  a.used.push(id);
  const { value } = items[id];
  switch (value) {
    case '×2': a.score *= 2; break;
    case '÷2': a.score = Math.floor(a.score / 2); break;
    case '加速': a.speed = 150; break;
    case '减速': a.speed = 65; break;
    case '+2秒': a.duration += 2000; break;
    default: a.score += value;
  }
  return {};
}

// Validate suspended play the same way as a pending card response. Replaying the
// bounded input list also detects invented scores, repeated hits and extra time.
export function validVisit(a, game) {
  if (a.game !== game) return false;
  if (a.started == null) return Object.keys(a).length === 2;
  if (!a.inputs || !a.used) return false;
  const replay = { game, seed: a.seed };
  play(replay, { type: 'arcade', action: 'start', game, at: a.started });
  for (const [elapsed, x, y] of a.inputs) {
    const action = game === 'balloons' ? 'shoot' : game;
    const result = play(replay, { type: 'arcade', game, action, at: a.started + elapsed, x, y, id: x });
    if (!result || result.award != null) return false;
  }
  return ['score','elapsed','duration','speed','travel'].every((k) => a[k] === replay[k]) &&
    JSON.stringify(a.used) === JSON.stringify(replay.used) &&
    JSON.stringify(a.inputs) === JSON.stringify(replay.inputs);
}
