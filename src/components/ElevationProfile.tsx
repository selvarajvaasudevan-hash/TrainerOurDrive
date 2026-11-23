import { useMemo } from 'react';
import { type Route, profileSamples } from '@/route/route';

const W = 1000;
const H = 200;
/** Vertical room above and below the line, as a share of the height. */
const PAD = 0.1;

interface Props {
  route: Route;
  /** Rider position along the route, m. */
  distance: number;
  /** Other riders in the room. */
  others?: { id: string; distance: number; stale: boolean }[];
  /** Short strip for the full-screen view. */
  compact?: boolean;
}

/**
 * Elevation along the route, with the ridden part filled in and a marker at
 * the rider. The SVG stretches to the card width; labels are HTML so they
 * don't stretch with it.
 */
export function ElevationProfile({ route, distance, others = [], compact = false }: Props) {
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
        <span className="profile__axis profile__axis--bottom">{Math.round(min)} m</span>
      </div>
      <figcaption className="profile__scale">
        <span>0 km</span>
        <span>{(route.totalDistance / 2000).toFixed(1)} km</span>
        <span>{(route.totalDistance / 1000).toFixed(1)} km</span>
      </figcaption>
    </figure>
  );
}
