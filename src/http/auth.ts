import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthVerifier } from '../types.js';

type AuthClient = Pick<SupabaseClient, 'auth'>;

/** Checks a Supabase access token and returns the signed-in email. */
export class SupabaseAuthVerifier implements AuthVerifier {
  private client: AuthClient;

  constructor(client: AuthClient) {
    this.client = client;
  }

  static fromKeys(url: string, anonKey: string): SupabaseAuthVerifier {
    return new SupabaseAuthVerifier(createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }));
  }

  async verify(bearerToken: string): Promise<{ email: string } | null> {
    if (!bearerToken) return null;
    try {
      const { data, error } = await this.client.auth.getUser(bearerToken);
      const email = data?.user?.email;
      if (error || !email) return null;
      return { email };
    } catch {
      return null;
    }
  }
}
