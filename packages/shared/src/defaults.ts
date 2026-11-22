import type {
  ImageElement,
  ShapeElement,
  Slide,
  TextElement,
} from './types.js';

export const SLIDE_WIDTH = 1920;
export const SLIDE_HEIGHT = 1080;

export const FONT_STACKS = [
  { label: 'Segoe UI', value: '"Segoe UI", system-ui, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Trebuchet', value: '"Trebuchet MS", sans-serif' },
  { label: 'Impact', value: 'Impact, Haettenschweiler, sans-serif' },
  { label: 'Courier', value: '"Courier New", monospace' },
];

export interface SlideTheme extends SlideThemeStyle {}
export interface SlideThemeStyle {
  id: string;
  name: string;
  background: string;
  textColor: string;
  accent: string;
  fontFamily: string;
  outlineColor: string;
}

export type ThemeOverrides = Record<
  string,
  {
    background?: string;
    textColor?: string;
    accent?: string;
    fontFamily?: string;
  }
>;

let themeOverrides: ThemeOverrides = {};

export function setThemeOverrides(value: ThemeOverrides | null | undefined): void {
  themeOverrides = value && typeof value === 'object' ? value : {};
}

let customThemes: SlideTheme[] = [];

/** Saved themes (see themes.ts) so slide generation can use them by id. */
export function setCustomThemeRegistry(value: SlideTheme[]): void {
  customThemes = Array.isArray(value) ? value : [];
}

export function getThemes(): SlideTheme[] {
  return [...THEMES.map((theme) => ({ ...theme, ...(themeOverrides[theme.id] ?? {}) })), ...customThemes];
}

export const THEMES: SlideTheme[] = [
  {
    id: 'midnight',
    name: 'Midnight',
    background: '#0b1020',
    textColor: '#ffffff',
    accent: '#7dd3fc',
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    outlineColor: '#000000',
  },
  {
    id: 'warm',
    name: 'Warm',
    background: '#1a0f0a',
    textColor: '#fff7ed',
    accent: '#fdba74',
    fontFamily: 'Georgia, "Times New Roman", serif',
    outlineColor: '#000000',
  },
  {
    id: 'clean',
    name: 'Clean',
    background: '#f8fafc',
    textColor: '#0f172a',
    accent: '#2563eb',
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    outlineColor: '#ffffff',
  },
  {
    id: 'forest',
    name: 'Forest',
    background: '#071a14',
    textColor: '#ecfdf5',
    accent: '#86efac',
    fontFamily: '"Trebuchet MS", sans-serif',
    outlineColor: '#000000',
  },
];

export function getTheme(themeId: string): SlideTheme {
  const themes = getThemes();
  return themes.find((theme) => theme.id === themeId) ?? themes[0]!;
}

export function newId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createTextElement(overrides: Partial<TextElement> = {}): TextElement {
  return {
    id: newId(),
    type: 'text',
    x: 160,
    y: 220,
    width: 1600,
    height: 640,
    rotation: 0,
    opacity: 1,
    locked: false,
    text: 'New text',
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    fontSize: 84,
    fontWeight: 700,
    italic: false,
    underline: false,
    color: '#ffffff',
    align: 'center',
    verticalAlign: 'middle',
    lineHeight: 1.15,
    letterSpacing: 0,
    outlineWidth: 0,
    outlineColor: '#000000',
    shadow: { x: 0, y: 4, blur: 18, color: 'rgba(0,0,0,0.45)' },
    padding: 0,
    backgroundColor: 'transparent',
    borderRadius: 0,
    autoFit: true,
    ...overrides,
  };
}

export function createImageElement(mediaId = '', overrides: Partial<ImageElement> = {}): ImageElement {
  return {
    id: newId(),
    type: 'image',
    x: 660,
    y: 240,
    width: 600,
    height: 600,
    rotation: 0,
    opacity: 1,
    locked: false,
    mediaId,
    fit: 'contain',
    borderRadius: 0,
    cropTop: 0,
    cropRight: 0,
    cropBottom: 0,
    cropLeft: 0,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    blur: 0,
    grayscale: 0,
    hueRotate: 0,
    maskShape: 'none',
    keyColor: 'transparent',
    keyTolerance: 0,
    ...overrides,
  };
}

export function createShapeElement(overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    id: newId(),
    type: 'shape',
    x: 760,
    y: 440,
    width: 400,
    height: 200,
    rotation: 0,
    opacity: 1,
    locked: false,
    shape: 'rect',
    fill: 'rgba(125, 211, 252, 0.18)',
    stroke: 'rgba(125, 211, 252, 0.55)',
    strokeWidth: 2,
    borderRadius: 24,
    ...overrides,
  };
}

export function createSlide(themeId = 'midnight', overrides: Partial<Slide> = {}): Slide {
  const theme = getTheme(themeId);
  return {
    id: newId(),
    label: '',
    background: { type: 'color', color: theme.background },
    elements: [],
    transition: 'fade',
    notes: '',
    ...overrides,
  };
}
