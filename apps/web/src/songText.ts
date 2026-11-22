import type { Song, SongSection } from '@anthem/shared';
import { newId } from '@anthem/shared';

/** Lines that read as a section heading even without [brackets]. */
const BARE_HEADING =
  /^(verse|chorus|pre-?chorus|bridge|tag|intro|outro|ending|interlude|refrain|vamp|instrumental|blank(?: slide)?)(\s*\d+)?\s*:?\s*$/i;

/** Song sections as plain text: a [Label] line starts each section. */
export function songToPlainText(song: Pick<Song, 'sections'>): string {
  return song.sections
    .map((section) => `[${section.label || 'Section'}]\n${section.text.replace(/\s+$/, '')}`)
    .join('\n\n');
}

/**
 * Parses plain text back into sections. Sections keep their id (and chord
 * charts) when a label is unchanged, so arrangements stay intact. The
 * arrangement drops removed sections and appends brand-new ones.
 */
export function songFromPlainText(text: string, song: Pick<Song, 'sections' | 'arrangement'>): Pick<Song, 'sections' | 'arrangement'> {
  const parsed: Array<{ label: string; lines: string[] }> = [];
  const lines = text.replace(/\r/g, '').split('\n');
  lines.forEach((raw, index) => {
    const line = raw.replace(/\s+$/, '');
    const bracket = /^\s*\[([^\]]{1,60})\]\s*$/.exec(line);
    // A bare word like "Chorus" only counts as a heading on its own paragraph start
    // (first line, or after a blank line) with lyrics right below it; otherwise it's a lyric.
    const startsParagraph = index === 0 || !lines[index - 1]!.trim();
    const hasLyricsBelow = Boolean(lines[index + 1]?.trim()) && !/^\s*\[/.test(lines[index + 1] ?? '');
    const bare =
      !bracket && startsParagraph && hasLyricsBelow && BARE_HEADING.test(line.trim()) ? line.trim().replace(/:$/, '') : null;
    if (bracket || bare) {
      parsed.push({ label: (bracket ? bracket[1]! : bare!).trim(), lines: [] });
      return;
    }
    if (parsed.length === 0) {
      if (!line.trim()) return;
      parsed.push({ label: 'Verse 1', lines: [] });
    }
    parsed[parsed.length - 1]!.lines.push(line);
  });

  const unused = [...song.sections];
  const sections: SongSection[] = parsed.map((entry) => {
    while (entry.lines.length && !entry.lines[0]!.trim()) entry.lines.shift();
    while (entry.lines.length && !entry.lines[entry.lines.length - 1]!.trim()) entry.lines.pop();
    const matchIndex = unused.findIndex((section) => section.label.trim().toLowerCase() === entry.label.toLowerCase());
    const previous = matchIndex >= 0 ? unused.splice(matchIndex, 1)[0]! : null;
    return {
      id: previous?.id ?? newId(),
      label: entry.label,
      text: entry.lines.join('\n'),
      chords: previous?.chords ?? '',
    };
  });

  const ids = new Set(sections.map((section) => section.id));
  const previousIds = new Set(song.sections.map((section) => section.id));
  const kept = (song.arrangement ?? []).filter((id) => ids.has(id));
  const added = sections.filter((section) => !previousIds.has(section.id)).map((section) => section.id);
  const arrangement = kept.length > 0 ? [...kept, ...added] : sections.map((section) => section.id);
  return { sections, arrangement };
}
