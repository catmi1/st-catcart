const query = new URL(import.meta.url).search;
const { createDefaultUiState } = await import(new URL(`../ui/shared.js${query}`, import.meta.url).href);
const { createInitialCatnestState, advanceCatnestTime, getPendingAlerts } = await import(new URL(`../engine.js${query}`, import.meta.url).href);

function toggleLandscape(tx) {
  const { ui, ctx } = tx;
  const next = !ui.landscape;
  ui.landscape = next;
  if (typeof ctx.setLandscape === 'function') {
    ctx.setLandscape(next);
  } else {
    try {
      ctx.storage.updatePrefs?.({ catnestLandscape: next });
    } catch (_) {}
  }
  return next;
}

function markPetGuideSeen(tx, collapseNow = false) {
  const { ui, ctx } = tx;
  try {
    ctx.storage.updatePrefs?.({ catnestPetGuideSeen: true });
  } catch (_) {}
  if (collapseNow) {
    ui.petGuideSeen = true;
    ui.expanded.pet_guide = false;
  }
}

function resetView(ui) {
  const { landscape, petGuideSeen } = ui;
  for (const key of Object.keys(ui)) delete ui[key];
  Object.assign(ui, createDefaultUiState(), { landscape, petGuideSeen });
}

function transitionTab(tx, nextTab) {
  const { ui } = tx;
  const prevTab = ui.tab;
  ui.restCookOrder = null;
  ui.farmRepeatCropId = null;
  if (prevTab === 'pets' && nextTab !== 'pets') {
    markPetGuideSeen(tx, true);
  }
  if (nextTab !== 'shop') ui.shopOrigin = null;
  ui.tab = nextTab;
  ui.retireUid = null;
  if (nextTab === 'pets') {
    ui.visitedPets = true;
    if (!ui.petGuideSeen && ui.expanded.pet_guide === undefined) {
      ui.expanded.pet_guide = true;
    }
    markPetGuideSeen(tx, false);
  }
}

function jumpToAlert(tx, kind, ds = {}) {
  const { ui } = tx;
  ui.modal = null;
  ui.briefSnapshot = null;
  ui.choreRewardText = null;
  if (kind.startsWith('plot_')) {
    transitionTab(tx, 'farm');
    ui.farmFilter = 'all';
    if (ds.plotId !== undefined && ds.plotId !== '') ui.farmPlotId = Number(ds.plotId);
  } else if (kind.startsWith('animal_')) {
    transitionTab(tx, 'ranch');
    ui.ranchSubtab = 'ranch';
    if (ds.speciesId) ui.expanded[`ranch:${ds.speciesId}`] = true;
  } else if (kind.startsWith('pond_')) {
    transitionTab(tx, 'ranch');
    ui.ranchSubtab = 'pond';
    if (ds.poolId) ui.pondPoolId = ds.poolId;
    if (ds.slotId !== undefined && ds.slotId !== '') ui.pondSlotId = Number(ds.slotId);
  } else if (kind.startsWith('insect_')) {
    transitionTab(tx, 'ranch');
    ui.ranchSubtab = 'facilities';
  } else if (kind.startsWith('stove_')) {
    transitionTab(tx, 'restaurant');
    if (ds.stoveId !== undefined && ds.stoveId !== '') ui.restStoveId = Number(ds.stoveId);
  } else if (kind.startsWith('process_')) {
    transitionTab(tx, 'process');
    ui.processSubtab = 'standard';
  } else if (kind.startsWith('pet_')) {
    transitionTab(tx, 'pets');
    ui.petSubtab = 'list';
    if (ds.petUid) {
      ui.selectedPetUid = ds.petUid;
    } else if (kind === 'pet_todo') {
      const targetPet = (tx.gameState?.pets || []).find(
        (p) => p && (p.sick || (p.status !== 'resting' && (p.stamina < 60 || p.cleanliness < 60 || p.happiness < 60))),
      );
      if (targetPet) ui.selectedPetUid = targetPet.uid;
    }
  }
}

export const coreActions = {
  'open-modal'(tx, ds) {
    const { ui, runCommand } = tx;
    const nextModal = ui.modal === ds.modal ? null : (ds.modal || null);
    ui.modal = nextModal;
    ui.sourceItemId = null;
    ui.sourceReturnModal = null;
    ui.restartArmed = false;
    if (nextModal === 'brief') {
      ui.briefExpanded = false;
      if (tx.gameState.pendingBrief) {
        ui.briefSnapshot = tx.gameState.pendingBrief;
        runCommand({ type: 'dismiss_brief' }, { immediate: true, silent: true });
      }
    } else {
      ui.briefSnapshot = null;
    }
    if (nextModal === 'chores' || nextModal === null) {
      ui.choreRewardText = null;
    }
  },
  'close-modal'(tx) {
    const { ui, runCommand } = tx;
    if (ui.modal === 'item_source' && ui.sourceReturnModal) {
      ui.modal = ui.sourceReturnModal;
      ui.sourceItemId = null;
      ui.sourceReturnModal = null;
      return;
    }
    const closingModal = ui.modal;
    ui.modal = null;
    ui.sourceItemId = null;
    ui.sourceReturnModal = null;
    ui.briefSnapshot = null;
    ui.choreRewardText = null;
    ui.restartArmed = false;
    // 若刚才开着其他弹窗期间有探险归来或咪芽破壳，关掉弹窗后立即补弹简报
    if (
      closingModal !== 'brief'
      && (tx.gameState.pendingBrief?.expeditionReports?.length > 0 || (tx.gameState.pendingBrief?.hatchedPetsCount || 0) > 0)
    ) {
      ui.briefExpanded = false;
      ui.briefSnapshot = tx.gameState.pendingBrief;
      ui.modal = 'brief';
      runCommand({ type: 'dismiss_brief' }, { immediate: true, silent: true });
    }
  },
  'open-item-source'(tx, ds) {
    const { ui } = tx;
    const itemId = String(ds.itemId || '').trim();
    if (!itemId) return;
    if (ui.modal && ui.modal !== 'item_source') {
      ui.sourceReturnModal = ui.modal;
    }
    ui.sourceItemId = itemId;
    ui.modal = 'item_source';
    ui.restartArmed = false;
  },
  'jump-item-source'(tx, ds) {
    const { ui } = tx;
    ui.modal = null;
    ui.sourceItemId = null;
    ui.sourceReturnModal = null;
    ui.briefSnapshot = null;
    ui.choreRewardText = null;
    if (ds.jumpModal) {
      ui.modal = ds.jumpModal;
      return;
    }
    const targetTab = ds.jumpTab || 'farm';
    transitionTab(tx, targetTab);
    if (targetTab === 'farm' && ds.cropId) {
      ui.farmCropId = ds.cropId;
    } else if (targetTab === 'ranch') {
      if (ds.jumpSub) ui.ranchSubtab = ds.jumpSub;
      if (ds.poolId) ui.pondPoolId = ds.poolId;
    } else if (targetTab === 'process') {
      if (ds.jumpSub) ui.processSubtab = ds.jumpSub;
      if (ds.jumpSub === 'standard') ui.processTierFilter = 'all';
    } else if (targetTab === 'pets') {
      if (ds.jumpSub) ui.petSubtab = ds.jumpSub;
    } else if (targetTab === 'shop' && ds.shopCat) {
      ui.shopCat = ds.shopCat;
    }
  },
  'jump-alert'(tx, ds) {
    jumpToAlert(tx, ds.kind || '', ds);
  },
  'dismiss-brief'(tx) {
    const { ui, runCommand } = tx;
    ui.modal = null;
    ui.briefSnapshot = null;
    runCommand({ type: 'dismiss_brief' }, { immediate: true, silent: true });
  },
  'view-brief-hazards'(tx) {
    const { ui, now } = tx;
    const alerts = getPendingAlerts(tx.gameState, now());
    const urgent = alerts.find((a) => a.level === 'danger') || alerts[0];
    if (urgent) jumpToAlert(tx, urgent.kind, urgent);
    else ui.modal = null;
    return urgent;
  },
  'toggle-brief-full'(tx) {
    const { ui } = tx;
    ui.briefExpanded = !ui.briefExpanded;
  },
  'set-codex-tab'(tx, ds) {
    const { ui } = tx;
    ui.codexTab = ds.tab || 'crops';
  },
  'open-guide'(tx, ds) {
    const { ui } = tx;
    const section = ds.guide || 'farm';
    ui.guideTab = section;
    ui.modal = 'guide';
    ui.restartArmed = false;
  },
  'set-guide-tab'(tx, ds) {
    const { ui } = tx;
    ui.guideTab = ds.tab || 'farm';
  },
  'toggle-landscape'(tx) {
    toggleLandscape(tx);
  },
  'toggle-manor-pause'(tx) {
    const { runCommand } = tx;
    runCommand({ type: 'toggle_manor_pause' }, { immediate: true });
  },
  'do-chore'(tx, ds) {
    const { ui, runCommand, toast } = tx;
    const res = runCommand({ type: 'do_chore', choreId: ds.id }, { immediate: true });
    if (res?.ok && res.message) {
      ui.choreRewardText = res.message;
      toast(res.message, 'info');
    }
  },
  'claim-emergency-seeds'(tx) {
    const { ui, runCommand, toast } = tx;
    const res = runCommand({ type: 'claim_emergency_seeds' }, { immediate: true });
    if (res?.ok && res.message) {
      ui.choreRewardText = res.message;
      toast(res.message, 'info');
    }
  },
  'arm-restart'(tx) {
    const { ui } = tx;
    ui.restartArmed = true;
  },
  'cancel-restart'(tx) {
    const { ui } = tx;
    ui.restartArmed = false;
  },
  'confirm-restart'(tx) {
    if (tx.readOnlyProtected) {
      tx.toast('只读保护中，请先重试读取或从只读提示确认清空重开', 'warning');
      return;
    }
    if (!tx.ui.restartArmed) return;
    const { ui, persist, toast, now, ctx } = tx;
    if (ctx.storage.isReadOnly?.() || ctx.storage.isCorruptReadOnly?.()) {
      ui.restartArmed = false;
      tx.readOnlyProtected = true;
      if (!ui.readOnlyAlert) {
        ui.readOnlyAlert = { reason: 'storage_read_error', backedUp: false, detail: '底层存储仍处于只读保护模式，无法写入新存档。', exportHint: null };
      }
      ui.readOnlyAlert.exportHint = '底层存储仍处于只读保护，无法写入新庄园；请先通过顶部壳层「设置 → 导出/重置存档」或在存储恢复后再点「重试读取」。';
      toast('底层存储仍为只读保护，无法覆盖重开', 'warning');
      return;
    }
    ui.restartArmed = false;
    ui.readOnlyAlert = null;
    ui.readOnlyResetArmed = false;
    tx.readOnlyProtected = false;
    ui.modal = null;
    resetView(ui);
    tx.gameState = createInitialCatnestState({ seed: Date.now(), nowMs: now() });
    persist(true);
    toast('已重新开启新庄园', 'info');
  },
  'retry-load-save'(tx) {
    const { ui, persist, toast, now, attemptLoadSave } = tx;
    const retryRes = attemptLoadSave({ retry: true });
    const canUnlock = !retryRes.readOnly
      && retryRes.status !== 'storage_read_error'
      && (retryRes.status === 'valid' || retryRes.status === 'empty' || retryRes.backedUp);
    if (canUnlock) {
      tx.readOnlyProtected = false;
      resetView(ui);
      tx.gameState = retryRes.status === 'valid' ? advanceCatnestTime(retryRes.state, now()) : retryRes.state;
      if (tx.gameState.pendingBrief) {
        ui.briefSnapshot = tx.gameState.pendingBrief;
        ui.modal = 'brief';
        tx.runCommand({ type: 'dismiss_brief' }, { silent: true });
      }
      persist(retryRes.backedUp || retryRes.status === 'empty');
      toast(
        retryRes.status === 'valid'
          ? '已重新读取并恢复庄园存档'
          : (retryRes.backedUp ? '已自动备份损坏存档并开启新庄园' : '已开启新庄园'),
        'info',
      );
    } else {
      tx.readOnlyProtected = true;
      ui.readOnlyAlert = {
        reason: retryRes.status,
        backedUp: retryRes.backedUp,
        detail: retryRes.detail,
        exportHint: ui.readOnlyAlert?.exportHint || null,
      };
      toast('存档仍异常，继续保持只读保护模式', 'warning');
    }
  },
  'export-corrupt-hint'(tx) {
    const { ui, ctx } = tx;
    let rawLen = 0;
    try {
      const raw = ctx.storage.exportCorruptedRawSave?.() ?? ctx.storage.getCorruptedRawSave?.();
      if (typeof raw === 'string') rawLen = raw.length;
    } catch (_) {}
    if (!ui.readOnlyAlert) {
      ui.readOnlyAlert = { reason: 'invalid_save', backedUp: false, detail: '', exportHint: '' };
    }
    ui.readOnlyAlert.exportHint = rawLen > 0
      ? `已检测到原始损坏存档文本（共 ${rawLen} 字符），请点击顶部壳层「设置 → 导出存档」保存备份后再清空重开。`
      : '请打开顶部壳层「设置 → 导出存档」或检查浏览器本地存储，确认备份后再清空重开。';
  },
  'arm-readonly-reset'(tx) {
    const { ui } = tx;
    ui.readOnlyResetArmed = true;
  },
  'cancel-readonly-reset'(tx) {
    const { ui } = tx;
    ui.readOnlyResetArmed = false;
  },
  'confirm-readonly-reset'(tx) {
    if (!tx.ui.readOnlyResetArmed || !tx.readOnlyProtected) return;
    const { ui, persist, toast, now, ctx } = tx;
    if (ctx.storage.isReadOnly?.() || ctx.storage.isCorruptReadOnly?.()) {
      ui.readOnlyResetArmed = false;
      tx.readOnlyProtected = true;
      if (!ui.readOnlyAlert) {
        ui.readOnlyAlert = { reason: 'storage_read_error', backedUp: false, detail: '底层存储仍处于只读保护模式，无法写入新存档。', exportHint: null };
      }
      ui.readOnlyAlert.exportHint = '底层存储仍处于只读保护，无法写入新庄园；请先通过顶部壳层「设置 → 导出/重置存档」或在存储恢复后再点「重试读取」。';
      toast('底层存储仍为只读保护，无法清空重开', 'warning');
      return;
    }
    tx.readOnlyProtected = false;
    ui.readOnlyAlert = null;
    ui.readOnlyResetArmed = false;
    resetView(ui);
    tx.gameState = createInitialCatnestState({ seed: Date.now(), nowMs: now() });
    persist(true);
    toast('已确认清空并开启新庄园', 'info');
  },
  'deliver-commission'(tx, ds) {
    const { ui, runCommand } = tx;
    const res = runCommand({ type: 'deliver_commission', commissionId: ds.id }, { immediate: true });
    if (res?.ok) {
      ui.guideStep5Done = true;
    }
  },
  'reroll-commission'(tx, ds) {
    const { runCommand } = tx;
    runCommand({ type: 'reroll_commission', commissionId: ds.id || undefined, all: ds.all === '1' }, { immediate: true });
  },
  'dismiss-guide'(tx) {
    const { ui } = tx;
    ui.guideDismissed = true;
  },
  'jump-guide'(tx, ds) {
    const { ui } = tx;
    transitionTab(tx, ds.tab || 'farm');
    if (ds.processSub) ui.processSubtab = ds.processSub;
    if (ds.shopCat) {
      ui.shopCat = ds.shopCat;
    }
  },
  'switch-tab'(tx, ds) {
    const { ui } = tx;
    if (ds.tab === 'shop' && ui.tab !== 'shop') {
      ui.shopOrigin = ds.shopCat ? { tab: ui.tab, key: ds.returnKey || '' } : null;
    }
    transitionTab(tx, ds.tab || 'farm');
    if (ds.processSub) ui.processSubtab = ds.processSub;
    if (ds.shopCat) {
      ui.shopCat = ds.shopCat;
    }
  },
  'toggle-expand'(tx, ds) {
    const { ui } = tx;
    if (ds.key === 'rest_ready') ui.restCookOrder = null;
    if (ds.key === 'pet_guide') {
      const cur = ui.expanded.pet_guide !== undefined ? Boolean(ui.expanded.pet_guide) : !ui.petGuideSeen;
      ui.expanded.pet_guide = !cur;
      ui.petGuideSeen = true;
      markPetGuideSeen(tx, false);
      return;
    }
    if (ds.key) {
      ui.retireUid = null;
      const petPanelMatch = /^pet_(info|traits|manage):(.+)$/.exec(ds.key);
      if (petPanelMatch) {
        const [, kind, uid] = petPanelMatch;
        const willOpen = !ui.expanded[ds.key];
        for (const other of ['info', 'traits', 'manage']) {
          if (other !== kind) ui.expanded[`pet_${other}:${uid}`] = false;
        }
        ui.expanded[ds.key] = willOpen;
        return;
      }
      ui.expanded[ds.key] = !ui.expanded[ds.key];
    }
  },
};
