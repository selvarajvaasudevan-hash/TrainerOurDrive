import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { useEffect, useRef } from 'react';
import { MAPTILER_KEY } from '@/config';
import { type Route, pointAt } from '@/route/route';
import { SELF_COLOR, riderColor } from '../riderColors';
import type { MapRider } from '../RouteMap';
import { useOverlay } from './overlayState';
import { SATELLITE_ZOOM, parseTileJson, tileJsonUrl } from './satellite';

/** Centre and markers move at most this often, ms (4 a second). */
const UPDATE_MS = 250;
/** Give up on the satellite map after this many failed tiles with none loaded. */
const MAX_TILE_ERRORS = 6;
const TILEJSON_TIMEOUT_MS = 8000;

type L = typeof Leaflet;

/**
 * A small satellite map that follows the rider. Kept cheap for integrated graphics: plain image
 * tiles (no WebGL, so no second GPU context beside the 3D views), no interaction, no animation,
 * one zoom level, and the centre moved at most four times a second from a timer rather than on
 * every render. Only mounted while its panel is open. Any failure (no key, refused key, no tiles)
 * hides the panel for the rest of the visit; the ride carries on.
 */
export function SatelliteMap({ route, distance, others }: { route: Route; distance: number; others: MapRider[] }) {
  const el = useRef<HTMLDivElement>(null);
  const live = useRef({ distance, others });
  live.current = { distance, others };

  useEffect(() => {
    const key = MAPTILER_KEY;
    const host = el.current;
    const fail = () => useOverlay.getState().setSatelliteFailed();
    if (!key || !host) {
      fail();
      return;
    }

    let cancelled = false;
    let map: Leaflet.Map | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), TILEJSON_TIMEOUT_MS);

    void (async () => {
      try {
        const res = await fetch(tileJsonUrl(key), { signal: abort.signal });
        if (!res.ok) throw new Error(`MapTiler ${res.status}`);
        const tiles = parseTileJson(await res.json(), key);
        if (!tiles) throw new Error('MapTiler: unusable TileJSON');
        const mod = await import('leaflet');
        const leaflet = (mod.default ?? mod) as L;
        if (cancelled) return;

        map = leaflet.map(host, {
          zoomControl: false,
          attributionControl: false, // shown in the panel, with MapTiler's logo
          dragging: false,
          touchZoom: false,
          scrollWheelZoom: false,
          doubleClickZoom: false,
          boxZoom: false,
          keyboard: false,
          zoomAnimation: false,
          fadeAnimation: false,
          markerZoomAnimation: false,
          inertia: false,
          preferCanvas: true,
          minZoom: SATELLITE_ZOOM,
          maxZoom: tiles.maxZoom,
        });

        let loaded = 0;
        let errors = 0;
        let size = tiles.tileSize;
        const makeLayer = (tileSize: number) =>
          leaflet
            .tileLayer(tiles.url, { tileSize, zoomOffset: tileSize === 512 ? -1 : 0, maxZoom: tiles.maxZoom, keepBuffer: 1 })
            .on('tileload', (e: Leaflet.TileEvent) => {
              loaded++;
              // TileJSON may not say how big the tiles are: correct the scale once from the first one.
              const natural = (e.tile as HTMLImageElement).naturalWidth;
              if ((natural === 256 || natural === 512) && natural !== size && map) {
                size = natural;
                layer.remove();
                layer = makeLayer(size).addTo(map);
              }
            })
            .on('tileerror', () => {
              errors++;
              if (loaded === 0 && errors >= MAX_TILE_ERRORS) fail();
            });
        let layer = makeLayer(size).addTo(map);

        leaflet
          .polyline(
            route.points.map((p) => [p.lat, p.lon] as [number, number]),
            { color: '#ffffff', weight: 3, opacity: 0.85, interactive: false },
          )
          .addTo(map);
        const markers = new Map<string, Leaflet.CircleMarker>();
        const me = leaflet
          .circleMarker([0, 0], { radius: 6, color: '#fff', weight: 2, fillColor: SELF_COLOR, fillOpacity: 1, interactive: false })
          .addTo(map);

        const update = () => {
          if (!map) return;
          const p = pointAt(route, live.current.distance);
          map.setView([p.lat, p.lon], SATELLITE_ZOOM, { animate: false });
          me.setLatLng([p.lat, p.lon]);
          const seen = new Set<string>();
          for (const r of live.current.others) {
            seen.add(r.id);
            const q = pointAt(route, r.distance);
            const style = { fillColor: riderColor(r.id, r.stale) };
            const m = markers.get(r.id);
            if (m) m.setLatLng([q.lat, q.lon]).setStyle(style);
            else markers.set(r.id, leaflet.circleMarker([q.lat, q.lon], { radius: 5, color: '#fff', weight: 1.5, fillOpacity: 1, interactive: false, ...style }).addTo(map));
          }
          for (const [id, m] of markers) {
            if (!seen.has(id)) {
              m.remove();
              markers.delete(id);
            }
          }
          me.bringToFront();
        };
        update();
        timer = setInterval(update, UPDATE_MS);
      } catch {
        if (!cancelled) fail();
      } finally {
        clearTimeout(timeout);
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
      clearTimeout(timeout);
      if (timer) clearInterval(timer);
      map?.remove();
    };
  }, [route]);

  return (
    <div className="rv-satellite">
      <div ref={el} className="rv-satellite__map" aria-label="Satellite map" role="img" />
      {/* MapTiler's Free plan asks for its logo and these credits on the map. */}
      <a className="rv-satellite__logo" href="https://www.maptiler.com" target="_blank" rel="noreferrer">
        <img src="https://api.maptiler.com/resources/logo.svg" alt="MapTiler logo" />
      </a>
      <p className="rv-satellite__credit">
        <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noreferrer">
          © MapTiler
        </a>{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      </p>
    </div>
  );
}
