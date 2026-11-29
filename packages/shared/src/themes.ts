import { THEMES, getThemes, setCustomThemeRegistry } from './defaults.js';
import type { ServiceItemType, Slide, SlideBackground, TextElement, TextShadow } from './types.js';
import { isLabelPlacement, isSectionLabelElement, type LabelPlacement } from './sectionLabels.js';
import { sanitizeLyricFlow, type LyricFlowSettings } from './lyricFlow.js';

/** Item types a content template can be made for (notes have no slides). */
export const CONTENT_TEMPLATE_TYPES: Array<Exclude<ServiceItemType, 'note'>> = ['song', 'scripture', 'slides', 'media'];

/** The default content template for each item type, by style id (kept in settings). */
export type DefaultContentTemplates = Partial<Record<Exclude<ServiceItemType, 'note'>, string>>;

export function sanitizeDefaultContentTemplates(value: unknown): DefaultContentTemplates {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const output: DefaultContentTemplates = {};
  for (const type of CONTENT_TEMPLATE_TYPES) {
    const id = raw[type];
    if (typeof id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(id)) output[type] = id;
  }
  return output;
}

/** A service's own template choice per item type (services.meta.contentTemplates); overrides the defaults. */
export function serviceContentTemplates(meta: Record<string, unknown> | null | undefined): DefaultContentTemplates {
  return sanitizeDefaultContentTemplates(meta && typeof meta === 'object' ? meta.contentTemplates : undefined);
}

/**
 * The content template id for a new (or re-styled) item: the service's own choice for that type,
 * otherwise the default from Settings. Templates are never stored on items.
 */
export function resolveContentTemplateId(
  type: ServiceItemType,
  serviceMeta: Record<string, unknown> | null | undefined,
  defaults: DefaultContentTemplates,
): string | undefined {
  if (type === 'note') return undefined;
  return serviceContentTemplates(serviceMeta)[type] ?? defaults[type];
}

/**
 * Saved slide styles. A theme sets the background, transition, text placement
 * and text styling. A template is the same thing without a background, so it
 * restyles the text and layout over whatever background is already there.
 */
export type SlideStyleKind = 'theme' | 'template';

export interface SlideStyleText {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  uppercase: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  lineHeight: number;
  letterSpacing: number;
  outlineWidth: number;
  outlineColor: string;
  shadow: TextShadow;
}

export interface SlideStyle {
  id: string;
  name: string;
  kind: SlideStyleKind;
  /** Built-in styles can be duplicated but not deleted. */
  builtIn?: boolean;
  /** Templates have no background. */
  background: SlideBackground | null;
  transition: Slide['transition'];
  /** Transition length in ms (otherwise the presenter's default). */
  transitionDuration?: number;
  /** Accent color for section labels (Verse 1, the scripture reference…). */
  accent: string;
  /** Where the main text sits, in 1920×1080 design pixels. */
  box: { x: number; y: number; width: number; height: number };
  text: SlideStyleText;
  /** Show the small section label above lyrics/scripture. */
  showLabel: boolean;
  /** Corner the section label sits in (unset: where each slide already has it). */
  labelPosition?: LabelPlacement;
  /** Present this theme's lyrics with Lyric Flow (current + upcoming lyrics), with these settings. */
  lyricFlow?: LyricFlowSettings & { enabled: boolean };
  /** A built-in theme that has been edited (Settings keeps the changes; it can be restored). */
  customized?: boolean;
  /** Content templates: the item type this was made for (song, scripture…). */
  itemType?: Exclude<ServiceItemType, 'note'>;
  createdAt?: string;
  updatedAt?: string;
}

export const TEXT_PLACEMENTS: Array<{ id: string; name: string; box: SlideStyle['box']; verticalAlign: SlideStyleText['verticalAlign'] }> = [
  { id: 'full', name: 'Full screen', box: { x: 140, y: 170, width: 1640, height: 760 }, verticalAlign: 'middle' },
  { id: 'top', name: 'Top', box: { x: 140, y: 110, width: 1640, height: 420 }, verticalAlign: 'top' },
  { id: 'lower-third', name: 'Lower third', box: { x: 120, y: 720, width: 1680, height: 300 }, verticalAlign: 'bottom' },
  { id: 'left', name: 'Left half', box: { x: 120, y: 160, width: 900, height: 760 }, verticalAlign: 'middle' },
  { id: 'right', name: 'Right half', box: { x: 900, y: 160, width: 900, height: 760 }, verticalAlign: 'middle' },
];

const HEX_OR_RGBA = /^(#[0-9a-f]{3,8}|rgba?\([^)]{3,40}\)|transparent)$/i;

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX_OR_RGBA.test(value.trim()) ? value.trim() : fallback;
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function str(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' ? value.slice(0, max) : fallback;
}

export function defaultStyleText(overrides: Partial<SlideStyleText> = {}): SlideStyleText {
  return {
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    fontSize: 82,
    fontWeight: 700,
    italic: false,
    uppercase: false,
    color: '#ffffff',
    align: 'center',
    verticalAlign: 'middle',
    lineHeight: 1.14,
    letterSpacing: 0,
    outlineWidth: 0,
    outlineColor: '#000000',
    shadow: { x: 0, y: 4, blur: 16, color: 'rgba(0,0,0,0.45)' },
    ...overrides,
  };
}

/**
 * Edits to the built-in themes and the ones that were deleted (Settings key `builtInStyles`).
 * Built-ins stay registered for slide generation even when hidden from the list.
 */
export interface BuiltInStyleState {
  overrides: Record<string, SlideStyle>;
  deleted: string[];
}

let builtInState: BuiltInStyleState = { overrides: {}, deleted: [] };

export function sanitizeBuiltInStyleState(value: unknown): BuiltInStyleState {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const ids = new Set(THEMES.map((theme) => theme.id));
  const overrides: Record<string, SlideStyle> = {};
  const rawOverrides = (raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {}) as Record<string, unknown>;
  for (const [id, style] of Object.entries(rawOverrides)) {
    if (ids.has(id)) overrides[id] = { ...sanitizeSlideStyle({ ...(style as object), kind: 'theme' }, id), builtIn: true, customized: true };
  }
  const deleted = Array.isArray(raw.deleted) ? raw.deleted.filter((id): id is string => typeof id === 'string' && ids.has(id)) : [];
  return { overrides, deleted: [...new Set(deleted)] };
}

export function setBuiltInStyleState(state: BuiltInStyleState | null | undefined): void {
  builtInState = sanitizeBuiltInStyleState(state);
}

export function getBuiltInStyleState(): BuiltInStyleState {
  return builtInState;
}

/** The built-in themes as shipped (with any color/font tweaks from Settings), ignoring edits. */
export function defaultBuiltInStyles(): SlideStyle[] {
  return getThemes()
    .filter((theme) => THEMES.some((builtIn) => builtIn.id === theme.id))
    .map((theme) => ({
      id: theme.id,
      name: theme.name,
      kind: 'theme' as const,
      builtIn: true,
      background: { type: 'color' as const, color: theme.background },
      transition: 'fade' as const,
      accent: theme.accent,
      box: { ...TEXT_PLACEMENTS[0]!.box },
      showLabel: true,
      text: defaultStyleText({
        fontFamily: theme.fontFamily,
        color: theme.textColor,
        outlineColor: theme.outlineColor,
        shadow: { x: 0, y: 4, blur: 16, color: theme.id === 'clean' ? 'rgba(15,23,42,0.12)' : 'rgba(0,0,0,0.45)' },
      }),
    }));
}

/** The built-in themes as the organization has them: edited versions, deleted ones left out. */
export function builtInStyles(): SlideStyle[] {
  return defaultBuiltInStyles()
    .filter((style) => !builtInState.deleted.includes(style.id))
    .map((style) => builtInState.overrides[style.id] ?? style);
}

function sanitizeBackground(value: unknown): SlideBackground | null {
  const raw = (value && typeof value === 'object' ? value : null) as Record<string, unknown> | null;
  if (!raw) return null;
  if (raw.type === 'media' && typeof raw.mediaId === 'string' && raw.mediaId) {
    return {
      type: 'media',
      mediaId: raw.mediaId.slice(0, 64),
      fit: raw.fit === 'contain' ? 'contain' : 'cover',
      overlayColor: color(raw.overlayColor, '#000000'),
      overlayOpacity: num(raw.overlayOpacity, 0, 1, 0),
      keyColor: color(raw.keyColor, 'transparent'),
      keyTolerance: num(raw.keyTolerance, 0, 100, 0),
    } as SlideBackground;
  }
  if (raw.type === 'gradient') {
    return {
      type: 'gradient',
      angle: num(raw.angle, 0, 360, 135),
      start: color(raw.start, '#0b1020'),
      end: color(raw.end, '#1e293b'),
    } as SlideBackground;
  }
  return { type: 'color', color: color(raw.color, '#0b1020') };
}

export function sanitizeSlideStyle(value: unknown, id: string): SlideStyle {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const kind: SlideStyleKind = raw.kind === 'template' ? 'template' : 'theme';
  const text = (raw.text && typeof raw.text === 'object' ? raw.text : {}) as Record<string, unknown>;
  const box = (raw.box && typeof raw.box === 'object' ? raw.box : {}) as Record<string, unknown>;
  const shadow = (text.shadow && typeof text.shadow === 'object' ? text.shadow : {}) as Record<string, unknown>;
  const base = defaultStyleText();
  const x = num(box.x, 0, 1880, 140);
  const y = num(box.y, 0, 1040, 170);
  return {
    id,
    name: str(raw.name, 80).trim() || (kind === 'template' ? 'Untitled template' : 'Untitled theme'),
    kind,
    background: kind === 'template' ? null : sanitizeBackground(raw.background) ?? { type: 'color', color: '#0b1020' },
    transition: raw.transition === 'cut' || raw.transition === 'slide' || raw.transition === 'zoom' ? raw.transition : 'fade',
    transitionDuration:
      typeof raw.transitionDuration === 'number' && Number.isFinite(raw.transitionDuration)
        ? Math.round(Math.min(5000, Math.max(0, raw.transitionDuration)))
        : undefined,
    accent: color(raw.accent, '#7dd3fc'),
    showLabel: raw.showLabel !== false,
    labelPosition: isLabelPlacement(raw.labelPosition) ? raw.labelPosition : undefined,
    lyricFlow:
      raw.lyricFlow && typeof raw.lyricFlow === 'object'
        ? { ...sanitizeLyricFlow(raw.lyricFlow), enabled: (raw.lyricFlow as { enabled?: unknown }).enabled === true }
        : undefined,
    box: { x, y, width: num(box.width, 40, 1920 - x, 1640), height: num(box.height, 40, 1080 - y, 760) },
    text: {
      fontFamily: str(text.fontFamily, 200).trim() || base.fontFamily,
      fontSize: num(text.fontSize, 16, 240, base.fontSize),
      fontWeight: num(text.fontWeight, 100, 900, base.fontWeight),
      italic: text.italic === true,
      uppercase: text.uppercase === true,
      color: color(text.color, base.color),
      align: text.align === 'left' || text.align === 'right' ? text.align : 'center',
      verticalAlign: text.verticalAlign === 'top' || text.verticalAlign === 'bottom' ? text.verticalAlign : 'middle',
      lineHeight: num(text.lineHeight, 0.8, 2.5, base.lineHeight),
      letterSpacing: num(text.letterSpacing, -10, 40, 0),
      outlineWidth: num(text.outlineWidth, 0, 20, 0),
      outlineColor: color(text.outlineColor, '#000000'),
      shadow: {
        x: num(shadow.x, -40, 40, 0),
        y: num(shadow.y, -40, 40, 4),
        blur: num(shadow.blur, 0, 80, 16),
        color: color(shadow.color, 'rgba(0,0,0,0.45)'),
      },
    },
    itemType: CONTENT_TEMPLATE_TYPES.find((type) => type === raw.itemType),
    createdAt: str(raw.createdAt, 40) || undefined,
    updatedAt: str(raw.updatedAt, 40) || undefined,
  };
}

let customStyles: SlideStyle[] = [];

/** Registers saved themes so slide generation (getTheme/createSlide) can use them by id. */
export function setCustomStyles(styles: SlideStyle[] | null | undefined): void {
  customStyles = Array.isArray(styles) ? styles : [];
  setCustomThemeRegistry(
    customStyles
      .filter((style) => style.kind === 'theme')
      .map((style) => ({
        id: style.id,
        name: style.name,
        background: style.background?.type === 'color' ? style.background.color : '#0b1020',
        textColor: style.text.color,
        accent: style.accent,
        fontFamily: style.text.fontFamily,
        outlineColor: style.text.outlineColor,
      })),
  );
}

export function getCustomStyles(): SlideStyle[] {
  return customStyles;
}

/** Built-in themes followed by saved themes and templates. */
export function allSlideStyles(): SlideStyle[] {
  return [...builtInStyles(), ...customStyles];
}

export function findSlideStyle(id: string): SlideStyle | undefined {
  return allSlideStyles().find((style) => style.id === id);
}

function isLabelElement(slide: Slide, element: TextElement): boolean {
  return isSectionLabelElement(slide, element);
}

/** The slide's main text box: the largest text element that is not the section label. */
export function mainTextElement(slide: Slide): TextElement | null {
  return slide.elements
    .filter((element): element is TextElement => element.type === 'text' && !isLabelElement(slide, element))
    .reduce<TextElement | null>((best, element) => (!best || element.width * element.height > best.width * best.height ? element : best), null);
}

/**
 * Captures a slide's look as a content template: the main text box's placement and text
 * styling, the section label's color, the transition and (optionally) the background.
 * `preferElementId` picks the text element to capture (the selected one), when it is text.
 * Returns null when the slide has no text to capture.
 */
export function captureSlideStyle(
  slide: Slide,
  options: { name: string; itemType?: SlideStyle['itemType']; includeBackground?: boolean; preferElementId?: string | null },
): Omit<SlideStyle, 'id'> | null {
  const preferred = slide.elements.find(
    (element): element is TextElement => element.type === 'text' && element.id === options.preferElementId && !isLabelElement(slide, element),
  );
  const main = preferred ?? mainTextElement(slide);
  if (!main) return null;
  const label = slide.elements.find((element): element is TextElement => element.type === 'text' && isLabelElement(slide, element));
  const background = options.includeBackground && slide.background ? { ...slide.background } : null;
  return {
    name: options.name.trim().slice(0, 80) || 'Untitled template',
    kind: background ? 'theme' : 'template',
    background,
    transition: slide.transition ?? 'fade',
    ...(slide.transitionDuration !== undefined ? { transitionDuration: slide.transitionDuration } : {}),
    accent: label?.color ?? '#7dd3fc',
    // Labels are kept (never removed) so applying a template only ever restyles.
    showLabel: true,
    labelPosition: slide.labelPosition,
    box: { x: main.x, y: main.y, width: main.width, height: main.height },
    itemType: options.itemType,
    text: defaultStyleText({
      fontFamily: main.fontFamily,
      fontSize: main.fontSize,
      fontWeight: main.fontWeight ?? 700,
      italic: Boolean(main.italic),
      uppercase: false,
      color: main.color,
      align: main.align ?? 'center',
      verticalAlign: main.verticalAlign ?? 'middle',
      lineHeight: main.lineHeight ?? 1.14,
      letterSpacing: main.letterSpacing ?? 0,
      outlineWidth: main.outlineWidth ?? 0,
      outlineColor: main.outlineColor ?? '#000000',
      shadow: main.shadow ? { ...main.shadow } : { x: 0, y: 0, blur: 0, color: 'transparent' },
    }),
  };
}

/**
 * Applies a theme or template to one slide. The main text box (the largest
 * text element) takes the placement and full text style; the section label
 * takes the accent color; other text takes the font and color. Themes also set
 * the background and transition. Images and shapes are left alone.
 */
export function applySlideStyle(slide: Slide, style: SlideStyle): Slide {
  const texts = slide.elements.filter((element): element is TextElement => element.type === 'text');
  const content = texts.filter((element) => !isLabelElement(slide, element));
  const main = content.reduce<TextElement | null>(
    (best, element) => (!best || element.width * element.height > best.width * best.height ? element : best),
    null,
  );
  const elements = slide.elements
    .filter((element) => !(element.type === 'text' && isLabelElement(slide, element) && !style.showLabel))
    .map((element) => {
      if (element.type !== 'text') return element;
      if (isLabelElement(slide, element)) {
        return { ...element, color: style.accent, fontFamily: style.text.fontFamily };
      }
      if (element.id === main?.id) {
        return {
          ...element,
          ...style.box,
          fontFamily: style.text.fontFamily,
          fontSize: style.text.fontSize,
          fontWeight: style.text.fontWeight,
          italic: style.text.italic,
          color: style.text.color,
          align: style.text.align,
          verticalAlign: style.text.verticalAlign,
          lineHeight: style.text.lineHeight,
          letterSpacing: style.text.letterSpacing,
          outlineWidth: style.text.outlineWidth,
          outlineColor: style.text.outlineColor,
          shadow: { ...style.text.shadow },
          text: style.text.uppercase ? element.text.toUpperCase() : element.text,
        };
      }
      return { ...element, fontFamily: style.text.fontFamily, color: style.text.color };
    });
  const next: Slide = { ...slide, elements, transition: style.transition };
  if (style.labelPosition) next.labelPosition = style.labelPosition;
  // Lyric Flow travels with the theme: turned on (with its settings) or off on each slide.
  if (style.kind === 'theme' || style.lyricFlow) {
    if (style.lyricFlow?.enabled) {
      const { enabled: _enabled, ...settings } = style.lyricFlow;
      next.lyricFlow = settings;
    } else delete next.lyricFlow;
  }
  if (style.transitionDuration !== undefined) next.transitionDuration = style.transitionDuration;
  if (style.kind === 'theme' && style.background) {
    next.background = { ...style.background };
    next.inheritBackground = false;
  }
  return next;
}
