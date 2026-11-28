# TrainerOurDrive – Ride with Video (RLV): implementation brief

You are implementing a "ride with video" feature in this repo. Read this whole file first, then
explore the code it names before changing anything. Work **one milestone at a time**: finish it,
run the type check and tests, summarise what changed, and **stop for my review** before starting
the next one. Do not commit or push; I will.

## Goal

Add a fourth ride view, **Video**, beside Flat / 3D map / Street. It plays a real-road `.mp4` in step
with the rider's existing simulated distance. **The video never drives the ride**: `RideEngine`,
trainer control, recording, climb alerts and rooms stay as they are, and the video only follows
`snapshot.distance` / `snapshot.speed`.

Decisions already made:

- Each rider loads the `.mp4` and `.gpx` from their own computer. No hosting, no route library.
- In a room every rider rides the same route; each loads their own copy of the files. Each rider's
  video shows **their own** position on the road (riders at different distances see different frames).
- A rider without the video (or with a different one) is **never blocked**: they ride the same GPX on
  Street, 3D map or Flat.
- First test pair: `DE_Arnbach.gpx` + its `.mp4` (free demo route). I will put the GPX at
  `tests/fixtures/DE_Arnbach.gpx`; the video stays out of the repo.

## Existing code to read first

- `src/route/gpx.ts` – GPX text scanner (`parseGpx`), already calls `withWaypoints(...)`.
- `src/route/route.ts` – `buildRoute`, `Route`, `RawPoint`, `pointAt`, `gradeAt`, `elevationAt`.
  **Check how `buildRoute` filters or merges points** (a 4,707-point Strava file produced 4,680
  route points), because per-point video times must stay attached to the points that survive.
- `src/route/routeWaypoints.ts` – `<wpt>` parsing, snapping to the route, `route.waypoints`.
- `src/ride/rideEngine.ts`, `src/ride/rideSession.ts`, `src/ride/physics.ts` – the ride loop. Do not
  change their behaviour.
- `src/components/RouteMapSwitch.tsx` – view switch (`'2d' | '3d' | 'street'`), per-view failure
  fallbacks, mode saved in `localStorage['routeMapMode']`.
- `src/components/Route3DStreet.tsx` – the pattern to copy for a high-frequency view: own
  `requestAnimationFrame` loop, live props in a ref, no React re-render per frame, `Tracker` from
  `streetGeo.ts` to glide distance between sparse updates, `onFail` for fallback, full cleanup.
- `src/components/streetSigns.ts` – gantry signs from waypoints.
- The ride view / HUD / elevation strip components, `src/store/*` (ride, live, room) and `src/room/*`.
- `package.json` – find how tests and the type check are run and follow that. TypeScript is strict
  with `noUncheckedIndexedAccess`; imports use the `@/` alias.

## The DE_Arnbach GPX format

Produced by an "Incyclist-to-GPX Converter". Namespace `sync` =
`https://trainerourdrive.local/xmlschemas/VideoSync/v1`. Facts (checked over the whole file):

- 838 `trkpt`, every 10–21 m; 11,722 m loop (start = finish). The app's haversine total is
  ~11,697 m, so **always map with the app's own route distance per point, never `sync:distance`**.
- Each `trkpt` has `<extensions>` with `sync:distance`, `sync:segmentDistance`, `sync:grade`,
  `sync:videoTime` (s, strictly increasing, 0 → 1668.0), `sync:videoSpeedKmh` (10.8–61.2),
  `sync:videoFrame` (= videoTime × 25), plus `gpxtpx:speed`, `gpxtpx:course`.
- Video: 25 fps, 1,668 s, 41,700 frames. Elevation 209–336 m, grade −10.3 % to +14.5 %,
  up to 5.2 % jump between neighbouring points. `sync:grade` agrees with the elevations, so keep
  using `gradeAt`.
- 19 `wpt`, each with `<type>`:
  - 13 × `Distance Marker` ("Start (0.0 km)", "1 km" … "11 km", "Finish (11.72 km)") → ticks on
    the elevation strip only, **not** gantry signs.
  - 6 × `Route Landmark` ("Arnbach Rundkurs (0.11 km)", "Gräfenhausen (2.43 km)", "Arnbach (4.39 km)",
    "Ottenhausen (6.68 km)", "Weiler (8.38 km)", "Niebelsbach (10.53 km)") → gantry signs, with the
    trailing " (x.xx km)" stripped from the sign text.
  - A `wpt` with no `<type>` keeps today's behaviour (sign).

## Milestone 1 – video data from the GPX (no UI) ✓ done

1. `gpx.ts` / `route.ts`: read `sync:videoTime` from each `trkpt` and carry it through `buildRoute`
   so the resulting route has `videoTimes?: number[]` aligned 1:1 with `route.points` (only when
   every kept point has one). Plain GPX files must parse exactly as today.
2. Fallback for GPX files without `sync:` fields: if every point has `<time>`, keep
   `elapsedTimes` (s from the first point). They are used as video times **only** when a video is
   loaded whose duration matches the last elapsed time within 2 % (decided in milestone 2).
3. `routeWaypoints.ts`: parse `<type>`; expose `kind: 'landmark' | 'marker'` on each waypoint
   (`Distance Marker` → marker, anything else → landmark) and strip a trailing `(… km)` from
   **`Route Landmark`** names only (see "As built" below). Street-view signs use landmarks only;
   markers are for the elevation strip.
4. New `src/route/videoIndex.ts`:
   - `buildVideoIndex(route, times): VideoIndex | null` – arrays of route distance and video time;
     smooth the slope (s of video per m) once with a short moving average; null if times are not
     non-decreasing or fewer than 2 points.
   - `videoTimeAt(index, distanceM)` – binary search + linear interpolation, clamped to the ends.
   - `slopeAt(index, distanceM)` – smoothed s/m (DE_Arnbach ≈ 0.06–0.33).
   - `distanceAtVideoTime(index, t)` – the inverse (for seeking / scrubbing).
   - Flat stretches (video time not increasing) must hold the frame, not divide by zero.
5. Tests against `tests/fixtures/DE_Arnbach.gpx`: 838 points parsed with video times; first 0, last
   1668; monotonic; round trip `distanceAtVideoTime(videoTimeAt(d)) ≈ d`; flat, climb and descent
   sections; 13 markers + 6 landmarks with clean names; a plain GPX (no sync) unchanged.

### As built (differences from the plan above)

- **Loop tie-break (approved).** Snapping a waypoint to the nearest route point is ambiguous where
  the route passes the same spot twice: DE_Arnbach's "Finish (11.72 km)" sits exactly on "Start", so
  it snapped to 0 m. When a `<wpt>` has `sync:distance`, it is used **only** to choose between
  route points within 30 m of the closest one; the stored distance is still the app's own route
  distance. Without that field, snapping is unchanged (first closest pass). Finish now lands at
  11,697 m.
- **Untyped waypoint names are kept exactly as written.** Only `<type>Route Landmark</type>` names
  lose a trailing "(x km)". Untyped waypoints, and any other type, are landmarks (signs) with the
  name unchanged, as before types were read. `Distance Marker` names are also kept.
- **Merged points keep the end of a stop.** `buildRoute` drops points under 0.5 m from the last
  kept one. When it does, the kept point takes the dropped point's video and clock time, so footage
  where the camera stood still is skipped rather than played over the next few metres.
  `elapsedTimes` count from the file's first fix, so an opening stop doesn't shift every later time.
  (DE_Arnbach drops no points; all 838 survive.)
- **`buildVideoIndex` also returns null for a zero-length video** (last time not after the first),
  besides the planned cases. Times that never go backwards but repeat (the camera stopped) are
  accepted and hold the frame.
- **Smoothing.** The slope is total video time over total distance across ±2 segments (a
  length-weighted moving average), interpolated between segment midpoints. DE_Arnbach:
  0.060–0.327 s/m.
- **Tests** load the fixture with Vite's `?raw` import, so no Node types are needed in `src`.

## Milestone 2 – solo video ride

1. New `src/components/videoSync.ts` – a pure, unit-tested controller. Each frame:
   - `target = videoTimeAt(distance) + offset`
   - `base = riderSpeed × slopeAt(distance)`
   - `rate = clamp(base + k × (target − actual), 0.1, 4)`, `k ≈ 0.5`, `actual` from
     `requestVideoFrameCallback` (fallback `video.currentTime`)
   - hard seek only when `|target − actual| > 1.5 s`, at most once every 2 s, never while seeking
   - rider speed 0 (or ride paused) → `pause()` instead of a tiny rate
2. New `src/components/RouteVideo.tsx`, same props and lifecycle pattern as `Route3DStreet`
   (`route, distance, riding, others, full?, onFail?`):
   - `<video muted playsInline preload="auto">`, no controls, `object-fit: cover`, source from
     `URL.createObjectURL(file)` (revoke on unmount).
   - Glide distance with `Tracker`; run the controller in its own rAF loop; no per-frame React state.
   - If no video file is chosen yet, show a small "Choose video file" button (file input
     `accept="video/mp4"`). Keep the chosen `File` in a small store keyed by route so switching
     views does not lose it. Validate: duration vs last video time within 2 %, else a clear message.
   - `onFail()` on decode error, `error` event, or a stall over 5 s while riding.
   - Sync offset control (±0.1 s / ±0.5 s buttons, value shown), saved in `localStorage` per route.
   - Seek once on start and when the tab becomes visible again.
3. `RouteMapSwitch.tsx`: add mode `'video'`, label "Video", shown only when the route has video
   times. Fallback chain video → street → 3d → 2d; persist like the other modes.
4. Elevation strip: km ticks from marker waypoints.
5. Done when a full DE_Arnbach ride stays within 0.5 s of `videoTimeAt` after pauses, sprints and a
   tab switch (add a debug readout of drift behind `?debug`).

## Milestone 3 – rooms

1. Route fingerprint in the room: GPX name, point count, total distance (rounded), video size and
   duration when the host has a video.
   **Video times are never sent through the room.** Today, creating or joining a room rebuilds the
   route from thinned shared points (`room/routeShare.ts`), which loses `videoTimes`. Agreed plan:
   each rider re-attaches video times from **their own local GPX**, after the fingerprint confirms
   it is the same route, and rides that. A rider without it rides the shared route as today.
2. Joiner without the same video: a non-blocking notice, and the view falls back to Street / 3D map /
   Flat. A different GPX cannot join (keep whatever the room does today for route mismatches).
3. Rider pointers on the elevation strip (one colour per rider, me in `#f97316`), gap labels.

## Milestone 4 – ride screen overlay (all views)

One `RideOverlay` above whatever `RouteMapSwitch` shows, modelled on the Tacx desktop app:

- Top left: ride stats (existing HUD numbers regrouped: power, speed, cadence, heart rate, time).
- Under it: gradient window – next 500 m of elevation + current grade %.
- Top right: small satellite map following the rider. OpenFreeMap has no satellite tiles; **ask me**
  which source to use (MapTiler with a key, or Esri World Imagery) before adding it, and show the
  provider's attribution.
- Under it: riders panel (rooms only) – riders sorted by distance with gap to me.
- Bottom: the existing route profile with rider pointers, km ticks and landmark names.
- Each panel collapsible; on narrow screens the riders panel folds into the profile pointers.

## Later (do not build now)

Remembered file handles (File System Access API), a grade slew limit for the trainer if real-footage
grades feel stepped, and a converter for self-recorded routes.

## Rules

- Do not change ride physics, trainer control, recording or room protocols beyond what a milestone
  says.
- Keep existing behaviour for plain GPX files and for the Flat / 3D map / Street views.
- Match the repo's line endings and style; no new dependencies unless you ask first.
- Video files are the rider's local files: never upload them anywhere.
