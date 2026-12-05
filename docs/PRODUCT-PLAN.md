# Pillena as a product — plan (not built)

Written 2026-12-06. Status: **plan only**. Nothing in this file is built yet.

## The goal in one line
Anyone can sign up. They add the people they care for (a wife, a husband, a parent, or themselves). Pillena reminds those people. The person who signed up gets the alerts.

## Words used in this plan
- **Account:** one sign-up, e.g. Mehmet.
- **Carer:** a person who uses the website and gets alerts. An account has one or more carers.
- **Person:** someone who gets reminders on Telegram and phone calls, e.g. Sena. A person belongs to one account.

## What is single-user today (what must change)
| Today | Why it blocks other users |
|---|---|
| Login works only for one email (`ADMIN_EMAIL`, checked in `src/http/admin.ts`). | Nobody else can log in. |
| The tables (`people`, `medicines`, `schedules`, `doses`, `reminders`, `events`, `alert_contacts`) have **no owner column**. | Every user would see everyone's data. |
| Call minutes are one global limit (`CALL_MINUTES_PER_MONTH = 15`). | One user could use up everyone's minutes and our money. |
| `pillena.com` opens the admin page directly. | There is no page that explains the product, and no sign-up. |
| Calls can go to any number we type. | A stranger could use Pillena to call people who did not agree. |

What already works for many users with no change:
- **Telegram:** one bot, with one-time link codes per person.
- **Calls:** one ElevenLabs agent with names passed in for each call.
- **Times:** each person has their own timezone.
- **Engine:** the reminder steps run per dose, not per user.

## Phases

### Phase 0 — Prove it first (2–4 weeks, almost no code)
- Use Pillena every day with Sena: Revlimid 21/7, vitamin D, Ostrojen. Write down every problem.
- Talk to 5–10 people who look after a parent or partner's medicine. Ask: would you use it, and would you pay?
- Put a one-page site on pillena.com with a waiting list (email only).
- **Done when:** 3 or more people say "I want this now", and our own use has run 2 weeks without surprises.

### Phase 1 — Many accounts, safely (the core change)
1. **New table `accounts`:** `id`, name, plan, call-minute limit, created date.
2. **New table `carers`:** `account_id`, email, role (`owner` / `member`). Sign-up creates the account and its owner.
3. **`account_id` on every table** that holds user data. Migrate today's data into "Mehmet's account".
4. **Every query filters by the signed-in carer's account.** This happens in one place in the repo layer, so a page can never forget it. As a second wall, add Supabase RLS rules (row-level security: the database itself refuses other accounts' rows).
5. **Tests first:** "account A never sees, changes or deletes account B's data", for every API route. This is the most important test file in the project.
6. Login: the same email code as today, but open to any email. A new email creates an account.
- **Done when:** two test accounts are used side by side, and none of their data mixes, in tests and by hand.

### Phase 2 — Self-serve onboarding
- **Sign-up:** "Who are you caring for?", then name, phone and timezone.
- **Link Telegram:** the same link as today, sent to the person (the page can share it to WhatsApp or SMS from the carer's own phone).
- **Consent for calls (new):** before calls are switched on, the person gets a Telegram message: *"Pillena may call you at +971… if you miss a dose. OK?"* with a Yes button. With no Yes, there are no calls. This protects strangers and us.
- **First reminder test:** "Send a test message now" and "Call me now" (both exist today).
- **Alerts:** the carer links their own Telegram for alerts (exists today). Each account has its own alert contacts.
- **Family sharing:** the owner invites another carer by email (e.g. a sister also gets alerts for mum).
- **Self-care:** a person can be "myself", so the carer and the person are the same.

### Phase 3 — Limits and money
- **Costs per account:** Telegram is free. A call costs about $0.10–0.15 per minute (ElevenLabs + Twilio).
- **Plans (proposal):**
  - **Free:** Telegram reminders + alerts, unlimited; 2 call minutes per month to try it.
  - **Plus (~$5/month):** 30 call minutes per month, up to 5 people.
  - Hard stop at the limit, as today: the call step is skipped and the alert says so.
- **Payments:** Stripe Checkout + Customer Portal (works for a UAE business). A webhook sets the account's plan. No card data ever touches our server.
- **Cost guard:** a daily total of call minutes across all accounts, with an alert to Mehmet if it jumps.

### Phase 4 — Trust, privacy and safety
- **Health data:** medicine names are sensitive. Keep the "use a nickname" hint. Encrypt backups (Supabase does this). Ask for the least data possible.
- **Privacy policy + terms:** "not medical advice", what we store, where (Supabase Seoul, Railway Singapore), how to delete.
- **Delete my account:** removes everything, with an export first (JSON/CSV).
- **Abuse limits:**
  - at most N people per account;
  - calls only to people who said Yes;
  - only allowed countries (Twilio geo permissions);
  - limits on sign-up and test calls.
- **Audit log:** who changed what (the `events` table already does part of this).

### Phase 5 — Public launch
- **Landing page:** what it does, a 30-second demo, price, sign-up. The app moves to `pillena.com/app`.
- **Help page:** linking Telegram, what the call sounds like, FAQ.
- **Support:** one email address.
- **Monitoring:** error alerts (Sentry or similar), the daily cost report, uptime check on `/health`.
- **Languages:** messages and calls in English first. Turkish and Arabic next (the ElevenLabs agent and message texts per account or person).

## Rough size
| Phase | Work |
|---|---|
| 0 | 2–4 weeks of use and calls; landing page 1 day |
| 1 | about 1 week (the riskiest part: data separation) |
| 2 | about 1 week |
| 3 | 3–5 days |
| 4 | 3–5 days |
| 5 | about 1 week |

## Biggest risks
1. **Data leaking between accounts.** Prevented by one central filter, RLS as a second wall, and tests for every route.
2. **Call costs or abuse.** Prevented by consent first, limits per plan and a daily cost alert.
3. **Telegram is not universal.** Many people outside the UAE prefer WhatsApp. WhatsApp needs Meta business approval and paid message templates. Plan it as a later channel, not for launch.
4. **Medical trust.** Be clear that Pillena is a reminder, not a doctor or a dosing tool.

## Decisions (Mehmet, 2026-12-06)
- **Timing:** start Phase 1 now (Phase 0 use and interviews run in parallel, not first).
- **Money:** free + paid calls. Telegram reminders are free; a small monthly plan (~$5) adds phone calls.
- **Countries:** anywhere. This moves some work earlier:
  - **Call limits per country:** call prices differ a lot (e.g. some African and island numbers cost 10× more). Allow calls only to a list of countries in Twilio, and set limits per plan.
  - **Caller ID:** our US number (+1 510…) may look like spam abroad. Later, local numbers for the biggest countries.
  - **Privacy laws:** with EU users, GDPR applies. Privacy policy, data export and delete (Phase 4) must be ready **before** public sign-up opens, not after.
  - **Language:** English first; the call agent and message texts must be ready for more languages.
- **Family sharing:** yes, from launch. The owner invites other carers by email (Phase 2).
