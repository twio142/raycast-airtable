import type { Snapshot } from '../../src/lib/storage';
import type { SeenRequest } from '../helpers';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE, link, linkRecord, list, mockAirtable, snapshot, tempSupportPath } from '../helpers';
import { toasts } from '../mocks/raycast-api';

type Mutations = typeof import('../../src/lib/mutations');
type Hooks = typeof import('../../src/lib/hooks');

let m: Mutations;
let hooks: Hooks;
let dir: string;
let cleanup: () => Promise<void>;

const SYNCED = 1_700_000_000_000;
const GONE = {
  status: 404,
  body: {
    error: { type: 'MODEL_ID_NOT_FOUND', message: 'Record ID does not exist' },
  },
};

async function seed(s: Snapshot) {
  const storage = await import('../../src/lib/storage');
  await storage.writeSnapshot(s);
  await hooks.ensureLoaded();
}

async function filesOnDisk(): Promise<Snapshot> {
  const read = async (name: string) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
  return { links: await read('links.json'), lists: await read('lists.json'), meta: await read('meta.json') };
}

/** Echo writes back as Airtable would: created records get IDs, updates merge fields. */
function echo(existing: Record<string, Record<string, unknown>> = {}) {
  let n = 0;
  return (req: SeenRequest) => {
    if (req.method === 'POST') {
      return {
        body: {
          records: req.body.records.map((r: { fields: object }) => ({ id: `recNEW${++n}`, createdTime: '2026-03-01T00:00:00.000Z', fields: r.fields })),
        },
      };
    }
    if (req.method === 'PATCH') {
      return {
        body: {
          records: req.body.records.map((r: { id: string, fields: object }) => ({
            id: r.id,
            createdTime: '2026-01-01T00:00:00.000Z',
            fields: {
              ...existing[r.id],
              ...r.fields,
            },
          })),
        },
      };
    }
    if (req.method === 'DELETE') {
      return {
        body: {
          records: req.url.searchParams.getAll('records[]').map(id => ({ id, deleted: true })),
        },
      };
    }
    return { status: 400 };
  };
}

beforeEach(async () => {
  ({ dir, cleanup } = await tempSupportPath());
  vi.resetModules();
  hooks = await import('../../src/lib/hooks');
  m = await import('../../src/lib/mutations');
});

afterEach(async () => {
  await cleanup();
});

function input(over: Partial<import('../../src/lib/mutations').LinkInput> = {}) {
  return {
    name: 'New',
    url: 'https://example.com/new',
    note: 'n',
    category: 'Video',
    tags: ['fresh-tag', 'old'],
    lists: ['recLIST1'],
    ...over,
  };
}

describe('saveLink', () => {
  it('creates a link with typecast and prepends it to the cache, adding new choices', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: SYNCED,
      categories: ['Article'],
      tags: ['old'],
    }));
    const { seen } = mockAirtable(echo());
    const out = await m.saveLink(input());

    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe('POST');
    expect(seen[0].path).toBe(`/${BASE}/Links`);
    expect(seen[0].body).toEqual({
      records: [
        {
          fields: {
            Name: 'New',
            URL: 'https://example.com/new',
            Note: 'n',
            Category: 'Video',
            Tags: ['fresh-tag', 'old'],
            Lists: ['recLIST1'],
          },
        },
      ],
      typecast: true,
    });
    expect(out).toMatchObject({
      ok: true,
      value: { id: 'recNEW1', name: 'New' },
    });

    const s = hooks.getSnapshot();
    expect(s.links.links.map(l => l.id)).toEqual(['recNEW1', 'recTEST1']);
    expect(s.meta.tags).toEqual(['old', 'fresh-tag']);
    expect(s.meta.categories).toEqual(['Article', 'Video']);
    expect(s.links.syncedAt).toBe(SYNCED);
    expect((await filesOnDisk()).links.links.map((l: { id: string }) => l.id)).toEqual(['recNEW1', 'recTEST1']);
    expect(toasts[0]).toMatchObject({ style: 'SUCCESS', title: 'Link added', message: 'New' });
  });

  it('sends Category: null when no category is chosen and omits Done unless given', async () => {
    await seed(snapshot());
    const { seen } = mockAirtable(echo());
    await m.saveLink(input({ category: '' }));
    expect(seen[0].body.records[0].fields.Category).toBeNull();
    expect('Done' in seen[0].body.records[0].fields).toBe(false);
    await m.saveLink(input({ done: true }));
    expect(seen[1].body.records[0].fields.Done).toBe(true);
  });

  it('updates an existing link in place', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
        link('recTEST2'),
        link('recTEST3'),
      ],
      syncedAt: SYNCED,
    }));
    const { seen } = mockAirtable(echo());
    const out = await m.saveLink(input({ name: 'Renamed' }), link('recTEST2'));
    expect(seen[0].method).toBe('PATCH');
    expect(seen[0].body.records[0].id).toBe('recTEST2');
    expect(seen[0].body.typecast).toBe(true);
    expect(out.ok).toBe(true);
    expect(hooks.getSnapshot().links.links.map(l => [l.id, l.name])).toEqual([
      ['recTEST1', 'Name recTEST1'],
      ['recTEST2', 'Renamed'],
      ['recTEST3', 'Name recTEST3'],
    ]);
    expect(toasts[0]).toMatchObject({ title: 'Link saved' });
  });

  it('drops a link that no longer exists from the cache and says so', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
        link('recTEST2'),
      ],
      syncedAt: SYNCED,
    }));
    mockAirtable(() => GONE);
    const out = await m.saveLink(input(), link('recTEST2'));
    expect(out).toEqual({ ok: false, gone: true });
    expect(hooks.getSnapshot().links.links.map(l => l.id)).toEqual(['recTEST1']);
    expect((await filesOnDisk()).links.links.map((l: { id: string }) => l.id)).toEqual(['recTEST1']);
    expect(toasts.at(-1)).toMatchObject({ style: 'FAILURE', title: 'Link no longer exists' });
  });

  it('shows Airtable\'s message for a 422 and leaves the cache alone', async () => {
    const s0 = snapshot({
      links: [
        link('recTEST1'),
      ],
      syncedAt: SYNCED,
    });
    await seed(s0);
    mockAirtable(() => ({
      status: 422,
      body: {
        error: { type: 'INVALID_VALUE_FOR_COLUMN', message: 'Field "URL" cannot accept the provided value' },
      },
    }));
    const out = await m.saveLink(input());
    expect(out).toEqual({ ok: false, gone: false });
    expect(hooks.getSnapshot()).toEqual(s0);
    expect(toasts.at(-1)).toMatchObject({
      style: 'FAILURE',
      title: 'Airtable refused to add the link',
      message: 'Field "URL" cannot accept the provided value',
    });
  });

  it('other failures say "Couldn\'t …"', async () => {
    await seed(snapshot());
    mockAirtable(() => ({ status: 500 }));
    await m.saveLink(input(), link('recTEST1'));
    expect(toasts.at(-1)).toMatchObject({ style: 'FAILURE', title: 'Couldn\'t update the link' });
  });

  it('a 404 for a create is an auth problem, not "gone"', async () => {
    await seed(snapshot());
    mockAirtable(() => GONE);
    const out = await m.saveLink(input());
    expect(out).toEqual({ ok: false, gone: false });
    expect(toasts.at(-1)).toMatchObject({ title: 'Airtable rejected the token or base ID' });
  });
});

describe('setLinkDone', () => {
  it('patches only Done and updates the cache', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
      ],
    }));
    const { seen } = mockAirtable(echo({ recTEST1: linkRecord('recTEST1').fields }));
    const out = await m.setLinkDone(link('recTEST1'), true);
    expect(seen[0].body.records).toEqual([
      {
        id: 'recTEST1',
        fields: { Done: true },
      },
    ]);
    expect(out).toMatchObject({
      ok: true,
      value: { done: true },
    });
    expect(hooks.getSnapshot().links.links[0].done).toBe(true);
    expect(toasts.at(-1)).toMatchObject({ title: 'Marked as done' });
  });

  it('drops the link when it is gone', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
      ],
    }));
    mockAirtable(() => GONE);
    await expect(m.setLinkDone(link('recTEST1'), false)).resolves.toEqual({ ok: false, gone: true });
    expect(hooks.getSnapshot().links.links).toEqual([]);
  });
});

describe('deleteLink', () => {
  it('deletes and removes the link from the cache', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
        link('recTEST2'),
      ],
    }));
    const { seen } = mockAirtable(echo());
    await expect(m.deleteLink(link('recTEST1'))).resolves.toEqual({ ok: true, value: undefined });
    expect(seen[0].method).toBe('DELETE');
    expect(seen[0].url.searchParams.getAll('records[]')).toEqual(['recTEST1']);
    expect(hooks.getSnapshot().links.links.map(l => l.id)).toEqual(['recTEST2']);
    expect(toasts[0]).toMatchObject({ style: 'SUCCESS', title: 'Link deleted' });
  });

  it('treats an already-deleted link as success and removes it', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
      ],
    }));
    mockAirtable(() => GONE);
    await expect(m.deleteLink(link('recTEST1'))).resolves.toEqual({ ok: true, value: undefined });
    expect(hooks.getSnapshot().links.links).toEqual([]);
    expect(toasts[0]).toMatchObject({ style: 'SUCCESS', title: 'Link was already deleted in Airtable' });
  });

  it('keeps the link on another failure', async () => {
    await seed(snapshot({
      links: [
        link('recTEST1'),
      ],
    }));
    mockAirtable(() => ({ status: 500 }));
    await expect(m.deleteLink(link('recTEST1'))).resolves.toEqual({ ok: false, gone: false });
    expect(hooks.getSnapshot().links.links.map(l => l.id)).toEqual(['recTEST1']);
    expect(toasts.at(-1)).toMatchObject({ style: 'FAILURE', title: 'Couldn\'t delete the link' });
  });
});

describe('lists', () => {
  it('creates a list', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
    }));
    const { seen } = mockAirtable(echo());
    const out = await m.saveList({ name: 'Reading', note: 'x' });
    expect(seen[0]).toMatchObject({ method: 'POST', path: `/${BASE}/Lists` });
    expect(seen[0].body).toEqual({
      records: [
        {
          fields: { Name: 'Reading', Note: 'x' },
        },
      ],
      typecast: true,
    });
    expect(out).toMatchObject({
      ok: true,
      value: { id: 'recNEW1', name: 'Reading' },
    });
    expect(hooks.getSnapshot().lists.lists.map(l => l.id)).toEqual(['recNEW1', 'recLIST1']);
    expect(toasts[0]).toMatchObject({ title: 'List created' });
  });

  it('updates a list in place', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
        list('recLIST2'),
      ],
    }));
    mockAirtable(echo());
    await m.saveList({ name: 'Renamed', note: '' }, list('recLIST2'));
    expect(hooks.getSnapshot().lists.lists.map(l => [l.id, l.name])).toEqual([
      ['recLIST1', 'List recLIST1'],
      ['recLIST2', 'Renamed'],
    ]);
  });

  it('drops a gone list and its memberships', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
      links: [
        link('recTEST1', {
          lists: ['recLIST1', 'recLIST2'],
        }),
      ],
    }));
    mockAirtable(() => GONE);
    await expect(m.saveList({ name: 'x', note: '' }, list('recLIST1'))).resolves.toEqual({ ok: false, gone: true });
    const s = hooks.getSnapshot();
    expect(s.lists.lists).toEqual([]);
    expect(s.links.links[0].lists).toEqual(['recLIST2']);
    expect(toasts.at(-1)).toMatchObject({ title: 'List no longer exists' });
  });

  it('deletes a list and removes it from every link, keeping the links', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
        list('recLIST2'),
      ],
      links: [
        link('recTEST1', {
          lists: ['recLIST1'],
        }),
        link('recTEST2', {
          lists: ['recLIST1', 'recLIST2'],
        }),
        link('recTEST3'),
      ],
    }));
    const { seen } = mockAirtable(echo());
    await expect(m.deleteList(list('recLIST1'), ['recTEST1', 'recTEST2'], false)).resolves.toEqual({ ok: true, value: undefined });
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBe(`/${BASE}/Lists`);
    const s = hooks.getSnapshot();
    expect(s.lists.lists.map(l => l.id)).toEqual(['recLIST2']);
    expect(s.links.links.map(l => [l.id, l.lists])).toEqual([
      ['recTEST1', []],
      [
        'recTEST2',
        ['recLIST2'],
      ],
      ['recTEST3', []],
    ]);
    expect(toasts[0]).toMatchObject({ title: 'List deleted' });
  });

  it('deletes a list with its links', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `recTEST${i}`);
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
      links: [
        ...ids.map(id => link(id, {
          lists: ['recLIST1'],
        })),
        link('recKEEP'),
      ],
    }));
    const { seen } = mockAirtable(echo());
    await m.deleteList(list('recLIST1'), ids, true);
    expect(seen.map(r => [r.path, r.url.searchParams.getAll('records[]').length])).toEqual([
      [`/${BASE}/Links`, 10],
      [`/${BASE}/Links`, 2],
      [`/${BASE}/Lists`, 1],
    ]);
    const s = hooks.getSnapshot();
    expect(s.links.links.map(l => l.id)).toEqual(['recKEEP']);
    expect(s.lists.lists).toEqual([]);
    expect(toasts[0]).toMatchObject({ title: 'Deleted list and 12 links' });
  });

  it('uses the singular for one link', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
      links: [
        link('recTEST1', {
          lists: ['recLIST1'],
        }),
      ],
    }));
    mockAirtable(echo());
    await m.deleteList(list('recLIST1'), ['recTEST1'], true);
    expect(toasts[0]).toMatchObject({ title: 'Deleted list and 1 link' });
  });

  it('falls back to one-by-one when some of the list\'s links are already gone', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
      links: [
        link('recTEST1', {
          lists: ['recLIST1'],
        }),
        link('recTEST2', {
          lists: ['recLIST1'],
        }),
      ],
    }));
    const { seen } = mockAirtable((req) => {
      const ids = req.url.searchParams.getAll('records[]');
      return ids.includes('recTEST2')
        ? GONE
        : echo()(req);
    });
    await expect(m.deleteList(list('recLIST1'), ['recTEST1', 'recTEST2'], true)).resolves.toMatchObject({ ok: true });
    expect(seen.map(r => r.url.searchParams.getAll('records[]'))).toEqual([
      ['recTEST1', 'recTEST2'],
      ['recTEST1'],
      ['recTEST2'],
      ['recLIST1'],
    ]);
    expect(hooks.getSnapshot().links.links).toEqual([]);
  });

  it('says so when the list itself was already gone', async () => {
    await seed(snapshot({
      lists: [
        list('recLIST1'),
      ],
    }));
    mockAirtable(() => GONE);
    await m.deleteList(list('recLIST1'), [], false);
    expect(hooks.getSnapshot().lists.lists).toEqual([]);
    expect(toasts[0]).toMatchObject({ style: 'SUCCESS', title: 'List was already deleted in Airtable' });
  });
});
