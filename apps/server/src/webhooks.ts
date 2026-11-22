import { createHmac } from 'node:crypto';
import { db } from './db.js';

export type WebhookEvent =
  | 'service.created'
  | 'service.updated'
  | 'service.published'
  | 'media.uploaded'
  | 'song.created'
  | 'song.updated'
  | 'comment.created';

interface WebhookRow {
  id: string;
  url: string;
  secret: string;
  events: string;
  enabled: number;
}

async function deliver(row: WebhookRow, event: WebhookEvent, payload: unknown): Promise<void> {
  let events: string[] = [];
  try {
    const parsed = JSON.parse(row.events);
    if (Array.isArray(parsed)) events = parsed.filter((value): value is string => typeof value === 'string');
  } catch {
    events = [];
  }
  if (events.length > 0 && !events.includes('*') && !events.includes(event)) return;

  const body = JSON.stringify({
    event,
    sentAt: new Date().toISOString(),
    data: payload,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Anthem-Webhook/0.1',
    'X-Anthem-Event': event,
  };
  if (row.secret) {
    headers['X-Anthem-Signature'] = `sha256=${createHmac('sha256', row.secret).update(body).digest('hex')}`;
  }
  try {
    await fetch(row.url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // A failing webhook must never block the church workflow.
  }
}

export function emitWebhook(event: WebhookEvent, payload: unknown): void {
  try {
    const rows = db.prepare('SELECT * FROM webhooks WHERE enabled = 1').all() as unknown as WebhookRow[];
    for (const row of rows) void deliver(row, event, payload);
  } catch {
    // Webhooks are best-effort.
  }
}
