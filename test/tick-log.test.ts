/**
 * The timer writes one log line for each thing it sends, so the Railway log shows it working.
 * The lines carry medicine nicknames and ids only: no person names, phone numbers or message text.
 */
import { describe, expect, it } from 'vitest';
import { sendBlockEndNotices, sendBlockNotices } from '../src/engine/blockNotice.js';
import { generateDoses } from '../src/engine/generate.js';
import { runTick } from '../src/engine/tick.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { DayRule } from '../src/domain/days.js';
import type { Deps, Logger } from '../src/types.js';

const DUE = new Date('2026-12-05T05:00:00Z'); // 09:00 Dubai
const at = (minutes: number) => new Date(DUE.getTime() + minutes * 60_000);

function setup() {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  const infos: { msg: string; data?: Record<string, unknown> }[] = [];
  const log: Logger = { info: (msg, data) => void infos.push({ msg, data }), warn() {}, error() {} };
  let clock = new Date('2026-12-05T04:00:00Z');
  repo.now = () => clock;
  const deps: Deps = {
    repo,
    telegram,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(),
    log,
    now: () => clock,
  };
  return { repo, telegram, deps, infos, setNow: (d: Date) => (clock = d) };
}
type Ctx = ReturnType<typeof setup>;

async function seed(ctx: Ctx, days?: DayRule) {
  const acct = (await seedAccount(ctx.repo)).repo;
  const person = await acct.createPerson({ name: 'Mum', phone: '+971500000001', timezone: 'Asia/Dubai' });
  await ctx.repo.updatePerson(person.id, { telegramChatId: 111, callConsent: 'yes' });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: 'Revive' });
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times: ['09:00'] },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
    ...(days ? { days } : {}),
  });
  const contact = await acct.createAlertContact({ name: 'Mehmet' });
  await acct.setLinkToken({ kind: 'alert_contact', id: contact.id }, 't999', new Date('2027-01-01'));
  await ctx.repo.consumeLinkToken('t999', 999, new Date('2026-12-01'));
  return { person, medicine, schedule };
}

describe('timer log lines', () => {
  it('one line per reminder, call and missed dose, in order', async () => {
    const ctx = setup();
    await seed(ctx);
    await generateDoses(ctx.deps);
    ctx.infos.length = 0;
    for (let m = 0; m <= 90; m++) {
      ctx.setNow(at(m));
      await runTick(ctx.deps);
    }
    const dose = [...ctx.repo.doses.values()][0]!;
    expect(ctx.infos).toEqual([
      { msg: 'Reminder sent', data: { doseIds: [dose.id], medicines: ['Revive'], attempt: 1 } },
      { msg: 'Reminder sent', data: { doseIds: [dose.id], medicines: ['Revive'], attempt: 2 } },
      { msg: 'Reminder sent', data: { doseIds: [dose.id], medicines: ['Revive'], attempt: 3 } },
      { msg: 'Call started', data: { doseIds: [dose.id], medicines: ['Revive'] } },
      { msg: 'Dose missed', data: { doseIds: [dose.id], medicines: ['Revive'], reason: 'no_answer', alertsSent: 1 } },
    ]);
  });

  it('never logs the person name or phone number', async () => {
    const ctx = setup();
    await seed(ctx);
    await generateDoses(ctx.deps);
    for (let m = 0; m <= 90; m++) {
      ctx.setNow(at(m));
      await runTick(ctx.deps);
    }
    const all = JSON.stringify(ctx.infos);
    expect(all).not.toContain('Mum');
    expect(all).not.toContain('+971');
  });

  it('a failed Telegram send writes no "Reminder sent" line', async () => {
    const ctx = setup();
    await seed(ctx);
    await generateDoses(ctx.deps);
    ctx.infos.length = 0;
    ctx.telegram.failNext = new Error('telegram down');
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(ctx.infos.map((i) => i.msg)).not.toContain('Reminder sent');
  });

  it('block notes write a line when sent', async () => {
    const ctx = setup();
    // 21 on / 7 off from 2026-11-28: last day Fri 12-18, next block Sat 12-26.
    const { schedule } = await seed(ctx, { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' });
    const day = (local: string) => new Date(`${local.replace(' ', 'T')}:00+04:00`);
    await ctx.repo.insertDoses([
      { accountId: schedule.accountId, scheduleId: schedule.id, medicineId: schedule.medicineId, personId: (await ctx.repo.getMedicine(schedule.medicineId))!.personId, dueAt: day('2026-12-18 09:00') },
    ]);
    const dose = (await ctx.repo.listDosesBetween(day('2026-12-18 00:00'), day('2026-12-18 23:59')))[0]!;
    await ctx.repo.updateDose(dose.id, { status: 'taken' });
    ctx.setNow(day('2026-12-18 10:00'));
    await sendBlockEndNotices(ctx.deps);
    ctx.setNow(day('2026-12-25 20:00'));
    await sendBlockNotices(ctx.deps);
    expect(ctx.infos).toEqual([
      { msg: 'Block end note sent', data: { scheduleId: schedule.id, medicine: 'Revive', nextStart: '2026-12-26' } },
      { msg: 'Block start note sent', data: { scheduleId: schedule.id, medicine: 'Revive', date: '2026-12-26' } },
    ]);
  });
});
