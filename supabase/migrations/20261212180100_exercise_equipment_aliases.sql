update public.exercises set equipment='barbell', aliases=array['press plano','banco plano','press de banca','pecho plano','barra con banco plano'] where lower(name)='press banca';
update public.exercises set equipment='machine' where lower(name) in ('prensa','curl femoral','press de pecho en máquina','dominadas asistidas','remo en máquina','press de hombros en máquina','fondos en máquina');
update public.exercises set equipment='cable' where lower(name) in ('jalón al pecho','jalón agarre cerrado','tríceps en polea','elevaciones laterales en polea');
update public.exercises set equipment='barbell' where lower(name) in ('peso muerto rumano','sentadilla','peso muerto','press inclinado con barra');
update public.exercises set equipment='dumbbell' where lower(name) in ('press inclinado con mancuernas','remo con mancuerna','elevaciones laterales','press arnold','pájaros con mancuernas');

update public.exercises set aliases=array['press banca inclinado con barra','banco inclinado barra','banco inclinado con barra','barra con banco inclinado','inclinado con barra'] where lower(name)='press inclinado con barra';
update public.exercises set aliases=array['piso muerto','deadlift','peso muerto convencional'] where lower(name)='peso muerto';
