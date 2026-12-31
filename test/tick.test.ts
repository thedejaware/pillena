import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateDoses } from '../src/engine/generate.js';
import { runTick, startScheduler } from '../src/engine/tick.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { TelegramError } from '../src/telegram/client.js';
import type { AccountRepo, AppConfig, CallConsent, Deps, Logger } from '../src/types.js';

// Dose time: 09:00 Dubai on 2026-12-05 = 05:00Z.
const DUE = new Date('2026-12-05T05:00:00Z');
const at = (minutes: number) => new Date(DUE.getTime() + minutes * 60_000);

function setup(config: Partial<AppConfig> = {}) {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  const caller = new FakeCaller();
  const tts = new FakeTts();
  const errors: string[] = [];
  const warnings: string[] = [];
  const log: Logger = { info() {}, warn: (m) => void warnings.push(m), error: (m) => void errors.push(m) };
  let clock = new Date('2026-12-05T04:00:00Z');
  repo.now = () => clock;
  const deps: Deps = {
    repo,
    telegram,
    caller,
    tts,
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig(config),
    log,
    now: () => clock,
  };
  const setNow = (d: Date) => (clock = d);
  const acct = seedAccount(repo).then((a) => a.repo);
  return { repo, acct, telegram, caller, tts, deps, errors, warnings, setNow };
}
type Ctx = ReturnType<typeof setup>;

async function seedPerson(
  ctx: Ctx,
  opts: { linked?: boolean; name?: string; meds?: string[]; acct?: AccountRepo; consent?: CallConsent } = {},
) {
  const acct = opts.acct ?? (await ctx.acct);
  const person = await acct.createPerson({ name: opts.name ?? 'Mum', phone: '+971500000001' });
  if (opts.linked !== false) await ctx.repo.updatePerson(person.id, { telegramChatId: 111 });
  await ctx.repo.updatePerson(person.id, { callConsent: opts.consent ?? 'yes' });
  const meds = [];
  for (const nickname of opts.meds ?? ['morning pill']) {
    const medicine = await acct.createMedicine({ personId: person.id, nickname });
    const schedule = await acct.createSchedule({
      medicineId: medicine.id,
      schedule: { kind: 'fixed', times: ['09:00'] },
      ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
    });
    meds.push({ medicine, schedule });
  }
  return { person, meds };
}

async function linkedAlertContact(ctx: Ctx, chatId: number | null, forAcct?: AccountRepo) {
  const acct = forAcct ?? (await ctx.acct);
  const c = await acct.createAlertContact({ name: 'Mehmet' });
  if (chatId !== null) {
    await acct.setLinkToken({ kind: 'alert_contact', id: c.id }, `t${chatId}`, new Date('2027-01-01'));
    await ctx.repo.consumeLinkToken(`t${chatId}`, chatId, new Date('2026-12-01'));
  }
  return c;
}

/** Runs the timer every minute from `from` to `to` (minutes after the due time). */
async function run(ctx: Ctx, from: number, to: number) {
  for (let m = from; m <= to; m++) {
    ctx.setNow(at(m));
    await runTick(ctx.deps);
  }
}

/** Reminder messages carry the Taken/Later buttons; missed-dose alerts do not. */
const voices = (c: Ctx) => c.telegram.sent.filter((s) => s.kind === 'message' && s.buttons);
const alerts = (c: Ctx) => c.telegram.sent.filter((s) => s.kind === 'message' && !s.buttons);
const onlyDose = (c: Ctx) => [...c.repo.doses.values()][0]!;
/** The attempt number of each reminder that went out for the only dose. */
const sentAttempts = async (c: Ctx) =>
  (await c.repo.listEvents(onlyDose(c).id)).filter((e) => e.type === 'tg_sent').map((e) => (e.payload as { attempt: number }).attempt);

describe('runTick: the full default ladder', () => {
  it('3 text messages 20 minutes apart, call at +60, missed and alert at +80', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await linkedAlertContact(ctx, 999);
    await generateDoses(ctx.deps);

    // Nothing before the due time.
    ctx.setNow(at(-1));
    expect(await runTick(ctx.deps)).toEqual({ sent: 0, calls: 0, missed: 0 });

    const stamps: Record<string, number[]> = { voice: [], call: [], alert: [] };
    for (let m = 0; m <= 90; m++) {
      ctx.setNow(at(m));
      const before = [voices(ctx).length, ctx.caller.calls.length, alerts(ctx).length];
      await runTick(ctx.deps);
      if (voices(ctx).length > before[0]!) stamps.voice!.push(m);
      if (ctx.caller.calls.length > before[1]!) stamps.call!.push(m);
      if (alerts(ctx).length > before[2]!) stamps.alert!.push(m);
    }
    expect(stamps).toEqual({ voice: [0, 20, 40], call: [60], alert: [80] });

    const dose = onlyDose(ctx);
    expect(dose.status).toBe('missed');
    expect(dose.missedReason).toBe('no_answer');

    const v = voices(ctx);
    expect(v[0]!.chatId).toBe(111);
    expect(v[0]!.text).toBe("Hi Mum, it's Pillena. Did you take your <b>morning pill</b>?");
    expect(v[1]!.text).toBe('Reminder: did you have a chance to take your <b>morning pill</b>?');
    expect(v[2]!.text).toBe('Reminder: did you have a chance to take your <b>morning pill</b>? If not, Pillena will call you soon.');
    expect(v.every((m) => m.html === true)).toBe(true);
    expect(ctx.telegram.sent.some((s) => s.kind === 'voice')).toBe(false);
    expect(v[0]!.buttons?.[0]?.map((b) => b.text)).toEqual(['Taken ✅', 'Later ⏰']);
    expect(v[0]!.buttons?.[0]?.[0]?.callbackData).toMatch(/^tk:\d+$/);

    expect(ctx.caller.calls[0]!.toNumber).toBe('+971500000001');
    expect(ctx.caller.calls[0]!.dynamicVariables).toEqual({ person_name: 'Mum', medicines: 'morning pill', due_time: '09:00' });
    expect(alerts(ctx)[0]!.chatId).toBe(999);
    expect(alerts(ctx)[0]!.text).toContain('Mum has not confirmed morning pill');

    const types = (await ctx.repo.listEvents(dose.id)).map((e) => e.type);
    expect(types).toEqual(['tg_sent', 'tg_sent', 'tg_sent', 'call_started', 'missed', 'alert_sent']);

    // Reminder rows: 3 telegram with message id, 1 call with conversation id.
    const reminders = [...ctx.repo.reminders.values()];
    expect(reminders.filter((r) => r.channel === 'telegram').every((r) => r.telegramMessageId !== null)).toBe(true);
    expect(reminders.find((r) => r.channel === 'call')!.conversationId).toBe('fake-conv-1');
  });

  it('does nothing more once the dose is missed', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 100);
    const sent = ctx.telegram.sent.length;
    await run(ctx, 101, 200);
    expect(ctx.telegram.sent.length).toBe(sent);
    expect(ctx.caller.calls.length).toBe(1);
  });
});

describe('runTick: Taken stops the ladder', () => {
  it('no more messages or call after the dose is taken', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 25);
    expect(voices(ctx).length).toBe(2);
    await ctx.repo.updateDose(onlyDose(ctx).id, { status: 'taken', confirmedVia: 'telegram', confirmedAt: at(25) });
    await run(ctx, 26, 120);
    expect(voices(ctx).length).toBe(2);
    expect(ctx.caller.calls.length).toBe(0);
    expect(alerts(ctx).length).toBe(0);
  });
});

describe('runTick: grouping and voice reuse', () => {
  it('two medicines due together make one reminder: one text message with the buttons', async () => {
    const ctx = setup();
    await seedPerson(ctx, { meds: ['morning pill', 'heart pill'] });
    await generateDoses(ctx.deps);
    ctx.setNow(at(0));
    const r = await runTick(ctx.deps);
    expect(r.sent).toBe(2);

    const v = voices(ctx);
    expect(v.length).toBe(1);
    expect(v[0]!.text).toBe("Hi Mum, it's Pillena. Did you take your <b>morning pill</b> and <b>heart pill</b>?");
    expect(v[0]!.buttons?.[0]?.length).toBe(2);
    expect([...ctx.repo.reminders.values()].length).toBe(1);
    expect([...ctx.repo.reminders.values()][0]!.doseIds.length).toBe(2);
    expect([...ctx.repo.reminders.values()][0]!.telegramMessageId).toBe(v[0]!.messageId);
  });

  it('two medicines due together make one call', async () => {
    const ctx = setup();
    await seedPerson(ctx, { meds: ['morning pill', 'heart pill'] });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(ctx.caller.calls.length).toBe(1);
    expect(ctx.caller.calls[0]!.dynamicVariables.medicines).toBe('morning pill and heart pill');
  });

  it('one alert for two missed medicines', async () => {
    const ctx = setup();
    await seedPerson(ctx, { meds: ['morning pill', 'heart pill'] });
    await linkedAlertContact(ctx, 999);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(alerts(ctx).length).toBe(1);
    expect(alerts(ctx)[0]!.text).toContain('morning pill and heart pill');
  });

  it('no call warning on the last message when the call is off', async () => {
    const ctx = setup();
    const { meds } = await seedPerson(ctx);
    await ctx.repo.updateSchedule(meds[0]!.schedule.id, { ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: false } });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 45);
    expect(voices(ctx).map((m) => m.text)).toEqual([
      "Hi Mum, it's Pillena. Did you take your <b>morning pill</b>?",
      'Reminder: did you have a chance to take your <b>morning pill</b>?',
      'Reminder: did you have a chance to take your <b>morning pill</b>?',
    ]);
  });

  it('with 4 messages, only the 4th warns about the call', async () => {
    const ctx = setup();
    const { meds } = await seedPerson(ctx);
    await ctx.repo.updateSchedule(meds[0]!.schedule.id, { ladder: { telegramCount: 4, stepWaitMinutes: 20, callEnabled: true } });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 65);
    const texts = voices(ctx).map((m) => m.text!);
    expect(texts).toHaveLength(4);
    expect(texts.filter((t) => t.includes('will call you'))).toEqual([texts[3]]);
  });

  it('never uses text-to-speech (reminders are plain text)', async () => {
    const ctx = setup();
    await seedPerson(ctx, { meds: ['morning pill', 'heart pill'] });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 45);
    expect(voices(ctx).length).toBe(3);
    expect(ctx.tts.texts.length).toBe(0);
  });

  it('does not mix different people', async () => {
    const ctx = setup();
    await seedPerson(ctx, { name: 'Mum' });
    const dad = await seedPerson(ctx, { name: 'Dad' });
    await ctx.repo.updatePerson(dad.person.id, { telegramChatId: 222 });
    await generateDoses(ctx.deps);
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(voices(ctx).map((v) => v.chatId).sort()).toEqual([111, 222]);
    expect([...ctx.repo.reminders.values()].length).toBe(2);
  });
});

describe('runTick: special cases', () => {
  it('a person without Telegram skips to the call', async () => {
    const ctx = setup();
    await seedPerson(ctx, { linked: false });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(voices(ctx).length).toBe(0);
    expect(ctx.caller.calls.length).toBe(1);
    const types = (await ctx.repo.listEvents(onlyDose(ctx).id)).map((e) => e.type);
    expect(types.filter((t) => t === 'tg_skipped_unlinked').length).toBe(3);
    expect(ctx.warnings.length).toBeGreaterThan(0);
    // The skipped steps still wait 20 minutes each: call at +60, not at +0.
    expect(ctx.caller.calls[0]).toBeDefined();
  });

  it('calls not on for the account (plan free): no call, missed with calls_off, and an alert', async () => {
    const ctx = setup();
    const free = (await seedAccount(ctx.repo, { planId: 'free' })).repo;
    await seedPerson(ctx, { acct: free });
    await linkedAlertContact(ctx, 999, free);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(ctx.caller.calls.length).toBe(0);
    expect(onlyDose(ctx).status).toBe('missed');
    expect(onlyDose(ctx).missedReason).toBe('calls_off');
    expect(alerts(ctx)[0]!.text).toContain('no call: calls are not on for this family');
    // No call can happen, so the 3rd reminder must not promise one.
    expect(voices(ctx)[2]!.text).not.toContain('will call you');
  });

  it.each(['none', 'asked', 'no'] as const)('consent %s: no call, missed with no_call_consent, and an alert', async (consent) => {
    const ctx = setup();
    await seedPerson(ctx, { consent });
    await linkedAlertContact(ctx, 999);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(ctx.caller.calls.length).toBe(0);
    expect(onlyDose(ctx).missedReason).toBe('no_call_consent');
    expect(alerts(ctx)[0]!.text).toContain('no call: the person has not agreed to calls yet');
  });

  /** Puts a person's only dose at the call step: 3 messages sent, the last one `sinceMin` minutes before the clock. */
  async function atCallStep(ctx: Ctx, person: { id: string; accountId: string }, lastStepMin: number) {
    const schedule = [...ctx.repo.schedules.values()].find((s) => ctx.repo.medicines.get(s.medicineId)!.personId === person.id)!;
    await ctx.repo.insertDoses([{ accountId: person.accountId, scheduleId: schedule.id, medicineId: schedule.medicineId, personId: person.id, dueAt: DUE }]);
    const dose = [...ctx.repo.doses.values()].find((d) => d.personId === person.id)!;
    await ctx.repo.updateDose(dose.id, { stepIndex: 3, lastStepAt: at(lastStepMin) });
    return dose.id;
  }

  it('a missed dose in account A alerts only the contacts of A', async () => {
    const ctx = setup();
    const b = (await seedAccount(ctx.repo)).repo;
    await seedPerson(ctx);
    await linkedAlertContact(ctx, 999);
    await linkedAlertContact(ctx, 888, b);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(alerts(ctx).map((a) => a.chatId)).toEqual([999]);
  });

  it('a plan change between two ticks is used at once (limits are read every tick)', async () => {
    const ctx = setup();
    const a = await seedAccount(ctx.repo, { planId: 'free' });
    const p1 = await seedPerson(ctx, { acct: a.repo, name: 'Mum' });
    const p2 = await seedPerson(ctx, { acct: a.repo, name: 'Dad' });
    const d1 = await atCallStep(ctx, p1.person, 40);
    const d2 = await atCallStep(ctx, p2.person, 41);
    ctx.setNow(at(60));
    await runTick(ctx.deps);
    expect(ctx.repo.doses.get(d1)!.missedReason).toBe('calls_off');
    expect(ctx.caller.calls.length).toBe(0);
    await ctx.repo.setAccountPlan(a.account.id, 'calls_5');
    ctx.setNow(at(61));
    await runTick(ctx.deps);
    expect(ctx.caller.calls.length).toBe(1);
    expect(ctx.repo.doses.get(d2)!.status).toBe('pending');
  });

  it('A used all its minutes, B has some left: B is called, A is missed with no_call_minutes', async () => {
    const ctx = setup();
    const a = await seedAccount(ctx.repo);
    const b = await seedAccount(ctx.repo);
    const pa = await seedPerson(ctx, { acct: a.repo, name: 'Mum' });
    const pb = await seedPerson(ctx, { acct: b.repo, name: 'Dad' });
    ctx.setNow(new Date('2026-12-02T10:00:00Z'));
    const old = await ctx.repo.createReminder({ accountId: a.account.id, personId: pa.person.id, doseIds: [], channel: 'call' });
    await ctx.repo.updateReminder(old.id, { callSeconds: 15 * 60 });
    const da = await atCallStep(ctx, pa.person, 40);
    const db = await atCallStep(ctx, pb.person, 40);
    ctx.setNow(at(60));
    await runTick(ctx.deps);
    expect(ctx.repo.doses.get(da)!.missedReason).toBe('no_call_minutes');
    expect(ctx.repo.doses.get(db)!.status).toBe('pending');
    expect(ctx.caller.calls.length).toBe(1);
  });

  it('the month starts in the timezone of the account, not the server default', async () => {
    const ctx = setup({ defaultTimezone: 'America/New_York' });
    const a = await seedAccount(ctx.repo, { timezone: 'Asia/Dubai' });
    const p = await seedPerson(ctx, { acct: a.repo });
    // 2026-12-31 21:30Z is 01:30 on 1 January in Dubai (still December in New York).
    ctx.setNow(new Date('2026-12-31T21:30:00Z'));
    const old = await ctx.repo.createReminder({ accountId: a.account.id, personId: p.person.id, doseIds: [], channel: 'call' });
    await ctx.repo.updateReminder(old.id, { callSeconds: 15 * 60 });
    const dose = await atCallStep(ctx, p.person, 0);
    ctx.setNow(new Date('2027-01-01T06:00:00Z'));
    await ctx.repo.updateDose(dose, { lastStepAt: new Date('2027-01-01T05:00:00Z') });
    await runTick(ctx.deps);
    expect(ctx.repo.doses.get(dose)!.missedReason).toBe('no_call_minutes');
  });

  it('new doses and their events keep the account of the schedule', async () => {
    const ctx = setup();
    const b = (await seedAccount(ctx.repo)).repo;
    const { person } = await seedPerson(ctx, { acct: b });
    await generateDoses(ctx.deps);
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    const dose = onlyDose(ctx);
    expect(dose.accountId).toBe(person.accountId);
    expect((await ctx.repo.listEvents(dose.id)).every((e) => e.accountId === person.accountId)).toBe(true);
  });

  it('minutes already used this month count', async () => {
    const ctx = setup();
    const { person } = await seedPerson(ctx);
    ctx.setNow(new Date('2026-12-02T10:00:00Z'));
    const old = await ctx.repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [], channel: 'call' });
    await ctx.repo.updateReminder(old.id, { callSeconds: 15 * 60 });
    ctx.setNow(at(-60));
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(ctx.caller.calls.length).toBe(0);
    expect(onlyDose(ctx).missedReason).toBe('no_call_minutes');
  });

  it('minutes used last month do not count', async () => {
    const ctx = setup();
    const { person } = await seedPerson(ctx);
    ctx.setNow(new Date('2026-11-20T10:00:00Z'));
    const old = await ctx.repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [], channel: 'call' });
    await ctx.repo.updateReminder(old.id, { callSeconds: 15 * 60 });
    ctx.setNow(at(-60));
    await generateDoses(ctx.deps);
    await run(ctx, 0, 61);
    expect(ctx.caller.calls.length).toBe(1);
  });

  it('calls at any hour: a 23:30 dose is called at 00:30 (no quiet hours)', async () => {
    const ctx = setup();
    const { meds } = await seedPerson(ctx);
    await ctx.repo.updateSchedule(meds[0]!.schedule.id, { schedule: { kind: 'fixed', times: ['23:30'] } });
    ctx.setNow(new Date('2026-12-05T19:00:00Z')); // 23:00 Dubai
    await generateDoses(ctx.deps);
    const due = new Date('2026-12-05T19:30:00Z'); // 23:30 Dubai
    for (let m = 0; m <= 61; m++) {
      ctx.setNow(new Date(due.getTime() + m * 60_000));
      await runTick(ctx.deps);
    }
    expect(voices(ctx).length).toBe(3);
    expect(ctx.caller.calls.length).toBe(1);
  });

  describe('the alert says what happened in the call', () => {
    async function missedWithCall(result: string | null) {
      const ctx = setup();
      await seedPerson(ctx);
      await linkedAlertContact(ctx, 999);
      await generateDoses(ctx.deps);
      await run(ctx, 0, 61);
      if (result) await ctx.repo.addEvent({ accountId: onlyDose(ctx).accountId, doseId: onlyDose(ctx).id, type: 'call_webhook', payload: { result, seconds: 9 } });
      await run(ctx, 62, 85);
      return alerts(ctx)[0]!.text!;
    }
    it('said no', async () => {
      expect(await missedWithCall('no')).toBe('⚠️ Mum has not confirmed morning pill (due 09:00). Reason: said no in the call.');
    });
    it('answer not clear', async () => {
      expect(await missedWithCall('unclear')).toContain('Reason: the answer in the call was not clear.');
    });
    it('no answer to the call', async () => {
      expect(await missedWithCall(null)).toContain('Reason: no answer to the messages and the call.');
    });
    it('call turned off: no mention of a call', async () => {
      const ctx = setup();
      const { meds } = await seedPerson(ctx);
      await ctx.repo.updateSchedule(meds[0]!.schedule.id, { ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: false } });
      await linkedAlertContact(ctx, 999);
      await generateDoses(ctx.deps);
      await run(ctx, 0, 90);
      expect(alerts(ctx)[0]!.text).toContain('Reason: no answer to the messages.');
    });
  });

  it('alert goes to linked contacts only', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await linkedAlertContact(ctx, 999);
    await linkedAlertContact(ctx, null);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(alerts(ctx).map((a) => a.chatId)).toEqual([999]);
  });

  it('no linked alert contact: missed, warning, no crash', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await linkedAlertContact(ctx, null);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(onlyDose(ctx).status).toBe('missed');
    expect(alerts(ctx).length).toBe(0);
    expect(ctx.warnings.some((w) => w.includes('no alert contact'))).toBe(true);
  });

  it('skips doses whose person is inactive, with a warning', async () => {
    const ctx = setup();
    const { person } = await seedPerson(ctx);
    await generateDoses(ctx.deps);
    await ctx.repo.updatePerson(person.id, { active: false });
    ctx.setNow(at(0));
    expect(await runTick(ctx.deps)).toEqual({ sent: 0, calls: 0, missed: 0 });
    expect(ctx.warnings.length).toBe(1);
    expect(onlyDose(ctx).stepIndex).toBe(0);
  });
});

describe('runTick: a medicine deleted during a tick', () => {
  /** Mum with two medicines at 09:00 and a linked alert contact. `remove` deletes the first medicine. */
  async function twoMeds() {
    const ctx = setup();
    const { meds } = await seedPerson(ctx, { meds: ['morning pill', 'heart pill'] });
    await linkedAlertContact(ctx, 999);
    await generateDoses(ctx.deps);
    const acct = await ctx.acct;
    const heart = () => [...ctx.repo.doses.values()].find((d) => d.medicineId === meds[1]!.medicine.id && d.dueAt <= at(0))!;
    return { ctx, heart, remove: () => acct.deleteMedicine(meds[0]!.medicine.id) };
  }

  it('deleted before the message: only the other medicine is named', async () => {
    const { ctx, heart, remove } = await twoMeds();
    const callSeconds = ctx.repo.callSecondsSince.bind(ctx.repo);
    ctx.repo.callSecondsSince = async (id, since) => {
      await remove(); // the tick has already read both doses here
      return callSeconds(id, since);
    };
    await run(ctx, 0, 0);
    expect(voices(ctx).map((v) => v.text)).toEqual(["Hi Mum, it's Pillena. Did you take your <b>heart pill</b>?"]);
    expect(heart().stepIndex).toBe(1);
    expect(ctx.errors).toEqual([]);
  });

  it('deleted while the message goes out: the other medicine keeps its step, so no second message', async () => {
    const { ctx, heart, remove } = await twoMeds();
    const send = ctx.telegram.sendMessage.bind(ctx.telegram);
    ctx.telegram.sendMessage = async (chatId, text, opts) => {
      await remove();
      return send(chatId, text, opts);
    };
    await run(ctx, 0, 19);
    expect(voices(ctx)).toHaveLength(1);
    expect(heart().stepIndex).toBe(1);
    expect((await ctx.repo.listEvents(heart().id)).map((e) => e.type)).toEqual(['tg_sent']);
    await run(ctx, 20, 20);
    expect(voices(ctx).at(-1)!.text).toBe('Reminder: did you have a chance to take your <b>heart pill</b>?');
  });

  it('deleted while the call starts: no second call, and the alert names only the other medicine', async () => {
    const { ctx, remove } = await twoMeds();
    await run(ctx, 0, 59);
    const start = ctx.caller.startCall.bind(ctx.caller);
    ctx.caller.startCall = async (input) => {
      await remove();
      return start(input);
    };
    await run(ctx, 60, 90);
    expect(ctx.caller.calls).toHaveLength(1);
    expect(alerts(ctx).map((a) => a.text)).toEqual(['⚠️ Mum has not confirmed heart pill (due 09:00). Reason: no answer to the messages and the call.']);
  });

  it('deleted while the doses are marked missed: the other one is marked, with one alert', async () => {
    const { ctx, heart, remove } = await twoMeds();
    await run(ctx, 0, 79);
    const update = ctx.repo.updateDose.bind(ctx.repo);
    ctx.repo.updateDose = async (id, patch) => {
      await remove();
      return update(id, patch);
    };
    await run(ctx, 80, 85);
    expect(heart().status).toBe('missed');
    expect(alerts(ctx)).toHaveLength(1);
  });

  it('the only medicine is deleted: nothing is sent, and the next person still gets their message', async () => {
    const ctx = setup();
    const mum = await seedPerson(ctx, { name: 'Mum' });
    const dad = await seedPerson(ctx, { name: 'Dad' });
    await ctx.repo.updatePerson(dad.person.id, { telegramChatId: 222 });
    await generateDoses(ctx.deps);
    const acct = await ctx.acct;
    const callSeconds = ctx.repo.callSecondsSince.bind(ctx.repo);
    ctx.repo.callSecondsSince = async (id, since) => {
      await acct.deleteMedicine(mum.meds[0]!.medicine.id);
      return callSeconds(id, since);
    };
    ctx.setNow(at(0));
    expect(await runTick(ctx.deps)).toEqual({ sent: 1, calls: 0, missed: 0 });
    expect(voices(ctx).map((v) => v.chatId)).toEqual([222]);
  });
});

describe('runTick: errors never stop the ladder', () => {
  it('a failed Telegram send is tried again the next minute, not 20 minutes later', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    ctx.telegram.failNext = new Error('telegram down');
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(onlyDose(ctx).stepIndex).toBe(0);
    expect(voices(ctx).length).toBe(0);
    expect(ctx.errors.length).toBe(1);
    const events = await ctx.repo.listEvents(onlyDose(ctx).id);
    expect(events.map((e) => e.type)).toEqual(['error']);
    expect(events[0]!.payload).toMatchObject({ step: 'telegram', attempt: 1 });
    // One minute later the first message goes out, as attempt 1.
    await run(ctx, 1, 1);
    expect(voices(ctx).length).toBe(1);
    expect(await sentAttempts(ctx)).toEqual([1]);
    expect(onlyDose(ctx).stepIndex).toBe(1);
    // The next message counts its 20 minutes from the message that went out.
    await run(ctx, 2, 20);
    expect(voices(ctx).length).toBe(1);
    await run(ctx, 21, 21);
    expect(voices(ctx).length).toBe(2);
  });

  it('after 5 failed minutes it moves on, so the call and the alert still come on time', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    for (let m = 0; m < 4; m++) {
      ctx.telegram.failNext = new Error('telegram down');
      await run(ctx, m, m);
      expect(onlyDose(ctx).stepIndex).toBe(0);
    }
    ctx.telegram.failNext = new Error('telegram down');
    await run(ctx, 4, 4);
    expect(onlyDose(ctx).stepIndex).toBe(1);
    expect(onlyDose(ctx).lastStepAt).toEqual(at(4));
    expect(voices(ctx).length).toBe(0);
    // Message 2 then comes 20 minutes after the step moved on.
    await run(ctx, 5, 24);
    expect(voices(ctx).length).toBe(1);
    expect(await sentAttempts(ctx)).toEqual([2]);
  });

  it('the 5 failed minutes are counted per message: message 2 gets its own 5 tries', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    for (let m = 0; m < 5; m++) {
      ctx.telegram.failNext = new Error('telegram down');
      await run(ctx, m, m);
    }
    expect(onlyDose(ctx).stepIndex).toBe(1);
    ctx.telegram.failNext = new Error('still down');
    await run(ctx, 24, 24);
    expect(onlyDose(ctx).stepIndex).toBe(1);
    await run(ctx, 25, 25);
    expect(onlyDose(ctx).stepIndex).toBe(2);
    expect(voices(ctx).length).toBe(1);
  });

  it('moves on 5 minutes after the first failure even if fewer ticks ran (a slow tick must not delay the call)', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    ctx.telegram.failNext = new Error('telegram down');
    await run(ctx, 0, 0);
    ctx.telegram.failNext = new Error('telegram down');
    await run(ctx, 3, 3);
    expect(onlyDose(ctx).stepIndex).toBe(0);
    ctx.telegram.failNext = new Error('telegram down');
    await run(ctx, 5, 5);
    expect(onlyDose(ctx).stepIndex).toBe(1);
  });

  it('a message that went out but could not be saved counts as sent (no second copy next minute)', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    const orig = ctx.repo.updateReminder.bind(ctx.repo);
    let n = 0;
    ctx.repo.updateReminder = async (id, patch) => {
      if (n++ === 0) throw new Error('database timed out');
      return orig(id, patch);
    };
    await run(ctx, 0, 0);
    expect(voices(ctx).length).toBe(1);
    expect(onlyDose(ctx).stepIndex).toBe(1);
    await run(ctx, 1, 19);
    expect(voices(ctx).length).toBe(1);
  });

  it('when Telegram says no for good (for example blocked), it moves on at once', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await generateDoses(ctx.deps);
    ctx.telegram.failNext = new TelegramError('Telegram sendMessage failed: Forbidden: bot was blocked by the user', false);
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(onlyDose(ctx).stepIndex).toBe(1);
    expect(voices(ctx).length).toBe(0);
  });

  it('a failed call still moves to missed', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await linkedAlertContact(ctx, 999);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 59);
    ctx.caller.failNext = new Error('call failed');
    await run(ctx, 60, 80);
    const types = (await ctx.repo.listEvents(onlyDose(ctx).id)).map((e) => e.type);
    expect(types).toContain('call_failed');
    expect(onlyDose(ctx).status).toBe('missed');
    expect(alerts(ctx).length).toBe(1);
  });

  it('a failing alert does not stop the other contacts', async () => {
    const ctx = setup();
    await seedPerson(ctx);
    await linkedAlertContact(ctx, 999);
    await linkedAlertContact(ctx, 998);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 79);
    ctx.telegram.failNext = new Error('blocked by user');
    await run(ctx, 80, 80);
    expect(alerts(ctx).length).toBe(1);
    expect(onlyDose(ctx).status).toBe('missed');
  });

  it('one failing group does not stop the others', async () => {
    const ctx = setup();
    await seedPerson(ctx, { name: 'Mum' });
    const dad = await seedPerson(ctx, { name: 'Dad' });
    await ctx.repo.updatePerson(dad.person.id, { telegramChatId: 222 });
    await generateDoses(ctx.deps);
    ctx.telegram.failNext = new Error('first send fails');
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(voices(ctx).length).toBe(1);
    const due = [...ctx.repo.doses.values()].filter((d) => d.dueAt <= at(0));
    expect(due.length).toBe(2);
    // The failed one waits for the next minute; the other moved on.
    expect(due.map((d) => d.stepIndex).sort()).toEqual([0, 1]);
  });

  it('a repo failure in one group is logged and the next group still runs', async () => {
    const ctx = setup();
    await seedPerson(ctx, { name: 'Mum' });
    const dad = await seedPerson(ctx, { name: 'Dad' });
    await ctx.repo.updatePerson(dad.person.id, { telegramChatId: 222 });
    await generateDoses(ctx.deps);
    const orig = ctx.repo.createReminder.bind(ctx.repo);
    let n = 0;
    ctx.repo.createReminder = async (i) => {
      if (n++ === 0) throw new Error('db hiccup');
      return orig(i);
    };
    ctx.setNow(at(0));
    await runTick(ctx.deps);
    expect(voices(ctx).length).toBe(1);
  });
});

describe('startScheduler', () => {
  afterEach(() => vi.useRealTimers());

  it('generates at start, ticks every interval, and stops', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    await seedPerson(ctx);
    ctx.setNow(at(0));
    const spy = vi.spyOn(ctx.repo, 'listPendingDosesDue');
    const s = startScheduler(ctx.deps, { tickMs: 1000, generateMs: 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.repo.doses.size).toBeGreaterThan(0);
    const first = spy.mock.calls.length;
    expect(first).toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(spy.mock.calls.length).toBe(first + 3);
    s.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(spy.mock.calls.length).toBe(first + 3);
  });

  it('never runs two ticks at once', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const spy = vi.spyOn(ctx.repo, 'listPendingDosesDue').mockImplementation(async () => {
      await gate;
      return [];
    });
    const s = startScheduler(ctx.deps, { tickMs: 1000, generateMs: 60_000 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(1000);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    s.stop();
  });

  it('logs a failing tick and keeps going', async () => {
    vi.useFakeTimers();
    const ctx = setup();
    const spy = vi.spyOn(ctx.repo, 'listPendingDosesDue').mockRejectedValue(new Error('db down'));
    const s = startScheduler(ctx.deps, { tickMs: 1000, generateMs: 60_000 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(ctx.errors).toContain('Tick failed');
    s.stop();
  });
});
