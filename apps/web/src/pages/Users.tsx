import { useEffect, useState } from 'react';
import type * as React from 'react';
import { KeyRound, Link2, Plus, Trash2, UserCog } from 'lucide-react';
import type { Role, User } from '@anthem/shared';
import { api, formatDateTime } from '../api';
import { PageHeader } from '../components/Shell';
import { Field, Modal, Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';

const roles: Role[] = ['admin', 'editor', 'viewer', 'musician'];

export function Users() {
  const { user: me } = useAuth();
  const { notify } = useToast();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [newPassword, setNewPassword] = useState('');
  const [resetLink, setResetLink] = useState<{ user: User; url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await api<{ users: User[] }>('/api/users');
      setUsers(data.users);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load the team.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await api<{ user: User }>('/api/users', {
        method: 'POST',
        body: { name, email, password, role },
      });
      setUsers((current) => [...current, data.user]);
      setCreating(false);
      setName('');
      setEmail('');
      setPassword('');
      setRole('editor');
      notify('Team member added.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not add the team member.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (user: User, nextRole: Role) => {
    try {
      const data = await api<{ user: User }>(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: { role: nextRole },
      });
      setUsers((current) => current.map((entry) => (entry.id === data.user.id ? data.user : entry)));
      notify('Role updated.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not change the role.', 'error');
    }
  };

  const remove = async (user: User) => {
    if (!window.confirm(`Remove ${user.name} from the team?`)) return;
    try {
      await api(`/api/users/${user.id}`, { method: 'DELETE' });
      setUsers((current) => current.filter((entry) => entry.id !== user.id));
      notify('Team member removed.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not remove the team member.', 'error');
    }
  };

  const createResetLink = async (user: User) => {
    try {
      const data = await api<{ url: string; expiresAt: string }>(`/api/users/${user.id}/reset-link`, {
        method: 'POST',
      });
      setResetLink({ user, ...data });
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create a reset link.', 'error');
    }
  };

  const resetPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetting) return;
    setBusy(true);
    try {
      await api(`/api/users/${resetting.id}`, { method: 'PATCH', body: { password: newPassword } });
      setResetting(null);
      setNewPassword('');
      notify('Password reset. Their other sessions were signed out.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not reset the password.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Team"
        title="People"
        description="Give the team the access they need. Editors can build services; viewers can review and comment."
        actions={
          <button type="button" className="button primary" onClick={() => setCreating(true)}>
            <Plus size={17} /> Add person
          </button>
        }
      />

      <div className="panel">
        {loading ? (
          <Spinner label="Loading team…" />
        ) : (
          <div className="user-table">
            <div className="user-table-head">
              <span>Person</span>
              <span>Role</span>
              <span>Added</span>
              <span />
            </div>
            {users.map((user) => (
              <div className="user-table-row" key={user.id}>
                <div className="user-cell">
                  <div className="avatar">{(user.name || '?').slice(0, 1).toUpperCase()}</div>
                  <div>
                    <strong>{user.name}{user.id === me?.id ? ' (you)' : ''}</strong>
                    <span>{user.email}</span>
                  </div>
                </div>
                <select
                  value={user.role}
                  onChange={(event) => void changeRole(user, event.target.value as Role)}
                  disabled={user.id === me?.id}
                >
                  {roles.map((item) => (
                    <option value={item} key={item}>{item}</option>
                  ))}
                </select>
                <span className="muted">{formatDateTime(user.createdAt)}</span>
                <div className="row-actions">
                  <button type="button" className="icon-button" title="Create one-hour reset link" onClick={() => void createResetLink(user)}>
                    <Link2 size={16} />
                  </button>
                  <button type="button" className="icon-button" title="Set password directly" onClick={() => setResetting(user)}>
                    <KeyRound size={16} />
                  </button>
                  {user.id !== me?.id ? (
                    <button type="button" className="icon-button danger" title="Remove" onClick={() => void remove(user)}>
                      <Trash2 size={16} />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="info-strip">
        <UserCog size={18} />
        <div>
          <strong>Roles</strong>
          <span>Admins manage people and settings. Editors plan services and design slides. Viewers can review and comment. Musicians sign in on worship-platform tablets (<code>/band</code>): they see the setlist, chord charts and PDFs, and can change song order, arrangements and charts.</span>
        </div>
      </div>

      <Modal open={creating} title="Add a team member" onClose={() => setCreating(false)}>
        <form className="form-stack" onSubmit={createUser}>
          <Field label="Name">
            <input value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
          </Field>
          <Field label="Email">
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </Field>
          <Field label="Temporary password" hint="At least 8 characters. Share it privately; they can change it later.">
            <input type="text" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} />
          </Field>
          <Field label="Role">
            <select value={role} onChange={(event) => setRole(event.target.value as Role)}>
              {roles.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          <div className="modal-inline-actions">
            <button type="button" className="button ghost" onClick={() => setCreating(false)}>Cancel</button>
            <button type="submit" className="button primary" disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(resetLink)}
        title={`Reset link for ${resetLink?.user.name ?? ''}`}
        onClose={() => setResetLink(null)}
      >
        <div className="form-stack">
          <p className="muted">
            Send this private link to {resetLink?.user.email}. It expires {formatDateTime(resetLink?.expiresAt ?? '')}.
          </p>
          <div className="reset-link-row">
            <input readOnly value={resetLink?.url ?? ''} />
            <button
              type="button"
              className="button small primary"
              onClick={() => {
                if (!resetLink) return;
                void navigator.clipboard.writeText(resetLink.url).then(() => notify('Reset link copied.', 'success'));
              }}
            >
              Copy
            </button>
          </div>
          <div className="modal-inline-actions">
            <button type="button" className="button ghost" onClick={() => setResetLink(null)}>Close</button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(resetting)}
        title={`Reset password for ${resetting?.name ?? ''}`}
        onClose={() => setResetting(null)}
      >
        <form className="form-stack" onSubmit={resetPassword}>
          <Field label="New password" hint="At least 8 characters. This signs them out everywhere else.">
            <input
              type="text"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              required
              minLength={8}
              autoFocus
            />
          </Field>
          <div className="modal-inline-actions">
            <button type="button" className="button ghost" onClick={() => setResetting(null)}>Cancel</button>
            <button type="submit" className="button primary" disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
