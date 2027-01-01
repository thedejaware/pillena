/** Production storage. Uses the Supabase service key; RLS has no policies, so only this service can read or write. */
import type { SupabaseClient } from '@supabase/supabase-js';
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
  PlanId,
  Reminder,
  ReminderPatch,
  Repo,
  ScheduleContext,
  SchedulePatch,
  ScheduleRow,
  NewWhatsappAlert,
  WhatsappAlert,
} from '../types.js';
import { AlreadyLinkedError } from '../types.js';
import {
  accountFromRow,
  alertContactFromRow,
  carerFromRow,
  doseFromRow,
  dosePatchToRow,
  eventFromRow,
  medicineFromRow,
  medicinePatchToRow,
  newScheduleToRow,
  personFromRow,
  personPatchToRow,
  reminderFromRow,
  reminderPatchToRow,
  schedulePatchToRow,
  scheduleFromRow,
  whatsappAlertFromRow,
  type Row,
} from './mappers.js';

interface DbError {
  message: string;
  code?: string;
}

const UNIQUE_VIOLATION = '23505';
/** The row this one points to does not exist: it was deleted a moment ago. */
const PARENT_GONE = '23503';

function check(error: DbError | null, what: string): void {
  if (error) throw new Error(`Supabase: ${what} failed: ${error.message}`);
}

const LINK_TABLES = { person: 'people', alert_contact: 'alert_contacts' } as const;
const WITH_PLAN = '*, plans(*)';
const WITH_FAMILY = '*, families(*, plans(*))';

/** `r` comes from family_users with WITH_FAMILY: the family row (with its plan) is nested under `families`. */
function accountAndCarerFromRow(r: Row): { account: Account; carer: Carer } {
  return { account: accountFromRow(r.families), carer: carerFromRow(r) };
}

async function one(query: PromiseLike<{ data: Row | null; error: DbError | null }>, what: string): Promise<Row | null> {
  const { data, error } = await query;
  check(error, what);
  return data;
}

async function many(query: PromiseLike<{ data: Row[] | null; error: DbError | null }>, what: string): Promise<Row[]> {
  const { data, error } = await query;
  check(error, what);
  return data ?? [];
}

/** Supabase cuts a result at 1000 rows without an error. */
const PAGE_SIZE = 1000;

/** Reads every row of a query, page by page, until a short page comes back. The query needs a stable order. */
export async function allPages(
  page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: DbError | null }>,
  what: string,
  pageSize = PAGE_SIZE,
): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += pageSize) {
    const rows = await many(page(from, from + pageSize - 1), what);
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

/** Updates one row by id (and by account when given). Returns null when no such row. An empty patch just reads the row. */
async function updateById(db: SupabaseClient, table: string, id: string | number, row: Row, what: string, accountId?: string): Promise<Row | null> {
  let q = Object.keys(row).length > 0 ? db.from(table).update(row).eq('id', id).select() : db.from(table).select().eq('id', id);
  if (accountId !== undefined) q = q.eq('family_id', accountId);
  return one(q.maybeSingle(), what);
}

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  forAccount(accountId: string): AccountRepo {
    return new SupabaseAccountRepo(this.db, accountId);
  }

  // ----- accounts -----
  async getAccount(id: string): Promise<Account | null> {
    const r = await one(this.db.from('families').select(WITH_PLAN).eq('id', id).maybeSingle(), 'getAccount');
    return r ? accountFromRow(r) : null;
  }

  async createAccountWithOwner(input: NewAccount): Promise<{ account: Account; carer: Carer; created: boolean }> {
    const acc = await one(
      this.db.from('families').insert({ timezone: input.timezone, plan_id: input.planId }).select(WITH_PLAN).single(),
      'createAccountWithOwner (account)',
    );
    const { data, error } = await this.db
      .from('family_users')
      .insert({ family_id: acc!.id, user_id: input.authUserId, email: input.email.toLowerCase(), role: 'owner' })
      .select()
      .single();
    if (!error) return { account: accountFromRow(acc!), carer: carerFromRow(data!), created: true };

    // The new account is not needed in any failure case.
    const { error: undoError } = await this.db.from('families').delete().eq('id', acc!.id);
    check(undoError, 'createAccountWithOwner (undo)');
    if (error.code === UNIQUE_VIOLATION) {
      // This login already has an account (two first requests at the same time): use that one.
      const existing = await this.findAccountByAuthUserId(input.authUserId);
      if (existing) return { ...existing, created: false };
    }
    check(error, 'createAccountWithOwner (carer)');
    throw new Error('Supabase: createAccountWithOwner failed');
  }

  async findAccountByAuthUserId(authUserId: string): Promise<{ account: Account; carer: Carer } | null> {
    const r = await one(this.db.from('family_users').select(WITH_FAMILY).eq('user_id', authUserId).maybeSingle(), 'findAccountByAuthUserId');
    return r ? accountAndCarerFromRow(r) : null;
  }

  async findOwnerByEmail(email: string): Promise<{ account: Account; carer: Carer } | null> {
    const r = await one(
      this.db.from('family_users').select(WITH_FAMILY).eq('role', 'owner').eq('email', email.toLowerCase()).limit(1).maybeSingle(),
      'findOwnerByEmail',
    );
    return r ? accountAndCarerFromRow(r) : null;
  }

  async setAccountPlan(accountId: string, planId: PlanId): Promise<Account> {
    const r = await one(this.db.from('families').update({ plan_id: planId }).eq('id', accountId).select(WITH_PLAN).maybeSingle(), 'setAccountPlan');
    if (!r) throw new Error(`Supabase: setAccountPlan failed: account ${accountId} not found`);
    return accountFromRow(r);
  }

  /** One delete: migration 1's `on delete cascade` removes every child row. */
  async deleteAccount(accountId: string): Promise<void> {
    const { error } = await this.db.from('families').delete().eq('id', accountId);
    if (error) throw new Error(`Supabase: deleteAccount failed: ${error.message}`);
  }

  // ----- people, medicines, schedules (by id, across accounts) -----
  async getPerson(id: string): Promise<Person | null> {
    const r = await one(this.db.from('people').select().eq('id', id).maybeSingle(), 'getPerson');
    return r ? personFromRow(r) : null;
  }
  async updatePerson(id: string, patch: PersonPatch): Promise<Person> {
    const r = await updateById(this.db, 'people', id, personPatchToRow(patch), 'updatePerson');
    if (!r) throw new Error(`Supabase: updatePerson failed: people ${id} not found`);
    return personFromRow(r);
  }
  async listPeopleWaitingForPhone(chatId: number): Promise<Person[]> {
    return (
      await many(
        this.db.from('people').select().eq('telegram_chat_id', chatId).eq('call_consent', 'asked').not('call_consent_at', 'is', null),
        'listPeopleWaitingForPhone',
      )
    ).map(personFromRow);
  }
  async confirmSharedPhone(chatId: number, phone: string, now: Date): Promise<Person[]> {
    return (
      await many(
        this.db
          .from('people')
          .update({ call_consent: 'yes', call_consent_at: now.toISOString() })
          .eq('telegram_chat_id', chatId)
          .eq('phone', phone)
          .eq('call_consent', 'asked')
          .not('call_consent_at', 'is', null)
          .select(),
        'confirmSharedPhone',
      )
    ).map(personFromRow);
  }
  async getMedicine(id: string): Promise<Medicine | null> {
    const r = await one(this.db.from('medicines').select().eq('id', id).maybeSingle(), 'getMedicine');
    return r ? medicineFromRow(r) : null;
  }
  async getSchedule(id: string): Promise<ScheduleRow | null> {
    const r = await one(this.db.from('schedules').select().eq('id', id).maybeSingle(), 'getSchedule');
    return r ? scheduleFromRow(r) : null;
  }
  async updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow> {
    const r = await updateById(this.db, 'schedules', id, schedulePatchToRow(patch), 'updateSchedule');
    if (!r) throw new Error(`Supabase: updateSchedule failed: schedules ${id} not found`);
    return scheduleFromRow(r);
  }
  async listActiveScheduleContexts(): Promise<ScheduleContext[]> {
    const rows = await allPages(
      (a, b) =>
        this.db
          .from('schedules')
          .select(WITH_MEDICINE_AND_PERSON)
          .eq('active', true)
          .eq('medicines.active', true)
          .eq('medicines.people.active', true)
          .order('id')
          .range(a, b),
      'listActiveScheduleContexts',
    );
    return rows.map(contextFromRow);
  }

  // ----- alert contacts -----
  async listAlertContacts(accountId: string): Promise<AlertContact[]> {
    return (await many(this.db.from('alert_contacts').select().eq('family_id', accountId).order('created_at'), 'listAlertContacts')).map(alertContactFromRow);
  }

  // ----- linking -----
  async consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null> {
    for (const kind of ['person', 'alert_contact'] as const) {
      // One conditional UPDATE: only one caller can win, so the token is single use.
      const { data, error } = await this.db
        .from(LINK_TABLES[kind])
        .update({ telegram_chat_id: chatId, telegram_link_token: null, telegram_link_expires_at: null })
        .eq('telegram_link_token', token)
        .gt('telegram_link_expires_at', now.toISOString())
        .select();
      if (error?.code === UNIQUE_VIOLATION) {
        // The chat is already linked in this account. The failed UPDATE kept the token, so burn it (like the memory repo).
        await this.burnToken(token);
        throw new Error('chat already linked in this account');
      }
      check(error, 'consumeLinkToken');
      const hit = (data as Row[] | null)?.[0];
      if (hit) {
        // Its own update, only when needed: before the WhatsApp migration these columns do not exist.
        // Until it runs, both are set and Telegram wins (channel.ts), so no message goes out twice.
        if (hit.whatsapp_user_id != null) await this.clearWhatsapp(LINK_TABLES[kind], 'id', hit.id);
        return { kind, id: hit.id, name: hit.name, accountId: hit.family_id };
      }
    }
    // Unknown or expired. Burn an expired token so it cannot linger.
    await this.burnToken(token);
    return null;
  }

  // ----- WhatsApp -----
  /** True when the database says that the WhatsApp migration did not run. Another error does not count. */
  async whatsappTablesMissing(): Promise<boolean> {
    const { error } = await this.db.from('whatsapp_alerts').select('id').limit(1);
    return error?.code === 'PGRST205' || error?.code === '42P01';
  }

  private async clearWhatsapp(table: string, column: string, value: string): Promise<Row[]> {
    return many(this.db.from(table).update({ whatsapp_user_id: null, whatsapp_last_message_at: null }).eq(column, value).select(), 'clearWhatsapp');
  }

  async consumeWhatsappLinkToken(token: string, userId: string, messageAt: Date, now: Date): Promise<LinkTarget | null> {
    for (const kind of ['person', 'alert_contact'] as const) {
      // One conditional UPDATE, as for Telegram: single use, and the old link and the consent end in the same step.
      const { data, error } = await this.db
        .from(LINK_TABLES[kind])
        .update({
          whatsapp_user_id: userId,
          whatsapp_last_message_at: messageAt.toISOString(),
          telegram_chat_id: null,
          telegram_link_token: null,
          telegram_link_expires_at: null,
          ...(kind === 'person' ? { call_consent: 'none', call_consent_at: null, call_consent_asked_at: null } : {}),
        })
        .eq('telegram_link_token', token)
        .gt('telegram_link_expires_at', now.toISOString())
        .select('id, name, family_id');
      if (error?.code === UNIQUE_VIOLATION) {
        await this.burnToken(token);
        throw new AlreadyLinkedError();
      }
      check(error, 'consumeWhatsappLinkToken');
      const hit = (data as Row[] | null)?.[0];
      if (hit) return { kind, id: hit.id, name: hit.name, accountId: hit.family_id };
    }
    await this.burnToken(token);
    return null;
  }
  async touchWhatsappUser(userId: string, at: Date): Promise<void> {
    const iso = at.toISOString();
    for (const table of Object.values(LINK_TABLES)) {
      const { error } = await this.db
        .from(table)
        .update({ whatsapp_last_message_at: iso })
        .eq('whatsapp_user_id', userId)
        .or(`whatsapp_last_message_at.is.null,whatsapp_last_message_at.lt."${iso}"`);
      check(error, 'touchWhatsappUser');
    }
  }
  async closeWhatsappWindow(userId: string): Promise<void> {
    for (const table of Object.values(LINK_TABLES)) {
      const { error } = await this.db.from(table).update({ whatsapp_last_message_at: null }).eq('whatsapp_user_id', userId);
      check(error, 'closeWhatsappWindow');
    }
  }
  async unlinkWhatsappUser(userId: string): Promise<LinkTarget[]> {
    const gone: LinkTarget[] = [];
    for (const kind of ['person', 'alert_contact'] as const) {
      const rows = await this.clearWhatsapp(LINK_TABLES[kind], 'whatsapp_user_id', userId);
      gone.push(...rows.map((r) => ({ kind, id: r.id, name: r.name, accountId: r.family_id })));
    }
    return gone;
  }
  async changeWhatsappUser(oldId: string, newId: string): Promise<void> {
    // A refused link in one table must not stop the others: the buttons of sent reminders have to work.
    let refused = false;
    for (const table of ['reminders', ...Object.values(LINK_TABLES)]) {
      const { error } = await this.db.from(table).update({ whatsapp_user_id: newId }).eq('whatsapp_user_id', oldId);
      if (error?.code === UNIQUE_VIOLATION) refused = true;
      else check(error, 'changeWhatsappUser');
    }
    if (refused) throw new AlreadyLinkedError();
  }
  async hasWhatsappEvent(key: string): Promise<boolean> {
    return (await one(this.db.from('whatsapp_events').select('id').eq('id', key).maybeSingle(), 'hasWhatsappEvent')) !== null;
  }
  async saveWhatsappEvent(key: string): Promise<void> {
    const { error } = await this.db.from('whatsapp_events').upsert({ id: key }, { onConflict: 'id', ignoreDuplicates: true });
    check(error, 'saveWhatsappEvent');
  }
  async createWhatsappAlert(input: NewWhatsappAlert): Promise<WhatsappAlert> {
    const row = { family_id: input.accountId, contact_id: input.contactId, person_id: input.personId, dose_ids: input.doseIds, kind: input.kind };
    return whatsappAlertFromRow((await one(this.db.from('whatsapp_alerts').insert(row).select().single(), 'createWhatsappAlert'))!);
  }
  async getWhatsappAlert(id: number): Promise<WhatsappAlert | null> {
    const r = await one(this.db.from('whatsapp_alerts').select().eq('id', id).maybeSingle(), 'getWhatsappAlert');
    return r ? whatsappAlertFromRow(r) : null;
  }
  async updateWhatsappAlert(id: number, patch: Partial<Pick<WhatsappAlert, 'tries' | 'retryAt'>>): Promise<void> {
    const row: Row = {};
    if (patch.tries !== undefined) row.tries = patch.tries;
    if (patch.retryAt !== undefined) row.retry_at = patch.retryAt?.toISOString() ?? null;
    const { error } = await this.db.from('whatsapp_alerts').update(row).eq('id', id);
    check(error, 'updateWhatsappAlert');
  }
  async listWhatsappAlertsDue(now: Date): Promise<WhatsappAlert[]> {
    return (await many(this.db.from('whatsapp_alerts').select().lte('retry_at', now.toISOString()).order('id'), 'listWhatsappAlertsDue')).map(whatsappAlertFromRow);
  }
  async forgetOldWhatsappRows(before: Date): Promise<void> {
    for (const table of ['whatsapp_events', 'whatsapp_alerts']) {
      const { error } = await this.db.from(table).delete().lt('created_at', before.toISOString());
      check(error, 'forgetOldWhatsappRows');
    }
  }

  private async burnToken(token: string): Promise<void> {
    for (const table of Object.values(LINK_TABLES)) {
      const { error } = await this.db.from(table).update({ telegram_link_token: null, telegram_link_expires_at: null }).eq('telegram_link_token', token);
      check(error, 'consumeLinkToken cleanup');
    }
  }

  // ----- doses -----
  async insertDoses(doses: NewDose[]): Promise<number> {
    if (doses.length === 0) return 0;
    const rows = doses.map((d) => ({
      family_id: d.accountId,
      schedule_id: d.scheduleId,
      medicine_id: d.medicineId,
      person_id: d.personId,
      due_at: d.dueAt.toISOString(),
    }));
    // ON CONFLICT DO NOTHING returns only the rows that were really inserted.
    const { data, error } = await this.db.from('doses').upsert(rows, { onConflict: 'schedule_id,due_at', ignoreDuplicates: true }).select('id');
    if (error?.code === PARENT_GONE) return 0;
    check(error, 'insertDoses');
    return data?.length ?? 0;
  }
  async listPendingDosesDue(now: Date): Promise<Dose[]> {
    return (
      await allPages(
        (a, b) => this.db.from('doses').select().eq('status', 'pending').lte('due_at', now.toISOString()).order('due_at').order('id').range(a, b),
        'listPendingDosesDue',
      )
    ).map(doseFromRow);
  }
  async listDosesBetween(from: Date, to: Date): Promise<Dose[]> {
    return (
      await allPages(
        (a, b) =>
          this.db.from('doses').select().gte('due_at', from.toISOString()).lt('due_at', to.toISOString()).order('due_at').order('id').range(a, b),
        'listDosesBetween',
      )
    ).map(doseFromRow);
  }
  async getDoses(ids: string[]): Promise<Dose[]> {
    if (ids.length === 0) return [];
    return (await many(this.db.from('doses').select().in('id', ids), 'getDoses')).map(doseFromRow);
  }
  async updateDose(id: string, patch: DosePatch): Promise<Dose | null> {
    const r = await updateById(this.db, 'doses', id, dosePatchToRow(patch), 'updateDose');
    return r ? doseFromRow(r) : null;
  }
  async deleteFuturePendingDoses(scheduleId: string, after: Date): Promise<number> {
    const rows = await many(
      this.db
        .from('doses')
        .delete()
        .eq('schedule_id', scheduleId)
        .eq('status', 'pending')
        .eq('step_index', 0)
        .gt('due_at', after.toISOString())
        .select('id'),
      'deleteFuturePendingDoses',
    );
    return rows.length;
  }

  // ----- reminders -----
  async createReminder(input: NewReminder): Promise<Reminder> {
    const row: Row = { family_id: input.accountId, person_id: input.personId, dose_ids: input.doseIds, channel: input.channel };
    if (input.telegramChatId !== undefined) row.telegram_chat_id = input.telegramChatId;
    if (input.telegramMessageId !== undefined) row.telegram_message_id = input.telegramMessageId;
    if (input.conversationId !== undefined) row.conversation_id = input.conversationId;
    if (input.whatsappUserId !== undefined) row.whatsapp_user_id = input.whatsappUserId;
    const r = await one(this.db.from('reminders').insert(row).select().single(), 'createReminder');
    return reminderFromRow(r!);
  }
  async updateReminder(id: number, patch: ReminderPatch): Promise<Reminder> {
    const r = await updateById(this.db, 'reminders', id, reminderPatchToRow(patch), 'updateReminder');
    if (!r) throw new Error(`Supabase: updateReminder failed: reminders ${id} not found`);
    return reminderFromRow(r);
  }
  async getReminder(id: number): Promise<Reminder | null> {
    const r = await one(this.db.from('reminders').select().eq('id', id).maybeSingle(), 'getReminder');
    return r ? reminderFromRow(r) : null;
  }
  async findReminderByConversationId(conversationId: string): Promise<Reminder | null> {
    const r = await one(this.db.from('reminders').select().eq('conversation_id', conversationId).maybeSingle(), 'findReminderByConversationId');
    return r ? reminderFromRow(r) : null;
  }
  async callSecondsSince(accountId: string, since: Date): Promise<number> {
    return callSeconds(this.db, accountId, since);
  }

  // ----- events -----
  async addEvent(e: { accountId: string; doseId?: string | null; type: EventType; payload?: unknown }): Promise<void> {
    await insertEvent(this.db, e);
  }
  async listEvents(doseId: string): Promise<EventRow[]> {
    return (await many(this.db.from('events').select().eq('dose_id', doseId).order('id'), 'listEvents')).map(eventFromRow);
  }
}

const WITH_MEDICINE_AND_PERSON = '*, medicines!inner(*, people!inner(*))';

function contextFromRow(r: Row): ScheduleContext {
  const { medicines, ...sched } = r;
  const { people, ...med } = medicines;
  return { schedule: scheduleFromRow(sched), medicine: medicineFromRow(med), person: personFromRow(people) };
}

/** An event of a dose that is gone is dropped: there is nothing left to log it on. */
async function insertEvent(db: SupabaseClient, e: { accountId: string; doseId?: string | null; type: EventType; payload?: unknown }): Promise<void> {
  const { error } = await db.from('events').insert({ family_id: e.accountId, dose_id: e.doseId ?? null, type: e.type, payload: e.payload ?? null });
  if (e.doseId && error?.code === PARENT_GONE) return;
  check(error, 'addEvent');
}

async function callSeconds(db: SupabaseClient, accountId: string, since: Date): Promise<number> {
  const rows = await many(
    db.from('reminders').select('call_seconds').eq('family_id', accountId).eq('channel', 'call').gte('created_at', since.toISOString()),
    'callSecondsSince',
  );
  return rows.reduce((sum, r) => sum + (r.call_seconds ?? 0), 0);
}

/** Every read filters by family_id, every create sets it, every update and delete matches id and family_id. A foreign row is "not found". */
class SupabaseAccountRepo implements AccountRepo {
  constructor(
    private db: SupabaseClient,
    readonly accountId: string,
  ) {}

  async getAccount(): Promise<Account> {
    const r = await one(this.db.from('families').select(WITH_PLAN).eq('id', this.accountId).maybeSingle(), 'getAccount');
    if (!r) throw new Error(`Supabase: getAccount failed: account ${this.accountId} not found`);
    return accountFromRow(r);
  }

  // ----- people -----
  async listPeople(): Promise<Person[]> {
    return (await many(this.db.from('people').select().eq('family_id', this.accountId).order('name'), 'listPeople')).map(personFromRow);
  }
  async getPerson(id: string): Promise<Person | null> {
    const r = await one(this.db.from('people').select().eq('id', id).eq('family_id', this.accountId).maybeSingle(), 'getPerson');
    return r ? personFromRow(r) : null;
  }
  async createPerson(input: NewPerson): Promise<Person> {
    const row: Row = { family_id: this.accountId, name: input.name, phone: input.phone };
    if (input.timezone !== undefined) row.timezone = input.timezone;
    if (input.active !== undefined) row.active = input.active;
    const r = await one(this.db.from('people').insert(row).select().single(), 'createPerson');
    return personFromRow(r!);
  }
  async updatePerson(id: string, patch: PersonPatch): Promise<Person | null> {
    const r = await updateById(this.db, 'people', id, personPatchToRow(patch), 'updatePerson', this.accountId);
    return r ? personFromRow(r) : null;
  }
  /** One delete: `on delete cascade` removes every child row. The Telegram link is a column of the person. */
  async deletePerson(id: string): Promise<boolean> {
    const rows = await many(this.db.from('people').delete().eq('id', id).eq('family_id', this.accountId).select('id'), 'deletePerson');
    return rows.length > 0;
  }
  async countPeople(): Promise<number> {
    const { count, error } = await this.db.from('people').select('id', { count: 'exact', head: true }).eq('family_id', this.accountId);
    check(error, 'countPeople');
    return count ?? 0;
  }

  // ----- alert contacts -----
  async listAlertContacts(): Promise<AlertContact[]> {
    return (await many(this.db.from('alert_contacts').select().eq('family_id', this.accountId).order('created_at'), 'listAlertContacts')).map(alertContactFromRow);
  }
  async getAlertContact(id: string): Promise<AlertContact | null> {
    const r = await one(this.db.from('alert_contacts').select().eq('id', id).eq('family_id', this.accountId).maybeSingle(), 'getAlertContact');
    return r ? alertContactFromRow(r) : null;
  }
  async createAlertContact(input: { name: string }): Promise<AlertContact> {
    const r = await one(
      this.db.from('alert_contacts').insert({ family_id: this.accountId, name: input.name }).select().single(),
      'createAlertContact',
    );
    return alertContactFromRow(r!);
  }
  async deleteAlertContact(id: string): Promise<boolean> {
    const rows = await many(this.db.from('alert_contacts').delete().eq('id', id).eq('family_id', this.accountId).select('id'), 'deleteAlertContact');
    return rows.length > 0;
  }

  // ----- linking -----
  async setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date): Promise<boolean> {
    const rows = await many(
      this.db
        .from(LINK_TABLES[target.kind])
        .update({ telegram_link_token: token, telegram_link_expires_at: expiresAt.toISOString() })
        .eq('id', target.id)
        .eq('family_id', this.accountId)
        .select('id'),
      'setLinkToken',
    );
    return rows.length > 0;
  }

  // ----- medicines -----
  async listMedicines(personId: string): Promise<Medicine[]> {
    return (
      await many(
        this.db.from('medicines').select().eq('family_id', this.accountId).eq('person_id', personId).order('created_at'),
        'listMedicines',
      )
    ).map(medicineFromRow);
  }
  async getMedicine(id: string): Promise<Medicine | null> {
    const r = await one(this.db.from('medicines').select().eq('id', id).eq('family_id', this.accountId).maybeSingle(), 'getMedicine');
    return r ? medicineFromRow(r) : null;
  }
  async createMedicine(input: NewMedicine): Promise<Medicine> {
    // A person of another account fails the (person_id, family_id) link in the database.
    const row: Row = { family_id: this.accountId, person_id: input.personId, nickname: input.nickname };
    if (input.active !== undefined) row.active = input.active;
    const r = await one(this.db.from('medicines').insert(row).select().single(), 'createMedicine');
    return medicineFromRow(r!);
  }
  async updateMedicine(id: string, patch: MedicinePatch): Promise<Medicine | null> {
    const r = await updateById(this.db, 'medicines', id, medicinePatchToRow(patch), 'updateMedicine', this.accountId);
    return r ? medicineFromRow(r) : null;
  }
  /** One delete: `on delete cascade` removes its schedules, their doses and the doses' events. */
  async deleteMedicine(id: string): Promise<boolean> {
    const rows = await many(this.db.from('medicines').delete().eq('id', id).eq('family_id', this.accountId).select('id'), 'deleteMedicine');
    return rows.length > 0;
  }

  // ----- schedules -----
  async listSchedules(medicineId: string): Promise<ScheduleRow[]> {
    return (
      await many(
        this.db.from('schedules').select().eq('family_id', this.accountId).eq('medicine_id', medicineId).order('created_at'),
        'listSchedules',
      )
    ).map(scheduleFromRow);
  }
  async getSchedule(id: string): Promise<ScheduleRow | null> {
    const r = await one(this.db.from('schedules').select().eq('id', id).eq('family_id', this.accountId).maybeSingle(), 'getSchedule');
    return r ? scheduleFromRow(r) : null;
  }
  async createSchedule(input: NewSchedule): Promise<ScheduleRow> {
    // A medicine of another account fails the (medicine_id, family_id) link in the database.
    const r = await one(
      this.db.from('schedules').insert({ ...newScheduleToRow(input), family_id: this.accountId }).select().single(),
      'createSchedule',
    );
    return scheduleFromRow(r!);
  }
  async updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow | null> {
    const r = await updateById(this.db, 'schedules', id, schedulePatchToRow(patch), 'updateSchedule', this.accountId);
    return r ? scheduleFromRow(r) : null;
  }
  async listScheduleContexts(): Promise<ScheduleContext[]> {
    const rows = await allPages(
      (a, b) => this.db.from('schedules').select(WITH_MEDICINE_AND_PERSON).eq('family_id', this.accountId).order('id').range(a, b),
      'listScheduleContexts',
    );
    return rows.map(contextFromRow);
  }

  // ----- doses -----
  async listDosesBetween(from: Date, to: Date): Promise<Dose[]> {
    return (
      await many(
        this.db
          .from('doses')
          .select()
          .eq('family_id', this.accountId)
          .gte('due_at', from.toISOString())
          .lt('due_at', to.toISOString())
          .order('due_at'),
        'listDosesBetween',
      )
    ).map(doseFromRow);
  }
  async getDose(id: string): Promise<Dose | null> {
    const r = await one(this.db.from('doses').select().eq('id', id).eq('family_id', this.accountId).maybeSingle(), 'getDose');
    return r ? doseFromRow(r) : null;
  }

  // ----- events and usage -----
  async listEvents(doseId: string): Promise<EventRow[]> {
    return (
      await many(this.db.from('events').select().eq('family_id', this.accountId).eq('dose_id', doseId).order('id'), 'listEvents')
    ).map(eventFromRow);
  }
  async calledDoseIds(from: Date, to: Date): Promise<string[]> {
    const rows = await many(
      this.db
        .from('events')
        .select('dose_id')
        .eq('family_id', this.accountId)
        .eq('type', 'call_started')
        .not('dose_id', 'is', null)
        .gte('created_at', from.toISOString())
        .lt('created_at', to.toISOString()),
      'calledDoseIds',
    );
    return rows.map((r) => r.dose_id);
  }
  async addEvent(e: { doseId?: string | null; type: EventType; payload?: unknown }): Promise<void> {
    await insertEvent(this.db, { accountId: this.accountId, ...e });
  }
  async countEventsSince(type: EventType, since: Date, personId?: string): Promise<number> {
    let query = this.db
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('family_id', this.accountId)
      .eq('type', type)
      .gte('created_at', since.toISOString());
    if (personId !== undefined) query = query.eq('payload->>personId', personId);
    const { count, error } = await query;
    check(error, 'countEventsSince');
    return count ?? 0;
  }
  async callSecondsSince(since: Date): Promise<number> {
    return callSeconds(this.db, this.accountId, since);
  }
}
