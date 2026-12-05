import { describe, expect, it } from 'vitest';
import { HttpTelegramClient, registerWebhook, setWebhook } from '../src/telegram/client.js';

interface Call {
  url: string;
  init: RequestInit;
}
function mockFetch(responses: unknown[]) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const body = responses.shift() ?? { ok: true, result: true };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { f, calls };
}
const json = (c: Call) => JSON.parse(String(c.init.body));

describe('HttpTelegramClient', () => {
  it('sendVoice with file_id sends JSON, caption and buttons', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 7, voice: { file_id: 'F1' } } }]);
    const c = new HttpTelegramClient({ token: 'TOK', fetch: f });
    const r = await c.sendVoice(5, { fileId: 'abc' }, { caption: 'hi', buttons: [[{ text: 'Taken', callbackData: 'tk:1' }]] });
    expect(r).toEqual({ messageId: 7, fileId: 'F1' });
    expect(calls[0]!.url).toBe('https://api.telegram.org/botTOK/sendVoice');
    expect(json(calls[0]!)).toEqual({
      chat_id: 5,
      voice: 'abc',
      caption: 'hi',
      reply_markup: { inline_keyboard: [[{ text: 'Taken', callback_data: 'tk:1' }]] },
    });
  });

  it('sendVoice with audio sends multipart form data', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 8, voice: { file_id: 'F2' } } }]);
    const c = new HttpTelegramClient({ token: 'TOK', fetch: f });
    const r = await c.sendVoice(5, { audio: new Uint8Array([1, 2, 3]), filename: 'a.mp3', mimeType: 'audio/mpeg' }, { caption: 'cap' });
    expect(r.fileId).toBe('F2');
    const form = calls[0]!.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('chat_id')).toBe('5');
    expect(form.get('caption')).toBe('cap');
    const file = form.get('voice') as File;
    expect(file.name).toBe('a.mp3');
    expect(file.size).toBe(3);
    expect(form.get('reply_markup')).toBeNull();
  });

  it('sendVoice multipart carries buttons as a JSON string', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 8 } }]);
    const c = new HttpTelegramClient({ token: 'TOK', fetch: f });
    await c.sendVoice(5, { audio: new Uint8Array([1]), filename: 'a.mp3', mimeType: 'audio/mpeg' }, { buttons: [[{ text: 'T', callbackData: 'tk:2' }]] });
    const form = calls[0]!.init.body as FormData;
    expect(JSON.parse(String(form.get('reply_markup')))).toEqual({ inline_keyboard: [[{ text: 'T', callback_data: 'tk:2' }]] });
  });

  it('sendVoice returns null fileId when Telegram sends none', async () => {
    const { f } = mockFetch([{ ok: true, result: { message_id: 9 } }]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    expect((await c.sendVoice(1, { fileId: 'x' })).fileId).toBeNull();
  });

  it('sendMessage sends text', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 3 } }]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    expect(await c.sendMessage(1, 'yo')).toEqual({ messageId: 3 });
    expect(calls[0]!.url.endsWith('/sendMessage')).toBe(true);
    expect(json(calls[0]!)).toEqual({ chat_id: 1, text: 'yo' });
  });

  it('sendMessage and editMessage with html: true ask Telegram for HTML (bold names)', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 4 } }, { ok: true, result: true }]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    await c.sendMessage(1, 'take your <b>pill</b>', { html: true });
    await c.editMessage(1, 4, 'Taken: <b>pill</b>', false, true);
    expect(json(calls[0]!)).toEqual({ chat_id: 1, text: 'take your <b>pill</b>', parse_mode: 'HTML' });
    expect(json(calls[1]!)).toEqual({ chat_id: 1, message_id: 4, text: 'Taken: <b>pill</b>', parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } });
  });

  it('editMessage uses editMessageCaption for captions and clears buttons', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: true }, { ok: true, result: true }]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    await c.editMessage(1, 2, 'done', true);
    await c.editMessage(1, 2, 'done', false);
    expect(calls[0]!.url.endsWith('/editMessageCaption')).toBe(true);
    expect(json(calls[0]!)).toEqual({ chat_id: 1, message_id: 2, caption: 'done', reply_markup: { inline_keyboard: [] } });
    expect(calls[1]!.url.endsWith('/editMessageText')).toBe(true);
    expect(json(calls[1]!)).toEqual({ chat_id: 1, message_id: 2, text: 'done', reply_markup: { inline_keyboard: [] } });
  });

  it('answerCallbackQuery sends id and optional text', async () => {
    const { f, calls } = mockFetch([]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    await c.answerCallbackQuery('q1', 'ok');
    expect(json(calls[0]!)).toEqual({ callback_query_id: 'q1', text: 'ok' });
    await c.answerCallbackQuery('q2');
    expect(json(calls[1]!)).toEqual({ callback_query_id: 'q2' });
  });

  it('throws Telegram description on ok=false, without the token', async () => {
    const { f } = mockFetch([{ ok: false, description: 'Bad Request: chat not found' }]);
    const c = new HttpTelegramClient({ token: 'SECRET-TOKEN', fetch: f });
    const err = (await c.sendMessage(1, 'x').catch((e: Error) => e)) as Error;
    expect(err.message).toContain('chat not found');
    expect(err.message).not.toContain('SECRET-TOKEN');
  });

  it('hides the token when fetch itself fails', async () => {
    const f = (async () => {
      throw new Error('boom https://api.telegram.org/botSECRET-TOKEN/sendMessage');
    }) as typeof fetch;
    const c = new HttpTelegramClient({ token: 'SECRET-TOKEN', fetch: f });
    const err = (await c.sendMessage(1, 'x').catch((e: Error) => e)) as Error;
    expect(err.message).not.toContain('SECRET-TOKEN');
  });
});

describe('setWebhook', () => {
  it('sets url, secret and allowed updates', async () => {
    const { f, calls } = mockFetch([]);
    await setWebhook({ token: 'T', url: 'https://x.test/telegram/webhook', secret: 'S', fetch: f });
    expect(calls[0]!.url).toBe('https://api.telegram.org/botT/setWebhook');
    expect(json(calls[0]!)).toEqual({
      url: 'https://x.test/telegram/webhook',
      secret_token: 'S',
      allowed_updates: ['message', 'callback_query'],
    });
  });
});

describe('registerWebhook (on server start)', () => {
  const lines: string[] = [];
  const log = {
    info: (m: string, d?: unknown) => void lines.push(`${m} ${JSON.stringify(d ?? {})}`),
    warn: (m: string, d?: unknown) => void lines.push(`${m} ${JSON.stringify(d ?? {})}`),
    error: (m: string, d?: unknown) => void lines.push(`${m} ${JSON.stringify(d ?? {})}`),
  };

  it('builds the URL from the public base (trailing slash ok) and logs the URL, never the token or secret', async () => {
    lines.length = 0;
    const { f, calls } = mockFetch([]);
    const ok = await registerWebhook({ token: 'TOKEN123', publicBaseUrl: 'https://pillena.com/', secret: 'SECRET456', fetch: f, log });
    expect(ok).toBe(true);
    expect(json(calls[0]!).url).toBe('https://pillena.com/telegram/webhook');
    expect(json(calls[0]!).secret_token).toBe('SECRET456');
    expect(lines.join(' ')).toContain('https://pillena.com/telegram/webhook');
    expect(lines.join(' ')).not.toContain('TOKEN123');
    expect(lines.join(' ')).not.toContain('SECRET456');
  });

  it('a Telegram error is logged and does not throw (the server keeps running)', async () => {
    lines.length = 0;
    const { f } = mockFetch([{ ok: false, description: 'Unauthorized' }]);
    const ok = await registerWebhook({ token: 'TOKEN123', publicBaseUrl: 'https://pillena.com', secret: 'S', fetch: f, log });
    expect(ok).toBe(false);
    expect(lines.join(' ')).toContain('Unauthorized');
    expect(lines.join(' ')).not.toContain('TOKEN123');
  });
});
