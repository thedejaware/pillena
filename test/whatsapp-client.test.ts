import { describe, expect, it } from 'vitest';
import { TELEGRAM_RETRY_DELAYS_MS, TELEGRAM_TIMEOUT_MS } from '../src/telegram/client.js';
import { HttpWhatsAppClient, WHATSAPP_RETRY_DELAYS_MS, WHATSAPP_TIMEOUT_MS, WhatsAppError } from '../src/whatsapp/client.js';

const USER = 'AE.10000000000000000001';
const TOKEN = 'SECRET-TOKEN';

/** A fetch that answers from a list; an Error in the list is thrown. */
function scripted(steps: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const s = steps.shift() ?? ok();
    if (s instanceof Error) throw s;
    return s;
  }) as typeof fetch;
  return { f, calls };
}
const ok = () => new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.X' }] }), { status: 200 });
const refused = (code: number, status = 400, message = 'no') => new Response(JSON.stringify({ error: { code, message } }), { status });
const netError = (code: string) => Object.assign(new TypeError(`fetch failed ${TOKEN}`), { cause: { code } });

function client(steps: (Response | Error)[], extra: { timeoutMs?: number } = {}) {
  const { f, calls } = scripted(steps);
  const sleeps: number[] = [];
  const c = new HttpWhatsAppClient({ accessToken: TOKEN, phoneNumberId: '1000000001', fetch: f, sleep: async (ms) => void sleeps.push(ms), ...extra });
  return { c, calls, sleeps };
}
const body = (call: { init: RequestInit }) => JSON.parse(String(call.init.body));
const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as WhatsAppError);

describe('HttpWhatsAppClient: what it sends', () => {
  it('a normal text goes to the WhatsApp user id, never to a phone number; the token is only in the header', async () => {
    const { c, calls } = client([]);
    await c.send(USER, { kind: 'text', body: 'hi' });
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v27.0/1000000001/messages');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(body(calls[0]!)).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', recipient: USER, type: 'text', text: { body: 'hi' } });
  });

  it('buttons and the reference that comes back with a failed delivery', async () => {
    const { c, calls } = client([]);
    await c.send(USER, { kind: 'buttons', body: 'Did you?', buttons: [{ id: 'tk:1', title: 'Taken' }, { id: 'lt:1', title: 'Later' }] }, 'rm:1:1:n');
    expect(body(calls[0]!)).toMatchObject({
      type: 'interactive',
      biz_opaque_callback_data: 'rm:1:1:n',
      interactive: {
        type: 'button',
        body: { text: 'Did you?' },
        action: { buttons: [{ type: 'reply', reply: { id: 'tk:1', title: 'Taken' } }, { type: 'reply', reply: { id: 'lt:1', title: 'Later' } }] },
      },
    });
  });

  it('a template with its values and button ids', async () => {
    const { c, calls } = client([]);
    await c.send(USER, { kind: 'template', name: 'pillena_x', params: ['Mum', 'pill'], buttonIds: ['tk:1', 'lt:1'] });
    expect(body(calls[0]!)).toMatchObject({
      type: 'template',
      template: {
        name: 'pillena_x',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: 'Mum' }, { type: 'text', text: 'pill' }] },
          { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'tk:1' }] },
          { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'lt:1' }] },
        ],
      },
    });
  });

  it('a template without values has no components', async () => {
    const { c, calls } = client([]);
    await c.send(USER, { kind: 'template', name: 'pillena_x', params: [] });
    expect(body(calls[0]!).template).toEqual({ name: 'pillena_x', language: { code: 'en' } });
  });
});

describe('HttpWhatsAppClient: time limit and retries, the same as Telegram', () => {
  it('has the same limits', () => {
    expect(WHATSAPP_TIMEOUT_MS).toBe(TELEGRAM_TIMEOUT_MS);
    expect(WHATSAPP_RETRY_DELAYS_MS).toEqual(TELEGRAM_RETRY_DELAYS_MS);
  });

  it('tries a network error again after 3 s and 10 s, then succeeds', async () => {
    const { c, calls, sleeps } = client([netError('ECONNRESET'), netError('ECONNRESET'), ok()]);
    await c.send(USER, { kind: 'text', body: 'x' });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([3000, 10000]);
  });

  it('gives up after 3 tries and names the reason, never the token', async () => {
    const { c, calls } = client([netError('ECONNRESET'), netError('ETIMEDOUT'), netError('UND_ERR_SOCKET')]);
    const e = await failure(c.send(USER, { kind: 'text', body: 'x' }));
    expect(calls).toHaveLength(3);
    expect(e!.message).toBe('WhatsApp send failed (network error: UND_ERR_SOCKET)');
    expect(e!.retryable).toBe(true);
  });

  it('stops a request that takes too long', async () => {
    const hang = (async (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)))) as typeof fetch;
    const c = new HttpWhatsAppClient({ accessToken: TOKEN, phoneNumberId: '1', fetch: hang, timeoutMs: 20, sleep: async () => {} });
    expect((await failure(c.send(USER, { kind: 'text', body: 'x' })))!.message).toBe('WhatsApp send failed (network error: timed out)');
  });

  it('tries again when WhatsApp is busy: 429, 5xx, an unreadable answer, or a "try later" code with status 400', async () => {
    for (const busy of [refused(1, 429), refused(1, 500), new Response('<html>', { status: 502 }), refused(130429), refused(131016), refused(131056)]) {
      const { c, calls } = client([busy, ok()]);
      await c.send(USER, { kind: 'text', body: 'x' });
      expect(calls).toHaveLength(2);
    }
  });

  it('does not try again when the answer is no for good, and keeps the code', async () => {
    const { c, calls, sleeps } = client([refused(131047)]);
    const e = await failure(c.send(USER, { kind: 'text', body: 'x' }));
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
    expect(e).toBeInstanceOf(WhatsAppError);
    expect(e).toMatchObject({ retryable: false, code: 131047, message: 'WhatsApp send failed (code 131047)' });
  });

  it("never repeats Meta's own error text: it can hold the token or a phone number", async () => {
    const { c } = client([refused(190, 401, `Malformed access token ${TOKEN} for +971500000001`)]);
    const e = await failure(c.send(USER, { kind: 'text', body: 'x' }));
    expect(e!.message).toBe('WhatsApp send failed (code 190)');
  });
});
