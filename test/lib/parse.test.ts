import { describe, expect, it } from 'vitest';
import {
  displayUrl,
  isHttpUrl,
  normalizeUrl,
  parseHttpUrl,
  parseLinkInput,
  parseMarkdownLink,
  parseTagList,
  toMarkdownLink,
} from '../../src/lib/parse';

describe('parseHttpUrl', () => {
  it('splits host and path, dropping query and fragment', () => {
    expect(parseHttpUrl('https://example.com/a/b?x=1#frag')).toEqual({ host: 'example.com', path: '/a/b' });
  });

  it('treats the root path as empty', () => {
    expect(parseHttpUrl('https://example.com')).toEqual({ host: 'example.com', path: '' });
    expect(parseHttpUrl('https://example.com/')).toEqual({ host: 'example.com', path: '' });
    expect(parseHttpUrl('https://example.com/?q=1')).toEqual({ host: 'example.com', path: '' });
  });

  it('lowercases the host but not the path', () => {
    expect(parseHttpUrl('HTTPS://Example.COM/Some/Path')).toEqual({ host: 'example.com', path: '/Some/Path' });
  });

  it('ignores port and userinfo', () => {
    expect(parseHttpUrl('http://user:pw@example.com:8080/x')).toEqual({ host: 'example.com', path: '/x' });
  });

  it('trims surrounding whitespace', () => {
    expect(parseHttpUrl('  https://example.com/x \n')).toEqual({ host: 'example.com', path: '/x' });
  });

  it.each([
    '',
    'example.com',
    'ftp://example.com/file',
    'mailto:someone@example.invalid',
    'https://',
    'https://exa mple.com',
    'https://example.com/a b',
    'javascript:alert(1)',
  ])('rejects %j', (input) => {
    expect(parseHttpUrl(input)).toBeUndefined();
    expect(isHttpUrl(input)).toBe(false);
  });
});

describe('displayUrl', () => {
  it('shows host + path', () => {
    expect(displayUrl('https://www.example.com/docs/page?ref=x#top')).toBe('www.example.com/docs/page');
  });

  it('shows only the host for a root URL', () => {
    expect(displayUrl('https://example.com/')).toBe('example.com');
  });

  it('returns non-URLs unchanged', () => {
    expect(displayUrl('not a url')).toBe('not a url');
  });
});

describe('parseMarkdownLink', () => {
  it('parses [title](url)', () => {
    expect(parseMarkdownLink('[Example](https://example.com/x)')).toEqual({
      title: 'Example',
      url: 'https://example.com/x',
    });
  });

  it.each(['- ', '* '])('accepts a list-item prefix %j', (prefix) => {
    expect(parseMarkdownLink(`${prefix}[T](https://example.com)`)).toEqual({ title: 'T', url: 'https://example.com' });
  });

  it('trims the title and the surrounding input', () => {
    expect(parseMarkdownLink('  [  Spaced  ](https://example.com)  ')).toEqual({
      title: 'Spaced',
      url: 'https://example.com',
    });
  });

  it('unescapes brackets in the title', () => {
    expect(parseMarkdownLink('[a \\[b\\] c](https://example.com)')?.title).toBe('a [b] c');
  });

  it('keeps parentheses inside the URL', () => {
    expect(parseMarkdownLink('[Foo](https://en.wikipedia.org/wiki/Foo_(bar))')?.url).toBe(
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    );
  });

  it('rejects a non-http URL', () => {
    expect(parseMarkdownLink('[x](ftp://example.com)')).toBeUndefined();
    expect(parseMarkdownLink('[x](relative/path)')).toBeUndefined();
  });

  it('rejects text that is not a whole link', () => {
    expect(parseMarkdownLink('see [x](https://example.com) here')).toBeUndefined();
    expect(parseMarkdownLink('https://example.com')).toBeUndefined();
  });
});

describe('parseLinkInput', () => {
  it('returns undefined for missing or blank input', () => {
    expect(parseLinkInput(undefined)).toBeUndefined();
    expect(parseLinkInput('')).toBeUndefined();
    expect(parseLinkInput('   ')).toBeUndefined();
  });

  it('returns a bare URL without a title', () => {
    expect(parseLinkInput('  https://example.com/a  ')).toEqual({ url: 'https://example.com/a' });
  });

  it('returns title and URL for a Markdown link', () => {
    expect(parseLinkInput('[Ex](https://example.com)')).toEqual({ title: 'Ex', url: 'https://example.com' });
  });

  it('rejects plain text and Markdown links with bad URLs', () => {
    expect(parseLinkInput('hello world')).toBeUndefined();
    expect(parseLinkInput('[x](not a url)')).toBeUndefined();
  });
});

describe('toMarkdownLink', () => {
  it('builds [name](url)', () => {
    expect(toMarkdownLink('Name', 'https://example.com')).toBe('[Name](https://example.com)');
  });

  it('falls back to the URL as the name', () => {
    expect(toMarkdownLink('', 'https://example.com')).toBe('[https://example.com](https://example.com)');
  });

  it('escapes brackets in the name', () => {
    expect(toMarkdownLink('a [b] c', 'https://example.com')).toBe('[a \\[b\\] c](https://example.com)');
  });

  it.each([
    'plain',
    'a [b] c',
    '[leading',
    'trailing]',
    'a](b',
    'a\\b',
    'back\\[slash',
    'x\\]',
    '中文 [标题]',
    'emoji 🎉 [x]',
  ])('round-trips %j through parseMarkdownLink', (name) => {
    const url = 'https://example.com/p?q=1';
    expect(parseMarkdownLink(toMarkdownLink(name, url))).toEqual({ title: name, url });
  });
});

describe('normalizeUrl', () => {
  it('trims space and trailing slashes', () => {
    expect(normalizeUrl('  https://example.com/  ')).toBe('https://example.com');
    expect(normalizeUrl('https://example.com/a//')).toBe('https://example.com/a');
  });

  it('makes URLs with and without a trailing slash equal', () => {
    expect(normalizeUrl('https://example.com/a/')).toBe(normalizeUrl('https://example.com/a'));
  });

  it('keeps the query and the case', () => {
    expect(normalizeUrl('https://example.com/A?x=1')).toBe('https://example.com/A?x=1');
  });
});

describe('parseTagList', () => {
  it('splits on ASCII and full-width commas, trims and drops empties', () => {
    expect(parseTagList(' a, b ,,c，d , ')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('returns [] for blank input', () => {
    expect(parseTagList('')).toEqual([]);
    expect(parseTagList(' , ')).toEqual([]);
  });
});
