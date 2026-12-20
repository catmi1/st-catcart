const query = new URL(import.meta.url).search;
const { cloneState } = await import(new URL(`../helpers.js${query}`, import.meta.url).href);
const { hasWaitingProcessingTasks, promoteWaitingProcessingTasks } = await import(new URL(`../domain-ops.js${query}`, import.meta.url).href);
const { advanceCatnestTime } = await import(new URL(`../timeline.js${query}`, import.meta.url).href);
const { farmCommands } = await import(new URL(`./farm-ranch.js${query}`, import.meta.url).href);
const { processCommands } = await import(new URL(`./process-restaurant.js${query}`, import.meta.url).href);
const { petsCommands } = await import(new URL(`./pets-expedition.js${query}`, import.meta.url).href);
const { economyCommands } = await import(new URL(`./economy.js${query}`, import.meta.url).href);

const commands = new Map(Object.entries({
  ...farmCommands,
  ...processCommands,
  ...petsCommands,
  ...economyCommands,
  update_feed_rule: farmCommands.set_animal_feed_rule,
}));

/** 统一分发游戏指令 */
export function dispatchCatnestCommand(inputState, command, nowMs = Date.now()) {
  if (!command || typeof command.type !== 'string') {
    return { state: cloneState(inputState), ok: false, reason: '无效指令' };
  }

  const preEggIds = command.type === 'hatch_egg'
    ? new Set((inputState.petEggs || []).map((e) => e.uid))
    : null;
  const prePetsLen = command.type === 'hatch_egg' ? (inputState.pets || []).length : 0;

  const rawNowMs = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now();
  const state = advanceCatnestTime(inputState, rawNowMs);
  const t = state.lastSettledAt;
  const fail = (reason) => ({ state, ok: false, reason });
  const succeed = (message, extra = {}) => {
    if (command.type !== 'queue_material_tree' && command.type !== 'dismiss_brief' && hasWaitingProcessingTasks(state)) {
      promoteWaitingProcessingTasks(state, t);
    }
    return { state, ok: true, message, ...extra };
  };

  if (state.pausedAtMs && command.type !== 'toggle_manor_pause' && command.type !== 'dismiss_brief') {
    return fail('庄园已全量暂停，请先点击「恢复运行」再操作');
  }

  const handler = commands.get(command.type);
  if (!handler) return fail(`未实现的指令: ${command.type}`);
  return handler({ state, command, t, rawNowMs, fail, succeed, preEggIds, prePetsLen });
}
