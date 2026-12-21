import { beforeEach, describe, expect, it } from 'vitest';
import { confirmDoses } from '../src/confirm.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeCaller, FakeTelegram, FakeTts, FakeAuth, FakeAuthAdmin,seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { DEFAULT_LADDER } from '../src/domain/ladder.js';
import type { AccountRepo, Deps, Dose, Person } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const DUE = new Date('2026-12-04T08:00:00Z'); // 12:00 in Dubai

let repo: MemoryRepo;
let acct: AccountRepo;
let tg: FakeTelegram;
let deps: Deps;
let person: Person;
let doses: Dose[];

beforeEach(async () => {
  repo = new MemoryRepo();
  tg = new FakeTelegram();
  deps = {
    repo,
    telegram: tg,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(),
    log: silentLog,
    now: () => NOW,
  };
  acct = (await seedAccount(repo)).repo;
  person = await acct.createPerson({ name: 'Ayla', phone: '+971500000000', timezone: 'Asia/Dubai' });
  const m1 = await acct.createMedicine({ personId: person.id, nickname: 'morning pill' });
  const m2 = await acct.createMedicine({ personId: person.id, nickname: 'vitamin' });
  const s1 = await acct.createSchedule({ medicineId: m1.id, schedule: { kind: 'fixed', times: ['12:00'] }, ladder: DEFAULT_LADDER });
  const s2 = await acct.createSchedule({ medicineId: m2.id, schedule: { kind: 'fixed', times: ['12:00'] }, ladder: DEFAULT_LADDER });
  await repo.insertDoses([
    { accountId: person.accountId, scheduleId: s1.id, medicineId: m1.id, personId: person.id, dueAt: DUE },
    { accountId: person.accountId, scheduleId: s2.id, medicineId: m2.id, personId: person.id, dueAt: DUE },
  ]);
  doses = await repo.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z'));
});

describe('confirmDoses', () => {
  it('marks pending doses taken with channel and time, no alert', async () => {
    const r = await confirmDoses(doses.map((d) => d.id), 'telegram', deps);
    expect(r.confirmed).toHaveLength(2);
    expect(r.late).toHaveLength(0);
    const after = await repo.getDoses(doses.map((d) => d.id));
    for (const d of after) {
      expect(d.status).toBe('taken');
      expect(d.confirmedVia).toBe('telegram');
      expect(d.confirmedAt).toEqual(NOW);
      expect(d.late).toBe(false);
    }
    expect(tg.sent).toHaveLength(0);
  });

  it('is idempotent: a second call changes nothing and returns nothing', async () => {
    await confirmDoses(doses.map((d) => d.id), 'telegram', deps);
    const r = await confirmDoses(doses.map((d) => d.id), 'call', deps);
    expect(r).toEqual({ confirmed: [], late: [] });
    const after = await repo.getDoses(doses.map((d) => d.id));
    expect(after.every((d) => d.confirmedVia === 'telegram')).toBe(true);
  });

  it('missed dose becomes taken + late and alerts every linked contact once per person', async () => {
    const a1 = await acct.createAlertContact({ name: 'Mehmet' });
    const a2 = await acct.createAlertContact({ name: 'Sara' });
    const a3 = await acct.createAlertContact({ name: 'Unlinked' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a1.id }, 't1', new Date('2027-01-01'));
    await repo.consumeLinkToken('t1', 111, NOW);
    await acct.setLinkToken({ kind: 'alert_contact', id: a2.id }, 't2', new Date('2027-01-01'));
    await repo.consumeLinkToken('t2', 222, NOW);
    void a3;
    for (const d of doses) await repo.updateDose(d.id, { status: 'missed', missedReason: 'no_answer' });

    const r = await confirmDoses(doses.map((d) => d.id), 'call', deps);
    expect(r.late).toHaveLength(2);
    const after = await repo.getDoses(doses.map((d) => d.id));
    expect(after.every((d) => d.status === 'taken' && d.late && d.confirmedVia === 'call')).toBe(true);

    const messages = tg.sent.filter((s) => s.kind === 'message');
    expect(messages.map((m) => m.chatId).sort()).toEqual([111, 222]);
    expect(messages[0]!.text).toBe('✅ Good news: Ayla took morning pill and vitamin after all (due 12:00, confirmed at 14:00).');
  });

  it('the "took it after all" alert goes only to the contacts of the dose account', async () => {
    const other = (await seedAccount(repo)).repo;
    const a1 = await acct.createAlertContact({ name: 'Mine' });
    const b1 = await other.createAlertContact({ name: 'Other' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a1.id }, 't1', new Date('2027-01-01'));
    await repo.consumeLinkToken('t1', 111, NOW);
    await other.setLinkToken({ kind: 'alert_contact', id: b1.id }, 't2', new Date('2027-01-01'));
    await repo.consumeLinkToken('t2', 222, NOW);
    for (const d of doses) await repo.updateDose(d.id, { status: 'missed', missedReason: 'no_answer' });
    await confirmDoses(doses.map((d) => d.id), 'telegram', deps);
    expect(tg.sent.filter((s) => s.kind === 'message').map((m) => m.chatId)).toEqual([111]);
  });

  it('a failing alert does not break confirmation', async () => {
    const a1 = await acct.createAlertContact({ name: 'Mehmet' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a1.id }, 't1', new Date('2027-01-01'));
    await repo.consumeLinkToken('t1', 111, NOW);
    await repo.updateDose(doses[0]!.id, { status: 'missed' });
    tg.failNext = new Error('telegram down');
    const r = await confirmDoses([doses[0]!.id], 'telegram', deps);
    expect(r.confirmed).toHaveLength(1);
    expect((await repo.getDoses([doses[0]!.id]))[0]!.status).toBe('taken');
  });

  it('ignores unknown ids', async () => {
    expect(await confirmDoses(['nope'], 'telegram', deps)).toEqual({ confirmed: [], late: [] });
  });
});
