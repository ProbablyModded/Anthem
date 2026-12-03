import type {
  Comment,
  CustomFont,
  Media,
  Service,
  ServiceItem,
  Slide,
  Snapshot,
  Song,
  SongSection,
  User,
} from '@anthem/shared';
import { normalizeSongArrangements, sanitizeSlides, sanitizeSongSource, sanitizeCcliMeta, songArrangements } from '@anthem/shared';

function parseJsonList(value: unknown): unknown[] {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

type Row = Record<string, unknown>;

function str(row: Row, key: string, fallback = ''): string {
  const value = row[key];
  return typeof value === 'string' ? value : fallback;
}

function num(row: Row, key: string, fallback = 0): number {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nullableStr(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

export function toUser(row: Row): User {
  return {
    id: str(row, 'id'),
    email: str(row, 'email'),
    name: str(row, 'name'),
    role: str(row, 'role', 'viewer') as User['role'],
    createdAt: str(row, 'created_at'),
  };
}

export function toSong(row: Row): Song {
  let sections: SongSection[] = [];
  try {
    const parsed = JSON.parse(str(row, 'sections', '[]'));
    if (Array.isArray(parsed)) {
      sections = parsed
        .filter((section) => section && typeof section === 'object')
        .map((section) => ({
          id: typeof section.id === 'string' ? section.id : String(Math.random()),
          label: typeof section.label === 'string' ? section.label : '',
          text: typeof section.text === 'string' ? section.text : '',
          chords: typeof section.chords === 'string' ? section.chords : '',
        }));
    }
  } catch {
    sections = [];
  }

  let arrangement: string[] = [];
  try {
    const parsed = JSON.parse(str(row, 'arrangement', '[]'));
    if (Array.isArray(parsed)) {
      arrangement = parsed.filter((value): value is string => typeof value === 'string');
    }
  } catch {
    arrangement = [];
  }

  return {
    id: str(row, 'id'),
    title: str(row, 'title'),
    author: str(row, 'author'),
    ccli: str(row, 'ccli'),
    copyright: str(row, 'copyright'),
    songKey: str(row, 'song_key'),
    tempo: str(row, 'tempo'),
    sections,
    arrangement,
    arrangements: songArrangements({ sections, arrangement, arrangements: normalizeSongArrangements(parseJsonList(row.arrangements), sections) }),
    activeArrangementId: str(row, 'active_arrangement') || undefined,
    source: (() => {
      try {
        return sanitizeSongSource(JSON.parse(str(row, 'source', '{}')));
      } catch {
        return null;
      }
    })(),
    ccliMeta: (() => {
      try {
        return sanitizeCcliMeta(JSON.parse(str(row, 'ccli_meta', '{}')));
      } catch {
        return null;
      }
    })(),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

export function toMedia(row: Row): Media {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(str(row, 'tags', '[]'));
    if (Array.isArray(parsed)) tags = parsed.filter((tag): tag is string => typeof tag === 'string').slice(0, 30);
  } catch {
    tags = [];
  }

  return {
    id: str(row, 'id'),
    filename: str(row, 'filename'),
    originalName: str(row, 'original_name'),
    mimeType: str(row, 'mime_type'),
    kind: str(row, 'kind', 'other') as Media['kind'],
    size: num(row, 'size'),
    width: num(row, 'width'),
    height: num(row, 'height'),
    duration: num(row, 'duration'),
    status: str(row, 'status', 'error') as Media['status'],
    error: nullableStr(row, 'error'),
    thumbFilename: nullableStr(row, 'thumb_filename'),
    tags,
    folder: str(row, 'folder'),
    trimStart: num(row, 'trim_start'),
    trimEnd: num(row, 'trim_end'),
    hasAlpha: num(row, 'has_alpha') === 1,
    createdAt: str(row, 'created_at'),
  };
}

export function toCustomFont(row: Row): CustomFont {
  return {
    id: str(row, 'id'),
    name: str(row, 'name'),
    filename: str(row, 'filename'),
    mimeType: str(row, 'mime_type'),
    createdAt: str(row, 'created_at'),
  };
}

export function toService(row: Row): Service {
  return {
    id: str(row, 'id'),
    title: str(row, 'title'),
    serviceDate: str(row, 'service_date'),
    serviceTime: str(row, 'service_time'),
    status: str(row, 'status', 'draft') as Service['status'],
    notes: str(row, 'notes'),
    spotifyPlaylistId: str(row, 'spotify_playlist_id'),
    spotifyPlaylistName: str(row, 'spotify_playlist_name'),
    meta: (() => {
      try {
        const parsed = JSON.parse(str(row, 'meta', '{}')) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    })(),
    version: num(row, 'version', 1),
    publishedVersion: row.published_version === null || row.published_version === undefined
      ? null
      : num(row, 'published_version'),
    createdBy: str(row, 'created_by'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

export function toServiceItem(row: Row): ServiceItem {
  let slides: Slide[] = [];
  try {
    slides = sanitizeSlides(JSON.parse(str(row, 'slides', '[]')));
  } catch {
    slides = [];
  }

  let meta: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(str(row, 'meta', '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed as Record<string, unknown>;
  } catch {
    meta = {};
  }

  return {
    id: str(row, 'id'),
    serviceId: str(row, 'service_id'),
    position: num(row, 'position'),
    section: str(row, 'section', 'service') as ServiceItem['section'],
    type: str(row, 'type', 'slides') as ServiceItem['type'],
    title: str(row, 'title'),
    sourceId: nullableStr(row, 'source_id'),
    slides,
    notes: str(row, 'notes'),
    meta,
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

export function toComment(row: Row): Comment {
  return {
    id: str(row, 'id'),
    serviceId: str(row, 'service_id'),
    itemId: nullableStr(row, 'item_id'),
    userId: str(row, 'user_id'),
    userName: str(row, 'user_name'),
    body: str(row, 'body'),
    resolved: num(row, 'resolved') === 1,
    createdAt: str(row, 'created_at'),
  };
}

export function toSnapshot(row: Row): Snapshot {
  return {
    id: str(row, 'id'),
    serviceId: str(row, 'service_id'),
    version: num(row, 'version'),
    createdBy: str(row, 'created_by'),
    createdAt: str(row, 'created_at'),
    payload: JSON.parse(str(row, 'payload', '{}')),
  };
}
