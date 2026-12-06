# Raycast Airtable

A Raycast / Tinycast extension for a personal Airtable base used as a bookmark manager and read-it-later list. Tinycast is the primary host.

## Commands

- **Links**: browse and search all links, filtered by Unread / Done / All, with a detail panel. Open, edit, mark done, copy, delete. In the search bar, `#name` keeps links with a tag starting with `name` (several `#` words must all match), and `/name` keeps links whose category starts with `name`.
- **Lists**: browse lists with done/total counts and a detail panel; open a list's links, edit, create or delete lists.
- **Add Link**: takes a URL or a Markdown link `[title](url)` as its argument (or from the clipboard when left blank) and opens the link editor. Bare URLs get the page title fetched. If the URL is already saved, its editor opens instead.
- **Save Current Tab**: the same form, pre-filled with the frontmost browser's active tab (Safari or a Chromium browser such as Chrome, Arc, Brave, Edge). macOS asks once per browser to let Tinycast control it.

Data is cached as JSON in the extension's support folder and synced in the background (incrementally every 5 minutes, with a daily check for deleted records). Use Refresh (⌘R) to sync now and Rebuild Cache (⌘⇧R) to refetch everything.

## Setup

1. Create a Personal Access Token at [airtable.com/create/tokens](https://airtable.com/create/tokens), limited to your base, with the scopes `data.records:read`, `data.records:write`, `schema.bases:read` and `schema.bases:write`.
2. Copy the base ID (starts with `app`) from the base's URL.
3. Enter both in the extension preferences when a command first asks for them.

The base must have a `Links` table (`Name`, `URL`, `Note`, `Category`, `Tags`, `Lists`, `Done`, `Last Modified`, `Record URL`) and a `Lists` table (`Name`, `Note`, `Last Modified`, `Record URL`).

## Build and install

```sh
npm install
npm run build
```

`npm run build` writes the built extension to `~/.config/raycast/extensions/airtable`.

- **Tinycast:** Settings → Extensions → Install from Raycast. Reinstall this way after every build; rebuilding alone doesn't update Tinycast.
- **Raycast:** `npm run dev` imports the extension in development mode and reloads it on changes.
