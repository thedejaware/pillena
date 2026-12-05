# Pillena — plan (v7, 2026-12-04)

Name: **Pillena** (chosen 2026-12-04). Repo: `~/Developer/pillena`.

Changes from v6:
- **At least 3 Telegram messages per dose, then the call.** No SMS anywhere.
- The number of messages (minimum 3) and the wait between them are changed on the admin page.

Changes from v5 (v6):
- **Telegram first, call last.** Every dose starts with free Telegram voice notes. The phone call is only the last try.
- **ElevenLabs free plan** (15 call minutes per month).
- Cost drops from about $34 to about **$8–11 per month**.

## 1. Decisions so far

- **Personal tool first**, for your wife. Build a product only if this works for 2–4 weeks.
- Stack: **Node + TypeScript on Railway, with Supabase.**
- **Reminder ladder** for each dose: 3 Telegram voice notes (minimum) → AI phone call → alert to you.
- **AI voice** for the voice notes. Each one is generated once per medicine and saved.
- The phone call uses Twilio (US number, $1.15 per month) + ElevenLabs Agents, **free plan**.
- English. Dubai time. Her phone is a UAE (+971) number.
- **A simple admin page** in phase 1, only for you, built for your phone.

## 2. What v1 does

- You add **people**. For each person you add **medicines**. For each medicine you add a **schedule**:
  - **Fixed times:** "09:00, 14:00, 21:00".
  - **Interval:** "every 3 hours between 08:00 and 22:00".
- At each dose time, the **ladder** starts:

| Step | When | What she gets | Cost |
|---|---|---|---|
| 1 | Due time | Telegram **voice note** ("Hi <name>, time for your morning pill.") with buttons **Taken ✅** and **Later ⏰** | $0 |
| 2 | +20 min | Telegram voice note again | $0 |
| 3 | +40 min | Telegram voice note again | $0 |
| 4 | +60 min | **AI phone call**: "Did you take your morning pill?" | about $0.30 |
| — | after step 4 | Telegram **alert to you** | $0 |

- A "Taken" tap, or a "yes" on the call, **stops the ladder** for that dose.
- "Later ⏰" means nothing changes. The next step comes as planned.
- The steps and the wait time are set per schedule on the admin page. Default: 3 Telegram messages, then the call, 20 minutes between steps.
- **Rule:** at least 3 Telegram messages before the call. The admin page does not allow fewer.
- **Each dose is separate.** A "yes" for the 12:00 dose does not cancel the 15:00 dose.
- **No quiet hours** (removed 2026-12-05): people set their own dose times, and the messages and the call follow them at any hour. A 23:30 dose gets its call at 00:30.
- **Day rules** (added 2026-12-05): a schedule runs every day, every N days (2–30), N days on / M days off (repeating, e.g. 21 on / 7 off), counted from a start date. Or on chosen days of the week (e.g. Mon, Wed, Fri), every week. For on/off cycles, the person gets "Tomorrow your <medicine> starts again." at 20:00 the evening before a new block.
- Doses at the same time for the same person go into one message or one call.

**Not in v1:** sign-up for other users, subscriptions, a living-room device, SMS, Telegram calls (bots cannot call, and the UAE blocks Telegram calls), medical advice.

## 3. Data model (Supabase)

| Table | Fields |
|---|---|
| `people` | id, name, phone, telegram_chat_id, telegram_link_token, timezone, quiet_start, quiet_end, active |
| `medicines` | id, person_id, nickname (e.g. "morning pill"), note, voice_file_id (Telegram's id for the saved voice note), active |
| `schedules` | id, medicine_id, kind (`fixed` / `interval`), times[] or every_hours + window_start + window_end, telegram_count (default 3, minimum 3), call_enabled (default true), step_wait_minutes (default 20), active |
| `doses` | id, schedule_id, person_id, due_at, status (`pending` / `taken` / `missed`), step_index, last_step_at, confirmed_via (`telegram` / `call`), conversation_id |
| `events` | id, dose_id, type (tg_sent, tg_button, call_started, call_webhook, alert), payload, created_at (a log for checking problems) |
| `alert_contacts` | id, name, telegram_chat_id (you) |

- Each night, the service creates tomorrow's `doses` rows from the schedules. It also creates them for the rest of today when you change a schedule.
- `due_at` is stored in UTC. The person's timezone is used only to turn a schedule into times.

## 4. How it works

```
every minute (timer inside the service):
  find doses: status = pending AND due_at <= now
              AND (step 0 not sent OR last_step_at older than step_wait_minutes)
              AND not in quiet hours
  group them by person, then run the next step:

  telegram step: send the saved voice note + [Taken ✅] [Later ⏰]
                 → she taps → Telegram calls our webhook (secret token checked)
                 → Taken → dose = taken; the message changes to "✅ Taken at 12:04"

  call step:     POST ElevenLabs /v1/convai/twilio/outbound-call
                 → post-call webhook (signature checked) → medicine_taken = yes / no / unclear
                 → yes → dose = taken

  no steps left and still pending → dose = missed → Telegram alert to you
```

- Retries never wait for an error message. If no "yes" arrives in time, the next step goes out. This covers no answer, voicemail, dropped calls and an unread Telegram message.
- **Voice notes:** when you add a medicine, the service turns the text into speech once (ElevenLabs text-to-speech, the same voice as the call; about 60 characters of the free 10,000 per month). It uploads the file to Telegram once and keeps Telegram's `file_id`, so sending it again costs nothing.
- **ElevenLabs free limit:** 15 call minutes per month. The admin page shows the minutes used. If they run out, the call step is skipped and the alert to you goes out at once.

### Linking Telegram to a person

1. On the admin page you press "Link Telegram" next to her name.
2. The page shows a link: `t.me/<bot>?start=<one-time code>`.
3. You send her the link. She opens it and taps **Start**.
4. The bot saves her `telegram_chat_id` and replies "You're linked ✅".

You link your own Telegram the same way, for the alerts.

## 5. Admin page

- One small React page, served by the same Node service. It is built for a phone screen.
- Login: Supabase email login. Only your email is allowed.
- Screens:
  1. **People:** add or edit a person (name, phone, quiet hours), plus the **Link Telegram** button.
  2. **Person → medicines and schedules:** nickname, fixed times or interval, ladder steps, wait time. "Play voice note" to hear it.
  3. **Today:** each dose with its status, which step it is on, and the call transcript.
  4. **Test buttons:** "Send me a Telegram test" and "Call me now". Also shows **call minutes used this month**.
- No design work. A plain, clean page.

## 6. Steps (tests first)

1. Repo `~/Developer/pillena`. Supabase tables. Unit tests for:
   - turning a schedule into doses (fixed times, interval, quiet hours, Dubai date change);
   - the ladder: next step, wait time, stop on "taken", last step → missed → alert;
   - grouping doses by person;
   - a "yes" from either channel closing the dose.
2. Telegram bot from BotFather (Telegram's tool for creating bots). Webhook with a secret token. Deep-link linking. Voice note + buttons.
3. Voice notes: text-to-speech once per medicine, upload, save `file_id`.
4. ElevenLabs agent (free plan): prompt + data collection field `medicine_taken`. Import the Twilio US number.
5. Service: timer, ladder, call webhook, Telegram button webhook, alert. Tests with mocked Telegram, ElevenLabs and Twilio.
6. Admin page: login, people, medicines + schedules, today view, test buttons, minutes used.
7. Deploy to Railway. Test on **your phone** first. Then hers, with her OK.

**Time box: 3 evenings.**

## 7. Cost (prices checked 2026-12-04)

Usage assumed: 2 doses per day. Most doses close on Telegram. About 5–15 calls per month reach the call step.

| Item | Price | Per month |
|---|---|---|
| Twilio US number | $1.15 / month | $1.15 |
| Twilio calls to a UAE mobile | $0.2995 / min. Each started minute is billed. | 5–15 min ≈ $1.50–4.50 |
| ElevenLabs Agents, free plan | $0, includes 15 call minutes | $0 |
| Voice notes (ElevenLabs text-to-speech) | made once per medicine; free plan has 10,000 characters per month | $0 |
| Telegram bot | free | $0 |
| Railway Hobby | $5 / month, includes $5 of usage. Less extra cost if Voicetal already uses your Railway plan. | $5.00 |
| Supabase Free | $0 | $0 |
| **Total** | | **≈ $8–11** |

- If she often ignores Telegram, more calls happen. Above 15 call minutes, move to ElevenLabs Starter ($6, 75 minutes).
- Sources: twilio.com/en-us/voice/pricing/ae, elevenlabs.io/pricing/agents, docs.railway.com/pricing/plans.

## 8. Facts checked (2026-12-04)

- Twilio does not offer UAE local or mobile numbers. Its UAE geographic numbers can only receive calls.
- A non-UAE Twilio number can call UAE mobiles, and the caller ID is kept.
- SMS to the UAE needs a registered sender ID (about 2 weeks, plus a health-authority letter for health use). **SMS is out.**
- **Telegram calls are out:** the Bot API has no voice calls, and the UAE blocks Telegram and WhatsApp calls. Telegram messages work in the UAE.
- ElevenLabs' free plan works with a Twilio number. Every paid plan works out to $0.08 per minute.

## 9. Risks

- A missed reminder affects health. Keep a normal phone alarm too.
- She needs Telegram installed and **notifications turned on** for the bot.
- Her phone may treat an unknown US number as spam. Save it in her contacts as "Medicine reminder".
- The free 15 call minutes can run out. The admin page shows the count, and the ladder skips the call when the minutes are gone.

### Telegram safety rules

- Bot chats are **not end-to-end encrypted**. Telegram's servers can read them. So:
  - use medicine nicknames ("morning pill") instead of real drug names;
  - never send ID numbers or health records.
- The bot token stays only in Railway environment variables, never in git. If it leaks, make a new one with BotFather.
- The bot answers only chat IDs that were linked with a one-time code from the admin page. It ignores everyone else.
- The webhook checks Telegram's secret token header. It also checks that the chat ID belongs to the dose.
- You and your wife both turn on Telegram's 2-step verification (a password).

## 10. Assumptions (tell me if any is wrong)

- One tap on "Taken" confirms all doses in that message.
- An interval schedule restarts each day at window_start. It does not count from when she took the last dose.
- The admin page is for you only. Your wife only uses Telegram and her phone.
- Transcripts are kept 30 days. Call recordings are off.

## 11. Progress

- 2026-12-04, evening 1 (part): repo created. Pure logic done with tests (33 passing):
  - `src/domain/schedule.ts`: schedule → due times (fixed, interval, Dubai date change), quiet hours.
  - `src/domain/ladder.ts`: 3+ Telegram messages → call → missed; skip the call when minutes run out or in quiet hours; "yes" from either channel closes the dose; a late "yes" still counts.
  - `src/domain/group.ts`: same person + same step → one message, one call or one alert.
  - `supabase/migrations/20261204000000_init.sql`: written, **not run yet** (needs the Supabase project).
- 2026-12-04: `QUIET_HOURS` variable added (`src/config.ts`, 41 tests). OpenAI dropped: voice notes use ElevenLabs text-to-speech, so one account fewer and the same voice as the call.
- 2026-12-04, while Mehmet was at the gym: **everything in v1 is built** with fakes (no account needed yet). 245 tests.
  - Telegram bot: webhook with secret, deep-link linking, voice notes with Taken/Later buttons, late "Taken" alert.
  - ElevenLabs: outbound call, voice notes (text-to-speech), post-call webhook with signature check. Agent setup guide: docs/ELEVENLABS-AGENT.md.
  - Engine: doses for today + tomorrow (every hour), ladder every minute, grouping, alerts.
  - Supabase repo + contract tests (Supabase run still to do, needs the project).
  - Admin page (React, phone-first): Today, People, medicines + schedules, Alerts, Settings/tests.
  - Dev mode: `npm run dev` runs everything on the laptop with fake Telegram/calls and demo data.
  - Deploy steps: docs/DEPLOY.md.
- Next (needs Mehmet's accounts): run the migration, deploy to Railway, set webhooks, first test on Mehmet's phone.
- 2026-12-05: **Day rules** live (commits 6efeaca..cb5bee0, migration 20261205020000): every day / every N days / days on + days off from a start date; heads-up at 20:00 before a new block. 300 tests.
- 2026-12-05: **Days of the week** day rule live (9b9eedd, migration 20261205030000): e.g. Mon/Wed/Fri every week; all Next previews show weekday names. 309 tests.
