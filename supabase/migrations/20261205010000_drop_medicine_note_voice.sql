-- 2026-12-05: reminders are Telegram text messages, so the saved voice-note file id is not needed.
-- The medicine note was never shown on the page or in messages. Both removed (Mehmet's decision).
alter table medicines drop column if exists voice_file_id;
alter table medicines drop column if exists note;
