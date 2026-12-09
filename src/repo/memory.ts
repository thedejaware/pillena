/** In-memory Repo for tests and dev mode. Same behaviour as the Supabase repo. */
import { randomUUID } from 'node:crypto';
import { DAILY } from '../domain/days.js';
import type {
  AlertContact,
  Dose,
  DosePatch,
  EventRow,
  LinkTarget,
  Medicine,
  MedicinePatch,
  NewDose,
  NewMedicine,
  NewPerson,
  NewReminder,
  NewSchedule,
  Person,
  PersonPatch,
  Reminder,
  ReminderPatch,
  Repo,
  ScheduleContext,
  SchedulePatch,
  ScheduleRow,
  Signup,
} from '../types.js';

interface LinkToken {
  kind: 'person' | 'alert_contact';
  id: string;
  expiresAt: Date;
}

const clone = <T>(v: T): T => structuredClone(v);

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`${what} not found`);
  return v;
}

export class MemoryRepo implements Repo {
  people = new Map<string, Person>();
  alertContacts = new Map<string, AlertContact>();
  medicines = new Map<string, Medicine>();
  schedules = new Map<string, ScheduleRow>();
  doses = new Map<string, Dose>();
  reminders = new Map<number, Reminder>();
  events: EventRow[] = [];
  linkTokens = new Map<string, LinkToken>();
  private nextReminderId = 1;
  private nextEventId = 1;

  /** Used for Reminder.createdAt. Tests can replace it. */
  now: () => Date = () => new Date();

  // ----- people -----
  async listPeople() {
    return [...this.people.values()].map(clone).sort((a, b) => a.name.localeCompare(b.name));
  }
  async getPerson(id: string) {
    const p = this.people.get(id);
    return p ? clone(p) : null;
  }
  async createPerson(input: NewPerson) {
    const p: Person = {
      id: randomUUID(),
      name: input.name,
      phone: input.phone,
      telegramChatId: null,
      timezone: input.timezone ?? 'Asia/Dubai',
      active: input.active ?? true,
    };
    this.people.set(p.id, p);
    return clone(p);
  }
  async updatePerson(id: string, patch: PersonPatch) {
    const p = { ...must(this.people.get(id), 'person'), ...patch, id };
    this.people.set(id, p);
    return clone(p);
  }
  async findPersonByChatId(chatId: number) {
    const p = [...this.people.values()].find((x) => x.telegramChatId === chatId);
    return p ? clone(p) : null;
  }

  // ----- alert contacts -----
  async listAlertContacts() {
    return [...this.alertContacts.values()].map(clone);
  }
  async createAlertContact(input: { name: string }) {
    const a: AlertContact = { id: randomUUID(), name: input.name, telegramChatId: null };
    this.alertContacts.set(a.id, a);
    return clone(a);
  }
  async deleteAlertContact(id: string) {
    this.alertContacts.delete(id);
  }

  // ----- sign-ups -----
  private signups = new Map<string, Signup>();
  async addSignup(email: string, at: Date) {
    const key = email.toLowerCase();
    if (this.signups.has(key)) return false;
    this.signups.set(key, { email: key, createdAt: new Date(at) });
    return true;
  }
  async listSignups() {
    return [...this.signups.values()].map((s) => ({ ...s, createdAt: new Date(s.createdAt) }));
  }

  // ----- linking -----
  async setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date) {
    for (const [t, v] of this.linkTokens) if (v.kind === target.kind && v.id === target.id) this.linkTokens.delete(t);
    this.linkTokens.set(token, { ...target, expiresAt });
  }
  async consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null> {
    const t = this.linkTokens.get(token);
    if (!t) return null;
    this.linkTokens.delete(token);
    if (t.expiresAt <= now) return null;
    if (t.kind === 'person') {
      const p = this.people.get(t.id);
      if (!p) return null;
      p.telegramChatId = chatId;
      return { kind: 'person', id: p.id, name: p.name };
    }
    const a = this.alertContacts.get(t.id);
    if (!a) return null;
    a.telegramChatId = chatId;
    return { kind: 'alert_contact', id: a.id, name: a.name };
  }

  // ----- medicines -----
  async listMedicines(personId: string) {
    return [...this.medicines.values()].filter((m) => m.personId === personId).map(clone);
  }
  async getMedicine(id: string) {
    const m = this.medicines.get(id);
    return m ? clone(m) : null;
  }
  async createMedicine(input: NewMedicine) {
    const m: Medicine = {
      id: randomUUID(),
      personId: input.personId,
      nickname: input.nickname,
      active: input.active ?? true,
    };
    this.medicines.set(m.id, m);
    return clone(m);
  }
  async updateMedicine(id: string, patch: MedicinePatch) {
    const m = { ...must(this.medicines.get(id), 'medicine'), ...patch, id };
    this.medicines.set(id, m);
    return clone(m);
  }

  // ----- schedules -----
  async listSchedules(medicineId: string) {
    return [...this.schedules.values()].filter((s) => s.medicineId === medicineId).map(clone);
  }
  async getSchedule(id: string) {
    const s = this.schedules.get(id);
    return s ? clone(s) : null;
  }
  async createSchedule(input: NewSchedule) {
    const s: ScheduleRow = {
      id: randomUUID(),
      medicineId: input.medicineId,
      schedule: clone(input.schedule),
      ladder: clone(input.ladder),
      days: clone(input.days ?? DAILY),
      blockNoticeFor: null,
      active: input.active ?? true,
    };
    this.schedules.set(s.id, s);
    return clone(s);
  }
  async updateSchedule(id: string, patch: SchedulePatch) {
    const s = { ...must(this.schedules.get(id), 'schedule'), ...clone(patch), id };
    this.schedules.set(id, s);
    return clone(s);
  }
  async listActiveScheduleContexts(): Promise<ScheduleContext[]> {
    const out: ScheduleContext[] = [];
    for (const schedule of this.schedules.values()) {
      if (!schedule.active) continue;
      const medicine = this.medicines.get(schedule.medicineId);
      if (!medicine?.active) continue;
      const person = this.people.get(medicine.personId);
      if (!person?.active) continue;
      out.push(clone({ schedule, medicine, person }));
    }
    return out;
  }

  // ----- doses -----
  async insertDoses(doses: NewDose[]) {
    let n = 0;
    for (const d of doses) {
      const exists = [...this.doses.values()].some(
        (x) => x.scheduleId === d.scheduleId && x.dueAt.getTime() === d.dueAt.getTime(),
      );
      if (exists) continue;
      const dose: Dose = {
        id: randomUUID(),
        scheduleId: d.scheduleId,
        medicineId: d.medicineId,
        personId: d.personId,
        dueAt: new Date(d.dueAt),
        status: 'pending',
        stepIndex: 0,
        lastStepAt: null,
        confirmedVia: null,
        confirmedAt: null,
        late: false,
        missedReason: null,
      };
      this.doses.set(dose.id, dose);
      n++;
    }
    return n;
  }
  async listPendingDosesDue(now: Date) {
    return [...this.doses.values()]
      .filter((d) => d.status === 'pending' && d.dueAt <= now)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
      .map(clone);
  }
  async listDosesBetween(from: Date, to: Date) {
    return [...this.doses.values()]
      .filter((d) => d.dueAt >= from && d.dueAt < to)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
      .map(clone);
  }
  async getDoses(ids: string[]) {
    return ids.map((id) => this.doses.get(id)).filter((d): d is Dose => !!d).map(clone);
  }
  async updateDose(id: string, patch: DosePatch) {
    const d = { ...must(this.doses.get(id), 'dose'), ...clone(patch), id };
    this.doses.set(id, d);
    return clone(d);
  }
  async deleteFuturePendingDoses(scheduleId: string, after: Date) {
    let n = 0;
    for (const [id, d] of this.doses) {
      if (d.scheduleId === scheduleId && d.status === 'pending' && d.stepIndex === 0 && d.dueAt > after) {
        this.doses.delete(id);
        n++;
      }
    }
    return n;
  }

  // ----- reminders -----
  async createReminder(input: NewReminder) {
    const r: Reminder = {
      id: this.nextReminderId++,
      personId: input.personId,
      doseIds: [...input.doseIds],
      channel: input.channel,
      telegramChatId: input.telegramChatId ?? null,
      telegramMessageId: input.telegramMessageId ?? null,
      conversationId: input.conversationId ?? null,
      callSeconds: null,
      createdAt: this.now(),
    };
    this.reminders.set(r.id, r);
    return clone(r);
  }
  async updateReminder(id: number, patch: ReminderPatch) {
    const r = { ...must(this.reminders.get(id), 'reminder'), ...patch, id };
    this.reminders.set(id, r);
    return clone(r);
  }
  async getReminder(id: number) {
    const r = this.reminders.get(id);
    return r ? clone(r) : null;
  }
  async findReminderByConversationId(conversationId: string) {
    const r = [...this.reminders.values()].find((x) => x.conversationId === conversationId);
    return r ? clone(r) : null;
  }
  async callSecondsSince(since: Date) {
    let s = 0;
    for (const r of this.reminders.values()) {
      if (r.channel === 'call' && r.createdAt >= since) s += r.callSeconds ?? 0;
    }
    return s;
  }

  // ----- events -----
  async addEvent(e: { doseId?: string | null; type: EventRow['type']; payload?: unknown }) {
    this.events.push({ id: this.nextEventId++, doseId: e.doseId ?? null, type: e.type, payload: e.payload ?? null, createdAt: this.now() });
  }
  async listEvents(doseId: string) {
    return this.events.filter((e) => e.doseId === doseId).map(clone);
  }
}
