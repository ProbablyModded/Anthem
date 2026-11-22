import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';

interface UsageRow {
  service_date: string;
  service_title: string;
  title: string;
  author: string;
  ccli: string;
  used_at: string;
}

function isoDate(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? fallback : value;
}

function startOfYear(): string {
  return `${new Date().getFullYear()}-01-01`;
}

function endOfYear(): string {
  return `${new Date().getFullYear()}-12-31`;
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export const reportRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/reports/ccli', { preHandler: requireAuth }, async (request, reply) => {
    const query = request.query as { from?: string; to?: string; format?: string };
    const from = isoDate(query.from, startOfYear());
    const to = isoDate(query.to, endOfYear());
    const rows = db
      .prepare(
        `SELECT service_date, service_title, title, author, ccli, used_at
         FROM song_usage
         WHERE service_date >= ? AND service_date <= ?
         ORDER BY service_date DESC, title COLLATE NOCASE`,
      )
      .all(from, to) as unknown as UsageRow[];

    if (query.format === 'csv') {
      const lines = [
        ['Service date', 'Service', 'Song', 'Author', 'CCLI', 'Recorded at'].map(csvCell).join(','),
        ...rows.map((row) =>
          [row.service_date, row.service_title, row.title, row.author, row.ccli, row.used_at].map(csvCell).join(','),
        ),
      ];
      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="anthem-ccli-${from}-to-${to}.csv"`);
      return `\uFEFF${lines.join('\r\n')}\r\n`;
    }

    const uniqueSongs = new Set(rows.map((row) => row.ccli || row.title.toLowerCase())).size;
    return {
      from,
      to,
      rows: rows.map((row) => ({
        serviceDate: row.service_date,
        serviceTitle: row.service_title,
        title: row.title,
        author: row.author,
        ccli: row.ccli,
        usedAt: row.used_at,
      })),
      totals: { uses: rows.length, songs: uniqueSongs },
    };
  });
};
