import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAuth, FakeAuthAdmin, FakeCaller, FakeTelegram, FakeTts, FakeWhatsApp, seedAccount, testConfig } from '../src/fakes.js';
import { DEFAULT_LADDER } from '../src/domain/ladder.js';
import { LINK_INVALID, MEDICINE_REMOVED, laterCallback, takenCallback } from '../src/domain/messages.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { WA_ALREADY_LINKED, WA_ALREADY_TAKEN, WA_LINKED_ALERT, WA_LINKED_PERSON, WA_REMINDERS_ENDED, WA_STOPPED, linkText } from '../src/whatsapp/messages.js';
import { whatsappRoutes } from '../src/whatsapp/webhook.js';
import type { AccountRepo, Deps, Dose, Person, Reminder } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const DUE = new Date('2026-12-04T08:00:00Z');
const LATER = new Date('2027-01-01');
const WA = { number: '15550100000', phoneNumberId: 'our-number', appSecret: 'app-secret', verifyToken: 'verify-word-123456' };
const MUM = 'AE.1001';
const OTHER = 'AE.2002';

let repo: MemoryRepo;
let acct: AccountRepo;
let telegram: FakeTelegram;
let whatsapp: FakeWhatsApp;
let caller: FakeCaller;
let logs: string[];
let deps: Deps;
let app: ReturnType<typeof whatsappRoutes>;
let person: Person;
let dose: Dose;
let reminder: Reminder;
let n = 0;

const sign = (raw: string, secret = WA.appSecret) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

function postRaw(raw: string, signature: string | null = sign(raw)) {
  return app.request('/whatsapp/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) },
    body: raw,
  });
}
const event = (value: object, phoneNumberId = WA.phoneNumberId) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, ...value } }] }],
});
const post = (value: object, phoneNumberId?: string) => postRaw(JSON.stringify(event(value, phoneNumberId)));

type Inbound = { id: string; from_user_id?: string; timestamp: string; type: string; [k: string]: unknown };
const msg = (from: string, rest: { type: string; [k: string]: unknown }, at = NOW): Inbound => ({
  id: `wamid.in-${++n}`,
  from: '971500000000',
  from_user_id: from,
  timestamp: String(Math.floor(at.getTime() / 1000)),
  ...rest,
});
const text = (from: string, body: string, at?: Date) => msg(from, { type: 'text', text: { body } }, at);
/** A tap on a button of a normal message. */
const tap = (from: string, id: string) => msg(from, { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: 'Taken' } } });
/** A tap on a button of a template. */
const tapTemplate = (from: string, payload: string) => msg(from, { type: 'button', button: { payload, text: 'Taken' } });
const send = (...messages: Inbound[]) => post({ messages });

const texts = () => whatsapp.sent.map((s) => (s.message.kind === 'template' ? s.message.name : s.message.body));
const status = async () => (await repo.getDoses([dose.id]))[0]!.status;

async function family(userId: string, label: string) {
  const a = (await seedAccount(repo)).repo;
  const p = await a.createPerson({ name: label, phone: '+971500000000', timezone: 'Asia/Dubai' });
  await a.updatePerson(p.id, { whatsappUserId: userId });
  const med = await a.createMedicine({ personId: p.id, nickname: `${label} pill` });
  const sched = await a.createSchedule({ medicineId: med.id, schedule: { kind: 'fixed', times: ['12:00'] }, ladder: { ...DEFAULT_LADDER, stepWaitMinutes: 30 } });
  await repo.insertDoses([{ accountId: p.accountId, scheduleId: sched.id, medicineId: med.id, personId: p.id, dueAt: DUE }]);
  const d = (await a.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z')))[0]!;
  const r = await repo.createReminder({ accountId: p.accountId, personId: p.id, doseIds: [d.id], channel: 'whatsapp', whatsappUserId: userId });
  return { acct: a, person: p, dose: d, reminder: r };
}

beforeEach(async () => {
  repo = new MemoryRepo();
  telegram = new FakeTelegram();
  whatsapp = new FakeWhatsApp();
  caller = new FakeCaller();
  logs = [];
  const keep = (m: string, d?: unknown) => void logs.push(`${m} ${JSON.stringify(d ?? {})}`);
  deps = {
    repo,
    telegram,
    whatsapp,
    caller,
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ whatsapp: WA }),
    log: { info: keep, warn: keep, error: keep },
    now: () => NOW,
  };
  app = whatsappRoutes(deps);
  ({ acct, person, dose, reminder } = await family(MUM, 'Mum'));
});

describe('setting the webhook address at Meta', () => {
  const get = (q: Record<string, string>) => app.request(`/whatsapp/webhook?${new URLSearchParams(q)}`);
  it('the right word gets the challenge back', async () => {
    const r = await get({ 'hub.mode': 'subscribe', 'hub.verify_token': WA.verifyToken, 'hub.challenge': '1158201444' });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('1158201444');
    expect(r.headers.get('content-type')).toContain('text/plain');
  });
  it('a wrong or missing word, or another mode, is refused', async () => {
    for (const q of [
      { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '115' },
      { 'hub.mode': 'subscribe', 'hub.challenge': '115' },
      { 'hub.mode': 'other', 'hub.verify_token': WA.verifyToken, 'hub.challenge': '115' },
    ] as Record<string, string>[]) {
      const r = await get(q);
      expect(r.status).toBe(403);
      expect(await r.text()).not.toContain('115');
    }
  });
});

describe('WhatsApp off', () => {
  it('both addresses answer 404 and nothing happens, also with a correct signature', async () => {
    deps.config = testConfig();
    deps.whatsapp = null;
    app = whatsappRoutes(deps);
    expect((await app.request(`/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${WA.verifyToken}&hub.challenge=1`)).status).toBe(404);
    expect((await send(tap(MUM, takenCallback(reminder.id)))).status).toBe(404);
    expect(await status()).toBe('pending');
  });
});

describe('signature', () => {
  it('no signature, a wrong one, or one of another secret: 401 and nothing happens', async () => {
    const raw = JSON.stringify(event({ messages: [tap(MUM, takenCallback(reminder.id))] }));
    for (const s of [null, 'sha256=00', sign(raw, 'other-secret'), sign(raw).slice(7)]) expect((await postRaw(raw, s)).status).toBe(401);
    expect(await status()).toBe('pending');
    expect(whatsapp.sent).toEqual([]);
  });
  it('is checked over the raw body: other spacing and unicode escapes pass, one changed byte does not', async () => {
    const raw = JSON.stringify(event({ messages: [text('AE.9', 'çay ☕')] }), null, 3).replace('ç', '\\u00e7');
    expect((await postRaw(raw)).status).toBe(200);
    expect((await postRaw(raw.replace('AE.9', 'AE.8'), sign(raw))).status).toBe(401);
  });
});

describe('linking', () => {
  const linkNew = async (kind: 'person' | 'alert_contact' = 'person', a = acct) => {
    const row = kind === 'person' ? await a.createPerson({ name: 'New', phone: '+971500000009' }) : await a.createAlertContact({ name: 'Helper' });
    await a.setLinkToken({ kind, id: row.id }, `code-${row.id}`, LATER);
    return { row, code: linkText(`code-${row.id}`) };
  };

  it('the code from the wa.me link links the person, answers, and logs it; it never asks for calls', async () => {
    const { row, code } = await linkNew();
    expect((await send(text(OTHER, code))).status).toBe(200);
    expect(await acct.getPerson(row.id)).toMatchObject({ whatsappUserId: OTHER, whatsappLastMessageAt: NOW, telegramChatId: null, callConsent: 'none' });
    expect(whatsapp.sent.map((s) => [s.userId, s.message])).toEqual([[OTHER, { kind: 'text', body: WA_LINKED_PERSON }]]);
    expect(repo.events.filter((e) => e.type === 'wa_linked').map((e) => [e.accountId, e.payload])).toEqual([[acct.accountId, { kind: 'person', id: row.id }]]);
    expect(telegram.sent).toEqual([]);
  });

  it('links an alert contact', async () => {
    const { row, code } = await linkNew('alert_contact');
    await send(text(OTHER, code));
    expect(await acct.getAlertContact(row.id)).toMatchObject({ whatsappUserId: OTHER });
    expect(texts()).toEqual([WA_LINKED_ALERT]);
  });

  it('a used, old or unknown code gets "expired"; other texts get no answer', async () => {
    const { code } = await linkNew();
    await send(text(OTHER, code));
    await send(text('AE.3', code), text('AE.3', linkText('nope')), text('AE.3', 'hello'), msg('AE.3', { type: 'image', image: {} }));
    expect(texts()).toEqual([WA_LINKED_PERSON, LINK_INVALID, LINK_INVALID]);
  });

  it('the same WhatsApp for a second person of the family is refused with a clear text, and not tried again', async () => {
    const { row, code } = await linkNew();
    expect((await send(text(MUM, code))).status).toBe(200);
    expect(texts()).toEqual([WA_ALREADY_LINKED]);
    expect((await acct.getPerson(row.id))!.whatsappUserId ?? null).toBeNull();
    expect((await acct.getPerson(person.id))!.whatsappUserId).toBe(MUM);
  });

  it('a person on Telegram who agreed to calls and moves to WhatsApp: no Telegram link and no consent any more', async () => {
    const { row, code } = await linkNew();
    await acct.updatePerson(row.id, { telegramChatId: 5, callConsent: 'yes', callConsentAt: NOW });
    await send(text(OTHER, code));
    expect(await acct.getPerson(row.id)).toMatchObject({ whatsappUserId: OTHER, telegramChatId: null, callConsent: 'none', callConsentAt: null });
  });

  it("the answer carries the sender's own number from the event, not the saved one; it is not stored", async () => {
    const { row, code } = await linkNew();
    await send(text(OTHER, code));
    await send({ ...text(OTHER, linkText('nope')), from: undefined });
    expect(whatsapp.sent.map((s) => s.phone)).toEqual(['971500000000', undefined]);
    expect((await acct.getPerson(row.id))!.phone).toBe('+971500000009');
  });

  it('a failed answer does not undo the link', async () => {
    const { row, code } = await linkNew();
    whatsapp.failNext = new Error('down');
    expect((await send(text(OTHER, code))).status).toBe(200);
    expect((await acct.getPerson(row.id))!.whatsappUserId).toBe(OTHER);
  });
});

describe('STOP', () => {
  it.each(['STOP', 'stop', ' Stop. '])('"%s" ends every link of this WhatsApp, in all families, and says so', async (word) => {
    const b = await family(MUM, 'Gran');
    const c = await acct.createAlertContact({ name: 'Also Mum' });
    repo.alertContacts.get(c.id)!.whatsappUserId = MUM;
    const stays = await family(OTHER, 'Dad');
    await send(text(MUM, word));
    expect((await acct.getPerson(person.id))!.whatsappUserId ?? null).toBeNull();
    expect((await b.acct.getPerson(b.person.id))!.whatsappUserId ?? null).toBeNull();
    expect((await acct.getAlertContact(c.id))!.whatsappUserId ?? null).toBeNull();
    expect((await stays.acct.getPerson(stays.person.id))!.whatsappUserId).toBe(OTHER);
    expect(texts()).toEqual([WA_STOPPED]);
    expect(repo.events.filter((e) => e.type === 'wa_unlinked').map((e) => e.accountId).sort()).toEqual([acct.accountId, acct.accountId, b.person.accountId].sort());
  });

  it('a sentence with the word in it is not STOP; a stranger who writes STOP gets no answer', async () => {
    await send(text(MUM, 'please do not stop'), text('AE.3', 'STOP'));
    expect((await acct.getPerson(person.id))!.whatsappUserId).toBe(MUM);
    expect(whatsapp.sent).toEqual([]);
  });
});

describe('Taken and Later', () => {
  it.each([
    ['a normal message', tap],
    ['a template', tapTemplate],
  ])('Taken on %s confirms, logs it and gives one short answer', async (_name, press) => {
    await send(press(MUM, takenCallback(reminder.id)));
    expect((await repo.getDoses([dose.id]))[0]).toMatchObject({ status: 'taken', confirmedVia: 'whatsapp', confirmedAt: NOW });
    expect(whatsapp.sent.map((s) => [s.userId, s.message])).toEqual([[MUM, { kind: 'text', body: 'Thanks! ✅ Taken at 14:00: Mum pill.' }]]);
    expect((await repo.listEvents(dose.id)).map((e) => [e.type, e.payload])).toEqual([['wa_button', { kind: 'taken' }]]);
  });

  it('a second tap changes nothing and says it was already taken', async () => {
    await send(tap(MUM, takenCallback(reminder.id)));
    await send(tap(MUM, takenCallback(reminder.id)));
    expect(texts().at(-1)).toBe(WA_ALREADY_TAKEN);
    expect((await repo.listEvents(dose.id)).filter((e) => e.type === 'wa_button')).toHaveLength(1);
  });

  it('Later answers with the wait and changes nothing', async () => {
    await send(tap(MUM, laterCallback(reminder.id)));
    expect(texts()).toEqual(["OK. I'll remind you again in 30 minutes."]);
    expect(await status()).toBe('pending');
    expect((await repo.listEvents(dose.id)).map((e) => e.payload)).toEqual([{ kind: 'later' }]);
  });

  it('Later promises nothing when no reminder will come: the dose is already taken, or missed', async () => {
    await repo.updateDose(dose.id, { status: 'taken' });
    await send(tap(MUM, laterCallback(reminder.id)));
    await repo.updateDose(dose.id, { status: 'missed' });
    await send(tap(MUM, laterCallback(reminder.id)));
    expect(texts()).toEqual([WA_ALREADY_TAKEN, WA_REMINDERS_ENDED]);
  });

  it('the medicine was deleted: says so', async () => {
    await acct.deleteMedicine(dose.medicineId);
    await send(tap(MUM, takenCallback(reminder.id)));
    expect(texts()).toEqual([MEDICINE_REMOVED]);
  });

  it('only the person who got the reminder can answer it: another user, a Telegram reminder, a call and garbage do nothing', async () => {
    const make = (channel: 'telegram' | 'call') => repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [dose.id], channel, telegramChatId: 5 });
    const [tg, call] = [await make('telegram'), await make('call')];
    await send(
      tap(OTHER, takenCallback(reminder.id)),
      tap(MUM, takenCallback(tg.id)),
      tap(MUM, takenCallback(call.id)),
      tap(MUM, takenCallback(9999)),
      tap(MUM, 'garbage'),
      tap(MUM, `cy:${person.id}:1`),
    );
    expect(await status()).toBe('pending');
    expect(whatsapp.sent).toEqual([]);
    expect(repo.events).toEqual([]);
  });

  it('a call-consent button id on WhatsApp never gives consent', async () => {
    await acct.updatePerson(person.id, { callConsent: 'asked', callConsentAskedAt: NOW });
    await send(tap(MUM, `cy:${person.id}:${NOW.getTime() / 1000}`));
    expect(await acct.getPerson(person.id)).toMatchObject({ callConsent: 'asked', callConsentAt: null });
  });

  it('one WhatsApp user in two families: Taken on the reminder of A confirms only the dose of A', async () => {
    const b = await family(MUM, 'Gran');
    await send(tap(MUM, takenCallback(reminder.id)));
    expect(await status()).toBe('taken');
    expect((await b.acct.getDose(b.dose.id))!.status).toBe('pending');
    expect(repo.events.every((e) => e.accountId === acct.accountId)).toBe(true);
  });
});

describe('the 24-hour window', () => {
  it('every message of a person opens it, with the time of the message, in all families', async () => {
    const b = await family(MUM, 'Gran');
    const at = new Date('2026-12-04T09:00:00Z');
    await send(text(MUM, 'hello', at));
    expect((await acct.getPerson(person.id))!.whatsappLastMessageAt).toEqual(at);
    expect((await b.acct.getPerson(b.person.id))!.whatsappLastMessageAt).toEqual(at);
  });
  it('a time in the future counts as now, and a broken time does not open it', async () => {
    await send({ ...text(MUM, 'a'), timestamp: 'soon' });
    expect((await acct.getPerson(person.id))!.whatsappLastMessageAt ?? null).toBeNull();
    await send(text(MUM, 'b', new Date('2026-12-09T09:00:00Z')));
    expect((await acct.getPerson(person.id))!.whatsappLastMessageAt).toEqual(NOW);
  });
});

describe('repeated events', () => {
  it('the same message again does nothing: no second answer, and a late STOP does not end a new link', async () => {
    const taken = tap(MUM, takenCallback(reminder.id));
    await send(taken);
    await send(taken);
    expect(whatsapp.sent).toHaveLength(1);

    const stop = text(MUM, 'STOP');
    await send(stop);
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'again', LATER);
    await send(text(MUM, linkText('again')));
    await send(stop);
    expect((await acct.getPerson(person.id))!.whatsappUserId).toBe(MUM);
  });

  it('a repeated link message does not say "expired"', async () => {
    await acct.setLinkToken({ kind: 'person', id: person.id }, 'again', LATER);
    const link = text(MUM, linkText('again'));
    await send(link);
    await send(link);
    expect(texts()).toEqual([WA_LINKED_PERSON]);
  });

  it('a database error answers 500, so WhatsApp sends it again, and then it works; the others in the same batch are done once', async () => {
    const b = await family(OTHER, 'Dad');
    const real = repo.getReminder.bind(repo);
    repo.getReminder = async (id) => {
      if (id === reminder.id) throw new Error('db down');
      return real(id);
    };
    const batch = [tap(MUM, takenCallback(reminder.id)), tap(OTHER, takenCallback(b.reminder.id))];
    expect((await send(...batch)).status).toBe(500);
    expect((await b.acct.getDose(b.dose.id))!.status).toBe('taken');
    repo.getReminder = real;
    expect((await send(...batch)).status).toBe(200);
    expect(await status()).toBe('taken');
    expect(whatsapp.sent.map((s) => s.userId)).toEqual([OTHER, MUM]);
  });

  it('the whole database is down for a moment: the tap is not counted as handled, and works when it comes again', async () => {
    const taken = tap(MUM, takenCallback(reminder.id));
    const down = async () => {
      throw new Error('db down');
    };
    const broken = Object.assign(Object.create(repo) as MemoryRepo, { getReminder: down, saveWhatsappEvent: down });
    app = whatsappRoutes({ ...deps, repo: broken });
    expect((await send(taken)).status).toBe(500);
    app = whatsappRoutes(deps);
    expect((await send(taken)).status).toBe(200);
    expect(await status()).toBe('taken');
  });

  it('a copy that comes while the first is still being handled is asked to come again, and the work is done once', async () => {
    const taken = tap(MUM, takenCallback(reminder.id));
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    const real = repo.getReminder.bind(repo);
    repo.getReminder = async (id) => {
      await wait;
      return real(id);
    };
    const first = send(taken);
    await new Promise((r) => setTimeout(r, 5));
    expect((await send(taken)).status).toBe(500);
    go();
    expect((await first).status).toBe(200);
    expect((await send(taken)).status).toBe(200);
    expect(whatsapp.sent).toHaveLength(1);
  });

  it('only saving "handled" fails: it is not asked for again, so there is no second answer', async () => {
    repo.saveWhatsappEvent = async () => {
      throw new Error('db down');
    };
    expect((await send(tap(MUM, takenCallback(reminder.id)))).status).toBe(200);
    expect(await status()).toBe('taken');
  });

  it('keeps only a hash of the message id (the id can hold the phone number)', async () => {
    const m = text(MUM, 'hello');
    await send(m);
    const [key] = [...repo.whatsappEvents.keys()];
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('a changed phone number', () => {
  it.each(['user_changed_number', 'user_changed_user_id'])('%s: the new WhatsApp id takes over, and the buttons still work', async (type) => {
    await send({ id: 'wamid.sys', timestamp: '1', type: 'system', system: { type, user_id: 'AE.new', previous_user_id: MUM } });
    expect((await acct.getPerson(person.id))!.whatsappUserId).toBe('AE.new');
    await send(tap('AE.new', takenCallback(reminder.id)));
    expect(await status()).toBe('taken');
  });
});

describe('other events', () => {
  it('a message for another phone number of the same business is ignored', async () => {
    await post({ messages: [tap(MUM, takenCallback(reminder.id))] }, 'other-number');
    expect(await status()).toBe('pending');
  });
  it('a message without a WhatsApp user id, other fields and empty bodies are ignored with 200', async () => {
    const { from_user_id: _, ...noUser } = tap(MUM, takenCallback(reminder.id));
    expect((await send(noUser as Inbound)).status).toBe(200);
    for (const raw of ['{}', '[]', 'null', '{"entry":[{}]}', '{"entry":[{"changes":[{"field":"messages"}]}]}', 'not json']) expect((await postRaw(raw)).status).toBe(200);
    expect(await status()).toBe('pending');
  });
  it('the user id may come only in the contacts part', async () => {
    const { from_user_id: _, ...noUser } = tap(MUM, takenCallback(reminder.id));
    await post({ contacts: [{ user_id: MUM }], messages: [noUser] });
    expect(await status()).toBe('taken');
  });
  it('the log never holds a phone number, a user id or a text', async () => {
    whatsapp.failNext = new Error('down');
    const { from_user_id: _, ...noUser } = text(MUM, 'secret words');
    await send(tap(MUM, takenCallback(reminder.id)), text(MUM, 'secret words'), noUser as Inbound, text(MUM, 'STOP'));
    expect(logs.join('\n')).not.toMatch(/971500000000|AE\.1001|secret words/);
  });
});
