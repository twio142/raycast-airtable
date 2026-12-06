# Raycast Airtable: Specification

A Raycast extension for a personal Airtable base used as a bookmark manager / read-it-later list, ported from the Alfred workflow in `../alfred-airtable`. The primary host is **Tinycast**, so every feature must work there; Raycast compatibility follows as long as the extension stays within the API surface below.

Evidence, measurements and open questions behind these decisions are in [RESEARCH.md](RESEARCH.md). Shared findings about Tinycast and the Raycast API are in `../alfred-to-tinycast/RESEARCH.md` (cited below as "shared research §n").

Items marked **[default]** are decisions taken without explicit discussion; review them before building.

## Goals

- Browse and search links, filtered by done state, with a detail panel.
- Browse lists, with a detail panel, and open a list's links.
- Add, edit, complete and delete links through a form instead of Alfred's prefix syntax.
- Edit a list's name and note through a form; delete lists.
- Feel instant: show cached data first, sync in the background.

## Non-goals

- The link copier (list → Markdown file → list) in either direction.
- A menu-bar command.
- OAuth sign-in. v0.1 uses a Personal Access Token; OAuth through `OAuth.PKCEClient` is planned for v0.2 (RESEARCH §4).
- Sharing a token or cache with the Alfred workflow. This extension keeps its own storage.
- Supporting arbitrary bases. Table and field names are fixed to the personal base (see Data model).
- Publishing to the Raycast Store.

## Platform rules

Tinycast runs extensions in JavaScriptCore, one foreground command at a time, discarding the engine on exit (shared research §1).

- Pure TypeScript + React with `@raycast/api` only. No `@raycast/utils`, no native binaries, no Go.
- Use only APIs Tinycast lists as supported: `List` (with item detail), `Detail` with `Metadata`, `Form` (text field, text area, dropdown, tag picker, checkbox), `ActionPanel`, `Cache`, `LocalStorage`, `environment`, `getPreferenceValues`, `showToast`, `confirmAlert`, `useNavigation`, `openExtensionPreferences`, `Clipboard`, `fetch`, `fs/promises`, `path`, `closeMainWindow`, `showHUD`, `getFrontmostApplication`, and `child_process.spawn` (only for `/usr/bin/osascript` in Save Current Tab).
- Do not use `AI`, `BrowserExtension`, `WindowManagement`, `net`, `tls`, or streaming responses.
- No in-memory state is expected to survive between runs; persist to disk or `Cache`.
- Every dependency must bundle without Node built-ins (`esbuild --platform=neutral` succeeds).

## Preferences

| Name     | Type        | Required | Notes                                                                                                                                                                     |
| -------- | ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`  | `password`  | yes      | Airtable Personal Access Token. Description tells the user to create it at airtable.com/create/tokens, limited to this base, with the scopes listed under Authentication. |
| `baseId` | `textfield` | yes      | The base ID (`app…`), from the base's URL.                                                                                                                                |

Setup instructions live in each preference's `description`, since `help.md` isn't supported in Tinycast (shared research §2).

## Authentication

- Every request sends `Authorization: Bearer <token>`.
- Required token scopes: `data.records:read`, `data.records:write`, `schema.bases:read`, `schema.bases:write`. `typecast` creating new tags is verified with this set; whether it works without `schema.bases:write` was not tested (RESEARCH §3).
- On `401` / `403`, or `404` for the base: no retry. Show a failure toast with an "Open Extension Preferences" action that calls `openExtensionPreferences`. Cached data stays on screen.

## Airtable API

Base URL `https://api.airtable.com/v0`. Details and limits in RESEARCH §3.

### Reads

- `GET /{baseId}/Links` and `GET /{baseId}/Lists` with `fields[]`, `filterByFormula`, `pageSize=100`, paginated by `offset`. Pages of one table are fetched one after another (the offset chains them); the two tables run in parallel.
- `GET /meta/bases/{baseId}/tables` for the choices of `Links.Category` and `Links.Tags`.

### Writes

- `POST` / `PATCH` / `DELETE` on `/{baseId}/Links` and `/{baseId}/Lists`, at most 10 records per request, `typecast: true` on create and update so new tags are created as select options.
- After a successful write, patch the local cache with the records the response returns. No forced full sync after writes (the Alfred workflow did one after every change).

### Rate limiting

- One limiter per command run: at most 5 requests per second.
- On `429`: wait 30 seconds once, retry once, then fail with a toast.

## Data model

Fixed table and field names from the personal base.

**Link** (`Links` table)

| Field           | Airtable type      | Use                                               |
| --------------- | ------------------ | ------------------------------------------------- |
| `Name`          | text               | title                                             |
| `URL`           | URL                | opened on Return                                  |
| `Note`          | long text          | shown in detail, editable                         |
| `Category`      | single select      | one of the schema's choices, or none              |
| `Tags`          | multiple select    | schema's choices; new ones created via `typecast` |
| `Lists`         | link to `Lists`    | list membership                                   |
| `Done`          | checkbox           | read state                                        |
| `Created`       | created time       | detail metadata, sort                             |
| `Last Modified` | last modified time | detail metadata                                   |
| `Record URL`    | formula            | "Open Record in Airtable" action                  |

**List** (`Lists` table)

| Field           | Airtable type      | Use                              |
| --------------- | ------------------ | -------------------------------- |
| `Name`          | text               | title                            |
| `Note`          | long text          | shown in detail, editable        |
| `Last Modified` | last modified time | detail metadata                  |
| `Record URL`    | formula            | "Open Record in Airtable" action |

**List membership is derived from `Links.Lists` only.** The reciprocal `Lists.Links` field is not fetched: a link write changes it on the Airtable side, and keeping both copies in sync locally would need extra fetches. A list's link count and done count are computed from cached links.

Sorting **[default]**: links newest first by `Created`; lists by `Name`.

## Storage and caching

All under `environment.supportPath`, as JSON:

| File         | Contents                                                         |
| ------------ | ---------------------------------------------------------------- |
| `links.json` | `{ syncedAt, links: Link[] }`                                    |
| `lists.json` | `{ syncedAt, lists: List[] }`                                    |
| `meta.json`  | `{ syncedAt, fullScanAt, categories: string[], tags: string[] }` |

The page-title cache uses `Cache` (small values, keyed by URL).

### Sync

A stale-while-revalidate hook used by every view: render from the JSON files immediately, then sync if stale, showing `isLoading` while it runs.

- **Stale** means `syncedAt` older than 5 minutes **[default]** (the Alfred default; its `MAX_AGE` setting is not carried over as a preference).
- **Incremental sync:** fetch records of both tables with `filterByFormula = IS_AFTER(LAST_MODIFIED_TIME(), '<syncedAt − 60 s>')`, merge them by ID, and refresh the schema choices. The 60-second overlap covers clock skew and same-second edits; merging by ID makes the overlap harmless.
- **Deletion check (full ID scan):** list all record IDs of both tables (`fields[]=Name`) and drop cached records that are gone. Runs only when `fullScanAt` is older than 24 hours **[default]** or on the Refresh action, not on every sync as in the Alfred workflow.
- **Rebuild Cache** action: delete the JSON files and fetch everything.
- **First run:** no files yet, so do a full fetch with no filter.
- Write the files only after a sync succeeds; a failed sync leaves the cache untouched and shows a failure toast.

## Fetching page titles

Used by Add Link when the input is a bare URL.

- `fetch` the URL, read `og:title`, falling back to `<title>`; decode HTML entities; trim. No `defuddle` (the Alfred workflow called its CLI).
- Timeout 8 seconds **[default]**.
- Cache results in `Cache` for 10 minutes, including failures (empty title), so a failing page isn't refetched on every form open. This matches the Alfred `titleTTL`.
- On failure the Name field stays empty with a placeholder; the user types a title.

## Matching

`List.Item` `keywords` for links: tags, category, list names, and the URL's host. For any of these or the title that contains CJK characters, add full toneless pinyin per word plus initials (shared research §6), with `pinyin-pro`, called only for CJK strings. Reuse `../raycast-pocketcasts/src/lib/keywords.ts`.

Lists get pinyin keywords for their name the same way.

## Commands

### Links

`List` with `isShowingDetail` toggled by an action, all links from the cache.

- **Search bar dropdown:** Unread (default **[default]**), Done, All. The choice is remembered with `storeValue`.
- **Item:** title = `Name`; icon = link / checkmark by `Done`; accessories: category, and tag count when the detail is hidden.
- **Detail panel:** see Link detail.
- **Empty view:** "No links" with Add Link and Refresh actions.

### Lists

`List` of all lists.

- **Item:** title = `Name`; accessory: `done/total` link count.
- **Detail panel:** see List detail.
- **Return** pushes the Links view for that list (same component with a list filter, same status dropdown).

### Add Link

One `text` argument, `url`, optional.

- Argument accepts a bare URL or a Markdown link `[title](url)` (the Alfred `parseLinkInput` behaviour). Blank argument: use the clipboard if it holds a URL or Markdown link, otherwise open the form empty.
- If the URL already exists in the cache, open the editor for that link instead and say so in a toast **[default]**.
- Otherwise open the Link editor in create mode, with the title fetched as above (form shows `isLoading` while fetching).
- After saving: close the window and confirm with a HUD ("Link added" / "Link saved"). `popToRoot` is not used: in Tinycast it re-opens the window.

### Save Current Tab

No arguments. Same flow as Add Link (shared `AddLinkFlow` component: duplicate check, form, close + HUD), with a different source:

- `getFrontmostApplication()`; if its bundle ID is a supported browser, read the active tab's URL and title with AppleScript (`osascript`, 5 s timeout) and pre-fill both. `BrowserExtension` is unavailable in Tinycast, hence AppleScript.
- Supported: Safari, Safari Technology Preview (`current tab of front window`, `name`), and Chromium browsers: Chrome (stable, beta, canary), Chromium, Brave, Edge, Arc, Vivaldi, Opera (`active tab of front window`, `title`). Firefox has no AppleScript tab access.
- Frontmost app isn't a supported browser: failure toast "No browser in front", empty form.
- Reading fails (Automation permission denied, no window): failure toast with the error, empty form. The first run per browser triggers macOS's Automation permission prompt for Tinycast (or Raycast).
- A non-`http(s)` tab URL is put in the URL field, where validation explains the problem.

### Link editor (form, pushed or opened by Add Link or Save Current Tab)

| Field    | Component        | Notes                                                                                                               |
| -------- | ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| Title    | `Form.TextField` | required                                                                                                            |
| URL      | `Form.TextField` | required, validated as an absolute `http(s)` URL                                                                    |
| Note     | `Form.TextArea`  |                                                                                                                     |
| Category | `Form.Dropdown`  | "None" plus the schema's choices                                                                                    |
| Tags     | `Form.TagPicker` | the schema's choices                                                                                                |
| New tags | `Form.TextField` | comma-separated; merged into Tags on submit, created by `typecast`. Needed because `TagPicker` can't create values. |
| Lists    | `Form.TagPicker` | all cached lists by name                                                                                            |
| Done     | `Form.Checkbox`  | edit mode only                                                                                                      |

- Submit (⌘↵) creates or updates the record, patches the cache, shows a success toast, and pops back.
- Opened from a list's Links view in create mode: that list is preselected.

### List editor (form)

Name (`Form.TextField`, required) and Note (`Form.TextArea`). Used for edit, and for create from the Lists view's "New List" action.

### Link actions

| Action                                      | Shortcut                        |
| ------------------------------------------- | ------------------------------- |
| Open URL                                    | ↵                               |
| Edit Link                                   | `Keyboard.Shortcut.Common.Edit` |
| Mark as Done / Mark as Unread               | ⌘D **[default]**                |
| Copy URL                                    | `Common.Copy`                   |
| Copy as Markdown `[name](url)`              | `Common.CopyName` **[default]** |
| Open Record in Airtable                     | `Common.Open`                   |
| Toggle Detail                               | ⌘I **[default]**                |
| Add Link                                    | `Common.New`                    |
| Delete Link (with `confirmAlert`)           | `Common.Remove`                 |
| Refresh (incremental sync + deletion check) | `Common.Refresh`                |
| Rebuild Cache                               | ⌘⇧R **[default]**               |

Mark as Done is hidden on done links and Mark as Unread on unread ones, as a single toggle.

### List actions

| Action                                                                | Shortcut                         |
| --------------------------------------------------------------------- | -------------------------------- |
| Show Links                                                            | ↵                                |
| Edit List                                                             | `Common.Edit`                    |
| Add Link to List                                                      | `Common.New`                     |
| New List                                                              | ⌘⇧N **[default]**                |
| Open Record in Airtable                                               | `Common.Open`                    |
| Toggle Detail                                                         | ⌘I                               |
| Delete List and Its Links (with `confirmAlert` naming the link count) | `Common.Remove`                  |
| Delete List, Keep Links (with `confirmAlert`)                         | `Common.RemoveAll` **[default]** |
| Refresh / Rebuild Cache                                               | as for links                     |

### Link detail

`List.Item.Detail` with `markdown` for the title and note only, and `metadata` for everything else. Metadata labels truncate long and multi-line text in Tinycast (RESEARCH §2), so free text goes in the Markdown.

**Markdown:** `# <Name>`, then the note as the body. Each line of the note becomes its own paragraph (Tinycast has no hard line breaks, shared research §2); blank lines are dropped. A leading `#`, `>`, `-` or digit-dot in a note line is escaped so it shows literally. No note: heading only.

**Metadata**, in this order, each omitted when empty:

| Label         | Component                                          |
| ------------- | -------------------------------------------------- |
| URL           | `Metadata.Link` (text = host + path, target = URL) |
| Status        | `Metadata.Label` (Done / Unread, with icon)        |
| Category      | `Metadata.TagList` (one item)                      |
| Tags          | `Metadata.TagList`                                 |
| Lists         | `Metadata.TagList`                                 |
| —             | `Metadata.Separator`                               |
| Created       | `Metadata.Label`                                   |
| Last Modified | `Metadata.Label`                                   |
| Airtable      | `Metadata.Link` to `Record URL`                    |

### List detail

Same split as Link detail: **Markdown** `# <Name>` and the note as the body, formatted the same way. **Metadata:**

| Label         | Component                       |
| ------------- | ------------------------------- |
| Links         | `Metadata.Label` (total)        |
| Unread        | `Metadata.Label`                |
| Done          | `Metadata.Label`                |
| —             | `Metadata.Separator`            |
| Last Modified | `Metadata.Label`                |
| Airtable      | `Metadata.Link` to `Record URL` |

The list's links themselves are not repeated in the detail; Return opens them.

## Error handling

- Missing or rejected token / base ID: failure toast with "Open Extension Preferences" (see Authentication).
- Network failure or `5xx` during sync: failure toast, cached data stays.
- `422` on a write: failure toast with Airtable's `error.message`; the form stays open with its values.
- Delete or update of a record that no longer exists (`404`): drop it from the cache and say so in a toast.
- The `401` retry loop of the Alfred workflow is not carried over (RESEARCH §1).

## Project layout

```
package.json
src/
  links.tsx          # Links command
  lists.tsx          # Lists command
  add-link.tsx       # Add Link command
  save-tab.tsx       # Save Current Tab command
  components/
    links-view.tsx   # shared by Links and a list's pushed view
    add-link-flow.tsx # shared by Add Link and Save Current Tab
    link-form.tsx
    list-form.tsx
    link-detail.tsx
    list-detail.tsx
  lib/
    airtable.ts      # typed client: reads, writes, schema, errors
    limit.ts         # rate limiter (5 req/s), from pocketcasts
    sync.ts          # incremental sync, deletion check, rebuild
    storage.ts       # JSON files in supportPath
    hooks.ts         # stale-while-revalidate hook
    title.ts         # page title fetching and caching
    browser.ts       # frontmost browser tab via osascript
    keywords.ts      # pinyin keywords, from pocketcasts
    parse.ts         # URL / Markdown link input parsing
    toast.ts
specs/v0.1/
```

## Build and install

As in shared research §4: `"build": "ray build -e dist"` (output in `~/.config/raycast/extensions/airtable`), `"dev": "ray develop"`, `author` set in the manifest, `@raycast/api` 2.x. Install in Tinycast with Settings → Extensions → Install from Raycast, and reinstall after every build.

## Before building the commands

Answered by the probe command (`src/probe.tsx`) on 2026-12-06; results in RESEARCH §2 and §3. The probe command and its `Report` helper are removed when the real commands are added.

## Possible later

- **v0.2:** OAuth sign-in with `OAuth.PKCEClient` as an alternative to the token (RESEARCH §4). The data layer only needs a function that returns a bearer token, so v0.1 should keep token lookup behind one such function.
- Filtering the Links view by tag or category from the dropdown.
