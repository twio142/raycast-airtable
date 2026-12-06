import { pinyin } from 'pinyin-pro';

const CJK = /[㐀-䶿一-鿿豈-﫿]/;
const memo = new Map<string, string[]>();

export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

function syllables(text: string, pattern: 'pinyin' | 'first'): string {
  return pinyin(text, {
    pattern,
    toneType: 'none',
    type: 'array',
    v: true,
  })
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Full toneless pinyin and initials for one string: the whole string and each word in it. */
function keywordsFor(text: string): string[] {
  const cached = memo.get(text);
  if (cached)
    return cached;
  const out = new Set<string>();
  if (hasCjk(text)) {
    const words = text.split(/[\s\p{P}\p{S}]+/u).filter(w => hasCjk(w));
    for (const part of [text, ...words]) {
      const full = syllables(part, 'pinyin');
      const initials = syllables(part, 'first');
      if (full)
        out.add(full);
      if (initials)
        out.add(initials);
    }
  }
  const result = [...out];
  memo.set(text, result);
  return result;
}

/**
 * `keywords` for a list item so built-in filtering matches pinyin, e.g. `中文` gives `zhongwen`
 * and `zw`. `pinyin-pro` is only called for strings that contain CJK characters.
 */
export function pinyinKeywords(...texts: (string | undefined)[]): string[] {
  const out = new Set<string>();
  for (const t of texts) {
    if (t) {
      for (const k of keywordsFor(t)) out.add(k);
    }
  }
  return [...out];
}
