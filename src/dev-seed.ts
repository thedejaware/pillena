/** Demo data for dev mode, so the admin page has something to show without any account. */
import { DEFAULT_LADDER } from './domain/ladder.js';
import type { Repo } from './types.js';

/** Dev logins: "dev" is the seeded super admin; "dev-b" is a new login that gets its own empty account. */
export function DEV_USERS(adminEmail: string) {
  return {
    dev: { userId: 'dev-user', email: adminEmail },
    'dev-b': { userId: 'dev-user-b', email: 'b@example.com' },
  };
}

/** One demo account (owner email = adminEmail, so the dev login "dev" lands in it) with demo data. */
export async function seedDemo(repo: Repo, adminEmail: string): Promise<void> {
  const { account } = await repo.createAccountWithOwner({
    authUserId: 'dev-user',
    email: adminEmail,
    name: 'Demo',
    timezone: 'Asia/Dubai',
    planId: 'super_admin',
  });
  const acct = repo.forAccount(account.id);

  const wife = await acct.createPerson({ name: 'Demo wife', phone: '+971500000000', timezone: 'Asia/Dubai' });
  const morning = await acct.createMedicine({ personId: wife.id, nickname: 'morning pill' });
  const evening = await acct.createMedicine({ personId: wife.id, nickname: 'evening pill' });
  const vitamin = await acct.createMedicine({ personId: wife.id, nickname: 'vitamin' });

  await acct.createSchedule({ medicineId: morning.id, schedule: { kind: 'fixed', times: ['09:00'] }, ladder: DEFAULT_LADDER });
  await acct.createSchedule({ medicineId: evening.id, schedule: { kind: 'fixed', times: ['21:00'] }, ladder: DEFAULT_LADDER });
  await acct.createSchedule({
    medicineId: vitamin.id,
    schedule: { kind: 'interval', everyHours: 4, windowStart: '08:00', windowEnd: '20:00' },
    ladder: { telegramCount: 4, stepWaitMinutes: 15, callEnabled: false },
  });

  // Linked demo chats, so the fake Telegram "sends" something.
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  await acct.setLinkToken({ kind: 'person', id: wife.id }, 'demo-wife', tomorrow);
  await repo.consumeLinkToken('demo-wife', 111, now);
  const me = await acct.createAlertContact({ name: 'Demo me' });
  await acct.setLinkToken({ kind: 'alert_contact', id: me.id }, 'demo-me', tomorrow);
  await repo.consumeLinkToken('demo-me', 222, now);
}
