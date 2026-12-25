/** Login session: finds or makes the account of the signed-in user, and locks the repo to it. */
import type { Handler, MiddlewareHandler } from 'hono';
import { DateTime } from 'luxon';
import type { Account, AccountRepo, Carer, Deps } from '../types.js';

export type SessionEnv = { Variables: { repo: AccountRepo; account: Account; email: string; userId: string; isSuperAdmin: () => Promise<boolean> } };

export interface SessionHooks {
  onNewAccount(account: Account, carer: Carer, provider: 'email' | 'google'): Promise<void>;
}

/** The browser sends its own time zone; a missing or unknown one falls back to the server default. */
function requestTimezone(header: string | undefined, fallback: string): string {
  const tz = header?.trim();
  return tz && DateTime.local().setZone(tz).isValid ? tz : fallback;
}

/** The super admin account is the one whose owner email is the admin email. */
async function isSuperAdminAccount(deps: Deps, accountId: string): Promise<boolean> {
  return (await deps.repo.findOwnerByEmail(deps.config.adminEmail))?.account.id === accountId;
}

/** DELETE /account: rows first, then the login, so a failed login delete never leaves health data behind. */
export function deleteAccountHandler(deps: Deps): Handler<SessionEnv> {
  return async (c) => {
    const raw: unknown = await c.req.json().catch(() => null);
    const confirm = typeof raw === 'object' && raw !== null ? (raw as { confirm?: unknown }).confirm : undefined;
    if (confirm !== 'DELETE') return c.json({ error: 'Type DELETE to confirm.' }, 400);
    const accountId = c.get('account').id;
    if (await isSuperAdminAccount(deps, accountId)) return c.json({ error: "This account can't be deleted here." }, 400);
    await deps.repo.deleteAccount(accountId);
    try {
      await deps.authAdmin.deleteUser(c.get('userId'));
    } catch {
      deps.log.error('delete login failed', { accountId });
    }
    return c.json({ ok: true });
  };
}

export function sessionMiddleware(deps: Deps, hooks: SessionHooks): MiddlewareHandler<SessionEnv> {
  return async (c, next) => {
    const start = performance.now();
    const m = /^Bearer (.+)$/i.exec(c.req.header('Authorization') ?? '');
    const user = m ? await deps.auth.verify(m[1]!) : null;
    if (!user) return c.json({ error: 'Please sign in.' }, 401);
    const userDone = performance.now();

    let account = (await deps.repo.findAccountByAuthUserId(user.userId))?.account;
    if (!account) {
      const made = await deps.repo.createAccountWithOwner({
        authUserId: user.userId,
        email: user.email,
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
    c.set('userId', user.userId);
    c.set('isSuperAdmin', () => isSuperAdminAccount(deps, account!.id));
    const familyDone = performance.now();
    await next();

    // To find the slow step of a slow page. No ids and no personal data.
    deps.log.info('request time', {
      request: `${c.req.method} ${c.req.path.replace(/[0-9a-f-]{36}/gi, ':id')}`,
      userMs: Math.round(userDone - start),
      familyMs: Math.round(familyDone - userDone),
      dataMs: Math.round(performance.now() - familyDone),
    });
  };
}
