# Pillena — accounts and keys

This guide creates every account Pillena needs and tells you where each key comes from.
The full list of variables is in the [README](../README.md#keys-you-need).

**Keep keys safe:** copy each key into your password manager as you go. Later you paste them into
your server's variables. Keys never go in git, in an issue or in a chat.

## 1. Telegram bot (5 min)

1. In Telegram, open **@BotFather** and send `/newbot`.
2. Pick a display name (for example `Pillena`) and a username that ends in `bot` (for example `my_pills_bot`).
3. Copy the **bot token** → `TELEGRAM_BOT_TOKEN`. The username → `TELEGRAM_BOT_USERNAME`.
4. Make a random secret → `TELEGRAM_WEBHOOK_SECRET`: run `openssl rand -hex 24`.
5. Turn on **2-step verification** in Telegram (Settings → Privacy and Security). Ask the person
   who gets the reminders to do the same.

## 2. Supabase project (10 min)

1. [supabase.com](https://supabase.com) → **New project**. The free plan is enough. Pick a region near you
   and save the database password.
2. Copy the keys:
   - Project Settings → Data API → **Project URL** → `SUPABASE_URL`
   - Project Settings → API Keys:
     - the **secret** (`service_role`) key → `SUPABASE_SERVICE_KEY` (server only, never in the browser)
     - the **publishable** (`anon`) key → `SUPABASE_ANON_KEY`
3. **Create the tables.** With the [Supabase CLI](https://supabase.com/docs/guides/cli):
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```
   Without the CLI: SQL Editor → run **every** file in `supabase/migrations/`, one by one, in name order
   (oldest first).
4. **Sign-in.** Authentication → Sign In / Providers: sign-up **on**, **Confirm email** on, minimum
   password length **8**. Anyone who signs up gets an account at once; there is no approval step.
5. **Email.** Supabase sends the confirm and reset emails. Use your own SMTP, for example
   [Resend](https://resend.com): Authentication → SMTP Settings. The Resend key goes only here, never in
   the server's variables.
6. **Google sign-in (optional).** Authentication → Providers → Google, with an OAuth client from Google Cloud.
   Authentication → URL Configuration: set **Site URL** to your site and add its address (`/**`) under
   Redirect URLs.
7. **Your login.** Sign up on your own site. Put the same email in `ADMIN_EMAIL`: that account gets the
   new-account notices on Telegram. To stop someone, Authentication → Users → **Ban user** or **Delete user**.
   Then, in the Supabase SQL editor, put your own account on the super admin plan (use your own email):
   `update families set plan_id = 'super_admin' where id = (select family_id from family_users where email = '<ADMIN_EMAIL>');`

## 3. Twilio phone number (15 min)

1. [twilio.com](https://www.twilio.com) → sign up. A trial account plays a "trial" message and can only
   call verified numbers, so **upgrade** (add a small balance).
2. Buy a number with **Voice** (a US number is about $1.15 a month).
3. Voice → Settings → **Geo permissions** → turn on the country of the phone you will call. Without this,
   the calls fail.
4. Copy the **Account SID** and **Auth Token**. You need them once, in step 4. They are not Pillena variables.
5. Optional: put the number in `CALL_FROM_NUMBER`, so the bot tells people which number will call.

## 4. ElevenLabs voice agent (20 min)

1. [elevenlabs.io](https://elevenlabs.io) → sign up. The free plan has 15 call minutes a month.
2. Follow [ELEVENLABS-AGENT.md](ELEVENLABS-AGENT.md). It creates the agent, imports your Twilio number,
   and gives you `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID`, `ELEVENLABS_PHONE_NUMBER_ID`,
   `ELEVENLABS_VOICE_ID` and `ELEVENLABS_WEBHOOK_SECRET`.

## 5. Deploy

Follow [DEPLOY.md](DEPLOY.md). You paste the keys into the server's variables yourself.

## Before you add someone

- Ask them first: is it OK that a bot messages them and an AI calls them?
- They need Telegram installed, with notifications **on** for your bot.
- Ask them to save your Twilio number in their contacts as "Pillena", so they pick up the call.
