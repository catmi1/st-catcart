const query = new URL(import.meta.url).search;
const { board, choices, isProperty, fixedLevel, tileLabel } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { research } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { note, name, openRoad, detain, respond } = await import(new URL(`./base.js${query}`, import.meta.url).href);
const { buildingAt, levelOf } = await import(new URL(`./economy.js${query}`, import.meta.url).href);

// Breadth first, counting road edges. Transport links are only for finding distant gods.
export function blastZone(s, target, range = 3, travel = false) {
  const tiles = board(s), seen = new Set([target]);
  let fringe = [target];
  for (let d = 0; d < range && fringe.length; d++) {
    const next = [];
    for (const id of fringe) {
      const t = tiles[id];
      for (const n of travel ? t.links.concat(t.travel) : t.links) {
        if (seen.has(n)) continue;
        seen.add(n);
        next.push(n);
      }
    }
    fringe = next;
  }
  return seen;
}
export const nearby = (s, p, id) => blastZone(s, p.pos, 6).has(id);
export const nearest = (s, p) => [...blastZone(s, p.pos, Infinity, true)].find((id) => s.spirits[id]);
export const canBuild = (p, lot) => !!lot && !lot.loan && !lot.chain && !fixedLevel(lot.type) &&
  levelOf(lot) > 0 && levelOf(lot) < 5;

export function damage(lot, flatten = false) {
  if (!levelOf(lot) || lot.loan || (lot.type === 'park' && !flatten)) return false;
  lot.level = flatten ? 0 : levelOf(lot) - 1;
  if (!lot.level) {
    delete lot.chain;
    if (lot.type !== 'land') lot.type = 'plot';
  }
  if (lot.project && research.indexOf(lot.project.card) >= lot.level) delete lot.project;
  return true;
}
export function hitBuilding(s, id, flatten = false) {
  const l = buildingAt(s, id);
  if (!damage(l, flatten)) return false;
  if (!l.level && l.owner == null) delete s.vacant[id];
  return true;
}
export function clearTile(s, id) {
  delete s.traps[id];
  delete s.spirits[id];
  if (['chest', 'gift'].includes(board(s)[id].kind)) s.cleared[id] = true;
}
export function previewClearRoad(s, p, firstId = null) {
  let cursor = p;
  const path = [];
  const cleared = [];
  const clearedTiles = [];
  const firstChoices = choices(s, p);
  const startStep = firstId != null && firstChoices.includes(firstId) ? firstId : firstChoices[0];
  for (let i = 0; i < 9; i++) {
    const pos = i === 0 ? startStep : choices(s, cursor)[0];
    if (pos == null) break;
    const hit = [];
    if (s.traps[pos]) hit.push(s.traps[pos]);
    if (s.spirits[pos]) hit.push(s.spirits[pos]);
    const kind = board(s)[pos].kind;
    if ((kind === 'chest' || kind === 'gift') && !s.cleared[pos]) hit.push(kind === 'chest' ? '宝箱' : '礼物盒');
    for (const r of s.roamers) if (r.pos === pos) hit.push(r.kind);
    if (hit.length) {
      cleared.push(...hit);
      clearedTiles.push({ tile: pos, label: hit.join('、') });
    }
    path.push(pos);
    cursor = { pos, prev: cursor.pos };
  }
  return { path, cleared, clearedTiles };
}
export function clearRoad(s, p, firstId = null) {
  const swept = previewClearRoad(s, p, firstId);
  const seen = new Set(swept.path);
  for (const pos of swept.path) clearTile(s, pos);
  s.roamers = s.roamers.filter((r) => !seen.has(r.pos));
  return swept;
}
export function injure(s, p, days) {
  p.dice = 1;
  p.ride = p.engineer = 0;
  detain(s, p, 'hospital', days);
}
function attach(s, q, steps, cues) {
  const { other } = respond(s, q, '定时炸弹还剩 ' + steps + ' 步', ['嫁祸卡']);
  const victim = other || q;
  victim.bombs.push(steps);
  const text = name(victim) + '带上定时炸弹，余 ' + steps + ' 步';
  note(s, text);
  if (cues && !cues.alert) {
    cues.alert = { actor: victim.id, tag: '定时炸弹', text, hostile: !victim.id, focusTile: victim.pos, fxKind: 'trap' };
  }
}
export function crossRoad(s, p, id, cues, walking) {
  if (walking && p.bombs.length) {
    const bombs = p.bombs.splice(0);
    const peer = s.players.find((q) => !q.out && q.id !== p.id && q.pos === id);
    let exploded = false;
    for (const timer of bombs) {
      if (timer === 1) {
        const { other } = respond(s, p, '定时炸弹即将爆炸', ['嫁祸卡']);
        if (other) { other.bombs.push(1); continue; }
        hitBuilding(s, id);
        exploded = true;
      } else if (peer) attach(s, peer, timer - 1, cues);
      else p.bombs.push(timer - 1);
    }
    if (exploded) {
      injure(s, p, 5);
      const text = name(p) + '的定时炸弹爆炸，住院 5 天';
      note(s, text);
      if (cues) cues.alert = { actor: p.id, tag: '定时炸弹', text, hostile: !p.id, focusTile: id, fxTiles: [id], fxKind: 'blast' };
      return false;
    }
  }
  const trap = s.traps[id];
  if (!trap || (trap === '地雷' && s.left)) return true;
  delete s.traps[id];
  if (trap === '定时炸弹') attach(s, p, 38, cues);
  else {
    s.left = 0;
    const mine = trap === '地雷';
    if (mine) injure(s, p, 3);
    const text = name(p) + (mine ? '踩中地雷，住院 3 天' : '被路障拦停在' + tileLabel(board(s)[id]));
    note(s, text);
    if (cues) cues.alert = { actor: p.id, tag: trap, text, hostile: mine && !p.id, focusTile: id, fxTiles: [id], fxKind: mine ? 'blast' : 'trap' };
    if (mine) return false;
  }
  return true;
}

// Only structures change sites. Mortgages, leases, seals and land titles stay put.
export function swapBuildings(s, a, b) {
  const tiles = board(s);
  if (a === b || !tiles[a] || !tiles[b] || !isProperty(tiles[a]) || tiles[a].kind !== tiles[b].kind) return false;
  const from = buildingAt(s, a), to = buildingAt(s, b);
  if (from?.loan || to?.loan || (!levelOf(from) && !levelOf(to))) return false;
  const read = (lot) => levelOf(lot) ? { type: lot.type, level: levelOf(lot), ...(lot.chain && { chain: true }) } : null;
  const set = (id, house) => {
    const lot = s.plots[id];
    if (lot) {
      delete lot.project;
      delete lot.chain;
      Object.assign(lot, house || { type: tiles[id].plaza ? 'plot' : 'land', level: 0 });
    } else if (house) s.vacant[id] = house;
    else delete s.vacant[id];
  };
  const left = read(from), right = read(to);
  set(a, right);
  set(b, left);
  return true;
}
export function warp(s, p, { source, target, mode, actor }) {
  if (source === undefined) {
    if (actor != null && !Number.isInteger(actor)) return false;
    const q = actor == null ? p : s.players[actor];
    if (!q || q.out || q.jail || q.hospital || q.hotel) return false;
    q.pos = target;
    q.prev = -1;
    q.reverse = false;
    if (q.id === p.id) s.phase = 'arrive';
    else crossRoad(s, q, target, null, false);
    return true;
  }
  if (!Number.isInteger(source) || !board(s)[source] || source === target) return false;
  if (mode === 'building') return !levelOf(buildingAt(s, target)) && swapBuildings(s, source, target);
  if (!openRoad(s, target)) return false;
  const r = s.roamers.find((r) => r.pos === source && r.kind !== '恶犬');
  if (mode === 'roamer' || (r && !s.spirits[source] && !s.traps[source])) {
    if (!r) return false;
    r.pos = target;
    r.prev = -1;
    r.reverse = false;
    return true;
  }
  const group = s.spirits[source] ? s.spirits : s.traps;
  if (!group[source]) return false;
  group[target] = group[source];
  delete group[source];
  return true;
}
