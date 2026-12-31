import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminRoutes } from '../src/http/admin.js';
import { runTick } from '../src/engine/tick.js';
import { telegramRoutes } from '../src/telegram/webhook.js';
import { takenCallback } from '../src/domain/messages.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Account, AccountRepo, Deps, Dose, Medicine, Person, ScheduleRow } from '../src/types.js';

// 09:00 Dubai on 2026-12-05 = 05:00Z.
const DUE = new Date('2026-12-05T05:00:00Z');
const at = (minutes: number) => new Date(DUE.getTime() + minutes * 60_000);

interface Family {
  account: Account;
  acct: AccountRepo;
  person: Person;
  medicine: Medicine;
  schedule: ScheduleRow;
  dose: Dose;
  alertContactId: string;
  reminderId: number;
}

let repo: MemoryRepo;
let telegram: FakeTelegram;
let caller: FakeCaller;
let clock: Date;
let deps: Deps;
let app: ReturnType<typeof adminRoutes>;
let a: Family;
let b: Family;
let scheduleChanges: string[];

/** One account with a linked person, a medicine, a schedule, a dose, a reminder and a linked alert contact. */
async function seedFamily(label: string, authUserId: string, personChat: number, alertChat: number): Promise<Family> {
  const seeded = await seedAccount(repo, { authUserId, email: `${label}@example.com` });
  const acct = seeded.repo;
  const person = await acct.createPerson({ name: `Person ${label}`, phone: label === 'alpha' ? '+971500000001' : '+971500000002' });
  await repo.updatePerson(person.id, { telegramChatId: personChat, callConsent: 'yes' });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: `${label}-pill` });
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times: ['09:00'] },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: false },
  });
  await repo.insertDoses([
    { accountId: seeded.account.id, scheduleId: schedule.id, medicineId: medicine.id, personId: person.id, dueAt: DUE },
  ]);
  const dose = (await acct.listDosesBetween(new Date('2026-12-05T00:00:00Z'), new Date('2026-12-06T00:00:00Z')))[0]!;
  const reminder = await repo.createReminder({
    accountId: seeded.account.id,
    personId: person.id,
    doseIds: [dose.id],
    channel: 'telegram',
    telegramChatId: personChat,
    telegramMessageId: 42,
  });
  await acct.addEvent({ doseId: dose.id, type: 'tg_sent', payload: { attempt: 1 } });
  const contact = await acct.createAlertContact({ name: `Helper ${label}` });
  await acct.setLinkToken({ kind: 'alert_contact', id: contact.id }, `tok-${label}`, new Date('2027-01-01'));
  await repo.consumeLinkToken(`tok-${label}`, alertChat, new Date('2026-12-01'));
  return {
    account: seeded.account,
    acct,
    person: (await acct.getPerson(person.id))!,
    medicine,
    schedule,
    dose,
    alertContactId: contact.id,
    reminderId: reminder.id,
  };
}

function setupDeps(): void {
  repo = new MemoryRepo();
  telegram = new FakeTelegram();
  caller = new FakeCaller();
  clock = new Date('2026-12-05T04:30:00Z');
  repo.now = () => clock;
  scheduleChanges = [];
  deps = {
    repo,
    telegram,
    caller,
    tts: new FakeTts(),
    auth: new FakeAuth({
      a: { userId: 'user-a', email: 'alpha@example.com' },
      b: { userId: 'user-b', email: 'beta@example.com' },
    }),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(),
    log: silentLog,
    now: () => clock,
  };
}

/** Everything that belongs to one account, as text, to compare before and after an attack. */
function snapshot(accountId: string): string {
  const mine = <T extends { accountId: string }>(rows: Iterable<T>) => [...rows].filter((r) => r.accountId === accountId);
  return JSON.stringify({
    account: repo.accounts.get(accountId),
    carers: mine(repo.carers.values()),
    people: mine(repo.people.values()),
    alertContacts: mine(repo.alertContacts.values()),
    medicines: mine(repo.medicines.values()),
    schedules: mine(repo.schedules.values()),
    doses: mine(repo.doses.values()),
    reminders: mine(repo.reminders.values()),
    events: mine(repo.events),
    linkTokens: [...repo.linkTokens.entries()],
  });
}

const call = (method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) => {
  const token = opts.token === undefined ? 'b' : opts.token;
  return app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
};

/** All of A's ids and names: none may show up in an answer to B. */
const aSecrets = () => [
  a.account.id,
  a.person.id,
  a.person.name,
  a.person.phone,
  a.medicine.id,
  a.medicine.nickname,
  a.schedule.id,
  a.dose.id,
  a.alertContactId,
  'Helper alpha',
  'alpha@example.com',
];
const expectNoLeak = (text: string) => {
  for (const s of aSecrets()) expect(text, `answer shows "${s}"`).not.toContain(s);
};

beforeEach(async () => {
  setupDeps();
  a = await seedFamily('alpha', 'user-a', 111, 901);
  b = await seedFamily('beta', 'user-b', 222, 902);
  app = adminRoutes(deps, {
    onScheduleChanged: async (id) => void scheduleChanges.push(id),
  });
});

// The routes this suite attacks. A new route in admin.ts must be added here (and attacked below).
const COVERED_ROUTES = [
  'GET /public-config',
  'GET /me',
  'DELETE /account',
  'GET /people',
  'POST /people',
  'PATCH /people/:id',
  'DELETE /people/:id',
  'POST /people/:id/ask-consent',
  'POST /people/:id/link',
  'POST /alert-contacts/:id/link',
  'GET /alert-contacts',
  'POST /alert-contacts',
  'DELETE /alert-contacts/:id',
  'GET /people/:id/medicines',
  'POST /people/:id/medicines',
  'PATCH /medicines/:id',
  'DELETE /medicines/:id',
  'GET /medicines/:id/schedules',
  'POST /medicines/:id/schedules',
  'PATCH /schedules/:id',
  'GET /doses',
  'GET /calendar',
  'GET /doses/:id/events',
  'GET /usage',
  'POST /test/telegram',
  'POST /test/call',
];

describe('route list', () => {
  it('covers every route in admin.ts', () => {
    const text = readFileSync(new URL('../src/http/admin.ts', import.meta.url), 'utf8');
    const found = [...text.matchAll(/app\.(get|post|patch|delete)\(\s*'([^']+)'/g)].map((m) => `${m[1]!.toUpperCase()} ${m[2]}`);
    expect(found.length).toBeGreaterThan(0);
    expect([...found].sort()).toEqual([...COVERED_ROUTES].sort());
  });
});

describe("B attacks A's ids: 404 and A is unchanged", () => {
  const attacks: { route: string; method: string; path: () => string; body?: unknown | (() => unknown) }[] = [
    { route: 'PATCH /people/:id', method: 'PATCH', path: () => `/people/${a.person.id}`, body: { name: 'Hacked', phone: '+971500000009', active: false } },
    { route: 'DELETE /people/:id', method: 'DELETE', path: () => `/people/${a.person.id}` },
    { route: 'POST /people/:id/ask-consent', method: 'POST', path: () => `/people/${a.person.id}/ask-consent` },
    { route: 'POST /people/:id/link', method: 'POST', path: () => `/people/${a.person.id}/link` },
    { route: 'POST /alert-contacts/:id/link', method: 'POST', path: () => `/alert-contacts/${a.alertContactId}/link` },
    { route: 'DELETE /alert-contacts/:id', method: 'DELETE', path: () => `/alert-contacts/${a.alertContactId}` },
    { route: 'GET /people/:id/medicines', method: 'GET', path: () => `/people/${a.person.id}/medicines` },
    { route: 'POST /people/:id/medicines', method: 'POST', path: () => `/people/${a.person.id}/medicines`, body: { nickname: 'planted' } },
    { route: 'PATCH /medicines/:id', method: 'PATCH', path: () => `/medicines/${a.medicine.id}`, body: { nickname: 'planted', active: false } },
    { route: 'DELETE /medicines/:id', method: 'DELETE', path: () => `/medicines/${a.medicine.id}` },
    { route: 'GET /medicines/:id/schedules', method: 'GET', path: () => `/medicines/${a.medicine.id}/schedules` },
    {
      route: 'POST /medicines/:id/schedules',
      method: 'POST',
      path: () => `/medicines/${a.medicine.id}/schedules`,
      body: { schedule: { kind: 'fixed', times: ['10:00'] } },
    },
    { route: 'PATCH /schedules/:id', method: 'PATCH', path: () => `/schedules/${a.schedule.id}`, body: { active: false } },
    { route: 'GET /doses/:id/events', method: 'GET', path: () => `/doses/${a.dose.id}/events` },
    { route: 'POST /test/call', method: 'POST', path: () => '/test/call', body: () => ({ personId: a.person.id }) },
  ];

  for (const atk of attacks) {
    it(atk.route, async () => {
      const before = snapshot(a.account.id);
      const body = typeof atk.body === 'function' ? (atk.body as () => unknown)() : atk.body;
      const r = await call(atk.method, atk.path(), { body });
      expect(r.status).toBe(404);
      expectNoLeak(await r.text());
      expect(snapshot(a.account.id)).toBe(before);
      expect(telegram.sent).toHaveLength(0);
      expect(caller.calls).toHaveLength(0);
      expect(scheduleChanges).toHaveLength(0);
    });
  }

  it('the same attacks from A on its own ids work (the 404 is about the account, not the route)', async () => {
    expect((await call('GET', `/people/${a.person.id}/medicines`, { token: 'a' })).status).toBe(200);
    expect((await call('GET', `/medicines/${a.medicine.id}/schedules`, { token: 'a' })).status).toBe(200);
    expect((await call('GET', `/doses/${a.dose.id}/events`, { token: 'a' })).status).toBe(200);
  });

  it('A deletes its own medicine and nothing of B changes', async () => {
    const before = snapshot(b.account.id);
    expect((await call('DELETE', `/medicines/${a.medicine.id}`, { token: 'a' })).status).toBe(200);
    expect(await a.acct.getMedicine(a.medicine.id)).toBeNull();
    expect(snapshot(b.account.id)).toBe(before);
  });

  it('every id route of admin.ts is in the attack list', () => {
    const idRoutes = COVERED_ROUTES.filter((r) => r.includes(':id'));
    expect(attacks.map((x) => x.route).sort()).toEqual([...idRoutes, 'POST /test/call'].sort());
  });
});

describe('routes without an account id', () => {
  it('GET /public-config shows nothing of A', async () => {
    const r = await call('GET', '/public-config', { token: null });
    expect(r.status).toBe(200);
    expectNoLeak(await r.text());
  });

  it("GET /me is B's account", async () => {
    const r = await call('GET', '/me');
    expect(r.status).toBe(200);
    const me = (await r.json()) as { email: string; account: { id: string } };
    expect(me.account.id).toBe(b.account.id);
    expectNoLeak(JSON.stringify(me));
  });

  it("B's list routes hold B's rows and none of A's", async () => {
    const paths = [
      '/people',
      '/alert-contacts',
      '/doses?date=2026-12-05',
      '/calendar?month=2026-12',
      `/people/${b.person.id}/medicines`,
      `/medicines/${b.medicine.id}/schedules`,
      `/doses/${b.dose.id}/events`,
      '/usage',
    ];
    for (const p of paths) {
      const r = await call('GET', p);
      expect(r.status, p).toBe(200);
      expectNoLeak(await r.text());
    }
    const people = (await (await call('GET', '/people')).json()) as { id: string }[];
    expect(people.map((x) => x.id)).toEqual([b.person.id]);
    const contacts = (await (await call('GET', '/alert-contacts')).json()) as { id: string }[];
    expect(contacts.map((x) => x.id)).toEqual([b.alertContactId]);
    const doses = (await (await call('GET', '/doses?date=2026-12-05')).json()) as { id: string; medicineNickname: string }[];
    expect(doses.map((x) => x.id)).toEqual([b.dose.id]);
    expect(doses[0]!.medicineNickname).toBe('beta-pill');
    const cal = JSON.stringify(await (await call('GET', '/calendar?month=2026-12')).json());
    expect(cal).toContain('beta-pill');
    expect(cal).not.toContain('alpha-pill');
  });

  it("B's creates land in B and never in A", async () => {
    const before = snapshot(a.account.id);
    const p = await call('POST', '/people', { body: { name: 'New B person', phone: '+971500000003' } });
    expect(p.status).toBe(201);
    const created = (await p.json()) as { id: string };
    expect(repo.people.get(created.id)!.accountId).toBe(b.account.id);
    const c = await call('POST', '/alert-contacts', { body: { name: 'New B helper' } });
    expect(c.status).toBe(201);
    expect(repo.alertContacts.get(((await c.json()) as { id: string }).id)!.accountId).toBe(b.account.id);
    const m = await call('POST', `/people/${b.person.id}/medicines`, { body: { nickname: 'new-b-pill' } });
    expect(m.status).toBe(201);
    const medId = ((await m.json()) as { id: string }).id;
    expect(repo.medicines.get(medId)!.accountId).toBe(b.account.id);
    const s = await call('POST', `/medicines/${medId}/schedules`, { body: { schedule: { kind: 'fixed', times: ['10:00'] } } });
    expect(s.status).toBe(201);
    expect(repo.schedules.get(((await s.json()) as { id: string }).id)!.accountId).toBe(b.account.id);
    expect(snapshot(a.account.id)).toBe(before);
  });

  it('POST /test/telegram sends only to B alert contacts', async () => {
    const before = snapshot(a.account.id);
    const r = await call('POST', '/test/telegram');
    expect(r.status).toBe(200);
    expect(telegram.sent.map((s) => s.chatId)).toEqual([902]);
    expect(snapshot(a.account.id)).toBe(before);
  });

  it("GET /usage counts only B's calls", async () => {
    const reminder = await repo.createReminder({ accountId: a.account.id, personId: a.person.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(reminder.id, { callSeconds: 1200 });
    const r = await call('GET', '/usage');
    expect(await r.json()).toEqual({ callMinutesUsed: 0, callMinutesLimit: 15 });
  });
});

describe('engine and Telegram', () => {
  it("one tick with both accounts due: A's alert goes to A's contact chat, B's to B's", async () => {
    // Run the timer every minute from the due time until both doses are missed.
    for (let m = 0; m <= 90; m++) {
      clock = at(m);
      await runTick(deps);
    }
    expect(a.acct && (await a.acct.getDose(a.dose.id))!.status).toBe('missed');
    expect((await b.acct.getDose(b.dose.id))!.status).toBe('missed');

    const alerts = telegram.sent.filter((s) => s.kind === 'message' && !s.buttons);
    expect(alerts.map((s) => s.chatId).sort()).toEqual([901, 902]);
    expect(alerts.find((s) => s.chatId === 901)!.text).toContain('Person alpha');
    expect(alerts.find((s) => s.chatId === 901)!.text).not.toContain('Person beta');
    expect(alerts.find((s) => s.chatId === 902)!.text).toContain('Person beta');
    expect(alerts.find((s) => s.chatId === 902)!.text).not.toContain('Person alpha');

    // Reminders also stay inside their account: each person's chat only hears its own medicine.
    const reminders = telegram.sent.filter((s) => s.kind === 'message' && s.buttons);
    for (const s of reminders) {
      if (s.chatId === 111) expect(s.text).not.toContain('beta-pill');
      if (s.chatId === 222) expect(s.text).not.toContain('alpha-pill');
      expect([111, 222]).toContain(s.chatId);
    }
  });

  it('the same Telegram chat linked as a person in A and in B: Taken on the reminder of A confirms only the dose of A', async () => {
    setupDeps();
    a = await seedFamily('alpha', 'user-a', 555, 901);
    b = await seedFamily('beta', 'user-b', 555, 902);
    clock = at(0);
    await runTick(deps);
    const reminderOf = (accountId: string) => [...repo.reminders.values()].find((r) => r.accountId === accountId && r.id !== a.reminderId && r.id !== b.reminderId)!;
    const ra = reminderOf(a.account.id);
    const rb = reminderOf(b.account.id);
    expect(ra).toBeDefined();
    expect(rb).toBeDefined();

    const tg = telegramRoutes(deps);
    const res = await tg.request('/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'tg-secret' },
      body: JSON.stringify({
        callback_query: { id: 'cq1', data: takenCallback(ra.id), message: { message_id: ra.telegramMessageId ?? 1, chat: { id: 555 } } },
      }),
    });
    expect(res.status).toBe(200);
    expect((await a.acct.getDose(a.dose.id))!.status).toBe('taken');
    expect((await b.acct.getDose(b.dose.id))!.status).toBe('pending');
  });
});
