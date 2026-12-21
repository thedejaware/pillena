import { describe, expect, it } from 'vitest';
import { SupabaseAuthVerifier } from '../src/http/auth.js';

const client = (result: unknown) => ({ auth: { getUser: async () => result } }) as never;
const user = (over: Record<string, unknown> = {}) => ({ data: { user: { id: 'u-1', email: 'a@b.c', ...over } }, error: null });

describe('SupabaseAuthVerifier', () => {
  it('returns the user id, email and provider for a valid token', async () => {
    const v = new SupabaseAuthVerifier(client(user()));
    expect(await v.verify('t')).toEqual({ userId: 'u-1', email: 'a@b.c', provider: 'email' });
  });
  it('maps the google provider to google and anything else to email', async () => {
    expect((await new SupabaseAuthVerifier(client(user({ app_metadata: { provider: 'google' } }))).verify('t'))?.provider).toBe('google');
    expect((await new SupabaseAuthVerifier(client(user({ app_metadata: { provider: 'github' } }))).verify('t'))?.provider).toBe('email');
    expect((await new SupabaseAuthVerifier(client(user({ app_metadata: { provider: 'email' } }))).verify('t'))?.provider).toBe('email');
  });
  it('returns null for a banned user (banned_until in the future)', async () => {
    const ahead = new Date(Date.now() + 3600_000).toISOString();
    expect(await new SupabaseAuthVerifier(client(user({ banned_until: ahead }))).verify('t')).toBeNull();
  });
  it('returns the user when banned_until is in the past or missing', async () => {
    const past = new Date(Date.now() - 3600_000).toISOString();
    expect(await new SupabaseAuthVerifier(client(user({ banned_until: past }))).verify('t')).not.toBeNull();
    expect(await new SupabaseAuthVerifier(client(user({ banned_until: null }))).verify('t')).not.toBeNull();
    expect(await new SupabaseAuthVerifier(client(user())).verify('t')).not.toBeNull();
  });
  it('returns null on error or no user', async () => {
    expect(await new SupabaseAuthVerifier(client({ data: { user: null }, error: { message: 'x' } })).verify('t')).toBeNull();
    expect(await new SupabaseAuthVerifier(client(user({ email: undefined }))).verify('t')).toBeNull();
  });
  it('returns null when the client throws', async () => {
    const v = new SupabaseAuthVerifier({
      auth: {
        getUser: async () => {
          throw new Error('net');
        },
      },
    } as never);
    expect(await v.verify('t')).toBeNull();
  });
  it('returns null for an empty token', async () => {
    expect(await new SupabaseAuthVerifier(client(user())).verify('')).toBeNull();
  });
});
