/** ElevenLabs: outbound AI phone call (Agents + Twilio) and text-to-speech. Never leaks the API key. */
import type { TextToSpeech, VoiceCaller } from '../types.js';

type FetchFn = typeof fetch;
const BASE = 'https://api.elevenlabs.io';

async function send(fetchFn: FetchFn, what: string, url: string, apiKey: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(`ElevenLabs ${what} request failed (network error)`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = JSON.stringify(((await res.json()) as { detail?: unknown }).detail ?? '').slice(0, 300);
    } catch {
      // body not JSON, ignore
    }
    throw new Error(`ElevenLabs ${what} failed: HTTP ${res.status} ${detail}`.trim());
  }
  return res;
}

export class ElevenLabsCaller implements VoiceCaller {
  private fetchFn: FetchFn;
  constructor(private opts: { apiKey: string; agentId: string; phoneNumberId: string; fetch?: FetchFn }) {
    this.fetchFn = opts.fetch ?? globalThis.fetch;
  }

  async startCall(input: { toNumber: string; dynamicVariables: Record<string, string> }): Promise<{ conversationId: string }> {
    const res = await send(this.fetchFn, 'outbound call', `${BASE}/v1/convai/twilio/outbound-call`, this.opts.apiKey, {
      agent_id: this.opts.agentId,
      agent_phone_number_id: this.opts.phoneNumberId,
      to_number: input.toNumber,
      conversation_initiation_client_data: { dynamic_variables: input.dynamicVariables },
    });
    const data = (await res.json()) as { success?: boolean; message?: string; conversation_id?: string | null };
    if (!data.success || !data.conversation_id) {
      throw new Error(`ElevenLabs outbound call not started: ${data.message ?? 'no conversation id'}`);
    }
    return { conversationId: data.conversation_id };
  }
}

export class ElevenLabsTts implements TextToSpeech {
  private fetchFn: FetchFn;
  constructor(private opts: { apiKey: string; voiceId: string; modelId?: string; fetch?: FetchFn }) {
    this.fetchFn = opts.fetch ?? globalThis.fetch;
  }

  async synthesize(text: string) {
    const url = `${BASE}/v1/text-to-speech/${encodeURIComponent(this.opts.voiceId)}?output_format=mp3_44100_64`;
    const res = await send(this.fetchFn, 'text-to-speech', url, this.opts.apiKey, {
      text,
      model_id: this.opts.modelId ?? 'eleven_multilingual_v2',
    });
    return { audio: new Uint8Array(await res.arrayBuffer()), mimeType: 'audio/mpeg', filename: 'pillena.mp3' };
  }
}
