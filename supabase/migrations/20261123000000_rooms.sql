-- TrainerOurDrive M4: group rooms.
-- Run once in Supabase → SQL Editor → New query → paste → Run. Safe to re-run.
--
-- A room is a share code plus the route everyone rides. Live positions don't
-- touch the database: they go over Realtime broadcast on channel "room:<code>".
--
-- Access with the publishable (anon) key:
--   * anyone may create a room (insert);
--   * nobody may list, change or delete rooms through the API;
--   * a room is read only by its exact code, via get_room(), so routes (which
--     can reveal where someone lives) can't be enumerated.

create table if not exists public.rooms (
  code        text primary key check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  route_name  text not null check (char_length(route_name) between 1 and 120),
  -- [[lat, lon, ele], ...], already thinned by the app to at most 6000 points.
  route       jsonb not null check (jsonb_typeof(route) = 'array' and jsonb_array_length(route) between 2 and 6000),
  created_at  timestamptz not null default now()
);

alter table public.rooms enable row level security;

drop policy if exists "anyone can create a room" on public.rooms;
create policy "anyone can create a room"
  on public.rooms for insert
  to anon, authenticated
  with check (true);

-- Insert only: no select, update or delete policy, so those are denied.
revoke all on public.rooms from anon, authenticated;
grant insert on public.rooms to anon, authenticated;

-- Read one room by its code. Rooms older than 14 days are treated as gone.
create or replace function public.get_room(room_code text)
returns table (code text, route_name text, route jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.code, r.route_name, r.route
  from public.rooms r
  where r.code = upper(room_code)
    and r.created_at > now() - interval '14 days';
$$;

revoke all on function public.get_room(text) from public;
grant execute on function public.get_room(text) to anon, authenticated;
