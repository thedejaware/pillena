import { describe, expect, it, vi } from 'vitest';
import { currentToken } from './auth';

function fakeClient(tokens: (string | null)[]) {
  return {
    auth: {
      getSession: vi.fn(async () => {
        const t = tokens.shift() ?? null;
        return { data: { session: t ? { access_token: t } : null }, error: null };
      }),
    },
  };
}

describe('currentToken', () => {
  it('asks Supabase every time, so a renewed token is used after the old one expires', async () => {
    const client = fakeClient(['old-token', 'renewed-token']);
    expect(await currentToken(client as never, 'stale')).toBe('old-token');
    expect(await currentToken(client as never, 'stale')).toBe('renewed-token');
    expect(client.auth.getSession).toHaveBeenCalledTimes(2);
  });

  it('falls back to the stored token when there is no Supabase client (dev mode)', async () => {
    expect(await currentToken(null, 'dev')).toBe('dev');
  });

  it('falls back to the stored token when Supabase has no session', async () => {
    expect(await currentToken(fakeClient([null]) as never, 'just-signed-in')).toBe('just-signed-in');
  });

  it('falls back to the stored token when Supabase fails', async () => {
    const client = { auth: { getSession: vi.fn(async () => Promise.reject(new Error('offline'))) } };
    expect(await currentToken(client as never, 'kept')).toBe('kept');
  });
});
