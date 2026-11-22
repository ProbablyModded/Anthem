import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BIBLE_BOOKS, findBibleBook, parseReference } from './bible.js';

describe('Bible reference parsing', () => {
  it('parses a verse range', () => {
    const parsed = parseReference('John 3:16-18');
    assert.equal(parsed?.book.id, 'JHN');
    assert.equal(parsed?.chapter, 3);
    assert.equal(parsed?.startVerse, 16);
    assert.equal(parsed?.endVerse, 18);
    assert.equal(parsed?.reference, 'John 3:16-18');
  });

  it('does not confuse John with 1 John', () => {
    assert.equal(parseReference('1 John 4:8')?.book.id, '1JN');
    assert.equal(parseReference('I John 4:8')?.book.id, '1JN');
  });

  it('parses abbreviations, Psalms, and a whole chapter', () => {
    assert.equal(parseReference('Ps 23')?.book.id, 'PSA');
    assert.equal(parseReference('Ps 23')?.chapter, 23);
    assert.equal(parseReference('Ps 23')?.startVerse, undefined);
    assert.equal(parseReference('I Cor 13:4-7')?.book.id, '1CO');
    assert.equal(parseReference('Song of Songs 2:1')?.book.id, 'SNG');
  });

  it('accepts en dashes and dot separators', () => {
    assert.deepEqual(
      [parseReference('John 3:16–18')?.startVerse, parseReference('John 3:16–18')?.endVerse],
      [16, 18],
    );
    assert.equal(parseReference('John 3.16')?.startVerse, 16);
  });

  it('rejects invalid references', () => {
    assert.equal(parseReference(''), null);
    assert.equal(parseReference('Notabook 1:1'), null);
    assert.equal(parseReference('John'), null);
    assert.equal(parseReference('John 3:0'), null);
  });

  it('has all 66 books and lookup aliases', () => {
    assert.equal(BIBLE_BOOKS.length, 66);
    assert.equal(findBibleBook('Genesis')?.id, 'GEN');
    assert.equal(findBibleBook('Rev')?.id, 'REV');
    assert.equal(findBibleBook('Canticles')?.id, 'SNG');
  });
});
