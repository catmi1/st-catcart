const query = new URL(import.meta.url).search;
const { landmarks } = await import(new URL(`./landmarks.js${query}`, import.meta.url).href);
// 定稿折线投影到斜轴网格。S/E/W/N 依次为右下、右上、左下、左上。
// 相交街道共用同一编号，隔海交通单列，绝不靠屏幕距离猜邻居。
const plans = {
  taiwan: {
    name: '猫爪群岛',
    start: 0,
    starts: [0, 16, 33, 48],
    frame: [330, 274, 11.6, 1.76],
    roads: [
      [11, 6, 'SWSSWSWSWSWSWWSSWWSWSWWSWWSWWSWNNENNENENENENNNEENEENENENEEENEESE'],
      [14, -3, 'SESESSE'],
      [16, -2, 'WSSWWSSWNWN'],
      [12, -7, 'SWSWWNENEE'],
      [26, -2, 'SWSWNNEE'],
    ],
    districts: {
      0: '台北',
      3: '基隆',
      7: '宜兰',
      12: '花莲',
      18: '台东',
      27: '垦丁',
      33: '高雄',
      38: '台南',
      43: '嘉义',
      48: '台中',
      54: '新竹',
      59: '桃园',
      64: '中横',
      68: '日月潭',
      73: '阿里山',
      78: '澎湖',
      88: '绿岛',
    },
    ports: [
      [45, 81],
      [25, 94],
    ],
    airports: [],
    plazas: {
      0: [16, 3],
      11: [16, 15],
      17: [20, 23],
      35: [10, 33],
      49: [8, 17],
      72: [12, 21],
    },
    sites: {
      5: 'shop',
      23: 'magic',
      31: 'shop',
      40: 'bank',
      53: 'magic',
      58: 'shop',
      59: 'arcade',
      66: 'bank',
      78: 'hospital',
      90: 'jail',
    },
  },
  gba: {
    name: '铃铛海湾',
    start: 23,
    starts: [23, 40, 58, 94],
    frame: [330, 274, 10.8, 1.68],
    roads: [
      [11, -8, 'ENNEENNEENEEESEESESESESESSEESSESWSSSWSWWWWNNNNNNENNWWSWWWSWSWWWNWNWNWN'],
      [15, -5, 'ESESESEESEESE'],
      [22, -7, 'SESSESWSSWWWWWNWNWNNENNEENEESE'],
      [22, -7, 'SWSWSWSWS'],
    ],
    districts: {
      0: '湛江',
      7: '江门',
      13: '佛山',
      19: '广州',
      26: '东莞',
      32: '深圳',
      40: '香港',
      47: '南沙',
      52: '中山',
      58: '珠海',
      63: '澳门',
      66: '湛江',
      70: '港珠澳桥',
      81: '海口',
      86: '文昌',
      90: '博鳌',
      94: '三亚',
      100: '东方',
      107: '海口',
      111: '五指山',
    },
    ports: [[67, 108]],
    airports: [42, 87],
    plazas: {
      18: [10, 3],
      29: [23, 4],
      35: [28, 9],
      56: [11, 12],
      62: [10, 17],
      94: [20, 39],
      102: [13, 34],
      114: [18, 33],
    },
    sites: {
      0: 'hospital',
      6: 'shop',
      12: 'magic',
      23: 'bank',
      38: 'jail',
      45: 'shop',
      50: 'bank',
      75: 'magic',
      81: 'bank',
      85: 'shop',
    },
  },
  china: {
    name: '喵星都市',
    start: 11,
    starts: [11, 18, 30, 122],
    frame: [680, 328, 14.8, 1.76],
    roads: [
      [
        22,
        16,
        'SSWWWWNWWNWSSSSSSSWSWWSWWSWWWWWNWNWWNNWNWNWNNNNNNWNNNENNNENENENEEEEESSESESSEESESESEEESEEEEESES',
      ],
      [22, 9, 'WWSWWSSWWSSWSWSSSWS'],
      [14, 2, 'SSWSSSWSWSWSSESESEESEESEESEESE'],
      [17, 5, 'SWSSWSWNNW'],
    ],
    districts: {
      0: '哈尔滨',
      4: '沈阳',
      8: '北京',
      12: '天津',
      14: '青岛',
      17: '上海',
      21: '杭州',
      25: '福州',
      28: '深圳',
      30: '广州',
      35: '桂林',
      41: '昆明',
      47: '拉萨',
      54: '喀什',
      58: '乌鲁木齐',
      65: '敦煌',
      72: '兰州',
      76: '包头',
      81: '呼和浩特',
      88: '长春',
      94: '石家庄',
      97: '郑州',
      101: '武汉',
      106: '长沙',
      110: '广州',
      112: '兰州',
      116: '西安',
      120: '成都',
      125: '重庆',
      130: '武汉',
      134: '南京',
      139: '太原',
      143: '西安',
    },
    ports: [
      [15, 20],
      [20, 29],
    ],
    airports: [11, 18, 122, 30],
    plazas: {
      10: [33, 10],
      22: [34, 25],
      40: [21, 30],
      60: [10, 17],
      84: [27, 8],
      97: [27, 16],
      126: [24, 27],
      135: [32, 19],
      144: [25, 20],
    },
    sites: {
      0: 'jail',
      6: 'shop',
      26: 'shop',
      34: 'bank',
      46: 'magic',
      53: 'shop',
      64: 'hospital',
      70: 'bank',
      77: 'shop',
      90: 'magic',
      103: 'bank',
      108: 'shop',
      115: 'magic',
    },
  },
};

// On the projected lattice a 2×2 block has four cell centres around an odd-parity vertex.
// The entrance shares an edge with one cell. The other three never become movement nodes.
function plazaAt(t, [x, y], occupied) {
  const cells = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
  const gate = cells.find((c) => Math.abs(c.x - t.x) === 1 && Math.abs(c.y - t.y) === 1);
  if (!gate) throw Error('Disconnected plaza at ' + t.id);
  for (const c of cells) {
    const key = c.x + ',' + c.y;
    if (occupied.has(key)) throw Error('Overlapping plaza cell ' + key);
    occupied.add(key);
  }
  return { x, y, cells, gate };
}

function compile(id, plan) {
  const nodes = new Map();
  const [w, h, k, r] = plan.frame;
  const delta = { S: [1, 1], E: [1, -1], W: [-1, 1], N: [-1, -1] };
  for (const [u, v, trail] of plan.roads) {
    let x = u + v,
      y = u - v,
      prev;
    for (const dir of [''].concat([...trail])) {
      if (dir) {
        x += delta[dir][0];
        y += delta[dir][1];
      }
      const key = x + ',' + y;
      if (!nodes.has(key)) nodes.set(key, { id: nodes.size, x, y, links: [], travel: [] });
      const tile = nodes.get(key);
      if (prev && !tile.links.includes(prev.id)) {
        tile.links.push(prev.id);
        prev.links.push(tile.id);
      }
      prev = tile;
    }
  }
  const tiles = [...nodes.values()];
  const occupied = new Set(nodes.keys());
  const offsets = new Map();
  const stations = { airport: 0, port: 0 };
  let city;
  const bonus = ['chance', 'news', 'chest', 'fate', 'arcade'];
  for (const t of tiles) {
    const i = t.id;
    city = plan.districts[i] || city;
    t.city = city;
    t.kind = plan.sites[i] || (i % 5 === 4 ? bonus[Math.floor(i / 5) % bonus.length] : 'land');
    t.base = 1600 + ((i * 7) % 9) * 200;
    if (['上海', '北京', '台北', '香港'].includes(city)) t.base += 800;
    if (plan.plazas[i]) {
      t.kind = 'estate';
      t.plaza = plazaAt(t, plan.plazas[i], occupied);
      t.base *= 2;
    }
    if (t.kind === 'land') t.base += 400;
    if (plan.airports.includes(i)) {
      t.kind = 'airport';
      t.travel = plan.airports.filter((n) => n !== i);
    }
    for (const pair of plan.ports)
      if (pair.includes(i)) {
        t.kind = 'port';
        t.travel.push(pair.find((n) => n !== i));
      }
    // Redistribute only repeated supply and event sites, keeping every property and road ID.
    if (i === 44) t.kind = 'lottery';
    if (t.kind === 'arcade') t.game = ({24:'dig', 49:'catch', 59:'catch', 74:'balloons', 99:'dig', 124:'catch'})[i];
    if (i === 39) t.kind = 'gift';
    if (i === 89) t.kind = 'card';
    const points = ({ taiwan: [54, 64, 84], gba: [54, 64, 84], china: [54, 114, 139] })[id].indexOf(i);
    if (points >= 0) {
      t.kind = 'points';
      t.points = [10, 30, 50][points];
    }
    if (t.travel.length) t.station = ++stations[t.kind];
    if (isProperty(t)) {
      t.district = Object.keys(landmarks[id]).indexOf(city) + 1;
      const offset = offsets.get(city) || 0;
      t.landmark = landmarks[id][city].split(' ')[offset];
      offsets.set(city, offset + 1);
    }
  }
  return {
    id,
    name: plan.name,
    tiles,
    start: plan.start,
    starts: plan.starts || [plan.start],
    width: w / k,
    height: (h * r) / k,
  };
}
export const sites = {
  land: '地皮',
  estate: '商业空地',
  plot: '已购未建',
  mall: '购物中心',
  lab: '研究所',
  park: '大公园',
  gas: '加油站',
  hotel: '大旅馆',
  shop: '道具屋',
  bank: '银行',
  port: '渡口',
  airport: '机场',
  magic: '魔法屋',
  hospital: '医院',
  jail: '监狱',
  chance: '机会',
  fate: '命运',
  chest: '宝箱', gift: '礼物盒', points: '点券格', card: '卡片格',
  news: '新闻',
  arcade: '游乐厅', lottery: '彩票屋',
};
export const buildings = ['空地', '平房', '洋房', '公寓', '商厦', '摩天楼'];
export const shops = ['hotel', 'lab', 'park', 'mall', 'gas'];
export const fixedLevel = (kind) => kind === 'park' || kind === 'gas';
export const isProperty = (t) => t.kind === 'land' || t.kind === 'estate';
export const board = (s) => maps[s.map].tiles;
export const here = (s) => board(s)[s.players[s.turn].pos];
export const previous = (tile) => tile.links.includes(tile.id - 1) ? tile.id - 1 : tile.links.at(-1);
export const choices = (s, p = s.players[s.turn]) => {
  const tile = board(s)[p.pos];
  const links = tile.links;
  if (p.reverse && links.includes(p.prev)) return [p.prev];
  if (p.prev === -1 && links.length > 2) {
    const back = previous(tile);
    return [...links.filter((i) => i !== back), back];
  }
  return links.filter((i) => i !== p.prev);
};

export const maps = Object.fromEntries(Object.entries(plans).map(([id, p]) => [id, compile(id, p)]));

export const place = (t) => isProperty(t) ? t.landmark : sites[t.kind];
export const tileLabel = (t) => t.station ? t.station + '号' + place(t) : t.points ? t.points + '点券' : place(t);
export const opening = '喵星都市之旅开始了，先用卡或掷骰子';
export const gridPoint = ({ x, y }) => [(x + y) / 2, (y - x) / 2];

// The strip and board highlight the same continuous example path. The player
// can still select any legal exit when they actually reach a junction.
export function routeGuide(s, limit = 6) {
  const result = [];
  let cursor = s.players[s.turn];
  for (let step = 1; step <= limit; step++) {
    const exits = choices(s, cursor);
    const to = exits[0];
    if (to == null) break;
    result.push({ from: cursor.pos, to, step, fork: exits.length > 1 });
    if (s.traps[to] === '路障') break;
    cursor = { prev: cursor.pos, pos: to };
  }
  return result;
}
