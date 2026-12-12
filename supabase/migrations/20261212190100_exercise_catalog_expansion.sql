insert into public.exercises (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position, aliases, modality, equipment) values
 ('Press banca con mancuernas','Pecho','pecho_press',3,10,12,90,null,array['press plano con mancuernas','banco plano con mancuernas','mancuernas en banco plano'],'weights','dumbbell'),
 ('Press inclinado en máquina','Pecho','pecho_press',3,10,30,90,null,array['máquina inclinada de pecho','press de pecho inclinado en maquina'],'weights','machine'),
 ('Press declinado con barra','Pecho','pecho_press',3,10,30,90,null,array['banco declinado con barra','press declinado'],'weights','barbell'),
 ('Aperturas con mancuernas','Pecho','pecho_apertura',3,12,8,60,null,array['aperturas planas','flyes con mancuernas'],'weights','dumbbell'),
 ('Cruce de poleas','Pecho','pecho_apertura',3,12,7.5,60,null,array['cruce en polea','crossover','aperturas en polea'],'weights','cable'),
 ('Pullover con mancuerna','Pecho','pecho_accesorio',3,12,10,60,null,array['pullover mancuerna'],'weights','dumbbell'),
 ('Remo en polea baja','Espalda','espalda_horizontal',3,12,30,75,null,array['remo bajo en polea','remo sentado en polea','remo en cable'],'weights','cable'),
 ('Remo con barra T','Espalda','espalda_horizontal',3,10,30,90,null,array['remo t','remo en barra t'],'weights','machine'),
 ('Remo invertido','Espalda','espalda_horizontal',3,8,0,75,null,array['remo australiano','inverted row'],'calisthenics','bodyweight'),
 ('Jalón al pecho agarre ancho','Espalda','espalda_vertical',3,10,30,75,null,array['jalon ancho','dorsalera agarre ancho','polea alta agarre ancho'],'weights','cable'),
 ('Jalón al pecho agarre neutro','Espalda','espalda_vertical',3,10,30,75,null,array['jalon neutro','dorsalera agarre neutro'],'weights','cable'),
 ('Peso muerto sumo','Piernas','pierna_bisagra',3,6,30,120,null,array['deadlift sumo','sumo con barra'],'weights','barbell'),
 ('Peso muerto rumano con mancuernas','Piernas','pierna_bisagra',3,10,10,90,null,array['rumano con mancuernas','bisagra con mancuernas'],'weights','dumbbell'),
 ('Sentadilla frontal','Piernas','pierna_sentadilla',3,8,20,120,null,array['front squat','sentadilla con barra adelante'],'weights','barbell'),
 ('Sentadilla goblet','Piernas','pierna_sentadilla',3,10,10,90,null,array['sentadilla copa','sentadilla con mancuerna al pecho'],'weights','dumbbell'),
 ('Prensa horizontal','Piernas','piernas_empuje',3,12,40,90,null,array['prensa horizontal de piernas'],'weights','machine'),
 ('Extensión de cuádriceps en máquina','Piernas','piernas_cuadriceps',3,12,25,60,null,array['extension de piernas','sillon de cuadriceps'],'weights','machine'),
 ('Curl femoral acostado','Piernas','piernas_femoral',3,12,25,60,null,array['curl femoral tumbado','camilla femoral'],'weights','machine'),
 ('Hip thrust en máquina','Glúteos','piernas_bisagra',3,10,30,90,null,array['empuje de cadera en maquina'],'weights','machine'),
 ('Gemelos de pie','Piernas','gemelos',3,15,20,45,null,array['elevacion de talones de pie'],'weights','machine'),
 ('Elevaciones frontales con mancuernas','Hombros','hombro_lateral',3,12,5,60,null,array['vuelos frontales','frontal con mancuernas'],'weights','dumbbell'),
 ('Pájaros en máquina','Hombros','hombro_posterior',3,12,15,60,null,array['reverse fly','contractora invertida'],'weights','machine'),
 ('Face pull en polea','Hombros','hombro_posterior',3,15,10,60,null,array['facepull','tiron a la cara'],'weights','cable'),
 ('Curl de bíceps con barra','Brazos','biceps',3,10,12,60,null,array['curl barra','bíceps con barra'],'weights','barbell'),
 ('Curl de bíceps con mancuernas','Brazos','biceps',3,10,6,60,null,array['curl alterno','biceps con mancuernas'],'weights','dumbbell'),
 ('Curl de bíceps en polea','Brazos','biceps',3,12,10,60,null,array['curl en cable','curl bajo en polea'],'weights','cable'),
 ('Curl martillo','Brazos','biceps',3,10,6,60,null,array['martillo con mancuernas','hammer curl'],'weights','dumbbell'),
 ('Extensión de tríceps con cuerda','Brazos','triceps',3,12,12,60,null,array['triceps cuerda','extension en polea con cuerda'],'weights','cable'),
 ('Extensión de tríceps sobre la cabeza','Brazos','triceps',3,12,8,60,null,array['triceps por encima de la cabeza','extension overhead'],'weights','cable'),
 ('Fondos en paralelas','Brazos','triceps',3,8,0,90,null,array['dips','fondos libres'],'calisthenics','bodyweight'),
 ('Plancha','Abdomen','core',3,30,0,45,null,array['plank','plancha abdominal'],'calisthenics','bodyweight'),
 ('Crunch abdominal','Abdomen','core',3,15,0,45,null,array['abdominales cortos','crunch'],'calisthenics','bodyweight'),
 ('Burpees','Cuerpo completo','full_body',3,10,0,60,null,array['burpee'],'calisthenics','bodyweight'),
 ('Mountain climbers','Cuerpo completo','full_body',3,20,0,45,null,array['escaladores','montanistas'],'calisthenics','bodyweight'),
 ('Caminata en cinta','Cardio','cardio_walk',1,20,0,0,null,array['caminar en cinta','cinta caminando'],'cardio','machine'),
 ('Elíptica','Cardio','cardio_elliptical',1,20,0,0,null,array['maquina eliptica','elíptico'],'cardio','machine'),
 ('Remo ergómetro','Cardio','cardio_row',1,15,0,0,null,array['remo indoor','máquina de remo'],'cardio','machine'),
 ('Cuerda','Cardio','cardio_rope',1,10,0,0,null,array['saltar la soga','comba'],'cardio','bodyweight'),
 ('Natación','Cardio','cardio_swim',1,20,0,0,null,array['nadar','pileta'],'cardio','bodyweight')
on conflict (name) do nothing;

update public.exercises set aliases = array_cat(aliases, array['levanté la barra con el banco inclinado','barra con banco inclinado','banco inclinado con barra','press inclinado barra']), equipment='barbell'
where lower(name) = 'press inclinado con barra';
update public.exercises set aliases = array_cat(aliases, array['levanté la barra con el banco plano','barra con banco plano','press plano con barra','banco horizontal con barra']), equipment='barbell'
where lower(name) = 'press banca';
update public.exercises set aliases = array_cat(aliases, array['piso muerto','peso muerto desde el piso','levantamiento desde el suelo']), equipment='barbell'
where lower(name) = 'peso muerto';
