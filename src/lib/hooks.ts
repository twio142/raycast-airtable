import type { Link, LinkList } from './airtable';
import type { Snapshot } from './storage';
import type { SyncMode } from './sync';
import { Cache, showToast, Toast } from '@raycast/api';
import { useEffect, useReducer, useState } from 'react';
import { emptySnapshot, readSnapshot, writeSnapshot } from './storage';
import { applySync, fetchSync, isStale } from './sync';
import { showErrorToast } from './toast';

/**
 * The cache for this command run: one in-memory snapshot shared by every view (so pushed views and
 * their parents agree), backed by the JSON files between runs.
 */
let snapshot: Snapshot = emptySnapshot();
let loaded = false;
let diskRead: Promise<void> | undefined;
let syncing: Promise<void> | undefined;
/** An automatic sync failed this run: don't retry (and toast) on every view that mounts. */
let autoFailed = false;
/** Local writes this run, by record ID, so a sync that started earlier doesn't undo them. */
const writtenAt = new Map<string, number>();
const deletedIds = new Set<string>();
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(fn => fn());
}

export function getSnapshot(): Snapshot {
  return snapshot;
}

export function ensureLoaded(): Promise<void> {
  if (!diskRead) {
    diskRead = readSnapshot().then((s) => {
      snapshot = s;
      loaded = true;
      notify();
    });
  }
  return diskRead;
}

async function runSync(mode: SyncMode): Promise<void> {
  await ensureLoaded();
  const toast
    = mode === 'auto'
      ? undefined
      : await showToast({
          style: Toast.Style.Animated,
          title: mode === 'rebuild'
            ? 'Rebuilding cache…'
            : 'Syncing with Airtable…',
        });
  try {
    const result = await fetchSync(snapshot, mode);
    const writtenSince = new Set([...writtenAt].filter(([, t]) => t >= result.startedAt).map(([id]) => id));
    snapshot = applySync(snapshot, result, { writtenSince, deleted: deletedIds });
    autoFailed = false;
    notify();
    await writeSnapshot(snapshot);
    if (toast) {
      toast.style = Toast.Style.Success;
      toast.title = mode === 'rebuild'
        ? 'Cache rebuilt'
        : 'Synced';
    }
  } catch (error) {
    if (mode === 'auto')
      autoFailed = true;
    await toast?.hide();
    await showErrorToast(error, 'Couldn\'t sync with Airtable');
  }
}

/**
 * Sync now. `auto` joins a running sync; `refresh` / `rebuild` run after it. A failure shows a toast
 * and leaves the cache untouched; the returned promise never rejects.
 */
export function sync(mode: SyncMode): Promise<void> {
  if (syncing) {
    return mode === 'auto'
      ? syncing
      : syncing.then(() => sync(mode));
  }
  const p = runSync(mode).finally(() => {
    syncing = undefined;
    notify();
  });
  syncing = p;
  notify();
  return p;
}

/** Load the files, then sync if they are missing or stale. */
export async function loadAndSyncIfStale(): Promise<void> {
  await ensureLoaded();
  if (!autoFailed && isStale(snapshot))
    await sync('auto');
}

/**
 * Patch the cache after a successful write and persist it. `syncedAt` is left alone, so a local patch
 * never postpones the next sync.
 */
export async function patchCache(
  update: (s: Snapshot) => Snapshot,
  touched: { written?: string[], deleted?: string[] } = {},
): Promise<void> {
  await ensureLoaded();
  const now = Date.now();
  for (const id of touched.written ?? []) writtenAt.set(id, now);
  for (const id of touched.deleted ?? []) deletedIds.add(id);
  snapshot = update(snapshot);
  notify();
  await writeSnapshot(snapshot).catch(() => undefined);
}

const uiCache = new Cache();

/** Whether a view shows its detail panel; remembered across runs (default: shown). */
export function useShowingDetail(view: 'links' | 'lists'): [boolean, () => void] {
  const key = `showingDetail:${view}`;
  const [showing, setShowing] = useState(() => uiCache.get(key) !== 'false');
  const toggle = () =>
    setShowing((s) => {
      uiCache.set(key, String(!s));
      return !s;
    });
  return [showing, toggle];
}

export interface AirtableData {
  links: Link[]
  lists: LinkList[]
  categories: string[]
  tags: string[]
  /** The files have been read. */
  loaded: boolean
  isLoading: boolean
}

/** Stale-while-revalidate: cached data right away, a sync in the background when stale. */
export function useAirtable(): AirtableData {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(force);
    return () => {
      listeners.delete(force);
    };
  }, []);
  useEffect(() => {
    void loadAndSyncIfStale();
  }, []);
  return {
    links: snapshot.links.links,
    lists: snapshot.lists.lists,
    categories: snapshot.meta.categories,
    tags: snapshot.meta.tags,
    loaded,
    isLoading: !loaded || syncing !== undefined,
  };
}
