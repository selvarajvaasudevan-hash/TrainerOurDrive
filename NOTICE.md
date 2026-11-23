# Notices

TrainerOurDrive is licensed under the GNU Affero General Public License v3.0
(see `LICENSE`). If you host a modified version, you must offer its source code
to everyone who uses it (AGPL-3.0 section 13). The app footer links to the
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

### GlobeRide — MIT (planned)
https://github.com/masonwyatt23/globeride

Not included yet. `TrainerData` in `src/ble/types.ts` mirrors GlobeRide's field
names and units so GlobeRide code can be integrated later. When GlobeRide code
is copied in, keep its MIT copyright notice with it. MIT code may be combined
into this AGPL project, but code derived from Auuki cannot be contributed back
to GlobeRide under MIT.
