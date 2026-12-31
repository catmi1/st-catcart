const query = new URL(import.meta.url).search;
const { createStore } = await import(new URL(`../../vendor/zustand-vanilla.mjs${query}`, import.meta.url).href);
const { default: mitt } = await import(new URL(`../../vendor/mitt.mjs${query}`, import.meta.url).href);
const { newGame, dispatch, defaults } = await import(new URL(`./engine/core.js${query}`, import.meta.url).href);
const { validate } = await import(new URL(`./engine/validate.js${query}`, import.meta.url).href);

export function createSession(ctx) {
  const bus = mitt(),
    storage = ctx.storage;
  let saved,
    protectedSave = false,
    warned = false;
  try {
    saved = storage?.getGameData?.('monopoly');
    if (saved != null && !validate(saved)) {
      protectedSave = !storage.backupCrashSnapshot?.('monopoly:invalid_save');
      saved = null;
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
    speed: 1,
    qty: 10,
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
      ui: { ...ui, panel: '', fresh: false, overview: false, card: '', target: '', source: undefined },
    });
    persist(true);
  }
  function send(command, patch = {}) {
    const { game, ui } = store.getState();
    const next = dispatch(game, command);
    if (next === game) return false;
    store.setState({ game: next, ui: { ...ui, ...patch } });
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
