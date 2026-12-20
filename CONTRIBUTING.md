# Contributing to Pillena

Thanks for helping. Pillena reminds real people to take real medicine, so a bug can mean a missed
dose. Small, tested changes are the easiest to accept.

## Before you start

- For a bug: open an issue with what you did, what you expected and what happened.
- For a new feature: open an issue first, so we can agree on it before you write code.

## Working on the code

```bash
npm install
npm run dev        # demo data, fake Telegram and calls, no accounts
npm test           # must pass
npm run typecheck && npm run typecheck:web
```

- Write the test first, then the code. Tests run without any account or network.
- Keep the reminder engine safe: a failure in one dose or one person must never stop the others.
- Never log or commit keys, tokens, phone numbers, emails or real names. Use made-up data in tests
  ("Demo", "+971500000000", "vitamin D").
- Use medicine nicknames in examples, not real drug names.
- Keep text short and plain. Many people who get these reminders read English as a second
  language.

## Pull requests

- One change per pull request, with a short description of what and why.
- Include the tests that prove it.
- Database changes go in a new file in `supabase/migrations/`; never edit an old one.

By sending a pull request you agree that your work is shared under the [MIT license](LICENSE).
