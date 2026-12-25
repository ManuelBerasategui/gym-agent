-- Conserva el objetivo original cuando el usuario deja un ejercicio antes de terminar.
alter table public.session_exercises add column if not exists stopped_early boolean not null default false;
-- Una serie inferida se distingue de una informada por el usuario.
alter table public.sets add column if not exists is_estimated boolean not null default false;
