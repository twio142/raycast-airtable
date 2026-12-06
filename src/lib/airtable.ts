import { getPreferenceValues } from '@raycast/api';
import { createRateLimiter } from './limit';

const API = 'https://api.airtable.com/v0';
const WRITE_BATCH = 10;
const RATE_LIMIT_PAUSE_MS = 30_000;

export const LINKS_TABLE = 'Links';
export const LISTS_TABLE = 'Lists';

/** Fields read from each table. `Created` comes from the record's own `createdTime`. */
export const LINK_FIELDS = [
  'Name',
  'URL',
  'Note',
  'Category',
  'Tags',
  'Lists',
  'Done',
  'Last Modified',
  'Record URL',
];
export const LIST_FIELDS = [
  'Name',
  'Note',
  'Last Modified',
  'Record URL',
];

export interface Link {
  id: string
  name: string
  url: string
  note: string
  category?: string
  tags: string[]
  /** IDs of the lists this link belongs to (`Links.Lists`). */
  lists: string[]
  done: boolean
  /** ISO time the record was created. */
  created: string
  lastModified?: string
  recordUrl?: string
}

export interface LinkList {
  id: string
  name: string
  note: string
  lastModified?: string
  recordUrl?: string
}

export interface AirtableRecord {
  id: string
  createdTime: string
  fields: Record<string, unknown>
}

// ---------------------------------------------------------------- errors

export class AirtableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AirtableError';
  }
}

/** Missing or rejected token or base ID (401, 403, or 404 for the base). Never retried. */
export class AuthError extends AirtableError {
  constructor(message: string, status?: number) {
    super(message, status);
    this.name = 'AuthError';
  }
}

/** The record a write targeted no longer exists. */
export class RecordNotFoundError extends AirtableError {
  constructor(message: string, status?: number) {
    super(message, status);
    this.name = 'RecordNotFoundError';
  }
}

// ---------------------------------------------------------------- credentials

interface Preferences {
  token?: string
  baseId?: string
}

/**
 * The bearer token for every request. v0.1 reads the Personal Access Token preference; v0.2 can
 * return an OAuth access token here without touching the rest of the data layer.
 */
export async function getBearerToken(): Promise<string> {
  const token = getPreferenceValues<Preferences>().token?.trim();
  if (!token)
    throw new AuthError('No Personal Access Token set');
  return token;
}

function getBaseId(): string {
  const baseId = getPreferenceValues<Preferences>().baseId?.trim();
  if (!baseId)
    throw new AuthError('No Base ID set');
  return baseId;
}

// ---------------------------------------------------------------- requests

/** One limiter per command run (the engine is discarded on exit): at most 5 requests per second. */
const limit = createRateLimiter(5, 1000);

interface ErrorBody {
  error?: string | { type?: string, message?: string }
}

function describe(body: unknown): { type?: string, message?: string } {
  const e = (body as ErrorBody | undefined)?.error;
  if (typeof e === 'string')
    return { type: e };
  if (e && typeof e === 'object')
    return { type: e.type, message: e.message };
  return {};
}

function isRecordNotFound(status: number, body: unknown): boolean {
  if (status !== 404 && status !== 422)
    return false;
  const { type, message } = describe(body);
  if (type && ['ROW_DOES_NOT_EXIST', 'MODEL_ID_NOT_FOUND', 'RECORD_NOT_FOUND'].includes(type))
    return true;
  return !!message && /record/i.test(message) && /(could not find|does not exist|not found)/i.test(message);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  /** The request targets specific records, so a 404 may mean "record gone" rather than "base gone". */
  targetsRecords?: boolean
}

async function send(url: string, init: RequestInit): Promise<{ status: number, body: unknown }> {
  let res: Response;
  try {
    res = await limit(() => fetch(url, init));
  } catch (error) {
    throw new AirtableError(`Network error: ${error instanceof Error
      ? error.message
      : String(error)}`);
  }
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text
      ? JSON.parse(text)
      : undefined;
  } catch {
    // not JSON: keep the text
  }
  return { status: res.status, body };
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const token = await getBearerToken();
  const url = `${API}${path}`;
  const init: RequestInit = {
    method: opts.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(opts.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    body: opts.body !== undefined
      ? JSON.stringify(opts.body)
      : undefined,
  };

  let { status, body } = await send(url, init);
  if (status === 429) {
    // Airtable blocks the client for 30 seconds: hold every request back, then retry this one once.
    limit.pause(RATE_LIMIT_PAUSE_MS);
    ({ status, body } = await send(url, init));
    if (status === 429)
      throw new AirtableError('Airtable rate limit hit; try again in a minute', 429);
  }
  if (status >= 200 && status < 300)
    return body as T;

  const { type, message } = describe(body);
  if (opts.targetsRecords && isRecordNotFound(status, body)) {
    throw new RecordNotFoundError(message ?? 'Record not found', status);
  }
  if (status === 401)
    throw new AuthError(message ?? 'The token was rejected (401)', status);
  if (status === 403)
    throw new AuthError(message ?? 'The token lacks access to this base (403)', status);
  if (status === 404)
    throw new AuthError(message ?? 'Base or table not found (404); check the Base ID', status);
  if (status >= 500)
    throw new AirtableError(`Airtable server error (HTTP ${status})`, status);
  throw new AirtableError(message ?? type ?? `HTTP ${status}`, status);
}

function tablePath(table: string): string {
  return `/${encodeURIComponent(getBaseId())}/${encodeURIComponent(table)}`;
}

function chunks<T>(items: T[], size = WRITE_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------- reads

interface ListResponse {
  records: AirtableRecord[]
  offset?: string
}

/** All records of a table, page after page (the offset chains them). */
export async function listRecords(
  table: string,
  opts: { fields: string[], filterByFormula?: string },
): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const q = new URLSearchParams();
    for (const f of opts.fields) q.append('fields[]', f);
    if (opts.filterByFormula)
      q.set('filterByFormula', opts.filterByFormula);
    q.set('pageSize', '100');
    if (offset)
      q.set('offset', offset);
    const page = await request<ListResponse>(`${tablePath(table)}?${q.toString()}`);
    out.push(...(page.records ?? []));
    offset = page.offset;
  } while (offset);
  return out;
}

interface SchemaResponse {
  tables: { name: string, fields: { name: string, options?: { choices?: { name: string }[] } }[] }[]
}

/** Choices of `Links.Category` and `Links.Tags`, in the schema's order. */
export async function fetchChoices(): Promise<{ categories: string[], tags: string[] }> {
  const schema = await request<SchemaResponse>(`/meta/bases/${encodeURIComponent(getBaseId())}/tables`);
  const links = schema.tables?.find(t => t.name === LINKS_TABLE);
  const choices = (field: string) =>
    links?.fields.find(f => f.name === field)?.options?.choices?.map(c => c.name) ?? [];
  return {
    categories: choices('Category'),
    tags: choices('Tags'),
  };
}

// ---------------------------------------------------------------- writes

interface WriteResponse {
  records: AirtableRecord[]
}

export async function createRecords(table: string, fields: Record<string, unknown>[]): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  for (const batch of chunks(fields)) {
    const res = await request<WriteResponse>(tablePath(table), {
      method: 'POST',
      body: {
        records: batch.map(f => ({ fields: f })),
        typecast: true,
      },
    });
    out.push(...res.records);
  }
  return out;
}

export async function updateRecords(
  table: string,
  updates: { id: string, fields: Record<string, unknown> }[],
): Promise<AirtableRecord[]> {
  const out: AirtableRecord[] = [];
  for (const batch of chunks(updates)) {
    const res = await request<WriteResponse>(tablePath(table), {
      method: 'PATCH',
      body: { records: batch, typecast: true },
      targetsRecords: true,
    });
    out.push(...res.records);
  }
  return out;
}

async function deleteBatch(table: string, ids: string[]): Promise<void> {
  const q = ids.map(id => `records[]=${encodeURIComponent(id)}`).join('&');
  await request(`${tablePath(table)}?${q}`, { method: 'DELETE', targetsRecords: true });
}

/**
 * Delete records in batches of 10. Returns the IDs that were already gone: a batch that fails with
 * "not found" is retried one record at a time to find out which.
 */
export async function deleteRecords(table: string, ids: string[]): Promise<{ missing: string[] }> {
  const missing: string[] = [];
  for (const batch of chunks(ids)) {
    try {
      await deleteBatch(table, batch);
    } catch (error) {
      if (!(error instanceof RecordNotFoundError))
        throw error;
      if (batch.length === 1) {
        missing.push(batch[0]);
        continue;
      }
      for (const id of batch) {
        try {
          await deleteBatch(table, [id]);
        } catch (e) {
          if (e instanceof RecordNotFoundError)
            missing.push(id);
          else throw e;
        }
      }
    }
  }
  return { missing };
}

// ---------------------------------------------------------------- record conversion

function str(v: unknown): string {
  return typeof v === 'string'
    ? v
    : '';
}
function strs(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string')
    : [];
}

export function toLink(r: AirtableRecord): Link {
  const f = r.fields ?? {};
  return {
    id: r.id,
    name: str(f.Name),
    url: str(f.URL),
    note: str(f.Note),
    category: str(f.Category) || undefined,
    tags: strs(f.Tags),
    lists: strs(f.Lists),
    done: f.Done === true,
    created: r.createdTime,
    lastModified: str(f['Last Modified']) || undefined,
    recordUrl: str(f['Record URL']) || undefined,
  };
}

export function toList(r: AirtableRecord): LinkList {
  const f = r.fields ?? {};
  return {
    id: r.id,
    name: str(f.Name),
    note: str(f.Note),
    lastModified: str(f['Last Modified']) || undefined,
    recordUrl: str(f['Record URL']) || undefined,
  };
}
