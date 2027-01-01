/**
 * Shared contracts. Every part of Pillena (engine, Telegram, ElevenLabs, admin API)
 * builds against these types. Change them only on purpose.
 */
import type { Schedule } from './domain/schedule.js';
import type { DayRule } from './domain/days.js';
import type { ConfirmChannel, LadderConfig, MissedReason } from './domain/ladder.js';

export type { Schedule, LadderConfig, ConfirmChannel, MissedReason };

// ---------- Entities ----------

// ---------- Accounts and plans ----------

export type PlanId = string; // 'free' | 'calls_5' | 'calls_10' | 'super_admin' today; rows live in the plans table

export interface Plan {
  id: PlanId;
  name: string;
  callsEnabled: boolean;
  callMinutesPerMonth: number;
  maxPeople: number;
  priceCents: number;
  currency: string;
  isPublic: boolean;
}

/** callMinutesPerMonth and maxPeople are read from the account's plan (callMinutesPerMonth = 0 when the plan has calls off). */
export interface Account {
  id: string;
  timezone: string;
  plan: Plan;
  callMinutesPerMonth: number;
  maxPeople: number;
  createdAt: Date;
}

export interface Carer {
  id: string;
  accountId: string;
  authUserId: string;
  email: string;
  role: 'owner' | 'member';
}

export type CallConsent = 'none' | 'asked' | 'yes' | 'no';

export interface NewAccount {
  authUserId: string;
  email: string;
  timezone: string;
  planId: PlanId;
}

// ---------- Entities ----------

/**
 * Where messages go. Missing or null = not on WhatsApp. At most one of Telegram and WhatsApp is used (see channel.ts).
 * Rows read before the WhatsApp migration do not have these fields.
 */
export interface WhatsappLink {
  /** WhatsApp's own id for this user, as text (e.g. "AE.1349…"). It is not their phone number. */
  whatsappUserId?: string | null;
  /** Their last message to us. For 24 hours after it WhatsApp allows normal messages; later only templates. */
  whatsappLastMessageAt?: Date | null;
}

export interface Person extends WhatsappLink {
  id: string;
  accountId: string;
  name: string;
  /** E.164, e.g. +9715xxxxxxxx */
  phone: string;
  telegramChatId: number | null;
  /** IANA zone, e.g. Asia/Dubai */
  timezone: string;
  active: boolean;
  /** 'yes' = tapped Yes AND shared this phone number from their own Telegram. Only 'yes' allows calls. */
  callConsent: CallConsent;
  /** When they answered. 'asked' with a date here = tapped Yes, but the phone number is not confirmed yet. */
  callConsentAt: Date | null;
  callConsentAskedAt: Date | null;
}

export interface Medicine {
  id: string;
  accountId: string;
  personId: string;
  /** "morning pill". Never the real drug name (Telegram is not end-to-end encrypted). */
  nickname: string;
  active: boolean;
}

export interface ScheduleRow {
  id: string;
  accountId: string;
  medicineId: string;
  schedule: Schedule;
  ladder: LadderConfig;
  /** Which days doses are made: daily (default), every N days, or a cycle. */
  days: DayRule;
  /** Block start date ("YYYY-MM-DD") whose evening-before heads-up was already sent. */
  blockNoticeFor: string | null;
  active: boolean;
}

export type DoseStatus = 'pending' | 'taken' | 'missed';

export interface Dose {
  id: string;
  accountId: string;
  scheduleId: string;
  medicineId: string;
  personId: string;
  dueAt: Date;
  status: DoseStatus;
  /** How many ladder steps were already sent. */
  stepIndex: number;
  lastStepAt: Date | null;
  confirmedVia: ConfirmChannel | null;
  confirmedAt: Date | null;
  late: boolean;
  missedReason: MissedReason | null;
}

export interface AlertContact extends WhatsappLink {
  id: string;
  accountId: string;
  name: string;
  telegramChatId: number | null;
}

/** One message or one phone call that covers one or more doses. */
export interface Reminder {
  id: number;
  accountId: string;
  personId: string;
  doseIds: string[];
  channel: 'telegram' | 'call' | 'whatsapp';
  telegramChatId: number | null;
  telegramMessageId: number | null;
  /** Who got it (WhatsApp only). Only this user may press its buttons. */
  whatsappUserId?: string | null;
  /** ElevenLabs conversation id (call only). */
  conversationId: string | null;
  /** Filled by the post-call webhook (call only). */
  callSeconds: number | null;
  createdAt: Date;
}

/**
 * One WhatsApp alert to one contact. WhatsApp can say "not delivered" minutes after it took the message,
 * so the alert is remembered and sent again. It holds only ids; the text is made new each time.
 */
export interface WhatsappAlert {
  id: number;
  accountId: string;
  contactId: string;
  personId: string;
  doseIds: string[];
  kind: 'missed' | 'late_taken';
  /** How many times it was sent. */
  tries: number;
  /** When to send it again. null = nothing to do. */
  retryAt: Date | null;
  createdAt: Date;
}

export type EventType =
  | 'wa_sent'
  | 'wa_button'
  | 'wa_linked'
  | 'wa_unlinked'
  | 'wa_failed'
  | 'tg_sent'
  | 'tg_skipped_unlinked'
  | 'tg_button'
  | 'tg_linked'
  | 'call_started'
  | 'call_failed'
  | 'call_webhook'
  | 'missed'
  | 'alert_sent'
  | 'block_notice'
  | 'block_end_notice'
  | 'test_call'
  | 'test_telegram'
  | 'consent_asked'
  | 'consent_answer'
  | 'error';

export interface EventRow {
  id: number;
  accountId: string;
  doseId: string | null;
  type: EventType;
  payload: unknown;
  createdAt: Date;
}

// ---------- Inputs ----------

export type NewPerson = Pick<Person, 'name' | 'phone'> &
  Partial<Pick<Person, 'timezone' | 'active'>>;
export type PersonPatch = Partial<Omit<Person, 'id' | 'accountId'>>;

export type NewMedicine = Pick<Medicine, 'personId' | 'nickname'> & Partial<Pick<Medicine, 'active'>>;
export type MedicinePatch = Partial<Omit<Medicine, 'id' | 'accountId' | 'personId'>>;

export type NewSchedule = Pick<ScheduleRow, 'medicineId' | 'schedule' | 'ladder'> & Partial<Pick<ScheduleRow, 'days' | 'active'>>;
export type SchedulePatch = Partial<Pick<ScheduleRow, 'schedule' | 'ladder' | 'days' | 'blockNoticeFor' | 'active'>>;

/** The engine copies accountId from the schedule context's person. */
export type NewDose = Pick<Dose, 'accountId' | 'scheduleId' | 'medicineId' | 'personId' | 'dueAt'>;
export type DosePatch = Partial<Omit<Dose, 'id' | 'accountId' | 'scheduleId' | 'medicineId' | 'personId' | 'dueAt'>>;

export type NewReminder = Pick<Reminder, 'accountId' | 'personId' | 'doseIds' | 'channel'> &
  Partial<Pick<Reminder, 'telegramChatId' | 'telegramMessageId' | 'conversationId' | 'whatsappUserId'>>;
export type NewWhatsappAlert = Pick<WhatsappAlert, 'accountId' | 'contactId' | 'personId' | 'doseIds' | 'kind'>;
export type ReminderPatch = Partial<Pick<Reminder, 'telegramChatId' | 'telegramMessageId' | 'conversationId' | 'callSeconds'>>;

export type LinkTarget = { kind: 'person' | 'alert_contact'; id: string; name: string; accountId: string };

export interface ScheduleContext {
  schedule: ScheduleRow;
  medicine: Medicine;
  person: Person;
}

/** This WhatsApp user is already linked to another person (or alert contact) of the same family. */
export class AlreadyLinkedError extends Error {
  constructor() {
    super('WhatsApp user already linked in this account');
    this.name = 'AlreadyLinkedError';
  }
}

// ---------- Ports ----------

/**
 * Storage locked to one account. The only repo admin routes ever see.
 * A row of another account is "not found": reads return null / [], updates return null,
 * deletes and link-token changes return false, creates under a foreign parent throw.
 */
export interface AccountRepo {
  readonly accountId: string;
  getAccount(): Promise<Account>;
  listPeople(): Promise<Person[]>;
  getPerson(id: string): Promise<Person | null>;
  createPerson(input: NewPerson): Promise<Person>;
  updatePerson(id: string, patch: PersonPatch): Promise<Person | null>;
  /** Deletes the person with their Telegram link, medicines, schedules, doses (and the doses' events) and reminders. */
  deletePerson(id: string): Promise<boolean>;
  countPeople(): Promise<number>;
  listAlertContacts(): Promise<AlertContact[]>;
  getAlertContact(id: string): Promise<AlertContact | null>;
  createAlertContact(input: { name: string }): Promise<AlertContact>;
  deleteAlertContact(id: string): Promise<boolean>;
  setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date): Promise<boolean>;
  listMedicines(personId: string): Promise<Medicine[]>;
  getMedicine(id: string): Promise<Medicine | null>;
  createMedicine(input: NewMedicine): Promise<Medicine>;
  updateMedicine(id: string, patch: MedicinePatch): Promise<Medicine | null>;
  /**
   * Deletes the medicine with its schedules, doses and the doses' events.
   * Reminders stay: one can cover other medicines too, and a call reminder holds used call minutes.
   */
  deleteMedicine(id: string): Promise<boolean>;
  listSchedules(medicineId: string): Promise<ScheduleRow[]>;
  getSchedule(id: string): Promise<ScheduleRow | null>;
  createSchedule(input: NewSchedule): Promise<ScheduleRow>;
  updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow | null>;
  /** All schedules with their medicine and person, paused ones too (an old dose can belong to a paused medicine). */
  listScheduleContexts(): Promise<ScheduleContext[]>;
  listDosesBetween(from: Date, to: Date): Promise<Dose[]>;
  getDose(id: string): Promise<Dose | null>;
  listEvents(doseId: string): Promise<EventRow[]>;
  /** Doses with a phone call that started in [from, to). */
  calledDoseIds(from: Date, to: Date): Promise<string[]>;
  addEvent(e: { doseId?: string | null; type: EventType; payload?: unknown }): Promise<void>;
  /** With `personId`: only events whose payload names that person. */
  countEventsSince(type: EventType, since: Date, personId?: string): Promise<number>;
  callSecondsSince(since: Date): Promise<number>;
}

/** System view: engine and webhooks, across accounts. Implemented by repo/memory.ts (tests, dev mode) and repo/supabase.ts (production). */
export interface Repo {
  forAccount(accountId: string): AccountRepo;

  // accounts
  /** Creates the account and its owner carer. If the login already has one, returns it with created: false. */
  createAccountWithOwner(input: NewAccount): Promise<{ account: Account; carer: Carer; created: boolean }>;
  findAccountByAuthUserId(authUserId: string): Promise<{ account: Account; carer: Carer } | null>;
  findOwnerByEmail(email: string): Promise<{ account: Account; carer: Carer } | null>;
  getAccount(id: string): Promise<Account | null>;
  /** Sets the plan (used by tests and later by payments; Phase 1 has no route for it). Throws on an unknown plan id. */
  setAccountPlan(accountId: string, planId: PlanId): Promise<Account>;
  /** Deletes the account and every row that belongs to it (people, medicines, schedules, doses, reminders, events, alert contacts, carers). */
  deleteAccount(accountId: string): Promise<void>;

  // people, medicines, schedules (by id, across accounts)
  getPerson(id: string): Promise<Person | null>;
  updatePerson(id: string, patch: PersonPatch): Promise<Person>;
  /** People linked to this chat (in any account) who tapped Yes but have not confirmed their phone number. */
  listPeopleWaitingForPhone(chatId: number): Promise<Person[]>;
  /**
   * Sets consent to 'yes' for the waiting people of this chat whose saved phone is exactly `phone`; returns them.
   * One conditional update, so a phone number changed at the same moment is never confirmed.
   */
  confirmSharedPhone(chatId: number, phone: string, now: Date): Promise<Person[]>;
  getMedicine(id: string): Promise<Medicine | null>;
  getSchedule(id: string): Promise<ScheduleRow | null>;
  updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow>;
  /** Active schedules whose medicine and person are active too. */
  listActiveScheduleContexts(): Promise<ScheduleContext[]>;

  // alert contacts (people who get "missed" alerts, e.g. Mehmet)
  listAlertContacts(accountId: string): Promise<AlertContact[]>;

  // Telegram linking with one-time codes (t.me/<bot>?start=<token>)
  /**
   * Saves chatId on the target and clears the token. null if unknown or expired. Single use. Ends a WhatsApp link.
   * Throws when the chat is already linked to another person (or alert contact) of the same account.
   */
  consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null>;

  // WhatsApp. Called only when WhatsApp is on, because these need the WhatsApp migration.
  /**
   * The same one-time code, sent to us on WhatsApp. Saves the user id and ends the Telegram link and the call
   * consent in the same step: consent was given in that Telegram chat, and WhatsApp must never lead to a call.
   * Throws AlreadyLinkedError when this user is already linked to another person (or alert contact) of the same account.
   */
  consumeWhatsappLinkToken(token: string, userId: string, messageAt: Date, now: Date): Promise<LinkTarget | null>;
  /** This user wrote to us at `at`. Saved on all their links; an older time never replaces a newer one. */
  touchWhatsappUser(userId: string, at: Date): Promise<void>;
  /** WhatsApp says the 24 hours are over: from now on templates, until they write again. */
  closeWhatsappWindow(userId: string): Promise<void>;
  /** Ends every link of this user, in all accounts, and returns what was linked. */
  unlinkWhatsappUser(userId: string): Promise<LinkTarget[]>;
  /** They changed their phone number, so WhatsApp gave them a new id. Throws AlreadyLinkedError on a clash. */
  changeWhatsappUser(oldId: string, newId: string): Promise<void>;
  /** Was this event handled before? WhatsApp can send the same event again for 7 days. */
  hasWhatsappEvent(key: string): Promise<boolean>;
  /** Remembers that it is handled. Saving it twice is fine. */
  saveWhatsappEvent(key: string): Promise<void>;
  createWhatsappAlert(input: NewWhatsappAlert): Promise<WhatsappAlert>;
  getWhatsappAlert(id: number): Promise<WhatsappAlert | null>;
  updateWhatsappAlert(id: number, patch: Partial<Pick<WhatsappAlert, 'tries' | 'retryAt'>>): Promise<void>;
  /** retryAt <= now, oldest first. */
  listWhatsappAlertsDue(now: Date): Promise<WhatsappAlert[]>;
  /** Deletes event keys and alert rows made before `before`. */
  forgetOldWhatsappRows(before: Date): Promise<void>;

  // doses
  /**
   * Inserts, silently skipping (scheduleId, dueAt) pairs that already exist. Returns how many were new.
   * Pass the doses of one schedule per call: if it was deleted a moment ago, nothing is added and the answer is 0.
   */
  insertDoses(doses: NewDose[]): Promise<number>;
  /** status = pending AND dueAt <= now, oldest first. */
  listPendingDosesDue(now: Date): Promise<Dose[]>;
  /** dueAt in [from, to), ordered by dueAt. */
  listDosesBetween(from: Date, to: Date): Promise<Dose[]>;
  getDoses(ids: string[]): Promise<Dose[]>;
  /** null when the dose is gone (its medicine or person was deleted a moment ago). */
  updateDose(id: string, patch: DosePatch): Promise<Dose | null>;
  /** Deletes pending doses of a schedule with dueAt > after and stepIndex = 0 (used when a schedule changes). */
  deleteFuturePendingDoses(scheduleId: string, after: Date): Promise<number>;

  // reminders (Telegram messages and calls)
  createReminder(input: NewReminder): Promise<Reminder>;
  updateReminder(id: number, patch: ReminderPatch): Promise<Reminder>;
  getReminder(id: number): Promise<Reminder | null>;
  findReminderByConversationId(conversationId: string): Promise<Reminder | null>;
  /** Sum of callSeconds for call reminders of one account created at or after `since`. */
  callSecondsSince(accountId: string, since: Date): Promise<number>;

  // log
  /** An event of a dose that is gone is dropped, without an error. */
  addEvent(e: { accountId: string; doseId?: string | null; type: EventType; payload?: unknown }): Promise<void>;
  listEvents(doseId: string): Promise<EventRow[]>;
}

export interface InlineButton {
  text: string;
  callbackData: string;
}

export type VoiceSource = { fileId: string } | { audio: Uint8Array; filename: string; mimeType: string };

export interface MessageOpts {
  buttons?: InlineButton[][];
  /** The text is Telegram HTML (names already escaped), e.g. bold medicine names. */
  html?: boolean;
  /** Shows a button with this text; a tap makes Telegram send the person's own phone number. */
  sharePhoneButton?: string;
  /** Removes the share-phone button. */
  removeKeyboard?: boolean;
}

/** Telegram Bot API, only what we use. */
export interface TelegramClient {
  sendVoice(
    chatId: number,
    voice: VoiceSource,
    opts?: { caption?: string; buttons?: InlineButton[][] },
  ): Promise<{ messageId: number; fileId: string | null }>;
  sendMessage(chatId: number, text: string, opts?: MessageOpts): Promise<{ messageId: number }>;
  /** Changes the caption/text and removes the buttons. */
  editMessage(chatId: number, messageId: number, text: string, isCaption: boolean, html?: boolean): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
}

export type WhatsAppMessage =
  | { kind: 'text'; body: string }
  | { kind: 'buttons'; body: string; buttons: { id: string; title: string }[] }
  /** Approved at Meta. The only kind allowed more than 24 hours after the person's last message. */
  | { kind: 'template'; name: string; params: string[]; buttonIds?: string[] };

/** WhatsApp Cloud API, only what we use. */
export interface WhatsAppClient {
  /**
   * Resolves when WhatsApp took the message. That does not mean it was delivered: a failure can come later to the
   * webhook, with the same `ref`.
   * `phone` is used only with Meta's test number, which may not know the user id (see client.ts).
   */
  send(userId: string, message: WhatsAppMessage, ref?: string, phone?: string): Promise<void>;
}

/** ElevenLabs Agents outbound call through the imported Twilio number. */
export interface VoiceCaller {
  startCall(input: { toNumber: string; dynamicVariables: Record<string, string> }): Promise<{ conversationId: string }>;
}

/** ElevenLabs text-to-speech. */
export interface TextToSpeech {
  synthesize(text: string): Promise<{ audio: Uint8Array; mimeType: string; filename: string }>;
}

/** Returns the signed-in user for a bearer token, or null (also null for a banned user). */
export interface AuthVerifier {
  verify(bearerToken: string): Promise<{ userId: string; email: string; provider: 'email' | 'google' } | null>;
}

/** Deletes a login (Supabase admin API). Throws on failure. */
export interface AuthAdmin {
  deleteUser(userId: string): Promise<void>;
}

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface WhatsAppConfig {
  /** Pillena's WhatsApp number, digits only, for the wa.me link. */
  number: string;
  phoneNumberId: string;
  /** Signs every webhook. */
  appSecret: string;
  /** The word Meta sends once, when the webhook address is set. */
  verifyToken: string;
}

export interface AppConfig {
  /** null or missing = WhatsApp is off and not shown. */
  whatsapp?: WhatsAppConfig | null;
  devMode: boolean;
  /** Public https base URL of the service, e.g. https://pillena.up.railway.app */
  publicBaseUrl: string;
  adminEmail: string;
  /** Plan id of every new account (NEW_ACCOUNT_PLAN, default free). */
  newAccountPlan: string;
  telegramBotUsername: string;
  telegramWebhookSecret: string;
  elevenLabsWebhookSecret: string;
  /** The number the call comes from, shown when a person links (CALL_FROM_NUMBER, optional). */
  callFromNumber: string | null;
  /** Default timezone for new people (DEFAULT_TIMEZONE, default Asia/Dubai). */
  defaultTimezone: string;
  /** For the admin page login (sent to the browser; anon key is public by design). */
  supabaseUrl: string;
  supabaseAnonKey: string;
}

export interface Deps {
  repo: Repo;
  telegram: TelegramClient;
  /** null or missing = WhatsApp is off. Set together with config.whatsapp. */
  whatsapp?: WhatsAppClient | null;
  caller: VoiceCaller;
  tts: TextToSpeech;
  auth: AuthVerifier;
  authAdmin: AuthAdmin;
  config: AppConfig;
  log: Logger;
  now: () => Date;
}
