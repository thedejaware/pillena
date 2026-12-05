-- Day rule "days of the week" (2026-12-05): week_days holds ISO weekdays, 1 = Monday … 7 = Sunday.
alter table schedules drop constraint if exists schedules_day_rule_check;
alter table schedules
  add constraint schedules_day_rule_check check (day_rule in ('daily', 'every_n_days', 'cycle', 'weekdays')),
  add column week_days int[] check (week_days is null or (cardinality(week_days) between 1 and 7 and week_days <@ array[1, 2, 3, 4, 5, 6, 7]));
