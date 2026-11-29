import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { SlideStyle } from '@anthem/shared';
import {
  allSlideStyles,
  defaultBuiltInStyles,
  getBuiltInStyleState,
  sanitizeBuiltInStyleState,
  sanitizeSlideStyle,
  setBuiltInStyleState,
  setCustomStyles,
} from '@anthem/shared';
import type { BuiltInStyleState } from '@anthem/shared';
import { settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { defaultContentTemplates } from './settings.js';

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

/** Edits to the built-in themes and the deleted ones (restorable), kept in settings. */
const BUILT_IN_KEY = 'builtInStyles';

function readBuiltInState(): BuiltInStyleState {
  try {
    return sanitizeBuiltInStyleState(JSON.parse(settings.get(BUILT_IN_KEY, '{}')));
  } catch {
    return { overrides: {}, deleted: [] };
  }
}

function writeBuiltInState(state: BuiltInStyleState) {
  settings.set(BUILT_IN_KEY, JSON.stringify(state));
  setBuiltInStyleState(state);
}

export function loadCustomStyles() {
  setBuiltInStyleState(readBuiltInState());
  setCustomStyles(readCustomStyles());
}

function clearDefaultsFor(id: string) {
  const defaults = defaultContentTemplates();
  const remaining = Object.fromEntries(Object.entries(defaults).filter(([, styleId]) => styleId !== id));
  if (Object.keys(remaining).length !== Object.keys(defaults).length) {
    settings.set('defaultContentTemplates', JSON.stringify(remaining));
  }
}

export const themeRoutes: FastifyPluginAsync = async (app) => {
  loadCustomStyles();

  app.get('/api/themes', { preHandler: requireAuth }, async () => {
    // Re-read so a change on one server process is never stale.
    loadCustomStyles();
    return { styles: allSlideStyles(), builtInState: getBuiltInStyleState() };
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
    if (defaultBuiltInStyles().some((style) => style.id === id)) {
      // Built-in themes are edited in place; the shipped version can be restored.
      const state = readBuiltInState();
      const style = {
        ...sanitizeSlideStyle({ ...(request.body as object), kind: 'theme' }, id),
        builtIn: true,
        customized: true,
        updatedAt: new Date().toISOString(),
      };
      writeBuiltInState({ overrides: { ...state.overrides, [id]: style }, deleted: state.deleted.filter((entry) => entry !== id) });
      return { style };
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
    if (defaultBuiltInStyles().some((style) => style.id === id)) {
      // Hidden from the list (slides that already use it keep their look); "Restore built-in themes" brings it back.
      const state = readBuiltInState();
      const { [id]: _removed, ...overrides } = state.overrides;
      writeBuiltInState({ overrides, deleted: [...new Set([...state.deleted, id])] });
      clearDefaultsFor(id);
      return { ok: true };
    }
    const styles = readCustomStyles();
    if (!styles.some((style) => style.id === id)) return reply.code(404).send({ error: 'Theme not found.' });
    writeCustomStyles(styles.filter((style) => style.id !== id));
    // A deleted template stops being the default for its item type.
    clearDefaultsFor(id);
    return { ok: true };
  });

  /** Puts the built-in themes back as shipped: undoes edits and brings deleted ones back. */
  app.post('/api/themes/restore-built-ins', { preHandler: requireRole('admin', 'editor') }, async () => {
    writeBuiltInState({ overrides: {}, deleted: [] });
    return { styles: allSlideStyles(), builtInState: getBuiltInStyleState() };
  });
};
