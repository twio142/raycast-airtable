import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '../../src/lib/limit';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

/** Queue `n` tasks; returns the times (ms since start) at which each one started. */
function queue(limit: ReturnType<typeof createRateLimiter>, n: number) {
  const t0 = Date.now();
  const started: number[] = [];
  const done = Array.from({ length: n }, (_, i) =>
    limit(async () => {
      started[i] = Date.now() - t0;
      return i;
    }));
  return { started, done };
}

describe('createRateLimiter', () => {
  it('starts at most 5 tasks per second, in FIFO order', async () => {
    const limit = createRateLimiter(5, 1000);
    const { started, done } = queue(limit, 12);
    await vi.advanceTimersByTimeAsync(0);
    expect(started.filter(t => t !== undefined)).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(999);
    expect(started.filter(t => t !== undefined)).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(started.filter(t => t !== undefined)).toHaveLength(10);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await Promise.all(done)).toEqual([
      ...Array.from({ length: 12 }).keys(),
    ]);
    expect(started).toEqual([
      0,
      0,
      0,
      0,
      0,
      1000,
      1000,
      1000,
      1000,
      1000,
      2000,
      2000,
    ]);
  });

  it('never has more than 5 starts in any 1-second window with staggered arrivals', async () => {
    const limit = createRateLimiter(5, 1000);
    const starts: number[] = [];
    const all: Promise<unknown>[] = [];
    for (let i = 0; i < 30; i++) {
      all.push(limit(async () => {
        starts.push(Date.now());
      }));
      await vi.advanceTimersByTimeAsync(130);
    }
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all(all);
    expect(starts).toHaveLength(30);
    for (const s of starts)
      expect(starts.filter(x => x >= s && x < s + 1000).length).toBeLessThanOrEqual(5);
  });

  it('passes results and rejections through', async () => {
    const limit = createRateLimiter(5, 1000);
    await expect(limit(async () => 42)).resolves.toBe(42);
    await expect(limit(async () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
  });

  it('counts starts, not completions: a slow task does not block the next ones', async () => {
    const limit = createRateLimiter(2, 1000);
    let fastDone = false;
    void limit(() => new Promise(() => {}));
    await limit(async () => {
      fastDone = true;
    });
    expect(fastDone).toBe(true);
  });

  it('pause holds queued and future tasks until it ends', async () => {
    const limit = createRateLimiter(5, 1000);
    limit.pause(30_000);
    const { started } = queue(limit, 2);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(started.filter(t => t !== undefined)).toHaveLength(0);
    const late = queue(limit, 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toEqual([30_000, 30_000]);
    expect(late.started).toEqual([1]);
  });

  it('pause while tasks are waiting for the window extends their wait', async () => {
    const limit = createRateLimiter(1, 1000);
    const { started } = queue(limit, 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual([0]);
    limit.pause(5_000);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(started[1]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(started[1]).toBe(5_000);
  });

  it('a shorter pause never shortens a longer one', async () => {
    const limit = createRateLimiter(5, 1000);
    limit.pause(10_000);
    limit.pause(1_000);
    const { started } = queue(limit, 1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(started[0]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(started[0]).toBe(10_000);
  });
});
