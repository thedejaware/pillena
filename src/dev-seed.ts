/** Demo data for dev mode, so the admin page has something to show without any account. */
import { DEFAULT_LADDER } from './domain/ladder.js';
import type { Repo } from './types.js';

export async function seedDemo(repo: Repo): Promise<void> {
  const wife = await repo.createPerson({ name: 'Demo wife', phone: '+971500000000', timezone: 'Asia/Dubai' });
  const morning = await repo.createMedicine({ personId: wife.id, nickname: 'morning pill' });
  const evening = await repo.createMedicine({ personId: wife.id, nickname: 'evening pill', note: 'after dinner' });
  const vitamin = await repo.createMedicine({ personId: wife.id, nickname: 'vitamin' });

  await repo.createSchedule({ medicineId: morning.id, schedule: { kind: 'fixed', times: ['09:00'] }, ladder: DEFAULT_LADDER });
  await repo.createSchedule({ medicineId: evening.id, schedule: { kind: 'fixed', times: ['21:00'] }, ladder: DEFAULT_LADDER });
  await repo.createSchedule({
    medicineId: vitamin.id,
    schedule: { kind: 'interval', everyHours: 4, windowStart: '08:00', windowEnd: '20:00' },
    ladder: { telegramCount: 4, stepWaitMinutes: 15, callEnabled: false },
  });

  // Linked demo chats, so the fake Telegram "sends" something.
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  await repo.setLinkToken({ kind: 'person', id: wife.id }, 'demo-wife', tomorrow);
  await repo.consumeLinkToken('demo-wife', 111, now);
  const me = await repo.createAlertContact({ name: 'Demo me' });
  await repo.setLinkToken({ kind: 'alert_contact', id: me.id }, 'demo-me', tomorrow);
  await repo.consumeLinkToken('demo-me', 222, now);
}
