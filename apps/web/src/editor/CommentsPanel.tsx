import { useState } from 'react';
import { Check, MessageSquare, Send, X } from 'lucide-react';
import type { Comment } from '@anthem/shared';
import { api, formatDateTime } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../components/ui';

export function CommentsPanel({
  open,
  serviceId,
  itemId,
  itemTitle,
  comments,
  onClose,
  onAdded,
  onResolved,
}: {
  open: boolean;
  serviceId: string;
  itemId: string | null;
  itemTitle: string;
  comments: Comment[];
  onClose: () => void;
  onAdded: (comment: Comment) => void;
  onResolved: (id: string, resolved: boolean) => void;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const canResolve = user?.role !== 'viewer';

  if (!open) return null;

  const sorted = comments
    .slice()
    .sort((a, b) => Number(a.resolved) - Number(b.resolved) || b.createdAt.localeCompare(a.createdAt));

  const add = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      const data = await api<{ comment: Comment }>(`/api/services/${serviceId}/comments`, {
        method: 'POST',
        body: { body, itemId },
      });
      onAdded(data.comment);
      setBody('');
      notify('Comment added.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not add the comment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (comment: Comment) => {
    try {
      await api(`/api/services/${serviceId}/comments/${comment.id}`, {
        method: 'PATCH',
        body: { resolved: !comment.resolved },
      });
      onResolved(comment.id, !comment.resolved);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not update the comment.', 'error');
    }
  };

  return (
    <aside className="comments-panel">
      <header className="comments-head">
        <div>
          <span className="eyebrow">Review</span>
          <h3>Comments</h3>
          <p>{itemTitle ? `On “${itemTitle}”` : 'Service-wide'}</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close comments">
          <X size={18} />
        </button>
      </header>

      <div className="comments-list">
        {sorted.length === 0 ? (
          <div className="comments-empty">
            <MessageSquare size={22} />
            <p>No comments yet. Leave a note for the team.</p>
          </div>
        ) : (
          sorted.map((comment) => (
            <article className={comment.resolved ? 'comment resolved' : 'comment'} key={comment.id}>
              <div className="comment-meta">
                <strong>{comment.userName}</strong>
                <span>{formatDateTime(comment.createdAt)}</span>
              </div>
              <p>{comment.body}</p>
              {canResolve ? (
                <button type="button" className="comment-resolve" onClick={() => void resolve(comment)}>
                  <Check size={14} /> {comment.resolved ? 'Reopen' : 'Resolve'}
                </button>
              ) : null}
            </article>
          ))
        )}
      </div>

      <div className="comment-compose">
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={itemTitle ? `Comment on ${itemTitle}…` : 'Leave a comment for the team…'}
          rows={3}
        />
        <button type="button" className="button primary" onClick={add} disabled={busy || !body.trim()}>
          <Send size={15} /> {busy ? 'Sending…' : 'Comment'}
        </button>
      </div>
    </aside>
  );
}
