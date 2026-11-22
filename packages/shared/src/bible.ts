export interface BibleBook {
  id: string;
  name: string;
  testament: 'Old' | 'New';
  order: number;
  aliases: string[];
}

export const BIBLE_BOOKS: BibleBook[] = [
  { id: 'GEN', name: 'Genesis', testament: 'Old', order: 1, aliases: ['Gen', 'Ge', 'Gn'] },
  { id: 'EXO', name: 'Exodus', testament: 'Old', order: 2, aliases: ['Exod', 'Ex', 'Exo'] },
  { id: 'LEV', name: 'Leviticus', testament: 'Old', order: 3, aliases: ['Lev', 'Le', 'Lv'] },
  { id: 'NUM', name: 'Numbers', testament: 'Old', order: 4, aliases: ['Num', 'Nu', 'Nm', 'Nb'] },
  { id: 'DEU', name: 'Deuteronomy', testament: 'Old', order: 5, aliases: ['Deut', 'Dt', 'De'] },
  { id: 'JOS', name: 'Joshua', testament: 'Old', order: 6, aliases: ['Josh', 'Jos'] },
  { id: 'JDG', name: 'Judges', testament: 'Old', order: 7, aliases: ['Judg', 'Jdg', 'Jg'] },
  { id: 'RUT', name: 'Ruth', testament: 'Old', order: 8, aliases: ['Ru', 'Rth'] },
  { id: '1SA', name: '1 Samuel', testament: 'Old', order: 9, aliases: ['1 Sam', '1Sa', 'First Samuel'] },
  { id: '2SA', name: '2 Samuel', testament: 'Old', order: 10, aliases: ['2 Sam', '2Sa', 'Second Samuel'] },
  { id: '1KI', name: '1 Kings', testament: 'Old', order: 11, aliases: ['1 Kgs', '1Ki', 'First Kings'] },
  { id: '2KI', name: '2 Kings', testament: 'Old', order: 12, aliases: ['2 Kgs', '2Ki', 'Second Kings'] },
  { id: '1CH', name: '1 Chronicles', testament: 'Old', order: 13, aliases: ['1 Chr', '1Ch', 'First Chronicles'] },
  { id: '2CH', name: '2 Chronicles', testament: 'Old', order: 14, aliases: ['2 Chr', '2Ch', 'Second Chronicles'] },
  { id: 'EZR', name: 'Ezra', testament: 'Old', order: 15, aliases: ['Ezr'] },
  { id: 'NEH', name: 'Nehemiah', testament: 'Old', order: 16, aliases: ['Neh'] },
  { id: 'EST', name: 'Esther', testament: 'Old', order: 17, aliases: ['Est', 'Esth'] },
  { id: 'JOB', name: 'Job', testament: 'Old', order: 18, aliases: ['Jb'] },
  { id: 'PSA', name: 'Psalms', testament: 'Old', order: 19, aliases: ['Psalm', 'Ps', 'Psa', 'Pss'] },
  { id: 'PRO', name: 'Proverbs', testament: 'Old', order: 20, aliases: ['Prov', 'Pr', 'Prv'] },
  { id: 'ECC', name: 'Ecclesiastes', testament: 'Old', order: 21, aliases: ['Eccl', 'Ecc', 'Qoheleth'] },
  { id: 'SNG', name: 'Song of Solomon', testament: 'Old', order: 22, aliases: ['Song of Songs', 'Song', 'SOS', 'Canticles', 'Cant'] },
  { id: 'ISA', name: 'Isaiah', testament: 'Old', order: 23, aliases: ['Isa'] },
  { id: 'JER', name: 'Jeremiah', testament: 'Old', order: 24, aliases: ['Jer'] },
  { id: 'LAM', name: 'Lamentations', testament: 'Old', order: 25, aliases: ['Lam'] },
  { id: 'EZK', name: 'Ezekiel', testament: 'Old', order: 26, aliases: ['Ezek', 'Eze'] },
  { id: 'DAN', name: 'Daniel', testament: 'Old', order: 27, aliases: ['Dan', 'Dn'] },
  { id: 'HOS', name: 'Hosea', testament: 'Old', order: 28, aliases: ['Hos'] },
  { id: 'JOL', name: 'Joel', testament: 'Old', order: 29, aliases: ['Joe'] },
  { id: 'AMO', name: 'Amos', testament: 'Old', order: 30, aliases: ['Am'] },
  { id: 'OBA', name: 'Obadiah', testament: 'Old', order: 31, aliases: ['Obad', 'Ob'] },
  { id: 'JON', name: 'Jonah', testament: 'Old', order: 32, aliases: ['Jon'] },
  { id: 'MIC', name: 'Micah', testament: 'Old', order: 33, aliases: ['Mic'] },
  { id: 'NAM', name: 'Nahum', testament: 'Old', order: 34, aliases: ['Nah'] },
  { id: 'HAB', name: 'Habakkuk', testament: 'Old', order: 35, aliases: ['Hab'] },
  { id: 'ZEP', name: 'Zephaniah', testament: 'Old', order: 36, aliases: ['Zeph', 'Zep'] },
  { id: 'HAG', name: 'Haggai', testament: 'Old', order: 37, aliases: ['Hag'] },
  { id: 'ZEC', name: 'Zechariah', testament: 'Old', order: 38, aliases: ['Zech', 'Zec'] },
  { id: 'MAL', name: 'Malachi', testament: 'Old', order: 39, aliases: ['Mal'] },
  { id: 'MAT', name: 'Matthew', testament: 'New', order: 40, aliases: ['Matt', 'Mt'] },
  { id: 'MRK', name: 'Mark', testament: 'New', order: 41, aliases: ['Mk', 'Mrk'] },
  { id: 'LUK', name: 'Luke', testament: 'New', order: 42, aliases: ['Lk', 'Luk'] },
  { id: 'JHN', name: 'John', testament: 'New', order: 43, aliases: ['Jn', 'Jhn'] },
  { id: 'ACT', name: 'Acts', testament: 'New', order: 44, aliases: ['Ac', 'Act'] },
  { id: 'ROM', name: 'Romans', testament: 'New', order: 45, aliases: ['Rom', 'Ro', 'Rm'] },
  { id: '1CO', name: '1 Corinthians', testament: 'New', order: 46, aliases: ['1 Cor', '1Co', 'First Corinthians'] },
  { id: '2CO', name: '2 Corinthians', testament: 'New', order: 47, aliases: ['2 Cor', '2Co', 'Second Corinthians'] },
  { id: 'GAL', name: 'Galatians', testament: 'New', order: 48, aliases: ['Gal'] },
  { id: 'EPH', name: 'Ephesians', testament: 'New', order: 49, aliases: ['Eph'] },
  { id: 'PHP', name: 'Philippians', testament: 'New', order: 50, aliases: ['Phil', 'Php', 'Philipians'] },
  { id: 'COL', name: 'Colossians', testament: 'New', order: 51, aliases: ['Col'] },
  { id: '1TH', name: '1 Thessalonians', testament: 'New', order: 52, aliases: ['1 Thess', '1Th', 'First Thessalonians'] },
  { id: '2TH', name: '2 Thessalonians', testament: 'New', order: 53, aliases: ['2 Thess', '2Th', 'Second Thessalonians'] },
  { id: '1TI', name: '1 Timothy', testament: 'New', order: 54, aliases: ['1 Tim', '1Ti', 'First Timothy'] },
  { id: '2TI', name: '2 Timothy', testament: 'New', order: 55, aliases: ['2 Tim', '2Ti', 'Second Timothy'] },
  { id: 'TIT', name: 'Titus', testament: 'New', order: 56, aliases: ['Tit'] },
  { id: 'PHM', name: 'Philemon', testament: 'New', order: 57, aliases: ['Phlm', 'Phm'] },
  { id: 'HEB', name: 'Hebrews', testament: 'New', order: 58, aliases: ['Heb'] },
  { id: 'JAS', name: 'James', testament: 'New', order: 59, aliases: ['Jas', 'Jm'] },
  { id: '1PE', name: '1 Peter', testament: 'New', order: 60, aliases: ['1 Pet', '1Pe', 'First Peter'] },
  { id: '2PE', name: '2 Peter', testament: 'New', order: 61, aliases: ['2 Pet', '2Pe', 'Second Peter'] },
  { id: '1JN', name: '1 John', testament: 'New', order: 62, aliases: ['1 Jn', '1Jn', 'First John'] },
  { id: '2JN', name: '2 John', testament: 'New', order: 63, aliases: ['2 Jn', '2Jn', 'Second John'] },
  { id: '3JN', name: '3 John', testament: 'New', order: 64, aliases: ['3 Jn', '3Jn', 'Third John'] },
  { id: 'JUD', name: 'Jude', testament: 'New', order: 65, aliases: ['Jud', 'Jd'] },
  { id: 'REV', name: 'Revelation', testament: 'New', order: 66, aliases: ['Rev', 'Re', 'Apocalypse', 'Revelation of John'] },
];

function cleanBookKey(value: string): string {
  return value
    .trim()
    .replace(/^I{1,3}\s+/i, (match) => `${match.trim().length} `)
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
}

const bookByAlias = new Map<string, BibleBook>();
for (const book of BIBLE_BOOKS) {
  bookByAlias.set(cleanBookKey(book.name), book);
  bookByAlias.set(cleanBookKey(book.id), book);
  for (const alias of book.aliases) bookByAlias.set(cleanBookKey(alias), book);
}

export function findBibleBook(value: string): BibleBook | null {
  return bookByAlias.get(cleanBookKey(value)) ?? null;
}

export function bibleBookByNumber(number: number): BibleBook | null {
  return BIBLE_BOOKS.find((book) => book.order === number) ?? null;
}

export interface ParsedReference {
  book: BibleBook;
  chapter: number;
  startVerse?: number;
  endVerse?: number;
  reference: string;
}

export function parseReference(input: string): ParsedReference | null {
  const normalized = input
    .trim()
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\s+/g, ' ');
  if (!normalized) return null;

  const match = normalized.match(/^(.+?)\s+(\d+)(?:\s*[:.]\s*(\d+)(?:\s*-\s*(\d+))?)?$/);
  if (!match) return null;

  const book = findBibleBook(match[1]!);
  const chapter = Number(match[2]);
  if (!book || !Number.isInteger(chapter) || chapter < 1) return null;

  let startVerse = match[3] ? Number(match[3]) : undefined;
  let endVerse = match[4] ? Number(match[4]) : startVerse;
  if (startVerse !== undefined && (!Number.isInteger(startVerse) || startVerse < 1)) return null;
  if (endVerse !== undefined && (!Number.isInteger(endVerse) || endVerse < 1)) return null;
  if (startVerse !== undefined && endVerse !== undefined && endVerse < startVerse) {
    [startVerse, endVerse] = [endVerse, startVerse];
  }

  const reference =
    startVerse === undefined
      ? `${book.name} ${chapter}`
      : `${book.name} ${chapter}:${startVerse}${endVerse && endVerse !== startVerse ? `-${endVerse}` : ''}`;

  return { book, chapter, startVerse, endVerse, reference };
}
