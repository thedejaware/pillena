import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminRoutes } from '../src/http/admin.js';
import { runTick } from '../src/engine/tick.js';
import { telegramRoutes } from '../src/telegram/webhook.js';
import { elevenLabsRoutes } from '../src/elevenlabs/webhook.js';
import { takenCallback } from '../src/domain/messages.js';
import { FakeAuth, FakeAuthAdmin, FakeCaller, FakeTelegram, FakeTts, seedAccount, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Deps, Logger } from '../src/types.js';

// 09:00 Dubai on 2026-12-05 = 05:00Z.
const DUE = new Date('2026-12-05T05:00:00Z');

let repo: MemoryRepo;
let telegram: FakeTelegram;
let authAdmin: FakeAuthAdmin;
let deps: Deps;
let app: ReturnType<typeof adminRoutes>;
let clock: Date;
let errors: { msg: string; data?: Record<string, unknown> }[];
let a: Family;
let b: Family;
let admin: { accountId: string };

interface Family {
  accountId: string;
  reminderId: number;
  callReminderId: number;
  chat: number;
}

async function seedFamily(label: string, authUserId: string, chat: number, email: string): Promise<Family> {
  const seeded = await seedAccount(repo, { authUserId, email, name: `family-${label}`, planId: 'free' });
  const acct = seeded.repo;
  const person = await acct.createPerson({ name: `Person ${label}`, phone: '+971500000001' });
  await repo.updatePerson(person.id, { telegramChatId: chat, callConsent: 'yes' });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: `${label}-pill` });
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times: ['09:00'] },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: false },
  });
  await repo.insertDoses([{ accountId: seeded.account.id, scheduleId: schedule.id, medicineId: medicine.id, personId: person.id, dueAt: DUE }]);
  const dose = (await acct.listDosesBetween(new Date('2026-12-05T00:00:00Z'), new Date('2026-12-06T00:00:00Z')))[0]!;
  const reminder = await repo.createReminder({ accountId: seeded.account.id, personId: person.id, doseIds: [dose.id], channel: 'telegram', telegramChatId: chat, telegramMessageId: 42 });
  const callReminder = await repo.createReminder({ accountId: seeded.account.id, personId: person.id, doseIds: [dose.id], channel: 'call', conversationId: `conv-${label}` });
  await acct.addEvent({ doseId: dose.id, type: 'tg_sent', payload: { attempt: 1 } });
  const contact = await acct.createAlertContact({ name: `Helper ${label}` });
  await acct.setLinkToken({ kind: 'alert_contact', id: contact.id }, `tok-${label}`, new Date('2027-01-01'));
  return { accountId: seeded.account.id, reminderId: reminder.id, callReminderId: callReminder.id, chat };
}

/** Number of rows of one account in every table. */
function rowCount(accountId: string): number {
  const mine = <T extends { accountId: string }>(rows: Iterable<T>) => [...rows].filter((r) => r.accountId === accountId).length;
  return (
    (repo.accounts.has(accountId) ? 1 : 0) +
    mine(repo.carers.values()) +
    mine(repo.people.values()) +
    mine(repo.alertContacts.values()) +
    mine(repo.medicines.values()) +
    mine(repo.schedules.values()) +
    mine(repo.doses.values()) +
    mine(repo.reminders.values()) +
    mine(repo.events)
  );
}

const del = (token: string, body?: unknown) =>
  app.request('/account', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

beforeEach(async () => {
  repo = new MemoryRepo();
  telegram = new FakeTelegram();
  authAdmin = new FakeAuthAdmin();
  clock = new Date('2026-12-05T04:30:00Z');
  repo.now = () => clock;
  errors = [];
  const log: Logger = { info() {}, warn() {}, error: (msg, data) => void errors.push({ msg, data }) };
  deps = {
    repo,
    telegram,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({
      a: { userId: 'user-a', email: 'alpha@example.com' },
      b: { userId: 'user-b', email: 'beta@example.com' },
      admin: { userId: 'user-admin', email: 'admin@example.com' },
    }),
    authAdmin,
    config: testConfig({ adminEmail: 'admin@example.com', elevenLabsWebhookSecret: 'el-secret' }),
    log,
    now: () => clock,
  };
  a = await seedFamily('alpha', 'user-a', 111, 'alpha@example.com');
  b = await seedFamily('beta', 'user-b', 222, 'beta@example.com');
  const adminFamily = await seedFamily('admin', 'user-admin', 333, 'admin@example.com');
  admin = { accountId: adminFamily.accountId };
  app = adminRoutes(deps, { onScheduleChanged: async () => {} });
});

describe('DELETE /account', () => {
  it('deletes every row of B, keeps A, and deletes the login of B', async () => {
    const aRows = rowCount(a.accountId);
    expect(rowCount(b.accountId)).toBeGreaterThan(8);
    const r = await del('b', { confirm: 'DELETE' });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(rowCount(b.accountId)).toBe(0);
    expect([...repo.linkTokens.keys()]).not.toContain('tok-beta');
    expect(rowCount(a.accountId)).toBe(aRows);
    expect(authAdmin.deleted).toEqual(['user-b']);
  });

  for (const confirm of [undefined, 'delete', 'yes']) {
    it(`answers 400 and deletes nothing when confirm is ${String(confirm)}`, async () => {
      const before = rowCount(b.accountId);
      const r = await del('b', confirm === undefined ? {} : { confirm });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'Type DELETE to confirm.' });
      expect(rowCount(b.accountId)).toBe(before);
      expect(authAdmin.deleted).toEqual([]);
    });
  }

  it("refuses the super admin account: 400, nothing deleted, no deleteUser", async () => {
    const before = rowCount(admin.accountId);
    const r = await del('admin', { confirm: 'DELETE' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "This account can't be deleted here." });
    expect(rowCount(admin.accountId)).toBe(before);
    expect(authAdmin.deleted).toEqual([]);
  });

  it('still deletes the rows and answers 200 when deleteUser fails, and logs the account id only', async () => {
    authAdmin.failNext = true;
    const r = await del('b', { confirm: 'DELETE' });
    expect(r.status).toBe(200);
    expect(rowCount(b.accountId)).toBe(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.data).toEqual({ accountId: b.accountId });
    expect(JSON.stringify(errors)).not.toContain('beta@example.com');
  });

  it('after the delete: a tick sends nothing for B, an old Telegram button and an old call webhook are ignored', async () => {
    await del('b', { confirm: 'DELETE' });
    clock = DUE;
    await runTick(deps);
    expect(telegram.sent.map((s) => s.chatId)).not.toContain(222);

    const tg = telegramRoutes(deps);
    const press = await tg.request('/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'tg-secret' },
      body: JSON.stringify({ callback_query: { id: 'cq1', data: takenCallback(b.reminderId), message: { message_id: 42, chat: { id: 222 } } } }),
    });
    expect(press.status).toBe(200);

    const el = elevenLabsRoutes(deps);
    const body = JSON.stringify({
      type: 'post_call_transcription',
      event_timestamp: Math.floor(clock.getTime() / 1000),
      data: { conversation_id: 'conv-beta', metadata: { call_duration_secs: 30 }, analysis: { data_collection_results: { medicine_taken: { value: 'yes' } } } },
    });
    const t = Math.floor(clock.getTime() / 1000);
    const sig = `t=${t},v0=${createHmac('sha256', 'el-secret').update(`${t}.${body}`).digest('hex')}`;
    const hook = await el.request('/elevenlabs/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'elevenlabs-signature': sig }, body });
    expect(hook.status).toBe(200);
    expect(rowCount(b.accountId)).toBe(0);
    expect(errors).toEqual([]);
  });

  it('the same token after the delete makes a brand-new empty account', async () => {
    await del('b', { confirm: 'DELETE' });
    const r = await app.request('/me', { headers: { Authorization: 'Bearer b' } });
    expect(r.status).toBe(200);
    const me = (await r.json()) as { account: { id: string } };
    expect(me.account.id).not.toBe(b.accountId);
    const people = await app.request('/people', { headers: { Authorization: 'Bearer b' } });
    expect(await people.json()).toEqual([]);
  });
});

describe('GET /me isSuperAdmin', () => {
  it('is true for the super admin account and false for others', async () => {
    const get = async (token: string) => ((await (await app.request('/me', { headers: { Authorization: `Bearer ${token}` } })).json()) as { isSuperAdmin: boolean }).isSuperAdmin;
    expect(await get('admin')).toBe(true);
    expect(await get('b')).toBe(false);
  });
});
