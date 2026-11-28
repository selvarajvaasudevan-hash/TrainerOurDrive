import { useMemo } from 'react';
import { type Route, profileSamples } from '@/route/route';
import { type RouteWithWaypoints, landmarks, markers, stripDistanceSuffix } from '@/route/routeWaypoints';
import { describeGap } from '@/room/peers';
import { riderColor } from './riderColors';

const W = 1000;
const H = 200;
/** Vertical room above and below the line, as a share of the height. */
const PAD = 0.1;

interface Props {
  route: Route;
  /** Rider position along the route, m. */
  distance: number;
  /** Other riders in the room. */
  others?: { id: string; name?: string; distance: number; stale: boolean }[];
  /** My speed, m/s, for the gap labels' seconds. */
  mySpeed?: number;
  /** Short strip for the full-screen view. */
  compact?: boolean;
}

/**
 * Elevation along the route, with the ridden part filled in and a marker at
 * the rider. The SVG stretches to the card width; labels are HTML so they
 * don't stretch with it.
 */
export function ElevationProfile({ route, distance, others = [], mySpeed = 0, compact = false }: Props) {
  const { line, area, min, max } = useMemo(() => {
    const samples = profileSamples(route, 400);
    let lo = route.minElevation;
    let hi = route.maxElevation;
    // Keep gentle routes from looking like the Alps: show at least 50 m of height.
    if (hi - lo < 50) {
      const mid = (hi + lo) / 2;
      lo = mid - 25;
      hi = mid + 25;
    }
    const x = (d: number) => (d / route.totalDistance) * W;
    const y = (e: number) => H * (1 - PAD) - ((e - lo) / (hi - lo)) * H * (1 - 2 * PAD);
    const pts = samples.map(([d, e]) => `${x(d).toFixed(1)},${y(e).toFixed(1)}`);
    return {
      line: `M${pts.join('L')}`,
      area: `M0,${H}L${pts.join('L')}L${W},${H}Z`,
      min: lo,
      max: hi,
    };
  }, [route]);

  // Distance markers from the GPX ("1 km", "Finish (11.72 km)") as ticks along the bottom.
  const ticks = useMemo(
    () =>
      markers((route as RouteWithWaypoints).waypoints).map((m) => ({
        x: Math.min(1, Math.max(0, m.distance / route.totalDistance)),
        label: stripDistanceSuffix(m.name) || m.name,
      })),
    [route],
  );

  // Place names from the GPX ("Weiler") just above the km labels.
  const places = useMemo(
    () =>
      landmarks((route as RouteWithWaypoints).waypoints).map((w) => ({
        x: Math.min(1, Math.max(0, w.distance / route.totalDistance)),
        name: w.name,
      })),
    [route],
  );

  const done = Math.min(1, Math.max(0, distance / route.totalDistance));
  const clipId = 'profile-done';

  return (
    <figure className={compact ? 'profile profile--compact' : 'profile'} aria-label={`Elevation profile, ${(done * 100).toFixed(0)} % ridden`}>
      <div className="profile__plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="presentation">
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="0" width={done * W} height={H} />
            </clipPath>
          </defs>
          <path d={area} className="profile__area" />
          <path d={area} className="profile__area profile__area--done" clipPath={`url(#${clipId})`} />
          <path d={line} className="profile__line" vectorEffect="non-scaling-stroke" />
          {ticks.map((t, i) => (
            <line
              key={i}
              x1={t.x * W}
              x2={t.x * W}
              y1={H * 0.86}
              y2={H}
              className="profile__tick"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {others.map((o) => {
            const x = Math.min(1, Math.max(0, o.distance / route.totalDistance)) * W;
            return (
              <line
                key={o.id}
                x1={x}
                x2={x}
                y1="0"
                y2={H}
                className={o.stale ? 'profile__peer profile__peer--stale' : 'profile__peer'}
                // One colour per rider, the same as in the street view.
                style={{ stroke: riderColor(o.id, o.stale) }}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          <line
            x1={done * W}
            x2={done * W}
            y1="0"
            y2={H}
            className="profile__marker"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="profile__axis profile__axis--top">{Math.round(max)} m</span>
        {/* Each rider's name and gap to me, in their colour, stacked in two rows so close riders don't overlap. */}
        {[...others]
          .sort((a, b) => a.distance - b.distance)
          .map((o, i) => {
            const x = Math.min(1, Math.max(0, o.distance / route.totalDistance));
            return (
              <span
                key={o.id}
                className="profile__pointer-label"
                style={{
                  left: `${x * 100}%`,
                  top: `${2 + (i % 2) * 14}px`,
                  color: riderColor(o.id, o.stale),
                  transform: x < 0.08 ? 'none' : x > 0.92 ? 'translateX(-100%)' : 'translateX(-50%)',
                }}
              >
                {o.name ?? 'Rider'} {describeGap(o.distance, distance, mySpeed)}
              </span>
            );
          })}
        <span className="profile__axis profile__axis--bottom">{Math.round(min)} m</span>
        {places.map((p, i) => (
          <span
            key={`p${i}`}
            className="profile__place"
            style={{ left: `${p.x * 100}%`, transform: p.x < 0.05 ? 'none' : p.x > 0.95 ? 'translateX(-100%)' : 'translateX(-50%)' }}
          >
            {p.name}
          </span>
        ))}
        {ticks.map((t, i) =>
          // Right at the start the label would cover the elevation axis label: the tick says enough.
          t.x < 0.04 ? null : (
            <span
              key={i}
              className="profile__tick-label"
              // The last label sits inside the strip rather than half off it.
              style={{ left: `${t.x * 100}%`, transform: t.x > 0.97 ? 'translateX(-100%)' : 'translateX(-50%)' }}
            >
              {t.label}
            </span>
          ),
        )}
      </div>
      <figcaption className="profile__scale">
        <span>0 km</span>
        <span>{(route.totalDistance / 2000).toFixed(1)} km</span>
        <span>{(route.totalDistance / 1000).toFixed(1)} km</span>
      </figcaption>
    </figure>
  );
}
