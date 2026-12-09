/** Production storage. Uses the Supabase service key; RLS has no policies, so only this service can read or write. */
import type { SupabaseClient } from '@supabase/supabase-js';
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
import {
  alertContactFromRow,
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
  type Row,
} from './mappers.js';

interface DbError {
  message: string;
}

function check(error: DbError | null, what: string): void {
  if (error) throw new Error(`Supabase: ${what} failed: ${error.message}`);
}

const LINK_TABLES = { person: 'people', alert_contact: 'alert_contacts' } as const;

export class SupabaseRepo implements Repo {
  constructor(private db: SupabaseClient) {}

  // ----- helpers -----
  private async one(query: PromiseLike<{ data: Row | null; error: DbError | null }>, what: string): Promise<Row | null> {
    const { data, error } = await query;
    check(error, what);
    return data;
  }

  private async many(query: PromiseLike<{ data: Row[] | null; error: DbError | null }>, what: string): Promise<Row[]> {
    const { data, error } = await query;
    check(error, what);
    return data ?? [];
  }

  private async update(table: string, id: string | number, row: Row, what: string): Promise<Row> {
    const q =
      Object.keys(row).length > 0
        ? this.db.from(table).update(row).eq('id', id).select()
        : this.db.from(table).select().eq('id', id);
    const data = await this.one(q.maybeSingle(), what);
    if (!data) throw new Error(`Supabase: ${what} failed: ${table} ${id} not found`);
    return data;
  }

  // ----- people -----
  async listPeople(): Promise<Person[]> {
    return (await this.many(this.db.from('people').select().order('name'), 'listPeople')).map(personFromRow);
  }
  async getPerson(id: string): Promise<Person | null> {
    const r = await this.one(this.db.from('people').select().eq('id', id).maybeSingle(), 'getPerson');
    return r ? personFromRow(r) : null;
  }
  async createPerson(input: NewPerson): Promise<Person> {
    const row: Row = { name: input.name, phone: input.phone };
    if (input.timezone !== undefined) row.timezone = input.timezone;
    if (input.active !== undefined) row.active = input.active;
    const r = await this.one(this.db.from('people').insert(row).select().single(), 'createPerson');
    return personFromRow(r!);
  }
  async updatePerson(id: string, patch: PersonPatch): Promise<Person> {
    return personFromRow(await this.update('people', id, personPatchToRow(patch), 'updatePerson'));
  }
  async findPersonByChatId(chatId: number): Promise<Person | null> {
    const r = await this.one(this.db.from('people').select().eq('telegram_chat_id', chatId).maybeSingle(), 'findPersonByChatId');
    return r ? personFromRow(r) : null;
  }

  // ----- alert contacts -----
  async listAlertContacts(): Promise<AlertContact[]> {
    return (await this.many(this.db.from('alert_contacts').select().order('created_at'), 'listAlertContacts')).map(alertContactFromRow);
  }
  async createAlertContact(input: { name: string }): Promise<AlertContact> {
    const r = await this.one(this.db.from('alert_contacts').insert({ name: input.name }).select().single(), 'createAlertContact');
    return alertContactFromRow(r!);
  }

  // ----- sign-ups -----
  async addSignup(email: string, at: Date): Promise<boolean> {
    const rows = await this.many(
      this.db.from('signups').upsert({ email: email.toLowerCase(), created_at: at.toISOString() }, { onConflict: 'email', ignoreDuplicates: true }).select('email'),
      'addSignup',
    );
    return rows.length > 0;
  }
  async listSignups(): Promise<Signup[]> {
    return (await this.many(this.db.from('signups').select('email, created_at').order('created_at'), 'listSignups')).map((r) => ({
      email: String(r.email),
      createdAt: new Date(String(r.created_at)),
    }));
  }

  async deleteAlertContact(id: string): Promise<void> {
    const { error } = await this.db.from('alert_contacts').delete().eq('id', id);
    check(error, 'deleteAlertContact');
  }

  // ----- linking -----
  async setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date): Promise<void> {
    const { error } = await this.db
      .from(LINK_TABLES[target.kind])
      .update({ telegram_link_token: token, telegram_link_expires_at: expiresAt.toISOString() })
      .eq('id', target.id);
    check(error, 'setLinkToken');
  }

  async consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null> {
    for (const kind of ['person', 'alert_contact'] as const) {
      // One conditional UPDATE: only one caller can win, so the token is single use.
      const rows = await this.many(
        this.db
          .from(LINK_TABLES[kind])
          .update({ telegram_chat_id: chatId, telegram_link_token: null, telegram_link_expires_at: null })
          .eq('telegram_link_token', token)
          .gt('telegram_link_expires_at', now.toISOString())
          .select('id, name'),
        'consumeLinkToken',
      );
      const hit = rows[0];
      if (hit) return { kind, id: hit.id, name: hit.name };
    }
    // Unknown or expired. Burn an expired token so it cannot linger.
    for (const table of Object.values(LINK_TABLES)) {
      const { error } = await this.db
        .from(table)
        .update({ telegram_link_token: null, telegram_link_expires_at: null })
        .eq('telegram_link_token', token);
      check(error, 'consumeLinkToken cleanup');
    }
    return null;
  }

  // ----- medicines -----
  async listMedicines(personId: string): Promise<Medicine[]> {
    return (await this.many(this.db.from('medicines').select().eq('person_id', personId).order('created_at'), 'listMedicines')).map(medicineFromRow);
  }
  async getMedicine(id: string): Promise<Medicine | null> {
    const r = await this.one(this.db.from('medicines').select().eq('id', id).maybeSingle(), 'getMedicine');
    return r ? medicineFromRow(r) : null;
  }
  async createMedicine(input: NewMedicine): Promise<Medicine> {
    const row: Row = { person_id: input.personId, nickname: input.nickname };
    if (input.active !== undefined) row.active = input.active;
    const r = await this.one(this.db.from('medicines').insert(row).select().single(), 'createMedicine');
    return medicineFromRow(r!);
  }
  async updateMedicine(id: string, patch: MedicinePatch): Promise<Medicine> {
    return medicineFromRow(await this.update('medicines', id, medicinePatchToRow(patch), 'updateMedicine'));
  }

  // ----- schedules -----
  async listSchedules(medicineId: string): Promise<ScheduleRow[]> {
    return (await this.many(this.db.from('schedules').select().eq('medicine_id', medicineId).order('created_at'), 'listSchedules')).map(scheduleFromRow);
  }
  async getSchedule(id: string): Promise<ScheduleRow | null> {
    const r = await this.one(this.db.from('schedules').select().eq('id', id).maybeSingle(), 'getSchedule');
    return r ? scheduleFromRow(r) : null;
  }
  async createSchedule(input: NewSchedule): Promise<ScheduleRow> {
    const r = await this.one(this.db.from('schedules').insert(newScheduleToRow(input)).select().single(), 'createSchedule');
    return scheduleFromRow(r!);
  }
  async updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow> {
    return scheduleFromRow(await this.update('schedules', id, schedulePatchToRow(patch), 'updateSchedule'));
  }
  async listActiveScheduleContexts(): Promise<ScheduleContext[]> {
    const rows = await this.many(
      this.db
        .from('schedules')
        .select('*, medicines!inner(*, people!inner(*))')
        .eq('active', true)
        .eq('medicines.active', true)
        .eq('medicines.people.active', true),
      'listActiveScheduleContexts',
    );
    return rows.map((r) => {
      const { medicines, ...sched } = r;
      const { people, ...med } = medicines;
      return { schedule: scheduleFromRow(sched), medicine: medicineFromRow(med), person: personFromRow(people) };
    });
  }

  // ----- doses -----
  async insertDoses(doses: NewDose[]): Promise<number> {
    if (doses.length === 0) return 0;
    const rows = doses.map((d) => ({
      schedule_id: d.scheduleId,
      medicine_id: d.medicineId,
      person_id: d.personId,
      due_at: d.dueAt.toISOString(),
    }));
    // ON CONFLICT DO NOTHING returns only the rows that were really inserted.
    const inserted = await this.many(
      this.db.from('doses').upsert(rows, { onConflict: 'schedule_id,due_at', ignoreDuplicates: true }).select('id'),
      'insertDoses',
    );
    return inserted.length;
  }
  async listPendingDosesDue(now: Date): Promise<Dose[]> {
    return (
      await this.many(
        this.db.from('doses').select().eq('status', 'pending').lte('due_at', now.toISOString()).order('due_at'),
        'listPendingDosesDue',
      )
    ).map(doseFromRow);
  }
  async listDosesBetween(from: Date, to: Date): Promise<Dose[]> {
    return (
      await this.many(
        this.db.from('doses').select().gte('due_at', from.toISOString()).lt('due_at', to.toISOString()).order('due_at'),
        'listDosesBetween',
      )
    ).map(doseFromRow);
  }
  async getDoses(ids: string[]): Promise<Dose[]> {
    if (ids.length === 0) return [];
    return (await this.many(this.db.from('doses').select().in('id', ids), 'getDoses')).map(doseFromRow);
  }
  async updateDose(id: string, patch: DosePatch): Promise<Dose> {
    return doseFromRow(await this.update('doses', id, dosePatchToRow(patch), 'updateDose'));
  }
  async deleteFuturePendingDoses(scheduleId: string, after: Date): Promise<number> {
    const rows = await this.many(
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
    const row: Row = { person_id: input.personId, dose_ids: input.doseIds, channel: input.channel };
    if (input.telegramChatId !== undefined) row.telegram_chat_id = input.telegramChatId;
    if (input.telegramMessageId !== undefined) row.telegram_message_id = input.telegramMessageId;
    if (input.conversationId !== undefined) row.conversation_id = input.conversationId;
    const r = await this.one(this.db.from('reminders').insert(row).select().single(), 'createReminder');
    return reminderFromRow(r!);
  }
  async updateReminder(id: number, patch: ReminderPatch): Promise<Reminder> {
    return reminderFromRow(await this.update('reminders', id, reminderPatchToRow(patch), 'updateReminder'));
  }
  async getReminder(id: number): Promise<Reminder | null> {
    const r = await this.one(this.db.from('reminders').select().eq('id', id).maybeSingle(), 'getReminder');
    return r ? reminderFromRow(r) : null;
  }
  async findReminderByConversationId(conversationId: string): Promise<Reminder | null> {
    const r = await this.one(this.db.from('reminders').select().eq('conversation_id', conversationId).maybeSingle(), 'findReminderByConversationId');
    return r ? reminderFromRow(r) : null;
  }
  async callSecondsSince(since: Date): Promise<number> {
    const rows = await this.many(
      this.db.from('reminders').select('call_seconds').eq('channel', 'call').gte('created_at', since.toISOString()),
      'callSecondsSince',
    );
    return rows.reduce((sum, r) => sum + (r.call_seconds ?? 0), 0);
  }

  // ----- events -----
  async addEvent(e: { doseId?: string | null; type: EventRow['type']; payload?: unknown }): Promise<void> {
    const { error } = await this.db.from('events').insert({ dose_id: e.doseId ?? null, type: e.type, payload: e.payload ?? null });
    check(error, 'addEvent');
  }
  async listEvents(doseId: string): Promise<EventRow[]> {
    return (await this.many(this.db.from('events').select().eq('dose_id', doseId).order('id'), 'listEvents')).map(eventFromRow);
  }
}
