/** ElevenLabs post-call webhook: did the person say they took the medicine? */
import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { confirmDoses } from '../confirm.js';
import { safeEqual } from '../telegram/webhook.js';
import type { Deps } from '../types.js';

const TOLERANCE_SECONDS = 30 * 60;

/** Header format: `t=<unix>,v0=<hex HMAC-SHA256 of "<t>.<raw body>">` (same check as the official SDK). */
export function verifySignature(rawBody: string, header: string | undefined, secret: string, nowMs: number): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim());
  const t = parts.find((p) => p.startsWith('t='))?.slice(2);
  const sig = parts.find((p) => p.startsWith('v0='));
  if (!t || !sig || !/^\d+$/.test(t)) return false;
  if (Number(t) * 1000 < nowMs - TOLERANCE_SECONDS * 1000) return false;
  const expected = `v0=${createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
  return safeEqual(sig, expected);
}

interface CollectedItem {
  value?: unknown;
  data_collection_id?: string;
  name?: string;
  json_schema?: { name?: string };
}

interface ElevenEvent {
  type?: string;
  data?: {
    conversation_id?: string;
    metadata?: { call_duration_secs?: number };
    analysis?: { data_collection_results?: Record<string, CollectedItem | undefined> };
  };
}

const ANSWER_FIELD = 'medicine_taken';

/**
 * Finds the agent's `medicine_taken` answer. ElevenLabs may key results by the field name or by an
 * internal id (`aitem_...`), so we also match by the item's own name. If nothing is named and there is
 * exactly one result, it is ours (the agent has one field). Unknown shapes are logged by key only.
 */
function findAnswerValue(results: Record<string, CollectedItem | undefined> | undefined, log: Deps['log']): unknown {
  if (!results) return undefined;
  if (results[ANSWER_FIELD]) return results[ANSWER_FIELD]!.value;
  const entries = Object.entries(results).filter((e): e is [string, CollectedItem] => !!e[1] && typeof e[1] === 'object');
  const named = entries.find(([, item]) => [item.data_collection_id, item.name, item.json_schema?.name].includes(ANSWER_FIELD));
  if (named) return named[1].value;
  const keys = entries.map(([k]) => k);
  if (entries.length === 1) {
    log.warn('elevenlabs answer field found by position only', { keys });
    return entries[0]![1].value;
  }
  if (entries.length > 1) log.warn('elevenlabs answer field not found', { keys });
  return undefined;
}

function answer(value: unknown): 'yes' | 'no' | 'unclear' {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'yes' || v === 'true') return 'yes';
    if (v === 'no' || v === 'false') return 'no';
  }
  return 'unclear';
}

export function elevenLabsRoutes(deps: Deps): Hono {
  const app = new Hono();

  app.post('/elevenlabs/webhook', async (c) => {
    const raw = await c.req.text();
    if (!verifySignature(raw, c.req.header('elevenlabs-signature'), deps.config.elevenLabsWebhookSecret, deps.now().getTime())) {
      return c.json({ ok: false }, 401);
    }
    try {
      await handle(JSON.parse(raw) as ElevenEvent, deps);
    } catch (e) {
      deps.log.error('elevenlabs webhook failed', { error: e instanceof Error ? e.message : String(e) });
    }
    return c.json({ ok: true });
  });

  return app;
}

async function handle(event: ElevenEvent, deps: Deps): Promise<void> {
  const { repo, log } = deps;
  const type = event.type ?? '';
  if (type === 'post_call_audio') return; // we never store audio
  const conversationId = event.data?.conversation_id;
  if (!conversationId) return;

  const reminder = await repo.findReminderByConversationId(conversationId);
  if (!reminder) {
    log.warn('elevenlabs webhook for unknown conversation', { conversationId });
    return;
  }

  if (type === 'post_call_transcription') {
    // Only the call length and the yes/no answer are used. The transcript is never read or stored.
    const seconds = event.data?.metadata?.call_duration_secs;
    if (typeof seconds === 'number') await repo.updateReminder(reminder.id, { callSeconds: seconds });
    const result = answer(findAnswerValue(event.data?.analysis?.data_collection_results, log));
    if (result === 'yes') await confirmDoses(reminder.doseIds, 'call', deps);
    for (const doseId of reminder.doseIds) {
      await repo.addEvent({ accountId: reminder.accountId, doseId, type: 'call_webhook', payload: { result, seconds: seconds ?? null } });
    }
    return;
  }

  if (type.includes('failure')) {
    for (const doseId of reminder.doseIds) {
      await repo.addEvent({ accountId: reminder.accountId, doseId, type: 'call_failed', payload: { type } });
    }
  }
}
