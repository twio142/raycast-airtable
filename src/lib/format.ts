import { Color } from '@raycast/api';

/**
 * One note line as its own Markdown paragraph. Tinycast has no hard line breaks, so lines can't be
 * joined; a leading `#`, `>`, `-` (or `*` / `+` bullet) or `1.` is escaped so it shows literally.
 */
function noteLine(line: string): string {
  return line
    .trim()
    .replace(/^([#>-])/, '\\$1')
    .replace(/^([*+])(\s)/, '\\$1$2')
    .replace(/^(\d+)\.(\s|$)/, '$1\\.$2');
}

/** The note as paragraphs, one per non-blank line. */
export function noteToMarkdown(note: string): string {
  return note
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .filter(l => l.trim() !== '')
    .map(noteLine)
    .join('\n\n');
}

/** `# <name>`, then the note as the body. No note: heading only. */
export function detailMarkdown(name: string, note: string): string {
  const heading = `# ${name.replace(/\s+/g, ' ').trim()}`;
  const body = noteToMarkdown(note);
  return body
    ? `${heading}\n\n${body}`
    : heading;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD HH:mm` in local time, or "" for a missing / invalid time. */
export function formatDate(iso: string | undefined): string {
  if (!iso)
    return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()))
    return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const PALETTE = [
  Color.Blue,
  Color.Green,
  Color.Orange,
  Color.Purple,
  Color.Red,
  Color.Yellow,
  Color.Magenta,
];

/** A stable colour per tag / category name. */
export function colorFor(name: string): Color {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}
