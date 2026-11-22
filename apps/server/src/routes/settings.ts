import type { FastifyPluginAsync } from 'fastify';
import type { ThemeOverrides } from '@anthem/shared';
import { setThemeOverrides } from '@anthem/shared';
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

export const settingsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/settings', { preHandler: requireAuth }, async () => {
    return { settings: { churchName: settings.get('churchName', 'Anthem Church'), themes: readThemes() } };
  });

  app.put('/api/settings', { preHandler: requireRole('admin') }, async (request, reply) => {
    const body = (request.body ?? {}) as { churchName?: unknown; themes?: unknown };
    const hasChurchName = typeof body.churchName === 'string' && body.churchName.trim().length > 0;
    const hasThemes = body.themes !== undefined;
    if (!hasChurchName && !hasThemes) {
      return reply.code(400).send({ error: 'Send a church name or theme settings.' });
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
    return { settings: { churchName, themes } };
  });

  app.get('/api/public', async () => {
    return {
      churchName: settings.get('churchName', 'Anthem Church'),
      version: '0.1.0',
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
