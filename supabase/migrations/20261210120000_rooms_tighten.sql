-- Spinterra: tighten group rooms (Supabase Security Advisor).
-- Run once in Supabase → SQL Editor → New query → paste the SQL → Run. Safe to re-run.
-- Needs 20261123000000_rooms.sql. Don't re-run that older file afterwards: it would
-- bring the loose policy back.
--
-- What the website may do with a room, after this:
--   * create one (guests too: riding in a room needs no account), but only a
--     well-formed one, dated now;
--   * read one by its exact code, through get_room(), for 14 days;
--   * nothing else. No listing, reading the table, changing or deleting.

-- ------------------------------------------------------------ what may be inserted

alter table public.rooms enable row level security;

-- Only these three columns may be sent. created_at always comes from the database,
-- so nobody can date a room in the future to stop it expiring or being deleted.
revoke all on public.rooms from public, anon, authenticated;
grant insert (code, route_name, route) on public.rooms to anon, authenticated;

-- Replaces "with check (true)".
drop policy if exists "anyone can create a room" on public.rooms;
drop policy if exists "create a well-formed room" on public.rooms;
create policy "create a well-formed room"
  on public.rooms for insert
  to anon, authenticated
  with check (
    code ~ '^[A-HJ-NP-Z2-9]{6}$'
    and char_length(route_name) between 1 and 120
    and jsonb_typeof(route) = 'array'
    and jsonb_array_length(route) between 2 and 6000
    -- 6000 points are about 200 kB; this stops a few points carrying megabytes.
    and octet_length(route::text) <= 400000
    and created_at between now() - interval '5 minutes' and now() + interval '5 minutes'
  );

-- No select, update or delete policy on purpose: row-level security denies all three.

-- Any room already dated in the future starts ageing from now.
update public.rooms set created_at = now() where created_at > now() + interval '5 minutes';

-- ------------------------------------------------------------ reading one room

-- SECURITY DEFINER on purpose: it is the only way to read a room, and gives back at
-- most the one whose exact code you already know. As SECURITY INVOKER it would need
-- a select policy on the table, which would let anyone list every room.
-- It no longer returns the code (the caller has it). Dropped first because a
-- function's columns can't be changed in place.
drop function if exists public.get_room(text);
create function public.get_room(room_code text)
returns table (route_name text, route jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.route_name, r.route
  from public.rooms as r
  where r.code = pg_catalog.upper(room_code)
    and r.created_at > pg_catalog.now() - interval '14 days'
  limit 1;
$$;

revoke all on function public.get_room(text) from public;
grant execute on function public.get_room(text) to anon, authenticated;

-- ------------------------------------------------------------ check

-- Should list exactly one policy: "create a well-formed room", INSERT.
select policyname, cmd, roles, qual as using_rule, with_check
from pg_policies
where schemaname = 'public' and tablename = 'rooms';
