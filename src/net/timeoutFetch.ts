/**
 * Wraps fetch so every request stops after `ms`. One stuck request (database, phone call) must never
 * freeze the minute timer: ticks do not overlap, so a hung tick would hold back every reminder.
 */
export function withTimeout(fetchFn: typeof fetch, ms: number): typeof fetch {
  return (input, init) => {
    const limit = AbortSignal.timeout(ms);
    const signal = init?.signal ? AbortSignal.any([init.signal, limit]) : limit;
    return fetchFn(input, { ...init, signal });
  };
}

/** Time limits per service. Telegram has its own (15 s) inside its client. */
export const DATABASE_TIMEOUT_MS = 15_000;
export const CALL_TIMEOUT_MS = 30_000;
export const TTS_TIMEOUT_MS = 60_000;
