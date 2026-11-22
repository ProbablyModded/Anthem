import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { SlideStyle } from '@anthem/shared';
import { allSlideStyles, builtInStyles, sanitizeSlideStyle, setCustomStyles } from '@anthem/shared';
import { settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';

const KEY = 'slideStyles';

/** Saved themes and templates, kept in settings and registered for slide generation. */
export function readCustomStyles(): SlideStyle[] {
  try {
    const parsed = JSON.parse(settings.get(KEY, '[]')) as unknown[];
    return Array.isArray(parsed)
      ? parsed
          .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
          .map((entry) => sanitizeSlideStyle(entry, typeof entry.id === 'string' ? entry.id : randomUUID()))
      : [];
  } catch {
    return [];
  }
}

function writeCustomStyles(styles: SlideStyle[]) {
  settings.set(KEY, JSON.stringify(styles));
  setCustomStyles(styles);
}

export function loadCustomStyles() {
  setCustomStyles(readCustomStyles());
}

export const themeRoutes: FastifyPluginAsync = async (app) => {
  loadCustomStyles();

  app.get('/api/themes', { preHandler: requireAuth }, async () => {
    // Re-read so a change on one server process is never stale.
    loadCustomStyles();
    return { styles: allSlideStyles() };
  });

  app.post('/api/themes', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const styles = readCustomStyles();
    if (styles.length >= 200) return reply.code(400).send({ error: 'You already have 200 themes and templates.' });
    const now = new Date().toISOString();
    const style = { ...sanitizeSlideStyle(request.body, `style-${randomUUID()}`), createdAt: now, updatedAt: now };
    writeCustomStyles([...styles, style]);
    return reply.code(201).send({ style });
  });

  app.put('/api/themes/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (builtInStyles().some((style) => style.id === id)) {
      return reply.code(400).send({ error: 'Built-in themes can be duplicated, then edited. Colors and fonts can be tweaked in Settings.' });
    }
    const styles = readCustomStyles();
    const existing = styles.find((style) => style.id === id);
    if (!existing) return reply.code(404).send({ error: 'Theme not found.' });
    const style = {
      ...sanitizeSlideStyle({ ...(request.body as object), kind: (request.body as { kind?: unknown })?.kind ?? existing.kind }, id),
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    writeCustomStyles(styles.map((entry) => (entry.id === id ? style : entry)));
    return { style };
  });

  app.delete('/api/themes/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const styles = readCustomStyles();
    if (!styles.some((style) => style.id === id)) return reply.code(404).send({ error: 'Theme not found.' });
    writeCustomStyles(styles.filter((style) => style.id !== id));
    return { ok: true };
  });
};
