alter table public.user_prefs
  add column if not exists training_extra_items jsonb not null default '{}';
