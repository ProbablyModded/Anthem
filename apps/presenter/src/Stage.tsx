import { useEffect, useState, type ReactNode } from 'react';
import { Circle } from 'lucide-react';
import type { PresentationState } from '@anthem/shared';
import { aspectRatioOf, bandChords, containBox, isScreenAspect, lyricFlowText, mergeLyricFlow, resolveLyricFlowAlign, resolveTemplateVariables, slideText, slideTextAlign } from '@anthem/shared';
import { LyricFlowView } from '@anthem/renderer';
import { LyricScroll } from './LyricScroll';

export function StageView() {
  const [state, setState] = useState<PresentationState | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const api = window.anthem;
    if (!api) return;
    const off = api.onPresentationState(setState);
    void api.getState().then((value) => {
      if (value) setState(value);
    });
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, []);

  if (!state) {
    return (
      <div className="stage-waiting">
        <div className="presenter-mark">A</div>
        <p>Waiting for Anthem Presenter…</p>
      </div>
    );
  }

  return <StageFrame><StageDisplay state={state} now={now} /></StageFrame>;
}

/** A confidence monitor set to another shape (Screens panel) draws the stage layout in a box of that shape. */
function StageFrame({ children }: { children: ReactNode }) {
  const aspectParam = new URLSearchParams(window.location.search).get('aspect');
  const aspect = isScreenAspect(aspectParam) ? aspectParam : 'auto';
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  if (aspect === 'auto') return <>{children}</>;
  const box = containBox(viewport.width, viewport.height, aspectRatioOf(aspect, viewport.width, viewport.height));
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000' }}>
      <div style={{ position: 'absolute', left: box.left, top: box.top, width: box.width, height: box.height, overflow: 'hidden' }}>{children}</div>
    </div>
  );
}

export function StageDisplay({ state, now }: { state: PresentationState; now: Date }) {
  const slide = state.slides[state.index];
  const nextSlide = state.slides[state.index + 1];
  const countdownSeconds = state.countdownTo
    ? Math.max(0, Math.ceil((new Date(state.countdownTo).getTime() - now.getTime()) / 1000))
    : 0;
  const countdownLabel =
    countdownSeconds > 0
      ? `${String(Math.floor(countdownSeconds / 60)).padStart(2, '0')}:${String(countdownSeconds % 60).padStart(2, '0')}`
      : '';
  const meta = slide?.itemMeta ?? {};
  // Chords in the band's key for this service, when one is set (else the song's own key).
  const playing = bandChords(slide?.slide.chords?.trim() ?? '', meta);
  const songKey = playing.key;
  const tempo = typeof meta.tempo === 'string' ? meta.tempo : '';
  const songMeta = [songKey ? `Key ${songKey}` : '', tempo ? `${tempo} bpm` : ''].filter(Boolean).join(' · ');
  const chords = playing.chords;
  const config = state.stageConfig ?? { showClock: true, showCountdown: true, showNotes: true, showChords: true };
  const variables = {
    clock: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    service: state.serviceTitle ?? '',
    item: slide?.itemTitle ?? state.itemTitle,
    slide: slide?.slide.label ?? '',
    index: state.index + 1,
    total: state.total,
    countdown: countdownLabel,
  };

  return (
    <div className="stage-root">
      <header className="stage-head">
        <div className="stage-brand">
          <div className="presenter-mark small">A</div>
          <span>Anthem Stage</span>
        </div>
        <div className="stage-item">
          <strong>{slide?.itemTitle ?? state.itemTitle}</strong>
          <span>
            {slide?.slide.label || `Slide ${state.index + 1} of ${state.total}`}
            {songMeta ? ` · ${songMeta}` : ''}
          </span>
        </div>
        <div className="stage-clock">
          {config.showClock ? (
            <strong>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</strong>
          ) : null}
          <span className={state.live && !state.black ? 'stage-live' : 'stage-off'}>
            <Circle size={7} fill="currentColor" /> {state.live && !state.black ? 'Live' : 'Preview'}
          </span>
          {config.showCountdown && countdownLabel ? <span className="stage-countdown">Starts in {countdownLabel}</span> : null}
        </div>
      </header>

      {state.stageMessage ? (
        <div className="stage-alert">
          <strong>Stage message</strong>
          <span>{state.stageMessage}</span>
        </div>
      ) : null}

      {state.layout?.lyricScrollStage && !state.quickSlide ? (
        // Scrolling lyrics: the current lyric on top, upcoming lyrics (even the next song) below.
        <main className="stage-grid single stage-scroll">
          {state.layout?.screenTransition === 'lyric-flow' || state.slides[state.index]?.slide.lyricFlow ? (
            // Lyric Flow on the audience screen: the stage moves the same way, in the same timing.
            <LyricFlowView
              blocks={state.slides.map((entry, position) => ({
                key: String(position),
                text: resolveTemplateVariables(lyricFlowText(entry.slide), variables) || (entry.itemId !== state.slides[position - 1]?.itemId ? entry.itemTitle : ''),
              }))}
              current={state.index}
              settings={resolveLyricFlowAlign(
                mergeLyricFlow(state.layout?.lyricFlow, state.slides[state.index]?.slide.lyricFlow),
                slideTextAlign(state.slides[state.index]?.slide),
              )}
              color="#ffffff"
              fit="smart"
            />
          ) : (
            <LyricScroll
              className="stage"
              blocks={state.slides.map((entry, position) => ({
                key: String(position),
                text: resolveTemplateVariables(slideText(entry.slide), variables) || (entry.itemId !== state.slides[position - 1]?.itemId ? entry.itemTitle : ''),
              }))}
              current={state.index}
              scale={0.9}
            />
          )}
        </main>
      ) : (
      <main
        className={
          state.stageLayout === 'current'
            ? 'stage-grid single current-only'
            : state.stageLayout === 'next'
              ? 'stage-grid single next-only'
              : 'stage-grid'
        }
      >
        {state.stageLayout !== 'next' ? (
          <section className="stage-current">
            <span className="stage-label">Current</span>
            <div className="stage-lyrics current">{resolveTemplateVariables(state.currentText, variables) || '—'}</div>
            {config.showNotes && state.notes ? <div className="stage-notes">{state.notes}</div> : null}
          </section>
        ) : null}
        {state.stageLayout !== 'current' ? (
          <section className="stage-next">
            <span className="stage-label">Next</span>
            <div className="stage-lyrics next">{resolveTemplateVariables(state.nextText, variables) || 'End of service'}</div>
            {config.showNotes && nextSlide?.slide.notes ? <div className="stage-notes">{nextSlide.slide.notes}</div> : null}
          </section>
        ) : null}
      </main>
      )}

      {config.showChords && chords ? (
        <section className="stage-chords">
          <div className="stage-chords-head">
            <strong>Chords</strong>
            <span>{songKey ? `Key ${songKey}${playing.from ? ` (from ${playing.from})` : ''}` : 'No key set'}</span>
          </div>
          <pre>{chords}</pre>
        </section>
      ) : null}

      {state.overlay ? (
        <div className="stage-message">
          {state.overlay.title ? <strong>{state.overlay.title}</strong> : null}
          <span>{state.overlay.text}</span>
        </div>
      ) : null}
      <footer className="stage-foot">
        <span>{state.total} slides</span>
        <span>Anthem · self-hosted presentation</span>
      </footer>
    </div>
  );
}
