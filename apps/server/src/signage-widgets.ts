import { createHash } from 'node:crypto';
import type { SignageCalendarEvent, SignageElement, SignageWeather, SignageWidgetData } from '@anthem/shared';
import { weatherCondition } from '@anthem/shared';
import { db } from './db.js';

/**
 * Live data for weather and calendar elements. The server fetches each source
 * (screens never do), caches the result, and keeps serving the last good copy
 * when the internet or the provider is temporarily unavailable.
 */

const inFlight = new Map<string, Promise<SignageWidgetData>>();

function cacheKey(element: SignageElement): string | null {
  if (element.type === 'weather') {
    if (element.weatherLatitude === null && element.weatherLongitude === null && !element.weatherLocation.trim()) return null;
    return `weather:${hash([element.weatherLocation.trim().toLowerCase(), element.weatherLatitude, element.weatherLongitude, element.weatherUnits])}`;
  }
  if (element.type === 'calendar') {
    if (!element.sourceUrl) return null;
    return `calendar:${hash([element.sourceUrl])}`;
  }
  return null;
}

function hash(parts: unknown[]): string {
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 20);
}

function readCache(key: string): SignageWidgetData | null {
  const row = db.prepare('SELECT data FROM signage_widget_cache WHERE key = ?').get(key) as { data: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.data) as SignageWidgetData;
  } catch {
    return null;
  }
}

function writeCache(key: string, data: SignageWidgetData) {
  db.prepare(
    `INSERT INTO signage_widget_cache (key, data, refreshed_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET data = excluded.data, refreshed_at = excluded.refreshed_at`,
  ).run(key, JSON.stringify(data), data.refreshedAt);
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/json', 'User-Agent': 'Anthem-Signage/1.0' },
  });
  if (!response.ok) throw new Error(`The provider answered ${response.status}.`);
  return response.json();
}

async function fetchWeather(element: SignageElement): Promise<SignageWeather> {
  let latitude = element.weatherLatitude;
  let longitude = element.weatherLongitude;
  let label = element.weatherLocation.trim();
  if (latitude === null || longitude === null) {
    if (!label) throw new Error('Enter a city, postal code, or latitude and longitude.');
    const geo = (await fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(label)}`,
    )) as { results?: Array<{ latitude: number; longitude: number; name: string; admin1?: string }> };
    const place = geo.results?.[0];
    if (!place) throw new Error(`No place was found for “${label}”. Try a city name or coordinates.`);
    latitude = place.latitude;
    longitude = place.longitude;
    label = label || [place.name, place.admin1].filter(Boolean).join(', ');
  }
  const celsius = element.weatherUnits === 'celsius';
  const forecast = (await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
      '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=1&timezone=auto' +
      `&temperature_unit=${celsius ? 'celsius' : 'fahrenheit'}&wind_speed_unit=${celsius ? 'kmh' : 'mph'}`,
  )) as {
    current?: Record<string, number>;
    daily?: Record<string, number[]>;
  };
  const current = forecast.current ?? {};
  const daily = forecast.daily ?? {};
  const round = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);
  const condition = weatherCondition(Number(current.weather_code ?? 3));
  return {
    location: label || `${latitude}, ${longitude}`,
    temperature: round(current.temperature_2m),
    feelsLike: round(current.apparent_temperature),
    high: round(daily.temperature_2m_max?.[0]),
    low: round(daily.temperature_2m_min?.[0]),
    precipitation: round(daily.precipitation_probability_max?.[0]),
    humidity: round(current.relative_humidity_2m),
    wind: round(current.wind_speed_10m),
    units: celsius ? 'celsius' : 'fahrenheit',
    ...condition,
  };
}

function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
}

function icsDate(value: string, params: string): { iso: string; allDay: boolean } | null {
  const allDay = /VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(value);
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', z] = match;
  // Times without Z are treated as the server's local time (TZID handling kept simple).
  const date = z
    ? new Date(Date.UTC(+y!, +mo! - 1, +d!, +h, +mi, +s))
    : new Date(+y!, +mo! - 1, +d!, +h, +mi, +s);
  return Number.isNaN(date.valueOf()) ? null : { iso: date.toISOString(), allDay };
}

function icsText(value: string): string {
  return value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

async function fetchCalendar(element: SignageElement): Promise<SignageCalendarEvent[]> {
  const url = element.sourceUrl.replace(/^webcal:/i, 'https:');
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'Anthem-Signage/1.0' } });
  if (!response.ok) throw new Error(`The calendar answered ${response.status}.`);
  const lines = unfoldIcs(await response.text());
  const events: SignageCalendarEvent[] = [];
  let current: Partial<SignageCalendarEvent> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = {};
    else if (line === 'END:VEVENT') {
      if (current?.title && current.startsAt) {
        events.push({
          title: current.title,
          location: current.location ?? '',
          startsAt: current.startsAt,
          endsAt: current.endsAt ?? null,
          allDay: Boolean(current.allDay),
        });
      }
      current = null;
    } else if (current) {
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const [name = '', ...params] = line.slice(0, colon).split(';');
      const value = line.slice(colon + 1);
      const paramText = params.join(';');
      if (name === 'SUMMARY') current.title = icsText(value);
      else if (name === 'LOCATION') current.location = icsText(value);
      else if (name === 'DTSTART') {
        const parsed = icsDate(value, paramText);
        if (parsed) {
          current.startsAt = parsed.iso;
          current.allDay = parsed.allDay;
        }
      } else if (name === 'DTEND') {
        current.endsAt = icsDate(value, paramText)?.iso ?? null;
      }
    }
  }
  const now = Date.now();
  return events
    .filter((event) => new Date(event.endsAt ?? event.startsAt).getTime() >= now - 60 * 60 * 1000)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 20);
}

async function refresh(element: SignageElement, key: string): Promise<SignageWidgetData> {
  const previous = readCache(key);
  try {
    const data: SignageWidgetData =
      element.type === 'weather'
        ? { refreshedAt: new Date().toISOString(), weather: await fetchWeather(element) }
        : { refreshedAt: new Date().toISOString(), events: await fetchCalendar(element) };
    writeCache(key, data);
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Live data is unavailable.';
    // Keep showing the last good result, marked with the error for editors.
    if (previous && !previous.error) return { ...previous, error: message };
    const failed: SignageWidgetData = { refreshedAt: new Date().toISOString(), error: message };
    return failed;
  }
}

/** Returns cached data when fresh, otherwise refreshes (shared across screens). */
export async function widgetData(element: SignageElement, force = false): Promise<SignageWidgetData | null> {
  const key = cacheKey(element);
  if (!key) return null;
  const cached = readCache(key);
  const ageMs = cached ? Date.now() - new Date(cached.refreshedAt).getTime() : Infinity;
  if (!force && cached && !cached.error && ageMs < element.refreshMinutes * 60 * 1000) return cached;
  const running = inFlight.get(key);
  if (running) return running;
  const task = refresh(element, key).finally(() => inFlight.delete(key));
  inFlight.set(key, task);
  return task;
}

export async function widgetsFor(elements: SignageElement[]): Promise<Record<string, SignageWidgetData>> {
  const entries = await Promise.all(
    elements
      .filter((element) => element.type === 'weather' || element.type === 'calendar')
      .map(async (element) => [element.id, await widgetData(element)] as const),
  );
  return Object.fromEntries(entries.filter((entry): entry is [string, SignageWidgetData] => Boolean(entry[1])));
}
