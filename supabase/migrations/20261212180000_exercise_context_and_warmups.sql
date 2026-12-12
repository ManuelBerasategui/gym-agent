alter table public.exercises
  add column if not exists aliases text[] not null default '{}',
  add column if not exists modality text not null default 'weights' check (modality in ('weights','calisthenics','cardio')),
  add column if not exists equipment text not null default 'free_weight';

alter table public.sets add column if not exists is_warmup boolean not null default false;
alter table public.user_prefs add column if not exists training_modes text[] not null default array['weights'];

update public.exercises set aliases = array['rumano','peso muerto a piernas semirrígidas'], equipment='barbell' where lower(name)='peso muerto rumano';
update public.exercises set aliases = array['press inclinado','banco inclinado con mancuernas'], equipment='dumbbell' where lower(name)='press inclinado con mancuernas';
update public.exercises set equipment='dumbbell' where lower(name) in ('elevaciones laterales','remo con mancuerna','pájaros con mancuernas');

insert into public.exercises (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position, aliases, modality, equipment) values
 ('Press inclinado con barra','Pecho','pecho_press',3,8,30,90,null,array['press banca inclinado con barra','banco inclinado barra','inclinado con barra'],'weights','barbell'),
 ('Peso muerto','Piernas','pierna_bisagra',3,8,40,120,null,array['piso muerto','deadlift','peso muerto convencional'],'weights','barbell'),
 ('Sentadilla','Piernas','pierna_sentadilla',3,8,30,120,null,array['squat'],'weights','barbell'),
 ('Flexiones de brazos','Pecho','pecho_empuje',3,10,0,60,null,array['flexiones','lagartijas','push ups'],'calisthenics','bodyweight'),
 ('Dominadas','Espalda','espalda_vertical',3,6,0,90,null,array['dominadas','pull ups','barra fija'],'calisthenics','bodyweight'),
 ('Elevación de piernas','Abdomen','core',3,12,0,60,null,array['elevaciones de piernas','subida de piernas'],'calisthenics','bodyweight'),
 ('Correr','Cardio','cardio_run',1,1,0,0,null,array['trote','running','salir a correr'],'cardio','bodyweight'),
 ('Bicicleta fija','Cardio','cardio_cycle',1,1,0,0,null,array['bicicleta','bici','ciclismo'],'cardio','bike')
on conflict do nothing;
