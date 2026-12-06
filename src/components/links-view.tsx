import { Action, ActionPanel, Alert, Color, confirmAlert, Icon, Keyboard, List } from '@raycast/api';
import { useMemo, useState } from 'react';
import { colorFor } from '../lib/format';
import { sync, useAirtable, useShowingDetail } from '../lib/hooks';
import { deleteLink, setLinkDone } from '../lib/mutations';
import { toMarkdownLink } from '../lib/parse';
import { isEmptyQuery, matchLink, parseQuery, searchEntry } from '../lib/search';
import { LinkDetail } from './link-detail';
import { LinkForm } from './link-form';

type Status = 'unread' | 'done' | 'all';

export const Shortcuts = {
  toggleDone: {
    modifiers: ['cmd'],
    key: 'd',
  },
  toggleDetail: {
    modifiers: ['cmd'],
    key: 'i',
  },
  rebuild: {
    modifiers: ['cmd', 'shift'],
    key: 'r',
  },
  newList: {
    modifiers: ['cmd', 'shift'],
    key: 'n',
  },
} satisfies Record<string, Keyboard.Shortcut>;

/** Refresh (incremental sync + deletion check) and Rebuild Cache, shared by both views. */
export function SyncActions() {
  return (
    <ActionPanel.Section>
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => void sync('refresh')}
      />
      <Action
        title="Rebuild Cache"
        icon={Icon.HardDrive}
        shortcut={Shortcuts.rebuild}
        onAction={() => void sync('rebuild')}
      />
    </ActionPanel.Section>
  );
}

/**
 * All links, or one list's links (`listId`), filtered by done state and by the search text
 * (`#tag`, `/category`, free text; see `lib/search.ts`). Built-in filtering is off.
 */
export function LinksView({ listId }: { listId?: string }) {
  const data = useAirtable();
  const [status, setStatus] = useState<Status>('unread');
  const [searchText, setSearchText] = useState('');
  const [showingDetail, toggleDetail] = useShowingDetail('links');

  const listNames = useMemo(() => new Map(data.lists.map(l => [l.id, l.name || 'Untitled list'])), [data.lists]);
  const listName = listId
    ? listNames.get(listId)
    : undefined;

  const rows = useMemo(() => {
    const links = data.links
      .filter(l => !listId || l.lists.includes(listId))
      .filter(l => (status === 'all'
        ? true
        : status === 'done'
          ? l.done
          : !l.done))
      .sort((a, b) => (a.created < b.created
        ? 1
        : a.created > b.created
          ? -1
          : 0));
    return links.map((link) => {
      const names = link.lists.map(id => listNames.get(id)).filter((n): n is string => !!n);
      return {
        link,
        names,
        entry: searchEntry(link, names),
      };
    });
  }, [data.links, listId, status, listNames]);

  const query = useMemo(() => parseQuery(searchText), [searchText]);
  const searching = !isEmptyQuery(query);
  const shown = useMemo(
    () => (searching
      ? rows.filter(r => matchLink(r.entry, query))
      : rows),
    [rows, query, searching],
  );

  const addLink = (
    <Action.Push
      title="Add Link"
      icon={Icon.Plus}
      shortcut={Keyboard.Shortcut.Common.New}
      target={<LinkForm listId={listId} />}
    />
  );

  return (
    <List
      isLoading={data.isLoading}
      isShowingDetail={showingDetail && shown.length > 0}
      navigationTitle={listName ?? 'Links'}
      filtering={false}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder={listName
        ? `Search links in ${listName}, #tag, /category`
        : 'Search links, #tag, /category'}
      searchBarAccessory={(
        <List.Dropdown id="link-status" tooltip="Status" storeValue onChange={v => setStatus(v as Status)}>
          <List.Dropdown.Item value="unread" title="Unread" icon={Icon.Circle} />
          <List.Dropdown.Item value="done" title="Done" icon={Icon.CheckCircle} />
          <List.Dropdown.Item value="all" title="All" icon={Icon.List} />
        </List.Dropdown>
      )}
    >
      <List.EmptyView
        title={!data.loaded
          ? 'Loading…'
          : searching
            ? 'No matching links'
            : 'No links'}
        icon={Icon.Link}
        actions={(
          <ActionPanel>
            {addLink}
            <SyncActions />
          </ActionPanel>
        )}
      />
      {shown.map(({ link, names }) => (
        <List.Item
          key={link.id}
          id={link.id}
          title={link.name || link.url}
          icon={link.done
            ? { source: Icon.CheckCircle, tintColor: Color.Green }
            : Icon.Link}
          accessories={[
            ...(link.category
              ? [
                  {
                    tag: {
                      value: link.category,
                      color: colorFor(link.category),
                    },
                  },
                ]
              : []),
            ...(!showingDetail && link.tags.length
              ? [
                  {
                    icon: Icon.Tag,
                    text: String(link.tags.length),
                    tooltip: link.tags.join(', '),
                  },
                ]
              : []),
          ]}
          detail={<LinkDetail link={link} listNames={names} />}
          actions={(
            <ActionPanel>
              <ActionPanel.Section>
                {link.url
                  ? <Action.OpenInBrowser title="Open URL" url={link.url} />
                  : null}
                <Action.Push
                  title="Edit Link"
                  icon={Icon.Pencil}
                  shortcut={Keyboard.Shortcut.Common.Edit}
                  target={<LinkForm link={link} />}
                />
                <Action
                  title={link.done ? 'Mark as Unread' : 'Mark as Done'}
                  icon={link.done ? Icon.Circle : Icon.CheckCircle}
                  shortcut={Shortcuts.toggleDone}
                  onAction={() => void setLinkDone(link, !link.done)}
                />
              </ActionPanel.Section>
              <ActionPanel.Section>
                {link.url
                  ? (
                      <Action.CopyToClipboard title="Copy URL" content={link.url} shortcut={Keyboard.Shortcut.Common.Copy} />
                    )
                  : null}
                <Action.CopyToClipboard
                  title="Copy as Markdown"
                  content={toMarkdownLink(link.name, link.url)}
                  shortcut={Keyboard.Shortcut.Common.CopyName}
                />
                {link.recordUrl
                  ? (
                      <Action.OpenInBrowser
                        title="Open Record in Airtable"
                        icon={Icon.AppWindowGrid3x3}
                        url={link.recordUrl}
                        shortcut={Keyboard.Shortcut.Common.Open}
                      />
                    )
                  : null}
                <Action
                  title="Toggle Detail"
                  icon={Icon.Sidebar}
                  shortcut={Shortcuts.toggleDetail}
                  onAction={toggleDetail}
                />
              </ActionPanel.Section>
              <ActionPanel.Section>
                {addLink}
                <Action
                  title="Delete Link"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={Keyboard.Shortcut.Common.Remove}
                  onAction={async () => {
                    const ok = await confirmAlert({
                      title: 'Delete Link?',
                      message: `“${link.name || link.url}” will be deleted from Airtable.`,
                      icon: Icon.Trash,
                      primaryAction: { title: 'Delete', style: Alert.ActionStyle.Destructive },
                    });
                    if (ok)
                      await deleteLink(link);
                  }}
                />
              </ActionPanel.Section>
              <SyncActions />
            </ActionPanel>
          )}
        />
      ))}
    </List>
  );
}
