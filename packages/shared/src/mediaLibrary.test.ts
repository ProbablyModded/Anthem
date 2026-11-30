import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Media } from './types.js';
import {
  NO_FOLDER,
  filterMedia,
  findFolder,
  flattenFolders,
  folderTree,
  isInFolder,
  mediaMatchesSearch,
  mediaType,
  mediaTypeCounts,
  normalizeFolderPath,
  renameFolderPath,
} from './mediaLibrary.js';

const item = (id: string, over: Partial<Media> = {}): Media => ({
  id,
  filename: `${id}.jpg`,
  originalName: `${id}.jpg`,
  mimeType: 'image/jpeg',
  kind: 'image',
  size: 100,
  width: 0,
  height: 0,
  duration: 0,
  status: 'ready',
  error: null,
  thumbFilename: null,
  tags: [],
  folder: '',
  trimStart: 0,
  trimEnd: 0,
  hasAlpha: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('folder paths', () => {
  it('cleans folder paths', () => {
    assert.equal(normalizeFolderPath('  Backgrounds // Christmas/ '), 'Backgrounds/Christmas');
    assert.equal(normalizeFolderPath('a\\b'), 'a/b');
    assert.equal(normalizeFolderPath('../x/./y'), 'x/y');
    assert.equal(normalizeFolderPath('   '), '');
    assert.equal(normalizeFolderPath(42), '');
    assert.equal(normalizeFolderPath('a/b/c/d/e/f/g/h/i/j').split('/').length, 8);
    assert.ok(normalizeFolderPath('x'.repeat(500)).length <= 240);
  });

  it('matches a folder and its subfolders, case-insensitively', () => {
    assert.equal(isInFolder('Backgrounds/Christmas', 'Backgrounds'), true);
    assert.equal(isInFolder('backgrounds', 'Backgrounds'), true);
    assert.equal(isInFolder('Backgrounds2', 'Backgrounds'), false);
    assert.equal(isInFolder('anything', ''), true);
  });

  it('renames a folder and everything inside it', () => {
    assert.equal(renameFolderPath('Xmas/Loops', 'Xmas', 'Seasonal/Christmas'), 'Seasonal/Christmas/Loops');
    assert.equal(renameFolderPath('Xmas', 'Xmas', 'Christmas'), 'Christmas');
    assert.equal(renameFolderPath('Other', 'Xmas', 'Christmas'), 'Other');
    assert.equal(renameFolderPath('Xmas/Loops', 'Xmas', ''), 'Loops');
  });

  it('builds a tree with counts that include subfolders', () => {
    const media = [
      item('a', { folder: 'Backgrounds' }),
      item('b', { folder: 'Backgrounds/Christmas' }),
      item('c', { folder: 'Backgrounds/Christmas/Loops' }),
      item('d', { folder: 'Announcements' }),
      item('e'),
    ];
    const tree = folderTree(media);
    assert.deepEqual(tree.map((node) => node.name), ['Announcements', 'Backgrounds']);
    const backgrounds = findFolder(tree, 'backgrounds')!;
    assert.equal(backgrounds.count, 3);
    assert.equal(backgrounds.own, 1);
    assert.deepEqual(flattenFolders(tree).map((node) => node.path), [
      'Announcements',
      'Backgrounds',
      'Backgrounds/Christmas',
      'Backgrounds/Christmas/Loops',
    ]);
    // A parent with no items of its own still shows.
    assert.equal(findFolder(folderTree([item('x', { folder: 'A/B' })]), 'A')?.count, 1);
  });
});

describe('filtering and search', () => {
  const media = [
    item('snow', { originalName: 'Snow loop.mp4', kind: 'video', mimeType: 'video/mp4', tags: ['christmas'], folder: 'Backgrounds/Christmas', createdAt: '2026-01-03T00:00:00.000Z', size: 900 }),
    item('cross', { originalName: 'Cross.jpg', tags: ['easter'], folder: 'Backgrounds', createdAt: '2026-01-02T00:00:00.000Z' }),
    item('notes', { originalName: 'Notes.pdf', kind: 'other', mimeType: 'application/pdf' }),
    item('zip', { originalName: 'Pack.zip', kind: 'other', mimeType: 'application/zip' }),
    item('song', { originalName: 'Intro.mp3', kind: 'audio', mimeType: 'audio/mpeg' }),
  ];
  const query = { search: '', type: 'all' as const, folder: '', tags: [], sort: 'name-asc' as const };

  it('searches names, tags and folders, every word', () => {
    assert.equal(mediaMatchesSearch(media[0]!, 'christmas loop'), true);
    assert.equal(mediaMatchesSearch(media[0]!, '#christmas'), true);
    assert.equal(mediaMatchesSearch(media[0]!, 'backgrounds'), true);
    assert.equal(mediaMatchesSearch(media[0]!, 'easter'), false);
    assert.deepEqual(filterMedia(media, { ...query, search: 'backgrounds' }).map((entry) => entry.id), ['cross', 'snow']);
  });

  it('filters by folder (with or without subfolders) and no folder', () => {
    assert.deepEqual(filterMedia(media, { ...query, folder: 'Backgrounds' }).map((entry) => entry.id), ['cross', 'snow']);
    assert.deepEqual(filterMedia(media, { ...query, folder: 'Backgrounds', subfolders: false }).map((entry) => entry.id), ['cross']);
    assert.deepEqual(filterMedia(media, { ...query, folder: NO_FOLDER }).map((entry) => entry.id), ['song', 'notes', 'zip']);
  });

  it('tells PDFs apart from other files', () => {
    assert.equal(mediaType(media[2]!), 'pdf');
    assert.equal(mediaType(media[3]!), 'other');
    assert.deepEqual(filterMedia(media, { ...query, type: 'pdf' }).map((entry) => entry.id), ['notes']);
    assert.deepEqual(filterMedia(media, { ...query, type: 'other' }).map((entry) => entry.id), ['zip']);
    const counts = mediaTypeCounts(media);
    assert.equal(counts.pdf, 1);
    assert.equal(counts.other, 1);
    assert.equal(counts.all, 5);
  });

  it('filters by tags and sorts by type, date and size', () => {
    assert.deepEqual(filterMedia(media, { ...query, tags: ['Christmas'] }).map((entry) => entry.id), ['snow']);
    assert.deepEqual(filterMedia(media, { ...query, sort: 'type' }).map((entry) => entry.id), ['cross', 'snow', 'song', 'notes', 'zip']);
    assert.equal(filterMedia(media, { ...query, sort: 'newest' })[0]!.id, 'snow');
    assert.equal(filterMedia(media, { ...query, sort: 'largest' })[0]!.id, 'snow');
  });
});
