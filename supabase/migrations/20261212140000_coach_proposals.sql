-- Propuestas proactivas del coach. Nunca se aplican solas: el usuario acepta o descarta.
create table public.coach_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('swap','rotate','add_set','add_reps')),
  routine_key text not null check (routine_key in ('push','pull','legs','full')),
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  to_exercise_id uuid references public.exercises(id) on delete cascade,
  message text not null check (char_length(message) <= 300),
  status text not null default 'pending' check (status in ('pending','accepted','dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index coach_proposals_user on public.coach_proposals (user_id, status, created_at desc);
-- Una sola propuesta pendiente por usuario.
create unique index coach_proposals_one_pending on public.coach_proposals (user_id) where status = 'pending';
alter table public.coach_proposals enable row level security;
create policy "own proposals" on public.coach_proposals for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
