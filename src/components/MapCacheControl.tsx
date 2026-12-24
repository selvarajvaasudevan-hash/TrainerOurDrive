import { useEffect, useState } from 'react';
import { mapCache } from '@/osm/cache';

const megabytes = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Diagnostics: how much street-view map detail this browser has kept, and a way to clear it. */
export function MapCacheControl() {
  const [stats, setStats] = useState<{ routes: number; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => void mapCache().stats().then(setStats);
  useEffect(refresh, []);

  return (
    <>
      <h3>Street view map cache</h3>
      <p className="small">
        {stats === null
          ? 'Checking…'
          : stats.routes === 0
            ? 'Nothing kept. Map details for a route are downloaded the first time you use its street view.'
            : `${stats.routes} route${stats.routes === 1 ? '' : 's'}, ${megabytes(stats.bytes)} kept in this browser.`}
      </p>
      <button
        type="button"
        className="btn"
        disabled={busy || !stats?.routes}
        onClick={() => {
          setBusy(true);
          void mapCache()
            .clear()
            .then(() => mapCache().stats())
            .then(setStats)
            .finally(() => setBusy(false));
        }}
      >
        Clear map cache
      </button>
    </>
  );
}
