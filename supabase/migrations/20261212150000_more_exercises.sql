-- Más ejercicios comunes para que el coach tenga alternativas al proponer cambios.
insert into public.exercises (name, muscle_group, swap_group, default_sets, default_reps, default_weight_kg, rest_seconds, routine_position) values
  ('Sentadilla hack', 'Piernas', 'piernas_empuje', 4, 10, 60, 120, 99),
  ('Sentadilla en Smith', 'Piernas', 'piernas_empuje', 4, 8, 50, 120, 99),
  ('Sentadilla búlgara', 'Piernas', 'piernas_unilateral', 3, 10, 10, 90, 99),
  ('Estocadas', 'Piernas', 'piernas_unilateral', 3, 12, 10, 90, 99),
  ('Hip thrust', 'Glúteos', 'piernas_bisagra', 4, 10, 60, 90, 99),
  ('Sillón de cuádriceps', 'Piernas', 'piernas_cuadriceps', 3, 12, 30, 60, 99),
  ('Curl femoral sentado', 'Piernas', 'piernas_femoral', 3, 12, 30, 60, 99),
  ('Elevación de gemelos sentado', 'Piernas', 'gemelos', 4, 15, 30, 45, 99),
  ('Aperturas', 'Pecho', 'pecho_apertura', 3, 12, 10, 60, 99),
  ('Aperturas en polea', 'Pecho', 'pecho_apertura', 3, 12, 10, 60, 99),
  ('Remo con barra', 'Espalda', 'espalda_horizontal', 4, 8, 40, 90, 99),
  ('Face pull', 'Hombros', 'hombro_posterior', 3, 15, 15, 60, 99)
on conflict do nothing;
