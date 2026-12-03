import { useEffect, useState } from 'react';
import type * as React from 'react';
import { api } from '../api';
import { Field, useToast } from './ui';

interface Status {
  oauthConfigured: boolean;
  fromEnvironment: boolean;
  redirectUri: string;
  connected: boolean;
  mode: 'oauth' | 'pat' | null;
  organizationName: string;
  personName: string;
  connectedAt: string;
  needsReconnect: boolean;
  loginEnabled: boolean;
  linked: boolean;
}

interface PersonRow {
  id: string;
  name: string;
  email: string;
  role: string;
  personId: string;
  suggestion: { personId: string; name: string } | null;
}

const MESSAGES: Record<string, [string, 'success' | 'error' | 'info']> = {
  connected: ['Planning Center is connected.', 'success'],
  linked: ['Your account is linked to Planning Center.', 'success'],
  denied: ['Planning Center sign-in was cancelled.', 'info'],
  failed: ['Planning Center sign-in did not finish. Try again.', 'error'],
  'wrong-church': ['That Planning Center account belongs to a different church.', 'error'],
  'already-linked': ['That Planning Center person is already linked to another Anthem account.', 'error'],
};

/**
 * Settings → Planning Center. Administrators connect the church (OAuth app or a personal access
 * token), turn on Sign in with Planning Center, and link team members; everyone can link their own
 * account so they can sign in with Planning Center.
 */
export function PlanningCenterPanel({ isAdmin }: { isAdmin: boolean }) {
  const { notify } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [appId, setAppId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<PersonRow[] | null>(null);
  const [personDrafts, setPersonDrafts] = useState<Record<string, string>>({});

  const load = async () => {
    try {
      setStatus(await api<Status>('/api/planning-center/status'));
    } catch {
      setStatus(null);
    }
  };

  useEffect(() => {
    void load();
    const result = new URLSearchParams(window.location.search).get('pco');
    const message = result ? MESSAGES[result] : undefined;
    if (message) notify(message[0], message[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (work: () => Promise<void>, failure: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notify(error instanceof Error ? error.message : failure, 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveOAuthApp = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await api('/api/planning-center/config', { method: 'PUT', body: { clientId, clientSecret } });
      setClientId('');
      setClientSecret('');
      await load();
      notify('Planning Center OAuth app saved.', 'success');
    }, 'Could not save the OAuth app.');
  };

  const connectOAuth = () =>
    void run(async () => {
      const { url } = await api<{ url: string }>('/api/planning-center/connect');
      window.location.href = url;
    }, 'Could not start the Planning Center sign-in.');

  const connectToken = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api<{ organizationName: string }>('/api/planning-center/connect/token', { method: 'POST', body: { appId, secret } });
      setAppId('');
      setSecret('');
      await load();
      notify(`Connected to ${result.organizationName || 'Planning Center'}.`, 'success');
    }, 'Could not connect with that token.');
  };

  const disconnect = () => {
    if (!window.confirm('Disconnect Planning Center from Anthem? Imported services stay as they are.')) return;
    void run(async () => {
      await api('/api/planning-center/disconnect', { method: 'POST' });
      await load();
    }, 'Could not disconnect.');
  };

  const setLogin = (enabled: boolean) =>
    void run(async () => {
      await api('/api/planning-center/config', { method: 'PUT', body: { loginEnabled: enabled } });
      await load();
    }, 'Could not save.');

  const linkMine = () =>
    void run(async () => {
      const { url } = await api<{ url: string }>('/api/planning-center/link', { method: 'POST' });
      window.location.href = url;
    }, 'Could not start linking.');

  const unlinkMine = () =>
    void run(async () => {
      await api('/api/planning-center/unlink', { method: 'POST' });
      await load();
    }, 'Could not unlink.');

  const loadPeople = (suggest: boolean) =>
    void run(async () => {
      const data = await api<{ users: PersonRow[] }>(`/api/planning-center/people${suggest ? '?suggest=true' : ''}`);
      setPeople(data.users);
      setPersonDrafts(Object.fromEntries(data.users.map((row) => [row.id, row.personId || row.suggestion?.personId || ''])));
    }, 'Could not load people.');

  const savePerson = (row: PersonRow) =>
    void run(async () => {
      const personId = (personDrafts[row.id] ?? '').trim();
      await api(`/api/planning-center/people/${encodeURIComponent(row.id)}`, { method: 'PUT', body: { personId } });
      setPeople((current) => current?.map((entry) => (entry.id === row.id ? { ...entry, personId, suggestion: null } : entry)) ?? null);
      notify(personId ? `${row.name} is linked.` : `${row.name} is unlinked.`, 'success');
    }, 'Could not link that person.');

  if (!status) return null;
  if (!isAdmin && !status.loginEnabled) return null;

  return (
    <section className="panel settings-wide">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">Integrations</span>
          <h2>Planning Center</h2>
        </div>
        <button type="button" className="button small ghost" onClick={() => void load()}>Refresh</button>
      </div>

      {isAdmin ? (
        <>
          <p className="muted">
            Connect your church&apos;s Planning Center Services account to import plans (songs, order and team) as Anthem
            services, and let people sign in with Planning Center.
          </p>
          <div className="spotify-status">
            <span className={status.connected && !status.needsReconnect ? 'status-badge status-ready' : 'status-badge'}>
              {status.connected
                ? status.needsReconnect
                  ? 'Connection expired · connect again'
                  : `Connected · ${status.organizationName || 'Planning Center'}${status.personName ? ` · ${status.personName}` : ''} · ${status.mode === 'pat' ? 'personal access token' : 'OAuth'}`
                : 'Not connected'}
            </span>
            {status.redirectUri ? <code>{status.redirectUri}</code> : null}
          </div>

          {!status.connected || status.needsReconnect ? (
            <div className="grid-2">
              <form className="form-stack" onSubmit={connectToken}>
                <strong>Personal access token</strong>
                <span className="muted">
                  Quickest for one church. Create one at api.planningcenteronline.com/personal_access_tokens, signed in as
                  the account Anthem should use.
                </span>
                <Field label="Application ID">
                  <input value={appId} onChange={(event) => setAppId(event.target.value)} autoComplete="off" required />
                </Field>
                <Field label="Secret">
                  <input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} autoComplete="off" required />
                </Field>
                <button type="submit" className="button primary align-self-start" disabled={busy}>Connect with token</button>
              </form>

              <form className="form-stack" onSubmit={saveOAuthApp}>
                <strong>OAuth app</strong>
                <span className="muted">
                  Needed for Sign in with Planning Center. Register an app at api.planningcenteronline.com/oauth/applications
                  with the redirect URI shown above.
                </span>
                {!status.oauthConfigured ? (
                  <>
                    <Field label="Client ID">
                      <input value={clientId} onChange={(event) => setClientId(event.target.value)} autoComplete="off" required />
                    </Field>
                    <Field label="Secret">
                      <input type="password" value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} autoComplete="off" required />
                    </Field>
                    <button type="submit" className="button ghost align-self-start" disabled={busy}>Save OAuth app</button>
                  </>
                ) : (
                  <button type="button" className="button primary align-self-start" disabled={busy} onClick={connectOAuth}>
                    Connect with Planning Center
                  </button>
                )}
              </form>
            </div>
          ) : (
            <div className="button-row">
              <button type="button" className="button danger-ghost" disabled={busy} onClick={disconnect}>Disconnect</button>
            </div>
          )}

          <label className="toggle-row">
            <span>
              Sign in with Planning Center
              <small className="muted" style={{ display: 'block' }}>
                Shows a Planning Center button on the sign-in page. It works for linked accounts from your church only, and
                needs the OAuth app.
              </small>
            </span>
            <input
              type="checkbox"
              checked={status.loginEnabled}
              disabled={busy || (!status.oauthConfigured && !status.loginEnabled)}
              onChange={(event) => setLogin(event.target.checked)}
            />
          </label>
        </>
      ) : null}

      {status.oauthConfigured ? (
        <div className="button-row">
          <span className="muted">
            {status.linked ? 'Your account is linked to Planning Center.' : 'Link your account to sign in with Planning Center.'}
          </span>
          {status.linked ? (
            <button type="button" className="button small ghost" disabled={busy} onClick={unlinkMine}>Unlink my account</button>
          ) : (
            <button type="button" className="button small ghost" disabled={busy} onClick={linkMine}>Link my account</button>
          )}
        </div>
      ) : null}

      {isAdmin && status.connected ? (
        <div className="form-stack">
          <div className="button-row">
            <strong>Team members</strong>
            <button type="button" className="button small ghost" disabled={busy} onClick={() => loadPeople(false)}>Show links</button>
            <button type="button" className="button small ghost" disabled={busy} onClick={() => loadPeople(true)}>Suggest by email</button>
          </div>
          {people ? (
            <div className="report-scroll">
              <table className="report-table">
                <thead><tr><th>Anthem account</th><th>Planning Center person ID</th><th /></tr></thead>
                <tbody>
                  {people.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {row.name} <span className="muted">· {row.email}</span>
                      </td>
                      <td>
                        <input
                          value={personDrafts[row.id] ?? ''}
                          inputMode="numeric"
                          placeholder="Not linked"
                          onChange={(event) => setPersonDrafts((current) => ({ ...current, [row.id]: event.target.value.replace(/\D/g, '') }))}
                        />
                        {row.suggestion && !row.personId ? <small className="muted"> Suggested: {row.suggestion.name}</small> : null}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="button small ghost"
                          disabled={busy || (personDrafts[row.id] ?? '') === row.personId}
                          onClick={() => savePerson(row)}
                        >
                          Save
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
