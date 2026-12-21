import { describe, expect, it } from 'vitest';
import { sendBlockNotices } from '../src/engine/blockNotice.js';
import { runTick } from '../src/engine/tick.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { DayRule } from '../src/domain/days.js';
import type { Deps } from '../src/types.js';

// Cycle 21 on / 7 off from 2026-11-28: break 12-19 … 12-25, new block 12-26.
const CYCLE: DayRule = { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' };
/** A Dubai local time ("2026-12-25 20:00") as a Date. Dubai is UTC+4. */
const dubai = (local: string) => new Date(`${local.replace(' ', 'T')}:00+04:00`);

function setup() {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  let clock = dubai('2026-12-25 19:00');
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

async function seed(ctx: ReturnType<typeof setup>, opts: { days?: DayRule; nickname?: string; linked?: boolean } = {}) {
  const acct = await ctx.acct;
  const person = await acct.createPerson({ name: 'Demo', phone: '+971500000001', timezone: 'Asia/Dubai' });
  if (opts.linked !== false) await acct.updatePerson(person.id, { telegramChatId: 555 });
  const medicine = await acct.createMedicine({ personId: person.id, nickname: opts.nickname ?? 'D Vitamin' });
  const schedule = await acct.createSchedule({
    medicineId: medicine.id,
    schedule: { kind: 'fixed', times: ['09:00'] },
    ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
    days: opts.days ?? CYCLE,
  });
  return { person, medicine, schedule };
}

const notices = (t: FakeTelegram) => t.sent.filter((s) => s.kind === 'message');

describe('sendBlockNotices', () => {
  it('sends once at 20:00 the evening before a new block, to the person, without buttons', async () => {
    const ctx = setup();
    const { schedule } = await seed(ctx);
    ctx.setNow('2026-12-25 19:59');
    expect(await sendBlockNotices(ctx.deps)).toBe(0);
    ctx.setNow('2026-12-25 20:00');
    expect(await sendBlockNotices(ctx.deps)).toBe(1);
    ctx.setNow('2026-12-25 20:01');
    await sendBlockNotices(ctx.deps);
    ctx.setNow('2026-12-25 21:30');
    await sendBlockNotices(ctx.deps);
    const sent = notices(ctx.telegram);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chatId: 555, text: 'Tomorrow your <b>D Vitamin</b> starts again.', html: true });
    expect(sent[0]!.buttons).toBeUndefined();
    expect((await ctx.repo.getSchedule(schedule.id))!.blockNoticeFor).toBe('2026-12-26');
    expect(ctx.repo.events.filter((e) => e.type === 'block_notice')).toHaveLength(1);
  });

  it('catches up after a restart later that evening, still only once', async () => {
    const ctx = setup();
    await seed(ctx);
    ctx.setNow('2026-12-25 20:30');
    await sendBlockNotices(ctx.deps);
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });

  it('nothing in the middle of a block or on its last day', async () => {
    const ctx = setup();
    await seed(ctx);
    ctx.setNow('2026-12-10 20:00');
    await sendBlockNotices(ctx.deps);
    ctx.setNow('2026-12-18 20:00');
    await sendBlockNotices(ctx.deps);
    ctx.setNow('2026-12-21 20:00'); // middle of the break
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(0);
  });

  it('the very first block: start date tomorrow', async () => {
    const ctx = setup();
    await seed(ctx, { days: { ...CYCLE, startDate: '2026-12-06' } });
    ctx.setNow('2026-12-05 20:00');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });

  it('never for daily or every-N-days schedules', async () => {
    const ctx = setup();
    await seed(ctx, { days: { kind: 'daily' } });
    await seed(ctx, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-06' } });
    for (const t of ['2026-12-05 20:00', '2026-12-06 20:00', '2026-12-25 20:00']) {
      ctx.setNow(t);
      await sendBlockNotices(ctx.deps);
    }
    expect(notices(ctx.telegram)).toHaveLength(0);
  });

  it('not for an unlinked person, a paused medicine or a paused schedule', async () => {
    const ctx = setup();
    await seed(ctx, { linked: false });
    const b = await seed(ctx);
    await (await ctx.acct).updateMedicine(b.medicine.id, { active: false });
    const c = await seed(ctx);
    await ctx.repo.updateSchedule(c.schedule.id, { active: false });
    ctx.setNow('2026-12-25 20:00');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(0);
  });

  it('two cycle medicines starting the same day: two messages, each once', async () => {
    const ctx = setup();
    await seed(ctx, { nickname: 'D Vitamin' });
    await seed(ctx, { nickname: 'iron pill' });
    ctx.setNow('2026-12-25 20:00');
    await sendBlockNotices(ctx.deps);
    ctx.setNow('2026-12-25 20:05');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram).map((m) => m.text).sort()).toEqual([
      'Tomorrow your <b>D Vitamin</b> starts again.',
      'Tomorrow your <b>iron pill</b> starts again.',
    ]);
  });

  it('a Telegram error is logged, not thrown, and retried on the next tick', async () => {
    const ctx = setup();
    await seed(ctx);
    ctx.setNow('2026-12-25 20:00');
    ctx.telegram.failNext = new Error('telegram down');
    await expect(sendBlockNotices(ctx.deps)).resolves.toBe(0);
    ctx.setNow('2026-12-25 20:01');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });

  it('an edit that evening does not send the heads-up again', async () => {
    const ctx = setup();
    const { schedule } = await seed(ctx);
    ctx.setNow('2026-12-25 20:00');
    await sendBlockNotices(ctx.deps);
    // The page saves the same days together with a new time.
    await ctx.repo.updateSchedule(schedule.id, { schedule: { kind: 'fixed', times: ['10:00'] }, days: CYCLE });
    ctx.setNow('2026-12-25 21:01');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });

  it('if saving the date fails, nothing is sent (so it cannot repeat every minute)', async () => {
    const ctx = setup();
    await seed(ctx);
    const real = ctx.repo.updateSchedule.bind(ctx.repo);
    let fail = true;
    ctx.repo.updateSchedule = async (id, patch) => {
      if (fail) {
        fail = false;
        throw new Error('db down');
      }
      return real(id, patch);
    };
    ctx.setNow('2026-12-25 20:00');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(0);
    ctx.setNow('2026-12-25 20:01');
    await sendBlockNotices(ctx.deps);
    ctx.setNow('2026-12-25 20:02');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });

  it('a person who is paused gets no heads-up', async () => {
    const ctx = setup();
    const { person } = await seed(ctx);
    await ctx.repo.updatePerson(person.id, { active: false });
    ctx.setNow('2026-12-25 20:00');
    await sendBlockNotices(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(0);
  });

  it('runs inside the every-minute timer even when no dose is due', async () => {
    const ctx = setup();
    await seed(ctx);
    ctx.setNow('2026-12-25 20:00');
    await runTick(ctx.deps);
    expect(notices(ctx.telegram)).toHaveLength(1);
  });
});
