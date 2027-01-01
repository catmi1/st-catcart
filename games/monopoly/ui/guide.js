const query = new URL(import.meta.url).search;
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { art } = await import(new URL(`./art.js${query}`, import.meta.url).href);
const { figurine } = await import(new URL(`./pawns.js${query}`, import.meta.url).href);
const { categories, stock, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { cards, gods, roles, badGod } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { buildings, shops, sites } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { hires } = await import(new URL(`../engine/roamers.js${query}`, import.meta.url).href);
const { rentRates, benefits } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);

const heading = (title, caption) =>
  `<div class="mp-chapter"><strong>${title}</strong><span>${caption}</span></div>`;
const grid = (rows, render, style = '') =>
  `<div class="mp-plates ${style}">${rows.map((item, i) => `<div>${render(item, i)}</div>`).join('')}</div>`;
const badge = (path) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
function quick() {
  const steps = [
    [categories.走位.遥控骰子, '掷骰走步', '金边亮起就轮到你。按金色数字看落点，遇到岔路点箭头选方向。'],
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
    heading('四个席位', '你与电脑对手属性完全公平') +
    grid(
      roles,
      ([name], i) =>
        `<svg viewBox="-20 -46 40 56" style="--mp-color:var(--spa-seat-${i})" aria-hidden="true">${figurine({ id: i, role: i })}</svg><b>${name}</b>`,
      'mp-cast'
    ) +
    heading('随手查', '每天每人走一回合') +
    grid(
      [
        ['土地期限', '默认不限。可选 30 或 60 天，每次加盖再续一期。到期连同建筑一起收回，点地块查剩余天数。'],
        ['初始载具', '全员默认步行，也可一起骑机车或开汽车。前三回合分别掷两颗或三颗骰子。'],
        ['看棋盘', '周边 18 格环形展示，点概览看全图总览；点头像找人，点跟人回到当前玩家。'],
        ['算家底', '现金、存款、持股和地产市值相加，再减抵押款和贷款本息。点资产看明细。'],
        ['缺现金', '先取存款，再卖股、抵押、卖地。强制卖股不受休市或跌停限制。抵押、冬眠、住院或入狱时停租。'],
        ['记日子', '每 5 天物价涨 5 点，每 30 天银行月结发一成利息与宝箱。'],
        ['看行情', '买卖用存款，周日休市。涨停禁买，跌停禁卖。红黑卡互相抵消。'],
        ['股东分红', '持股最多者任董事长。每月 15 日按持股市值的 5% 发到存款。'],
        ['乐透彩票', '更多里选 1 到 30 号，每注 500 现金，每期最多 3 注。每月 15 日开奖，保底 5,000 加票款，空奖滚存。'],
        ['银行贷款', '可借 1 万或 2 万，最多总资产一半。限一笔，30 天还本加一成利息，可提前还清。'],
        ['地产拍卖', '违约或破产时拍卖最贵的地。市价六折起，现金轮流竞价，放弃即退出，流拍由银行按底价收回。'],
        ['路边游戏亭', '停下后可选猜大小、接金币或射气球。随时能换游戏，跳过不领券。'],
        ['买卡片', `道具屋有 ${Object.keys(cards).length} 张卡，用点券换。手里最多放 8 张，满手时赠卡折成点券。`],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    )
  );
}
export function model(kind, seat, chain = false) {
  const tone = seat == null ? '' : ` style="--mp-color:var(--spa-seat-${seat})"`;
  return `<svg class="mp-model" viewBox="-31 -47 62 67"${tone} aria-hidden="true"><path d="M-29 0 0 15 29 0V4L0 19-29 4Z" fill="var(--mp-right)"/><path d="M-29 0 0-15 29 0 0 15Z" fill="var(--mp-top)" stroke="var(--mp-copper)"/>${art[kind]}${chain ? art.chainMark : ''}</svg>`;
}
export function effect(kind, level) {
  const b = benefits(level);
  return {
    hotel: '住客休息 ' + b.stay + ' 天' + (b.hotelPoints ? '，店主得 ' + b.hotelPoints + ' 券' : ''),
    lab: '免过路费 · 每 ' + b.labDays + ' 天送 1 张卡' + (b.labPoints ? '和 ' + b.labPoints + ' 券' : ''),
    park: '免过路费 · 固定 1 级，每天送 ' + b.parkPoints + ' 点券',
    gas: '固定 1 级，步行免费，车辆每步 600，至少 1,200',
    mall: '连片加成 ×' + b.mallFactor,
  }[kind];
}
function architecture() {
  const facilities = {
    bank: '存取款，每 30 天收一成利息和宝箱',
    arcade: '猜大小三轮全中得 80 点券，接金币和射气球各玩 12 秒，最多得 85 点券',
    shop: '用点券买卡，最多带 8 张',
    airport: '花 800 飞往另一座机场',
    port: '坐船换区，换乘后接着走',
    magic: '花 25 点券请神、抽卡或让对手慢行',
    hospital: '住院时不能走动或收租。到访可驱邪或雇流氓、间谍',
    jail: '入狱时停租，花 1,200 可保释自己。到访可保释小偷或强盗',
  };
  const houseSeats = [0, 1, 0, 2, 3, 0];
  return (
    heading('1 格小地块 · 普通住宅 Lv.0~Lv.5', '租金按地价算，屋顶随房主阵营色变化') +
    grid(
      buildings,
      (name, i) => `${model('land' + i, houseSeats[i])}<b>Lv.${i} ${name}</b><p>租金 ${rentRates[i]}%</p>`,
      'mp-thirds mp-houses'
    ) +
    heading('商业连锁店', '首层二选一') +
    `<div class="mp-estate-intro">${model('land1', 0, true)}<p>住宅每相邻一块同商圈自家地加租 20%。连锁店改按全图同业主门店数，每多一家加租 35%，最多算 5 家。自家有房可用改建卡保级互换。</p></div>` +
    heading('4 格大地块 · 大型商业空地', '买下五选一') +
    `<div class="mp-estate-intro">${model('estate')}<p>停在入口买地建楼。车辆经过或停在加油站，按当回合总步数付油费。改建卡可改建任意未抵押商业广场。</p></div>` +
    grid(
      shops,
      (kind) => `${model(kind)}<div><b>${sites[kind]}</b><p>${effect(kind, 1)}</p></div>`,
      'mp-sites'
    ) +
    heading('关键功能格', '正常路过医院和监狱不会被扣留') +
    grid(
      Object.keys(facilities),
      (kind) => `${model(kind)}<div><b>${sites[kind]}</b><p>${facilities[kind]}</p></div>`,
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
    '<div class="mp-note">恶人出门先走一步，每天走 1 到 3 步，最多 8 天。路过或停下相遇都会出手，完成一次就离开，雇主和盟友安全。小偷回到监狱也会离开。</div>' +
    '<div class="mp-note">土地公期满或每 10 天地图上没有野狗时可能出现野狗，最多 2 只。每天走 1 到 2 步，最多 10 天。咬伤任何人都会让其住院 2 天，免罪卡无效。恶人与野狗踩雷会消失，也能用机器娃娃或核子飞弹清除。</div>'
  );
}
function handbook(ui) {
  return (
    heading(`经典卡片 · ${Object.keys(cards).length} 张`, '满手时获赠的卡折成 10 点券') +
    grid(stock(1, ui.guideShelf), (c) => `${cardLabel(c)}<p>${cards[c][2]}</p>`, 'mp-card-book')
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
