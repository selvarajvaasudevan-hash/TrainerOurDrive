# TrainerOurDrive: system design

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
Supabase: Auth (profile: weight, FTP) · Postgres (rides) · Storage (.FIT) · Realtime (rooms)
```

### Why these choices

| Decision | Reason |
|---|---|
| **Web Bluetooth in the browser** | Friends open a link; nothing to install. Costs: no Safari and no iOS. |
| **React 19 + TypeScript + Vite + Zustand** | Same stack as GlobeRide, which we plan to integrate. |
| **Vercel static hosting** | Free, HTTPS by default (Web Bluetooth requires it), deploys on push. |
| **Supabase for the backend** | Vercel functions can't hold WebSocket connections open, so rooms need a hosted realtime service. Supabase also provides auth, Postgres and file storage. |
| **AGPL-3.0, public repo** | The BLE layer is adapted from Auuki (AGPL-3.0). Hosting a modified version obliges us to offer its source; a public repo plus a footer link does that. |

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
- Rider weight will be sent from the real profile (M2). Auuki always sends 75 kg + 8 kg on FE-C.

### Read-only in milestone 1

M1 never writes to a control point. It can't change resistance, and it doesn't
take FTMS control away from another app. Control arrives in M2:

| Mode | FTMS (control point 0x2AD9) | Tacx FE-C (characteristic fec3) |
|---|---|---|
| Request control | op 0x00 | — |
| Grade simulation | op 0x11 (wind, grade 0.01 %, Crr, Cw) | page 51 track resistance; page 55 user weight first |
| ERG | op 0x05 target power | page 49 target power |

Writes to the control point must be serialised: wait for each response (FTMS
indication, or FE-C page 71) before sending the next command, and send at most
one grade update per second.

### Data contract

`TrainerData` in `src/ble/types.ts` matches GlobeRide's type of the same name:
`speed` in m/s, `power` in W, `cadence` in rpm, `heartRate` in bpm, `distance` in m.
GlobeRide's ride loop can consume our BLE layer without an adapter.

## GlobeRide integration (later)

GlobeRide (MIT) only supports FTMS: its chooser filters on the FTMS service, so a
Tacx running FE-C-only firmware isn't even listed. Plan:

1. Bring GlobeRide's GPX parsing, physics and gradient code into this repo. Keep
   the MIT notices.
2. Replace GlobeRide's `lib/ftms.ts` connection with our `ble/` layer, so FE-C trainers work.
3. Integration goes one way only. Our Auuki-derived code is AGPL and cannot be
   contributed back to GlobeRide under MIT.

## Multiplayer rooms (M4)

- Supabase Realtime channel per room, keyed by a short share code.
- Each client broadcasts `{riderId, name, distanceM, powerW, wkg, heartRate, t}` about once a second.
- Presence gives the live rider list. Gaps are computed on each client from distances.
- "Keep together" mode: the room uses one shared distance (the group's leader or
  average). Each rider still gets resistance from their own gradient, but speed
  doesn't separate riders with different FTPs.
- No server-side authority; it's a friends-only app, so trust the clients.

## Milestones

| # | Deliverable | Done when |
|---|---|---|
| **M1** | Connect trainer + HR, live data, Vercel deploy | A Vortex shows live watts on the deployed site |
| M2 | Trainer control: grade simulation, then ERG | A manual grade slider changes resistance on the Vortex |
| M3 | Solo ride on a GPX route | Ride a GPX with elevation profile, speed from physics, auto grade |
| M4 | Group room | Two riders in different houses see each other move on one route |
| M5 | Accounts and saved rides | Ride saved to Supabase, exported .FIT uploads to Strava |

## Risks

| Risk | Mitigation |
|---|---|
| Vortex firmware has no FTMS | FE-C fallback is already built. Diagnostics show what the trainer exposes. |
| Vortex power is estimated (wheel-on, ±10 % claimed) | Calibration step in the in-app checklist; consistent tyre pressure. |
| Another app holds the trainer's single BLE connection | Error message and checklist name the usual culprits. |
| iPhone/iPad riders can't join | Document Bluefy as a workaround. A native app is out of scope. |
| Web Bluetooth drops mid-ride | Auto-reconnect; readings blank out rather than freezing. |
