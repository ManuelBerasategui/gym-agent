create table public.food_meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  food_date date not null default ((now() at time zone 'America/Argentina/Buenos_Aires')::date),
  name text not null check (char_length(name) between 1 and 200),
  items jsonb not null default '[]',
  calories_kcal numeric(8,1) not null check (calories_kcal >= 0),
  protein_g numeric(7,1) not null check (protein_g >= 0),
  carbohydrates_g numeric(7,1) not null check (carbohydrates_g >= 0),
  fat_g numeric(7,1) not null check (fat_g >= 0),
  photo_path text,
  created_at timestamptz not null default now()
);
create index on public.food_meals (user_id, food_date);
alter table public.food_meals enable row level security;
create policy "own meals" on public.food_meals for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('food-photos', 'food-photos', false, 12582912, array['image/jpeg','image/png','image/webp','image/heic','image/heif']);
create policy "own food photos read" on storage.objects for select to authenticated
  using (bucket_id = 'food-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own food photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'food-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own food photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'food-photos' and (storage.foldername(name))[1] = auth.uid()::text);
