import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/server.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, silentLog, testConfig } from '../src/fakes.js';
import { DEV_USERS, seedDemo } from '../src/dev-seed.js';
import type { Deps } from '../src/types.js';

function setup() {
  const webRoot = mkdtempSync(join(tmpdir(), 'pillena-web-'));
  writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Pillena</title>');
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'assets', 'index-abc123.js'), 'console.log(1)');
  const config = testConfig();
  const deps: Deps = {
    repo: new MemoryRepo(),
    telegram: new FakeTelegram(),
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth(DEV_USERS(config.adminEmail)),
    authAdmin: new FakeAuthAdmin(),
    config,
    log: silentLog,
    now: () => new Date('2026-12-05T05:00:00Z'),
  };
  const changed: string[] = [];
  const app = buildApp(deps, { onScheduleChanged: async (id) => void changed.push(id) }, { webRoot });
  return { app, deps, changed };
}

describe('buildApp', () => {
  it('health check', async () => {
    const res = await setup().app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it('serves the admin page', async () => {
    const res = await setup().app.request('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Pillena');
  });

  it('the page is always checked for a new version; hashed files may be kept a year', async () => {
    const { app } = setup();
    expect((await app.request('/')).headers.get('cache-control')).toBe('no-cache');
    expect((await app.request('/index.html')).headers.get('cache-control')).toBe('no-cache');
    expect((await app.request('/some/page')).headers.get('cache-control')).toBe('no-cache');
    const asset = await app.request('/assets/index-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('mounts the admin API under /api with auth', async () => {
    const { app, deps } = setup();
    await seedAccount(deps.repo, { email: deps.config.adminEmail });
    expect((await app.request('/api/people')).status).toBe(401);
    const ok = await app.request('/api/people', { headers: { Authorization: 'Bearer dev' } });
    expect(ok.status).toBe(200);
    expect((await app.request('/api/public-config')).status).toBe(200);
  });

  it('unknown API paths are JSON 404, not the page', async () => {
    const { app, deps } = setup();
    await seedAccount(deps.repo, { email: deps.config.adminEmail });
    const res = await app.request('/api/nope', { headers: { Authorization: 'Bearer dev' } });
    expect(res.status).toBe(404);
  });

  it('mounts both webhooks and they check their secrets', async () => {
    const { app } = setup();
    const tg = await app.request('/telegram/webhook', { method: 'POST', body: '{}' });
    expect(tg.status).toBe(401);
    const el = await app.request('/elevenlabs/webhook', { method: 'POST', body: '{}' });
    expect(el.status).toBe(401);
  });

  it('calls the hook when a schedule is created through the API', async () => {
    const { app, deps, changed } = setup();
    await seedDemo(deps.repo, deps.config.adminEmail);
    const acct = deps.repo.forAccount((await deps.repo.findOwnerByEmail(deps.config.adminEmail))!.account.id);
    const [person] = await acct.listPeople();
    const [med] = await acct.listMedicines(person!.id);
    const res = await app.request(`/api/medicines/${med!.id}/schedules`, {
      method: 'POST',
      headers: { Authorization: 'Bearer dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ schedule: { kind: 'fixed', times: ['10:00'] } }),
    });
    expect(res.status).toBeLessThan(300);
    expect(changed).toHaveLength(1);
  });
});

describe('dev logins', () => {
  it('dev gets the seeded people; dev-b is a new login with an empty account', async () => {
    const { app, deps } = setup();
    await seedDemo(deps.repo, deps.config.adminEmail);
    const dev = await app.request('/api/people', { headers: { Authorization: 'Bearer dev' } });
    expect(dev.status).toBe(200);
    expect(await dev.json()).toHaveLength(1);
    const devB = await app.request('/api/people', { headers: { Authorization: 'Bearer dev-b' } });
    expect(devB.status).toBe(200);
    expect(await devB.json()).toEqual([]);
  });
});

describe('seedDemo', () => {
  it('creates a linked demo person with 3 medicines and a linked alert contact', async () => {
    const repo = new MemoryRepo();
    await seedDemo(repo, 'admin@example.com');
    const acct = repo.forAccount((await repo.findOwnerByEmail('admin@example.com'))!.account.id);
    const [p] = await acct.listPeople();
    expect(p!.telegramChatId).not.toBeNull();
    expect(await acct.listMedicines(p!.id)).toHaveLength(3);
    const [a] = await acct.listAlertContacts();
    expect(a!.telegramChatId).not.toBeNull();
    expect(await acct.listActiveScheduleContexts()).toHaveLength(3);
  });
});
