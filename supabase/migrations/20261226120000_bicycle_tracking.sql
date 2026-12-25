alter table public.sets
  add column if not exists duration_seconds integer check (duration_seconds > 0),
  add column if not exists distance_km numeric(9,3) check (distance_km >= 0),
  add column if not exists route jsonb;

insert into public.exercises
  (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position, aliases, modality, equipment)
select 'Bicicleta al aire libre','Cardio','cardio_cycle_outdoor',1,1,0,0,null,
  array['bicicleta libre','bici libre','bici al aire libre','bicicleta de calle','ciclismo al aire libre'],'cardio','bike'
where not exists (select 1 from public.exercises where lower(name) = 'bicicleta al aire libre');
