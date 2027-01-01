/** WhatsApp webhook: link codes, STOP, the Taken / Later buttons, changed user ids and failed deliveries. */
import { createHash, createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { confirmDoses } from '../confirm.js';
import { LINK_INVALID, MEDICINE_REMOVED, laterAnswer, parseCallback } from '../domain/messages.js';
import { confirmCallbackWait } from '../telegram/callbacks.js';
import { safeEqual } from '../telegram/webhook.js';
import { AlreadyLinkedError, type Deps } from '../types.js';
import { handleNotDelivered, type WaStatus } from './delivery.js';
import {
  WA_ALREADY_LINKED,
  WA_ALREADY_TAKEN,
  WA_LINKED_ALERT,
  WA_LINKED_PERSON,
  WA_REMINDERS_ENDED,
  WA_STOPPED,
  isStop,
  parseLinkText,
  waTakenText,
} from './messages.js';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Header format: `sha256=<hex HMAC-SHA256 of the raw body>`, with the app secret as the key. */
export function verifySignature(rawBody: Uint8Array, header: string | undefined, appSecret: string): boolean {
  if (!header || !appSecret) return false;
  return safeEqual(header, `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
}

interface WaMessage {
  id?: string;
  /** The sender's phone number. WhatsApp does not always send it. */
  from?: string;
  /** Missing only on system messages. */
  from_user_id?: string;
  /** Unix seconds, as text. */
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  /** A tap on a button of a template. */
  button?: { payload?: string };
  /** A tap on a button of a normal message. */
  interactive?: { button_reply?: { id?: string } };
  system?: { user_id?: string; previous_user_id?: string };
}

interface WaValue {
  metadata?: { phone_number_id?: string };
  contacts?: { user_id?: string }[];
  messages?: WaMessage[];
  statuses?: WaStatus[];
}

interface WaBody {
  entry?: { changes?: { field?: string; value?: WaValue }[] }[];
}

export function whatsappRoutes(deps: Deps): Hono {
  const app = new Hono();
  const config = deps.whatsapp ? deps.config.whatsapp : null;

  // Meta asks this once, when the address is set in its dashboard.
  app.get('/whatsapp/webhook', (c) => {
    if (!config) return c.notFound();
    const ok = c.req.query('hub.mode') === 'subscribe' && safeEqual(c.req.query('hub.verify_token') ?? '', config.verifyToken);
    return ok ? c.text(c.req.query('hub.challenge') ?? '') : c.text('Forbidden', 403);
  });

  app.post('/whatsapp/webhook', async (c) => {
    if (!config) return c.notFound();
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (!verifySignature(raw, c.req.header('x-hub-signature-256'), config.appSecret)) return c.json({ ok: false }, 401);

    let body: WaBody | null;
    try {
      body = JSON.parse(new TextDecoder().decode(raw)) as WaBody | null;
    } catch {
      deps.log.error('whatsapp webhook: body is not JSON');
      return c.json({ ok: true });
    }
    let allDone = true;
    for (const change of (body?.entry ?? []).flatMap((e) => e.changes ?? [])) {
      const value = change.value;
      // One business can have more numbers; only ours counts.
      if (change.field !== 'messages' || value?.metadata?.phone_number_id !== config.phoneNumberId) continue;
      for (const m of value.messages ?? []) {
        if (m.id && !(await once(`message:${m.id}`, () => handleMessage(m, value, deps), deps))) allDone = false;
      }
      for (const s of value.statuses ?? []) {
        if (s.id && s.status === 'failed' && !(await once(`failed:${s.id}`, () => handleNotDelivered(s, deps), deps))) allDone = false;
      }
    }
    // Any other answer than 200 makes WhatsApp send the whole batch again; what is done is skipped then.
    return c.json({ ok: allDone }, allDone ? 200 : 500);
  });

  return app;
}

/** Events that are being handled now. There is one server (railway.json), so this is enough against two copies at once. */
const running = new Set<string>();

/**
 * Runs `work` for an event that was not handled yet. Returns false when it must come again.
 * It counts as handled only after the work, so a database that is down for a moment never loses a tap or a STOP.
 * Only a hash is saved: WhatsApp's message ids can hold the phone number.
 */
async function once(event: string, work: () => Promise<void>, deps: Deps): Promise<boolean> {
  const key = createHash('sha256').update(event).digest('hex');
  if (running.has(key)) return false;
  running.add(key);
  try {
    if (await deps.repo.hasWhatsappEvent(key)) return true;
    await work();
    // The work is done: asking for the event again would only give a second answer.
    await deps.repo.saveWhatsappEvent(key).catch((e: unknown) => deps.log.error('whatsapp webhook: event not saved', { error: errText(e) }));
    return true;
  } catch (e) {
    deps.log.error('whatsapp webhook failed', { error: errText(e) });
    return false;
  } finally {
    running.delete(key);
  }
}

/** When the person sent it, never in the future. null when the time is unreadable. */
function messageTime(m: WaMessage, now: Date): Date | null {
  const at = new Date(Number(m.timestamp) * 1000);
  if (!m.timestamp || Number.isNaN(at.getTime())) return null;
  return at < now ? at : now;
}

async function handleMessage(m: WaMessage, value: WaValue, deps: Deps): Promise<void> {
  const { repo, log } = deps;
  if (m.type === 'system') {
    const { user_id: fresh, previous_user_id: old } = m.system ?? {};
    if (!fresh || !old) return;
    await repo.changeWhatsappUser(old, fresh).catch((e: unknown) => {
      if (!(e instanceof AlreadyLinkedError)) throw e;
      log.warn('whatsapp: the new user id is already linked; the old link stays');
    });
    return;
  }

  const userId = m.from_user_id ?? value.contacts?.[0]?.user_id;
  if (!userId) {
    log.warn('whatsapp: message without a user id skipped', { type: m.type });
    return;
  }
  const at = messageTime(m, deps.now());
  if (at) await repo.touchWhatsappUser(userId, at);

  const text = m.type === 'text' ? (m.text?.body ?? '') : '';
  const token = parseLinkText(text);
  const from: Sender = { userId, phone: m.from };
  if (token) return link(token, from, at ?? deps.now(), deps);
  if (isStop(text)) return stop(from, deps);
  const tapped = m.button?.payload ?? m.interactive?.button_reply?.id;
  if (tapped) await handleTap(tapped, from, deps);
}

/** Who wrote. The phone number (not always there) is only for the answer; it is never stored or logged. */
interface Sender {
  userId: string;
  phone?: string;
}

/** An answer to something the person just did. What they did stays done when the answer fails. */
async function reply(from: Sender, body: string, deps: Deps): Promise<void> {
  await deps.whatsapp!.send(from.userId, { kind: 'text', body }, undefined, from.phone).catch((e: unknown) => deps.log.warn('whatsapp answer failed', { error: errText(e) }));
}

async function link(token: string, from: Sender, at: Date, deps: Deps): Promise<void> {
  const { repo } = deps;
  let target;
  try {
    target = await repo.consumeWhatsappLinkToken(token, from.userId, at, deps.now());
  } catch (e) {
    if (!(e instanceof AlreadyLinkedError)) throw e;
    return reply(from, WA_ALREADY_LINKED, deps);
  }
  if (!target) return reply(from, LINK_INVALID, deps);
  await reply(from, target.kind === 'person' ? WA_LINKED_PERSON : WA_LINKED_ALERT, deps);
  await logQuietly({ accountId: target.accountId, type: 'wa_linked', payload: { kind: target.kind, id: target.id } }, deps);
}

async function stop(from: Sender, deps: Deps): Promise<void> {
  const gone = await deps.repo.unlinkWhatsappUser(from.userId);
  if (gone.length === 0) return;
  await reply(from, WA_STOPPED, deps);
  for (const t of gone) await logQuietly({ accountId: t.accountId, type: 'wa_unlinked', payload: { kind: t.kind, id: t.id } }, deps);
}

/** The work is done; a failed log line must not make WhatsApp send the event again. */
async function logQuietly(e: Parameters<Deps['repo']['addEvent']>[0], deps: Deps): Promise<void> {
  await deps.repo.addEvent(e).catch((err: unknown) => deps.log.warn('whatsapp: event not logged', { type: e.type, error: errText(err) }));
}

/** Taken / Later. WhatsApp cannot change a sent message, so the answer is a new short one. */
async function handleTap(data: string, from: Sender, deps: Deps): Promise<void> {
  const { repo } = deps;
  const parsed = parseCallback(data);
  // Call consent is asked and given on Telegram only.
  if (!parsed || (parsed.kind !== 'taken' && parsed.kind !== 'later')) return;
  const reminder = await repo.getReminder(parsed.reminderId);
  // Only the person who got the reminder may press its buttons.
  if (!reminder || reminder.channel !== 'whatsapp' || reminder.whatsappUserId !== from.userId) return;

  // A deleted medicine takes its doses with it; the reminder still names them.
  const doses = await repo.getDoses(reminder.doseIds);
  const doseIds = doses.map((d) => d.id);
  if (doseIds.length === 0) return reply(from, MEDICINE_REMOVED, deps);

  if (parsed.kind === 'later') {
    if (!doses.some((d) => d.status === 'pending')) {
      return reply(from, doses.every((d) => d.status === 'taken') ? WA_ALREADY_TAKEN : WA_REMINDERS_ENDED, deps);
    }
    const wait = await confirmCallbackWait(doseIds, deps);
    await reply(from, laterAnswer(wait), deps);
    return logQuietly({ accountId: reminder.accountId, doseId: doseIds[0]!, type: 'wa_button', payload: { kind: 'later' } }, deps);
  }

  const { confirmed } = await confirmDoses(doseIds, 'whatsapp', deps);
  if (confirmed.length === 0) return reply(from, WA_ALREADY_TAKEN, deps);
  const person = await repo.getPerson(reminder.personId);
  const nicknames: string[] = [];
  for (const d of confirmed) {
    const medicine = await repo.getMedicine(d.medicineId);
    if (medicine) nicknames.push(medicine.nickname);
  }
  await reply(from, waTakenText(nicknames, deps.now(), person?.timezone ?? deps.config.defaultTimezone), deps);
  for (const d of confirmed) await logQuietly({ accountId: d.accountId, doseId: d.id, type: 'wa_button', payload: { kind: 'taken' } }, deps);
}
