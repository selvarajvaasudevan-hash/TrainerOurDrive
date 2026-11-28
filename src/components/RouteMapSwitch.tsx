import {
  type ChangeEvent,
  type ComponentProps,
  type ComponentType,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  canAddRecordedVideo,
  pickVideoTimes,
  probeVideoDuration,
  routeVideoKey,
  useVideo,
  videoModeAvailable,
} from '@/store/video';
import { RouteMap } from './RouteMap';
import type { Route3DProps } from './Route3DMap';
import type { Route3DStreetProps } from './Route3DStreet';
import { RouteVideo } from './RouteVideo';

type MapProps = ComponentProps<typeof RouteMap>;
type Mode = '2d' | '3d' | 'street' | 'video';

const MODES: { id: Mode; label: string }[] = [
  { id: '2d', label: 'Flat' },
  { id: '3d', label: '3D map' },
  { id: 'street', label: 'Street' },
  { id: 'video', label: 'Video' },
];

const LABEL: Record<Mode, string> = { '2d': 'flat map', '3d': '3D map', street: 'street view', video: 'video' };

const MODE_KEY = 'routeMapMode';

function loadMode(): Mode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === '2d' || saved === 'street' || saved === 'video' ? saved : '3d';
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
const FALLBACKS: Record<Mode, Mode[]> = {
  video: ['video', 'street', '3d', '2d'],
  street: ['street', '3d', '2d'],
  '3d': ['3d', '2d'],
  '2d': ['2d'],
};

/** Views that draw with WebGL. The flat map and the video don't need it. */
const NEEDS_WEBGL: Mode[] = ['3d', 'street'];

export function RouteMapSwitch(props: MapProps) {
  const [mode, setMode] = useState<Mode>(loadMode);
  // Views that failed to start in this browser. Each falls back to the next one down.
  const [failed, setFailed] = useState<Mode[]>([]);
  const supported = webglAvailable();
  const failStreet = useCallback(() => setFailed((f) => (f.includes('street') ? f : [...f, 'street'])), []);
  const fail3d = useCallback(() => setFailed((f) => (f.includes('3d') ? f : [...f, '3d'])), []);
  const failVideo = useCallback(() => setFailed((f) => (f.includes('video') ? f : [...f, 'video'])), []);

  // The Video view: offered for a sync GPX, or once a matching video is added to a recorded one.
  const videoKey = routeVideoKey(props.route);
  const videoFile = useVideo((s) => s.files[videoKey] ?? null);
  const hasVideo = videoModeAvailable(props.route, videoFile);
  const [addError, setAddError] = useState<string | null>(null);
  const addInput = useRef<HTMLInputElement>(null);
  useEffect(() => setAddError(null), [videoKey]);
  const available = (m: Mode) => (m === 'video' ? hasVideo : !NEEDS_WEBGL.includes(m) || supported);
  // A saved choice this route can't show (no video timing, no WebGL) quietly becomes the next one down.
  const wanted: Mode = FALLBACKS[mode].find(available) ?? '2d';
  const use: Mode = FALLBACKS[wanted].find((m) => available(m) && !failed.includes(m)) ?? '2d';

  const choose = (next: Mode) => {
    setMode(next);
    setFailed([]);
    saveMode(next);
  };

  // "Add video…" on a recorded GPX: accept the file only if its length matches the recording.
  const addVideo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAddError(null);
    try {
      const picked = pickVideoTimes(props.route, await probeVideoDuration(file));
      if ('error' in picked) {
        setAddError(picked.error);
        return;
      }
      useVideo.getState().setFile(videoKey, file);
      choose('video');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err));
    }
  };
  const offerAdd = canAddRecordedVideo(props.route) && !videoFile;

  const buttons = (
    <div
      role="group"
      aria-label="Map view"
      className="button-row"
      // In the full-screen view the buttons float at the top centre, clear of the overlay's columns.
      style={
        props.full
          ? { position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 1150, display: 'flex', gap: 6 }
          : undefined
      }
    >
      {MODES.filter((m) => m.id !== 'video' || hasVideo).map((m) => (
        <button
          key={m.id}
          type="button"
          className="btn btn--secondary"
          style={m.id === use ? { outline: '2px solid #f97316', outlineOffset: -2 } : undefined}
          aria-pressed={m.id === use}
          disabled={!available(m.id)}
          title={!available(m.id) ? 'This browser cannot draw 3D views (no WebGL).' : undefined}
          onClick={() => choose(m.id)}
        >
          {m.id === wanted && failed.includes(m.id) ? `Retry ${m.label}` : m.label}
        </button>
      ))}
      {offerAdd && (
        <button
          type="button"
          className="btn btn--secondary"
          title="This GPX was recorded with timestamps: add the video recorded with it to ride along."
          onClick={() => addInput.current?.click()}
        >
          Add video…
        </button>
      )}
      <input ref={addInput} type="file" accept="video/mp4" hidden onChange={(e) => void addVideo(e)} />
    </div>
  );

  return (
    <>
      {buttons}
      {addError && (
        <p
          className="device-card__error"
          role="alert"
          style={
            props.full
              ? { position: 'absolute', top: 60, left: '50%', transform: 'translateX(-50%)', zIndex: 1150, maxWidth: 360 }
              : undefined
          }
        >
          {addError}
        </p>
      )}
      {use !== wanted && !props.full && (
        <p className="muted small">
          The {LABEL[wanted]} couldn't start, so this is the {LABEL[use]}.
        </p>
      )}
      {use === 'video' ? (
        // Only the video is mounted: no Street or 3D scene is drawn behind it.
        <RouteVideo {...props} onFail={failVideo} />
      ) : use === 'street' ? (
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
