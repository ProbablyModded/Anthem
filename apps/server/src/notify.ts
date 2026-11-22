import { randomUUID } from 'node:crypto';
import { db } from './db.js';

export function notifyUser(
  userId: string,
  body: string,
  options: { kind?: string; link?: string } = {},
): void {
  try {
    db.prepare(
      'INSERT INTO notifications (id, user_id, kind, body, link, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
    ).run(
      randomUUID(),
      userId,
      (options.kind ?? 'info').slice(0, 30),
      body.slice(0, 1000),
      (options.link ?? '').slice(0, 500),
      new Date().toISOString(),
    );
  } catch {
    // Notifications are best-effort.
  }
}

export function notifyRoles(
  roles: string[],
  body: string,
  options: { kind?: string; link?: string } = {},
): void {
  if (roles.length === 0) return;
  const placeholders = roles.map(() => '?').join(', ');
  try {
    const users = db
      .prepare(`SELECT id FROM users WHERE role IN (${placeholders})`)
      .all(...roles) as Array<{ id: string }>;
    for (const user of users) notifyUser(user.id, body, options);
  } catch {
    // Notifications are best-effort.
  }
}

/** Notifies users named with @Name or @email in a comment. */
export function notifyMentions(body: string, link: string, actorId: string): void {
  const mentions = [...body.matchAll(/@([\w.+-]+(?:@[\w.-]+)?)/g)].map((match) => match[1]!.toLowerCase());
  if (mentions.length === 0) return;
  try {
    const users = db.prepare('SELECT id, email, name FROM users').all() as Array<{
      id: string;
      email: string;
      name: string;
    }>;
    const targets = new Set<string>();
    for (const user of users) {
      if (user.id === actorId) continue;
      const normalizedName = user.name.toLowerCase().replace(/\s+/g, '');
      if (mentions.includes(user.email.toLowerCase()) || mentions.includes(normalizedName)) {
        targets.add(user.id);
      }
    }
    for (const userId of targets) notifyUser(userId, 'You were mentioned in a service comment.', { link });
  } catch {
    // Notifications are best-effort.
  }
}
