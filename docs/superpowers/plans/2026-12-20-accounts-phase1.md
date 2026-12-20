# Phase 1: Many Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Many families can sign up (email + password or Google). Mehmet approves each one on Telegram. Every account sees only its own data. Nobody is called without saying Yes first.

**Architecture:** Approach A from the spec. The server keeps the service key. Every `/api` request gets an `AccountRepo` locked to the caller's account (`repo.forAccount(id)`). The engine and webhooks use the full `Repo` across accounts. The database enforces that child rows share their parent's `account_id` (pair foreign keys). Approval and consent are Telegram buttons. Approval emails go through a `Mailer` (Resend).

**Tech Stack:** Node 22+, TypeScript, Hono, zod, luxon, supabase-js v2, React 19 + Vite (hash routes), Vitest, Supabase Postgres, Resend HTTP API.

**Spec:** `docs/superpowers/specs/2026-12-06-accounts-phase1-design.md` (binding). Read it before every task. This plan only adds the decisions the spec leaves open and the changes listed under "Changes since the spec".

## Changes since the spec (Mehmet, 2026-12-20)

1. **The repo is public.** No email, phone number or real name may appear in any repo file, migration included. Migration 1 finds Mehmet's login as **the only row in `auth.users`**. It raises an error if there are 0 or 2+ rows. (Today there is exactly 1.)
2. **"Sign up" opens the real Create-an-account page.** The waiting list is removed: the `/api/signup` route, `src/http/signups.ts`, its tests, the `addSignup` / `listSignups` repo methods and the old email-only `web/src/SignUp.tsx` form. The `signups` table and its rows stay in the database, untouched.
3. **Mehmet will approve anyone.** The privacy page and "Delete my account" are now part of Phase 1 (change 7, Task 11), so a public launch is allowed.
4. **`CALL_FROM_NUMBER`** (added 2026-12-19) stays. After linking, the person gets the linked message (with the number) first, then the consent question.
5. **New families are Telegram-only (evening change).** `NEW_ACCOUNT_CALL_MINUTES` defaults to **0**. An account with `callMinutesPerMonth = 0` never calls; its missed doses get the new reason `calls_off` and the alert says `no call: calls are not on for this family`. Mehmet raises minutes by SQL (runbook).
6. **The `waiting list` lines on the landing page go** (they were restored this evening only so visitors could leave an email until accounts exist).
7. **Privacy page and "Delete my account"** (spec "Changes on 2026-12-20", items 2–3): Task 11.

## Global Constraints

- TDD: write the failing test, watch it fail, then write the code. `npm test`, `npm run typecheck`, `npm run typecheck:web` and `npx vitest run --config web/vite.config.ts` must pass at the end of every task.
- Never put keys, tokens, real names, real phone numbers or real emails in code, tests, docs or logs. Test data: names like "Demo" / "Ayla", phones `+97150000000x`, emails `a@example.com`, medicine nicknames like "vitamin D".
- Never log an email address or a phone number (log ids instead).
- Never run `test/repo.supabase.test.ts` against production. Only a local or throwaway database.
- Every `/api` data route answers **404** for another account's id (never 403: don't reveal that the row exists).
- Text the user sees is short, plain English.
- Values fixed by the spec: new accounts get `NEW_ACCOUNT_CALL_MINUTES` (default **0**) minutes; Mehmet's account **15**; at most **5** people per account; "Ask again" at most once per **24 hours**; at most **3** test calls per account per local day; password rules: at least 8 characters, one capital letter, one number, one special character.
- Commit after each task on branch `accounts-phase1`. Never push. Never merge to main.

## Review Focus

1. **Mehmet's own login after the move** must land in his existing account: the carer row made by the migration matches his Supabase user id, so no new account and no approval message. (Test in Task 4.)
2. **Auth redirects and hash routes.** The email-confirm link, the password-reset link and the Google return must end logged in on the right screen, not on a broken `#access_token=...` hash. (Test in Task 7.)
3. **Missing or bad `X-Timezone` header** on the first request must fall back to `DEFAULT_TIMEZONE`, never a 500. (Test in Task 4.)
4. **Approve pressed twice, or Approve after Reject:** status and emails don't change; at most one email per account, ever. (Test in Task 5.)
5. **Month start for call minutes is in the account's timezone:** a call at 2026-12-31T21:30Z counts in January for an `Asia/Dubai` account. (Test in Task 3.)

---

## File structure

| File | Responsibility |
| --- | --- |
| `src/types.ts` | `Account`, `Carer`, `CallConsent`, `AccountRepo`, `Repo` (system), `Mailer`; `accountId` on rows |
| `src/repo/memory.ts` | in-memory `Repo` + `forAccount` (tests, dev mode) |
| `src/repo/supabase.ts`, `src/repo/mappers.ts` | production `Repo` + `forAccount` |
| `supabase/migrations/20261221000000_accounts.sql` | migration 1 (accounts, carers, account_id, pair links, consent) |
| `supabase/migrations/20261222000000_drop_account_defaults.sql` | migration 2 (Task 10, after go-live) |
| `src/http/session.ts` (new) | `/api` login middleware: token → carer → account (creates it on first login), status gate |
| `src/accounts/approval.ts` (new) | approval message to the operator, Approve / Reject handling, approval emails |
| `src/email/resend.ts` (new) | `ResendMailer` |
| `src/consent.ts` (new) | ask the consent question, handle Yes / No |
| `src/http/admin.ts` | routes use only `c.get('repo')` (an `AccountRepo`) |
| `src/engine/tick.ts`, `src/confirm.ts`, `src/domain/ladder.ts` | per-account minutes and alerts, consent check |
| `src/telegram/webhook.ts`, `src/telegram/callbacks.ts`, `src/domain/messages.ts` | new buttons and texts |
| `web/src/auth/*` (new) | SignIn, CreateAccount, CheckEmail, ForgotPassword, ResetPassword, AccountStatus screens |
| `test/cross-account.test.ts` (new) | the A-vs-B attack suite over every route |

---

### Task 1: Accounts in the data layer (types + memory repo)

**Files:**
- Modify: `src/types.ts`, `src/repo/memory.ts`, `src/fakes.ts`, `test/repo-contract.ts`, `test/repo.memory.test.ts` (or wherever the memory contract runs), every caller that stops compiling (`src/engine/*.ts`, `src/confirm.ts`, `src/telegram/*.ts`, `src/elevenlabs/webhook.ts`, `src/http/admin.ts`, `src/dev-seed.ts`) and every test that creates rows.
- Delete: `src/http/signups.ts`, `test/signups.test.ts` (waiting list, change 2).

**Interfaces:**
- Produces (exact, later tasks use these names):
```ts
export type AccountStatus = 'pending' | 'approved' | 'rejected';
export interface Account { id: string; name: string; callMinutesPerMonth: number; timezone: string; status: AccountStatus; statusAt: Date | null; createdAt: Date }
export interface Carer { id: string; accountId: string; authUserId: string; email: string; role: 'owner' | 'member' }
export type CallConsent = 'none' | 'asked' | 'yes' | 'no';
// Person gains: accountId, callConsent: CallConsent, callConsentAt: Date | null, callConsentAskedAt: Date | null
// Medicine, ScheduleRow, Dose, Reminder, AlertContact, EventRow gain: accountId: string
// NewDose and NewReminder gain accountId (the engine copies it from the schedule context / person).
export interface NewAccount { authUserId: string; email: string; name: string; timezone: string; callMinutesPerMonth: number; status: AccountStatus }

/** Locked to one account. The only repo admin routes ever see. */
export interface AccountRepo {
  readonly accountId: string;
  getAccount(): Promise<Account>;
  listPeople(): Promise<Person[]>; getPerson(id: string): Promise<Person | null>;
  createPerson(input: NewPerson): Promise<Person>; updatePerson(id: string, patch: PersonPatch): Promise<Person | null>;
  countPeople(): Promise<number>;
  listAlertContacts(): Promise<AlertContact[]>; getAlertContact(id: string): Promise<AlertContact | null>;
  createAlertContact(input: { name: string }): Promise<AlertContact>; deleteAlertContact(id: string): Promise<boolean>;
  setLinkToken(target: { kind: 'person' | 'alert_contact'; id: string }, token: string, expiresAt: Date): Promise<boolean>;
  listMedicines(personId: string): Promise<Medicine[]>; getMedicine(id: string): Promise<Medicine | null>;
  createMedicine(input: NewMedicine): Promise<Medicine>; updateMedicine(id: string, patch: MedicinePatch): Promise<Medicine | null>;
  listSchedules(medicineId: string): Promise<ScheduleRow[]>; getSchedule(id: string): Promise<ScheduleRow | null>;
  createSchedule(input: NewSchedule): Promise<ScheduleRow>; updateSchedule(id: string, patch: SchedulePatch): Promise<ScheduleRow | null>;
  listActiveScheduleContexts(): Promise<ScheduleContext[]>;
  listDosesBetween(from: Date, to: Date): Promise<Dose[]>; getDose(id: string): Promise<Dose | null>;
  listEvents(doseId: string): Promise<EventRow[]>;
  addEvent(e: { doseId?: string | null; type: EventType; payload?: unknown }): Promise<void>;
  countEventsSince(type: EventType, since: Date): Promise<number>;
  callSecondsSince(since: Date): Promise<number>;
}

/** System view: engine and webhooks, across accounts. */
export interface Repo {
  forAccount(accountId: string): AccountRepo;
  // accounts
  createAccountWithOwner(input: NewAccount): Promise<{ account: Account; carer: Carer; created: boolean }>;
  findCarerByAuthUserId(authUserId: string): Promise<Carer | null>;
  findOwnerByEmail(email: string): Promise<{ account: Account; carer: Carer } | null>;
  getAccount(id: string): Promise<Account | null>;
  /** Changes status only while 'pending'. Returns the updated account, or null if it was not pending (or unknown). */
  decideAccount(id: string, decision: 'approved' | 'rejected', at: Date): Promise<Account | null>;
  // unchanged engine/webhook methods (by id, across accounts):
  getPerson, getMedicine, getSchedule, updatePerson, updateSchedule, listActiveScheduleContexts,
  insertDoses, listPendingDosesDue, listDosesBetween, getDoses, updateDose, deleteFuturePendingDoses,
  createReminder, updateReminder, getReminder, findReminderByConversationId, consumeLinkToken;
  listAlertContacts(accountId: string): Promise<AlertContact[]>;
  callSecondsSince(accountId: string, since: Date): Promise<number>;
  addEvent(e: { accountId: string; doseId?: string | null; type: EventType; payload?: unknown }): Promise<void>;
  listEvents(doseId: string): Promise<EventRow[]>;
}
```
- Removed from `Repo`: `listPeople`, `createPerson`, `createMedicine`, `createSchedule`, `createAlertContact`, `deleteAlertContact`, `setLinkToken`, `findPersonByChatId` (unused), `addSignup`, `listSignups`, and the account-less `listAlertContacts()` / `callSecondsSince(since)`.
- New `EventType` values: `'test_call'`, `'consent_asked'`, `'consent_answer'`, `'account_decided'`.
- `LinkTarget` gains `accountId: string`.
- Test helper in `src/fakes.ts`: `seedAccount(repo: Repo, over?: Partial<NewAccount>): Promise<{ account: Account; carer: Carer; repo: AccountRepo }>`. Defaults: `authUserId` random, `email` `owner-<n>@example.com`, `name` `demo`, `timezone` `Asia/Dubai`, `callMinutesPerMonth` 15, `status` `approved`.

- [ ] **Step 1: Write the failing contract tests** in `test/repo-contract.ts` (they run for both repos):
  - `forAccount(B).getPerson(idOfA)` → `null`; same for `getMedicine`, `getSchedule`, `getDose`, `getAlertContact`; `listPeople()` of B has none of A's rows.
  - `forAccount(B).updatePerson(idOfA, {name:'x'})` → `null`, and A's row is unchanged. Same for medicine, schedule. `deleteAlertContact(idOfA)` → `false`, row still there. `setLinkToken({kind:'person', id: idOfA}, …)` → `false`.
  - `forAccount(B).createMedicine({ personId: idOfA, nickname: 'x' })` rejects (throws). Same for `createSchedule` with A's medicine id.
  - `createAccountWithOwner` twice with the same `authUserId` → second call returns `created: false` and the same account id; `findCarerByAuthUserId` finds it.
  - `decideAccount(id, 'approved', at)` on a pending account → status `approved`, `statusAt` = at; a second call (either decision) → `null`, status unchanged.
  - `callSecondsSince(A, since)` ignores B's call seconds. `listAlertContacts(A)` has none of B's.
  - The same Telegram chat id can be linked as a person in A and in B (`consumeLinkToken` succeeds in both); linking it to a second person in the **same** account rejects.
  - `countEventsSince('test_call', since)` counts only this account's events.
  - A new person starts with `callConsent: 'none'`, `callConsentAt: null`, `callConsentAskedAt: null`.
- [ ] **Step 2: Run** `npx vitest run test/repo.memory.test.ts` — Expected: FAIL (types and methods missing).
- [ ] **Step 3: Implement** the types in `src/types.ts` and `MemoryRepo.forAccount` / account methods in `src/repo/memory.ts`. `forAccount` returns an object whose every read filters by `accountId`, every create sets it, every update/delete matches `id` and `accountId`. Creates of children check the parent belongs to the same account (throw `Error('parent not in account')`), like the database pair links will.
- [ ] **Step 4: Make every caller compile with today's behaviour:** engine copies `accountId` into `insertDoses` (from the schedule context's person), `createReminder` (from the person) and `addEvent` (from the dose/person). Alerts use `listAlertContacts(person.accountId)`. `admin.ts` gets a **temporary** middleware: the account = `findOwnerByEmail(config.adminEmail)` (today's single-admin login), and every route uses `c.get('repo')` instead of `deps.repo` (Task 4 replaces only the middleware). Remove the waiting-list route and files (change 2). `dev-seed.ts` creates one approved account (owner email = `config.adminEmail`, `authUserId` `dev-user`) and seeds into it. Update existing tests to create rows through `seedAccount(...).repo`.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: all pass (the 37 Supabase contract tests stay skipped).
- [ ] **Step 6: Commit** `git commit -m "Accounts in the data layer: AccountRepo via forAccount, accountId on every row (memory repo)"`

### Task 2: Supabase: migration 1 and the production repo

**Files:**
- Create: `supabase/migrations/20261221000000_accounts.sql`, `test/migration-accounts.test.ts` (runs only with `SUPABASE_TEST_URL`/`SUPABASE_TEST_SERVICE_KEY` or a local `DATABASE_URL`, skipped otherwise)
- Modify: `src/repo/supabase.ts`, `src/repo/mappers.ts`, `test/mappers.test.ts`

**Interfaces:**
- Consumes: Task 1's `Repo` / `AccountRepo` / row types (implement exactly the same contract).

- [ ] **Step 1: Write the migration SQL**, in one transaction, following spec "Moving the live data" step 1, with these fixed choices:
  - `accounts` and `carers` as in the spec (`carers.account_id … references accounts(id) on delete cascade`), plus `alter table … enable row level security` on both (no policies, like every other table).
  - Operator account: `name 'Pillena'`, `call_minutes_per_month 15`, `timezone 'Asia/Dubai'`, `status 'approved'`, `status_at now()`. Its owner carer: `auth_user_id` and `email` from **the only row** of `auth.users`; a `DO` block raises `exception 'Expected exactly one login in auth.users, found %'` when the count is not 1. No email literal in the file.
  - `account_id uuid not null references accounts(id) on delete cascade` on `people, medicines, schedules, doses, reminders, events, alert_contacts`, with a temporary default = the operator account id (set with `execute format(... %L ...)` inside the `DO` block), backfilled, then `not null`; an index on each.
  - `unique (id, account_id)` on `people, medicines, schedules, doses`; pair foreign keys exactly as the spec lists, `on delete cascade`.
  - Drop the global `unique (telegram_chat_id)` on `people` and `alert_contacts`; add `unique (account_id, telegram_chat_id)` on both.
  - `people`: `call_consent text not null default 'none' check (call_consent in ('none','asked','yes','no'))`, `call_consent_at timestamptz`, `call_consent_asked_at timestamptz`; then `update people set call_consent = 'yes', call_consent_at = now()`.
  - `doses.missed_reason` check: drop and re-add with `'no_answer','no_call_minutes','no_call_consent','calls_off','quiet_hours'`.
- [ ] **Step 2: Write the failing tests:** `test/mappers.test.ts` covers the new columns (`account_id`, `call_consent*`, account and carer rows). `test/migration-accounts.test.ts` (skipped without a test database) checks: every old row gets the operator account; every existing person has `call_consent = 'yes'`; an insert without `account_id` (old code path) still works; the migration fails when `auth.users` has 2 rows.
- [ ] **Step 3: Run** `npx vitest run test/mappers.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement** `SupabaseRepo.forAccount` and the account methods. Every `AccountRepo` query adds `.eq('account_id', accountId)`; updates match `id` and `account_id`; a missing row returns `null` / `false`. `createAccountWithOwner`: insert the account, then the carer; on unique violation `23505` for `auth_user_id`, delete the new account and return the existing carer's account with `created: false`.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: pass. If a local database is available (`supabase start`, needs Docker), apply the migration there and run the Supabase contract + migration tests with its URL and key; otherwise write in the task report that they were not run.
- [ ] **Step 6: Commit** `git commit -m "Migration 1 (accounts, account_id, pair links, call consent) and the Supabase AccountRepo"`

### Task 3: Engine per account and the consent check

**Files:**
- Modify: `src/domain/ladder.ts`, `src/engine/tick.ts`, `src/confirm.ts`, `src/domain/messages.ts`
- Test: `test/ladder.test.ts`, `test/tick.test.ts`, `test/confirm.test.ts`, `test/messages.test.ts`

**Interfaces:**
- Consumes: Task 1 (`Repo.getAccount`, `listAlertContacts(accountId)`, `callSecondsSince(accountId, since)`).
- Produces: `MissedReason = 'no_answer' | 'no_call_minutes' | 'no_call_consent' | 'calls_off'`; `LadderContext = { callsOn: boolean; callMinutesLeft: number; callConsent: boolean }` (`callsOn` = `account.callMinutesPerMonth > 0`).

- [ ] **Step 1: Write the failing tests:**
  - ladder: at the call step, `callsOn: false` → `{ type: 'mark_missed', reason: 'calls_off' }` (checked first); `callConsent: false` → `{ type: 'mark_missed', reason: 'no_call_consent' }` (checked before minutes); `callConsent: true` and minutes left → `{ type: 'call' }`.
  - tick: an account with `callMinutesPerMonth: 0` and a person with consent `yes` → no call; the dose is missed with `calls_off`, and the alert text contains `no call: calls are not on for this family`.
  - tick: a missed dose in account A alerts only A's linked contacts; B's contacts get nothing.
  - tick: A has used all its 2 minutes, B has 15 → B's due call starts, A's dose is marked missed with `no_call_minutes`.
  - tick: month start in the account timezone — an `Asia/Dubai` account with a call of 600 s created at `2026-12-31T21:30:00Z`: at `2027-01-01T06:00:00Z` the used minutes this month are 10.
  - tick: a person with `callConsent` `none`, `asked` or `no` is not called; the dose is missed with `no_call_consent`, and the alert text contains `no call: the person has not agreed to calls yet`.
  - confirm: the "took it after all" alert goes only to the dose's account contacts.
  - doses made by generate and the block notices keep their account (`accountId` of new doses and events = the schedule's account).
- [ ] **Step 2: Run** `npx vitest run test/ladder.test.ts test/tick.test.ts test/confirm.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** In `runTick`, compute minutes left per account lazily (cache by account id): `account.callMinutesPerMonth - callSecondsSince(account.id, monthStartIn(account.timezone)) / 60`. Pass `callConsent: person.callConsent === 'yes'`. Add to `REASON_TEXT`: `no_call_consent` → `no answer to the messages; no call: the person has not agreed to calls yet`, and `calls_off` → `no answer to the messages; no call: calls are not on for this family`. Remove `config.callMinutesPerMonth` and `CALL_MINUTES_PER_MONTH` (the account column replaces them; update `env.ts`, `fakes.ts`, `.env.example`, `test/env.test.ts`).
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Engine per account: minutes and alerts per account, no call without consent"`

### Task 4: Login session, new accounts, `/api/me`, the status gate, limits

**Files:**
- Create: `src/http/session.ts`, `test/session.test.ts`
- Modify: `src/types.ts` (`AuthVerifier`), `src/http/auth.ts`, `src/fakes.ts` (`FakeAuth`), `src/http/admin.ts`, `src/env.ts`, `test/admin.test.ts`, `test/env.test.ts`

**Interfaces:**
- Produces:
  - `AuthVerifier.verify(token): Promise<{ userId: string; email: string; provider: 'email' | 'google' } | null>` (`provider` from the Supabase user's `app_metadata.provider`; anything not `google` is `email`).
  - `FakeAuth(users: Record<string, { userId: string; email: string; provider?: 'email' | 'google' }>)`: a token maps to a user. Dev mode uses `{ dev: { userId: 'dev-user', email: config.adminEmail } }`.
  - `AppConfig` gains `approvalRequired: boolean` (`APPROVAL_REQUIRED`, default `true`; only `false`/`0` turn it off) and `newAccountCallMinutes: number` (`NEW_ACCOUNT_CALL_MINUTES`, default `0`, a number ≥ 0).
  - `sessionMiddleware(deps: Deps, hooks: { onNewAccount(account: Account, carer: Carer, provider: 'email' | 'google'): Promise<void> })` — Hono middleware. Sets `c.set('repo', AccountRepo)` and `c.set('account', Account)`.
  - Route `GET /api/me` → `{ email: string; account: { id, name, status, timezone, callMinutesPerMonth } }`, allowed in every status.
  - Constant `MAX_PEOPLE_PER_ACCOUNT = 5` in `src/http/admin.ts`.
- Consumes: Task 1 repo methods.

- [ ] **Step 1: Write the failing tests** (`test/session.test.ts`, with `FakeAuth` and `MemoryRepo`):
  - no token / bad token → 401 `{ error: 'Please sign in.' }`.
  - first request of an unknown user with `X-Timezone: Europe/Berlin` → creates one account (`status 'pending'`, `timezone 'Europe/Berlin'`, `callMinutesPerMonth 0`, `name` = the part of the email before `@`) and one owner carer; `onNewAccount` called once with provider.
  - a second request reuses it; two first requests at the same time (`Promise.all`) make one account and one `onNewAccount` call.
  - missing or invalid `X-Timezone` (`'Mars/Olympus'`) → account timezone = `config.defaultTimezone`; never 500.
  - **Mehmet's login:** a carer that already exists (seeded like the migration does, account `approved`) → that account, no new account, no `onNewAccount`.
  - pending and rejected: `GET /api/people` → 403 `{ error: 'Your account is waiting for approval.', status: 'pending' }` / `{ error: 'Your sign-up was not accepted.', status: 'rejected' }`; `GET /api/me` → 200 with the status.
  - `approvalRequired: false` → the new account is `approved` at once and `onNewAccount` is **not** called.
  - `/api/public-config` still needs no token.
  - admin: a 6th `POST /api/people` in one account → 400 `{ error: 'An account can have at most 5 people.' }`.
  - admin: `/doses`, `/calendar`, `/usage` use the account timezone and `account.callMinutesPerMonth` (`/usage` → `callMinutesLimit` = the account's value).
  - Structural: the text of `src/http/admin.ts` does not match `/deps\.repo|\{\s*repo\b[^}]*\}\s*=\s*deps/`.
- [ ] **Step 2: Run** `npx vitest run test/session.test.ts test/admin.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `session.ts` and replace Task 1's temporary middleware with it. `ADMIN_EMAIL` no longer limits who can log in (spec "Who is calling"). Register `onNewAccount` in `buildApp` from `src/accounts/approval.ts` (Task 5); until Task 5, `buildApp` passes a hook that only logs `New account` with the account id.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Login session: account per login, /api/me, pending/rejected gate, 5-people limit, account timezone"`

### Task 5: Approval on Telegram and approval emails

**Files:**
- Create: `src/accounts/approval.ts`, `src/email/resend.ts`, `test/approval.test.ts`, `test/resend.test.ts`
- Modify: `src/types.ts` (`Mailer`, `Deps.mailer`), `src/fakes.ts` (`FakeMailer`), `src/domain/messages.ts` (texts + callback parsing), `src/telegram/callbacks.ts`, `src/env.ts`, `src/main.ts`, `src/server.ts`

**Interfaces:**
- Produces:
  - `interface Mailer { send(msg: { to: string; subject: string; text: string; html: string }): Promise<void> }` (throws on failure); `Deps.mailer: Mailer`.
  - `ResendMailer({ apiKey: string | null; from?: string; fetch? })` — `POST https://api.resend.com/emails` with `Authorization: Bearer <key>`, body `{ from, to: [to], subject, text, html }`; default `from` = `Pillena <hello@pillena.com>`; with no key it throws `Error('Email is not set up (RESEND_API_KEY)')`; uses `withTimeout(fetch, 15_000)`; never logs the key or the address.
  - `FakeMailer` with `sent: Array<msg>` and `failNext: boolean`.
  - `RESEND_API_KEY` is an **optional** secret (a missing key makes every approval email "fail", which the flow already handles; the server still starts).
  - `notifyNewAccount(account: Account, carer: Carer, provider: 'email' | 'google', deps: Deps): Promise<void>` — the `onNewAccount` hook.
  - `handleAccountDecision(q: { id: string; data: string; chatId: number; messageId: number }, deps: Deps): Promise<void>`.
  - Callback data `ap:<accountId>` (Approve) and `rj:<accountId>` (Reject). `parseCallback` returns a union: `{ kind: 'taken' | 'later'; reminderId: number } | { kind: 'approve' | 'reject'; accountId: string } | { kind: 'consent_yes' | 'consent_no'; personId: string }` (consent kinds are used in Task 6; parse them here: `cy:<personId>`, `cn:<personId>`).
- Consumes: Task 4's `onNewAccount` hook; `Repo.findOwnerByEmail`, `decideAccount`, `listAlertContacts(accountId)`.

- [ ] **Step 1: Write the failing tests:**
  - a new account → each linked alert contact of the operator account (owner email = `config.adminEmail`) gets one message `New Pillena sign-up: b@example.com (Google). Approve?` (or `(email)`) with buttons `Approve` (`ap:<id>`) / `Reject` (`rj:<id>`).
  - no operator account, or no linked contact → no message, a warning log without the email, account stays `pending`.
  - Approve from an operator contact chat → account `approved`; one email to the carer: subject `Your Pillena account is ready`, text `Good news: your Pillena account is approved. Log in at https://pillena.com to add the first person you care for.`; the Telegram message is edited to `✅ Approved: b@example.com`.
  - Reject → `rejected`; email subject `About your Pillena sign-up`, text `Thanks for your interest in Pillena. We can't open an account for you right now.`; message edited to `❌ Rejected: b@example.com`.
  - email fails (`FakeMailer.failNext`) → status still changes; message edited to `✅ Approved: b@example.com. The email failed — tell them yourself.`; error logged without the address.
  - a second press (Approve or Reject) after a decision → no status change, no email, the press is answered `Already decided.`.
  - a press from a chat that is not an operator alert contact → ignored (no change, no email).
  - `ResendMailer`: sends the right request; a non-2xx answer throws `Resend send failed (HTTP 422)`; no key → throws without calling fetch.
  - the HTML body contains the same sentence as the text body, in Pillena's colour `#5a2a3c` for the heading.
- [ ] **Step 2: Run** `npx vitest run test/approval.test.ts test/resend.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; route `ap:`/`rj:` presses in `callbacks.ts` to `handleAccountDecision`; answer the callback query before slow work (like Taken today).
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Approval: Telegram Approve/Reject for new accounts, emails through Resend"`

### Task 6: Call consent and safe test calls

**Files:**
- Create: `src/consent.ts`, `test/consent.test.ts`
- Modify: `src/telegram/webhook.ts`, `src/telegram/callbacks.ts`, `src/domain/messages.ts`, `src/http/admin.ts`, `test/admin.test.ts`, `test/telegram-webhook.test.ts`

**Interfaces:**
- Produces:
  - `askConsent(person: Person, deps: Deps): Promise<boolean>` — sends the question if the person is linked; sets `callConsent 'asked'`, `callConsentAskedAt = now`; adds a `consent_asked` event; returns false if not linked.
  - `handleConsentAnswer(q: { id: string; data: string; chatId: number; messageId: number }, deps: Deps): Promise<void>`.
  - Texts in `messages.ts`: `consentQuestion(phone: string)` = `Pillena may call you at ${phone} if you miss a dose. Is that OK?` with buttons `Yes` (`cy:<personId>`) / `No` (`cn:<personId>`); `CONSENT_YES = 'Thanks! Pillena may call you if you miss a dose.'`; `CONSENT_NO = "OK. Pillena won't call you. Telegram reminders still come."`
  - Routes: `POST /api/people/:id/ask-consent` → 200 `{ ok: true }`; 400 `{ error: 'You can ask again tomorrow.' }` within 24 h of `callConsentAskedAt`; 400 `{ error: 'Link Telegram first.' }` if not linked. `POST /api/test/call` takes `{ personId }` (no free phone number).
- Consumes: Task 5's `parseCallback` consent kinds.

- [ ] **Step 1: Write the failing tests:**
  - linking a person (`/start <token>`) → linked message, then exactly one consent question; a person already at `yes` is not asked.
  - Yes from the person's own chat → `yes`, `callConsentAt` set, reply `CONSENT_YES`, message edited without buttons; No → `no`, reply `CONSENT_NO`.
  - a consent button pressed from another chat → ignored, consent unchanged.
  - `PATCH /api/people/:id` with a new phone → consent `none` and the question is sent again (if linked); a patch without a phone change keeps consent.
  - ask-consent: works once; a second call within 24 h → 400 `You can ask again tomorrow.`; after 24 h → works.
  - test call: another account's person → 404; an account with `callMinutesPerMonth: 0` → 400 `Calls are not on for this family.` (checked first); consent not `yes` → 400 `This person has not agreed to calls yet.`; no minutes left → 400 `No call minutes left this month.`; the 4th call in one local day (account timezone) → 400 `Only 3 test calls a day.`; a successful call adds a `test_call` event and calls the person's own phone.
- [ ] **Step 2: Run** `npx vitest run test/consent.test.ts test/admin.test.ts test/telegram-webhook.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Call consent: Yes/No on Telegram before any call; test calls only to consenting people"`

### Task 7: Web: sign-in, create account, reset password, account status

**Files:**
- Create: `web/src/auth/SignIn.tsx`, `CreateAccount.tsx`, `CheckEmail.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, `AccountStatus.tsx`, `passwordRules.ts`, and a test per page in `web/src/auth/`
- Modify: `web/src/App.tsx`, `web/src/api.ts`, `web/src/App.test.tsx`, `web/src/App.session.test.tsx`
- Delete: `web/src/Login.tsx`, `web/src/Login.test.tsx`, `web/src/SignUp.tsx`, `web/src/SignUp.test.tsx`

**Interfaces:**
- Consumes: `GET /api/me` and the 403 `{ status }` answer (Task 4); `/api/public-config`.
- Produces: hash routes `#/login`, `#/signup`, `#/check-email`, `#/forgot`, `#/reset`. `api.ts` sends `X-Timezone: Intl.DateTimeFormat().resolvedOptions().timeZone` on every request and exposes `me()`.
- Model pages: `~/Desktop/Projects/hookai-analyzer/src/pages/SignIn.tsx`, `SignUp.tsx`, `CheckEmail.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx` — restyle in Pillena's look (`web/src/styles.css`).
- Auth flow: create the Supabase client with `auth: { flowType: 'pkce' }` so redirects come back as `?code=…` (a query string), not a `#access_token=…` hash that breaks hash routing. Redirect URLs: sign-up `${origin}/?auth=confirmed`, reset `${origin}/?auth=reset`, Google `${origin}/`. After the session is read, `history.replaceState` removes the query; `?auth=reset` (or the `PASSWORD_RECOVERY` event) opens `#/reset`.

- [ ] **Step 1: Write the failing tests** (fake Supabase client, like today's `Login.test.tsx`):
  - CreateAccount: calls `signUp({ email, password, options: { emailRedirectTo: origin + '/?auth=confirmed' } })` and then shows the Check-your-email screen; a password breaking a rule is refused before any call and that rule shows as not met; the two passwords must match; "Continue with Google" calls `signInWithOAuth({ provider: 'google', options: { redirectTo: origin + '/' } })`; "email already used" shows `This email already has an account. Sign in instead.`
  - SignIn: `signInWithPassword`; wrong password → `Wrong email or password.`; unconfirmed email → `Please confirm your email first. Check your inbox.`; links to Forgot password and Create an account.
  - ForgotPassword: `resetPasswordForEmail(email, { redirectTo: origin + '/?auth=reset' })` then a "Check your email" note. ResetPassword: `updateUser({ password })` with the same rules.
  - App: `/api/me` status `pending` → `Thanks for signing up. Your account is waiting for approval. We'll email you as soon as it's decided.`; `rejected` → `Sorry, your sign-up was not accepted.`; both screens have Log out. A 403 with `{ status }` from any call shows the same screens.
  - App: loading with `?auth=reset` opens the reset page and removes the query from the address.
  - No file in `web/src` calls `signInWithOtp` or `verifyOtp` (a text search test).
  - Landing "Sign up" still opens `#/signup`, which is now Create an account.
  - Dev mode keeps one button `Sign in (dev mode)`.
- [ ] **Step 2: Run** `npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --config web/vite.config.ts && npm run typecheck:web` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Web: sign in, create account (email or Google), reset password, waiting-for-approval screens"`

### Task 8: Web: consent on People, safe test call, empty account, landing copy

**Files:**
- Modify: `web/src/People.tsx`, `web/src/PersonDetail.tsx`, `web/src/Settings.tsx`, `web/src/Today.tsx`, `web/src/Landing.tsx`, `web/src/types.ts`, their tests

**Interfaces:**
- Consumes: Person fields `callConsent`, `telegramChatId`; `POST /api/people/:id/ask-consent`; `POST /api/test/call { personId }` (Task 6).

- [ ] **Step 1: Write the failing tests:**
  - each person shows `Calls: agreed` / `Calls: waiting for answer` / `Calls: said no` / `Calls: not asked`; a person without Telegram shows `Not on Telegram: Pillena can't ask, so it never calls.`
  - "Ask again" posts to ask-consent and shows the server's error text when refused; it is hidden for `yes` and for people without Telegram.
  - Settings "Call me now": a select of the account's people whose consent is `yes`; with none, the text `Nobody has agreed to calls yet.` and the button is disabled; when `/api/me` shows `callMinutesPerMonth: 0`, the section shows only `Calls are not on for this family yet. Reminders and alerts work on Telegram.`; the request sends `{ personId }`.
  - An account with no people: the overview shows one next step `Add the first person you care for` linking to `#/people`.
  - Landing: the two "Join the list" lines become `Free to start. Every new account is checked by hand.`; every sign-up button opens `#/signup` (now Create an account).
- [ ] **Step 2: Run** `npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --config web/vite.config.ts && npm run typecheck:web` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Web: call consent per person, test call to consenting people only, empty-account start"`

### Task 9: The cross-account attack suite

**Files:**
- Create: `test/cross-account.test.ts`

**Interfaces:**
- Consumes: everything above. Two approved accounts A and B via `seedAccount`, each with a person (linked), medicine, schedule, doses, a reminder and a linked alert contact; `FakeAuth` tokens `a` and `b`.

- [ ] **Step 1: Write the suite.** For **every** route in `src/http/admin.ts` (the test lists the routes it covers and fails if `admin.ts` has a route not in that list — parse `app.(get|post|patch|delete)('…')` from the file text):
  - B's token with A's ids → 404, and A's rows are unchanged afterwards.
  - B's list routes (`/people`, `/alert-contacts`, `/doses`, `/calendar`, `/people/:id/medicines` with B's own id) contain none of A's ids or names.
  - B's creates never create rows in A.
  - Engine: one tick with both accounts due → A's alert goes only to A's contact chat, B's only to B's; the same Telegram chat linked as a person in A and in B → pressing Taken on A's reminder confirms only A's dose.
- [ ] **Step 2: Run** `npx vitest run test/cross-account.test.ts` — Expected: PASS. Any failure is a real leak: fix the route or repo (with its own failing test first), never the suite.
- [ ] **Step 3: Commit** `git commit -m "Cross-account suite: every admin route attacked from another account"`

### Task 10: Dev mode, docs, runbook, migration 2

**Files:**
- Modify: `src/dev-seed.ts`, `src/main.ts`, `.env.example`, `docs/SETUP.md`, `docs/DEPLOY.md`, `README.md` (Host-it-yourself: Resend, Google, approval), `CONTRIBUTING.md` if needed
- Create: `docs/RUNBOOK-PHASE1.md`, `supabase/migrations/20261222000000_drop_account_defaults.sql` (**kept out of the branch until go-live**: write it in the runbook as a code block, and add the file only in the go-live step, because `supabase db push` would apply it together with migration 1)

- [ ] **Step 1:** Dev mode: `FakeAuth` with `dev` (the seeded approved operator) and `dev-b` (`b@example.com`, new → pending); the dev login page shows both buttons (`Sign in (dev mode)`, `Sign in as a new user (dev mode)`). Test: `test/server.test.ts` — `dev-b` gets 403 pending, `dev` gets people.
- [ ] **Step 2:** `.env.example` and docs: `APPROVAL_REQUIRED`, `NEW_ACCOUNT_CALL_MINUTES`, `RESEND_API_KEY`; remove `CALL_MINUTES_PER_MONTH`.
- [ ] **Step 3:** `docs/RUNBOOK-PHASE1.md`, in order:
  1. Mehmet's dashboard steps (he does them himself; no secret in chat or git): Resend account, add domain `pillena.com`, add its DNS records in Cloudflare; Supabase → Authentication: sign-up ON, Confirm email ON, minimum password 8, custom SMTP with Resend, Google provider (Google Cloud OAuth client; redirect URI `https://pvnnbzbumfrfwkvvhmhw.supabase.co/auth/v1/callback`), URL config (Site URL `https://pillena.com`, redirects `https://pillena.com/**`, `http://localhost:5173/**`, `http://localhost:3000/**`); Railway `RESEND_API_KEY`; Cloudflare Email Routing so `hello@pillena.com` forwards to his inbox (the privacy page's contact address).
  2. Mehmet checks his login still works with the old code, then sets a password with "Forgot password" (it uses the new SMTP).
  3. Backup: Supabase daily backup exists + manual `pg_dump` of the public tables.
  4. Check `open_now = 0`, then `supabase db push` (migration 1). Check: every row has the operator account; the existing people have consent `yes`.
  5. Merge and push the code; wait for `/health` to show the commit; check a reminder still flows.
  6. Add migration 2 and push it after the first real tick on the new code.
  7. The manual checks from the spec's "Done when".
  8. One SQL line to approve by hand: `update accounts set status = 'approved', status_at = now() where id = '<account id>';`
  9. One SQL line to turn calls on for a family: `update accounts set call_minutes_per_month = <n> where id = '<account id>';` (0 turns them off again).
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run typecheck:web && npx vitest run --config web/vite.config.ts && npm run build` — Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Dev mode with two users, docs for accounts and email, Phase 1 runbook"`

### Task 11: Privacy page and "Delete my account"

Spec: "Changes on 2026-12-20", items 2 and 3.

**Files:**
- Create: `web/src/Privacy.tsx`, `web/src/Privacy.test.tsx`, `test/delete-account.test.ts`
- Modify: `src/types.ts` (`Repo.deleteAccount`, `AuthAdmin`, `Deps.authAdmin`), `src/repo/memory.ts`, `src/repo/supabase.ts`, `src/fakes.ts` (`FakeAuthAdmin`), `src/http/auth.ts` (production `AuthAdmin`), `src/http/session.ts` (`/api/me` gains `isOperator`; `DELETE /api/account` allowed in every status), `src/http/admin.ts` or `session.ts` (the route), `src/elevenlabs/webhook.ts` + `src/telegram/callbacks.ts` only if a test shows a crash on a deleted reminder, `test/cross-account.test.ts` (add the route to its list), `web/src/App.tsx` (route `#/privacy`, public), `web/src/Landing.tsx` (footer link), `web/src/auth/CreateAccount.tsx` (agree line), `web/src/Settings.tsx` (link + Delete section), their tests

**Interfaces:**
- Produces:
  - `Repo.deleteAccount(accountId: string): Promise<void>` — memory: removes every row with that `accountId` (all tables, carers, the account); Supabase: one `delete from accounts where id = …` (migration 1's `on delete cascade` removes the rest).
  - `interface AuthAdmin { deleteUser(userId: string): Promise<void> }` (throws on failure); production uses `supabase.auth.admin.deleteUser`; `FakeAuthAdmin` records `deleted: string[]` and has `failNext: boolean`. `Deps.authAdmin: AuthAdmin`.
  - `GET /api/me` gains `isOperator: boolean` (true when the account's owner email = `config.adminEmail`).
  - `DELETE /api/account` with body `{ confirm: 'DELETE' }` → `200 { ok: true }`.
- Consumes: Task 4's session middleware and `/api/me`; Task 9's route list.

- [ ] **Step 1: Write the failing server tests** (`test/delete-account.test.ts`):
  - account B (approved, with a person, medicine, schedule, doses, a reminder, events, an alert contact) deletes itself → every B row is gone, A's rows are all still there, `FakeAuthAdmin.deleted` = `[B's userId]`.
  - body without `confirm: 'DELETE'` (missing, `'delete'`, `'yes'`) → 400 `{ error: 'Type DELETE to confirm.' }`, nothing deleted.
  - the operator account → 400 `{ error: "This account can't be deleted here." }`, nothing deleted, no `deleteUser`.
  - a `pending` and a `rejected` account can delete themselves (no 403).
  - `deleteUser` fails → rows are still deleted, answer 200, an error log with the account id (no email).
  - after delete, a tick has nothing to send for B, and a Telegram button press or an ElevenLabs webhook for B's old reminder id is ignored without an error.
  - the same token after delete → a brand-new pending account (that is fine: the login was only kept because `deleteUser` failed).
  - `GET /api/me` → `isOperator: true` for the operator, `false` for others.
- [ ] **Step 2: Write the failing web tests:**
  - `#/privacy` renders without login and contains the headings `What we store`, `Why`, `Who processes it`, `How long we keep it`, `How to delete it`, `Contact`, and the names `Supabase`, `Railway`, `Telegram`, `Twilio`, `ElevenLabs`, `Resend`, and `hello@pillena.com`.
  - Landing footer and Settings have a `Privacy` link to `#/privacy`; Create an account shows `By creating an account you agree to the privacy page.` with the link.
  - Settings, non-operator: a `Delete my account` section; the button stays disabled until the box holds exactly `DELETE`; pressing it sends `DELETE /api/account` with `{ confirm: 'DELETE' }`, then signs out and goes to the landing page; a server error shows its text.
  - Settings, operator (`isOperator: true`): no Delete section.
- [ ] **Step 3: Run** `npx vitest run test/delete-account.test.ts && npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 4: Implement.** Privacy text: the spec's item 2, in short plain sentences; no personal name or home address. Delete order: rows first (`repo.deleteAccount`), then `authAdmin.deleteUser`, so a failed login delete never leaves health data behind. Add `DELETE /api/account` to the cross-account suite's route list (B can only ever delete B).
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run typecheck:web && npx vitest run --config web/vite.config.ts` — Expected: all pass.
- [ ] **Step 6: Commit** `git commit -m "Privacy page and Delete my account (the operator account can't be deleted)"`

---

## After all tasks

- Final whole-branch review (most capable model) with this plan's Review Focus, then a `security-reviewer` pass on the branch diff (auth, data separation, secrets, email).
- Show Mehmet the new screens (sign-in, create account, waiting, People with consent) before going live.
- Go-live follows `docs/RUNBOOK-PHASE1.md` and needs Mehmet's OK at each outward step (his dashboard steps, the migration, the push).
