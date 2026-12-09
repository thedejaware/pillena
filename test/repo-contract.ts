/**
 * One behaviour contract for every Repo. Run against MemoryRepo always,
 * and against SupabaseRepo when a test database is configured.
 * `makeRepo` returns a fresh repo and a cleanup function that removes what the tests created.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Repo } from '../src/types.js';

export interface RepoHarness {
  repo: Repo;
  cleanup(): Promise<void>;
}

const LADDER = { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true };
const d = (iso: string) => new Date(iso);

export function runRepoContract(name: string, makeRepo: () => Promise<RepoHarness>, opts: { skip?: boolean } = {}) {
  describe.skipIf(opts.skip)(`Repo contract: ${name}`, () => {
    let h: RepoHarness;
    let repo: Repo;
    beforeEach(async () => {
      h = await makeRepo();
      repo = h.repo;
    });
    afterEach(async () => {
      await h.cleanup();
    });

    async function seed() {
      const person = await repo.createPerson({ name: 'Contract Mum', phone: '+971500000001' });
      const medicine = await repo.createMedicine({ personId: person.id, nickname: 'morning pill' });
      const schedule = await repo.createSchedule({ medicineId: medicine.id, schedule: { kind: 'fixed', times: ['08:00', '20:30'] }, ladder: LADDER });
      return { person, medicine, schedule };
    }
    const newDose = (s: Awaited<ReturnType<typeof seed>>, iso: string) => ({
      scheduleId: s.schedule.id,
      medicineId: s.medicine.id,
      personId: s.person.id,
      dueAt: d(iso),
    });

    describe('people', () => {
      it('creates with defaults and reads back', async () => {
        const p = await repo.createPerson({ name: 'Contract A', phone: '+971500000002' });
        expect(p).toMatchObject({
          name: 'Contract A',
          phone: '+971500000002',
          telegramChatId: null,
          timezone: 'Asia/Dubai',
          active: true,
        });
        expect(await repo.getPerson(p.id)).toEqual(p);
      });

      it('creates with all options', async () => {
        const p = await repo.createPerson({
          name: 'Contract B',
          phone: '+971500000003',
          timezone: 'Europe/London',
          active: false,
        });
        expect(p).toMatchObject({ timezone: 'Europe/London', active: false });
        expect(await repo.getPerson(p.id)).toEqual(p);
      });

      it('returns null for an unknown id', async () => {
        expect(await repo.getPerson('00000000-0000-4000-8000-000000000000')).toBeNull();
      });

      it('updates only the given fields', async () => {
        const p = await repo.createPerson({ name: 'Contract C', phone: '+971500000004' });
        const u = await repo.updatePerson(p.id, { name: 'Contract C2', telegramChatId: 4242 });
        expect(u).toMatchObject({ name: 'Contract C2', phone: '+971500000004', telegramChatId: 4242 });
        const cleared = await repo.updatePerson(p.id, { telegramChatId: null });
        expect(cleared).toMatchObject({ telegramChatId: null, name: 'Contract C2' });
      });

      it('update with an empty patch returns the person unchanged', async () => {
        const p = await repo.createPerson({ name: 'Contract D', phone: '+971500000005' });
        expect(await repo.updatePerson(p.id, {})).toEqual(p);
      });

      it('update of an unknown person throws', async () => {
        await expect(repo.updatePerson('00000000-0000-4000-8000-000000000000', { name: 'x' })).rejects.toThrow();
      });

      it('lists people and finds one by Telegram chat id', async () => {
        const p = await repo.createPerson({ name: 'Contract E', phone: '+971500000006' });
        await repo.updatePerson(p.id, { telegramChatId: 777001 });
        expect((await repo.listPeople()).some((x) => x.id === p.id)).toBe(true);
        expect((await repo.findPersonByChatId(777001))?.id).toBe(p.id);
        expect(await repo.findPersonByChatId(777002)).toBeNull();
      });
    });

    describe('sign-ups (waiting list)', () => {
      it('adds an email once and lists it', async () => {
        const email = `contract-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
        const at = new Date('2026-12-10T08:00:00Z');
        expect(await repo.addSignup(email, at)).toBe(true);
        expect(await repo.addSignup(email, at)).toBe(false);
        const found = (await repo.listSignups()).filter((s) => s.email === email);
        expect(found).toHaveLength(1);
        expect(found[0]!.createdAt).toBeInstanceOf(Date);
      });
    });

    describe('alert contacts and linking', () => {
      it('creates, lists and deletes alert contacts', async () => {
        const a = await repo.createAlertContact({ name: 'Contract Alert' });
        expect(a).toMatchObject({ name: 'Contract Alert', telegramChatId: null });
        expect((await repo.listAlertContacts()).some((x) => x.id === a.id)).toBe(true);
        await repo.deleteAlertContact(a.id);
        expect((await repo.listAlertContacts()).some((x) => x.id === a.id)).toBe(false);
      });

      it('links a person with a one-time token', async () => {
        const p = await repo.createPerson({ name: 'Contract F', phone: '+971500000007' });
        await repo.setLinkToken({ kind: 'person', id: p.id }, 'ctok-person-1', d('2026-12-05T10:00:00Z'));
        const t = await repo.consumeLinkToken('ctok-person-1', 555001, d('2026-12-05T09:00:00Z'));
        expect(t).toEqual({ kind: 'person', id: p.id, name: 'Contract F' });
        expect((await repo.getPerson(p.id))!.telegramChatId).toBe(555001);
      });

      it('links an alert contact with a one-time token', async () => {
        const a = await repo.createAlertContact({ name: 'Contract Alert 2' });
        await repo.setLinkToken({ kind: 'alert_contact', id: a.id }, 'ctok-alert-1', d('2026-12-05T10:00:00Z'));
        const t = await repo.consumeLinkToken('ctok-alert-1', 555002, d('2026-12-05T09:00:00Z'));
        expect(t).toEqual({ kind: 'alert_contact', id: a.id, name: 'Contract Alert 2' });
        const saved = (await repo.listAlertContacts()).find((x) => x.id === a.id);
        expect(saved!.telegramChatId).toBe(555002);
      });

      it('a token works once only', async () => {
        const p = await repo.createPerson({ name: 'Contract G', phone: '+971500000008' });
        await repo.setLinkToken({ kind: 'person', id: p.id }, 'ctok-once', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-once', 555003, d('2026-12-05T09:00:00Z'))).not.toBeNull();
        expect(await repo.consumeLinkToken('ctok-once', 555004, d('2026-12-05T09:00:00Z'))).toBeNull();
        expect((await repo.getPerson(p.id))!.telegramChatId).toBe(555003);
      });

      it('an expired token does not link, and is gone', async () => {
        const p = await repo.createPerson({ name: 'Contract H', phone: '+971500000009' });
        await repo.setLinkToken({ kind: 'person', id: p.id }, 'ctok-old', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-old', 555005, d('2026-12-05T10:00:00Z'))).toBeNull();
        expect((await repo.getPerson(p.id))!.telegramChatId).toBeNull();
        expect(await repo.consumeLinkToken('ctok-old', 555005, d('2026-12-05T09:00:00Z'))).toBeNull();
      });

      it('an unknown token returns null', async () => {
        expect(await repo.consumeLinkToken('ctok-unknown', 555006, d('2026-12-05T09:00:00Z'))).toBeNull();
      });

      it('a new token replaces the old one for the same target', async () => {
        const p = await repo.createPerson({ name: 'Contract I', phone: '+971500000010' });
        await repo.setLinkToken({ kind: 'person', id: p.id }, 'ctok-first', d('2026-12-05T10:00:00Z'));
        await repo.setLinkToken({ kind: 'person', id: p.id }, 'ctok-second', d('2026-12-05T10:00:00Z'));
        expect(await repo.consumeLinkToken('ctok-first', 555007, d('2026-12-05T09:00:00Z'))).toBeNull();
        expect(await repo.consumeLinkToken('ctok-second', 555007, d('2026-12-05T09:00:00Z'))).not.toBeNull();
      });
    });

    describe('medicines', () => {
      it('creates with defaults, updates, and reads back', async () => {
        const p = await repo.createPerson({ name: 'Contract J', phone: '+971500000011' });
        const m = await repo.createMedicine({ personId: p.id, nickname: 'evening pill' });
        expect(m).toMatchObject({ personId: p.id, nickname: 'evening pill', active: true });
        const u = await repo.updateMedicine(m.id, { nickname: 'night pill', active: false });
        expect(u).toMatchObject({ nickname: 'night pill', active: false });
        expect(await repo.getMedicine(m.id)).toEqual(u);
        expect(await repo.getMedicine('00000000-0000-4000-8000-000000000000')).toBeNull();
      });

      it('lists the medicines of one person only', async () => {
        const a = await repo.createPerson({ name: 'Contract K', phone: '+971500000012' });
        const b = await repo.createPerson({ name: 'Contract L', phone: '+971500000013' });
        const ma = await repo.createMedicine({ personId: a.id, nickname: 'a1' });
        await repo.createMedicine({ personId: b.id, nickname: 'b1' });
        expect((await repo.listMedicines(a.id)).map((m) => m.id)).toEqual([ma.id]);
      });
    });

    describe('schedules', () => {
      it('round-trips a fixed schedule with HH:MM times and the ladder', async () => {
        const s = await seed();
        expect(s.schedule).toMatchObject({
          medicineId: s.medicine.id,
          schedule: { kind: 'fixed', times: ['08:00', '20:30'] },
          ladder: LADDER,
          active: true,
        });
        expect(await repo.getSchedule(s.schedule.id)).toEqual(s.schedule);
        expect((await repo.listSchedules(s.medicine.id)).map((x) => x.id)).toEqual([s.schedule.id]);
      });

      it('stores the day rule (default daily) and the heads-up date', async () => {
        const s = await seed();
        expect(s.schedule.days).toEqual({ kind: 'daily' });
        expect(s.schedule.blockNoticeFor).toBeNull();
        const c = await repo.createSchedule({
          medicineId: s.medicine.id,
          schedule: { kind: 'fixed', times: ['09:00'] },
          ladder: LADDER,
          days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' },
        });
        expect(c.days).toEqual({ kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' });
        const u = await repo.updateSchedule(c.id, { days: { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' }, blockNoticeFor: '2026-12-26' });
        expect(u.days).toEqual({ kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' });
        expect(u.blockNoticeFor).toBe('2026-12-26');
        expect(await repo.getSchedule(c.id)).toEqual(u);
      });

      it('round-trips an interval schedule', async () => {
        const s = await seed();
        const iv = await repo.createSchedule({
          medicineId: s.medicine.id,
          schedule: { kind: 'interval', everyHours: 6, windowStart: '06:00', windowEnd: '22:00' },
          ladder: { telegramCount: 4, stepWaitMinutes: 15, callEnabled: false },
        });
        expect(iv.schedule).toEqual({ kind: 'interval', everyHours: 6, windowStart: '06:00', windowEnd: '22:00' });
        expect(iv.ladder).toEqual({ telegramCount: 4, stepWaitMinutes: 15, callEnabled: false });
        expect(await repo.getSchedule(iv.id)).toEqual(iv);
      });

      it('updates the schedule kind and the ladder', async () => {
        const s = await seed();
        const u = await repo.updateSchedule(s.schedule.id, {
          schedule: { kind: 'interval', everyHours: 8, windowStart: '07:00', windowEnd: '23:00' },
          ladder: { telegramCount: 5, stepWaitMinutes: 10, callEnabled: false },
        });
        expect(u.schedule.kind).toBe('interval');
        expect(u.ladder).toEqual({ telegramCount: 5, stepWaitMinutes: 10, callEnabled: false });
        const back = await repo.updateSchedule(s.schedule.id, { schedule: { kind: 'fixed', times: ['09:00'] } });
        expect(back.schedule).toEqual({ kind: 'fixed', times: ['09:00'] });
        expect(back.ladder.telegramCount).toBe(5);
        expect((await repo.updateSchedule(s.schedule.id, { active: false })).active).toBe(false);
      });

      it('returns null for an unknown schedule', async () => {
        expect(await repo.getSchedule('00000000-0000-4000-8000-000000000000')).toBeNull();
      });

      it('lists active contexts only when schedule, medicine and person are all active', async () => {
        const s = await seed();
        const has = async () => (await repo.listActiveScheduleContexts()).some((c) => c.schedule.id === s.schedule.id);
        expect(await has()).toBe(true);
        const ctx = (await repo.listActiveScheduleContexts()).find((c) => c.schedule.id === s.schedule.id)!;
        expect(ctx.medicine.id).toBe(s.medicine.id);
        expect(ctx.person.id).toBe(s.person.id);

        await repo.updateSchedule(s.schedule.id, { active: false });
        expect(await has()).toBe(false);
        await repo.updateSchedule(s.schedule.id, { active: true });
        await repo.updateMedicine(s.medicine.id, { active: false });
        expect(await has()).toBe(false);
        await repo.updateMedicine(s.medicine.id, { active: true });
        await repo.updatePerson(s.person.id, { active: false });
        expect(await has()).toBe(false);
        await repo.updatePerson(s.person.id, { active: true });
        expect(await has()).toBe(true);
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
        const step = await repo.updateDose(dose!.id, { stepIndex: 2, lastStepAt: d('2026-12-05T04:40:00Z') });
        expect(step).toMatchObject({ stepIndex: 2, status: 'pending' });
        expect(step.lastStepAt).toEqual(d('2026-12-05T04:40:00Z'));
        const taken = await repo.updateDose(dose!.id, { status: 'taken', confirmedVia: 'call', confirmedAt: d('2026-12-05T05:10:00Z'), late: true });
        expect(taken).toMatchObject({ status: 'taken', confirmedVia: 'call', late: true, stepIndex: 2 });
        expect(taken.confirmedAt).toEqual(d('2026-12-05T05:10:00Z'));
        expect(await repo.updateDose(dose!.id, {})).toEqual(taken);
      });

      it('update of an unknown dose throws', async () => {
        await expect(repo.updateDose('00000000-0000-4000-8000-000000000000', { stepIndex: 1 })).rejects.toThrow();
      });

      it('deletes only future, untouched, pending doses of that schedule', async () => {
        const s = await seed();
        const other = await repo.createSchedule({ medicineId: s.medicine.id, schedule: { kind: 'fixed', times: ['10:00'] }, ladder: LADDER });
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
        const r = await repo.createReminder({ personId: s.person.id, doseIds: ['00000000-0000-4000-8000-000000000001'].slice(0, 0), channel: 'telegram', telegramChatId: 123 });
        expect(r).toMatchObject({ personId: s.person.id, doseIds: [], channel: 'telegram', telegramChatId: 123, telegramMessageId: null, conversationId: null, callSeconds: null });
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
        const r = await repo.createReminder({ personId: s.person.id, doseIds: ids, channel: 'telegram', telegramChatId: 1 });
        expect((await repo.getReminder(r.id))!.doseIds).toEqual(ids);
      });

      it('finds a call reminder by its conversation id', async () => {
        const s = await seed();
        const r = await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'call' });
        await repo.updateReminder(r.id, { conversationId: 'conv_contract_1' });
        expect((await repo.findReminderByConversationId('conv_contract_1'))?.id).toBe(r.id);
        expect(await repo.findReminderByConversationId('conv_unknown')).toBeNull();
      });

      it('sums call seconds of call reminders since a date, and ignores Telegram ones', async () => {
        const s = await seed();
        const before = new Date(Date.now() - 1000);
        const c1 = await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'call' });
        const c2 = await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'call' });
        await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'call' }); // no seconds yet
        const tg = await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'telegram', telegramChatId: 1 });
        await repo.updateReminder(c1.id, { callSeconds: 40 });
        await repo.updateReminder(c2.id, { callSeconds: 25 });
        await repo.updateReminder(tg.id, { callSeconds: 999 });
        expect(await repo.callSecondsSince(before)).toBeGreaterThanOrEqual(65);
        expect(await repo.callSecondsSince(new Date(Date.now() + 60_000))).toBe(0);
        // Exact check relative to the baseline: add one more call and see +30.
        const base = await repo.callSecondsSince(before);
        const c3 = await repo.createReminder({ personId: s.person.id, doseIds: [], channel: 'call' });
        await repo.updateReminder(c3.id, { callSeconds: 30 });
        expect(await repo.callSecondsSince(before)).toBe(base + 30);
      });
    });

    describe('events', () => {
      it('adds and lists events of a dose in order', async () => {
        const s = await seed();
        await repo.insertDoses([newDose(s, '2026-12-05T04:00:00Z'), newDose(s, '2026-12-05T05:00:00Z')]);
        const [a, b] = await repo.listDosesBetween(d('2026-12-05T00:00:00Z'), d('2026-12-06T00:00:00Z'));
        await repo.addEvent({ doseId: a!.id, type: 'tg_sent', payload: { attempt: 1 } });
        await repo.addEvent({ doseId: a!.id, type: 'call_started' });
        await repo.addEvent({ doseId: b!.id, type: 'missed', payload: { reason: 'no_answer' } });
        const ev = await repo.listEvents(a!.id);
        expect(ev.map((e) => e.type)).toEqual(['tg_sent', 'call_started']);
        expect(ev[0]!.payload).toEqual({ attempt: 1 });
        expect(ev[1]!.payload).toBeNull();
        expect(ev[0]!.doseId).toBe(a!.id);
        expect(ev[0]!.createdAt).toBeInstanceOf(Date);
        expect(ev[0]!.id).toBeLessThan(ev[1]!.id);
        expect((await repo.listEvents(b!.id)).length).toBe(1);
      });

      it('accepts an event without a dose', async () => {
        await expect(repo.addEvent({ type: 'tg_linked', payload: { who: 'x' } })).resolves.toBeUndefined();
      });
    });
  });
}
