import { afterEach, describe, expect, it } from 'vitest';
import arnbachGpx from '../../tests/fixtures/DE_Arnbach.gpx?raw';
import { demoRoute } from '@/route/demoRoute';
import { parseGpx } from '@/route/gpx';
import { type RouteWithWaypoints, markers } from '@/route/routeWaypoints';
import { buildVideoIndex, videoTimeAt } from '@/route/videoIndex';
import { loadRoute } from '@/ride/rideSession';
import { useRide } from '@/store/ride';
import { useRoom } from '@/store/room';
import { routeVideoKey } from '@/store/video';
import { parseMember } from './peers';
import { fingerprintOf, parseFingerprint, reattachLocal, sameGpx, videoNotice } from './routeMatch';
import { attachLocalGpx } from './roomSession';
import { routeFromShared, shareRoute } from './routeShare';

const arnbach = parseGpx(arnbachGpx) as RouteWithWaypoints;
/** The room's route: DE_Arnbach thinned and rebuilt, as every rider in a room gets it. */
const roomRoute = () => routeFromShared(arnbach.name, shareRoute(arnbach));

describe('route fingerprint', () => {
  it('describes the GPX, and the video when there is one', () => {
    expect(fingerprintOf(arnbach)).toEqual({ name: 'DE_Arnbach', points: 838, distanceM: 11697 });
    expect(fingerprintOf(arnbach, { size: 123_456_789, durationS: 1668.04 })).toMatchObject({
      video: { size: 123_456_789, durationS: 1668 },
    });
  });

  it('round-trips through presence and rejects junk', () => {
    const fp = fingerprintOf(arnbach, { size: 5, durationS: 1668 });
    expect(parseFingerprint(JSON.parse(JSON.stringify(fp)))).toEqual(fp);
    expect(parseFingerprint({ name: 'x', points: -1, distanceM: 5 })).toBeNull();
    expect(parseFingerprint({ name: 'x', points: 1.5, distanceM: 5 })).toBeNull();
    expect(parseFingerprint('nope')).toBeNull();
    // A broken video part is dropped, the rest kept.
    expect(parseFingerprint({ name: 'x', points: 2, distanceM: 5, video: { size: 'big' } })).toEqual({ name: 'x', points: 2, distanceM: 5 });
  });

  it('is only taken from the host', () => {
    const route = fingerprintOf(arnbach);
    expect(parseMember({ id: 'h', name: 'H', host: true, route })).toMatchObject({ route });
    expect(parseMember({ id: 'g', name: 'G', host: false, route })).not.toHaveProperty('route');
  });

  it('matches the same GPX only', () => {
    const fp = fingerprintOf(arnbach);
    expect(sameGpx(fp, parseGpx(arnbachGpx))).toBe(true);
    expect(sameGpx(fp, demoRoute())).toBe(false);
    expect(sameGpx({ ...fp, points: 837 }, arnbach)).toBe(false);
  });
});

describe('re-attaching a rider’s own GPX to the room’s route', () => {
  it('puts DE_Arnbach’s video times on the room’s thinned route, in order', () => {
    const shared = roomRoute();
    expect(shared.videoTimes).toBeUndefined(); // the room itself carries no times
    const attached = reattachLocal(shared, arnbach)!;
    expect(attached.points).toBe(shared.points); // the room's geometry, untouched
    expect(attached.videoTimes).toHaveLength(shared.points.length);
    expect(attached.videoTimes![0]).toBe(0);
    expect(attached.videoTimes!.at(-1)).toBe(1668);
    expect(attached.videoTimes!.every((t, i) => i === 0 || t >= attached.videoTimes![i - 1]!)).toBe(true);
    expect(attached.videoKey).toBe(routeVideoKey(arnbach));
    expect(routeVideoKey(attached)).toBe(routeVideoKey(arnbach)); // the rider's video follows them in
  });

  it('shows the same frame for the same place on the road as the rider’s own GPX', () => {
    const attached = reattachLocal(roomRoute(), arnbach)!;
    const room = buildVideoIndex(attached, attached.videoTimes)!;
    const own = buildVideoIndex(arnbach, arnbach.videoTimes)!;
    const scale = arnbach.totalDistance / attached.totalDistance;
    for (let d = 0; d <= attached.totalDistance; d += 97) {
      expect(Math.abs(videoTimeAt(room, d) - videoTimeAt(own, d * scale))).toBeLessThan(0.5);
    }
  });

  it('brings the markers and signs back, the loop’s finish at the end', () => {
    const attached = reattachLocal(roomRoute(), arnbach) as RouteWithWaypoints;
    expect(attached.waypoints).toHaveLength(19);
    const m = markers(attached.waypoints);
    expect(m.at(-1)!.name).toBe('Finish (11.72 km)');
    expect(m.at(-1)!.distance).toBeCloseTo(attached.totalDistance, 3);
    expect(m[1]!.distance).toBeCloseTo(markers(arnbach.waypoints)[1]!.distance, -1);
  });

  it('refuses a different GPX, so the room’s route is ridden as it is', () => {
    const shared = roomRoute();
    expect(reattachLocal(shared, demoRoute())).toBeNull(); // different name and road
    expect(reattachLocal(shared, { ...arnbach, name: 'Other' })).toBeNull();
    // Same name, but the road is somewhere else.
    const moved = { ...arnbach, points: arnbach.points.map((p) => ({ ...p, lat: p.lat + 0.001 })) };
    expect(reattachLocal(shared, moved)).toBeNull();
    // Nothing to attach: a plain GPX without times or waypoints.
    expect(reattachLocal(shared, { ...arnbach, videoTimes: undefined, elapsedTimes: undefined, waypoints: undefined } as RouteWithWaypoints)).toBeNull();
  });
});

describe('the room’s video notice', () => {
  const host = fingerprintOf(arnbach, { size: 1000, durationS: 1668 });
  const file = (size: number) => new File([new Uint8Array(size)], 'DE_Arnbach.mp4', { type: 'video/mp4' });

  it('says nothing to the host, or when the host has no video', () => {
    expect(videoNotice({ host, iAmHost: true, route: roomRoute(), file: null })).toBeNull();
    expect(videoNotice({ host: fingerprintOf(arnbach), iAmHost: false, route: roomRoute(), file: null })).toBeNull();
    expect(videoNotice({ host: null, iAmHost: false, route: roomRoute(), file: null })).toBeNull();
  });

  it('tells a rider without the GPX how to get the video, without blocking anything', () => {
    expect(videoNotice({ host, iAmHost: false, route: roomRoute(), file: null })).toMatch(/load your own copy of the GPX.*Street, 3D map or Flat/);
  });

  it('asks for the video once the GPX is attached, and flags a different file', () => {
    const attached = reattachLocal(roomRoute(), arnbach)!;
    expect(videoNotice({ host, iAmHost: false, route: attached, file: null })).toMatch(/Choose your copy of the \.mp4/);
    expect(videoNotice({ host, iAmHost: false, route: attached, file: file(1000) })).toBeNull();
    expect(videoNotice({ host, iAmHost: false, route: attached, file: file(999) })).toMatch(/different size/);
  });
});

describe('loading your own GPX while in a room', () => {
  afterEach(() => useRoom.getState().reset());

  function inRoom(hostRoute = fingerprintOf(arnbach)) {
    loadRoute(roomRoute());
    useRoom.getState().patch({ status: 'joined', code: 'ABCDEF', isHost: false });
    useRoom.setState({ hostRoute });
  }

  it('attaches the matching GPX to the room’s route', () => {
    inRoom();
    const r = attachLocalGpx(parseGpx(arnbachGpx));
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/choose its video/);
    expect(useRide.getState().route!.videoTimes).toHaveLength(roomRoute().points.length);
  });

  it('refuses a different GPX and leaves the room’s route alone', () => {
    inRoom();
    const before = useRide.getState().route;
    const r = attachLocalGpx(demoRoute());
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/isn't the room's route.*DE_Arnbach, 838 points, 11\.70 km/);
    expect(useRide.getState().route).toBe(before);
  });
});
