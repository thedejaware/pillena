import { beforeEach, describe, expect, it } from 'vitest';
import { telegramRoutes } from '../src/telegram/webhook.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { DEFAULT_LADDER } from '../src/domain/ladder.js';
import { CONSENT_YES, LINKED_ALERT, LINKED_PERSON, LINK_INVALID, MEDICINE_REMOVED, consentQuestion, linkedPersonText } from '../src/domain/messages.js';
import type { AccountRepo, Deps, Dose, Person, Reminder } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const DUE = new Date('2026-12-04T08:00:00Z');
const SECRET = 'tg-secret';

let repo: MemoryRepo;
let acct: AccountRepo;
let tg: FakeTelegram;
let deps: Deps;
let app: ReturnType<typeof telegramRoutes>;
let person: Person;
let dose: Dose;
let reminder: Reminder;

function post(body: unknown, secret: string | null = SECRET) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret !== null) headers['x-telegram-bot-api-secret-token'] = secret;
  return app.request('/telegram/webhook', { method: 'POST', headers, body: JSON.stringify(body) });
}
const press = (data: string, chatId = 555, messageId = 42) =>
  post({ callback_query: { id: 'cq1', data, message: { message_id: messageId, chat: { id: chatId } } } });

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
    config: testConfig({ telegramWebhookSecret: SECRET }),
    log: silentLog,
    now: () => NOW,
  };
  app = telegramRoutes(deps);
  acct = (await seedAccount(repo)).repo;
  person = await acct.createPerson({ name: 'Ayla', phone: '+971500000000', timezone: 'Asia/Dubai' });
  await repo.updatePerson(person.id, { telegramChatId: 555 });
  const med = await acct.createMedicine({ personId: person.id, nickname: 'morning pill' });
  const sched = await acct.createSchedule({
    medicineId: med.id,
    schedule: { kind: 'fixed', times: ['12:00'] },
    ladder: { ...DEFAULT_LADDER, stepWaitMinutes: 30 },
  });
  await repo.insertDoses([{ accountId: person.accountId, scheduleId: sched.id, medicineId: med.id, personId: person.id, dueAt: DUE }]);
  dose = (await repo.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z')))[0]!;
  reminder = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [dose.id], channel: 'telegram', telegramChatId: 555, telegramMessageId: 42 });
});

describe('secret header', () => {
  it('401 without header or with a wrong one, does nothing', async () => {
    expect((await post({ callback_query: {} }, null)).status).toBe(401);
    expect((await post({ callback_query: {} }, 'wrong')).status).toBe(401);
    expect(tg.sent).toHaveLength(0);
  });
});

describe('linking', () => {
  it('links a person and replies', async () => {
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'tok1', new Date('2027-01-01'));
    const res = await post({ message: { text: '/start tok1', chat: { id: 999, type: 'private' } } });
    expect(res.status).toBe(200);
    expect(tg.sent).toHaveLength(2);
    expect(tg.sent[0]).toEqual({ kind: 'message', chatId: 999, messageId: 1000, text: LINKED_PERSON, buttons: undefined });
    expect(tg.sent[1]).toMatchObject({ kind: 'message', chatId: 999, text: consentQuestion('+971500000000') });
    expect((await repo.getPerson(person.id))!.telegramChatId).toBe(999);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
  });

  it('does not ask a person who already said yes', async () => {
    await repo.updatePerson(person.id, { callConsent: 'yes' });
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'tok1', new Date('2027-01-01'));
    await post({ message: { text: '/start tok1', chat: { id: 999, type: 'private' } } });
    expect(tg.sent).toHaveLength(1);
  });

  it('tells a linked person which number will call, when CALL_FROM_NUMBER is set', async () => {
    deps.config = testConfig({ telegramWebhookSecret: SECRET, callFromNumber: '+1 555 010 0000' });
    app = telegramRoutes(deps);
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'tok1', new Date('2027-01-01'));
    await post({ message: { text: '/start tok1', chat: { id: 999, type: 'private' } } });
    expect(tg.sent[0]!.text).toBe(linkedPersonText('+1 555 010 0000', true));
    expect(tg.sent[0]!.text).toContain('+1 555 010 0000');
  });

  it('a family without calls (free plan) is not told about the call number', async () => {
    deps.config = testConfig({ telegramWebhookSecret: SECRET, callFromNumber: '+1 555 010 0000' });
    app = telegramRoutes(deps);
    const free = await seedAccount(repo, { planId: 'free' });
    const p = await free.repo.createPerson({ name: 'Free Person', phone: '+971500000009', timezone: 'Asia/Dubai' });
    await free.repo.setLinkToken({ kind: 'person', id: p.id }, 'tokfree', new Date('2027-01-01'));
    await post({ message: { text: '/start tokfree', chat: { id: 888, type: 'private' } } });
    expect(tg.sent[0]!.text).toBe(LINKED_PERSON);
  });

  it('alert contacts never get the call number (they are never called)', async () => {
    deps.config = testConfig({ telegramWebhookSecret: SECRET, callFromNumber: '+1 555 010 0000' });
    app = telegramRoutes(deps);
    const a = await acct.createAlertContact({ name: 'Helper' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a.id }, 'tok2', new Date('2027-01-01'));
    await post({ message: { text: '/start tok2', chat: { id: 777, type: 'private' } } });
    expect(tg.sent[0]!.text).toBe(LINKED_ALERT);
  });

  it('links an alert contact', async () => {
    const a = await acct.createAlertContact({ name: 'Mehmet' });
    await acct.setLinkToken({ kind: 'alert_contact', id: a.id }, 'tok2', new Date('2027-01-01'));
    await post({ message: { text: '/start tok2', chat: { id: 777, type: 'private' } } });
    expect(tg.sent[0]!.text).toBe(LINKED_ALERT);
    expect((await acct.listAlertContacts())[0]!.telegramChatId).toBe(777);
  });

  it('bad or reused code gets LINK_INVALID', async () => {
    await post({ message: { text: '/start nope', chat: { id: 1, type: 'private' } } });
    expect(tg.sent[0]!.text).toBe(LINK_INVALID);
  });

  it('ignores other messages, bare /start and group chats', async () => {
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'tok1', new Date('2027-01-01'));
    await post({ message: { text: 'hello', chat: { id: 1, type: 'private' } } });
    await post({ message: { text: '/start', chat: { id: 1, type: 'private' } } });
    await post({ message: { text: '/start tok1', chat: { id: 1, type: 'group' } } });
    expect(tg.sent).toHaveLength(0);
    expect((await repo.getPerson(person.id))!.telegramChatId).toBe(555);
  });
});

describe('Taken button', () => {
  it('confirms doses, edits the message text, answers, logs event', async () => {
    const res = await press(`tk:${reminder.id}`);
    expect(res.status).toBe(200);
    const d = (await repo.getDoses([dose.id]))[0]!;
    expect(d.status).toBe('taken');
    expect(d.confirmedVia).toBe('telegram');
    const edit = tg.sent.find((s) => s.kind === 'edit')!;
    expect(edit).toMatchObject({ chatId: 555, messageId: 42, text: '✅ Taken at 14:00: <b>morning pill</b>.', isCaption: false, html: true });
    const answer = tg.sent.find((s) => s.kind === 'answer')!;
    expect(answer).toMatchObject({ callbackQueryId: 'cq1', text: 'Thanks! ✅' });
    const events = await repo.listEvents(dose.id);
    expect(events.filter((e) => e.type === 'tg_button')).toHaveLength(1);
  });

  it('answers the button before it edits the message, so the button never hangs while Telegram is slow', async () => {
    await press(`tk:${reminder.id}`);
    expect(tg.sent.map((s) => s.kind)).toEqual(['answer', 'edit']);
  });

  it('pressing twice is harmless', async () => {
    await press(`tk:${reminder.id}`);
    const res = await press(`tk:${reminder.id}`);
    expect(res.status).toBe(200);
    expect(tg.sent.filter((s) => s.kind === 'edit')).toHaveLength(1);
    expect(tg.sent.filter((s) => s.kind === 'answer')).toHaveLength(2);
    expect((await repo.getDoses([dose.id]))[0]!.confirmedAt).toEqual(NOW);
  });

  it('a failing edit still confirms and answers', async () => {
    tg.failNext = new Error('message is not modified');
    const res = await press(`tk:${reminder.id}`);
    expect(res.status).toBe(200);
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('taken');
  });
});

describe('Later button', () => {
  it('answers with the ladder wait and changes nothing', async () => {
    await press(`lt:${reminder.id}`);
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: "OK. I'll remind you again in 30 minutes." }]);
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
    const events = await repo.listEvents(dose.id);
    expect(events.find((e) => e.type === 'tg_button')!.payload).toEqual({ kind: 'later' });
  });
});

describe('buttons after a medicine was deleted', () => {
  /** A second medicine for the same time (wait 45 min), and one message for both. */
  async function twoMedicines() {
    const med = await acct.createMedicine({ personId: person.id, nickname: 'heart pill' });
    const sched = await acct.createSchedule({
      medicineId: med.id,
      schedule: { kind: 'fixed', times: ['12:00'] },
      ladder: { ...DEFAULT_LADDER, stepWaitMinutes: 45 },
    });
    await repo.insertDoses([{ accountId: person.accountId, scheduleId: sched.id, medicineId: med.id, personId: person.id, dueAt: DUE }]);
    const other = [...repo.doses.values()].find((d) => d.medicineId === med.id)!;
    const both = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [dose.id, other.id], channel: 'telegram', telegramChatId: 555 });
    return { other, both };
  }

  it.each(['tk', 'lt'])('the only medicine is gone (%s): says so and removes the buttons', async (button) => {
    await acct.deleteMedicine(dose.medicineId);
    expect((await press(`${button}:${reminder.id}`)).status).toBe(200);
    expect(tg.sent).toEqual([
      { kind: 'answer', callbackQueryId: 'cq1', text: MEDICINE_REMOVED },
      { kind: 'edit', chatId: 555, messageId: 42, text: MEDICINE_REMOVED, isCaption: false },
    ]);
  });

  it('Taken still confirms the other medicine, and names only that one', async () => {
    const { other, both } = await twoMedicines();
    await acct.deleteMedicine(dose.medicineId);
    await press(`tk:${both.id}`);
    expect((await repo.getDoses([other.id]))[0]!.status).toBe('taken');
    expect(tg.sent.find((s) => s.kind === 'answer')!.text).toBe('Thanks! ✅');
    expect(tg.sent.find((s) => s.kind === 'edit')!.text).toBe('✅ Taken at 14:00: <b>heart pill</b>.');
  });

  it('Later answers with the wait of the other medicine and logs it there', async () => {
    const { other, both } = await twoMedicines();
    await acct.deleteMedicine(dose.medicineId);
    await press(`lt:${both.id}`);
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: "OK. I'll remind you again in 45 minutes." }]);
    expect((await repo.listEvents(other.id)).map((e) => e.type)).toEqual(['tg_button']);
  });

  it('deleted at the same moment as Taken: the other medicine is still confirmed', async () => {
    const { other, both } = await twoMedicines();
    const update = repo.updateDose.bind(repo);
    repo.updateDose = async (id, patch) => {
      await acct.deleteMedicine(dose.medicineId);
      return update(id, patch);
    };
    await press(`tk:${both.id}`);
    expect((await repo.getDoses([other.id]))[0]!.status).toBe('taken');
    expect(tg.sent.find((s) => s.kind === 'edit')!.text).toContain('heart pill');
  });
});

describe('consent buttons', () => {
  it('Yes, then sharing the same phone number, sets consent yes', async () => {
    await repo.updatePerson(person.id, { callConsent: 'asked', callConsentAskedAt: NOW });
    await press(`cy:${person.id}:${NOW.getTime() / 1000}`);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
    await post({ message: { from: { id: 555 }, contact: { phone_number: '971500000000', user_id: 555 }, chat: { id: 555, type: 'private' } } });
    expect((await repo.getPerson(person.id))!.callConsent).toBe('yes');
    expect(tg.sent.at(-1)).toMatchObject({ kind: 'message', chatId: 555, text: CONSENT_YES });
  });

  it('from another chat: ignored', async () => {
    await repo.updatePerson(person.id, { callConsent: 'asked', callConsentAskedAt: NOW });
    await press(`cy:${person.id}:${NOW.getTime() / 1000}`, 111);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
  });
});

describe('callback guards', () => {
  it('wrong chat: silent answer, nothing changes', async () => {
    await press(`tk:${reminder.id}`, 111);
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: undefined }]);
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
  });

  it('unknown reminder, bad data, or call reminder: silent answer', async () => {
    const call = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [dose.id], channel: 'call', conversationId: 'c1' });
    await press('tk:9999');
    await press('garbage');
    await press(`tk:${call.id}`);
    expect(tg.sent.every((s) => s.kind === 'answer' && s.text === undefined)).toBe(true);
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
  });

  it('handler errors still give 200', async () => {
    deps.repo.getReminder = async () => {
      throw new Error('db down');
    };
    expect((await press(`tk:${reminder.id}`)).status).toBe(200);
  });
});
