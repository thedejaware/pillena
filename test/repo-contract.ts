/**
 * One behaviour contract for every Repo. Run against MemoryRepo always,
 * and against SupabaseRepo when a test database is configured.
 * `makeRepo` returns a fresh repo and a cleanup function that removes what the tests created.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedAccount } from '../src/fakes.js';
import { AlreadyLinkedError, type Account, type AccountRepo, type Repo } from '../src/types.js';

export interface RepoHarness {
  repo: Repo;
  cleanup(): Promise<void>;
}

const LADDER = { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true };
const d = (iso: string) => new Date(iso);
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

export function runRepoContract(name: string, makeRepo: () => Promise<RepoHarness>, opts: { skip?: boolean } = {}) {
  describe.skipIf(opts.skip)(`Repo contract: ${name}`, () => {
    let h: RepoHarness;
    let repo: Repo;
    let acct: AccountRepo;
    let account: Account;
    beforeEach(async () => {
      h = await makeRepo();
      repo = h.repo;
      const s = await seedAccount(repo);
      acct = s.repo;
      account = s.account;
    });
    afterEach(async () => {
      await h.cleanup();
    });

    async function seed(a: AccountRepo = acct) {
      const person = await a.createPerson({ name: 'Contract Mum', phone: '+971500000001' });
      const medicine = await a.createMedicine({ personId: person.id, nickname: 'morning pill' });
      const schedule = await a.createSchedule({ medicineId: medicine.id, schedule: { kind: 'fixed', times: ['08:00', '20:30'] }, ladder: LADDER });
      return { person, medicine, schedule };
    }
    const newDose = (s: Awaited<ReturnType<typeof seed>>, iso: string) => ({
      accountId: s.person.accountId,
      scheduleId: s.schedule.id,
      medicineId: s.medicine.id,
      personId: s.person.id,
      dueAt: d(iso),
    });

    describe('accounts and plans', () => {
      it('getAccount returns the plan limits (super_admin for the seeded account)', async () => {
        expect(await acct.getAccount()).toMatchObject({ id: account.id, callMinutesPerMonth: 15, maxPeople: 5, plan: { id: 'super_admin' } });
      });

      it('free has calls off, calls_10 gives 60 minutes and 10 people, and setAccountPlan changes both at once', async () => {
        const free = await seedAccount(repo, { planId: 'free' });
        expect(free.account).toMatchObject({ callMinutesPerMonth: 0, maxPeople: 5 });
        const up = await repo.setAccountPlan(free.account.id, 'calls_10');
        expect(up).toMatchObject({ callMinutesPerMonth: 60, maxPeople: 10, plan: { id: 'calls_10' } });
        expect(await free.repo.getAccount()).toMatchObject({ callMinutesPerMonth: 60, maxPeople: 10 });
        expect(await repo.getAccount(free.account.id)).toMatchObject({ callMinutesPerMonth: 60 });
      });

      it('setAccountPlan rejects an unknown plan', async () => {
        await expect(repo.setAccountPlan(account.id, 'gold')).rejects.toThrow();
      });

      it('creating an account twice for one login returns the same account', async () => {
        const first = await seedAccount(repo, { authUserId: '11111111-1111-4111-8111-111111111111' });
        const again = await repo.createAccountWithOwner({
          authUserId: '11111111-1111-4111-8111-111111111111',
          email: 'other@example.com',
          timezone: 'Asia/Dubai',
          planId: 'free',
        });
        expect(again.created).toBe(false);
        expect(again.account.id).toBe(first.account.id);
        expect(await repo.findAccountByAuthUserId('11111111-1111-4111-8111-111111111111')).toEqual({ account: first.account, carer: first.carer });
        expect((await repo.findOwnerByEmail(first.carer.email))?.account.id).toBe(first.account.id);
      });
    });

    describe('one account never sees another', () => {
      it('hides, refuses to change and refuses to link rows of another account', async () => {
        const a = await seed();
        const other = await seedAccount(repo);
        const b = other.repo;
        const ac = await acct.createAlertContact({ name: 'Contract Alert A' });
        await repo.insertDoses([newDose(a, '2026-12-05T04:00:00Z')]);
        const [dose] = await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));

        expect(await b.getPerson(a.person.id)).toBeNull();
        expect(await b.getMedicine(a.medicine.id)).toBeNull();
        expect(await b.getSchedule(a.schedule.id)).toBeNull();
        expect(await b.getDose(dose!.id)).toBeNull();
        expect(await b.getAlertContact(ac.id)).toBeNull();
        expect(await b.listPeople()).toEqual([]);
        expect(await b.listAlertContacts()).toEqual([]);
        expect(await b.listMedicines(a.person.id)).toEqual([]);
        expect(await b.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'))).toEqual([]);

        expect(await b.updatePerson(a.person.id, { name: 'x' })).toBeNull();
        expect(await b.updateMedicine(a.medicine.id, { nickname: 'x' })).toBeNull();
        expect(await b.updateSchedule(a.schedule.id, { active: false })).toBeNull();
        expect((await acct.getPerson(a.person.id))!.name).toBe('Contract Mum');
        expect((await acct.getMedicine(a.medicine.id))!.nickname).toBe('morning pill');
        expect((await acct.getSchedule(a.schedule.id))!.active).toBe(true);

        expect(await b.deleteAlertContact(ac.id)).toBe(false);
        expect(await acct.getAlertContact(ac.id)).not.toBeNull();
        expect(await b.deleteMedicine(a.medicine.id)).toBe(false);
        expect(await acct.getMedicine(a.medicine.id)).not.toBeNull();
        expect(await acct.getSchedule(a.schedule.id)).not.toBeNull();
        expect(await acct.getDose(dose!.id)).not.toBeNull();
        expect(await b.setLinkToken({ kind: 'person', id: a.person.id }, 'xtok', d('2026-12-05T10:00:00Z'))).toBe(false);

        await expect(b.createMedicine({ personId: a.person.id, nickname: 'x' })).rejects.toThrow();
        await expect(b.createSchedule({ medicineId: a.medicine.id, schedule: { kind: 'fixed', times: ['09:00'] }, ladder: LADDER })).rejects.toThrow();
      });

      it('counts call seconds, alert contacts and events per account', async () => {
        const a = await seed();
        const other = await seedAccount(repo);
        const b = await seed(other.repo);
        const before = new Date(Date.now() - 1000);
        const ca = await repo.createReminder({ accountId: account.id, personId: a.person.id, doseIds: [], channel: 'call' });
        const cb = await repo.createReminder({ accountId: other.account.id, personId: b.person.id, doseIds: [], channel: 'call' });
        await repo.updateReminder(ca.id, { callSeconds: 40 });
        await repo.updateReminder(cb.id, { callSeconds: 25 });
        expect(await repo.callSecondsSince(account.id, before)).toBe(40);
        expect(await repo.callSecondsSince(other.account.id, before)).toBe(25);
        expect(await acct.callSecondsSince(before)).toBe(40);

        await acct.createAlertContact({ name: 'Contract Alert A' });
        expect(await repo.listAlertContacts(other.account.id)).toEqual([]);
        expect(await repo.listAlertContacts(account.id)).toHaveLength(1);

        await repo.addEvent({ accountId: account.id, type: 'test_call' });
        await repo.addEvent({ accountId: other.account.id, type: 'test_call' });
        await repo.addEvent({ accountId: other.account.id, type: 'test_call' });
        expect(await acct.countEventsSince('test_call', before)).toBe(1);
        expect(await other.repo.countEventsSince('test_call', before)).toBe(2);
        await acct.addEvent({ type: 'consent_asked', payload: { personId: a.person.id } });
        expect(await acct.countEventsSince('consent_asked', before, a.person.id)).toBe(1);
        expect(await acct.countEventsSince('consent_asked', before, b.person.id)).toBe(0);
      });

      it('the same Telegram chat id can link a person in two accounts, but not two people in one account', async () => {
        const a = await acct.createPerson({ name: 'Contract A1', phone: '+971500000021' });
        const a2 = await acct.createPerson({ name: 'Contract A2', phone: '+971500000022' });
        const other = await seedAccount(repo);
        const b = await other.repo.createPerson({ name: 'Contract B1', phone: '+971500000023' });
        const exp = d('2026-12-05T10:00:00Z');
        const now = d('2026-12-05T09:00:00Z');
        await acct.setLinkToken({ kind: 'person', id: a.id }, 'xchat-a', exp);
        await other.repo.setLinkToken({ kind: 'person', id: b.id }, 'xchat-b', exp);
        await acct.setLinkToken({ kind: 'person', id: a2.id }, 'xchat-a2', exp);
        expect(await repo.consumeLinkToken('xchat-a', 888001, now)).toMatchObject({ kind: 'person', id: a.id, accountId: account.id });
        expect(await repo.consumeLinkToken('xchat-b', 888001, now)).toMatchObject({ kind: 'person', id: b.id, accountId: other.account.id });
        await expect(repo.consumeLinkToken('xchat-a2', 888001, now)).rejects.toThrow();
      });
    });

    describe('people', () => {
      it('creates with defaults and reads back', async () => {
        const p = await acct.createPerson({ name: 'Contract A', phone: '+971500000002' });
        expect(p).toMatchObject({
          accountId: account.id,
          name: 'Contract A',
          phone: '+971500000002',
          telegramChatId: null,
          timezone: 'Asia/Dubai',
          active: true,
          callConsent: 'none',
          callConsentAt: null,
          callConsentAskedAt: null,
        });
        expect(await acct.getPerson(p.id)).toEqual(p);
        expect(await repo.getPerson(p.id)).toEqual(p);
        expect(await acct.countPeople()).toBe(1);
      });

      it('creates with all options', async () => {
        const p = await acct.createPerson({
          name: 'Contract B',
          phone: '+971500000003',
          timezone: 'Europe/London',
          active: false,
        });
        expect(p).toMatchObject({ timezone: 'Europe/London', active: false });
        expect(await acct.getPerson(p.id)).toEqual(p);
      });

      it('returns null for an unknown id', async () => {
        expect(await acct.getPerson(UNKNOWN)).toBeNull();
      });

      it('updates only the given fields', async () => {
        const p = await acct.createPerson({ name: 'Contract C', phone: '+971500000004' });
        const u = await acct.updatePerson(p.id, { name: 'Contract C2', telegramChatId: 4242 });
        expect(u).toMatchObject({ name: 'Contract C2', phone: '+971500000004', telegramChatId: 4242 });
        const cleared = await acct.updatePerson(p.id, { telegramChatId: null });
        expect(cleared).toMatchObject({ telegramChatId: null, name: 'Contract C2' });
      });

      it('update with an empty patch returns the person unchanged', async () => {
        const p = await acct.createPerson({ name: 'Contract D', phone: '+971500000005' });
        expect(await acct.updatePerson(p.id, {})).toEqual(p);
      });

      it('update of an unknown person returns null (account) or throws (system)', async () => {
        expect(await acct.updatePerson(UNKNOWN, { name: 'x' })).toBeNull();
        await expect(repo.updatePerson(UNKNOWN, { name: 'x' })).rejects.toThrow();
      });

      it('deletePerson removes the person and everything of theirs, and nothing of another person', async () => {
        const s = await seed();
        const keep = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(keep, '2026-12-05T04:00:00Z')]);
        const doses = await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        const gone = doses.find((x) => x.personId === s.person.id)!;
        const kept = doses.find((x) => x.personId === keep.person.id)!;
        const reminder = await repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: [gone.id], channel: 'telegram' });
        await acct.addEvent({ doseId: gone.id, type: 'tg_sent' });
        await acct.updatePerson(s.person.id, { telegramChatId: 888020 });
        await acct.setLinkToken({ kind: 'person', id: s.person.id }, 'ctok-removed', d('2026-12-05T10:00:00Z'));

        expect(await acct.deletePerson(s.person.id)).toBe(true);
        // The Telegram link is gone: an unused code is dead, and the chat is free for another person.
        expect(await repo.consumeLinkToken('ctok-removed', 888021, d('2026-12-05T09:00:00Z'))).toBeNull();
        await acct.setLinkToken({ kind: 'person', id: keep.person.id }, 'ctok-kept', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-kept', 888020, d('2026-12-05T09:00:00Z'))).toMatchObject({ id: keep.person.id });
        expect(await acct.deletePerson(s.person.id)).toBe(false);
        expect(await acct.getPerson(s.person.id)).toBeNull();
        expect(await acct.getMedicine(s.medicine.id)).toBeNull();
        expect(await acct.getSchedule(s.schedule.id)).toBeNull();
        expect(await acct.getDose(gone.id)).toBeNull();
        expect(await acct.listEvents(gone.id)).toEqual([]);
        expect(await repo.getReminder(reminder.id)).toBeNull();

        expect(await acct.countPeople()).toBe(1);
        expect(await acct.getSchedule(keep.schedule.id)).not.toBeNull();
        expect(await acct.getDose(kept.id)).not.toBeNull();
      });

      it('confirmSharedPhone turns calls on only for people of this chat who said Yes and have this number', async () => {
        const at = d('2026-12-05T10:00:00Z');
        const waiting = { telegramChatId: 888010, callConsent: 'asked' as const, callConsentAt: at };
        const make = async (a: AccountRepo, phone: string, patch: object) => (await a.updatePerson((await a.createPerson({ name: 'Contract P', phone })).id, patch))!;
        const other = await seedAccount(repo);
        const third = await seedAccount(repo);
        const same = await make(acct, '+971500000020', waiting);
        const otherPhone = await make(other.repo, '+971500000021', waiting);
        const noYes = await make(third.repo, '+971500000020', { ...waiting, callConsentAt: null });
        const otherChat = await make(acct, '+971500000020', { ...waiting, telegramChatId: 888011 });

        const ids = (await repo.listPeopleWaitingForPhone(888010)).map((p) => p.id).sort();
        expect(ids).toEqual([same.id, otherPhone.id].sort());

        const now = d('2026-12-05T11:00:00Z');
        expect((await repo.confirmSharedPhone(888010, '+971500000020', now)).map((p) => p.id)).toEqual([same.id]);
        expect(await acct.getPerson(same.id)).toMatchObject({ callConsent: 'yes', callConsentAt: now });
        for (const p of [otherPhone, noYes, otherChat]) expect((await repo.getPerson(p.id))!.callConsent).toBe('asked');
      });

      it('lists the people of the account', async () => {
        const p = await acct.createPerson({ name: 'Contract E', phone: '+971500000006' });
        expect((await acct.listPeople()).some((x) => x.id === p.id)).toBe(true);
      });
    });

    describe('alert contacts and linking', () => {
      it('creates, lists and deletes alert contacts', async () => {
        const a = await acct.createAlertContact({ name: 'Contract Alert' });
        expect(a).toMatchObject({ accountId: account.id, name: 'Contract Alert', telegramChatId: null });
        expect((await acct.listAlertContacts()).some((x) => x.id === a.id)).toBe(true);
        expect(await acct.getAlertContact(a.id)).toEqual(a);
        expect(await acct.deleteAlertContact(a.id)).toBe(true);
        expect((await acct.listAlertContacts()).some((x) => x.id === a.id)).toBe(false);
      });

      it('links a person with a one-time token', async () => {
        const p = await acct.createPerson({ name: 'Contract F', phone: '+971500000007' });
        expect(await acct.setLinkToken({ kind: 'person', id: p.id }, 'ctok-person-1', d('2026-12-05T10:00:00Z'))).toBe(true);
        const t = await repo.consumeLinkToken('ctok-person-1', 555001, d('2026-12-05T09:00:00Z'));
        expect(t).toEqual({ kind: 'person', id: p.id, name: 'Contract F', accountId: account.id });
        expect((await acct.getPerson(p.id))!.telegramChatId).toBe(555001);
      });

      it('links an alert contact with a one-time token', async () => {
        const a = await acct.createAlertContact({ name: 'Contract Alert 2' });
        await acct.setLinkToken({ kind: 'alert_contact', id: a.id }, 'ctok-alert-1', d('2026-12-05T10:00:00Z'));
        const t = await repo.consumeLinkToken('ctok-alert-1', 555002, d('2026-12-05T09:00:00Z'));
        expect(t).toEqual({ kind: 'alert_contact', id: a.id, name: 'Contract Alert 2', accountId: account.id });
        const saved = (await acct.listAlertContacts()).find((x) => x.id === a.id);
        expect(saved!.telegramChatId).toBe(555002);
      });

      it('a token works once only', async () => {
        const p = await acct.createPerson({ name: 'Contract G', phone: '+971500000008' });
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'ctok-once', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-once', 555003, d('2026-12-05T09:00:00Z'))).not.toBeNull();
        expect(await repo.consumeLinkToken('ctok-once', 555004, d('2026-12-05T09:00:00Z'))).toBeNull();
        expect((await acct.getPerson(p.id))!.telegramChatId).toBe(555003);
      });

      it('an expired token does not link, and is gone', async () => {
        const p = await acct.createPerson({ name: 'Contract H', phone: '+971500000009' });
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'ctok-old', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-old', 555005, d('2026-12-05T10:00:00Z'))).toBeNull();
        expect((await acct.getPerson(p.id))!.telegramChatId).toBeNull();
        expect(await repo.consumeLinkToken('ctok-old', 555005, d('2026-12-05T09:00:00Z'))).toBeNull();
      });

      it('an unknown token returns null', async () => {
        expect(await repo.consumeLinkToken('ctok-unknown', 555006, d('2026-12-05T09:00:00Z'))).toBeNull();
      });

      it('a new token replaces the old one for the same target', async () => {
        const p = await acct.createPerson({ name: 'Contract I', phone: '+971500000010' });
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'ctok-first', d('2026-12-05T10:00:00Z'));
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'ctok-second', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-first', 555007, d('2026-12-05T09:00:00Z'))).toBeNull();
        expect(await repo.consumeLinkToken('ctok-second', 555007, d('2026-12-05T09:00:00Z'))).not.toBeNull();
      });
    });

    describe('WhatsApp', () => {
      const EXP = d('2026-12-05T10:00:00Z');
      const NOW = d('2026-12-05T09:00:00Z');
      const SENT = d('2026-12-05T08:59:00Z');
      // Random, because a test database can hold rows of an earlier run that stopped halfway.
      const user = () => `AE.${Math.random().toString().slice(2)}`;
      const person = (a: AccountRepo, name = 'Contract W') => a.createPerson({ name, phone: '+971500000030' });
      async function link(a: AccountRepo, target: { kind: 'person' | 'alert_contact'; id: string }, userId: string) {
        const token = `wtok-${Math.random().toString(36).slice(2)}`;
        await a.setLinkToken(target, token, EXP);
        return repo.consumeWhatsappLinkToken(token, userId, SENT, NOW);
      }

      it('linking stores the user id as text with the message time, works once, and ends the Telegram link and the call consent', async () => {
        const u = user();
        const p = await person(acct);
        await acct.updatePerson(p.id, { telegramChatId: 888030, callConsent: 'yes', callConsentAt: NOW, callConsentAskedAt: NOW });
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'wtok-once', EXP);
        expect(await repo.consumeWhatsappLinkToken('wtok-once', u, SENT, NOW)).toEqual({ kind: 'person', id: p.id, name: 'Contract W', accountId: account.id });
        expect(await acct.getPerson(p.id)).toMatchObject({
          whatsappUserId: u,
          whatsappLastMessageAt: SENT,
          telegramChatId: null,
          callConsent: 'none',
          callConsentAt: null,
          callConsentAskedAt: null,
        });
        expect(await repo.consumeWhatsappLinkToken('wtok-once', u, SENT, NOW)).toBeNull();
      });

      it('links an alert contact; an expired or unknown code links nobody', async () => {
        const u = user();
        const c = await acct.createAlertContact({ name: 'Contract WA' });
        expect(await link(acct, { kind: 'alert_contact', id: c.id }, u)).toMatchObject({ kind: 'alert_contact', id: c.id, accountId: account.id });
        expect(await acct.getAlertContact(c.id)).toMatchObject({ whatsappUserId: u, telegramChatId: null });
        const p = await person(acct);
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'wtok-old', NOW);
        expect(await repo.consumeWhatsappLinkToken('wtok-old', user(), SENT, NOW)).toBeNull();
        expect(await repo.consumeWhatsappLinkToken('wtok-unknown', user(), SENT, NOW)).toBeNull();
        expect((await acct.getPerson(p.id))!.whatsappUserId ?? null).toBeNull();
      });

      it('linking Telegram again ends the WhatsApp link', async () => {
        const p = await person(acct);
        await link(acct, { kind: 'person', id: p.id }, user());
        await acct.setLinkToken({ kind: 'person', id: p.id }, 'wtok-back', EXP);
        expect(await repo.consumeLinkToken('wtok-back', 888031, NOW)).toMatchObject({ id: p.id });
        const after = (await acct.getPerson(p.id))!;
        expect(after.telegramChatId).toBe(888031);
        expect(after.whatsappUserId ?? null).toBeNull();
      });

      it('one WhatsApp user: two families are fine, two people in one family are refused with AlreadyLinkedError', async () => {
        const u = user();
        const other = await seedAccount(repo);
        const a = await person(acct);
        const b = await person(other.repo);
        expect(await link(acct, { kind: 'person', id: a.id }, u)).toMatchObject({ accountId: account.id });
        expect(await link(other.repo, { kind: 'person', id: b.id }, u)).toMatchObject({ accountId: other.account.id });
        const a2 = await person(acct, 'Contract W2');
        await expect(link(acct, { kind: 'person', id: a2.id }, u)).rejects.toBeInstanceOf(AlreadyLinkedError);
        expect((await acct.getPerson(a2.id))!.whatsappUserId ?? null).toBeNull();
      });

      it('remembers the last message time of a user everywhere, never goes back, and can forget it', async () => {
        const u = user();
        const other = await seedAccount(repo);
        const a = await person(acct);
        const c = await other.repo.createAlertContact({ name: 'Contract WA' });
        const stranger = await person(acct, 'Contract W3');
        await link(acct, { kind: 'person', id: a.id }, u);
        await link(other.repo, { kind: 'alert_contact', id: c.id }, u);
        await link(acct, { kind: 'person', id: stranger.id }, user());
        const later = d('2026-12-05T12:00:00Z');
        await repo.touchWhatsappUser(u, later);
        await repo.touchWhatsappUser(u, d('2026-12-05T11:00:00Z'));
        expect((await acct.getPerson(a.id))!.whatsappLastMessageAt).toEqual(later);
        expect((await other.repo.getAlertContact(c.id))!.whatsappLastMessageAt).toEqual(later);
        expect((await acct.getPerson(stranger.id))!.whatsappLastMessageAt).toEqual(SENT);
        await repo.closeWhatsappWindow(u);
        expect((await acct.getPerson(a.id))!.whatsappLastMessageAt ?? null).toBeNull();
        await repo.touchWhatsappUser(u, later);
        expect((await acct.getPerson(a.id))!.whatsappLastMessageAt).toEqual(later);
      });

      it('unlinking ends every link of this user and returns them; other users stay', async () => {
        const u = user();
        const a = await person(acct);
        const c = await acct.createAlertContact({ name: 'Contract WA' });
        const stays = await person(acct, 'Contract W4');
        await link(acct, { kind: 'person', id: a.id }, u);
        await link(acct, { kind: 'alert_contact', id: c.id }, u);
        await link(acct, { kind: 'person', id: stays.id }, user());
        const gone = await repo.unlinkWhatsappUser(u);
        expect(gone.map((t) => t.id).sort()).toEqual([a.id, c.id].sort());
        expect((await acct.getPerson(a.id))!.whatsappUserId ?? null).toBeNull();
        expect((await acct.getAlertContact(c.id))!.whatsappUserId ?? null).toBeNull();
        expect((await acct.getPerson(stays.id))!.whatsappUserId).toBeTruthy();
        expect(await repo.unlinkWhatsappUser(u)).toEqual([]);
      });

      it('a new user id (changed phone number) replaces the old one in links and sent reminders', async () => {
        const [old, fresh] = [user(), user()];
        const a = await person(acct);
        await link(acct, { kind: 'person', id: a.id }, old);
        const r = await repo.createReminder({ accountId: account.id, personId: a.id, doseIds: [], channel: 'whatsapp', whatsappUserId: old });
        expect(r).toMatchObject({ channel: 'whatsapp', whatsappUserId: old, telegramChatId: null });
        await repo.changeWhatsappUser(old, fresh);
        expect((await acct.getPerson(a.id))!.whatsappUserId).toBe(fresh);
        expect((await repo.getReminder(r.id))!.whatsappUserId).toBe(fresh);
      });

      it('a handled event is remembered until it is old; saving it twice is fine', async () => {
        const key = `contract-${Math.random()}`;
        expect(await repo.hasWhatsappEvent(key)).toBe(false);
        await repo.saveWhatsappEvent(key);
        await repo.saveWhatsappEvent(key);
        await repo.forgetOldWhatsappRows(new Date(Date.now() - 3600_000));
        expect(await repo.hasWhatsappEvent(key)).toBe(true);
        await repo.forgetOldWhatsappRows(new Date(Date.now() + 3600_000));
        expect(await repo.hasWhatsappEvent(key)).toBe(false);
      });

      it('an alert row waits for its time, and goes away with its contact or person', async () => {
        const s = await seed();
        const c = await acct.createAlertContact({ name: 'Contract WA' });
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')]);
        const [dose] = await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        const make = () => repo.createWhatsappAlert({ accountId: account.id, contactId: c.id, personId: s.person.id, doseIds: [dose!.id], kind: 'missed' });
        const row = await make();
        expect(row).toMatchObject({ accountId: account.id, contactId: c.id, personId: s.person.id, doseIds: [dose!.id], kind: 'missed', tries: 1, retryAt: null });
        const due = async (at: Date) => (await repo.listWhatsappAlertsDue(at)).filter((x) => x.accountId === account.id).map((x) => x.id);
        expect(await due(NOW)).toEqual([]);
        await repo.updateWhatsappAlert(row.id, { retryAt: NOW });
        expect(await due(SENT)).toEqual([]);
        expect(await due(NOW)).toEqual([row.id]);
        await repo.updateWhatsappAlert(row.id, { tries: 2, retryAt: null });
        expect(await repo.getWhatsappAlert(row.id)).toMatchObject({ tries: 2, retryAt: null });
        await acct.deleteAlertContact(c.id);
        expect(await repo.getWhatsappAlert(row.id)).toBeNull();

        const c2 = await acct.createAlertContact({ name: 'Contract WB' });
        const row2 = await repo.createWhatsappAlert({ accountId: account.id, contactId: c2.id, personId: s.person.id, doseIds: [dose!.id], kind: 'late_taken' });
        await acct.deletePerson(s.person.id);
        expect(await repo.getWhatsappAlert(row2.id)).toBeNull();
      });

      it('a dose can be confirmed by WhatsApp', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')]);
        const [dose] = await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        expect(await repo.updateDose(dose!.id, { status: 'taken', confirmedVia: 'whatsapp', confirmedAt: NOW })).toMatchObject({ confirmedVia: 'whatsapp' });
      });
    });

    describe('medicines', () => {
      it('creates with defaults, updates, and reads back', async () => {
        const p = await acct.createPerson({ name: 'Contract J', phone: '+971500000011' });
        const m = await acct.createMedicine({ personId: p.id, nickname: 'evening pill' });
        expect(m).toMatchObject({ accountId: account.id, personId: p.id, nickname: 'evening pill', active: true });
        const u = await acct.updateMedicine(m.id, { nickname: 'night pill', active: false });
        expect(u).toMatchObject({ nickname: 'night pill', active: false });
        expect(await acct.getMedicine(m.id)).toEqual(u);
        expect(await acct.getMedicine(UNKNOWN)).toBeNull();
      });

      it('deleteMedicine removes its schedules, doses and events, and nothing of another medicine', async () => {
        const s = await seed();
        const medicine = await acct.createMedicine({ personId: s.person.id, nickname: 'evening pill' });
        const schedule = await acct.createSchedule({ medicineId: medicine.id, schedule: { kind: 'fixed', times: ['08:00'] }, ladder: LADDER });
        const keep = { person: s.person, medicine, schedule };
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')]);
        await repo.insertDoses([newDose(keep, '2026-12-05T04:00:00Z')]);
        const doses = await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        const gone = doses.find((x) => x.medicineId === s.medicine.id)!;
        const kept = doses.find((x) => x.medicineId === medicine.id)!;
        const reminder = await repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: [gone.id, kept.id], channel: 'telegram' });
        for (const x of [gone, kept]) await acct.addEvent({ doseId: x.id, type: 'tg_sent' });

        expect(await acct.deleteMedicine(s.medicine.id)).toBe(true);
        expect(await acct.deleteMedicine(s.medicine.id)).toBe(false);
        expect(await acct.getMedicine(s.medicine.id)).toBeNull();
        expect(await acct.getSchedule(s.schedule.id)).toBeNull();
        expect(await acct.getDose(gone.id)).toBeNull();
        expect(await acct.listEvents(gone.id)).toEqual([]);

        expect((await acct.listMedicines(s.person.id)).map((m) => m.id)).toEqual([medicine.id]);
        expect(await acct.getSchedule(schedule.id)).not.toBeNull();
        expect((await repo.getDoses([gone.id, kept.id])).map((x) => x.id)).toEqual([kept.id]);
        expect(await acct.listEvents(kept.id)).toHaveLength(1);
        // The message stays: its buttons must still work for the other medicine.
        expect((await repo.getReminder(reminder.id))!.doseIds).toEqual([gone.id, kept.id]);
      });

      it('lists the medicines of one person only', async () => {
        const a = await acct.createPerson({ name: 'Contract K', phone: '+971500000012' });
        const b = await acct.createPerson({ name: 'Contract L', phone: '+971500000013' });
        const ma = await acct.createMedicine({ personId: a.id, nickname: 'a1' });
        await acct.createMedicine({ personId: b.id, nickname: 'b1' });
        expect((await acct.listMedicines(a.id)).map((m) => m.id)).toEqual([ma.id]);
      });
    });

    describe('schedules', () => {
      it('round-trips a fixed schedule with HH:MM times and the ladder', async () => {
        const s = await seed();
        expect(s.schedule).toMatchObject({
          accountId: account.id,
          medicineId: s.medicine.id,
          schedule: { kind: 'fixed', times: ['08:00', '20:30'] },
          ladder: LADDER,
          active: true,
        });
        expect(await acct.getSchedule(s.schedule.id)).toEqual(s.schedule);
        expect(await repo.getSchedule(s.schedule.id)).toEqual(s.schedule);
        expect((await acct.listSchedules(s.medicine.id)).map((x) => x.id)).toEqual([s.schedule.id]);
      });

      it('stores the day rule (default daily) and the heads-up date', async () => {
        const s = await seed();
        expect(s.schedule.days).toEqual({ kind: 'daily' });
        expect(s.schedule.blockNoticeFor).toBeNull();
        const c = await acct.createSchedule({
          medicineId: s.medicine.id,
          schedule: { kind: 'fixed', times: ['09:00'] },
          ladder: LADDER,
          days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' },
        });
        expect(c.days).toEqual({ kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' });
        const u = (await acct.updateSchedule(c.id, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' }, blockNoticeFor: '2026-12-26' }))!;
        expect(u.days).toEqual({ kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' });
        expect(u.blockNoticeFor).toBe('2026-12-26');
        expect(await acct.getSchedule(c.id)).toEqual(u);
      });

      it('round-trips an interval schedule', async () => {
        const s = await seed();
        const iv = await acct.createSchedule({
          medicineId: s.medicine.id,
          schedule: { kind: 'interval', everyHours: 6, windowStart: '06:00', windowEnd: '22:00' },
          ladder: { telegramCount: 4, stepWaitMinutes: 15, callEnabled: false },
        });
        expect(iv.schedule).toEqual({ kind: 'interval', everyHours: 6, windowStart: '06:00', windowEnd: '22:00' });
        expect(iv.ladder).toEqual({ telegramCount: 4, stepWaitMinutes: 15, callEnabled: false });
        expect(await acct.getSchedule(iv.id)).toEqual(iv);
      });

      it('updates the schedule kind and the ladder', async () => {
        const s = await seed();
        const u = (await acct.updateSchedule(s.schedule.id, {
          schedule: { kind: 'interval', everyHours: 8, windowStart: '07:00', windowEnd: '23:00' },
          ladder: { telegramCount: 5, stepWaitMinutes: 10, callEnabled: false },
        }))!;
        expect(u.schedule.kind).toBe('interval');
        expect(u.ladder).toEqual({ telegramCount: 5, stepWaitMinutes: 10, callEnabled: false });
        const back = (await acct.updateSchedule(s.schedule.id, { schedule: { kind: 'fixed', times: ['09:00'] } }))!;
        expect(back.schedule).toEqual({ kind: 'fixed', times: ['09:00'] });
        expect(back.ladder.telegramCount).toBe(5);
        expect((await acct.updateSchedule(s.schedule.id, { active: false }))!.active).toBe(false);
      });

      it('returns null for an unknown schedule', async () => {
        expect(await acct.getSchedule(UNKNOWN)).toBeNull();
        expect(await repo.getSchedule(UNKNOWN)).toBeNull();
      });

      it('lists active contexts only when schedule, medicine and person are all active', async () => {
        const s = await seed();
        const has = async () => (await repo.listActiveScheduleContexts()).some((c) => c.schedule.id === s.schedule.id);
        expect(await has()).toBe(true);
        const ctx = (await repo.listActiveScheduleContexts()).find((c) => c.schedule.id === s.schedule.id)!;
        expect(ctx.medicine.id).toBe(s.medicine.id);
        expect(ctx.person.id).toBe(s.person.id);

        await acct.updateSchedule(s.schedule.id, { active: false });
        expect(await has()).toBe(false);
        await acct.updateSchedule(s.schedule.id, { active: true });
        await acct.updateMedicine(s.medicine.id, { active: false });
        expect(await has()).toBe(false);
        await acct.updateMedicine(s.medicine.id, { active: true });
        await acct.updatePerson(s.person.id, { active: false });
        expect(await has()).toBe(false);
        await acct.updatePerson(s.person.id, { active: true });
        expect(await has()).toBe(true);
      });

      it('listScheduleContexts gives all schedules of the account, paused ones too, and none of another account', async () => {
        const s = await seed();
        const other = await seedAccount(repo);
        await seed(other.repo);
        const schedule = await acct.updateSchedule(s.schedule.id, { active: false });
        const medicine = await acct.updateMedicine(s.medicine.id, { active: false });
        const person = await acct.updatePerson(s.person.id, { active: false });
        expect(await acct.listScheduleContexts()).toEqual([{ schedule, medicine, person }]);
      });
    });

    describe('doses', () => {
      it('inserts new doses with defaults', async () => {
        const s = await seed();
        expect(await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')])).toBe(1);
        const [dose] = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        expect(dose).toMatchObject({
          scheduleId: s.schedule.id,
          medicineId: s.medicine.id,
          personId: s.person.id,
          status: 'pending',
          stepIndex: 0,
          lastStepAt: null,
          confirmedVia: null,
          confirmedAt: null,
          late: false,
          missedReason: null,
        });
        expect(dose!.dueAt).toEqual(d('2026-12-05T04:00:00Z'));
      });

      it('is idempotent on (schedule, dueAt) and counts only new rows', async () => {
        const s = await seed();
        const a = newDose(s, '2026-12-05T04:00:00Z');
        const b = newDose(s, '2026-12-05T16:30:00Z');
        expect(await repo.insertDoses([a])).toBe(1);
        expect(await repo.insertDoses([a, b])).toBe(1);
        expect(await repo.insertDoses([a, b])).toBe(0);
        expect(await repo.insertDoses([])).toBe(0);
        expect((await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'))).length).toBe(2);
      });

      it('lists pending doses due now, oldest first, and skips taken/missed/future', async () => {
        const s = await seed();
        await repo.insertDoses([
          newDose(s, '2026-12-05T10:00:00Z'),
          newDose(s, '2026-12-05T04:00:00Z'),
          newDose(s, '2026-12-05T06:00:00Z'),
          newDose(s, '2026-12-05T08:00:00Z'),
        ]);
        const all = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        await repo.updateDose(all[1]!.id, { status: 'taken' }); // 06:00
        await repo.updateDose(all[2]!.id, { status: 'missed', missedReason: 'no_answer' }); // 08:00
        const due = await repo.listPendingDosesDue(d('2026-12-05T09:00:00Z'));
        expect(due.map((x) => x.dueAt.toISOString())).toEqual(['2026-12-05T04:00:00.000Z']);
        const dueExact = await repo.listPendingDosesDue(d('2026-12-05T10:00:00Z'));
        expect(dueExact.map((x) => x.dueAt.toISOString())).toEqual(['2026-12-05T04:00:00.000Z', '2026-12-05T10:00:00.000Z']);
      });

      it('listDosesBetween includes from, excludes to, and is ordered', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T12:00:00Z'), newDose(s, '2026-12-05T06:00:00Z'), newDose(s, '2026-12-05T18:00:00Z')]);
        const r = await repo.listDosesBetween(d('2026-12-05T06:00:00Z'), d('2026-12-05T18:00:00Z'));
        expect(r.map((x) => x.dueAt.toISOString())).toEqual(['2026-12-05T06:00:00.000Z', '2026-12-05T12:00:00.000Z']);
      });

      it('getDoses returns the doses asked for', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(s, '2026-12-05T05:00:00Z')]);
        const all = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        expect((await repo.getDoses([all[1]!.id])).map((x) => x.id)).toEqual([all[1]!.id]);
        expect((await repo.getDoses(all.map((x) => x.id))).length).toBe(2);
        expect(await repo.getDoses([])).toEqual([]);
        expect(await repo.getDoses(['00000000-0000-4000-8000-000000000000'])).toEqual([]);
      });

      it('updates ladder and confirmation fields', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')]);
        const [dose] = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        const step = (await repo.updateDose(dose!.id, { stepIndex: 2, lastStepAt: d('2026-12-05T04:40:00Z') }))!;
        expect(step).toMatchObject({ stepIndex: 2, status: 'pending' });
        expect(step.lastStepAt).toEqual(d('2026-12-05T04:40:00Z'));
        const taken = (await repo.updateDose(dose!.id, { status: 'taken', confirmedVia: 'call', confirmedAt: d('2026-12-05T05:10:00Z'), late: true }))!;
        expect(taken).toMatchObject({ status: 'taken', confirmedVia: 'call', late: true, stepIndex: 2 });
        expect(taken.confirmedAt).toEqual(d('2026-12-05T05:10:00Z'));
        expect(await repo.updateDose(dose!.id, {})).toEqual(taken);
      });

      it('a dose that is gone: update returns null and its event is dropped, both without an error', async () => {
        expect(await repo.updateDose(UNKNOWN, { stepIndex: 1 })).toBeNull();
        await repo.addEvent({ accountId: account.id, doseId: UNKNOWN, type: 'tg_sent' });
        await acct.addEvent({ doseId: UNKNOWN, type: 'tg_sent' });
        expect(await repo.listEvents(UNKNOWN)).toEqual([]);
      });

      it('a schedule that is gone gets no doses, without an error', async () => {
        const s = await seed();
        await acct.deleteMedicine(s.medicine.id);
        expect(await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z')])).toBe(0);
        expect(await acct.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'))).toEqual([]);
      });

      it('deletes only future, untouched, pending doses of that schedule', async () => {
        const s = await seed();
        const other = await acct.createSchedule({ medicineId: s.medicine.id, schedule: { kind: 'fixed', times: ['10:00'] }, ladder: LADDER });
        await repo.insertDoses([
          newDose(s, '2026-12-05T04:00:00Z'), // past
          newDose(s, '2026-12-05T10:00:00Z'), // future, untouched → deleted
          newDose(s, '2026-12-05T11:00:00Z'), // future, step started → kept
          newDose(s, '2026-12-05T12:00:00Z'), // future, taken → kept
          { ...newDose(s, '2026-12-05T13:00:00Z'), scheduleId: other.id }, // other schedule → kept
        ]);
        const all = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        await repo.updateDose(all[2]!.id, { stepIndex: 1 });
        await repo.updateDose(all[3]!.id, { status: 'taken' });
        const n = await repo.deleteFuturePendingDoses(s.schedule.id, d('2026-12-05T06:00:00Z'));
        expect(n).toBe(1);
        const left = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        expect(left.map((x) => x.dueAt.toISOString())).toEqual([
          '2026-12-05T04:00:00.000Z',
          '2026-12-05T11:00:00.000Z',
          '2026-12-05T12:00:00.000Z',
          '2026-12-05T13:00:00.000Z',
        ]);
      });
    });

    describe('reminders and call minutes', () => {
      it('creates a Telegram reminder and updates it', async () => {
        const s = await seed();
        const r = await repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: [], channel: 'telegram', telegramChatId: 123 });
        expect(r).toMatchObject({ accountId: account.id, personId: s.person.id, doseIds: [], channel: 'telegram', telegramChatId: 123, telegramMessageId: null, conversationId: null, callSeconds: null });
        expect(r.createdAt).toBeInstanceOf(Date);
        const u = await repo.updateReminder(r.id, { telegramMessageId: 9001 });
        expect(u.telegramMessageId).toBe(9001);
        expect(await repo.getReminder(r.id)).toEqual(u);
        expect(await repo.getReminder(2_000_000_000)).toBeNull();
        await expect(repo.updateReminder(2_000_000_000, { callSeconds: 1 })).rejects.toThrow();
      });

      it('keeps the dose ids of a reminder', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(s, '2026-12-05T05:00:00Z')]);
        const doses = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        const ids = doses.map((x) => x.id);
        const r = await repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: ids, channel: 'telegram', telegramChatId: 1 });
        expect((await repo.getReminder(r.id))!.doseIds).toEqual(ids);
      });

      it('finds a call reminder by its conversation id', async () => {
        const s = await seed();
        const r = await repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: [], channel: 'call' });
        await repo.updateReminder(r.id, { conversationId: 'conv_contract_1' });
        expect((await repo.findReminderByConversationId('conv_contract_1'))?.id).toBe(r.id);
        expect(await repo.findReminderByConversationId('conv_unknown')).toBeNull();
      });

      it('sums call seconds of call reminders since a date, and ignores Telegram ones', async () => {
        const s = await seed();
        const before = new Date(Date.now() - 1000);
        const mk = (channel: 'call' | 'telegram', telegramChatId?: number) =>
          repo.createReminder({ accountId: account.id, personId: s.person.id, doseIds: [], channel, ...(telegramChatId ? { telegramChatId } : {}) });
        const c1 = await mk('call');
        const c2 = await mk('call');
        await mk('call'); // no seconds yet
        const tg = await mk('telegram', 1);
        await repo.updateReminder(c1.id, { callSeconds: 40 });
        await repo.updateReminder(c2.id, { callSeconds: 25 });
        await repo.updateReminder(tg.id, { callSeconds: 999 });
        expect(await repo.callSecondsSince(account.id, before)).toBe(65);
        expect(await acct.callSecondsSince(before)).toBe(65);
        expect(await repo.callSecondsSince(account.id, new Date(Date.now() + 60_000))).toBe(0);
        const c3 = await mk('call');
        await repo.updateReminder(c3.id, { callSeconds: 30 });
        expect(await repo.callSecondsSince(account.id, before)).toBe(95);
      });
    });

    describe('events', () => {
      it('adds and lists events of a dose in order', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(s, '2026-12-05T05:00:00Z')]);
        const [a, b] = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        await repo.addEvent({ accountId: account.id, doseId: a!.id, type: 'tg_sent', payload: { attempt: 1 } });
        await repo.addEvent({ accountId: account.id, doseId: a!.id, type: 'call_started' });
        await repo.addEvent({ accountId: account.id, doseId: b!.id, type: 'missed', payload: { reason: 'no_answer' } });
        const ev = await repo.listEvents(a!.id);
        expect((await acct.listEvents(a!.id)).length).toBe(2);
        expect(ev.map((e) => e.type)).toEqual(['tg_sent', 'call_started']);
        expect(ev[0]!.payload).toEqual({ attempt: 1 });
        expect(ev[1]!.payload).toBeNull();
        expect(ev[0]!.doseId).toBe(a!.id);
        expect(ev[0]!.createdAt).toBeInstanceOf(Date);
        expect(ev[0]!.id).toBeLessThan(ev[1]!.id);
        expect((await repo.listEvents(b!.id)).length).toBe(1);
      });

      it('calledDoseIds gives the doses with a started call in the time range, of this account only', async () => {
        const s = await seed();
        const other = await seedAccount(repo);
        const o = await seed(other.repo);
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(s, '2026-12-05T05:00:00Z')]);
        await repo.insertDoses([newDose(o, '2026-12-05T04:00:00Z')]);
        const day = [d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z')] as const;
        const [a, b] = await acct.listDosesBetween(...day);
        const [theirs] = await other.repo.listDosesBetween(...day);
        await acct.addEvent({ doseId: a!.id, type: 'call_started' });
        await acct.addEvent({ doseId: b!.id, type: 'call_failed' });
        await other.repo.addEvent({ doseId: theirs!.id, type: 'call_started' });
        const hour = 3600_000;
        const now = Date.now();
        expect(await acct.calledDoseIds(new Date(now - hour), new Date(now + hour))).toEqual([a!.id]);
        expect(await acct.calledDoseIds(new Date(now + hour), new Date(now + 2 * hour))).toEqual([]);
      });

      it('accepts an event without a dose', async () => {
        await expect(repo.addEvent({ accountId: account.id, type: 'tg_linked', payload: { who: 'x' } })).resolves.toBeUndefined();
        await expect(acct.addEvent({ type: 'tg_linked' })).resolves.toBeUndefined();
      });
    });
  });
}
