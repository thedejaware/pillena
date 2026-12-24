# Phase 1 go-live runbook

Phase 1 turns Pillena from one family into many accounts. Sign-up is open and has no approval.

**Mehmet runs or approves every step that changes production.** An agent or helper must not run the
`supabase` CLI, Railway commands or SQL on production. Keys, tokens and passwords never go in chat or in git.

Do the steps in this order.

## 1. Dashboard steps (Mehmet does these himself)

1. **Resend**: create an account, add the domain `pillena.com`, then add the DNS records Resend shows
   in Cloudflare. Wait until Resend says the domain is verified.
2. **Supabase → Authentication**:
   - Sign-up: keep it **off** for now. Turn it on in step 5, after the code is deployed. A sign-up
     before migration 1 would stop migration 1.
   - **Confirm email**: **on**.
   - **Email Templates**: open "Confirm signup" and "Reset password". Both must use `{{ .ConfirmationURL }}`
     (a link). They must not use a 6-digit `{{ .Token }}` code. The old login used codes, so the templates
     may have been edited.
   - Minimum password length: **8**.
   - **SMTP Settings**: custom SMTP with Resend. This is the only place the Resend key goes. It is not a
     Railway variable.
   - **Providers → Google**: create an OAuth client in Google Cloud. Its redirect URI is
     `https://pvnnbzbumfrfwkvvhmhw.supabase.co/auth/v1/callback`. Paste the client id and secret into Supabase.
   - **URL Configuration**:
     - Site URL: `https://pillena.com`
     - Redirect URLs: `https://pillena.com/**`, `http://localhost:5173/**`, `http://localhost:3000/**`
3. **Cloudflare → Email Routing**: make `hello@pillena.com` forward to your own inbox. It is the contact
   address on the privacy page.

## 2. Check your login

Check that your login still works with the old code. Setting a password comes after step 5.

## 3. Backup

1. Check that the Supabase daily backup exists (Database → Backups).
2. Make a manual `pg_dump` of the public tables. Keep the file out of git.

## 4. Migration 1

0. Before production, run `test/migration-accounts.test.ts` and `test/repo.supabase.test.ts` once against a
   local database from `supabase start` (needs Docker). Never use production. Passing means every test in
   both files is green and none is skipped. `supabase start` gives an empty local database, and migration 1
   now applies cleanly to it.
1. Check that no reminder is open. Run this SQL; `open_now` must be 0. Do not deploy during a test call.
   `select count(*) as open_now from doses where status='pending' and due_at < now() + interval '20 minutes';`
2. Run `supabase db push`. It applies `20261221000000_accounts.sql`. On production it stops with an error unless
   `auth.users` has exactly one row (your login). (An empty install with no people also passes.)
3. Check:
   - Every row in `people`, `medicines`, `schedules`, `doses`, `reminders`, `events` and `alert_contacts`
     has the super admin account's id in `account_id`.
   - Every existing person has `call_consent = 'yes'`.
   - `select id, plan_id from accounts;` shows one account on `super_admin`.

The old server code keeps working after migration 1, because the `account_id` columns have a temporary default.

## 5. Deploy the code

1. Merge the branch and push it. Railway deploys it.
2. Wait until `/health` shows the new commit.
3. Check that a reminder still flows (Telegram message arrives, **Taken** works).
4. In Supabase → Authentication, turn **Sign-up** on.
5. On the new login page, use **Forgot password** and set a password. The email comes through the new SMTP,
   so this also proves the SMTP works.
6. The old Railway variable `CALL_MINUTES_PER_MONTH` is no longer used. Mehmet can delete it himself.

## 6. The waiting list, then migration 2

1. **Waiting list (own step).** The `signups` table holds the waiting-list emails. Migration 2 deletes it
   for good.
   - Mehmet runs this himself if he wants to write to those people: `select email, created_at from signups;`
   - Copy the emails somewhere safe, outside git.
   - Mehmet says OK to delete the table. Do not continue before that.
2. **Migration 2.** After the first real tick on the new code, add the file
   `supabase/migrations/20261222000000_drop_account_defaults.sql`, then run `supabase db push`. It is not in the branch before this step,
   because `supabase db push` would apply it together with migration 1.

   ```sql
   -- Phase 1, migration 2: the server always sets account_id now.
   -- Drop the temporary defaults, so a missing account_id is an error from here on.
   begin;

   alter table people alter column account_id drop default;
   alter table medicines alter column account_id drop default;
   alter table schedules alter column account_id drop default;
   alter table doses alter column account_id drop default;
   alter table reminders alter column account_id drop default;
   alter table events alter column account_id drop default;
   alter table alert_contacts alter column account_id drop default;

   -- The waiting list is not needed after Phase 1.
   drop table if exists signups;

   commit;
   ```

3. Run `supabase db push`.
4. Check:
   - `signups` is gone.
   - A new row (for example a new person made on the website) still gets its `account_id` from the code.

## 7. Manual checks on production ("Done when")

- Mehmet's data is in his account, and the family's reminders ran through the move.
- Supabase: sign-up on, Confirm email on, Google on, custom SMTP working.
- A new email + password account: the confirmation email arrives and its link works. A new Google account
  works too. Each sends Mehmet an info-only Telegram notice. Each is used side by side with Mehmet's.
  Neither sees the other's people, doses or alerts.
- A test person in a new account gets the consent question on Telegram, says Yes, taps "Share my phone number",
  and only then can get a test call (if the account's plan has calls on). When the Telegram number is not the
  saved number, calls stay off.

## 8. How to stop an account

Supabase → Authentication → Users:

- **Ban user**: their login and the website stop at once. Their people's Telegram reminders keep going.
- **Delete user**: the account and all its data are deleted (migration 1's cascade and trigger).

To find a family id by email (since 2026-12-23 the tables are `families` and `family_users`, before `accounts` and `carers`):

```sql
select family_id from family_users where email = '<email>';
```

## 9. Turn AI calls on for a family

One SQL line (replace `<family id>`):

```sql
update families set plan_id = 'calls_5' where id = '<family id>';
```

`'free'` turns calls off again. Use `calls_10` for up to 10 people.

To change a plan's minute cap, people limit or price:

```sql
update plans set call_minutes_per_month = <n> where id = 'calls_5';
```

The same works for `max_people` and `price_cents`. It takes effect on the next request and the next tick.
No deploy is needed.

Check the minute caps against the real cost per call minute before selling a plan.
