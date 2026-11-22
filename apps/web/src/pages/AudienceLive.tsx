import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Music2, Radio, Wifi, WifiOff } from 'lucide-react';

interface AudiencePoll {
  id: string;
  question: string;
  options: string[];
  active: boolean;
  counts: number[];
  total: number;
}

interface AudienceState {
  serviceTitle: string;
  serviceDate: string;
  live: {
    live: boolean;
    black: boolean;
    itemTitle: string;
    currentText: string;
    nextText: string;
    currentLabel: string;
    nextLabel: string;
    itemType?: string;
  } | null;
  poll: AudiencePoll | null;
  updatedAt: string;
}

function voterKey(): string {
  const key = 'anthem.audience.voter';
  try {
    let value = localStorage.getItem(key);
    if (!value) {
      value =
        typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, value);
    }
    return value;
  } catch {
    return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function AudienceLive() {
  const { token } = useParams();
  const [state, setState] = useState<AudienceState | null>(null);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [voted, setVoted] = useState<number | null>(null);
  const [voting, setVoting] = useState(false);
  const [churchName, setChurchName] = useState('Anthem Church');
  const [kind, setKind] = useState<'prayer' | 'connect' | 'question'>('prayer');
  const [formName, setFormName] = useState('');
  const [formContact, setFormContact] = useState('');
  const [formMessage, setFormMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    fetch('/api/public')
      .then((response) => response.json())
      .then((data) => setChurchName(data.churchName || 'Anthem Church'))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    fetch(`/api/audience/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? 'This audience link is closed.');
        if (active) {
          setState(payload);
          setError('');
        }
      })
      .catch((caught) => active && setError(caught instanceof Error ? caught.message : 'Could not join.'));
    const source = new EventSource(`/api/audience/${encodeURIComponent(token)}/events`);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = (event) => {
      try {
        setState(JSON.parse(event.data) as AudienceState);
        setConnected(true);
      } catch {
        // Ignore malformed frames.
      }
    };
    return () => {
      active = false;
      source.close();
    };
  }, [token]);

  useEffect(() => {
    setVoted(null);
  }, [state?.poll?.id]);

  const percent = useMemo(
    () =>
      state?.poll
        ? state.poll.counts.map((count) => (state.poll!.total > 0 ? Math.round((count / state.poll!.total) * 100) : 0))
        : [],
    [state?.poll],
  );

  const vote = async (index: number) => {
    if (!token || !state?.poll || voting) return;
    setVoting(true);
    try {
      const response = await fetch(`/api/audience/${encodeURIComponent(token)}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pollId: state.poll.id, optionIndex: index, voterKey: voterKey() }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? 'Could not vote.');
      setVoted(index);
      setState((current) => (current ? { ...current, poll: payload.poll } : current));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not vote.');
    } finally {
      setVoting(false);
    }
  };

  const submit = async () => {
    if (!token || sending) return;
    setSending(true);
    setFormError('');
    try {
      const response = await fetch(`/api/audience/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, name: formName, contact: formContact, message: formMessage }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? 'Could not send.');
      setSent(kind === 'prayer' ? 'Thank you. Your prayer request was sent.' : kind === 'connect' ? 'Thank you. We will be in touch.' : 'Thank you. Your question was sent.');
      setFormMessage('');
      if (kind !== 'connect') setFormContact('');
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  };

  if (error) {
    return (
      <div className="audience-page audience-error">
        <div className="audience-card">
          <h1>Audience link unavailable</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  const live = state?.live;
  const showLyrics = live?.live && !live.black;

  return (
    <div className="audience-page">
      <header className="audience-head">
        <div>
          <span className="audience-eyebrow"><Music2 size={14} /> {churchName}</span>
          <h1>{state?.serviceTitle ?? 'Live service'}</h1>
          <p>{state?.serviceDate ?? ''}</p>
        </div>
        <span className={connected ? 'audience-connection live' : 'audience-connection'}>
          {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
          {connected ? 'Connected' : 'Reconnecting'}
        </span>
      </header>

      <main className="audience-body">
        <section className="audience-lyrics-card">
          <div className="audience-live-pill">
            <Radio size={13} /> {showLyrics ? 'Now singing' : live?.live ? 'Screen is black' : 'Waiting for the presenter'}
          </div>
          <div className="audience-current-label">{live?.currentLabel || live?.itemTitle || 'Current'}</div>
          <div className="audience-current-text">
            {showLyrics ? live?.currentText || '—' : live?.live ? 'The audience screen is currently black.' : 'The service will begin shortly.'}
          </div>
          {showLyrics && live?.nextText ? (
            <div className="audience-next">
              <span>{live.nextLabel || 'Next'}</span>
              <p>{live.nextText}</p>
            </div>
          ) : null}
        </section>

        {state?.poll ? (
          <section className="audience-live-poll">
            <span className="audience-eyebrow">Live poll</span>
            <h2>{state.poll.question}</h2>
            <div className="audience-options">
              {state.poll.options.map((option, index) => {
                const count = state.poll!.counts[index] ?? 0;
                return (
                  <button
                    type="button"
                    className={voted === index ? 'audience-option voted' : 'audience-option'}
                    key={option}
                    onClick={() => void vote(index)}
                    disabled={voting}
                  >
                    <span>{option}</span>
                    <span className="audience-option-result">
                      <i style={{ width: `${percent[index] ?? 0}%` }} />
                      <em>{percent[index] ?? 0}% · {count}</em>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="audience-vote-total">{state.poll.total} vote{state.poll.total === 1 ? '' : 's'} · tap to change your answer</p>
          </section>
        ) : (
          <section className="audience-live-poll audience-waiting">
            <span className="audience-eyebrow">Polls</span>
            <h2>No poll right now</h2>
            <p>A poll will appear here when the presenter starts one.</p>
          </section>
        )}
        <section className="audience-live-poll audience-form">
          <span className="audience-eyebrow">Send to the church</span>
          <div className="audience-options">
            {([['prayer', 'Prayer request'], ['connect', 'Connect with us'], ['question', 'Question']] as const).map(([id, label]) => (
              <button type="button" key={id} className={kind === id ? 'audience-option voted' : 'audience-option'} onClick={() => { setKind(id); setSent(''); }}>
                <span>{label}</span>
              </button>
            ))}
          </div>
          <label className="audience-field">
            <span>{kind === 'connect' ? 'Your name' : 'Your name (optional)'}</span>
            <input value={formName} onChange={(event) => setFormName(event.target.value)} maxLength={100} autoComplete="name" />
          </label>
          <label className="audience-field">
            <span>{kind === 'connect' ? 'Phone or email' : 'Phone or email (optional, if you would like a reply)'}</span>
            <input value={formContact} onChange={(event) => setFormContact(event.target.value)} maxLength={150} autoComplete="email" />
          </label>
          <label className="audience-field">
            <span>{kind === 'prayer' ? 'How can we pray?' : kind === 'question' ? 'Your question' : 'Anything you would like us to know'}</span>
            <textarea rows={4} value={formMessage} onChange={(event) => setFormMessage(event.target.value)} maxLength={1000} />
          </label>
          {formError ? <p className="audience-form-error">{formError}</p> : null}
          {sent ? <p className="audience-form-sent">{sent}</p> : null}
          <button type="button" className="audience-submit" onClick={() => void submit()} disabled={sending}>
            {sending ? 'Sending…' : 'Send'}
          </button>
        </section>
      </main>
    </div>
  );
}
