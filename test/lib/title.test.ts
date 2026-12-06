import { describe, expect, it, vi } from 'vitest';
import { decodeEntities, extractTitle, fetchTitle } from '../../src/lib/title';
import { cacheStore } from '../mocks/raycast-api';

const URL_A = 'https://example.com/article';

/** A minimal Response (a real one would add `text/plain` when no content type is given). */
function htmlResponse(html: string, init: { status?: number, type?: string | null } = {}): Response {
  const headers = new Headers();
  if (init.type !== null)
    headers.set('content-type', init.type ?? 'text/html; charset=utf-8');
  const status = init.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text: async () => html,
  } as unknown as Response;
}

function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('decodeEntities', () => {
  it.each([
    ['Tom &amp; Jerry', 'Tom & Jerry'],
    ['&lt;b&gt;', '<b>'],
    ['&quot;q&quot; &apos;a&apos;', '"q" \'a\''],
    ['a&nbsp;b', 'a b'],
    ['&ndash;&mdash;&hellip;', '–—…'],
    ['&lsquo;x&rsquo; &ldquo;y&rdquo;', '‘x’ “y”'],
    ['&laquo;&raquo;&middot;&bull;&copy;&reg;&trade;', '«»·•©®™'],
    ['&AMP;', '&'],
    ['&#39;', '\''],
    ['&#x27;&#X27;', '\'\''],
    ['&#x1F600;', '😀'],
    ['&#20013;&#25991;', '中文'],
  ])('decodes %j', (input, expected) => {
    expect(decodeEntities(input)).toBe(expected);
  });

  it.each([
    '&unknown;',
    '&#0;',
    '&#x110000;',
    '& amp;',
    '&amp',
  ])('leaves %j as is', (input) => {
    expect(decodeEntities(input)).toBe(input);
  });

  it('decodes only one level', () => {
    expect(decodeEntities('&amp;lt;')).toBe('&lt;');
  });
});

describe('extractTitle', () => {
  it('prefers og:title over <title>', () => {
    const html = '<html><head><title>Site | Page</title><meta property="og:title" content="Page"></head></html>';
    expect(extractTitle(html)).toBe('Page');
  });

  it('accepts reversed attribute order, single quotes, name= and mixed case', () => {
    expect(extractTitle('<head><meta content=\'A\' property=\'og:title\'></head>')).toBe('A');
    expect(extractTitle('<head><META NAME="OG:TITLE" CONTENT="B" /></head>')).toBe('B');
    expect(extractTitle('<head><meta property=og:title content=Unquoted></head>')).toBe('Unquoted');
  });

  it('falls back to <title> when og:title is missing or blank', () => {
    expect(extractTitle('<head><title>Only Title</title></head>')).toBe('Only Title');
    expect(extractTitle('<head><meta property="og:title" content="  "><title>T</title></head>')).toBe('T');
  });

  it('ignores other meta tags', () => {
    const html = '<head><meta property="og:description" content="D"><meta name="title" content="N"><title>T</title></head>';
    expect(extractTitle(html)).toBe('T');
  });

  it('decodes entities and collapses whitespace', () => {
    expect(extractTitle('<head><title>\n  Tom &amp;\n  Jerry&#39;s   </title></head>')).toBe('Tom & Jerry\'s');
    expect(extractTitle('<head><meta property="og:title" content="A &mdash;\tB"></head>')).toBe('A — B');
  });

  it('accepts attributes on <title>', () => {
    expect(extractTitle('<head><title data-x="1">X</title></head>')).toBe('X');
  });

  it('ignores titles after </head> (e.g. SVG titles in the body)', () => {
    expect(extractTitle('<head></head><body><svg><title>Icon</title></svg></body>')).toBe('');
  });

  it('scans the start of a page without </head>', () => {
    expect(extractTitle('<title>No head end</title><p>body')).toBe('No head end');
  });

  it('does not look past 256 KiB when there is no </head>', () => {
    const html = `${'x'.repeat(256 * 1024)}<title>Too late</title>`;
    expect(extractTitle(html)).toBe('');
  });

  it('returns "" when there is no title', () => {
    expect(extractTitle('')).toBe('');
    expect(extractTitle('<html><head></head><body>hi</body></html>')).toBe('');
  });

  // Known bug: `>` is legal unescaped inside a quoted attribute value, but the `<meta\b[^>]*>` tag
  // regex (src/lib/title.ts:69) stops at it, so og:title is lost and the <title> fallback is used.
  it.fails('reads an og:title whose content contains ">" [known bug]', () => {
    const html = '<head><meta property="og:title" content="A > B"><title>A &gt; B | Site</title></head>';
    expect(extractTitle(html)).toBe('A > B');
  });
});

describe('fetchTitle', () => {
  it('fetches the page, extracts the title and sends an HTML Accept header', async () => {
    const fetchMock = stubFetch(async () => htmlResponse('<head><title>Hello</title></head>'));
    expect(await fetchTitle(URL_A)).toBe('Hello');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(URL_A);
    expect((init?.headers as Record<string, string>).Accept).toMatch(/text\/html/);
  });

  it('caches a title for 10 minutes', async () => {
    vi.useFakeTimers({
      toFake: ['Date'],
    });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const fetchMock = stubFetch(async () => htmlResponse('<head><title>Cached</title></head>'));
    expect(await fetchTitle(URL_A)).toBe('Cached');
    vi.setSystemTime(new Date('2026-01-01T00:09:59Z'));
    expect(await fetchTitle(URL_A)).toBe('Cached');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-01-01T00:10:01Z'));
    await fetchTitle(URL_A);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caches per URL', async () => {
    const fetchMock = stubFetch(async url => htmlResponse(`<head><title>${url.slice(-1)}</title></head>`));
    expect(await fetchTitle('https://example.com/1')).toBe('1');
    expect(await fetchTitle('https://example.com/2')).toBe('2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caches a network failure as "" and does not refetch within the TTL', async () => {
    const fetchMock = stubFetch(async () => {
      throw new TypeError('network down');
    });
    expect(await fetchTitle(URL_A)).toBe('');
    expect(await fetchTitle(URL_A)).toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(cacheStore.get(`title:${URL_A}`)!).title).toBe('');
  });

  it('returns "" for a non-OK response, and caches it', async () => {
    const fetchMock = stubFetch(async () => htmlResponse('<head><title>Forbidden</title></head>', { status: 403 }));
    expect(await fetchTitle(URL_A)).toBe('');
    expect(await fetchTitle(URL_A)).toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns "" for a non-HTML content type', async () => {
    stubFetch(async () => htmlResponse('<title>pdf?</title>', { type: 'application/pdf' }));
    expect(await fetchTitle(URL_A)).toBe('');
  });

  it('accepts XHTML and a missing content type', async () => {
    stubFetch(async () => htmlResponse('<head><title>X</title></head>', { type: 'application/xhtml+xml' }));
    expect(await fetchTitle('https://example.com/x')).toBe('X');
    stubFetch(async () => htmlResponse('<head><title>Y</title></head>', { type: null }));
    expect(await fetchTitle('https://example.com/y')).toBe('Y');
  });

  it('refetches when the cache entry is unreadable', async () => {
    cacheStore.set(`title:${URL_A}`, '{not json');
    const fetchMock = stubFetch(async () => htmlResponse('<head><title>Fresh</title></head>'));
    expect(await fetchTitle(URL_A)).toBe('Fresh');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up after 8 seconds, aborts the request and caches ""', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = stubFetch((_url, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const p = fetchTitle(URL_A);
    let settled = false;
    void p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(7_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe('');
    expect(signal?.aborted).toBe(true);
    expect(await fetchTitle(URL_A)).toBe('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('also times out a body that never finishes', async () => {
    vi.useFakeTimers();
    stubFetch(async () => ({
      ok: true,
      headers: new Headers({ 'content-type': 'text/html' }),
      text: () => new Promise<string>(() => {}),
    }) as unknown as Response);
    const p = fetchTitle(URL_A);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await p).toBe('');
  });
});
