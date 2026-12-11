# Spinterra

A browser-based smart trainer app for riding with friends. No installs: open a
link in Chrome or Edge and connect the trainer over Bluetooth.

**Status: milestone 3.** Connect a trainer and a heart rate strap and see live
power, cadence, speed and heart rate. Set the trainer's resistance with a
simulated grade or an ERG power target, over FTMS or Tacx FE-C, or ride a GPX
route: your power moves you along it and the trainer follows the gradient.
Connecting alone stays read-only: the app only writes to the trainer once you
pick Grade or ERG, or start a ride.

See [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) for the architecture and roadmap.

## Supported hardware

| Protocol | Covers | Notes |
|---|---|---|
| FTMS (Fitness Machine Service) | Most trainers made since 2020, incl. Tacx non-NEO models on recent firmware | Preferred |
| Tacx FE-C over BLE | Tacx Vortex, Flux, Neo and other Tacx trainers | Fallback when FTMS is missing |
| Cycling Power | Power meters, any trainer as a last resort | Read-only, no resistance control |
| Heart Rate | Any Bluetooth HR strap or watch broadcasting HR | Separate connection |

Only one trainer protocol is used per connection. Tacx trainers expose several
at once, and driving two makes resistance jump between them.

## Browsers

Chrome, Edge or Opera on Windows, macOS, Linux or Android. **Not** Safari, and
not any browser on iPhone/iPad (iOS has no Web Bluetooth; the Bluefy browser is a workaround).
Web Bluetooth only works on `https://` or `http://localhost`.

## Run locally

Requires Node 20+.

```bash
npm install
npm run dev        # http://localhost:5173
```

Then open http://localhost:5173 in Chrome or Edge.

### Testing from another computer on your network

Handy when the trainer is near a laptop but you develop on a desktop.

1. On the dev machine, run `npm run dev:lan`. Vite prints a `Network:` URL such as `http://192.168.1.64:5173`.
2. Allow the port through Windows Firewall on the dev machine. In an **admin** PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "Vite dev 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow -Profile Any
   ```
3. Web Bluetooth only runs on `https://` or `localhost`. On the laptop, open
   `chrome://flags/#unsafely-treat-insecure-origin-as-secure` (Edge: `edge://flags/...`), add
   `http://192.168.1.64:5173`, set it to **Enabled** and relaunch the browser.

Alternatives: run the app on the laptop itself (`npm install && npm run dev`), or use the HTTPS Vercel deployment.

Other scripts:

```bash
npm test           # parser, command encoder and controller unit tests (Vitest)
npm run typecheck
npm run check      # typecheck + tests, the same gate Vercel runs
npm run build      # production build → dist/
npm run preview    # serve the build at http://localhost:4173
```

## First test with a Tacx Vortex

1. Plug the trainer in and pedal to wake it.
2. Close Tacx Training, Zwift and any other app that might hold the trainer, and turn off Bluetooth on your phone.
3. Calibrate (spin-down) in the Tacx Training app, then close it.
4. In the app, leave Protocol on **Auto**, press **Connect** and pick the trainer.
5. Pedal. The Power tile should follow your effort within a second.
6. Open **Diagnostics** to see which services the trainer exposes, its firmware,
   which protocol was chosen and the raw packets. To try the other path,
   disconnect, set Protocol to *Tacx FE-C over BLE* or *FTMS* and connect again.

## Testing resistance control

1. Enter your rider weight, bike weight and rear wheel/tyre in the **Resistance**
   card. They're saved in this browser and sent to FE-C trainers (page 55)
   before the first command. Pick the tyre that's on the rear wheel (a trainer
   tyre is usually 700x23c or 700x25c); the list holds the usual circumferences.
2. Connect the trainer and start pedalling at an easy, steady cadence.
3. Pick **Grade** and raise the slider to 3–5 %. Within a second or two the
   pedalling should get harder; back to 0 % and it eases off. The slider sends
   at most one command per second, always the latest value.
4. Under the slider, **Sent grade 4.0 %** means the command was written;
   **✓ Trainer confirmed grade 4.0 %** means the trainer acknowledged it (FTMS
   reply, or FE-C page 71), and the log shows `confirmed …`. Some FE-C firmware
   never sends page 71: after three unanswered requests the log says
   "the trainer doesn't confirm commands" and the app stops asking. "Sent"
   alone is not a failure if the resistance changes.
5. Pick **ERG**, set 150 W and pedal. The target eases in a step a second
   (15 W/s), starting from your current power, so it isn't a wall when you
   switch it on; the card says "Easing in…" while it rises. Power should then
   settle near the target whatever your cadence. On a wheel-on trainer like the
   Vortex, if a note says the speed is too low, shift to a harder gear.
6. **Off** or **Disconnect** put the trainer back on a flat road (0 %) first.
7. Every command appears in **Diagnostics → Log** as hex (`tx page 51 …` for FE-C, `tx grade …` for FTMS).

## Riding a route

1. Connect the trainer. Check your weight in the **Resistance** card: it sets
   how fast you climb, and FE-C trainers use it too.
2. In **Route ride**, press **Load GPX file** (export a GPX of any ride or route
   from Strava, Komoot, RideWithGPS or Garmin Connect) or **Demo route** (4.5 km
   with a 1.4 km climb of 3–6 %).
3. Set **Trainer difficulty**. At 50 % (the default, like Zwift) a 10 % climb
   feels like 5 % on the trainer. Your speed always uses the real grade.
4. **Start pedalling**, or press **Start ride**. By default the ride starts by
   itself once you've pedalled steadily for about 2 seconds, so you can climb on
   the bike without going back to the laptop (see *Start and pause by pedalling*
   below). Speed comes from your power, weight and the
   gradient, with momentum: you carry speed over a crest and freewheel downhill.
   The trainer gets the grade about a second ahead of you, since it takes a
   moment to change resistance.
5. The **full-screen ride view** opens when the ride starts: the map fills the
   screen with your numbers on top, the room's riders on the right and the
   elevation strip at the bottom. **Esc** or **Exit** goes back to the page;
   **⤢ Full screen** reopens it. (A group start from the host's countdown fills
   the browser window but can't hide the tabs, since browsers only allow real
   full screen after a click.)
6. **Pause** stops the clock and sets the trainer flat (stop pedalling and it
   pauses itself, below). **End ride**, or reaching
   the end of the route, hands the trainer back to the Resistance card.

### Start and pause by pedalling

The checkbox **Start and pause by pedalling** (on by default, remembered in this
browser) lets your legs run the ride:

- **Start:** pedal steadily for about 2 s (20 W or 25 rpm and up). It only starts
  if you've first been still for a moment, so a ride you paused by hand while
  still pedalling doesn't restart at once, and pedalling on after a finish
  doesn't start another ride.
- **Pause:** stop pedalling for 5 s and the ride pauses and the trainer goes
  flat. The exception is a descent: coasting downhill at 0 W is part of riding
  and doesn't pause you.
- **Resume:** stop for a moment, then pedal again.
- **In a room:** before the group has gone, only the **host's** pedalling does
  anything: it begins the usual 10 s group countdown, so the host never has to
  go back to the laptop. The countdown always owns the start; nobody's ride
  starts ahead of it. Other riders wait for it (or pedal to join once others are
  already riding). Pausing and resuming work the same for everyone.
- It won't start a new ride over one that exists only in this browser (not
  downloaded or saved to your account). The ride panel says so; download or save
  it, or press **Start ride**.

### The finish

Over the last 200 m a strip shows **Finish line in N m**. At the line the ride is
complete: recording stops, the ride is saved and the trainer goes flat so you can
ease off. A **Ride complete** banner shows the route, distance, time, average
speed and power, and climbing, with a 10 s countdown before the full-screen view
closes. **Stop now** closes it at once. Ending a ride yourself with **End ride**
still closes straight away.

The tile **Trainer speed** is the speed the trainer measures at the wheel; the
ride's **Speed** is the simulated road speed. Keep the tab open: the ride keeps
going in a background tab as long as the trainer is sending data, and the screen
is kept awake while riding.

### Saving the ride (.FIT)

Every ride is recorded once a second: position on the route, elevation,
distance, simulated speed, power, cadence and heart rate. When it ends, press
**Download .FIT** under **Last ride** and upload the file to Strava (*Upload
activity → File*) or Garmin Connect. It shows as a virtual ride on the route's
map, with elapsed and moving time kept separate (pauses don't count as riding).

The latest ride is also kept in this browser, saved every 30 s while riding,
so a reload or crash mid-ride doesn't lose it: reopen the page and download it.
Only one ride is kept in the browser; starting a new one asks first if the last
wasn't downloaded. Signed-in riders also keep every ride in their account (see below).

### Resuming after a reload

If the page is refreshed or the browser crashes mid-ride, the ride isn't lost. Load
the **same route** again (within 12 hours) and the ride panel offers **Resume ride
at X km** or **Discard**. Resuming carries on the same recording (the time away is
just a stop in the .FIT file), starts **paused** at that spot, and the grade is sent
to the trainer again when you press **Start** or pedal. If you were riding with a
video, choose the video file again; it jumps to where you resumed. Resuming is
solo: a group room isn't rejoined automatically. After a crash you can lose up to
30 s of progress, because the recording is saved every 30 s.

## Ride with video (in progress)

A **Video** view will play a real-road `.mp4` in step with your ride, with both
files loaded from your own computer (nothing is uploaded). It is being built in
milestones (see [docs/RLV_IMPLEMENTATION.md](docs/RLV_IMPLEMENTATION.md)); so far
the app reads the video timing from the GPX. The video never drives the ride: it
follows your simulated distance.

What the GPX reader takes from a video-sync file (for example one from an
"Incyclist-to-GPX Converter", tested with `tests/fixtures/sample_loop.gpx`, a made-up route):

- **`sync:videoTime`** on each `<trkpt>`: seconds into the video at that point.
  Used only when every point has one and they never go backwards. Distances are
  always the app's own, measured along the track, never the file's `sync:distance`.
- **`<time>`** on each `<trkpt>`: kept as seconds from the first point, as a
  fallback for a video recorded with the GPX (used only if the video's length
  matches). A plain GPX without these fields rides exactly as before.
- **Waypoints (`<wpt>`)**, by `<type>`:
  - `Distance Marker` ("1 km", "Finish (11.72 km)"): a tick on the elevation
    strip, not a sign. Names are kept as written.
  - `Route Landmark` ("Weiler (8.38 km)"): a street-view sign reading "Weiler";
    the trailing "(x km)" is dropped.
  - No `<type>`, or any other type: a street-view sign with the name exactly as
    written (as before types were read).
- On a loop, a waypoint where start and finish meet is placed using its own
  `sync:distance`, so "Finish" lands at the end rather than on the start.

## Calibrating a Tacx trainer

The **Calibrate the trainer** card runs a spin-down over FE-C, as the Tacx app does:

1. Fit the trainer tyre at its usual pressure and warm up for about 10 minutes.
2. Press **Start spin-down**. The app puts the trainer on a flat road and asks
   it to start; the card shows the speed to reach (the trainer sets it; Tacx's
   own example app notes 32 km/h for a Vortex) and your current speed.
3. When the card says **Stop pedalling**, let the wheel coast without touching
   the pedals. The trainer times the slowdown.
4. The card reports the result, and whether the trainer still asks for calibration.

The request matches Tacx's own BLE example app (FE-C pages 1 and 2), and has
been run on a Tacx Vortex (firmware 3.1.22): the target was 32 km/h, the result
page reported success, and the trainer's "calibration required" flag cleared.
Other Tacx models may behave differently. The pages are logged as
`calibration page 1/2: …` in **Diagnostics → Log**, so if the card says the
trainer didn't answer, or acts oddly, send those lines. The trainer's reported
spin-down time isn't shown, since the Vortex sends a placeholder value. The Tacx Training app
still works as before. Calibration is unavailable during a ride and over FTMS.

## Deploy to Vercel

1. Push this repository to a **public** GitHub repo.
2. In Vercel: *Add New → Project*, import the repo. `vercel.json` sets the build
   (`npm run check && npm run build`, output `dist`).
3. In *Settings → Environment Variables*, set `VITE_SOURCE_URL` to the GitHub
   repo URL (see `.env.example`). The Diagnostics panel links to it (About), as AGPL-3.0 requires.
   For group rooms also set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
4. Deploy. Vercel serves HTTPS, which Web Bluetooth needs.

### Supabase (group rooms)

1. Create a Supabase project. Copy its URL and **publishable** key (Project
   Settings → API Keys) into `.env.local` and Vercel. Never use the secret key here.
2. In the Supabase **SQL Editor**, run `supabase/migrations/20261123000000_rooms.sql`
   once. It creates the `rooms` table, its access rules and `get_room()`.
3. Run `supabase/migrations/20261210000000_room_cleanup.sql` once too. It deletes
   rooms older than 30 days, every day, as the privacy policy says.
4. Then run `supabase/migrations/20261210120000_rooms_tighten.sql`, which limits
   what can be written to a room.
5. Realtime needs no setup: rooms use broadcast and presence on public channels.

Deleting a user's account on request: see [docs/ADMIN.md](docs/ADMIN.md).

### Supabase (accounts and saved rides)

Accounts are optional; skip this and everything else still works.

1. In the **SQL Editor**, paste the **contents** of
   `supabase/migrations/20261124000000_accounts.sql` (not its file name) and Run.
   It creates `profiles`, `rides` and a private `rides` storage bucket, with
   row-level security so each rider reaches only their own rows and files.
2. **Authentication → URL Configuration**: set *Site URL* to your site
   (`https://www.spinterra.ca`) and add these *Redirect URLs*:
   `https://www.spinterra.ca/**` and `http://localhost:5173/**`.
   Without them the emailed link can't bring the rider back to the app.
3. **Authentication → Providers → Email** is on by default (magic link).
4. **Email sending limits.** As far as I know, Supabase's built-in email sender
   only delivers to addresses on your own Supabase team and allows just a few
   emails an hour, so friends may get "email address not authorized". If so, set
   up a custom SMTP sender (**Authentication → SMTP Settings**; Resend, Brevo
   and similar have free tiers). Check with a friend's address before inviting everyone.

## Account and saved rides

Optional. In **Account**, enter an email and press **Email me a link**; open the
link on the same or another device and you're signed in (no password).

- **Profile:** your name, rider and bike weight, and trainer difficulty are saved
  to your account and follow you to other devices. Local values are used until
  you sign in; on first sign-in the account's values win for any field it already has.
- **Rides:** a ride over a minute long is saved automatically when you end it
  while signed in (the .FIT file goes to private storage). Under **My rides** you
  can download or delete any of them. A ride you finished while signed out can be
  saved afterwards with **Save to my account**.
- Rooms work the same signed in or out. Sign-out keeps your local data.

## Group rides

1. Everyone connects their trainer and enters a name in **Group room**.
2. One rider loads a route in **Route ride**, presses **Create room** and shares
   the code or **Copy invite link** (the link opens the page with the code filled in).
3. The others type the code and press **Join room**; the room's route loads for them.
4. The host presses **Start group ride**: everyone sees a 10 s countdown and
   their rides start together. Joining late? Press **Start ride** yourself.
5. The map and elevation profile show everyone; the rider list shows distance,
   gap (distance and seconds at your speed), W/kg and heart rate.
6. **Keep together** (host's checkbox): the leader is slowed a little and
   riders behind get a small boost (up to about 11 km/h), so mixed-strength
   groups stay within a few tens of metres instead of splitting. Your power
   still decides who leads. The full-screen riders panel shows "boost" or
   "slowed" while it's working. Off by default.

To try it alone, open the page in two tabs (or two browsers): each tab is a
separate rider. Only one tab can hold the trainer, but the other can still
join, start and appear in the room.

## Project layout

```
src/
  ble/                Bluetooth layer, no React. Portable into GlobeRide later.
    parsers/          Pure byte → value decoders, unit tested
    control/          Resistance control: FTMS and FE-C command encoders, a
                      one-at-a-time command queue, and a controller per protocol
    session.ts        Device chooser, GATT connect, auto-reconnect
    trainer.ts        Trainer connection: picks one protocol, subscribes, controls
    heartRateMonitor.ts
    devices.ts        App singletons wired to the store
  route/              GPX reader, route geometry (elevation, grade, position by distance), demo route,
                      video index (route distance ↔ video time)
  ride/               Physics (power → speed), ride engine (no React), ride session (timers, trainer, store)
  record/             1 Hz ride recorder, .FIT encoder, last-ride storage in the browser
  room/               Group rooms: codes, route sharing, Supabase calls, Realtime channel, session
  account/            Optional sign-in (magic link), profile sync, saved rides
supabase/migrations/  SQL to run once in the Supabase project
tests/fixtures/       Test data (sample_loop.gpx, a made-up video-sync GPX)
  store/live.ts       Zustand store: readings, device status, control state, packet log
  store/rider.ts      Rider and bike weight, saved in the browser until accounts (M5)
  store/ride.ts       Loaded route, ride progress, trainer difficulty
  components/         React UI
```

## Support

Spinterra is free. If you'd like to chip in, use the **Support Spinterra** button on
[spinterra.ca](https://www.spinterra.ca).

Questions, or a request to delete your data: <support@spinterra.ca>.

## Contributing

Issues and ideas are welcome; pull requests aren't being accepted for now. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

GNU AGPL v3.0. The Bluetooth layer is adapted from
[Auuki](https://github.com/dvmarinoff/Auuki) (AGPL-3.0); the route and physics
code from [GlobeRide](https://github.com/masonwyatt23/globeride) (MIT). See [NOTICE.md](NOTICE.md).
