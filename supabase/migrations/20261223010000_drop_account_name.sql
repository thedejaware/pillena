-- Step 2 of removing accounts.name: the live code no longer reads or sets it.
alter table accounts drop column name;
