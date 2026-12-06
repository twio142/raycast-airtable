import type { LinkList } from '../lib/airtable';
import { List } from '@raycast/api';
import { detailMarkdown, formatDate } from '../lib/format';

const M = List.Item.Detail.Metadata;

/** Same split as the link detail: name and note as Markdown, counts and dates as metadata. */
export function ListDetail({ list, total, done }: { list: LinkList, total: number, done: number }) {
  const modified = formatDate(list.lastModified);
  return (
    <List.Item.Detail
      markdown={detailMarkdown(list.name || 'Untitled list', list.note)}
      metadata={(
        <M>
          <M.Label title="Links" text={String(total)} />
          <M.Label title="Unread" text={String(total - done)} />
          <M.Label title="Done" text={String(done)} />
          <M.Separator />
          {modified
            ? <M.Label title="Last Modified" text={modified} />
            : null}
          {list.recordUrl
            ? <M.Link title="Airtable" text="Open record" target={list.recordUrl} />
            : null}
        </M>
      )}
    />
  );
}
