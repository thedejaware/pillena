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
