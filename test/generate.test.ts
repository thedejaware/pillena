import { describe, expect, it } from 'vitest';
import { generateDoses, regenerateSchedule } from '../src/engine/generate.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Deps, Logger } from '../src/types.js';

function setup(nowIso: string) {
  const repo = new MemoryRepo();
  const warnings: string[] = [];
  const log: Logger = { info() {}, error() {}, warn: (m) => void warnings.push(m) };
  let clock = new Date(nowIso);
  const deps: Deps = {
    repo,
    telegram: new FakeTelegram(),
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(),
    log,
    now: () => clock,
  };
  return { repo, deps, warnings, setNow: (iso: string) => (clock = new Date(iso)) };
}

async function seed(repo: MemoryRepo, times = ['08:00', '20:00'], timezone = 'Asia/Dubai') {
  const acct = (await seedAccount(repo)).repo;
  const person = await acct.createPerson({ name: 'Mum', phone: '+971500000000', timezone });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: 'morning pill' });
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
  });
  return { acct, person, medicine, schedule };
}

describe('generateDoses with day rules', () => {
  const cycle = { kind: 'cycle' as const, onDays: 21, offDays: 7, startDate: '2026-11-28' };

  it('cycle: no doses on break days', async () => {
    // 2026-12-18 08:00 Dubai (last "on" day). 12-19 is the first break day.
    const { repo, deps } = setup('2026-12-18T04:00:00Z');
    const { schedule } = await seed(repo, ['09:00']);
    await repo.updateSchedule(schedule.id, { days: cycle });
    await generateDoses(deps);
    expect([...repo.doses.values()].map((d) => d.dueAt.toISOString())).toEqual(['2026-12-18T05:00:00.000Z']);
  });

  it('cycle: the last break day makes nothing, the new block day does', async () => {
    const { repo, deps } = setup('2026-12-25T04:00:00Z'); // 12-25 08:00 Dubai, last break day
    const { schedule } = await seed(repo, ['09:00']);
    await repo.updateSchedule(schedule.id, { days: cycle });
    await generateDoses(deps);
    expect([...repo.doses.values()].map((d) => d.dueAt.toISOString())).toEqual(['2026-12-26T05:00:00.000Z']);
  });

  it('every 2 days: only the taking day', async () => {
    const { repo, deps } = setup('2026-12-05T04:00:00Z');
    const { schedule } = await seed(repo, ['09:00']);
    await repo.updateSchedule(schedule.id, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' } });
    await generateDoses(deps);
    expect([...repo.doses.values()].map((d) => d.dueAt.toISOString())).toEqual(['2026-12-05T05:00:00.000Z']);
  });

  it('a start date in the future makes no doses before it', async () => {
    const { repo, deps } = setup('2026-12-05T04:00:00Z');
    const { schedule } = await seed(repo, ['09:00']);
    await repo.updateSchedule(schedule.id, { days: { ...cycle, startDate: '2026-12-06' } });
    await generateDoses(deps);
    expect([...repo.doses.values()].map((d) => d.dueAt.toISOString())).toEqual(['2026-12-06T05:00:00.000Z']);
  });

  it('changing the rule rebuilds the untouched future doses', async () => {
    const { repo, deps } = setup('2026-12-05T04:00:00Z');
    const { schedule } = await seed(repo, ['09:00']);
    await generateDoses(deps); // daily: 12-05 and 12-06
    expect(repo.doses.size).toBe(2);
    await repo.updateSchedule(schedule.id, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-06' } });
    await regenerateSchedule(schedule.id, deps);
    expect([...repo.doses.values()].map((d) => d.dueAt.toISOString())).toEqual(['2026-12-06T05:00:00.000Z']);
  });
});

describe('generateDoses', () => {
  it('creates today (not past) and tomorrow in the person timezone', async () => {
    // 2026-12-05 10:00 Dubai = 06:00Z. 08:00 is past, 20:00 today and both tomorrow are future.
    const { repo, deps } = setup('2026-12-05T06:00:00Z');
    await seed(repo);
    const n = await generateDoses(deps);
    expect(n).toBe(3);
    const due = [...repo.doses.values()].map((d) => d.dueAt.toISOString()).sort();
    expect(due).toEqual(['2026-12-05T16:00:00.000Z', '2026-12-06T04:00:00.000Z', '2026-12-06T16:00:00.000Z']);
  });

  it('is idempotent', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    await seed(repo);
    expect(await generateDoses(deps)).toBe(4);
    expect(await generateDoses(deps)).toBe(0);
    expect(repo.doses.size).toBe(4);
  });

  it('uses the local day, not the UTC day', async () => {
    // 2026-12-05 22:00Z = 2026-12-06 02:00 Dubai. "Today" is Dec 6 local.
    const { repo, deps } = setup('2026-12-05T22:00:00Z');
    await seed(repo, ['08:00']);
    await generateDoses(deps);
    const due = [...repo.doses.values()].map((d) => d.dueAt.toISOString()).sort();
    expect(due).toEqual(['2026-12-06T04:00:00.000Z', '2026-12-07T04:00:00.000Z']);
  });

  it('skips inactive schedules, medicines and people', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { person, medicine, schedule, acct } = await seed(repo);
    await repo.updateSchedule(schedule.id, { active: false });
    expect(await generateDoses(deps)).toBe(0);
    await repo.updateSchedule(schedule.id, { active: true });
    await acct.updateMedicine(medicine.id, { active: false });
    expect(await generateDoses(deps)).toBe(0);
    await acct.updateMedicine(medicine.id, { active: true });
    await repo.updatePerson(person.id, { active: false });
    expect(await generateDoses(deps)).toBe(0);
  });

  it('skips an invalid schedule with a warning and still handles the others', async () => {
    const { repo, deps, warnings } = setup('2026-12-05T00:00:00Z');
    const { medicine, acct } = await seed(repo, ['08:00']);
    await acct.createSchedule({
      medicineId: medicine.id,
      schedule: { kind: 'fixed', times: ['25:99'] },
      ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
    });
    expect(await generateDoses(deps)).toBe(2);
    expect(warnings.length).toBe(1);
  });

  it('a medicine deleted while doses are made gets none, and the others still get theirs', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { acct, medicine } = await seed(repo, ['08:00']);
    const other = await seed(repo, ['08:00']);
    const list = repo.listActiveScheduleContexts.bind(repo);
    repo.listActiveScheduleContexts = async () => {
      const contexts = await list();
      await acct.deleteMedicine(medicine.id);
      return contexts;
    };
    expect(await generateDoses(deps)).toBe(2);
    expect([...repo.doses.values()].map((d) => d.medicineId)).toEqual([other.medicine.id, other.medicine.id]);
  });

  it('skips a person with a bad timezone with a warning', async () => {
    const { repo, deps, warnings } = setup('2026-12-05T00:00:00Z');
    await seed(repo, ['08:00'], 'Not/AZone');
    expect(await generateDoses(deps)).toBe(0);
    expect(warnings.length).toBe(1);
  });
});

describe('regenerateSchedule', () => {
  it('replaces untouched future doses after the schedule changed', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { schedule } = await seed(repo, ['08:00']);
    await generateDoses(deps);
    await repo.updateSchedule(schedule.id, { schedule: { kind: 'fixed', times: ['09:00'] } });
    const n = await regenerateSchedule(schedule.id, deps);
    expect(n).toBe(2);
    const due = [...repo.doses.values()].map((d) => d.dueAt.toISOString()).sort();
    expect(due).toEqual(['2026-12-05T05:00:00.000Z', '2026-12-06T05:00:00.000Z']);
  });

  it('keeps doses that already started', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { schedule } = await seed(repo, ['08:00']);
    await generateDoses(deps);
    const first = [...repo.doses.values()].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0]!;
    await repo.updateDose(first.id, { stepIndex: 1 });
    await regenerateSchedule(schedule.id, deps);
    expect(repo.doses.has(first.id)).toBe(true);
  });

  it('only removes, when the schedule is now inactive', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { schedule } = await seed(repo, ['08:00']);
    await generateDoses(deps);
    await repo.updateSchedule(schedule.id, { active: false });
    expect(await regenerateSchedule(schedule.id, deps)).toBe(0);
    expect(repo.doses.size).toBe(0);
  });

  it('returns 0 for an unknown schedule', async () => {
    const { deps } = setup('2026-12-05T00:00:00Z');
    expect(await regenerateSchedule('nope', deps)).toBe(0);
  });

  it('does not generate when the person is inactive', async () => {
    const { repo, deps } = setup('2026-12-05T00:00:00Z');
    const { schedule, person } = await seed(repo, ['08:00']);
    await repo.updatePerson(person.id, { active: false });
    expect(await regenerateSchedule(schedule.id, deps)).toBe(0);
  });
});
