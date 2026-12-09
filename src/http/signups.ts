/**
 * The public sign-up box on pillena.com (2026-12-10): a waiting list, not an account.
 * - Mehmet's own email (ADMIN_EMAIL) → { status: 'login' }: the page sends him a login code instead.
 * - Any other email → saved once in `signups`, and Mehmet's alert contacts get one Telegram note.
 * Guards: a valid email only, a hidden trap field for bots, a few tries per hour per device,
 * a daily cap on Telegram notes. The email is never written to the logs (personal data).
 */
import type { Hono } from 'hono';
import { z } from 'zod';
import type { Deps } from '../types.js';

export const SIGNUP_TRIES_PER_HOUR = 5;
export const SIGNUP_NOTICES_PER_DAY = 50;
const HOUR_MS = 60 * 60_000;
/** Forget old devices so the try counter cannot grow without end. */
const MAX_TRACKED_DEVICES = 10_000;

const emailSchema = z.string().trim().toLowerCase().max(254).email();

export const signupNoticeText = (email: string): string => `🆕 New Pillena sign-up: ${email}`;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerSignupRoute(app: Hono, deps: Deps): void {
  const { repo, telegram, config, log } = deps;
  const tries = new Map<string, number[]>();
  let noticeDay = '';
  let noticesToday = 0;

  app.post('/signups', async (c) => {
    const now = deps.now().getTime();

    // Railway puts the visitor's address first in x-forwarded-for.
    const device = (c.req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown';
    const recent = (tries.get(device) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length >= SIGNUP_TRIES_PER_HOUR) {
      tries.set(device, recent);
      return c.json({ error: 'Too many tries. Please try again in an hour.' }, 429);
    }
    if (tries.size >= MAX_TRACKED_DEVICES) tries.clear();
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

    if (!(await repo.addSignup(email, deps.now()))) {
      log.info('Sign-up already on the list');
      return c.json({ status: 'listed' });
    }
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
        await telegram.sendMessage(contact.telegramChatId!, signupNoticeText(email));
      } catch (e) {
        log.error('Sign-up Telegram note failed', { contactId: contact.id, error: errText(e) });
      }
    }
    return c.json({ status: 'listed' });
  });
}
