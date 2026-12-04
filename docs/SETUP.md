# Pillena — your setup guide


**Key rule:** you create every account and copy every key yourself. Keep keys in your password manager for now. When the repo exists, paste them into its `.env` file. `.env` is never committed to git.

## Do now (needed on evening 1)

### 1. Telegram bot (5 min)
1. In Telegram, open **@BotFather**. Send `/newbot`.
2. Display name: `Pillena`.
3. Username: must end in `bot`, for example `pillena_bot` (if taken: `pillena_meds_bot`).
4. Copy the **bot token** → `TELEGRAM_BOT_TOKEN`.
5. Turn on **2-step verification** in Telegram (Settings → Privacy and Security). Ask your wife to do the same.

### 2. Supabase project (5 min)
1. supabase.com → New project. Name: `pillena`. Free plan.
2. Region: near Dubai (for example Mumbai). Save the database password.
3. Copy: **Project URL** → `SUPABASE_URL`, **secret / service_role key** → `SUPABASE_SERVICE_KEY`, **anon / publishable key** → `SUPABASE_ANON_KEY`.

### 3. Quiet hours (no account needed)
- In `.env` (and later in Railway), set `QUIET_HOURS=22:00-08:00`. Use `off` for none.
- No phone calls in this window. Telegram messages still go.

## Do later (needed on evening 2)

### 4. Twilio (15 min)
1. twilio.com → sign up. A trial account plays a "trial" message and can only call verified numbers, so **upgrade** (add a small balance).
2. Buy a **US number with Voice** ($1.15 per month).
3. Voice → Settings → **Geo permissions** → turn on **United Arab Emirates**. Without this, calls to her phone fail.
4. Copy **Account SID** and **Auth Token** (you need them in step 5).

### 5. ElevenLabs (10 min)
1. elevenlabs.io → sign up, **free plan**.
2. Agents → Phone numbers → **Import from Twilio**: paste the US number, Account SID and Auth Token.
3. Profile → API keys → new key → `ELEVENLABS_API_KEY`. It is used for the call and for the voice notes.
4. I will give you the agent prompt and settings. I can create the agent with your key.

## Do at deploy (evening 3)

### 6. Railway
- Nothing to create now. I will set up the service. You paste the keys into Railway variables yourself.

## Ask your wife
- Is it OK that a bot messages and calls her?
- Telegram installed, bot notifications **on**.
- Save the US number in her contacts as "Pillena — medicine".
