-- Pillena: first schema.
-- Only the Node service (service key) reads and writes. RLS is on with no policies,
-- so the anon key can read or change nothing.

create table people (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,                         -- E.164, e.g. +9715xxxxxxxx
  telegram_chat_id bigint unique,
  telegram_link_token text unique,             -- one-time code for t.me/<bot>?start=<code>
  telegram_link_expires_at timestamptz,
  timezone text not null default 'Asia/Dubai',
  quiet_start time,                            -- e.g. 22:00; null = use the QUIET_HOURS variable
  quiet_end time,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table medicines (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references people(id) on delete cascade,
  nickname text not null,                      -- "morning pill", never the real drug name
  note text,
  voice_file_id text,                          -- Telegram file_id of the saved voice note
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table schedules (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references medicines(id) on delete cascade,
  kind text not null check (kind in ('fixed', 'interval')),
  times time[],                                -- fixed
  every_hours numeric check (every_hours > 0 and every_hours <= 24),
  window_start time,                           -- interval
  window_end time,
  telegram_count int not null default 3 check (telegram_count between 3 and 10),
  step_wait_minutes int not null default 20 check (step_wait_minutes between 5 and 180),
  call_enabled boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (
    (kind = 'fixed' and times is not null and cardinality(times) > 0)
    or (kind = 'interval' and every_hours is not null and window_start is not null
        and window_end is not null and window_end > window_start)
  )
);

create table doses (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references schedules(id) on delete cascade,
  medicine_id uuid not null references medicines(id) on delete cascade,
  person_id uuid not null references people(id) on delete cascade,
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'taken', 'missed')),
  step_index int not null default 0,
  last_step_at timestamptz,
  confirmed_via text check (confirmed_via in ('telegram', 'call')),
  confirmed_at timestamptz,
  late boolean not null default false,
  missed_reason text check (missed_reason in ('no_answer', 'no_call_minutes', 'quiet_hours')),
  created_at timestamptz not null default now(),
  unique (schedule_id, due_at)                 -- the nightly job can run twice safely
);
create index doses_pending_due on doses (due_at) where status = 'pending';

-- One Telegram message or one phone call, covering one or more doses.
-- Telegram buttons carry "tk:<id>" / "lt:<id>" (callback data is max 64 bytes).
create table reminders (
  id bigint generated always as identity primary key,
  person_id uuid not null references people(id) on delete cascade,
  dose_ids uuid[] not null,
  channel text not null check (channel in ('telegram', 'call')),
  telegram_chat_id bigint,
  telegram_message_id bigint,
  conversation_id text unique,                 -- ElevenLabs conversation (call only)
  call_seconds int,                            -- from the post-call webhook
  created_at timestamptz not null default now()
);
create index reminders_calls on reminders (created_at) where channel = 'call';

create table events (
  id bigint generated always as identity primary key,
  dose_id uuid references doses(id) on delete cascade,
  type text not null,                          -- tg_sent, tg_skipped_unlinked, tg_button, tg_linked, call_started, call_failed, call_webhook, missed, alert_sent, error
  payload jsonb,
  created_at timestamptz not null default now()
);
create index events_dose on events (dose_id);

create table alert_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  telegram_chat_id bigint unique,
  telegram_link_token text unique,
  telegram_link_expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table people enable row level security;
alter table medicines enable row level security;
alter table schedules enable row level security;
alter table doses enable row level security;
alter table events enable row level security;
alter table reminders enable row level security;
alter table alert_contacts enable row level security;
