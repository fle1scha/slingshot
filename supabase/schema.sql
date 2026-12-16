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

-- Blasts sent from /admin: one row per send to everyone. Also stops the same text going out twice by accident.
create table if not exists public.blast_log (
  id          bigint generated always as identity primary key,
  body        text not null,
  status      text not null default 'sending',  -- 'sending', 'done'
  recipients  int  not null default 0,
  sent        int  not null default 0,
  failed      int  not null default 0,
  failures    jsonb not null default '[]',      -- [{ phone, code }]
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.blast_log enable row level security;
