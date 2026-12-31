import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { elevenLabsRoutes, verifySignature } from '../src/elevenlabs/webhook.js';
import { MemoryRepo } from '../src/repo/memory.js';
import { FakeAuth, FakeAuthAdmin,FakeCaller, FakeTelegram, FakeTts, seedAccount, testConfig } from '../src/fakes.js';
import { DEFAULT_LADDER } from '../src/domain/ladder.js';
import type { Deps, Dose, Reminder } from '../src/types.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const SECRET = 'el-secret';
const nowSec = Math.floor(NOW.getTime() / 1000);

let repo: MemoryRepo;
let deps: Deps;
let app: ReturnType<typeof elevenLabsRoutes>;
let dose: Dose;
let reminder: Reminder;
const warnings: string[] = [];
const logged: string[] = [];

function sign(body: string, t = nowSec, secret = SECRET) {
  return `t=${t},v0=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}
function post(payload: unknown, header?: string | null) {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const sig = header === undefined ? sign(body) : header;
  if (sig !== null) headers['elevenlabs-signature'] = sig;
  return app.request('/elevenlabs/webhook', { method: 'POST', headers, body });
}
const transcription = (value: unknown, secs = 22, convo = 'conv_1') => ({
  type: 'post_call_transcription',
  event_timestamp: nowSec,
  data: {
    conversation_id: convo,
    transcript: [{ role: 'user', message: 'PRIVATE WORDS' }],
    metadata: { call_duration_secs: secs },
    analysis: { data_collection_results: { medicine_taken: { value } } },
  },
});

beforeEach(async () => {
  warnings.length = 0;
  logged.length = 0;
  repo = new MemoryRepo();
  deps = {
    repo,
    telegram: new FakeTelegram(),
    caller: new FakeCaller(),
    tts: new FakeTts(),
    auth: new FakeAuth({}),
    authAdmin: new FakeAuthAdmin(),
    config: testConfig({ elevenLabsWebhookSecret: SECRET }),
    log: {
      info: (m) => logged.push(m),
      warn: (m, d) => {
        warnings.push(m);
        logged.push(JSON.stringify(d ?? {}));
      },
      error: (m) => logged.push(m),
    },
    now: () => NOW,
  };
  app = elevenLabsRoutes(deps);
  const acct = (await seedAccount(repo)).repo;
  const person = await acct.createPerson({ name: 'Ayla', phone: '+971500000000' });
  const med = await acct.createMedicine({ personId: person.id, nickname: 'pill' });
  const sched = await acct.createSchedule({ medicineId: med.id, schedule: { kind: 'fixed', times: ['12:00'] }, ladder: DEFAULT_LADDER });
  await repo.insertDoses([{ accountId: person.accountId, scheduleId: sched.id, medicineId: med.id, personId: person.id, dueAt: new Date('2026-12-04T08:00:00Z') }]);
  dose = (await repo.listDosesBetween(new Date('2026-12-04T00:00:00Z'), new Date('2026-12-05T00:00:00Z')))[0]!;
  reminder = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds: [dose.id], channel: 'call', conversationId: 'conv_1' });
});

describe('verifySignature', () => {
  const body = '{"a":1}';
  it('accepts a good signature', () => {
    expect(verifySignature(body, sign(body), SECRET, NOW.getTime())).toBe(true);
  });
  it('rejects wrong secret, tampered body, missing parts, old timestamp', () => {
    expect(verifySignature(body, sign(body, nowSec, 'other'), SECRET, NOW.getTime())).toBe(false);
    expect(verifySignature('{"a":2}', sign(body), SECRET, NOW.getTime())).toBe(false);
    expect(verifySignature(body, undefined, SECRET, NOW.getTime())).toBe(false);
    expect(verifySignature(body, 'garbage', SECRET, NOW.getTime())).toBe(false);
    expect(verifySignature(body, sign(body, nowSec - 31 * 60), SECRET, NOW.getTime())).toBe(false);
    expect(verifySignature(body, sign(body, nowSec - 29 * 60), SECRET, NOW.getTime())).toBe(true);
  });
  it('rejects when no secret is configured', () => {
    expect(verifySignature(body, sign(body, nowSec, ''), '', NOW.getTime())).toBe(false);
  });
});

describe('POST /elevenlabs/webhook', () => {
  it('401 on bad or missing signature, nothing changes', async () => {
    expect((await post(transcription('yes'), 'v0=bad')).status).toBe(401);
    expect((await post(transcription('yes'), null)).status).toBe(401);
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
  });

  it('"yes" confirms the doses via call, saves seconds, logs an event', async () => {
    const res = await post(transcription('Yes', 41));
    expect(res.status).toBe(200);
    const d = (await repo.getDoses([dose.id]))[0]!;
    expect(d.status).toBe('taken');
    expect(d.confirmedVia).toBe('call');
    expect((await repo.getReminder(reminder.id))!.callSeconds).toBe(41);
    const ev = (await repo.listEvents(dose.id)).find((e) => e.type === 'call_webhook')!;
    expect(ev.payload).toEqual({ result: 'yes', seconds: 41 });
  });

  it('boolean true also counts as yes', async () => {
    await post(transcription(true));
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('taken');
  });

  it('"no" and "unclear" keep the dose pending but record seconds', async () => {
    await post(transcription('no', 10));
    await post(transcription('unclear', 12));
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
    const events = (await repo.listEvents(dose.id)).filter((e) => e.type === 'call_webhook');
    expect(events.map((e) => (e.payload as { result: string }).result)).toEqual(['no', 'unclear']);
    expect((await repo.getReminder(reminder.id))!.callSeconds).toBe(12);
  });

  it.each(['yes', 'no'])('a medicine deleted during the call: "%s" still counts for the other one', async (said) => {
    const acct = repo.forAccount(dose.accountId);
    const med = await acct.createMedicine({ personId: dose.personId, nickname: 'other' });
    const sched = await acct.createSchedule({ medicineId: med.id, schedule: { kind: 'fixed', times: ['12:00'] }, ladder: DEFAULT_LADDER });
    await repo.insertDoses([{ accountId: dose.accountId, scheduleId: sched.id, medicineId: med.id, personId: dose.personId, dueAt: dose.dueAt }]);
    const other = [...repo.doses.values()].find((d) => d.medicineId === med.id)!;
    await repo.createReminder({ accountId: dose.accountId, personId: dose.personId, doseIds: [dose.id, other.id], channel: 'call', conversationId: 'conv_2' });
    await acct.deleteMedicine(dose.medicineId);
    await post(transcription(said, 20, 'conv_2'));
    expect((await repo.getDoses([other.id]))[0]!.status).toBe(said === 'yes' ? 'taken' : 'pending');
    expect((await repo.listEvents(other.id)).map((e) => e.payload)).toEqual([{ result: said, seconds: 20 }]);
    expect(await repo.listEvents(dose.id)).toEqual([]);
  });

  it('missing data_collection result counts as unclear', async () => {
    await post({ type: 'post_call_transcription', data: { conversation_id: 'conv_1', metadata: { call_duration_secs: 5 }, analysis: {} } });
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
  });

  describe('finding the answer when ElevenLabs keys it by an internal id', () => {
    const withResults = (results: Record<string, unknown>) => ({
      type: 'post_call_transcription',
      data: { conversation_id: 'conv_1', metadata: { call_duration_secs: 9 }, analysis: { data_collection_results: results } },
    });
    const status = async () => (await repo.getDoses([dose.id]))[0]!.status;

    it('matches data_collection_id', async () => {
      await post(withResults({ aitem_1: { data_collection_id: 'medicine_taken', value: 'yes' } }));
      expect(await status()).toBe('taken');
    });

    it('matches name, and ignores other named fields', async () => {
      await post(withResults({ other: { name: 'mood', value: 'no' }, aitem_1: { name: 'medicine_taken', value: 'yes' } }));
      expect(await status()).toBe('taken');
    });

    it('matches json_schema.name', async () => {
      await post(withResults({ aitem_2: { json_schema: { name: 'medicine_taken' }, value: 'yes' } }));
      expect(await status()).toBe('taken');
    });

    it('uses the only result when nothing is named, and warns with its key', async () => {
      await post(withResults({ aitem_1801: { value: 'yes' } }));
      expect(await status()).toBe('taken');
      expect(logged.join(' ')).toContain('aitem_1801');
    });

    it('several unnamed results: unclear, and warns with the keys', async () => {
      await post(withResults({ aitem_a: { value: 'yes' }, aitem_b: { value: 'no' } }));
      expect(await status()).toBe('pending');
      expect(logged.join(' ')).toContain('aitem_a');
    });
  });

  it('retry of the same webhook is harmless', async () => {
    await post(transcription('yes'));
    const res = await post(transcription('yes'));
    expect(res.status).toBe(200);
    expect((await repo.getDoses([dose.id]))[0]!.confirmedVia).toBe('call');
  });

  it('call_initiation_failure logs call_failed', async () => {
    await post({ type: 'call_initiation_failure', data: { conversation_id: 'conv_1', failure_reason: 'no-answer' } });
    const ev = (await repo.listEvents(dose.id)).find((e) => e.type === 'call_failed');
    expect(ev).toBeDefined();
    expect((await repo.getDoses([dose.id]))[0]!.status).toBe('pending');
  });

  it('unknown conversation: warn and 200', async () => {
    const res = await post(transcription('yes', 5, 'nope'));
    expect(res.status).toBe(200);
    expect(warnings).toContain('elevenlabs webhook for unknown conversation');
  });

  it('ignores audio webhooks and never logs transcript text', async () => {
    expect((await post({ type: 'post_call_audio', data: { conversation_id: 'conv_1', full_audio: 'AAAA' } })).status).toBe(200);
    await post(transcription('yes'));
    expect(logged.join(' ')).not.toContain('PRIVATE WORDS');
  });

  it('bad JSON with a valid signature still gives 200', async () => {
    const raw = 'not json';
    const res = await app.request('/elevenlabs/webhook', { method: 'POST', headers: { 'elevenlabs-signature': sign(raw) }, body: raw });
    expect(res.status).toBe(200);
  });
});
