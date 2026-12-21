import { describe, expect, it } from 'vitest';
import { blockEndText } from '../src/domain/messages.js';
import { nextTakingDay } from '../src/domain/days.js';
import { sendBlockEndNotices } from '../src/engine/blockNotice.js';
import { runTick } from '../src/engine/tick.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { DayRule } from '../src/domain/days.js';
import type { Deps } from '../src/types.js';

// Cycle 21 on / 7 off from 2026-11-28: last day of the block Fri 2026-12-18, break to 12-25, next block Sat 12-26.
const CYCLE: DayRule = { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' };
/** A Dubai local time ("2026-12-18 12:00") as a Date. Dubai is UTC+4. */
const dubai = (local: string) => new Date(`${local.replace(' ', 'T')}:00+04:00`);

function setup() {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  let clock = dubai('2026-12-18 08:00');
  const deps: Deps = {
    repo,
    telegram,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(),
    log: silentLog,
    now: () => clock,
  };
  const acct = seedAccount(repo).then((a) => a.repo);
  return { repo, acct, telegram, deps, setNow: (local: string) => (clock = dubai(local)) };
}

type Ctx = ReturnType<typeof setup>;

async function seed(ctx: Ctx, opts: { days?: DayRule; nickname?: string; linked?: boolean; times?: string[]; day?: string } = {}) {
  const acct = await ctx.acct;
  const person = await acct.createPerson({ name: 'Demo', phone: '+971500000001', timezone: 'Asia/Dubai' });
  if (opts.linked !== false) await acct.updatePerson(person.id, { telegramChatId: 555 });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: opts.nickname ?? 'Revive' });
  const times = opts.times ?? ['12:00'];
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
    days: opts.days ?? CYCLE,
  });
  const day = opts.day ?? '2026-12-18';
  await ctx.repo.insertDoses(times.map((t) => ({ accountId: person.accountId, scheduleId: schedule.id, medicineId: medicine.id, personId: person.id, dueAt: dubai(`${day} ${t}`) })));
  const doses = (await ctx.repo.listDosesBetween(dubai(`${day} 00:00`), dubai(`${day} 23:59`))).filter((d) => d.scheduleId === schedule.id);
  return { person, medicine, schedule, doses };
}

const messages = (t: FakeTelegram) => t.sent.filter((s) => s.kind === 'message');
const TEXT = 'Today was the last day of your <b>Revive</b> block. The next block starts on Sat 26/12, after a 7-day break.';

describe('nextTakingDay', () => {
  it('finds the first day of the next block', () => {
    expect(nextTakingDay(CYCLE, '2026-12-18')).toBe('2026-12-26');
    expect(nextTakingDay({ kind: 'cycle', onDays: 2, offDays: 1, startDate: '2026-12-01' }, '2026-12-02')).toBe('2026-12-04');
    expect(nextTakingDay({ kind: 'daily' }, '2026-12-31')).toBe('2027-01-01');
  });
});

describe('blockEndText', () => {
  it('names the medicine in bold, the next start day and the break length', () => {
    expect(blockEndText('Revive', '2026-12-26', 7)).toBe(TEXT);
    expect(blockEndText('a<b', '2027-01-04', 1)).toBe(
      'Today was the last day of your <b>a&lt;b</b> block. The next block starts on Mon 04/01, after a 1-day break.',
    );
  });
});

describe('sendBlockEndNotices', () => {
  it('after the last dose of the block is taken: one separate message, no buttons, sent once', async () => {
    const ctx = setup();
    const { doses } = await seed(ctx);
    ctx.setNow('2026-12-18 12:01');
    expect(await sendBlockEndNotices(ctx.deps)).toBe(0); // still pending
    await ctx.repo.updateDose(doses[0]!.id, { status: 'taken', confirmedVia: 'telegram', confirmedAt: ctx.deps.now() });
    ctx.setNow('2026-12-18 12:02');
    expect(await sendBlockEndNotices(ctx.deps)).toBe(1);
    ctx.setNow('2026-12-18 12:03');
    await sendBlockEndNotices(ctx.deps);
    ctx.setNow('2026-12-18 23:00');
    await sendBlockEndNotices(ctx.deps);
    const sent = messages(ctx.telegram);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chatId: 555, text: TEXT, html: true });
    expect(sent[0]!.buttons).toBeUndefined();
    expect(ctx.repo.events.filter((e) => e.type === 'block_end_notice')).toHaveLength(1);
  });

  it('also after a missed last dose, so she still knows when to restart', async () => {
    const ctx = setup();
    const { doses } = await seed(ctx);
    await ctx.repo.updateDose(doses[0]!.id, { status: 'missed', missedReason: 'no_answer' });
    ctx.setNow('2026-12-18 13:30');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram).map((m) => m.text)).toEqual([TEXT]);
  });

  it('two doses that day: waits until both are done', async () => {
    const ctx = setup();
    const { doses } = await seed(ctx, { times: ['09:00', '21:00'] });
    await ctx.repo.updateDose(doses[0]!.id, { status: 'taken' });
    ctx.setNow('2026-12-18 10:00');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(0);
    await ctx.repo.updateDose(doses[1]!.id, { status: 'taken' });
    ctx.setNow('2026-12-18 21:05');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(1);
  });

  it('nothing on other days of the block, in the break, or for daily / every-N-days / weekday schedules', async () => {
    const ctx = setup();
    const mid = await seed(ctx, { day: '2026-12-17' });
    await ctx.repo.updateDose(mid.doses[0]!.id, { status: 'taken' });
    ctx.setNow('2026-12-17 13:00');
    await sendBlockEndNotices(ctx.deps);
    for (const days of [
      { kind: 'daily' },
      { kind: 'every_n_days', everyDays: 3, startDate: '2026-12-06' },
      { kind: 'weekdays', weekDays: [5] },
    ] as DayRule[]) {
      const s = await seed(ctx, { days });
      for (const d of s.doses) await ctx.repo.updateDose(d.id, { status: 'taken' });
    }
    ctx.setNow('2026-12-18 13:00');
    await sendBlockEndNotices(ctx.deps);
    ctx.setNow('2026-12-20 13:00');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(0);
  });

  it('no doses that day (e.g. added late): nothing', async () => {
    const ctx = setup();
    await seed(ctx, { times: [] });
    ctx.setNow('2026-12-18 13:00');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(0);
  });

  it('not for an unlinked person or a paused schedule', async () => {
    const ctx = setup();
    const a = await seed(ctx, { linked: false });
    const b = await seed(ctx);
    await ctx.repo.updateSchedule(b.schedule.id, { active: false });
    for (const d of [...a.doses, ...b.doses]) await ctx.repo.updateDose(d.id, { status: 'taken' });
    ctx.setNow('2026-12-18 13:00');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(0);
  });

  it('a Telegram error is logged, not thrown, and not repeated every minute', async () => {
    const ctx = setup();
    const { doses } = await seed(ctx);
    await ctx.repo.updateDose(doses[0]!.id, { status: 'taken' });
    ctx.setNow('2026-12-18 13:00');
    ctx.telegram.failNext = new Error('telegram down');
    await expect(sendBlockEndNotices(ctx.deps)).resolves.toBe(0);
    ctx.setNow('2026-12-18 13:01');
    await sendBlockEndNotices(ctx.deps);
    expect(messages(ctx.telegram)).toHaveLength(0);
  });

  it('runs inside the every-minute timer', async () => {
    const ctx = setup();
    const { doses } = await seed(ctx);
    await ctx.repo.updateDose(doses[0]!.id, { status: 'taken' });
    ctx.setNow('2026-12-18 12:30');
    await runTick(ctx.deps);
    expect(messages(ctx.telegram).map((m) => m.text)).toEqual([TEXT]);
  });
});
