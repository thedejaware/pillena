export type Schedule =
  | { kind: 'fixed'; times: string[] }
  | { kind: 'interval'; everyHours: number; windowStart: string; windowEnd: string };

export interface Ladder {
  telegramCount: number;
  stepWaitMinutes: number;
  callEnabled: boolean;
}

export interface PublicConfig {
  devMode: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  botUsername: string;
  /** Only there when the server has WhatsApp on. */
  whatsapp?: boolean;
}

export interface Person {
  id: string;
  name: string;
  phone: string;
  telegramChatId: number | null;
  whatsappLinked?: boolean;
  timezone: string;
  active: boolean;
  callConsent: 'none' | 'asked' | 'yes' | 'no';
  callConsentAt: string | null;
  callConsentAskedAt: string | null;
}

export interface Medicine {
  id: string;
  personId: string;
  nickname: string;
  active: boolean;
}

export type DayRule =
  | { kind: 'daily' }
  | { kind: 'every_n_days'; everyDays: number; startDate: string }
  | { kind: 'cycle'; onDays: number; offDays: number; startDate: string }
  /** ISO weekdays: 1 = Monday … 7 = Sunday. */
  | { kind: 'weekdays'; weekDays: number[] };

export interface ScheduleRow {
  id: string;
  medicineId: string;
  schedule: Schedule;
  ladder: Ladder;
  days: DayRule;
  blockNoticeFor: string | null;
  active: boolean;
}

export interface AlertContact {
  id: string;
  name: string;
  telegramChatId: number | null;
  whatsappLinked?: boolean;
}

export interface DoseItem {
  id: string;
  personId: string;
  personName: string;
  medicineNickname: string;
  localDue: string;
  /** planned: a later day the schedule will make; not saved yet, no steps. */
  status: 'pending' | 'taken' | 'missed' | 'planned';
  stepIndex: number;
  totalSteps: number;
  missedReason: string | null;
  /** A phone call was started for this dose. */
  called: boolean;
  confirmedVia: string | null;
  confirmedLocal: string | null;
  late: boolean;
}

export interface EventItem {
  id: number;
  type: string;
  payload: unknown;
  createdAt: string;
}

export interface LinkInfo {
  url: string;
  expiresAt: string;
}
