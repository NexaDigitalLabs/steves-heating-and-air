-- /diagnose submissions (api/diagnose.js writes, api/cleanup-old-submissions.js
-- deletes after 7 days). Run in the Supabase SQL editor (project steves-heating).
--
-- The table was first made with a single photo_path column. The code since
-- 2026-12-03 saves every photo, the label photo and video stills as a list
-- (photo_paths), the video's location (video_path) and media_type, so until
-- these columns existed every save and every hourly cleanup failed with
-- "column diagnose_submissions.photo_paths does not exist" (found 2026-12-11).
-- Safe to run again.

alter table public.diagnose_submissions
  add column if not exists photo_paths text[],
  add column if not exists video_path  text,
  add column if not exists media_type  text;

-- Kept for old rows only; nothing writes it any more.
comment on column public.diagnose_submissions.photo_path is 'Old single-photo column, unused since 2026-12-03';
