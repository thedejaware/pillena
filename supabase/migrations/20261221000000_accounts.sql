-- Phase 1, migration 1: many accounts.
-- One transaction. The old server code keeps working after it runs:
-- every account_id column has a temporary default (the super admin account),
-- so old inserts still land in that account. Migration 2 (after go-live) drops the defaults
-- and drops the signups table.
begin;

-- ---------- plans: what a family gets. Change a row with SQL and the server reads it at once. ----------
create table plans (
  id text primary key,                          -- 'free', 'calls_5', 'calls_10', 'super_admin'
  name text not null,
  calls_enabled boolean not null,
  call_minutes_per_month int not null check (call_minutes_per_month >= 0),  -- safety cap per family; 0 when calls are off
  max_people int not null check (max_people > 0),
  price_cents int not null check (price_cents >= 0),
  currency text not null default 'USD',
  is_public boolean not null default true,      -- false: never shown for sale (super admin)
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

insert into plans (id, name, calls_enabled, call_minutes_per_month, max_people, price_cents, currency, is_public, sort_order) values
  ('free', 'Free', false, 0, 5, 0, 'USD', true, 0),
  ('calls_5', 'AI calls, up to 5 people', true, 30, 5, 500, 'USD', true, 1),
  ('calls_10', 'AI calls, up to 10 people', true, 60, 10, 1000, 'USD', true, 2),
  ('super_admin', 'Super admin', true, 15, 5, 0, 'USD', false, 3)
on conflict (id) do nothing;

-- ---------- accounts and carers ----------
create table accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan_id text not null default 'free' references plans(id),
  timezone text not null default 'Asia/Dubai',
  created_at timestamptz not null default now()
);

create table carers (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts(id) on delete cascade,
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,  -- Delete user in Supabase removes the carer
  email text not null,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);
create index carers_account on carers (account_id);

-- Created now, used only when payments come. No code reads it in Phase 1.
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts(id) on delete cascade,
  plan_id text not null references plans(id),
  status text not null check (status in ('active', 'past_due', 'canceled')),
  provider text not null check (provider in ('manual', 'stripe', 'revenuecat')),
  provider_customer_id text,
  provider_subscription_id text unique,
  current_period_start timestamptz,
  current_period_end timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index subscriptions_one_live on subscriptions (account_id) where status in ('active', 'past_due');

alter table plans enable row level security;
alter table accounts enable row level security;
alter table carers enable row level security;
alter table subscriptions enable row level security;

-- When the last carer of an account is gone (Delete user in Supabase), the account goes too,
-- and every row of the account follows by cascade.
create function carers_delete_empty_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from carers where account_id = old.account_id) then
    delete from accounts where id = old.account_id;
  end if;
  return null;
end;
$$;

create trigger carers_delete_empty_account
  after delete on carers
  for each row execute function carers_delete_empty_account();

-- ---------- the super admin account, and account_id on every data table ----------
do $$
declare
  n int;
  uid uuid;
  mail text;
  acc uuid;
  t text;
begin
  -- The only login today is the owner's. Fail loudly otherwise: a wrong guess would hide the live data.
  select count(*) into n from auth.users;
  if n = 0 then
    -- A fresh install: no logins and no data yet. No super admin account, and no default on account_id.
    if exists (select 1 from people) then
      raise exception 'Expected exactly one login in auth.users, found 0 (but people has rows)';
    end if;
    foreach t in array array['people', 'medicines', 'schedules', 'doses', 'reminders', 'events', 'alert_contacts'] loop
      execute format('alter table %I add column account_id uuid not null references accounts(id) on delete cascade', t);
      execute format('create index %I on %I (account_id)', t || '_account', t);
    end loop;
    return;
  end if;
  if n <> 1 then
    raise exception 'Expected exactly one login in auth.users, found %', n;
  end if;
  select id, lower(email) into uid, mail from auth.users;

  insert into accounts (name, plan_id, timezone) values ('Pillena', 'super_admin', 'Asia/Dubai') returning id into acc;
  insert into carers (account_id, auth_user_id, email, role) values (acc, uid, coalesce(mail, ''), 'owner');

  -- Existing rows get the super admin account; later inserts without account_id (old code) do too.
  foreach t in array array['people', 'medicines', 'schedules', 'doses', 'reminders', 'events', 'alert_contacts'] loop
    execute format('alter table %I add column account_id uuid not null default %L references accounts(id) on delete cascade', t, acc);
    execute format('create index %I on %I (account_id)', t || '_account', t);
  end loop;
end;
$$;

-- ---------- links that cannot cross accounts ----------
alter table people add constraint people_id_account_unique unique (id, account_id);
alter table medicines add constraint medicines_id_account_unique unique (id, account_id);
alter table schedules add constraint schedules_id_account_unique unique (id, account_id);
alter table doses add constraint doses_id_account_unique unique (id, account_id);

alter table medicines add constraint medicines_person_account_fk
  foreign key (person_id, account_id) references people (id, account_id) on delete cascade;
alter table schedules add constraint schedules_medicine_account_fk
  foreign key (medicine_id, account_id) references medicines (id, account_id) on delete cascade;
alter table doses add constraint doses_schedule_account_fk
  foreign key (schedule_id, account_id) references schedules (id, account_id) on delete cascade;
alter table doses add constraint doses_medicine_account_fk
  foreign key (medicine_id, account_id) references medicines (id, account_id) on delete cascade;
alter table doses add constraint doses_person_account_fk
  foreign key (person_id, account_id) references people (id, account_id) on delete cascade;
alter table reminders add constraint reminders_person_account_fk
  foreign key (person_id, account_id) references people (id, account_id) on delete cascade;
-- events.dose_id may be null (block notices): then the pair rule is not checked.
alter table events add constraint events_dose_account_fk
  foreign key (dose_id, account_id) references doses (id, account_id) on delete cascade;

-- The pair links replace the single-column links. PostgREST needs exactly one relationship
-- between two tables for an embed (select('*, medicines(*)')); two would answer HTTP 300.
alter table medicines drop constraint medicines_person_id_fkey;
alter table schedules drop constraint schedules_medicine_id_fkey;
alter table doses drop constraint doses_schedule_id_fkey;
alter table doses drop constraint doses_medicine_id_fkey;
alter table doses drop constraint doses_person_id_fkey;
alter table reminders drop constraint reminders_person_id_fkey;
alter table events drop constraint events_dose_id_fkey;

-- ---------- Telegram links are unique per account, not globally ----------
alter table people drop constraint people_telegram_chat_id_key;
alter table alert_contacts drop constraint alert_contacts_telegram_chat_id_key;
alter table people add constraint people_account_telegram_chat_unique unique (account_id, telegram_chat_id);
alter table alert_contacts add constraint alert_contacts_account_telegram_chat_unique unique (account_id, telegram_chat_id);

-- ---------- call consent ----------
alter table people
  add column call_consent text not null default 'none' check (call_consent in ('none', 'asked', 'yes', 'no')),
  add column call_consent_at timestamptz,
  add column call_consent_asked_at timestamptz;
-- Everyone already in the system agreed (the owner confirmed it), so live calls never stop during the move.
update people set call_consent = 'yes', call_consent_at = now();

-- ---------- new missed reasons ----------
alter table doses drop constraint doses_missed_reason_check;
alter table doses add constraint doses_missed_reason_check
  check (missed_reason in ('no_answer', 'no_call_minutes', 'no_call_consent', 'calls_off', 'quiet_hours'));

commit;
