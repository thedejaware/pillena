import { beforeEach, describe, expect, it } from 'vitest';
import { adminRoutes } from '../src/http/admin.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { BUTTON_SHARE_PHONE, sharePhoneText } from '../src/domain/messages.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { AccountRepo, AppConfig, Deps } from '../src/types.js';

const NOW = new Date('2026-12-04T08:00:00Z'); // 12:00 in Dubai

let repo: MemoryRepo;
let acct: AccountRepo;
let telegram: FakeTelegram;
let caller: FakeCaller;
let tts: FakeTts;
let changed: string[];
let app: ReturnType<typeof adminRoutes>;

async function setup(cfg: Partial<AppConfig> = {}) {
  repo = new MemoryRepo();
  const seeded = await seedAccount(repo, { email: 'admin@example.com' });
  acct = seeded.repo;
  telegram = new FakeTelegram();
  caller = new FakeCaller();
  tts = new FakeTts();
  changed = [];
  const deps: Deps = {
    repo,
    telegram,
    caller,
    tts,
    auth: new FakeAuth({ dev: { userId: seeded.carer.authUserId, email: 'admin@example.com' } }),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ adminEmail: 'admin@example.com', ...cfg }),
    log: silentLog,
    now: () => NOW,
  };
  app = adminRoutes(deps, { onScheduleChanged: async (id) => void changed.push(id) });
}
beforeEach(() => setup());

const call = (method: string, path: string, body?: unknown, token: string | null = 'dev') =>
  app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const json = async (r: Response) => (await r.json()) as any;

async function seed() {
  const person = await acct.createPerson({ name: 'Sara', phone: '+971501234567' });
  const med = await acct.createMedicine({ personId: person.id, nickname: 'morning pill' });
  const sch = await acct.createSchedule({
    medicineId: med.id,
    schedule: { kind: 'fixed', times: ['09:00'] },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
  });
  return { person, med, sch };
}

describe('auth', () => {
  it('public-config needs no token', async () => {
    await setup({ supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' });
    const r = await call('GET', '/public-config', undefined, null);
    expect(await json(r)).toEqual({ devMode: true, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon', botUsername: 'pillena_bot' });
  });
  it('401 without or with a bad token', async () => {
    expect((await call('GET', '/people', undefined, null)).status).toBe(401);
    expect((await call('GET', '/people', undefined, 'nope')).status).toBe(401);
  });
  it('a signed-in login reaches its own account', async () => {
    expect((await call('GET', '/people')).status).toBe(200);
  });
});

describe('people', () => {
  it('creates with the family timezone, lists, patches', async () => {
    await setup({ defaultTimezone: 'Europe/London' });
    for (const a of repo.accounts.values()) a.timezone = 'Europe/Berlin';
    const r = await call('POST', '/people', { name: 'Sara', phone: '+971501234567' });
    expect(r.status).toBe(201);
    const p = await json(r);
    expect(p.timezone).toBe('Europe/Berlin');
    expect((await json(await call('GET', '/people'))).length).toBe(1);
    const u = await json(await call('PATCH', `/people/${p.id}`, { active: false, quietStart: '22:00', quietEnd: '07:00' }));
    expect(u).toMatchObject({ active: false });
    expect(u).not.toHaveProperty('quietStart');
  });
  it('rejects a bad phone with 400 and error', async () => {
    const r = await call('POST', '/people', { name: 'Sara', phone: '0501234567' });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBeTruthy();
  });
  it('404 for unknown person', async () => {
    expect((await call('PATCH', '/people/nope', { name: 'x' })).status).toBe(404);
  });
});

describe('linking', () => {
  it('makes a person link valid for 24 hours', async () => {
    const { person } = await seed();
    const r = await json(await call('POST', `/people/${person.id}/link`));
    const token = r.url.split('?start=')[1];
    expect(r.url).toBe(`https://t.me/pillena_bot?start=${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(r.expiresAt).toBe(new Date(NOW.getTime() + 24 * 3600_000).toISOString());
    const target = await repo.consumeLinkToken(token, 42, NOW);
    expect(target).toMatchObject({ kind: 'person', id: person.id });
  });
  it('works for alert contacts, 404 for unknown', async () => {
    const a = await json(await call('POST', '/alert-contacts', { name: 'Mehmet' }));
    const r = await json(await call('POST', `/alert-contacts/${a.id}/link`));
    expect((await repo.consumeLinkToken(r.url.split('?start=')[1]!, 7, NOW))?.kind).toBe('alert_contact');
    expect((await call('POST', '/alert-contacts/nope/link')).status).toBe(404);
    expect((await call('POST', '/people/nope/link')).status).toBe(404);
  });
  it('deletes alert contacts', async () => {
    const a = await json(await call('POST', '/alert-contacts', { name: 'Mehmet' }));
    expect((await call('DELETE', `/alert-contacts/${a.id}`)).status).toBe(200);
    expect(await json(await call('GET', '/alert-contacts'))).toEqual([]);
  });
});

describe('remove a person', () => {
  it('deletes the person and their medicines, and makes room in the plan', async () => {
    const { person, med } = await seed();
    for (let i = 0; i < 4; i++) await acct.createPerson({ name: `P${i}`, phone: '+971501234560' });
    const add = () => call('POST', '/people', { name: 'New', phone: '+971501234561' });
    expect((await add()).status).toBe(400); // 5 of 5
    expect(await json(await call('DELETE', `/people/${person.id}`))).toEqual({ ok: true });
    expect(await repo.getPerson(person.id)).toBeNull();
    expect(await repo.getMedicine(med.id)).toBeNull();
    expect((await add()).status).toBe(201);
    expect((await call('DELETE', `/people/${person.id}`)).status).toBe(404);
  });
});

describe('delete a medicine', () => {
  it('deletes it with its schedules and makes room for a new one; a second delete is 404', async () => {
    const { person, med, sch } = await seed();
    for (let i = 2; i <= 10; i++) await acct.createMedicine({ personId: person.id, nickname: `pill ${i}` });
    const add = () => call('POST', `/people/${person.id}/medicines`, { nickname: 'new' });
    expect((await add()).status).toBe(400); // 10 of 10
    expect(await json(await call('DELETE', `/medicines/${med.id}`))).toEqual({ ok: true });
    expect(await repo.getMedicine(med.id)).toBeNull();
    expect(await repo.getSchedule(sch.id)).toBeNull();
    expect((await add()).status).toBe(201);
    const again = await call('DELETE', `/medicines/${med.id}`);
    expect(again.status).toBe(404);
    expect((await json(again)).error).toBe('Medicine not found.');
  });
});

describe('call consent routes', () => {
  it('ask-consent: 400 when not linked', async () => {
    const { person } = await seed();
    const r = await call('POST', `/people/${person.id}/ask-consent`);
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('Link Telegram first.');
  });
  it('ask-consent: no answer yet can be asked again after 1 minute', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { telegramChatId: 77 });
    expect(await json(await call('POST', `/people/${person.id}/ask-consent`))).toEqual({ ok: true });
    const again = await call('POST', `/people/${person.id}/ask-consent`);
    expect(again.status).toBe(400);
    expect((await json(again)).error).toBe('Just sent. You can ask again in 1 minute.');
    expect(telegram.sent).toHaveLength(1);
    await repo.updatePerson(person.id, { callConsentAskedAt: new Date(NOW.getTime() - 60_000) });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(200);
    expect(telegram.sent).toHaveLength(2);
  });
  it('ask-consent: after a No the wait is 24 hours', async () => {
    const { person } = await seed();
    await repo.updatePerson(person.id, { telegramChatId: 77, callConsent: 'no', callConsentAskedAt: new Date(NOW.getTime() - 23 * 3600_000) });
    const r = await call('POST', `/people/${person.id}/ask-consent`);
    expect((await json(r)).error).toBe('This person said no. You can ask again tomorrow.');
    await repo.updatePerson(person.id, { callConsentAskedAt: new Date(NOW.getTime() - 25 * 3600_000) });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(200);
  });
  it('ask-consent: said Yes but not confirmed gets only the share button, and the Yes is kept', async () => {
    const { person } = await seed();
    const before = new Date(NOW.getTime() - 120_000);
    await repo.updatePerson(person.id, { telegramChatId: 77, callConsent: 'asked', callConsentAt: before, callConsentAskedAt: before });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(200);
    expect(telegram.sent).toMatchObject([{ chatId: 77, text: sharePhoneText(person.phone), sharePhoneButton: BUTTON_SHARE_PHONE }]);
    expect(await repo.getPerson(person.id)).toMatchObject({ callConsent: 'asked', callConsentAt: before, callConsentAskedAt: NOW });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(400);
  });
  it('ask-consent: at most 5 a day for each person', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { telegramChatId: 77 });
    for (let i = 0; i < 5; i++) await acct.addEvent({ type: 'consent_asked', payload: { personId: 'someone-else' } });
    for (let i = 0; i < 4; i++) await acct.addEvent({ type: 'consent_asked', payload: { personId: person.id } });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(200);
    await repo.updatePerson(person.id, { callConsentAskedAt: new Date(NOW.getTime() - 120_000) });
    const r = await call('POST', `/people/${person.id}/ask-consent`);
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('Asked 5 times today. You can ask again tomorrow.');
  });
  it('ask-consent: refused for a person who already agreed', async () => {
    const { person } = await seed();
    await repo.updatePerson(person.id, { telegramChatId: 77, callConsent: 'yes' });
    expect((await call('POST', `/people/${person.id}/ask-consent`)).status).toBe(400);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('yes');
  });
  it('a patch with the same phone does not write the phone (a slow request cannot bring an old number back)', async () => {
    const { person } = await seed();
    const patches: object[] = [];
    const real = repo.forAccount.bind(repo);
    repo.forAccount = (id) => {
      const r = real(id);
      const update = r.updatePerson.bind(r);
      r.updatePerson = (pid, patch) => {
        patches.push(patch);
        return update(pid, patch);
      };
      return r;
    };
    await call('PATCH', `/people/${person.id}`, { name: 'Sara B', phone: person.phone });
    expect(patches).toEqual([{ name: 'Sara B' }]);
  });
  it('ask-consent: 404 for another account person', async () => {
    const other = await seedAccount(repo);
    const p = await other.repo.createPerson({ name: 'Ayla', phone: '+971500000001' });
    expect((await call('POST', `/people/${p.id}/ask-consent`)).status).toBe(404);
  });
  it('a new phone resets consent and asks again; a patch without a phone keeps consent', async () => {
    const { person } = await seed();
    await repo.updatePerson(person.id, { telegramChatId: 77, callConsent: 'yes', callConsentAt: NOW });
    await call('PATCH', `/people/${person.id}`, { name: 'Sara B' });
    expect((await repo.getPerson(person.id))!.callConsent).toBe('yes');
    expect(telegram.sent).toHaveLength(0);
    await call('PATCH', `/people/${person.id}`, { phone: '+971501234999' });
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('asked');
    expect(after.callConsentAt).toBeNull();
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0]!.text).toContain('+971501234999');
  });
  it('a new phone on a person who is not linked leaves consent at none and sends nothing', async () => {
    const { person } = await seed();
    await call('PATCH', `/people/${person.id}`, { phone: '+971501234999' });
    expect((await repo.getPerson(person.id))!.callConsent).toBe('none');
    expect(telegram.sent).toHaveLength(0);
  });
});

describe('medicines', () => {
  it('creates, lists, renames; a medicine has no note or voice file any more', async () => {
    const { person, med } = await seed();
    const m = await json(await call('POST', `/people/${person.id}/medicines`, { nickname: 'night pill' }));
    expect(m).toMatchObject({ nickname: 'night pill' });
    expect(m).not.toHaveProperty('note');
    expect(m).not.toHaveProperty('voiceFileId');
    expect((await json(await call('GET', `/people/${person.id}/medicines`))).length).toBe(2);
    const u = await json(await call('PATCH', `/medicines/${med.id}`, { nickname: 'vitamin D' }));
    expect(u).toMatchObject({ nickname: 'vitamin D' });
  });
  it('active change calls the hook for each schedule', async () => {
    const { med, sch } = await seed();
    const s2 = await acct.createSchedule({ medicineId: med.id, schedule: { kind: 'fixed', times: ['21:00'] }, ladder: sch.ladder });
    await call('PATCH', `/medicines/${med.id}`, { active: false });
    expect(changed.sort()).toEqual([sch.id, s2.id].sort());
    changed.length = 0;
    await call('PATCH', `/medicines/${med.id}`, { nickname: 'renamed' });
    expect(changed).toEqual([]);
  });
  it('404s', async () => {
    expect((await call('GET', '/people/nope/medicines')).status).toBe(404);
    expect((await call('PATCH', '/medicines/nope', { nickname: 'x' })).status).toBe(404);
  });
});

describe('schedules', () => {
  it('creates with default ladder and calls the hook', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'fixed', times: ['08:00', '20:00'] } });
    expect(r.status).toBe(201);
    const s = await json(r);
    expect(s.ladder).toEqual({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: true });
    expect(changed).toEqual([s.id]);
    expect((await json(await call('GET', `/medicines/${med.id}/schedules`))).length).toBe(2);
  });
  it('returns plain-sentence errors', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'fixed', times: [] },
      ladder: { telegramCount: 2, stepWaitMinutes: 20, callEnabled: true },
    });
    expect(r.status).toBe(400);
    const e = (await json(r)).errors as string[];
    expect(e).toContain('Add at least one time.');
    expect(e.some((x) => x.includes('at least 3'))).toBe(true);
    expect(changed).toEqual([]);
  });
  it('rejects an interval under 1 hour', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'interval', everyHours: 0.001, windowStart: '08:00', windowEnd: '22:00' },
    });
    expect(r.status).toBe(400);
    expect(changed).toEqual([]);
  });
  it('accepts a day rule; without one it is daily', async () => {
    const { med } = await seed();
    const days = { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' };
    const r = await call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'fixed', times: ['09:00'] }, days });
    expect(r.status).toBe(201);
    expect((await json(r)).days).toEqual(days);
    const d = await json(await call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'fixed', times: ['10:00'] } }));
    expect(d.days).toEqual({ kind: 'daily' });
    expect(d.blockNoticeFor).toBeNull();
  });
  it('days of the week: stored sorted without duplicates; none chosen is refused', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'fixed', times: ['09:00'] },
      days: { kind: 'weekdays', weekDays: [5, 1, 3, 1] },
    });
    expect(r.status).toBe(201);
    expect((await json(r)).days).toEqual({ kind: 'weekdays', weekDays: [1, 3, 5] });
    const none = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'fixed', times: ['09:00'] },
      days: { kind: 'weekdays', weekDays: [] },
    });
    expect(none.status).toBe(400);
    expect((await json(none)).errors).toContain('Choose at least one day of the week.');
  });
  it('rejects a bad day rule with a plain sentence', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'fixed', times: ['09:00'] },
      days: { kind: 'every_n_days', everyDays: 1, startDate: '2026-12-05' },
    });
    expect(r.status).toBe(400);
    expect((await json(r)).errors).toContain('"Every N days" must be between 2 and 30.');
    const noDate = await call('POST', `/medicines/${med.id}/schedules`, {
      schedule: { kind: 'fixed', times: ['09:00'] },
      days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '' },
    });
    expect(noDate.status).toBe(400);
    expect(changed).toEqual([]);
  });
  it('changing the day rule calls the hook and keeps the heads-up date (no second heads-up after an edit)', async () => {
    const { sch } = await seed();
    await repo.updateSchedule(sch.id, { blockNoticeFor: '2026-12-26' });
    const r = await call('PATCH', `/schedules/${sch.id}`, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' } });
    expect(r.status).toBe(200);
    const u = await json(r);
    expect(u.days).toEqual({ kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' });
    expect(u.blockNoticeFor).toBe('2026-12-26');
    expect(changed).toEqual([sch.id]);
  });
  it('patches and validates', async () => {
    const { sch } = await seed();
    const ok = await call('PATCH', `/schedules/${sch.id}`, {
      schedule: { kind: 'interval', everyHours: 4, windowStart: '08:00', windowEnd: '20:00' },
      active: false,
    });
    expect(ok.status).toBe(200);
    expect(changed).toEqual([sch.id]);
    const bad = await call('PATCH', `/schedules/${sch.id}`, { ladder: { telegramCount: 1, stepWaitMinutes: 20, callEnabled: false } });
    expect(bad.status).toBe(400);
    expect((await call('PATCH', '/schedules/nope', { active: true })).status).toBe(404);
  });
  it('rejects a malformed body with 400 errors', async () => {
    const { med } = await seed();
    const r = await call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'weird' } });
    expect(r.status).toBe(400);
    expect((await json(r)).errors.length).toBeGreaterThan(0);
  });
});

describe('schedules of a family without calls', () => {
  const TICKED = { telegramCount: 4, stepWaitMinutes: 15, callEnabled: true };
  const fixed = { kind: 'fixed', times: ['10:00'] };

  it('a new schedule is saved without the call, also when the request asks for one', async () => {
    const { med } = await seed();
    await repo.setAccountPlan(acct.accountId, 'free');
    for (const body of [{ schedule: fixed }, { schedule: fixed, ladder: TICKED }]) {
      const r = await call('POST', `/medicines/${med.id}/schedules`, body);
      expect(r.status).toBe(201);
      const row = await json(r);
      expect(row.ladder.callEnabled).toBe(false);
      expect((await acct.getSchedule(row.id))!.ladder.callEnabled).toBe(false);
    }
  });

  it('an edit turns the call off and keeps the rest, also when only the days or the times change', async () => {
    const { sch } = await seed();
    await repo.setAccountPlan(acct.accountId, 'free');
    for (const body of [{ ladder: TICKED }, { schedule: fixed }, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' } }]) {
      await acct.updateSchedule(sch.id, { ladder: TICKED });
      expect((await call('PATCH', `/schedules/${sch.id}`, body)).status).toBe(200);
      expect((await acct.getSchedule(sch.id))!.ladder).toEqual({ ...TICKED, callEnabled: false });
    }
  });

  it('pause and resume change nothing else', async () => {
    const { sch } = await seed();
    await repo.setAccountPlan(acct.accountId, 'free');
    await call('PATCH', `/schedules/${sch.id}`, { active: false });
    await call('PATCH', `/schedules/${sch.id}`, { active: true });
    expect((await acct.getSchedule(sch.id))!.ladder).toEqual(sch.ladder);
  });

  it('a family with calls keeps its own choice', async () => {
    const { sch } = await seed();
    for (const callEnabled of [true, false]) {
      const r = await call('PATCH', `/schedules/${sch.id}`, { ladder: { ...TICKED, callEnabled } });
      expect((await json(r)).ladder.callEnabled).toBe(callEnabled);
    }
  });
});

describe('limits per account', () => {
  it('10 medicines per person, paused ones included; another person has their own 10', async () => {
    const person = await acct.createPerson({ name: 'Sara', phone: '+971501234567' });
    const other = await acct.createPerson({ name: 'Demo', phone: '+971501234568' });
    for (let i = 1; i <= 10; i++) {
      const med = await acct.createMedicine({ personId: person.id, nickname: `pill ${i}` });
      if (i === 1) await acct.updateMedicine(med.id, { active: false });
    }
    const r = await call('POST', `/people/${person.id}/medicines`, { nickname: 'pill 11' });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('You can add at most 10 medicines for one person. Paused ones count too.');
    expect((await acct.listMedicines(person.id)).length).toBe(10);
    expect((await call('POST', `/people/${other.id}/medicines`, { nickname: 'pill 1' })).status).toBe(201);
  });

  it('3 schedules per medicine', async () => {
    const { med } = await seed(); // has 1
    const add = () => call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'fixed', times: ['10:00'] } });
    expect((await add()).status).toBe(201);
    expect((await add()).status).toBe(201);
    const r = await add();
    expect(r.status).toBe(400);
    expect((await json(r)).errors).toEqual(['A medicine can have at most 3 schedules. Paused ones count too.']);
  });

  it('6 fixed times in one schedule, for a new one and for an edit; an older, longer one can still be paused', async () => {
    const { med, sch } = await seed();
    const six = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00'];
    const seven = [...six, '20:00'];
    expect((await call('PATCH', `/schedules/${sch.id}`, { schedule: { kind: 'fixed', times: six } })).status).toBe(200);
    const text = ['A schedule can have at most 6 times a day.'];
    for (const r of [
      await call('PATCH', `/schedules/${sch.id}`, { schedule: { kind: 'fixed', times: seven } }),
      await call('POST', `/medicines/${med.id}/schedules`, { schedule: { kind: 'fixed', times: seven } }),
    ]) {
      expect(r.status).toBe(400);
      expect((await json(r)).errors).toEqual(text);
    }
    await acct.updateSchedule(sch.id, { schedule: { kind: 'fixed', times: seven } });
    expect((await call('PATCH', `/schedules/${sch.id}`, { active: false })).status).toBe(200);
  });

  it('3 alert contacts per account; deleting one makes room', async () => {
    const add = () => call('POST', '/alert-contacts', { name: 'Demo' });
    const first = await json(await add());
    await add();
    expect((await add()).status).toBe(201);
    const r = await add();
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('You can have at most 3 alert contacts.');
    await call('DELETE', `/alert-contacts/${first.id}`);
    expect((await add()).status).toBe(201);
  });
});

describe('doses', () => {
  it('lists doses of a local day with details', async () => {
    const { person, med, sch } = await seed();
    const inDay = new Date('2026-12-04T05:00:00Z'); // 09:00 Dubai
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: inDay }]);
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-05T05:00:00Z') }]);
    const dose = (await repo.listDosesBetween(inDay, new Date(inDay.getTime() + 1)))[0]!;
    await repo.updateDose(dose.id, {
      status: 'taken',
      stepIndex: 2,
      confirmedVia: 'telegram',
      confirmedAt: new Date('2026-12-04T05:04:00Z'),
      late: true,
    });
    const list = await json(await call('GET', '/doses?date=2026-12-04'));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: dose.id,
      personName: 'Sara',
      medicineNickname: 'morning pill',
      localDue: '09:00',
      status: 'taken',
      stepIndex: 2,
      totalSteps: 4,
      confirmedVia: 'telegram',
      late: true,
      missedReason: null,
    });
    expect(list[0].confirmedAt).toBe('2026-12-04T05:04:00.000Z');
    expect(list[0].confirmedLocal).toBe('09:04');
    expect(await json(await call('GET', '/doses'))).toHaveLength(1);
    expect((await call('GET', '/doses?date=bad')).status).toBe(400);
  });
  it('a later date shows planned doses from the schedules (nothing saved)', async () => {
    const { sch } = await seed();
    const list = await json(await call('GET', '/doses?date=2026-12-07'));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      personName: 'Sara',
      medicineNickname: 'morning pill',
      localDue: '09:00',
      dueAt: '2026-12-07T05:00:00.000Z',
      status: 'planned',
      stepIndex: 0,
      totalSteps: 4,
    });
    expect(list[0].id).toBe(`planned:${sch.id}:2026-12-07T05:00:00.000Z`);
    expect(list[0].medicineId).toBe(sch.medicineId);
    expect(await repo.listDosesBetween(new Date('2026-12-07T00:00:00Z'), new Date('2026-12-08T00:00:00Z'))).toEqual([]);
  });
  it('calendar: every day of a month with its doses (real or planned), compact', async () => {
    const { person, med, sch } = await seed();
    const d = await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-04T05:00:00Z') }]);
    expect(d).toBe(1);
    const [dose] = await repo.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z'));
    await repo.updateDose(dose!.id, { status: 'taken' });
    const r = await call('GET', '/calendar?month=2026-12');
    expect(r.status).toBe(200);
    const { days } = await json(r);
    expect(days).toHaveLength(31);
    expect(days[0]).toEqual({ date: '2026-12-01', doses: [] }); // past, no rows
    expect(days[3]).toEqual({ date: '2026-12-04', doses: [{ medicineId: med.id, personId: person.id, personName: 'Sara', medicineNickname: 'morning pill', status: 'taken' }] });
    expect(days[6]).toEqual({ date: '2026-12-07', doses: [{ medicineId: med.id, personId: person.id, personName: 'Sara', medicineNickname: 'morning pill', status: 'planned' }] });
    expect((await json(await call('GET', '/calendar?month=2027-02'))).days).toHaveLength(28);
    expect((await call('GET', '/calendar?month=2026-13')).status).toBe(400);
    expect((await call('GET', '/calendar')).status).toBe(400);
  });
  it('a real dose is shown instead of its planned twin', async () => {
    const { person, med, sch } = await seed();
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-05T05:00:00Z') }]);
    const list = await json(await call('GET', '/doses?date=2026-12-05'));
    expect(list.map((d: { status: string }) => d.status)).toEqual(['pending']);
  });
  it('planned doses follow the day rule, skip times already past, and skip paused people', async () => {
    const { person, sch } = await seed();
    await repo.updateSchedule(sch.id, { schedule: { kind: 'fixed', times: ['09:00', '15:00'] }, days: { kind: 'weekdays', weekDays: [1, 3, 5] } });
    expect(await json(await call('GET', '/doses?date=2026-12-08'))).toEqual([]); // Tuesday
    expect((await json(await call('GET', '/doses?date=2026-12-07'))).map((d: { localDue: string }) => d.localDue)).toEqual(['09:00', '15:00']);
    // Today (Friday 04/12) at 12:00 Dubai: only 15:00 is still ahead.
    expect((await json(await call('GET', '/doses?date=2026-12-04'))).map((d: { localDue: string }) => d.localDue)).toEqual(['15:00']);
    await repo.updatePerson(person.id, { active: false });
    expect(await json(await call('GET', '/doses?date=2026-12-07'))).toEqual([]);
  });
  it('planned and real doses come back in time order', async () => {
    const { person, med, sch } = await seed();
    await repo.updateSchedule(sch.id, { schedule: { kind: 'fixed', times: ['09:00', '15:00'] } });
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-05T11:00:00Z') }]);
    const list = await json(await call('GET', '/doses?date=2026-12-05'));
    expect(list.map((d: { localDue: string; status: string }) => `${d.localDue} ${d.status}`)).toEqual(['09:00 planned', '15:00 pending']);
  });
  it('a saved dose of a paused medicine keeps its names and steps; the paused medicine makes no planned doses', async () => {
    const { person, med, sch } = await seed();
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-05T11:00:00Z') }]);
    await acct.updateMedicine(med.id, { active: false });
    const list = await json(await call('GET', '/doses?date=2026-12-05'));
    expect(list).toHaveLength(1); // no planned 09:00
    expect(list[0]).toMatchObject({ personName: 'Sara', medicineNickname: 'morning pill', localDue: '15:00', status: 'pending', totalSteps: 4 });
  });
  it('the day and the month never look up people, medicines or schedules one by one', async () => {
    const { person, med, sch } = await seed();
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-05T05:00:00Z') }]);
    const lookups: string[] = [];
    const real = repo.forAccount.bind(repo);
    repo.forAccount = (id) => {
      const r = real(id);
      for (const name of ['getPerson', 'getMedicine', 'getSchedule'] as const) {
        r[name] = async () => {
          lookups.push(name);
          return null;
        };
      }
      return r;
    };
    expect((await call('GET', '/doses?date=2026-12-05')).status).toBe(200);
    expect((await call('GET', '/calendar?month=2026-12')).status).toBe(200);
    expect(lookups).toEqual([]);
  });
  it('says for each dose if there was a phone call', async () => {
    const { person, med, sch } = await seed();
    const row = { accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id };
    await repo.insertDoses([{ ...row, dueAt: new Date('2026-12-04T05:00:00Z') }, { ...row, dueAt: new Date('2026-12-04T06:00:00Z') }]);
    const [first, second] = await repo.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z'));
    repo.now = () => new Date('2026-12-04T07:00:00Z');
    await acct.addEvent({ doseId: first!.id, type: 'call_started' });
    await acct.addEvent({ doseId: second!.id, type: 'call_failed' });
    const list = await json(await call('GET', '/doses?date=2026-12-04'));
    expect(list.map((d: { called: boolean }) => d.called)).toEqual([true, false]);
  });
  it('lists events of a dose', async () => {
    const { person, med, sch } = await seed();
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sch.id, medicineId: med.id, personId: person.id, dueAt: NOW }]);
    const dose = (await repo.listDosesBetween(NOW, new Date(NOW.getTime() + 1)))[0]!;
    await repo.addEvent({ accountId: person.accountId, doseId: dose.id, type: 'tg_sent', payload: { n: 1 } });
    const ev = await json(await call('GET', `/doses/${dose.id}/events`));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'tg_sent', payload: { n: 1 } });
  });
});

describe('usage', () => {
  it('sums call seconds since the start of the month in the default timezone', async () => {
    const { person } = await seed();
    repo.now = () => new Date('2026-12-02T10:00:00Z');
    const r1 = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(r1.id, { callSeconds: 270 });
    repo.now = () => new Date('2026-11-20T10:00:00Z');
    const r2 = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(r2.id, { callSeconds: 600 });
    expect(await json(await call('GET', '/usage'))).toEqual({ callMinutesUsed: 4.5, callMinutesLimit: 15 });
  });
});

describe('tests and voice preview', () => {
  it('sends a Telegram test to linked alert contacts only', async () => {
    const a = await acct.createAlertContact({ name: 'A' });
    await acct.createAlertContact({ name: 'B' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a.id }, 'tok', new Date(NOW.getTime() + 1000));
    await repo.consumeLinkToken('tok', 99, NOW);
    const r = await json(await call('POST', '/test/telegram'));
    expect(r).toEqual({ sent: 1 });
    expect(telegram.sent).toEqual([expect.objectContaining({ kind: 'message', chatId: 99, text: 'Pillena test ✅ Telegram works.' })]);
  });
  it('Telegram test: the 6th press in one local day is refused, per account', async () => {
    const a = await acct.createAlertContact({ name: 'A' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a.id }, 'tok', new Date(NOW.getTime() + 1000));
    await repo.consumeLinkToken('tok', 99, NOW);
    // Yesterday in Dubai (23:59) and another account's presses do not count.
    const other = await seedAccount(repo);
    repo.now = () => new Date('2026-12-03T19:59:00Z');
    for (let i = 0; i < 5; i++) await acct.addEvent({ type: 'test_telegram' });
    repo.now = () => NOW;
    for (let i = 0; i < 5; i++) await other.repo.addEvent({ type: 'test_telegram' });

    for (let i = 0; i < 5; i++) expect((await call('POST', '/test/telegram')).status).toBe(200);
    const r = await call('POST', '/test/telegram');
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('Only 5 test messages a day.');
    expect(telegram.sent).toHaveLength(5);
  });
  it('starts a test call to the person own phone and logs a test_call event', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { callConsent: 'yes' });
    const r = await json(await call('POST', '/test/call', { personId: person.id }));
    expect(r.conversationId).toBe('fake-conv-1');
    expect(caller.calls[0]).toMatchObject({
      toNumber: '+971501234567',
      dynamicVariables: { person_name: 'Sara', medicines: 'test pill', due_time: 'now' },
    });
    expect(await acct.countEventsSince('test_call', new Date(0))).toBe(1);
  });
  it('test call: another account person is 404', async () => {
    const other = await seedAccount(repo);
    const p = await other.repo.createPerson({ name: 'Ayla', phone: '+971500000001' });
    await repo.updatePerson(p.id, { callConsent: 'yes' });
    expect((await call('POST', '/test/call', { personId: p.id })).status).toBe(404);
    expect(caller.calls).toHaveLength(0);
  });
  it('test call: a free plan is refused first', async () => {
    const { person } = await seed();
    await repo.setAccountPlan(acct.accountId, 'free');
    const r = await call('POST', '/test/call', { personId: person.id });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('Calls are not on for this family.');
  });
  it('test call: no consent is refused', async () => {
    const { person } = await seed();
    const r = await call('POST', '/test/call', { personId: person.id });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('This person has not agreed to calls yet.');
  });
  it('test call: no minutes left is refused', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { callConsent: 'yes' });
    const rem = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(rem.id, { callSeconds: 900 });
    const r = await call('POST', '/test/call', { personId: person.id });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('No call minutes left this month.');
  });
  it('test call: the 4th call in one local day is refused', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { callConsent: 'yes' });
    for (let i = 0; i < 3; i++) expect((await call('POST', '/test/call', { personId: person.id })).status).toBe(200);
    const r = await call('POST', '/test/call', { personId: person.id });
    expect(r.status).toBe(400);
    expect((await json(r)).error).toBe('Only 3 test calls a day.');
    expect(caller.calls).toHaveLength(3);
  });
  it('returns a clear error when the call fails', async () => {
    repo.now = () => NOW;
    const { person } = await seed();
    await repo.updatePerson(person.id, { callConsent: 'yes' });
    caller.failNext = new Error('boom');
    const r = await call('POST', '/test/call', { personId: person.id });
    expect(r.status).toBe(502);
    expect((await json(r)).error).toContain('boom');
  });
  it('has no voice-note preview any more (reminders are text)', async () => {
    const { med } = await seed();
    expect((await call('POST', `/medicines/${med.id}/voice-preview`)).status).toBe(404);
  });
});

describe('person changes update future doses', () => {
  beforeEach(() => setup());

  it('pausing a person regenerates all their schedules', async () => {
    const { person, sch } = await seed();
    const r = await call('PATCH', `/people/${person.id}`, { active: false });
    expect(r.status).toBe(200);
    expect(changed).toContain(sch.id);
  });

  it('changing the timezone regenerates all their schedules', async () => {
    const { person, sch } = await seed();
    await call('PATCH', `/people/${person.id}`, { timezone: 'Europe/Istanbul' });
    expect(changed).toContain(sch.id);
  });

  it('renaming a person does not regenerate', async () => {
    const { person } = await seed();
    await call('PATCH', `/people/${person.id}`, { name: 'Sara A.' });
    expect(changed).toEqual([]);
  });
});
