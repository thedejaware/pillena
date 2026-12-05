# Phase 1 — Many accounts, safely (design)

Status: **design for review. Nothing is built.** Part of docs/PRODUCT-PLAN.md.

## Why
Pillena works for one family today (Mehmet and Sena). Mehmet wants other people to sign up and run it for their own family. Before anything else, every account's data must stay its own. One leak of someone's medicines or phone number to another family would end the product.

## Goals
- Many **accounts**. Each has one or more **carers**: logins that use the website and get alerts. Phase 1 creates only the owner; invites come in Phase 2.
- An account's people, medicines, schedules, doses, reminders, events and alert contacts are seen and changed **only** by that account's carers.
- The reminder engine (timer, Telegram, calls, alerts) keeps working for all accounts at once. Each account's alerts go only to that account, and call minutes are counted per account.
- Mehmet's live data moves into "Mehmet's account" **without a gap in Sena's reminders**.

## Non-goals (later phases)
- No public sign-up page, invites, billing, call-consent step, landing page, operator dashboard or database row rules (approach B).
- A login belongs to **one** account in Phase 1. Being a carer in two accounts is a Phase 2 question.

## Anti-goals (a failure even if it "works")
- Any API route returns, changes or reveals the existence of another account's data.
- An alert or a call-minute charge crosses accounts.
- Sena misses a reminder during the move.

## Decisions (Mehmet, 2026-12-06)
1. **Approach A:** one gate in our code, plus database links that cannot cross accounts. Approach B (Supabase row rules with the carer's own login) is kept for later.
2. **Sign-up during Phase 1: invite only. The invite list is the Supabase user list.** Mehmet adds each invited email in Supabase (Authentication → Users → Add user). Login code is unchanged (`shouldCreateUser: false`).
3. **Telegram links are unique per account,** not globally. The same Telegram user can be a person or alert contact in several accounts.
4. **Call minutes: 15 per account per month, no total cap across accounts.** Mehmet accepts that the total grows with each invited account. (A daily cost alert comes in Phase 3.)

## Approaches considered
- **A (chosen):** the server keeps its master (service) key. Every page request gets a data helper locked to the carer's account. The database enforces that child rows share their parent's account. A test suite attacks every route from another account. It is simple, keeps the fast in-memory tests, and catches the realistic mistakes.
- **B:** Supabase row rules (RLS) checked with the carer's own login token. This is the strongest wall, but it needs two database clients (the engine still needs the master key), policies to write, and a real test database, which the in-memory repo can't fake. It is about 2× the work. It can be added later on top of A.
- **C:** a database per account. Total separation, but impossible to operate at scale. Dropped.

## Data model

### New tables
```
accounts
  id                       uuid pk
  name                     text not null            -- e.g. "Mehmet's family" (from the email at first)
  call_minutes_per_month   int  not null            -- set from CALL_MINUTES_PER_MONTH (15) at creation
  timezone                 text not null default 'Asia/Dubai'  -- from the browser at creation; views + month start
  created_at               timestamptz

carers
  id            uuid pk
  account_id    uuid not null → accounts
  auth_user_id  uuid not null unique                -- Supabase auth user id (the token's "sub")
  email         text not null                       -- lower-case, for display and invites later
  role          text not null check (role in ('owner','member'))
  created_at    timestamptz
```

### `account_id` on every user-data table
Add `account_id uuid not null → accounts` to: `people`, `medicines`, `schedules`, `doses`, `reminders`, `events`, `alert_contacts`. There is an index on each.

### Database links that cannot cross accounts
- Each parent gets `unique (id, account_id)`.
- Each child refers to its parent through the pair:
  - `medicines (person_id, account_id) → people (id, account_id)`;
  - `schedules (medicine_id, account_id) → medicines (id, account_id)`;
  - `doses`: the same pair rule for `schedule_id`, `medicine_id` and `person_id`;
  - `reminders (person_id, account_id) → people`;
  - `events (dose_id, account_id) → doses`. When `dose_id` is null (e.g. `block_notice` events), the pair rule is not checked, which is fine.
- Result: even with a code bug, a medicine of account A can never point to a person of account B.

### Telegram uniques change
- **Drop:** global `unique (telegram_chat_id)` on `people` and on `alert_contacts`.
- **Add:** `unique (account_id, telegram_chat_id)` on both.
- `telegram_link_token` stays globally unique. It is random, and the target row carries the account.

## Server

### Who is calling
- `AuthVerifier.verify` returns `{ userId, email }` instead of just `{ email }`. `userId` is the Supabase user id.
- The middleware for every `/api` route except `/public-config` works like this:
  1. Verify the token. If there is none or it is bad, return **401**.
  2. Find the carer by `auth_user_id`. If found, the account is the carer's account.
  3. If no carer: create the account (timezone from the browser, sent by the page) and its owner carer, then continue. This is safe because **only Mehmet can create Supabase users** (see the required setting below). Phase 2 adds real invites.
- `ADMIN_EMAIL` no longer limits who can log in.
- **Required Supabase setting:** Authentication → "Allow new users to sign up" = **OFF**. With it on, anyone could create a Supabase user through the public auth API (bypassing our page) and get an account. Admin "Add user" still works with it off. A deploy check (`/health` or a startup log) reads the setting through the Supabase admin API and warns loudly if it is on. If the API can't read it, it goes on the deploy checklist instead (builder's call).
- The login page shows "This email is not invited yet. Ask the person who runs Pillena." when Supabase refuses to send a code to an unknown email. Today it shows a raw error.

### The account gate (the core of approach A)
- `Repo` is split into two views:
  - **`AccountRepo`**, from `repo.forAccount(accountId)`. It has everything the admin page needs:
    - list, get, create and update for people, medicines, schedules and alert contacts;
    - link tokens;
    - doses by day or month, events of a dose;
    - call seconds this month.
    - Every read filters by `account_id`. Every create sets it. Every update or delete matches `id` **and** `account_id`.
    - A get by id of another account's row returns **null**, so the route answers **404**. Never 403: we don't reveal that the row exists.
  - **`SystemRepo`**, the full repo. It is used only by the engine and the webhooks, which work across accounts: due doses, all active schedules, reminders by id or conversation id, consuming link tokens.
- **Admin routes only ever get an `AccountRepo`.** It is attached to the request by the middleware, as `c.get('repo')`. A structural test fails if `src/http/admin.ts` uses the system repo (`deps.repo`).
- Rows carry `accountId` in their types: `Person`, `Medicine`, `ScheduleRow`, `Dose`, `Reminder`, `AlertContact`.

### Engine and webhooks
- **Doses and timer** (`generate.ts`, `tick.ts`, `blockNotice.ts`): they keep working over all accounts. New rows copy `accountId` from their schedule context.
- **Call minutes:** `callSecondsSince(accountId, since)`. The limit is the dose's account `call_minutes_per_month`. "This month" starts in the **account's timezone**. A tick checks each account's remaining minutes separately. There is no total cap (decision 4).
- **Alerts:**
  - **Missed alerts** (`tick.ts`): sent only to the alert contacts of the dose's account.
  - **"Took it after all" alerts** (`confirm.ts`): same rule.
- **Telegram buttons:** they carry the reminder id, and the reminder carries the account. No change needed.
- **`/start <token>`:** the token finds its target row, and that row carries the account.
- **ElevenLabs webhook:** conversation id → reminder → account.
- **Admin test routes:**
  - `/test/telegram` sends to the account's own alert contacts.
  - `/test/call` (my call, for safety and cost):
    - it takes a **person id of the same account**, not a free phone number, so an invited carer can't call strangers from our number;
    - it is refused when the account has no minutes left;
    - it is limited to **3 test calls per account per day**, counted from `events` rows of type `test_call` that carry the account id.
    - Test calls are still not added to the minute count (that would need a reminder without a person; not worth it in Phase 1).
- **Views use the account's timezone:** `/doses`, `/calendar` and `/usage` use the account timezone instead of `DEFAULT_TIMEZONE`.

### Website (Phase 1 changes are small)
- Login stays the same, with a clear message for a not-invited email.
- **Settings → "Call me now":** the phone box becomes a choice of the account's people.
- On the first login, the page sends the browser timezone so the new account gets it.
- Nothing else changes. Each carer simply sees only their own account.

## Moving the live data (no gap for Sena)
1. **Migration 1 (in one transaction):**
   1. Create `accounts` and `carers`.
   2. Insert "Mehmet's account" (15 minutes, Asia/Dubai). Insert its owner carer, with the `auth_user_id` taken from `auth.users` by Mehmet's email. The email and the 15 are written into the SQL file; the repo is private, and migrations can't read Railway variables. **The migration fails** if no such user exists. Otherwise Mehmet's next login would silently create a new, empty account, and his live data would seem to vanish.
   3. Add `account_id` to every table with a **temporary default = Mehmet's account id**. Backfill, then set `not null`.
   4. Add the pair uniques, the pair links and the per-account Telegram uniques.
   - The old code still runs fine (the default fills `account_id`).
2. **Deploy the new code.** It always sets `account_id` itself.
3. **Migration 2:** drop the temporary defaults, so a missing `account_id` is an error from then on.
- **Before step 1:** run the Supabase repo contract tests against a **throwaway** Supabase project or a local database. Never against production, because those tests delete rows. Take a backup (Supabase daily backup plus a manual `pg_dump` of the tables).
- **Do not deploy during a test call.**

## Tests (written first)
- **Cross-account suite (most important):** two accounts, A and B, each with a person, medicine, schedule, doses and an alert contact. For **every** admin route, B's login with A's ids gets 404, and lists show none of A's rows. Creates in B never touch A.
- **Structural test:** `admin.ts` never uses `deps.repo`.
- **Engine:**
  - a missed dose in A alerts only A's contacts;
  - the "after all" alert likewise;
  - call minutes used by A don't reduce B's limit;
  - doses and block notices keep their account.
- **Telegram:** the same chat linked as a person in A and in B, and buttons on each reminder confirm the right dose.
- **Sign-up:**
  - a Supabase user with no carer creates an account and owner once (a second login reuses it; two first requests at the same time make one account, via the unique `auth_user_id`);
  - the new account gets the browser timezone.
- **Test call:**
  - refused for a person of another account;
  - refused with no minutes left;
  - the 4th test call in a day is refused.
- **Login page:** the "not invited" message.
- **Contract tests (Supabase repo):**
  - the pair links reject a cross-account child insert;
  - per-account Telegram uniques allow the same chat in two accounts and reject it twice in one.
- **Migration test** on a throwaway database: the backfill gives every row Mehmet's account, and the old code path still inserts.

## Done when
- All tests pass, including the cross-account suite.
- Mehmet's data is in his account on production, Sena's reminders ran through the move, and migration 2 is applied.
- "Allow new users to sign up" is OFF in Supabase.
- A second test account (added by Mehmet in Supabase) is used side by side with Mehmet's. Neither sees the other's people, doses or alerts.

## Left to the builder
- File and function names beyond those above, and how `forAccount` is built (a wrapper or SQL filters in each method).
- The account name at creation (my call: the part of the email before "@", e.g. "mehmet").
- Whether `events.account_id` is copied from the dose or passed in. It must always be set.
