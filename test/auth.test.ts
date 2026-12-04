import { describe, expect, it } from 'vitest';
import { SupabaseAuthVerifier } from '../src/http/auth.js';

const client = (result: unknown) => ({ auth: { getUser: async () => result } }) as never;

describe('SupabaseAuthVerifier', () => {
  it('returns the email for a valid token', async () => {
    const v = new SupabaseAuthVerifier(client({ data: { user: { email: 'a@b.c' } }, error: null }));
    expect(await v.verify('t')).toEqual({ email: 'a@b.c' });
  });
  it('returns null on error or no user', async () => {
    expect(await new SupabaseAuthVerifier(client({ data: { user: null }, error: { message: 'x' } })).verify('t')).toBeNull();
    expect(await new SupabaseAuthVerifier(client({ data: { user: { email: undefined } }, error: null })).verify('t')).toBeNull();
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
    expect(await new SupabaseAuthVerifier(client({ data: { user: { email: 'a@b.c' } }, error: null })).verify('')).toBeNull();
  });
});
