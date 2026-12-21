import { beforeEach, describe, expect, it } from 'vitest';
import { askConsent, handleConsentAnswer } from '../src/consent.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { CONSENT_NO, CONSENT_YES, consentQuestion } from '../src/domain/messages.js';
import type { AccountRepo, Deps, Person } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');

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
        buttons: [[{ text: 'Yes', callbackData: `cy:${person.id}` }, { text: 'No', callbackData: `cn:${person.id}` }]],
      },
    ]);
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('asked');
    expect(after.callConsentAskedAt).toEqual(NOW);
    expect((await acct.countEventsSince('consent_asked', new Date(0)))).toBe(1);
  });
});

describe('handleConsentAnswer', () => {
  beforeEach(async () => {
    await repo.updatePerson(person.id, { telegramChatId: 555, callConsent: 'asked' });
  });

  it('Yes from the person own chat: consent yes, time set, reply, message edited without buttons', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}`, chatId: 555, messageId: 42 }, deps);
    const after = (await repo.getPerson(person.id))!;
    expect(after.callConsent).toBe('yes');
    expect(after.callConsentAt).toEqual(NOW);
    expect(tg.sent).toEqual([
      { kind: 'answer', callbackQueryId: 'cq1', text: CONSENT_YES },
      { kind: 'edit', chatId: 555, messageId: 42, text: CONSENT_YES, isCaption: false },
    ]);
    expect(await acct.countEventsSince('consent_answer', new Date(0))).toBe(1);
  });

  it('No: consent no and the No reply', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cn:${person.id}`, chatId: 555, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('no');
    expect(tg.sent[0]).toEqual({ kind: 'answer', callbackQueryId: 'cq1', text: CONSENT_NO });
  });

  it('a button pressed from another chat is ignored', async () => {
    await handleConsentAnswer({ id: 'cq1', data: `cy:${person.id}`, chatId: 111, messageId: 42 }, deps);
    expect((await repo.getPerson(person.id))!.callConsent).toBe('asked');
    expect(tg.sent).toEqual([{ kind: 'answer', callbackQueryId: 'cq1', text: undefined }]);
  });
});
