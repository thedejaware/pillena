import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { notifyNewAccount } from '../src/accounts/notify.js';
import { takenCallback } from '../src/domain/messages.js';
import type { DayRule } from '../src/domain/days.js';
import { generateDoses } from '../src/engine/generate.js';
import { runTick, startScheduler } from '../src/engine/tick.js';
import { FakeAuth, FakeAuthAdmin, FakeCaller, FakeTelegram, FakeTts, FakeWhatsApp, seedAccount, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { WINDOW_CLOSED, WhatsAppError } from '../src/whatsapp/client.js';
import { whatsappRoutes } from '../src/whatsapp/webhook.js';
import type { AccountRepo, Deps, Dose } from '../src/types.js';

// Dose time: 09:00 Dubai on 2026-12-05 = 05:00Z.
const DUE = new Date('2026-12-05T05:00:00Z');
const at = (minutes: number) => new Date(DUE.getTime() + minutes * 60_000);
const DAY = 24 * 60;
const WA = { number: '15550100000', phoneNumberId: 'our-number', appSecret: 'app-secret', verifyToken: 'verify-word-123456' };
const MUM = 'AE.1001';
const ME = 'AE.3003';

function setup() {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  const whatsapp = new FakeWhatsApp();
  const caller = new FakeCaller();
  const logs: string[] = [];
  const keep = (m: string, d?: unknown) => void logs.push(`${m} ${JSON.stringify(d ?? {})}`);
  let clock = at(-60);
  repo.now = () => clock;
  const deps: Deps = {
    repo,
    telegram,
    whatsapp,
    caller,
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ whatsapp: WA }),
    log: { info: keep, warn: keep, error: keep },
    now: () => clock,
  };
  const ctx = { repo, telegram, whatsapp, caller, logs, deps, setNow: (d: Date) => void (clock = d) };
  return { ...ctx, acct: seedAccount(repo).then((a) => a.repo) };
}
type Ctx = ReturnType<typeof setup>;

/** A person on WhatsApp who last wrote `lastMin` minutes after the due time (null: never). Calls are on for the family. */
async function onWhatsApp(ctx: Ctx, opts: { lastMin?: number | null; acct?: AccountRepo; userId?: string; name?: string; days?: DayRule; meds?: string[] } = {}) {
  const acct = opts.acct ?? (await ctx.acct);
  const person = await acct.createPerson({ name: opts.name ?? 'Mum', phone: '+971500000001' });
  const last = opts.lastMin === undefined ? -60 : opts.lastMin;
  await acct.updatePerson(person.id, { whatsappUserId: opts.userId ?? MUM, whatsappLastMessageAt: last === null ? null : at(last) });
  for (const nickname of opts.meds ?? ['morning pill']) {
    const medicine = await acct.createMedicine({ personId: person.id, nickname });
    await acct.createSchedule({
      medicineId: medicine.id,
      schedule: { kind: 'fixed', times: ['09:00'] },
      ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
      days: opts.days,
    });
  }
  return person;
}
/** An alert contact: a WhatsApp user id, or a Telegram chat. */
async function contact(ctx: Ctx, where: string | number, acct?: AccountRepo, lastMin: number | null = -60) {
  const c = await (acct ?? (await ctx.acct)).createAlertContact({ name: 'Me' });
  const row = ctx.repo.alertContacts.get(c.id)!;
  if (typeof where === 'number') row.telegramChatId = where;
  else Object.assign(row, { whatsappUserId: where, whatsappLastMessageAt: lastMin === null ? null : at(lastMin) });
  return c;
}
async function run(ctx: Ctx, from: number, to: number) {
  for (let m = from; m <= to; m++) {
    ctx.setNow(at(m));
    await runTick(ctx.deps);
  }
}
async function post(ctx: Ctx, value: object) {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: WA.phoneNumberId }, ...value } }] }] });
  const signature = `sha256=${createHmac('sha256', WA.appSecret).update(raw).digest('hex')}`;
  return whatsappRoutes(ctx.deps).request('/whatsapp/webhook', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body: raw });
}
let n = 0;
/** WhatsApp reports that a message it had taken was not delivered. */
const notDelivered = (ctx: Ctx, s: { userId: string; ref?: string } | undefined, code: number, id = `wamid.out-${++n}`) =>
  post(ctx, { statuses: [{ id, status: 'failed', recipient_user_id: s!.userId, biz_opaque_callback_data: s!.ref, errors: [{ code, title: 'x' }] }] });
const tapTaken = (ctx: Ctx, userId: string, reminderId: number) =>
  post(ctx, {
    messages: [{ id: `wamid.in-${++n}`, from_user_id: userId, timestamp: String(ctx.deps.now().getTime() / 1000), type: 'button', button: { payload: takenCallback(reminderId) } }],
  });

const to = (ctx: Ctx, userId: string) => ctx.whatsapp.sent.filter((s) => s.userId === userId);
const shape = (s: { message: { kind: string } & Record<string, unknown> }) => (s.message.kind === 'template' ? `template ${s.message.name}` : `${s.message.kind} ${s.message.body}`);
const firstDose = (ctx: Ctx): Dose => [...ctx.repo.doses.values()].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())[0]!;
const types = async (ctx: Ctx) => (await ctx.repo.listEvents(firstDose(ctx).id)).map((e) => e.type);

const FIRST = "buttons Hi Mum, it's Pillena. Did you take your morning pill? Please tap a button.";
const AGAIN = 'buttons Reminder from Pillena: did you have a chance to take your morning pill? Please tap a button.';
const MISSED = (why: string) => `text Missed dose alert from Pillena: Mum has not confirmed morning pill (due 09:00). Reason: ${why}. Please check on them.`;
const NO_CONSENT = 'no answer to the messages; no call: the person has not agreed to calls yet';

describe('a person on WhatsApp: the reminders', () => {
  it('3 messages 20 minutes apart, then the missed alert; no call and no Telegram message, also when the family has calls', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await contact(ctx, ME);
    await generateDoses(ctx.deps);
    const stamps: [number, string, string][] = [];
    for (let m = -1; m <= 120; m++) {
      const before = ctx.whatsapp.sent.length;
      await run(ctx, m, m);
      for (const s of ctx.whatsapp.sent.slice(before)) stamps.push([m, s.userId, shape(s)]);
    }
    expect(stamps).toEqual([
      [0, MUM, FIRST],
      [20, MUM, AGAIN],
      [40, MUM, AGAIN],
      [60, ME, MISSED(NO_CONSENT)],
    ]);
    expect(ctx.caller.calls).toEqual([]);
    expect(ctx.telegram.sent).toEqual([]);
    expect(firstDose(ctx)).toMatchObject({ status: 'missed', missedReason: 'no_call_consent' });
    expect(await types(ctx)).toEqual(['wa_sent', 'wa_sent', 'wa_sent', 'missed', 'alert_sent']);
  });

  it('the buttons carry the id of a reminder that belongs to this WhatsApp user; two medicines are one message', async () => {
    const ctx = setup();
    await onWhatsApp(ctx, { meds: ['morning pill', 'heart pill'] });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 0);
    expect(ctx.whatsapp.sent).toHaveLength(1);
    const [r] = [...ctx.repo.reminders.values()];
    expect(r).toMatchObject({ channel: 'whatsapp', whatsappUserId: MUM, telegramChatId: null });
    expect(r!.doseIds).toHaveLength(2);
    expect(ctx.whatsapp.sent[0]!.message).toMatchObject({ kind: 'buttons', buttons: [{ id: `tk:${r!.id}` }, { id: `lt:${r!.id}` }] });
  });

  it('a reminder carries the saved phone number of the person, as a normal message and as a template; an alert has none', async () => {
    for (const lastMin of [-60, null]) {
      const ctx = setup();
      await onWhatsApp(ctx, { lastMin });
      await contact(ctx, ME);
      await generateDoses(ctx.deps);
      await run(ctx, 0, 60);
      expect(to(ctx, MUM).map((s) => s.phone)).toEqual(['+971500000001', '+971500000001', '+971500000001']);
      expect(to(ctx, ME).map((s) => s.phone)).toEqual([undefined]);
    }
  });

  it('Taken stops the reminders and opens the 24 hours again', async () => {
    const ctx = setup();
    await onWhatsApp(ctx, { lastMin: null });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 5);
    expect(ctx.whatsapp.sent.map(shape)).toEqual(['template pillena_reminder_first']);
    await tapTaken(ctx, MUM, 1);
    await run(ctx, 6, 120);
    expect(ctx.whatsapp.sent.map(shape)).toEqual(['template pillena_reminder_first', 'text Thanks! ✅ Taken at 09:05: morning pill.']);
  });
});

describe('the 24-hour rule', () => {
  it.each([
    [0 - DAY + 5, 'buttons'],
    [0 - DAY, 'template'],
    [0 - 3 * DAY, 'template'],
    [null, 'template'],
  ])('last message %s minutes from the dose: %s', async (lastMin, kind) => {
    const ctx = setup();
    await onWhatsApp(ctx, { lastMin });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 0);
    expect(ctx.whatsapp.sent.map((s) => s.message.kind)).toEqual([kind]);
  });

  it('a template has the values and the button ids', async () => {
    const ctx = setup();
    await onWhatsApp(ctx, { lastMin: null });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 0);
    expect(ctx.whatsapp.sent[0]!.message).toEqual({ kind: 'template', name: 'pillena_reminder_first', params: ['Mum', 'morning pill'], buttonIds: ['tk:1', 'lt:1'] });
  });

  it('WhatsApp says at once that the 24 hours are over: the template goes out in the same minute', async () => {
    const ctx = setup();
    const p = await onWhatsApp(ctx);
    await generateDoses(ctx.deps);
    ctx.whatsapp.failNext = new WhatsAppError('closed', false, WINDOW_CLOSED);
    await run(ctx, 0, 20);
    expect(ctx.whatsapp.sent.map(shape)).toEqual(['template pillena_reminder_first', 'template pillena_reminder_again']);
    expect((await ctx.repo.getPerson(p.id))!.whatsappLastMessageAt ?? null).toBeNull();
  });
});

describe('one channel for each person', () => {
  it('when both links are set, only Telegram gets the message', async () => {
    const ctx = setup();
    const p = await onWhatsApp(ctx);
    await ctx.repo.updatePerson(p.id, { telegramChatId: 111 });
    const c = await contact(ctx, ME);
    ctx.repo.alertContacts.get(c.id)!.telegramChatId = 999;
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(ctx.whatsapp.sent).toEqual([]);
    expect(ctx.telegram.sent.map((s) => s.chatId)).toEqual([111, 111, 111, 999]);
  });

  it('a move from Telegram to WhatsApp in the middle of a dose: the next reminder comes only on WhatsApp', async () => {
    const ctx = setup();
    const p = await onWhatsApp(ctx);
    await ctx.repo.updatePerson(p.id, { telegramChatId: 111, whatsappUserId: null });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 10);
    await (await ctx.acct).setLinkToken({ kind: 'person', id: p.id }, 'tok', at(DAY));
    await post(ctx, { messages: [{ id: 'wamid.link', from_user_id: MUM, timestamp: String(at(10).getTime() / 1000), type: 'text', text: { body: 'Link Pillena tok' } }] });
    await run(ctx, 11, 59);
    expect(ctx.telegram.sent).toHaveLength(1);
    expect(to(ctx, MUM).map(shape).slice(1)).toEqual([AGAIN, AGAIN]);
  });

  it('WhatsApp switched off later: the person counts as not linked, and the missed alert still comes on Telegram', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await contact(ctx, 999);
    ctx.deps.whatsapp = null;
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(ctx.whatsapp.sent).toEqual([]);
    expect((await types(ctx)).filter((t) => t === 'tg_skipped_unlinked')).toHaveLength(3);
    expect(ctx.telegram.sent.map((s) => s.chatId)).toEqual([999]);
  });
});

describe('never a call because of WhatsApp', () => {
  it('no call, even if an old yes is still saved', async () => {
    const ctx = setup();
    const p = await onWhatsApp(ctx);
    await ctx.repo.updatePerson(p.id, { callConsent: 'yes' });
    await generateDoses(ctx.deps);
    await run(ctx, 0, 120);
    expect(ctx.caller.calls).toEqual([]);
    expect(to(ctx, MUM).map(shape).join()).not.toMatch(/call/i);
  });

  it('a person who agreed on Telegram, moved to WhatsApp and then sent STOP is not called', async () => {
    const ctx = setup();
    const p = await onWhatsApp(ctx);
    await ctx.repo.updatePerson(p.id, { telegramChatId: 111, whatsappUserId: null, callConsent: 'yes' });
    await (await ctx.acct).setLinkToken({ kind: 'person', id: p.id }, 'tok', at(DAY));
    const say = (body: string) => post(ctx, { messages: [{ id: `wamid.${body}`, from_user_id: MUM, timestamp: '1', type: 'text', text: { body } }] });
    await say('Link Pillena tok');
    await say('STOP');
    const sent = ctx.whatsapp.sent.length;
    await generateDoses(ctx.deps);
    await run(ctx, 0, 120);
    expect(ctx.caller.calls).toEqual([]);
    expect(ctx.whatsapp.sent).toHaveLength(sent);
    expect(ctx.telegram.sent).toEqual([]);
    expect(firstDose(ctx).status).toBe('missed');
  });
});

describe('something changes while the minute job runs', () => {
  /** Two people are due; `change` happens while the message to the first one is on its way. */
  async function during(firstId: number | string, setUp: (ctx: Ctx, second: string) => Promise<unknown>, change: (ctx: Ctx, second: string) => Promise<unknown>, minute = 0) {
    const ctx = setup();
    const first = await onWhatsApp(ctx, { name: 'First', userId: 'AE.1' });
    if (typeof firstId === 'number') await ctx.repo.updatePerson(first.id, { telegramChatId: firstId, whatsappUserId: null });
    const second = await onWhatsApp(ctx);
    await setUp(ctx, second.id);
    await generateDoses(ctx.deps);
    await run(ctx, 0, minute - 1);
    const real = ctx.repo.createReminder.bind(ctx.repo);
    ctx.repo.createReminder = async (r) => {
      if (r.personId === first.id) await change(ctx, second.id);
      return real(r);
    };
    // The first person gets a new dose, so there is a message before the second person's step.
    const dose = [...ctx.repo.doses.values()].find((d) => d.personId === first.id)!;
    Object.assign(dose, { stepIndex: 0, lastStepAt: null, status: 'pending' });
    const sent = [ctx.telegram.sent.length, to(ctx, MUM).length];
    await run(ctx, minute, minute);
    return { ctx, telegram: ctx.telegram.sent.slice(sent[0]), mum: to(ctx, MUM).slice(sent[1]), second: second.id };
  }

  it('the person moves to WhatsApp in the minute of the call: no call', async () => {
    const r = await during(
      777,
      (ctx, id) => ctx.repo.updatePerson(id, { telegramChatId: 111, whatsappUserId: null, callConsent: 'yes' }),
      (ctx, id) => ctx.repo.updatePerson(id, { telegramChatId: null, whatsappUserId: MUM, callConsent: 'none' }),
      60,
    );
    expect(r.ctx.caller.calls).toEqual([]);
  });

  it('the person sends STOP: no message after it', async () => {
    const r = await during('AE.1', async () => {}, (ctx) => ctx.repo.unlinkWhatsappUser(MUM));
    expect(r.mum).toEqual([]);
  });

  it('the dose is taken: no reminder, and it stays taken', async () => {
    const doseOf = (ctx: Ctx, id: string) => [...ctx.repo.doses.values()].find((d) => d.personId === id)!;
    const r = await during('AE.1', async () => {}, (ctx, id) => ctx.repo.updateDose(doseOf(ctx, id).id, { status: 'taken' }), 60);
    expect(r.mum).toEqual([]);
    expect(doseOf(r.ctx, r.second).status).toBe('taken');
  });
});

describe('WhatsApp does not answer', () => {
  it('Telegram reminders and alerts do not wait for it, in this minute and in the next ones', async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup();
      await onWhatsApp(ctx, { days: { kind: 'daily' } });
      await contact(ctx, ME);
      const other = (await seedAccount(ctx.repo)).repo;
      const p = await onWhatsApp(ctx, { acct: other, name: 'Gran' });
      await ctx.repo.updatePerson(p.id, { telegramChatId: 111, whatsappUserId: null });
      await contact(ctx, 999, other);
      ctx.whatsapp.send = () => new Promise(() => {}); // never ends
      ctx.setNow(at(0));
      const s = startScheduler(ctx.deps);
      await vi.advanceTimersByTimeAsync(10);
      for (const m of [20, 40, 60]) {
        ctx.setNow(at(m));
        await vi.advanceTimersByTimeAsync(60_000);
      }
      s.stop();
      expect(ctx.telegram.sent.map((x) => x.chatId)).toEqual([111, 111, 111, 999]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a person who moves to WhatsApp while the two parts run at the same time gets each reminder once', async () => {
    for (const waiting of ['another message on WhatsApp', 'their own message on Telegram']) {
      const ctx = setup();
      const other = await onWhatsApp(ctx, { name: 'First', userId: 'AE.1' });
      const mum = await onWhatsApp(ctx);
      await ctx.repo.updatePerson(mum.id, { telegramChatId: 111, whatsappUserId: null });
      await generateDoses(ctx.deps);
      ctx.setNow(at(0));
      let go = () => {};
      const wait = new Promise<void>((r) => (go = r));
      const [wa, tg] = [ctx.whatsapp.send.bind(ctx.whatsapp), ctx.telegram.sendMessage.bind(ctx.telegram)];
      const onTelegram = waiting.endsWith('Telegram');
      if (onTelegram) {
        ctx.telegram.sendMessage = async (...args) => {
          await wait;
          return tg(...args);
        };
      } else {
        ctx.whatsapp.send = async (...args) => {
          if (args[0] === 'AE.1') await wait;
          return wa(...args);
        };
      }
      const parts = [runTick(ctx.deps, 'telegram')];
      if (!onTelegram) parts.push(runTick(ctx.deps, 'whatsapp'));
      await new Promise((r) => setTimeout(r, 5));
      await ctx.repo.updatePerson(mum.id, { telegramChatId: null, whatsappUserId: MUM });
      if (onTelegram) await runTick(ctx.deps, 'whatsapp');
      go();
      await Promise.all(parts);
      expect([waiting, ctx.telegram.sent.length, to(ctx, MUM).length]).toEqual([waiting, 1, 0]);
      expect([...ctx.repo.doses.values()].filter((d) => d.personId !== other.id && d.stepIndex > 0).map((d) => d.stepIndex)).toEqual([1]);
    }
  });

  it('when it works, the two parts of the minute job together send everything once', async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup();
      await onWhatsApp(ctx);
      await contact(ctx, ME);
      await contact(ctx, 999);
      const s0 = at(0);
      ctx.setNow(s0);
      const s = startScheduler(ctx.deps);
      await vi.advanceTimersByTimeAsync(10);
      for (let m = 1; m <= 65; m++) {
        ctx.setNow(at(m));
        await vi.advanceTimersByTimeAsync(60_000);
      }
      s.stop();
      expect(to(ctx, MUM)).toHaveLength(3);
      expect(to(ctx, ME)).toHaveLength(1);
      expect(ctx.telegram.sent.map((x) => x.chatId)).toEqual([999]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('WhatsApp refuses a reminder at once', () => {
  it('a short problem: tried again the next minute as the same message', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await generateDoses(ctx.deps);
    ctx.whatsapp.failNext = new WhatsAppError('down', true);
    await run(ctx, 0, 0);
    expect(firstDose(ctx).stepIndex).toBe(0);
    await run(ctx, 1, 1);
    expect(ctx.whatsapp.sent.map(shape)).toEqual([FIRST]);
    expect((await types(ctx))).toEqual(['error', 'wa_sent']);
  });

  it('after 5 failed minutes, or a no for good, it moves on, so the missed alert still comes', async () => {
    for (const error of [new WhatsAppError('down', true), new WhatsAppError('no', false, 131026)]) {
      const ctx = setup();
      await onWhatsApp(ctx);
      await contact(ctx, 999);
      await generateDoses(ctx.deps);
      const real = ctx.whatsapp.send.bind(ctx.whatsapp);
      ctx.whatsapp.send = async (userId, message, ref) => {
        if (userId === MUM) throw error;
        return real(userId, message, ref);
      };
      await run(ctx, 0, 80);
      expect(firstDose(ctx).status).toBe('missed');
      expect(ctx.telegram.sent.map((s) => s.chatId)).toEqual([999]);
    }
  });
});

describe('a reminder is not delivered, and WhatsApp says so later', () => {
  it('it is logged on the dose, the next reminders still go out, and the missed alert still comes', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await contact(ctx, ME);
    await generateDoses(ctx.deps);
    for (const m of [0, 20, 40]) {
      await run(ctx, m, m);
      expect((await notDelivered(ctx, to(ctx, MUM).at(-1), 131026)).status).toBe(200);
      await run(ctx, m + 1, m + 19);
    }
    expect(to(ctx, MUM)).toHaveLength(3);
    await run(ctx, 60, 60);
    expect(to(ctx, ME)).toHaveLength(1);
    expect(await types(ctx)).toEqual(['wa_sent', 'wa_failed', 'wa_sent', 'wa_failed', 'wa_sent', 'wa_failed', 'missed', 'alert_sent']);
    const failed = (await ctx.repo.listEvents(firstDose(ctx).id)).find((e) => e.type === 'wa_failed')!;
    expect(failed.payload).toEqual({ reminderId: 1, code: 131026 });
  });

  it('"24 hours are over": the same reminder goes out once more as a template, and later messages are templates too', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 0);
    await notDelivered(ctx, to(ctx, MUM)[0], WINDOW_CLOSED);
    expect(to(ctx, MUM).map(shape)).toEqual([FIRST, 'template pillena_reminder_first']);
    expect(ctx.whatsapp.sent[1]!.message).toMatchObject({ buttonIds: ['tk:1', 'lt:1'] });
    await notDelivered(ctx, to(ctx, MUM)[1], WINDOW_CLOSED);
    expect(to(ctx, MUM)).toHaveLength(2);
    await run(ctx, 1, 20);
    expect(to(ctx, MUM).map(shape)[2]).toBe('template pillena_reminder_again');
  });

  it('nothing is sent again when the dose was taken or the person left WhatsApp', async () => {
    for (const change of [
      (ctx: Ctx) => ctx.repo.updateDose(firstDose(ctx).id, { status: 'taken' }),
      (ctx: Ctx) => ctx.repo.unlinkWhatsappUser(MUM),
    ]) {
      const ctx = setup();
      await onWhatsApp(ctx);
      await generateDoses(ctx.deps);
      await run(ctx, 0, 0);
      await change(ctx);
      await notDelivered(ctx, to(ctx, MUM)[0], WINDOW_CLOSED);
      expect(to(ctx, MUM)).toHaveLength(1);
    }
  });

  it('a repeated failure event counts once; "delivered", unknown and broken references do nothing', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 0);
    const first = to(ctx, MUM)[0]!;
    await notDelivered(ctx, first, 131026, 'wamid.same');
    await notDelivered(ctx, first, 131026, 'wamid.same');
    await post(ctx, { statuses: [{ id: 'wamid.d', status: 'delivered', recipient_user_id: MUM, biz_opaque_callback_data: first.ref }] });
    for (const ref of [undefined, 'x', 'rm:999:1:n', 'al:999:1:n', 'rm:abc:1:n']) expect((await notDelivered(ctx, { userId: MUM, ref }, WINDOW_CLOSED)).status).toBe(200);
    expect((await types(ctx)).filter((t) => t === 'wa_failed')).toHaveLength(1);
    expect(to(ctx, MUM)).toHaveLength(1);
  });
});

describe('the missed alert on WhatsApp must come', () => {
  async function missed(lastMin: number | null = -60) {
    const ctx = setup();
    await onWhatsApp(ctx);
    const c = await contact(ctx, ME, undefined, lastMin);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 60);
    expect(to(ctx, ME)).toHaveLength(1);
    return { ctx, c };
  }

  it('outside the 24 hours it is a template', async () => {
    const { ctx } = await missed(null);
    expect(to(ctx, ME)[0]!.message).toEqual({ kind: 'template', name: 'pillena_missed_alert', params: ['Mum', 'morning pill', '09:00', NO_CONSENT] });
  });

  it('not delivered: sent again a minute later, and it is logged', async () => {
    const { ctx } = await missed();
    await notDelivered(ctx, to(ctx, ME)[0], 131026);
    await run(ctx, 61, 61);
    expect(to(ctx, ME).map(shape)).toEqual([MISSED(NO_CONSENT), MISSED(NO_CONSENT)]);
    await run(ctx, 62, 180);
    expect(to(ctx, ME)).toHaveLength(2);
    expect((await types(ctx)).slice(-4)).toEqual(['missed', 'alert_sent', 'wa_failed', 'alert_sent']);
  });

  it('"24 hours are over": sent again as a template', async () => {
    const { ctx } = await missed();
    await notDelivered(ctx, to(ctx, ME)[0], WINDOW_CLOSED);
    await run(ctx, 61, 61);
    expect(to(ctx, ME).map(shape)[1]).toBe('template pillena_missed_alert');
  });

  it('refused at once, for any reason: also sent again', async () => {
    for (const error of [new WhatsAppError('down', true), new WhatsAppError('no', false, 132001)]) {
      const ctx = setup();
      await onWhatsApp(ctx);
      await contact(ctx, ME);
      await generateDoses(ctx.deps);
      await run(ctx, 0, 59);
      ctx.whatsapp.failNext = error;
      await run(ctx, 60, 60);
      expect(to(ctx, ME)).toHaveLength(0);
      await run(ctx, 61, 61);
      expect(to(ctx, ME)).toHaveLength(1);
    }
  });

  it('keeps failing: 5 sends with longer and longer waits, then it stops and the log says so', async () => {
    const { ctx } = await missed();
    const stamps: number[] = [];
    for (let m = 61; m <= 300; m++) {
      const last = to(ctx, ME).at(-1)!;
      if (stamps.length === 0 || stamps.at(-1) === m - 1) await notDelivered(ctx, last, 131026);
      const before = to(ctx, ME).length;
      await run(ctx, m, m);
      if (to(ctx, ME).length > before) stamps.push(m);
    }
    expect(to(ctx, ME)).toHaveLength(5);
    expect(stamps[0]).toBe(61);
    expect(stamps[3]! - stamps[2]!).toBeGreaterThan(stamps[1]! - stamps[0]!);
    expect(ctx.logs.join('\n')).toContain('Alert given up');
  });

  it('a late failure of an older copy does not send a third one', async () => {
    const { ctx } = await missed();
    const first = to(ctx, ME)[0]!;
    await notDelivered(ctx, first, 131026);
    await run(ctx, 61, 61);
    await notDelivered(ctx, first, 131026);
    await run(ctx, 62, 180);
    expect(to(ctx, ME)).toHaveLength(2);
  });

  it('not sent again when the dose was taken meanwhile, or the medicine was deleted', async () => {
    for (const change of [
      (ctx: Ctx) => tapTaken(ctx, MUM, 1),
      async (ctx: Ctx) => void (await (await ctx.acct).deleteMedicine(firstDose(ctx).medicineId)),
    ]) {
      const { ctx } = await missed();
      await notDelivered(ctx, to(ctx, ME)[0], 131026);
      await change(ctx);
      await run(ctx, 61, 90);
      expect(to(ctx, ME).map(shape).filter((t) => t.includes('Missed dose alert'))).toHaveLength(1);
    }
  });

  it('the contact moved to Telegram meanwhile: it comes there', async () => {
    const { ctx, c } = await missed();
    await notDelivered(ctx, to(ctx, ME)[0], 131026);
    await ctx.repo.unlinkWhatsappUser(ME);
    ctx.repo.alertContacts.get(c.id)!.telegramChatId = 999;
    await run(ctx, 61, 61);
    expect(ctx.telegram.sent).toMatchObject([{ chatId: 999, text: `⚠️ Mum has not confirmed morning pill (due 09:00). Reason: ${NO_CONSENT}.` }]);
    expect(to(ctx, ME)).toHaveLength(1);
  });

  it('a database error in the minute of the second send: it goes out at the next try', async () => {
    const { ctx } = await missed();
    await notDelivered(ctx, to(ctx, ME)[0], 131026);
    const real = ctx.repo.getPerson.bind(ctx.repo);
    ctx.repo.getPerson = async () => {
      throw new Error('db down');
    };
    await run(ctx, 61, 61);
    ctx.repo.getPerson = real;
    expect(to(ctx, ME)).toHaveLength(1);
    await run(ctx, 62, 180);
    expect(to(ctx, ME)).toHaveLength(2);
  });

  it('the plan for the second send cannot be saved: WhatsApp is asked to report again', async () => {
    const { ctx } = await missed();
    const real = ctx.repo.updateWhatsappAlert.bind(ctx.repo);
    ctx.repo.updateWhatsappAlert = async () => {
      throw new Error('db down');
    };
    expect((await notDelivered(ctx, to(ctx, ME)[0], 131026, 'wamid.again')).status).toBe(500);
    ctx.repo.updateWhatsappAlert = real;
    expect((await notDelivered(ctx, to(ctx, ME)[0], 131026, 'wamid.again')).status).toBe(200);
    await run(ctx, 61, 61);
    expect(to(ctx, ME)).toHaveLength(2);
  });

  it('a failure report that comes before the second send is finished is not lost', async () => {
    const { ctx } = await missed();
    await notDelivered(ctx, to(ctx, ME)[0], 131026);
    const real = ctx.whatsapp.send.bind(ctx.whatsapp);
    let status = 0;
    ctx.whatsapp.send = async (userId, message, ref) => {
      await real(userId, message, ref);
      status = (await notDelivered(ctx, { userId, ref }, 131026, 'wamid.early')).status;
    };
    await run(ctx, 61, 61);
    ctx.whatsapp.send = real;
    expect(status).toBe(500);
    expect((await notDelivered(ctx, to(ctx, ME)[1], 131026, 'wamid.early')).status).toBe(200);
    await run(ctx, 62, 90);
    expect(to(ctx, ME)).toHaveLength(3);
  });

  it('"24 hours are over" without the user id in the report: still a template', async () => {
    const { ctx } = await missed();
    await notDelivered(ctx, { userId: undefined as unknown as string, ref: to(ctx, ME)[0]!.ref }, WINDOW_CLOSED);
    await run(ctx, 61, 61);
    expect(to(ctx, ME).map(shape)[1]).toBe('template pillena_missed_alert');

    const other = setup();
    await onWhatsApp(other);
    await generateDoses(other.deps);
    await run(other, 0, 0);
    await notDelivered(other, { userId: undefined as unknown as string, ref: to(other, MUM)[0]!.ref }, WINDOW_CLOSED);
    expect(to(other, MUM).map(shape)).toEqual([FIRST, 'template pillena_reminder_first']);
  });

  it('a failed database write for the alert row does not stop the alert', async () => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await contact(ctx, ME);
    await generateDoses(ctx.deps);
    ctx.repo.createWhatsappAlert = async () => {
      throw new Error('db down');
    };
    await run(ctx, 0, 60);
    expect(to(ctx, ME)).toHaveLength(1);
  });
});

describe('good news and cycle notes', () => {
  it.each([
    [-60, 'text Good news from Pillena: Mum took morning pill after all (due 09:00, confirmed at 10:10). No action is needed.'],
    [null, 'template pillena_taken_late'],
  ])('taken after the missed alert (contact wrote %s): %s, and it is sent again when it was not delivered', async (lastMin, expected) => {
    const ctx = setup();
    await onWhatsApp(ctx);
    await contact(ctx, ME, undefined, lastMin);
    await contact(ctx, 999);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 70);
    await tapTaken(ctx, MUM, 1);
    expect(shape(to(ctx, ME).at(-1)!)).toBe(expected);
    expect(ctx.telegram.sent.at(-1)!.text).toContain('✅ Good news: Mum took morning pill after all');
    await notDelivered(ctx, to(ctx, ME).at(-1), 131026);
    await run(ctx, 71, 72);
    expect(to(ctx, ME).map(shape).slice(-2)).toEqual([expected, expected]);
    expect(ctx.telegram.sent).toHaveLength(2);
  });

  it.each([
    [-60, 'text Note from Pillena: tomorrow your morning pill starts again.', 'text Note from Pillena: today was the last day of your morning pill block. The next block starts on Tue 08/12, after a 2-day break.'],
    [null, 'template pillena_cycle_start', 'template pillena_cycle_end'],
  ])('the evening before a block and the last day of a block (last message %s)', async (lastMin, start, end) => {
    const before = setup();
    await onWhatsApp(before, { lastMin, days: { kind: 'cycle', onDays: 3, offDays: 2, startDate: '2026-12-06' } });
    await run(before, 11 * 60, 11 * 60 + 2); // 20:00 in Dubai
    expect(before.whatsapp.sent.map(shape)).toEqual([start]);

    const last = setup();
    await onWhatsApp(last, { lastMin, days: { kind: 'cycle', onDays: 3, offDays: 2, startDate: '2026-12-03' } });
    await generateDoses(last.deps);
    await last.repo.updateDose(firstDose(last).id, { status: 'taken' });
    await run(last, 1, 3);
    expect(last.whatsapp.sent.map(shape)).toEqual([end]);
    expect(last.telegram.sent).toEqual([]);
  });
});

describe('families stay separate', () => {
  it('two families on WhatsApp: each alert, failure and log line stays in its own family', async () => {
    const ctx = setup();
    const a = await ctx.acct;
    const b = (await seedAccount(ctx.repo)).repo;
    await onWhatsApp(ctx, { acct: a, name: 'Mum' });
    await onWhatsApp(ctx, { acct: b, name: 'Gran', userId: 'AE.2002' });
    await contact(ctx, ME, a);
    await contact(ctx, 'AE.4004', b);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 60);
    expect(to(ctx, ME).map(shape).join()).toContain('Mum');
    expect(to(ctx, ME).map(shape).join()).not.toContain('Gran');
    expect(to(ctx, 'AE.4004').map(shape).join()).toContain('Gran');
    expect(to(ctx, 'AE.4004').map(shape).join()).not.toContain('Mum');
    await notDelivered(ctx, to(ctx, ME)[0], 131026);
    await run(ctx, 61, 61);
    expect(to(ctx, ME)).toHaveLength(2);
    expect(to(ctx, 'AE.4004')).toHaveLength(1);
    expect(ctx.repo.events.filter((e) => e.type === 'wa_failed').map((e) => e.accountId)).toEqual([a.accountId]);
  });

  it('the same WhatsApp user is the contact of two families: each alert names only its own person', async () => {
    const ctx = setup();
    const a = await ctx.acct;
    const b = (await seedAccount(ctx.repo)).repo;
    await onWhatsApp(ctx, { acct: a, name: 'Mum' });
    await onWhatsApp(ctx, { acct: b, name: 'Gran', userId: 'AE.2002' });
    for (const acct of [a, b]) await contact(ctx, ME, acct);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 60);
    expect(to(ctx, ME)).toHaveLength(2);
    const gran = to(ctx, ME).find((s) => shape(s).includes('Gran'))!;
    await notDelivered(ctx, gran, 131026);
    await run(ctx, 61, 61);
    expect(shape(to(ctx, ME)[2]!)).toContain('Gran');
    expect(shape(to(ctx, ME)[2]!)).not.toContain('Mum');
  });
});

describe('the rest', () => {
  it("the new-account note reaches a super admin on WhatsApp, without the customer's email", async () => {
    const ctx = setup();
    const admin = await seedAccount(ctx.repo, { email: ctx.deps.config.adminEmail });
    await contact(ctx, ME, admin.repo);
    await contact(ctx, 999, admin.repo);
    const fresh = await seedAccount(ctx.repo, { email: 'new@example.com', planId: 'free' });
    await notifyNewAccount(fresh.account, fresh.carer, 'google', ctx.deps);
    expect(ctx.whatsapp.sent.map(shape)).toEqual(['text A new account was created in your Pillena service (sign-in: Google). No action is needed.']);
    expect(ctx.telegram.sent.map((s) => s.text)).toEqual(['New Pillena account: new@example.com (Google).']);
  });

  it('old event keys and alert rows are deleted after 8 days by the hourly job, and only when WhatsApp is on', async () => {
    vi.useFakeTimers();
    try {
      for (const on of [true, false]) {
        const ctx = setup();
        ctx.setNow(at(0));
        await ctx.repo.saveWhatsappEvent('old');
        ctx.setNow(at(7.5 * DAY));
        await ctx.repo.saveWhatsappEvent('new');
        ctx.setNow(at(8 * DAY + 1));
        if (!on) ctx.deps.whatsapp = null;
        const s = startScheduler(ctx.deps);
        await vi.advanceTimersByTimeAsync(10);
        s.stop();
        expect([...ctx.repo.whatsappEvents.keys()]).toEqual(on ? ['new'] : ['old', 'new']);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('with WhatsApp off, a tick asks the database nothing new (the migration may not have run)', async () => {
    const ctx = setup();
    ctx.deps.whatsapp = null;
    const fail = async () => {
      throw new Error('no such table');
    };
    Object.assign(ctx.repo, { listWhatsappAlertsDue: fail, createWhatsappAlert: fail, forgetOldWhatsappRows: fail });
    const acct = await ctx.acct;
    const p = await onWhatsApp(ctx);
    await acct.updatePerson(p.id, { whatsappUserId: null, telegramChatId: 111 });
    await contact(ctx, 999);
    await generateDoses(ctx.deps);
    await run(ctx, 0, 90);
    expect(ctx.telegram.sent.map((s) => s.chatId)).toEqual([111, 111, 111, 999]);
    expect(ctx.logs.join()).not.toContain('no such table');
  });
});
