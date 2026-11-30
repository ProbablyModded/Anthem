/**
 * Chord transposition. Anthem keeps a song's chords in one key (its own chords, or a chord chart
 * read from SongSelect) and shows them in any of the 12 keys itself.
 *
 * Spelling follows the target key: a chord keeps its place in the scale, so in Bb the IV chord is
 * Eb (not D#), in E the III is G#m (not Abm), and a borrowed bVII stays a flat chord (C → Bb,
 * E → D, F# → E). Spellings no one reads easily (E#, B#, Cb, Fb, double accidentals) fall back to
 * the plain name, with flats in flat keys and sharps otherwise.
 */

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11];

/** A spelled note: a letter (index into LETTERS) and an accidental (-1 flat, 0, +1 sharp). */
interface Note {
  letter: number;
  accidental: number;
}

const mod = (value: number, by: number) => ((value % by) + by) % by;

function parseNote(value: string): Note | null {
  const match = /^([A-G])([#b♯♭]?)$/.exec(value);
  if (!match) return null;
  const accidental = match[2] === '#' || match[2] === '♯' ? 1 : match[2] === 'b' || match[2] === '♭' ? -1 : 0;
  return { letter: LETTERS.indexOf(match[1]!), accidental };
}

const notePitch = (note: Note) => mod(LETTER_PITCH[note.letter]! + note.accidental, 12);

function noteText(note: Note): string {
  return `${LETTERS[note.letter]}${note.accidental === 1 ? '#' : note.accidental === -1 ? 'b' : ''}`;
}

/** Names people read without stopping: no E#, B#, Cb, Fb. */
function plainSpelling(note: Note): boolean {
  const text = noteText(note);
  return text !== 'E#' && text !== 'B#' && text !== 'Cb' && text !== 'Fb';
}

function noteName(pitch: number, preferFlats: boolean): string {
  return (preferFlats ? FLAT_NAMES : SHARP_NAMES)[mod(pitch, 12)]!;
}

/** The note at `letter` with the given pitch, or null if that takes more than one sharp or flat. */
function spell(letter: number, pitch: number): Note | null {
  const accidental = mod(pitch - LETTER_PITCH[letter]! + 6, 12) - 6;
  return Math.abs(accidental) <= 1 ? { letter, accidental } : null;
}

const FLAT_MAJOR_ROOTS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb']);
const FLAT_MINOR_ROOTS = new Set(['D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab']);

interface ParsedKey {
  root: string;
  note: Note;
  minor: boolean;
}

/** "F♯" / "B♭" (as some catalogs print them) → "F#" / "Bb". */
export function normalizeKeyName(key: string): string {
  return key.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
}

function parseKey(value: string): ParsedKey | null {
  // "Bb", "F#m", "G major", "F#/Gb", "Bb (Default)".
  const cleaned = normalizeKeyName(value ?? '').replace(/\([^)]*\)/g, '').trim();
  const match = /^([A-G][#b]?)(?:\s*\/\s*[A-G][#b]?)?\s*(.*)$/.exec(cleaned);
  if (!match) return null;
  const note = parseNote(match[1]!);
  if (!note) return null;
  const suffix = match[2]!.trim().toLowerCase();
  if (suffix && !/^(m|min|minor|maj|major|-)$/.test(suffix)) return null;
  const minor = suffix === 'm' || suffix === 'min' || suffix === 'minor' || suffix === '-';
  return { root: match[1]!, note, minor };
}

export function prefersFlats(key: string): boolean {
  const parsed = parseKey(key);
  if (!parsed) return normalizeKeyName(key ?? '').includes('b');
  if (parsed.root.includes('b')) return true;
  if (parsed.root.includes('#')) return false;
  return parsed.minor ? FLAT_MINOR_ROOTS.has(parsed.root) : FLAT_MAJOR_ROOTS.has(parsed.root);
}

// ---------- Chords ----------

/**
 * What may follow a chord's root: a quality (m, maj, dim, aug, sus, -, +, °, ø, Δ), extensions and
 * alterations (7, 9, b5, #11, add9, sus4, (maj7), 6/9, alt). Words like "Amazing" or "Do" don't fit.
 */
const QUALITY =
  /^(?:maj|ma|min|mi|m|M|dim|aug|sus|add|alt|°|ø|\+|-|Δ)?\d{0,2}(?:\(?(?:maj|M|Δ|sus|add|no|b|#|♭|♯|\+|-)?\d{1,2}\)?|\((?:maj|M|Δ)\)|sus|alt|\/9)*$/;

interface ParsedChord {
  root: Note;
  quality: string;
  bass: Note | null;
}

function parseChord(value: string): ParsedChord | null {
  const match = /^([A-G][#b♯♭]?)(.*?)(?:\/([A-G][#b♯♭]?))?$/.exec(value);
  if (!match) return null;
  const root = parseNote(match[1]!);
  if (!root) return null;
  const quality = match[2] ?? '';
  if (!QUALITY.test(quality)) return null;
  return { root, quality, bass: match[3] ? parseNote(match[3]) : null };
}

const LEADING = /^[([{|,;:]+/;

/** Splits punctuation off a token: "(G" → "(", "G"; "Cadd9)," → "Cadd9", "),"; "C(add9)" stays whole. */
function splitToken(token: string): { prefix: string; core: string; suffix: string } {
  const prefix = LEADING.exec(token)?.[0] ?? '';
  let core = token.slice(prefix.length);
  let suffix = '';
  for (;;) {
    const last = core.at(-1);
    if (!last) break;
    const opens = (core.match(/\(/g) ?? []).length;
    const closes = (core.match(/\)/g) ?? []).length;
    if ((last === ')' && closes > opens) || /[\]}|,;:.]/.test(last)) {
      suffix = last + suffix;
      core = core.slice(0, -1);
    } else break;
  }
  return { prefix, core, suffix };
}

export function isChordToken(token: string): boolean {
  return parseChord(splitToken(token).core) !== null;
}

/** Moves a note from one key into another, keeping its scale step (see the file comment). */
function moveNote(note: Note, from: Note, to: Note, preferFlatNames: boolean): string {
  const steps = mod(note.letter - from.letter, 7);
  const semitones = mod(notePitch(note) - notePitch(from), 12);
  const pitch = mod(notePitch(to) + semitones, 12);
  const spelled = spell(mod(to.letter + steps, 7), pitch);
  return spelled && plainSpelling(spelled) ? noteText(spelled) : noteName(pitch, preferFlatNames);
}

function shiftNote(note: Note, semitones: number, preferFlatNames: boolean): string {
  return noteName(notePitch(note) + semitones, preferFlatNames);
}

/** Moves one chord by a number of semitones (flat or sharp names). Null if it isn't a chord. */
export function transposeChord(chord: string, semitones: number, preferFlatNames = false): string | null {
  const parsed = parseChord(splitToken(chord).core);
  if (!parsed) return null;
  const bass = parsed.bass ? `/${shiftNote(parsed.bass, semitones, preferFlatNames)}` : '';
  return `${shiftNote(parsed.root, semitones, preferFlatNames)}${parsed.quality}${bass}`;
}

/** One chord written in `fromKey`, spelled for `toKey`. Null if it isn't a chord or a key can't be read. */
export function transposeChordInKey(chord: string, fromKey: string, toKey: string): string | null {
  const from = parseKey(fromKey);
  const to = parseKey(toKey);
  const parsed = parseChord(splitToken(chord).core);
  if (!from || !to || !parsed) return null;
  const flats = prefersFlats(toKey);
  const bass = parsed.bass ? `/${moveNote(parsed.bass, from.note, to.note, flats)}` : '';
  return `${moveNote(parsed.root, from.note, to.note, flats)}${parsed.quality}${bass}`;
}

// ---------- Keys ----------

/** The usual name of each key: Db, Eb, F#, Ab, Bb major; C#m, D#m, F#m, G#m, Bbm minor. */
const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEYS = ['Cm', 'C#m', 'Dm', 'D#m', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

export const SONG_KEYS = [...MAJOR_KEYS, ...MINOR_KEYS];

export function isMinorKey(key: string): boolean {
  return parseKey(key)?.minor ?? false;
}

/** The 12 keys in the same mode as `key` (major when it can't be read), in their usual names. */
export function keysLike(key: string): string[] {
  return isMinorKey(key) ? [...MINOR_KEYS] : [...MAJOR_KEYS];
}

/** Two key names for the same key (Bb and A#, F#m and Gbm). */
export function sameKey(a: string, b: string): boolean {
  const x = parseKey(a);
  const y = parseKey(b);
  return Boolean(x && y && x.minor === y.minor && notePitch(x.note) === notePitch(y.note));
}

/** The key a number of semitones away. Without a spelling preference it uses the key's usual name. */
export function transposeKey(key: string, semitones: number, preferFlatNames?: boolean): string | null {
  const parsed = parseKey(key);
  if (!parsed) return null;
  const pitch = notePitch(parsed.note) + semitones;
  if (preferFlatNames === undefined) return (parsed.minor ? MINOR_KEYS : MAJOR_KEYS)[mod(pitch, 12)]!;
  return `${noteName(pitch, preferFlatNames)}${parsed.minor ? 'm' : ''}`;
}

export function semitoneDistance(fromKey: string, toKey: string): number | null {
  const from = parseKey(fromKey);
  const to = parseKey(toKey);
  if (!from || !to) return null;
  return mod(notePitch(to.note) - notePitch(from.note), 12);
}

// ---------- Charts ----------

/** Bar lines, slashes, dashes, repeat counts and "N.C." sit on chord lines but aren't chords. */
function neutralToken(token: string): boolean {
  return /^[|/\-–.:x×\d()%]+$/i.test(token) || /^\(?[x×]\d+\)?$/i.test(token) || /^\(?N\.?C\.?\)?$/i.test(token);
}

function chordTokenLine(line: string): boolean {
  const tokens = line.split(/\s+/).filter((token) => token && !neutralToken(token));
  if (tokens.length === 0) return false;
  const chords = tokens.filter(isChordToken).length;
  return chords / tokens.length >= 0.75;
}

type ChordMover = (core: string) => string | null;

function mapToken(token: string, move: ChordMover): string {
  const { prefix, core, suffix } = splitToken(token);
  if (!core) return token;
  const moved = move(core);
  return moved ? `${prefix}${moved}${suffix}` : token;
}

/**
 * Keeps chords over the lyric they belong to: when a chord gets longer (G → G#), the next long gap
 * shrinks (keeping at least two spaces) and when it gets shorter the gap grows.
 */
function mapChordLine(line: string, move: ChordMover): string {
  const parts = line.split(/(\s+)/);
  let drift = 0;
  return parts
    .map((part) => {
      if (!part) return part;
      if (/^\s+$/.test(part)) {
        // Short gaps (chords listed one after another) stay as they are; the drift carries on to
        // the next long gap, which is where a chord sits over its lyric.
        if (part.length <= 2) return part;
        if (drift > 0) {
          const take = Math.min(drift, part.length - 2);
          drift -= take;
          return part.slice(take);
        }
        if (drift < 0) {
          const pad = -drift;
          drift = 0;
          return part + ' '.repeat(pad);
        }
        return part;
      }
      const next = mapToken(part, move);
      drift += next.length - part.length;
      return next;
    })
    .join('');
}

function mapChart(text: string, move: ChordMover): string {
  return text
    .split('\n')
    .map((line) => {
      if (chordTokenLine(line)) return mapChordLine(line, move);
      // ChordPro-style chords inside a lyric line: [G]Amazing [C]grace.
      return line.replace(/\[([^\]]+)\]/g, (match, inner: string) => {
        const moved = isChordToken(inner) ? move(inner) : null;
        return moved ? `[${moved}]` : match;
      });
    })
    .join('\n');
}

/** Moves every chord in a chart (chord lines and [bracketed] chords) by a number of semitones. */
export function transposeChordChart(text: string, semitones: number, preferFlatNames = false): string {
  if (!text || mod(semitones, 12) === 0) return text;
  return mapChart(text, (core) => transposeChord(core, semitones, preferFlatNames));
}

/**
 * Chords written in `fromKey`, shown in `toKey` (the original text is left as it is), spelled for
 * the target key. Returns the original when either key can't be read or they're the same key.
 */
export function chordsInKey(text: string, fromKey: string, toKey: string): string {
  if (!text) return text;
  const from = normalizeKeyName(fromKey ?? '');
  const to = normalizeKeyName(toKey ?? '');
  const distance = semitoneDistance(from, to);
  if (distance === null) return text;
  if (distance === 0 && from === to) return text;
  return mapChart(text, (core) => transposeChordInKey(core, from, to));
}

/** The key the band plays (the service's band key when set, else the song's key). */
export function playingKey(songKey: string, bandKey?: string): string {
  return normalizeKeyName(bandKey || songKey || '');
}
