import { describe, expect, it } from 'vitest';
import { ElevenLabsCaller, ElevenLabsTts } from '../src/elevenlabs/client.js';

function mockFetch(status: number, body: BodyInit, headers: Record<string, string> = { 'content-type': 'application/json' }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body, { status, headers });
  }) as typeof fetch;
  return { f, calls };
}

describe('ElevenLabsCaller', () => {
  const input = { toNumber: '+971500000000', dynamicVariables: { person_name: 'Ayla', medicines: 'pill', due_time: '12:00' } };

  it('posts the outbound call and returns the conversation id', async () => {
    const { f, calls } = mockFetch(200, JSON.stringify({ success: true, message: 'ok', conversation_id: 'conv_1', callSid: 'CA1' }));
    const c = new ElevenLabsCaller({ apiKey: 'KEY', agentId: 'agent_1', phoneNumberId: 'phnum_1', fetch: f });
    expect(await c.startCall(input)).toEqual({ conversationId: 'conv_1' });
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/convai/twilio/outbound-call');
    expect((calls[0]!.init.headers as Record<string, string>)['xi-api-key']).toBe('KEY');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      agent_id: 'agent_1',
      agent_phone_number_id: 'phnum_1',
      to_number: '+971500000000',
      conversation_initiation_client_data: { dynamic_variables: input.dynamicVariables },
    });
  });

  it('throws on HTTP error without leaking the key', async () => {
    const { f } = mockFetch(422, JSON.stringify({ detail: 'bad number' }));
    const c = new ElevenLabsCaller({ apiKey: 'SECRET-KEY', agentId: 'a', phoneNumberId: 'p', fetch: f });
    const err = (await c.startCall(input).catch((e: Error) => e)) as Error;
    expect(err.message).toContain('422');
    expect(err.message).not.toContain('SECRET-KEY');
  });

  it('throws when success is false or the id is missing', async () => {
    const a = mockFetch(200, JSON.stringify({ success: false, message: 'no capacity', conversation_id: null }));
    const c1 = new ElevenLabsCaller({ apiKey: 'K', agentId: 'a', phoneNumberId: 'p', fetch: a.f });
    await expect(c1.startCall(input)).rejects.toThrow('no capacity');
    const b = mockFetch(200, JSON.stringify({ success: true, message: 'ok', conversation_id: null }));
    const c2 = new ElevenLabsCaller({ apiKey: 'K', agentId: 'a', phoneNumberId: 'p', fetch: b.f });
    await expect(c2.startCall(input)).rejects.toThrow();
  });

  it('hides the key when fetch fails', async () => {
    const f = (async () => {
      throw new Error('network SECRET-KEY');
    }) as typeof fetch;
    const c = new ElevenLabsCaller({ apiKey: 'SECRET-KEY', agentId: 'a', phoneNumberId: 'p', fetch: f });
    const err = (await c.startCall(input).catch((e: Error) => e)) as Error;
    expect(err.message).not.toContain('SECRET-KEY');
  });
});

describe('ElevenLabsTts', () => {
  it('posts text and returns mp3 bytes', async () => {
    const { f, calls } = mockFetch(200, new Uint8Array([9, 8, 7]), { 'content-type': 'audio/mpeg' });
    const t = new ElevenLabsTts({ apiKey: 'KEY', voiceId: 'voice_1', fetch: f });
    const r = await t.synthesize('Hello');
    expect([...r.audio]).toEqual([9, 8, 7]);
    expect(r.mimeType).toBe('audio/mpeg');
    expect(r.filename).toBe('pillena.mp3');
    expect(calls[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice_1?output_format=mp3_44100_64');
    expect((calls[0]!.init.headers as Record<string, string>)['xi-api-key']).toBe('KEY');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ text: 'Hello', model_id: 'eleven_multilingual_v2' });
  });

  it('uses a custom model id and encodes the voice id', async () => {
    const { f, calls } = mockFetch(200, new Uint8Array([1]));
    const t = new ElevenLabsTts({ apiKey: 'K', voiceId: 'a/b', modelId: 'eleven_flash_v2_5', fetch: f });
    await t.synthesize('x');
    expect(calls[0]!.url).toContain('/v1/text-to-speech/a%2Fb?');
    expect(JSON.parse(String(calls[0]!.init.body)).model_id).toBe('eleven_flash_v2_5');
  });

  it('throws on HTTP error', async () => {
    const { f } = mockFetch(401, JSON.stringify({ detail: 'nope' }));
    const t = new ElevenLabsTts({ apiKey: 'SECRET-KEY', voiceId: 'v', fetch: f });
    const err = (await t.synthesize('x').catch((e: Error) => e)) as Error;
    expect(err.message).toContain('401');
    expect(err.message).not.toContain('SECRET-KEY');
  });
});
