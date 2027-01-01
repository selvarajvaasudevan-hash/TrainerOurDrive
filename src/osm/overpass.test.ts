import { describe, expect, it, vi } from 'vitest';
import { OverpassError, backoffMs, fetchOverpass, overpassQuery } from './overpass';

const ok = (body: unknown = { elements: [] }) => new Response(JSON.stringify(body), { status: 200 });
const status = (s: number, headers: Record<string, string> = {}) => new Response('', { status: s, headers });
const noSleep = () => Promise.resolve();
const EP = ['https://a.example/api', 'https://b.example/api'];

describe('overpass query', () => {
  it('asks for the features the street view draws, with geometry', () => {
    const q = overpassQuery({ south: 1, west: 2, north: 3, east: 4 });
    for (const w of ['building', 'highway', 'natural', 'tree_row', 'street_lamp', 'traffic_signals', 'crossing', 'shop', 'landuse', 'leisure', 'waterway', 'railway']) expect(q).toContain(w);
    expect(q).toContain('out geom;');
    expect(q).toContain('(1.000000,2.000000,3.000000,4.000000)');
  });
});

describe('fetching from overpass', () => {
  it('returns the answer', async () => {
    const f = vi.fn().mockResolvedValue(ok({ elements: [{ type: 'node', id: 1 }] }));
    const json = await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep });
    expect(json.elements).toHaveLength(1);
    expect(f.mock.calls[0]![0]).toContain('https://a.example/api?data=');
  });

  it('retries on the other server after 429 and 504', async () => {
    const f = vi.fn().mockResolvedValueOnce(status(429)).mockResolvedValueOnce(status(504)).mockResolvedValueOnce(ok());
    const sleeps: number[] = [];
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms) });
    expect(f).toHaveBeenCalledTimes(3);
    expect(f.mock.calls[1]![0]).toContain('b.example');
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]!).toBeGreaterThan(sleeps[0]! - 1);
  });

  it('remembers the server that worked', async () => {
    const preferred = { index: 0 };
    const f = vi.fn().mockResolvedValueOnce(status(502)).mockImplementation(async () => ok());
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep, preferred });
    expect(preferred.index).toBe(1);
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep, preferred });
    expect(f.mock.calls[2]![0]).toContain('b.example');
  });

  it('retries a partial answer, and a thrown network error', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok({ elements: [], remark: 'runtime error: Query timed out' }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok());
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('gives up after the attempts, with an OverpassError', async () => {
    const f = vi.fn().mockImplementation(async () => status(504));
    await expect(fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep, attempts: 3 })).rejects.toBeInstanceOf(OverpassError);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('does not retry a bad request', async () => {
    const f = vi.fn().mockImplementation(async () => status(400));
    await expect(fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep })).rejects.toBeInstanceOf(OverpassError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('waits longer after each failure and obeys Retry-After', () => {
    expect(backoffMs(429, 2, null)).toBeGreaterThan(backoffMs(429, 1, null));
    expect(backoffMs(504, 1, null)).toBeGreaterThan(0);
    expect(backoffMs(429, 1, 7)).toBe(7000);
    expect(backoffMs(429, 20, null)).toBeLessThanOrEqual(30_000);
  });

  it('stops when cancelled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const f = vi.fn();
    await expect(fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep, signal: ctl.signal })).rejects.toThrow(/cancel/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('a server that is rate limiting', () => {
  const busyPage = () => new Response('<html><body><h1>429 Too Many Requests</h1></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });

  it('treats a 200 that is a web page as "busy": waits 5, 10, 20 s and moves to the next server', async () => {
    const urls: string[] = [];
    const f = vi.fn(async (url: string) => {
      urls.push(url);
      return urls.length <= 3 ? busyPage() : ok({ elements: [{ type: 'node', id: 1 }] });
    });
    const sleeps: number[] = [];
    const json = await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms), attempts: 5 });
    expect(json.elements).toHaveLength(1);
    expect(sleeps).toEqual([5000, 10_000, 20_000]);
    expect(urls[0]).toContain('a.example');
    expect(urls[1]).toContain('b.example');
  });

  it('notices a page by its first character even when the type is wrong, and honours Retry-After', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('<!DOCTYPE html>busy', { status: 200, headers: { 'content-type': 'application/json', 'retry-after': '7' } }))
      .mockResolvedValue(ok());
    const sleeps: number[] = [];
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms) });
    expect(sleeps).toEqual([7000]);
  });

  it('gives up with a "busy" error when every try was a page', async () => {
    const f = vi.fn(async () => busyPage());
    await expect(fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep, attempts: 3 })).rejects.toThrow(/busy/);
  });

  it('asks for JSON', async () => {
    const f = vi.fn().mockResolvedValue(ok());
    await fetchOverpass('q', { endpoints: EP, fetchImpl: f as unknown as typeof fetch, sleep: noSleep });
    expect(f.mock.calls[0]![1].headers.Accept).toBe('application/json');
  });
});

