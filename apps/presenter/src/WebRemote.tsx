import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Circle, Eye, EyeOff, Play, Square } from 'lucide-react';
import type { PresentationState } from '@anthem/shared';

export function WebRemote() {
  const key = new URLSearchParams(window.location.search).get('key') ?? '';
  const [state, setState] = useState<PresentationState | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const events = new EventSource(`/api/events?key=${encodeURIComponent(key)}`);
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    events.onmessage = (event) => {
      try {
        setState(JSON.parse(event.data) as PresentationState);
        setConnected(true);
      } catch {
        // Ignore malformed frames.
      }
    };
    return () => events.close();
  }, [key]);

  const [quickText, setQuickText] = useState('');
  const [jumpOpen, setJumpOpen] = useState(false);
  const [filter, setFilter] = useState('');

  const command = async (type: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      await fetch(`/api/command?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, ...extra }),
      });
    } finally {
      setBusy(false);
    }
  };

  // One entry per service item, jumping to its first slide; filter by text.
  const items = useMemo(() => {
    const list: Array<{ index: number; title: string; detail: string }> = [];
    const seen = new Set<string>();
    (state?.slides ?? []).forEach((entry, index) => {
      if (seen.has(entry.itemId)) return;
      seen.add(entry.itemId);
      list.push({ index, title: entry.itemTitle, detail: entry.slide.label || entry.itemType });
    });
    const query = filter.trim().toLowerCase();
    return query ? list.filter((item) => item.title.toLowerCase().includes(query)) : list;
  }, [state?.slides, filter]);

  if (!state) {
    return (
      <div className="web-stage-waiting">
        <div className="presenter-mark">A</div>
        <h1>Anthem Remote</h1>
        <p>Waiting for the presentation computer…</p>
      </div>
    );
  }

  const live = state.live && !state.black;

  return (
    <div className="remote-page">
      <header className="remote-head">
        <div>
          <div className="presenter-mark small">A</div>
          <div>
            <strong>{state.itemTitle || 'Anthem Remote'}</strong>
            <span>{state.slides.length ? `${state.index + 1} / ${state.total}` : 'No service loaded'}</span>
          </div>
        </div>
        <div className={live ? 'remote-live is-live' : 'remote-live'}>
          <Circle size={8} fill="currentColor" /> {live ? 'Live' : 'Off air'}
          {!connected ? ' · reconnecting' : ''}
        </div>
      </header>

      <main className="remote-body">
        <section className="remote-now">
          <span className="stage-label">Current</span>
          <p>{state.currentText || '—'}</p>
        </section>
        <section className="remote-next">
          <span className="stage-label">Next</span>
          <p>{state.nextText || 'End of service'}</p>
        </section>
      </main>

      <div className="remote-controls">
        <button type="button" className="remote-button" onClick={() => void command('prev')} disabled={busy}>
          <ArrowLeft size={22} /> Previous
        </button>
        <button type="button" className="remote-button hero" onClick={() => void command('next')} disabled={busy}>
          Next <ArrowRight size={22} />
        </button>
        <button type="button" className="remote-button" onClick={() => void command('black')} disabled={busy}>
          {state.black ? <Eye size={20} /> : <EyeOff size={20} />} {state.black ? 'Show' : 'Black'}
        </button>
      </div>
      <div className="remote-controls secondary">
        <button type="button" className="remote-button" onClick={() => void command('go-live')} disabled={busy || live}>
          <Play size={18} /> Go live
        </button>
        <button type="button" className="remote-button danger" onClick={() => void command('stop')} disabled={busy || !live}>
          <Square size={18} /> Stop
        </button>
      </div>
      <div className="remote-controls secondary">
        <button type="button" className="remote-button" onClick={() => void command('clear')} disabled={busy}>
          {state.clear ? 'Show lyrics' : 'Clear lyrics'}
        </button>
        {state.arrangement && state.arrangement.options.length > 1 ? (
          <select
            className="remote-button"
            value={state.arrangement.activeId}
            onChange={(event) => void command('arrangement', { text: event.target.value })}
            disabled={busy}
            aria-label="Song arrangement"
          >
            {state.arrangement.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        ) : null}
        <button type="button" className="remote-button" onClick={() => void command('logo')} disabled={busy}>
          {state.logoScreen ? 'Hide logo' : 'Logo screen'}
        </button>
        <button type="button" className="remote-button" onClick={() => void command('clear-quick')} disabled={busy || !state.quickSlide}>
          Close quick screen
        </button>
        <button type="button" className="remote-button" onClick={() => setJumpOpen((value) => !value)}>
          {jumpOpen ? 'Hide service' : 'Jump to item'}
        </button>
      </div>
      <form
        className="remote-quick"
        onSubmit={(event) => {
          event.preventDefault();
          if (!quickText.trim()) return;
          void command('quick', { text: quickText.trim() });
          setQuickText('');
        }}
      >
        <input value={quickText} onChange={(event) => setQuickText(event.target.value)} placeholder="Quick screen message" />
        <button type="submit" className="remote-button" disabled={busy || !quickText.trim()}>
          Show
        </button>
      </form>
      {jumpOpen ? (
        <div className="remote-jump">
          <input
            className="remote-quick-input"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search the service"
          />
          {items.map((item) => (
            <button
              type="button"
              key={`${item.index}-${item.title}`}
              className={state.slides[state.index]?.itemTitle === item.title ? 'active' : ''}
              onClick={() => void command('goto', { index: item.index })}
            >
              {item.title}
              <small>{item.detail}</small>
            </button>
          ))}
        </div>
      ) : null}
      <footer className="remote-foot">
        <span>Anthem · {connected ? 'connected' : 'offline'}</span>
        <span>{new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
      </footer>
    </div>
  );
}
