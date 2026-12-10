import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { isVoiceMuted, setVoiceMuted, testVoice, voiceSupported } from '@/route/climbAlert';
import { demoRoute } from '@/route/demoRoute';
import { MAX_GPX_BYTES, parseGpx } from '@/route/gpx';
import { type Route, maxGrade } from '@/route/route';
import {
  discardSavedRide,
  downloadLastRide,
  finishRide,
  loadRoute,
  pauseRide,
  resumeSavedRide,
  setDifficulty,
  startRide,
  wouldReplaceUnsavedRide,
} from '@/ride/rideSession';
import { type ResumeOffer, formatAgo, resumeOffer } from '@/ride/resume';
import { useNow } from '@/hooks/useNow';
import { SpinterraLogo } from './SpinterraLogo';
import type { RideSnapshot } from '@/ride/rideEngine';
import { useLive } from '@/store/live';
import { lastRideUnsaved } from '@/record/recording';
import { rideInProgress, saveAutoStart, useRide } from '@/store/ride';
import { useOtherRiders } from '@/hooks/useOtherRiders';
import { openRideView } from '@/ride/rideView';
import { useRoom } from '@/store/room';
import { attachLocalGpx } from '@/room/roomSession';
import { useVideo } from '@/store/video';
import { ElevationProfile } from './ElevationProfile';
import { FinishBanner } from './FinishBanner';
import { RouteMapSwitch } from './RouteMapSwitch';

export function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const km = (m: number) => (m / 1000).toFixed(2);

/**
 * A ride that was in progress when the page was last closed: offered back once its route is
 * loaded, or a pointer to the route when it isn't. Plain props, so it can be rendered as it is.
 */
export function ResumeOfferView({
  offer,
  now,
  onResume,
  onDiscard,
}: {
  offer: ResumeOffer | null;
  now: number;
  onResume(): void;
  onDiscard(): void;
}) {
  if (!offer) return null;
  const where = `${km(offer.distanceM)} km`;
  const ago = formatAgo(now - offer.savedAt);
  if (offer.kind === 'hint') {
    return (
      <div className="resume-offer" role="status">
        <p className="small">
          A ride on <strong>{offer.routeName}</strong> ({where}, {ago}) was in progress when this page last closed. Load
          that route to resume it.
        </p>
        <div className="button-row">
          <button type="button" className="btn btn--secondary" onClick={onDiscard}>
            Discard
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="resume-offer resume-offer--ready" role="status">
      <p>
        <strong>Your ride was cut short.</strong> You were {where} into {offer.routeName}, {ago}.
      </p>
      <div className="button-row">
        <button type="button" className="btn" onClick={onResume}>
          Resume ride at {where}
        </button>
        <button type="button" className="btn btn--secondary" onClick={onDiscard}>
          Discard
        </button>
      </div>
      <p className="muted small">
        It starts paused: connect the trainer, then press Resume or pedal. The recording carries on, and the time away
        isn't counted.
      </p>
    </div>
  );
}

function ResumeOfferPanel() {
  const resumable = useRide((s) => s.resumable);
  const route = useRide((s) => s.route);
  const status = useRide((s) => s.ride?.status ?? null);
  const inRoom = useRoom((s) => s.status !== 'idle');
  const now = useNow(30_000);
  return (
    <ResumeOfferView
      offer={resumeOffer(resumable, route, status, inRoom)}
      now={now}
      onResume={() => void resumeSavedRide()}
      onDiscard={() => {
        if (window.confirm('Discard this ride? What was recorded stays under Last ride, to download.')) discardSavedRide();
      }}
    />
  );
}

export function RidePanel() {
  const route = useRide((s) => s.route);
  const ride = useRide((s) => s.ride);
  const routeError = useRide((s) => s.routeError);
  const inRoom = useRoom((s) => s.status !== 'idle');
  const others = useOtherRiders();
  // One Leaflet map at a time: the full-screen view has its own.
  const viewOpen = useRide((s) => s.viewOpen);

  return (
    <section className="card ride-panel" aria-labelledby="ride-title">
      <div className="control-card__head">
        <h2 id="ride-title">Route ride</h2>
        {ride && <span className={`status status--${statusClass(ride.status)}`}>{STATUS_LABEL[ride.status]}</span>}
      </div>

      <ResumeOfferPanel />

      {inRoom ? (
        <RoomGpx locked={rideInProgress(ride)} />
      ) : (
        <RoutePicker locked={rideInProgress(ride)} hasRoute={route !== null} />
      )}
      {routeError && (
        <p className="device-card__error" role="alert">
          {routeError}
        </p>
      )}

      {!viewOpen && <FinishBanner />}

      {route && ride && (
        <>
          <RouteSummary route={route} />
          {!viewOpen && (
            <RouteMapSwitch route={route} distance={ride.distance} riding={ride.status === 'riding'} others={others} />
          )}
          <ElevationProfile route={route} distance={ride.distance} others={others} mySpeed={ride.speed} />
          <RideTiles route={route} ride={ride} />
          <DifficultyField />
          <AutoStartField />
          <VoiceField />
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

/**
 * In a room everyone rides the room's route. A rider can still load their own copy of its GPX:
 * its video timing and markers are put on the room's route (nothing is sent to the room).
 */
function RoomGpx({ locked }: { locked: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_GPX_BYTES) {
      setResult({ ok: false, message: `That file is ${(file.size / 1e6).toFixed(0)} MB; the limit is ${MAX_GPX_BYTES / 1e6} MB.` });
      return;
    }
    try {
      setResult(attachLocalGpx(parseGpx(await file.text(), file.name.replace(/\.gpx$/i, ''))));
    } catch (err) {
      setResult({ ok: false, message: `Couldn't read ${file.name}: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  return (
    <div className="ride-picker">
      <p className="muted small">
        You're in a room: everyone rides the room's route. Leave the room to change it. Riding with video? Load your
        own copy of the room's GPX to add its video timing.
      </p>
      <div className="button-row">
        <button type="button" className="btn btn--secondary" disabled={locked} onClick={() => input.current?.click()}>
          Load your copy of the GPX
        </button>
      </div>
      {result && (
        <p className={result.ok ? 'small' : 'device-card__error'} role="status">
          {result.message}
        </p>
      )}
      <input ref={input} type="file" accept=".gpx,application/gpx+xml" hidden onChange={(e) => void onFile(e)} />
    </div>
  );
}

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
      const loaded = parseGpx(await file.text(), file.name.replace(/\.gpx$/i, ''));
      // Remembered unthinned, so a room joined later can put its video timing back on.
      useVideo.getState().setLocal(loaded);
      loadRoute(loaded);
    } catch (err) {
      setRouteError(`Couldn't read ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (locked) return null;
  return (
    <div className="ride-picker">
      {!hasRoute && (
        <div className="ride-picker__brand">
          <SpinterraLogo variant="full" size={48} />
          <p className="muted">Ride real roads indoors, with friends.</p>
        </div>
      )}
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

export function confirmStart(): void {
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

export function AutoStartField() {
  const autoStart = useRide((s) => s.autoStart);
  return (
    <label className="auto-start">
      <input
        type="checkbox"
        checked={autoStart}
        onChange={(e) => {
          useRide.getState().setAutoStart(e.target.checked);
          saveAutoStart(e.target.checked);
        }}
      />
      <span>
        Start and pause by pedalling
        <span className="muted small"> — start by pedalling, pause when you stop, resume when you pedal again.</span>
      </span>
    </label>
  );
}

/** Switch for the spoken climb warnings, plus a button to hear what they sound like. */
function VoiceField() {
  const [on, setOn] = useState(() => !isVoiceMuted());
  const supported = voiceSupported();
  return (
    <div className="voice-field">
      <label className="auto-start">
        <input
          type="checkbox"
          checked={on && supported}
          disabled={!supported}
          onChange={(e) => {
            setVoiceMuted(!e.target.checked);
            setOn(e.target.checked);
          }}
        />
        <span>
          Spoken climb warnings
          <span className="muted small">
            {' '}
            — a beep and "Climb ahead, N percent" a few seconds before a climb. N is what the trainer will feel.
          </span>
        </span>
      </label>
      <div className="button-row">
        <button type="button" className="btn btn--secondary" onClick={testVoice} disabled={!on || !supported}>
          Test voice
        </button>
      </div>
      {!supported && <p className="muted small">This browser can't speak aloud, so there are no spoken warnings.</p>}
    </div>
  );
}

export interface AutoHintContext {
  connected: boolean;
  autoStart: boolean;
  autoPaused: boolean;
  inRoom: boolean;
  isHost: boolean;
  unsaved: boolean;
}

/** What pedalling will do right now, or why it won't. */
export function autoHint(status: RideSnapshot['status'], opts: AutoHintContext): string | null {
  if (!opts.autoStart || !opts.connected) return null;
  if (status === 'paused') {
    return opts.autoPaused
      ? 'Paused because you stopped pedalling. Pedal to carry on.'
      : 'Paused. Press Resume, or stop for a moment and pedal to resume.';
  }
  if (status !== 'ready') return null;
  if (opts.unsaved) {
    return 'Auto-start is waiting: your last ride is only in this browser. Download it or save it to your account, or press Start ride.';
  }
  if (!opts.inRoom) return 'Start pedalling and the ride starts by itself.';
  return opts.isHost
    ? "Start pedalling to begin the group countdown. If others are already riding, you'll join them instead."
    : "Waiting for the host's countdown. If the group has already gone, start pedalling to join.";
}

function RideControls({ ride }: { ride: RideSnapshot }) {
  const trainer = useLive((s) => s.trainer);
  const connected = trainer.status === 'connected' || trainer.status === 'reconnecting';
  const autoStart = useRide((s) => s.autoStart);
  const autoPaused = useRide((s) => s.autoPaused);
  const unsaved = useRide((s) => lastRideUnsaved(s.lastRide));
  const resumedAtM = useRide((s) => s.resumedAtM);
  const inRoom = useRoom((s) => s.status === 'joined');
  const isHost = useRoom((s) => s.isHost);
  const hint = autoHint(ride.status, { connected, autoStart, autoPaused, inRoom, isHost, unsaved });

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
      {ride.status === 'paused' && resumedAtM !== null && (
        <p className="small" role="status">
          Resumed at {km(resumedAtM)} km after a reload.{connected ? '' : ' Connect the trainer to carry on.'}
        </p>
      )}
      {hint && <p className="small" role="status">{hint}</p>}
      <div className="button-row">
        {ride.status === 'riding' && (
          <button type="button" className="btn" onClick={() => pauseRide()}>
            Pause
          </button>
        )}
        {ride.status !== 'finished' && (
          <button type="button" className="btn btn--secondary" onClick={openRideView}>
            ⤢ Full screen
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
