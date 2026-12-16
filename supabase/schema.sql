-- slingshot: run once in the Supabase dashboard (SQL Editor → New query → paste → Run).

create table if not exists public.subscribers (
  id           bigint generated always as identity primary key,
  name         text,
  phone        text not null unique,          -- E.164, e.g. +14155550123
  source       text not null default 'site',  -- 'site' or 'import'
  opted_out    boolean not null default false, -- set when Twilio says they replied STOP (error 21610)
  created_at   timestamptz not null default now()
);

-- Row-level security on with no policies: the public (anon) key can't read or write anything.
-- Only the server (api/ on Vercel and scripts/ on this Mac, with the service-role key) can.
alter table public.subscribers enable row level security;
