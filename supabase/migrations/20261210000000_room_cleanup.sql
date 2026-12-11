-- Spinterra: delete group rooms after 30 days.
-- Run once in Supabase → SQL Editor → New query → paste the SQL → Run. Safe to re-run.
-- Needs the rooms table (20261123000000_rooms.sql).
--
-- The privacy policy promises this. A room's code already stops working after
-- 14 days (get_room); this removes the stored row, route and all, after 30.
-- Rooms are the only room data kept: live positions are never stored.

create extension if not exists pg_cron with schema pg_catalog;

create or replace function public.delete_old_rooms()
returns bigint
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.rooms
    where created_at < now() - interval '30 days'
    returning 1
  )
  select count(*) from gone;
$$;

-- Only the schedule (and you, in the SQL editor) may run it, not the website.
revoke all on function public.delete_old_rooms() from public, anon, authenticated;

-- Every day at 03:17 UTC. Scheduling the same name again replaces the job.
select cron.schedule('delete-old-rooms', '17 3 * * *', 'select public.delete_old_rooms()');

-- Clear out what is already too old, and show how many rooms that was.
select public.delete_old_rooms() as rooms_deleted_now;
