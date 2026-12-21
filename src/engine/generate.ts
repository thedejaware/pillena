/** Creates the dose rows for today and tomorrow (in each person's own timezone). Safe to run many times. */
import { DateTime } from 'luxon';
import { isTakingDay } from '../domain/days.js';
import { dueTimesForDay } from '../domain/schedule.js';
import type { Deps, NewDose, ScheduleContext } from '../types.js';

/** Local dates ("YYYY-MM-DD") of today and tomorrow for a timezone. */
function localDays(now: Date, timezone: string): string[] {
  const today = DateTime.fromJSDate(now, { zone: timezone });
  if (!today.isValid) throw new Error(`Invalid timezone "${timezone}"`);
  return [today.toISODate()!, today.plus({ days: 1 }).toISODate()!];
}

/**
 * The doses a schedule makes on one local date ("YYYY-MM-DD", in the person's timezone), not before `now`.
 * Used to create today's and tomorrow's rows, and to show later days as "planned" on the admin page.
 * Throws when the schedule or timezone is broken.
 */
export function dosesOnDay(ctx: ScheduleContext, day: string, now: Date): NewDose[] {
  const { schedule, medicine, person } = ctx;
  if (!isTakingDay(schedule.days, day)) return [];
  return dueTimesForDay(schedule.schedule, day, person.timezone)
    .filter((dueAt) => dueAt >= now)
    .map((dueAt) => ({ accountId: person.accountId, scheduleId: schedule.id, medicineId: medicine.id, personId: person.id, dueAt }));
}

async function generateFor(ctx: ScheduleContext, deps: Deps): Promise<number> {
  const now = deps.now();
  let doses: NewDose[];
  try {
    doses = localDays(now, ctx.person.timezone).flatMap((day) => dosesOnDay(ctx, day, now));
  } catch (e) {
    deps.log.warn('Skipping schedule that cannot be generated', { scheduleId: ctx.schedule.id, error: String(e) });
    return 0;
  }
  return deps.repo.insertDoses(doses);
}

/** For every active schedule: insert today's and tomorrow's doses that are not past. Returns how many are new. */
export async function generateDoses(deps: Deps): Promise<number> {
  const contexts = await deps.repo.listActiveScheduleContexts();
  let created = 0;
  for (const ctx of contexts) created += await generateFor(ctx, deps);
  return created;
}

/**
 * After a schedule, medicine or person changed: drop the future doses nobody has touched,
 * then generate this schedule again (only if it, its medicine and its person are active).
 */
export async function regenerateSchedule(scheduleId: string, deps: Deps): Promise<number> {
  await deps.repo.deleteFuturePendingDoses(scheduleId, deps.now());
  const schedule = await deps.repo.getSchedule(scheduleId);
  if (!schedule?.active) return 0;
  const medicine = await deps.repo.getMedicine(schedule.medicineId);
  if (!medicine?.active) return 0;
  const person = await deps.repo.getPerson(medicine.personId);
  if (!person?.active) return 0;
  return generateFor({ schedule, medicine, person }, deps);
}
