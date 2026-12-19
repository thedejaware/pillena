/**
 * Shared contracts. Every part of Pillena (engine, Telegram, ElevenLabs, admin API)
 * builds against these types. Change them only on purpose.
 */
import type { Schedule } from './domain/schedule.js';
import type { DayRule } from './domain/days.js';
import type { ConfirmChannel, LadderConfig, MissedReason } from './domain/ladder.js';

export type { Schedule, LadderConfig, ConfirmChannel, MissedReason };

// ---------- Entities ----------

export interface Person {
  id: string;
  name: string;
  /** E.164, e.g. +9715xxxxxxxx */
  phone: string;
  telegramChatId: number | null;
  /** IANA zone, e.g. Asia/Dubai */
  timezone: string;
  active: boolean;
}

export interface Medicine {
  id: string;
  personId: string;
  /** "morning pill". Never the real drug name (Telegram is not end-to-end encrypted). */
  nickname: string;
  active: boolean;
}

export interface ScheduleRow {
  id: string;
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

export interface AlertContact {
  id: string;
  name: string;
  telegramChatId: number | null;
}

/** One Telegram message or one phone call that covers one or more doses. */
export interface Reminder {
  id: number;
  personId: string;
  doseIds: string[];
  channel: 'telegram' | 'call';
  telegramChatId: number | null;
  telegramMessageId: number | null;
  /** ElevenLabs conversation id (call only). */
  conversationId: string | null;
  /** Filled by the post-call webhook (call only). */
  callSeconds: number | null;
  createdAt: Date;
}

export type EventType =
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
  | 'error';

export interface EventRow {
  id: number;
  doseId: string | null;
  type: EventType;
  payload: unknown;
  createdAt: Date;
}

// ---------- Inputs ----------

export type NewPerson = Pick<Person, 'name' | 'phone'> &
  Partial<Pick<Person, 'timezone' | 'active'>>;
export type PersonPatch = Partial<Omit<Person, 'id'>>;

export type NewMedicine = Pick<Medicine, 'personId' | 'nickname'> & Partial<Pick<Medicine, 'active'>>;
export type MedicinePatch = Partial<Omit<Medicine, 'id' | 'personId'>>;

export type NewSchedule = Pick<ScheduleRow, 'medicineId' | 'schedule' | 'ladder'> & Partial<Pick<ScheduleRow, 'days' | 'active'>>;
export type SchedulePatch = Partial<Pick<ScheduleRow, 'schedule' | 'ladder' | 'days' | 'blockNoticeFor' | 'active'>>;

export type NewDose = Pick<Dose, 'scheduleId' | 'medicineId' | 'personId' | 'dueAt'>;
export type DosePatch = Partial<Omit<Dose, 'id' | 'scheduleId' | 'medicineId' | 'personId' | 'dueAt'>>;

export type NewReminder = Pick<Reminder, 'personId' | 'doseIds' | 'channel'> &
  Partial<Pick<Reminder, 'telegramChatId' | 'telegramMessageId' | 'conversationId'>>;
export type ReminderPatch = Partial<Pick<Reminder, 'telegramChatId' | 'telegramMessageId' | 'conversationId' | 'callSeconds'>>;

export type LinkTarget = { kind: 'person' | 'alert_contact'; id: string; name: string };

export interface ScheduleContext {
  schedule: ScheduleRow;
  medicine: Medicine;
  person: Person;
}

// ---------- Ports ----------

/** All storage. Implemented by repo/memory.ts (tests, dev mode) and repo/supabase.ts (production). */
/** One email from the public sign-up box. */
export interface Signup {
  email: string;
  createdAt: Date;
}

export interface Repo {
  // people
  listPeople(): Promise<Person[]>;
  getPerson(id: string): Promise<Person | null>;
  createPerson(input: NewPerson): Promise<Person>;
  updatePerson(id: string, patch: PersonPatch): Promise<Person>;
  findPersonByChatId(chatId: number): Promise<Person | null>;

  // alert contacts (people who get "missed" alerts, e.g. Mehmet)
  listAlertContacts(): Promise<AlertContact[]>;
  createAlertContact(input: { name: string }): Promise<AlertContact>;
  deleteAlertContact(id: string): Promise<void>;

  // sign-ups: the public waiting list on pillena.com (email only, no account yet)
  /** Saves a lowercased email. true if it is new, false if it was already on the list. */
  addSignup(email: string, at: Date): Promise<boolean>;
  listSignups(): Promise<Signup[]>;

  // Telegram linking with one-time codes (t.me/<bot>?start=<token>)
  setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date): Promise<void>;
  /** Saves chatId on the target and clears the token. null if unknown or expired. Single use. */
  consumeLinkToken(token: string, chatId: number, now: Date): Promise<LinkTarget | null>;

  // medicines
  listMedicines(personId: string): Promise<Medicine[]>;
  getMedicine(id: string): Promise<Medicine | null>;
  createMedicine(input: NewMedicine): Promise<Medicine>;
  updateMedicine(id: string, patch: MedicinePatch): Promise<Medicine>;

  // schedules
  listSchedules(medicineId: string): Promise<ScheduleRow[]>;
  getSchedule(id: string): Promise<ScheduleRow | null>;
  createSchedule(input: NewSchedule): Promise<ScheduleRow>;
  updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow>;
  /** Active schedules whose medicine and person are active too. */
  listActiveScheduleContexts(): Promise<ScheduleContext[]>;

  // doses
  /** Inserts, silently skipping (scheduleId, dueAt) pairs that already exist. Returns how many were new. */
  insertDoses(doses: NewDose[]): Promise<number>;
  /** status = pending AND dueAt <= now, oldest first. */
  listPendingDosesDue(now: Date): Promise<Dose[]>;
  /** dueAt in [from, to), ordered by dueAt. */
  listDosesBetween(from: Date, to: Date): Promise<Dose[]>;
  getDoses(ids: string[]): Promise<Dose[]>;
  updateDose(id: string, patch: DosePatch): Promise<Dose>;
  /** Deletes pending doses of a schedule with dueAt > after and stepIndex = 0 (used when a schedule changes). */
  deleteFuturePendingDoses(scheduleId: string, after: Date): Promise<number>;

  // reminders (Telegram messages and calls)
  createReminder(input: NewReminder): Promise<Reminder>;
  updateReminder(id: number, patch: ReminderPatch): Promise<Reminder>;
  getReminder(id: number): Promise<Reminder | null>;
  findReminderByConversationId(conversationId: string): Promise<Reminder | null>;
  /** Sum of callSeconds for call reminders created at or after `since`. */
  callSecondsSince(since: Date): Promise<number>;

  // log
  addEvent(e: { doseId?: string | null; type: EventType; payload?: unknown }): Promise<void>;
  listEvents(doseId: string): Promise<EventRow[]>;
}

export interface InlineButton {
  text: string;
  callbackData: string;
}

export type VoiceSource = { fileId: string } | { audio: Uint8Array; filename: string; mimeType: string };

/** Telegram Bot API, only what we use. */
export interface TelegramClient {
  sendVoice(
    chatId: number,
    voice: VoiceSource,
    opts?: { caption?: string; buttons?: InlineButton[][] },
  ): Promise<{ messageId: number; fileId: string | null }>;
  /** html: the text is Telegram HTML (names already escaped), e.g. bold medicine names. */
  sendMessage(chatId: number, text: string, opts?: { buttons?: InlineButton[][]; html?: boolean }): Promise<{ messageId: number }>;
  /** Changes the caption/text and removes the buttons. */
  editMessage(chatId: number, messageId: number, text: string, isCaption: boolean, html?: boolean): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
}

/** ElevenLabs Agents outbound call through the imported Twilio number. */
export interface VoiceCaller {
  startCall(input: { toNumber: string; dynamicVariables: Record<string, string> }): Promise<{ conversationId: string }>;
}

/** ElevenLabs text-to-speech. */
export interface TextToSpeech {
  synthesize(text: string): Promise<{ audio: Uint8Array; mimeType: string; filename: string }>;
}

/** Returns the signed-in email for a bearer token, or null. */
export interface AuthVerifier {
  verify(bearerToken: string): Promise<{ email: string } | null>;
}

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface AppConfig {
  devMode: boolean;
  /** Public https base URL of the service, e.g. https://pillena.up.railway.app */
  publicBaseUrl: string;
  adminEmail: string;
  telegramBotUsername: string;
  telegramWebhookSecret: string;
  elevenLabsWebhookSecret: string;
  /** Free ElevenLabs call minutes per month (CALL_MINUTES_PER_MONTH, default 15). */
  callMinutesPerMonth: number;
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
  caller: VoiceCaller;
  tts: TextToSpeech;
  auth: AuthVerifier;
  config: AppConfig;
  log: Logger;
  now: () => Date;
}
