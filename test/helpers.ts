import type { AirtableRecord, Link, LinkList } from '../src/lib/airtable';
import type { Snapshot } from '../src/lib/storage';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { environment } from './mocks/raycast-api';

export const BASE = 'appTEST00000000000';
export const TOKEN = 'patTEST.xxx';
export const API = 'https://api.airtable.com/v0';

export interface SeenRequest {
  method: string
  url: URL
  /** Path with the base prefix, decoded, e.g. `/appTEST.../Links`. */
  path: string
  headers: Record<string, string>
  body: any
}

export interface Reply {
  status?: number
  body?: unknown
}

/**
 * Stub `fetch` with a handler that receives the parsed request. Returns the list of requests seen.
 * Never touches the network.
 */
export function mockAirtable(handler: (req: SeenRequest) => Reply | Promise<Reply>) {
  const seen: SeenRequest[] = [];
  const fn = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const req: SeenRequest = {
      method: init.method ?? 'GET',
      url,
      path: decodeURIComponent(url.pathname.replace(/^\/v0/, '')),
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === 'string'
        ? JSON.parse(init.body)
        : undefined,
    };
    seen.push(req);
    const reply = await handler(req);
    const status = reply.status ?? 200;
    return new Response(reply.body === undefined
      ? ''
      : JSON.stringify(reply.body), { status });
  });
  vi.stubGlobal('fetch', fn);
  return { seen, fn };
}

export function linkRecord(id: string, fields: Record<string, unknown> = {}, createdTime = '2026-01-01T00:00:00.000Z'): AirtableRecord {
  return {
    id,
    createdTime,
    fields: { Name: `Name ${id}`, URL: `https://example.com/${id}`, ...fields },
  };
}

export function listRecord(id: string, fields: Record<string, unknown> = {}): AirtableRecord {
  return {
    id,
    createdTime: '2026-01-01T00:00:00.000Z',
    fields: { Name: `List ${id}`, ...fields },
  };
}

export function link(id: string, over: Partial<Link> = {}): Link {
  return {
    id,
    name: `Name ${id}`,
    url: `https://example.com/${id}`,
    note: '',
    tags: [],
    lists: [],
    done: false,
    created: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

export function list(id: string, over: Partial<LinkList> = {}): LinkList {
  return {
    id,
    name: `List ${id}`,
    note: '',
    ...over,
  };
}

export function snapshot(over: {
  links?: Link[]
  lists?: LinkList[]
  syncedAt?: number | null
  fullScanAt?: number | null
  categories?: string[]
  tags?: string[]
} = {}): Snapshot {
  const syncedAt = over.syncedAt === undefined
    ? null
    : over.syncedAt;
  return {
    links: { syncedAt, links: over.links ?? [] },
    lists: { syncedAt, lists: over.lists ?? [] },
    meta: {
      syncedAt,
      fullScanAt: over.fullScanAt === undefined
        ? null
        : over.fullScanAt,
      categories: over.categories ?? [],
      tags: over.tags ?? [],
    },
  };
}

/** Point `environment.supportPath` at a fresh temp dir under $TMPDIR; returns it and a cleanup. */
export async function tempSupportPath(): Promise<{ dir: string, cleanup: () => Promise<void> }> {
  const root = await mkdtemp(path.join(tmpdir(), 'raycast-airtable-test-'));
  const dir = path.join(root, 'support');
  environment.supportPath = dir;
  return {
    dir,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
