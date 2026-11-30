import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseSongFile, splitInlineChords } from './songFiles.js';

// Short made-up songs (not real lyrics) in each format.
const USR = [
  '[File]',
  'Type=SongSelect Import File',
  'Version=3.0',
  '',
  '[S A1234567]',
  'Title=Morning Light',
  'Author=Ann Writer | Ben Writer',
  'Copyright=2020 Example Music | Other Songs',
  'Admin=Example Publishing',
  'Keys=G',
  'Fields=Verse/tChorus/tVerse',
  'Words=First line here/nSecond line here/tSing it out/nSing it loud/tThird line here/nFourth line here',
].join('\r\n');

const TXT = [
  'Morning Light',
  '',
  'Verse 1',
  'First line here',
  'Second line here',
  '',
  'Chorus',
  'Sing it out',
  'Sing it loud',
  '',
  'CCLI Song # 1234567',
  'Ann Writer | Ben Writer',
  '© 2020 Example Music',
  'For use solely with the SongSelect® Terms of Use. All rights reserved. www.ccli.com',
  'CCLI License # 99999',
].join('\n');

const CHORDPRO = [
  '{title: Morning Light}',
  '{artist: Ann Writer}',
  '{key: G}',
  '{tempo: 72}',
  '{ccli: 1234567}',
  '{comment: Verse 1}',
  '[G]First line [C]here',
  '[Em]Second [D/F#]line here',
  '',
  '{start_of_chorus}',
  '[C]Sing it [G]out',
  '{end_of_chorus}',
].join('\n');

describe('song files', () => {
  it('reads SongSelect .usr files', () => {
    const song = parseSongFile('morning.usr', USR);
    assert.equal(song.format, 'usr');
    assert.equal(song.title, 'Morning Light');
    assert.equal(song.author, 'Ann Writer, Ben Writer');
    assert.equal(song.ccli, '1234567');
    assert.equal(song.copyright, '© 2020 Example Music, Other Songs (Admin. by Example Publishing)');
    assert.equal(song.songKey, 'G');
    assert.deepEqual(song.sections.map((section) => section.label), ['Verse 1', 'Chorus', 'Verse 2']);
    assert.equal(song.sections[0]!.text, 'First line here\nSecond line here');
  });

  it('reads SongSelect lyrics .txt files with their footer', () => {
    const song = parseSongFile('Morning Light.txt', TXT);
    assert.equal(song.format, 'songselect-text');
    assert.equal(song.title, 'Morning Light');
    assert.equal(song.ccli, '1234567');
    assert.equal(song.author, 'Ann Writer, Ben Writer');
    assert.equal(song.copyright, '© 2020 Example Music');
    assert.deepEqual(song.sections.map((section) => [section.label, section.text]), [
      ['Verse 1', 'First line here\nSecond line here'],
      ['Chorus', 'Sing it out\nSing it loud'],
    ]);
  });

  it('reads ChordPro with inline chords into lyrics and a chord chart', () => {
    const song = parseSongFile('morning.cho', CHORDPRO);
    assert.equal(song.format, 'chordpro');
    assert.equal(song.title, 'Morning Light');
    assert.equal(song.author, 'Ann Writer');
    assert.equal(song.songKey, 'G');
    assert.equal(song.tempo, '72');
    assert.equal(song.ccli, '1234567');
    assert.deepEqual(song.sections.map((section) => section.label), ['Verse 1', 'Chorus']);
    assert.equal(song.sections[0]!.text, 'First line here\nSecond line here');
    assert.equal(song.sections[0]!.chords, 'G          C\nFirst line here\nEm     D/F#\nSecond line here');
    assert.equal(song.sections[1]!.chords, 'C       G\nSing it out');
  });

  it('places inline chords over the right syllable, even back to back', () => {
    assert.deepEqual(splitInlineChords('[G]Amazing [C]grace'), { chords: 'G       C', lyrics: 'Amazing grace' });
    assert.deepEqual(splitInlineChords('[G][D]Hal-le-lu-jah'), { chords: 'G D', lyrics: '  Hal-le-lu-jah' });
    assert.deepEqual(splitInlineChords('[G] [C] [D]'), { chords: 'G C D', lyrics: '' });
  });

  it('reads chord-over-lyrics text, keeping the chart and the lyrics apart', () => {
    const song = parseSongFile('chart.txt', ['Morning Light', 'Key: G', '', '[Verse 1]', 'G          C', 'First line here', '', 'Chorus', 'C       G', 'Sing it out'].join('\n'));
    assert.equal(song.format, 'chord-text');
    assert.equal(song.songKey, 'G');
    assert.equal(song.sections[0]!.text, 'First line here');
    assert.equal(song.sections[0]!.chords, 'G          C\nFirst line here');
    assert.equal(song.sections[1]!.label, 'Chorus');
  });

  it('names unlabelled blocks and rejects empty or unknown files', () => {
    const song = parseSongFile('plain.txt', 'Title\n\nline one\nline two\n\nline three');
    assert.deepEqual(song.sections.map((section) => section.label), ['Verse 1']);
    assert.throws(() => parseSongFile('x.txt', '   '));
    assert.throws(() => parseSongFile('x.docx', 'hello'));
  });
});
