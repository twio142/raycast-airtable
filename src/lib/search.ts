import type { Link } from './airtable';
import { hasCjk, pinyinKeywords } from './keywords';
import { parseHttpUrl } from './parse';

/** A parsed search bar text: `#tag` and `/category` prefixes plus free-text words, all lower-cased. */
export interface Query {
  tags: string[]
  categories: string[]
  words: string[]
}

/** What a link is matched against, precomputed once per data change rather than per keystroke. */
export interface SearchEntry {
  /** Lower-cased title and keywords, for free-text words. */
  haystack: string[]
  /** Per tag: its lower-cased name plus pinyin keywords, for `#` prefixes. */
  tags: string[][]
  /** The category's lower-cased name plus pinyin keywords, for `/` prefixes. */
  category: string[]
}

/** Split the search text into `#tag`, `/category` and free-text words. A bare `#` or `/` is dropped. */
export function parseQuery(text: string): Query {
  const query: Query = {
    tags: [],
    categories: [],
    words: [],
  };
  for (const word of text.toLowerCase().split(/\s+/)) {
    if (!word)
      continue;
    if (word[0] === '#') {
      if (word.length > 1)
        query.tags.push(word.slice(1));
    } else if (word[0] === '/') {
      if (word.length > 1)
        query.categories.push(word.slice(1));
    } else {
      query.words.push(word);
    }
  }
  return query;
}

export function isEmptyQuery(q: Query): boolean {
  return !q.tags.length && !q.categories.length && !q.words.length;
}

/** Keywords for free-text matching: tags, category, list names, URL host, and pinyin of these and the title. */
export function linkKeywords(link: Link, listNames: string[]): string[] {
  const host = parseHttpUrl(link.url)?.host;
  const plain = [
    ...link.tags,
    link.category,
    ...listNames,
    host,
  ].filter((k): k is string => !!k);
  const cjk = [link.name, ...plain].filter(t => hasCjk(t));
  return [
    ...new Set([
      ...plain,
      ...(cjk.length
        ? pinyinKeywords(...cjk)
        : []),
    ]),
  ];
}

function nameKeys(name: string): string[] {
  return [
    name.toLowerCase(),
    ...pinyinKeywords(name),
  ];
}

export function searchEntry(link: Link, listNames: string[]): SearchEntry {
  return {
    haystack: [
      link.name,
      ...linkKeywords(link, listNames),
    ].map(s => s.toLowerCase()),
    tags: link.tags.map(nameKeys),
    category: link.category
      ? nameKeys(link.category)
      : [],
  };
}

/**
 * Every `#` prefix must match one of the link's tags (AND), any `/` prefix must match its category
 * (OR), and every free-text word must be a substring of the title or a keyword.
 */
export function matchLink(entry: SearchEntry, q: Query): boolean {
  if (!q.tags.every(p => entry.tags.some(keys => keys.some(k => k.startsWith(p)))))
    return false;
  if (q.categories.length && !q.categories.some(p => entry.category.some(k => k.startsWith(p))))
    return false;
  return q.words.every(w => entry.haystack.some(h => h.includes(w)));
}
