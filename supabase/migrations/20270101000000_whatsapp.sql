-- WhatsApp next to Telegram. Only adds things: no row, column or table is changed or removed.
-- The code from before this file keeps working after it runs.
-- The new code works before it runs too, as long as the WHATSAPP_ settings are not set.
begin;
set local lock_timeout = '5s';

-- ---------- links: WhatsApp's own user id, as text. It is not the phone number. ----------
alter table people
  add column whatsapp_user_id text,
  add column whatsapp_last_message_at timestamptz;   -- their last message to us; normal messages are allowed for 24 hours after it
alter table alert_contacts
  add column whatsapp_user_id text,
  add column whatsapp_last_message_at timestamptz;

-- One WhatsApp user is at most one person and one alert contact in a family, like a Telegram chat.
alter table people add constraint people_family_whatsapp_user_unique unique (family_id, whatsapp_user_id);
alter table alert_contacts add constraint alert_contacts_family_whatsapp_user_unique unique (family_id, whatsapp_user_id);
create index people_whatsapp_user on people (whatsapp_user_id) where whatsapp_user_id is not null;
create index alert_contacts_whatsapp_user on alert_contacts (whatsapp_user_id) where whatsapp_user_id is not null;

-- ---------- reminders and answers ----------
alter table reminders add column whatsapp_user_id text;   -- who got it; only this user may press its buttons
create index reminders_whatsapp_user on reminders (whatsapp_user_id) where whatsapp_user_id is not null;

-- The same rules with one more allowed value.
alter table reminders drop constraint reminders_channel_check;
alter table reminders add constraint reminders_channel_check check (channel in ('telegram', 'call', 'whatsapp'));
alter table doses drop constraint doses_confirmed_via_check;
alter table doses add constraint doses_confirmed_via_check check (confirmed_via in ('telegram', 'call', 'whatsapp'));

-- ---------- alerts that may have to be sent again ----------
-- WhatsApp can report "not delivered" minutes later. Only ids are kept; the text is made new each time.
alter table alert_contacts add constraint alert_contacts_id_family_unique unique (id, family_id);
create table whatsapp_alerts (
  id bigint generated always as identity primary key,
  family_id uuid not null references families(id) on delete cascade,
  contact_id uuid not null,
  person_id uuid not null,
  dose_ids uuid[] not null,
  kind text not null check (kind in ('missed', 'late_taken')),
  tries int not null default 1,
  retry_at timestamptz,                              -- null: nothing to do
  created_at timestamptz not null default now(),
  constraint whatsapp_alerts_contact_family_fk foreign key (contact_id, family_id) references alert_contacts (id, family_id) on delete cascade,
  constraint whatsapp_alerts_person_family_fk foreign key (person_id, family_id) references people (id, family_id) on delete cascade
);
create index whatsapp_alerts_family on whatsapp_alerts (family_id);
create index whatsapp_alerts_retry on whatsapp_alerts (retry_at) where retry_at is not null;

-- ---------- events that were already handled ----------
-- WhatsApp can send the same event again for 7 days. The id is a hash, so it does not show who wrote.
create table whatsapp_events (
  id text primary key,
  created_at timestamptz not null default now()
);

alter table whatsapp_alerts enable row level security;
alter table whatsapp_events enable row level security;

notify pgrst, 'reload schema';

commit;
