import { describe, expect, it } from 'vitest';
import { demoRoute } from '@/route/demoRoute';
import { describeGap, parseMember, parseRiderState } from './peers';
import { newRoomCode, normalizeRoomCode, roomCodeFromUrl } from './roomCode';
import { MAX_SHARED_POINTS, routeFromShared, shareRoute } from './routeShare';
import { buildRoute } from '@/route/route';

describe('room codes', () => {
  it('makes 6-character codes without look-alike characters', () => {
    for (let i = 0; i < 200; i++) expect(newRoomCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(newRoomCode(() => new Uint8Array([0, 31, 32, 63, 255, 8]))).toBe('A9A99J');
  });

  it('tidies typed or pasted codes and rejects impossible ones', () => {
    expect(normalizeRoomCode(' k7m-2qx ')).toBe('K7M2QX');
    expect(normalizeRoomCode('K7M 2QX')).toBe('K7M2QX');
    expect(normalizeRoomCode('K7M2Q')).toBeNull();
    expect(normalizeRoomCode('K7M2Q0')).toBeNull(); // 0 isn't in the alphabet
    expect(roomCodeFromUrl('?room=k7m2qx&x=1')).toBe('K7M2QX');
    expect(roomCodeFromUrl('?room=bad')).toBeNull();
    expect(roomCodeFromUrl('')).toBeNull();
  });
});

describe('route sharing', () => {
  it('thins to points at least 10 m apart and rebuilds the same route for everyone', () => {
    const route = demoRoute(); // points every 20 m
    const shared = shareRoute(route);
    expect(shared.length).toBeLessThanOrEqual(route.points.length);
    const a = routeFromShared(route.name, shared);
    const b = routeFromShared(route.name, JSON.parse(JSON.stringify(shared)));
    expect(a.totalDistance).toBe(b.totalDistance);
    expect(a.totalDistance).toBeCloseTo(route.totalDistance, -1);
    expect(a.ascent).toBeCloseTo(route.ascent, 0);
  });

  it('stays under the point cap for very long, dense routes', () => {
    const raw = Array.from({ length: 30_000 }, (_, i) => ({ lat: 0, lon: i * 0.00005, ele: 0 })); // ~167 km, 5.6 m apart
    const shared = shareRoute(buildRoute('long', raw));
    expect(shared.length).toBeLessThanOrEqual(MAX_SHARED_POINTS);
    expect(shared.at(-1)).toEqual([0, 1.49995, 0]);
  });

  it('refuses damaged route data from the network', () => {
    expect(() => routeFromShared('x', 'nope')).toThrow(/missing or damaged/);
    expect(() => routeFromShared('x', [[0, 0, 0]])).toThrow(/missing or damaged/);
    expect(() => routeFromShared('x', [[0, 0, 0], [0, 'a', 0]])).toThrow(/damaged/);
    expect(() => routeFromShared('x', [[0, 0, 0], [95, 0, 0]])).toThrow(/invalid coordinates/);
    expect(routeFromShared('  ', [[0, 0, 0], [0, 0.001, 0]]).name).toBe('Room route');
  });
});

describe('rider messages from other browsers', () => {
  const good = { id: 'abc', name: ' Vasu ', status: 'riding', distance: 1200, speed: 8, power: 210, wkg: 2.3, heartRate: 150 };

  it('accepts a valid state and tidies it', () => {
    expect(parseRiderState(good)).toEqual({ ...good, name: 'Vasu' });
  });

  it('clamps silly numbers and strips control characters from names', () => {
    const s = parseRiderState({ ...good, power: 99_999, speed: -3, heartRate: 'x', name: 'A\u0000B'.padEnd(80, 'c') });
    expect(s).toMatchObject({ power: 3000, speed: 0, heartRate: null });
    expect(s!.name).toHaveLength(40);
    expect(s!.name.startsWith('AB')).toBe(true);
  });

  it('rejects messages that are not rider states', () => {
    expect(parseRiderState(null)).toBeNull();
    expect(parseRiderState({ ...good, id: 5 })).toBeNull();
    expect(parseRiderState({ ...good, status: 'flying' })).toBeNull();
    expect(parseRiderState({ ...good, distance: Number.NaN })).toBeNull();
  });

  it('reads presence members', () => {
    expect(parseMember({ id: 'a', name: '', host: true })).toEqual({ id: 'a', name: 'Rider', host: true });
    expect(parseMember({ id: 'a', name: 'B', host: 'yes' })).toEqual({ id: 'a', name: 'B', host: false });
    expect(parseMember({ name: 'no id' })).toBeNull();
    // Keep-together only counts when it comes from the host.
    expect(parseMember({ id: 'h', name: 'H', host: true, together: true })).toEqual({ id: 'h', name: 'H', host: true, together: true });
    expect(parseMember({ id: 'g', name: 'G', host: false, together: true })).toEqual({ id: 'g', name: 'G', host: false });
  });
});

describe('describeGap', () => {
  it('says how far ahead or behind, in distance and time at my speed', () => {
    expect(describeGap(1120, 1000, 10)).toBe('+120 m · 12 s');
    expect(describeGap(880, 1000, 10)).toBe('−120 m · 12 s');
    expect(describeGap(1003, 1000, 10)).toBe('together');
    expect(describeGap(3500, 1000, 10)).toBe('+2.50 km · 4:10');
    expect(describeGap(1500, 1000, 0)).toBe('+500 m');
  });
});
