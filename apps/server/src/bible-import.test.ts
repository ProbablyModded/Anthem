import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseBibleFile } from './bible-import.js';

const xml = `<?xml version="1.0" encoding="utf-8"?>
<root>
  <meta>
    <language>English</language>
    <translation>NIV</translation>
    <copyright>Sample copyright</copyright>
  </meta>
  <language name="EN">
    <translation name="NIV">
      <book name="Genesis" tag="_Genesis">
        <chapter number="1">
          <passage number="1">First verse with &amp; an entity.</passage>
          <passage number="2">Second verse.</passage>
        </chapter>
      </book>
    </translation>
  </language>
</root>`;

const json = JSON.stringify({
  EN: {
    TST: {
      Genesis: {
        1: {
          1: 'First JSON verse.',
          2: 'Second JSON verse.',
        },
      },
    },
  },
  meta: {
    Language: 'English',
    Translation: 'TST',
    Copyright: 'Sample copyright',
  },
});

describe('Bible file imports', () => {
  it('parses the generated XML shape with meta, book names, and passage tags', () => {
    const bible = parseBibleFile('bible.xml', Buffer.from(xml));
    assert.equal(bible.abbreviation, 'NIV');
    assert.equal(bible.language, 'English');
    assert.equal(bible.verses.length, 2);
    assert.equal(bible.verses[0]!.bookId, 'GEN');
    assert.equal(bible.verses[0]!.chapter, 1);
    assert.equal(bible.verses[0]!.verse, 1);
    assert.equal(bible.verses[0]!.text, 'First verse with & an entity.');
  });

  it('parses a nested JSON translation with meta', () => {
    const bible = parseBibleFile('bible.json', Buffer.from(json));
    assert.equal(bible.abbreviation, 'TST');
    assert.equal(bible.verses.length, 2);
    assert.equal(bible.verses[1]!.text, 'Second JSON verse.');
    assert.equal(bible.warnings.length, 2);
  });

  it('parses the simple numbered XML shape', () => {
    const simple = `<bible translation="KJV" status="Public domain">
      <testament name="Old">
        <book number="1"><chapter number="1">
          <verse number="1">In the beginning.</verse>
        </chapter></book>
      </testament>
    </bible>`;
    const bible = parseBibleFile('simple.xml', Buffer.from(simple));
    assert.equal(bible.abbreviation, 'KJV');
    assert.equal(bible.verses[0]!.bookId, 'GEN');
    assert.equal(bible.verses[0]!.text, 'In the beginning.');
  });

  it('rejects unsupported content', () => {
    assert.throws(() => parseBibleFile('x.txt', Buffer.from('hello')), /Unsupported Bible file/);
  });
});
