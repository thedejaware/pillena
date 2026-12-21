/**
 * Runs migration 1 (20261221000000_accounts.sql) against a LOCAL database that is at the state just before it
 * (all older migrations applied, e.g. `supabase start`). Every scenario runs inside a transaction that is rolled back.
 * Runs only when DATABASE_URL points at localhost and `psql` is installed; skipped otherwise.
 * Never point DATABASE_URL at production.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SEED_PLANS } from '../src/plans.js';

const dbUrl = process.env.DATABASE_URL;
const isLocal = (() => {
  if (!dbUrl) return false;
  try {
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(new URL(dbUrl).hostname);
  } catch {
    return false;
  }
})();

// The file wraps itself in begin/commit. The test supplies its own transaction so it can roll back.
const MIGRATION = readFileSync(new URL('../supabase/migrations/20261221000000_accounts.sql', import.meta.url), 'utf8')
  .replace(/^begin;$/m, '')
  .replace(/^commit;$/m, '');

const U1 = '00000000-0000-4000-8000-0000000000a1';
const U2 = '00000000-0000-4000-8000-0000000000a2';
const A2 = '00000000-0000-4000-8000-0000000000b2';

const users = (...ids: string[]) => ids.map((id, i) => `insert into auth.users (id, email) values ('${id}', 'login-${i}@example.com');`).join('\n');

/** One row in every data table, written the way the old code did (no account_id). */
const OLD_ROWS = `
insert into people (id, name, phone, telegram_chat_id) values ('00000000-0000-4000-8000-0000000000c1', 'Demo', '+971500000001', 111);
insert into medicines (id, person_id, nickname) values ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', 'vitamin D');
insert into schedules (id, medicine_id, kind, times) values ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000c2', 'fixed', array['08:00']::time[]);
insert into doses (id, schedule_id, medicine_id, person_id, due_at) values ('00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c1', now());
insert into reminders (person_id, dose_ids, channel) values ('00000000-0000-4000-8000-0000000000c1', array['00000000-0000-4000-8000-0000000000c4']::uuid[], 'telegram');
insert into events (dose_id, type) values ('00000000-0000-4000-8000-0000000000c4', 'tg_sent'), (null, 'tg_linked');
insert into alert_contacts (name) values ('Demo alert');
`;

const ALL_ROWS = `(
  select account_id from people union all select account_id from medicines union all select account_id from schedules
  union all select account_id from doses union all select account_id from reminders union all select account_id from events
  union all select account_id from alert_contacts
)`;

/** Runs a script in a transaction that is always rolled back. Returns what the selects printed. */
function run(script: string): { ok: boolean; out: string; err: string } {
  try {
    const out = execFileSync('psql', [dbUrl!, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tA', '-f', '-'], {
      input: `begin;\n${script}\nrollback;\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { ok: true, out: out.trim(), err: '' };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { ok: false, out: String(x.stdout ?? ''), err: String(x.stderr ?? e) };
  }
}

const migrated = (after = '') => run(`${users(U1)}\n${OLD_ROWS}\n${MIGRATION}\n${after}`);

describe.skipIf(!isLocal)('migration 1: accounts', () => {
  it('gives every old row the super admin account, and every existing person consent yes', () => {
    const r = migrated(`
      select 'accounts:' || count(*) from accounts where plan_id = 'super_admin' and name = 'Pillena';
      select 'owner:' || (auth_user_id = '${U1}') || ':' || role from carers;
      select 'rows:' || count(*) from ${ALL_ROWS} t;
      select 'outside:' || count(*) from ${ALL_ROWS} t where account_id <> (select id from accounts);
      select 'not_yes:' || count(*) from people where call_consent <> 'yes' or call_consent_at is null;
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['accounts:1', 'owner:true:owner', 'rows:8', 'outside:0', 'not_yes:0']);
  });

  it('an insert without account_id (the old code) still works and lands in the super admin account', () => {
    const r = migrated(`
      insert into people (name, phone) values ('Old path', '+971500000002');
      select account_id = (select id from accounts) from people where name = 'Old path';
    `);
    expect(r.err).toBe('');
    expect(r.out).toBe('t');
  });

  it('fails when auth.users has 2 rows', () => {
    const r = run(`${users(U1, U2)}\n${OLD_ROWS}\n${MIGRATION}`);
    expect(r.ok).toBe(false);
    expect(r.err).toContain('Expected exactly one login in auth.users, found 2');
  });

  it('an empty database (a fresh install) migrates cleanly: no super admin account, no default on account_id', () => {
    const r = run(`${MIGRATION}
      select 'accounts:' || count(*) from accounts;
      select 'default:' || count(*) from information_schema.columns where table_name = 'people' and column_name = 'account_id' and column_default is not null;
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['accounts:0', 'default:0']);
  });

  it('fails when auth.users is empty but people has rows', () => {
    const r = run(`${OLD_ROWS}\n${MIGRATION}`);
    expect(r.ok).toBe(false);
    expect(r.err).toContain('found 0');
  });

  it('deleting a second account\'s login removes that account and all its rows, and leaves the super admin rows', () => {
    const r = migrated(`
      ${users(U2)}
      insert into accounts (id, name, plan_id) values ('${A2}', 'Second', 'free');
      insert into carers (account_id, auth_user_id, email, role) values ('${A2}', '${U2}', 'second@example.com', 'owner');
      insert into people (id, account_id, name, phone) values ('00000000-0000-4000-8000-0000000000d1', '${A2}', 'Demo 2', '+971500000003');
      insert into medicines (id, account_id, person_id, nickname) values ('00000000-0000-4000-8000-0000000000d2', '${A2}', '00000000-0000-4000-8000-0000000000d1', 'vitamin D');
      insert into schedules (id, account_id, medicine_id, kind, times) values ('00000000-0000-4000-8000-0000000000d3', '${A2}', '00000000-0000-4000-8000-0000000000d2', 'fixed', array['08:00']::time[]);
      insert into doses (id, account_id, schedule_id, medicine_id, person_id, due_at) values ('00000000-0000-4000-8000-0000000000d4', '${A2}', '00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d1', now());
      insert into reminders (account_id, person_id, dose_ids, channel) values ('${A2}', '00000000-0000-4000-8000-0000000000d1', array['00000000-0000-4000-8000-0000000000d4']::uuid[], 'telegram');
      insert into events (account_id, dose_id, type) values ('${A2}', '00000000-0000-4000-8000-0000000000d4', 'tg_sent'), ('${A2}', null, 'tg_linked');
      insert into alert_contacts (account_id, name) values ('${A2}', 'Second alert');
      insert into subscriptions (account_id, plan_id, status, provider) values ('${A2}', 'calls_5', 'active', 'manual');
      delete from auth.users where id = '${U2}';
      select 'accounts:' || count(*) from accounts;
      select 'second_left:' || (
        (select count(*) from ${ALL_ROWS} t where account_id = '${A2}')
        + (select count(*) from carers where account_id = '${A2}')
        + (select count(*) from subscriptions where account_id = '${A2}')
        + (select count(*) from accounts where id = '${A2}')
      );
      select 'admin_rows:' || count(*) from ${ALL_ROWS} t;
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['accounts:1', 'second_left:0', 'admin_rows:8']);
  });

  it('drops the single-column links the pair links replace (PostgREST embeds need one relationship)', () => {
    const r = migrated(`
      select count(*) from pg_constraint where conname in (
        'medicines_person_id_fkey', 'schedules_medicine_id_fkey', 'doses_schedule_id_fkey', 'doses_medicine_id_fkey',
        'doses_person_id_fkey', 'reminders_person_id_fkey', 'events_dose_id_fkey'
      );
    `);
    expect(r.err).toBe('');
    expect(r.out).toBe('0');
  });

  it('seeds the plans exactly as SEED_PLANS', () => {
    const r = migrated(`
      select coalesce(json_agg(json_build_object(
        'id', id, 'name', name, 'callsEnabled', calls_enabled, 'callMinutesPerMonth', call_minutes_per_month,
        'maxPeople', max_people, 'priceCents', price_cents, 'currency', currency, 'isPublic', is_public
      ) order by sort_order), '[]'::json) from plans;
    `);
    expect(r.err).toBe('');
    expect(JSON.parse(r.out)).toEqual(SEED_PLANS);
  });

  it('refuses a second live subscription for one account', () => {
    const r = migrated(`
      insert into subscriptions (account_id, plan_id, status, provider) select id, 'calls_5', 'active', 'manual' from accounts;
      do $$ begin
        insert into subscriptions (account_id, plan_id, status, provider) select id, 'calls_10', 'past_due', 'manual' from accounts;
        raise exception 'a second live subscription was accepted';
      exception when unique_violation then null;
      end $$;
    `);
    expect(r.err).toBe('');
    expect(r.ok).toBe(true);
  });
});
