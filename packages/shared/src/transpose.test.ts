import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isChordToken, semitoneDistance, transposeChord, transposeChordChart, transposeKey } from './transpose.js';

describe('chord transposition', () => {
  it('moves simple and slash chords', () => {
    assert.equal(transposeChord('G', 2), 'A');
    assert.equal(transposeChord('D/F#', 2), 'E/G#');
    assert.equal(transposeChord('Am7', 3), 'Cm7');
    assert.equal(transposeChord('Bb', 2, true), 'C');
    assert.equal(transposeChord('C6/9', 2), 'D6/9');
  });

  it('recognizes chord tokens without mistaking words', () => {
    assert.equal(isChordToken('G'), true);
    assert.equal(isChordToken('D/F#'), true);
    assert.equal(isChordToken('Bbmaj7'), true);
    assert.equal(isChordToken('Amazing'), false);
    assert.equal(isChordToken('God'), false);
    assert.equal(isChordToken('Chorus'), false);
  });

  it('transposes keys and measures intervals', () => {
    assert.equal(transposeKey('G', 2), 'A');
    assert.equal(transposeKey('Bb', 2), 'C');
    assert.equal(transposeKey('F#m', 3), 'Am');
    assert.equal(transposeKey('Gm', 2), 'Am');
    assert.equal(semitoneDistance('G', 'A'), 2);
    assert.equal(semitoneDistance('A', 'G'), 10);
    assert.equal(semitoneDistance('nope', 'G'), null);
  });

  it('transposes chord lines while leaving lyric lines alone', () => {
    const chart = ['[Verse]', 'G       D/F#', 'Am I a soldier of the cross', 'Em      C'].join('\n');
    assert.equal(
      transposeChordChart(chart, 2),
      ['[Verse]', 'A       E/G#', 'Am I a soldier of the cross', 'F#m      D'].join('\n'),
    );
  });

  it('transposes bracketed chords inside lyric lines', () => {
    assert.equal(transposeChordChart('[G]Amazing grace, how [C]sweet the sound', 2), '[A]Amazing grace, how [D]sweet the sound');
  });

  it('keeps flat spelling when requested', () => {
    assert.equal(transposeChordChart('G  C  D', 1, true), 'Ab  Db  Eb');
  });
});
