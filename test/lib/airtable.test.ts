import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE, linkRecord, listRecord, mockAirtable, TOKEN } from '../helpers';
import { getPreferenceValues } from '../mocks/raycast-api';

type Airtable = typeof import('../../src/lib/airtable');
let at: Airtable;

beforeEach(async () => {
  // Fresh module per test: the rate limiter is module state.
  vi.resetModules();
  at = await import('../../src/lib/airtable');
});

const ok = (body: unknown = {}) => ({ status: 200, body });

describe('getBearerToken', () => {
  it('returns the trimmed token preference', async () => {
    getPreferenceValues.mockReturnValue({ token: `  ${TOKEN}\n`, baseId: BASE });
    await expect(at.getBearerToken()).resolves.toBe(TOKEN);
  });

  it.each([undefined, '', '   '])('throws AuthError for token %j', async (token) => {
    getPreferenceValues.mockReturnValue({ token, baseId: BASE } as never);
    await expect(at.getBearerToken()).rejects.toBeInstanceOf(at.AuthError);
  });
});

describe('request building', () => {
  it('sends the bearer token and no body or Content-Type on reads', async () => {
    const { seen } = mockAirtable(() => ok({ records: [] }));
    await at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    });
    expect(seen[0].method).toBe('GET');
    expect(seen[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen[0].headers['Content-Type']).toBeUndefined();
    expect(seen[0].body).toBeUndefined();
  });

  it('builds the table path from the trimmed base ID', async () => {
    getPreferenceValues.mockReturnValue({ token: TOKEN, baseId: ` ${BASE} ` });
    const { seen } = mockAirtable(() => ok({ records: [] }));
    await at.listRecords(at.LISTS_TABLE, {
      fields: ['Name'],
    });
    expect(seen[0].url.origin + seen[0].url.pathname).toBe(`https://api.airtable.com/v0/${BASE}/Lists`);
  });

  it('throws AuthError without calling fetch when the base ID is missing', async () => {
    getPreferenceValues.mockReturnValue({ token: TOKEN, baseId: '' });
    const { fn } = mockAirtable(() => ok({ records: [] }));
    await expect(at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    })).rejects.toBeInstanceOf(at.AuthError);
    expect(fn).not.toHaveBeenCalled();
  });

  it('throws AuthError without calling fetch when the token is missing', async () => {
    getPreferenceValues.mockReturnValue({ token: '', baseId: BASE });
    const { fn } = mockAirtable(() => ok({ records: [] }));
    await expect(at.createRecords(at.LINKS_TABLE, [
      { Name: 'x' },
    ])).rejects.toBeInstanceOf(at.AuthError);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('listRecords', () => {
  it('sends fields[], filterByFormula and pageSize=100', async () => {
    const { seen } = mockAirtable(() => ok({ records: [] }));
    const formula = 'IS_AFTER(LAST_MODIFIED_TIME(), \'2026-01-01T00:00:00.000Z\')';
    await at.listRecords(at.LINKS_TABLE, { fields: at.LINK_FIELDS, filterByFormula: formula });
    const q = seen[0].url.searchParams;
    expect(q.getAll('fields[]')).toEqual(at.LINK_FIELDS);
    expect(q.get('filterByFormula')).toBe(formula);
    expect(q.get('pageSize')).toBe('100');
    expect(q.has('offset')).toBe(false);
  });

  it('omits filterByFormula when there is none', async () => {
    const { seen } = mockAirtable(() => ok({ records: [] }));
    await at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    });
    expect(seen[0].url.searchParams.has('filterByFormula')).toBe(false);
  });

  it('follows offset pagination one page after another and concatenates records', async () => {
    const pages: Record<string, { records: unknown[], offset?: string }> = {
      '': {
        records: [
          linkRecord('recTEST1'),
          linkRecord('recTEST2'),
        ],
        offset: 'itrA/recTEST2',
      },
      'itrA/recTEST2': {
        records: [
          linkRecord('recTEST3'),
        ],
        offset: 'itrB/recTEST3',
      },
      'itrB/recTEST3': {
        records: [
          linkRecord('recTEST4'),
        ],
      },
    };
    const { seen } = mockAirtable(req => ok(pages[req.url.searchParams.get('offset') ?? '']));
    const records = await at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
      filterByFormula: 'TRUE()',
    });
    expect(records.map(r => r.id)).toEqual([
      'recTEST1',
      'recTEST2',
      'recTEST3',
      'recTEST4',
    ]);
    expect(seen.map(r => r.url.searchParams.get('offset'))).toEqual([null, 'itrA/recTEST2', 'itrB/recTEST3']);
    // Every page repeats the same query.
    for (const r of seen) {
      expect(r.url.searchParams.get('filterByFormula')).toBe('TRUE()');
      expect(r.url.searchParams.getAll('fields[]')).toEqual(['Name']);
    }
  });

  it('treats a page without records as empty', async () => {
    mockAirtable(() => ok({}));
    await expect(at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    })).resolves.toEqual([]);
  });
});

describe('fetchChoices', () => {
  it('reads Category and Tags choices of the Links table from the schema', async () => {
    const { seen } = mockAirtable(() => ok({
      tables: [
        {
          name: 'Lists',
          fields: [
            {
              name: 'Tags',
              options: {
                choices: [
                  { name: 'wrong' },
                ],
              },
            },
          ],
        },
        {
          name: 'Links',
          fields: [
            { name: 'Name' },
            {
              name: 'Category',
              options: {
                choices: [
                  { name: 'Article' },
                  { name: 'Video' },
                ],
              },
            },
            {
              name: 'Tags',
              options: {
                choices: [
                  { name: 'b' },
                  { name: 'a' },
                ],
              },
            },
          ],
        },
      ],
    }));
    await expect(at.fetchChoices()).resolves.toEqual({
      categories: ['Article', 'Video'],
      tags: ['b', 'a'],
    });
    expect(seen[0].path).toBe(`/meta/bases/${BASE}/tables`);
  });

  it('returns empty choices when fields or the table are missing', async () => {
    mockAirtable(() => ok({
      tables: [
        {
          name: 'Links',
          fields: [
            { name: 'Tags' },
          ],
        },
      ],
    }));
    await expect(at.fetchChoices()).resolves.toEqual({ categories: [], tags: [] });
  });
});

describe('writes', () => {
  it('creates in batches of 10 with typecast and returns all records', async () => {
    let n = 0;
    const { seen } = mockAirtable(req => ok({
      records: req.body.records.map(() => linkRecord(`recTEST${++n}`)),
    }));
    const fields = Array.from({ length: 23 }, (_, i) => ({ Name: `n${i}` }));
    const out = await at.createRecords(at.LINKS_TABLE, fields);
    expect(out).toHaveLength(23);
    expect(seen.map(r => r.body.records.length)).toEqual([10, 10, 3]);
    for (const r of seen) {
      expect(r.method).toBe('POST');
      expect(r.path).toBe(`/${BASE}/Links`);
      expect(r.body.typecast).toBe(true);
      expect(r.headers['Content-Type']).toBe('application/json');
    }
    expect(seen[0].body.records[0]).toEqual({
      fields: { Name: 'n0' },
    });
    expect(seen[2].body.records[2]).toEqual({
      fields: { Name: 'n22' },
    });
  });

  it('updates with PATCH in batches of 10 with typecast', async () => {
    const { seen } = mockAirtable(req => ok({
      records: req.body.records.map((r: { id: string }) => linkRecord(r.id)),
    }));
    const updates = Array.from({ length: 11 }, (_, i) => ({
      id: `recTEST${i}`,
      fields: { Done: true },
    }));
    const out = await at.updateRecords(at.LINKS_TABLE, updates);
    expect(out.map(r => r.id)).toEqual(updates.map(u => u.id));
    expect(seen.map(r => r.method)).toEqual(['PATCH', 'PATCH']);
    expect(seen.map(r => r.body.records.length)).toEqual([10, 1]);
    expect(seen[0].body.typecast).toBe(true);
    expect(seen[0].body.records[0]).toEqual({
      id: 'recTEST0',
      fields: { Done: true },
    });
  });

  it('deletes in batches of 10 with records[] query parameters', async () => {
    const { seen } = mockAirtable(() => ok({ records: [] }));
    const ids = Array.from({ length: 25 }, (_, i) => `recTEST${i}`);
    await expect(at.deleteRecords(at.LINKS_TABLE, ids)).resolves.toEqual({ missing: [] });
    expect(seen.map(r => r.method)).toEqual(['DELETE', 'DELETE', 'DELETE']);
    expect(seen.map(r => r.url.searchParams.getAll('records[]').length)).toEqual([10, 10, 5]);
    expect(seen[2].url.searchParams.getAll('records[]')).toEqual(ids.slice(20));
    expect(seen[0].body).toBeUndefined();
  });

  it('retries a failed delete batch one by one to find the records that were already gone', async () => {
    const gone = new Set(['recTEST2', 'recTEST4']);
    const { seen } = mockAirtable((req) => {
      const ids = req.url.searchParams.getAll('records[]');
      if (ids.some(id => gone.has(id))) {
        return {
          status: 404,
          body: {
            error: { type: 'MODEL_ID_NOT_FOUND', message: 'Could not find record' },
          },
        };
      }
      return ok({
        records: ids.map(id => ({ id, deleted: true })),
      });
    });
    const ids = [
      'recTEST1',
      'recTEST2',
      'recTEST3',
      'recTEST4',
    ];
    await expect(at.deleteRecords(at.LINKS_TABLE, ids)).resolves.toEqual({
      missing: ['recTEST2', 'recTEST4'],
    });
    expect(seen.map(r => r.url.searchParams.getAll('records[]'))).toEqual([
      ids,
      ['recTEST1'],
      ['recTEST2'],
      ['recTEST3'],
      ['recTEST4'],
    ]);
  });

  it('reports a single missing record without retrying', async () => {
    const { seen } = mockAirtable(() => ({
      status: 404,
      body: {
        error: { type: 'ROW_DOES_NOT_EXIST' },
      },
    }));
    await expect(at.deleteRecords(at.LINKS_TABLE, ['recTEST1'])).resolves.toEqual({
      missing: ['recTEST1'],
    });
    expect(seen).toHaveLength(1);
  });

  it('rethrows other errors during a delete', async () => {
    mockAirtable(() => ({ status: 500 }));
    await expect(at.deleteRecords(at.LINKS_TABLE, ['recTEST1', 'recTEST2'])).rejects.toMatchObject({ status: 500 });
  });

  it('rethrows a non-"not found" error during the one-by-one fallback', async () => {
    mockAirtable((req) => {
      const ids = req.url.searchParams.getAll('records[]');
      if (ids.length > 1) {
        return {
          status: 404,
          body: {
            error: { type: 'ROW_DOES_NOT_EXIST' },
          },
        };
      }
      return {
        status: 401,
        body: {
          error: { type: 'AUTHENTICATION_REQUIRED', message: 'bad token' },
        },
      };
    });
    await expect(at.deleteRecords(at.LINKS_TABLE, ['recTEST1', 'recTEST2'])).rejects.toBeInstanceOf(at.AuthError);
  });
});

describe('error classification', () => {
  const read = () => at.listRecords(at.LINKS_TABLE, {
    fields: ['Name'],
  });
  const patch = () => at.updateRecords(at.LINKS_TABLE, [
    {
      id: 'recTEST1',
      fields: { Done: true },
    },
  ]);

  it('401 is an AuthError with Airtable\'s message', async () => {
    mockAirtable(() => ({
      status: 401,
      body: {
        error: { type: 'AUTHENTICATION_REQUIRED', message: 'Authentication required' },
      },
    }));
    const e = await read().catch(x => x);
    expect(e).toBeInstanceOf(at.AuthError);
    expect(e).toMatchObject({ status: 401, message: 'Authentication required' });
  });

  it('401 without a body still gets a message', async () => {
    mockAirtable(() => ({ status: 401 }));
    await expect(read()).rejects.toThrow(/401/);
  });

  it('403 is an AuthError', async () => {
    mockAirtable(() => ({
      status: 403,
      body: {
        error: { type: 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND' },
      },
    }));
    await expect(read()).rejects.toMatchObject({ name: 'AuthError', status: 403 });
  });

  it('404 on a read is an AuthError (base or table not found)', async () => {
    mockAirtable(() => ({
      status: 404,
      body: { error: 'NOT_FOUND' },
    }));
    const e = await read().catch(x => x);
    expect(e).toBeInstanceOf(at.AuthError);
    expect(e.message).toMatch(/Base ID/);
  });

  it('404 with a record-not-found body on a read is still an AuthError (reads do not target records)', async () => {
    mockAirtable(() => ({
      status: 404,
      body: {
        error: { type: 'MODEL_ID_NOT_FOUND', message: 'Could not find record' },
      },
    }));
    await expect(read()).rejects.toBeInstanceOf(at.AuthError);
  });

  it('404 for the base on a write is an AuthError, not "record gone"', async () => {
    mockAirtable(() => ({
      status: 404,
      body: { error: 'NOT_FOUND' },
    }));
    const e = await patch().catch(x => x);
    expect(e).toBeInstanceOf(at.AuthError);
    expect(e).not.toBeInstanceOf(at.RecordNotFoundError);
  });

  it.each([
    [
      404,
      {
        error: { type: 'MODEL_ID_NOT_FOUND', message: 'Record ID recTEST1 does not exist in this table' },
      },
    ],
    [
      404,
      {
        error: { type: 'ROW_DOES_NOT_EXIST' },
      },
    ],
    [
      422,
      {
        error: { type: 'ROW_DOES_NOT_EXIST', message: 'Record ID recTEST1 does not exist' },
      },
    ],
    [
      422,
      {
        error: { type: 'RECORD_NOT_FOUND' },
      },
    ],
    [
      422,
      {
        error: { type: 'SOMETHING_ELSE', message: 'Could not find a record with ID recTEST1' },
      },
    ],
    [
      404,
      {
        error: { type: 'NOT_FOUND', message: 'Record not found' },
      },
    ],
  ])('%i %j on a write is RecordNotFoundError', async (status, body) => {
    mockAirtable(() => ({ status, body }));
    const e = await patch().catch(x => x);
    expect(e).toBeInstanceOf(at.RecordNotFoundError);
    expect(e.status).toBe(status);
  });

  it('422 for an invalid value is a plain AirtableError with Airtable\'s message', async () => {
    mockAirtable(() => ({
      status: 422,
      body: {
        error: { type: 'INVALID_VALUE_FOR_COLUMN', message: 'Field "URL" cannot accept the provided value' },
      },
    }));
    const e = await patch().catch(x => x);
    expect(e).toBeInstanceOf(at.AirtableError);
    expect(e).not.toBeInstanceOf(at.RecordNotFoundError);
    expect(e).not.toBeInstanceOf(at.AuthError);
    expect(e).toMatchObject({ status: 422, message: 'Field "URL" cannot accept the provided value' });
  });

  it('422 without a message falls back to the error type', async () => {
    mockAirtable(() => ({
      status: 422,
      body: {
        error: { type: 'INVALID_REQUEST_UNKNOWN' },
      },
    }));
    await expect(patch()).rejects.toThrow('INVALID_REQUEST_UNKNOWN');
  });

  it('400 with a non-JSON body falls back to the HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad</html>', { status: 400 })));
    await expect(read()).rejects.toThrow('HTTP 400');
  });

  it('5xx is a server error', async () => {
    mockAirtable(() => ({
      status: 503,
      body: {
        error: { message: 'oops' },
      },
    }));
    const e = await read().catch(x => x);
    expect(e).toBeInstanceOf(at.AirtableError);
    expect(e).not.toBeInstanceOf(at.AuthError);
    expect(e).toMatchObject({ status: 503, message: 'Airtable server error (HTTP 503)' });
  });

  it('a network failure is an AirtableError without status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed');
    }));
    const e = await read().catch(x => x);
    expect(e).toBeInstanceOf(at.AirtableError);
    expect(e.status).toBeUndefined();
    expect(e.message).toBe('Network error: fetch failed');
  });
});

describe('429 handling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  });

  it('waits 30 seconds once, then retries once and succeeds', async () => {
    let calls = 0;
    const { fn } = mockAirtable(() => (++calls === 1
      ? {
          status: 429,
          body: {
            errors: [
              { error: 'RATE_LIMIT_REACHED' },
            ],
          },
        }
      : ok({
          records: [
            linkRecord('recTEST1'),
          ],
        })));
    const p = at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toHaveLength(1);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('fails after a second 429 without a third attempt', async () => {
    const { fn } = mockAirtable(() => ({ status: 429 }));
    const p = at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    });
    const assertion = expect(p).rejects.toMatchObject({ name: 'AirtableError', status: 429 });
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('holds other requests back during the 30 seconds', async () => {
    let first = true;
    const { seen } = mockAirtable((req) => {
      if (req.path.endsWith('/Links') && first) {
        first = false;
        return { status: 429 };
      }
      return ok({ records: [] });
    });
    const a = at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    });
    await vi.advanceTimersByTimeAsync(0);
    const b = at.listRecords(at.LISTS_TABLE, {
      fields: ['Name'],
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen.map(r => r.path)).toEqual([`/${BASE}/Links`]);
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all([a, b]);
    expect(seen).toHaveLength(3);
  });

  it('applies the 5-per-second limit to Airtable requests', async () => {
    const times: number[] = [];
    mockAirtable(() => {
      times.push(Date.now());
      return ok({ records: [] });
    });
    const all = Array.from({ length: 7 }, () => at.listRecords(at.LINKS_TABLE, {
      fields: ['Name'],
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect(times).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all(all);
    expect(times).toHaveLength(7);
  });
});

describe('record conversion', () => {
  it('toLink maps fields and defaults', () => {
    expect(at.toLink(linkRecord('recTEST1', {
      'Note': 'n',
      'Category': 'Article',
      'Tags': ['a', 3, 'b'],
      'Lists': ['recLIST1'],
      'Done': true,
      'Last Modified': '2026-02-01T00:00:00.000Z',
      'Record URL': 'https://airtable.com/appTEST00000000000/tbl/recTEST1',
    }, '2025-05-05T05:05:05.000Z'))).toEqual({
      id: 'recTEST1',
      name: 'Name recTEST1',
      url: 'https://example.com/recTEST1',
      note: 'n',
      category: 'Article',
      tags: ['a', 'b'],
      lists: ['recLIST1'],
      done: true,
      created: '2025-05-05T05:05:05.000Z',
      lastModified: '2026-02-01T00:00:00.000Z',
      recordUrl: 'https://airtable.com/appTEST00000000000/tbl/recTEST1',
    });
  });

  it('toLink handles empty fields', () => {
    const l = at.toLink({ id: 'recTEST2', createdTime: '2026-01-01T00:00:00.000Z', fields: {} });
    expect(l).toEqual({
      id: 'recTEST2',
      name: '',
      url: '',
      note: '',
      category: undefined,
      tags: [],
      lists: [],
      done: false,
      created: '2026-01-01T00:00:00.000Z',
      lastModified: undefined,
      recordUrl: undefined,
    });
  });

  it('toList maps fields', () => {
    expect(at.toList(listRecord('recLIST1', { 'Note': 'x', 'Record URL': 'u' }))).toEqual({
      id: 'recLIST1',
      name: 'List recLIST1',
      note: 'x',
      lastModified: undefined,
      recordUrl: 'u',
    });
  });
});
