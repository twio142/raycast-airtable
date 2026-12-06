import type { Link, LinkList } from './airtable';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { environment } from '@raycast/api';

/** `syncedAt` / `fullScanAt` are epoch milliseconds; `null` means "never" (forces a full fetch). */
export interface LinksFile {
  syncedAt: number | null
  links: Link[]
}

export interface ListsFile {
  syncedAt: number | null
  lists: LinkList[]
}

export interface MetaFile {
  syncedAt: number | null
  fullScanAt: number | null
  categories: string[]
  tags: string[]
}

/** Everything cached on disk, as one value. */
export interface Snapshot {
  links: LinksFile
  lists: ListsFile
  meta: MetaFile
}

const FILES = { links: 'links.json', lists: 'lists.json', meta: 'meta.json' } as const;

function filePath(name: string): string {
  return path.join(environment.supportPath, name);
}

async function readJson<T>(name: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(filePath(name), 'utf8')) as T;
  } catch {
    return undefined; // missing or corrupt: no cache
  }
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v)
    ? v
    : null;
}
function arr<T>(v: unknown): T[] {
  return Array.isArray(v)
    ? (v as T[])
    : [];
}

export function emptySnapshot(): Snapshot {
  return {
    links: { syncedAt: null, links: [] },
    lists: { syncedAt: null, lists: [] },
    meta: {
      syncedAt: null,
      fullScanAt: null,
      categories: [],
      tags: [],
    },
  };
}

/** Read all three files. Missing or corrupt files read as empty with `syncedAt: null`. */
export async function readSnapshot(): Promise<Snapshot> {
  const [links, lists, meta] = await Promise.all([
    readJson<Partial<LinksFile>>(FILES.links),
    readJson<Partial<ListsFile>>(FILES.lists),
    readJson<Partial<MetaFile>>(FILES.meta),
  ]);
  return {
    links: {
      syncedAt: num(links?.syncedAt),
      links: arr<Link>(links?.links),
    },
    lists: {
      syncedAt: num(lists?.syncedAt),
      lists: arr<LinkList>(lists?.lists),
    },
    meta: {
      syncedAt: num(meta?.syncedAt),
      fullScanAt: num(meta?.fullScanAt),
      categories: arr<string>(meta?.categories),
      tags: arr<string>(meta?.tags),
    },
  };
}

let writing: Promise<void> = Promise.resolve();

/** Write all three files. Writes are serialised so an older snapshot never lands after a newer one. */
export function writeSnapshot(s: Snapshot): Promise<void> {
  const run = async () => {
    await mkdir(environment.supportPath, { recursive: true });
    await Promise.all([
      writeFile(filePath(FILES.links), JSON.stringify(s.links), 'utf8'),
      writeFile(filePath(FILES.lists), JSON.stringify(s.lists), 'utf8'),
      writeFile(filePath(FILES.meta), JSON.stringify(s.meta), 'utf8'),
    ]);
  };
  writing = writing.then(run, run);
  return writing;
}
