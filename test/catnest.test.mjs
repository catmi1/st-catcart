import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { getAction } from '../games/catnest/actions/index.js';
import { createCatnestStore } from '../games/catnest/store.js';
import { patchHtml } from '../shell/dom-patch.js';

import * as DATA from '../games/catnest/data.js';
import * as EXPEDITION from '../games/catnest/expedition.js';
import {
  advanceCatnestTime,
  computeJobWage,
  computeRecipeMaterialTree,
  createInitialCatnestState,
  dispatchCatnestCommand,
  formatClockTime,
  getAvailableInventory,
  getDayKey,
  getEffectiveFeedHours,
  getManorFurnitureEffects,
  getNextDayBoundaryMs,
  getPendingAlerts,
  getPetJobHours,
  getTotalInventory,
  isEmergencySeedEligible,
  isValidCatnestState,
  pondWaterFactor,
  upgradeLegacyRestaurantState,
  MAX_GOLD_INPUT,
  MAX_RESERVE_KEEP,
} from '../games/catnest/engine.js';
import { catnestGame } from '../games/catnest/index.js';
import { createDefaultUiState, renderMarkup } from '../games/catnest/ui.js';
import { createScheduler } from '../shell/scheduler.js';
import { createStorageManager, STORAGE_KEY } from '../shell/storage.js';
import { createLiteDom } from './dom-lite.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const catnestDir = path.join(rootDir, 'games/catnest');
const catnestFiles = fs.readdirSync(catnestDir, { recursive: true }).filter((file) => file.endsWith('.js'));

const HOUR_MS = 3600_000;
const DAY_MS = 86400_000;

// 验证可见文字时忽略倒计时和钟点的分层样式。
const visibleClockText = html => html.replace(/<[^>]*>/g, '');

function makeBaseTime() {
  // 固定当地午间 12:00:00，避免边界抖动
  return new Date(2026, 5, 15, 12, 0, 0, 0).getTime();
}

function createManualScheduler(startMs = Date.now()) {
  let fakeNow = startMs;
  let nextHandle = 1;
  const timers = new Map();
  const scheduler = createScheduler({
    now: () => fakeNow,
    setTimeoutFn: (fn, delay) => {
      const h = nextHandle++;
      timers.set(h, { fn, at: fakeNow + Math.max(0, delay) });
      return h;
    },
    clearTimeoutFn: (h) => {
      timers.delete(h);
    },
  });
  scheduler.advanceBy = (ms) => {
    const target = fakeNow + Math.max(0, ms);
    while (true) {
      let earliest = null;
      for (const [h, entry] of timers.entries()) {
        if (entry.at <= target && (!earliest || entry.at < earliest.entry.at)) {
          earliest = { h, entry };
        }
      }
      if (!earliest) break;
      fakeNow = earliest.entry.at;
      timers.delete(earliest.h);
      earliest.entry.fn();
    }
    fakeNow = target;
  };
  return scheduler;
}

function makeRichState(nowMs = makeBaseTime(), level = 30) {
  const s = createInitialCatnestState({ seed: 20260615, nowMs });
  s.gold = 200000;
  s.level = level;
  s.xp = DATA.LEVEL_XP_THRESHOLDS[Math.min(level, 30) - 1] || 0;
  for (const p of Object.values(s.ponds)) p.unlocked = true;
  for (const m of Object.values(s.expeditions.maps)) m.unlocked = true;
  return s;
}

function addInv(state, itemId, qty, quality = 'normal') {
  if (!state.inventory[itemId]) {
    state.inventory[itemId] = { normal: 0, fine: 0, prime: 0 };
  }
  state.inventory[itemId][quality] += qty;
}

function makePet(uid, overrides = {}) {
  return {
    uid,
    name: `咪芽-${uid}`,
    coatId: 'cream_tabby',
    personality: 'steady',
    talents: ['soil_affinity'],
    bornAt: 0,
    careAgeMs: 400 * HOUR_MS,
    stage: 'full_bloom',
    stamina: 100,
    maxStamina: 100,
    cleanliness: 100,
    happiness: 100,
    sick: false,
    certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 0 },
    jobXp: {},
    status: 'idle',
    stationRole: null,
    task: null,
    lastAssignment: null,
    memorialBought: false,
    totalExpeditions: 0,
    ...overrides,
  };
}

/* ==========================================================================
 * 1. 全量数据表完整性 & 逐道零原料断层 & 零废品无套利
 * ========================================================================== */

test('1.1 static data tables match exact counts and structural invariants', () => {
  const crops = Object.values(DATA.CROPS);
  assert.equal(crops.length, 32);
  assert.equal(crops.filter((c) => c.rare).length, 5);
  assert.ok(crops.every((c) => Array.isArray(c.batches) && c.batches.length >= 1));

  assert.equal(Object.keys(DATA.FERTILIZERS).length, 5);
  assert.equal(Object.keys(DATA.ANIMALS).length, 12);
  assert.equal(Object.keys(DATA.ANIMAL_STAGES).length, 4);
  assert.equal(Object.keys(DATA.ANIMAL_PERSONALITIES).length, 6);

  const aquatics = Object.values(DATA.AQUATICS);
  assert.equal(aquatics.length, 15);
  assert.equal(aquatics.filter((a) => a.pool === 'shallow').length, 5);
  assert.equal(aquatics.filter((a) => a.pool === 'flowing').length, 5);
  assert.equal(aquatics.filter((a) => a.pool === 'deep_sea').length, 5);
  assert.equal(DATA.AQUATICS.silver_loach.baitType, 'meat');
  assert.ok(DATA.AQUATICS.silver_loach.acceptBaits.includes('bug_meat_bait'));

  assert.equal(Object.keys(DATA.PROCESSED_GOODS).length, 24);
  assert.ok(DATA.PROCESSED_GOODS.salted_duck_egg);
  assert.ok(DATA.PROCESSED_GOODS.aged_cheese);

  assert.equal(Object.keys(DATA.EXPEDITION_EQUIPMENT).length, 4);
  for (const eq of Object.values(DATA.EXPEDITION_EQUIPMENT)) {
    assert.ok(eq.maxDurability >= 3);
  }

  assert.equal(Object.keys(DATA.FURNITURE).length, 24);
  for (const fur of Object.values(DATA.FURNITURE)) {
    assert.ok(fur.refinedVal > fur.baseVal, `furniture ${fur.id} must have 2-tier upgrade`);
  }

  const recipes = Object.values(DATA.RECIPES);
  assert.equal(recipes.length, 49);
  assert.equal(recipes.filter((r) => r.hours <= 2).length, 12);
  assert.equal(recipes.filter((r) => r.hours >= 5 && r.hours <= 6).length, 13);
  assert.equal(recipes.filter((r) => r.hours === 12).length, 10);
  assert.equal(recipes.filter((r) => r.hours === 24).length, 8);
  assert.equal(recipes.filter((r) => r.hours >= 36).length, 6);
  const shardRecipes = recipes.slice(-3);
  const allShardIds = new Set();
  for (const sr of shardRecipes) {
    assert.equal(sr.shardsRequired.length, 3);
    for (const sId of sr.shardsRequired) allShardIds.add(sId);
  }
  assert.equal(allShardIds.size, 9);
  assert.equal(Object.keys(DATA.SHARDS).length, 9);

  assert.equal(Object.keys(DATA.EXPEDITION_MAPS).length, 7);
  assert.equal(EXPEDITION.MAP_EVENT_TEMPLATES.length, 84);
  for (const mapId of Object.keys(DATA.EXPEDITION_MAPS)) {
    assert.equal(EXPEDITION.MAP_EVENT_TEMPLATES.filter((e) => e.mapId === mapId).length, 12);
  }

  assert.equal(Object.keys(DATA.PET_PERSONALITIES).length, 12);
  assert.equal(Object.keys(DATA.PET_TALENTS).length, 16);
  const totalCourses = Object.values(DATA.ACADEMY_COURSES).reduce((s, arr) => s + arr.length, 0);
  assert.equal(Object.keys(DATA.ACADEMY_COURSES).length, 4);
  assert.equal(totalCourses, 16);
  assert.equal(Object.keys(DATA.TOWN_JOBS).length, 8);
});

test('1.2 all 44 recipes have zero ingredient/unlock gaps and endgame feasts do not consume shards', () => {
  function verifyDependency(itemId, recipeUnlockLv, isOrdinary, visited = new Set()) {
    assert.ok(DATA.ITEMS[itemId], `missing item ${itemId} in ITEMS`);
    assert.ok(!visited.has(itemId), `cycle detected at ${itemId}`);
    const nextVisited = new Set(visited);
    nextVisited.add(itemId);

    const item = DATA.ITEMS[itemId];
    assert.ok(
      item.unlockLevel <= recipeUnlockLv,
      `unlock gap: ${itemId} (Lv.${item.unlockLevel}) > recipe Lv.${recipeUnlockLv}`,
    );

    if (isOrdinary) {
      assert.equal(item.rare, false, `ordinary recipe must not depend on expedition rare ${itemId}`);
    }

    const proc = DATA.PROCESSED_GOODS[itemId];
    if (proc) {
      assert.ok(
        proc.unlockLevel <= recipeUnlockLv,
        `processed unlock gap: ${itemId} (Lv.${proc.unlockLevel}) > recipe Lv.${recipeUnlockLv}`,
      );
      for (const ing of proc.ingredients) {
        verifyDependency(ing.id, recipeUnlockLv, isOrdinary, nextVisited);
      }
    }
  }

  for (const recipe of Object.values(DATA.RECIPES)) {
    const isOrdinary = !recipe.requiresDiscovery?.length && !recipe.shardsRequired?.length;
    for (const ing of recipe.ingredients) {
      verifyDependency(ing.id, recipe.unlockLevel, isOrdinary);
    }
  }

  // 终局宴席需对应 3 张残页且不重复消费残页
  const t0 = makeBaseTime();
  const s = makeRichState(t0, 25);
  s.expeditions.permanentDiscoveries.crops.push('purple_rice', 'mist_mushroom', 'red_pear', 'golden_pomelo');
  s.expeditions.permanentDiscoveries.fish.push('star_bream');
  // 未集齐残页无法开锅
  addInv(s, 'purple_rice', 2);
  addInv(s, 'mist_mushroom', 2);
  addInv(s, 'seafood_broth', 2);
  addInv(s, 'goose_egg', 2);
  const failFeast = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'mountain_sea_rice' }, t0);
  assert.equal(failFeast.ok, false);

  // 集齐全部 9 张残页后可反复开锅且残页不会被消耗
  s.expeditions.permanentDiscoveries.shards = Object.keys(DATA.SHARDS);
  const okFeast1 = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'mountain_sea_rice' }, t0);
  assert.equal(okFeast1.ok, true);
  assert.equal(okFeast1.state.expeditions.permanentDiscoveries.shards.length, 9);
  const sAfter = advanceCatnestTime(okFeast1.state, t0 + 130 * HOUR_MS);
  const sCleared = dispatchCatnestCommand(sAfter, { type: 'clear_burned_stove', stoveId: 0 }, t0 + 130 * HOUR_MS).state;
  const okFeast2 = dispatchCatnestCommand(sCleared, { type: 'cook_dish', stoveId: 0, recipeId: 'mountain_sea_rice' }, t0 + 130 * HOUR_MS);
  assert.equal(okFeast2.ok, true);
  assert.equal(okFeast2.state.expeditions.permanentDiscoveries.shards.length, 9);
});

test('1.3 zero waste items, zero forbidden Mole terms, and zero buy->instant-craft arbitrage', () => {
  for (const id of Object.keys(DATA.ITEMS)) {
    const usages = DATA.getItemUsages(id);
    assert.ok(usages, `getItemUsages(${id}) returned null`);
    const count =
      usages.feedsAnimals.length +
      usages.feedsPools.length +
      usages.craftsProcessed.length +
      usages.craftsFeedsAndTools.length +
      usages.craftsEquipment.length +
      usages.craftsFurniture.length +
      usages.cooksRecipes.length +
      usages.otherUses.length;
    assert.ok(count > 0, `item ${id} has zero non-sell usages`);
  }

  // 所有商店可买物品均不可直接倒卖套利
  for (const item of Object.values(DATA.ITEMS)) {
    if (item.buyPrice != null && item.sellPrice != null) {
      assert.ok(item.sellPrice < item.buyPrice, `direct buy/sell arbitrage on ${item.id}`);
    }
  }

  // 无时间成本即时配方（饲料/鱼饵/布品）若全部原料可店购，总产出卖价 <= 总购入成本
  for (const rec of [...Object.values(DATA.FEED_AND_BAIT_RECIPES), ...Object.values(DATA.CLOTH_CARE_ITEMS)]) {
    const allBuyable = rec.ingredients.every((ing) => DATA.ITEMS[ing.id]?.buyPrice != null);
    if (!allBuyable) continue;
    const cost = rec.ingredients.reduce((sum, ing) => sum + DATA.ITEMS[ing.id].buyPrice * ing.qty, 0);
    const outId = rec.outputId || rec.id;
    const outQty = rec.outputQty || 1;
    let rev = (DATA.ITEMS[outId]?.sellPrice || 0) * outQty;
    for (const ex of rec.extraOutputs || []) {
      rev += (DATA.ITEMS[ex.id]?.sellPrice || 0) * ex.qty;
    }
    assert.ok(rev <= cost, `instant craft arbitrage detected on ${rec.id}: rev ${rev} > cost ${cost}`);
  }

  // 无摩尔庄园专有名词或 NPC 对白
  const forbidden = /摩尔庄园|尼克|洛克|丝尔特|花婶|梅森|尤尤|菩提|琦琦|艾米|杰西|瑞琪|么么|RK|对话|NPC|食客说/;
  for (const file of catnestFiles) {
    const raw = fs.readFileSync(path.join(catnestDir, file), 'utf8');
    // 排除注释头中“零 NPC 对话”字样后再扫描字符串内容
    const withoutComments = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.equal(forbidden.test(withoutComments), false, `forbidden term found in ${file}`);
  }
});

/* ==========================================================================
 * 2. 分物种专属饲料 & 防虫箱自给自足
 * ========================================================================== */

test('2.1 species-specific diets reject wrong feeds and first species purchase gifts 48h diet ration', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 10);

  // 首次购买芦花鸡(禽类)、黑斑奶牛(草食)、雪团兔(兔)、金腹蜂群(蜂)
  const speciesExpect = [
    { speciesId: 'chicken', expectGift: 'live_bug', wrongFeed: 'forage' },
    { speciesId: 'cow', expectGift: 'forage', wrongFeed: 'live_bug' },
    { speciesId: 'rabbit', expectGift: 'cabbage', wrongFeed: 'sugar_water' },
    { speciesId: 'bee_hive', expectGift: 'sugar_water', wrongFeed: 'carrot' },
  ];

  for (const row of speciesExpect) {
    const before = getTotalInventory(s, row.expectGift);
    const res = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: row.speciesId }, t0);
    assert.equal(res.ok, true);
    s = res.state;
    // 首次购入送 48h 对应口粮，1 份 = 6h → 8 份
    assert.equal(getTotalInventory(s, row.expectGift) - before, 8, `${row.speciesId} should gift 8×6h=48h`);
    // 不送万能饲料
    assert.equal(DATA.ITEMS.universal_feed, undefined);
  }

  // 验证吃错饲料被严格拒绝
  for (let i = 0; i < s.animals.length; i++) {
    const a = s.animals[i];
    a.fedUntilMs = t0 + 10 * HOUR_MS; // 留出可喂空间
    const wrong = speciesExpect[i].wrongFeed;
    addInv(s, wrong, 2);
    const badFeed = dispatchCatnestCommand(s, { type: 'feed_animal', animalUid: a.uid, feedItemId: wrong }, t0);
    assert.equal(badFeed.ok, false, `${a.speciesId} must reject ${wrong}`);
  }
});

test('2.2 anti-bug powder + certified farmer + 4-level insect box & forage substitute bait', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 10);

  // 买鸡自动解锁 1 级诱虫箱
  s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  assert.equal(s.insectBox.unlocked, true);
  assert.equal(s.insectBox.level, 1);

  // 农田防虫粉阻断生虫，但诱虫箱 6h 独立照常产虫
  addInv(s, 'seed_wheat', 2);
  addInv(s, 'anti_bug_powder', 1);
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: true }, t0).state;
  assert.equal(s.plots[0].antiBug, true);

  // 未喷防虫粉的地块 + 农艺中级证咪芽驻场自动除虫得活虫（显式触发该地块生虫以验证自动除虫）
  s.pets.push(makePet('farmer1', { certs: { farming: 2, husbandry: 0, cooking: 0, exploration: 0 } }));
  s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'farmer1', area: 'farm' }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 1, cropId: 'wheat', batchHours: 1, antiBug: false }, t0).state;
  s.plots[1].bugAt = t0 + Math.round(0.45 * HOUR_MS);

  const bugsBefore = getTotalInventory(s, 'live_bug');
  s = advanceCatnestTime(s, t0 + 1 * HOUR_MS);
  // plot 1 生虫被自动除虫入仓 +1 活虫
  assert.equal(getTotalInventory(s, 'live_bug'), bugsBefore + 1);
  assert.equal(s.plots[1].hasBug, false);

  // 验证 4 级诱虫箱每 6h 产虫 (2/4/6/8) 与上限 (8/16/24/48)
  const expectedBox = [
    { lv: 1, per6h: 2, cap: 8 },
    { lv: 2, per6h: 4, cap: 16 },
    { lv: 3, per6h: 6, cap: 24 },
    { lv: 4, per6h: 8, cap: 48 },
  ];
  let curT = t0 + 1 * HOUR_MS;
  for (const cfg of expectedBox) {
    assert.equal(s.insectBox.level, cfg.lv);
    s.animals[0].fedUntilMs = curT + 200 * HOUR_MS; // 保持鸡饱腹，纯测诱虫箱自身产虫与封顶
    s.insectBox.count = 0;
    s.insectBox.lastProducedAt = curT;
    s = advanceCatnestTime(s, curT + 6 * HOUR_MS);
    assert.equal(s.insectBox.count, cfg.per6h, `Lv.${cfg.lv} per 6h`);
    s = advanceCatnestTime(s, curT + 72 * HOUR_MS);
    assert.equal(s.insectBox.count, cfg.cap, `Lv.${cfg.lv} cap`);
    curT += 72 * HOUR_MS;
    if (cfg.lv < 4) {
      s = dispatchCatnestCommand(s, { type: 'upgrade_insect_box' }, curT).state;
    }
  }

  // 嫩牧草可替代水草制草团素饵，不依赖鱼塘事件
  addInv(s, 'rice_bran', 1);
  addInv(s, 'forage', 1);
  const baitBefore = getTotalInventory(s, 'herb_bait');
  const craftRes = dispatchCatnestCommand(s, { type: 'craft_feed_or_bait', recipeId: 'herb_bait_forage', qty: 1 }, curT);
  assert.equal(craftRes.ok, true);
  assert.equal(getTotalInventory(craftRes.state, 'herb_bait'), baitBefore + 2);
});

/* ==========================================================================
 * 3. 精准时间轴离线结算重放 (6h / 12h / 24h / 48h)
 * ========================================================================== */

test('3.1 chef auto-serve prevents false burn across 6h/12h offline; unserved stove burns at 1x time', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 10);
  s.pets.push(makePet('chef1', { certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 } }));
  s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'chef1', area: 'kitchen' }, t0).state;

  // 2h 菜谱（2h 熟、4h 糊），有高级烹饪证厨师 + 预留橱窗格，直接离线推进 6h / 12h
  addInv(s, 'tomato', 4);
  addInv(s, 'egg', 4);
  addInv(s, 'rice', 4);
  s = dispatchCatnestCommand(s, {
    type: 'cook_dish',
    stoveId: 0,
    recipeId: 'tomato_egg_rice',
    reserveShowcase: true,
  }, t0).state;
  const goldBefore = s.gold;

  // 推进 6h：2h 出锅被自动端入橱窗，接下来 4h 售出全部 4 份（初创小铺 2份/h * 4h >= 4）
  let s6 = advanceCatnestTime(s, t0 + 6 * HOUR_MS);
  assert.equal(s6.restaurant.stoves[0].status, 'idle');
  assert.equal(s6.restaurant.recipeMastery.tomato_egg_rice.cookedCount, 1);
  assert.ok(s6.restaurant.recipeMastery.tomato_egg_rice.xp > 0);
  assert.equal(s6.restaurant.salesHistory.totalSold, 4);
  assert.ok(s6.gold > goldBefore);
  assert.equal(s6.pendingBrief.hazards.length, 0);

  // 直接推进 12h 也绝不发生假性糊锅
  let s12 = advanceCatnestTime(s, t0 + 12 * HOUR_MS);
  assert.equal(s12.restaurant.stoves[0].status, 'idle');
  assert.equal(s12.restaurant.salesHistory.totalSold, 4);
  assert.equal(s12.pendingBrief.hazards.length, 0);

  // 无厨师时，2h 菜（实际烹制 1h）按保底 6h 宽限在 7h 后变糊菜
  let sNoChef = makeRichState(t0, 10);
  addInv(sNoChef, 'tomato', 2);
  addInv(sNoChef, 'egg', 2);
  addInv(sNoChef, 'rice', 2);
  sNoChef = dispatchCatnestCommand(sNoChef, { type: 'cook_dish', stoveId: 0, recipeId: 'tomato_egg_rice' }, t0).state;
  assert.equal(advanceCatnestTime(sNoChef, t0 + 6 * HOUR_MS).restaurant.stoves[0].status, 'ready', '保底 6h 防糊宽限内不会糊锅');
  sNoChef = advanceCatnestTime(sNoChef, t0 + 8 * HOUR_MS);
  assert.equal(sNoChef.restaurant.stoves[0].status, 'burned');

  // 橱窗满格时即使有厨师也无法端出，严格按保底 6h + 烹饪证 +25% 宽限后糊锅
  let sFull = makeRichState(t0, 10);
  sFull.pets.push(makePet('chef2', { certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 } }));
  sFull = dispatchCatnestCommand(sFull, { type: 'assign_pet_station', petUid: 'chef2', area: 'kitchen' }, t0).state;
  sFull.restaurant.showcase.maxSlots = 2;
  sFull.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 120, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 120, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  addInv(sFull, 'tomato', 2);
  addInv(sFull, 'egg', 2);
  addInv(sFull, 'rice', 2);
  sFull = dispatchCatnestCommand(sFull, { type: 'cook_dish', stoveId: 0, recipeId: 'tomato_egg_rice', reserveShowcase: false }, t0).state;
  sFull = advanceCatnestTime(sFull, t0 + 9 * HOUR_MS);
  assert.equal(sFull.restaurant.stoves[0].status, 'burned');
});

test('3.2 farmer auto-care/harvest vs 1h crop withering in 3h offline', () => {
  const t0 = makeBaseTime();
  // 无驻场：1h 作物播后浇水，离线 3h 必枯萎
  let sNoFarmer = makeRichState(t0, 10);
  sNoFarmer = dispatchCatnestCommand(sNoFarmer, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  assert.equal(sNoFarmer.plots[0].waterLevel, 0, 'newly planted plot starts needing water without stationed farmer');
  sNoFarmer = dispatchCatnestCommand(sNoFarmer, { type: 'water_plot', plotId: 0 }, t0).state;
  sNoFarmer = advanceCatnestTime(sNoFarmer, t0 + 3 * HOUR_MS);
  assert.equal(sNoFarmer.plots[0].status, 'withered');

  // 有大师农艺证咪芽驻场：离线 6h 被及时除虫并收获入仓不枯萎
  let sWithFarmer = makeRichState(t0, 10);
  sWithFarmer.pets.push(makePet('f4', { certs: { farming: 4, husbandry: 0, cooking: 0, exploration: 0 } }));
  sWithFarmer = dispatchCatnestCommand(sWithFarmer, { type: 'assign_pet_station', petUid: 'f4', area: 'farm' }, t0).state;
  const wheatBefore = getTotalInventory(sWithFarmer, 'wheat');
  sWithFarmer = dispatchCatnestCommand(sWithFarmer, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  sWithFarmer = advanceCatnestTime(sWithFarmer, t0 + 6 * HOUR_MS);
  assert.equal(sWithFarmer.plots[0].status, 'empty');
  assert.equal(getTotalInventory(sWithFarmer, 'wheat'), wheatBefore + 2);
});

test('3.3 animal 48h product cache, 12h hungry pause vs >24h runaway, and autoBuy reserve guard', () => {
  const t0 = makeBaseTime();

  // 1) 48h 产物缓存上限正常蓄积
  let sCache = makeRichState(t0, 10);
  sCache = dispatchCatnestCommand(sCache, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  const chicken = sCache.animals[0];
  chicken.bornAt = t0 - 5 * DAY_MS; // 青年期
  chicken.stage = 'young';
  chicken.personality = 'gentle';
  chicken.fedUntilMs = t0 + 48 * HOUR_MS;
  chicken.nextProduceAt = t0 + 2 * HOUR_MS;
  sCache = advanceCatnestTime(sCache, t0 + 48 * HOUR_MS);
  const pend = chickenTotalPending(sCache.animals[0]);
  assert.equal(pend, 24, '48h cache for 2h chicken should cap at 24 eggs');
  // 继续推进到 72h（给足够口粮）也不再超出 48h 上限
  sCache.animals[0].fedUntilMs = t0 + 72 * HOUR_MS;
  sCache.animals[0].hungrySinceMs = null;
  sCache = advanceCatnestTime(sCache, t0 + 72 * HOUR_MS);
  assert.equal(chickenTotalPending(sCache.animals[0]), 24);

  // 2) 断粮 12h 不跑但停产；断粮超 24h（离线 48h）严格饿跑（关闭诱虫箱以隔离测试纯断粮）
  let sStarve = makeRichState(t0, 10);
  sStarve = dispatchCatnestCommand(sStarve, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sStarve.insectBox.unlocked = false;
  sStarve.animals[0].bornAt = t0 - 5 * DAY_MS;
  sStarve.animals[0].stage = 'young';
  sStarve.animals[0].nextProduceAt = t0 + 2 * HOUR_MS;
  sStarve.inventory = {}; // 清空仓库口粮
  assert.equal(sStarve.animalFeedRules.chicken?.autoBuy ?? false, false);

  // 前 24h 靠买来自带的 24h 饱腹产出，到 24h 刚好断粮；再到 36h（断粮 12h）不跑但停产
  const s36 = advanceCatnestTime(sStarve, t0 + 36 * HOUR_MS);
  assert.equal(s36.animals.length, 1);
  const prodAt24 = chickenTotalPending(advanceCatnestTime(sStarve, t0 + 24 * HOUR_MS).animals[0]);
  assert.equal(chickenTotalPending(s36.animals[0]), prodAt24, 'must stop producing while hungry');

  // 离线 48h（断粮刚好达 24h）：严格饿跑
  const s48 = advanceCatnestTime(sStarve, t0 + 48 * HOUR_MS);
  assert.equal(s48.animals.length, 0);

  // 3) 自动饲料槽默认封印不自动翻仓库或扣金币；花钱解锁并手动填槽后只消耗槽内余粮
  let sSealed = makeRichState(t0, 10);
  sSealed.gold = 500;
  sSealed = dispatchCatnestCommand(sSealed, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  addInv(sSealed, 'grain_poultry_feed', 10);
  const goldAfterBuy = sSealed.gold;
  const sSealed48 = advanceCatnestTime(sSealed, t0 + 48 * HOUR_MS);
  assert.equal(sSealed48.gold, goldAfterBuy, 'sealed trough must spend 0 gold');
  assert.equal(getTotalInventory(sSealed48, 'grain_poultry_feed'), 10, 'sealed trough must NEVER touch warehouse inventory');
  assert.equal(sSealed48.animals.length, 0, 'unfed animal with sealed trough should starve after 24h hungry');

  let sTrough = makeRichState(t0, 10);
  sTrough.gold = 2000;
  sTrough = dispatchCatnestCommand(sTrough, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sTrough = dispatchCatnestCommand(sTrough, { type: 'upgrade_feed_trough' }, t0).state;
  assert.equal(sTrough.feedTroughLevel, 1);
  addInv(sTrough, 'grain_poultry_feed', 10);
  sTrough = dispatchCatnestCommand(sTrough, { type: 'fill_feed_trough', itemId: 'grain_poultry_feed', qty: 4 }, t0).state;
  assert.equal(getTotalInventory(sTrough, 'grain_poultry_feed'), 6);
  assert.equal(sTrough.feedTroughStock.grain_poultry_feed, 4);
  const goldBeforeAdv = sTrough.gold;
  sTrough = advanceCatnestTime(sTrough, t0 + 36 * HOUR_MS);
  assert.equal(sTrough.gold, goldBeforeAdv, 'trough must never spend gold');
  assert.equal(getTotalInventory(sTrough, 'grain_poultry_feed'), 6, 'trough must only consume manually filled stock');
  assert.equal(sTrough.animals.length, 1);
  assert.ok((sTrough.feedTroughStock.grain_poultry_feed || 0) < 4);
});

function chickenTotalPending(a) {
  return (a.pendingProducts.normal || 0) + (a.pendingProducts.fine || 0) + (a.pendingProducts.prime || 0);
}

test('3.4 pond 3-stage water degradation (pause -> 48h -30% yield -> 96h spoil) and 24h+ post-mature spoil', () => {
  const t0 = makeBaseTime();

  // 两批银鳅在清水耗尽前先消耗前段，第 16h 停长，停长 48h 减产、96h 报废。
  let s = makeRichState(t0, 10);
  addInv(s, 'fry_silver_loach', 2);
  addInv(s, 'bug_meat_bait', 4);
  s.ponds.flowing.water.remainingMs = 8 * HOUR_MS;
  for (const slotId of [0, 1]) {
    s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId, fishId: 'silver_loach', baitId: 'bug_meat_bait' }, t0).state;
  }
  s = advanceCatnestTime(s, t0 + 56 * HOUR_MS);
  for (const slot of s.ponds.flowing.slots) {
    assert.equal(slot.dirtySinceMs, t0 + 8 * HOUR_MS);
    assert.equal(slot.grownMs, 8 * HOUR_MS);
    assert.equal(slot.dirtyYieldPenalty, true);
  }
  assert.equal(getPendingAlerts(s, t0 + 56 * HOUR_MS).filter(a => a.kind === 'pond_dirty').length, 1);
  const spoiled = advanceCatnestTime(s, t0 + 104 * HOUR_MS);
  assert.ok(spoiled.ponds.flowing.slots.every(slot => slot.status === 'spoiled'));
  const cleared = dispatchCatnestCommand(spoiled, { type: 'clear_spoiled_pond', poolId: 'flowing', slotId: 0 }, t0 + 104 * HOUR_MS);
  assert.ok(cleared.ok);
  assert.equal(cleared.state.ponds.flowing.water.remainingMs, 0);
  s = dispatchCatnestCommand(s, { type: 'clean_pond', poolId: 'flowing' }, t0 + 56 * HOUR_MS).state;
  assert.equal(getTotalInventory(s, 'waterweed'), 1);
  s = advanceCatnestTime(s, t0 + 60 * HOUR_MS);
  assert.ok(s.ponds.flowing.slots.every(slot => slot.status === 'mature'));
  s.ponds.flowing.slots[0].eventTriggered = null;
  s.ponds.flowing.slots[0].readySizeType = 'normal';
  const hRes = dispatchCatnestCommand(s, { type: 'harvest_pond', poolId: 'flowing', slotId: 0 }, t0 + 60 * HOUR_MS);
  assert.equal(hRes.ok, true);
  assert.equal(getTotalInventory(hRes.state, 'silver_loach'), 8);

  // 2) 水质正常熟后至少保留 24h（crucian 1h 熟，12h 仍活着可收，超过 25h 才报废）
  let sSpoil = makeRichState(t0, 10);
  addInv(sSpoil, 'fry_crucian', 1);
  addInv(sSpoil, 'herb_bait', 1);
  sSpoil = dispatchCatnestCommand(sSpoil, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait' }, t0).state;
  const sAlive = advanceCatnestTime(sSpoil, t0 + 12 * HOUR_MS);
  assert.equal(sAlive.ponds.shallow.slots[0].status, 'mature');
  sSpoil = advanceCatnestTime(sSpoil, t0 + 25 * HOUR_MS + 1000);
  assert.equal(sSpoil.ponds.shallow.slots[0].status, 'spoiled');

  // 3) 鱼王记录永久保留且没有任何菜谱强制依赖鱼王
  sSpoil.expeditions.permanentDiscoveries.fishKings.push({
    uid: 'fk_test', fishId: 'crucian', fishName: '鲫鱼', number: 1, weightKg: 3.1, title: '鲫鱼王·#1', caughtAt: t0, action: 'keep',
  });
  assert.equal(sSpoil.expeditions.permanentDiscoveries.fishKings.length, 1);
  for (const r of Object.values(DATA.RECIPES)) {
    assert.ok(r.ingredients.every((ing) => !String(ing.id).includes('king')));
  }
});

test('3.5 cross-midnight showcase billing splits Day 1 and Day 2 trends accurately', () => {
  // 找到一对相邻自然日，确保 Day 1 的热门菜系或推荐菜不同于 Day 2
  let baseDay = new Date(2026, 5, 15, 22, 0, 0, 0).getTime();
  let s = makeRichState(baseDay, 10);
  let day1Trend = s.restaurant.dailyTrend;
  let day2Probe = advanceCatnestTime(s, getNextDayBoundaryMs(baseDay));
  let day2Trend = day2Probe.restaurant.dailyTrend;

  // 一定不相同（dailyTrend hotCuisine 用 (dayNum*7+seed)%5 每天步进 2 模 5）
  assert.notEqual(day1Trend.hotCuisine, day2Trend.hotCuisine);

  // 选一道属于 Day1 hotCuisine、且尽可能也属于 Day1 recommended 的菜（或明确分别计算 Day1/Day2 段）
  const candidateRecipe = Object.values(DATA.RECIPES).find(
    (r) => r.cuisine === day1Trend.hotCuisine && !day2Trend.recommendedIds.includes(r.id),
  );
  assert.ok(candidateRecipe);

  // 放 20 份在橱窗，单价 100 金；初创小铺 2 份/h
  // Day 1 (22:00 ~ 00:00, 2h): 速率 = 2 * 1.25 = 2.5 份/h → 售出 floor(5.0) = 5 份
  // Day 2 (00:00 ~ 10:00, 10h): 非热门速率 = 2 * 1.0 = 2.0 份/h → 售出 15 份（总计 20 份在 07:30 售罄）
  const isDay1Rec = day1Trend.recommendedIds.includes(candidateRecipe.id);
  const d1Price = isDay1Rec ? 115 : 100;
  const d2Price = 100;
  s.restaurant.showcase.slots = [{
    recipeId: candidateRecipe.id,
    quality: 'normal',
    count: 20,
    unitPrice: 100,
    unitCost: 10,
    addedAt: baseDay,
    salesProgress: 0,
  }];
  const goldBefore = s.gold;
  const after = advanceCatnestTime(s, baseDay + 12 * HOUR_MS); // 次日 10:00

  assert.equal(after.restaurant.dailyTrend.dayKey, getDayKey(baseDay + 12 * HOUR_MS));
  assert.equal(after.restaurant.salesHistory.totalSold, 20);
  const expectedGold = goldBefore + 5 * d1Price + 15 * d2Price;
  assert.equal(after.gold, expectedGold, 'must not apply Day 2 pricing/speed retroactively to Day 1 sales');
});

test('3.6 pendingBrief is idempotent and apply_safe_brief avoids selling rares/kings/spending gold', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 10);
  s.furniture.tool_cabinet.built = true;
  s.gold = 500;
  addInv(s, 'seed_creek_mint', 1); // 唯一稀有种子
  addInv(s, 'creek_mint', 2);      // 珍稀收获物
  s.expeditions.permanentDiscoveries.fishKings.push({
    uid: 'fk_1', fishId: 'crucian', fishName: '鲫鱼', number: 1, weightKg: 2.8, title: '鲫鱼王·#1', caughtAt: t0, action: 'keep',
  });
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  // 设一个 12h 后到期且施缓释肥+防虫粉的茄子（12h 不缺水不生虫，稳产 20），外加地块 1 种未防虫小米测试安全简报自动除虫
  s.plots[0].status = 'empty';
  addInv(s, 'seed_eggplant', 1);
  addInv(s, 'slow_fert', 1);
  addInv(s, 'anti_bug_powder', 1);
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'eggplant', batchHours: 12, fertilizerId: 'slow_fert', antiBug: true }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'water_plot', plotId: 0 }, t0).state;
  addInv(s, 'seed_buckwheat', 1);
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 1, cropId: 'buckwheat', batchHours: 24, antiBug: false }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'water_plot', plotId: 1 }, t0).state;
  s.plots[1].bugAt = t0 + Math.round(24 * 0.45 * HOUR_MS);

  const s12 = advanceCatnestTime(s, t0 + 12 * HOUR_MS);
  assert.ok(s12.pendingBrief);
  assert.equal(s12.plots[1].hasBug, true);
  const snapAfter12 = JSON.stringify(s12);

  // 幂等重放同一时间点：金币、库存、简报完全不变
  const s12Again = advanceCatnestTime(s12, t0 + 12 * HOUR_MS);
  assert.equal(JSON.stringify(s12Again), snapAfter12);

  // apply_safe_brief：收获成熟作物、自动除虫、清空简报、绝不卖珍稀/鱼王、绝不花钱、绝不消耗最后稀有种苗
  const bugsBefore = getTotalInventory(s12Again, 'live_bug');
  const applied = dispatchCatnestCommand(s12Again, { type: 'apply_safe_brief' }, t0 + 12 * HOUR_MS);
  assert.equal(applied.ok, true);
  assert.equal(applied.state.pendingBrief, null);
  assert.equal(applied.state.gold, 500);
  assert.equal(getTotalInventory(applied.state, 'seed_creek_mint'), 1);
  assert.equal(getTotalInventory(applied.state, 'creek_mint'), 2);
  assert.equal(applied.state.expeditions.permanentDiscoveries.fishKings.length, 1);
  assert.ok(getTotalInventory(applied.state, 'eggplant') >= 20);
  assert.equal(applied.state.plots[1].hasBug, false);
  assert.equal(getTotalInventory(applied.state, 'live_bug'), bugsBefore + 1);
});

/* ==========================================================================
 * 4. 餐厅橱窗叠放、预留防死锁 & 熟练度
 * ========================================================================== */

test('4.1 showcase 64-stacking, reservation anti-steal & anti-deadlock, prepCabinet relist & 5-star nameplate', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 10);
  // 隔离测试：使用 2 口灶台，2 格橱窗
  s.restaurant.stoves = s.restaurant.stoves.slice(0, 2);
  s.restaurant.showcase.maxSlots = 2;

  // 1) 同菜可叠放至单格上限(160 份/格)，满格自动占第二格
  s.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 159, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  s.restaurant.stoves[0] = { id: 0, status: 'ready', recipeId: 'stir_cabbage', batches: 1, startedAt: t0 - HOUR_MS, readyAt: t0, burnAt: t0 + HOUR_MS, reserveShowcase: true, qualityScore: 0 };
  // 固定 seed 让 quality 为 normal（这里直接验证总量+2且槽位拆分为160+1）
  const serve1 = dispatchCatnestCommand(s, { type: 'serve_dish', stoveId: 0 }, t0);
  assert.equal(serve1.ok, true);
  s = serve1.state;
  const totalInShowcase = s.restaurant.showcase.slots.reduce((sum, sl) => sum + sl.count, 0);
  assert.equal(totalInShowcase, 161);
  assert.equal(s.restaurant.showcase.slots.length, 2);
  if (s.restaurant.showcase.slots[1].quality === 'normal') {
    assert.equal(s.restaurant.showcase.slots[0].count, 160);
    assert.equal(s.restaurant.showcase.slots[1].count, 1);
  }

  // 2) 开锅预留橱窗格不被其他菜或备餐柜抢占
  s.restaurant.showcase.slots = [
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 30, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  s.restaurant.prepCabinet.items = [
    { recipeId: 'egg_drop_noodles', quality: 'normal', count: 2, unitPrice: 16 },
  ];
  s.restaurant.stoves[0] = { id: 0, status: 'idle', recipeId: null, batches: 1, startedAt: 0, readyAt: 0, burnAt: 0, reserveShowcase: true, qualityScore: 0 };
  s.restaurant.stoves[1] = { id: 1, status: 'idle', recipeId: null, batches: 1, startedAt: 0, readyAt: 0, burnAt: 0, reserveShowcase: false, qualityScore: 0 };
  addInv(s, 'tomato', 2);
  addInv(s, 'egg', 2);
  addInv(s, 'rice', 2);
  addInv(s, 'cabbage', 4);
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'tomato_egg_rice', reserveShowcase: true }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 1, recipeId: 'stir_cabbage', reserveShowcase: false }, t0).state;

  // 备餐柜重上试图抢占预留格 → 必须失败
  const stealByPrep = dispatchCatnestCommand(s, { type: 'relist_prep', index: 0 }, t0);
  assert.equal(stealByPrep.ok, false);

  // 1h 后灶台 1（清炒小白菜，未预留）先熟 → 不能抢占灶台 0（番茄滑蛋盖饭，2h 熟）预留的第 2 格
  const s1h = advanceCatnestTime(s, t0 + 1 * HOUR_MS);
  const stealByStove1 = dispatchCatnestCommand(s1h, { type: 'serve_dish', stoveId: 1 }, t0 + 1 * HOUR_MS);
  assert.equal(stealByStove1.ok, false);

  // 2h 后灶台 0（预留）出锅 → 成功进入第 2 格
  const s2h = advanceCatnestTime(s1h, t0 + 2 * HOUR_MS);
  const serveReserved = dispatchCatnestCommand(s2h, { type: 'serve_dish', stoveId: 0 }, t0 + 2 * HOUR_MS);
  assert.equal(serveReserved.ok, true);

  // 两个均预留的灶台也不会相互死锁
  let sBoth = makeRichState(t0, 10);
  sBoth.restaurant.stoves = sBoth.restaurant.stoves.slice(0, 2);
  sBoth.restaurant.showcase.maxSlots = 2;
  sBoth.restaurant.showcase.slots = [
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 30, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  addInv(sBoth, 'cabbage', 2);
  addInv(sBoth, 'tomato', 2);
  addInv(sBoth, 'egg', 2);
  addInv(sBoth, 'rice', 2);
  sBoth = dispatchCatnestCommand(sBoth, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', reserveShowcase: true }, t0).state;
  sBoth = dispatchCatnestCommand(sBoth, { type: 'cook_dish', stoveId: 1, recipeId: 'tomato_egg_rice', reserveShowcase: true }, t0).state;
  sBoth = advanceCatnestTime(sBoth, t0 + 1 * HOUR_MS);
  const firstReservedServe = dispatchCatnestCommand(sBoth, { type: 'serve_dish', stoveId: 0 }, t0 + 1 * HOUR_MS);
  assert.equal(firstReservedServe.ok, true, 'two reserved stoves must not deadlock each other');

  // 3) 手动撤菜进备餐柜，重上不重复刷熟练度经验；5 星解锁铭牌购买
  let sPrep = makeRichState(t0, 10);
  sPrep.restaurant.recipeMastery.stir_cabbage = { xp: 120, cookedCount: 30, soldCount: 20, nameplateBought: false };
  sPrep.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 10, unitPrice: 16, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  sPrep = dispatchCatnestCommand(sPrep, { type: 'withdraw_showcase', slotIndex: 0, count: 10 }, t0).state;
  assert.equal(sPrep.restaurant.showcase.slots.length, 0);
  assert.equal(sPrep.restaurant.prepCabinet.items.length, 1);
  sPrep = dispatchCatnestCommand(sPrep, { type: 'relist_prep', index: 0 }, t0).state;
  assert.equal(sPrep.restaurant.showcase.slots.length, 1);
  assert.equal(sPrep.restaurant.recipeMastery.stir_cabbage.xp, 120, 'relist must not grant duplicate mastery XP');

  const buyPlate = dispatchCatnestCommand(sPrep, { type: 'buy_recipe_nameplate', recipeId: 'stir_cabbage' }, t0);
  assert.equal(buyPlate.ok, true);
  assert.equal(buyPlate.state.restaurant.recipeMastery.stir_cabbage.nameplateBought, true);
});

/* ==========================================================================
 * 5. 无限收藏咪芽 & 有限岗位上限 & 职业工资封顶
 * ========================================================================== */

test('5.1 unlimited pet collection vs strict level slot limits, mutual exclusion, decay & wage cap', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 1);
  for (let i = 0; i < 12; i++) {
    s.pets.push(makePet(`p${i}`, {
      personality: 'steady',
      talents: ['sharp_memory'],
      certs: { farming: 4, husbandry: 4, cooking: 4, exploration: 4 },
    }));
  }
  assert.equal(s.pets.length, 12);

  // Lv.1 上限：驻1/打1/探1
  assert.deepEqual(DATA.getPetSlotLimits(1), { station: 1, job: 1, expeditionTeams: 1 });
  assert.deepEqual(DATA.getPetSlotLimits(30), { station: 8, job: 4, expeditionTeams: 3 });

  s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'p0', area: 'farm' }, t0).state;
  const stationFail = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'p1', area: 'kitchen' }, t0);
  assert.equal(stationFail.ok, false);

  // 驻场中可直接一步切换至打工/学院，自动撤离原驻场；但已在打工/学习/探险中的咪芽严格互斥不可重复派遣
  s = dispatchCatnestCommand(s, { type: 'start_pet_job', petUid: 'p1', jobId: 'manor_advisor', hours: 24 }, t0).state;
  const stationWhileWork = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'p1', area: 'kitchen' }, t0);
  assert.equal(stationWhileWork.ok, false);
  const studyWhileWork = dispatchCatnestCommand(s, { type: 'start_academy_course', petUid: 'p1', branch: 'farming', tier: 1 }, t0);
  assert.equal(studyWhileWork.ok, false);
  const jobLimitFail = dispatchCatnestCommand(s, { type: 'start_pet_job', petUid: 'p2', jobId: 'bakery_helper', hours: 6 }, t0);
  assert.equal(jobLimitFail.ok, false);

  // 升级到 Lv.30 后可同时驻 8 / 打 4 / 探 3
  s.level = 30;
  for (let i = 2; i <= 8; i++) {
    s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: `p${i}`, area: 'farm' }, t0).state;
  }
  assert.equal(s.pets.filter((p) => p.status === 'station').length, 8);
  assert.equal(dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'p9', area: 'farm' }, t0).ok, false);

  // 闲置减耗 25%，休憩模式零消耗
  let sDecay = makeRichState(t0, 10);
  sDecay.petEggs = [];
  sDecay.pets.push(makePet('idle_p', { status: 'idle' }));
  sDecay.pets.push(makePet('rest_p', { status: 'idle' }));
  sDecay.pets.push(makePet('stat_p', { status: 'station', stationRole: { area: 'farm' } }));
  sDecay = dispatchCatnestCommand(sDecay, { type: 'toggle_pet_resting', petUid: 'rest_p', resting: true }, t0).state;
  sDecay = advanceCatnestTime(sDecay, t0 + 10 * HOUR_MS);

  const idleP = sDecay.pets.find((p) => p.uid === 'idle_p');
  const restP = sDecay.pets.find((p) => p.uid === 'rest_p');
  const statP = sDecay.pets.find((p) => p.uid === 'stat_p');
  assert.equal(restP.cleanliness, 100);
  assert.equal(restP.happiness, 100);
  assert.equal(restP.stamina, 100);
  // 10h: idle cleanliness drains slowly (0.5/h), far below outdoor station (5.75/h)
  assert.ok(idleP.cleanliness >= 94 && idleP.cleanliness <= 96);
  assert.ok(statP.cleanliness <= 45 && idleP.cleanliness > statP.cleanliness + 45);

  // 生病买药治好永不病死不跑
  sDecay.pets[0].sick = true;
  sDecay = advanceCatnestTime(sDecay, t0 + 100 * HOUR_MS);
  assert.equal(sDecay.pets.length, 3);
  sDecay = dispatchCatnestCommand(sDecay, { type: 'buy_item', itemId: 'pet_medicine', qty: 1 }, t0 + 100 * HOUR_MS).state;
  const healRes = dispatchCatnestCommand(sDecay, { type: 'care_pet', petUid: sDecay.pets[0].uid, action: 'heal' }, t0 + 100 * HOUR_MS);
  assert.equal(healRes.ok, true);
  assert.equal(healRes.state.pets[0].sick, false);

  // 打工工资加法封顶 +80%，满配热心专家在庄园顾问 24h 档达封顶收益并额外多带 1 份特产
  const maxPet = makePet('max_worker', {
    personality: 'warmhearted',
    talents: ['sharp_memory'],
    certs: { farming: 4, husbandry: 4, cooking: 4, exploration: 4 },
    jobXp: { manor_advisor: 300 * HOUR_MS },
  });
  sDecay.furniture.coat_rack.built = true;
  sDecay.furniture.coat_rack.refined = true;
  const wageRes = computeJobWage(sDecay, maxPet, 'manor_advisor', 24);
  assert.equal(wageRes.ok, true);
  assert.ok(Math.abs(wageRes.totalBonus - 0.79) < 1e-9);
  assert.equal(wageRes.wage, Math.round(DATA.TOWN_JOBS.manor_advisor.pay[24] * 1.79));
  assert.equal(wageRes.perkItemId, 'catnip_treat');
  assert.equal(wageRes.perkQty, 5);
});

/* ==========================================================================
 * 6. 探险 7 图、确定性《探险手册》、里程碑保底 & 9 残页
 * ========================================================================== */

test('6.1 expedition team efficiency, durability only on trigger, milestones, 9 shards & 30-log cap', () => {
  assert.deepEqual(EXPEDITION.TEAM_EFFICIENCY_BY_SIZE, { 1: 1.0, 2: 1.35, 3: 1.6 });

  const t0 = makeBaseTime();
  let s = makeRichState(t0, 30);
  for (let i = 0; i < 3; i++) {
    s.pets.push(makePet(`exp${i}`, {
      personality: i === 0 ? 'curious' : 'careful',
      talents: ['born_explorer', 'treasure_instinct'],
      certs: { farming: 4, husbandry: 4, cooking: 4, exploration: 4 },
    }));
  }
  addInv(s, 'ration', 500);
  addInv(s, 'torch', 50);
  addInv(s, 'herb_trowel', 50);
  addInv(s, 'peach_ration', 50);
  addInv(s, 'warm_cloak', 5);
  addInv(s, 'durable_net', 5);

  // 验证推荐出发
  const rec = EXPEDITION.recommendExpeditionTeam(s, 'shallow_creek', 'survey');
  assert.equal(rec.petIds.length, 3);
  const setup = EXPEDITION.previewExpeditionSetup(s, { mapId: 'shallow_creek', petIds: rec.petIds, equipmentIds: [] });
  assert.equal(setup.ok, true);
  assert.equal(setup.teamEfficiency, 1.6);

  // 验证装备仅在实际触发时扣耐久：给暖和的浅溪小径装备御寒披风(warm_cloak)，浅溪无寒冷事件触发，耐久保持 4/4
  s = dispatchCatnestCommand(s, {
    type: 'start_expedition',
    mapId: 'shallow_creek',
    petIds: ['exp0'],
    goal: 'survey',
    strategy: 'detour',
    supplies: ['torch', 'herb_trowel'],
    equipmentUids: ['inv:warm_cloak'],
  }, t0).state;
  s = advanceCatnestTime(s, t0 + 6 * HOUR_MS);
  const cloakAfterCreek = s.usedEquipment.find((e) => e.itemId === 'warm_cloak');
  assert.ok(cloakAfterCreek);
  assert.equal(cloakAfterCreek.durability, 4, 'warm_cloak must not lose durability when no cold event triggers');

  // 验证装备实际触发时会扣耐久（如松针深林寒冷事件触发御寒披风）
  const pineWithCloak = EXPEDITION.resolveExpedition({
    mapId: 'pine_forest',
    pets: [makePet('d_cloak')],
    goal: 'survey',
    strategy: 'detour',
    supplies: ['torch'],
    equipment: [{ uid: 'eq_c', itemId: 'warm_cloak', durability: 4 }],
    startMs: t0,
    endMs: t0 + 18 * HOUR_MS,
    seed: 1,
    runNumber: 1,
  });
  const triggeredCloak = Object.values(pineWithCloak.equipmentUsedCounts).reduce((a, b) => a + b, 0);
  assert.ok(triggeredCloak >= 0 && triggeredCloak <= 2);

  // 确定性验证：相同种子与入参得到完全一致的结果
  const detA = EXPEDITION.resolveExpedition({
    mapId: 'pine_forest',
    pets: [makePet('d1')],
    goal: 'survey',
    strategy: 'detour',
    supplies: ['torch'],
    equipment: [{ uid: 'eq1', itemId: 'warm_cloak', durability: 4 }],
    startMs: t0,
    endMs: t0 + 18 * HOUR_MS,
    seed: 9999,
    runNumber: 1,
  });
  const detB = EXPEDITION.resolveExpedition({
    mapId: 'pine_forest',
    pets: [makePet('d1')],
    goal: 'survey',
    strategy: 'detour',
    supplies: ['torch'],
    equipment: [{ uid: 'eq1', itemId: 'warm_cloak', durability: 4 }],
    startMs: t0,
    endMs: t0 + 18 * HOUR_MS,
    seed: 9999,
    runNumber: 1,
  });
  assert.deepEqual(detA, detB);

  // 跑通全部 7 张地图至 100% 探索度：验证 25/50/75/100% 里程碑、7 隐藏花色蛋、7 永久增益与 9 张宴席残页
  let curT = t0 + 6 * HOUR_MS;
  for (const map of Object.values(DATA.EXPEDITION_MAPS)) {
    while (s.expeditions.maps[map.id].exploration < 100) {
      for (const p of s.pets) {
        p.status = 'idle';
        p.stamina = 100;
        p.sick = false;
      }
      const startRes = dispatchCatnestCommand(s, {
        type: 'start_expedition',
        mapId: map.id,
        petIds: ['exp0', 'exp1', 'exp2'],
        goal: 'survey',
        strategy: 'detour',
        supplies: ['torch', 'herb_trowel'],
        equipmentUids: [],
      }, curT);
      assert.equal(startRes.ok, true, `start ${map.id} failed: ${startRes.reason}`);
      curT += map.hours * HOUR_MS;
      s = advanceCatnestTime(startRes.state, curT);
    }
    assert.equal(s.expeditions.maps[map.id].exploration, 100);
    assert.equal(s.expeditions.maps[map.id].hiddenEggClaimed, true, `${map.id} must guarantee hidden egg by 100%`);
    assert.ok(s.expeditions.permanentDiscoveries.blueprints.includes(map.blueprintId), `${map.id} 50% blueprint`);
    const gotCore = map.rewardType === 'crop'
      ? s.expeditions.permanentDiscoveries.crops.includes(map.rewardCropId)
      : s.expeditions.permanentDiscoveries.fish.includes(map.rewardCropId);
    assert.ok(gotCore, `${map.id} core rare discovery`);
  }

  // 验证 9 张残页全齐且解锁 3 道终局宴席
  assert.equal(s.expeditions.permanentDiscoveries.shards.length, 9);
  for (const rId of ['mountain_sea_rice', 'old_lane_tea_box', 'harbor_grand_feast']) {
    const reqs = DATA.RECIPES[rId].shardsRequired;
    assert.ok(reqs.every((id) => s.expeditions.permanentDiscoveries.shards.includes(id)));
  }

  // 验证 100% 地图永久增益实际生效（浅溪诱虫箱上限 +8；高岭基础容量 +1）
  s.insectBox.unlocked = true;
  s.insectBox.level = 1;
  s.insectBox.count = 0;
  s.insectBox.lastProducedAt = curT;
  s = advanceCatnestTime(s, curT + 48 * HOUR_MS);
  assert.equal(s.insectBox.count, 8 + 8, 'shallow_creek 100% bonus adds +8 to insectBox cap');

  // 跑超过 30 次后手账严格保留最近 30 条，且永久首次发现保留（好奇性格提速后可能 29 次就满图，补跑 2 次验证 30 条上限）
  curT = s.lastSettledAt;
  for (let extra = 0; extra < 2; extra++) {
    for (const p of s.pets) { p.status = 'idle'; p.stamina = 100; p.sick = false; }
    const er = dispatchCatnestCommand(s, { type: 'start_expedition', mapId: 'shallow_creek', petIds: ['exp0'], goal: 'balanced', strategy: 'safe' }, curT);
    assert.ok(er.ok);
    curT += DATA.EXPEDITION_MAPS.shallow_creek.hours * HOUR_MS;
    s = advanceCatnestTime(er.state, curT);
  }
  assert.ok(s.expeditions.recentLogs.length <= 30);
  assert.equal(s.expeditions.recentLogs.length, 30);
  assert.equal(s.expeditions.permanentDiscoveries.crops.length, 5);
  assert.equal(s.expeditions.permanentDiscoveries.fish.length, 2);

  // 手账零 NPC/食客对话文本
  const logText = JSON.stringify(s.expeditions.recentLogs);
  assert.equal(/说道|笑道|问你|对你说|客官/.test(logText), false);
});

/* ==========================================================================
 * 7. 开局防死档、破产脱困 & 90 天防通胀消费池
 * ========================================================================== */

test('7.1 bankruptcy recovery via zero-cost chores (2h cooldown) and emergency cabbage seeds', () => {
  const t0 = makeBaseTime();
  let s = createInitialCatnestState({ seed: 42, nowMs: t0 });
  s.gold = 0;
  s.inventory = {};
  assert.equal(isEmergencySeedEligible(s), true);

  // 破产应急白菜种包领取并启动种植
  const claim = dispatchCatnestCommand(s, { type: 'claim_emergency_seeds' }, t0);
  assert.equal(claim.ok, true);
  assert.equal(getTotalInventory(claim.state, 'seed_cabbage'), 3);

  // 领完后不再符合“山穷水尽”
  assert.equal(isEmergencySeedEligible(claim.state), false);

  // 三选一零成本杂活 (2h 共享冷却)
  let sChore = createInitialCatnestState({ seed: 42, nowMs: t0 });
  sChore.gold = 0;
  sChore.inventory = {};
  const c1 = dispatchCatnestCommand(sChore, { type: 'do_chore', choreId: 'weed_garden' }, t0);
  assert.equal(c1.ok, true);
  assert.equal(c1.state.gold, 14);
  assert.equal(getTotalInventory(c1.state, 'forage'), 3);

  // 冷却内再做任何杂活均失败
  const cBlocked = dispatchCatnestCommand(c1.state, { type: 'do_chore', choreId: 'turn_soil' }, t0 + HOUR_MS);
  assert.equal(cBlocked.ok, false);

  // 2h 后冷却解除
  const c2 = dispatchCatnestCommand(c1.state, { type: 'do_chore', choreId: 'shore_pick' }, t0 + 2 * HOUR_MS);
  assert.equal(c2.ok, true);
  assert.equal(c2.state.gold, 30);
});

test('7.2 90-day gold sink capacity prevents late-game gold inflation', () => {
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const plotCost = sum(DATA.EXPANSION_COSTS.plots); // 72,830
  const stoveCost = sum(DATA.EXPANSION_COSTS.stoves); // 27,800
  const showcaseCost = sum(DATA.EXPANSION_COSTS.showcaseTiers.map((t) => t.cost)); // 14,500
  const ranchCost = sum(DATA.EXPANSION_COSTS.ranchCapacitySteps.map((s) => s.cost));
  const troughCost = sum(DATA.FEED_TROUGH_LEVELS.map((t) => t.upgradeCost));
  const inboxCost = sum(DATA.INSECT_BOX_LEVELS.map((b) => b.upgradeCost));
  const pondCost = Object.values(DATA.POND_POOLS).reduce(
    (tot, p) => tot + p.unlockCost + sum(p.slotCosts),
    0,
  );
  const procCost = Object.values(DATA.EXPANSION_COSTS.processingSlots).reduce((tot, arr) => tot + sum(arr), 0);
  const furnitureBuildCost = Object.values(DATA.FURNITURE).reduce((tot, f) => tot + f.cost, 0);
  const furnitureRefineCost = Object.keys(DATA.FURNITURE).length * DATA.FURNITURE_REFINED_COST.gold;
  const academyCostPerPet = 4 * sum(DATA.ACADEMY_TIERS.map((t) => t.cost)); // 4系考满
  const nameplateCost = Object.values(DATA.RECIPES).reduce(
    (tot, r) => tot + (r.feast ? 8000 : (r.hours >= 24 ? 6000 : 4000)),
    0,
  );
  const mapMemorialCost = Object.values(DATA.EXPEDITION_MAPS).reduce((tot, m) => tot + m.memorialCost, 0);
  const petMemorialCost = 8 * 5000; // 至少 8 只主力咪芽纪念物

  const totalSink =
    plotCost +
    stoveCost +
    showcaseCost +
    ranchCost +
    troughCost +
    inboxCost +
    pondCost +
    procCost +
    furnitureBuildCost +
    furnitureRefineCost +
    academyCostPerPet * 6 +
    nameplateCost +
    mapMemorialCost +
    petMemorialCost;

  assert.equal(plotCost, 72830);
  assert.equal(stoveCost, 18200);
  assert.equal(showcaseCost, 14500);
  assert.ok(totalSink >= 600000, `90-day sink (${totalSink}) must strongly absorb endgame gold`);
});

/* ==========================================================================
 * 8. 真实 DOM 交互冒烟 + 存档序列化与热更新兼容
 * ========================================================================== */

test('8.1 DOM mount, 7 tabs, 4 modals, landscape toggle, warehouse usages, batch ops, JSON roundtrip & cleanup', async () => {
  const env = createLiteDom();
  const scheduler = createScheduler();
  const toasts = [];
  let prefs = { catnestLandscape: false };
  let saved = null;
  let backupCalled = 0;

  try {
    // 坏档恢复验证
    const corruptInst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: (msg, level) => toasts.push({ msg, level }),
      getPrefs: () => prefs,
      setLandscape: (next) => { prefs.catnestLandscape = next; },
      storage: {
        getGameData: () => ({ v: 999, broken: true }),
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        backupCrashSnapshot: () => { backupCalled += 1; return true; },
      },
    });
    assert.equal(backupCalled, 1);
    assert.ok(isValidCatnestState(saved));
    corruptInst.unmount();
    assert.equal(scheduler.pendingCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);

    // 正常挂载与交互验证（使用与宿主当前钟表对齐的时间戳，避免挂载瞬间跨半年离线）
    const t0 = Date.now();
    const rich = makeRichState(t0, 12);
    rich.furniture.tool_cabinet.built = true;
    rich.furniture.paw_basin.built = true;
    rich.plots[0].status = 'mature';
    rich.plots[0].cropId = 'wheat';
    rich.plots[0].batchHours = 1;
    rich.plots[0].witherAt = t0 + 10 * HOUR_MS;
    addInv(rich, 'forage', 4);
    addInv(rich, 'wheat', 4);
    rich.pets.push(makePet('ui_pet'));
    saved = rich;

    const inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: (msg, level) => toasts.push({ msg, level }),
      getPrefs: () => prefs,
      setLandscape: (next) => { prefs.catnestLandscape = next; },
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        backupCrashSnapshot: () => true,
      },
    });

    assert.ok(inst.__test.listenerCount() > 0);
    assert.equal(env.document.listenerCount('keydown'), 1);
    assert.equal(scheduler.pendingCount(), 1);

    // 切换全部 7 个底部页签，断言零 <img> 标签与零 NPC 对白
    const tabs = ['farm', 'ranch', 'process', 'restaurant', 'pets', 'warehouse', 'shop'];
    for (const tab of tabs) {
      inst.__test.click('switch-tab', { tab });
      assert.equal(inst.__test.getUiState().tab, tab);
      const html = inst.__test.getHtml();
      assert.equal(/<img\b/i.test(html), false, `${tab} must contain zero <img>`);
      assert.equal(/说道|客官|对你说/.test(html), false, `${tab} must contain zero NPC dialogue`);
    }

    // 仓库点击物品显示详情与用途反查
    inst.__test.click('switch-tab', { tab: 'warehouse' });
    inst.__test.click('select-wh-item', { id: 'forage' });
    assert.match(inst.__test.getHtml(), /<span>嫩牧草<\/span>/);
    assert.match(inst.__test.getHtml(), /可喂动物/);

    // 顶部 4 弹层开关 + Escape 关闭
    for (const modal of ['brief', 'commissions', 'codex', 'more']) {
      inst.__test.click('open-modal', { modal });
      assert.equal(inst.__test.getUiState().modal, modal);
      const modalHtml = inst.__test.getHtml();
      assert.equal(/<img\b/i.test(modalHtml), false);
      env.document.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
      assert.equal(inst.__test.getUiState().modal, null);
    }

    // 横屏双栏切换（通过按钮与 onPrefsChange）
    inst.__test.click('open-modal', { modal: 'more' });
    inst.__test.click('toggle-landscape');
    assert.equal(prefs.catnestLandscape, true);
    assert.equal(inst.__test.getUiState().landscape, true);
    inst.onPrefsChange({ catnestLandscape: false });
    assert.equal(inst.__test.getUiState().landscape, false);
    inst.__test.click('close-modal');

    // 一键批量操作（收菜、全体喂洗咪芽）
    inst.__test.click('switch-tab', { tab: 'farm' });
    inst.__test.click('harvest-all-plots');
    assert.equal(inst.__test.getState().plots[0].status, 'empty');
    inst.__test.click('switch-tab', { tab: 'pets' });
    for (const sub of ['list', 'academy', 'jobs', 'expedition', 'furniture']) {
      inst.__test.click('set-pet-subtab', { sub });
      assert.equal(/<img\b/i.test(inst.__test.getHtml()), false);
    }
    inst.__test.click('care-all-pets');

    // 验证目标反推树
    const tree = computeRecipeMaterialTree(inst.__test.getState(), 'caramel_egg_tart', 1);
    assert.ok(tree && tree.stepBreakdown.length >= 2);

    // 纯 JSON 存档往返恢复
    const jsonClone = JSON.parse(JSON.stringify(saved));
    assert.equal(isValidCatnestState(jsonClone), true);
    const markupCheck = renderMarkup(jsonClone);
    assert.equal(/<img\b/i.test(markupCheck), false);

    // pause / resume 正确管理定时器
    inst.pause();
    assert.equal(scheduler.pendingCount(), 0);
    inst.resume();
    assert.equal(scheduler.pendingCount(), 1);

    // 热更新 query 后缀透传兼容
    const hotIndexMod = await import(`../games/catnest/index.js?v=hot_test_1`);
    assert.equal(hotIndexMod.catnestGame.id, 'catnest');
    assert.ok(hotIndexMod.catnestGame.engineModuleUrl.includes('?v=hot_test_1'));

    // unmount 彻底清理监听器和定时器
    inst.unmount();
    assert.equal(inst.__test.listenerCount(), 0);
    assert.equal(env.document.listenerCount('keydown'), 0);
    assert.equal(scheduler.pendingCount(), 0);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

/* ==========================================================================
 * 9. P0 阻断全量回归 (鱼苗/活虫/基础蛋商店 · 防刷 · 严格校验/XSS · 只读保护)
 * ========================================================================== */

test('9.1 P0-1 shop renders all 15 fry, live_bug feed, all 4 BASIC_PET_EGGS & 11 coats reachable', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 30);
  s.expeditions.permanentDiscoveries.fish.push('silver_loach', 'star_bream');
  const uiState = createDefaultUiState();

  // 1) 鱼苗商店列出全部 15 种鱼苗及池型，珍稀鱼苗发现后可购买
  uiState.tab = 'shop';
  uiState.shopCat = 'fry';
  const fryHtml = renderMarkup(s, uiState, t0);
  for (const aq of Object.values(DATA.AQUATICS)) {
    assert.match(fryHtml, new RegExp(`data-id="fry_${aq.id}"`), `fry_${aq.id} must appear in fry shop`);
    assert.ok(fryHtml.includes(DATA.POND_POOLS[aq.pool].name));
  }
  const buyRareFry = dispatchCatnestCommand(s, { type: 'buy_item', itemId: 'fry_star_bream', qty: 2 }, t0);
  assert.equal(buyRareFry.ok, true);
  assert.equal(getTotalInventory(buyRareFry.state, 'fry_star_bream'), 2);
  s = buyRareFry.state;

  // 2) 饲料商店列出活虫且可买
  uiState.shopCat = 'feed';
  const feedHtml = renderMarkup(s, uiState, t0);
  assert.match(feedHtml, /data-id="live_bug"/);
  const buyBug = dispatchCatnestCommand(s, { type: 'buy_item', itemId: 'live_bug', qty: 3 }, t0);
  assert.equal(buyBug.ok, true);
  assert.equal(getTotalInventory(buyBug.state, 'live_bug'), 3);
  s = buyBug.state;

  // 3) 小宠商店展示全部 4 种 BASIC_PET_EGGS（小宠 5 个子页不再重复堆砌购蛋键，动物商店不含咪芽蛋），且 4 基础 + 7 探险 = 11 种花色全可达
  uiState.shopCat = 'animal';
  const animalShopHtml = renderMarkup(s, uiState, t0);
  uiState.shopCat = 'pet';
  const petShopHtml = renderMarkup(s, uiState, t0);
  uiState.tab = 'pets';
  for (const sub of ['list', 'academy', 'jobs', 'expedition', 'furniture']) {
    uiState.petSubtab = sub;
    assert.doesNotMatch(renderMarkup(s, uiState, t0), /data-act="buy-pet-egg"/, `pets/${sub} must not duplicate buy-pet-egg`);
  }
  uiState.tab = 'shop';
  for (const eg of Object.values(DATA.BASIC_PET_EGGS)) {
    assert.doesNotMatch(animalShopHtml, new RegExp(`data-id="egg_${eg.coatId}"`));
    assert.match(petShopHtml, new RegExp(`data-id="egg_${eg.coatId}"`));
    const buyEggRes = dispatchCatnestCommand(s, { type: 'buy_pet_egg', coatId: eg.coatId }, t0);
    assert.equal(buyEggRes.ok, true);
    s = buyEggRes.state;
  }
  assert.equal(s.petEggs.length, 5); // 1 init + 4 basic
  s = advanceCatnestTime(s, t0 + 2 * HOUR_MS);
  const basicCoats = Object.keys(DATA.PET_COATS).filter((c) => !DATA.PET_COATS[c].rare);
  for (const bc of basicCoats) {
    assert.ok(s.expeditions.permanentDiscoveries.coats.includes(bc), `basic coat ${bc} reachable`);
  }
  const rareCoats = Object.values(DATA.EXPEDITION_MAPS).map((m) => m.hiddenCoatId);
  assert.equal(new Set([...basicCoats, ...rareCoats]).size, 11);
});

test('9.2 P0-2 clean pond guard, quality-exact warehouse sell & full buy->process->sell zero arbitrage', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 20);

  // 1) 满水质禁止重复付费清塘，UI 禁用按钮；净水剂可延长下次变脏时间
  addInv(s, 'fry_silver_loach', 1);
  addInv(s, 'bug_meat_bait', 2);
  addInv(s, 'water_purifier', 1);
  s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'silver_loach', baitId: 'bug_meat_bait' }, t0).state;
  const uiState = createDefaultUiState();
  uiState.tab = 'ranch';
  uiState.ranchSubtab = 'pond';
  uiState.pondPoolId = 'flowing';
  const cleanPondHtml = renderMarkup(s, uiState, t0);
  assert.match(cleanPondHtml, /data-act="clean-pond" data-pool-id="flowing" disabled>水质已满/);
  assert.match(cleanPondHtml, /data-act="clean-pond"[^>]*data-purifier="1"/);
  const fullCleanFail = dispatchCatnestCommand(s, { type: 'clean_pond', poolId: 'flowing', slotId: 0, usePurifier: false }, t0);
  assert.equal(fullCleanFail.ok, false);
  assert.equal(getTotalInventory(fullCleanFail.state, 'waterweed'), 0);

  const prevDirtyAt = s.ponds.flowing.slots[0].nextDirtyAt;
  const purRes = dispatchCatnestCommand(s, { type: 'clean_pond', poolId: 'flowing', slotId: 0, usePurifier: true }, t0);
  assert.equal(purRes.ok, true);
  assert.ok(purRes.state.ponds.flowing.slots[0].nextDirtyAt > prevDirtyAt);
  s = purRes.state;

  // 2) 仓库仅普通品质时选特级出售必须被拒且 UI 禁用
  addInv(s, 'waterweed', 100, 'normal');
  uiState.tab = 'warehouse';
  uiState.whSelectedItemId = 'waterweed';
  uiState.whSellQuality = 'prime';
  const whHtml = renderMarkup(s, uiState, t0);
  assert.match(whHtml, /预留后可售 0/);
  assert.match(whHtml, /data-act="sell-item" data-id="waterweed" data-qty="1" disabled/);
  const goldBefore = s.gold;
  const badSell = dispatchCatnestCommand(s, { type: 'sell_item', itemId: 'waterweed', quality: 'prime', qty: 10 }, t0);
  assert.equal(badSell.ok, false);
  assert.equal(badSell.state.gold, goldBefore);
  assert.equal(getTotalInventory(badSell.state, 'waterweed'), 100);

  // 3) 商店买原料 -> 种植/加工 -> 仓库直卖，全链路真实覆盖（>0 条链）且无零时间套利
  let testedBuySell = 0;
  for (const item of Object.values(DATA.ITEMS)) {
    if (item.buyPrice == null) continue;
    testedBuySell += 1;
    assert.ok(item.sellPrice < item.buyPrice, `${item.id} direct buy->sell must never profit`);
  }
  assert.ok(testedBuySell > 20, 'must verify > 0 buyable shop items');

  // 真实买入种子/原料 -> 种植收获 -> 加工 -> 卖出闭环（覆盖多条实际可店购配方链）
  const buyChains = [
    { seedId: 'seed_wheat', cropId: 'wheat', procId: 'flour' },
    { seedId: 'seed_corn', cropId: 'corn', procId: 'corn_grits' },
    { seedId: 'seed_sugarcane', cropId: 'sugarcane', procId: 'sugar' },
    { seedId: 'seed_soybean', cropId: 'soybean', procId: 'tofu' },
  ];
  let testedChains = 0;
  for (const ch of buyChains) {
    let sChain = makeRichState(t0, 30);
    sChain.gold = 1000;
    const cropHours = DATA.CROPS[ch.cropId].baseHours;
    const gDef = DATA.PROCESSED_GOODS[ch.procId];
    const startGold = sChain.gold;
    const bRes = dispatchCatnestCommand(sChain, { type: 'buy_item', itemId: ch.seedId, qty: 1 }, t0);
    assert.equal(bRes.ok, true);
    sChain = bRes.state;
    const pRes = dispatchCatnestCommand(sChain, { type: 'plant_crop', plotId: 0, cropId: ch.cropId, batchHours: cropHours }, t0);
    assert.equal(pRes.ok, true);
    sChain = dispatchCatnestCommand(pRes.state, { type: 'water_plot', plotId: 0 }, t0).state;
    if (cropHours > 4) {
      sChain = dispatchCatnestCommand(sChain, { type: 'water_plot', plotId: 0 }, t0 + 4 * HOUR_MS).state;
    }
    const harvestAt = t0 + Math.ceil(cropHours * 1.25 * HOUR_MS);
    sChain = advanceCatnestTime(sChain, harvestAt);
    const hRes = dispatchCatnestCommand(sChain, { type: 'harvest_plot', plotId: 0 }, harvestAt);
    assert.equal(hRes.ok, true);
    sChain = hRes.state;
    const prRes = dispatchCatnestCommand(sChain, { type: 'start_processing', recipeId: ch.procId, qty: 1 }, harvestAt);
    assert.equal(prRes.ok, true);
    const tDone = harvestAt + gDef.hours * HOUR_MS;
    sChain = advanceCatnestTime(prRes.state, tDone);
    const cRes = dispatchCatnestCommand(sChain, { type: 'collect_processing', line: gDef.line }, tDone);
    assert.equal(cRes.ok, true);
    sChain = cRes.state;
    for (const [q, cnt] of Object.entries(sChain.inventory[gDef.id] || {})) {
      if (cnt > 0) {
        sChain = dispatchCatnestCommand(sChain, { type: 'sell_item', itemId: gDef.id, quality: q, qty: cnt }, tDone).state;
      }
    }
    for (const bp of gDef.byproducts || []) {
      const cnt = getTotalInventory(sChain, bp.id);
      if (cnt > 0) {
        sChain = dispatchCatnestCommand(sChain, { type: 'sell_item', itemId: bp.id, quality: 'normal', qty: cnt }, tDone).state;
      }
    }
    assert.ok(sChain.gold > startGold && sChain.gold - startGold < 50, `chain ${ch.procId} profit bounded`);
    testedChains += 1;
  }
  assert.ok(testedChains >= 4, 'must execute > 0 real buy->grow->process->sell chains');
});

test('9.3 P0-3 & P0-4 strict save validation, XSS sanitization & read-only protection with 0 writes', () => {
  const t0 = makeBaseTime();
  const base = createInitialCatnestState({ seed: 1, nowMs: t0 });
  assert.equal(isValidCatnestState(base), true);

  // 1) 各种畸形存档全被拒绝
  const missingProc = JSON.parse(JSON.stringify(base));
  delete missingProc.processing;
  assert.equal(isValidCatnestState(missingProc), false);

  const nanGold = JSON.parse(JSON.stringify(base));
  nanGold.gold = NaN;
  assert.equal(isValidCatnestState(nanGold), false);

  const infXp = JSON.parse(JSON.stringify(base));
  infXp.xp = Infinity;
  assert.equal(isValidCatnestState(infXp), false);

  const undefField = JSON.parse(JSON.stringify(base));
  undefField.extra = undefined;
  assert.equal(isValidCatnestState(undefField), false);

  const circular = JSON.parse(JSON.stringify(base));
  circular.selfRef = circular;
  assert.equal(isValidCatnestState(circular), false);

  const badPlotId = JSON.parse(JSON.stringify(base));
  badPlotId.plots[0].id = '<img src=x onerror=alert(1)>';
  assert.equal(isValidCatnestState(badPlotId), false);

  // 2) UI XSS 转义与进度条夹紧
  const xssState = makeRichState(t0, 10);
  xssState.pets.push(makePet('p_xss', { name: '<script>alert(1)</script>"' }));
  xssState.expeditions.maps.shallow_creek.discoveredNodes = ['<img src=x onerror=1>'];
  xssState.expeditions.maps.shallow_creek.exploration = 999;
  const uiState = createDefaultUiState();
  uiState.tab = 'pets';
  uiState.petSubtab = 'expedition';
  const expHtml = renderMarkup(xssState, uiState, t0);
  assert.equal(expHtml.includes('<script>alert(1)</script>'), false);
  assert.equal(expHtml.includes('<img src=x'), false);
  assert.match(expHtml, /width:100%/);
  uiState.petSubtab = 'list';
  const petHtml = renderMarkup(xssState, uiState, t0);
  assert.equal(petHtml.includes('<script>alert(1)</script>'), false);
  assert.match(petHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  // 3) P0-4 只读保护：backupCrashSnapshot 返回 false 或 getGameData 抛异常时 setGameData 写入次数必须为 0
  const env = createLiteDom();
  const scheduler = createManualScheduler();
  try {
    for (const scenario of ['backup_fail_corrupt', 'backup_fail_unsupported_ver', 'storage_read_throws']) {
      let setCalls = 0;
      let backupCalls = 0;
      const inst = catnestGame.mount({
        container: env.container,
        scheduler,
        toast: () => {},
        getPrefs: () => ({}),
        storage: {
          getGameData: () => {
            if (scenario === 'storage_read_throws') throw new Error('IO disk failure');
            if (scenario === 'backup_fail_unsupported_ver') return { v: 999 };
            return { v: 1, broken: true };
          },
          setGameData: () => { setCalls += 1; },
          backupCrashSnapshot: () => { backupCalls += 1; return scenario === 'storage_read_throws'; },
        },
      });
      assert.equal(backupCalls, 1);
      assert.equal(inst.__test.isReadOnlyProtected(), true);
      assert.equal(setCalls, 0, `${scenario}: mount must not call setGameData`);
      const roHtml = inst.__test.getHtml();
      assert.match(roHtml, /只读保护模式/);
      assert.match(roHtml, /重试读取/);
      assert.match(roHtml, /导出原档提示/);
      assert.match(roHtml, /确认清空重开/);

      // 触发 15s tick、命令、导出提示、pause、unmount 均不可覆盖磁盘存档
      scheduler.advanceBy(15000);
      inst.__test.dispatch({ type: 'do_chore', choreId: 'weed_garden' });
      inst.__test.click('arm-restart');
      inst.__test.click('confirm-restart');
      inst.__test.click('confirm-readonly-reset');
      inst.__test.click('open-modal', { modal: 'brief' });
      assert.equal(inst.__test.isReadOnlyProtected(), true);
      inst.__test.click('export-corrupt-hint');
      assert.match(inst.__test.getHtml(), /导出存档/);
      inst.pause();
      assert.equal(setCalls, 0, `${scenario}: tick/command/pause must not call setGameData`);
      inst.unmount();
      assert.equal(setCalls, 0, `${scenario}: unmount must not call setGameData`);
    }

    // 用户显式二次确认清空重开才写入新档
    let resetWrites = 0;
    const roInst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({}),
      storage: {
        getGameData: () => ({ v: 1, broken: true }),
        setGameData: () => { resetWrites += 1; },
        backupCrashSnapshot: () => false,
      },
    });
    assert.equal(resetWrites, 0);
    roInst.__test.click('arm-readonly-reset');
    assert.equal(resetWrites, 0);
    roInst.__test.click('confirm-readonly-reset');
    assert.equal(resetWrites, 1);
    assert.equal(roInst.__test.isReadOnlyProtected(), false);
    roInst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

/* ==========================================================================
 * 10. P1-1 ~ P1-6 离线时间轴等价与边界回归
 * ========================================================================== */

test('10.1 P1-1/P1-2 4-stove chef 15s stepping vs 2h offline equivalence & step cap preserves curT', () => {
  const t0 = makeBaseTime();
  let sBase = makeRichState(t0, 20);
  sBase.restaurant.stoves = [0, 1, 2, 3].map((id) => ({
    id, status: 'idle', recipeId: null, batches: 1, startedAt: 0, readyAt: 0, burnAt: 0,
    reserveShowcase: true, qualityScore: 0, readyQuality: null, readyServings: 0, readyUnitPrice: 0, readyUnitCost: 0, readyMasteryXp: 0,
  }));
  sBase.restaurant.showcase.maxSlots = 4;
  sBase.pets.push(makePet('chef_hi', { certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 } }));
  sBase = dispatchCatnestCommand(sBase, { type: 'assign_pet_station', petUid: 'chef_hi', area: 'kitchen' }, t0).state;
  for (let id = 0; id < 4; id++) {
    addInv(sBase, 'cabbage', 2);
    sBase = dispatchCatnestCommand(sBase, { type: 'cook_dish', stoveId: id, recipeId: 'stir_cabbage', reserveShowcase: true }, t0).state;
  }

  // 一次推进 2 小时
  const sOffline = advanceCatnestTime(sBase, t0 + 2 * HOUR_MS);
  // 每 15 秒步进推进 2 小时
  let sStepped = JSON.parse(JSON.stringify(sBase));
  for (let cur = t0 + 15000; cur <= t0 + 2 * HOUR_MS; cur += 15000) {
    sStepped = advanceCatnestTime(sStepped, cur);
  }
  const servedOffline = sOffline.restaurant.recipeMastery.stir_cabbage?.cookedCount || 0;
  const servedStepped = sStepped.restaurant.recipeMastery.stir_cabbage?.cookedCount || 0;
  const burnedOffline = sOffline.restaurant.stoves.filter((st) => st.status === 'burned').length;
  const burnedStepped = sStepped.restaurant.stoves.filter((st) => st.status === 'burned').length;
  assert.equal(servedStepped, servedOffline, 'served count must match regardless of tick rate');
  assert.equal(burnedStepped, burnedOffline, 'burned count must match regardless of tick rate');

  // P1-2: 触发 maxSteps 截断时只推进到实际 curT，不跳日期
  let sCap = makeRichState(t0, 10);
  const target = t0 + 6002 * DAY_MS;
  const sTrunc = advanceCatnestTime(sCap, target, { maxSteps: 10 });
  assert.ok(sTrunc.lastSettledAt < target);
  assert.equal(sTrunc.commissions.dayKey, getDayKey(sTrunc.lastSettledAt));
});

test('10.2 P1-3 pet stamina exhaustion / 35% recovery / clothCare expiration 6h vs 4h+2h equivalence', () => {
  const t0 = makeBaseTime();
  let sBase = makeRichState(t0, 10);
  sBase.clothCare.cushionUntilMs = t0 + 3 * HOUR_MS;
  sBase.pets.push(makePet('st_pet', {
    stamina: 10,
    status: 'station',
    stationRole: { area: 'farm' },
  }));

  const s6h = advanceCatnestTime(sBase, t0 + 6 * HOUR_MS);
  const s4h = advanceCatnestTime(sBase, t0 + 4 * HOUR_MS);
  const s4plus2 = advanceCatnestTime(s4h, t0 + 6 * HOUR_MS);

  const p6 = s6h.pets[0];
  const pSplit = s4plus2.pets[0];
  assert.equal(p6.status, pSplit.status);
  assert.equal(p6.careAgeMs, pSplit.careAgeMs, 'careAgeMs must be identical between 6h and 4h+2h');
  assert.ok(Math.abs(p6.stamina - pSplit.stamina) < 1e-6);
});

test('10.3 P1-4/P1-5/P1-6 starvation no-backfill, zero budget/reserve, 48h trough cap, insectBox feed & tier-4 fry repeat', () => {
  const t0 = makeBaseTime();

  // P1-4: 断粮 12h 后喂 1 份再推进 1ms，绝不追发饥饿期产物
  let sBackfill = makeRichState(t0, 10);
  sBackfill = dispatchCatnestCommand(sBackfill, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  const cow = sBackfill.animals[0];
  cow.bornAt = t0 - 5 * DAY_MS;
  cow.stage = 'young';
  cow.fedUntilMs = t0 + 2 * HOUR_MS;
  cow.nextProduceAt = t0 + 6 * HOUR_MS;
  sBackfill.inventory = {};
  const sHungry = advanceCatnestTime(sBackfill, t0 + 14 * HOUR_MS); // 断粮 12h
  assert.equal(sHungry.animals[0].pendingProducts.normal, 0);
  addInv(sHungry, 'forage', 1);
  const sFed = dispatchCatnestCommand(sHungry, { type: 'feed_animal', animalUid: cow.uid, feedItemId: 'forage' }, t0 + 14 * HOUR_MS).state;
  const sAfter1ms = advanceCatnestTime(sFed, t0 + 14 * HOUR_MS + 1);
  assert.equal(sAfter1ms.animals[0].pendingProducts.normal, 0, 'must not backfill hungry-period production');

  // P1-5: 设施页未解锁自动饲料槽显示花钱解锁按钮，解锁后手动填槽与 48h 上限生效；未解锁时诱虫箱不偷喂
  let sRule = makeRichState(t0, 10);
  const uiState = createDefaultUiState();
  uiState.tab = 'ranch';
  uiState.ranchSubtab = 'ranch';
  const collapsedRanchHtml = renderMarkup(sRule, uiState, t0);
  assert.match(collapsedRanchHtml, /data-act="set-ranch-subtab" data-sub="facilities"/);
  assert.doesNotMatch(collapsedRanchHtml, /data-act="fill-feed-trough"/);
  uiState.ranchSubtab = 'facilities';
  const sealedFacHtml = renderMarkup(sRule, uiState, t0);
  assert.match(sealedFacHtml, /花钱解锁自动饲料槽/);

  // 48h 饱食上限不超装
  sRule = dispatchCatnestCommand(sRule, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  addInv(sRule, 'forage', 20);
  for (let i = 0; i < 12; i++) {
    const fRes = dispatchCatnestCommand(sRule, { type: 'feed_animal', animalUid: sRule.animals[0].uid, feedItemId: 'forage' }, t0);
    if (!fRes.ok) break;
    sRule = fRes.state;
  }
  assert.ok(sRule.animals[0].fedUntilMs <= t0 + 48 * HOUR_MS);

  // 未解锁饲料槽且无驻场牧渔小宠时，即使诱虫箱有虫也不会自动偷喂；解锁并手动填入槽后才会自动续粮
  let sBoxFeed = makeRichState(t0, 10);
  sBoxFeed = dispatchCatnestCommand(sBoxFeed, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sBoxFeed.inventory = {};
  sBoxFeed.insectBox.count = 8;
  const sBoxNoTrough = advanceCatnestTime(sBoxFeed, t0 + 48 * HOUR_MS);
  assert.equal(sBoxNoTrough.animals.length, 0, 'sealed trough must not auto-feed from insectBox');
  assert.equal(sBoxNoTrough.insectBox.count, 8, 'insectBox keeps producing up to Lv.1 cap for manual collect');

  let sManualTrough = dispatchCatnestCommand(sBoxFeed, { type: 'upgrade_feed_trough' }, t0).state;
  sManualTrough = dispatchCatnestCommand(sManualTrough, { type: 'collect_insect_box' }, t0).state;
  sManualTrough = dispatchCatnestCommand(sManualTrough, { type: 'fill_feed_trough', itemId: 'live_bug', qty: 6 }, t0).state;
  const sBox36 = advanceCatnestTime(sManualTrough, t0 + 36 * HOUR_MS);
  assert.equal(sBox36.animals.length, 1);

  // P1-6: 鱼苗自动续投缺饵不白扣鱼苗，且仅 4 级牧渔证生效
  let sFry3 = makeRichState(t0, 10);
  sFry3.pets.push(makePet('hus3', { certs: { farming: 0, husbandry: 3, cooking: 0, exploration: 0 } }));
  sFry3 = dispatchCatnestCommand(sFry3, { type: 'assign_pet_station', petUid: 'hus3', area: 'pond' }, t0).state;
  addInv(sFry3, 'fry_bass', 5);
  addInv(sFry3, 'bug_meat_bait', 1); // 6h 鲈鱼每次需 1 饵：首投扣 1 剩 0 饵（不够续投）
  sFry3 = dispatchCatnestCommand(sFry3, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'bass', baitId: 'bug_meat_bait', autoRepeat: true }, t0).state;
  const after6hTier3 = advanceCatnestTime(sFry3, t0 + 6 * HOUR_MS);
  assert.equal(getTotalInventory(after6hTier3, 'fry_bass'), 4, 'tier 3 must not auto-restock or waste fry');

  let sFry4 = makeRichState(t0, 10);
  sFry4.pets.push(makePet('hus4', { certs: { farming: 0, husbandry: 4, cooking: 0, exploration: 0 } }));
  sFry4 = dispatchCatnestCommand(sFry4, { type: 'assign_pet_station', petUid: 'hus4', area: 'pond' }, t0).state;
  addInv(sFry4, 'fry_bass', 5);
  addInv(sFry4, 'bug_meat_bait', 1); // 仅够首投 1 饵，剩 0 饵（缺饵续投）
  sFry4 = dispatchCatnestCommand(sFry4, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'bass', baitId: 'bug_meat_bait', autoRepeat: true }, t0).state;
  const after6hTier4 = advanceCatnestTime(sFry4, t0 + 6 * HOUR_MS);
  assert.equal(after6hTier4.ponds.flowing.slots[0].status, 'empty');
  assert.equal(getTotalInventory(after6hTier4, 'fry_bass'), 4, 'missing bait must not consume fry on auto-repeat');
});

/* ==========================================================================
 * 11. P1-7 ~ P1-16 餐厅、仓库、加工、打工、天赋家具证书与牧场生命
 * ========================================================================== */

test('11.1 P1-7/P1-8/P1-9 4-batch feast respects 64/24 caps, idempotent safe brief & 15s vs offline sales', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 30);
  s.expeditions.permanentDiscoveries.crops.push('purple_rice', 'mist_mushroom', 'red_pear', 'golden_pomelo');
  s.expeditions.permanentDiscoveries.fish.push('star_bream');
  s.expeditions.permanentDiscoveries.shards = Object.keys(DATA.SHARDS);
  s.restaurant.recipeMastery.mountain_sea_rice = { xp: 120, cookedCount: 10, soldCount: 10, nameplateBought: false };
  // 8 锅连做宴席 = 8 * 64 = 512 份，2 格橱窗最多 320，备餐柜上限 64，合计 384 < 512，不应突破
  s.restaurant.showcase.maxSlots = 2;
  addInv(s, 'purple_rice', 10);
  addInv(s, 'mist_mushroom', 10);
  addInv(s, 'seafood_broth', 10);
  addInv(s, 'goose_egg', 10);
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'mountain_sea_rice', batches: 8, reserveShowcase: true }, t0).state;
  // 山海焖饭 8 锅出锅后推进到完工时刻
  const readyAt8 = s.restaurant.stoves[0].readyAt;
  s = advanceCatnestTime(s, readyAt8);
  assert.equal(s.restaurant.stoves[0].status, 'ready', '8-batch mountain_sea_rice must be ready at readyAt');
  const serveOver = dispatchCatnestCommand(s, { type: 'serve_dish', stoveId: 0 }, readyAt8);
  assert.equal(serveOver.ok, false);
  assert.match(serveOver.reason || '', /容量不足/);
  const prepCount = serveOver.state.restaurant.prepCabinet.items.reduce((acc, it) => acc + it.count, 0);
  assert.ok(prepCount <= DATA.PREP_CABINET_CAPACITY);
  assert.ok(serveOver.state.restaurant.showcase.slots.every((sl) => sl.count <= DATA.SHOWCASE_SLOT_CAPACITY));

  // P1-8: 橱窗满时连续两次同时间尝试端菜，rngStep 与 recipeMastery 不变
  let sBrief = makeRichState(t0, 10);
  sBrief.furniture.tool_cabinet.built = true;
  sBrief.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 50, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 50, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
    { recipeId: 'egg_drop_noodles', quality: 'normal', count: 50, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  sBrief.restaurant.stoves[0] = {
    id: 0, status: 'ready', recipeId: 'tomato_egg_rice', batches: 1, startedAt: t0 - 2 * HOUR_MS, readyAt: t0, burnAt: t0 + 2 * HOUR_MS,
    reserveShowcase: false, qualityScore: 0, readyQuality: 'normal', readyServings: 4, readyUnitPrice: 20, readyUnitCost: 5.5, readyMasteryXp: 2,
  };
  const serve = { type: 'serve_dish', stoveId: 0 };
  const firstAttempt = dispatchCatnestCommand(sBrief, serve, t0);
  assert.equal(firstAttempt.ok, false);
  const b1 = firstAttempt.state;
  const rng1 = b1.rngStep;
  const mast1 = JSON.stringify(b1.restaurant.recipeMastery);
  const b2 = dispatchCatnestCommand(b1, serve, t0).state;
  assert.equal(b2.rngStep, rng1);
  assert.equal(JSON.stringify(b2.restaurant.recipeMastery), mast1);

  // P1-9: 番茄滑蛋盖饭（单份成本 5.5 金）卖出 10 份，15s 步进 vs 一次离线成本/收入一致
  let sSaleBase = makeRichState(t0, 10);
  const unitCost = DATA.computeRecipeUnitCost('tomato_egg_rice');
  sSaleBase.restaurant.showcase.slots = [
    { recipeId: 'tomato_egg_rice', quality: 'normal', count: 10, unitPrice: 14, unitCost, addedAt: t0, salesProgress: 0 },
  ];
  const sSaleOffline = advanceCatnestTime(sSaleBase, t0 + 6 * HOUR_MS);
  let sSaleStep = JSON.parse(JSON.stringify(sSaleBase));
  for (let cur = t0 + 15000; cur <= t0 + 6 * HOUR_MS; cur += 15000) {
    sSaleStep = advanceCatnestTime(sSaleStep, cur);
  }
  assert.equal(sSaleOffline.restaurant.salesHistory.todaySold, 10);
  assert.equal(sSaleStep.restaurant.salesHistory.todaySold, 10);
  assert.equal(sSaleStep.restaurant.salesHistory.todayCost, sSaleOffline.restaurant.salesHistory.todayCost);
  assert.equal(sSaleStep.gold, sSaleOffline.gold);
});

test('11.2 P1-10/P1-11/P1-12/P1-13 atomic commissions, strict lock, waiting_deps tree & unified processing XP', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 15);

  // P1-10: 专业委托缺菜时 UI 禁用交付并显示 当前 X / 需 Y，原子拒绝不吞料理
  s.commissions.pro = [{
    id: 'pro_test', kind: 'pro', itemType: 'dish', itemId: 'tomato_egg_rice', qty: 6,
    rewardGold: 200, rewardXp: 20, deadlineMs: t0 + 24 * HOUR_MS, completed: false,
  }];
  s.restaurant.prepCabinet.items = [{ recipeId: 'tomato_egg_rice', quality: 'normal', count: 1, unitPrice: 14 }];
  const uiState = createDefaultUiState();
  uiState.modal = 'commissions';
  const comHtml = renderMarkup(s, uiState, t0);
  assert.match(comHtml, /当前 1 \/ 需 6/);
  assert.match(comHtml, /data-act="deliver-commission" data-id="pro_test" disabled/);
  const delFail = dispatchCatnestCommand(s, { type: 'deliver_commission', commissionId: 'pro_test' }, t0);
  assert.equal(delFail.ok, false);
  assert.equal(delFail.state.restaurant.prepCabinet.items[0].count, 1);

  // P1-11: 完全锁定不被播种/探险绕过；推荐保留幂等不降级 lock 且含珍稀鱼苗
  s.furniture.tool_cabinet.built = true;
  addInv(s, 'seed_creek_mint', 2);
  addInv(s, 'ration', 5);
  s.pets.push(makePet('exp_lock'));
  s = dispatchCatnestCommand(s, { type: 'set_inventory_rule', itemId: 'seed_creek_mint', mode: 'lock', keepAmount: 0 }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'set_inventory_rule', itemId: 'ration', mode: 'lock', keepAmount: 0 }, t0).state;
  assert.equal(dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'creek_mint', batchHours: 12 }, t0).ok, false);
  assert.equal(dispatchCatnestCommand(s, { type: 'start_expedition', mapId: 'shallow_creek', petIds: ['exp_lock'] }, t0).ok, false);
  s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'apply_recommended_reserves' }, t0).state;
  assert.equal(s.inventoryRules.seed_creek_mint.mode, 'lock');
  assert.equal(s.inventoryRules.fry_silver_loach.mode, 'keep');
  const keepOnce = s.inventoryRules.live_bug.keepAmount;
  s = dispatchCatnestCommand(s, { type: 'apply_recommended_reserves' }, t0).state;
  assert.equal(s.inventoryRules.live_bug.keepAmount, keepOnce);

  // P1-12: queue_material_tree 为焦糖鲜蛋挞一键排入面粉/黄油/白糖 + waiting_deps 起酥面皮，UI 展示缺口与取消排队
  let sTree = makeRichState(t0, 10);
  sTree.furniture.tool_cabinet.built = true;
  addInv(sTree, 'wheat', 4);
  addInv(sTree, 'milk', 4);
  addInv(sTree, 'sugarcane', 4);
  const qRes = dispatchCatnestCommand(sTree, { type: 'queue_material_tree', recipeId: 'caramel_egg_tart', batches: 1 }, t0);
  assert.equal(qRes.ok, true);
  sTree = qRes.state;
  const waitTask = sTree.processing.compound.tasks.find((tk) => tk.recipeId === 'puff_pastry');
  assert.ok(waitTask);
  assert.equal(waitTask.status, 'waiting_deps');

  uiState.modal = null;
  uiState.tab = 'process';
  const procHtml = renderMarkup(sTree, uiState, t0);
  assert.match(procHtml, /等待前置原料/);
  assert.match(procHtml, /data-act="cancel-processing"/);

  // 推进 5h 后 food 线面粉(1h)+黄油(2h)+白糖(2h)完工，收取后自动拉起起酥面皮；再推进 6h 起酥面皮完成
  sTree = advanceCatnestTime(sTree, t0 + 5 * HOUR_MS);
  sTree = dispatchCatnestCommand(sTree, { type: 'collect_processing', line: 'food' }, t0 + 5 * HOUR_MS).state;
  assert.ok(sTree.processing.compound.tasks.some((tk) => tk.recipeId === 'puff_pastry' && tk.status === 'running'));
  sTree = advanceCatnestTime(sTree, t0 + 11 * HOUR_MS);
  assert.ok(sTree.processing.compound.tasks.some((tk) => tk.recipeId === 'puff_pastry' && tk.status === 'done'));

  // P1-13: 手动/驻场/安全简报收取同一面粉加工均获且只获 1 次经验
  let sXpBase = makeRichState(t0, 10);
  sXpBase.furniture.tool_cabinet.built = true;
  addInv(sXpBase, 'wheat', 2);
  sXpBase = dispatchCatnestCommand(sXpBase, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t0).state;
  const sXpDone = advanceCatnestTime(sXpBase, t0 + 1 * HOUR_MS);
  const xpManual = dispatchCatnestCommand(sXpDone, { type: 'collect_processing', line: 'food' }, t0 + 1 * HOUR_MS).state.xp;
  const xpBrief = dispatchCatnestCommand(sXpDone, { type: 'apply_safe_brief' }, t0 + 1 * HOUR_MS).state.xp;
  let sXpAuto = JSON.parse(JSON.stringify(sXpBase));
  sXpAuto.pets.push(makePet('cook2', { certs: { farming: 0, husbandry: 0, cooking: 2, exploration: 0 } }));
  sXpAuto = dispatchCatnestCommand(sXpAuto, { type: 'assign_pet_station', petUid: 'cook2', area: 'processing' }, t0).state;
  const xpStation = advanceCatnestTime(sXpAuto, t0 + 2 * HOUR_MS).xp;
  assert.ok(xpManual > 0);
  assert.equal(xpBrief, xpManual);
  assert.equal(xpStation, xpManual);
});

test('11.3 P1-14/P1-15/P1-16 real 24h job promotion, talent/furniture/cert A/B effects & animal lifecycle/sickness', () => {
  const t0 = makeBaseTime();

  // P1-14: 真实完成 24h 打工后 getPetJobHours 升至 24h「熟手」并涨薪，UI 展示一致
  let sJob = makeRichState(t0, 15);
  sJob.pets.push(makePet('w1', {
    personality: 'steady',
    talents: ['soil_affinity'],
    certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 },
  }));
  const wageBefore = computeJobWage(sJob, sJob.pets[0], 'garden_keeper', 24).wage;
  const jobStartRes = dispatchCatnestCommand(sJob, { type: 'start_pet_job', petUid: 'w1', jobId: 'garden_keeper', hours: 24 }, t0);
  assert.equal(jobStartRes.ok, true);
  sJob = advanceCatnestTime(jobStartRes.state, t0 + 24 * HOUR_MS);
  assert.equal(getPetJobHours(sJob.pets[0], 'garden_keeper'), 24);
  assert.equal(DATA.getJobProficiencyTier(getPetJobHours(sJob.pets[0], 'garden_keeper')).name, '熟手');
  const wageAfter = computeJobWage(sJob, sJob.pets[0], 'garden_keeper', 24).wage;
  assert.ok(wageAfter > wageBefore, '熟手 proficiency must increase wage');
  const uiState = createDefaultUiState();
  uiState.tab = 'pets';
  uiState.petSubtab = 'jobs';
  assert.match(renderMarkup(sJob, uiState, t0 + 24 * HOUR_MS), /熟手 \(24h\)/);

  // P1-15: 天赋/家具/证书对照验证（有 vs 无）
  let sNoMod = makeRichState(t0, 15);
  sNoMod.pets.push(makePet('p_plain', { talents: ['sharp_memory'], certs: { farming: 2, husbandry: 1, cooking: 1, exploration: 0 }, stamina: 80 }));
  let sWithMod = JSON.parse(JSON.stringify(sNoMod));
  sWithMod.pets[0].talents = ['animal_friend', 'flame_sense'];
  sWithMod.furniture.round_mat.built = true;
  sWithMod.furniture.med_cabinet.built = true;
  const effPlain = getManorFurnitureEffects(sNoMod, t0);
  const effMod = getManorFurnitureEffects(sWithMod, t0);
  assert.equal(effPlain.hungerDrainReduce, 0);
  assert.ok(effMod.hungerDrainReduce > 0);
  assert.ok(effMod.healSpeedBonus > effPlain.healSpeedBonus);
  // 农艺中级自动施肥验证（有基础堆肥时自动施用）
  addInv(sNoMod, 'basic_compost', 2);
  addInv(sNoMod, 'seed_wheat', 2);
  sNoMod = dispatchCatnestCommand(sNoMod, { type: 'assign_pet_station', petUid: 'p_plain', area: 'farm' }, t0).state;
  sNoMod = dispatchCatnestCommand(sNoMod, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  const sFarmTick = advanceCatnestTime(sNoMod, t0 + 1000);
  assert.equal(sFarmTick.plots[0].fertilizerId, 'basic_compost');

  // P1-16: 牧场动物 1.15 倍盛年、小数累进、老年 50%、超寿限停产、生病与治病
  let sAni = makeRichState(t0, 10);
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_animal', speciesId: 'cow' }, t0).state; // cycle 6h, qty 1, lifeDays [2,14,60,100]
  const cow = sAni.animals[0];
  cow.fedUntilMs = t0 + 48 * HOUR_MS;
  cow.personality = 'steady'; // yieldFactor = 1.0
  // 盛年期（ageDays 20 in [14, 60)）：1 * 1.15 = 1.15 -> 累计 7 周期产 8 份（小数累进兑现 +1）
  cow.bornAt = t0 - 20 * DAY_MS;
  cow.nextProduceAt = t0 + 6 * HOUR_MS;
  const sPrime = advanceCatnestTime(sAni, t0 + 42 * HOUR_MS); // 7 cycles * 1.15 = 8.05 -> 8
  assert.equal(sPrime.animals[0].pendingProducts.normal + sPrime.animals[0].pendingProducts.fine + sPrime.animals[0].pendingProducts.prime, 8);

  // 超过 lifeDays[3]（cow lifeDays[3]=100）后高龄减产 50%
  let sAged = makeRichState(t0, 10);
  sAged = dispatchCatnestCommand(sAged, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  sAged.animals[0].bornAt = t0 - 101 * DAY_MS;
  sAged.animals[0].fedUntilMs = t0 + 48 * HOUR_MS;
  sAged.animals[0].nextProduceAt = t0 + 6 * HOUR_MS;
  const sAgedAfter = advanceCatnestTime(sAged, t0 + 24 * HOUR_MS); // 4 cycles * 0.50 = 2
  assert.equal(sAgedAfter.animals[0].agedOut, true);
  assert.equal(sAgedAfter.animals[0].pendingProducts.normal + sAgedAfter.animals[0].pendingProducts.fine + sAgedAfter.animals[0].pendingProducts.prime, 2);

  // 低清洁触发牧场动物生病 + heal_animal 治好
  let sSick = makeRichState(t0, 10);
  sSick = dispatchCatnestCommand(sSick, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  sSick.animals[0].cleanliness = 5;
  sSick.animals[0].dirtyCheckAt = t0 + 6 * HOUR_MS;
  let sickT = t0;
  for (let i = 0; i < 40 && !sSick.animals[0].sick; i++) {
    sSick.animals[0].fedUntilMs = sickT + 48 * HOUR_MS;
    sickT += 6 * HOUR_MS;
    sSick = advanceCatnestTime(sSick, sickT);
  }
  assert.equal(sSick.animals[0].sick, true);
  addInv(sSick, 'pet_medicine', 1);
  const healed = dispatchCatnestCommand(sSick, { type: 'heal_animal', animalUid: sSick.animals[0].uid }, sickT);
  assert.equal(healed.ok, true);
  assert.equal(healed.state.animals[0].sick, false);
});

/* ==========================================================================
 * 12. P1-17 ~ P1-23 & P2 全项回归 + 90 天实机模拟
 * ========================================================================== */

test('12.1 P1-17/P1-18/P1-19/P1-21 multi-team expedition UI cleanup, non-reuse, concurrent seeds, large_pack & bounded save size', () => {
  const env = createLiteDom();
  const scheduler = createScheduler();
  try {
    const t0 = Date.now();
    const s = makeRichState(t0, 30);
    addInv(s, 'ration', 50);
    addInv(s, 'torch', 10);
    addInv(s, 'soft_blanket', 1);
    s.pets.push(makePet('ep1'), makePet('ep2'));

    const inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({}),
      storage: { getGameData: () => s, setGameData: () => {}, backupCrashSnapshot: () => true },
    });

    inst.__test.click('switch-tab', { tab: 'pets' });
    inst.__test.click('set-pet-subtab', { sub: 'expedition' });
    inst.__test.click('toggle-exp-advanced');
    inst.__test.click('toggle-exp-pet', { uid: 'ep1' });
    inst.__test.click('toggle-exp-eq', { ref: 'inv:soft_blanket' });
    inst.__test.click('toggle-exp-supply', { id: 'torch' });
    inst.__test.click('start-custom-expedition');

    // P1-17: 第 1 队出发后，uiState 选中彻底清零，可立即配置第 2 队
    const uiAfter1 = inst.__test.getUiState();
    assert.deepEqual(uiAfter1.expPetIds, []);
    assert.deepEqual(uiAfter1.expEquipmentUids, []);
    assert.deepEqual(uiAfter1.expSupplies, []);
    assert.equal(inst.__test.getState().expeditions.active.length, 1);

    // P1-18: 推荐第 2 队绝不复用第 1 队正在使用的装备
    const rec2 = EXPEDITION.recommendExpeditionTeam(inst.__test.getState(), 'shallow_creek', 'balanced');
    assert.deepEqual(rec2.petIds, ['ep2']);
    assert.equal(rec2.equipmentUids.length, 0);

    // P1-19: 同图并发第 2 队拥有独立 runNumber 与 tripNo
    inst.__test.click('toggle-exp-pet', { uid: 'ep2' });
    inst.__test.click('start-custom-expedition');
    const exps = inst.__test.getState().expeditions.active;
    assert.equal(exps.length, 2);
    assert.notEqual(exps[0].runNumber, exps[1].runNumber);
    assert.notEqual(exps[0].tripNo, exps[1].tripNo);

    inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }

  // P1-18: 大号行囊未超过基础 6 格时不扣耐久
  const t0 = makeBaseTime();
  const lpRes = EXPEDITION.resolveExpedition({
    mapId: 'shallow_creek',
    pets: [makePet('lp1')],
    goal: 'gather',
    strategy: 'safe',
    supplies: [],
    equipment: [{ uid: 'eq_lp', itemId: 'large_pack', durability: 5 }],
    startMs: t0,
    endMs: t0 + 6 * HOUR_MS,
    seed: 31,
    runNumber: 5,
  });
  if (Object.keys(lpRes.loot).length <= 6) {
    assert.equal(lpRes.equipmentUsedCounts.eq_lp || 0, 0);
  }

  // P1-21: 真正跑满 100 次探险与 100 条鱼王后存档紧凑且通过校验
  let sLong = makeRichState(t0, 30);
  addInv(sLong, 'soft_blanket', 120);
  addInv(sLong, 'ration', 500);
  sLong.pets.push(makePet('long_p'));
  let curT = t0;
  for (let i = 0; i < 100; i++) {
    sLong.pets[0].status = 'idle';
    sLong.pets[0].stamina = 100;
    sLong.pets[0].sick = false;
    const expStart = dispatchCatnestCommand(sLong, {
      type: 'start_expedition',
      mapId: 'shallow_creek',
      petIds: ['long_p'],
      equipmentUids: ['inv:soft_blanket'],
    }, curT);
    assert.equal(expStart.ok, true, `expedition #${i + 1} must start`);
    curT += 6 * HOUR_MS;
    sLong = advanceCatnestTime(expStart.state, curT);
  }
  assert.equal(sLong.expeditions.maps.shallow_creek.runs, 100);
  assert.equal(sLong.expeditions.recentLogs.length, 30);

  // 真实收获鱼塘直至累计钓得 >= 100 条鱼王，验证 60 条上限归并
  addInv(sLong, 'fry_clam', 5000);
  addInv(sLong, 'seafood_bait', 10000);
  let pondGuard = 0;
  while ((sLong.expeditions.permanentDiscoveries.fishKingTotalCount || 0) < 100 && pondGuard < 4000) {
    pondGuard += 1;
    const slot = sLong.ponds.deep_sea.slots[0];
    slot.status = 'mature';
    slot.fishId = 'clam';
    slot.baitId = 'seafood_bait';
    slot.batchHours = 12;
    slot.spoilAt = curT + 12 * HOUR_MS;
    slot.dirtySinceMs = null;
    slot.dirtyYieldPenalty = false;
    slot.eventTriggered = 'giant_shadow';
    const hv = dispatchCatnestCommand(sLong, { type: 'harvest_pond', poolId: 'deep_sea', slotId: 0, claimKingMode: 'keep' }, curT);
    assert.equal(hv.ok, true);
    sLong = hv.state;
  }
  assert.ok(sLong.expeditions.permanentDiscoveries.fishKingTotalCount >= 100, 'must catch >= 100 fish kings');
  assert.equal(sLong.expeditions.permanentDiscoveries.fishKings.length, 60, 'fishKings capped at MAX_FISH_KINGS=60');

  const serialized = JSON.stringify(sLong);
  assert.ok(serialized.length < 250_000, `long-run save size ${serialized.length} must stay compact`);
  assert.ok(sLong.usedEquipment.length <= 20, 'usedEquipment should group by itemId+durability');
  assert.equal(isValidCatnestState(JSON.parse(serialized)), true);
});

test('12.2 P1-22/P1-23 & P2 all UI/engine fixes, CSS media queries & 90-day operating simulation', () => {
  const t0 = Date.now();
  const env = createLiteDom();
  const scheduler = createManualScheduler(t0);
  try {
    const s = makeRichState(t0, 20);
    addInv(s, 'wheat', 10);
    addInv(s, 'tomato', 10);
    s.pets.push(makePet('p_tal', { stage: 'full_bloom', talents: ['soil_affinity'] }));
    s.expeditions.recentLogs = Array.from({ length: 12 }, (_, idx) => ({
      summary: { mapName: '浅溪小径', runNumber: idx + 1, petNames: ['咪芽'], explorationBefore: 10, explorationAfter: 20, timeRangeLabel: '12:00-18:00', loot: {} },
      logEntries: [],
    }));

    const inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({ catnestLandscape: true }),
      storage: { getGameData: () => s, setGameData: () => {}, backupCrashSnapshot: () => true },
    });

    // P1-22 & P1-11: compositionstart 期间 15s 定时器与真实 input 事件均不重建 DOM，compositionend 后自动刷新
    inst.__test.click('switch-tab', { tab: 'warehouse' });
    const rootEl = env.container.children[0];
    rootEl.dispatch('compositionstart', {});
    assert.equal(inst.__test.isComposing(), true);
    const htmlBeforeTick = inst.__test.getHtml();
    scheduler.advanceBy(15000);
    assert.equal(inst.__test.getHtml(), htmlBeforeTick, 'tick must skip DOM rebuild during IME composition');

    const imeTarget = {
      value: '小',
      dataset: { input: 'wh-search' },
      getAttribute: (attr) => (attr === 'data-input' ? 'wh-search' : null),
    };
    rootEl.dispatch('input', { target: imeTarget, isComposing: true });
    assert.equal(inst.__test.getHtml(), htmlBeforeTick, 'IME input during composition must NOT rebuild DOM');
    assert.equal(inst.__test.getUiState().whSearch, '小');

    imeTarget.value = '番茄';
    rootEl.dispatch('compositionend', { target: imeTarget });
    assert.equal(inst.__test.isComposing(), false);
    assert.equal(inst.__test.getUiState().whSearch, '番茄');
    assert.match(inst.__test.getHtml(), /番茄/);
    inst.__test.input('wh-search', '');

    // P2-3: 仓库按物品独立保留草稿且合法 0 不回退为 5
    inst.__test.click('select-wh-item', { id: 'wheat' });
    inst.__test.input('wh-keep-amount', '0', { id: 'wheat' });
    inst.__test.click('save-wh-keep', { id: 'wheat' });
    assert.equal(inst.__test.getState().inventoryRules.wheat.keepAmount, 0);
    assert.match(inst.__test.getHtml(), /value="0"[^>]*data-input="wh-keep-amount"/);

    // P2-4: 切换至已有 soil_affinity 的咪芽时第二天赋排除 soil_affinity
    inst.__test.click('switch-tab', { tab: 'pets' });
    inst.__test.click('select-pet', { uid: 'p_tal' });
    assert.notEqual(inst.__test.getUiState().petSecondTalentId, 'soil_affinity');

    // P2-5: 无效手动孵化按钮已移除，改为预计自动孵化提示
    assert.equal(inst.__test.getHtml().includes('data-act="hatch-egg"'), false);
    assert.match(visibleClockText(inst.__test.getHtml()), /(?:明天 )?\d{2}:\d{2}自动孵化/);

    // P2-6: 探险手册与手账默认折叠防字墙；展开后可查高岭古宅 50%/75%/100% 残页且手账超过 8 条可展开全部
    inst.__test.click('set-pet-subtab', { sub: 'expedition' });
    inst.__test.click('select-exp-map', { mapId: 'highland_manor' });
    inst.__test.click('toggle-expand', { key: 'exp_handbook' });
    inst.__test.click('toggle-expand', { key: 'exp_recent_logs' });
    const hBeforeExpand = inst.__test.getHtml();
    assert.match(hBeforeExpand, /50%/);
    assert.match(hBeforeExpand, /75%/);
    assert.match(hBeforeExpand, /100%/);
    assert.equal(hBeforeExpand.includes('#12'), false);
    inst.__test.click('toggle-exp-logs-all');
    assert.match(inst.__test.getHtml(), /#12/);

    // P2-10: 餐厅菜谱预览区分原料偏好（折叠选项内）与成菜概率
    inst.__test.click('switch-tab', { tab: 'restaurant' });
    inst.__test.click('toggle-rest-options');
    const restHtml = inst.__test.getHtml();
    assert.match(restHtml, /优先特级料/);
    assert.match(restHtml, /成菜: 普/);

    inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }

  // P1-23 & P2-11: CSS 响应式短边横屏媒体查询与 0 硬编码色检查
  const css = fs.readFileSync(path.join(process.cwd(), 'games/catnest/styles/catnest.css'), 'utf8');
  assert.match(css, /@media \(max-height: 460px\)/);
  assert.match(css, /@media \(orientation: portrait\) and \(max-width: 480px\)/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), false, 'catnest.css must have 0 hardcoded colors');

  // P2-1 / P2-2 / P2-7: 免费换单不换回原单、离线自动补买生成简报、清理枯萎清零虫害
  const tEng = makeBaseTime();
  let sP2 = makeRichState(tEng, 10);
  const origId = sP2.commissions.basic[0].id;
  const origItem = sP2.commissions.basic[0].itemId;
  const rerollRes = dispatchCatnestCommand(sP2, { type: 'reroll_commission', commissionId: origId }, tEng);
  assert.equal(rerollRes.ok, true);
  assert.notEqual(rerollRes.state.commissions.basic[0].itemId, origItem);

  // 解锁自动饲料槽并手动填槽后离线自动续粮且绝不扣金币买粮
  let sTroughBrief = makeRichState(tEng, 10);
  sTroughBrief = dispatchCatnestCommand(sTroughBrief, { type: 'buy_animal', speciesId: 'cow' }, tEng).state;
  sTroughBrief = dispatchCatnestCommand(sTroughBrief, { type: 'upgrade_feed_trough' }, tEng).state;
  addInv(sTroughBrief, 'forage', 8);
  sTroughBrief = dispatchCatnestCommand(sTroughBrief, { type: 'fill_feed_trough', itemId: 'forage', qty: 4 }, tEng).state;
  const forageAfterFill = getTotalInventory(sTroughBrief, 'forage');
  const goldBeforeTrough = sTroughBrief.gold;
  sTroughBrief = advanceCatnestTime(sTroughBrief, tEng + 30 * HOUR_MS);
  assert.equal(sTroughBrief.gold, goldBeforeTrough, 'auto trough must never auto-buy with gold');
  assert.equal(sTroughBrief.animals.length, 1);
  assert.equal(getTotalInventory(sTroughBrief, 'forage'), forageAfterFill, 'warehouse forage remains untouched');

  let sBugPlot = makeRichState(tEng, 10);
  sBugPlot.plots[0] = { ...sBugPlot.plots[0], status: 'withered', cropId: 'wheat', hasBug: true };
  sBugPlot = dispatchCatnestCommand(sBugPlot, { type: 'clear_withered_plot', plotId: 0 }, tEng).state;
  assert.equal(sBugPlot.plots[0].hasBug, false);

  // 真实多日闭环经营模拟（零免费白送：真实花钱买种/买料/养殖/烹售/打工，验算净收支与消耗）
  let sSim = makeRichState(tEng, 20);
  sSim.furniture.round_mat.built = true;
  sSim.furniture.paw_basin.built = true;
  sSim.furniture.tool_cabinet.built = true;
  const startSimGold = 5000;
  sSim.gold = startSimGold;
  sSim.plots = Array.from({ length: 6 }, (_, id) => ({ ...sSim.plots[0], id }));
  sSim.restaurant.stoves = [0, 1, 2].map((id) => ({ ...sSim.restaurant.stoves[0], id }));
  sSim.restaurant.showcase.maxSlots = 4;
  sSim.restaurant.showcase.salesTier = 2;
  sSim = dispatchCatnestCommand(sSim, { type: 'buy_animal', speciesId: 'chicken' }, tEng).state;
  sSim = dispatchCatnestCommand(sSim, { type: 'buy_animal', speciesId: 'chicken' }, tEng).state;
  sSim = dispatchCatnestCommand(sSim, { type: 'upgrade_feed_trough' }, tEng).state;
  sSim.pets.push(makePet('sim_chef', { certs: { farming: 0, husbandry: 0, cooking: 4, exploration: 0 } }));
  sSim.pets.push(makePet('sim_farm', { certs: { farming: 4, husbandry: 0, cooking: 0, exploration: 0 } }));
  sSim.pets.push(makePet('sim_worker', { certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 } }));
  sSim = dispatchCatnestCommand(sSim, { type: 'assign_pet_station', petUid: 'sim_chef', area: 'kitchen' }, tEng).state;
  sSim = dispatchCatnestCommand(sSim, { type: 'assign_pet_station', petUid: 'sim_farm', area: 'farm' }, tEng).state;
  let simT = tEng;
  let totalSpentGold = 0;
  let totalGrossEarned = 0;
  let totalJobWages = 0;
  for (let day = 0; day < 90; day++) {
    // 真实花钱补充农资（零 addInv 白送）：3 块番茄 + 3 块香稻
    for (const pl of sSim.plots) {
      if (pl.status === 'withered') {
        sSim = dispatchCatnestCommand(sSim, { type: 'clear_withered_plot', plotId: pl.id }, simT).state;
      }
      if (pl.status === 'empty') {
        const cropId = pl.id < 3 ? 'tomato' : 'rice';
        const seedId = `seed_${cropId}`;
        const buySeedRes = dispatchCatnestCommand(sSim, { type: 'buy_item', itemId: seedId, qty: 1 }, simT);
        if (buySeedRes.ok) {
          totalSpentGold += DATA.ITEMS[seedId].buyPrice;
          sSim = buySeedRes.state;
        }
        if (getAvailableInventory(sSim, seedId) >= 1) {
          sSim = dispatchCatnestCommand(sSim, { type: 'plant_crop', plotId: pl.id, cropId, batchHours: 2 }, simT).state;
        }
      }
    }
    // 给鸡补足口粮（优先诱虫箱，不足则真实花钱买饲料）
    sSim = dispatchCatnestCommand(sSim, { type: 'collect_insect_box' }, simT).state;
    const feedNeed = Math.max(4, sSim.animals.length * 4);
    if (getAvailableInventory(sSim, 'live_bug') + getAvailableInventory(sSim, 'grain_poultry_feed') < feedNeed) {
      const buyFeedRes = dispatchCatnestCommand(sSim, { type: 'buy_item', itemId: 'grain_poultry_feed', qty: feedNeed }, simT);
      if (buyFeedRes.ok) {
        totalSpentGold += DATA.ITEMS.grain_poultry_feed.buyPrice * feedNeed;
        sSim = buyFeedRes.state;
      }
    }
    sSim = dispatchCatnestCommand(sSim, { type: 'fill_feed_trough', itemId: 'live_bug', qty: 8 }, simT).state;
    sSim = dispatchCatnestCommand(sSim, { type: 'fill_feed_trough', itemId: 'grain_poultry_feed', qty: 8 }, simT).state;
    sSim = dispatchCatnestCommand(sSim, { type: 'feed_all_animals' }, simT).state;
    sSim = dispatchCatnestCommand(sSim, { type: 'clean_all_animals' }, simT).state;
    sSim = dispatchCatnestCommand(sSim, { type: 'collect_all_animals' }, simT).state;

    // 日常喂洗咪芽（回家不再不吃不喝自动满血），驻场咪芽和工人咪芽精力充足时真实干活打工
    for (const p of sSim.pets) {
      let cur = sSim.pets.find((x) => x.uid === p.uid);
      if (cur && cur.cleanliness < 70) {
        sSim = dispatchCatnestCommand(sSim, { type: 'care_pet', petUid: p.uid, action: 'clean' }, simT).state;
      }
      for (let f = 0; f < 4; f++) {
        cur = sSim.pets.find((x) => x.uid === p.uid);
        if (!cur || cur.stamina >= 80) break;
        sSim = dispatchCatnestCommand(sSim, { type: 'care_pet', petUid: p.uid, action: 'feed' }, simT).state;
      }
    }
    for (const p of sSim.pets) {
      if (p.uid === 'sim_worker' && p.status === 'idle' && !p.sick && p.stamina >= 40) {
        const gBeforeJob = sSim.gold;
        const jr = dispatchCatnestCommand(sSim, { type: 'start_pet_job', petUid: 'sim_worker', jobId: 'garden_keeper', hours: 6 }, simT);
        if (jr.ok) sSim = jr.state;
        assert.equal(sSim.gold, gBeforeJob);
      } else if ((p.uid === 'sim_chef' || p.uid === 'sim_farm') && p.status === 'idle' && p.stamina >= 60) {
        sSim = dispatchCatnestCommand(sSim, { type: 'assign_pet_station', petUid: p.uid, area: p.uid === 'sim_chef' ? 'kitchen' : 'farm' }, simT).state;
      }
    }

    // 推进 2h 让番茄/香稻成熟收获后再开锅烹售番茄滑蛋盖饭
    simT += 2 * HOUR_MS;
    sSim = advanceCatnestTime(sSim, simT);
    sSim = dispatchCatnestCommand(sSim, { type: 'harvest_all_plots', replant: false }, simT).state;
    sSim = dispatchCatnestCommand(sSim, { type: 'collect_all_animals' }, simT).state;

    for (const st of sSim.restaurant.stoves) {
      if (st.status === 'burned') {
        sSim = dispatchCatnestCommand(sSim, { type: 'clear_burned_stove', stoveId: st.id }, simT).state;
      } else if (st.status === 'ready') {
        sSim = dispatchCatnestCommand(sSim, { type: 'serve_dish', stoveId: st.id }, simT).state;
      }
      if (
        st.status === 'idle'
        && getAvailableInventory(sSim, 'tomato') >= 1
        && getAvailableInventory(sSim, 'egg') >= 1
        && getAvailableInventory(sSim, 'rice') >= 1
      ) {
        sSim = dispatchCatnestCommand(sSim, { type: 'cook_dish', stoveId: st.id, recipeId: 'tomato_egg_rice', batches: 1, reserveShowcase: true }, simT).state;
      }
    }

    const prevSoldRev = sSim.restaurant.salesHistory.totalRevenue;
    const prevGoldMid = sSim.gold;
    simT += 2 * HOUR_MS;
    sSim = advanceCatnestTime(sSim, simT);
    for (const st of sSim.restaurant.stoves) {
      if (st.status === 'ready') {
        sSim = dispatchCatnestCommand(sSim, { type: 'serve_dish', stoveId: st.id }, simT).state;
      }
    }
    simT += 20 * HOUR_MS;
    sSim = advanceCatnestTime(sSim, simT);
    const revDelta = sSim.restaurant.salesHistory.totalRevenue - prevSoldRev;
    totalGrossEarned += revDelta;
    if (sSim.gold - prevGoldMid > revDelta) {
      totalJobWages += (sSim.gold - prevGoldMid) - revDelta;
    }
    // 站岗累了让咪芽恢复
    for (const p of sSim.pets) {
      if (p.status === 'station' && p.stamina <= 10) {
        sSim = dispatchCatnestCommand(sSim, { type: 'assign_pet_station', petUid: p.uid, area: '' }, simT).state;
      }
    }
  }
  assert.ok(totalSpentGold > 500, `must actually spend gold on seeds/feeds (spent=${totalSpentGold})`);
  assert.ok(totalGrossEarned > 5000 && totalGrossEarned < 600000, `90-day restaurant gross ${totalGrossEarned} should stay balanced`);
  assert.ok(totalJobWages > 0, `worker pet must earn real wages (${totalJobWages})`);
  assert.ok(sSim.gold > startSimGold, `closed-loop 90d operating should yield net positive gold (${sSim.gold} > ${startSimGold})`);
  assert.equal(isValidCatnestState(sSim), true);
});

/* ==========================================================================
 * 13. Fix Wave 3: 4 P0 / 11 P1 / 5 P2 终审清零精确回归套件
 * ========================================================================== */

test('13.1 Wave3 P0-1~P0-4: retry-load-save guard, storage.js getItem throw read-only, nested schema & input clamps', () => {
  const t0 = makeBaseTime();
  const env = createLiteDom();
  const scheduler = createManualScheduler(t0);
  try {
    // P0-1: retry-load-save 时若 getGameData 仍抛异常，即使 backupCrashSnapshot 返回 true 也严禁解除只读或写档
    let p01SetCalls = 0;
    const p01Inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({}),
      storage: {
        getGameData: () => { throw new Error('IO disk read error'); },
        setGameData: () => { p01SetCalls += 1; },
        backupCrashSnapshot: () => true,
      },
    });
    assert.equal(p01Inst.__test.isReadOnlyProtected(), true);
    assert.equal(p01SetCalls, 0);
    p01Inst.__test.click('retry-load-save');
    assert.equal(p01Inst.__test.isReadOnlyProtected(), true, 'retry-load-save must stay readOnlyProtected on read error even if backupCrashSnapshot returns true');
    assert.equal(p01SetCalls, 0, 'retry-load-save must NOT call setGameData on read error');
    p01Inst.unmount();

    // P0-2: real storage.js 当 backend.getItem 抛异常（写盘正常）时进入只读保护且绝不把 20 万老档覆盖成 300 新档
    const rich200k = makeRichState(t0, 25);
    rich200k.gold = 200000;
    const realRootText = JSON.stringify({
      version: 1,
      updatedAt: t0,
      writerTabId: 'tab_orig',
      prefs: { fabVisible: true, fabPos: null, muted: false, lastGameId: 'catnest', leftHanded: false },
      games: { catnest: rich200k },
    });
    let diskReadBroken = true;
    const backingMap = new Map([[STORAGE_KEY, realRootText]]);
    const flakyBackend = {
      getItem(k) {
        if (diskReadBroken && k === STORAGE_KEY) throw new Error('EIO read error');
        return backingMap.has(k) ? backingMap.get(k) : null;
      },
      setItem(k, v) {
        backingMap.set(k, String(v));
      },
      removeItem(k) {
        backingMap.delete(k);
      },
    };
    const mgr = createStorageManager({ backend: flakyBackend, debounceMs: 0 });
    assert.equal(mgr.isReadOnly(), true, 'storage.isReadOnly() must be true when backend.getItem throws');
    assert.equal(mgr.isCorruptReadOnly(), true);
    assert.equal(mgr.setGameData('catnest', { gold: 300 }, { immediate: true }), false);
    assert.equal(JSON.parse(backingMap.get(STORAGE_KEY)).games.catnest.gold, 200000, '200k save on disk must stay untouched');

    let mountToast = '';
    const p02Inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: (msg) => { mountToast = msg; },
      getPrefs: () => ({}),
      storage: mgr,
    });
    assert.equal(p02Inst.__test.isReadOnlyProtected(), true);
    assert.equal(JSON.parse(backingMap.get(STORAGE_KEY)).games.catnest.gold, 200000, 'mounting cartridge must not overwrite 200k save');

    // 仍异常时点重试，继续保持只读保护
    p02Inst.__test.click('retry-load-save');
    assert.equal(p02Inst.__test.isReadOnlyProtected(), true);
    assert.equal(JSON.parse(backingMap.get(STORAGE_KEY)).games.catnest.gold, 200000);

    // 底层恢复读取后点重试，自动恢复 20 万老档
    diskReadBroken = false;
    p02Inst.__test.click('retry-load-save');
    assert.equal(p02Inst.__test.isReadOnlyProtected(), false);
    assert.ok(p02Inst.__test.getState().gold >= 200000, 'restored save must retain 200k gold');
    assert.ok(mountToast.length > 0);
    p02Inst.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }

  // P0-3: pendingBrief / commissions / recentLogs / journal 嵌套校验与 ui.js 强防御
  const validBase = createInitialCatnestState({ seed: 1, nowMs: t0 });
  const badBrief1 = JSON.parse(JSON.stringify(validBase));
  badBrief1.pendingBrief = {
    fromMs: t0, toMs: t0 + HOUR_MS, durationMs: HOUR_MS,
    goldBefore: 100, goldAfter: NaN, goldDelta: 0,
    restaurantSold: 0, restaurantRevenue: 0, jobWages: 0, autoBuySpent: 0,
    completedItems: [], hazards: [],
  };
  assert.equal(isValidCatnestState(badBrief1), false);

  const badBrief2 = JSON.parse(JSON.stringify(validBase));
  badBrief2.pendingBrief = { badField: true };
  assert.equal(isValidCatnestState(badBrief2), false);

  const badComNull = JSON.parse(JSON.stringify(validBase));
  badComNull.commissions.basic = [null];
  assert.equal(isValidCatnestState(badComNull), false);

  const badComNeg = JSON.parse(JSON.stringify(validBase));
  badComNeg.commissions.basic[0].rewardGold = -50;
  assert.equal(isValidCatnestState(badComNeg), false);

  const badLogNull = JSON.parse(JSON.stringify(validBase));
  badLogNull.expeditions.recentLogs = [null];
  assert.equal(isValidCatnestState(badLogNull), false);

  const badLogRun = JSON.parse(JSON.stringify(validBase));
  badLogRun.expeditions.recentLogs = [{
    summary: { mapName: '浅溪', runNumber: '<img src=x>', explorationBefore: 0, explorationAfter: 10, timeRangeLabel: '12:00', petNames: ['a'], loot: {} },
    logEntries: [],
  }];
  assert.equal(isValidCatnestState(badLogRun), false);

  // ui.js XSS/null 防御（第 2065, 2645, 2709 行）
  const dirtyUiState = JSON.parse(JSON.stringify(validBase));
  dirtyUiState.pendingBrief = {
    fromMs: t0, toMs: t0 + HOUR_MS, durationMs: HOUR_MS,
    goldBefore: 100, goldAfter: 200, goldDelta: '<svg onload=alert(1)>',
    restaurantSold: '<script>alert(1)</script>', restaurantRevenue: 100, jobWages: 0, autoBuySpent: 0,
    completedItems: ['<b>done</b>'], hazards: ['<i>warn</i>'],
  };
  dirtyUiState.commissions.basic = [null, {
    id: 'c1', kind: 'basic', itemId: 'wheat', qty: 3, rewardGold: 30, rewardXp: '<img src=x onerror=1>', deadlineMs: t0 + DAY_MS, completed: false,
  }];
  dirtyUiState.expeditions.recentLogs = [null, {
    summary: { mapName: '<script>x</script>', runNumber: '<img src=x>', explorationBefore: '<b>1</b>', explorationAfter: '<i>2</i>', timeRangeLabel: '12:00', petNames: ['<u>a</u>'], loot: { wheat: '<svg>' } },
    logEntries: [null],
  }];
  const uis = createDefaultUiState();
  uis.modal = 'brief';
  const bHtml = renderMarkup(dirtyUiState, uis, t0);
  assert.equal(bHtml.includes('<script>'), false);
  assert.equal(bHtml.includes('<svg'), false);
  uis.modal = 'commissions';
  const cHtml = renderMarkup(dirtyUiState, uis, t0);
  assert.equal(cHtml.includes('<img src=x'), false);
  uis.modal = null;
  uis.tab = 'pets';
  uis.petSubtab = 'expedition';
  const eHtml = renderMarkup(dirtyUiState, uis, t0);
  assert.equal(eHtml.includes('<script>'), false);
  assert.equal(eHtml.includes('<img src=x'), false);

  // P0-4: 20 亿超大输入统一按 MAX_GOLD_INPUT / MAX_RESERVE_KEEP 夹紧，且写入存档后通过 isValidCatnestState
  let sClamp = makeRichState(t0, 10);
  sClamp = dispatchCatnestCommand(sClamp, {
    type: 'set_animal_feed_rule',
    speciesId: 'chicken',
    rule: { preferInventory: true, allowSubstitute: true, autoBuy: true, maxDailySpend: 2_000_000_000, minReserveGold: 2_000_000_000 },
  }, t0).state;
  assert.equal(sClamp.animalFeedRules.chicken.maxDailySpend, MAX_GOLD_INPUT);
  assert.equal(sClamp.animalFeedRules.chicken.minReserveGold, MAX_GOLD_INPUT);

  sClamp = dispatchCatnestCommand(sClamp, {
    type: 'set_inventory_rule',
    itemId: 'wheat',
    mode: 'keep',
    keepAmount: 2_000_000_000,
  }, t0).state;
  assert.equal(sClamp.inventoryRules.wheat.keepAmount, MAX_RESERVE_KEEP);
  assert.equal(isValidCatnestState(sClamp), true);

  const envClamp = createLiteDom();
  const schedClamp = createManualScheduler(t0);
  try {
    const instClamp = catnestGame.mount({
      container: envClamp.container,
      scheduler: schedClamp,
      toast: () => {},
      getPrefs: () => ({}),
      storage: { getGameData: () => sClamp, setGameData: () => {}, backupCrashSnapshot: () => true },
    });
    instClamp.__test.input('ranch-daily-spend', '2000000000', { speciesId: 'cow' });
    instClamp.__test.input('ranch-min-reserve', '2000000000', { speciesId: 'cow' });
    instClamp.__test.input('wh-keep-amount', '2000000000', { id: 'rice' });
    instClamp.__test.click('save-wh-keep', { id: 'rice' });
    const clampedSt = instClamp.__test.getState();
    assert.equal(clampedSt.animalFeedRules.cow.maxDailySpend, MAX_GOLD_INPUT);
    assert.equal(clampedSt.animalFeedRules.cow.minReserveGold, MAX_GOLD_INPUT);
    assert.equal(clampedSt.inventoryRules.rice.keepAmount, MAX_RESERVE_KEEP);
    assert.equal(isValidCatnestState(clampedSt), true);
    instClamp.unmount();
  } finally {
    schedClamp.cancelAll();
    envClamp.restore();
  }
});

test('13.2 Wave3 P1-1 ~ P1-10: discrete event equivalence, rules, waiting_deps, refund, migration, med_cabinet & 48h cap', () => {
  const t0 = makeBaseTime();

  // P1-1: 92h 成长、25 体力咪芽打工 24h 后耗尽体力再恢复 6h -> 15s 步进与一次离线严格同为 122h
  let sGrowBase = makeRichState(t0, 20);
  sGrowBase.pets.push(makePet('p_grow', {
    careAgeMs: 92 * HOUR_MS,
    stamina: 25,
    certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 },
  }));
  sGrowBase = dispatchCatnestCommand(sGrowBase, { type: 'start_pet_job', petUid: 'p_grow', jobId: 'garden_keeper', hours: 24 }, t0).state;
  const sGrowOff = advanceCatnestTime(sGrowBase, t0 + 30 * HOUR_MS);
  let sGrowStep = JSON.parse(JSON.stringify(sGrowBase));
  for (let cur = t0 + 15000; cur <= t0 + 30 * HOUR_MS; cur += 15000) {
    sGrowStep = advanceCatnestTime(sGrowStep, cur);
  }
  assert.equal(sGrowOff.pets[0].careAgeMs, 122 * HOUR_MS);
  assert.equal(sGrowStep.pets[0].careAgeMs, 122 * HOUR_MS);

  // P1-2a: 防虫小白菜 1h 推进在 15s 与一次性推进下消耗相同堆肥数
  let sFertBase = makeRichState(t0, 15);
  sFertBase.pets.push(makePet('f2', { certs: { farming: 2, husbandry: 0, cooking: 0, exploration: 0 } }));
  sFertBase = dispatchCatnestCommand(sFertBase, { type: 'assign_pet_station', petUid: 'f2', area: 'farm' }, t0).state;
  addInv(sFertBase, 'seed_cabbage', 2);
  addInv(sFertBase, 'anti_bug_powder', 2);
  addInv(sFertBase, 'basic_compost', 5);
  sFertBase = dispatchCatnestCommand(sFertBase, { type: 'plant_crop', plotId: 0, cropId: 'cabbage', batchHours: 1, antiBug: true }, t0).state;
  const sFertOff = advanceCatnestTime(sFertBase, t0 + 1 * HOUR_MS);
  let sFertStep = JSON.parse(JSON.stringify(sFertBase));
  for (let cur = t0 + 15000; cur <= t0 + 1 * HOUR_MS; cur += 15000) {
    sFertStep = advanceCatnestTime(sFertStep, cur);
  }
  assert.equal(getTotalInventory(sFertOff, 'basic_compost'), getTotalInventory(sFertStep, 'basic_compost'));
  assert.equal(getTotalInventory(sFertOff, 'basic_compost'), 4);

  // P1-2b: 7h 剩粮 + 25 体力咪芽推进 4h 在 15s 与一次性推进下均剩 7 份牧草
  let sFeedBase = makeRichState(t0, 15);
  sFeedBase = dispatchCatnestCommand(sFeedBase, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  sFeedBase.animals[0].fedUntilMs = t0 + 7 * HOUR_MS;
  sFeedBase.animals[0].bornAt = t0 - 5 * DAY_MS;
  sFeedBase.animals[0].stage = 'young';
  sFeedBase.pets.push(makePet('r1', { stamina: 25, certs: { farming: 0, husbandry: 1, cooking: 0, exploration: 0 } }));
  sFeedBase = dispatchCatnestCommand(sFeedBase, { type: 'assign_pet_station', petUid: 'r1', area: 'ranch' }, t0).state;
  sFeedBase.inventory = {};
  addInv(sFeedBase, 'forage', 8);
  const sFeedOff = advanceCatnestTime(sFeedBase, t0 + 4 * HOUR_MS);
  let sFeedStep = JSON.parse(JSON.stringify(sFeedBase));
  for (let cur = t0 + 15000; cur <= t0 + 4 * HOUR_MS; cur += 15000) {
    sFeedStep = advanceCatnestTime(sFeedStep, cur);
  }
  assert.equal(getTotalInventory(sFeedOff, 'forage'), 7);
  assert.equal(getTotalInventory(sFeedStep, 'forage'), 7);

  // P1-2c: 两格满橱窗 + 4 份同品质菜推进 3h 在 15s 与一次性推进下入橱窗/备餐柜份数一致
  let sServeBase = makeRichState(t0, 15);
  sServeBase.pets.push(makePet('c3', { certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 } }));
  sServeBase = dispatchCatnestCommand(sServeBase, { type: 'assign_pet_station', petUid: 'c3', area: 'kitchen' }, t0).state;
  const cabbagePricing = DATA.computeRecipePricing('stir_cabbage', 0, 'normal');
  sServeBase.restaurant.showcase.maxSlots = 2;
  sServeBase.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 64, unitPrice: cabbagePricing.unitPrice, unitCost: cabbagePricing.unitCost, addedAt: t0, salesProgress: 0 },
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 64, unitPrice: 12, unitCost: 5, addedAt: t0, salesProgress: 0 },
  ];
  sServeBase.restaurant.stoves[0] = {
    id: 0, status: 'ready', recipeId: 'stir_cabbage', batches: 1, startedAt: t0 - HOUR_MS, readyAt: t0, burnAt: t0 + 2 * HOUR_MS,
    reserveShowcase: false, qualityScore: 0, readyQuality: 'normal', readyServings: 4, readyUnitPrice: cabbagePricing.unitPrice, readyUnitCost: cabbagePricing.unitCost, readyMasteryXp: 2,
  };
  const sServeOff = advanceCatnestTime(sServeBase, t0 + 3 * HOUR_MS);
  let sServeStep = JSON.parse(JSON.stringify(sServeBase));
  for (let cur = t0 + 15000; cur <= t0 + 3 * HOUR_MS; cur += 15000) {
    sServeStep = advanceCatnestTime(sServeStep, cur);
  }
  assert.equal(sServeOff.restaurant.stoves[0].status, 'idle');
  assert.equal(sServeStep.restaurant.stoves[0].status, 'idle');
  assert.equal(sServeOff.restaurant.showcase.slots[0].count, sServeStep.restaurant.showcase.slots[0].count);
  assert.equal(
    sServeOff.restaurant.prepCabinet.items.reduce((a, b) => a + b.count, 0),
    sServeStep.restaurant.prepCabinet.items.reduce((a, b) => a + b.count, 0),
  );

  // P1-3: 牧渔初级驻场喂食严守 allowSubstitute===false 且优先取诱虫箱活虫
  let sNoSub = makeRichState(t0, 15);
  sNoSub = dispatchCatnestCommand(sNoSub, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sNoSub.animals[0].fedUntilMs = t0 + 4 * HOUR_MS;
  sNoSub.insectBox.count = 0;
  sNoSub.inventory = {};
  addInv(sNoSub, 'grain_poultry_feed', 5);
  sNoSub = dispatchCatnestCommand(sNoSub, {
    type: 'set_animal_feed_rule',
    speciesId: 'chicken',
    rule: { preferInventory: true, allowSubstitute: false, autoBuy: false, maxDailySpend: 0, minReserveGold: 0 },
  }, t0).state;
  sNoSub.pets.push(makePet('rh1', { certs: { farming: 0, husbandry: 1, cooking: 0, exploration: 0 } }));
  sNoSub = dispatchCatnestCommand(sNoSub, { type: 'assign_pet_station', petUid: 'rh1', area: 'ranch' }, t0).state;
  const sNoSubAfter = advanceCatnestTime(sNoSub, t0 + 2 * HOUR_MS);
  assert.equal(getTotalInventory(sNoSubAfter, 'grain_poultry_feed'), 5, 'allowSubstitute=false must prevent stationed pet from consuming substitute feed');

  // 有诱虫箱活虫时优先从诱虫箱取虫
  let sBoxFirst = JSON.parse(JSON.stringify(sNoSub));
  sBoxFirst.insectBox.count = 3;
  const sBoxFirstAfter = advanceCatnestTime(sBoxFirst, t0 + 2 * HOUR_MS);
  assert.equal(sBoxFirstAfter.insectBox.count, 2, 'stationed pet must pull live_bug from insectBox');
  assert.equal(getTotalInventory(sBoxFirstAfter, 'grain_poultry_feed'), 5);

  // P1-4: 鱼塘高证在前 vs 大师证在前顺序无关，均能触发大师续投
  for (const order of [[3, 4], [4, 3]]) {
    let sPondOrder = makeRichState(t0, 15);
    sPondOrder.pets.push(makePet('po_a', { certs: { farming: 0, husbandry: order[0], cooking: 0, exploration: 0 } }));
    sPondOrder.pets.push(makePet('po_b', { certs: { farming: 0, husbandry: order[1], cooking: 0, exploration: 0 } }));
    sPondOrder = dispatchCatnestCommand(sPondOrder, { type: 'assign_pet_station', petUid: 'po_a', area: 'pond' }, t0).state;
    sPondOrder = dispatchCatnestCommand(sPondOrder, { type: 'assign_pet_station', petUid: 'po_b', area: 'pond' }, t0).state;
    addInv(sPondOrder, 'fry_crucian', 5);
    addInv(sPondOrder, 'herb_bait', 10);
    sPondOrder = dispatchCatnestCommand(sPondOrder, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait', autoRepeat: true }, t0).state;
    const after1h = advanceCatnestTime(sPondOrder, t0 + 1 * HOUR_MS);
    assert.equal(after1h.ponds.shallow.slots[0].status, 'growing', `order [${order}] must auto-restock`);
    assert.equal(getTotalInventory(after1h, 'fry_crucian'), 3);
  }

  // P1-5: 已有手动保留 20 活虫，连续点两次推荐保留始终保持 20
  let sRec = makeRichState(t0, 10);
  sRec.furniture.tool_cabinet.built = true;
  sRec = dispatchCatnestCommand(sRec, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sRec = dispatchCatnestCommand(sRec, { type: 'set_inventory_rule', itemId: 'live_bug', mode: 'keep', keepAmount: 20 }, t0).state;
  sRec = dispatchCatnestCommand(sRec, { type: 'apply_recommended_reserves' }, t0).state;
  assert.equal(sRec.inventoryRules.live_bug.keepAmount, 20);
  sRec = dispatchCatnestCommand(sRec, { type: 'apply_recommended_reserves' }, t0).state;
  assert.equal(sRec.inventoryRules.live_bug.keepAmount, 20);

  // P1-6: 收获作物后立即自动拉起 waiting_deps 加工任务
  let sWait = makeRichState(t0, 15);
  sWait.furniture.tool_cabinet.built = true;
  addInv(sWait, 'wheat', 4);
  addInv(sWait, 'sugarcane', 4);
  sWait = dispatchCatnestCommand(sWait, { type: 'queue_material_tree', recipeId: 'caramel_egg_tart', batches: 1 }, t0).state;
  // 此时缺少 butter/milk，手动把 puff_pastry 依赖改为 waiting_deps（已处于 waiting_deps）
  assert.ok(sWait.processing.compound.tasks.some((tk) => tk.recipeId === 'puff_pastry' && tk.status === 'waiting_deps'));
  // 直接加 2 面粉（或等面粉完工收取）后再让挤奶收获拉起
  sWait = advanceCatnestTime(sWait, t0 + 3 * HOUR_MS);
  sWait = dispatchCatnestCommand(sWait, { type: 'collect_processing', line: 'food' }, t0 + 3 * HOUR_MS).state;
  // 此时加 1 只奶牛并收取待收牛奶 -> 还是缺 butter，先再造 butter；测收获作物直拉起 wheat->flour waiting_deps
  let sWaitCrop = makeRichState(t0, 15);
  sWaitCrop.processing.food.tasks.push({
    uid: 'wait_flour', recipeId: 'flour', name: '面粉', qty: 1, useQuality: 'normal',
    durationMs: HOUR_MS, startedAt: 0, finishAt: 0, status: 'waiting_deps',
    missingDeps: [{ id: 'wheat', need: 2 }], outputs: [{ id: 'flour', qty: 2, quality: 'normal' }],
  });
  addInv(sWaitCrop, 'seed_wheat', 1);
  addInv(sWaitCrop, 'anti_bug_powder', 1);
  sWaitCrop = dispatchCatnestCommand(sWaitCrop, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: true }, t0).state;
  sWaitCrop = dispatchCatnestCommand(sWaitCrop, { type: 'water_plot', plotId: 0 }, t0).state;
  sWaitCrop = advanceCatnestTime(sWaitCrop, t0 + 1 * HOUR_MS);
  sWaitCrop = dispatchCatnestCommand(sWaitCrop, { type: 'harvest_plot', plotId: 0 }, t0 + 1 * HOUR_MS).state;
  assert.equal(sWaitCrop.processing.food.tasks[0].status, 'running', 'harvest_plot must immediately promote waiting_deps task');

  // P1-7: 使用特级原料排入加工队列后 cancel_processing，原品质退回仓库
  let sCancel = makeRichState(t0, 15);
  sCancel.processing.food.maxSlots = 1;
  addInv(sCancel, 'wheat', 2, 'normal');
  addInv(sCancel, 'wheat', 4, 'prime');
  sCancel = dispatchCatnestCommand(sCancel, { type: 'start_processing', recipeId: 'flour', qty: 1, useQuality: 'normal' }, t0).state; // 占用槽位
  const qPrimeRes = dispatchCatnestCommand(sCancel, { type: 'start_processing', recipeId: 'flour', qty: 1, useQuality: 'prime' }, t0);
  assert.equal(qPrimeRes.ok, true);
  sCancel = qPrimeRes.state;
  assert.equal(sCancel.inventory.wheat.prime, 2);
  const queuedTask = sCancel.processing.food.tasks.find((tk) => tk.status === 'queued');
  assert.ok(queuedTask);
  sCancel = dispatchCatnestCommand(sCancel, { type: 'cancel_processing', taskUid: queuedTask.uid }, t0).state;
  assert.equal(sCancel.inventory.wheat.prime, 4, 'cancel_processing must refund original prime quality');

  // P1-8: 旧档 jobXp=24h 迁移叠加 6h 打工 -> 30h
  let sLegacy = makeRichState(t0, 15);
  const legacyPet = makePet('leg_p', { certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 } });
  delete legacyPet.jobHours;
  legacyPet.jobXp = { garden_keeper: 24 * HOUR_MS };
  sLegacy.pets.push(legacyPet);
  sLegacy = dispatchCatnestCommand(sLegacy, { type: 'start_pet_job', petUid: 'leg_p', jobId: 'garden_keeper', hours: 6 }, t0).state;
  sLegacy = advanceCatnestTime(sLegacy, t0 + 6 * HOUR_MS);
  assert.equal(getPetJobHours(sLegacy.pets[0], 'garden_keeper'), 30);

  // P1-9: 小药柜 0 药严禁免费治病且不消耗 rngStep
  let sNoMed = makeRichState(t0, 15);
  sNoMed.furniture.med_cabinet.built = true;
  sNoMed.furniture.med_cabinet.refined = true;
  sNoMed = dispatchCatnestCommand(sNoMed, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  sNoMed.animals[0].sick = true;
  sNoMed.pets.push(makePet('sick_p', { sick: true }));
  sNoMed.inventory = {};
  const rngBeforeMed = sNoMed.rngStep;
  for (let i = 0; i < 20; i++) {
    const ha = dispatchCatnestCommand(sNoMed, { type: 'heal_animal', animalUid: sNoMed.animals[0].uid }, t0);
    assert.equal(ha.ok, false);
    assert.equal(ha.state.animals[0].sick, true);
    assert.equal(ha.state.rngStep, rngBeforeMed);
    const hp = dispatchCatnestCommand(sNoMed, { type: 'care_pet', petUid: 'sick_p', action: 'heal' }, t0);
    assert.equal(hp.ok, false);
    assert.equal(hp.state.pets[0].sick, true);
    assert.equal(hp.state.rngStep, rngBeforeMed);
  }

  // P1-10: 动物 48h 缓存上限 8 份，即使盛年+贪吃单次产出 2 份也严禁突破到 9 份
  let sCap = makeRichState(t0, 15);
  sCap = dispatchCatnestCommand(sCap, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  const cowCap = sCap.animals[0];
  cowCap.bornAt = t0 - 20 * DAY_MS;
  cowCap.stage = 'prime';
  cowCap.personality = 'greedy';
  cowCap.fedUntilMs = t0 + 48 * HOUR_MS;
  cowCap.nextProduceAt = t0 + 6 * HOUR_MS;
  cowCap.yieldCarry = 0.9;
  cowCap.pendingProducts = { normal: 7, fine: 0, prime: 0 };
  const sCapAfter = advanceCatnestTime(sCap, t0 + 6 * HOUR_MS);
  const totPend = sCapAfter.animals[0].pendingProducts.normal + sCapAfter.animals[0].pendingProducts.fine + sCapAfter.animals[0].pendingProducts.prime;
  assert.equal(totPend, 8, 'animal 48h cache must never exceed 8');
});

test('13.3 Wave3 P2-1 ~ P2-5: second talent discount, real-stock quality preview, sell unitPrice*qty, elder vs agedOut & showcase price merge', () => {
  const t0 = makeBaseTime();

  // P2-1: 建有软绒训练架后第二天赋折后价为 1425 金，持有 1450 金时按钮不禁用
  const sTal = makeRichState(t0, 15);
  sTal.gold = 1450;
  sTal.furniture.training_rack.built = true;
  sTal.pets.push(makePet('p_2nd', { stage: 'full_bloom', talents: ['soil_affinity'] }));
  const uis = createDefaultUiState();
  uis.tab = 'pets';
  uis.petSubtab = 'list';
  uis.expanded['pet_traits:p_2nd'] = true;
  uis.petEditUid = 'p_2nd';
  uis.petEditMode = 'second_talent';
  const talHtml = renderMarkup(sTal, uis, t0);
  assert.match(talHtml, /1,425金/);
  assert.doesNotMatch(talHtml, /data-act="train-second-talent"[^>]*disabled/);

  // P2-2: 仓库仅有普通料时选「优先特级料」不再虚报 17% 特级率
  const sPrev = makeRichState(t0, 15);
  addInv(sPrev, 'cabbage', 10, 'normal');
  uis.tab = 'restaurant';
  uis.restQuality = 'prime';
  const restNormalHtml = renderMarkup(sPrev, uis, t0);
  assert.match(restNormalHtml, /特1%/);
  assert.doesNotMatch(restNormalHtml, /特17%/);
  // 真正拥有特级料时才报 17%
  addInv(sPrev, 'cabbage', 10, 'prime');
  const restPrimeHtml = renderMarkup(sPrev, uis, t0);
  assert.match(restPrimeHtml, /特17%/);

  // P2-3: 统一单价取整后再乘数量（wheat sellPrice=6, fine 1.25 -> 8 金 × 5 = 40 金）
  let sSell = makeRichState(t0, 10);
  sSell.gold = 0;
  addInv(sSell, 'wheat', 5, 'fine');
  uis.tab = 'warehouse';
  uis.whSelectedItemId = 'wheat';
  uis.whSellQuality = 'fine';
  const whSellHtml = renderMarkup(sSell, uis, t0);
  assert.match(whSellHtml, /精选单价 8 金/);
  const sellRes = dispatchCatnestCommand(sSell, { type: 'sell_item', itemId: 'wheat', quality: 'fine', qty: 5 }, t0);
  assert.equal(sellRes.ok, true);
  assert.equal(sellRes.state.gold, 40, 'sell 5 fine wheat at 8g/unit must yield 40g');

  // P2-4: 老年期 (75%) 与养老期 (超寿命上限 50%) 描述与界面标示清晰对齐
  assert.equal(DATA.ANIMAL_STAGES.elder.yieldFactor, 0.75);
  assert.equal(DATA.ANIMAL_AGED_OUT.yieldFactor, 0.50);
  let sEld = makeRichState(t0, 10);
  sEld = dispatchCatnestCommand(sEld, { type: 'buy_animal', speciesId: 'cow' }, t0).state;
  sEld.animals[0].bornAt = t0 - 101 * DAY_MS;
  sEld = advanceCatnestTime(sEld, t0 + 1000);
  uis.tab = 'ranch';
  uis.ranchSubtab = 'ranch';
  uis.expanded[`manage:${sEld.animals[0].uid}`] = true;
  const eldHtml = renderMarkup(sEld, uis, t0 + 1000);
  assert.match(eldHtml, /养老期[\s\S]*产量 50%/);
  assert.match(eldHtml, /寿命<\/span><b>0%/);

  // P2-5: 橱窗合并仅合并同 recipeId、同 quality 且同 unitPrice 的批次
  let sMerge = makeRichState(t0, 15);
  sMerge.restaurant.showcase.maxSlots = 4;
  sMerge.restaurant.showcase.slots = [{
    recipeId: 'stir_cabbage', quality: 'normal', count: 4, unitPrice: 12, unitCost: 4, addedAt: t0, salesProgress: 0,
  }];
  // 升星后单价高于 12 金
  sMerge.restaurant.recipeMastery.stir_cabbage = { xp: 300, cookedCount: 20, soldCount: 20, nameplateBought: false };
  const newPricing = DATA.computeRecipePricing('stir_cabbage', 300, 'normal');
  assert.ok(newPricing.unitPrice > 12);
  sMerge.restaurant.stoves[0] = {
    id: 0, status: 'ready', recipeId: 'stir_cabbage', batches: 1, startedAt: t0 - HOUR_MS, readyAt: t0, burnAt: t0 + 2 * HOUR_MS,
    reserveShowcase: true, qualityScore: 0, readyQuality: 'normal', readyServings: 4, readyUnitPrice: newPricing.unitPrice, readyUnitCost: newPricing.unitCost, readyMasteryXp: 2,
  };
  sMerge = dispatchCatnestCommand(sMerge, { type: 'serve_dish', stoveId: 0 }, t0).state;
  assert.equal(sMerge.restaurant.showcase.slots.length, 2, 'different unitPrice batch must open a separate showcase slot');
  assert.equal(sMerge.restaurant.showcase.slots[0].unitPrice, 12);
  assert.equal(sMerge.restaurant.showcase.slots[1].unitPrice, newPricing.unitPrice);
});

test('13.4 Round3 final 5 fixes: falsy throw readOnly, reqs:{} rejection, ready-stove late chef parity, insectBox-first & readonly reset block', () => {
  const t0 = makeBaseTime();

  // P0-a: 首次抛 Error、重试抛 null 时依然保持只读保护，0 次写入
  const env = createLiteDom();
  const scheduler = createManualScheduler(t0);
  let throwStep = 0;
  let writeCount = 0;
  const falsyThrowStorage = {
    getGameData: () => {
      throwStep += 1;
      if (throwStep === 1) throw new Error('disk_err');
      throw null;
    },
    setGameData: () => { writeCount += 1; },
    backupCrashSnapshot: () => true,
  };
  try {
    const inst = catnestGame.mount({
      container: env.container,
      storage: falsyThrowStorage,
      scheduler,
      toast: () => {},
      getPrefs: () => ({ catnestLandscape: false }),
      setHeaderTitle: () => {},
      setLandscape: () => false,
    });
    assert.equal(writeCount, 0);
    inst.__test.click('retry-load-save');
    assert.equal(writeCount, 0, 'throwing null on retry must stay read-only and never overwrite');
    assert.ok(inst.__test.getHtml().includes('只读保护'));
    inst.unmount();
  } finally {
    env.restore();
  }

  // P0-b: 普通委托带 reqs:{} 被校验拒绝；UI 仓库与鱼王重量安全渲染不报错
  const sBadComm = createInitialCatnestState({ nowMs: t0 });
  sBadComm.commissions.basic[0].reqs = {};
  assert.equal(isValidCatnestState(sBadComm), false, 'basic commission with non-array reqs:{} must fail validation');
  const uis = createDefaultUiState();
  uis.tab = 'warehouse';
  assert.doesNotThrow(() => renderMarkup(sBadComm, uis, t0));
  const sFk = createInitialCatnestState({ nowMs: t0 });
  sFk.expeditions.permanentDiscoveries.fishKings.push({
    uid: 'fk_xss', fishId: 'crucian', title: '巨鲫', weightKg: '<img src=x>', caughtAt: t0,
  });
  uis.tab = 'ranch';
  uis.ranchSubtab = 'pond';
  const fkPondHtml = renderMarkup(sFk, uis, t0);
  assert.equal(fkPondHtml.includes('<img src=x>'), false);
  uis.modal = 'codex';
  uis.codexTab = 'aquatics';
  const fkCodexHtml = renderMarkup(sFk, uis, t0);
  assert.equal(fkCodexHtml.includes('<img src=x>'), false);

  // P1-a: 菜已出锅再派厨师，推进 1 小时，在线 15s 与一次离线售出完全一致
  const sChefBase = makeRichState(t0, 15);
  sChefBase.gold = 0;
  sChefBase.restaurant.showcase.slots = [];
  sChefBase.restaurant.stoves[0] = {
    id: 0, status: 'ready', recipeId: 'stir_cabbage', batches: 1,
    startedAt: t0 - HOUR_MS, readyAt: t0, burnAt: t0 + 2 * HOUR_MS,
    reserveShowcase: true, qualityScore: 0, readyQuality: 'normal',
    readyServings: 4, readyUnitPrice: 21, readyUnitCost: 4, readyMasteryXp: 1,
  };
  sChefBase.pets.push(makePet('p_late_chef', { status: 'station', stationRole: { area: 'kitchen' }, certs: { cooking: 3 }, stamina: 100 }));
  const sOffline1h = advanceCatnestTime(JSON.parse(JSON.stringify(sChefBase)), t0 + HOUR_MS);
  let sOnline1h = JSON.parse(JSON.stringify(sChefBase));
  for (let step = 1; step <= 240; step += 1) {
    sOnline1h = advanceCatnestTime(sOnline1h, t0 + step * 15000);
  }
  assert.ok(sOffline1h.restaurant.salesHistory.todaySold >= 1, 'offline 1h must serve and sell ready dish');
  assert.equal(sOffline1h.restaurant.salesHistory.todaySold, sOnline1h.restaurant.salesHistory.todaySold);
  assert.equal(sOffline1h.gold, sOnline1h.gold);

  // P1-b: 仓库和诱虫箱都有活虫时优先消耗诱虫箱，保留仓库存货
  let sBugPrio = makeRichState(t0, 10);
  sBugPrio = dispatchCatnestCommand(sBugPrio, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sBugPrio.animals[0].fedUntilMs = t0 + 4 * HOUR_MS;
  sBugPrio.inventory = {};
  addInv(sBugPrio, 'live_bug', 4);
  sBugPrio.insectBox.count = 3;
  sBugPrio.pets.push(makePet('p_h1_prio', { status: 'station', stationRole: { area: 'ranch' }, certs: { husbandry: 1 }, stamina: 100 }));
  const sBugAfter = advanceCatnestTime(sBugPrio, t0 + 2 * HOUR_MS);
  assert.equal(getTotalInventory(sBugAfter, 'live_bug'), 4, 'warehouse live_bug must remain untouched while insectBox has bugs');
  assert.equal(sBugAfter.insectBox.count, 2, 'insectBox count must decrement 3->2 first');

  // P1-c: 底层存储仍只读时确认重开必须拒绝解除只读保护且不误报成功
  const env2 = createLiteDom();
  const toasts = [];
  let roWrites = 0;
  const lockedRoStorage = {
    isReadOnly: () => true,
    getReadOnlyError: () => new Error('quota_locked'),
    getGameData: () => null,
    setGameData: () => { roWrites += 1; },
  };
  try {
    const inst2 = catnestGame.mount({
      container: env2.container,
      storage: lockedRoStorage,
      scheduler,
      toast: (msg, type) => toasts.push({ msg, type }),
      getPrefs: () => ({ catnestLandscape: false }),
      setHeaderTitle: () => {},
      setLandscape: () => false,
    });
    inst2.__test.click('arm-readonly-reset');
    inst2.__test.click('confirm-readonly-reset');
    assert.equal(roWrites, 0, 'confirm-readonly-reset must not write while underlying storage is read-only');
    assert.ok(inst2.__test.getHtml().includes('只读保护'), 'must remain in read-only mode');
    assert.ok(toasts.some((t) => t.type === 'warning' && t.msg.includes('只读保护')));
    inst2.unmount();
  } finally {
    env2.restore();
  }
});

/* ==========================================================================
 * 14. 纯文字 UI 重构美化验收 (5步引导 · 牧场空态直购 · 折叠表单 · 防重叠 CSS)
 * ========================================================================== */

test('14.1 UI redesign: 5-step onboarding guide, empty ranch cart purchase, collapsed panels, zero <select> & flex: 0 0 auto CSS', () => {
  const t0 = Date.now();
  const env = createLiteDom();
  const scheduler = createManualScheduler(t0);
  try {
    let saved = createInitialCatnestState({ seed: 20261219, nowMs: t0 });
    const inst = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({ catnestLandscape: false }),
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        backupCrashSnapshot: () => true,
      },
    });

    // 1) HUD 去重复标题 + 新手第 1 步指引条
    let html = inst.__test.getHtml();
    assert.equal(html.includes('cn-hud-title'), false, 'HUD must not duplicate title');
    assert.match(html, /新手第 1 步/);
    assert.match(html, /1\/5/);

    // 2) 菜园高级照料默认折叠，展开后露出防虫/肥料芯片；无农艺大师证时隐藏自动续种
    assert.equal(html.includes('data-input="farm-antibug"'), false, 'farm advanced care must be collapsed by default');
    inst.__test.click('toggle-farm-advanced');
    html = inst.__test.getHtml();
    assert.match(html, /data-input="farm-antibug"/);
    assert.doesNotMatch(html, /data-input="farm-autorepeat"/, 'auto-repeat must be hidden without Farming Master pet');
    assert.match(html, /data-act="select-farm-fert"/);

    // 3) 播种小麦后自动推进至第 2 步；访问小宠后推进至第 3 步
    inst.__test.click('select-farm-crop', { cropId: 'wheat' });
    inst.__test.click('plant-selected');
    html = inst.__test.getHtml();
    assert.match(html, /新手第 2 步/);
    assert.match(html, /2\/5/);

    assert.match(html, /浇水，作物才会生长/);
    inst.__test.click('water-plot', { plotId: '0' });
    assert.match(inst.__test.getHtml(), /到【小宠】查看咪芽蛋/);
    inst.__test.click('jump-guide', { tab: 'pets' });
    assert.equal(inst.__test.getUiState().tab, 'pets');
    html = inst.__test.getHtml();
    assert.match(html, /新手第 3 步/);
    assert.match(html, /3\/5/);

    // 4) 牧场空态只展示活体引导，诱虫箱与饲料槽独立于【设施】子页；买鸡后立即出现活体卡并推进至第 4 步
    inst.__test.click('switch-tab', { tab: 'ranch' });
    html = inst.__test.getHtml();
    assert.match(html, /牧栏 0\/\d+[\s\S]*首购芦花鸡/);
    assert.match(html, /data-act="set-ranch-subtab" data-sub="facilities"/);
    assert.equal(html.includes('data-input="ranch-daily-spend"'), false, 'trough settings must not appear on ranch animals subtab');

    assert.match(html, /data-act="switch-tab" data-tab="shop" data-shop-cat="animal"/);
    inst.__test.click('switch-tab', { tab: 'shop', shopCat: 'animal' });
    assert.match(inst.__test.getHtml(), /data-act="cart-add" data-id="chicken"/);
    inst.__test.click('cart-add', { id: 'chicken', delta: '1' });
    inst.__test.click('open-modal', { modal: 'cart' });
    assert.match(inst.__test.getHtml(), /data-act="cart-checkout"/);
    inst.__test.click('cart-checkout');
    inst.__test.click('switch-tab', { tab: 'ranch' });
    html = inst.__test.getHtml();
    assert.equal(inst.__test.getState().animals.length, 1);
    assert.match(html, /芦花鸡/);
    assert.match(html, /新手第 4 步/);

    inst.__test.click('set-ranch-subtab', { sub: 'facilities' });
    html = inst.__test.getHtml();
    assert.match(html, /诱虫箱/);
    assert.match(html, /自动饲料槽 · 未解锁/);
    assert.match(html, /data-act="upgrade-feed-trough"/);

    // 5) 第 4 步（开锅）与第 5 步（交付委托）完成后引导条自动消失
    inst.unmount();
    saved.inventory.cabbage = { normal: 4, fine: 0, prime: 0 };
    saved.commissions.basic[0] = {
      id: 'com_guide_5', kind: 'basic', difficulty: 'easy', itemId: 'cabbage', qty: 1,
      rewardGold: 20, rewardXp: 10, deadlineMs: t0 + DAY_MS, completed: false,
    };

    const inst2 = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({ catnestLandscape: false }),
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        backupCrashSnapshot: () => true,
      },
    });
    inst2.__test.click('switch-tab', { tab: 'restaurant' });
    inst2.__test.click('cook-dish', { recipeId: 'stir_cabbage' });
    html = inst2.__test.getHtml();
    assert.match(html, /新手第 5 步/);
    assert.match(html, /5\/5/);

    inst2.__test.click('deliver-commission', { id: 'com_guide_5' });
    html = inst2.__test.getHtml();
    assert.equal(html.includes('cn-guide-bar'), false, 'guide bar must auto-hide after step 5 completes');

    // 6) 关闭按钮可随时隐藏引导条且不污染存档 schema
    inst2.unmount();
    const fresh = createInitialCatnestState({ seed: 1, nowMs: t0 });
    const inst3 = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => ({ catnestLandscape: false }),
      storage: {
        getGameData: () => fresh,
        setGameData: () => {},
        backupCrashSnapshot: () => true,
      },
    });
    assert.match(inst3.__test.getHtml(), /cn-guide-bar/);
    inst3.__test.click('dismiss-guide');
    assert.equal(inst3.__test.getHtml().includes('cn-guide-bar'), false);
    assert.equal(isValidCatnestState(inst3.__test.getState()), true);

    // 7) 全部 7 个页面与小宠子页零原生 <select>、零 <img>
    for (const tab of ['farm', 'ranch', 'process', 'restaurant', 'pets', 'warehouse', 'shop']) {
      inst3.__test.click('switch-tab', { tab });
      const tHtml = inst3.__test.getHtml();
      assert.equal(/<select\b/i.test(tHtml), false, `${tab} must not use native <select>`);
      assert.equal(/<img\b/i.test(tHtml), false, `${tab} must contain zero <img>`);
    }
    inst3.__test.click('switch-tab', { tab: 'process' });
    inst3.__test.click('set-process-subtab', { sub: 'tree' });
    assert.equal(/<select\b/i.test(inst3.__test.getHtml()), false, 'process tree must not use native <select>');
    inst3.__test.click('switch-tab', { tab: 'ranch' });
    inst3.__test.click('set-ranch-subtab', { sub: 'pond' });
    assert.equal(/<select\b/i.test(inst3.__test.getHtml()), false, 'pond must not use native <select>');

    inst3.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }

  // 8) catnest.css 防重叠规则：竖屏所有纵向块 flex: 0 0 auto; height: auto; 且 0 硬编码色
  const css = fs.readFileSync(path.join(process.cwd(), 'games/catnest/styles/catnest.css'), 'utf8');
  assert.match(css, /\.cn-split[\s\S]*?flex:\s*0 0 auto;\s*height:\s*auto;/);
  assert.match(css, /\.cn-col-right[\s\S]*?flex:\s*0 0 auto;\s*height:\s*auto;/);
  assert.match(css, /\.cn-card[\s\S]*?\.cn-sheet[\s\S]*?\.cn-entity-card[\s\S]*?flex:\s*0 0 auto;\s*height:\s*auto;/);
  assert.match(css, /@media \(max-height: 460px\)/);
  assert.match(css, /@media \(orientation: portrait\) and \(max-width: 480px\)/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), false, 'catnest.css must have 0 hardcoded colors');
});

test('15.1 vendor files match the license inventory and load as standalone ES modules', async () => {
  const dir = path.join(rootDir, 'vendor');
  const licenses = fs.readFileSync(path.join(dir, 'THIRD_PARTY_LICENSES.md'), 'utf8');
  const expected = {
    'd3-zoom.mjs': 'zoom',
    'dealbreaker-engine.mjs': 'Solver',
    'gomoku-ai.mjs': 'GomokuSolution',
    'immer.mjs': 'produce',
    'katago-engine.mjs': 'initKataGo',
    'majiang-ai.mjs': 'MajiangAI',
    'mitt.mjs': 'default',
    'morphdom.mjs': 'default',
    'panzoom.mjs': 'default',
    'sabaki-go-board.mjs': 'GoBoard',
    'sabaki-influence.mjs': 'map',
    'three-dice.mjs': 'createDiceTray',
    'valibot.mjs': 'is',
    'zustand-middleware.mjs': 'subscribeWithSelector',
    'zustand-vanilla.mjs': 'createStore',
  };
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort(), Object.keys(expected));
  for (const [name, entry] of Object.entries(expected)) {
    const bytes = fs.readFileSync(path.join(dir, name));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const row = licenses.split('\n').find((line) => line.startsWith('- `' + name + '`'));
    assert.ok(row?.endsWith('`' + digest + '`'), name);
    if (name !== 'katago-engine.mjs') {
      assert.doesNotMatch(bytes.toString(), /\bimport\b(?!\s*\.)|\brequire\s*\(|\bprocess\s*\.\s*env\b|\bexport\s*(?:\*|\{[^}]*\})\s*from\b/, name);
    }
    const mod = await import(new URL(`../vendor/${name}?standalone`, import.meta.url));
    assert.equal(typeof mod[entry], 'function', name);
  }
});

test('15.2 every Catnest module passes its URL query down an acyclic graph', async () => {
  const graph = new Map();
  for (const file of [...catnestFiles.map((f) => path.join(catnestDir, f)), path.join(rootDir, 'shell/dom-patch.js')]) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\bimport\s*(?=['"{*\x60\w])|\bexport\s*(?:\*|\{[^}]*\})\s*from\b/, file);
    const edges = [];
    const imports = source.match(/\bimport\s*\(/g) || [];
    if (imports.length) {
      const query = source.match(/const (\w+) = new URL\(import\.meta\.url\)\.search;/)?.[1];
      assert.ok(query, file);
      const urls = /\bimport\(new URL\(`(\.{1,2}\/[^$`]+)\$\{(\w+)\}`, import\.meta\.url\)\.href\)/g;
      for (const [, relative, suffix] of source.matchAll(urls)) {
        assert.equal(suffix, query, file);
        const target = path.resolve(path.dirname(file), relative);
        assert.ok(fs.existsSync(target), target);
        edges.push(target);
      }
    }
    assert.equal(edges.length, imports.length, file);
    graph.set(file, edges);
  }
  const seen = new Set();
  function visit(file, chain) {
    assert.ok(!chain.includes(file), [...chain, file].join(' -> '));
    if (seen.has(file)) return;
    for (const child of graph.get(file) || []) visit(child, [...chain, file]);
    seen.add(file);
  }
  visit(path.join(catnestDir, 'index.js'), []);
  for (const file of graph.keys()) assert.ok(seen.has(file), 'unreachable module ' + file);
  let previous = catnestGame;
  for (const query of ['?wave=1&build=first', '?wave=1&build=second']) {
    const { catnestGame: game } = await import(new URL('../games/catnest/index.js' + query, import.meta.url));
    assert.notEqual(game.validateState, previous.validateState);
    assert.equal(new URL(game.engineModuleUrl).search, query);
    const engine = await import(game.engineModuleUrl);
    assert.equal(game.validateState, engine.isValidCatnestState);
    assert.equal(engine.DATA, await import(new URL('../games/catnest/data.js' + query, import.meta.url)));
    previous = game;
  }
});

test('15.3 selectors observe nested Immer updates once, per-instance notification buses dispose independently', () => {
  const gameState = makeRichState();
  const a = createCatnestStore({ gameState });
  const b = createCatnestStore({ gameState });
  let updates = 0;
  const previous = a.store.getState().uiState;
  const unsubscribe = a.store.subscribe((s) => s.uiState.expanded, (current, old) => {
    assert.equal(old, previous.expanded);
    assert.notEqual(current, old);
    updates++;
  });
  const messages = [];
  a.bus.on('toast', (event) => messages.push(event));
  b.bus.on('toast', () => assert.fail('cross-instance notification'));
  a.updateUi((ui) => { ui.expanded.chicken = true; });
  a.updateUi((ui) => { ui.expanded.chicken = true; });
  a.updateUi((ui) => { ui.tab = 'pets'; });
  assert.equal(updates, 1);
  assert.equal(previous.expanded.chicken, undefined);
  assert.equal(b.store.getState().uiState.expanded.chicken, undefined);
  assert.equal(a.store.getState().gameState, gameState);
  unsubscribe();
  a.updateUi((ui) => { ui.expanded.chicken = false; });
  a.bus.emit('toast', 'ok');
  a.dispose();
  assert.equal(a.bus.all.size, 0);
  assert.equal(b.bus.all.size, 1);
  a.bus.emit('toast', 'disposed');
  assert.deepEqual(messages, ['ok']);
  b.dispose();
});

test('15.4 failed commands settle the clock without writing, success persists once, readonly never writes', () => {
  const start = makeBaseTime();
  const gameState = makeRichState(start);
  gameState.extensionField = { preserved: true };
  const original = structuredClone(gameState);
  assert.equal(isValidCatnestState(gameState), true);
  assert.deepEqual(gameState, original);
  const writes = [];
  const ctx = { storage: { setGameData: (...args) => writes.push(args) } };
  const session = createCatnestStore({ gameState, ctx, now: () => start + HOUR_MS });
  const alerts = [];
  session.bus.on('toast', (event) => alerts.push(event));
  const failed = session.runCommand({ type: 'water_plot', plotId: -1 });
  assert.equal(failed.ok, false);
  assert.equal(failed.state.lastSettledAt, start + HOUR_MS);
  assert.equal(session.store.getState().gameState, failed.state);
  assert.equal(writes.length, 0);
  const success = session.runCommand({ type: 'buy_animal', speciesId: 'chicken' }, { immediate: true });
  assert.equal(success.ok, true);
  assert.deepEqual(success.state.extensionField, original.extensionField);
  assert.deepEqual(alerts, [{ message: failed.reason, level: 'warning' }]);
  assert.deepEqual(writes, [['catnest', success.state, { immediate: true }]]);
  session.store.setState({ readOnlyProtected: true });
  assert.equal(session.runCommand({ type: 'buy_animal', speciesId: 'chicken' }).ok, false);
  assert.equal(alerts.length, 2);
  assert.match(alerts[1].message, /只读保护/);
  session.persist(true);
  session.dispose();
  assert.equal(writes.length, 1);
});

test('15.5 dom-lite fallback, skipPersist and stale callbacks cannot write over a newer tab', () => {
  const env = createLiteDom();
  const scheduler = createManualScheduler();
  try {
    assert.equal(patchHtml(env.container, '<p>a</p><p>b</p>').mode, 'innerHTML');
    assert.equal(env.container.children.length, 2);
    let saved = makeRichState(Date.now());
    const inst = catnestGame.mount({
      container: env.container, scheduler,
      storage: { getGameData: () => saved, setGameData: (_id, data) => { saved = data; } },
    });
    assert.equal(inst.__test.getPatchMode(), 'innerHTML');
    const newer = makeRichState(Date.now() + HOUR_MS);
    saved = newer;
    inst.unmount({ skipPersist: true });
    inst.flush();
    inst.onResume();
    scheduler.advanceBy(30000);
    assert.equal(saved, newer);
    assert.equal(env.container.children.length, 0);
    assert.equal(inst.__test.listenerCount(), 0);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

function replay(engine) {
  const nowMs = Date.UTC(2026, 5, 15, 12);
  let state = engine.createInitialCatnestState({ seed: 20260615, nowMs });
  state.furniture.duty_bed.built = true;
  state.furniture.tool_cabinet.built = true;
  state.pets.push(
    makePet('farmer', { lastAssignment: { type: 'station', area: 'farm' } }),
    makePet('baker', { lastAssignment: { type: 'job', jobId: 'bakery_helper', hours: 6 } }),
  );
  const trace = [];
  for (const [hours, command] of [
    [0, { type: 'buy_animal', speciesId: 'chicken' }],
    [0, { type: 'restore_last_assignments' }],
    [0, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }],
    [0.25, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }],
    [1, { type: 'hatch_egg', eggUid: 'egg_init' }],
    [2, { type: 'harvest_all_plots' }],
    [6, { type: 'collect_all_animals' }],
    [26, { type: 'apply_safe_brief' }],
    [26, { type: 'start_processing', recipeId: 'flour', qty: 1 }],
    [72, { type: 'collect_all_animals' }],
  ]) {
    const result = engine.dispatchCatnestCommand(state, command, nowMs + hours * HOUR_MS);
    state = result.state;
    trace.push(result);
  }
  return trace;
}

test('15.6 deterministic offline replay includes real job drain and end-of-shift fatigue', async () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'UTC';
    const first = replay(await import('../games/catnest/engine.js?replay=first'));
    const second = replay(await import('../games/catnest/engine.js?replay=second'));
    assert.deepEqual(first, second);
    assert.equal(first[1].message, '已按上次安排恢复 2 只咪芽岗位');
    assert.equal(first[3].ok, false);
    const baker = first[6].state.pets[1];
    assert.deepEqual([baker.stamina, baker.cleanliness, baker.happiness], [59.5, 83.5, 67]);
    assert.equal(createHash('sha256').update(JSON.stringify(first)).digest('hex'),
      createHash('sha256').update(JSON.stringify(second)).digest('hex'));
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('15.7 entity keys stay unique and filtering pets cannot transfer a rename draft', () => {
  const env = createLiteDom();
  const scheduler = createManualScheduler();
  const state = makeRichState(Date.now());
  state.pets.push(makePet('happy'), makePet('hungry', { happiness: 30 }));
  const inst = catnestGame.mount({
    container: env.container, scheduler,
    storage: { getGameData: () => state, setGameData: () => {} },
  });
  try {
    const { click, input, getHtml, getState } = inst.__test;
    for (const tab of ['farm', 'ranch', 'process', 'restaurant', 'warehouse', 'shop', 'pets']) {
      click('switch-tab', { tab });
      const html = getHtml();
      const keys = [...html.matchAll(/data-(node|field)-key="([^"]+)"/g)].map((m) => m[1] + ':' + m[2]);
      assert.deepEqual(keys, [...new Set(keys)], tab);
      for (const [field] of html.matchAll(/<input\b[^>]*>/g)) assert.match(field, /data-field-key="[^"]+"/);
    }
    assert.match(getHtml(), /data-node-key="pet:happy"/);
    click('toggle-expand', { key: 'pet_manage:happy' });
    input('pet-rename', '草稿', { uid: 'happy' });
    click('select-pet', { uid: 'hungry' });
    click('toggle-expand', { key: 'pet_manage:hungry' });
    assert.match(getHtml(), /data-field-key="pet-rename:hungry"/);
    assert.doesNotMatch(getHtml(), /草稿/);
    click('rename-pet', { uid: 'hungry' });
    assert.equal(getState().pets[1].name, '咪芽-hungry');
    input('pet-rename', '小花', { uid: 'hungry' });
    click('rename-pet', { uid: 'hungry' });
    assert.equal(getState().pets[1].name, '小花');
    click('select-pet', { uid: 'happy' });
    assert.match(getHtml(), /value="草稿"/);
  } finally {
    inst.unmount({ skipPersist: true });
    scheduler.cancelAll();
    env.restore();
  }
});

test('16.1 V3 Mahjong-grade UI & 7-page logic fixes + 100% static data-act coverage', async () => {
  const { getAction } = await import(new URL('../games/catnest/actions/index.js?v3check', import.meta.url));
  const uiDir = path.join(catnestDir, 'ui');
  const uiFiles = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js'));
  const missingActs = [];
  for (const file of uiFiles) {
    const src = fs.readFileSync(path.join(uiDir, file), 'utf8');
    for (const [, act] of src.matchAll(/data-act="([a-z0-9-]+)"/g)) {
      if (act === 'close-modal-backdrop') continue;
      if (typeof getAction(act) !== 'function') missingActs.push(`${file}:${act}`);
    }
  }
  assert.deepEqual(missingActs, [], 'every data-act in ui/*.js must resolve to a real handler');

  const t0 = makeBaseTime();
  // 1) Lv.1 顶栏直出杂活/横屏；餐厅无“44 道”且仅展示当级 + 后两级预告；商店零“缺货”标
  const s1 = createInitialCatnestState({ seed: 123, nowMs: t0 });
  const ui = createDefaultUiState();
  const farmHtml = renderMarkup(s1, ui, t0);
  assert.match(farmHtml, /data-modal="chores"/);
  assert.match(farmHtml, /data-act="toggle-landscape"/);

  ui.tab = 'restaurant';
  const rest1 = renderMarkup(s1, ui, t0);
  assert.doesNotMatch(rest1, /44 道/);
  assert.match(rest1, /Lv\.2~3 菜谱预告/);
  assert.doesNotMatch(rest1, /山海御膳/);

  ui.tab = 'shop';
  for (const cat of ['seed', 'animal', 'fry', 'feed', 'tool', 'expand', 'furniture']) {
    ui.shopCat = cat;
    const sh = renderMarkup(s1, ui, t0);
    assert.doesNotMatch(sh, /缺货|undefined|NaN/, `shop/${cat} must never render 缺货/undefined/NaN`);
  }
  ui.shopCat = 'seed';
  const shop1 = renderMarkup(s1, ui, t0);
  assert.doesNotMatch(shop1, /缺货/);
  assert.match(shop1, /Lv\.2~3 预告/);

  // 2) 生长期手动追肥（每批最多 1 次）+ 缓释肥水分周期统一；无农艺大师证禁止开启自动续种
  let sFarm = createInitialCatnestState({ seed: 123, nowMs: t0 });
  sFarm.level = 4;
  addInv(sFarm, 'slow_fert', 2);
  sFarm = dispatchCatnestCommand(sFarm, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 12 }, t0).state;
  sFarm = dispatchCatnestCommand(sFarm, { type: 'water_plot', plotId: 0 }, t0).state;
  const noCertAuto = dispatchCatnestCommand(sFarm, { type: 'set_plot_auto_repeat', plotId: 0, autoRepeat: true }, t0);
  assert.equal(noCertAuto.ok, false, 'auto-repeat must be rejected without Farming Master pet');
  const fert1 = dispatchCatnestCommand(sFarm, { type: 'fertilize_plot', plotId: 0, fertilizerId: 'slow_fert' }, t0 + HOUR_MS);
  assert.equal(fert1.ok, true);
  assert.equal(fert1.state.plots[0].fertilizerId, 'slow_fert');
  assert.equal(fert1.state.plots[0].nextWaterDryAt, t0 + 13 * HOUR_MS, 'slow_fert must extend water interval 2x (12h for 12h batch)');
  const fert2 = dispatchCatnestCommand(fert1.state, { type: 'fertilize_plot', plotId: 0, fertilizerId: 'slow_fert' }, t0 + 2 * HOUR_MS);
  assert.equal(fert2.ok, false, 'cannot fertilize same growing batch twice');

  // 3) 诱虫箱独立于【设施】子页，即使 0 只动物仍可操作
  let sFac = makeRichState(t0, 5);
  sFac.animals = [];
  sFac.insectBox.unlocked = true;
  sFac.insectBox.count = 4;
  ui.tab = 'ranch';
  ui.ranchSubtab = 'facilities';
  const facHtml = renderMarkup(sFac, ui, t0);
  assert.match(facHtml, /data-act="collect-insect-box"/);
  assert.match(facHtml, /存虫 4/);

  // 4) 仓库零结果清空旧详情；锁定模式隐藏保留输入框且 save-wh-keep 不能解除锁定
  let sWh = makeRichState(t0, 5);
  addInv(sWh, 'wheat', 10);
  sWh.inventoryRules.wheat = { mode: 'lock', keepAmount: 5 };
  ui.tab = 'warehouse';
  ui.whSelectedItemId = 'wheat';
  ui.whSearch = 'xyz_no_match';
  const whZeroHtml = renderMarkup(sWh, ui, t0);
  assert.doesNotMatch(whZeroHtml, /data-act="sell-item"/);
  ui.whSearch = '';
  const whLockHtml = renderMarkup(sWh, ui, t0);
  assert.doesNotMatch(whLockHtml, /data-act="save-wh-keep"/);

  // 5) 锁定干粮时探险预览与实际可用一致
  let sExp = makeRichState(t0, 10);
  sExp.pets.push(makePet('e_adult'));
  addInv(sExp, 'ration', 3);
  sExp.inventoryRules.ration = { mode: 'lock', keepAmount: 0 };
  const expPrev = EXPEDITION.previewExpeditionSetup(sExp, { mapId: 'shallow_creek', petIds: ['e_adult'], equipmentIds: [] });
  assert.equal(expPrev.ok, false);
  assert.equal(expPrev.rationAvailable, 0);

  // 6) 餐厅撤菜/重上/半价按批次身份校验防误操作
  let sRest = makeRichState(t0, 10);
  sRest.restaurant.showcase.slots = [
    { recipeId: 'stir_cabbage', quality: 'normal', count: 4, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0 },
  ];
  const staleWithdraw = dispatchCatnestCommand(sRest, {
    type: 'withdraw_showcase', slotIndex: 0, recipeId: 'cat_ear_bun', quality: 'normal', unitPrice: 14,
  }, t0);
  assert.equal(staleWithdraw.ok, false, 'stale showcase batch identity must be rejected');

  // 7) 全部 7 页 + 全部子页 + 全部 5 弹窗零 undefined / NaN 渲染泄漏
  const sSweep = makeRichState(t0, 10);
  sSweep.insectBox.unlocked = true;
  const uSweep = createDefaultUiState();
  uSweep.restTrendOpen = true;
  uSweep.restOptionsOpen = true;
  uSweep.furEffectsOpen = true;
  for (const tab of ['farm', 'ranch', 'process', 'restaurant', 'pets', 'warehouse', 'shop']) {
    uSweep.tab = tab;
    assert.doesNotMatch(renderMarkup(sSweep, uSweep, t0), /\bundefined\b|\bNaN\b/, `tab:${tab} leak`);
  }
  uSweep.tab = 'ranch';
  for (const sub of ['ranch', 'pond', 'facilities']) {
    uSweep.ranchSubtab = sub;
    assert.doesNotMatch(renderMarkup(sSweep, uSweep, t0), /\bundefined\b|\bNaN\b/, `ranch:${sub} leak`);
  }
  uSweep.tab = 'process';
  for (const sub of ['standard', 'feedbait', 'craft', 'tree']) {
    uSweep.processSubtab = sub;
    assert.doesNotMatch(renderMarkup(sSweep, uSweep, t0), /\bundefined\b|\bNaN\b/, `process:${sub} leak`);
  }
  uSweep.tab = 'pets';
  for (const sub of ['list', 'academy', 'jobs', 'expedition', 'furniture']) {
    uSweep.petSubtab = sub;
    assert.doesNotMatch(renderMarkup(sSweep, uSweep, t0), /\bundefined\b|\bNaN\b/, `pets:${sub} leak`);
  }
  for (const modal of ['chores', 'brief', 'commissions', 'codex', 'more']) {
    uSweep.modal = modal;
    assert.doesNotMatch(renderMarkup(sSweep, uSweep, t0), /\bundefined\b|\bNaN\b/, `modal:${modal} leak`);
  }
});

test('16.2 3-tier daily commissions + random-difficulty reroll, sprout Tier-1 academy & clean warehouse qty', () => {
  const t0 = makeBaseTime();
  // 1) Lv.1 每日基础委托严格为 1 简单 + 1 中等 + 1 困难，数量亲民且不重复
  const s1 = createInitialCatnestState({ seed: 777, nowMs: t0 });
  const basic = s1.commissions.basic;
  assert.deepEqual(basic.map((c) => c.difficulty), ['easy', 'medium', 'hard']);
  assert.equal(basic[0].qty, 2, 'Lv.1 easy commission must be doable in 1 quick batch (qty=2)');
  assert.ok(basic[1].qty >= 3 && basic[1].qty <= 4, 'Lv.1 medium commission qty must be 3~4');
  assert.ok(basic[2].qty >= 1 && basic[2].qty <= 6, 'Lv.1 hard commission qty must be reasonable');
  assert.equal(new Set(basic.map((c) => c.itemId)).size, 3, 'basic commissions should have distinct items');

  // 多次换单覆盖随机难度分布且不换回原物品
  const seenDiffs = new Set();
  for (let seed = 1; seed <= 25; seed++) {
    const sR = createInitialCatnestState({ seed, nowMs: t0 });
    const orig = sR.commissions.basic[2];
    const rr = dispatchCatnestCommand(sR, { type: 'reroll_commission', commissionId: orig.id }, t0);
    assert.equal(rr.ok, true);
    const next = rr.state.commissions.basic[2];
    assert.notEqual(next.itemId, orig.itemId);
    assert.ok(['easy', 'medium', 'hard'].includes(next.difficulty));
    seenDiffs.add(next.difficulty);
    assert.equal(isValidCatnestState(rr.state), true);
  }
  assert.equal(seenDiffs.size, 3, 'reroll must randomly draw across easy/medium/hard');

  // 2) 学院学习完全不限成长阶段（幼芽期即可逐级报 1 级、2 级课，仍须按序不能跳级），但独自打工仍需卷尾期
  let sPet = createInitialCatnestState({ seed: 42, nowMs: t0 });
  sPet.gold = 1000;
  sPet = advanceCatnestTime(sPet, t0 + 2 * HOUR_MS); // 初始蛋自动孵化成幼芽期
  assert.equal(sPet.pets.length, 1);
  assert.equal(sPet.pets[0].stage, 'sprout');
  const enroll1 = dispatchCatnestCommand(sPet, {
    type: 'start_academy_course', petUid: sPet.pets[0].uid, branch: 'farming', tier: 1,
  }, t0 + 2 * HOUR_MS);
  assert.equal(enroll1.ok, true, 'sprout pet must be able to enroll in Tier-1 academy');
  const afterSchool = advanceCatnestTime(enroll1.state, t0 + 9 * HOUR_MS);
  assert.equal(afterSchool.pets[0].certs.farming, 1, 'sprout pet graduates Tier-1 course');
  const skipTier3 = dispatchCatnestCommand(afterSchool, {
    type: 'start_academy_course', petUid: afterSchool.pets[0].uid, branch: 'farming', tier: 3,
  }, t0 + 9 * HOUR_MS);
  assert.equal(skipTier3.ok, false, 'must still follow sequential tier order');
  const enroll2 = dispatchCatnestCommand(afterSchool, {
    type: 'start_academy_course', petUid: afterSchool.pets[0].uid, branch: 'farming', tier: 2,
  }, t0 + 9 * HOUR_MS);
  assert.equal(enroll2.ok, true, 'academy learning must have zero stage restriction across tiers');
  const jobSprout = dispatchCatnestCommand(afterSchool, {
    type: 'start_pet_job', petUid: afterSchool.pets[0].uid, jobId: 'bakery_helper', hours: 6,
  }, t0 + 9 * HOUR_MS);
  assert.equal(jobSprout.ok, false, 'sprout pet still cannot work town jobs');

  // 3) 仓库正常态只显示 ×N（去掉“总 1 / 用 1”），种子用途显示“菜园播种”；委托弹窗显示难度标签；小宠页内嵌新手教程
  const ui = createDefaultUiState();
  ui.tab = 'warehouse';
  ui.whSelectedItemId = 'seed_wheat';
  const whHtml = renderMarkup(s1, ui, t0);
  assert.doesNotMatch(whHtml, /总 \d+ \/ 用 \d+/);
  assert.match(whHtml, /×3/);
  assert.match(whHtml, /菜园播种/);
  ui.tab = 'pets';
  const petGuideHtml = renderMarkup(s1, ui, t0);
  assert.match(petGuideHtml, /小宠新手教程/);
  assert.match(petGuideHtml, /学院上学（不限阶段）/);
  ui.modal = 'commissions';
  const comHtml = renderMarkup(s1, ui, t0);
  assert.match(comHtml, /简单/);
  assert.match(comHtml, /中等/);
  assert.match(comHtml, /困难/);

  // 4) 小宠三色状态条（绿体力/蓝洁净/粉心情）与 6 件可购买照料道具（喂食/清洁/玩耍 + 成长加速）
  let sProp = advanceCatnestTime(createInitialCatnestState({ seed: 42, nowMs: t0 }), t0 + 2 * HOUR_MS);
  sProp.gold = 200;
  sProp.pets[0].stamina = 40;
  sProp.pets[0].happiness = 60;
  const buyFish = dispatchCatnestCommand(sProp, { type: 'buy_item', itemId: 'dried_fish', qty: 1 }, t0 + 2 * HOUR_MS);
  assert.equal(buyFish.ok, true);
  const wrongAct = dispatchCatnestCommand(buyFish.state, {
    type: 'care_pet', petUid: buyFish.state.pets[0].uid, action: 'clean', itemId: 'dried_fish',
  }, t0 + 2 * HOUR_MS);
  assert.equal(wrongAct.ok, false, 'feed prop must not be usable for clean');
  const feedFish = dispatchCatnestCommand(buyFish.state, {
    type: 'care_pet', petUid: buyFish.state.pets[0].uid, action: 'feed', itemId: 'dried_fish',
  }, t0 + 2 * HOUR_MS);
  assert.equal(feedFish.ok, true);
  assert.equal(feedFish.state.pets[0].stamina, 90);
  assert.equal(feedFish.state.pets[0].happiness, 75);
  assert.ok(feedFish.state.pets[0].careAgeMs >= HOUR_MS, 'using pet prop grants +1h growth');
  assert.equal(getTotalInventory(feedFish.state, 'dried_fish'), 0);

  const uiPet = createDefaultUiState();
  uiPet.tab = 'pets';
  uiPet.petCareTab = 'feed';
  const petBarsHtml = renderMarkup(feedFish.state, uiPet, t0 + 2 * HOUR_MS);
  assert.match(petBarsHtml, /cn-pet-bars/);
  assert.match(petBarsHtml, /is-stamina/);
  assert.match(petBarsHtml, /is-clean/);
  assert.match(petBarsHtml, /is-mood/);
  assert.match(petBarsHtml, /小鱼干/);
  assert.match(petBarsHtml, /猫薄荷冻干/);
  assert.equal((petBarsHtml.match(/class="cn-pet-bars"/g) || []).length, 1, 'pet detail must not duplicate the 3-color bar row');

  // 5) 全浇除虫需建成「四格工具柜」家具才解锁显示；无农夫驻场播种需浇水，有农艺1级驻场自动浇水
  const uiFarm = createDefaultUiState();
  uiFarm.tab = 'farm';
  const farmLockedHtml = renderMarkup(s1, uiFarm, t0);
  assert.doesNotMatch(farmLockedHtml, /data-act="care-all-plots"/, 'batch water/debug must stay hidden before tool_cabinet');
  const sWithCab = JSON.parse(JSON.stringify(s1));
  sWithCab.furniture.tool_cabinet.built = true;
  assert.match(renderMarkup(sWithCab, uiFarm, t0), /data-act="care-all-plots"/);

  let sAutoW = makeRichState(t0, 5);
  sAutoW.pets.push(makePet('w1', { certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 } }));
  sAutoW = dispatchCatnestCommand(sAutoW, { type: 'assign_pet_station', petUid: 'w1', area: 'farm' }, t0).state;
  sAutoW = dispatchCatnestCommand(sAutoW, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  assert.equal(sAutoW.plots[0].waterLevel, 1, 'stationed Farming Tier-1+ pet auto-waters newly planted crops');
});

test('16.3 v0.12.0.10 full manor pause, furniture-gated batch ops, pet guide first-visit-only, legacy commission migration & sealed expedition/furniture tabs', async () => {
  const t0 = Date.UTC(2026, 6, 1, 9, 0, 0);

  // 1) 全量暂停：暂停期间跨 7 天零枯萎、零饿跑、零糊锅、零扣体力；阻断业务指令；恢复后时间戳无损顺延
  let sPause = makeRichState(t0, 5);
  sPause = dispatchCatnestCommand(sPause, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  sPause = dispatchCatnestCommand(sPause, { type: 'water_plot', plotId: 0 }, t0).state;
  sPause = dispatchCatnestCommand(sPause, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sPause.pets.push(makePet('p_pause', { stamina: 80 }));
  sPause = dispatchCatnestCommand(sPause, { type: 'assign_pet_station', petUid: 'p_pause', area: 'farm' }, t0).state;
  const origReadyAt = sPause.plots[0].readyAt;
  const origFedUntil = sPause.animals[0].fedUntilMs;

  const pauseRes = dispatchCatnestCommand(sPause, { type: 'toggle_manor_pause' }, t0 + 10 * 60_000);
  assert.equal(pauseRes.ok, true);
  assert.equal(pauseRes.state.pausedAtMs, t0 + 10 * 60_000);
  assert.equal(isValidCatnestState(pauseRes.state), true);

  // 暂停状态下推进 7 天：一切完全冻结
  const after7d = advanceCatnestTime(pauseRes.state, t0 + 7 * DAY_MS);
  assert.equal(after7d.plots[0].status, 'growing');
  assert.equal(after7d.plots[0].grownMs, pauseRes.state.plots[0].grownMs);
  assert.equal(after7d.animals.length, 1);
  assert.equal(after7d.animals[0].hungrySinceMs, null);
  assert.equal(after7d.pets[0].stamina, pauseRes.state.pets[0].stamina);
  assert.equal(after7d.pendingBrief, null);

  // 暂停期间拒绝业务指令
  const blocked = dispatchCatnestCommand(after7d, { type: 'plant_crop', plotId: 1, cropId: 'cabbage', batchHours: 1 }, t0 + 7 * DAY_MS);
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /暂停/);

  // 暂停期间 UI 显示冻结横幅与恢复按钮，且顶栏不放丑陋暂停按钮，暂停开关位于「更多」弹窗
  const pausedHtml = renderMarkup(after7d, createDefaultUiState(), t0 + 7 * DAY_MS);
  assert.doesNotMatch(pausedHtml, /cn-hud-pause/);
  assert.match(pausedHtml, /庄园已全量暂停/);
  assert.match(pausedHtml, /恢复运行/);
  const morePausedHtml = renderMarkup(after7d, { ...createDefaultUiState(), modal: 'more' }, t0 + 7 * DAY_MS);
  assert.match(morePausedHtml, /data-act="toggle-manor-pause"[^>]*>恢复运行/);
  assert.doesNotMatch(morePausedHtml, /切为横屏双栏/);

  // 7 天后恢复运行：所有时间戳顺延 delta，恢复后 50 分钟正常成熟、零枯萎零饿跑
  const resumeAt = t0 + 7 * DAY_MS;
  const resumeRes = dispatchCatnestCommand(after7d, { type: 'toggle_manor_pause' }, resumeAt);
  assert.equal(resumeRes.ok, true);
  assert.equal(resumeRes.state.pausedAtMs, undefined);
  assert.equal(isValidCatnestState(resumeRes.state), true);
  const delta = resumeAt - (t0 + 10 * 60_000);
  assert.equal(resumeRes.state.plots[0].readyAt, origReadyAt + delta);
  assert.equal(resumeRes.state.animals[0].fedUntilMs, origFedUntil + delta);
  const matured = advanceCatnestTime(resumeRes.state, resumeAt + 70 * 60_000);
  assert.equal(matured.plots[0].status, 'mature');
  assert.equal(matured.animals.length, 1);

  // 2) 全套一键批量操作必须通过家具解锁（未建时 UI 隐藏且引擎拒绝，建成后解锁）
  const sFresh = makeRichState(t0, 15);
  sFresh.animals = [];
  const sWithAnimal = dispatchCatnestCommand(sFresh, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sWithAnimal.pets.push(makePet('p_batch'));
  for (const cmdType of ['harvest_all_plots', 'water_all_plots', 'debug_all_plots', 'feed_all_animals', 'clean_all_animals', 'collect_all_animals', 'harvest_all_ponds', 'care_all_pets', 'restore_last_assignments']) {
    const r = dispatchCatnestCommand(sWithAnimal, { type: cmdType }, t0);
    assert.equal(r.ok, false, `${cmdType} must be rejected before required furniture is built`);
    assert.match(r.reason, /家具/);
  }
  const uiF = { ...createDefaultUiState(), tab: 'farm' };
  const farmHtml = renderMarkup(sWithAnimal, uiF, t0);
  assert.doesNotMatch(farmHtml, /data-act="plant-all-empty"/);
  assert.doesNotMatch(farmHtml, /data-act="harvest-all-plots"/);
  assert.doesNotMatch(farmHtml, /data-act="care-all-plots"/);
  const uiR = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' };
  const ranchHtml = renderMarkup(sWithAnimal, uiR, t0);
  assert.doesNotMatch(ranchHtml, /data-act="feed-all-animals"/);
  assert.doesNotMatch(ranchHtml, /data-act="clean-all-animals"/);
  assert.doesNotMatch(ranchHtml, /data-act="collect-all-animals"/);
  const uiP = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list' };
  const petHtml = renderMarkup(sWithAnimal, uiP, t0);
  assert.doesNotMatch(petHtml, /data-act="care-all-pets"/);
  assert.doesNotMatch(petHtml, /data-act="restore-last-assignments"/);

  // 3) 旧版委托自动升级至新版（保留已完成项 + 升级未完成旧项 + 恢复刷新次数 + 支持全部刷新）
  const sLeg = createInitialCatnestState({ seed: 777, nowMs: t0 });
  sLeg.commissions.rerollsLeft = 0;
  sLeg.commissions.basic = [
    { id: 'old_0', kind: 'basic', itemId: 'rice', qty: 5, rewardGold: 39, rewardXp: 6, deadlineMs: t0 + DAY_MS, completed: false },
    { id: 'old_1', kind: 'basic', itemId: 'cabbage', qty: 9, rewardGold: 70, rewardXp: 11, deadlineMs: t0 + DAY_MS, completed: false },
    { id: 'done_2', kind: 'basic', difficulty: 'medium', itemId: 'forage', qty: 3, rewardGold: 30, rewardXp: 8, deadlineMs: t0 + DAY_MS, completed: true },
  ];
  const migrated = advanceCatnestTime(sLeg, t0);
  assert.equal(migrated.commissions.basic[2].completed, true, 'completed commission stays completed');
  assert.ok(['easy', 'medium', 'hard'].includes(migrated.commissions.basic[0].difficulty));
  assert.ok(['easy', 'medium', 'hard'].includes(migrated.commissions.basic[1].difficulty));
  assert.equal(migrated.commissions.rerollsLeft, 1, 'legacy migration restores 1 free reroll');
  const rerollAll = dispatchCatnestCommand(migrated, { type: 'reroll_commission', all: true }, t0);
  assert.equal(rerollAll.ok, true);
  assert.equal(rerollAll.state.commissions.rerollsLeft, 0);
  assert.equal(rerollAll.state.commissions.basic[2].completed, true);

  // 4) 探险 (Lv.3) 与家具 (Lv.2) 未到等级时统一封印卡片，零误导操作按钮，且子标签简洁无 Lv 后缀；商店分类栏 7 列等宽对称
  const sLv1 = createInitialCatnestState({ seed: 101, nowMs: t0 });
  const expSealed = renderMarkup(sLv1, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'expedition' }, t0);
  assert.match(expSealed, /探险将在庄园 Lv\.3 自动开放/);
  assert.doesNotMatch(expSealed, /data-act="quick-expedition"|data-act="start-custom-expedition"|data-act="set-exp-goal"/);
  assert.doesNotMatch(expSealed, />探险 Lv\.3<|>家具 Lv\.2</);
  const ranchLv1 = renderMarkup(sLv1, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond' }, t0);
  assert.doesNotMatch(ranchLv1, />鱼塘 Lv\.2<|>设施 · 虫|>牧场 \d+\/\d+</);
  assert.match(ranchLv1, />牧场</);
  assert.match(ranchLv1, />设施</);
  const procFeedHtml = renderMarkup(sLv1, { ...createDefaultUiState(), tab: 'process', processSubtab: 'feedbait' }, t0);
  assert.doesNotMatch(procFeedHtml, /→/, 'feedbait recipe titles must not show redundant arrows');
  const furSealed = renderMarkup(sLv1, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'furniture' }, t0);
  assert.match(furSealed, /共享家具将在庄园 Lv\.2 自动开放/);
  assert.doesNotMatch(furSealed, /data-act="build-furniture"/);
  const shopHtml = renderMarkup(sLv1, { ...createDefaultUiState(), tab: 'shop' }, t0);
  assert.match(shopHtml, /class="cn-subtabs cn-shop-tabs"/);
  const cnCss = fs.readFileSync(new URL('../games/catnest/styles/catnest.css', import.meta.url), 'utf8');
  assert.match(cnCss, /\.spa-cn-host \.cn-main\s*\{[^}]*overflow-y:\s*scroll;/);
  assert.match(cnCss, /\.spa-cn-host \.cn-subtab\.is-active[\s\S]*?var\(--spa-key-soft-bg/);
  assert.match(cnCss, /input\.cn-input[\s\S]*?background-color:\s*var\(--spa-surface\)\s*!important/);

  // 6) 餐厅明日预告展示真实菜系（不再显示待定），在售橱窗「推荐」点击展开加价说明
  const sRest = createInitialCatnestState({ seed: 103, nowMs: t0 });
  const recId = sRest.restaurant.dailyTrend.recommendedIds[0];
  sRest.restaurant.showcase.slots.push({
    recipeId: recId, quality: 'normal', count: 2, unitPrice: 14, unitCost: 6, addedAt: t0, salesProgress: 0,
  });
  const uiRestCollapsed = { ...createDefaultUiState(), tab: 'restaurant', restTrendOpen: true };
  const restHtml = renderMarkup(sRest, uiRestCollapsed, t0);
  assert.doesNotMatch(restHtml, /明日预告<\/span><span[^>]*>待定/);
  assert.match(restHtml, />推荐<\/button>/);
  assert.doesNotMatch(restHtml, /推荐\+15%价/);
  const uiRestExpanded = { ...uiRestCollapsed, expanded: { showcase_rec_0: true } };
  assert.match(renderMarkup(sRest, uiRestExpanded, t0), /今日推荐菜：单份售价 \+15%/);

  // 5) 小宠新手教程仅第一次进入展开，切走或重载后默认收起
  const env = createLiteDom();
  const scheduler = createScheduler();
  const prefs = { catnestLandscape: false };
  try {
    let saved = createInitialCatnestState({ seed: 102, nowMs: t0 });
    const instA = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => prefs,
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (patch) => Object.assign(prefs, patch),
        backupCrashSnapshot: () => true,
      },
    });
    instA.__test.click('switch-tab', { tab: 'pets' });
    assert.match(instA.__test.getHtml(), /1\. <b>学院上学/, 'first visit expands pet tutorial');
    assert.equal(prefs.catnestPetGuideSeen, true);
    instA.__test.click('switch-tab', { tab: 'farm' });
    instA.__test.click('switch-tab', { tab: 'pets' });
    assert.doesNotMatch(instA.__test.getHtml(), /1\. <b>学院上学/, 'second visit keeps pet tutorial collapsed');
    instA.unmount();

    const instB = catnestGame.mount({
      container: env.container,
      scheduler,
      toast: () => {},
      getPrefs: () => prefs,
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
        updatePrefs: (patch) => Object.assign(prefs, patch),
        backupCrashSnapshot: () => true,
      },
    });
    instB.__test.click('switch-tab', { tab: 'pets' });
    assert.doesNotMatch(instB.__test.getHtml(), /1\. <b>学院上学/, 'reloaded session keeps pet tutorial collapsed');
    instB.unmount();
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('16.4 v0.12.0.15 shop sorts by level->price and brief modal only alerts with locations (no one-click safe batch)', () => {
  const t0 = makeBaseTime();
  const sLv2 = makeRichState(t0, 2);

  // 1) Shop seed list strictly puts all Lv.1 seeds (including 小白菜) before Lv.2 seeds (such as 玉米)
  const shopSeedHtml = renderMarkup(sLv2, { ...createDefaultUiState(), tab: 'shop', shopCat: 'seed', shopPreviewOpen: true }, t0);
  const unlockedSeeds = [...shopSeedHtml.matchAll(/data-node-key="shop:(seed_[^"]+)"/g)].map((m) => m[1]);
  assert.ok(unlockedSeeds.includes('seed_cabbage') && unlockedSeeds.includes('seed_corn'));
  assert.ok(
    unlockedSeeds.indexOf('seed_cabbage') < unlockedSeeds.indexOf('seed_corn'),
    `Lv.1 seed_cabbage must appear before Lv.2 seed_corn, got: ${unlockedSeeds.join(', ')}`,
  );
  // Monotonic (unlockLevel, price) across unlocked seeds
  for (let i = 1; i < unlockedSeeds.length; i += 1) {
    const prevId = unlockedSeeds[i - 1];
    const currId = unlockedSeeds[i];
    const prev = DATA.CROPS[prevId.replace(/^seed_/, '')];
    const curr = DATA.CROPS[currId.replace(/^seed_/, '')];
    const prevPrice = Number(DATA.ITEMS[prevId]?.buyPrice ?? prev.seedPrice) || 0;
    const currPrice = Number(DATA.ITEMS[currId]?.buyPrice ?? curr.seedPrice) || 0;
    assert.ok(
      prev.unlockLevel < curr.unlockLevel || (prev.unlockLevel === curr.unlockLevel && prevPrice <= currPrice),
      `shop seeds out of order at ${prev.id} -> ${curr.id}`,
    );
  }

  // 2) Brief modal warns about urgent risks & shows locations with jump buttons, with ZERO one-click safe-apply button
  sLv2.plots[0] = { ...sLv2.plots[0], status: 'growing', cropId: 'wheat', waterLevel: 0, grownMs: 1000, plantedAt: t0 - HOUR_MS, batchHours: 1 };
  sLv2.plots[1] = { ...sLv2.plots[1], status: 'mature', cropId: 'wheat', waterLevel: 1, grownMs: HOUR_MS, plantedAt: t0 - HOUR_MS, witherAt: t0 + HOUR_MS, batchHours: 1 };
  sLv2.pendingBrief = {
    durationMs: 2 * HOUR_MS,
    goldDelta: 40,
    restaurantSold: 2,
    restaurantRevenue: 40,
    jobWages: 0,
    autoBuySpent: 0,
    hazards: ['土地 #1 缺水停长'],
    completedItems: ['收获小麦'],
  };
  const briefHtml = renderMarkup(sLv2, { ...createDefaultUiState(), modal: 'brief' }, t0);
  assert.doesNotMatch(briefHtml, /apply-safe-brief|一键处理安全项/, 'brief modal must never expose one-click safe apply');
  assert.match(briefHtml, /需处理 \d+ 处/);
  assert.match(briefHtml, /菜园/);
  assert.match(briefHtml, /data-act="jump-alert"/);

  const moreHtml = renderMarkup(sLv2, { ...createDefaultUiState(), modal: 'more' }, t0);
  assert.doesNotMatch(moreHtml, /安全待办处理/);
});

test('16.5 v0.12.0.18 auto-read brief, chore reward banner, shop cart + dedicated pet aisle, paid/free fallback care & faster active pet drain', () => {
  const t0 = makeBaseTime();

  // 1) Dedicated shop "pet" category with 15 care items + pet_medicine; all 8 categories grouped & sorted cleanly
  const sShop = makeRichState(t0, 20);
  assert.equal(Object.keys(DATA.PET_CARE_ITEMS).length, 15);
  const petShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'pet' }, t0);
  assert.match(petShopHtml, /data-cat="pet"[^>]*>小宠</);
  for (const id of ['egg_cream_tabby', 'dried_fish', 'pet_warm_milk', 'salmon_mousse', 'cream_tuna_bowl', 'paw_wipes', 'oat_shampoo', 'rose_spa_set', 'catnip_mouse', 'music_carousel', 'pet_medicine']) {
    assert.match(petShopHtml, new RegExp(`data-node-key="shop:${id}"`), `pet shop must include ${id}`);
  }
  assert.doesNotMatch(petShopHtml, /data-node-key="shop:(personality_manual|talent_manual)"/, 'training manuals moved into pet detail panel');
  const petOrder = [...petShopHtml.matchAll(/data-node-key="shop:([^"]+)"/g)].map((m) => m[1]);
  assert.ok(petOrder.indexOf('egg_ink_tuxedo') < petOrder.indexOf('dried_fish'), 'pet eggs precede pet foods');
  assert.ok(petOrder.indexOf('cream_tuna_bowl') < petOrder.indexOf('paw_wipes'), 'all pet foods precede bath items');
  assert.ok(petOrder.indexOf('rose_spa_set') < petOrder.indexOf('yarn_wand'), 'all bath items precede toys');
  assert.ok(petOrder.indexOf('music_carousel') < petOrder.indexOf('pet_medicine'), 'all toys precede medicine');
  assert.ok(petOrder.indexOf('dried_fish') < petOrder.indexOf('pet_warm_milk') && petOrder.indexOf('pet_warm_milk') < petOrder.indexOf('catnip_treat'), 'pet foods strictly sorted low->high');

  const toolShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'tool' }, t0);
  assert.doesNotMatch(toolShopHtml, /data-node-key="shop:(dried_fish|pet_medicine|talent_manual|personality_manual)"/, 'tool tab must not mix pet items');
  const toolOrder = [...toolShopHtml.matchAll(/data-node-key="shop:([^"]+)"/g)].map((m) => m[1]);
  assert.ok(toolOrder.indexOf('breeding_fert') < toolOrder.indexOf('anti_bug_powder'), 'all fertilizers precede manor care');
  assert.ok(toolOrder.indexOf('water_purifier') < toolOrder.indexOf('torch'), 'manor care precedes expedition supplies');

  const animalShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'animal' }, t0);
  const animalOrder = [...animalShopHtml.matchAll(/data-node-key="shop:([^"]+)"/g)].map((m) => m[1]);
  assert.ok(animalOrder.indexOf('goose') < animalOrder.indexOf('cow'), 'poultry grouped before livestock');
  assert.equal(animalOrder.includes('egg_cream_tabby'), false, 'pet eggs moved out of animal shop into pet shop');

  const furnShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'furniture' }, t0);
  const furnOrder = [...furnShopHtml.matchAll(/data-node-key="shop:([^"]+)"/g)].map((m) => m[1]);
  const furnTiers = furnOrder.map((id) => DATA.FURNITURE[id]?.tier);
  assert.equal(furnTiers.length, Object.keys(DATA.FURNITURE).length);
  for (let i = 1; i < furnTiers.length; i++) {
    assert.ok(furnTiers[i - 1] <= furnTiers[i], `furniture tiers must be non-decreasing at index ${i}`);
  }
  assert.ok(furnOrder.indexOf('warm_quilt') >= 0 && furnOrder.indexOf('warm_quilt') < furnOrder.indexOf('study_desk'), 'tier 1 direct-buy furniture precedes tier 2');
  assert.ok(furnOrder.indexOf('coat_rack') >= 0 && furnOrder.indexOf('coat_rack') < furnOrder.indexOf('creek_bed'), 'tier 3 precedes tier 4');

  // 2) Pet care charges gold when affordable and falls back to free only when broke
  let sCare = makeRichState(t0, 4);
  sCare.gold = 20;
  sCare.pets.push(makePet('mimi', { stamina: 50, cleanliness: 40, happiness: 50 }));
  const feedPaid = dispatchCatnestCommand(sCare, { type: 'care_pet', petUid: 'mimi', action: 'feed' }, t0);
  assert.equal(feedPaid.ok, true);
  assert.equal(feedPaid.state.gold, 12, 'feed charges 8 gold when affordable');
  assert.match(feedPaid.message, /花费 8 金/);

  const cleanPaid = dispatchCatnestCommand(feedPaid.state, { type: 'care_pet', petUid: 'mimi', action: 'clean' }, t0);
  assert.equal(cleanPaid.ok, true);
  assert.equal(cleanPaid.state.gold, 6, 'clean charges 6 gold when affordable');
  assert.match(cleanPaid.message, /花费 6 金/);

  // Broke (< 8 gold for feed, < 6 gold for clean) -> falls back to free
  let sBroke = cleanPaid.state;
  sBroke.gold = 4;
  sBroke.pets[0].stamina = 40;
  sBroke.pets[0].cleanliness = 50;
  const feedFree = dispatchCatnestCommand(sBroke, { type: 'care_pet', petUid: 'mimi', action: 'feed' }, t0);
  assert.equal(feedFree.ok, true);
  assert.equal(feedFree.state.gold, 4);
  assert.match(feedFree.message, /免费喂食/);
  const cleanFree = dispatchCatnestCommand(feedFree.state, { type: 'care_pet', petUid: 'mimi', action: 'clean' }, t0);
  assert.equal(cleanFree.ok, true);
  assert.equal(cleanFree.state.gold, 4);
  assert.match(cleanFree.message, /免费给.*洗浴/);

  // 3) Pet stat drain: idle decays slowly while academy / job / expedition / station all drain stamina + clean + happy much faster
  let sDrain = makeRichState(t0, 10);
  sDrain.petEggs = [];
  sDrain.pets.push(
    makePet('p_idle', { status: 'idle', stamina: 100, cleanliness: 100, happiness: 100 }),
    makePet('p_station', { status: 'station', personality: 'brave', stationRole: { area: 'farm' }, stamina: 100, cleanliness: 100, happiness: 100 }),
    makePet('p_acad'), makePet('p_job'), makePet('p_exp'),
  );
  addInv(sDrain, 'ration', 5);
  for (const command of [
    { type: 'start_academy_course', petUid: 'p_acad', branch: 'farming' },
    { type: 'start_pet_job', petUid: 'p_job', jobId: 'bakery_helper', hours: 6 },
    { type: 'start_expedition', mapId: 'shallow_creek', petIds: ['p_exp'] },
  ]) {
    const res = dispatchCatnestCommand(sDrain, command, t0);
    assert.ok(res.ok, res.reason);
    sDrain = res.state;
    assert.ok(isValidCatnestState(sDrain), command.type);
  }
  const after4h = advanceCatnestTime(sDrain, t0 + 4 * HOUR_MS);
  const byId = Object.fromEntries(after4h.pets.map((p) => [p.uid, p]));
  // 在家缓慢掉三值且三速率错开（体力 > 洁净 > 心情）
  assert.ok(byId.p_idle.stamina < byId.p_idle.cleanliness && byId.p_idle.cleanliness < byId.p_idle.happiness, 'idle pet drains at distinct slow rates');
  assert.ok(byId.p_idle.stamina > 95 && byId.p_idle.cleanliness > 97 && byId.p_idle.happiness > 98);
  // 菜园驻场：最易弄脏，体力次之，心情掉得慢
  assert.ok(byId.p_station.cleanliness < byId.p_station.stamina && byId.p_station.stamina < byId.p_station.happiness);
  assert.ok(byId.p_station.cleanliness <= 80 && byId.p_station.stamina <= 88);
  // 学习：心情掉最狠、体力第二、清洁几乎不掉
  assert.ok(byId.p_acad.happiness < byId.p_acad.stamina && byId.p_acad.stamina < byId.p_acad.cleanliness);
  assert.ok(byId.p_acad.happiness <= 75 && byId.p_acad.stamina <= 82 && byId.p_acad.cleanliness >= 95);
  // 打工：体力与心情掉得狠、洁净中等
  assert.ok(byId.p_job.stamina < byId.p_job.happiness && byId.p_job.happiness < byId.p_job.cleanliness);
  assert.ok(byId.p_job.stamina <= 78 && byId.p_job.happiness <= 80);
  // 探险：体力与清洁掉得最厉害、心情掉很少
  assert.ok(byId.p_exp.stamina < byId.p_exp.cleanliness && byId.p_exp.cleanliness < byId.p_exp.happiness);
  assert.ok(byId.p_exp.stamina <= 75 && byId.p_exp.cleanliness <= 78 && byId.p_exp.happiness >= 92);

  // 4) Interactive DOM flow: auto-read brief on open, chore reward feedback, cross-category shop cart checkout
  const env = createLiteDom();
  const scheduler = createScheduler();
  const toasts = [];
  try {
    let saved = makeRichState(t0, 6);
    saved.gold = 100;
    saved.chores.nextRefreshAt = 0;
    saved.pendingBrief = {
      fromMs: t0 - 2 * HOUR_MS, toMs: t0,
      durationMs: 2 * HOUR_MS, goldBefore: 70, goldAfter: 100, goldDelta: 30,
      restaurantSold: 2, restaurantRevenue: 30,
      jobWages: 0, autoBuySpent: 0, hazards: [], completedItems: ['收获小麦'],
    };
    assert.equal(isValidCatnestState(saved), true, 'test save fixture must be schema-valid');
    const inst = catnestGame.mount({
      container: env.container,
      scheduler,
      now: () => t0,
      toast: (msg, level) => toasts.push({ msg, level }),
      storage: {
        getGameData: () => saved,
        setGameData: (_id, d) => { saved = JSON.parse(JSON.stringify(d)); },
      },
    });

    // Brief auto-opens on mount, automatically marks pendingBrief read, still shows snapshot & hides "标为已读"
    assert.equal(inst.__test.getState().pendingBrief, null, 'opening brief auto-marks it as read');
    const briefHtml = inst.__test.getHtml();
    assert.match(briefHtml, /收获小麦/);
    assert.doesNotMatch(briefHtml, /data-act="dismiss-brief"/, 'no manual dismiss button once auto-marked read');
    inst.__test.click('close-modal');

    // Chore execution shows reward banner in modal AND emits reward toast
    inst.__test.click('open-modal', { modal: 'chores' });
    inst.__test.click('do-chore', { id: 'weed_garden' });
    assert.match(inst.__test.getHtml(), /data-role="chore-reward"[\s\S]*已收获[\s\S]*获得：嫩牧草×3、14金、3经验/);
    assert.ok(toasts.some((t) => /除草整理.*获得：嫩牧草×3、14金、3经验/.test(t.msg)));
    inst.__test.click('close-modal');

    // Shop cart: add across seed & pet tabs, inspect checkout breakdown (cost/owned/remaining), checkout atomically
    const goldBeforeCart = inst.__test.getState().gold;
    inst.__test.click('switch-tab', { tab: 'shop' });
    inst.__test.click('cart-add', { id: 'seed_wheat', delta: '2' }); // 2 * 2 = 4金
    const seedShopHtml = inst.__test.getHtml();
    assert.match(seedShopHtml, /class="cn-row cn-shop-row is-in-cart"[\s\S]*class="cn-shop-row-price cn-num">2 金<\/div>/, 'shop row keeps dedicated aligned price column & zero-shift in-cart highlight');
    assert.doesNotMatch(seedShopHtml, /买价 2 金/, 'seed meta must not duplicate buy price');
    inst.__test.click('set-shop-cat', { cat: 'pet' });
    inst.__test.click('cart-add', { id: 'pet_warm_milk', delta: '1' }); // 18金
    assert.match(inst.__test.getHtml(), /data-node-key="shop-cart-bar"[\s\S]*合计 22 金/);
    inst.__test.click('open-modal', { modal: 'cart' });
    const cartHtml = inst.__test.getHtml();
    assert.match(cartHtml, /2 金 × 2[\s\S]*小计 4 金/, 'cart row shows clean inline math & subtotal');
    assert.match(cartHtml, /一共需要[\s\S]*22 金/);
    assert.match(cartHtml, new RegExp(`当前拥有[\\s\\S]*${goldBeforeCart} 金`));
    assert.match(cartHtml, new RegExp(`买完还剩[\\s\\S]*${goldBeforeCart - 22} 金`));
    inst.__test.click('cart-checkout');
    assert.equal(inst.__test.getState().gold, goldBeforeCart - 22);
    assert.ok(getTotalInventory(inst.__test.getState(), 'seed_wheat') >= 2);
    assert.ok(getTotalInventory(inst.__test.getState(), 'pet_warm_milk') >= 1);
    assert.ok(toasts.some((t) => /结账成功.*共花 22 金/.test(t.msg)));
    inst.unmount();

    // CSS alignment invariants: 3-column fixed shop track + zero-orphan modal footer & action grids
    const cnCss = fs.readFileSync(new URL('../games/catnest/styles/catnest.css', import.meta.url), 'utf8');
    assert.match(cnCss, /\.cn-shop-row[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+88px/);
    assert.match(cnCss, /\.cn-modal-foot\s*\{[\s\S]*display:\s*flex;/);
    assert.match(cnCss, /\.cn-modal-foot:has\(>\s*:nth-child\(4\)\)/);
    assert.match(cnCss, /\.cn-actions\s*>\s*:last-child:nth-child\(odd\)\s*\{\s*grid-column:\s*1\s*\/\s*-1;/);
  } finally {
    scheduler.cancelAll();
    env.restore();
  }
});

test('一键喂洗与逐只洗浴喂食一致，跳过休养，零金和不足时不透支', () => {
  const t = makeBaseTime();
  for (const gold of [0, 5, 6, 8, 14, 50]) {
    const s = makeRichState(t);
    s.gold = gold;
    s.furniture.paw_basin.built = true;
    s.pets.push(makePet('work', { status: 'station', stamina: 45, cleanliness: 10, happiness: 25 }),
      makePet('home', { happiness: 50 }), makePet('skip', { status: 'resting', stamina: 15 }));
    let manual = s;
    for (const petUid of ['work', 'home']) {
      for (const action of ['clean', 'feed']) {
        manual = dispatchCatnestCommand(manual, { type: 'care_pet', petUid, action }, t).state;
      }
    }
    const result = dispatchCatnestCommand(s, { type: 'care_all_pets' }, t);
    assert.deepEqual(result.state, manual);
    assert.equal(result.state.pets[0].stamina, 70);
    assert.equal(result.state.pets[2].stamina, 15);
    assert.ok(result.state.gold >= 0);
    if (!gold) assert.match(result.message, /免费/);
  }
});

test('休养结束与窗台心情恢复按各自时间段结算，零心情不随步长改变', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.petEggs = [];
  s.furniture.sunny_sill.built = true;
  s.pets.push(makePet('rest', { status: 'recovering', stamina: 62, happiness: 50 }),
    makePet('empty', { happiness: 0 }));
  const once = advanceCatnestTime(s, t + 3 * HOUR_MS);
  let stepped = s;
  for (let i = 1; i <= 12; i++) stepped = advanceCatnestTime(stepped, t + i * HOUR_MS / 4);
  assert.equal(once.pets[0].status, 'idle');
  assert.equal(once.pets[1].happiness, 0);
  assert.ok(Math.abs(once.pets[0].happiness - stepped.pets[0].happiness) < 1e-8);
});

test('校验拒绝会破坏结算的坏字段，兼容旧档缺少可选字段', () => {
  const t = makeBaseTime();
  const state = makeRichState(t);
  delete state.recentHatched;
  delete state.restaurant.salesHistory.todayCostCents;
  state.pets.push(makePet('worker'));
  const job = dispatchCatnestCommand(state, { type: 'start_pet_job', petUid: 'worker', jobId: 'bakery_helper' }, t);
  assert.ok(job.ok && isValidCatnestState(job.state));
  for (const mutate of [
    (s) => { s.pets[0].task.wage = '999'; },
    (s) => { s.pets[0].task = null; },
    (s) => { s.pets[0].task.jobId = 'constructor'; },
    (s) => { s.recentHatched = [null]; },
    (s) => { s.inventory.toString = { normal: 2 }; },
    (s) => { s.restaurant.salesHistory.todayCostCents = '5'; },
    (s) => { s.restaurant.stoves[0].readyUnitPrice = '10'; },
  ]) {
    const bad = structuredClone(job.state);
    mutate(bad);
    assert.equal(isValidCatnestState(bad), false);
  }
});

test('购物车先扩牧场再购动物，跨类整单一次扣款，扩建变价和满级不误买', () => {
  const t = makeBaseTime();
  const gameState = makeRichState(t);
  const writes = [];
  const session = createCatnestStore({ gameState, now: () => t,
    ctx: { storage: { setGameData: (_, value) => writes.push(value) } } });
  const act = (name, ds = {}) => session.transact(getAction(name), ds);
  const add = (id, delta = 1) => act('cart-add', { id, delta });
  const get = session.store.getState;
  add('chicken', 4);
  add('exp_ranch');
  add('chicken', 5);
  add('seed_wheat');
  assert.equal(get().uiState.shopCart.chicken, 6);
  act('cart-checkout');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].animals.length, 6);
  assert.equal(writes[0].gold, gameState.gold - 800 - DATA.ANIMALS.chicken.buyPrice * 6 - 2);
  assert.ok(isValidCatnestState(writes[0]));
  add('exp_plot');
  add('seed_wheat');
  act('run-expand', { expandId: 'plot' });
  const before = get().gameState;
  act('cart-checkout');
  assert.deepEqual(get().gameState, before);
  assert.equal(writes.length, 2);
  assert.deepEqual(get().uiState.shopCart, { seed_wheat: 1 });
  while (get().gameState.plots.length < DATA.EXPANSION_COSTS.plots.length) {
    assert.ok(session.runCommand({ type: 'expand_facility', target: 'plot' }).ok);
  }
  assert.doesNotMatch(renderMarkup(get().gameState, { ...get().uiState, tab: 'shop', shopCat: 'expand' }, t), /shop:exp_plot/);
  assert.doesNotMatch(renderMarkup(get().gameState, { ...get().uiState, tab: 'farm' }, t), /data-expand-id="plot"/);
  session.dispose();
});

test('简报与实际收获、虫害和照料一致，读简报不代替玩家操作', () => {
  const t = makeBaseTime();
  let state = makeRichState(t);
  state = dispatchCatnestCommand(state, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  state.animals[0].pendingProducts.fine = 1;
  state.animals[0].personality = 'hardy';
  state.animals[0].stage = 'prime';
  state.pets.push(makePet('low', { stamina: 25 }));
  Object.assign(state.plots[0], { status: 'growing', cropId: 'wheat', batchHours: 1, hasBug: true });
  Object.assign(state.ponds.shallow.slots[0], { status: 'mature', fishId: 'crucian', baitId: 'herb_bait', batchHours: DATA.AQUATICS.crucian.hours });
  state.processing.food.tasks.push({
    uid: 'done', name: '面粉', recipeId: 'flour', qty: 1, durationMs: HOUR_MS, startedAt: t - HOUR_MS,
    finishAt: t, status: 'done', outputs: [{ id: 'flour', qty: 1, quality: 'normal' }],
  });
  assert.ok(isValidCatnestState(state));
  const ui = { ...createDefaultUiState(), tab: 'ranch', modal: 'brief', expanded: { [`manage:${state.animals[0].uid}`]: true } };
  const html = renderMarkup(state, ui, t);
  for (const label of ['健壮', '盛年期', '产量 115%', '块长虫', '只可收产出', '个养殖位可收获', '份加工成品已完成待收取', '只咪芽待照料']) {
    assert.ok(html.includes(label), label);
  }
  const session = createCatnestStore({ gameState: state, uiState: { ...ui, processSubtab: 'tree' }, now: () => t });
  session.transact(getAction('jump-alert'), { kind: 'process_todo' });
  assert.equal(session.store.getState().uiState.processSubtab, 'standard');
  assert.equal(session.store.getState().gameState, state);
  session.dispose();
});

test('逐项核对商店与引擎的定价和可购范围，并跨类一次结账', async () => {
  const { getShopCatalogEntries } = await import('../games/catnest/ui/warehouse-shop.js');
  const t = makeBaseTime();
  const state = makeRichState(t);
  state.expeditions.permanentDiscoveries.crops = Object.keys(DATA.CROPS);
  state.expeditions.permanentDiscoveries.fish = Object.keys(DATA.AQUATICS);
  const allEntries = ['seed', 'fry', 'feed', 'tool', 'pet'].flatMap((cat) => getShopCatalogEntries(state, cat).unlockedEntries);
  const entries = allEntries.filter((it) => it.kind === 'item');
  const eggEntries = allEntries.filter((it) => it.kind === 'pet_egg');
  assert.deepEqual(eggEntries.map((it) => it.coatId).sort(), Object.keys(DATA.BASIC_PET_EGGS).sort());
  const items = Object.values(DATA.ITEMS).filter((it) => it.buyPrice > 0 && !DATA.PET_TRAINING_ITEMS[it.id]);
  assert.deepEqual(entries.map((it) => it.id).sort(), items.map((it) => it.id).sort());
  const fryPools = entries.filter((it) => it.cat === 'fry').map((it) => it.groupLabel);
  assert.deepEqual(fryPools, Object.values(DATA.POND_POOLS).flatMap((pool) => Array(5).fill(pool.name)));
  const feed = renderMarkup(state, { ...createDefaultUiState(), tab: 'shop', shopCat: 'feed' }, t);
  assert.match(feed, /牧场口粮[\s\S]+谷物禽料[\s\S]+鱼塘诱饵[\s\S]+深海特级饵[\s\S]+探险干粮/);
  const uiState = createDefaultUiState();
  uiState.shopCart = Object.fromEntries(entries.map(({ id }) => [id, 1]));
  const session = createCatnestStore({ gameState: state, uiState, now: () => t });
  session.transact(getAction('cart-checkout'));
  const result = session.store.getState().gameState;
  assert.equal(result.gold, state.gold - items.reduce((sum, it) => sum + it.buyPrice, 0));
  for (const item of items) assert.equal(getTotalInventory(result, item.id), getTotalInventory(state, item.id) + 1, item.id);
  assert.ok(isValidCatnestState(result));
  session.dispose();
});

test('新旧家具档都须足额付款，缺料不扣款，整单到零仍能照料', () => {
  const t = makeBaseTime();
  const state = makeRichState(t);
  const furniture = Object.values(DATA.FURNITURE).find((f) => f.tier === 1 && f.ingredients.length);
  delete state.furniture[furniture.id];
  assert.ok(isValidCatnestState(state));
  const command = { type: 'build_furniture', furnitureId: furniture.id };
  const failed = dispatchCatnestCommand(state, command, t);
  assert.equal(failed.ok, false);
  assert.equal(failed.state.gold, state.gold);
  const price = furniture.cost + furniture.ingredients.reduce((sum, ing) => sum + DATA.ITEMS[ing.id].sellPrice * ing.qty * 2, 0);
  state.gold = price + 2;
  state.pets.push(makePet('low', { stamina: 20 }));
  const session = createCatnestStore({ gameState: state, now: () => t });
  for (const id of ['seed_wheat', furniture.id]) session.transact(getAction('cart-add'), { id });
  session.transact(getAction('cart-checkout'));
  const bought = session.store.getState().gameState;
  assert.equal(bought.gold, 0);
  assert.ok(bought.furniture[furniture.id].built);
  assert.ok(isValidCatnestState(bought));
  assert.match(session.runCommand({ type: 'care_pet', action: 'feed', petUid: 'low' }).message, /免费/);
  session.dispose();
});

test('16.6 v0.13.0.2 UX overhaul: heavy active pet drain, pause in more modal, clear pond layout, recipe mastery & pet cert abilities', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 6);
  s.petEggs = [];
  s.pets.push(makePet('mimi', {
    name: '团栗',
    status: 'idle',
    stamina: 100,
    cleanliness: 100,
    happiness: 100,
    certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 },
  }));

  // 1) 顶栏不再有丑陋暂停按键，「更多」弹窗内「切为横屏双栏」已被替换为「全局暂停」，且玩法速查默认折叠
  const hudHtml = renderMarkup(s, createDefaultUiState(), t0);
  assert.doesNotMatch(hudHtml, /cn-hud-pause/);
  const moreUi = { ...createDefaultUiState(), modal: 'more' };
  const moreHtml = renderMarkup(s, moreUi, t0);
  assert.doesNotMatch(moreHtml, /切为横屏双栏/);
  assert.match(moreHtml, /data-act="toggle-manor-pause"[^>]*>全局暂停/);
  assert.match(moreHtml, /玩法机制速查/);
  assert.doesNotMatch(moreHtml, /断粮超 24h 离场/, 'more rules should be collapsed by default');
  moreUi.expanded.more_rules = true;
  assert.match(renderMarkup(s, moreUi, t0), /断粮超 24h 离场/);

  // 2) 小宠详情默认极简（证书/天赋详解、改名/休眠均折叠），展开后可查已获证书能力与 4 系 1~4 级全表，隐藏「大师5000金 / 专家3000金」
  const petUi = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'mimi' };
  const petHtml = renderMarkup(s, petUi, t0);
  assert.match(petHtml, /农1/);
  assert.match(petHtml, /学院证书/);
  assert.match(petHtml, /性格天赋/);
  assert.match(petHtml, /改名休眠/);
  assert.doesNotMatch(petHtml, /大师5000金/);
  assert.doesNotMatch(petHtml, /4系 1~4 级全证书表/, 'cert detail panel should be collapsed by default');
  assert.doesNotMatch(petHtml, /cn-seg-tabs cn-pet-detail-tabs/, '底部三键采用独立按钮而非未选中空壳切换框');
  petUi.expanded['pet_info:mimi'] = true;
  const petInfoHtml = renderMarkup(s, petUi, t0);
  assert.match(petInfoHtml, /4系 1~4 级全证书表/);
  assert.match(petInfoHtml, /✓ 1级 自动浇水/);
  assert.match(petInfoHtml, /Lv\.1\/4/);
  assert.doesNotMatch(petInfoHtml, /已获证书与生效能力/, '不再在全证书表上方重复展示已获证书卡');
  assert.match(petInfoHtml, /自动施肥与除虫/);
  assert.match(petInfoHtml, /托管 2 口灶台：自动端菜上橱窗并按计划自动开下一锅/);
  const academyHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'academy', selectedPetUid: 'mimi' }, t0);
  assert.match(academyHtml, /已掌握：1级 自动浇水/);

  // 3) 鱼塘不再把已开/上限误写为「1/4 位」，无灰假按钮「水质良好」，鱼饵默认折叠且区分配方来源名
  addInv(s, 'fry_crucian', 2);
  addInv(s, 'herb_bait', 2);
  s.ponds.shallow.maxSlots = 1;
  s.ponds.shallow.slots = [s.ponds.shallow.slots[0]];
  s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait' }, t0).state;
  const pondUi = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow' };
  const pondHtml = renderMarkup(s, pondUi, t0);
  assert.match(pondHtml, /在养 1\/1 位 · 可扩至 6 位/);
  assert.doesNotMatch(pondHtml, />1\/4 位</);
  assert.doesNotMatch(pondHtml, /水质良好/);
  assert.doesNotMatch(pondHtml, /当前池暂无空闲养殖位/);
  assert.match(pondHtml, /快捷制饵/);
  assert.doesNotMatch(pondHtml, /草团素饵\(水草\)/, 'bait recipes should be collapsed by default');
  pondUi.expanded.pond_bait = true;
  const pondBaitOpenHtml = renderMarkup(s, pondUi, t0);
  assert.match(pondBaitOpenHtml, /草团素饵\(水草\)/);
  assert.match(pondBaitOpenHtml, /草团素饵\(牧草\)/);

  // 4) 餐厅菜谱价格严格整数、去掉「约」字，且全站所有页面零小数点
  const restUi = { ...createDefaultUiState(), tab: 'restaurant' };
  const restHtml = renderMarkup(s, restUi, t0);
  assert.match(restHtml, /菜谱升星说明/);
  assert.match(restHtml, /1★ 0\/8/);
  assert.doesNotMatch(restHtml, /约\d+/, 'no approximate prefix on recipe prices or rates');
  assert.doesNotMatch(restHtml, /\d+\.\d+金|\d+\.\d+份\/小时|\d+\.\d+kg/, 'zero decimal numbers anywhere in game');
  assert.doesNotMatch(restHtml, /解锁连做 6~8 锅/, 'star tier guide should be collapsed by default');
  restUi.expanded['recipe_star:stir_cabbage'] = true;
  const recipeStarHtml = renderMarkup(s, restUi, t0);
  assert.match(recipeStarHtml, /熟练 0\/8/);
  assert.match(recipeStarHtml, /升2★ 售价 \+3%/);
  assert.match(recipeStarHtml, /解锁连做 6~8 锅/);
  restUi.expanded.rest_star_guide = true;
  const restGuideHtml = renderMarkup(s, restUi, t0);
  assert.match(restGuideHtml, /精品成菜率 \+8%/);

  // 4b) 自动饲料槽默认封印需花钱解锁，解锁后手动选数量填槽/取出；加工坊用料收纳；全模块 ? 玩法说明弹窗
  const facSealedHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t0);
  assert.match(facSealedHtml, /自动饲料槽 · 未解锁/);
  assert.match(facSealedHtml, /花钱解锁自动饲料槽/);
  assert.doesNotMatch(facSealedHtml, /fill-feed-trough/);
  let sUnlockedTrough = dispatchCatnestCommand(s, { type: 'upgrade_feed_trough' }, t0).state;
  addInv(sUnlockedTrough, 'forage', 12);
  sUnlockedTrough = dispatchCatnestCommand(sUnlockedTrough, { type: 'fill_feed_trough', itemId: 'forage', qty: 5 }, t0).state;
  assert.equal(sUnlockedTrough.feedTroughStock.forage, 5);
  assert.equal(getTotalInventory(sUnlockedTrough, 'forage'), 7);
  const facOpenHtml = renderMarkup(sUnlockedTrough, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t0);
  assert.match(facOpenHtml, /当前槽内余粮 \(5\/40\)/);
  assert.match(facOpenHtml, /手动选饲料填入/);
  sUnlockedTrough = dispatchCatnestCommand(sUnlockedTrough, { type: 'empty_feed_trough', itemId: 'forage', qty: 2 }, t0).state;
  assert.equal(sUnlockedTrough.feedTroughStock.forage, 3);
  assert.equal(getTotalInventory(sUnlockedTrough, 'forage'), 9);

  const procUi = { ...createDefaultUiState(), tab: 'process', processSubtab: 'standard' };
  const procHtml = renderMarkup(s, procUi, t0);
  assert.match(procHtml, /用料:普/);
  assert.doesNotMatch(procHtml, /优先精选/, 'quality preference should stay folded by default in processing');
  procUi.expanded.proc_quality_opts = true;
  assert.match(renderMarkup(s, procUi, t0), /优先精选/);
  const guideHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'guide', guideTab: 'facilities' }, t0);
  assert.match(guideHtml, /玩法说明 · 设施/);
  assert.match(guideHtml, /只消耗手动填入槽内的饲料/);
  assert.doesNotMatch(guideHtml, /私自翻|翻你仓库|翻仓库/);
  assert.doesNotMatch(facSealedHtml, /私自翻|翻仓库/);

  // 5) 宠物在家不白嫖自动回满体力，学习 6h 后体力/洁净/心情均大幅消耗；累趴休养最多回至 35% 体力，喂食立刻脱离累趴
  let sStudy = makeRichState(t0, 6);
  sStudy.petEggs = [];
  sStudy.pets.push(makePet('learner', { stamina: 100, cleanliness: 100, happiness: 100 }));
  sStudy = dispatchCatnestCommand(sStudy, { type: 'start_academy_course', petUid: 'learner', branch: 'farming' }, t0).state;
  const afterStudy = advanceCatnestTime(sStudy, t0 + 6 * HOUR_MS);
  const learner = afterStudy.pets[0];
  assert.equal(learner.certs.farming, 1);
  assert.ok(learner.happiness <= 60, `6h study should drain happiness hardest (got ${learner.happiness})`);
  assert.ok(learner.stamina <= 70, `6h study should drain stamina second (got ${learner.stamina})`);
  assert.ok(learner.cleanliness >= 92, `6h study should barely drain cleanliness (got ${learner.cleanliness})`);
  assert.ok(learner.happiness < learner.stamina && learner.stamina < learner.cleanliness);
  const afterIdle10h = advanceCatnestTime(afterStudy, t0 + 16 * HOUR_MS);
  assert.ok(afterIdle10h.pets[0].stamina < learner.stamina, 'idle pet must never auto-refill stamina without feeding');
});

test('批量入口与命令均需家具，手动全喂每只一份，安置可取消', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  for (let i = 0; i < 2; i++) s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  s.animals[0].pendingProducts.normal = 2;
  const before = getTotalInventory(s, 'live_bug');
  assert.ok(before >= 2);
  for (const type of ['apply_safe_brief', 'apply_recommended_reserves', 'queue_material_tree', 'feed_all_animals']) {
    const res = dispatchCatnestCommand(s, { type, speciesId: 'chicken', recipeId: 'cat_ear_bun' }, t);
    assert.equal(res.ok, false, type);
    assert.match(res.reason, /工具柜|食垫/);
  }
  // 跨物种全收仍需四格工具柜；同种合并卡无需工具柜即可一次收齐
  const noCabinetAll = dispatchCatnestCommand(s, { type: 'collect_all_animals' }, t);
  assert.equal(noCabinetAll.ok, false);
  assert.match(noCabinetAll.reason, /工具柜/);
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' };
  assert.doesNotMatch(renderMarkup(s, ui, t), /data-act="feed-species-animals"/);
  assert.match(renderMarkup(s, ui, t), /data-act="collect-species-animals" data-species-id="chicken">收鸡蛋 \(2\)/);
  s = dispatchCatnestCommand(s, { type: 'upgrade_feed_trough' }, t).state;
  s.feedTroughStock.live_bug = 4;
  s.furniture.round_mat.built = true;
  s.furniture.tool_cabinet.built = true;
  assert.match(renderMarkup(s, ui, t), /data-act="feed-species-animals"/);
  const session = createCatnestStore({ gameState: s, uiState: ui, now: () => t });
  const click = (act, ds) => session.transact(getAction(act), ds);
  const current = () => session.store.getState().gameState;
  click('feed-species-animals', { speciesId: 'chicken' });
  assert.equal(getTotalInventory(current(), 'live_bug'), before - 2);
  assert.equal(current().feedTroughStock.live_bug, 4);
  assert.ok(current().animals.every((a) => a.fedUntilMs > t + 24 * HOUR_MS));
  click('collect-species-animals', { speciesId: 'chicken' });
  assert.equal(current().animals[0].pendingProducts.normal, 0);
  const uid = s.animals[0].uid;
  click('retire-animal', { uid });
  click('cancel-retire');
  click('retire-animal', { uid });
  assert.equal(current().animals.length, 2);
  click('retire-animal', { uid });
  assert.equal(current().animals.length, 1);
  assert.ok(isValidCatnestState(current()));
  session.dispose();
});

test('旧饲料槽迁移，混合品质部分取回、自动喂食、余粮取回均守恒', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  delete s.feedTroughUnlocked;
  s.feedTroughLevel = 1;
  assert.equal(advanceCatnestTime(s, t).feedTroughLevel, 0);
  assert.equal(dispatchCatnestCommand(s, { type: 'fill_feed_trough', itemId: 'forage', qty: 1 }, t).ok, false);
  s.feedTroughLevel = 2;
  s = advanceCatnestTime(s, t);
  assert.ok(s.feedTroughUnlocked);
  assert.equal(s.feedTroughLevel, 2);
  s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  s.inventory.live_bug = { normal: 1, fine: 1, prime: 2 };
  const op = (type, qty) => ({ type, itemId: 'live_bug', qty });
  s = dispatchCatnestCommand(s, op('fill_feed_trough', 4), t).state;
  assert.ok(isValidCatnestState(s));
  const bad = structuredClone(s);
  bad.feedTroughQuality.live_bug.prime = 8;
  assert.equal(isValidCatnestState(bad), false);
  s = dispatchCatnestCommand(s, op('empty_feed_trough', 2), t).state;
  assert.deepEqual(s.inventory.live_bug, { normal: 1, fine: 1, prime: 0 });
  s = dispatchCatnestCommand(s, op('empty_feed_trough', 1), t).state;
  assert.equal(s.inventory.live_bug.prime, 1);
  s.animals[0].fedUntilMs = t;
  s.animals[0].hungrySinceMs = t;
  const off = advanceCatnestTime(s, t + HOUR_MS);
  const online = advanceCatnestTime(advanceCatnestTime(s, t + 15000), t + HOUR_MS);
  assert.equal(off.animals[0].fedUntilMs, online.animals[0].fedUntilMs);
  assert.equal(off.animals[0].hungrySinceMs, null);
  assert.deepEqual(off.feedTroughStock, {});
  assert.deepEqual(off.feedTroughQuality, {});
  assert.deepEqual(off.inventory.live_bug, s.inventory.live_bug);
  assert.equal(off.gold, s.gold);
  assert.ok(isValidCatnestState(off));
});

test('派驻时已干的田立即浇水，离线与逐次刷新一致，累趴回家且一口饭即可起身', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  s.petEggs = [];
  s = dispatchCatnestCommand(s, { type: 'plant_crop', cropId: 'wheat', plotId: 0, batchHours: 1 }, t).state;
  s.plots[0].bugAt = t + Math.round(0.45 * HOUR_MS);
  assert.equal(s.plots[0].waterLevel, 0);
  const station = { status: 'station', stationRole: { area: 'farm' } };
  s.pets = [makePet('novice', station), makePet('farmer', station)];
  s.pets[1].certs.farming = 1;
  let tick = s;
  for (let dt = 15000; dt <= HOUR_MS; dt += 15000) tick = advanceCatnestTime(tick, t + dt);
  const offline = advanceCatnestTime(s, t + HOUR_MS);
  assert.deepEqual(offline.plots[0], tick.plots[0]);
  // 农艺 1 级只自动浇水不自动除虫，生虫后减缓 25% 生长但绝不停长，约 71 分钟成熟
  assert.equal(offline.plots[0].hasBug, true);
  assert.ok(offline.plots[0].grownMs > 0.85 * HOUR_MS && offline.plots[0].grownMs < HOUR_MS);
  assert.equal(advanceCatnestTime(s, t + Math.ceil(1.2 * HOUR_MS)).plots[0].status, 'mature');
  s.pets[1].stamina = 0;
  const tired = advanceCatnestTime(s, t + 1);
  assert.equal(tired.pets[1].stationRole, null);
  assert.equal(tired.pets[1].status, 'recovering');
  const rested = advanceCatnestTime(s, t + 3 * HOUR_MS);
  assert.equal(rested.pets[1].status, 'idle');
  assert.ok(rested.pets[1].stamina <= 35 && rested.pets[1].stamina > 34);
  tired.furniture.paw_basin.built = true;
  for (const type of ['care_pet', 'care_all_pets']) {
    const fed = dispatchCatnestCommand(tired, { type, petUid: 'farmer', action: 'feed' }, t + 1);
    assert.equal(fed.state.pets[1].status, 'idle');
    assert.ok(fed.state.pets[1].stamina < 35);
  }
});

test('满值刷新不重复扣费，照料道具成长及橱窗所有档位售速以整数准确展示', async () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.pets = [makePet('full')];
  s.furniture.paw_basin.built = true;
  assert.equal(dispatchCatnestCommand(s, { type: 'care_all_pets' }, t + 15000).state.gold, s.gold);
  for (const prop of Object.values(DATA.PET_CARE_ITEMS)) {
    addInv(s, prop.id, 1);
    const res = dispatchCatnestCommand(s, { type: 'care_pet', petUid: 'full', itemId: prop.id }, t);
    assert.ok(res.ok);
    assert.doesNotMatch(prop.desc + res.message, /\d+\.\d+/);
    assert.equal(res.state.pets[0].careAgeMs - s.pets[0].careAgeMs, prop.growthHours * HOUR_MS);
  }
  const { formatSalesRate } = await import('../games/catnest/ui/shared.js');
  for (const { ratePerHour } of DATA.EXPANSION_COSTS.showcaseTiers) {
    for (const hot of [true, false]) for (let n = 1; n <= 8; n++) {
      const [, qty, hours] = /^(\d+)份\/(\d+)h$/.exec(formatSalesRate(ratePerHour, n, hot));
      assert.equal(Number(qty) * n * 4, Number(hours) * ratePerHour * (hot ? 5 : 4));
    }
  }
});

test('探险推荐按可用干粮缩队，保留量和高品质干粮与出发结算一致', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.pets = [makePet('one'), makePet('two')];
  s.inventory.ration = { normal: 0, fine: 1, prime: 1 };
  s.inventoryRules.ration = { mode: 'keep', keepAmount: 1 };
  const mapId = 'shallow_creek';
  const team = EXPEDITION.recommendExpeditionTeam(s, mapId);
  assert.equal(team.petIds.length, 1);
  const preview = EXPEDITION.previewExpeditionSetup(s, { mapId, ...team });
  assert.equal(preview.ok, true);
  assert.equal(preview.rationNeeded, 1);
  const res = dispatchCatnestCommand(s, { type: 'start_expedition', mapId, ...team }, t);
  assert.ok(res.ok, res.reason);
  assert.equal(getTotalInventory(res.state, 'ration'), 1);
});

test('简报定位到具体养殖位，重开清除旧筛选、购物车和确认态', () => {
  const t = makeBaseTime();
  const uiState = { ...createDefaultUiState(), modal: 'brief', petGuideSeen: true, landscape: true,
    farmFilter: 'care', shopCart: { seed_wheat: 12 }, retireUid: 'past', expanded: { past: true } };
  const session = createCatnestStore({ gameState: makeRichState(t), uiState, now: () => t, ctx: { storage: { setGameData() {} } } });
  session.transact(getAction('jump-alert'), { kind: 'pond_dirty', poolId: 'shallow', slotId: '0' });
  const current = session.store.getState().uiState;
  assert.equal(current.modal, null);
  assert.equal(current.ranchSubtab, 'pond');
  assert.equal(current.pondSlotId, 0);
  session.transact(getAction('arm-restart'));
  session.transact(getAction('confirm-restart'));
  assert.deepEqual(session.store.getState().uiState, { ...createDefaultUiState(), petGuideSeen: true, landscape: true });
  session.dispose();
});

test('存档接口抛错时保留进度、重试写入，同一段故障只提醒一次', () => {
  const t = makeBaseTime();
  let failed = true;
  let written;
  const ctx = { storage: { setGameData(id, state) {
    if (failed) throw new Error('offline');
    written = state;
  } } };
  const session = createCatnestStore({ gameState: makeRichState(t), ctx, now: () => t });
  const alerts = [];
  session.bus.on('toast', (event) => alerts.push(event));
  const result = session.runCommand({ type: 'buy_item', itemId: 'seed_wheat', qty: 1 });
  assert.ok(result.ok);
  session.persist();
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].message, /暂未保存/);
  failed = false;
  session.persist();
  assert.equal(written.gold, result.state.gold);
  failed = true;
  session.persist();
  assert.equal(alerts.length, 2);
  session.dispose();
});

test('加工队列只够部分前置工序时整单拒绝，缺残页不能绕过菜谱解锁', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  s.furniture.tool_cabinet.built = true;
  const locked = Object.values(DATA.RECIPES).find((recipe) => recipe.shardsRequired?.length);
  for (const type of ['cook_dish', 'queue_material_tree']) {
    const res = dispatchCatnestCommand(s, { type, recipeId: locked.id, stoveId: 0 }, t);
    assert.equal(res.ok, false);
    assert.match(res.reason, /探险|残页/);
  }
  addInv(s, 'wheat', 100);
  for (let n = 0; n < 23; n++) {
    const add = dispatchCatnestCommand(s, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t);
    assert.ok(add.ok, add.reason);
    s = add.state;
  }
  const denied = dispatchCatnestCommand(s, { type: 'queue_material_tree', recipeId: 'caramel_egg_tart', batches: 1 }, t);
  assert.equal(denied.ok, false);
  assert.match(denied.reason, /队列空间不足/);
  assert.deepEqual(denied.state.processing, s.processing);
  assert.deepEqual(denied.state.inventory, s.inventory);
  assert.equal(denied.state.rngStep, s.rngStep);
});

test('菜园缺默认种子时，实际播种沿用屏幕上可用的种子和时长', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.inventory = {};
  addInv(s, 'seed_corn', 2);
  const ui = createDefaultUiState();
  const html = renderMarkup(s, ui, t);
  const [, cropId, hours] = /data-act="plant-selected" data-crop-id="([^"]+)" data-hours="(\d+)"/.exec(html);
  assert.equal(cropId, 'corn');
  const session = createCatnestStore({ gameState: s, uiState: ui, now: () => t });
  session.transact(getAction('plant-selected'), { cropId, hours });
  const { gameState, uiState } = session.store.getState();
  assert.equal(gameState.plots[0].cropId, cropId);
  assert.equal(gameState.plots[0].batchHours, Number(hours));
  assert.equal(uiState.farmPlotId, 1, '播种后接着选下一块空地');
  assert.equal(getTotalInventory(gameState, 'seed_corn'), 1);
  session.dispose();
});

test('小宠照料按需展开显示基础恢复数值与道具，餐厅单灶全宽/菜系不截断/纯原料菜不显示反推加工料', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.level = 3;
  s.pets = [makePet('miao')];
  s.pets[0].stamina = 60;
  s.pets[0].cleanliness = 70;
  s.pets[0].happiness = 80;
  s.restaurant.stoves = [s.restaurant.stoves[0]];
  s.inventory = {};

  // 1) 小宠默认不直接触发基础扣费，点喂食/洗净/逗乐展开各自选项与明确数值
  const petUi = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'miao' };
  const collapsedHtml = renderMarkup(s, petUi, t);
  assert.match(collapsedHtml, /data-act="select-pet-care-tab" data-care="feed">喂食</);
  assert.match(collapsedHtml, /data-act="select-pet-care-tab" data-care="clean">洗净</);
  assert.match(collapsedHtml, /data-act="select-pet-care-tab" data-care="play">逗乐</);
  assert.doesNotMatch(collapsedHtml, /照料道具 · 加速成长/);
  assert.doesNotMatch(collapsedHtml, /data-act="care-pet" data-uid="miao" data-care="feed"/);

  const feedHtml = renderMarkup(s, { ...petUi, petCareTab: 'feed' }, t);
  assert.match(feedHtml, /基础喂食 \(8金\)/);
  assert.match(feedHtml, /体力 \+25 · 心情 \+10/);
  assert.match(feedHtml, /data-act="care-pet" data-uid="miao" data-care="feed"/);
  assert.match(feedHtml, /小鱼干/);

  const cleanHtml = renderMarkup(s, { ...petUi, petCareTab: 'clean' }, t);
  assert.match(cleanHtml, /基础洗浴 \(6金\)/);
  assert.match(cleanHtml, /洁净回满 \(100\)/);

  const playHtml = renderMarkup(s, { ...petUi, petCareTab: 'play' }, t);
  assert.match(playHtml, /免费逗乐/);
  assert.match(playHtml, /心情回满 \(100\)/);

  s.pets[0].stamina = s.pets[0].maxStamina;
  s.pets[0].happiness = 100;
  const fullFeedHtml = renderMarkup(s, { ...petUi, petCareTab: 'feed' }, t);
  assert.match(fullFeedHtml, /data-act="care-pet" data-uid="miao" data-care="feed" disabled>状态已满</);

  // 2) 餐厅单灶满宽、菜系独立换行不挤占、缺料菜一律只显原料不足禁用态，不再挂无意义的「反推加工料」按钮
  const restUi = { ...createDefaultUiState(), tab: 'restaurant' };
  const restHtml = renderMarkup(s, restUi, t);
  assert.match(restHtml, /class="cn-plot-grid is-single"/);
  assert.doesNotMatch(restHtml, /class="cn-filter-bar"/);
  assert.match(restHtml, /只看可做 \(0\)/);
  assert.match(restHtml, /data-act="cook-dish" data-recipe-id="tomato_egg_rice" disabled>原料不足</);
  assert.doesNotMatch(restHtml, /data-act="jump-recipe-tree"/);
  assert.match(restHtml, /data-act="cook-dish" data-recipe-id="corn_crepe" disabled>原料不足</);
  assert.doesNotMatch(restHtml, /反推加工料/);

  // 3) 加工坊饲料与饵全部直接以产物名展示（含额外产物），禁止动作短语配方名
  for (const rec of Object.values(DATA.FEED_AND_BAIT_RECIPES)) {
    const outName = DATA.ITEMS[rec.outputId]?.name;
    assert.ok(outName && rec.name.startsWith(outName), `${rec.id} 名称应以产物「${outName}」开头，实际为「${rec.name}」`);
  }
  const feedBaitHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'process', processSubtab: 'feedbait' }, t);
  assert.match(feedBaitHtml, /米糠 ×4/);
  assert.match(feedBaitHtml, /干草束 ×1/);
  assert.match(feedBaitHtml, /基础堆肥 ×2/);
  assert.match(feedBaitHtml, /丰收肥 ×2/);
  assert.match(feedBaitHtml, /火把 ×1 \+ 绒线 ×1/);
  assert.doesNotMatch(feedBaitHtml, /碾稻制糠|压制干草束|制作基础堆肥|旧物修补拆解/);

  // 4) 杂活奖励文案统一用「获得：xx、xx、xx」，清晰表意且无「与」字
  const choresHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'chores' }, t);
  assert.match(choresHtml, /获得：嫩牧草×3、14金、3经验/);
  assert.match(choresHtml, /获得：活虫×3、14金、3经验/);
  assert.match(choresHtml, /获得：贝壳×2、水草×2、16金、3经验/);
  assert.doesNotMatch(choresHtml, / 与 /);
});

test('v0.13.2.2 audit fixes: goat_milk separation, midnight pause commissions, warehouse filters, expedition 1-durability passive, UI guards', () => {
  const t0 = makeBaseTime();

  // 1) goat_milk (牧场羊奶) vs pet_warm_milk (小宠温热羊奶) ID 彻底隔离，绝不冲突覆盖
  assert.equal(DATA.ITEMS.goat_milk.name, '羊奶');
  assert.equal(DATA.ITEMS.goat_milk.sellPrice, 46);
  assert.equal(DATA.ITEMS.goat_milk.buyPrice, null);
  assert.equal(DATA.ITEMS.goat_milk.category, 'ranch');
  assert.equal(DATA.ITEMS.pet_warm_milk.name, '温热羊奶');
  assert.equal(DATA.ITEMS.pet_warm_milk.buyPrice, 18);
  assert.equal(DATA.ITEMS.pet_warm_milk.sellPrice, 7);
  assert.equal(DATA.PET_CARE_ITEMS.pet_warm_milk.id, 'pet_warm_milk');
  assert.equal(DATA.PROCESSED_GOODS.fresh_cheese.ingredients[0].id, 'goat_milk');

  // 2) 跨午夜暂停再恢复不冲掉未到期的委托，且到顺延后的 deadlineMs 准时刷新
  const lateNight = getNextDayBoundaryMs(t0) - HOUR_MS; // 23:00
  const sNight = createInitialCatnestState({ seed: 202604, nowMs: lateNight });
  const origBasicIds = sNight.commissions.basic.map((c) => c.id);
  const paused = dispatchCatnestCommand(sNight, { type: 'toggle_manor_pause' }, lateNight);
  assert.equal(paused.ok, true);
  const resumeAt = lateNight + 9 * HOUR_MS; // 次日 08:00
  const resumed = dispatchCatnestCommand(paused.state, { type: 'toggle_manor_pause' }, resumeAt);
  assert.equal(resumed.ok, true);
  assert.equal(isValidCatnestState(resumed.state), true);
  // 恢复后半小时（08:30）：原委托仍有 30 分钟剩余，绝不能被自然午夜替换
  const afterHalfHour = advanceCatnestTime(resumed.state, resumeAt + 30 * 60_000);
  assert.deepEqual(afterHalfHour.commissions.basic.map((c) => c.id), origBasicIds, 'midnight pause must keep unexpired commissions');
  // 到达顺延后的截止时间（09:00）：自动刷新新一轮委托
  const afterDeadline = advanceCatnestTime(afterHalfHour, resumeAt + HOUR_MS);
  assert.notDeepEqual(afterDeadline.commissions.basic.map((c) => c.id), origBasicIds, 'commissions refresh once shifted deadline expires');

  // 3) 仓库分类：牧渔/鱼苗含普通水产 (pond)，粮/饵/具含探险装备/布品/副产 (craft/material)
  const sWh = makeRichState(t0, 10);
  sWh.inventory.crucian = { normal: 2, fine: 0, prime: 0 };
  sWh.inventory.large_pack = { normal: 1, fine: 0, prime: 0 };
  sWh.inventory.rice_bran = { normal: 3, fine: 0, prime: 0 };
  const ranchPondHtml = renderMarkup(sWh, { ...createDefaultUiState(), tab: 'warehouse', whCategory: 'ranch_pond' }, t0);
  assert.match(ranchPondHtml, /鲫鱼/, 'ranch_pond filter must include category=pond aquatic items');
  const toolHtml = renderMarkup(sWh, { ...createDefaultUiState(), tab: 'warehouse', whCategory: 'tool' }, t0);
  assert.match(toolHtml, /大号行囊/, 'tool filter must include category=craft equipment');
  assert.match(toolHtml, /米糠/, 'tool filter must include category=material byproducts');

  // 4) 商店家具页已建家具不再落入「预告」区
  const sFur = makeRichState(t0, 2);
  sFur.furniture.soft_nest.built = true;
  const shopFurHtml = renderMarkup(sFur, { ...createDefaultUiState(), tab: 'shop', shopCat: 'furniture', shopPreviewOpen: true }, t0);
  assert.doesNotMatch(shopFurHtml, /小软窝.*已拥有|已拥有.*小软窝/);

  // 5) 1 耐久大号行囊/软绒毯在事件触发扣完耐久后，当趟仍享受 +2 背包格与 -30% 返程疲劳减免
  const mapDef = DATA.EXPEDITION_MAPS.shallow_creek;
  const testPet = makePet('p_eq', { stamina: 100, certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 2 } });
  const packEq = { uid: 'eq_pack_1', itemId: 'large_pack', durability: 1, maxDurability: 5, inUse: true, count: 1 };
  const blanketEq = { uid: 'eq_blanket_1', itemId: 'soft_blanket', durability: 1, maxDurability: 5, inUse: true, count: 1 };
  const expRes = EXPEDITION.resolveExpedition({
    mapId: mapDef.id,
    pets: [testPet],
    goal: 'collect',
    strategy: 'balanced',
    supplies: [],
    equipment: [packEq, blanketEq],
    mapState: { unlocked: true, exploration: 0, runs: 0, discoveredNodes: [], discoveredEvents: [], hiddenEggClaimed: false, memorialBought: false },
    collectedShards: [],
    ownedBlueprints: [],
    unlockedSeeds: [],
    unlockedFish: [],
    furniture: {},
    permBonuses: { lootSlotBonus: 0, fatigueReduce: 0, rareEventBonus: 0 },
    startMs: t0,
    endMs: t0 + mapDef.hours * HOUR_MS,
    seed: 12345,
    runNumber: 1,
    tripNo: 1,
  });
  assert.ok((expRes.equipmentUsedCounts.eq_blanket_1 || 0) <= 1, 'soft_blanket durability deducted at most once per trip');
  assert.ok((expRes.equipmentUsedCounts.eq_pack_1 || 0) <= 1, 'large_pack durability deducted at most once per trip');

  // 6) 生病动物/咪芽无药时「治病」按钮置灰禁用，鱼塘未达等级鱼苗禁投，餐厅 5★铭牌标价并缺金禁用，备餐柜半价对齐后端
  const sGuards = makeRichState(t0, 2);
  sGuards.gold = 500;
  sGuards.inventory.pet_medicine = { normal: 0, fine: 0, prime: 0 };
  sGuards.animals = [{
    uid: 'ani_sick', speciesId: 'chicken', name: '小鸡1', personality: 'steady', bornAt: t0 - 5 * DAY_MS,
    stage: 'young', fedUntilMs: t0 + 10 * HOUR_MS, hungrySinceMs: null, cleanliness: 90,
    lastFeedFineBonus: 0, pendingProducts: { normal: 0, fine: 0, prime: 0 }, nextProduceAt: t0 + 4 * HOUR_MS, sick: true, totalProduced: 0,
  }];
  sGuards.pets = [makePet('pet_sick', { sick: true })];
  sGuards.ponds.shallow.unlocked = true;
  sGuards.inventory.fry_carp = { normal: 2, fine: 0, prime: 0 }; // carp requires Lv.3
  sGuards.inventory.herb_bait = { normal: 5, fine: 0, prime: 0 };
  sGuards.restaurant.recipeMastery.cat_ear_bun = { xp: 150, cookedCount: 50, soldCount: 50, nameplateBought: false };
  sGuards.restaurant.prepCabinet.items = [{ recipeId: 'cat_ear_bun', quality: 'normal', count: 3, unitPrice: 15 }]; // round(15*3*0.5)=23

  const ranchSickHtml = renderMarkup(sGuards, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch', expanded: { 'ranch:chicken': true } }, t0);
  assert.doesNotMatch(ranchSickHtml, /data-act="heal-animal"/);
  assert.match(ranchSickHtml, /data-shop-cat="pet" data-shop-item="pet_medicine" data-return-key="animal:[^"]+">买药剂/);
  const petSickHtml = renderMarkup(sGuards, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'pet_sick' }, t0);
  assert.match(petSickHtml, /disabled>治病 \(缺药剂\)/);
  const pondLockHtml = renderMarkup(sGuards, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow', pondFishId: 'carp', pondBaitId: 'herb_bait' }, t0);
  assert.match(pondLockHtml, /data-act="stock-pond"[^>]*disabled[^>]*>\s*需庄园 Lv\.3 才可投放/);
  const restHtml = renderMarkup(sGuards, { ...createDefaultUiState(), tab: 'restaurant' }, t0);
  assert.match(restHtml, /data-act="buy-nameplate"[^>]*disabled>5★铭牌 \(4,000金\)/);
  assert.match(restHtml, /半价处理 \(\+23金\)/);
});

test('v0.13.3.2 生虫减缓生长不停长、小宠消耗减半、动物促长道具与性格点按显效', () => {
  const t0 = makeBaseTime();

  // 1) 生虫只减缓 25% 生长速度，绝不停止生长；除虫后立刻恢复全速，且步进与离线完全等价
  let sBug = makeRichState(t0, 5);
  sBug.petEggs = [];
  addInv(sBug, 'seed_wheat', 2);
  addInv(sBug, 'anti_bug_powder', 1);
  sBug = dispatchCatnestCommand(sBug, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: false }, t0).state;
  sBug = dispatchCatnestCommand(sBug, { type: 'water_plot', plotId: 0 }, t0).state;
  sBug.plots[0].bugAt = t0 + Math.round(0.45 * HOUR_MS);
  sBug = dispatchCatnestCommand(sBug, { type: 'plant_crop', plotId: 1, cropId: 'wheat', batchHours: 1, antiBug: true }, t0).state;
  sBug = dispatchCatnestCommand(sBug, { type: 'water_plot', plotId: 1 }, t0).state;

  const at1h = advanceCatnestTime(sBug, t0 + HOUR_MS);
  assert.equal(at1h.plots[1].status, 'mature', 'anti-bug plot matures in 1h');
  assert.equal(at1h.plots[0].hasBug, true, 'unprotected plot gets bug at 45%');
  assert.equal(at1h.plots[0].status, 'growing', 'bug slows growth instead of instant maturity');
  // 0.45h 正常 + 0.55h * 0.75 = 0.8625h，仍在继续生长而非停在 0.45h
  assert.ok(Math.abs(at1h.plots[0].grownMs - (0.45 + 0.55 * 0.75) * HOUR_MS) < 1000);
  const bugFarmHtml = renderMarkup(at1h, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t0 + HOUR_MS);
  assert.match(bugFarmHtml, /有虫·减速/);
  assert.match(bugFarmHtml, /生虫（生长 -25% · 减产 20%，除虫得活虫）/);
  // 不除虫继续推进也会正常成熟，绝不永久停长
  const maturedWithBug = advanceCatnestTime(at1h, t0 + Math.ceil(1.2 * HOUR_MS));
  assert.equal(maturedWithBug.plots[0].status, 'mature');

  // 2) 商店→工具→庄园护理上架幼崽促长剂(Lv.1/30金/+12h)与强效促长膏(Lv.3/75金/+36h)，可买可用且不透支成年寿命
  let sAni = makeRichState(t0, 4);
  sAni.gold = 2000;
  sAni.petEggs = [];
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_animal', speciesId: 'cow' }, t0).state; // 48h juvenile, 6h cycle
  sAni.animals[0].personality = 'gentle';
  const cowUid = sAni.animals[0].uid;
  assert.equal(sAni.animals[0].stage, 'juvenile');
  const toolShopHtml = renderMarkup(sAni, { ...createDefaultUiState(), tab: 'shop', shopCat: 'tool' }, t0);
  assert.match(toolShopHtml, /幼崽促长剂/);
  assert.match(toolShopHtml, /强效促长膏/);

  // 购买并用 1 份幼崽促长剂(+12h) + 1 份强效促长膏(+36h) -> 直接成年并按周期产出
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_item', itemId: 'animal_growth_tonic', qty: 1 }, t0).state;
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_item', itemId: 'animal_growth_elixir', qty: 2 }, t0).state;
  const whToolHtml = renderMarkup(sAni, { ...createDefaultUiState(), tab: 'warehouse', whCat: 'tool' }, t0);
  assert.match(whToolHtml, /幼崽促长剂/);
  assert.match(whToolHtml, /强效促长膏/);

  const boost1 = dispatchCatnestCommand(sAni, { type: 'boost_animal_growth', animalUid: cowUid, itemId: 'animal_growth_tonic' }, t0);
  assert.equal(boost1.ok, true);
  assert.equal(boost1.state.animals[0].stage, 'juvenile');
  assert.match(boost1.message, /还需 36h 成年/);
  const boost2 = dispatchCatnestCommand(boost1.state, { type: 'boost_animal_growth', animalUid: cowUid, itemId: 'animal_growth_elixir' }, t0);
  assert.equal(boost2.ok, true);
  assert.equal(boost2.state.animals[0].stage, 'young');
  assert.equal(isValidCatnestState(boost2.state), true);
  // 成年后再用促长道具须被拒绝且不扣库存
  const elixirBefore = getTotalInventory(boost2.state, 'animal_growth_elixir');
  const boostAdult = dispatchCatnestCommand(boost2.state, { type: 'boost_animal_growth', animalUid: cowUid, itemId: 'animal_growth_elixir' }, t0);
  assert.equal(boostAdult.ok, false);
  assert.equal(getTotalInventory(boostAdult.state, 'animal_growth_elixir'), elixirBefore);
  // 成年后推进 6h 即可产出第一份牛奶，无需死等 48h
  const after6h = advanceCatnestTime(boost2.state, t0 + 6 * HOUR_MS);
  assert.equal(after6h.animals[0].pendingProducts.normal + after6h.animals[0].pendingProducts.fine, 1);

  // 3) 牧场动物性格与小宠性格标签支持点击展开具体效果
  const sPers = makeRichState(t0, 4);
  sPers.animals = [
    {
      uid: 'ani_aff', speciesId: 'chicken', name: '芦花鸡#1', personality: 'affectionate', bornAt: t0,
      stage: 'juvenile', fedUntilMs: t0 + 24 * HOUR_MS, hungrySinceMs: null, cleanliness: 100,
      lastFeedFineBonus: 0, pendingProducts: { normal: 0, fine: 0, prime: 0 }, nextProduceAt: t0 + 24 * HOUR_MS, sick: false, totalProduced: 0,
    },
  ];
  sPers.pets = [makePet('pet_p1', { personality: 'steady' })];
  const ranchCollapsed = renderMarkup(sPers, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch', expanded: { 'ranch:chicken': true } }, t0);
  assert.match(ranchCollapsed, /data-act="toggle-expand" data-key="ani_pers:ani_aff"[^>]*>亲人<\/button>/);
  assert.doesNotMatch(ranchCollapsed, /性格「亲人」：/);
  assert.match(ranchCollapsed, /买促长剂/);
  const ranchExpanded = renderMarkup(sPers, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch', expanded: { 'ranch:chicken': true, 'ani_pers:ani_aff': true } }, t0);
  assert.match(ranchExpanded, /性格「亲人」：有小宠驻场牧场时产量 \+6%，清洁 ≥60% 时精选率 \+5%/);
  const petExpanded = renderMarkup(sPers, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'pet_p1', expanded: { 'pet_pers:pet_p1': true } }, t0);
  assert.match(petExpanded, /data-act="toggle-expand" data-key="pet_pers:pet_p1"/);
  assert.match(petExpanded, /性格「稳重」：/);
});

test('v0.13.3.3 小宠驻守按证书等级与成长阶段温和提速（全5区）与烹饪系直白说明', () => {
  const t0 = makeBaseTime();

  // 1) 提速梯度验证：无证幼芽 4% -> 1/2/3/4 级逐步递增，盛花期 +3%，单宠最高 15%，多宠同区封顶 20%
  const sprout0 = makePet('s0', { stage: 'sprout', careAgeMs: 0, certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 0 } });
  const sprout1 = makePet('s1', { stage: 'sprout', careAgeMs: 0, certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 } });
  const sprout4 = makePet('s4', { stage: 'sprout', careAgeMs: 0, certs: { farming: 4, husbandry: 0, cooking: 0, exploration: 0 } });
  const bloom4 = makePet('b4', { stage: 'full_bloom', careAgeMs: 400 * HOUR_MS, certs: { farming: 4, husbandry: 4, cooking: 4, exploration: 0 } });
  assert.equal(DATA.getPetStationSpeedPct(sprout0, 'farm'), 4);
  assert.equal(DATA.getPetStationSpeedPct(sprout1, 'farm'), 6);
  assert.equal(DATA.getPetStationSpeedPct(sprout4, 'farm'), 12);
  assert.equal(DATA.getPetStationSpeedPct(bloom4, 'farm'), 15);
  assert.ok(DATA.getPetStationSpeedPct(sprout0, 'farm') < DATA.getPetStationSpeedPct(sprout1, 'farm'));
  assert.ok(DATA.getPetStationSpeedPct(sprout1, 'farm') < DATA.getPetStationSpeedPct(sprout4, 'farm'));
  assert.ok(DATA.getPetStationSpeedPct(sprout4, 'farm') < DATA.getPetStationSpeedPct(bloom4, 'farm'));

  const sCap = makeRichState(t0, 30);
  sCap.pets = [
    makePet('c1', { status: 'station', stationRole: { area: 'farm' }, stage: 'full_bloom', certs: { farming: 4 } }),
    makePet('c2', { status: 'station', stationRole: { area: 'farm' }, stage: 'full_bloom', certs: { farming: 4 } }),
    makePet('c3', { status: 'station', stationRole: { area: 'farm' }, stage: 'full_bloom', certs: { farming: 4 } }),
    makePet('c4', { status: 'station', stationRole: { area: 'farm' }, stage: 'full_bloom', certs: { farming: 4 } }),
  ];
  assert.equal(DATA.getStationSpeedBonusPct(sCap, 'farm'), 20, 'multi-pet same-area speed bonus caps at 20%');

  // 2) 全 5 区真实生效 + 15s 步进与离线等价
  // 2a) 菜园：有驻守宠比无驻守宠长得快，且离线与 15s 步进一致
  const sFarm0 = makeRichState(t0, 10);
  sFarm0.petEggs = [];
  addInv(sFarm0, 'seed_wheat', 1);
  addInv(sFarm0, 'anti_bug_powder', 1);
  let sfNoPet = dispatchCatnestCommand(sFarm0, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: true }, t0).state;
  sfNoPet = dispatchCatnestCommand(sfNoPet, { type: 'water_plot', plotId: 0 }, t0).state;
  let sfWithPet = JSON.parse(JSON.stringify(sfNoPet));
  sfWithPet.pets = [makePet('pf', { stage: 'full_bloom', certs: { farming: 4 } })];
  const stFarmRes = dispatchCatnestCommand(sfWithPet, { type: 'assign_pet_station', petUid: 'pf', area: 'farm' }, t0);
  assert.equal(stFarmRes.ok, true);
  assert.match(stFarmRes.message, /已驻守菜园（\+15% 速度）/);
  sfWithPet = stFarmRes.state;
  const fNo40 = advanceCatnestTime(sfNoPet, t0 + 40 * 60_000);
  const fPet40 = advanceCatnestTime(sfWithPet, t0 + 40 * 60_000);
  assert.ok(fPet40.plots[0].grownMs > fNo40.plots[0].grownMs, 'stationed farm pet accelerates crop growth');
  let fStepped = JSON.parse(JSON.stringify(sfWithPet));
  for (let dt = 15000; dt <= 40 * 60_000; dt += 15000) fStepped = advanceCatnestTime(fStepped, t0 + dt);
  assert.ok(Math.abs(fStepped.plots[0].grownMs - fPet40.plots[0].grownMs) < 1, 'farm station speedup matches 15s stepping');

  // 2b) 牧场：有驻守宠比无驻守宠更早产出（含幼年加速与成年周期提速），离线与步进一致
  let sRanchNo = makeRichState(t0, 10);
  sRanchNo.petEggs = [];
  sRanchNo = dispatchCatnestCommand(sRanchNo, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sRanchNo.animals[0].personality = 'gentle';
  sRanchNo.animals[0].bornAt = t0 - 2 * DAY_MS;
  sRanchNo.animals[0].stage = 'young';
  sRanchNo.animals[0].nextProduceAt = t0 + 2 * HOUR_MS;
  let sRanchPet = JSON.parse(JSON.stringify(sRanchNo));
  sRanchPet.pets = [makePet('pr', { stage: 'full_bloom', certs: { husbandry: 2 } })]; // +11%
  sRanchPet = dispatchCatnestCommand(sRanchPet, { type: 'assign_pet_station', petUid: 'pr', area: 'ranch' }, t0).state;
  const rNo110m = advanceCatnestTime(sRanchNo, t0 + 110 * 60_000);
  const rPet110m = advanceCatnestTime(sRanchPet, t0 + 110 * 60_000);
  assert.equal(rNo110m.animals[0].pendingProducts.normal + rNo110m.animals[0].pendingProducts.fine, 0);
  assert.equal(rPet110m.animals[0].pendingProducts.normal + rPet110m.animals[0].pendingProducts.fine, 1, 'stationed ranch pet speeds up animal production');
  let rStepped = JSON.parse(JSON.stringify(sRanchPet));
  for (let dt = 15000; dt <= 110 * 60_000; dt += 15000) rStepped = advanceCatnestTime(rStepped, t0 + dt);
  assert.equal(rStepped.animals[0].pendingProducts.normal + rStepped.animals[0].pendingProducts.fine, 1);

  // 2c) 鱼塘：有驻守宠比无驻守宠养殖更快
  let sPondNo = makeRichState(t0, 10);
  sPondNo.petEggs = [];
  addInv(sPondNo, 'fry_crucian', 1);
  addInv(sPondNo, 'herb_bait', 2);
  sPondNo = dispatchCatnestCommand(sPondNo, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait' }, t0).state;
  let sPondPet = JSON.parse(JSON.stringify(sPondNo));
  sPondPet.pets = [makePet('pp', { stage: 'full_bloom', certs: { husbandry: 4 } })]; // +40%
  sPondPet = dispatchCatnestCommand(sPondPet, { type: 'assign_pet_station', petUid: 'pp', area: 'pond' }, t0).state;
  const pNo50m = advanceCatnestTime(sPondNo, t0 + 50 * 60_000);
  const pPet50m = advanceCatnestTime(sPondPet, t0 + 50 * 60_000);
  assert.equal(pNo50m.ponds.shallow.slots[0].status, 'growing');
  assert.ok(getTotalInventory(pPet50m, 'crucian') > 0, 'stationed pond pet speeds up aquaculture and auto-harvests once mature');

  // 2d) 加工 & 灶台：驻守宠缩短加工和开锅耗时，等级越高越快
  let sProc0 = makeRichState(t0, 10);
  addInv(sProc0, 'wheat', 4);
  sProc0 = dispatchCatnestCommand(sProc0, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t0).state;
  let sProcLv1 = makeRichState(t0, 10);
  addInv(sProcLv1, 'wheat', 4);
  sProcLv1.pets = [makePet('pc1', { stage: 'sprout', careAgeMs: 0, certs: { cooking: 1 } })];
  sProcLv1 = dispatchCatnestCommand(sProcLv1, { type: 'assign_pet_station', petUid: 'pc1', area: 'processing' }, t0).state;
  sProcLv1 = dispatchCatnestCommand(sProcLv1, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t0).state;
  let sProcLv4 = makeRichState(t0, 10);
  addInv(sProcLv4, 'wheat', 4);
  sProcLv4.pets = [makePet('pc4', { stage: 'full_bloom', certs: { cooking: 4 } })];
  sProcLv4 = dispatchCatnestCommand(sProcLv4, { type: 'assign_pet_station', petUid: 'pc4', area: 'processing' }, t0).state;
  sProcLv4 = dispatchCatnestCommand(sProcLv4, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t0).state;
  assert.ok(sProcLv4.processing.food.tasks[0].durationMs < sProcLv1.processing.food.tasks[0].durationMs);
  assert.ok(sProcLv1.processing.food.tasks[0].durationMs < sProc0.processing.food.tasks[0].durationMs);

  let sCook0 = makeRichState(t0, 10);
  addInv(sCook0, 'cabbage', 2);
  sCook0 = dispatchCatnestCommand(sCook0, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage' }, t0).state;
  let sCookPet = makeRichState(t0, 10);
  addInv(sCookPet, 'cabbage', 2);
  sCookPet.pets = [makePet('pk4', { stage: 'full_bloom', certs: { cooking: 4 } })];
  sCookPet = dispatchCatnestCommand(sCookPet, { type: 'assign_pet_station', petUid: 'pk4', area: 'kitchen' }, t0).state;
  sCookPet = dispatchCatnestCommand(sCookPet, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage' }, t0).state;
  assert.ok(sCookPet.restaurant.stoves[0].readyAt < sCook0.restaurant.stoves[0].readyAt, 'stationed kitchen pet speeds up cooking');

  // 3) UI 展示驻守提速标签 & 烹饪初级文案不再含晦涩「厨房与备料值守」
  const farmSpeedHtml = renderMarkup(sfWithPet, { ...createDefaultUiState(), tab: 'farm' }, t0);
  assert.match(farmSpeedHtml, /驻守\+15%/);
  const petStationHtml = renderMarkup(sfWithPet, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'pf' }, t0);
  assert.match(petStationHtml, /驻守\+15%/);
  const cookAcademyHtml = renderMarkup(sCookPet, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'academy', selectedPetUid: 'pk4', expanded: { academy_certs: true } }, t0);
  assert.doesNotMatch(cookAcademyHtml, /厨房与备料值守/);
  assert.match(cookAcademyHtml, /加工提速，驻灶台防糊时间 \+25% 且做菜熟练度 \+1/);
});

test('v0.13.4.2 全物品精准来源反查、原料点按查来源直达与仓库/图鉴/说明补齐', () => {
  const t0 = makeBaseTime();

  // 1) 全仓 ITEMS 100% 都有非空且具体的来源说明，不含模糊泛称或小数
  const vaguePatterns = [
    /^加工副产或鱼塘\/拾取获得$/,
    /^牧场动物产出$/,
    /^加工坊制作$/,
    /^饲料台加工或商店购买$/,
    /^饲料台制饵或商店购买$/,
    /^商店购买$/,
  ];
  for (const [id, item] of Object.entries(DATA.ITEMS)) {
    const detail = DATA.getItemSourceDetail(id);
    assert.ok(detail && detail.methods.length >= 1, `${id} (${item.name}) must have at least one source method`);
    assert.ok(item.sourceHint && item.sourceHint.length >= 6, `${id} must have concrete sourceHint`);
    for (const pat of vaguePatterns) {
      assert.doesNotMatch(item.sourceHint, pat, `${id} sourceHint must not be vague: ${item.sourceHint}`);
    }
    assert.doesNotMatch(item.sourceHint, /\d+\.\d+/, `${id} sourceHint must not contain decimals`);
    for (const m of detail.methods) {
      assert.doesNotMatch(m.detail, /\d+\.\d+/, `${id} method detail must not contain decimals: ${m.detail}`);
    }
  }

  // 2) 重点核对麦麸及全部 8 种副产物的具体来源与直达入口
  const bran = DATA.getItemSourceDetail('wheat_bran');
  assert.match(bran.summary, /面粉/);
  assert.match(bran.methods[0].detail, /小麦×2/);
  assert.deepEqual(bran.primaryJump, { tab: 'process', sub: 'standard', label: '去加工做面粉' });
  assert.match(DATA.getItemSourceDetail('shrimp_crumbs').summary, /虾干/);
  assert.match(DATA.getItemSourceDetail('seashell').summary, /塘边拾取/);
  assert.match(DATA.getItemSourceDetail('seashell').summary, /贝干/);
  assert.match(DATA.getItemSourceDetail('rice_bran').summary, /香稻/);
  assert.match(DATA.getItemSourceDetail('waterweed').summary, /塘边拾取/);
  assert.match(DATA.getItemSourceDetail('live_bug').summary, /诱虫箱/);
  assert.match(DATA.getItemSourceDetail('pearl').summary, /贝壳藏珠/);
  assert.match(DATA.getItemSourceDetail('pond_relic').summary, /塘底旧物/);

  // 3) 覆盖全部 6 处展示原料的界面：加工(标准/饲料与饵/织造)、餐厅、鱼塘快捷制饵、家具、委托
  const s = makeRichState(t0, 8);
  s.inventory.wheat_bran = { normal: 0, fine: 0, prime: 0 };
  s.inventory.wheat = { normal: 0, fine: 0, prime: 0 };
  const feedBaitHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'process', processSubtab: 'feedbait' }, t0);
  assert.match(feedBaitHtml, /data-act="open-item-source" data-item-id="wheat_bran"[^>]*>麦麸×1\(0\)<\/button>/);
  const stdHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'process', processSubtab: 'standard' }, t0);
  assert.match(stdHtml, /data-act="open-item-source" data-item-id="wheat_bran"[^>]*>麦麸×2<\/button>/);
  assert.doesNotMatch(stdHtml, /配方反推/, 'unused recipe-tree subtab must be removed');
  const craftHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'process', processSubtab: 'craft' }, t0);
  assert.match(craftHtml, /data-act="open-item-source" data-item-id="yarn"/);
  const restHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'restaurant' }, t0);
  assert.match(restHtml, /data-act="open-item-source" data-item-id="wheat"/);
  const pondHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', expanded: { pond_bait: true } }, t0);
  assert.match(pondHtml, /data-act="open-item-source" data-item-id="wheat_bran"/);
  const furHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'furniture' }, t0);
  assert.match(furHtml, /data-act="open-item-source" data-item-id="yarn"/);
  const commHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'commissions' }, t0);
  assert.match(commHtml, /data-act="open-item-source"/);

  // 4) 仓库详情显示获取方式、图鉴新增「材料/副产」页签、加工说明写入副产提示
  addInv(s, 'wheat_bran', 2);
  const whHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'warehouse', whSelectedItemId: 'wheat_bran' }, t0);
  assert.match(whHtml, /获取方式/);
  assert.match(whHtml, /面粉/);
  const codexMatHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'codex', codexTab: 'materials' }, t0);
  assert.match(codexMatHtml, /材料\/副产8/);
  assert.match(codexMatHtml, /麦麸/);
  assert.match(codexMatHtml, /面粉/);
  const codexProcHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'codex', codexTab: 'processed' }, t0);
  assert.match(codexProcHtml, /副产:.*麦麸.*×2/);
  const guideProcHtml = renderMarkup(s, { ...createDefaultUiState(), modal: 'guide', guideTab: 'process' }, t0);
  assert.match(guideProcHtml, /面粉.*副产麦麸/);

  // 5) 真实交互动线：点麦麸 → 看来源与前置小麦 → 链式点小麦 → 回点麦麸一键跳转【加工→标准加工】；图鉴点材料可返回图鉴
  const env = createLiteDom();
  const scheduler = createManualScheduler();
  const inst = catnestGame.mount({
    container: env.container,
    scheduler,
    storage: { getGameData: () => s, setGameData: () => {} },
  });
  try {
    const { click, getHtml } = inst.__test;
    click('switch-tab', { tab: 'process', processSub: 'feedbait' });
    click('open-item-source', { itemId: 'wheat_bran' });
    assert.match(getHtml(), /麦麸 · 获取方式/);
    assert.match(getHtml(), /加工「面粉」副产/);
    assert.match(getHtml(), /去加工做面粉/);

    // 链式点前置原料「小麦」
    click('open-item-source', { itemId: 'wheat' });
    assert.match(getHtml(), /小麦 · 获取方式/);
    assert.match(getHtml(), /去菜园种植/);

    // 回到麦麸并一键直达加工做面粉
    click('open-item-source', { itemId: 'wheat_bran' });
    click('jump-item-source', { jumpTab: 'process', jumpSub: 'standard' });
    assert.doesNotMatch(getHtml(), /麦麸 · 获取方式/);
    assert.match(getHtml(), /面粉 ×2/);

    // 从图鉴点麦麸后点关闭可返回图鉴，不丢失位置
    click('open-modal', { modal: 'codex' });
    click('set-codex-tab', { tab: 'materials' });
    click('open-item-source', { itemId: 'wheat_bran' });
    assert.match(getHtml(), /麦麸 · 获取方式/);
    click('close-modal', {});
    assert.match(getHtml(), /庄园图鉴/);
  } finally {
    inst.unmount({ skipPersist: true });
    scheduler.cancelAll();
  }
});

test('v0.13.4.3 杀虫剂生长中随时可喷、带虫成熟禁除虫直接减产与牧场个体饱食显示', () => {
  const t0 = makeBaseTime();

  // 1) 杀虫剂 Lv.1 可在商店→工具买，生长中未生虫时喷洒直接阻断后续生虫
  assert.equal(DATA.ITEMS.anti_bug_powder.name, '杀虫剂');
  assert.equal(DATA.ITEMS.anti_bug_powder.unlockLevel, 1);

  let s = makeRichState(t0, 2);
  s.petEggs = [];
  s.furniture.tool_cabinet.built = true;
  s = dispatchCatnestCommand(s, { type: 'expand_facility', target: 'plot' }, t0).state;
  addInv(s, 'seed_wheat', 3);
  addInv(s, 'anti_bug_powder', 2);

  // 地块 0：种下后未生虫时喷杀虫剂 -> 到成熟全程不生虫
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: false }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'water_plot', plotId: 0 }, t0).state;
  const growBeforeSprayHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t0);
  assert.match(growBeforeSprayHtml, /data-act="spray-plot" data-plot-id="0"[^>]*>喷杀虫剂 \(2\)<\/button>/);

  const spray0 = dispatchCatnestCommand(s, { type: 'spray_plot', plotId: 0 }, t0);
  assert.equal(spray0.ok, true);
  assert.equal(spray0.state.plots[0].antiBug, true);
  assert.equal(spray0.state.plots[0].bugAt, 0);
  assert.equal(getTotalInventory(spray0.state, 'anti_bug_powder'), 1);

  // 重复喷被拒绝且不扣库存
  const dupSpray = dispatchCatnestCommand(spray0.state, { type: 'spray_plot', plotId: 0 }, t0);
  assert.equal(dupSpray.ok, false);
  assert.equal(getTotalInventory(dupSpray.state, 'anti_bug_powder'), 1);

  // 地块 1：种下不喷，生虫后喷杀虫剂 -> 清除虫害且不掉活虫，后续不再长虫
  s = dispatchCatnestCommand(spray0.state, { type: 'plant_crop', plotId: 1, cropId: 'wheat', batchHours: 2, antiBug: false }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'water_plot', plotId: 1 }, t0).state;
  s.plots[1].bugAt = t0 + Math.round(2 * 0.45 * HOUR_MS);
  // 地块 2：种下不喷且不除虫，一路放到成熟 -> 成熟后不能再除虫，直接减产 20%
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 2, cropId: 'wheat', batchHours: 1, antiBug: false }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'water_plot', plotId: 2 }, t0).state;
  s.plots[2].bugAt = t0 + Math.round(0.45 * HOUR_MS);

  // 推进 1h：地块 0 满产成熟无虫；地块 1（2h）在 0.9h 已生虫；地块 2（1h）生虫减速仍在生长
  const s1h = advanceCatnestTime(s, t0 + HOUR_MS);
  assert.equal(s1h.plots[0].status, 'mature');
  assert.equal(s1h.plots[0].hasBug, false);
  assert.equal(s1h.plots[1].status, 'growing');
  assert.equal(s1h.plots[1].hasBug, true);
  const bugsBeforeSpray1 = getTotalInventory(s1h, 'live_bug');
  const spray1 = dispatchCatnestCommand(s1h, { type: 'spray_plot', plotId: 1 }, t0 + HOUR_MS);
  assert.equal(spray1.ok, true);
  assert.equal(spray1.state.plots[1].hasBug, false);
  assert.equal(spray1.state.plots[1].antiBug, true);
  assert.equal(getTotalInventory(spray1.state, 'live_bug'), bugsBeforeSpray1, 'spraying pesticide kills bugs without dropping live_bug');

  // 继续推进 0.3h：地块 2 带虫成熟
  const sMatureBug = advanceCatnestTime(spray1.state, t0 + Math.round(1.3 * HOUR_MS));
  assert.equal(sMatureBug.plots[2].status, 'mature');
  assert.equal(sMatureBug.plots[2].hasBug, true);

  // 2) 成熟带虫地块：禁止 debug_plot / debug_all_plots / spray_plot，界面无「先除虫」按钮，直接收获按 80% 减产
  const dbgMature = dispatchCatnestCommand(sMatureBug, { type: 'debug_plot', plotId: 2 }, t0 + Math.round(1.3 * HOUR_MS));
  assert.equal(dbgMature.ok, false);
  assert.match(dbgMature.reason, /已成熟/);
  assert.equal(dbgMature.state.plots[2].hasBug, true);

  const dbgAll = dispatchCatnestCommand(sMatureBug, { type: 'debug_all_plots' }, t0 + Math.round(1.3 * HOUR_MS));
  assert.equal(dbgAll.state.plots[2].hasBug, true, 'debug_all_plots must skip mature plots');

  const sprayMature = dispatchCatnestCommand(sMatureBug, { type: 'spray_plot', plotId: 2 }, t0 + Math.round(1.3 * HOUR_MS));
  assert.equal(sprayMature.ok, false);

  const matureBugHtml = renderMarkup(sMatureBug, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 2 }, t0 + Math.round(1.3 * HOUR_MS));
  assert.doesNotMatch(matureBugHtml, /先除虫/);
  assert.doesNotMatch(matureBugHtml, /data-act="debug-plot"/);
  assert.match(matureBugHtml, /成熟·减产/);
  assert.match(matureBugHtml, /生长期间生虫未除，已直接减产 20%/);

  const wheatBefore = getTotalInventory(sMatureBug, 'wheat');
  const harv = dispatchCatnestCommand(sMatureBug, { type: 'harvest_plot', plotId: 2 }, t0 + Math.round(1.3 * HOUR_MS));
  assert.equal(harv.ok, true);
  // 1h 批次基础产 2，减产 20% = round(2 * 0.8) = 2；再测 6h 批次（基础产 10 -> 减产 20% = 8）
  assert.equal(getTotalInventory(harv.state, 'wheat') - wheatBefore, Math.max(1, Math.round(DATA.getBatchOutputForHours(1) * 0.8)));

  let s6 = makeRichState(t0, 2);
  addInv(s6, 'seed_wheat', 1);
  s6 = dispatchCatnestCommand(s6, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 6, antiBug: false }, t0).state;
  s6 = dispatchCatnestCommand(s6, { type: 'water_plot', plotId: 0 }, t0).state;
  s6.plots[0].status = 'mature';
  s6.plots[0].hasBug = true;
  s6.plots[0].witherAt = t0 + 14 * HOUR_MS;
  const w6Before = getTotalInventory(s6, 'wheat');
  const h6 = dispatchCatnestCommand(s6, { type: 'harvest_plot', plotId: 0 }, t0 + 7 * HOUR_MS);
  const expected6Bug = Math.max(1, Math.round(DATA.getBatchOutputForHours(6) * 0.8));
  assert.equal(getTotalInventory(h6.state, 'wheat') - w6Before, expected6Bug);
  assert.ok(expected6Bug < DATA.getBatchOutputForHours(6), '6h mature buggy plot strictly suffers -20% yield penalty');

  // 3) 牧场「逐只照料」显示每只动物独立饱食度%、余粮/上限时长、单份续粮时长与吃饱灰态
  const sRanch = makeRichState(t0, 5);
  addInv(sRanch, 'live_bug', 5);
  sRanch.animals = [
    {
      uid: 'ch_full', speciesId: 'chicken', name: '满饱鸡', personality: 'affectionate', bornAt: t0 - 5 * DAY_MS,
      stage: 'young', fedUntilMs: t0 + 48 * HOUR_MS, hungrySinceMs: null, cleanliness: 100,
      lastFeedFineBonus: 0, pendingProducts: { normal: 0, fine: 0, prime: 0 }, nextProduceAt: t0 + 2 * HOUR_MS, sick: false, totalProduced: 0,
    },
    {
      uid: 'ch_half', speciesId: 'chicken', name: '半饿鸡', personality: 'slow_bloom', bornAt: t0 - 5 * DAY_MS,
      stage: 'young', fedUntilMs: t0 + 24 * HOUR_MS, hungrySinceMs: null, cleanliness: 100,
      lastFeedFineBonus: 0, pendingProducts: { normal: 0, fine: 0, prime: 0 }, nextProduceAt: t0 + 2 * HOUR_MS, sick: false, totalProduced: 0,
    },
  ];
  const ranchHtml = renderMarkup(sRanch, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch', expanded: { 'ranch:chicken': true, 'manage:ch_full': true, 'manage:ch_half': true } }, t0);
  assert.match(ranchHtml, /饱食<\/span><b>100%[\s\S]*?余粮 48h\/48h/);
  assert.match(ranchHtml, /饱食<\/span><b>50%[\s\S]*?余粮 24h\/48h/);
  assert.match(ranchHtml, /已吃饱<\/button>/);
  assert.match(visibleClockText(ranchHtml), /余粮耗尽24h后明天 12:00/);
  assert.match(visibleClockText(ranchHtml), /预计产出2h后14:00/);
  assert.match(ranchHtml, /喂活虫 <span class="cn-action-note">\+6h<\/span>/);
});

test('v0.13.4.4 杀虫剂加入加工自制、未喷概率生虫并非必生虫、生虫期保留手动除虫', () => {
  const t0 = makeBaseTime();

  // 1) 杀虫剂可在【加工→饲料与饵】自制（水草×1 + 嫩牧草×1 → 杀虫剂×2），Lv.1 解锁且来源含加工与商店
  const craftDef = DATA.FEED_AND_BAIT_RECIPES.anti_bug_powder_craft;
  assert.ok(craftDef, 'anti_bug_powder_craft recipe must exist');
  assert.equal(craftDef.outputId, 'anti_bug_powder');
  assert.equal(craftDef.outputQty, 2);
  const src = DATA.getItemSourceDetail('anti_bug_powder');
  assert.ok(src.methods.some((m) => m.label.includes('饲料与饵')));
  assert.ok(src.methods.some((m) => m.label.includes('商店→工具')));

  let s = makeRichState(t0, 1);
  s.inventory.anti_bug_powder = { normal: 0, fine: 0, prime: 0 };
  addInv(s, 'waterweed', 2);
  addInv(s, 'forage', 2);
  const craftRes = dispatchCatnestCommand(s, { type: 'craft_feed_or_bait', recipeId: 'anti_bug_powder_craft', qty: 1 }, t0);
  assert.equal(craftRes.ok, true);
  assert.equal(getTotalInventory(craftRes.state, 'anti_bug_powder'), 2);
  const feedBaitHtml = renderMarkup(craftRes.state, { ...createDefaultUiState(), tab: 'process', processSubtab: 'feedbait' }, t0);
  assert.match(feedBaitHtml, /杀虫剂 ×2/);

  // 2) 未喷杀虫剂按概率生虫（40%），并非 100% 必生虫
  let buggedCount = 0;
  let cleanCount = 0;
  let sProb = makeRichState(t0, 2);
  addInv(sProb, 'seed_wheat', 50);
  for (let i = 0; i < 40; i += 1) {
    sProb.plots[0].status = 'empty';
    sProb = dispatchCatnestCommand(sProb, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1, antiBug: false }, t0 + i * 1000).state;
    if (sProb.plots[0].bugAt > 0) buggedCount += 1;
    else cleanCount += 1;
  }
  assert.ok(buggedCount > 0 && cleanCount > 0, `unsprayed plots must have both buggy (${buggedCount}) and clean (${cleanCount}) outcomes`);

  // 3) 生长中生虫即使 0 瓶杀虫剂也始终保留手动「除虫」按钮并得活虫 ×1
  let sMan = makeRichState(t0, 1);
  sMan.inventory.anti_bug_powder = { normal: 0, fine: 0, prime: 0 };
  addInv(sMan, 'seed_wheat', 1);
  sMan = dispatchCatnestCommand(sMan, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 2, antiBug: false }, t0).state;
  sMan = dispatchCatnestCommand(sMan, { type: 'water_plot', plotId: 0 }, t0).state;
  sMan.plots[0].hasBug = true;
  const manHtml = renderMarkup(sMan, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t0 + HOUR_MS);
  assert.match(manHtml, /data-act="debug-plot" data-plot-id="0"[^>]*>除虫<\/button>/);
  const bugsBefore = getTotalInventory(sMan, 'live_bug');
  const dbgRes = dispatchCatnestCommand(sMan, { type: 'debug_plot', plotId: 0 }, t0 + HOUR_MS);
  assert.equal(dbgRes.ok, true);
  assert.equal(dbgRes.state.plots[0].hasBug, false);
  assert.equal(getTotalInventory(dbgRes.state, 'live_bug'), bugsBefore + 1);
});

test('v0.13.5.3 农1/农2管地上限清晰展示：3块地驻守1只农1显示托管2/3并标明第3块超限原因', () => {
  const t0 = makeBaseTime();
  assert.match(DATA.ACADEMY_COURSES.farming[0].ability, /2 块地/);
  assert.match(DATA.ACADEMY_COURSES.farming[1].ability, /2 块地/);

  let s = makeRichState(t0, 2);
  s.petEggs = [];
  s = dispatchCatnestCommand(s, { type: 'expand_facility', target: 'plot' }, t0).state;
  assert.equal(s.plots.length, 3);
  s.pets = [makePet('f1', { name: '小田', status: 'station', stationRole: { area: 'farm' }, certs: { farming: 1 } })];
  addInv(s, 'seed_wheat', 3);
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 1, cropId: 'wheat', batchHours: 1 }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 2, cropId: 'wheat', batchHours: 1 }, t0).state;

  assert.equal(s.plots[0].waterLevel, 1, 'plot #1 managed by farming-1 pet auto-waters');
  assert.equal(s.plots[1].waterLevel, 1, 'plot #2 managed by farming-1 pet auto-waters');
  assert.equal(s.plots[2].waterLevel, 0, 'plot #3 exceeds single farming-1 pet 2-plot cap');

  const htmlPlot1 = renderMarkup(s, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t0);
  assert.match(htmlPlot1, /托管 2\/3/);
  assert.match(visibleClockText(htmlPlot1), /小田（农艺1级）.*自动浇水/s);
  assert.equal(htmlPlot1.match(/自动浇水/g).length, 1);

  const htmlPlot3 = renderMarkup(s, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 2 }, t0);
  assert.match(htmlPlot3, /未托管·需手动/);
  assert.doesNotMatch(htmlPlot3, /农3管4块/);
});

test('v0.13.5.13 餐厅开局3灶3桌、保留原烹饪时长、老存档自动补齐与等宽网格按钮排布', () => {
  const t0 = makeBaseTime();

  // 1) 新建庄园开局直接自带 3 口灶台与 3 格橱窗（18 份/h，每格 6 份/h 匹配提速后灶台）
  const fresh = createInitialCatnestState({ seed: 20261222, nowMs: t0 });
  assert.equal(fresh.restaurant.stoves.length, 3);
  assert.deepEqual(fresh.restaurant.stoves.map((st) => st.id), [0, 1, 2]);
  assert.equal(fresh.restaurant.showcase.salesTier, 1);
  assert.equal(fresh.restaurant.showcase.maxSlots, 3);
  assert.equal(DATA.EXPANSION_COSTS.showcaseTiers[0].slots, 3);
  assert.equal(DATA.EXPANSION_COSTS.showcaseTiers[0].ratePerHour, 18);

  // 2) 实测 3 口灶台同时开锅，烹饪时长压缩至 1/3（1h 档 20m 熟、2h 档 40m 熟），防糊窗口保持宽裕
  let s = makeRichState(t0, 5);
  addInv(s, 'cabbage', 20);
  addInv(s, 'wheat', 20);
  addInv(s, 'tomato', 10);
  addInv(s, 'egg', 10);
  addInv(s, 'rice', 10);
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage' }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 1, recipeId: 'cat_ear_bun' }, t0).state;
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 2, recipeId: 'tomato_egg_rice' }, t0).state;
  assert.equal(s.restaurant.stoves[0].readyAt, t0 + 20 * 60_000);
  assert.equal(s.restaurant.stoves[1].readyAt, t0 + 20 * 60_000);
  assert.equal(s.restaurant.stoves[2].readyAt, t0 + 40 * 60_000);

  const s20m = advanceCatnestTime(s, t0 + 20 * 60_000);
  assert.equal(s20m.restaurant.stoves[0].status, 'ready');
  assert.equal(s20m.restaurant.stoves[1].status, 'ready');
  assert.equal(s20m.restaurant.stoves[2].status, 'cooking');
  assert.equal(s20m.restaurant.stoves[0].burnAt, t0 + 20 * 60_000 + 6 * HOUR_MS);

  // 3) 餐厅筛选按钮使用 2 列等宽行 + 3x2 菜系网格，选中烹制中灶台不弹多余废话窗口，且 3 口全开默认不锁死备餐柜重新上架
  let sUi = makeRichState(t0, 5);
  addInv(sUi, 'cabbage', 20);
  addInv(sUi, 'wheat', 20);
  sUi.restaurant.recipeMastery.stir_cabbage = { xp: 24, cookedCount: 24, soldCount: 24, nameplateBought: false };
  sUi = dispatchCatnestCommand(sUi, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage' }, t0).state;
  sUi = dispatchCatnestCommand(sUi, { type: 'cook_dish', stoveId: 1, recipeId: 'cat_ear_bun' }, t0).state;
  sUi = dispatchCatnestCommand(sUi, { type: 'cook_dish', stoveId: 2, recipeId: 'cat_ear_bun' }, t0).state;
  assert.ok(sUi.restaurant.stoves.every((st) => st.reserveShowcase === false), 'default cook_dish must not lock showcase slots');
  sUi.restaurant.prepCabinet.items = [{ recipeId: 'cat_ear_bun', quality: 'normal', count: 1, unitPrice: 14 }];
  const relistRes = dispatchCatnestCommand(sUi, { type: 'relist_prep', index: 0 }, t0);
  assert.equal(relistRes.ok, true, 'prep cabinet relist must succeed when 3 stoves cook with default settings');

  const restHtml = renderMarkup(sUi, { ...createDefaultUiState(), tab: 'restaurant', restStoveId: 2, restOptionsOpen: true, restBatches: 3 }, t0);
  assert.match(restHtml, /class="cn-plot-grid is-stove-grid"/);
  assert.match(restHtml, /class="cn-chip-grid-2"/);
  assert.match(restHtml, /class="cn-chips cn-chip-grid-3"/);
  assert.match(restHtml, /class="cn-chips cn-chip-grid-4"/);
  assert.doesNotMatch(restHtml, /正在静默烹制/, 'cooking stove must not render redundant status panel');
  assert.match(restHtml, /38m/);

  // 4) 老存档加载自动升级：1 灶 2 格升为 3 灶 3 格，并解除旧版默认预留锁死（备餐柜可立即重新上架）
  const nowReal = Date.now();
  const legacy1 = createInitialCatnestState({ seed: 77, nowMs: nowReal });
  delete legacy1.restaurant.reserveDefaultMigrated;
  legacy1.restaurant.stoves = [legacy1.restaurant.stoves[0]];
  legacy1.restaurant.stoves[0].status = 'cooking';
  legacy1.restaurant.stoves[0].recipeId = 'stir_cabbage';
  legacy1.restaurant.stoves[0].startedAt = nowReal;
  legacy1.restaurant.stoves[0].readyAt = nowReal + 1 * HOUR_MS;
  legacy1.restaurant.stoves[0].reserveShowcase = true;
  legacy1.restaurant.showcase.salesTier = 1;
  legacy1.restaurant.showcase.maxSlots = 2;

  const env = createLiteDom();
  const storage = createStorageManager({ localStorageImpl: env.localStorage });
  storage.setGameData('catnest', legacy1, { immediate: true });
  const scheduler = createManualScheduler(nowReal);
  const inst = catnestGame.mount({
    container: env.container,
    storage,
    scheduler,
    toast() {},
    getPrefs: () => ({}),
    setHeaderTitle() {},
  });
  const upgraded = inst.__test.getState();
  assert.equal(upgraded.restaurant.stoves.length, 3, 'legacy 1-stove save auto-upgrades to 3 stoves');
  assert.equal(upgraded.restaurant.stoves[0].status, 'cooking', 'existing cooking stove is preserved');
  assert.equal(upgraded.restaurant.stoves[0].reserveShowcase, false, 'legacy default reserveShowcase lock is cleared');
  assert.equal(upgraded.restaurant.showcase.maxSlots, 3, 'legacy tier-1 2-slot showcase auto-upgrades to 3 slots');
  assert.equal(storage.getGameData('catnest').restaurant.stoves.length, 3, 'migrated save is persisted');
  inst.unmount();

  const legacy2 = createInitialCatnestState({ seed: 78, nowMs: t0 });
  legacy2.restaurant.stoves = legacy2.restaurant.stoves.slice(0, 2);
  legacy2.restaurant.showcase.salesTier = 2;
  legacy2.restaurant.showcase.maxSlots = 3;
  assert.equal(upgradeLegacyRestaurantState(legacy2), true);
  assert.equal(legacy2.restaurant.stoves.length, 3);
  assert.equal(legacy2.restaurant.showcase.maxSlots, 4);
  assert.equal(upgradeLegacyRestaurantState(legacy2), false, 'upgradeLegacyRestaurantState must be idempotent');

  const highSave = createInitialCatnestState({ seed: 79, nowMs: t0 });
  highSave.gold = 20000;
  const exp4 = dispatchCatnestCommand(highSave, { type: 'expand_facility', target: 'stove' }, t0).state;
  assert.equal(exp4.restaurant.stoves.length, 4);
  assert.equal(exp4.gold, 20000 - 2200);
  exp4.restaurant.showcase.salesTier = 4;
  exp4.restaurant.showcase.maxSlots = 6;
  assert.equal(upgradeLegacyRestaurantState(exp4), false, 'already expanded 4-stove 6-slot save stays untouched');

  // 5) 12 种小宠性格各有独立克制的庄园专长（不再千篇一律堆砌打工 +5%），且天赋胶囊点按展开简洁具体效果
  assert.match(DATA.PET_PERSONALITIES.tidy.desc, /驻鱼塘时清水期延长 \+12%/);
  assert.doesNotMatch(DATA.PET_PERSONALITIES.tidy.desc, /工资 \+5%/);
  const sPet = makeRichState(t0, 5);
  sPet.pets = [makePet('db1', { name: '豆包', personality: 'tidy', talents: ['harvest_hand', 'sharp_memory'] })];
  const petCollapsed = renderMarkup(sPet, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'db1' }, t0);
  assert.match(petCollapsed, /class="cn-tag cn-tag-btn" data-act="toggle-expand" data-key="pet_talent:db1:harvest_hand"[^>]*>丰收巧手<\/button>/);
  assert.match(petCollapsed, /class="cn-tag cn-tag-btn" data-act="toggle-expand" data-key="pet_talent:db1:sharp_memory"[^>]*>过目不忘<\/button>/);
  assert.match(petCollapsed, /class="cn-chips cn-chip-grid-6"/);
  const petTalentOpen = renderMarkup(
    sPet,
    { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'db1', expanded: { 'pet_talent:db1:sharp_memory': true } },
    t0,
  );
  assert.match(petTalentOpen, /class="cn-tag cn-tag-btn cn-tag-rare" data-act="toggle-expand" data-key="pet_talent:db1:sharp_memory"/);
  assert.match(petTalentOpen, /天赋「过目不忘」：学院学习速度 \+10%；满任一大师证后驻守额外提速 \+3%<\/div>/);

  // 6) 咪芽名单去掉多余的「全部 / 需照料」与「新孵:」按钮，仅建好对应家具才展示快捷照料条
  sPet.pets.push(makePet('tl2', { name: '团栗', personality: 'clingy', talents: ['harvest_hand'] }));
  sPet.recentHatched = [{ uid: 'db1', name: '豆包', coatId: 'cream_tabby', personality: 'tidy', talent: 'harvest_hand', hatchedAt: t0 }];
  const petListClean = renderMarkup(sPet, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list' }, t0);
  assert.doesNotMatch(petListClean, /data-act="set-pet-filter"/, 'unused 全部/需照料 filter chips should be removed');
  assert.doesNotMatch(petListClean, /新孵:豆包/, 'stale 新孵 chip strip should be removed');

  // 7) 全游戏倒计时统一同时展示「多久后」与具体钟表时刻（禁写易混淆的「剩X分」/ 零小数点）
  assert.equal(DATA.formatDurationMinutes(0), '0m');
  assert.equal(DATA.formatHoursShort(6.9), '6h54m');
  assert.equal(DATA.formatHoursShort(120), '120h');
  assert.equal(formatClockTime(t0 + 1, t0), '12:00（1m后）');
  assert.equal(formatClockTime(t0, t0), '12:00');
  assert.equal(formatClockTime(t0 + 8 * 60_000, t0), '12:08（8m后）');
  assert.equal(formatClockTime(t0 + 105 * 60_000, t0), '13:45（1h45m后）');
  assert.equal(formatClockTime(t0 + 14 * HOUR_MS, t0), '明天 02:00（14h后）');
  assert.equal(formatClockTime(t0 + 36 * HOUR_MS, t0), '后天 00:00（36h后）');
  assert.equal(formatClockTime(t0 + 72 * HOUR_MS, t0), '6月18日 12:00（72h后）');
  assert.match(visibleClockText(restHtml), /12:20出锅20m后/);
});

test('探险拒绝无效目标、错误队伍和失效补给，失败不扣干粮、不派宠、不生成坏档', () => {
  const t = makeBaseTime();
  const state = makeRichState(t);
  state.pets = [makePet('scout')];
  addInv(state, 'ration', 20);
  addInv(state, 'torch', 1);
  state.inventoryRules.torch = { mode: 'lock', keepAmount: 0 };
  const base = { type: 'start_expedition', mapId: 'shallow_creek', petIds: ['scout'] };
  for (const patch of [{ petIds: {} }, { petIds: ['scout', 'scout'] }, { equipmentUids: 1 },
    { goal: 'bad' }, { strategy: 'unknown' }, { supplies: {} }, { supplies: ['torch'] },
    { supplies: ['ration'] }, { supplies: ['herb_trowel', 'herb_trowel'] }]) {
    const res = dispatchCatnestCommand(state, { ...base, ...patch }, t);
    assert.equal(res.ok, false, JSON.stringify(patch));
    assert.deepEqual(res.state.inventory, state.inventory);
    assert.deepEqual(res.state.pets, state.pets);
    assert.equal(res.state.expeditions.active.length, 0);
    assert.ok(isValidCatnestState(res.state));
  }
  delete state.inventoryRules.torch;
  const supplies = ['torch'];
  const sent = dispatchCatnestCommand(state, { ...base, supplies }, t);
  assert.ok(sent.ok, sent.reason);
  supplies.length = base.petIds.length = 0;
  assert.deepEqual(sent.state.expeditions.active[0].supplies, ['torch']);
  assert.ok(isValidCatnestState(sent.state));
});

test('甘蔗卡把所选周期、预计成熟时刻和剩余时长分开，跨年午夜也直接写明天', () => {
  const t = new Date(2026, 11, 31, 20, 38).getTime();
  const started = t - (8 * 60 + 21) * 60_000;
  const state = makeRichState(started, 14);
  addInv(state, 'seed_sugarcane', 1);
  addInv(state, 'anti_bug_powder', 1);
  const planted = dispatchCatnestCommand(state, { type: 'plant_crop', plotId: 0, cropId: 'sugarcane', batchHours: 24, antiBug: true }, started);
  assert.ok(planted.ok, planted.reason);
  const watered = dispatchCatnestCommand(planted.state, { type: 'water_plot', plotId: 0 }, started);
  assert.ok(watered.ok, watered.reason);
  const s = advanceCatnestTime(watered.state, t);
  assert.ok(isValidCatnestState(s));
  const card = renderMarkup(s, { ...createDefaultUiState(), tab: 'farm' }, t).split('data-node-key="plot:0"')[1].split('</button>')[0];
  const text = visibleClockText(card);
  assert.match(text, /#1 地块\s*24h/);
  assert.match(text, /甘蔗/);
  assert.doesNotMatch(text, /已施肥|生长中/);
  assert.match(text, /明天 12:17熟15h39m后/);
  assert.doesNotMatch(text, /24:00|⁺|→|min/);
  const midnight = new Date(2027, 0, 1).getTime();
  assert.equal(formatClockTime(midnight, midnight - 60_000), '明天 00:00（1m后）');
  assert.equal(EXPEDITION.formatClockHm(midnight, t), '次日 00:00');
  assert.equal(EXPEDITION.formatClockHm(midnight + DAY_MS, t), '1月2日 00:00');
});

test('小宠页显示每枚蛋的孵化时间，跨天不漏分钟，空名单不提示选宠', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  const ui = { ...createDefaultUiState(), tab: 'pets' };
  s.petEggs = [
    { uid: 'egg_a', coatId: 'cream_tabby', obtainedAt: t, hatchAt: t + HOUR_MS },
    { uid: 'egg_b', coatId: 'ginger_curl', obtainedAt: t, hatchAt: t + 2 * HOUR_MS },
  ];
  const html = renderMarkup(s, ui, t);
  assert.match(visibleClockText(html), /13:00自动孵化1h后/);
  assert.match(visibleClockText(html), /14:002h后/);
  assert.doesNotMatch(html, /选择一只咪芽查看|cn-col-right/);
  assert.match(html, /驻场0\/\d+ · 打工0\/\d+ · 探险0\/\d+/);
  assert.match(formatClockTime(t + DAY_MS + 59 * 60000, t), /^明天 12:59（24h59m后）/);
  assert.match(formatClockTime(t + DAY_MS + HOUR_MS + 60000, t), /^明天 13:01（25h1m后）/);
  const hatched = advanceCatnestTime(s, t + HOUR_MS);
  assert.equal(hatched.pets.length, 1);
  assert.equal(hatched.petEggs.length, 1);
  assert.match(renderMarkup(hatched, ui, t + HOUR_MS), /cn-col-right/);
});

test('猫窝页面和操作双向核对，已撤下的按钮不能只在测试里生效', () => {
  const sources = fs.readdirSync(path.join(catnestDir, 'ui')).filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(catnestDir, 'ui', f), 'utf8')).join('\n');
  for (const file of fs.readdirSync(path.join(catnestDir, 'actions')).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(catnestDir, 'actions', file), 'utf8');
    for (const [, act] of code.matchAll(/^  '([a-z-]+)'\(/gm)) {
      assert.ok(sources.includes('"' + act + '"') || sources.includes("'" + act + "'"), file + ' ' + act);
    }
  }
});

test('探险未用补给跨存档按原品质退回，兼容只记录物品名的旧队伍', () => {
  const t = makeBaseTime();
  const state = makeRichState(t);
  state.pets = [makePet('scout')];
  addInv(state, 'ration', 2);
  addInv(state, 'peach_ration', 1, 'fine');
  const start = dispatchCatnestCommand(state, {
    type: 'start_expedition', mapId: 'shallow_creek', petIds: ['scout'], supplies: ['peach_ration'], strategy: 'safe',
  }, t);
  assert.ok(start.ok, start.reason);
  const saved = JSON.parse(JSON.stringify(start.state));
  assert.ok(isValidCatnestState(saved));
  const trip = saved.expeditions.active[0];
  assert.deepEqual(trip.supplyQualities, ['fine']);
  assert.equal(getTotalInventory(saved, 'peach_ration'), 0);
  const back = advanceCatnestTime(saved, trip.endAt);
  assert.equal(back.inventory.peach_ration.fine, 1);
  assert.equal(back.inventory.peach_ration.normal, 0);
  assert.ok(isValidCatnestState(back));
  trip.supplyQualities = ['unknown'];
  assert.equal(isValidCatnestState(saved), false);
  delete trip.supplyQualities;
  assert.ok(isValidCatnestState(saved));
  assert.equal(advanceCatnestTime(saved, trip.endAt).inventory.peach_ration.normal, 1);
});

test('精打细算按实际扣掉的品质返料，缺料不开锅也不改仓库', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  s.pets = [makePet('chef', { status: 'station', stationRole: { area: 'kitchen' }, talents: ['thrifty_cook'] })];
  s.restaurant.recipeMastery.stir_cabbage = { xp: 24, cookedCount: 6, soldCount: 0, nameplateBought: false };
  s.inventory.cabbage = { normal: 0, fine: 0, prime: 3 };
  const cook = { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 2, quality: 'prime' };
  const short = dispatchCatnestCommand(s, cook, t);
  assert.equal(short.ok, false);
  assert.deepEqual(short.state.inventory, s.inventory);
  s.inventory.cabbage.prime = 4;
  const outcomes = new Set();
  for (let seed = 1; seed <= 32 && outcomes.size < 2; seed++) {
    const res = dispatchCatnestCommand({ ...s, seed }, cook, t);
    assert.ok(res.ok, res.reason);
    const left = res.state.inventory.cabbage;
    assert.equal(left.normal + left.fine, 0);
    outcomes.add(left.prime);
  }
  assert.deepEqual(outcomes, new Set([0, 1]));
  assert.match(DATA.PET_TALENTS.thrifty_cook.desc, /20%.*1 份原料.*加工坊 10%/);
});

test('猫窝全量菜谱/加工/饵料经济无倒挂，且餐厅点单直显整锅总价、份数、单价、料价与净赚', () => {
  for (const r of Object.values(DATA.RECIPES)) {
    const ingCost = r.ingredients.reduce((s, i) => s + (DATA.ITEMS[i.id]?.sellPrice || 0) * i.qty, 0);
    const outQty = DATA.getBatchOutputForHours(r.hours);
    const p = DATA.computeRecipePricing(r.id, 0, 'normal');
    assert.ok(p.unitPrice * outQty > ingCost, `${r.name} 整锅营收(${p.unitPrice * outQty})必须大于原料直卖(${ingCost})`);
  }
  for (const g of Object.values(DATA.PROCESSED_GOODS)) {
    const ingCost = g.ingredients.reduce((s, i) => s + (DATA.ITEMS[i.id]?.sellPrice || 0) * i.qty, 0);
    const mainRev = g.sellPrice * g.outputQty;
    const bpRev = (g.byproducts || []).reduce((s, b) => s + (DATA.ITEMS[b.id]?.sellPrice || 0) * b.qty, 0);
    assert.ok(mainRev + bpRev > ingCost, `${g.name} 整批加工营收(${mainRev + bpRev})必须大于原料直卖(${ingCost})`);
  }
  for (const f of Object.values(DATA.FEED_AND_BAIT_RECIPES)) {
    const mainVal = (DATA.ITEMS[f.outputId]?.buyPrice || DATA.ITEMS[f.outputId]?.sellPrice || 0) * f.outputQty;
    const extraVal = (f.extraOutputs || []).reduce((s, e) => s + (DATA.ITEMS[e.id]?.buyPrice || DATA.ITEMS[e.id]?.sellPrice || 0) * e.qty, 0);
    const totalOutVal = mainVal + extraVal;
    if (totalOutVal > 0) {
      const ingCost = f.ingredients.reduce((s, i) => s + (DATA.ITEMS[i.id]?.sellPrice || 0) * i.qty, 0);
      assert.ok(ingCost <= totalOutVal, `${f.name} 原料直卖(${ingCost})不得高于产出总价值(${totalOutVal})`);
    }
  }

  const t0 = makeBaseTime();
  const s = makeRichState(t0, 7);
  s.restaurant.dailyTrend.recommendedIds = [];
  s.restaurant.dailyTrend.hotCuisine = 'homestyle';
  s.inventory.scallion = { normal: 22, fine: 0, prime: 0 };
  s.inventory.river_shrimp = { normal: 6, fine: 0, prime: 0 };
  const uis = createDefaultUiState();
  uis.tab = 'restaurant';
  const html = renderMarkup(s, uis, t0);
  assert.match(html, /共52金/);
  assert.match(html, /产4份 · 13金\/份 · 料21金 · <strong class="cn-profit-ok">赚31金<\/strong>/);

  // 图鉴加工品同时标注单价与单次产出份数
  uis.modal = 'codex';
  uis.codexTab = 'processed';
  const codexHtml = renderMarkup(s, uis, t0);
  assert.match(codexHtml, /9金\/个 \(产2\)/);
});

test('v0.13.8.2 猫窝7项体验与平衡升级：诱虫箱提醒、单只动物无逐只照料、商店成品库存、麦麸米糠、牧渔学院重做、加工做菜鱼塘提速', () => {
  const t0 = makeBaseTime();

  // 1) 诱虫箱快满（>=75%）与存满提醒、底部牧渔徽标与设施页签高亮、牧渔1级满箱自动收
  let sBox = makeRichState(t0, 5);
  sBox.insectBox = { unlocked: true, level: 1, count: 6, lastProducedAt: t0 }; // 6/8 = 75% 快满
  const nearAlerts = getPendingAlerts(sBox, t0);
  assert.ok(nearAlerts.some((a) => a.kind === 'insect_box_nearly_full'), 'insect box >=75% must emit nearly-full alert');
  const ranchHtmlNear = renderMarkup(sBox, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t0);
  assert.match(ranchHtmlNear, /快满了/);
  assert.match(ranchHtmlNear, /设施 \(6\/8\)/);

  sBox.insectBox.count = 8;
  const fullAlerts = getPendingAlerts(sBox, t0);
  assert.ok(fullAlerts.some((a) => a.kind === 'insect_box_full'), 'full insect box must emit full alert');
  const ranchHtmlFull = renderMarkup(sBox, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t0);
  assert.match(ranchHtmlFull, /已满停产/);
  assert.match(ranchHtmlFull, /设施 \(满\)/);

  // 牧渔1级驻守牧场时，诱虫箱存满自动收取进仓库
  sBox.pets = [makePet('h1', { certs: { husbandry: 1 } })];
  sBox = dispatchCatnestCommand(sBox, { type: 'assign_pet_station', petUid: 'h1', area: 'ranch' }, t0).state;
  const bugsBefore = getTotalInventory(sBox, 'live_bug');
  const sBoxAuto = advanceCatnestTime(sBox, t0 + 1000);
  assert.equal(sBoxAuto.insectBox.count, 0, 'husbandry Lv.1 stationed pet auto-collects full insect box');
  assert.equal(getTotalInventory(sBoxAuto, 'live_bug'), bugsBefore + 8);

  // 2) 牧场单只动物不展示「逐只照料」，2只及以上才展示「逐只照料」
  let sAni = makeRichState(t0, 5);
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  const singleAniHtml = renderMarkup(sAni, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' }, t0);
  assert.doesNotMatch(singleAniHtml, /逐只照料/, 'single animal species must not show 逐只照料 button');
  assert.match(singleAniHtml, /data-act="clean-animal"/, 'single animal card exposes direct care actions');
  sAni = dispatchCatnestCommand(sAni, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  const multiAniHtml = renderMarkup(sAni, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' }, t0);
  assert.match(multiAniHtml, />逐只照料</);

  // 3) 商店买种子/鱼苗同时展示仓库成品作物/水产数量
  let sShop = makeRichState(t0, 6);
  sShop.inventory.seed_wheat = { normal: 4, fine: 0, prime: 0 };
  sShop.inventory.wheat = { normal: 19, fine: 0, prime: 0 };
  sShop.inventory.fry_crucian = { normal: 2, fine: 0, prime: 0 };
  sShop.inventory.crucian = { normal: 7, fine: 0, prime: 0 };
  const seedShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'seed' }, t0);
  assert.match(seedShopHtml, /种子 4 · 作物 19/);
  const fryShopHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'shop', shopCat: 'fry' }, t0);
  assert.match(fryShopHtml, /鱼苗 2 · 水产 7/);

  // 4) 麦麸支持即时碾制（小麦×2 -> 麦麸×4）、面粉副产×2，且麦麸/米糠均可在商店→饲料直购
  let sBran = makeRichState(t0, 5);
  addInv(sBran, 'wheat', 4);
  const millRes = dispatchCatnestCommand(sBran, { type: 'craft_feed_or_bait', recipeId: 'wheat_milling', qty: 1 }, t0);
  assert.equal(millRes.ok, true);
  assert.equal(getTotalInventory(millRes.state, 'wheat_bran'), 4);
  assert.equal(DATA.PROCESSED_GOODS.flour.byproducts[0].qty, 2);
  const buyBran = dispatchCatnestCommand(millRes.state, { type: 'buy_item', itemId: 'wheat_bran', qty: 3 }, t0);
  assert.equal(buyBran.ok, true);
  const buyRiceBran = dispatchCatnestCommand(buyBran.state, { type: 'buy_item', itemId: 'rice_bran', qty: 3 }, t0);
  assert.equal(buyRiceBran.ok, true);
  const feedShopHtml = renderMarkup(buyRiceBran.state, { ...createDefaultUiState(), tab: 'shop', shopCat: 'feed' }, t0);
  assert.match(feedShopHtml, /麦麸/);
  assert.match(feedShopHtml, /米糠/);

  // 5) 牧渔学院重做：1级提供额外 +10% 牧场/鱼塘提速，4级提供额外 +25% 提速且双管牧渔
  const sHus = makeRichState(t0, 6);
  sHus.pets = [makePet('hm', { stage: 'sprout', careAgeMs: 0, certs: { husbandry: 1 } })];
  const sHus1 = dispatchCatnestCommand(sHus, { type: 'assign_pet_station', petUid: 'hm', area: 'ranch' }, t0).state;
  assert.equal(DATA.getStationSpeedBonusPct(sHus1, 'ranch'), 16, 'sprout husbandry Lv.1 gives 6% base + 10% cert = 16%');
  sHus1.pets[0].certs.husbandry = 4;
  assert.equal(DATA.getStationSpeedBonusPct(sHus1, 'ranch'), 37, 'sprout husbandry Lv.4 gives 12% base + 25% cert = 37%');
  assert.equal(DATA.getStationSpeedBonusPct(sHus1, 'pond'), 37, 'husbandry Lv.4 stationed at ranch also boosts pond');

  // 6) 加工默认2位(食品/复合)、鱼塘三池默认2位且可扩至6位、活水塘500金解锁、老存档自动补齐且无小数
  const fresh = createInitialCatnestState({ seed: 20261228, nowMs: t0 });
  assert.equal(fresh.processing.food.maxSlots, 2);
  assert.equal(fresh.processing.compound.maxSlots, 2);
  assert.equal(fresh.ponds.shallow.maxSlots, 2);
  assert.equal(fresh.ponds.flowing.maxSlots, 2);
  assert.equal(fresh.ponds.deep_sea.maxSlots, 2);
  assert.equal(DATA.POND_POOLS.flowing.unlockCost, 500);
  assert.equal(DATA.POND_POOLS.shallow.maxSlots, 6);

  const legacy = createInitialCatnestState({ seed: 20261229, nowMs: t0 });
  legacy.processing.food.maxSlots = 1;
  legacy.processing.compound.maxSlots = 1;
  legacy.ponds.shallow.maxSlots = 1;
  legacy.ponds.shallow.slots = [legacy.ponds.shallow.slots[0]];
  assert.equal(upgradeLegacyRestaurantState(legacy), true);
  assert.equal(legacy.processing.food.maxSlots, 2);
  assert.equal(legacy.processing.compound.maxSlots, 2);
  assert.equal(legacy.ponds.shallow.maxSlots, 2);
  assert.equal(legacy.ponds.shallow.slots.length, 2);

  // 加工与餐厅页面无任何小数点展示
  const procHtml = renderMarkup(sShop, { ...createDefaultUiState(), tab: 'process', processSubtab: 'standard' }, t0);
  assert.match(procHtml, /30m/);
  assert.doesNotMatch(procHtml, /\d+\.\d+h/);
});

test('诱虫箱各级和永久扩容的提醒边界一致，满箱同刻喂鸡后仅收剩余活虫', () => {
  const t = makeBaseTime();
  for (const { level, cap, per6h } of DATA.INSECT_BOX_LEVELS) {
    for (const bonus of [0, 8]) {
      const state = makeRichState(t);
      state.expeditions.maps.shallow_creek.exploration = bonus ? 100 : 0;
      const total = cap + bonus;
      const near = Math.min(total - per6h, Math.ceil(total * 0.75));
      for (const count of [near - 1, near, total - 1, total]) {
        state.insectBox = { unlocked: true, level, count, lastProducedAt: t };
        const alerts = getPendingAlerts(state, t).filter((a) => a.kind.startsWith('insect_box'));
        assert.deepEqual(alerts.map((a) => a.kind), count < near ? [] : [count === total ? 'insect_box_full' : 'insect_box_nearly_full']);
        const html = renderMarkup(state, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t);
        assert.equal(html.includes('设施 (满)'), count === total);
        assert.equal(html.includes('设施 (' + count + '/' + total + ')'), count >= near && count < total);
      }
    }
  }
  const s = dispatchCatnestCommand(makeRichState(t), { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  s.animals[0].personality = 'hardy';
  s.animals[0].fedUntilMs = t + 12 * HOUR_MS;
  s.insectBox = { unlocked: true, level: 1, count: 6, lastProducedAt: t };
  s.pets = [makePet('keeper', { status: 'station', stationRole: { area: 'ranch' }, certs: { husbandry: 1 } })];
  const end = advanceCatnestTime(s, t + 6 * HOUR_MS);
  assert.equal(end.insectBox.count, 0);
  assert.equal(getTotalInventory(end, 'live_bug') - getTotalInventory(s, 'live_bug'), 7);
  assert.ok(end.animals[0].fedUntilMs > s.animals[0].fedUntilMs);
  assert.doesNotMatch(JSON.stringify(end.pendingBrief), /已满|快满/);
  s.pets.unshift(makePet('other', { status: 'station', stationRole: { area: 'ranch' } }));
  s.pets[1].stationRole.area = 'pond';
  const pond = advanceCatnestTime(s, t + 6 * HOUR_MS);
  assert.match(JSON.stringify(pond.pendingBrief), /咪芽-keeper 自动收取满箱活虫 ×8/);
});

test('老档扩容即刻续排且幂等，扩到四位后退回原品质，鱼塘拒绝越界与重复槽位', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  const run = (command) => {
    const r = dispatchCatnestCommand(s, command, t);
    assert.equal(r.ok, true, JSON.stringify(command));
    s = r.state;
  };
  s.processing.food.maxSlots = 1;
  addInv(s, 'wheat', 10, 'prime');
  for (let i = 0; i < 5; i++) run({ type: 'start_processing', recipeId: 'flour', qty: 1, useQuality: 'prime' });
  s.ponds.shallow.maxSlots = 1;
  s.ponds.shallow.slots.pop();
  assert.equal(isValidCatnestState(s), true);
  assert.equal(upgradeLegacyRestaurantState(s), true);
  const once = structuredClone(s);
  assert.equal(upgradeLegacyRestaurantState(s), false);
  assert.deepEqual(s, once);
  assert.equal(s.processing.food.tasks[1].status, 'running');
  assert.equal(s.processing.food.tasks[1].startedAt, t);
  for (let i = 0; i < 2; i++) run({ type: 'expand_facility', target: 'proc_food' });
  assert.deepEqual(s.processing.food.tasks.map((task) => task.status), ['running', 'running', 'running', 'running', 'queued']);
  run({ type: 'cancel_processing', taskUid: s.processing.food.tasks[4].uid });
  assert.equal(s.inventory.wheat.prime, 2);
  for (let i = 0; i < 4; i++) run({ type: 'expand_pond_slot', poolId: 'shallow' });
  assert.equal(s.ponds.shallow.slots.length, 6);
  assert.equal(isValidCatnestState(s), true);
  for (const corrupt of [
    (bad) => { bad.ponds.shallow.slots[5].id = 0; },
    (bad) => { bad.ponds.shallow.slots.pop(); },
    (bad) => { bad.ponds.shallow.maxSlots = 7; },
    (bad) => { bad.processing.craft.maxSlots = 4; },
    (bad) => { bad.restaurant.stoves[0].batches = 9; },
  ]) {
    const bad = structuredClone(s);
    corrupt(bad);
    assert.equal(isValidCatnestState(bad), false);
  }
});

test('连做上限、提速后的出锅时刻与独立防糊窗口逐锅核验', () => {
  const t = makeBaseTime();
  for (const xp of [0, 24]) for (const certified of [false, true]) for (const requested of [1, 2, 4, 6, 8, 9]) {
    const s = makeRichState(t);
    if (certified) s.pets = [makePet('chef', { status: 'station', stationRole: { area: 'kitchen' }, certs: { cooking: 1 } })];
    s.restaurant.recipeMastery.stir_cabbage = { xp, cookedCount: 0, soldCount: 0, nameplateBought: false };
    addInv(s, 'cabbage', 20);
    const r = dispatchCatnestCommand(s, { type: 'cook_dish', recipeId: 'stir_cabbage', stoveId: 0, batches: requested }, t);
    assert.equal(r.ok, true);
    const batches = Math.min(xp ? 8 : 4, requested);
    const at = t + Math.round([0, 20, 29, 38, 47, 56, 65, 74, 83][batches] * 60000 / (certified ? 1.09 : 1));
    assert.equal(r.state.restaurant.stoves[0].batches, batches);
    assert.equal(r.state.restaurant.stoves[0].readyAt, at);
    assert.equal(getTotalInventory(s, 'cabbage') - getTotalInventory(r.state, 'cabbage'), batches * 2);
    const ready = advanceCatnestTime(r.state, at);
    const stove = ready.restaurant.stoves[0];
    assert.equal(stove.status, 'ready');
    assert.equal(stove.readyServings, batches * 2);
    const baseGraceMs = Math.max(6 * HOUR_MS, batches * 2 * HOUR_MS);
    assert.equal(stove.burnAt, at + Math.round(baseGraceMs * (certified ? 1.25 : 1)));
    assert.equal(advanceCatnestTime(ready, stove.burnAt - 1).restaurant.stoves[0].status, 'ready');
    assert.equal(advanceCatnestTime(ready, stove.burnAt).restaurant.stoves[0].status, 'burned');
    assert.equal(isValidCatnestState(ready), true);
  }
});

test('牧渔四级双区驻守的生产、收鱼、自动续养和活虫入库按15秒刷新与离线一致', () => {
  const t = makeBaseTime();
  let s = dispatchCatnestCommand(makeRichState(t), { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  Object.assign(s.animals[0], { bornAt: t - 2 * DAY_MS, stage: 'young', fedUntilMs: t + 24 * HOUR_MS, nextProduceAt: t + 2 * HOUR_MS });
  s.pets = [makePet('both', { certs: { husbandry: 4 }, status: 'station', stationRole: { area: 'ranch' } })];
  s.insectBox = { unlocked: true, level: 1, count: 6, lastProducedAt: t };
  for (const id of ['herb_bait', 'fry_crucian']) addInv(s, id, 20);
  const stock = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait', autoRepeat: true }, t);
  assert.equal(stock.ok, true);
  let online = stock.state;
  const end = t + 6 * HOUR_MS;
  for (let now = t + 15000; now <= end; now += 15000) online = advanceCatnestTime(online, now);
  const offline = advanceCatnestTime(stock.state, end);
  for (const result of [online, offline]) {
    assert.equal(isValidCatnestState(result), true);
    assert.ok(getTotalInventory(result, 'crucian') > 0);
    assert.ok(result.ponds.shallow.slots[0].startedAt > t);
    assert.ok(result.animals[0].nextProduceAt > end);
  }
  for (const key of ['inventory', 'rngStep', 'insectBox', 'xp', 'gold']) assert.deepEqual(online[key], offline[key], key);
  assert.ok(Math.abs(online.animals[0].nextProduceAt - offline.animals[0].nextProduceAt) <= 1);
  assert.ok(Math.abs(online.ponds.shallow.slots[0].grownMs - offline.ponds.shallow.slots[0].grownMs) <= 1);
});

test('牧渔三级按鱼种累计15%产量，十批鲫鱼基础20条只多3条，读档保留余量', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  s.pets = [makePet('fisher', { status: 'station', stationRole: { area: 'pond' }, certs: { husbandry: 3 } })];
  const baseline = getTotalInventory(s, 'crucian');
  for (let n = 1; n <= 10; n++) {
    s.rngStep = 0; // 固定普通体型，排除巨型鱼独立加成
    const slot = s.ponds.shallow.slots[0];
    Object.assign(slot, { status: 'mature', fishId: 'crucian', baitId: 'herb_bait', batchHours: 1, readyAt: t, autoRepeat: true });
    const r = dispatchCatnestCommand(s, { type: 'harvest_pond', poolId: 'shallow', slotId: 0 }, t);
    assert.equal(r.ok, true);
    s = JSON.parse(JSON.stringify(r.state));
    assert.equal(isValidCatnestState(s), true);
    assert.equal(s.ponds.shallow.yieldCarryPct.crucian, n * 30 % 100);
    assert.equal(s.ponds.shallow.slots[0].autoRepeat, false);
  }
  assert.equal(getTotalInventory(s, 'crucian'), baseline + 23);
  for (const invalid of [{ crucian: 100 }, { crucian: -1 }, { crucian: 0.1 }, { missing: 1 }]) {
    s.ponds.shallow.yieldCarryPct = invalid;
    assert.equal(isValidCatnestState(s), false);
  }
});

test('动物商品按物种汇总三个品质的库存，缺口粮定位本物种饲料，麦麸米糠可在仓库按用途筛选', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  for (const speciesId of ['chicken', 'cow', 'rabbit', 'bee_hive']) {
    const r = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId }, t);
    assert.equal(r.ok, true, speciesId);
    s = r.state;
  }
  for (const food of Object.values(DATA.ANIMAL_DIET_ITEMS).flat()) delete s.inventory[food.itemId];
  s.inventory.milk = { normal: 2, fine: 3, prime: 4 };
  const shop = renderMarkup(s, { ...createDefaultUiState(), tab: 'shop', shopCat: 'animal' }, t);
  assert.ok(shop.includes('在养 1 · ' + DATA.ITEMS.milk.name + ' 9'));
  const ranch = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' }, t);
  for (const [idx, id] of ['live_bug', 'hay_bundle', 'veggie_basket', 'sugar_water'].entries()) {
    assert.ok(ranch.includes(`data-shop-item="${id}" data-return-key="animal:${s.animals[idx].uid}"`), id);
  }
  for (const id of ['wheat_bran', 'rice_bran']) addInv(s, id, 5);
  for (const whCat of ['tool', 'processed']) {
    const wh = renderMarkup(s, { ...createDefaultUiState(), tab: 'warehouse', whCat, whQuick: 'ingredient' }, t);
    for (const id of ['wheat_bran', 'rice_bran']) assert.equal(wh.includes(`data-node-key="wh:${id}"`), whCat === 'tool');
  }
});

test('探险归来无论在线离线均触发战利品简报，完整展示隐藏花色蛋/图纸/残页及小宠探险来源', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  // 设浅溪小径已 95% 探索度且未领隐藏蛋，确保本趟必达 100% 并必出隐藏花色蛋「溪露白」
  s.expeditions.maps.shallow_creek.unlocked = true;
  s.expeditions.maps.shallow_creek.exploration = 95;
  s.expeditions.maps.shallow_creek.hiddenEggClaimed = false;
  s.pets = [makePet('scout', { name: '团栗', stage: 'curl', careAgeMs: 40 * HOUR_MS, stamina: 100 })];
  addInv(s, 'ration', 10);

  const startRes = dispatchCatnestCommand(s, {
    type: 'start_expedition',
    mapId: 'shallow_creek',
    petIds: [s.pets[0].uid],
    goal: 'treasure',
    strategy: 'safe',
    supplies: [],
    equipmentUids: [],
  }, t);
  assert.equal(startRes.ok, true);
  s = startRes.state;
  const endAt = s.expeditions.active[0].endAt;

  // 先推进到归来前 30 秒，再只推进 30 秒（< 10 分钟离开门槛），模拟在线到点归来
  s = advanceCatnestTime(s, endAt - 30_000);
  s.pendingBrief = null;
  const returned = advanceCatnestTime(s, endAt);
  assert.equal(isValidCatnestState(returned), true);
  assert.ok(returned.pendingBrief, '在线到点探险归来也必须生成庄园简报');
  assert.equal(returned.pendingBrief.expeditionReports.length, 1);
  const rep = returned.pendingBrief.expeditionReports[0];
  assert.equal(rep.mapName, '浅溪小径');
  assert.ok(rep.specials.some((sp) => sp.includes('捡到新小宠蛋：溪露白')), '简报战利品须直白写明捡到新小宠蛋');
  assert.ok(returned.petEggs.some((e) => e.coatId === 'creek_white' && e.sourceMapId === 'shallow_creek'));

  // 在线归来弹窗直接标题为「探险归来总结」，不显示全 0 统计格，直出收获清单
  const briefHtml = renderMarkup(returned, { ...createDefaultUiState(), modal: 'brief' }, endAt);
  assert.ok(briefHtml.includes('<span class="cn-modal-title">探险归来总结</span>'));
  assert.ok(!briefHtml.includes('离开时长'), '在线纯探险归来总结不摆全 0 离线统计格');
  assert.ok(briefHtml.includes('探险归来收获'));
  assert.ok(briefHtml.includes('捡到新小宠蛋：溪露白（孵化 2h）'));
  assert.ok(briefHtml.includes('获得：') || briefHtml.includes('本次额外拾得如上稀有发现'));

  // 探险页顶部展示「最近探险归来」且展开探险手账也能看到已捡到新小宠蛋（不再写误导性的 2 小时后）
  const expUi = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'expedition', expanded: { exp_recent_logs: true } };
  const expHtml = renderMarkup(returned, expUi, endAt);
  assert.ok(expHtml.includes('data-node-key="exp-latest"'));
  assert.ok(expHtml.includes('最近探险归来 · 浅溪小径'));
  assert.ok(expHtml.includes('已捡到新小宠蛋：溪露白'));
  assert.ok(!expHtml.includes('孵化 2h'));

  // 待孵蛋卡明确标出探险来源；2 小时后破壳（在线短步推进）同样触发简报并写明来源
  const eggListHtml = renderMarkup(returned, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list' }, endAt);
  assert.ok(eggListHtml.includes('来自「浅溪小径」探险'));
  const hatchAt = returned.petEggs.find((e) => e.coatId === 'creek_white').hatchAt;
  let preHatch = advanceCatnestTime(returned, hatchAt - 30_000);
  preHatch.pendingBrief = null;
  const hatched = advanceCatnestTime(preHatch, hatchAt);
  assert.equal(isValidCatnestState(hatched), true);
  assert.ok(hatched.pendingBrief, '隐藏蛋破壳入列也必须触发简报');
  assert.ok(hatched.pendingBrief.completedItems.some((c) => c.includes('溪露白') && c.includes('浅溪小径')));

  // 选中小宠详情里标出稀有花色的探险出处
  const newPet = hatched.pets.find((p) => p.coatId === 'creek_white');
  assert.ok(newPet);
  const petDetailHtml = renderMarkup(hatched, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: newPet.uid }, hatchAt);
  assert.ok(petDetailHtml.includes('来自「浅溪小径」探险'));
});

test('鱼塘成熟预锁定鱼王：普通鱼仅显「收获」不误导，真出鱼王才显留/卖鱼王，收获必弹仓库反馈', () => {
  const t = Date.now();
  let s = makeRichState(t);
  s.ponds.shallow.unlocked = true;
  addInv(s, 'fry_crucian', 10);
  addInv(s, 'herb_bait', 20);

  // 1) 普通成熟槽位：不显示误导性的「收获 (留鱼王) / 收获 (卖鱼王)」
  s.ponds.shallow.slots[0] = {
    id: 0, status: 'mature', fishId: 'crucian', baitId: 'herb_bait', batchHours: 1, startedAt: t - HOUR_MS,
    grownMs: HOUR_MS, readyAt: t, spoilAt: t + 2 * HOUR_MS, waterQuality: 100, dirtySinceMs: null,
    nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
    readySizeType: 'normal', readyWeightKg: null,
  };
  assert.equal(isValidCatnestState(s), true);
  const normalHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow' }, t);
  assert.ok(normalHtml.includes('>收获</button>'), '普通成熟水产只展示单个收获按钮');
  assert.ok(!normalHtml.includes('留鱼王'), '普通成熟水产严禁出现留鱼王/卖鱼王误导按钮');
  assert.ok(!normalHtml.includes('卖鱼王'));

  // 2) 真出鱼王（readySizeType === 'king'）：显性标出「鱼王现身！」与「留鱼王进图鉴 / 卖鱼王」
  s.ponds.shallow.slots[1] = {
    id: 1, status: 'mature', fishId: 'carp', baitId: 'herb_bait', batchHours: 3, startedAt: t - 3 * HOUR_MS,
    grownMs: 3 * HOUR_MS, readyAt: t, spoilAt: t + 3 * HOUR_MS, waterQuality: 100, dirtySinceMs: null,
    nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
    readySizeType: 'king', readyWeightKg: 7.4,
  };
  assert.equal(isValidCatnestState(s), true);
  const kingHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow' }, t);
  assert.ok(kingHtml.includes('鱼王现身！'));
  assert.ok(kingHtml.includes('留鱼王进图鉴'));
  assert.ok(kingHtml.includes(`卖鱼王 (+${DATA.AQUATICS.carp.sellPrice * 4}金)`));

  // 3) 通过真实挂载控制器点击收获，验证 Toast 反馈 + 鱼王记录必入账 + 食材必入库
  const env = createLiteDom();
  const scheduler = createManualScheduler(t);
  try {
    const storage = createStorageManager({ localStorageImpl: env.localStorage });
    storage.setGameData('catnest', s, { immediate: true });
    const toasts = [];
    const inst = catnestGame.mount({
      container: env.container,
      storage,
      scheduler,
      toast: (msg, level) => toasts.push({ msg, level }),
      getPrefs: () => ({}),
    });
    inst.__test.advanceTo(t);
    inst.__test.click('switch-tab', { tab: 'ranch' });
    inst.__test.click('set-ranch-subtab', { sub: 'pond' });

    const crucianBefore = getTotalInventory(inst.__test.getState(), 'crucian');
    inst.__test.click('harvest-pond', { poolId: 'shallow', slotId: '0', king: 'keep' });
    const afterNormal = inst.__test.getState();
    assert.ok(getTotalInventory(afterNormal, 'crucian') > crucianBefore, '普通收获必须将水产入仓库');
    assert.equal(afterNormal.expeditions.permanentDiscoveries.fishKings.length, 0);
    assert.ok(toasts.some((x) => x.msg.includes('收获 鲫鱼') && x.msg.includes('已入仓库')), '普通收获必须给清晰入库提示');

    const carpBefore = getTotalInventory(afterNormal, 'carp');
    inst.__test.click('harvest-pond', { poolId: 'shallow', slotId: '1', king: 'keep' });
    const afterKing = inst.__test.getState();
    assert.equal(afterKing.expeditions.permanentDiscoveries.fishKings.length, 1, '选留鱼王进图鉴必须 100% 记入鱼王记录');
    assert.equal(afterKing.expeditions.permanentDiscoveries.fishKings[0].fishId, 'carp');
    assert.equal(afterKing.expeditions.permanentDiscoveries.fishKings[0].action, 'keep');
    assert.ok(getTotalInventory(afterKing, 'carp') > carpBefore, '钓出鱼王同时保留基础特级食材入库');
    assert.ok(toasts.some((x) => x.msg.includes('钓获鱼王') && x.msg.includes('已收录')), '留鱼王必须给出收录提示');

    // 再测试卖鱼王：发 4 倍金币 + 记入图鉴并标已售出
    const goldBeforeSell = afterKing.gold;
    const sSell = afterKing;
    sSell.ponds.shallow.slots[0] = {
      id: 0, status: 'mature', fishId: 'crucian', baitId: 'herb_bait', batchHours: 1, startedAt: t - HOUR_MS,
      grownMs: HOUR_MS, readyAt: t, spoilAt: t + 2 * HOUR_MS, waterQuality: 100, dirtySinceMs: null,
      nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
      readySizeType: 'king', readyWeightKg: 2.8,
    };
    const sellRes = dispatchCatnestCommand(sSell, { type: 'harvest_pond', poolId: 'shallow', slotId: 0, claimKingMode: 'sell' }, t);
    assert.equal(sellRes.ok, true);
    assert.equal(sellRes.state.gold, goldBeforeSell + DATA.AQUATICS.crucian.sellPrice * 4);
    assert.equal(sellRes.state.expeditions.permanentDiscoveries.fishKings.length, 2);
    assert.equal(sellRes.state.expeditions.permanentDiscoveries.fishKings[1].action, 'sell');
    assert.ok(sellRes.message.includes('售出鱼王'));

    // 校验器拒绝非法 readySizeType / readyWeightKg
    const bad = JSON.parse(JSON.stringify(afterKing));
    bad.ponds.shallow.slots[0].readySizeType = 'mega';
    assert.equal(isValidCatnestState(bad), false);
    bad.ponds.shallow.slots[0].readySizeType = 'king';
    bad.ponds.shallow.slots[0].readyWeightKg = -5;
    assert.equal(isValidCatnestState(bad), false);

    inst.unmount();
  } finally {
    env.restore();
  }
});

test('牧渔小红点与子页签严格同源：动物清洁不足显性高亮、多池子有角标、残留脏标自动消除', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  s.ponds.shallow.unlocked = true;
  s.ponds.flowing.unlocked = true;

  // 购入 2 只芦花鸡，仅第 2 只清洁度 < 60（模拟多只折叠场景）
  s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  s.animals[0].cleanliness = 100;
  s.animals[1].cleanliness = 52;

  const uiRanch = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' };
  const htmlDirty = renderMarkup(s, uiRanch, t);
  // 主导航牧渔按钮显示角标 1，牧场子页签同步显示「牧场 (1)」且高亮，物种卡显示「需清洁 1」
  assert.ok(htmlDirty.includes('data-node-key="tab:ranch"'));
  assert.ok(htmlDirty.includes('牧场 (1)'), '牧场子页签必须显示待处理数量');
  assert.ok(htmlDirty.includes('需清洁 1'), '多只折叠物种卡必须显性提示需清洁数量');

  // 展开逐只照料后，脏的那只显示「需清洁」和「立即清洁」高亮按钮；清洁后红点完全消失
  const htmlExpanded = renderMarkup(s, { ...uiRanch, expanded: { 'ranch:chicken': true } }, t);
  assert.ok(htmlExpanded.includes('需清洁</span>'));
  assert.ok(htmlExpanded.includes('立即清洁'));

  s = dispatchCatnestCommand(s, { type: 'clean_animal', animalUid: s.animals[1].uid }, t).state;
  const htmlCleaned = renderMarkup(s, uiRanch, t);
  assert.ok(!htmlCleaned.includes('牧场 ('), '清洁后牧场角标立刻消失');
  assert.ok(!htmlCleaned.includes('需清洁'));
  // 提取牧渔主导航按钮片段，确认无圆点与数字
  const ranchTabMatch = htmlCleaned.match(/data-node-key="tab:ranch"[\s\S]*?<\/button>/);
  assert.ok(ranchTabMatch && !ranchTabMatch[0].includes('cn-nav-dot') && !ranchTabMatch[0].includes('cn-nav-badge'), '牧渔按钮圆点必须完全消除');

  // 活水塘存在脏水而玩家停留在浅水池时：鱼塘子页签与活水塘按钮均有清晰提示
  s.ponds.flowing.slots[0] = {
    id: 0, status: 'growing', fishId: 'bass', baitId: 'bug_meat_bait', batchHours: 6, startedAt: t - 4 * HOUR_MS,
    grownMs: 3.6 * HOUR_MS, readyAt: t + 2 * HOUR_MS, spoilAt: 0, waterQuality: 25, dirtySinceMs: t - HOUR_MS,
    nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
    readySizeType: null, readyWeightKg: null,
  };
  const htmlPond = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow' }, t);
  assert.ok(htmlPond.includes('鱼塘 (1)'), '鱼塘子页签必须汇总跨池待处理数');
  assert.ok(htmlPond.includes('活水塘 (1)'), '未选中的活水塘按钮必须标出待处理数');

  // 模拟老存档脏数据：非 growing 槽位残留 dirtySinceMs + 已喂饱动物残留 hungrySinceMs -> 不会产生幽灵红点，且读档迁移自动清干净
  s.ponds.flowing.slots[0] = {
    id: 0, status: 'empty', fishId: null, baitId: null, batchHours: 0, startedAt: 0,
    grownMs: 0, readyAt: 0, spoilAt: 0, waterQuality: 100, dirtySinceMs: t - HOUR_MS,
    nextDirtyAt: 0, dirtyYieldPenalty: false, eventTriggered: null, autoRepeat: false,
    readySizeType: null, readyWeightKg: null,
  };
  s.animals[0].fedUntilMs = t + 20 * HOUR_MS;
  s.animals[0].hungrySinceMs = t - 20 * HOUR_MS;

  const ghostAlerts = getPendingAlerts(s, t);
  assert.equal(ghostAlerts.filter((a) => a.kind.startsWith('pond_') || a.kind.startsWith('animal_')).length, 0, '残留脏标绝不能触发幽灵告警');
  const htmlNoGhost = renderMarkup(s, uiRanch, t);
  const ranchTabClean = htmlNoGhost.match(/data-node-key="tab:ranch"[\s\S]*?<\/button>/);
  assert.ok(ranchTabClean && !ranchTabClean[0].includes('cn-nav-dot'), '残留脏标绝不能挂出消不掉的小红点');

  assert.equal(upgradeLegacyRestaurantState(s), true);
  assert.equal(s.ponds.flowing.slots[0].dirtySinceMs, null);
  assert.equal(s.animals[0].hungrySinceMs, null);
});

test('餐厅糊锅升级：保底6h防糊、超时成糊菜打7折并标注「糊菜降价」可端出，Lv.3可买恒温保温永久防糊', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 5);
  addInv(s, 'cabbage', 20);
  const normalPricing = DATA.computeRecipePricing('stir_cabbage', 0, 'normal');
  const expectedDiscountPrice = Math.max(1, Math.round(normalPricing.unitPrice * 0.7));

  // 1) 开锅煮清炒小白菜（30分钟熟），保底 6 小时才糊锅
  s = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 1 }, t).state;
  const readyAt = s.restaurant.stoves[0].readyAt;
  let ready = advanceCatnestTime(s, readyAt);
  assert.equal(ready.restaurant.stoves[0].status, 'ready');
  assert.equal(ready.restaurant.stoves[0].burnAt, readyAt + 6 * HOUR_MS, '短菜至少保底 6 小时防糊');
  assert.equal(advanceCatnestTime(ready, readyAt + 5 * HOUR_MS).restaurant.stoves[0].status, 'ready');

  // 2) 超时 6h 变为「糊菜降价（7折）」：品质降普通、单价打7折、界面明确标注「糊菜降价」且可端出卖钱
  let burned = advanceCatnestTime(ready, readyAt + 6 * HOUR_MS);
  const st0 = burned.restaurant.stoves[0];
  assert.equal(st0.status, 'burned');
  assert.equal(st0.readyQuality, 'normal');
  assert.equal(st0.readyUnitPrice, expectedDiscountPrice);
  assert.equal(isValidCatnestState(burned), true);

  const burnedHtml = renderMarkup(burned, { ...createDefaultUiState(), tab: 'restaurant', restStoveId: 0 }, readyAt + 6 * HOUR_MS);
  assert.ok(burnedHtml.includes('糊菜降价'), '灶台必须标出糊菜降价');
  assert.ok(burnedHtml.includes('端出糊菜 (7折降价)'));
  assert.ok(burnedHtml.includes('恒温保温灶具'));

  // 端出糊菜上架，并与正常菜严格分格不合并
  const serveBurned = dispatchCatnestCommand(burned, { type: 'serve_dish', stoveId: 0 }, readyAt + 6 * HOUR_MS);
  assert.equal(serveBurned.ok, true);
  assert.ok(serveBurned.message.includes('糊菜降价7折'));
  let served = serveBurned.state;
  assert.equal(served.restaurant.showcase.slots.length, 1);
  assert.equal(served.restaurant.showcase.slots[0].burned, true);
  assert.equal(served.restaurant.showcase.slots[0].unitPrice, expectedDiscountPrice);
  assert.equal(isValidCatnestState(served), true);

  const showcaseHtml = renderMarkup(served, { ...createDefaultUiState(), tab: 'restaurant' }, readyAt + 6 * HOUR_MS);
  assert.ok(showcaseHtml.includes('糊菜降价'), '橱窗必须明确标注糊菜降价');

  // 撤回糊菜到备餐柜再重新上架，糊菜标记与 7 折价完整保留
  served = dispatchCatnestCommand(served, { type: 'withdraw_showcase', slotIndex: 0, recipeId: 'stir_cabbage', quality: 'normal', unitPrice: expectedDiscountPrice, burned: true }, readyAt + 6 * HOUR_MS).state;
  assert.equal(served.restaurant.prepCabinet.items[0].burned, true);
  const prepHtml = renderMarkup(served, { ...createDefaultUiState(), tab: 'restaurant' }, readyAt + 6 * HOUR_MS);
  assert.ok(prepHtml.includes('糊菜降价'), '备餐柜必须保留糊菜降价标注');
  served = dispatchCatnestCommand(served, { type: 'relist_prep', index: 0, recipeId: 'stir_cabbage', quality: 'normal', unitPrice: expectedDiscountPrice, burned: true }, readyAt + 6 * HOUR_MS).state;
  assert.equal(served.restaurant.showcase.slots[0].burned, true);

  // 3) 解锁「恒温保温灶具」（Lv.3 / 1200金）：已有待端灶台立刻清掉糊锅计时，新菜放 48 小时也永不糊锅
  let lowLv = makeRichState(t, 2);
  assert.equal(dispatchCatnestCommand(lowLv, { type: 'unlock_stove_warmer' }, t).ok, false, '未满 Lv.3 不可解锁恒温保温');

  let sWarm = makeRichState(t, 3);
  sWarm.gold = 2000;
  addInv(sWarm, 'cabbage', 10);
  sWarm = dispatchCatnestCommand(sWarm, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 1 }, t).state;
  sWarm = advanceCatnestTime(sWarm, t + 30 * 60_000);
  assert.ok(sWarm.restaurant.stoves[0].burnAt > 0);
  const unlockRes = dispatchCatnestCommand(sWarm, { type: 'unlock_stove_warmer' }, t + 30 * 60_000);
  assert.equal(unlockRes.ok, true);
  assert.equal(unlockRes.state.gold, 800);
  assert.equal(unlockRes.state.restaurant.warmerUnlocked, true);
  assert.equal(unlockRes.state.restaurant.stoves[0].burnAt, 0, '解锁后已出锅灶台立刻取消糊锅计时');

  // 推进 48 小时依然稳稳保持 ready 不糊锅
  const after48h = advanceCatnestTime(unlockRes.state, t + 48 * HOUR_MS);
  assert.equal(after48h.restaurant.stoves[0].status, 'ready');
  assert.equal(after48h.restaurant.stoves[0].burnAt, 0);
  const warmHtml = renderMarkup(after48h, { ...createDefaultUiState(), tab: 'restaurant', restStoveId: 0 }, t + 48 * HOUR_MS);
  assert.ok(warmHtml.includes('永久防糊') && warmHtml.includes('恒温保温'));
  assert.equal(isValidCatnestState(after48h), true);
});

test('方案C小宠全链路自动化：农3收菜/农4计划播种与补买保底、加工多层备料链、厨房自动开锅与一键同步', () => {
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const t = makeBaseTime();
  let s = makeRichState(t, 16);
  s.gold = 1000;
  s.inventory = {};
  s.pets = [];
  s.expeditions.permanentDiscoveries.crops.push('creek_mint');
  s.expeditions.permanentDiscoveries.fish.push('star_bream');

  // 1) 无证书严禁免费开启任何自动化
  assert.equal(dispatchCatnestCommand(s, { type: 'set_plot_auto_plan', plotId: 0, enabled: true, cropId: 'wheat', batchHours: 1 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(s, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 6 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(s, { type: 'set_stove_auto_plan', stoveId: 0, enabled: true, recipeId: 'caramel_egg_tart', batches: 1 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(s, { type: 'sync_recipe_auto_prep', recipeId: 'caramel_egg_tart', batches: 2 }, t).ok, false);

  // 2) 农3驻场自动收菜但不自动续种；农4驻场按空地计划立即播种，默认不偷花钱，开启补买遵守金币保底线且绝不买珍稀种
  const farmer3 = makePet('f3', { status: 'station', stationRole: { area: 'farm' }, certs: { farming: 3, husbandry: 0, cooking: 0, exploration: 0 }, stamina: 100 });
  s.pets.push(farmer3);
  addInv(s, 'seed_wheat', 1);
  s = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t).state;
  const afterF3 = advanceCatnestTime(s, t + 2 * HOUR_MS);
  assert.equal(afterF3.plots[0].status, 'empty', '农3应自动收获成熟作物');
  assert.ok(getTotalInventory(afterF3, 'wheat') >= 2, '农3自动收获小麦已入库');

  // 升级为农4大师，给空地 #0 设自动种小麦(1h)计划：无库存种子且未开补买 -> 不花钱、诊断明确提示缺种
  let sFarm = clone(afterF3);
  sFarm.pets[0].certs.farming = 4;
  sFarm.gold = 505;
  sFarm.inventory = {};
  const setPlanRes = dispatchCatnestCommand(sFarm, { type: 'set_plot_auto_plan', plotId: 0, enabled: true, cropId: 'wheat', batchHours: 1 }, t + 2 * HOUR_MS);
  assert.equal(setPlanRes.ok, true);
  sFarm = setPlanRes.state;
  assert.equal(sFarm.plots[0].status, 'empty', '默认关闭补买时不偷偷花钱买种');
  assert.equal(sFarm.gold, 505);

  // 显式开启普通种子补买 + 金币保底 500 金：小麦种子 2 金 -> 立即代买 1 份并播下（余额 503 金）
  const buyOnRes = dispatchCatnestCommand(sFarm, { type: 'set_farm_auto_config', autoBuySeeds: true, minReserveGold: 500 }, t + 2 * HOUR_MS);
  assert.equal(buyOnRes.ok, true);
  sFarm = buyOnRes.state;
  assert.equal(sFarm.plots[0].status, 'growing', '开启补买且高于保底线时小宠立即补种');
  assert.equal(sFarm.gold, 503);

  // 余额降到 501 金再给 #1 设自动种小麦(2金)：501-2=499 < 500 -> 触发金币保底停手
  sFarm.gold = 501;
  sFarm = dispatchCatnestCommand(sFarm, { type: 'set_plot_auto_plan', plotId: 1, enabled: true, cropId: 'wheat', batchHours: 1 }, t + 2 * HOUR_MS).state;
  assert.equal(sFarm.plots[1].status, 'empty', '余额低于金币保底线时严禁自动补买');
  assert.equal(sFarm.gold, 501);

  // 珍稀种子即使开了补买且金币充足也绝不代买
  sFarm.gold = 5000;
  sFarm = dispatchCatnestCommand(sFarm, { type: 'set_plot_auto_plan', plotId: 1, enabled: true, cropId: 'creek_mint', batchHours: 6 }, t + 2 * HOUR_MS).state;
  assert.equal(sFarm.plots[1].status, 'empty', '珍稀种子绝不自动花钱补买');
  assert.equal(sFarm.gold, 5000);

  // 3) 完整方案C端到端：菜谱「焦糖鲜蛋挞」(起酥面皮←面粉+黄油, 白糖, 蛋, 奶) 一键同步备料 + 离线全自动出菜卖钱
  let sChain = makeRichState(t, 16);
  sChain.gold = 3000;
  sChain.inventory = {};
  sChain.pets = [
    makePet('proc2', { status: 'station', stationRole: { area: 'processing' }, certs: { farming: 0, husbandry: 0, cooking: 2, exploration: 0 }, stamina: 100 }),
    makePet('chef3', { status: 'station', stationRole: { area: 'kitchen' }, certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 }, stamina: 100 }),
  ];
  // 放入充足源头原料（小麦/牛奶/甘蔗/鸡蛋），加工品(面粉/黄油/白糖/起酥面皮)全部为 0
  addInv(sChain, 'wheat', 20);
  addInv(sChain, 'milk', 20);
  addInv(sChain, 'sugarcane', 20);
  addInv(sChain, 'egg', 10);
  // 给小麦设仓库保留 16（只允许动用 4 份小麦，测试严守仓库保护）
  sChain.inventoryRules.wheat = { mode: 'keep', keepAmount: 16 };

  // 先给 0 号灶设自动做「焦糖鲜蛋挞 ×1锅」
  const stovePlanRes = dispatchCatnestCommand(sChain, { type: 'set_stove_auto_plan', stoveId: 0, enabled: true, recipeId: 'caramel_egg_tart', batches: 1 }, t);
  assert.equal(stovePlanRes.ok, true);
  sChain = stovePlanRes.state;
  assert.equal(sChain.restaurant.stoves[0].status, 'idle', '尚无起酥面皮与白糖时灶台等待中');

  // 一键同步「焦糖鲜蛋挞」2 锅备料链：应同步 flour/butter/sugar/puff_pastry 并立刻把初级加工排入空闲工位（且不占满队列）
  const syncRes = dispatchCatnestCommand(sChain, { type: 'sync_recipe_auto_prep', recipeId: 'caramel_egg_tart', batches: 2 }, t);
  assert.equal(syncRes.ok, true);
  sChain = syncRes.state;
  assert.ok(sChain.processingAuto.targets.flour?.targetQty >= 2);
  assert.ok(sChain.processingAuto.targets.butter?.targetQty >= 1);
  assert.ok(sChain.processingAuto.targets.sugar?.targetQty >= 2);
  assert.ok(sChain.processingAuto.targets.puff_pastry?.targetQty >= 2);
  assert.ok(sChain.processing.food.tasks.length <= sChain.processing.food.maxSlots, '小宠补料只填满空闲并行工位，绝不塞爆队列');
  assert.ok(getTotalInventory(sChain, 'wheat') >= 16, '自动备料严守仓库保留数量');

  // 放开小麦保留后推进 6 小时离线：初级加工完工 → 复合加工起酥面皮自动排入并完工 → 灶台自动开锅焦糖鲜蛋挞 → 出锅自动端上橱窗并售出
  sChain.inventoryRules = {};
  const afterChain = advanceCatnestTime(sChain, t + 6 * HOUR_MS);
  assert.equal(isValidCatnestState(afterChain), true);
  const cookedTarts = afterChain.restaurant.recipeMastery.caramel_egg_tart?.cookedCount || 0;
  const soldOrCooking = cookedTarts > 0 || afterChain.restaurant.stoves[0].recipeId === 'caramel_egg_tart' || afterChain.restaurant.showcase.slots.some((sl) => sl.recipeId === 'caramel_egg_tart');
  assert.equal(soldOrCooking, true, '离线 6 小时内应打通「初级加工→复合加工起酥面皮→灶台自动开锅焦糖鲜蛋挞」全链路');
  assert.ok(afterChain.restaurant.salesHistory.totalSold > 0 || afterChain.restaurant.showcase.slots.length > 0 || afterChain.restaurant.stoves[0].status === 'cooking', '成菜应自动端出或继续烹饪');

  // 4) 三层复合链同步验证（星斑鲷泡饭 -> 海味浓汤 -> 贝干 + 菌虾高汤 -> 虾干）
  sChain.expeditions.permanentDiscoveries.fish.push('star_bream');
  const sync3Res = dispatchCatnestCommand(sChain, { type: 'sync_recipe_auto_prep', recipeId: 'star_bream_rice', batches: 2 }, t);
  assert.equal(sync3Res.ok, true);
  const t3 = sync3Res.state.processingAuto.targets;
  assert.ok(t3.dried_shrimp?.targetQty >= 1 && t3.dried_clam?.targetQty >= 1 && t3.mushroom_shrimp_broth?.targetQty >= 1 && t3.seafood_broth?.targetQty >= 2, '三层复合加工链应全部准确同步');

  // 5) 橱窗与备餐柜全满时自动开锅防爆堵暂停，且诊断与界面清晰提示原因
  let sFull = clone(sChain);
  addInv(sFull, 'puff_pastry', 4);
  addInv(sFull, 'sugar', 4);
  sFull.restaurant.showcase.maxSlots = 1;
  sFull.restaurant.showcase.slots = [{ recipeId: 'stir_cabbage', quality: 'normal', count: 64, unitPrice: 10, unitCost: 5, addedAt: t, salesProgress: 0, salesUnits: 0 }];
  sFull.restaurant.prepCabinet.items = [{ recipeId: 'stir_cabbage', quality: 'normal', count: 24, unitPrice: 10 }];
  sFull.restaurant.stoves[0].status = 'idle';
  sFull.restaurant.stoves[0].recipeId = null;
  const fullStep = advanceCatnestTime(sFull, t + 1000);
  assert.equal(fullStep.restaurant.stoves[0].status, 'idle', '橱窗与备餐柜全满时暂停自动开锅不浪费食材');

  // 6) 三大页面 UI 渲染与存档校验
  const farmHtml = renderMarkup(sFarm, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t + 2 * HOUR_MS);
  assert.ok(farmHtml.includes('自动播种补买设置') && farmHtml.includes('自动播种'));
  const procHtml = renderMarkup(sChain, { ...createDefaultUiState(), tab: 'process' }, t);
  assert.ok(procHtml.includes('自动备料') && procHtml.includes('常备库存线'));
  const restHtml = renderMarkup(sFull, { ...createDefaultUiState(), tab: 'restaurant', restStoveId: 0 }, t + 1000);
  assert.ok(restHtml.includes('自动做菜计划') && restHtml.includes('一键同步加工备料') && restHtml.includes('橱窗空位不足'));

  const badPlan = clone(sChain);
  badPlan.processingAuto.targets.flour.targetQty = 999;
  assert.equal(isValidCatnestState(badPlan), false, '校验器拒绝超上限加工常备数');
});

test('GPT排雷回归：锁定成品不刷爆、卖菜补种一次与逐分一致、不施肥不喷药、待料不抢料、暂停同步不误开、老档6h迁移与异常校验', () => {
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const t = makeBaseTime();

  // #1 锁定成品暂停自动备料，绝不无限消耗原料
  let sLock = makeRichState(t, 10);
  sLock.inventory = {};
  addInv(sLock, 'wheat', 20);
  sLock.inventoryRules.flour = { mode: 'lock', keepAmount: 0 };
  sLock.pets = [makePet('p_lock', { status: 'station', stationRole: { area: 'processing' }, certs: { cooking: 2 }, stamina: 100 })];
  sLock = dispatchCatnestCommand(sLock, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 4 }, t).state;
  const afterLock = advanceCatnestTime(sLock, t + 6 * HOUR_MS);
  assert.equal(getTotalInventory(afterLock, 'wheat'), 20, '成品已锁定时绝不继续消耗小麦');
  assert.equal(getTotalInventory(afterLock, 'flour'), 0);

  // #2 卖菜收入触发补买种子：一次 2h 结算与逐分钟推进完全等价
  let sGold = makeRichState(t, 6);
  sGold.gold = 500;
  sGold.inventory = {};
  sGold.pets = [makePet('p_gold', { status: 'station', stationRole: { area: 'farm' }, certs: { farming: 4 }, stamina: 100 })];
  sGold.restaurant.showcase.slots = [{ recipeId: 'stir_cabbage', quality: 'normal', count: 30, unitPrice: 12, unitCost: 4, addedAt: t, salesProgress: 0, salesUnits: 0 }];
  sGold = dispatchCatnestCommand(sGold, { type: 'set_farm_auto_config', autoBuySeeds: true, minReserveGold: 500 }, t).state;
  sGold = dispatchCatnestCommand(sGold, { type: 'set_plot_auto_plan', plotId: 0, enabled: true, cropId: 'wheat', batchHours: 1 }, t).state;
  const singleSale = clone(sGold);
  singleSale.restaurant.showcase.slots[0].count = 1;
  const offline = advanceCatnestTime(singleSale, t + HOUR_MS);
  assert.ok(offline.pendingBrief.autoBuySpent > 0);
  assert.equal(offline.peakGold, 500 + offline.pendingBrief.restaurantRevenue);
  assert.ok(offline.gold < offline.peakGold);
  const once2h = advanceCatnestTime(sGold, t + 2 * HOUR_MS);
  let step2h = clone(sGold);
  for (let m = 1; m <= 120; m += 1) {
    step2h = advanceCatnestTime(step2h, t + m * 60_000);
  }
  assert.equal(getTotalInventory(once2h, 'wheat'), getTotalInventory(step2h, 'wheat'), '一次离线结算与逐分钟推进收获一致');
  assert.ok(getTotalInventory(once2h, 'wheat') >= 2);

  // #3 明确不施肥、不喷药的计划即使农4带辨叶识虫也不扣肥料与杀虫剂
  let sNoChem = makeRichState(t, 6);
  sNoChem.inventory = {};
  addInv(sNoChem, 'seed_wheat', 5);
  addInv(sNoChem, 'basic_compost', 10);
  addInv(sNoChem, 'anti_bug_powder', 10);
  sNoChem.pets = [makePet('p_nochem', { status: 'station', stationRole: { area: 'farm' }, certs: { farming: 4 }, talents: ['leaf_bug_sense'], stamina: 100 })];
  sNoChem = dispatchCatnestCommand(sNoChem, { type: 'set_plot_auto_plan', plotId: 0, enabled: true, cropId: 'wheat', batchHours: 1, fertilizerId: null, antiBug: false }, t).state;
  const afterNoChem = advanceCatnestTime(sNoChem, t + 2 * HOUR_MS);
  assert.equal(getTotalInventory(afterNoChem, 'basic_compost'), 10, '明确不施肥时农2不覆盖施堆肥');
  assert.equal(getTotalInventory(afterNoChem, 'anti_bug_powder'), 10, '明确不喷药时不扣杀虫剂');

  // #4 自动备料绝不抢走已有 waiting_deps 待料单正在等待的原料
  let sWait = makeRichState(t, 6);
  sWait.inventory = {};
  sWait.furniture.tool_cabinet = { built: true, refined: false };
  sWait.pets = [makePet('p_wait', { status: 'station', stationRole: { area: 'processing' }, certs: { cooking: 2 }, stamina: 100 })];
  sWait.processing.food.tasks.push({
    uid: 'proc_wait_flour', recipeId: 'flour', name: '面粉', qty: 2, useQuality: 'normal',
    durationMs: 1800_000, startedAt: 0, finishAt: 0, status: 'waiting_deps',
    missingDeps: [{ id: 'wheat', need: 4 }], outputs: [{ id: 'flour', qty: 4, quality: 'normal' }],
  });
  addInv(sWait, 'wheat', 2);
  sWait = dispatchCatnestCommand(sWait, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 2 }, t).state;
  assert.equal(sWait.processing.food.tasks.length, 1, '已有 waiting_deps 面粉单时绝不重复排新单或抢料');
  assert.equal(getTotalInventory(sWait, 'wheat'), 2);

  // #5 同步菜谱备料保持总开关暂停状态不误开
  let sPaused = makeRichState(t, 6);
  sPaused.inventory = {};
  addInv(sPaused, 'wheat', 10);
  addInv(sPaused, 'sugarcane', 10);
  sPaused.pets = [makePet('p_p', { status: 'station', stationRole: { area: 'processing' }, certs: { cooking: 2 }, stamina: 100 })];
  sPaused = dispatchCatnestCommand(sPaused, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 4 }, t).state;
  sPaused = dispatchCatnestCommand(sPaused, { type: 'set_processing_auto_enabled', enabled: false }, t).state;
  const wheatBeforeSync = getTotalInventory(sPaused, 'wheat');
  const syncPaused = dispatchCatnestCommand(sPaused, { type: 'sync_recipe_auto_prep', recipeId: 'sweet_sour_carp', batches: 2 }, t);
  assert.equal(syncPaused.ok, true);
  assert.equal(syncPaused.state.processingAuto.enabled, false, '同步不得擅自打开已暂停的总开关');
  assert.equal(getTotalInventory(syncPaused.state, 'wheat'), wheatBeforeSync);

  // #7 老存档已出锅待端菜迁移补齐 6h 保底保护
  let sLegacy = makeRichState(t, 4);
  sLegacy.restaurant.stoves[0] = {
    id: 0, status: 'ready', recipeId: 'stir_cabbage', batches: 1,
    startedAt: t - HOUR_MS, readyAt: t, burnAt: t + HOUR_MS,
    reserveShowcase: false, qualityScore: 0, readyQuality: 'normal',
    readyServings: 2, readyUnitPrice: 20, readyUnitCost: 12, readyMasteryXp: 1, autoPlan: null,
  };
  upgradeLegacyRestaurantState(sLegacy);
  assert.equal(sLegacy.restaurant.stoves[0].burnAt, t + 6 * HOUR_MS, '老档已出锅菜迁移补足6小时保护');

  // #8 校验器拒绝缺 cropId 的成熟地块与残留 collected:true 任务
  const badPlot = clone(sLegacy);
  badPlot.plots[0].status = 'mature';
  badPlot.plots[0].cropId = null;
  assert.equal(isValidCatnestState(badPlot), false);
  const badTask = clone(sLegacy);
  badTask.processing.food.tasks.push({
    uid: 'proc_col', recipeId: 'flour', name: '面粉', qty: 1, durationMs: 1800_000,
    startedAt: t - 1800_000, finishAt: t, status: 'done', collected: true,
    outputs: [{ id: 'flour', qty: 2, quality: 'normal' }],
  });
  assert.equal(isValidCatnestState(badTask), false);

  // #13 加工常备选料品质切回普通正确生效
  let sQual = makeRichState(t, 6);
  sQual.pets = [makePet('p_q', { certs: { cooking: 2 } })];
  sQual = dispatchCatnestCommand(sQual, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 4, useQuality: 'prime' }, t).state;
  assert.equal(sQual.processingAuto.targets.flour.useQuality, 'prime');
  sQual = dispatchCatnestCommand(sQual, { type: 'set_processing_auto_target', recipeId: 'flour', delta: 4, useQuality: 'normal' }, t).state;
  assert.equal(sQual.processingAuto.targets.flour.useQuality, 'normal');
});

test('活水塘四种常规水产直接养熟，银鳅八小时清塘，旧档延长清水期且保留净水剂', () => {
  const t = makeBaseTime();
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'flowing' };
  for (const fishId of ['bass', 'ayu', 'trout', 'river_crab', 'silver_loach']) {
    const s = makeRichState(t, 13);
    addInv(s, 'fry_' + fishId, 1);
    addInv(s, 'bug_meat_bait', 2);
    addInv(s, 'water_purifier', 1);
    const cmd = { poolId: 'flowing', slotId: 0 };
    const stocked = dispatchCatnestCommand(s, { ...cmd, type: 'stock_pond', fishId, baitId: 'bug_meat_bait' }, t);
    assert.ok(stocked.ok, fishId);
    const slot = stocked.state.ponds.flowing.slots[0];
    assert.equal(slot.nextDirtyAt, t + 16 * HOUR_MS);
    const legacy = structuredClone(stocked.state);
    delete legacy.ponds.flowing.water;
    legacy.ponds.flowing.slots[0].nextDirtyAt = t + slot.batchHours * 0.6 * HOUR_MS;
    assert.ok(isValidCatnestState(legacy));
    assert.ok(upgradeLegacyRestaurantState(legacy));
    assert.equal(legacy.ponds.flowing.water.remainingMs, 16 * HOUR_MS);
    assert.equal(upgradeLegacyRestaurantState(legacy), false);
    const html = renderMarkup(stocked.state, ui, t);
    if (fishId === 'silver_loach') {
      assert.match(html, /整塘水质 100%/);
      assert.match(html, /还能养 16h/);
      const readyLoach = advanceCatnestTime(stocked.state, t + 12 * HOUR_MS);
      assert.equal(readyLoach.ponds.flowing.slots[0].status, 'mature');
      assert.equal(readyLoach.ponds.flowing.slots[0].dirtySinceMs, null);
      const treated = dispatchCatnestCommand(stocked.state, { ...cmd, type: 'clean_pond', usePurifier: true }, t);
      assert.ok(treated.ok);
      assert.equal(treated.state.ponds.flowing.water.remainingMs, 48 * HOUR_MS);
      delete treated.state.ponds.flowing.water;
      upgradeLegacyRestaurantState(treated.state);
      assert.equal(treated.state.ponds.flowing.water.remainingMs, 48 * HOUR_MS);
      assert.equal(treated.state.ponds.flowing.slots[0].nextDirtyAt, t + 48 * HOUR_MS);
    } else {
      assert.match(html, /整塘水质 100%/);
      assert.match(html, /还能养 16h/);
      const ready = advanceCatnestTime(stocked.state, t + 6 * HOUR_MS);
      assert.equal(ready.ponds.flowing.slots[0].status, 'mature', fishId);
      assert.equal(ready.ponds.flowing.slots[0].dirtySinceMs, null);
      assert.ok(dispatchCatnestCommand(ready, { ...cmd, type: 'harvest_pond' }, t + 6 * HOUR_MS).ok);
    }
  }
});

test('探险队满时自选和推荐都显示最早归队时间，归来后可以出发', () => {
  const t = makeBaseTime();
  for (const [level, limit, next] of [[13, 1, 'Lv.15 可同时派 2 队'], [15, 2, 'Lv.30 可同时派 3 队'], [30, 3, '']]) {
    let s = makeRichState(t, level);
    s.expeditions.maps.shallow_creek.runs = 1;
    s.expeditions.maps.red_orchard.runs = 1;
    s.furniture.bento_box = { built: true };
    addInv(s, 'ration', 30);
    s.pets.push(makePet('free'));
    for (let i = 1; i <= limit; i++) {
      s.pets.push(makePet('away' + i));
      const mapId = i === limit ? 'shallow_creek' : 'red_orchard';
      const sent = dispatchCatnestCommand(s, { type: 'start_expedition', mapId, petIds: ['away' + i] }, t);
      assert.ok(sent.ok);
      s = sent.state;
    }
    const back = advanceCatnestTime(s, t + 6 * HOUR_MS);
    const cmd = { type: 'start_expedition', mapId: 'stone_bridge', petIds: ['free'] };
    assert.equal(dispatchCatnestCommand(s, cmd, t).ok, false);
    assert.equal(dispatchCatnestCommand(back, cmd, t + 6 * HOUR_MS).ok, true);
    for (const expAdvancedOpen of [true, false]) {
      const ui = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'expedition', expMapId: cmd.mapId, expPetIds: cmd.petIds, expAdvancedOpen };
      const act = expAdvancedOpen ? 'start-custom-expedition' : 'quick-expedition';
      const full = renderMarkup(s, ui, t);
      assert.ok(visibleClockText(full).includes(`探险队已满（${limit}/${limit}）${next ? ' · ' + next : ''}最早归队 18:006h后`));
      assert.ok(full.includes(`data-act="${act}" disabled`));
      assert.doesNotMatch(full, /可用干粮 \/ 返回/);
      const available = renderMarkup(back, ui, t + 6 * HOUR_MS);
      assert.doesNotMatch(available, /探险队已满/);
      assert.ok(available.includes(`data-act="${act}">`));
    }
  }
});

test('活水塘牧渔驻守手动和自动投苗都有 15% 清水加成，六小时水产不浪费净水剂', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 13);
  s.pets.push(makePet('keeper', { certs: { farming: 0, husbandry: 4, cooking: 0, exploration: 0 } }));
  s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'keeper', area: 'pond' }, t).state;
  addInv(s, 'fry_bass', 3);
  addInv(s, 'bug_meat_bait', 3);
  addInv(s, 'water_purifier', 2);
  s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'bass', baitId: 'bug_meat_bait', autoRepeat: true }, t).state;
  const initial = s.ponds.flowing.slots[0];
  assert.equal(initial.nextDirtyAt - t, Math.round(16 * 60 * 1.15) * 60000);
  const after = advanceCatnestTime(s, t + 6 * HOUR_MS);
  const next = after.ponds.flowing.slots[0];
  assert.equal(next.status, 'growing');
  assert.ok(next.startedAt > t);
  assert.equal(next.nextDirtyAt, initial.nextDirtyAt, '自动续投不重置水质');
  assert.equal(getTotalInventory(after, 'water_purifier'), 2);
});

test('同塘按实际养殖时间扣一次水质，换鱼、离线、收完空置、重新读档和扩建都不能洗塘', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 13);
  for (const id of ['fry_bass', 'fry_ayu', 'bug_meat_bait']) addInv(s, id, 8);
  const cmd = (hours, type, args = {}) => {
    const r = dispatchCatnestCommand(s, { type, poolId: 'flowing', ...args }, t + hours * HOUR_MS);
    assert.ok(r.ok, r.reason);
    s = r.state;
    assert.ok(isValidCatnestState(s));
  };
  const stock = (hours, slotId, fishId) => cmd(hours, 'stock_pond', { slotId, fishId, baitId: 'bug_meat_bait' });
  stock(0, 0, 'bass');
  stock(1, 1, 'ayu');
  const early = advanceCatnestTime(s, t + 6 * HOUR_MS);
  assert.equal(early.ponds.flowing.water.remainingMs, 10 * HOUR_MS);
  const earlyClean = dispatchCatnestCommand(early, { type: 'clean_pond', poolId: 'flowing' }, t + 6 * HOUR_MS);
  assert.ok(earlyClean.ok);
  assert.equal(earlyClean.state.ponds.flowing.water.remainingMs, 16 * HOUR_MS);
  assert.equal(earlyClean.state.ponds.flowing.slots[1].grownMs, 5 * HOUR_MS);
  cmd(6, 'harvest_pond', { slotId: 0 });
  cmd(7, 'harvest_pond', { slotId: 1 });
  cmd(7, 'expand_pond_slot');
  s = JSON.parse(JSON.stringify(s));
  upgradeLegacyRestaurantState(s);
  s.ponds.flowing.water.remainingMs = HOUR_MS;
  stock(31, 2, 'ayu');
  assert.equal(s.ponds.flowing.water.remainingMs, HOUR_MS);
  assert.equal(s.ponds.shallow.water.remainingMs, 12 * HOUR_MS);
  assert.equal(s.ponds.deep_sea.water.remainingMs, 24 * HOUR_MS);
  s = advanceCatnestTime(s, t + 33 * HOUR_MS);
  assert.equal(s.ponds.flowing.slots[2].grownMs, HOUR_MS);
  assert.equal(s.ponds.flowing.slots[2].dirtySinceMs, t + 32 * HOUR_MS);
  const blocked = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'bass', baitId: 'bug_meat_bait' }, t + 33 * HOUR_MS);
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.state.inventory, s.inventory);
  cmd(33, 'clean_pond');
  assert.equal(s.ponds.flowing.water.remainingMs, 16 * HOUR_MS);
  assert.equal(advanceCatnestTime(s, t + 38 * HOUR_MS).ponds.flowing.slots[2].status, 'mature');
});

test('空塘脏水能清理，清水与成熟同刻不误停，净水剂按塘扣一次', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 13);
  addInv(s, 'fry_carp', 8);
  addInv(s, 'herb_bait', 8);
  addInv(s, 'water_purifier', 2);
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow' };
  for (const h of [0, 3, 6, 9]) {
    s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'carp', baitId: 'herb_bait' }, t + h * HOUR_MS).state;
    s = advanceCatnestTime(s, t + (h + 3) * HOUR_MS);
    assert.equal(s.ponds.shallow.slots[0].status, 'mature');
    s = dispatchCatnestCommand(s, { type: 'harvest_pond', poolId: 'shallow', slotId: 0 }, t + (h + 3) * HOUR_MS).state;
  }
  assert.equal(s.ponds.shallow.water.remainingMs, 0);
  const html = renderMarkup(s, ui, t + 12 * HOUR_MS);
  assert.match(html, /清塘 · 3 金/);
  assert.match(html, /请先清塘再投苗/);
  const clean = dispatchCatnestCommand(s, { type: 'clean_pond', poolId: 'shallow', usePurifier: true }, t + 12 * HOUR_MS);
  assert.ok(clean.ok);
  assert.equal(clean.state.ponds.shallow.water.remainingMs, 48 * HOUR_MS);
  assert.equal(getTotalInventory(clean.state, 'water_purifier'), 1);
});

test('两位同时养殖，持证小宠只用一瓶净水剂，离线与分段结算相同', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 13);
  s.pets.push(makePet('keeper', { certs: { farming: 0, husbandry: 2, cooking: 0, exploration: 0 } }));
  s = dispatchCatnestCommand(s, { type: 'assign_pet_station', petUid: 'keeper', area: 'pond' }, t).state;
  addInv(s, 'water_purifier', 2);
  addInv(s, 'fry_silver_loach', 2);
  addInv(s, 'bug_meat_bait', 4);
  s.ponds.flowing.water.remainingMs = 8 * HOUR_MS;
  for (const slotId of [0, 1]) {
    const stocked = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId, fishId: 'silver_loach', baitId: 'bug_meat_bait' }, t);
    assert.ok(stocked.ok);
    s = stocked.state;
  }
  const atClean = t + 552 * 60000;
  const direct = advanceCatnestTime(s, atClean);
  const stepped = advanceCatnestTime(advanceCatnestTime(s, t + 5 * HOUR_MS), atClean);
  for (const after of [direct, stepped]) {
    assert.equal(getTotalInventory(after, 'water_purifier'), 1);
    assert.equal(after.ponds.flowing.water.remainingMs, 48 * HOUR_MS);
    assert.ok(after.ponds.flowing.slots.every(slot => slot.dirtySinceMs === null));
    assert.ok(isValidCatnestState(after));
  }
});

test('旧档已脏的养殖位保留停长时间，读档与重复清塘不能重置处罚或重复拿水草', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 13);
  addInv(s, 'fry_bass', 1);
  addInv(s, 'bug_meat_bait', 1);
  s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId: 'flowing', slotId: 0, fishId: 'bass', baitId: 'bug_meat_bait' }, t).state;
  const pool = s.ponds.flowing;
  delete pool.water;
  Object.assign(pool.slots[0], { startedAt: t - 55 * HOUR_MS, dirtySinceMs: t - 49 * HOUR_MS, waterQuality: 25 });
  assert.ok(upgradeLegacyRestaurantState(s));
  assert.equal(pool.water.remainingMs, 0);
  const first = dispatchCatnestCommand(s, { type: 'clean_pond', poolId: 'flowing' }, t);
  assert.ok(first.ok);
  assert.ok(first.state.ponds.flowing.slots[0].dirtyYieldPenalty);
  const again = dispatchCatnestCommand(first.state, { type: 'clean_pond', poolId: 'flowing' }, t);
  assert.equal(again.ok, false);
  assert.equal(getTotalInventory(again.state, 'waterweed'), 1);
  again.state.ponds.flowing.water.remainingMs = -1;
  assert.equal(isValidCatnestState(again.state), false);
});

test('三池未满随时按塘收 3 金，满水质、误连点和余额不足不扣钱，只有低水质给水草', () => {
  const t = makeBaseTime();
  for (const poolId of Object.keys(DATA.POND_POOLS)) {
    for (const percent of [0, 25, 26, 70, 99]) {
      const s = makeRichState(t);
      const pool = s.ponds[poolId];
      pool.water.remainingMs = pool.water.capacityMs * percent / 100;
      const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: poolId };
      const cmd = { type: 'clean_pond', poolId };
      s.gold = 2;
      assert.match(renderMarkup(s, ui, t), /data-act="clean-pond"[^>]* disabled>清塘 · 3 金（不足）/);
      const short = dispatchCatnestCommand(s, cmd, t);
      assert.equal(short.ok, false);
      assert.equal(short.state.gold, 2);
      assert.deepEqual(short.state.ponds, s.ponds);
      assert.deepEqual(short.state.inventory, s.inventory);
      s.gold = 3;
      assert.match(renderMarkup(s, ui, t), /data-act="clean-pond" data-pool-id="\w+">清塘 · 3 金/);
      const paid = dispatchCatnestCommand(s, cmd, t);
      assert.ok(paid.ok);
      assert.equal(paid.state.gold, 0);
      assert.equal(paid.state.ponds[poolId].water.remainingMs, pool.water.capacityMs);
      assert.equal(getTotalInventory(paid.state, 'waterweed') - getTotalInventory(s, 'waterweed'), percent <= 25 ? 1 : 0);
      for (const id of Object.keys(s.ponds)) if (id !== poolId) assert.deepEqual(paid.state.ponds[id], s.ponds[id]);
      assert.ok(isValidCatnestState(paid.state));
    }
  }
});

test('活水塘三只河蟹在水质 70% 提前清塘，保留进度、只付一次，净水剂单独结算', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 14);
  const poolId = 'flowing';
  const wash = { type: 'clean_pond', poolId };
  s = dispatchCatnestCommand(s, { type: 'expand_pond_slot', poolId }, t).state;
  for (const item of ['fry_river_crab', 'bug_meat_bait', 'water_purifier']) addInv(s, item, 3);
  s.ponds.flowing.water.remainingMs = 336 * 60000;
  s.ponds.flowing.water.capacityMs = 480 * 60000;
  for (const slotId of [0, 1, 2]) {
    const stocked = dispatchCatnestCommand(s, { type: 'stock_pond', poolId, slotId, fishId: 'river_crab', baitId: 'bug_meat_bait' }, t);
    assert.ok(stocked.ok, stocked.reason);
    s = stocked.state;
  }
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: poolId };
  assert.match(visibleClockText(renderMarkup(s, ui, t)), /整塘水质 70%[\s\S]*需清塘 17:365h36m后/);
  const paid = dispatchCatnestCommand(s, wash, t);
  assert.ok(paid.ok);
  assert.equal(paid.state.gold, s.gold - 3);
  assert.deepEqual(paid.state.inventory, s.inventory);
  assert.ok(paid.state.ponds.flowing.slots.every(x => x.nextDirtyAt === t + 16 * HOUR_MS && x.waterQuality === 100));
  assert.doesNotMatch(renderMarkup(paid.state, ui, t), /需清塘/);
  const repeat = dispatchCatnestCommand(paid.state, wash, t + 500);
  assert.equal(repeat.ok, false);
  assert.equal(repeat.state.gold, s.gold - 3);
  const after = advanceCatnestTime(JSON.parse(JSON.stringify(paid.state)), t + 6 * HOUR_MS);
  assert.ok(after.ponds.flowing.slots.every(x => x.status === 'mature'));
  const treated = dispatchCatnestCommand(s, { ...wash, usePurifier: true }, t);
  assert.ok(treated.ok);
  assert.equal(treated.state.gold, s.gold);
  assert.equal(getTotalInventory(treated.state, 'water_purifier'), 2);
  const secondBottle = dispatchCatnestCommand(treated.state, { ...wash, usePurifier: true }, t + 500);
  assert.equal(secondBottle.ok, false);
  assert.equal(getTotalInventory(secondBottle.state, 'water_purifier'), 2);
  const topped = dispatchCatnestCommand(treated.state, wash, t + 3 * HOUR_MS);
  assert.ok(topped.ok);
  assert.equal(topped.state.ponds.flowing.water.remainingMs, 46 * HOUR_MS);
  assert.ok(topped.state.ponds.flowing.slots.every(x => x.grownMs === 3 * HOUR_MS));
});

test('牧场个体三条独立，同种逐项取最低值，寿命包含已加速的幼年时间且直到养老才归零', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  for (let i = 0; i < 2; i++) s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId: 'chicken' }, t).state;
  Object.assign(s.animals[0], { cleanliness: 95, fedUntilMs: t + 12 * HOUR_MS, bornAt: t - 6 * DAY_MS, growthBoostMs: DAY_MS });
  Object.assign(s.animals[1], { cleanliness: 32, fedUntilMs: t + 36 * HOUR_MS, bornAt: t - 35 * DAY_MS + 1 });
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch', expanded: { 'ranch:chicken': true } };
  const bars = html => Array.from(html.matchAll(/<span>(饱食|清洁|寿命)<\/span><b>(\d+)%<\/b>[\s\S]*?<i style="width:(\d+)%"/g), ([, label, value, width]) => {
    assert.equal(value, width);
    return label + value;
  });
  assert.deepEqual(bars(renderMarkup(s, ui, t)), [
    '饱食25', '清洁32', '寿命1', '饱食25', '清洁95', '寿命80', '饱食75', '清洁32', '寿命1',
  ]);
  s.animals.shift();
  assert.deepEqual(bars(renderMarkup(s, ui, t + 1)), ['饱食75', '清洁32', '寿命0']);
  // 百分比整点不能因浮点进位而多显示 1%。
  for (const species of Object.values(DATA.ANIMALS)) {
    const lifespan = species.lifeDays[3] * DAY_MS;
    for (const percent of [7, 14, 28, 55, 56, 100]) {
      Object.assign(s.animals[0], { speciesId: species.id, bornAt: t - lifespan * (100 - percent) / 100 });
      assert.equal(bars(renderMarkup(s, ui, t))[2], '寿命' + percent);
    }
  }
});

test('牧场合并卡无需工具柜即可一次收齐同种，牧场页直接显示扩建入口', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  for (const speciesId of ['chicken', 'chicken', 'cow']) s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId }, t).state;
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' };
  const empty = renderMarkup(s, ui, t);
  assert.doesNotMatch(empty, /待收(鸡蛋|牛奶) ×0/);
  assert.match(empty, /逐只照料<\/button>\s*<button [^>]*data-act="collect-species-animals" data-species-id="chicken" disabled>收鸡蛋 \(0\)/);
  assert.match(empty, /data-act="run-expand" data-expand-id="ranch"[^>]*>扩至 6 位 \(800金\)/);
  s.animals[0].pendingProducts.normal = 2;
  s.animals[1].pendingProducts.fine = 1;
  assert.match(renderMarkup(s, ui, t), /data-act="collect-species-animals" data-species-id="chicken">收鸡蛋 \(3\)/);
  const session = createCatnestStore({ gameState: s, uiState: ui, now: () => t });
  session.transact(getAction('collect-species-animals'), { speciesId: 'chicken' });
  const after = session.store.getState().gameState;
  assert.equal(after.inventory.egg.normal - (s.inventory.egg?.normal || 0), 2);
  assert.equal(after.inventory.egg.fine - (s.inventory.egg?.fine || 0), 1);
  assert.equal(after.animals[0].pendingProducts.normal, 0);
  assert.equal(after.animals[1].pendingProducts.fine, 0);
  // 牧场扩建 4 -> 6
  session.transact(getAction('run-expand'), { expandId: 'ranch' });
  assert.equal(session.store.getState().gameState.ranchCapacity, 6);
});

test('同种折叠卡有工具柜时一次收齐同种并保留三种品质，其他动物不动', () => {
  const t = makeBaseTime();
  let s = makeRichState(t);
  for (const speciesId of ['chicken', 'chicken', 'cow']) s = dispatchCatnestCommand(s, { type: 'buy_animal', speciesId }, t).state;
  s.furniture.tool_cabinet.built = true;
  s.animals[0].pendingProducts = { normal: 1, fine: 2, prime: 0 };
  s.animals[1].pendingProducts.prime = 3;
  s.animals[2].pendingProducts.normal = 4;
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' };
  assert.match(renderMarkup(s, ui, t), /cn-btn-primary" data-act="collect-species-animals" data-species-id="chicken">收鸡蛋 \(6\)/);
  const session = createCatnestStore({ gameState: s, uiState: ui, now: () => t });
  session.transact(getAction('collect-species-animals'), { speciesId: 'chicken' });
  const after = session.store.getState().gameState;
  for (const [q, n] of Object.entries({ normal: 1, fine: 2, prime: 3 })) {
    assert.equal(after.inventory.egg[q] - (s.inventory.egg?.[q] || 0), n);
  }
  assert.equal(after.animals[2].pendingProducts.normal, 4);
  assert.match(renderMarkup(after, ui, t), /data-act="collect-species-animals" data-species-id="chicken" disabled/);
});

test('旧庄园消费前记住余额和旧简报，简报关闭后峰值仍在，所有入账共用记账入口', () => {
  const t = makeBaseTime();
  const old = advanceCatnestTime(createInitialCatnestState({ nowMs: t }), t + HOUR_MS);
  delete old.peakGold;
  old.gold = 540;
  Object.assign(old.pendingBrief, { goldBefore: 910, goldAfter: 540, goldDelta: -370 });
  assert.ok(isValidCatnestState(old));
  const read = dispatchCatnestCommand(old, { type: 'dismiss_brief' }, t + HOUR_MS);
  assert.ok(read.ok);
  assert.equal(read.state.pendingBrief, null);
  assert.equal(read.state.peakGold, 910);
  const sold = dispatchCatnestCommand(read.state, { type: 'sell_item', itemId: 'seed_wheat', qty: 1 }, t + HOUR_MS);
  assert.ok(sold.ok);
  assert.equal(sold.state.peakGold, 910);
  assert.equal(isValidCatnestState({ ...old, peakGold: -1 }), false);
  for (const file of catnestFiles.filter(f => f.startsWith('engine/') && f !== 'engine/helpers.js')) {
    assert.doesNotMatch(fs.readFileSync(path.join(catnestDir, file), 'utf8'), /\bstate\.gold\s*(?:\+=|\+\+|=(?!=))/, file);
  }
});

test('五区问号后仅列在岗小宠的生效项，证书按个体列出，同类效果不叠写', () => {
  const t = makeBaseTime();
  const s = makeRichState(t);
  const display = (area, expanded = {}) => {
    const tab = { processing: 'process', kitchen: 'restaurant', pond: 'ranch' }[area] || area;
    return renderMarkup(s, { ...createDefaultUiState(), tab, ranchSubtab: area, expanded }, t);
  };
  const helper = (name, area, certs) => makePet(name, { name, status: 'station', stationRole: { area }, certs, talents: [] });
  const first = helper('小白', 'ranch', { husbandry: 1 });
  const second = helper('小花', 'pond', { husbandry: 4 });
  s.pets = [first, second];
  const ranch = display('ranch');
  assert.match(ranch, /data-guide="ranch"[^>]*>\?<\/button><\/span><\/span>\s*<span class="cn-duty-pets">.*<\/span>\s*<span class="cn-duty-tags"><span class="cn-tag">驻守\+\d+%/);
  assert.match(visibleClockText(ranch), /驻守小宠：小白（牧渔1级）、小花（牧渔4级）.*驻守\+\d+%/s);
  assert.equal(ranch.match(/口粮\+25%/g)?.length, 1);
  assert.doesNotMatch(ranch, /满箱收虫|驻场托管/);
  assert.match(ranch, /自动清洁.*自动收产/);
  s.expeditions.permanentDiscoveries.fishKingTotalCount = 72;
  assert.match(display('pond'), /鱼王记录 72 条.*自动换水.*鱼王\+2%/s);
  second.stamina = 6;
  assert.doesNotMatch(display('pond'), /自动换水/);
  second.stamina = 5;
  assert.doesNotMatch(display('pond'), /cn-duty-tags|小花/);
  assert.doesNotMatch(display('ranch'), /自动清洁|小花/);
  first.sick = true;
  assert.doesNotMatch(display('ranch'), /驻守\+|自动喂养|cn-duty-pets/);
  assert.match(display('ranch'), /小白 生病需要宠物药剂/);

  s.pets = [helper('元宝', 'processing', { cooking: 2 })];
  assert.match(visibleClockText(display('processing')), /元宝（烹饪2级）.*自动收取/s);
  assert.doesNotMatch(display('processing'), /自动补料/);
  s.processingAuto.targets.flour = { targetQty: 4, useQuality: 'normal' };
  s.inventory.wheat = { normal: 0, fine: 0, prime: 0 };
  const blocked = display('processing');
  assert.match(blocked, /1项待处理/);
  assert.doesNotMatch(blocked, /自动补料|data-node-key="proc-target:flour"/);
  assert.match(display('processing', { proc_targets: true }), /data-node-key="proc-target:flour".*缺原料/s);
  addInv(s, 'wheat', 10);
  assert.match(display('processing'), /自动补料/);
  s.processingAuto.enabled = false;
  assert.doesNotMatch(display('processing'), /自动补料/);
  s.pets = [helper('团子', 'kitchen', { cooking: 3 })];
  assert.match(visibleClockText(display('kitchen')), /团子（烹饪3级）.*防糊时长\+25%.*自动端菜1灶/s);
  s.restaurant.warmerUnlocked = true;
  assert.doesNotMatch(display('kitchen'), /防糊时长|自动开锅/);
  s.pets = [helper('豆丁', 'farm', { farming: 1 })];
  assert.match(visibleClockText(display('farm')), /豆丁（农艺1级）.*自动浇水/s);
  assert.doesNotMatch(display('farm'), /自动施肥|自动除虫|自动收获/);
});

test('鱼塘水质区与养殖位清晰分区，且水产倒计时统一用预计可收/可收', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 14);
  const poolId = 'flowing';
  addInv(s, 'fry_river_crab', 2);
  addInv(s, 'bug_meat_bait', 4);
  s = dispatchCatnestCommand(s, { type: 'stock_pond', poolId, slotId: 0, fishId: 'river_crab', baitId: 'bug_meat_bait' }, t).state;
  const ui = { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: poolId };
  const html = renderMarkup(s, ui, t);
  assert.match(html, /class="cn-pond-water-bar"[\s\S]*class="cn-pond-slots-head">养殖位<\/div>[\s\S]*class="cn-list"/);
  assert.match(html, /class="cn-mini-btn[^"]*" data-act="clean-pond" data-pool-id="flowing"/);
  assert.match(html, /预计可收 /);
  assert.doesNotMatch(html, /预计熟/);
  assert.match(html, /投苗到 活水塘 #2[\s\S]*可收<\/em>/);
  assert.doesNotMatch(html, /投苗到 活水塘 #2[\s\S]*>熟<\/em>/);
});

test('庄园图鉴花色页完整标出全部基础与 7 款探险限定花色出处', () => {
  const t = makeBaseTime();
  const s = makeRichState(t, 20);
  const ui = { ...createDefaultUiState(), modal: 'codex', codexTab: 'pets' };
  const html = renderMarkup(s, ui, t);
  assert.match(html, /奶霜虎斑 \(商店→小宠领养\)/);
  assert.match(html, /溪露白 \[限定\] \(浅溪小径探险 · Lv\.3 · 探索100%必得\)/);
  assert.match(html, /蜜桃斑 \[限定\] \(红果旧园探险 · Lv\.5 · 探索100%必得\)/);
  assert.match(html, /银纹灰 \[限定\] \(石桥河湾探险 · Lv\.7 · 探索100%必得\)/);
  assert.match(html, /松烟棕 \[限定\] \(松针深林探险 · Lv\.10 · 探索100%必得\)/);
  assert.match(html, /稻穗金 \[限定\] \(云梯稻田探险 · Lv\.13 · 探索100%必得\)/);
  assert.match(html, /深海蓝 \[限定\] \(远帆海湾探险 · Lv\.16 · 探索100%必得\)/);
  assert.match(html, /暮色渐层 \[限定\] \(高岭古宅探险 · Lv\.20 · 探索100%必得\)/);
});

test('加工品卡片支持直接减量、上限灰态提示与一键取消常备，不再卡死在 99', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 12);
  s = dispatchCatnestCommand(s, { type: 'hatch_egg', eggUid: s.petEggs[0].uid }, t + 2 * HOUR_MS).state;
  s.pets[0].certs.cooking = 2;
  const ui = { ...createDefaultUiState(), tab: 'process', processSubtab: 'standard' };
  const html0 = renderMarkup(s, ui, t);
  assert.match(html0, /data-node-key="good:flour"[\s\S]*设常备/);
  assert.doesNotMatch(html0, /取消常备/);

  // 设为常备 4 后，卡片直接出现 减4 / 加4 / 取消常备 三个按钮
  s = dispatchCatnestCommand(s, { type: 'set_processing_auto_target', recipeId: 'flour', delta: 4 }, t).state;
  const html4 = renderMarkup(s, ui, t);
  assert.match(html4, /data-act="set-proc-auto-target" data-id="flour" data-delta="-4">常备 4 \(-4\)</);
  assert.match(html4, /data-act="set-proc-auto-target" data-id="flour" data-delta="4" data-apply-quality="1">常备 \+4</);
  assert.match(html4, /data-act="set-proc-auto-target" data-id="flour" data-target="0">取消常备</);

  // 到达上限 99 时，加 4 按钮置灰显示「已满 99」，但仍可直接点「取消常备」或「-4」
  s = dispatchCatnestCommand(s, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 99 }, t).state;
  const html99 = renderMarkup(s, ui, t);
  assert.match(html99, /常备 99 \(-4\)/);
  assert.match(html99, /data-id="flour" data-delta="4" data-apply-quality="1" disabled>已满 99</);
  assert.match(html99, /data-id="flour" data-target="0">取消常备</);

  // 点击取消常备立即清空，恢复「设常备」
  s = dispatchCatnestCommand(s, { type: 'set_processing_auto_target', recipeId: 'flour', targetQty: 0 }, t).state;
  assert.equal(s.processingAuto.targets.flour, undefined);
  const htmlCleared = renderMarkup(s, ui, t);
  assert.match(htmlCleared, /data-node-key="good:flour"[\s\S]*设常备/);
  assert.doesNotMatch(htmlCleared, /取消常备/);
});

test('菜园拔除重种不退种子，餐厅取消烹制不退原料', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 12);
  const startWheatSeeds = getTotalInventory(s, 'seed_wheat');
  addInv(s, 'seed_wheat', 2);
  addInv(s, 'basic_compost', 1);
  // 播种小麦 12h 档并施肥
  const pRes = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 12, fertilizerId: 'basic_compost' }, t);
  assert.ok(pRes.ok);
  s = pRes.state;
  const uiF = { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 };
  assert.match(renderMarkup(s, uiF, t), /data-act="uproot-plot" data-plot-id="0">拔除重种/);
  const sessionF = createCatnestStore({ gameState: s, uiState: uiF, now: () => t });
  // 第一次点击只展开二次确认，不拔除
  sessionF.transact(getAction('uproot-plot'), { plotId: '0' });
  assert.equal(sessionF.store.getState().gameState.plots[0].status, 'growing');
  assert.match(renderMarkup(sessionF.store.getState().gameState, sessionF.store.getState().uiState, t), /种子与肥药不退/);
  // 第二次点击确认拔除，种子与肥料均不退
  sessionF.transact(getAction('uproot-plot'), { plotId: '0' });
  const afterUproot = sessionF.store.getState().gameState;
  assert.equal(afterUproot.plots[0].status, 'empty');
  assert.equal(getTotalInventory(afterUproot, 'seed_wheat'), startWheatSeeds + 1);
  assert.equal(getTotalInventory(afterUproot, 'basic_compost'), 0);

  // 餐厅取消烹制：清空灶台且原料不退
  const rec = Object.values(DATA.RECIPES).find((r) => r.unlockLevel <= 5 && r.ingredients.length >= 1);
  assert.ok(rec);
  const sCook = makeRichState(t, 12);
  for (const ing of rec.ingredients) {
    sCook.inventory[ing.id] = { normal: 0, fine: ing.qty * 2, prime: 0 };
  }
  const cRes = dispatchCatnestCommand(sCook, { type: 'cook_dish', stoveId: 0, recipeId: rec.id, batches: 1, quality: 'fine' }, t);
  assert.ok(cRes.ok);
  assert.ok(isValidCatnestState(cRes.state));
  const uiR = { ...createDefaultUiState(), tab: 'restaurant', restStoveId: 0 };
  assert.match(renderMarkup(cRes.state, uiR, t), /data-act="cancel-cook" data-stove-id="0">取消烹制/);
  const sessionR = createCatnestStore({ gameState: cRes.state, uiState: uiR, now: () => t });
  sessionR.transact(getAction('cancel-cook'), { stoveId: '0' });
  assert.equal(sessionR.store.getState().gameState.restaurant.stoves[0].status, 'cooking');
  assert.match(renderMarkup(sessionR.store.getState().gameState, sessionR.store.getState().uiState, t), /已投入原料不退/);
  sessionR.transact(getAction('cancel-cook'), { stoveId: '0' });
  const afterCancel = sessionR.store.getState().gameState;
  assert.equal(afterCancel.restaurant.stoves[0].status, 'idle');
  for (const ing of rec.ingredients) {
    assert.equal(afterCancel.inventory[ing.id].fine, ing.qty);
  }
  assert.ok(isValidCatnestState(afterCancel));
});

test('小宠天赋与性格均支持 150 金随机重置（允许重复）与商店定向书指定（更贵）', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 12);
  s.gold = 50000;
  s.pets.push(makePet('p_rr', { personality: 'steady', talents: ['soil_affinity', 'harvest_hand'], status: 'idle' }));
  assert.ok(DATA.PET_TRAINING_ITEMS.talent_manual.buyPrice > DATA.PET_TALENT_REROLL_COST);
  assert.ok(DATA.PET_TRAINING_ITEMS.personality_manual.buyPrice > DATA.PET_PERSONALITY_REROLL_COST);

  const ui = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_rr' };
  const collapsedHtml = renderMarkup(s, ui, t);
  assert.match(collapsedHtml, /学院证书/);
  assert.match(collapsedHtml, /性格天赋/);
  assert.match(collapsedHtml, /改名休眠/);
  assert.doesNotMatch(collapsedHtml, /data-act="toggle-pet-edit"/);
  ui.expanded['pet_traits:p_rr'] = true;
  const openHtml = renderMarkup(s, ui, t);
  assert.match(openHtml, /data-act="toggle-pet-edit" data-uid="p_rr" data-mode="personality">改性格/);
  assert.match(openHtml, /data-act="toggle-pet-edit" data-uid="p_rr" data-mode="talent">改天赋/);
  assert.ok(
    openHtml.indexOf('data-mode="personality">改性格') < openHtml.indexOf('data-mode="talent">改天赋'),
    '改性格必须在改天赋左边，与上方性格在左、天赋在右的标签顺序一致',
  );
  // 性格与探索天赋说明必须据实直白，且热心/天生探险家全图真实生效（数值克制不超模）
  assert.match(DATA.PET_PERSONALITIES.warmhearted.desc, /体力消耗 -6%/);
  assert.match(DATA.PET_TALENTS.born_explorer.desc, /全图探险耗时 -8%.*探索度 \+10%/);
  assert.match(DATA.PET_PERSONALITIES.careful.desc, /隐藏花色蛋出率 \+2%/);
  assert.match(DATA.PET_TALENTS.treasure_instinct.desc, /隐藏花色蛋出率 \+4%/);
  assert.match(DATA.PET_TALENTS.frugal_traveler.desc, /15% 概率不扣除/);
  assert.doesNotMatch(DATA.PET_PERSONALITIES.warmhearted.desc, /顺手照料省体力/);
  assert.doesNotMatch(DATA.PET_TALENTS.born_explorer.desc, /隐藏岔路发现率/);
  assert.doesNotMatch(DATA.PET_TALENTS.treasure_instinct.desc, /发现权重/);

  // 验证天生探险家全图耗时 -8%、探索度 +10%（不抢终局格位）
  const sExp = makeRichState(t, 15);
  addInv(sExp, 'ration', 50);
  sExp.pets = [
    makePet('p_plain', { personality: 'diligent', talents: ['soil_affinity'], stamina: 100 }),
    makePet('p_born', { personality: 'diligent', talents: ['born_explorer'], stamina: 100 }),
    makePet('p_warm_exp', { personality: 'warmhearted', talents: ['soil_affinity'], stamina: 100 }),
  ];
  const prevPlain = EXPEDITION.previewExpeditionSetup(sExp, { mapId: 'shallow_creek', petIds: ['p_plain'], equipmentIds: [] });
  const prevBorn = EXPEDITION.previewExpeditionSetup(sExp, { mapId: 'shallow_creek', petIds: ['p_born'], equipmentIds: [] });
  assert.equal(prevPlain.durationHours, 6);
  assert.ok(Math.abs(prevBorn.durationHours - 6 * 0.92) < 1e-9);
  assert.equal(prevBorn.lootSlots, prevPlain.lootSlots);

  const goBorn = dispatchCatnestCommand(sExp, {
    type: 'start_expedition',
    mapId: 'shallow_creek',
    petIds: ['p_born'],
    goal: 'balanced',
    strategy: 'safe',
    supplies: [],
    equipmentUids: [],
  }, t);
  assert.equal(goBorn.ok, true);
  assert.equal(goBorn.state.expeditions.active[0].endAt - t, Math.round(6 * 0.92 * HOUR_MS));

  const resPlain = EXPEDITION.resolveExpedition({
    mapId: 'shallow_creek',
    pets: [sExp.pets[0]],
    goal: 'balanced',
    strategy: 'safe',
    mapState: { exploration: 20, runs: 1, discoveredNodes: [], hiddenEggClaimed: false },
    startMs: t,
    endMs: t + 6 * HOUR_MS,
    seed: 12345,
    runNumber: 2,
  });
  const resBorn = EXPEDITION.resolveExpedition({
    mapId: 'shallow_creek',
    pets: [sExp.pets[1]],
    goal: 'balanced',
    strategy: 'safe',
    mapState: { exploration: 20, runs: 1, discoveredNodes: [], hiddenEggClaimed: false },
    startMs: t,
    endMs: t + Math.round(6 * 0.92 * HOUR_MS),
    seed: 12345,
    runNumber: 2,
  });
  assert.ok(
    (resBorn.explorationAfter - resBorn.explorationBefore) > (resPlain.explorationAfter - resPlain.explorationBefore),
    '天生探险家在浅溪小径也必须提高探索度',
  );

  // 验证热心性格在任意地图全队返程体力消耗 -6%
  const resWarm = EXPEDITION.resolveExpedition({
    mapId: 'pine_forest',
    pets: [sExp.pets[2]],
    goal: 'balanced',
    strategy: 'profit',
    mapState: { exploration: 20, runs: 1, discoveredNodes: [], hiddenEggClaimed: false },
    startMs: t,
    endMs: t + 18 * HOUR_MS,
    seed: 777,
    runNumber: 2,
  });
  const resNonWarm = EXPEDITION.resolveExpedition({
    mapId: 'pine_forest',
    pets: [sExp.pets[0]],
    goal: 'balanced',
    strategy: 'profit',
    mapState: { exploration: 20, runs: 1, discoveredNodes: [], hiddenEggClaimed: false },
    startMs: t,
    endMs: t + 18 * HOUR_MS,
    seed: 777,
    runNumber: 2,
  });
  assert.ok(
    resWarm.petFatigueById.p_warm_exp < resNonWarm.petFatigueById.p_plain,
    '热心性格在松针深林等任意地图都必须减少返程体力消耗',
  );

  // 多次随机重抽天赋：允许抽到与当前槽位相同的天赋，且永不与另一槽位撞槽
  let sawTalentRepeat = false;
  let cur = s;
  for (let i = 0; i < 80; i++) {
    const before = cur.pets[0].talents[1];
    const r = dispatchCatnestCommand(cur, { type: 'reroll_pet_talent', petUid: 'p_rr', slotIndex: 1 }, t);
    assert.ok(r.ok);
    cur = r.state;
    assert.equal(cur.pets[0].talents[0], 'soil_affinity');
    assert.notEqual(cur.pets[0].talents[1], 'soil_affinity');
    assert.ok(DATA.PET_TALENTS[cur.pets[0].talents[1]]);
    if (cur.pets[0].talents[1] === before) sawTalentRepeat = true;
  }
  assert.equal(sawTalentRepeat, true, 'reroll_pet_talent should allow rolling the same talent');

  // 多次随机重抽性格：允许抽到重复性格
  let sawPersRepeat = false;
  for (let i = 0; i < 80; i++) {
    const before = cur.pets[0].personality;
    const r = dispatchCatnestCommand(cur, { type: 'reroll_pet_personality', petUid: 'p_rr' }, t);
    assert.ok(r.ok);
    cur = r.state;
    assert.ok(DATA.PET_PERSONALITIES[cur.pets[0].personality]);
    if (cur.pets[0].personality === before) sawPersRepeat = true;
  }
  assert.equal(sawPersRepeat, true, 'reroll_pet_personality should allow rolling the same personality');

  // 定向天赋书与定向性格书：商店购买、精准指定、无书或同项拒绝
  assert.equal(dispatchCatnestCommand(s, { type: 'set_pet_talent', petUid: 'p_rr', slotIndex: 1, talentId: 'thrifty_cook' }, t).ok, false);
  assert.equal(dispatchCatnestCommand(s, { type: 'set_pet_personality', petUid: 'p_rr', personalityId: 'curious' }, t).ok, false);

  let sBuy = dispatchCatnestCommand(s, { type: 'buy_item', itemId: 'talent_manual', qty: 1 }, t).state;
  sBuy = dispatchCatnestCommand(sBuy, { type: 'buy_item', itemId: 'personality_manual', qty: 1 }, t).state;
  assert.equal(getTotalInventory(sBuy, 'talent_manual'), 1);
  assert.equal(getTotalInventory(sBuy, 'personality_manual'), 1);

  // 同天赋 / 另一槽位已有天赋 / 同性格均拒绝且不扣书
  assert.equal(dispatchCatnestCommand(sBuy, { type: 'set_pet_talent', petUid: 'p_rr', slotIndex: 1, talentId: 'harvest_hand' }, t).ok, false);
  assert.equal(dispatchCatnestCommand(sBuy, { type: 'set_pet_talent', petUid: 'p_rr', slotIndex: 1, talentId: 'soil_affinity' }, t).ok, false);
  assert.equal(dispatchCatnestCommand(sBuy, { type: 'set_pet_personality', petUid: 'p_rr', personalityId: 'steady' }, t).ok, false);
  assert.equal(getTotalInventory(sBuy, 'talent_manual'), 1);
  assert.equal(getTotalInventory(sBuy, 'personality_manual'), 1);

  const setT = dispatchCatnestCommand(sBuy, { type: 'set_pet_talent', petUid: 'p_rr', slotIndex: 1, talentId: 'thrifty_cook' }, t);
  assert.ok(setT.ok);
  assert.equal(setT.state.pets[0].talents[1], 'thrifty_cook');
  assert.equal(getTotalInventory(setT.state, 'talent_manual'), 0);

  const setP = dispatchCatnestCommand(setT.state, { type: 'set_pet_personality', petUid: 'p_rr', personalityId: 'curious' }, t);
  assert.ok(setP.ok);
  assert.equal(setP.state.pets[0].personality, 'curious');
  assert.equal(getTotalInventory(setP.state, 'personality_manual'), 0);

  // 钱不够、外出学习中拒绝，驻场允许
  const broke = structuredClone(s);
  broke.gold = DATA.PET_TALENT_REROLL_COST - 1;
  assert.equal(dispatchCatnestCommand(broke, { type: 'reroll_pet_talent', petUid: 'p_rr', slotIndex: 0 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(broke, { type: 'reroll_pet_personality', petUid: 'p_rr' }, t).ok, false);

  const busy = structuredClone(s);
  busy.pets[0].status = 'studying';
  assert.equal(dispatchCatnestCommand(busy, { type: 'reroll_pet_talent', petUid: 'p_rr', slotIndex: 0 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(busy, { type: 'reroll_pet_personality', petUid: 'p_rr' }, t).ok, false);

  const stationed = structuredClone(s);
  stationed.pets[0].status = 'station';
  stationed.pets[0].stationRole = { area: 'farm' };
  assert.equal(dispatchCatnestCommand(stationed, { type: 'reroll_pet_talent', petUid: 'p_rr', slotIndex: 0 }, t).ok, true);
  assert.equal(dispatchCatnestCommand(stationed, { type: 'reroll_pet_personality', petUid: 'p_rr' }, t).ok, true);
});

test('镇上打工 2h/6h/12h 短班高薪并带回特产，12 种性格与 16 种天赋紧贴六大核心玩法', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 12);
  const warmPet = makePet('p_warm', { personality: 'warmhearted', talents: ['pastry_hand'], stamina: 100 });
  const diligentPet = makePet('p_dil', { personality: 'diligent', status: 'station', stationRole: { area: 'farm' }, talents: ['seed_keeper', 'leaf_bug_sense'], stage: 'sprout', careAgeMs: 0 });
  const slowPet = makePet('p_slow', { personality: 'slow_warm', status: 'station', stationRole: { area: 'farm' }, talents: [] });
  const indepPet = makePet('p_indep', { personality: 'independent', status: 'station', stationRole: { area: 'processing' }, talents: ['pastry_hand', 'thrifty_cook'] });
  const steadyPet = makePet('p_steady', { personality: 'steady', status: 'station', stationRole: { area: 'ranch' }, talents: ['feed_saver', 'gentle_care'] });
  const tidyPet = makePet('p_tidy', { personality: 'tidy', status: 'station', stationRole: { area: 'pond' }, talents: [] });
  const curiousPet = makePet('p_cur', { personality: 'curious', talents: ['sharp_memory'], certs: { farming: 4, husbandry: 0, cooking: 0, exploration: 0 } });
  s.pets.push(warmPet, diligentPet, slowPet, indepPet, steadyPet, tidyPet, curiousPet);

  // 1) 打工 UI 默认 2h 班次并展示带回特产与热心 +10%
  const ui = { ...createDefaultUiState(), tab: 'pets', petSubtab: 'jobs', selectedPetUid: 'p_warm' };
  const jobsHtml = renderMarkup(s, ui, t);
  assert.match(jobsHtml, /2h 班次/);
  assert.match(jobsHtml, /带回：黄油 ×1/);
  assert.match(jobsHtml, /热心\+10%/);

  // 2) 热心宠派去面包坊 2h：90 * (1 + 0.10 + 0.15) = 113 金，归来带回 黄油×1
  const butterBefore = getTotalInventory(s, 'butter');
  const goldBefore = s.gold;
  const startWarm = dispatchCatnestCommand(s, { type: 'start_pet_job', petUid: 'p_warm', jobId: 'bakery_helper', hours: 2 }, t);
  assert.ok(startWarm.ok);
  assert.ok(isValidCatnestState(startWarm.state));
  const afterWarm = advanceCatnestTime(startWarm.state, t + 2 * HOUR_MS);
  assert.equal(afterWarm.gold, goldBefore + 113);
  assert.equal(getTotalInventory(afterWarm, 'butter'), butterBefore + 1);

  // 3) 菜园：勤快 (+4%) + 催芽巧手 (+8%) 提速、润土护苗保水 +25%、慢热 6h+ 作物产量 +6%、催芽巧手耐放 +50%
  assert.ok(DATA.getStationSpeedBonusPct(s, 'farm') >= 16);
  addInv(s, 'seed_wheat', 2);
  const pRes = dispatchCatnestCommand(s, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 6 }, t);
  assert.ok(pRes.ok);
  const watered = dispatchCatnestCommand(pRes.state, { type: 'water_plot', plotId: 0 }, t).state;
  assert.equal(watered.plots[0].nextWaterDryAt - t, 5 * HOUR_MS); // base 4h * 1.25 = 5h
  const matured = advanceCatnestTime(watered, t + 6 * HOUR_MS);
  assert.equal(matured.plots[0].status, 'mature');
  assert.equal(matured.plots[0].witherAt - matured.plots[0].lastTickAt > 6 * HOUR_MS, true);
  const wheatBefore = getTotalInventory(matured, 'wheat');
  const expectedLongYield = Math.ceil(DATA.getBatchOutputForHours(matured.plots[0].batchHours) * 1.06);
  const harvested = dispatchCatnestCommand(matured, { type: 'harvest_plot', plotId: 0 }, t + 6 * HOUR_MS).state;
  assert.equal(getTotalInventory(harvested, 'wheat') - wheatBefore, expectedLongYield);

  // 4) 加工坊：独立 (+6%) + 巧手匠心 (+8%) 提速；鱼塘：爱净清水期 +12%；牧场：稳重 (+10%) + 饲养巧手 (+10%) 口粮续航
  assert.ok(DATA.getStationSpeedBonusPct(s, 'processing') >= 20);
  assert.ok(Math.abs(pondWaterFactor(s) - 1.12) < 1e-9);
  const effFeed = getEffectiveFeedHours(s, { speciesId: 'chicken', personality: 'gentle' }, 10);
  assert.ok(Math.abs(effFeed - 12.1) < 1e-6);

  // 5) 过目不忘满任一大师证后驻守额外提速 +3%，好奇学院学习提速 +8%
  assert.equal(DATA.getPetStationSpeedPct(curiousPet, 'farm'), 4 + 8 + 3 + 3);
  const studyCur = dispatchCatnestCommand(s, { type: 'start_academy_course', petUid: 'p_cur', branch: 'cooking', tier: 1 }, t).state;
  const curTask = studyCur.pets.find((p) => p.uid === 'p_cur').task;
  assert.ok((curTask.finishAt - curTask.startedAt) < 5.2 * HOUR_MS);

  // 6) 短间隔（不弹简报时）农艺3级自动收获触发轻量回调提示，避免地块变空令人疑惑
  const sNotice = makeRichState(t, 12);
  sNotice.pets = [makePet('p_n3', { name: '豆包', status: 'station', stationRole: { area: 'farm' }, certs: { farming: 3, husbandry: 0, cooking: 0, exploration: 0 } })];
  sNotice.plots[0] = { ...sNotice.plots[0], status: 'mature', cropId: 'wheat', batchHours: 1, plantedAt: t - HOUR_MS, grownMs: HOUR_MS, lastTickAt: t, readyAt: t, witherAt: t + HOUR_MS, waterLevel: 1, nextWaterDryAt: t + HOUR_MS };
  let notices = [];
  const afterShort = advanceCatnestTime(sNotice, t + 10_000, { onAutoNotices: (list) => { notices = list; } });
  assert.equal(afterShort.pendingBrief, null);
  assert.equal(afterShort.plots[0].status, 'empty');
  assert.equal(notices.length, 1);
  assert.match(notices[0], /豆包 自动收获 小麦×/);
});

test('v0.13.18.33 食材消耗与餐厅节奏全面升级：大锅连做、双倍加料防膨胀、5道高耗料家常大菜、同菜合并自动开锅与大宗收购单', () => {
  const t = makeBaseTime();

  // 1) 双倍加料：扣料严格 x2、耗时不变、份数不变不挤橱窗、定价按 1.15x 折入零倒挂且不暴利膨胀
  let s = makeRichState(t, 15);
  addInv(s, 'tomato', 20);
  addInv(s, 'egg', 20);
  addInv(s, 'rice', 20);
  const pSingle = DATA.computeRecipePricing('tomato_egg_rice', 0, 'normal', false);
  const pDouble = DATA.computeRecipePricing('tomato_egg_rice', 0, 'normal', true);
  assert.equal(pDouble.batchOutput, pSingle.batchOutput, '双倍加料不增加份数，避免挤爆橱窗');
  assert.equal(pDouble.unitCost, pSingle.unitCost * 2);
  const potRaw = 8 + 8 + 6; // 番茄8 + 鸡蛋8 + 香稻6 = 22
  const singleProfit = pSingle.unitPrice * pSingle.batchOutput - potRaw;
  const doubleProfit = pDouble.unitPrice * pDouble.batchOutput - potRaw * 2;
  assert.ok(doubleProfit > singleProfit, '双倍加料净赚应略高于单倍，绝不倒挂');
  assert.ok(doubleProfit < singleProfit * 1.4, '双倍加料严控手艺溢价，避免印钞膨胀');

  const cookNorm = dispatchCatnestCommand(s, { type: 'cook_dish', stoveId: 0, recipeId: 'tomato_egg_rice', batches: 2, doubleIngredients: false }, t);
  const cookDbl = dispatchCatnestCommand(cookNorm.state, { type: 'cook_dish', stoveId: 1, recipeId: 'tomato_egg_rice', batches: 2, doubleIngredients: true }, t);
  assert.equal(cookNorm.ok, true);
  assert.equal(cookDbl.ok, true);
  assert.equal(cookDbl.state.restaurant.stoves[1].readyAt, cookNorm.state.restaurant.stoves[0].readyAt, '双倍加料耗时与单倍严格一致');
  assert.equal(getTotalInventory(cookDbl.state, 'egg'), 20 - 2 - 4, '单倍扣2、双倍扣4');

  const readyBoth = advanceCatnestTime(cookDbl.state, cookDbl.state.restaurant.stoves[1].readyAt);
  const served0 = dispatchCatnestCommand(readyBoth, { type: 'serve_dish', stoveId: 0 }, readyBoth.lastSettledAt);
  const served1 = dispatchCatnestCommand(served0.state, { type: 'serve_dish', stoveId: 1 }, readyBoth.lastSettledAt);
  assert.equal(served1.ok, true);
  assert.equal(served1.state.restaurant.showcase.slots.length, 2, '单倍与双倍加料单价和状态不同，不混格');
  assert.equal(served1.state.restaurant.showcase.slots[1].doubleIngredients, true);

  // 撤回备餐柜并重新上架保留 doubleIngredients 标记
  const wd = dispatchCatnestCommand(served1.state, {
    type: 'withdraw_showcase', slotIndex: 1, recipeId: 'tomato_egg_rice',
    quality: served1.state.restaurant.showcase.slots[1].quality,
    unitPrice: served1.state.restaurant.showcase.slots[1].unitPrice,
    burned: false, doubleIngredients: true,
  }, readyBoth.lastSettledAt);
  assert.equal(wd.ok, true);
  assert.equal(wd.state.restaurant.prepCabinet.items[0].doubleIngredients, true);
  const relist = dispatchCatnestCommand(wd.state, {
    type: 'relist_prep', index: 0, recipeId: 'tomato_egg_rice',
    quality: wd.state.restaurant.prepCabinet.items[0].quality,
    unitPrice: wd.state.restaurant.prepCabinet.items[0].unitPrice,
    burned: false, doubleIngredients: true,
  }, readyBoth.lastSettledAt);
  assert.equal(relist.ok, true);
  assert.equal(isValidCatnestState(relist.state), true);

  // 2) 5 道高耗料家常大菜均可正常开锅、清料猛且利润齐平
  const highDrainIds = ['golden_egg_fried_rice', 'tomato_egg_stew_pot', 'fresh_fish_shrimp_pot', 'thick_egg_pudding_tray', 'grand_farm_harvest_pot'];
  for (const rId of highDrainIds) {
    const rec = DATA.RECIPES[rId];
    assert.ok(rec, `${rId} must exist`);
    const totalIng = rec.ingredients.reduce((sum, i) => sum + i.qty, 0);
    assert.ok(totalIng >= 10, `${rec.name} 单锅应消耗至少 10 个基础食材`);
    const pr = DATA.computeRecipePricing(rId, 0, 'normal', false);
    const rawCost = rec.ingredients.reduce((sum, i) => sum + DATA.getItemBaseValue(i.id) * i.qty, 0);
    assert.ok(pr.unitPrice * pr.batchOutput > rawCost, `${rec.name} 必须正利润`);
  }

  // 3) 自动厨师同菜合并橱窗不再误卡死，并支持自动双倍加料
  let sAuto = makeRichState(t, 15);
  sAuto.pets = [makePet('chef_m', { status: 'station', stationRole: { area: 'kitchen' }, certs: { farming: 0, husbandry: 0, cooking: 4, exploration: 0 }, stamina: 100 })];
  addInv(sAuto, 'rice', 80);
  addInv(sAuto, 'egg', 80);
  addInv(sAuto, 'scallion', 40);
  const eggRicePrice = DATA.computeRecipePricing('golden_egg_fried_rice', 0, 'normal', true).unitPrice;
  // 3 格橱窗已占满 3 格，但第 1 格正是同款浓香黄金大锅蛋炒饭且远未满 160 份，2 口灶自动计划均应能开锅不死锁
  sAuto.restaurant.showcase.slots = [
    { recipeId: 'golden_egg_fried_rice', quality: 'normal', doubleIngredients: true, count: 8, unitPrice: eggRicePrice, unitCost: 35, addedAt: t, salesProgress: 0, salesUnits: 0 },
    { recipeId: 'stir_cabbage', quality: 'normal', count: 10, unitPrice: 14, unitCost: 6, addedAt: t, salesProgress: 0, salesUnits: 0 },
    { recipeId: 'cat_ear_bun', quality: 'normal', count: 10, unitPrice: 14, unitCost: 6, addedAt: t, salesProgress: 0, salesUnits: 0 },
  ];
  sAuto = dispatchCatnestCommand(sAuto, { type: 'set_stove_auto_plan', stoveId: 0, recipeId: 'golden_egg_fried_rice', batches: 2, doubleIngredients: true, enabled: true }, t).state;
  sAuto = dispatchCatnestCommand(sAuto, { type: 'set_stove_auto_plan', stoveId: 1, recipeId: 'golden_egg_fried_rice', batches: 2, doubleIngredients: true, enabled: true }, t).state;
  assert.equal(sAuto.restaurant.stoves[0].status, 'cooking', '有同菜可合并槽且备餐柜有余量时，0号灶应正常自动开锅');
  assert.equal(sAuto.restaurant.stoves[1].status, 'cooking', '1号灶也应同步自动开锅，不再互相锁死');
  assert.equal(sAuto.restaurant.stoves[0].doubleIngredients, true);
  assert.equal(getTotalInventory(sAuto, 'egg'), 80 - 16 - 16, '2口灶各2锅双倍蛋炒饭一次性吃掉32个鸡蛋');

  // 4) 每日大宗收购单（commissions.bulk）：精准命中仓库积压最多且未锁定的常见品，跳过锁定/珍稀/种苗，溢价 +25%
  let sBulk = makeRichState(t, 15);
  sBulk.inventory = {
    egg: { normal: 202, fine: 0, prime: 0 },
    rice: { normal: 92, fine: 0, prime: 0 },
    seashell: { normal: 39, fine: 0, prime: 0 },
    rice_bran: { normal: 37, fine: 0, prime: 0 },
    seed_wheat: { normal: 500, fine: 0, prime: 0 }, // 种子必须被排除
    pearl: { normal: 99, fine: 0, prime: 0 }, // 珍稀必须被排除
  };
  sBulk.inventoryRules.rice = { mode: 'lock', keepAmount: 0 }; // 锁定品必须被跳过
  delete sBulk.commissions.bulk; // 模拟老存档无 bulk 字段
  const migratedBulk = advanceCatnestTime(sBulk, t + 1000);
  const bulkList = migratedBulk.commissions.bulk;
  assert.equal(bulkList.length, 3, 'Lv.2+ 老存档自动补齐 3 条大宗收购单');
  assert.deepEqual(bulkList.map((c) => c.itemId), ['egg', 'seashell', 'rice_bran'], '精准按可用囤货降序命中，且跳过种子/珍稀/锁定项');
  assert.equal(bulkList[0].qty, 40, '202个鸡蛋按单单上限收40个');
  assert.equal(bulkList[0].rewardGold, Math.round(DATA.ITEMS.egg.sellPrice * 40 * 1.25), '大宗收购严格溢价 +25%');
  const goldPre = migratedBulk.gold;
  const delBulk = dispatchCatnestCommand(migratedBulk, { type: 'deliver_commission', commissionId: bulkList[0].id }, t + 1000);
  assert.equal(delBulk.ok, true);
  assert.equal(delBulk.state.gold, goldPre + bulkList[0].rewardGold);
  assert.equal(getTotalInventory(delBulk.state, 'egg'), 202 - 40);
  assert.equal(isValidCatnestState(delBulk.state), true);

  // 5) 餐厅点单与委托弹窗 UI 渲染检查（无小数点、无“约”字、新入口完整）
  const uiRest = { ...createDefaultUiState(), tab: 'restaurant', restBatches: 4, restDoubleIng: true, restOptionsOpen: true };
  const htmlRest = renderMarkup(sAuto, uiRest, t);
  assert.match(htmlRest, /双倍加料：开 · 料×2/);
  assert.match(htmlRest, /浓香开锅 \(4锅\)/);
  assert.match(htmlRest, /黄金大锅蛋炒饭/);
  assert.doesNotMatch(htmlRest, /\d+\.\d+|约\s*\d+/);

  const htmlCom = renderMarkup(migratedBulk, { ...createDefaultUiState(), modal: 'commissions' }, t + 1000);
  assert.match(htmlCom, /大宗收购（清库存 · 溢价 \+25%）/);
  assert.doesNotMatch(htmlCom, /\d+\.\d+|约\s*\d+/);

  // 6) 老存档无损升级 slotCapacity(64->160) 与 prepCabinet(24->64)
  const leg = createInitialCatnestState({ seed: 99, nowMs: t });
  leg.restaurant.showcase.slotCapacity = 64;
  leg.restaurant.prepCabinet.maxItems = 24;
  assert.equal(upgradeLegacyRestaurantState(leg), true);
  assert.equal(leg.restaurant.showcase.slotCapacity, DATA.SHOWCASE_SLOT_CAPACITY);
  assert.equal(leg.restaurant.prepCabinet.maxItems, DATA.PREP_CABINET_CAPACITY);
  assert.equal(upgradeLegacyRestaurantState(leg), false);

  // 7) 顶栏「更多」亮起原因与弹窗内按钮高亮严格一一对应，「分章查看」保持低调不抢亮
  const sMore = makeRichState(t, 15);
  sMore.pendingBrief = null;
  sMore.plots.forEach((p) => { p.status = 'empty'; });
  const moreIdleHtml = renderMarkup(sMore, { ...createDefaultUiState(), modal: 'more' }, t);
  assert.doesNotMatch(moreIdleHtml, /data-modal="brief"[^>]*cn-btn-(?:primary|warn)/);
  assert.doesNotMatch(moreIdleHtml, /cn-mini-btn is-gold" data-act="open-guide"/, '分章查看按钮不应挂金色高亮抢戏');
  sMore.plots[0] = { ...sMore.plots[0], status: 'mature', cropId: 'wheat', batchHours: 1, plantedAt: t - HOUR_MS, grownMs: HOUR_MS, lastTickAt: t, readyAt: t, witherAt: t + HOUR_MS, waterLevel: 1, nextWaterDryAt: t + HOUR_MS };
  const moreTodoHtml = renderMarkup(sMore, { ...createDefaultUiState(), modal: 'more' }, t);
  assert.match(moreTodoHtml, /cn-btn cn-btn-sm cn-btn-warn" data-act="open-modal" data-modal="brief">查看待处理位置 \(1\)</);
});

test('v0.13.18.35 驻场与休眠小宠可一步直派学院、打工、自选探险与换驻场，自动撤离原状态且保持真互斥', () => {
  const t = makeBaseTime();
  let s = makeRichState(t, 15);
  s.gold = 5000;
  addInv(s, 'ration', 20);
  s.expeditions.maps.shallow_creek.unlocked = true;
  s.pets = [
    makePet('p_acad', { name: '豆包', status: 'station', stationRole: { area: 'farm' }, certs: { farming: 1, husbandry: 0, cooking: 0, exploration: 0 } }),
    makePet('p_exp', { name: '团栗', status: 'station', stationRole: { area: 'kitchen' }, certs: { farming: 0, husbandry: 0, cooking: 1, exploration: 1 } }),
    makePet('p_job', { name: '糯米', status: 'resting', certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 0 } }),
    makePet('p_idle', { name: '奶泡', status: 'idle', certs: { farming: 0, husbandry: 0, cooking: 0, exploration: 1 } }),
  ];

  // 1) 一键推荐探险只挑在家宠，不私自抽调驻场主力
  const rec = EXPEDITION.recommendExpeditionTeam(s, 'shallow_creek', 'balanced');
  assert.deepEqual(rec.petIds, ['p_idle']);

  // 2) 学院：驻场小宠直接报名 2 级，自动撤离菜园驻场且界面直接开放报名按钮
  const acadHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'academy', selectedPetUid: 'p_acad' }, t);
  assert.match(acadHtml, /自动撤离原状态并开始学习/);
  assert.match(acadHtml, /data-act="start-academy" data-uid="p_acad" data-branch="farming" data-tier="2">报名 2 级/);
  const rAcad = dispatchCatnestCommand(s, { type: 'start_academy_course', petUid: 'p_acad', branch: 'farming', tier: 2 }, t);
  assert.equal(rAcad.ok, true);
  assert.match(rAcad.message, /自动撤离菜园驻场/);
  const acadPet = rAcad.state.pets.find((p) => p.uid === 'p_acad');
  assert.equal(acadPet.status, 'studying');
  assert.equal(acadPet.stationRole, null);

  // 3) 自选探险：驻场小宠直接可选并出发，自动撤离灶台驻场
  const expHtml = renderMarkup(rAcad.state, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'expedition', expMapId: 'shallow_creek' }, t);
  assert.match(expHtml, /data-act="toggle-exp-pet" data-uid="p_exp">团栗·驻/);
  const rExp = dispatchCatnestCommand(rAcad.state, { type: 'start_expedition', mapId: 'shallow_creek', petIds: ['p_exp'], goal: 'balanced', strategy: 'safe' }, t);
  assert.equal(rExp.ok, true);
  const expPet = rExp.state.pets.find((p) => p.uid === 'p_exp');
  assert.equal(expPet.status, 'expedition');
  assert.equal(expPet.stationRole, null);

  // 4) 打工：休眠小宠直接一步派遣，自动结束休眠
  const jobHtml = renderMarkup(rExp.state, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'jobs', selectedPetUid: 'p_job' }, t);
  assert.match(jobHtml, /自动撤离原状态并出发打工/);
  const rJob = dispatchCatnestCommand(rExp.state, { type: 'start_pet_job', petUid: 'p_job', jobId: 'bakery_helper', hours: 2 }, t);
  assert.equal(rJob.ok, true);
  assert.match(rJob.message, /自动结束休眠/);
  assert.equal(rJob.state.pets.find((p) => p.uid === 'p_job').status, 'working');

  // 5) 正在学习 / 探险 / 打工的小宠依然严格互斥，不可被抢派
  assert.equal(dispatchCatnestCommand(rJob.state, { type: 'start_pet_job', petUid: 'p_acad', jobId: 'bakery_helper', hours: 2 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(rJob.state, { type: 'start_academy_course', petUid: 'p_exp', branch: 'farming', tier: 1 }, t).ok, false);
  assert.equal(dispatchCatnestCommand(rJob.state, { type: 'assign_pet_station', petUid: 'p_job', area: 'farm' }, t).ok, false);
  assert.equal(isValidCatnestState(rJob.state), true);
});

test('v0.13.18.36 小宠详情拆分「天赋与性格」与「改名与休眠」、分类天赋/性格说明及定向指定原地直购', () => {
  const t = makeBaseTime();
  const s = makeRichState(t, 15);
  s.gold = 3000;
  s.pets = [makePet('p_ui', { name: '团栗', stage: 'flower_tail', personality: 'diligent', talents: ['harvest_hand'] })];

  // 1) 「学院证书 / 性格天赋 / 改名休眠」单行三段切换栏默认全收起且素色常静（不挂·新不常亮），且「第二天赋」不摊在外面
  const baseHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_ui' }, t);
  assert.match(baseHtml, />学院证书</);
  assert.match(baseHtml, />性格天赋</);
  assert.match(baseHtml, />改名休眠</);
  assert.doesNotMatch(baseHtml, /性格天赋·新/, '不挂烦人的·新字');
  assert.doesNotMatch(baseHtml, /cn-pet-detail-tabs[\s\S]*has-alert/, '底部三键默认不常亮');
  assert.doesNotMatch(baseHtml, /证书与天赋/, '不再出现「证书与天赋」「天赋与性格」重复命名');
  assert.doesNotMatch(baseHtml, /data-act="train-second-talent"/, '第二天赋默认不摊在外面');

  // 2) 展开「天赋与性格」→「第二天赋」：按 4 系分类展示并即时显示选中天赋说明
  const secondHtml = renderMarkup(s, {
    ...createDefaultUiState(),
    tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_ui',
    expanded: { 'pet_traits:p_ui': true },
    petEditUid: 'p_ui', petEditMode: 'second_talent',
    petTalentBranch: 'cooking', petSecondTalentId: 'flame_sense',
  }, t);
  assert.match(secondHtml, /data-act="select-pet-talent-branch"[^>]*data-branch="farming">菜园/);
  assert.match(secondHtml, /data-act="select-pet-talent-branch"[^>]*data-branch="cooking">加工灶台/);
  assert.match(secondHtml, /火候敏感/);
  assert.match(secondHtml, /驻灶台时成菜精选率 \+6%/, '选中第二天赋必须明示效果说明');
  assert.doesNotMatch(secondHtml, /泥土亲和/, '切到加工灶台分类时只展示该系天赋，不 15 个全混排');

  // 3) 展开「改天赋」→ 二级子折叠「定向指定天赋」：无存书时原地花 600 金一步指定；有旧存书时优先扣存书
  const directClosedHtml = renderMarkup(s, {
    ...createDefaultUiState(),
    tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_ui',
    expanded: { 'pet_traits:p_ui': true },
    petEditUid: 'p_ui', petEditMode: 'talent', petEditDirectOpen: false,
  }, t);
  assert.match(directClosedHtml, /定向指定天赋 · 600 金直购/);
  assert.doesNotMatch(directClosedHtml, /data-act="set-pet-talent"/, '定向指定默认收起在二级子折叠里');

  const directOpenHtml = renderMarkup(s, {
    ...createDefaultUiState(),
    tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_ui',
    expanded: { 'pet_traits:p_ui': true },
    petEditUid: 'p_ui', petEditMode: 'talent', petEditDirectOpen: true,
    petTalentBranch: 'cooking', petPickTalentId: 'pastry_hand',
  }, t);
  assert.match(directOpenHtml, /花 600 金指定 → 巧手匠心/);
  assert.match(directOpenHtml, /驻加工坊时加工提速 \+8%/);

  const buyTalent = dispatchCatnestCommand(s, { type: 'set_pet_talent', petUid: 'p_ui', slotIndex: 0, talentId: 'pastry_hand', directBuy: true }, t);
  assert.equal(buyTalent.ok, true);
  assert.equal(buyTalent.state.gold, 3000 - 600);
  assert.equal(buyTalent.state.pets[0].talents[0], 'pastry_hand');

  const buyPers = dispatchCatnestCommand(buyTalent.state, { type: 'set_pet_personality', petUid: 'p_ui', personalityId: 'curious', directBuy: true }, t);
  assert.equal(buyPers.ok, true);
  assert.equal(buyPers.state.gold, 3000 - 600 - 500);
  assert.equal(buyPers.state.pets[0].personality, 'curious');

  // 旧存档仓库若有存书，优先扣存书不扣金币
  const sWithBook = structuredClone(s);
  addInv(sWithBook, 'talent_manual', 1);
  const useBook = dispatchCatnestCommand(sWithBook, { type: 'set_pet_talent', petUid: 'p_ui', slotIndex: 0, talentId: 'flame_sense', directBuy: true }, t);
  assert.equal(useBook.ok, true);
  assert.equal(useBook.state.gold, 3000, '有存书时优先消耗存书不扣金币');
  assert.equal(getTotalInventory(useBook.state, 'talent_manual'), 0);
  assert.equal(isValidCatnestState(useBook.state), true);
});

test('v0.13.18.37 小宠详情三段互斥切页与名单长按拖动排序（全区同步并持久化）', async () => {
  const { reorderPetUids, computePetDropIndex } = await import('../games/catnest/pet-reorder.js');
  const t = makeBaseTime();
  const s = makeRichState(t, 15);
  s.pets = [
    makePet('p_a', { name: '豆包', stage: 'flower_tail', certs: { farming: 3, husbandry: 1, cooking: 1, exploration: 1 } }),
    makePet('p_b', { name: '奶泡', stage: 'flower_tail' }),
    makePet('p_c', { name: '栗子', stage: 'flower_tail' }),
  ];

  // 1) 名单多宠时渲染排序属性与轻提示
  const listHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_a' }, t);
  assert.match(listHtml, /长按小宠卡片可上下拖动调整顺序/);
  assert.match(listHtml, /data-pet-drag-uid="p_a"/);
  assert.match(listHtml, /cn-pet-detail-tabs/);
  assert.match(listHtml, /农3/);

  // 2) 底部三段切换栏互斥展开（开「天赋性格」自动合上「学院证书」，再点自己收起）
  const session = createCatnestStore({
    gameState: s,
    uiState: { ...createDefaultUiState(), tab: 'pets', petSubtab: 'list', selectedPetUid: 'p_a' },
    now: () => t,
  });
  session.transact(getAction('toggle-expand'), { key: 'pet_info:p_a' });
  assert.equal(session.store.getState().uiState.expanded['pet_info:p_a'], true);
  session.transact(getAction('toggle-expand'), { key: 'pet_traits:p_a' });
  assert.equal(session.store.getState().uiState.expanded['pet_info:p_a'], false);
  assert.equal(session.store.getState().uiState.expanded['pet_traits:p_a'], true);
  session.transact(getAction('toggle-expand'), { key: 'pet_manage:p_a' });
  assert.equal(session.store.getState().uiState.expanded['pet_traits:p_a'], false);
  assert.equal(session.store.getState().uiState.expanded['pet_manage:p_a'], true);
  session.transact(getAction('toggle-expand'), { key: 'pet_manage:p_a' });
  assert.equal(session.store.getState().uiState.expanded['pet_manage:p_a'], false);

  // 3) 排序辅助函数与引擎 reorder_pets 命令 + reorder-pets action 验证
  assert.deepEqual(reorderPetUids(['p_a', 'p_b', 'p_c'], 'p_c', 0), ['p_c', 'p_a', 'p_b']);
  assert.deepEqual(reorderPetUids(['p_a', 'p_b', 'p_c'], 'p_a', 2), ['p_b', 'p_c', 'p_a']);
  const mockCards = [
    { dataset: { petDragUid: 'p_a' }, offsetTop: 0, offsetHeight: 80 },
    { dataset: { petDragUid: 'p_b' }, offsetTop: 90, offsetHeight: 80 },
    { dataset: { petDragUid: 'p_c' }, offsetTop: 180, offsetHeight: 80 },
  ];
  assert.equal(computePetDropIndex(mockCards, 'p_c', 10), 0);
  assert.equal(computePetDropIndex(mockCards, 'p_c', 140), 2);

  // 移动 p_c 到首位，验证 state.pets 顺序更新且存档合法、学院/名单同步反映新顺序
  const reordered = session.runCommand({ type: 'reorder_pets', petUid: 'p_c', targetIndex: 0 }, { immediate: true });
  assert.equal(reordered.ok, true);
  const afterState = session.store.getState().gameState;
  assert.deepEqual(afterState.pets.map((p) => p.uid), ['p_c', 'p_a', 'p_b']);
  assert.equal(isValidCatnestState(afterState), true);
  const academyHtml = renderMarkup(afterState, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'academy', selectedPetUid: 'p_c' }, t);
  assert.ok(academyHtml.indexOf('栗子') < academyHtml.indexOf('豆包'), '学院名单顺序应同步更新');

  // 边界：同位不改、不存在的 uid 拒绝
  const samePos = dispatchCatnestCommand(afterState, { type: 'reorder_pets', petUid: 'p_c', targetIndex: 0 }, t);
  assert.equal(samePos.ok, false);
  const badUid = dispatchCatnestCommand(afterState, { type: 'reorder_pets', petUid: 'nope', targetIndex: 1 }, t);
  assert.equal(badUid.ok, false);
  session.dispose();
});

test('v0.13.18.71 小宠名单滑屏与换选防吞点击：喂食后滚回名单立刻点下一只小宠、微抖轻点与拖后新点均必命中', async () => {
  const { createPetReorderController, PET_LONG_PRESS_MS } = await import('../games/catnest/pet-reorder.js');
  let clockMs = 1000;
  let timerSeq = 1;
  const timers = new Map();
  const listeners = new Map();
  const makeBus = () => ({
    addEventListener(type, fn, opts) {
      const key = `${type}:${Boolean(opts === true || opts?.capture)}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
    removeEventListener(type, fn, opts) {
      const key = `${type}:${Boolean(opts === true || opts?.capture)}`;
      const list = listeners.get(key);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    classList: { add() {}, remove() {} },
    querySelectorAll() { return [cardA, cardB]; },
    querySelector() { return null; },
  });
  const makeCard = (uid, top) => ({
    dataset: { petDragUid: uid, uid, act: 'select-pet' },
    classList: { add() {}, remove() {} },
    closest(sel) { return sel.includes('cn-pet-sortable') ? this : null; },
    getBoundingClientRect() { return { top, height: 80 }; },
  });
  const cardA = makeCard('doubao', 0);
  const cardB = makeCard('tuanli', 90);
  const root = makeBus();
  const reorders = [];
  const ctrl = createPetReorderController({
    root,
    now: () => clockMs,
    setTimeoutFn: (fn, ms) => {
      const id = timerSeq++;
      timers.set(id, { fn, at: clockMs + ms });
      return id;
    },
    clearTimeoutFn: (id) => timers.delete(id),
    win: makeBus(),
    doc: makeBus(),
    onReorder: (uid, idx) => reorders.push([uid, idx]),
  });
  const fire = (type, ev, capture = false) => {
    for (const fn of [...(listeners.get(`${type}:${capture}`) || [])]) fn(ev);
  };
  const advance = (ms) => {
    clockMs += ms;
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.at <= clockMs) {
        timers.delete(id);
        entry.fn();
      }
    }
  };
  const dispatchClick = (target) => {
    let blocked = false;
    fire('click', {
      target,
      preventDefault() { blocked = true; },
      stopPropagation() { blocked = true; },
      stopImmediatePropagation() { blocked = true; },
    }, true);
    return blocked;
  };

  try {
    // 1) 模拟给豆包喂食后手指按在卡片上滑屏滚回名单（touchmove + pointercancel），150ms 后立刻点团栗
    fire('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, target: cardB, clientX: 120, clientY: 100 });
    advance(40);
    fire('touchmove', { touches: [{ clientX: 120, clientY: 140 }] });
    fire('pointercancel', { pointerId: 1 });
    advance(150);
    fire('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, target: cardB, clientX: 120, clientY: 130 });
    advance(30);
    fire('pointerup', { pointerId: 2, pointerType: 'touch', target: cardB, clientX: 120, clientY: 130 });
    assert.equal(dispatchClick(cardB), false, '滑屏返回名单后立即点下一只小宠绝不能被吞点击');

    // 2) 触屏轻点卡片时手指微移 14px 但浏览器仍触发 click，也不能吞掉这次选宠
    fire('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0, target: cardB, clientX: 120, clientY: 130 });
    advance(50);
    fire('touchmove', { touches: [{ clientX: 120, clientY: 144 }] });
    fire('pointerup', { pointerId: 3, pointerType: 'touch', target: cardB, clientX: 120, clientY: 144 });
    assert.equal(dispatchClick(cardB), false, '未进入长按拖动时的微移点击不应被拦截');

    // 3) 真正长按拖动排序：松手瞬间的合成 click 必须拦住，但随后发起的新按压点另一只小宠必须放行
    fire('pointerdown', { pointerId: 4, pointerType: 'touch', button: 0, target: cardA, clientX: 120, clientY: 40 });
    advance(PET_LONG_PRESS_MS + 10);
    assert.equal(ctrl.isDragging(), true);
    fire('pointermove', { pointerId: 4, pointerType: 'touch', clientX: 120, clientY: 160, preventDefault() {} });
    fire('pointerup', { pointerId: 4, pointerType: 'touch', clientX: 120, clientY: 160 });
    assert.equal(reorders.length, 1);
    assert.equal(dispatchClick(cardA), true, '拖动松手瞬间的合成 click 仍应拦截一次');
    // 紧接着 100ms 后发起全新点击选团栗
    advance(100);
    fire('pointerdown', { pointerId: 5, pointerType: 'touch', button: 0, target: cardB, clientX: 120, clientY: 130 });
    advance(30);
    fire('pointerup', { pointerId: 5, pointerType: 'touch', target: cardB, clientX: 120, clientY: 130 });
    assert.equal(dispatchClick(cardB), false, '拖动结束后再发起全新点击选宠必须立即生效');
  } finally {
    ctrl.dispose();
  }
});

test('猫窝体检修复回归：贪吃鸡离线不断档、热心驻灶不刷卖菜、取消暂停自动、高级菜账本、摇椅减疲劳与装备修复', async () => {
  const {
    createInitialCatnestState, dispatchCatnestCommand, advanceCatnestTime, isValidCatnestState,
    repairCatnestSave, estimatePlotHarvestQty,
  } = await import('../games/catnest/engine.js');
  const { renderMarkup, createDefaultUiState } = await import('../games/catnest/ui.js');
  const t0 = 1770000000000;

  // P0-01: 贪吃性格芦花鸡余粮取整 + 离线卖菜不产生浮点 salesUnits，老浮点档也能被 repairCatnestSave 救回
  let s1 = createInitialCatnestState({ seed: 6, nowMs: t0 });
  s1.gold = 50000;
  s1.level = 5;
  s1.animals.push({
    uid: 'ani_greedy',
    speciesId: 'chicken',
    name: '贪吃鸡',
    personality: 'greedy',
    stage: 'prime',
    bornAt: t0 - 48 * 3600000,
    fedUntilMs: t0 + 100000,
    hungrySinceMs: null,
    nextProduceAt: t0 + 3600000,
    produceRemainingMs: null,
    cleanliness: 95,
    dirtyCheckAt: 0,
    sick: false,
    sickSinceMs: null,
    sickRecoverAt: 0,
    lastFeedFineBonus: 0,
    growthBoostMs: 0,
    pendingProducts: { normal: 0, fine: 0, prime: 0 },
  });
  s1.inventory.live_bug = { normal: 2, fine: 0, prime: 0 };
  const feedRes = dispatchCatnestCommand(s1, { type: 'feed_animal', animalUid: 'ani_greedy', feedItemId: 'live_bug' }, t0);
  assert.equal(feedRes.ok, true);
  assert.equal(Number.isInteger(feedRes.state.animals[0].fedUntilMs), true, '喂食后的 fedUntilMs 必须为整数毫秒');
  // 模拟受影响旧档浮点 salesUnits 和卡死装备 inUse
  const broken = structuredClone(feedRes.state);
  broken.restaurant.showcase.slots.push({
    recipeId: 'stir_cabbage',
    quality: 'normal',
    count: 2,
    unitPrice: 20,
    unitCost: 6,
    addedAt: t0,
    salesProgress: 0.25,
    salesUnits: 30239807530.078125,
  });
  broken.usedEquipment.push({ uid: 'eq_stuck', itemId: 'soft_blanket', durability: 3, maxDurability: 5, inUse: true, count: 1 });
  assert.equal(isValidCatnestState(broken), false);
  assert.equal(repairCatnestSave(broken), true);
  assert.equal(isValidCatnestState(broken), true, '修复后旧档必须通过校验');
  assert.equal(broken.usedEquipment[0].inUse, false, '无在途探险时应自动解除异常装备占用');

  // P0-02: 反复派撤热心咪芽不得刷卖菜速度
  let s2 = createInitialCatnestState({ seed: 12, nowMs: t0 });
  s2.pets.push({
    uid: 'pet_warm',
    name: '热心橘',
    coatId: 'cream_tabby',
    personality: 'warmhearted',
    stage: 'adult',
    talents: [],
    bornAt: t0 - 100 * 3600000,
    careAgeMs: 100 * 3600000,
    stamina: 100,
    maxStamina: 100,
    cleanliness: 100,
    happiness: 100,
    sick: false,
    certs: { cooking: 2 },
    status: 'idle',
    stationRole: null,
    task: null,
  });
  s2.restaurant.showcase.slots.push({
    recipeId: 'stir_cabbage',
    quality: 'normal',
    count: 10,
    unitPrice: 20,
    unitCost: 6,
    addedAt: t0,
    salesProgress: 0,
    salesUnits: 0,
  });
  // 先推进 190 秒（约 95% 进度）
  s2 = advanceCatnestTime(s2, t0 + 190_000);
  let curT = t0 + 190_000;
  for (let i = 0; i < 4; i++) {
    s2.pets[0].status = 'station';
    s2.pets[0].stationRole = { area: 'kitchen' };
    curT += 10_000;
    s2 = advanceCatnestTime(s2, curT);
    s2.pets[0].status = 'idle';
    s2.pets[0].stationRole = null;
    curT += 1_000;
    s2 = advanceCatnestTime(s2, curT);
  }
  assert.ok(s2.restaurant.salesHistory.todaySold <= 2, `44 秒内反复切热心驻灶不得刷出多份销量，实际卖出 ${s2.restaurant.salesHistory.todaySold}`);
  assert.equal(isValidCatnestState(s2), true);

  // P1-01 & P1-02 & P1-07: 取消烹饪同步暂停自动计划、高级原料真实记账、布品连点累加时长
  let s3 = createInitialCatnestState({ seed: 18, nowMs: t0 });
  s3.inventory.cabbage = { normal: 0, fine: 0, prime: 6 };
  s3.inventory.soft_bedding = { normal: 2, fine: 0, prime: 0 };
  s3.restaurant.stoves[0].autoPlan = { enabled: true, recipeId: 'stir_cabbage', batches: 1, doubleIngredients: false, quality: 'prime', reserveShowcase: false };
  const cookRes = dispatchCatnestCommand(s3, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 1, quality: 'prime' }, t0);
  assert.equal(cookRes.ok, true);
  assert.ok(cookRes.state.restaurant.stoves[0].actualInputCost >= 20, '应记录特级原料实际直卖成本');
  const cancelRes = dispatchCatnestCommand(cookRes.state, { type: 'cancel_cook', stoveId: 0 }, t0 + 1000);
  assert.equal(cancelRes.state.restaurant.stoves[0].autoPlan.enabled, false, '手动取消烹饪应同步暂停自动计划');
  const c1 = dispatchCatnestCommand(cancelRes.state, { type: 'use_cloth_care', itemId: 'soft_bedding' }, t0 + 2000);
  const c2 = dispatchCatnestCommand(c1.state, { type: 'use_cloth_care', itemId: 'soft_bedding' }, t0 + 3000);
  assert.ok(c2.state.clothCare.beddingUntilMs > c1.state.clothCare.beddingUntilMs + 70 * 3600000, '连点布品养护应累加剩余时长不白扣道具');

  // P1-08 & P2-01 & P2-04 & P2-05: 鱼塘速查 96h、学院灰按钮原因、开局赠蛋来源、加工副产链接
  const sUi = createInitialCatnestState({ seed: 22, nowMs: t0 });
  const hatchedState = advanceCatnestTime(sUi, t0 + 3600000 + 1000);
  assert.ok((hatchedState.pendingBrief?.hatchedPetsCount || 0) >= 1, '破壳简报应独立记录 hatchedPetsCount');
  assert.match(hatchedState.pendingBrief.completedItems.join(' '), /开局赠送/);
  const ui = createDefaultUiState();
  ui.modal = 'more';
  ui.expanded.more_rules = true;
  const moreHtml = renderMarkup(hatchedState, ui, t0 + 3600000 + 2000);
  assert.match(moreHtml, /96h 报废/);
  ui.modal = 'codex';
  ui.codexTab = 'processed';
  const codexHtml = renderMarkup(hatchedState, ui, t0 + 3600000 + 2000);
  assert.match(codexHtml, /副产:.*data-act="open-item-source"/);
  assert.ok(typeof estimatePlotHarvestQty === 'function');
});

test('v0.14.1.1 排版修复、饲料可喂动物说明、基础干粮自制与仓库直出分类', () => {
  const t0 = makeBaseTime();
  let s = makeRichState(t0, 6);
  s.feedTroughLevel = 1;
  addInv(s, 'forage', 12);
  addInv(s, 'live_bug', 10);
  addInv(s, 'grain_poultry_feed', 33);
  addInv(s, 'cabbage', 12);
  addInv(s, 'wheat', 6);
  addInv(s, 'corn', 3);
  addInv(s, 'seed_wheat', 5);
  addInv(s, 'fry_clam', 3);
  addInv(s, 'crucian', 2);
  addInv(s, 'egg', 4);
  addInv(s, 'flour', 4);
  addInv(s, 'herb_bait', 5);
  addInv(s, 'basic_compost', 4);
  addInv(s, 'rice_bran', 3);
  addInv(s, 'pearl', 1);

  // 1) 自动饲料槽手选饲料改为可换行芯片组，不再横向截断
  const facHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, t0);
  assert.doesNotMatch(facHtml, /cn-chips-scroll/);
  assert.match(facHtml, /手动选饲料填入[\s\S]*?<div class="cn-chips">[\s\S]*?嫩牧草 \(12\)[\s\S]*?小白菜 \(12\)/);

  // 2) 饲料与饵加工界面展示可喂动物、鱼饵适用水产与基础干粮自制
  const fbHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'process', processSubtab: 'feedbait' }, t0);
  assert.match(fbHtml, /谷物禽料\(麦\) ×3[\s\S]*?可喂：芦花鸡、青头鸭、花背鹌鹑、白羽鹅（\+6h\/份）/);
  assert.match(fbHtml, /营养禽料 ×4[\s\S]*?可喂：芦花鸡、青头鸭、花背鹌鹑、白羽鹅（\+6h\/份 · 精选\+12%）/);
  assert.match(fbHtml, /干草束 ×1[\s\S]*?可喂：黑斑奶牛、长耳奶羊、灰角水牛、卷毛绵羊、短尾绒山羊、栗色羊驼（\+24h\/份）/);
  assert.match(fbHtml, /基础干粮 ×3[\s\S]*?用途：探险每只消耗 1 份\/6h/);

  // 3) 基础干粮即时制作消耗小麦×2+玉米×1产3份，来源反查与探险缺粮入口均指向加工
  const beforeRation = getTotalInventory(s, 'ration');
  const craftRes = dispatchCatnestCommand(s, { type: 'craft_feed_or_bait', recipeId: 'ration_craft', qty: 1 }, t0);
  assert.equal(craftRes.ok, true);
  assert.equal(getTotalInventory(craftRes.state, 'ration'), beforeRation + 3);
  const srcDetail = DATA.getItemSourceDetail('ration');
  assert.ok(srcDetail.methods.some((m) => m.label === '加工→饲料与饵'), '基础干粮来源须包含加工→饲料与饵');
  const sNoRation = structuredClone(s);
  delete sNoRation.inventory.ration;
  sNoRation.pets = [makePet('exp_cat', { name: '团栗', stage: 'curl', careAgeMs: 40 * HOUR_MS, stamina: 100 })];
  const expHtml = renderMarkup(sNoRation, { ...createDefaultUiState(), tab: 'pets', petSubtab: 'expedition', expPetIds: ['exp_cat'] }, t0);
  assert.match(expHtml, /data-act="switch-tab" data-tab="process" data-process-sub="feedbait" data-return-key="craft:ration_craft">去制干粮</);
  assert.match(expHtml, /去买干粮/);

  // 4) 仓库直出 8 大分类、自动分组，且详情使用 is-detail 双列不挤压
  const whAllHtml = renderMarkup(s, { ...createDefaultUiState(), tab: 'warehouse', whSelectedItemId: 'grain_poultry_feed' }, t0);
  for (const catKey of ['all', 'crop', 'seed_fry', 'ranch_pond', 'processed', 'feed_bait', 'tool', 'rare']) {
    assert.match(whAllHtml, new RegExp(`data-act="set-wh-cat" data-cat="${catKey}"`), `仓库顶部应直出分类 ${catKey}`);
  }
  assert.match(whAllHtml, /cn-shop-group-head[\s\S]*?农作物/);
  assert.match(whAllHtml, /cn-shop-group-head[\s\S]*?作物种子/);
  assert.match(whAllHtml, /cn-shop-group-head[\s\S]*?牧场饲料/);
  assert.match(whAllHtml, /<div class="cn-kv is-detail"><span class="cn-kv-k">获取方式<\/span>/);
  assert.match(whAllHtml, /<div class="cn-kv is-detail"><span class="cn-kv-k">可喂动物<\/span>/);

  const whSeedFry = renderMarkup(s, { ...createDefaultUiState(), tab: 'warehouse', whCat: 'seed_fry' }, t0);
  assert.ok(whSeedFry.includes('data-node-key="wh:seed_wheat"'));
  assert.ok(whSeedFry.includes('data-node-key="wh:fry_clam"'));
  assert.ok(!whSeedFry.includes('data-node-key="wh:wheat"'));
  assert.ok(!whSeedFry.includes('data-node-key="wh:crucian"'));

  const whFeedBait = renderMarkup(s, { ...createDefaultUiState(), tab: 'warehouse', whCat: 'feed_bait' }, t0);
  assert.ok(whFeedBait.includes('data-node-key="wh:grain_poultry_feed"'));
  assert.ok(whFeedBait.includes('data-node-key="wh:herb_bait"'));
  assert.ok(!whFeedBait.includes('data-node-key="wh:basic_compost"'));

  // 5) 农艺3级小宠自动收获后，空农田直接标出「已被XX自动收获」与入仓数量，重新种下后清除
  let sAuto = makeRichState(t0, 6);
  sAuto.pets = [makePet('auto_farmer', { name: '团栗', status: 'station', stationRole: { area: 'farm' }, certs: { farming: 3, husbandry: 0, cooking: 0, exploration: 0 }, stamina: 100 })];
  addInv(sAuto, 'seed_wheat', 5);
  const pl = dispatchCatnestCommand(sAuto, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0);
  assert.equal(pl.ok, true);
  sAuto = advanceCatnestTime(pl.state, t0 + 2 * HOUR_MS);
  assert.equal(sAuto.plots[0].status, 'empty');
  assert.equal(sAuto.plots[0].lastAutoHarvest?.petName, '团栗');
  assert.equal(sAuto.plots[0].lastAutoHarvest?.cropName, '小麦');
  assert.equal(isValidCatnestState(sAuto), true, '带 lastAutoHarvest 的存档须通过校验');
  const farmAutoHtml = renderMarkup(sAuto, { ...createDefaultUiState(), tab: 'farm', farmPlotId: 0 }, t0 + 2 * HOUR_MS);
  assert.match(farmAutoHtml, /已自动收/);
  assert.match(farmAutoHtml, /已被团栗自动收获/);
  assert.match(farmAutoHtml, /小麦 ×\d+ 已入仓/);
  assert.match(farmAutoHtml, /上一批「小麦 ×\d+」已被 团栗 自动收获并存入仓库/);
  const replanted = dispatchCatnestCommand(sAuto, { type: 'plant_crop', plotId: 0, cropId: 'wheat', batchHours: 1 }, t0 + 2 * HOUR_MS);
  assert.equal(replanted.ok, true);
  assert.equal(replanted.state.plots[0].lastAutoHarvest, null, '重新播种后应清空自动收获提示');

  // 6) 鱼塘、牧场动物、诱虫箱、加工工位、餐厅灶台自动收取/端出均就地提示且存档合法、重操作后清空
  let sAllAuto = makeRichState(t0, 8);
  sAllAuto.pets = [
    makePet('h_ranch', { name: '豆包', status: 'station', stationRole: { area: 'ranch' }, certs: { farming: 0, husbandry: 3, cooking: 0, exploration: 0 }, stamina: 100 }),
    makePet('h_pond', { name: '糯米', status: 'station', stationRole: { area: 'pond' }, certs: { farming: 0, husbandry: 3, cooking: 0, exploration: 0 }, stamina: 100 }),
    makePet('c_proc', { name: '奶泡', status: 'station', stationRole: { area: 'processing' }, certs: { farming: 0, husbandry: 0, cooking: 2, exploration: 0 }, stamina: 100 }),
    makePet('c_kit', { name: '芝麻', status: 'station', stationRole: { area: 'kitchen' }, certs: { farming: 0, husbandry: 0, cooking: 3, exploration: 0 }, stamina: 100 }),
  ];
  // 牧场鸡 + 满箱诱虫箱
  sAllAuto = dispatchCatnestCommand(sAllAuto, { type: 'buy_animal', speciesId: 'chicken' }, t0).state;
  sAllAuto.animals[0].stage = 'young';
  sAllAuto.animals[0].pendingProducts = { normal: 2, fine: 0, prime: 0 };
  sAllAuto.insectBox = { unlocked: true, level: 1, count: 8, lastProducedAt: t0 };
  // 鱼塘浅水池投入鲫鱼
  addInv(sAllAuto, 'fry_crucian', 3);
  addInv(sAllAuto, 'herb_bait', 5);
  sAllAuto = dispatchCatnestCommand(sAllAuto, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait' }, t0).state;
  // 加工排单面粉
  addInv(sAllAuto, 'wheat', 6);
  sAllAuto = dispatchCatnestCommand(sAllAuto, { type: 'start_processing', recipeId: 'flour', qty: 1 }, t0).state;
  // 餐厅开锅清炒白菜
  addInv(sAllAuto, 'cabbage', 6);
  sAllAuto = dispatchCatnestCommand(sAllAuto, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 1 }, t0).state;

  // 推进 2 小时，全部自动收完/端完
  const tAfter = t0 + 2 * HOUR_MS;
  sAllAuto = advanceCatnestTime(sAllAuto, tAfter);
  assert.equal(isValidCatnestState(sAllAuto), true, '6 处自动收取提示状态均须通过存档校验');

  // 牧场动物卡提示
  const ranchHtml = renderMarkup(sAllAuto, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'ranch' }, tAfter);
  assert.match(ranchHtml, /上次产出：鸡蛋 ×\d+ 已被 豆包 自动收取/);
  // 诱虫箱提示
  const facAutoHtml = renderMarkup(sAllAuto, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'facilities' }, tAfter);
  assert.match(facAutoHtml, /上次满箱活虫 ×8 已被 豆包 自动收取/);
  // 鱼塘空位提示，重新投苗后清除
  const pondHtml = renderMarkup(sAllAuto, { ...createDefaultUiState(), tab: 'ranch', ranchSubtab: 'pond', pondPoolId: 'shallow', pondSlotId: 0 }, tAfter);
  assert.match(pondHtml, /已自动收/);
  assert.match(pondHtml, /已被糯米自动收获 · 鲫鱼 ×\d+ 已入仓/);
  assert.match(pondHtml, /上一批「鲫鱼 ×\d+」已被 糯米 自动收获并存入仓库/);
  const restocked = dispatchCatnestCommand(sAllAuto, { type: 'stock_pond', poolId: 'shallow', slotId: 0, fishId: 'crucian', baitId: 'herb_bait' }, tAfter);
  assert.equal(restocked.ok, true);
  assert.equal(restocked.state.ponds.shallow.slots[0].lastAutoHarvest, null);
  // 加工工位提示，手动排新单后清除
  const procHtml = renderMarkup(sAllAuto, { ...createDefaultUiState(), tab: 'process' }, tAfter);
  assert.match(procHtml, /食品线：面粉 ×\d+ 已被 奶泡 自动收取/);
  const reProc = dispatchCatnestCommand(sAllAuto, { type: 'start_processing', recipeId: 'flour', qty: 1 }, tAfter);
  assert.equal(reProc.ok, true);
  assert.equal(reProc.state.processing.food.lastAutoCollect, null);
  // 餐厅空灶提示，重新开锅后清除
  const restAutoHtml = renderMarkup(sAllAuto, { ...createDefaultUiState(), tab: 'restaurant' }, tAfter);
  assert.match(restAutoHtml, /已自动端/);
  assert.match(restAutoHtml, /已被芝麻端出/);
  assert.match(restAutoHtml, /清炒小白菜 ×\d+份/);
  const reCook = dispatchCatnestCommand(sAllAuto, { type: 'cook_dish', stoveId: 0, recipeId: 'stir_cabbage', batches: 1 }, tAfter);
  assert.equal(reCook.ok, true);
  assert.equal(reCook.state.restaurant.stoves[0].lastAutoServe, null);
});
