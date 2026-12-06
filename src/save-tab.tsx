import type { AddLinkInput } from './components/add-link-flow';
import { showToast, Toast } from '@raycast/api';
import { AddLinkFlow } from './components/add-link-flow';
import { getFrontmostBrowserTab } from './lib/browser';
import { isHttpUrl } from './lib/parse';

/** The frontmost browser's active tab; an empty form when there is none. */
async function getInput(): Promise<AddLinkInput> {
  try {
    const tab = await getFrontmostBrowserTab();
    if (!tab) {
      await showToast({ style: Toast.Style.Failure, title: 'No browser in front', message: 'Enter the link by hand' });
      return { parsed: false };
    }
    if (!isHttpUrl(tab.url))
      return { url: tab.url, parsed: false };
    return { url: tab.url, title: tab.title, parsed: true };
  } catch (e) {
    await showToast({
      style: Toast.Style.Failure,
      title: 'Couldn\'t read the browser tab',
      message: e instanceof Error
        ? e.message
        : String(e),
    });
    return { parsed: false };
  }
}

export default function Command() {
  return <AddLinkFlow getInput={getInput} />;
}
