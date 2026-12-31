const query = new URL(import.meta.url).search;
const { createStore } = await import(
  new URL(`../../vendor/zustand-vanilla.mjs${query}`, import.meta.url).href
);
const { default: mitt } = await import(new URL(`../../vendor/mitt.mjs${query}`, import.meta.url).href);
const { newGame, transition, defaults } = await import(
  new URL(`./engine/core.js${query}`, import.meta.url).href
);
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
  const ui = {
    panel: !prefs.monopolyGuideSeen ? 'rules' : saved ? '' : 'setup',
    fresh: !saved,
    speed: 0,
    shelf: 0,
    shopNotice: null,
    motion: null,
    qty: 10,
    quote: 0,
    guideTab: 0,
    guideShelf: 1,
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
      target: game.target,
      limit: game.limit,
    },
  };
  if (protectedSave) ctx.toast?.('存档读取或备份失败，本次仅可试玩，不会覆盖旧进度', 'warning');
  else if (!prefs.monopolyGuideSeen) {
    storage?.updatePrefs?.({ monopolyGuideSeen: true });
    storage?.flush?.();
  }
  const store = createStore(() => ({ game, ui }));
  function persist(immediate = false) {
    const { game, ui } = store.getState();
    if (protectedSave || ui.fresh) return;
    try {
      if (storage?.setGameData?.('monopoly', game, { immediate }) === false) throw Error();
      warned = false;
    } catch {
      if (!warned) ctx.toast?.('进度保存失败，请先别退出', 'warning');
      warned = true;
    }
  }
  function edit(patch) {
    store.setState(({ ui }) => ({ ui: { ...ui, ...patch } }));
  }
  function start() {
    const { ui } = store.getState();
    store.setState({
      game: newGame(ui.config),
      ui: {
        ...ui,
        panel: '',
        fresh: false,
        quote: 0,
        qty: 10,
        shelf: 0,
        shopNotice: null,
        motion: null,
        overview: false,
        card: '',
        target: '',
        source: undefined,
      },
    });
    persist(true);
  }
  function send(command, patch = {}) {
    const { game, ui } = store.getState();
    const { game: next, faces, to, alert } = transition(game, command);
    if (next === game) return false;
    const fastAI = game.turn !== 0 && ui.speed === 2;
    const pace = [
      { dice: 1120, hop: 450, alert: 1950, hostile: 2350 },
      { dice: 700, hop: 240, alert: 1300, hostile: 1600 },
      { dice: 600, hop: 195, alert: 1100, hostile: 1550 },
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
          alert: alert || null,
        };
      else if (alert && (game.turn !== 0 || alert.hostile || alert.fx))
        motion = {
          kind: 'alert',
          tag: alert.tag,
          text: alert.text,
          hostile: !!alert.hostile,
          focusTile: alert.focusTile,
          fxTile: alert.focusTile ?? next.players[alert.actor ?? next.turn].pos,
          duration: alert.hostile ? pace.hostile : pace.alert,
        };
    } else if (alert?.hostile) {
      // Even in 极速 mode, never hide a hostile card/detain hitting the player.
      motion = {
        kind: 'alert',
        tag: alert.tag,
        text: alert.text,
        hostile: true,
        focusTile: alert.focusTile,
        fxTile: alert.focusTile ?? next.players[alert.actor ?? next.turn].pos,
        duration: pace.hostile,
      };
    }
    store.setState({
      game: next,
      ui: {
        ...ui,
        ...patch,
        motion,
        ...(motion && !game.turn ? { overview: false } : {}),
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
