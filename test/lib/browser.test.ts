import { Buffer } from 'node:buffer';
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFrontmostBrowserTab } from '../../src/lib/browser';
import { getFrontmostApplication } from '../mocks/raycast-api';

const cp = vi.hoisted(() => ({
  spawn: vi.fn(),
}));
vi.mock('child_process', () => ({
  spawn: cp.spawn,
  default: { spawn: cp.spawn },
}));

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn();
}

/** Make the next spawn print `stdout` / `stderr` and close with `code`. */
function nextRun(opts: { stdout?: string | string[], stderr?: string, code?: number, error?: Error, hang?: boolean }) {
  const child = new FakeChild();
  cp.spawn.mockImplementationOnce(() => {
    queueMicrotask(() => {
      if (opts.hang)
        return;
      if (opts.error) {
        child.emit('error', opts.error);
        return;
      }
      for (const chunk of [opts.stdout ?? []].flat()) child.stdout.emit('data', Buffer.from(chunk));
      if (opts.stderr)
        child.stderr.emit('data', Buffer.from(opts.stderr));
      child.emit('exit', opts.code ?? 0);
      child.emit('close', opts.code ?? 0);
    });
    return child;
  });
  return child;
}

function frontmost(bundleId: string | undefined, name = 'Browser') {
  getFrontmostApplication.mockResolvedValueOnce({ name, bundleId, path: `/Applications/${name}.app` } as never);
}

beforeEach(() => {
  cp.spawn.mockReset();
});

const SAFARI = ['com.apple.Safari', 'com.apple.SafariTechnologyPreview'];
const CHROMIUM = [
  'com.google.Chrome',
  'com.google.Chrome.beta',
  'com.google.Chrome.canary',
  'org.chromium.Chromium',
  'com.brave.Browser',
  'com.microsoft.edgemac',
  'company.thebrowser.Browser',
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
];

describe('getFrontmostBrowserTab', () => {
  it.each(SAFARI)('uses "current tab" and "name" for %s', async (bundleId) => {
    frontmost(bundleId, 'Safari');
    nextRun({ stdout: 'https://example.com/a\nA Title\n' });
    await expect(getFrontmostBrowserTab()).resolves.toEqual({
      url: 'https://example.com/a',
      title: 'A Title',
      browser: 'Safari',
    });
    const [cmd, args] = cp.spawn.mock.calls[0];
    expect(cmd).toBe('/usr/bin/osascript');
    expect(args[0]).toBe('-e');
    expect(args[1]).toContain(`tell application id "${bundleId}"`);
    expect(args[1]).toContain('set t to current tab of front window');
    expect(args[1]).toContain('(URL of t) & linefeed & (name of t)');
  });

  it.each(CHROMIUM)('uses "active tab" and "title" for %s', async (bundleId) => {
    frontmost(bundleId, 'Chromium-ish');
    nextRun({ stdout: 'https://example.com/b\nB\n' });
    await expect(getFrontmostBrowserTab()).resolves.toMatchObject({ url: 'https://example.com/b', title: 'B' });
    const script = cp.spawn.mock.calls[0][1][1] as string;
    expect(script).toContain(`tell application id "${bundleId}"`);
    expect(script).toContain('set t to active tab of front window');
    expect(script).toContain('(URL of t) & linefeed & (title of t)');
  });

  it.each(['org.mozilla.firefox', 'com.apple.finder', 'com.example.Unknown'])(
    'returns undefined without running osascript for %s',
    async (bundleId) => {
      frontmost(bundleId);
      await expect(getFrontmostBrowserTab()).resolves.toBeUndefined();
      expect(cp.spawn).not.toHaveBeenCalled();
    },
  );

  it('returns undefined when the frontmost app has no bundle ID', async () => {
    frontmost(undefined);
    await expect(getFrontmostBrowserTab()).resolves.toBeUndefined();
    expect(cp.spawn).not.toHaveBeenCalled();
  });

  it('joins output split across several chunks', async () => {
    frontmost('com.google.Chrome', 'Chrome');
    nextRun({
      stdout: ['https://exa', 'mple.com/c\nTi', 'tle\n'],
    });
    await expect(getFrontmostBrowserTab()).resolves.toEqual({
      url: 'https://example.com/c',
      title: 'Title',
      browser: 'Chrome',
    });
  });

  it('leaves title undefined when the tab has none', async () => {
    frontmost('com.apple.Safari', 'Safari');
    nextRun({ stdout: 'https://example.com/\n\n' });
    await expect(getFrontmostBrowserTab()).resolves.toEqual({
      url: 'https://example.com/',
      title: undefined,
      browser: 'Safari',
    });
  });

  it('trims the URL and title', async () => {
    frontmost('com.apple.Safari', 'Safari');
    nextRun({ stdout: '  https://example.com/d  \n  Spaced Title  \n' });
    await expect(getFrontmostBrowserTab()).resolves.toMatchObject({ url: 'https://example.com/d', title: 'Spaced Title' });
  });

  it('throws when there is no URL', async () => {
    frontmost('com.apple.Safari', 'Safari');
    nextRun({ stdout: '\n' });
    await expect(getFrontmostBrowserTab()).rejects.toThrow('Safari has no open tab');
  });

  it('throws with osascript\'s stderr on a non-zero exit', async () => {
    frontmost('com.google.Chrome', 'Chrome');
    nextRun({ stderr: 'execution error: Not authorised to send Apple events to Chrome. (-1743)\n', code: 1 });
    await expect(getFrontmostBrowserTab()).rejects.toThrow('Not authorised to send Apple events to Chrome. (-1743)');
  });

  it('throws a generic message on a non-zero exit without stderr', async () => {
    frontmost('com.google.Chrome', 'Chrome');
    nextRun({ code: 2 });
    await expect(getFrontmostBrowserTab()).rejects.toThrow('osascript exited with 2');
  });

  it('throws when osascript cannot be spawned', async () => {
    frontmost('com.google.Chrome', 'Chrome');
    nextRun({
      error: new Error('spawn ENOENT'),
    });
    await expect(getFrontmostBrowserTab()).rejects.toThrow('spawn ENOENT');
  });

  it('kills osascript and throws after 5 seconds', async () => {
    vi.useFakeTimers();
    frontmost('com.apple.Safari', 'Safari');
    const child = nextRun({ hang: true });
    const p = getFrontmostBrowserTab();
    const assertion = expect(p).rejects.toThrow('osascript timed out');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(child.kill).toHaveBeenCalled();
  });
});
