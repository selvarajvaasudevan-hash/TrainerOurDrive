import 'maplibre-gl/dist/maplibre-gl.css';
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as GLMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl';
// MapLibre 6 loads its worker from a separate file. Vite doesn't copy that file on its own, so without
// this the production build shows a blank map ("Worker failed to load"). `?worker&url` makes Vite emit it.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Route, pointAt } from '@/route/route';
import {
  type DisplayLine,
  type LngLat,
  bearingDeg,
  buildDisplayLine,
  chasePaddingTop,
  riddenCoords,
  smoothBearing,
} from './camera3d';
import type { MapRider } from './RouteMap';

setWorkerUrl(workerUrl);

/** Free vector basemap with 3D buildings, no API key (OpenStreetMap data). */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
/** Free elevation tiles on AWS (Terrarium encoding). Display requires attribution, set on the source below. */
const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
const DEM_ATTRIBUTION =
  '<a href="https://aws.amazon.com/public-datasets/terrain/" target="_blank" rel="noopener">Terrain: AWS Terrain Tiles</a>';

/** Hills look taller than they are on purpose: real relief is subtle on screen. */
const TERRAIN_EXAGGERATION = 1.5;
/** Camera behind the rider: how close, how tilted, and how far ahead it looks along the road. */
const CHASE_ZOOM = 16;
const CHASE_PITCH = 68;
const LOOKAHEAD_M = 120;
/** Shorter than this, "ahead" is too close to give a direction, so the camera keeps its heading. */
const MIN_HEADING_M = 10;
/** The follow camera moves about this often. */
const FRAME_MS = 33;
/** The ridden line is redrawn this often (it is a small GeoJSON update, not a per-frame job). */
const LINE_EVERY_MS = 1000;
/** If the map hasn't loaded after this long, the caller falls back to the flat map. */
const LOAD_TIMEOUT_MS = 15_000;

export interface Route3DProps {
  route: Route;
  /** My distance along the route, m. */
  distance: number;
  /** Follow my position while riding. */
  riding: boolean;
  others: MapRider[];
  /** Fill the parent instead of the fixed card height. */
  full?: boolean;
  /** Ignored: the 3D camera has its own zoom. Accepted so this can stand in for RouteMap as is. */
  followZoom?: number;
  /** Called when the 3D map can't start, so the caller can show the flat map instead. */
  onFail?: () => void;
}

interface LineFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: { type: 'LineString'; coordinates: LngLat[] };
}

const lineFeature = (coordinates: LngLat[]): LineFeature => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'LineString', coordinates },
});

/** A round map marker. Names come from the network, so they only ever go in as text. */
function dotElement(color: string, size: number, label?: string): HTMLElement {
  const dot = document.createElement('span');
  dot.style.cssText = `display:block;position:relative;width:${size}px;height:${size}px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 5px rgba(0,0,0,.65);`;
  if (label !== undefined) {
    const text = document.createElement('span');
    text.className = 'route-map-3d__label';
    text.style.cssText =
      'position:absolute;left:calc(100% + 6px);top:50%;transform:translateY(-50%);white-space:nowrap;font:600 12px/1 system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.6);padding:3px 6px;border-radius:4px;pointer-events:none;';
    text.textContent = label;
    dot.append(text);
  }
  styleDot(dot, color, label);
  return dot;
}

function styleDot(dot: HTMLElement, color: string, label?: string): void {
  dot.style.background = color;
  const text = dot.querySelector('.route-map-3d__label');
  if (text && label !== undefined && text.textContent !== label) text.textContent = label;
}

/** Terrain, hillshade, sky and the two route lines. Runs once the basemap style has loaded. */
function addTerrainAndRoute(m: GLMap): void {
  m.addSource('dem', {
    type: 'raster-dem',
    tiles: DEM_TILES,
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 15,
    attribution: DEM_ATTRIBUTION,
  });
  m.setTerrain({ source: 'dem', exaggeration: TERRAIN_EXAGGERATION });
  // Shade the hills under the labels, not over them.
  const firstLabel = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  m.addLayer({ id: 'hills', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.3 } }, firstLabel);
  try {
    m.setSky({
      'sky-color': '#a8d0f5',
      'horizon-color': '#f4f8fb',
      'fog-color': '#e6edf3',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.5,
      'fog-ground-blend': 0.2,
    });
  } catch {
    /* an older renderer without sky: the flat background is fine */
  }

  const empty = lineFeature([
    [0, 0],
    [0, 0],
  ]);
  for (const [id, color] of [
    ['route-ahead', '#f97316'],
    ['route-ridden', '#64748b'],
  ] as const) {
    m.addSource(id, { type: 'geojson', data: empty });
    m.addLayer({
      id,
      type: 'line',
      source: id,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': color, 'line-width': 6, 'line-opacity': 0.95 },
    });
  }
}

/**
 * The route in 3D: terrain, 3D buildings, and a camera that rides behind you.
 * Same props as RouteMap, plus onFail. Loaded on demand (see RouteMapSwitch)
 * because the map library is large and needs WebGL.
 */
export function Route3DMap({ route, distance, riding, others, full = false, onFail }: Route3DProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<GLMap | null>(null);
  const me = useRef<Marker | null>(null);
  const peers = useRef(new Map<string, Marker>());
  const ends = useRef<Marker[]>([]);
  const display = useRef<DisplayLine | null>(null);
  /** Latest reported distance and an estimate of speed, so the camera can glide between updates. */
  const cam = useRef({ d: distance, t: performance.now(), v: 0, bearing: 0 });
  const failRef = useRef(onFail);
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    failRef.current = onFail;
  }, [onFail]);

  // Create the map once.
  useEffect(() => {
    const container = el.current;
    if (!container) return;
    let loaded = false;
    let m: GLMap;
    try {
      m = new GLMap({
        container,
        style: STYLE_URL,
        center: [0, 0],
        zoom: 1,
        maxPitch: 80,
        attributionControl: { compact: true },
      });
    } catch {
      failRef.current?.();
      return;
    }
    map.current = m;
    m.addControl(new NavigationControl({ visualizePitch: true }), full ? 'bottom-right' : 'top-left');
    const timer = window.setTimeout(() => {
      if (!loaded) failRef.current?.();
    }, LOAD_TIMEOUT_MS);
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(container);

    m.on('load', () => {
      loaded = true;
      window.clearTimeout(timer);
      addTerrainAndRoute(m);
      setReady(true);
    });
    // Dragging or turning the map means "let me look around": stop following until asked.
    m.on('dragstart', () => setFollow(false));
    m.on('rotatestart', (e) => {
      if (e.originalEvent) setFollow(false); // our own camera moves have no originalEvent
    });

    const peerMarkers = peers.current;
    return () => {
      window.clearTimeout(timer);
      resize.disconnect();
      for (const marker of [...peerMarkers.values(), ...ends.current, ...(me.current ? [me.current] : [])]) marker.remove();
      peerMarkers.clear();
      ends.current = [];
      me.current = null;
      map.current = null;
      m.remove();
      setReady(false);
    };
  }, [full]);

  // Draw the route and show all of it when it changes.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const line = buildDisplayLine(route);
    display.current = line;
    (m.getSource('route-ahead') as GeoJSONSource).setData(lineFeature(line.coords));
    for (const marker of ends.current) marker.remove();
    const first = line.coords[0]!;
    const last = line.coords.at(-1)!;
    ends.current = [
      new Marker({ element: dotElement('#22c55e', 14) }).setLngLat(first).addTo(m),
      new Marker({ element: dotElement('#111827', 14) }).setLngLat(last).addTo(m),
    ];
    const bounds = new LngLatBounds(first, first);
    for (const c of line.coords) bounds.extend(c);
    m.fitBounds(bounds, { padding: 40, pitch: 45, bearing: 0, duration: 0 });
    setFollow(true);
  }, [ready, route]);

  /** Puts my marker (and, when due, the ridden part of the line) at `d`. Returns the position. */
  const place = useCallback(
    (d: number, updateLine: boolean): LngLat => {
      const p = pointAt(route, d);
      const here: LngLat = [p.lon, p.lat];
      const m = map.current;
      if (!m) return here;
      if (!me.current) {
        const element = dotElement('#f97316', 18);
        element.style.zIndex = '2';
        me.current = new Marker({ element }).setLngLat(here).addTo(m);
      } else {
        me.current.setLngLat(here);
      }
      if (updateLine && display.current) {
        (m.getSource('route-ridden') as GeoJSONSource | undefined)?.setData(
          lineFeature(riddenCoords(display.current, p.distance, here)),
        );
      }
      return here;
    },
    [route],
  );

  // Track the reported distance and a smoothed speed for the camera to glide on.
  useEffect(() => {
    const now = performance.now();
    const c = cam.current;
    const dt = (now - c.t) / 1000;
    if (distance < c.d - 5) c.v = 0; // a restart or jump back
    else if (distance !== c.d && dt > 0.02) c.v = Math.max(0, c.v * 0.6 + ((distance - c.d) / dt) * 0.4);
    c.d = distance;
    c.t = now;
  }, [distance]);

  // When the camera isn't following, just keep my marker and the line up to date.
  useEffect(() => {
    if (!ready || (riding && follow)) return;
    place(distance, true);
  }, [ready, riding, follow, distance, place]);

  // Follow me: fly in behind the rider once, then glide along the road.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !riding || !follow) return;
    const c = cam.current;
    c.v = 0;
    c.t = performance.now();

    const heading = (d: number, from: LngLat): number | null => {
      const ahead = pointAt(route, Math.min(route.totalDistance, d + LOOKAHEAD_M));
      return ahead.distance - d > MIN_HEADING_M ? bearingDeg(from, [ahead.lon, ahead.lat]) : null;
    };
    const paddingNow = () => ({ top: chasePaddingTop(m.getContainer().clientHeight, full), bottom: 0, left: 0, right: 0 });

    const p0 = pointAt(route, c.d);
    const start: LngLat = [p0.lon, p0.lat];
    c.bearing = heading(c.d, start) ?? c.bearing;
    let padding = paddingNow();
    let settling = true;
    m.easeTo({ center: start, bearing: c.bearing, pitch: CHASE_PITCH, zoom: CHASE_ZOOM, padding, duration: 1200 });
    m.once('moveend', () => {
      settling = false;
    });

    let raf = 0;
    let last = performance.now();
    let lastLine = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < FRAME_MS) return;
      const dt = (now - last) / 1000;
      last = now;
      // Glide on the estimated speed until the next real update arrives.
      const d = Math.min(route.totalDistance, c.d + c.v * Math.min(0.5, (now - c.t) / 1000));
      const lineDue = now - lastLine > LINE_EVERY_MS;
      if (lineDue) {
        lastLine = now;
        padding = paddingNow();
      }
      const here = place(d, lineDue);
      if (settling) return;
      const target = heading(d, here);
      if (target !== null) c.bearing = smoothBearing(c.bearing, target, dt);
      m.jumpTo({ center: here, bearing: c.bearing, padding });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, riding, follow, route, full, place]);

  // Move the other riders; add newcomers, drop leavers.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const seen = new Set<string>();
    for (const r of others) {
      seen.add(r.id);
      const p = pointAt(route, r.distance);
      const color = r.stale ? '#9aa1ae' : '#3b82f6';
      const existing = peers.current.get(r.id);
      if (existing) {
        existing.setLngLat([p.lon, p.lat]);
        styleDot(existing.getElement(), color, r.name);
      } else {
        peers.current.set(r.id, new Marker({ element: dotElement(color, 14, r.name) }).setLngLat([p.lon, p.lat]).addTo(m));
      }
    }
    for (const [id, marker] of peers.current) {
      if (!seen.has(id)) {
        marker.remove();
        peers.current.delete(id);
      }
    }
  }, [ready, route, others]);

  return (
    <div className={full ? 'route-map route-map--full' : 'route-map'}>
      <div ref={el} className="route-map__canvas" role="region" aria-label="3D route map" />
      {riding && !follow && (
        <button type="button" className="btn btn--secondary route-map__follow" onClick={() => setFollow(true)}>
          Follow me
        </button>
      )}
    </div>
  );
}
