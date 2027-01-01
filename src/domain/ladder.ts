/**
 * The reminder ladder for one dose:
 * N Telegram voice notes (N >= 3) → AI phone call → "missed" + alert to the admin.
 * Pure logic. The timer, Telegram and ElevenLabs code call these functions.
 */

export const MIN_TELEGRAM_MESSAGES = 3;
const MIN_WAIT = 5;
const MAX_WAIT = 180;

export interface LadderConfig {
  telegramCount: number;
  stepWaitMinutes: number;
  callEnabled: boolean;
}

export const DEFAULT_LADDER: LadderConfig = { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true };

export type StepKind = 'telegram' | 'call';
export type ConfirmChannel = 'telegram' | 'call' | 'whatsapp';
export type MissedReason = 'no_answer' | 'no_call_minutes' | 'no_call_consent' | 'calls_off';

export interface DoseState {
  status: 'pending' | 'taken' | 'missed';
  dueAt: Date;
  /** How many steps were already sent. */
  stepIndex: number;
  lastStepAt: Date | null;
  confirmedVia?: ConfirmChannel;
  confirmedAt?: Date;
  /** True when "taken" came after the dose was marked missed. */
  late?: boolean;
}

export interface LadderContext {
  /** The account's plan has calls on (call minutes per month above 0). */
  callsOn: boolean;
  callMinutesLeft: number;
  /** The person said Yes to calls. */
  callConsent: boolean;
}

export type Action =
  | { type: 'none' }
  | { type: 'wait' }
  | { type: 'send_telegram'; attempt: number }
  | { type: 'call' }
  | { type: 'mark_missed'; reason: MissedReason };

export function validateLadder(cfg: LadderConfig): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(cfg.telegramCount) || cfg.telegramCount < MIN_TELEGRAM_MESSAGES) {
    errors.push(`Send at least ${MIN_TELEGRAM_MESSAGES} Telegram messages before the call.`);
  }
  if (cfg.telegramCount > 10) errors.push('Send at most 10 Telegram messages.');
  if (!Number.isFinite(cfg.stepWaitMinutes) || cfg.stepWaitMinutes < MIN_WAIT || cfg.stepWaitMinutes > MAX_WAIT) {
    errors.push(`Wait between ${MIN_WAIT} and ${MAX_WAIT} minutes between steps.`);
  }
  return errors;
}

export function buildSteps(cfg: LadderConfig): StepKind[] {
  const steps: StepKind[] = Array.from({ length: cfg.telegramCount }, () => 'telegram');
  if (cfg.callEnabled) steps.push('call');
  return steps;
}

export function nextAction(dose: DoseState, cfg: LadderConfig, now: Date, ctx: LadderContext): Action {
  if (dose.status !== 'pending') return { type: 'none' };
  if (now < dose.dueAt) return { type: 'wait' };

  const waitMs = cfg.stepWaitMinutes * 60_000;
  if (dose.lastStepAt && now.getTime() - dose.lastStepAt.getTime() < waitMs) return { type: 'wait' };

  const steps = buildSteps(cfg);
  const step = steps[dose.stepIndex];
  if (step === undefined) return { type: 'mark_missed', reason: 'no_answer' };

  if (step === 'telegram') return { type: 'send_telegram', attempt: dose.stepIndex + 1 };

  // Call step. Skip it (and alert at once) when we cannot call.
  if (!ctx.callsOn) return { type: 'mark_missed', reason: 'calls_off' };
  if (!ctx.callConsent) return { type: 'mark_missed', reason: 'no_call_consent' };
  if (ctx.callMinutesLeft <= 0) return { type: 'mark_missed', reason: 'no_call_minutes' };
  return { type: 'call' };
}

export function markStepSent(dose: DoseState, at: Date): DoseState {
  return { ...dose, stepIndex: dose.stepIndex + 1, lastStepAt: at };
}

export function confirmDose(dose: DoseState, via: ConfirmChannel, at: Date): DoseState {
  if (dose.status === 'taken') return dose;
  return {
    ...dose,
    status: 'taken',
    confirmedVia: via,
    confirmedAt: at,
    late: dose.status === 'missed',
  };
}
