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

async function generateFor(ctx: ScheduleContext, deps: Deps): Promise<number> {
  const { schedule, medicine, person } = ctx;
  const now = deps.now();
  let doses: NewDose[];
  try {
    doses = localDays(now, person.timezone)
      .filter((day) => isTakingDay(schedule.days, day))
      .flatMap((day) => dueTimesForDay(schedule.schedule, day, person.timezone))
      .filter((dueAt) => dueAt >= now)
      .map((dueAt) => ({ scheduleId: schedule.id, medicineId: medicine.id, personId: person.id, dueAt }));
  } catch (e) {
    deps.log.warn('Skipping schedule that cannot be generated', { scheduleId: schedule.id, error: String(e) });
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
