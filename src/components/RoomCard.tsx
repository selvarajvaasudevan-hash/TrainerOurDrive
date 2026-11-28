import { useEffect, useState } from 'react';
import { useNow } from '@/hooks/useNow';
import { describeGap, isStale, type Member, type Peer, type RiderStatus } from '@/room/peers';
import { roomCodeFromUrl } from '@/room/roomCode';
import { COUNTDOWN_MS, createAndJoin, joinRoom, leaveRoom, myState, setKeepTogether, startGroupRide } from '@/room/roomSession';
import { roomsConfigured } from '@/room/supabase';
import { videoNotice } from '@/room/routeMatch';
import { routeVideoKey, useVideo } from '@/store/video';
import { useRide } from '@/store/ride';
import { useRoom } from '@/store/room';

const STATUS_TEXT: Record<RiderStatus, string> = {
  idle: 'no route',
  ready: 'ready',
  riding: 'riding',
  paused: 'paused',
  finished: 'finished',
};

export function RoomCard() {
  const status = useRoom((s) => s.status);
  const error = useRoom((s) => s.error);

  return (
    <section className="card room-card" aria-labelledby="room-title">
      <div className="control-card__head">
        <h2 id="room-title">Group room</h2>
        {status === 'joined' && <span className="status status--connected">Connected</span>}
        {status === 'connecting' && <span className="status status--connecting">Connecting…</span>}
      </div>

      {!roomsConfigured() ? (
        <p className="muted small">
          Group rooms aren't set up on this site: it needs VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.
        </p>
      ) : status === 'joined' ? (
        <InRoom />
      ) : (
        <JoinForm busy={status === 'connecting'} />
      )}

      {error && (
        <p className="device-card__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function JoinForm({ busy }: { busy: boolean }) {
  const savedName = useRoom((s) => s.name);
  const route = useRide((s) => s.route);
  const ride = useRide((s) => s.ride);
  const [name, setName] = useState(savedName);
  // A name loaded from the account (after signing in) fills the field.
  useEffect(() => setName(savedName), [savedName]);
  const [code, setCode] = useState(() => (typeof window === 'undefined' ? '' : (roomCodeFromUrl(window.location.search) ?? '')));
  const riding = ride?.status === 'riding' || ride?.status === 'paused';

  return (
    <div className="room-form">
      <p className="muted small">
        Ride the same route with friends and see each other on the map. One person creates a room with their loaded
        route and shares the code; everyone else joins with it.
      </p>
      <label className="field">
        <span>Your name (shown to the room)</span>
        <input type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
      </label>

      <div className="room-form__row">
        <label className="field">
          <span>Room code</span>
          <input
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            maxLength={8}
            placeholder="K7M2QX"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void joinRoom(name, code);
            }}
          />
        </label>
        <button type="button" className="btn" disabled={busy || riding || !code} onClick={() => void joinRoom(name, code)}>
          Join room
        </button>
      </div>

      <div className="room-form__row">
        <p className="muted small">
          {route ? (
            <>
              Or start a room for <strong>{route.name}</strong>.
            </>
          ) : (
            'To create a room, load a route in Route ride first.'
          )}
        </p>
        <button
          type="button"
          className="btn btn--secondary"
          disabled={busy || riding || !route}
          onClick={() => void createAndJoin(name)}
        >
          Create room
        </button>
      </div>
      {riding && <p className="muted small">End your current ride to join or create a room.</p>}
    </div>
  );
}

function InRoom() {
  const code = useRoom((s) => s.code)!;
  const isHost = useRoom((s) => s.isHost);
  const members = useRoom((s) => s.members);
  const peers = useRoom((s) => s.peers);
  const myId = useRoom((s) => s.myId);
  const countdownEndsAt = useRoom((s) => s.countdownEndsAt);
  const notice = useRoom((s) => s.notice);
  const hostRoute = useRoom((s) => s.hostRoute);
  const route = useRide((s) => s.route);
  const videoFile = useVideo((s) => (route ? (s.files[routeVideoKey(route)] ?? null) : null));
  const video = route ? videoNotice({ host: hostRoute, iAmHost: isHost, route, file: videoFile }) : null;
  const together = useRoom((s) => s.together);
  const ride = useRide((s) => s.ride);
  const now = useNow(250);
  const [copied, setCopied] = useState(false);

  const me = myState();
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}${window.location.pathname}?room=${code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link:', link);
    }
  };

  const secondsLeft = countdownEndsAt === null ? null : Math.max(0, Math.ceil((countdownEndsAt - now) / 1000));
  const canStart = isHost && countdownEndsAt === null && (ride?.status === 'ready' || ride?.status === 'finished');

  return (
    <div className="room-in">
      <div className="room-code">
        <div>
          <span className="tile__label">Room code</span>
          <span className="room-code__value">{code}</span>
        </div>
        <button type="button" className="btn btn--secondary" onClick={() => void copy()}>
          {copied ? 'Link copied' : 'Copy invite link'}
        </button>
      </div>

      {secondsLeft !== null && (
        <p className="room-countdown" aria-live="assertive">
          Starting in <strong>{secondsLeft}</strong>
        </p>
      )}
      {notice && secondsLeft === null && <p className="small">{notice}</p>}
      {video && (
        <p className="small room-video-notice" role="status">
          🎬 {video}
        </p>
      )}

      <RiderList members={members} peers={peers} myId={myId} me={me} now={now} />

      <div className="room-together">
        {isHost ? (
          <label className="room-together__toggle">
            <input type="checkbox" checked={together} onChange={(e) => void setKeepTogether(e.target.checked)} />
            <span>Keep together</span>
          </label>
        ) : (
          <span className="room-together__toggle">Keep together: {together ? 'on' : 'off'} (set by the host)</span>
        )}
        <p className="muted small">
          {together
            ? 'On: whoever is ahead is slowed a little and whoever is behind gets a small boost, so the group stays within sight. Your power still decides who leads.'
            : 'Off: everyone rides at the speed their own power gives, so stronger riders pull ahead.'}
        </p>
      </div>

      <div className="button-row">
        {isHost && (
          <button type="button" className="btn" disabled={!canStart} onClick={startGroupRide}>
            Start group ride ({COUNTDOWN_MS / 1000} s countdown)
          </button>
        )}
        <button type="button" className="btn btn--secondary" onClick={() => void leaveRoom()}>
          Leave room
        </button>
      </div>
      {isHost && !canStart && countdownEndsAt === null && (
        <p className="muted small">The group start is available while your ride is ready (not started).</p>
      )}
      {!isHost && <p className="muted small">The host starts the group ride. You can also press Start ride yourself.</p>}
    </div>
  );
}

interface RiderListProps {
  members: Member[];
  peers: Record<string, Peer>;
  myId: string;
  me: ReturnType<typeof myState>;
  now: number;
}

function RiderList({ members, peers, myId, me, now }: RiderListProps) {
  // Me first, then others by distance (leader first).
  const others = members
    .filter((m) => m.id !== myId)
    .map((m) => ({ member: m, peer: peers[m.id] }))
    .sort((a, b) => (b.peer?.distance ?? -1) - (a.peer?.distance ?? -1));

  return (
    <table className="riders">
      <thead>
        <tr>
          <th scope="col">Rider</th>
          <th scope="col">Status</th>
          <th scope="col">Distance</th>
          <th scope="col">Gap</th>
          <th scope="col">W/kg</th>
          <th scope="col">HR</th>
        </tr>
      </thead>
      <tbody>
        <tr className="riders__me">
          <td>
            {me.name} <span className="muted">(you{members.find((m) => m.id === myId)?.host ? ', host' : ''})</span>
          </td>
          <td>{STATUS_TEXT[me.status]}</td>
          <td>{(me.distance / 1000).toFixed(2)} km</td>
          <td>—</td>
          <td>{me.wkg.toFixed(1)}</td>
          <td>{me.heartRate ?? '—'}</td>
        </tr>
        {others.map(({ member, peer }) => {
          const stale = peer ? isStale(peer, now) : true;
          return (
            <tr key={member.id} className={stale ? 'riders__stale' : undefined}>
              <td>
                {member.name}
                {member.host && <span className="muted"> (host)</span>}
              </td>
              <td>{peer ? (stale ? 'no signal' : STATUS_TEXT[peer.status]) : 'joining…'}</td>
              <td>{peer ? `${(peer.distance / 1000).toFixed(2)} km` : '—'}</td>
              <td>{peer ? describeGap(peer.distance, me.distance, me.speed) : '—'}</td>
              <td>{peer ? peer.wkg.toFixed(1) : '—'}</td>
              <td>{peer?.heartRate ?? '—'}</td>
            </tr>
          );
        })}
        {others.length === 0 && (
          <tr>
            <td colSpan={6} className="muted">
              Nobody else here yet. Share the code or the invite link.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
