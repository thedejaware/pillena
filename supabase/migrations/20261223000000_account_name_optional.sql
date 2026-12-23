-- Step 1 of removing accounts.name: the new code no longer sets it, so it must be optional before that code goes live.
-- The user of an account is linked through carers (auth_user_id, account_id).
alter table accounts alter column name drop not null;
