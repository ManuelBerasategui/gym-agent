alter table public.coach_proposals drop constraint if exists coach_proposals_kind_check;
alter table public.coach_proposals add constraint coach_proposals_kind_check
  check (kind in ('swap', 'rotate', 'add_set', 'add_reps', 'add_exercise'));
