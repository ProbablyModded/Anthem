import type { ServiceItem } from './types.js';

/**
 * The four parts of a service, each can be turned on or off:
 *   Pre-Service loop (items in section 'pre'), Countdown ('warmup', plus an optional countdown
 *   video that ends exactly at the service time), Service ('service'), Post-Service loop ('post').
 * Kept per service in services.meta.sections (JSON).
 */
export interface SectionSpotify {
  playlistId: string;
  playlistName: string;
  /** Fade in / fade out length in ms. */
  fadeInMs: number;
  fadeOutMs: number;
  /** Target volume 0–100. */
  volume: number;
}

export interface LoopSection {
  enabled: boolean;
  /** Seconds each slide shows when it doesn't set its own auto-advance. */
  advanceSeconds: number;
  spotify: SectionSpotify | null;
}

export interface ServiceSectionsConfig {
  pre: LoopSection;
  countdown: {
    enabled: boolean;
    /** Countdown video (library or built-in id); it plays once and ends at the service time. */
    mediaId: string | null;
    /** Length of the countdown in seconds (the video's length when a video is chosen). */
    seconds: number;
  };
  service: { enabled: true };
  post: LoopSection & {
    /** Loop the Pre-Service items instead of Post-Service items. */
    sameAsPre: boolean;
  };
}

export const DEFAULT_SECTION_SPOTIFY: SectionSpotify = { playlistId: '', playlistName: '', fadeInMs: 4000, fadeOutMs: 4000, volume: 70 };

export function defaultServiceSections(): ServiceSectionsConfig {
  return {
    pre: { enabled: true, advanceSeconds: 8, spotify: null },
    countdown: { enabled: false, mediaId: null, seconds: 300 },
    service: { enabled: true },
    post: { enabled: true, advanceSeconds: 8, spotify: null, sameAsPre: false },
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function sanitizeSpotify(value: unknown): SectionSpotify | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const playlistId = typeof raw.playlistId === 'string' ? raw.playlistId.trim().slice(0, 200) : '';
  if (!playlistId) return null;
  return {
    playlistId,
    playlistName: typeof raw.playlistName === 'string' ? raw.playlistName.slice(0, 300) : '',
    fadeInMs: Math.round(clampNumber(raw.fadeInMs, 0, 20000, DEFAULT_SECTION_SPOTIFY.fadeInMs)),
    fadeOutMs: Math.round(clampNumber(raw.fadeOutMs, 0, 20000, DEFAULT_SECTION_SPOTIFY.fadeOutMs)),
    volume: Math.round(clampNumber(raw.volume, 5, 100, DEFAULT_SECTION_SPOTIFY.volume)),
  };
}

function sanitizeLoop(value: unknown, base: LoopSection): LoopSection {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    advanceSeconds: Math.round(clampNumber(raw.advanceSeconds, 2, 600, base.advanceSeconds)),
    spotify: raw.spotify === undefined ? base.spotify : sanitizeSpotify(raw.spotify),
  };
}

export function sanitizeServiceSections(value: unknown, base: ServiceSectionsConfig = defaultServiceSections()): ServiceSectionsConfig {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const countdown = (raw.countdown && typeof raw.countdown === 'object' ? raw.countdown : {}) as Record<string, unknown>;
  const post = (raw.post && typeof raw.post === 'object' ? raw.post : {}) as Record<string, unknown>;
  return {
    pre: sanitizeLoop(raw.pre, base.pre),
    countdown: {
      enabled: typeof countdown.enabled === 'boolean' ? countdown.enabled : base.countdown.enabled,
      mediaId:
        countdown.mediaId === null
          ? null
          : typeof countdown.mediaId === 'string' && countdown.mediaId
            ? countdown.mediaId.slice(0, 64)
            : base.countdown.mediaId,
      seconds: Math.round(clampNumber(countdown.seconds, 10, 3600, base.countdown.seconds)),
    },
    service: { enabled: true },
    post: { ...sanitizeLoop(raw.post, base.post), sameAsPre: typeof post.sameAsPre === 'boolean' ? post.sameAsPre : base.post.sameAsPre },
  };
}

/**
 * A service's section settings. Services saved before sections existed have none: they are
 * derived from what the service has (a section is on when it has items; the old single Spotify
 * playlist becomes the Pre-Service playlist).
 */
export function serviceSectionsFor(
  service: { meta?: Record<string, unknown> | null; spotifyPlaylistId?: string; spotifyPlaylistName?: string },
  items: Array<Pick<ServiceItem, 'section'>> = [],
): ServiceSectionsConfig {
  const stored = service.meta && typeof service.meta === 'object' ? (service.meta as Record<string, unknown>).sections : undefined;
  if (stored && typeof stored === 'object') return sanitizeServiceSections(stored);
  const base = defaultServiceSections();
  const has = (section: string) => items.some((item) => item.section === section);
  return {
    ...base,
    pre: {
      ...base.pre,
      enabled: items.length === 0 ? base.pre.enabled : has('pre'),
      spotify: service.spotifyPlaylistId ? { ...DEFAULT_SECTION_SPOTIFY, playlistId: service.spotifyPlaylistId, playlistName: service.spotifyPlaylistName ?? '' } : null,
    },
    countdown: { ...base.countdown, enabled: has('warmup') },
    post: { ...base.post, enabled: items.length === 0 ? base.post.enabled : has('post') },
  };
}

/** When the countdown starts: the service time minus its length (local date/time). */
export function countdownStart(serviceDate: string, serviceTime: string, seconds: number): Date | null {
  if (!serviceDate || !serviceTime) return null;
  const end = new Date(`${serviceDate}T${serviceTime}:00`);
  if (Number.isNaN(end.getTime())) return null;
  return new Date(end.getTime() - seconds * 1000);
}

export function formatClockDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
