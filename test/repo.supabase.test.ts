/**
 * Runs the repo contract against a real Supabase project.
 * Only when SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY are set. Use a TEST project, never production:
 * cleanup deletes every row (all tables) after each test.
 */
import { createClient } from '@supabase/supabase-js';
import { SupabaseRepo } from '../src/repo/supabase.js';
import { runRepoContract } from './repo-contract.js';

const url = process.env.SUPABASE_TEST_URL;
const key = process.env.SUPABASE_TEST_SERVICE_KEY;

runRepoContract(
  'SupabaseRepo',
  async () => {
    const db = createClient(url!, key!, { auth: { persistSession: false } });
    return {
      repo: new SupabaseRepo(db),
      async cleanup() {
        // people cascade to medicines, schedules, doses, reminders, events.
        for (const table of ['people', 'alert_contacts']) {
          const { error } = await db.from(table).delete().not('id', 'is', null);
          if (error) throw new Error(`cleanup ${table}: ${error.message}`);
        }
      },
    };
  },
  { skip: !url || !key },
);
