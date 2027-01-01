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
import { SupabaseAuthAdmin, SupabaseAuthVerifier } from './http/auth.js';
import { HttpWhatsAppClient } from './whatsapp/client.js';
import { FakeAuth, FakeAuthAdmin, FakeCaller, FakeTelegram, FakeTts, FakeWhatsApp, consoleLog } from './fakes.js';
import { DEV_USERS, seedDemo } from './dev-seed.js';
import type { Deps } from './types.js';

async function main() {
  const { config, secrets, warnings } = loadEnv(process.env);
  const log = consoleLog;
  for (const w of warnings) log.warn(w);
  let deps: Deps;

  if (config.devMode || !secrets) {
    const repo = new MemoryRepo();
    if (!repo.plans.has(config.newAccountPlan)) throw new Error(`NEW_ACCOUNT_PLAN "${config.newAccountPlan}" is not a plan`);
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
    const whatsapp = new FakeWhatsApp();
    const origWhatsApp = whatsapp.send.bind(whatsapp);
    whatsapp.send = async (userId, message, ref, phone) => {
      log.info('[dev] WhatsApp message', { userId, ref, ...message });
      return origWhatsApp(userId, message, ref, phone);
    };
    const origCall = caller.startCall.bind(caller);
    caller.startCall = async (input) => {
      log.info('[dev] Phone call', { to: input.toNumber, ...input.dynamicVariables });
      return origCall(input);
    };
    deps = { repo, telegram, whatsapp, caller, tts: new FakeTts(), auth: new FakeAuth(DEV_USERS(config.adminEmail)), authAdmin: new FakeAuthAdmin(), config, log, now: () => new Date() };
    log.warn('DEV MODE: fake Telegram, WhatsApp, calls and storage. Data is lost on restart.');
  } else {
    const supabase = createClient(config.supabaseUrl, secrets.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withTimeout(globalThis.fetch, DATABASE_TIMEOUT_MS) },
    });
    const plan = await supabase.from('plans').select('id').eq('id', config.newAccountPlan).maybeSingle();
    if (plan.error) throw new Error(`Could not check NEW_ACCOUNT_PLAN: ${plan.error.message}`);
    if (!plan.data) throw new Error(`NEW_ACCOUNT_PLAN "${config.newAccountPlan}" is not a plan`);
    const repo = new SupabaseRepo(supabase);
    if (config.whatsapp && (await repo.whatsappTablesMissing())) {
      log.error('WhatsApp stays off: run the migration supabase/migrations/20270101000000_whatsapp.sql first, then restart');
      config.whatsapp = null;
    }
    deps = {
      repo,
      telegram: new HttpTelegramClient({ token: secrets.telegramBotToken }),
      whatsapp:
        config.whatsapp && secrets.whatsappAccessToken
          ? new HttpWhatsAppClient({ accessToken: secrets.whatsappAccessToken, phoneNumberId: config.whatsapp.phoneNumberId })
          : null,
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
      authAdmin: new SupabaseAuthAdmin(supabase),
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
