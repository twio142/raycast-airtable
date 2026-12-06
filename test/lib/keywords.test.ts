import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasCjk, pinyinKeywords } from '../../src/lib/keywords';

const spy = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('pinyin-pro', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pinyin-pro')>();
  return {
    ...actual,
    pinyin: ((text: string, opts: unknown) => {
      spy.calls.push(text);
      return (actual.pinyin as (t: string, o: unknown) => unknown)(text, opts);
    }) as typeof actual.pinyin,
  };
});

beforeEach(() => {
  spy.calls.length = 0;
});

describe('hasCjk', () => {
  it.each([
    ['中文', true],
    ['abc 中', true],
    ['㐀', true],
    ['豈', true],
    ['hello', false],
    ['', false],
    ['café ü', false],
    ['ひらがな', false],
  ])('%j -> %s', (text, expected) => {
    expect(hasCjk(text)).toBe(expected);
  });
});

describe('pinyinKeywords', () => {
  it('gives full toneless pinyin and initials for a CJK string', () => {
    const kw = pinyinKeywords('中文');
    expect(kw).toContain('zhongwen');
    expect(kw).toContain('zw');
  });

  it('adds keywords per CJK word as well as for the whole string', () => {
    const kw = pinyinKeywords('学习 笔记');
    expect(kw).toEqual(expect.arrayContaining(['xuexi', 'xx', 'biji', 'bj']));
  });

  it('writes ü as v', () => {
    expect(pinyinKeywords('绿')).toContain('lv');
  });

  it('only contains lowercase ASCII letters and digits', () => {
    for (const k of pinyinKeywords('Hello 中文, World! 学习'))
      expect(k).toMatch(/^[a-z0-9]+$/);
  });

  it('returns nothing for non-CJK text and never calls pinyin-pro for it', () => {
    expect(pinyinKeywords('hello', 'example.com', 'Tag')).toEqual([]);
    expect(spy.calls).toEqual([]);
  });

  it('only calls pinyin-pro for the CJK arguments', () => {
    pinyinKeywords('english only', '汉字测试');
    expect(spy.calls.length).toBeGreaterThan(0);
    expect(spy.calls.every(t => /[\u4E00-\u9FFF]/.test(t))).toBe(true);
  });

  it('skips undefined and empty arguments', () => {
    expect(pinyinKeywords(undefined, '', undefined)).toEqual([]);
  });

  it('deduplicates across arguments', () => {
    const kw = pinyinKeywords('中文', '中文');
    expect(new Set(kw).size).toBe(kw.length);
  });

  it('memoises per string', () => {
    pinyinKeywords('记忆测试');
    const first = spy.calls.length;
    pinyinKeywords('记忆测试');
    expect(spy.calls.length).toBe(first);
  });
});
