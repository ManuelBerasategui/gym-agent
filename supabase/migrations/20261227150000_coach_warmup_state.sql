alter table public.session_exercises
  add column if not exists warmup_checked boolean not null default false,
  add column if not exists warmup_done boolean not null default false;
