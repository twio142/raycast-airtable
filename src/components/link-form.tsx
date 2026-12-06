import type { Link } from '../lib/airtable';
import { Action, ActionPanel, Form, Icon, useNavigation } from '@raycast/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAirtable } from '../lib/hooks';
import { saveLink } from '../lib/mutations';
import { isHttpUrl, parseTagList } from '../lib/parse';
import { fetchTitle } from '../lib/title';

interface Values {
  title: string
  url: string
  note: string
  category: string
  tags: string[]
  newTags: string
  lists: string[]
  done?: boolean
}

export interface LinkFormProps {
  /** Edit this link; omitted: create a new one. */
  link?: Link
  /** Prefilled title and URL in create mode. */
  initial?: { title?: string, url?: string }
  /** Fetch the page title for `initial.url` (a bare URL was given). */
  fetchInitialTitle?: boolean
  /** Preselected list in create mode (opened from a list's links). */
  listId?: string
  /** After a successful save (or when the record turned out to be gone). Default: pop back. */
  onDone?: () => void
}

function withExtra(choices: string[], extra: (string | undefined)[]) {
  const out = [...choices];
  for (const x of extra) {
    if (x && !out.includes(x))
      out.push(x);
  }
  return out;
}

export function LinkForm({ link, initial, fetchInitialTitle, listId, onDone }: LinkFormProps) {
  const { pop } = useNavigation();
  const data = useAirtable();
  const [title, setTitle] = useState(link?.name ?? initial?.title ?? '');
  const [url, setUrl] = useState(link?.url ?? initial?.url ?? '');
  const [titleError, setTitleError] = useState<string>();
  const [urlError, setUrlError] = useState<string>();
  const [fetchingTitle, setFetchingTitle] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const titleFetchedFor = useRef<string | undefined>(undefined);

  // The link's own values always appear among the choices, so defaults are valid on first render.
  const categories = useMemo(() => withExtra(data.categories, [link?.category]), [data.categories, link]);
  const tags = useMemo(() => withExtra(data.tags, link?.tags ?? []), [data.tags, link]);
  const lists = useMemo(() => {
    const known = [...data.lists].sort((a, b) => a.name.localeCompare(b.name));
    const ids = new Set(known.map(l => l.id));
    const extra = (link?.lists ?? (listId
      ? [listId]
      : [])).filter(id => !ids.has(id));
    return [
      ...known.map(l => ({ id: l.id, name: l.name || 'Untitled list' })),
      ...extra.map(id => ({ id, name: id })),
    ];
  }, [data.lists, link, listId]);

  const loadTitle = (target: string) => {
    if (link || !isHttpUrl(target) || titleFetchedFor.current === target)
      return;
    titleFetchedFor.current = target;
    setFetchingTitle(true);
    void fetchTitle(target).then((t) => {
      setFetchingTitle(false);
      // Never overwrite what the user typed meanwhile.
      if (t) {
        setTitle(current => (current.trim()
          ? current
          : t));
      }
    });
  };

  useEffect(() => {
    if (fetchInitialTitle && initial?.url && !initial.title)
      loadTitle(initial.url);
  }, []);

  const submit = async (values: Values) => {
    if (submitting)
      return;
    const name = title.trim();
    const target = url.trim();
    let invalid = false;
    if (!name) {
      setTitleError('Required');
      invalid = true;
    }
    if (!isHttpUrl(target)) {
      setUrlError(target ? 'Must be an absolute http(s) URL' : 'Required');
      invalid = true;
    }
    if (invalid)
      return;

    setSubmitting(true);
    const outcome = await saveLink(
      {
        name,
        url: target,
        note: values.note ?? '',
        category: values.category || undefined,
        tags: withExtra(values.tags ?? [], parseTagList(values.newTags ?? '')),
        lists: values.lists ?? [],
        done: link
          ? !!values.done
          : undefined,
      },
      link,
    );
    setSubmitting(false);
    // A failed write keeps the form open with its values; a vanished record closes it.
    if (outcome.ok || outcome.gone)
      (onDone ?? pop)();
  };

  return (
    <Form
      navigationTitle={link ? 'Edit Link' : 'Add Link'}
      isLoading={fetchingTitle || submitting}
      actions={(
        <ActionPanel>
          <Action.SubmitForm
            title={link ? 'Save Link' : 'Add Link'}
            icon={link ? Icon.Check : Icon.Plus}
            onSubmit={(v: Values) => void submit(v)}
          />
        </ActionPanel>
      )}
    >
      <Form.TextField
        id="title"
        title="Title"
        placeholder={fetchingTitle ? 'Fetching page title…' : 'Required'}
        value={title}
        error={titleError}
        onChange={(v) => {
          setTitle(v);
          if (titleError && v.trim())
            setTitleError(undefined);
        }}
      />
      <Form.TextField
        id="url"
        title="URL"
        placeholder="https://…"
        value={url}
        error={urlError}
        onChange={(v) => {
          setUrl(v);
          if (urlError && isHttpUrl(v.trim()))
            setUrlError(undefined);
        }}
        onBlur={() => {
          if (!title.trim())
            loadTitle(url.trim());
        }}
      />
      <Form.TextArea id="note" title="Note" defaultValue={link?.note ?? ''} />
      <Form.Dropdown id="category" title="Category" defaultValue={link?.category ?? ''}>
        <Form.Dropdown.Item value="" title="None" />
        {categories.map(c => (
          <Form.Dropdown.Item key={c} value={c} title={c} />
        ))}
      </Form.Dropdown>
      <Form.TagPicker id="tags" title="Tags" defaultValue={link?.tags ?? []}>
        {tags.map(t => (
          <Form.TagPicker.Item key={t} value={t} title={t} />
        ))}
      </Form.TagPicker>
      <Form.TextField id="newTags" title="New tags" placeholder="comma-separated" />
      <Form.TagPicker
        id="lists"
        title="Lists"
        defaultValue={link?.lists ?? (listId
          ? [listId]
          : [])}
      >
        {lists.map(l => (
          <Form.TagPicker.Item key={l.id} value={l.id} title={l.name} />
        ))}
      </Form.TagPicker>
      {link
        ? <Form.Checkbox id="done" title="Done" label="Mark as done" defaultValue={link.done} />
        : null}
    </Form>
  );
}
