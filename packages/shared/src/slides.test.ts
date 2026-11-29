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

describe('content templates', () => {
  it('captures a slide style and applies it to other slides without changing their words', async () => {
    const { captureSlideStyle, applySlideStyle, sanitizeSlideStyle, mainTextElement } = await import('./themes.js');
    const [source, ...others] = createSlidesFromSong(song);
    const main = mainTextElement(source!)!;
    const styled = { ...source!, elements: source!.elements.map((element) => (element.id === main.id ? { ...main, fontSize: 64, color: '#ffcc00', x: 200, y: 600, align: 'left' as const } : element)) };
    const captured = captureSlideStyle(styled, { name: 'Lower lyrics', itemType: 'song' });
    assert.ok(captured);
    const style = sanitizeSlideStyle(captured, 'style-test');
    assert.equal(style.kind, 'template');
    assert.equal(style.itemType, 'song');
    assert.equal(style.background, null);
    for (const slide of others) {
      const next = applySlideStyle(slide, style);
      assert.equal(slideText(next), slideText(slide));
      assert.equal(next.elements.length, slide.elements.length);
      const nextMain = mainTextElement(next)!;
      assert.equal(nextMain.fontSize, 64);
      assert.equal(nextMain.color, '#ffcc00');
      assert.equal(nextMain.x, 200);
      assert.equal(nextMain.align, 'left');
      assert.deepEqual(next.background, slide.background);
    }
  });

  it('keeps the background only when asked', async () => {
    const { captureSlideStyle } = await import('./themes.js');
    const [slide] = createSlidesFromSong(song);
    assert.equal(captureSlideStyle(slide!, { name: 'With bg', includeBackground: true })?.kind, 'theme');
    assert.equal(captureSlideStyle({ ...slide!, elements: [] }, { name: 'Empty' }), null);
  });
});

describe('built-in backgrounds', () => {
  it('ships every file in the manifest', async () => {
    const { existsSync, statSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { BUILT_IN_BACKGROUNDS, builtInBackgroundUrl, isBuiltInBackgroundId } = await import('./backgrounds.js');
    const root = fileURLToPath(new URL('../../../apps/web/public/backgrounds/', import.meta.url));
    assert.equal(new Set(BUILT_IN_BACKGROUNDS.map((background) => background.id)).size, BUILT_IN_BACKGROUNDS.length);
    for (const background of BUILT_IN_BACKGROUNDS) {
      assert.ok(isBuiltInBackgroundId(background.id));
      assert.ok(existsSync(root + background.file), background.file);
      assert.equal(statSync(root + background.file).size, background.size, background.file);
      assert.ok(existsSync(root + background.poster), background.poster);
      // The Android TV copies are made at build time (scripts/make-tv-backgrounds.mjs), so a fresh checkout has none yet.
      if (background.tvFile && existsSync(root + 'tv')) assert.ok(existsSync(root + background.tvFile), background.tvFile);
      assert.equal(builtInBackgroundUrl(background.id), `/backgrounds/${background.file}`);
    }
    assert.equal(builtInBackgroundUrl('not-built-in'), undefined);
  });
});

describe('section labels', () => {
  it('pins the label to a corner without touching other text', async () => {
    const { positionSectionLabel, isSectionLabelElement } = await import('./sectionLabels.js');
    const [slide] = createSlidesFromSong(song);
    const pinned = { ...slide!, labelPosition: 'bottom-right' as const };
    const placed = positionSectionLabel(pinned);
    const label = placed.find((element) => isSectionLabelElement(pinned, element))!;
    assert.equal(label.type, 'text');
    assert.ok(label.x + label.width <= 1920 - 100 && label.x > 400);
    assert.ok(label.y > 800);
    assert.equal((label as { align: string }).align, 'right');
    const others = placed.filter((element) => !isSectionLabelElement(pinned, element));
    assert.deepEqual(others, slide!.elements.filter((element) => !isSectionLabelElement(slide!, element)));
    assert.equal(positionSectionLabel(slide!), slide!.elements);
    assert.equal(sanitizeSlides([pinned])[0]!.labelPosition, 'bottom-right');
    assert.equal(sanitizeSlides([{ ...pinned, labelPosition: 'middle' }])[0]!.labelPosition, undefined);
  });

  it('colors sections by kind, with church overrides', async () => {
    const { sectionKindFor, sectionColor, setSectionColors, defaultSectionColor } = await import('./sectionLabels.js');
    assert.equal(sectionKindFor('Pre-Chorus 2').id, 'pre-chorus');
    assert.equal(sectionKindFor('Chorus (cont.)').id, 'chorus');
    assert.equal(sectionKindFor('Verse 3').id, 'verse');
    assert.equal(sectionKindFor('Interlude').id, 'instrumental');
    assert.equal(sectionKindFor('Something else').id, 'other');
    assert.equal(sectionColor('Verse 1'), defaultSectionColor('verse'));
    setSectionColors({ verse: '#123456', bogus: '#ffffff', chorus: 'red' });
    assert.equal(sectionColor('Verse 2'), '#123456');
    assert.equal(sectionColor('Chorus'), defaultSectionColor('chorus'));
    setSectionColors({});
  });
});

describe('built-in theme edits', () => {
  it('applies saved edits, hides deleted ones and restores', async () => {
    const { builtInStyles, setBuiltInStyleState, findSlideStyle, defaultBuiltInStyles } = await import('./themes.js');
    const midnight = defaultBuiltInStyles().find((style) => style.id === 'midnight')!;
    setBuiltInStyleState({
      overrides: { midnight: { ...midnight, background: { type: 'media', mediaId: 'builtin-colorful-silk', fit: 'cover', overlayColor: '#000000', overlayOpacity: 0.2 } as never, labelPosition: 'top-right' } },
      deleted: ['forest', 'not-a-theme'],
    });
    const list = builtInStyles();
    assert.ok(!list.some((style) => style.id === 'forest'));
    const edited = findSlideStyle('midnight')!;
    assert.equal(edited.customized, true);
    assert.equal(edited.background?.type, 'media');
    assert.equal(edited.labelPosition, 'top-right');
    setBuiltInStyleState({ overrides: {}, deleted: [] });
    assert.equal(builtInStyles().length, defaultBuiltInStyles().length);
    assert.equal(findSlideStyle('midnight')!.customized, undefined);
  });
});

describe('Lyric Flow layout', () => {
  it('stacks current and upcoming without overlap and moves blocks through slots', async () => {
    const { lyricFlowLayout, DEFAULT_LYRIC_FLOW, sanitizeLyricFlow, mergeLyricFlow } = await import('./lyricFlow.js');
    const heights = [180, 360, 90, 270, 180];
    const settings = DEFAULT_LYRIC_FLOW;
    const scale = settings.upcomingScale;
    for (let current = 0; current < heights.length; current += 1) {
      const layout = lyricFlowLayout(heights, current, settings);
      const now = layout.get(current)!;
      assert.equal(now.slot, 0);
      assert.equal(now.scale, 1);
      assert.equal(now.opacity, 1);
      const next = layout.get(current + 1);
      if (next) {
        assert.equal(next.slot, 1);
        assert.ok(Math.abs(next.scale - 0.75) < 0.001);
        assert.equal(next.opacity, 0.45);
        // No overlap: the preview starts below the current block plus the gap.
        assert.ok(next.y >= now.y + heights[current]! + settings.gap - 0.001);
        const following = layout.get(current + 2);
        if (following) assert.ok(following.y >= next.y + heights[current + 1]! * scale && following.opacity === 0);
      }
      const previous = layout.get(current - 1);
      if (previous) assert.ok(previous.slot === -1 && previous.opacity === 0 && previous.y + heights[current - 1]! < now.y);
      // The visible pair is centered in the lyric area.
      const bottom = next ? next.y + heights[current + 1]! * scale : now.y + heights[current]!;
      assert.ok(Math.abs((now.y - 90) - (990 - bottom)) < 1);
    }
    // Advancing: the upcoming block becomes the current one (same key, new slot) and grows.
    const before = lyricFlowLayout(heights, 1, settings).get(2)!;
    const after = lyricFlowLayout(heights, 2, settings).get(2)!;
    assert.ok(before.slot === 1 && after.slot === 0 && after.y < before.y && after.scale > before.scale);
    // Going back mirrors it: the current block returns to the preview slot.
    assert.equal(lyricFlowLayout(heights, 1, settings).get(2)!.slot, 1);
    // Settings are clamped and merged.
    assert.equal(sanitizeLyricFlow({ upcomingScale: 5 }).upcomingScale, 1);
    // Settings saved by older versions (sizes and colors) still load: sizes become the scale.
    assert.ok(Math.abs(sanitizeLyricFlow({ currentSize: 80, upcomingSize: 40, currentColor: '#ff0000' }).upcomingScale - 0.5) < 0.001);
    assert.ok(Math.abs(mergeLyricFlow({ currentSize: 100, upcomingSize: 60 } as never).upcomingScale - 0.6) < 0.001);
    assert.equal('currentColor' in sanitizeLyricFlow({ currentColor: '#ff0000' }), false);
    // Two upcoming lines: both visible below the current one, without overlap.
    const two = lyricFlowLayout(heights, 0, { ...settings, upcomingLines: 2 });
    assert.ok(two.get(1)!.opacity > 0 && two.get(2)!.opacity > 0 && two.get(2)!.y >= two.get(1)!.y + heights[1]! * scale);
    assert.equal(lyricFlowLayout(heights, 0, { ...settings, upcomingLines: 0 }).get(1)!.opacity, 0);
    assert.equal(sanitizeLyricFlow({ easing: 'bounce' }).easing, 'ease-in-out');
    assert.equal(mergeLyricFlow({ duration: 800 }, { upcomingOpacity: 0.3 }).duration, 800);
    assert.equal(mergeLyricFlow({ duration: 800 }, { upcomingOpacity: 0.3 }).upcomingOpacity, 0.3);
  });

  it('travels with themes onto slides and survives saving', async () => {
    const { applySlideStyle, sanitizeSlideStyle } = await import('./themes.js');
    const style = sanitizeSlideStyle({ name: 'Flow', kind: 'theme', lyricFlow: { enabled: true, upcomingOpacity: 0.3 } }, 'flow');
    const [slide] = createSlidesFromSong(song);
    const flowed = applySlideStyle(slide!, style);
    assert.equal(flowed.lyricFlow?.upcomingOpacity, 0.3);
    assert.equal(sanitizeSlides([flowed])[0]!.lyricFlow?.upcomingOpacity, 0.3);
    const off = applySlideStyle(flowed, sanitizeSlideStyle({ name: 'Plain', kind: 'theme' }, 'plain'));
    assert.equal(off.lyricFlow, undefined);
  });
});

describe('Lyric Flow text', () => {
  it('shows lyrics only, never the section label', async () => {
    const { lyricFlowText } = await import('./lyricFlow.js');
    const slides = createSlidesFromSong(song);
    for (const slide of slides) {
      const text = lyricFlowText(slide);
      assert.ok(!/verse 1|chorus/i.test(text.split('\n').filter((line) => line.trim().toUpperCase() === line.trim() && line.trim().length < 20).join(' ')), text);
      assert.ok(!text.toUpperCase().startsWith(slide.label.toUpperCase()), text);
    }
    assert.equal(lyricFlowText(slides[0]!), 'For Jesus is my Savior\nHe paid my debt on Calvary’s mountain');
    // Also when the label is pinned to a corner or the slide's label text was edited.
    const pinned = { ...slides[0]!, labelPosition: 'bottom-right' as const, label: 'Verse One' };
    assert.equal(lyricFlowText(pinned), 'For Jesus is my Savior\nHe paid my debt on Calvary’s mountain');
  });
});

describe('No label', () => {
  it('hides the section label without deleting it', async () => {
    const { positionSectionLabel, isSectionLabelElement } = await import('./sectionLabels.js');
    const [slide] = createSlidesFromSong(song);
    const hidden = { ...slide!, labelPosition: 'hidden' as const };
    assert.ok(!positionSectionLabel(hidden).some((element) => isSectionLabelElement(hidden, element)));
    assert.ok(hidden.elements.some((element) => isSectionLabelElement(hidden, element)));
    assert.equal(sanitizeSlides([hidden])[0]!.labelPosition, 'hidden');
  });
});

describe('service sections', () => {
  it('derives settings for older services and sanitizes saved ones', async () => {
    const { serviceSectionsFor, sanitizeServiceSections, countdownStart } = await import('./serviceSections.js');
    const legacy = serviceSectionsFor({ spotifyPlaylistId: 'abc', spotifyPlaylistName: 'Lobby' }, [{ section: 'pre' }, { section: 'service' }]);
    assert.equal(legacy.pre.enabled, true);
    assert.equal(legacy.post.enabled, false);
    assert.equal(legacy.countdown.enabled, false);
    assert.equal(legacy.pre.spotify?.playlistId, 'abc');
    const saved = sanitizeServiceSections({ pre: { enabled: false, advanceSeconds: 1 }, countdown: { enabled: true, mediaId: 'builtin-colorful-silk', seconds: 300 }, post: { sameAsPre: true, spotify: { playlistId: 'p', volume: 500 } } });
    assert.equal(saved.pre.enabled, false);
    assert.equal(saved.pre.advanceSeconds, 2);
    assert.equal(saved.post.spotify?.volume, 100);
    assert.equal(saved.post.sameAsPre, true);
    assert.equal(serviceSectionsFor({ meta: { sections: saved } }).countdown.mediaId, 'builtin-colorful-silk');
    const start = countdownStart('2026-11-29', '10:30', 300)!;
    assert.equal(start.getHours(), 10);
    assert.equal(start.getMinutes(), 25);
  });
});

describe('Lyric Flow follows the slide alignment', () => {
  it('defaults to Follow slide and anchors the pair like the text box', async () => {
    const { lyricFlowLayout, DEFAULT_LYRIC_FLOW, LYRIC_FLOW_AREA, resolveLyricFlowAlign, slideTextAlign } = await import('./lyricFlow.js');
    const { createSlide, createTextElement } = await import('./defaults.js');
    assert.equal(DEFAULT_LYRIC_FLOW.verticalAlign, 'follow');
    const slide = (verticalAlign: 'top' | 'middle' | 'bottom') =>
      createSlide('midnight', { elements: [createTextElement({ text: 'Lyric', verticalAlign, width: 1600, height: 600 })] });
    const heights = [200, 200, 200];
    const topOf = (align: 'top' | 'middle' | 'bottom') =>
      lyricFlowLayout(heights, 0, resolveLyricFlowAlign(DEFAULT_LYRIC_FLOW, slideTextAlign(slide(align)))).get(0)!.y;
    assert.equal(topOf('top'), LYRIC_FLOW_AREA.y);
    assert.ok(topOf('middle') > topOf('top'));
    assert.ok(topOf('bottom') > topOf('middle'));
    // An explicit setting still wins over the slide.
    const forced = resolveLyricFlowAlign({ ...DEFAULT_LYRIC_FLOW, verticalAlign: 'top' }, 'bottom');
    assert.equal(forced.verticalAlign, 'top');
    // No text box: middle.
    assert.equal(resolveLyricFlowAlign(DEFAULT_LYRIC_FLOW, null).verticalAlign, 'middle');
  });
});
