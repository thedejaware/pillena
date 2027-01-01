import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAuth, FakeAuthAdmin, FakeCaller, FakeTelegram, FakeTts, FakeWhatsApp, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { adminRoutes } from '../src/http/admin.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { buildApp } from '../src/server.js';
import { WhatsAppError } from '../src/whatsapp/client.js';
import { parseLinkText } from '../src/whatsapp/messages.js';
import type { AccountRepo, Deps } from '../src/types.js';

const NOW = new Date('2026-12-04T08:00:00Z');
const WA = { number: '15550100000', phoneNumberId: 'our-number', appSecret: 'app-secret', verifyToken: 'verify-word-123456' };
const USER = 'AE.1001';

let repo: MemoryRepo;
let a: AccountRepo;
let b: AccountRepo;
let telegram: FakeTelegram;
let whatsapp: FakeWhatsApp;
let caller: FakeCaller;
let deps: Deps;
let app: ReturnType<typeof adminRoutes>;

async function setup(on = true) {
  repo = new MemoryRepo();
  // a = the super admin's account, b = any other family.
  const [sa, sb] = [await seedAccount(repo, { email: testConfig().adminEmail }), await seedAccount(repo)];
  [a, b] = [sa.repo, sb.repo];
  telegram = new FakeTelegram();
  whatsapp = new FakeWhatsApp();
  caller = new FakeCaller();
  deps = {
    repo,
    telegram,
    whatsapp: on ? whatsapp : null,
    caller,
    tts: new FakeTts(),
    auth: new FakeAuth({ a: { userId: sa.carer.authUserId, email: sa.carer.email }, b: { userId: sb.carer.authUserId, email: sb.carer.email } }),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ whatsapp: on ? WA : null }),
    log: silentLog,
    now: () => NOW,
  };
  app = adminRoutes(deps, { onScheduleChanged: async () => {} });
}
beforeEach(() => setup());

const call = (method: string, path: string, body?: unknown, token = 'a') =>
  app.request(path, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response | Promise<Response>) => (await (await r).json()) as any;

async function personOnWhatsApp() {
  const p = await a.createPerson({ name: 'Mum', phone: '+971501234567' });
  return (await a.updatePerson(p.id, { whatsappUserId: USER, whatsappLastMessageAt: NOW }))!;
}

describe('the website learns that WhatsApp is on', () => {
  it('public-config says so, and holds no id or secret', async () => {
    const text = await (await call('GET', '/public-config')).text();
    expect(JSON.parse(text)).toMatchObject({ whatsapp: true });
    for (const s of [WA.appSecret, WA.verifyToken, WA.phoneNumberId]) expect(text).not.toContain(s);
  });
  it('off: the word WhatsApp is nowhere', async () => {
    await setup(false);
    await personOnWhatsApp();
    for (const path of ['/public-config', '/people', '/alert-contacts']) expect(await (await call('GET', path)).text()).not.toMatch(/whatsapp/i);
  });
});

describe('making a link', () => {
  it('WhatsApp: a wa.me link to our number with a text that holds the one-time code, valid 24 hours', async () => {
    const p = await a.createPerson({ name: 'Mum', phone: '+971501234567' });
    const r = await json(call('POST', `/people/${p.id}/link`, { channel: 'whatsapp' }));
    const url = new URL(r.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://wa.me/15550100000');
    const token = parseLinkText(url.searchParams.get('text')!)!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(r.expiresAt).toBe(new Date(NOW.getTime() + 24 * 3600_000).toISOString());
    expect(await repo.consumeWhatsappLinkToken(token, USER, NOW, NOW)).toMatchObject({ kind: 'person', id: p.id });
  });

  it('works for alert contacts; no channel or "telegram" gives the Telegram link', async () => {
    const c = await a.createAlertContact({ name: 'Me' });
    expect((await json(call('POST', `/alert-contacts/${c.id}/link`, { channel: 'whatsapp' }))).url).toContain('https://wa.me/');
    for (const body of [undefined, {}, { channel: 'telegram' }]) expect((await json(call('POST', `/alert-contacts/${c.id}/link`, body))).url).toContain('https://t.me/');
  });

  it('an unknown channel is refused, and WhatsApp while it is off', async () => {
    const p = await a.createPerson({ name: 'Mum', phone: '+971501234567' });
    expect((await call('POST', `/people/${p.id}/link`, { channel: 'pigeon' })).status).toBe(400);
    await setup(false);
    const q = await a.createPerson({ name: 'Mum', phone: '+971501234567' });
    expect((await call('POST', `/people/${q.id}/link`, { channel: 'whatsapp' })).status).toBe(400);
    expect(repo.linkTokens.size).toBe(0);
  });

  it('for now only the super admin account can link WhatsApp: another family gets no code, and its Telegram link works as before', async () => {
    const p = await b.createPerson({ name: 'Gran', phone: '+971501234567' });
    const c = await b.createAlertContact({ name: 'Me' });
    for (const path of [`/people/${p.id}/link`, `/alert-contacts/${c.id}/link`]) {
      expect((await call('POST', path, { channel: 'whatsapp' }, 'b')).status).toBe(400);
      expect(repo.linkTokens.size).toBe(0);
    }
    for (const body of [undefined, { channel: 'telegram' }]) expect((await json(call('POST', `/people/${p.id}/link`, body, 'b'))).url).toContain('https://t.me/');
  });

  it("another family's person or contact is not found, and no code is made", async () => {
    const p = await a.createPerson({ name: 'Mum', phone: '+971501234567' });
    const c = await a.createAlertContact({ name: 'Me' });
    for (const path of [`/people/${p.id}/link`, `/alert-contacts/${c.id}/link`]) expect((await call('POST', path, { channel: 'whatsapp' }, 'b')).status).toBe(404);
    expect(repo.linkTokens.size).toBe(0);
  });
});

describe('people and contacts on WhatsApp', () => {
  it('the website gets only "linked", never the WhatsApp user id or the time of the last message', async () => {
    const p = await personOnWhatsApp();
    const c = await a.createAlertContact({ name: 'Me' });
    repo.alertContacts.get(c.id)!.whatsappUserId = USER;
    for (const r of [await call('GET', '/people'), await call('GET', '/alert-contacts'), await call('PATCH', `/people/${p.id}`, { name: 'Mama' })]) {
      const text = await r.text();
      expect(text).not.toContain(USER);
      expect(text).not.toContain('whatsappLastMessageAt');
      const body = JSON.parse(text);
      expect((Array.isArray(body) ? body[0] : body).whatsappLinked).toBe(true);
    }
    expect((await json(call('GET', '/people', undefined, 'b')))).toEqual([]);
  });

  it('call consent cannot be asked, a new phone number sends no question, and a test call is refused', async () => {
    const p = await personOnWhatsApp();
    expect((await call('POST', `/people/${p.id}/ask-consent`)).status).toBe(400);
    expect((await call('PATCH', `/people/${p.id}`, { phone: '+971509999999' })).status).toBe(200);
    await a.updatePerson(p.id, { callConsent: 'yes' }); // an old yes that should not be there
    expect((await call('POST', '/test/call', { personId: p.id })).status).toBe(400);
    expect(telegram.sent).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
    expect(caller.calls).toEqual([]);
  });
});

describe('the test message', () => {
  const contactOn = async (acct: AccountRepo, patch: object) => Object.assign(repo.alertContacts.get((await acct.createAlertContact({ name: 'Me' })).id)!, patch);

  it('goes to each contact of this family on their own channel; outside 24 hours as a template', async () => {
    await contactOn(a, { telegramChatId: 7 });
    await contactOn(a, { whatsappUserId: USER, whatsappLastMessageAt: NOW });
    await contactOn(a, { whatsappUserId: 'AE.2' });
    await contactOn(b, { whatsappUserId: 'AE.3' });
    expect(await json(call('POST', '/test/telegram'))).toEqual({ sent: 3 });
    expect(telegram.sent.map((s) => [s.chatId, s.text])).toEqual([[7, 'Pillena test ✅ Telegram works.']]);
    expect(whatsapp.sent.map((s) => [s.userId, s.message.kind])).toEqual([[USER, 'text'], ['AE.2', 'template']]);
  });

  it('a WhatsApp error names WhatsApp', async () => {
    await contactOn(a, { whatsappUserId: USER });
    whatsapp.failNext = new WhatsAppError('WhatsApp send failed (code 132001)', false, 132001);
    const r = await call('POST', '/test/telegram');
    expect(r.status).toBe(502);
    expect((await json(r)).error).toBe('WhatsApp failed: WhatsApp send failed (code 132001)');
  });
});

describe('the server', () => {
  const build = () => buildApp(deps, { onScheduleChanged: async () => {} }, { webRoot: 'no-such-folder' });
  it('has the webhook when WhatsApp is on', async () => {
    const r = await build().request(`/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${WA.verifyToken}&hub.challenge=42`);
    expect([r.status, await r.text()]).toEqual([200, '42']);
    expect((await build().request('/whatsapp/webhook', { method: 'POST', body: '{}' })).status).toBe(401);
  });
  it('answers 404 when it is off', async () => {
    await setup(false);
    expect((await build().request('/whatsapp/webhook')).status).toBe(404);
    expect((await build().request('/whatsapp/webhook', { method: 'POST', body: '{}' })).status).toBe(404);
  });
});
