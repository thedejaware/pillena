/** Starts Pillena: HTTP server + every-minute reminder timer. */
import { serve } from '@hono/node-server';
import { createClient } from '@supabase/supabase-js';
import { CALL_TIMEOUT_MS, DATABASE_TIMEOUT_MS, TTS_TIMEOUT_MS, withTimeout } from './net/timeoutFetch.js';
import { loadEnv } from './env.js';
import { buildApp } from './server.js';
import { regenerateSchedule } from './engine/generate.js';
import { startScheduler } from './engine/tick.js';
import { MemoryRepo } from './repo/memory.js';
import { SupabaseRepo } from './repo/supabase.js';
import { HttpTelegramClient, registerWebhook } from './telegram/client.js';
import { ElevenLabsCaller, ElevenLabsTts } from './elevenlabs/client.js';
import { SupabaseAuthVerifier } from './http/auth.js';
import { FakeAuth, FakeCaller, FakeTelegram, FakeTts, consoleLog } from './fakes.js';
import { seedDemo } from './dev-seed.js';
import type { Deps, Repo } from './types.js';

async function main() {
  const { config, secrets } = loadEnv(process.env);
  const log = consoleLog;
  let deps: Deps;

  if (config.devMode || !secrets) {
    const repo = new MemoryRepo();
    await seedDemo(repo, config.adminEmail);
    const telegram = new FakeTelegram();
    const caller = new FakeCaller();
    // Show in the terminal what would be sent.
    const origVoice = telegram.sendVoice.bind(telegram);
    telegram.sendVoice = async (chatId, voice, opts) => {
      log.info('[dev] Telegram voice note', { chatId, caption: opts?.caption });
      return origVoice(chatId, voice, opts);
    };
    const origMsg = telegram.sendMessage.bind(telegram);
    telegram.sendMessage = async (chatId, text, opts) => {
      log.info('[dev] Telegram message', { chatId, text });
      return origMsg(chatId, text, opts);
    };
    const origCall = caller.startCall.bind(caller);
    caller.startCall = async (input) => {
      log.info('[dev] Phone call', { to: input.toNumber, ...input.dynamicVariables });
      return origCall(input);
    };
    deps = { repo, telegram, caller, tts: new FakeTts(), auth: new FakeAuth(config.adminEmail), config, log, now: () => new Date() };
    log.warn('DEV MODE: fake Telegram, calls and storage. Data is lost on restart.');
  } else {
    const supabase = createClient(config.supabaseUrl, secrets.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withTimeout(globalThis.fetch, DATABASE_TIMEOUT_MS) },
    });
    deps = {
      // TEMPORARY (Task 1): Task 2 makes SupabaseRepo a real Repo, then this cast goes.
      repo: new SupabaseRepo(supabase) as unknown as Repo,
      telegram: new HttpTelegramClient({ token: secrets.telegramBotToken }),
      caller: new ElevenLabsCaller({
        apiKey: secrets.elevenLabsApiKey,
        agentId: secrets.elevenLabsAgentId,
        phoneNumberId: secrets.elevenLabsPhoneNumberId,
        fetch: withTimeout(globalThis.fetch, CALL_TIMEOUT_MS),
      }),
      tts: new ElevenLabsTts({
        apiKey: secrets.elevenLabsApiKey,
        voiceId: secrets.elevenLabsVoiceId,
        fetch: withTimeout(globalThis.fetch, TTS_TIMEOUT_MS),
      }),
      auth: SupabaseAuthVerifier.fromKeys(config.supabaseUrl, config.supabaseAnonKey),
      config,
      log,
      now: () => new Date(),
    };
  }

  const app = buildApp(deps, {
    onScheduleChanged: async (id) => {
      await regenerateSchedule(id, deps);
    },
  });
  const port = Number(process.env.PORT || 3000);
  const server = serve({ fetch: app.fetch, port }, () => log.info('Pillena started', { port, devMode: config.devMode }));
  const scheduler = startScheduler(deps);

  if (secrets && !config.devMode) {
    // Keep Telegram pointed at this server; safe to repeat on every deploy.
    void registerWebhook({
      token: secrets.telegramBotToken,
      publicBaseUrl: config.publicBaseUrl,
      secret: config.telegramWebhookSecret,
      log,
    });
  }

  const shutdown = () => {
    scheduler.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error(JSON.stringify({ level: 'error', msg: 'Pillena failed to start', error: String(e instanceof Error ? e.message : e) }));
  process.exit(1);
});
