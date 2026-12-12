-- Rutinas propias por usuario y ejercicios que el usuario agrega al catálogo.

-- Ejercicios propios: owner = usuario que lo agregó (null = catálogo común).
alter table public.exercises add column if not exists owner uuid references auth.users(id) on delete cascade;
alter table public.exercises drop constraint if exists exercises_name_key;
create unique index if not exists exercises_common_name on public.exercises (lower(name)) where owner is null;
create unique index if not exists exercises_owner_name on public.exercises (owner, lower(name)) where owner is not null;

drop policy if exists "exercises readable" on public.exercises;
create policy "exercises readable" on public.exercises for select to authenticated using (owner is null or owner = auth.uid());
create policy "own exercises insert" on public.exercises for insert to authenticated with check (owner = auth.uid());

-- Rutina guardada por grupo (push, pull, legs, full). items: [{exerciseId, name, sets, reps, weightKg}]
create table public.user_routines (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null check (key in ('push','pull','legs','full')),
  title text not null check (char_length(title) between 1 and 60),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.user_routines enable row level security;
create policy "own routines" on public.user_routines for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
