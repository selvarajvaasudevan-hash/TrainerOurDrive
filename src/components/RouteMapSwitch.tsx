import { type ComponentProps, type ComponentType, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { RouteMap } from './RouteMap';
import type { Route3DProps } from './Route3DMap';
import { StreetPhotoView } from './StreetPhotoView';

type MapProps = ComponentProps<typeof RouteMap>;
type Mode = '2d' | '3d';

const MODE_KEY = 'routeMapMode';
const PHOTOS_KEY = 'streetPhotos';

/** Mapillary client token (public, read-only). Without it the photo button is hidden. */
const MAPILLARY_TOKEN = (import.meta.env.VITE_MAPILLARY_TOKEN as string | undefined)?.trim() ?? '';

function loadPhotos(): boolean {
  try {
    return localStorage.getItem(PHOTOS_KEY) !== 'off';
  } catch {
    return true;
  }
}

function savePhotos(on: boolean): void {
  try {
    localStorage.setItem(PHOTOS_KEY, on ? 'on' : 'off');
  } catch {
    /* storage blocked */
  }
}

function loadMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === '2d' ? '2d' : '3d';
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

/** Stands in for the 3D map when its code can't be downloaded (offline, a failed deploy). */
function ChunkFailed({ onFail }: Route3DProps) {
  useEffect(() => {
    onFail?.();
  }, [onFail]);
  return null;
}

// The map library is big: it is only downloaded when the 3D map is first shown.
const Route3DMap = lazy<ComponentType<Route3DProps>>(() =>
  import('./Route3DMap').then((m) => ({ default: m.Route3DMap })).catch(() => ({ default: ChunkFailed })),
);

/**
 * The route map, in 3D when the browser can do it and flat otherwise, with a
 * button to switch. The choice is remembered. Takes the same props as RouteMap.
 */
export function RouteMapSwitch(props: MapProps) {
  const [mode, setMode] = useState<Mode>(loadMode);
  const [failed, setFailed] = useState(false);
  const [photos, setPhotos] = useState(loadPhotos);
  const supported = webglAvailable();
  const use3d = mode === '3d' && supported && !failed;
  const onFail = useCallback(() => setFailed(true), []);

  const choose = (next: Mode) => {
    setMode(next);
    setFailed(false);
    saveMode(next);
  };
  const label = mode === '3d' && failed ? 'Retry 3D' : use3d ? '2D map' : '3D map';

  const toggle = (
    <button
      type="button"
      className="btn btn--secondary"
      // In the full-screen view the button floats under the Exit button.
      style={props.full ? { position: 'absolute', top: 64, right: 16, zIndex: 30 } : undefined}
      disabled={!supported}
      title={supported ? undefined : 'This browser cannot draw 3D maps (no WebGL).'}
      onClick={() => choose(use3d ? '2d' : '3d')}
    >
      {label}
    </button>
  );

  const photoToggle = MAPILLARY_TOKEN ? (
    <button
      type="button"
      className="btn btn--secondary"
      style={props.full ? { position: 'absolute', top: 112, right: 16, zIndex: 30 } : undefined}
      aria-pressed={photos}
      onClick={() => {
        setPhotos(!photos);
        savePhotos(!photos);
      }}
    >
      {photos ? 'Hide photos' : 'Street photos'}
    </button>
  ) : null;

  return (
    <>
      {props.full ? (
        <>
          {toggle}
          {photoToggle}
        </>
      ) : (
        <div className="button-row">
          {toggle}
          {photoToggle}
        </div>
      )}
      {MAPILLARY_TOKEN && photos && (
        <StreetPhotoView route={props.route} distance={props.distance} token={MAPILLARY_TOKEN} full={props.full} />
      )}
      {mode === '3d' && failed && !props.full && (
        <p className="muted small">The 3D map couldn't load, so this is the flat map.</p>
      )}
      {use3d ? (
        <Suspense fallback={<p className="muted small">Loading the 3D map…</p>}>
          <Route3DMap {...props} onFail={onFail} />
        </Suspense>
      ) : (
        <RouteMap {...props} />
      )}
    </>
  );
}
