export function executionBudget(cancel: AbortSignal) {
  const timer = new AbortController();
  const signal = AbortSignal.any([cancel, timer.signal]);
  let deadline = Date.now() + 60000;
  let active = setTimeout(expire, 60000);
  function expire() {
    timer.abort(new DOMException("Expired", "TimeoutError"));
  }
  async function decide<T>(ask: () => Promise<T>) {
    signal.throwIfAborted();
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      expire();
      signal.throwIfAborted();
    }
    clearTimeout(active);
    active = setTimeout(expire, 300000);
    try {
      return await ask();
    } finally {
      clearTimeout(active);
      deadline = Date.now() + remaining;
      active = setTimeout(expire, Math.max(remaining, 0));
    }
  }
  return {
    signal,
    decide,
    get deadline() {
      return deadline;
    },
    stop: () => clearTimeout(active),
  };
}
