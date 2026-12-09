import { beforeEach, describe, expect, it } from 'vitest';
import { adminRoutes } from '../src/http/admin.js';
import { SIGNUP_NEW_PER_HOUR, SIGNUP_NOTICES_PER_DAY, SIGNUP_TRIES_PER_HOUR } from '../src/http/signups.js';
import { FakeAuth, FakeCaller, FakeTelegram, FakeTts, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Deps, Logger } from '../src/types.js';

let now: Date;
let repo: MemoryRepo;
let telegram: FakeTelegram;
let logged: string[];
let app: ReturnType<typeof adminRoutes>;
const MEHMET_CHAT = 555001;

const log: Logger = {
  info: (m, f) => void logged.push(`${m} ${JSON.stringify(f ?? {})}`),
  warn: (m, f) => void logged.push(`${m} ${JSON.stringify(f ?? {})}`),
  error: (m, f) => void logged.push(`${m} ${JSON.stringify(f ?? {})}`),
};

async function setup() {
  now = new Date('2026-12-10T08:00:00Z');
  repo = new MemoryRepo();
  telegram = new FakeTelegram();
  logged = [];
  const deps: Deps = {
    repo,
    telegram,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth('admin@example.com'),
    config: testConfig({ adminEmail: 'admin@example.com' }),
    log,
    now: () => now,
  };
  app = adminRoutes(deps, { onScheduleChanged: async () => {} });
  const contact = await repo.createAlertContact({ name: 'Mehmet' });
  await repo.setLinkToken({ kind: 'alert_contact', id: contact.id }, 'tok', new Date(now.getTime() + 60_000));
  await repo.consumeLinkToken('tok', MEHMET_CHAT, now);
}
beforeEach(setup);

/** No Authorization header: the sign-up box is public. Railway sets X-Real-IP to the visitor's address. */
const signup = (body: unknown, ip = '1.2.3.4', extra: Record<string, string> = {}) =>
  app.request('/signups', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': ip, ...extra },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const json = async (r: Response) => (await r.json()) as any;

describe('POST /signups (public waiting list)', () => {
  it('saves a new email and sends Mehmet one Telegram message', async () => {
    const r = await signup({ email: '  New.Person@Example.com ' });
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: 'listed' });
    expect((await repo.listSignups()).map((s) => s.email)).toEqual(['new.person@example.com']);
    expect(telegram.sent).toHaveLength(1);
    // The email is code, so Telegram shows it as text, not as a link to click.
    expect(telegram.sent[0]).toMatchObject({ chatId: MEHMET_CHAT, text: '🆕 New Pillena sign-up: <code>new.person@example.com</code>' });
  });

  it('the same email twice is saved once and sends one message', async () => {
    await signup({ email: 'a@example.com' });
    const r = await signup({ email: 'A@example.com' });
    expect(await json(r)).toEqual({ status: 'listed' });
    expect(await repo.listSignups()).toHaveLength(1);
    expect(telegram.sent).toHaveLength(1);
  });

  it("Mehmet's own email goes to the login code, is not saved and sends nothing", async () => {
    const r = await signup({ email: 'Admin@Example.com' });
    expect(await json(r)).toEqual({ status: 'login' });
    expect(await repo.listSignups()).toHaveLength(0);
    expect(telegram.sent).toHaveLength(0);
  });

  it('rejects an email that is not valid', async () => {
    for (const email of ['', 'not-an-email', 'a@b', `${'x'.repeat(250)}@example.com`]) {
      const r = await signup({ email });
      expect(r.status).toBe(400);
      expect((await json(r)).error).toBe('Enter a valid email address.');
    }
    expect(await repo.listSignups()).toHaveLength(0);
  });

  it('a filled hidden trap field (a bot) looks fine but saves nothing', async () => {
    const r = await signup({ email: 'bot@example.com', website: 'http://spam' });
    expect(await json(r)).toEqual({ status: 'listed' });
    expect(await repo.listSignups()).toHaveLength(0);
    expect(telegram.sent).toHaveLength(0);
  });

  it(`allows ${SIGNUP_TRIES_PER_HOUR} tries per hour from one device, then says try later`, async () => {
    for (let i = 0; i < SIGNUP_TRIES_PER_HOUR; i++) expect((await signup({ email: `p${i}@example.com` })).status).toBe(200);
    const blocked = await signup({ email: 'late@example.com' });
    expect(blocked.status).toBe(429);
    expect((await json(blocked)).error).toBe('Too many tries. Please try again in an hour.');
    expect((await signup({ email: 'other@example.com' }, '5.6.7.8')).status).toBe(200);
    now = new Date(now.getTime() + 61 * 60_000);
    expect((await signup({ email: 'late@example.com' })).status).toBe(200);
  });

  it(`sends at most ${SIGNUP_NOTICES_PER_DAY} Telegram messages a day but still saves every email`, async () => {
    for (let i = 0; i <= SIGNUP_NOTICES_PER_DAY; i++) await signup({ email: `p${i}@example.com` }, `9.9.${Math.floor(i / 5)}.${i}`);
    expect(await repo.listSignups()).toHaveLength(SIGNUP_NOTICES_PER_DAY + 1);
    expect(telegram.sent).toHaveLength(SIGNUP_NOTICES_PER_DAY);
  });

  it('a failed Telegram message still saves the email', async () => {
    telegram.failNext = new Error('telegram down');
    const r = await signup({ email: 'b@example.com' });
    expect(await json(r)).toEqual({ status: 'listed' });
    expect(await repo.listSignups()).toHaveLength(1);
  });

  it('never writes the email to the logs', async () => {
    telegram.failNext = new Error('telegram down');
    await signup({ email: 'secret.person@example.com' });
    await signup({ email: 'secret.person@example.com' });
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toContain('secret.person');
  });

  it('a faked X-Forwarded-For header does not get around the limit', async () => {
    for (let i = 0; i < SIGNUP_TRIES_PER_HOUR; i++) await signup({ email: `f${i}@example.com` }, '1.2.3.4', { 'x-forwarded-for': `10.0.0.${i}` });
    const r = await signup({ email: 'f-late@example.com' }, '1.2.3.4', { 'x-forwarded-for': '10.9.9.9' });
    expect(r.status).toBe(429);
  });

  it(`accepts at most ${SIGNUP_NEW_PER_HOUR} new emails an hour from everyone together`, async () => {
    for (let i = 0; i < SIGNUP_NEW_PER_HOUR; i++) expect((await signup({ email: `g${i}@example.com` }, `8.8.${Math.floor(i / 5)}.${i % 5}`)).status).toBe(200);
    const r = await signup({ email: 'g-late@example.com' }, '7.7.7.7');
    expect(r.status).toBe(429);
    expect((await json(r)).error).toBe('Too many sign-ups right now. Please try again in an hour.');
    expect(await repo.listSignups()).toHaveLength(SIGNUP_NEW_PER_HOUR);
    now = new Date(now.getTime() + 61 * 60_000);
    expect((await signup({ email: 'g-late@example.com' }, '7.7.7.7')).status).toBe(200);
  });

  it('refuses a body larger than 4 KB', async () => {
    const r = await signup(JSON.stringify({ email: 'big@example.com', website: '', pad: 'x'.repeat(5000) }));
    expect(r.status).toBe(413);
    expect(await repo.listSignups()).toHaveLength(0);
  });
});
