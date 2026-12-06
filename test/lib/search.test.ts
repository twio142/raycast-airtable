import type { Link } from '../../src/lib/airtable';
import { describe, expect, it } from 'vitest';
import { isEmptyQuery, matchLink, parseQuery, searchEntry } from '../../src/lib/search';

function link(over: Partial<Link> = {}): Link {
  return {
    id: 'rec1',
    name: 'A Title',
    url: 'https://example.com/page',
    note: '',
    tags: [],
    lists: [],
    done: false,
    created: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

function matches(l: Link, text: string, listNames: string[] = []): boolean {
  return matchLink(searchEntry(l, listNames), parseQuery(text));
}

describe('parseQuery', () => {
  it('splits tags, categories and words, lower-cased', () => {
    expect(parseQuery('  #JS  /Read hello #perf World ')).toEqual({
      tags: ['js', 'perf'],
      categories: ['read'],
      words: ['hello', 'world'],
    });
  });

  it('drops a bare # or /', () => {
    expect(parseQuery('# / foo')).toEqual({
      tags: [],
      categories: [],
      words: ['foo'],
    });
  });

  it('treats # or / inside a word as free text', () => {
    expect(parseQuery('c# a/b')).toEqual({
      tags: [],
      categories: [],
      words: ['c#', 'a/b'],
    });
  });

  it('isEmptyQuery', () => {
    expect(isEmptyQuery(parseQuery(''))).toBe(true);
    expect(isEmptyQuery(parseQuery(' # / '))).toBe(true);
    expect(isEmptyQuery(parseQuery('#a'))).toBe(false);
  });
});

describe('matchLink', () => {
  const l = link({
    name: 'Fast React Apps',
    tags: ['react', 'performance'],
    category: 'Reading',
  });

  it('matches everything with an empty query', () => {
    expect(matches(l, '')).toBe(true);
    expect(matches(link(), '#')).toBe(true);
  });

  it('matches tag prefixes case-insensitively', () => {
    expect(matches(l, '#Rea')).toBe(true);
    expect(matches(l, '#act')).toBe(false);
  });

  it('requires every tag token (AND), one tag may satisfy several', () => {
    expect(matches(l, '#re #perf')).toBe(true);
    expect(matches(l, '#re #rea')).toBe(true);
    expect(matches(l, '#re #vue')).toBe(false);
  });

  it('matches any category token (OR)', () => {
    expect(matches(l, '/read')).toBe(true);
    expect(matches(l, '/watch /read')).toBe(true);
    expect(matches(l, '/watch')).toBe(false);
  });

  it('never matches tokens on a link without tags or category', () => {
    expect(matches(link(), '#a')).toBe(false);
    expect(matches(link(), '/a')).toBe(false);
  });

  it('matches tag and category tokens by pinyin', () => {
    const cjk = link({
      tags: ['中文'],
      category: '阅读',
    });
    expect(matches(cjk, '#zw')).toBe(true);
    expect(matches(cjk, '#zhong')).toBe(true);
    expect(matches(cjk, '#中')).toBe(true);
    expect(matches(cjk, '/yued')).toBe(true);
    expect(matches(cjk, '/yd')).toBe(true);
    expect(matches(cjk, '#wen')).toBe(false);
  });

  it('matches free text against title, keywords, host and list names', () => {
    expect(matches(l, 'fast')).toBe(true);
    expect(matches(l, 'ACT AP')).toBe(true);
    expect(matches(l, 'perform')).toBe(true);
    expect(matches(l, 'example.com')).toBe(true);
    expect(matches(l, 'inbox', ['Inbox'])).toBe(true);
    expect(matches(l, 'fast nothing')).toBe(false);
  });

  it('matches free text against pinyin of a CJK title', () => {
    expect(matches(link({ name: '城市漫步' }), 'chengshi')).toBe(true);
  });

  it('combines tokens and free text with AND', () => {
    expect(matches(l, '#react /read fast')).toBe(true);
    expect(matches(l, '#react /watch fast')).toBe(false);
    expect(matches(l, '#react /read slow')).toBe(false);
  });
});
