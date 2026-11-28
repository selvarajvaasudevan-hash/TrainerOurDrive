/**
 * MapTiler satellite tiles for the ride view's small map. The tile address, zoom range and size
 * come from MapTiler's own TileJSON for the `satellite-v2` dataset, so nothing about their URL
 * scheme is guessed here, and a missing or refused key fails at that first request.
 */
export const SATELLITE_TILEJSON = 'https://api.maptiler.com/tiles/satellite-v2/tiles.json';

/** The map follows the rider at this zoom (streets and fields readable, few tiles). */
export const SATELLITE_ZOOM = 15;
/** Never ask for closer tiles than this: they're many and add nothing at this size. */
export const SATELLITE_MAX_ZOOM = 16;

export interface SatelliteTiles {
  /** XYZ template, with the key already in it. */
  url: string;
  /** Pixel size of each tile image (MapTiler raster tiles are 256 or 512). */
  tileSize: number;
  maxZoom: number;
}

/** Reads the TileJSON MapTiler returns; null if it isn't usable. */
export function parseTileJson(json: unknown, key: string): SatelliteTiles | null {
  if (typeof json !== 'object' || json === null) return null;
  const j = json as Record<string, unknown>;
  const template = Array.isArray(j.tiles) ? j.tiles.find((t): t is string => typeof t === 'string') : undefined;
  if (!template || !/^https:\/\/[^/]*maptiler\.com\//.test(template) || !/\{z\}.*\{x\}.*\{y\}/.test(template)) return null;
  // The template normally carries the key; add it if it doesn't.
  const url = /[?&]key=/.test(template) ? template : `${template}${template.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`;
  const tileSize = j.tileSize === 512 ? 512 : 256;
  const maxZoom = typeof j.maxzoom === 'number' && Number.isFinite(j.maxzoom) ? Math.min(SATELLITE_MAX_ZOOM, j.maxzoom) : SATELLITE_MAX_ZOOM;
  return { url, tileSize, maxZoom };
}

export const tileJsonUrl = (key: string): string => `${SATELLITE_TILEJSON}?key=${encodeURIComponent(key)}`;
