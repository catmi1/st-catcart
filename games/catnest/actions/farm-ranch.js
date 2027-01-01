const query = new URL(import.meta.url).search;
const { CROPS, AQUATICS } = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { advanceCatnestTime, dispatchCatnestCommand } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

function handleRenameAnimal(tx, animalUid) {
  const { ui, persist, toast, now } = tx;
  if (tx.readOnlyProtected) {
    toast('只读保护模式下禁止修改', 'warning');
    return;
  }
  const nextName = String(ui.animalRenameMap?.[animalUid] || '').trim().slice(0, 14);
  if (!nextName) {
    toast('请输入有效名称', 'warning');
    return;
  }
  tx.gameState = advanceCatnestTime(tx.gameState, now());
  const animal = tx.gameState.animals.find((a) => a.uid === animalUid);
  if (!animal) return;
  animal.name = nextName;
  persist(true);
}

export const farmActions = {
  'set-farm-filter'(tx, ds) {
    const { ui } = tx;
    ui.farmFilter = ds.filter || 'all';
  },
  'select-farm-plot'(tx, ds) {
    const { ui } = tx;
    ui.farmPlotId = Number(ds.plotId);
    ui.farmRepeatCropId = null;
    ui.uprootPlotId = null;
  },
  'select-farm-crop'(tx, ds) {
    const { ui } = tx;
    const cropId = String(ds.cropId || 'wheat');
    ui.farmCropId = cropId;
    ui.farmRepeatCropId = null;
    const crop = CROPS[cropId];
    if (crop) ui.farmBatchHours = crop.batches[0] || crop.baseHours;
  },
  'toggle-farm-all-crops'(tx) {
    const { ui } = tx;
    ui.farmAllCropsOpen = !ui.farmAllCropsOpen;
  },
  'toggle-farm-advanced'(tx) {
    const { ui } = tx;
    ui.farmAdvancedOpen = !ui.farmAdvancedOpen;
  },
  'select-farm-fert'(tx, ds) {
    const { ui } = tx;
    ui.farmFertId = String(ds.fertId || '');
  },
  'set-farm-batch'(tx, ds) {
    const { ui } = tx;
    ui.farmBatchHours = Number(ds.hours) || 1;
  },
  'plant-selected'(tx, ds = {}) {
    const { ui, runCommand, toast } = tx;
    const empty = tx.gameState.plots.find((p) => p.status === 'empty' && p.id === ui.farmPlotId)
      || tx.gameState.plots.find((p) => p.status === 'empty');
    if (!empty) {
      toast('暂无空闲土地', 'warning');
      return;
    }
    const result = runCommand({
      type: 'plant_crop',
      plotId: empty.id,
      cropId: ds.cropId || ui.farmCropId,
      batchHours: Number(ds.hours) || ui.farmBatchHours,
      fertilizerId: ui.farmFertId || null,
      antiBug: ui.farmAntiBug,
      autoRepeat: ui.farmAutoRepeat,
    });
    if (result.ok) {
      const next = result.state.plots.find((p) => p.status === 'empty');
      ui.farmPlotId = next?.id ?? empty.id;
      ui.farmCropId = ds.cropId || ui.farmCropId;
      ui.farmBatchHours = Number(ds.hours) || ui.farmBatchHours;
      ui.farmRepeatCropId = next ? ui.farmCropId : null;
      if (ui.farmFilter === 'empty' && result.state.plots.every((p) => p.status !== 'empty')) ui.farmFilter = 'all';
    }
  },
  'plant-all-empty'(tx, ds = {}) {
    const { ui, persist, toast, now } = tx;
    if (tx.readOnlyProtected) {
      toast('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
      return;
    }
    if (!tx.gameState.furniture?.tool_cabinet?.built) {
      toast('建造家具【四格工具柜】后解锁菜园「一键播满」', 'warning');
      return;
    }
    const empties = tx.gameState.plots.filter((p) => p.status === 'empty');
    let planted = 0;
    let lastReason = '';
    for (const p of empties) {
      const res = dispatchCatnestCommand(tx.gameState, {
        type: 'plant_crop',
        plotId: p.id,
        cropId: ds.cropId || ui.farmCropId,
        batchHours: Number(ds.hours) || ui.farmBatchHours,
        fertilizerId: ui.farmFertId || null,
        antiBug: ui.farmAntiBug,
        autoRepeat: ui.farmAutoRepeat,
      }, now());
      tx.gameState = res.state;
      if (!res.ok) {
        lastReason = res.reason || '';
        break;
      }
      planted += 1;
    }
    if (planted > 0) {
      persist(false);
    } else {
      toast(lastReason || '种子不足或无空闲土地', 'warning');
    }
  },
  'harvest-all-plots'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'harvest_all_plots', replant: false });
  },
  'care-all-plots'(tx) {
    const { persist, toast, now } = tx;
    if (tx.readOnlyProtected) {
      toast('只读保护模式下禁止写入，请先重试读取或确认清空重开', 'warning');
      return;
    }
    if (!tx.gameState.furniture?.tool_cabinet?.built) {
      toast('建造家具【四格工具柜】后解锁菜园一键「全浇除虫」', 'warning');
      return;
    }
    const r1 = dispatchCatnestCommand(tx.gameState, { type: 'water_all_plots' }, now());
    tx.gameState = r1.state;
    const r2 = dispatchCatnestCommand(tx.gameState, { type: 'debug_all_plots' }, now());
    tx.gameState = r2.state;
    if (r1.ok || r2.ok) {
      persist(false);
    } else {
      toast(r1.reason || r2.reason || '当前无法执行全浇除虫', 'warning');
    }
  },
  'water-plot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'water_plot', plotId: Number(ds.plotId) });
  },
  'debug-plot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'debug_plot', plotId: Number(ds.plotId) });
  },
  'spray-plot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'spray_plot', plotId: Number(ds.plotId) });
  },
  'fertilize-plot'(tx, ds) {
    const { ui, runCommand } = tx;
    const fertId = ds.fertId || ui.farmTopFertId || ui.farmFertId || 'basic_compost';
    const res = runCommand({ type: 'fertilize_plot', plotId: Number(ds.plotId), fertilizerId: fertId });
    if (res?.ok) ui.farmTopFertPickerOpen = false;
  },
  'toggle-farm-top-fert'(tx) {
    const { ui } = tx;
    ui.farmTopFertPickerOpen = !ui.farmTopFertPickerOpen;
  },
  'harvest-plot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'harvest_plot', plotId: Number(ds.plotId), replant: ds.replant === '1' });
  },
  'clear-withered-plot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'clear_withered_plot', plotId: Number(ds.plotId) });
  },
  'uproot-plot'(tx, ds) {
    const plotId = Number(ds.plotId);
    if (tx.ui.uprootPlotId !== plotId) {
      tx.ui.uprootPlotId = plotId;
      return;
    }
    const res = tx.runCommand({ type: 'uproot_plot', plotId });
    if (res?.ok) {
      tx.ui.uprootPlotId = null;
      if (res.message) tx.toast(res.message, 'info');
    }
  },
  'cancel-uproot'(tx) {
    tx.ui.uprootPlotId = null;
  },
  'toggle-plot-plan-editor'(tx, ds) {
    const { ui } = tx;
    const key = 'farm_plan_editor';
    const nextOpen = !ui.expanded[key];
    ui.expanded[key] = nextOpen;
    if (nextOpen) {
      const plot = tx.gameState.plots.find((p) => p.id === Number(ds.plotId));
      const src = plot?.autoPlan || (plot?.cropId ? { cropId: plot.cropId, batchHours: plot.batchHours, fertilizerId: plot.fertilizerId, antiBug: plot.antiBug } : null);
      if (src?.cropId && CROPS[src.cropId]) {
        ui.farmCropId = src.cropId;
        ui.farmBatchHours = CROPS[src.cropId].batches.includes(Number(src.batchHours)) ? Number(src.batchHours) : CROPS[src.cropId].baseHours;
        ui.farmFertId = src.fertilizerId || '';
        ui.farmAntiBug = Boolean(src.antiBug);
      }
    }
  },
  'save-plot-auto-plan'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const plotId = Number(ds.plotId);
    const cropId = ds.cropId || ui.farmCropId;
    const batchHours = Number(ds.hours) || ui.farmBatchHours;
    const res = runCommand({
      type: 'set_plot_auto_plan',
      plotId,
      enabled: true,
      cropId,
      batchHours,
      fertilizerId: ui.farmFertId || null,
      antiBug: Boolean(ui.farmAntiBug),
    });
    if (res?.ok) {
      ui.expanded.farm_plan_editor = false;
      if (res.message) toast(res.message, 'info');
    }
  },
  'toggle-plot-auto-plan'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({
      type: 'set_plot_auto_plan',
      plotId: Number(ds.plotId),
      enabled: ds.val === '1',
    });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'clear-plot-auto-plan'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const res = runCommand({ type: 'set_plot_auto_plan', plotId: Number(ds.plotId), clear: true });
    if (res?.ok) {
      ui.expanded.farm_plan_editor = false;
      if (res.message) toast(res.message, 'info');
    }
  },
  'set-farm-auto-buy'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'set_farm_auto_config', autoBuySeeds: ds.val === '1' });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-farm-min-reserve'(tx, ds) {
    const { runCommand, toast } = tx;
    const res = runCommand({ type: 'set_farm_auto_config', minReserveGold: Number(ds.gold) || 0 });
    if (res?.ok && res.message) toast(res.message, 'info');
  },
  'set-ranch-subtab'(tx, ds) {
    const { ui } = tx;
    ui.retireUid = null;
    ui.ranchSubtab = ds.sub === 'pond' ? 'pond' : (ds.sub === 'facilities' ? 'facilities' : 'ranch');
  },
  'collect-species-animals'(tx, ds) {
    farmActions['collect-all-animals'](tx, ds);
  },
  'feed-species-animals'(tx, ds) {
    farmActions['feed-all-animals'](tx, ds);
  },
  'collect-all-animals'(tx, ds = {}) {
    const res = tx.runCommand({ type: 'collect_all_animals', speciesId: ds.speciesId });
    if (res.ok) tx.toast(res.message, 'info');
  },
  'feed-all-animals'(tx, ds = {}) {
    const res = tx.runCommand({ type: 'feed_all_animals', speciesId: ds.speciesId });
    if (res.ok) tx.toast(res.message, 'info');
  },
  'clean-all-animals'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'clean_all_animals' });
  },
  'collect-insect-box'(tx) {
    const res = tx.runCommand({ type: 'collect_insect_box' });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'upgrade-insect-box'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'upgrade_insect_box' }, { immediate: true });
  },
  'upgrade-feed-trough'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'upgrade_feed_trough' }, { immediate: true });
  },
  'select-trough-feed'(tx, ds) {
    const { ui } = tx;
    if (ds.itemId) ui.troughFeedId = String(ds.itemId);
  },
  'fill-feed-trough'(tx, ds) {
    const { ui, runCommand } = tx;
    const itemId = ds.itemId || ui.troughFeedId || 'grain_poultry_feed';
    runCommand({ type: 'fill_feed_trough', itemId, qty: Number(ds.qty) || 1 }, { immediate: true });
  },
  'empty-feed-trough'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'empty_feed_trough', itemId: ds.itemId, qty: Number(ds.qty) || 1 }, { immediate: true });
  },
  'feed-animal'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'feed_animal', animalUid: ds.uid });
  },
  'clean-animal'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'clean_animal', animalUid: ds.uid });
  },
  'collect-animal'(tx, ds) {
    const res = tx.runCommand({ type: 'collect_animal', animalUid: ds.uid });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'heal-animal'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'heal_animal', animalUid: ds.uid });
  },
  'boost-animal-growth'(tx, ds) {
    const res = tx.runCommand({ type: 'boost_animal_growth', animalUid: ds.uid, itemId: ds.itemId });
    if (res.ok && res.message) tx.toast(res.message, 'info');
  },
  'retire-animal'(tx, ds) {
    if (tx.ui.retireUid !== ds.uid) {
      tx.ui.retireUid = ds.uid;
      return;
    }
    const res = tx.runCommand({ type: 'retire_animal', animalUid: ds.uid }, { immediate: true });
    if (res.ok) tx.ui.retireUid = null;
  },
  'cancel-retire'(tx) {
    tx.ui.retireUid = null;
  },
  'rename-animal'(tx, ds) {
    handleRenameAnimal(tx, ds.uid);
  },
  'unlock-pond'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'unlock_pond_pool', poolId: ds.poolId }, { immediate: true });
  },
  'expand-pond-slot'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'expand_pond_slot', poolId: ds.poolId }, { immediate: true });
  },
  'select-pond-pool'(tx, ds) {
    const { ui } = tx;
    const pId = ds.poolId || 'shallow';
    ui.pondPoolId = pId;
    const firstFish = Object.values(AQUATICS).find((a) => a.pool === pId);
    if (firstFish) {
      ui.pondFishId = firstFish.id;
      ui.pondBaitId = firstFish.acceptBaits[0] || 'herb_bait';
    }
    ui.pondSlotId = null;
  },
  'select-pond-slot'(tx, ds) {
    const { ui } = tx;
    ui.pondPoolId = ds.poolId || ui.pondPoolId;
    ui.pondSlotId = Number(ds.slotId);
    const matchFish = Object.values(AQUATICS).find((a) => a.pool === ui.pondPoolId);
    if (matchFish && AQUATICS[ui.pondFishId]?.pool !== ui.pondPoolId) {
      ui.pondFishId = matchFish.id;
      ui.pondBaitId = matchFish.acceptBaits[0] || 'herb_bait';
    }
  },
  'select-pond-fish'(tx, ds) {
    const { ui } = tx;
    const fId = String(ds.fishId || 'crucian');
    ui.pondFishId = fId;
    const aq = AQUATICS[fId];
    if (aq && !aq.acceptBaits.includes(ui.pondBaitId)) {
      ui.pondBaitId = aq.acceptBaits[0] || 'herb_bait';
    }
  },
  'select-pond-bait'(tx, ds) {
    const { ui } = tx;
    ui.pondBaitId = String(ds.baitId || 'herb_bait');
  },
  'stock-pond'(tx, ds = {}) {
    const { ui, runCommand, toast } = tx;
    const pool = tx.gameState.ponds[ui.pondPoolId];
    const slot = pool?.slots.find((s) => s.status === 'empty' && s.id === ui.pondSlotId)
      || pool?.slots.find((s) => s.status === 'empty');
    if (!slot) {
      toast('当前鱼塘无空闲养殖位', 'warning');
      return;
    }
    runCommand({
      type: 'stock_pond',
      poolId: ui.pondPoolId,
      slotId: slot.id,
      fishId: ds.fishId || ui.pondFishId,
      baitId: ds.baitId || ui.pondBaitId,
      autoRepeat: ui.pondAutoRepeat,
    });
  },
  'clean-pond'(tx, ds) {
    const { runCommand } = tx;
    const res = runCommand({ type: 'clean_pond', poolId: ds.poolId, usePurifier: ds.purifier === '1' });
    if (res.ok) tx.toast(res.message, 'info');
  },
  'harvest-pond'(tx, ds) {
    const res = tx.runCommand({ type: 'harvest_pond', poolId: ds.poolId, slotId: Number(ds.slotId), claimKingMode: ds.king || 'keep' });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'harvest-all-ponds'(tx) {
    const res = tx.runCommand({ type: 'harvest_all_ponds' });
    if (res?.ok && res.message) tx.toast(res.message, 'info');
  },
  'clear-spoiled-pond'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'clear_spoiled_pond', poolId: ds.poolId, slotId: Number(ds.slotId) });
  },
};
