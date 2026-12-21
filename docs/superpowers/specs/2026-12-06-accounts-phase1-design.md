# Phase 1 — Many accounts, safely (design)

Status: **approved, updated 2026-12-21. Being built on branch `accounts-phase1`.** Part of docs/PRODUCT-PLAN.md.

## Changes on 2026-12-21 (Mehmet) — these win over everything below

**No approval system.** Mehmet: "If people successfully login, let them login. No need for approval. If they abuse the system I can disable their account from Authentication > Users."

1. A new login gets a working account at once. There is no `pending` / `approved` / `rejected` status, no Approve / Reject buttons, no approval emails, no waiting screen, no 403 status gate and no `APPROVAL_REQUIRED` switch. The `accounts` table has no `status` or `status_at` column.
2. New accounts still start Telegram-only (0 call minutes, 2026-12-20 item 1). This is what keeps strangers from spending call money.
3. **Stopping an account** happens in Supabase → Authentication → Users:
   - **Ban user:** the server treats a banned login as signed out at once (it checks `banned_until` itself; it does not wait for the token to expire). The website stops working for them. Their people's Telegram reminders keep going (they cost nothing).
   - **Delete user:** the account and all its data are deleted too. `carers.auth_user_id` references `auth.users(id) on delete cascade`, and a trigger deletes an account when its last carer is gone (the account's other rows follow by cascade).
4. **Mehmet still hears about each new account**, for information only: one Telegram message to the super admin account's linked alert contacts, `New Pillena account: name@example.com (Google)` (or `(email)`). No buttons. If it fails, the sign-up still works.
5. **The server sends no email.** Sign-up confirmation and password reset emails still come from Supabase through custom SMTP (Resend, set up in the Supabase dashboard). There is no `RESEND_API_KEY` on the server and no `Mailer`.
6. Item 3 of 2026-12-20 ("a rejected or pending account can also delete itself") and item 5 ("Mehmet approves everyone") no longer apply: every account can delete itself, except the super admin account.
7. **The `signups` table goes after Phase 1** (Mehmet, 2026-12-21). Migration 2 (after go-live) drops it. Before that, Mehmet copies the emails himself if he wants to write to those people. This replaces "the `signups` rows stay" below.

## Plans for AI calls — database only (Mehmet, 2026-12-21)

Mehmet: Phase 1 is Telegram-only, but the system must be ready to sell AI calls. Later, a family upgrades in Settings from the free Telegram-only package to an AI-call package, priced by how many people it covers. **Phase 1 builds only the database and reads the limits from it. No upgrade button, no payment, no billing logic.**

Packages (first prices):

| id | Name | AI calls | People | Price / month |
| --- | --- | --- | --- | --- |
| `free` | Free | no (Telegram only) | up to 5 | $0 |
| `calls_5` | AI calls, up to 5 people | yes | up to 5 | $5 |
| `calls_10` | AI calls, up to 10 people | yes | up to 10 | $10 |
| `super_admin` | Super admin (hidden, not for sale) | yes | up to 5 | $0 — Mehmet's own family |

Tables:
```
plans
  id                      text pk                 -- 'free', 'calls_5', 'calls_10', 'super_admin'
  name                    text not null
  calls_enabled           boolean not null
  call_minutes_per_month  int not null check (call_minutes_per_month >= 0)  -- safety cap per family; 0 when calls are off
  max_people              int not null check (max_people > 0)
  price_cents             int not null check (price_cents >= 0)
  currency                text not null default 'USD'
  is_public               boolean not null default true   -- false: never shown for sale (super admin)
  sort_order              int not null default 0
  created_at              timestamptz

accounts
  + plan_id               text not null default 'free' references plans(id)
  - call_minutes_per_month                      -- moves to plans

subscriptions                                  -- created now, used only when payments come
  id                        uuid pk
  account_id                uuid not null references accounts(id) on delete cascade
  plan_id                   text not null references plans(id)
  status                    text not null check (status in ('active','past_due','canceled'))
  provider                  text not null check (provider in ('manual','stripe','revenuecat'))
  provider_customer_id      text
  provider_subscription_id  text unique
  current_period_start      timestamptz
  current_period_end        timestamptz
  canceled_at               timestamptz
  created_at                timestamptz
  -- at most one active or past_due subscription per account (partial unique index)
```

Rules:
- `accounts.plan_id` is the one source of truth for what a family gets today. Later, the payment webhook writes a `subscriptions` row and sets `accounts.plan_id`; a canceled subscription sets it back to `free`.
- The server reads an account's limits from its plan: AI calls on or off, call minutes per month, max people. An account's call minutes = `call_minutes_per_month` when `calls_enabled`, else 0.
- **Everything about a plan is a database row** (Mehmet, 2026-12-21): name, calls on/off, minute cap, people limit, price. Change it with SQL; the server reads it on every request and every tick, so no code change or deploy is needed. Start values: 30 minutes for `calls_5`, 60 for `calls_10`.
- **Call minutes per paid plan are a safety cap, not something sold.** Every call costs Mehmet money (Twilio + ElevenLabs). The seeded numbers (30 for `calls_5`, 60 for `calls_10`) are placeholders; Mehmet checks them against the real cost per minute before selling.
- New accounts get the plan in `NEW_ACCOUNT_PLAN` (default `free`; a self-hoster can set `calls_5` so every family gets calls). This replaces `NEW_ACCOUNT_CALL_MINUTES`.
- Mehmet gives calls to a family by hand with one SQL line: `update accounts set plan_id = 'calls_5' where id = '<id>';` (`'free'` turns them off again).
- The consent rule does not change: even on a paid plan, only people who said Yes are called.
- Settings shows the plan name (`Plan: Free (Telegram only)`). Nothing else in the web app changes for plans in Phase 1.
- Moving a family down to a plan with fewer people than it has: not handled in Phase 1 (nobody can change plans yet).

## Changes on 2026-12-20 (Mehmet) — these win over the text below

Why now: a LinkedIn post (reshared by Mehmet's director) brings visitors to pillena.com. They should be able to create an account, log in and add the people they care for.

Phase 1 was paused the same morning because strangers would spend Mehmet's API money (Twilio + ElevenLabs calls). All families also share one ElevenLabs plan, so strangers could use up the minutes that the family's own calls need. Mehmet resumed it with these changes:

1. **New families are Telegram-only.** `NEW_ACCOUNT_CALL_MINUTES` defaults to **0** (was 2). With 0 minutes the call step is skipped, and the missed alert says `no call: calls are not on for this family`. Mehmet turns calls on for a family he trusts with one SQL line (in the runbook): `update accounts set call_minutes_per_month = <n> where id = '<id>';`. The consent step stays, so even a family with minutes only calls people who said Yes.
2. **Privacy page** at `#/privacy`, linked from the landing page footer, the Create-an-account page ("By creating an account you agree to the privacy page") and Settings. Plain English. It says:
   - what we store: the carer's email; names, Telegram chats and phone numbers of the people and alert contacts; medicine nicknames, schedules and dose history; call records (length, outcome);
   - why: only to send the reminders, calls and alerts the family set up. No ads, no selling, no sharing beyond the services below;
   - the services that process it: Supabase (database), Railway (server), Telegram, Twilio (phone calls), ElevenLabs (the AI voice; it keeps call transcripts under its own policy), Resend (email);
   - how long: until the family deletes its account; then it is deleted from our database at once (backups roll off within 7 days);
   - how to delete: the "Delete my account" button, or email `hello@pillena.com`;
   - who runs it and the contact address `hello@pillena.com`. No personal name or home address in the repo.
3. **"Delete my account"** in Settings. The carer types `DELETE` to confirm. The server deletes every row of that account (events, reminders, doses, schedules, medicines, people, alert contacts, carers, the account) and the Supabase login (admin API with the service key), then the page logs out. Reminders for that family stop at once. **The super admin account (Mehmet's) can't be deleted this way**: the button is hidden and the route answers 400, so the family's own reminders can never vanish by mistake. A rejected or pending account can also delete itself.
4. **Public launch is allowed now.** The "No public launch until Phase 4" non-goal below is replaced: the privacy page and account deletion are part of Phase 1.
5. **Unchanged from the morning plan:** the repo is public (no email in the migration); "Sign up" opens the real Create-an-account page and the waiting list form goes (the `signups` rows stay; Mehmet emails those people himself); Mehmet approves everyone who signs up.

## Why
Pillena works for one family today (the developer's own family). Mehmet wants other people to sign up and run it for their own family. Before anything else, every account's data must stay its own. One leak of someone's medicines or phone number to another family would end the product.

## Goals
- **Real sign-up**, like Hookvio: email + password (with email confirmation and "Forgot password") and **Sign in with Google**. A new login creates its own account.
- ~~**Mehmet approves every new account.**~~ Removed 2026-12-21: no approval; a new login works at once (see the top section). The "Approval of new accounts" section below is history.
- Many **accounts**. Each has one or more **carers**: logins that use the website and get alerts. Phase 1 creates only the owner; invites come in Phase 2.
- An account's people, medicines, schedules, doses, reminders, events and alert contacts are seen and changed **only** by that account's carers.
- The reminder engine (timer, Telegram, calls, alerts) keeps working for all accounts at once. Each account's alerts go only to that account, and call minutes are counted per account.
- **Nobody is called without saying Yes first.** A person taps Yes on Telegram before Pillena may call them.
- Mehmet's live data moves into "Mehmet's account" **without a gap in the user's reminders**.

## Non-goals (later phases)
- No invites, billing, landing page, super admin dashboard or database row rules (approach B).
- A login belongs to **one** account in Phase 1. Being a carer in two accounts is a Phase 2 question.
- No public launch. The sign-up works, but we don't share it outside the family until Phase 4's privacy policy and "delete my account" are live (the "anywhere" decision needs GDPR first).

## Anti-goals (a failure even if it "works")
- Any API route returns, changes or reveals the existence of another account's data.
- An alert or a call-minute charge crosses accounts.
- Pillena calls a phone number whose person has not tapped Yes.
- A stranger's account can run up a large call bill.
- The user misses a reminder during the move.

## Decisions (Mehmet, 2026-12-06)
1. **Approach A:** one gate in our code, plus database links that cannot cross accounts. Approach B (Supabase row rules with the carer's own login) is kept for later.
2. ~~Invite only~~ — **replaced the same day by decisions 5–8.** Sign-up is open, like Hookvio.
3. **Telegram links are unique per account,** not globally. The same Telegram user can be a person or alert contact in several accounts.
4. **Call minutes per account per month, no total cap across accounts.** Mehmet's account keeps **15**. Changed by decision 6 for new accounts. (A daily cost alert comes in Phase 3.)
5. **Sign-up like Hookvio:** email + password, and Sign in with Google. The 6-digit email code login is **removed**.
6. **New accounts get 2 call minutes per month** until payments exist (Phase 3). That is the planned Free plan.
7. **Call consent moves into Phase 1** (it was Phase 2). A person must tap Yes on Telegram before any call.
8. **Email confirmation is on.** An email + password user clicks the link in the email before the first login. Google users skip it.
9. **Sign-up + Mehmet's approval.** Normal sign-up, then Mehmet approves or rejects each new account on Telegram. (Considered and dropped: "enter only an email, Mehmet approves by email, the user gets a set-password email". It needs more new parts, and most would be thrown away when sign-up opens.)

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
  call_minutes_per_month   int  not null            -- new accounts: NEW_ACCOUNT_CALL_MINUTES (default 2); Mehmet's: 15
  timezone                 text not null default 'Asia/Dubai'  -- from the browser at creation; views + month start
  status                   text not null default 'pending' check (status in ('pending','approved','rejected'))
  status_at                timestamptz                         -- when Mehmet approved or rejected
  created_at               timestamptz

carers
  id            uuid pk
  account_id    uuid not null → accounts
  auth_user_id  uuid not null unique                -- Supabase auth user id (the token's "sub")
  email         text not null                       -- lower-case, for display and invites later
  role          text not null check (role in ('owner','member'))
  created_at    timestamptz
```

### Call consent on `people`
```
people
  + call_consent      text not null default 'none'  check (call_consent in ('none','asked','yes','no'))
  + call_consent_at   timestamptz                   -- when the person answered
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

### Sign-up and login (like Hookvio)
Pages on the website (Hookvio's `hookai-analyzer/src/pages/SignUp.tsx`, `SignIn.tsx`, `ForgotPassword.tsx`, `ResetPassword.tsx` are the model; restyle them in Pillena's look):
- **Sign in:** email + password, "Continue with Google", links to "Forgot password?" and "Create an account".
- **Create an account:** email, password, confirm password, "Continue with Google". Password rules, same as Hookvio: at least 8 characters, one capital letter, one number, one special character. The page shows each rule as met or not.
- After an email sign-up: a **"Check your email"** screen. The user clicks the link, comes back, and is logged in. Then they see the "waiting for approval" screen until Mehmet approves.
- **Forgot password:** sends a reset link. **Reset password:** sets the new password (same rules).
- Calls: `supabase.auth.signUp` (with `emailRedirectTo`), `signInWithPassword`, `signInWithOAuth({ provider: 'google' })`, `resetPasswordForEmail`, `updateUser({ password })`.
- Clear messages instead of raw errors: wrong password, email not confirmed yet, email already used.
- **The 6-digit code login is removed** (`signInWithOtp` / `verifyOtp` in `web/src/Login.tsx`).
- **Mehmet's own login after the change:** "Forgot password" once to set a password, or "Continue with Google" with the same Gmail. Supabase links a Google login to an existing user with the same confirmed email, so it is the same user and the same account.

**Supabase settings (Mehmet sets these in the dashboard; secrets never go in chat or git):**
- Authentication → Sign In / Providers: "Allow new users to sign up" **ON**; Email provider **ON** with "Confirm email" **ON**; minimum password length **8**.
- **Google provider ON.** Needs a Google Cloud OAuth client (Web). Its authorized redirect URI is `https://pvnnbzbumfrfwkvvhmhw.supabase.co/auth/v1/callback`. Mehmet pastes the client id and secret into Supabase himself.
- URL configuration: Site URL `https://pillena.com`; redirect URLs `https://pillena.com/**` and `http://localhost:5173/**` for development.
- **Custom SMTP is required.** Supabase's built-in email only sends to the project's own team members, with a very low hourly limit. Real users would never get their confirmation email. Use an email service (for example Resend) with a `pillena.com` sender. Mehmet enters its key in Supabase himself.
- **The same email service sends the approval emails** from our server (next section). Mehmet sets `RESEND_API_KEY` in Railway himself, and adds the sender domain records (`pillena.com`) in Cloudflare DNS.

### Who is calling
- `AuthVerifier.verify` returns `{ userId, email }` instead of just `{ email }`. `userId` is the Supabase user id.
- The middleware for every `/api` route except `/public-config` works like this:
  1. Verify the token. If there is none or it is bad, return **401**. Supabase only gives a token after the email is confirmed (or after Google), so an unconfirmed user never reaches step 2.
  2. Find the carer by `auth_user_id`. If found, the account is the carer's account.
  3. If no carer: create the account (timezone from the browser, sent by the page; `NEW_ACCOUNT_CALL_MINUTES` minutes) and its owner carer, then continue. A unique `auth_user_id` makes two first requests at the same time create one account.
- `ADMIN_EMAIL` no longer limits who can log in. It now names the **super admin** (Mehmet): the account whose owner has this email is the super admin account.

### Approval of new accounts
- **Switch:** `APPROVAL_REQUIRED` (Railway variable, default `true`). When `false`, new accounts are `approved` at once.
- **New account:** created with status `pending`. Pillena sends a Telegram message to the super admin account's linked alert contacts (Mehmet): *"New Pillena sign-up: name@email.com (Google / email). Approve?"* with **Approve** / **Reject** buttons.
- **Buttons:** they carry the account id. The webhook accepts them only from a chat that is an alert contact of the super admin account. Approve → `approved`; Reject → `rejected`. The message is edited to show the result, so a second press does nothing.
- **While `pending` or `rejected`:** every `/api` data route answers **403** with `{ status }`. One route, `/api/me`, returns the account status so the page can show:
  - pending: "Thanks for signing up. Your account is waiting for approval. We'll email you as soon as it's decided."
  - rejected: "Sorry, your sign-up was not accepted."
  - Because nothing can be created, the engine has nothing to send for these accounts.
- **Email to the user on Approve and on Reject** (Mehmet, 2026-12-06), so nobody has to remember to check the page:
  - Approved: subject "Your Pillena account is ready". Body: "Good news: your Pillena account is approved. Log in at https://pillena.com to add the first person you care for."
  - Rejected: subject "About your Pillena sign-up". Body: "Thanks for your interest in Pillena. We can't open an account for you right now."
  - Sent from our server through the email service's API (`RESEND_API_KEY`), from a `pillena.com` sender (my call: `hello@pillena.com`). Plain text plus simple HTML in Pillena's colours.
  - Behind a `Mailer` interface with a fake for tests, like `Telegram` and `Caller` today.
  - **If the email fails:** the approval still counts. The error is logged, and Mehmet's Telegram message is edited to say "Approved, but the email failed — tell them yourself." Not retried.
  - With `APPROVAL_REQUIRED=false`, no approval email is sent (the account works at once).
- **No super admin alert contact linked:** the account stays pending and a warning is logged. Mehmet can also approve with one SQL line (in the runbook).
- **Mehmet's own account:** set to `approved` by the migration.

### Limits that protect us from strangers
- **Mehmet's approval** (above) is the first wall.
- **Calls need consent** (next section).
- **2 call minutes per month** for new accounts (decision 6).
- **At most 5 people per account** (my call; the planned Plus plan has 5). A 6th is refused with a clear message.
- Supabase's own rate limits on sign-up and emails stay at their defaults. A CAPTCHA comes in Phase 4 if sign-up spam shows up.

### Call consent (moved from Phase 2)
- **When it asks:** right after a person links Telegram, and again whenever their phone number changes (the change sets `call_consent` back to `none`). The bot sends: *"Pillena may call you at +971… if you miss a dose. Is that OK?"* with **Yes** / **No** buttons. Status becomes `asked`.
- **Yes** → `yes`, with the time. **No** → `no`. The bot answers with one short line either way.
- **The engine:** the call step runs only when the person's consent is `yes`. Otherwise the step is skipped, just like when the minutes are used up, and the missed alert says "no call: the person has not agreed to calls yet".
- **"Call me now" (test call)** is refused unless the chosen person's consent is `yes`.
- **Website:** each person shows "Calls: agreed / waiting for answer / said no / not asked". A button "Ask again" re-sends the question (at most once a day).
- **Person not on Telegram:** they can't be asked, so they are never called. The page says so.
- **The user:** the migration sets her (and every person already in Mehmet's account) to `yes`, because Mehmet confirms she agreed. She gets no new message, and her calls never stop during the move (my call; see the list at the end).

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
- **Consent buttons:** they carry the person id. The webhook accepts the answer only if the button press comes from that person's own linked Telegram chat.
- **`/start <token>`:** the token finds its target row, and that row carries the account.
- **ElevenLabs webhook:** conversation id → reminder → account.
- **Admin test routes:**
  - `/test/telegram` sends to the account's own alert contacts.
  - `/test/call` (my call, for safety and cost):
    - it takes a **person id of the same account**, not a free phone number, so an invited carer can't call strangers from our number;
    - it is refused unless that person's call consent is `yes`;
    - it is refused when the account has no minutes left;
    - it is limited to **3 test calls per account per day**, counted from `events` rows of type `test_call` that carry the account id.
    - Test calls are still not added to the minute count (that would need a reminder without a person; not worth it in Phase 1).
- **Views use the account's timezone:** `/doses`, `/calendar` and `/usage` use the account timezone instead of `DEFAULT_TIMEZONE`.

### Website
- **New pages:** Sign in, Create an account, Check your email, Forgot password, Reset password (see "Sign-up and login"), and the Waiting for approval / Not accepted screens.
- **Log out** button (today there is only one user, so it may be missing or hidden).
- **People:** each person shows their call consent and an "Ask again" button.
- **Settings → "Call me now":** the phone box becomes a choice of the account's people who said Yes.
- On the first login, the page sends the browser timezone so the new account gets it.
- A brand-new account sees an empty page with one clear next step: "Add the first person you care for".
- Nothing else changes. Each carer simply sees only their own account.

## Moving the live data (no gap for the user)
1. **Migration 1 (in one transaction):**
   1. Create `accounts` and `carers`.
   2. Insert "Mehmet's account" (15 minutes, Asia/Dubai). Insert its owner carer, with the `auth_user_id` taken from `auth.users` by Mehmet's email. The email and the 15 are written into the SQL file; the repo is private, and migrations can't read Railway variables. **The migration fails** if no such user exists. Otherwise Mehmet's next login would silently create a new, empty account, and his live data would seem to vanish.
   3. Add `account_id` to every table with a **temporary default = Mehmet's account id**. Backfill, then set `not null`.
   4. Add the pair uniques, the pair links and the per-account Telegram uniques.
   5. Add `call_consent` to `people`. Set every existing person to `yes` (Mehmet confirms they agreed), so the user's calls never stop.
   6. Mehmet's account gets status `approved`.
   - The old code still runs fine (the default fills `account_id`; it never reads `call_consent`).
   - **Before the new code goes live,** Mehmet sets the Supabase settings above (Google, SMTP, Confirm email) and checks he can log in with "Forgot password" or Google. The old code login keeps working until the deploy.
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
- **Sign-up (server):**
  - a Supabase user with no carer creates an account and owner once (a second login reuses it; two first requests at the same time make one account, via the unique `auth_user_id`);
  - the new account gets the browser timezone and 2 call minutes;
  - a 6th person in one account is refused.
- **Sign-up pages (web, with a fake Supabase client like today's `Login.test.tsx`):**
  - sign-up calls `signUp` with the redirect URL and shows "Check your email";
  - a password that breaks a rule is refused before any call, and the rule shows as not met;
  - the two passwords must match;
  - "Continue with Google" calls `signInWithOAuth` with provider `google`;
  - sign-in with a wrong password, and with an unconfirmed email, shows the clear message;
  - forgot / reset password call the right functions;
  - no page calls `signInWithOtp` any more.
- **Approval:**
  - a new account starts `pending` and the super admin's alert chat gets one message with Approve / Reject;
  - while pending or rejected, every data route answers 403 and `/api/me` shows the status;
  - Approve → the routes work; Reject → they stay closed; a second press changes nothing;
  - a button pressed from a chat that is not the super admin's is ignored;
  - Approve sends the "ready" email to the user's address; Reject sends the "not accepted" email;
  - a failed email still approves, and the Telegram message says the email failed;
  - `APPROVAL_REQUIRED=false` → new accounts are approved at once and no message or email is sent;
  - the web page shows the waiting and not-accepted screens.
- **Call consent:**
  - linking Telegram sends the Yes/No question once;
  - Yes → the call step runs; No, `none` or `asked` → the call step is skipped and the alert says why;
  - a changed phone number resets consent and asks again;
  - a consent button pressed from another chat is ignored;
  - "Ask again" works at most once a day.
- **Test call:**
  - refused for a person of another account;
  - refused for a person without consent `yes`;
  - refused with no minutes left;
  - the 4th test call in a day is refused.
- **Contract tests (Supabase repo):**
  - the pair links reject a cross-account child insert;
  - per-account Telegram uniques allow the same chat in two accounts and reject it twice in one.
- **Migration test** on a throwaway database: the backfill gives every row Mehmet's account, every existing person gets consent `yes`, and the old code path still inserts.

## Done when
- All tests pass, including the cross-account suite.
- Mehmet's data is in his account on production, the user's reminders ran through the move, and migration 2 is applied.
- Supabase: sign-up ON, Confirm email ON, Google ON, custom SMTP working.
- By hand on production: a new email + password account (confirmation email arrives, link works) and a new Google account each send Mehmet an approval message; after he approves, each gets the "ready" email and they are used side by side with Mehmet's. Neither sees the other's people, doses or alerts.
- A test person in the new account gets the consent question, says Yes, and only then can get a test call.

## Calls I made (check these)
1. **The user keeps calling without a new question.** The migration marks existing people as `yes`. The alternative (send her the question) risks a gap until she taps Yes.
2. **At most 5 people per account,** to limit abuse.
3. **"Ask again" at most once a day,** so a carer can't spam a person.
4. **A person not on Telegram is never called,** because we can't ask them.
5. **Custom SMTP** (for example Resend) is needed, or confirmation emails won't reach real users.
6. **No public launch** until Phase 4's privacy policy and "delete my account" are live.
7. **Approval emails come from `hello@pillena.com`** through the same email service as the sign-up emails. A failed email does not undo the approval.
8. **The approval message goes to the super admin account's alert contacts** (found by `ADMIN_EMAIL`), so no new Telegram setting is needed.

## Left to the builder
- File and function names beyond those above, and how `forAccount` is built (a wrapper or SQL filters in each method).
- The account name at creation (my call: the part of the email before "@", e.g. "mehmet").
- Whether `events.account_id` is copied from the dose or passed in. It must always be set.
