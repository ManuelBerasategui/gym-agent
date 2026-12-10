-- Gym Agent: esquema base. Todo por usuario (auth anónima) con RLS.

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  muscle_group text not null,
  swap_group text not null,           -- ejercicios equivalentes comparten swap_group
  default_sets int not null default 3,
  default_reps int not null default 10,
  default_weight_kg numeric(6,2) not null default 20,
  rest_seconds int not null default 75,
  routine_position int                -- null = no está en la rutina por defecto
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  session_date date not null default ((now() at time zone 'America/Argentina/Buenos_Aires')::date),
  status text not null default 'active' check (status in ('active','finished')),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.session_exercises (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id),
  position int not null,
  target_sets int not null,
  target_reps int not null,
  target_weight_kg numeric(6,2) not null,
  rest_seconds int not null
);

create table public.sets (
  id uuid primary key default gen_random_uuid(),
  session_exercise_id uuid not null references public.session_exercises(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  set_number int not null,
  reps int not null check (reps > 0),
  weight_kg numeric(6,2) not null check (weight_kg >= 0),
  rest_seconds int,
  feel text check (feel in ('easy','ok','hard')),
  created_at timestamptz not null default now()
);

create index on public.sessions (user_id, session_date);
create index on public.session_exercises (session_id, position);
create index on public.sets (session_exercise_id, set_number);
create index on public.sets (user_id, created_at desc);

alter table public.exercises enable row level security;
alter table public.sessions enable row level security;
alter table public.session_exercises enable row level security;
alter table public.sets enable row level security;

create policy "exercises readable" on public.exercises for select to authenticated using (true);
create policy "own sessions" on public.sessions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own session_exercises" on public.session_exercises for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own sets" on public.sets for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Realtime para reflejar la sesión en vivo (opcional)
alter publication supabase_realtime add table public.sets;

-- Catálogo (rutina por defecto = los 6 con routine_position)
insert into public.exercises (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position) values
 ('Press banca','Pecho','pecho_press',4,8,42.5,90,1),
 ('Jalón al pecho','Espalda','espalda_vertical',3,10,35,75,2),
 ('Press militar','Hombros','hombro_press',3,10,12,75,3),
 ('Remo sentado','Espalda','espalda_horizontal',3,12,30,60,4),
 ('Elevaciones laterales','Hombros','hombro_lateral',3,12,6,60,5),
 ('Tríceps en polea','Brazos','triceps',3,12,20,60,6),
 ('Press inclinado con mancuernas','Pecho','pecho_press',4,10,16,90,null),
 ('Press de pecho en máquina','Pecho','pecho_press',3,10,35,75,null),
 ('Dominadas asistidas','Espalda','espalda_vertical',3,8,30,90,null),
 ('Jalón agarre cerrado','Espalda','espalda_vertical',3,10,32.5,75,null),
 ('Remo con mancuerna','Espalda','espalda_horizontal',3,10,18,75,null),
 ('Remo en máquina','Espalda','espalda_horizontal',3,12,30,60,null),
 ('Press de hombros en máquina','Hombros','hombro_press',3,10,25,75,null),
 ('Press Arnold','Hombros','hombro_press',3,10,10,75,null),
 ('Elevaciones laterales en polea','Hombros','hombro_lateral',3,12,5,60,null),
 ('Pájaros con mancuernas','Hombros','hombro_lateral',3,12,5,60,null),
 ('Press francés','Brazos','triceps',3,10,15,75,null),
 ('Fondos en máquina','Brazos','triceps',3,10,30,75,null);

-- Crea (o devuelve) la sesión de hoy con la rutina por defecto.
-- Peso inicial = última serie registrada de ese ejercicio por este usuario, si existe.
create or replace function public.get_or_create_today_session()
returns uuid language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid(); sid uuid;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select id into sid from sessions
    where user_id = uid and status = 'active'
      and session_date = ((now() at time zone 'America/Argentina/Buenos_Aires')::date)
    order by started_at desc limit 1;
  if sid is not null then return sid; end if;

  insert into sessions (user_id, title) values (uid, 'Empuje + espalda') returning id into sid;
  insert into session_exercises (session_id, user_id, exercise_id, position, target_sets, target_reps, target_weight_kg, rest_seconds)
  select sid, uid, e.id, e.routine_position, e.default_sets, e.default_reps,
         coalesce((select s.weight_kg from sets s join session_exercises se on se.id = s.session_exercise_id
                   where se.exercise_id = e.id and s.user_id = uid
                   order by s.created_at desc limit 1), e.default_weight_kg),
         e.rest_seconds
  from exercises e where e.routine_position is not null order by e.routine_position;
  return sid;
end $$;
