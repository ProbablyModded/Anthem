import { useEffect, useMemo, useState } from 'react';
import type * as React from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, LockKeyhole, Music2 } from 'lucide-react';
import { createSlide, createTextElement } from '@anthem/shared';
import { SlideView } from '@anthem/renderer';
import { useAuth } from '../auth';
import { api, ApiError } from '../api';

export function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  // On by default: a 90-day session that renews while you use it.
  const [remember, setRemember] = useState(true);
  const [twoFactor, setTwoFactor] = useState(false);
  const [churchName, setChurchName] = useState('Anthem Church');

  // A brand-new server has no accounts yet: send the first visitor to setup.
  const [setupNeeded, setSetupNeeded] = useState(false);
  useEffect(() => {
    api<{ needed: boolean }>('/api/setup')
      .then((data) => setSetupNeeded(data.needed))
      .catch(() => undefined);
  }, []);

  // Sign in with Planning Center (when an administrator turned it on), and its outcome.
  const [pcoLogin, setPcoLogin] = useState(false);
  useEffect(() => {
    api<{ enabled: boolean }>('/api/planning-center/login-options')
      .then((data) => setPcoLogin(data.enabled))
      .catch(() => undefined);
    const outcome = new URLSearchParams(window.location.search).get('pco');
    const messages: Record<string, string> = {
      unlinked: 'That Planning Center account is not linked to an Anthem account yet. Sign in with your password, then link it in Settings.',
      'wrong-church': 'That Planning Center account belongs to a different church.',
      unavailable: 'Sign in with Planning Center is not set up on this server.',
      failed: 'Planning Center sign-in did not finish. Try again.',
    };
    if (outcome && messages[outcome]) setError(messages[outcome]);
  }, []);

  useEffect(() => {
    api<{ churchName: string }>('/api/public')
      .then((data) => setChurchName(data.churchName))
      .catch(() => undefined);
  }, []);

  const sample = useMemo(
    () =>
      createSlide('midnight', {
        elements: [
          createTextElement({
            x: 150,
            y: 160,
            width: 1620,
            height: 700,
            text: 'Great is Thy faithfulness,\nO God my Father',
            fontSize: 94,
            fontWeight: 700,
            lineHeight: 1.18,
            align: 'center',
            verticalAlign: 'middle',
            color: '#ffffff',
            shadow: { x: 0, y: 6, blur: 24, color: 'rgba(0,0,0,0.5)' },
          }),
          createTextElement({
            x: 150,
            y: 900,
            width: 1620,
            height: 60,
            text: 'HYMN OF HOPE  ·  VERSE 1',
            fontSize: 22,
            fontWeight: 600,
            letterSpacing: 4,
            color: '#f0a35e',
            align: 'left',
            verticalAlign: 'middle',
            autoFit: false,
            shadow: { x: 0, y: 0, blur: 0, color: 'transparent' },
          }),
        ],
      }),
    [],
  );

  if (user) return <Navigate to="/" replace />;
  if (setupNeeded) return <Navigate to="/setup" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email, password, code || undefined, remember);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' ? from : '/', { replace: true });
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401 && (caught.body as { twoFactorRequired?: boolean } | null)?.twoFactorRequired) {
        setTwoFactor(true);
      }
      setError(caught instanceof Error ? caught.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-panel">
        <div className="login-brand login-brand-stacked">
          <img src="/anthem-signin-logo.png" alt="Anthem" className="login-signin-logo" />
          {churchName ? <span>{churchName}</span> : null}
        </div>

        <div className="login-copy">
          <span className="eyebrow">Plan · Design · Present</span>
          <h1>Everything for Sunday, in one place.</h1>
          <p>
            Build the service from anywhere, design every slide, and send it to the booth with a single click. Your
            church's data stays on your own server.
          </p>
        </div>

        <form className="login-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Email or username</span>
            <input
              type="text"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              placeholder="you@church.org"
              required
              autoFocus
            />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              placeholder="••••••••"
              required
            />
          </label>
          {twoFactor ? (
            <label className="field">
              <span className="field-label">Authenticator code</span>
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                autoFocus
              />
            </label>
          ) : null}
          <label className="login-remember">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            Keep me signed in on this device
          </label>
          {error ? <div className="form-error">{error}</div> : null}
          <button type="submit" className="button primary login-submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
            {!busy ? <ArrowRight size={18} /> : null}
          </button>
        </form>
        {pcoLogin ? (
          <a className="button ghost login-submit" href={`/api/planning-center/login${remember ? '' : '?remember=false'}`}>
            Sign in with Planning Center
          </a>
        ) : null}

        <div className="login-foot">
          <LockKeyhole size={14} />
          <span>Self-hosted. No cloud account required. Ask an administrator for a password reset link.</span>
        </div>
      </section>

      <section className="login-visual">
        <div className="visual-glow" />
        <div className="visual-frame">
          <SlideView slide={sample} preview />
        </div>
        <div className="visual-caption">
          <Music2 size={16} />
          <span>Designed for the room, the stage, and the people who make it happen.</span>
        </div>
      </section>
    </div>
  );
}
