/**
 * Signage studio model: reusable layouts, looping playlists, and signs that
 * combine one layout with playlist choices and are assigned to screens.
 * Positions are percentages of a 16:9 canvas so every screen size matches.
 */

export const SIGNAGE_ELEMENT_TYPES = [
  'playlist',
  'text',
  'media',
  'qr',
  'wifi',
  'clock',
  'weather',
  'calendar',
  'webpage',
  'empty',
] as const;
export type SignageElementType = (typeof SIGNAGE_ELEMENT_TYPES)[number];

export const SIGNAGE_ELEMENT_LABELS: Record<SignageElementType, string> = {
  playlist: 'Playlist',
  text: 'Text message',
  media: 'Image or logo',
  qr: 'QR code',
  wifi: 'Wi-Fi QR',
  clock: 'Time & date',
  weather: 'Weather',
  calendar: 'Calendar feed',
  webpage: 'Web page',
  empty: 'Empty',
};

export type SignageAlign = 'left' | 'center' | 'right';
export type SignageVerticalAlign = 'top' | 'middle' | 'bottom';
export type SignageFit = 'contain' | 'cover' | 'fill';

export interface SignageElement {
  id: string;
  type: SignageElementType;
  /** Percent of the canvas (0–100). */
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor: string;
  textColor: string;
  accentColor: string;
  title: string;
  content: string;
  /** Percent of the element height used for body text (1–40). */
  fontScale: number;
  fontWeight: number;
  textAlign: SignageAlign;
  verticalAlign: SignageVerticalAlign;
  /** Padding as percent of the element's shorter side. */
  padding: number;
  fit: SignageFit;
  mediaId: string;
  /** Default playlist for a playlist element; a sign can override it. */
  playlistId: string;
  sourceUrl: string;
  qrValue: string;
  qrLabel: string;
  qrPlacement: 'left' | 'right' | 'center';
  wifiNetwork: string;
  wifiPassword: string;
  wifiSecurity: 'WPA' | 'WEP' | 'nopass';
  wifiHidden: boolean;
  clockDisplay: 'both' | 'time' | 'date';
  clockFormat: '12h' | '24h';
  clockSeconds: boolean;
  weatherLocation: string;
  weatherLatitude: number | null;
  weatherLongitude: number | null;
  weatherUnits: 'fahrenheit' | 'celsius';
  weatherFields: string[];
  calendarMaxItems: number;
  refreshMinutes: number;
}

export interface SignageLayout {
  id: string;
  name: string;
  description: string;
  templateKey: 'information' | 'fullscreen' | 'welcome' | 'custom';
  backgroundColor: string;
  /** Information frame settings, kept so the frame can be regenerated. */
  frame: { bottomCount: number; sideCount: number; primary: string; secondary: string } | null;
  elements: SignageElement[];
  createdAt: string;
  updatedAt: string;
}

export interface SignagePlaylistItem {
  id: string;
  mediaId: string;
  title: string;
  durationSeconds: number;
  transition: 'fade' | 'cut' | 'slide';
  fit: SignageFit;
  volume: number;
  muted: boolean;
}

export interface SignagePlaylist {
  id: string;
  name: string;
  items: SignagePlaylistItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SignageSign {
  id: string;
  name: string;
  layoutId: string;
  /** Playlist element id → playlist id. */
  playlistAssignments: Record<string, string>;
  screenIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SignageWeather {
  location: string;
  temperature: number | null;
  feelsLike: number | null;
  high: number | null;
  low: number | null;
  precipitation: number | null;
  humidity: number | null;
  wind: number | null;
  units: 'fahrenheit' | 'celsius';
  conditions: string;
  icon: string;
}

export interface SignageCalendarEvent {
  title: string;
  location: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
}

export interface SignageWidgetData {
  refreshedAt: string;
  error?: string;
  weather?: SignageWeather;
  events?: SignageCalendarEvent[];
}

/** Everything a screen needs to play a sign. */
export interface SignageManifest {
  version: string;
  screen: { id: string; name: string };
  churchName: string;
  sign: { id: string; name: string } | null;
  layout: SignageLayout | null;
  /** Playlist element id → resolved playlist. */
  playlists: Record<string, SignagePlaylist>;
  widgets: Record<string, SignageWidgetData>;
}

const HEX = /^#[0-9a-f]{6}$/i;

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX.test(value) ? value : fallback;
}

function text(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' ? value.slice(0, max) : fallback;
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function signageId(prefix: string): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${random}`;
}

export const WEATHER_FIELDS = ['icon', 'temperature', 'conditions', 'high', 'low', 'precipitation', 'humidity', 'wind'] as const;

export function createSignageElement(type: SignageElementType, id = signageId('element')): SignageElement {
  const element: SignageElement = {
    id,
    type,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    backgroundColor: '#13261f',
    textColor: '#ffffff',
    accentColor: '#f0a35e',
    title: type === 'empty' ? '' : SIGNAGE_ELEMENT_LABELS[type],
    content: type === 'text' ? 'Add your message' : '',
    fontScale: 12,
    fontWeight: 650,
    textAlign: type === 'clock' || type === 'weather' ? 'center' : 'left',
    verticalAlign: 'middle',
    padding: 6,
    fit: 'contain',
    mediaId: '',
    playlistId: '',
    sourceUrl: '',
    qrValue: type === 'qr' ? 'https://example.org' : '',
    qrLabel: type === 'wifi' ? 'Scan to join Wi-Fi' : type === 'qr' ? 'Scan for details' : '',
    qrPlacement: 'left',
    wifiNetwork: type === 'wifi' ? 'Guest' : '',
    wifiPassword: '',
    wifiSecurity: 'WPA',
    wifiHidden: false,
    clockDisplay: 'both',
    clockFormat: '12h',
    clockSeconds: false,
    weatherLocation: '',
    weatherLatitude: null,
    weatherLongitude: null,
    weatherUnits: 'fahrenheit',
    weatherFields: ['icon', 'temperature', 'conditions', 'high', 'low'],
    calendarMaxItems: 4,
    refreshMinutes: 15,
  };
  return element;
}

export function normalizeSignageElement(raw: unknown): SignageElement {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const type = pick(input.type, SIGNAGE_ELEMENT_TYPES, 'text');
  const base = createSignageElement(type, text(input.id, 64) || signageId('element'));
  const x = num(input.x, 0, 98, base.x);
  const y = num(input.y, 0, 98, base.y);
  const lat = input.weatherLatitude === null || input.weatherLatitude === '' ? null : num(input.weatherLatitude, -90, 90, NaN);
  const lon = input.weatherLongitude === null || input.weatherLongitude === '' ? null : num(input.weatherLongitude, -180, 180, NaN);
  return {
    ...base,
    x,
    y,
    width: num(input.width, 2, 100 - x, Math.min(base.width, 100 - x)),
    height: num(input.height, 2, 100 - y, Math.min(base.height, 100 - y)),
    backgroundColor: color(input.backgroundColor, base.backgroundColor),
    textColor: color(input.textColor, base.textColor),
    accentColor: color(input.accentColor, base.accentColor),
    title: text(input.title, 160, base.title),
    content: text(input.content, 4000, base.content),
    fontScale: num(input.fontScale, 1, 40, base.fontScale),
    fontWeight: num(input.fontWeight, 100, 900, base.fontWeight),
    textAlign: pick(input.textAlign, ['left', 'center', 'right'] as const, base.textAlign),
    verticalAlign: pick(input.verticalAlign, ['top', 'middle', 'bottom'] as const, base.verticalAlign),
    padding: num(input.padding, 0, 30, base.padding),
    fit: pick(input.fit, ['contain', 'cover', 'fill'] as const, base.fit),
    mediaId: text(input.mediaId, 64),
    playlistId: text(input.playlistId, 64),
    sourceUrl: /^https?:\/\//i.test(text(input.sourceUrl, 2000)) ? text(input.sourceUrl, 2000) : '',
    qrValue: text(input.qrValue, 2000, base.qrValue),
    qrLabel: text(input.qrLabel, 160, base.qrLabel),
    qrPlacement: pick(input.qrPlacement, ['left', 'right', 'center'] as const, base.qrPlacement),
    wifiNetwork: text(input.wifiNetwork, 128, base.wifiNetwork),
    wifiPassword: text(input.wifiPassword, 256),
    wifiSecurity: pick(input.wifiSecurity, ['WPA', 'WEP', 'nopass'] as const, 'WPA'),
    wifiHidden: input.wifiHidden === true,
    clockDisplay: pick(input.clockDisplay, ['both', 'time', 'date'] as const, base.clockDisplay),
    clockFormat: pick(input.clockFormat, ['12h', '24h'] as const, base.clockFormat),
    clockSeconds: input.clockSeconds === true,
    weatherLocation: text(input.weatherLocation, 160),
    weatherLatitude: lat === null || Number.isNaN(lat) ? null : lat,
    weatherLongitude: lon === null || Number.isNaN(lon) ? null : lon,
    weatherUnits: pick(input.weatherUnits, ['fahrenheit', 'celsius'] as const, base.weatherUnits),
    weatherFields: Array.isArray(input.weatherFields)
      ? WEATHER_FIELDS.filter((field) => (input.weatherFields as unknown[]).includes(field))
      : base.weatherFields,
    calendarMaxItems: Math.round(num(input.calendarMaxItems, 1, 12, base.calendarMaxItems)),
    refreshMinutes: Math.round(num(input.refreshMinutes, 5, 1440, base.refreshMinutes)),
  };
}

export function normalizeSignageLayout(raw: unknown): Omit<SignageLayout, 'id' | 'createdAt' | 'updatedAt'> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const frame = input.frame && typeof input.frame === 'object' ? (input.frame as Record<string, unknown>) : null;
  const seen = new Set<string>();
  const elements = (Array.isArray(input.elements) ? input.elements : [])
    .slice(0, 40)
    .map(normalizeSignageElement)
    .map((element) => {
      if (seen.has(element.id)) element.id = signageId('element');
      seen.add(element.id);
      return element;
    });
  return {
    name: text(input.name, 160).trim() || 'Untitled layout',
    description: text(input.description, 500),
    templateKey: pick(input.templateKey, ['information', 'fullscreen', 'welcome', 'custom'] as const, 'custom'),
    backgroundColor: color(input.backgroundColor, '#101614'),
    frame: frame
      ? {
          bottomCount: Math.round(num(frame.bottomCount, 1, 5, 4)),
          sideCount: Math.round(num(frame.sideCount, 1, 3, 2)),
          primary: color(frame.primary, '#0d3b2c'),
          secondary: color(frame.secondary, '#0a2c21'),
        }
      : null,
    elements,
  };
}

export function normalizeSignagePlaylistItems(raw: unknown): SignagePlaylistItem[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 300).map((value) => {
    const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    return {
      id: text(input.id, 64) || signageId('item'),
      mediaId: text(input.mediaId, 64),
      title: text(input.title, 300),
      durationSeconds: Math.round(num(input.durationSeconds, 1, 86400, 10)),
      transition: pick(input.transition, ['fade', 'cut', 'slide'] as const, 'fade'),
      fit: pick(input.fit, ['contain', 'cover', 'fill'] as const, 'cover'),
      volume: Math.round(num(input.volume, 0, 100, 100)),
      muted: input.muted !== false,
    };
  }).filter((item) => item.mediaId);
}

function escapeWifi(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1');
}

export function wifiQrValue(element: Pick<SignageElement, 'wifiNetwork' | 'wifiPassword' | 'wifiSecurity' | 'wifiHidden'>): string {
  const security = element.wifiSecurity || 'WPA';
  const password = security === 'nopass' ? '' : escapeWifi(element.wifiPassword || '');
  return `WIFI:T:${security};S:${escapeWifi(element.wifiNetwork || '')};P:${password};H:${element.wifiHidden ? 'true' : 'false'};;`;
}

/**
 * The information frame: a 16:9 playlist area (80% × 80%), a right sidebar of
 * one to three slots, and a bottom strip of one to five slots, with alternating
 * colors. Existing elements keep their content when the frame is regenerated.
 */
export function informationFrame(
  bottomCount: number,
  sideCount: number,
  primary: string,
  secondary: string,
  existing: SignageElement[] = [],
): SignageElement[] {
  const previous = new Map(existing.map((element) => [element.id, element]));
  const place = (id: string, type: SignageElementType, x: number, y: number, width: number, height: number, background: string) => ({
    ...(previous.get(id) ?? createSignageElement(type, id)),
    id,
    x,
    y,
    width,
    height,
    backgroundColor: background,
  });
  const result: SignageElement[] = [place('main-playlist', 'playlist', 0, 0, 80, 80, '#000000')];
  for (let index = 0; index < sideCount; index += 1) {
    const top = Math.round((80 * index) / sideCount);
    const bottom = Math.round((80 * (index + 1)) / sideCount);
    result.push(place(`side-${index + 1}`, index === 0 ? 'clock' : 'text', 80, top, 20, bottom - top, index % 2 ? secondary : primary));
  }
  for (let index = 0; index < bottomCount; index += 1) {
    const left = Math.round((100 * index) / bottomCount);
    const right = Math.round((100 * (index + 1)) / bottomCount);
    const fallback: SignageElementType = (['weather', 'wifi', 'text', 'qr', 'text'] as const)[index] ?? 'text';
    let background = index % 2 ? primary : secondary;
    // The far-right bottom slot always contrasts with the lowest sidebar slot.
    if (index === bottomCount - 1) {
      const sideBottom = (sideCount - 1) % 2 ? secondary : primary;
      background = sideBottom === primary ? secondary : primary;
    }
    result.push(place(`bottom-${index + 1}`, fallback, left, 80, right - left, 20, background));
  }
  return result;
}

export function starterLayout(kind: 'information' | 'fullscreen' | 'welcome'): Omit<SignageLayout, 'id' | 'createdAt' | 'updatedAt'> {
  if (kind === 'information') {
    const frame = { bottomCount: 4, sideCount: 2, primary: '#0d3b2c', secondary: '#0a2c21' };
    return {
      name: 'New information sign',
      description: 'A 16:9 playlist with a persistent information frame.',
      templateKey: 'information',
      backgroundColor: '#101614',
      frame,
      elements: informationFrame(frame.bottomCount, frame.sideCount, frame.primary, frame.secondary),
    };
  }
  if (kind === 'fullscreen') {
    return {
      name: 'New full-screen sign',
      description: 'One playlist fills the entire display.',
      templateKey: 'fullscreen',
      backgroundColor: '#000000',
      frame: null,
      elements: [{ ...createSignageElement('playlist', 'main-playlist'), backgroundColor: '#000000' }],
    };
  }
  const title = {
    ...createSignageElement('text', 'welcome-title'),
    x: 6,
    y: 8,
    width: 88,
    height: 26,
    content: 'Welcome',
    fontScale: 40,
    textAlign: 'center' as const,
    backgroundColor: '#101614',
  };
  const playlist = { ...createSignageElement('playlist', 'welcome-playlist'), x: 6, y: 40, width: 62, height: 52, backgroundColor: '#000000' };
  const clock = { ...createSignageElement('clock', 'welcome-clock'), x: 70, y: 40, width: 24, height: 52 };
  return {
    name: 'New welcome sign',
    description: 'A welcome message, a media playlist, and a clock.',
    templateKey: 'welcome',
    backgroundColor: '#101614',
    frame: null,
    elements: [title, playlist, clock],
  };
}

/** Weather codes from Open-Meteo (WMO) to a label and a simple icon key. */
export function weatherCondition(code: number): { conditions: string; icon: string } {
  if (code === 0) return { conditions: 'Clear', icon: 'sun' };
  if (code <= 2) return { conditions: 'Partly cloudy', icon: 'cloud-sun' };
  if (code === 3) return { conditions: 'Cloudy', icon: 'cloud' };
  if (code === 45 || code === 48) return { conditions: 'Fog', icon: 'fog' };
  if (code >= 51 && code <= 57) return { conditions: 'Drizzle', icon: 'drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { conditions: 'Rain', icon: 'rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { conditions: 'Snow', icon: 'snow' };
  if (code >= 95) return { conditions: 'Thunderstorms', icon: 'storm' };
  return { conditions: 'Mixed', icon: 'cloud' };
}
