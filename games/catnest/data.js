/**
 * 《猫窝物语》核心静态数据与反查字典 (Pure ES Module, Zero External Dependencies)
 * 严格遵循第 7 版终审合稿与封板数值框架：
 * - 32 种作物 / 5 种肥料 / 3 档品质 (1.0 / 1.25 / 1.6)
 * - 12 种牧场动物 / 4 阶段寿命 / 6 种性格 / 诱虫箱 4 级 / 饲料槽 3 级
 * - 15 种三池水产 / 4 种鱼饵 / 6 种池塘事件
 * - 24 种标准加工品 + 8 副产物 + 独立饲料鱼饵与织造手作配方
 * - 44 道菜谱（零断层、零对话、1-5 星熟练度、明确成本与售价计算）
 * - 7 张探险地图 / 9 张宴席残页 / 24 件两级共享家具 / 4 系 16 级学院 / 8 条职业线
 * - 完整 ITEMS 统一物品字典与 getItemUsages(itemId) 用途反查
 */

export const SAVE_VERSION = 1;

/** 庄园 Lv.1 ~ Lv.30 累计经验门槛 */
export const LEVEL_XP_THRESHOLDS = Object.freeze([
  0,      // Lv.1
  30,     // Lv.2
  80,     // Lv.3
  160,    // Lv.4
  270,    // Lv.5
  420,    // Lv.6
  620,    // Lv.7
  880,    // Lv.8
  1200,   // Lv.9
  1600,   // Lv.10
  2100,   // Lv.11
  2700,   // Lv.12
  3450,   // Lv.13
  4350,   // Lv.14
  5400,   // Lv.15
  6650,   // Lv.16
  8100,   // Lv.17
  9750,   // Lv.18
  11600,  // Lv.19
  13700,  // Lv.20
  16100,  // Lv.21
  18800,  // Lv.22
  21800,  // Lv.23
  25100,  // Lv.24
  28700,  // Lv.25
  32600,  // Lv.26
  36800,  // Lv.27
  41300,  // Lv.28
  46100,  // Lv.29
  51200,  // Lv.30
]);

export function getLevelForXp(xp) {
  const safe = Math.max(0, Math.floor(Number(xp) || 0));
  let lvl = 1;
  for (let i = 1; i < LEVEL_XP_THRESHOLDS.length; i++) {
    if (safe >= LEVEL_XP_THRESHOLDS[i]) lvl = i + 1;
    else break;
  }
  return lvl;
}

export function getPetSlotLimits(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  if (lv >= 30) return { station: 8, job: 4, expeditionTeams: 3 };
  if (lv >= 25) return { station: 6, job: 3, expeditionTeams: 2 };
  if (lv >= 20) return { station: 5, job: 3, expeditionTeams: 2 };
  if (lv >= 15) return { station: 4, job: 2, expeditionTeams: 2 };
  if (lv >= 10) return { station: 3, job: 2, expeditionTeams: 1 };
  if (lv >= 6) return { station: 2, job: 1, expeditionTeams: 1 };
  return { station: 1, job: 1, expeditionTeams: 1 };
}

/** 三档品质（加工按加权不复利） */
export const QUALITIES = Object.freeze({
  normal: Object.freeze({ id: 'normal', name: '普通', multiplier: 1.0, weight: 0 }),
  fine: Object.freeze({ id: 'fine', name: '精选', multiplier: 1.25, weight: 1 }),
  prime: Object.freeze({ id: 'prime', name: '特级', multiplier: 1.6, weight: 2 }),
});

const clockTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const calendarDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const relativeDate = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });

// 跨天看本地日历。即使只差一分钟，过了午夜也要写明是明天。
function calendarDay(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function formatLocalClock(targetMs, referenceMs, context = 'live') {
  const target = new Date(targetMs);
  if (!Number.isFinite(targetMs) || !Number.isFinite(target.getTime())) return '--:--';
  const time = clockTime.format(target);
  const days = calendarDay(target) - calendarDay(new Date(referenceMs));
  // 当天直接写钟点，跨天写明相对日或日期；手账相对于出发日。
  if (days === 0) return time;
  if (context === 'trip') {
    if (days === 1) return `次日 ${time}`;
  } else if (Math.abs(days) <= 2) {
    return `${relativeDate.format(days, 'day')} ${time}`;
  }
  return `${calendarDate.format(target)} ${time}`;
}

// 时长统一短单位 h/m，冒号仅用于钟点。先按分钟取整，避免显示 1h60m。
export function formatDurationMinutes(totalMin) {
  const total = Math.max(0, Math.round(totalMin));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return (hours ? `${hours}h` : '') + (minutes || !hours ? `${minutes}m` : '');
}

export function formatHoursShort(hours) {
  return hours > 0 ? formatDurationMinutes(Math.max(1, Math.round(hours * 60))) : '即时';
}

/** 餐厅实际烹饪速度倍率（基础耗时压缩至 1/3，20m/40m/1h40m/2h/4h/8h/12h/16h 匹配菜园节奏） */
export const COOK_TIME_FACTOR = 1 / 3;
/** 餐厅大锅连做每多 1 锅的增量耗时系数（第 2~8 锅每锅仅增 45% 时间） */
export const MULTI_BATCH_EXTRA_FACTOR = 0.45;
/** 餐厅「双倍加料」参数：耗时不变，额外原料按 1.15 倍直卖价折入菜价并提升精品/特级概率（清库存不膨胀） */
export const DOUBLE_INGREDIENT_VALUE_MULT = 1.15;
export const DOUBLE_INGREDIENT_FINE_BONUS = 0.12;
export const DOUBLE_INGREDIENT_PRIME_BONUS = 0.04;
/** 餐厅橱窗单格与备餐柜容量上限 */
export const SHOWCASE_SLOT_CAPACITY = 160;
export const PREP_CABINET_CAPACITY = 64;

export function getRecipeCookHours(recipe, batches = 1) {
  if (!recipe) return 1 / 3;
  const b = Math.max(1, Math.floor(Number(batches) || 1));
  const base = Math.max(1 / 3, (Number(recipe.hours) || 1) * COOK_TIME_FACTOR);
  const mult = b <= 1 ? 1 : (1 + (b - 1) * MULTI_BATCH_EXTRA_FACTOR);
  return Math.round(base * mult * 60) / 60;
}

export function getMaxCookBatches(masteryTier) {
  return masteryTier?.batchUnlock ? 8 : 4;
}

/** 餐厅防糊与恒温保温参数（保底 6 小时，超时变 7 折糊菜仍可端出，Lv.3 可买恒温保温永久防糊） */
export const STOVE_BURN_MIN_HOURS = 6;
export const STOVE_BURN_COOK_MULT = 2;
export const STOVE_BURNED_DISCOUNT = 0.7;
export const STOVE_WARMER_UNLOCK = Object.freeze({
  unlockLevel: 3,
  cost: 1200,
  name: '恒温保温灶具',
});

/** 鱼塘按养殖时长的基础产出曲线（匹配菜园节奏） */
export const POND_OUTPUT_CURVE = Object.freeze({
  1: 2,
  2: 3,
  3: 4,
  5: 5,
  6: 6,
  12: 12,
  24: 20,
  48: 32,
});

export function getPondOutputForHours(hours) {
  if (POND_OUTPUT_CURVE[hours] !== undefined) return POND_OUTPUT_CURVE[hours];
  return Math.max(2, Math.round((Number(hours) || 1) * 1.1));
}

/** 诱虫箱「快满」阈值（达到 75% 或距满箱仅剩 1 轮即提醒） */
export function getInsectBoxAlertThreshold(cap, per6h = 2) {
  const safeCap = Math.max(1, Math.floor(Number(cap) || 8));
  const safeStep = Math.max(1, Math.floor(Number(per6h) || 2));
  return Math.max(1, Math.min(Math.max(1, safeCap - safeStep), Math.ceil(safeCap * 0.75)));
}

/** 统一批次产出曲线 */
export const BATCH_OUTPUT_CURVE = Object.freeze({
  1: 2,
  2: 4,
  5: 9,
  6: 11,
  12: 20,
  24: 36,
  36: 50,
  48: 64,
});

export function getBatchOutputForHours(hours) {
  if (BATCH_OUTPUT_CURVE[hours] !== undefined) return BATCH_OUTPUT_CURVE[hours];
  return Math.max(1, Math.round(hours * 1.5));
}

/** 32 种作物 */
export const CROPS = Object.freeze({
  // 主粮与饲料 6
  wheat: Object.freeze({ id: 'wheat', name: '小麦', group: 'grain', unlockLevel: 1, baseHours: 1, batches: [1, 2, 6, 12, 24], seedBuyPrice: 2, sellPrice: 6, rare: false }),
  rice: Object.freeze({ id: 'rice', name: '香稻', group: 'grain', unlockLevel: 1, baseHours: 1, batches: [1, 2, 6, 12, 24], seedBuyPrice: 2, sellPrice: 6, rare: false }),
  forage: Object.freeze({ id: 'forage', name: '嫩牧草', group: 'grain', unlockLevel: 1, baseHours: 1, batches: [1, 2, 6, 12, 24], seedBuyPrice: 2, sellPrice: 6, rare: false }),
  corn: Object.freeze({ id: 'corn', name: '玉米', group: 'grain', unlockLevel: 2, baseHours: 2, batches: [2, 6, 12, 24], seedBuyPrice: 3, sellPrice: 7, rare: false }),
  soybean: Object.freeze({ id: 'soybean', name: '黄豆', group: 'grain', unlockLevel: 4, baseHours: 6, batches: [6, 12, 24], seedBuyPrice: 4, sellPrice: 9, rare: false }),
  buckwheat: Object.freeze({ id: 'buckwheat', name: '荞麦', group: 'grain', unlockLevel: 5, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 12, rare: false }),

  // 园蔬 8
  cabbage: Object.freeze({ id: 'cabbage', name: '小白菜', group: 'veggie', unlockLevel: 1, baseHours: 1, batches: [1, 2, 6, 12, 24], seedBuyPrice: 2, sellPrice: 6, rare: false }),
  tomato: Object.freeze({ id: 'tomato', name: '番茄', group: 'veggie', unlockLevel: 2, baseHours: 2, batches: [2, 6, 12, 24], seedBuyPrice: 3, sellPrice: 8, rare: false }),
  carrot: Object.freeze({ id: 'carrot', name: '胡萝卜', group: 'veggie', unlockLevel: 2, baseHours: 2, batches: [2, 6, 12, 24], seedBuyPrice: 3, sellPrice: 8, rare: false }),
  pumpkin: Object.freeze({ id: 'pumpkin', name: '南瓜', group: 'veggie', unlockLevel: 3, baseHours: 5, batches: [5, 12, 24], seedBuyPrice: 4, sellPrice: 9, rare: false }),
  potato: Object.freeze({ id: 'potato', name: '土豆', group: 'veggie', unlockLevel: 4, baseHours: 6, batches: [6, 12, 24], seedBuyPrice: 4, sellPrice: 9, rare: false }),
  eggplant: Object.freeze({ id: 'eggplant', name: '茄子', group: 'veggie', unlockLevel: 6, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 12, rare: false }),
  pepper: Object.freeze({ id: 'pepper', name: '青椒', group: 'veggie', unlockLevel: 6, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 12, rare: false }),
  lotus_root: Object.freeze({ id: 'lotus_root', name: '莲藕', group: 'veggie', unlockLevel: 7, baseHours: 24, batches: [24, 36], seedBuyPrice: 7, sellPrice: 16, rare: false }),

  // 瓜果与糖料 6
  sugarcane: Object.freeze({ id: 'sugarcane', name: '甘蔗', group: 'fruit', unlockLevel: 3, baseHours: 5, batches: [5, 12, 24], seedBuyPrice: 4, sellPrice: 9, rare: false }),
  strawberry: Object.freeze({ id: 'strawberry', name: '草莓', group: 'fruit', unlockLevel: 3, baseHours: 5, batches: [5, 12, 24], seedBuyPrice: 4, sellPrice: 10, rare: false }),
  melon: Object.freeze({ id: 'melon', name: '甜瓜', group: 'fruit', unlockLevel: 5, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 12, rare: false }),
  peach: Object.freeze({ id: 'peach', name: '蜜桃', group: 'fruit', unlockLevel: 6, baseHours: 12, batches: [12, 24], seedBuyPrice: 6, sellPrice: 13, rare: false }),
  plum: Object.freeze({ id: 'plum', name: '青梅', group: 'fruit', unlockLevel: 7, baseHours: 24, batches: [24, 36], seedBuyPrice: 7, sellPrice: 15, rare: false }),
  grape: Object.freeze({ id: 'grape', name: '葡萄', group: 'fruit', unlockLevel: 8, baseHours: 24, batches: [24, 36], seedBuyPrice: 8, sellPrice: 17, rare: false }),

  // 香料与菌菇 7
  scallion: Object.freeze({ id: 'scallion', name: '葱', group: 'spice', unlockLevel: 2, baseHours: 2, batches: [2, 6, 12, 24], seedBuyPrice: 3, sellPrice: 7, rare: false }),
  ginger: Object.freeze({ id: 'ginger', name: '姜', group: 'spice', unlockLevel: 4, baseHours: 6, batches: [6, 12, 24], seedBuyPrice: 4, sellPrice: 9, rare: false }),
  shiitake: Object.freeze({ id: 'shiitake', name: '香菇', group: 'spice', unlockLevel: 4, baseHours: 6, batches: [6, 12, 24], seedBuyPrice: 4, sellPrice: 10, rare: false }),
  sesame: Object.freeze({ id: 'sesame', name: '芝麻', group: 'spice', unlockLevel: 5, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 11, rare: false }),
  garlic: Object.freeze({ id: 'garlic', name: '蒜', group: 'spice', unlockLevel: 6, baseHours: 12, batches: [12, 24], seedBuyPrice: 5, sellPrice: 11, rare: false }),
  chili: Object.freeze({ id: 'chili', name: '辣椒', group: 'spice', unlockLevel: 7, baseHours: 24, batches: [24, 36], seedBuyPrice: 7, sellPrice: 15, rare: false }),
  tea_leaf: Object.freeze({ id: 'tea_leaf', name: '茶叶', group: 'spice', unlockLevel: 8, baseHours: 24, batches: [24, 36], seedBuyPrice: 8, sellPrice: 18, rare: false }),

  // 探险珍稀 5
  creek_mint: Object.freeze({ id: 'creek_mint', name: '溪薄荷', group: 'rare', unlockLevel: 3, baseHours: 6, batches: [6, 12, 24], seedBuyPrice: 18, sellPrice: 24, rare: true, sourceMapId: 'shallow_creek' }),
  red_pear: Object.freeze({ id: 'red_pear', name: '赤梨', group: 'rare', unlockLevel: 5, baseHours: 12, batches: [12, 24], seedBuyPrice: 24, sellPrice: 30, rare: true, sourceMapId: 'red_orchard' }),
  mist_mushroom: Object.freeze({ id: 'mist_mushroom', name: '雾松菌', group: 'rare', unlockLevel: 10, baseHours: 24, batches: [24, 36], seedBuyPrice: 32, sellPrice: 42, rare: true, sourceMapId: 'pine_forest' }),
  purple_rice: Object.freeze({ id: 'purple_rice', name: '紫穗米', group: 'rare', unlockLevel: 13, baseHours: 36, batches: [36, 48], seedBuyPrice: 40, sellPrice: 54, rare: true, sourceMapId: 'cloud_terrace' }),
  golden_pomelo: Object.freeze({ id: 'golden_pomelo', name: '金心柚', group: 'rare', unlockLevel: 20, baseHours: 48, batches: [48], seedBuyPrice: 52, sellPrice: 70, rare: true, sourceMapId: 'highland_manor' }),
});

/** 5 种肥料 */
/** 作物生虫时的生长速度倍率（不停长，仅减缓 25%）与未喷杀虫剂时的生虫概率 */
export const PLOT_BUG_GROWTH_RATE = 0.75;
export const PLOT_BUG_CHANCE = 0.4;

export const FERTILIZERS = Object.freeze({
  basic_compost: Object.freeze({ id: 'basic_compost', name: '基础堆肥', unlockLevel: 1, buyPrice: 8, sellPrice: 4, yieldBonus: 0.10, fineBonus: 0, primeBonus: 0, waterNeedFactor: 1.0, rareSeedBonus: 0, desc: '本批产量 +10%' }),
  harvest_fert: Object.freeze({ id: 'harvest_fert', name: '丰收肥', unlockLevel: 2, buyPrice: 16, sellPrice: 8, yieldBonus: 0.25, fineBonus: 0, primeBonus: 0, waterNeedFactor: 1.0, rareSeedBonus: 0, desc: '本批产量 +25%' }),
  quality_fert: Object.freeze({ id: 'quality_fert', name: '优选肥', unlockLevel: 3, buyPrice: 20, sellPrice: 10, yieldBonus: 0, fineBonus: 0.15, primeBonus: 0.05, waterNeedFactor: 1.0, rareSeedBonus: 0, desc: '精选率 +15%，特级率 +5%' }),
  slow_fert: Object.freeze({ id: 'slow_fert', name: '缓释肥', unlockLevel: 4, buyPrice: 18, sellPrice: 9, yieldBonus: 0.05, fineBonus: 0, primeBonus: 0, waterNeedFactor: 0.5, rareSeedBonus: 0, desc: '所需浇水次数 -50%' }),
  breeding_fert: Object.freeze({ id: 'breeding_fert', name: '育种肥', unlockLevel: 5, buyPrice: 24, sellPrice: 12, yieldBonus: 0, fineBonus: 0.05, primeBonus: 0, waterNeedFactor: 1.0, rareSeedBonus: 0.25, desc: '珍稀作物额外留种率 +25%' }),
});

/** 12 种牧场动物 */
export const ANIMALS = Object.freeze({
  chicken: Object.freeze({ id: 'chicken', name: '芦花鸡', category: 'poultry', diet: 'poultry', unlockLevel: 1, cycleHours: 2, productId: 'egg', qtyPerCycle: 1, buyPrice: 120, lifeDays: [1, 7, 25, 35] }),
  duck: Object.freeze({ id: 'duck', name: '青头鸭', category: 'poultry', diet: 'poultry', unlockLevel: 3, cycleHours: 5, productId: 'duck_egg', qtyPerCycle: 1, buyPrice: 260, lifeDays: [1, 8, 30, 42] }),
  quail: Object.freeze({ id: 'quail', name: '花背鹌鹑', category: 'poultry', diet: 'poultry', unlockLevel: 4, cycleHours: 6, productId: 'quail_egg', qtyPerCycle: 1, buyPrice: 340, lifeDays: [1, 7, 25, 35] }),
  goose: Object.freeze({ id: 'goose', name: '白羽鹅', category: 'poultry', diet: 'poultry', unlockLevel: 7, cycleHours: 12, productId: 'goose_egg', qtyPerCycle: 1, buyPrice: 680, lifeDays: [2, 12, 45, 70] }),
  cow: Object.freeze({ id: 'cow', name: '黑斑奶牛', category: 'herbivore', diet: 'herbivore', unlockLevel: 3, cycleHours: 6, productId: 'milk', qtyPerCycle: 1, buyPrice: 480, lifeDays: [2, 14, 60, 100] }),
  goat: Object.freeze({ id: 'goat', name: '长耳奶羊', category: 'herbivore', diet: 'herbivore', unlockLevel: 5, cycleHours: 12, productId: 'goat_milk', qtyPerCycle: 1, buyPrice: 720, lifeDays: [2, 12, 50, 80] }),
  buffalo: Object.freeze({ id: 'buffalo', name: '灰角水牛', category: 'herbivore', diet: 'herbivore', unlockLevel: 7, cycleHours: 24, productId: 'buffalo_milk', qtyPerCycle: 1, buyPrice: 1200, lifeDays: [3, 18, 80, 130] }),
  rabbit: Object.freeze({ id: 'rabbit', name: '雪团兔', category: 'rabbit', diet: 'rabbit', unlockLevel: 5, cycleHours: 12, productId: 'rabbit_fur', qtyPerCycle: 2, buyPrice: 620, lifeDays: [1, 10, 40, 60] }),
  sheep: Object.freeze({ id: 'sheep', name: '卷毛绵羊', category: 'herbivore', diet: 'herbivore', unlockLevel: 6, cycleHours: 24, productId: 'wool', qtyPerCycle: 4, buyPrice: 850, lifeDays: [2, 14, 60, 90] }),
  cashmere_goat: Object.freeze({ id: 'cashmere_goat', name: '短尾绒山羊', category: 'herbivore', diet: 'herbivore', unlockLevel: 8, cycleHours: 24, productId: 'cashmere', qtyPerCycle: 3, buyPrice: 1350, lifeDays: [2, 14, 60, 90] }),
  alpaca: Object.freeze({ id: 'alpaca', name: '栗色羊驼', category: 'herbivore', diet: 'herbivore', unlockLevel: 9, cycleHours: 36, productId: 'alpaca_wool', qtyPerCycle: 3, buyPrice: 1900, lifeDays: [3, 18, 80, 130] }),
  bee_hive: Object.freeze({ id: 'bee_hive', name: '金腹蜂群', category: 'bee', diet: 'bee', unlockLevel: 6, cycleHours: 12, productId: 'honey', qtyPerCycle: 1, buyPrice: 780, lifeDays: [1, 10, 45, 75] }),
});

export const ANIMAL_PRODUCTS = Object.freeze({
  egg: Object.freeze({ id: 'egg', name: '鸡蛋', sellPrice: 8, unlockLevel: 1 }),
  duck_egg: Object.freeze({ id: 'duck_egg', name: '鸭蛋', sellPrice: 18, unlockLevel: 3 }),
  quail_egg: Object.freeze({ id: 'quail_egg', name: '鹌鹑蛋', sellPrice: 20, unlockLevel: 4 }),
  goose_egg: Object.freeze({ id: 'goose_egg', name: '鹅蛋', sellPrice: 44, unlockLevel: 7 }),
  milk: Object.freeze({ id: 'milk', name: '牛奶', sellPrice: 22, unlockLevel: 3 }),
  goat_milk: Object.freeze({ id: 'goat_milk', name: '羊奶', sellPrice: 46, unlockLevel: 5 }),
  buffalo_milk: Object.freeze({ id: 'buffalo_milk', name: '水牛奶', sellPrice: 96, unlockLevel: 7 }),
  rabbit_fur: Object.freeze({ id: 'rabbit_fur', name: '兔绒', sellPrice: 23, unlockLevel: 5 }),
  wool: Object.freeze({ id: 'wool', name: '羊毛', sellPrice: 24, unlockLevel: 6 }),
  cashmere: Object.freeze({ id: 'cashmere', name: '短绒', sellPrice: 34, unlockLevel: 8 }),
  alpaca_wool: Object.freeze({ id: 'alpaca_wool', name: '驼绒', sellPrice: 54, unlockLevel: 9 }),
  honey: Object.freeze({ id: 'honey', name: '蜂蜜', sellPrice: 48, unlockLevel: 6 }),
});

export const ANIMAL_STAGES = Object.freeze({
  juvenile: Object.freeze({ id: 'juvenile', name: '幼年期', yieldFactor: 0, fineBonus: 0, desc: '幼年期（暂不产）' }),
  young: Object.freeze({ id: 'young', name: '青年期', yieldFactor: 1.0, fineBonus: 0, desc: '青年期（100%产量）' }),
  prime: Object.freeze({ id: 'prime', name: '盛年期', yieldFactor: 1.15, fineBonus: 0.12, desc: '盛年期（115%产量）' }),
  elder: Object.freeze({ id: 'elder', name: '老年期', yieldFactor: 0.75, fineBonus: 0.05, desc: '老年期（75%产量）' }),
});

export const ANIMAL_AGED_OUT = Object.freeze({
  id: 'aged_out',
  name: '养老期',
  yieldFactor: 0.50,
  desc: '养老期（超寿命上限 50%产量）',
});

export const ANIMAL_PERSONALITIES = Object.freeze({
  greedy: Object.freeze({ id: 'greedy', name: '贪吃', feedFactor: 1.10, yieldBonus: 0.12, cleanDecayFactor: 1.0, fineWhenCleanBonus: 0, sickFactor: 1.0, desc: '多消耗 10% 口粮，产量 +12%' }),
  gentle: Object.freeze({ id: 'gentle', name: '温顺', feedFactor: 1.0, yieldBonus: 0, cleanDecayFactor: 0.80, fineWhenCleanBonus: 0, sickFactor: 0.90, desc: '清洁下降慢 20%，生病概率 -10%' }),
  tidy: Object.freeze({ id: 'tidy', name: '爱干净', feedFactor: 1.0, yieldBonus: 0, cleanDecayFactor: 1.0, fineWhenCleanBonus: 0.12, sickFactor: 1.0, desc: '清洁 ≥60% 时精选率 +12%' }),
  hardy: Object.freeze({ id: 'hardy', name: '健壮', feedFactor: 1.0, yieldBonus: 0, cleanDecayFactor: 1.0, fineWhenCleanBonus: 0, sickFactor: 0.55, desc: '生病概率 -45%' }),
  slow_bloom: Object.freeze({ id: 'slow_bloom', name: '慢热', feedFactor: 1.0, yieldBonus: 0, cleanDecayFactor: 1.0, fineWhenCleanBonus: 0, sickFactor: 1.0, youngFactor: 0.9, primeFineBonus: 0.18, desc: '青年期产量 90%，盛年期精选率 +18%' }),
  affectionate: Object.freeze({ id: 'affectionate', name: '亲人', feedFactor: 1.0, yieldBonus: 0.06, cleanDecayFactor: 1.0, fineWhenCleanBonus: 0.05, sickFactor: 1.0, desc: '有小宠驻场牧场时产量 +6%，清洁 ≥60% 时精选率 +5%' }),
});

/** 牧场动物幼年促长道具（商店→工具→庄园护理） */
export const ANIMAL_GROWTH_ITEMS = Object.freeze({
  animal_growth_tonic: Object.freeze({
    id: 'animal_growth_tonic',
    name: '幼崽促长剂',
    unlockLevel: 1,
    buyPrice: 30,
    sellPrice: 12,
    growthHours: 12,
    desc: '幼年动物成长推进 12h，加快成年产出',
  }),
  animal_growth_elixir: Object.freeze({
    id: 'animal_growth_elixir',
    name: '强效促长膏',
    unlockLevel: 3,
    buyPrice: 75,
    sellPrice: 30,
    growthHours: 36,
    desc: '幼年动物成长推进 36h，大幅缩短成年等待',
  }),
});

/** 诱虫箱 4 级（独立于防虫剂） */
export const INSECT_BOX_LEVELS = Object.freeze([
  Object.freeze({ level: 1, name: '简易诱虫箱', per6h: 2, cap: 8, upgradeCost: 0 }),
  Object.freeze({ level: 2, name: '双层诱虫箱', per6h: 4, cap: 16, upgradeCost: 800 }),
  Object.freeze({ level: 3, name: '庭院诱虫箱', per6h: 6, cap: 24, upgradeCost: 2000 }),
  Object.freeze({ level: 4, name: '大型诱虫箱', per6h: 8, cap: 48, upgradeCost: 4500 }),
]);

/** 牧场自动饲料槽 3 级（须花钱解锁，手动填粮入槽，绝不私自翻仓库） */
export const FEED_TROUGH_LEVELS = Object.freeze([
  Object.freeze({ level: 1, name: '基础自动槽', hours: 48, cap: 40, unlockLevel: 3, upgradeCost: 1200 }),
  Object.freeze({ level: 2, name: '扩展自动槽', hours: 72, cap: 80, unlockLevel: 3, upgradeCost: 2400 }),
  Object.freeze({ level: 3, name: '大型自动槽', hours: 120, cap: 160, unlockLevel: 3, upgradeCost: 6000 }),
]);

/** 专属动物饲料选项（每份 = 6h 或 24h） */
export const ANIMAL_DIET_ITEMS = Object.freeze({
  herbivore: Object.freeze([
    { itemId: 'forage', hours: 6, fineBonus: 0 },
    { itemId: 'hay_bundle', hours: 24, fineBonus: 0 },
    { itemId: 'fine_hay_bundle', hours: 24, fineBonus: 0.10 },
  ]),
  poultry: Object.freeze([
    { itemId: 'live_bug', hours: 6, fineBonus: 0.08 },
    { itemId: 'grain_poultry_feed', hours: 6, fineBonus: 0 },
    { itemId: 'nutri_poultry_feed', hours: 6, fineBonus: 0.12 },
  ]),
  rabbit: Object.freeze([
    { itemId: 'cabbage', hours: 6, fineBonus: 0 },
    { itemId: 'carrot', hours: 6, fineBonus: 0.10 },
    { itemId: 'veggie_basket', hours: 24, fineBonus: 0.05 },
  ]),
  bee: Object.freeze([
    { itemId: 'sugar_water', hours: 6, fineBonus: 0 },
    { itemId: 'nectar', hours: 6, fineBonus: 0.04 },
    { itemId: 'rich_nectar', hours: 6, fineBonus: 0.10 },
  ]),
});

export const POND_CLEAN_COST = 3;
export const POND_PURIFIER_HOURS = 48;
export const POND_MATURE_SPOIL_MIN_HOURS = 24;
export const POND_DIRTY_PENALTY_HOURS = 48;
export const POND_DIRTY_SPOIL_HOURS = 96;

/** 三级鱼塘（每池默认自带 2 个养殖位，可扩建至 6 位，费用与菜园节奏对齐） */
export const POND_POOLS = Object.freeze({
  shallow: Object.freeze({ id: 'shallow', name: '浅水池', waterHours: 12, unlockLevel: 2, unlockCost: 0, maxSlots: 6, slotCosts: [0, 0, 240, 600, 1400, 2800] }),
  flowing: Object.freeze({ id: 'flowing', name: '活水塘', waterHours: 16, unlockLevel: 5, unlockCost: 500, maxSlots: 6, slotCosts: [0, 0, 500, 1200, 2400, 4200] }),
  deep_sea: Object.freeze({ id: 'deep_sea', name: '深水咸水池', waterHours: 24, unlockLevel: 7, unlockCost: 1500, maxSlots: 6, slotCosts: [0, 0, 1000, 2200, 4000, 6500] }),
});

/** 15 种三池水产（养殖时长减半以跟上菜园节奏） */
export const AQUATICS = Object.freeze({
  // 浅水 5
  crucian: Object.freeze({ id: 'crucian', name: '鲫鱼', pool: 'shallow', unlockLevel: 2, hours: 1, baitType: 'herb', acceptBaits: ['herb_bait'], fryBuyPrice: 6, sellPrice: 14, baseWeightKg: 0.8, rare: false, isFish: true }),
  river_shrimp: Object.freeze({ id: 'river_shrimp', name: '河虾', pool: 'shallow', unlockLevel: 2, hours: 1, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 6, sellPrice: 14, baseWeightKg: 0.15, rare: false, isFish: false }),
  carp: Object.freeze({ id: 'carp', name: '鲤鱼', pool: 'shallow', unlockLevel: 3, hours: 3, baitType: 'herb', acceptBaits: ['herb_bait'], fryBuyPrice: 10, sellPrice: 28, baseWeightKg: 2.2, rare: false, isFish: true }),
  loach: Object.freeze({ id: 'loach', name: '泥鳅', pool: 'shallow', unlockLevel: 4, hours: 3, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 12, sellPrice: 32, baseWeightKg: 0.35, rare: false, isFish: true }),
  river_snail: Object.freeze({ id: 'river_snail', name: '田螺', pool: 'shallow', unlockLevel: 4, hours: 3, baitType: 'herb', acceptBaits: ['herb_bait'], fryBuyPrice: 10, sellPrice: 26, baseWeightKg: 0.25, rare: false, isFish: false }),

  // 活水 5
  bass: Object.freeze({ id: 'bass', name: '鲈鱼', pool: 'flowing', unlockLevel: 5, hours: 6, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 20, sellPrice: 58, baseWeightKg: 1.6, rare: false, isFish: true }),
  ayu: Object.freeze({ id: 'ayu', name: '香鱼', pool: 'flowing', unlockLevel: 5, hours: 6, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 20, sellPrice: 58, baseWeightKg: 0.5, rare: false, isFish: true }),
  trout: Object.freeze({ id: 'trout', name: '鳟鱼', pool: 'flowing', unlockLevel: 6, hours: 6, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 24, sellPrice: 64, baseWeightKg: 2.0, rare: false, isFish: true }),
  river_crab: Object.freeze({ id: 'river_crab', name: '河蟹', pool: 'flowing', unlockLevel: 6, hours: 6, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 24, sellPrice: 66, baseWeightKg: 0.45, rare: false, isFish: false }),
  silver_loach: Object.freeze({ id: 'silver_loach', name: '银鳅', pool: 'flowing', unlockLevel: 7, hours: 12, baitType: 'meat', acceptBaits: ['bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 44, sellPrice: 118, baseWeightKg: 0.75, rare: true, sourceMapId: 'stone_bridge', isFish: true }),

  // 深海 5
  sea_shrimp: Object.freeze({ id: 'sea_shrimp', name: '海虾', pool: 'deep_sea', unlockLevel: 7, hours: 6, baitType: 'seafood', acceptBaits: ['seafood_bait', 'bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 28, sellPrice: 72, baseWeightKg: 0.3, rare: false, isFish: false }),
  clam: Object.freeze({ id: 'clam', name: '蛤蜊', pool: 'deep_sea', unlockLevel: 7, hours: 12, baitType: 'herb', acceptBaits: ['herb_bait'], fryBuyPrice: 30, sellPrice: 88, baseWeightKg: 0.4, rare: false, isFish: false }),
  yellow_croaker: Object.freeze({ id: 'yellow_croaker', name: '黄鱼', pool: 'deep_sea', unlockLevel: 8, hours: 12, baitType: 'seafood', acceptBaits: ['seafood_bait', 'bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 38, sellPrice: 112, baseWeightKg: 1.4, rare: false, isFish: true }),
  squid: Object.freeze({ id: 'squid', name: '鱿鱼', pool: 'deep_sea', unlockLevel: 8, hours: 12, baitType: 'seafood', acceptBaits: ['seafood_bait', 'bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 40, sellPrice: 116, baseWeightKg: 1.8, rare: false, isFish: false }),
  star_bream: Object.freeze({ id: 'star_bream', name: '星斑鲷', pool: 'deep_sea', unlockLevel: 16, hours: 24, baitType: 'seafood', acceptBaits: ['seafood_bait', 'bug_meat_bait', 'shrimp_meat_bait'], fryBuyPrice: 76, sellPrice: 220, baseWeightKg: 4.5, rare: true, sourceMapId: 'distant_bay', isFish: true }),
});

/** 鱼饵参数 */
export const BAITS = Object.freeze({
  herb_bait: Object.freeze({ id: 'herb_bait', name: '草团素饵', baitType: 'herb', unlockLevel: 2, buyPrice: 10, sellPrice: 5, giantBonus: 0, kingBonus: 0 }),
  bug_meat_bait: Object.freeze({ id: 'bug_meat_bait', name: '虫肉荤饵', baitType: 'meat', unlockLevel: 2, buyPrice: 12, sellPrice: 6, giantBonus: 0, kingBonus: 0 }),
  shrimp_meat_bait: Object.freeze({ id: 'shrimp_meat_bait', name: '虾香荤饵', baitType: 'meat', unlockLevel: 4, buyPrice: 14, sellPrice: 7, giantBonus: 0.02, kingBonus: 0 }),
  seafood_bait: Object.freeze({ id: 'seafood_bait', name: '深海特级饵', baitType: 'seafood', unlockLevel: 7, buyPrice: 18, sellPrice: 9, giantBonus: 0.08, kingBonus: 0.01 }),
});

export const POND_EVENTS = Object.freeze([
  Object.freeze({ id: 'feeding_frenzy', name: '鱼群抢食', desc: '水产产量额外 +1' }),
  Object.freeze({ id: 'weed_bloom', name: '水草疯长', desc: '收获水产时额外获得水草 ×2' }),
  Object.freeze({ id: 'pearl_shell', name: '贝壳藏珠', desc: '收获时额外获得珍珠 ×1' }),
  Object.freeze({ id: 'wild_fry', name: '野生鱼苗混入', desc: '额外获得一份同池常见鱼苗' }),
  Object.freeze({ id: 'giant_shadow', name: '巨物踪迹', desc: '水质良好时大幅提高巨型与鱼王概率' }),
  Object.freeze({ id: 'pond_relic', name: '塘底旧物', desc: '捞到塘底旧物 ×1' }),
]);

/** 8 种高频副产物（归属材料/副产，不占 24 种标准加工图鉴；米糠与麦麸亦支持商店直购） */
export const BYPRODUCTS = Object.freeze({
  rice_bran: Object.freeze({ id: 'rice_bran', name: '米糠', sellPrice: 3, buyPrice: 6, unlockLevel: 1 }),
  wheat_bran: Object.freeze({ id: 'wheat_bran', name: '麦麸', sellPrice: 3, buyPrice: 6, unlockLevel: 1 }),
  shrimp_crumbs: Object.freeze({ id: 'shrimp_crumbs', name: '虾干碎', sellPrice: 5, unlockLevel: 4 }),
  seashell: Object.freeze({ id: 'seashell', name: '贝壳', sellPrice: 6, unlockLevel: 2 }),
  waterweed: Object.freeze({ id: 'waterweed', name: '水草', sellPrice: 4, unlockLevel: 1 }),
  live_bug: Object.freeze({ id: 'live_bug', name: '活虫', sellPrice: 5, buyPrice: 10, unlockLevel: 1 }),
  pearl: Object.freeze({ id: 'pearl', name: '珍珠', sellPrice: 38, unlockLevel: 4 }),
  pond_relic: Object.freeze({ id: 'pond_relic', name: '塘底旧物', sellPrice: 26, unlockLevel: 2 }),
});

/** 24 种标准加工品（14 初级 + 2 补齐 + 8 复合；提速 2~3 倍以跟上种菜消耗） */
export const PROCESSED_GOODS = Object.freeze({
  // 初级 14
  flour: Object.freeze({ id: 'flour', name: '面粉', tier: 'primary', line: 'food', unlockLevel: 1, hours: 0.5, outputQty: 2, ingredients: [{ id: 'wheat', qty: 2 }], byproducts: [{ id: 'wheat_bran', qty: 2 }], sellPrice: 9 }),
  corn_grits: Object.freeze({ id: 'corn_grits', name: '玉米糁', tier: 'primary', line: 'food', unlockLevel: 2, hours: 0.5, outputQty: 2, ingredients: [{ id: 'corn', qty: 2 }], byproducts: [], sellPrice: 10 }),
  sugar: Object.freeze({ id: 'sugar', name: '白糖', tier: 'primary', line: 'food', unlockLevel: 3, hours: 1, outputQty: 2, ingredients: [{ id: 'sugarcane', qty: 2 }], byproducts: [], sellPrice: 13 }),
  butter: Object.freeze({ id: 'butter', name: '黄油', tier: 'primary', line: 'food', unlockLevel: 3, hours: 1, outputQty: 2, ingredients: [{ id: 'milk', qty: 2 }], byproducts: [], sellPrice: 29 }),
  tofu: Object.freeze({ id: 'tofu', name: '豆腐', tier: 'primary', line: 'food', unlockLevel: 4, hours: 1, outputQty: 2, ingredients: [{ id: 'soybean', qty: 2 }], byproducts: [], sellPrice: 13 }),
  soy_sauce: Object.freeze({ id: 'soy_sauce', name: '酱油', tier: 'primary', line: 'food', unlockLevel: 4, hours: 1, outputQty: 2, ingredients: [{ id: 'soybean', qty: 2 }, { id: 'wheat', qty: 1 }], byproducts: [], sellPrice: 18 }),
  dried_shrimp: Object.freeze({ id: 'dried_shrimp', name: '虾干', tier: 'primary', line: 'food', unlockLevel: 4, hours: 1, outputQty: 2, ingredients: [{ id: 'river_shrimp', qty: 2 }], byproducts: [{ id: 'shrimp_crumbs', qty: 1 }], sellPrice: 19 }),
  sesame_oil: Object.freeze({ id: 'sesame_oil', name: '芝麻油', tier: 'primary', line: 'food', unlockLevel: 5, hours: 1, outputQty: 2, ingredients: [{ id: 'sesame', qty: 2 }], byproducts: [], sellPrice: 16 }),
  fresh_cheese: Object.freeze({ id: 'fresh_cheese', name: '鲜酪', tier: 'primary', line: 'food', unlockLevel: 5, hours: 1, outputQty: 2, ingredients: [{ id: 'goat_milk', qty: 2 }], byproducts: [], sellPrice: 58 }),
  buckwheat_flour: Object.freeze({ id: 'buckwheat_flour', name: '荞麦粉', tier: 'primary', line: 'food', unlockLevel: 5, hours: 1, outputQty: 2, ingredients: [{ id: 'buckwheat', qty: 2 }], byproducts: [], sellPrice: 17 }),
  dried_fruit: Object.freeze({ id: 'dried_fruit', name: '果干', tier: 'primary', line: 'food', unlockLevel: 6, hours: 2, outputQty: 2, ingredients: [{ id: 'peach', qty: 2 }], byproducts: [], sellPrice: 19 }),
  yarn: Object.freeze({ id: 'yarn', name: '绒线', tier: 'primary', line: 'craft', unlockLevel: 6, hours: 0.5, outputQty: 1, ingredients: [{ id: 'wool', qty: 2 }], byproducts: [], sellPrice: 56 }),
  light_cream: Object.freeze({ id: 'light_cream', name: '淡奶油', tier: 'primary', line: 'food', unlockLevel: 7, hours: 2, outputQty: 2, ingredients: [{ id: 'buffalo_milk', qty: 2 }], byproducts: [], sellPrice: 118 }),
  dried_clam: Object.freeze({ id: 'dried_clam', name: '贝干', tier: 'primary', line: 'food', unlockLevel: 7, hours: 2, outputQty: 2, ingredients: [{ id: 'clam', qty: 2 }], byproducts: [{ id: 'seashell', qty: 1 }], sellPrice: 108 }),

  // 补齐 2
  salted_duck_egg: Object.freeze({ id: 'salted_duck_egg', name: '咸鸭蛋', tier: 'primary', line: 'food', unlockLevel: 3, hours: 1, outputQty: 2, ingredients: [{ id: 'duck_egg', qty: 2 }], byproducts: [], sellPrice: 24 }),
  aged_cheese: Object.freeze({ id: 'aged_cheese', name: '浓乳酪', tier: 'primary', line: 'food', unlockLevel: 7, hours: 3, outputQty: 2, ingredients: [{ id: 'buffalo_milk', qty: 2 }, { id: 'milk', qty: 1 }], byproducts: [], sellPrice: 136 }),

  // 复合 8
  puff_pastry: Object.freeze({ id: 'puff_pastry', name: '起酥面皮', tier: 'compound', line: 'compound', unlockLevel: 3, hours: 2, outputQty: 2, ingredients: [{ id: 'flour', qty: 2 }, { id: 'butter', qty: 1 }], byproducts: [], sellPrice: 32 }),
  mushroom_shrimp_broth: Object.freeze({ id: 'mushroom_shrimp_broth', name: '菌虾高汤', tier: 'compound', line: 'compound', unlockLevel: 4, hours: 2, outputQty: 2, ingredients: [{ id: 'dried_shrimp', qty: 1 }, { id: 'shiitake', qty: 2 }, { id: 'ginger', qty: 1 }], byproducts: [], sellPrice: 34 }),
  fruit_jam: Object.freeze({ id: 'fruit_jam', name: '浓缩果酱', tier: 'compound', line: 'compound', unlockLevel: 5, hours: 2, outputQty: 2, ingredients: [{ id: 'strawberry', qty: 3 }, { id: 'sugar', qty: 1 }], byproducts: [], sellPrice: 30 }),
  peach_ration: Object.freeze({ id: 'peach_ration', name: '蜜桃干粮', tier: 'compound', line: 'compound', unlockLevel: 6, hours: 2, outputQty: 2, ingredients: [{ id: 'dried_fruit', qty: 1 }, { id: 'flour', qty: 2 }, { id: 'honey', qty: 1 }], byproducts: [], sellPrice: 54, buyPrice: 95 }),
  aged_sauce: Object.freeze({ id: 'aged_sauce', name: '陈酿酱汁', tier: 'compound', line: 'compound', unlockLevel: 7, hours: 4, outputQty: 2, ingredients: [{ id: 'soy_sauce', qty: 2 }, { id: 'plum', qty: 2 }, { id: 'sugar', qty: 1 }], byproducts: [], sellPrice: 52 }),
  seafood_broth: Object.freeze({ id: 'seafood_broth', name: '海味浓汤', tier: 'compound', line: 'compound', unlockLevel: 7, hours: 4, outputQty: 2, ingredients: [{ id: 'dried_clam', qty: 1 }, { id: 'mushroom_shrimp_broth', qty: 1 }], byproducts: [], sellPrice: 88 }),
  tea_cream_filling: Object.freeze({ id: 'tea_cream_filling', name: '茶香奶馅', tier: 'compound', line: 'compound', unlockLevel: 8, hours: 4, outputQty: 2, ingredients: [{ id: 'light_cream', qty: 1 }, { id: 'tea_leaf', qty: 2 }, { id: 'sugar', qty: 1 }], byproducts: [], sellPrice: 102 }),
  soft_fleece: Object.freeze({ id: 'soft_fleece', name: '软绒布', tier: 'compound', line: 'craft', unlockLevel: 8, hours: 1, outputQty: 1, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'cashmere', qty: 1 }], byproducts: [], sellPrice: 104 }),
});

/** 独立饲料、鱼饵、肥料与副产回收配方（不占厨灶/加工图鉴，可随时或短队列生产） */
export const FEED_AND_BAIT_RECIPES = Object.freeze({
  rice_milling: Object.freeze({ id: 'rice_milling', name: '米糠', category: 'byproduct', unlockLevel: 1, hours: 0.5, outputId: 'rice_bran', outputQty: 4, ingredients: [{ id: 'rice', qty: 2 }] }),
  wheat_milling: Object.freeze({ id: 'wheat_milling', name: '麦麸', category: 'byproduct', unlockLevel: 1, hours: 0.5, outputId: 'wheat_bran', outputQty: 4, ingredients: [{ id: 'wheat', qty: 2 }] }),
  hay_bundle: Object.freeze({ id: 'hay_bundle', name: '干草束', category: 'feed', unlockLevel: 3, hours: 0.25, outputId: 'hay_bundle', outputQty: 1, ingredients: [{ id: 'forage', qty: 4 }] }),
  fine_hay_bundle: Object.freeze({ id: 'fine_hay_bundle', name: '优质干草束', category: 'feed', unlockLevel: 3, hours: 0.25, outputId: 'fine_hay_bundle', outputQty: 1, ingredients: [{ id: 'forage', qty: 4 }, { id: 'corn', qty: 1 }] }),
  grain_poultry_feed: Object.freeze({ id: 'grain_poultry_feed', name: '谷物禽料(麦)', category: 'feed', unlockLevel: 1, hours: 0.25, outputId: 'grain_poultry_feed', outputQty: 3, ingredients: [{ id: 'wheat', qty: 2 }] }),
  grain_poultry_feed_corn: Object.freeze({ id: 'grain_poultry_feed_corn', name: '谷物禽料(玉)', category: 'feed', unlockLevel: 2, hours: 0.25, outputId: 'grain_poultry_feed', outputQty: 3, ingredients: [{ id: 'corn', qty: 2 }] }),
  nutri_poultry_feed: Object.freeze({ id: 'nutri_poultry_feed', name: '营养禽料', category: 'feed', unlockLevel: 1, hours: 0.25, outputId: 'nutri_poultry_feed', outputQty: 4, ingredients: [{ id: 'live_bug', qty: 2 }, { id: 'wheat', qty: 2 }] }),
  veggie_basket: Object.freeze({ id: 'veggie_basket', name: '蔬菜篮', category: 'feed', unlockLevel: 5, hours: 0.25, outputId: 'veggie_basket', outputQty: 1, ingredients: [{ id: 'carrot', qty: 2 }, { id: 'cabbage', qty: 2 }] }),
  sugar_water: Object.freeze({ id: 'sugar_water', name: '糖水', category: 'feed', unlockLevel: 6, hours: 0.25, outputId: 'sugar_water', outputQty: 3, ingredients: [{ id: 'sugar', qty: 1 }] }),
  nectar: Object.freeze({ id: 'nectar', name: '花蜜', category: 'feed', unlockLevel: 6, hours: 0.25, outputId: 'nectar', outputQty: 3, ingredients: [{ id: 'strawberry', qty: 2 }] }),
  rich_nectar: Object.freeze({ id: 'rich_nectar', name: '浓花蜜', category: 'feed', unlockLevel: 6, hours: 0.25, outputId: 'rich_nectar', outputQty: 4, ingredients: [{ id: 'nectar', qty: 2 }, { id: 'sugar', qty: 1 }] }),
  herb_bait_weed: Object.freeze({ id: 'herb_bait_weed', name: '草团素饵(水草)', category: 'bait', unlockLevel: 2, hours: 0.25, outputId: 'herb_bait', outputQty: 2, ingredients: [{ id: 'rice_bran', qty: 1 }, { id: 'waterweed', qty: 1 }] }),
  herb_bait_forage: Object.freeze({ id: 'herb_bait_forage', name: '草团素饵(牧草)', category: 'bait', unlockLevel: 2, hours: 0.25, outputId: 'herb_bait', outputQty: 2, ingredients: [{ id: 'rice_bran', qty: 1 }, { id: 'forage', qty: 1 }] }),
  herb_bait_wheat_bran: Object.freeze({ id: 'herb_bait_wheat_bran', name: '草团素饵(麦麸)', category: 'bait', unlockLevel: 2, hours: 0.25, outputId: 'herb_bait', outputQty: 2, ingredients: [{ id: 'wheat_bran', qty: 1 }, { id: 'forage', qty: 1 }] }),
  bug_meat_bait: Object.freeze({ id: 'bug_meat_bait', name: '虫肉荤饵', category: 'bait', unlockLevel: 2, hours: 0.25, outputId: 'bug_meat_bait', outputQty: 3, ingredients: [{ id: 'live_bug', qty: 2 }, { id: 'rice_bran', qty: 1 }] }),
  shrimp_meat_bait: Object.freeze({ id: 'shrimp_meat_bait', name: '虾香荤饵', category: 'bait', unlockLevel: 4, hours: 0.25, outputId: 'shrimp_meat_bait', outputQty: 3, ingredients: [{ id: 'shrimp_crumbs', qty: 1 }, { id: 'rice_bran', qty: 1 }] }),
  seafood_bait: Object.freeze({ id: 'seafood_bait', name: '深海特级饵', category: 'bait', unlockLevel: 7, hours: 0.5, outputId: 'seafood_bait', outputQty: 6, ingredients: [{ id: 'dried_shrimp', qty: 1 }, { id: 'seashell', qty: 2 }, { id: 'corn_grits', qty: 1 }] }),
  basic_compost_craft: Object.freeze({ id: 'basic_compost_craft', name: '基础堆肥', category: 'fertilizer', unlockLevel: 1, hours: 0.25, outputId: 'basic_compost', outputQty: 2, ingredients: [{ id: 'waterweed', qty: 1 }, { id: 'wheat_bran', qty: 1 }] }),
  harvest_fert_craft: Object.freeze({ id: 'harvest_fert_craft', name: '丰收肥', category: 'fertilizer', unlockLevel: 2, hours: 0.5, outputId: 'harvest_fert', outputQty: 2, ingredients: [{ id: 'seashell', qty: 1 }, { id: 'forage', qty: 2 }, { id: 'wheat_bran', qty: 1 }] }),
  anti_bug_powder_craft: Object.freeze({ id: 'anti_bug_powder_craft', name: '杀虫剂', category: 'tool', unlockLevel: 1, hours: 0.25, outputId: 'anti_bug_powder', outputQty: 2, ingredients: [{ id: 'waterweed', qty: 1 }, { id: 'forage', qty: 1 }] }),
  ration_craft: Object.freeze({ id: 'ration_craft', name: '基础干粮', category: 'supply', unlockLevel: 3, hours: 0.25, outputId: 'ration', outputQty: 3, ingredients: [{ id: 'wheat', qty: 2 }, { id: 'corn', qty: 1 }] }),
  relic_dismantle: Object.freeze({ id: 'relic_dismantle', name: '火把', category: 'byproduct', unlockLevel: 2, hours: 0.5, outputId: 'torch', outputQty: 1, extraOutputs: [{ id: 'yarn', qty: 1 }], ingredients: [{ id: 'pond_relic', qty: 1 }] }),
});

export const EXPEDITION_SUPPLY_IDS = Object.freeze(['torch', 'herb_trowel', 'peach_ration']);

/** 4 件探险装备（按实际触发扣耐久） */
export const EXPEDITION_EQUIPMENT = Object.freeze({
  soft_blanket: Object.freeze({ id: 'soft_blanket', name: '软绒毯', unlockLevel: 3, maxDurability: 3, hours: 2, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], buyPrice: 160, sellPrice: 80, desc: '返程疲劳降低 30%（每次生效扣 1 耐久）' }),
  durable_net: Object.freeze({ id: 'durable_net', name: '耐用捕鱼网', unlockLevel: 5, maxDurability: 3, hours: 3, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'cashmere', qty: 1 }], buyPrice: 260, sellPrice: 120, desc: '水域额外捕捞一次（每次生效扣 1 耐久）' }),
  large_pack: Object.freeze({ id: 'large_pack', name: '大号行囊', unlockLevel: 6, maxDurability: 5, hours: 4, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 1 }], buyPrice: 420, sellPrice: 200, desc: '带回容量 +2 格（每次生效扣 1 耐久）' }),
  warm_cloak: Object.freeze({ id: 'warm_cloak', name: '御寒披风', unlockLevel: 8, maxDurability: 4, hours: 4, ingredients: [{ id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], buyPrice: 460, sellPrice: 220, desc: '抵消寒冷事件损耗并开放御寒分支（每次生效扣 1 耐久）' }),
});

/** 探险补给与庄园耗材 */
export const EXPEDITION_SUPPLIES = Object.freeze({
  ration: Object.freeze({ id: 'ration', name: '基础干粮', unlockLevel: 3, buyPrice: 10, sellPrice: 4, desc: '探险每只消耗 1 份/6h' }),
  torch: Object.freeze({ id: 'torch', name: '火把', unlockLevel: 3, buyPrice: 24, sellPrice: 10, desc: '探索暗道、洞穴与夜间岔路' }),
  herb_trowel: Object.freeze({ id: 'herb_trowel', name: '采药铲', unlockLevel: 3, buyPrice: 28, sellPrice: 12, desc: '挖掘完整珍稀植株与种苗' }),
  water_purifier: Object.freeze({ id: 'water_purifier', name: '净水剂', unlockLevel: 2, buyPrice: 14, sellPrice: 6, desc: '恢复鱼塘水质，延长清塘周期' }),
  anti_bug_powder: Object.freeze({ id: 'anti_bug_powder', name: '杀虫剂', unlockLevel: 1, buyPrice: 12, sellPrice: 5, desc: '喷洒后清除虫害，且本批作物成熟前不再长虫' }),
  pet_medicine: Object.freeze({ id: 'pet_medicine', name: '宠物药剂', unlockLevel: 1, buyPrice: 40, sellPrice: 16, desc: '治疗生病咪芽或生病动物' }),
});

// 付费照料与屏幕整数读数一致，防止刷新一次就再次扣钱。
export function isPetCareFull(pet, action) {
  if (action === 'clean') return Math.round(pet.cleanliness) >= 100;
  const happy = Math.round(pet.happiness) >= 100;
  return action === 'play' ? happy : happy && Math.round(pet.stamina) >= pet.maxStamina;
}

/** 小宠基础照料收费，金币不足时免费兜底。 */
export const PET_BASIC_CARE_COSTS = Object.freeze({
  feed: 8,
  clean: 6,
  play: 0,
});

/** 小宠专属好物（吃 / 洗 / 玩三系共 15 种，商店→小宠栏购买） */
export const PET_CARE_ITEMS = Object.freeze({
  // 美食系（5种）
  dried_fish: Object.freeze({ id: 'dried_fish', name: '小鱼干', careAction: 'feed', unlockLevel: 1, buyPrice: 12, sellPrice: 5, stamina: 50, clean: 0, mood: 15, growthHours: 1, desc: '喂食：体力 +50 · 心情 +15 · 成长 +1h' }),
  pet_warm_milk: Object.freeze({ id: 'pet_warm_milk', name: '温热羊奶', careAction: 'feed', unlockLevel: 1, buyPrice: 18, sellPrice: 7, stamina: 70, clean: 0, mood: 20, growthHours: 1.5, desc: '喂食：体力 +70 · 心情 +20 · 成长 +1h30m' }),
  catnip_treat: Object.freeze({ id: 'catnip_treat', name: '猫薄荷冻干', careAction: 'feed', unlockLevel: 1, buyPrice: 26, sellPrice: 11, stamina: 100, clean: 0, mood: 25, growthHours: 2, desc: '喂食：体力回满 · 心情 +25 · 成长 +2h' }),
  salmon_mousse: Object.freeze({ id: 'salmon_mousse', name: '三文鱼慕斯罐头', careAction: 'feed', unlockLevel: 2, buyPrice: 36, sellPrice: 15, stamina: 100, clean: 0, mood: 45, growthHours: 3, desc: '喂食：体力回满 · 心情 +45 · 成长 +3h' }),
  cream_tuna_bowl: Object.freeze({ id: 'cream_tuna_bowl', name: '奶油金枪鱼豪华餐', careAction: 'feed', unlockLevel: 4, buyPrice: 58, sellPrice: 24, stamina: 100, clean: 15, mood: 70, growthHours: 4, desc: '喂食：体力回满 · 心情 +70 · 洁净 +15 · 成长 +4h' }),
  // 洗浴系（5种）
  paw_wipes: Object.freeze({ id: 'paw_wipes', name: '洋甘菊湿巾', careAction: 'clean', unlockLevel: 1, buyPrice: 10, sellPrice: 4, stamina: 0, clean: 65, mood: 10, growthHours: 0.5, desc: '洗浴：洁净 +65 · 心情 +10 · 成长 +30m' }),
  herb_bath_salt: Object.freeze({ id: 'herb_bath_salt', name: '香草浴盐', careAction: 'clean', unlockLevel: 1, buyPrice: 14, sellPrice: 6, stamina: 0, clean: 100, mood: 15, growthHours: 1, desc: '洗浴：洁净回满 · 心情 +15 · 成长 +1h' }),
  soft_brush: Object.freeze({ id: 'soft_brush', name: '软毛梳刷', careAction: 'clean', unlockLevel: 1, buyPrice: 24, sellPrice: 10, stamina: 0, clean: 100, mood: 25, growthHours: 2, desc: '洗浴：洁净回满 · 心情 +25 · 成长 +2h' }),
  oat_shampoo: Object.freeze({ id: 'oat_shampoo', name: '燕麦泡泡沐浴露', careAction: 'clean', unlockLevel: 2, buyPrice: 34, sellPrice: 14, stamina: 15, clean: 100, mood: 40, growthHours: 3, desc: '洗浴：洁净回满 · 心情 +40 · 体力 +15 · 成长 +3h' }),
  rose_spa_set: Object.freeze({ id: 'rose_spa_set', name: '玫瑰温泉SPA套组', careAction: 'clean', unlockLevel: 4, buyPrice: 54, sellPrice: 22, stamina: 30, clean: 100, mood: 65, growthHours: 4, desc: '洗浴：洁净回满 · 心情 +65 · 体力 +30 · 成长 +4h' }),
  // 玩具系（5种）
  yarn_wand: Object.freeze({ id: 'yarn_wand', name: '毛线逗猫棒', careAction: 'play', unlockLevel: 1, buyPrice: 14, sellPrice: 6, stamina: 15, clean: 0, mood: 100, growthHours: 1, desc: '逗乐：心情回满 · 体力 +15 · 成长 +1h' }),
  catnip_mouse: Object.freeze({ id: 'catnip_mouse', name: '薄荷绒布鼠', careAction: 'play', unlockLevel: 1, buyPrice: 20, sellPrice: 8, stamina: 22, clean: 0, mood: 100, growthHours: 1.5, desc: '逗乐：心情回满 · 体力 +22 · 成长 +1h30m' }),
  bell_ball: Object.freeze({ id: 'bell_ball', name: '铃铛绒球', careAction: 'play', unlockLevel: 1, buyPrice: 26, sellPrice: 11, stamina: 30, clean: 0, mood: 100, growthHours: 2, desc: '逗乐：心情回满 · 体力 +30 · 成长 +2h' }),
  feather_teaser: Object.freeze({ id: 'feather_teaser', name: '彩羽弹力杆', careAction: 'play', unlockLevel: 2, buyPrice: 38, sellPrice: 16, stamina: 45, clean: 0, mood: 100, growthHours: 3, desc: '逗乐：心情回满 · 体力 +45 · 成长 +3h' }),
  music_carousel: Object.freeze({ id: 'music_carousel', name: '八音盒转转乐', careAction: 'play', unlockLevel: 4, buyPrice: 56, sellPrice: 23, stamina: 65, clean: 15, mood: 100, growthHours: 4, desc: '逗乐：心情回满 · 体力 +65 · 洁净 +15 · 成长 +4h' }),
});

/** 72h 可选布品养护 */
export const CLOTH_CARE_ITEMS = Object.freeze({
  soft_bedding: Object.freeze({ id: 'soft_bedding', name: '舒眠替换床品', unlockLevel: 6, hours: 2, durationHours: 72, ingredients: [{ id: 'yarn', qty: 2 }, { id: 'rabbit_fur', qty: 1 }], buyPrice: 220, sellPrice: 90, desc: '72h 全庄园咪芽体力恢复 +8%' }),
  work_cushion: Object.freeze({ id: 'work_cushion', name: '驻场软垫', unlockLevel: 8, hours: 2, durationHours: 72, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 1 }], buyPrice: 240, sellPrice: 100, desc: '72h 咪芽驻场体力消耗 -8%' }),
});

/** 24 件两级共享家具 */
export const FURNITURE = Object.freeze({
  // 一档 6 件
  soft_nest: Object.freeze({ id: 'soft_nest', name: '小软窝', tier: 1, unlockLevel: 2, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'staminaRegen', baseVal: 0.05, refinedVal: 0.08, desc: '累趴恢复速度 +5% → 8%' }),
  round_mat: Object.freeze({ id: 'round_mat', name: '圆绒食垫', tier: 1, unlockLevel: 2, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'hungerDrainReduce', baseVal: 0.03, refinedVal: 0.05, desc: '日常消耗 -3% → 5% · 解锁牧场一键「全喂」' }),
  paw_basin: Object.freeze({ id: 'paw_basin', name: '浅水洗爪盆', tier: 1, unlockLevel: 3, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'cleanDrainReduce', baseVal: 0.05, refinedVal: 0.08, desc: '清洁消耗 -5% → 8% · 解锁牧场「全洗」与小宠「一键喂洗」' }),
  cat_climber: Object.freeze({ id: 'cat_climber', name: '小爬架', tier: 1, unlockLevel: 4, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'happyDecayReduce', baseVal: 0.05, refinedVal: 0.08, desc: '快乐值衰减 -5% → 8%' }),
  rocking_chair: Object.freeze({ id: 'rocking_chair', name: '软垫摇椅', tier: 1, unlockLevel: 5, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'jobFatigueReduce', baseVal: 0.04, refinedVal: 0.07, desc: '打工后疲劳 -4% → 7%' }),
  warm_quilt: Object.freeze({ id: 'warm_quilt', name: '暖绒盖毯', tier: 1, unlockLevel: 6, cost: 400, ingredients: [{ id: 'yarn', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'sickChanceRelReduce', baseVal: 0.05, refinedVal: 0.08, desc: '生病概率相对降低 5% → 8%' }),

  // 二档 6 件
  study_desk: Object.freeze({ id: 'study_desk', name: '识字小书桌', tier: 2, unlockLevel: 7, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'studySpeedBonus', baseVal: 0.04, refinedVal: 0.07, desc: '学院学习速度 +4% → 7%' }),
  bookcase: Object.freeze({ id: 'bookcase', name: '双层小书柜', tier: 2, unlockLevel: 8, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'tuitionDiscount', baseVal: 0.03, refinedVal: 0.05, desc: '学院学费 -3% → 5%' }),
  cloud_bed: Object.freeze({ id: 'cloud_bed', name: '云朵睡床', tier: 2, unlockLevel: 9, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'sleepRegenBonus', baseVal: 0.06, refinedVal: 0.10, desc: '休息体力恢复 +6% → 10%' }),
  training_rack: Object.freeze({ id: 'training_rack', name: '软绒训练架', tier: 2, unlockLevel: 10, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'talentSpeedBonus', baseVal: 0.05, refinedVal: 0.08, desc: '天赋训练效率 +5% → 8%' }),
  sunny_sill: Object.freeze({ id: 'sunny_sill', name: '午后窗台', tier: 2, unlockLevel: 11, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'idleHappyRegen', baseVal: 0.08, refinedVal: 0.12, desc: '闲置咪芽快乐恢复 +8% → 12%' }),
  med_cabinet: Object.freeze({ id: 'med_cabinet', name: '小药柜', tier: 2, unlockLevel: 12, cost: 1200, ingredients: [{ id: 'soft_fleece', qty: 1 }, { id: 'rabbit_fur', qty: 2 }], effectKey: 'healSpeedBonus', baseVal: 0.08, refinedVal: 0.15, desc: '治疗与恢复效率 +8% → 15%' }),

  // 三档 5 件
  duty_bed: Object.freeze({ id: 'duty_bed', name: '值班休息床', tier: 3, unlockLevel: 13, cost: 3000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'stationFatigueReduce', baseVal: 0.05, refinedVal: 0.08, desc: '驻场体力消耗 -5% → 8% · 解锁小宠一键「续派岗位」' }),
  tool_cabinet: Object.freeze({ id: 'tool_cabinet', name: '四格工具柜', tier: 3, unlockLevel: 15, cost: 3000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'toolSaveChance', baseVal: 0.05, refinedVal: 0.10, desc: '驻场消耗品节省概率 +5% → 10% · 解锁一键播满/全收/全浇除虫、加工一键收取、仓库推荐保留' }),
  bento_box: Object.freeze({ id: 'bento_box', name: '便当保温箱', tier: 3, unlockLevel: 17, cost: 3000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'supplySaveChance', baseVal: 0.05, refinedVal: 0.08, desc: '外出补给消耗期望 -5% → 8% · 解锁探险「一键推荐并出发」' }),
  job_bench: Object.freeze({ id: 'job_bench', name: '职业练习台', tier: 3, unlockLevel: 18, cost: 3000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'jobXpBonus', baseVal: 0.08, refinedVal: 0.15, desc: '打工职业经验 +8% → 15%' }),
  coat_rack: Object.freeze({ id: 'coat_rack', name: '整洁衣帽架', tier: 3, unlockLevel: 20, cost: 3000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'jobPayBonus', baseVal: 0.02, refinedVal: 0.04, desc: '打工工资 +2% → 4%' }),

  // 四档 地图限定 7 件
  creek_bed: Object.freeze({ id: 'creek_bed', name: '浅溪水声床', tier: 4, mapId: 'shallow_creek', blueprintId: 'bp_creek_bed', unlockLevel: 3, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expReturnRegen', baseVal: 0.08, refinedVal: 0.12, desc: '探险返程体力恢复 +8% → 12%' }),
  orchard_swing: Object.freeze({ id: 'orchard_swing', name: '红果园吊椅', tier: 4, mapId: 'red_orchard', blueprintId: 'bp_orchard_swing', unlockLevel: 5, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expGatherBonus', baseVal: 0.04, refinedVal: 0.07, desc: '探险采集额外收获率 +4% → 7%' }),
  bridge_tank: Object.freeze({ id: 'bridge_tank', name: '石桥观鱼缸', tier: 4, mapId: 'stone_bridge', blueprintId: 'bp_bridge_tank', unlockLevel: 7, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expWaterFindBonus', baseVal: 0.04, refinedVal: 0.07, desc: '水域发现概率 +4% → 7%' }),
  pine_hearth: Object.freeze({ id: 'pine_hearth', name: '松针暖炉', tier: 4, mapId: 'pine_forest', blueprintId: 'bp_pine_hearth', unlockLevel: 10, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expColdReduce', baseVal: 0.15, refinedVal: 0.25, desc: '寒冷事件损耗 -15% → 25%' }),
  cloud_deck: Object.freeze({ id: 'cloud_deck', name: '云梯观景台', tier: 4, mapId: 'cloud_terrace', blueprintId: 'bp_cloud_deck', unlockLevel: 13, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expSurveyBonus', baseVal: 0.05, refinedVal: 0.10, desc: '调查探索度收益 +5% → 10%' }),
  bay_cabinet: Object.freeze({ id: 'bay_cabinet', name: '远帆收藏柜', tier: 4, mapId: 'distant_bay', blueprintId: 'bp_bay_cabinet', unlockLevel: 16, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expRareBonus', baseVal: 0.03, refinedVal: 0.05, desc: '稀有收藏触发率 +3% → 5%' }),
  highland_lamp: Object.freeze({ id: 'highland_lamp', name: '高岭星灯', tier: 4, mapId: 'highland_manor', blueprintId: 'bp_highland_lamp', unlockLevel: 20, cost: 6000, ingredients: [{ id: 'soft_fleece', qty: 2 }, { id: 'rabbit_fur', qty: 2 }, { id: 'alpaca_wool', qty: 2 }], effectKey: 'expHiddenRouteBonus', baseVal: 0.05, refinedVal: 0.08, desc: '隐藏路线发现概率 +5% → 8%' }),
});

export const FURNITURE_REFINED_COST = Object.freeze({
  gold: 3000,
  ingredients: Object.freeze([
    Object.freeze({ id: 'soft_fleece', qty: 2 }),
    Object.freeze({ id: 'rabbit_fur', qty: 2 }),
    Object.freeze({ id: 'alpaca_wool', qty: 2 }),
  ]),
});

/** 五大菜系与熟练度 */
export const CUISINES = Object.freeze({
  homestyle: Object.freeze({ id: 'homestyle', name: '家常小炒' }),
  staple: Object.freeze({ id: 'staple', name: '米面主食' }),
  seafood: Object.freeze({ id: 'seafood', name: '河海鲜味' }),
  soup: Object.freeze({ id: 'soup', name: '慢炖汤煲' }),
  bakery: Object.freeze({ id: 'bakery', name: '烘焙甜点' }),
});

export const RECIPE_MASTERY_TIERS = Object.freeze([
  Object.freeze({ stars: 1, minXp: 0, priceBonus: 0, batchUnlock: false, fineBonus: 0, nameplate: false }),
  Object.freeze({ stars: 2, minXp: 8, priceBonus: 0.03, batchUnlock: false, fineBonus: 0, nameplate: false }),
  Object.freeze({ stars: 3, minXp: 24, priceBonus: 0.03, batchUnlock: true, fineBonus: 0, nameplate: false }),
  Object.freeze({ stars: 4, minXp: 60, priceBonus: 0.03, batchUnlock: true, fineBonus: 0.08, nameplate: false }),
  Object.freeze({ stars: 5, minXp: 120, priceBonus: 0.08, batchUnlock: true, fineBonus: 0.08, nameplate: true }),
]);

export function getMasteryXpForHours(hours) {
  if (hours <= 2) return 1;
  if (hours <= 6) return 2;
  if (hours <= 12) return 4;
  if (hours <= 24) return 8;
  if (hours <= 36) return 12;
  return 14;
}

export function getMasteryTier(xp) {
  const val = Math.max(0, Number(xp) || 0);
  let tier = RECIPE_MASTERY_TIERS[0];
  for (const t of RECIPE_MASTERY_TIERS) {
    if (val >= t.minXp) tier = t;
  }
  return tier;
}

/** 9 张失传宴席残页 */
export const SHARDS = Object.freeze({
  shard_shanhai_1: Object.freeze({ id: 'shard_shanhai_1', name: '山海残页·一', recipeId: 'mountain_sea_rice', mapId: 'shallow_creek', milestone: 75 }),
  shard_shanhai_2: Object.freeze({ id: 'shard_shanhai_2', name: '山海残页·二', recipeId: 'mountain_sea_rice', mapId: 'stone_bridge', milestone: 75 }),
  shard_shanhai_3: Object.freeze({ id: 'shard_shanhai_3', name: '山海残页·三', recipeId: 'mountain_sea_rice', mapId: 'cloud_terrace', milestone: 75 }),
  shard_chadian_1: Object.freeze({ id: 'shard_chadian_1', name: '茶点残页·一', recipeId: 'old_lane_tea_box', mapId: 'red_orchard', milestone: 75 }),
  shard_chadian_2: Object.freeze({ id: 'shard_chadian_2', name: '茶点残页·二', recipeId: 'old_lane_tea_box', mapId: 'pine_forest', milestone: 75 }),
  shard_chadian_3: Object.freeze({ id: 'shard_chadian_3', name: '茶点残页·三', recipeId: 'old_lane_tea_box', mapId: 'highland_manor', milestone: 50 }),
  shard_guigang_1: Object.freeze({ id: 'shard_guigang_1', name: '归港残页·一', recipeId: 'harbor_grand_feast', mapId: 'distant_bay', milestone: 75 }),
  shard_guigang_2: Object.freeze({ id: 'shard_guigang_2', name: '归港残页·二', recipeId: 'harbor_grand_feast', mapId: 'highland_manor', milestone: 75 }),
  shard_guigang_3: Object.freeze({ id: 'shard_guigang_3', name: '归港残页·三', recipeId: 'harbor_grand_feast', mapId: 'highland_manor', milestone: 100 }),
});

/** 44 道菜谱（零断层、零 NPC 对白） */
export const RECIPES = Object.freeze({
  // 1-2h · 10 道
  stir_cabbage: Object.freeze({ id: 'stir_cabbage', name: '清炒小白菜', cuisine: 'homestyle', hours: 1, unlockLevel: 1, markup: 8, ingredients: [{ id: 'cabbage', qty: 2 }], feast: false, shardsRequired: [] }),
  cat_ear_bun: Object.freeze({ id: 'cat_ear_bun', name: '猫耳小馒头', cuisine: 'staple', hours: 1, unlockLevel: 1, markup: 8, ingredients: [{ id: 'wheat', qty: 2 }], feast: false, shardsRequired: [] }),
  egg_drop_noodles: Object.freeze({ id: 'egg_drop_noodles', name: '蛋花汤面', cuisine: 'staple', hours: 1, unlockLevel: 1, markup: 8, ingredients: [{ id: 'wheat', qty: 2 }, { id: 'egg', qty: 1 }], feast: false, shardsRequired: [] }),
  tomato_egg_rice: Object.freeze({ id: 'tomato_egg_rice', name: '番茄滑蛋盖饭', cuisine: 'staple', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'tomato', qty: 1 }, { id: 'egg', qty: 1 }, { id: 'rice', qty: 1 }], feast: false, shardsRequired: [] }),
  scallion_shrimp: Object.freeze({ id: 'scallion_shrimp', name: '葱油河虾', cuisine: 'seafood', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'scallion', qty: 1 }, { id: 'river_shrimp', qty: 1 }], feast: false, shardsRequired: [] }),
  white_crucian_soup: Object.freeze({ id: 'white_crucian_soup', name: '白汤鲫鱼', cuisine: 'seafood', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'crucian', qty: 1 }, { id: 'scallion', qty: 1 }], feast: false, shardsRequired: [] }),
  corn_crepe: Object.freeze({ id: 'corn_crepe', name: '金粟薄饼', cuisine: 'staple', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'corn_grits', qty: 1 }, { id: 'egg', qty: 1 }], feast: false, shardsRequired: [] }),
  caramel_egg_tart: Object.freeze({ id: 'caramel_egg_tart', name: '焦糖鲜蛋挞', cuisine: 'bakery', hours: 2, unlockLevel: 3, markup: 8, ingredients: [{ id: 'puff_pastry', qty: 1 }, { id: 'sugar', qty: 1 }, { id: 'egg', qty: 1 }, { id: 'milk', qty: 1 }], feast: false, shardsRequired: [] }),
  salted_egg_pumpkin: Object.freeze({ id: 'salted_egg_pumpkin', name: '咸蛋南瓜', cuisine: 'homestyle', hours: 2, unlockLevel: 3, markup: 8, ingredients: [{ id: 'pumpkin', qty: 1 }, { id: 'salted_duck_egg', qty: 1 }], feast: false, shardsRequired: [] }),
  strawberry_milk_cup: Object.freeze({ id: 'strawberry_milk_cup', name: '草莓鲜奶盏', cuisine: 'bakery', hours: 2, unlockLevel: 3, markup: 8, ingredients: [{ id: 'strawberry', qty: 1 }, { id: 'milk', qty: 1 }], feast: false, shardsRequired: [] }),
  golden_egg_fried_rice: Object.freeze({ id: 'golden_egg_fried_rice', name: '黄金大锅蛋炒饭', cuisine: 'staple', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'rice', qty: 4 }, { id: 'egg', qty: 4 }, { id: 'scallion', qty: 2 }], feast: false, shardsRequired: [] }),
  tomato_egg_stew_pot: Object.freeze({ id: 'tomato_egg_stew_pot', name: '番茄厚蛋大炖锅', cuisine: 'homestyle', hours: 2, unlockLevel: 2, markup: 8, ingredients: [{ id: 'tomato', qty: 4 }, { id: 'egg', qty: 4 }, { id: 'carrot', qty: 2 }], feast: false, shardsRequired: [] }),

  // 5-6h · 13 道
  sweet_sour_carp: Object.freeze({ id: 'sweet_sour_carp', name: '糖醋鲤鱼', cuisine: 'seafood', hours: 5, unlockLevel: 3, markup: 9, ingredients: [{ id: 'carp', qty: 1 }, { id: 'sugar', qty: 1 }], feast: false, shardsRequired: [] }),
  fresh_fish_shrimp_pot: Object.freeze({ id: 'fresh_fish_shrimp_pot', name: '鲜鱼河虾杂烩煲', cuisine: 'soup', hours: 5, unlockLevel: 3, markup: 9, ingredients: [{ id: 'crucian', qty: 3 }, { id: 'river_shrimp', qty: 3 }, { id: 'carp', qty: 2 }, { id: 'scallion', qty: 2 }], feast: false, shardsRequired: [] }),
  thick_egg_pudding_tray: Object.freeze({ id: 'thick_egg_pudding_tray', name: '满盘厚蛋布丁', cuisine: 'bakery', hours: 5, unlockLevel: 3, markup: 9, ingredients: [{ id: 'egg', qty: 6 }, { id: 'wheat', qty: 3 }, { id: 'milk', qty: 2 }], feast: false, shardsRequired: [] }),
  mushroom_tofu_pot: Object.freeze({ id: 'mushroom_tofu_pot', name: '菌香豆腐煲', cuisine: 'soup', hours: 5, unlockLevel: 4, markup: 9, ingredients: [{ id: 'mushroom_shrimp_broth', qty: 1 }, { id: 'tofu', qty: 1 }], feast: false, shardsRequired: [] }),
  root_braised_rice: Object.freeze({ id: 'root_braised_rice', name: '双根焖饭', cuisine: 'staple', hours: 5, unlockLevel: 4, markup: 9, ingredients: [{ id: 'potato', qty: 1 }, { id: 'carrot', qty: 1 }, { id: 'rice', qty: 1 }], feast: false, shardsRequired: [] }),
  grand_farm_harvest_pot: Object.freeze({ id: 'grand_farm_harvest_pot', name: '庄园丰收大杂烩', cuisine: 'homestyle', hours: 6, unlockLevel: 4, markup: 9, ingredients: [{ id: 'cabbage', qty: 3 }, { id: 'potato', qty: 3 }, { id: 'carrot', qty: 3 }, { id: 'tomato', qty: 3 }], feast: false, shardsRequired: [] }),
  ginger_loach: Object.freeze({ id: 'ginger_loach', name: '姜香泥鳅', cuisine: 'seafood', hours: 6, unlockLevel: 4, markup: 9, ingredients: [{ id: 'loach', qty: 1 }, { id: 'ginger', qty: 1 }, { id: 'soy_sauce', qty: 1 }], feast: false, shardsRequired: [] }),
  scallion_snails: Object.freeze({ id: 'scallion_snails', name: '葱爆田螺', cuisine: 'homestyle', hours: 6, unlockLevel: 4, markup: 9, ingredients: [{ id: 'scallion', qty: 1 }, { id: 'river_snail', qty: 2 }], feast: false, shardsRequired: [] }),
  braised_quail_eggs: Object.freeze({ id: 'braised_quail_eggs', name: '卤鹌鹑蛋', cuisine: 'homestyle', hours: 6, unlockLevel: 4, markup: 9, ingredients: [{ id: 'quail_egg', qty: 2 }, { id: 'soy_sauce', qty: 1 }], feast: false, shardsRequired: [] }),
  sesame_buckwheat_noodles: Object.freeze({ id: 'sesame_buckwheat_noodles', name: '芝麻荞麦面', cuisine: 'staple', hours: 6, unlockLevel: 5, markup: 9, ingredients: [{ id: 'sesame_oil', qty: 1 }, { id: 'buckwheat_flour', qty: 1 }], feast: false, shardsRequired: [] }),
  melon_cheese_bowl: Object.freeze({ id: 'melon_cheese_bowl', name: '瓜酪小碗', cuisine: 'bakery', hours: 6, unlockLevel: 5, markup: 9, ingredients: [{ id: 'melon', qty: 1 }, { id: 'fresh_cheese', qty: 1 }], feast: false, shardsRequired: [] }),
  mint_grilled_ayu: Object.freeze({ id: 'mint_grilled_ayu', name: '溪香烤鱼', cuisine: 'seafood', hours: 6, unlockLevel: 5, markup: 9, ingredients: [{ id: 'ayu', qty: 1 }, { id: 'creek_mint', qty: 1 }], feast: false, shardsRequired: [], requiresDiscovery: ['creek_mint'] }),
  jam_shortbread: Object.freeze({ id: 'jam_shortbread', name: '果酱奶酥', cuisine: 'bakery', hours: 6, unlockLevel: 5, markup: 9, ingredients: [{ id: 'fruit_jam', qty: 1 }, { id: 'puff_pastry', qty: 1 }], feast: false, shardsRequired: [] }),

  // 12h · 10 道
  bass_broth_rice: Object.freeze({ id: 'bass_broth_rice', name: '菌汤鲈鱼煨饭', cuisine: 'staple', hours: 12, unlockLevel: 5, markup: 10, ingredients: [{ id: 'bass', qty: 1 }, { id: 'mushroom_shrimp_broth', qty: 1 }, { id: 'rice', qty: 1 }], feast: false, shardsRequired: [] }),
  red_pear_roll: Object.freeze({ id: 'red_pear_roll', name: '赤梨酥卷', cuisine: 'bakery', hours: 12, unlockLevel: 5, markup: 10, ingredients: [{ id: 'red_pear', qty: 1 }, { id: 'puff_pastry', qty: 1 }], feast: false, shardsRequired: [], requiresDiscovery: ['red_pear'] }),
  three_veg_eggplant: Object.freeze({ id: 'three_veg_eggplant', name: '三蔬烧茄', cuisine: 'homestyle', hours: 12, unlockLevel: 6, markup: 10, ingredients: [{ id: 'eggplant', qty: 1 }, { id: 'potato', qty: 1 }, { id: 'pepper', qty: 1 }, { id: 'garlic', qty: 1 }], feast: false, shardsRequired: [] }),
  honey_peach_pie: Object.freeze({ id: 'honey_peach_pie', name: '蜂蜜桃派', cuisine: 'bakery', hours: 12, unlockLevel: 6, markup: 10, ingredients: [{ id: 'peach', qty: 1 }, { id: 'honey', qty: 1 }, { id: 'puff_pastry', qty: 1 }], feast: false, shardsRequired: [] }),
  crab_roe_tofu: Object.freeze({ id: 'crab_roe_tofu', name: '蟹黄豆腐', cuisine: 'homestyle', hours: 12, unlockLevel: 6, markup: 10, ingredients: [{ id: 'river_crab', qty: 1 }, { id: 'tofu', qty: 1 }], feast: false, shardsRequired: [] }),
  garlic_roast_trout: Object.freeze({ id: 'garlic_roast_trout', name: '蒜香烤鳟', cuisine: 'seafood', hours: 12, unlockLevel: 6, markup: 10, ingredients: [{ id: 'trout', qty: 1 }, { id: 'garlic', qty: 1 }, { id: 'butter', qty: 1 }], feast: false, shardsRequired: [] }),
  silver_loach_custard: Object.freeze({ id: 'silver_loach_custard', name: '银鳅蛋羹', cuisine: 'soup', hours: 12, unlockLevel: 7, markup: 10, ingredients: [{ id: 'silver_loach', qty: 1 }, { id: 'egg', qty: 2 }, { id: 'ginger', qty: 1 }], feast: false, shardsRequired: [], requiresDiscovery: ['silver_loach'] }),
  sauce_lotus_sandwich: Object.freeze({ id: 'sauce_lotus_sandwich', name: '酱香藕夹', cuisine: 'homestyle', hours: 12, unlockLevel: 7, markup: 10, ingredients: [{ id: 'lotus_root', qty: 1 }, { id: 'aged_sauce', qty: 1 }, { id: 'flour', qty: 1 }], feast: false, shardsRequired: [] }),
  chili_sea_shrimp: Object.freeze({ id: 'chili_sea_shrimp', name: '椒油海虾', cuisine: 'seafood', hours: 12, unlockLevel: 7, markup: 10, ingredients: [{ id: 'chili', qty: 1 }, { id: 'sea_shrimp', qty: 1 }, { id: 'sesame_oil', qty: 1 }], feast: false, shardsRequired: [] }),
  cream_pumpkin_soup: Object.freeze({ id: 'cream_pumpkin_soup', name: '奶油南瓜汤', cuisine: 'soup', hours: 12, unlockLevel: 7, markup: 10, ingredients: [{ id: 'light_cream', qty: 1 }, { id: 'pumpkin', qty: 2 }], feast: false, shardsRequired: [] }),

  // 24h · 8 道
  plum_goose_egg_rice: Object.freeze({ id: 'plum_goose_egg_rice', name: '梅酱鹅蛋饭', cuisine: 'staple', hours: 24, unlockLevel: 7, markup: 11, ingredients: [{ id: 'aged_sauce', qty: 1 }, { id: 'goose_egg', qty: 1 }, { id: 'rice', qty: 1 }], feast: false, shardsRequired: [] }),
  mist_mushroom_sea_pot: Object.freeze({ id: 'mist_mushroom_sea_pot', name: '松菌海味盅', cuisine: 'soup', hours: 24, unlockLevel: 10, markup: 11, ingredients: [{ id: 'mist_mushroom', qty: 1 }, { id: 'seafood_broth', qty: 1 }], feast: false, shardsRequired: [], requiresDiscovery: ['mist_mushroom'] }),
  clam_broth_noodles: Object.freeze({ id: 'clam_broth_noodles', name: '贝汤焖面', cuisine: 'staple', hours: 24, unlockLevel: 7, markup: 11, ingredients: [{ id: 'seafood_broth', qty: 1 }, { id: 'flour', qty: 2 }], feast: false, shardsRequired: [] }),
  grape_tea_pastry: Object.freeze({ id: 'grape_tea_pastry', name: '葡萄茶酥', cuisine: 'bakery', hours: 24, unlockLevel: 8, markup: 11, ingredients: [{ id: 'grape', qty: 1 }, { id: 'tea_cream_filling', qty: 1 }, { id: 'puff_pastry', qty: 1 }], feast: false, shardsRequired: [] }),
  croaker_tofu_braise: Object.freeze({ id: 'croaker_tofu_braise', name: '黄鱼煨豆腐', cuisine: 'seafood', hours: 24, unlockLevel: 8, markup: 11, ingredients: [{ id: 'yellow_croaker', qty: 1 }, { id: 'tofu', qty: 1 }, { id: 'mushroom_shrimp_broth', qty: 1 }], feast: false, shardsRequired: [] }),
  sauce_grilled_squid: Object.freeze({ id: 'sauce_grilled_squid', name: '酱烤鱿鱼', cuisine: 'seafood', hours: 24, unlockLevel: 8, markup: 11, ingredients: [{ id: 'squid', qty: 1 }, { id: 'aged_sauce', qty: 1 }], feast: false, shardsRequired: [] }),
  purple_rice_cheese_cake: Object.freeze({ id: 'purple_rice_cheese_cake', name: '紫米乳酪糕', cuisine: 'bakery', hours: 24, unlockLevel: 13, markup: 11, ingredients: [{ id: 'purple_rice', qty: 1 }, { id: 'aged_cheese', qty: 1 }, { id: 'honey', qty: 1 }], feast: false, shardsRequired: [], requiresDiscovery: ['purple_rice'] }),
  tea_buckwheat_roll: Object.freeze({ id: 'tea_buckwheat_roll', name: '茶乳荞麦卷', cuisine: 'bakery', hours: 24, unlockLevel: 8, markup: 11, ingredients: [{ id: 'tea_cream_filling', qty: 1 }, { id: 'buckwheat_flour', qty: 1 }], feast: false, shardsRequired: [] }),

  // 36-48h 珍稀宴席 · 6 道（后 3 道需探险残页）
  star_bream_rice: Object.freeze({ id: 'star_bream_rice', name: '星斑鲷泡饭', cuisine: 'seafood', hours: 36, unlockLevel: 16, markup: 13, ingredients: [{ id: 'star_bream', qty: 1 }, { id: 'seafood_broth', qty: 1 }, { id: 'rice', qty: 1 }], feast: true, shardsRequired: [], requiresDiscovery: ['star_bream'] }),
  twin_crab_pot: Object.freeze({ id: 'twin_crab_pot', name: '双鲜蟹煲', cuisine: 'soup', hours: 36, unlockLevel: 9, markup: 13, ingredients: [{ id: 'river_crab', qty: 1 }, { id: 'sea_shrimp', qty: 1 }, { id: 'mushroom_shrimp_broth', qty: 1 }], feast: true, shardsRequired: [] }),
  pomelo_honey_cheese: Object.freeze({ id: 'pomelo_honey_cheese', name: '柚香蜜酪', cuisine: 'bakery', hours: 36, unlockLevel: 20, markup: 14, ingredients: [{ id: 'golden_pomelo', qty: 1 }, { id: 'honey', qty: 1 }, { id: 'aged_cheese', qty: 1 }], feast: true, shardsRequired: [], requiresDiscovery: ['golden_pomelo'] }),
  mountain_sea_rice: Object.freeze({ id: 'mountain_sea_rice', name: '山海焖饭', cuisine: 'staple', hours: 48, unlockLevel: 14, markup: 15, ingredients: [{ id: 'purple_rice', qty: 1 }, { id: 'mist_mushroom', qty: 1 }, { id: 'seafood_broth', qty: 1 }, { id: 'goose_egg', qty: 1 }], feast: true, shardsRequired: ['shard_shanhai_1', 'shard_shanhai_2', 'shard_shanhai_3'], requiresDiscovery: ['purple_rice', 'mist_mushroom'] }),
  old_lane_tea_box: Object.freeze({ id: 'old_lane_tea_box', name: '旧巷茶点匣', cuisine: 'bakery', hours: 48, unlockLevel: 20, markup: 15, ingredients: [{ id: 'tea_cream_filling', qty: 1 }, { id: 'red_pear', qty: 1 }, { id: 'fruit_jam', qty: 1 }, { id: 'puff_pastry', qty: 1 }], feast: true, shardsRequired: ['shard_chadian_1', 'shard_chadian_2', 'shard_chadian_3'], requiresDiscovery: ['red_pear'] }),
  harbor_grand_feast: Object.freeze({ id: 'harbor_grand_feast', name: '归港全席', cuisine: 'soup', hours: 48, unlockLevel: 20, markup: 15, ingredients: [{ id: 'star_bream', qty: 1 }, { id: 'aged_sauce', qty: 1 }, { id: 'lotus_root', qty: 1 }, { id: 'seafood_broth', qty: 1 }], feast: true, shardsRequired: ['shard_guigang_1', 'shard_guigang_2', 'shard_guigang_3'], requiresDiscovery: ['star_bream'] }),
});

/** 7 张探险地图 */
export const EXPEDITION_MAPS = Object.freeze({
  shallow_creek: Object.freeze({
    id: 'shallow_creek', name: '浅溪小径', unlockLevel: 3, prevMapId: null, hours: 6,
    rewardSeedId: 'seed_creek_mint', rewardCropId: 'creek_mint', rewardType: 'crop',
    blueprintId: 'bp_creek_bed', furnitureId: 'creek_bed', hiddenCoatId: 'creek_white',
    nodes: ['溪边草坡', '浅滩卵石', '薄荷湿地', '石缝暗流'],
    permBonus: { key: 'insectBoxCap', value: 8, desc: '诱虫箱储存上限 +8' },
    milestones: { 25: 'unlock_seed_creek_mint', 50: 'bp_creek_bed', 75: 'shard_shanhai_1', 100: 'perm_and_egg' },
    memorialCost: 8000,
  }),
  red_orchard: Object.freeze({
    id: 'red_orchard', name: '红果旧园', unlockLevel: 5, prevMapId: 'shallow_creek', hours: 12,
    rewardSeedId: 'seed_red_pear', rewardCropId: 'red_pear', rewardType: 'crop',
    blueprintId: 'bp_orchard_swing', furnitureId: 'orchard_swing', hiddenCoatId: 'peach_spot',
    nodes: ['果林外围', '落果坡', '高枝果园', '老石棚'],
    permBonus: { key: 'driedFruitExtra', value: 1, desc: '果干单次加工产出 +1' },
    milestones: { 25: 'unlock_seed_red_pear', 50: 'bp_orchard_swing', 75: 'shard_chadian_1', 100: 'perm_and_egg' },
    memorialCost: 8500,
  }),
  stone_bridge: Object.freeze({
    id: 'stone_bridge', name: '石桥河湾', unlockLevel: 7, prevMapId: 'red_orchard', hours: 12,
    rewardSeedId: 'fry_silver_loach', rewardCropId: 'silver_loach', rewardType: 'aquatic',
    blueprintId: 'bp_bridge_tank', furnitureId: 'bridge_tank', hiddenCoatId: 'silver_ash',
    nodes: ['浅湾沙洲', '石桥底下', '回流深潭', '桥北芦苇滩'],
    permBonus: { key: 'pondWeedExtra', value: 1, desc: '收获水产或在水质 25% 及以下清塘时额外获得水草 +1' },
    milestones: { 25: 'unlock_fry_silver_loach', 50: 'bp_bridge_tank', 75: 'shard_shanhai_2', 100: 'perm_and_egg' },
    memorialCost: 9000,
  }),
  pine_forest: Object.freeze({
    id: 'pine_forest', name: '松针深林', unlockLevel: 10, prevMapId: 'stone_bridge', hours: 18,
    rewardSeedId: 'seed_mist_mushroom', rewardCropId: 'mist_mushroom', rewardType: 'crop',
    blueprintId: 'bp_pine_hearth', furnitureId: 'pine_hearth', hiddenCoatId: 'pine_brown',
    nodes: ['林间坡地', '迷雾松林', '寒湿菌地', '西侧松隙'],
    permBonus: { key: 'compostExtra', value: 1, desc: '基础堆肥每批额外产出 +1' },
    milestones: { 25: 'unlock_seed_mist_mushroom', 50: 'bp_pine_hearth', 75: 'shard_chadian_2', 100: 'perm_and_egg' },
    memorialCost: 9500,
  }),
  cloud_terrace: Object.freeze({
    id: 'cloud_terrace', name: '云梯稻田', unlockLevel: 13, prevMapId: 'pine_forest', hours: 24,
    rewardSeedId: 'seed_purple_rice', rewardCropId: 'purple_rice', rewardType: 'crop',
    blueprintId: 'bp_cloud_deck', furnitureId: 'cloud_deck', hiddenCoatId: 'rice_gold',
    nodes: ['山脚田埂', '高层梯田', '云顶稻穗', '雾霭暗田'],
    permBonus: { key: 'rareSeedBonus', value: 0.05, desc: '珍稀作物额外留种率 +5%' },
    milestones: { 25: 'unlock_seed_purple_rice', 50: 'bp_cloud_deck', 75: 'shard_shanhai_3', 100: 'perm_and_egg' },
    memorialCost: 10000,
  }),
  distant_bay: Object.freeze({
    id: 'distant_bay', name: '远帆海湾', unlockLevel: 16, prevMapId: 'cloud_terrace', hours: 24,
    rewardSeedId: 'fry_star_bream', rewardCropId: 'star_bream', rewardType: 'aquatic',
    blueprintId: 'bp_bay_cabinet', furnitureId: 'bay_cabinet', hiddenCoatId: 'deep_blue',
    nodes: ['白沙长岸', '礁石浅带', '潮汐深湾', '沉锚静滩'],
    permBonus: { key: 'netDurabilityBonus', value: 1, desc: '耐用捕鱼网基础耐久 +1 次' },
    milestones: { 25: 'unlock_fry_star_bream', 50: 'bp_bay_cabinet', 75: 'shard_guigang_1', 100: 'perm_and_egg' },
    memorialCost: 11000,
  }),
  highland_manor: Object.freeze({
    id: 'highland_manor', name: '高岭古宅', unlockLevel: 20, prevMapId: 'distant_bay', hours: 36,
    rewardSeedId: 'seed_golden_pomelo', rewardCropId: 'golden_pomelo', rewardType: 'crop',
    blueprintId: 'bp_highland_lamp', furnitureId: 'highland_lamp', hiddenCoatId: 'dusk_gradient',
    nodes: ['高岭山道', '古宅外庭', '封闭储藏间', '山顶果林'],
    permBonus: { key: 'lootSlotBonus', value: 1, desc: '探险基础带回容量 +1 格' },
    milestones: { 25: 'unlock_seed_golden_pomelo', 50: 'bp_highland_lamp_and_chadian3', 75: 'shard_guigang_2', 100: 'perm_egg_and_guigang3' },
    memorialCost: 12000,
  }),
});

/** 咪芽花色（基础 + 7 地图隐藏花色） */
export const PET_COATS = Object.freeze({
  cream_tabby: Object.freeze({ id: 'cream_tabby', name: '奶霜虎斑', rare: false }),
  calico_soft: Object.freeze({ id: 'calico_soft', name: '云朵三花', rare: false }),
  ginger_curl: Object.freeze({ id: 'ginger_curl', name: '橘糖卷耳', rare: false }),
  ink_tuxedo: Object.freeze({ id: 'ink_tuxedo', name: '墨缎白爪', rare: false }),
  creek_white: Object.freeze({ id: 'creek_white', name: '溪露白', rare: true, mapId: 'shallow_creek' }),
  peach_spot: Object.freeze({ id: 'peach_spot', name: '蜜桃斑', rare: true, mapId: 'red_orchard' }),
  silver_ash: Object.freeze({ id: 'silver_ash', name: '银纹灰', rare: true, mapId: 'stone_bridge' }),
  pine_brown: Object.freeze({ id: 'pine_brown', name: '松烟棕', rare: true, mapId: 'pine_forest' }),
  rice_gold: Object.freeze({ id: 'rice_gold', name: '稻穗金', rare: true, mapId: 'cloud_terrace' }),
  deep_blue: Object.freeze({ id: 'deep_blue', name: '深海蓝', rare: true, mapId: 'distant_bay' }),
  dusk_gradient: Object.freeze({ id: 'dusk_gradient', name: '暮色渐层', rare: true, mapId: 'highland_manor' }),
});

/** 商店可领养基础咪芽蛋（覆盖 4 种基础花色，确保全部 11 种图鉴可集齐） */
export const BASIC_PET_EGGS = Object.freeze({
  cream_tabby: Object.freeze({ id: 'egg_cream_tabby', coatId: 'cream_tabby', name: '奶霜虎斑蛋', unlockLevel: 2, buyPrice: 300, desc: '孵化出「奶霜虎斑」基础花色咪芽' }),
  calico_soft: Object.freeze({ id: 'egg_calico_soft', coatId: 'calico_soft', name: '云朵三花蛋', unlockLevel: 2, buyPrice: 300, desc: '孵化出「云朵三花」基础花色咪芽' }),
  ginger_curl: Object.freeze({ id: 'egg_ginger_curl', coatId: 'ginger_curl', name: '橘糖卷耳蛋', unlockLevel: 2, buyPrice: 300, desc: '孵化出「橘糖卷耳」基础花色咪芽' }),
  ink_tuxedo: Object.freeze({ id: 'egg_ink_tuxedo', coatId: 'ink_tuxedo', name: '墨缎白爪蛋', unlockLevel: 2, buyPrice: 300, desc: '孵化出「墨缎白爪」基础花色咪芽' }),
});

/** 咪芽 4 成长阶段（累计有效照料小时） */
export const PET_STAGES = Object.freeze({
  sprout: Object.freeze({ id: 'sprout', name: '幼芽期', minHours: 0, maxHours: 24 }),
  curl: Object.freeze({ id: 'curl', name: '卷尾期', minHours: 24, maxHours: 120 }),
  flower_tail: Object.freeze({ id: 'flower_tail', name: '花尾期', minHours: 120, maxHours: 360 }),
  full_bloom: Object.freeze({ id: 'full_bloom', name: '盛花期', minHours: 360, maxHours: Infinity }),
});

export function getPetStageForCareHours(hours) {
  const h = Math.max(0, Number(hours) || 0);
  if (h >= 360) return 'full_bloom';
  if (h >= 120) return 'flower_tail';
  if (h >= 24) return 'curl';
  return 'sprout';
}

export const STATION_AREA_BRANCH = Object.freeze({
  farm: 'farming',
  ranch: 'husbandry',
  pond: 'husbandry',
  processing: 'cooking',
  kitchen: 'cooking',
});

export const STATION_AREA_NAMES = Object.freeze({
  farm: '菜园',
  ranch: '牧场',
  pond: '鱼塘',
  processing: '加工坊',
  kitchen: '灶台',
});

const PET_STAGE_SPEED_PCT = Object.freeze({
  sprout: 0,
  curl: 1,
  flower_tail: 2,
  full_bloom: 3,
});

/** 计算单只咪芽在指定区域的驻守提速百分比（基础 4% + 对应证书每级 2% + 成长阶段 0~3% + 满任意大师证且有过目不忘 +3%） */
export function getPetStationSpeedPct(pet, area) {
  if (!pet || !STATION_AREA_BRANCH[area]) return 0;
  const branch = STATION_AREA_BRANCH[area];
  const certTier = Math.max(0, Math.min(4, Number(pet.certs?.[branch]) || 0));
  const stageId = PET_STAGE_SPEED_PCT[pet.stage] !== undefined
    ? pet.stage
    : getPetStageForCareHours((pet.careAgeMs || 0) / 3600_000);
  const stagePct = PET_STAGE_SPEED_PCT[stageId] || 0;
  const masterSharpPct = pet.talents?.includes('sharp_memory') && Object.values(pet.certs || {}).some((c) => (Number(c) || 0) >= 4) ? 3 : 0;
  return 4 + certTier * 2 + stagePct + masterSharpPct;
}

export function getPetDispatchMinStamina() {
  return 25;
}

/** 在家、驻场或休眠中的咪芽均可直接切换至学院/打工/探险/新驻场（引擎自动撤离原驻场或结束休眠） */
export function canPetSwitchToTask(pet) {
  return Boolean(pet && (pet.status === 'idle' || pet.status === 'station' || pet.status === 'resting'));
}

/** 驻守名单与实际提速共用，牧渔大师可同时照看两区。 */
export function getActiveStationPets(state, area) {
  if (!state || !STATION_AREA_BRANCH[area]) return [];
  return (state.pets || []).filter(
    (p) => p && p.status === 'station' && !p.sick && (p.stamina || 0) > 5 && (
      p.stationRole?.area === area
      || (area === 'ranch' && p.stationRole?.area === 'pond' && (p.certs?.husbandry || 0) >= 4)
      || (area === 'pond' && p.stationRole?.area === 'ranch' && (p.certs?.husbandry || 0) >= 4)
    ),
  );
}

export function getStationSpeedBonusPct(state, area) {
  const active = getActiveStationPets(state, area);
  if (active.length === 0) return 0;
  const best = active.reduce((max, p) => Math.max(max, getPetStationSpeedPct(p, area)), 0);
  const basePct = Math.min(20, best + (active.length - 1) * 2);
  let extraPct = 0;
  if (area === 'ranch' || area === 'pond') {
    const maxHCert = active.reduce((m, p) => Math.max(m, Number(p.certs?.husbandry) || 0), 0);
    extraPct += maxHCert >= 4 ? 25 : (maxHCert >= 1 ? 10 : 0);
  } else if (area === 'farm') {
    if (active.some((p) => p.personality === 'diligent')) extraPct += 4;
    if (active.some((p) => p.talents?.includes('seed_keeper'))) extraPct += 8;
  } else if (area === 'processing') {
    if (active.some((p) => p.personality === 'independent')) extraPct += 6;
    if (active.some((p) => p.talents?.includes('pastry_hand'))) extraPct += 8;
  } else if (area === 'kitchen') {
    if (active.some((p) => p.personality === 'greedy')) extraPct += 5;
  }
  return Math.min(45, basePct + extraPct);
}

/** 计算指定区域当前生效的驻守提速小数倍率增量（含牧渔加成，最高 0.45） */
export function getStationSpeedBonus(state, area) {
  return getStationSpeedBonusPct(state, area) / 100;
}

/** 12 种咪芽性格（紧贴六大庄园核心玩法的轻量单点偏向 + 探险事件/加成） */
export const PET_PERSONALITIES = Object.freeze({
  diligent: Object.freeze({ id: 'diligent', name: '勤快', desc: '驻菜园时作物生长提速 +4%；探险遇特定事件多捡牧草/食材' }),
  slow_warm: Object.freeze({ id: 'slow_warm', name: '慢热', desc: '驻菜园时 6h 及以上作物产量 +6%；探险遇特定事件多捡当地特产' }),
  steady: Object.freeze({ id: 'steady', name: '稳重', desc: '驻牧场时动物饱食续航 +10%；探险遇特定事件少扣体力（单次 -4 疲劳）' }),
  clingy: Object.freeze({ id: 'clingy', name: '黏人', desc: '驻牧场时动物产物精选率 +5%；2 只以上组队探险全队疲劳 -15%，遇事件再省体力' }),
  tidy: Object.freeze({ id: 'tidy', name: '爱净', desc: '驻鱼塘时清水期延长 +12%；探险遇特定事件多翻出水草/活虫/贝壳' }),
  brave: Object.freeze({ id: 'brave', name: '勇敢', desc: '驻鱼塘时巨型鱼概率 +4%、池塘好事件 +6%；探险遇特定事件多拿鱼果或省体力' }),
  independent: Object.freeze({ id: 'independent', name: '独立', desc: '驻加工坊时加工提速 +6%；探险遇特定事件省体力或额外拿草药/莲藕' }),
  timid: Object.freeze({ id: 'timid', name: '胆小', desc: '驻加工坊时成品精选率 +5%；探险遇特定事件加探索度、省体力或捡小物件' }),
  greedy: Object.freeze({ id: 'greedy', name: '贪吃', desc: '驻灶台时做菜提速 +5%；探险遇特定事件多带回野果、河虾等食材' }),
  careful: Object.freeze({ id: 'careful', name: '细心', desc: '驻灶台时成菜精选率 +4%；探险隐藏花色蛋出率 +2%，遇特定事件易得珍珠或残页' }),
  warmhearted: Object.freeze({ id: 'warmhearted', name: '热心', desc: '外出打工工资 +10%，驻餐厅时橱窗售速 +6%；探险全队返程体力消耗 -6%' }),
  curious: Object.freeze({ id: 'curious', name: '好奇', desc: '学院学习速度 +8%，探险探索度 +8%；遇特定事件额外加探索度或得旧物与残页' }),
});

export const PET_TALENT_REROLL_COST = 150;
export const PET_PERSONALITY_REROLL_COST = 150;

/** 小宠定向修改道具（在小宠「性格天赋」中直接花金币购买并使用，兼容旧存档存书） */
export const PET_TRAINING_ITEMS = Object.freeze({
  personality_manual: Object.freeze({
    id: 'personality_manual',
    name: '定向性格书',
    unlockLevel: 1,
    buyPrice: 500,
    sellPrice: 200,
    desc: '在小宠「改性格 → 定向指定」中直接购买使用（500金），指定更换性格',
  }),
  talent_manual: Object.freeze({
    id: 'talent_manual',
    name: '定向天赋书',
    unlockLevel: 1,
    buyPrice: 600,
    sellPrice: 240,
    desc: '在小宠「改天赋 → 定向指定」中直接购买使用（600金），指定替换 1 项天赋',
  }),
});

/** 16 种咪芽天赋 */
export const PET_TALENTS = Object.freeze({
  // 农业 4
  soil_affinity: Object.freeze({ id: 'soil_affinity', name: '泥土亲和', branch: 'farming', desc: '负责地块精选率 +8%' }),
  leaf_bug_sense: Object.freeze({ id: 'leaf_bug_sense', name: '润土护苗', branch: 'farming', desc: '驻菜园时浇水保水时长 +25%，施肥 15% 几率不扣肥料' }),
  harvest_hand: Object.freeze({ id: 'harvest_hand', name: '丰收巧手', branch: 'farming', desc: '负责地块产量 +8%' }),
  seed_keeper: Object.freeze({ id: 'seed_keeper', name: '催芽巧手', branch: 'farming', desc: '驻菜园时作物生长额外提速 +8%，成熟后耐放时间 +50% 不易枯' }),
  // 牧渔 4
  animal_friend: Object.freeze({ id: 'animal_friend', name: '动物朋友', branch: 'husbandry', desc: '动物掉清洁与生病率 -15%' }),
  water_listener: Object.freeze({ id: 'water_listener', name: '听水辨鱼', branch: 'husbandry', desc: '巨型鱼发现率 +6%' }),
  feed_saver: Object.freeze({ id: 'feed_saver', name: '饲养巧手', branch: 'husbandry', desc: '驻牧场时口粮续航 +10%' }),
  gentle_care: Object.freeze({ id: 'gentle_care', name: '温柔照护', branch: 'husbandry', desc: '驻牧场时幼崽成长提速 +10%，患病自动加速康复' }),
  // 烹饪与加工 4
  flame_sense: Object.freeze({ id: 'flame_sense', name: '火候敏感', branch: 'cooking', desc: '驻灶台时成菜精选率 +6%' }),
  pastry_hand: Object.freeze({ id: 'pastry_hand', name: '巧手匠心', branch: 'cooking', desc: '驻加工坊时加工提速 +8%，完工 8% 概率多产 1 份' }),
  flavor_knack: Object.freeze({ id: 'flavor_knack', name: '识味高手', branch: 'cooking', desc: '驻灶台时菜谱熟练度 +20%，热卖/推荐菜售价 +5%' }),
  thrifty_cook: Object.freeze({ id: 'thrifty_cook', name: '精打细算', branch: 'cooking', desc: '驻灶台连做 2 锅以上 20% 概率省 1 份原料；驻加工坊 10% 概率省 1 份原料' }),
  // 探索与生活 4
  born_explorer: Object.freeze({ id: 'born_explorer', name: '天生探险家', branch: 'exploration', desc: '全图探险耗时 -8%、探索度 +10%' }),
  frugal_traveler: Object.freeze({ id: 'frugal_traveler', name: '省吃俭用', branch: 'exploration', desc: '探险消耗补给时 15% 概率不扣除' }),
  sharp_memory: Object.freeze({ id: 'sharp_memory', name: '过目不忘', branch: 'exploration', desc: '学院学习速度 +10%；满任一大师证后驻守额外提速 +3%' }),
  treasure_instinct: Object.freeze({ id: 'treasure_instinct', name: '寻宝直觉', branch: 'exploration', desc: '探险隐藏花色蛋出率 +4%，遇特定事件额外捡旧物或珍珠' }),
});

/** 学院 4 系 16 级 */
export const ACADEMY_BRANCHES = Object.freeze({
  farming: Object.freeze({ id: 'farming', name: '农艺系' }),
  husbandry: Object.freeze({ id: 'husbandry', name: '牧渔系' }),
  cooking: Object.freeze({ id: 'cooking', name: '烹饪系' }),
  exploration: Object.freeze({ id: 'exploration', name: '探索系' }),
});

export const ACADEMY_TIERS = Object.freeze([
  Object.freeze({ tier: 1, name: '初级', hours: 6, cost: 100, minStage: 'sprout', payBonus: 0.05 }),
  Object.freeze({ tier: 2, name: '中级', hours: 12, cost: 350, minStage: 'sprout', payBonus: 0.10 }),
  Object.freeze({ tier: 3, name: '高级', hours: 24, cost: 1200, minStage: 'sprout', payBonus: 0.15 }),
  Object.freeze({ tier: 4, name: '大师', hours: 48, cost: 4000, minStage: 'sprout', payBonus: 0.20 }),
]);

export const ACADEMY_COURSES = Object.freeze({
  farming: Object.freeze([
    { tier: 1, id: 'farming_1', name: '农艺初级', ability: '自动浇水（最多管 2 块地）' },
    { tier: 2, id: 'farming_2', name: '农艺中级', ability: '自动施肥与除虫（最多管 2 块地）' },
    { tier: 3, id: 'farming_3', name: '农艺高级', ability: '管理 4 块土地并自动收获成熟作物' },
    { tier: 4, id: 'farming_4', name: '农艺大师', ability: '管理 6 块地并按地块计划自动续种' },
  ]),
  husbandry: Object.freeze([
    { tier: 1, id: 'husbandry_1', name: '牧渔初级', ability: '自动喂养动物（口粮续航 +15%），诱虫箱满自动收，牧场/鱼塘额外提速 +10%' },
    { tier: 2, id: 'husbandry_2', name: '牧渔中级', ability: '自动清洁动物与鱼塘换水，牧渔精选率 +10%、池塘好事件 +10%' },
    { tier: 3, id: 'husbandry_3', name: '牧渔高级', ability: '自动收取牧场与鱼塘产物，牧渔收获产量 +15%' },
    { tier: 4, id: 'husbandry_4', name: '牧渔大师', ability: '1宠双管牧场与鱼塘并自动续投鱼苗，再提速 +15%、巨型率 +5%、鱼王率 +2%' },
  ]),
  cooking: Object.freeze([
    { tier: 1, id: 'cooking_1', name: '烹饪初级', ability: '加工提速，驻灶台防糊时间 +25% 且做菜熟练度 +1' },
    { tier: 2, id: 'cooking_2', name: '烹饪中级', ability: '自动收加工成品、续排待料单，并按常备库存线自动补料' },
    { tier: 3, id: 'cooking_3', name: '烹饪高级', ability: '托管 1 口灶台：自动端菜上橱窗并按计划自动开下一锅' },
    { tier: 4, id: 'cooking_4', name: '烹饪大师', ability: '托管 2 口灶台：自动端菜上橱窗并按计划自动开下一锅' },
  ]),
  exploration: Object.freeze([
    { tier: 1, id: 'exploration_1', name: '探索初级', ability: '识别路线与草药线索' },
    { tier: 2, id: 'exploration_2', name: '探索中级', ability: '处理岔路与特殊事件' },
    { tier: 3, id: 'exploration_3', name: '探索高级', ability: '带队寻宝与残页发现加成' },
    { tier: 4, id: 'exploration_4', name: '探索大师', ability: '调查封闭路线与全队稳健率提升' },
  ]),
});

/** 8 条镇上打工线（短班高薪 + 下班带回实用特产；保留 24h 档兼容旧档） */
const JOB_BONUS_QTY = Object.freeze({ 2: 1, 6: 2, 12: 3, 24: 5 });
export const TOWN_JOBS = Object.freeze({
  bakery_helper: Object.freeze({ id: 'bakery_helper', name: '面包坊帮厨', pay: { 2: 90, 6: 240, 12: 450, 24: 840 }, perkItemId: 'butter', perkQty: JOB_BONUS_QTY, reqBranch: 'cooking', reqTier: 0, goodPersonalities: ['warmhearted'], goodTalents: ['pastry_hand', 'thrifty_cook'] }),
  mill_clerk: Object.freeze({ id: 'mill_clerk', name: '磨坊理货', pay: { 2: 90, 6: 240, 12: 450, 24: 840 }, perkItemId: 'grain_poultry_feed', perkQty: JOB_BONUS_QTY, reqBranch: 'farming', reqTier: 0, goodPersonalities: ['warmhearted'], goodTalents: ['harvest_hand', 'soil_affinity'] }),
  garden_keeper: Object.freeze({ id: 'garden_keeper', name: '园艺养护', pay: { 2: 120, 6: 320, 12: 600, 24: 1120 }, perkItemId: 'quality_fert', perkQty: JOB_BONUS_QTY, reqBranch: 'farming', reqTier: 1, goodPersonalities: ['warmhearted'], goodTalents: ['leaf_bug_sense', 'seed_keeper'] }),
  harbor_sorter: Object.freeze({ id: 'harbor_sorter', name: '渔港分拣', pay: { 2: 120, 6: 320, 12: 600, 24: 1120 }, perkItemId: 'water_purifier', perkQty: JOB_BONUS_QTY, reqBranch: 'husbandry', reqTier: 1, goodPersonalities: ['warmhearted'], goodTalents: ['water_listener', 'animal_friend'] }),
  weaver_apprentice: Object.freeze({ id: 'weaver_apprentice', name: '织布学徒', pay: { 2: 160, 6: 420, 12: 780, 24: 1440 }, perkItemId: 'yarn', perkQty: JOB_BONUS_QTY, reqBranch: 'husbandry', reqTier: 2, goodPersonalities: ['warmhearted'], goodTalents: ['feed_saver', 'gentle_care'] }),
  depot_porter: Object.freeze({ id: 'depot_porter', name: '货栈搬运', pay: { 2: 160, 6: 420, 12: 780, 24: 1440 }, perkItemId: 'ration', perkQty: JOB_BONUS_QTY, reqBranch: 'exploration', reqTier: 2, goodPersonalities: ['warmhearted'], goodTalents: ['frugal_traveler', 'born_explorer'] }),
  tavern_aide: Object.freeze({ id: 'tavern_aide', name: '酒楼帮工', pay: { 2: 210, 6: 560, 12: 1050, 24: 1920 }, perkItemId: 'salmon_mousse', perkQty: JOB_BONUS_QTY, reqBranch: 'cooking', reqTier: 3, goodPersonalities: ['warmhearted'], goodTalents: ['flame_sense', 'flavor_knack'] }),
  manor_advisor: Object.freeze({ id: 'manor_advisor', name: '庄园顾问', pay: { 2: 280, 6: 750, 12: 1400, 24: 2560 }, perkItemId: 'catnip_treat', perkQty: JOB_BONUS_QTY, reqBranch: 'dual_3', reqTier: 3, goodPersonalities: ['warmhearted'], goodTalents: ['sharp_memory', 'treasure_instinct'] }),
});

export const JOB_PROFICIENCY_TIERS = Object.freeze([
  Object.freeze({ id: 'novice', name: '新手', minHours: 0, payBonus: 0 }),
  Object.freeze({ id: 'adept', name: '熟手', minHours: 12, payBonus: 0.10 }),
  Object.freeze({ id: 'skilled', name: '熟练', minHours: 48, payBonus: 0.20 }),
  Object.freeze({ id: 'expert', name: '专家', minHours: 120, payBonus: 0.30 }),
]);

export function getJobProficiencyTier(hours) {
  const h = Math.max(0, Number(hours) || 0);
  let tier = JOB_PROFICIENCY_TIERS[0];
  for (const t of JOB_PROFICIENCY_TIERS) {
    if (h >= t.minHours) tier = t;
  }
  return tier;
}

export function isRecipeUnlocked(state, recipe) {
  if (!recipe) return { ok: false, reason: '未知菜谱' };
  if (recipe.unlockLevel > state.level) {
    return { ok: false, reason: `需庄园 Lv.${recipe.unlockLevel}` };
  }
  const crops = state.expeditions?.permanentDiscoveries?.crops || [];
  const fish = state.expeditions?.permanentDiscoveries?.fish || [];
  for (const reqD of recipe.requiresDiscovery || []) {
    if (!crops.includes(reqD) && !fish.includes(reqD)) {
      return { ok: false, reason: `需探险发现「${ITEMS[reqD]?.name || reqD}」` };
    }
  }
  const shards = state.expeditions?.permanentDiscoveries?.shards || [];
  const totalShards = (recipe.shardsRequired || []).length;
  if (totalShards > 0) {
    const haveShards = recipe.shardsRequired.filter((s) => shards.includes(s)).length;
    if (haveShards < totalShards) {
      return { ok: false, reason: `宴席残页 ${haveShards}/${totalShards}` };
    }
  }
  return { ok: true, reason: null };
}

export function getDishSalePrice(unitPrice, isRecommended, isHot, hasFlavorKnack) {
  const price = unitPrice * (isRecommended ? 1.15 : 1);
  return Math.max(1, Math.round(price * (hasFlavorKnack && (isHot || isRecommended) ? 1.05 : 1)));
}

/** 扩建定价 */
export const EXPANSION_COSTS = Object.freeze({
  // 土地 3..12 共 72,830 金
  plots: Object.freeze([0, 0, 180, 450, 1200, 2500, 4000, 6000, 8500, 12000, 16000, 22000]),
  // 灶台：开局自带 3 口，4..6 口扩建 (累计 18,200)
  stoves: Object.freeze([0, 0, 0, 2200, 6000, 10000]),
  // 橱窗（餐桌）与营业能力 1..6 档：开局 3 格 18 份/h，满级 8 格 48 份/h（每格 6 份/h，匹配提速后灶台）
  showcaseTiers: Object.freeze([
    Object.freeze({ tier: 1, name: '初创小铺', slots: 3, ratePerHour: 18, cost: 0 }),
    Object.freeze({ tier: 2, name: '街角小店', slots: 4, ratePerHour: 24, cost: 600 }),
    Object.freeze({ tier: 3, name: '中型餐馆', slots: 5, ratePerHour: 30, cost: 1600 }),
    Object.freeze({ tier: 4, name: '扩建餐厅', slots: 6, ratePerHour: 36, cost: 3200 }),
    Object.freeze({ tier: 5, name: '高级食肆', slots: 7, ratePerHour: 42, cost: 4200 }),
    Object.freeze({ tier: 6, name: '满级庄园餐厅', slots: 8, ratePerHour: 48, cost: 4900 }),
  ]),
  // 牧场栏位上限 (初始 4 只，最高 16 只)
  ranchCapacitySteps: Object.freeze([
    Object.freeze({ cap: 4, cost: 0 }),
    Object.freeze({ cap: 6, cost: 800 }),
    Object.freeze({ cap: 8, cost: 1800 }),
    Object.freeze({ cap: 10, cost: 3200 }),
    Object.freeze({ cap: 12, cost: 5000 }),
    Object.freeze({ cap: 16, cost: 7500 }),
  ]),
  // 加工位扩建（食品线与复合线默认 2 位、上限 4 位；织造线默认 1 位、上限 3 位）
  processingSlots: Object.freeze({
    food: Object.freeze([0, 0, 1200, 3200]),
    compound: Object.freeze([0, 0, 1800, 4500]),
    craft: Object.freeze([0, 1500, 4000]),
  }),
});

/** 零成本破产兜底杂活（共享 2h 刷新） */
export const CHORES = Object.freeze({
  weed_garden: Object.freeze({ id: 'weed_garden', name: '除草整理', gold: 14, rewards: [{ id: 'forage', qty: 3 }], desc: '获得：嫩牧草×3、14金、3经验' }),
  turn_soil: Object.freeze({ id: 'turn_soil', name: '翻土捉虫', gold: 14, rewards: [{ id: 'live_bug', qty: 3 }], desc: '获得：活虫×3、14金、3经验' }),
  shore_pick: Object.freeze({ id: 'shore_pick', name: '塘边拾取', gold: 16, rewards: [{ id: 'seashell', qty: 2 }, { id: 'waterweed', qty: 2 }], desc: '获得：贝壳×2、水草×2、16金、3经验' }),
});

/** 统一物品字典 ITEMS（涵盖所有可入仓物品） */
function buildItemsCatalog() {
  const map = {};

  // 1. 作物产物 & 种子
  for (const crop of Object.values(CROPS)) {
    const mapName = crop.rare ? (EXPEDITION_MAPS[crop.sourceMapId]?.name || '探险地图') : '';
    const choreCrop = Object.values(CHORES).find((ch) => (ch.rewards || []).some((rw) => rw.id === crop.id));
    map[crop.id] = Object.freeze({
      id: crop.id,
      name: crop.name,
      category: crop.rare ? 'rare' : 'crop',
      subCategory: crop.group,
      sellPrice: crop.sellPrice,
      buyPrice: null,
      unlockLevel: crop.unlockLevel,
      rare: crop.rare,
      sourceHint: crop.rare
        ? `探险「${mapName}」发现种子后，在菜园种植收获（Lv.${crop.unlockLevel}）`
        : `菜园种「${crop.name}」收获（商店→种子买种，Lv.${crop.unlockLevel}）${choreCrop ? `，或杂活「${choreCrop.name}」免费领` : ''}`,
    });
    const seedId = `seed_${crop.id}`;
    map[seedId] = Object.freeze({
      id: seedId,
      name: `${crop.name}种子`,
      category: crop.rare ? 'rare' : 'seed',
      subCategory: 'seed',
      cropId: crop.id,
      sellPrice: Math.max(1, Math.floor(crop.seedBuyPrice * 0.5)),
      buyPrice: crop.seedBuyPrice,
      unlockLevel: crop.unlockLevel,
      rare: crop.rare,
      sourceHint: crop.rare
        ? `探险「${mapName}」发现后解锁，可在商店→种子回购（${crop.seedBuyPrice}金）`
        : `商店→种子购买（${crop.seedBuyPrice}金，Lv.${crop.unlockLevel}）`,
    });
  }

  // 2. 牧场产物
  for (const prod of Object.values(ANIMAL_PRODUCTS)) {
    const producers = Object.values(ANIMALS).filter((a) => a.productId === prod.id);
    const producerStr = producers.length > 0
      ? producers.map((a) => `「${a.name}」(Lv.${a.unlockLevel})`).join(' / ')
      : '牧场动物';
    map[prod.id] = Object.freeze({
      id: prod.id,
      name: prod.name,
      category: 'ranch',
      subCategory: 'animal_product',
      sellPrice: prod.sellPrice,
      buyPrice: null,
      unlockLevel: prod.unlockLevel,
      rare: false,
      sourceHint: `牧场养${producerStr}成年产出（商店→动物购入）`,
    });
  }

  // 3. 水产与鱼苗
  for (const aq of Object.values(AQUATICS)) {
    const poolName = POND_POOLS[aq.pool]?.name || '鱼塘';
    const mapName = aq.rare ? (EXPEDITION_MAPS[aq.sourceMapId]?.name || '探险地图') : '';
    map[aq.id] = Object.freeze({
      id: aq.id,
      name: aq.name,
      category: aq.rare ? 'rare' : 'pond',
      subCategory: aq.pool,
      sellPrice: aq.sellPrice,
      buyPrice: null,
      unlockLevel: aq.unlockLevel,
      rare: aq.rare,
      sourceHint: aq.rare
        ? `探险「${mapName}」得苗后在鱼塘「${poolName}」养殖（Lv.${aq.unlockLevel}）`
        : `牧渔→鱼塘「${poolName}」投苗养殖（商店→鱼苗买苗，Lv.${aq.unlockLevel}）`,
    });
    const fryId = `fry_${aq.id}`;
    map[fryId] = Object.freeze({
      id: fryId,
      name: `${aq.name}苗`,
      category: aq.rare ? 'rare' : 'fry',
      subCategory: 'fry',
      poolType: aq.pool,
      aquaticId: aq.id,
      sellPrice: Math.max(2, Math.floor(aq.fryBuyPrice * 0.5)),
      buyPrice: aq.fryBuyPrice,
      unlockLevel: aq.unlockLevel,
      rare: aq.rare,
      sourceHint: aq.rare
        ? `探险「${mapName}」发现后解锁，可在商店→鱼苗回购（${aq.fryBuyPrice}金）`
        : `商店→鱼苗购买（${aq.fryBuyPrice}金，Lv.${aq.unlockLevel}）`,
    });
  }

  // 4. 24 种标准加工品
  for (const g of Object.values(PROCESSED_GOODS)) {
    const durStr = formatHoursShort(g.hours);
    map[g.id] = Object.freeze({
      id: g.id,
      name: g.name,
      category: 'processed',
      subCategory: g.tier,
      sellPrice: g.sellPrice,
      buyPrice: g.buyPrice ?? null,
      unlockLevel: g.unlockLevel,
      rare: false,
      sourceHint: g.buyPrice
        ? `加工→标准加工制作（Lv.${g.unlockLevel}，${durStr}），或商店→工具购买（${g.buyPrice}金）`
        : `加工→标准加工制作（Lv.${g.unlockLevel}，${durStr}）`,
    });
  }

  // 5. 副产物（活虫归属饲料大类，麦麸/米糠保留材料分类并同时开放商店→饲料购买）
  const BYPRODUCT_SOURCE_HINTS = {
    wheat_bran: '加工→饲料与饵用小麦×2即时碾制（得麦麸×4）；加工「面粉」副产（×2）；或商店→饲料直购（6金）',
    rice_bran: '加工→饲料与饵用香稻×2即时碾制（得米糠×4）；商店→饲料直购（6金）；或探险拾得',
    shrimp_crumbs: '加工→标准加工做「虾干」副产（Lv.4，河虾×2 → 虾干×2 + 虾干碎×1）',
    seashell: '杂活「塘边拾取」免费得（×2）；加工「贝干」副产（Lv.7）；或探险拾得',
    waterweed: '杂活「塘边拾取」免费得（×2）；鱼塘水质 25% 及以下清塘或收获事件；或探险拾得',
    live_bug: '杂活「翻土捉虫」免费得（×3）；设施「诱虫箱」收取；菜园除虫；或商店→饲料购买（10金）',
    pearl: '鱼塘收获触发「贝壳藏珠」事件，或探险（松林古井/远湾礁岸/寒潭古院）拾得',
    pond_relic: '鱼塘收获触发「塘底旧物」事件，或探险（松林古井/旧梯田/远湾礁岸/寒潭古院）拾得',
  };
  for (const b of Object.values(BYPRODUCTS)) {
    const isBug = b.id === 'live_bug';
    map[b.id] = Object.freeze({
      id: b.id,
      name: b.name,
      category: isBug ? 'feed' : (b.id === 'pearl' || b.id === 'pond_relic' ? 'rare' : 'material'),
      subCategory: isBug ? 'animal_feed' : 'byproduct',
      sellPrice: b.sellPrice,
      buyPrice: b.buyPrice ?? null,
      unlockLevel: b.unlockLevel,
      rare: b.id === 'pearl' || b.id === 'pond_relic',
      sourceHint: BYPRODUCT_SOURCE_HINTS[b.id] || '加工副产或鱼塘/探险获得',
    });
  }

  // 6. 独立成品饲料（不含直接作物/虫，因它们已在上面注册）
  const feedDefs = [
    { id: 'hay_bundle', name: '干草束', sellPrice: 20, buyPrice: 36, unlockLevel: 3 },
    { id: 'fine_hay_bundle', name: '优质干草束', sellPrice: 24, buyPrice: 44, unlockLevel: 3 },
    { id: 'grain_poultry_feed', name: '谷物禽料', sellPrice: 5, buyPrice: 9, unlockLevel: 1 },
    { id: 'nutri_poultry_feed', name: '营养禽料', sellPrice: 6, buyPrice: 11, unlockLevel: 1 },
    { id: 'veggie_basket', name: '蔬菜篮', sellPrice: 22, buyPrice: 38, unlockLevel: 5 },
    { id: 'sugar_water', name: '糖水', sellPrice: 5, buyPrice: 10, unlockLevel: 6 },
    { id: 'nectar', name: '花蜜', sellPrice: 6, buyPrice: 12, unlockLevel: 6 },
    { id: 'rich_nectar', name: '浓花蜜', sellPrice: 8, buyPrice: 15, unlockLevel: 6 },
  ];
  for (const f of feedDefs) {
    map[f.id] = Object.freeze({
      id: f.id,
      name: f.name,
      category: 'feed',
      subCategory: 'animal_feed',
      sellPrice: f.sellPrice,
      buyPrice: f.buyPrice,
      unlockLevel: f.unlockLevel,
      rare: false,
      sourceHint: `加工→饲料与饵即时制作，或商店→饲料购买（${f.buyPrice}金）`,
    });
  }

  // 7. 鱼饵
  for (const bait of Object.values(BAITS)) {
    map[bait.id] = Object.freeze({
      id: bait.id,
      name: bait.name,
      category: 'feed',
      subCategory: 'bait',
      sellPrice: bait.sellPrice,
      buyPrice: bait.buyPrice,
      unlockLevel: bait.unlockLevel,
      rare: false,
      sourceHint: `加工→饲料与饵（或鱼塘快捷制饵）即时制作，或商店→饲料购买（${bait.buyPrice}金）`,
    });
  }

  // 8. 肥料
  for (const fert of Object.values(FERTILIZERS)) {
    const canCraft = Object.values(FEED_AND_BAIT_RECIPES).some((r) => r.outputId === fert.id);
    map[fert.id] = Object.freeze({
      id: fert.id,
      name: fert.name,
      category: 'feed',
      subCategory: 'fertilizer',
      sellPrice: fert.sellPrice,
      buyPrice: fert.buyPrice,
      unlockLevel: fert.unlockLevel,
      rare: false,
      sourceHint: canCraft
        ? `加工→饲料与饵即时制作，或商店→工具购买（${fert.buyPrice}金）`
        : `商店→工具购买（${fert.buyPrice}金，Lv.${fert.unlockLevel}）`,
    });
  }

  // 9. 探险装备、补给、72h 布品
  for (const eq of Object.values(EXPEDITION_EQUIPMENT)) {
    map[eq.id] = Object.freeze({
      id: eq.id,
      name: eq.name,
      category: 'craft',
      subCategory: 'equipment',
      sellPrice: eq.sellPrice,
      buyPrice: eq.buyPrice,
      unlockLevel: eq.unlockLevel,
      rare: false,
      sourceHint: `加工→织造手作制作（${formatHoursShort(eq.hours)}），或商店→工具购买（${eq.buyPrice}金）`,
    });
  }
  for (const sup of Object.values(EXPEDITION_SUPPLIES)) {
    const shopLabel = sup.id === 'ration' ? '商店→饲料' : (sup.id === 'pet_medicine' ? '商店→小宠' : '商店→工具');
    const extraCraft = sup.id === 'torch'
      ? '，或在加工→饲料与饵拆解「塘底旧物」获得'
      : (sup.id === 'anti_bug_powder'
        ? '，或在加工→饲料与饵即时制作（水草×1 + 嫩牧草×1 → ×2）'
        : (sup.id === 'ration'
          ? '，或在加工→饲料与饵即时制作（小麦×2 + 玉米×1 → ×3）'
          : ''));
    map[sup.id] = Object.freeze({
      id: sup.id,
      name: sup.name,
      category: 'supply',
      subCategory: 'supply',
      sellPrice: sup.sellPrice,
      buyPrice: sup.buyPrice,
      unlockLevel: sup.unlockLevel,
      rare: false,
      sourceHint: `${shopLabel}购买（${sup.buyPrice}金，Lv.${sup.unlockLevel}）${extraCraft}`,
    });
  }
  for (const ag of Object.values(ANIMAL_GROWTH_ITEMS)) {
    map[ag.id] = Object.freeze({
      id: ag.id,
      name: ag.name,
      category: 'tool',
      subCategory: 'ranch_care',
      sellPrice: ag.sellPrice,
      buyPrice: ag.buyPrice,
      unlockLevel: ag.unlockLevel,
      rare: false,
      desc: ag.desc,
      sourceHint: `商店→工具购买（${ag.buyPrice}金，Lv.${ag.unlockLevel}）`,
    });
  }
  for (const pc of Object.values(PET_CARE_ITEMS)) {
    map[pc.id] = Object.freeze({
      id: pc.id,
      name: pc.name,
      category: 'tool',
      subCategory: 'pet_care',
      sellPrice: pc.sellPrice,
      buyPrice: pc.buyPrice,
      unlockLevel: pc.unlockLevel,
      rare: false,
      desc: pc.desc,
      sourceHint: `商店→小宠购买（${pc.buyPrice}金，Lv.${pc.unlockLevel}）`,
    });
  }
  for (const pt of Object.values(PET_TRAINING_ITEMS)) {
    map[pt.id] = Object.freeze({
      id: pt.id,
      name: pt.name,
      category: 'tool',
      subCategory: 'pet_training',
      sellPrice: pt.sellPrice,
      buyPrice: pt.buyPrice,
      unlockLevel: pt.unlockLevel,
      rare: false,
      desc: pt.desc,
      sourceHint: `在小宠详情「性格天赋」中直接购买使用（${pt.buyPrice}金）`,
    });
  }
  for (const care of Object.values(CLOTH_CARE_ITEMS)) {
    map[care.id] = Object.freeze({
      id: care.id,
      name: care.name,
      category: 'craft',
      subCategory: 'cloth_care',
      sellPrice: care.sellPrice,
      buyPrice: care.buyPrice,
      unlockLevel: care.unlockLevel,
      rare: false,
      sourceHint: `加工→织造手作即时制作，或商店→工具购买（${care.buyPrice}金）`,
    });
  }

  return Object.freeze(map);
}

export const ITEMS = buildItemsCatalog();

/** 获取物品基础单价（按产出卖出价值估算） */
export function getItemBaseValue(itemId) {
  const item = ITEMS[itemId];
  if (!item) return 0;
  return item.sellPrice || 0;
}

/** 计算菜谱单份成本与基础售价 */
export function computeRecipeUnitCost(recipeId, doubleIngredients = false) {
  const recipe = RECIPES[recipeId];
  if (!recipe) return 0;
  const batchOut = getBatchOutputForHours(recipe.hours);
  let potCost = 0;
  for (const ing of recipe.ingredients) {
    potCost += getItemBaseValue(ing.id) * ing.qty;
  }
  const mult = doubleIngredients ? 2 : 1;
  return Math.round(((potCost * mult) / batchOut) * 100) / 100;
}

export function getItemSellUnitPrice(itemId, quality = 'normal') {
  const item = ITEMS[itemId];
  if (!item) return 0;
  const q = QUALITIES[quality] ? quality : 'normal';
  return Math.max(1, Math.round((item.sellPrice || 1) * (QUALITIES[q]?.multiplier || 1.0)));
}

export function computeRecipePricing(recipeId, masteryXp = 0, quality = 'normal', doubleIngredients = false) {
  const recipe = RECIPES[recipeId];
  if (!recipe) return { unitCost: 0, baseUnitPrice: 0, unitPrice: 0, batchOutput: 1 };
  const batchOut = getBatchOutputForHours(recipe.hours);
  const singleUnitCost = computeRecipeUnitCost(recipeId, false);
  const normalBaseUnitPrice = Math.max(2, Math.round(singleUnitCost + recipe.markup));
  const isDouble = Boolean(doubleIngredients);
  const unitCost = isDouble ? computeRecipeUnitCost(recipeId, true) : singleUnitCost;
  const baseUnitPrice = isDouble
    ? Math.max(normalBaseUnitPrice + 1, Math.round(singleUnitCost + recipe.markup + singleUnitCost * DOUBLE_INGREDIENT_VALUE_MULT))
    : normalBaseUnitPrice;
  const tier = getMasteryTier(masteryXp);
  const qMul = (QUALITIES[quality] || QUALITIES.normal).multiplier;
  const unitPrice = Math.max(2, Math.round(baseUnitPrice * (1 + tier.priceBonus) * qMul));
  return { unitCost, baseUnitPrice, unitPrice, batchOutput: batchOut };
}

/** 根据原料品质偏好/平均权重、菜谱熟练度与厨师天赋推算成菜品质分布与定价（预览与结算同源） */
export function estimateCookQualityOutcome(recipeId, masteryXp = 0, ingredientWeightOrQuality = 'normal', opts = {}) {
  const recipe = RECIPES[recipeId];
  if (!recipe) {
    return {
      unitCost: 0,
      baseUnitPrice: 0,
      batchOutput: 1,
      normalPrice: 0,
      finePrice: 0,
      primePrice: 0,
      normalProb: 1,
      fineProb: 0,
      primeProb: 0,
      expectedUnitPrice: 0,
    };
  }
  const avgWeight = typeof ingredientWeightOrQuality === 'number'
    ? Math.max(0, Math.min(2, ingredientWeightOrQuality))
    : (QUALITIES[ingredientWeightOrQuality]?.weight || 0);
  const tier = getMasteryTier(masteryXp);
  const flameSenseBonus = opts.flameSense ? 0.06 : 0;
  const carefulBonus = opts.careful ? 0.04 : 0;
  const isDouble = Boolean(opts.doubleIngredients);

  const primeProb = Math.min(0.45, 0.01 + avgWeight * 0.08 + (isDouble ? DOUBLE_INGREDIENT_PRIME_BONUS : 0));
  const rawFine = Math.min(0.75, 0.08 + tier.fineBonus + avgWeight * 0.14 + flameSenseBonus + carefulBonus + (isDouble ? DOUBLE_INGREDIENT_FINE_BONUS : 0));
  const fineProb = Math.max(0, Math.min(1 - primeProb, rawFine));
  const normalProb = Math.max(0, 1 - primeProb - fineProb);

  const pNorm = computeRecipePricing(recipeId, masteryXp, 'normal', isDouble);
  const pFine = computeRecipePricing(recipeId, masteryXp, 'fine', isDouble);
  const pPrime = computeRecipePricing(recipeId, masteryXp, 'prime', isDouble);
  const expectedUnitPrice = Math.round(
    (pNorm.unitPrice * normalProb + pFine.unitPrice * fineProb + pPrime.unitPrice * primeProb) * 100
  ) / 100;

  return {
    unitCost: pNorm.unitCost,
    baseUnitPrice: pNorm.baseUnitPrice,
    batchOutput: pNorm.batchOutput,
    normalPrice: pNorm.unitPrice,
    finePrice: pFine.unitPrice,
    primePrice: pPrime.unitPrice,
    normalProb,
    fineProb,
    primeProb,
    expectedUnitPrice,
  };
}

/**
 * 仓库「用途」反查函数
 * 返回该物品可喂谁、可加工什么、可做什么菜、可做什么装备/家具/肥料与来源说明
 */
export function getItemUsages(itemId) {
  const item = ITEMS[itemId] || null;
  if (!item) return null;

  const feedsAnimals = [];
  for (const [diet, opts] of Object.entries(ANIMAL_DIET_ITEMS)) {
    const hit = opts.find((o) => o.itemId === itemId);
    if (hit) {
      const speciesNames = Object.values(ANIMALS)
        .filter((a) => a.diet === diet)
        .map((a) => ({ id: a.id, name: a.name, hours: hit.hours, fineBonus: hit.fineBonus }));
      feedsAnimals.push(...speciesNames);
    }
  }

  const feedsPools = [];
  if (BAITS[itemId]) {
    for (const aq of Object.values(AQUATICS)) {
      if (aq.acceptBaits.includes(itemId)) {
        feedsPools.push({ id: aq.id, name: aq.name, pool: POND_POOLS[aq.pool].name });
      }
    }
  }

  const craftsProcessed = [];
  for (const g of Object.values(PROCESSED_GOODS)) {
    if (g.ingredients.some((i) => i.id === itemId)) {
      craftsProcessed.push({ id: g.id, name: g.name, hours: g.hours, unlockLevel: g.unlockLevel });
    }
  }

  const craftsFeedsAndTools = [];
  for (const r of Object.values(FEED_AND_BAIT_RECIPES)) {
    if (r.ingredients.some((i) => i.id === itemId)) {
      craftsFeedsAndTools.push({ id: r.id, name: r.name, outputId: r.outputId, outputQty: r.outputQty });
    }
  }

  const craftsEquipment = [];
  for (const eq of Object.values(EXPEDITION_EQUIPMENT)) {
    if (eq.ingredients.some((i) => i.id === itemId)) {
      craftsEquipment.push({ id: eq.id, name: eq.name, unlockLevel: eq.unlockLevel });
    }
  }
  for (const cc of Object.values(CLOTH_CARE_ITEMS)) {
    if (cc.ingredients.some((i) => i.id === itemId)) {
      craftsEquipment.push({ id: cc.id, name: cc.name, unlockLevel: cc.unlockLevel });
    }
  }

  const craftsFurniture = [];
  for (const fur of Object.values(FURNITURE)) {
    if (fur.ingredients.some((i) => i.id === itemId)) {
      craftsFurniture.push({ id: fur.id, name: fur.name, tier: fur.tier });
    }
  }

  const cooksRecipes = [];
  for (const rec of Object.values(RECIPES)) {
    if (rec.ingredients.some((i) => i.id === itemId)) {
      cooksRecipes.push({ id: rec.id, name: rec.name, hours: rec.hours, unlockLevel: rec.unlockLevel });
    }
  }

  const otherUses = [];
  if (item.subCategory === 'seed' && item.cropId) {
    otherUses.push(`菜园播种种植「${CROPS[item.cropId].name}」`);
  }
  if (item.subCategory === 'fertilizer' || FERTILIZERS[itemId]) {
    otherUses.push(`菜园施肥：${FERTILIZERS[itemId].desc}`);
  }
  if (AQUATICS[item.aquaticId]) {
    const aq = AQUATICS[item.aquaticId];
    otherUses.push(`${POND_POOLS[aq.pool].name}投苗养殖「${aq.name}」`);
  }
  if (EXPEDITION_SUPPLIES[itemId]) {
    otherUses.push(EXPEDITION_SUPPLIES[itemId].desc);
  }
  if (ANIMAL_GROWTH_ITEMS[itemId]) {
    otherUses.push(`牧场促长：${ANIMAL_GROWTH_ITEMS[itemId].desc}`);
  }
  if (PET_CARE_ITEMS[itemId]) {
    otherUses.push(`小宠道具：${PET_CARE_ITEMS[itemId].desc}`);
  }
  if (PET_TRAINING_ITEMS[itemId]) {
    otherUses.push(`小宠道具：${PET_TRAINING_ITEMS[itemId].desc}`);
  }
  if (itemId === 'peach_ration') {
    otherUses.push('探险高级补给：提升特殊事件与珍稀收获触发率');
  }
  if (EXPEDITION_EQUIPMENT[itemId]) {
    otherUses.push(`探险装备：${EXPEDITION_EQUIPMENT[itemId].desc}`);
  }
  if (CLOTH_CARE_ITEMS[itemId]) {
    otherUses.push(`庄园布品养护：${CLOTH_CARE_ITEMS[itemId].desc}`);
  }
  if (itemId === 'pearl') {
    otherUses.push('用于制作高阶地图纪念收藏与限定珍品委托');
  }
  if (itemId === 'seashell') {
    otherUses.push('用于制作丰收肥与专业委托');
  }

  return {
    item,
    feedsAnimals,
    feedsPools,
    craftsProcessed,
    craftsFeedsAndTools,
    craftsEquipment,
    craftsFurniture,
    cooksRecipes,
    otherUses,
    sourceHint: item.sourceHint,
  };
}

function fmtIngredientsInline(ingredients = []) {
  return ingredients.map((i) => `${ITEMS[i.id]?.name || i.id}×${i.qty}`).join(' + ');
}

function resolveShopCatForItem(itemId) {
  if (itemId.startsWith('seed_')) return { cat: 'seed', label: '商店→种子' };
  if (itemId.startsWith('fry_')) return { cat: 'fry', label: '商店→鱼苗' };
  if (PET_CARE_ITEMS[itemId] || PET_TRAINING_ITEMS[itemId] || itemId === 'pet_medicine') return { cat: 'pet', label: '商店→小宠' };
  if (FERTILIZERS[itemId] || ANIMAL_GROWTH_ITEMS[itemId] || CLOTH_CARE_ITEMS[itemId] || EXPEDITION_EQUIPMENT[itemId]
    || itemId === 'torch' || itemId === 'herb_trowel' || itemId === 'peach_ration'
    || itemId === 'anti_bug_powder' || itemId === 'water_purifier') {
    return { cat: 'tool', label: '商店→工具' };
  }
  if (BAITS[itemId] || itemId === 'ration' || itemId === 'live_bug' || itemId === 'wheat_bran' || itemId === 'rice_bran' || ITEMS[itemId]?.subCategory === 'animal_feed') {
    return { cat: 'feed', label: '商店→饲料' };
  }
  return null;
}

/**
 * 全物品「精准获取方式」结构化反查（数据单一真源，自动推导所有真实途径与直达入口）
 */
export function getItemSourceDetail(itemId) {
  const item = ITEMS[itemId] || null;
  if (!item) return null;

  const methods = [];
  const pushMethod = (label, detail, jump = null) => {
    methods.push({ label, detail, jump });
  };

  // 1. 菜园作物
  if (CROPS[itemId]) {
    const c = CROPS[itemId];
    if (c.rare) {
      const mapName = EXPEDITION_MAPS[c.sourceMapId]?.name || '探险地图';
      pushMethod(
        '探险发现',
        `派小宠去「${mapName}」探险发现「${c.name}种子」（Lv.${c.unlockLevel}），之后可在菜园种植或在商店→种子回购（${c.seedBuyPrice}金）`,
        { tab: 'pets', sub: 'expedition', label: '去探险' },
      );
      pushMethod(
        '菜园种植',
        `拿到种子后在菜园播种收获（最短 ${formatHoursShort(c.baseHours)}）`,
        { tab: 'farm', cropId: c.id, label: '去菜园' },
      );
    } else {
      pushMethod(
        '菜园种植',
        `在菜园种「${c.name}」收获（Lv.${c.unlockLevel}，最短 ${formatHoursShort(c.baseHours)}；种子在商店→种子买，${c.seedBuyPrice}金/颗）`,
        { tab: 'farm', cropId: c.id, label: '去菜园种植' },
      );
    }
  }

  // 2. 种子 / 鱼苗
  if (itemId.startsWith('seed_') && CROPS[itemId.slice(5)]) {
    const c = CROPS[itemId.slice(5)];
    if (c.rare) {
      const mapName = EXPEDITION_MAPS[c.sourceMapId]?.name || '探险地图';
      pushMethod('探险发现', `派小宠去「${mapName}」探险首次发现`, { tab: 'pets', sub: 'expedition', label: '去探险' });
      pushMethod('商店回购', `发现后可在商店→种子回购（${c.seedBuyPrice}金，Lv.${c.unlockLevel}）`, { tab: 'shop', shopCat: 'seed', label: '去商店→种子' });
    } else {
      pushMethod('商店购买', `商店→种子直接购买（${c.seedBuyPrice}金，Lv.${c.unlockLevel}）`, { tab: 'shop', shopCat: 'seed', label: '去商店→种子' });
    }
  }
  if (itemId.startsWith('fry_') && AQUATICS[itemId.slice(4)]) {
    const aq = AQUATICS[itemId.slice(4)];
    if (aq.rare) {
      const mapName = EXPEDITION_MAPS[aq.sourceMapId]?.name || '探险地图';
      pushMethod('探险发现', `派小宠去「${mapName}」探险首次发现`, { tab: 'pets', sub: 'expedition', label: '去探险' });
      pushMethod('商店回购', `发现后可在商店→鱼苗回购（${aq.fryBuyPrice}金，Lv.${aq.unlockLevel}）`, { tab: 'shop', shopCat: 'fry', label: '去商店→鱼苗' });
    } else {
      pushMethod('商店购买', `商店→鱼苗直接购买（${aq.fryBuyPrice}金，Lv.${aq.unlockLevel}）`, { tab: 'shop', shopCat: 'fry', label: '去商店→鱼苗' });
    }
  }

  // 3. 牧场动物产出
  const animalProducers = Object.values(ANIMALS).filter((a) => a.productId === itemId);
  for (const a of animalProducers) {
    pushMethod(
      '牧场养殖',
      `在牧场养「${a.name}」（商店→动物 ${a.buyPrice}金，Lv.${a.unlockLevel}），成年后每隔 ${formatHoursShort(a.cycleHours)} 产出 ×${a.qtyPerCycle}`,
      { tab: 'ranch', sub: 'ranch', label: '去牧场' },
    );
  }

  // 4. 鱼塘水产
  if (AQUATICS[itemId]) {
    const aq = AQUATICS[itemId];
    const poolName = POND_POOLS[aq.pool]?.name || '鱼塘';
    if (aq.rare) {
      const mapName = EXPEDITION_MAPS[aq.sourceMapId]?.name || '探险地图';
      pushMethod('探险得苗', `先派小宠去「${mapName}」探险发现「${aq.name}苗」`, { tab: 'pets', sub: 'expedition', label: '去探险' });
    }
    pushMethod(
      '鱼塘养殖',
      `在牧渔→鱼塘「${poolName}」投放「${aq.name}苗」养殖（Lv.${aq.unlockLevel}，${formatHoursShort(aq.hours)}；商店→鱼苗 ${aq.fryBuyPrice}金）`,
      { tab: 'ranch', sub: 'pond', poolId: aq.pool, label: '去鱼塘' },
    );
  }

  // 5. 标准加工主产
  if (PROCESSED_GOODS[itemId]) {
    const g = PROCESSED_GOODS[itemId];
    const bpText = (g.byproducts || []).length > 0
      ? `，附带副产 ${g.byproducts.map((b) => `${ITEMS[b.id]?.name || b.id}×${b.qty}`).join('、')}`
      : '';
    pushMethod(
      '标准加工',
      `加工→标准加工制作：${fmtIngredientsInline(g.ingredients)} → ${g.name}×${g.outputQty}（Lv.${g.unlockLevel}，${formatHoursShort(g.hours)}${bpText}）`,
      { tab: 'process', sub: 'standard', label: `去加工做${g.name}` },
    );
  }

  // 6. 标准加工副产（如 麦麸 ← 面粉、虾干碎 ← 虾干、贝壳 ← 贝干）
  for (const g of Object.values(PROCESSED_GOODS)) {
    const bp = (g.byproducts || []).find((b) => b.id === itemId);
    if (bp) {
      pushMethod(
        `加工「${g.name}」副产`,
        `去【加工 → 标准加工】做「${g.name}」（${fmtIngredientsInline(g.ingredients)}，${formatHoursShort(g.hours)}，Lv.${g.unlockLevel}），收成品时同时得 ${g.name}×${g.outputQty} + ${item.name}×${bp.qty}`,
        { tab: 'process', sub: 'standard', label: `去加工做${g.name}` },
      );
    }
  }

  // 7. 饲料/鱼饵/肥料/副产回收（即时制作）
  for (const r of Object.values(FEED_AND_BAIT_RECIPES)) {
    const isMain = r.outputId === itemId;
    const extraHit = (r.extraOutputs || []).find((ex) => ex.id === itemId);
    if (isMain || extraHit) {
      const outQty = isMain ? r.outputQty : extraHit.qty;
      pushMethod(
        '加工→饲料与饵',
        `在【加工 → 饲料与饵】即时制作：${fmtIngredientsInline(r.ingredients)} → ${item.name}×${outQty}（Lv.${r.unlockLevel}）`,
        { tab: 'process', sub: 'feedbait', label: '去加工→饲料与饵' },
      );
    }
  }

  // 8. 织造手作（装备 & 72h 布品）
  if (EXPEDITION_EQUIPMENT[itemId]) {
    const eq = EXPEDITION_EQUIPMENT[itemId];
    pushMethod(
      '织造手作',
      `加工→织造手作制作：${fmtIngredientsInline(eq.ingredients)}（Lv.${eq.unlockLevel}，${formatHoursShort(eq.hours)}）`,
      { tab: 'process', sub: 'craft', label: '去织造手作' },
    );
  }
  if (CLOTH_CARE_ITEMS[itemId]) {
    const cc = CLOTH_CARE_ITEMS[itemId];
    pushMethod(
      '织造手作',
      `加工→织造手作即时制作：${fmtIngredientsInline(cc.ingredients)}（Lv.${cc.unlockLevel}）`,
      { tab: 'process', sub: 'craft', label: '去织造手作' },
    );
  }

  // 9. 零成本杂活（嫩牧草、活虫、贝壳、水草）
  for (const ch of Object.values(CHORES)) {
    const rw = (ch.rewards || []).find((x) => x.id === itemId);
    if (rw) {
      pushMethod(
        `免费杂活·${ch.name}`,
        `点顶部「杂活」选「${ch.name}」，零成本得 ${item.name}×${rw.qty}（2h 冷却）`,
        { modal: 'chores', label: '去顶部做杂活' },
      );
    }
  }

  // 10. 特殊场景来源（诱虫箱/除虫、鱼塘清塘与收获事件、探险常见拾取）
  if (itemId === 'live_bug') {
    pushMethod('设施·诱虫箱', '买首只家禽赠送诱虫箱，在【牧渔 → 设施】每隔 6h 收取活虫', { tab: 'ranch', sub: 'facilities', label: '去诱虫箱' });
    pushMethod('菜园除虫', '菜园作物长虫时点「除虫」，每块地免费得活虫×1', { tab: 'farm', label: '去菜园' });
  }
  if (itemId === 'waterweed') {
    pushMethod('鱼塘清塘/收获', '在【牧渔 → 鱼塘】水质 25% 及以下时清塘，或收获触发「水草疯长」事件获得', { tab: 'ranch', sub: 'pond', label: '去鱼塘' });
    pushMethod('外出探险', '石桥河滩、旧梯田、远湾礁岸等路线探险时可顺带拾得', { tab: 'pets', sub: 'expedition', label: '去探险' });
  }
  if (itemId === 'seashell') {
    pushMethod('外出探险', '石桥河滩、远湾礁岸、寒潭古院等路线探险时可拾得', { tab: 'pets', sub: 'expedition', label: '去探险' });
  }
  if (itemId === 'rice_bran') {
    pushMethod('外出探险', '旧梯田等路线探险时可顺带拾得', { tab: 'pets', sub: 'expedition', label: '去探险' });
  }
  if (itemId === 'pearl') {
    pushMethod('鱼塘收获事件', '在【牧渔 → 鱼塘】收获水产时触发「贝壳藏珠」额外得珍珠×1', { tab: 'ranch', sub: 'pond', label: '去鱼塘' });
    pushMethod('外出探险', '松林古井、远湾礁岸、寒潭古院探险拾得', { tab: 'pets', sub: 'expedition', label: '去探险' });
  }
  if (itemId === 'pond_relic') {
    pushMethod('鱼塘收获事件', '在【牧渔 → 鱼塘】收获水产时触发「塘底旧物」捞得×1', { tab: 'ranch', sub: 'pond', label: '去鱼塘' });
    pushMethod('外出探险', '松林古井、旧梯田、远湾礁岸、寒潭古院探险拾得', { tab: 'pets', sub: 'expedition', label: '去探险' });
  }

  if (PET_TRAINING_ITEMS[itemId]) {
    pushMethod(
      '小宠详情直购',
      `在【小宠 → 名单】展开「天赋与性格」→ 定向指定，直接花 ${item.buyPrice} 金原地使用（包里存书优先消耗）`,
      { tab: 'pets', sub: 'list', label: '去小宠页' },
    );
  }

  // 11. 商店直接购买（非种子/鱼苗类，避免与上面重复）
  if (item.buyPrice && !itemId.startsWith('seed_') && !itemId.startsWith('fry_')) {
    const shopInfo = resolveShopCatForItem(itemId);
    if (shopInfo) {
      pushMethod(
        shopInfo.label,
        `在【${shopInfo.label}】直接购买（${item.buyPrice}金，Lv.${item.unlockLevel || 1}）`,
        { tab: 'shop', shopCat: shopInfo.cat, label: `去${shopInfo.label}` },
      );
    }
  }

  // 挑选最顺手的一键直达按钮（若某原料本身可种植/做加工/免费杂活/买，优先第一个最直接的）
  const primaryJump = methods.find((m) => m.jump)?.jump || null;
  const secondaryJump = methods.find((m) => m.jump && m.jump.label !== primaryJump?.label)?.jump || null;

  return {
    item,
    summary: item.sourceHint || (methods[0]?.detail || '庄园经营获得'),
    methods,
    primaryJump,
    secondaryJump,
  };
}
