import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chartInArrangement, chartInKey, chartToText, isChordLine, parseChartText } from './band.js';

const CHART = `Verse 1
G          C        G
Line one of the verse
D              G
Line two

[Chorus]
Em       C        G    D
Chorus line sings loud
Em   C    D
And again`;

describe('band chord charts', () => {
  it('reads sections, chord lines and the lyric under each', () => {
    const sections = parseChartText(CHART);
    assert.deepEqual(sections.map((section) => section.label), ['Verse 1', 'Chorus']);
    assert.deepEqual(sections[0]!.lines[0], { chords: 'G          C        G', lyrics: 'Line one of the verse' });
    assert.equal(sections[1]!.lines.length, 2);
  });

  it('does not take a lyric that starts with a section word for a label', () => {
    const sections = parseChartText('Chorus\nC\nChorus line sings loud');
    assert.deepEqual(sections.map((section) => section.label), ['Chorus']);
    assert.equal(sections[0]!.lines[0]!.lyrics, 'Chorus line sings loud');
  });

  it('accepts common label forms', () => {
    for (const label of ['Verse 2', '[Chorus 1]', 'Bridge (x2)', 'Pre-Chorus', 'Tag:', 'Intro']) {
      assert.ok(parseChartText(`${label}\nhello`)[0]!.label.length > 0, label);
    }
  });

  it('tells chord lines from lyrics', () => {
    assert.equal(isChordLine('G   D/F#   Em7  C'), true);
    assert.equal(isChordLine('| G . . . | C |'), true);
    assert.equal(isChordLine('Amazing grace how sweet'), false);
  });

  it('round-trips through text', () => {
    const sections = parseChartText(CHART);
    assert.deepEqual(parseChartText(chartToText(sections)), sections);
  });

  it('moves chords to another key and keeps lyrics', () => {
    const moved = chartInKey(parseChartText(CHART), 'G', 'A');
    assert.equal(moved[0]!.lines[0]!.chords.trim().split(/\s+/).join(' '), 'A D A');
    assert.equal(moved[0]!.lines[0]!.lyrics, 'Line one of the verse');
  });

  it('orders a chart by the service arrangement', () => {
    const groups = [
      { id: 'v1', label: 'Verse 1' },
      { id: 'c', label: 'Chorus' },
    ];
    const arranged = chartInArrangement(parseChartText(CHART), ['c', 'v1', 'c'], groups);
    assert.deepEqual(arranged?.map((section) => section.label), ['Chorus', 'Verse 1', 'Chorus']);
    assert.equal(chartInArrangement(parseChartText(CHART), ['x'], [{ id: 'x', label: 'Outro' }]), null);
  });
});

describe('stage chords in the band key', () => {
  it('moves slide chords into the service band key', async () => {
    const { bandChords } = await import('./band.js');
    assert.deepEqual(bandChords('G  D/F#  Em', { songKey: 'G', bandKey: 'A' }), { chords: 'A  E/G#  F#m', key: 'A', from: 'G' });
    assert.deepEqual(bandChords('G  C', { songKey: 'G', bandKey: 'B♭' }), { chords: 'Bb  Eb', key: 'Bb', from: 'G' });
    assert.deepEqual(bandChords('G  C', { songKey: 'G' }), { chords: 'G  C', key: 'G', from: '' });
    assert.deepEqual(bandChords('G  C', { songKey: 'G', bandKey: 'G' }), { chords: 'G  C', key: 'G', from: '' });
    assert.deepEqual(bandChords('G  C', {}), { chords: 'G  C', key: '', from: '' });
    assert.deepEqual(bandChords('', undefined), { chords: '', key: '', from: '' });
  });
});
