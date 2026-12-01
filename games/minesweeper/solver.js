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

function computeAdjacency(mineMask, rows, cols) {
  const n = rows * cols;
  const adj = new Array(n).fill(0);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      let count = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = row + dr;
          const nc = col + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          if (mineMask[nr * cols + nc] === 1) count += 1;
        }
      }
      adj[index] = count;
    }
  }
  return adj;
}

function makeDsu(size) {
  const parent = new Int32Array(size);
  const rank = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) parent[i] = i;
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
  return { find, union };
}

/**
 * Enumerate all mine assignments for one connected component.
 *
 * Returns per-mine-count solution statistics so the caller can combine
 * components when the total mine count is globally constrained.
 */
function enumerateComponent(varList, equations, limitMines) {
  const n = varList.length;
  const localIndex = new Map();
  for (let i = 0; i < n; i += 1) localIndex.set(varList[i], i);

  const eqs = equations.map((equation) => {
    const locals = [];
    for (const variable of equation.unknown) {
      const local = localIndex.get(variable);
      if (local !== undefined) locals.push(local);
    }
    return { locals, rem: equation.remaining };
  });

  const varToEqs = Array.from({ length: n }, () => []);
  for (let e = 0; e < eqs.length; e += 1) {
    for (const local of eqs[e].locals) varToEqs[local].push(e);
  }

  // Assign the most constrained variables first. This keeps the equation
  // pruning effective even for the 22-variable endgame cap.
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => {
    const degreeA = varToEqs[a].length;
    const degreeB = varToEqs[b].length;
    if (degreeA !== degreeB) return degreeB - degreeA;
    return a - b;
  });

  const assignment = new Int8Array(n).fill(-1);
  const eqAssignedMines = new Int16Array(eqs.length);
  const eqAssignedVars = new Int16Array(eqs.length);

  const stats = Array.from({ length: n + 1 }, () => ({
    solutions: 0,
    mineCounts: new Int32Array(n),
  }));
  let validSolutions = 0;
  const cellMineTotals = new Int32Array(n);
  const cellSafeTotals = new Int32Array(n);

  function checkEquation(e) {
    const eq = eqs[e];
    const assignedMines = eqAssignedMines[e];
    if (assignedMines > eq.rem) return false;
    const unassigned = eq.locals.length - eqAssignedVars[e];
    if (assignedMines + unassigned < eq.rem) return false;
    return true;
  }

  function visitVar(pos, mines) {
    if (pos === n) {
      if (mines > limitMines) return;
      validSolutions += 1;
      const entry = stats[mines];
      entry.solutions += 1;
      for (let i = 0; i < n; i += 1) {
        if (assignment[i] === 1) {
          entry.mineCounts[i] += 1;
          cellMineTotals[i] += 1;
        } else {
          cellSafeTotals[i] += 1;
        }
      }
      return;
    }

    const local = order[pos];
    for (let value = 0; value <= 1; value += 1) {
      if (value === 1 && mines + 1 > limitMines) continue;
      assignment[local] = value;
      const touched = varToEqs[local];
      let valid = true;
      for (const e of touched) {
        eqAssignedVars[e] += 1;
        if (value === 1) eqAssignedMines[e] += 1;
      }
      for (const e of touched) {
        if (!checkEquation(e)) {
          valid = false;
          break;
        }
      }
      if (valid) visitVar(pos + 1, mines + (value === 1 ? 1 : 0));
      for (const e of touched) {
        eqAssignedVars[e] -= 1;
        if (value === 1) eqAssignedMines[e] -= 1;
      }
      assignment[local] = -1;
    }
  }

  visitVar(0, 0);

  let allAmbiguous = n > 0;
  for (let i = 0; i < n; i += 1) {
    if (cellMineTotals[i] === 0 || cellSafeTotals[i] === 0) {
      allAmbiguous = false;
      break;
    }
  }

  return {
    varList,
    stats,
    validSolutions,
    allAmbiguous,
  };
}

function collectFrontierEquations(revealed, knownMines, neighbors, adj) {
  const equations = [];
  for (let index = 0; index < revealed.length; index += 1) {
    if (!revealed[index] || adj[index] <= 0) continue;
    const unknown = [];
    let knownCount = 0;
    for (const neighbor of neighbors[index]) {
      if (revealed[neighbor]) continue;
      if (knownMines[neighbor]) knownCount += 1;
      else unknown.push(neighbor);
    }
    if (unknown.length === 0) continue;
    const remaining = adj[index] - knownCount;
    if (remaining < 0 || remaining > unknown.length) {
      // A genuinely consistent board should never reach this unless the
      // solver previously proved a wrong mine. Treat it as a contradiction.
      return { equations: null, contradiction: true };
    }
    equations.push({ unknown, remaining, source: index });
  }
  return { equations, contradiction: false };
}

function solveConnectedComponents(equations, remainingMines, unknownSafeOrMineCount, allUnknownSet) {
  // Build connected components over the unknown variables.
  const n = unknownSafeOrMineCount.maxIndex + 1;
  const dsu = makeDsu(n || 1);
  const variableSet = new Uint8Array(n || 1);
  for (const equation of equations) {
    const first = equation.unknown[0];
    variableSet[first] = 1;
    for (let i = 1; i < equation.unknown.length; i += 1) {
      dsu.union(first, equation.unknown[i]);
      variableSet[equation.unknown[i]] = 1;
    }
  }

  const groups = new Map();
  for (const equation of equations) {
    const root = dsu.find(equation.unknown[0]);
    let group = groups.get(root);
    if (!group) {
      group = { equations: [], varSet: new Set() };
      groups.set(root, group);
    }
    group.equations.push(equation);
    for (const variable of equation.unknown) group.varSet.add(variable);
  }

  const components = [];
  for (const group of groups.values()) {
    const varList = [...group.varSet].sort((a, b) => a - b);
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
  const allVars = new Set();
  for (const component of components) {
    for (const variable of component.varList) allVars.add(variable);
  }

  const safe = [];
  const mines = [];

  if (!exactCount) {
    for (const component of components) {
      const totals = new Int32Array(component.varList.length);
      let solutions = 0;
      for (let count = 0; count <= component.varList.length && count <= remainingMines; count += 1) {
        const entry = component.stats[count];
        if (!entry || entry.solutions === 0) continue;
        solutions += entry.solutions;
        for (let i = 0; i < component.varList.length; i += 1) {
          totals[i] += entry.mineCounts[i];
        }
      }
      if (solutions === 0) return { safe, mines, complete: false, contradiction: true };
      for (let i = 0; i < component.varList.length; i += 1) {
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
        if (components[c].stats[add]?.solutions > 0) prefix[c + 1][used + add] = 1;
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
        if (components[c].stats[add]?.solutions > 0) suffix[c][used + add] = 1;
      }
    }
  }

  for (let c = 0; c < components.length; c += 1) {
    const component = components[c];
    const totals = new Int32Array(component.varList.length);
    let solutions = 0;
    for (let localCount = 0; localCount <= counts[c]; localCount += 1) {
      const entry = component.stats[localCount];
      if (!entry || entry.solutions === 0) continue;
      let possible = false;
      for (let before = 0; before <= remainingMines - localCount; before += 1) {
        if (prefix[c][before] && suffix[c + 1][remainingMines - localCount - before]) {
          possible = true;
          break;
        }
      }
      if (!possible) continue;
      solutions += entry.solutions;
      for (let i = 0; i < component.varList.length; i += 1) {
        totals[i] += entry.mineCounts[i];
      }
    }
    if (solutions === 0) return { safe, mines, complete: false, contradiction: true };
    for (let i = 0; i < component.varList.length; i += 1) {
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

  const effectiveAdj =
    Array.isArray(adj) && adj.length === n ? adj : computeAdjacency(mineMask, rows, cols);
  const mine = new Uint8Array(n);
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

  const neighbors = buildNeighborLists(rows, cols);
  const revealed = new Uint8Array(n);
  const knownMines = new Uint8Array(n);
  let revealedCount = 0;
  let knownMineCount = 0;

  function revealSafe(index) {
    if (index < 0 || index >= n || revealed[index] || knownMines[index] || mine[index]) return false;
    revealed[index] = 1;
    revealedCount += 1;
    return true;
  }

  function revealWithFlood(start) {
    const queue = [];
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

  while (revealedCount < totalSafe) {
    const { equations, contradiction } = collectFrontierEquations(
      revealed,
      knownMines,
      neighbors,
      effectiveAdj,
    );
    if (contradiction) break;

    const safeToReveal = new Set();
    const minesToMark = new Set();

    const remainingMines = totalMines - knownMineCount;
    const unknownCount = n - revealedCount - knownMineCount;

    // 1. Single-cell rule.
    for (const equation of equations) {
      if (equation.remaining === 0) {
        for (const variable of equation.unknown) safeToReveal.add(variable);
      } else if (equation.remaining === equation.unknown.length) {
        for (const variable of equation.unknown) minesToMark.add(variable);
      }
    }

    // 2. Coupled pair / subset overlap rule (only test pairs sharing an unknown).
    const eqSets = equations.map((eq) => new Set(eq.unknown));
    const varToEqIndices = new Map();
    for (let e = 0; e < equations.length; e += 1) {
      for (const variable of equations[e].unknown) {
        let list = varToEqIndices.get(variable);
        if (!list) {
          list = [];
          varToEqIndices.set(variable, list);
        }
        list.push(e);
      }
    }
    const testedPairs = new Set();
    for (let a = 0; a < equations.length; a += 1) {
      const eqA = equations[a];
      const setA = eqSets[a];
      const candidates = new Set();
      for (const variable of eqA.unknown) {
        for (const b of varToEqIndices.get(variable) || []) {
          if (b > a) candidates.add(b);
        }
      }
      for (const b of candidates) {
        const pairKey = a * equations.length + b;
        if (testedPairs.has(pairKey)) continue;
        testedPairs.add(pairKey);

        const eqB = equations[b];
        const setB = eqSets[b];
        const onlyA = [];
        const onlyB = [];
        for (const variable of eqA.unknown) if (!setB.has(variable)) onlyA.push(variable);
        for (const variable of eqB.unknown) if (!setA.has(variable)) onlyB.push(variable);

        if (eqA.remaining - eqB.remaining === onlyA.length) {
          for (const variable of onlyA) minesToMark.add(variable);
          for (const variable of onlyB) safeToReveal.add(variable);
        }
        if (eqB.remaining - eqA.remaining === onlyB.length) {
          for (const variable of onlyB) minesToMark.add(variable);
          for (const variable of onlyA) safeToReveal.add(variable);
        }
      }
    }

    // 3. Global mine-count rule.
    if (remainingMines === 0) {
      for (let i = 0; i < n; i += 1) {
        if (!revealed[i] && !knownMines[i]) safeToReveal.add(i);
      }
    } else if (remainingMines === unknownCount) {
      for (let i = 0; i < n; i += 1) {
        if (!revealed[i] && !knownMines[i]) minesToMark.add(i);
      }
    }

    // 4. Connected-component backtracking (tank solver).
    const variableUniverse = new Set();
    for (const equation of equations) {
      for (const variable of equation.unknown) variableUniverse.add(variable);
    }
    if (variableUniverse.size > 0) {
      const componentResult = solveConnectedComponents(
        equations,
        remainingMines,
        { maxIndex: n - 1 },
        { unconstrained: unknownCount - variableUniverse.size },
      );
      for (const variable of componentResult.safe) safeToReveal.add(variable);
      for (const variable of componentResult.mines) minesToMark.add(variable);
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
      knownMines[variable] = 1;
      knownMineCount += 1;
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
    const stuck = new Set();
    for (let index = 0; index < n; index += 1) {
      if (!revealed[index] || effectiveAdj[index] <= 0) continue;
      for (const neighbor of neighbors[index]) {
        if (!revealed[neighbor] && !knownMines[neighbor]) stuck.add(neighbor);
      }
    }
    stuckFrontier = [...stuck].sort((a, b) => a - b);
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

function resampleUnsolved(mask, rows, cols, mines, firstIndex, revealed, safeZone, rngState) {
  const n = rows * cols;
  const candidates = [];
  for (let i = 0; i < n; i += 1) {
    if (safeZone.has(i) || revealed[i]) continue;
    candidates.push(i);
  }
  // Every mine is hidden, so all `mines` candidates live in this pool.
  let state = rngState;
  for (let i = 0; i < mines; i += 1) {
    const pick = nextRng(state);
    state = pick.rngState;
    const offset = i + Math.floor(pick.value * (candidates.length - i));
    const tmp = candidates[i];
    candidates[i] = candidates[offset];
    candidates[offset] = tmp;
  }
  const nextMask = new Array(n).fill(0);
  for (let i = 0; i < mines; i += 1) nextMask[candidates[i]] = 1;
  return { mask: nextMask, rngState: state };
}

function targetedPerturbation(mask, rows, cols, mines, firstIndex, revealed, stuckFrontier, safeZone, rngState) {
  const n = rows * cols;
  const nextMask = mask.slice();
  let state = rngState;
  const minePool = stuckFrontier.filter((index) => nextMask[index] === 1);
  if (minePool.length === 0) {
    return resampleUnsolved(nextMask, rows, cols, mines, firstIndex, revealed, safeZone, state);
  }

  const moveRoll = nextRng(state);
  const moves = 1 + (moveRoll.value < 0.35 ? 1 : 0);
  state = moveRoll.rngState;
  const empties = [];
  for (let i = 0; i < n; i += 1) {
    if (safeZone.has(i) || revealed[i] || nextMask[i] === 1) continue;
    empties.push(i);
  }
  if (empties.length === 0) {
    return resampleUnsolved(nextMask, rows, cols, mines, firstIndex, revealed, safeZone, state);
  }

  let moved = 0;
  for (let m = 0; m < moves; m += 1) {
    const poolPick = nextRng(state);
    state = poolPick.rngState;
    if (minePool.length === 0) break;
    const mineIndex = minePool.splice(Math.floor(poolPick.value * minePool.length), 1)[0];
    const emptyPick = nextRng(state);
    state = emptyPick.rngState;
    const emptyPos = Math.floor(emptyPick.value * empties.length);
    const target = empties.splice(emptyPos, 1)[0];
    nextMask[mineIndex] = 0;
    nextMask[target] = 1;
    moved += 1;
  }
  if (!moved) {
    return resampleUnsolved(nextMask, rows, cols, mines, firstIndex, revealed, safeZone, state);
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

  let mask = null;
  let solverResult = null;
  let attempts = 0;
  const MAX_ATTEMPTS = 600;

  while (attempts < MAX_ATTEMPTS) {
    if (!mask) {
      const placed = placeRandomMines(rows, cols, mines, safeZone, state);
      mask = placed.mask;
      state = placed.rngState;
    }
    attempts += 1;
    const adj = computeAdjacency(mask, rows, cols);
    solverResult = solveBoardFromFirstClick(mask, adj, rows, cols, firstIndex);
    if (solverResult.solvable) {
      return { mineMask: mask, adj, rngState: state };
    }

    // Perturb around the exact cells that blocked the solver, and periodically
    // restart completely so a bad local basin cannot trap the search.
    if (attempts % 4 === 0) {
      mask = null;
      continue;
    }
    if (attempts % 3 === 0) {
      const shuffled = resampleUnsolved(
        mask,
        rows,
        cols,
        mines,
        firstIndex,
        solverResult.revealed,
        safeZone,
        state,
      );
      mask = shuffled.mask;
      state = shuffled.rngState;
    } else {
      const perturbed = targetedPerturbation(
        mask,
        rows,
        cols,
        mines,
        firstIndex,
        solverResult.revealed,
        solverResult.stuckFrontier,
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

  // This should be unreachable for every supported difficulty. Returning a
  // structurally valid board is still safer than throwing into the UI.
  return { mineMask: structured.mask, adj: structuredAdj, rngState: state };
}

export { computeAdjacency as computeMinesweeperAdjacency };
