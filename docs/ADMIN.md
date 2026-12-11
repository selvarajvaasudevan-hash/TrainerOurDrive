# Admin: deleting data

For whoever runs the site. The privacy policy promises that an account is deleted within
**30 days** of a request, and that group rooms are deleted after 30 days.

## Delete a user's account

Requests arrive at support@spinterra.ca. Check that the request came from the account's own
email address.

**Order matters: ride files first, then the user.** Deleting the user removes their `profiles`
and `rides` rows automatically, but **not** their files in storage.

### In the Supabase dashboard

1. **Authentication → Users**: search for their email address and copy the **User UID**.
2. **Storage → `rides` bucket**: open the folder named with that UID, select every file and
   delete them. No folder means they have no saved rides.
3. **Authentication → Users**: open the user's **⋯** menu → **Delete user**, and confirm.
4. Check, in the **SQL Editor** (put the UID in place of `USER-UID`); all three should be 0:

   ```sql
   select
     (select count(*) from public.profiles where user_id = 'USER-UID') as profiles,
     (select count(*) from public.rides where user_id = 'USER-UID') as rides,
     (select count(*) from storage.objects
       where bucket_id = 'rides' and name like 'USER-UID/%') as files;
   ```

5. Reply to say it's done.

### Or with the script

Does steps 2 and 3. Get the **secret** key from Project Settings → API Keys. It can do anything
to the database, so set it only in the terminal you're using; never put it in a file in this
repo, in a `VITE_` variable or in Vercel.

PowerShell:

```powershell
$env:SUPABASE_URL = "https://YOUR-PROJECT-REF.supabase.co"
$env:SUPABASE_SECRET_KEY = "sb_secret_..."
npm run delete-user -- USER-UID              # shows who it is; deletes nothing
npm run delete-user -- USER-UID --confirm    # deletes the files, then the account
Remove-Item Env:SUPABASE_SECRET_KEY
```

If it stops with an error while deleting files, the account is left in place; run it again.

Why a script and not an SQL function: deleting rows from `storage.objects` with SQL doesn't
delete the files themselves. That needs the Storage API.

## Group rooms

`supabase/migrations/20261210000000_room_cleanup.sql` (run once in the SQL Editor) deletes
rooms older than 30 days, every day.

Check that it's scheduled and running:

```sql
select jobname, schedule, active from cron.job where jobname = 'delete-old-rooms';

select status, return_message, start_time
from cron.job_run_details
where jobid = (select jobid from cron.job where jobname = 'delete-old-rooms')
order by start_time desc
limit 5;
```

Delete one room sooner, when someone asks (their six-character room code):

```sql
delete from public.rooms where code = 'ABC234';
```

## Supabase Security Advisor

After running `supabase/migrations/20261210120000_rooms_tighten.sql`, these warnings are
expected and need no change:

- **`public.get_room` is `SECURITY DEFINER` and executable by `anon` / `authenticated`.**
  Intentional: it's how a rider joins a room by code, including without an account. It
  returns only the route name and route of the one room whose exact code is given, for 14
  days. The table itself can't be read. Making it `SECURITY INVOKER` would mean letting
  everyone read the table.
- **Leaked password protection is disabled.** Not applicable: sign-in is by emailed link
  only, so there are no passwords. If password sign-in is ever added, turn it on first.
