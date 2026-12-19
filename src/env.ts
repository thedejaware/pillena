/** Reads settings from environment variables (Railway variables or .env). */
import { DateTime } from 'luxon';
import type { AppConfig } from './types.js';

export interface Secrets {
  telegramBotToken: string;
  supabaseServiceKey: string;
  elevenLabsApiKey: string;
  elevenLabsAgentId: string;
  elevenLabsPhoneNumberId: string;
  elevenLabsVoiceId: string;
}

type Env = Record<string, string | undefined>;

const REQUIRED = [
  'PUBLIC_BASE_URL',
  'ADMIN_EMAIL',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_BOT_USERNAME',
  'TELEGRAM_WEBHOOK_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_KEY',
  'SUPABASE_ANON_KEY',
  'ELEVENLABS_API_KEY',
  'ELEVENLABS_AGENT_ID',
  'ELEVENLABS_PHONE_NUMBER_ID',
  'ELEVENLABS_VOICE_ID',
  'ELEVENLABS_WEBHOOK_SECRET',
] as const;

function common(env: Env) {
  const minutesRaw = env.CALL_MINUTES_PER_MONTH?.trim() || '15';
  const callMinutesPerMonth = Number(minutesRaw);
  if (!Number.isFinite(callMinutesPerMonth) || callMinutesPerMonth < 0) {
    throw new Error(`CALL_MINUTES_PER_MONTH must be a number, got "${minutesRaw}"`);
  }
  const defaultTimezone = env.DEFAULT_TIMEZONE?.trim() || 'Asia/Dubai';
  if (!DateTime.now().setZone(defaultTimezone).isValid) {
    throw new Error(`DEFAULT_TIMEZONE is not a valid timezone: "${defaultTimezone}"`);
  }
  const callFromNumber = env.CALL_FROM_NUMBER?.trim() || null;
  if (callFromNumber && !/^\+?[0-9][0-9 ()-]{5,24}$/.test(callFromNumber)) {
    throw new Error('CALL_FROM_NUMBER must be a phone number, e.g. +1 555 010 0000.');
  }
  return { callMinutesPerMonth, defaultTimezone, callFromNumber };
}

/**
 * Production: every variable in REQUIRED must be set (the error lists the missing names, never values).
 * Dev mode (DEV_MODE=1, never with NODE_ENV=production): no accounts needed; fakes are used.
 */
export function loadEnv(env: Env): { config: AppConfig; secrets: Secrets | null } {
  const devMode = env.DEV_MODE === '1' || env.DEV_MODE === 'true';
  if (devMode && env.NODE_ENV === 'production') {
    throw new Error('DEV_MODE must not be on in production (NODE_ENV=production).');
  }
  const base = common(env);

  if (devMode) {
    const port = env.PORT || '3000';
    return {
      config: {
        devMode: true,
        publicBaseUrl: (env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
        adminEmail: (env.ADMIN_EMAIL || 'dev@localhost').toLowerCase(),
        telegramBotUsername: env.TELEGRAM_BOT_USERNAME || 'pillena_bot',
        telegramWebhookSecret: env.TELEGRAM_WEBHOOK_SECRET || 'dev-telegram-secret',
        elevenLabsWebhookSecret: env.ELEVENLABS_WEBHOOK_SECRET || 'dev-elevenlabs-secret',
        supabaseUrl: '',
        supabaseAnonKey: '',
        ...base,
      },
      secrets: null,
    };
  }

  const missing = REQUIRED.filter((k) => !env[k]?.trim());
  if (missing.length > 0) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  const get = (k: (typeof REQUIRED)[number]) => env[k]!.trim();

  if (get('TELEGRAM_WEBHOOK_SECRET').length < 16 || !/^[A-Za-z0-9_-]+$/.test(get('TELEGRAM_WEBHOOK_SECRET'))) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET must be at least 16 characters of A-Z, a-z, 0-9, _ or -.');
  }

  return {
    config: {
      devMode: false,
      publicBaseUrl: get('PUBLIC_BASE_URL').replace(/\/+$/, ''),
      adminEmail: get('ADMIN_EMAIL').toLowerCase(),
      telegramBotUsername: get('TELEGRAM_BOT_USERNAME').replace(/^@/, ''),
      telegramWebhookSecret: get('TELEGRAM_WEBHOOK_SECRET'),
      elevenLabsWebhookSecret: get('ELEVENLABS_WEBHOOK_SECRET'),
      supabaseUrl: get('SUPABASE_URL'),
      supabaseAnonKey: get('SUPABASE_ANON_KEY'),
      ...base,
    },
    secrets: {
      telegramBotToken: get('TELEGRAM_BOT_TOKEN'),
      supabaseServiceKey: get('SUPABASE_SERVICE_KEY'),
      elevenLabsApiKey: get('ELEVENLABS_API_KEY'),
      elevenLabsAgentId: get('ELEVENLABS_AGENT_ID'),
      elevenLabsPhoneNumberId: get('ELEVENLABS_PHONE_NUMBER_ID'),
      elevenLabsVoiceId: get('ELEVENLABS_VOICE_ID'),
    },
  };
}
