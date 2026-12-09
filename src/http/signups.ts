/**
 * The public sign-up box on pillena.com (2026-12-10): a waiting list, not an account.
 * - Mehmet's own email (ADMIN_EMAIL) → { status: 'login' }: the page sends him a login code instead.
 * - Any other email → saved once in `signups`, and Mehmet's alert contacts get one Telegram note.
 * Guards: a 4 KB body limit, a valid email only, a hidden trap field for bots, a few tries per hour
 * per device (X-Real-IP), a cap on new emails per hour for everyone, a daily cap on Telegram notes.
 * The email is never written to the logs (personal data).
 */
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { escapeHtml } from '../domain/messages.js';
import type { Deps } from '../types.js';

export const SIGNUP_TRIES_PER_HOUR = 5;
export const SIGNUP_NOTICES_PER_DAY = 50;
/** New emails per hour from everyone together: a cap that holds even if someone hides behind many addresses. */
export const SIGNUP_NEW_PER_HOUR = 100;
const MAX_BODY_BYTES = 4 * 1024;
const HOUR_MS = 60 * 60_000;
/** Forget old devices so the try counter cannot grow without end. */
const MAX_TRACKED_DEVICES = 10_000;

const emailSchema = z.string().trim().toLowerCase().max(254).email();

/** The email is sent as code, so Telegram shows it as text and does not turn it into a link to click. */
export const signupNoticeText = (email: string): string => `🆕 New Pillena sign-up: <code>${escapeHtml(email)}</code>`;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerSignupRoute(app: Hono, deps: Deps): void {
  const { repo, telegram, config, log } = deps;
  const tries = new Map<string, number[]>();
  let noticeDay = '';
  let noticesToday = 0;
  let newTimes: number[] = [];

  const tooBig = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json({ error: 'That request is too large.' }, 413) });

  app.post('/signups', tooBig, async (c) => {
    const now = deps.now().getTime();

    // Railway's edge sets X-Real-IP to the visitor's address. The visitor cannot set it
    // (unlike the first X-Forwarded-For entry, which anyone can fake).
    const device = c.req.header('x-real-ip')?.trim() || 'unknown';
    const recent = (tries.get(device) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= SIGNUP_TRIES_PER_HOUR) {
      tries.set(device, recent);
      return c.json({ error: 'Too many tries. Please try again in an hour.' }, 429);
    }
    tries.delete(device); // re-adding keeps the map in "oldest first" order
    if (tries.size >= MAX_TRACKED_DEVICES) tries.delete(tries.keys().next().value!);
    tries.set(device, [...recent, now]);

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: 'Enter a valid email address.' }, 400);
    }
    const input = (raw ?? {}) as { email?: unknown; website?: unknown };
    const parsed = emailSchema.safeParse(input.email);
    if (!parsed.success) return c.json({ error: 'Enter a valid email address.' }, 400);

    // Hidden field that people never see: only bots fill it. Answer as if it worked.
    if (typeof input.website === 'string' && input.website.trim() !== '') {
      log.info('Sign-up ignored: trap field filled');
      return c.json({ status: 'listed' });
    }

    const email = parsed.data;
    if (email === config.adminEmail.toLowerCase()) return c.json({ status: 'login' });

    newTimes = newTimes.filter((t) => now - t < HOUR_MS);
    if (newTimes.length >= SIGNUP_NEW_PER_HOUR) {
      log.warn('Sign-up refused: hourly limit for everyone reached', { limit: SIGNUP_NEW_PER_HOUR });
      return c.json({ error: 'Too many sign-ups right now. Please try again in an hour.' }, 429);
    }

    if (!(await repo.addSignup(email, deps.now()))) {
      log.info('Sign-up already on the list');
      return c.json({ status: 'listed' });
    }
    newTimes.push(now);
    log.info('Sign-up saved');

    const day = deps.now().toISOString().slice(0, 10);
    if (day !== noticeDay) {
      noticeDay = day;
      noticesToday = 0;
    }
    if (noticesToday >= SIGNUP_NOTICES_PER_DAY) {
      log.warn('Sign-up saved without a Telegram note: daily limit reached', { limit: SIGNUP_NOTICES_PER_DAY });
      return c.json({ status: 'listed' });
    }
    noticesToday++;

    const contacts = (await repo.listAlertContacts()).filter((x) => x.telegramChatId !== null);
    for (const contact of contacts) {
      try {
        await telegram.sendMessage(contact.telegramChatId!, signupNoticeText(email), { html: true });
      } catch (e) {
        log.error('Sign-up Telegram note failed', { contactId: contact.id, error: errText(e) });
      }
    }
    return c.json({ status: 'listed' });
  });
}
