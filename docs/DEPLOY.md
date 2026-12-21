# Pillena — deploy and first run

Do the account steps in [SETUP.md](SETUP.md) first.

## 1. Try it on your laptop (no keys)

```bash
git clone https://github.com/thedejaware/pillena.git
cd pillena
npm install
npm run dev
```

- Needs Node 22 or newer.
- Open http://localhost:3000 → **Log in** → **Sign in (dev mode)**. You get the demo account.
- **Sign in as a new user (dev mode)** gives a second login with its own empty account.
- Demo data is loaded. Telegram messages and calls are **fake**: the terminal shows what would be sent.
- Data is lost when you stop it.

## 2. Railway

1. **Fork** this repo on GitHub.
2. [Railway](https://railway.com) → New project → **Deploy from GitHub repo** → your fork.
3. Service → Settings → Networking → **Generate domain**. Put it in `PUBLIC_BASE_URL` (`https://…`).
4. Service → **Variables**: add every required variable from the
   [README table](../README.md#keys-you-need), plus `NODE_ENV=production`. Never add `DEV_MODE`.
5. Keep **1 replica** (`railway.json` sets it). Two copies would send every reminder twice.
6. After the deploy, open `https://<your-domain>/health`. It must show `"ok": true`.

Railway builds with `npm run build` and starts with `npm start` (both set in `railway.json`). Any other
Node host works the same way.

## 3. Connect the webhooks

1. **Telegram:** nothing to do. On every start, the server points Telegram at
   `<PUBLIC_BASE_URL>/telegram/webhook`. The deploy log shows "Telegram webhook set".
   (Manual fallback: fill a local `.env`, then `npm run set-webhook`.)
2. **ElevenLabs:** the post-call webhook URL is `https://<your-domain>/elevenlabs/webhook`.
   See [ELEVENLABS-AGENT.md](ELEVENLABS-AGENT.md).

## 4. First real test (your own phone first)

1. Open `https://<your-domain>` → **Create an account** (or **Continue with Google**), then confirm your email.
2. **Alerts** → add yourself → **Link Telegram** → open the link on your phone → **Start**.
3. **Settings** → "Send me a Telegram test". You get a message.
4. **People** → add yourself with your phone number → **Link Telegram**.
5. Add a medicine (for example "vitamin D") with a time 2 minutes from now.
6. You get 3 Telegram messages, 20 minutes apart, then a call. Try **Taken** once. Another time, let it
   run to the call.
7. When it all works, add the person you care for, with their OK.

## Updates

Railway deploys every push to your fork's main branch. Each deploy restarts the server, so don't
deploy while a reminder is open. When an update adds a file to `supabase/migrations/`, run
`supabase db push` (or that file in the SQL Editor) before the new code goes live.
