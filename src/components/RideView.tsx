import { useEffect } from 'react';
import { STALE_AFTER_MS } from '@/config';
import { useNow } from '@/hooks/useNow';
import { useOtherRiders } from '@/hooks/useOtherRiders';
import { describeGap, isStale } from '@/room/peers';
import { finishRide, pauseRide } from '@/ride/rideSession';
import { closeRideView } from '@/ride/rideView';
import type { RideSnapshot } from '@/ride/rideEngine';
import type { Route } from '@/route/route';
import { type Reading, useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { useRoom } from '@/store/room';
import { ElevationProfile } from './ElevationProfile';
import { FinishBanner } from './FinishBanner';
import { confirmStart, formatTime } from './RidePanel';
import { RouteMapSwitch } from './RouteMapSwitch';

/** Zoom level the map moves to when it starts following you (street level). */
const FOLLOW_ZOOM = 15;

const fresh = (r: Reading | null, now: number): number | null => (r && now - r.at <= STALE_AFTER_MS ? r.value : null);

/**
 * Full-screen ride view: the map fills the screen, with your numbers along
 * the top, the room's riders on the right and the elevation strip and ride
 * controls along the bottom. Opens when a ride starts; Esc or Exit closes it.
 */
export function RideView() {
  const open = useRide((s) => s.viewOpen);
  const route = useRide((s) => s.route);
  const ride = useRide((s) => s.ride);
  const others = useOtherRiders();

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('ride-view-open');
    // In browser full screen the browser handles Esc itself (see rideView.ts).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRideView();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('ride-view-open');
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!open || !route || !ride) return null;
  return <RideViewLayout route={route} ride={ride} others={others} />;
}

interface LayoutProps {
  route: Route;
  ride: RideSnapshot;
  others: ReturnType<typeof useOtherRiders>;
}

export function RideViewLayout({ route, ride, others }: LayoutProps) {
  return (
    <div className="ride-view" role="dialog" aria-modal="true" aria-label="Ride view">
      <RouteMapSwitch
        route={route}
        distance={ride.distance}
        riding={ride.status === 'riding'}
        others={others}
        full
        followZoom={FOLLOW_ZOOM}
      />

      <StatsBar route={route} ride={ride} />

      <button type="button" className="btn btn--secondary ride-view__exit" onClick={closeRideView}>
        ✕ Exit <span className="muted">(Esc)</span>
      </button>

      <RidersPanel ride={ride} />
      <Countdown />
      <FinishBanner floating />

      <div className="ride-view__bottom glass">
        <ElevationProfile route={route} distance={ride.distance} others={others} mySpeed={ride.speed} compact />
        <Controls ride={ride} route={route} />
      </div>
    </div>
  );
}

function Stat({ label, value, unit, big = false }: { label: string; value: string; unit: string; big?: boolean }) {
  return (
    <div className={big ? 'rv-stat rv-stat--big' : 'rv-stat'}>
      <span className="rv-stat__value">{value}</span>
      <span className="rv-stat__label">
        {unit} · {label}
      </span>
    </div>
  );
}

function StatsBar({ route, ride }: { route: Route; ride: RideSnapshot }) {
  const now = useNow(500);
  const power = useLive((s) => s.power);
  const power3s = useLive((s) => s.power3s);
  const cadence = useLive((s) => s.cadence);
  const heartRate = useLive((s) => s.heartRate);
  const show = (v: number | null, digits = 0) => (v === null ? '--' : v.toFixed(digits));
  const p3 = fresh(power3s, now);

  return (
    <div className="ride-view__stats" aria-live="off">
      <Stat label={p3 === null ? 'power' : `3s ${p3}`} value={show(fresh(power, now))} unit="W" big />
      <Stat label="cadence" value={show(fresh(cadence, now))} unit="rpm" />
      <Stat label="speed" value={(ride.speed * 3.6).toFixed(1)} unit="km/h" />
      <Stat label={`trainer ${ride.trainerGrade.toFixed(1)} %`} value={ride.routeGrade.toFixed(1)} unit="%" />
      <Stat label="heart rate" value={show(fresh(heartRate, now))} unit="bpm" />
      <Stat label="time" value={formatTime(ride.movingMs)} unit="" />
      <Stat
        label={`of ${(route.totalDistance / 1000).toFixed(1)}`}
        value={(ride.distance / 1000).toFixed(2)}
        unit="km"
      />
    </div>
  );
}

function RidersPanel({ ride }: { ride: RideSnapshot }) {
  const joined = useRoom((s) => s.status === 'joined');
  const together = useRoom((s) => s.together);
  const members = useRoom((s) => s.members);
  const peers = useRoom((s) => s.peers);
  const myId = useRoom((s) => s.myId);
  const name = useRoom((s) => s.name);
  const now = useNow(1000);
  if (!joined) return null;

  // Everyone by distance, leader first, me included.
  const rows = [
    { id: myId, name: name.trim() || 'You', distance: ride.distance, me: true, stale: false, wkg: null as number | null },
    ...members
      .filter((m) => m.id !== myId)
      .map((m) => {
        const p = peers[m.id];
        return {
          id: m.id,
          name: m.name,
          distance: p?.distance ?? -1,
          me: false,
          stale: p ? isStale(p, now) : true,
          wkg: p ? p.wkg : null,
        };
      }),
  ].sort((a, b) => b.distance - a.distance);

  return (
    <aside className="ride-view__riders glass" aria-label="Riders">
      <h3>Riders</h3>
      {together && (
        <p className="rv-together small">
          Keep together on
          {Math.abs(ride.assist) >= 0.05 &&
            ` · ${ride.assist > 0 ? 'boost +' : 'slowed '}${Math.abs(ride.assist * 3.6).toFixed(1)} km/h`}
        </p>
      )}
      <ol>
        {rows.map((r) => (
          <li key={r.id} className={r.me ? 'rv-rider rv-rider--me' : r.stale ? 'rv-rider rv-rider--stale' : 'rv-rider'}>
            <span className="rv-rider__name">{r.me ? `${r.name} (you)` : r.name}</span>
            <span className="rv-rider__gap">
              {r.me ? '—' : r.distance < 0 ? 'joining…' : describeGap(r.distance, ride.distance, ride.speed)}
            </span>
            <span className="rv-rider__wkg">{r.wkg === null ? '' : `${r.wkg.toFixed(1)} W/kg`}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function Countdown() {
  const endsAt = useRoom((s) => s.countdownEndsAt);
  const now = useNow(250);
  if (endsAt === null) return null;
  return (
    <div className="ride-view__countdown" aria-live="assertive">
      {Math.max(0, Math.ceil((endsAt - now) / 1000))}
    </div>
  );
}

function Controls({ ride, route }: { ride: RideSnapshot; route: Route }) {
  const difficulty = useRide((s) => s.difficulty);
  const autoPaused = useRide((s) => s.autoPaused);
  const trainer = useLive((s) => s.trainer.status);
  const connected = trainer === 'connected' || trainer === 'reconnecting';
  return (
    <div className="ride-view__controls">
      {ride.status === 'riding' && (
        <button type="button" className="btn" onClick={() => pauseRide()}>
          Pause
        </button>
      )}
      {(ride.status === 'paused' || ride.status === 'ready') && (
        <button type="button" className="btn" onClick={confirmStart} disabled={!connected}>
          {ride.status === 'paused' ? 'Resume' : 'Start ride'}
        </button>
      )}
      {!connected && <span className="small">Connect the trainer (Exit, then Connect) to ride.</span>}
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
      <span className="muted small ride-view__meta">
        {route.name} · difficulty {Math.round(difficulty * 100)} %
        {ride.status === 'paused' ? (autoPaused ? ' · paused: you stopped pedalling' : ' · paused, trainer flat') : ''}
      </span>
    </div>
  );
}
