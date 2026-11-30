import { useEffect, useMemo, useState } from 'react';
import type * as React from 'react';
import { Navigate } from 'react-router-dom';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import type { User } from '@anthem/shared';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { Spinner } from '../components/ui';

interface SetupStatus {
  needed: boolean;
  codeRequired: boolean;
}

/** 0–4: length, character variety, and no obvious patterns. */
export function passwordStrength(password: string, email = ''): { score: number; label: string } {
  if (!password) return { score: 0, label: '' };
  let score = 0;
  if (password.length >= 10) score += 1;
  if (password.length >= 14) score += 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password)).length;
  if (kinds >= 3) score += 1;
  if (kinds === 4 || password.length >= 20) score += 1;
  const lower = password.toLowerCase();
  if (/^(.)\1+$/.test(password) || /(password|anthem|church|123456|qwerty)/.test(lower) || (email && lower.includes(email.split('@')[0]!.toLowerCase()))) {
    score = Math.min(score, 1);
  }
  if (password.length < 10) score = 0;
  return { score, label: ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][score]! };
}

/** First-run setup: create the administrator account (only while no account exists). */
export function Setup() {
  const { user, refresh } = useAuth();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [churchName, setChurchName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api<SetupStatus>('/api/setup')
      .then(setStatus)
      .catch(() => setStatus({ needed: false, codeRequired: false }));
  }, []);

  const strength = useMemo(() => passwordStrength(password, email), [password, email]);

  if (done || user) return <Navigate to="/" replace />;
  if (!status) return <Spinner label="Loading…" />;
  if (!status.needed) return <Navigate to="/login" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('The two passwords don’t match.');
      return;
    }
    if (strength.score < 2) {
      setError('Choose a stronger password: at least 10 characters, mixing letters, numbers or symbols.');
      return;
    }
    setBusy(true);
    try {
      await api<{ user: User }>('/api/setup', {
        method: 'POST',
        body: { name, email, password, churchName, ...(status.codeRequired ? { code } : {}) },
      });
      await refresh();
      setDone(true);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 410) {
        setStatus({ needed: false, codeRequired: false });
        return;
      }
      setError(caught instanceof Error ? caught.message : 'Could not finish setup.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page setup-page">
      <section className="login-panel">
        <div className="login-brand login-brand-stacked">
          <img src="/anthem-signin-logo.png" alt="Anthem" className="login-signin-logo" />
        </div>

        <div className="login-copy">
          <span className="eyebrow">Welcome · First-time setup</span>
          <h1>Create the administrator account.</h1>
          <p>
            This is a new Anthem server. The account you create here manages everything else: people, songs, media and
            settings. This page closes for good once it's done.
          </p>
        </div>

        <form className="login-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Church or organization name</span>
            <input value={churchName} onChange={(event) => setChurchName(event.target.value)} placeholder="Grace Community Church" autoFocus />
          </label>
          <label className="field">
            <span className="field-label">Your name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />
          </label>
          <label className="field">
            <span className="field-label">Email</span>
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="you@church.org" required />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minLength={10} required />
            {password ? (
              <span className={`password-meter score-${strength.score}`} aria-live="polite">
                <span className="password-meter-bar"><span style={{ width: `${(strength.score / 4) * 100}%` }} /></span>
                {strength.label}
              </span>
            ) : (
              <span className="field-hint">At least 10 characters. A short phrase works well.</span>
            )}
          </label>
          <label className="field">
            <span className="field-label">Confirm password</span>
            <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" required />
          </label>
          {status.codeRequired ? (
            <label className="field">
              <span className="field-label"><KeyRound size={12} /> Setup code</span>
              <input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ABCD-EFGH" autoComplete="one-time-code" required />
              <span className="field-hint">
                Shown in the Anthem Server app's menu (Show setup code), in the server log, and in setup-code.txt in the
                server's data folder. Not needed when you open this page on the server itself.
              </span>
            </label>
          ) : null}
          {error ? <div className="form-error">{error}</div> : null}
          <button type="submit" className="button primary login-submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create account and sign in'}
            {!busy ? <ArrowRight size={18} /> : null}
          </button>
        </form>

        <div className="login-foot">
          <ShieldCheck size={14} />
          <span>You can add the rest of the team afterwards in Team.</span>
        </div>
      </section>
    </div>
  );
}
