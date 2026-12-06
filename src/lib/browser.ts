/** The frontmost browser's active tab, read with AppleScript (`BrowserExtension` isn't available in Tinycast). */
import { spawn } from 'child_process';
import { getFrontmostApplication } from '@raycast/api';

const SAFARI = ['com.apple.Safari', 'com.apple.SafariTechnologyPreview'];

const CHROMIUM = [
  'com.google.Chrome',
  'com.google.Chrome.beta',
  'com.google.Chrome.canary',
  'org.chromium.Chromium',
  'com.brave.Browser',
  'com.microsoft.edgemac',
  'company.thebrowser.Browser', // Arc
  'com.vivaldi.Vivaldi',
  'com.operasoftware.Opera',
];

function tabScript(bundleId: string): string | undefined {
  const tab = SAFARI.includes(bundleId)
    ? 'current tab of front window'
    : CHROMIUM.includes(bundleId)
      ? 'active tab of front window'
      : undefined;
  if (!tab)
    return undefined;
  const title = SAFARI.includes(bundleId)
    ? 'name'
    : 'title';
  // URL first, then the title on the next line: titles may contain anything except a line feed.
  return `tell application id "${bundleId}"
  set t to ${tab}
  return (URL of t) & linefeed & (${title} of t)
end tell`;
}

function osascript(script: string, timeoutMs = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/osascript', ['-e', script]);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('osascript timed out'));
    }, timeoutMs);
    child.stdout?.on('data', d => (out += String(d)));
    child.stderr?.on('data', d => (err += String(d)));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    // Read on close, not exit, so all of stdout is in (shared research §5).
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0)
        resolve(out);
      else reject(new Error(err.trim() || `osascript exited with ${code}`));
    });
  });
}

export interface BrowserTab { url: string, title?: string, browser: string }

/**
 * The active tab of the frontmost app, if it is a supported browser.
 * `undefined` when the frontmost app isn't one; throws when the browser couldn't be read
 * (e.g. Automation permission denied, no window open).
 */
export async function getFrontmostBrowserTab(): Promise<BrowserTab | undefined> {
  const app = await getFrontmostApplication();
  const script = app.bundleId
    ? tabScript(app.bundleId)
    : undefined;
  if (!script)
    return undefined;
  const out = await osascript(script);
  const [url = '', ...rest] = out.replace(/\n$/, '').split('\n');
  const title = rest.join(' ').trim();
  if (!url.trim())
    throw new Error(`${app.name} has no open tab`);
  return {
    url: url.trim(),
    title: title || undefined,
    browser: app.name,
  };
}
