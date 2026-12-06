import type { Link } from '../lib/airtable';
import { Color, Icon, List } from '@raycast/api';
import { colorFor, detailMarkdown, formatDate } from '../lib/format';
import { displayUrl } from '../lib/parse';

const M = List.Item.Detail.Metadata;

/** Title and note as Markdown (labels truncate free text in Tinycast); everything else as metadata. */
export function LinkDetail({ link, listNames }: { link: Link, listNames: string[] }) {
  const created = formatDate(link.created);
  const modified = formatDate(link.lastModified);
  return (
    <List.Item.Detail
      markdown={detailMarkdown(link.name || link.url, link.note)}
      metadata={(
        <M>
          {link.url
            ? <M.Link title="URL" text={displayUrl(link.url)} target={link.url} />
            : null}
          <M.Label
            title="Status"
            text={link.done ? 'Done' : 'Unread'}
            icon={link.done
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : Icon.Circle}
          />
          {link.category
            ? (
                <M.TagList title="Category">
                  <M.TagList.Item text={link.category} color={colorFor(link.category)} />
                </M.TagList>
              )
            : null}
          {link.tags.length
            ? (
                <M.TagList title="Tags">
                  {link.tags.map(t => (
                    <M.TagList.Item key={t} text={t} color={colorFor(t)} />
                  ))}
                </M.TagList>
              )
            : null}
          {listNames.length
            ? (
                <M.TagList title="Lists">
                  {listNames.map((n, i) => (
                    <M.TagList.Item key={`${n}-${i}`} text={n} />
                  ))}
                </M.TagList>
              )
            : null}
          <M.Separator />
          {created
            ? <M.Label title="Created" text={created} />
            : null}
          {modified
            ? <M.Label title="Last Modified" text={modified} />
            : null}
          {link.recordUrl
            ? <M.Link title="Airtable" text="Open record" target={link.recordUrl} />
            : null}
        </M>
      )}
    />
  );
}
