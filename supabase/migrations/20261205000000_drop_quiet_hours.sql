-- Quiet hours removed on 2026-12-05 (Mehmet's decision): people choose their own reminder times,
-- and a reminder or call may come at any hour. The Railway QUIET_HOURS variable is no longer read.
alter table people drop column if exists quiet_start;
alter table people drop column if exists quiet_end;
