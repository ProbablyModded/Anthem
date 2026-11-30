import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Home, Library, Loader2, Music2, RefreshCw, X } from 'lucide-react';
import type { Song } from '@anthem/shared';

interface SongSelectState {
  open: boolean;
  url: string;
  title: string;
  song: { ccliId: string; slug: string; view: 'song' | 'lyrics' | 'chords' | 'lead' } | null;
  busy: boolean;
  keys: string[];
  defaultKey: string;
  canGoBack: boolean;
  canGoForward: boolean;
  notice?: string;
}

interface Progress {
  part: string;
  status: string;
  message: string;
}

interface SongSelectApi {
  open: () => Promise<SongSelectState>;
  close: () => Promise<boolean>;
  setBounds: (rect: { x: number; y: number; width: number; height: number }) => Promise<boolean>;
  navigate: (action: 'back' | 'forward' | 'reload' | 'home' | 'url', url?: string) => Promise<boolean>;
  state: () => Promise<SongSelectState>;
  importSong: (options: { key?: string }) => Promise<{ song: Song | null; results: Progress[] }>;
  getAnotherKey: (options: { songId: string; key: string; resources: Array<'chords' | 'lead'> }) => Promise<{ song: Song | null; results: Progress[] }>;
  library: () => Promise<Song[]>;
  diagnose?: () => Promise<{ logPath: string | null }>;
  loadKeys?: () => Promise<SongSelectState>;
  onState: (callback: (state: SongSelectState) => void) => () => void;
  onProgress: (callback: (progress: Progress) => void) => () => void;
  onOpenRequest?: (callback: (request: { songId?: string }) => void) => () => void;
}

declare global {
  interface Window {
    anthemSongSelect?: SongSelectApi;
  }
}

const VIEW_NAMES = { song: 'Song page', lyrics: 'Lyrics', chords: 'Chord sheet', lead: 'Lead sheet' } as const;
const PART_NAMES: Record<string, string> = { lyrics: 'Lyrics', chords: 'Chord PDF', lead: 'Lead PDF', signin: 'Sign-in' };

/**
 * SongSelect in the presenter: CCLI's site in an embedded browser (signed in with your own account),
 * with an Anthem toolbar to add the open song to the library.
 */
export function SongSelectPanel({
  onClose,
  notify,
  focusSongId,
}: {
  onClose: () => void;
  notify: (message: string) => void;
  /** Opened from a song in the Service Editor: show that song's "PDF in another key…". */
  focusSongId?: string | null;
}) {
  const api = window.anthemSongSelect;
  const browserRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<SongSelectState | null>(null);
  const [pickedKey, setPickedKey] = useState('');
  const [progress, setProgress] = useState<Progress[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [another, setAnother] = useState<{ songId: string; key: string; chords: boolean; lead: boolean } | null>(null);
  const [error, setError] = useState('');

  // Opened for one song (Service Editor → Songs → PDF in another key…): show it in the imported list.
  useEffect(() => {
    if (!focusSongId) return;
    setShowLibrary(true);
    setAnother({ songId: focusSongId, key: '', chords: true, lead: true });
  }, [focusSongId]);

  useEffect(() => {
    if (!api) return;
    void api.open().then(setState).catch((caught) => setError(String(caught?.message ?? caught)));
    const offState = api.onState((next) => setState(next));
    const offProgress = api.onProgress((entry) => setProgress((current) => [...current.slice(-40), entry]));
    return () => {
      offState();
      offProgress();
      void api.close();
    };
  }, [api]);

  // The embedded browser sits exactly over the placeholder (and is moved away while the library shows).
  useLayoutEffect(() => {
    if (!api) return;
    const element = browserRef.current;
    const place = () => {
      if (!element || showLibrary) {
        void api.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        return;
      }
      const rect = element.getBoundingClientRect();
      void api.setBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    place();
    const observer = new ResizeObserver(place);
    if (element) observer.observe(element);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [api, showLibrary]);

  useEffect(() => {
    // A new song resets the key choice to its default.
    setPickedKey('');
  }, [state?.song?.ccliId]);

  async function refreshLibrary() {
    if (!api) return;
    try {
      setSongs(await api.library());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load the library.');
    }
  }

  useEffect(() => {
    if (showLibrary) void refreshLibrary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLibrary]);

  async function addSong() {
    if (!api || !state?.song) return;
    setProgress([]);
    setError('');
    try {
      const result = await api.importSong(pickedKey ? { key: pickedKey } : {});
      const problems = result.results.filter((entry) => ['failed', 'stopped', 'missing'].includes(entry.status));
      notify(result.song ? `${result.song.title} ${problems.length ? 'added, with some parts missing (see the list)' : 'added to the library'}.` : 'Nothing was imported (see the list).');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The import failed.');
    }
  }

  async function getAnotherKey() {
    if (!api || !another) return;
    const resources = [another.chords ? 'chords' : null, another.lead ? 'lead' : null].filter(Boolean) as Array<'chords' | 'lead'>;
    if (!another.key || resources.length === 0) return;
    setProgress([]);
    setShowLibrary(false);
    try {
      await api.getAnotherKey({ songId: another.songId, key: another.key, resources });
      setAnother(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not get that key.');
    }
  }

  if (!api) return null;
  const song = state?.song ?? null;
  const defaultKey = state?.defaultKey ?? '';
  const keys = state?.keys ?? [];
  return (
    <div className="ss-panel" role="dialog" aria-label="SongSelect">
      <div className="ss-toolbar">
        <button type="button" className="top-icon-button" title="Close SongSelect" aria-label="Close SongSelect" onClick={onClose}>
          <X size={16} />
        </button>
        <div className="ss-nav">
          <button type="button" className="ss-nav-button" aria-label="Back" disabled={!state?.canGoBack || showLibrary} onClick={() => void api.navigate('back')}><ArrowLeft size={14} /></button>
          <button type="button" className="ss-nav-button" aria-label="Forward" disabled={!state?.canGoForward || showLibrary} onClick={() => void api.navigate('forward')}><ArrowRight size={14} /></button>
          <button type="button" className="ss-nav-button" aria-label="Reload" disabled={showLibrary} onClick={() => void api.navigate('reload')}><RefreshCw size={14} /></button>
          <button type="button" className="ss-nav-button" aria-label="SongSelect home" disabled={showLibrary} onClick={() => void api.navigate('home')}><Home size={14} /></button>
        </div>
        <div className="ss-where">
          <strong>SongSelect</strong>
          <span>
            {showLibrary
              ? 'Songs imported from SongSelect'
              : song
                ? `CCLI ${song.ccliId} · ${VIEW_NAMES[song.view]}`
                : 'Open a song to add it to Anthem'}
          </span>
        </div>
        {!showLibrary ? (
          <div className="ss-add">
            <label className="ss-key-label">
              <span>Key</span>
              <select
                className="p-input ss-key"
                aria-label="Key for the chord and lead sheets"
                value={pickedKey}
                disabled={!song || state?.busy}
                onChange={(event) => {
                  if (event.target.value === '__load') {
                    void api.loadKeys?.();
                    return;
                  }
                  setPickedKey(event.target.value);
                }}
                title="The chords are read and the PDFs downloaded in this key only; Anthem transposes the chords into the other 11 keys itself"
              >
                <option value="">{defaultKey ? `${defaultKey} (default)` : 'Song’s default key'}</option>
                {keys.filter((key) => key !== defaultKey).map((key) => (
                  <option key={key} value={key}>{key}</option>
                ))}
                {keys.length === 0 && api.loadKeys ? <option value="__load">Show all keys…</option> : null}
              </select>
            </label>
            <button type="button" className="p-button primary" disabled={!song || state?.busy} onClick={() => void addSong()}>
              {state?.busy ? <Loader2 size={14} className="spin" /> : <Music2 size={14} />} {state?.busy ? 'Importing…' : 'Add this song'}
            </button>
          </div>
        ) : null}
        {!showLibrary && api.diagnose ? (
          <button
            type="button"
            className="p-button ghost"
            title="Save this page's structure (no lyrics) to the SongSelect log, to help fix imports"
            disabled={state?.busy}
            onClick={() =>
              void api.diagnose?.().then((result) => notify(result.logPath ? `Page structure saved to ` : 'Page structure saved.'))
            }
          >
            Diagnose page
          </button>
        ) : null}
        <button type="button" className={`p-button ${showLibrary ? 'active' : 'ghost'}`} onClick={() => setShowLibrary((value) => !value)} disabled={state?.busy}>
          <Library size={14} /> {showLibrary ? 'Back to SongSelect' : 'Imported songs'}
        </button>
      </div>
      {state?.notice || error ? <div className="ss-notice">{error || state?.notice}</div> : null}
      <div className="ss-body">
        {showLibrary ? (
          <div className="ss-library">
            {songs === null ? <p className="side-empty">Loading…</p> : null}
            {songs && songs.length === 0 ? <p className="side-empty">No songs imported from SongSelect yet.</p> : null}
            {songs?.map((entry) => {
              const source = entry.source!;
              const present = (resource: 'chords' | 'lead') => source.files.filter((file) => file.resource === resource && !file.format).map((file) => file.key);
              return (
                <div className="ss-song" key={entry.id}>
                  <div className="ss-song-head">
                    <strong>{entry.title}</strong>
                    <span>CCLI {source.ccliId}{source.defaultKey ? ` · Default key ${source.defaultKey}` : ''}</span>
                  </div>
                  <div className="ss-song-keys">
                    {(source.keys.length ? source.keys : [...new Set([...present('chords'), ...present('lead')])]).map((key) => {
                      const chords = present('chords').includes(key);
                      const lead = present('lead').includes(key);
                      return (
                        <span key={key} className={`ss-key-chip ${chords || lead ? 'is-present' : ''}`} title={`${key}: ${chords ? 'chord sheet' : ''}${chords && lead ? ' + ' : ''}${lead ? 'lead sheet' : ''}${!chords && !lead ? 'not downloaded' : ''}`}>
                          {key}
                          {chords ? <em>C</em> : null}
                          {lead ? <em>L</em> : null}
                        </span>
                      );
                    })}
                  </div>
                  {another?.songId === entry.id ? (
                    <div className="ss-another">
                      <select className="p-input" aria-label="Key to get" value={another.key} onChange={(event) => setAnother({ ...another, key: event.target.value })}>
                        <option value="">Choose a key…</option>
                        {source.keys.map((key) => (
                          <option key={key} value={key}>
                            {key}
                            {present('chords').includes(key) && present('lead').includes(key) ? ' (already in the library)' : ''}
                          </option>
                        ))}
                      </select>
                      <label><input type="checkbox" checked={another.chords} onChange={(event) => setAnother({ ...another, chords: event.target.checked })} /> Chords</label>
                      <label><input type="checkbox" checked={another.lead} onChange={(event) => setAnother({ ...another, lead: event.target.checked })} /> Lead</label>
                      <button type="button" className="p-button primary" disabled={!another.key || (!another.chords && !another.lead)} onClick={() => void getAnotherKey()}>Get</button>
                      <button type="button" className="p-button ghost" onClick={() => setAnother(null)}>Cancel</button>
                    </div>
                  ) : (
                    <button type="button" className="p-button" disabled={source.keys.length === 0} title={source.keys.length ? 'Optional: Anthem already shows the chords in all 12 keys. This only downloads a printable PDF.' : 'Import the song again to read its keys'} onClick={() => setAnother({ songId: entry.id, key: '', chords: true, lead: true })}>
                      PDF in another key…
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="ss-browser" ref={browserRef} />
        )}
        {progress.length > 0 ? (
          <aside className="ss-progress" aria-live="polite">
            <div className="ss-progress-title">Import</div>
            {progress.map((entry, index) => (
              <div className={`ss-progress-row status-${entry.status}`} key={index}>
                <strong>{PART_NAMES[entry.part] ?? entry.part}</strong>
                <span>{entry.message}</span>
              </div>
            ))}
            {!state?.busy ? (
              <button type="button" className="p-button ghost" onClick={() => setProgress([])}>Clear</button>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
