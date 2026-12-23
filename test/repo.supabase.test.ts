/**
 * Runs the repo contract against a real Supabase project (or `supabase start`) where all migrations are applied.
 * Only when SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY are set. Use a TEST project, never production:
 * the tests create logins and accounts, and cleanup deletes the logins they made (their accounts and rows go by cascade).
 */
import { createClient } from '@supabase/supabase-js';
import { SupabaseRepo } from '../src/repo/supabase.js';
import type { NewAccount } from '../src/types.js';
import { runRepoContract } from './repo-contract.js';

const url = process.env.SUPABASE_TEST_URL;
const key = process.env.SUPABASE_TEST_SERVICE_KEY;

runRepoContract(
  'SupabaseRepo',
  async () => {
    const db = createClient(url!, key!, { auth: { persistSession: false } });
    const logins = new Set<string>();

    /** family_users.user_id references auth.users, so every test login must exist there first. */
    class TestRepo extends SupabaseRepo {
      override async createAccountWithOwner(input: NewAccount) {
        if (!logins.has(input.authUserId)) {
          // The admin API accepts an explicit id; the typings do not list it.
          const attrs = { id: input.authUserId, email: `${input.authUserId}@example.com`, email_confirm: true };
          const { error } = await db.auth.admin.createUser(attrs as Parameters<typeof db.auth.admin.createUser>[0]);
          if (error) throw new Error(`create test login: ${error.message}`);
          logins.add(input.authUserId);
        }
        return super.createAccountWithOwner(input);
      }
    }

    return {
      repo: new TestRepo(db),
      async cleanup() {
        // Deleting a login removes its carer, then its account, then every row of the account.
        for (const id of logins) {
          const { error } = await db.auth.admin.deleteUser(id);
          if (error) throw new Error(`cleanup login ${id}: ${error.message}`);
        }
      },
    };
  },
  { skip: !url || !key },
);
