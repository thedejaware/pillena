/**
 * Runs the WhatsApp migration (20270101000000_whatsapp.sql) against a LOCAL database that is at the state just before it
 * (all older migrations applied). Every scenario runs inside a transaction that is rolled back.
 * Runs only when WHATSAPP_MIGRATION_DB_URL points at localhost and `psql` is installed; skipped otherwise.
 * Never point it at production.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dbUrl = process.env.WHATSAPP_MIGRATION_DB_URL;
const isLocal = (() => {
  if (!dbUrl) return false;
  try {
    return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(new URL(dbUrl).hostname);
  } catch {
    return false;
  }
})();

const FILE = readFileSync(new URL('../supabase/migrations/20270101000000_whatsapp.sql', import.meta.url), 'utf8');
// The file wraps itself in begin/commit. The test supplies its own transaction so it can roll back.
const MIGRATION = FILE.replace(/^begin;$/m, '').replace(/^commit;$/m, '');

const id = (n: string) => `00000000-0000-4000-8000-0000000000${n}`;
const [FA, FB, P, M, S, D, C] = [id('a1'), id('a2'), id('c1'), id('c2'), id('c3'), id('c4'), id('c5')];

/** Two families; the first has one row in every table, written by the code from before the migration. */
const OLD_ROWS = `
insert into families (id, plan_id) values ('${FA}', 'free'), ('${FB}', 'free');
insert into people (id, family_id, name, phone, telegram_chat_id, call_consent) values ('${P}', '${FA}', 'Demo', '+971500000001', 111, 'yes');
insert into medicines (id, family_id, person_id, nickname) values ('${M}', '${FA}', '${P}', 'vitamin D');
insert into schedules (id, family_id, medicine_id, kind, times) values ('${S}', '${FA}', '${M}', 'fixed', array['08:00']::time[]);
insert into doses (id, family_id, schedule_id, medicine_id, person_id, due_at, status, confirmed_via) values ('${D}', '${FA}', '${S}', '${M}', '${P}', now(), 'taken', 'telegram');
insert into reminders (family_id, person_id, dose_ids, channel, telegram_chat_id) values ('${FA}', '${P}', array['${D}']::uuid[], 'telegram', 111);
insert into alert_contacts (id, family_id, name, telegram_chat_id) values ('${C}', '${FA}', 'Demo alert', 222);
`;

/** Runs a script in a transaction that is always rolled back. Returns what the selects printed. */
function run(script: string): { out: string; err: string } {
  try {
    const out = execFileSync('psql', [dbUrl!, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-tA', '-f', '-'], {
      input: `begin;\n${script}\nrollback;\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { out: out.trim(), err: '' };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { out: String(x.stdout ?? ''), err: String(x.stderr ?? e) };
  }
}
const migrated = (after: string) => run(`${OLD_ROWS}\n${MIGRATION}\n${after}`);

describe('WhatsApp migration file', () => {
  it('only adds: it drops no table or column and changes no row', () => {
    const sql = MIGRATION.replace(/--.*$/gm, '').replace(/on delete cascade/g, '');
    expect(sql).not.toMatch(/drop\s+(table|column|index)|\bdelete\b|\bupdate\b|truncate|rename/i);
    // The two rules it replaces come back with the old values in them.
    expect([...sql.matchAll(/drop constraint (\w+)/g)].map((m) => m[1])).toEqual(['reminders_channel_check', 'doses_confirmed_via_check']);
    expect(sql).toContain("check (channel in ('telegram', 'call', 'whatsapp'))");
    expect(sql).toContain("check (confirmed_via in ('telegram', 'call', 'whatsapp'))");
  });
});

describe.skipIf(!isLocal)('WhatsApp migration on a real database', () => {
  it('keeps every old row as it was, and the old code can still write', () => {
    const r = migrated(`
      select telegram_chat_id || ':' || call_consent || ':' || (whatsapp_user_id is null) from people;
      select telegram_chat_id || ':' || (whatsapp_user_id is null) from alert_contacts;
      select channel from reminders;
      select confirmed_via from doses;
      insert into reminders (family_id, person_id, dose_ids, channel) values ('${FA}', '${P}', '{}', 'call');
      insert into people (family_id, name, phone) values ('${FA}', 'Old path', '+971500000002');
      select count(*) from people;
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['111:yes:true', '222:true', 'telegram', 'telegram', '2']);
  });

  it('one WhatsApp user: twice in one family is refused, two families are fine, and nobody linked is never a clash', () => {
    const r = migrated(`
      update people set whatsapp_user_id = 'AE.1';
      insert into people (family_id, name, phone, whatsapp_user_id) values ('${FB}', 'Other family', '+971500000003', 'AE.1');
      insert into people (family_id, name, phone) values ('${FA}', 'No link 1', '+1'), ('${FA}', 'No link 2', '+2');
      do $$ begin
        insert into people (family_id, name, phone, whatsapp_user_id) values ('${FA}', 'Double', '+971500000004', 'AE.1');
        raise exception 'a double link was accepted';
      exception when unique_violation then null;
      end $$;
      select count(*) from people where whatsapp_user_id = 'AE.1';
    `);
    expect(r.err).toBe('');
    expect(r.out).toBe('2');
  });

  it('accepts whatsapp as channel and answer, and still refuses unknown values', () => {
    const r = migrated(`
      insert into reminders (family_id, person_id, dose_ids, channel, whatsapp_user_id) values ('${FA}', '${P}', array['${D}']::uuid[], 'whatsapp', 'AE.1');
      update doses set confirmed_via = 'whatsapp';
      do $$ begin
        update doses set confirmed_via = 'pigeon';
        raise exception 'an unknown value was accepted';
      exception when check_violation then null;
      end $$;
      select confirmed_via from doses;
    `);
    expect(r.err).toBe('');
    expect(r.out).toBe('whatsapp');
  });

  it("an alert row cannot mix families, and goes away with its contact, its person and its family", () => {
    const insert = (family: string) =>
      `insert into whatsapp_alerts (family_id, contact_id, person_id, dose_ids, kind) values ('${family}', '${C}', '${P}', array['${D}']::uuid[], 'missed');`;
    const r = migrated(`
      do $$ begin
        ${insert(FB)}
        raise exception 'an alert of another family was accepted';
      exception when foreign_key_violation then null;
      end $$;
      ${insert(FA)}
      select count(*) from whatsapp_alerts;
      savepoint a; delete from alert_contacts; select count(*) from whatsapp_alerts; rollback to a;
      savepoint b; delete from people; select count(*) from whatsapp_alerts; rollback to b;
      savepoint c; delete from families where id = '${FA}'; select count(*) from whatsapp_alerts; rollback to c;
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['1', '0', '0', '0']);
  });

  it('the new tables are closed for the browser key: row security is on, with no policy', () => {
    const r = migrated(`
      select relname || ':' || relrowsecurity from pg_class where relname in ('whatsapp_alerts', 'whatsapp_events') order by 1;
      select count(*) from pg_policies where tablename like 'whatsapp%';
    `);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual(['whatsapp_alerts:true', 'whatsapp_events:true', '0']);
  });
});
