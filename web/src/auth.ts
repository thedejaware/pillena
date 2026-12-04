import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The login token to send with a request. Supabase tokens last 1 hour; `getSession()` renews an
 * expired one with the saved refresh token, so asking every time keeps the user signed in.
 * Falls back to `stored` (dev mode, or the moment right after sign-in).
 */
export async function currentToken(client: Pick<SupabaseClient, 'auth'> | null, stored: string | null): Promise<string | null> {
  if (!client) return stored;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token ?? stored;
  } catch {
    return stored;
  }
}
