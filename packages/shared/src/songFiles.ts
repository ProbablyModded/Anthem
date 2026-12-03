/**
 * Song files a licensed user downloads from CCLI SongSelect (or other tools) themselves:
 * - SongSelect .usr ("SongSelect Import File": fields separated by /t, lines by /n)
 * - SongSelect lyrics .txt (title, labelled sections, then the CCLI footer)
 * - ChordPro (.cho, .chordpro, .chopro, .crd, or .txt with {directives}): [G]inline chords
 * - Chord-over-lyrics text (a chord line above each lyric line)
 *
 * Each becomes a song: title, author, CCLI number, copyright, key, tempo, and sections whose
 * `text` is the lyrics and `chords` the chord chart (chord lines over lyric lines, in the song's key).
 */
import { isChordLine, parseSectionLabel } from './band.js';
import { isChordToken } from './transpose.js';
import { normalizeCcliNumber, parseCcliCopyright, sanitizeCcliMeta, type CcliSongMeta } from './ccli.js';

export interface ImportedSongSection {
  label: string;
  text: string;
  chords: string;
}

export interface ImportedSong {
  format: 'usr' | 'songselect-text' | 'chordpro' | 'chord-text';
  title: string;
  author: string;
  ccli: string;
  copyright: string;
  songKey: string;
  tempo: string;
  sections: ImportedSongSection[];
  warnings: string[];
  /** SongSelect themes (.usr files). */
  themes?: string[];
  /** Copyright holders and administrators as separate entries (.usr files). */
  copyrightHolders?: string[];
  administrators?: string[];
  /** The church's CCLI license number printed in a SongSelect footer ("CCLI License # 1234567"). */
  licenseNumber?: string;
  /** CCLI's details for the song (writers, copyright holders, administrators, year), when the file has them. */
  ccliMeta?: CcliSongMeta | null;
}

export const SONG_FILE_EXTENSIONS = ['.usr', '.txt', '.cho', '.chordpro', '.chopro', '.crd', '.pro'];

const clean = (value: string) => value.replace(/\r\n?/g, '\n').replace(/^﻿/, '');

/** Numbers duplicated labels the way slides need them: Verse, Verse → Verse 1, Verse 2 (only when repeated). */
function finishSections(sections: ImportedSongSection[]): ImportedSongSection[] {
  const result = sections
    .map((section) => ({
      label: section.label.trim() || 'Verse',
      text: section.text.replace(/^\n+|\s+$/g, ''),
      chords: section.chords.replace(/^\n+|\s+$/g, ''),
    }))
    .filter((section) => section.text || section.chords)
    .slice(0, 80);
  const counts = new Map<string, number>();
  for (const section of result) counts.set(section.label.toLowerCase(), (counts.get(section.label.toLowerCase()) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const section of result) {
    const key = section.label.toLowerCase();
    if ((counts.get(key) ?? 0) > 1 && !/\d/.test(section.label)) {
      const index = (seen.get(key) ?? 0) + 1;
      seen.set(key, index);
      section.label = `${section.label} ${index}`;
    }
  }
  return result;
}

const titleCase = (label: string) => label.replace(/\b([a-z])/g, (letter) => letter.toUpperCase());

// ---------- SongSelect .usr ----------

function parseUsr(text: string): ImportedSong {
  const values = new Map<string, string>();
  let ccli = '';
  for (const line of clean(text).split('\n')) {
    const header = /^\[S\s+A?(\d+)\]/i.exec(line.trim());
    if (header) ccli = header[1]!;
    const match = /^([A-Za-z]+)=(.*)$/.exec(line);
    if (match) values.set(match[1]!.toLowerCase(), match[2]!);
  }
  const split = (value: string, separator: string) => value.split(separator);
  const fields = split(values.get('fields') ?? '', '/t');
  const words = split(values.get('words') ?? '', '/t');
  const sections = words.map((block, index) => ({
    label: fields[index]?.trim() || `Verse ${index + 1}`,
    text: split(block, '/n').map((line) => line.trim()).join('\n'),
    chords: '',
  }));
  const people = (value: string) => value.split('|').map((part) => part.trim()).filter(Boolean).join(', ');
  const copyrightText = (values.get('copyright') ?? '').split('|').map((part) => part.trim()).filter(Boolean).join(', ');
  const admin = people(values.get('admin') ?? '');
  const copyright = [copyrightText ? `© ${copyrightText.replace(/^©\s*/, '')}` : '', admin ? `(Admin. by ${admin})` : ''].filter(Boolean).join(' ');
  const warnings: string[] = [];
  if (sections.length === 0) warnings.push('The file has no lyrics.');
  return {
    format: 'usr',
    title: (values.get('title') ?? '').trim(),
    author: people(values.get('author') ?? ''),
    ccli,
    copyright,
    songKey: (values.get('keys') ?? '').split(/[|,/]/)[0]?.trim() ?? '',
    tempo: '',
    sections: finishSections(sections),
    warnings,
    themes: (values.get('themes') ?? '').split(/\/t|\|/).map((theme) => theme.trim()).filter(Boolean),
    copyrightHolders: (values.get('copyright') ?? '').split('|').map((part) => part.trim()).filter(Boolean),
    administrators: (values.get('admin') ?? '').split('|').map((part) => part.trim()).filter(Boolean),
  };
}

// ---------- ChordPro ----------

/** "[G]Amazing [C]grace" → chord line "G       C" over "Amazing grace". */
export function splitInlineChords(line: string): { chords: string; lyrics: string } {
  let chords = '';
  let lyrics = '';
  const pattern = /\[([^\]]*)\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    lyrics += line.slice(last, match.index);
    last = match.index + match[0].length;
    const chord = match[1]!.trim();
    if (!chord) continue;
    const at = Math.max(lyrics.length, chords.length ? chords.length + 1 : 0);
    // A chord that lands past the lyric so far (chords back to back) pushes the lyric along.
    if (at > lyrics.length && line.slice(last).trim()) lyrics = lyrics.padEnd(at, ' ');
    chords = chords.padEnd(at, ' ') + chord;
  }
  lyrics += line.slice(last);
  return { chords: chords.replace(/\s+$/, ''), lyrics: lyrics.replace(/\s+$/, '') };
}

const SECTION_DIRECTIVES: Record<string, string> = {
  start_of_verse: 'Verse',
  sov: 'Verse',
  start_of_chorus: 'Chorus',
  soc: 'Chorus',
  start_of_bridge: 'Bridge',
  sob: 'Bridge',
  start_of_part: '',
  sop: '',
};

function parseChordPro(text: string): ImportedSong {
  const song: ImportedSong = { format: 'chordpro', title: '', author: '', ccli: '', copyright: '', songKey: '', tempo: '', sections: [], warnings: [] };
  const authors: string[] = [];
  let current: { label: string; text: string[]; chords: string[] } | null = null;
  const all: Array<{ label: string; text: string[]; chords: string[] }> = [];
  const start = (label: string) => {
    current = { label, text: [], chords: [] };
    all.push(current);
  };
  for (const raw of clean(text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (/^\s*#/.test(line)) continue;
    const directive = /^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/i.exec(line);
    if (directive) {
      const name = directive[1]!.toLowerCase();
      const value = (directive[2] ?? '').trim();
      if (name === 'title' || name === 't') song.title ||= value;
      else if (name === 'subtitle' || name === 'st' || name === 'artist' || name === 'composer' || name === 'lyricist' || name === 'author') {
        if (value) authors.push(value);
      } else if (name === 'key') song.songKey ||= value;
      else if (name === 'tempo') song.tempo ||= value.replace(/\D/g, '');
      else if (name === 'ccli' || name === 'ccli_song' || name === 'ccli_number') song.ccli ||= value.replace(/\D/g, '');
      else if (name === 'ccli_license' || name === 'ccli_licence') song.licenseNumber ||= normalizeCcliNumber(value);
      else if (name === 'copyright' || name === 'footer') song.copyright ||= value;
      else if (name in SECTION_DIRECTIVES) start(value || SECTION_DIRECTIVES[name] || 'Verse');
      else if (name.startsWith('end_of_') || /^eo[cvbp]$/.test(name)) current = null;
      else if (name === 'comment' || name === 'c' || name === 'ci' || name === 'cb' || name === 'comment_italic' || name === 'comment_box') {
        const label = parseSectionLabel(value);
        if (label) start(titleCase(label));
      }
      continue;
    }
    if (!line.trim()) {
      // A blank line ends an unlabelled block; labelled ones (directives) keep going until the next label.
      if (current && (current as { label: string }).label === '') current = null;
      else if (current) (current as { text: string[] }).text.push('');
      continue;
    }
    const label = !/\[[^\]]+\]/.test(line) || /^\s*\[[^\]]+\]\s*$/.test(line) ? parseSectionLabel(line.replace(/^\s*\[|\]\s*$/g, '')) : null;
    if (label && !isChordToken(line.replace(/^\s*\[|\]\s*$/g, ''))) {
      start(titleCase(label));
      continue;
    }
    if (!current) start('');
    const target = current as unknown as { text: string[]; chords: string[] };
    const { chords, lyrics } = splitInlineChords(line);
    if (lyrics.trim()) target.text.push(lyrics.trim());
    if (chords) target.chords.push(chords);
    if (lyrics.trim()) target.chords.push(lyrics);
  }
  song.author = authors.join(', ');
  let unnamed = 0;
  song.sections = finishSections(
    all.map((entry) => ({
      label: entry.label || `Verse ${++unnamed}`,
      text: entry.text.join('\n').replace(/\n{2,}/g, '\n'),
      chords: entry.chords.join('\n'),
    })),
  );
  if (!song.sections.some((section) => section.chords.trim())) song.warnings.push('No chords were found in the file.');
  return song;
}

// ---------- SongSelect lyrics text and chord-over-lyrics text ----------

const FOOTER = /^(ccli song\s*#|ccli license\s*#|for use solely|note: reproduction|©|copyright\b|\(c\)|www\.ccli\.com)/i;

function parseLabelledText(text: string): ImportedSong {
  const lines = clean(text).split('\n').map((line) => line.replace(/\t/g, '    ').replace(/\s+$/, ''));
  const song: ImportedSong = { format: 'songselect-text', title: '', author: '', ccli: '', copyright: '', songKey: '', tempo: '', sections: [], warnings: [] };
  let index = 0;
  while (index < lines.length && !lines[index]!.trim()) index += 1;
  // The first line is the title unless it is already a section label.
  if (index < lines.length && !parseSectionLabel(lines[index]!)) {
    song.title = lines[index]!.trim();
    index += 1;
  }
  const sections: Array<{ label: string; lines: string[] }> = [];
  let current: { label: string; lines: string[] } | null = null;
  const footer: string[] = [];
  let inFooter = false;
  for (; index < lines.length; index += 1) {
    const line = lines[index]!;
    const trimmed = line.trim();
    if (inFooter || FOOTER.test(trimmed)) {
      if (trimmed) footer.push(trimmed);
      inFooter = inFooter || /^ccli song\s*#/i.test(trimmed);
      continue;
    }
    const meta = /^(key|tempo|bpm|time)\s*[:=-]\s*(.+)$/i.exec(trimmed);
    if (meta && !current?.lines.length) {
      if (/key/i.test(meta[1]!)) song.songKey ||= meta[2]!.trim().split(/\s/)[0]!;
      else if (/tempo|bpm/i.test(meta[1]!)) song.tempo ||= meta[2]!.replace(/\D/g, '');
      continue;
    }
    const label = parseSectionLabel(trimmed);
    if (label) {
      current = { label: titleCase(label), lines: [] };
      sections.push(current);
      continue;
    }
    if (!trimmed) {
      if (current && current.lines.length) current.lines.push('');
      continue;
    }
    if (!current) {
      current = { label: '', lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  }
  // Footer: "CCLI Song # 123", the authors line, "© …" lines; licence lines are dropped.
  for (let i = 0; i < footer.length; i += 1) {
    const line = footer[i]!;
    const number = /^ccli song\s*#\s*(\d+)/i.exec(line);
    if (number) {
      song.ccli = number[1]!;
      const next = footer[i + 1];
      if (next && !FOOTER.test(next)) {
        song.author = next.split('|').map((part) => part.trim()).filter(Boolean).join(', ');
        i += 1;
      }
    } else if (/^(©|copyright\b|\(c\))/i.test(line)) {
      song.copyright = song.copyright ? `${song.copyright} ${line}` : line;
    } else {
      const license = /^ccli licen[cs]e\s*#\s*(\d+)/i.exec(line);
      if (license) song.licenseNumber = license[1]!;
    }
  }
  let unnamed = 0;
  let hasChords = false;
  song.sections = finishSections(
    sections.map((section) => {
      const body = section.lines.join('\n').replace(/\n{3,}/g, '\n\n');
      const chordLines = section.lines.filter((line) => line.trim() && isChordLine(line));
      if (chordLines.length) hasChords = true;
      return {
        label: section.label || `Verse ${++unnamed}`,
        text: section.lines.filter((line) => line.trim() && !isChordLine(line)).map((line) => line.trim()).join('\n'),
        chords: chordLines.length ? body : '',
      };
    }),
  );
  if (hasChords) song.format = 'chord-text';
  if (!song.sections.length) song.warnings.push('No lyrics were found in the file.');
  return song;
}

/** Reads a song file (see the file comment). Throws when it isn't one of the supported formats. */
export function parseSongFile(filename: string, content: string): ImportedSong {
  const name = filename.toLowerCase();
  const text = clean(content);
  if (!text.trim()) throw new Error('The file is empty.');
  let song: ImportedSong;
  if (name.endsWith('.usr') || /^\s*\[File\][\s\S]*Type=SongSelect/i.test(text)) song = parseUsr(text);
  else if (/\.(cho|chordpro|chopro|crd)$/.test(name) || /^\s*\{\s*(title|t|start_of_\w+|soc|sov|key)\s*[:}]/im.test(text) || /\[[A-G][#b]?[^\]\s]*\][a-z]/i.test(text)) {
    song = parseChordPro(text);
  } else if (name.endsWith('.txt') || name.endsWith('.pro') || !/\.\w+$/.test(name)) song = parseLabelledText(text);
  else throw new Error('Use a SongSelect .usr or .txt file, or a ChordPro file (.cho, .chordpro).');
  if (!song.title) song.title = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled song';
  song.title = song.title.slice(0, 300);
  if (song.sections.length === 0) throw new Error('No lyrics were found in the file.');
  song.ccliMeta = importedCcliMeta(song);
  return song;
}

/** CCLI's details from an imported file: song number, title, writers, copyright holders, administrators, year, themes. */
export function importedCcliMeta(
  song: Pick<ImportedSong, 'format' | 'title' | 'author' | 'ccli' | 'copyright' | 'themes' | 'copyrightHolders' | 'administrators'>,
  importedAt = new Date().toISOString(),
): CcliSongMeta | null {
  if (!song.ccli && !song.copyright) return null;
  const parsed = parseCcliCopyright(song.copyright);
  return sanitizeCcliMeta({
    songNumber: song.ccli,
    title: song.title,
    writers: song.author.split(/\s*[,|]\s*/),
    ...parsed,
    ...(song.copyrightHolders?.length
      ? { copyrights: song.copyrightHolders.map((holder) => holder.replace(/^(©|\(c\)|copyright)\s*/i, '').replace(/^(1[5-9]\d\d|20\d\d)\s*/, '')) }
      : {}),
    ...(song.administrators?.length ? { administrators: song.administrators } : {}),
    themes: song.themes ?? [],
    importedFrom: song.format === 'chord-text' ? 'songselect-text' : song.format,
    importedAt,
  });
}
