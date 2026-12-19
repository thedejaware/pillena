<p align="center">
  <img src="web/public/icon-192.png" alt="" width="96" height="96">
</p>

<h1 align="center">Pillena</h1>

<p align="center"><b>Medicine reminders that don't give up.</b><br>
Telegram messages first, a phone call if needed, and an alert to you if a dose is missed.</p>

<p align="center">
  <a href="https://pillena.com">Website</a> ·
  <a href="#try-it-in-one-minute">Try it in one minute</a> ·
  <a href="#host-it-yourself">Host it yourself</a>
</p>

<p align="center"><img src="docs/images/hero.png" alt="The Pillena website: a reminder on Telegram with Taken and Later buttons, a second reminder, a phone call, and finally an alert to the carer." width="900"></p>

You care for someone who takes medicine: a parent, a partner, or yourself. A phone alarm is easy
to swipe away and forget. Pillena keeps asking until it gets an answer, and if it never does, it
tells you.

The person you care for needs no app and no account. They only need **Telegram** and a **phone**.
You set everything up on a small web page.

## How it works

For each dose, Pillena climbs a ladder. One tap on **Taken ✅** stops it at any step.

| When | What happens |
| --- | --- |
| 09:00 | A Telegram message: *"Hi Sena, it's Pillena. Did you take your **blue pill**?"* with **Taken ✅** and **Later ⏰** buttons |
| 09:20 | A second message |
| 09:40 | A third message: *"…If not, Pillena will call you soon."* |
| 10:00 | **An AI phone call** asks: *"Did you take your blue pill?"* A "yes" on the call counts too. |
| 10:20 | **An alert to you** on Telegram: who missed which medicine, and why (no answer, or said no on the call). |

You choose the number of messages (at least 3), the wait between them, and whether to call.

The call always comes from one number: your Twilio number. Save it in the person's contacts as "Pillena",
so they know who is calling and answer. Set `CALL_FROM_NUMBER`, and the bot tells the person this number
when they link Telegram.

## Features

- **Day rules for real treatments**: every day, every N days, days of the week (Mon, Wed, Fri),
  or *N days on, M days off* (for example 21 on, 7 off). The evening before a new block, Pillena
  says *"Tomorrow your blue pill starts again."*
- **Times**: fixed times (09:00, 21:00), or every N hours inside a window (every 4 hours from 08:00
  to 20:00).
- **One message for many pills**: doses for the same person at the same time come together.
- **The call is a real conversation**: an ElevenLabs voice agent calls any phone number through
  Twilio. A "yes" confirms the dose; a "no" or an unclear answer is in your alert.
- **Alerts only when something is wrong**: a missed dose, then "took it after all" if they tap
  Taken late. No noise on good days.
- **Overview**: today's doses, and a month calendar that marks each medicine as taken or
  missed.
- **Each person in their own timezone.**
- **Reliable**: a failed Telegram message is tried again after 3 and 10 seconds, then every
  minute, so a short network problem does not make a reminder 20 minutes late.
- **Private by default**: medicines have nicknames ("blue pill"), so no drug name has to be
  written anywhere. Your data stays in your own database.

<p align="center"><img src="docs/images/app.png" alt="The admin page on a phone: today's doses, the month calendar, a person's medicines, and the schedule form with day rules." width="900"></p>

## Try it in one minute

You need [Node.js](https://nodejs.org) 22 or later. No accounts.

```bash
git clone https://github.com/thedejaware/pillena
cd pillena
npm install
npm run dev
```

Open http://localhost:3000, click **Log in**, then **Sign in (dev mode)**. You get demo people and
medicines. Telegram and calls are fake: the terminal prints what would be sent.

## Host it yourself

Pillena runs as one small Node server with a database. For your own family it costs about
**$8–11 per month**, mostly the phone number and the server.

| Service | What it does | Cost |
| --- | --- | --- |
| [Telegram](https://core.telegram.org/bots) bot | Sends the reminders and the alerts | Free |
| [Supabase](https://supabase.com) | Database and your login to the web page | Free plan |
| [ElevenLabs](https://elevenlabs.io) Agents | The AI voice on the call | Free plan (15 call minutes a month) |
| [Twilio](https://www.twilio.com) | The phone number the call comes from | About $1.15 a month + call minutes |
| [Railway](https://railway.com) (or any Node host) | Runs the server | About $5 a month |

1. Create the accounts and keys: [docs/SETUP.md](docs/SETUP.md).
2. Set up the voice agent: [docs/ELEVENLABS-AGENT.md](docs/ELEVENLABS-AGENT.md).
3. Create the tables, deploy, and link Telegram: [docs/DEPLOY.md](docs/DEPLOY.md).

Keys and server settings go in environment variables; [.env.example](.env.example) lists them all. Keys
never go in git.

## How it's built

TypeScript from end to end.

| Part | What | Where |
| --- | --- | --- |
| Server | [Hono](https://hono.dev) on Node: the web page's API, the Telegram and ElevenLabs webhooks | `src/http/`, `src/telegram/`, `src/elevenlabs/` |
| Engine | A timer that runs every minute: finds due doses, sends the next step of each ladder | `src/engine/` |
| Rules | Pure functions: the ladder, day rules, message texts | `src/domain/` |
| Storage | Supabase (Postgres) in production, in memory for dev mode and tests | `src/repo/`, `supabase/migrations/` |
| Web page | React + Vite, made for a phone | `web/` |

```bash
npm test                                   # all tests, no accounts needed
npm run typecheck && npm run typecheck:web
npm run build && npm start                 # production mode, needs every variable in .env.example
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Not medical advice

Pillena reminds. It does not give medical advice, and it is not a medical device. Always follow
your doctor's instructions.

## License

[MIT](LICENSE)
