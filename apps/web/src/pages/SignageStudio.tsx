import { useEffect, useMemo, useRef, useState } from 'react';
import { Film, Plus, RefreshCw, Search, Trash2, Video } from 'lucide-react';
import type {
  Media,
  SignageElement,
  SignageElementType,
  SignageLayout,
  SignagePlaylist,
  SignagePlaylistItem,
  SignageSign,
  SignageWidgetData,
} from '@anthem/shared';
import {
  SIGNAGE_ELEMENT_LABELS,
  SIGNAGE_ELEMENT_TYPES,
  WEATHER_FIELDS,
  createSignageElement,
  informationFrame,
  signageId,
  starterLayout,
  findBuiltInBackground,
} from '@anthem/shared';
import { api, formatDuration, mediaFileUrl, mediaThumbUrl } from '../api';
import { PageHeader } from '../components/Shell';
import { Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { SignFrame, SignRenderer } from '../signage/SignRenderer';
import { SignageManager } from './SignageManager';
import '../signage/signage.css';

type Tab = 'layouts' | 'playlists' | 'signs' | 'screens';

interface ScreenSummary {
  id: string;
  name: string;
  signId: string;
  online: boolean;
  lastSeenAt: string | null;
}

type LayoutDraft = Omit<SignageLayout, 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string };
type PlaylistDraft = Omit<SignagePlaylist, 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string };
type SignDraft = Omit<SignageSign, 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string };

const STEPS: Array<[Tab, string, string, string]> = [
  ['layouts', '1', 'Layouts', 'Build the persistent frame'],
  ['playlists', '2', 'Playlists', 'Choose looping content'],
  ['signs', '3', 'Signs & screens', 'Combine and assign'],
  ['screens', '4', 'Screens', 'Pair TVs and browsers'],
];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function durationLabel(seconds: number) {
  const value = Math.max(0, Math.round(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const rest = value % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}` : `${minutes}:${String(rest).padStart(2, '0')}`;
}

export function SignageStudio() {
  const { user } = useAuth();
  const { notify } = useToast();
  const canEdit = user?.role !== 'viewer';
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem('anthem.signage.tab') as Tab | null;
      return saved && STEPS.some(([value]) => value === saved) ? saved : 'layouts';
    } catch {
      return 'layouts';
    }
  });
  const [loading, setLoading] = useState(true);
  const [layouts, setLayouts] = useState<SignageLayout[]>([]);
  const [playlists, setPlaylists] = useState<SignagePlaylist[]>([]);
  const [signs, setSigns] = useState<SignageSign[]>([]);
  const [screens, setScreens] = useState<ScreenSummary[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [layoutDraft, setLayoutDraft] = useState<LayoutDraft | null>(null);
  const [playlistDraft, setPlaylistDraft] = useState<PlaylistDraft | null>(null);
  const [signDraft, setSignDraft] = useState<SignDraft | null>(null);
  const [selectedElementId, setSelectedElementId] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [widgets, setWidgets] = useState<Record<string, SignageWidgetData>>({});

  const chooseTab = (value: Tab) => {
    setTab(value);
    try {
      localStorage.setItem('anthem.signage.tab', value);
    } catch {
      // Not remembered.
    }
  };

  const load = async (prefer?: { layoutId?: string; playlistId?: string; signId?: string }) => {
    try {
      const [studio, mediaData, screenData] = await Promise.all([
        api<{ layouts: SignageLayout[]; playlists: SignagePlaylist[]; signs: SignageSign[] }>('/api/signage/studio'),
        api<{ media: Media[] }>('/api/media'),
        api<{ screens: ScreenSummary[] }>('/api/signage'),
      ]);
      setLayouts(studio.layouts);
      setPlaylists(studio.playlists);
      setSigns(studio.signs);
      setMedia(mediaData.media);
      setScreens(screenData.screens);
      const pickLayout = studio.layouts.find((item) => item.id === prefer?.layoutId) ?? null;
      const pickPlaylist = studio.playlists.find((item) => item.id === prefer?.playlistId) ?? null;
      const pickSign = studio.signs.find((item) => item.id === prefer?.signId) ?? null;
      setLayoutDraft((current) => (prefer?.layoutId ? pickLayout && clone(pickLayout) : current ?? (studio.layouts[0] ? clone(studio.layouts[0]) : null)));
      setPlaylistDraft((current) =>
        prefer?.playlistId ? pickPlaylist && clone(pickPlaylist) : current ?? (studio.playlists[0] ? clone(studio.playlists[0]) : null),
      );
      setSignDraft((current) => (prefer?.signId ? pickSign && clone(pickSign) : current ?? (studio.signs[0] ? clone(studio.signs[0]) : null)));
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load signage.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving with unsaved edits asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const confirmDiscard = () => !dirty || window.confirm('Discard your unsaved changes?');

  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);
  const readyMedia = useMemo(() => media.filter((item) => item.status === 'ready' && (item.kind === 'image' || item.kind === 'video')), [media]);
  const resolveMedia = (mediaId: string) => (mediaById.has(mediaId) || findBuiltInBackground(mediaId) ? mediaFileUrl(mediaId) : undefined);
  const mediaKind = (mediaId: string) => mediaById.get(mediaId)?.kind ?? findBuiltInBackground(mediaId)?.kind;

  // ---------- Live data preview for weather/calendar elements ----------
  const previewLayout: LayoutDraft | null =
    tab === 'signs' ? (layouts.find((item) => item.id === signDraft?.layoutId) ?? null) : layoutDraft;
  const widgetSignature = JSON.stringify(
    (previewLayout?.elements ?? [])
      .filter((element) => element.type === 'weather' || element.type === 'calendar')
      .map((element) => [element.id, element.type, element.weatherLocation, element.weatherLatitude, element.weatherLongitude, element.weatherUnits, element.sourceUrl]),
  );
  useEffect(() => {
    const elements = (previewLayout?.elements ?? []).filter(
      (element) => (element.type === 'weather' && (element.weatherLocation || element.weatherLatitude !== null)) || (element.type === 'calendar' && element.sourceUrl),
    );
    if (elements.length === 0) return;
    const timer = window.setTimeout(() => {
      for (const element of elements) {
        api<{ data: SignageWidgetData }>('/api/signage/elements/preview', { method: 'POST', body: element })
          .then((result) => setWidgets((current) => ({ ...current, [element.id]: result.data })))
          .catch((error) =>
            setWidgets((current) => ({
              ...current,
              [element.id]: { refreshedAt: new Date().toISOString(), error: error instanceof Error ? error.message : 'Live data is unavailable.' },
            })),
          );
      }
    }, 600);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetSignature]);

  // ---------- Layouts ----------
  const startLayout = (kind: 'information' | 'fullscreen' | 'welcome') => {
    if (!confirmDiscard()) return;
    const draft = { ...starterLayout(kind), id: '' };
    setLayoutDraft(draft);
    setSelectedElementId(draft.elements[0]?.id ?? '');
    setDirty(true);
    chooseTab('layouts');
  };

  const updateLayout = (patch: Partial<LayoutDraft>) => {
    setLayoutDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  };

  const updateElement = (id: string, patch: Partial<SignageElement>) => {
    setLayoutDraft((current) =>
      current ? { ...current, elements: current.elements.map((element) => (element.id === id ? { ...element, ...patch } : element)) } : current,
    );
    setDirty(true);
  };

  const applyFrame = (patch: Partial<NonNullable<LayoutDraft['frame']>>) => {
    if (!layoutDraft?.frame) return;
    const frame = { ...layoutDraft.frame, ...patch };
    updateLayout({ frame, elements: informationFrame(frame.bottomCount, frame.sideCount, frame.primary, frame.secondary, layoutDraft.elements) });
  };

  const addElement = () => {
    if (!layoutDraft) return;
    const element = { ...createSignageElement('text'), x: 30, y: 35, width: 40, height: 30 };
    updateLayout({ elements: [...layoutDraft.elements, element], templateKey: layoutDraft.frame ? layoutDraft.templateKey : 'custom' });
    setSelectedElementId(element.id);
  };

  const removeElement = (id: string) => {
    if (!layoutDraft) return;
    updateLayout({ elements: layoutDraft.elements.filter((element) => element.id !== id) });
    setSelectedElementId('');
  };

  const saveLayout = async () => {
    if (!layoutDraft) return;
    setBusy(true);
    try {
      const body = { ...layoutDraft };
      const data = layoutDraft.id
        ? await api<{ layout: SignageLayout }>(`/api/signage/layouts/${layoutDraft.id}`, { method: 'PUT', body })
        : await api<{ layout: SignageLayout }>('/api/signage/layouts', { method: 'POST', body });
      setDirty(false);
      await load({ layoutId: data.layout.id });
      notify('Layout saved. Assigned screens update automatically.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the layout.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteLayout = async () => {
    if (!layoutDraft?.id || !window.confirm(`Delete ${layoutDraft.name}?`)) return;
    try {
      await api(`/api/signage/layouts/${layoutDraft.id}`, { method: 'DELETE' });
      setLayoutDraft(null);
      setDirty(false);
      await load();
      notify('Layout deleted.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete the layout.', 'error');
    }
  };

  // ---------- Playlists ----------
  const startPlaylist = () => {
    if (!confirmDiscard()) return;
    setPlaylistDraft({ id: '', name: 'New looping playlist', items: [] });
    setSelectedItemId('');
    setDirty(true);
    chooseTab('playlists');
  };

  const setItems = (items: SignagePlaylistItem[]) => {
    setPlaylistDraft((current) => (current ? { ...current, items } : current));
    setDirty(true);
  };

  const addMedia = (item: Media, index?: number) => {
    if (!playlistDraft) return;
    const entry: SignagePlaylistItem = {
      id: signageId('item'),
      mediaId: item.id,
      title: item.originalName,
      durationSeconds: item.kind === 'video' ? Math.max(1, Math.round(item.duration || 30)) : 10,
      transition: 'fade',
      fit: 'cover',
      volume: 100,
      muted: true,
    };
    const next = [...playlistDraft.items];
    next.splice(index ?? next.length, 0, entry);
    setItems(next);
    setSelectedItemId(entry.id);
  };

  const savePlaylist = async () => {
    if (!playlistDraft) return;
    setBusy(true);
    try {
      const body = { name: playlistDraft.name, items: playlistDraft.items };
      const data = playlistDraft.id
        ? await api<{ playlist: SignagePlaylist }>(`/api/signage/playlists/${playlistDraft.id}`, { method: 'PUT', body })
        : await api<{ playlist: SignagePlaylist }>('/api/signage/playlists', { method: 'POST', body });
      setDirty(false);
      await load({ playlistId: data.playlist.id });
      notify('Playlist saved. It loops continuously.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the playlist.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deletePlaylist = async () => {
    if (!playlistDraft?.id || !window.confirm(`Delete ${playlistDraft.name}?`)) return;
    await api(`/api/signage/playlists/${playlistDraft.id}`, { method: 'DELETE' }).catch(() => undefined);
    setPlaylistDraft(null);
    setDirty(false);
    await load();
    notify('Playlist deleted.', 'success');
  };

  // ---------- Signs ----------
  const startSign = () => {
    if (!confirmDiscard()) return;
    setSignDraft({ id: '', name: 'New sign', layoutId: layouts[0]?.id ?? '', playlistAssignments: {}, screenIds: [] });
    setDirty(true);
    chooseTab('signs');
  };

  const updateSign = (patch: Partial<SignDraft>) => {
    setSignDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  };

  const saveSign = async () => {
    if (!signDraft) return;
    setBusy(true);
    try {
      const body = signDraft;
      const data = signDraft.id
        ? await api<{ sign: SignageSign }>(`/api/signage/signs/${signDraft.id}`, { method: 'PUT', body })
        : await api<{ sign: SignageSign }>('/api/signage/signs', { method: 'POST', body });
      setDirty(false);
      await load({ signId: data.sign.id });
      notify(
        signDraft.screenIds.length
          ? `Sign saved and sent to ${signDraft.screenIds.length} screen${signDraft.screenIds.length === 1 ? '' : 's'}.`
          : 'Sign saved. Assign a screen to show it.',
        'success',
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the sign.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteSign = async () => {
    if (!signDraft?.id || !window.confirm(`Delete ${signDraft.name}? Its screens go back to their slide rotation.`)) return;
    await api(`/api/signage/signs/${signDraft.id}`, { method: 'DELETE' }).catch(() => undefined);
    setSignDraft(null);
    setDirty(false);
    await load();
    notify('Sign deleted.', 'success');
  };

  // ---------- Which screens a save affects ----------
  const affectedScreens = useMemo(() => {
    const screenNames = (signIds: string[]) =>
      screens.filter((screen) => signIds.includes(screen.signId)).map((screen) => screen.name);
    if (tab === 'layouts' && layoutDraft?.id) return screenNames(signs.filter((sign) => sign.layoutId === layoutDraft.id).map((sign) => sign.id));
    if (tab === 'playlists' && playlistDraft?.id) {
      const usingSigns = signs.filter((sign) => {
        const layout = layouts.find((item) => item.id === sign.layoutId);
        return (layout?.elements ?? []).some(
          (element) => element.type === 'playlist' && (sign.playlistAssignments[element.id] || element.playlistId) === playlistDraft.id,
        );
      });
      return screenNames(usingSigns.map((sign) => sign.id));
    }
    if (tab === 'signs' && signDraft) return screens.filter((screen) => signDraft.screenIds.includes(screen.id)).map((screen) => screen.name);
    return [];
  }, [tab, layoutDraft?.id, playlistDraft?.id, signDraft, signs, layouts, screens]);

  if (loading) return <div className="page"><Spinner label="Loading signage…" /></div>;

  const signLayout = layouts.find((item) => item.id === signDraft?.layoutId) ?? null;
  const signPlaylists: Record<string, SignagePlaylist | undefined> = {};
  for (const element of signLayout?.elements ?? []) {
    if (element.type !== 'playlist') continue;
    const id = signDraft?.playlistAssignments[element.id] || element.playlistId;
    signPlaylists[element.id] = playlists.find((item) => item.id === id);
  }
  const layoutPlaylists: Record<string, SignagePlaylist | undefined> = {};
  for (const element of layoutDraft?.elements ?? []) {
    if (element.type === 'playlist') layoutPlaylists[element.id] = playlists.find((item) => item.id === element.playlistId);
  }
  const selectedElement = layoutDraft?.elements.find((element) => element.id === selectedElementId) ?? null;
  const selectedItem = playlistDraft?.items.find((item) => item.id === selectedItemId) ?? null;
  const save = tab === 'layouts' ? saveLayout : tab === 'playlists' ? savePlaylist : saveSign;
  const canSave = canEdit && !busy && ((tab === 'layouts' && layoutDraft) || (tab === 'playlists' && playlistDraft) || (tab === 'signs' && signDraft));

  return (
    <div className="page">
      <PageHeader
        eyebrow="Lobby"
        title="Signage"
        description="Build a layout, fill its playlists, then combine them into a sign and assign it to screens. Saving updates assigned screens right away."
      />
      <div className="studio">
        <nav className="studio-steps" aria-label="Signage setup">
          {STEPS.map(([value, number, label, detail]) => (
            <button
              type="button"
              key={value}
              className={tab === value ? 'active' : ''}
              onClick={() => {
                if (value !== tab && !confirmDiscard()) return;
                if (value !== tab) setDirty(false);
                chooseTab(value);
              }}
            >
              <b>{number}</b>
              <span>
                <strong>{label}</strong>
                <small>{detail}</small>
              </span>
            </button>
          ))}
        </nav>

        {tab === 'screens' ? (
          <SignageManager embedded signs={signs} onChanged={() => void load()} />
        ) : (
          <>
            <div className="studio-workspace">
              <aside className="studio-rail">
                {tab === 'layouts' ? (
                  <>
                    <div className="studio-rail-head">
                      <h2>My layouts</h2>
                    </div>
                    {canEdit ? (
                      <div className="studio-presets">
                        <button type="button" onClick={() => startLayout('information')}>▦ New information frame</button>
                        <button type="button" onClick={() => startLayout('fullscreen')}>▭ New full screen</button>
                        <button type="button" onClick={() => startLayout('welcome')}>◫ New welcome</button>
                      </div>
                    ) : null}
                    {layouts.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={`studio-resource ${layoutDraft?.id === item.id ? 'active' : ''}`}
                        onClick={() => {
                          if (!confirmDiscard()) return;
                          setLayoutDraft(clone(item));
                          setSelectedElementId(item.elements[0]?.id ?? '');
                          setDirty(false);
                        }}
                      >
                        <span>
                          <strong>{item.name}</strong>
                          <small>{item.elements.length} elements</small>
                        </span>
                      </button>
                    ))}
                    {layouts.length === 0 ? <p className="studio-empty">Start with one of the layouts above.</p> : null}
                  </>
                ) : null}
                {tab === 'playlists' ? (
                  <>
                    <div className="studio-rail-head">
                      <h2>My playlists</h2>
                      {canEdit ? (
                        <button type="button" className="button small ghost" onClick={startPlaylist}>
                          <Plus size={13} /> New
                        </button>
                      ) : null}
                    </div>
                    {playlists.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={`studio-resource ${playlistDraft?.id === item.id ? 'active' : ''}`}
                        onClick={() => {
                          if (!confirmDiscard()) return;
                          setPlaylistDraft(clone(item));
                          setSelectedItemId(item.items[0]?.id ?? '');
                          setDirty(false);
                        }}
                      >
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {item.items.length} item{item.items.length === 1 ? '' : 's'} · {durationLabel(item.items.reduce((sum, entry) => sum + entry.durationSeconds, 0))} loop
                          </small>
                        </span>
                      </button>
                    ))}
                    {playlists.length === 0 ? <p className="studio-empty">Create your first playlist.</p> : null}
                  </>
                ) : null}
                {tab === 'signs' ? (
                  <>
                    <div className="studio-rail-head">
                      <h2>My signs</h2>
                      {canEdit ? (
                        <button type="button" className="button small ghost" onClick={startSign} disabled={layouts.length === 0}>
                          <Plus size={13} /> New
                        </button>
                      ) : null}
                    </div>
                    {signs.map((item) => {
                      const names = screens.filter((screen) => screen.signId === item.id).map((screen) => screen.name);
                      return (
                        <button
                          type="button"
                          key={item.id}
                          className={`studio-resource ${signDraft?.id === item.id ? 'active' : ''}`}
                          onClick={() => {
                            if (!confirmDiscard()) return;
                            setSignDraft(clone(item));
                            setDirty(false);
                          }}
                        >
                          <span>
                            <strong>{item.name}</strong>
                            <small>{names.length ? names.join(', ') : 'No screens assigned'}</small>
                          </span>
                        </button>
                      );
                    })}
                    {signs.length === 0 ? (
                      <p className="studio-empty">{layouts.length ? 'Combine a layout and playlists into a sign.' : 'Create a layout first.'}</p>
                    ) : null}
                  </>
                ) : null}
              </aside>

              <main className="studio-stage">
                <div className="studio-stage-head">
                  <div>
                    <small>LIVE PREVIEW · 16:9</small>
                    <h1>
                      {tab === 'layouts'
                        ? layoutDraft?.name || 'Choose a layout'
                        : tab === 'playlists'
                          ? playlistDraft?.name || 'Choose a playlist'
                          : signDraft?.name || 'Create a sign'}
                    </h1>
                  </div>
                  <span className="studio-loops">↻ Loops continuously</span>
                </div>

                {tab === 'playlists' ? (
                  <PlaylistStage
                    playlist={playlistDraft}
                    mediaById={mediaById}
                    selectedItemId={selectedItemId}
                    onSelect={setSelectedItemId}
                    onChange={setItems}
                    onDropMedia={(mediaId, index) => {
                      const item = mediaById.get(mediaId);
                      if (item) addMedia(item, index);
                    }}
                    readyMedia={readyMedia}
                    onAddMedia={(item) => addMedia(item)}
                    canEdit={canEdit}
                  />
                ) : (
                  <div className="studio-preview">
                    {(tab === 'layouts' ? layoutDraft : signLayout) ? (
                      <SignFrame>
                        <SignRenderer
                          layout={(tab === 'layouts' ? layoutDraft : signLayout) as SignageLayout}
                          playlists={tab === 'layouts' ? layoutPlaylists : signPlaylists}
                          widgets={widgets}
                          resolveMedia={resolveMedia}
                          mediaKind={mediaKind}
                          editor={tab === 'layouts' ? { selectedId: selectedElementId, onSelect: setSelectedElementId } : {}}
                        />
                      </SignFrame>
                    ) : (
                      <div className="studio-preview-empty">
                        <div>
                          <h2>Nothing selected</h2>
                          <p>{tab === 'signs' ? 'Create a sign, then choose its layout.' : 'Choose an item from the left to begin.'}</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {tab === 'signs' && signDraft ? (
                  <div className="studio-summary" aria-label="Plays where">
                    <div>
                      <strong>{signLayout?.name ?? 'No layout'}</strong>
                      <span>Persistent layout</span>
                    </div>
                    <b>+</b>
                    <div>
                      <strong>{Object.values(signPlaylists).filter(Boolean).length} playlists</strong>
                      <span>Looping content</span>
                    </div>
                    <b>→</b>
                    <div>
                      <strong>{signDraft.screenIds.length} screens</strong>
                      <span>
                        {screens.filter((screen) => signDraft.screenIds.includes(screen.id)).map((screen) => screen.name).join(', ') || 'No screens assigned'}
                      </span>
                    </div>
                  </div>
                ) : null}
              </main>

              <aside className="studio-inspector">
                {tab === 'layouts' && layoutDraft ? (
                  <LayoutInspector
                    layout={layoutDraft}
                    selected={selectedElement}
                    playlists={playlists}
                    readyMedia={readyMedia}
                    widgets={widgets}
                    canEdit={canEdit}
                    onLayout={updateLayout}
                    onFrame={applyFrame}
                    onSelect={setSelectedElementId}
                    onElement={updateElement}
                    onAddElement={addElement}
                    onRemoveElement={removeElement}
                    onDelete={() => void deleteLayout()}
                  />
                ) : null}
                {tab === 'playlists' && playlistDraft ? (
                  <PlaylistInspector
                    playlist={playlistDraft}
                    item={selectedItem}
                    mediaById={mediaById}
                    canEdit={canEdit}
                    onName={(name) => {
                      setPlaylistDraft((current) => (current ? { ...current, name } : current));
                      setDirty(true);
                    }}
                    onItem={(patch) => selectedItem && setItems(playlistDraft.items.map((entry) => (entry.id === selectedItem.id ? { ...entry, ...patch } : entry)))}
                    onMove={(delta) => {
                      if (!selectedItem) return;
                      const items = [...playlistDraft.items];
                      const from = items.findIndex((entry) => entry.id === selectedItem.id);
                      const to = Math.max(0, Math.min(items.length - 1, from + delta));
                      items.splice(to, 0, ...items.splice(from, 1));
                      setItems(items);
                    }}
                    onRemove={() => {
                      if (!selectedItem) return;
                      setItems(playlistDraft.items.filter((entry) => entry.id !== selectedItem.id));
                      setSelectedItemId('');
                    }}
                    onDelete={() => void deletePlaylist()}
                  />
                ) : null}
                {tab === 'signs' && signDraft ? (
                  <SignInspector
                    sign={signDraft}
                    layouts={layouts}
                    playlists={playlists}
                    screens={screens}
                    signs={signs}
                    canEdit={canEdit}
                    onChange={updateSign}
                    onDelete={() => void deleteSign()}
                  />
                ) : null}
                {(tab === 'layouts' && !layoutDraft) || (tab === 'playlists' && !playlistDraft) || (tab === 'signs' && !signDraft) ? (
                  <div className="studio-empty">
                    <h2>Select something to edit</h2>
                    <p>All options appear here in one focused panel.</p>
                  </div>
                ) : null}
              </aside>
            </div>

            <footer className="studio-savebar">
              <span className={dirty ? 'dirty' : ''}>{dirty ? '● Unsaved changes' : '✓ All changes saved'}</span>
              <div>
                <small>
                  {affectedScreens.length
                    ? `Updates ${affectedScreens.length} screen${affectedScreens.length === 1 ? '' : 's'}: ${affectedScreens.join(', ')}`
                    : tab === 'playlists'
                      ? 'The last item returns to the first automatically.'
                      : 'No assigned screens will change.'}
                </small>
                <button type="button" className="button primary" onClick={() => void save()} disabled={!canSave}>
                  {busy ? 'Saving…' : tab === 'signs' ? 'Save & update screens' : 'Save changes'}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Layout inspector

function LayoutInspector({
  layout,
  selected,
  playlists,
  readyMedia,
  widgets,
  canEdit,
  onLayout,
  onFrame,
  onSelect,
  onElement,
  onAddElement,
  onRemoveElement,
  onDelete,
}: {
  layout: LayoutDraft;
  selected: SignageElement | null;
  playlists: SignagePlaylist[];
  readyMedia: Media[];
  widgets: Record<string, SignageWidgetData>;
  canEdit: boolean;
  onLayout: (patch: Partial<LayoutDraft>) => void;
  onFrame: (patch: Partial<NonNullable<LayoutDraft['frame']>>) => void;
  onSelect: (id: string) => void;
  onElement: (id: string, patch: Partial<SignageElement>) => void;
  onAddElement: () => void;
  onRemoveElement: (id: string) => void;
  onDelete: () => void;
}) {
  const framed = Boolean(layout.frame);
  return (
    <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, display: 'contents' }}>
      <h2>Layout</h2>
      <label className="studio-field">
        Name
        <input value={layout.name} onChange={(event) => onLayout({ name: event.target.value })} />
      </label>
      <label className="studio-field">
        Background
        <ColorInput value={layout.backgroundColor} onChange={(value) => onLayout({ backgroundColor: value })} />
      </label>
      {layout.frame ? (
        <div className="studio-section">
          <h3>Information frame</h3>
          <div className="studio-row">
            <label className="studio-field">
              Bottom slots
              <select value={layout.frame.bottomCount} onChange={(event) => onFrame({ bottomCount: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="studio-field">
              Sidebar slots
              <select value={layout.frame.sideCount} onChange={(event) => onFrame({ sideCount: Number(event.target.value) })}>
                {[1, 2, 3].map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
          </div>
          <div className="studio-row">
            <label className="studio-field">
              Frame color
              <ColorInput value={layout.frame.primary} onChange={(value) => onFrame({ primary: value })} />
            </label>
            <label className="studio-field">
              Alternate color
              <ColorInput value={layout.frame.secondary} onChange={(value) => onFrame({ secondary: value })} />
            </label>
          </div>
        </div>
      ) : null}

      <div className="studio-section">
        <h3>Elements</h3>
        <div className="studio-element-list">
          {layout.elements.map((element) => (
            <button type="button" key={element.id} className={selected?.id === element.id ? 'active' : ''} onClick={() => onSelect(element.id)}>
              <span>{element.title || SIGNAGE_ELEMENT_LABELS[element.type]}</span>
              <small>{SIGNAGE_ELEMENT_LABELS[element.type]}</small>
            </button>
          ))}
        </div>
        {!framed ? (
          <button type="button" className="button small ghost" onClick={onAddElement}>
            <Plus size={13} /> Add element
          </button>
        ) : null}
      </div>

      {selected ? (
        <ElementInspector
          element={selected}
          framed={framed}
          playlists={playlists}
          readyMedia={readyMedia}
          widget={widgets[selected.id]}
          onChange={(patch) => onElement(selected.id, patch)}
          onRemove={() => onRemoveElement(selected.id)}
        />
      ) : (
        <p className="studio-empty">Click an element in the preview to edit it.</p>
      )}

      {layout.id ? (
        <div className="studio-section">
          <button type="button" className="button small danger" onClick={onDelete}>
            <Trash2 size={13} /> Delete layout
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}

function ColorInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <span className="studio-color">
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
      <input value={value} onChange={(event) => /^#[0-9a-f]{0,6}$/i.test(event.target.value) && onChange(event.target.value)} maxLength={7} />
    </span>
  );
}

function ElementInspector({
  element,
  framed,
  playlists,
  readyMedia,
  widget,
  onChange,
  onRemove,
}: {
  element: SignageElement;
  framed: boolean;
  playlists: SignagePlaylist[];
  readyMedia: Media[];
  widget?: SignageWidgetData;
  onChange: (patch: Partial<SignageElement>) => void;
  onRemove: () => void;
}) {
  const changeType = (type: SignageElementType) => {
    // Keep position and colors; reset the content to the new type's defaults.
    const fresh = createSignageElement(type, element.id);
    onChange({
      ...fresh,
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      backgroundColor: element.backgroundColor,
      textColor: element.textColor,
      accentColor: element.accentColor,
    });
  };
  const textual = element.type !== 'playlist' && element.type !== 'media' && element.type !== 'webpage' && element.type !== 'empty';
  return (
    <div className="studio-section">
      <h3>Selected element</h3>
      <label className="studio-field">
        Shows
        <select value={element.type} onChange={(event) => changeType(event.target.value as SignageElementType)}>
          {SIGNAGE_ELEMENT_TYPES.map((type) => <option key={type} value={type}>{SIGNAGE_ELEMENT_LABELS[type]}</option>)}
        </select>
      </label>

      {element.type === 'playlist' ? (
        <label className="studio-field">
          Default playlist
          <select value={element.playlistId} onChange={(event) => onChange({ playlistId: event.target.value })}>
            <option value="">None (choose per sign)</option>
            {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
          </select>
        </label>
      ) : null}

      {element.type !== 'empty' && element.type !== 'playlist' ? (
        <label className="studio-field">
          {element.type === 'text' ? 'Heading (optional)' : 'Title'}
          <input value={element.title} onChange={(event) => onChange({ title: event.target.value })} />
        </label>
      ) : null}

      {element.type === 'text' ? (
        <label className="studio-field">
          Message
          <textarea value={element.content} onChange={(event) => onChange({ content: event.target.value })} />
        </label>
      ) : null}

      {element.type === 'media' ? (
        <>
          <label className="studio-field">
            Image or logo
            <select value={element.mediaId} onChange={(event) => onChange({ mediaId: event.target.value })}>
              <option value="">Choose from the media library</option>
              {readyMedia.map((item) => <option key={item.id} value={item.id}>{item.originalName}</option>)}
            </select>
          </label>
          <label className="studio-field">
            Fit
            <select value={element.fit} onChange={(event) => onChange({ fit: event.target.value as SignageElement['fit'] })}>
              <option value="contain">Fit inside</option>
              <option value="cover">Fill and crop</option>
              <option value="fill">Stretch</option>
            </select>
          </label>
        </>
      ) : null}

      {element.type === 'qr' ? (
        <label className="studio-field">
          QR address or text
          <input value={element.qrValue} onChange={(event) => onChange({ qrValue: event.target.value })} placeholder="https://" />
        </label>
      ) : null}

      {element.type === 'wifi' ? (
        <>
          <div className="studio-row">
            <label className="studio-field">
              Network name
              <input value={element.wifiNetwork} onChange={(event) => onChange({ wifiNetwork: event.target.value })} />
            </label>
            <label className="studio-field">
              Security
              <select value={element.wifiSecurity} onChange={(event) => onChange({ wifiSecurity: event.target.value as SignageElement['wifiSecurity'] })}>
                <option value="WPA">WPA/WPA2</option>
                <option value="WEP">WEP</option>
                <option value="nopass">Open</option>
              </select>
            </label>
          </div>
          {element.wifiSecurity !== 'nopass' ? (
            <label className="studio-field">
              Password
              <input value={element.wifiPassword} onChange={(event) => onChange({ wifiPassword: event.target.value })} />
              <span className="studio-warning">Only the QR code carries the password. It is never shown as text on screen.</span>
            </label>
          ) : null}
        </>
      ) : null}

      {element.type === 'qr' || element.type === 'wifi' ? (
        <div className="studio-row">
          <label className="studio-field">
            Label
            <input value={element.qrLabel} onChange={(event) => onChange({ qrLabel: event.target.value })} />
          </label>
          <label className="studio-field">
            QR position
            <select value={element.qrPlacement} onChange={(event) => onChange({ qrPlacement: event.target.value as SignageElement['qrPlacement'] })}>
              <option value="left">Left</option>
              <option value="right">Right</option>
              <option value="center">Centered</option>
            </select>
          </label>
        </div>
      ) : null}

      {element.type === 'clock' ? (
        <div className="studio-row">
          <label className="studio-field">
            Show
            <select value={element.clockDisplay} onChange={(event) => onChange({ clockDisplay: event.target.value as SignageElement['clockDisplay'] })}>
              <option value="both">Time and date</option>
              <option value="time">Time only</option>
              <option value="date">Date only</option>
            </select>
          </label>
          <label className="studio-field">
            Format
            <select value={element.clockFormat} onChange={(event) => onChange({ clockFormat: event.target.value as SignageElement['clockFormat'] })}>
              <option value="12h">12-hour</option>
              <option value="24h">24-hour</option>
            </select>
          </label>
        </div>
      ) : null}

      {element.type === 'weather' ? (
        <>
          <label className="studio-field">
            Location
            <input
              value={element.weatherLocation}
              onChange={(event) => onChange({ weatherLocation: event.target.value })}
              placeholder="City or postal code"
            />
          </label>
          <div className="studio-row">
            <label className="studio-field">
              Latitude (optional)
              <input
                type="number"
                step="0.0001"
                value={element.weatherLatitude ?? ''}
                onChange={(event) => onChange({ weatherLatitude: event.target.value === '' ? null : Number(event.target.value) })}
              />
            </label>
            <label className="studio-field">
              Longitude (optional)
              <input
                type="number"
                step="0.0001"
                value={element.weatherLongitude ?? ''}
                onChange={(event) => onChange({ weatherLongitude: event.target.value === '' ? null : Number(event.target.value) })}
              />
            </label>
          </div>
          <label className="studio-field">
            Units
            <select value={element.weatherUnits} onChange={(event) => onChange({ weatherUnits: event.target.value as SignageElement['weatherUnits'] })}>
              <option value="fahrenheit">Fahrenheit</option>
              <option value="celsius">Celsius</option>
            </select>
          </label>
          <div className="studio-checks">
            {WEATHER_FIELDS.map((field) => (
              <label key={field}>
                <input
                  type="checkbox"
                  checked={element.weatherFields.includes(field)}
                  onChange={(event) =>
                    onChange({
                      weatherFields: event.target.checked
                        ? [...element.weatherFields, field]
                        : element.weatherFields.filter((value) => value !== field),
                    })
                  }
                />
                {field}
              </label>
            ))}
          </div>
          <span className="studio-empty">Forecasts come from Open-Meteo (no account needed). The server fetches them, and screens keep the last result if the internet drops.</span>
        </>
      ) : null}

      {element.type === 'calendar' ? (
        <>
          <label className="studio-field">
            Calendar address (iCal)
            <input value={element.sourceUrl} onChange={(event) => onChange({ sourceUrl: event.target.value })} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
          </label>
          <label className="studio-field">
            Events to show
            <input type="number" min={1} max={12} value={element.calendarMaxItems} onChange={(event) => onChange({ calendarMaxItems: Number(event.target.value) || 4 })} />
          </label>
        </>
      ) : null}

      {element.type === 'webpage' ? (
        <label className="studio-field">
          Web address
          <input value={element.sourceUrl} onChange={(event) => onChange({ sourceUrl: event.target.value })} placeholder="https://" />
          <span className="studio-empty">Some sites refuse to be shown inside other pages.</span>
        </label>
      ) : null}

      {widget?.error ? <span className="studio-warning">{widget.error}</span> : null}

      {element.type === 'weather' || element.type === 'calendar' ? (
        <label className="studio-field">
          Refresh every (minutes)
          <input type="number" min={5} max={1440} value={element.refreshMinutes} onChange={(event) => onChange({ refreshMinutes: Number(event.target.value) || 15 })} />
        </label>
      ) : null}

      <div className="studio-section">
        <h3>Look</h3>
        <div className="studio-row">
          <label className="studio-field">
            Background
            <ColorInput value={element.backgroundColor} onChange={(value) => onChange({ backgroundColor: value })} />
          </label>
          <label className="studio-field">
            Text
            <ColorInput value={element.textColor} onChange={(value) => onChange({ textColor: value })} />
          </label>
        </div>
        {textual ? (
          <>
            <label className="studio-field">
              Accent
              <ColorInput value={element.accentColor} onChange={(value) => onChange({ accentColor: value })} />
            </label>
            <label className="studio-field">
              Text size ({element.fontScale}% of the slot height)
              <input type="range" min={3} max={40} value={element.fontScale} onChange={(event) => onChange({ fontScale: Number(event.target.value) })} />
            </label>
            <div className="studio-row three">
              <label className="studio-field">
                Weight
                <select value={element.fontWeight} onChange={(event) => onChange({ fontWeight: Number(event.target.value) })}>
                  <option value={400}>Regular</option>
                  <option value={650}>Semibold</option>
                  <option value={800}>Bold</option>
                </select>
              </label>
              <label className="studio-field">
                Align
                <select value={element.textAlign} onChange={(event) => onChange({ textAlign: event.target.value as SignageElement['textAlign'] })}>
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
              <label className="studio-field">
                Vertical
                <select value={element.verticalAlign} onChange={(event) => onChange({ verticalAlign: event.target.value as SignageElement['verticalAlign'] })}>
                  <option value="top">Top</option>
                  <option value="middle">Middle</option>
                  <option value="bottom">Bottom</option>
                </select>
              </label>
            </div>
            <label className="studio-field">
              Padding
              <input type="range" min={0} max={20} value={element.padding} onChange={(event) => onChange({ padding: Number(event.target.value) })} />
            </label>
          </>
        ) : null}
      </div>

      {!framed ? (
        <div className="studio-section">
          <h3>Position (% of screen)</h3>
          <div className="studio-row">
            {(['x', 'y', 'width', 'height'] as const).map((key) => (
              <label className="studio-field" key={key}>
                {key === 'x' ? 'Left' : key === 'y' ? 'Top' : key === 'width' ? 'Width' : 'Height'}
                <input type="number" min={key === 'width' || key === 'height' ? 2 : 0} max={100} value={Math.round(element[key])} onChange={(event) => onChange({ [key]: Number(event.target.value) || 0 })} />
              </label>
            ))}
          </div>
          <button type="button" className="button small danger" onClick={onRemove}>
            <Trash2 size={13} /> Remove element
          </button>
        </div>
      ) : (
        <span className="studio-empty">Frame slots keep their size. Change what each one shows above.</span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Playlists

function PlaylistStage({
  playlist,
  mediaById,
  selectedItemId,
  onSelect,
  onChange,
  onDropMedia,
  readyMedia,
  onAddMedia,
  canEdit,
}: {
  playlist: PlaylistDraft | null;
  mediaById: Map<string, Media>;
  selectedItemId: string;
  onSelect: (id: string) => void;
  onChange: (items: SignagePlaylistItem[]) => void;
  onDropMedia: (mediaId: string, index: number) => void;
  readyMedia: Media[];
  onAddMedia: (item: Media) => void;
  canEdit: boolean;
}) {
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'image' | 'video'>('all');
  const dragged = useRef<{ type: 'item' | 'media'; id: string } | null>(null);

  if (!playlist) {
    return (
      <div className="studio-preview">
        <div className="studio-preview-empty">Choose a playlist or create a new one.</div>
      </div>
    );
  }

  const indexFor = (event: React.DragEvent, index: number) => {
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return event.clientX < bounds.left + bounds.width / 2 ? index : index + 1;
  };

  const drop = (index: number) => {
    const source = dragged.current;
    dragged.current = null;
    setDropIndex(null);
    if (!source || !canEdit) return;
    if (source.type === 'media') {
      onDropMedia(source.id, index);
      return;
    }
    const items = [...playlist.items];
    const from = items.findIndex((item) => item.id === source.id);
    if (from === -1) return;
    const [moved] = items.splice(from, 1);
    items.splice(from < index ? index - 1 : index, 0, moved!);
    onChange(items);
  };

  const filtered = readyMedia.filter(
    (item) => (kind === 'all' || item.kind === kind) && item.originalName.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const total = playlist.items.reduce((sum, item) => sum + item.durationSeconds, 0);

  return (
    <>
      <div
        className="studio-timeline"
        onDragOver={(event) => {
          event.preventDefault();
          if (event.target === event.currentTarget) setDropIndex(playlist.items.length);
        }}
        onDrop={(event) => {
          event.preventDefault();
          drop(dropIndex ?? playlist.items.length);
        }}
      >
        {playlist.items.length === 0 ? (
          <div className="studio-timeline-empty">Click or drag media from the library below to add it.<br />The last item returns to the first.</div>
        ) : null}
        {playlist.items.map((item, index) => {
          const asset = mediaById.get(item.mediaId);
          return (
            <button
              type="button"
              key={item.id}
              draggable={canEdit}
              className={`studio-timeline-card ${selectedItemId === item.id ? 'active' : ''} ${dropIndex === index ? 'drop-before' : ''}`}
              onClick={() => onSelect(item.id)}
              onDragStart={() => {
                dragged.current = { type: 'item', id: item.id };
              }}
              onDragOver={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setDropIndex(indexFor(event, index));
              }}
              onDrop={(event) => {
                event.preventDefault();
                event.stopPropagation();
                drop(indexFor(event, index));
              }}
            >
              <span className="order">{index + 1}</span>
              <div className="thumb">
                {asset && (asset.kind === 'image' || asset.thumbFilename) ? <img src={mediaThumbUrl(asset.id)} alt="" /> : <Video size={22} />}
              </div>
              <div className="meta">
                <strong>{item.title || asset?.originalName || 'Missing media'}</strong>
                <span>{durationLabel(item.durationSeconds)} · {item.transition}</span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="muted" style={{ fontSize: 11 }}>
        {playlist.items.length} item{playlist.items.length === 1 ? '' : 's'} · {durationLabel(total)} per loop
      </div>
      {canEdit ? (
        <div className="studio-tray">
          <div className="studio-tray-head">
            <h3>Media library</h3>
            <div className="segmented compact">
              {(['all', 'image', 'video'] as const).map((value) => (
                <button type="button" key={value} className={kind === value ? 'active' : ''} onClick={() => setKind(value)}>
                  {value === 'all' ? 'All' : value === 'image' ? 'Images' : 'Videos'}
                </button>
              ))}
            </div>
            <div className="search-box" style={{ minWidth: 180 }}>
              <Search size={14} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name" />
            </div>
          </div>
          {filtered.length === 0 ? (
            <p className="studio-empty">No ready images or videos{search ? ' match that name' : ' yet. Upload some in Media'}.</p>
          ) : (
            <div className="studio-tray-grid">
              {filtered.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  draggable
                  onDragStart={() => {
                    dragged.current = { type: 'media', id: item.id };
                  }}
                  onClick={() => onAddMedia(item)}
                  title={`Add ${item.originalName}`}
                >
                  <div className="thumb">
                    {item.kind === 'image' || item.thumbFilename ? <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" /> : <Film size={20} />}
                  </div>
                  <span>
                    {item.originalName}
                    {item.kind === 'video' && item.duration ? ` · ${formatDuration(item.duration)}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}

function PlaylistInspector({
  playlist,
  item,
  mediaById,
  canEdit,
  onName,
  onItem,
  onMove,
  onRemove,
  onDelete,
}: {
  playlist: PlaylistDraft;
  item: SignagePlaylistItem | null;
  mediaById: Map<string, Media>;
  canEdit: boolean;
  onName: (name: string) => void;
  onItem: (patch: Partial<SignagePlaylistItem>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
  onDelete: () => void;
}) {
  const asset = item ? mediaById.get(item.mediaId) : undefined;
  return (
    <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, display: 'contents' }}>
      <h2>Playlist</h2>
      <label className="studio-field">
        Name
        <input value={playlist.name} onChange={(event) => onName(event.target.value)} />
      </label>
      {item ? (
        <div className="studio-section">
          <h3>Selected item</h3>
          <strong style={{ fontSize: 12 }}>{asset?.originalName ?? 'Missing media'}</strong>
          <div className="studio-row">
            <label className="studio-field">
              Seconds on screen
              <input type="number" min={1} max={86400} value={item.durationSeconds} onChange={(event) => onItem({ durationSeconds: Math.max(1, Number(event.target.value) || 1) })} />
            </label>
            <label className="studio-field">
              Transition
              <select value={item.transition} onChange={(event) => onItem({ transition: event.target.value as SignagePlaylistItem['transition'] })}>
                <option value="fade">Fade</option>
                <option value="slide">Slide</option>
                <option value="cut">Cut</option>
              </select>
            </label>
          </div>
          {asset?.kind === 'video' && asset.duration ? (
            <button type="button" className="button small ghost" onClick={() => onItem({ durationSeconds: Math.max(1, Math.round(asset.duration)) })}>
              <RefreshCw size={12} /> Use full video length ({formatDuration(asset.duration)})
            </button>
          ) : null}
          <label className="studio-field">
            Picture fit
            <select value={item.fit} onChange={(event) => onItem({ fit: event.target.value as SignagePlaylistItem['fit'] })}>
              <option value="cover">Fill and crop</option>
              <option value="contain">Fit inside</option>
              <option value="fill">Stretch</option>
            </select>
          </label>
          {asset?.kind === 'video' ? (
            <>
              <label className="studio-checks">
                <span><input type="checkbox" checked={!item.muted} onChange={(event) => onItem({ muted: !event.target.checked })} /> Play sound</span>
              </label>
              {!item.muted ? (
                <label className="studio-field">
                  Volume ({item.volume}%)
                  <input type="range" min={0} max={100} value={item.volume} onChange={(event) => onItem({ volume: Number(event.target.value) })} />
                </label>
              ) : null}
            </>
          ) : null}
          <div className="button-row">
            <button type="button" className="button small ghost" onClick={() => onMove(-1)}>← Earlier</button>
            <button type="button" className="button small ghost" onClick={() => onMove(1)}>Later →</button>
            <button type="button" className="button small danger" onClick={onRemove}><Trash2 size={12} /> Remove</button>
          </div>
        </div>
      ) : (
        <p className="studio-empty">Select an item in the timeline to set its duration, transition, and fit.</p>
      )}
      {playlist.id ? (
        <div className="studio-section">
          <button type="button" className="button small danger" onClick={onDelete}>
            <Trash2 size={13} /> Delete playlist
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------------
// Signs

function SignInspector({
  sign,
  layouts,
  playlists,
  screens,
  signs,
  canEdit,
  onChange,
  onDelete,
}: {
  sign: SignDraft;
  layouts: SignageLayout[];
  playlists: SignagePlaylist[];
  screens: ScreenSummary[];
  signs: SignageSign[];
  canEdit: boolean;
  onChange: (patch: Partial<SignDraft>) => void;
  onDelete: () => void;
}) {
  const layout = layouts.find((item) => item.id === sign.layoutId);
  const playlistElements = (layout?.elements ?? []).filter((element) => element.type === 'playlist');
  return (
    <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0, display: 'contents' }}>
      <h2>Sign</h2>
      <label className="studio-field">
        Name
        <input value={sign.name} onChange={(event) => onChange({ name: event.target.value })} />
      </label>
      <label className="studio-field">
        Layout
        <select value={sign.layoutId} onChange={(event) => onChange({ layoutId: event.target.value, playlistAssignments: {} })}>
          <option value="">Choose a layout</option>
          {layouts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {playlistElements.length > 0 ? (
        <div className="studio-section">
          <h3>Playlists</h3>
          {playlistElements.map((element, index) => {
            const fallback = playlists.find((playlist) => playlist.id === element.playlistId);
            return (
              <label className="studio-field" key={element.id}>
                {playlistElements.length > 1 ? `Playlist area ${index + 1}` : 'Playlist area'}
                <select
                  value={sign.playlistAssignments[element.id] ?? ''}
                  onChange={(event) => onChange({ playlistAssignments: { ...sign.playlistAssignments, [element.id]: event.target.value } })}
                >
                  <option value="">{fallback ? `Layout default (${fallback.name})` : 'None'}</option>
                  {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
                </select>
              </label>
            );
          })}
        </div>
      ) : null}
      <div className="studio-section">
        <h3>Screens</h3>
        {screens.length === 0 ? (
          <p className="studio-empty">No screens yet. Add one in step 4, Screens.</p>
        ) : (
          <div className="studio-screens">
            {screens.map((screen) => {
              const other = screen.signId && screen.signId !== sign.id ? signs.find((item) => item.id === screen.signId) : undefined;
              return (
                <label key={screen.id}>
                  <input
                    type="checkbox"
                    checked={sign.screenIds.includes(screen.id)}
                    onChange={(event) =>
                      onChange({
                        screenIds: event.target.checked ? [...sign.screenIds, screen.id] : sign.screenIds.filter((id) => id !== screen.id),
                      })
                    }
                  />
                  <span className={`dot ${screen.online ? 'online' : ''}`} style={{ width: 8, height: 8, borderRadius: '50%', background: screen.online ? 'var(--success)' : 'var(--muted-2)' }} />
                  {screen.name}
                  <small>{other ? `replaces ${other.name}` : screen.online ? 'online' : 'offline'}</small>
                </label>
              );
            })}
          </div>
        )}
        <span className="studio-empty">A screen shows one sign. Assigning this sign replaces the screen's previous one.</span>
      </div>
      {sign.id ? (
        <div className="studio-section">
          <button type="button" className="button small danger" onClick={onDelete}>
            <Trash2 size={13} /> Delete sign
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}
