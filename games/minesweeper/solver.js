/**
 * Pure, deterministic Minesweeper solver shared by the no-guess generator and
 * the unit tests. It never guesses: only single-cell counts, coupled frontier
 * equations, the global mine count and small connected-component
 * backtracking (the "tank solver") are allowed.
 *
 * The returned `revealed` / `knownMines` arrays are plain boolean arrays so
 * headless callers can inspect or JSON-serialize the result without knowing
 * anything about the Uint8Array internals used during the search.
 */

const MAX_COMPONENT_VARS = 22;

function normalizeDimension(value) {
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function buildNeighborLists(rows, cols) {
  const lists = new Array(rows * cols);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      const neighbors = [];
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = row + dr;
          const nc = col + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
            neighbors.push(nr * cols + nc);
          }
        }
      }
      lists[index] = neighbors;
    }
  }
  return lists;
}

/**
 * Per-board-size scratch space. The nightmare generator calls the solver for
 * every perturbation attempt, so rebuilding neighbour lists and thousands of
 * throwaway Sets/arrays on each call dominated the 40x22 worst case. Neighbour
 * lists, typed scratch buffers and reusable equation containers are kept per
 * dimensions; every buffer is reset before use, so the solver stays pure and
 * deterministic for callers.
 */
const BOARD_CACHE = new Map();

function getBoardCache(rows, cols) {
  const key = `${rows}x${cols}`;
  let cache = BOARD_CACHE.get(key);
  if (!cache) {
    const n = rows * cols;
    cache = {
      n,
      neighbors: buildNeighborLists(rows, cols),
      mine: new Uint8Array(n),
      revealed: new Uint8Array(n),
      knownMines: new Uint8Array(n),
      safeFlags: new Uint8Array(n),
      mineFlags: new Uint8Array(n),
      varFlags: new Uint8Array(n),
      candidateFlags: null,
      pairStamp: new Int32Array(n),
      pairToken: 0,
      dsuParent: new Int32Array(n || 1),
      dsuRank: new Uint8Array(n || 1),
      groups: [],
      groupVarFlags: new Int32Array(n),
      groupVarToken: 0,
      components: [],
      floodQueue: [],
      eqByCell: new Array(n).fill(null),
      activeEquations: [],
      eqGeneration: 0,
      eqContradiction: false,
      safeList: [],
      mineList: [],
      onlyAList: [],
      onlyBList: [],
      stuckList: [],
      varEqLists: Array.from({ length: n }, () => []),
      varEqTouched: [],
    };
    BOARD_CACHE.set(key, cache);
  }
  return cache;
}

function computeAdjacency(mineMask, rows, cols) {
  const n = rows * cols;
  const adj = new Array(n).fill(0);
  if (n <= 0 || !Array.isArray(mineMask)) return adj;
  const neighbors = getBoardCache(rows, cols).neighbors;
  for (let index = 0; index < n; index += 1) {
    const cells = neighbors[index];
    let count = 0;
    for (let i = 0; i < cells.length; i += 1) {
      if (mineMask[cells[i]] === 1) count += 1;
    }
    adj[index] = count;
  }
  return adj;
}

/**
 * Reusable scratch for component enumeration. The nightmare generator walks
 * thousands of tiny components; allocating a Map, one array per variable and
 * one object+Int32Array per possible mine count for every component was the
 * main GC driver. Everything here is dead after each call, so it is reset (or
 * stamped) instead of reallocated.
 */
const ENUM_SCRATCH = {
  lookup: null,
  lookupTag: null,
  lookupToken: 0,
  eqRem: null,
  eqLocalCount: null,
  eqLocals: null,
  varEqFlat: null,
  varEqCount: null,
  order: null,
  eqAssignedMines: null,
  eqAssignedVars: null,
};

/**
 * Enumerate all mine assignments for one connected component.
 *
 * Returns per-mine-count solution statistics so the caller can combine
 * components when the total mine count is globally constrained.
 */
function enumerateComponent(varList, equations, limitMines) {
  const n = varList.length;
  const scratch = ENUM_SCRATCH;
  let maxVar = 0;
  for (let i = 0; i < n; i += 1) {
    if (varList[i] > maxVar) maxVar = varList[i];
  }
  if (!scratch.lookup || scratch.lookup.length <= maxVar) {
    scratch.lookup = new Int32Array(maxVar + 1);
    scratch.lookupTag = new Int32Array(maxVar + 1);
    scratch.lookupToken = 0;
  }
  let token = scratch.lookupToken + 1;
  if (token > 0x7fffffff) {
    scratch.lookupTag.fill(0);
    token = 1;
  }
  scratch.lookupToken = token;
  for (let i = 0; i < n; i += 1) {
    scratch.lookup[varList[i]] = i;
    scratch.lookupTag[varList[i]] = token;
  }

  const eqCount = equations.length;
  if (!scratch.eqRem || scratch.eqRem.length < eqCount) {
    scratch.eqRem = new Int16Array(eqCount);
    scratch.eqLocalCount = new Int32Array(eqCount);
    scratch.eqAssignedMines = new Int16Array(eqCount);
    scratch.eqAssignedVars = new Int16Array(eqCount);
  }
  const eqRem = scratch.eqRem;
  const eqLocalCount = scratch.eqLocalCount;
  if (!scratch.eqLocals || scratch.eqLocals.length < eqCount * n) {
    scratch.eqLocals = new Int32Array(eqCount * n);
  }
  if (!scratch.varEqFlat || scratch.varEqFlat.length < n * eqCount) {
    scratch.varEqFlat = new Int32Array(n * eqCount);
  }
  if (!scratch.varEqCount || scratch.varEqCount.length < n) {
    scratch.varEqCount = new Int32Array(n);
  }
  const eqLocals = scratch.eqLocals;
  const varEqFlat = scratch.varEqFlat;
  const varEqCount = scratch.varEqCount;
  for (let v = 0; v < n; v += 1) varEqCount[v] = 0;
  for (let e = 0; e < eqCount; e += 1) {
    const equation = equations[e];
    eqRem[e] = equation.remaining;
    const base = e * n;
    let count = 0;
    for (const variable of equation.unknown) {
      if (scratch.lookupTag[variable] !== token) continue;
      eqLocals[base + count] = scratch.lookup[variable];
      count += 1;
    }
    eqLocalCount[e] = count;
  }
  for (let e = 0; e < eqCount; e += 1) {
    const base = e * n;
    const count = eqLocalCount[e];
    for (let j = 0; j < count; j += 1) {
      const local = eqLocals[base + j];
      varEqFlat[local * eqCount + varEqCount[local]] = e;
      varEqCount[local] += 1;
    }
  }

  // Assign the most constrained variables first. This keeps the equation
  // pruning effective even for the 22-variable endgame cap.
  let order = scratch.order;
  if (!order) {
    order = [];
    scratch.order = order;
  }
  order.length = n;
  for (let i = 0; i < n; i += 1) order[i] = i;
  order.sort((a, b) => {
    const degreeA = varEqCount[a];
    const degreeB = varEqCount[b];
    if (degreeA !== degreeB) return degreeB - degreeA;
    return a - b;
  });

  const eqAssignedMines = scratch.eqAssignedMines;
  const eqAssignedVars = scratch.eqAssignedVars;
  eqAssignedMines.fill(0, 0, eqCount);
  eqAssignedVars.fill(0, 0, eqCount);

  // Flat per-mine-count statistics: solutionsByCount[c] and a (n x (n+1))
  // mine-count matrix. Two typed arrays replace the former n+1 objects, each
  // carrying its own Int32Array.
  const solutionsByCount = new Int32Array(n + 1);
  const mineCounts = new Int32Array((n + 1) * n);
  let validSolutions = 0;

  function checkEquation(e) {
    const assignedMines = eqAssignedMines[e];
    if (assignedMines > eqRem[e]) return false;
    const unassigned = eqLocalCount[e] - eqAssignedVars[e];
    if (assignedMines + unassigned < eqRem[e]) return false;
    return true;
  }

  function visitVar(pos, mines, mineBits) {
    if (pos === n) {
      if (mines > limitMines) return;
      validSolutions += 1;
      solutionsByCount[mines] += 1;
      const base = mines * n;
      // Walk only the assigned mine bits instead of all n variables. The
      // component cap is 22, so a mine mask fits a signed 32-bit integer.
      let bits = mineBits;
      while (bits !== 0) {
        const low = bits & -bits;
        mineCounts[base + (31 - Math.clz32(low))] += 1;
        bits ^= low;
      }
      return;
    }

    const local = order[pos];
    const touchedBase = local * eqCount;
    const touchedCount = varEqCount[local];
    const bit = 1 << local;
    for (let value = 0; value <= 1; value += 1) {
      if (value === 1 && mines + 1 > limitMines) continue;
      for (let k = 0; k < touchedCount; k += 1) {
        const e = varEqFlat[touchedBase + k];
        eqAssignedVars[e] += 1;
        if (value === 1) eqAssignedMines[e] += 1;
      }
      let valid = true;
      for (let k = 0; k < touchedCount; k += 1) {
        if (!checkEquation(varEqFlat[touchedBase + k])) {
          valid = false;
          break;
        }
      }
      if (valid) visitVar(pos + 1, value === 1 ? mines + 1 : mines, value === 1 ? mineBits | bit : mineBits);
      for (let k = 0; k < touchedCount; k += 1) {
        const e = varEqFlat[touchedBase + k];
        eqAssignedVars[e] -= 1;
        if (value === 1) eqAssignedMines[e] -= 1;
      }
    }
  }

  visitVar(0, 0, 0);

  return {
    varList,
    solutionsByCount,
    mineCounts,
    validSolutions,
  };
}

/**
 * Equations are maintained incrementally while cells are revealed or marked
 * as mines, so a solve pass only reads the live list instead of rescanning the
 * board and rebuilding every unknown array.
 */
function collectFrontierEquations(cache) {
  if (cache.eqContradiction) return { equations: null, contradiction: true };
  return { equations: cache.activeEquations, contradiction: false };
}

function solveConnectedComponents(equations, remainingMines, unknownSafeOrMineCount, allUnknownSet, cache) {
  // Build connected components over the unknown variables. The DSU arrays,
  // group containers and per-group variable stamps are reused across the
  // thousands of solves a nightmare board needs; allocating a Map plus one
  // Set per component dominated the old profile.
  const n = unknownSafeOrMineCount.maxIndex + 1;
  const size = n || 1;
  if (!cache.dsuParent || cache.dsuParent.length < size) {
    cache.dsuParent = new Int32Array(size);
    cache.dsuRank = new Uint8Array(size);
  }
  const parent = cache.dsuParent;
  const rank = cache.dsuRank;
  for (let i = 0; i < size; i += 1) {
    parent[i] = i;
    rank[i] = 0;
  }
  function find(x) {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== x) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  }
  function union(a, b) {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) {
      const tmp = ra;
      ra = rb;
      rb = tmp;
    }
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra] += 1;
  }

  for (const equation of equations) {
    const first = equation.unknown[0];
    for (let i = 1; i < equation.unknown.length; i += 1) {
      union(first, equation.unknown[i]);
    }
  }

  if (!cache.groupVarFlags || cache.groupVarFlags.length < n) {
    cache.groupVarFlags = new Int32Array(n);
    cache.groupVarToken = 0;
  }
  const groupVarFlags = cache.groupVarFlags;
  const groups = cache.groups;
  let callId = (cache.groupCallId || 0) + 1;
  if (callId > 0x7fffffff) callId = 1;
  cache.groupCallId = callId;
  let groupCount = 0;
  for (const equation of equations) {
    const root = find(equation.unknown[0]);
    let group = null;
    for (let g = 0; g < groupCount; g += 1) {
      if (groups[g].root === root) {
        group = groups[g];
        break;
      }
    }
    if (!group) {
      group = groups[groupCount];
      if (!group) {
        group = { root, equations: [], vars: [] };
        groups[groupCount] = group;
      } else {
        group.equations.length = 0;
        group.vars.length = 0;
      }
      group.root = root;
      groupCount += 1;
    }
    group.equations.push(equation);
    if (group.callId !== callId) {
      group.callId = callId;
      let token = cache.groupVarToken + 1;
      if (token > 0x7fffffff) {
        groupVarFlags.fill(0);
        token = 1;
      }
      cache.groupVarToken = token;
      group.token = token;
    }
    const token = group.token;
    for (const variable of equation.unknown) {
      if (groupVarFlags[variable] === token) continue;
      groupVarFlags[variable] = token;
      group.vars.push(variable);
    }
  }

  const components = cache.components;
  components.length = 0;
  for (let g = 0; g < groupCount; g += 1) {
    const group = groups[g];
    const varList = group.vars.slice().sort((a, b) => a - b);
    if (varList.length > MAX_COMPONENT_VARS) {
      return { safe: [], mines: [], complete: false };
    }
    const enumerated = enumerateComponent(varList, group.equations, remainingMines);
    if (enumerated.validSolutions === 0) {
      return { safe: [], mines: [], complete: false, contradiction: true };
    }
    components.push(enumerated);
  }

  if (components.length === 0) return { safe: [], mines: [], complete: true };

  const exactCount = allUnknownSet.unconstrained === 0;

  const safe = [];
  const mines = [];

  if (!exactCount) {
    for (const component of components) {
      const len = component.varList.length;
      const totals = new Int32Array(len);
      let solutions = 0;
      for (let count = 0; count <= len && count <= remainingMines; count += 1) {
        const countSolutions = component.solutionsByCount[count];
        if (countSolutions === 0) continue;
        solutions += countSolutions;
        const base = count * len;
        for (let i = 0; i < len; i += 1) {
          totals[i] += component.mineCounts[base + i];
        }
      }
      if (solutions === 0) return { safe, mines, complete: false, contradiction: true };
      for (let i = 0; i < len; i += 1) {
        if (totals[i] === 0) safe.push(component.varList[i]);
        else if (totals[i] === solutions) mines.push(component.varList[i]);
      }
    }
    return { safe, mines, complete: true };
  }

  // Every unknown cell is in a frontier equation: the components together
  // must contain exactly `remainingMines` mines.
  const counts = components.map((component) => component.varList.length);
  const prefix = Array.from({ length: components.length + 1 }, () =>
    new Uint8Array(remainingMines + 1),
  );
  prefix[0][0] = 1;
  for (let c = 0; c < components.length; c += 1) {
    const maxLocal = Math.min(counts[c], remainingMines);
    for (let used = 0; used <= remainingMines; used += 1) {
      if (!prefix[c][used]) continue;
      for (let add = 0; add <= maxLocal && used + add <= remainingMines; add += 1) {
        if (components[c].solutionsByCount[add] > 0) prefix[c + 1][used + add] = 1;
      }
    }
  }
  if (!prefix[components.length][remainingMines]) {
    return { safe, mines, complete: false, contradiction: true };
  }

  const suffix = Array.from({ length: components.length + 1 }, () =>
    new Uint8Array(remainingMines + 1),
  );
  suffix[components.length][0] = 1;
  for (let c = components.length - 1; c >= 0; c -= 1) {
    const maxLocal = Math.min(counts[c], remainingMines);
    for (let used = 0; used <= remainingMines; used += 1) {
      if (!suffix[c + 1][used]) continue;
      for (let add = 0; add <= maxLocal && used + add <= remainingMines; add += 1) {
        if (components[c].solutionsByCount[add] > 0) suffix[c][used + add] = 1;
      }
    }
  }

  for (let c = 0; c < components.length; c += 1) {
    const component = components[c];
    const len = component.varList.length;
    const totals = new Int32Array(len);
    let solutions = 0;
    for (let localCount = 0; localCount <= counts[c]; localCount += 1) {
      const countSolutions = component.solutionsByCount[localCount];
      if (countSolutions === 0) continue;
      let possible = false;
      for (let before = 0; before <= remainingMines - localCount; before += 1) {
        if (prefix[c][before] && suffix[c + 1][remainingMines - localCount - before]) {
          possible = true;
          break;
        }
      }
      if (!possible) continue;
      solutions += countSolutions;
      const base = localCount * len;
      for (let i = 0; i < len; i += 1) {
        totals[i] += component.mineCounts[base + i];
      }
    }
    if (solutions === 0) return { safe, mines, complete: false, contradiction: true };
    for (let i = 0; i < len; i += 1) {
      if (totals[i] === 0) safe.push(component.varList[i]);
      else if (totals[i] === solutions) mines.push(component.varList[i]);
    }
  }

  return { safe, mines, complete: true };
}

/**
 * Logically solve a board from one first click without guessing.
 *
 * @param {Array<number|boolean>} mineMask 1 for a mine, 0 for safe
 * @param {Array<number>} adj precomputed neighbor-mine counts
 * @param {number} rows
 * @param {number} cols
 * @param {number} firstIndex
 * @returns {{solvable:boolean,revealed:boolean[],knownMines:boolean[],stuckFrontier:number[],revealedCount:number,knownMineCount:number}}
 */
export function solveBoardFromFirstClick(mineMask, adj, rows, cols, firstIndex) {
  rows = normalizeDimension(rows);
  cols = normalizeDimension(cols);
  const n = rows * cols;
  if (!n || !Array.isArray(mineMask) || mineMask.length !== n || !Number.isInteger(firstIndex)) {
    return {
      solvable: false,
      revealed: [],
      knownMines: [],
      stuckFrontier: [],
      revealedCount: 0,
      knownMineCount: 0,
    };
  }
  if (firstIndex < 0 || firstIndex >= n) {
    return {
      solvable: false,
      revealed: [],
      knownMines: [],
      stuckFrontier: [],
      revealedCount: 0,
      knownMineCount: 0,
    };
  }

  const cache = getBoardCache(rows, cols);
  const effectiveAdj =
    Array.isArray(adj) && adj.length === n ? adj : computeAdjacency(mineMask, rows, cols);
  const mine = cache.mine;
  mine.fill(0);
  let totalMines = 0;
  for (let i = 0; i < n; i += 1) {
    if (mineMask[i] === 1) {
      mine[i] = 1;
      totalMines += 1;
    }
  }

  if (mine[firstIndex]) {
    return {
      solvable: false,
      revealed: new Array(n).fill(false),
      knownMines: new Array(n).fill(false),
      stuckFrontier: [firstIndex],
      revealedCount: 0,
      knownMineCount: 0,
    };
  }

  const neighbors = cache.neighbors;
  const revealed = cache.revealed;
  const knownMines = cache.knownMines;
  revealed.fill(0);
  knownMines.fill(0);
  const queue = cache.floodQueue;
  const gen = cache.eqGeneration + 1;
  cache.eqGeneration = gen;
  cache.eqContradiction = false;
  const byCell = cache.eqByCell;
  const activeEquations = cache.activeEquations;
  activeEquations.length = 0;
  const varEqLists = cache.varEqLists;
  const varEqTouched = cache.varEqTouched;
  for (const variable of varEqTouched) varEqLists[variable].length = 0;
  varEqTouched.length = 0;
  let equationOrder = 0;
  let revealedCount = 0;
  let knownMineCount = 0;

  function dropActive(eq) {
    const pos = activeEquations.indexOf(eq);
    if (pos >= 0) activeEquations.splice(pos, 1);
  }

  function checkEmpty(eq) {
    if (eq.remaining !== 0) cache.eqContradiction = true;
    dropActive(eq);
  }

  function detachFromVar(eq, variable) {
    const list = varEqLists[variable];
    const pos = list.indexOf(eq);
    if (pos >= 0) list.splice(pos, 1);
  }

  function detachRevealed(cell) {
    for (const neighbor of neighbors[cell]) {
      if (!revealed[neighbor] || effectiveAdj[neighbor] <= 0) continue;
      const eq = byCell[neighbor];
      if (!eq || eq.gen !== gen || eq.unknown.length === 0) continue;
      const pos = eq.unknown.indexOf(cell);
      if (pos < 0) continue;
      eq.unknown.splice(pos, 1);
      detachFromVar(eq, cell);
      if (eq.unknown.length === 0) checkEmpty(eq);
    }
  }

  function activateEquation(index) {
    let eq = byCell[index];
    if (!eq) {
      eq = { source: index, unknown: [], remaining: 0, gen: 0 };
      byCell[index] = eq;
    }
    eq.gen = gen;
    const unknown = eq.unknown;
    unknown.length = 0;
    let known = 0;
    for (const neighbor of neighbors[index]) {
      if (revealed[neighbor]) continue;
      if (knownMines[neighbor]) known += 1;
      else unknown.push(neighbor);
    }
    eq.remaining = effectiveAdj[index] - known;
    if (eq.remaining < 0) cache.eqContradiction = true;
    eq.order = equationOrder;
    equationOrder += 1;
    activeEquations.push(eq);
    for (const variable of unknown) {
      const list = varEqLists[variable];
      if (list.length === 0) varEqTouched.push(variable);
      list.push(eq);
    }
  }

  function markKnownMine(index) {
    knownMines[index] = 1;
    knownMineCount += 1;
    for (const neighbor of neighbors[index]) {
      if (!revealed[neighbor] || effectiveAdj[neighbor] <= 0) continue;
      const eq = byCell[neighbor];
      if (!eq || eq.gen !== gen || eq.unknown.length === 0) continue;
      const pos = eq.unknown.indexOf(index);
      if (pos < 0) continue;
      eq.unknown.splice(pos, 1);
      detachFromVar(eq, index);
      eq.remaining -= 1;
      if (eq.remaining < 0) cache.eqContradiction = true;
      if (eq.unknown.length === 0) checkEmpty(eq);
    }
  }

  function revealSafe(index) {
    if (index < 0 || index >= n || revealed[index] || knownMines[index] || mine[index]) return false;
    revealed[index] = 1;
    revealedCount += 1;
    detachRevealed(index);
    if (effectiveAdj[index] > 0) activateEquation(index);
    return true;
  }

  function revealWithFlood(start) {
    queue.length = 0;
    if (revealSafe(start)) {
      if (effectiveAdj[start] === 0) queue.push(start);
    }
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      for (const neighbor of neighbors[current]) {
        if (revealSafe(neighbor) && effectiveAdj[neighbor] === 0) {
          queue.push(neighbor);
        }
      }
    }
  }

  revealWithFlood(firstIndex);
  const totalSafe = n - totalMines;

  const safeFlags = cache.safeFlags;
  const mineFlags = cache.mineFlags;
  const varFlags = cache.varFlags;
  const safeToReveal = cache.safeList;
  const minesToMark = cache.mineList;
  const onlyA = cache.onlyAList;
  const onlyB = cache.onlyBList;
  const pairStamp = cache.pairStamp;
  let candidateFlags = cache.candidateFlags;

  function addSafe(variable) {
    if (safeFlags[variable]) return;
    safeFlags[variable] = 1;
    safeToReveal.push(variable);
  }

  function addMine(variable) {
    if (mineFlags[variable]) return;
    mineFlags[variable] = 1;
    minesToMark.push(variable);
  }

  while (revealedCount < totalSafe) {
    const { equations, contradiction } = collectFrontierEquations(cache);
    if (contradiction) break;

    safeToReveal.length = 0;
    minesToMark.length = 0;
    safeFlags.fill(0);
    mineFlags.fill(0);

    const remainingMines = totalMines - knownMineCount;
    const unknownCount = n - revealedCount - knownMineCount;

    // 1. Single-cell rule.
    for (const equation of equations) {
      if (equation.remaining === 0) {
        for (const variable of equation.unknown) addSafe(variable);
      } else if (equation.remaining === equation.unknown.length) {
        for (const variable of equation.unknown) addMine(variable);
      }
    }

    // 2. Coupled pair / subset overlap rule (only test pairs sharing an unknown).
    if (!candidateFlags || candidateFlags.length < n) {
      candidateFlags = new Uint8Array(Math.max(1, n));
      cache.candidateFlags = candidateFlags;
    }
    candidateFlags.fill(0);
    for (let a = 0; a < equations.length; a += 1) {
      const eqA = equations[a];
      const candidates = [];
      for (const variable of eqA.unknown) {
        const list = varEqLists[variable];
        for (let k = 0; k < list.length; k += 1) {
          const candidate = list[k];
          if (candidate.order > eqA.order && !candidateFlags[candidate.order]) {
            candidateFlags[candidate.order] = 1;
            candidates.push(candidate);
          }
        }
      }
      for (const eqB of candidates) {
        candidateFlags[eqB.order] = 0;
        let token = cache.pairToken + 1;
        if (token > 0x7fffffff) {
          pairStamp.fill(0);
          token = 1;
        }
        cache.pairToken = token;
        for (const variable of eqB.unknown) pairStamp[variable] = token;
        onlyA.length = 0;
        let intersection = 0;
        for (const variable of eqA.unknown) {
          if (pairStamp[variable] === token) intersection += 1;
          else onlyA.push(variable);
        }
        // Counts alone decide whether the subset rule fires. Building onlyB
        // costs a second stamp pass, so defer it until a rule actually hits
        // (roughly four in five pairs never do).
        const firesA = eqA.remaining - eqB.remaining === onlyA.length;
        const firesB = eqB.remaining - eqA.remaining === eqB.unknown.length - intersection;
        if (!firesA && !firesB) continue;

        token += 1;
        if (token > 0x7fffffff) {
          pairStamp.fill(0);
          token = 1;
        }
        cache.pairToken = token;
        onlyB.length = 0;
        for (const variable of eqA.unknown) pairStamp[variable] = token;
        for (const variable of eqB.unknown) {
          if (pairStamp[variable] !== token) onlyB.push(variable);
        }

        if (firesA) {
          for (const variable of onlyA) addMine(variable);
          for (const variable of onlyB) addSafe(variable);
        }
        if (firesB) {
          for (const variable of onlyB) addMine(variable);
          for (const variable of onlyA) addSafe(variable);
        }
      }
    }

    // 3. Global mine-count rule.
    if (remainingMines === 0) {
      for (let i = 0; i < n; i += 1) {
        if (!revealed[i] && !knownMines[i]) addSafe(i);
      }
    } else if (remainingMines === unknownCount) {
      for (let i = 0; i < n; i += 1) {
        if (!revealed[i] && !knownMines[i]) addMine(i);
      }
    }

    // 4. Connected-component backtracking (tank solver).
    varFlags.fill(0);
    let universeSize = 0;
    for (const equation of equations) {
      for (const variable of equation.unknown) {
        if (!varFlags[variable]) {
          varFlags[variable] = 1;
          universeSize += 1;
        }
      }
    }
    if (universeSize > 0) {
      const componentResult = solveConnectedComponents(
        equations,
        remainingMines,
        { maxIndex: n - 1 },
        { unconstrained: unknownCount - universeSize },
        cache,
      );
      for (const variable of componentResult.safe) addSafe(variable);
      for (const variable of componentResult.mines) addMine(variable);
    }

    let changed = false;
    let inconsistent = false;
    for (const variable of minesToMark) {
      if (knownMines[variable] || revealed[variable]) continue;
      if (!mine[variable]) {
        // Defensive: a consistent board never proves a safe cell as a mine.
        inconsistent = true;
        break;
      }
      markKnownMine(variable);
      changed = true;
    }
    if (inconsistent) break;

    for (const variable of safeToReveal) {
      if (revealed[variable] || knownMines[variable]) continue;
      if (mine[variable]) {
        inconsistent = true;
        break;
      }
      revealWithFlood(variable);
      changed = true;
    }
    if (inconsistent) break;
    if (revealedCount >= totalSafe) break;
    if (!changed) break;
  }

  const solved = revealedCount === totalSafe;
  let stuckFrontier = [];
  if (!solved) {
    const stuck = cache.stuckList;
    stuck.length = 0;
    varFlags.fill(0);
    for (let index = 0; index < n; index += 1) {
      if (!revealed[index] || effectiveAdj[index] <= 0) continue;
      for (const neighbor of neighbors[index]) {
        if (revealed[neighbor] || knownMines[neighbor] || varFlags[neighbor]) continue;
        varFlags[neighbor] = 1;
        stuck.push(neighbor);
      }
    }
    stuck.sort((a, b) => a - b);
    stuckFrontier = stuck.slice();
  }

  return {
    solvable: solved,
    revealed: Array.from(revealed, (value) => value === 1),
    knownMines: Array.from(knownMines, (value) => value === 1),
    stuckFrontier,
    revealedCount,
    knownMineCount,
  };
}

export { MAX_COMPONENT_VARS };
/* ------------------------------------------------------------------ *
 * Deterministic no-guess board generator
 * ------------------------------------------------------------------ */

function nextRng(rngState) {
  const nextState = (rngState + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { rngState: nextState, value };
}

function normSeed(seed) {
  if (seed === undefined || seed === null || !Number.isFinite(Number(seed))) {
    return Date.now() >>> 0;
  }
  return Number(seed) >>> 0;
}

function buildSafeZone(rows, cols, firstIndex) {
  const zone = new Set([firstIndex]);
  const firstRow = Math.floor(firstIndex / cols);
  const firstCol = firstIndex % cols;
  if (rows * cols - 9 >= 0) {
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const row = firstRow + dr;
        const col = firstCol + dc;
        if (row >= 0 && row < rows && col >= 0 && col < cols) {
          zone.add(row * cols + col);
        }
      }
    }
  }
  return zone;
}

function placeRandomMines(rows, cols, mines, safeZone, rngState) {
  const n = rows * cols;
  const candidates = [];
  for (let i = 0; i < n; i += 1) if (!safeZone.has(i)) candidates.push(i);
  let state = rngState;
  for (let i = 0; i < mines; i += 1) {
    const pick = nextRng(state);
    state = pick.rngState;
    const offset = i + Math.floor(pick.value * (candidates.length - i));
    const tmp = candidates[i];
    candidates[i] = candidates[offset];
    candidates[offset] = tmp;
  }
  const mask = new Array(n).fill(0);
  for (let i = 0; i < mines; i += 1) mask[candidates[i]] = 1;
  return { mask, rngState: state };
}

function resampleUnsolved(mask, rows, cols, mines, revealed, knownMines, safeZone, rngState) {
  const n = rows * cols;
  const nextMask = new Array(n).fill(0);
  let keptMines = 0;
  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    if (safeZone.has(i) || revealed[i]) continue;
    // Keep already-proven mines fixed in place so resampling only touches the
    // unsolved region instead of draining solved-region mines into one corner.
    if (knownMines[i] && mask[i] === 1) {
      nextMask[i] = 1;
      keptMines += 1;
    } else {
      candidates.push(i);
    }
  }
  const remainingMines = mines - keptMines;
  if (remainingMines < 0 || remainingMines > candidates.length) {
    return placeRandomMines(rows, cols, mines, safeZone, rngState);
  }
  let state = rngState;
  for (let i = 0; i < remainingMines; i += 1) {
    const pick = nextRng(state);
    state = pick.rngState;
    const offset = i + Math.floor(pick.value * (candidates.length - i));
    const tmp = candidates[i];
    candidates[i] = candidates[offset];
    candidates[offset] = tmp;
  }
  for (let i = 0; i < remainingMines; i += 1) nextMask[candidates[i]] = 1;
  return { mask: nextMask, rngState: state };
}

function countNeighborMines(mask, index, neighbors) {
  const cells = neighbors[index];
  let count = 0;
  for (let i = 0; i < cells.length; i += 1) {
    if (mask[cells[i]] === 1) count += 1;
  }
  return count;
}

function targetedPerturbation(
  mask,
  rows,
  cols,
  mines,
  revealed,
  knownMines,
  stuckFrontier,
  safeZone,
  rngState,
) {
  const n = rows * cols;
  const neighbors = getBoardCache(rows, cols).neighbors;
  const nextMask = mask.slice();
  let state = rngState;
  const frontierSet = new Set(stuckFrontier);
  const frontierMines = [];
  const frontierEmpties = [];
  for (let i = 0; i < stuckFrontier.length; i += 1) {
    const index = stuckFrontier[i];
    if (safeZone.has(index) || revealed[index] || knownMines[index]) continue;
    if (nextMask[index] === 1) frontierMines.push(index);
    else frontierEmpties.push(index);
  }

  const otherMines = [];
  const otherEmpties = [];
  for (let i = 0; i < n; i += 1) {
    if (safeZone.has(i) || revealed[i] || knownMines[i] || frontierSet.has(i)) continue;
    if (nextMask[i] === 1) otherMines.push(i);
    else otherEmpties.push(i);
  }

  // Balance mine flow bidirectionally so breaking frontier ambiguities does not
  // bulldoze mines into dense piles in the unsolved corners.
  const globalDensity = mines / Math.max(1, n - safeZone.size);
  const otherTotal = otherMines.length + otherEmpties.length;
  const otherDensity = otherTotal > 0 ? otherMines.length / otherTotal : globalDensity;
  const drift = otherDensity - globalDensity;
  let pushProb = 0.5;
  if (drift > 0.04) pushProb = 0.15;
  else if (drift > 0.02) pushProb = 0.3;
  else if (drift < -0.04) pushProb = 0.85;
  else if (drift < -0.02) pushProb = 0.7;

  const moveRoll = nextRng(state);
  const moves = 1 + (moveRoll.value < 0.35 ? 1 : 0);
  state = moveRoll.rngState;

  let moved = 0;
  for (let m = 0; m < moves; m += 1) {
    const dirRoll = nextRng(state);
    state = dirRoll.rngState;
    const canPushOut = frontierMines.length > 0 && otherEmpties.length > 0;
    const canPullIn = frontierEmpties.length > 0 && otherMines.length > 0;
    if (!canPushOut && !canPullIn) break;
    const pushOut = canPushOut && (!canPullIn || dirRoll.value < pushProb);

    if (pushOut) {
      const poolPick = nextRng(state);
      state = poolPick.rngState;
      const mineIndex = frontierMines.splice(
        Math.floor(poolPick.value * frontierMines.length),
        1,
      )[0];
      // Prefer sparser landing spots (best of 4) to avoid artificial mine bricks.
      let bestPos = 0;
      let bestAdj = 99;
      const tries = Math.min(4, otherEmpties.length);
      for (let t = 0; t < tries; t += 1) {
        const emptyPick = nextRng(state);
        state = emptyPick.rngState;
        const pos = Math.floor(emptyPick.value * otherEmpties.length);
        const adjCount = countNeighborMines(nextMask, otherEmpties[pos], neighbors);
        if (adjCount < bestAdj) {
          bestAdj = adjCount;
          bestPos = pos;
        }
      }
      const target = otherEmpties.splice(bestPos, 1)[0];
      nextMask[mineIndex] = 0;
      nextMask[target] = 1;
      moved += 1;
    } else {
      const targetPick = nextRng(state);
      state = targetPick.rngState;
      const target = frontierEmpties.splice(
        Math.floor(targetPick.value * frontierEmpties.length),
        1,
      )[0];
      // Prefer pulling from locally denser spots (best of 4) to smooth clumps.
      let bestPos = 0;
      let bestAdj = -1;
      const tries = Math.min(4, otherMines.length);
      for (let t = 0; t < tries; t += 1) {
        const minePick = nextRng(state);
        state = minePick.rngState;
        const pos = Math.floor(minePick.value * otherMines.length);
        const adjCount = countNeighborMines(nextMask, otherMines[pos], neighbors);
        if (adjCount > bestAdj) {
          bestAdj = adjCount;
          bestPos = pos;
        }
      }
      const mineIndex = otherMines.splice(bestPos, 1)[0];
      nextMask[mineIndex] = 0;
      nextMask[target] = 1;
      moved += 1;
    }
  }
  if (!moved) {
    return resampleUnsolved(nextMask, rows, cols, mines, revealed, knownMines, safeZone, state);
  }
  return { mask: nextMask, rngState: state };
}

/**
 * Generate a board that the logical solver can clear from `firstIndex` with
 * no guessing. Random restarts and targeted frontier perturbations share a
 * deterministic PRNG stream; the same seed always produces the same board.
 *
 * @returns {{mineMask:number[],adj:number[],rngState:number}}
 */
export function generateNoGuessBoard(rows, cols, mines, firstIndex, rngState) {
  rows = normalizeDimension(rows);
  cols = normalizeDimension(cols);
  const n = rows * cols;
  if (!n || !Number.isInteger(mines) || mines < 0 || mines >= n) {
    throw new Error('Invalid Minesweeper board dimensions');
  }
  if (!Number.isInteger(firstIndex) || firstIndex < 0 || firstIndex >= n) {
    throw new Error('Invalid first-click index');
  }
  if (mines > n - 1) throw new Error('Too many mines for board');

  let state = normSeed(rngState);
  const safeZone = buildSafeZone(rows, cols, firstIndex);
  if (n - 9 < mines) {
    // Pathological tiny board: the spec's fallback keeps only the click safe.
    safeZone.clear();
    safeZone.add(firstIndex);
  }
  const globalDensity = mines / Math.max(1, n - safeZone.size);

  let mask = null;
  let solverResult = null;
  let attempts = 0;
  const MAX_ATTEMPTS = 600;
  // Hill-climb on solver progress within each random basin, while periodically
  // restarting from a fresh uniform layout (or whenever the unsolved region
  // drifts noticeably denser than global density) so mines stay evenly spread.
  let bestMask = null;
  let bestRevealed = null;
  let bestKnownMines = null;
  let bestStuck = null;
  let bestProgress = -1;
  let sinceImprove = 0;
  let basinAttempts = 0;

  while (attempts < MAX_ATTEMPTS) {
    if (!mask) {
      const placed = placeRandomMines(rows, cols, mines, safeZone, state);
      mask = placed.mask;
      state = placed.rngState;
      bestMask = null;
      bestRevealed = null;
      bestKnownMines = null;
      bestStuck = null;
      bestProgress = -1;
      sinceImprove = 0;
      basinAttempts = 0;
    }
    attempts += 1;
    basinAttempts += 1;
    const adj = computeAdjacency(mask, rows, cols);
    solverResult = solveBoardFromFirstClick(mask, adj, rows, cols, firstIndex);
    if (solverResult.solvable) {
      return { mineMask: mask, adj, rngState: state };
    }

    if (solverResult.revealedCount > bestProgress) {
      bestProgress = solverResult.revealedCount;
      bestMask = mask.slice();
      bestRevealed = solverResult.revealed;
      bestKnownMines = solverResult.knownMines;
      bestStuck = solverResult.stuckFrontier;
      sinceImprove = 0;
    } else {
      sinceImprove += 1;
    }

    const remainingMines = mines - solverResult.knownMineCount;
    const unknownCount = n - solverResult.revealedCount - solverResult.knownMineCount;
    const tooDense =
      unknownCount >= 16 && remainingMines / unknownCount > globalDensity + 0.12;
    if (sinceImprove >= 24 || basinAttempts >= 64 || tooDense) {
      mask = null;
      continue;
    }

    const source = bestMask || mask;
    const sourceRevealed = bestRevealed || solverResult.revealed;
    const sourceKnownMines = bestKnownMines || solverResult.knownMines;
    const sourceStuck = bestStuck || solverResult.stuckFrontier;

    // Mostly perturb the best frontier; occasionally resample only the still-
    // unknown cells (keeping proven mines fixed) to escape a local basin.
    if (sinceImprove > 0 && sinceImprove % 8 === 0) {
      const shuffled = resampleUnsolved(
        source,
        rows,
        cols,
        mines,
        sourceRevealed,
        sourceKnownMines,
        safeZone,
        state,
      );
      mask = shuffled.mask;
      state = shuffled.rngState;
    } else {
      const perturbed = targetedPerturbation(
        source,
        rows,
        cols,
        mines,
        sourceRevealed,
        sourceKnownMines,
        sourceStuck,
        safeZone,
        state,
      );
      mask = perturbed.mask;
      state = perturbed.rngState;
    }
  }

  // Extremely defensive deterministic fallback. The randomized path above
  // clears typical expert boards in a handful of attempts, but keep a
  // structured safe-zone layout as a final candidate instead of returning an
  // unsolvable board or looping forever.
  const structured = placeRandomMines(rows, cols, mines, safeZone, state ^ 0x9e3779b9);
  state = structured.rngState;
  const structuredAdj = computeAdjacency(structured.mask, rows, cols);
  const structuredResult = solveBoardFromFirstClick(
    structured.mask,
    structuredAdj,
    rows,
    cols,
    firstIndex,
  );
  if (structuredResult.solvable) {
    return { mineMask: structured.mask, adj: structuredAdj, rngState: state };
  }

  // Last-resort deterministic sweep. This is intentionally generous; the
  // normal path returns long before it, and it guarantees a valid board for
  // all practical seeds/difficulties.
  let fallbackState = state ^ 0x85ebca6b;
  for (let i = 0; i < 2400; i += 1) {
    const placed = placeRandomMines(rows, cols, mines, safeZone, fallbackState);
    fallbackState = placed.rngState;
    const adj = computeAdjacency(placed.mask, rows, cols);
    if (solveBoardFromFirstClick(placed.mask, adj, rows, cols, firstIndex).solvable) {
      return { mineMask: placed.mask, adj, rngState: fallbackState };
    }
  }

  // Deterministic guaranteed-solvable packed fallback: place mines in the
  // region farthest from firstIndex using several monotonic sweep orders
  // (row-major, column-major, and radial distance from each far edge) and
  // verify every candidate with the exact logical solver.
  const firstR = Math.floor(firstIndex / cols);
  const firstC = firstIndex % cols;
  const nonSafe = [];
  for (let i = 0; i < n; i += 1) {
    if (!safeZone.has(i)) nonSafe.push(i);
  }
  const sweepComparators = [
    // Far rows first (bottom-up if click is in top half, top-down otherwise)
    (a, b) => {
      const ra = Math.floor(a / cols), rb = Math.floor(b / cols);
      const da = firstR < rows / 2 ? rb - ra : ra - rb;
      return da !== 0 ? da : (a % cols) - (b % cols);
    },
    // Far columns first
    (a, b) => {
      const ca = a % cols, cb = b % cols;
      const da = firstC < cols / 2 ? cb - ca : ca - cb;
      return da !== 0 ? da : Math.floor(a / cols) - Math.floor(b / cols);
    },
    // Descending Chebyshev distance from first click
    (a, b) => {
      const da = Math.max(Math.abs(Math.floor(a / cols) - firstR), Math.abs((a % cols) - firstC));
      const db = Math.max(Math.abs(Math.floor(b / cols) - firstR), Math.abs((b % cols) - firstC));
      return db - da || a - b;
    },
    // Descending Manhattan distance from first click
    (a, b) => {
      const da = Math.abs(Math.floor(a / cols) - firstR) + Math.abs((a % cols) - firstC);
      const db = Math.abs(Math.floor(b / cols) - firstR) + Math.abs((b % cols) - firstC);
      return db - da || a - b;
    },
  ];
  for (const compare of sweepComparators) {
    const ordered = nonSafe.slice().sort(compare);
    const packed = new Array(n).fill(0);
    for (let i = 0; i < mines && i < ordered.length; i += 1) {
      packed[ordered[i]] = 1;
    }
    const packedAdj = computeAdjacency(packed, rows, cols);
    if (solveBoardFromFirstClick(packed, packedAdj, rows, cols, firstIndex).solvable) {
      return { mineMask: packed, adj: packedAdj, rngState: fallbackState };
    }
  }

  throw new Error('Failed to generate a verified no-guess Minesweeper board');
}

export { computeAdjacency as computeMinesweeperAdjacency };
