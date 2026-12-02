/**
 * How people show up to each other while editing: a colored circle with their initials, and the
 * same color for their cursor and selection outlines. The color comes from the person's id, so
 * it is the same on every screen and every visit.
 */

/** First and last initial ("Nick Highland" → "NH"; "admin@church.org" → "A"; "Cher" → "C"). */
export function personInitials(name: string): string {
  const words = name
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0]!.charAt(0);
  const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

/** Readable on dark and light backgrounds, distinct from each other. */
export const PERSON_COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f08c00', '#0c8599', '#e64980', '#5f3dc4', '#c92a2a', '#5c940d'];

export function personColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_COLORS[hash % PERSON_COLORS.length]!;
}
