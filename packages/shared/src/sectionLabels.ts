import type { Slide, SlideElement, TextElement } from './types.js';

/* ------------------------------------------------------------------------------------------
 * Section label placement: the small "VERSE 1" / scripture reference text on a slide.
 * A slide (or the theme applied to it) can pin the label to a corner; every renderer
 * (editor canvas, presenter output, stage, thumbnails) places it the same way.
 * ---------------------------------------------------------------------------------------- */

export type LabelCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export const LABEL_CORNERS: Array<{ id: LabelCorner; name: string }> = [
  { id: 'top-left', name: 'Top left' },
  { id: 'top-right', name: 'Top right' },
  { id: 'bottom-left', name: 'Bottom left' },
  { id: 'bottom-right', name: 'Bottom right' },
];

export function isLabelCorner(value: unknown): value is LabelCorner {
  return value === 'top-left' || value === 'top-right' || value === 'bottom-left' || value === 'bottom-right';
}

/** Where a slide's label goes: a corner, or 'hidden' (not shown; the label text is kept). */
export type LabelPlacement = LabelCorner | 'hidden';

export function isLabelPlacement(value: unknown): value is LabelPlacement {
  return value === 'hidden' || isLabelCorner(value);
}

/** The section label text element: its text is the slide's label (without "(cont.)"). */
export function isSectionLabelElement(slide: Pick<Slide, 'label'>, element: SlideElement): element is TextElement {
  if (element.type !== 'text') return false;
  const label = slide.label.replace(/\s*\(cont\.\)\s*$/i, '').trim().toLowerCase();
  const text = element.text.replace(/\s*\(cont\.\)\s*$/i, '').trim().toLowerCase();
  return Boolean(label) && text === label;
}

const MARGIN_X = 130;
const MARGIN_TOP = 82;
const MARGIN_BOTTOM = 96;

/** Where a label sits in a corner of the 1920×1080 slide (keeping its own width and height). */
export function labelCornerPlacement(corner: LabelCorner, size: { width: number; height: number }) {
  const width = Math.min(size.width, 1920 - MARGIN_X * 2);
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  return {
    x: right ? 1920 - MARGIN_X - width : MARGIN_X,
    y: bottom ? 1080 - MARGIN_BOTTOM - size.height : MARGIN_TOP,
    width,
    align: (right ? 'right' : 'left') as TextElement['align'],
  };
}

/** The slide's elements with the section label moved to the slide's chosen corner (if any), or left out when hidden. */
export function positionSectionLabel(slide: Slide): SlideElement[] {
  const corner = slide.labelPosition;
  if (!corner) return slide.elements;
  if (corner === 'hidden') return slide.elements.filter((element) => !isSectionLabelElement(slide, element));
  return slide.elements.map((element) =>
    isSectionLabelElement(slide, element) ? { ...element, ...labelCornerPlacement(corner, element) } : element,
  );
}

/* ------------------------------------------------------------------------------------------
 * Section colors: each kind of song section (verse, chorus, bridge…) has a color used on
 * labels and chips everywhere. Pastel defaults; an organization can override them
 * (Settings key `sectionColors`, kind id → #hex).
 * ---------------------------------------------------------------------------------------- */

export interface SectionKind {
  id: string;
  name: string;
  pattern: RegExp;
  color: string;
}

export const SECTION_KINDS: SectionKind[] = [
  { id: 'pre-chorus', name: 'Pre-chorus', pattern: /^pre[\s-]?chorus/i, color: '#ffd8a8' },
  { id: 'chorus', name: 'Chorus', pattern: /^(chorus|refrain)/i, color: '#ffb3c1' },
  { id: 'verse', name: 'Verse', pattern: /^verse/i, color: '#a5d8ff' },
  { id: 'bridge', name: 'Bridge', pattern: /^bridge/i, color: '#d0bfff' },
  { id: 'tag', name: 'Tag', pattern: /^(tag|vamp)/i, color: '#b2f2bb' },
  { id: 'intro', name: 'Intro', pattern: /^intro/i, color: '#99e9f2' },
  { id: 'outro', name: 'Outro', pattern: /^outro/i, color: '#c5cae9' },
  { id: 'ending', name: 'Ending', pattern: /^(ending|end)\b/i, color: '#e9d8c4' },
  { id: 'instrumental', name: 'Instrumental', pattern: /^(instrumental|interlude|turnaround|solo)/i, color: '#ffec99' },
  { id: 'blank', name: 'Blank', pattern: /^blank/i, color: '#ced4da' },
  { id: 'other', name: 'Other', pattern: /^$/, color: '#fcc2d7' },
];

const KIND_COLORS = new Map(SECTION_KINDS.map((kind) => [kind.id, kind.color]));
let sectionColorOverrides: Record<string, string> = {};

const HEX = /^#[0-9a-f]{6}$/i;

export function sanitizeSectionColors(value: unknown): Record<string, string> {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const output: Record<string, string> = {};
  for (const kind of SECTION_KINDS) {
    const color = raw[kind.id];
    if (typeof color === 'string' && HEX.test(color.trim())) output[kind.id] = color.trim().toLowerCase();
  }
  return output;
}

/** Registers the organization's section colors (from Settings). */
export function setSectionColors(colors: Record<string, string> | null | undefined): void {
  sectionColorOverrides = sanitizeSectionColors(colors);
}

export function getSectionColors(): Record<string, string> {
  return { ...sectionColorOverrides };
}

/** The kind of a section label: "Verse 2" → verse, "Pre-Chorus" → pre-chorus, unknown → other. */
export function sectionKindFor(label: string): SectionKind {
  const clean = label.replace(/\s*\(cont\.\)\s*$/i, '').trim();
  return SECTION_KINDS.find((kind) => kind.id !== 'other' && kind.pattern.test(clean)) ?? SECTION_KINDS[SECTION_KINDS.length - 1]!;
}

export function defaultSectionColor(kindId: string): string {
  return KIND_COLORS.get(kindId) ?? KIND_COLORS.get('other')!;
}

/** The color for a section label (the organization's choice, else the pastel default). */
export function sectionColor(label: string): string {
  const kind = sectionKindFor(label);
  return sectionColorOverrides[kind.id] ?? kind.color;
}
