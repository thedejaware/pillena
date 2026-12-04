# Pillena — deploy and first run

Do the account steps in [SETUP.md](SETUP.md) first.

## 1. Try it on your laptop (no accounts)

```bash
cd ~/Developer/pillena
npm install
npm run dev
```

- Open http://localhost:3000 and press **Sign in (dev mode)**.
- Demo data is loaded: a demo person with 3 medicines.
- Telegram messages and calls are **fake**. The terminal shows what would be sent.
- Data is lost when you stop it.

## 2. Supabase tables (once)

1. Supabase → your `pillena` project → **SQL Editor** → New query.
2. Paste the whole file `supabase/migrations/20261204000000_init.sql` → **Run**.
3. Check: Table Editor shows `people`, `medicines`, `schedules`, `doses`, `reminders`, `events`, `alert_contacts`.

(Or with the Supabase CLI: `supabase link` then `supabase db push`.)

## 3. Admin login (once)

1. Supabase → **Authentication → Users → Add user** → your email (the same as `ADMIN_EMAIL`).
2. Supabase → **Authentication → Email Templates → Magic Link**: make sure the email shows the code. Add this line: `Your code: {{ .Token }}`.
3. On the admin page you type your email, then the 6-digit code from the email.

## 4. Railway

1. Push the repo to a private GitHub repo.
2. Railway → New project → Deploy from GitHub → `pillena`.
3. Service → **Variables**: add every variable from `.env.example` (not `DEV_MODE`). Also add `NODE_ENV=production`.
4. Service → Settings → Networking → **Generate domain**. Put it in `PUBLIC_BASE_URL` (https://…).
5. Keep **1 replica** (`railway.json` sets it). Two copies would send every reminder twice.
6. Check https://<domain>/health shows `"ok": true`.

## 5. Connect the webhooks

1. Telegram: nothing to do. On every start, the server points Telegram at `<PUBLIC_BASE_URL>/telegram/webhook`. The deploy log shows "Telegram webhook set". (Manual fallback: `npm run set-webhook` with `.env` filled.)
2. ElevenLabs: see [ELEVENLABS-AGENT.md](ELEVENLABS-AGENT.md) — post-call webhook URL is `https://<domain>/elevenlabs/webhook`.

## 6. First real test (your phone first)

1. Admin page → **Alerts** → add yourself → **Link Telegram** → open the link on your phone → Start.
2. **Settings** → "Send me a Telegram test" → you get a message.
3. **People** → add yourself as a person with your phone → link Telegram.
4. Add a medicine "test pill" with a time 2 minutes from now.
5. You get 3 Telegram text messages (20 min apart), then a call. Try "Taken" once, and once let it run to the call.
6. When it all works, add your wife, with her OK.
