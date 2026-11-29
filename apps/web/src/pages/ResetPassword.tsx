import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, KeyRound } from 'lucide-react';
import { api } from '../api';

export function ResetPassword() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/reset', { method: 'POST', body: { token, password } });
      setDone(true);
      window.setTimeout(() => navigate('/login', { replace: true }), 1800);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-panel">
        <div className="login-brand">
          <div className="anthem-mark">A</div>
          <div>
            <strong>Anthem</strong>
            <span>Account reset</span>
          </div>
        </div>
        <div className="login-copy">
          <span className="eyebrow"><KeyRound size={14} /> Password reset</span>
          <h1>Choose a new password.</h1>
          <p>Reset links expire after one hour. Ask an administrator to generate a new one if this link has expired.</p>
        </div>
        {done ? (
          <div className="form-success">Password updated. Taking you to sign in…</div>
        ) : (
          <form className="login-form" onSubmit={submit}>
            <label className="field">
              <span className="field-label">New password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
                autoFocus
              />
            </label>
            <label className="field">
              <span className="field-label">Confirm password</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
            </label>
            {error ? <div className="form-error">{error}</div> : null}
            <button type="submit" className="button primary login-submit" disabled={busy || !token}>
              {busy ? 'Saving…' : 'Update password'}
            </button>
            <Link to="/login" className="button ghost login-submit"><ArrowLeft size={16} /> Back to sign in</Link>
          </form>
        )}
        <div className="login-foot">
          <span>Self-hosted. No cloud account required.</span>
        </div>
      </section>
      <section className="login-visual">
        <div className="visual-glow" />
        <img src="/anthem-signin-logo.png" alt="Anthem" className="login-signin-logo large" />
      </section>
    </div>
  );
}
