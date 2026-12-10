alter table public.user_prefs
  add column if not exists goal text check (goal in ('strength','hypertrophy','endurance')),
  add column if not exists days_per_week int check (days_per_week between 1 and 7),
  add column if not exists height_cm numeric(5,1),
  add column if not exists weight_kg numeric(5,1);
