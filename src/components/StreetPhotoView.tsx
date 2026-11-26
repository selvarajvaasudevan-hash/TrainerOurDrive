import { useEffect, useRef, useState } from 'react';
import type { Route } from '@/route/route';
import { createStreetPhotoSource, newStats, type MatchStats, type Status, type StreetPhoto, type StreetPhotoSource } from './streetPhotos';

export interface StreetPhotoViewProps {
  route: Route;
  /** Rider's distance along the route, m. */
  distance: number;
  /** Mapillary client token. */
  token: string;
  /** Larger layout for the full-screen ride view. */
  full?: boolean;
}

const PRELOAD = 3;
const FADE_MS = 500;

const MESSAGE: Record<Status, string> = {
  idle: '',
  loading: 'Looking for street photos…',
  ready: '',
  badkey: 'Mapillary rejected the key, so there are no street photos.',
  error: "Couldn't reach Mapillary. Retrying as you ride.",
};

const BACK_KEY = 'streetPhotosBack';

function loadBack(): boolean {
  try {
    return localStorage.getItem(BACK_KEY) === 'on';
  } catch {
    return false;
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Plain-words reason there is no photo, from what Mapillary sent back. */
export function explainNoPhoto(st: MatchStats): string {
  if (st.returned === 0) return 'Mapillary has no photos near this stretch yet.';
  const why: string[] = [];
  if (st.facingBack) why.push(`${st.facingBack} face${st.facingBack === 1 ? 's' : ''} the other way`);
  if (st.sideways) why.push(`${st.sideways} face sideways`);
  if (st.pano) why.push(plural(st.pano, 'is a 360° panorama', 'are 360° panoramas'));
  if (st.noDirection) why.push(`${st.noDirection} ha${st.noDirection === 1 ? 's' : 've'} no camera direction`);
  if (st.offRoad) why.push(`${st.offRoad} ${st.offRoad === 1 ? 'is' : 'are'} off this road`);
  if (st.unusable) why.push(`${st.unusable} not ready yet`);
  const lead = `Mapillary sent ${plural(st.returned, 'photo', 'photos')} nearby, but none fit`;
  return why.length ? `${lead}: ${why.join(', ')}.` : `${lead}.`;
}

function month(ms: number): string {
  return ms > 0 ? new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '';
}

/**
 * Street-level photos along the route, changing as you ride. Photos come from
 * Mapillary and are shown with its attribution, which its licence requires.
 */
export function StreetPhotoView({ route, distance, token, full = false }: StreetPhotoViewProps) {
  const src = useRef<StreetPhotoSource | null>(null);
  const shown = useRef<StreetPhoto | null>(null);
  const [photo, setPhoto] = useState<StreetPhoto | null>(null);
  const [behind, setBehind] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [allowBack, setAllowBack] = useState(loadBack);
  const [, bump] = useState(0);
  const latest = useRef(distance);
  latest.current = distance;

  // One source per route and token; it is thrown away when either changes.
  useEffect(() => {
    const s = createStreetPhotoSource(route, token, { allowBack });
    src.current = s;
    shown.current = null;
    setPhoto(null);
    setBehind(null);
    const off = s.subscribe(() => {
      setStatus(s.status());
      choose();
      bump((n) => n + 1);
    });
    const choose = () => {
      const next = s.photoAt(latest.current, shown.current);
      if (next?.id === shown.current?.id) return;
      setBehind(shown.current?.url ?? null);
      shown.current = next;
      setPhoto(next);
    };
    s.ensure(latest.current);
    return () => {
      off();
      s.dispose();
      src.current = null;
    };
  }, [route, token, allowBack]);

  // Follow the rider.
  useEffect(() => {
    const s = src.current;
    if (!s) return;
    s.ensure(distance);
    const next = s.photoAt(distance, shown.current);
    if (next?.id !== shown.current?.id) {
      setBehind(shown.current?.url ?? null);
      shown.current = next;
      setPhoto(next);
    }
    // Start downloading the next few so they are ready when we get there.
    for (const p of s.upcoming(distance, PRELOAD)) {
      const img = new Image();
      img.src = p.url;
    }
  }, [distance]);

  const width = full ? 'min(440px, 42vw)' : 'min(100%, 420px)';
  const stats = src.current?.stats() ?? newStats();
  const noPhoto = status === 'ready' && !photo;
  const note = noPhoto ? explainNoPhoto(stats) : MESSAGE[status];
  const canTryBack = noPhoto && !allowBack && stats.facingBack > 0;
  const chooseBack = (on: boolean) => {
    setAllowBack(on);
    try {
      localStorage.setItem(BACK_KEY, on ? 'on' : 'off');
    } catch {
      /* storage blocked */
    }
  };

  return (
    <figure
      className="street-photo"
      aria-label="Street view"
      style={{
        position: full ? 'absolute' : 'relative',
        ...(full ? { left: 16, bottom: 24, zIndex: 30, margin: 0 } : { margin: '8px 0' }),
        width,
        aspectRatio: '16 / 9',
        borderRadius: 10,
        overflow: 'hidden',
        background: '#0f172a',
        boxShadow: '0 2px 12px rgba(0,0,0,.45)',
      }}
    >
      {behind && <img src={behind} alt="" style={IMG} />}
      {photo && (
        <img
          key={photo.id}
          src={photo.url}
          alt="Street view ahead"
          style={{ ...IMG, animation: `street-photo-in ${FADE_MS}ms ease-out` }}
          onError={() => setPhoto(null)}
        />
      )}
      {note && (
        <figcaption style={{ ...OVERLAY, top: '25%', textAlign: 'center', background: 'none', fontSize: 12, lineHeight: 1.35 }}>
          {note}
          {canTryBack && (
            <>
              <br />
              <button type="button" className="btn btn--secondary" style={{ marginTop: 6, fontSize: 12 }} onClick={() => chooseBack(true)}>
                Use photos facing the other way
              </button>
            </>
          )}
        </figcaption>
      )}
      {photo?.reversed && (
        <span style={{ position: 'absolute', top: 6, left: 6, padding: '2px 6px', borderRadius: 4, fontSize: 11, color: '#fff', background: 'rgba(0,0,0,.6)' }}>
          Looking back along the road{' '}
          <button type="button" onClick={() => chooseBack(false)} style={{ all: 'unset', cursor: 'pointer', textDecoration: 'underline' }}>
            turn off
          </button>
        </span>
      )}
      <figcaption style={{ ...OVERLAY, bottom: 0, fontSize: 11, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <span>
          {photo ? `Photo ${month(photo.capturedAt)} · ` : ''}
          <a href="https://www.mapillary.com" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
            © Mapillary
          </a>{' '}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
            CC BY-SA
          </a>
        </span>
      </figcaption>
      <style>{`@keyframes street-photo-in { from { opacity: 0 } to { opacity: 1 } }`}</style>
    </figure>
  );
}

const IMG = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } as const;
const OVERLAY = {
  position: 'absolute',
  left: 0,
  right: 0,
  margin: 0,
  padding: '4px 8px',
  color: '#fff',
  background: 'linear-gradient(transparent, rgba(0,0,0,.65))',
} as const;
