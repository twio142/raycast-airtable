import type { LaunchProps } from '@raycast/api';
import type { AddLinkInput } from './components/add-link-flow';
import { Clipboard } from '@raycast/api';
import { AddLinkFlow } from './components/add-link-flow';
import { parseLinkInput } from './lib/parse';

/** Argument first; a blank argument falls back to the clipboard if it holds a URL or Markdown link. */
async function getInput(arg: string | undefined): Promise<AddLinkInput> {
  let parsed = parseLinkInput(arg);
  if (!parsed && !arg?.trim()) {
    try {
      parsed = parseLinkInput(await Clipboard.readText());
    } catch {
      parsed = undefined;
    }
  }
  if (parsed)
    return { ...parsed, parsed: true };
  return { url: arg?.trim() || undefined, parsed: false };
}

export default function Command(props: LaunchProps<{ arguments: { url?: string } }>) {
  return <AddLinkFlow getInput={() => getInput(props.arguments?.url)} />;
}
