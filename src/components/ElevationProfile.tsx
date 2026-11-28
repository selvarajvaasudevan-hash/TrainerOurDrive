import { useEffect, useMemo, useRef, useState } from 'react';
import { type Route, profileSamples } from '@/route/route';
import { type RouteWithWaypoints, landmarks, markers, stripDistanceSuffix } from '@/route/routeWaypoints';
import { describeGap } from '@/room/peers';
import { type LabelIn, layoutLabels, textWidth } from './labelLayout';
import { riderColor } from './riderColors';

const W = 1000;
const H = 200;
/** Vertical room above and below the line, as a share of the height. */
const PAD = 0.1;

/** Fonts of the HTML labels, as in styles.css (rem → 16 px), for measuring them. */
const FONT = {
  axis: '12px system-ui',
  tick: '10.4px system-ui',
  place: '10.6px system-ui',
  pointer: '600 10.9px system-ui',
};
/** The axis labels sit 8 px in from the left; keep this much clear after them. */
const AXIS_LEFT = 8;
const AXIS_PAD = 6;
/** Extra width the CSS adds: the place flag ("⚑ ") and the pointer labels' padding. */
const PLACE_EXTRA = 14;
const POINTER_EXTRA = 8;
/** Width used before the strip has been measured (and in server rendering). */
const DEFAULT_WIDTH = 1000;

/** The strip's width in px, kept up to date as it resizes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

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

  // ---- labels: kept clear of the axis labels, of each other and of both edges ----
  const [plotRef, px] = useWidth();
  const topAxis = `${Math.round(max)} m`;
  const bottomAxis = `${Math.round(min)} m`;
  const topAxisEnd = AXIS_LEFT + textWidth(topAxis, FONT.axis) + AXIS_PAD;
  const bottomAxisEnd = AXIS_LEFT + textWidth(bottomAxis, FONT.axis) + AXIS_PAD;

  // km labels: one row along the bottom, clear of the bottom axis label.
  const tickLabels = useMemo(() => {
    const items: LabelIn[] = ticks.map((t, i) => ({ key: `t${i}`, x: t.x * px, width: textWidth(t.label, FONT.tick) }));
    const at = new Map(layoutLabels(items, { width: px, rows: 1, reserved: () => [[0, bottomAxisEnd]] }).map((p) => [p.key, p]));
    return ticks.flatMap((t, i) => {
      const p = at.get(`t${i}`);
      return p ? [{ key: `t${i}`, left: p.left, label: t.label }] : [];
    });
  }, [ticks, px, bottomAxisEnd]);

  // Place names: two rows above the km labels; the lower one is level with the bottom axis label.
  const placeLabels = useMemo(() => {
    const items: LabelIn[] = places.map((p, i) => ({ key: `p${i}`, x: p.x * px, width: textWidth(p.name, FONT.place) + PLACE_EXTRA }));
    const at = new Map(
      layoutLabels(items, { width: px, rows: 2, reserved: (row) => (row === 0 ? [[0, bottomAxisEnd]] : []) }).map((p) => [p.key, p]),
    );
    return places.flatMap((p, i) => {
      const l = at.get(`p${i}`);
      return l ? [{ key: `p${i}`, left: l.left, row: l.row, name: p.name }] : [];
    });
  }, [places, px, bottomAxisEnd]);

  // Riders' names and gaps: two rows along the top, clear of the top axis label.
  const pointerLabels = useMemo(() => {
    const texts = others.map((o) => ({ o, text: `${o.name ?? 'Rider'} ${describeGap(o.distance, distance, mySpeed)}` }));
    const items: LabelIn[] = texts.map(({ o, text }) => ({
      key: o.id,
      x: Math.min(1, Math.max(0, o.distance / route.totalDistance)) * px,
      width: textWidth(text, FONT.pointer) + POINTER_EXTRA,
    }));
    // A rider's name matters more than a sign: allow a wider slide before leaving it out.
    const at = new Map(
      layoutLabels(items, { width: px, rows: 2, maxShift: 80, reserved: () => [[0, topAxisEnd]] }).map((p) => [p.key, p]),
    );
    return texts.flatMap(({ o, text }) => {
      const l = at.get(o.id);
      return l ? [{ key: o.id, left: l.left, row: l.row, text, color: riderColor(o.id, o.stale) }] : [];
    });
  }, [others, distance, mySpeed, route.totalDistance, px, topAxisEnd]);

  return (
    <figure className={compact ? 'profile profile--compact' : 'profile'} aria-label={`Elevation profile, ${(done * 100).toFixed(0)} % ridden`}>
      <div className="profile__plot" ref={plotRef}>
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
        <span className="profile__axis profile__axis--top">{topAxis}</span>
        {/* Each rider's name and gap to me, in their colour. */}
        {pointerLabels.map((l) => (
          <span key={l.key} className="profile__pointer-label" style={{ left: l.left, top: 2 + l.row * 14, color: l.color }}>
            {l.text}
          </span>
        ))}
        <span className="profile__axis profile__axis--bottom">{bottomAxis}</span>
        {placeLabels.map((l) => (
          <span key={l.key} className="profile__place" style={{ left: l.left, bottom: 14 + l.row * 12 }}>
            {l.name}
          </span>
        ))}
        {tickLabels.map((l) => (
          <span key={l.key} className="profile__tick-label" style={{ left: l.left }}>
            {l.label}
          </span>
        ))}
      </div>
      <figcaption className="profile__scale">
        <span>0 km</span>
        <span>{(route.totalDistance / 2000).toFixed(1)} km</span>
        <span>{(route.totalDistance / 1000).toFixed(1)} km</span>
      </figcaption>
    </figure>
  );
}
