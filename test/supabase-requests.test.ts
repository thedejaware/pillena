/**
 * What SupabaseRepo asks the database, without a database: a fake fetch keeps each request and gives a ready answer.
 * The full behaviour is in the repo contract (repo.supabase.test.ts), which needs a test project.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { SupabaseRepo } from '../src/repo/supabase.js';
import { AlreadyLinkedError } from '../src/types.js';

const FAMILY = 'family-a';
/** Postgres: the row it points to does not exist (any more). */
const GONE = { status: 409, body: { code: '23503', message: 'violates foreign key constraint' } };
const DOWN = { status: 500, body: { code: 'XX000', message: 'database down' } };

function setup(answer: { status?: number; body: unknown }) {
  const requests: { method: string; table: string; query: Record<string, string> }[] = [];
  const bodies: unknown[] = [];
  const fetch = async (input: unknown, init?: { method?: string; body?: unknown }) => {
    bodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : null);
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? 'GET', table: url.pathname.split('/').at(-1)!, query: Object.fromEntries(url.searchParams) });
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  const db = createClient('http://localhost:1', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetch as typeof globalThis.fetch },
  });
  const repo = new SupabaseRepo(db);
  return { repo, acct: repo.forAccount(FAMILY), requests, bodies };
}

describe('SupabaseRepo.deleteMedicine', () => {
  it('sends one delete that matches the medicine and the family', async () => {
    const { acct, requests } = setup({ body: [{ id: 'med-1' }] });
    expect(await acct.deleteMedicine('med-1')).toBe(true);
    expect(requests).toEqual([{ method: 'DELETE', table: 'medicines', query: { id: 'eq.med-1', family_id: `eq.${FAMILY}`, select: 'id' } }]);
  });

  it("another family's medicine matches no row: false", async () => {
    expect(await setup({ body: [] }).acct.deleteMedicine('med-of-b')).toBe(false);
  });

  it('a database error is an error, not "not found"', async () => {
    await expect(setup(DOWN).acct.deleteMedicine('med-1')).rejects.toThrow('database down');
  });
});

describe('SupabaseRepo: rows deleted a moment ago', () => {
  const dose = { accountId: FAMILY, scheduleId: 's', medicineId: 'm', personId: 'p', dueAt: new Date('2026-12-05T05:00:00Z') };

  it('drops an event of a dose that is gone, and adds no doses for a schedule that is gone', async () => {
    const { repo, acct } = setup(GONE);
    await repo.addEvent({ accountId: FAMILY, doseId: 'd', type: 'tg_sent' });
    await acct.addEvent({ doseId: 'd', type: 'tg_sent' });
    expect(await repo.insertDoses([dose])).toBe(0);
  });

  it('still throws on every other error', async () => {
    const { repo, acct } = setup(DOWN);
    await expect(repo.addEvent({ accountId: FAMILY, doseId: 'd', type: 'tg_sent' })).rejects.toThrow('database down');
    await expect(acct.addEvent({ doseId: 'd', type: 'tg_sent' })).rejects.toThrow('database down');
    await expect(repo.insertDoses([dose])).rejects.toThrow('database down');
    await expect(repo.updateDose('d', { stepIndex: 1 })).rejects.toThrow('database down');
  });
});

describe('SupabaseRepo and WhatsApp', () => {
  const AT = new Date('2026-12-05T09:00:00Z');
  const person = { id: 'p1', name: 'Demo', family_id: FAMILY };

  it('before the migration (rows without the new columns) a Telegram link asks exactly one update, without WhatsApp columns', async () => {
    const { repo, requests, bodies } = setup({ body: [person] });
    expect(await repo.consumeLinkToken('tok', 5, AT)).toEqual({ kind: 'person', id: 'p1', name: 'Demo', accountId: FAMILY });
    expect(requests).toHaveLength(1);
    expect(JSON.stringify([requests, bodies])).not.toContain('whatsapp');
  });

  it('a Telegram link of a person who was on WhatsApp also ends the WhatsApp link, of that row only', async () => {
    const { repo, requests, bodies } = setup({ body: [{ ...person, whatsapp_user_id: 'AE.1' }] });
    await repo.consumeLinkToken('tok', 5, AT);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ method: 'PATCH', table: 'people', query: { id: 'eq.p1' } });
    expect(bodies[1]).toEqual({ whatsapp_user_id: null, whatsapp_last_message_at: null });
  });

  it('a WhatsApp link is one update: user id, no Telegram chat and no call consent, only with a code that is still valid', async () => {
    const { repo, requests, bodies } = setup({ body: [person] });
    await repo.consumeWhatsappLinkToken('tok', 'AE.1', AT, AT);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'PATCH',
      table: 'people',
      query: { telegram_link_token: 'eq.tok', telegram_link_expires_at: `gt.${AT.toISOString()}` },
    });
    expect(bodies[0]).toEqual({
      whatsapp_user_id: 'AE.1',
      whatsapp_last_message_at: AT.toISOString(),
      telegram_chat_id: null,
      telegram_link_token: null,
      telegram_link_expires_at: null,
      call_consent: 'none',
      call_consent_at: null,
      call_consent_asked_at: null,
    });
  });

  it('a database error is never read as "this event was handled" or "was not handled"', async () => {
    await expect(setup(DOWN).repo.hasWhatsappEvent('k')).rejects.toThrow('database down');
    await expect(setup(DOWN).repo.saveWhatsappEvent('k')).rejects.toThrow('database down');
  });

  it('a changed user id reaches the sent reminders and the other table also when one link is refused', async () => {
    const { repo, requests } = setup({ status: 409, body: { code: '23505', message: 'duplicate key' } });
    await expect(repo.changeWhatsappUser('AE.1', 'AE.2')).rejects.toBeInstanceOf(AlreadyLinkedError);
    expect(requests.map((r) => r.table).sort()).toEqual(['alert_contacts', 'people', 'reminders']);
  });

  it('whatsappTablesMissing: true only when the database says the table does not exist', async () => {
    const db = (answer: { status?: number; body: unknown }) => setup(answer).repo.whatsappTablesMissing();
    expect(await db({ body: [] })).toBe(false);
    expect(await db({ status: 404, body: { code: 'PGRST205', message: 'Could not find the table' } })).toBe(true);
    expect(await db({ status: 404, body: { code: '42P01', message: 'relation does not exist' } })).toBe(true);
    expect(await db(DOWN)).toBe(false);
  });
});

describe('SupabaseRepo.calledDoseIds', () => {
  it('asks only for started calls of the family in the time range', async () => {
    const { acct, requests } = setup({ body: [{ dose_id: 'd1' }] });
    const [from, to] = [new Date('2026-12-05T00:00:00Z'), new Date('2026-12-08T00:00:00Z')];
    expect(await acct.calledDoseIds(from, to)).toEqual(['d1']);
    expect(requests[0]).toMatchObject({ method: 'GET', table: 'events', query: { family_id: `eq.${FAMILY}`, type: 'eq.call_started', dose_id: 'not.is.null' } });
  });
});
