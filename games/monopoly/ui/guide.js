const query = new URL(import.meta.url).search;
const { key } = await import(new URL(`./hud.js${query}`, import.meta.url).href);
const { glyph, portrait } = await import(new URL(`./icons.js${query}`, import.meta.url).href);
const { categories, cardLabel } = await import(new URL(`./shop.js${query}`, import.meta.url).href);
const { cards, gods, roles, badGod, resale, research, vouchers } = await import(
  new URL(`../data/catalog.js${query}`, import.meta.url).href
);
const { buildings, shops, sites } = await import(new URL(`../data/maps.js${query}`, import.meta.url).href);
const { hires } = await import(new URL(`../engine/roamers.js${query}`, import.meta.url).href);
const { rentRates, hotelRates, mallRates, mallPrices, mallQuote } = await import(new URL(`../engine/economy.js${query}`, import.meta.url).href);

const heading = (title, caption) =>
  `<div class="mp-chapter"><strong>${title}</strong><span>${caption}</span></div>`;
const grid = (rows, render, style = '') =>
  `<div class="mp-plates ${style}">${rows.map((item, i) => `<div>${render(item, i)}</div>`).join('')}</div>`;
const badge = (path) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
function quick() {
  const steps = [
    [categories.走位.遥控骰子, '掷骰走步', '金边亮起就轮到你。预警沿首条路线显示，遇障即止。岔路可另选方向。'],
    [categories.地产.购地卡, '买地连片', '停到空地就能买，再来能盖楼。同商圈自家住宅一起收租，不必相邻。'],
    [categories.资本.红卡, '炒股用卡', '看走势低买高卖，记得留钱交租。掷骰前可连续用多张卡，试试遥控骰子。'],
  ];
  const modes = [
    ['破产制', '默认不限天数，逼破产对手获胜'],
    ['限时赛', '到期比总资产'],
    ['资产赛', '达到开局资金的 2 倍或 3 倍获胜'],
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
    heading('随手查 · 基础与物价', '每天每人走一回合') +
    grid(
      [
        ['土地期限', '默认不限。可选 30 或 60 天，加盖不续期。到期保留建筑，解除产权，点地块查剩余天数。'],
        ['初始载具', '全员默认步行，也可一起骑机车或开汽车。机车可选 1 到 2 颗，汽车可选 1 到 3 颗，爆炸毁车。'],
        ['看棋盘', '单指拖动，双指缩放。点概览看全图，点跟人回到当前玩家。'],
        ['算家底', '现金、存款、持股、原始地价和现有各层建设成本相加，再减旧抵押款和欠款。点资产看明细。'],
        ['缺现金', '交费先用现金再扣存款，不足即破产。股票变现加入乐透，建筑保留。旧抵押地可赎回。'],
        ['记日子', `开局 ${vouchers.opening} 点券。赠机器娃娃、路障、地雷、定时炸弹、遥控骰子和机器工人各一件，资金一半存入银行。按平年日历走，2 月 28 天。月末无贷款者领存款利息 10%，月初补货、补宝箱和礼物。`],
        ['物价', '每天用在场玩家平均资产除以开局资金，舍去小数，最低 1 倍，只涨不跌。租金、住宿、购物、油费和交通费跟着上涨。'],
        ['遇见乞丐', '破产的玩家留在棋盘上。经过时施舍 100 乘物价，现金不足免付，乞丐随后换地方。'],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    ) +
    heading('股市与企业', '12 支股票 · 每月 15 日分红') +
    grid(
      [
        ['看行情', '12 股用存款买卖，可输入整数或选最大。停在企业格可用现金认购，每次最多 1000 股。两种买法共用流通与本回合限额，卖出不返额度。涨停禁买，跌停禁卖。'],
        ['股东分红', '每月 15 日按各自占玩家总持股的比例分摊经营盈亏，逐股舍去零头后合计。赚了进存款，亏了先扣现金再扣存款，不够就破产。'],
        ['红黑卡', '掷骰前用。按昨收立刻涨停或跌停，含当天共 3 个交易日。同色重计，异色抵消并恢复当天原行情。周日、临时休市、停牌不能出卡或交易。'],
        ['股市新闻', '临时休市跳过下一个非周日。停牌跳过个股下次开盘。全市或单股涨跌停在下一次开盘生效，同股以后报为准。新闻定价日不能出卡，原卡暂停，之后续算。'],
        ['企业账本', '建设、交通、保费计入企业。加油站和购物中心给企业一成，地主留九成。企业每收 100 元分 1 元给银行。道具屋买卖按券记账，银行支付存息，保险承担理赔。单股利好赚 1500，利空亏 1500。'],
        ['董事长', '持股最多者当选，并列保留原董事长。股市点股票看特权。建设董事长掷骰前选纸箱地产可指定一处半价加盖，百货每月 15 日赠卡。'],
        ['金融与出行', '银行董事长停留时多借 10000。银行和医院可花 500 投保，下次住院赔 2000，保险董事长免保费。航空免机票，航运免船票，石油免油费，汽车购车半价，科技给研究所半价升级。'],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    ) +
    heading('银行、交易与乐透', '周转与博弈') +
    grid(
      [
        ['交易公告栏', '掷骰前点资产或更多。可用现金买卖，也能互换并补差价。抵押或查封的地、休市或涨跌停的股票不能交易。电脑有时也会主动报价。'],
        ['乐透彩票', '停在彩票屋花 1000 现金选 1 到 36 号，每次一张，售出不重选。15 日独得奖池，空奖保留号码和奖金，破产释放号码。奖池从 5000 起，累加票款、罚款、修缮损失和破产持股清算款。'],
        ['银行贷款', '停在银行可借总资产减欠款的余额，直接入存款。90 天免息，周日或月结日顺延。追加不延期，分次还款先扣存款。旧贷款按原欠款和日期结清。'],
        ['地产拍卖', '破产时超过 3 块地就随机拍 3 块，估值六折起。住院、坐牢、住宿、冬眠和梦游不能出价。跳过只放弃当前地，流拍保留建筑。'],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    ) +
    heading('背包、商店与游乐厅', '点券与道具') +
    grid(
      [
        ['游乐厅', '每格固定一款，点格可预览。每次免费玩一次，放弃无奖励，电脑得 50 到 69 券。'],
        ['企鹅挖宝', '记住宝石 3 秒，翻面后挖宝，收手带走点券。挖完自动领，碰到炸弹全失。'],
        ['喜从天降', '12 秒内拖动篮子或点左右，金币 5 券、金锭 10 券，接到炸弹立刻带走已得点券。'],
        ['七彩气球', '12 秒内点数字得分。特殊球让总分翻倍、减半，改变飞行速度或增加 2 秒。每 2 分换 1 券。'],
        ['背包', '卡片最多 15 张，满时自选弃一张。道具每种最多 9 件。被动卡遇事询问，不用提前打开。'],
        ['道具屋', '每次随机陈列 6 到 15 张卡和有库存的普通道具，每格限购一次，每月补货。卖出按标价九折取整。'],
        ['研究所回收', research.map((c) => c + ' ' + resale(c) + ' 券').join('、')],
      ],
      ([title, tip]) => `<b>${title}</b><p>${tip}</p>`
    )
  );
}
export function mallRange(s, level, lot = null, visitor = null) {
  const prices = lot ? mallQuote(s, { ...lot, level }, visitor) : mallPrices(s, level);
  if (prices[0] === prices.at(-1)) return String(prices[0]);
  return prices[0].toLocaleString('en-US') + '～' + prices.at(-1).toLocaleString('en-US');
}
export function effect(kind, level, s = { day: 1 }, lot = null) {
  return {
    hotel: '转盘入住 1 到 4 天，每天基础费 ' + hotelRates[level - 1],
    lab: '免租，可研发' + research.slice(0, level).join('、'),
    park: '固定 1 级，免费通行',
    gas: '固定 1 级，仅落点收费。机车 500、汽车 1,000 乘掷骰总步数和物价。步行、传送和原地停留免费',
    mall: '转盘消费 1 到 6 倍，金额 ' + mallRange(s, level, lot),
  }[kind];
}
// The board inspector and the handbook describe the very same actions.
export const facilities = {
  bank: '路过可输入金额存取款，停留银行才可贷款或分次还款。借款未还时暂停存款利息，其他人每月末领 10%。',
  shop: '用点券买卡或道具，也能卖出换券。',
  magic: '免费抽取一组在场玩家，再选一项魔法。所有符合条件的人一起生效，住院、入狱和连抽命运的处罚可用免罪卡或嫁祸卡。十二项魔法包括九折变卖卡片或道具、就地加盖、转向和拍卖脚下地产。',
  hospital: '正常到访不会住院。30 券帮他人出院，300 券雇流氓或间谍。恶神可用送神卡或嫁祸卡处理。',
  jail: '正常到访不会入狱。30 券帮他人出狱，300 券保释小偷或强盗。入狱可用免罪卡。住院、坐牢、住宿、冬眠、梦游互斥。出院出狱时会触发门口的物件和神明。',
  news: '可能挤兑、停贷、拍卖地产、减刑或延长住院。神明会改变事件奖惩，部分罚款进入乐透奖池。',
  chance: '停下可能获得现金、点券、卡片、机车或免费加盖等奖励。',
  fate: '停下可能收到汇款、遇到神明，也可能受伤住院或入狱。',
  chest: '领取 500 点券，每月初补充。',
  gift: '随机领一件普通道具，每月初补充。',
  points: '每次停下都能领取格上标明的 10、30 或 50 点券。',
  card: '每次停下抽一张普通卡，满 15 张时自选弃一张。',
  arcade: '每格固定企鹅挖宝、喜从天降或七彩气球，按成绩发点券。',
  lottery: '花 1000 现金选 1 至 36 号，每次限一张。每月 15 日开奖，无人中奖时号码和奖池一起滚存。',
  airport: '路过或停下都能花 800 乘物价飞往其他机场，抵达后继续走剩余步数。',
  port: '按固定航道直达对岸，猫爪群岛免费，其他地图 300 乘物价。到岸继续走剩余步数。',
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
    `<div class="mp-estate-intro">${glyph('chain', 0)}<p>同商圈自家与盟友住宅合收，按各自租金分账。连锁店固定 1 级，收 2,000 乘全图自家和盟友营业店数，按店数分账。查封、抵押或地主停收租的地不计。租金乘物价，直接进存款。</p></div>` +
    heading('4 格大地块 · 大型商业空地', '购地后再来五选一') +
    `<div class="mp-estate-intro">${glyph('estate')}<p>先买产权，再到付费建造，以后可加盖至 5 级，公园与加油站除外。改建卡可改建未抵押的已建设施。</p></div>` +
    grid(
      shops,
      (kind) => `${glyph(kind)}<div><b>${sites[kind]}</b><p>${effect(kind, 1)}</p></div>`,
      'mp-sites'
    ) +
    `<div class="mp-note">旅馆每天费率 ${hotelRates.join('、')}。购物中心基础费率 ${mallRates.join('、')}。均乘物价，受神明影响。入住期间停收租，大财神免住免付，免费卡只免付。</div>` +
    `<div class="mp-note">研究所逐级解锁${research.join('、')}。地主停在自家研究所可任选已解锁项目，5 个自身回合后入包。重选重计，降至所需等级以下、改建或易主时中断。</div>` +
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
    小衰神: categories.走位.停留卡, 死神: 地产.恶魔卡,
    恶魔: 地产.怪兽卡,
  };
  return (
    [false, true]
      .map(
        (bad) =>
          heading(
            bad ? '六位恶神' : '六位善神',
            bad ? '用送神卡送走，或用嫁祸卡转给对手' : '路过就附身，持续 7 天'
          ) +
          grid(
            Object.keys(gods).filter((god) => badGod(god) === bad),
            (god) => `<b>${badge(emblems[god])}${god}<i>${god === '死神' ? '13天 · 恶' : bad ? '恶' : '善'}</i></b><p>${gods[god]}</p>`,
            bad ? 'mp-gods mp-evil' : 'mp-gods'
          )
      )
      .join('') +
    '<div class="mp-note">财神、福神、穷神、衰神各自大小轮换，天使与恶魔、土地公与恶犬轮换。每组同时只出现一位，新神覆盖旧神。普通神明 7 天，极凶命运或在更多里投降会召来死神。</div>' +
    heading('四大恶人与恶犬', '每种恶人全场各一名') +
    grid(Object.values(hires), (h) => `<b>${h.kind} · ${h.fee} 券</b><p>${h.effect}</p>`) +
    '<div class="mp-note">恶人出门先走一步，每天走 1 到 3 步，行动 8 天。除小偷外得手即退。可用乌龟、停留、转向、陷害、冬眠卡或传送机干预，也能发射飞弹。</div>' +
    '<div class="mp-note">恶犬每天走 1 到 2 步，最多 10 天。步行被咬住院 3 天，机车、汽车和工程车会把它撞飞。恶人遇犬退场。</div>'
  );
}
function handbook(ui) {
  return (
    heading('30 种卡片 · 13 种道具', '卡片 15 张，道具每种 9 件') +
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
    `<div class="mp-tabs mp-seg">${tabs}</div>` + filters,
    `guide-${ui.guideTab}-${ui.guideShelf}`
  );
}
