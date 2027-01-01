/** In-memory Repo for tests and dev mode. Same behaviour as the Supabase repo. */
import { randomUUID } from 'node:crypto';
import { DAILY } from '../domain/days.js';
import { SEED_PLANS } from '../plans.js';
import { AlreadyLinkedError } from '../types.js';
import type {
  Account,
  AccountRepo,
  AlertContact,
  Carer,
  Dose,
  DosePatch,
  EventRow,
  EventType,
  LinkTarget,
  Medicine,
  MedicinePatch,
  NewAccount,
  NewDose,
  NewMedicine,
  NewPerson,
  NewReminder,
  NewSchedule,
  Person,
  PersonPatch,
  Plan,
  PlanId,
  Reminder,
  ReminderPatch,
  Repo,
  ScheduleContext,
  SchedulePatch,
  ScheduleRow,
  NewWhatsappAlert,
  WhatsappAlert,
  WhatsappLink,
} from '../types.js';

interface LinkToken {
  kind: 'person' | 'alert_contact';
  id: string;
  expiresAt: Date;
}

interface AccountData {
  id: string;
  timezone: string;
  planId: PlanId;
  createdAt: Date;
}

const clone = <T>(v: T): T => structuredClone(v);

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`${what} not found`);
  return v;
}

export class MemoryRepo implements Repo {
  plans = new Map<PlanId, Plan>(SEED_PLANS.map((p) => [p.id, clone(p)]));
  accounts = new Map<string, AccountData>();
  carers = new Map<string, Carer>();
  people = new Map<string, Person>();
  alertContacts = new Map<string, AlertContact>();
  medicines = new Map<string, Medicine>();
  schedules = new Map<string, ScheduleRow>();
  doses = new Map<string, Dose>();
  reminders = new Map<number, Reminder>();
  events: EventRow[] = [];
  linkTokens = new Map<string, LinkToken>();
  whatsappEvents = new Map<string, Date>();
  whatsappAlerts = new Map<number, WhatsappAlert>();
  private nextWhatsappAlertId = 1;
  private nextReminderId = 1;
  private nextEventId = 1;

  /** Used for Reminder.createdAt and EventRow.createdAt. Tests can replace it. */
  now: () => Date = () => new Date();

  forAccount(accountId: string): AccountRepo {
    return new MemoryAccountRepo(this, accountId);
  }

  // ----- accounts -----
  private toAccount(a: AccountData): Account {
    const plan = clone(must(this.plans.get(a.planId), 'plan'));
    return {
      id: a.id,
      timezone: a.timezone,
      plan,
      callMinutesPerMonth: plan.callsEnabled ? plan.callMinutesPerMonth : 0,
      maxPeople: plan.maxPeople,
      createdAt: new Date(a.createdAt),
    };
  }

  async createAccountWithOwner(input: NewAccount) {
    const existing = [...this.carers.values()].find((c) => c.authUserId === input.authUserId);
    if (existing) return { account: this.toAccount(must(this.accounts.get(existing.accountId), 'account')), carer: clone(existing), created: false };
    must(this.plans.get(input.planId), 'plan');
    const a: AccountData = { id: randomUUID(), timezone: input.timezone, planId: input.planId, createdAt: this.now() };
    this.accounts.set(a.id, a);
    const carer: Carer = { id: randomUUID(), accountId: a.id, authUserId: input.authUserId, email: input.email, role: 'owner' };
    this.carers.set(carer.id, carer);
    return { account: this.toAccount(a), carer: clone(carer), created: true };
  }
  async findAccountByAuthUserId(authUserId: string) {
    const c = [...this.carers.values()].find((x) => x.authUserId === authUserId);
    const a = c ? this.accounts.get(c.accountId) : undefined;
    return c && a ? { account: this.toAccount(a), carer: clone(c) } : null;
  }
  async findOwnerByEmail(email: string) {
    const c = [...this.carers.values()].find((x) => x.role === 'owner' && x.email.toLowerCase() === email.toLowerCase());
    const a = c ? this.accounts.get(c.accountId) : undefined;
    return c && a ? { account: this.toAccount(a), carer: clone(c) } : null;
  }
  async getAccount(id: string) {
    const a = this.accounts.get(id);
    return a ? this.toAccount(a) : null;
  }
  async setAccountPlan(accountId: string, planId: PlanId) {
    const a = must(this.accounts.get(accountId), 'account');
    must(this.plans.get(planId), 'plan');
    a.planId = planId;
    return this.toAccount(a);
  }

  async deleteAccount(accountId: string) {
    const gone = (row: { accountId: string }) => row.accountId === accountId;
    const targets = new Set<string>();
    for (const [id, row] of this.people) if (gone(row)) targets.add(id);
    for (const [id, row] of this.alertContacts) if (gone(row)) targets.add(id);
    for (const [token, t] of this.linkTokens) if (targets.has(t.id)) this.linkTokens.delete(token);
    for (const map of [this.whatsappAlerts, this.reminders, this.doses, this.schedules, this.medicines, this.people, this.alertContacts, this.carers] as Map<
      string | number,
      { accountId: string }
    >[]) {
      for (const [key, row] of map) if (gone(row)) map.delete(key);
    }
    this.events = this.events.filter((e) => !gone(e));
    this.accounts.delete(accountId);
  }

  // ----- people -----
  async getPerson(id: string) {
    const p = this.people.get(id);
    return p ? clone(p) : null;
  }
  async updatePerson(id: string, patch: PersonPatch) {
    const p = { ...must(this.people.get(id), 'person'), ...patch, id };
    this.people.set(id, p);
    return clone(p);
  }
  private waitingForPhone(chatId: number) {
    return [...this.people.values()].filter((p) => p.telegramChatId === chatId && p.callConsent === 'asked' && p.callConsentAt !== null);
  }
  async listPeopleWaitingForPhone(chatId: number) {
    return this.waitingForPhone(chatId).map(clone);
  }
  async confirmSharedPhone(chatId: number, phone: string, now: Date) {
    const hits = this.waitingForPhone(chatId).filter((p) => p.phone === phone);
    return Promise.all(hits.map((p) => this.updatePerson(p.id, { callConsent: 'yes', callConsentAt: now })));
  }

  // ----- alert contacts -----
  async listAlertContacts(accountId: string) {
    return [...this.alertContacts.values()].filter((a) => a.accountId === accountId).map(clone);
  }

  // ----- linking -----
  async consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null> {
    const t = this.linkTokens.get(token);
    if (!t) return null;
    this.linkTokens.delete(token);
    if (t.expiresAt <= now) return null;
    if (t.kind === 'person') {
      const p = this.people.get(t.id);
      if (!p) return null;
      if ([...this.people.values()].some((x) => x.id !== p.id && x.accountId === p.accountId && x.telegramChatId === chatId)) {
        throw new Error('chat already linked in this account');
      }
      p.telegramChatId = chatId;
      this.clearWhatsapp(p);
      return { kind: 'person', id: p.id, name: p.name, accountId: p.accountId };
    }
    const a = this.alertContacts.get(t.id);
    if (!a) return null;
    if ([...this.alertContacts.values()].some((x) => x.id !== a.id && x.accountId === a.accountId && x.telegramChatId === chatId)) {
      throw new Error('chat already linked in this account');
    }
    a.telegramChatId = chatId;
    this.clearWhatsapp(a);
    return { kind: 'alert_contact', id: a.id, name: a.name, accountId: a.accountId };
  }

  // ----- WhatsApp -----
  private clearWhatsapp(row: WhatsappLink) {
    delete row.whatsappUserId;
    delete row.whatsappLastMessageAt;
  }
  /** Every person and alert contact linked to this WhatsApp user, in all accounts. */
  private whatsappLinks(userId: string) {
    return [
      ...[...this.people.values()].map((row) => ({ kind: 'person' as const, row })),
      ...[...this.alertContacts.values()].map((row) => ({ kind: 'alert_contact' as const, row })),
    ].filter(({ row }) => row.whatsappUserId === userId);
  }
  async consumeWhatsappLinkToken(token: string, userId: string, messageAt: Date, now: Date): Promise<LinkTarget | null> {
    const t = this.linkTokens.get(token);
    if (!t) return null;
    this.linkTokens.delete(token);
    if (t.expiresAt <= now) return null;
    const person = t.kind === 'person' ? this.people.get(t.id) : undefined;
    const row = person ?? (t.kind === 'alert_contact' ? this.alertContacts.get(t.id) : undefined);
    if (!row) return null;
    if (this.whatsappLinks(userId).some((l) => l.kind === t.kind && l.row.id !== row.id && l.row.accountId === row.accountId)) throw new AlreadyLinkedError();
    row.whatsappUserId = userId;
    row.whatsappLastMessageAt = messageAt;
    row.telegramChatId = null;
    if (person) Object.assign(person, { callConsent: 'none', callConsentAt: null, callConsentAskedAt: null });
    return { kind: t.kind, id: row.id, name: row.name, accountId: row.accountId };
  }
  async touchWhatsappUser(userId: string, at: Date) {
    for (const { row } of this.whatsappLinks(userId)) {
      if (!row.whatsappLastMessageAt || row.whatsappLastMessageAt < at) row.whatsappLastMessageAt = at;
    }
  }
  async closeWhatsappWindow(userId: string) {
    for (const { row } of this.whatsappLinks(userId)) row.whatsappLastMessageAt = null;
  }
  async unlinkWhatsappUser(userId: string) {
    const gone = this.whatsappLinks(userId);
    for (const { row } of gone) this.clearWhatsapp(row);
    return gone.map(({ kind, row }): LinkTarget => ({ kind, id: row.id, name: row.name, accountId: row.accountId }));
  }
  async changeWhatsappUser(oldId: string, newId: string) {
    const taken = new Set(this.whatsappLinks(newId).map((l) => `${l.kind}|${l.row.accountId}`));
    const links = this.whatsappLinks(oldId);
    for (const r of this.reminders.values()) if (r.whatsappUserId === oldId) r.whatsappUserId = newId;
    const free = links.filter((l) => !taken.has(`${l.kind}|${l.row.accountId}`));
    for (const { row } of free) row.whatsappUserId = newId;
    if (free.length < links.length) throw new AlreadyLinkedError();
  }
  async hasWhatsappEvent(key: string) {
    return this.whatsappEvents.has(key);
  }
  async saveWhatsappEvent(key: string) {
    if (!this.whatsappEvents.has(key)) this.whatsappEvents.set(key, this.now());
  }
  async createWhatsappAlert(input: NewWhatsappAlert) {
    const row: WhatsappAlert = { id: this.nextWhatsappAlertId++, ...clone(input), tries: 1, retryAt: null, createdAt: this.now() };
    this.whatsappAlerts.set(row.id, row);
    return clone(row);
  }
  async getWhatsappAlert(id: number) {
    const row = this.whatsappAlerts.get(id);
    return row ? clone(row) : null;
  }
  async updateWhatsappAlert(id: number, patch: Partial<Pick<WhatsappAlert, 'tries' | 'retryAt'>>) {
    const row = this.whatsappAlerts.get(id);
    if (row) Object.assign(row, patch);
  }
  async listWhatsappAlertsDue(now: Date) {
    return [...this.whatsappAlerts.values()].filter((a) => a.retryAt !== null && a.retryAt <= now).map(clone);
  }
  async forgetOldWhatsappRows(before: Date) {
    for (const [key, at] of this.whatsappEvents) if (at < before) this.whatsappEvents.delete(key);
    for (const [id, row] of this.whatsappAlerts) if (row.createdAt < before) this.whatsappAlerts.delete(id);
  }

  // ----- medicines -----
  async getMedicine(id: string) {
    const m = this.medicines.get(id);
    return m ? clone(m) : null;
  }

  // ----- schedules -----
  async getSchedule(id: string) {
    const s = this.schedules.get(id);
    return s ? clone(s) : null;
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
      if (!this.schedules.has(d.scheduleId)) continue;
      const exists = [...this.doses.values()].some(
        (x) => x.scheduleId === d.scheduleId && x.dueAt.getTime() === d.dueAt.getTime(),
      );
      if (exists) continue;
      const dose: Dose = {
        id: randomUUID(),
        accountId: d.accountId,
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
    const old = this.doses.get(id);
    if (!old) return null;
    const d = { ...old, ...clone(patch), id };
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
      accountId: input.accountId,
      personId: input.personId,
      doseIds: [...input.doseIds],
      channel: input.channel,
      telegramChatId: input.telegramChatId ?? null,
      telegramMessageId: input.telegramMessageId ?? null,
      ...(input.whatsappUserId ? { whatsappUserId: input.whatsappUserId } : {}),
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
  async callSecondsSince(accountId: string, since: Date) {
    let s = 0;
    for (const r of this.reminders.values()) {
      if (r.accountId === accountId && r.channel === 'call' && r.createdAt >= since) s += r.callSeconds ?? 0;
    }
    return s;
  }

  // ----- events -----
  async addEvent(e: { accountId: string; doseId?: string | null; type: EventType; payload?: unknown }) {
    if (e.doseId && this.doses.get(e.doseId)?.accountId !== e.accountId) return;
    this.events.push({
      id: this.nextEventId++,
      accountId: e.accountId,
      doseId: e.doseId ?? null,
      type: e.type,
      payload: e.payload ?? null,
      createdAt: this.now(),
    });
  }
  async listEvents(doseId: string) {
    return this.events.filter((e) => e.doseId === doseId).map(clone);
  }
}

/** Every read filters by accountId, every create sets it, every update and delete matches id and accountId. */
class MemoryAccountRepo implements AccountRepo {
  constructor(
    private r: MemoryRepo,
    readonly accountId: string,
  ) {}

  private mine<T extends { accountId: string }>(row: T | undefined): T | undefined {
    return row && row.accountId === this.accountId ? row : undefined;
  }

  async getAccount(): Promise<Account> {
    const a = await this.r.getAccount(this.accountId);
    if (!a) throw new Error('account not found');
    return a;
  }

  // ----- people -----
  async listPeople() {
    return [...this.r.people.values()]
      .filter((p) => p.accountId === this.accountId)
      .map(clone)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async getPerson(id: string) {
    const p = this.mine(this.r.people.get(id));
    return p ? clone(p) : null;
  }
  async createPerson(input: NewPerson) {
    const p: Person = {
      id: randomUUID(),
      accountId: this.accountId,
      name: input.name,
      phone: input.phone,
      telegramChatId: null,
      timezone: input.timezone ?? 'Asia/Dubai',
      active: input.active ?? true,
      callConsent: 'none',
      callConsentAt: null,
      callConsentAskedAt: null,
    };
    this.r.people.set(p.id, p);
    return clone(p);
  }
  async updatePerson(id: string, patch: PersonPatch) {
    const old = this.mine(this.r.people.get(id));
    if (!old) return null;
    const p = { ...old, ...patch, id, accountId: this.accountId };
    this.r.people.set(id, p);
    return clone(p);
  }
  async deletePerson(id: string) {
    if (!this.mine(this.r.people.get(id))) return false;
    const { medicines, schedules, doses, reminders, linkTokens } = this.r;
    for (const [key, m] of medicines) {
      if (m.personId !== id) continue;
      for (const [sid, s] of schedules) if (s.medicineId === key) schedules.delete(sid);
      medicines.delete(key);
    }
    for (const [key, x] of doses) {
      if (x.personId !== id) continue;
      this.r.events = this.r.events.filter((e) => e.doseId !== key);
      doses.delete(key);
    }
    for (const [key, x] of reminders) if (x.personId === id) reminders.delete(key);
    for (const [key, x] of this.r.whatsappAlerts) if (x.personId === id) this.r.whatsappAlerts.delete(key);
    for (const [key, t] of linkTokens) if (t.kind === 'person' && t.id === id) linkTokens.delete(key);
    this.r.people.delete(id);
    return true;
  }
  async countPeople() {
    return [...this.r.people.values()].filter((p) => p.accountId === this.accountId).length;
  }

  // ----- alert contacts -----
  async listAlertContacts() {
    return this.r.listAlertContacts(this.accountId);
  }
  async getAlertContact(id: string) {
    const a = this.mine(this.r.alertContacts.get(id));
    return a ? clone(a) : null;
  }
  async createAlertContact(input: { name: string }) {
    const a: AlertContact = { id: randomUUID(), accountId: this.accountId, name: input.name, telegramChatId: null };
    this.r.alertContacts.set(a.id, a);
    return clone(a);
  }
  async deleteAlertContact(id: string) {
    if (!this.mine(this.r.alertContacts.get(id))) return false;
    for (const [key, x] of this.r.whatsappAlerts) if (x.contactId === id) this.r.whatsappAlerts.delete(key);
    this.r.alertContacts.delete(id);
    return true;
  }

  // ----- linking -----
  async setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date) {
    const row = this.mine(target.kind === 'person' ? this.r.people.get(target.id) : this.r.alertContacts.get(target.id));
    if (!row) return false;
    for (const [t, v] of this.r.linkTokens) if (v.kind === target.kind && v.id === target.id) this.r.linkTokens.delete(t);
    this.r.linkTokens.set(token, { ...target, expiresAt });
    return true;
  }

  // ----- medicines -----
  async listMedicines(personId: string) {
    return [...this.r.medicines.values()].filter((m) => m.accountId === this.accountId && m.personId === personId).map(clone);
  }
  async getMedicine(id: string) {
    const m = this.mine(this.r.medicines.get(id));
    return m ? clone(m) : null;
  }
  async createMedicine(input: NewMedicine) {
    if (!this.mine(this.r.people.get(input.personId))) throw new Error('parent not in account');
    const m: Medicine = {
      id: randomUUID(),
      accountId: this.accountId,
      personId: input.personId,
      nickname: input.nickname,
      active: input.active ?? true,
    };
    this.r.medicines.set(m.id, m);
    return clone(m);
  }
  async updateMedicine(id: string, patch: MedicinePatch) {
    const old = this.mine(this.r.medicines.get(id));
    if (!old) return null;
    const m = { ...old, ...patch, id, accountId: this.accountId };
    this.r.medicines.set(id, m);
    return clone(m);
  }
  async deleteMedicine(id: string) {
    if (!this.mine(this.r.medicines.get(id))) return false;
    const { schedules, doses } = this.r;
    for (const [key, s] of schedules) if (s.medicineId === id) schedules.delete(key);
    for (const [key, x] of doses) {
      if (x.medicineId !== id) continue;
      this.r.events = this.r.events.filter((e) => e.doseId !== key);
      doses.delete(key);
    }
    this.r.medicines.delete(id);
    return true;
  }

  // ----- schedules -----
  async listSchedules(medicineId: string) {
    return [...this.r.schedules.values()].filter((s) => s.accountId === this.accountId && s.medicineId === medicineId).map(clone);
  }
  async getSchedule(id: string) {
    const s = this.mine(this.r.schedules.get(id));
    return s ? clone(s) : null;
  }
  async createSchedule(input: NewSchedule) {
    if (!this.mine(this.r.medicines.get(input.medicineId))) throw new Error('parent not in account');
    const s: ScheduleRow = {
      id: randomUUID(),
      accountId: this.accountId,
      medicineId: input.medicineId,
      schedule: clone(input.schedule),
      ladder: clone(input.ladder),
      days: clone(input.days ?? DAILY),
      blockNoticeFor: null,
      active: input.active ?? true,
    };
    this.r.schedules.set(s.id, s);
    return clone(s);
  }
  async updateSchedule(id: string, patch: SchedulePatch) {
    const old = this.mine(this.r.schedules.get(id));
    if (!old) return null;
    const s = { ...old, ...clone(patch), id, accountId: this.accountId };
    this.r.schedules.set(id, s);
    return clone(s);
  }
  async listScheduleContexts() {
    const out: ScheduleContext[] = [];
    for (const schedule of this.r.schedules.values()) {
      if (schedule.accountId !== this.accountId) continue;
      const medicine = this.r.medicines.get(schedule.medicineId);
      const person = medicine && this.r.people.get(medicine.personId);
      if (medicine && person) out.push(clone({ schedule, medicine, person }));
    }
    return out;
  }

  // ----- doses -----
  async listDosesBetween(from: Date, to: Date) {
    return (await this.r.listDosesBetween(from, to)).filter((d) => d.accountId === this.accountId);
  }
  async getDose(id: string) {
    const d = this.mine(this.r.doses.get(id));
    return d ? clone(d) : null;
  }

  // ----- events and usage -----
  async listEvents(doseId: string) {
    return this.r.events.filter((e) => e.accountId === this.accountId && e.doseId === doseId).map(clone);
  }
  async calledDoseIds(from: Date, to: Date) {
    const calls = this.r.events.filter((e) => e.accountId === this.accountId && e.type === 'call_started' && e.createdAt >= from && e.createdAt < to);
    return calls.flatMap((e) => (e.doseId ? [e.doseId] : []));
  }
  async addEvent(e: { doseId?: string | null; type: EventType; payload?: unknown }) {
    await this.r.addEvent({ accountId: this.accountId, ...e });
  }
  async countEventsSince(type: EventType, since: Date, personId?: string) {
    return this.r.events.filter(
      (e) =>
        e.accountId === this.accountId &&
        e.type === type &&
        e.createdAt >= since &&
        (personId === undefined || (e.payload as { personId?: string } | null)?.personId === personId),
    ).length;
  }
  async callSecondsSince(since: Date) {
    return this.r.callSecondsSince(this.accountId, since);
  }
}
