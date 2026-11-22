import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSlidesFromSong, paginateText, slideText } from './slides.js';
import { sanitizeSlides } from './validation.js';
import { songItemToText } from './arrangement.js';
import type { Song } from './types.js';

const song: Song = {
  id: 'song-1',
  title: 'A Robe of White',
  author: 'Haldor Lillenas',
  ccli: '12345',
  copyright: '© 2026 Haldor Lillenas Music',
  songKey: 'G',
  tempo: '72',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  sections: [
    { id: 'v1', label: 'Verse 1', chords: 'G  D  Em  C', text: 'For Jesus is my Savior\nHe paid my debt on Calvary’s mountain' },
    { id: 'c1', label: 'Chorus', chords: 'C  G  D', text: 'A robe of white, a crown of gold' },
  ],
  arrangement: ['v1', 'c1'],
};

describe('paginateText', () => {
  it('keeps short lyrics on one page', () => {
    assert.deepEqual(paginateText('line one\nline two', 4, 80), [['line one', 'line two']]);
  });

  it('splits long sections into pages', () => {
    const text = ['one', 'two', 'three', 'four', 'five'].join('\n');
    assert.deepEqual(paginateText(text, 3, 80), [
      ['one', 'two', 'three'],
      ['four', 'five'],
    ]);
  });

  it('wraps long lines by words', () => {
    const [page] = paginateText('one two three four five six', 4, 12);
    assert.ok(page.length > 1);
    assert.ok(page.join(' ').includes('six'));
  });
});

describe('createSlidesFromSong', () => {
  it('creates a slide for each section and preserves the lyrics', () => {
    const slides = createSlidesFromSong(song);
    assert.equal(slides.length, 2);
    assert.equal(slides[0]!.label, 'Verse 1');
    assert.ok(slideText(slides[0]!).includes('For Jesus is my Savior'));
    assert.equal(slides[1]!.label, 'Chorus');
  });

  it('uses the requested theme background', () => {
    const [slide] = createSlidesFromSong(song, 'clean');
    assert.deepEqual(slide!.background, { type: 'color', color: '#f8fafc' });
  });

  it('carries stage chords onto generated song slides', () => {
    const slides = createSlidesFromSong(song);
    assert.equal(slides[0]!.chords, 'G  D  Em  C');
    assert.equal(slides[0]!.footer, '© 2026 Haldor Lillenas Music · CCLI Song #12345');
  });

  it('follows a saved church arrangement and repeats sections', () => {
    const slides = createSlidesFromSong({ ...song, arrangement: ['c1', 'v1', 'c1', 'c1'] });
    assert.deepEqual(
      slides.map((slide) => slide.label),
      ['Chorus', 'Verse 1', 'Chorus', 'Chorus'],
    );
  });
});

describe('songItemToText', () => {
  it('lists each source component once in source order, regardless of arrangement repeats', () => {
    const slides = createSlidesFromSong({ ...song, arrangement: ['c1', 'v1', 'c1'] });
    const groups = song.sections.map(({ id, label }) => ({ id, label }));
    const text = songItemToText(slides, groups);

    assert.equal(text.match(/\[Verse 1\]/g)?.length, 1);
    assert.equal(text.match(/\[Chorus\]/g)?.length, 1);
    assert.ok(text.indexOf('[Verse 1]') < text.indexOf('[Chorus]'));
    assert.equal(text.match(/A robe of white, a crown of gold/g)?.length, 1);
  });

  it('keeps a labeled source component when its service slides are stale or missing', () => {
    const slides = createSlidesFromSong(song).map((slide) =>
      slide.sectionId === 'c1' ? { ...slide, sectionId: 'stale-section-id' } : slide,
    );
    const groups = [
      ...song.sections.map(({ id, label }) => ({ id, label })),
      { id: 'bridge', label: 'Bridge' },
    ];
    const text = songItemToText(slides, groups);

    assert.match(text, /\[Chorus\]\nA robe of white, a crown of gold/);
    assert.match(text, /\[Bridge\]/);
  });
});

describe('sanitizeSlides', () => {
  it('accepts valid slide data and assigns defaults for malformed fields', () => {
    const slides = sanitizeSlides([
      {
        label: 'Test',
        background: { type: 'media', mediaId: 'media-1', fit: 'contain', overlayOpacity: 4 },
        elements: [
          { type: 'text', x: 10, y: 20, width: 200, height: 100, text: 'Hello', fontSize: 99999 },
          { type: 'unknown' },
          null,
        ],
      },
    ]);

    assert.equal(slides.length, 1);
    assert.equal(slides[0]!.label, 'Test');
    assert.equal(slides[0]!.background.type, 'media');
    if (slides[0]!.background.type === 'media') {
      assert.equal(slides[0]!.background.overlayOpacity, 1);
    }
    assert.equal(slides[0]!.elements.length, 1);
    assert.equal(slides[0]!.elements[0]!.type, 'text');
  });

  it('returns an empty list for non-array input', () => {
    assert.deepEqual(sanitizeSlides({ nope: true }), []);
  });
});
