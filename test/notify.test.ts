import { describe, expect, it } from 'vitest';
import { notifyNewAccount } from '../src/accounts/notify.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, testConfig } from '../src/fakes.js';
import { MemoryRepo } from '../src/repo/memory.js';
import type { Deps } from '../src/types.js';

function setup() {
  const repo = new MemoryRepo();
  const telegram = new FakeTelegram();
  const logs: { level: string; msg: string; data?: Record<string, unknown> }[] = [];
  const deps: Deps = {
    repo,
    telegram,
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ adminEmail: 'admin@example.com' }),
    log: {
      info: (msg, data) => void logs.push({ level: 'info', msg, data }),
      warn: (msg, data) => void logs.push({ level: 'warn', msg, data }),
      error: (msg, data) => void logs.push({ level: 'error', msg, data }),
    },
    now: () => new Date('2026-12-04T08:00:00Z'),
  };
  return { repo, telegram, logs, deps };
}

async function superAdmin(repo: MemoryRepo, chatIds: number[]) {
  const { account } = await repo.createAccountWithOwner({
    authUserId: 'user-admin',
    email: 'admin@example.com',
    name: 'admin',
    timezone: 'Asia/Dubai',
    planId: 'super_admin',
  });
  const acct = repo.forAccount(account.id);
  for (const [i, chatId] of chatIds.entries()) {
    const c = await acct.createAlertContact({ name: `Contact ${i}` });
    await acct.setLinkToken({ kind: 'alert_contact', id: c.id }, `tok-${i}`, new Date('2027-01-01T00:00:00Z'));
    await repo.consumeLinkToken(`tok-${i}`, chatId, new Date('2026-12-04T08:00:00Z'));
  }
  await acct.createAlertContact({ name: 'Unlinked' });
}

async function newcomer(repo: MemoryRepo) {
  return repo.createAccountWithOwner({ authUserId: 'user-b', email: 'b@example.com', name: 'b', timezone: 'Asia/Dubai', planId: 'free' });
}

describe('notifyNewAccount', () => {
  it('sends one plain message with no buttons to each linked alert contact of the super admin', async () => {
    const { repo, telegram, deps } = setup();
    await superAdmin(repo, [11, 22]);
    const { account, carer } = await newcomer(repo);
    await notifyNewAccount(account, carer, 'google', deps);
    expect(telegram.sent).toHaveLength(2);
    for (const [i, chatId] of [11, 22].entries()) {
      expect(telegram.sent[i]).toMatchObject({ kind: 'message', chatId, text: 'New Pillena account: b@example.com (Google).' });
      expect(telegram.sent[i]!.buttons).toBeUndefined();
    }
  });

  it('says (email) for an email login', async () => {
    const { repo, telegram, deps } = setup();
    await superAdmin(repo, [11]);
    const { account, carer } = await newcomer(repo);
    await notifyNewAccount(account, carer, 'email', deps);
    expect(telegram.sent[0]!.text).toBe('New Pillena account: b@example.com (email).');
  });

  it('sends nothing and warns (without the email) when there is no super admin account', async () => {
    const { repo, telegram, logs, deps } = setup();
    const { account, carer } = await newcomer(repo);
    await notifyNewAccount(account, carer, 'email', deps);
    expect(telegram.sent).toEqual([]);
    expect(logs.filter((l) => l.level === 'warn')).toHaveLength(1);
    expect(JSON.stringify(logs)).not.toContain('example.com');
  });

  it('sends nothing and warns when no contact is linked', async () => {
    const { repo, telegram, logs, deps } = setup();
    await superAdmin(repo, []);
    const { account, carer } = await newcomer(repo);
    await notifyNewAccount(account, carer, 'email', deps);
    expect(telegram.sent).toEqual([]);
    expect(logs.filter((l) => l.level === 'warn')).toHaveLength(1);
  });

  it('logs a Telegram error with the account id only and does not throw', async () => {
    const { repo, telegram, logs, deps } = setup();
    await superAdmin(repo, [11]);
    const { account, carer } = await newcomer(repo);
    telegram.failNext = new Error('down');
    await expect(notifyNewAccount(account, carer, 'email', deps)).resolves.toBeUndefined();
    const errs = logs.filter((l) => l.level === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.data).toEqual({ accountId: account.id });
    expect(JSON.stringify(logs)).not.toContain('example.com');
  });
});
