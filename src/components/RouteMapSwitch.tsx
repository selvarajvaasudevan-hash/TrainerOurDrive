import { type ComponentProps, type ComponentType, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { RouteMap } from './RouteMap';
import type { Route3DProps } from './Route3DMap';
import type { Route3DStreetProps } from './Route3DStreet';

type MapProps = ComponentProps<typeof RouteMap>;
type Mode = '2d' | '3d' | 'street';

const MODES: { id: Mode; label: string }[] = [
  { id: '2d', label: 'Flat' },
  { id: '3d', label: '3D map' },
  { id: 'street', label: 'Street' },
];

const MODE_KEY = 'routeMapMode';

function loadMode(): Mode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === '2d' || saved === 'street' ? saved : '3d';
  } catch {
    return '3d';
  }
}

function saveMode(mode: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* storage blocked: the choice just won't survive a reload */
  }
}

let webgl: boolean | undefined;
/** The 3D map needs WebGL; some browsers and remote desktops don't have it. */
function webglAvailable(): boolean {
  if (webgl === undefined) {
    try {
      const canvas = document.createElement('canvas');
      webgl = Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

/** Stands in for a 3D view when its code can't be downloaded (offline, a failed deploy). */
function ChunkFailed({ onFail }: { onFail?: () => void }) {
  useEffect(() => {
    onFail?.();
  }, [onFail]);
  return null;
}

// The map library is big: it is only downloaded when the 3D map is first shown.
const Route3DMap = lazy<ComponentType<Route3DProps>>(() =>
  import('./Route3DMap').then((m) => ({ default: m.Route3DMap })).catch(() => ({ default: ChunkFailed })),
);

const Route3DStreet = lazy<ComponentType<Route3DStreetProps>>(() =>
  import('./Route3DStreet').then((m) => ({ default: m.Route3DStreet })).catch(() => ({ default: ChunkFailed })),
);

/**
 * The route map, in 3D when the browser can do it and flat otherwise, with a
 * button to switch. The choice is remembered. Takes the same props as RouteMap.
 */
const FALLBACKS: Record<Mode, Mode[]> = { street: ['street', '3d', '2d'], '3d': ['3d', '2d'], '2d': ['2d'] };

export function RouteMapSwitch(props: MapProps) {
  const [mode, setMode] = useState<Mode>(loadMode);
  // Views that failed to start in this browser. Each falls back to the next one down.
  const [failed, setFailed] = useState<Mode[]>([]);
  const supported = webglAvailable();
  const failStreet = useCallback(() => setFailed((f) => (f.includes('street') ? f : [...f, 'street'])), []);
  const fail3d = useCallback(() => setFailed((f) => (f.includes('3d') ? f : [...f, '3d'])), []);

  const wanted: Mode = supported ? mode : '2d';
  const use: Mode = FALLBACKS[wanted].find((m) => !failed.includes(m)) ?? '2d';

  const choose = (next: Mode) => {
    setMode(next);
    setFailed([]);
    saveMode(next);
  };

  const buttons = (
    <div
      role="group"
      aria-label="Map view"
      className="button-row"
      // In the full-screen view the buttons float under the Exit button.
      style={props.full ? { position: 'absolute', top: 64, right: 16, zIndex: 30, display: 'flex', gap: 6 } : undefined}
    >
      {MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          className="btn btn--secondary"
          style={m.id === use ? { outline: '2px solid #f97316', outlineOffset: -2 } : undefined}
          aria-pressed={m.id === use}
          disabled={!supported && m.id !== '2d'}
          title={!supported && m.id !== '2d' ? 'This browser cannot draw 3D views (no WebGL).' : undefined}
          onClick={() => choose(m.id)}
        >
          {m.id === wanted && failed.includes(m.id) ? `Retry ${m.label}` : m.label}
        </button>
      ))}
    </div>
  );

  return (
    <>
      {buttons}
      {use !== wanted && !props.full && (
        <p className="muted small">
          The {wanted === 'street' ? 'street view' : '3D map'} couldn't start, so this is the {use === '3d' ? '3D map' : 'flat map'}.
        </p>
      )}
      {use === 'street' ? (
        <Suspense fallback={<p className="muted small">Loading the street view…</p>}>
          <Route3DStreet {...props} onFail={failStreet} />
        </Suspense>
      ) : use === '3d' ? (
        <Suspense fallback={<p className="muted small">Loading the 3D map…</p>}>
          <Route3DMap {...props} onFail={fail3d} />
        </Suspense>
      ) : (
        <RouteMap {...props} />
      )}
    </>
  );
}
