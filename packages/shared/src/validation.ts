import { createImageElement, createShapeElement, createSlide, createTextElement } from './defaults.js';
import type { BlendMode, ElementAnimation, Slide, SlideElement } from './types.js';
import { sanitizeLyricFlow } from './lyricFlow.js';

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function string(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function boolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'soft-light',
];

const ANIMATIONS: ElementAnimation['type'][] = [
  'none',
  'fade',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'zoom',
];

function sanitizeAnimation(value: unknown): ElementAnimation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const type = ANIMATIONS.includes(raw.type as ElementAnimation['type'])
    ? (raw.type as ElementAnimation['type'])
    : 'none';
  if (type === 'none') return undefined;
  return {
    type,
    duration: Math.min(5000, Math.max(50, number(raw.duration, 700))),
    delay: Math.min(5000, Math.max(0, number(raw.delay, 0))),
  };
}

function sanitizeElement(input: unknown): SlideElement | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const type = raw.type;
  const base = {
    id: string(raw.id, `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    x: number(raw.x, 0),
    y: number(raw.y, 0),
    width: Math.max(1, number(raw.width, 100)),
    height: Math.max(1, number(raw.height, 100)),
    rotation: number(raw.rotation, 0),
    opacity: Math.min(1, Math.max(0, number(raw.opacity, 1))),
    locked: boolean(raw.locked, false),
    ...(typeof raw.groupId === 'string' && raw.groupId ? { groupId: raw.groupId } : {}),
    ...(BLEND_MODES.includes(raw.blendMode as BlendMode) && raw.blendMode !== 'normal'
      ? { blendMode: raw.blendMode as BlendMode }
      : {}),
    ...(sanitizeAnimation(raw.animation) ? { animation: sanitizeAnimation(raw.animation) } : {}),
  };

  if (type === 'text') {
    const shadow = (raw.shadow ?? {}) as Record<string, unknown>;
    return createTextElement({
      ...base,
      text: string(raw.text, ''),
      fontFamily: string(raw.fontFamily, '"Segoe UI", system-ui, sans-serif'),
      fontSize: Math.max(6, number(raw.fontSize, 64)),
      fontWeight: Math.max(100, number(raw.fontWeight, 700)),
      italic: boolean(raw.italic, false),
      underline: boolean(raw.underline, false),
      color: string(raw.color, '#ffffff'),
      align: raw.align === 'left' || raw.align === 'right' ? raw.align : 'center',
      verticalAlign: raw.verticalAlign === 'top' || raw.verticalAlign === 'bottom' ? raw.verticalAlign : 'middle',
      lineHeight: number(raw.lineHeight, 1.15),
      letterSpacing: number(raw.letterSpacing, 0),
      outlineWidth: Math.max(0, number(raw.outlineWidth, 0)),
      outlineColor: string(raw.outlineColor, '#000000'),
      shadow: {
        x: number(shadow.x, 0),
        y: number(shadow.y, 0),
        blur: Math.max(0, number(shadow.blur, 0)),
        color: string(shadow.color, 'transparent'),
      },
      padding: Math.max(0, number(raw.padding, 0)),
      backgroundColor: string(raw.backgroundColor, 'transparent'),
      borderRadius: Math.max(0, number(raw.borderRadius, 0)),
      autoFit: boolean(raw.autoFit, true),
    });
  }

  if (type === 'image') {
    return createImageElement(string(raw.mediaId, ''), {
      ...base,
      fit: raw.fit === 'cover' ? 'cover' : 'contain',
      borderRadius: Math.max(0, number(raw.borderRadius, 0)),
      cropTop: Math.min(45, Math.max(0, number(raw.cropTop, 0))),
      cropRight: Math.min(45, Math.max(0, number(raw.cropRight, 0))),
      cropBottom: Math.min(45, Math.max(0, number(raw.cropBottom, 0))),
      cropLeft: Math.min(45, Math.max(0, number(raw.cropLeft, 0))),
      brightness: Math.min(200, Math.max(0, number(raw.brightness, 100))),
      contrast: Math.min(200, Math.max(0, number(raw.contrast, 100))),
      saturation: Math.min(200, Math.max(0, number(raw.saturation, 100))),
      blur: Math.min(40, Math.max(0, number(raw.blur, 0))),
      grayscale: Math.min(100, Math.max(0, number(raw.grayscale, 0))),
      hueRotate: Math.min(360, Math.max(0, number(raw.hueRotate, 0))),
      maskShape:
        raw.maskShape === 'circle' || raw.maskShape === 'rounded' ? raw.maskShape : 'none',
      keyColor: string(raw.keyColor, 'transparent'),
      keyTolerance: Math.min(100, Math.max(0, number(raw.keyTolerance, 0))),
    });
  }

  if (type === 'shape') {
    return createShapeElement({
      ...base,
      shape: raw.shape === 'ellipse' ? 'ellipse' : 'rect',
      fill: string(raw.fill, 'transparent'),
      stroke: string(raw.stroke, 'transparent'),
      strokeWidth: Math.max(0, number(raw.strokeWidth, 0)),
      borderRadius: Math.max(0, number(raw.borderRadius, 0)),
    });
  }

  return null;
}

export function sanitizeSlide(input: unknown, index = 0): Slide {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const backgroundRaw = (raw.background ?? {}) as Record<string, unknown>;
  const background =
    backgroundRaw.type === 'media' && typeof backgroundRaw.mediaId === 'string'
      ? {
          type: 'media' as const,
          mediaId: backgroundRaw.mediaId,
          fit: backgroundRaw.fit === 'contain' ? ('contain' as const) : ('cover' as const),
          overlayColor: string(backgroundRaw.overlayColor, '#000000'),
          overlayOpacity: Math.min(1, Math.max(0, number(backgroundRaw.overlayOpacity, 0))),
          keyColor: string(backgroundRaw.keyColor, 'transparent'),
          keyTolerance: Math.min(100, Math.max(0, number(backgroundRaw.keyTolerance, 0))),
        }
      : backgroundRaw.type === 'gradient'
        ? {
            type: 'gradient' as const,
            angle: Math.min(360, Math.max(0, number(backgroundRaw.angle, 135))),
            start: string(backgroundRaw.start, '#0b1020'),
            end: string(backgroundRaw.end, '#1e293b'),
          }
        : { type: 'color' as const, color: string(backgroundRaw.color, '#0b1020') };

  const elements = Array.isArray(raw.elements)
    ? raw.elements.slice(0, 100).map(sanitizeElement).filter((element): element is SlideElement => Boolean(element))
    : [];

  const slide = createSlide('midnight', {
    id: string(raw.id, `slide-${Date.now()}-${index}`),
    label: string(raw.label, ''),
    background,
    elements,
    transition:
      raw.transition === 'cut' || raw.transition === 'slide' || raw.transition === 'zoom'
        ? raw.transition
        : 'fade',
    notes: string(raw.notes, ''),
    footer: string(raw.footer, '').slice(0, 300),
    chords: string(raw.chords, '').slice(0, 10000),
  });
  if (raw.inheritBackground === true) slide.inheritBackground = true;
  if (typeof raw.transitionDuration === 'number' && Number.isFinite(raw.transitionDuration)) {
    slide.transitionDuration = Math.round(Math.min(5000, Math.max(0, raw.transitionDuration)));
  }
  if (typeof raw.sectionId === 'string' && raw.sectionId) slide.sectionId = raw.sectionId.slice(0, 64);
  if (raw.labelPosition === 'top-left' || raw.labelPosition === 'top-right' || raw.labelPosition === 'bottom-left' || raw.labelPosition === 'bottom-right' || raw.labelPosition === 'hidden') {
    slide.labelPosition = raw.labelPosition;
  }
  if (raw.lyricFlow && typeof raw.lyricFlow === 'object') slide.lyricFlow = sanitizeLyricFlow(raw.lyricFlow);

  return slide;
}

export function sanitizeSlides(input: unknown): Slide[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 250).map((slide, index) => sanitizeSlide(slide, index));
}
