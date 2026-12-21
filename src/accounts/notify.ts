/** Tells the super admin, by Telegram, that a new account was made. Information only: no buttons. */
import type { Account, Carer, Deps } from '../types.js';

export async function notifyNewAccount(account: Account, carer: Carer, provider: 'email' | 'google', deps: Deps): Promise<void> {
  const admin = await deps.repo.findOwnerByEmail(deps.config.adminEmail);
  if (!admin) {
    deps.log.warn('new account notice: no super admin account', { accountId: account.id });
    return;
  }
  const chats = (await deps.repo.listAlertContacts(admin.account.id)).flatMap((a) => (a.telegramChatId === null ? [] : [a.telegramChatId]));
  if (chats.length === 0) {
    deps.log.warn('new account notice: no linked alert contact', { accountId: account.id });
    return;
  }
  const text = `New Pillena account: ${carer.email} (${provider === 'google' ? 'Google' : 'email'}).`;
  for (const chatId of chats) {
    try {
      await deps.telegram.sendMessage(chatId, text);
    } catch {
      deps.log.error('new account notice: Telegram send failed', { accountId: account.id });
    }
  }
}
