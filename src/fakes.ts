/**
 * Fake clients for tests and dev mode. They record what would be sent and never call the internet.
 */
import { randomUUID } from 'node:crypto';
import type {
  Account,
  AccountRepo,
  AppConfig,
  AuthAdmin,
  AuthVerifier,
  Carer,
  InlineButton,
  Logger,
  MessageOpts,
  NewAccount,
  Repo,
  TelegramClient,
  TextToSpeech,
  VoiceCaller,
  VoiceSource,
  WhatsAppClient,
  WhatsAppMessage,
} from './types.js';

let accountCounter = 0;

/** Test helper: makes an account with one owner and returns it with its locked repo. */
export async function seedAccount(
  repo: Repo,
  over: Partial<NewAccount> = {},
): Promise<{ account: Account; carer: Carer; repo: AccountRepo }> {
  accountCounter++;
  const { account, carer } = await repo.createAccountWithOwner({
    authUserId: randomUUID(),
    email: `owner-${accountCounter}@example.com`,
    timezone: 'Asia/Dubai',
    planId: 'super_admin',
    ...over,
  });
  return { account, carer, repo: repo.forAccount(account.id) };
}

export interface SentTelegram {
  kind: 'voice' | 'message' | 'edit' | 'answer';
  chatId?: number;
  messageId?: number;
  text?: string;
  voice?: VoiceSource;
  buttons?: InlineButton[][];
  callbackQueryId?: string;
  isCaption?: boolean;
  /** Sent as Telegram HTML (bold names). */
  html?: boolean;
  sharePhoneButton?: string;
  removeKeyboard?: boolean;
}

export class FakeTelegram implements TelegramClient {
  sent: SentTelegram[] = [];
  private nextMessageId = 1000;
  private nextFileId = 1;
  /** Set to make the next call throw. */
  failNext: Error | null = null;

  private maybeFail() {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }
  async sendVoice(chatId: number, voice: VoiceSource, opts?: { caption?: string; buttons?: InlineButton[][] }) {
    this.maybeFail();
    const messageId = this.nextMessageId++;
    this.sent.push({ kind: 'voice', chatId, messageId, voice, text: opts?.caption, buttons: opts?.buttons });
    const fileId = 'fileId' in voice ? voice.fileId : `fake-file-${this.nextFileId++}`;
    return { messageId, fileId };
  }
  async sendMessage(chatId: number, text: string, opts?: MessageOpts) {
    this.maybeFail();
    const messageId = this.nextMessageId++;
    this.sent.push({ kind: 'message', chatId, messageId, text, buttons: undefined, ...opts });
    return { messageId };
  }
  async editMessage(chatId: number, messageId: number, text: string, isCaption: boolean, html?: boolean) {
    this.maybeFail();
    this.sent.push({ kind: 'edit', chatId, messageId, text, isCaption, ...(html ? { html: true } : {}) });
  }
  async answerCallbackQuery(callbackQueryId: string, text?: string) {
    this.sent.push({ kind: 'answer', callbackQueryId, text });
  }
}

export class FakeWhatsApp implements WhatsAppClient {
  sent: { userId: string; message: WhatsAppMessage; ref?: string; phone?: string }[] = [];
  /** Set to make the next send throw. */
  failNext: Error | null = null;

  async send(userId: string, message: WhatsAppMessage, ref?: string, phone?: string) {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    this.sent.push({ userId, message, ref, phone });
  }
}

export class FakeCaller implements VoiceCaller {
  calls: { toNumber: string; dynamicVariables: Record<string, string>; conversationId: string }[] = [];
  failNext: Error | null = null;
  private n = 1;
  async startCall(input: { toNumber: string; dynamicVariables: Record<string, string> }) {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    const conversationId = `fake-conv-${this.n++}`;
    this.calls.push({ ...input, conversationId });
    return { conversationId };
  }
}

export class FakeTts implements TextToSpeech {
  texts: string[] = [];
  async synthesize(text: string) {
    this.texts.push(text);
    return { audio: new TextEncoder().encode(`AUDIO:${text}`), mimeType: 'audio/mpeg', filename: 'reminder.mp3' };
  }
}

/** A token maps to a user. Only for tests and dev mode. */
export class FakeAuth implements AuthVerifier {
  constructor(private users: Record<string, { userId: string; email: string; provider?: 'email' | 'google' }>) {}
  async verify(token: string) {
    const u = Object.hasOwn(this.users, token) ? this.users[token]! : null;
    return u ? { userId: u.userId, email: u.email, provider: u.provider ?? 'email' } : null;
  }
}

/** Records the logins that were deleted. Only for tests and dev mode. */
export class FakeAuthAdmin implements AuthAdmin {
  deleted: string[] = [];
  failNext = false;
  async deleteUser(userId: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('fake deleteUser failed');
    }
    this.deleted.push(userId);
  }
}

export const silentLog: Logger = { info() {}, warn() {}, error() {} };

export const consoleLog: Logger = {
  info: (m, d) => console.log(JSON.stringify({ level: 'info', msg: m, ...d })),
  warn: (m, d) => console.warn(JSON.stringify({ level: 'warn', msg: m, ...d })),
  error: (m, d) => console.error(JSON.stringify({ level: 'error', msg: m, ...d })),
};

export function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  return {
    devMode: true,
    publicBaseUrl: 'http://localhost:3000',
    adminEmail: 'admin@example.com',
    newAccountPlan: 'free',
    telegramBotUsername: 'pillena_bot',
    telegramWebhookSecret: 'tg-secret',
    elevenLabsWebhookSecret: 'el-secret',
    callFromNumber: null,
    defaultTimezone: 'Asia/Dubai',
    supabaseUrl: '',
    supabaseAnonKey: '',
    ...over,
  };
}
