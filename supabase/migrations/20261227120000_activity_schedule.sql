alter table public.user_prefs
  add column if not exists activity_habits jsonb not null default '{}',
  add column if not exists training_overrides jsonb not null default '{}',
  add column if not exists training_extras jsonb not null default '{}',
  add column if not exists routine_variety text not null default 'rotate'
    check (routine_variety in ('repeat', 'rotate'));
