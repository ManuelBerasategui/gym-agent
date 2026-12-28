-- Una cuenta nueva no debe mostrar una rutina planificada antes de que el usuario la arme.
alter table public.user_prefs
  alter column plan set default '{"mon":null,"tue":null,"wed":null,"thu":null,"fri":null,"sat":null,"sun":null}'::jsonb;
