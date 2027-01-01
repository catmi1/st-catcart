const query = new URL(import.meta.url).search;
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { glyph, portrait } = await import(new URL(`./icons.js${query}`, import.meta.url).href);
const { categories, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { cards, gods, roles, badGod, saleCards, research, vouchers } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { buildings, shops, sites } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { hires } = await import(new URL(`../engine/roamers.js${query}`, import.meta.url).href);
const { rentRates, hotelDays, mallPrices } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);

const heading = (title, caption) =>
  `<div class="mp-chapter"><strong>${title}</strong><span>${caption}</span></div>`;
const grid = (rows, render, style = '') =>
  `<div class="mp-plates ${style}">${rows.map((item, i) => `<div>${render(item, i)}</div>`).join('')}</div>`;
const badge = (path) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
function quick() {
  const steps = [
    [categories.走位.遥控骰子, '掷骰走步', '金边亮起就轮到你。看下方六步预警，遇到岔路点箭头选方向。'],
    [categories.地产.购地卡, '买地连片', '停到空地就能买，再来能盖楼。同商圈每连一块自家地，租金多收两成。'],
    [categories.资本.红卡, '炒股用卡', '看走势低买高卖，记得留钱交租。掷骰前可连续用多张卡，试试遥控骰子。'],
  ];
  const modes = [
    ['破产制', '默认不限天数，逼破产对手获胜'],
    ['限时赛', '到期比总资产'],
    ['资产赛', '最先达标获胜'],
  ];
  return (
    grid(
      steps,
      ([path, title, tip], i) =>
        `<i style="--mp-ink:var(--spa-seat-${i})">${badge(path)}</i><div><b><span>0${i + 1}</span> ${title}</b><p>${tip}</p></div>`,
      'mp-steps'
    ) +
    heading('三种赛制', '总资产相同，座次靠前者胜') +
    grid(modes, ([title, tip]) => `<b>${title}</b><p>${tip}</p>`, 'mp-thirds') +
    heading('四个席位', '开局配置') +
    grid(
      roles,
      ([name], i) =>
        `${portrait(i)}<b>${name}</b>`,
      'mp-cast'
    ) +
    heading('随手查', '每天每人走一回合') +
    grid(
      [
        ['土地期限', '默认不限。可选 30 或 60 天，每次加盖再续一期。到期连同建筑一起收回，点地块查剩余天数。'],
        ['初始载具', '全员默认步行，也可一起骑机车或开汽车。前三回合分别掷两颗或三颗骰子。'],
        ['看棋盘', '单指拖动，双指缩放。点概览看全图，点跟人回到当前玩家。'],
        ['算家底', '现金、存款、持股和地产市值相加，再减抵押款和贷款本息。点资产看明细。'],
        ['缺现金', '先取存款，再卖股、抵押、卖地。强制卖股不受休市或跌停限制。抵押、冬眠、住院或入狱时停租。'],
        ['记日子', `开局 ${vouchers.opening} 点券。每 5 天物价涨 5 点，每 30 天发存款利息 10%、${vouchers.month} 点券和一张卡。`],
        ['看行情', '买卖用存款，周日休市。涨停禁买，跌停禁卖。红黑卡互相抵消。'],
        ['股东分红', '持股最多者任董事长。每月 15 日按持股市值的 5% 发到存款。'],
        ['乐透彩票', '更多里选 1 到 30 号，每注 500 现金，每期最多 3 注。每月 15 日开奖，保底 5,000 加票款，空奖滚存。'],
        ['银行贷款', '停在银行可借 1 万或 2 万，最多总资产一半。限一笔，30 天还本加一成利息，可提前还清。'],
        ['地产拍卖', '违约或破产时拍卖最贵的地。市价六折起，现金轮流竞价，放弃即退出，流拍由银行按底价收回。'],
        ['游乐厅', '停下免费玩猜大小、接金币或射气球。随时能换游戏，跳过不领券。'],
        ['买卡片', `道具屋有 ${saleCards.length} 张卡，用点券换。手里最多放 8 张，满手时赠卡折成点券。`],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    )
  );
}
export function mallRange(s, level) {
  const prices = mallPrices(s, level);
  return prices[0].toLocaleString('en-US') + '～' + prices.at(-1).toLocaleString('en-US');
}
export function effect(kind, level, s = { day: 1 }) {
  return {
    hotel: '收住宿费，住客休息 ' + hotelDays[level - 1] + ' 天',
    lab: '免租，地主到访得 ' + research[level - 1].join('或'),
    park: '固定 1 级，免租，同区相邻地产加租 10%',
    gas: '固定 1 级，步行免费，机车每步 300、汽车 600，随物价涨',
    mall: '随机消费 ' + mallRange(s, level),
  }[kind];
}
// The board inspector and the handbook describe the very same actions.
export const facilities = {
  bank: '路过只能存取款，停留银行才可贷款/还款。每 30 天发存款利息 10%。',
  shop: '停下后用点券买卡，手牌最多 8 张。',
  magic: '免费抽取一组在场玩家，再选一项魔法。所有符合条件的人一起生效，魔法导致的住院、坐牢不能用卡抵挡。',
  hospital: '正常到访不会住院。30 券帮他人出院，300 券雇流氓或间谍。恶神可用送神卡或嫁祸卡处理。',
  jail: '正常到访不会入狱。30 券帮他人出狱，300 券保释小偷或强盗。普通服刑可用免罪卡或花 1,200 保释自己。',
  news: '停下后播报新闻，可能影响股价，或给玩家发补贴、收取费用。',
  chance: '停下可能获得现金、点券、卡片、机车或免费加盖等奖励。',
  fate: '停下可能收到汇款、遇到神明，也可能受伤住院或入狱。',
  chest: '停下领取 60 点券和一张卡。手牌已满时，卡片换成 10 点券。',
  arcade: '免费游玩。猜大小三轮全中得 80 点券。接金币和射气球各玩 12 秒，最多得 85 点券。',
  airport: '路过或停下都能花 800 飞往其他机场，抵达后继续走剩余步数。',
  port: '按固定航道直达对岸，猫爪群岛免费，其他地图 300。到岸继续走剩余步数。',
};
function architecture() {
  const houseSeats = [0, 1, 0, 2, 3, 0];
  return (
    heading('1 格小地块 · 普通住宅 Lv.0~Lv.5', '顶部色条代表房主，圆点代表等级') +
    grid(
      buildings,
      (name, i) => `${glyph('land', houseSeats[i])}<b>Lv.${i} ${name}</b><p>租金 ${rentRates[i]}%</p>`,
      'mp-thirds mp-houses'
    ) +
    heading('商业连锁店', '先盖住宅再用改建卡') +
    `<div class="mp-estate-intro">${glyph('chain', 0)}<p>住宅每相邻一块同商圈自家地加租 20%。连锁店改按全图同业主门店数，每多一家加租 35%，不叠加商圈加成。改建后固定 1 级，不能加盖。</p></div>` +
    heading('4 格大地块 · 大型商业空地', '买下五选一') +
    `<div class="mp-estate-intro">${glyph('estate')}<p>停在入口买地建楼。车辆经过或停在加油站，按当回合总步数付油费。改建卡可改建任意未抵押商业广场。</p></div>` +
    grid(
      shops,
      (kind) => `${glyph(kind)}<div><b>${sites[kind]}</b><p>${effect(kind, 1)}</p></div>`,
      'mp-sites'
    ) +
    '<div class="mp-note">旅馆各级休息 1、2、2、3、4 天，免住宿费也要入住。研究所各级研发机器工人、传送卡、传送卡或机器娃娃、工程车、核子飞弹。购物中心消费随等级和物价上涨。</div>' +
    '<div class="mp-note">跨海交通沿用经典《大富翁 3》机场/渡口机制。</div>' +
    heading('关键功能格', '正常路过医院和监狱不会被扣留') +
    grid(
      Object.keys(facilities),
      (kind) => `${glyph(kind)}<div><b>${sites[kind]}</b><p>${facilities[kind]}</p></div>`,
      'mp-sites mp-facilities'
    )
  );
}
function pantheon() {
  const { 攻防, 地产, 资本 } = categories;
  const emblems = {
    大财神: 资本.均富卡,
    小财神: 资本.免费卡,
    大福神: 地产.改建卡,
    小福神: 攻防.抢夺卡,
    土地公: 地产.购地卡,
    天使: 攻防.请神卡,
    大穷神: 资本.查税卡,
    小穷神: 资本.黑卡,
    大衰神: 攻防.乌龟卡,
    恶魔: 地产.怪兽卡,
  };
  return (
    [false, true]
      .map(
        (bad) =>
          heading(
            bad ? '四位恶神' : '六位善神',
            bad ? '用送神卡送走，或用嫁祸卡转给对手' : '路过就附身，持续 7 天'
          ) +
          grid(
            Object.keys(gods).filter((god) => badGod(god) === bad),
            (god) => `<b>${badge(emblems[god])}${god}<i>${bad ? '恶' : '善'}</i></b><p>${gods[god]}</p>`,
            bad ? 'mp-gods mp-evil' : 'mp-gods'
          )
      )
      .join('') +
    '<div class="mp-note">每次只能有一位神明跟着你。遇到新神明，原来的就离开，附身天数从头算。</div>' +
    heading('四大恶人与野狗', '地图最多同时出现 4 个') +
    grid(Object.values(hires), (h) => `<b>${h.kind} · ${h.fee} 券</b><p>${h.effect}</p>`) +
    '<div class="mp-note">恶人出门先走一步，每天走 1 到 3 步，最多 8 天。间谍只在对手地产出手，强盗停在银行才劫存款。完成一次就离开，雇主和盟友安全。小偷回到监狱也会离开。</div>' +
    '<div class="mp-note">土地公期满或每 10 天地图上没有野狗时可能出现野狗，最多 2 只。每天走 1 到 2 步，最多 10 天。咬伤任何人都会让其住院 2 天，免罪卡无效。除了会清雷的小偷，其余恶人与野狗踩雷会消失，也能用机器娃娃或核子飞弹清除。</div>'
  );
}
function handbook(ui) {
  return (
    heading(`经典卡片 · ${Object.keys(cards).length} 张`, '满手时获赠的卡折成 10 点券') +
    grid(Object.keys(Object.values(categories)[ui.guideShelf - 1]), (c) => `${cardLabel(c)}<p>${cards[c][2]}</p>`, 'mp-card-book')
  );
}
export function guide(ui, section) {
  const tabs = ['速览', '建筑', '神明', '卡片']
    .map((label, i) => key('guideTab', label, i, i === ui.guideTab ? 'mp-gold' : ''))
    .join('');
  const filters =
    ui.guideTab === 3
      ? `<div class="mp-filters">${Object.keys(categories)
          .map((label, i) => key('guideShelf', label, i + 1, i + 1 === ui.guideShelf ? 'mp-gold' : ''))
          .join('')}</div>`
      : '';
  return section(
    '大富翁 · 玩法说明',
    [quick, architecture, pantheon, handbook][ui.guideTab](ui),
    key('close', ui.fresh ? '选择地图' : '知道了', '', 'mp-primary'),
    'mp-guidebook',
    `<div class="mp-tabs">${tabs}</div>` + filters,
    `guide-${ui.guideTab}-${ui.guideShelf}`
  );
}
