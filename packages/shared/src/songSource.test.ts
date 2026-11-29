import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasSongFile, parseSongSelectUrl, safePathSegment, sanitizeSongSource, songSelectUrls } from './songSource.js';

const REAL = ['https://songselect.ccli.com'];

test('recognizes SongSelect song pages only on allowed origins', () => {
  assert.deepEqual(parseSongSelectUrl('https://songselect.ccli.com/songs/1234567/some-song', REAL), { ccliId: '1234567', slug: 'some-song', view: 'song' });
  assert.equal(parseSongSelectUrl('https://songselect.ccli.com/songs/1234567/some-song/viewchordsheet', REAL)?.view, 'chords');
  assert.equal(parseSongSelectUrl('https://songselect.ccli.com/songs/1234567/some-song/viewleadsheet?x=1', REAL)?.view, 'lead');
  assert.equal(parseSongSelectUrl('https://songselect.ccli.com/songs/1234567/some-song/viewlyrics', REAL)?.view, 'lyrics');
  assert.equal(parseSongSelectUrl('https://evil.example.com/songs/1234567/some-song', REAL), null);
  assert.equal(parseSongSelectUrl('http://songselect.ccli.com/songs/1234567/some-song', REAL), null);
  assert.equal(parseSongSelectUrl('https://songselect.ccli.com/search/results', REAL), null);
  assert.equal(parseSongSelectUrl('https://songselect.ccli.com/songs/abc/some-song', REAL), null);
  assert.equal(parseSongSelectUrl('not a url', REAL), null);
});

test('page URLs, stored-file lookup and safe path segments', () => {
  const urls = songSelectUrls('https://songselect.ccli.com', { ccliId: '42', slug: 'x' });
  assert.equal(urls.chordsUrl, 'https://songselect.ccli.com/songs/42/x/viewchordsheet');
  const source = sanitizeSongSource({ provider: 'songselect', ccliId: '42', keys: ['Bb', 'F#', 'Bb'], files: [{ id: 'a', resource: 'chords', key: 'Bb' }, { id: 'b', resource: 'bogus' }] })!;
  assert.deepEqual(source.keys, ['Bb', 'F#']);
  assert.equal(source.files.length, 1);
  assert.equal(hasSongFile(source, 'chords', 'Bb'), true);
  assert.equal(hasSongFile(source, 'chords', 'A#'), false);
  assert.equal(hasSongFile(source, 'lead', 'Bb'), false);
  assert.equal(sanitizeSongSource({ provider: 'other', ccliId: '1' }), null);
  assert.equal(safePathSegment('F#', 'k'), 'F#');
  assert.equal(safePathSegment('../../etc', 'k'), '_.._etc');
  assert.equal(safePathSegment('a/b:c', 'k'), 'a_b_c');
});
