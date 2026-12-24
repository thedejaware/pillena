import { beforeEach, describe, expect, it } from 'vitest';
import { askConsent, handleConsentAnswer, handleSharedPhone, type SharedPhone } from '../src/consent.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import {
  BUTTON_SHARE_PHONE,
  CONSENT_NEXT_STEP,
  CONSENT_NO,
  CONSENT_YES,
  PHONE_NOT_OWN,
  consentQuestion,
  phoneDifferentText,
  sharePhoneText,
} from '../src/domain/messages.js';
import type { AccountRepo, Deps, Person } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const V = NOW.getTime() / 1000;

let repo: MemoryRepo;
let acct: AccountRepo;
let tg: FakeTelegram;
let deps: Deps;
let person: Person;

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
});

describe('askConsent', () => {
  it('returns false and sends nothing when the person is not linked', async () => {
    expect(await askConsent(person, deps)).toBe(false);
    expect(tg.sent).toHaveLength(0);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('none');
  });

  it('sends the question with Yes / No buttons, marks asked and logs an event', async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555 });
    const linked = (await repo.getPerson(person.id))!;
    expect(await askConsent(linked, deps)).toBe(true);
    expect(tg.sent).toEqual([
      {
        kind: 'message',
        chatId: 555,
        messageId: 1000,
        text: consentQuestion('+971500000000'),
        buttons: [[{ text: 'Yes', callbackData: `cy:${person.id}:${V}` }, { text: 'No', callbackData: `cn:${person.id}:${V}` }]],
      },
    ]);
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('asked');
    expect(after.callConsentAskedAt).toEqual(NOW);
    expect((await acct.countEventsSince('consent_asked', new Date(0)))).toBe(1);
  });

  it('marks asked BEFORE sending, so a fast Yes is not overwritten', async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555 });
    const linked = (await repo.getPerson(person.id))!;
    let stateAtSend = '';
    const send = tg.sendMessage.bind(tg);
    tg.sendMessage = async (...a: Parameters<typeof send>) => {
      stateAtSend = (await repo.getPerson(person.id))!.callConsent;
      return send(...a);
    };
    await askConsent(linked, deps);
    expect(stateAtSend).toBe('asked');
  });

  it('a failed send puts the old consent state back and returns false', async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555, callConsent: 'no', callConsentAskedAt: new Date('2026-12-01T00:00:00Z') });
    const linked = (await repo.getPerson(person.id))!;
    tg.failNext = new Error('boom');
    expect(await askConsent(linked, deps)).toBe(false);
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('no');
    expect(after.callConsentAskedAt).toEqual(new Date('2026-12-01T00:00:00Z'));
  });
});

describe('handleConsentAnswer', () => {
  beforeEach(async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555, callConsent: 'asked', callConsentAskedAt: NOW });
  });

  it('an old question (version does not match) is ignored', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}:${V - 60}`, chatId: 555, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: 'This question is out of date.' }]);
  });

  it('an answer when the state is not asked is ignored', async () => {
    await repo.updatePerson(person.id, { callConsent: 'none', callConsentAskedAt: null });
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}:${V}`, chatId: 555, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('none');
  });

  it('Yes from the person own chat: not agreed yet, the bot asks for the phone number with the share button', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}:${V}`, chatId: 555, messageId: 42 }, deps);
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('asked');
    expect(after.callConsentAt).toEqual(NOW);
    expect(tg.sent).toEqual([
      { kind: 'answer', callbackQueryId: 'cq1', text: CONSENT_NEXT_STEP },
      { kind: 'message', chatId: 555, messageId: 1000, text: sharePhoneText('+971500000000'), buttons: undefined, sharePhoneButton: BUTTON_SHARE_PHONE },
      { kind: 'edit', chatId: 555, messageId: 42, text: CONSENT_NEXT_STEP, isCaption: false },
    ]);
    expect(await acct.countEventsSince('consent_answer', new Date(0))).toBe(1);
  });

  it('the share message fails to send: the Yes / No buttons stay, so Yes can be tapped again', async () => {
    tg.failNext = new Error('boom');
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}:${V}`, chatId: 555, messageId: 42 }, deps);
    expect(tg.sent.map((s) => s.kind)).toEqual(['answer']);
    await handleConsentAnswer({ id: 'cq2', data: `cy:${person.id}:${V}`, chatId: 555, messageId: 42 }, deps);
    expect(tg.sent.map((s) => s.kind)).toEqual(['answer', 'answer', 'message', 'edit']);
  });

  it('No: consent no and the No reply', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cn:${person.id}:${V}`, chatId: 555, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('no');
    expect(tg.sent[0]).toEqual({ kind: 'answer', callbackQueryId: 'cq1', text: CONSENT_NO });
  });

  it('a button pressed from another chat is ignored', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}:${V}`, chatId: 111, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: undefined }]);
  });
});

describe('handleSharedPhone', () => {
  const share = (over: Partial<SharedPhone> = {}) => handleSharedPhone({ chatId: 555, fromId: 555, contactUserId: 555, phoneNumber: '971500000000', ...over }, deps);
  const consent = async () => (await repo.getPerson(person.id))!.callConsent;

  beforeEach(async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555, callConsent: 'asked', callConsentAskedAt: NOW, callConsentAt: NOW });
  });

  it.each(['971500000000', '+971500000000', '+971 50 000 0000'])('the same number (%s) turns calls on and removes the button', async (phoneNumber) => {
    await share({ phoneNumber });
    expect(await consent()).toBe('yes');
    expect(tg.sent).toMatchObject([{ kind: 'message', chatId: 555, text: CONSENT_YES, removeKeyboard: true }]);
  });

  it('a different number keeps calls off, says why, and the shared number is not saved in the event', async () => {
    await share({ phoneNumber: '971509999999' });
    expect(await consent()).toBe('asked');
    expect(tg.sent).toMatchObject([{ kind: 'message', chatId: 555, text: phoneDifferentText('+971500000000'), removeKeyboard: true }]);
    expect(JSON.stringify(repo.events)).not.toContain('971509999999');
  });

  it.each([777, undefined])('a contact card of someone else (user %s) never counts, even with the right number', async (contactUserId) => {
    await share({ contactUserId });
    expect(await consent()).toBe('asked');
    expect(tg.sent).toMatchObject([{ kind: 'message', chatId: 555, text: PHONE_NOT_OWN, sharePhoneButton: BUTTON_SHARE_PHONE }]);
  });

  it('sharing without a Yes first does nothing', async () => {
    await repo.updatePerson(person.id, { callConsentAt: null });
    await share();
    expect(await consent()).toBe('asked');
    expect(tg.sent).toHaveLength(0);
  });
});
