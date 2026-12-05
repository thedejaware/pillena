-- Day rules (2026-12-05): a schedule runs every day (default), every N days, or N days on / M days off,
-- counted from start_date. block_notice_for = the block start date already announced ("starts again tomorrow").
alter table schedules
  add column day_rule text not null default 'daily' check (day_rule in ('daily', 'every_n_days', 'cycle')),
  add column every_days int check (every_days between 2 and 30),
  add column on_days int check (on_days between 1 and 365),
  add column off_days int check (off_days between 1 and 365),
  add column start_date date,
  add column block_notice_for date;
