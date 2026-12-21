import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthAdmin, AuthVerifier } from '../types.js';

type AuthClient = Pick<SupabaseClient, 'auth'>;

/** Deletes a Supabase login. Needs the service key client. */
export class SupabaseAuthAdmin implements AuthAdmin {
  constructor(private client: AuthClient) {}

  async deleteUser(userId: string): Promise<void> {
    const { error } = await this.client.auth.admin.deleteUser(userId);
    if (error) throw new Error(`Supabase: deleteUser failed: ${error.message}`);
  }
}

/** Checks a Supabase access token and returns the signed-in email. */
export class SupabaseAuthVerifier implements AuthVerifier {
  private client: AuthClient;

  constructor(client: AuthClient) {
    this.client = client;
  }

  static fromKeys(url: string, anonKey: string): SupabaseAuthVerifier {
    return new SupabaseAuthVerifier(createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }));
  }

  async verify(bearerToken: string): Promise<{ userId: string; email: string; provider: 'email' | 'google' } | null> {
    if (!bearerToken) return null;
    try {
      const { data, error } = await this.client.auth.getUser(bearerToken);
      const user = data?.user;
      if (error || !user?.email) return null;
      // A token made before a ban stays valid for Supabase until it expires, so check the ban here.
      const bannedUntil = (user as { banned_until?: string | null }).banned_until;
      if (bannedUntil && new Date(bannedUntil).getTime() > Date.now()) return null;
      return { userId: user.id, email: user.email, provider: user.app_metadata?.provider === 'google' ? 'google' : 'email' };
    } catch {
      return null;
    }
  }
}
