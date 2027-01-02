/**
 * 《猫窝物语》探险手册与路线事件引擎 (Pure ES Module, Deterministic PRNG)
 * - 固定种子 Mulberry32 伪随机，保证测试可复现与离线结算幂等
 * - 7 张地图 × 12 类结构化路线/分支事件 = 84 个事件模板（零 NPC 对白）
 * - 支持性格/证书/天赋/目标/策略/补给/耐久装备按触发扣耐久
 * - 实现 25/50/75/100% 里程碑、100% 隐藏花色蛋保底、9 宴席残页去重、前 3 次核心种苗保底
 */

const query = new URL(import.meta.url).search;
const dataMod = await import(new URL(`./data.js${query}`, import.meta.url).href);

const {
  EXPEDITION_MAPS,
  SHARDS,
  ITEMS,
  getPetDispatchMinStamina,
  canPetSwitchToTask,
  PET_COATS,
  FURNITURE,
} = dataMod;

/**
 * 统一汇总单次探险的所有收获（稀有发现 + 普通战利品），
 * 供庄园简报、探险页「最近归来」与探险手账共用，避免遗漏隐藏花色蛋/图纸/残页。
 */
export function summarizeExpeditionRewards(summary, { isHistorical = false } = {}) {
  const sm = summary && typeof summary === 'object' ? summary : {};
  const specials = [];

  if (sm.hiddenEggFound) {
    const coatName = PET_COATS?.[sm.hiddenEggFound]?.name || sm.hiddenEggFound;
    specials.push(isHistorical
      ? `已捡到新小宠蛋：${coatName}`
      : `捡到新小宠蛋：${coatName}（孵化 2h）`);
  }
  if (sm.blueprintFound) {
    const fur = Object.values(FURNITURE || {}).find((f) => f && f.blueprintId === sm.blueprintFound);
    specials.push(`获得家具图纸：${fur?.name || sm.blueprintFound}`);
  }
  if (Array.isArray(sm.shardsGained) && sm.shardsGained.length > 0) {
    for (const sId of sm.shardsGained) {
      specials.push(`获得宴席残页：${SHARDS?.[sId]?.name || sId}`);
    }
  }
  if (sm.permBonusUnlocked) {
    const mapDef = EXPEDITION_MAPS?.[sm.mapId];
    specials.push(`解锁满探索加成：${mapDef?.permBonus?.desc || '已激活'}`);
  }

  const lootItems = Object.entries(sm.loot && typeof sm.loot === 'object' ? sm.loot : {})
    .filter(([, qty]) => Number(qty) > 0)
    .map(([id, qty]) => `${ITEMS?.[id]?.name || id}×${Number(qty)}`);

  const allParts = [...specials, ...lootItems];
  const text = allParts.length > 0 ? `获得：${allParts.join('、')}` : '本次未拾得额外物品';
  return { specials, lootItems, allParts, text };
}

export const TEAM_EFFICIENCY_BY_SIZE = Object.freeze({
  1: 1.0,
  2: 1.35,
  3: 1.6,
});

export const EXPEDITION_GOALS = Object.freeze({
  gather: Object.freeze({ id: 'gather', name: '采集物资', desc: '普通物资产出 +30%，优先保留种苗' }),
  treasure: Object.freeze({ id: 'treasure', name: '寻宝收集', desc: '隐藏蛋、图纸与收藏权重提高' }),
  survey: Object.freeze({ id: 'survey', name: '路线调查', desc: '探索度额外 +5，优先检查未发现路段' }),
  balanced: Object.freeze({ id: 'balanced', name: '均衡巡游', desc: '物资 +10%，探索度额外 +2' }),
});

export const EXPEDITION_STRATEGIES = Object.freeze({
  safe: Object.freeze({ id: 'safe', name: '稳妥优先', desc: '尽量避免额外消耗与疲劳，收益稳定' }),
  profit: Object.freeze({ id: 'profit', name: '收益优先', desc: '若携带对应补给则积极进行额外采集' }),
  detour: Object.freeze({ id: 'detour', name: '探索岔路', desc: '优先消耗补给检查未发现路段与线索' }),
});

/** 确定性 Mulberry32 PRNG */
export function createSeededRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  let steps = 0;
  function next() {
    steps += 1;
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    int(min, max) {
      const lo = Math.ceil(min);
      const hi = Math.floor(max);
      if (hi <= lo) return lo;
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    chance(p) {
      return next() < p;
    },
    pick(arr) {
      if (!arr || arr.length === 0) return null;
      return arr[Math.floor(next() * arr.length)];
    },
    stepCount() {
      return steps;
    },
  };
}

/** 构造单张地图 12 个事件模板（共 7 × 12 = 84 个，纯事件/路线/发现，零人物对话） */
function buildMapEventTemplates() {
  const templates = [];

  function addMap(mapId, items) {
    for (const item of items) {
      templates.push(Object.freeze({ mapId, ...item }));
    }
  }

  // 1. 浅溪小径 (shallow_creek) · 12
  addMap('shallow_creek', [
    {
      id: 'sc_01', phase: 'early', node: '溪边草坡', title: '露水草丛',
      baseLog: '沿溪边草坡缓步前行，草叶间带着清晨水汽。',
      baseLoot: [{ id: 'forage', qty: 3 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '顺手捆扎起一片茂盛的嫩牧草。', bonusLoot: [{ id: 'forage', qty: 3 }] },
        { condition: { branch: 'farming', minCert: 1 }, tag: '农艺初级证', log: '辨认出连片可收割的细叶草丛。', bonusLoot: [{ id: 'forage', qty: 2 }, { id: 'wheat', qty: 1 }] },
      ],
    },
    {
      id: 'sc_02', phase: 'early', node: '溪边草坡', title: '枯木虫穴',
      baseLog: '草坡旁横着一段湿润枯木，树皮下有虫类活动痕迹。',
      baseLoot: [{ id: 'live_bug', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '仔细拨开湿土，挑出几只干净活跃的虫子装入竹筒。', bonusLoot: [{ id: 'live_bug', qty: 2 }] },
        { condition: { strategy: 'safe' }, tag: '稳妥路线', log: '只取外层枯木表层的活虫，保持队伍状态。', fatigueDelta: -2, bonusLoot: [{ id: 'live_bug', qty: 1 }] },
      ],
    },
    {
      id: 'sc_03', phase: 'early', node: '浅滩卵石', title: '浅滩水洼',
      baseLog: '退水后卵石间留下一串浅水洼，水面偶有细小涟漪。',
      baseLoot: [{ id: 'river_shrimp', qty: 1 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '展开捕鱼网贴底抄过水洼，额外兜起不少鲜活河产。', bonusLoot: [{ id: 'crucian', qty: 2 }, { id: 'river_shrimp', qty: 2 }] },
        { condition: { branch: 'husbandry', minCert: 1 }, tag: '牧渔初级证', log: '顺着水流方向在石隙下摸出几只田螺。', bonusLoot: [{ id: 'river_snail', qty: 2 }] },
      ],
    },
    {
      id: 'sc_04', phase: 'early', node: '浅滩卵石', title: '冲刷旧滩',
      baseLog: '水流退去后露出一片细沙滩，夹杂着碎贝壳与水草。',
      baseLoot: [{ id: 'seashell', qty: 2 }, { id: 'waterweed', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'careful' }, tag: '细心性格', log: '在细沙深处发现半枚品相完好的淡色贝壳与小颗粒珍珠。', bonusLoot: [{ id: 'pearl', qty: 1 }] },
        { condition: { talent: 'treasure_instinct' }, tag: '寻宝直觉', log: '顺着水线寻到一件冲上岸的塘底旧物。', bonusLoot: [{ id: 'pond_relic', qty: 1 }] },
      ],
    },
    {
      id: 'sc_05', phase: 'mid', node: '薄荷湿地', title: '清凉薄荷丛',
      baseLog: '湿地边缘散发着淡淡清凉草香，几株野生溪薄荷长在石块之间。',
      baseLoot: [{ id: 'creek_mint', qty: 2 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '用采药铲连根带土起出完整植株，保留了可繁育种苗。', bonusLoot: [{ id: 'creek_mint', qty: 2 }, { id: 'seed_creek_mint', qty: 1 }], exploreBonus: 2 },
        { condition: { talent: 'seed_keeper' }, tag: '留种能手', log: '摘下成熟饱满的薄荷果穗作为备用种苗。', bonusLoot: [{ id: 'seed_creek_mint', qty: 1 }] },
      ],
    },
    {
      id: 'sc_06', phase: 'mid', node: '薄荷湿地', title: '湿泥小径',
      baseLog: '连续水汽让湿地小径有些湿滑，行进速度放缓。',
      baseLoot: [{ id: 'waterweed', qty: 2 }], exploreGain: 2, fatigueCost: 7,
      branches: [
        { condition: { personality: 'steady' }, tag: '稳重性格', log: '踩着稳固的石面带路绕过泥泞，全队几乎没有消耗额外体力。', fatigueDelta: -4 },
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '在干燥高石上铺开软绒毯短暂歇脚恢复精力。', fatigueDelta: -5 },
      ],
    },
    {
      id: 'sc_07', phase: 'mid', node: '薄荷湿地', title: '野生野莓坡',
      baseLog: '湿地向阳坡长着一排低矮灌木，挂着零星野果。',
      baseLoot: [{ id: 'strawberry', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '沿着灌木丛深处找到更多熟透饱满的果子。', bonusLoot: [{ id: 'strawberry', qty: 2 }] },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '补充能量后精神十足，顺带采齐了坡顶野果。', bonusLoot: [{ id: 'strawberry', qty: 2 }], fatigueDelta: -4 },
      ],
    },
    {
      id: 'sc_08', phase: 'mid', node: '石缝暗流', title: '石缝岔道',
      baseLog: '溪水转弯处岩石裂开一道窄缝，隐约听见另一侧有流水声。',
      baseLoot: [{ id: 'crucian', qty: 1 }], exploreGain: 3, fatigueCost: 5, discoverNode: '石缝暗流',
      branches: [
        { condition: { strategy: 'detour', supply: 'torch' }, consumeSupply: 'torch', tag: '探索岔路+火把', log: '点亮火把探查石缝暗流，记录下一段未曾标记的水道。', exploreBonus: 3, bonusLoot: [{ id: 'pond_relic', qty: 1 }] },
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '凑近石缝细查水纹走向，记下新的水流标点。', exploreBonus: 2 },
      ],
    },
    {
      id: 'sc_09', phase: 'late', node: '石缝暗流', title: '岩下小鱼窝',
      baseLog: '暗流汇入一处平静深坑，水面可见鱼群盘旋。',
      baseLoot: [{ id: 'carp', qty: 1 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '在回水口静候片刻收网，起获多尾鲜活水产。', bonusLoot: [{ id: 'carp', qty: 2 }, { id: 'loach', qty: 1 }] },
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '踩进齐踝浅流处摸出石下藏着的泥鳅。', bonusLoot: [{ id: 'loach', qty: 2 }] },
      ],
    },
    {
      id: 'sc_10', phase: 'late', node: '石缝暗流', title: '石壁刻痕',
      baseLog: '背阴石壁上留着风化已久的指引刻痕，似乎曾有人修过水渠。',
      baseLoot: [{ id: 'seashell', qty: 1 }], exploreGain: 3, fatigueCost: 4,
      branches: [
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '放慢脚步贴壁观察，反而比急行时多留意到石壁下方的旧刻纹。', exploreBonus: 3, shardChance: 0.20 },
        { condition: { branch: 'exploration', minCert: 1 }, tag: '探索初级证', log: '顺着刻痕定位出隐蔽的捷径。', exploreBonus: 2, fatigueDelta: -2 },
      ],
    },
    {
      id: 'sc_11', phase: 'late', node: '薄荷湿地', title: '林边干柴堆',
      baseLog: '归途林边堆着几捆干燥枝叶，适合作为临时歇脚点。',
      baseLoot: [{ id: 'basic_compost', qty: 1 }], exploreGain: 2, fatigueCost: 3,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '队里咪芽紧挨在一起休整，恢复了些许体力。', fatigueDelta: -3 },
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '重新整理行囊空间，将沿途拾取的材料分类码齐。', bonusLoot: [{ id: 'forage', qty: 2 }] },
      ],
    },
    {
      id: 'sc_12', phase: 'late', node: '溪边草坡', title: '夕照归程坡',
      baseLog: '沿着干爽的土坡往庄园方向折返，背包里的药草散发清香。',
      baseLoot: [{ id: 'creek_mint', qty: 1 }], exploreGain: 2, fatigueCost: 3,
      branches: [
        { condition: { personality: 'independent' }, tag: '独立性格', log: '自如调整步频，稳稳带回全份草药收获。', bonusLoot: [{ id: 'creek_mint', qty: 1 }] },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '沿归途再补采了一小把嫩牧草与薄荷叶。', bonusLoot: [{ id: 'forage', qty: 2 }] },
      ],
    },
  ]);

  // 2. 红果旧园 (red_orchard) · 12
  addMap('red_orchard', [
    {
      id: 'ro_01', phase: 'early', node: '果林外围', title: '旧石篱笆',
      baseLog: '踏入红果旧园外围，半矮的旧石篱笆边长满野藤与草茎。',
      baseLoot: [{ id: 'forage', qty: 3 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '沿着石篱顺手清理出不少可用作堆肥的鲜嫩枝叶。', bonusLoot: [{ id: 'forage', qty: 3 }, { id: 'basic_compost', qty: 1 }] },
        { condition: { branch: 'farming', minCert: 1 }, tag: '农艺初级证', log: '修剪掉遮阴枯枝后，发现根旁还藏着完整果苗。', bonusLoot: [{ id: 'strawberry', qty: 2 }] },
      ],
    },
    {
      id: 'ro_02', phase: 'early', node: '果林外围', title: '树洞积叶',
      baseLog: '一棵老果树的根部树洞积着厚厚落叶，里面隐约有细碎反光。',
      baseLoot: [{ id: 'live_bug', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '翻开积叶后发现一枚压在底下的旧物和几只树虫。', bonusLoot: [{ id: 'pond_relic', qty: 1 }, { id: 'live_bug', qty: 2 }] },
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '把干燥腐叶与可用物料仔细分拣装袋。', bonusLoot: [{ id: 'basic_compost', qty: 2 }] },
      ],
    },
    {
      id: 'ro_03', phase: 'early', node: '落果坡', title: '成熟落果堆',
      baseLog: '斜坡下聚着一圈风吹落地的熟果，果香四溢。',
      baseLoot: [{ id: 'peach', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '挑拣出表皮完好、甜度最高的一批熟果收进袋中。', bonusLoot: [{ id: 'peach', qty: 2 }, { id: 'plum', qty: 1 }] },
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '大号行囊稳稳装下整坡完好鲜果而不压伤。', bonusLoot: [{ id: 'peach', qty: 3 }] },
      ],
    },
    {
      id: 'ro_04', phase: 'early', node: '落果坡', title: '蜂巢旧枝',
      baseLog: '半枯的果枝上挂着一处废弃的小野蜂巢，残留着结晶蜜块。',
      baseLoot: [{ id: 'honey', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { branch: 'husbandry', minCert: 1 }, tag: '牧渔初级证', log: '看准蜂群习性安全取下多余蜜脾，未惊动工蜂。', bonusLoot: [{ id: 'honey', qty: 1 }] },
        { condition: { strategy: 'safe' }, tag: '稳妥路线', log: '绕到下风口轻手取蜜，避免蜇伤。', fatigueDelta: -2 },
      ],
    },
    {
      id: 'ro_05', phase: 'mid', node: '高枝果园', title: '向阳赤梨树',
      baseLog: '果园深处向阳面立着几株赤梨树，枝头挂着色泽微红的果子。',
      baseLoot: [{ id: 'red_pear', qty: 2 }], exploreGain: 3, fatigueCost: 7,
      branches: [
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '灵巧攀上高枝摘下最饱满的几颗赤梨。', bonusLoot: [{ id: 'red_pear', qty: 2 }] },
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '在树根旁挖出一株带须根的赤梨实生苗。', bonusLoot: [{ id: 'seed_red_pear', qty: 1 }], exploreBonus: 2 },
      ],
    },
    {
      id: 'ro_06', phase: 'mid', node: '高枝果园', title: '藤蔓遮路',
      baseLog: '密匝匝的野果藤垂挂下来，挡住了通往高坡的侧路。',
      baseLoot: [{ id: 'grape', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { branch: 'exploration', minCert: 1 }, tag: '探索初级证', log: '拨开垂藤确认侧路地基稳固，安全切出一条近道。', exploreBonus: 3, discoverNode: '老石棚' },
        { condition: { talent: 'born_explorer' }, tag: '天生探险家', log: '顺手清出侧路入口，并发现几串深色野葡萄。', exploreBonus: 3, bonusLoot: [{ id: 'grape', qty: 2 }] },
      ],
    },
    {
      id: 'ro_07', phase: 'mid', node: '老石棚', title: '老石棚架',
      baseLog: '旧果园深处有一座半塌的老石棚，石板上留着以前晾晒果干的木格。',
      baseLoot: [{ id: 'dried_fruit', qty: 1 }], exploreGain: 3, fatigueCost: 5, discoverNode: '老石棚',
      branches: [
        { condition: { personality: 'careful' }, tag: '细心性格', log: '在木格夹缝里翻出保存完好的旧纸页残角。', shardChance: 0.30, exploreBonus: 2 },
        { condition: { supply: 'torch' }, consumeSupply: 'torch', tag: '火把', log: '用火把照亮石棚角落，找到几袋尚可使用的旧果仁与材料。', bonusLoot: [{ id: 'seed_red_pear', qty: 1 }] },
      ],
    },
    {
      id: 'ro_08', phase: 'mid', node: '老石棚', title: '果园蓄水石槽',
      baseLog: '石棚旁的水槽里蓄着雨水，水底沉着几枚贝壳与石子。',
      baseLoot: [{ id: 'seashell', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '用捕鱼网捞净浮叶，网底带着小虾与杂贝。', bonusLoot: [{ id: 'river_shrimp', qty: 2 }] },
        { condition: { personality: 'warmhearted' }, tag: '热心性格', log: '顺手把水槽排水口清理通畅。', exploreBonus: 1, fatigueDelta: -1 },
      ],
    },
    {
      id: 'ro_09', phase: 'late', node: '高枝果园', title: '晚风落叶径',
      baseLog: '果林晚风略带凉意，落叶在脚下发出沙沙声。',
      baseLoot: [{ id: 'red_pear', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '裹上软绒毯在石棚避风休息，体力恢复大半。', fatigueDelta: -6 },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '分食蜜桃干粮补充热量，精力充沛地继续前行。', fatigueDelta: -5, bonusLoot: [{ id: 'red_pear', qty: 1 }] },
      ],
    },
    {
      id: 'ro_10', phase: 'late', node: '落果坡', title: '隐蔽地窖口',
      baseLog: '斜坡灌木背后露出一道低矮的木盖，似是早年果园储藏窖口。',
      baseLoot: [{ id: 'sugar', qty: 1 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { strategy: 'detour', supply: 'torch' }, consumeSupply: 'torch', tag: '探索岔路+火把', log: '提火把探查浅层储藏格，找到封存的糖块与记录残片。', exploreBonus: 3, shardChance: 0.35, bonusLoot: [{ id: 'sugar', qty: 2 }] },
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '仅在窖口外沿仔细摸索，意外捡到掉落的糖罐。', bonusLoot: [{ id: 'sugar', qty: 1 }] },
      ],
    },
    {
      id: 'ro_11', phase: 'late', node: '果林外围', title: '野瓜藤架',
      baseLog: '外围荒地上攀爬着一架野生瓜藤，藏着几枚沉甸甸的甜瓜。',
      baseLoot: [{ id: 'melon', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { talent: 'harvest_hand' }, tag: '丰收巧手', log: '挑出熟度最佳的几颗甜瓜稳妥采下。', bonusLoot: [{ id: 'melon', qty: 2 }] },
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '不急不躁逐蔓翻找，找到藏在叶底的好瓜。', bonusLoot: [{ id: 'melon', qty: 1 }] },
      ],
    },
    {
      id: 'ro_12', phase: 'late', node: '果林外围', title: '返程果园小道',
      baseLog: '带着满袋果香踏上归途，远远已能望见庄园屋顶。',
      baseLoot: [{ id: 'peach', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '同行咪芽互相分担行囊重量，归程脚步轻快。', fatigueDelta: -3 },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '临出园门前顺手拾满沿途完好落果。', bonusLoot: [{ id: 'red_pear', qty: 1 }] },
      ],
    },
  ]);

  // 3. 石桥河湾 (stone_bridge) · 12
  addMap('stone_bridge', [
    {
      id: 'sb_01', phase: 'early', node: '浅湾沙洲', title: '沙洲浅滩',
      baseLog: '河水在此处折弯放缓，留下一片平缓浅沙洲。',
      baseLoot: [{ id: 'river_shrimp', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '撒开捕鱼网顺沙洲边拖行，网眼满满都是虾蟹。', bonusLoot: [{ id: 'river_shrimp', qty: 3 }, { id: 'river_crab', qty: 1 }] },
        { condition: { talent: 'water_listener' }, tag: '听水辨鱼', log: '听出浅湾深沟的水声差异，提前锁定鱼群聚点。', bonusLoot: [{ id: 'crucian', qty: 2 }] },
      ],
    },
    {
      id: 'sb_02', phase: 'early', node: '浅湾沙洲', title: '鹅卵石浅沟',
      baseLog: '沙洲边缘卵石缝隙里藏着不少田螺和碎贝壳。',
      baseLoot: [{ id: 'river_snail', qty: 2 }, { id: 'seashell', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'careful' }, tag: '细心性格', log: '拨开卵石细沙，发现几只隐匿极深的螺贝与珠粒。', bonusLoot: [{ id: 'pearl', qty: 1 }] },
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '顺便把水草洗净扎成束带回。', bonusLoot: [{ id: 'waterweed', qty: 3 }] },
      ],
    },
    {
      id: 'sb_03', phase: 'early', node: '石桥底下', title: '石桥下的旧鱼篓',
      baseLog: '河水不深，一只破鱼篓卡在石桥底下，里面似乎有什么动静。',
      baseLoot: [{ id: 'loach', qty: 1 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '贴着破鱼篓口抄起一网，发现其中藏着银鳅幼苗！', bonusLoot: [{ id: 'silver_loach', qty: 1 }, { id: 'fry_silver_loach', qty: 1 }], exploreBonus: 2 },
        { condition: { branch: 'husbandry', minCert: 2 }, tag: '牧渔中级证', log: '辨出鱼篓后方有一处天然小鱼窝，稳妥收下银鳅苗。', bonusLoot: [{ id: 'fry_silver_loach', qty: 1 }], exploreBonus: 2 },
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '退到桥墩外侧观望，意外发现桥柱内侧的刻字标线。', exploreBonus: 3, discoverNode: '桥北芦苇滩' },
      ],
    },
    {
      id: 'sb_04', phase: 'mid', node: '石桥底下', title: '桥墩苔痕',
      baseLog: '古石桥墩长满滑润青苔，下方水波微微打旋。',
      baseLoot: [{ id: 'bass', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '踏稳石棱在旋涡边缘抄出一尾大鲈鱼。', bonusLoot: [{ id: 'bass', qty: 1 }] },
        { condition: { strategy: 'safe' }, tag: '稳妥路线', log: '避免踏入滑苔，站在干燥石阶用抄网取货。', fatigueDelta: -3 },
      ],
    },
    {
      id: 'sb_05', phase: 'mid', node: '回流深潭', title: '深潭水纹',
      baseLog: '石桥下游形成一汪清冽回流深潭，水面偶有银色身影掠过。',
      baseLoot: [{ id: 'silver_loach', qty: 1 }], exploreGain: 3, fatigueCost: 7,
      branches: [
        { condition: { branch: 'husbandry', minCert: 1 }, tag: '牧渔初级证', log: '判断准鱼道投饵诱捕，银鳅顺着水流进入鱼网。', bonusLoot: [{ id: 'silver_loach', qty: 1 }, { id: 'ayu', qty: 1 }] },
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '沿着潭壁石缝摸清了地下泉眼位置。', exploreBonus: 2 },
      ],
    },
    {
      id: 'sb_06', phase: 'mid', node: '回流深潭', title: '沉木渔获',
      baseLog: '深潭边半沉着一根老木桩，周围聚集着喜阴的水产。',
      baseLoot: [{ id: 'river_crab', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '翻检木桩背水一侧，顺手多抓到两只河蟹。', bonusLoot: [{ id: 'river_crab', qty: 2 }] },
        { condition: { talent: 'treasure_instinct' }, tag: '寻宝直觉', log: '从老木桩凹槽里取出卡住的塘底旧物。', bonusLoot: [{ id: 'pond_relic', qty: 1 }] },
      ],
    },
    {
      id: 'sb_07', phase: 'mid', node: '桥北芦苇滩', title: '芦苇深处水窝',
      baseLog: '芦苇掩映着一片静谧滩涂，水色清透可见水草摇曳。',
      baseLoot: [{ id: 'waterweed', qty: 3 }], exploreGain: 3, fatigueCost: 5, discoverNode: '桥北芦苇滩',
      branches: [
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '顺便挖起水边生长旺盛的莲藕与水草。', bonusLoot: [{ id: 'lotus_root', qty: 1 }, { id: 'waterweed', qty: 2 }] },
        { condition: { branch: 'exploration', minCert: 2 }, tag: '探索中级证', log: '在芦苇荡深处标记出一条隐蔽巡检路径。', exploreBonus: 3, shardChance: 0.25 },
      ],
    },
    {
      id: 'sb_08', phase: 'late', node: '桥北芦苇滩', title: '晒网旧桩',
      baseLog: '芦苇滩边插着几根老木桩，下方铺着干燥砾石适合整备休息。',
      baseLoot: [{ id: 'dried_shrimp', qty: 1 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '摊开软绒毯在砾石滩晒阳休整，疲惫一扫而空。', fatigueDelta: -5 },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '吃下蜜桃干粮后恢复状态，顺手收齐晒网旁遗落的干虾。', bonusLoot: [{ id: 'dried_shrimp', qty: 2 }], fatigueDelta: -3 },
      ],
    },
    {
      id: 'sb_09', phase: 'late', node: '回流深潭', title: '急流回石滩',
      baseLog: '上流冲下的水流在石滩旁翻出白沫，鳟鱼常在沫下觅食。',
      baseLoot: [{ id: 'trout', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '用大号行囊的防水内衬装好新鲜鳟鱼与香鱼。', bonusLoot: [{ id: 'trout', qty: 1 }, { id: 'ayu', qty: 1 }] },
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '耐心守候鱼群回游时机，一次捞获双倍收获。', bonusLoot: [{ id: 'trout', qty: 1 }] },
      ],
    },
    {
      id: 'sb_10', phase: 'late', node: '石桥底下', title: '桥拱背阴缝',
      baseLog: '石桥拱顶内侧有一处干燥石台，似乎藏着防水布包裹的小物件。',
      baseLoot: [{ id: 'seashell', qty: 2 }], exploreGain: 3, fatigueCost: 5,
      branches: [
        { condition: { strategy: 'detour', supply: 'torch' }, consumeSupply: 'torch', tag: '探索岔路+火把', log: '举火把照亮桥拱石台，发现一卷防水布裹着的旧记录页。', exploreBonus: 3, shardChance: 0.40 },
        { condition: { personality: 'warmhearted' }, tag: '热心性格', log: '顺便清理桥拱堵塞的漂木，露出更多贝壳。', bonusLoot: [{ id: 'seashell', qty: 2 }] },
      ],
    },
    {
      id: 'sb_11', phase: 'late', node: '浅湾沙洲', title: '浅水草丛',
      baseLog: '返程前经过浅湾边缘，草丛里传来细碎水声。',
      baseLoot: [{ id: 'live_bug', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '沿着水草丛摸出好几只河虾留作加餐。', bonusLoot: [{ id: 'river_shrimp', qty: 2 }] },
        { condition: { personality: 'independent' }, tag: '独立性格', log: '快速收拢工具与材料，不浪费一点多余时间。', fatigueDelta: -2 },
      ],
    },
    {
      id: 'sb_12', phase: 'late', node: '浅湾沙洲', title: '夕阳桥影归途',
      baseLog: '河面映出余晖，队伍拎着湿润鱼篓沿着石阶返回。',
      baseLoot: [{ id: 'carp', qty: 1 }], exploreGain: 2, fatigueCost: 3,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '并肩走过石桥，保持了良好的精神状态。', fatigueDelta: -3 },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '临走再顺手收集一捆河边嫩草。', bonusLoot: [{ id: 'forage', qty: 2 }] },
      ],
    },
  ]);

  // 4. 松针深林 (pine_forest) · 12
  addMap('pine_forest', [
    {
      id: 'pf_01', phase: 'early', node: '林间坡地', title: '厚实松针毯',
      baseLog: '踩上厚实松软的松针坡地，空气清冽带着松脂木香。',
      baseLoot: [{ id: 'shiitake', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { branch: 'farming', minCert: 2 }, tag: '农艺中级证', log: '从松根阴湿处准确分辨出可食用的香菇菌群。', bonusLoot: [{ id: 'shiitake', qty: 3 }] },
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '把大片枯枝旁的新生香菇全部采收齐整。', bonusLoot: [{ id: 'shiitake', qty: 2 }] },
      ],
    },
    {
      id: 'pf_02', phase: 'early', node: '林间坡地', title: '倒木菌床',
      baseLog: '一截朽倒的老松木表面布满青苔，下方长出成簇菌类。',
      baseLoot: [{ id: 'basic_compost', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '仔细抖落泥屑后收获完整菌朵与腐殖肥。', bonusLoot: [{ id: 'shiitake', qty: 2 }] },
        { condition: { talent: 'soil_affinity' }, tag: '泥土亲和', log: '收下菌床旁肥沃的林下腐土作优质堆肥。', bonusLoot: [{ id: 'quality_fert', qty: 1 }] },
      ],
    },
    {
      id: 'pf_03', phase: 'mid', node: '迷雾松林', title: '迷雾岔路口',
      baseLog: '林间渐起乳白色浓雾，视野受限，西侧似有一条林隙隐约可见。',
      baseLoot: [{ id: 'ginger', qty: 1 }], exploreGain: 3, fatigueCost: 8, discoverNode: '西侧松隙',
      branches: [
        { condition: { supply: 'torch' }, consumeSupply: 'torch', tag: '火把', log: '燃起火把驱散林间浓雾，清晰确认了西侧松隙的安全路径。', exploreBonus: 4, bonusLoot: [{ id: 'mist_mushroom', qty: 1 }] },
        { condition: { personality: 'independent' }, tag: '独立性格', log: '凭风向与树皮苔藓独自辨明方位，未消耗多余补给。', exploreBonus: 2, fatigueDelta: -3 },
        { condition: { branch: 'exploration', minCert: 2 }, tag: '探索中级证', log: '绘制出雾区松林转折标记。', exploreBonus: 3 },
      ],
    },
    {
      id: 'pf_04', phase: 'mid', node: '迷雾松林', title: '寒湿冷风',
      baseLog: '林谷穿堂冷风骤起，林间气温迅速下降。',
      baseLoot: [{ id: 'forage', qty: 2 }], exploreGain: 2, fatigueCost: 11,
      branches: [
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '披上御寒披风挡住寒风，队伍毫无畏缩继续深入！', fatigueDelta: -8, exploreBonus: 2, bonusLoot: [{ id: 'mist_mushroom', qty: 1 }] },
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '裹上软绒毯短暂避风，减少了低温消耗。', fatigueDelta: -5 },
      ],
    },
    {
      id: 'pf_05', phase: 'mid', node: '寒湿菌地', title: '雾松菌丛',
      baseLog: '寒湿谷底松根盘错，生长着几丛泛着淡银光泽的雾松菌。',
      baseLoot: [{ id: 'mist_mushroom', qty: 2 }], exploreGain: 3, fatigueCost: 8,
      branches: [
        { condition: { branch: 'farming', minCert: 2 }, tag: '农艺中级证', log: '精准判断菌丝位置，采下菌伞的同时留存健康菌种。', bonusLoot: [{ id: 'mist_mushroom', qty: 2 }, { id: 'seed_mist_mushroom', qty: 1 }], exploreBonus: 2 },
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '用采药铲连带松针基质挖出一份活体菌种。', bonusLoot: [{ id: 'seed_mist_mushroom', qty: 1 }] },
      ],
    },
    {
      id: 'pf_06', phase: 'mid', node: '寒湿菌地', title: '暗泉石盆',
      baseLog: '菌地旁一处岩石凹陷积满清澈山泉，水底偶见亮晶砂石。',
      baseLoot: [{ id: 'water_purifier', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'careful' }, tag: '细心性格', log: '在石盆边缘拾到残存的记录布片与净水矿石。', shardChance: 0.30, bonusLoot: [{ id: 'pearl', qty: 1 }] },
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '抄起山泉里游动的小鱼与河虾。', bonusLoot: [{ id: 'trout', qty: 1 }] },
      ],
    },
    {
      id: 'pf_07', phase: 'mid', node: '西侧松隙', title: '林隙枯树桩',
      baseLog: '西侧松隙中央有一段雷击枯树桩，树皮剥落处塞着干燥松脂块。',
      baseLoot: [{ id: 'torch', qty: 1 }], exploreGain: 3, fatigueCost: 6, discoverNode: '西侧松隙',
      branches: [
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '掏空松桩暗洞，发现一件早期林场遗留的旧物。', bonusLoot: [{ id: 'pond_relic', qty: 1 }], exploreBonus: 2 },
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '攀上高枝敲落一团松脂与林果。', bonusLoot: [{ id: 'plum', qty: 2 }] },
      ],
    },
    {
      id: 'pf_08', phase: 'late', node: '寒湿菌地', title: '山谷寒霜',
      baseLog: '深林夜间降下薄霜，踩在地上发出脆响。',
      baseLoot: [{ id: 'mist_mushroom', qty: 1 }], exploreGain: 2, fatigueCost: 10,
      branches: [
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '御寒披风隔绝寒霜，顺利探索霜后才现身的珍稀菌群！', fatigueDelta: -7, bonusLoot: [{ id: 'mist_mushroom', qty: 2 }] },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '吃下蜜桃干粮驱寒回暖，稳步走完寒区。', fatigueDelta: -6 },
      ],
    },
    {
      id: 'pf_09', phase: 'late', node: '迷雾松林', title: '林下野蒜带',
      baseLog: '松林向阳边缘连着一片野生蒜苗与香料草。',
      baseLoot: [{ id: 'garlic', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '顺手挖了不少香气十足的野蒜和香菇。', bonusLoot: [{ id: 'garlic', qty: 2 }, { id: 'shiitake', qty: 1 }] },
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '装满一整格林间香料带回厨房。', bonusLoot: [{ id: 'garlic', qty: 2 }, { id: 'ginger', qty: 1 }] },
      ],
    },
    {
      id: 'pf_10', phase: 'late', node: '西侧松隙', title: '老石界碑',
      baseLog: '松隙尽头立着半块青苔覆盖的旧界碑，底座刻着往年林区编号。',
      baseLoot: [{ id: 'pond_relic', qty: 1 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { strategy: 'detour' }, tag: '探索岔路', log: '细查界碑背面的凹槽，取出一张折叠完好的手抄残页。', exploreBonus: 3, shardChance: 0.45 },
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '小心清扫碑石四周，避免惊动林下巢穴并记下路标。', fatigueDelta: -3, exploreBonus: 2 },
      ],
    },
    {
      id: 'pf_11', phase: 'late', node: '林间坡地', title: '松下避风坳',
      baseLog: '穿过雾区回到相对干燥的松下避风坳，全队短歇整理装备。',
      baseLoot: [{ id: 'live_bug', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'steady' }, tag: '稳重性格', log: '逐一清点携带物资并安抚队友节奏，精力稳妥回升。', fatigueDelta: -4 },
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '彼此磨合愈发默契，补齐后半程所需材料。', bonusLoot: [{ id: 'mist_mushroom', qty: 1 }] },
      ],
    },
    {
      id: 'pf_12', phase: 'late', node: '林间坡地', title: '林缘木栈道',
      baseLog: '踏上通出深林的旧木栈道，雾气渐渐散在身后。',
      baseLoot: [{ id: 'mist_mushroom', qty: 1 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '彼此紧跟走下木栈道，没有丝毫走散风险。', fatigueDelta: -3 },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '出林前顺手收拢一捆菌菇和枯松针肥。', bonusLoot: [{ id: 'shiitake', qty: 2 }] },
      ],
    },
  ]);

  // 5. 云梯稻田 (cloud_terrace) · 12
  addMap('cloud_terrace', [
    {
      id: 'ct_01', phase: 'early', node: '山脚田埂', title: '旧水渠埂',
      baseLog: '沿山脚石砌田埂缓缓上行，渠道里流着清澈山泉。',
      baseLoot: [{ id: 'rice', qty: 3 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '顺着渠道边缘多割下一捆饱满稻穗。', bonusLoot: [{ id: 'rice', qty: 3 }] },
        { condition: { branch: 'farming', minCert: 2 }, tag: '农艺中级证', log: '辨别出田埂旁野生稻种的分蘖形态。', bonusLoot: [{ id: 'rice', qty: 2 }, { id: 'rice_bran', qty: 2 }] },
      ],
    },
    {
      id: 'ct_02', phase: 'early', node: '山脚田埂', title: '田间水洼',
      baseLog: '浅水田格里浮着细密水草，间或游过几尾田间小鱼。',
      baseLoot: [{ id: 'crucian', qty: 1 }, { id: 'river_snail', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '贴着田水口一网抄起不少泥鳅与田螺。', bonusLoot: [{ id: 'loach', qty: 2 }, { id: 'river_snail', qty: 2 }] },
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '清理渠道水草后收作素饵料底。', bonusLoot: [{ id: 'waterweed', qty: 3 }] },
      ],
    },
    {
      id: 'ct_03', phase: 'mid', node: '高层梯田', title: '阶梯石坎',
      baseLog: '一层层石坎陡峭叠加，需要稳住脚步逐级攀登。',
      baseLoot: [{ id: 'buckwheat', qty: 2 }], exploreGain: 3, fatigueCost: 9,
      branches: [
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '率先攀上高坎搭手接应队友，省去大量绕路消耗。', fatigueDelta: -4, bonusLoot: [{ id: 'buckwheat', qty: 2 }] },
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '在中层石台展开软绒毯短暂歇脚。', fatigueDelta: -5 },
      ],
    },
    {
      id: 'ct_04', phase: 'mid', node: '高层梯田', title: '风吹茶坡',
      baseLog: '梯田边坡种着几行老茶树，嫩叶迎风沙沙作响。',
      baseLoot: [{ id: 'tea_leaf', qty: 2 }], exploreGain: 2, fatigueCost: 7,
      branches: [
        { condition: { personality: 'careful' }, tag: '细心性格', log: '专门掐取芽尖最嫩的一批茶青收进竹篓。', bonusLoot: [{ id: 'tea_leaf', qty: 2 }] },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '饮用山泉搭配干粮恢复体力，多采两把鲜叶。', bonusLoot: [{ id: 'tea_leaf', qty: 2 }], fatigueDelta: -4 },
      ],
    },
    {
      id: 'ct_05', phase: 'mid', node: '云顶稻穗', title: '紫穗稻田',
      baseLog: '高处梯田在云雾里摇曳着泛着微紫光泽的罕见稻穗。',
      baseLoot: [{ id: 'purple_rice', qty: 2 }], exploreGain: 3, fatigueCost: 8,
      branches: [
        { condition: { branch: 'farming', minCert: 3 }, tag: '农艺高级证', log: '精准选取成熟度最高的主穗保留为繁育种粒！', bonusLoot: [{ id: 'purple_rice', qty: 2 }, { id: 'seed_purple_rice', qty: 1 }], exploreBonus: 2 },
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '用采药铲带根起出耐寒分蘖株并收集稻种。', bonusLoot: [{ id: 'seed_purple_rice', qty: 1 }], exploreBonus: 2 },
      ],
    },
    {
      id: 'ct_06', phase: 'mid', node: '雾霭暗田', title: '雾霭隐匿稻格',
      baseLog: '梯田最内侧被山雾遮住，隐约露出一块无人耕作过的暗田。',
      baseLoot: [{ id: 'purple_rice', qty: 1 }], exploreGain: 3, fatigueCost: 8, discoverNode: '雾霭暗田',
      branches: [
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '循着水声拨开云雾，记录下整块暗田方位与渠道。', exploreBonus: 4, bonusLoot: [{ id: 'seed_purple_rice', qty: 1 }] },
        { condition: { supply: 'torch' }, consumeSupply: 'torch', tag: '火把', log: '用火把在浓雾里保持照明，顺道发现一块藏在田棚下的残页。', exploreBonus: 3, shardChance: 0.35 },
      ],
    },
    {
      id: 'ct_07', phase: 'mid', node: '云顶稻穗', title: '梯田寒风',
      baseLog: '高处云雾挟着凉意吹过稻田，体感骤降。',
      baseLoot: [{ id: 'sesame', qty: 2 }], exploreGain: 2, fatigueCost: 10,
      branches: [
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '御寒披风稳稳护住体温，全队安然穿过冷风带。', fatigueDelta: -7, bonusLoot: [{ id: 'purple_rice', qty: 1 }] },
        { condition: { personality: 'steady' }, tag: '稳重性格', log: '领队顺风势贴着田埂内侧避寒行进。', fatigueDelta: -4 },
      ],
    },
    {
      id: 'ct_08', phase: 'late', node: '云顶稻穗', title: '晒谷旧石坪',
      baseLog: '云顶一隅留着平整的晒谷石坪，堆积着未磨的稻谷和谷壳。',
      baseLoot: [{ id: 'rice_bran', qty: 3 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '大号行囊轻松装下成袋紫穗米与香稻。', bonusLoot: [{ id: 'purple_rice', qty: 1 }, { id: 'rice', qty: 3 }] },
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '从谷堆角落翻出保存良好的几袋成品糯香米。', bonusLoot: [{ id: 'rice', qty: 3 }] },
      ],
    },
    {
      id: 'ct_09', phase: 'late', node: '雾霭暗田', title: '农具老木屋',
      baseLog: '暗田尽头有座老旧木屋，屋内整整齐齐放着几件铜尺和记事簿。',
      baseLoot: [{ id: 'pond_relic', qty: 1 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { strategy: 'detour' }, tag: '探索岔路', log: '逐格检查木架暗抽屉，找回一张记载耕作与宴席配比的残页。', exploreBonus: 3, shardChance: 0.45 },
        { condition: { branch: 'exploration', minCert: 3 }, tag: '探索高级证', log: '依农具与标记位置还原整片云梯巡检路线图。', exploreBonus: 3 },
      ],
    },
    {
      id: 'ct_10', phase: 'late', node: '高层梯田', title: '梯边豆垄',
      baseLog: '梯田石坎边零星种着几垄饱满黄豆，已至收割时机。',
      baseLoot: [{ id: 'soybean', qty: 3 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { talent: 'harvest_hand' }, tag: '丰收巧手', log: '快速摘荚脱粒，收获饱满黄豆与优质豆种。', bonusLoot: [{ id: 'soybean', qty: 3 }] },
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '细心把每条豆垄翻找一遍，颗粒归仓。', bonusLoot: [{ id: 'soybean', qty: 2 }] },
      ],
    },
    {
      id: 'ct_11', phase: 'late', node: '山脚田埂', title: '莲田积水角',
      baseLog: '山脚最低的一格稻田改蓄了深水，水面浮着枯荷茎与莲蓬。',
      baseLoot: [{ id: 'lotus_root', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '沿干岸慢慢探取浅处莲藕，安全带回不沾泥水。', fatigueDelta: -3, bonusLoot: [{ id: 'lotus_root', qty: 1 }] },
        { condition: { personality: 'independent' }, tag: '独立性格', log: '干脆利落收起泥下完整藕节。', bonusLoot: [{ id: 'lotus_root', qty: 1 }] },
      ],
    },
    {
      id: 'ct_12', phase: 'late', node: '山脚田埂', title: '云散下山路',
      baseLog: '夕阳穿透山雾照亮阶梯，队伍带着新稻种踏上返程。',
      baseLoot: [{ id: 'purple_rice', qty: 1 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '紧靠在一起互相鼓励下山，活力不减。', fatigueDelta: -3 },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '下山前顺道打包一捆山脚牧草。', bonusLoot: [{ id: 'forage', qty: 3 }] },
      ],
    },
  ]);

  // 6. 远帆海湾 (distant_bay) · 12
  addMap('distant_bay', [
    {
      id: 'db_01', phase: 'early', node: '白沙长岸', title: '退潮海滩',
      baseLog: '海水退潮后露出宽阔白沙长岸，沙面点缀着贝壳与海产孔洞。',
      baseLoot: [{ id: 'clam', qty: 2 }, { id: 'seashell', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '用小铲撬开沙层下的蛤蜊窝，一次挖出整桶鲜贝。', bonusLoot: [{ id: 'clam', qty: 3 }] },
        { condition: { personality: 'careful' }, tag: '细心性格', log: '在大蛤蜊壳中发现一枚圆润海珠。', bonusLoot: [{ id: 'pearl', qty: 1 }] },
      ],
    },
    {
      id: 'db_02', phase: 'early', node: '白沙长岸', title: '冲岸海藻带',
      baseLog: '潮水线上留下一条湿润海藻与虾蟹碎壳带。',
      baseLoot: [{ id: 'sea_shrimp', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '翻检藻带下的小水坑，多抓出好几只鲜活海虾。', bonusLoot: [{ id: 'sea_shrimp', qty: 2 }] },
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '挑出洁净海藻与贝壳分类存放。', bonusLoot: [{ id: 'waterweed', qty: 3 }, { id: 'seashell', qty: 2 }] },
      ],
    },
    {
      id: 'db_03', phase: 'mid', node: '礁石浅带', title: '浪涌礁石滩',
      baseLog: '海浪阵阵拍打礁石区，飞溅水花让立足略显湿滑。',
      baseLoot: [{ id: 'yellow_croaker', qty: 1 }], exploreGain: 2, fatigueCost: 9,
      branches: [
        { condition: { personality: 'brave' }, tag: '勇敢性格', log: '迎着浪潮间隙抢前撒网，抵消浪涌耗损并带回黄鱼！', fatigueDelta: -5, bonusLoot: [{ id: 'yellow_croaker', qty: 2 }] },
        { condition: { strategy: 'safe' }, tag: '稳妥路线', log: '退至高礁等待退浪窗口再稳稳下网。', fatigueDelta: -4 },
      ],
    },
    {
      id: 'db_04', phase: 'mid', node: '礁石浅带', title: '潮池秘窝',
      baseLog: '礁石群中央凹陷成一个天然海潮池，各色海产被留在池内。',
      baseLoot: [{ id: 'squid', qty: 1 }], exploreGain: 3, fatigueCost: 7,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '沿潮池深水侧抄网而过，惊现一条罕见的星斑鲷鱼苗！', bonusLoot: [{ id: 'star_bream', qty: 1 }, { id: 'fry_star_bream', qty: 1 }], exploreBonus: 2 },
        { condition: { branch: 'husbandry', minCert: 3 }, tag: '牧渔高级证', log: '辨出潮池底部的鱼群分布规律，精准捕捞星斑鲷幼苗。', bonusLoot: [{ id: 'fry_star_bream', qty: 1 }], exploreBonus: 2 },
      ],
    },
    {
      id: 'db_05', phase: 'mid', node: '潮汐深湾', title: '深湾蓝潮',
      baseLog: '潮汐深湾水色澄蓝，大型海鱼顺着海流缓缓洄游。',
      baseLoot: [{ id: 'star_bream', qty: 1 }], exploreGain: 3, fatigueCost: 8,
      branches: [
        { condition: { talent: 'water_listener' }, tag: '听水辨鱼', log: '隔着海浪辨出鱼群方向，起网收获巨型海产。', bonusLoot: [{ id: 'star_bream', qty: 1 }, { id: 'yellow_croaker', qty: 1 }] },
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '加厚防水行囊轻松装下成批海鲜与大型鱼类。', bonusLoot: [{ id: 'squid', qty: 2 }, { id: 'clam', qty: 2 }] },
      ],
    },
    {
      id: 'db_06', phase: 'mid', node: '沉锚静滩', title: '沉锚古木残骸',
      baseLog: '海湾尽头一处安静海滩露出一具锈迹斑斑的旧铁锚与旧船木箱。',
      baseLoot: [{ id: 'pond_relic', qty: 1 }], exploreGain: 3, fatigueCost: 6, discoverNode: '沉锚静滩',
      branches: [
        { condition: { supply: 'torch' }, consumeSupply: 'torch', tag: '火把', log: '照亮木箱暗层，取回一件海洋收藏与航海记录残页！', exploreBonus: 3, shardChance: 0.40, bonusLoot: [{ id: 'pearl', qty: 1 }] },
        { condition: { talent: 'treasure_instinct' }, tag: '寻宝直觉', log: '在锚链下的礁石缝找到被海砂埋藏的旧物与珍珠。', bonusLoot: [{ id: 'pearl', qty: 1 }, { id: 'pond_relic', qty: 1 }], exploreBonus: 2 },
      ],
    },
    {
      id: 'db_07', phase: 'mid', node: '潮汐深湾', title: '海风寒雾',
      baseLog: '傍晚海上刮起湿冷海风，海雾快速扑向海岸。',
      baseLoot: [{ id: 'dried_clam', qty: 1 }], exploreGain: 2, fatigueCost: 9,
      branches: [
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '御寒披风挡住冰凉海风，全员状态安稳。', fatigueDelta: -7 },
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '在背风岩洞铺开软绒毯避风休整。', fatigueDelta: -5 },
      ],
    },
    {
      id: 'db_08', phase: 'late', node: '沉锚静滩', title: '海崖干燥台',
      baseLog: '静滩上方石崖形成一道遮风平台，留着早期渔民晾干鱼货的石板。',
      baseLoot: [{ id: 'dried_shrimp', qty: 2 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '在干净石板上挑出晒得透干香脆的海味干货。', bonusLoot: [{ id: 'dried_clam', qty: 1 }, { id: 'dried_shrimp', qty: 1 }] },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '补充能量后恢复全队干劲，整理收获。', fatigueDelta: -5 },
      ],
    },
    {
      id: 'db_09', phase: 'late', node: '礁石浅带', title: '礁缝海蟹群',
      baseLog: '退潮后的岩石阴影里栖息着许多钳壮肥美的海蟹与虾群。',
      baseLoot: [{ id: 'sea_shrimp', qty: 2 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '往更深一道礁隙探查，摸出一片海图碎片标记。', exploreBonus: 3, shardChance: 0.30 },
        { condition: { personality: 'timid' }, tag: '胆小性格', log: '远远用长抄网勾取缝中海产，毫发无伤。', fatigueDelta: -2, bonusLoot: [{ id: 'sea_shrimp', qty: 1 }] },
      ],
    },
    {
      id: 'db_10', phase: 'late', node: '潮汐深湾', title: '湾口灯塔废墟',
      baseLog: '海湾拐角保留着半截石头基座，石室里放着旧日航行记录匣。',
      baseLoot: [{ id: 'seafood_bait', qty: 2 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { strategy: 'detour' }, tag: '探索岔路', log: '打开废墟铁匣的侧扣，取出一张耐水纸抄写的宴席残页！', exploreBonus: 3, shardChance: 0.45 },
        { condition: { branch: 'exploration', minCert: 3 }, tag: '探索高级证', log: '解读潮汐刻盘，掌握了远帆海湾完整潮差周期。', exploreBonus: 3 },
      ],
    },
    {
      id: 'db_11', phase: 'late', node: '白沙长岸', title: '夕潮浅滩拾贝',
      baseLog: '海水重新缓漫上来，新一层贝壳随浪花推上岸边。',
      baseLoot: [{ id: 'clam', qty: 2 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '配合浪花节奏每波都精准捡起最重的大蛤蜊。', bonusLoot: [{ id: 'clam', qty: 2 }] },
        { condition: { personality: 'independent' }, tag: '独立性格', log: '高效率拣选整理完毕，先步走回海岸线。', fatigueDelta: -2 },
      ],
    },
    {
      id: 'db_12', phase: 'late', node: '白沙长岸', title: '海风归途',
      baseLog: '背上沉甸甸的渔获离开海湾，海风吹散一身潮气。',
      baseLoot: [{ id: 'yellow_croaker', qty: 1 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '全队彼此照应穿过沙丘，轻松返航。', fatigueDelta: -3 },
        { condition: { goal: 'gather' }, tag: '采集目标', log: '出湾前再顺手多捞一网近岸海虾。', bonusLoot: [{ id: 'sea_shrimp', qty: 2 }] },
      ],
    },
  ]);

  // 7. 高岭古宅 (highland_manor) · 12
  addMap('highland_manor', [
    {
      id: 'hm_01', phase: 'early', node: '高岭山道', title: '石阶古道',
      baseLog: '高岭山道青石板蜿蜒向上，两侧老树垂下细枝。',
      baseLoot: [{ id: 'tea_leaf', qty: 2 }], exploreGain: 2, fatigueCost: 7,
      branches: [
        { condition: { personality: 'steady' }, tag: '稳重性格', log: '稳步控速带队登坡，节省不少体力。', fatigueDelta: -4 },
        { condition: { branch: 'exploration', minCert: 2 }, tag: '探索中级证', log: '发现石阶旁较平缓的古驿道捷径。', exploreBonus: 2, fatigueDelta: -3 },
      ],
    },
    {
      id: 'hm_02', phase: 'early', node: '高岭山道', title: '山道风雪寒气',
      baseLog: '山腰风口积着残寒霜气，气温比山脚低了不少。',
      baseLoot: [{ id: 'mist_mushroom', qty: 1 }], exploreGain: 2, fatigueCost: 12,
      branches: [
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '御寒披风护住体温，全员毫无损耗穿行风口并打开御寒小径！', fatigueDelta: -9, exploreBonus: 3, bonusLoot: [{ id: 'mist_mushroom', qty: 1 }] },
        { condition: { supply: 'peach_ration' }, consumeSupply: 'peach_ration', tag: '蜜桃干粮', log: '吃下蜜桃干粮保持体温，稳妥翻过山道风口。', fatigueDelta: -6 },
      ],
    },
    {
      id: 'hm_03', phase: 'mid', node: '古宅外庭', title: '荒废石庭院',
      baseLog: '抵达山肩高岭古宅外庭，石砖缝里长满苔藓与野生香料。',
      baseLoot: [{ id: 'chili', qty: 2 }, { id: 'lotus_root', qty: 1 }], exploreGain: 3, fatigueCost: 7,
      branches: [
        { condition: { personality: 'tidy' }, tag: '爱净性格', log: '清扫石庭排水暗槽，翻出几件保存完好的古旧器物。', bonusLoot: [{ id: 'pond_relic', qty: 1 }, { id: 'pearl', qty: 1 }] },
        { condition: { talent: 'born_explorer' }, tag: '天生探险家', log: '在院墙一侧找到通向主屋暗格的石门缝。', exploreBonus: 3, discoverNode: '封闭储藏间' },
      ],
    },
    {
      id: 'hm_04', phase: 'mid', node: '古宅外庭', title: '偏廊暗室',
      baseLog: '外庭偏廊深处一间屋门虚掩，室内光线昏暗，摆着空木架。',
      baseLoot: [{ id: 'aged_sauce', qty: 1 }], exploreGain: 3, fatigueCost: 7,
      branches: [
        { condition: { supply: 'torch' }, consumeSupply: 'torch', tag: '火把', log: '点燃火把逐层查看木架内侧，找到一卷封蜡保存的手抄菜单残页！', exploreBonus: 3, shardChance: 0.50, bonusLoot: [{ id: 'aged_sauce', qty: 1 }] },
        { condition: { personality: 'curious' }, tag: '好奇性格', log: '摸索木架背后暗格，记下古宅布局线索。', exploreBonus: 3, shardChance: 0.30 },
      ],
    },
    {
      id: 'hm_05', phase: 'mid', node: '封闭储藏间', title: '封闭储藏格',
      baseLog: '穿过偏廊来到一间上锁多年的封闭储藏间，门栓已风化松动。',
      baseLoot: [{ id: 'seafood_broth', qty: 1 }], exploreGain: 4, fatigueCost: 8, discoverNode: '封闭储藏间',
      branches: [
        { condition: { branch: 'exploration', minCert: 4 }, tag: '探索大师证', log: '依据榫卯结构轻松开启封闭储藏格，完整取回古宅留存的稀罕食材与残页！', exploreBonus: 4, shardChance: 0.65, bonusLoot: [{ id: 'aged_cheese', qty: 1 }, { id: 'golden_pomelo', qty: 1 }] },
        { condition: { personality: 'careful' }, tag: '细心性格', log: '顺着门栓缺口探手取出内格藏着的残页与蜜渍果干。', shardChance: 0.50, bonusLoot: [{ id: 'dried_fruit', qty: 2 }] },
      ],
    },
    {
      id: 'hm_06', phase: 'mid', node: '封闭储藏间', title: '陶罐陈酿库',
      baseLog: '储藏间靠墙排列着数只密封完好的小陶罐。',
      baseLoot: [{ id: 'aged_sauce', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'large_pack' }, tag: '大号行囊', triggerEquipment: 'large_pack', log: '用大号行囊软垫护住陶罐，稳稳带出多份陈酿酱汁与材料。', bonusLoot: [{ id: 'aged_sauce', qty: 1 }, { id: 'tea_cream_filling', qty: 1 }] },
        { condition: { personality: 'greedy' }, tag: '贪吃性格', log: '挑出气味最为醇厚的一罐密封干料收好。', bonusLoot: [{ id: 'honey', qty: 2 }] },
      ],
    },
    {
      id: 'hm_07', phase: 'mid', node: '山顶果林', title: '云端金柚林',
      baseLog: '古宅后方山顶辟有一小片背风向阳的果林，枝头挂着沉甸甸的金心柚。',
      baseLoot: [{ id: 'golden_pomelo', qty: 2 }], exploreGain: 4, fatigueCost: 9, discoverNode: '山顶果林',
      branches: [
        { condition: { supply: 'herb_trowel' }, consumeSupply: 'herb_trowel', tag: '采药铲', log: '用采药铲挖取果林边缘一株健壮的金心柚幼苗！', bonusLoot: [{ id: 'golden_pomelo', qty: 1 }, { id: 'seed_golden_pomelo', qty: 1 }], exploreBonus: 2 },
        { condition: { talent: 'seed_keeper' }, tag: '留种能手', log: '挑取成熟金心柚中饱满的果籽留作种苗。', bonusLoot: [{ id: 'seed_golden_pomelo', qty: 1 }] },
      ],
    },
    {
      id: 'hm_08', phase: 'late', node: '山顶果林', title: '崖畔寒风歇脚',
      baseLog: '山顶夜间寒意更深，队伍在古宅廊檐下生起便携炭火箱避风。',
      baseLoot: [{ id: 'golden_pomelo', qty: 1 }], exploreGain: 2, fatigueCost: 10,
      branches: [
        { condition: { equipment: 'soft_blanket' }, tag: '软绒毯', triggerEquipment: 'soft_blanket', log: '铺好软绒毯充分歇息，大幅消解了长途登岭疲劳。', fatigueDelta: -7 },
        { condition: { equipment: 'warm_cloak' }, tag: '御寒披风', triggerEquipment: 'warm_cloak', log: '披风紧锁暖意，清晨迅速恢复饱满状态。', fatigueDelta: -6 },
      ],
    },
    {
      id: 'hm_09', phase: 'late', node: '古宅外庭', title: '庭前水池',
      baseLog: '古宅庭院一角留有一方引山泉汇成的小石池，水面清澈。',
      baseLoot: [{ id: 'pearl', qty: 1 }], exploreGain: 2, fatigueCost: 6,
      branches: [
        { condition: { equipment: 'durable_net' }, tag: '耐用捕鱼网', triggerEquipment: 'durable_net', log: '从山泉石池捞到罕见的耐寒鱼虾与珍稀贝壳。', bonusLoot: [{ id: 'trout', qty: 2 }, { id: 'seashell', qty: 2 }] },
        { condition: { talent: 'treasure_instinct' }, tag: '寻宝直觉', log: '从池角砖缝发现一只封存完好的铜盒旧物。', bonusLoot: [{ id: 'pond_relic', qty: 1 }] },
      ],
    },
    {
      id: 'hm_10', phase: 'late', node: '封闭储藏间', title: '后厨铜釜台',
      baseLog: '储藏间一侧连通古宅后厨，石台上保留着历代料理抄录的木牌。',
      baseLoot: [{ id: 'flour', qty: 2 }], exploreGain: 3, fatigueCost: 6,
      branches: [
        { condition: { branch: 'cooking', minCert: 3 }, tag: '烹饪高级证', log: '辨出木牌上记载的火候比例，顺手搜集到几张遗落宴席残页！', exploreBonus: 3, shardChance: 0.55 },
        { condition: { strategy: 'detour' }, tag: '探索岔路', log: '仔细检查灶台夹墙，翻出完整折好的宴席手稿碎片。', exploreBonus: 3, shardChance: 0.45 },
      ],
    },
    {
      id: 'hm_11', phase: 'late', node: '山顶果林', title: '后山野生茶丛',
      baseLog: '果林下坡长满高岭野生老茶树与香料丛。',
      baseLoot: [{ id: 'tea_leaf', qty: 3 }], exploreGain: 2, fatigueCost: 5,
      branches: [
        { condition: { personality: 'diligent' }, tag: '勤快性格', log: '顺道采收一大袋高岭野生茶与辣椒。', bonusLoot: [{ id: 'tea_leaf', qty: 2 }, { id: 'chili', qty: 2 }] },
        { condition: { personality: 'slow_warm' }, tag: '慢热性格', log: '沉稳地把背阴侧成熟金柚和老茶叶一起收齐。', bonusLoot: [{ id: 'golden_pomelo', qty: 1 }] },
      ],
    },
    {
      id: 'hm_12', phase: 'late', node: '高岭山道', title: '云海归途',
      baseLog: '晨光照散高岭云海，队伍满载珍稀果物与古宅记录下山返程。',
      baseLoot: [{ id: 'golden_pomelo', qty: 1 }], exploreGain: 2, fatigueCost: 4,
      branches: [
        { condition: { personality: 'independent' }, tag: '独立性格', log: '踏着稳健步伐率队返程，将物资分毫不差带回庄园。', fatigueDelta: -3 },
        { condition: { personality: 'clingy' }, tag: '黏人性格', log: '队友并肩而行一路轻快，返程毫无掉队疲劳。', fatigueDelta: -4 },
      ],
    },
  ]);

  return Object.freeze(templates);
}

export const MAP_EVENT_TEMPLATES = buildMapEventTemplates();

/** 判断咪芽是否可参加该地图探险 */
export function isPetEligibleForExpedition(pet, mapId, teamHasAdult = false) {
  if (!pet) return false;
  if (!canPetSwitchToTask(pet)) return false;
  if (pet.sick) return false;
  if ((pet.stamina ?? 0) < getPetDispatchMinStamina(pet)) return false;
  if (pet.stage === 'sprout' && !teamHasAdult) return false;
  return true;
}

function hashString32(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getAvailableForExp(state, itemId) {
  const stack = state.inventory?.[itemId];
  if (!stack) return 0;
  const rule = state.inventoryRules?.[itemId];
  if (rule?.mode === 'lock') return 0;
  const keep = rule?.mode === 'keep' ? Math.max(0, Number(rule.keepAmount) || 0) : 0;
  const total = (stack.normal || 0) + (stack.fine || 0) + (stack.prime || 0);
  const availTotal = Math.max(0, total - keep);
  return availTotal;
}

function isInvAvailableForExp(state, itemId, need = 1) {
  return getAvailableForExp(state, itemId) >= need;
}

/** 一键推荐探险队伍、补给与装备 */
export function recommendExpeditionTeam(state, mapId, goal = 'balanced') {
  const map = EXPEDITION_MAPS[mapId];
  if (!map) return { petIds: [], supplies: [], equipmentUids: [] };

  const idlePets = (state.pets || []).filter((p) => p.status === 'idle' && !p.sick && (p.stamina ?? 0) >= getPetDispatchMinStamina(p));
  const adults = idlePets.filter((p) => p.stage !== 'sprout');
  const sprouts = idlePets.filter((p) => p.stage === 'sprout');

  function scorePet(pet) {
    let score = (pet.stamina || 0) * 0.4;
    score += (pet.certs?.exploration || 0) * 20;
    if (mapId === 'stone_bridge' || mapId === 'distant_bay') score += (pet.certs?.husbandry || 0) * 15;
    if (mapId === 'pine_forest' || mapId === 'cloud_terrace' || mapId === 'shallow_creek') score += (pet.certs?.farming || 0) * 12;
    if (mapId === 'highland_manor') score += ((pet.certs?.exploration || 0) + (pet.certs?.cooking || 0)) * 12;
    if (goal === 'survey' && (pet.personality === 'curious' || pet.talents?.includes('born_explorer'))) score += 22;
    if (goal === 'treasure' && (pet.personality === 'careful' || pet.talents?.includes('treasure_instinct'))) score += 22;
    if (goal === 'gather' && (pet.personality === 'diligent' || pet.talents?.includes('harvest_hand'))) score += 22;
    return score;
  }

  adults.sort((a, b) => scorePet(b) - scorePet(a));
  const affordable = Math.floor(getAvailableForExp(state, 'ration') / Math.max(1, Math.round(map.hours / 6)));
  // 粮少时优先推荐可出发的队伍。断粮时仍给出最低补粮需求。
  const teamLimit = Math.max(1, Math.min(3, affordable));
  const chosen = adults.slice(0, teamLimit);
  if (chosen.length >= 1 && chosen.length < teamLimit && sprouts.length > 0 && map.hours <= 12) {
    chosen.push(sprouts[0]);
  }
  const petIds = chosen.map((p) => p.uid);

  const supplies = [];
  const candSupplies = mapId === 'pine_forest' || mapId === 'highland_manor' || mapId === 'cloud_terrace'
    ? ['torch', 'herb_trowel', 'peach_ration']
    : ['herb_trowel', 'torch', 'peach_ration'];
  for (const sId of candSupplies) {
    if (isInvAvailableForExp(state, sId, 1) && supplies.length < 2) {
      supplies.push(sId);
    }
  }

  const busyEqUids = new Set();
  for (const activeExp of state.expeditions?.active || []) {
    for (const u of activeExp.equipmentUids || []) busyEqUids.add(u);
  }

  const equipmentUids = [];
  const usedEq = (state.usedEquipment || []).filter((e) => !e.inUse && !busyEqUids.has(e.uid) && e.durability > 0);
  const preferOrder = (mapId === 'pine_forest' || mapId === 'highland_manor')
    ? ['warm_cloak', 'large_pack', 'soft_blanket', 'durable_net']
    : (mapId === 'stone_bridge' || mapId === 'distant_bay')
      ? ['durable_net', 'large_pack', 'soft_blanket', 'warm_cloak']
      : ['soft_blanket', 'large_pack', 'durable_net', 'warm_cloak'];

  for (const eqId of preferOrder) {
    if (equipmentUids.length >= 2) break;
    const existing = usedEq.find((e) => e.itemId === eqId && !equipmentUids.includes(e.uid));
    if (existing) {
      equipmentUids.push(existing.uid);
    } else if (isInvAvailableForExp(state, eqId, 1)) {
      equipmentUids.push(`inv:${eqId}`);
    }
  }

  return { petIds, supplies, equipmentUids };
}

/** 预览探险消耗、团队倍率与容量 */
export function previewExpeditionSetup(state, config) {
  const map = EXPEDITION_MAPS[config.mapId];
  if (!map) return { ok: false, reason: '未知地图' };
  const petCount = Math.max(0, Math.min(3, (config.petIds || []).length));
  if (petCount === 0) return { ok: false, reason: '至少需要选择 1 只咪芽' };

  const rationNeeded = petCount * Math.max(1, Math.round(map.hours / 6));
  const rationAvailable = getAvailableForExp(state, 'ration');
  const teamEfficiency = TEAM_EFFICIENCY_BY_SIZE[petCount] || 1.0;

  const selectedPets = (config.petIds || []).map((id) => (state.pets || []).find((p) => p.uid === id)).filter(Boolean);
  const hasBornExplorer = selectedPets.some((p) => (p.talents || []).includes('born_explorer'));
  const permLootBonus = state.expeditions?.maps?.highland_manor?.exploration >= 100 ? 1 : 0;
  const hasLargePack = (config.equipmentIds || []).includes('large_pack');
  const lootSlots = 6 + permLootBonus + (hasLargePack ? 2 : 0) + (hasBornExplorer ? 1 : 0);
  const durationHours = hasBornExplorer ? map.hours * 0.9 : map.hours;

  return {
    ok: rationAvailable >= rationNeeded,
    reason: rationAvailable >= rationNeeded ? null : `基础干粮不足（需 ${rationNeeded}，现有 ${rationAvailable}）`,
    rationNeeded,
    rationAvailable,
    teamEfficiency,
    lootSlots,
    durationHours,
  };
}

/** 格式化真实钟表时间（相对出发日或直接 HH:MM） */
export function formatClockHm(targetMs, baseDayMs = targetMs) {
  return dataMod.formatLocalClock(targetMs, baseDayMs, 'trip');
}

function matchesBranchCondition(cond, ctx) {
  if (!cond) return false;
  if (cond.personality && !ctx.pets.some((p) => p.personality === cond.personality)) return false;
  if (cond.branch && !ctx.pets.some((p) => (p.certs?.[cond.branch] || 0) >= (cond.minCert || 1))) return false;
  if (cond.talent && !ctx.pets.some((p) => (p.talents || []).includes(cond.talent))) return false;
  if (cond.supply && (ctx.supplyPool[cond.supply] || 0) <= 0) return false;
  if (cond.equipment && !ctx.equipmentList.some((e) => e.itemId === cond.equipment && e.durability > 0)) return false;
  if (cond.goal && ctx.goal !== cond.goal) return false;
  if (cond.strategy && ctx.strategy !== cond.strategy) return false;
  return true;
}

/**
 * 确定性结算一次探险并返回完整手账与收益数据（不直接突变外部状态）
 */
export function resolveExpedition(params) {
  const {
    mapId,
    pets = [],
    goal = 'balanced',
    strategy = 'safe',
    supplies = [],
    equipment = [],
    mapState = { exploration: 0, runs: 0, discoveredNodes: [], hiddenEggClaimed: false },
    collectedShards = [],
    ownedBlueprints = [],
    unlockedSeeds = [],
    unlockedFish = [],
    furniture = {},
    permBonuses = {},
    startMs,
    endMs,
    seed,
    runNumber = 1,
    tripNo = null,
  } = params;

  const map = EXPEDITION_MAPS[mapId];
  if (!map) throw new Error(`Unknown expedition map: ${mapId}`);

  const effectiveTripNo = Number.isInteger(tripNo) && tripNo > 0 ? tripNo : runNumber;
  const rngSeed = ((Number(seed) || 1) ^ hashString32(mapId) ^ Math.imul(effectiveTripNo, 2654435761)) >>> 0;
  const rng = createSeededRng(rngSeed);
  const teamMultiplier = TEAM_EFFICIENCY_BY_SIZE[Math.min(3, Math.max(1, pets.length))] || 1.0;

  // 统计当前已带补给与装备剩余耐久
  const supplyPool = {};
  for (const sId of supplies) {
    supplyPool[sId] = (supplyPool[sId] || 0) + 1;
  }
  const equipmentList = equipment.map((e) => ({ ...e }));
  const equipmentUsedCounts = {};
  const consumedSupplies = {};

  // 挑选 4 个事件（早/中/中/晚）从 12 个模板中不重复抽取
  const allEvents = MAP_EVENT_TEMPLATES.filter((t) => t.mapId === mapId);
  const earlyPool = allEvents.filter((t) => t.phase === 'early');
  const midPool = allEvents.filter((t) => t.phase === 'mid');
  const latePool = allEvents.filter((t) => t.phase === 'late');

  const pickedEvents = [];
  if (earlyPool.length) pickedEvents.push(rng.pick(earlyPool));
  if (midPool.length >= 2) {
    const firstMid = rng.pick(midPool);
    pickedEvents.push(firstMid);
    const secondMidPool = midPool.filter((e) => e.id !== firstMid.id);
    pickedEvents.push(rng.pick(secondMidPool));
  } else if (midPool.length) {
    pickedEvents.push(midPool[0]);
  }
  if (latePool.length) pickedEvents.push(rng.pick(latePool));

  const lootMap = {};
  function addLoot(id, qty) {
    if (!id || qty <= 0) return;
    lootMap[id] = (lootMap[id] || 0) + qty;
  }

  const logEntries = [];
  const durationMs = Math.max(60000, endMs - startMs);
  const petNames = pets.map((p) => p.name).join('、') || '咪芽';

  // 出发记录
  logEntries.push({
    timeMs: startMs,
    timeLabel: formatClockHm(startMs, startMs),
    title: '整装出发',
    text: `${petNames}携带补给进入${map.name}，目标「${EXPEDITION_GOALS[goal]?.name || goal}」。`,
    triggers: [],
  });

  let eventExploreBonus = 0;
  let totalFatigue = 0;
  const newNodes = [];
  const triggeredEvents = [];
  const shardsCandidateIds = [];
  const extraLootMultiplier = goal === 'gather' ? 1.3 : (goal === 'balanced' ? 1.1 : 1.0);

  // 家具加成检查
  const hasOrchardSwing = furniture.orchard_swing?.built;
  const orchardGatherBonus = hasOrchardSwing ? (furniture.orchard_swing.refined ? 0.07 : 0.04) : 0;
  const hasBridgeTank = furniture.bridge_tank?.built;
  const bridgeWaterFindBonus = hasBridgeTank ? (furniture.bridge_tank.refined ? 0.07 : 0.04) : 0;
  const hasPineHearth = furniture.pine_hearth?.built;
  const pineColdReduce = hasPineHearth ? (furniture.pine_hearth.refined ? 0.25 : 0.15) : 0;
  const hasCloudDeck = furniture.cloud_deck?.built;
  const cloudSurveyBonus = hasCloudDeck ? (furniture.cloud_deck.refined ? 0.10 : 0.05) : 0;
  const hasBayCabinet = furniture.bay_cabinet?.built;
  const bayRareBonus = hasBayCabinet ? (furniture.bay_cabinet.refined ? 0.05 : 0.03) : 0;
  const hasHighlandLamp = furniture.highland_lamp?.built;
  const highlandRouteBonus = hasHighlandLamp ? (furniture.highland_lamp.refined ? 0.08 : 0.05) : 0;
  const isWaterMap = mapId === 'shallow_creek' || mapId === 'stone_bridge' || mapId === 'distant_bay';

  for (let i = 0; i < pickedEvents.length; i++) {
    const ev = pickedEvents[i];
    const ratio = (i + 1) / (pickedEvents.length + 1);
    const evMs = Math.round(startMs + durationMs * ratio);
    triggeredEvents.push(ev.id);

    // 基础收益
    for (const b of ev.baseLoot || []) {
      const scaled = Math.max(1, Math.round(b.qty * teamMultiplier * extraLootMultiplier));
      addLoot(b.id, scaled);
    }
    if (orchardGatherBonus > 0 && rng.chance(orchardGatherBonus)) {
      const firstBase = ev.baseLoot?.[0];
      if (firstBase) addLoot(firstBase.id, 1);
    }
    if (bridgeWaterFindBonus > 0 && (isWaterMap || /水|池|滩|潭|潮|溪/.test(ev.node + ev.title)) && rng.chance(bridgeWaterFindBonus)) {
      const waterLoot = mapId === 'distant_bay' ? 'sea_shrimp' : (mapId === 'stone_bridge' ? 'loach' : 'crucian');
      addLoot(waterLoot, 1);
    }

    let evFatigue = ev.fatigueCost || 5;
    if (ev.title.includes('寒') || ev.title.includes('霜') || ev.title.includes('雪')) {
      evFatigue = Math.round(evFatigue * (1 - pineColdReduce));
    }

    const triggers = [];
    const branchTexts = [];
    const ctx = { pets, supplyPool, equipmentList, goal, strategy };

    for (const br of ev.branches || []) {
      if (!matchesBranchCondition(br.condition, ctx)) continue;

      // 策略约束：稳妥优先不主动耗材触发高风险，仅免费/减耗触发
      if (strategy === 'safe' && br.consumeSupply && br.condition?.strategy !== 'safe') {
        continue;
      }

      if (br.consumeSupply) {
        // 便当保温箱或省吃俭用天赋有机会免除补给消耗
        const bentoSave = furniture.bento_box?.built ? (furniture.bento_box.refined ? 0.08 : 0.05) : 0;
        const frugalSave = pets.some((p) => (p.talents || []).includes('frugal_traveler')) ? 0.15 : 0;
        if (!rng.chance(bentoSave + frugalSave)) {
          supplyPool[br.consumeSupply] -= 1;
          consumedSupplies[br.consumeSupply] = (consumedSupplies[br.consumeSupply] || 0) + 1;
        }
      }

      if (br.triggerEquipment) {
        const eq = equipmentList.find((e) => e.itemId === br.triggerEquipment && e.durability > 0);
        if (eq) {
          eq.durability -= 1;
          equipmentUsedCounts[eq.uid] = (equipmentUsedCounts[eq.uid] || 0) + 1;
        }
      }

      triggers.push(br.tag);
      branchTexts.push(br.log);
      for (const bl of br.bonusLoot || []) {
        addLoot(bl.id, bl.qty);
      }
      if (br.exploreBonus) eventExploreBonus += br.exploreBonus;
      if (br.fatigueDelta) evFatigue += br.fatigueDelta;
      if (br.discoverNode && !(mapState.discoveredNodes || []).includes(br.discoverNode) && !newNodes.includes(br.discoverNode)) {
        newNodes.push(br.discoverNode);
      }
      if (br.shardChance && rng.chance(br.shardChance)) {
        shardsCandidateIds.push(ev.id);
      }
    }

    if (ev.discoverNode && !(mapState.discoveredNodes || []).includes(ev.discoverNode) && !newNodes.includes(ev.discoverNode)) {
      if (goal === 'survey' || strategy === 'detour' || rng.chance(0.45 + highlandRouteBonus)) {
        newNodes.push(ev.discoverNode);
      }
    }

    totalFatigue += Math.max(1, evFatigue);
    logEntries.push({
      timeMs: evMs,
      timeLabel: formatClockHm(evMs, startMs),
      title: `${ev.node} · ${ev.title}`,
      text: [ev.baseLog, ...branchTexts].join(' '),
      triggers,
    });
  }

  // 检查大号行囊与软绒毯被动触发（若事件已消耗最后 1 点耐久，当趟仍享受其被动加成且不重复扣耐久）
  const baseLootSlots = 6 + (permBonuses.lootSlotBonus || 0);
  const largePack = equipmentList.find((e) => e.itemId === 'large_pack' && (e.durability > 0 || (equipmentUsedCounts[e.uid] || 0) > 0));
  const softBlanket = equipmentList.find((e) => e.itemId === 'soft_blanket' && (e.durability > 0 || (equipmentUsedCounts[e.uid] || 0) > 0));
  if (softBlanket && totalFatigue > 0) {
    const reducedFatigue = Math.round(totalFatigue * 0.70);
    if (reducedFatigue < totalFatigue) {
      totalFatigue = reducedFatigue;
      if (!equipmentUsedCounts[softBlanket.uid]) {
        softBlanket.durability -= 1;
        equipmentUsedCounts[softBlanket.uid] = 1;
      }
    }
  }

  // 前 3 次有效探险保底核心种苗
  const coreUnlocked = map.rewardType === 'crop'
    ? unlockedSeeds.includes(map.rewardSeedId)
    : unlockedFish.includes(map.rewardSeedId);

  const prevRuns = mapState.runs || 0;
  let coreGuaranteedThisRun = false;
  if (!coreUnlocked && prevRuns >= 2) {
    // 第 3 次 100% 保底
    addLoot(map.rewardSeedId, 1);
    coreGuaranteedThisRun = true;
  } else if (!coreUnlocked && rng.chance(0.55)) {
    addLoot(map.rewardSeedId, 1);
    coreGuaranteedThisRun = true;
  }

  const hasBornExplorer = pets.some((p) => (p.talents || []).includes('born_explorer'));

  // 计算探索度增量（首通 25%，重复基础 15%，survey +5，新地点/有效分支 +5，单次封顶 27%，带天生探险家 +15% 且封顶 30%）
  const exploreBefore = Math.min(100, mapState.exploration || 0);
  let deltaExplore = prevRuns === 0 ? 25 : 15;
  if (goal === 'survey') deltaExplore += 5;
  else if (goal === 'balanced') deltaExplore += 2;
  if (newNodes.length > 0 || eventExploreBonus >= 3) deltaExplore += 5;
  if (cloudSurveyBonus > 0 && goal === 'survey') deltaExplore += Math.round(deltaExplore * cloudSurveyBonus);
  if (pets.some((p) => p.personality === 'curious')) deltaExplore += Math.max(1, Math.round(deltaExplore * 0.08));
  if (hasBornExplorer) deltaExplore += Math.max(1, Math.round(deltaExplore * 0.15));
  deltaExplore = Math.min(hasBornExplorer ? 30 : 27, deltaExplore);
  const exploreAfter = Math.min(100, exploreBefore + deltaExplore);

  // 里程碑判定：25 / 50 / 75 / 100%
  const milestonesReached = [];
  let blueprintFound = null;
  const shardsGained = [];
  let hiddenEggFound = null;
  let permBonusUnlocked = false;

  function grantShardOrSubstitute(shardId) {
    if (!collectedShards.includes(shardId) && !shardsGained.includes(shardId)) {
      shardsGained.push(shardId);
    } else {
      // 重复残页自动转化为探险补给与材料，绝不占仓废品
      addLoot('peach_ration', 1);
      addLoot('torch', 1);
    }
  }

  if (exploreBefore < 25 && exploreAfter >= 25) {
    milestonesReached.push(25);
    addLoot(map.rewardSeedId, 2);
  }
  if (exploreBefore < 50 && exploreAfter >= 50) {
    milestonesReached.push(50);
    if (!ownedBlueprints.includes(map.blueprintId)) {
      blueprintFound = map.blueprintId;
    }
    if (mapId === 'highland_manor') {
      grantShardOrSubstitute('shard_chadian_3');
    }
  }
  if (exploreBefore < 75 && exploreAfter >= 75) {
    milestonesReached.push(75);
    const m75Shard = Object.values(SHARDS).find((s) => s.mapId === mapId && s.milestone === 75);
    if (m75Shard) grantShardOrSubstitute(m75Shard.id);
  }

  // 随机事件残页抽取（未收集的优先）
  if (shardsCandidateIds.length > 0) {
    const mapMissingShards = Object.values(SHARDS).filter(
      (s) => s.mapId === mapId && !collectedShards.includes(s.id) && !shardsGained.includes(s.id)
    );
    if (mapMissingShards.length > 0) {
      grantShardOrSubstitute(mapMissingShards[0].id);
    }
  }

  // 隐藏花色蛋（4% 基础，寻宝 8%，叠加最高 15%，100% 必保底）
  let eggChance = goal === 'treasure' ? 0.08 : 0.04;
  if (pets.some((p) => (p.talents || []).includes('treasure_instinct'))) eggChance += 0.04;
  if (pets.some((p) => p.personality === 'careful')) eggChance += 0.02;
  eggChance += bayRareBonus;
  eggChance = Math.min(0.15, eggChance);

  if (exploreBefore < 100 && exploreAfter >= 100) {
    milestonesReached.push(100);
    permBonusUnlocked = true;
    if (mapId === 'highland_manor') {
      grantShardOrSubstitute('shard_guigang_3');
    }
    if (!mapState.hiddenEggClaimed) {
      hiddenEggFound = map.hiddenCoatId;
    } else {
      // 提前获得者 100% 时改为获得额外隐藏蛋或稀有珍珠
      if (rng.chance(0.5)) hiddenEggFound = map.hiddenCoatId;
      else addLoot('pearl', 2);
    }
  } else if (!mapState.hiddenEggClaimed && rng.chance(eggChance)) {
    hiddenEggFound = map.hiddenCoatId;
  }

  // 如果满 100% 之后仍在继续刷图，仍有概率发现额外蛋或材料
  if (exploreBefore >= 100 && !hiddenEggFound && rng.chance(eggChance * 0.5)) {
    hiddenEggFound = map.hiddenCoatId;
  }

  // 容量上限裁剪（保留全部高价值珍稀物品：种苗、珍珠、旧物）
  const maxLootSlots = baseLootSlots + (largePack ? 2 : 0) + (hasBornExplorer ? 1 : 0);
  const lootEntries = Object.entries(lootMap).map(([id, qty]) => ({ id, qty }));
  if (largePack && !equipmentUsedCounts[largePack.uid] && lootEntries.length > baseLootSlots) {
    largePack.durability -= 1;
    equipmentUsedCounts[largePack.uid] = 1;
  }
  lootEntries.sort((a, b) => {
    const itemA = ITEMS[a.id] || {};
    const itemB = ITEMS[b.id] || {};
    const prioA = (itemA.rare ? 1000 : 0) + (itemA.subCategory === 'seed' || itemA.subCategory === 'fry' ? 500 : 0) + (itemA.sellPrice || 0);
    const prioB = (itemB.rare ? 1000 : 0) + (itemB.subCategory === 'seed' || itemB.subCategory === 'fry' ? 500 : 0) + (itemB.sellPrice || 0);
    return prioB - prioA;
  });
  const keptLoot = {};
  for (const entry of lootEntries.slice(0, maxLootSlots)) {
    keptLoot[entry.id] = entry.qty;
  }

  // 计算每只咪芽返程体力消耗与生病小概率
  const petFatigueById = {};
  const sickPetIds = [];
  const clingyBonus = (pets.length >= 2 && pets.some((p) => p.personality === 'clingy')) ? 0.85 : 1.0;
  const warmheartedFatigueMul = pets.some((p) => p.personality === 'warmhearted') ? 0.90 : 1.0;
  const warmheartedSickMul = pets.some((p) => p.personality === 'warmhearted') ? 0.50 : 1.0;
  const creekRegen = furniture.creek_bed?.built ? (furniture.creek_bed.refined ? 0.12 : 0.08) : 0;
  const warmQuiltReduce = furniture.warm_quilt?.built ? (furniture.warm_quilt.refined ? 0.08 : 0.05) : 0;

  for (const pet of pets) {
    const rawLoss = Math.max(2, Math.round(totalFatigue * 0.5 * clingyBonus * warmheartedFatigueMul * (1 - creekRegen)));
    petFatigueById[pet.uid] = rawLoss;
    const baseSick = strategy === 'safe' ? 0.02 : 0.04;
    const sickProb = Math.max(0.005, baseSick * (1 - warmQuiltReduce) * warmheartedSickMul);
    if (rng.chance(sickProb)) {
      sickPetIds.push(pet.uid);
    }
  }

  const returnSpecials = summarizeExpeditionRewards(
    { mapId, hiddenEggFound, blueprintFound, shardsGained, permBonusUnlocked, loot: {} },
    { isHistorical: true },
  ).specials;
  const returnLootSummary = [
    ...returnSpecials,
    ...Object.entries(keptLoot).map(([id, qty]) => `${ITEMS[id]?.name || id}×${qty}`),
  ].join('、') || '无额外物资';

  logEntries.push({
    timeMs: endMs,
    timeLabel: formatClockHm(endMs, startMs),
    title: '平安返回庄园',
    text: `带回：${returnLootSummary}。探索度 ${exploreBefore}% → ${exploreAfter}%。`,
    triggers: [],
  });

  const summary = {
    mapId,
    mapName: map.name,
    runNumber,
    tripNo: effectiveTripNo,
    petNames: pets.map((p) => p.name),
    goalName: EXPEDITION_GOALS[goal]?.name || goal,
    strategyName: EXPEDITION_STRATEGIES[strategy]?.name || strategy,
    startMs,
    endMs,
    timeRangeLabel: `${formatClockHm(startMs, startMs)} — ${formatClockHm(endMs, startMs)}`,
    routeNodes: [...new Set(pickedEvents.map((e) => e.node))],
    explorationBefore: exploreBefore,
    explorationAfter: exploreAfter,
    newNodes,
    loot: keptLoot,
    consumedSupplies,
    equipmentUsedCounts,
    milestonesReached,
    shardsGained,
    blueprintFound,
    hiddenEggFound,
    permBonusUnlocked,
    coreGuaranteedThisRun,
  };

  return {
    summary,
    logEntries,
    loot: keptLoot,
    consumedSupplies,
    equipmentUsedCounts,
    explorationBefore: exploreBefore,
    explorationAfter: exploreAfter,
    newNodes,
    triggeredEvents,
    milestonesReached,
    shardsGained,
    blueprintFound,
    hiddenEggFound,
    permBonusUnlocked,
    petFatigueById,
    sickPetIds,
    xpGained: Math.round(map.hours * 2 + deltaExplore * 1.5),
  };
}
