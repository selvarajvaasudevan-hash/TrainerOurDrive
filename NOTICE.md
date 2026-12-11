# Notices

Spinterra is licensed under the GNU Affero General Public License v3.0
(see `LICENSE`). If you host a modified version, you must offer its source code
to everyone who uses it (AGPL-3.0 section 13). The app links to the
source via `VITE_SOURCE_URL`.

## Third-party code

### Auuki — AGPL-3.0
https://github.com/dvmarinoff/Auuki

The Bluetooth protocol layer in `src/ble/` is a TypeScript adaptation of
Auuki's `src/ble/` modules: the GATT payload parsers (FTMS Indoor Bike Data,
Tacx FE-C over BLE, Cycling Power Measurement, Heart Rate Measurement), the
single-control-protocol selection rule, and the notification retry behaviour.
Parser test fixtures are taken from Auuki's `test/ble/` suite. Files derived
from Auuki say so in a header comment.

### GlobeRide — MIT
https://github.com/masonwyatt23/globeride

Copyright (c) 2026 Mason Wyatt

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Used in milestone 3, in files that say so in a header comment:

- `src/route/route.ts`: route building, distance-based interpolation and the
  windowed grade, from `src/lib/gpxParser.ts` and `src/lib/gradientCalculator.ts`.
- `src/route/gpx.ts`: follows `src/lib/gpxParser.ts` (track points, route-point
  fallback, name lookup), rewritten as a text scanner.
- `src/ride/physics.ts`: the cycling power model and coefficients from
  `src/lib/physics.ts`.
- `src/record/fitEncoder.ts`: FIT header, CRC and record layout from
  `src/lib/fitExporter.ts`.

### Libraries and data

- [Font Awesome Free](https://fontawesome.com/license/free): the logo's "person-biking" icon,
  also drawn into the icon files in `public/`, and the "mug-hot" icon on the support links
  (CC BY 4.0). Its JavaScript packages are MIT.
- [Leaflet](https://leafletjs.com) (BSD-2-Clause) draws the route map.
- Map tiles and data © [OpenStreetMap](https://www.openstreetmap.org/copyright)
  contributors (ODbL), credited on the map.
- [supabase-js](https://github.com/supabase/supabase-js) (MIT) talks to Supabase for group rooms.

`TrainerData` in `src/ble/types.ts` mirrors GlobeRide's field names and units.
MIT code may be combined into this AGPL project, but code derived from Auuki
cannot be contributed back to GlobeRide under MIT.
