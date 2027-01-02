const query = new URL(import.meta.url).search;
const { createStore } = await import(
  new URL(`../../vendor/zustand-vanilla.mjs${query}`, import.meta.url).href
);
const { default: mitt } = await import(new URL(`../../vendor/mitt.mjs${query}`, import.meta.url).href);
const { newGame, transition, defaults } = await import(
  new URL(`./engine/core.js${query}`, import.meta.url).href
);
const { choices } = await import(new URL(`./data/maps.js${query}`, import.meta.url).href);
const { restoreGame } = await import(new URL(`./engine/validate.js${query}`, import.meta.url).href);

export function createSession(ctx) {
  const bus = mitt(),
    storage = ctx.storage;
  let saved,
    protectedSave = false,
    warned = false;
  try {
    const raw = storage?.getGameData?.('monopoly');
    saved = raw == null ? null : restoreGame(raw);
    if (raw != null && !saved) {
      protectedSave = !storage.backupCrashSnapshot?.('monopoly:invalid_save');
      if (!protectedSave) ctx.toast?.('旧存档异常，已保留备份', 'warning');
    }
  } catch {
    saved = null;
    protectedSave = true;
  }
  protectedSave ||= !!storage?.isReadOnly?.();
  const prefs = ctx.getPrefs?.() || {};
  const game = saved || newGame();
  const reportSessionKey = (g) => `${g.map}:${g.capital}:${g.players.length}:${g.mode}`;
  let restoredReports = [];
  if (saved) {
    try {
      const savedRep = storage?.getGameData?.('monopoly_reports');
      if (savedRep && savedRep.key === reportSessionKey(saved) && Array.isArray(savedRep.queue)) {
        restoredReports = savedRep.queue.filter((r) => r && typeof r === 'object' && Array.isArray(r.items));
      }
    } catch {
      restoredReports = [];
    }
  }
  const ui = {
    panel: !prefs.monopolyGuideSeen ? 'rules' : saved ? '' : 'setup',
    fresh: !saved,
    speed: 0,
    bag: 0, shelf: 0,
    shopNotice: null,
    magicReport: null,
    reportQueue: restoredReports,
    fateRevealed: 1,
    pop: null,
    motion: null,
    qty: 10,
    quote: 0,
    guideTab: 0,
    guideShelf: 1,
    logTab: 0,
    card: '',
    target: '',
    source: undefined,
    tile: 0,
    player: 0,
    overview: false,
    config: {
      ...defaults,
      map: game.map,
      role: game.players[0].role,
      count: game.players.length,
      mode: game.mode,
      capital: game.capital === 34000 ? defaults.capital : game.capital,
      multiplier: game.target === game.capital * 3 ? 3 : 2,
      limit: game.limit,
      lease: game.lease,
      vehicle: game.vehicle,
    },
  };
  if (protectedSave) ctx.toast?.('存档读取或备份失败，本次仅可试玩，不会覆盖旧进度', 'warning');
  else if (!prefs.monopolyGuideSeen) {
    storage?.updatePrefs?.({ monopolyGuideSeen: true });
    storage?.flush?.();
  }
  const store = createStore(() => ({ game, ui }));
  function persistReports(g, u) {
    if (protectedSave || u.fresh) return;
    try {
      const queue = [
        ...(u.panel === 'magicResult' && u.magicReport ? [u.magicReport] : []),
        ...(u.reportQueue || []),
      ];
      storage?.setGameData?.(
        'monopoly_reports',
        queue.length ? { key: reportSessionKey(g), queue } : null,
        { immediate: false }
      );
    } catch {}
  }
  function persist(immediate = false) {
    const { game, ui } = store.getState();
    if (protectedSave || ui.fresh) return;
    try {
      if (storage?.setGameData?.('monopoly', game, { immediate }) === false) throw Error();
      persistReports(game, ui);
      warned = false;
    } catch {
      if (!warned) ctx.toast?.('进度保存失败，请先别退出', 'warning');
      warned = true;
    }
  }
  function edit(patch) {
    store.setState(({ ui }) => ({ ui: { ...ui, ...patch } }));
    if ('reportQueue' in patch || 'magicReport' in patch || 'panel' in patch) {
      const st = store.getState();
      persistReports(st.game, st.ui);
    }
  }
  function start() {
    const { ui } = store.getState();
    const freshGame = newGame(ui.config);
    store.setState({
      game: freshGame,
      ui: {
        ...ui,
        panel: '',
        fresh: false,
        quote: 0,
        qty: 10,
        bag: 0, shelf: 0,
        shopNotice: null,
        magicReport: null,
        reportQueue: [],
        fateRevealed: 1,
        pop: null,
        motion: null,
        overview: false,
        destination: null,
        card: '',
        target: '',
        source: undefined,
      },
    });
    persist(true);
  }
  function send(command, patch = {}) {
    const { game, ui } = store.getState();
    const { game: next, faces, to, alert, pop, report, extraReports } = transition(game, command);
    if (next === game) return false;
    const isAI = game.turn !== 0;
    const keepReport = (rep) => {
      if (!rep) return false;
      const formal =
        ['lottery', 'monthEnd', 'bankrupt', 'auctionResult', 'eventCard', 'magicFate'].includes(rep.kind) ||
        !!rep.draws?.length;
      return formal || !isAI || (rep.affectedMe && rep.items?.length > 1);
    };
    const incomingReports = [report, ...(extraReports || [])].filter(keepReport);
    const incomingReport = incomingReports[0] || null;
    const initialFateRevealed = (rep) => (rep?.draws?.length && !rep.affectedMe ? rep.draws.length : 1);
    const deferToHop = !!(incomingReports.length && to !== undefined);
    const blockedByPrompt = !!(next.pending || next.discards || next.auction || next.phase === 'over');
    const queue = [...(ui.reportQueue || [])];
    if (ui.magicReport && ui.panel !== 'magicResult') queue.unshift(ui.magicReport);
    if (!deferToHop && incomingReports.length) queue.push(...incomingReports);
    const canShowReport = !!(
      queue.length &&
      !blockedByPrompt &&
      !deferToHop &&
      ui.panel !== 'magicResult'
    );
    const nextReport = canShowReport ? queue.shift() : null;
    const fastAI = isAI && ui.speed === 2;
    // Truly relaxing, unhurried 1x pace (plenty of time to read every event/alert calmly);
    // players can tap any alert banner to skip early, or switch to 2x / 极速 anytime.
    const pace = isAI
      ? [
          { dice: 850, hop: 560, alert: 3600, hostile: 4200 },
          { dice: 460, hop: 270, alert: 1850, hostile: 2250 },
          { dice: 320, hop: 170, alert: 1150, hostile: 1450 },
        ][ui.speed]
      : [
          { dice: 950, hop: 600, alert: 3900, hostile: 4300 },
          { dice: 520, hop: 290, alert: 2000, hostile: 2350 },
          { dice: 380, hop: 185, alert: 1250, hostile: 1550 },
        ][ui.speed];
    let motion = null;
    if (!fastAI) {
      if (faces) motion = { kind: 'dice', faces, duration: pace.dice };
      if (to !== undefined)
        motion = {
          kind: 'hop',
          to,
          duration: pace.hop,
          stop: next.phase !== 'move' || command.type === 'travel',
          faces: ui.motion?.faces || null,
          alert: deferToHop ? null : (alert || null),
          pop: pop || null,
          report: deferToHop ? incomingReport : null,
          reports: deferToHop ? incomingReports : null,
        };
      else if (alert && (isAI || alert.hostile || alert.fx))
        motion = {
          kind: 'alert',
          tag: alert.tag, wheel: alert.wheel,
          text: alert.text,
          hostile: !!alert.hostile,
          focusTile: alert.focusTile,
          fxTile: alert.focusTile ?? next.players[alert.actor ?? next.turn].pos,
          fxTiles: alert.fxTiles || null,
          fxPath: alert.fxPath || null,
          fxCleared: alert.fxCleared || null,
          fxFrom: alert.fxFrom ?? null,
          fxKind: alert.fxKind || null,
          duration: alert.fxPath?.length
            ? Math.max(alert.hostile ? pace.hostile : pace.alert, [1950, 1450, 1200][ui.speed])
            : alert.hostile ? pace.hostile : pace.alert,
        };
    } else if (
      alert?.hostile ||
      alert?.critical ||
      alert?.tag === '乐透喜报' ||
      ['地雷', '路障', '定时炸弹', '飞弹', '核子飞弹', '机器娃娃', '冬眠卡', '住院', '入狱', '住宿', '冬眠', '梦游'].includes(
        alert?.tag
      )
    ) {
      // Even in 极速 mode, never hide a hostile card/detain or on-board trap/missile/robot.
      motion = {
        kind: 'alert',
        tag: alert.tag, wheel: alert.wheel,
        text: alert.text,
        hostile: !!alert.hostile,
        focusTile: alert.focusTile,
        fxTile: alert.focusTile ?? next.players[alert.actor ?? next.turn].pos,
        fxTiles: alert.fxTiles || null,
        fxPath: alert.fxPath || null,
        fxCleared: alert.fxCleared || null,
        fxFrom: alert.fxFrom ?? null,
        fxKind: alert.fxKind || null,
        duration: alert.fxPath?.length ? 1200 : alert.hostile ? pace.hostile : 1150,
      };
    }
    const enteredRoute = next.turn === 0 && next.phase === 'move' && choices(next).length > 1;
    store.setState({
      game: next,
      ui: {
        ...ui,
        ...patch,
        destination: null,
        motion: canShowReport ? null : motion,
        reportQueue: queue,
        ...(canShowReport
          ? { panel: 'magicResult', magicReport: nextReport, fateRevealed: initialFateRevealed(nextReport) }
          : ui.panel !== 'magicResult'
            ? { magicReport: null }
            : {}),
        pop: pop && !to ? { ...pop, at: Date.now() } : ui.pop,
        ...((motion && !game.turn) || enteredRoute ? { overview: false } : {}),
        ...(next.phase !== 'shop' ? { shelf: 0, shopNotice: null } : {}),
      },
    });
    const ended = next.phase === 'over';
    persist(false);
    if (!protectedSave && (ended || next.peak > game.peak)) {
      bus.emit('result', {
        type: 'game_result',
        gameId: 'monopoly',
        subId: game.map,
        played: ended,
        won: ended && next.winner === 0,
        score: next.peak,
        bestLabel: '最高资产 ' + next.peak,
      });
    }
    if (ended || (next.turn === 0 && next.phase !== 'move')) storage?.flush?.();
    return true;
  }
  return { ...store, bus, edit, start, send, persist };
}
