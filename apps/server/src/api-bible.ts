/**
 * API.Bible (api.bible): licensed translations looked up live with the church's own API key,
 * instead of imported files. A translation added from API.Bible is a row in bible_translations
 * with `remote_id` set; its verses are fetched when needed (never stored in the database) and
 * kept in memory for a short while. Scripture already placed on slides is plain text, so the
 * presenter never needs API.Bible on Sunday.
 *
 * The key never reaches the browser. Each passage shown reports a Fair Use (FUMS) view to
 * API.Bible, as its terms ask.
 */
import { randomUUID } from 'node:crypto';
import type { BibleVerse, ParsedReference } from '@anthem/shared';
import { BIBLE_BOOKS } from '@anthem/shared';
import { settings } from './db.js';

const DEFAULT_BASE = 'https://rest.api.bible/v1';
const sessionId = randomUUID();

export function apiBibleKey(): string {
  return (process.env.API_BIBLE_KEY || settings.get('apiBibleKey', '')).trim();
}

export function apiBibleBase(): string {
  return (process.env.API_BIBLE_URL || settings.get('apiBibleUrl', '') || DEFAULT_BASE).trim().replace(/\/+$/, '');
}

export class ApiBibleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_MS = 15 * 60 * 1000;

async function request<T>(path: string, params: Record<string, string> = {}, key = apiBibleKey()): Promise<T> {
  if (!key) throw new ApiBibleError('API.Bible is not set up. An administrator can add the church’s API key on the Bible page.', 400);
  const url = new URL(`${apiBibleBase()}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const cacheKey = `${key.slice(-6)} ${url}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  let response: Response;
  try {
    response = await fetch(url, { headers: { 'api-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new ApiBibleError('Could not reach API.Bible. Check the server’s internet connection.', 502);
  }
  if (!response.ok) {
    const message =
      response.status === 401
        ? 'API.Bible did not accept the API key.'
        : response.status === 403
          ? 'This Bible is not part of the church’s API.Bible plan.'
          : response.status === 404
            ? 'API.Bible has no such passage in this translation.'
            : response.status === 429
              ? 'API.Bible’s monthly limit for this key has been reached.'
              : `API.Bible answered ${response.status}.`;
    throw new ApiBibleError(message, response.status === 404 ? 404 : response.status === 401 || response.status === 403 ? 400 : 502);
  }
  const value = (await response.json()) as T;
  cache.set(cacheKey, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return value;
}

/** Reports a view of a passage to API.Bible's Fair Use system (best effort, never blocks). */
function reportFums(meta: Record<string, unknown> | undefined) {
  const token = typeof meta?.fumsToken === 'string' ? meta.fumsToken : typeof meta?.fumsId === 'string' ? meta.fumsId : '';
  if (!token) return;
  const url = new URL(process.env.API_BIBLE_FUMS_URL || 'https://fums.api.bible/f3');
  url.searchParams.set('t', token);
  url.searchParams.set('dId', sessionId);
  url.searchParams.set('sId', sessionId);
  void fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
}

export interface ApiBibleSummary {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  description: string;
}

interface RawBible {
  id: string;
  name?: string;
  nameLocal?: string;
  abbreviation?: string;
  abbreviationLocal?: string;
  description?: string;
  language?: { id?: string; name?: string };
  copyright?: string;
}

const summary = (bible: RawBible): ApiBibleSummary => ({
  id: String(bible.id),
  name: String(bible.name || bible.nameLocal || bible.abbreviation || bible.id),
  abbreviation: String(bible.abbreviationLocal || bible.abbreviation || '').slice(0, 20),
  language: String(bible.language?.name || bible.language?.id || ''),
  description: String(bible.description || ''),
});

/** The Bibles the key can use (optionally one language, ISO 639-3 like "eng"). */
export async function listApiBibles(language = '', key?: string): Promise<ApiBibleSummary[]> {
  const result = await request<{ data: RawBible[] }>('/bibles', language ? { language } : {}, key);
  return (result.data ?? []).map(summary).sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name));
}

export async function getApiBible(id: string): Promise<ApiBibleSummary & { copyright: string }> {
  const result = await request<{ data: RawBible }>(`/bibles/${encodeURIComponent(id)}`);
  return { ...summary(result.data), copyright: String(result.data.copyright || '').replace(/<[^>]+>/g, '').trim() };
}

interface ContentNode {
  type?: string;
  name?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  items?: ContentNode[];
}

/**
 * Verse text from API.Bible's JSON content: text nodes carry `attrs.verseId` ("JHN.3.16");
 * verse-number tags and notes are left out.
 */
export function versesFromContent(content: ContentNode[]): Map<string, string> {
  const verses = new Map<string, string>();
  const walk = (nodes: ContentNode[] | undefined, inheritedVerse: string) => {
    for (const node of nodes ?? []) {
      if (node.type === 'tag' && (node.name === 'verse' || node.name === 'note')) continue;
      const verseId = typeof node.attrs?.verseId === 'string' ? node.attrs.verseId : inheritedVerse;
      if (node.type === 'text' && typeof node.text === 'string' && verseId) {
        verses.set(verseId, `${verses.get(verseId) ?? ''}${node.text}`);
      }
      if (node.items) walk(node.items, verseId);
    }
  };
  walk(content, '');
  for (const [id, text] of verses) verses.set(id, text.replace(/\s+/g, ' ').trim());
  return verses;
}

function toVerses(map: Map<string, string>): BibleVerse[] {
  const result: BibleVerse[] = [];
  for (const [id, text] of map) {
    const [bookId, chapter, verse] = id.split('.');
    const book = BIBLE_BOOKS.find((entry) => entry.id === bookId);
    if (!book || !text) continue;
    result.push({ bookId: book.id, bookName: book.name, testament: book.testament, bookOrder: book.order, chapter: Number(chapter), verse: Number(verse), text });
  }
  return result.sort((a, b) => a.bookOrder - b.bookOrder || a.chapter - b.chapter || a.verse - b.verse);
}

const CONTENT = {
  'content-type': 'json',
  'include-notes': 'false',
  'include-titles': 'false',
  'include-chapter-numbers': 'false',
  'include-verse-numbers': 'false',
  'include-verse-spans': 'false',
};

/** The verses of a reference ("John 3:16-18", or a whole chapter). */
export async function apiBiblePassage(bibleId: string, parsed: ParsedReference): Promise<BibleVerse[]> {
  const chapterId = `${parsed.book.id}.${parsed.chapter}`;
  const path =
    parsed.startVerse === undefined
      ? `/bibles/${encodeURIComponent(bibleId)}/chapters/${chapterId}`
      : `/bibles/${encodeURIComponent(bibleId)}/passages/${chapterId}.${parsed.startVerse}-${chapterId}.${parsed.endVerse ?? parsed.startVerse}`;
  const result = await request<{ data: { content: ContentNode[] | string }; meta?: Record<string, unknown> }>(path, CONTENT);
  reportFums(result.meta);
  const content = Array.isArray(result.data?.content) ? result.data.content : [];
  return toVerses(versesFromContent(content));
}

/** Keyword search (all words must match), in canonical order. */
export async function apiBibleSearch(bibleId: string, query: string, limit: number): Promise<BibleVerse[]> {
  const result = await request<{ data: { verses?: Array<{ id: string; text: string }> }; meta?: Record<string, unknown> }>(
    `/bibles/${encodeURIComponent(bibleId)}/search`,
    { query, limit: String(limit), sort: 'canonical' },
  );
  reportFums(result.meta);
  return toVerses(new Map((result.data?.verses ?? []).map((verse) => [verse.id, String(verse.text ?? '').replace(/\s+/g, ' ').trim()])));
}
