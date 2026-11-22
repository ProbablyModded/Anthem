import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { config } from '../config.js';
import { db, settings } from '../db.js';
import { requireAuth, requireRole } from '../auth.js';
import { mediaStream } from '../media.js';
import { toMedia } from '../mappers.js';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function episodeRow(id: string): Record<string, unknown> | undefined {
  return db
    .prepare(
      `SELECT e.*, m.original_name, m.mime_type, m.duration, m.size, m.filename
       FROM sermon_recordings e JOIN media m ON m.id = e.media_id WHERE e.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
}

export const podcastRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/podcast', { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare(
        `SELECT e.*, m.original_name, m.mime_type, m.duration, m.size, m.filename
         FROM sermon_recordings e JOIN media m ON m.id = e.media_id
         ORDER BY e.service_date DESC, e.created_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    return {
      episodes: rows.map((row) => ({
        id: String(row.id),
        mediaId: String(row.media_id),
        title: String(row.title ?? ''),
        description: String(row.description ?? ''),
        serviceDate: String(row.service_date ?? ''),
        published: Number(row.published ?? 0) === 1,
        duration: Number(row.duration ?? 0),
        size: Number(row.size ?? 0),
        createdAt: String(row.created_at ?? ''),
      })),
      feedUrl: `${config.publicUrl.replace(/\/+$/, '')}/api/podcast/feed.xml`,
    };
  });

  app.post('/api/podcast', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const mediaId = typeof body.mediaId === 'string' ? body.mediaId : '';
    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId) as Record<string, unknown> | undefined;
    if (!media) return reply.code(400).send({ error: 'Choose an uploaded audio file.' });
    if (toMedia(media).kind !== 'audio') return reply.code(400).send({ error: 'Podcast episodes must be audio files.' });
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 300) : '';
    if (!title) return reply.code(400).send({ error: 'Give the episode a title.' });
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO sermon_recordings (id, media_id, title, description, service_date, published, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      id,
      mediaId,
      title,
      typeof body.description === 'string' ? body.description.slice(0, 5000) : '',
      typeof body.serviceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate)
        ? body.serviceDate
        : now.slice(0, 10),
      body.published === false ? 0 : 1,
      now,
    );
    const created = episodeRow(id);
    return reply.code(201).send({
      episode: created
        ? {
            id: String(created.id),
            mediaId: String(created.media_id),
            title: String(created.title ?? ''),
            description: String(created.description ?? ''),
            serviceDate: String(created.service_date ?? ''),
            published: Number(created.published ?? 0) === 1,
            duration: Number(created.duration ?? 0),
            size: Number(created.size ?? 0),
            createdAt: String(created.created_at ?? ''),
          }
        : null,
    });
  });

  app.patch('/api/podcast/:id', { preHandler: requireRole('admin', 'editor') }, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!episodeRow(id)) return reply.code(404).send({ error: 'Episode not found.' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const updates: string[] = [];
    const values: Array<string | number> = [];
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      values.push(body.title.trim().slice(0, 300));
    }
    if (typeof body.description === 'string') {
      updates.push('description = ?');
      values.push(body.description.slice(0, 5000));
    }
    if (typeof body.serviceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.serviceDate)) {
      updates.push('service_date = ?');
      values.push(body.serviceDate);
    }
    if (typeof body.published === 'boolean') {
      updates.push('published = ?');
      values.push(body.published ? 1 : 0);
    }
    if (updates.length === 0) return reply.code(400).send({ error: 'Nothing to update.' });
    values.push(id);
    db.prepare(`UPDATE sermon_recordings SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return { ok: true };
  });

  app.delete('/api/podcast/:id', { preHandler: requireRole('admin', 'editor') }, async (request) => {
    db.prepare('DELETE FROM sermon_recordings WHERE id = ?').run((request.params as { id: string }).id);
    return { ok: true };
  });

  app.get('/api/podcast/feed.xml', async (_request, reply) => {
    const churchName = settings.get('churchName', 'Anthem Church');
    const base = config.publicUrl.replace(/\/+$/, '');
    const rows = db
      .prepare(
        `SELECT e.*, m.original_name, m.mime_type, m.size, m.duration
         FROM sermon_recordings e JOIN media m ON m.id = e.media_id
         WHERE e.published = 1 ORDER BY e.service_date DESC, e.created_at DESC LIMIT 200`,
      )
      .all() as Array<Record<string, unknown>>;
    const items = rows
      .map((row) => {
        const id = String(row.id);
        const date = new Date(`${String(row.service_date)}T12:00:00`);
        const pubDate = Number.isNaN(date.getTime()) ? new Date().toUTCString() : date.toUTCString();
        return `<item>
  <title>${escapeXml(String(row.title ?? 'Sermon'))}</title>
  <description>${escapeXml(String(row.description ?? ''))}</description>
  <pubDate>${pubDate}</pubDate>
  <guid isPermaLink="false">${escapeXml(id)}</guid>
  <enclosure url="${escapeXml(`${base}/api/podcast/${id}/audio`)}" length="${Number(row.size ?? 0)}" type="${escapeXml(String(row.mime_type ?? 'audio/mpeg'))}" />
  <itunes:duration>${Math.round(Number(row.duration ?? 0))}</itunes:duration>
</item>`;
      })
      .join('\n');
    reply.type('application/rss+xml; charset=utf-8');
    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
  <title>${escapeXml(churchName)}</title>
  <link>${escapeXml(base)}</link>
  <description>${escapeXml(`${churchName} sermon recordings`)}</description>
  <language>en-us</language>
  <itunes:author>${escapeXml(churchName)}</itunes:author>
  ${items}
</channel>
</rss>`;
  });

  app.get('/api/podcast/:id/audio', async (request, reply) => {
    const episode = db.prepare('SELECT * FROM sermon_recordings WHERE id = ?').get((request.params as { id: string }).id) as
      | Record<string, unknown>
      | undefined;
    if (!episode) return reply.code(404).send({ error: 'Episode not found.' });
    const mediaRow = db.prepare('SELECT * FROM media WHERE id = ?').get(String(episode.media_id)) as
      | Record<string, unknown>
      | undefined;
    if (!mediaRow) return reply.code(404).send({ error: 'Episode audio is missing.' });
    const media = toMedia(mediaRow);
    const stream = mediaStream(media, request.headers.range);
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'public, max-age=3600');
    if (stream.partial) {
      reply.code(206);
      reply.header('Content-Range', `bytes ${stream.start}-${stream.end}/${stream.size}`);
      reply.header('Content-Length', stream.end - stream.start + 1);
    }
    return reply.type(media.mimeType).send(stream.stream);
  });
};
