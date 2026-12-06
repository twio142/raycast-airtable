import type {
  Link,
  LinkList,
} from './airtable';
import type { Snapshot } from './storage';
import {
  fetchChoices,
  LINK_FIELDS,
  LINKS_TABLE,
  LIST_FIELDS,
  listRecords,
  LISTS_TABLE,
  toLink,
  toList,
} from './airtable';

const MINUTE = 60_000;
export const STALE_AFTER_MS = 5 * MINUTE;
export const FULL_SCAN_AFTER_MS = 24 * 60 * MINUTE;
/** Overlap for the incremental filter: covers clock skew and same-second edits. */
export const OVERLAP_MS = MINUTE;

/** `auto`: on open when stale. `refresh`: incremental plus deletion check. `rebuild`: fetch everything. */
export type SyncMode = 'auto' | 'refresh' | 'rebuild';

export function isStale(s: Snapshot, now = Date.now()): boolean {
  const at = oldestSync(s);
  return at === null || now - at > STALE_AFTER_MS;
}

function oldestSync(s: Snapshot): number | null {
  const times = [s.links.syncedAt, s.lists.syncedAt, s.meta.syncedAt];
  if (times.includes(null))
    return null;
  return Math.min(...(times as number[]));
}

export function modifiedSinceFormula(syncedAt: number): string {
  return `IS_AFTER(LAST_MODIFIED_TIME(), '${new Date(syncedAt - OVERLAP_MS).toISOString()}')`;
}

/** What one sync fetched, before it is merged into the current cache. */
export interface SyncResult {
  startedAt: number
  full: boolean
  links: Link[]
  lists: LinkList[]
  /** All IDs that exist, when a deletion check (or full fetch) ran. */
  linkIds?: Set<string>
  listIds?: Set<string>
  categories: string[]
  tags: string[]
}

/** Fetch what changed (or everything) from Airtable. Pure network: does not touch the cache. */
export async function fetchSync(s: Snapshot, mode: SyncMode, now = Date.now()): Promise<SyncResult> {
  const full = mode === 'rebuild' || s.links.syncedAt === null || s.lists.syncedAt === null;
  const scan
    = !full && (mode === 'refresh' || s.meta.fullScanAt === null || now - s.meta.fullScanAt > FULL_SCAN_AFTER_MS);

  const changed = (table: string, fields: string[], syncedAt: number | null) =>
    listRecords(table, {
      fields,
      filterByFormula: full || syncedAt === null
        ? undefined
        : modifiedSinceFormula(syncedAt),
    });
  const ids = (table: string) =>
    scan
      ? listRecords(table, {
          fields: ['Name'],
        }).then(rs => new Set(rs.map(r => r.id)))
      : Promise.resolve(undefined);

  const [links, lists, linkIds, listIds, choices] = await Promise.all([
    changed(LINKS_TABLE, LINK_FIELDS, s.links.syncedAt).then(rs => rs.map(toLink)),
    changed(LISTS_TABLE, LIST_FIELDS, s.lists.syncedAt).then(rs => rs.map(toList)),
    ids(LINKS_TABLE),
    ids(LISTS_TABLE),
    fetchChoices(),
  ]);

  return {
    startedAt: now,
    full,
    links,
    lists,
    linkIds: full
      ? new Set(links.map(l => l.id))
      : linkIds,
    listIds: full
      ? new Set(lists.map(l => l.id))
      : listIds,
    categories: choices.categories,
    tags: choices.tags,
  };
}

export interface MergeOptions {
  /** IDs that exist on the server; cached records not in it (and not in `changed`) are dropped. */
  existing?: Set<string>
  /** IDs written locally after the sync started: their cached version is newer than the fetched one. */
  writtenSince?: Set<string>
  /** IDs deleted locally this run: never brought back. */
  deleted?: Set<string>
}

/** Merge fetched records into cached ones by ID. Pure, so the overlap window is harmless. */
export function mergeById<T extends { id: string }>(cached: T[], changed: T[], opts: MergeOptions = {}): T[] {
  const byId = new Map(cached.map(r => [r.id, r]));
  const changedIds = new Set<string>();
  for (const r of changed) {
    changedIds.add(r.id);
    if (opts.writtenSince?.has(r.id) && byId.has(r.id))
      continue;
    byId.set(r.id, r);
  }
  const out: T[] = [];
  for (const r of byId.values()) {
    if (opts.deleted?.has(r.id))
      continue;
    if (opts.existing && !opts.existing.has(r.id) && !changedIds.has(r.id) && !opts.writtenSince?.has(r.id))
      continue;
    out.push(r);
  }
  return out;
}

/** Apply a sync result to the current cache (which local writes may have changed meanwhile). */
export function applySync(
  current: Snapshot,
  result: SyncResult,
  local: { writtenSince: Set<string>, deleted: Set<string> },
): Snapshot {
  const opts = (existing?: Set<string>): MergeOptions => ({ existing, ...local });
  // A link may point at a list ID that isn't cached (yet); views ignore such IDs.
  const lists = mergeById(current.lists.lists, result.lists, opts(result.listIds));
  const links = mergeById(current.links.links, result.links, opts(result.linkIds));
  const scanned = result.full || (result.linkIds !== undefined && result.listIds !== undefined);
  return {
    links: { syncedAt: result.startedAt, links },
    lists: { syncedAt: result.startedAt, lists },
    meta: {
      syncedAt: result.startedAt,
      fullScanAt: scanned ? result.startedAt : current.meta.fullScanAt,
      categories: result.categories,
      tags: result.tags,
    },
  };
}
