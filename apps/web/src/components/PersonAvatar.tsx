import { personColor, personInitials } from '@anthem/shared';

/** A person as a colored circle with their first and last initials (same color everywhere). */
export function PersonAvatar({ id, name, size = 20, title }: { id: string; name: string; size?: number; title?: string }) {
  return (
    <span
      className="person-avatar"
      title={title ?? name}
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.42)), background: personColor(id) }}
    >
      {personInitials(name)}
    </span>
  );
}
