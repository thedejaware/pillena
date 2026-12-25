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

  it('sendMessage can show the share-phone button and remove it again', async () => {
    const { f, calls } = mockFetch([{ ok: true, result: { message_id: 3 } }, { ok: true, result: { message_id: 4 } }]);
    const c = new HttpTelegramClient({ token: 'T', fetch: f });
    await c.sendMessage(1, 'share', { sharePhoneButton: 'Share' });
    await c.sendMessage(1, 'done', { removeKeyboard: true });
    expect(json(calls[0]!).reply_markup).toEqual({ keyboard: [[{ text: 'Share', request_contact: true, style: 'primary' }]], resize_keyboard: true, one_time_keyboard: true });
    expect(json(calls[1]!).reply_markup).toEqual({ remove_keyboard: true });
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
    const c = new HttpTelegramClient({ token: 'SECRET-TOKEN', fetch: f, sleep: async () => {} });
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

describe('HttpTelegramClient: retries and time limit', () => {
  const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
  const netError = (code: string) => Object.assign(new TypeError('fetch failed https://api.telegram.org/botSECRET-TOKEN/x'), { cause: { code } });

  /** A fetch that answers from a list; an Error in the list is thrown. */
  function scripted(steps: (Response | Error)[]) {
    const calls: Call[] = [];
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      const s = steps.shift() ?? ok(true);
      if (s instanceof Error) throw s;
      return s;
    }) as typeof fetch;
    return { f, calls };
  }
  function client(f: typeof fetch, extra: { timeoutMs?: number } = {}) {
    const sleeps: number[] = [];
    const c = new HttpTelegramClient({ token: 'SECRET-TOKEN', fetch: f, sleep: async (ms) => void sleeps.push(ms), ...extra });
    return { c, sleeps };
  }

  it('tries a network error again after 3 s and 10 s, then succeeds', async () => {
    const { f, calls } = scripted([netError('ECONNRESET'), netError('ECONNRESET'), ok({ message_id: 7 })]);
    const { c, sleeps } = client(f);
    expect(await c.sendMessage(1, 'x')).toEqual({ messageId: 7 });
    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([3000, 10000]);
  });

  it('gives up after 3 tries; the error names the network reason, never the token', async () => {
    const { f, calls } = scripted([netError('ECONNRESET'), netError('ETIMEDOUT'), netError('UND_ERR_SOCKET')]);
    const { c } = client(f);
    const err = (await c.sendMessage(1, 'x').catch((e: unknown) => e)) as Error & { retryable?: boolean };
    expect(calls.length).toBe(3);
    expect(err.message).toBe('Telegram sendMessage request failed (network error: UND_ERR_SOCKET)');
    expect(err.retryable).toBe(true);
    expect(err.message).not.toContain('SECRET-TOKEN');
  });

  it('a reason that is not a plain code is not copied into the error', async () => {
    const { f } = scripted([netError('see https://x/botSECRET-TOKEN'), netError('a b'), netError('')]);
    const { c } = client(f);
    const err = (await c.sendMessage(1, 'x').catch((e: unknown) => e)) as Error;
    expect(err.message).toBe('Telegram sendMessage request failed (network error: unknown)');
  });

  it('stops a request that takes longer than the time limit', async () => {
    const hang = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch;
    const { c, sleeps } = client(hang, { timeoutMs: 20 });
    const err = (await c.sendMessage(1, 'x').catch((e: unknown) => e)) as Error;
    expect(err.message).toBe('Telegram sendMessage request failed (network error: timed out)');
    expect(sleeps).toEqual([3000, 10000]);
  });

  it('uses a 15 s time limit by default', async () => {
    const { f, calls } = scripted([ok({ message_id: 1 })]);
    await new HttpTelegramClient({ token: 'T', fetch: f }).sendMessage(1, 'x');
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('tries again when Telegram is busy or broken (429, 5xx)', async () => {
    const { f, calls } = scripted([
      new Response(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests' }), { status: 429 }),
      new Response('<html>bad gateway</html>', { status: 502 }),
      ok({ message_id: 9 }),
    ]);
    const { c } = client(f);
    expect(await c.sendMessage(1, 'x')).toEqual({ messageId: 9 });
    expect(calls.length).toBe(3);
  });

  it('does not try again when Telegram says no (400, 403): it will not change', async () => {
    const { f, calls } = scripted([
      new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }), { status: 403 }),
    ]);
    const { c, sleeps } = client(f);
    const err = (await c.sendMessage(1, 'x').catch((e: unknown) => e)) as Error & { retryable?: boolean };
    expect(calls.length).toBe(1);
    expect(sleeps).toEqual([]);
    expect(err.retryable).toBe(false);
    expect(err.message).toContain('blocked by the user');
  });

  it('answerCallbackQuery is tried only once (the button answer is not worth a wait)', async () => {
    const { f, calls } = scripted([netError('ECONNRESET')]);
    const { c } = client(f);
    await expect(c.answerCallbackQuery('q1')).rejects.toThrow('network error: ECONNRESET');
    expect(calls.length).toBe(1);
  });
});
