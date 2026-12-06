# Raycast Airtable v0.2: Specification

Changes on top of [v0.1](../v0.1/SPEC.md). Everything not mentioned here stays as v0.1 specifies it, including the platform rules (Tinycast first, `@raycast/api` only).

Items marked **[default]** are decisions taken without explicit discussion; review them before building.

## Goals

- Filter the Links view by tag and category from the search bar, with `#tag` and `/category` tokens.
- OAuth sign-in (carried over from v0.1's "Possible later"). Not specified yet; it follows the search filters and gets its own section in this file when it is.

## Non-goals

- Filtering through the search bar dropdown. The dropdown keeps only the status filter (Unread / Done / All).
- Autocompletion of tag or category names in the search bar. Raycast's search bar has no such API.
- Filter tokens in the Lists view. Lists have no tags or categories.
- Saved searches.

## Search syntax

Applies to the Links view, both as its own command and as a list's pushed Links view.

The search text is split on whitespace into words. Each word is one of:

| Word          | Meaning                                                 |
| ------------- | ------------------------------------------------------- |
| `#name`       | tag filter: the link has a tag that starts with `name`  |
| `/name`       | category filter: the link's category starts with `name` |
| anything else | free text, matched as described under Free text         |

- A word is a token only if `#` or `/` is its **first** character. `c#` and `a/b` are free text.
- A bare `#` or `/` (nothing after it) is ignored, so the list doesn't change while the user is still typing the name **[default]**.
- Prefix matching is case-insensitive. For a tag or category containing CJK characters, the prefix also matches its full toneless pinyin or its initials, the same keywords v0.1 builds (`#zw` and `#zhong` both match `中文`) **[default]**.
- Tag and category names never contain spaces, so a token ending at whitespace always covers a whole name.

### Combining

- **Several `#` tokens: all must match** (AND). `#js #perf` shows links that have a tag starting with `js` and a tag starting with `perf`. One tag may satisfy several tokens (`#re #rea` both match `react`).
- **Several `/` tokens: any may match** (OR) **[default]**. A link has at most one category, so AND would always be empty for two different prefixes; OR lets `/read /watch` show both categories.
- Tag tokens, category tokens and free text are combined with AND, and all of it is applied on top of the status dropdown and, in a list's view, the list.
- A link without tags never matches a `#` token; a link without a category never matches a `/` token.

### Free text

Turning on tokens means the view filters itself (`filtering={false}` plus `onSearchTextChange`): Raycast's built-in filtering would match the raw `#name` text against titles and keywords and hide everything. To keep behaviour the same whether or not a token is present, the view **always** filters itself, also when the search text has no tokens **[default]**.

- Each free-text word must be found, as a case-insensitive substring, in the link's title or in one of its v0.1 keywords: tags, category, list names, URL host, and the pinyin keywords of any of these and of the title.
- Results keep v0.1's order (newest first by `Created`). There is no match ranking; Raycast's built-in ranking is lost **[default]**.
- Empty search text shows all links, as before.

## UI changes

- Search bar placeholder: `Search links, #tag, /category`, or `Search links in <list>, #tag, /category` in a list's view **[default]**.
- Empty view: when the search text is not empty and nothing matches, title "No matching links" with the same actions as v0.1's empty view **[default]**. With an empty search text the v0.1 "No links" view is unchanged.

## Implementation

- New `src/lib/search.ts`, pure and unit-tested in `test/lib/search.test.ts`:
    - `parseQuery(text): { tags: string[], categories: string[], words: string[] }`, lower-cased, with bare `#` / `/` dropped.
    - `matchLink(entry, query): boolean`, where `entry` holds the link plus its precomputed lower-cased title, keywords, and per-tag / category match strings (name plus pinyin).
- `links-view.tsx` builds these entries in the existing `rows` memo (once per data or status change, not per keystroke), keeps the search text in state via `onSearchTextChange`, and filters `rows` with `matchLink` in a second memo. The `keywords` prop on `List.Item` is dropped, since built-in filtering is off.
- The `keywordsFor` helper in `links-view.tsx` moves to `search.ts`.
- No throttling: filtering is local and the cache is small enough to scan on every keystroke.

## Before building

- Verify in Tinycast that `onSearchTextChange` fires on every keystroke with `filtering={false}` (shared research §2 only confirms `filtering={false}` itself), and that `#` and `/` typed into the search bar reach the command instead of being taken as shortcuts.
