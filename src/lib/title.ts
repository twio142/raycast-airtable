import { Cache } from '@raycast/api';

const TIMEOUT_MS = 8_000;
const TTL_MS = 10 * 60_000;
/** og:title and <title> live in <head>; don't run the regexes over a whole large page. */
const MAX_SCAN = 256 * 1024;

const cache = new Cache();
const key = (url: string) => `title:${url}`;

interface CachedTitle {
  at: number
  title: string
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X'
        ? Number.parseInt(e.slice(2), 16)
        : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10FFFF
        ? String.fromCodePoint(code)
        : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

const clean = (s: string) => decodeEntities(s).replace(/\s+/g, ' ').trim();

/** `og:title`, falling back to `<title>`; "" if neither is there. */
export function extractTitle(html: string): string {
  const headEnd = html.search(/<\/head\s*>/i);
  const head = html.slice(0, headEnd >= 0
    ? headEnd
    : MAX_SCAN);
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const a = attributes(tag);
    if ((a.property ?? a.name)?.toLowerCase() === 'og:title' && a.content?.trim())
      return clean(a.content);
  }
  const t = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head);
  return t
    ? clean(t[1])
    : '';
}

async function fetchHtml(url: string): Promise<string> {
  const controller = typeof AbortController === 'function'
    ? new AbortController()
    : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Tinycast finishes an aborted fetch in the background, so the race is what enforces the timeout.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new Error('timeout'));
    }, TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([
      fetch(url, {
        signal: controller?.signal,
        headers: { Accept: 'text/html,application/xhtml+xml' },
      }),
      timeout,
    ]);
    if (!res.ok)
      return '';
    const type = res.headers.get('content-type') ?? '';
    if (type && !/html|xml/i.test(type))
      return '';
    return await Promise.race([
      res.text(),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The page's title, cached for 10 minutes (failures too, as ""). Never throws. */
export async function fetchTitle(url: string): Promise<string> {
  try {
    const raw = cache.get(key(url));
    if (raw) {
      const c = JSON.parse(raw) as CachedTitle;
      if (Date.now() - c.at < TTL_MS)
        return c.title;
    }
  } catch {
    // unreadable entry: refetch
  }
  let title = '';
  try {
    title = extractTitle(await fetchHtml(url));
  } catch {
    title = '';
  }
  cache.set(key(url), JSON.stringify({
    at: Date.now(),
    title,
  } satisfies CachedTitle));
  return title;
}
