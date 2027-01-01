/** Tells the super admin that a new account was made. Information only: no buttons. */
import { sendPlain } from '../channel.js';
import { linkedContacts } from '../engine/alerts.js';
import type { Account, Carer, Deps } from '../types.js';
import { newAccountNote } from '../whatsapp/messages.js';

export async function notifyNewAccount(account: Account, carer: Carer, provider: 'email' | 'google', deps: Deps): Promise<void> {
  const admin = await deps.repo.findOwnerByEmail(deps.config.adminEmail);
  if (!admin) {
    deps.log.warn('new account notice: no super admin account', { accountId: account.id });
    return;
  }
  const contacts = await linkedContacts(admin.account.id, deps);
  if (contacts.length === 0) {
    deps.log.warn('new account notice: no linked alert contact', { accountId: account.id });
    return;
  }
  const text = `New Pillena account: ${carer.email} (${provider === 'google' ? 'Google' : 'email'}).`;
  for (const { channel } of contacts) {
    try {
      await sendPlain(channel, { text, note: newAccountNote(provider) }, deps);
    } catch {
      deps.log.error(`new account notice: ${channel.kind === 'telegram' ? 'Telegram' : 'WhatsApp'} send failed`, { accountId: account.id });
    }
  }
}
