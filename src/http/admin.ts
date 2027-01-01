import { randomBytes } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { DEFAULT_LADDER, buildSteps, validateLadder } from '../domain/ladder.js';
import { askConsent, askPhoneAgain } from '../consent.js';
import { validateSchedule } from '../domain/schedule.js';
import { localTime } from '../domain/messages.js';
import { DAILY, validateDayRule, type DayRule } from '../domain/days.js';
import { dosesOnDay } from '../engine/generate.js';
import { linkedContacts } from '../engine/alerts.js';
import { neverCalled, sendPlain } from '../channel.js';
import { linkText, testNote } from '../whatsapp/messages.js';
import type { Account, AccountRepo, AlertContact, Deps, LadderConfig, NewDose, Person, Schedule, ScheduleContext } from '../types.js';
import { deleteAccountHandler, sessionMiddleware,type SessionEnv, type SessionHooks } from './session.js';

type AdminEnv = SessionEnv;

export interface AdminHooks extends Partial<SessionHooks> {
  onScheduleChanged(scheduleId: string): Promise<void>;
}

class HttpError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 502,
    message: string,
    public errors?: string[],
  ) {
    super(message);
  }
}

/**
 * The most one account can add, on every plan (people have their own limit in the plan).
 * All families share one server, so one account must not be able to slow down the reminders of the others.
 * Paused medicines and schedules count: they can be resumed at any time, so pausing must not make room without end.
 * Deleting a medicine does make room.
 */
const LIMITS = { medicinesPerPerson: 10, schedulesPerMedicine: 3, timesPerSchedule: 6, alertContacts: 3 };

const e164 = z.string().regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in international format, like +971501234567.');
const timezone = z.string().refine((z) => DateTime.local().setZone(z).isValid, 'Unknown time zone.');
const name = z.string().trim().min(1, 'Name is required.').max(100);

const newPerson = z.object({
  name,
  phone: e164,
  timezone: timezone.optional(),
});
const personPatch = z.object({
  name: name.optional(),
  phone: e164.optional(),
  timezone: timezone.optional(),
  active: z.boolean().optional(),
});
const newMedicine = z.object({ nickname: name });
const medicinePatch = z.object({
  nickname: name.optional(),
  active: z.boolean().optional(),
});
const scheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), times: z.array(z.string()) }),
  z.object({ kind: z.literal('interval'), everyHours: z.number().min(1).max(24), windowStart: z.string(), windowEnd: z.string() }),
]);
const dayRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily') }),
  z.object({ kind: z.literal('every_n_days'), everyDays: z.number(), startDate: z.string() }),
  z.object({ kind: z.literal('cycle'), onDays: z.number(), offDays: z.number(), startDate: z.string() }),
  // Days of the week: stored sorted and without duplicates.
  z.object({ kind: z.literal('weekdays'), weekDays: z.array(z.number()).transform((a) => [...new Set(a)].sort((x, y) => x - y)) }),
]);
const ladderSchema = z.object({ telegramCount: z.number(), stepWaitMinutes: z.number(), callEnabled: z.boolean() });
const newSchedule = z.object({ schedule: scheduleSchema, ladder: ladderSchema.optional(), days: dayRuleSchema.optional() });
const schedulePatch = z.object({
  schedule: scheduleSchema.optional(),
  ladder: ladderSchema.optional(),
  days: dayRuleSchema.optional(),
  active: z.boolean().optional(),
});
const dateQuery = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function issues(err: z.ZodError): string[] {
  return err.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
}

async function body<T>(c: Context, schema: z.ZodType<T>, asErrors = false): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'Send a JSON body.', asErrors ? ['Send a JSON body.'] : undefined);
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const list = issues(r.error);
    throw new HttpError(400, list[0] ?? 'Invalid input.', asErrors ? list : undefined);
  }
  return r.data;
}

function found<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new HttpError(404, `${what} not found.`);
  return v;
}

function checkSchedule(schedule: Schedule | undefined, ladder: LadderConfig | undefined, days?: DayRule): void {
  const errors = [
    ...(schedule ? validateSchedule(schedule) : []),
    // Only here, not in validateSchedule: the engine uses that one too and would skip an older, longer schedule.
    ...(schedule?.kind === 'fixed' && schedule.times.length > LIMITS.timesPerSchedule ? [`A schedule can have at most ${LIMITS.timesPerSchedule} times a day.`] : []),
    ...(ladder ? validateLadder(ladder) : []),
    ...(days ? validateDayRule(days) : []),
  ];
  if (errors.length) throw new HttpError(400, errors[0]!, errors);
}

/**
 * A family without call minutes never saves "call on" (the default is on).
 * Otherwise calls would start by surprise when the family later moves to a plan with calls.
 */
const ladderFor = (account: Account, ladder: LadderConfig): LadderConfig => (account.callMinutesPerMonth > 0 ? ladder : { ...ladder, callEnabled: false });

export function adminRoutes(deps: Deps, hooks: AdminHooks): Hono<AdminEnv> {
  const { config } = deps;
  const whatsappOn = Boolean(config.whatsapp && deps.whatsapp);
  const app = new Hono<AdminEnv>();

  /** A person or contact for the website. It needs to know that WhatsApp is linked, not the user id or the last message. */
  const forWeb = <T extends Person | AlertContact>({ whatsappUserId: _id, whatsappLastMessageAt: _at, ...row }: T) =>
    whatsappOn ? { ...row, whatsappLinked: row.telegramChatId === null && Boolean(_id) } : row;

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json(err.errors ? { error: err.message, errors: err.errors } : { error: err.message }, err.status);
    }
    deps.log.error('admin route failed', { message: err instanceof Error ? err.message : String(err) });
    return c.json({ error: 'Something went wrong on the server.' }, 500 as never);
  });

  app.get('/public-config', (c) =>
    c.json({
      devMode: config.devMode,
      supabaseUrl: config.supabaseUrl,
      supabaseAnonKey: config.supabaseAnonKey,
      botUsername: config.telegramBotUsername,
      ...(whatsappOn ? { whatsapp: true } : {}),
    }),
  );

  // Everything below needs a signed-in login. A new login gets its own account at once.
  app.use('*', sessionMiddleware(deps, { onNewAccount: hooks.onNewAccount ?? (async () => {}) }));

  app.get('/me', async (c) => {
    const a = c.get('account');
    return c.json({
      email: c.get('email'),
      isSuperAdmin: await c.get('isSuperAdmin')(),
      account: {
        id: a.id,
        timezone: a.timezone,
        callMinutesPerMonth: a.callMinutesPerMonth,
        maxPeople: a.maxPeople,
        plan: { id: a.plan.id, name: a.plan.name, callsEnabled: a.plan.callsEnabled },
      },
    });
  });

  app.delete('/account', deleteAccountHandler(deps));

  // ----- people -----
  app.get('/people', async (c) => c.json((await c.get('repo').listPeople()).map(forWeb)));
  app.post('/people', async (c) => {
    const repo = c.get('repo');
    const input = await body(c, newPerson);
    const { maxPeople } = c.get('account');
    if ((await repo.countPeople()) >= maxPeople) throw new HttpError(400, `Your plan allows at most ${maxPeople} people.`);
    const person = await repo.createPerson({
      name: input.name,
      phone: input.phone,
      timezone: input.timezone ?? c.get('account').timezone,
    });
    return c.json(forWeb(person), 201);
  });
  app.patch('/people/:id', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    const before = found(await repo.getPerson(id), 'Person');
    const { phone, ...patch } = await body(c, personPatch);
    // A new phone number needs a new consent. The same number is not written again: a slow request could
    // otherwise put an old number back after another number was confirmed.
    const phoneChanged = phone !== undefined && phone !== before.phone;
    const updated = found(
      await repo.updatePerson(id, phoneChanged ? { ...patch, phone, callConsent: 'none', callConsentAt: null, callConsentAskedAt: null } : patch),
      'Person',
    );
    if (phoneChanged && updated.telegramChatId !== null) {
      await askConsent(updated, deps).catch((err: unknown) => {
        deps.log.warn('consent question failed', { error: err instanceof Error ? err.message : String(err) });
      });
    }
    // Pausing or moving to another timezone changes which doses exist.
    if (updated.active !== before.active || updated.timezone !== before.timezone) {
      for (const m of await repo.listMedicines(id)) {
        for (const s of await repo.listSchedules(m.id)) await hooks.onScheduleChanged(s.id);
      }
    }
    return c.json(forWeb((await repo.getPerson(id)) ?? updated));
  });

  app.delete('/people/:id', async (c) => {
    found((await c.get('repo').deletePerson(c.req.param('id'))) || null, 'Person');
    return c.json({ ok: true });
  });

  app.post('/people/:id/ask-consent', async (c) => {
    const repo = c.get('repo');
    const person = found(await repo.getPerson(c.req.param('id')), 'Person');
    if (person.telegramChatId === null) throw new HttpError(400, 'Link Telegram first.');
    if (person.callConsent === 'yes') throw new HttpError(400, 'This person has already agreed to calls.');
    // A No is respected for 24 hours. Someone who only missed the message can be asked again after a minute.
    const sinceAsked = person.callConsentAskedAt ? deps.now().getTime() - person.callConsentAskedAt.getTime() : Infinity;
    if (person.callConsent === 'no' && sinceAsked < 24 * 3600_000) throw new HttpError(400, 'This person said no. You can ask again tomorrow.');
    if (sinceAsked < 60_000) throw new HttpError(400, 'Just sent. You can ask again in 1 minute.');
    const today = DateTime.fromJSDate(deps.now(), { zone: c.get('account').timezone }).startOf('day').toJSDate();
    if ((await repo.countEventsSince('consent_asked', today, person.id)) >= 5) {
      throw new HttpError(400, 'Asked 5 times today. You can ask again tomorrow.');
    }
    const saidYes = person.callConsent === 'asked' && person.callConsentAt !== null;
    if (!(await (saidYes ? askPhoneAgain : askConsent)(person, deps))) throw new HttpError(502, 'Telegram failed: the question was not sent.');
    return c.json({ ok: true });
  });

  // ----- linking -----
  /** The channel the family chose. Without a body it is Telegram. */
  const linkChannel = async (c: Context<AdminEnv>): Promise<'telegram' | 'whatsapp'> => {
    if (!(await c.req.text())) return 'telegram';
    const { channel } = await body(c, z.object({ channel: z.enum(['telegram', 'whatsapp']).default('telegram') }));
    // For now only the super admin account: Meta's test number reaches only a few confirmed phones, so for another family
    // linking WhatsApp would end their Telegram reminders and bring nothing. App.tsx hides the choice in the same way.
    if (channel === 'whatsapp' && !(whatsappOn && (await c.get('isSuperAdmin')()))) throw new HttpError(400, 'WhatsApp is not on.');
    return channel;
  };
  const makeLink = async (repo: AccountRepo, kind: 'person' | 'alert_contact', id: string, channel: 'telegram' | 'whatsapp') => {
    const token = randomBytes(16).toString('base64url');
    const expiresAt = new Date(deps.now().getTime() + 24 * 3600_000);
    found((await repo.setLinkToken({ kind, id }, token, expiresAt)) || null, kind === 'person' ? 'Person' : 'Alert contact');
    const url =
      channel === 'whatsapp'
        ? `https://wa.me/${config.whatsapp!.number}?text=${encodeURIComponent(linkText(token))}`
        : `https://t.me/${config.telegramBotUsername}?start=${token}`;
    return { url, expiresAt: expiresAt.toISOString() };
  };
  app.post('/people/:id/link', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getPerson(id), 'Person');
    return c.json(await makeLink(repo, 'person', id, await linkChannel(c)));
  });
  app.post('/alert-contacts/:id/link', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getAlertContact(id), 'Alert contact');
    return c.json(await makeLink(repo, 'alert_contact', id, await linkChannel(c)));
  });

  // ----- alert contacts -----
  app.get('/alert-contacts', async (c) => c.json((await c.get('repo').listAlertContacts()).map(forWeb)));
  app.post('/alert-contacts', async (c) => {
    const repo = c.get('repo');
    const input = await body(c, z.object({ name }));
    if ((await repo.listAlertContacts()).length >= LIMITS.alertContacts) throw new HttpError(400, `You can have at most ${LIMITS.alertContacts} alert contacts.`);
    return c.json(forWeb(await repo.createAlertContact({ name: input.name })), 201);
  });
  app.delete('/alert-contacts/:id', async (c) => {
    found((await c.get('repo').deleteAlertContact(c.req.param('id'))) || null, 'Alert contact');
    return c.json({ ok: true });
  });

  // ----- medicines -----
  app.get('/people/:id/medicines', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getPerson(id), 'Person');
    return c.json(await repo.listMedicines(id));
  });
  app.post('/people/:id/medicines', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getPerson(id), 'Person');
    const input = await body(c, newMedicine);
    if ((await repo.listMedicines(id)).length >= LIMITS.medicinesPerPerson) {
      throw new HttpError(400, `You can add at most ${LIMITS.medicinesPerPerson} medicines for one person. Paused ones count too.`);
    }
    return c.json(await repo.createMedicine({ personId: id, nickname: input.nickname }), 201);
  });
  app.patch('/medicines/:id', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    const med = found(await repo.getMedicine(id), 'Medicine');
    const input = await body(c, medicinePatch);
    const updated = found(await repo.updateMedicine(id, input), 'Medicine');
    if (input.active !== undefined && input.active !== med.active) {
      for (const s of await repo.listSchedules(id)) await hooks.onScheduleChanged(s.id);
    }
    return c.json(updated);
  });
  app.delete('/medicines/:id', async (c) => {
    found((await c.get('repo').deleteMedicine(c.req.param('id'))) || null, 'Medicine');
    return c.json({ ok: true });
  });

  // ----- schedules -----
  app.get('/medicines/:id/schedules', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getMedicine(id), 'Medicine');
    return c.json(await repo.listSchedules(id));
  });
  app.post('/medicines/:id/schedules', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getMedicine(id), 'Medicine');
    const input = await body(c, newSchedule, true);
    const ladder = ladderFor(c.get('account'), input.ladder ?? DEFAULT_LADDER);
    checkSchedule(input.schedule, ladder, input.days);
    if ((await repo.listSchedules(id)).length >= LIMITS.schedulesPerMedicine) {
      const text = `A medicine can have at most ${LIMITS.schedulesPerMedicine} schedules. Paused ones count too.`;
      throw new HttpError(400, text, [text]);
    }
    const row = await repo.createSchedule({ medicineId: id, schedule: input.schedule, ladder, days: input.days ?? DAILY });
    await hooks.onScheduleChanged(row.id);
    return c.json(row, 201);
  });
  app.patch('/schedules/:id', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    const before = found(await repo.getSchedule(id), 'Schedule');
    const input = await body(c, schedulePatch, true);
    checkSchedule(input.schedule, input.ladder, input.days);
    // Every edit; pause and resume alone leave the ladder as it is.
    if (input.schedule || input.ladder || input.days) input.ladder = ladderFor(c.get('account'), input.ladder ?? before.ladder);
    // blockNoticeFor is kept: it holds a block start date, so a moved block still gets its own heads-up,
    // and saving the same rule again does not send a second one.
    const row = found(await repo.updateSchedule(id, input), 'Schedule');
    await hooks.onScheduleChanged(id);
    return c.json(row);
  });

  // ----- doses -----
  type DayItem = { id: string; medicineId: string; personId: string; personName: string; medicineNickname: string; dueAt: string; status: string; [k: string]: unknown };

  /**
   * One local day (default timezone): the saved dose rows, plus what the active schedules will make
   * on that day as "planned" (rows exist only for today and tomorrow). Sorted by time.
   */
  type Dose = Awaited<ReturnType<AccountRepo['listDosesBetween']>>[number];

  /**
   * `doses`: the saved rows of this day (the caller loads them, one query for a whole month).
   * `contexts`: all schedules by id, paused ones too: a saved dose can belong to a paused medicine.
   */
  function dayItems(from: DateTime, doses: Dose[], contexts: Map<string, ScheduleContext>, tz: string): DayItem[] {
    const out: DayItem[] = [];
    for (const d of doses) {
      const ctx = contexts.get(d.scheduleId);
      out.push({
        id: d.id,
        medicineId: d.medicineId,
        personId: d.personId,
        personName: ctx?.person.name ?? '?',
        medicineNickname: ctx?.medicine.nickname ?? '?',
        localDue: localTime(d.dueAt, tz),
        dueAt: d.dueAt.toISOString(),
        status: d.status,
        stepIndex: d.stepIndex,
        totalSteps: ctx ? buildSteps(ctx.schedule.ladder).length : 0,
        missedReason: d.missedReason,
        confirmedVia: d.confirmedVia,
        confirmedAt: d.confirmedAt ? d.confirmedAt.toISOString() : null,
        confirmedLocal: d.confirmedAt ? localTime(d.confirmedAt, tz) : null,
        late: d.late,
      });
    }
    const real = new Set(doses.map((d) => `${d.scheduleId}|${d.dueAt.toISOString()}`));
    for (const ctx of contexts.values()) {
      if (!ctx.schedule.active || !ctx.medicine.active || !ctx.person.active) continue;
      let planned: NewDose[] = [];
      try {
        planned = dosesOnDay(ctx, from.toISODate()!, deps.now());
      } catch {
        continue; // a broken schedule is already logged by the generator
      }
      for (const p of planned) {
        const iso = p.dueAt.toISOString();
        if (real.has(`${p.scheduleId}|${iso}`)) continue;
        out.push({
          id: `planned:${p.scheduleId}:${iso}`,
          medicineId: ctx.medicine.id,
          personId: ctx.person.id,
          personName: ctx.person.name,
          medicineNickname: ctx.medicine.nickname,
          localDue: localTime(p.dueAt, tz),
          dueAt: iso,
          status: 'planned',
          stepIndex: 0,
          totalSteps: buildSteps(ctx.schedule.ladder).length,
          missedReason: null,
          confirmedVia: null,
          confirmedAt: null,
          confirmedLocal: null,
          late: false,
        });
      }
    }
    return out.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }

  /** Everything the day and the month need: two queries at the same time, because each trip to the database is slow. */
  async function loadDoses(repo: AccountRepo, from: DateTime, to: DateTime) {
    const [doses, list] = await Promise.all([repo.listDosesBetween(from.toJSDate(), to.toJSDate()), repo.listScheduleContexts()]);
    return { doses, contexts: new Map(list.map((ctx) => [ctx.schedule.id, ctx])) };
  }

  app.get('/doses', async (c) => {
    const repo = c.get('repo');
    const tz = c.get('account').timezone;
    const raw = c.req.query('date');
    if (raw !== undefined && !dateQuery.safeParse(raw).success) throw new HttpError(400, 'Date must look like 2026-12-04.');
    const day = raw ? DateTime.fromISO(raw, { zone: tz }) : DateTime.fromJSDate(deps.now(), { zone: tz });
    if (!day.isValid) throw new HttpError(400, 'Date must look like 2026-12-04.');
    const from = day.startOf('day');
    // Asked at the same time as the doses. The longest ladder is 30 hours, so a call of this day started within 3 days.
    const [{ doses, contexts }, calledIds] = await Promise.all([
      loadDoses(repo, from, from.plus({ days: 1 })),
      repo.calledDoseIds(from.toJSDate(), from.plus({ days: 3 }).toJSDate()),
    ]);
    const called = new Set(calledIds);
    return c.json(dayItems(from, doses, contexts, tz).map((d) => ({ ...d, called: called.has(d.id) })));
  });

  /** A whole month for the calendar: each day with its doses (real or planned), only what the grid needs. */
  app.get('/calendar', async (c) => {
    const repo = c.get('repo');
    const tz = c.get('account').timezone;
    const raw = c.req.query('month') ?? '';
    const month = /^\d{4}-\d{2}$/.test(raw) ? DateTime.fromISO(`${raw}-01`, { zone: tz }) : null;
    if (!month?.isValid) throw new HttpError(400, 'Month must look like 2026-12.');
    const first = month.startOf('month');
    const { doses: all, contexts } = await loadDoses(repo, first, first.plus({ months: 1 }));
    const days = [];
    for (let d = first; d.month === first.month; d = d.plus({ days: 1 })) {
      const start = d.toJSDate();
      const end = d.plus({ days: 1 }).toJSDate();
      const items = dayItems(d, all.filter((x) => x.dueAt >= start && x.dueAt < end), contexts, tz);
      days.push({
        date: d.toISODate()!,
        doses: items.map((i) => ({ medicineId: i.medicineId, personId: i.personId, personName: i.personName, medicineNickname: i.medicineNickname, status: i.status })),
      });
    }
    return c.json({ days });
  });
  app.get('/doses/:id/events', async (c) => {
    const repo = c.get('repo');
    const id = c.req.param('id');
    found(await repo.getDose(id), 'Dose');
    const events = await repo.listEvents(id);
    return c.json(events.map((e) => ({ id: e.id, type: e.type, payload: e.payload, createdAt: e.createdAt.toISOString() })));
  });

  // ----- usage -----
  app.get('/usage', async (c) => {
    const account = c.get('account');
    const start = DateTime.fromJSDate(deps.now(), { zone: account.timezone }).startOf('month').toJSDate();
    const seconds = await c.get('repo').callSecondsSince(start);
    return c.json({ callMinutesUsed: Math.round((seconds / 60) * 10) / 10, callMinutesLimit: account.callMinutesPerMonth });
  });

  // ----- tests -----
  app.post('/test/telegram', async (c) => {
    const repo = c.get('repo');
    const today = DateTime.fromJSDate(deps.now(), { zone: c.get('account').timezone }).startOf('day').toJSDate();
    if ((await repo.countEventsSince('test_telegram', today)) >= 5) throw new HttpError(400, 'Only 5 test messages a day.');
    // Counted before sending, so a failed send is a press too.
    await repo.addEvent({ type: 'test_telegram' });
    let sent = 0;
    for (const { channel } of await linkedContacts(repo.accountId, deps)) {
      try {
        await sendPlain(channel, { text: 'Pillena test ✅ Telegram works.', note: testNote() }, deps);
        sent++;
      } catch (err) {
        throw new HttpError(502, `${channel.kind === 'telegram' ? 'Telegram' : 'WhatsApp'} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return c.json({ sent });
  });
  app.post('/test/call', async (c) => {
    const repo = c.get('repo');
    const account = c.get('account');
    const input = await body(c, z.object({ personId: z.string().min(1) }));
    const person = found(await repo.getPerson(input.personId), 'Person');
    if (!account.plan.callsEnabled) throw new HttpError(400, 'Calls are not on for this family.');
    if (person.callConsent !== 'yes' || neverCalled(person)) throw new HttpError(400, 'This person has not agreed to calls yet.');
    const now = DateTime.fromJSDate(deps.now(), { zone: account.timezone });
    const monthSeconds = await repo.callSecondsSince(now.startOf('month').toJSDate());
    if (monthSeconds >= account.callMinutesPerMonth * 60) throw new HttpError(400, 'No call minutes left this month.');
    if ((await repo.countEventsSince('test_call', now.startOf('day').toJSDate())) >= 3) throw new HttpError(400, 'Only 3 test calls a day.');
    try {
      const r = await deps.caller.startCall({
        toNumber: person.phone,
        dynamicVariables: { person_name: person.name, medicines: 'test pill', due_time: 'now' },
      });
      await repo.addEvent({ type: 'test_call', payload: { personId: person.id } });
      return c.json({ conversationId: r.conversationId });
    } catch (err) {
      throw new HttpError(502, `The call failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  return app;
}
