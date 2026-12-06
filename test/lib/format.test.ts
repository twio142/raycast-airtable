import { describe, expect, it } from 'vitest';
import { colorFor, detailMarkdown, formatDate, noteToMarkdown } from '../../src/lib/format';
import { Color } from '../mocks/raycast-api';

describe('noteToMarkdown', () => {
  it('turns each line into its own paragraph', () => {
    expect(noteToMarkdown('one\ntwo\nthree')).toBe('one\n\ntwo\n\nthree');
  });

  it('drops blank and whitespace-only lines', () => {
    expect(noteToMarkdown('\n\none\n   \n\t\ntwo\n\n')).toBe('one\n\ntwo');
  });

  it('handles CRLF, CR and Unicode line/paragraph separators', () => {
    expect(noteToMarkdown('a\r\nb\rc\u2028d\u2029e')).toBe('a\n\nb\n\nc\n\nd\n\ne');
  });

  it('trims each line (no indented code blocks)', () => {
    expect(noteToMarkdown('    code-looking\n  x  ')).toBe('code-looking\n\nx');
  });

  it('returns "" for an empty or blank note', () => {
    expect(noteToMarkdown('')).toBe('');
    expect(noteToMarkdown(' \n \n')).toBe('');
  });

  it.each([
    ['# heading', '\\# heading'],
    ['#tag', '\\#tag'],
    ['## h2', '\\## h2'],
    ['> quote', '\\> quote'],
    ['- item', '\\- item'],
    ['-5 degrees', '\\-5 degrees'],
    ['---', '\\---'],
    ['* item', '\\* item'],
    ['+ item', '\\+ item'],
    ['*\ttab', '\\*\ttab'],
    ['1. first', '1\\. first'],
    ['12. twelfth', '12\\. twelfth'],
    ['1.', '1\\.'],
    ['  # indented heading', '\\# indented heading'],
  ])('escapes the leading marker in %j', (line, expected) => {
    expect(noteToMarkdown(line)).toBe(expected);
  });

  it.each([
    '*emphasis*',
    '**bold**',
    '+1 for this',
    '1.5 litres',
    '2024 was a year',
    'a # in the middle',
    'a > b',
  ])('leaves %j alone', (line) => {
    expect(noteToMarkdown(line)).toBe(line);
  });

  it('escapes every line independently', () => {
    expect(noteToMarkdown('# a\nplain\n- b')).toBe('\\# a\n\nplain\n\n\\- b');
  });

  // Known gap (minor): a line that is only `*` or `+` is an empty bullet in CommonMark, and `***` is a
  // thematic break, so the character does not "show literally". noteLine only escapes `*` / `+` when
  // followed by whitespace (src/lib/format.ts:11).
  it.fails('escapes a lone "*" or "+" line and a "***" rule [known bug]', () => {
    expect(noteToMarkdown('*')).toBe('\\*');
    expect(noteToMarkdown('+')).toBe('\\+');
    expect(noteToMarkdown('***')).toBe('\\***');
  });
});

describe('detailMarkdown', () => {
  it('is the heading alone when there is no note', () => {
    expect(detailMarkdown('Title', '')).toBe('# Title');
    expect(detailMarkdown('Title', '\n  \n')).toBe('# Title');
  });

  it('puts the note paragraphs under the heading', () => {
    expect(detailMarkdown('Title', 'line one\n# two')).toBe('# Title\n\nline one\n\n\\# two');
  });

  it('collapses whitespace (including newlines) in the name', () => {
    expect(detailMarkdown('  Multi\nline   name ', '')).toBe('# Multi line name');
  });
});

describe('formatDate', () => {
  it('formats as local YYYY-MM-DD HH:mm, zero-padded', () => {
    const d = new Date(2024, 0, 2, 3, 4, 59);
    expect(formatDate(d.toISOString())).toBe('2024-01-02 03:04');
  });

  it('formats a late-in-the-year time', () => {
    const d = new Date(2025, 11, 31, 23, 59);
    expect(formatDate(d.toISOString())).toBe('2025-12-31 23:59');
  });

  it('returns "" for missing or invalid input', () => {
    expect(formatDate(undefined)).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate('not a date')).toBe('');
  });
});

describe('colorFor', () => {
  const palette = [
    Color.Blue,
    Color.Green,
    Color.Orange,
    Color.Purple,
    Color.Red,
    Color.Yellow,
    Color.Magenta,
  ];

  it('is stable for the same name', () => {
    expect(colorFor('reading')).toBe(colorFor('reading'));
  });

  it('always returns a palette colour', () => {
    for (const name of [
      '',
      'a',
      'reading',
      '中文',
      'a very long tag name '.repeat(50),
    ])
      expect(palette).toContain(colorFor(name));
  });

  it('uses more than one colour across names', () => {
    const colors = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(colorFor));
    expect(colors.size).toBeGreaterThan(1);
  });
});
