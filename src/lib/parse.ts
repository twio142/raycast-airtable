/** URL and Markdown link input parsing (the Alfred workflow's `parseLinkInput` / `parseMDLink`). */

const HTTP_URL = /^(https?):\/\/(?:[^/?#\s@]+@)?([^/?#\s:]+)(?::\d+)?([/?#]\S*)?$/i;

export interface ParsedUrl {
  host: string
  /** Path without query or fragment; "" for the root. */
  path: string
}

/** An absolute `http(s)` URL, or `undefined`. Regex-based so it doesn't depend on a global `URL`. */
export function parseHttpUrl(input: string): ParsedUrl | undefined {
  const m = HTTP_URL.exec(input.trim());
  if (!m)
    return undefined;
  const rest = m[3] ?? '';
  const path = rest.replace(/[?#].*$/, '');
  return {
    host: m[2].toLowerCase(),
    path: path === '/'
      ? ''
      : path,
  };
}

export function isHttpUrl(input: string): boolean {
  return parseHttpUrl(input) !== undefined;
}

/** `host/path` for display. */
export function displayUrl(url: string): string {
  const p = parseHttpUrl(url);
  return p
    ? `${p.host}${p.path}`
    : url;
}

const MD_LINK = /^(?:[-*] )?\[(.+)\]\((.+?)\)$/s;

const unescapeBrackets = (s: string) => s.replace(/\\([[\]])/g, '$1');

/** `[title](url)`, optionally as a list item; the URL must be absolute http(s). */
export function parseMarkdownLink(input: string): { title: string, url: string } | undefined {
  const m = MD_LINK.exec(input.trim());
  if (!m)
    return undefined;
  const url = m[2].trim();
  if (!isHttpUrl(url))
    return undefined;
  return {
    title: unescapeBrackets(m[1]).trim(),
    url,
  };
}

/** A Markdown link or a bare URL. `title` is set only for a Markdown link. */
export function parseLinkInput(input: string | undefined): { title?: string, url: string } | undefined {
  if (!input?.trim())
    return undefined;
  const md = parseMarkdownLink(input);
  if (md)
    return md;
  const url = input.trim();
  return isHttpUrl(url)
    ? { url }
    : undefined;
}

/** `[name](url)`, with brackets in the name escaped so the link stays valid. */
export function toMarkdownLink(name: string, url: string): string {
  return `[${(name || url).replace(/([[\]])/g, '\\$1')}](${url})`;
}

/** For duplicate detection: ignore surrounding space and a trailing slash. */
export function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** Comma-separated tag input, trimmed, empty entries dropped. */
export function parseTagList(input: string): string[] {
  return input
    .split(/[,，]/)
    .map(t => t.trim())
    .filter(Boolean);
}
