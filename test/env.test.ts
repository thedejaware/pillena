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

describe('loadEnv: WhatsApp', () => {
  const wa = {
    WHATSAPP_ACCESS_TOKEN: 'wa-token-value',
    WHATSAPP_PHONE_NUMBER_ID: '1000000001',
    WHATSAPP_NUMBER: '+1 555 010 0000',
    WHATSAPP_APP_SECRET: 'wa-app-secret-value',
    WHATSAPP_VERIFY_TOKEN: 'wa_verify_word_12345',
  };

  it('not set: off, without a warning', () => {
    const { config, secrets, warnings } = loadEnv(full);
    expect(config.whatsapp).toBeNull();
    expect(secrets!.whatsappAccessToken).toBeNull();
    expect(warnings).toEqual([]);
  });

  it('all set: on; the number keeps only its digits, as wa.me needs', () => {
    const { config, secrets, warnings } = loadEnv({ ...full, ...wa });
    expect(config.whatsapp).toEqual({ number: '15550100000', phoneNumberId: '1000000001', appSecret: 'wa-app-secret-value', verifyToken: 'wa_verify_word_12345' });
    expect(secrets!.whatsappAccessToken).toBe('wa-token-value');
    expect(warnings).toEqual([]);
  });

  it('half set: stays off and names what is missing, never a value; Telegram still starts', () => {
    const { WHATSAPP_APP_SECRET: _a, WHATSAPP_NUMBER: _b, ...half } = wa;
    const { config, secrets, warnings } = loadEnv({ ...full, ...half });
    expect(config.whatsapp).toBeNull();
    expect(secrets!.whatsappAccessToken).toBeNull();
    expect(secrets!.telegramBotToken).toBe('123:abc');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/WHATSAPP_NUMBER, WHATSAPP_APP_SECRET/);
    expect(warnings[0]).not.toContain('WHATSAPP_VERIFY_TOKEN');
    expect(warnings[0]).not.toContain('value');
  });

  it.each([
    ['WHATSAPP_NUMBER', 'call me'],
    ['WHATSAPP_PHONE_NUMBER_ID', '../me'],
    ['WHATSAPP_VERIFY_TOKEN', 'short'],
  ])('a wrong %s: stays off and names it', (key, value) => {
    const { config, warnings } = loadEnv({ ...full, ...wa, [key]: value });
    expect(config.whatsapp).toBeNull();
    expect(warnings.join()).toContain(key);
    expect(warnings.join()).not.toContain(value);
  });

  it('dev mode: always on with made-up values, also when real ones are set', () => {
    for (const env of [{ DEV_MODE: '1' }, { DEV_MODE: '1', ...wa }]) {
      const { config } = loadEnv(env);
      expect(config.whatsapp).toMatchObject({ phoneNumberId: 'dev-phone-number-id', appSecret: 'dev-whatsapp-app-secret' });
    }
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
