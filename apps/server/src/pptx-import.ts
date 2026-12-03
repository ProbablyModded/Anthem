/**
 * PowerPoint (.pptx) → Anthem slides.
 *
 * Reads the deck's own XML (slides, layouts, masters, theme, notes) and rebuilds each slide as
 * editable Anthem elements on the 1920×1080 canvas: text boxes keep their font, size, weight,
 * color, alignment and position; rectangles, rounded rectangles, ellipses and straight lines
 * become shapes; pictures become image elements (with crop); slide backgrounds (color,
 * gradient or picture) stay on each slide. Slide order follows the deck (not the file names),
 * hidden slides are skipped, and speaker notes, transitions and auto-advance timings carry over.
 *
 * Anything that can't be rebuilt (charts, SmartArt, tables, freeform drawings, EMF/WMF art,
 * video) is listed per slide in `unsupported`, so the route can swap that slide for a rendered
 * picture when LibreOffice is available, or warn when it isn't.
 *
 * Pictures are referenced by their path inside the .pptx (`pptx-media:ppt/media/image1.png`);
 * the route stores each one once as Anthem media and swaps in the real media id.
 */
import { posix } from 'node:path';
import AdmZip from 'adm-zip';
import type { ImageElement, Slide, SlideBackground, SlideElement, TextElement } from '@anthem/shared';
import { createImageElement, createShapeElement, createSlide, createTextElement } from '@anthem/shared';

export const PPTX_MEDIA_PREFIX = 'pptx-media:';
const CANVAS_WIDTH = 1920;
const CANVAS_HEIGHT = 1080;
const EMU_PER_POINT = 12700;
const DEFAULT_SLIDE_WIDTH = 12192000; // 16:9, 13.333 in
const DEFAULT_SLIDE_HEIGHT = 6858000;

export interface PptxImage {
  /** Path inside the .pptx, e.g. ppt/media/image1.png. */
  path: string;
  mime: string;
  data: Buffer;
}

export interface PptxSlideResult {
  slide: Slide;
  /** 1-based position in the deck, counting hidden slides. */
  number: number;
  /** Things on this slide that couldn't be rebuilt as Anthem elements. */
  unsupported: string[];
}

export interface PptxDeck {
  slides: PptxSlideResult[];
  /** Pictures used by the slides, keyed by their path inside the .pptx. */
  images: Map<string, PptxImage>;
  hiddenSkipped: number;
  slideWidth: number;
  slideHeight: number;
}

export class PptxImportError extends Error {}

// ---------------------------------------------------------------------------------------------
// A small XML reader. OOXML parts are machine-written and well formed, so a tokenizer is enough.

export interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: XNode[];
  text: string;
}

function decodeEntities(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    switch (entity.toLowerCase()) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      case 'amp':
        return '&';
      default:
        return match;
    }
  });
}

export function parseXml(xml: string): XNode {
  const root: XNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const attr = /([^\s=>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of xml.matchAll(token)) {
    const top = stack[stack.length - 1]!;
    if (match[1] !== undefined) {
      top.text += match[1];
    } else if (match[2] !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (match[3] !== undefined) {
      const node: XNode = { name: match[3], attrs: {}, children: [], text: '' };
      for (const a of (match[4] ?? '').matchAll(attr)) node.attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '');
      top.children.push(node);
      if (match[5] !== '/') stack.push(node);
    } else if (match[6] !== undefined) {
      top.text += decodeEntities(match[6]);
    }
  }
  return root;
}

/** Local name without the namespace prefix. */
function local(name: string): string {
  const index = name.indexOf(':');
  return index === -1 ? name : name.slice(index + 1);
}

function child(node: XNode | undefined | null, name: string): XNode | undefined {
  if (!node) return undefined;
  return node.children.find((entry) => entry.name === name || local(entry.name) === name);
}

function kids(node: XNode | undefined | null, name?: string): XNode[] {
  if (!node) return [];
  return name ? node.children.filter((entry) => entry.name === name || local(entry.name) === name) : node.children;
}

function path(node: XNode | undefined | null, ...names: string[]): XNode | undefined {
  let current = node ?? undefined;
  for (const name of names) {
    current = child(current, name);
    if (!current) return undefined;
  }
  return current;
}

function descendants(node: XNode | undefined, name: string, out: XNode[] = []): XNode[] {
  if (!node) return out;
  for (const entry of node.children) {
    if (entry.name === name || local(entry.name) === name) out.push(entry);
    descendants(entry, name, out);
  }
  return out;
}

/** mc:AlternateContent: use the Fallback (plain DrawingML), or the Choice when there is none. */
function unwrapAlternate(nodes: XNode[]): XNode[] {
  const out: XNode[] = [];
  for (const node of nodes) {
    if (local(node.name) === 'AlternateContent') {
      const branch = child(node, 'Fallback') ?? child(node, 'Choice');
      if (branch) out.push(...unwrapAlternate(branch.children));
    } else {
      out.push(node);
    }
  }
  return out;
}

function num(value: string | undefined, fallback = 0): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// ---------------------------------------------------------------------------------------------
// Package parts and relationships

interface Rel {
  type: string;
  target: string;
  external: boolean;
}

class Package {
  private readonly entries = new Map<string, AdmZip.IZipEntry>();
  private readonly xmlCache = new Map<string, XNode | null>();
  private readonly relCache = new Map<string, Map<string, Rel>>();

  constructor(zip: AdmZip) {
    for (const entry of zip.getEntries()) {
      if (!entry.isDirectory) this.entries.set(entry.entryName.replace(/\\/g, '/').replace(/^\//, ''), entry);
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  data(name: string): Buffer | null {
    const entry = this.entries.get(name);
    return entry ? entry.getData() : null;
  }

  xml(name: string): XNode | null {
    if (this.xmlCache.has(name)) return this.xmlCache.get(name)!;
    const data = this.data(name);
    let parsed: XNode | null = null;
    if (data) {
      let text = data.toString('utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      parsed = parseXml(text);
    }
    this.xmlCache.set(name, parsed);
    return parsed;
  }

  rels(part: string): Map<string, Rel> {
    const cached = this.relCache.get(part);
    if (cached) return cached;
    const dir = posix.dirname(part);
    const relsName = posix.join(dir, '_rels', `${posix.basename(part)}.rels`);
    const map = new Map<string, Rel>();
    const root = this.xml(relsName);
    for (const rel of descendants(root ?? undefined, 'Relationship')) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target ?? '';
      if (!id) continue;
      const external = rel.attrs.TargetMode === 'External';
      map.set(id, {
        type: rel.attrs.Type ?? '',
        external,
        target: external ? target : target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(dir, target)),
      });
    }
    this.relCache.set(part, map);
    return map;
  }

  relOfType(part: string, suffix: string): Rel | undefined {
    for (const rel of this.rels(part).values()) if (rel.type.endsWith(suffix)) return rel;
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Colors

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const PRESET_COLORS: Record<string, string> = {
  black: '000000',
  white: 'ffffff',
  red: 'ff0000',
  green: '008000',
  blue: '0000ff',
  yellow: 'ffff00',
  gray: '808080',
  grey: '808080',
  orange: 'ffa500',
  purple: '800080',
  navy: '000080',
  silver: 'c0c0c0',
  darkGray: 'a9a9a9',
  lightGray: 'd3d3d3',
  cyan: '00ffff',
  magenta: 'ff00ff',
  gold: 'ffd700',
  maroon: '800000',
  teal: '008080',
};

function hexToRgba(hex: string): Rgba | null {
  const clean = hex.replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return { r: parseInt(clean.slice(0, 2), 16), g: parseInt(clean.slice(2, 4), 16), b: parseInt(clean.slice(4, 6), 16), a: 1 };
}

function rgbToHsl({ r, g, b }: Rgba): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number, a: number): Rgba {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v, a };
  }
  const hue = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue(p, q, h + 1 / 3) * 255),
    g: Math.round(hue(p, q, h) * 255),
    b: Math.round(hue(p, q, h - 1 / 3) * 255),
    a,
  };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function applyColorModifiers(color: Rgba, node: XNode): Rgba {
  let current = { ...color };
  for (const mod of node.children) {
    const val = num(mod.attrs.val) / 100000;
    switch (local(mod.name)) {
      case 'alpha':
        current.a = clamp01(val);
        break;
      case 'alphaMod':
        current.a = clamp01(current.a * val);
        break;
      case 'lumMod':
      case 'lumOff':
      case 'satMod': {
        const [h, s, l] = rgbToHsl(current);
        const name = local(mod.name);
        current =
          name === 'lumMod'
            ? hslToRgb(h, s, clamp01(l * val), current.a)
            : name === 'lumOff'
              ? hslToRgb(h, s, clamp01(l + val), current.a)
              : hslToRgb(h, clamp01(s * val), l, current.a);
        break;
      }
      case 'tint':
      case 'shade': {
        // Office applies tint and shade in linear light, not on the sRGB values.
        const toLinear = (v: number) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        const toSrgb = (v: number) => {
          const c = clamp01(v);
          return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
        };
        const apply = (v: number) => {
          const linear = toLinear(v);
          return toSrgb(local(mod.name) === 'tint' ? linear * val + (1 - val) : linear * val);
        };
        current = { r: apply(current.r), g: apply(current.g), b: apply(current.b), a: current.a };
        break;
      }
      default:
        break;
    }
  }
  return current;
}

export function cssColor(color: Rgba): string {
  const r = Math.min(255, Math.max(0, Math.round(color.r)));
  const g = Math.min(255, Math.max(0, Math.round(color.g)));
  const b = Math.min(255, Math.max(0, Math.round(color.b)));
  if (color.a < 0.999) return `rgba(${r}, ${g}, ${b}, ${Math.round(color.a * 1000) / 1000})`;
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

// ---------------------------------------------------------------------------------------------
// Theme context

interface Theme {
  colors: Record<string, string>;
  majorFont: string;
  minorFont: string;
  fillStyles: XNode[];
  bgFillStyles: XNode[];
}

interface SlideContext {
  pkg: Package;
  theme: Theme;
  /** bg1/tx1/bg2/tx2 → theme color names. */
  colorMap: Record<string, string>;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const DEFAULT_COLOR_MAP: Record<string, string> = {
  bg1: 'lt1',
  tx1: 'dk1',
  bg2: 'lt2',
  tx2: 'dk2',
  accent1: 'accent1',
  accent2: 'accent2',
  accent3: 'accent3',
  accent4: 'accent4',
  accent5: 'accent5',
  accent6: 'accent6',
  hlink: 'hlink',
  folHlink: 'folHlink',
};

function readTheme(pkg: Package, themePath: string | undefined): Theme {
  const root = themePath ? pkg.xml(themePath) : null;
  const elements = path(root, 'theme', 'themeElements');
  const colors: Record<string, string> = {
    dk1: '000000',
    lt1: 'ffffff',
    dk2: '44546a',
    lt2: 'e7e6e6',
    accent1: '4472c4',
    accent2: 'ed7d31',
    accent3: 'a5a5a5',
    accent4: 'ffc000',
    accent5: '5b9bd5',
    accent6: '70ad47',
    hlink: '0563c1',
    folHlink: '954f72',
  };
  for (const entry of kids(child(elements, 'clrScheme'))) {
    const color = entry.children[0];
    if (!color) continue;
    const value = local(color.name) === 'sysClr' ? color.attrs.lastClr : color.attrs.val;
    if (value && /^[0-9a-f]{6}$/i.test(value)) colors[local(entry.name)] = value.toLowerCase();
  }
  const fontScheme = child(elements, 'fontScheme');
  const majorFont = path(fontScheme, 'majorFont', 'latin')?.attrs.typeface || 'Calibri Light';
  const minorFont = path(fontScheme, 'minorFont', 'latin')?.attrs.typeface || 'Calibri';
  const formats = child(elements, 'fmtScheme');
  return {
    colors,
    majorFont,
    minorFont,
    fillStyles: kids(child(formats, 'fillStyleLst')),
    bgFillStyles: kids(child(formats, 'bgFillStyleLst')),
  };
}

function readColorMap(node: XNode | undefined, base: Record<string, string>): Record<string, string> {
  if (!node) return base;
  const attrs = local(node.name) === 'clrMapOvr' ? child(node, 'overrideClrMapping')?.attrs : node.attrs;
  if (!attrs) return base;
  const map = { ...base };
  for (const [key, value] of Object.entries(attrs)) if (key in DEFAULT_COLOR_MAP || /^(bg|tx)\d$/.test(key)) map[key] = value;
  return map;
}

/** A color node (srgbClr, schemeClr, …) → RGBA. phClr is the color passed down by a style reference. */
function resolveColorNode(node: XNode | undefined, ctx: SlideContext, phClr?: Rgba): Rgba | null {
  if (!node) return null;
  let base: Rgba | null = null;
  switch (local(node.name)) {
    case 'srgbClr':
      base = hexToRgba(node.attrs.val ?? '');
      break;
    case 'sysClr':
      base = hexToRgba(node.attrs.lastClr ?? '') ?? (node.attrs.val === 'window' ? hexToRgba('ffffff') : hexToRgba('000000'));
      break;
    case 'prstClr':
      base = hexToRgba(PRESET_COLORS[node.attrs.val ?? ''] ?? '');
      break;
    case 'scrgbClr':
      base = {
        r: Math.round(clamp01(num(node.attrs.r) / 100000) * 255),
        g: Math.round(clamp01(num(node.attrs.g) / 100000) * 255),
        b: Math.round(clamp01(num(node.attrs.b) / 100000) * 255),
        a: 1,
      };
      break;
    case 'hslClr':
      base = hslToRgb(num(node.attrs.hue) / 21600000, num(node.attrs.sat) / 100000, num(node.attrs.lum) / 100000, 1);
      break;
    case 'schemeClr': {
      const val = node.attrs.val ?? '';
      if (val === 'phClr') {
        base = phClr ? { ...phClr } : null;
      } else {
        const mapped = ctx.colorMap[val] ?? val;
        base = hexToRgba(ctx.theme.colors[mapped] ?? '');
      }
      break;
    }
    default:
      return null;
  }
  return base ? applyColorModifiers(base, node) : null;
}

const COLOR_NODE_NAMES = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr']);

function firstColor(node: XNode | undefined, ctx: SlideContext, phClr?: Rgba): Rgba | null {
  const colorNode = node?.children.find((entry) => COLOR_NODE_NAMES.has(local(entry.name)));
  return resolveColorNode(colorNode, ctx, phClr);
}

type Fill =
  | { kind: 'none' }
  | { kind: 'color'; color: Rgba }
  | { kind: 'gradient'; angle: number; start: Rgba; end: Rgba; mid: Rgba }
  | { kind: 'picture'; rId: string; part: string; crop: Crop }
  | { kind: 'pattern'; color: Rgba };

interface Crop {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const FILL_NAMES = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill']);

/** Reads the first fill child of a node (spPr, bgPr, a style-list entry). */
function readFill(node: XNode | undefined, ctx: SlideContext, part: string, phClr?: Rgba): Fill | null {
  const fill = node?.children.find((entry) => FILL_NAMES.has(local(entry.name)));
  if (!fill) return null;
  switch (local(fill.name)) {
    case 'noFill':
      return { kind: 'none' };
    case 'solidFill': {
      const color = firstColor(fill, ctx, phClr);
      return color ? { kind: 'color', color } : null;
    }
    case 'gradFill': {
      const stops = kids(child(fill, 'gsLst'), 'gs')
        .map((stop) => ({ pos: num(stop.attrs.pos), color: firstColor(stop, ctx, phClr) }))
        .filter((stop): stop is { pos: number; color: Rgba } => Boolean(stop.color))
        .sort((a, b) => a.pos - b.pos);
      if (stops.length === 0) return null;
      const lin = child(fill, 'lin');
      // DrawingML 0° runs left → right; CSS 0° runs bottom → top.
      const angle = lin ? Math.round((num(lin.attrs.ang) / 60000 + 90) % 360) : 180;
      return {
        kind: 'gradient',
        angle,
        start: stops[0]!.color,
        end: stops[stops.length - 1]!.color,
        mid: stops[Math.floor(stops.length / 2)]!.color,
      };
    }
    case 'blipFill': {
      const blip = child(fill, 'blip');
      const rId = blip?.attrs['r:embed'] ?? Object.entries(blip?.attrs ?? {}).find(([key]) => local(key) === 'embed')?.[1];
      if (!rId) return null;
      return { kind: 'picture', rId, part, crop: readCrop(child(fill, 'srcRect')) };
    }
    case 'pattFill': {
      const color = firstColor(child(fill, 'fgClr'), ctx, phClr) ?? firstColor(child(fill, 'bgClr'), ctx, phClr);
      return color ? { kind: 'pattern', color } : null;
    }
    default:
      return null;
  }
}

function readCrop(node: XNode | undefined): Crop {
  const pct = (value: string | undefined) => Math.min(45, Math.max(0, num(value) / 1000));
  return { top: pct(node?.attrs.t), right: pct(node?.attrs.r), bottom: pct(node?.attrs.b), left: pct(node?.attrs.l) };
}

/** A style reference (fillRef, bgRef) → a fill from the theme's format scheme. */
function styleRefFill(ref: XNode | undefined, ctx: SlideContext, part: string): Fill | null {
  if (!ref) return null;
  const idx = num(ref.attrs.idx);
  const phClr = firstColor(ref, ctx) ?? undefined;
  if (idx === 0) return { kind: 'none' };
  const list = idx >= 1001 ? ctx.theme.bgFillStyles : ctx.theme.fillStyles;
  const entry = list[(idx >= 1001 ? idx - 1001 : idx - 1)];
  if (entry) {
    const fill = readFill({ name: 'wrap', attrs: {}, children: [entry], text: '' }, ctx, part, phClr);
    if (fill && fill.kind !== 'picture') return fill;
  }
  return phClr ? { kind: 'color', color: phClr } : null;
}

// ---------------------------------------------------------------------------------------------
// Geometry

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
}

/** Maps a child shape's coordinates through its group's transform. */
type Transform = (box: Box) => Box;
const identity: Transform = (box) => box;

function readXfrm(node: XNode | undefined): Box | null {
  if (!node) return null;
  const off = child(node, 'off');
  const ext = child(node, 'ext');
  if (!off || !ext) return null;
  return {
    x: num(off.attrs.x),
    y: num(off.attrs.y),
    w: num(ext.attrs.cx),
    h: num(ext.attrs.cy),
    rot: num(node.attrs.rot) / 60000,
  };
}

function groupTransform(xfrm: XNode | undefined, parent: Transform): Transform {
  const box = readXfrm(xfrm);
  const chOff = child(xfrm, 'chOff');
  const chExt = child(xfrm, 'chExt');
  if (!box || !chOff || !chExt) return parent;
  const cx = num(chOff.attrs.x);
  const cy = num(chOff.attrs.y);
  const sx = num(chExt.attrs.cx) > 0 ? box.w / num(chExt.attrs.cx) : 1;
  const sy = num(chExt.attrs.cy) > 0 ? box.h / num(chExt.attrs.cy) : 1;
  return (inner) =>
    parent({
      x: box.x + (inner.x - cx) * sx,
      y: box.y + (inner.y - cy) * sy,
      w: inner.w * sx,
      h: inner.h * sy,
      rot: inner.rot + box.rot,
    });
}

function toCanvas(box: Box, ctx: SlideContext) {
  return {
    x: Math.round(ctx.offsetX + box.x * ctx.scale),
    y: Math.round(ctx.offsetY + box.y * ctx.scale),
    width: Math.max(1, Math.round(box.w * ctx.scale)),
    height: Math.max(1, Math.round(box.h * ctx.scale)),
    rotation: Math.round((((box.rot % 360) + 540) % 360) - 180),
  };
}

// ---------------------------------------------------------------------------------------------
// Placeholders and text-style inheritance

interface Placeholder {
  type: string;
  idx: string | undefined;
}

function placeholderOf(shape: XNode): Placeholder | null {
  const nv = shape.children.find((entry) => /^nv\w*Pr$/.test(local(entry.name)));
  const ph = path(nv, 'nvPr', 'ph');
  if (!ph) return null;
  return { type: ph.attrs.type ?? (ph.attrs.idx !== undefined ? 'body' : 'body'), idx: ph.attrs.idx };
}

function placeholderFamily(type: string): 'title' | 'body' | 'other' {
  if (type === 'title' || type === 'ctrTitle') return 'title';
  if (type === 'body' || type === 'subTitle' || type === 'obj') return 'body';
  return 'other';
}

/** Finds the matching placeholder shape on a layout or master. */
function findPlaceholder(tree: XNode | undefined, ph: Placeholder, byTypeOnly = false): XNode | undefined {
  const shapes = descendants(tree, 'sp');
  if (!byTypeOnly && ph.idx !== undefined) {
    const match = shapes.find((shape) => placeholderOf(shape)?.idx === ph.idx);
    if (match) return match;
  }
  const exact = shapes.find((shape) => placeholderOf(shape)?.type === ph.type);
  if (exact) return exact;
  const family = placeholderFamily(ph.type);
  if (family === 'other') return undefined;
  return shapes.find((shape) => {
    const other = placeholderOf(shape);
    return other ? placeholderFamily(other.type) === family : false;
  });
}

interface RunStyle {
  size?: number; // points
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  font?: string;
  color?: Rgba;
  /** Letter spacing in points. */
  spacing?: number;
}

interface ParaStyle {
  align?: 'left' | 'center' | 'right';
  bullet?: string | null; // null = explicitly none
  autoNumber?: string;
  lineSpacing?: number; // multiple of single spacing
}

/** Style sources for one text body, strongest first (lstStyle levels, then the master's text styles). */
interface StyleChain {
  levels: Array<XNode | undefined>[]; // per source: lvl1pPr..lvl9pPr nodes
  styleColor?: Rgba;
}

function levelsOf(list: XNode | undefined): Array<XNode | undefined> {
  const levels: Array<XNode | undefined> = [];
  for (let level = 1; level <= 9; level += 1) levels.push(child(list, `lvl${level}pPr`));
  return levels;
}

function readRunProps(node: XNode | undefined, ctx: SlideContext, theme: Theme, into: RunStyle) {
  if (!node) return;
  if (into.size === undefined && node.attrs.sz) into.size = num(node.attrs.sz) / 100;
  if (into.bold === undefined && node.attrs.b !== undefined) into.bold = node.attrs.b === '1' || node.attrs.b === 'true';
  if (into.italic === undefined && node.attrs.i !== undefined) into.italic = node.attrs.i === '1' || node.attrs.i === 'true';
  if (into.underline === undefined && node.attrs.u !== undefined) into.underline = node.attrs.u !== 'none';
  if (into.spacing === undefined && node.attrs.spc !== undefined) into.spacing = num(node.attrs.spc) / 100;
  if (into.font === undefined) {
    const latin = child(node, 'latin')?.attrs.typeface;
    if (latin) into.font = latin === '+mj-lt' ? theme.majorFont : latin === '+mn-lt' ? theme.minorFont : latin;
  }
  if (into.color === undefined) {
    const fill = child(node, 'solidFill');
    const color = fill ? firstColor(fill, ctx) : null;
    if (color) into.color = color;
  }
}

function readParaProps(node: XNode | undefined, into: ParaStyle) {
  if (!node) return;
  if (into.align === undefined && node.attrs.algn) {
    const algn = node.attrs.algn;
    into.align = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : 'left';
  }
  if (into.bullet === undefined) {
    if (child(node, 'buNone')) into.bullet = null;
    else if (child(node, 'buChar')) into.bullet = child(node, 'buChar')!.attrs.char || '•';
    else if (child(node, 'buAutoNum')) {
      into.bullet = '#';
      into.autoNumber = child(node, 'buAutoNum')!.attrs.type ?? 'arabicPeriod';
    }
  }
  if (into.lineSpacing === undefined) {
    const pct = path(node, 'lnSpc', 'spcPct');
    if (pct) into.lineSpacing = num(pct.attrs.val, 100000) / 100000;
  }
}

function bulletText(style: ParaStyle, counter: number): string {
  if (!style.bullet) return '';
  if (style.bullet !== '#') {
    const char = style.bullet;
    // Symbol/Wingdings private-use bullets don't exist in regular fonts.
    return /[\uf000-\uf0ff]/.test(char) || char === '§' || char === 'Ø' || char === 'ü' ? '• ' : `${char} `;
  }
  const type = style.autoNumber ?? 'arabicPeriod';
  const letter = (n: number) => String.fromCharCode(96 + (((n - 1) % 26) + 1));
  const roman = (n: number) => {
    const table: Array<[number, string]> = [
      [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
      [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
    ];
    let rest = n;
    let out = '';
    for (const [value, glyph] of table) while (rest >= value) { out += glyph; rest -= value; }
    return out;
  };
  let label = String(counter);
  if (type.startsWith('alphaLc')) label = letter(counter);
  else if (type.startsWith('alphaUc')) label = letter(counter).toUpperCase();
  else if (type.startsWith('romanLc')) label = roman(counter);
  else if (type.startsWith('romanUc')) label = roman(counter).toUpperCase();
  if (type.endsWith('ParenBoth')) return `(${label}) `;
  if (type.endsWith('ParenR')) return `${label}) `;
  return `${label}. `;
}

const SERIF_FONTS = /times|georgia|cambria|garamond|baskerville|palatino|book antiqua|century|bodoni|didot|serif$|minion|caslon/i;
const MONO_FONTS = /consolas|courier|mono|menlo/i;

export function fontStack(font: string): string {
  const clean = font.replace(/["\\]/g, '').trim() || 'Calibri';
  const generic = MONO_FONTS.test(clean)
    ? 'Consolas, "Courier New", monospace'
    : SERIF_FONTS.test(clean)
      ? 'Georgia, "Times New Roman", serif'
      : '"Segoe UI", system-ui, sans-serif';
  return `"${clean}", ${generic}`;
}

// ---------------------------------------------------------------------------------------------
// Slide building

interface Layers {
  slide: XNode;
  slidePart: string;
  layout?: XNode;
  layoutPart?: string;
  master?: XNode;
  masterPart?: string;
  presentation: XNode | null;
}

interface Collected {
  elements: SlideElement[];
  unsupported: Set<string>;
  images: Map<string, PptxImage>;
  title: string;
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
};

function pictureRef(ctx: SlideContext, part: string, rId: string, out: Collected): string | null {
  const rel = ctx.pkg.rels(part).get(rId);
  if (!rel || rel.external) {
    out.unsupported.add('a linked (not embedded) picture');
    return null;
  }
  const ext = posix.extname(rel.target).slice(1).toLowerCase();
  const mime = IMAGE_TYPES[ext];
  if (!mime) {
    out.unsupported.add(ext === 'emf' || ext === 'wmf' ? 'Windows metafile art (EMF/WMF)' : `a .${ext || 'unknown'} picture`);
    return null;
  }
  if (!out.images.has(rel.target)) {
    const data = ctx.pkg.data(rel.target);
    if (!data) return null;
    out.images.set(rel.target, { path: rel.target, mime, data });
  }
  return `${PPTX_MEDIA_PREFIX}${rel.target}`;
}

function textChain(shape: XNode, ph: Placeholder | null, layers: Layers, ctx: SlideContext): StyleChain {
  const levels: Array<Array<XNode | undefined>> = [levelsOf(path(shape, 'txBody', 'lstStyle'))];
  const master = path(layers.master, 'cSld', 'spTree');
  const layout = path(layers.layout, 'cSld', 'spTree');
  let styleColor: Rgba | undefined;
  if (ph) {
    const layoutPh = findPlaceholder(layout, ph);
    if (layoutPh) levels.push(levelsOf(path(layoutPh, 'txBody', 'lstStyle')));
    const masterPh = findPlaceholder(master, layoutPh ? placeholderOf(layoutPh) ?? ph : ph, true);
    if (masterPh) levels.push(levelsOf(path(masterPh, 'txBody', 'lstStyle')));
    const txStyles = path(layers.master, 'txStyles');
    const family = placeholderFamily(ph.type);
    levels.push(levelsOf(child(txStyles, family === 'title' ? 'titleStyle' : family === 'body' ? 'bodyStyle' : 'otherStyle')));
  } else {
    const fontRef = path(shape, 'style', 'fontRef');
    styleColor = firstColor(fontRef, ctx) ?? undefined;
    levels.push(levelsOf(child(child(layers.presentation, 'presentation'), 'defaultTextStyle')));
    levels.push(levelsOf(path(layers.master, 'txStyles', 'otherStyle')));
  }
  return { levels, styleColor };
}

/** Body properties (insets, anchor, autofit) from the shape, then its layout and master placeholders. */
function bodyProps(shape: XNode, ph: Placeholder | null, layers: Layers): XNode[] {
  const list: XNode[] = [];
  const own = path(shape, 'txBody', 'bodyPr');
  if (own) list.push(own);
  if (ph) {
    const layoutPh = findPlaceholder(path(layers.layout, 'cSld', 'spTree'), ph);
    const layoutBody = path(layoutPh, 'txBody', 'bodyPr');
    if (layoutBody) list.push(layoutBody);
    const masterPh = findPlaceholder(path(layers.master, 'cSld', 'spTree'), layoutPh ? placeholderOf(layoutPh) ?? ph : ph, true);
    const masterBody = path(masterPh, 'txBody', 'bodyPr');
    if (masterBody) list.push(masterBody);
  }
  return list;
}

function bodyAttr(bodies: XNode[], name: string): string | undefined {
  for (const body of bodies) if (body.attrs[name] !== undefined) return body.attrs[name];
  return undefined;
}

interface TextResult {
  text: string;
  style: RunStyle;
  align: 'left' | 'center' | 'right';
  lineSpacing: number;
}

function readText(shape: XNode, ph: Placeholder | null, layers: Layers, ctx: SlideContext): TextResult | null {
  const body = child(shape, 'txBody');
  if (!body) return null;
  const chain = textChain(shape, ph, layers, ctx);
  const lines: string[] = [];
  const weights = new Map<string, { style: RunStyle; chars: number }>();
  let align: TextResult['align'] | undefined;
  let lineSpacing: number | undefined;
  const counters: number[] = [];

  for (const paragraph of kids(body, 'p')) {
    const pPr = child(paragraph, 'pPr');
    const level = Math.min(8, Math.max(0, num(pPr?.attrs.lvl)));
    const paraStyle: ParaStyle = {};
    readParaProps(pPr, paraStyle);
    for (const source of chain.levels) readParaProps(source[level], paraStyle);

    let text = '';
    const runs = paragraph.children.filter((entry) => ['r', 'br', 'fld'].includes(local(entry.name)));
    for (const run of runs) {
      if (local(run.name) === 'br') {
        text += '\n';
        continue;
      }
      const runText = descendants(run, 't').map((node) => decodeEntities(node.text)).join('');
      text += runText;
      if (!runText.trim()) continue;
      const style: RunStyle = {};
      readRunProps(child(run, 'rPr'), ctx, ctx.theme, style);
      readRunProps(child(pPr, 'defRPr'), ctx, ctx.theme, style);
      chain.levels.forEach((source, sourceIndex) => {
        // A shape's own style color (fontRef) beats the deck-wide defaults but not its own list style.
        if (sourceIndex === 1 && style.color === undefined && chain.styleColor) style.color = chain.styleColor;
        readRunProps(child(source[level], 'defRPr'), ctx, ctx.theme, style);
      });
      if (style.color === undefined && chain.styleColor) style.color = chain.styleColor;
      const key = JSON.stringify(style);
      const entry = weights.get(key) ?? { style, chars: 0 };
      entry.chars += runText.length;
      weights.set(key, entry);
    }

    counters.length = level + 1;
    if (text.trim()) {
      if (paraStyle.bullet === '#') counters[level] = (counters[level] ?? 0) + 1;
      const indent = level > 0 && paraStyle.bullet ? '    '.repeat(level) : '';
      lines.push(`${indent}${bulletText(paraStyle, counters[level] ?? 1)}${text}`);
      align ??= paraStyle.align;
      lineSpacing ??= paraStyle.lineSpacing;
    } else {
      lines.push(text);
    }
  }

  while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop();
  while (lines.length > 0 && !lines[0]!.trim()) lines.shift();
  const text = lines.join('\n');
  if (!text.trim()) return null;
  const dominant = [...weights.values()].sort((a, b) => b.chars - a.chars)[0]?.style ?? {};
  return { text, style: dominant, align: align ?? 'left', lineSpacing: lineSpacing ?? 1 };
}

const SUPPORTED_GEOMETRY = new Set(['rect', 'roundRect', 'ellipse', 'snipRoundRect', 'round2SameRect', 'flowChartProcess', 'flowChartAlternateProcess', 'flowChartConnector', 'line', 'straightConnector1']);

function handleShape(shape: XNode, transform: Transform, layers: Layers, ctx: SlideContext, part: string, out: Collected) {
  const ph = placeholderOf(shape);
  // Placeholders with no text on the slide are layout prompts ("Click to add title"); skip them.
  const spPr = child(shape, 'spPr');
  let xfrm = readXfrm(child(spPr, 'xfrm'));
  if (!xfrm && ph) {
    const layoutPh = findPlaceholder(path(layers.layout, 'cSld', 'spTree'), ph);
    xfrm = readXfrm(path(layoutPh, 'spPr', 'xfrm'));
    if (!xfrm) {
      const masterPh = findPlaceholder(path(layers.master, 'cSld', 'spTree'), layoutPh ? placeholderOf(layoutPh) ?? ph : ph, true);
      xfrm = readXfrm(path(masterPh, 'spPr', 'xfrm'));
    }
  }
  if (!xfrm) return;
  const box = toCanvas(transform(xfrm), ctx);
  const xfrmNode = child(spPr, 'xfrm');
  const geometry = path(spPr, 'prstGeom')?.attrs.prst ?? (child(spPr, 'custGeom') ? 'custom' : 'rect');

  let fill = readFill(spPr, ctx, part);
  if (!fill && !ph) fill = styleRefFill(path(shape, 'style', 'fillRef'), ctx, part);
  const line = child(spPr, 'ln');
  let lineFill = line ? readFill(line, ctx, part) : null;
  if (!lineFill && !ph && !(line && child(line, 'noFill'))) {
    const lnRef = path(shape, 'style', 'lnRef');
    const refColor = lnRef && num(lnRef.attrs.idx) > 0 ? firstColor(lnRef, ctx) : null;
    if (refColor) lineFill = { kind: 'color', color: refColor };
  }
  const lineWidth = line?.attrs.w ? Math.max(1, Math.round(num(line.attrs.w) * ctx.scale)) : 2;
  const lineColor = lineFill?.kind === 'color' ? lineFill.color : null;

  const text = readText(shape, ph, layers, ctx);
  const radius = Math.round(Math.min(box.width, box.height) * (geometry === 'roundRect' ? 0.1667 : 0));
  const fillColor =
    fill?.kind === 'color' || fill?.kind === 'pattern'
      ? fill.color
      : fill?.kind === 'gradient'
        ? fill.mid
        : null;
  if (fill?.kind === 'gradient') out.unsupported.add('a gradient-filled shape (shown as a solid color)');

  const visibleFill = Boolean(fillColor && fillColor.a > 0);
  const visibleLine = Boolean(lineColor && lineColor.a > 0 && line && !child(line, 'noFill'));

  // Straight lines and connectors → a thin rectangle along the line.
  if (geometry === 'line' || geometry === 'straightConnector1' || local(shape.name) === 'cxnSp') {
    if (!visibleLine) return;
    const horizontal = box.height <= box.width;
    out.elements.push(
      createShapeElement({
        ...box,
        ...(horizontal
          ? { y: Math.round(box.y + box.height / 2 - lineWidth / 2), height: lineWidth }
          : { x: Math.round(box.x + box.width / 2 - lineWidth / 2), width: lineWidth }),
        shape: 'rect',
        fill: cssColor(lineColor!),
        stroke: 'transparent',
        strokeWidth: 0,
        borderRadius: 0,
      }),
    );
    if (box.width > 4 && box.height > 4 && box.rotation === 0) out.unsupported.add('a diagonal line');
    return;
  }

  if (fill?.kind === 'picture') {
    const mediaId = pictureRef(ctx, part, fill.rId, out);
    if (mediaId) out.elements.push(imageElement(mediaId, box, fill.crop, geometry === 'ellipse' ? 'circle' : geometry === 'roundRect' ? 'rounded' : 'none'));
  }

  const supportedGeometry = SUPPORTED_GEOMETRY.has(geometry);
  if ((visibleFill || visibleLine) && !supportedGeometry) {
    out.unsupported.add(geometry === 'custom' ? 'a freeform drawing' : `a "${geometry}" shape`);
  }

  // Text in a plain rectangle carries the fill itself; anything else gets its own shape element.
  const textCarriesFill = Boolean(text) && (geometry === 'rect' || geometry === 'roundRect') && !visibleLine;
  if ((visibleFill || visibleLine) && supportedGeometry && !textCarriesFill) {
    out.elements.push(
      createShapeElement({
        ...box,
        shape: geometry === 'ellipse' || geometry === 'flowChartConnector' ? 'ellipse' : 'rect',
        fill: visibleFill ? cssColor(fillColor!) : 'transparent',
        stroke: visibleLine ? cssColor(lineColor!) : 'transparent',
        strokeWidth: visibleLine ? lineWidth : 0,
        borderRadius: radius,
      }),
    );
  }

  if (!text) return;
  if (ph && (ph.type === 'title' || ph.type === 'ctrTitle') && !out.title) out.title = text.text.split('\n')[0]!.trim();
  const bodies = bodyProps(shape, ph, layers);
  const anchor = bodyAttr(bodies, 'anchor') ?? 't';
  const autofit = bodies.map((entry) => child(entry, 'normAutofit')).find(Boolean);
  const fontScale = autofit?.attrs.fontScale ? num(autofit.attrs.fontScale, 100000) / 100000 : 1;
  const spacingReduction = autofit?.attrs.lnSpcReduction ? num(autofit.attrs.lnSpcReduction) / 100000 : 0;
  const leftInset = num(bodyAttr(bodies, 'lIns'), 91440);
  const isVertical = (bodyAttr(bodies, 'vert') ?? 'horz') !== 'horz';
  if (isVertical) out.unsupported.add('vertical text');

  const sizePt = text.style.size ?? (ph && placeholderFamily(ph.type) === 'title' ? 44 : 18);
  const fontSize = Math.max(6, Math.round(sizePt * EMU_PER_POINT * ctx.scale * fontScale));
  const font = text.style.font ?? (ph && placeholderFamily(ph.type) === 'title' ? ctx.theme.majorFont : ctx.theme.minorFont);
  const color = text.style.color ?? resolveColorNode({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [], text: '' }, ctx)!;
  const flipH = xfrmNode?.attrs.flipH === '1';
  if (flipH && box.rotation !== 0) out.unsupported.add('flipped text');

  const element: TextElement = createTextElement({
    ...box,
    text: text.text,
    fontFamily: fontStack(font),
    fontSize,
    fontWeight: text.style.bold ? 700 : 400,
    italic: Boolean(text.style.italic),
    underline: Boolean(text.style.underline),
    color: cssColor(color),
    align: text.align,
    verticalAlign: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top',
    // PowerPoint's "single" spacing is about 1.2× the font size.
    lineHeight: Math.round(Math.max(0.7, 1.2 * text.lineSpacing * (1 - spacingReduction)) * 100) / 100,
    letterSpacing: text.style.spacing ? Math.round(text.style.spacing * EMU_PER_POINT * ctx.scale * 10) / 10 : 0,
    shadow: { x: 0, y: 0, blur: 0, color: 'transparent' },
    padding: Math.max(0, Math.round(leftInset * ctx.scale)),
    backgroundColor: textCarriesFill && visibleFill ? cssColor(fillColor!) : 'transparent',
    borderRadius: textCarriesFill ? radius : 0,
    autoFit: true,
  });
  out.elements.push(element);
}

function imageElement(mediaId: string, box: ReturnType<typeof toCanvas>, crop: Crop, mask: ImageElement['maskShape'] = 'none'): ImageElement {
  return createImageElement(mediaId, {
    ...box,
    fit: 'cover',
    cropTop: crop.top,
    cropRight: crop.right,
    cropBottom: crop.bottom,
    cropLeft: crop.left,
    maskShape: mask,
  });
}

function handlePicture(pic: XNode, transform: Transform, layers: Layers, ctx: SlideContext, part: string, out: Collected) {
  let xfrm = readXfrm(path(pic, 'spPr', 'xfrm'));
  const ph = placeholderOf(pic);
  if (!xfrm && ph) xfrm = readXfrm(path(findPlaceholder(path(layers.layout, 'cSld', 'spTree'), ph), 'spPr', 'xfrm'));
  if (!xfrm) return;
  const nvPr = path(pic, 'nvPicPr', 'nvPr');
  if (child(nvPr, 'videoFile') || child(nvPr, 'audioFile') || descendants(nvPr, 'media').length > 0) {
    out.unsupported.add(child(nvPr, 'audioFile') ? 'audio' : 'video');
  }
  const blipFill = child(pic, 'blipFill');
  const fill = readFill({ name: 'wrap', attrs: {}, children: blipFill ? [blipFill] : [], text: '' }, ctx, part);
  if (fill?.kind !== 'picture') return;
  const mediaId = pictureRef(ctx, part, fill.rId, out);
  if (!mediaId) return;
  const geometry = path(pic, 'spPr', 'prstGeom')?.attrs.prst;
  out.elements.push(
    imageElement(mediaId, toCanvas(transform(xfrm), ctx), fill.crop, geometry === 'ellipse' ? 'circle' : geometry === 'roundRect' ? 'rounded' : 'none'),
  );
}

function handleGraphicFrame(frame: XNode, transform: Transform, layers: Layers, ctx: SlideContext, out: Collected) {
  const data = path(frame, 'graphic', 'graphicData');
  const uri = data?.attrs.uri ?? '';
  const xfrm = readXfrm(child(frame, 'xfrm'));
  if (uri.endsWith('/table')) {
    out.unsupported.add('a table');
    if (!xfrm) return;
    // Keep the table's words as tab-separated rows so nothing is lost.
    const rows = descendants(data, 'tr').map((row) =>
      kids(row, 'tc')
        .map((cell) => descendants(cell, 't').map((node) => decodeEntities(node.text)).join('').trim())
        .join('\t'),
    );
    const text = rows.join('\n').trim();
    if (!text) return;
    const box = toCanvas(transform(xfrm), ctx);
    const color = resolveColorNode({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [], text: '' }, ctx)!;
    out.elements.push(
      createTextElement({
        ...box,
        text,
        fontFamily: fontStack(ctx.theme.minorFont),
        fontSize: Math.max(10, Math.round(18 * EMU_PER_POINT * ctx.scale)),
        fontWeight: 400,
        color: cssColor(color),
        align: 'left',
        verticalAlign: 'top',
        lineHeight: 1.3,
        shadow: { x: 0, y: 0, blur: 0, color: 'transparent' },
        padding: 0,
        autoFit: true,
      }),
    );
    return;
  }
  if (uri.endsWith('/chart') || uri.includes('chartex')) out.unsupported.add('a chart');
  else if (uri.endsWith('/diagram')) out.unsupported.add('SmartArt');
  else if (uri.endsWith('/ole')) out.unsupported.add('an embedded object');
  else out.unsupported.add('an embedded graphic');
  void layers;
}

function walkTree(nodes: XNode[], transform: Transform, layers: Layers, ctx: SlideContext, part: string, out: Collected) {
  for (const node of unwrapAlternate(nodes)) {
    switch (local(node.name)) {
      case 'sp':
      case 'cxnSp':
        handleShape(node, transform, layers, ctx, part, out);
        break;
      case 'pic':
        handlePicture(node, transform, layers, ctx, part, out);
        break;
      case 'grpSp':
        walkTree(node.children, groupTransform(path(node, 'grpSpPr', 'xfrm'), transform), layers, ctx, part, out);
        break;
      case 'graphicFrame':
        handleGraphicFrame(node, transform, layers, ctx, out);
        break;
      case 'contentPart':
        out.unsupported.add('ink drawing');
        break;
      default:
        break;
    }
  }
}

/** Non-placeholder art on the layout and master (logos, bars) shows behind the slide's own content. */
function inheritedArt(tree: XNode | undefined): XNode[] {
  return (tree?.children ?? []).filter((node) => {
    const name = local(node.name);
    if (!['sp', 'pic', 'grpSp', 'cxnSp', 'AlternateContent', 'graphicFrame'].includes(name)) return false;
    return !placeholderOf(node);
  });
}

function readBackground(layers: Layers, ctx: SlideContext, out: Collected): SlideBackground {
  const sources: Array<[XNode | undefined, string | undefined]> = [
    [layers.slide, layers.slidePart],
    [layers.layout, layers.layoutPart],
    [layers.master, layers.masterPart],
  ];
  for (const [root, part] of sources) {
    const bg = path(root, 'cSld', 'bg');
    if (!bg || !part) continue;
    const fill = child(bg, 'bgPr') ? readFill(child(bg, 'bgPr'), ctx, part) : styleRefFill(child(bg, 'bgRef'), ctx, part);
    if (!fill) continue;
    switch (fill.kind) {
      case 'none':
        return { type: 'color', color: '#ffffff' };
      case 'color':
      case 'pattern':
        return { type: 'color', color: cssColor({ ...fill.color, a: 1 }) };
      case 'gradient':
        return { type: 'gradient', angle: fill.angle, start: cssColor(fill.start), end: cssColor(fill.end) };
      case 'picture': {
        const mediaId = pictureRef(ctx, part, fill.rId, out);
        if (mediaId) return { type: 'media', mediaId, fit: 'cover' };
        break;
      }
    }
  }
  return { type: 'color', color: '#ffffff' };
}

function readNotes(pkg: Package, slidePart: string): string {
  const rel = pkg.relOfType(slidePart, '/notesSlide');
  if (!rel) return '';
  const root = pkg.xml(rel.target);
  const shapes = descendants(root ?? undefined, 'sp');
  const body = shapes.find((shape) => placeholderOf(shape)?.type === 'body');
  if (!body) return '';
  return kids(child(body, 'txBody'), 'p')
    .map((paragraph) =>
      paragraph.children
        .map((run) => (local(run.name) === 'br' ? '\n' : descendants(run, 't').map((node) => decodeEntities(node.text)).join('')))
        .join(''),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function readTransition(slide: XNode): Pick<Slide, 'transition' | 'transitionDuration' | 'autoAdvanceSeconds'> {
  const node = unwrapAlternate(slide.children).find((entry) => local(entry.name) === 'transition');
  if (!node) return { transition: 'cut' };
  const effect = node.children.find((entry) => !['sndAc', 'extLst'].includes(local(entry.name)));
  const name = effect ? local(effect.name) : '';
  const transition: Slide['transition'] = !effect
    ? node.attrs.advTm !== undefined && !node.attrs.spd && !node.attrs.dur
      ? 'cut'
      : 'fade'
    : ['push', 'wipe', 'cover', 'pull', 'split', 'reveal', 'pan', 'conveyor', 'gallery', 'ferris', 'flythrough'].includes(name)
      ? 'slide'
      : ['zoom', 'newsflash', 'warp', 'vortex'].includes(name)
        ? 'zoom'
        : name === 'cut'
          ? 'cut'
          : 'fade';
  const duration = node.attrs.dur
    ? num(node.attrs.dur)
    : node.attrs.spd === 'slow'
      ? 1000
      : node.attrs.spd === 'fast'
        ? 500
        : effect
          ? 750
          : undefined;
  const result: Pick<Slide, 'transition' | 'transitionDuration' | 'autoAdvanceSeconds'> = { transition };
  if (duration !== undefined && transition !== 'cut') result.transitionDuration = Math.min(5000, Math.max(100, Math.round(duration)));
  if (node.attrs.advTm !== undefined) result.autoAdvanceSeconds = Math.max(0, Math.round(num(node.attrs.advTm) / 100) / 10);
  return result;
}

// ---------------------------------------------------------------------------------------------

export function parsePptx(buffer: Buffer, options: { includeHidden?: boolean } = {}): PptxDeck {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
    zip.getEntries();
  } catch {
    throw new PptxImportError('That file is not a valid PowerPoint file.');
  }
  const pkg = new Package(zip);
  const presentationPart = 'ppt/presentation.xml';
  const presentation = pkg.xml(presentationPart);
  if (!presentation) {
    if (pkg.has('word/document.xml') || pkg.has('xl/workbook.xml')) throw new PptxImportError('That is a Word or Excel file, not a PowerPoint file.');
    throw new PptxImportError('That file is not a valid PowerPoint file.');
  }
  const presentationRoot = child(presentation, 'presentation');
  const size = child(presentationRoot, 'sldSz');
  const slideWidth = num(size?.attrs.cx, DEFAULT_SLIDE_WIDTH) || DEFAULT_SLIDE_WIDTH;
  const slideHeight = num(size?.attrs.cy, DEFAULT_SLIDE_HEIGHT) || DEFAULT_SLIDE_HEIGHT;
  const scale = Math.min(CANVAS_WIDTH / slideWidth, CANVAS_HEIGHT / slideHeight);
  const offsetX = (CANVAS_WIDTH - slideWidth * scale) / 2;
  const offsetY = (CANVAS_HEIGHT - slideHeight * scale) / 2;

  // Deck order comes from sldIdLst; fall back to file-name order for odd files.
  const rels = pkg.rels(presentationPart);
  let slideParts = kids(child(presentationRoot, 'sldIdLst'), 'sldId')
    .map((entry) => {
      const rId = Object.entries(entry.attrs).find(([key]) => local(key) === 'id' && key !== 'id')?.[1];
      return rId ? rels.get(rId)?.target : undefined;
    })
    .filter((target): target is string => Boolean(target && pkg.has(target)));
  if (slideParts.length === 0) {
    slideParts = [...new Set([...rels.values()].filter((rel) => rel.type.endsWith('/slide')).map((rel) => rel.target))]
      .filter((target) => pkg.has(target))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.xml$/)?.[1] ?? 0));
  }
  if (slideParts.length === 0) throw new PptxImportError('That PowerPoint file has no slides.');

  const images = new Map<string, PptxImage>();
  const results: PptxSlideResult[] = [];
  let hiddenSkipped = 0;
  const themes = new Map<string, Theme>();

  slideParts.forEach((slidePart, index) => {
    const slideXml = pkg.xml(slidePart);
    const slide = child(slideXml, 'sld');
    if (!slide) return;
    if (slide.attrs.show === '0' && !options.includeHidden) {
      hiddenSkipped += 1;
      return;
    }
    const layoutPart = pkg.relOfType(slidePart, '/slideLayout')?.target;
    const layout = layoutPart ? child(pkg.xml(layoutPart), 'sldLayout') : undefined;
    const masterPart = layoutPart ? pkg.relOfType(layoutPart, '/slideMaster')?.target : undefined;
    const master = masterPart ? child(pkg.xml(masterPart), 'sldMaster') : undefined;
    const themePart = masterPart ? pkg.relOfType(masterPart, '/theme')?.target : undefined;
    const themeKey = themePart ?? '';
    if (!themes.has(themeKey)) themes.set(themeKey, readTheme(pkg, themePart));
    const theme = themes.get(themeKey)!;
    let colorMap = readColorMap(child(master, 'clrMap'), DEFAULT_COLOR_MAP);
    colorMap = readColorMap(child(layout, 'clrMapOvr'), colorMap);
    colorMap = readColorMap(child(slide, 'clrMapOvr'), colorMap);
    const ctx: SlideContext = { pkg, theme, colorMap, scale, offsetX, offsetY };
    const layers: Layers = { slide, slidePart, layout, layoutPart, master, masterPart, presentation };
    const out: Collected = { elements: [], unsupported: new Set(), images, title: '' };

    const background = readBackground(layers, ctx, out);
    // Master and layout art (unless the slide or layout hides it), then the slide's own shapes.
    const showMasterArt = slide.attrs.showMasterSp !== '0';
    if (showMasterArt && master && masterPart && layout?.attrs.showMasterSp !== '0') {
      walkTree(inheritedArt(path(master, 'cSld', 'spTree')), identity, layers, ctx, masterPart, out);
    }
    if (showMasterArt && layout && layoutPart) {
      walkTree(inheritedArt(path(layout, 'cSld', 'spTree')), identity, layers, ctx, layoutPart, out);
    }
    walkTree(path(slide, 'cSld', 'spTree')?.children ?? [], identity, layers, ctx, slidePart, out);

    const name = path(slide, 'cSld')?.attrs.name;
    const label = (out.title || name || `Slide ${index + 1}`).replace(/\s+/g, ' ').trim().slice(0, 120);
    results.push({
      number: index + 1,
      unsupported: [...out.unsupported],
      slide: createSlide('midnight', {
        label,
        background,
        elements: out.elements,
        notes: readNotes(pkg, slidePart),
        inheritBackground: false,
        ...readTransition(slide),
      }),
    });
  });

  return { slides: results, images, hiddenSkipped, slideWidth, slideHeight };
}

/** Replaces `pptx-media:` references with stored media ids. */
export function remapPptxMedia(slide: Slide, ids: Map<string, string>): Slide {
  const swap = (value: string) => (value.startsWith(PPTX_MEDIA_PREFIX) ? ids.get(value.slice(PPTX_MEDIA_PREFIX.length)) ?? '' : value);
  const background =
    slide.background.type === 'media' ? { ...slide.background, mediaId: swap(slide.background.mediaId) } : slide.background;
  const elements = slide.elements
    .map((element) => (element.type === 'image' ? { ...element, mediaId: swap(element.mediaId) } : element))
    .filter((element) => element.type !== 'image' || element.mediaId);
  return {
    ...slide,
    background: background.type === 'media' && !background.mediaId ? { type: 'color', color: '#000000' } : background,
    elements,
  };
}

/** Width and height of a PNG, JPEG or GIF, or zeros when unknown. */
export function imageDimensions(data: Buffer): { width: number; height: number } {
  if (data.length >= 24 && data.toString('ascii', 1, 4) === 'PNG') return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (data.length >= 10 && data.toString('ascii', 0, 3) === 'GIF') return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = data[offset + 1]!;
      const length = data.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: data.readUInt16BE(offset + 7), height: data.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return { width: 0, height: 0 };
}

