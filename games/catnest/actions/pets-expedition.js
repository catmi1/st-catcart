const query = new URL(import.meta.url).search;
const { PET_PERSONALITIES, PET_TALENTS, getPetDispatchMinStamina, canPetSwitchToTask } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { recommendExpeditionTeam } = await import(new URL(`../expedition.js${query}`, import.meta.url).href);
const { advanceCatnestTime, getAvailableInventory } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

function sanitizeExpeditionSelection(tx) {
  const { ui } = tx;
  const eligibleSet = new Set(
    (tx.gameState.pets || [])
      .filter((p) => canPetSwitchToTask(p) && !p.sick && (p.stamina ?? 0) >= getPetDispatchMinStamina(p))
      .map((p) => p.uid),
  );
  ui.expPetIds = [...new Set(ui.expPetIds || [])]
    .filter((id) => eligibleSet.has(id))
    .slice(0, 3);

  const busyEqUids = new Set();
  for (const actExp of tx.gameState.expeditions?.active || []) {
    for (const u of actExp.equipmentUids || []) busyEqUids.add(u);
  }
  const freeUsedSet = new Set(
    (tx.gameState.usedEquipment || [])
      .filter((e) => !e.inUse && !busyEqUids.has(e.uid) && e.durability > 0)
      .map((e) => e.uid),
  );
  const nextEq = [];
  const invCounts = {};
  for (const ref of [...new Set(ui.expEquipmentUids || [])]) {
    if (nextEq.length >= 2) break;
    const sRef = String(ref);
    if (sRef.startsWith('inv:')) {
      const itemId = sRef.slice(4);
      const avail = getAvailableInventory(tx.gameState, itemId);
      if ((invCounts[itemId] || 0) < avail) {
        invCounts[itemId] = (invCounts[itemId] || 0) + 1;
        nextEq.push(sRef);
      }
    } else if (freeUsedSet.has(sRef)) {
      nextEq.push(sRef);
    }
  }
  ui.expEquipmentUids = nextEq;

  ui.expSupplies = [...new Set(ui.expSupplies || [])]
    .filter((id) => getAvailableInventory(tx.gameState, id) > 0)
    .slice(0, 2);
}

function syncSecondTalentDefault(tx, petUid) {
  const { ui } = tx;
  const pet = (tx.gameState.pets || []).find((p) => p.uid === petUid);
  if (!pet) return;
  const available = Object.values(PET_TALENTS).filter((t) => !(pet.talents || []).includes(t.id));
  if (!available.some((t) => t.id === ui.petSecondTalentId)) {
    ui.petSecondTalentId = available[0]?.id || '';
  }
}

function handleRenamePet(tx, petUid) {
  const { ui, persist, toast, now } = tx;
  if (tx.readOnlyProtected) {
    toast('只读保护模式下禁止修改', 'warning');
    return;
  }
  const nextName = String(ui.petRenameMap[petUid] || '').trim().slice(0, 14);
  if (!nextName) {
    toast('请输入有效名字', 'warning');
    return;
  }
  tx.gameState = advanceCatnestTime(tx.gameState, now());
  const pet = tx.gameState.pets.find((p) => p.uid === petUid);
  if (!pet) return;
  pet.name = nextName;
  delete ui.petRenameMap[petUid];
  persist(true);
}

export const petsActions = {
  'set-pet-subtab'(tx, ds) {
    const { ui } = tx;
    ui.petSubtab = ds.sub || 'list';
    if (ui.petSubtab === 'list') {
      const activeUid = ui.selectedPetUid || tx.gameState.pets?.[0]?.uid;
      if (activeUid) syncSecondTalentDefault(tx, activeUid);
    }
  },
  'select-pet'(tx, ds) {
    const { ui } = tx;
    ui.selectedPetUid = ds.uid || null;
    ui.petEditUid = null;
    ui.petEditMode = '';
    ui.petEditDirectOpen = false;
    ui.petRerollSlot = 0;
    ui.petPickTalentId = '';
    ui.petPickPersonalityId = '';
    if (ui.selectedPetUid) syncSecondTalentDefault(tx, ui.selectedPetUid);
  },
  'select-pet-care-tab'(tx, ds) {
    const { ui } = tx;
    const next = String(ds.care || '');
    ui.petCareTab = ui.petCareTab === next ? '' : next;
  },
  'care-pet'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'care_pet', petUid: ds.uid, action: ds.care, itemId: ds.itemId || undefined });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'care-all-pets'(tx) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'care_all_pets' });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'restore-last-assignments'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'restore_last_assignments' });
  },
  'rename-pet'(tx, ds) {
    handleRenamePet(tx, ds.uid);
  },
  'assign-station'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'assign_pet_station', petUid: ds.uid, area: ds.area || null });
  },
  'toggle-pet-rest'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'toggle_pet_resting', petUid: ds.uid, resting: ds.resting === '1' });
  },
  'buy-pet-memorial'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_pet_memorial', petUid: ds.uid }, { immediate: true });
  },
  'select-pet-second-talent'(tx, ds) {
    const { ui } = tx;
    ui.petSecondTalentId = String(ds.talentId || '');
  },
  'train-second-talent'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    syncSecondTalentDefault(tx, ds.uid);
    const res = runCommand({ type: 'train_second_talent', petUid: ds.uid, talentId: ui.petSecondTalentId }, { immediate: true });
    if (res?.ok) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      if (res.message) toast(res.message, 'info');
    }
  },
  'toggle-pet-edit'(tx, ds) {
    const { ui } = tx;
    const uid = ds.uid || null;
    const mode = ['talent', 'personality', 'second_talent'].includes(ds.mode) ? ds.mode : 'talent';
    if (ui.petEditUid === uid && ui.petEditMode === mode) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      ui.petEditDirectOpen = false;
    } else {
      ui.petEditUid = uid;
      ui.petEditMode = mode;
      ui.petEditDirectOpen = false;
      ui.petRerollSlot = 0;
      const pet = (tx.gameState.pets || []).find((p) => p.uid === uid);
      if (pet) {
        if (mode === 'talent' || mode === 'second_talent') {
          const avail = Object.values(PET_TALENTS).filter((t) => !(pet.talents || []).includes(t.id));
          const curId = mode === 'second_talent' ? ui.petSecondTalentId : ui.petPickTalentId;
          const picked = avail.find((t) => t.id === curId) || avail[0] || null;
          if (picked) {
            ui.petTalentBranch = picked.branch || 'farming';
            if (mode === 'second_talent') ui.petSecondTalentId = picked.id;
            else ui.petPickTalentId = picked.id;
          }
        } else {
          const avail = Object.values(PET_PERSONALITIES).filter((p) => p.id !== pet.personality);
          if (!avail.some((p) => p.id === ui.petPickPersonalityId)) ui.petPickPersonalityId = avail[0]?.id || '';
        }
      }
    }
  },
  'toggle-pet-edit-direct'(tx) {
    tx.ui.petEditDirectOpen = !tx.ui.petEditDirectOpen;
  },
  'select-pet-talent-branch'(tx, ds) {
    const { ui } = tx;
    const branch = ['farming', 'husbandry', 'cooking', 'exploration'].includes(ds.branch) ? ds.branch : 'farming';
    ui.petTalentBranch = branch;
    const pet = (tx.gameState.pets || []).find((p) => p.uid === (ds.uid || ui.petEditUid || ui.selectedPetUid));
    const owned = new Set(pet?.talents || []);
    const inBranch = Object.values(PET_TALENTS).filter((t) => t.branch === branch && !owned.has(t.id));
    if (inBranch.length > 0) {
      if (ui.petEditMode === 'second_talent') ui.petSecondTalentId = inBranch[0].id;
      else ui.petPickTalentId = inBranch[0].id;
    }
  },
  'select-pet-pers-group'(tx, ds) {
    const { ui } = tx;
    const group = ['farm_ranch', 'pond_proc', 'rest_work'].includes(ds.group) ? ds.group : 'farm_ranch';
    ui.petPersGroup = group;
    const groupIds = {
      farm_ranch: ['diligent', 'slow_warm', 'steady', 'clingy'],
      pond_proc: ['tidy', 'brave', 'independent', 'timid'],
      rest_work: ['greedy', 'careful', 'warmhearted', 'curious'],
    }[group] || [];
    const pet = (tx.gameState.pets || []).find((p) => p.uid === (ds.uid || ui.petEditUid || ui.selectedPetUid));
    const next = groupIds.find((id) => id !== pet?.personality);
    if (next) ui.petPickPersonalityId = next;
  },
  'select-reroll-slot'(tx, ds) {
    tx.ui.petRerollSlot = Math.max(0, Number(ds.slot) || 0);
  },
  'select-pet-pick-talent'(tx, ds) {
    tx.ui.petPickTalentId = String(ds.talentId || '');
  },
  'select-pet-pick-personality'(tx, ds) {
    tx.ui.petPickPersonalityId = String(ds.personalityId || '');
  },
  'reroll-pet-talent'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const slotIndex = ds.slot !== undefined ? Number(ds.slot) : (Number(ui.petRerollSlot) || 0);
    const res = runCommand({ type: 'reroll_pet_talent', petUid: ds.uid, slotIndex }, { immediate: true });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-pet-talent'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const slotIndex = ds.slot !== undefined ? Number(ds.slot) : (Number(ui.petRerollSlot) || 0);
    const talentId = String(ds.talentId || ui.petPickTalentId || '');
    const res = runCommand({ type: 'set_pet_talent', petUid: ds.uid, slotIndex, talentId, directBuy: true }, { immediate: true });
    if (res?.ok) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      ui.petEditDirectOpen = false;
      if (res.message) toast(res.message, 'info');
    }
  },
  'reroll-pet-personality'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'reroll_pet_personality', petUid: ds.uid }, { immediate: true });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-pet-personality'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const personalityId = String(ds.personalityId || ui.petPickPersonalityId || '');
    const res = runCommand({ type: 'set_pet_personality', petUid: ds.uid, personalityId, directBuy: true }, { immediate: true });
    if (res?.ok) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      ui.petEditDirectOpen = false;
      if (res.message) toast(res.message, 'info');
    }
  },
  'toggle-pet-edit'(tx, ds) {
    const { ui } = tx;
    const uid = ds.uid || null;
    const mode = ds.mode === 'personality' ? 'personality' : 'talent';
    if (ui.petEditUid === uid && ui.petEditMode === mode) {
      ui.petEditUid = null;
      ui.petEditMode = '';
    } else {
      ui.petEditUid = uid;
      ui.petEditMode = mode;
      ui.petRerollSlot = 0;
      const pet = (tx.gameState.pets || []).find((p) => p.uid === uid);
      if (pet) {
        if (mode === 'talent') {
          const avail = Object.values(PET_TALENTS).filter((t) => !(pet.talents || []).includes(t.id));
          if (!avail.some((t) => t.id === ui.petPickTalentId)) ui.petPickTalentId = avail[0]?.id || '';
        } else {
          const avail = Object.values(PET_PERSONALITIES).filter((p) => p.id !== pet.personality);
          if (!avail.some((p) => p.id === ui.petPickPersonalityId)) ui.petPickPersonalityId = avail[0]?.id || '';
        }
      }
    }
  },
  'select-reroll-slot'(tx, ds) {
    tx.ui.petRerollSlot = Math.max(0, Number(ds.slot) || 0);
  },
  'select-pet-pick-talent'(tx, ds) {
    tx.ui.petPickTalentId = String(ds.talentId || '');
  },
  'select-pet-pick-personality'(tx, ds) {
    tx.ui.petPickPersonalityId = String(ds.personalityId || '');
  },
  'reroll-pet-talent'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const slotIndex = ds.slot !== undefined ? Number(ds.slot) : (Number(ui.petRerollSlot) || 0);
    const res = runCommand({ type: 'reroll_pet_talent', petUid: ds.uid, slotIndex }, { immediate: true });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-pet-talent'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const slotIndex = ds.slot !== undefined ? Number(ds.slot) : (Number(ui.petRerollSlot) || 0);
    const talentId = String(ds.talentId || ui.petPickTalentId || '');
    const res = runCommand({ type: 'set_pet_talent', petUid: ds.uid, slotIndex, talentId }, { immediate: true });
    if (res?.ok) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      if (res.message) toast(res.message, 'info');
    }
  },
  'reroll-pet-personality'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'reroll_pet_personality', petUid: ds.uid }, { immediate: true });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-pet-personality'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const personalityId = String(ds.personalityId || ui.petPickPersonalityId || '');
    const res = runCommand({ type: 'set_pet_personality', petUid: ds.uid, personalityId }, { immediate: true });
    if (res?.ok) {
      ui.petEditUid = null;
      ui.petEditMode = '';
      if (res.message) toast(res.message, 'info');
    }
  },
  'start-academy'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'start_academy_course', petUid: ds.uid, branch: ds.branch, tier: Number(ds.tier) }, { immediate: true });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-job-hours'(tx, ds) {
    const { ui } = tx;
    ui.jobHours = Number(ds.hours) || 2;
  },
  'start-pet-job'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const res = runCommand({ type: 'start_pet_job', petUid: ds.uid, jobId: ds.jobId, hours: ui.jobHours });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'select-exp-map'(tx, ds) {
    const { ui } = tx;
    ui.expMapId = ds.mapId || 'shallow_creek';
  },
  'set-exp-goal'(tx, ds) {
    const { ui } = tx;
    ui.expGoal = ds.goal || 'balanced';
  },
  'set-exp-strategy'(tx, ds) {
    const { ui } = tx;
    ui.expStrategy = ds.strategy || 'safe';
  },
  'toggle-exp-advanced'(tx) {
    const { ui } = tx;
    ui.expAdvancedOpen = !ui.expAdvancedOpen;
  },
  'toggle-exp-logs-all'(tx) {
    const { ui } = tx;
    ui.expLogsShowAll = !ui.expLogsShowAll;
  },
  'toggle-map-preview'(tx) {
    const { ui } = tx;
    ui.mapPreviewOpen = !ui.mapPreviewOpen;
  },
  'toggle-fur-preview'(tx) {
    const { ui } = tx;
    ui.furPreviewOpen = !ui.furPreviewOpen;
  },
  'toggle-fur-effects'(tx) {
    const { ui } = tx;
    ui.furEffectsOpen = !ui.furEffectsOpen;
  },
  'toggle-exp-pet'(tx, ds) {
    const { ui } = tx;
    sanitizeExpeditionSelection(tx);
    const id = ds.uid;
    const idx = ui.expPetIds.indexOf(id);
    if (idx >= 0) ui.expPetIds.splice(idx, 1);
    else if (ui.expPetIds.length < 3) ui.expPetIds.push(id);
  },
  'toggle-exp-supply'(tx, ds) {
    const { ui } = tx;
    sanitizeExpeditionSelection(tx);
    const id = ds.id;
    const idx = ui.expSupplies.indexOf(id);
    if (idx >= 0) ui.expSupplies.splice(idx, 1);
    else if (ui.expSupplies.length < 2) ui.expSupplies.push(id);
  },
  'toggle-exp-eq'(tx, ds) {
    const { ui } = tx;
    sanitizeExpeditionSelection(tx);
    const ref = ds.ref;
    const idx = ui.expEquipmentUids.indexOf(ref);
    if (idx >= 0) ui.expEquipmentUids.splice(idx, 1);
    else if (ui.expEquipmentUids.length < 2) ui.expEquipmentUids.push(ref);
  },
  'quick-expedition'(tx) {
    const { ui, runCommand, toast } = tx;
    if (!tx.gameState.furniture?.bento_box?.built) {
      toast('建造家具【便当保温箱】后解锁探险「一键推荐并出发」', 'warning');
      return;
    }
    const rec = recommendExpeditionTeam(tx.gameState, ui.expMapId, ui.expGoal);
    const res = runCommand({
      type: 'start_expedition',
      mapId: ui.expMapId,
      petIds: rec.petIds,
      goal: ui.expGoal,
      strategy: ui.expStrategy,
      supplies: rec.supplies,
      equipmentUids: rec.equipmentUids,
    });
    if (res.ok) {
      ui.expPetIds = [];
      ui.expEquipmentUids = [];
      ui.expSupplies = [];
    }
  },
  'start-custom-expedition'(tx) {
    const { ui, runCommand, toast } = tx;
    sanitizeExpeditionSelection(tx);
    const res = runCommand({
      type: 'start_expedition',
      mapId: ui.expMapId,
      petIds: ui.expPetIds,
      goal: ui.expGoal,
      strategy: ui.expStrategy,
      supplies: ui.expSupplies,
      equipmentUids: ui.expEquipmentUids,
    });
    if (res.ok) {
      ui.expPetIds = [];
      ui.expEquipmentUids = [];
      ui.expSupplies = [];
      if (res.message) toast(res.message, 'info');
    }
  },
  'buy-map-memorial'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'buy_map_memorial', mapId: ds.mapId }, { immediate: true });
  },
  'build-furniture'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'build_furniture', furnitureId: ds.id, useMaterials: true }, { immediate: true });
  },
  'refine-furniture'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'refine_furniture', furnitureId: ds.id }, { immediate: true });
  },
};
