import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { demoRoute } from '@/route/demoRoute';
import { MAX_GPX_BYTES, parseGpx } from '@/route/gpx';
import { type Route, maxGrade } from '@/route/route';
import {
  downloadLastRide,
  finishRide,
  loadRoute,
  pauseRide,
  setDifficulty,
  startRide,
  wouldReplaceUnsavedRide,
} from '@/ride/rideSession';
import type { RideSnapshot } from '@/ride/rideEngine';
import { useLive } from '@/store/live';
import { rideInProgress, useRide } from '@/store/ride';
import { useNow } from '@/hooks/useNow';
import { isStale } from '@/room/peers';
import { useRoom } from '@/store/room';
import { ElevationProfile } from './ElevationProfile';
import { type MapRider, RouteMap } from './RouteMap';

/** Other riders in the room, for the map and profile. Staleness is re-checked every second. */
function useOtherRiders(): MapRider[] {
  const peers = useRoom((s) => s.peers);
  const now = useNow(1000);
  return useMemo(
    () =>
      Object.values(peers).map((p) => ({ id: p.id, name: p.name, distance: p.distance, stale: isStale(p, now) })),
    [peers, now],
  );
}

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const km = (m: number) => (m / 1000).toFixed(2);

export function RidePanel() {
  const route = useRide((s) => s.route);
  const ride = useRide((s) => s.ride);
  const routeError = useRide((s) => s.routeError);
  const inRoom = useRoom((s) => s.status !== 'idle');
  const others = useOtherRiders();

  return (
    <section className="card ride-panel" aria-labelledby="ride-title">
      <div className="control-card__head">
        <h2 id="ride-title">Route ride</h2>
        {ride && <span className={`status status--${statusClass(ride.status)}`}>{STATUS_LABEL[ride.status]}</span>}
      </div>

      {inRoom ? (
        <p className="muted small">You're in a room: everyone rides the room's route. Leave the room to change it.</p>
      ) : (
        <RoutePicker locked={rideInProgress(ride)} hasRoute={route !== null} />
      )}
      {routeError && (
        <p className="device-card__error" role="alert">
          {routeError}
        </p>
      )}

      {route && ride && (
        <>
          <RouteSummary route={route} />
          <RouteMap route={route} distance={ride.distance} riding={ride.status === 'riding'} others={others} />
          <ElevationProfile route={route} distance={ride.distance} others={others} />
          <RideTiles route={route} ride={ride} />
          <DifficultyField />
          <RideControls ride={ride} />
        </>
      )}

      {!rideInProgress(ride) && <LastRide />}
    </section>
  );
}

const STATUS_LABEL: Record<RideSnapshot['status'], string> = {
  ready: 'Ready',
  riding: 'Riding',
  paused: 'Paused',
  finished: 'Finished',
};

const statusClass = (s: RideSnapshot['status']) =>
  s === 'riding' ? 'connected' : s === 'paused' ? 'reconnecting' : 'disconnected';

function RoutePicker({ locked, hasRoute }: { locked: boolean; hasRoute: boolean }) {
  const input = useRef<HTMLInputElement>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // let the same file be picked again
    if (!file) return;
    const { setRouteError } = useRide.getState();
    if (file.size > MAX_GPX_BYTES) {
      setRouteError(`That file is ${(file.size / 1e6).toFixed(0)} MB; the limit is ${MAX_GPX_BYTES / 1e6} MB.`);
      return;
    }
    try {
      loadRoute(parseGpx(await file.text(), file.name.replace(/\.gpx$/i, '')));
    } catch (err) {
      setRouteError(`Couldn't read ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (locked) return null;
  return (
    <div className="ride-picker">
      {!hasRoute && (
        <p className="muted small">
          Load a GPX file (export one from Strava, Komoot, RideWithGPS or Garmin Connect) or try the demo route.
        </p>
      )}
      <div className="button-row">
        <button type="button" className="btn btn--secondary" onClick={() => input.current?.click()}>
          {hasRoute ? 'Load another GPX' : 'Load GPX file'}
        </button>
        <button type="button" className="btn btn--secondary" onClick={() => loadRoute(demoRoute())}>
          Demo route
        </button>
      </div>
      <input ref={input} type="file" accept=".gpx,application/gpx+xml" hidden onChange={(e) => void onFile(e)} />
    </div>
  );
}

function RouteSummary({ route }: { route: Route }) {
  const steepest = useMemo(() => maxGrade(route), [route]);
  return (
    <div className="route-summary">
      <p className="device-card__name">{route.name}</p>
      <p className="muted small">
        {km(route.totalDistance)} km · {Math.round(route.ascent)} m climbing · steepest {steepest.toFixed(1)} %
        {route.flat && ' · no elevation in this file, so it rides flat'}
      </p>
    </div>
  );
}

function Tile({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="tile tile--small">
      <span className="tile__label">{label}</span>
      <span className="tile__value">{value}</span>
      {unit && <span className="tile__unit">{unit}</span>}
    </div>
  );
}

function RideTiles({ route, ride }: { route: Route; ride: RideSnapshot }) {
  const avgPower = ride.movingMs > 0 ? ride.energyJ / (ride.movingMs / 1000) : 0;
  return (
    <div className="tiles ride-tiles" aria-live="off">
      <Tile label="Speed" value={(ride.speed * 3.6).toFixed(1)} unit="km/h" />
      <Tile label="Grade" value={ride.routeGrade.toFixed(1)} unit={`% · trainer ${ride.trainerGrade.toFixed(1)} %`} />
      <Tile label="Distance" value={km(ride.distance)} unit={`of ${km(route.totalDistance)} km`} />
      <Tile label="Time" value={formatTime(ride.movingMs)} />
      <Tile label="Avg power" value={avgPower.toFixed(0)} unit="W" />
      <Tile label="Climbed" value={ride.climbed.toFixed(0)} unit="m" />
    </div>
  );
}

function DifficultyField() {
  const difficulty = useRide((s) => s.difficulty);
  const pct = Math.round(difficulty * 100);
  return (
    <label className="field">
      <span>
        Trainer difficulty: <strong>{pct} %</strong> — the trainer feels {pct} % of the route grade (a 10 % climb
        feels like {(10 * difficulty).toFixed(1)} %). Speed always follows the real grade.
      </span>
      <input
        type="range"
        min={5}
        max={100}
        step={5}
        value={pct}
        onChange={(e) => setDifficulty(Number(e.target.value) / 100)}
      />
    </label>
  );
}

function confirmStart(): void {
  if (
    wouldReplaceUnsavedRide() &&
    !window.confirm('Your last ride has not been downloaded, and starting a new one replaces it. Start anyway?')
  ) {
    return;
  }
  startRide();
}

function LastRide() {
  const last = useRide((s) => s.lastRide);
  const [error, setError] = useState<string | null>(null);
  if (!last || last.samples === 0) return null;

  const when = new Date(last.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const download = () => {
    setError(null);
    try {
      downloadLastRide();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="last-ride">
      <div>
        <p className="small">
          <strong>Last ride:</strong> {last.routeName}, {when}
        </p>
        <p className="muted small">
          {km(last.distance)} km in {formatTime(last.movingMs)}
          {!last.ended && ' · cut short (the page closed mid-ride)'}
          {last.downloaded ? ' · downloaded' : ' · not downloaded yet'}
        </p>
      </div>
      <button type="button" className="btn" onClick={download}>
        Download .FIT
      </button>
      {error && (
        <p className="device-card__error" role="alert">
          {error}
        </p>
      )}
      <p className="muted small last-ride__hint">
        Upload it to Strava (Upload activity → File) or Garmin Connect. It shows as a virtual ride on this route.
      </p>
    </div>
  );
}

function RideControls({ ride }: { ride: RideSnapshot }) {
  const trainer = useLive((s) => s.trainer);
  const connected = trainer.status === 'connected' || trainer.status === 'reconnecting';

  return (
    <div className="ride-controls">
      {!connected && ride.status !== 'finished' && (
        <p className="muted small">Connect the trainer to start: your power moves you along the route.</p>
      )}
      {connected && trainer.control === null && (
        <p className="muted small">
          Read-only connection: the ride works, but the trainer won't follow the grade.
        </p>
      )}
      <div className="button-row">
        {ride.status === 'riding' && (
          <button type="button" className="btn" onClick={pauseRide}>
            Pause
          </button>
        )}
        {(ride.status === 'ready' || ride.status === 'paused') && (
          <button type="button" className="btn" onClick={confirmStart} disabled={!connected}>
            {ride.status === 'paused' ? 'Resume' : 'Start ride'}
          </button>
        )}
        {ride.status === 'finished' && (
          <button type="button" className="btn" onClick={confirmStart} disabled={!connected}>
            Ride again
          </button>
        )}
        {(ride.status === 'riding' || ride.status === 'paused') && (
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => {
              if (window.confirm('End this ride?')) finishRide();
            }}
          >
            End ride
          </button>
        )}
      </div>
      {ride.status === 'paused' && <p className="muted small">Paused: the trainer is set to a flat road.</p>}
      {ride.status === 'finished' && (
        <p className="small">
          Done: {km(ride.distance)} km in {formatTime(ride.movingMs)}. Download it below.
        </p>
      )}
    </div>
  );
}
