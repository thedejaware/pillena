/** Login session: finds or makes the account of the signed-in user, and locks the repo to it. */
import type { MiddlewareHandler } from 'hono';
import { DateTime } from 'luxon';
import type { Account, AccountRepo, Carer, Deps } from '../types.js';

export type SessionEnv = { Variables: { repo: AccountRepo; account: Account; email: string } };

export interface SessionHooks {
  onNewAccount(account: Account, carer: Carer, provider: 'email' | 'google'): Promise<void>;
}

/** The browser sends its own time zone; a missing or unknown one falls back to the server default. */
function requestTimezone(header: string | undefined, fallback: string): string {
  const tz = header?.trim();
  return tz && DateTime.local().setZone(tz).isValid ? tz : fallback;
}

export function sessionMiddleware(deps: Deps, hooks: SessionHooks): MiddlewareHandler<SessionEnv> {
  return async (c, next) => {
    const m = /^Bearer (.+)$/i.exec(c.req.header('Authorization') ?? '');
    const user = m ? await deps.auth.verify(m[1]!) : null;
    if (!user) return c.json({ error: 'Please sign in.' }, 401);

    let account: Account | null = null;
    const existing = await deps.repo.findCarerByAuthUserId(user.userId);
    if (existing) account = await deps.repo.getAccount(existing.accountId);
    if (!account) {
      const made = await deps.repo.createAccountWithOwner({
        authUserId: user.userId,
        email: user.email,
        name: user.email.split('@')[0] || 'account',
        timezone: requestTimezone(c.req.header('X-Timezone'), deps.config.defaultTimezone),
        planId: deps.config.newAccountPlan,
      });
      account = made.account;
      if (made.created) {
        try {
          await hooks.onNewAccount(made.account, made.carer, user.provider);
        } catch {
          deps.log.error('new account notice failed', { accountId: made.account.id });
        }
      }
    }

    c.set('repo', deps.repo.forAccount(account.id));
    c.set('account', account);
    c.set('email', user.email);
    await next();
  };
}
