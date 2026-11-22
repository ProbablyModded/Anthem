import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Copy, Link2, Loader2, Square, Users, X } from 'lucide-react';
import QRCode from 'qrcode';
import { createSlide, createTextElement, getTheme } from '@anthem/shared';
import type { Slide } from '@anthem/shared';
import { serverRequest } from './api';

export interface AudiencePoll {
  id: string;
  question: string;
  options: string[];
  active: boolean;
  counts: number[];
  total: number;
}

interface AudienceSession {
  token: string;
  url: string;
  polls: AudiencePoll[];
  activePoll: AudiencePoll | null;
}

/** A full-screen slide with the poll question, live bars, and how to join. */
export function pollSlide(poll: AudiencePoll, joinUrl: string, showResults: boolean): Slide {
  const theme = getTheme('midnight');
  const lines = poll.options.map((option, index) => {
    if (!showResults) return `${index + 1}.  ${option}`;
    const count = poll.counts[index] ?? 0;
    const percent = poll.total > 0 ? Math.round((count / poll.total) * 100) : 0;
    const filled = Math.round(percent / 5);
    return `${option}   ${'█'.repeat(filled)}${'░'.repeat(20 - filled)}  ${percent}%`;
  });
  const footer = showResults
    ? `${poll.total} vote${poll.total === 1 ? '' : 's'}`
    : `Vote on your phone: ${joinUrl.replace(/^https?:\/\//, '')}`;
  return createSlide('midnight', {
    id: 'audience-poll',
    label: 'Poll',
    elements: [
      createTextElement({
        x: 140, y: 110, width: 1640, height: 220, text: poll.question, fontSize: 84, fontWeight: 800,
        align: 'center', verticalAlign: 'middle', color: theme.textColor, fontFamily: theme.fontFamily,
      }),
      createTextElement({
        x: 200, y: 340, width: 1520, height: 520, text: lines.join('\n'), fontSize: 56, fontWeight: 600,
        align: 'left', verticalAlign: 'top', color: theme.textColor, fontFamily: '"Cascadia Mono", Consolas, monospace',
        lineHeight: 1.5,
      }),
      createTextElement({
        x: 140, y: 900, width: 1640, height: 110, text: footer, fontSize: 44, fontWeight: 600,
        align: 'center', verticalAlign: 'middle', color: theme.accent, fontFamily: theme.fontFamily,
      }),
    ],
  });
}

interface Submission {
  id: string;
  kind: 'prayer' | 'connect' | 'question';
  name: string;
  contact: string;
  message: string;
  handled: boolean;
  createdAt: string;
}

const KIND_LABEL: Record<Submission['kind'], string> = { prayer: 'Prayer request', connect: 'Connection card', question: 'Question' };

function messageSlide(item: Submission): Slide {
  const theme = getTheme('midnight');
  return createSlide('midnight', {
    id: 'audience-message',
    label: KIND_LABEL[item.kind],
    elements: [
      createTextElement({
        x: 200, y: 200, width: 1520, height: 600, text: item.message, fontSize: 64, fontWeight: 700,
        align: 'center', verticalAlign: 'middle', color: theme.textColor, fontFamily: theme.fontFamily,
      }),
      createTextElement({
        x: 200, y: 860, width: 1520, height: 100, text: item.name ? `— ${item.name}` : '', fontSize: 44, fontWeight: 600,
        align: 'center', verticalAlign: 'middle', color: theme.accent, fontFamily: theme.fontFamily,
      }),
    ],
  });
}

export function AudiencePanel({
  serverUrl,
  token,
  serviceId,
  outputsOpen,
  onShowSlide,
  onClose,
  onError,
}: {
  serverUrl: string;
  token: string;
  serviceId: string;
  outputsOpen: boolean;
  onShowSlide: (slide: Slide | null, title: string) => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [session, setSession] = useState<AudienceSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('Yes\nNo');
  const [qr, setQr] = useState('');
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [onScreen, setOnScreen] = useState<'none' | 'vote' | 'results'>('none');
  const sessionRef = useRef<AudienceSession | null>(null);
  sessionRef.current = session;

  const load = useCallback(async () => {
    try {
      const data = await serverRequest<{ session: AudienceSession | null }>(
        serverUrl,
        `/api/services/${encodeURIComponent(serviceId)}/audience`,
        token,
      );
      setSession(data.session);
      if (data.session) {
        const list = await serverRequest<{ submissions: Submission[] }>(
          serverUrl,
          `/api/services/${encodeURIComponent(serviceId)}/audience/submissions`,
          token,
        );
        setSubmissions(list.submissions ?? []);
      } else {
        setSubmissions([]);
      }
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : 'Could not load the audience session.');
    } finally {
      setLoading(false);
    }
  }, [serverUrl, serviceId, token, onError]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!session?.url) {
      setQr('');
      return;
    }
    void QRCode.toDataURL(session.url, { width: 260, margin: 1 }).then(setQr).catch(() => setQr(''));
  }, [session?.url]);

  // Keep the on-screen poll live as votes arrive.
  const lastShown = useRef('');
  useEffect(() => {
    if (onScreen === 'none' || !session?.activePoll) {
      lastShown.current = '';
      return;
    }
    const poll = session.activePoll;
    const key = `${onScreen}|${poll.id}|${poll.counts.join(',')}`;
    if (key === lastShown.current) return;
    lastShown.current = key;
    onShowSlide(pollSlide(poll, session.url, onScreen === 'results'), 'Poll');
  }, [session, onScreen, onShowSlide]);

  async function call<T>(path: string, method: string, body?: unknown): Promise<T | null> {
    setBusy(true);
    try {
      return await serverRequest<T>(serverUrl, path, token, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : 'That did not work.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    await call(`/api/services/${encodeURIComponent(serviceId)}/audience-session`, 'POST', {});
    await load();
  }

  async function stop() {
    await call(`/api/services/${encodeURIComponent(serviceId)}/audience-session`, 'DELETE');
    setOnScreen('none');
    onShowSlide(null, '');
    await load();
  }

  async function startPoll(event: React.FormEvent) {
    event.preventDefault();
    const list = options.split('\n').map((value) => value.trim()).filter(Boolean);
    if (!question.trim() || list.length < 2) {
      onError('Write a question and at least two choices.');
      return;
    }
    const created = await call(`/api/services/${encodeURIComponent(serviceId)}/audience/polls`, 'POST', {
      question,
      options: list,
    });
    if (created) {
      setQuestion('');
      await load();
      if (outputsOpen) setOnScreen('vote');
    }
  }

  async function closePoll(id: string) {
    await call(`/api/services/${encodeURIComponent(serviceId)}/audience/polls/${id}`, 'PATCH', { active: false });
    setOnScreen('none');
    onShowSlide(null, '');
    await load();
  }

  async function markHandled(item: Submission, handled: boolean) {
    await call(`/api/services/${encodeURIComponent(serviceId)}/audience/submissions/${item.id}`, 'PATCH', { handled });
    await load();
  }

  function showSubmission(item: Submission) {
    if (!outputsOpen) return onError('Open an audience output before showing a message.');
    setOnScreen('none');
    onShowSlide(messageSlide(item), KIND_LABEL[item.kind]);
  }

  const active = session?.activePoll ?? null;

  return (
    <div className="quick-backdrop" onMouseDown={onClose}>
      <div className="quick-modal audience-modal" onMouseDown={(event) => event.stopPropagation()}>
        <div className="audience-head">
          <div>
            <span className="p-eyebrow">Audience</span>
            <h2><Users size={18} /> Phones and polls</h2>
            <p className="setup-hint">
              Phones open a link to follow the lyrics and vote in polls. Start a poll, put it on the screen, and watch the votes come in.
            </p>
          </div>
          <button type="button" className="icon-only" onClick={onClose} title="Close"><X size={15} /></button>
        </div>

        {loading ? (
          <p className="side-empty"><Loader2 className="spin" size={14} /> Loading…</p>
        ) : !session ? (
          <button type="button" className="p-button primary" onClick={() => void start()} disabled={busy}>
            <Link2 size={14} /> Start audience link
          </button>
        ) : (
          <>
            <div className="audience-link">
              {qr ? <img src={qr} alt="Audience link QR code" width={130} height={130} /> : null}
              <div>
                <code>{session.url}</code>
                <div className="setup-actions">
                  <button type="button" className="p-button small" onClick={() => void navigator.clipboard.writeText(session.url)}>
                    <Copy size={12} /> Copy link
                  </button>
                  <button type="button" className="p-button small danger" onClick={() => void stop()} disabled={busy}>
                    <Square size={12} /> Stop link
                  </button>
                </div>
                {/localhost|127\.0\.0\.1/.test(session.url) ? (
                  <p className="setup-hint audience-warning">
                    This link points at “localhost”, so phones can’t open it. Set <code>PUBLIC_URL</code> on the server to its LAN or public address.
                  </p>
                ) : null}
              </div>
            </div>

            <form className="audience-form" onSubmit={startPoll}>
              <label className="field">
                <span className="field-label">Poll question</span>
                <input className="p-input" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Which song should we sing next?" />
              </label>
              <label className="field">
                <span className="field-label">Choices (one per line, up to 6)</span>
                <textarea className="p-input" rows={3} value={options} onChange={(event) => setOptions(event.target.value)} />
              </label>
              <button type="submit" className="p-button primary" disabled={busy}>
                <BarChart3 size={14} /> Start poll
              </button>
            </form>

            {active ? (
              <div className="audience-active">
                <strong>{active.question}</strong>
                {active.options.map((option, index) => {
                  const count = active.counts[index] ?? 0;
                  const percent = active.total > 0 ? Math.round((count / active.total) * 100) : 0;
                  return (
                    <div className="audience-result" key={`${option}-${index}`}>
                      <span>{option}</span>
                      <div><i style={{ width: `${percent}%` }} /></div>
                      <em>{percent}% ({count})</em>
                    </div>
                  );
                })}
                <span className="setup-hint">{active.total} vote{active.total === 1 ? '' : 's'} so far</span>
                <div className="setup-actions">
                  <button
                    type="button"
                    className={onScreen === 'vote' ? 'p-button small primary' : 'p-button small'}
                    onClick={() => {
                      if (!outputsOpen) return onError('Open an audience output before showing the poll.');
                      setOnScreen('vote');
                    }}
                  >
                    Show question + link on screen
                  </button>
                  <button
                    type="button"
                    className={onScreen === 'results' ? 'p-button small primary' : 'p-button small'}
                    onClick={() => {
                      if (!outputsOpen) return onError('Open an audience output before showing the results.');
                      setOnScreen('results');
                    }}
                  >
                    Show live results on screen
                  </button>
                  {onScreen !== 'none' ? (
                    <button type="button" className="p-button small ghost" onClick={() => { setOnScreen('none'); onShowSlide(null, ''); }}>
                      Take off screen
                    </button>
                  ) : null}
                  <button type="button" className="p-button small danger" onClick={() => void closePoll(active.id)} disabled={busy}>
                    Close poll
                  </button>
                </div>
              </div>
            ) : (
              <p className="setup-hint">No poll is running.</p>
            )}

            {session.polls.filter((poll) => !poll.active).length > 0 ? (
              <div className="audience-history">
                <span className="field-label">Earlier polls</span>
                {session.polls.filter((poll) => !poll.active).map((poll) => (
                  <div key={poll.id} className="audience-past">
                    <strong>{poll.question}</strong>
                    <em>
                      {poll.options.map((option, index) => `${option}: ${poll.counts[index] ?? 0}`).join(' · ')} ({poll.total})
                    </em>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="audience-history">
              <span className="field-label">Messages from phones ({submissions.filter((item) => !item.handled).length} new)</span>
              {submissions.length === 0 ? <p className="setup-hint">Prayer requests, connection cards and questions will appear here.</p> : null}
              {submissions.map((item) => (
                <div key={item.id} className="audience-past" style={item.handled ? { opacity: 0.55 } : undefined}>
                  <strong>{KIND_LABEL[item.kind]}{item.name ? ` · ${item.name}` : ''}</strong>
                  {item.contact ? <em>{item.contact}</em> : null}
                  {item.message ? <p>{item.message}</p> : null}
                  <div className="setup-actions">
                    {item.message ? <button type="button" className="p-button small" onClick={() => showSubmission(item)}>Show on screen</button> : null}
                    <button type="button" className="p-button small ghost" onClick={() => void markHandled(item, !item.handled)} disabled={busy}>
                      {item.handled ? 'Mark new' : 'Mark handled'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
