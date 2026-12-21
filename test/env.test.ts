import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.js';

const full = {
  PUBLIC_BASE_URL: 'https://pillena.example.com/',
  ADMIN_EMAIL: 'Me@Example.com',
  TELEGRAM_BOT_TOKEN: '123:abc',
  TELEGRAM_BOT_USERNAME: 'pillena_bot',
  TELEGRAM_WEBHOOK_SECRET: 'tgsecret_1234567890',
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_KEY: 'service',
  SUPABASE_ANON_KEY: 'anon',
  ELEVENLABS_API_KEY: 'el',
  ELEVENLABS_AGENT_ID: 'agent',
  ELEVENLABS_PHONE_NUMBER_ID: 'phone',
  ELEVENLABS_VOICE_ID: 'voice',
  ELEVENLABS_WEBHOOK_SECRET: 'whsec',
};

describe('loadEnv: production', () => {
  it('reads every setting', () => {
    const { config, secrets } = loadEnv(full);
    expect(config.devMode).toBe(false);
    expect(config.publicBaseUrl).toBe('https://pillena.example.com'); // trailing slash removed
    expect(config.adminEmail).toBe('me@example.com');
    expect(config.defaultTimezone).toBe('Asia/Dubai');
    expect(secrets?.telegramBotToken).toBe('123:abc');
  });

  it('defaults: call minutes come from the plan, not the environment; QUIET_HOURS is no longer read', () => {
    const { config } = loadEnv(full);
    expect(config).not.toHaveProperty('callMinutesPerMonth');
    expect(config).not.toHaveProperty('quietHours');
    expect(() => loadEnv({ ...full, QUIET_HOURS: 'garbage' })).not.toThrow();
  });

  it('names every missing variable, never their values', () => {
    const { TELEGRAM_BOT_TOKEN: _a, ELEVENLABS_API_KEY: _b, ...rest } = full;
    expect(() => loadEnv(rest)).toThrow(/TELEGRAM_BOT_TOKEN.*ELEVENLABS_API_KEY|ELEVENLABS_API_KEY.*TELEGRAM_BOT_TOKEN/);
    try {
      loadEnv(rest);
    } catch (e) {
      expect(String(e)).not.toContain('service');
    }
  });

  it('rejects a bad timezone', () => {
    expect(() => loadEnv({ ...full, DEFAULT_TIMEZONE: 'Mars/Base' })).toThrow(/DEFAULT_TIMEZONE/);
  });

  it('a too short webhook secret is rejected', () => {
    expect(() => loadEnv({ ...full, TELEGRAM_WEBHOOK_SECRET: 'short' })).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
  });
});

describe('loadEnv: dev mode', () => {
  it('needs no accounts', () => {
    const { config, secrets } = loadEnv({ DEV_MODE: '1' });
    expect(config.devMode).toBe(true);
    expect(secrets).toBeNull();
    expect(config.adminEmail).toBe('dev@localhost');
  });

  it('is refused in production', () => {
    expect(() => loadEnv({ ...full, DEV_MODE: '1', NODE_ENV: 'production' })).toThrow(/DEV_MODE/);
  });
});

describe('loadEnv: NEW_ACCOUNT_PLAN', () => {
  it('defaults to free and reads and trims the variable', () => {
    expect(loadEnv(full).config.newAccountPlan).toBe('free');
    expect(loadEnv({ DEV_MODE: '1' }).config.newAccountPlan).toBe('free');
    expect(loadEnv({ ...full, NEW_ACCOUNT_PLAN: ' calls_5 ' }).config.newAccountPlan).toBe('calls_5');
  });
});

describe('loadEnv: CALL_FROM_NUMBER', () => {
  it('is optional: missing or empty gives null', () => {
    expect(loadEnv(full).config.callFromNumber).toBeNull();
    expect(loadEnv({ ...full, CALL_FROM_NUMBER: '  ' }).config.callFromNumber).toBeNull();
    expect(loadEnv({ DEV_MODE: '1' }).config.callFromNumber).toBeNull();
  });

  it('reads and trims the number, in production and dev mode', () => {
    expect(loadEnv({ ...full, CALL_FROM_NUMBER: ' +1 555 010 0000 ' }).config.callFromNumber).toBe('+1 555 010 0000');
    expect(loadEnv({ DEV_MODE: '1', CALL_FROM_NUMBER: '+1 (555) 010-0000' }).config.callFromNumber).toBe('+1 (555) 010-0000');
  });

  it('refuses anything that is not a phone number', () => {
    expect(() => loadEnv({ ...full, CALL_FROM_NUMBER: 'call me' })).toThrow(/CALL_FROM_NUMBER/);
    expect(() => loadEnv({ ...full, CALL_FROM_NUMBER: '+1 555 <b>' })).toThrow(/CALL_FROM_NUMBER/);
    expect(() => loadEnv({ ...full, CALL_FROM_NUMBER: '+' })).toThrow(/CALL_FROM_NUMBER/);
  });
});
