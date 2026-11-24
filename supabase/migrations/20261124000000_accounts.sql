-- TrainerOurDrive M5: accounts, profiles and saved rides.
-- Run once in Supabase → SQL Editor → New query → paste the SQL → Run. Safe to re-run.
--
-- Everything here is private to the signed-in rider: row-level security lets a
-- rider read and write only their own rows and files. The publishable key alone
-- (not signed in) can touch none of it.

-- ---------------------------------------------------------------- profiles

create table if not exists public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  name        text check (name is null or char_length(name) between 1 and 40),
  rider_kg    numeric(5, 1) check (rider_kg is null or rider_kg between 30 and 200),
  bike_kg     numeric(4, 1) check (bike_kg is null or bike_kg between 4 and 40),
  -- Trainer difficulty, 0.05–1 (the share of the route grade the trainer feels).
  difficulty  numeric(3, 2) check (difficulty is null or (difficulty > 0 and difficulty <= 1)),
  updated_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "profiles: create own" on public.profiles;
create policy "profiles: create own" on public.profiles
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.profiles from anon, authenticated;
grant select, insert, update on public.profiles to authenticated;

-- ------------------------------------------------------------------- rides

create table if not exists public.rides (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  route_name  text not null check (char_length(route_name) between 1 and 120),
  started_at  timestamptz not null,
  moving_ms   bigint not null check (moving_ms >= 0),
  distance_m  real not null check (distance_m >= 0),
  climbed_m   real not null default 0 check (climbed_m >= 0),
  avg_power_w real check (avg_power_w is null or avg_power_w >= 0),
  -- Object path in the "rides" bucket: <user id>/<file>.fit
  fit_path    text not null check (char_length(fit_path) between 10 and 200),
  created_at  timestamptz not null default now(),
  -- The same ride can't be saved twice.
  unique (user_id, started_at)
);

create index if not exists rides_user_started_idx on public.rides (user_id, started_at desc);

alter table public.rides enable row level security;

drop policy if exists "rides: read own" on public.rides;
create policy "rides: read own" on public.rides
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "rides: create own" on public.rides;
create policy "rides: create own" on public.rides
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and fit_path like (select auth.uid())::text || '/%'
  );

drop policy if exists "rides: delete own" on public.rides;
create policy "rides: delete own" on public.rides
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.rides from anon, authenticated;
grant select, insert, delete on public.rides to authenticated;

-- ----------------------------------------------------------------- storage
-- A private bucket for the .FIT files. Each rider's files live in a folder
-- named after their user id, and the policies only allow that folder.

insert into storage.buckets (id, name, public, file_size_limit)
values ('rides', 'rides', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "rides files: read own" on storage.objects;
create policy "rides files: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "rides files: upload own" on storage.objects;
create policy "rides files: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "rides files: delete own" on storage.objects;
create policy "rides files: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'rides' and (storage.foldername(name))[1] = (select auth.uid())::text);
