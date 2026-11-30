import type { FastifyPluginAsync } from 'fastify';
import type { DefaultContentTemplates, ThemeOverrides } from '@anthem/shared';
import { sanitizeDefaultContentTemplates, sanitizeSectionColors, setThemeOverrides } from '@anthem/shared';
import { db, settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';

function readThemes(): ThemeOverrides {
  try {
    const parsed = JSON.parse(settings.get('themes', '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sanitizeThemes(value: unknown): ThemeOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output: ThemeOverrides = {};
  for (const [themeId, raw] of Object.entries(value)) {
    if (!/^[a-z0-9_-]{1,40}$/i.test(themeId) || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const theme: ThemeOverrides[string] = {};
    for (const key of ['background', 'textColor', 'accent', 'fontFamily'] as const) {
      if (typeof entry[key] === 'string') theme[key] = entry[key].slice(0, 300);
    }
    if (Object.keys(theme).length > 0) output[themeId] = theme;
  }
  return output;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Start time new services get (HH:MM, 24h). Existing services are never changed. */
export function defaultServiceTime(): string {
  const value = settings.get('defaultServiceTime', '10:30');
  return TIME_PATTERN.test(value) ? value : '10:30';
}

/**
 * Whether changes need a team sign-off before publishing. Off by default: before this setting
 * existed, sign-off was advisory and never blocked publishing.
 */
export function requireSignoff(): boolean {
  return settings.get('requireSignoff', 'false') === 'true';
}

/** The default content template for each item type (song, scripture…), by style id. */
export function defaultContentTemplates(): DefaultContentTemplates {
  try {
    return sanitizeDefaultContentTemplates(JSON.parse(settings.get('defaultContentTemplates', '{}')));
  } catch {
    return {};
  }
}

/** The organization's colors for song section kinds (verse, chorus…); unset kinds use the pastel defaults. */
export function sectionColors(): Record<string, string> {
  try {
    return sanitizeSectionColors(JSON.parse(settings.get('sectionColors', '{}')));
  } catch {
    return {};
  }
}

function publicSettings() {
  return {
    churchName: settings.get('churchName', 'Anthem Church'),
    themes: readThemes(),
    defaultServiceTime: defaultServiceTime(),
    requireSignoff: requireSignoff(),
    defaultContentTemplates: defaultContentTemplates(),
    sectionColors: sectionColors(),
    liveSync: settings.get('liveSync', 'true') !== 'false',
  };
}

export const settingsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/settings', { preHandler: requireAuth }, async () => {
    return { settings: publicSettings() };
  });

  app.put('/api/settings', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as {
      churchName?: unknown;
      themes?: unknown;
      defaultServiceTime?: unknown;
      requireSignoff?: unknown;
      defaultContentTemplates?: unknown;
      liveSync?: unknown;
    };
    const hasChurchName = typeof body.churchName === 'string' && body.churchName.trim().length > 0;
    const hasThemes = body.themes !== undefined;
    const hasTime = body.defaultServiceTime !== undefined;
    const hasSignoff = body.requireSignoff !== undefined;
    const hasDefaults = body.defaultContentTemplates !== undefined;
    const hasLiveSync = typeof body.liveSync === 'boolean';
    if (!hasChurchName && !hasThemes && !hasTime && !hasSignoff && !hasDefaults && !hasLiveSync) {
      return reply.code(400).send({ error: 'Send a setting to change.' });
    }
    if (hasTime && (typeof body.defaultServiceTime !== 'string' || !TIME_PATTERN.test(body.defaultServiceTime))) {
      return reply.code(400).send({ error: 'Default service time must be HH:MM (24-hour).' });
    }
    if (hasSignoff && typeof body.requireSignoff !== 'boolean') {
      return reply.code(400).send({ error: 'requireSignoff must be true or false.' });
    }
    if (hasTime) settings.set('defaultServiceTime', body.defaultServiceTime as string);
    if (hasLiveSync) settings.set('liveSync', body.liveSync ? 'true' : 'false');
    if (hasSignoff) settings.set('requireSignoff', body.requireSignoff ? 'true' : 'false');
    if (hasDefaults) {
      settings.set('defaultContentTemplates', JSON.stringify(sanitizeDefaultContentTemplates(body.defaultContentTemplates)));
    }
    const churchName = hasChurchName
      ? (body.churchName as string).trim().slice(0, 200)
      : settings.get('churchName', 'Anthem Church');
    if (hasChurchName) settings.set('churchName', churchName);
    let themes = readThemes();
    if (hasThemes) {
      themes = sanitizeThemes(body.themes);
      settings.set('themes', JSON.stringify(themes));
      setThemeOverrides(themes);
    }
    return { settings: { ...publicSettings(), churchName, themes } };
  });

  // Editors can recolor section labels (right-click a label in the editor), not only admins.
  app.put('/api/settings/section-colors', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    const body = (request.body ?? {}) as { colors?: unknown };
    const colors = sanitizeSectionColors(body.colors);
    settings.set('sectionColors', JSON.stringify(colors));
    return { sectionColors: colors };
  });

  app.get('/api/public', async () => {
    return {
      churchName: settings.get('churchName', 'Anthem Church'),
      version: '0.3.0',
    };
  });

  app.get('/api/stats', { preHandler: requireAuth }, async () => {
    const songs = Number((db.prepare('SELECT COUNT(*) AS count FROM songs').get() as { count: number }).count);
    const media = Number((db.prepare('SELECT COUNT(*) AS count FROM media').get() as { count: number }).count);
    const services = Number((db.prepare('SELECT COUNT(*) AS count FROM services').get() as { count: number }).count);
    const users = Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count);
    return { stats: { songs, media, services, users } };
  });
};
