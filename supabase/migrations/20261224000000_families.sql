-- Clearer names. Only names change; no row is changed.
--   accounts -> families, carers -> family_users, account_id -> family_id, carers.auth_user_id -> user_id
-- family_users links a login (auth.users) to a family.
begin;
set local lock_timeout = '5s';

alter table accounts rename to families;
alter table carers rename to family_users;
alter table family_users rename column auth_user_id to user_id;

alter table family_users rename column account_id to family_id;
alter table subscriptions rename column account_id to family_id;
alter table people rename column account_id to family_id;
alter table medicines rename column account_id to family_id;
alter table schedules rename column account_id to family_id;
alter table doses rename column account_id to family_id;
alter table reminders rename column account_id to family_id;
alter table events rename column account_id to family_id;
alter table alert_contacts rename column account_id to family_id;

-- A function body keeps the old names, so it is written again.
-- When the last user of a family is gone (Delete user in Supabase), the family and all its rows go too.
alter function carers_delete_empty_account() rename to family_users_delete_empty_family;
create or replace function family_users_delete_empty_family() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from family_users where family_id = old.family_id) then
    delete from families where id = old.family_id;
  end if;
  return null;
end;
$$;
alter trigger carers_delete_empty_account on family_users rename to family_users_delete_empty_family;

-- The names of links and indexes follow the new names. Renaming a constraint renames its index too.
do $$
declare
  r record;
begin
  for r in
    select conrelid::regclass as tbl, conname as old_name,
      replace(replace(replace(replace(replace(conname, 'accounts_', 'families_'), 'carers_', 'family_users_'), 'auth_user_id', 'user_id'), 'account_id', 'family_id'), '_account', '_family') as new_name
    from pg_constraint
    where connamespace = 'public'::regnamespace and conname ~ 'account|carer'
  loop
    execute format('alter table %s rename constraint %I to %I', r.tbl, r.old_name, r.new_name);
  end loop;
  for r in
    select indexname as old_name, replace(replace(indexname, 'carers_', 'family_users_'), '_account', '_family') as new_name
    from pg_indexes
    where schemaname = 'public' and indexname ~ 'account|carer'
  loop
    execute format('alter index public.%I rename to %I', r.old_name, r.new_name);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

commit;
