-- Jobs waiting to go on the Our Work page (the hub's Website tab, mockup C).
-- SocialMob sends a job here once Steve approves it there; Steve or Mandy then
-- edits the title / write-up, picks the cover photo, and approves or skips it.
-- Run once in the Supabase SQL editor (project "steves-heating").

create table if not exists public.hub_web_jobs (
  id             bigint generated always as identity primary key,
  external_id    text unique,                 -- SocialMob's job id
  service        text,                        -- e.g. "Ductwork"
  city           text,                        -- e.g. "Murrieta"
  title          text not null default '',
  social_caption text,                        -- what was already posted on social
  write_up       text,                        -- written for the website
  photos         jsonb not null default '[]', -- ["https://...", ...]
  video_url      text,
  cover_index    int  not null default 0,
  slug           text unique,                 -- web address, set when first approved: /our-work/<slug>/
  published_at   timestamptz,                 -- first approval
  taken_at       timestamptz,
  status         text not null default 'waiting' check (status in ('waiting', 'approved', 'skipped')),
  decided_by     text,
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- If you ran an earlier copy of this file, this adds the two newer columns.
alter table public.hub_web_jobs add column if not exists slug text unique;
alter table public.hub_web_jobs add column if not exists published_at timestamptz;

create index if not exists hub_web_jobs_status_idx on public.hub_web_jobs (status, taken_at desc);

alter table public.hub_web_jobs enable row level security;  -- server-only (service role)
