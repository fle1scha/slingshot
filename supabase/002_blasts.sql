-- slingshot: run once in the Supabase SQL Editor (added for the /admin blast page).
create table if not exists public.blasts (
  id          bigint generated always as identity primary key,
  body        text not null,
  status      text not null default 'sending',
  recipients  int  not null default 0,
  sent        int  not null default 0,
  failed      int  not null default 0,
  failures    jsonb not null default '[]',
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.blasts enable row level security;
