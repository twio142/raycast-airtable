/**
 * Rate limiter, adapted from pocketcasts' `createLimiter` (which bounds concurrency): here at most
 * `perWindow` tasks may start within any `windowMs`; the rest wait in FIFO order. `pause` holds every
 * queued and future task back, e.g. for the 30 seconds Airtable blocks a client after a `429`.
 */
export function createRateLimiter(perWindow: number, windowMs = 1000) {
  const starts: number[] = [];
  const queue: (() => void)[] = [];
  let pausedUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pump = () => {
    timer = undefined;
    while (queue.length) {
      const now = Date.now();
      while (starts.length && now - starts[0] >= windowMs) starts.shift();
      let wait = pausedUntil - now;
      if (wait <= 0 && starts.length >= perWindow)
        wait = starts[0] + windowMs - now;
      if (wait > 0) {
        timer = setTimeout(pump, wait);
        return;
      }
      starts.push(now);
      queue.shift()?.();
    }
  };

  function limit<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        task().then(resolve, reject);
      });
      if (!timer)
        pump();
    });
  }

  limit.pause = (ms: number) => {
    pausedUntil = Math.max(pausedUntil, Date.now() + ms);
    if (timer)
      clearTimeout(timer);
    timer = undefined;
    if (queue.length)
      pump();
  };

  return limit;
}
