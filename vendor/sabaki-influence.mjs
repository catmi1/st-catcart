// Unmodified @sabaki/influence@1.3.0 (MIT) wrapped as single-file browser ESM
const __mods = {
  "./helper": (__r, module, exports) => {
exports.getNeighbors = ([x, y]) => [
  [x - 1, y],
  [x + 1, y],
  [x, y - 1],
  [x, y + 1],
]

exports.getChain = function (data, v, result = [], done = {}, sign = null) {
  if (sign == null) sign = data[v[1]][v[0]]
  let neighbors = exports.getNeighbors(v)

  result.push(v)
  done[v] = true

  for (let n of neighbors) {
    if (!data[n[1]] || data[n[1]][n[0]] !== sign || n in done) continue

    exports.getChain(data, n, result, done, sign)
  }

  return result
}

exports.average = function (arr, defaultValue = null) {
  if (arr.length !== 0) {
    return arr.reduce((sum, x) => sum + x, 0) / arr.length
  }

  return defaultValue
}

},
  "./areaMap": (__r, module, exports) => {
const {getNeighbors, getChain} = __r('./helper')

module.exports = function (data) {
  let height = data.length
  let width = height === 0 ? 0 : data[0].length
  let map = [...Array(height)].map((_) => Array(width).fill(null))

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let vertex = [x, y]

      if (map[y][x] !== null) continue
      if (data[y][x] !== 0) {
        map[y][x] = data[y][x]
        continue
      }

      let chain = getChain(data, vertex)
      let sign = 0
      let indicator = 1

      for (let c of chain) {
        if (indicator === 0) break

        for (let n of getNeighbors(c)) {
          let [nx, ny] = n
          if (!data[ny] || data[ny][nx] == null || data[ny][nx] === 0) continue

          if (sign === 0) {
            sign = Math.sign(data[ny][nx])
          } else if (sign !== Math.sign(data[ny][nx])) {
            indicator = 0
            break
          }
        }
      }

      for (let [cx, cy] of chain) {
        map[cy][cx] = indicator === 0 ? 0 : sign
      }
    }
  }

  return map
}

},
  "./nearestNeighborMap": (__r, module, exports) => {
module.exports = function (data, sign) {
  let height = data.length
  let width = height === 0 ? 0 : data[0].length
  let map = [...Array(height)].map((_) => Array(width).fill(Infinity))
  let min = Infinity

  let f = (x, y) => {
    if (data[y][x] === sign) min = 0
    else min++

    map[y][x] = min = Math.min(min, map[y][x])
  }

  for (let y = 0; y < height; y++) {
    min = Infinity

    for (let x = 0; x < width; x++) {
      let old = Infinity

      f(x, y)
      old = min

      for (let ny = y + 1; ny < height; ny++) f(x, ny)
      min = old

      for (let ny = y - 1; ny >= 0; ny--) f(x, ny)
      min = old
    }
  }

  for (let y = height - 1; y >= 0; y--) {
    min = Infinity

    for (let x = width - 1; x >= 0; x--) {
      let old = Infinity

      f(x, y)
      old = min

      for (let ny = y + 1; ny < height; ny++) f(x, ny)
      min = old

      for (let ny = y - 1; ny >= 0; ny--) f(x, ny)
      min = old
    }
  }

  return map
}

},
  "./radianceMap": (__r, module, exports) => {
const {getNeighbors, getChain} = __r('./helper')

module.exports = function (data, sign, {p1 = 6, p2 = 1.5, p3 = 2} = {}) {
  let height = data.length
  let width = height === 0 ? 0 : data[0].length
  let map = [...Array(height)].map((_) => Array(width).fill(0))
  let size = [width, height]
  let done = {}

  let hasVertex = ([x, y]) => x >= 0 && x < width && y >= 0 && y < height

  let getMirroredVertex = (v) => {
    if (hasVertex(v)) return v
    return v.map((z, i) =>
      z < 0 ? -z - 1 : z >= size[i] ? 2 * size[i] - z - 1 : z,
    )
  }

  let castRadiance = (chain) => {
    let queue = chain.map((x) => [x, 0])
    let visited = {}

    while (queue.length > 0) {
      let [v, d] = queue.shift()
      let mv = getMirroredVertex(v)

      // On a board smaller than the reach, the mirror image can be off the
      // board as well.
      if (hasVertex(mv)) {
        map[mv[1]][mv[0]] += mv !== v ? p3 : p2 / ((d / p1) * 6 + 1)
      }

      for (let n of getNeighbors(v)) {
        if (
          d >= p1 ||
          (data[n[1]] && data[n[1]][n[0]] === -sign) ||
          n in visited
        )
          continue

        visited[n] = true
        queue.push([n, d + 1])
      }
    }
  }

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let v = [x, y]
      if (data[y][x] !== sign || v in done) continue

      let chain = getChain(data, v)
      chain.forEach((w) => (done[w] = true))

      castRadiance(chain)
    }
  }

  return map
}

},
  "./influenceMap": (__r, module, exports) => {
const areaMap = __r('./areaMap')
const nearestNeighborMap = __r('./nearestNeighborMap')
const radianceMap = __r('./radianceMap')
const {getNeighbors, average} = __r('./helper')

module.exports = function (
  data,
  {discrete = false, maxDistance = 6, minRadiance = 2} = {},
) {
  let height = data.length
  let width = height === 0 ? 0 : data[0].length
  let areamap = areaMap(data)
  let map = areamap.map((row) => [...row])
  let pnnmap = nearestNeighborMap(data, 1)
  let nnnmap = nearestNeighborMap(data, -1)
  let prmap = radianceMap(data, 1)
  let nrmap = radianceMap(data, -1)
  let max = -Infinity
  let min = Infinity

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (map[y][x] !== 0) continue

      let s = Math.sign(nnnmap[y][x] - pnnmap[y][x])
      let faraway = s === 0 || (s > 0 ? pnnmap : nnnmap)[y][x] > maxDistance
      let dim =
        s === 0 || Math.round((s > 0 ? prmap : nrmap)[y][x]) < minRadiance

      if (faraway || dim) map[y][x] = 0
      else map[y][x] = s * (s > 0 ? prmap[y][x] : nrmap[y][x])

      max = Math.max(max, map[y][x])
      min = Math.min(min, map[y][x])

      if (discrete) map[y][x] = Math.sign(map[y][x])
    }
  }

  // Postprocessing

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (areamap[y][x] !== 0) continue

      let sign = Math.sign(map[y][x])

      let neighbors = getNeighbors([x, y]).filter(
        ([i, j]) => data[j] && data[j][i] != null,
      )
      let friendlyNeighbors =
        sign === 0
          ? null
          : neighbors.filter(([i, j]) => Math.sign(map[j][i]) === sign)

      // Prevent single point areas

      if (sign !== 0) {
        if (
          neighbors.length >= 2 &&
          neighbors.every(([i, j]) => Math.sign(map[j][i]) !== sign)
        ) {
          map[y][x] = 0
          continue
        }
      }

      // Fix ragged areas

      if (sign !== 0) {
        if (friendlyNeighbors.length === 1) {
          let [i, j] = friendlyNeighbors[0]

          if (data[j][i] === sign) {
            map[y][x] = 0
            continue
          }
        }
      }

      // Fix empty pillars

      let distance = Math.min(x, y, width - x - 1, height - y - 1)

      if (distance <= 2 && sign === 0) {
        let signedNeighbors = neighbors.filter(
          ([i, j]) => map[j] && map[j][i] !== 0,
        )

        if (signedNeighbors.length >= 2) {
          let [[i1, j1], [i2, j2]] = signedNeighbors
          let s = Math.sign(map[j1][i1])

          if (
            (signedNeighbors.length >= 3 || i1 === i2 || j1 === j2) &&
            signedNeighbors.every(([i, j]) => Math.sign(map[j][i]) === s)
          ) {
            map[y][x] = !discrete
              ? average(signedNeighbors.map(([i, j]) => map[j][i]))
              : s
          }
        }
      }
    }
  }

  // Blur

  if (!discrete) {
    let sharp = map.map((row) => [...row])

    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        let sign = Math.sign(sharp[y][x])
        if (areamap[y][x] !== 0 || sign === 0) continue

        let friendlyNeighbors = getNeighbors([x, y]).filter(
          ([i, j]) => sharp[j] && Math.sign(sharp[j][i]) === sign,
        )

        map[y][x] = average(
          [[x, y], ...friendlyNeighbors].map(([i, j]) => sharp[j][i]),
        )
      }
    }
  }

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (areamap[y][x] !== 0 || map[y][x] === 0) continue

      let sign = Math.sign(map[y][x])

      // Normalize

      if (!discrete) {
        if (sign > 0) {
          map[y][x] = Math.min(map[y][x] / max, 1)
        } else if (sign < 0) {
          map[y][x] = Math.max(-map[y][x] / min, -1)
        }
      }
    }
  }

  return areaMap(map)
}

},
  "./main": (__r, module, exports) => {
let influence = {}

influence.areaMap = __r('./areaMap')
influence.nearestNeighborMap = __r('./nearestNeighborMap')
influence.radianceMap = __r('./radianceMap')
influence.map = __r('./influenceMap')

module.exports = influence

},
};
const __cache = {};
function __req(id) {
  if (__cache[id]) return __cache[id].exports;
  const mod = { exports: {} };
  __cache[id] = mod;
  __mods[id](__req, mod, mod.exports);
  return mod.exports;
}
const influence = __req("./main");
export const { map, areaMap, nearestNeighborMap, radianceMap } = influence;
export default influence;
