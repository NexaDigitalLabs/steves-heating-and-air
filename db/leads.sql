-- Lead log for Steve's analytics dashboard.
-- Run once in the Supabase SQL editor (project hbaayjimfkegfcmjjome).
-- Written by api/_leads.js on every quote, photo/video and chat lead.
-- No personal details are stored here (no name, phone, email or photos).

create table if not exists public.leads (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  source      text not null check (source in ('quote', 'photo_video', 'chat')),
  page        text,          -- page the customer was on, e.g. /murrieta/
  zip         text,          -- 5-digit ZIP when the form asks for it
  service     text,          -- service type or what the customer described
  urgency     text,          -- quote urgency, or 'urgent' / 'standard' for photo leads
  details     jsonb          -- small extras, e.g. {"media_type":"video"}
);

create index if not exists leads_created_at_idx on public.leads (created_at desc);
create index if not exists leads_source_idx on public.leads (source);

-- Locked down: only the server (service role key) can read or write.
alter table public.leads enable row level security;
