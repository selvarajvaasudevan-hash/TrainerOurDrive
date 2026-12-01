import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandQueue } from './commandQueue';

describe('CommandQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = (onError = vi.fn()) => new CommandQueue({ minIntervalMs: 1000, onError });

  it('runs the first job at once and spaces the next by the interval', async () => {
    const q = make();
    const ran: string[] = [];
    q.push('a', async () => void ran.push('a'));
    q.push('b', async () => void ran.push('b'));
    await vi.advanceTimersByTimeAsync(0);
    expect(ran).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(999);
    expect(ran).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(1);
    expect(ran).toEqual(['a', 'b']);
  });

  it('keeps only the newest job for a key that is still waiting', async () => {
    const q = make();
    const sent: number[] = [];
    q.push('setup', async () => void sent.push(0));
    for (const grade of [1, 2, 3, 4]) q.push('target', async () => void sent.push(grade));
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual([0, 4]);
  });

  it('reports a failing job and carries on', async () => {
    const onError = vi.fn();
    const q = make(onError);
    const ran: string[] = [];
    q.push('bad', async () => {
      throw new Error('boom');
    });
    q.push('good', async () => void ran.push('good'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onError).toHaveBeenCalledWith('bad', expect.any(Error));
    expect(ran).toEqual(['good']);
  });

  it('holds every job until a set time, even one already waiting, the newest per key winning', async () => {
    const q = make();
    const ran: string[] = [];
    q.push('first', async () => void ran.push('first'));
    await vi.advanceTimersByTimeAsync(0);
    q.push('target', async () => void ran.push('grade 1')); // waits ~1 s for the interval
    await vi.advanceTimersByTimeAsync(200);
    q.holdUntil(Date.now() + 3000); // at 200 ms, while it is already sleeping: hold until 3200 ms
    q.push('target', async () => void ran.push('grade 2'));
    await vi.advanceTimersByTimeAsync(2900); // 3100 ms: still held
    expect(ran).toEqual(['first']);
    await vi.advanceTimersByTimeAsync(200); // 3300 ms
    expect(ran).toEqual(['first', 'grade 2']);
  });

  it('cancels a waiting job', async () => {
    const q = make();
    const ran: string[] = [];
    q.push('a', async () => void ran.push('a'));
    q.push('b', async () => void ran.push('b'));
    q.cancel('b');
    await vi.advanceTimersByTimeAsync(2000);
    expect(ran).toEqual(['a']);
  });

  it('resolves whenIdle after the last job, and drops everything on dispose', async () => {
    const q = make();
    const ran: string[] = [];
    q.push('a', async () => void ran.push('a'));
    q.push('b', async () => void ran.push('b'));
    const idle = vi.fn();
    void q.whenIdle().then(idle);
    await vi.advanceTimersByTimeAsync(0);
    expect(idle).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(idle).toHaveBeenCalled();

    q.dispose();
    q.push('c', async () => void ran.push('c'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(ran).toEqual(['a', 'b']);
  });
});
