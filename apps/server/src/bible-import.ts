import type { BibleBook, BibleVerse } from '@anthem/shared';
import { BIBLE_BOOKS, bibleBookByNumber, findBibleBook } from '@anthem/shared';

export interface ParsedBible {
  name: string;
  abbreviation: string;
  language: string;
  copyright: string;
  verses: BibleVerse[];
  warnings: string[];
}

const TRANSLATION_NAMES: Record<string, string> = {
  KJV: 'King James Version',
  NKJV: 'New King James Version',
  NIV: 'New International Version',
  NRSV: 'New Revised Standard Version',
  NRSVUE: 'New Revised Standard Version Updated Edition',
  ESV: 'English Standard Version',
  NASB: 'New American Standard Bible',
  NASB95: 'New American Standard Bible 1995',
  ASV: 'American Standard Version',
  WEB: 'World English Bible',
  CSB: 'Christian Standard Bible',
  NLT: 'New Living Translation',
  MSG: 'The Message',
  AMP: 'Amplified Bible',
  CEB: 'Common English Bible',
  GNT: 'Good News Translation',
  NLV: 'New Life Version',
  RSV: 'Revised Standard Version',
  REB: 'Revised English Bible',
  NEB: 'New English Bible',
};

const TRANSLATION_PATTERN = /\b(NRSVUE|NRSV|NKJV|NASB95|NASB|KJV|NIV|ESV|ASV|WEB|CSB|NLT|MSG|AMP|CEB|GNT|NLV|RSV|REB|NEB)\b/i;

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function cleanVerseText(value: string): string {
  return decodeXml(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function abbreviationFrom(value: string): string {
  const found = value.match(TRANSLATION_PATTERN)?.[1];
  if (found) return found.toUpperCase();
  return value
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, 12)
    .toUpperCase() || 'BIBLE';
}

function translationName(abbreviation: string, fallback: string): string {
  return TRANSLATION_NAMES[abbreviation.toUpperCase()] ?? fallback.trim() ?? abbreviation;
}

function addVerse(
  verses: Map<string, BibleVerse>,
  warnings: string[],
  book: BibleBook | null,
  chapter: number,
  verse: number,
  rawText: string,
): void {
  if (!book || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verse) || verse < 1) {
    return;
  }
  const text = cleanVerseText(rawText);
  if (!text) return;
  const key = `${book.id}:${chapter}:${verse}`;
  if (verses.has(key)) {
    warnings.push(`Duplicate verse ${book.name} ${chapter}:${verse}; kept the first occurrence.`);
    return;
  }
  verses.set(key, {
    bookId: book.id,
    bookName: book.name,
    testament: book.testament,
    bookOrder: book.order,
    chapter,
    verse,
    text,
  });
}

function finalize(
  name: string,
  abbreviation: string,
  language: string,
  copyright: string,
  verseMap: Map<string, BibleVerse>,
  warnings: string[],
): ParsedBible {
  const verses = [...verseMap.values()].sort(
    (a, b) => a.bookOrder - b.bookOrder || a.chapter - b.chapter || a.verse - b.verse,
  );
  if (verses.length === 0) {
    throw new Error('No Bible verses were found in this file. Check the XML/JSON structure.');
  }

  const books = new Set(verses.map((verse) => verse.bookId));
  if (books.size < 60) {
    warnings.push(`Only ${books.size} books were recognized. Check that book names or numbers match a standard 66-book Bible.`);
  }
  if (verses.length < 1000) {
    warnings.push(`Only ${verses.length} verses were found. The file may be a partial Bible.`);
  }

  const label = abbreviation.trim().toUpperCase();
  return {
    name: translationName(label, name || label),
    abbreviation: label,
    language: language.trim() || 'English',
    copyright: copyright.trim(),
    verses,
    warnings,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function findBookContainer(value: unknown, depth = 0): Record<string, unknown> | null {
  if (!isObject(value) || depth > 5) return null;
  const knownBooks = Object.keys(value).filter((key) => findBibleBook(key));
  if (knownBooks.length >= 1) return value;

  for (const [key, child] of Object.entries(value)) {
    if (key === 'meta' || key === 'metadata') continue;
    const found = findBookContainer(child, depth + 1);
    if (found) return found;
  }
  return null;
}

function objectVerses(
  book: BibleBook,
  bookValue: unknown,
  verseMap: Map<string, BibleVerse>,
  warnings: string[],
): void {
  if (!isObject(bookValue)) return;
  for (const [chapterKey, chapterValue] of Object.entries(bookValue)) {
    if (!/^\d+$/.test(chapterKey) || !isObject(chapterValue)) continue;
    const chapter = Number(chapterKey);
    for (const [verseKey, verseValue] of Object.entries(chapterValue)) {
      if (!/^\d+$/.test(verseKey) || typeof verseValue !== 'string') continue;
      addVerse(verseMap, warnings, book, chapter, Number(verseKey), verseValue);
    }
  }
}

function parseJsonBible(raw: string): ParsedBible {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!isObject(data) && !Array.isArray(data)) {
    throw new Error('The JSON root must be an object or an array of verses.');
  }

  const meta = isObject(data) && isObject(data.meta) ? data.meta : isObject(data) && isObject(data.metadata) ? data.metadata : {};
  const verseMap = new Map<string, BibleVerse>();
  const warnings: string[] = [];

  const bookContainer = isObject(data) ? findBookContainer(data) : null;
  if (bookContainer) {
    for (const [bookName, bookValue] of Object.entries(bookContainer)) {
      const book = findBibleBook(bookName);
      if (!book) {
        warnings.push(`Unrecognized book “${bookName}” was skipped.`);
        continue;
      }
      objectVerses(book, bookValue, verseMap, warnings);
    }
  } else if (Array.isArray(data)) {
    for (const entry of data) {
      if (!isObject(entry)) continue;
      const bookName = String(entry.book ?? entry.book_name ?? entry.bookName ?? entry.book_id ?? '');
      const book = findBibleBook(bookName);
      addVerse(
        verseMap,
        warnings,
        book,
        Number(entry.chapter),
        Number(entry.verse),
        String(entry.text ?? entry.verse_text ?? ''),
      );
    }
  } else if (isObject(data) && Array.isArray(data.verses)) {
    for (const entry of data.verses) {
      if (!isObject(entry)) continue;
      const book = findBibleBook(String(entry.book ?? entry.book_name ?? entry.bookName ?? ''));
      addVerse(
        verseMap,
        warnings,
        book,
        Number(entry.chapter),
        Number(entry.verse),
        String(entry.text ?? entry.verse_text ?? ''),
      );
    }
  } else {
    throw new Error('Could not find a book/chapter/verse structure in this JSON file.');
  }

  const rawAbbreviation =
    String(meta.Translation ?? meta.translation ?? meta.abbreviation ?? meta.Abbreviation ?? '') ||
    (isObject(data) ? pathTranslationLabel(data) : 'BIBLE');
  const abbreviation = abbreviationFrom(rawAbbreviation);
  const name =
    String(meta.TranslationName ?? meta.translation_name ?? meta.name ?? '') || rawAbbreviation;
  const language = String(meta.Language ?? meta.language ?? 'English');
  const copyright = String(meta.Copyright ?? meta.copyright ?? '');

  return finalize(name, abbreviation, language, copyright, verseMap, warnings);
}

function pathTranslationLabel(data: Record<string, unknown>): string {
  const container = findBookContainer(data);
  if (!container) return 'BIBLE';
  // Walk the path to the book container and use the nearest parent key as the
  // translation label, e.g. { EN: { NIV: { Genesis: ... } } } -> NIV.
  const walk = (value: unknown, path: string[]): string[] | null => {
    if (value === container) return path;
    if (!isObject(value)) return null;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'meta' || key === 'metadata') continue;
      const found = walk(child, [...path, key]);
      if (found) return found;
    }
    return null;
  };
  const path = walk(data, []) ?? [];
  return path[path.length - 1] ?? '';
}

function parseAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw))) {
    attributes[match[1]!.toLowerCase()] = decodeXml(match[2] ?? match[3] ?? '');
  }
  return attributes;
}

function attr(attributes: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    if (attributes[key]) return attributes[key];
  }
  return '';
}

function bookFromAttributes(attributes: Record<string, string>): BibleBook | null {
  const number = Number(attr(attributes, 'number', 'bnumber', 'book'));
  if (Number.isInteger(number) && number >= 1 && number <= 66) return bibleBookByNumber(number);
  const name = attr(attributes, 'name', 'bname', 'bsname', 'osisid', 'id', 'tag').replace(/^_/, '');
  if (!name) return null;
  const osis = name.includes('.') ? name.split('.')[0]! : name;
  return findBibleBook(osis) ?? findBibleBook(name);
}

function xmlTagValue(raw: string, tag: string): string {
  const match = raw.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? cleanVerseText(match[1] ?? '') : '';
}

function parseXmlBible(raw: string): ParsedBible {
  const metaMatch = raw.match(/<meta\b[^>]*>([\s\S]*?)<\/meta>/i);
  const meta = metaMatch?.[1] ?? '';
  const rootMatch = raw.match(/<(bible|XMLBIBLE|root)\b([^>]*)>/i);
  const rootAttributes = rootMatch ? parseAttributes(rootMatch[2] ?? '') : {};
  const rootName =
    attr(rootAttributes, 'translation', 'biblename', 'name', 'title') ||
    xmlTagValue(meta, 'translation') ||
    xmlTagValue(meta, 'name');
  const rootCopyright =
    attr(rootAttributes, 'status', 'copyright', 'info') ||
    xmlTagValue(meta, 'copyright') ||
    xmlTagValue(meta, 'status');
  const rootLanguage = attr(rootAttributes, 'language', 'lang') || xmlTagValue(meta, 'language') || 'English';

  const verseMap = new Map<string, BibleVerse>();
  const warnings: string[] = [];
  const bookPattern = /<(book|BIBLEBOOK)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let bookMatch: RegExpExecArray | null;

  while ((bookMatch = bookPattern.exec(raw))) {
    const bookAttributes = parseAttributes(bookMatch[2] ?? '');
    const book = bookFromAttributes(bookAttributes);
    if (!book) {
      warnings.push(`Unrecognized book attributes “${bookMatch[2] ?? ''}” were skipped.`);
      continue;
    }
    const body = bookMatch[3] ?? '';
    const chapterPattern = /<(chapter|CHAPTER)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let chapterMatch: RegExpExecArray | null;
    while ((chapterMatch = chapterPattern.exec(body))) {
      const chapterAttributes = parseAttributes(chapterMatch[2] ?? '');
      const chapterNumber = Number(attr(chapterAttributes, 'number', 'cnumber', 'chapter', 'osisid').split('.').pop());
      if (!Number.isInteger(chapterNumber)) continue;
      const chapterBody = chapterMatch[3] ?? '';
      const versePattern = /<(verse|VERS|passage|PASSAGE)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let verseMatch: RegExpExecArray | null;
      while ((verseMatch = versePattern.exec(chapterBody))) {
        const verseAttributes = parseAttributes(verseMatch[2] ?? '');
        const verseNumber = Number(attr(verseAttributes, 'number', 'vnumber', 'verse', 'osisid').split('.').pop());
        addVerse(verseMap, warnings, book, chapterNumber, verseNumber, verseMatch[3] ?? '');
      }
    }
  }

  if (verseMap.size === 0) {
    throw new Error(
      'No Bible verses were found. Supported XML: <bible><testament><book number="1"><chapter number="1"><verse number="1">… or Zefania <XMLBIBLE><BIBLEBOOK bnumber="1"><CHAPTER cnumber="1"><VERS vnumber="1">…',
    );
  }

  const abbreviation = abbreviationFrom(rootName || 'BIBLE');
  return finalize(rootName, abbreviation, rootLanguage, rootCopyright, verseMap, warnings);
}

export function parseBibleFile(filename: string, buffer: Buffer): ParsedBible {
  const raw = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonBible(raw);
  }
  if (trimmed.startsWith('<')) {
    return parseXmlBible(raw);
  }
  throw new Error('Unsupported Bible file. Use a .json or .xml file.');
}

export function summarizeBooks(verses: BibleVerse[]): string[] {
  return [...new Set(verses.map((verse) => verse.bookName))];
}
