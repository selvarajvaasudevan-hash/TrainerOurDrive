import { useEffect, useState } from 'react';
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
import { mapTilerKey } from '@/config';
import { ElevationProfile } from './ElevationProfile';
import { FinishBanner } from './FinishBanner';
import { DEBUG, FpsMeter } from './overlay/FpsMeter';
import { GradientPanel } from './overlay/GradientPanel';
import { OverlayPanel } from './overlay/OverlayPanel';
import { useOverlay } from './overlay/overlayState';
import { SatelliteMap } from './overlay/SatelliteMap';
import { confirmStart, formatTime } from './RidePanel';
import { type Mode, RouteMapSwitch } from './RouteMapSwitch';
import { StreetSettingsButton } from './StreetLookControls';
import { SpinterraLogo } from './SpinterraLogo';

/** Zoom level the map moves to when it starts following you (street level). */
const FOLLOW_ZOOM = 15;

const fresh = (r: Reading | null, now: number): number | null => (r && now - r.at <= STALE_AFTER_MS ? r.value : null);

/** The ride view's keys. Esc closes the street view's settings first, and only leaves the ride when they are shut. */
export function onRideKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): void {
  const overlay = useOverlay.getState();
  if (e.key === 'Escape') {
    if (overlay.lookOpen) overlay.setLookOpen(false);
    else closeRideView();
  }
  // O: overlay on/off (e.g. to compare the frame rate with and without it).
  if ((e.key === 'o' || e.key === 'O') && !e.ctrlKey && !e.metaKey && !e.altKey) overlay.toggleHidden();
}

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
    window.addEventListener('keydown', onRideKey);
    return () => {
      document.body.classList.remove('ride-view-open');
      window.removeEventListener('keydown', onRideKey);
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

/**
 * The ride screen, the same over every view (Video, Street, 3D map, Flat): ride numbers and the
 * gradient ahead top left, a satellite map and the room's riders top right, the route profile
 * along the bottom. Every panel folds away; the whole overlay switches off with O.
 */
export function RideViewLayout({ route, ride, others }: LayoutProps) {
  const [view, setView] = useState<Mode | null>(null);
  const hidden = useOverlay((s) => s.hidden);
  const profileCollapsed = useOverlay((s) => s.collapsed.profile === true);
  const satelliteFailed = useOverlay((s) => s.satelliteFailed);
  const inRoom = useRoom((s) => s.status === 'joined');
  const showSatellite = mapTilerKey() !== null && !satelliteFailed;
  const showProfile = !hidden && !profileCollapsed;

  const className = ['ride-view', hidden ? 'rv--overlay-off' : '', showProfile ? '' : 'rv--profile-collapsed']
    .filter(Boolean)
    .join(' ');

  return (
    <div className={className} role="dialog" aria-modal="true" aria-label="Ride view">
      <RouteMapSwitch
        route={route}
        distance={ride.distance}
        riding={ride.status === 'riding'}
        others={others}
        full
        followZoom={FOLLOW_ZOOM}
        onView={setView}
      />

      {!hidden && (
        <div className="rv-left">
          <OverlayPanel id="stats" title="Ride">
            <StatsPanel route={route} ride={ride} />
          </OverlayPanel>
          <OverlayPanel id="gradient" title="Gradient">
            <GradientPanel route={route} distance={ride.distance} grade={ride.routeGrade} trainerGrade={ride.trainerGrade} />
          </OverlayPanel>
        </div>
      )}

      <RideActions view={view} hidden={hidden} />

      {!hidden && (showSatellite || inRoom) && (
        <div className="rv-right">
          {showSatellite && (
            <OverlayPanel id="map" title="Satellite">
              <SatelliteMap route={route} distance={ride.distance} others={others} />
            </OverlayPanel>
          )}
          {inRoom && (
            // On narrow screens this folds away: the profile's rider pointers carry the same names and gaps.
            <OverlayPanel id="riders" title="Riders" className="rv-riders">
              <RidersList ride={ride} />
            </OverlayPanel>
          )}
        </div>
      )}

      <Countdown />
      <FinishBanner floating />
      {DEBUG && <FpsMeter overlayOn={!hidden} />}

      <div className="ride-view__bottom glass">
        {!hidden && (
          <div className="rv-profile">
            <button
              type="button"
              className="rv-panel__head rv-profile__head"
              aria-expanded={!profileCollapsed}
              onClick={() => useOverlay.getState().toggle('profile')}
            >
              <span>Route profile</span>
              <span aria-hidden="true">{profileCollapsed ? '▸' : '▾'}</span>
            </button>
            {!profileCollapsed && (
              <ElevationProfile route={route} distance={ride.distance} others={others} mySpeed={ride.speed} compact />
            )}
          </div>
        )}
        <Controls ride={ride} route={route} />
      </div>
    </div>
  );
}

/** Top right: the street view's settings (in that view only), the overlay switch and the way out. */
export function RideActions({ view, hidden }: { view: Mode | null; hidden: boolean }) {
  const toggleHidden = useOverlay((s) => s.toggleHidden);
  return (
    <div className="rv-actions">
      <SpinterraLogo size={28} />
      {view === 'street' && !hidden && <StreetSettingsButton />}
      <button type="button" className="btn btn--secondary" onClick={toggleHidden} title="Show or hide the overlay (O)">
        {hidden ? 'Show overlay' : 'Hide overlay'}
      </button>
      <button type="button" className="btn btn--secondary" onClick={closeRideView}>
        ✕ Exit <span className="muted">(Esc)</span>
      </button>
    </div>
  );
}

function Stat({ label, value, unit, big = false }: { label: string; value: string; unit: string; big?: boolean }) {
  return (
    <div className={big ? 'rv-stat rv-stat--big' : 'rv-stat'}>
      <span className="rv-stat__value">
        {value}
        {unit && <small> {unit}</small>}
      </span>
      <span className="rv-stat__label">{label}</span>
    </div>
  );
}

/** The ride's numbers, grouped: power on top, then speed, cadence, heart rate, time and distance. */
function StatsPanel({ route, ride }: { route: Route; ride: RideSnapshot }) {
  const now = useNow(500);
  const power = useLive((s) => s.power);
  const power3s = useLive((s) => s.power3s);
  const cadence = useLive((s) => s.cadence);
  const heartRate = useLive((s) => s.heartRate);
  const show = (v: number | null, digits = 0) => (v === null ? '--' : v.toFixed(digits));
  const p3 = fresh(power3s, now);

  return (
    <div className="rv-stats" aria-live="off">
      <Stat label={p3 === null ? 'power' : `power · 3s ${p3} W`} value={show(fresh(power, now))} unit="W" big />
      <Stat label="speed" value={(ride.speed * 3.6).toFixed(1)} unit="km/h" />
      <Stat label="cadence" value={show(fresh(cadence, now))} unit="rpm" />
      <Stat label="heart rate" value={show(fresh(heartRate, now))} unit="bpm" />
      <Stat label="time" value={formatTime(ride.movingMs)} unit="" />
      <Stat label={`of ${(route.totalDistance / 1000).toFixed(1)} km`} value={(ride.distance / 1000).toFixed(2)} unit="km" />
    </div>
  );
}

/** Everyone in the room, leader first, with the gap to me. */
function RidersList({ ride }: { ride: RideSnapshot }) {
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
    <div className="rv-riders__list" aria-label="Riders">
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
    </div>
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
