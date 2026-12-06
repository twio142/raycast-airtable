import type { SyncResult } from '../../src/lib/sync';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_FIELDS, LINKS_TABLE, LIST_FIELDS, LISTS_TABLE } from '../../src/lib/airtable';
import {
  applySync,
  fetchSync,
  FULL_SCAN_AFTER_MS,
  isStale,
  mergeById,
  modifiedSinceFormula,
  OVERLAP_MS,
  STALE_AFTER_MS,
} from '../../src/lib/sync';
import { link, linkRecord, list, listRecord, snapshot } from '../helpers';

const api = vi.hoisted(() => ({
  listRecords: vi.fn(),
  fetchChoices: vi.fn(),
}));

vi.mock('../../src/lib/airtable', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/airtable')>();
  return { ...actual, listRecords: api.listRecords, fetchChoices: api.fetchChoices };
});

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const MIN = 60_000;

beforeEach(() => {
  api.listRecords.mockReset();
  api.fetchChoices.mockReset();
  api.fetchChoices.mockResolvedValue({
    categories: ['Article'],
    tags: ['t1'],
  });
});

describe('isStale', () => {
  it('is stale when any file has never synced', () => {
    expect(isStale(snapshot(), NOW)).toBe(true);
    const s = snapshot({ syncedAt: NOW });
    s.meta.syncedAt = null;
    expect(isStale(s, NOW)).toBe(true);
  });

  it('is fresh up to 5 minutes and stale after', () => {
    expect(STALE_AFTER_MS).toBe(5 * MIN);
    expect(isStale(snapshot({ syncedAt: NOW - 5 * MIN }), NOW)).toBe(false);
    expect(isStale(snapshot({ syncedAt: NOW - 5 * MIN - 1 }), NOW)).toBe(true);
    expect(isStale(snapshot({ syncedAt: NOW - MIN }), NOW)).toBe(false);
  });

  it('uses the oldest of the three sync times', () => {
    const s = snapshot({ syncedAt: NOW });
    s.lists.syncedAt = NOW - 6 * MIN;
    expect(isStale(s, NOW)).toBe(true);
  });
});

describe('modifiedSinceFormula', () => {
  it('filters on LAST_MODIFIED_TIME() with a 60 s overlap', () => {
    expect(OVERLAP_MS).toBe(MIN);
    expect(modifiedSinceFormula(NOW)).toBe('IS_AFTER(LAST_MODIFIED_TIME(), \'2026-06-01T11:59:00.000Z\')');
  });
});

describe('fetchSync', () => {
  const linkRecs = [
    linkRecord('recTEST1', {
      Tags: ['a'],
    }),
    linkRecord('recTEST2'),
  ];
  const listRecs = [
    listRecord('recLIST1'),
  ];

  function serve(opts: { ids?: { links: string[], lists: string[] } } = {}) {
    api.listRecords.mockImplementation(async (table: string, o: { fields: string[] }) => {
      if (o.fields.length === 1 && o.fields[0] === 'Name') {
        const ids = table === LINKS_TABLE
          ? opts.ids?.links ?? []
          : opts.ids?.lists ?? [];
        return ids.map(id => ({
          id,
          createdTime: '',
          fields: { Name: id },
        }));
      }
      return table === LINKS_TABLE
        ? linkRecs
        : listRecs;
    });
  }

  const calls = () => api.listRecords.mock.calls as [string, { fields: string[], filterByFormula?: string }][];

  it('first run: fetches everything without a filter and no separate ID scan', async () => {
    serve();
    const r = await fetchSync(snapshot(), 'auto', NOW);
    expect(calls()).toEqual([
      [
        LINKS_TABLE,
        { fields: LINK_FIELDS, filterByFormula: undefined },
      ],
      [
        LISTS_TABLE,
        { fields: LIST_FIELDS, filterByFormula: undefined },
      ],
    ]);
    expect(r.full).toBe(true);
    expect(r.startedAt).toBe(NOW);
    expect(r.links.map(l => l.id)).toEqual(['recTEST1', 'recTEST2']);
    expect(r.links[0].tags).toEqual(['a']);
    expect(r.lists.map(l => l.id)).toEqual(['recLIST1']);
    expect(r.linkIds).toEqual(new Set(['recTEST1', 'recTEST2']));
    expect(r.listIds).toEqual(new Set(['recLIST1']));
    expect(r.categories).toEqual(['Article']);
    expect(r.tags).toEqual(['t1']);
  });

  it('is a full fetch when only one table has never synced', async () => {
    serve();
    const s = snapshot({ syncedAt: NOW - 10 * MIN, fullScanAt: NOW });
    s.lists.syncedAt = null;
    const r = await fetchSync(s, 'auto', NOW);
    expect(r.full).toBe(true);
    expect(calls().every(([, o]) => o.filterByFormula === undefined)).toBe(true);
  });

  it('incremental: filters each table by its own syncedAt minus 60 s, no ID scan within 24 h', async () => {
    serve();
    const s = snapshot({ syncedAt: NOW - 10 * MIN, fullScanAt: NOW - 23 * 60 * MIN });
    s.lists.syncedAt = NOW - 20 * MIN;
    const r = await fetchSync(s, 'auto', NOW);
    expect(r.full).toBe(false);
    expect(calls()).toEqual([
      [
        LINKS_TABLE,
        {
          fields: LINK_FIELDS,
          filterByFormula: modifiedSinceFormula(NOW - 10 * MIN),
        },
      ],
      [
        LISTS_TABLE,
        {
          fields: LIST_FIELDS,
          filterByFormula: modifiedSinceFormula(NOW - 20 * MIN),
        },
      ],
    ]);
    expect(r.linkIds).toBeUndefined();
    expect(r.listIds).toBeUndefined();
    expect(api.fetchChoices).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['fullScanAt older than 24 h', NOW - FULL_SCAN_AFTER_MS - 1, 'auto'],
    ['fullScanAt never set', null, 'auto'],
    ['refresh', NOW, 'refresh'],
  ] as const)('runs the deletion scan (fields[]=Name) on %s', async (_label, fullScanAt, mode) => {
    serve({
      ids: {
        links: ['recTEST1', 'recTEST9'],
        lists: ['recLIST1'],
      },
    });
    const r = await fetchSync(snapshot({ syncedAt: NOW - 10 * MIN, fullScanAt }), mode, NOW);
    expect(r.full).toBe(false);
    expect(calls()).toContainEqual([
      LINKS_TABLE,
      {
        fields: ['Name'],
      },
    ]);
    expect(calls()).toContainEqual([
      LISTS_TABLE,
      {
        fields: ['Name'],
      },
    ]);
    expect(r.linkIds).toEqual(new Set(['recTEST1', 'recTEST9']));
    expect(r.listIds).toEqual(new Set(['recLIST1']));
  });

  it('does not scan at exactly 24 h', async () => {
    serve();
    await fetchSync(snapshot({ syncedAt: NOW - 10 * MIN, fullScanAt: NOW - FULL_SCAN_AFTER_MS }), 'auto', NOW);
    expect(calls()).toHaveLength(2);
  });

  it('rebuild: fetches everything without a filter even when fresh', async () => {
    serve();
    const r = await fetchSync(snapshot({ syncedAt: NOW, fullScanAt: NOW }), 'rebuild', NOW);
    expect(r.full).toBe(true);
    expect(calls()).toHaveLength(2);
    expect(calls().every(([, o]) => o.filterByFormula === undefined)).toBe(true);
  });

  it('rejects when any request fails', async () => {
    serve();
    api.fetchChoices.mockRejectedValue(new Error('schema down'));
    await expect(fetchSync(snapshot(), 'auto', NOW)).rejects.toThrow('schema down');
  });
});

describe('mergeById', () => {
  const a = { id: 'a', v: 1 };
  const b = { id: 'b', v: 1 };
  const c = { id: 'c', v: 1 };

  it('replaces changed records in place, keeps the rest and appends new ones', () => {
    expect(mergeById([a, b], [
      { id: 'b', v: 2 },
      c,
    ])).toEqual([
      a,
      { id: 'b', v: 2 },
      c,
    ]);
  });

  it('is idempotent, so the overlap window is harmless', () => {
    const once = mergeById([a, b], [
      { id: 'b', v: 2 },
    ]);
    expect(mergeById(once, [
      { id: 'b', v: 2 },
    ])).toEqual(once);
  });

  it('drops records missing from `existing` unless just changed', () => {
    expect(mergeById([a, b, c], [
      { id: 'c', v: 2 },
    ], {
      existing: new Set(['a']),
    })).toEqual([
      a,
      { id: 'c', v: 2 },
    ]);
  });

  it('keeps everything when `existing` is not given', () => {
    expect(mergeById([a, b], [])).toEqual([a, b]);
  });

  it('keeps the cached version of records written locally since the sync started', () => {
    const local = { id: 'b', v: 3 };
    expect(mergeById([a, local], [
      { id: 'b', v: 2 },
    ], {
      writtenSince: new Set(['b']),
    })).toEqual([a, local]);
  });

  it('keeps locally written records even when the scan does not know them yet', () => {
    const created = { id: 'new', v: 1 };
    expect(mergeById([a, created], [], {
      existing: new Set(['a']),
      writtenSince: new Set(['new']),
    })).toEqual([a, created]);
  });

  it('never brings back records deleted locally', () => {
    expect(mergeById([a], [b], {
      deleted: new Set(['b']),
    })).toEqual([a]);
    expect(mergeById([a, b], [], {
      deleted: new Set(['a']),
    })).toEqual([b]);
  });

  it('does not mutate its inputs', () => {
    const cached = [a, b];
    const changed = [
      { id: 'a', v: 9 },
    ];
    mergeById(cached, changed, {
      existing: new Set(['a']),
    });
    expect(cached).toEqual([a, b]);
    expect(changed).toEqual([
      { id: 'a', v: 9 },
    ]);
  });
});

describe('applySync', () => {
  const none = {
    writtenSince: new Set<string>(),
    deleted: new Set<string>(),
  };
  const result = (over: Partial<SyncResult> = {}): SyncResult => ({
    startedAt: NOW,
    full: false,
    links: [],
    lists: [],
    categories: ['C'],
    tags: ['T'],
    ...over,
  });

  it('merges by ID and stamps all three files with startedAt', () => {
    const current = snapshot({
      links: [
        link('recTEST1'),
        link('recTEST2'),
      ],
      lists: [
        list('recLIST1'),
      ],
      syncedAt: NOW - 10 * MIN,
      fullScanAt: NOW - 60 * MIN,
      categories: ['old'],
      tags: ['old'],
    });
    const next = applySync(current, result({
      links: [
        link('recTEST2', { name: 'renamed' }),
        link('recTEST3'),
      ],
    }), none);
    expect(next.links.links.map(l => [l.id, l.name])).toEqual([
      ['recTEST1', 'Name recTEST1'],
      ['recTEST2', 'renamed'],
      ['recTEST3', 'Name recTEST3'],
    ]);
    expect(next.lists.lists).toEqual([
      list('recLIST1'),
    ]);
    expect(next.links.syncedAt).toBe(NOW);
    expect(next.lists.syncedAt).toBe(NOW);
    expect(next.meta.syncedAt).toBe(NOW);
    expect(next.meta.categories).toEqual(['C']);
    expect(next.meta.tags).toEqual(['T']);
  });

  it('keeps fullScanAt when no scan ran', () => {
    const current = snapshot({ syncedAt: 1, fullScanAt: 123 });
    expect(applySync(current, result(), none).meta.fullScanAt).toBe(123);
  });

  it('updates fullScanAt and drops deleted records after a scan', () => {
    const current = snapshot({
      links: [
        link('recTEST1'),
        link('recGONE'),
      ],
      lists: [
        list('recLIST1'),
        list('recLISTGONE'),
      ],
      syncedAt: 1,
      fullScanAt: 2,
    });
    const next = applySync(current, result({
      linkIds: new Set(['recTEST1']),
      listIds: new Set(['recLIST1']),
    }), none);
    expect(next.meta.fullScanAt).toBe(NOW);
    expect(next.links.links.map(l => l.id)).toEqual(['recTEST1']);
    expect(next.lists.lists.map(l => l.id)).toEqual(['recLIST1']);
  });

  it('a full fetch replaces the cache contents (records gone from Airtable are dropped)', () => {
    const current = snapshot({
      links: [
        link('recOLD'),
      ],
      syncedAt: 1,
    });
    const next = applySync(current, result({
      full: true,
      links: [
        link('recNEW'),
      ],
      linkIds: new Set(['recNEW']),
      listIds: new Set(),
    }), none);
    expect(next.links.links.map(l => l.id)).toEqual(['recNEW']);
    expect(next.meta.fullScanAt).toBe(NOW);
  });

  it('does not undo local writes or deletions made during the sync', () => {
    const current = snapshot({
      links: [
        link('recTEST1', { name: 'local edit' }),
        link('recLOCALNEW'),
      ],
      syncedAt: 1,
    });
    const next = applySync(current, result({
      full: true,
      links: [
        link('recTEST1', { name: 'server, older' }),
        link('recDELETED'),
      ],
      linkIds: new Set(['recTEST1', 'recDELETED']),
      listIds: new Set(),
    }), {
      writtenSince: new Set(['recTEST1', 'recLOCALNEW']),
      deleted: new Set(['recDELETED']),
    });
    expect(next.links.links.map(l => [l.id, l.name])).toEqual([
      ['recTEST1', 'local edit'],
      ['recLOCALNEW', 'Name recLOCALNEW'],
    ]);
  });

  it('does not mutate the current snapshot', () => {
    const current = snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: 1,
      fullScanAt: 1,
    });
    const copy = structuredClone(current);
    applySync(current, result({
      links: [
        link('recTEST2'),
      ],
      linkIds: new Set(['recTEST2']),
      listIds: new Set(),
    }), none);
    expect(current).toEqual(copy);
  });
});
