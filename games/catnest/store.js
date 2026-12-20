const query = new URL(import.meta.url).search;
const { createStore } = await import(new URL(`../../vendor/zustand-vanilla.mjs${query}`, import.meta.url).href);
const { subscribeWithSelector } = await import(new URL(`../../vendor/zustand-middleware.mjs${query}`, import.meta.url).href);
const { produce } = await import(new URL(`../../vendor/immer.mjs${query}`, import.meta.url).href);
const { default: mitt } = await import(new URL(`../../vendor/mitt.mjs${query}`, import.meta.url).href);
const { dispatchCatnestCommand } = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { createDefaultUiState } = await import(new URL(`./ui/shared.js${query}`, import.meta.url).href);

export function createCatnestStore({
  gameState, uiState = createDefaultUiState(), readOnlyProtected = false,
  ctx = {}, now = Date.now, attemptLoadSave,
}) {
  const bus = mitt();
  const store = createStore(subscribeWithSelector(() => ({
    gameState, uiState, readOnlyProtected, isComposing: false, paused: false,
  })));
  let disposed = false;
  let saveException = false;
  const toast = (message, level) => bus.emit('toast', { message, level });

  function persist(immediate = false) {
    const current = store.getState();
    if (disposed || current.readOnlyProtected) return;
    try {
      // 壳层负责报告写盘失败。这里只补充序列化或存储接口抛出的异常，连续失败只提示一次。
      ctx.storage?.setGameData?.('catnest', current.gameState, { immediate });
      saveException = false;
    } catch (_) {
      if (!saveException) toast('庄园进度暂未保存，请先别退出，稍后会重试', 'warning');
      saveException = true;
    }
  }

  // 同一动作只发布一次。仅界面使用 Immer 草稿，游戏状态直接接收引擎结算结果。
  function transact(action, ...args) {
    if (disposed) return { ok: false, reason: 'disposed' };
    const before = store.getState();
    let save, result;
    const tx = {
      gameState: before.gameState,
      readOnlyProtected: before.readOnlyProtected,
      ctx, now, toast, attemptLoadSave,
      persist(immediate = false) {
        save = Boolean(save || immediate);
      },
      runCommand(command, options = {}) {
        if (tx.readOnlyProtected) {
          const reason = '只读保护模式下禁止写入，请先重试读取或确认清空重开';
          if (!options.silent) toast(reason, 'warning');
          return { ok: false, reason };
        }
        const time = Number.isFinite(options.nowMs) ? options.nowMs : now();
        const res = dispatchCatnestCommand(tx.gameState, command, time);
        // 失败也可能已推进时钟，但不能因此触发写档。
        tx.gameState = res.state;
        if (res.ok) tx.persist(options.immediate);
        else if (res.reason && !options.silent) toast(res.reason, 'warning');
        return res;
      },
    };
    const nextUi = produce(before.uiState, (draft) => {
      tx.ui = draft;
      result = action(tx, ...args);
    });
    store.setState({
      gameState: tx.gameState, uiState: nextUi, readOnlyProtected: tx.readOnlyProtected,
    });
    if (save !== undefined) persist(save);
    return result;
  }

  function updateUi(recipe) {
    transact(({ ui }) => { recipe(ui); });
  }

  function runCommand(command, options) {
    return transact((tx) => tx.runCommand(command, options));
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    bus.emit('lifecycle', 'unmount');
    bus.all.clear();
  }

  return { store, bus, transact, updateUi, runCommand, persist, dispose };
}
