/**
 * What SupabaseRepo asks the database, without a database: a fake fetch keeps each request and gives a ready answer.
 * The full behaviour is in the repo contract (repo.supabase.test.ts), which needs a test project.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { SupabaseRepo } from '../src/repo/supabase.js';

const FAMILY = 'family-a';
/** Postgres: the row it points to does not exist (any more). */
const GONE = { status: 409, body: { code: '23503', message: 'violates foreign key constraint' } };
const DOWN = { status: 500, body: { code: 'XX000', message: 'database down' } };

function setup(answer: { status?: number; body: unknown }) {
  const requests: { method: string; table: string; query: Record<string, string> }[] = [];
  const fetch = async (input: unknown, init?: { method?: string }) => {
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? 'GET', table: url.pathname.split('/').at(-1)!, query: Object.fromEntries(url.searchParams) });
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  const db = createClient('http://localhost:1', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetch as typeof globalThis.fetch },
  });
  const repo = new SupabaseRepo(db);
  return { repo, acct: repo.forAccount(FAMILY), requests };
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

describe('SupabaseRepo.calledDoseIds', () => {
  it('asks only for started calls of the family in the time range', async () => {
    const { acct, requests } = setup({ body: [{ dose_id: 'd1' }] });
    const [from, to] = [new Date('2026-12-05T00:00:00Z'), new Date('2026-12-08T00:00:00Z')];
    expect(await acct.calledDoseIds(from, to)).toEqual(['d1']);
    expect(requests[0]).toMatchObject({ method: 'GET', table: 'events', query: { family_id: `eq.${FAMILY}`, type: 'eq.call_started', dose_id: 'not.is.null' } });
  });
});
