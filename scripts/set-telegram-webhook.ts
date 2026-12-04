/** Usage: TELEGRAM_BOT_TOKEN=... PUBLIC_BASE_URL=... TELEGRAM_WEBHOOK_SECRET=... npx tsx scripts/set-telegram-webhook.ts */
import { setWebhook } from '../src/telegram/client.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
const base = process.env.PUBLIC_BASE_URL;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!token || !base || !secret) {
  console.error('Set TELEGRAM_BOT_TOKEN, PUBLIC_BASE_URL and TELEGRAM_WEBHOOK_SECRET.');
  process.exit(1);
}
const url = `${base.replace(/\/+$/, '')}/telegram/webhook`;
await setWebhook({ token, url, secret });
console.log(`Webhook set to ${url}`);
