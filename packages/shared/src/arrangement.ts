import { createSlide } from './defaults.js';
import type { Slide, Song, SongSection } from './types.js';

/**
 * ProPresenter-style song structure: slides belong to labeled groups
 * (Verse 1, Chorus, Bridge…), and an arrangement is an ordered list of group
 * ids. Repeats are allowed, and a song can keep several named arrangements.
 */
export interface SongArrangement {
  id: string;
  name: string;
  order: string[];
}

export interface SongGroup {
  id: string;
  label: string;
}

const GROUP_COLORS: Array<[RegExp, string]> = [
  [/^pre[\s-]?chorus/i, '#f59e0b'],
  [/^chorus|^refrain/i, '#ef4444'],
  [/^verse/i, '#3b82f6'],
  [/^bridge/i, '#a855f7'],
  [/^tag|^vamp/i, '#10b981'],
  [/^intro|^outro|^ending|^interlude|^instrumental/i, '#64748b'],
  [/^blank/i, '#111827'],
  [/^background/i, '#0ea5e9'],
];

/** A consistent color for a group label (Verse = blue, Chorus = red…). */
export function groupColor(label: string): string {
  const clean = label.trim();
  for (const [pattern, color] of GROUP_COLORS) if (pattern.test(clean)) return color;
  // Anything else gets a stable color from its name.
  let hash = 0;
  for (const char of clean.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ['#ec4899', '#14b8a6', '#eab308', '#6366f1', '#f97316'][hash % 5]!;
}

/** Short chip text: "Verse 1" → "V1", "Chorus" → "C", "Pre-Chorus" → "PC". */
export function groupShortLabel(label: string): string {
  const clean = label.trim();
  const number = /(\d+)\s*$/.exec(clean)?.[1] ?? '';
  const words = clean.replace(/\d+\s*$/, '').trim().split(/[\s-]+/).filter(Boolean);
  const letters = words.map((word) => word[0]!.toUpperCase()).join('').slice(0, 2);
  return `${letters || '•'}${number}`;
}

/** Every arrangement of a song; the plain `arrangement` order becomes "Default". */
export function songArrangements(song: Pick<Song, 'sections' | 'arrangement'> & { arrangements?: SongArrangement[] }): SongArrangement[] {
  const known = new Set(song.sections.map((section) => section.id));
  const clean = (order: string[]) => order.filter((id) => known.has(id));
  const list = (song.arrangements ?? [])
    .filter((entry) => entry && typeof entry.id === 'string')
    .map((entry) => {
      const order = clean(entry.order ?? []);
      // An empty order means the song's natural order.
      return { id: entry.id, name: entry.name || 'Arrangement', order: order.length > 0 ? order : song.sections.map((section) => section.id) };
    });
  if (list.length > 0) return list;
  const order = clean(song.arrangement ?? []);
  return [{ id: 'default', name: 'Default', order: order.length > 0 ? order : song.sections.map((section) => section.id) }];
}

export function normalizeSongArrangements(value: unknown, sections: SongSection[]): SongArrangement[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(sections.map((section) => section.id));
  const seen = new Set<string>();
  return value
    .slice(0, 20)
    .map((raw, index) => {
      const entry = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      let id = typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 64) : `arr-${index + 1}`;
      if (seen.has(id)) id = `${id}-${index}`;
      seen.add(id);
      return {
        id,
        name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 80) : `Arrangement ${index + 1}`,
        order: (Array.isArray(entry.order) ? entry.order : [])
          .filter((sectionId): sectionId is string => typeof sectionId === 'string' && known.has(sectionId))
          .slice(0, 200),
      };
    });
}

function baseSlideId(id: string): string {
  return id.replace(/~\d+$/, '');
}

function baseLabel(slide: Slide): string {
  return slide.label.replace(/\s*\(cont\.\)\s*$/i, '').trim();
}

/** Older slides have no section id: their label ("Verse 1") identifies the group. */
export function labelGroupId(label: string): string {
  return `label:${label.trim().toLowerCase()}`;
}

function sectionOf(slide: Slide, byLabel: Map<string, string>): string | undefined {
  if (slide.sectionId && (byLabel.size === 0 || [...byLabel.values()].includes(slide.sectionId))) return slide.sectionId;
  const label = baseLabel(slide);
  if (!label) return undefined;
  return byLabel.get(label.toLowerCase()) ?? labelGroupId(label);
}

/** The groups a service item's slides belong to, in first-appearance order. */
export function slideGroups(slides: Slide[], sections: SongGroup[] = []): SongGroup[] {
  const byLabel = new Map(sections.map((section) => [section.label.trim().toLowerCase(), section.id]));
  const labels = new Map(sections.map((section) => [section.id, section.label]));
  const groups: SongGroup[] = [];
  const seen = new Set<string>();
  for (const slide of slides) {
    const id = sectionOf(slide, byLabel);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    groups.push({ id, label: labels.get(id) ?? baseLabel(slide) });
  }
  for (const section of sections) {
    if (!seen.has(section.id)) groups.push(section);
  }
  return groups;
}

/** The order of groups the slides currently play in (repeats included). */
export function currentGroupOrder(slides: Slide[], sections: SongGroup[] = []): string[] {
  const byLabel = new Map(sections.map((section) => [section.label.trim().toLowerCase(), section.id]));
  const order: string[] = [];
  let previousGroup: string | undefined;
  let runFirst: string | undefined;
  for (const slide of slides) {
    const id = sectionOf(slide, byLabel);
    if (!id) continue;
    const base = baseSlideId(slide.id);
    // Consecutive slides of one group are one run; the run starts over (a repeat) when the
    // group changes or its first slide comes around again.
    if (id !== previousGroup || base === runFirst) {
      order.push(id);
      runFirst = base;
    }
    previousGroup = id;
  }
  return order;
}

/**
 * Re-orders a song item's slides to an arrangement. Each group's slides keep
 * their design; repeated groups get copies with distinct ids. Slides that
 * belong to no group stay at the end. A "Blank" group with no slides gets an
 * empty slide.
 */
export function arrangeSongSlides(slides: Slide[], order: string[], sections: SongGroup[] = []): Slide[] {
  const byLabel = new Map(sections.map((section) => [section.label.trim().toLowerCase(), section.id]));
  const labels = new Map(sections.map((section) => [section.id, section.label]));
  const blocks = new Map<string, Slide[]>();
  const closed = new Set<string>();
  const loose: Slide[] = [];
  const seenIds = new Set<string>();
  let running: string | undefined;
  for (const slide of slides) {
    const base = baseSlideId(slide.id);
    const id = sectionOf(slide, byLabel);
    // A group's slides are its first run; later runs are repeats and get rebuilt.
    if (running && running !== id) closed.add(running);
    running = id;
    if (seenIds.has(base)) continue;
    seenIds.add(base);
    if (!id) {
      loose.push(slide);
      continue;
    }
    if (closed.has(id)) continue;
    const block = blocks.get(id) ?? [];
    block.push({ ...slide, id: base, sectionId: id });
    blocks.set(id, block);
  }
  const occurrences = new Map<string, number>();
  const result: Slide[] = [];
  for (const sectionId of order) {
    let block = blocks.get(sectionId);
    if (!block || block.length === 0) {
      const label = labels.get(sectionId) ?? (sectionId.startsWith('label:') ? sectionId.slice(6) : '');
      if (!/^blank/i.test(label)) continue;
      block = [createSlide('midnight', { id: `blank-${sectionId}`, label, sectionId, inheritBackground: true, elements: [] })];
      blocks.set(sectionId, block);
    }
    const count = occurrences.get(sectionId) ?? 0;
    occurrences.set(sectionId, count + 1);
    for (const slide of block) result.push(count === 0 ? slide : { ...slide, id: `${slide.id}~${count}` });
  }
  return [...result, ...loose];
}

/**
 * Rebuilds a song item's slides after the song's lyrics change, keeping each
 * group's design (background, fonts, placement) and the item's current order.
 * New groups use the design of the item's first slide.
 */
export function refreshSongSlides(
  slides: Slide[],
  song: Pick<Song, 'sections' | 'arrangement'>,
  paginate: (text: string) => string[][],
): Slide[] {
  const previousGroups = slideGroups(slides, song.sections.map((section) => ({ id: section.id, label: section.label })));
  const order = currentGroupOrder(slides, previousGroups).filter((id) => song.sections.some((section) => section.id === id));
  const fallbackTemplate = slides.find((slide) => slide.elements.some((element) => element.type === 'text')) ?? slides[0];
  const blocks: Slide[] = [];
  for (const section of song.sections) {
    const existing = slides.filter((slide) => (slide.sectionId ?? '') === section.id && !/~\d+$/.test(slide.id));
    const template = existing[0] ?? fallbackTemplate;
    if (!template) continue;
    const pages = paginate(section.text);
    pages.forEach((page, index) => {
      const base = existing[index] ?? template;
      const textElements = base.elements.filter((element) => element.type === 'text');
      const label = index === 0 ? section.label : `${section.label} (cont.)`;
      const oldLabel = base.label.replace(/\s*\(cont\.\)\s*$/i, '').trim().toLowerCase();
      // The lyric box is the largest text element that isn't the section label.
      const main = textElements
        .filter((element) => element.type === 'text' && element.text.trim().toLowerCase() !== oldLabel)
        .reduce<(typeof textElements)[number] | null>((best, element) => (!best || element.width * element.height > best.width * best.height ? element : best), null);
      blocks.push({
        ...base,
        id: existing[index]?.id ?? `${section.id}-p${index}-${Math.random().toString(36).slice(2, 8)}`,
        label,
        sectionId: section.id,
        elements: base.elements.map((element) => {
          if (element.type !== 'text') return element;
          if (element.id === main?.id) return { ...element, text: page.join('\n') };
          if (element.text.trim().toLowerCase() === oldLabel) return { ...element, text: label.toUpperCase() };
          return element;
        }),
      });
    });
  }
  const fullOrder = order.length > 0 ? order : song.arrangement.length > 0 ? song.arrangement : song.sections.map((section) => section.id);
  return arrangeSongSlides(blocks, fullOrder, song.sections.map((section) => ({ id: section.id, label: section.label })));
}

/** What a song service item remembers so its arrangement can change later (even offline). */
export function songItemMeta(song: Pick<Song, 'sections' | 'arrangement'> & { arrangements?: SongArrangement[]; activeArrangementId?: string }) {
  const arrangements = songArrangements(song);
  const active = arrangements.find((entry) => entry.id === song.activeArrangementId) ?? arrangements[0]!;
  return {
    songGroups: song.sections.map((section) => ({ id: section.id, label: section.label })),
    arrangements,
    arrangementId: active.id,
  };
}

// ---------------------------------------------------------------------------------------------
// Plain text for a song item: each song component once (never the playing order). Inside a
// component, a blank line starts a new slide, so the text decides the lyrics and slide breaks.

function mainTextElement(slide: Slide) {
  const label = baseLabel(slide).toLowerCase();
  const texts = slide.elements.filter((element) => element.type === 'text');
  const content = texts.filter((element) => element.type === 'text' && element.text.trim().toLowerCase() !== label);
  return (content.length ? content : texts).reduce<(typeof texts)[number] | null>(
    (best, element) => (!best || element.width * element.height > best.width * best.height ? element : best),
    null,
  );
}

/** One block per song component, slides separated by blank lines. */
export function songItemToText(slides: Slide[], sections: SongGroup[] = []): string {
  // When the source song's components are available, they define the canonical
  // list and order. Slides only supply the current lyrics and slide breaks.
  // This keeps the plain-text editor independent of the playing arrangement,
  // and retains a component even if its service slides are temporarily stale.
  const groups = sections.length > 0 ? sections : slideGroups(slides);
  const byLabel = new Map(sections.map((section) => [section.label.trim().toLowerCase(), section.id]));
  const firstRun = new Map<string, Slide[]>();
  let running: string | undefined;
  const closed = new Set<string>();
  const runFirst = new Map<string, string>();
  for (const slide of slides) {
    const id = sectionOf(slide, byLabel);
    if (running && running !== id) closed.add(running);
    running = id;
    if (!id || closed.has(id)) continue;
    const base = baseSlideId(slide.id);
    // Only the first run of a component counts; a repeat (a copy, or its first slide again) ends it.
    if (/~\d+$/.test(slide.id) || runFirst.get(id) === base) {
      closed.add(id);
      continue;
    }
    if (!runFirst.has(id)) runFirst.set(id, base);
    firstRun.set(id, [...(firstRun.get(id) ?? []), slide]);
  }
  const blocks = groups.map((group) => {
    const pages = (firstRun.get(group.id) ?? []).map((slide) => {
      const main = mainTextElement(slide);
      return main && main.type === 'text' ? main.text.trim() : '';
    });
    return `[${group.label}]\n${pages.join('\n\n')}`.trim();
  });
  const loose = slides.filter((slide) => !sectionOf(slide, byLabel)).map((slide) => {
    const main = mainTextElement(slide);
    return main && main.type === 'text' ? main.text.trim() : '';
  });
  return [...blocks, ...loose.filter(Boolean)].join('\n\n\n');
}

/**
 * Applies edited text to a song item: each [Label] block becomes that
 * component's slides (one per paragraph), keeping each component's design,
 * then the item plays them again in its existing order. New labels become new
 * components (added at the end of the order); labels that disappear are
 * removed from the item.
 */
export function songItemFromText(
  text: string,
  slides: Slide[],
  sections: SongGroup[] = [],
): { slides: Slide[]; groups: SongGroup[] } {
  const groups = slideGroups(slides, sections);
  const byLabel = new Map(groups.map((group) => [group.label.trim().toLowerCase(), group.id]));
  const order = currentGroupOrder(slides, groups);
  const template = slides.find((slide) => mainTextElement(slide)) ?? slides[0] ?? createSlide('midnight');

  // Parse [Label] blocks into paragraphs.
  const parsed: Array<{ label: string; paragraphs: string[] }> = [];
  let current: { label: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const paragraphs = current.lines.join('\n').split(/\n\s*\n/).map((part) => part.replace(/^\s+|\s+$/g, '')).filter(Boolean);
    parsed.push({ label: current.label, paragraphs: paragraphs.length ? paragraphs : [''] });
    current = null;
  };
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const heading = /^\s*\[([^\]]{1,60})\]\s*$/.exec(line);
    if (heading) {
      flush();
      current = { label: heading[1]!.trim(), lines: [] };
    } else {
      if (!current) {
        if (!line.trim()) continue;
        current = { label: groups[0]?.label ?? 'Verse 1', lines: [] };
      }
      current.lines.push(line);
    }
  }
  flush();

  const nextGroups: SongGroup[] = [];
  const blocks: Slide[] = [];
  for (const entry of parsed) {
    const id = byLabel.get(entry.label.toLowerCase()) ?? labelGroupId(entry.label);
    if (nextGroups.some((group) => group.id === id)) continue; // each component once
    nextGroups.push({ id, label: entry.label });
    const existing = slides.filter((slide) => sectionOf(slide, new Map(sections.map((s) => [s.label.trim().toLowerCase(), s.id]))) === id && !/~\d+$/.test(slide.id));
    const design = existing[0] ?? template;
    entry.paragraphs.forEach((paragraph, index) => {
      const base = existing[index] ?? design;
      const main = mainTextElement(base);
      const oldLabel = baseLabel(base).toLowerCase();
      const label = index === 0 ? entry.label : `${entry.label} (cont.)`;
      blocks.push({
        ...base,
        id: existing[index]?.id ?? `${id.replace(/[^a-z0-9-]/gi, '')}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        label,
        sectionId: id,
        elements: base.elements.map((element) => {
          if (element.type !== 'text') return element;
          if (element.id === main?.id) return { ...element, text: paragraph };
          if (oldLabel && element.text.trim().toLowerCase() === oldLabel) return { ...element, text: entry.label.toUpperCase() };
          return element;
        }),
      });
    });
  }
  const keptOrder = order.filter((id) => nextGroups.some((group) => group.id === id));
  const added = nextGroups.map((group) => group.id).filter((id) => !order.includes(id));
  const finalOrder = keptOrder.length ? [...keptOrder, ...added] : nextGroups.map((group) => group.id);
  return { slides: arrangeSongSlides(blocks, finalOrder, nextGroups), groups: nextGroups };
}
