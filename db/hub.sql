-- Steve's lead hub (the dashboard at /hub/).
-- Run once in the Supabase SQL editor (project hbaayjimfkegfcmjjome).
-- Safe to run again: everything is "if not exists".
--
-- Only the server (service role key) reads or writes these tables: row level
-- security is on and there are no policies, so the public anon key sees nothing.

-- People who can sign in (Steve, Mandy). Add a person with:
--   insert into public.hub_users (email, name) values ('someone@example.com', 'Mandy');
create table if not exists public.hub_users (
  id          bigint generated always as identity primary key,
  email       text not null unique check (email = lower(email)),
  name        text not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- One-time sign-in links (only a hash of the link is kept; 20 minutes, single use).
create table if not exists public.hub_login_tokens (
  token_hash  text primary key,
  user_id     bigint not null references public.hub_users (id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- Every inquiry, whatever it came from: one row per customer conversation.
-- channel: facebook, instagram (relayed by SocialMob), quote, photo_video, chat
-- (this website), hcp, nextdoor (later).
create table if not exists public.hub_conversations (
  id                  bigint generated always as identity primary key,
  channel             text not null check (channel in ('facebook','instagram','quote','photo_video','chat','hcp','nextdoor')),
  external_id         text,           -- SocialMob conversation id, etc.
  customer_name       text,
  customer_handle     text,           -- Instagram username
  phone               text,
  email               text,
  place               text,           -- city or ZIP
  summary             text,           -- one line for the list
  details             jsonb,
  status              text not null default 'new' check (status in ('new','done')),
  done_by             text,           -- "Mandy", "Steve", or the app it was answered in
  done_at             timestamptz,
  can_reply_until     timestamptz,    -- Meta's reply window (Facebook / Instagram)
  last_message_at     timestamptz not null default now(),
  contact_expires_at  timestamptz,    -- website leads: name/phone/email are cleared after this
  created_at          timestamptz not null default now(),
  unique (channel, external_id)
);
create index if not exists hub_conversations_last_idx on public.hub_conversations (last_message_at desc);

create table if not exists public.hub_messages (
  id               bigint generated always as identity primary key,
  conversation_id  bigint not null references public.hub_conversations (id) on delete cascade,
  external_id      text unique,      -- "sm:<SocialMob message id>"
  direction        text not null check (direction in ('in','out')),
  text             text,
  attachments      jsonb,
  sent_by          text,
  sent_at          timestamptz not null default now()
);
create index if not exists hub_messages_conv_idx on public.hub_messages (conversation_id, sent_at);

-- Alert switches, per person and per source. No row = phone alert on, email off.
-- source: facebook, instagram, website, google_review, hcp, nextdoor
create table if not exists public.hub_alert_prefs (
  user_id  bigint not null references public.hub_users (id) on delete cascade,
  source   text not null,
  push     boolean not null default true,
  email    boolean not null default false,
  primary key (user_id, source)
);

-- Phones (and browsers) that turned alerts on.
create table if not exists public.hub_push_subs (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references public.hub_users (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);

-- Google Business Profile, saved by the hourly/nightly sync (api/hub-sync.js).
create table if not exists public.gbp_daily (
  day     date not null,
  metric  text not null,   -- CALL_CLICKS, WEBSITE_CLICKS, BUSINESS_DIRECTION_REQUESTS, impressions…
  value   integer not null default 0,
  primary key (day, metric)
);

create table if not exists public.gbp_keywords (
  month        date not null,  -- first day of the month
  term         text not null,
  count        integer,        -- null when Google only says "under N"
  under        integer,
  primary key (month, term)
);

create table if not exists public.gbp_reviews (
  review_id   text primary key,
  stars       integer,
  reviewer    text,
  comment     text,
  created_at  timestamptz,
  seen_at     timestamptz not null default now()
);

-- Small bookkeeping values (sync cursors).
create table if not exists public.hub_state (
  key         text primary key,
  value       text,
  updated_at  timestamptz not null default now()
);

alter table public.hub_users          enable row level security;
alter table public.hub_login_tokens   enable row level security;
alter table public.hub_conversations  enable row level security;
alter table public.hub_messages       enable row level security;
alter table public.hub_alert_prefs    enable row level security;
alter table public.hub_push_subs      enable row level security;
alter table public.gbp_daily          enable row level security;
alter table public.gbp_keywords       enable row level security;
alter table public.gbp_reviews        enable row level security;
alter table public.hub_state          enable row level security;
