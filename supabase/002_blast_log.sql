-- slingshot: run once in the Supabase SQL Editor (the blast history for /admin).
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
