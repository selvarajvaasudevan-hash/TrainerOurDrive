# Spinterra: system design

A friends-only, Zwift-style group ride app that runs in the browser. Riders
connect their own smart trainer, ride the same route in a shared room, and save
the ride as a .FIT file.

## Goals and non-goals

**Goals (MVP):** connect a trainer; change resistance with the route gradient;
show everyone riding the same route; save and export the ride.

**Not in the MVP:** avatars, a 3D world, racing, iOS support.

## Architecture

```
Browser (Chrome / Edge on PC, Mac, Android). Static site served by Vercel over HTTPS.
│
├── ble/        Bluetooth: FTMS, Tacx FE-C, Cycling Power, Heart Rate   ← milestone 1
│               emits TrainerData {power, cadence, speed, heartRate}
├── ride/       Physics (power + weight + grade → speed), GPX route,     ← M2–M3
│               sends grade to the trainer every 1–2 s
├── record/     Ride samples → .FIT encoder                               ← M5
├── net/        Room client: sends position, watts, HR ~1 Hz              ← M4
└── ui/         Big numbers, elevation profile, 2D map with rider dots
        │
        ▼
Supabase: Auth (profile: name, weight, difficulty) · Postgres (profiles, rides) · Storage (.FIT) · Realtime (rooms)
```

### Why these choices

| Decision | Reason |
|---|---|
| **Web Bluetooth in the browser** | Friends open a link; nothing to install. Costs: no Safari and no iOS. |
| **React 19 + TypeScript + Vite + Zustand** | Same stack as GlobeRide, which we plan to integrate. |
| **Vercel static hosting** | Free, HTTPS by default (Web Bluetooth requires it), deploys on push. |
| **Supabase for the backend** | Vercel functions can't hold WebSocket connections open, so rooms need a hosted realtime service. Supabase also provides auth, Postgres and file storage. |
| **AGPL-3.0, public repo** | The BLE layer is adapted from Auuki (AGPL-3.0). Hosting a modified version obliges us to offer its source; a public repo plus a source link (in Diagnostics → About) does that. |

## Bluetooth layer (milestone 1)

```
click Connect
  → BleSession.open()          navigator.bluetooth.requestDevice (filters: FTMS | FE-C | CPS)
  → gatt.connect()
  → TrainerConnection.setup()  getPrimaryServices → chooseProtocol() → subscribe to ONE data characteristic
  → parser                     parseIndoorBikeData | parseFecMessage | parseCyclingPowerMeasurement
  → devices.ts                 store.ingestTrainer(TrainerData, raw packet)
  → React tiles                re-render; readings older than 3 s show "--"
```

### Rules carried over from Auuki

1. **One control protocol per connection.** Tacx trainers expose FTMS, FE-C and
   Cycling Power together. Using two makes resistance jump between them until the
   trainer is power-cycled. Auto order: FTMS → FE-C → Cycling Power.
2. **Retry startNotifications.** Tacx firmware sometimes rejects the first attempt.
3. **Reconnect on drop.** Auuki uses `watchAdvertisements`, which is still behind
   a browser flag. We retry `gatt.connect()` with back-off for about 15 s instead.

### Fixes over Auuki

- FE-C page 16 (speed) is decoded. Auuki stubs it to 0.
- Retries keep their configured delay. Auuki's recursive retry drops it after the first attempt.
- FE-C rider and bike weight (page 55) come from the rider. Auuki always sends 75 kg + 8 kg.
  Until accounts arrive (M5) they're entered on the page and saved in the browser.
- FE-C reserved bytes are 0xFF as the profile requires. Auuki writes 0x00.
- FE-C page 25 status flags are decoded (calibration needed, ERG target out of reach).

## Trainer control (milestone 2)

Connecting is still read-only. The app writes nothing, and doesn't claim FTMS
control, until the rider picks Grade or ERG.

| Mode | FTMS (control point 0x2AD9) | Tacx FE-C (characteristic fec3) |
|---|---|---|
| Take control | op 0x00 Request Control, then 0x07 Start | — (no handshake) |
| Before the first command | — | page 55 user configuration (weights) |
| Grade simulation | op 0x11 (wind 0, grade 0.01 %, Crr 0.004, Cw 0.51) | page 51 track resistance (grade 0.01 %, offset −200 %; Crr 0.004) |
| ERG | op 0x05 target power (W) | page 49 target power (0.25 W) |
| Confirmation | indication `0x80 <op> <result>` | page 71 command status, requested with page 70 |

```
UI (ControlCard) → devices.ts → TrainerConnection.setTarget()
  → FtmsController | FecController   one per GATT connection, rebuilt on reconnect
  → CommandQueue                      one command at a time, ≥ 1 s apart, newest target wins
  → writeCharacteristic()             write with response, 3 tries
```

- **One command at a time.** FTMS waits for the trainer's `0x80` reply (3 s
  timeout) before the next write. GlobeRide only waits for the GATT write
  acknowledgement, which says nothing about whether the trainer accepted it.
- **FE-C page 71 is not sent unprompted.** The trainer only sends it when asked
  with page 70. Auuki "waits" for it without asking, so in practice its 1 s
  timeout paces the writes. We send page 70 after each command and show the
  confirmation when it comes, but never block on it, since not every firmware answers.
- **Reconnect** builds a new controller, which redoes the FTMS handshake or
  FE-C page 55, then re-sends the current target.
- **Trainer lost its configuration.** A trainer that power-cycles or drops its link can
  forget page 55. FE-C page 25 byte 6 (high nibble) then reports "user configuration
  required" (bit 2, mask 0x4; 0x2 is "resistance calibration required"), e.g. `0x60`.
  After the 3 s reconnect hold, `FecController.onTrainerFeedback` sends page 55 whenever
  that bit is up, even when the weights are unchanged, then the current target again.
  It waits 5 s between tries and gives up after 3 (logged once), so a trainer that
  never clears the flag isn't flooded. `riderInFlight` stops a second page 55 being
  queued while one is being written. `ble/control/trainerStatus.ts` logs the status
  bits whenever they change ("trainer status: user configuration required (bits 0x4)").
- **Off and Disconnect** set a 0 % grade first, so the trainer isn't left hard.
- **Losing control (FTMS).** Fitness Machine Status `0xFF` means another app
  took control. The app says so, and the next change requests control again.
- **ERG soft start.** Switching to ERG, or changing its target, eases in at
  15 W per second (`ble/control/ergRamp.ts`) instead of jumping. Switching on
  starts from the rider's 3 s power (floor 50 W, never above the target), so
  the trainer never suddenly demands far more than the rider is giving at low
  wheel speed. Changing the target while in ERG starts from the current step.
- **ERG on a wheel-on trainer.** The Vortex can't hold a target at low wheel
  speed. FE-C page 25 reports "speed too low/high", and the UI tells the rider to shift.
- **First connection.** Tacx wheel-on trainers often drop the very first GATT
  connection. `BleSession.open()` retries once after 1.5 s and ignores drops
  until then, so the reconnect loop only covers drops during a ride.

### Observed on a Tacx Vortex (FE-C, firmware 3.1.22)

- Answers page 70 with page 71, but sends each reply twice. Repeats with the
  same sequence number and content are ignored.
- Page 25 reports status `2` (resistance calibration required) on every
  packet, even right after a spin-down in the Tacx Training app. Grade and ERG
  are accepted and confirmed regardless.
- Page 80 reports manufacturer 89 (Tacx), model 2180.
- Grade: resistance follows page 51 within a second or two.
- ERG at 150 W, spun up first in a harder gear (~29 km/h): power settled from
  199 W to 150 W in about 3 s and held 148–151 W while cadence fell from 62 to
  54 rpm; page 25 reported "at target" throughout. Starting ERG at low wheel
  speed instead stalls around 125 W at 25–30 rpm (the low-speed ERG trap).

### In-app calibration (experimental)

`ble/control/calibration.ts` + `CalibrationCard`. Run from the app over FE-C
(`devices.startCalibration`): control goes Off (a flat road), then:

| | Page | Content |
|---|---|---|
| we send | 1 (0x01) | byte 1 = 0x80: spin-down request (bit 7; bit 6 = zero offset, which a Vortex lacks); byte 2 = 0x00; bytes 3-7 = 0xFF |
| trainer sends while it runs | 2 (0x02) | byte 1 bit 7 spin-down pending, bit 6 zero-offset pending; byte 2 bits 6-7 speed condition, bits 4-5 temperature condition (0 n/a, 1 low, 2 ok, 3 high); byte 3 temperature (0.5 °C, −25 °C offset); bytes 4-5 target speed (0.001 m/s); bytes 6-7 target spin-down time (ms) |
| trainer sends at the end | 1 (0x01) | byte 1 bit 7 spin-down success, bit 6 zero-offset success; bytes 6-7 measured spin-down time (ms) |

- **First attempt failed, and why.** The first version sent bit 6 (zero offset)
  instead of bit 7, from memory of the spec, and read the response flags the
  wrong way round. The Vortex never answered (five requests, no page 1 or 2).
  The request is now taken from Tacx's own BLE example app
  ([abellono/tacx-ios-bluetooth-example](https://github.com/abellono/tacx-ios-bluetooth-example),
  `sendCalibrationRequestForSpinDown`), which ran spin-downs on a Vortex over
  FE-C-over-BLE (it notes 32 km/h as the Vortex's target speed in 2015). That
  is documented evidence, and the fixed version then **worked on the Vortex**
  (see below).
- **Tolerant by design:** only a spin-down is ever requested, so the state
  machine accepts either pending/success flag as ours.
- The raw pages are logged (`calibration page N: …`, ≤ 1/s) to confirm or fix.
- **State machine** (`requested → speedUp → coast → done | failed`) only moves
  forward: while coasting the wheel slows, so the trainer's speed condition may
  drop back to "too low"; the rider must not be told to pedal again.
- **Timeouts:** no reply within 10 s → "didn't answer"; whole run capped at 5 min.
- **Verified on the Vortex (firmware 3.1.22), 2026-11-24:** the request got a
  page 2 within a second (`02 80 40 ff b8 22 ff ff`: spin-down pending, speed
  too low, target 0x22b8 = 8.888 m/s = 32.0 km/h; temperature and time not
  reported). Page 2 changed to speed OK (`80 80`) after about 27 s of pedalling,
  and went back to "too low" (`80 40`) as the wheel slowed while coasting, which
  is why the state machine never moves backwards. About 9 s after coasting began
  page 1 arrived with the success flag (`01 80 00 ff f4 ff f4 ff`). Afterwards
  page 25's status nibble fell from 2 to 0: **the "calibration required" flag
  cleared**, which the Tacx-app calibration never did on this trainer.
- **The reported spin-down time isn't usable.** Page 1 carried `f4 ff` in both
  the zero-offset and spin-down-time fields (0xFFF4 = 65524, read as 65.5 s)
  after a coast of about 9 s, so it's treated as filler and not shown. The raw
  page stays in the log.
- **Not supported:** FTMS (it has its own spin-down control, opcode 0x13);
  zero-offset calibration (power meters).

### Bike settings (wheel size)

Page 55 carries the rear wheel size. It's chosen as a tyre size in the
Resistance card (default 700x25c, 2105 mm), stored as a circumference and sent
as diameter = circumference / π, split into 0.01 m steps plus a 0-9 mm offset
(2096 mm → 667 mm). Before this the app always sent 0.70 m. Whether the Vortex
uses it (and for what: speed, cadence?) isn't known; it stays on this browser,
not in the account profile, since it belongs to the bike on the trainer.

### Data contract

`TrainerData` in `src/ble/types.ts` matches GlobeRide's type of the same name:
`speed` in m/s, `power` in W, `cadence` in rpm, `heartRate` in bpm, `distance` in m.
GlobeRide's ride loop can consume our BLE layer without an adapter.

## Route ride (milestone 3)

```
GPX file ──► route/gpx.ts ──► Route {points with cumulative distance, ascent, min/max}
                                   │
trainer power (store, or 0 if > 3 s stale)
   │                               ▼
   └──► ride/rideEngine.ts   every tick, in 0.1 s steps:
          grade under rider (40 m window)  → physics: speed += (drive − gravity − rolling − aero) / mass · dt
          distance += speed · dt, climbed, energy, moving time
          trainer grade = grade 1 s ahead × difficulty, rounded to 0.1 %
                                   │
        ride/rideSession.ts ──► devices.setRouteGrade() ──► CommandQueue (≤ 1/s, repeats skipped)
                                   │
        store/ride.ts ──► RidePanel: elevation profile (SVG), tiles, difficulty, Start/Pause/End
```

- **Taken from GlobeRide (MIT):** route building, distance interpolation, the
  40 m grade window and its ±25 % clamp, the Martin et al. power model and
  coefficients (Crr 0.004, CdA 0.32, ρ 1.225, η 0.97).
- **Changed from GlobeRide:**
  - **Inertia.** GlobeRide sets speed to the steady-state speed for the current
    power each frame, so speed snaps. Here speed changes by force / mass, so you
    carry speed over a crest and freewheel on descents.
  - **Elevation 0 is valid.** GlobeRide treats `ele = 0` as missing, which breaks
    sea-level routes. Missing elevation is interpolated between neighbours.
  - **No DOMParser.** The GPX reader is a text scanner, so it runs in tests.
  - **Fixed time step.** GlobeRide smooths grade per animation frame, so the
    smoothing depends on frame rate. Here the 40 m window does the smoothing.
- **Trainer difficulty** (default 50 %, saved in the browser) scales only the
  grade sent to the trainer. Speed uses the real grade.
- **Look-ahead.** The trainer gets the grade 1 s ahead, to cover its response time.
- **Background tabs.** Chrome throttles timers in hidden tabs, so every trainer
  power reading also ticks the engine (Bluetooth events keep coming). Gaps over
  2 s are skipped, not simulated. A Screen Wake Lock is held while riding.
- **Who owns the grade.** During a ride the route sets the grade and the
  Resistance card's manual controls lock. Pause sets a flat road; ending the
  ride switches control to Off.
- **Not in M3:** a map and other riders (M4), saving rides to an account (M5).

### Start and pause by pedalling

`ride/autoPedal.ts` (pure, timestamp-driven) decides; `ride/autoRide.ts` acts,
checking every 500 ms and on every power reading (readings keep arriving in a
background tab, where timers are throttled). Setting: `useRide.autoStart`, on by default.

| | Rule |
|---|---|
| Pedalling | fresh power ≥ 20 W or cadence ≥ 25 rpm; dips under 0.8 s are ignored |
| Start / resume | pedalling for 2 s, **armed** only after the rider was seen still for 1.5 s since the ride last changed state |
| Pause | riding, power < 5 W and cadence < 5 rpm for 5 s, **unless** descending (route grade ≤ −1.5 %) with the bike still moving |
| Never | start from `finished`; restart straight after a manual pause or a finish while still pedalling |

- **Why not wait for the simulated bike to stop:** with rolling resistance of
  about 0.04 m/s² it coasts for a minute or more on the flat, so the pause would
  be that late. Descending is the one case where 0 W is normal riding.
- **Stale readings count as stopped** (no data for 3 s), so a dropped trainer
  also pauses; a reconnected rider resumes by pedalling.
- **Rooms** (decided with the user): before anyone is riding, only the host's
  pedalling does something, and it calls `startGroupRide()` — the existing
  countdown, which always owns the start (nothing happens while
  `countdownEndsAt` is set). Non-hosts wait for it. Once another rider is
  `riding` (and not stale), any rider's pedalling starts their own ride.
  Pause/resume are the same everywhere.
- **Unsaved-ride guard:** auto-start won't replace a ride that exists only in
  this browser (`lastRideUnsaved`: ≥ 60 samples, not downloaded, not saved to the
  account). The manual Start button asks instead; a ride saved to the account no
  longer triggers the manual warning either.
- A resume by pedalling doesn't re-open the full-screen view if it was closed.

### Finish sequence

Reaching the end of the route no longer slams everything shut.
`completeRide()` (in `rideSession.ts`) stops recording, saves the ride (so the
account upload starts at once) and sets the trainer flat, but keeps the
full-screen view open with a banner (`FinishBanner`): from 200 m out a
"Finish line in N m" strip (updated every 10 m), then at the line a summary
(distance, moving time, average speed and power, climbed) with a 10 s countdown
and **Stop now**. The summary is captured at the line, so loading another route
can't change it. The countdown ends in `dismissFinish()` (closes the view);
**Stop now** is `finishRide()`, which does the same at once; **Ride again**
(`startRide`) cancels the timer. A manual **End ride** still stops immediately.
Other riders see this rider as `finished` from the line.

### Resume after a reload

A refresh or crash mid-ride used to lose the ride. `ride/resume.ts` keeps a small
snapshot in localStorage (`trainerourdrive.rideState`: route name and length,
distance, movingMs, energyJ, climbed, difficulty, status, and the recording's
`startedAt` as its id) every 5 s while riding, on pause, and on `pagehide`.
When the same route (same name, length within 1 %) is loaded again within 12 hours,
the ride panel offers **Resume ride at X km** or **Discard**; with another route
loaded it says which route to load. Not offered in a room (resuming is solo; rooms
aren't rejoined). Test rides (`?start=`) aren't saved.

- The **recording is the truth** for the numbers when it matches the snapshot
  (saved every 30 s vs 5 s): resuming from the snapshot after a crash would make
  the recorded distance jump across the gap, which Strava reads as a speed burst.
  The snapshot's own numbers are used only when no recording exists yet.
- `RideRecorder.continuing(rec)` reopens the same recording: no samples are invented
  for the time away; it appears as a timer stop (a second after the last sample) and
  a start when the rider presses Resume, so moving time stays right in the .FIT file.
- `RideEngine.restore()` puts the engine back paused at that distance. Resuming
  starts **paused**; **Start** (or pedalling, with auto start) re-sends the grade.
- Video: the file can't survive a reload. The video picker asks for it again
  (`ResumedVideoHint`) and the existing sync seeks to the resumed distance on start.
- Limit: two tabs of one browser share the one saved ride and recording.

### .FIT export (pulled forward from M5)

- `record/recording.ts` takes one sample per wall-clock second while riding
  (position from the route at the rider's distance, elevation, distance,
  simulated speed, power, cadence, heart rate), plus timer start/stop events
  for start, pause, resume and end.
- `record/fitEncoder.ts` writes file_id, timer events interleaved with records,
  then lap, session and activity. Changes from GlobeRide's encoder: timer time
  is moving time (GlobeRide writes elapsed time for both); sub_sport is
  `virtual_activity` (58), as Zwift uses; calories ≈ kJ of work (GlobeRide's
  `/4184` gives about a quarter of that); the session adds ascent, average/max
  heart rate and average cadence (zeros excluded); activity has `local_timestamp`.
- `record/storage.ts` keeps the latest ride in localStorage as compact rows
  (~60 bytes/s), saved every 30 s, on pause, on end and on `pagehide`.
- Tests decode the file with an independent reader: header and file CRCs,
  every message walked, values checked.

## GlobeRide integration

GlobeRide (MIT) only supports FTMS: its chooser filters on the FTMS service, so a
Tacx running FE-C-only firmware isn't even listed. Plan:

1. Bring GlobeRide's GPX parsing, physics and gradient code into this repo. Keep
   the MIT notices. **Done in M3** (see above and NOTICE.md).
2. Replace GlobeRide's `lib/ftms.ts` connection with our `ble/` layer, so FE-C trainers work.
3. Integration goes one way only. Our Auuki-derived code is AGPL and cannot be
   contributed back to GlobeRide under MIT.

## Multiplayer rooms (M4)

```
Create room:  loaded route ─► shareRoute() (≥10 m spacing, ≤6000 pts) ─► INSERT rooms {code, route_name, route}
              host reloads the route from those points, so every rider has identical geometry
Join room:    code ─► rpc get_room(code) ─► routeFromShared() ─► loadRoute()
Live:         Realtime channel "room:<code>"
                presence  {id, name, host}                       who's in the room
                broadcast "state" {id, name, status, distance,   every rider, 1/s
                                   speed, power, wkg, heartRate}
                broadcast "start" {inMs: 10000, from}            host's group countdown
UI:           RoomCard (code, invite link, rider list with gaps, Start group ride)
              RouteMap (Leaflet + OpenStreetMap tiles: route, me, other riders) · profile markers
```

- **Database** (`supabase/migrations/*_rooms.sql`): one `rooms` table. With the
  publishable key, clients may only insert; reading is by exact code through
  the `security definer` function `get_room`, so routes (which can reveal where
  someone lives) can't be listed. Rooms are treated as gone after 14 days,
  and deleted after 30 by a daily `pg_cron` job (`*_room_cleanup.sql`). Anyone
  may insert, but only `code`, `route_name` and `route`, within size limits;
  `created_at` is always the database's (`*_rooms_tighten.sql`).
  Live positions never touch the database.
- **Codes**: 6 characters from an alphabet without look-alikes (no I, O, 0, 1), ~1 billion codes.
- **Identity**: no accounts yet (M5). The name is saved in the browser; the
  rider id is new on every page load, so two tabs are two riders.
- **Untrusted input**: every state, presence entry and route from the network
  is validated and clamped (`room/peers.ts`, `room/routeShare.ts`). Names reach
  the map as text nodes, never HTML.
- **Group start**: the host broadcasts a *relative* countdown (10 s), so
  computer clocks needn't agree. At zero each client starts its own ride if
  the trainer is connected and its ride is ready; otherwise it says how to join in.
  Late joiners press Start ride themselves.
- **Gaps** are computed on each client from distances on the shared route; a
  rider with no update for 10 s is greyed out, and leaves drop off via presence.
- **Clocks**: a peer's freshness uses the local receive time, not the sender's clock.
- **Loading**: supabase-js and Leaflet are loaded on first use, so solo riders don't download them.
- **Map tiles** come from tile.openstreetmap.org with attribution. That's fine
  for a few friends; heavier use should move to a tile provider with a key,
  per the OSM tile usage policy.
- No server-side authority; it's a friends-only app, so clients are trusted
  (e.g. anyone can claim to be host).

### Keep together

The host can switch on **Keep together** for the room (a checkbox; the flag
travels in the host's presence data, so late joiners get it). It's an elastic
pull toward the group's centre, like Zwift's "Keep Everyone Together" (`room/keepTogether.ts`):

```
assist = PULL_GAIN (0.05 /s) × (metres from the group's centre, minus a 5 m deadband)
         capped at ±3 m/s;  added to the physics speed, never below 0
```

- **Centre** = mean distance of me and the other riders who are `riding` and
  not stale, each extrapolated from their last update (≤ 2 s). A rider's weight
  fades from 1 at 350 m to 0 at 500 m, so dropped or late riders don't pull
  (and nothing jumps as someone drifts out of range).
- **Effect:** two riders whose own speeds differ by Δv settle about Δv / 0.05
  apart (1 m/s ≈ 20 m) instead of the gap growing; power still decides who
  leads. The simulation test shows 250 W vs 150 W on the flat staying about
  25 m apart over 5 minutes, against 500+ m without the pull.
- **Boost needs pedalling:** it scales from 0 at 0 W to full at 100 W, so a
  stopped rider isn't towed along. The slowdown always applies.
- **Everyone works it out alone** from the 1 Hz states they already receive; no
  server. Each rider still feels the gradient at their own position.
- **Reported speed** (tiles, .FIT, other riders' view) includes the assist; the
  ride snapshot also carries `assist`, shown in the full-screen riders panel.
- **Not done:** a rider who's far ahead can't be caught up by a boost alone
  (beyond 500 m they're simply a separate group).

## Accounts and saved rides (M5)

```
Account card ─► signInWithOtp(email)  ─► emailed link (implicit flow: works on any device)
                                           │ lands on the site with a session in the URL
supabase-js (persistSession) ◄─────────────┘
   onAuthStateChange ─► syncProfile()  fetch profiles row → apply fields it has → push the rest
                    ─► loadRides()     list rides rows
                    ─► watch()         name / weight / difficulty change → debounced upsert (1.5 s)
                                       ride ends (≥ 60 s) → encodeFit → Storage → rides row
```

- **Optional.** Nothing requires an account; signed-out riders use rooms, rides
  and .FIT downloads as before. The Supabase client is created at page load only
  when a sign-in is pending (a saved session or a magic-link return in the URL);
  otherwise it still loads on first use.
- **Tables** (`supabase/migrations/20261124000000_accounts.sql`): `profiles`
  (name, rider kg, bike kg, difficulty; one row per user), `rides` (summary +
  `fit_path`; unique on user and start time, so saving twice is a no-op).
  Row-level security: authenticated users read and write only their own rows;
  the publishable key without a session can touch neither. Profiles have no
  delete policy; they go when the auth user is deleted (cascade).
- **Files:** private bucket `rides`, path `<user id>/<start time>.fit`, 10 MB
  limit. Storage policies allow only the folder named after the user's id.
  The rides insert policy also requires `fit_path` to start with the user's id.
- **Merge rule on sign-in:** for each profile field, the account's value wins
  when it has one; fields it lacks are filled from this browser and saved. Local
  stays the source of truth while signed out.
- **Ride upload order:** file first, then the row. If the row fails the file is
  removed again. Delete does the row first, so a failed file removal leaves only
  an invisible orphan. Rides under a minute aren't saved automatically.
- **Sign-in email:** Supabase limits sign-in emails and its built-in sender
  only reaches the project team's own addresses, so other people need a custom
  SMTP sender (see README). The button waits 60 s between sends.
- **Not in M5:** rooms tied to accounts (rider ids are still per page load),
  FTP in the profile (unused so far), Strava upload from the app.

## Milestones

| # | Deliverable | Done when |
|---|---|---|
| **M1** ✓ | Connect trainer + HR, live data, Vercel deploy | A Vortex shows live watts on the deployed site |
| **M2** ✓ | Trainer control: grade simulation, then ERG | A manual grade slider changes resistance on the Vortex |
| **M3** ✓ | Solo ride on a GPX route | Ride a GPX with elevation profile, speed from physics, auto grade |
| **M4** ✓ | Group room | Two riders in different houses see each other move on one route |
| **M5** ✓ | Accounts and saved rides | Ride saved to Supabase, exported .FIT uploads to Strava |

## Risks

| Risk | Mitigation |
|---|---|
| Vortex firmware has no FTMS | FE-C fallback is already built. Diagnostics show what the trainer exposes. |
| Vortex power is estimated (wheel-on, ±10 % claimed) | Calibration step in the in-app checklist; consistent tyre pressure. |
| Another app holds the trainer's single BLE connection | Error message and checklist name the usual culprits. |
| iPhone/iPad riders can't join | Document Bluefy as a workaround. A native app is out of scope. |
| Web Bluetooth drops mid-ride | Auto-reconnect; readings blank out rather than freezing. |
