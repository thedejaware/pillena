# Pillena

A personal medicine reminder. Each dose gets at least 3 Telegram voice notes with a **Taken ✅** button. If there is still no answer, an AI phone call asks. If that fails too, the admin gets a Telegram alert.

- Plan: [docs/PLAN.md](docs/PLAN.md)
- Accounts and keys to create: [docs/SETUP.md](docs/SETUP.md)

## Develop

```bash
npm install
npm test
npm run typecheck
```

Secrets go in `.env` (copy `.env.example`). `.env` is never committed.
