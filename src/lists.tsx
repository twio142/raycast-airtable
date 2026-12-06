import type { LinkList } from './lib/airtable';
import { Action, ActionPanel, Alert, confirmAlert, Icon, Keyboard, List } from '@raycast/api';
import { useMemo } from 'react';
import { LinkForm } from './components/link-form';
import { LinksView, Shortcuts, SyncActions } from './components/links-view';
import { ListDetail } from './components/list-detail';
import { ListForm } from './components/list-form';
import { useAirtable, useShowingDetail } from './lib/hooks';
import { pinyinKeywords } from './lib/keywords';
import { deleteList } from './lib/mutations';

async function confirmDelete(list: LinkList, linkIds: string[], withLinks: boolean) {
  const n = linkIds.length;
  const name = list.name || 'Untitled list';
  const ok = await confirmAlert({
    title: withLinks
      ? `Delete “${name}” and Its Links?`
      : `Delete “${name}”?`,
    message: withLinks
      ? `The list and its ${n} link${n === 1
        ? ''
        : 's'} will be deleted from Airtable, including links that are also in other lists.`
      : `The list will be deleted from Airtable. Its ${n} link${n === 1
        ? ''
        : 's'} stay.`,
    icon: Icon.Trash,
    primaryAction: { title: 'Delete', style: Alert.ActionStyle.Destructive },
  });
  if (ok)
    await deleteList(list, linkIds, withLinks);
}

export default function Command() {
  const data = useAirtable();
  const [showingDetail, toggleDetail] = useShowingDetail('lists');

  const rows = useMemo(() => {
    const members = new Map<string, { ids: string[], done: number }>();
    for (const link of data.links) {
      for (const id of link.lists) {
        const m = members.get(id) ?? { ids: [], done: 0 };
        m.ids.push(link.id);
        if (link.done)
          m.done++;
        members.set(id, m);
      }
    }
    return [...data.lists]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((list) => {
        const m = members.get(list.id) ?? { ids: [], done: 0 };
        return {
          list,
          linkIds: m.ids,
          done: m.done,
          keywords: pinyinKeywords(list.name),
        };
      });
  }, [data.links, data.lists]);

  const newList = (
    <Action.Push title="New List" icon={Icon.NewFolder} shortcut={Shortcuts.newList} target={<ListForm />} />
  );

  return (
    <List isLoading={data.isLoading} isShowingDetail={showingDetail && rows.length > 0} searchBarPlaceholder="Search lists">
      <List.EmptyView
        title={data.loaded ? 'No lists' : 'Loading…'}
        icon={Icon.BulletPoints}
        actions={(
          <ActionPanel>
            {newList}
            <SyncActions />
          </ActionPanel>
        )}
      />
      {rows.map(({ list, linkIds, done, keywords }) => (
        <List.Item
          key={list.id}
          id={list.id}
          title={list.name || 'Untitled list'}
          icon={Icon.BulletPoints}
          keywords={keywords}
          accessories={[
            { text: `${done}/${linkIds.length}`, tooltip: 'Done / total links' },
          ]}
          detail={<ListDetail list={list} total={linkIds.length} done={done} />}
          actions={(
            <ActionPanel>
              <ActionPanel.Section>
                <Action.Push title="Show Links" icon={Icon.Link} target={<LinksView listId={list.id} />} />
                <Action.Push
                  title="Edit List"
                  icon={Icon.Pencil}
                  shortcut={Keyboard.Shortcut.Common.Edit}
                  target={<ListForm list={list} />}
                />
                <Action.Push
                  title="Add Link to List"
                  icon={Icon.Plus}
                  shortcut={Keyboard.Shortcut.Common.New}
                  target={<LinkForm listId={list.id} />}
                />
                {newList}
              </ActionPanel.Section>
              <ActionPanel.Section>
                {list.recordUrl
                  ? (
                      <Action.OpenInBrowser
                        title="Open Record in Airtable"
                        icon={Icon.AppWindowGrid3x3}
                        url={list.recordUrl}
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
                <Action
                  title="Delete List and Its Links"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={Keyboard.Shortcut.Common.Remove}
                  onAction={() => void confirmDelete(list, linkIds, true)}
                />
                <Action
                  title="Delete List, Keep Links"
                  icon={Icon.Trash}
                  style={Action.Style.Destructive}
                  shortcut={Keyboard.Shortcut.Common.RemoveAll}
                  onAction={() => void confirmDelete(list, linkIds, false)}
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
