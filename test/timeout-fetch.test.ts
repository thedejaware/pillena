import { describe, expect, it } from 'vitest';
import { withTimeout } from '../src/net/timeoutFetch.js';

/** A fetch that never answers; it only stops when its signal fires. */
const hang = (async (_url: string | URL | Request, init?: RequestInit) =>
  new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch;

describe('withTimeout (time limit for database and call requests)', () => {
  it('stops a request that takes longer than the limit', async () => {
    const err = (await withTimeout(hang, 20)('https://x').catch((e: unknown) => e)) as Error;
    expect(err.name).toBe('TimeoutError');
  });

  it('keeps the caller’s own stop signal working', async () => {
    const ctl = new AbortController();
    const p = withTimeout(hang, 60_000)('https://x', { signal: ctl.signal });
    ctl.abort(new Error('caller stopped'));
    await expect(p).rejects.toThrow('caller stopped');
  });

  it('passes a fast answer and the request options through', async () => {
    let seen: RequestInit | undefined;
    const fast = (async (_u: string | URL | Request, init?: RequestInit) => {
      seen = init;
      return new Response('ok');
    }) as typeof fetch;
    const res = await withTimeout(fast, 1000)('https://x', { method: 'POST', body: 'b' });
    expect(await res.text()).toBe('ok');
    expect(seen?.method).toBe('POST');
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });
});
