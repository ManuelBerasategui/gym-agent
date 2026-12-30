-- Gimnasios, reservas de horario y vista para profes.
-- El entrenamiento sigue siendo privado: el equipo del gimnasio solo lo ve por gym_staff_overview,
-- que revisa que quien pregunta sea del equipo y que el socio haya aceptado compartirlo.

create table public.gyms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  timezone text not null default 'America/Argentina/Buenos_Aires',
  opens_at time not null default '07:00',
  closes_at time not null default '22:00' check (closes_at > opens_at),
  closed_days int[] not null default '{0}', -- 0 = domingo
  slot_minutes int not null default 60 check (slot_minutes between 15 and 240),
  capacity int not null default 20 check (capacity between 1 and 1000),
  inactive_days int not null default 10 check (inactive_days between 3 and 90),
  created_at timestamptz not null default now()
);

create table public.gym_members (
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('member','staff','admin')),
  share_training boolean not null default false,
  external_id text, -- número de socio en Socios Plus u otro sistema
  joined_at timestamptz not null default now(),
  primary key (gym_id, user_id)
);
create index gym_members_user on public.gym_members (user_id);

-- El código no va en gyms para que un socio no pueda leerlo ni repartirlo.
create table public.gym_join_codes (
  gym_id uuid primary key references public.gyms(id) on delete cascade,
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
);

create table public.gym_reservations (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  starts_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','cancelled')),
  created_at timestamptz not null default now()
);
create unique index gym_reservations_one_per_slot on public.gym_reservations (user_id, starts_at) where status = 'booked';
create index gym_reservations_slot on public.gym_reservations (gym_id, starts_at) where status = 'booked';

create table public.gym_messages (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_by uuid references auth.users(id) on delete set null,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz
);
create index gym_messages_inbox on public.gym_messages (user_id, created_at desc);

-- "Avisame cuando venga": un profe sigue a un socio.
create table public.gym_followups (
  gym_id uuid not null references public.gyms(id) on delete cascade,
  staff_id uuid not null references auth.users(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (gym_id, staff_id, member_id)
);

alter table public.user_prefs add column if not exists avatar_path text;

create or replace function public.gym_role(p_gym uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role from public.gym_members where gym_id = p_gym and user_id = auth.uid()
$$;
create or replace function public.is_gym_staff(p_gym uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.gym_role(p_gym) in ('staff','admin'), false)
$$;

alter table public.gyms enable row level security;
alter table public.gym_members enable row level security;
alter table public.gym_join_codes enable row level security;
alter table public.gym_reservations enable row level security;
alter table public.gym_messages enable row level security;
alter table public.gym_followups enable row level security;

create policy "members read their gym" on public.gyms for select to authenticated using (public.gym_role(id) is not null);
create policy "admins edit their gym" on public.gyms for update to authenticated using (public.gym_role(id) = 'admin') with check (public.gym_role(id) = 'admin');
create policy "read own membership or as staff" on public.gym_members for select to authenticated using (user_id = auth.uid() or public.is_gym_staff(gym_id));
create policy "leave a gym" on public.gym_members for delete to authenticated using (user_id = auth.uid());
create policy "staff read join code" on public.gym_join_codes for select to authenticated using (public.is_gym_staff(gym_id));
-- Reservar, cancelar y cambiar permisos se hace solo con las funciones de abajo.
create policy "read own reservations or as staff" on public.gym_reservations for select to authenticated using (user_id = auth.uid() or public.is_gym_staff(gym_id));
create policy "read own messages or as staff" on public.gym_messages for select to authenticated using (user_id = auth.uid() or public.is_gym_staff(gym_id));
create policy "staff manage own followups" on public.gym_followups for all to authenticated
  using (staff_id = auth.uid() and public.is_gym_staff(gym_id))
  with check (staff_id = auth.uid() and public.is_gym_staff(gym_id)
    and exists (select 1 from public.gym_members m where m.gym_id = gym_followups.gym_id and m.user_id = gym_followups.member_id));

create or replace function public.join_gym(p_code text, p_share boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Ingresá de nuevo.'; end if;
  select gym_id into v_gym from public.gym_join_codes where code = upper(trim(p_code));
  if v_gym is null then raise exception 'Ese código no existe. Pedilo en la recepción.'; end if;
  insert into public.gym_members (gym_id, user_id, share_training) values (v_gym, auth.uid(), coalesce(p_share, false))
    on conflict (gym_id, user_id) do update set share_training = excluded.share_training;
  return v_gym;
end $$;

create or replace function public.set_share_training(p_gym uuid, p_share boolean) returns void
language sql security definer set search_path = '' as $$
  update public.gym_members set share_training = coalesce(p_share, false) where gym_id = p_gym and user_id = auth.uid()
$$;

/** Horarios de un día con los lugares que quedan. */
create or replace function public.gym_slots(p_gym uuid, p_date date)
returns table (starts_at timestamptz, free int, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
declare g public.gyms;
begin
  if public.gym_role(p_gym) is null then raise exception 'No sos socio de este gimnasio.'; end if;
  select * into g from public.gyms where id = p_gym;
  if extract(dow from p_date)::int = any (g.closed_days) then return; end if;
  return query
    select s.at, greatest(0, g.capacity - count(r.id))::int, coalesce(bool_or(r.user_id = auth.uid()), false)
    from (select (p_date + g.opens_at + make_interval(mins => n * g.slot_minutes)) at time zone g.timezone as at
          from generate_series(0, (extract(epoch from g.closes_at - g.opens_at) / 60 / g.slot_minutes)::int - 1) n) s
    left join public.gym_reservations r on r.gym_id = p_gym and r.starts_at = s.at and r.status = 'booked'
    where s.at > now() group by s.at order by s.at;
end $$;

create or replace function public.book_slot(p_gym uuid, p_starts_at timestamptz) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_free int; v_mine boolean; v_id uuid; v_date date;
begin
  -- El bloqueo evita que dos personas tomen el último lugar a la vez.
  select (p_starts_at at time zone timezone)::date into v_date from public.gyms where id = p_gym for update;
  select free, mine into v_free, v_mine from public.gym_slots(p_gym, v_date) where starts_at = p_starts_at;
  if v_free is null then raise exception 'Ese horario no está disponible.'; end if;
  if v_mine then raise exception 'Ya tenés reservado ese horario.'; end if;
  if v_free = 0 then raise exception 'Ese horario está completo.'; end if;
  if v_date > (now() at time zone 'America/Argentina/Buenos_Aires')::date + 30 then raise exception 'Se puede reservar hasta 30 días antes.'; end if;
  insert into public.gym_reservations (gym_id, user_id, starts_at) values (p_gym, auth.uid(), p_starts_at) returning id into v_id;
  return v_id;
end $$;

create or replace function public.cancel_reservation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.gym_reservations set status = 'cancelled' where id = p_id and user_id = auth.uid() and status = 'booked' and starts_at > now();
  if not found then raise exception 'Esa reserva ya no se puede cancelar.'; end if;
end $$;

create or replace function public.send_gym_message(p_gym uuid, p_member uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_gym_staff(p_gym) then raise exception 'Solo el equipo del gimnasio puede enviar avisos.'; end if;
  if not exists (select 1 from public.gym_members where gym_id = p_gym and user_id = p_member) then raise exception 'Esa persona no es socia.'; end if;
  insert into public.gym_messages (gym_id, user_id, sent_by, body) values (p_gym, p_member, auth.uid(), trim(p_body));
end $$;

create or replace function public.mark_gym_message_read(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.gym_messages set read_at = now() where id = p_id and user_id = auth.uid() and read_at is null
$$;

/** Una fila por socio: asistencia siempre; entrenamiento solo si aceptó compartirlo. */
create or replace function public.gym_staff_overview(p_gym uuid)
returns table (user_id uuid, name text, avatar_path text, shares boolean, joined_at timestamptz, last_visit date, visits_30 int, visits_prev_30 int,
  next_visit timestamptz, stalled text[], improving int, following boolean, last_message_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_tz text; v_today date;
begin
  if not public.is_gym_staff(p_gym) then raise exception 'Solo para el equipo del gimnasio.'; end if;
  select timezone into v_tz from public.gyms where id = p_gym;
  v_today := (now() at time zone v_tz)::date;
  return query
  with members as (select m.* from public.gym_members m where m.gym_id = p_gym and m.role = 'member'),
  visits as (
    select s.user_id as uid, s.session_date as d from public.sessions s join members m on m.user_id = s.user_id and m.share_training
      where exists (select 1 from public.session_exercises se join public.sets st on st.session_exercise_id = se.id where se.session_id = s.id)
    union
    select r.user_id, (r.starts_at at time zone v_tz)::date from public.gym_reservations r
      where r.gym_id = p_gym and r.status = 'booked' and r.starts_at < now()
  ),
  best as ( -- mejor marca por ejercicio y día: kilos ajustados por repeticiones, o repeticiones si no lleva carga
    select s.user_id as uid, e.name as exercise, s.session_date as d,
      max(case when st.weight_kg > 0 then st.weight_kg * (1 + st.reps / 30.0) else st.reps end) as score
    from public.sessions s join members m on m.user_id = s.user_id and m.share_training
      join public.session_exercises se on se.session_id = s.id join public.sets st on st.session_exercise_id = se.id and not st.is_warmup
      join public.exercises e on e.id = se.exercise_id and e.modality <> 'cardio'
    where s.session_date > v_today - 90 group by 1, 2, 3
  ),
  ranked as (select b.*, row_number() over (partition by b.uid, b.exercise order by b.d desc) as n, count(*) over (partition by b.uid, b.exercise) as total from best b),
  trend as (select r.uid, r.exercise, max(r.score) filter (where r.n <= 3) > max(r.score) filter (where r.n > 3) + 0.01 as up from ranked r where r.total >= 4 group by 1, 2),
  progress as (select t.uid, array_agg(t.exercise order by t.exercise) filter (where not t.up) as stuck, count(*) filter (where t.up)::int as ups from trend t group by 1)
  select m.user_id, coalesce(nullif(trim(p.display_name), ''), 'Sin nombre'), p.avatar_path, m.share_training, m.joined_at,
    (select max(v.d) from visits v where v.uid = m.user_id),
    (select count(distinct v.d)::int from visits v where v.uid = m.user_id and v.d > v_today - 30),
    (select count(distinct v.d)::int from visits v where v.uid = m.user_id and v.d <= v_today - 30 and v.d > v_today - 60),
    (select min(r.starts_at) from public.gym_reservations r where r.gym_id = p_gym and r.user_id = m.user_id and r.status = 'booked' and r.starts_at > now() - interval '45 minutes'),
    coalesce(g.stuck, '{}'), coalesce(g.ups, 0),
    exists (select 1 from public.gym_followups f where f.gym_id = p_gym and f.staff_id = auth.uid() and f.member_id = m.user_id),
    (select max(x.created_at) from public.gym_messages x where x.gym_id = p_gym and x.user_id = m.user_id)
  from members m left join public.user_prefs p on p.user_id = m.user_id left join progress g on g.uid = m.user_id;
end $$;

/** Socios que hace días que no vienen, para el aviso diario al equipo. Solo la usa el servicio de avisos. */
create or replace function public.gym_absent_names(p_gym uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(coalesce(nullif(split_part(trim(p.display_name), ' ', 1), ''), 'Sin nombre') order by m.joined_at), '{}')
  from public.gym_members m join public.gyms g on g.id = m.gym_id left join public.user_prefs p on p.user_id = m.user_id
  where m.gym_id = p_gym and m.role = 'member' and m.joined_at < now() - make_interval(days => g.inactive_days)
    and not exists (select 1 from public.gym_reservations r where r.gym_id = p_gym and r.user_id = m.user_id and r.status = 'booked' and r.starts_at > now() - make_interval(days => g.inactive_days))
    and not (m.share_training and exists (select 1 from public.sessions s join public.session_exercises se on se.session_id = s.id join public.sets st on st.session_exercise_id = se.id
      where s.user_id = m.user_id and s.session_date > current_date - g.inactive_days))
$$;
revoke all on function public.gym_absent_names(uuid) from public, anon, authenticated;
grant execute on function public.gym_absent_names(uuid) to service_role;

-- Las funciones no quedan abiertas a quien no ingresó.
do $$ declare f text; begin
  foreach f in array array['gym_role(uuid)','is_gym_staff(uuid)','join_gym(text,boolean)','set_share_training(uuid,boolean)','gym_slots(uuid,date)','book_slot(uuid,timestamptz)',
    'cancel_reservation(uuid)','send_gym_message(uuid,uuid,text)','mark_gym_message_read(uuid)','gym_staff_overview(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Fotos de perfil: cada uno sube la suya; la ve también el equipo de su gimnasio.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
create or replace function public.can_see_avatar(p_owner text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_owner = auth.uid()::text or exists (select 1 from public.gym_members m where m.user_id::text = p_owner and public.is_gym_staff(m.gym_id))
$$;
revoke all on function public.can_see_avatar(text) from public, anon;
grant execute on function public.can_see_avatar(text) to authenticated;
create policy "avatars read" on storage.objects for select to authenticated using (bucket_id = 'avatars' and public.can_see_avatar((storage.foldername(name))[1]));
create policy "avatars insert" on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatars delete" on storage.objects for delete to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- En cardio las "repeticiones" son minutos: un objetivo de 1 minuto no tiene sentido.
update public.exercises set default_reps = 20 where modality = 'cardio' and default_reps < 5 and owner is null;

-- Primer gimnasio. Horario, días y cupo son provisorios: los cambia el admin desde su panel.
with g as (insert into public.gyms (name) values ('Training Center') returning id)
insert into public.gym_join_codes (gym_id) select id from g;
