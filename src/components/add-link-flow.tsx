import type { Link } from '../lib/airtable';
import { closeMainWindow, Form, showHUD, showToast, Toast } from '@raycast/api';
import { useEffect, useState } from 'react';
import { ensureLoaded, getSnapshot } from '../lib/hooks';
import { normalizeUrl } from '../lib/parse';
import { LinkForm } from './link-form';

/** What a command found to pre-fill: a parsed link, a raw value for the URL field, or nothing. */
export type AddLinkInput = { title?: string, url: string, parsed: true } | { url?: string, parsed: false };

type Resolved = { kind: 'edit', link: Link } | { kind: 'create', title?: string, url?: string };

async function resolve(input: AddLinkInput): Promise<Resolved> {
  // A value that isn't a URL is kept in the URL field, where validation explains the problem.
  if (!input.parsed)
    return { kind: 'create', url: input.url };
  await ensureLoaded();
  const wanted = normalizeUrl(input.url);
  const existing = getSnapshot().links.links.find(l => normalizeUrl(l.url) === wanted);
  if (existing)
    return { kind: 'edit', link: existing };
  return { kind: 'create', title: input.title, url: input.url };
}

/** The Add Link form flow shared by Add Link and Save Current Tab. */
export function AddLinkFlow({ getInput }: { getInput: () => Promise<AddLinkInput> }) {
  const [resolved, setResolved] = useState<Resolved>();

  useEffect(() => {
    void getInput()
      .then(resolve)
      .then((r) => {
        setResolved(r);
        if (r.kind === 'edit') {
          void showToast({
            style: Toast.Style.Success,
            title: 'Link already saved',
            message: `Editing “${r.link.name || r.link.url}”`,
          });
        }
      });
  }, []);

  // Root form: after saving there is nothing to pop back to. Close the window and confirm with a HUD;
  // popToRoot re-opened the window in Tinycast.
  const done = (message: string) => async () => {
    await closeMainWindow({ clearRootSearch: true });
    await showHUD(message);
  };

  if (!resolved)
    return <Form isLoading />;
  if (resolved.kind === 'edit')
    return <LinkForm link={resolved.link} onDone={done('Link saved')} />;
  return (
    <LinkForm
      initial={{ title: resolved.title, url: resolved.url }}
      fetchInitialTitle={!!resolved.url && !resolved.title}
      onDone={done('Link added')}
    />
  );
}
