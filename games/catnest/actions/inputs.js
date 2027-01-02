const query = new URL(import.meta.url).search;
const { CROPS, AQUATICS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { clampGoldInput, clampReserveInput } = await import(new URL(`../engine/validate.js${query}`, import.meta.url).href);

export function captureInputDraft(ui, el) {
  if (!el) return;
  const inputName = el.dataset?.input || el.getAttribute?.('data-input');
  if (!inputName || !('value' in el)) return;
  const val = String(el.value ?? '');
  if (inputName === 'wh-search') ui.whSearch = val;
  else if (inputName === 'pet-rename') {
    const uid = el.dataset?.uid || ui.selectedPetUid;
    if (uid) ui.petRenameMap[uid] = val;
  } else if (inputName === 'animal-rename') {
    const uid = el.dataset?.uid || el.getAttribute?.('data-uid');
    if (uid) ui.animalRenameMap[uid] = val;
  } else if (inputName === 'wh-keep-amount') {
    const itemId = el.dataset?.id || el.getAttribute?.('data-id') || ui.whSelectedItemId;
    if (itemId) ui.reserveDraftByItem[itemId] = val;
  } else if (inputName === 'ranch-daily-spend') {
    const spId = el.dataset?.speciesId || el.getAttribute?.('data-species-id') || ui.ranchRuleSpecies || 'chicken';
    ui.ranchDailySpendDraftBySpecies[spId] = val;
  } else if (inputName === 'ranch-min-reserve') {
    const spId = el.dataset?.speciesId || el.getAttribute?.('data-species-id') || ui.ranchRuleSpecies || 'chicken';
    ui.ranchMinReserveDraftBySpecies[spId] = val;
  }
}

export function handleInput(tx, name, value, extraDataset = {}, isLiveTyping = false) {
  const { ui, runCommand } = tx;
  switch (name) {
    case 'farm-crop': {
      ui.farmCropId = String(value);
      const crop = CROPS[ui.farmCropId];
      if (crop) ui.farmBatchHours = crop.batches[0] || crop.baseHours;
      break;
    }
    case 'farm-fert':
      ui.farmFertId = String(value || '');
      break;
    case 'farm-antibug':
      ui.farmAntiBug = Boolean(value);
      break;
    case 'farm-autorepeat':
      ui.farmAutoRepeat = Boolean(value);
      break;
    case 'ranch-rule-species':
      ui.ranchRuleSpecies = String(value);
      break;
    case 'ranch-autobuy':
    case 'ranch-allowsub':
    case 'ranch-daily-spend':
    case 'ranch-min-reserve': {
      const spId = extraDataset.speciesId || ui.ranchRuleSpecies || 'chicken';
      const prev = tx.gameState.animalFeedRules?.[spId] || {
        preferInventory: true,
        allowSubstitute: true,
        autoBuy: false,
        maxDailySpend: 200,
        minReserveGold: 100,
      };
      const next = { ...prev };
      if (name === 'ranch-autobuy') next.autoBuy = Boolean(value);
      if (name === 'ranch-allowsub') next.allowSubstitute = Boolean(value);
      if (name === 'ranch-daily-spend') {
        const valStr = String(value ?? '');
        if (isLiveTyping) {
          ui.ranchDailySpendDraftBySpecies[spId] = valStr;
          break;
        }
        const clean = clampGoldInput(valStr);
        ui.ranchDailySpendDraftBySpecies[spId] = String(clean);
        next.maxDailySpend = clean;
      }
      if (name === 'ranch-min-reserve') {
        const valStr = String(value ?? '');
        if (isLiveTyping) {
          ui.ranchMinReserveDraftBySpecies[spId] = valStr;
          break;
        }
        const clean = clampGoldInput(valStr);
        ui.ranchMinReserveDraftBySpecies[spId] = String(clean);
        next.minReserveGold = clean;
      }
      runCommand({ type: 'set_animal_feed_rule', speciesId: spId, rule: next });
      break;
    }
    case 'animal-rename':
      if (extraDataset.uid) {
        ui.animalRenameMap[extraDataset.uid] = String(value ?? '');
      }
      break;
    case 'pond-fish': {
      ui.pondFishId = String(value);
      const aq = AQUATICS[ui.pondFishId];
      if (aq && !aq.acceptBaits.includes(ui.pondBaitId)) {
        ui.pondBaitId = aq.acceptBaits[0] || 'herb_bait';
      }
      break;
    }
    case 'pond-bait':
      ui.pondBaitId = String(value);
      break;
    case 'pond-autorepeat':
      ui.pondAutoRepeat = Boolean(value);
      break;
    case 'rest-reserve':
      ui.restReserveShowcase = Boolean(value);
      break;
    case 'rest-double-ing':
      ui.restCookOrder = null;
      ui.restDoubleIng = Boolean(value);
      break;
    case 'pet-rename': {
      const uid = extraDataset.uid || ui.selectedPetUid;
      if (uid) ui.petRenameMap[uid] = String(value ?? '');
      break;
    }
    case 'pet-second-talent':
      ui.petSecondTalentId = String(value);
      break;
    case 'wh-search':
      ui.whSearch = String(value ?? '');
      break;
    case 'wh-keep-amount': {
      const itemId = extraDataset.id || ui.whSelectedItemId;
      const valStr = String(value ?? '');
      const cleanNum = clampReserveInput(valStr);
      const clean = valStr === '' ? '' : String(cleanNum);
      if (itemId) ui.reserveDraftByItem[itemId] = clean;
      ui.whKeepAmount = cleanNum;
      break;
    }
    default:
      break;
  }
}
