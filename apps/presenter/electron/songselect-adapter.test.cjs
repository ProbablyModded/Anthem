// Unit tests for the SongSelect key matcher (plain functions, also inlined into the page scripts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { keyName, matchKey, sameKey } = require('./songselect-adapter.cjs');

test('keyName: SongSelect spellings, extra words dropped', () => {
  assert.equal(keyName('Bb'), 'Bb');
  assert.equal(keyName('B♭'), 'Bb');
  assert.equal(keyName('F♯'), 'F#');
  assert.equal(keyName('Bb (Default)'), 'Bb');
  assert.equal(keyName('  Bb  (default) '), 'Bb');
  assert.equal(keyName('Key: Bb'), 'Bb');
  assert.equal(keyName('Original Key - G'), 'G');
  assert.equal(keyName('F#/Gb'), 'F#/Gb');
  assert.equal(keyName('f# / gb'), 'F#/Gb');
  assert.equal(keyName('Gm'), 'Gm');
  assert.equal(keyName('Ebm'), 'Ebm');
  assert.equal(keyName('Transpose Key'), '');
  assert.equal(keyName('Export'), '');
  assert.equal(keyName(''), '');
  assert.equal(keyName('Gmaj7'), '');
});

test('matchKey: by spelling first, keeping the offered spelling', () => {
  const offered = ['G', 'Gb', 'F#', 'F', 'E', 'Eb', 'D', 'Db', 'C#', 'C', 'B', 'Bb (Default)', 'A', 'Ab'];
  assert.equal(matchKey('Bb', offered), 'Bb');
  assert.equal(matchKey('B♭', offered), 'Bb');
  assert.equal(matchKey('Bb (Default)', offered), 'Bb');
  assert.equal(matchKey('F#', offered), 'F#');
  assert.equal(matchKey('Gb', offered), 'Gb');
  assert.equal(matchKey('C#', offered), 'C#');
  assert.equal(matchKey('B', offered), 'B');
});

test('matchKey: by pitch only when that spelling is not offered', () => {
  assert.equal(matchKey('Bb', ['A', 'A#', 'B']), 'A#');
  assert.equal(matchKey('A#', ['A', 'Bb (Default)', 'B']), 'Bb');
  assert.equal(matchKey('Gb', ['F#/Gb', 'G']), 'F#/Gb');
  assert.equal(matchKey('F#', ['Gb', 'G']), 'Gb');
  assert.equal(matchKey('Cb', ['B', 'C']), 'B');
  assert.equal(matchKey('Bb', ['A', 'B', 'C']), '');
  assert.equal(matchKey('Gm', ['G', 'Gm']), 'Gm');
  assert.equal(matchKey('Gm', ['G']), '');
  assert.equal(matchKey('', ['G']), '');
  assert.equal(matchKey('Bb', []), '');
});

test('sameKey: the current key shown on the page vs the wanted key', () => {
  assert.ok(sameKey('Bb', 'Bb'));
  assert.ok(sameKey('B♭', 'Bb'));
  assert.ok(sameKey('A#', 'Bb'));
  assert.ok(sameKey('F#/Gb', 'Gb'));
  assert.ok(!sameKey('B', 'Bb'));
  assert.ok(!sameKey('', 'Bb'));
});
