/**
 * Mahjong controller glue: persistence slots, AI scheduling, command dispatch,
 * and event wiring. Presentation lives in ui/*.js, rules in presets/*.js,
 * match progression in core/match.js, and the state machine in core/engine.js.
 *
 * Hot-reload: propagate import.meta.url's query string to every submodule.
 */

const query = new URL(import.meta.url).search;
const {
  createInitialMahjongState,
  getTurnLegalActions,
  dispatchMahjongCommand,
  isValidMahjongState,
  normalizeMahjongSave,
  createMahjongSaveContainer,
  writeMahjongSaveSlot,
  getSaveSlotKey,
} = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const {
  createRedactedView,
  chooseTurnAction,
  chooseReactionAction,
  chooseDingqueSuit,
} = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const { tileName } = await import(new URL(`./tiles.js${query}`, import.meta.url).href);
const registry = await import(
  new URL(`./presets/registry.js${query}`, import.meta.url).href
);
const match = await import(new URL(`./core/match.js${query}`, import.meta.url).href);
const tableMod = await import(new URL(`./ui/table.js${query}`, import.meta.url).href);
const modalsMod = await import(new URL(`./ui/modals.js${query}`, import.meta.url).href);
const modeModalMod = await import(
  new URL(`./ui/mode-modal.js${query}`, import.meta.url).href
);

const {
  SEAT_NAMES,
  AI_SPEED_ORDER,
  AI_SPEED_LABELS,
  MELD_LABELS,
  getAiDelayMs,
} = tableMod;

// A two-tap restart/reset confirmation must not stay armed forever.
const ARM_TIMEOUT_MS = 3000;

export const mahjongGame = {
  id: 'mahjong',
  name: '麻将全集',
  icon: '🀄',
  subtitle: '大众 · 国标81番 · 四川血战血流 · 日本立直 · 多局制',
  engineModuleUrl: new URL(`./engine.js${query}`, import.meta.url).href,
  validateState: isValidMahjongState,

  mount(ctx) {
    let saved = ctx.storage.getGameData('mahjong');
    let saveContainer;
    let state;
    let fallbackHandled = false;

    // MEDIUM-1: never mount an unready-preset active slot via hometown rules.
    if (saved?.v === 2 && saved.slots && typeof saved.activeKey === 'string') {
      const activeSlot = saved.slots[saved.activeKey];
      const slotPresetId = activeSlot?.presetId || saved.activeKey.split(':')[0];
      if (activeSlot && !registry.isPresetReady(slotPresetId)) {
        const readySlots = {};
        for (const [key, slot] of Object.entries(saved.slots)) {
          if (registry.isPresetReady(slot?.presetId || key.split(':')[0])) readySlots[key] = slot;
        }
        const fallbackKey = getSaveSlotKey(registry.DEFAULT_PRESET_ID, 'endless');
        const fallbackSlot = readySlots[fallbackKey];
        const fallbackState = fallbackSlot && isValidMahjongState(fallbackSlot)
          ? JSON.parse(JSON.stringify(fallbackSlot))
          : createInitialMahjongState();
        let rebuilt = createMahjongSaveContainer(fallbackState);
        for (const slot of Object.values(readySlots)) {
          if (isValidMahjongState(slot)) rebuilt = writeMahjongSaveSlot(rebuilt, slot);
        }
        rebuilt = writeMahjongSaveSlot(rebuilt, fallbackState);
        state = fallbackState;
        saveContainer = rebuilt;
        fallbackHandled = true;
        ctx.toast?.('存档指向未就绪玩法，已回退到大众麻将·无尽模式', 'warning');
        ctx.storage.setGameData('mahjong', saveContainer, { immediate: true });
      }
    }

    let normalized = saved === null || fallbackHandled ? null : normalizeMahjongSave(saved);
    if (!fallbackHandled) {
      if (saved !== null && !normalized) {
        const backedUp = Boolean(ctx.storage.backupCrashSnapshot?.('mahjong:invalid_save'));
        // Isolate the corrupted active slot: salvage every other healthy mode slot
        // instead of wiping the entire multi-mode save container.
        const healthySlots = {};
        if (saved?.v === 2 && saved.slots && typeof saved.slots === 'object') {
          for (const [key, slot] of Object.entries(saved.slots)) {
            if (key === saved.activeKey) continue;
            try {
              const pid = slot?.presetId || registry.DEFAULT_PRESET_ID;
              if (!registry.isPresetReady(pid)) continue;
              if (isValidMahjongState(slot)) healthySlots[key] = JSON.parse(JSON.stringify(slot));
            } catch {
              /* ignore corrupt sibling slot */
            }
          }
        }
        const salvagedKeys = Object.keys(healthySlots);
        const fallbackKey = getSaveSlotKey(registry.DEFAULT_PRESET_ID, 'endless');
        state = healthySlots[fallbackKey]
          ? JSON.parse(JSON.stringify(healthySlots[fallbackKey]))
          : createInitialMahjongState();
        let rebuilt = createMahjongSaveContainer(state);
        for (const slot of Object.values(healthySlots)) {
          rebuilt = writeMahjongSaveSlot(rebuilt, slot);
        }
        rebuilt = writeMahjongSaveSlot(rebuilt, state);
        saveContainer = rebuilt;
        const preserveHint = salvagedKeys.length > 0 ? '，其余玩法存档已保留' : '';
        ctx.toast?.(
          backedUp
            ? `检测到当前麻将存档损坏，已自动备份并开启新局${preserveHint}`
            : `检测到当前麻将存档损坏，已开启新局${preserveHint}（备份失败）`,
          'warning',
        );
        ctx.storage.setGameData('mahjong', saveContainer, { immediate: true });
      } else if (normalized) {
        state = normalized.state;
        saveContainer = normalized.container;
        // Legacy v1 saves are upgraded into their hometown:endless slot immediately.
        if (normalized.upgraded) {
          ctx.storage.setGameData('mahjong', saveContainer, { immediate: true });
        }
      } else {
        state = createInitialMahjongState();
        saveContainer = writeMahjongSaveSlot(null, state);
        ctx.storage.setGameData('mahjong', saveContainer, { immediate: true });
      }
    }

    let currentPreset = registry.getLoadedPreset(state.presetId || registry.DEFAULT_PRESET_ID);
    let pendingPresetId = state.presetId || registry.DEFAULT_PRESET_ID;
    let pendingFormat = state.matchFormat || match.DEFAULT_MATCH_FORMAT;
    let pendingVariant = state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
    let pendingRiichiRed = state.presetOptions?.redFives !== false;

    // Keep the shell's top title in sync with the active ruleset (not always 大众麻将).
    function syncHeaderTitle() {
      try {
        ctx.setHeaderTitle?.(currentPreset.name);
      } catch {
        /* optional shell capability */
      }
    }
    syncHeaderTitle();
    let localGuideDismissed = Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
    let localLandscape = Boolean(ctx.getPrefs?.()?.mahjongLandscape);
    let aiTimerId = null;
    let armTimerId = null;
    let disposed = false;

    // Transient UI-only state (never persisted)
    const ui = {
      resultHidden: false,
      selectedTileIndex: null,
      chiPickerOpen: false,
      gangPickerOpen: false,
      riichiPickMode: false,
      riichiDiscards: [],
      guideOpen: false,
      guideTab: 'patterns',
      tenpaiPopupOpen: false,
      offTurnHintText: '',
      restartArmed: false,
      resetArmed: false,
      modeModalOpen: false,
      moreMenuOpen: false,
      riichiPopOpen: false,
      favHighlightPayload: null,
      favHighlightSaved: false,
      favPromptDismissed: false,
      fanExplain: null,
      pendingShake: { rx: false, wait: false, tileIdx: null },
      lastNotice: `第 ${state.roundNo} 局 · ${SEAT_NAMES[state.dealer]}坐庄`,
    };

    const BIG_WIN_FAN_THRESHOLDS = { guobiao: 12, riichi: 5, sichuan: 4, hometown: 4 };

    function hashHighlightSignature(sig) {
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < sig.length; i += 1) {
        const ch = sig.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ ch, 0x85ebca6b) >>> 0;
      }
      return `${h1.toString(36)}${h2.toString(36)}`;
    }

    function getWinFanTotal(win) {
      const bd = win?.breakdown || {};
      return Number(
        bd.totalFan ?? bd.fan ?? bd.han ?? ((bd.subtotal || 0) * (bd.multiplier || 1)),
      ) || 0;
    }

    function buildPlayerWinHighlight(st) {
      if (!st) return null;
      const presetId = state.presetId || currentPreset.id || 'guobiao';
      const rawList = Array.isArray(st.wins) && st.wins.length > 0
        ? st.wins
        : (Array.isArray(st.winners) ? st.winners : []);
      const myWins = rawList.filter((w) => (w.winnerSeat ?? w.seat) === 0);
      if (myWins.length === 0) return null;
      const bestWin = myWins.reduce((best, cur) => {
        const curFan = getWinFanTotal(cur);
        const bestFan = getWinFanTotal(best);
        if (curFan !== bestFan) return curFan > bestFan ? cur : best;
        return (Number(cur.totalWon) || 0) > (Number(best.totalWon) || 0) ? cur : best;
      });
      const bd = bestWin.breakdown || {};
      const fanTotal = getWinFanTotal(bestWin);
      const fans = [
        ...(Array.isArray(bd.patterns) ? bd.patterns.map((p) => ({ id: p.id, name: p.name, fan: p.base })) : []),
        ...(Array.isArray(bd.extras) ? bd.extras.map((e) => ({ id: e.id, name: e.name, fan: e.points })) : []),
      ];
      const handTiles = Array.isArray(bestWin.hand) ? bestWin.hand.slice() : [];
      const melds = JSON.parse(JSON.stringify(bestWin.melds || []));
      const winTile = bestWin.winTile ?? st.winTile ?? null;
      const rawScoreDelta = st.scoreDeltas?.[0];
      const scoreDelta =
        rawScoreDelta !== undefined && rawScoreDelta !== null && Number.isFinite(Number(rawScoreDelta))
          ? Number(rawScoreDelta)
          : (Number(bestWin.totalWon) || 0);
      const isSelfDraw = Boolean(
        bd.isSelfDraw ?? bestWin.isSelfDraw ?? (bestWin.kind === 'self_draw' || bestWin.type === 'self_draw' || st.kind === 'self_draw'),
      );
      const roundNo = st.roundNo ?? state.roundNo ?? 1;
      const threshold = BIG_WIN_FAN_THRESHOLDS[presetId] ?? 12;
      const sortedHand = handTiles.slice().sort((a, b) => a - b);
      const meldsSig = melds
        .map((m) => `${m.type}:${(m.tiles || []).slice().sort((a, b) => a - b).join(',')}`)
        .join('|');
      const featureSig = `${presetId}|r${roundNo}|f${fanTotal}|s${scoreDelta}|w${winTile ?? ''}|sd${isSelfDraw ? 1 : 0}|h:${sortedHand.join(',')}|m:${meldsSig}`;
      const id = `mj_${presetId}_r${roundNo}_f${fanTotal}_${hashHighlightSignature(featureSig)}`;
      return {
        id,
        gameId: 'mahjong',
        presetId,
        presetName: currentPreset.name,
        fanTotal,
        scoreDelta,
        fans,
        handTiles,
        melds,
        winTile,
        isSelfDraw,
        roundNo,
        threshold,
        isBigWin: fanTotal >= threshold,
      };
    }

    function syncSettlementHighlightState({ resetDismissed = false } = {}) {
      if (state.phase === 'round_over' && state.lastSettlement) {
        const hl = buildPlayerWinHighlight(state.lastSettlement);
        ui.favHighlightPayload = hl;
        ui.favHighlightSaved = Boolean(hl && ctx.isMahjongHighlightSaved?.(hl.id));
        if (resetDismissed) ui.favPromptDismissed = false;
      } else {
        ui.favHighlightPayload = null;
        ui.favHighlightSaved = false;
        ui.favPromptDismissed = false;
      }
    }

    syncSettlementHighlightState({ resetDismissed: true });

    function currentPrefs() {
      const prefs = { ...(ctx.getPrefs?.() || {}) };
      if (typeof ctx.storage?.updatePrefs !== 'function') {
        prefs.mahjongLandscape = localLandscape;
        prefs.mahjongGuideDismissed = localGuideDismissed;
      }
      return prefs;
    }

    function isGuideDismissed() {
      if (typeof ctx.storage?.updatePrefs === 'function') {
        return Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
      }
      return localGuideDismissed || Boolean(ctx.getPrefs?.()?.mahjongGuideDismissed);
    }

    function isLandscapeMode() {
      if (typeof ctx.storage?.updatePrefs === 'function') {
        return Boolean(ctx.getPrefs?.()?.mahjongLandscape);
      }
      return localLandscape;
    }

    const root = document.createElement('div');
    root.className = 'spa-mj';
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);

    const bridge = {
      getState: () => state,
      getUi: () => ui,
      getPrefs: currentPrefs,
      getTurnLegalActions,
      getModeLabel: () => {
        const variant = state.presetId === 'sichuan'
          ? (state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan')
          : null;
        return match.formatMatchBadge(
          currentPreset.shortName,
          state.matchFormat || match.DEFAULT_MATCH_FORMAT,
          state.matchProgress,
          { variant },
        );
      },
      getPreset: () => currentPreset,
      isGuideDismissed,
    };
    const tableUi = tableMod.createTableRenderer(bridge);
    const modalsUi = modalsMod.createModalsRenderer(bridge);

    function persist(immediate = false) {
      saveContainer = writeMahjongSaveSlot(saveContainer, state);
      ctx.storage.setGameData('mahjong', saveContainer, { immediate });
    }

    function clearAiTimer() {
      if (aiTimerId !== null) {
        ctx.scheduler.cancel(aiTimerId);
        aiTimerId = null;
      }
    }

    function clearAllTimers() {
      clearAiTimer();
      clearArmTimer();
    }

    function clearArmTimer() {
      if (armTimerId !== null) {
        ctx.scheduler.cancel(armTimerId);
        armTimerId = null;
      }
    }

    function armUiConfirmTimeout() {
      clearArmTimer();
      armTimerId = ctx.scheduler.schedule(() => {
        armTimerId = null;
        if (disposed) return;
        if (!ui.restartArmed && !ui.resetArmed) return;
        ui.restartArmed = false;
        ui.resetArmed = false;
        render();
      }, ARM_TIMEOUT_MS, 'mj-arm-timeout');
    }

    function driveLoop() {
      if (disposed) return;

      if (state.phase === 'round_over') {
        clearAllTimers();
        return;
      }

      // Dialogs pause the table: no AI / auto-mochi timer may fire underneath.
      if (ui.modeModalOpen || ui.guideOpen) {
        clearAllTimers();
        return;
      }

      if (state.phase === 'awaiting_dingque') {
        const aiSeat = [1, 2, 3].find((s) => !Number.isInteger(state.dingqueSuits?.[s]));
        if (aiSeat !== undefined && aiTimerId === null) {
          const seat = aiSeat;
          aiTimerId = ctx.scheduler.schedule(() => {
            aiTimerId = null;
            if (disposed || state.phase !== 'awaiting_dingque') return;
            if (Number.isInteger(state.dingqueSuits?.[seat])) return;
            const view = createRedactedView(state, seat);
            const suit = chooseDingqueSuit(view);
            runCommand({ type: 'SELECT_DINGQUE', seat, suit });
          }, 120, `mj-dingque-${seat}`);
        }
        return;
      }

      if (state.phase === 'playing') {
        if (state.currentTurn === 0) {
          const riichiOn = state.presetId === 'riichi';
          const autoMochi = riichiOn
            && Boolean(state.riichiSeats?.[0])
            && state.drawnTile !== null
            && state.drawnTile !== undefined;
          if (autoMochi) {
            const legal = getTurnLegalActions(state);
            const mustWait = legal.some((a) => a.type === 'SELF_HU' || a.type === 'AN_GANG' || a.type === 'BU_GANG');
            if (mustWait) {
              clearAiTimer();
              return;
            }
            if (aiTimerId === null) {
              const tile = state.drawnTile;
              const tileIsRed = Boolean(state.drawnTileIsRed);
              aiTimerId = ctx.scheduler.schedule(() => {
                aiTimerId = null;
                if (disposed || state.phase !== 'playing' || state.currentTurn !== 0) return;
                if (!state.riichiSeats?.[0] || state.drawnTile !== tile) return;
                const actions = getTurnLegalActions(state);
                if (actions.some((a) => a.type === 'SELF_HU' || a.type === 'AN_GANG' || a.type === 'BU_GANG')) return;
                const auto = actions.find((a) => a.type === 'DISCARD' && a.tile === tile);
                if (auto) runCommand({ type: 'DISCARD', seat: 0, tile, red: tileIsRed });
              }, 300, 'mj-riichi-auto-discard');
            }
            return;
          }
          clearAiTimer();
          return;
        }
        if (aiTimerId === null) {
          const seat = state.currentTurn;
          const delay = getAiDelayMs(state.settings.aiSpeed);
          aiTimerId = ctx.scheduler.schedule(() => {
            aiTimerId = null;
            if (disposed || state.phase !== 'playing' || state.currentTurn !== seat) return;
            const view = createRedactedView(state, seat);
            const legal = getTurnLegalActions(state);
            const cmd = chooseTurnAction(view, legal);
            runCommand(cmd);
          }, delay, `mj-ai-turn-${seat}`);
        }
        return;
      }

      if (state.phase === 'awaiting_reaction' && state.pendingReaction) {
        const rx = state.pendingReaction;
        const playerPending = Boolean(rx.optionsBySeat[0]) && !rx.choicesBySeat[0];

        if (playerPending) {
          // Player reaction window has NO time limit: wait indefinitely until player chooses Pass/Chi/Pong/Gang/Hu
          clearAiTimer();
          return;
        }

        const pendingAiSeat = Object.keys(rx.optionsBySeat)
          .map(Number)
          .find((s) => s !== 0 && !rx.choicesBySeat[s]);

        if (pendingAiSeat !== undefined && aiTimerId === null) {
          const delay = rx.choicesBySeat[0]
            ? Math.min(180, getAiDelayMs(state.settings.aiSpeed))
            : getAiDelayMs(state.settings.aiSpeed);
          aiTimerId = ctx.scheduler.schedule(() => {
            aiTimerId = null;
            if (disposed || state.phase !== 'awaiting_reaction' || !state.pendingReaction) return;
            if (state.pendingReaction.choicesBySeat[pendingAiSeat]) return;
            const view = createRedactedView(state, pendingAiSeat);
            const cmd = chooseReactionAction(view);
            runCommand(cmd);
          }, delay, `mj-ai-rx-${pendingAiSeat}`);
        }
      }
    }

    function applyEventEffects(events) {
      const hasMeldOrTerminal = events.some(
        (ev) => ev.type === 'MELD_CREATED'
          || ev.type === 'ROUND_WIN'
          || ev.type === 'ROUND_DRAW'
          || ev.type === 'SICHUAN_WIN'
          || ev.type === 'SICHUAN_DRAW'
          || ev.type === 'SICHUAN_ROUND_OVER',
      );
      for (const ev of events) {
        switch (ev.type) {
          case 'TILE_DRAWN':
            if (ev.seat === 0 && !hasMeldOrTerminal) {
              ctx.sound.play('mj_draw');
            }
            break;
          case 'FLOWER_DRAWN':
            if (ev.seat === 0) {
              ctx.sound.play('tap');
              ui.lastNotice = `补花 ${tileName(ev.tile)}，继续摸牌`;
            } else {
              ui.lastNotice = `${SEAT_NAMES[ev.seat]} 补花 ${tileName(ev.tile)}`;
            }
            break;
          case 'TILE_DISCARDED':
            ctx.sound.play('tile');
            ui.lastNotice = `${SEAT_NAMES[ev.seat]} 打出 ${tileName(ev.tile)}`;
            break;
          case 'MELD_CREATED': {
            const soundKind =
              ev.meldType === 'chi'
                ? 'mj_chi'
                : ev.meldType === 'pong'
                  ? 'mj_pong'
                  : 'mj_gang';
            ctx.sound.play(soundKind);
            ui.lastNotice =
              ev.meldType === 'an_gang' && ev.seat !== 0
                ? `${SEAT_NAMES[ev.seat]} 暗杠`
                : `${SEAT_NAMES[ev.seat]} ${MELD_LABELS[ev.meldType] || '鸣牌'} ${tileName(ev.tile)}`;
            break;
          }
          case 'DINGQUE_SELECTED':
            if (ev.seat === 0) {
              ui.lastNotice = `已定缺：${['万', '条', '筒'][ev.suit]}`;
              ctx.sound.play('tap');
            } else {
              ui.lastNotice = `${SEAT_NAMES[ev.seat]} 已定缺`;
            }
            break;
          case 'DINGQUE_COMPLETE':
            ctx.sound.play('tap');
            ui.lastNotice = `定缺完成：${state.dingqueSuits.map((v, s) => `${SEAT_NAMES[s]}${['万', '条', '筒'][v]}`).join(' · ')}`;
            break;
          case 'SICHUAN_WIND_RAIN':
            ctx.sound.play('mj_gang');
            ui.lastNotice = `${SEAT_NAMES[ev.seat]} ${ev.meldType === 'an_gang' ? '暗杠' : ev.meldType === 'bu_gang' ? '补杠' : '直杠'}，刮风下雨 ${ev.transfers.reduce((n, t) => n + t.amount, 0)} 分`;
            break;
          case 'SICHUAN_WIN': {
            const playerWon = Array.isArray(ev.winners) && ev.winners.includes(0);
            ctx.sound.play(playerWon ? 'mj_hu' : 'mj_lose');
            const names = ev.winners.map((s) => SEAT_NAMES[s]).join('、');
            ui.lastNotice = `${names} ${ev.kind === 'self_draw' ? '自摸' : ev.kind === 'rob_gang' ? '抢杠胡' : '胡牌'}！${state.phase === 'round_over' ? '' : '本局继续'}`;
            break;
          }
          case 'SICHUAN_DRAW':
            ctx.sound.play('mj_draw_round');
            ui.lastNotice = `牌墙摸尽，查花猪/查叫结算`;
            break;
          case 'SICHUAN_ROUND_OVER':
            ctx.sound.play('tap');
            ui.lastNotice = `血战收官：${ev.winners.map((s) => SEAT_NAMES[s]).join('、')} 已胡`;
            break;
          case 'REACTION_OPENED':
            if (ev.seats.includes(0)) {
              ctx.sound.play('mj_alert');
              ui.pendingShake.rx = true;
              ui.lastNotice =
                ev.kind === 'rob_gang'
                  ? `可抢杠胡 ${tileName(ev.tile)}！`
                  : `可对 ${tileName(ev.tile)} 进行操作`;
            }
            break;
          case 'REACTION_TIMEOUT_PASS':
            if (ev.seat === 0) {
              ui.lastNotice = '操作超时，已自动过牌';
            }
            break;
          case 'RIICHI_ESTABLISHED':
            ctx.sound.play('tap');
            ui.lastNotice = `${SEAT_NAMES[ev.seat]} ${ev.double ? '两立直' : '立直'}！供托 ${ev.riichiSticks} 根`;
            ui.riichiPickMode = false;
            ui.riichiDiscards = [];
            break;
          case 'DORA_REVEALED':
            ctx.sound.play('tap');
            ui.lastNotice = `开杠！新宝牌指示牌 ${tileName(ev.indicator)}（第 ${ev.count} 张）`;
            break;
          case 'ROUND_WIN': {
            const playerWon = Array.isArray(ev.winners) && ev.winners.includes(0);
            ctx.sound.play(playerWon ? 'mj_hu' : 'mj_lose');
            const names = ev.winners.map((s) => SEAT_NAMES[s]).join('、');
            ui.lastNotice = ev.kind === 'self_draw' ? `${names} 自摸胡牌！` : `${names} 胡牌！`;
            break;
          }
          case 'ROUND_DRAW':
            ctx.sound.play('mj_draw_round');
            ui.lastNotice = '牌墙摸尽，本局流局';
            break;
          case 'ROUND_STARTED':
            ctx.sound.play('tap');
            ui.lastNotice = `第 ${ev.roundNo} 局 · ${SEAT_NAMES[ev.dealer]}坐庄`;
            break;
          case 'ROUND_RESTARTED':
            ctx.sound.play('tap');
            ui.lastNotice = `已重开第 ${ev.roundNo} 局 · ${SEAT_NAMES[ev.dealer]}坐庄`;
            break;
          case 'MODE_SWITCHED':
            ctx.sound.play('tap');
            ui.lastNotice = `已切换：${currentPreset.name} · ${match.getMatchFormatLabel(ev.matchFormat)}`;
            break;
          case 'MATCH_RESET':
            ctx.sound.play('tap');
            ui.lastNotice = `${match.getMatchFormatLabel(state.matchFormat)}重新开始，战绩已重置`;
            break;
          default:
            break;
        }
      }
      emitMahjongWinHookIfNeeded(events);
    }

    function emitMahjongWinHookIfNeeded(events) {
      if (state.phase !== 'round_over' || !state.lastSettlement) return;
      const settled = events.some(
        (ev) =>
          ev.type === 'ROUND_WIN' ||
          ev.type === 'ROUND_DRAW' ||
          ev.type === 'SICHUAN_ROUND_OVER' ||
          ev.type === 'SICHUAN_DRAW',
      );
      if (!settled) return;
      syncSettlementHighlightState({ resetDismissed: true });
      const hl = ui.favHighlightPayload;
      if (hl) {
        ctx.onGameEvent?.({
          type: 'mahjong_win',
          ...hl,
        });
      } else {
        ctx.onMahjongRoundSettled?.({
          presetId: state.presetId || currentPreset.id || 'guobiao',
          won: false,
        });
      }
    }

    function resetTransientSelections() {
      ui.selectedTileIndex = null;
      ui.chiPickerOpen = false;
      ui.gangPickerOpen = false;
      ui.riichiPickMode = false;
      ui.riichiDiscards = [];
      ui.tenpaiPopupOpen = false;
      ui.offTurnHintText = '';
      ui.restartArmed = false;
      ui.resetArmed = false;
      ui.riichiPopOpen = false;
      if (state.phase !== 'round_over') {
        ui.resultHidden = false;
        ui.favHighlightPayload = null;
        ui.favHighlightSaved = false;
        ui.favPromptDismissed = false;
        ui.fanExplain = null;
      }
    }

    function runCommand(cmd) {
      try {
        // A manual command supersedes any pending 300ms auto-mochi. Cancelling
        // here keeps aiTimerId null so driveLoop() can schedule the next seat.
        clearAiTimer();
        clearArmTimer();
        const { state: nextState, events } = dispatchMahjongCommand(state, cmd);
        state = nextState;
        currentPreset = registry.getLoadedPreset(state.presetId || registry.DEFAULT_PRESET_ID);
        syncHeaderTitle();
        if (
          cmd.type === 'RESTART_ROUND' ||
          cmd.type === 'RESET_MATCH' ||
          cmd.type === 'START_NEXT_ROUND' ||
          cmd.type === 'SWITCH_MODE'
        ) {
          clearAllTimers();
        }
        if (cmd.type !== 'UPDATE_SETTINGS' && cmd.type !== 'UPDATE_REACTION_MS') {
          resetTransientSelections();
          if (cmd.type === 'SWITCH_MODE') {
            ui.modeModalOpen = false;
            pendingPresetId = state.presetId || registry.DEFAULT_PRESET_ID;
            pendingFormat = state.matchFormat || match.DEFAULT_MATCH_FORMAT;
            pendingVariant = state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
            pendingRiichiRed = state.presetOptions?.redFives !== false;
          }
        }
        applyEventEffects(events);
        render();
        driveLoop();
        persist(false);
      } catch (err) {
        clearAllTimers();
        if (typeof ctx.onFatalError === 'function') {
          ctx.onFatalError(err);
        } else {
          throw err;
        }
      }
    }

    function syncShellModalState() {
      const shell = root.closest?.('.spa-shell');
      if (!shell?.classList) return;
      const modalOpen = Boolean(ui.guideOpen || ui.modeModalOpen || ui.fanExplain);
      shell.classList.toggle('spa-shell-modal-open', modalOpen);
    }

    function render() {
      if (disposed) return;
      syncShellModalState();
      const settlementHtml = state.phase === 'round_over' ? modalsUi.renderSettlementCard() : '';
      const guideHtml = modalsUi.renderPatternGuideModal();
      const modeModalHtml = modeModalMod.renderModeModal({
        open: ui.modeModalOpen,
        presetId: pendingPresetId,
        matchFormat: pendingFormat,
        presets: registry.listPresets(),
        presetOptions: pendingPresetId === 'riichi'
          ? { redFives: pendingRiichiRed }
          : { variant: pendingVariant },
        variant: pendingVariant,
        riichiRed: pendingRiichiRed,
      });
      tableUi.renderRoot(root, { settlementHtml, guideHtml, modeModalHtml });
    }

    function openModeModal() {
      // Snapshot the live mode into a draft. Only 「完成」 commits it.
      pendingPresetId = state.presetId || registry.DEFAULT_PRESET_ID;
      pendingFormat = state.matchFormat || match.DEFAULT_MATCH_FORMAT;
      pendingVariant = state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
      pendingRiichiRed = state.presetOptions?.redFives !== false;
      ui.modeModalOpen = true;
      ui.riichiPopOpen = false;
      ui.tenpaiPopupOpen = false;
      ui.guideOpen = false;
      ctx.sound.play('tap');
      render();
      driveLoop();
      root.querySelector('[data-role="mode-modal"]')?.focus?.();
    }

    function closeModeModal() {
      // 取消 / ✕ / 遮罩 / Esc: throw the draft away and snap back to the live mode.
      ui.modeModalOpen = false;
      pendingPresetId = state.presetId || registry.DEFAULT_PRESET_ID;
      pendingFormat = state.matchFormat || match.DEFAULT_MATCH_FORMAT;
      pendingVariant = state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
      pendingRiichiRed = state.presetOptions?.redFives !== false;
      ctx.sound.play('tap');
      render();
      driveLoop();
    }

    /**
     * Slot-aware mode switch: first make sure the current slot is saved, then
     * restore a previously played `${presetId}:${matchFormat}` slot if present,
     * otherwise start a fresh match via SWITCH_MODE. Never crosses saves.
     */
    function normalizedVariant(presetId, options = null) {
      if (presetId !== 'sichuan') return null;
      const raw = typeof options === 'string' ? options : options?.variant;
      return raw === 'xuezhou' ? 'xuezhou' : 'xuezhan';
    }

    function switchMatchMode(presetId, matchFormat, presetOptions = null) {
      if (!registry.isPresetReady(presetId)) {
        const meta = registry.getPresetMeta(presetId);
        ctx.toast?.(`${meta?.name || presetId}即将上线`, 'info');
        return;
      }
      const variant = normalizedVariant(presetId, presetOptions);
      const redFives = presetId === 'riichi'
        ? (presetOptions?.redFives !== undefined ? Boolean(presetOptions.redFives) : pendingRiichiRed)
        : null;
      const currentVariant = state.presetId === 'sichuan'
        ? (state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan')
        : null;
      const currentRed = state.presetId === 'riichi' ? state.presetOptions?.redFives !== false : null;
      if (
        presetId === state.presetId &&
        matchFormat === state.matchFormat &&
        (presetId !== 'sichuan' || variant === currentVariant) &&
        (presetId !== 'riichi' || redFives === currentRed)
      ) {
        closeModeModal();
        return;
      }
      clearAllTimers();
      saveContainer = writeMahjongSaveSlot(saveContainer, state);
      const options = variant ? { variant } : (presetId === 'riichi' ? { redFives } : null);
      const key = getSaveSlotKey(presetId, matchFormat, options);
      const target = saveContainer?.slots?.[key];
      const targetRed = presetId === 'riichi' ? target?.presetOptions?.redFives !== false : null;
      const redOptionChanged = presetId === 'riichi' && target && targetRed !== redFives;
      if (target && !redOptionChanged && target.v === 1 && isValidMahjongState(target)) {
        state = JSON.parse(JSON.stringify(target));
        currentPreset = registry.getLoadedPreset(state.presetId || registry.DEFAULT_PRESET_ID);
        syncHeaderTitle();
        pendingPresetId = presetId;
        pendingFormat = matchFormat;
        pendingVariant = state.presetOptions?.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
        pendingRiichiRed = state.presetOptions?.redFives !== false;
        ui.modeModalOpen = false;
        resetTransientSelections();
        syncSettlementHighlightState({ resetDismissed: true });
        ui.lastNotice = `已切换：${currentPreset.name}${state.presetId === 'sichuan' ? `·${pendingVariant === 'xuezhou' ? '血流成河' : '血战到底'}` : state.presetId === 'riichi' ? `·${pendingRiichiRed ? '赤五开' : '赤五关'}` : ''} · ${match.getMatchFormatLabel(matchFormat)}`;
        ctx.sound.play('tap');
        render();
        driveLoop();
        persist(false);
        return;
      }
      pendingVariant = variant || pendingVariant;
      pendingFormat = matchFormat;
      if (presetId === 'riichi') pendingRiichiRed = redFives;
      ui.modeModalOpen = false;
      runCommand({ type: 'SWITCH_MODE', presetId, matchFormat, presetOptions: options });
    }

    function onClick(ev) {
      if (ui.modeModalOpen && ev.target?.dataset?.role === 'mode-modal') {
        closeModeModal();
        return;
      }
      if (ui.guideOpen && ev.target?.dataset?.role === 'pattern-guide') {
        ui.guideOpen = false;
        ui.fanExplain = null;
        ctx.sound.play('tap');
        render();
        driveLoop();
        return;
      }
      if (ui.fanExplain && ev.target?.dataset?.role === 'fan-explain-mask') {
        ui.fanExplain = null;
        ctx.sound.play('tap');
        render();
        return;
      }
      const btn = ev.target.closest('button[data-act]');
      if (!btn || btn.disabled) {
        if (ui.moreMenuOpen && !ev.target.closest?.('[data-role="more-menu"]')) {
          ui.moreMenuOpen = false;
          render();
        }
        return;
      }
      const act = btn.dataset.act;
      if (act === 'toggle-more-menu') {
        ui.moreMenuOpen = !ui.moreMenuOpen;
        if (!ui.moreMenuOpen) ui.restartArmed = false;
        ctx.sound.play('tap');
        render();
        return;
      }
      // Keep the More popover open for quick in-menu toggles (hint, speed, arming restart); close on everything else.
      if (ui.moreMenuOpen && act !== 'toggle-hint' && act !== 'cycle-speed' && act !== 'restart-round') {
        ui.moreMenuOpen = false;
      }
      if (act === 'inspect-fan') {
        ui.fanExplain = {
          id: btn.dataset.fanId || '',
          name: btn.dataset.fanName || '',
          pts: btn.dataset.fanPts || '',
        };
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-fan-explain') {
        ui.fanExplain = null;
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'view-board' || act === 'show-result') {
        ui.resultHidden = act === 'view-board';
        if (ui.resultHidden) ui.fanExplain = null;
        render();
        return;
      }
      if (act === 'toggle-tenpai-pop') {
        ui.tenpaiPopupOpen = !ui.tenpaiPopupOpen;
        ui.riichiPopOpen = false;
        ui.riichiPickMode = false;
        ui.riichiDiscards = [];
        if (ui.tenpaiPopupOpen) {
          ui.offTurnHintText = '';
        }
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-tenpai-pop') {
        ui.tenpaiPopupOpen = false;
        ui.selectedTileIndex = null;
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-wait') {
        ui.offTurnHintText = '';
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'close-picker') {
        ui.chiPickerOpen = false;
        ui.gangPickerOpen = false;
        ui.riichiPickMode = false;
        ui.riichiDiscards = [];
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'declare-riichi') {
        if (ctx.storage?.isConflictLocked?.()) {
          ctx.toast?.('请先在上方处理多标签页存档冲突', 'warning');
          return;
        }
        if (state.phase !== 'playing' || state.currentTurn !== 0 || state.presetId !== 'riichi') return;
        const action = getTurnLegalActions(state).find((a) => a.type === 'RIICHI_DECLARE');
        if (!action) return;
        ui.riichiPickMode = true;
        ui.riichiDiscards = Array.isArray(action.discards) ? action.discards.slice() : [];
        ui.selectedTileIndex = null;
        ui.tenpaiPopupOpen = false;
        ui.offTurnHintText = '';
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'cancel-riichi') {
        ui.riichiPickMode = false;
        ui.riichiDiscards = [];
        ctx.sound.play('tap');
        render();
        return;
      }
      if (act === 'riichi-pass') {
        if (ctx.storage?.isConflictLocked?.()) {
          ctx.toast?.('请先在上方处理多标签页存档冲突', 'warning');
          return;
        }
        if (state.phase !== 'playing' || state.currentTurn !== 0 || state.presetId !== 'riichi') return;
        if (!state.riichiSeats?.[0] || state.drawnTile === null) return;
        runCommand({
          type: 'DISCARD',
          seat: 0,
          tile: state.drawnTile,
          red: Boolean(state.drawnTileIsRed),
        });
        return;
      }
      if (act !== 'restart-round' && ui.restartArmed) {
        ui.restartArmed = false;
      }
      if (act !== 'reset-match' && ui.resetArmed) {
        ui.resetArmed = false;
      }

      if (act === 'switch-guide-tab' || act === 'open-guide-tutorial' || act === 'open-tutorial') {
        const nextTab = (btn.dataset.guideTab || btn.dataset.tab) === 'tutorial' || act === 'open-tutorial' || act === 'open-guide-tutorial'
          ? 'tutorial'
          : 'patterns';
        ui.guideTab = nextTab;
        ui.guideOpen = true;
        ui.fanExplain = null;
        ui.modeModalOpen = false;
        ui.tenpaiPopupOpen = false;
        ui.offTurnHintText = '';
        ctx.sound.play('tap');
        render();
        driveLoop();
        root.querySelector('[data-role="pattern-guide"]')?.focus?.();
        return;
      }

      if (act === 'toggle-fav-win') {
        if (!ui.favHighlightPayload) return;
        const forceSave = btn.dataset.forceSave === '1';
        if (forceSave && ui.favHighlightSaved) return;
        const wantAdd = forceSave ? true : !ui.favHighlightSaved;
        ctx.sound.play('tap');
        const res = ctx.onGameEvent?.({
          type: 'mahjong_favorite',
          action: wantAdd ? 'add' : 'remove',
          highlight: ui.favHighlightPayload,
        });
        if (wantAdd && res && res.saved === false) {
          ui.favHighlightSaved = false;
          if (res.reason !== 'full') {
            ctx.toast?.('收藏未能保存，请稍后再试', 'warning');
          }
          render();
          return;
        }
        ui.favHighlightSaved = wantAdd;
        if (ui.favHighlightSaved) ui.favPromptDismissed = true;
        render();
        return;
      }

      if (act === 'dismiss-fav-prompt') {
        ui.favPromptDismissed = true;
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'open-mode-modal') {
        openModeModal();
        return;
      }
      if (act === 'close-mode-modal') {
        closeModeModal();
        return;
      }

      // Draft-only picks: highlight + re-render, never switch/close immediately.
      if (act === 'pick-preset') {
        const presetId = btn.dataset.presetId;
        const meta = registry.getPresetMeta(presetId);
        if (!meta) return;
        if (!registry.isPresetReady(presetId)) {
          ctx.sound.play('tap');
          ctx.toast?.(`${meta.name}即将上线`, 'info');
          return;
        }
        pendingPresetId = presetId;
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'pick-sichuan-variant') {
        pendingVariant = btn.dataset.variant === 'xuezhou' ? 'xuezhou' : 'xuezhan';
        pendingPresetId = 'sichuan';
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'pick-riichi-red') {
        pendingRiichiRed = btn.dataset.red !== 'false';
        pendingPresetId = 'riichi';
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'pick-format') {
        const format = btn.dataset.format;
        if (!match.isValidMatchFormat(format)) return;
        pendingFormat = format;
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'apply-mode-modal') {
        if (ctx.storage?.isConflictLocked?.()) {
          ctx.toast?.('请先在上方处理多标签页存档冲突', 'warning');
          return;
        }
        const presetId = pendingPresetId || state.presetId || registry.DEFAULT_PRESET_ID;
        const format = match.isValidMatchFormat(pendingFormat)
          ? pendingFormat
          : (state.matchFormat || match.DEFAULT_MATCH_FORMAT);
        let options = null;
        if (presetId === 'sichuan') options = { variant: pendingVariant };
        else if (presetId === 'riichi') options = { redFives: pendingRiichiRed };
        switchMatchMode(presetId, format, options);
        return;
      }

      if (act === 'toggle-riichi-pop') {
        const canShow = state.presetId === 'riichi' && state.phase !== 'round_over';
        if (!canShow) return;
        ui.riichiPopOpen = !ui.riichiPopOpen;
        ui.tenpaiPopupOpen = false;
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'close-riichi-pop') {
        ui.riichiPopOpen = false;
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'toggle-landscape') {
        const nextVal = !isLandscapeMode();
        localLandscape = nextVal;
        if (typeof ctx.setLandscape === 'function') {
          ctx.setLandscape(nextVal);
        } else {
          ctx.storage.updatePrefs?.({ mahjongLandscape: nextVal });
        }
        persist(true);
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，横屏偏好将在解决冲突后保存', 'warning');
        }
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'toggle-guide') {
        ui.guideOpen = !ui.guideOpen;
        if (ui.guideOpen) ui.guideTab = 'patterns';
        ui.fanExplain = null;
        ui.modeModalOpen = false;
        ctx.sound.play('tap');
        render();
        driveLoop();
        if (ui.guideOpen) {
          root.querySelector('[data-role="pattern-guide"]')?.focus?.();
        }
        return;
      }

      if (act === 'close-guide') {
        if (ui.guideOpen) {
          ui.guideOpen = false;
          ui.fanExplain = null;
          ctx.sound.play('tap');
          render();
          driveLoop();
        }
        return;
      }

      if (act === 'dismiss-onboarding') {
        localGuideDismissed = true;
        ctx.storage.updatePrefs?.({ mahjongGuideDismissed: true });
        persist(true);
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，引导偏好将在解决冲突后保存', 'warning');
        }
        ctx.sound.play('tap');
        render();
        return;
      }

      if (act === 'reopen-onboarding') {
        localGuideDismissed = false;
        ctx.storage.updatePrefs?.({ mahjongGuideDismissed: false });
        persist(true);
        ui.guideOpen = false;
        if (ctx.storage.isConflictLocked?.()) {
          ctx.toast?.('跨标签页冲突未解决，引导偏好将在解决冲突后保存', 'warning');
        } else if (state.phase === 'round_over') {
          ctx.toast?.('已开启新手引导，下一局自动显示', 'info');
        }
        ctx.sound.play('tap');
        render();
        driveLoop();
        return;
      }

      if (act === 'cycle-speed') {
        const curIdx = AI_SPEED_ORDER.indexOf(state.settings.aiSpeed);
        const nextSpeed = AI_SPEED_ORDER[(curIdx + 1) % AI_SPEED_ORDER.length];
        ctx.sound.play('tap');
        runCommand({ type: 'UPDATE_SETTINGS', settings: { aiSpeed: nextSpeed } });
        return;
      }

      if (act === 'toggle-hint') {
        ui.tenpaiPopupOpen = false;
        ctx.sound.play('tap');
        runCommand({ type: 'UPDATE_SETTINGS', settings: { showTenpaiHint: !state.settings.showTenpaiHint } });
        return;
      }

      if (act === 'toggle-advisor') {
        const nextAdvisor = state.settings.showAdvisor === false;
        ctx.sound.play('tap');
        runCommand({ type: 'UPDATE_SETTINGS', settings: { showAdvisor: nextAdvisor } });
        return;
      }

      if (ctx.storage?.isConflictLocked?.()) {
        ctx.toast?.('请先在上方处理多标签页存档冲突', 'warning');
        return;
      }

      if (act === 'tile-tap') {
        if (state.phase === 'round_over') return;
        // 血战已胡家退出：手牌只是展示，不再能动作；点它（含补回的胡牌）给出明确提示。
        if (state.presetId === 'sichuan'
          && state.presetOptions?.variant !== 'xuezhou'
          && state.wonSeats?.[0]) {
          ui.selectedTileIndex = null;
          ui.tenpaiPopupOpen = false;
          ui.lastNotice = '你已胡牌退出本局，等待其余家结束';
          ctx.toast?.('你已胡牌退出本局，等待其余家结束', 'info');
          render();
          return;
        }
        const idx = Number(btn.dataset.tileIdx);
        if (!Number.isInteger(idx) || idx < 0 || idx >= state.hands[0].length) return;
        // Picking a tile dismisses the riichi status bubble.
        ui.riichiPopOpen = false;
        const isMyTurn = state.phase === 'playing' && state.currentTurn === 0;
        // CRITICAL-1: 立直后只能摸切刚摸入的那张牌。Hand ids cannot tell red
        // from normal 5, so guard before the engine throws on an illegal DISCARD.
        if (isMyTurn
          && state.presetId === 'riichi'
          && state.riichiSeats?.[0]
          && (state.hands[0][idx] !== state.drawnTile
            || (btn.dataset.red !== undefined && (btn.dataset.red === 'true') !== Boolean(state.drawnTileIsRed)))) {
          ui.selectedTileIndex = null;
          ui.tenpaiPopupOpen = false;
          ui.pendingShake.tileIdx = idx;
          ui.lastNotice = '立直后只能摸切刚摸入的牌';
          ctx.sound.play('mj_alert');
          ctx.toast?.('立直后只能摸切刚摸入的牌', 'info');
          render();
          return;
        }
        if (ui.riichiPickMode) {
          const tile = state.hands[0][idx];
          if (!isMyTurn || !ui.riichiDiscards.includes(tile)) {
            ui.pendingShake.tileIdx = idx;
            ui.lastNotice = '这张打出去不能听牌，换一张带「立」的';
            ctx.sound.play('mj_alert');
            ctx.toast?.('立直宣言必须打出一张能听牌的牌', 'info');
            render();
            return;
          }
          ui.riichiPickMode = false;
          ui.riichiDiscards = [];
          const redFlag = btn.dataset.red === undefined ? null : btn.dataset.red === 'true';
          runCommand({
            type: 'RIICHI_DECLARE',
            seat: 0,
            tile,
            ...(redFlag === null ? {} : { red: redFlag }),
          });
          return;
        }
        if (isMyTurn && state.presetId === 'sichuan') {
          const dingque = state.dingqueSuits?.[0];
          const tile = state.hands[0][idx];
          const hasDingque = Number.isInteger(dingque)
            && state.hands[0].some((t) => t < 27 && Math.floor(t / 9) === dingque);
          if (hasDingque && tile < 27 && Math.floor(tile / 9) !== dingque) {
            ui.selectedTileIndex = null;
            ui.tenpaiPopupOpen = false;
            ui.pendingShake.tileIdx = idx;
            ui.lastNotice = `请先打完缺门（${['万', '条', '筒'][dingque]}）`;
            ctx.sound.play('mj_alert');
            ctx.toast?.('请先打完缺门，缺门清完才能打其他花色', 'info');
            render();
            return;
          }
        }
        if (ui.selectedTileIndex === idx) {
          if (isMyTurn) {
            const redFlag = btn.dataset.red === undefined ? null : btn.dataset.red === 'true';
            runCommand({
              type: 'DISCARD',
              seat: 0,
              tile: state.hands[0][idx],
              ...(redFlag === null ? {} : { red: redFlag }),
            });
          } else {
            ui.selectedTileIndex = null;
            ui.tenpaiPopupOpen = false;
            ui.pendingShake.tileIdx = idx;
            const hasPlayerRx =
              state.phase === 'awaiting_reaction' &&
              Boolean(state.pendingReaction?.optionsBySeat?.[0]) &&
              !state.pendingReaction?.choicesBySeat?.[0];
            if (hasPlayerRx) {
              ui.pendingShake.rx = true;
              ui.offTurnHintText = '';
              ui.lastNotice = '请先选择 吃/碰/杠/胡 或点「过」';
              ctx.sound.play('mj_alert');
              ctx.toast?.('请先选择吃/碰/杠/胡，或点「过」', 'info');
            } else {
              ui.pendingShake.wait = true;
              ui.offTurnHintText =
                state.phase === 'awaiting_reaction'
                  ? '等待他家响应…'
                  : `还没轮到你出牌（${SEAT_NAMES[state.currentTurn]}思考中）`;
              ui.lastNotice = ui.offTurnHintText;
              ctx.sound.play('tap');
            }
            render();
          }
        } else {
          ui.selectedTileIndex = idx;
          ui.gangPickerOpen = false;
          ui.tenpaiPopupOpen = false;
          ui.offTurnHintText = '';
          ctx.sound.play('tap');
          render();
        }
        return;
      }

      if (act === 'pick-dingque') {
        if (state.phase !== 'awaiting_dingque') return;
        const suit = Number(btn.dataset.suit);
        if (!Number.isInteger(suit) || suit < 0 || suit > 2) return;
        runCommand({ type: 'SELECT_DINGQUE', seat: 0, suit });
        return;
      }

      if (act === 'confirm-discard') {
        if (state.phase !== 'playing' || state.currentTurn !== 0 || ui.selectedTileIndex === null) return;
        const tile = state.hands[0][ui.selectedTileIndex];
        if (tile !== undefined) {
          if (state.presetId === 'riichi' && state.riichiSeats?.[0]) {
            if (tile !== state.drawnTile) return;
            runCommand({ type: 'DISCARD', seat: 0, tile, red: Boolean(state.drawnTileIsRed) });
            return;
          }
          runCommand({ type: 'DISCARD', seat: 0, tile });
        }
        return;
      }

      if (act === 'self-hu') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        if (!getTurnLegalActions(state).some((a) => a.type === 'SELF_HU')) return;
        runCommand({ type: 'SELF_HU', seat: 0 });
        return;
      }

      if (act === 'turn-gang') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        const gangs = getTurnLegalActions(state).filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
        if (gangs.length === 1) {
          runCommand(gangs[0]);
        } else if (gangs.length > 1) {
          ui.gangPickerOpen = !ui.gangPickerOpen;
          ctx.sound.play('tap');
          render();
        }
        return;
      }

      if (act === 'turn-gang-pick') {
        if (state.phase !== 'playing' || state.currentTurn !== 0) return;
        const gIdx = Number(btn.dataset.gangIdx);
        const gangs = getTurnLegalActions(state).filter((a) => a.type === 'AN_GANG' || a.type === 'BU_GANG');
        if (gangs[gIdx]) {
          runCommand(gangs[gIdx]);
        }
        return;
      }

      if (act.startsWith('rx-')) {
        if (state.phase !== 'awaiting_reaction' || !state.pendingReaction) return;
        const myOpts = state.pendingReaction.optionsBySeat?.[0];
        if (!myOpts || state.pendingReaction.choicesBySeat?.[0]) return;

        if (act === 'rx-pass') {
          runCommand({ type: 'REACT', seat: 0, action: 'pass' });
        } else if (act === 'rx-hu' && myOpts.canHu) {
          runCommand({ type: 'REACT', seat: 0, action: 'hu' });
        } else if (act === 'rx-pong' && myOpts.canPong) {
          runCommand({ type: 'REACT', seat: 0, action: 'pong' });
        } else if (act === 'rx-ming-gang' && myOpts.canMingGang) {
          runCommand({ type: 'REACT', seat: 0, action: 'ming_gang' });
        } else if (act === 'rx-chi' && myOpts.canChi && myOpts.chiCombos?.length) {
          if (myOpts.chiCombos.length === 1) {
            runCommand({ type: 'REACT', seat: 0, action: 'chi', combo: myOpts.chiCombos[0] });
          } else {
            ui.chiPickerOpen = !ui.chiPickerOpen;
            ctx.sound.play('tap');
            render();
          }
        } else if (act === 'rx-chi-combo' && myOpts.canChi) {
          const cIdx = Number(btn.dataset.comboIdx);
          if (myOpts.chiCombos?.[cIdx]) {
            runCommand({ type: 'REACT', seat: 0, action: 'chi', combo: myOpts.chiCombos[cIdx] });
          }
        }
        return;
      }

      if (act === 'restart-round') {
        if (state.phase === 'round_over') return;
        if (!ui.restartArmed) {
          ui.restartArmed = true;
          ctx.sound.play('tap');
          armUiConfirmTimeout();
          render();
          return;
        }
        runCommand({ type: 'RESTART_ROUND' });
        return;
      }

      if (act === 'next-round') {
        if (state.phase === 'round_over') {
          runCommand({ type: 'START_NEXT_ROUND' });
        }
        return;
      }

      if (act === 'restart-match-format') {
        runCommand({ type: 'RESET_MATCH' });
        return;
      }

      if (act === 'reset-match') {
        if (state.phase !== 'round_over') return;
        if (!ui.resetArmed) {
          ui.resetArmed = true;
          ctx.sound.play('tap');
          armUiConfirmTimeout();
          render();
          return;
        }
        runCommand({ type: 'RESET_MATCH' });
      }
    }

    function onKeyDown(ev) {
      if (disposed || root.closest?.('.spa-backdrop[hidden]')) return;
      if (ev?.key !== 'Escape') return;
      // Shell settings drawer owns Escape while open; never swallow it here.
      if (globalThis.document?.querySelector?.('.spa-drawer:not([hidden])')) return;
      if (ui.fanExplain) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        ui.fanExplain = null;
        ctx.sound.play('tap');
        render();
      } else if (ui.modeModalOpen) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        closeModeModal();
      } else if (ui.guideOpen) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        ui.guideOpen = false;
        ctx.sound.play('tap');
        render();
        driveLoop();
      } else if (ui.moreMenuOpen) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        ui.moreMenuOpen = false;
        ui.restartArmed = false;
        ctx.sound.play('tap');
        render();
      } else if (ui.riichiPopOpen) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        ui.riichiPopOpen = false;
        ctx.sound.play('tap');
        render();
      } else if (
        ui.tenpaiPopupOpen ||
        ui.offTurnHintText ||
        ui.chiPickerOpen ||
        ui.gangPickerOpen ||
        ui.riichiPickMode ||
        ui.selectedTileIndex !== null
      ) {
        ev.stopImmediatePropagation?.();
        ev.stopPropagation?.();
        ui.tenpaiPopupOpen = false;
        ui.offTurnHintText = '';
        ui.chiPickerOpen = false;
        ui.gangPickerOpen = false;
        ui.riichiPickMode = false;
        ui.riichiDiscards = [];
        ui.riichiPopOpen = false;
        ui.selectedTileIndex = null;
        ctx.sound.play('tap');
        render();
      }
    }

    root.addEventListener('click', onClick);
    globalThis.document?.addEventListener?.('keydown', onKeyDown, true);
    render();
    driveLoop();

    const instance = {
      flush() {
        persist(true);
      },
      pause() {
        clearArmTimer();
        if (ui.resetArmed || ui.restartArmed) {
          ui.resetArmed = false;
          ui.restartArmed = false;
          render();
        }
        persist(true);
      },
      resume() {
        driveLoop();
      },
      onPrefsChange() {
        clearArmTimer();
        ui.restartArmed = false;
        ui.resetArmed = false;
        persist(true);
        render();
      },
      unmount(opts) {
        if (disposed) return;
        disposed = true;
        if (!opts?.skipPersist) {
          persist(true);
        }
        clearAllTimers();
        root.closest?.('.spa-shell')?.classList?.remove?.('spa-shell-modal-open');
        root.removeEventListener('click', onClick);
        globalThis.document?.removeEventListener?.('keydown', onKeyDown, true);
        root.remove();
      },
    };
    instance.destroy = instance.unmount;
    return instance;
  },
};