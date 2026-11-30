const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const PITCH: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

const CHORD_QUALITY =
  /^(?:maj|min|m|M|dim|aug|sus|add|no|°|ø|\+|-)?\d{0,2}(?:(?:sus|add|no|b|#)\d{1,2})*(?:\/(?:[A-G][#b]?|9|11|13))?$/;

const FLAT_MAJOR_ROOTS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb']);
const FLAT_MINOR_ROOTS = new Set(['D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab']);

interface ParsedKey {
  root: string;
  minor: boolean;
}

function parseKey(value: string): ParsedKey | null {
  const match = /^([A-G][#b]?)\s*(.*)$/.exec(value.trim());
  if (!match || !(match[1]! in PITCH)) return null;
  const suffix = match[2]!.toLowerCase();
  const minor = suffix.startsWith('m') && !suffix.startsWith('maj');
  return { root: match[1]!, minor };
}

function noteName(pitch: number, preferFlats: boolean): string {
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  return names[((pitch % 12) + 12) % 12]!;
}

function transposeNote(root: string, semitones: number, preferFlats: boolean): string | null {
  const pitch = PITCH[root];
  if (pitch === undefined) return null;
  return noteName(pitch + semitones, preferFlats);
}

export function prefersFlats(key: string): boolean {
  const parsed = parseKey(key);
  if (!parsed) return key.includes('b');
  if (parsed.root.includes('b')) return true;
  if (parsed.root.includes('#')) return false;
  return parsed.minor ? FLAT_MINOR_ROOTS.has(parsed.root) : FLAT_MAJOR_ROOTS.has(parsed.root);
}

interface ParsedChord {
  root: string;
  suffix: string;
}

function parseChord(value: string): ParsedChord | null {
  const match = /^([A-G])([#b]?)(.*)$/.exec(value);
  if (!match) return null;
  const suffix = match[3]!;
  if (!CHORD_QUALITY.test(suffix)) return null;
  return { root: `${match[1] ?? ''}${match[2] ?? ''}`, suffix };
}

function coreToken(token: string): string {
  return token.replace(/^[([{|,;:]+/, '').replace(/[)\]}|,;:.]+$/, '');
}

export function isChordToken(token: string): boolean {
  return parseChord(coreToken(token)) !== null;
}

export function transposeChord(chord: string, semitones: number, preferFlatNames = false): string | null {
  const parsed = parseChord(coreToken(chord));
  if (!parsed) return null;
  const root = transposeNote(parsed.root, semitones, preferFlatNames);
  if (!root) return null;
  const suffix = parsed.suffix.replace(/\/([A-G])([#b]?)/g, (match, letter: string, accidental: string) => {
    const bass = transposeNote(`${letter}${accidental}`, semitones, preferFlatNames);
    return bass ? `/${bass}` : match;
  });
  return `${root}${suffix}`;
}

export function transposeKey(key: string, semitones: number, preferFlatNames?: boolean): string | null {
  const parsed = parseKey(key);
  if (!parsed) return null;
  const root = transposeNote(parsed.root, semitones, preferFlatNames ?? prefersFlats(key));
  if (!root) return null;
  return `${root}${parsed.minor ? 'm' : ''}`;
}

export function semitoneDistance(fromKey: string, toKey: string): number | null {
  const from = parseKey(fromKey);
  const to = parseKey(toKey);
  if (!from || !to) return null;
  return ((PITCH[to.root]! - PITCH[from.root]!) % 12 + 12) % 12;
}

export const SONG_KEYS = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
  'Cm',
  'C#m',
  'Dm',
  'D#m',
  'Em',
  'Fm',
  'F#m',
  'Gm',
  'G#m',
  'Am',
  'Bbm',
  'Bm',
];

function chordTokenLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter((token) => coreToken(token).length > 0);
  if (tokens.length === 0) return false;
  const chords = tokens.filter(isChordToken).length;
  return chords / tokens.length >= 0.75;
}

function transposeToken(token: string, semitones: number, preferFlatNames: boolean): string {
  const prefixMatch = /^[([{|,;:]*/.exec(token);
  const suffixMatch = /[)\]}|,;:.]*$/.exec(token);
  const prefix = prefixMatch?.[0] ?? '';
  const suffix = suffixMatch?.[0] ?? '';
  const core = token.slice(prefix.length, token.length - suffix.length);
  if (!core) return token;
  const transposed = transposeChord(core, semitones, preferFlatNames);
  return transposed ? `${prefix}${transposed}${suffix}` : token;
}

export function transposeChordChart(text: string, semitones: number, preferFlatNames = false): string {
  if (!text || semitones % 12 === 0) return text;
  return text
    .split('\n')
    .map((line) => {
      if (chordTokenLine(line)) {
        return line
          .split(/(\s+)/)
          .map((part) => (part.trim() ? transposeToken(part, semitones, preferFlatNames) : part))
          .join('');
      }
      return line.replace(/\[([^\]]+)\]/g, (match, inner: string) => {
        if (!isChordToken(inner)) return match;
        const transposed = transposeChord(inner, semitones, preferFlatNames);
        return transposed ? `[${transposed}]` : match;
      });
    })
    .join('\n');
}

/** "F♯" / "B♭" (as some catalogs print them) → "F#" / "Bb". */
export function normalizeKeyName(key: string): string {
  return key.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
}

/**
 * Chords written in `fromKey`, shown in `toKey` (the original text is left as it is). Spelling
 * follows the target key: flats for flat keys (F, Bb, Eb…), sharps otherwise. Returns the original
 * when either key can't be read.
 */
export function chordsInKey(text: string, fromKey: string, toKey: string): string {
  const from = normalizeKeyName(fromKey);
  const to = normalizeKeyName(toKey);
  const distance = semitoneDistance(from, to);
  if (distance === null || distance === 0) return text;
  return transposeChordChart(text, distance, prefersFlats(to));
}
