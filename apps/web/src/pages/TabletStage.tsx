import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Circle, Clock3, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { Song, TabletStageState } from '@anthem/shared';
import {
  prefersFlats,
  resolveTemplateVariables,
  semitoneDistance,
  SONG_KEYS,
  transposeChordChart,
} from '@anthem/shared';
import { api } from '../api';

interface LiveSummary {
  serviceId: string;
  serviceTitle: string;
  itemTitle: string;
  live: boolean;
  black: boolean;
  index: number;
  total: number;
  updatedAt: string;
}

type StageView = 'live' | 'chords';

export function TabletStage() {
  const [liveServices, setLiveServices] = useState<LiveSummary[]>([]);
  const [serviceId, setServiceId] = useState('');
  const [state, setState] = useState<TabletStageState | null>(null);
  const [connected, setConnected] = useState(false);
  const [view, setView] = useState<StageView>('live');
  const [now, setNow] = useState(() => Date.now());
  const [songs, setSongs] = useState<Song[]>([]);
  const [songsLoading, setSongsLoading] = useState(true);
  const [selectedSongId, setSelectedSongId] = useState('');
  const [followLive, setFollowLive] = useState(true);
  const [viewKey, setViewKey] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadLiveServices = async () => {
    try {
      const data = await api<{ services: LiveSummary[] }>('/api/live');
      setLiveServices(data.services);
      setServiceId((current) =>
        current && data.services.some((service) => service.serviceId === current)
          ? current
          : data.services[0]?.serviceId ?? '',
      );
    } catch {
      // The stage page can stay open while the network reconnects.
    }
  };

  useEffect(() => {
    void loadLiveServices();
    const timer = window.setInterval(() => void loadLiveServices(), 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!serviceId) {
      setState(null);
      setConnected(false);
      return;
    }
    setState(null);
    const events = new EventSource(`/api/live/${encodeURIComponent(serviceId)}/events`);
    events.onopen = () => setConnected(true);
    events.onerror = () => setConnected(false);
    events.onmessage = (event) => {
      try {
        setState(JSON.parse(event.data) as TabletStageState);
        setConnected(true);
      } catch {
        // Ignore a malformed frame; the next update will replace it.
      }
    };
    return () => events.close();
  }, [serviceId]);

  useEffect(() => {
    api<{ songs: Song[] }>('/api/songs')
      .then((data) => setSongs(data.songs.slice().sort((a, b) => a.title.localeCompare(b.title))))
      .catch(() => undefined)
      .finally(() => setSongsLoading(false));
  }, []);

  const selectedSong = useMemo(
    () => songs.find((song) => song.id === selectedSongId) ?? null,
    [songs, selectedSongId],
  );

  useEffect(() => {
    if (followLive && state?.songId) {
      setSelectedSongId(state.songId);
    }
  }, [followLive, state?.songId]);

  useEffect(() => {
    if (selectedSong) setViewKey(selectedSong.songKey);
  }, [selectedSong?.id]);

  const chartSections = useMemo(() => {
    if (!selectedSong) return [];
    const byId = new Map(selectedSong.sections.map((section) => [section.id, section]));
    const ids =
      selectedSong.arrangement.length > 0 ? selectedSong.arrangement : selectedSong.sections.map((section) => section.id);
    return ids
      .map((id) => byId.get(id))
      .filter((section): section is (typeof selectedSong.sections)[number] => Boolean(section));
  }, [selectedSong]);

  const transposeSemitones = useMemo(() => {
    if (!selectedSong?.songKey.trim() || !viewKey.trim()) return 0;
    return semitoneDistance(selectedSong.songKey, viewKey) ?? 0;
  }, [selectedSong, viewKey]);

  const preferFlatNames = useMemo(
    () => (viewKey.trim() ? prefersFlats(viewKey) : selectedSong ? prefersFlats(selectedSong.songKey) : false),
    [selectedSong, viewKey],
  );

  const syncAge = state ? Math.max(0, Math.floor((now - new Date(state.updatedAt).getTime()) / 1000)) : null;
  const syncLabel =
    !state
      ? 'Waiting for presenter'
      : !connected
        ? 'Reconnecting'
        : syncAge !== null && syncAge > 12
          ? 'Presenter idle'
          : 'Live sync';
  const countdownSeconds = state?.countdownTo
    ? Math.max(0, Math.ceil((new Date(state.countdownTo).getTime() - now) / 1000))
    : 0;
  const countdownLabel =
    countdownSeconds > 0
      ? `${String(Math.floor(countdownSeconds / 60)).padStart(2, '0')}:${String(countdownSeconds % 60).padStart(2, '0')}`
      : '';
  const layout = state?.stageLayout ?? 'current-next';
  const stageConfig = state?.stageConfig ?? {
    showClock: true,
    showCountdown: true,
    showNotes: true,
    showChords: true,
  };
  const variables = {
    clock: new Date(now).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    date: new Date(now).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    service: state?.serviceTitle ?? '',
    item: state?.itemTitle ?? '',
    slide: state?.currentLabel ?? '',
    index: state ? state.index + 1 : '',
    total: state?.total ?? '',
  };

  return (
    <div className="tablet-stage-page">
      <header className="tablet-stage-head">
        <div className="tablet-stage-brand">
          <div className="tablet-stage-mark small">A</div>
          <div>
            <strong>{state?.serviceTitle || 'Anthem Stage'}</strong>
            <span>{state?.itemTitle || 'Waiting for the presentation computer'}</span>
          </div>
        </div>

        <div className="tablet-stage-head-right">
          {liveServices.length > 1 ? (
            <select
              className="tablet-service-select"
              value={serviceId}
              onChange={(event) => {
                setServiceId(event.target.value);
                setState(null);
              }}
            >
              {liveServices.map((service) => (
                <option value={service.serviceId} key={service.serviceId}>{service.serviceTitle}</option>
              ))}
            </select>
          ) : null}
          <span className={connected ? 'tablet-sync connected' : 'tablet-sync'}>
            {connected ? <Wifi size={13} /> : <WifiOff size={13} />} {syncLabel}
          </span>
          {stageConfig.showClock ? (
            <span className="tablet-clock">
              <Clock3 size={14} />
              {new Date(now).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
            </span>
          ) : null}
          {stageConfig.showCountdown && countdownLabel ? (
            <span className="tablet-countdown">Starts in {countdownLabel}</span>
          ) : null}
        </div>
      </header>

      <div className="tablet-stage-tabs">
        <button type="button" className={view === 'live' ? 'active' : ''} onClick={() => setView('live')}>
          <Circle size={11} fill="currentColor" /> Live
        </button>
        <button type="button" className={view === 'chords' ? 'active' : ''} onClick={() => setView('chords')}>
          <BookOpen size={14} /> Chords
        </button>
        <button type="button" className="tablet-refresh" onClick={() => void loadLiveServices()} title="Refresh live services">
          <RefreshCw size={13} />
        </button>
        <a className="tablet-exit" href="/">Exit</a>
      </div>

      {view === 'live' ? (
        <>
          {state?.stageMessage ? (
            <div className="tablet-stage-alert">
              <strong>Stage message</strong>
              <span>{state.stageMessage}</span>
            </div>
          ) : null}

          {!state ? (
            <main className="tablet-waiting">
              <div className="tablet-stage-mark">A</div>
              <h1>Waiting for the presenter…</h1>
              <p>Open a service in Anthem Presenter. The lyrics, notes, and chords will appear here automatically.</p>
            </main>
          ) : (
            <main className={layout === 'current-next' ? 'tablet-stage-grid' : 'tablet-stage-grid single'}>
              {layout !== 'next' ? (
                <section className="tablet-stage-panel current">
                  <div className="tablet-stage-label">
                    <span>Current</span>
                    <span>{state.itemTitle}</span>
                  </div>
                  <div className="tablet-stage-lyrics">{resolveTemplateVariables(state.currentText, variables) || '—'}</div>
                  {state.currentLabel ? <div className="tablet-stage-slide-label">{state.currentLabel}</div> : null}
                  {stageConfig.showNotes && state.currentNotes ? (
                    <div className="tablet-stage-notes">
                      <strong>Notes</strong>
                      <p>{state.currentNotes}</p>
                    </div>
                  ) : null}
                  {stageConfig.showChords && state.chords ? (
                    <div className="tablet-stage-chords">
                      <div>
                        <strong>Chords</strong>
                        <span>{state.songKey ? `Key ${state.songKey}` : ''}{state.tempo ? ` · ${state.tempo} bpm` : ''}</span>
                      </div>
                      <pre>{state.chords}</pre>
                    </div>
                  ) : null}
                </section>
              ) : null}

              {layout !== 'current' ? (
                <section className="tablet-stage-panel next">
                  <div className="tablet-stage-label">
                    <span>Next</span>
                    <span>{state.nextItemTitle}</span>
                  </div>
                  <div className="tablet-stage-lyrics">{resolveTemplateVariables(state.nextText, variables) || 'End of service'}</div>
                  {state.nextLabel ? <div className="tablet-stage-slide-label">{state.nextLabel}</div> : null}
                  {stageConfig.showNotes && state.nextNotes ? (
                    <div className="tablet-stage-notes">
                      <strong>Notes</strong>
                      <p>{state.nextNotes}</p>
                    </div>
                  ) : null}
                  {stageConfig.showChords && state.nextChords ? (
                    <div className="tablet-stage-chords">
                      <div><strong>Chords</strong></div>
                      <pre>{state.nextChords}</pre>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </main>
          )}

          {state?.overlay ? (
            <div className="tablet-stage-overlay">
              {state.overlay.title ? <strong>{state.overlay.title}</strong> : null}
              <span>{state.overlay.text}</span>
            </div>
          ) : null}
        </>
      ) : (
        <main className="tablet-chords">
          <div className="tablet-chords-toolbar">
            <label>
              <span>Song</span>
              <select
                value={selectedSongId}
                onChange={(event) => {
                  setSelectedSongId(event.target.value);
                  setFollowLive(false);
                }}
              >
                <option value="">Choose a song…</option>
                {songs.map((song) => (
                  <option value={song.id} key={song.id}>{song.title}</option>
                ))}
              </select>
            </label>
            <label>
              <span>View in key</span>
              <select
                value={viewKey}
                onChange={(event) => setViewKey(event.target.value)}
                disabled={!selectedSong?.songKey.trim()}
              >
                <option value="">Original</option>
                {SONG_KEYS.filter((key) =>
                  selectedSong?.songKey.trim().toLowerCase().endsWith('m') ? key.endsWith('m') : !key.endsWith('m'),
                ).map((key) => (
                  <option value={key} key={key}>{key}</option>
                ))}
              </select>
            </label>
            <label className="tablet-follow-live">
              <input
                type="checkbox"
                checked={followLive}
                onChange={(event) => setFollowLive(event.target.checked)}
              />
              Follow live song
            </label>
          </div>

          {songsLoading ? (
            <p className="tablet-chords-empty">Loading songs…</p>
          ) : !selectedSong ? (
            <p className="tablet-chords-empty">Choose a song to view its chord chart.</p>
          ) : (
            <div className="tablet-chord-sheet">
              <div className="tablet-chord-title">
                <div>
                  <h1>{selectedSong.title}</h1>
                  <p>{selectedSong.author || 'Unknown author'}</p>
                </div>
                <div className="tablet-chord-meta">
                  <span>Key {viewKey || selectedSong.songKey || '—'}</span>
                  {selectedSong.tempo ? <span>{selectedSong.tempo} bpm</span> : null}
                  {transposeSemitones !== 0 ? <span>Transposed from {selectedSong.songKey}</span> : null}
                </div>
              </div>

              {chartSections.length === 0 ? (
                <p className="tablet-chords-empty">This song has no sections yet.</p>
              ) : (
                chartSections.map((section, index) => {
                  const chords = transposeSemitones
                    ? transposeChordChart(section.chords ?? '', transposeSemitones, preferFlatNames)
                    : section.chords ?? '';
                  return (
                    <section className="tablet-chord-section" key={`${section.id}-${index}`}>
                      <div className="tablet-chord-section-head">
                        <h2>{section.label || `Section ${index + 1}`}</h2>
                        {(section.chords ?? '').trim() ? null : <span>No chord chart</span>}
                      </div>
                      {chords ? <pre>{chords}</pre> : null}
                      {section.text ? <p className="tablet-chord-lyrics">{section.text}</p> : null}
                    </section>
                  );
                })
              )}
            </div>
          )}
        </main>
      )}
    </div>
  );
}
