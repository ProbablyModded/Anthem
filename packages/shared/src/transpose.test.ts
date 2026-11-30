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
      ['[Verse]', 'A       E/G#', 'Am I a soldier of the cross', 'F#m     D'].join('\n'),
    );
  });

  it('transposes bracketed chords inside lyric lines', () => {
    assert.equal(transposeChordChart('[G]Amazing grace, how [C]sweet the sound', 2), '[A]Amazing grace, how [D]sweet the sound');
  });

  it('keeps flat spelling when requested', () => {
    assert.equal(transposeChordChart('G  C  D', 1, true), 'Ab  Db  Eb');
  });
});

describe('chords shown in another key', () => {
  it('moves every chord by the key difference, keeping slash chords and qualities', async () => {
    const { chordsInKey } = await import('./transpose.js');
    const chart = 'G  D/F#  Em7  Cadd9\nGsus4  Dsus  Am7/G  Bdim  Cmaj7';
    assert.equal(chordsInKey(chart, 'G', 'A'), 'A  E/G#  F#m7  Dadd9\nAsus4  Esus  Bm7/A  C#dim  Dmaj7');
    // Down a whole step into a flat key: flats.
    assert.equal(chordsInKey('C  G/B  Am  F', 'C', 'Bb'), 'Bb  F/A  Gm  Eb');
    // From a flat key into a sharp key: sharps.
    assert.equal(chordsInKey('Bb  F/A  Gm7  Eb2', 'Bb', 'E'), 'E  B/D#  C#m7  A2');
    // SongSelect-style ♯ / ♭ key names are understood.
    assert.equal(chordsInKey('A  D/F#', 'A', 'B♭'), 'Bb  Eb/G');
    // Lyrics with bracketed chords move too; plain words are left alone.
    assert.equal(chordsInKey('[G]Amazing [C]grace', 'G', 'A'), '[A]Amazing [D]grace');
  });

  it('leaves the text alone when it can\'t tell the keys', async () => {
    const { chordsInKey } = await import('./transpose.js');
    assert.equal(chordsInKey('G D', '', 'A'), 'G D');
    assert.equal(chordsInKey('G D', 'G', 'G'), 'G D');
    assert.equal(chordsInKey('G D', 'G', 'nope'), 'G D');
  });
});

describe('key-aware spelling', () => {
  it('spells every diatonic chord for the target key', async () => {
    const { chordsInKey } = await import('./transpose.js');
    const g = 'G  Am  Bm  C  D  Em  F#dim';
    assert.equal(chordsInKey(g, 'G', 'Bb'), 'Bb  Cm  Dm  Eb  F  Gm  Adim');
    assert.equal(chordsInKey(g, 'G', 'E'), 'E  F#m  G#m  A  B  C#m  D#dim');
    assert.equal(chordsInKey(g, 'G', 'Db'), 'Db  Ebm  Fm  Gb  Ab  Bbm  Cdim');
    assert.equal(chordsInKey(g, 'G', 'F#'), 'F#  G#m  A#m  B  C#  D#m  Fdim');
    assert.equal(chordsInKey(g, 'G', 'Ab'), 'Ab  Bbm  Cm  Db  Eb  Fm  Gdim');
  });

  it('keeps borrowed chords as flats or sharps by their place in the scale', async () => {
    const { chordsInKey } = await import('./transpose.js');
    // bVII and bVI (Bb, Ab in C) stay flat-side chords.
    assert.equal(chordsInKey('C  Bb  Ab  F', 'C', 'E'), 'E  D  C  A');
    assert.equal(chordsInKey('C  Bb  Ab  F', 'C', 'A'), 'A  G  F  D');
    // A secondary dominant (E in C → V of vi) stays a sharp-side chord.
    assert.equal(chordsInKey('C  E/G#  Am', 'C', 'D'), 'D  F#/A#  Bm');
    assert.equal(chordsInKey('C  E/G#  Am', 'C', 'Eb'), 'Eb  G/B  Cm');
  });

  it('treats Bb and A# as the same key and respells', async () => {
    const { chordsInKey, sameKey } = await import('./transpose.js');
    assert.equal(sameKey('Bb', 'A#'), true);
    assert.equal(sameKey('F#m', 'Gbm'), true);
    assert.equal(sameKey('Bb', 'Bbm'), false);
    assert.equal(chordsInKey('A#  D#  F/A', 'A#', 'Bb'), 'Bb  Eb  F/A');
  });

  it('handles minor keys', async () => {
    const { chordsInKey } = await import('./transpose.js');
    assert.equal(chordsInKey('Em  C  G  D  B7', 'Em', 'Cm'), 'Cm  Ab  Eb  Bb  G7');
    assert.equal(chordsInKey('Am  F  C  G  E', 'Am', 'F#m'), 'F#m  D  A  E  C#');
  });

  it('reads extensions, alterations and parentheses', async () => {
    const { chordsInKey, isChordToken } = await import('./transpose.js');
    for (const chord of ['Cmaj7', 'Am7b5', 'G7#9', 'Dsus', 'Dsus2', 'Esus4', 'C(add9)', 'Am(maj7)', 'F#m11', 'G13', 'C6/9', 'Bbmaj9', 'D2/F#', 'C-7', 'C+', 'B°', 'Cø7', 'E7alt', 'G5', 'Ab/C', 'B♭', 'F♯m']) {
      assert.equal(isChordToken(chord), true, chord);
    }
    for (const word of ['Do', 'Be', 'Am-', 'Add', 'Cause', 'Bridge', 'Each', 'God', 'Amen', 'Gmajestic']) {
      assert.equal(isChordToken(word), false, word);
    }
    assert.equal(chordsInKey('C(add9)  Am(maj7)  G7#9  B♭/D', 'C', 'D'), 'D(add9)  Bm(maj7)  A7#9  C/E');
  });

  it('keeps bar lines, repeats and N.C., and keeps chords over their lyric', async () => {
    const { chordsInKey } = await import('./transpose.js');
    assert.equal(chordsInKey('| G  /  C  / | D  N.C. (x2)', 'G', 'A'), '| A  /  D  / | E  N.C. (x2)');
    assert.equal(chordsInKey('G       C       D', 'G', 'Ab'), 'Ab      Db      Eb');
    assert.equal(chordsInKey('G       C       D', 'G', 'G#'), 'G#      C#      D#');
    assert.equal(chordsInKey('Ab      Db      Eb', 'Ab', 'G'), 'G       C       D');
  });

  it('lists the 12 keys of the same mode and names keys the usual way', async () => {
    const { keysLike, transposeKey, playingKey } = await import('./transpose.js');
    assert.deepEqual(keysLike('G'), ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']);
    assert.equal(keysLike('Em').length, 12);
    assert.equal(keysLike('Em').every((key) => key.endsWith('m')), true);
    assert.equal(transposeKey('G', 1), 'Ab');
    assert.equal(transposeKey('A#', 0), 'Bb');
    assert.equal(transposeKey('Em', 6), 'Bbm');
    assert.equal(playingKey('G', ''), 'G');
    assert.equal(playingKey('G', 'B♭'), 'Bb');
  });
});
