/** Keep both timeout and teardown cancellation active until the body has been read. */
export async function withRequestSignal(parent, timeoutMs, run) {
  if (parent?.aborted) throw parent.reason || new Error('disposed');
  if (typeof AbortController === 'undefined') return run(undefined);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const cancel = () => {
    clearTimeout(timer);
    controller.abort();
  };
  parent?.addEventListener('abort', cancel, { once: true });
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}
