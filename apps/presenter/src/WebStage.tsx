import { useEffect, useState } from 'react';
import type { PresentationState } from '@anthem/shared';
import { StageDisplay } from './Stage';

export function WebStage() {
  const key = new URLSearchParams(window.location.search).get('key') ?? '';
  const [state, setState] = useState<PresentationState | null>(null);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const events = new EventSource(`/api/events?key=${encodeURIComponent(key)}`);
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    events.onmessage = (event) => {
      try {
        setState(JSON.parse(event.data) as PresentationState);
        setConnected(true);
      } catch {
        // Ignore a malformed frame; the next one will replace it.
      }
    };
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => {
      events.close();
      window.clearInterval(timer);
    };
  }, [key]);

  if (!state) {
    return (
      <div className="web-stage-waiting">
        <div className="presenter-mark">A</div>
        <h1>Anthem Stage</h1>
        <p>Waiting for the presentation computer…</p>
      </div>
    );
  }

  return (
    <div className="web-stage-page">
      {!connected ? <div className="web-connection lost">Reconnecting to Anthem…</div> : null}
      <StageDisplay state={state} now={now} />
    </div>
  );
}
