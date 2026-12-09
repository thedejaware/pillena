-- Public waiting list on pillena.com (2026-12-10): visitors leave an email, Mehmet gets a Telegram note.
-- No account is created. Only the server (service key) reads or writes this table.
create table signups (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) <= 254),
  created_at timestamptz not null default now()
);

alter table signups enable row level security;
