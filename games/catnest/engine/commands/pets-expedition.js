const query = new URL(import.meta.url).search;
const {
  formatHoursShort, getPetSlotLimits, getPetDispatchMinStamina, canPetSwitchToTask, STATION_AREA_NAMES, EXPEDITION_SUPPLY_IDS, EXPEDITION_EQUIPMENT, FURNITURE, FURNITURE_REFINED_COST, EXPEDITION_MAPS,
  BASIC_PET_EGGS, getPetStageForCareHours, PET_CARE_ITEMS, PET_BASIC_CARE_COSTS, isPetCareFull,
  PET_PERSONALITIES, PET_PERSONALITY_REROLL_COST, PET_TALENTS, PET_TALENT_REROLL_COST, PET_TRAINING_ITEMS,
  ACADEMY_TIERS, ACADEMY_COURSES, TOWN_JOBS, ITEMS,
} = await import(new URL(`../../data.js${query}`, import.meta.url).href);
const {
  HOUR_MS, nextSeeded, makeUid, addInventory, getAvailableInventory, consumeInventory,
  getPetJobHours, getManorFurnitureEffects, getMapPermBonuses,
} = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { addXp, syncUnlocksForLevel, hatchPetEggInternal, assignPetStation, startPetJob } = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);
const { runImmediatePetAutomation } = await import(new URL(`../automation.js${query}`, import.meta.url).href);

const { EXPEDITION_GOALS, EXPEDITION_STRATEGIES } = await import(new URL(`../../expedition.js${query}`, import.meta.url).href);

function finishRecovery(pet, fed = false) {
  if (pet.status === 'recovering' && (fed || pet.stamina >= pet.maxStamina * 0.35)) pet.status = 'idle';
}

function basicCare(state, pet, action) {
  const clean = action === 'clean';
  if (isPetCareFull(pet, action)) return null;
  const cost = PET_BASIC_CARE_COSTS[action];
  const paid = state.gold >= cost ? cost : 0;
  state.gold -= paid;
  if (clean) pet.cleanliness = 100;
  else {
    pet.stamina = Math.min(pet.maxStamina, pet.stamina + 25);
    pet.happiness = Math.min(100, pet.happiness + 10);
  }
  finishRecovery(pet, !clean);
  return paid;
}

export const petsCommands = {
  // 咪芽、学院、打工、家具、探险
  hatch_egg({ state, command, t, fail, succeed, preEggIds, prePetsLen }) {
    const idx = state.petEggs.findIndex((e) => e.uid === command.eggUid);
    if (idx < 0) {
      if (preEggIds?.has(command.eggUid) && state.pets.length > prePetsLen) {
        const hatchedPet = state.pets[state.pets.length - 1];
        if (command.name && String(command.name).trim()) {
          hatchedPet.name = String(command.name).trim().slice(0, 30);
        }
        return succeed(`「${hatchedPet.name}」已到期自动孵化`, { pet: hatchedPet });
      }
      return fail('蛋不存在');
    }
    const egg = state.petEggs[idx];
    if (egg.hatchAt > t) return fail('尚未到孵化时间');
    const pet = hatchPetEggInternal(state, egg, command.name, t);
    state.petEggs.splice(idx, 1);
    return succeed(`「${pet.name}」孵化成功`, { pet });
  },

  buy_pet_egg({ state, command, t, fail, succeed }) {
    const basicIds = Object.keys(BASIC_PET_EGGS);
    const collectedCoats = state.expeditions?.permanentDiscoveries?.coats || [];
    let coatId = command.coatId;
    if (!coatId) {
      coatId = basicIds.find((c) => !collectedCoats.includes(c))
        || basicIds[(state.pets.length + state.petEggs.length) % basicIds.length];
    }
    const eggDef = BASIC_PET_EGGS[coatId];
    if (!eggDef) return fail('未知基础花色咪芽蛋');
    if (state.level < eggDef.unlockLevel) return fail(`需要庄园 Lv.${eggDef.unlockLevel}`);
    if (state.gold < eggDef.buyPrice) return fail(`金币不足（需 ${eggDef.buyPrice} 金）`);
    state.gold -= eggDef.buyPrice;
    const newEgg = {
      uid: makeUid(state, 'egg'),
      coatId: eggDef.coatId,
      sourceMapId: null,
      obtainedAt: t,
      hatchAt: t + HOUR_MS,
    };
    state.petEggs.push(newEgg);
    return succeed(`领养了「${eggDef.name}」（孵化 1h）`, { egg: newEgg });
  },

  care_pet({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (command.action === 'heal') {
      if (!pet.sick) return fail('当前健康');
      if (getAvailableInventory(state, 'pet_medicine') < 1) return fail('缺少宠物药剂');
      const effects = getManorFurnitureEffects(state, t);
      const savedMed = effects.healSpeedBonus > 0 && nextSeeded(state).chance(effects.healSpeedBonus);
      if (!savedMed && !consumeInventory(state, 'pet_medicine', 1, 'normal', false).ok) return fail('缺少宠物药剂');
      pet.sick = false;
      if (effects.healSpeedBonus > 0) {
        pet.stamina = Math.min(pet.maxStamina, pet.stamina + Math.round(100 * effects.healSpeedBonus));
      }
      finishRecovery(pet);
      return succeed(`${pet.name} 已恢复健康${savedMed ? '（小药柜节省了 1 份药剂）' : ''}`);
    }
    if (command.itemId) {
      const prop = PET_CARE_ITEMS[command.itemId];
      if (!prop) return fail('未知小宠照料道具');
      if (command.action && prop.careAction !== command.action) return fail('该道具不适用于此项照料');
      if (!consumeInventory(state, prop.id, 1, 'normal', false).ok) return fail(`${prop.name} 不足或已受保护`);
      if (prop.stamina > 0) pet.stamina = Math.min(pet.maxStamina, (pet.stamina || 0) + prop.stamina);
      if (prop.clean > 0) pet.cleanliness = Math.min(100, (pet.cleanliness || 0) + prop.clean);
      if (prop.mood > 0) pet.happiness = Math.min(100, (pet.happiness || 0) + prop.mood);
      if (prop.growthHours > 0) {
        pet.careAgeMs = (pet.careAgeMs || 0) + prop.growthHours * HOUR_MS;
        pet.stage = getPetStageForCareHours(pet.careAgeMs / HOUR_MS);
      }
      finishRecovery(pet, prop.careAction === 'feed');
      return succeed(`对 ${pet.name} 使用了「${prop.name}」${prop.growthHours > 0 ? `（成长 +${formatHoursShort(prop.growthHours)}）` : ''}`);
    }
    if (command.action === 'clean') {
      const paid = basicCare(state, pet, 'clean');
      if (paid === null) return succeed(`${pet.name} 已经很干净了（清洁 100）`);
      return succeed(
        paid > 0
          ? `已给 ${pet.name} 洗浴（花费 ${paid} 金 · 清洁 100）`
          : `金币不足，已免费给 ${pet.name} 洗浴（清洁 100）`,
      );
    }
    if (command.action === 'play') {
      const wasFull = (pet.happiness ?? 100) >= 100;
      pet.happiness = 100;
      return succeed(wasFull ? `${pet.name} 现在心情已经满分（心情 100）` : `陪 ${pet.name} 玩了一会儿（心情 100）`);
    }
    if (command.action === 'feed' || command.action === 'rest') {
      const paid = basicCare(state, pet, 'feed');
      if (paid === null) return succeed(`${pet.name} 精力充沛，现在不用喂食（体力 ${Math.round(pet.stamina)}/${pet.maxStamina}）`);
      return succeed(
        paid > 0
          ? `已喂食 ${pet.name}（花费 ${paid} 金 · 体力 ${Math.round(pet.stamina)}/${pet.maxStamina}）`
          : `金币不足，已免费喂食 ${pet.name}（体力 ${Math.round(pet.stamina)}/${pet.maxStamina}）`,
      );
    }
    return fail('未知照料方式');
  },

  care_all_pets({ state, command, t, fail, succeed }) {
    if (!state.furniture?.paw_basin?.built) return fail('需先建造家具「浅水洗爪盆」解锁小宠一键喂洗');
    let totalSpent = 0;
    let freeFallbackCount = 0;
    let caredCount = 0;
    for (const pet of state.pets) {
      if (pet.status === 'resting') continue;
      let touched = false;
      for (const action of ['clean', 'feed']) {
        const paid = basicCare(state, pet, action);
        if (paid === null) continue;
        if (paid === 0) freeFallbackCount += 1;
        totalSpent += paid;
        touched = true;
      }
      if (touched) caredCount += 1;
    }
    if (caredCount === 0) return succeed('所有活跃咪芽状态都很充沛，暂无需喂洗');
    const costNote = totalSpent > 0
      ? (freeFallbackCount > 0 ? `（花费 ${totalSpent} 金，余项金币不足已免费兜底）` : `（共花费 ${totalSpent} 金）`)
      : '（金币不足，已免费兜底照料）';
    return succeed(`已为 ${caredCount} 只活跃咪芽完成基础照料${costNote}`);
  },

  toggle_pet_resting({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (command.resting) {
      if (pet.status !== 'idle') return fail('请先结束当前工作再入休憩');
      pet.status = 'resting';
      return succeed(`${pet.name} 进入零消耗休憩`);
    } else {
      if (pet.status !== 'resting') return fail('未处于休憩状态');
      pet.status = 'idle';
      return succeed(`${pet.name} 已唤回庭院`);
    }
  },

  reorder_pets({ state, command, fail, succeed }) {
    if (!Array.isArray(state.pets) || state.pets.length < 2) return fail('小宠数量不足，无需排序');
    const uid = String(command.petUid || '');
    const curIndex = state.pets.findIndex((p) => p.uid === uid);
    if (curIndex < 0) return fail('咪芽不存在');
    const targetIndex = Math.min(state.pets.length - 1, Math.max(0, Math.floor(Number(command.targetIndex) || 0)));
    if (curIndex === targetIndex) return fail('顺序未变化');
    const [moved] = state.pets.splice(curIndex, 1);
    state.pets.splice(targetIndex, 0, moved);
    return succeed('小宠顺序已保存');
  },

  assign_pet_station(ctx) {
    const res = assignPetStation(ctx);
    if (res?.ok && ctx.command?.area) {
      runImmediatePetAutomation(ctx.state, ctx.t);
    }
    return res;
  },

  start_academy_course({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet || !canPetSwitchToTask(pet)) return fail('咪芽当前不可上学');
    if (pet.sick) return fail('请先治疗生病');
    const courses = ACADEMY_COURSES[command.branch];
    if (!courses) return fail('未知学院系别');
    const curTier = pet.certs?.[command.branch] || 0;
    const targetTier = command.tier ? Number(command.tier) : curTier + 1;
    if (targetTier !== curTier + 1 || targetTier > 4) return fail('须按初中高大师逐级考证');

    const tierCfg = ACADEMY_TIERS[targetTier - 1];
    const effects = getManorFurnitureEffects(state, t);
    const cost = Math.round(tierCfg.cost * (1 - effects.tuitionDiscount));
    if (state.gold < cost) return fail(`学费不足（需 ${cost} 金）`);

    const prevArea = pet.status === 'station' ? STATION_AREA_NAMES[pet.stationRole?.area] : '';
    const wasResting = pet.status === 'resting';
    const speedMult = 1 + effects.studySpeedBonus + (pet.talents.includes('sharp_memory') ? 0.10 : 0) + (pet.personality === 'curious' ? 0.08 : 0);
    const durMs = Math.round((tierCfg.hours * HOUR_MS) / speedMult);
    state.gold -= cost;
    pet.stationRole = null;
    pet.status = 'studying';
    pet.task = { type: 'study', branch: command.branch, tier: targetTier, startedAt: t, finishAt: t + durMs };
    const switchNote = prevArea ? `（已自动撤离${prevArea}驻场）` : (wasResting ? '（已自动结束休眠）' : '');
    return succeed(`${pet.name} 开始修读 ${courses[targetTier - 1].name}${switchNote}`);
  },

  train_second_talent({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet || !canPetSwitchToTask(pet)) return fail('咪芽当前不可训练');
    if (pet.stage === 'sprout' || pet.stage === 'curl') return fail('需要花尾期以上才能进修第二天赋');
    if (pet.talents.length >= 2) return fail('已掌握双天赋');
    if (!PET_TALENTS[command.talentId] || pet.talents.includes(command.talentId)) return fail('天赋无效或重复');
    const effects = getManorFurnitureEffects(state, t);
    const cost = Math.round(1500 * Math.max(0.5, 1 - effects.talentSpeedBonus));
    if (state.gold < cost) return fail(`学费不足（${cost} 金）`);
    state.gold -= cost;
    pet.talents.push(command.talentId);
    return succeed(`${pet.name} 习得第二天赋「${PET_TALENTS[command.talentId].name}」`);
  },

  reroll_pet_talent({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (!['idle', 'station', 'resting', 'recovering'].includes(pet.status)) {
      return fail('外出或学习中的咪芽暂不可重抽天赋');
    }
    if (!Array.isArray(pet.talents) || pet.talents.length === 0) return fail('该咪芽暂无可重抽的天赋');
    const slotIndex = Number.isInteger(Number(command.slotIndex)) ? Number(command.slotIndex) : 0;
    if (slotIndex < 0 || slotIndex >= pet.talents.length) return fail('天赋槽位无效');
    const cost = PET_TALENT_REROLL_COST;
    if (state.gold < cost) return fail(`金币不足（重抽需 ${cost} 金）`);
    const otherSlotIds = new Set(pet.talents.filter((_, idx) => idx !== slotIndex));
    const pool = Object.keys(PET_TALENTS).filter((id) => !otherSlotIds.has(id));
    if (pool.length === 0) return fail('暂无可抽取的天赋');
    const oldId = pet.talents[slotIndex];
    const newId = nextSeeded(state).pick(pool);
    state.gold -= cost;
    pet.talents[slotIndex] = newId;
    const oldName = PET_TALENTS[oldId]?.name || oldId;
    const newDef = PET_TALENTS[newId];
    if (newId === oldId) {
      return succeed(`${pet.name} 重抽天赋：仍抽到「${newDef.name}」（未变化）`);
    }
    return succeed(`${pet.name} 重抽天赋：「${oldName}」→「${newDef.name}」（${newDef.desc}）`);
  },

  set_pet_talent({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (!['idle', 'station', 'resting', 'recovering'].includes(pet.status)) {
      return fail('外出或学习中的咪芽暂不可更换天赋');
    }
    if (!Array.isArray(pet.talents) || pet.talents.length === 0) return fail('该咪芽暂无可替换的天赋');
    const slotIndex = Number.isInteger(Number(command.slotIndex)) ? Number(command.slotIndex) : 0;
    if (slotIndex < 0 || slotIndex >= pet.talents.length) return fail('天赋槽位无效');
    const targetId = String(command.talentId || '');
    const newDef = PET_TALENTS[targetId];
    if (!newDef) return fail('未知天赋');
    if (pet.talents[slotIndex] === targetId) return fail('当前已是该天赋，无需消耗道具');
    if (pet.talents.some((id, idx) => idx !== slotIndex && id === targetId)) {
      return fail('该咪芽已拥有此天赋，请选择其他天赋');
    }
    const book = PET_TRAINING_ITEMS.talent_manual;
    const usedBook = consumeInventory(state, book.id, 1, 'normal', false).ok;
    if (!usedBook) {
      if (!command.directBuy) {
        return fail(`缺少「${book.name}」（需 ${book.buyPrice} 金）`);
      }
      if ((state.gold || 0) < book.buyPrice) {
        return fail(`金币不足（定向指定需 ${book.buyPrice} 金）`);
      }
      state.gold -= book.buyPrice;
    }
    const oldName = PET_TALENTS[pet.talents[slotIndex]]?.name || pet.talents[slotIndex];
    pet.talents[slotIndex] = targetId;
    const costNote = usedBook ? `消耗存书「${book.name}」` : `花费 ${book.buyPrice} 金`;
    return succeed(`${costNote}，${pet.name} 天赋由「${oldName}」换为「${newDef.name}」（${newDef.desc}）`);
  },

  reroll_pet_personality({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (!['idle', 'station', 'resting', 'recovering'].includes(pet.status)) {
      return fail('外出或学习中的咪芽暂不可重抽性格');
    }
    const cost = PET_PERSONALITY_REROLL_COST;
    if (state.gold < cost) return fail(`金币不足（重抽需 ${cost} 金）`);
    const pool = Object.keys(PET_PERSONALITIES);
    if (pool.length === 0) return fail('暂无可抽取的性格');
    const oldId = pet.personality;
    const newId = nextSeeded(state).pick(pool);
    state.gold -= cost;
    pet.personality = newId;
    const oldName = PET_PERSONALITIES[oldId]?.name || oldId;
    const newDef = PET_PERSONALITIES[newId];
    if (newId === oldId) {
      return succeed(`${pet.name} 重抽性格：仍抽到「${newDef.name}」（未变化）`);
    }
    return succeed(`${pet.name} 重抽性格：「${oldName}」→「${newDef.name}」（${newDef.desc}）`);
  },

  set_pet_personality({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (!['idle', 'station', 'resting', 'recovering'].includes(pet.status)) {
      return fail('外出或学习中的咪芽暂不可更换性格');
    }
    const targetId = String(command.personalityId || '');
    const newDef = PET_PERSONALITIES[targetId];
    if (!newDef) return fail('未知性格');
    if (pet.personality === targetId) return fail('当前已是该性格，无需消耗道具');
    const book = PET_TRAINING_ITEMS.personality_manual;
    const usedBook = consumeInventory(state, book.id, 1, 'normal', false).ok;
    if (!usedBook) {
      if (!command.directBuy) {
        return fail(`缺少「${book.name}」（需 ${book.buyPrice} 金）`);
      }
      if ((state.gold || 0) < book.buyPrice) {
        return fail(`金币不足（定向指定需 ${book.buyPrice} 金）`);
      }
      state.gold -= book.buyPrice;
    }
    const oldName = PET_PERSONALITIES[pet.personality]?.name || pet.personality;
    pet.personality = targetId;
    const costNote = usedBook ? `消耗存书「${book.name}」` : `花费 ${book.buyPrice} 金`;
    return succeed(`${costNote}，${pet.name} 性格由「${oldName}」换为「${newDef.name}」（${newDef.desc}）`);
  },

  start_pet_job: startPetJob,

  restore_last_assignments({ state, command, t, fail, succeed }) {
    if (!state.furniture?.duty_bed?.built) return fail('需先建造家具「值班休息床」解锁一键续派岗位');
    let restored = 0;
    for (const pet of state.pets) {
      if (pet.status !== 'idle' || !pet.lastAssignment) continue;
      const { type, area, jobId, hours } = pet.lastAssignment;
      const assign = type === 'station' ? assignPetStation : type === 'job' ? startPetJob : null;
      if (!assign) continue;
      const result = assign({ state, command: { petUid: pet.uid, area, jobId, hours }, t, fail, succeed });
      if (result.ok) restored += 1;
    }
    if (restored > 0) runImmediatePetAutomation(state, t);
    return succeed(`已按上次安排恢复 ${restored} 只咪芽岗位`);
  },

  build_furniture({ state, command, t, fail, succeed }) {
    const fur = FURNITURE[command.furnitureId];
    if (!fur) return fail('未知家具');
    const fState = state.furniture[fur.id];
    if (fState?.built) return fail('已建造');
    if (fur.unlockLevel > state.level) return fail(`需要庄园 Lv.${fur.unlockLevel}`);
    if (fur.blueprintId && !state.expeditions.permanentDiscoveries.blueprints.includes(fur.blueprintId)) {
      return fail('尚未获得该限定家具图纸');
    }
    // Tier 1 允许直买成品折算；全部都允许花金币+材料建造（若缺材料则不扣）
    if (state.gold < fur.cost) return fail(`金币不足（需 ${fur.cost} 金）`);
    if (command.useMaterials !== false) {
      const consumedLog = [];
      let missing = false;
      for (const ing of fur.ingredients) {
        const res = consumeInventory(state, ing.id, ing.qty, 'normal');
        if (!res.ok) {
          missing = true;
          break;
        }
        consumedLog.push({ id: ing.id, consumed: res.consumed });
      }
      if (missing) {
        for (const prev of consumedLog) {
          for (const [q, n] of Object.entries(prev.consumed)) if (n > 0) addInventory(state, prev.id, n, q);
        }
        return fail('织造材料不足');
      }
    } else if (fur.tier > 1) {
      return fail('二档以上家具须消耗对应织造材料');
    } else {
      const matGold = fur.ingredients.reduce((s, i) => s + (ITEMS[i.id]?.sellPrice || 20) * i.qty * 2, 0);
      if (state.gold < fur.cost + matGold) return fail(`直接折算购买共需 ${fur.cost + matGold} 金`);
      state.gold -= matGold;
    }

    state.gold -= fur.cost;
    state.furniture[fur.id] = { built: true, refined: false };
    addXp(state, 25);
    return succeed(`已购置共享家具「${fur.name}」`);
  },

  refine_furniture({ state, command, t, fail, succeed }) {
    const fur = FURNITURE[command.furnitureId];
    const fState = state.furniture[command.furnitureId];
    if (!fur || !fState?.built) return fail('请先初建该家具');
    if (fState.refined) return fail('已精装');
    if (state.gold < FURNITURE_REFINED_COST.gold) return fail('金币不足');
    const consumedLog = [];
    for (const ing of FURNITURE_REFINED_COST.ingredients) {
      const res = consumeInventory(state, ing.id, ing.qty, 'normal');
      if (!res.ok) {
        for (const prev of consumedLog) {
          for (const [q, n] of Object.entries(prev.consumed)) if (n > 0) addInventory(state, prev.id, n, q);
        }
        return fail(`${ITEMS[ing.id]?.name} 不足`);
      }
      consumedLog.push({ id: ing.id, consumed: res.consumed });
    }
    state.gold -= FURNITURE_REFINED_COST.gold;
    fState.refined = true;
    addXp(state, 40);
    return succeed(`已精装「${fur.name}」`);
  },

  buy_pet_memorial({ state, command, t, fail, succeed }) {
    const pet = state.pets.find((p) => p.uid === command.petUid);
    if (!pet) return fail('咪芽不存在');
    if (pet.memorialBought) return fail('已制作专属纪念物');
    const hasMaster = Object.values(pet.certs || {}).some((c) => c >= 4);
    const hasExpert = Object.keys(TOWN_JOBS).some((jId) => getPetJobHours(pet, jId) >= 120);
    if (!hasMaster && !hasExpert) return fail('需要取得大师证或职业专家等级');
    const cost = hasMaster ? 5000 : 3000;
    if (state.gold < cost) return fail('金币不足');
    state.gold -= cost;
    pet.memorialBought = true;
    return succeed(`已为 ${pet.name} 定制专属纪念物`);
  },

  start_expedition({ state, command, t, fail, succeed }) {
    const map = EXPEDITION_MAPS[command.mapId];
    const mapState = state.expeditions.maps[command.mapId];
    if (!map || !mapState) return fail('未知探险地图');
    syncUnlocksForLevel(state);
    if (!mapState.unlocked) return fail(`需要庄园 Lv.${map.unlockLevel} 且先完成前序地图`);

    const limits = getPetSlotLimits(state.level);
    if (state.expeditions.active.length >= limits.expeditionTeams) {
      return fail(`探险队数量已达上限（${limits.expeditionTeams} 队）`);
    }

    const { petIds, goal = 'balanced', strategy = 'safe', supplies = [], equipmentUids: eqRefs = [] } = command;
    if (typeof goal !== 'string' || typeof strategy !== 'string'
      || !Object.hasOwn(EXPEDITION_GOALS, goal) || !Object.hasOwn(EXPEDITION_STRATEGIES, strategy)) return fail('请选择有效的探险目标和策略');
    for (const [ids, max] of [[petIds, 3], [eqRefs, 2], [supplies, 2]]) {
      if (!Array.isArray(ids) || ids.length > max || new Set(ids).size !== ids.length
        || !ids.every((id) => typeof id === 'string')) return fail('队伍或物资选择无效，请重新选择');
    }
    for (const id of supplies) {
      if (!EXPEDITION_SUPPLY_IDS.includes(id)) return fail('未知探险补给');
      if (getAvailableInventory(state, id) < 1) return fail(`${ITEMS[id].name}不足或受保护`);
    }
    if (petIds.length === 0) return fail('请选择 1~3 只咪芽');
    const teamPets = petIds.map((id) => state.pets.find((p) => p.uid === id)).filter(Boolean);
    if (teamPets.length !== petIds.length) return fail('包含无效咪芽');
    if (teamPets.some((p) => !canPetSwitchToTask(p) || p.sick || p.stamina < getPetDispatchMinStamina(p))) return fail('部分咪芽状态不佳或正在忙碌');
    if (teamPets.every((p) => p.stage === 'sprout')) return fail('幼芽期咪芽不能单独出征');

    const rationNeed = teamPets.length * Math.max(1, Math.round(map.hours / 6));
    if (getAvailableInventory(state, 'ration') < rationNeed) {
      return fail(`基础干粮不足或受保护（需 ${rationNeed} 份）`);
    }

    // 先校验所选旧装备与背包装备是否可用，禁止选择正在被其他在途队伍占用的装备
    const busyEqUids = new Set();
    for (const actExp of state.expeditions.active) {
      for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
    }
    const eqRequests = [];
    const invEqNeeds = {};
    for (const ref of eqRefs) {
      if (String(ref).startsWith('inv:')) {
        const itemId = String(ref).slice(4);
        if (!EXPEDITION_EQUIPMENT[itemId]) return fail('包含未知探险装备');
        invEqNeeds[itemId] = (invEqNeeds[itemId] || 0) + 1;
        if (getAvailableInventory(state, itemId) < invEqNeeds[itemId]) {
          return fail(`${EXPEDITION_EQUIPMENT[itemId].name} 库存不足或已锁定`);
        }
        eqRequests.push({ kind: 'inv', itemId });
      } else {
        const eqObj = state.usedEquipment.find((e) => e.uid === ref);
        if (!eqObj || eqObj.durability <= 0) return fail('所选装备已损坏或不存在');
        if (eqObj.inUse || busyEqUids.has(eqObj.uid)) return fail('所选装备正在其他探险队使用中');
        eqRequests.push({ kind: 'used', eqObj });
      }
    }

    // All selected items have been checked before consuming any supplies.
    consumeInventory(state, 'ration', rationNeed);
    const supplyQualities = supplies.map((id) => consumeInventory(state, id, 1).lastQuality);

    const eqUids = [];
    const perm = getMapPermBonuses(state);
    for (const req of eqRequests) {
      if (req.kind === 'inv') {
        const eqDef = EXPEDITION_EQUIPMENT[req.itemId];
        const eqRes = consumeInventory(state, req.itemId, 1, 'normal', false);
        if (eqRes.ok) {
          const extraDur = req.itemId === 'durable_net' ? perm.netDurabilityBonus : 0;
          const eqObj = {
            uid: makeUid(state, 'eq'),
            itemId: req.itemId,
            durability: eqDef.maxDurability + extraDur,
            maxDurability: eqDef.maxDurability + extraDur,
            inUse: true,
            count: 1,
          };
          state.usedEquipment.push(eqObj);
          eqUids.push(eqObj.uid);
        }
      } else {
        const eqObj = req.eqObj;
        if ((eqObj.count || 1) > 1) {
          eqObj.count -= 1;
          const splitObj = {
            uid: makeUid(state, 'eq'),
            itemId: eqObj.itemId,
            durability: eqObj.durability,
            maxDurability: eqObj.maxDurability,
            inUse: true,
            count: 1,
          };
          state.usedEquipment.push(splitObj);
          eqUids.push(splitObj.uid);
        } else {
          eqObj.inUse = true;
          eqUids.push(eqObj.uid);
        }
      }
    }

    const hasBornExplorer = teamPets.some((p) => (p.talents || []).includes('born_explorer'));
    const durationHours = hasBornExplorer ? map.hours * 0.92 : map.hours;
    const durationMs = Math.round(durationHours * HOUR_MS);

    const switchedFromStation = [];
    for (const p of teamPets) {
      if (p.status === 'station' || p.status === 'resting') {
        switchedFromStation.push(p.name);
      }
      p.stationRole = null;
      p.status = 'expedition';
      p.task = { type: 'expedition', mapId: map.id, startedAt: t, finishAt: t + durationMs };
    }

    state.expeditions.tripSeq = (Number(state.expeditions.tripSeq) || 0) + 1;
    const tripNo = state.expeditions.tripSeq;
    mapState.nextTripNo = Math.max(Number(mapState.nextTripNo) || 0, mapState.runs || 0) + 1;

    const exp = {
      uid: makeUid(state, 'exp'),
      mapId: map.id,
      petIds: [...petIds],
      goal,
      strategy,
      supplies: [...supplies],
      supplyQualities,
      equipmentUids: eqUids,
      startedAt: t,
      endAt: t + durationMs,
      runNumber: mapState.nextTripNo,
      tripNo,
    };
    state.expeditions.active.push(exp);
    const switchNote = switchedFromStation.length > 0 ? `（${switchedFromStation.join('、')}已自动撤离原状态）` : '';
    return succeed(`队伍已出发前往「${map.name}」（${formatHoursShort(durationHours)}）${switchNote}`, { tripNo, runNumber: mapState.nextTripNo });
  },

  buy_map_memorial({ state, command, t, fail, succeed }) {
    const map = EXPEDITION_MAPS[command.mapId];
    const mapState = state.expeditions.maps[command.mapId];
    if (!map || !mapState) return fail('未知地图');
    if (mapState.exploration < 100) return fail('需要地图探索度达到 100%');
    if (mapState.memorialBought) return fail('已收藏该地区纪念');
    if (state.gold < map.memorialCost) return fail('金币不足');
    if (getAvailableInventory(state, 'pearl') < 1) return fail('需要 1 颗珍珠镶嵌纪念收藏');
    consumeInventory(state, 'pearl', 1, 'normal');
    state.gold -= map.memorialCost;
    mapState.memorialBought = true;
    return succeed(`已制作「${map.name}」地区纪念收藏`);
  },

};
