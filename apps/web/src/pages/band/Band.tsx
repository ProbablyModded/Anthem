import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as React from 'react';
import {
  ArrowDownUp,
  Check,
  Circle,
  FileText,
  GripVertical,
  KeyRound,
  ListMusic,
  LogOut,
  Maximize2,
  Minus,
  Music2,
  Pencil,
  Plus,
  RefreshCw,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  BandChartSection,
  BandItem,
  BandKeyRequest,
  Service,
  Song,
  SongSourceFile,
  TabletStageState,
} from '@anthem/shared';
import {
  chartInArrangement,
  chartInKey,
  chartToText,
  groupColor,
  groupShortLabel,
  normalizeKeyName,
  sectionChordLines,
  songCharts,
  keysLike,
  sameKey,
} from '@anthem/shared';
import { api, ApiError, formatDate } from '../../api';
import { useAuth } from '../../auth';
import { useToast } from '../../components/ui';
import { ArrangementEditor } from '../../editor/ArrangementEditor';
import './band.css';

const PdfView = lazy(() => import('./PdfView').then((module) => ({ default: module.PdfView })));

interface ServiceSummary {
  id: string;
  title: string;
  serviceDate: string;
  serviceTime: string;
}

interface BandView {
  service: Service;
  items: BandItem[];
  songs: Record<string, Song>;
  liveSync: boolean;
  savedAt?: string;
}

type Tab = 'chart' | 'pdf' | 'arrangement';

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode / full storage: the tablet still works, it just doesn't remember.
    }
  },
};

const fileUrl = (song: Song, file: SongSourceFile) => `/api/songs/${encodeURIComponent(song.id)}/files/${encodeURIComponent(file.id)}`;
const isPdfFile = (file: SongSourceFile) => !(file as { format?: string }).format && (file.resource === 'chords' || file.resource === 'lead');

/**
 * The worship-team tablet: the setlist, each song's chord chart in the key the band plays, its
 * PDFs, and the ProPresenter-style arrangement. Every change saves at once and reaches the server,
 * the presenter and the other tablets in realtime (no Publish step).
 */
export function Band() {
  const { user, logout } = useAuth();
  const { notify } = useToast();
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [serviceId, setServiceId] = useState(() => store.get('anthem.band.serviceId') ?? '');
  const [view, setView] = useState<BandView | null>(null);
  const [offline, setOffline] = useState(false);
  const [connected, setConnected] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [tab, setTab] = useState<Tab>(() => (store.get('anthem.band.tab') as Tab) || 'chart');
  const [fontSize, setFontSize] = useState(() => Number(store.get('anthem.band.fontSize')) || 20);
  const [serviceOrder, setServiceOrder] = useState(() => store.get('anthem.band.serviceOrder') !== 'false');
  const [followLive, setFollowLive] = useState(() => store.get('anthem.band.followLive') !== 'false');
  const [live, setLive] = useState<TabletStageState | null>(null);
  const [requests, setRequests] = useState<BandKeyRequest[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pdfFileId, setPdfFileId] = useState('');
  const [reorder, setReorder] = useState(false);
  const [showSetlist, setShowSetlist] = useState(true);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const viewRef = useRef<BandView | null>(null);
  viewRef.current = view;
  const canEdit = user?.role === 'musician' || user?.role === 'editor' || user?.role === 'admin';

  useEffect(() => store.set('anthem.band.tab', tab), [tab]);
  useEffect(() => store.set('anthem.band.fontSize', String(fontSize)), [fontSize]);
  useEffect(() => store.set('anthem.band.serviceOrder', String(serviceOrder)), [serviceOrder]);
  useEffect(() => store.set('anthem.band.followLive', String(followLive)), [followLive]);
  useEffect(() => {
    if (serviceId) store.set('anthem.band.serviceId', serviceId);
  }, [serviceId]);

  // ---------- Loading ----------
  const loadServices = useCallback(async () => {
    try {
      const data = await api<{ services: ServiceSummary[] }>('/api/band/services');
      setServices(data.services);
      setServiceId((current) => (current && data.services.some((entry) => entry.id === current) ? current : data.services[0]?.id ?? ''));
    } catch {
      // Offline: keep what we have.
    }
  }, []);

  const loadView = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const data = await api<BandView>(`/api/band/services/${encodeURIComponent(id)}`);
      const saved = { ...data, savedAt: new Date().toISOString() };
      setView(saved);
      setOffline(false);
      store.set(`anthem.band.view.${id}`, JSON.stringify(saved));
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) {
        setView(null);
        return;
      }
      const cached = store.get(`anthem.band.view.${id}`);
      if (cached && !viewRef.current) {
        try {
          setView(JSON.parse(cached) as BandView);
        } catch {
          // Ignore a damaged copy.
        }
      }
      setOffline(true);
    }
  }, []);

  const loadRequests = useCallback(async () => {
    try {
      const data = await api<{ requests: BandKeyRequest[] }>('/api/band/key-requests');
      setRequests(data.requests);
    } catch {
      // Not important enough to report.
    }
  }, []);

  useEffect(() => {
    void loadServices();
    void loadRequests();
  }, [loadServices, loadRequests]);

  useEffect(() => {
    setView(null);
    const cached = serviceId ? store.get(`anthem.band.view.${serviceId}`) : null;
    if (cached) {
      try {
        setView(JSON.parse(cached) as BandView);
      } catch {
        // Ignore.
      }
    }
    void loadView(serviceId);
  }, [serviceId, loadView]);

  // ---------- Realtime: the server's change feed ----------
  const refetchTimer = useRef<number | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) window.clearTimeout(refetchTimer.current);
    refetchTimer.current = window.setTimeout(() => {
      refetchTimer.current = null;
      const id = viewRef.current?.service.id;
      if (id) void loadView(id);
    }, 250);
  }, [loadView]);

  useEffect(() => {
    const events = new EventSource('/api/events');
    events.onopen = () => {
      setConnected(true);
      // Catch up on anything missed while disconnected.
      scheduleRefetch();
      void loadRequests();
    };
    events.onerror = () => setConnected(false);
    events.onmessage = (message) => {
      let event: { type?: string; id?: string; ids?: string[]; actorId?: string; actorName?: string };
      try {
        event = JSON.parse(message.data);
      } catch {
        return;
      }
      const current = viewRef.current;
      if (event.type === 'key-requests') void loadRequests();
      if (event.type === 'services' || event.type === 'service-deleted') void loadServices();
      if (!current) return;
      if ((event.type === 'service' || event.type === 'service-order') && event.id === current.service.id) scheduleRefetch();
      if (event.type === 'song' && event.id && current.songs[event.id]) scheduleRefetch();
    };
    return () => events.close();
  }, [scheduleRefetch, loadRequests, loadServices]);

  // The presenter's live position, to highlight (and follow) the song on screen.
  useEffect(() => {
    if (!serviceId) return;
    const events = new EventSource(`/api/live/${encodeURIComponent(serviceId)}/events`);
    events.onmessage = (message) => {
      try {
        setLive(JSON.parse(message.data) as TabletStageState);
      } catch {
        // Ignore.
      }
    };
    return () => {
      events.close();
      setLive(null);
    };
  }, [serviceId]);

  const liveItemId = useMemo(() => {
    if (!view || !live?.live) return '';
    const bySong = live.songId ? view.items.find((item) => item.songId === live.songId) : undefined;
    return (bySong ?? view.items.find((item) => item.title === live.itemTitle))?.id ?? '';
  }, [view, live]);

  useEffect(() => {
    if (followLive && liveItemId) setSelectedId(liveItemId);
  }, [followLive, liveItemId]);

  useEffect(() => {
    if (!view) return;
    if (!view.items.some((item) => item.id === selectedId)) {
      setSelectedId(view.items.find((item) => item.type === 'song')?.id ?? view.items[0]?.id ?? '');
    }
  }, [view, selectedId]);

  const item = view?.items.find((entry) => entry.id === selectedId) ?? null;
  const song = item?.songId ? view?.songs[item.songId] ?? null : null;
  useEffect(() => {
    setEditing(null);
    setPdfFileId('');
  }, [item?.id]);

  // ---------- Keys ----------
  const charts = useMemo(() => songCharts(song), [song]);
  const originalKey = normalizeKeyName(song?.songKey || song?.source?.defaultKey || charts[0]?.key || '');
  const playKey = normalizeKeyName(item?.bandKey || originalKey);
  const keyOptions = useMemo(() => {
    // All 12 keys (Anthem transposes the chart itself), in the spelling the song, its charts or
    // SongSelect use when they name one (A# instead of Bb), and never the same key twice.
    const keys = keysLike(originalKey || playKey);
    const spellings = [playKey, originalKey, ...charts.map((chart) => chart.key), ...(song?.source?.keys ?? [])]
      .map(normalizeKeyName)
      .filter(Boolean);
    return keys.map((key) => spellings.find((own) => sameKey(own, key)) ?? key);
  }, [song, charts, originalKey, playKey]);
  const pdfs = useMemo(() => (song?.source?.files ?? []).filter(isPdfFile), [song]);
  const keyBadge = (key: string) => {
    const hasPdf = pdfs.some((file) => file.resource === 'chords' && normalizeKeyName(file.key) === key);
    const offered = (song?.source?.keys ?? []).some((entry) => normalizeKeyName(entry) === key);
    return hasPdf ? ' · PDF' : offered ? ' · SongSelect' : '';
  };

  // ---------- The chart, in the band's key ----------
  const chart = useMemo((): { sections: BandChartSection[]; from: string; arranged: boolean } | null => {
    if (!song || !item) return null;
    const exact = charts.find((entry) => normalizeKeyName(entry.key) === playKey);
    const base = exact ?? charts.find((entry) => normalizeKeyName(entry.key) === originalKey) ?? charts[0];
    let sections: BandChartSection[];
    let from: string;
    if (base) {
      from = normalizeKeyName(base.key);
      sections = chartInKey(base.sections, from, playKey || from);
      if (serviceOrder) {
        const arranged = chartInArrangement(sections, item.order, item.groups);
        if (arranged) return { sections: arranged, from: exact ? '' : from, arranged: true };
      }
      return { sections, from: exact ? '' : from, arranged: false };
    }
    // No SongSelect chart: the song's own sections (chords written in the song's key).
    from = originalKey;
    const byId = new Map(song.sections.map((section) => [section.id, section]));
    const ids = serviceOrder && item.order.length ? item.order : song.sections.map((section) => section.id);
    sections = ids
      .map((id) => byId.get(id))
      .filter((section): section is Song['sections'][number] => Boolean(section))
      .map((section) => ({ label: section.label, lines: sectionChordLines(section.chords ?? '', section.text) }));
    return { sections: from && playKey ? chartInKey(sections, from, playKey) : sections, from: from !== playKey ? from : '', arranged: serviceOrder };
  }, [song, item, charts, playKey, originalKey, serviceOrder]);
  const hasChords = Boolean(chart?.sections.some((section) => section.lines.some((line) => line.chords.trim())));

  // ---------- Saving ----------
  const run = async (label: string, action: () => Promise<void>) => {
    setSaving(true);
    try {
      await action();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        notify(caught.message, 'error');
        if (view) void loadView(view.service.id);
      } else {
        notify(caught instanceof Error ? `${label}: ${caught.message}` : `${label} failed.`, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const updateItem = (next: BandItem) =>
    setView((current) => (current ? { ...current, items: current.items.map((entry) => (entry.id === next.id ? next : entry)) } : current));

  const saveArrangement = (body: Record<string, unknown>) => {
    if (!view || !item) return;
    // Show it right away; the server answer (or a 409) corrects it.
    if (Array.isArray(body.order)) updateItem({ ...item, order: body.order as string[] });
    void run('Arrangement', async () => {
      const data = await api<{ item: BandItem }>(
        `/api/band/services/${encodeURIComponent(view.service.id)}/items/${encodeURIComponent(item.id)}/arrangement`,
        { method: 'PUT', body: { baseOrder: item.order, ...body } },
      );
      updateItem(data.item);
    });
  };

  const setKey = (key: string) => {
    if (!view || !item) return;
    updateItem({ ...item, bandKey: key === originalKey ? '' : key });
    void run('Key', async () => {
      const data = await api<{ item: BandItem }>(
        `/api/band/services/${encodeURIComponent(view.service.id)}/items/${encodeURIComponent(item.id)}/key`,
        { method: 'PUT', body: { key: key === originalKey ? '' : key } },
      );
      updateItem(data.item);
    });
  };

  const saveChart = () => {
    if (!song || editing === null) return;
    void run('Chart', async () => {
      const data = await api<{ song: Song }>(`/api/band/songs/${encodeURIComponent(song.id)}/chart`, {
        method: 'PUT',
        body: { key: playKey, text: editing },
      });
      setView((current) => (current ? { ...current, songs: { ...current.songs, [song.id]: data.song } } : current));
      setEditing(null);
      notify('Chart saved for everyone.', 'success');
    });
  };

  const uploadPdf = (file: File, resource: 'chords' | 'lead') => {
    if (!song) return;
    void run('Upload', async () => {
      const form = new FormData();
      form.append('resource', resource);
      form.append('key', playKey);
      form.append('file', file);
      const data = await api<{ song: Song; replaced: number }>(`/api/band/songs/${encodeURIComponent(song.id)}/files`, { method: 'POST', body: form });
      setView((current) => (current ? { ...current, songs: { ...current.songs, [song.id]: data.song } } : current));
      setPdfFileId('');
      notify(data.replaced ? `Replaced the ${playKey} sheet for everyone.` : `Added a ${playKey} sheet.`, 'success');
    });
  };

  const requestKey = () => {
    if (!song || !playKey) return;
    void run('Request', async () => {
      const data = await api<{ requests: BandKeyRequest[] }>('/api/band/key-requests', { method: 'POST', body: { songId: song.id, key: playKey } });
      setRequests(data.requests);
      notify(`Asked the presentation computer to get ${song.title} in ${playKey} from SongSelect.`, 'success');
    });
  };

  // ---------- Setlist reordering (touch drag) ----------
  const [drag, setDrag] = useState<{ id: string; over: number } | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);
  const startDrag = (event: React.PointerEvent, id: string) => {
    if (!view || !canEdit) return;
    event.preventDefault();
    const items = view.items;
    let over = items.findIndex((entry) => entry.id === id);
    setDrag({ id, over });
    const move = (pointer: PointerEvent) => {
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
      let target = rows.length;
      for (let index = 0; index < rows.length; index += 1) {
        const rect = rows[index]!.getBoundingClientRect();
        if (pointer.clientY < rect.top + rect.height / 2) {
          target = index;
          break;
        }
      }
      over = target;
      setDrag({ id, over: target });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setDrag(null);
      const from = items.findIndex((entry) => entry.id === id);
      if (from < 0 || over === from || over === from + 1) return;
      const next = items.slice();
      const [moved] = next.splice(from, 1);
      next.splice(from < over ? over - 1 : over, 0, moved!);
      setView((current) => (current ? { ...current, items: next } : current));
      void run('Order', async () => {
        await api(`/api/services/${encodeURIComponent(view.service.id)}/items/order`, {
          method: 'PUT',
          body: { ids: next.map((entry) => entry.id) },
        });
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const fullscreen = () => {
    const root = document.documentElement;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.requestFullscreen?.().catch(() => undefined);
  };

  const selectedPdf = pdfs.find((file) => file.id === pdfFileId) ??
    pdfs.find((file) => file.resource === 'chords' && normalizeKeyName(file.key) === playKey) ??
    null;
  const requested = song ? requests.some((entry) => entry.songId === song.id && normalizeKeyName(entry.key) === playKey) : false;
  const offeredInKey = (song?.source?.keys ?? []).some((entry) => normalizeKeyName(entry) === playKey);
  const songItems = view?.items ?? [];

  return (
    <div className="band-page" style={{ ['--band-font' as string]: `${fontSize}px` }}>
      <header className="band-head">
        <button type="button" className="band-icon" onClick={() => setShowSetlist((value) => !value)} title="Show or hide the setlist">
          <ListMusic size={20} />
        </button>
        <select className="band-service" value={serviceId} onChange={(event) => setServiceId(event.target.value)} aria-label="Service">
          {services.length === 0 ? <option value="">No services</option> : null}
          {services.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {formatDate(entry.serviceDate, 'short')} · {entry.title}
            </option>
          ))}
        </select>
        <span className={`band-sync ${connected && !offline ? 'on' : ''}`} title={view?.liveSync === false ? 'Live sync is off: changes reach the presenter when someone publishes.' : 'Changes save and sync at once'}>
          {connected && !offline ? <Wifi size={14} /> : <WifiOff size={14} />}
          {offline ? 'Offline · saved copy' : connected ? (saving ? 'Saving…' : 'Live sync') : 'Reconnecting'}
        </span>
        {live?.live ? (
          <span className="band-live"><Circle size={9} fill="currentColor" /> Live</span>
        ) : null}
        <label className="band-toggle" title="Jump to the song the presenter is showing">
          <input type="checkbox" checked={followLive} onChange={(event) => setFollowLive(event.target.checked)} /> Follow live
        </label>
        <span className="band-spacer" />
        <button type="button" className="band-icon" onClick={() => setFontSize((value) => Math.max(12, value - 2))} title="Smaller text"><Minus size={18} /></button>
        <button type="button" className="band-icon" onClick={() => setFontSize((value) => Math.min(40, value + 2))} title="Larger text"><Plus size={18} /></button>
        <button type="button" className="band-icon" onClick={fullscreen} title="Full screen"><Maximize2 size={18} /></button>
        <button type="button" className="band-icon" onClick={() => void loadView(serviceId)} title="Refresh"><RefreshCw size={18} /></button>
        <button type="button" className="band-user" onClick={() => void logout()} title="Sign out">
          {user?.name} <LogOut size={15} />
        </button>
      </header>

      <div className={`band-body ${showSetlist ? '' : 'no-setlist'}`}>
        {showSetlist ? (
          <aside className="band-setlist">
            <div className="band-setlist-head">
              <strong>Setlist</strong>
              {canEdit ? (
                <button type="button" className={`band-chip ${reorder ? 'active' : ''}`} onClick={() => setReorder((value) => !value)}>
                  <ArrowDownUp size={14} /> {reorder ? 'Done' : 'Reorder'}
                </button>
              ) : null}
            </div>
            {!view ? (
              <p className="band-empty">{serviceId ? 'Loading…' : 'No upcoming services.'}</p>
            ) : (
              <ol className="band-items" ref={listRef}>
                {songItems.map((entry, index) => {
                  const entrySong = entry.songId ? view.songs[entry.songId] : undefined;
                  const key = normalizeKeyName(entry.bandKey || entrySong?.songKey || '');
                  return (
                    <li
                      key={entry.id}
                      data-row
                      className={[
                        'band-item',
                        entry.type === 'song' ? 'song' : 'other',
                        entry.id === selectedId ? 'selected' : '',
                        entry.id === liveItemId ? 'live' : '',
                        drag?.id === entry.id ? 'dragging' : '',
                        drag && drag.over === index ? 'drop-before' : '',
                        drag && drag.over === songItems.length && index === songItems.length - 1 ? 'drop-after' : '',
                      ].join(' ')}
                      onClick={() => {
                        if (reorder) return;
                        setSelectedId(entry.id);
                        if (followLive && liveItemId && entry.id !== liveItemId) setFollowLive(false);
                      }}
                    >
                      {reorder ? (
                        <span className="band-grip" onPointerDown={(event) => startDrag(event, entry.id)}>
                          <GripVertical size={18} />
                        </span>
                      ) : null}
                      <span className="band-item-title">{entry.title}</span>
                      {entry.type === 'song' && key ? <span className="band-key">{key}</span> : null}
                      {entry.id === liveItemId ? <Circle size={9} fill="currentColor" className="band-live-dot" /> : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </aside>
        ) : null}

        <main className="band-main">
          {!item ? (
            <p className="band-empty">Choose a song from the setlist.</p>
          ) : item.type !== 'song' || !song ? (
            <div className="band-note">
              <h1>{item.title}</h1>
              {item.notes ? <p>{item.notes}</p> : <p className="band-empty">No band notes for this item.</p>}
            </div>
          ) : (
            <>
              <div className="band-song-head">
                <div className="band-song-title">
                  <h1>{song.title}</h1>
                  <span>{[song.author, song.tempo ? `${song.tempo} bpm` : ''].filter(Boolean).join(' · ')}</span>
                </div>
                <label className="band-keypick">
                  <KeyRound size={16} />
                  <select value={playKey} onChange={(event) => setKey(event.target.value)} disabled={!canEdit} aria-label="Key for this service">
                    {!playKey ? <option value="">No key</option> : null}
                    {keyOptions.map((key) => (
                      <option key={key} value={key}>
                        {key}
                        {key === originalKey ? ' (original)' : ''}
                        {keyBadge(key)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="band-tabs" role="tablist">
                  <button type="button" className={tab === 'chart' ? 'active' : ''} onClick={() => setTab('chart')}><Music2 size={15} /> Chart</button>
                  <button type="button" className={tab === 'pdf' ? 'active' : ''} onClick={() => setTab('pdf')}><FileText size={15} /> PDF{pdfs.length ? ` (${pdfs.length})` : ''}</button>
                  <button type="button" className={tab === 'arrangement' ? 'active' : ''} onClick={() => setTab('arrangement')}><ArrowDownUp size={15} /> Arrangement</button>
                </div>
              </div>

              <div className="band-flow" aria-label="Song order for this service">
                {item.order.map((id, index) => {
                  const label = item.groups.find((group) => group.id === id)?.label ?? '';
                  return (
                    <span key={`${id}-${index}`} className="band-flow-chip" style={{ ['--group-color' as string]: groupColor(label) }} title={label}>
                      {groupShortLabel(label)}
                    </span>
                  );
                })}
              </div>

              {tab === 'chart' ? (
                <section className="band-chart-wrap">
                  <div className="band-toolbar">
                    <label className="band-toggle">
                      <input type="checkbox" checked={serviceOrder} onChange={(event) => setServiceOrder(event.target.checked)} /> In service order
                    </label>
                    {chart?.from ? <span className="band-hint">Transposed from {chart.from}</span> : null}
                    {serviceOrder && chart && !chart.arranged ? <span className="band-hint">Chart labels don’t match the song’s sections, so it shows as written.</span> : null}
                    <span className="band-spacer" />
                    {canEdit && editing === null ? (
                      <button
                        type="button"
                        className="band-chip"
                        onClick={() => {
                          const exact = charts.find((entry) => normalizeKeyName(entry.key) === playKey);
                          const base = exact ?? charts[0];
                          const source = base
                            ? chartInKey(base.sections, normalizeKeyName(base.key), playKey || normalizeKeyName(base.key))
                            : song.sections.map((section) => ({ label: section.label, lines: sectionChordLines(section.chords ?? '', section.text) }));
                          setEditing(chartToText(base || !originalKey || !playKey ? source : chartInKey(source, originalKey, playKey)));
                        }}
                      >
                        <Pencil size={14} /> Edit chart
                      </button>
                    ) : null}
                  </div>
                  {editing !== null ? (
                    <div className="band-editor">
                      <p className="band-hint">
                        Chords go on their own line above the lyric. Section names like “Verse 1” or “[Chorus]” start a section. Saved in {playKey || 'the song’s key'} and replaced for everyone.
                      </p>
                      <textarea value={editing} onChange={(event) => setEditing(event.target.value)} spellCheck={false} />
                      <div className="band-editor-actions">
                        <button type="button" className="band-chip" onClick={() => setEditing(null)}><X size={14} /> Cancel</button>
                        <button type="button" className="band-chip primary" onClick={saveChart} disabled={saving}><Check size={14} /> Save chart</button>
                      </div>
                    </div>
                  ) : !chart || chart.sections.length === 0 ? (
                    <p className="band-empty">This song has no lyrics or chords yet.</p>
                  ) : (
                    <div className="band-chart">
                      {!hasChords ? <p className="band-hint">No chords for this song yet: showing lyrics. Use Edit chart to add them, or import it from SongSelect.</p> : null}
                      {chart.sections.map((section, index) => (
                        <div className="band-chart-section" key={`${section.label}-${index}`}>
                          {section.label ? (
                            <h2 style={{ ['--group-color' as string]: groupColor(section.label) }}>{section.label}</h2>
                          ) : null}
                          {section.lines.length === 0 ? <p className="band-hint">(no chart for this section)</p> : null}
                          {section.lines.map((line, lineIndex) => (
                            <div className="band-line" key={lineIndex}>
                              {line.chords.trim() ? <pre className="band-chords">{line.chords}</pre> : null}
                              {line.lyrics ? <pre className="band-lyrics">{line.lyrics}</pre> : null}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : null}

              {tab === 'pdf' ? (
                <section className="band-pdf-wrap">
                  <div className="band-toolbar">
                    {pdfs.length > 0 ? (
                      <div className="band-pdf-list">
                        {pdfs.map((file) => (
                          <button
                            key={file.id}
                            type="button"
                            className={`band-chip ${selectedPdf?.id === file.id ? 'active' : ''}`}
                            onClick={() => setPdfFileId(file.id)}
                          >
                            {file.resource === 'lead' ? 'Lead' : 'Chords'} {file.key}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="band-hint">No PDFs for this song yet.</span>
                    )}
                    <span className="band-spacer" />
                    {canEdit && song.source && offeredInKey && !pdfs.some((file) => file.resource === 'chords' && normalizeKeyName(file.key) === playKey) ? (
                      <button type="button" className="band-chip" onClick={requestKey} disabled={requested || saving}>
                        <KeyRound size={14} /> {requested ? `${playKey} requested` : `Get ${playKey} from SongSelect`}
                      </button>
                    ) : null}
                    {canEdit ? (
                      <>
                        <button type="button" className="band-chip" onClick={() => uploadRef.current?.click()} disabled={saving || !playKey}>
                          <Upload size={14} /> {pdfs.some((file) => file.resource === 'chords' && normalizeKeyName(file.key) === playKey) ? `Replace ${playKey} PDF` : `Add ${playKey || ''} PDF`}
                        </button>
                        <input
                          ref={uploadRef}
                          type="file"
                          accept="application/pdf,.pdf"
                          hidden
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) uploadPdf(file, 'chords');
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                  {selectedPdf ? (
                    <Suspense fallback={<p className="band-empty">Loading…</p>}>
                      <PdfView url={fileUrl(song, selectedPdf)} />
                    </Suspense>
                  ) : pdfs.length > 0 ? (
                    <p className="band-empty">No chord sheet PDF in {playKey}. Pick one above, or use the Chart tab, which plays in any key.</p>
                  ) : null}
                </section>
              ) : null}

              {tab === 'arrangement' ? (
                <section className="band-arrangement">
                  <p className="band-hint">
                    Drag the chips to change the order this song plays in, tap a section above them to add it. It changes the slides on the presentation computer too.
                  </p>
                  <ArrangementEditor
                    groups={item.groups}
                    arrangements={item.arrangements}
                    activeId={item.arrangementId}
                    order={item.order}
                    readOnly={!canEdit}
                    onOrder={(order) => saveArrangement({ order })}
                    onSwitch={(id) => {
                      const target = item.arrangements.find((entry) => entry.id === id);
                      if (target) saveArrangement({ arrangementId: id, order: target.order });
                    }}
                    onCreate={(name, order) => saveArrangement({ name, order })}
                    onRename={(id, name) =>
                      saveArrangement({ arrangements: item.arrangements.map((entry) => (entry.id === id ? { ...entry, name } : entry)), order: item.order })
                    }
                    onDelete={(id) => {
                      const remaining = item.arrangements.filter((entry) => entry.id !== id);
                      const next = remaining[0];
                      if (next) saveArrangement({ arrangements: remaining, arrangementId: next.id, order: next.order });
                    }}
                  />
                </section>
              ) : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
