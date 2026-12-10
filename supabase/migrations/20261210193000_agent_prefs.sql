-- Preferencias del usuario: qué ve en la interfaz, plan semanal, avisos.
create table public.user_prefs (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  visible jsonb not null default '{"calendar":true,"timer":true,"coachTips":true,"history":true,"voice":true}',
  plan jsonb not null default '{"mon":"push","tue":"pull","wed":"legs","thu":"push","fri":"pull","sat":null,"sun":null}',
  notifications_enabled boolean not null default true,
  notify_time text not null default '18:00',
  updated_at timestamptz not null default now()
);
alter table public.user_prefs enable row level security;
create policy "own prefs" on public.user_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Más ejercicios para cubrir tirón y piernas
insert into public.exercises (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position) values
 ('Curl de bíceps','Brazos','biceps',3,10,10,60,null),
 ('Curl martillo','Brazos','biceps',3,10,10,60,null),
 ('Sentadilla','Piernas','piernas_empuje',4,8,40,120,null),
 ('Prensa','Piernas','piernas_empuje',4,10,100,90,null),
 ('Peso muerto rumano','Piernas','piernas_bisagra',3,10,40,90,null),
 ('Curl femoral','Piernas','piernas_femoral',3,12,30,60,null),
 ('Elevación de gemelos','Piernas','gemelos',4,15,40,45,null);
