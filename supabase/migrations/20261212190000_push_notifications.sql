create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
create policy "users manage own push subscriptions" on public.push_subscriptions
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.rest_timer_notifications (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.sessions(id) on delete cascade,
  due_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, session_id)
);

alter table public.rest_timer_notifications enable row level security;
create policy "users manage own rest timer notifications" on public.rest_timer_notifications
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists rest_timer_notifications_due_at_idx on public.rest_timer_notifications (due_at);

create table if not exists public.push_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  delivery_key text not null,
  delivered_at timestamptz not null default now(),
  unique (user_id, delivery_key)
);
alter table public.push_notification_deliveries enable row level security;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'gym-agent-push-worker') then
    perform cron.unschedule((select jobid from cron.job where jobname = 'gym-agent-push-worker' limit 1));
  end if;
  perform cron.schedule(
    'gym-agent-push-worker',
    '* * * * *',
    $job$
      select net.http_post(
        url := 'https://tptoidcnnsttwofoxqtd.supabase.co/functions/v1/push-worker',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'gym_agent_anon_key'),
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'gym_agent_push_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 10000
      );
    $job$
  );
end $$;
