# Phase 1: Many Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Many families can sign up (email + password or Google) and use Pillena at once, with no approval step. Every account sees only its own data. New families are Telegram-only. Nobody is called without saying Yes first. Mehmet stops an abusive account in Supabase → Authentication → Users. The database already holds the AI-call plans (free / $5 / $10) for later sales; Phase 1 only reads limits from them.

**Architecture:** Approach A from the spec. The server keeps the service key. Every `/api` request gets an `AccountRepo` locked to the caller's account (`repo.forAccount(id)`). The engine and webhooks use the full `Repo` across accounts. The database enforces that child rows share their parent's `account_id` (pair foreign keys). Consent is a Telegram button. The server sends no email (Supabase sends the sign-up and reset emails).

**Tech Stack:** Node 22+, TypeScript, Hono, zod, luxon, supabase-js v2, React 19 + Vite (hash routes), Vitest, Supabase Postgres.

**Spec:** `docs/superpowers/specs/2026-12-06-accounts-phase1-design.md` (binding; its top section "Changes on 2026-12-21" wins over everything else in it). Read it before every task. This plan only adds the decisions the spec leaves open and the changes listed under "Changes since the spec".

## Changes since the spec (Mehmet, 2026-12-20 and 2026-12-21)

1. **The repo is public.** No email, phone number or real name may appear in any repo file, migration included. Migration 1 finds Mehmet's login as **the only row in `auth.users`**. It raises an error if there are 0 or 2+ rows. (Today there is exactly 1.)
2. **"Sign up" opens the real Create-an-account page.** The waiting list is removed: the `/api/signup` route, `src/http/signups.ts`, its tests, the `addSignup` / `listSignups` repo methods and the old email-only `web/src/SignUp.tsx` form. The `signups` table and its rows stay until go-live is done; then **migration 2 drops the `signups` table** (Mehmet, 2026-12-21: not needed after Phase 1). Before that, Mehmet copies the emails himself if he still wants to write to those people.
3. **Public launch is allowed.** The privacy page and "Delete my account" are part of Phase 1 (change 7, Task 10).
4. **`CALL_FROM_NUMBER`** (added 2026-12-19) stays. After linking, the person gets the linked message (with the number) first, then the consent question.
5. **New families are Telegram-only (evening change).** New accounts start on plan `free` (see change 9). An account with `callMinutesPerMonth = 0` never calls; its missed doses get the new reason `calls_off` and the alert says `no call: calls are not on for this family`. Mehmet turns calls on by moving the account to a calls plan with SQL (runbook).
6. **The `waiting list` lines on the landing page go** (they were restored this evening only so visitors could leave an email until accounts exist).
7. **Privacy page and "Delete my account"** (spec "Changes on 2026-12-20", items 2–3): Task 10.
8. **No approval system (2026-12-21).** A new login gets a working account at once. No account status, no Approve/Reject, no approval emails, no waiting screen, no 403 gate, no `APPROVAL_REQUIRED`, no `Mailer` / `RESEND_API_KEY` on the server. Mehmet gets an info-only Telegram notice per new account. **Ban user** in Supabase → the server treats the login as signed out at once (`banned_until` check). **Delete user** in Supabase → the account and all its data go (foreign key to `auth.users` + trigger). The old Task 5 (approval) is gone; tasks after it moved up by one.
9. **Plans for AI calls, database only (2026-12-21).** Spec section "Plans for AI calls — database only". New tables `plans` and `subscriptions`; `accounts.plan_id` replaces `accounts.call_minutes_per_month`; `NEW_ACCOUNT_PLAN` (default `free`) replaces `NEW_ACCOUNT_CALL_MINUTES`. In code, `Account.callMinutesPerMonth` and `Account.maxPeople` come from the plan, so the engine and routes keep their simple checks. No upgrade button, no payment logic, no repo methods for `subscriptions`.

## Global Constraints

- TDD: write the failing test, watch it fail, then write the code. `npm test`, `npm run typecheck`, `npm run typecheck:web` and `npx vitest run --config web/vite.config.ts` must pass at the end of every task.
- Never put keys, tokens, real names, real phone numbers or real emails in code, tests, docs or logs. Test data: names like "Demo" / "Ayla", phones `+97150000000x`, emails `a@example.com`, medicine nicknames like "vitamin D".
- Never log an email address or a phone number (log ids instead).
- Never run `test/repo.supabase.test.ts` against production. Only a local or throwaway database.
- Every `/api` data route answers **404** for another account's id (never 403: don't reveal that the row exists).
- Text the user sees is short, plain English.
- Values fixed by the spec: new accounts get plan `NEW_ACCOUNT_PLAN` (default **`free`**: no calls, 5 people); Mehmet's account is on plan **`super_admin`** (calls on, 15 minutes, 5 people); seeded plans exactly as the spec's table (`calls_5`: 30 min cap, 5 people, 500 cents; `calls_10`: 60 min cap, 10 people, 1000 cents); "Ask again" at most once per **24 hours**; at most **3** test calls per account per local day; password rules: at least 8 characters, one capital letter, one number, one special character.
- Commit after each task on branch `accounts-phase1`. Never push. Never merge to main.

## Review Focus

1. **Mehmet's own login after the move** must land in his existing account: the carer row made by the migration matches his Supabase user id, so no new account and no new-account notice. (Test in Task 4.)
2. **Auth redirects and hash routes.** The email-confirm link, the password-reset link and the Google return must end logged in on the right screen, not on a broken `#access_token=...` hash. (Test in Task 6.)
3. **Missing or bad `X-Timezone` header** on the first request must fall back to `DEFAULT_TIMEZONE`, never a 500. (Test in Task 4.)
4. **A banned login with a token made before the ban** must get 401 at once, not work until the token expires. And **Delete user** in Supabase must leave no rows of that account behind. (Tests in Tasks 4 and 2.)
5. **Plan limits come from the database, not from constants:** an account moved to `calls_10` by SQL can add a 6th–10th person and gets 60 minutes on the next request and the next tick, with no restart. (Tests in Tasks 3 and 4.)
6. **Month start for call minutes is in the account's timezone:** a call at 2026-12-31T21:30Z counts in January for an `Asia/Dubai` account. (Test in Task 3.)

---

## File structure

| File | Responsibility |
| --- | --- |
| `src/types.ts` | `Account`, `Carer`, `CallConsent`, `AccountRepo`, `Repo` (system); `accountId` on rows |
| `src/repo/memory.ts` | in-memory `Repo` + `forAccount` (tests, dev mode) |
| `src/repo/supabase.ts`, `src/repo/mappers.ts` | production `Repo` + `forAccount` |
| `supabase/migrations/20261221000000_accounts.sql` | migration 1 (plans, accounts, carers, subscriptions, account_id, pair links, consent) |
| `supabase/migrations/20261222000000_drop_account_defaults.sql` | migration 2 (Task 9, after go-live) |
| `src/http/session.ts` (new) | `/api` login middleware: token → carer → account (creates it on first login) |
| `src/accounts/notify.ts` (new) | info-only Telegram notice to the super admin about a new account |
| `src/consent.ts` (new) | ask the consent question, handle Yes / No |
| `src/http/admin.ts` | routes use only `c.get('repo')` (an `AccountRepo`) |
| `src/engine/tick.ts`, `src/confirm.ts`, `src/domain/ladder.ts` | per-account minutes and alerts, consent check |
| `src/telegram/webhook.ts`, `src/telegram/callbacks.ts`, `src/domain/messages.ts` | new buttons and texts |
| `web/src/auth/*` (new) | SignIn, CreateAccount, CheckEmail, ForgotPassword, ResetPassword screens |
| `test/cross-account.test.ts` (new) | the A-vs-B attack suite over every route |

---

### Task 1: Accounts in the data layer (types + memory repo)

**Files:**
- Create: `src/plans.ts` (`SEED_PLANS: Plan[]`, the spec's table).
- Modify: `src/types.ts`, `src/repo/memory.ts`, `src/fakes.ts`, `test/repo-contract.ts`, `test/repo.memory.test.ts` (or wherever the memory contract runs), every caller that stops compiling (`src/engine/*.ts`, `src/confirm.ts`, `src/telegram/*.ts`, `src/elevenlabs/webhook.ts`, `src/http/admin.ts`, `src/dev-seed.ts`) and every test that creates rows.
- Delete: `src/http/signups.ts`, `test/signups.test.ts` (waiting list, change 2).

**Interfaces:**
- Produces (exact, later tasks use these names):
```ts
export type PlanId = string; // 'free' | 'calls_5' | 'calls_10' | 'super_admin' today; rows live in the plans table
export interface Plan { id: PlanId; name: string; callsEnabled: boolean; callMinutesPerMonth: number; maxPeople: number; priceCents: number; currency: string; isPublic: boolean }
/** callMinutesPerMonth and maxPeople are read from the account's plan (callMinutesPerMonth = 0 when the plan has calls off). */
export interface Account { id: string; name: string; timezone: string; plan: Plan; callMinutesPerMonth: number; maxPeople: number; createdAt: Date }
export interface Carer { id: string; accountId: string; authUserId: string; email: string; role: 'owner' | 'member' }
export type CallConsent = 'none' | 'asked' | 'yes' | 'no';
// Person gains: accountId, callConsent: CallConsent, callConsentAt: Date | null, callConsentAskedAt: Date | null
// Medicine, ScheduleRow, Dose, Reminder, AlertContact, EventRow gain: accountId: string
// NewDose and NewReminder gain accountId (the engine copies it from the schedule context / person).
export interface NewAccount { authUserId: string; email: string; name: string; timezone: string; planId: PlanId }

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
  /** Sets the plan (used by tests and later by payments; Phase 1 has no route for it). Throws on an unknown plan id. */
  setAccountPlan(accountId: string, planId: PlanId): Promise<Account>;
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
- New `EventType` values: `'test_call'`, `'consent_asked'`, `'consent_answer'`.
- `LinkTarget` gains `accountId: string`.
- Test helper in `src/fakes.ts`: `seedAccount(repo: Repo, over?: Partial<NewAccount>): Promise<{ account: Account; carer: Carer; repo: AccountRepo }>`. Defaults: `authUserId` random, `email` `owner-<n>@example.com`, `name` `demo`, `timezone` `Asia/Dubai`, `planId` `super_admin`. The memory repo holds the four plan rows of the spec's table (exported as `SEED_PLANS` from `src/plans.ts`, which the migration test also compares against).

- [ ] **Step 1: Write the failing contract tests** in `test/repo-contract.ts` (they run for both repos):
  - `forAccount(B).getPerson(idOfA)` → `null`; same for `getMedicine`, `getSchedule`, `getDose`, `getAlertContact`; `listPeople()` of B has none of A's rows.
  - `forAccount(B).updatePerson(idOfA, {name:'x'})` → `null`, and A's row is unchanged. Same for medicine, schedule. `deleteAlertContact(idOfA)` → `false`, row still there. `setLinkToken({kind:'person', id: idOfA}, …)` → `false`.
  - `forAccount(B).createMedicine({ personId: idOfA, nickname: 'x' })` rejects (throws). Same for `createSchedule` with A's medicine id.
  - `createAccountWithOwner` twice with the same `authUserId` → second call returns `created: false` and the same account id; `findCarerByAuthUserId` finds it.
  - `getAccount` returns the plan's limits: an account on `free` → `callMinutesPerMonth 0`, `maxPeople 5`; on `calls_10` → `60` and `10`; `setAccountPlan(id, 'calls_10')` changes both at once; `setAccountPlan(id, 'gold')` rejects.
  - `callSecondsSince(A, since)` ignores B's call seconds. `listAlertContacts(A)` has none of B's.
  - The same Telegram chat id can be linked as a person in A and in B (`consumeLinkToken` succeeds in both); linking it to a second person in the **same** account rejects.
  - `countEventsSince('test_call', since)` counts only this account's events.
  - A new person starts with `callConsent: 'none'`, `callConsentAt: null`, `callConsentAskedAt: null`.
- [ ] **Step 2: Run** `npx vitest run test/repo.memory.test.ts` — Expected: FAIL (types and methods missing).
- [ ] **Step 3: Implement** the types in `src/types.ts` and `MemoryRepo.forAccount` / account methods in `src/repo/memory.ts`. `forAccount` returns an object whose every read filters by `accountId`, every create sets it, every update/delete matches `id` and `accountId`. Creates of children check the parent belongs to the same account (throw `Error('parent not in account')`), like the database pair links will.
- [ ] **Step 4: Make every caller compile with today's behaviour:** engine copies `accountId` into `insertDoses` (from the schedule context's person), `createReminder` (from the person) and `addEvent` (from the dose/person). Alerts use `listAlertContacts(person.accountId)`. `admin.ts` gets a **temporary** middleware: the account = `findOwnerByEmail(config.adminEmail)` (today's single-admin login), and every route uses `c.get('repo')` instead of `deps.repo` (Task 4 replaces only the middleware). Remove the waiting-list route and files (change 2). `dev-seed.ts` creates one account (owner email = `config.adminEmail`, `authUserId` `dev-user`) and seeds into it. Update existing tests to create rows through `seedAccount(...).repo`.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: all pass (the 37 Supabase contract tests stay skipped).
- [ ] **Step 6: Commit** `git commit -m "Accounts in the data layer: AccountRepo via forAccount, accountId on every row (memory repo)"`

### Task 2: Supabase: migration 1 and the production repo

**Files:**
- Create: `supabase/migrations/20261221000000_accounts.sql`, `test/migration-accounts.test.ts` (runs only with `SUPABASE_TEST_URL`/`SUPABASE_TEST_SERVICE_KEY` or a local `DATABASE_URL`, skipped otherwise)
- Modify: `src/repo/supabase.ts`, `src/repo/mappers.ts`, `test/mappers.test.ts`

**Interfaces:**
- Consumes: Task 1's `Repo` / `AccountRepo` / row types (implement exactly the same contract).

- [ ] **Step 1: Write the migration SQL**, in one transaction, following spec "Moving the live data" step 1, with these fixed choices:
  - `plans` first, exactly as the spec's "Plans for AI calls" section, with the four seeded rows (`insert … on conflict (id) do nothing`); `subscriptions` as the spec lists it, with `create unique index subscriptions_one_live on subscriptions(account_id) where status in ('active','past_due')`; RLS on both, no policies.
  - `accounts` as in the spec **without** `status`, `status_at` and `call_minutes_per_month`, **with** `plan_id text not null default 'free' references plans(id)`; `carers` as in the spec (`carers.account_id … references accounts(id) on delete cascade`) **plus** `auth_user_id uuid not null unique references auth.users(id) on delete cascade`; `alter table … enable row level security` on both (no policies, like every other table).
  - Trigger `carers_delete_empty_account` (after delete on `carers`, for each row): when no carer of `old.account_id` is left, `delete from accounts where id = old.account_id`. So **Delete user** in Supabase → carer gone → account gone → every child row gone by cascade (spec 2026-12-21 item 3). The function is `security definer` with `set search_path = public`.
  - Super admin account: `name 'Pillena'`, `plan_id 'super_admin'`, `timezone 'Asia/Dubai'`. Its owner carer: `auth_user_id` and `email` from **the only row** of `auth.users`; a `DO` block raises `exception 'Expected exactly one login in auth.users, found %'` when the count is not 1. No email literal in the file.
  - `account_id uuid not null references accounts(id) on delete cascade` on `people, medicines, schedules, doses, reminders, events, alert_contacts`, with a temporary default = the super admin account id (set with `execute format(... %L ...)` inside the `DO` block), backfilled, then `not null`; an index on each.
  - `unique (id, account_id)` on `people, medicines, schedules, doses`; pair foreign keys exactly as the spec lists, `on delete cascade`.
  - Drop the global `unique (telegram_chat_id)` on `people` and `alert_contacts`; add `unique (account_id, telegram_chat_id)` on both.
  - `people`: `call_consent text not null default 'none' check (call_consent in ('none','asked','yes','no'))`, `call_consent_at timestamptz`, `call_consent_asked_at timestamptz`; then `update people set call_consent = 'yes', call_consent_at = now()`.
  - `doses.missed_reason` check: drop and re-add with `'no_answer','no_call_minutes','no_call_consent','calls_off','quiet_hours'`.
- [ ] **Step 2: Write the failing tests:** `test/mappers.test.ts` covers the new columns (`account_id`, `call_consent*`, account and carer rows). `test/migration-accounts.test.ts` (skipped without a test database) checks: every old row gets the super admin account; every existing person has `call_consent = 'yes'`; an insert without `account_id` (old code path) still works; the migration fails when `auth.users` has 2 rows; deleting a second account's user from `auth.users` removes that account and all its rows (its `subscriptions` too) and leaves the super admin's rows untouched; the `plans` rows equal `SEED_PLANS`; a second live subscription for one account is refused.
- [ ] **Step 3: Run** `npx vitest run test/mappers.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement** `SupabaseRepo.forAccount` and the account methods (`getAccount` selects the account with its plan: `select('*, plans(*)')`). Every `AccountRepo` query adds `.eq('account_id', accountId)`; updates match `id` and `account_id`; a missing row returns `null` / `false`. `createAccountWithOwner`: insert the account, then the carer; on unique violation `23505` for `auth_user_id`, delete the new account and return the existing carer's account with `created: false`. (The memory repo does not model `auth.users`; the cascade and trigger are tested only in the migration test.)
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: pass. If a local database is available (`supabase start`, needs Docker), apply the migration there and run the Supabase contract + migration tests with its URL and key; otherwise write in the task report that they were not run.
- [ ] **Step 6: Commit** `git commit -m "Migration 1 (accounts, account_id, pair links, call consent, delete-user cascade) and the Supabase AccountRepo"`

### Task 3: Engine per account and the consent check

**Files:**
- Modify: `src/domain/ladder.ts`, `src/engine/tick.ts`, `src/confirm.ts`, `src/domain/messages.ts`
- Test: `test/ladder.test.ts`, `test/tick.test.ts`, `test/confirm.test.ts`, `test/messages.test.ts`

**Interfaces:**
- Consumes: Task 1 (`Repo.getAccount`, `listAlertContacts(accountId)`, `callSecondsSince(accountId, since)`).
- Produces: `MissedReason = 'no_answer' | 'no_call_minutes' | 'no_call_consent' | 'calls_off'`; `LadderContext = { callsOn: boolean; callMinutesLeft: number; callConsent: boolean }` (`callsOn` = `account.callMinutesPerMonth > 0`, which is 0 when the plan has calls off).

- [ ] **Step 1: Write the failing tests:**
  - ladder: at the call step, `callsOn: false` → `{ type: 'mark_missed', reason: 'calls_off' }` (checked first); `callConsent: false` → `{ type: 'mark_missed', reason: 'no_call_consent' }` (checked before minutes); `callConsent: true` and minutes left → `{ type: 'call' }`.
  - tick: an account on plan `free` and a person with consent `yes` → no call; the dose is missed with `calls_off`, and the alert text contains `no call: calls are not on for this family`.
  - tick: a missed dose in account A alerts only A's linked contacts; B's contacts get nothing.
  - tick: an account moved to `calls_5` with `setAccountPlan` between two ticks → the second tick calls (limits are read per tick, never cached across ticks).
  - tick: A has used all its minutes, B has minutes left → B's due call starts, A's dose is marked missed with `no_call_minutes`.
  - tick: month start in the account timezone — an `Asia/Dubai` account with a call of 600 s created at `2026-12-31T21:30:00Z`: at `2027-01-01T06:00:00Z` the used minutes this month are 10.
  - tick: a person with `callConsent` `none`, `asked` or `no` is not called; the dose is missed with `no_call_consent`, and the alert text contains `no call: the person has not agreed to calls yet`.
  - confirm: the "took it after all" alert goes only to the dose's account contacts.
  - doses made by generate and the block notices keep their account (`accountId` of new doses and events = the schedule's account).
- [ ] **Step 2: Run** `npx vitest run test/ladder.test.ts test/tick.test.ts test/confirm.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** In `runTick`, compute minutes left per account lazily (cache by account id): `account.callMinutesPerMonth - callSecondsSince(account.id, monthStartIn(account.timezone)) / 60`. Pass `callConsent: person.callConsent === 'yes'`. Add to `REASON_TEXT`: `no_call_consent` → `no answer to the messages; no call: the person has not agreed to calls yet`, and `calls_off` → `no answer to the messages; no call: calls are not on for this family`. Remove `config.callMinutesPerMonth` and `CALL_MINUTES_PER_MONTH` (the account column replaces them; update `env.ts`, `fakes.ts`, `.env.example`, `test/env.test.ts`).
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Engine per account: minutes and alerts per account, no call without consent"`

### Task 4: Login session, new accounts, `/api/me`, ban check, new-account notice, limits

**Files:**
- Create: `src/http/session.ts`, `src/accounts/notify.ts`, `test/session.test.ts`, `test/notify.test.ts`, `test/auth.test.ts` (or extend it if it exists)
- Modify: `src/types.ts` (`AuthVerifier`), `src/http/auth.ts`, `src/fakes.ts` (`FakeAuth`), `src/http/admin.ts`, `src/env.ts`, `src/server.ts`, `test/admin.test.ts`, `test/env.test.ts`

**Interfaces:**
- Produces:
  - `AuthVerifier.verify(token): Promise<{ userId: string; email: string; provider: 'email' | 'google' } | null>` (`provider` from the Supabase user's `app_metadata.provider`; anything not `google` is `email`). The production verifier returns `null` when the user's `banned_until` is in the future (spec 2026-12-21 item 3: don't rely on Supabase refusing the token).
  - `FakeAuth(users: Record<string, { userId: string; email: string; provider?: 'email' | 'google' }>)`: a token maps to a user. Dev mode uses `{ dev: { userId: 'dev-user', email: config.adminEmail } }`.
  - `AppConfig` gains `newAccountPlan: string` (`NEW_ACCOUNT_PLAN`, default `free`). At start, the server checks the id exists in `plans`; an unknown id stops the start with `NEW_ACCOUNT_PLAN "<id>" is not a plan`.
  - `sessionMiddleware(deps: Deps, hooks: { onNewAccount(account: Account, carer: Carer, provider: 'email' | 'google'): Promise<void> })` — Hono middleware. Sets `c.set('repo', AccountRepo)` and `c.set('account', Account)`. A failing `onNewAccount` is logged and never fails the request.
  - `notifyNewAccount(account: Account, carer: Carer, provider: 'email' | 'google', deps: Deps): Promise<void>` in `src/accounts/notify.ts` — the `onNewAccount` hook that `buildApp` registers.
  - Route `GET /api/me` → `{ email: string; account: { id, name, timezone, callMinutesPerMonth, maxPeople, plan: { id, name, callsEnabled } } }`.
  - The people limit is `account.maxPeople` (no constant).
- Consumes: Task 1 repo methods (`createAccountWithOwner`, `findCarerByAuthUserId`, `findOwnerByEmail`, `listAlertContacts(accountId)`).

- [ ] **Step 1: Write the failing tests** (`test/session.test.ts`, with `FakeAuth` and `MemoryRepo`):
  - no token / bad token → 401 `{ error: 'Please sign in.' }`.
  - first request of an unknown user with `X-Timezone: Europe/Berlin` → creates one account (`timezone 'Europe/Berlin'`, plan `free` → `callMinutesPerMonth 0`, `maxPeople 5`, `name` = the part of the email before `@`) and one owner carer; the same request already succeeds (`GET /api/people` → 200 `[]`); `onNewAccount` called once with provider.
  - a second request reuses it; two first requests at the same time (`Promise.all`) make one account and one `onNewAccount` call.
  - `onNewAccount` throws → the request still answers 200 and an error is logged with the account id (no email).
  - missing or invalid `X-Timezone` (`'Mars/Olympus'`) → account timezone = `config.defaultTimezone`; never 500.
  - **Mehmet's login:** a carer that already exists (seeded like the migration does) → that account, no new account, no `onNewAccount`.
  - `/api/public-config` still needs no token.
  - admin: a 6th `POST /api/people` on plan `free` → 400 `{ error: 'Your plan allows at most 5 people.' }`; after `setAccountPlan(id, 'calls_10')` the 6th works and the 11th → 400 `Your plan allows at most 10 people.`
  - `NEW_ACCOUNT_PLAN=calls_5` → a new account is on `calls_5`.
  - admin: `/doses`, `/calendar`, `/usage` use the account timezone and `account.callMinutesPerMonth` (`/usage` → `callMinutesLimit` = the account's value).
  - Structural: the text of `src/http/admin.ts` does not match `/deps\.repo|\{\s*repo\b[^}]*\}\s*=\s*deps/`.
- [ ] **Step 2: Write the failing ban and notice tests:**
  - `test/auth.test.ts`, production verifier with a fake Supabase client: a user with `banned_until` one hour ahead → `null`; `banned_until` in the past or missing → the user; a `google` provider maps to `'google'`, anything else to `'email'`.
  - `test/notify.test.ts`: a new account → each linked alert contact of the super admin account (owner email = `config.adminEmail`) gets exactly one message `New Pillena account: b@example.com (Google).` (or `(email).`), with **no** buttons; no super admin account or no linked contact → no message and a warning log without the email; a Telegram send error is logged (account id only) and not thrown.
- [ ] **Step 3: Run** `npx vitest run test/session.test.ts test/admin.test.ts test/auth.test.ts test/notify.test.ts` — Expected: FAIL.
- [ ] **Step 4: Implement** `session.ts` and `notify.ts`, and replace Task 1's temporary middleware with the session middleware. `ADMIN_EMAIL` no longer limits who can log in (spec "Who is calling"); it only finds the super admin account.
- [ ] **Step 5: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 6: Commit** `git commit -m "Login session: account per login with no approval, ban check, new-account notice, /api/me, plan limits"`

### Task 5: Call consent and safe test calls

**Files:**
- Create: `src/consent.ts`, `test/consent.test.ts`
- Modify: `src/telegram/webhook.ts`, `src/telegram/callbacks.ts`, `src/domain/messages.ts` (texts + callback parsing), `src/http/admin.ts`, `test/admin.test.ts`, `test/telegram-webhook.test.ts`, `test/messages.test.ts`

**Interfaces:**
- Produces:
  - `askConsent(person: Person, deps: Deps): Promise<boolean>` — sends the question if the person is linked; sets `callConsent 'asked'`, `callConsentAskedAt = now`; adds a `consent_asked` event; returns false if not linked.
  - `handleConsentAnswer(q: { id: string; data: string; chatId: number; messageId: number }, deps: Deps): Promise<void>`.
  - Texts in `messages.ts`: `consentQuestion(phone: string)` = `Pillena may call you at ${phone} if you miss a dose. Is that OK?` with buttons `Yes` (`cy:<personId>`) / `No` (`cn:<personId>`); `CONSENT_YES = 'Thanks! Pillena may call you if you miss a dose.'`; `CONSENT_NO = "OK. Pillena won't call you. Telegram reminders still come."`
  - Routes: `POST /api/people/:id/ask-consent` → 200 `{ ok: true }`; 400 `{ error: 'You can ask again tomorrow.' }` within 24 h of `callConsentAskedAt`; 400 `{ error: 'Link Telegram first.' }` if not linked. `POST /api/test/call` takes `{ personId }` (no free phone number).
  - Callback data `cy:<personId>` (Yes) and `cn:<personId>` (No). `parseCallback` returns a union: `{ kind: 'taken' | 'later'; reminderId: number } | { kind: 'consent_yes' | 'consent_no'; personId: string }`.
- Consumes: Task 1 (`Person.callConsent*`), Task 4 (session, `c.get('repo')`).

- [ ] **Step 1: Write the failing tests:**
  - linking a person (`/start <token>`) → linked message, then exactly one consent question; a person already at `yes` is not asked.
  - Yes from the person's own chat → `yes`, `callConsentAt` set, reply `CONSENT_YES`, message edited without buttons; No → `no`, reply `CONSENT_NO`.
  - a consent button pressed from another chat → ignored, consent unchanged.
  - `PATCH /api/people/:id` with a new phone → consent `none` and the question is sent again (if linked); a patch without a phone change keeps consent.
  - ask-consent: works once; a second call within 24 h → 400 `You can ask again tomorrow.`; after 24 h → works.
  - test call: another account's person → 404; an account on plan `free` → 400 `Calls are not on for this family.` (checked first); consent not `yes` → 400 `This person has not agreed to calls yet.`; no minutes left → 400 `No call minutes left this month.`; the 4th call in one local day (account timezone) → 400 `Only 3 test calls a day.`; a successful call adds a `test_call` event and calls the person's own phone.
- [ ] **Step 2: Run** `npx vitest run test/consent.test.ts test/admin.test.ts test/telegram-webhook.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Call consent: Yes/No on Telegram before any call; test calls only to consenting people"`

### Task 6: Web: sign-in, create account, reset password

**Files:**
- Create: `web/src/auth/SignIn.tsx`, `CreateAccount.tsx`, `CheckEmail.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx`, `passwordRules.ts`, and a test per page in `web/src/auth/`
- Modify: `web/src/App.tsx`, `web/src/api.ts`, `web/src/App.test.tsx`, `web/src/App.session.test.tsx`
- Delete: `web/src/Login.tsx`, `web/src/Login.test.tsx`, `web/src/SignUp.tsx`, `web/src/SignUp.test.tsx`

**Interfaces:**
- Consumes: `GET /api/me` and the 401 answer (Task 4); `/api/public-config`.
- Produces: hash routes `#/login`, `#/signup`, `#/check-email`, `#/forgot`, `#/reset`. `api.ts` sends `X-Timezone: Intl.DateTimeFormat().resolvedOptions().timeZone` on every request and exposes `me()`.
- Model pages: `~/Desktop/Projects/hookai-analyzer/src/pages/SignIn.tsx`, `SignUp.tsx`, `CheckEmail.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx` — restyle in Pillena's look (`web/src/styles.css`).
- Auth flow: create the Supabase client with `auth: { flowType: 'pkce' }` so redirects come back as `?code=…` (a query string), not a `#access_token=…` hash that breaks hash routing. Redirect URLs: sign-up `${origin}/?auth=confirmed`, reset `${origin}/?auth=reset`, Google `${origin}/`. After the session is read, `history.replaceState` removes the query; `?auth=reset` (or the `PASSWORD_RECOVERY` event) opens `#/reset`.

- [ ] **Step 1: Write the failing tests** (fake Supabase client, like today's `Login.test.tsx`):
  - CreateAccount: calls `signUp({ email, password, options: { emailRedirectTo: origin + '/?auth=confirmed' } })` and then shows the Check-your-email screen; a password breaking a rule is refused before any call and that rule shows as not met; the two passwords must match; "Continue with Google" calls `signInWithOAuth({ provider: 'google', options: { redirectTo: origin + '/' } })`; "email already used" shows `This email already has an account. Sign in instead.`
  - SignIn: `signInWithPassword`; wrong password → `Wrong email or password.`; unconfirmed email → `Please confirm your email first. Check your inbox.`; links to Forgot password and Create an account.
  - ForgotPassword: `resetPasswordForEmail(email, { redirectTo: origin + '/?auth=reset' })` then a "Check your email" note. ResetPassword: `updateUser({ password })` with the same rules.
  - App: right after the first sign-in, the user lands on the app (overview), not on any waiting screen. A 401 from any call (for example after Mehmet bans the login) signs the page out and shows Sign in.
  - App: loading with `?auth=reset` opens the reset page and removes the query from the address.
  - No file in `web/src` calls `signInWithOtp` or `verifyOtp` (a text search test).
  - Landing "Sign up" still opens `#/signup`, which is now Create an account.
  - Dev mode keeps one button `Sign in (dev mode)`.
- [ ] **Step 2: Run** `npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --config web/vite.config.ts && npm run typecheck:web` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Web: sign in, create account (email or Google), reset password"`

### Task 7: Web: consent on People, safe test call, empty account, landing copy

**Files:**
- Modify: `web/src/People.tsx`, `web/src/PersonDetail.tsx`, `web/src/Settings.tsx`, `web/src/Today.tsx`, `web/src/Landing.tsx`, `web/src/types.ts`, their tests

**Interfaces:**
- Consumes: Person fields `callConsent`, `telegramChatId`; `POST /api/people/:id/ask-consent`; `POST /api/test/call { personId }` (Task 5).

- [ ] **Step 1: Write the failing tests:**
  - each person shows `Calls: agreed` / `Calls: waiting for answer` / `Calls: said no` / `Calls: not asked`; a person without Telegram shows `Not on Telegram: Pillena can't ask, so it never calls.`
  - "Ask again" posts to ask-consent and shows the server's error text when refused; it is hidden for `yes` and for people without Telegram.
  - Settings "Call me now": a select of the account's people whose consent is `yes`; with none, the text `Nobody has agreed to calls yet.` and the button is disabled; Settings shows `Plan: Free (Telegram only)` (the plan's name; `(Telegram only)` only when `callsEnabled` is false), with no upgrade button; when `/api/me` shows `callMinutesPerMonth: 0`, the "Call me now" section shows only `Calls are not on for this family yet. Reminders and alerts work on Telegram.`; the request sends `{ personId }`.
  - An account with no people: the overview shows one next step `Add the first person you care for` linking to `#/people`.
  - Landing: the two "Join the list" lines become `Free to start. Reminders come on Telegram.`; every sign-up button opens `#/signup` (now Create an account).
- [ ] **Step 2: Run** `npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run --config web/vite.config.ts && npm run typecheck:web` — Expected: pass.
- [ ] **Step 5: Commit** `git commit -m "Web: call consent per person, test call to consenting people only, empty-account start"`

### Task 8: The cross-account attack suite

**Files:**
- Create: `test/cross-account.test.ts`

**Interfaces:**
- Consumes: everything above. Two accounts A and B via `seedAccount`, each with a person (linked), medicine, schedule, doses, a reminder and a linked alert contact; `FakeAuth` tokens `a` and `b`.

- [ ] **Step 1: Write the suite.** For **every** route in `src/http/admin.ts` (the test lists the routes it covers and fails if `admin.ts` has a route not in that list — parse `app.(get|post|patch|delete)('…')` from the file text):
  - B's token with A's ids → 404, and A's rows are unchanged afterwards.
  - B's list routes (`/people`, `/alert-contacts`, `/doses`, `/calendar`, `/people/:id/medicines` with B's own id) contain none of A's ids or names.
  - B's creates never create rows in A.
  - Engine: one tick with both accounts due → A's alert goes only to A's contact chat, B's only to B's; the same Telegram chat linked as a person in A and in B → pressing Taken on A's reminder confirms only A's dose.
- [ ] **Step 2: Run** `npx vitest run test/cross-account.test.ts` — Expected: PASS. Any failure is a real leak: fix the route or repo (with its own failing test first), never the suite.
- [ ] **Step 3: Commit** `git commit -m "Cross-account suite: every admin route attacked from another account"`

### Task 9: Dev mode, docs, runbook, migration 2

**Files:**
- Modify: `src/dev-seed.ts`, `src/main.ts`, `.env.example`, `docs/SETUP.md`, `docs/DEPLOY.md`, `README.md` (Host-it-yourself: Supabase email through Resend SMTP, Google sign-in, no approval), `CONTRIBUTING.md` if needed
- Create: `docs/RUNBOOK-PHASE1.md`, `supabase/migrations/20261222000000_drop_account_defaults.sql` (drops the temporary `account_id` defaults **and** `drop table if exists signups;`; **kept out of the branch until go-live**: write it in the runbook as a code block, and add the file only in the go-live step, because `supabase db push` would apply it together with migration 1)

- [ ] **Step 1:** Dev mode: `FakeAuth` with `dev` (the seeded super admin) and `dev-b` (`b@example.com`, a new login → its own empty account); the dev login page shows both buttons (`Sign in (dev mode)`, `Sign in as a new user (dev mode)`). Test: `test/server.test.ts` — `dev-b` gets `[]` people, `dev` gets the seeded people.
- [ ] **Step 2:** `.env.example` and docs: add `NEW_ACCOUNT_PLAN`; remove `CALL_MINUTES_PER_MONTH`. No `APPROVAL_REQUIRED`, no `RESEND_API_KEY`.
- [ ] **Step 3:** `docs/RUNBOOK-PHASE1.md`, in order:
  1. Mehmet's dashboard steps (he does them himself; no secret in chat or git): Resend account, add domain `pillena.com`, add its DNS records in Cloudflare; Supabase → Authentication: sign-up ON, Confirm email ON, minimum password 8, custom SMTP with Resend (this is the only place the Resend key goes), Google provider (Google Cloud OAuth client; redirect URI `https://pvnnbzbumfrfwkvvhmhw.supabase.co/auth/v1/callback`), URL config (Site URL `https://pillena.com`, redirects `https://pillena.com/**`, `http://localhost:5173/**`, `http://localhost:3000/**`); Cloudflare Email Routing so `hello@pillena.com` forwards to his inbox (the privacy page's contact address).
  2. Mehmet checks his login still works with the old code, then sets a password with "Forgot password" (it uses the new SMTP).
  3. Backup: Supabase daily backup exists + manual `pg_dump` of the public tables.
  4. Check `open_now = 0`, then `supabase db push` (migration 1). Check: every row has the super admin account; the existing people have consent `yes`.
  5. Merge and push the code; wait for `/health` to show the commit; check a reminder still flows.
  6. Mehmet copies the waiting-list emails if he wants them (`select email, created_at from signups;`, run by him), and says OK to delete them for good. Then add migration 2 (drops the temporary defaults and the `signups` table) and push it after the first real tick on the new code. Check: `signups` is gone and new rows still get their `account_id` from the code.
  7. The manual checks from the spec's "Done when".
  8. How to stop an account (Supabase → Authentication → Users): **Ban user** → their login and the website stop at once; their people's Telegram reminders keep going. **Delete user** → the account and all its data are deleted (migration 1's cascade + trigger). Plus the SQL to find an account id by email: `select account_id from carers where email = '<email>';`
  9. One SQL line to turn calls on for a family: `update accounts set plan_id = 'calls_5' where id = '<account id>';` (`'free'` turns them off again). Change a plan's minute cap, people limit or price: `update plans set call_minutes_per_month = <n> where id = 'calls_5';` (same for `max_people`, `price_cents`). It takes effect on the next request and the next tick; no deploy. Check the minute caps against the real cost per call minute before selling.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run typecheck:web && npx vitest run --config web/vite.config.ts && npm run build` — Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Dev mode with two users, docs for accounts, Phase 1 runbook"`

### Task 10: Privacy page and "Delete my account"

Spec: "Changes on 2026-12-20", items 2 and 3.

**Files:**
- Create: `web/src/Privacy.tsx`, `web/src/Privacy.test.tsx`, `test/delete-account.test.ts`
- Modify: `src/types.ts` (`Repo.deleteAccount`, `AuthAdmin`, `Deps.authAdmin`), `src/repo/memory.ts`, `src/repo/supabase.ts`, `src/fakes.ts` (`FakeAuthAdmin`), `src/http/auth.ts` (production `AuthAdmin`), `src/http/session.ts` (`/api/me` gains `isSuperAdmin`; `DELETE /api/account`), `src/http/admin.ts` or `session.ts` (the route), `src/elevenlabs/webhook.ts` + `src/telegram/callbacks.ts` only if a test shows a crash on a deleted reminder, `test/cross-account.test.ts` (add the route to its list), `web/src/App.tsx` (route `#/privacy`, public), `web/src/Landing.tsx` (footer link), `web/src/auth/CreateAccount.tsx` (agree line), `web/src/Settings.tsx` (link + Delete section), their tests

**Interfaces:**
- Produces:
  - `Repo.deleteAccount(accountId: string): Promise<void>` — memory: removes every row with that `accountId` (all tables, carers, the account); Supabase: one `delete from accounts where id = …` (migration 1's `on delete cascade` removes the rest).
  - `interface AuthAdmin { deleteUser(userId: string): Promise<void> }` (throws on failure); production uses `supabase.auth.admin.deleteUser`; `FakeAuthAdmin` records `deleted: string[]` and has `failNext: boolean`. `Deps.authAdmin: AuthAdmin`.
  - `GET /api/me` gains `isSuperAdmin: boolean` (true when the account's owner email = `config.adminEmail`).
  - `DELETE /api/account` with body `{ confirm: 'DELETE' }` → `200 { ok: true }`.
- Consumes: Task 4's session middleware and `/api/me`; Task 8's route list.

- [ ] **Step 1: Write the failing server tests** (`test/delete-account.test.ts`):
  - account B (with a person, medicine, schedule, doses, a reminder, events, an alert contact) deletes itself → every B row is gone, A's rows are all still there, `FakeAuthAdmin.deleted` = `[B's userId]`.
  - body without `confirm: 'DELETE'` (missing, `'delete'`, `'yes'`) → 400 `{ error: 'Type DELETE to confirm.' }`, nothing deleted.
  - the super admin account → 400 `{ error: "This account can't be deleted here." }`, nothing deleted, no `deleteUser`.
  - `deleteUser` fails → rows are still deleted, answer 200, an error log with the account id (no email).
  - after delete, a tick has nothing to send for B, and a Telegram button press or an ElevenLabs webhook for B's old reminder id is ignored without an error.
  - the same token after delete → a brand-new empty account (that is fine: the login was only kept because `deleteUser` failed).
  - `GET /api/me` → `isSuperAdmin: true` for the super admin, `false` for others.
- [ ] **Step 2: Write the failing web tests:**
  - `#/privacy` renders without login and contains the headings `What we store`, `Why`, `Who processes it`, `How long we keep it`, `How to delete it`, `Contact`, and the names `Supabase`, `Railway`, `Telegram`, `Twilio`, `ElevenLabs`, `Resend`, and `hello@pillena.com`.
  - Landing footer and Settings have a `Privacy` link to `#/privacy`; Create an account shows `By creating an account you agree to the privacy page.` with the link.
  - Settings, not super admin: a `Delete my account` section; the button stays disabled until the box holds exactly `DELETE`; pressing it sends `DELETE /api/account` with `{ confirm: 'DELETE' }`, then signs out and goes to the landing page; a server error shows its text.
  - Settings, super admin (`isSuperAdmin: true`): no Delete section.
- [ ] **Step 3: Run** `npx vitest run test/delete-account.test.ts && npx vitest run --config web/vite.config.ts` — Expected: FAIL.
- [ ] **Step 4: Implement.** Privacy text: the spec's item 2, in short plain sentences; no personal name or home address. Delete order: rows first (`repo.deleteAccount`), then `authAdmin.deleteUser`, so a failed login delete never leaves health data behind. Add `DELETE /api/account` to the cross-account suite's route list (B can only ever delete B).
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run typecheck:web && npx vitest run --config web/vite.config.ts` — Expected: all pass.
- [ ] **Step 6: Commit** `git commit -m "Privacy page and Delete my account (the super admin account can't be deleted)"`

---

## After all tasks

- Final whole-branch review (most capable model) with this plan's Review Focus, then a `security-reviewer` pass on the branch diff (auth, ban check, data separation, secrets).
- Show Mehmet the new screens (sign-in, create account, empty account, People with consent) before going live.
- Go-live follows `docs/RUNBOOK-PHASE1.md` and needs Mehmet's OK at each outward step (his dashboard steps, the migration, the push).
