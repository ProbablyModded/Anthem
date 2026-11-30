import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chordChartText, hasSongFile, parseSongSelectUrl, safePathSegment, sanitizeChordChart, sanitizeSongSource, songSelectUrls } from './songSource.js';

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

test('chord charts: text file layout, sanitizing, and stored-file lookup by format', () => {
  const chart = sanitizeChordChart({
    key: 'G',
    sourceUrl: 'https://songselect.ccli.com/songs/1/x/viewchordsheet',
    ccliId: '1',
    attribution: '© 2026 Example',
    fileId: 'f1',
    readAt: '2026-11-30T00:00:00Z',
    sections: [
      { label: 'Verse 1', lines: [{ chords: 'G     D/F#   ', lyrics: '  Morning glow ' }, { chords: 'C', lyrics: '' }, { chords: '', lyrics: '' }] },
      { label: 'Empty', lines: [] },
      'junk',
    ],
  });
  assert.ok(chart);
  assert.equal(chart.sections.length, 1);
  assert.deepEqual(chart.sections[0]!.lines, [{ chords: 'G     D/F#', lyrics: 'Morning glow' }, { chords: 'C', lyrics: '' }]);
  assert.equal(
    chordChartText(chart, 'Test Song'),
    'Test Song\nKey: G\n\nVerse 1\nG     D/F#\nMorning glow\nC\n\n© 2026 Example\nCCLI Song # 1\nSource: https://songselect.ccli.com/songs/1/x/viewchordsheet\n',
  );
  assert.equal(sanitizeChordChart({ key: '', sections: [] }), null);
  assert.equal(sanitizeChordChart({ key: 'G', sections: [{ label: 'V', lines: [] }] }), null);
  const source = sanitizeSongSource({
    provider: 'songselect',
    ccliId: '1',
    files: [
      { id: 'a', resource: 'chords', key: 'G', filename: 'x.pdf' },
      { id: 'b', resource: 'chords', key: 'Bb', format: 'text', filename: 'chords-Bb.txt' },
    ],
    chordCharts: [chart, chart, { key: 'Bb', sections: [{ label: 'V', lines: [{ chords: 'Bb', lyrics: 'x' }] }] }],
  });
  assert.equal(source?.chordCharts.length, 2);
  assert.equal(source?.files[0]!.format, '');
  assert.ok(hasSongFile(source, 'chords', 'G'));
  assert.ok(!hasSongFile(source, 'chords', 'G', 'text'));
  assert.ok(hasSongFile(source, 'chords', 'Bb', 'text'));
  assert.ok(!hasSongFile(source, 'chords', 'Bb'));
});
