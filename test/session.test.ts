import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminRoutes } from '../src/http/admin.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Account, AppConfig, Carer, Deps, Logger } from '../src/types.js';

const NOW = new Date('2026-12-04T08:00:00Z');

let repo: MemoryRepo;
let auth: FakeAuth;
let app: ReturnType<typeof adminRoutes>;
let newAccounts: { account: Account; carer: Carer; provider: string }[];
let errors: { msg: string; data?: Record<string, unknown> }[];
let failNotice: boolean;
let now: Date;

function setup(cfg: Partial<AppConfig> = {}) {
  repo = new MemoryRepo();
  auth = new FakeAuth({
    t1: { userId: 'user-1', email: 'ayla@example.com' },
    t2: { userId: 'user-2', email: 'b@example.com', provider: 'google' },
    tm: { userId: 'user-m', email: 'owner@example.com' },
  });
  newAccounts = [];
  errors = [];
  failNotice = false;
  now = NOW;
  const log: Logger = {
    info() {},
    warn() {},
    error: (msg, data) => void errors.push({ msg, data }),
  };
  const deps: Deps = {
    repo,
    telegram: new FakeTelegram(),
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth,
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ adminEmail: 'owner@example.com', ...cfg }),
    log,
    now: () => now,
  };
  app = adminRoutes(deps, {
    onScheduleChanged: async () => {},
    onNewAccount: async (account, carer, provider) => {
      if (failNotice) throw new Error('boom');
      newAccounts.push({ account, carer, provider });
    },
  });
}
beforeEach(() => setup());

const call = (method: string, path: string, opts: { token?: string | null; tz?: string; body?: unknown } = {}) => {
  const token = opts.token === undefined ? 't1' : opts.token;
  return app.request(path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.tz ? { 'X-Timezone': opts.tz } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
};
const json = async (r: Response) => (await r.json()) as any;
const person = (i: number) => ({ name: `P${i}`, phone: `+97150000${String(i).padStart(4, '0')}` });

describe('session', () => {
  it('401 without a token or with a bad token', async () => {
    for (const token of [null, 'nope']) {
      const r = await call('GET', '/people', { token });
      expect(r.status).toBe(401);
      expect(await json(r)).toEqual({ error: 'Please sign in.' });
    }
  });

  it('the first request of a new login makes an account and an owner, and already works', async () => {
    const r = await call('GET', '/people', { tz: 'Europe/Berlin' });
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual([]);
    expect(repo.accounts.size).toBe(1);
    expect(repo.carers.size).toBe(1);
    const account = [...repo.accounts.values()][0]!;
    expect(account).toMatchObject({ timezone: 'Europe/Berlin', planId: 'free' });
    expect([...repo.carers.values()][0]).toMatchObject({ role: 'owner', authUserId: 'user-1', email: 'ayla@example.com' });
    expect(newAccounts).toHaveLength(1);
    expect(newAccounts[0]).toMatchObject({ provider: 'email' });
    expect(newAccounts[0]!.account).toMatchObject({ callMinutesPerMonth: 0, maxPeople: 5 });
  });

  it('passes the google provider on', async () => {
    await call('GET', '/people', { token: 't2' });
    expect(newAccounts[0]!.provider).toBe('google');
  });

  it('a second request reuses the account', async () => {
    await call('GET', '/people');
    await call('GET', '/people');
    expect(repo.accounts.size).toBe(1);
    expect(newAccounts).toHaveLength(1);
  });

  it('two first requests at the same time make one account and one notice', async () => {
    const [a, b] = await Promise.all([call('GET', '/people'), call('GET', '/people')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(repo.accounts.size).toBe(1);
    expect(newAccounts).toHaveLength(1);
  });

  it('a failing onNewAccount does not fail the request; the error is logged with the account id only', async () => {
    failNotice = true;
    const r = await call('GET', '/people');
    expect(r.status).toBe(200);
    const accountId = [...repo.accounts.keys()][0]!;
    expect(errors).toHaveLength(1);
    expect(errors[0]!.data).toEqual({ accountId });
    expect(JSON.stringify(errors)).not.toContain('example.com');
  });

  describe('user check and family lookup at the same time', () => {
    const A = '11111111-1111-4111-8111-111111111111';
    const B = '22222222-2222-4222-8222-222222222222';
    /** A token that says it belongs to this user. Anyone can write such a token: only auth.verify makes it true. */
    const tokenOf = (userId: string) => `h.${Buffer.from(JSON.stringify({ sub: userId })).toString('base64url')}.s`;
    const family = async (authUserId: string) =>
      (await repo.createAccountWithOwner({ authUserId, email: 'x@example.com', timezone: 'UTC', planId: 'free' })).account.id;

    it('starts the family lookup before the user check answers', async () => {
      const id = await family(A);
      let lookedUp!: () => void;
      const lookup = new Promise<void>((r) => (lookedUp = r));
      const find = repo.findAccountByAuthUserId.bind(repo);
      repo.findAccountByAuthUserId = (userId) => {
        lookedUp();
        return find(userId);
      };
      auth.verify = async () => {
        await lookup; // never answers if the lookup waits for it
        return { userId: A, email: 'a@example.com', provider: 'email' };
      };
      expect((await json(await call('GET', '/me', { token: tokenOf(A) }))).account.id).toBe(id);
    });

    it('a refused login gets 401, also when its token names a real user or the lookup fails', async () => {
      await family(A);
      expect((await call('GET', '/people', { token: tokenOf(A) })).status).toBe(401);
      repo.findAccountByAuthUserId = async () => {
        throw new Error('database down');
      };
      expect((await call('GET', '/people', { token: tokenOf(A) })).status).toBe(401);
    });

    it('the family is the one of the checked user, not the one the token names', async () => {
      await family(A);
      const idB = await family(B);
      auth.verify = async () => ({ userId: B, email: 'b@example.com', provider: 'email' });
      expect((await json(await call('GET', '/me', { token: tokenOf(A) }))).account.id).toBe(idB);
    });
  });

  it('a missing or invalid X-Timezone falls back to DEFAULT_TIMEZONE', async () => {
    setup({ defaultTimezone: 'Europe/London' });
    expect((await call('GET', '/people')).status).toBe(200);
    expect([...repo.accounts.values()][0]!.timezone).toBe('Europe/London');
    setup({ defaultTimezone: 'Europe/London' });
    expect((await call('GET', '/people', { tz: 'Mars/Olympus' })).status).toBe(200);
    expect([...repo.accounts.values()][0]!.timezone).toBe('Europe/London');
  });

  it("Mehmet's login lands in his existing account: no new account, no notice", async () => {
    const { account } = await repo.createAccountWithOwner({
      authUserId: 'user-m',
      email: 'owner@example.com',
      timezone: 'Asia/Dubai',
      planId: 'super_admin',
    });
    const r = await call('GET', '/me', { token: 'tm' });
    expect(r.status).toBe(200);
    expect((await json(r)).account.id).toBe(account.id);
    expect(repo.accounts.size).toBe(1);
    expect(newAccounts).toHaveLength(0);
  });

  it('public-config needs no token', async () => {
    expect((await call('GET', '/public-config', { token: null })).status).toBe(200);
  });

  it('GET /me answers the email, the account and its plan', async () => {
    const r = await call('GET', '/me', { tz: 'Europe/Berlin' });
    const me = await json(r);
    expect(me).toEqual({
      email: 'ayla@example.com',
      isSuperAdmin: false,
      account: {
        id: [...repo.accounts.keys()][0],
        timezone: 'Europe/Berlin',
        callMinutesPerMonth: 0,
        maxPeople: 5,
        plan: { id: 'free', name: 'Free', callsEnabled: false },
      },
    });
  });

  it('NEW_ACCOUNT_PLAN decides the plan of a new account', async () => {
    setup({ newAccountPlan: 'calls_5' });
    await call('GET', '/people');
    expect([...repo.accounts.values()][0]!.planId).toBe('calls_5');
  });

  it('a new sign-up cannot ask for a plan with calls', async () => {
    const wish = { planId: 'calls_10', plan_id: 'calls_10', plan: { id: 'calls_10' }, account: { planId: 'calls_10' } };
    expect((await call('POST', '/people', { body: { ...person(1), ...wish } })).status).toBe(201);
    expect((await call('PATCH', '/me', { body: wish })).status).toBe(404);
    expect((await json(await call('GET', '/me'))).account).toMatchObject({ callMinutesPerMonth: 0, plan: { id: 'free', callsEnabled: false } });
  });
});

describe('plan limits', () => {
  it('the people limit comes from the plan, with no restart', async () => {
    await call('GET', '/people'); // makes the account
    for (let i = 1; i <= 5; i++) expect((await call('POST', '/people', { body: person(i) })).status).toBe(201);
    const sixth = await call('POST', '/people', { body: person(6) });
    expect(sixth.status).toBe(400);
    expect(await json(sixth)).toEqual({ error: 'Your plan allows at most 5 people.' });
    await repo.setAccountPlan([...repo.accounts.keys()][0]!, 'calls_10');
    for (let i = 6; i <= 10; i++) expect((await call('POST', '/people', { body: person(i) })).status).toBe(201);
    const eleventh = await call('POST', '/people', { body: person(11) });
    expect(eleventh.status).toBe(400);
    expect(await json(eleventh)).toEqual({ error: 'Your plan allows at most 10 people.' });
  });
});

describe('account timezone and call limit', () => {
  it('/usage and /doses use the account timezone and the account call limit', async () => {
    setup({ defaultTimezone: 'UTC' });
    now = new Date('2026-12-31T21:30:00Z'); // already January in Dubai
    await call('GET', '/people', { tz: 'Asia/Dubai' });
    const accountId = [...repo.accounts.keys()][0]!;
    await repo.setAccountPlan(accountId, 'calls_5');
    const acct = repo.forAccount(accountId);
    const p = await acct.createPerson({ name: 'Ayla', phone: '+971500000001' });
    const m = await acct.createMedicine({ personId: p.id, nickname: 'pill' });
    const ladder = { telegramCount: 3, stepWaitMinutes: 20, callEnabled: false };
    const s = await acct.createSchedule({ medicineId: m.id, schedule: { kind: 'fixed', times: ['09:00'] }, ladder });
    repo.now = () => new Date('2026-12-15T10:00:00Z');
    const r1 = await repo.createReminder({ accountId, personId: p.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(r1.id, { callSeconds: 600 });
    repo.now = () => new Date('2026-12-31T21:00:00Z');
    const r2 = await repo.createReminder({ accountId, personId: p.id, doseIds: [], channel: 'call' });
    await repo.updateReminder(r2.id, { callSeconds: 120 });
    expect(await json(await call('GET', '/usage'))).toEqual({ callMinutesUsed: 2, callMinutesLimit: 30 });

    await repo.insertDoses([{ accountId, scheduleId: s.id, medicineId: m.id, personId: p.id, dueAt: new Date('2027-01-01T05:00:00Z') }]);
    expect(await json(await call('GET', '/doses'))).toHaveLength(1);
  });
});

describe('structure', () => {
  it('admin.ts never touches the system repo', () => {
    const text = readFileSync(new URL('../src/http/admin.ts', import.meta.url), 'utf8');
    expect(text).not.toMatch(/deps\.repo|\{\s*repo\b[^}]*\}\s*=\s*deps/);
  });
});
