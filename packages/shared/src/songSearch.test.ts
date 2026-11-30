import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchSong, normalizeSearchText, searchSongs } from './songSearch.js';

const song = (title: string, over: { author?: string; ccli?: string; lyrics?: Array<[string, string]> } = {}) => ({
  id: title,
  title,
  author: over.author ?? '',
  ccli: over.ccli ?? '',
  sections: (over.lyrics ?? []).map(([label, text], index) => ({ id: `${title}-${index}`, label, text, chords: '' })),
});

const library = [
  song('10,000 Reasons (Bless the Lord)', { author: 'Matt Redman, Jonas Myrin', ccli: '6016351', lyrics: [['Verse 1', 'The sun comes up\nIt’s a new day dawning']] }),
  song('Amazing Grace', { author: 'John Newton', ccli: '22025', lyrics: [['Verse 1', 'Amazing grace how sweet the sound\nThat saved a wretch like me']] }),
  song('Great Is Thy Faithfulness', { author: 'Thomas Chisholm', lyrics: [['Chorus', 'Morning by morning new mercies I see']] }),
  song('Grace Alone', { author: 'Dustin Kensrue' }),
];

describe('song search', () => {
  it('normalizes case, accents, apostrophes and thousands separators', () => {
    assert.equal(normalizeSearchText('It’s  Café — 10,000!'), 'its cafe 10000');
  });

  it('ranks title matches first, then authors and lyrics', () => {
    assert.deepEqual(searchSongs(library, 'grace').map((entry) => entry.song.title), ['Grace Alone', 'Amazing Grace']);
    assert.equal(searchSongs(library, '10000 reasons')[0]!.song.title, '10,000 Reasons (Bless the Lord)');
    assert.equal(matchSong(library[0]!, 'redman')?.field, 'author');
  });

  it('finds songs by a lyric line and says where', () => {
    const match = matchSong(library[0]!, 'its a new day');
    assert.equal(match?.field, 'lyrics');
    assert.equal(match?.section, 'Verse 1');
    assert.equal(match?.snippet, 'It’s a new day dawning');
    assert.equal(searchSongs(library, 'new mercies')[0]!.song.title, 'Great Is Thy Faithfulness');
    // Words spread over a section still match.
    assert.equal(matchSong(library[1]!, 'wretch sweet')?.field, 'lyrics');
  });

  it('finds songs by CCLI number', () => {
    assert.equal(matchSong(library[0]!, '6016351')?.field, 'ccli');
    assert.equal(matchSong(library[0]!, 'CCLI #6016351')?.field, 'ccli');
    assert.equal(searchSongs(library, '22025')[0]!.song.title, 'Amazing Grace');
  });

  it('matches nothing it shouldn’t, and everything for an empty query', () => {
    assert.equal(searchSongs(library, 'hosanna').length, 0);
    assert.equal(searchSongs(library, '  ').length, library.length);
  });
});
