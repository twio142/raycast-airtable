import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptySnapshot, readSnapshot, writeSnapshot } from '../../src/lib/storage';
import { link, list, snapshot, tempSupportPath } from '../helpers';
import { environment } from '../mocks/raycast-api';

let dir: string;
let cleanup: () => Promise<void>;

beforeEach(async () => {
  ({ dir, cleanup } = await tempSupportPath());
});

afterEach(async () => {
  await cleanup();
});

describe('readSnapshot', () => {
  it('reads as empty when no files exist (first run)', async () => {
    await expect(readSnapshot()).resolves.toEqual(emptySnapshot());
  });

  it('reads a corrupt file as empty without affecting the others', async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'links.json'), '{not json');
    await writeFile(path.join(dir, 'lists.json'), JSON.stringify({
      syncedAt: 5,
      lists: [
        list('recLIST1'),
      ],
    }));
    const s = await readSnapshot();
    expect(s.links).toEqual({ syncedAt: null, links: [] });
    expect(s.lists).toEqual({
      syncedAt: 5,
      lists: [
        list('recLIST1'),
      ],
    });
  });

  it('normalises fields of the wrong type', async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'links.json'), JSON.stringify({ syncedAt: '123', links: {} }));
    await writeFile(path.join(dir, 'meta.json'), JSON.stringify({
      syncedAt: null,
      fullScanAt: Number.NaN,
      categories: 'x',
      tags: ['a'],
    }));
    const s = await readSnapshot();
    expect(s.links).toEqual({ syncedAt: null, links: [] });
    expect(s.meta).toEqual({
      syncedAt: null,
      fullScanAt: null,
      categories: [],
      tags: ['a'],
    });
  });
});

describe('writeSnapshot', () => {
  it('creates the support dir and writes the three files', async () => {
    const s = snapshot({
      links: [
        link('recTEST1'),
      ],
      lists: [
        list('recLIST1'),
      ],
      syncedAt: 1000,
      fullScanAt: 900,
      categories: ['Article'],
      tags: ['t'],
    });
    await writeSnapshot(s);
    expect(JSON.parse(await readFile(path.join(dir, 'links.json'), 'utf8'))).toEqual(s.links);
    expect(JSON.parse(await readFile(path.join(dir, 'lists.json'), 'utf8'))).toEqual(s.lists);
    expect(JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'))).toEqual(s.meta);
    await expect(readSnapshot()).resolves.toEqual(s);
  });

  it('serialises writes so the last one wins', async () => {
    const a = snapshot({
      links: [
        link('recA'),
      ],
      syncedAt: 1,
    });
    const b = snapshot({
      links: [
        link('recB'),
      ],
      syncedAt: 2,
    });
    const pa = writeSnapshot(a);
    const pb = writeSnapshot(b);
    await Promise.all([pa, pb]);
    await expect(readSnapshot()).resolves.toEqual(b);
  });

  it('a failed write does not block the next one', async () => {
    const blocker = path.join(dir, '..', 'blocker');
    await writeFile(blocker, 'a file, not a dir');
    environment.supportPath = path.join(blocker, 'sub');
    await expect(writeSnapshot(snapshot({ syncedAt: 1 }))).rejects.toThrow();
    environment.supportPath = dir;
    const s = snapshot({
      links: [
        link('recOK'),
      ],
      syncedAt: 2,
    });
    await writeSnapshot(s);
    await expect(readSnapshot()).resolves.toEqual(s);
  });
});
