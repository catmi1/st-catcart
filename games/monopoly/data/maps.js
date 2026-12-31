const query = new URL(import.meta.url).search;
const { landmarks } = await import(new URL(`./landmarks.js${query}`, import.meta.url).href);
// 定稿折线投影到斜轴网格。S/E/W/N 依次为右下、右上、左下、左上。
// 相交街道共用同一编号，隔海交通单列，绝不靠屏幕距离猜邻居。
const plans = {
  taiwan: {
    name: '宝岛环游',
    start: 0,
    starts: [0, 16, 33, 48],
    frame: [330, 274, 11.6, 1.76],
    roads: [
      [11, 6, 'SWSSWSWSWSWSWWSSWWSWSWWSWWSWWSWNNENNENENENENNEENNEENENENEEENEESE'],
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
    sites: {
      0: 'mall',
      5: 'shop',
      11: 'park',
      17: 'lab',
      23: 'magic',
      31: 'shop',
      35: 'hotel',
      40: 'bank',
      49: 'mall',
      53: 'magic',
      58: 'shop',
      66: 'bank',
      72: 'park',
      78: 'hospital',
      90: 'jail',
    },
  },
  gba: {
    name: '粤港澳琼',
    start: 23,
    starts: [23, 40, 58, 94],
    frame: [330, 274, 10.8, 1.68],
    roads: [
      [11, -8, 'ENNEENNEENEEESEESESESESESSEESSESWSSSWSWWWWNNNNNNENNWWSWWWSWWWSWNWNWNWN'],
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
    sites: {
      0: 'hospital',
      6: 'shop',
      12: 'magic',
      18: 'hotel',
      23: 'bank',
      29: 'lab',
      35: 'mall',
      38: 'jail',
      45: 'shop',
      50: 'bank',
      56: 'park',
      62: 'hotel',
      75: 'magic',
      81: 'bank',
      85: 'shop',
      94: 'mall',
      102: 'park',
      114: 'lab',
    },
  },
  china: {
    name: '华夏神州',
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
      [14, 2, 'SSWSSSWSWSWSSESESEESEESESEEESE'],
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
    sites: {
      0: 'jail',
      6: 'shop',
      10: 'mall',
      22: 'lab',
      26: 'shop',
      34: 'bank',
      40: 'park',
      46: 'magic',
      53: 'shop',
      60: 'hotel',
      64: 'hospital',
      70: 'bank',
      77: 'shop',
      84: 'park',
      90: 'magic',
      97: 'hotel',
      103: 'bank',
      108: 'shop',
      115: 'magic',
      126: 'lab',
      135: 'mall',
      144: 'hotel',
    },
  },
};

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
  const offsets = new Map();
  let city;
  const bonus = ['chance', 'news', 'chest', 'fate'];
  for (const t of tiles) {
    const i = t.id;
    city = plan.districts[i] || city;
    t.city = city;
    t.kind = plan.sites[i] || (i % 5 === 4 ? bonus[Math.floor(i / 5) % 4] : 'land');
    t.base = 1600 + ((i * 7) % 9) * 200;
    if (['上海', '北京', '台北', '香港'].includes(city)) t.base += 800;
    if (['hotel', 'lab', 'park', 'mall'].includes(t.kind)) t.base *= 2;
    if (plan.airports.includes(i)) {
      t.kind = 'airport';
      t.travel = plan.airports.filter((n) => n !== i);
    }
    for (const pair of plan.ports)
      if (pair.includes(i)) {
        t.kind = 'port';
        t.travel.push(pair.find((n) => n !== i));
      }
    if (isProperty(t)) {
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
  mall: '购物中心',
  lab: '研究所',
  park: '公园',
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
  chest: '宝箱',
  news: '新闻',
};
export const buildings = ['空地', '平房', '洋房', '公寓', '商厦', '摩天楼'];
export const shops = ['hotel', 'lab', 'park', 'mall'];
export const isProperty = (t) => t.kind === 'land' || shops.includes(t.kind);
export const board = (s) => maps[s.map].tiles;
export const here = (s) => board(s)[s.players[s.turn].pos];
export const choices = (s, p = s.players[s.turn]) => {
  const links = board(s)[p.pos].links;
  return p.reverse && links.includes(p.prev) ? [p.prev] : links.filter((i) => i !== p.prev);
};

export const maps = Object.fromEntries(Object.entries(plans).map(([id, p]) => [id, compile(id, p)]));

export const place = (t) => t.landmark || sites[t.kind];

// Follow actual forward links at every fork, without consuming RNG or altering a save.
export function routeGuide(s, limit = 6) {
  const result = [],
    seen = new Set();
  function visit(p, step) {
    if (step > limit) return;
    for (const id of choices(s, p)) {
      const key = [p.pos, id, step].join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ from: p.pos, to: id, step });
      if (!s.traps[id]) visit({ pos: id, prev: p.pos }, step + 1);
    }
  }
  visit(s.players[s.turn], 1);
  return result;
}
