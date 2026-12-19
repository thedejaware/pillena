# Pillena

A personal medicine reminder. Each dose gets at least 3 Telegram text messages with a **Taken ✅** button. If there is still no answer, an AI phone call asks. If that fails too, the admin gets a Telegram alert.

- Plan: [docs/PLAN.md](docs/PLAN.md)
- Accounts and keys to create: [docs/SETUP.md](docs/SETUP.md)

## Try it now (no accounts)

```bash
npm install
npm run dev
```

Open http://localhost:3000 → **Sign in (dev mode)**. Telegram and calls are fake; the terminal shows what would be sent.

## Develop

```bash
npm test
npm run typecheck && npm run typecheck:web
npm run build && npm start   # production mode, needs every variable in .env.example
```

- Deploy: [docs/DEPLOY.md](docs/DEPLOY.md)
- ElevenLabs agent: [docs/ELEVENLABS-AGENT.md](docs/ELEVENLABS-AGENT.md)

Secrets go in `.env` (copy `.env.example`). `.env` is never committed.

