import type {
  Link,
  LinkList,
} from './airtable';
import type { Snapshot } from './storage';
import { showToast, Toast } from '@raycast/api';
import {
  AirtableError,
  createRecords,
  deleteRecords,
  LINKS_TABLE,
  LISTS_TABLE,
  RecordNotFoundError,
  toLink,
  toList,
  updateRecords,
} from './airtable';
import { patchCache } from './hooks';
import { showErrorToast } from './toast';

/** `gone`: the record no longer exists in Airtable and has been dropped from the cache. */
export type Outcome<T> = { ok: true, value: T } | { ok: false, gone: boolean };

// ---------------------------------------------------------------- cache patches

function upsert<T extends { id: string }>(items: T[], record: T): T[] {
  return items.some(i => i.id === record.id)
    ? items.map(i => (i.id === record.id
        ? record
        : i))
    : [record, ...items];
}

function union(a: string[], b: (string | undefined)[]): string[] {
  const out = [...a];
  for (const x of b) {
    if (x && !out.includes(x))
      out.push(x);
  }
  return out;
}

function withLink(s: Snapshot, link: Link): Snapshot {
  return {
    ...s,
    links: {
      ...s.links,
      links: upsert(s.links.links, link),
    },
    // New tags / category created by typecast show up as choices without waiting for a sync.
    meta: {
      ...s.meta,
      tags: union(s.meta.tags, link.tags),
      categories: union(s.meta.categories, [link.category]),
    },
  };
}

function withoutLinks(s: Snapshot, ids: string[]): Snapshot {
  const gone = new Set(ids);
  return {
    ...s,
    links: {
      ...s.links,
      links: s.links.links.filter(l => !gone.has(l.id)),
    },
  };
}

function withList(s: Snapshot, list: LinkList): Snapshot {
  return {
    ...s,
    lists: {
      ...s.lists,
      lists: upsert(s.lists.lists, list),
    },
  };
}

/** Drop a list and remove it from every link's membership (Airtable does the same on its side). */
function withoutList(s: Snapshot, id: string): Snapshot {
  return {
    ...s,
    lists: {
      ...s.lists,
      lists: s.lists.lists.filter(l => l.id !== id),
    },
    links: {
      ...s.links,
      links: s.links.links.map(l => (l.lists.includes(id)
        ? {
            ...l,
            lists: l.lists.filter(x => x !== id),
          }
        : l)),
    },
  };
}

// ---------------------------------------------------------------- helpers

async function failed<T>(error: unknown, title: string): Promise<Outcome<T>> {
  await showErrorToast(error, title);
  return { ok: false, gone: false };
}

/** Message for a failed write: Airtable's own `error.message` for 422s. */
function writeFailureTitle(what: string, error: unknown): string {
  return error instanceof AirtableError && error.status === 422
    ? `Airtable refused to ${what}`
    : `Couldn't ${what}`;
}

// ---------------------------------------------------------------- links

export interface LinkInput {
  name: string
  url: string
  note: string
  category?: string
  tags: string[]
  lists: string[]
  done?: boolean
}

function linkFields(input: LinkInput): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    Name: input.name,
    URL: input.url,
    Note: input.note,
    Category: input.category || null,
    Tags: input.tags,
    Lists: input.lists,
  };
  if (input.done !== undefined)
    fields.Done = input.done;
  return fields;
}

async function linkGone(link: Link): Promise<Outcome<never>> {
  await patchCache(s => withoutLinks(s, [link.id]), {
    deleted: [link.id],
  });
  await showToast({
    style: Toast.Style.Failure,
    title: 'Link no longer exists',
    message: `“${link.name || link.url}” was deleted in Airtable; removed it here too.`,
  });
  return { ok: false, gone: true };
}

/** Create (no `existing`) or update a link, then patch the cache with the returned record. */
export async function saveLink(input: LinkInput, existing?: Link): Promise<Outcome<Link>> {
  const what = existing ? 'update the link' : 'add the link';
  const toast = await showToast({
    style: Toast.Style.Animated,
    title: existing ? 'Saving link…' : 'Adding link…',
  });
  try {
    const [record] = existing
      ? await updateRecords(LINKS_TABLE, [
          {
            id: existing.id,
            fields: linkFields(input),
          },
        ])
      : await createRecords(LINKS_TABLE, [
          linkFields(input),
        ]);
    const link = toLink(record);
    await patchCache(s => withLink(s, link), {
      written: [link.id],
    });
    toast.style = Toast.Style.Success;
    toast.title = existing ? 'Link saved' : 'Link added';
    toast.message = link.name;
    return { ok: true, value: link };
  } catch (error) {
    await toast.hide();
    if (existing && error instanceof RecordNotFoundError)
      return linkGone(existing);
    return failed(error, writeFailureTitle(what, error));
  }
}

export async function setLinkDone(link: Link, done: boolean): Promise<Outcome<Link>> {
  try {
    const [record] = await updateRecords(LINKS_TABLE, [
      {
        id: link.id,
        fields: { Done: done },
      },
    ]);
    const updated = toLink(record);
    await patchCache(s => withLink(s, updated), {
      written: [updated.id],
    });
    await showToast({
      style: Toast.Style.Success,
      title: done ? 'Marked as done' : 'Marked as unread',
    });
    return { ok: true, value: updated };
  } catch (error) {
    if (error instanceof RecordNotFoundError)
      return linkGone(link);
    return failed(error, writeFailureTitle('update the link', error));
  }
}

export async function deleteLink(link: Link): Promise<Outcome<void>> {
  const toast = await showToast({ style: Toast.Style.Animated, title: 'Deleting link…' });
  try {
    const { missing } = await deleteRecords(LINKS_TABLE, [link.id]);
    await patchCache(s => withoutLinks(s, [link.id]), {
      deleted: [link.id],
    });
    toast.style = Toast.Style.Success;
    toast.title = missing.length ? 'Link was already deleted in Airtable' : 'Link deleted';
    toast.message = link.name;
    return { ok: true, value: undefined };
  } catch (error) {
    await toast.hide();
    return failed(error, 'Couldn\'t delete the link');
  }
}

// ---------------------------------------------------------------- lists

export interface ListInput {
  name: string
  note: string
}

async function listGone(list: LinkList): Promise<Outcome<never>> {
  await patchCache(s => withoutList(s, list.id), {
    deleted: [list.id],
  });
  await showToast({
    style: Toast.Style.Failure,
    title: 'List no longer exists',
    message: `“${list.name}” was deleted in Airtable; removed it here too.`,
  });
  return { ok: false, gone: true };
}

export async function saveList(input: ListInput, existing?: LinkList): Promise<Outcome<LinkList>> {
  const what = existing ? 'update the list' : 'create the list';
  const toast = await showToast({
    style: Toast.Style.Animated,
    title: existing ? 'Saving list…' : 'Creating list…',
  });
  try {
    const fields = { Name: input.name, Note: input.note };
    const [record] = existing
      ? await updateRecords(LISTS_TABLE, [
          { id: existing.id, fields },
        ])
      : await createRecords(LISTS_TABLE, [fields]);
    const list = toList(record);
    await patchCache(s => withList(s, list), {
      written: [list.id],
    });
    toast.style = Toast.Style.Success;
    toast.title = existing ? 'List saved' : 'List created';
    toast.message = list.name;
    return { ok: true, value: list };
  } catch (error) {
    await toast.hide();
    if (existing && error instanceof RecordNotFoundError)
      return listGone(existing);
    return failed(error, writeFailureTitle(what, error));
  }
}

/** Delete a list; with `withLinks`, first delete every cached link that belongs to it. */
export async function deleteList(list: LinkList, linkIds: string[], withLinks: boolean): Promise<Outcome<void>> {
  const toast = await showToast({ style: Toast.Style.Animated, title: 'Deleting list…' });
  try {
    if (withLinks && linkIds.length) {
      await deleteRecords(LINKS_TABLE, linkIds);
      await patchCache(s => withoutLinks(s, linkIds), { deleted: linkIds });
    }
    const { missing } = await deleteRecords(LISTS_TABLE, [list.id]);
    await patchCache(s => withoutList(s, list.id), {
      deleted: [list.id],
    });
    toast.style = Toast.Style.Success;
    toast.title = missing.length
      ? 'List was already deleted in Airtable'
      : withLinks
        ? `Deleted list and ${linkIds.length} link${linkIds.length === 1
          ? ''
          : 's'}`
        : 'List deleted';
    toast.message = list.name;
    return { ok: true, value: undefined };
  } catch (error) {
    await toast.hide();
    return failed(error, 'Couldn\'t delete the list');
  }
}
