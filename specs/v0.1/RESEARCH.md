# Research

Background for [SPEC.md](SPEC.md). Shared findings about Tinycast and the Raycast API are in `../alfred-to-tinycast/RESEARCH.md` and are not repeated here.

Tags, as in the shared research:

- **[verified]**: observed during a build or probe.
- **[code]**: read in the Alfred workflow's Go source (`../alfred-airtable`, as of 2026-12-06).
- **[docs]**: stated in Airtable's, Raycast's or Tinycast's documentation, checked on 2026-12-06.
- **[memory]**: from prior knowledge of the Airtable API, not checked against its docs in this project yet. Verify before relying on it.
- **[open]**: not answered yet.

## 1. The Alfred workflow (`../alfred-airtable`)

### Features

- **Links view:** all links, or one list's links. Item subtitle shows done mark, tags, list names, category and note; Quick Look opens the URL. [code]
- **Lists view:** lists with link counts; selecting one shows its links. [code]
- **Link modifiers:** ⌘ mark done, ⌥ edit, ⇧ send to link copier, ⌥⇧ open record, ⌃ delete, fn rebuild cache. Return passed `[name](url)` on as text. [code]
- **List modifiers:** ⌘ add link to list, ⇧ send to link copier, ⌃ delete list and its links, ⌃⌥ delete list but keep links, ⌥⇧ open record, fn rebuild cache. [code]
- **Editor (`editLink`, ~450 lines):** one Alfred script filter driven by typed prefixes: a URL edits the URL, plain text the title or note, `#tag` adds or creates a tag, `/category` sets the category, `@list` adds to a list; ⌘ on a current value removes it. State travels between steps in workflow variables (`title`, `URL`, `note`, `category`, `tags`, `listIDs`, `done`, with `__NONE__` meaning "cleared"). [code]
- **Add link:** input as a bare URL or a Markdown link; a bare URL gets its title from `defuddle parse <url> -p title`. [code]
- **Link copier:** list → Markdown file of `- [name](url)` lines and back. Dropped in this port.

### How it works

- Go binary, one process per keystroke, cache in sqlite (`airtable.db`) with `Links`, `Lists` and `Metadata` tables. [code]
- **Sync:** if the cache is older than `MAX_AGE` (default 5 minutes), a detached copy of the binary runs five goroutines: changed links, changed lists (both via `IS_AFTER(LAST_MODIFIED_TIME(), '<lastSyncedAt>')`), all link IDs, all list IDs (for deletions), and the schema (Tags and Category choices). [code]
- **Fields fetched:** Links: `Name`, `Note`, `URL`, `Category`, `Tags`, `Last Modified`, `Record URL`, `Done`, `Lists`. Lists: `Name`, `Note`, `Last Modified`, `Record URL`, `Links`. A list's done count and status are computed in SQL. [code]
- **Writes:** batches of 10 records, `typecast: true` on create and update, then a forced full sync. [code]
- **Rate limit:** `golang.org/x/time/rate` at 5 requests/second, burst 1. Added after concurrent pagination hit Airtable's limit. [code]
- **Auth:** OAuth with PKCE (`CLIENT_ID`, `REDIRECT_URI` from workflow variables), scopes `data.records:read`, `data.records:write`, `schema.bases:read`, `schema.bases:write`. The binary starts a local HTTP server on the `localhost` port of the redirect URI for the callback; refreshing a token means starting the server and `curl`-ing its own `/refresh` endpoint. Tokens are stored in the sqlite `Metadata` table. [code]
- **Page titles:** cached in `Metadata` as `timestamp\ttitle` for 10 minutes, failures included. [code]

### Things not to carry over

- **Unbounded `401` retry:** `fetchRecords` clears the tokens, re-authenticates and calls itself again on every `401`, with no limit. [code]
- **Full ID scans on every sync:** two complete paginated scans of both tables each time, only to detect deletions. SPEC runs them at most daily or on demand.
- **Forced full sync after each write:** the write responses already contain the updated records.
- **Local OAuth server and `curl` refresh:** can't run in Tinycast (`net` is unsupported, shared research §1). See §4.
- **`defuddle` subprocess** for titles: replaced by `fetch` and reading `og:title` / `<title>`.
- **Prefix-syntax editor and `__NONE__` sentinels:** replaced by a form.
- **Link copier** files written into the working directory: feature dropped.

## 2. Tinycast points that matter here

From the shared research, the ones this extension leans on:

- `Form` supports every field type, including tag picker and dropdown. [docs]
- `List` `onSelectionChange` needs an `id` on every item; `keywords` filtering works with pinyin. [verified in shared research]
- Detail Markdown has no hard line breaks and only renders standalone `http(s)`/`data:` images; notes must be split into paragraphs. [verified in shared research]
- `@raycast/utils` is not documented for Tinycast, so the stale-while-revalidate hook is hand-written. [docs]
- `OAuth` is listed as supported; sign-in has to start from a command. [docs]

### Probe results in Tinycast (2026-12-06)

From `src/probe.tsx`, checked by the user. [verified]

- **Metadata-only `List.Item.Detail`** (no `markdown`) renders: `Label` (with icon), `Link`, `TagList` with colours, `Separator`. A `TagList` with 25 tags and the items below it display.
- **`Metadata.Label` truncates** long single-line text and multi-line text. Free text (title, note) therefore goes in the detail's `markdown`, the rest stays as metadata.
- **`Form`** with `TextField`, `TextArea`, `Dropdown`, two `TagPicker`s and `Checkbox` works with 120 synthetic choices and with the real base's tags, categories and lists; submitted values arrive intact.
- **`List.Dropdown` `storeValue`** persists the choice across command runs.

## 3. Airtable API

- **Rate limit:** 5 requests per second per base, plus 50 requests per second across all of one user's personal-access-token traffic. Exceeding either returns `429`, after which requests fail for 30 seconds. [docs, Rate limits]
- **Reads:** `pageSize` is at most 100 (also the default). If more records remain, the response carries an `offset` to pass to the next request, so one table's pages are sequential. [docs, List records]
- **URL length:** requests must be shorter than 16,000 characters; long `filterByFormula` values count. Ours are short. [docs, List records]
- **Writes:** at most 10 records per create, update or delete request. [code; the Alfred workflow's comment cites the API. Not found in the rendered doc pages read on 2026-12-06] The probe's `DELETE` with 11 made-up IDs returned `404 NOT_FOUND` ("Could not find a record with ID …") rather than a limit error, so Airtable checks IDs before (or without) checking the count; inconclusive. [verified] The spec keeps batches of 10, which is safe either way.
- **`typecast: true`:** best-effort conversion of string values. For single and multiple select fields, a value that doesn't exactly match an existing choice **creates a new choice**; without `typecast` the request fails with `INVALID_MULTIPLE_CHOICE_OPTIONS`. [docs, Field model and Create records]
- **Incremental fetch:** `filterByFormula=IS_AFTER(LAST_MODIFIED_TIME(), '<ISO time>')` works in the Alfred workflow. `LAST_MODIFIED_TIME()` has second precision, hence the 60-second overlap in SPEC. [code; overlap reasoning is ours]
- **Deletions:** no "deleted since" query appears among the record endpoints; listing all IDs and diffing is the way short of webhooks. [docs, by absence]
- **Schema:** `GET /v0/meta/bases/{baseId}/tables` (Get base schema) lists tables, fields and select choices; covered by `schema.bases:read`. [docs, Scopes; code]
- **`typecast` with a token:** creating a record with a new tag through `typecast` succeeded in the probe (2026-12-06) with a token holding `data.records:read`, `data.records:write`, `schema.bases:read` and `schema.bases:write` [verified]. Whether it works without `schema.bases:write` was not tested; the docs suggest it does, since `schema.bases:write` lists only table and field endpoints [docs]. SPEC requires all four scopes. (`GET /meta/whoami` returns scopes only for OAuth tokens, not personal access tokens [docs, Get user ID & scopes].)
- **Scopes:** `data.records:write` covers create, update and delete records. `schema.bases:write` covers create base, create/update table and create/update field; record writes with `typecast` are not listed under it. [docs, Scopes]
- **Linked records:** writing `Links.Lists` updates the reciprocal `Lists.Links` on Airtable's side. [memory] SPEC therefore derives membership from `Links.Lists` alone.
- **Personal Access Tokens:** created at airtable.com/create/tokens; granted chosen scopes and chosen bases or workspaces; act as the creating user within those limits; sent as `Authorization: Bearer`. The token value is shown once. The guide mentions no expiry. [docs, Personal access tokens]
- **OAuth tokens:** access tokens expire after 60 minutes; refresh tokens are valid for 60 days and refreshing invalidates the previous access and refresh tokens (rotation). A `409` means the token was refreshed recently (concurrent refresh). PKCE with `S256`; the client secret is optional and only needed for server-side token requests. [docs, OAuth reference and OAuth integrations guide]
- **OAuth redirect URI rules:** must exactly match one registered with the integration; HTTPS is required except for localhost (which may use HTTP); hosts must be on the public suffix list unless localhost; no fragments, wildcards or userinfo; and the redirect URI **must not itself redirect** the user. [docs, OAuth reference §Redirect URI]

## 4. Authentication: decision

Options discussed on 2026-12-06:

- **A. Personal Access Token** as a `password` preference: no refresh logic, behaves the same in both hosts; costs a long-lived secret and a manual setup step.
- **B. Raycast `OAuth.PKCEClient`** with the existing Airtable OAuth integration: no secret to paste, revocable per integration; blocked by the open questions below.
- **C. Token now, OAuth later** behind a preference, without changing the data layer.

**Chosen: C.** v0.1 ships with a token. OAuth with `OAuth.PKCEClient` is planned for **v0.2**; per the user (2026-12-06), `PKCEClient` works for this. The notes below are input for the v0.2 spec, not blockers.

OAuth questions for a later probe:

What Airtable's redirect rules (§3) mean for the options:

- **Custom schemes are out.** `raycast://oauth?...` (Raycast's App redirect) or any Tinycast scheme can't be registered: HTTPS only, except localhost. [docs]
- **`http://localhost:<port>`** is allowed (the Alfred workflow used it), but neither host can listen on a port from an extension: `net` fails in Tinycast. [docs]
- **Raycast's Web redirect** `https://raycast.com/redirect?packageName=Extension` is HTTPS, but it works by redirecting on to `raycast://`, which Airtable's rules forbid ("must not itself redirect"). Whether Airtable enforces this at registration or at runtime is unknown. [open] Even if accepted, the final hop opens Raycast, not Tinycast.
- **Raycast's PKCE proxy** (`oauth.raycast.com`), used by some store extensions, ties the flow to Raycast. [open whether it exists for Airtable and whether Tinycast emulates it]
- **A self-hosted HTTPS bounce page** that forwards the code to the host's scheme would pass registration but breaks the same "no redirect" rule, and is infrastructure to run.

Questions for the v0.2 spec:

1. Which redirect does Tinycast's `OAuth.PKCEClient` actually use, and does it handle `raycast.com/redirect`? [open]
2. Does Airtable accept `https://raycast.com/redirect?...` as a registered redirect URI? [open]
3. Token lifetimes are confirmed (§3): with `PKCEClient` storing tokens, not opening either host for 60 days means signing in again, and two hosts sharing one authorization would invalidate each other's tokens on refresh (rotation).

## 5. Page titles

- `og:title` is preferred over `<title>`: many sites append the site name to `<title>`. [ours]
- No HTML parser dependency is needed for two meta tags: a regex over the first ~64 KB plus entity decoding is enough. If that proves fragile, `node-html-markdown` is already proven in Tinycast (shared research §3) but heavier than needed. [ours]
- Sites behind bot protection or login return no useful title; the user types one. [ours]

## 6. Open questions

Answered by the probe (§2, §3): detail rendering, form choices, `storeValue`, `typecast` creating a tag.

1. Not pursued: whether `typecast` creates a new tag without `schema.bases:write`. SPEC requires the scope instead.
2. The 10-records-per-write limit (§3): inconclusive, kept as a safe batch size.
3. The reciprocal linked-record behaviour (still **[memory]**); check while building the link editor.
4. OAuth questions in §4, for v0.2.

## Sources

- `../alfred-airtable/` Go source: `main.go`, `airtable.go`, `api.go`, `cache.go`, `interaction.go`, `oauth.go`, `utils.go`.
- `../alfred-to-tinycast/RESEARCH.md`.
- `../raycast-pocketcasts/specs/v0.1/` for structure and reusable modules.
- [Tinycast: What works](https://tinycast.dev/docs/extensions/compatibility)
- [Raycast API: OAuth](https://developers.raycast.com/api-reference/oauth)
- [Airtable Web API](https://airtable.com/developers/web/api/introduction), read on 2026-12-06: [Rate limits](https://airtable.com/developers/web/api/rate-limits), [List records](https://airtable.com/developers/web/api/list-records), [Create records](https://airtable.com/developers/web/api/create-records), [Update multiple records](https://airtable.com/developers/web/api/update-multiple-records), [Delete multiple records](https://airtable.com/developers/web/api/delete-multiple-records), [Field model](https://airtable.com/developers/web/api/field-model), [Scopes](https://airtable.com/developers/web/api/scopes), [Personal access tokens](https://airtable.com/developers/web/guides/personal-access-tokens), [OAuth integrations](https://airtable.com/developers/web/guides/oauth-integrations), [OAuth reference](https://airtable.com/developers/web/api/oauth-reference)
