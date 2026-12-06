import type { AirtableRecord } from '../../src/lib/airtable';
import type { Snapshot } from '../../src/lib/storage';
import type { SeenRequest } from '../helpers';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BASE,
  deferred,
  link,
  linkRecord,
  list,
  listRecord,
  mockAirtable,
  snapshot,
  tempSupportPath,
} from '../helpers';
import { openExtensionPreferences, toasts } from '../mocks/raycast-api';

type Hooks = typeof import('../../src/lib/hooks');
type Storage = typeof import('../../src/lib/storage');

let hooks: Hooks;
let storage: Storage;
let dir: string;
let cleanup: () => Promise<void>;

const MIN = 60_000;
const HOUR = 60 * MIN;

/** A fake Airtable base behind `fetch`. */
function serve(server: {
  links?: AirtableRecord[]
  lists?: AirtableRecord[]
  /** Respond with this status to every request. */
  status?: number
  /** Hold the full-field Links read until this resolves. */
  gate?: Promise<void>
}) {
  return mockAirtable(async (req: SeenRequest) => {
    if (server.status) {
      return {
        status: server.status,
        body: {
          error: { type: 'X', message: `fail ${server.status}` },
        },
      };
    }
    if (req.path === `/meta/bases/${BASE}/tables`) {
      return {
        body: {
          tables: [
            {
              name: 'Links',
              fields: [
                {
                  name: 'Category',
                  options: {
                    choices: [
                      { name: 'Article' },
                    ],
                  },
                },
                {
                  name: 'Tags',
                  options: {
                    choices: [
                      { name: 'server-tag' },
                    ],
                  },
                },
              ],
            },
          ],
        },
      };
    }
    const records = req.path.endsWith('/Links')
      ? server.links ?? []
      : server.lists ?? [];
    const fields = req.url.searchParams.getAll('fields[]');
    if (fields.length === 1 && fields[0] === 'Name') {
      return {
        body: {
          records: records.map(r => ({
            ...r,
            fields: { Name: r.fields.Name },
          })),
        },
      };
    }
    if (req.path.endsWith('/Links') && server.gate)
      await server.gate;
    return {
      body: { records },
    };
  });
}

const reads = (seen: SeenRequest[]) => seen.filter(r => r.method === 'GET' && !r.path.startsWith('/meta'));
const fullReads = (seen: SeenRequest[]) => reads(seen).filter(r => r.url.searchParams.getAll('fields[]').length > 1);
const scans = (seen: SeenRequest[]) => reads(seen).filter(r => r.url.searchParams.getAll('fields[]').join() === 'Name');

async function filesOnDisk(): Promise<Snapshot> {
  const read = async (name: string) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
  return { links: await read('links.json'), lists: await read('lists.json'), meta: await read('meta.json') };
}

beforeEach(async () => {
  ({ dir, cleanup } = await tempSupportPath());
  // Fresh module state (in-memory snapshot, sync flags, rate limiter) per test, like a new command run.
  vi.resetModules();
  hooks = await import('../../src/lib/hooks');
  storage = await import('../../src/lib/storage');
});

afterEach(async () => {
  await cleanup();
});

describe('first run', () => {
  it('fetches everything without a filter and writes the files', async () => {
    const { seen } = serve({
      links: [
        linkRecord('recTEST1', {
          Lists: ['recLIST1'],
        }),
      ],
      lists: [
        listRecord('recLIST1'),
      ],
    });
    const before = Date.now();
    await hooks.loadAndSyncIfStale();
    expect(fullReads(seen)).toHaveLength(2);
    expect(reads(seen).every(r => !r.url.searchParams.has('filterByFormula'))).toBe(true);
    expect(scans(seen)).toHaveLength(0);

    const s = hooks.getSnapshot();
    expect(s.links.links.map(l => l.id)).toEqual(['recTEST1']);
    expect(s.lists.lists.map(l => l.id)).toEqual(['recLIST1']);
    expect(s.meta.tags).toEqual(['server-tag']);
    expect(s.links.syncedAt).toBeGreaterThanOrEqual(before);
    expect(s.meta.fullScanAt).toBe(s.meta.syncedAt);
    expect(await filesOnDisk()).toEqual(JSON.parse(JSON.stringify(s)));
  });
});

describe('staleness', () => {
  it('does not sync when the cache is fresh', async () => {
    const now = Date.now();
    await storage.writeSnapshot(snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: now - 4 * MIN,
      fullScanAt: now,
    }));
    const { fn } = serve({});
    await hooks.loadAndSyncIfStale();
    expect(fn).not.toHaveBeenCalled();
    expect(hooks.getSnapshot().links.links.map(l => l.id)).toEqual(['recTEST1']);
  });

  it('syncs incrementally (60 s overlap) when older than 5 minutes and merges by ID', async () => {
    const now = Date.now();
    const syncedAt = now - 6 * MIN;
    await storage.writeSnapshot(snapshot({
      links: [
        link('recTEST1'),
        link('recTEST2', { name: 'old name' }),
      ],
      lists: [
        list('recLIST1'),
      ],
      syncedAt,
      fullScanAt: now - HOUR,
    }));
    const { seen } = serve({
      links: [
        linkRecord('recTEST2', { Name: 'new name' }),
        linkRecord('recTEST3'),
      ],
    });
    await hooks.loadAndSyncIfStale();

    const expected = `IS_AFTER(LAST_MODIFIED_TIME(), '${new Date(syncedAt - MIN).toISOString()}')`;
    expect(fullReads(seen).map(r => r.url.searchParams.get('filterByFormula'))).toEqual([expected, expected]);
    expect(scans(seen)).toHaveLength(0);

    const s = hooks.getSnapshot();
    expect(s.links.links.map(l => [l.id, l.name])).toEqual([
      ['recTEST1', 'Name recTEST1'],
      ['recTEST2', 'new name'],
      ['recTEST3', 'Name recTEST3'],
    ]);
    expect(s.lists.lists.map(l => l.id)).toEqual(['recLIST1']);
    expect(s.meta.fullScanAt).toBe(now - HOUR);
    expect(s.links.syncedAt).toBeGreaterThanOrEqual(now);
    expect((await filesOnDisk()).links.links).toHaveLength(3);
  });
});

describe('deletion scan', () => {
  it('runs once fullScanAt is older than 24 h and drops records gone from Airtable', async () => {
    const now = Date.now();
    await storage.writeSnapshot(snapshot({
      links: [
        link('recTEST1'),
        link('recGONE'),
      ],
      lists: [
        list('recLIST1'),
        list('recLISTGONE'),
      ],
      syncedAt: now - 6 * MIN,
      fullScanAt: now - 25 * HOUR,
    }));
    const { seen } = serve({
      links: [
        linkRecord('recTEST1'),
      ],
      lists: [
        listRecord('recLIST1'),
      ],
    });
    await hooks.loadAndSyncIfStale();
    expect(scans(seen)).toHaveLength(2);
    const s = hooks.getSnapshot();
    expect(s.links.links.map(l => l.id)).toEqual(['recTEST1']);
    expect(s.lists.lists.map(l => l.id)).toEqual(['recLIST1']);
    expect(s.meta.fullScanAt).toBeGreaterThanOrEqual(now);
  });

  it('runs on refresh even when fresh, and shows a success toast', async () => {
    const now = Date.now();
    await storage.writeSnapshot(snapshot({
      links: [
        link('recGONE'),
      ],
      syncedAt: now,
      fullScanAt: now,
    }));
    const { seen } = serve({});
    await hooks.sync('refresh');
    expect(scans(seen)).toHaveLength(2);
    expect(hooks.getSnapshot().links.links).toEqual([]);
    expect(toasts[0]).toMatchObject({ style: 'SUCCESS', title: 'Synced' });
  });
});

describe('rebuild', () => {
  it('fetches everything without a filter and replaces the cache', async () => {
    const now = Date.now();
    await storage.writeSnapshot(snapshot({
      links: [
        link('recOLD'),
        link('recTEST1', { name: 'stale' }),
      ],
      syncedAt: now,
      fullScanAt: now,
    }));
    const { seen } = serve({
      links: [
        linkRecord('recTEST1', { Name: 'fresh' }),
      ],
    });
    await hooks.sync('rebuild');
    expect(fullReads(seen)).toHaveLength(2);
    expect(reads(seen).every(r => !r.url.searchParams.has('filterByFormula'))).toBe(true);
    expect(hooks.getSnapshot().links.links.map(l => [l.id, l.name])).toEqual([
      ['recTEST1', 'fresh'],
    ]);
    expect((await filesOnDisk()).links.links.map((l: { id: string }) => l.id)).toEqual(['recTEST1']);
    expect(toasts.at(-1)).toMatchObject({ style: 'SUCCESS', title: 'Cache rebuilt' });
  });
});

describe('failed sync', () => {
  it('leaves the cache in memory and on disk untouched and shows a failure toast', async () => {
    const now = Date.now();
    const before = snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: now - HOUR,
      fullScanAt: now - HOUR,
    });
    await storage.writeSnapshot(before);
    serve({ status: 503 });
    await expect(hooks.loadAndSyncIfStale()).resolves.toBeUndefined();
    expect(hooks.getSnapshot()).toEqual(before);
    expect(await filesOnDisk()).toEqual(before);
    expect(toasts.at(-1)).toMatchObject({ style: 'FAILURE', title: 'Couldn\'t sync with Airtable' });
  });

  it('a network error also leaves the cache untouched', async () => {
    const before = snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: 1,
      fullScanAt: 1,
    });
    await storage.writeSnapshot(before);
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('offline');
    }));
    await hooks.sync('refresh');
    expect(hooks.getSnapshot()).toEqual(before);
    expect(await filesOnDisk()).toEqual(before);
    expect(toasts.at(-1)).toMatchObject({ style: 'FAILURE', message: 'Network error: offline' });
    // The animated "Syncing…" toast was hidden.
    expect(toasts[0].hide).toHaveBeenCalled();
  });

  it('an auth failure offers "Open Extension Preferences"', async () => {
    serve({ status: 401 });
    await hooks.sync('auto');
    const t = toasts.at(-1)!;
    expect(t).toMatchObject({ style: 'FAILURE', title: 'Airtable rejected the token or base ID' });
    expect(t.primaryAction?.title).toBe('Open Extension Preferences');
    t.primaryAction!.onAction();
    expect(openExtensionPreferences).toHaveBeenCalled();
  });

  it('does not retry an automatic sync that failed in the same run', async () => {
    const { fn } = serve({ status: 500 });
    await hooks.loadAndSyncIfStale();
    const calls = fn.mock.calls.length;
    await hooks.loadAndSyncIfStale();
    expect(fn.mock.calls.length).toBe(calls);
  });
});

describe('concurrency', () => {
  it('local writes and deletions during a sync are not undone by it', async () => {
    const now = Date.now();
    await storage.writeSnapshot(snapshot({
      links: [
        link('recTEST1', { name: 'v1' }),
        link('recTEST2'),
      ],
      syncedAt: now - HOUR,
      fullScanAt: now - HOUR,
    }));
    const gate = deferred<void>();
    serve({
      // The server's view as of when the sync read it: old name, recTEST2 still there.
      links: [
        linkRecord('recTEST1', { Name: 'v1 (server, older)' }),
        linkRecord('recTEST2'),
      ],
      gate: gate.promise,
    });
    const running = hooks.sync('auto');
    await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(0));

    await hooks.patchCache(s => ({
      ...s,
      links: {
        ...s.links,
        links: s.links.links.map(l => (l.id === 'recTEST1'
          ? { ...l, name: 'v2 (local)' }
          : l)),
      },
    }), {
      written: ['recTEST1'],
    });
    await hooks.patchCache(s => ({
      ...s,
      links: {
        ...s.links,
        links: [
          ...s.links.links.filter(l => l.id !== 'recTEST2'),
          link('recNEW'),
        ],
      },
    }), {
      deleted: ['recTEST2'],
      written: ['recNEW'],
    });

    gate.resolve();
    await running;
    const names = hooks.getSnapshot().links.links.map(l => [l.id, l.name]);
    expect(names).toEqual([
      ['recTEST1', 'v2 (local)'],
      ['recNEW', 'Name recNEW'],
    ]);
    expect((await filesOnDisk()).links.links.map((l: { id: string }) => l.id)).toEqual(['recTEST1', 'recNEW']);
  });

  it('an automatic sync joins one that is already running', async () => {
    const { seen } = serve({});
    await Promise.all([
      hooks.sync('auto'),
      hooks.sync('auto'),
      hooks.loadAndSyncIfStale(),
    ]);
    expect(fullReads(seen)).toHaveLength(2);
  });

  it('a refresh requested during a sync runs after it', async () => {
    const gate = deferred<void>();
    const { seen } = serve({ gate: gate.promise });
    const first = hooks.sync('auto');
    const second = hooks.sync('refresh');
    await vi.waitFor(() => expect(fullReads(seen)).toHaveLength(2));
    expect(scans(seen)).toHaveLength(0);
    gate.resolve();
    await Promise.all([first, second]);
    expect(fullReads(seen)).toHaveLength(4);
    expect(scans(seen)).toHaveLength(2);
  });
});

describe('patchCache', () => {
  it('updates the snapshot, persists it and leaves syncedAt alone', async () => {
    const s0 = snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: 1234,
      fullScanAt: 1234,
    });
    await storage.writeSnapshot(s0);
    await hooks.patchCache(s => ({
      ...s,
      links: { ...s.links, links: [] },
    }));
    expect(hooks.getSnapshot().links).toEqual({ syncedAt: 1234, links: [] });
    expect((await filesOnDisk()).links).toEqual({ syncedAt: 1234, links: [] });
  });
});
