import { createSlide, createTextElement, getTheme, getThemes } from './defaults.js';
import type { Media, ServiceItem, Slide, Song } from './types.js';
import { arrangeSongSlides } from './arrangement.js';

function wrapLine(line: string, maxChars: number): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [''];
  if (trimmed.length <= maxChars) return [trimmed];

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function paginateText(text: string, maxLines = 4, maxChars = 64): string[][] {
  const rawLines = text.replace(/\r/g, '').split('\n');
  const wrapped: string[] = [];
  for (const line of rawLines) {
    wrapped.push(...wrapLine(line, maxChars));
  }

  const pages: string[][] = [];
  let current: string[] = [];
  for (const line of wrapped) {
    current.push(line);
    if (current.length >= maxLines) {
      pages.push(current);
      current = [];
    }
  }
  if (current.length > 0) pages.push(current);
  if (pages.length === 0) pages.push(['']);

  return pages.map((page) => {
    while (page.length > 1 && page[page.length - 1] === '') page.pop();
    return page;
  });
}

/**
 * Lyrics pagination: a blank line inside a section starts a new slide; each
 * paragraph is further split if it runs past maxLines.
 */
export function paginateLyrics(text: string, maxLines = 4, maxChars = 64): string[][] {
  const paragraphs = text.replace(/\r/g, '').split(/\n\s*\n/).map((part) => part.replace(/^\n+|\n+$/g, '')).filter((part) => part.trim());
  if (paragraphs.length === 0) return [['']];
  return paragraphs.flatMap((paragraph) => paginateText(paragraph, maxLines, maxChars));
}

function sectionLabelElement(label: string, accent: string, fontFamily: string) {
  return createTextElement({
    x: 130,
    y: 82,
    width: 1200,
    height: 48,
    text: label.toUpperCase(),
    fontFamily,
    fontSize: 24,
    fontWeight: 600,
    letterSpacing: 3,
    color: accent,
    align: 'left',
    verticalAlign: 'middle',
    lineHeight: 1,
    shadow: { x: 0, y: 0, blur: 0, color: 'transparent' },
    opacity: 0.9,
    autoFit: false,
  });
}

export function songCopyrightFooter(song: Song): string {
  const parts: string[] = [];
  if (song.copyright.trim()) parts.push(song.copyright.trim());
  if (song.ccli.trim()) parts.push(`CCLI Song #${song.ccli.trim()}`);
  return parts.join(' · ');
}

export interface SlideGenerationOptions {
  maxLines?: number;
  maxChars?: number;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  align?: 'left' | 'center' | 'right';
  fontSize?: number;
}

export function createSlidesFromSong(song: Song, themeId = 'midnight', options: SlideGenerationOptions = {}): Slide[] {
  const theme = getTheme(themeId);
  const slides: Slide[] = [];
  const footer = songCopyrightFooter(song);
  const naturalSections =
    song.sections.length > 0 ? song.sections : [{ id: 'all', label: 'Lyrics', text: song.title, chords: '' }];
  const byId = new Map(naturalSections.map((section) => [section.id, section]));
  const arranged = (song.arrangement ?? [])
    .map((sectionId) => byId.get(sectionId))
    .filter((section): section is (typeof naturalSections)[number] => Boolean(section));
  // Build each section's slides once; the arrangement then repeats them as copies.
  const sections = naturalSections;

  const maxLines = Math.min(8, Math.max(1, Math.round(options.maxLines ?? 4)));
  const maxChars = Math.min(100, Math.max(30, Math.round(options.maxChars ?? 62)));
  const verticalAlign = options.verticalAlign ?? 'middle';
  const align = options.align ?? 'center';
  for (const section of sections) {
    const pages = paginateLyrics(section.text, maxLines, maxChars);
    pages.forEach((page, pageIndex) => {
      const label = pageIndex === 0 ? section.label : `${section.label} (cont.)`;
      const labelElement = section.label ? sectionLabelElement(label, theme.accent, theme.fontFamily) : null;
      const text = page.join('\n');
      const lyrics = createTextElement({
        x: 140,
        y: verticalAlign === 'top' ? 125 : 170,
        width: 1640,
        height: verticalAlign === 'top' ? 855 : 760,
        text,
        fontFamily: theme.fontFamily,
        fontSize: Math.min(160, Math.max(30, options.fontSize ?? 82)),
        fontWeight: 700,
        color: theme.textColor,
        align,
        verticalAlign,
        lineHeight: 1.14,
        outlineWidth: 0,
        shadow: { x: 0, y: 4, blur: 16, color: theme.id === 'clean' ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.45)' },
      });
      slides.push(
        createSlide(themeId, {
          label,
          elements: labelElement ? [labelElement, lyrics] : [lyrics],
          footer,
          chords: section.chords ?? '',
          // Lyrics carry over the previous background unless one is chosen.
          inheritBackground: true,
          sectionId: section.id,
        }),
      );
    });
  }

  return arranged.length > 0
    ? arrangeSongSlides(slides, arranged.map((section) => section.id), naturalSections.map((section) => ({ id: section.id, label: section.label })))
    : slides;
}

export function createSlidesFromScripture(
  reference: string,
  text: string,
  themeId = 'midnight',
  options: SlideGenerationOptions = {},
): Slide[] {
  const theme = getTheme(themeId);
  const maxLines = Math.min(8, Math.max(1, Math.round(options.maxLines ?? 5)));
  const maxChars = Math.min(110, Math.max(30, Math.round(options.maxChars ?? 78)));
  const verticalAlign = options.verticalAlign ?? 'middle';
  const align = options.align ?? 'center';
  const pages = paginateText(text, maxLines, maxChars);
  return pages.map((page, index) =>
    createSlide(themeId, {
      label: index === 0 ? reference : `${reference} (cont.)`,
      inheritBackground: true,
      elements: [
        sectionLabelElement(reference, theme.accent, theme.fontFamily),
        createTextElement({
          x: 150,
          y: verticalAlign === 'top' ? 140 : 170,
          width: 1620,
          height: verticalAlign === 'top' ? 840 : 770,
          text: page.join('\n'),
          fontFamily: theme.fontFamily,
          fontSize: Math.min(150, Math.max(30, options.fontSize ?? 72)),
          fontWeight: 500,
          color: theme.textColor,
          align,
          verticalAlign,
          lineHeight: 1.22,
          shadow: { x: 0, y: 4, blur: 16, color: theme.id === 'clean' ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.45)' },
        }),
      ],
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Background carry-over (ProPresenter style)

/** A background assigned to a whole song or passage, stored in item.meta.background. */
export function itemBackground(meta: Record<string, unknown> | undefined): Slide['background'] | null {
  const value = meta?.background as Record<string, unknown> | undefined;
  if (!value || typeof value !== 'object') return null;
  if (value.type === 'media' && typeof value.mediaId === 'string' && value.mediaId) {
    return {
      type: 'media',
      mediaId: value.mediaId,
      fit: value.fit === 'contain' ? 'contain' : 'cover',
      overlayColor: typeof value.overlayColor === 'string' ? value.overlayColor : '#000000',
      overlayOpacity: typeof value.overlayOpacity === 'number' ? Math.min(1, Math.max(0, value.overlayOpacity)) : 0,
      keyColor: typeof value.keyColor === 'string' ? value.keyColor : 'transparent',
      keyTolerance: typeof value.keyTolerance === 'number' ? value.keyTolerance : 0,
    } as Slide['background'];
  }
  if (value.type === 'gradient') {
    return {
      type: 'gradient',
      angle: typeof value.angle === 'number' ? value.angle : 135,
      start: typeof value.start === 'string' ? value.start : '#0b1020',
      end: typeof value.end === 'string' ? value.end : '#1e293b',
    } as Slide['background'];
  }
  if (value.type === 'color' && typeof value.color === 'string') return { type: 'color', color: value.color };
  return null;
}

/**
 * Resolves the background every slide actually shows, in service order:
 * a slide's own background wins; a slide without one uses its item's assigned
 * background; otherwise it carries over the last background shown before it.
 * Returns the items with each slide's background filled in.
 */
/** The plain colors a new slide gets from the built-in themes (i.e. nobody chose them). */
const DEFAULT_THEME_BACKGROUNDS = new Set(getThemes().map((theme) => theme.background.toLowerCase()));

/**
 * Whether a slide carries over the current background cue instead of showing its own.
 * Explicit flags win. Older slides without a flag carry over when their background is
 * still the untouched theme default, so a background set on one slide acts as a cue
 * that stays until a later slide sets a different one.
 */
export function slideInheritsBackground(slide: Slide): boolean {
  if (slide.inheritBackground !== undefined) return slide.inheritBackground;
  return slide.background.type === 'color' && DEFAULT_THEME_BACKGROUNDS.has(slide.background.color.toLowerCase());
}

export function resolveSlideBackgrounds<T extends { slides: Slide[]; meta?: Record<string, unknown> }>(items: T[]): T[] {
  let previous: Slide['background'] | null = null;
  return items.map((item) => {
    const assigned = itemBackground(item.meta);
    const slides = item.slides.map((slide) => {
      const source = slideInheritsBackground(slide) ? (assigned ?? previous) : null;
      const background = source ?? slide.background;
      previous = background;
      if (background === slide.background && Boolean(slide.inheritBackground) === Boolean(source)) return slide;
      // Mark carried-over slides so previews can show the background is inherited.
      return { ...slide, background, inheritBackground: Boolean(source) };
    });
    return { ...item, slides };
  });
}

type TextSlideElement = Extract<Slide['elements'][number], { type: 'text' }>;

/** The passage text box of a scripture slide: the largest text element that isn't the reference header. */
export function scriptureTextElement(slide: Slide): TextSlideElement | null {
  const label = slide.label.replace(/\s*\(cont\.\)\s*$/i, '').trim().toLowerCase();
  const candidates = slide.elements.filter(
    (element): element is TextSlideElement =>
      element.type === 'text' && element.text.trim().toLowerCase() !== label,
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((best, element) => (element.width * element.height > best.width * best.height ? element : best));
}

export interface ScriptureReflowOptions {
  /** Lines of passage text on each slide. */
  linesPerSlide: number;
  /** Font size in design pixels; defaults to the slide's own size. */
  fontSize?: number;
  /** Output text-size percentage (e.g. the presenter's Text size %). */
  fontScale?: number;
  /** The original passage text; otherwise it is rebuilt from the slides. */
  text?: string;
  /** Measures a line's width in design pixels. Defaults to canvas measurement in browsers. */
  measure?: (text: string, fontSize: number, element: TextSlideElement) => number;
}

let measureCanvas: { getContext(kind: '2d'): { font: string; measureText(text: string): { width: number } } | null } | null = null;

function defaultMeasure(text: string, fontSize: number, element: TextSlideElement): number {
  const doc = (globalThis as { document?: { createElement(tag: string): unknown } }).document;
  if (doc) {
    measureCanvas ??= doc.createElement('canvas') as typeof measureCanvas;
    const context = measureCanvas?.getContext('2d');
    if (context) {
      context.font = `${element.italic ? 'italic ' : ''}${element.fontWeight} ${fontSize}px ${element.fontFamily || 'sans-serif'}`;
      return context.measureText(text).width + Math.max(0, element.letterSpacing ?? 0) * text.length;
    }
  }
  // Without a canvas (on the server), estimate an average glyph width.
  return text.length * fontSize * 0.52;
}

/**
 * Splits a scripture passage into slides of exactly `linesPerSlide` lines,
 * wrapping at the text box width for the current font size. Changing the font
 * size (or the presenter's text size) reflows the passage again.
 */
export function reflowScriptureSlides(slides: Slide[], options: ScriptureReflowOptions): Slide[] {
  const template = slides[0];
  if (!template) return slides;
  const element = scriptureTextElement(template);
  if (!element) return slides;
  const linesPerSlide = Math.max(1, Math.min(12, Math.round(options.linesPerSlide)));
  const designSize = options.fontSize ?? element.fontSize;
  const renderSize = designSize * ((options.fontScale ?? 100) / 100);
  const measure = options.measure ?? defaultMeasure;
  const maxWidth = Math.max(40, element.width - 2 * (element.padding ?? 0)) * 0.97;
  const passage =
    options.text?.trim() ||
    slides
      .map((slide) => scriptureTextElement(slide)?.text ?? '')
      .join(' ');
  const paragraphs = passage.replace(/\r/g, '').split(/\n{2,}/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    let current = '';
    for (const word of paragraph.split(' ')) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && measure(candidate, renderSize, element) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  if (lines.length === 0) return slides;

  const reference = template.label.replace(/\s*\(cont\.\)\s*$/i, '').trim() || 'Scripture';
  const pages: string[][] = [];
  for (let index = 0; index < lines.length; index += linesPerSlide) pages.push(lines.slice(index, index + linesPerSlide));
  return pages.map((page, index) => ({
    ...template,
    id: `${template.id.replace(/-r\d+$/, '')}-r${index}`,
    label: index === 0 ? reference : `${reference} (cont.)`,
    elements: template.elements.map((entry) =>
      entry.id === element.id ? ({ ...entry, text: page.join('\n'), fontSize: designSize, autoFit: false } as TextSlideElement) : entry,
    ),
  }));
}

export function createSlidesFromMedia(media: Media, themeId = 'midnight'): Slide[] {
  const theme = getTheme(themeId);
  return [
    createSlide(themeId, {
      label: media.originalName,
      background: {
        type: 'media',
        mediaId: media.id,
        fit: 'cover',
        overlayColor: '#000000',
        overlayOpacity: media.kind === 'video' ? 0.15 : 0,
      },
      elements: [],
    }),
  ];
}

export type TemplateVariables = Record<string, string | number | undefined>;

export function resolveTemplateVariables(text: string, variables: TemplateVariables = {}): string {
  return text.replace(/\{\{\s*([a-z0-9_-]+)\s*\}\}/gi, (match, key: string) => {
    const value = variables[key.toLowerCase()];
    return value === undefined || value === null ? match : String(value);
  });
}

export function slideText(slide: Slide): string {
  const label = slide.label.trim().toLowerCase();
  return slide.elements
    .filter((element): element is Extract<(typeof slide.elements)[number], { type: 'text' }> => element.type === 'text')
    .slice()
    .sort((a, b) => (a.y === b.y ? a.x - b.x : a.y - b.y))
    .map((element) => element.text)
    .filter((text) => !label || text.trim().toLowerCase() !== label)
    .join('\n')
    .trim();
}

export function collectMediaIds(slide: Slide): string[] {
  const ids: string[] = [];
  if (slide.background.type === 'media') ids.push(slide.background.mediaId);
  for (const element of slide.elements) {
    if (element.type === 'image' && element.mediaId) ids.push(element.mediaId);
  }
  return ids;
}

export function collectServiceMediaIds(items: ServiceItem[]): string[] {
  const ids = new Set<string>();
  for (const item of items) {
    // A background assigned to the whole item must be downloaded too.
    const assigned = itemBackground(item.meta);
    if (assigned?.type === 'media') ids.add(assigned.mediaId);
    for (const slide of item.slides) {
      for (const id of collectMediaIds(slide)) ids.add(id);
    }
  }
  return [...ids];
}

export function slideLabel(slide: Slide, fallback: string): string {
  return slide.label.trim() || fallback;
}
