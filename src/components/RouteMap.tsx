import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { type Route, pointAt } from '@/route/route';

export interface MapRider {
  id: string;
  name: string;
  distance: number;
  stale: boolean;
  /** W, where known: at 0 they are coasting. */
  power?: number;
}

interface Props {
  route: Route;
  /** My distance along the route, m. */
  distance: number;
  /** Follow my position while riding. */
  riding: boolean;
  others: MapRider[];
  /** Fill the parent instead of the fixed card height. */
  full?: boolean;
  /** Zoom in to at least this level when following me. */
  followZoom?: number;
}

type L = typeof Leaflet;

/** A tooltip body built from text nodes: rider names come from the network and must never be parsed as HTML. */
function label(text: string): HTMLElement {
  const el = document.createElement('span');
  el.textContent = text;
  return el;
}

/**
 * Street map (OpenStreetMap tiles via Leaflet) with the route, me and the
 * other riders in the room. Leaflet is loaded on first render because it
 * needs a browser `window` and isn't needed until a route is shown.
 */
export function RouteMap({ route, distance, riding, others, full = false, followZoom }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const lib = useRef<L | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const routeLayer = useRef<Leaflet.LayerGroup | null>(null);
  const me = useRef<Leaflet.CircleMarker | null>(null);
  const markers = useRef(new Map<string, Leaflet.CircleMarker>());
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState(true);
  const [failed, setFailed] = useState(false);
  /** Whether followZoom has been applied since following last began. */
  const zoomedForFollow = useRef(false);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    void import('leaflet')
      .then((mod) => {
        const leaflet = (mod.default ?? mod) as L;
        if (cancelled || !el.current) return;
        lib.current = leaflet;
        const m = leaflet.map(el.current, { zoomControl: false, attributionControl: true });
        // Top-left is where the full-screen view puts its numbers.
        leaflet.control.zoom({ position: full ? 'bottomright' : 'topleft' }).addTo(m);
        // Leaflet doesn't notice its box changing size (e.g. entering full screen).
        const resize = new ResizeObserver(() => m.invalidateSize());
        resize.observe(el.current);
        m.on('unload', () => resize.disconnect());
        leaflet
          .tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          })
          .addTo(m);
        // Dragging the map means "let me look around": stop following until asked.
        m.on('dragstart', () => {
          setFollow(false);
          zoomedForFollow.current = false;
        });
        map.current = m;
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      me.current = null;
      routeLayer.current = null;
      markers.current.clear();
    };
  }, []);

  // Draw the route and fit it in view when it changes.
  useEffect(() => {
    const leaflet = lib.current;
    const m = map.current;
    if (!ready || !leaflet || !m) return;
    routeLayer.current?.remove();
    const latlngs = route.points.map((p) => [p.lat, p.lon] as [number, number]);
    const line = leaflet.polyline(latlngs, { color: '#f97316', weight: 4, opacity: 0.9 });
    const start = leaflet.circleMarker(latlngs[0]!, { radius: 6, color: '#fff', weight: 2, fillColor: '#22c55e', fillOpacity: 1 });
    const end = leaflet.circleMarker(latlngs.at(-1)!, { radius: 6, color: '#fff', weight: 2, fillColor: '#111', fillOpacity: 1 });
    start.bindTooltip(label('Start'));
    end.bindTooltip(label('Finish'));
    routeLayer.current = leaflet.layerGroup([line, start, end]).addTo(m);
    m.fitBounds(line.getBounds(), { padding: [24, 24] });
    setFollow(true);
  }, [ready, route]);

  // Move me.
  useEffect(() => {
    const leaflet = lib.current;
    const m = map.current;
    if (!ready || !leaflet || !m) return;
    const p = pointAt(route, distance);
    if (!me.current) {
      me.current = leaflet
        .circleMarker([p.lat, p.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#f97316', fillOpacity: 1 })
        .bindTooltip(label('You'), { direction: 'top', offset: [0, -8] })
        .addTo(m);
    } else {
      me.current.setLatLng([p.lat, p.lon]);
    }
    me.current.bringToFront();
    if (riding && follow) {
      // Zoom in once when following starts; after that only pan, so the rider's own zooming sticks.
      if (followZoom !== undefined && !zoomedForFollow.current) {
        zoomedForFollow.current = true;
        m.setView([p.lat, p.lon], Math.max(m.getZoom(), followZoom), { animate: false });
      } else {
        m.panTo([p.lat, p.lon], { animate: true, duration: 0.25 });
      }
    }
  }, [ready, route, distance, riding, follow, followZoom]);

  // Move the other riders; add newcomers, drop leavers.
  useEffect(() => {
    const leaflet = lib.current;
    const m = map.current;
    if (!ready || !leaflet || !m) return;
    const seen = new Set<string>();
    for (const r of others) {
      seen.add(r.id);
      const p = pointAt(route, r.distance);
      const style = { fillColor: r.stale ? '#9aa1ae' : '#3b82f6' };
      let marker = markers.current.get(r.id);
      if (!marker) {
        marker = leaflet
          .circleMarker([p.lat, p.lon], { radius: 8, color: '#fff', weight: 2, fillOpacity: 1, ...style })
          .bindTooltip(label(r.name), { permanent: true, direction: 'right', offset: [8, 0], className: 'map-label' })
          .addTo(m);
        markers.current.set(r.id, marker);
      } else {
        marker.setLatLng([p.lat, p.lon]).setStyle(style);
        marker.setTooltipContent(label(r.name));
      }
    }
    for (const [id, marker] of markers.current) {
      if (!seen.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    me.current?.bringToFront();
  }, [ready, route, others]);

  if (failed) return <p className="muted small">The map couldn't load. The ride works without it.</p>;

  return (
    <div className={full ? 'route-map route-map--full' : 'route-map'}>
      <div ref={el} className="route-map__canvas" role="region" aria-label="Route map" />
      {riding && !follow && (
        <button type="button" className="btn btn--secondary route-map__follow" onClick={() => setFollow(true)}>
          Follow me
        </button>
      )}
    </div>
  );
}
