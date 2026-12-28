update public.exercises
set aliases = array['fondos', 'fondos libres', 'dips'], modality = 'calisthenics', equipment = 'bodyweight'
where name = 'Fondos en paralelas';

insert into public.exercises (
  name, muscle_group, swap_group, default_sets, default_reps,
  default_weight_kg, rest_seconds, routine_position, aliases, modality, equipment
)
select 'Fondos en paralelas', 'Pecho y tríceps', 'push_compound', 3, 8, 0, 90, null,
  array['fondos', 'fondos libres', 'dips'], 'calisthenics', 'bodyweight'
where not exists (select 1 from public.exercises where name = 'Fondos en paralelas');

update public.exercises
set aliases = array_remove(aliases, 'fondos')
where name = 'Fondos en máquina';
