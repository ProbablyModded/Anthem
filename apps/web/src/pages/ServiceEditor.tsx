import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Film,
  FileText,
  History,
  Image as ImageIcon,
  MessageSquare,
  Music2,
  Plus,
  Printer,
  Link2,
  Redo2,
  RefreshCw,
  Save,
  Send,
  Share2,
  SlidersHorizontal,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  Comment,
  Media,
  Service,
  ServiceApproval,
  ServiceItem,
  Slide,
  SlideElement,
  Snapshot,
  Song,
  SongArrangement,
  SongGroup,
} from '@anthem/shared';
import {
  createImageElement,
  createShapeElement,
  createSlide,
  createTextElement,
  getTheme,
  newId,
  reflowScriptureSlides,
  resolveSlideBackgrounds,
  arrangeSongSlides,
  currentGroupOrder,
  slideGroups,
  songItemFromText,
  songItemToText,
  applySlideStyle,
  findSlideStyle,
  itemBackground,
  scriptureTextElement,
  slideText,
} from '@anthem/shared';
import { api, ApiError, formatDate, formatDateTime, mediaFileUrl, mediaThumbUrl } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, Spinner, useToast } from '../components/ui';
import { SlideCanvas } from '../editor/SlideCanvas';
import { Inspector } from '../editor/Inspector';
import { Filmstrip } from '../editor/Filmstrip';
import { AddItemDialog } from '../editor/AddItemDialog';
import { MediaPicker } from '../editor/MediaPicker';
import { ArrangementEditor } from '../editor/ArrangementEditor';
import { useSlideStyles } from '../slideStyles';
import { CommentsPanel } from '../editor/CommentsPanel';
import { useCustomFonts } from '../fonts';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict' | 'offline';
type PickerTarget = 'background' | 'item-background' | 'image' | 'new-image';

interface ServiceResponse {
  service: Service;
  items: ServiceItem[];
  comments: Comment[];
  approvals: ServiceApproval[];
}

interface ServiceVersion {
  id: string;
  version: number;
  createdBy: string;
  createdAt: string;
  itemCount: number;
  slideCount: number;
}

const READY_CHECKS = [
  { id: 'songs', label: 'Songs, keys, and arrangements reviewed' },
  { id: 'slides', label: 'Slides and lyrics checked for typos' },
  { id: 'media', label: 'Images and videos tested' },
  { id: 'team', label: 'Team comments resolved' },
  { id: 'booth', label: 'Booth computer has the latest published service' },
];

interface OfflineServiceCache extends ServiceResponse {
  songs: Song[];
  media: Media[];
  savedAt: string;
}

function offlineCacheKey(serviceId: string): string {
  return `anthem.offline.service.${serviceId}`;
}

function pendingKey(serviceId: string, itemId: string): string {
  return `anthem.offline.pending.${serviceId}.${itemId}`;
}

function readOfflineCache(serviceId: string): OfflineServiceCache | null {
  try {
    const raw = localStorage.getItem(offlineCacheKey(serviceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineServiceCache;
    return parsed?.service?.id === serviceId && Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

function writeOfflineCache(serviceId: string, value: Omit<OfflineServiceCache, 'savedAt'>): void {
  try {
    localStorage.setItem(offlineCacheKey(serviceId), JSON.stringify({ ...value, savedAt: new Date().toISOString() }));
  } catch {
    // Local storage can be full or disabled; online saving still works.
  }
}

function readPendingDrafts(serviceId: string): ServiceItem[] {
  const items: ServiceItem[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(`anthem.offline.pending.${serviceId}.`)) continue;
      const parsed = JSON.parse(localStorage.getItem(key) ?? 'null') as { item?: ServiceItem } | null;
      if (parsed?.item?.id) items.push(parsed.item);
    }
  } catch {
    return [];
  }
  return items;
}

function savePendingDraft(serviceId: string, item: ServiceItem): void {
  try {
    localStorage.setItem(
      pendingKey(serviceId, item.id),
      JSON.stringify({ item, savedAt: new Date().toISOString() }),
    );
  } catch {
    // Keep editing in memory even if the browser refuses the local draft.
  }
}

function removePendingDraft(serviceId: string, itemId: string): void {
  try {
    localStorage.removeItem(pendingKey(serviceId, itemId));
  } catch {
    // Ignore.
  }
}

export function ServiceEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { notify } = useToast();
  const canEdit = user?.role !== 'viewer';

  const [service, setService] = useState<Service | null>(null);
  const serviceId = service?.id ?? id ?? '';
  const [items, setItems] = useState<ServiceItem[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [approvals, setApprovals] = useState<ServiceApproval[]>([]);
  const [songs, setSongs] = useState<Song[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const customFonts = useCustomFonts();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedSlideId, setSelectedSlideId] = useState<string | null>(null);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [multiSelection, setMultiSelection] = useState<string[]>([]);
  const [showGrid, setShowGrid] = useState(() => localStorage.getItem('anthem.editor.grid') === '1');
  const [snapToGrid, setSnapToGrid] = useState(() => localStorage.getItem('anthem.editor.snap') === '1');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [offlineMode, setOfflineMode] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { styles: slideStyles } = useSlideStyles();
  const [styleChoice, setStyleChoice] = useState('midnight');
  const [styleScope, setStyleScope] = useState<'slide' | 'item' | 'service'>('item');
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<ServiceVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSnapshot, setCompareSnapshot] = useState<Snapshot | null>(null);
  const [comparingVersion, setComparingVersion] = useState<number | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [importingPdf, setImportingPdf] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [collaborators, setCollaborators] = useState<Array<{ id: string; name: string }>>([]);
  const [mobilePanel, setMobilePanel] = useState<'items' | 'canvas' | 'inspector'>('canvas');
  const [leftTab, setLeftTab] = useState<'plan' | 'media'>('plan');
  const [mediaBankSearch, setMediaBankSearch] = useState('');
  const [mediaBankKind, setMediaBankKind] = useState<'all' | 'image' | 'video'>('all');
  const [slideTextMode, setSlideTextMode] = useState(false);
  const [slideTextDraft, setSlideTextDraft] = useState('');
  const [slideTextDirty, setSlideTextDirty] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [audienceToken, setAudienceToken] = useState('');
  const [audienceUrl, setAudienceUrl] = useState('');
  const [audiencePolls, setAudiencePolls] = useState<
    Array<{ id: string; question: string; options: string[]; active: boolean; counts: number[]; total: number }>
  >([]);
  const [audienceQuestion, setAudienceQuestion] = useState('');
  const [audienceOptions, setAudienceOptions] = useState('Yes\nNo');
  const [audienceBusy, setAudienceBusy] = useState(false);
  const [audienceMessages, setAudienceMessages] = useState<
    Array<{ id: string; kind: string; name: string; contact: string; message: string; handled: boolean; createdAt: string }>
  >([]);
  const [spotifyOpen, setSpotifyOpen] = useState(false);
  const [spotifyBusy, setSpotifyBusy] = useState(false);
  const [spotifyStatus, setSpotifyStatus] = useState<{ configured: boolean; connected: boolean; user: string } | null>(null);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<Array<{ id: string; name: string; tracks: number; owner: string }>>([]);
  const [spotifySearch, setSpotifySearch] = useState('');

  const currentItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId],
  );
  const currentSlide = useMemo(
    () => currentItem?.slides.find((slide) => slide.id === selectedSlideId) ?? currentItem?.slides[0] ?? null,
    [currentItem, selectedSlideId],
  );
  const selectedElement = useMemo(
    () => currentSlide?.elements.find((element) => element.id === selectedElementId) ?? null,
    [currentSlide, selectedElementId],
  );
  const selectedElementIds = useMemo(() => {
    const available = new Set(currentSlide?.elements.map((element) => element.id) ?? []);
    const ids = (multiSelection.length > 0 ? multiSelection : selectedElementId ? [selectedElementId] : []).filter(
      (id) => available.has(id),
    );
    return ids;
  }, [currentSlide, multiSelection, selectedElementId]);
  const selectedElements = useMemo(
    () => currentSlide?.elements.filter((element) => selectedElementIds.includes(element.id)) ?? [],
    [currentSlide, selectedElementIds],
  );
  const mediaById = useMemo(() => new Map(media.map((item) => [item.id, item])), [media]);
  const mediaBankItems = useMemo(() => {
    const query = mediaBankSearch.trim().toLowerCase();
    return media
      .filter((item) => (mediaBankKind === 'all' ? item.kind === 'image' || item.kind === 'video' : item.kind === mediaBankKind))
      .filter((item) => !query || item.originalName.toLowerCase().includes(query) || item.folder.toLowerCase().includes(query))
      .sort((a, b) => a.originalName.localeCompare(b.originalName));
  }, [media, mediaBankKind, mediaBankSearch]);
  const resolveMedia = (mediaId: string) => {
    const item = mediaById.get(mediaId);
    if (!item || item.status === 'error') return undefined;
    return mediaFileUrl(item.id);
  };
  const resolveMediaKind = (mediaId: string) => mediaById.get(mediaId)?.kind;
  const mediaTrim = useMemo(() => {
    const values: Record<string, { start: number; end: number }> = {};
    for (const item of media) {
      if (item.kind === 'video' && (item.trimStart > 0 || item.trimEnd > 0)) {
        values[item.id] = { start: item.trimStart, end: item.trimEnd };
      }
    }
    return values;
  }, [media]);

  const currentItemRef = useRef<ServiceItem | null>(null);
  currentItemRef.current = currentItem;
  const pastRef = useRef<Slide[][]>([]);
  const futureRef = useRef<Slide[][]>([]);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const saveErrorRef = useRef(false);
  const savePromiseRef = useRef<Promise<void> | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastHistoryAtRef = useRef(0);
  const titleFocusRef = useRef('');
  const notesFocusRef = useRef('');

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setError('');
    Promise.all([
      api<ServiceResponse>(`/api/services/${id}`),
      api<{ songs: Song[] }>('/api/songs'),
      api<{ media: Media[] }>('/api/media'),
    ])
      .then(([serviceData, songData, mediaData]) => {
        const pending = readPendingDrafts(id);
        let merged = serviceData.items;
        for (const draft of pending) {
          const serverItem = merged.find((item) => item.id === draft.id);
          if (!serverItem) continue;
          const localTime = new Date(draft.updatedAt).getTime();
          const serverTime = new Date(serverItem.updatedAt).getTime();
          if (Number.isFinite(localTime) && localTime > serverTime) {
            merged = merged.map((item) => (item.id === draft.id ? draft : item));
          }
        }
        const sorted = sortItems(merged);
        setService(serviceData.service);
        setItems(sorted);
        setComments(serviceData.comments);
        setApprovals(serviceData.approvals ?? []);
        setSongs(songData.songs);
        setMedia(mediaData.media);
        writeOfflineCache(id, {
          service: serviceData.service,
          items: merged,
          comments: serviceData.comments,
          approvals: serviceData.approvals ?? [],
          songs: songData.songs,
          media: mediaData.media,
        });
        if (pending.length > 0) notify('Offline draft changes restored. They will sync when the server is reachable.', 'success');
        const first = sorted[0];
        setSelectedItemId(first?.id ?? null);
        setSelectedSlideId(first?.slides[0]?.id ?? null);
      })
      .catch((caught) => {
        const cached = readOfflineCache(id);
        if (cached) {
          const sorted = sortItems(cached.items);
          setService(cached.service);
          setItems(sorted);
          setComments(cached.comments ?? []);
          setApprovals(cached.approvals ?? []);
          setSongs(cached.songs ?? []);
          setMedia(cached.media ?? []);
          setOfflineMode(true);
          setSaveState('offline');
          const first = sorted[0];
          setSelectedItemId(first?.id ?? null);
          setSelectedSlideId(first?.slides[0]?.id ?? null);
          notify('Showing the copy saved on this device. Changes will sync when the server is reachable.', 'info');
          return;
        }
        const message = caught instanceof Error ? caught.message : 'Could not load the service.';
        setError(message);
      })
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (!id || !user) return;
    const source = new EventSource(`/api/services/${encodeURIComponent(id)}/presence/events`);
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          users?: Array<{ id: string; name: string }>;
          actorId?: string;
          actorName?: string;
          item?: ServiceItem;
          service?: Service;
        };
        if (Array.isArray(data.users)) setCollaborators(data.users);
        if (data.type === 'item-update' && data.item && data.actorId !== user.id) {
          const remote = data.item;
          const currentItem = currentItemRef.current;
          if (currentItem?.id === remote.id) {
            const localTime = new Date(currentItem.updatedAt).getTime();
            const remoteTime = new Date(remote.updatedAt).getTime();
            if (dirtyRef.current) {
              conflictRef.current = true;
              setSaveState('conflict');
              notify(`${data.actorName ?? 'Another editor'} saved this item. Reload it to merge your changes.`, 'error');
            } else if (remoteTime > localTime) {
              setItems((current) => current.map((entry) => (entry.id === remote.id ? remote : entry)));
              setService((current) =>
                data.service && data.service.version >= (current?.version ?? 0) ? data.service : current,
              );
            }
          } else {
            setItems((current) => current.map((entry) => (entry.id === remote.id ? remote : entry)));
          }
        }
        if (data.type === 'service-update' && data.service && data.actorId !== user.id) {
          setService((current) =>
            data.service && data.service.version >= (current?.version ?? 0) ? data.service : current,
          );
        }
      } catch {
        // Ignore malformed presence frames.
      }
    };
    source.onerror = () => setCollaborators([]);
    return () => source.close();
  }, [id, user?.id]);

  useEffect(() => {
    setMultiSelection([]);
  }, [currentSlide?.id]);

  useEffect(() => {
    setSlideTextMode(false);
    setSlideTextDirty(false);
  }, [currentItem?.id]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (dirtyRef.current) void flushSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (!canEdit) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key === 'Escape') {
        setSelectedElementId(null);
        setMultiSelection([]);
        return;
      }
      if (selectedElementIds.length > 0) {
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          deleteSelectedElements();
          return;
        }
        if (mod && event.key.toLowerCase() === 'd') {
          event.preventDefault();
          duplicateSelectedElements();
          return;
        }
        const step = event.shiftKey ? 10 : 1;
        if (event.key.startsWith('Arrow')) {
          event.preventDefault();
          const patches = new Map<string, Partial<SlideElement>>();
          for (const element of selectedElements) {
            const patch: Partial<SlideElement> = {};
            if (event.key === 'ArrowLeft') patch.x = element.x - step;
            if (event.key === 'ArrowRight') patch.x = element.x + step;
            if (event.key === 'ArrowUp') patch.y = element.y - step;
            if (event.key === 'ArrowDown') patch.y = element.y + step;
            patches.set(element.id, patch);
          }
          updateElements(patches);
          return;
        }
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const slides = currentItem?.slides ?? [];
        const index = slides.findIndex((slide) => slide.id === currentSlide?.id);
        const nextIndex = event.key === 'ArrowLeft' ? index - 1 : index + 1;
        if (nextIndex >= 0 && nextIndex < slides.length) {
          event.preventDefault();
          setSelectedSlideId(slides[nextIndex]!.id);
          setSelectedElementId(null);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedElementIds, selectedElements, currentItem, currentSlide, canEdit]);

  useEffect(() => {
    const onOnline = () => {
      setOfflineMode(false);
      void syncPendingDrafts();
    };
    window.addEventListener('online', onOnline);
    if (navigator.onLine) void syncPendingDrafts();
    return () => window.removeEventListener('online', onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, canEdit]);

  useEffect(() => {
    if (!service) return;
    const timer = window.setTimeout(() => {
      writeOfflineCache(service.id, { service, items, comments, approvals, songs, media });
    }, 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, items, comments, approvals, songs, media]);

  if (loading) {
    return <div className="editor-boot"><Spinner label="Loading the service…" /></div>;
  }

  if (error || !service) {
    return (
      <div className="editor-boot">
        <div className="empty-state">
          <h2>Could not open this service</h2>
          <p>{error || 'Service not found.'}</p>
          <button type="button" className="button primary" onClick={() => navigate('/')}>Back to services</button>
        </div>
      </div>
    );
  }

  const unresolvedComments = comments.filter((comment) => !comment.resolved).length;
  const sortedItems = sortItems(items);
  // What each slide really shows once carried-over and item backgrounds are applied.
  const resolvedBackgrounds = new Map<string, Slide['background']>();
  for (const item of resolveSlideBackgrounds(sortedItems)) {
    for (const slide of item.slides) resolvedBackgrounds.set(`${item.id}:${slide.id}`, slide.background);
  }
  const displaySlide = (slide: Slide): Slide => {
    if (!slide.inheritBackground || !currentItem) return slide;
    const background = resolvedBackgrounds.get(`${currentItem.id}:${slide.id}`);
    return background ? { ...slide, background } : slide;
  };
  const itemIndex = sortedItems.findIndex((item) => item.id === currentItem?.id);
  const historyAvailable = historyVersion >= 0 && pastRef.current.length > 0;
  const redoAvailable = historyVersion >= 0 && futureRef.current.length > 0;

  function pushHistory(force = false) {
    const item = currentItemRef.current;
    if (!item) return;
    const now = Date.now();
    if (!force && now - lastHistoryAtRef.current < 400) return;
    lastHistoryAtRef.current = now;
    pastRef.current.push(item.slides);
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    setHistoryVersion((value) => value + 1);
  }

  function scheduleSave() {
    if (!canEdit || conflictRef.current) return;
    dirtyRef.current = true;
    setSaveState('unsaved');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void flushSave();
    }, 850);
  }

  async function flushSave(): Promise<void> {
    if (!canEdit) return;
    if (savingRef.current) {
      await savePromiseRef.current?.catch(() => undefined);
      if (dirtyRef.current) await flushSave();
      return;
    }
    if (!dirtyRef.current) return;
    const item = currentItemRef.current;
    if (!item) return;

    const snapshot = { title: item.title, slides: item.slides, notes: item.notes };
    const snapshotKey = JSON.stringify(snapshot);
    dirtyRef.current = false;
    savingRef.current = true;
    saveErrorRef.current = false;
    setSaveState('saving');

    const promise = (async () => {
      try {
        const data = await api<{ item: ServiceItem; service: Service }>(
          `/api/services/${serviceId}/items/${item.id}`,
          {
            method: 'PATCH',
            body: {
              title: item.title,
              slides: item.slides,
              notes: item.notes,
              baseUpdatedAt: item.updatedAt,
            },
          },
        );
        setService(data.service);
        setItems((current) =>
          current.map((entry) => {
            if (entry.id !== item.id) return entry;
            const localKey = JSON.stringify({ title: entry.title, slides: entry.slides, notes: entry.notes });
            if (localKey === snapshotKey) return data.item;
            return { ...entry, updatedAt: data.item.updatedAt };
          }),
        );
        removePendingDraft(serviceId, item.id);
        setOfflineMode(false);
        setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 409) {
          conflictRef.current = true;
          dirtyRef.current = true;
          setSaveState('conflict');
          notify('This item changed in another tab or by another editor. Reload it to continue.', 'error');
        } else if (caught instanceof TypeError || (caught instanceof ApiError && caught.status === 0)) {
          dirtyRef.current = true;
          savePendingDraft(serviceId, item);
          setOfflineMode(true);
          setSaveState('offline');
          notify('Server unreachable. This draft is saved on this device and will sync automatically.', 'info');
        } else {
          dirtyRef.current = true;
          saveErrorRef.current = true;
          setSaveState('error');
          notify(caught instanceof Error ? caught.message : 'Could not save the service.', 'error');
        }
      } finally {
        savingRef.current = false;
      }
    })();

    savePromiseRef.current = promise;
    await promise;
    savePromiseRef.current = null;
    if (dirtyRef.current && !conflictRef.current && !saveErrorRef.current) {
      await flushSave();
    }
  }

  async function syncPendingDrafts(): Promise<void> {
    if (!canEdit || !serviceId) return;
    const pending = readPendingDrafts(serviceId);
    if (pending.length === 0) return;
    let synced = 0;
    for (const draft of pending) {
      try {
        const data = await api<{ item: ServiceItem; service: Service }>(
          `/api/services/${serviceId}/items/${draft.id}`,
          {
            method: 'PATCH',
            body: {
              title: draft.title,
              slides: draft.slides,
              notes: draft.notes,
              baseUpdatedAt: draft.updatedAt,
            },
          },
        );
        removePendingDraft(serviceId, draft.id);
        synced += 1;
        setService(data.service);
        setItems((current) => current.map((entry) => (entry.id === data.item.id ? data.item : entry)));
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 409) {
          conflictRef.current = true;
          setSaveState('conflict');
          notify('An offline draft conflicts with a newer server edit. Reload the item to review it.', 'error');
          return;
        }
      }
    }
    if (synced > 0) {
      setOfflineMode(false);
      setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
      notify(`Synced ${synced} offline draft${synced === 1 ? '' : 's'} to the server.`, 'success');
    }
  }

  // ---------- Song arrangements on a service item ----------
  function itemGroups(item: ServiceItem): SongGroup[] {
    const stored = item.meta?.songGroups;
    const groups = Array.isArray(stored)
      ? (stored as SongGroup[]).filter((group) => group && typeof group.id === 'string')
      : [];
    return slideGroups(item.slides, groups);
  }

  function itemArrangements(item: ServiceItem): SongArrangement[] {
    const stored = Array.isArray(item.meta?.arrangements) ? (item.meta.arrangements as SongArrangement[]) : [];
    const current = currentGroupOrder(item.slides, itemGroups(item));
    if (stored.length === 0) return [{ id: 'default', name: 'Default', order: current }];
    const activeId = itemArrangementId(item);
    // The active arrangement always reflects what the slides actually play.
    return stored.map((entry) => (entry.id === activeId ? { ...entry, order: current } : entry));
  }

  function itemArrangementId(item: ServiceItem): string {
    const stored = Array.isArray(item.meta?.arrangements) ? (item.meta.arrangements as SongArrangement[]) : [];
    const id = typeof item.meta?.arrangementId === 'string' ? item.meta.arrangementId : '';
    return stored.some((entry) => entry.id === id) ? id : stored[0]?.id ?? 'default';
  }

  /** Re-orders the current song item's slides (repeats allowed) and remembers the arrangement. */
  function applyItemArrangement(order: string[], arrangementId?: string, newName?: string, list?: SongArrangement[]) {
    const item = currentItemRef.current;
    if (!item) return;
    const groups = itemGroups(item);
    const activeId = arrangementId ?? itemArrangementId(item);
    let arrangements = list ?? itemArrangements(item);
    if (newName) arrangements = [...arrangements, { id: activeId, name: newName, order }];
    arrangements = arrangements.map((entry) => (entry.id === activeId ? { ...entry, order } : entry));
    const slides = arrangeSongSlides(item.slides, order, groups);
    pushHistory();
    setItems((current) =>
      current.map((entry) =>
        entry.id === item.id
          ? { ...entry, slides, meta: { ...entry.meta, songGroups: groups, arrangements, arrangementId: activeId } }
          : entry,
      ),
    );
    if (!slides.some((slide) => slide.id === selectedSlideId)) setSelectedSlideId(slides[0]?.id ?? null);
    scheduleSave();
  }

  /** Copies this item's arrangements back to the song so future services get them too. */
  async function saveArrangementsToSong() {
    const item = currentItemRef.current;
    const songId = typeof item?.meta?.songId === 'string' ? item.meta.songId : '';
    if (!item || !songId) return;
    try {
      const { song } = await api<{ song: Song }>(`/api/songs/${songId}`);
      const known = new Set(song.sections.map((section) => section.id));
      const mine = itemArrangements(item).map((entry) => ({ ...entry, order: entry.order.filter((id) => known.has(id)) }));
      const merged = [...(song.arrangements ?? []).filter((entry) => !mine.some((own) => own.id === entry.id)), ...mine];
      await api(`/api/songs/${songId}`, {
        method: 'PATCH',
        body: { arrangements: merged, activeArrangementId: itemArrangementId(item) },
      });
      notify(`Saved ${mine.length} arrangement${mine.length === 1 ? '' : 's'} to ${song.title}.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not save to the song library.', 'error');
    }
  }

  /** Re-splits the current scripture item into slides of N lines at the given font size. */
  function reflowCurrentScripture(linesPerSlide: number, fontSize?: number) {
    const item = currentItemRef.current;
    if (!item || item.type !== 'scripture' || item.slides.length === 0) return;
    const text = typeof item.meta?.scriptureText === 'string' ? item.meta.scriptureText : undefined;
    const nextSlides = reflowScriptureSlides(item.slides, { linesPerSlide, fontSize, text });
    pushHistory();
    setItems((current) =>
      current.map((entry) =>
        entry.id === item.id
          ? {
              ...entry,
              slides: nextSlides,
              meta: {
                ...entry.meta,
                linesPerSlide,
                // Keep the full passage so later reflows never lose words.
                scriptureText: text ?? nextSlides.map((slide) => scriptureTextElement(slide)?.text ?? '').join(' '),
              },
            }
          : entry,
      ),
    );
    setSelectedSlideId(nextSlides[0]?.id ?? null);
    scheduleSave();
  }

  function applySlides(nextSlides: Slide[], record = true) {
    const item = currentItemRef.current;
    if (!item) return;
    if (record) pushHistory();
    setItems((current) =>
      current.map((entry) => (entry.id === item.id ? { ...entry, slides: nextSlides } : entry)),
    );
    scheduleSave();
  }

  function backgroundForMedia(media: Media): Slide['background'] {
    return {
      type: 'media',
      mediaId: media.id,
      fit: 'cover',
      overlayColor: '#000000',
      overlayOpacity: media.kind === 'video' ? 0.15 : 0,
    };
  }

  function applyMediaToCurrentSlide(media: Media) {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide) return;
    applySlides(item.slides.map((entry) => (entry.id === slide.id ? { ...entry, background: backgroundForMedia(media), inheritBackground: false } : entry)));
    notify(`${media.originalName} set as this slide's background.`, 'success');
  }

  function applyMediaToCurrentItem(media: Media) {
    const item = currentItemRef.current;
    if (!item || item.slides.length === 0) return;
    setItemBackground(backgroundForMedia(media));
    notify(`${media.originalName} is now the background for all of ${item.title}.`, 'success');
  }

  async function applyMediaToItem(item: ServiceItem, media: Media) {
    if (item.slides.length === 0) {
      notify('That item has no slides to receive a background.', 'error');
      return;
    }
    if (item.id === currentItem?.id) {
      applyMediaToCurrentItem(media);
      return;
    }
    try {
      const data = await api<{ item: ServiceItem; service: Service }>(
        `/api/services/${serviceId}/items/${item.id}`,
        {
          method: 'PATCH',
          body: {
            // The whole item gets this background; its slides carry it.
            meta: { ...item.meta, background: backgroundForMedia(media) },
            slides: item.slides.map((slide) => ({ ...slide, inheritBackground: true })),
            baseUpdatedAt: item.updatedAt,
          },
        },
      );
      setItems((current) => current.map((entry) => (entry.id === data.item.id ? data.item : entry)));
      setService(data.service);
      notify(`${media.originalName} applied to ${data.item.slides.length} slides in ${data.item.title}.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not apply the background.', 'error');
    }
  }

  function readDroppedMedia(event: React.DragEvent): Media | null {
    const id =
      event.dataTransfer.getData('application/x-anthem-media') ||
      event.dataTransfer.getData('text/plain');
    return mediaById.get(id) ?? null;
  }

  function handleFilmstripDrop(slideId: string, mediaId: string) {
    const media = mediaById.get(mediaId);
    if (!media) return;
    if (media.kind === 'audio') {
      notify('Audio files cannot be a slide background. Drag an image or video.', 'error');
      return;
    }
    const item = currentItemRef.current;
    if (!item) return;
    applySlides(
      item.slides.map((slide) => (slide.id === slideId ? { ...slide, background: backgroundForMedia(media), inheritBackground: false } : slide)),
    );
    notify(`${media.originalName} set as that slide's background.`, 'success');
  }

  function handleSlideDrop(event: React.DragEvent) {
    event.preventDefault();
    const media = readDroppedMedia(event);
    if (!media) return;
    if (media.kind === 'audio') {
      notify('Audio files cannot be a slide background. Drag an image or video.', 'error');
      return;
    }
    applyMediaToCurrentSlide(media);
  }

  function handleItemDrop(event: React.DragEvent, item: ServiceItem) {
    event.preventDefault();
    event.stopPropagation();
    const media = readDroppedMedia(event);
    if (!media) return;
    if (media.kind === 'audio') {
      notify('Audio files cannot be a slide background. Drag an image or video.', 'error');
      return;
    }
    void applyMediaToItem(item, media);
  }

  function updateItemFields(patch: Partial<ServiceItem>) {
    const item = currentItemRef.current;
    if (!item) return;
    setItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, ...patch } : entry)));
    scheduleSave();
  }

  /** Assigns (or clears) one background for every slide of the current item. */
  function setItemBackground(background: Slide['background'] | null) {
    const item = currentItemRef.current;
    if (!item) return;
    pushHistory();
    setItems((current) =>
      current.map((entry) => {
        if (entry.id !== item.id) return entry;
        const meta = { ...entry.meta };
        if (background) meta.background = background;
        else delete meta.background;
        // Assigning a background makes every slide use it; single slides can still override later.
        const slides = background ? entry.slides.map((slide) => ({ ...slide, inheritBackground: true })) : entry.slides;
        return { ...entry, meta, slides };
      }),
    );
    scheduleSave();
  }

  function updateSlide(patch: Partial<Slide>) {
    // Choosing a background for one slide makes it the slide's own (no carry-over).
    if (patch.background && patch.inheritBackground === undefined) patch = { ...patch, inheritBackground: false };
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide) return;
    applySlides(item.slides.map((entry) => (entry.id === slide.id ? { ...entry, ...patch } : entry)));
  }

  function updateElement(elementId: string, patch: Partial<SlideElement>) {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide) return;
    // Changing the passage's font size reflows the whole scripture item.
    const lines = typeof item.meta?.linesPerSlide === 'number' ? item.meta.linesPerSlide : 0;
    if (
      item.type === 'scripture' &&
      lines > 0 &&
      'fontSize' in patch &&
      typeof patch.fontSize === 'number' &&
      scriptureTextElement(slide)?.id === elementId
    ) {
      reflowCurrentScripture(lines, patch.fontSize);
      return;
    }
    applySlides(
      item.slides.map((entry) =>
        entry.id === slide.id
          ? {
              ...entry,
              elements: entry.elements.map((element) =>
                element.id === elementId ? ({ ...element, ...patch } as SlideElement) : element,
              ),
            }
          : entry,
      ),
    );
  }

  function updateElements(patches: Map<string, Partial<SlideElement>>) {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || patches.size === 0) return;
    applySlides(
      item.slides.map((entry) =>
        entry.id === slide.id
          ? {
              ...entry,
              elements: entry.elements.map((element) => {
                const patch = patches.get(element.id);
                return patch ? ({ ...element, ...patch } as SlideElement) : element;
              }),
            }
          : entry,
      ),
    );
  }

  function selectElement(id: string | null, additive = false) {
    if (!id) {
      setSelectedElementId(null);
      setMultiSelection([]);
      return;
    }
    const target = currentSlide?.elements.find((element) => element.id === id);
    const groupIds = target?.groupId
      ? currentSlide?.elements.filter((element) => element.groupId === target.groupId).map((element) => element.id) ?? []
      : [id];
    if (!additive) {
      setSelectedElementId(id);
      setMultiSelection(groupIds.length > 1 ? groupIds : []);
      return;
    }
    const base = selectedElementIds.length > 0 ? selectedElementIds : selectedElementId ? [selectedElementId] : [];
    const next = groupIds.every((groupId) => base.includes(groupId))
      ? base.filter((value) => !groupIds.includes(value))
      : [...new Set([...base, ...groupIds])];
    setMultiSelection(next);
    setSelectedElementId(next.includes(id) ? id : next[next.length - 1] ?? null);
  }

  function groupSelection() {
    if (selectedElements.length < 2) return;
    const groupId = newId();
    const patches = new Map<string, Partial<SlideElement>>();
    for (const element of selectedElements) patches.set(element.id, { groupId });
    updateElements(patches);
  }

  function ungroupSelection() {
    const grouped = selectedElements.filter((element) => element.groupId);
    if (grouped.length === 0) return;
    const patches = new Map<string, Partial<SlideElement>>();
    for (const element of grouped) patches.set(element.id, { groupId: undefined });
    updateElements(patches);
    setMultiSelection([]);
    setSelectedElementId(grouped[0]?.id ?? null);
  }

  function alignSelection(edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') {
    if (selectedElements.length < 2) return;
    const minX = Math.min(...selectedElements.map((element) => element.x));
    const maxRight = Math.max(...selectedElements.map((element) => element.x + element.width));
    const minY = Math.min(...selectedElements.map((element) => element.y));
    const maxBottom = Math.max(...selectedElements.map((element) => element.y + element.height));
    const patches = new Map<string, Partial<SlideElement>>();
    for (const element of selectedElements) {
      if (edge === 'left') patches.set(element.id, { x: minX });
      if (edge === 'center') patches.set(element.id, { x: (minX + maxRight) / 2 - element.width / 2 });
      if (edge === 'right') patches.set(element.id, { x: maxRight - element.width });
      if (edge === 'top') patches.set(element.id, { y: minY });
      if (edge === 'middle') patches.set(element.id, { y: (minY + maxBottom) / 2 - element.height / 2 });
      if (edge === 'bottom') patches.set(element.id, { y: maxBottom - element.height });
    }
    updateElements(patches);
  }

  function distributeSelection(axis: 'horizontal' | 'vertical') {
    if (selectedElements.length < 3) return;
    const sorted = selectedElements.slice().sort((a, b) => (axis === 'horizontal' ? a.x - b.x : a.y - b.y));
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const span =
      axis === 'horizontal' ? last.x + last.width - first.x : last.y + last.height - first.y;
    const totalSize = sorted.reduce((sum, element) => sum + (axis === 'horizontal' ? element.width : element.height), 0);
    const gap = (span - totalSize) / (sorted.length - 1);
    const patches = new Map<string, Partial<SlideElement>>();
    let cursor = axis === 'horizontal' ? first.x : first.y;
    for (const element of sorted) {
      if (axis === 'horizontal') {
        patches.set(element.id, { x: cursor });
        cursor += element.width + gap;
      } else {
        patches.set(element.id, { y: cursor });
        cursor += element.height + gap;
      }
    }
    updateElements(patches);
  }

  function deleteSelectedElements() {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || selectedElementIds.length === 0) return;
    const ids = new Set(selectedElementIds);
    applySlides(
      item.slides.map((entry) =>
        entry.id === slide.id ? { ...entry, elements: entry.elements.filter((element) => !ids.has(element.id)) } : entry,
      ),
    );
    setSelectedElementId(null);
    setMultiSelection([]);
  }

  function duplicateSelectedElements() {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || selectedElements.length === 0) return;
    const groupMap = new Map<string, string>();
    const copies = selectedElements.map((element) => {
      let groupId = element.groupId;
      if (groupId) {
        if (!groupMap.has(groupId)) groupMap.set(groupId, newId());
        groupId = groupMap.get(groupId);
      }
      return {
        ...structuredClone(element),
        id: newId(),
        groupId,
        x: element.x + 24,
        y: element.y + 24,
      };
    });
    applySlides(
      item.slides.map((entry) => (entry.id === slide.id ? { ...entry, elements: [...entry.elements, ...copies] } : entry)),
    );
    setMultiSelection(copies.map((copy) => copy.id));
    setSelectedElementId(copies[copies.length - 1]?.id ?? null);
  }

  function addElement(element: SlideElement) {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide) return;
    applySlides(item.slides.map((entry) => (entry.id === slide.id ? { ...entry, elements: [...entry.elements, element] } : entry)));
    setSelectedElementId(element.id);
    setMultiSelection([]);
  }

  function deleteElement() {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || !selectedElement) return;
    applySlides(
      item.slides.map((entry) =>
        entry.id === slide.id ? { ...entry, elements: entry.elements.filter((element) => element.id !== selectedElement.id) } : entry,
      ),
    );
    setSelectedElementId(null);
    setMultiSelection([]);
  }

  function duplicateElement() {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || !selectedElement) return;
    const copy = { ...structuredClone(selectedElement), id: newId(), x: selectedElement.x + 24, y: selectedElement.y + 24 };
    applySlides(item.slides.map((entry) => (entry.id === slide.id ? { ...entry, elements: [...entry.elements, copy] } : entry)));
    setSelectedElementId(copy.id);
    setMultiSelection([]);
  }

  function moveLayer(direction: 'up' | 'down') {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || !selectedElement) return;
    const index = slide.elements.findIndex((element) => element.id === selectedElement.id);
    const target = direction === 'up' ? index + 1 : index - 1;
    if (target < 0 || target >= slide.elements.length) return;
    const elements = slide.elements.slice();
    const [element] = elements.splice(index, 1);
    elements.splice(target, 0, element!);
    applySlides(item.slides.map((entry) => (entry.id === slide.id ? { ...entry, elements } : entry)));
  }

  function addSlide() {
    const item = currentItemRef.current;
    if (!item) return;
    const background = currentSlide?.background ? structuredClone(currentSlide.background) : { type: 'color' as const, color: '#0b1020' };
    const slide = createSlide('midnight', { background });
    applySlides([...item.slides, slide]);
    setSelectedSlideId(slide.id);
    setSelectedElementId(null);
  }

  function duplicateSlide() {
    const item = currentItemRef.current;
    const slide = currentSlide;
    if (!item || !slide) return;
    const copy = cloneSlide(slide);
    const index = item.slides.findIndex((entry) => entry.id === slide.id);
    const next = item.slides.slice();
    next.splice(index + 1, 0, copy);
    applySlides(next);
    setSelectedSlideId(copy.id);
    setSelectedElementId(null);
  }

  function deleteSlide() {
    const item = currentItemRef.current;
    const slide = currentSlide;
    if (!item || !slide) return;
    if (item.slides.length <= 1) {
      const replacement = createSlide('midnight', { background: slide.background });
      applySlides([replacement]);
      setSelectedSlideId(replacement.id);
      setSelectedElementId(null);
      return;
    }
    const index = item.slides.findIndex((entry) => entry.id === slide.id);
    const next = item.slides.filter((entry) => entry.id !== slide.id);
    applySlides(next);
    const neighbor = next[Math.max(0, index - 1)] ?? next[0]!;
    setSelectedSlideId(neighbor.id);
    setSelectedElementId(null);
  }

  function moveSlide(direction: -1 | 1) {
    const item = currentItemRef.current;
    const slide = currentSlide;
    if (!item || !slide) return;
    const index = item.slides.findIndex((entry) => entry.id === slide.id);
    const target = index + direction;
    if (target < 0 || target >= item.slides.length) return;
    const next = item.slides.slice();
    const [entry] = next.splice(index, 1);
    next.splice(target, 0, entry!);
    applySlides(next);
  }

  function undo() {
    const item = currentItemRef.current;
    const previous = pastRef.current.pop();
    if (!item || !previous) return;
    futureRef.current.push(item.slides);
    setItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, slides: previous } : entry)));
    scheduleSave();
    setSelectedElementId(null);
    setHistoryVersion((value) => value + 1);
  }

  function redo() {
    const item = currentItemRef.current;
    const next = futureRef.current.pop();
    if (!item || !next) return;
    pastRef.current.push(item.slides);
    setItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, slides: next } : entry)));
    scheduleSave();
    setSelectedElementId(null);
    setHistoryVersion((value) => value + 1);
  }

  function chooseItem(item: ServiceItem) {
    void flushSave();
    setSelectedItemId(item.id);
    setSelectedSlideId(item.slides[0]?.id ?? null);
    setSelectedElementId(null);
    pastRef.current = [];
    futureRef.current = [];
    setHistoryVersion((value) => value + 1);
  }

  async function moveItem(item: ServiceItem, direction: -1 | 1) {
    await flushSave();
    const sorted = sortItems(items);
    const index = sorted.findIndex((entry) => entry.id === item.id);
    const target = index + direction;
    if (target < 0 || target >= sorted.length) return;
    const next = sorted.slice();
    const [entry] = next.splice(index, 1);
    next.splice(target, 0, entry!);
    try {
      const data = await api<{ items: ServiceItem[]; service: Service }>(`/api/services/${serviceId}/items/order`, {
        method: 'PUT',
        body: { ids: next.map((value) => value.id) },
      });
      setItems(sortItems(data.items));
      setService(data.service);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not reorder the service.', 'error');
    }
  }

  async function removeItem(item: ServiceItem) {
    if (!window.confirm(`Remove “${item.title}” from the service?`)) return;
    if (item.id !== currentItemRef.current?.id) {
      await flushSave();
    } else {
      dirtyRef.current = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    }
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}/items/${item.id}`, { method: 'DELETE' });
      const next = sortItems(items.filter((entry) => entry.id !== item.id));
      setItems(next);
      setService(data.service);
      if (selectedItemId === item.id) {
        const first = next[0] ?? null;
        setSelectedItemId(first?.id ?? null);
        setSelectedSlideId(first?.slides[0]?.id ?? null);
        setSelectedElementId(null);
      }
      dirtyRef.current = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      notify('Item removed.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not remove the item.', 'error');
    }
  }

  async function patchService(patch: Partial<Service>) {
    if (!canEdit) return;
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}`, { method: 'PATCH', body: patch });
      setService(data.service);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not update the service.', 'error');
    }
  }

  function toggleReadyCheck(checkId: string) {
    if (!service || !canEdit) return;
    const checklist = { ...(service.checklist ?? {}), [checkId]: !service.checklist?.[checkId] };
    setService({ ...service, checklist });
    void patchService({ checklist });
  }

  function toggleGrid() {
    setShowGrid((current) => {
      const next = !current;
      localStorage.setItem('anthem.editor.grid', next ? '1' : '0');
      return next;
    });
  }

  function toggleSnap() {
    setSnapToGrid((current) => {
      const next = !current;
      localStorage.setItem('anthem.editor.snap', next ? '1' : '0');
      return next;
    });
  }

  function applyTheme(themeId: string) {
    void applyStyle(themeId, 'slide');
  }

  /** Applies a theme or template to the current slide, the current item, or every item in the service. */
  async function applyStyle(styleId: string, scope: 'slide' | 'item' | 'service') {
    const style = findSlideStyle(styleId);
    const item = currentItemRef.current;
    if (!style) return;
    const restyle = (slides: Slide[]) => slides.map((slide) => applySlideStyle(slide, style));
    if (scope === 'slide') {
      const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
      if (!item || !slide) return;
      applySlides(item.slides.map((entry) => (entry.id === slide.id ? applySlideStyle(entry, style) : entry)));
      return;
    }
    if (item && item.type !== 'note') applySlides(restyle(item.slides));
    if (scope === 'item') {
      notify(`${style.name} applied to ${item?.title ?? 'this item'}.`, 'success');
      return;
    }
    // Whole service: media items keep their own picture backgrounds unless this is a template.
    const others = items.filter(
      (entry) => entry.id !== item?.id && entry.type !== 'note' && entry.slides.length > 0 && (style.kind === 'template' || entry.type !== 'media'),
    );
    let failed = 0;
    for (const entry of others) {
      try {
        const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items/${entry.id}`, {
          method: 'PATCH',
          body: { slides: restyle(entry.slides), baseUpdatedAt: entry.updatedAt },
        });
        setItems((current) => current.map((existing) => (existing.id === data.item.id ? data.item : existing)));
        setService(data.service);
      } catch {
        failed += 1;
      }
    }
    notify(
      failed
        ? `${style.name} applied, but ${failed} item${failed === 1 ? '' : 's'} could not be updated. Reload and try again.`
        : `${style.name} applied to the whole service.`,
      failed ? 'error' : 'success',
    );
  }
  function handlePickedMedia(item: Media) {
    if (!picker) return;
    if (picker === 'item-background') {
      setItemBackground(backgroundForMedia(item));
    } else if (picker === 'background') {
      updateSlide({
        background: {
          type: 'media',
          mediaId: item.id,
          fit: 'cover',
          overlayColor: '#000000',
          overlayOpacity: item.kind === 'video' ? 0.15 : 0,
        },
      });
    } else if (picker === 'image' && selectedElement?.type === 'image') {
      updateElement(selectedElement.id, { mediaId: item.id });
    } else if (picker === 'new-image') {
      const maxWidth = 960;
      const maxHeight = 700;
      const ratio = item.width && item.height ? item.width / item.height : 1;
      let width = maxWidth;
      let height = width / ratio;
      if (height > maxHeight) {
        height = maxHeight;
        width = height * ratio;
      }
      addElement(
        createImageElement(item.id, {
          x: Math.round((1920 - width) / 2),
          y: Math.round((1080 - height) / 2),
          width: Math.round(width),
          height: Math.round(height),
        }),
      );
    }
    setPicker(null);
  }

  async function reloadItem() {
    try {
      const data = await api<ServiceResponse>(`/api/services/${serviceId}`);
      setService(data.service);
      setItems(sortItems(data.items));
      setComments(data.comments);
      setApprovals(data.approvals ?? []);
      conflictRef.current = false;
      dirtyRef.current = false;
      saveErrorRef.current = false;
      setSaveState('saved');
      const fresh = data.items.find((item) => item.id === selectedItemId);
      setSelectedItemId(fresh?.id ?? data.items[0]?.id ?? null);
      setSelectedSlideId(fresh?.slides[0]?.id ?? data.items[0]?.slides[0]?.id ?? null);
      setSelectedElementId(null);
      notify('Reloaded the latest version.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not reload the service.', 'error');
    }
  }

  async function refreshItem(item: ServiceItem) {
    setRefreshingId(item.id);
    try {
      await flushSave();
      const data = await api<{ item: ServiceItem; service: Service }>(
        `/api/services/${serviceId}/items/${item.id}/refresh`,
        { method: 'POST' },
      );
      setItems((current) => current.map((entry) => (entry.id === data.item.id ? data.item : entry)));
      setService(data.service);
      if (selectedItemId === data.item.id) {
        setSelectedSlideId((current) =>
          data.item.slides.some((slide) => slide.id === current) ? current : (data.item.slides[0]?.id ?? null),
        );
      }
      notify(`Refreshed ${data.item.title} from the library.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not refresh this item.', 'error');
    } finally {
      setRefreshingId(null);
    }
  }

  async function importPresentation(file: File) {
    const isPptx = /\.pptx$/i.test(file.name);
    setImportingPdf(true);
    try {
      await flushSave();
      const form = new FormData();
      form.append('file', file);
      const data = await api<{ item: ServiceItem; service: Service; media?: Media[]; pages: number }>(
        isPptx ? `/api/services/${serviceId}/import/pptx` : `/api/services/${serviceId}/import/pdf`,
        { method: 'POST', body: form },
      );
      if (Array.isArray(data.media)) setMedia((current) => [...data.media!, ...current]);
      setItems((current) => sortItems([...current, data.item]));
      setSelectedItemId(data.item.id);
      setSelectedSlideId(data.item.slides[0]?.id ?? null);
      setSelectedElementId(null);
      setService(data.service);
      notify(
        `Imported ${data.pages} presentation slide${data.pages === 1 ? '' : 's'} from ${isPptx ? 'PowerPoint' : 'PDF'}.`,
        'success',
      );
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not import that presentation.', 'error');
    } finally {
      setImportingPdf(false);
    }
  }

  async function openShare() {
    setShareOpen(true);
    setShareLoading(true);
    try {
      const data = await api<{ token: string | null }>(`/api/services/${serviceId}/share`);
      setShareToken(data.token);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not load the share link.', 'error');
    } finally {
      setShareLoading(false);
    }
  }

  async function loadAudience() {
    setAudienceLoading(true);
    try {
      const data = await api<{
        session: null | {
          token: string;
          url: string;
          polls: typeof audiencePolls;
        };
      }>(`/api/services/${serviceId}/audience`);
      if (data.session) {
        setAudienceToken(data.session.token);
        setAudienceUrl(data.session.url);
        setAudiencePolls(data.session.polls ?? []);
        try {
          const list = await api<{ submissions: typeof audienceMessages }>(`/api/services/${serviceId}/audience/submissions`);
          setAudienceMessages(list.submissions ?? []);
        } catch {
          setAudienceMessages([]);
        }
      } else {
        setAudienceMessages([]);
        setAudienceToken('');
        setAudienceUrl('');
        setAudiencePolls([]);
      }
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not load the audience session.', 'error');
    } finally {
      setAudienceLoading(false);
    }
  }

  async function setMessageHandled(messageId: string, handled: boolean) {
    try {
      await api(`/api/services/${serviceId}/audience/submissions/${messageId}`, { method: 'PATCH', body: { handled } });
      await loadAudience();
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not update the message.', 'error');
    }
  }

  async function openAudience() {
    setAudienceOpen(true);
    await loadAudience();
  }

  async function openSpotify() {
    setSpotifyOpen(true);
    setSpotifyBusy(true);
    try {
      const status = await api<{ configured: boolean; connected: boolean; user: string }>('/api/spotify/status');
      setSpotifyStatus(status);
      if (status.connected) {
        const data = await api<{ playlists: typeof spotifyPlaylists }>('/api/spotify/playlists');
        setSpotifyPlaylists(data.playlists ?? []);
      }
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not load Spotify playlists.', 'error');
    } finally {
      setSpotifyBusy(false);
    }
  }

  async function chooseSpotifyPlaylist(playlist: { id: string; name: string }) {
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}`, {
        method: 'PATCH',
        body: { spotifyPlaylistId: playlist.id, spotifyPlaylistName: playlist.name },
      });
      setService(data.service);
      notify(`Spotify playlist set to ${playlist.name}.`, 'success');
      setSpotifyOpen(false);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not save the playlist.', 'error');
    }
  }

  async function clearSpotifyPlaylist() {
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}`, {
        method: 'PATCH',
        body: { spotifyPlaylistId: '', spotifyPlaylistName: '' },
      });
      setService(data.service);
      notify('Spotify playlist cleared for this service.', 'success');
      setSpotifyOpen(false);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not clear the playlist.', 'error');
    }
  }

  async function startAudience() {
    setAudienceBusy(true);
    try {
      const data = await api<{ session: { token: string; url: string } }>(
        `/api/services/${serviceId}/audience-session`,
        { method: 'POST' },
      );
      setAudienceToken(data.session.token);
      setAudienceUrl(data.session.url);
      await loadAudience();
      notify('Audience link is live. Share it with the room.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not start the audience session.', 'error');
    } finally {
      setAudienceBusy(false);
    }
  }

  async function createAudiencePoll(event: React.FormEvent) {
    event.preventDefault();
    const options = audienceOptions.split('\n').map((option) => option.trim()).filter(Boolean);
    if (!audienceQuestion.trim() || options.length < 2) {
      notify('Add a question and at least two choices.', 'error');
      return;
    }
    setAudienceBusy(true);
    try {
      await api(`/api/services/${serviceId}/audience/polls`, {
        method: 'POST',
        body: { question: audienceQuestion, options },
      });
      setAudienceQuestion('');
      await loadAudience();
      notify('Poll is live on the audience link.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not start the poll.', 'error');
    } finally {
      setAudienceBusy(false);
    }
  }

  async function closeAudiencePoll(id: string) {
    await api(`/api/services/${serviceId}/audience/polls/${id}`, { method: 'PATCH', body: { active: false } }).catch(
      () => undefined,
    );
    await loadAudience();
  }

  async function createShareLink(rotate = false) {
    setShareBusy(true);
    try {
      const data = await api<{ token: string }>(`/api/services/${serviceId}/share`, {
        method: 'POST',
        body: { rotate },
      });
      setShareToken(data.token);
      notify(rotate ? 'Share link replaced. The old link no longer works.' : 'Share link created.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not create a share link.', 'error');
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShareLink() {
    if (!window.confirm('Turn off this share link? Anyone using it will lose access.')) return;
    setShareBusy(true);
    try {
      await api(`/api/services/${serviceId}/share`, { method: 'DELETE' });
      setShareToken(null);
      notify('Share link turned off.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not turn off the share link.', 'error');
    } finally {
      setShareBusy(false);
    }
  }

  function copyShareLink() {
    if (!shareToken) return;
    void navigator.clipboard
      .writeText(`${window.location.origin}/share/${shareToken}`)
      .then(() => notify('Share link copied.', 'success'))
      .catch(() => notify('Could not copy the link.', 'error'));
  }

  async function openHistory() {
    setHistoryOpen(true);
    setVersionsLoading(true);
    try {
      const data = await api<{ versions: ServiceVersion[] }>(`/api/services/${serviceId}/versions`);
      setVersions(data.versions);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not load the version history.', 'error');
    } finally {
      setVersionsLoading(false);
    }
  }

  async function openCompare(version: number) {
    setComparingVersion(version);
    try {
      const data = await api<{ snapshot: Snapshot }>(`/api/services/${serviceId}/snapshot?version=${version}`);
      setCompareSnapshot(data.snapshot);
      setCompareOpen(true);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not load that version for comparison.', 'error');
    } finally {
      setComparingVersion(null);
    }
  }

  async function restoreVersion(snapshotId: string, version: number) {
    if (!window.confirm(`Restore published version ${version} into the current draft?`)) return;
    setRestoringId(snapshotId);
    try {
      const data = await api<{ service: Service; items: ServiceItem[] }>(
        `/api/services/${serviceId}/versions/${snapshotId}/restore`,
        { method: 'POST' },
      );
      const sorted = sortItems(data.items);
      setService(data.service);
      setItems(sorted);
      setSelectedItemId(sorted[0]?.id ?? null);
      setSelectedSlideId(sorted[0]?.slides[0]?.id ?? null);
      setSelectedElementId(null);
      dirtyRef.current = false;
      conflictRef.current = false;
      setSaveState('saved');
      setHistoryOpen(false);
      setHistoryVersion((value) => value + 1);
      notify(`Restored published version ${version}. Publish again to send it to the booth.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not restore that version.', 'error');
    } finally {
      setRestoringId(null);
    }
  }

  async function toggleApproval() {
    if (!user) return;
    const mine = approvals.find((approval) => approval.userId === user.id);
    try {
      if (mine) {
        await api(`/api/services/${serviceId}/approvals`, { method: 'DELETE' });
        setApprovals((current) => current.filter((approval) => approval.userId !== user.id));
      } else {
        const data = await api<{ approval: ServiceApproval }>(`/api/services/${serviceId}/approvals`, {
          method: 'POST',
          body: {},
        });
        setApprovals((current) => [...current.filter((approval) => approval.userId !== user.id), data.approval]);
      }
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not update your sign-off.', 'error');
    }
  }

  async function saveAsTemplate() {
    if (!canEdit || !service) return;
    await flushSave();
    setSavingTemplate(true);
    try {
      await api(`/api/services/${serviceId}/template`, {
        method: 'POST',
        body: { title: service.title },
      });
      notify('Saved as a reusable service template.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not save the template.', 'error');
    } finally {
      setSavingTemplate(false);
    }
  }

  async function duplicateService() {
    if (!canEdit) return;
    await flushSave();
    setDuplicating(true);
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}/duplicate`, { method: 'POST' });
      notify('Service duplicated as a new draft.', 'success');
      navigate(`/services/${data.service.id}`);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not duplicate the service.', 'error');
    } finally {
      setDuplicating(false);
    }
  }

  async function publish() {
    if (!canEdit) return;
    await flushSave();
    if (conflictRef.current || saveErrorRef.current) {
      notify('Save or resolve the conflict before publishing.', 'error');
      return;
    }
    setPublishing(true);
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}/publish`, { method: 'POST' });
      setService(data.service);
      setPublishOpen(false);
      notify('Published. The booth can download this version now.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not publish the service.', 'error');
    } finally {
      setPublishing(false);
    }
  }

  function addText() {
    const slide = currentSlide;
    if (!slide) return;
    const color = contrastingText(slide);
    addElement(
      createTextElement({
        text: 'New text',
        color,
        fontSize: 84,
        x: 160,
        y: 260,
        width: 1600,
        height: 520,
      }),
    );
  }

  function addShape() {
    addElement(
      createShapeElement({
        shape: 'rect',
        x: 660,
        y: 360,
        width: 600,
        height: 360,
        borderRadius: 32,
      }),
    );
  }

  function openPlainTextMode() {
    const item = currentItemRef.current;
    if (!item) return;
    if (item.type === 'song') {
      // Songs: each component once (Verse 1, Chorus…), never the playing order.
      // Blank lines inside a component are slide breaks.
      setSlideTextDraft(songItemToText(item.slides, itemGroups(item)));
      setSlideTextDirty(false);
      setSlideTextMode(true);
      return;
    }
    const draft = item.slides
      .map((slide) => {
        const label = slide.label.trim();
        const text = slideText(slide);
        return `${label ? `[${label}]\n` : ''}${text}`.trim();
      })
      .filter(Boolean)
      .join('\n\n');
    setSlideTextDraft(draft);
    setSlideTextDirty(false);
    setSlideTextMode(true);
  }

  function applyPlainTextMode() {
    const item = currentItemRef.current;
    if (!item) return;
    if (item.type === 'song') {
      const result = songItemFromText(slideTextDraft, item.slides, itemGroups(item));
      if (result.slides.length === 0) {
        notify('Add some lyrics before applying.', 'error');
        return;
      }
      pushHistory();
      setItems((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, slides: result.slides, meta: { ...entry.meta, songGroups: result.groups } } : entry,
        ),
      );
      setSelectedSlideId(result.slides[0]?.id ?? null);
      setSlideTextDirty(false);
      setSlideTextMode(false);
      scheduleSave();
      return;
    }
    const parseBlocks = (value: string) => {
      const blocks: Array<{ label: string; lines: string[] }> = [];
      let current: { label: string; lines: string[] } = { label: '', lines: [] };
      const flush = () => {
        while (current.lines.length > 0 && !current.lines[0]!.trim()) current.lines.shift();
        while (current.lines.length > 0 && !current.lines[current.lines.length - 1]!.trim()) current.lines.pop();
        if (current.lines.some((line) => line.trim()) || current.label) blocks.push(current);
        current = { label: '', lines: [] };
      };
      for (const rawLine of value.replace(/\r/g, '').split('\n')) {
        const trimmed = rawLine.trim();
        if (trimmed === '//') {
          flush();
          continue;
        }
        const marker = /^\/\/\s*(.+)$/.exec(trimmed);
        if (marker) {
          flush();
          current.label = marker[1]!.trim().slice(0, 120);
          continue;
        }
        const label = /^\[(.+)\]$/.exec(trimmed);
        if (label) {
          current.label = label[1]!.trim().slice(0, 120);
          continue;
        }
        if (!trimmed && current.lines.length > 0) {
          flush();
          continue;
        }
        if (!trimmed && current.lines.length === 0) continue;
        current.lines.push(rawLine);
      }
      flush();
      return blocks;
    };

    const blocks = parseBlocks(slideTextDraft);
    if (blocks.length === 0) {
      notify('Add some slide text before applying.', 'error');
      return;
    }

    const template = item.slides[0] ?? createSlide('midnight');
    const nextSlides = blocks.map((block, blockIndex) => {
      const existing = item.slides[blockIndex];
      const slide = existing
        ? (JSON.parse(JSON.stringify(existing)) as Slide)
        : (() => {
            const clone = JSON.parse(JSON.stringify(template)) as Slide;
            clone.id = newId();
            clone.elements = clone.elements.map((element) => ({
              ...element,
              id: newId(),
              ...(element.groupId ? { groupId: undefined } : {}),
            }));
            return clone;
          })();
      const textElements = slide.elements.filter((element) => element.type === 'text');
      const mainText = textElements
        .slice()
        .sort((a, b) => b.fontSize - a.fontSize)[0];
      const labelElement = textElements
        .filter((element) => element !== mainText)
        .sort((a, b) => a.fontSize - b.fontSize)[0];
      const text = block.lines.join('\n').trim();
      if (mainText && mainText.type === 'text') {
        mainText.text = text;
        mainText.autoFit = true;
      } else {
        slide.elements.push(
          createTextElement({
            text,
            color: contrastingText(slide),
            x: 140,
            y: 170,
            width: 1640,
            height: 760,
            fontSize: 82,
            fontWeight: 700,
            align: 'center',
            verticalAlign: 'middle',
            autoFit: true,
          }),
        );
      }
      if (block.label) {
        slide.label = block.label;
        if (labelElement && labelElement.type === 'text') {
          labelElement.text = block.label.toUpperCase();
        }
      } else if (!existing) {
        slide.label = `Slide ${blockIndex + 1}`;
        if (labelElement && labelElement.type === 'text') {
          labelElement.text = '';
        }
      } else if (!slide.label.trim()) {
        slide.label = `Slide ${blockIndex + 1}`;
      }
      return slide;
    });

    applySlides(nextSlides);
    setSelectedSlideId(nextSlides[0]?.id ?? null);
    setSelectedElementId(null);
    setSlideTextMode(false);
    setSlideTextDirty(false);
    notify(`${nextSlides.length} slide${nextSlides.length === 1 ? '' : 's'} updated from text.`, 'success');
  }

  const saveLabel = canEdit
    ? saveState === 'saving'
      ? 'Saving…'
      : saveState === 'unsaved'
        ? 'Unsaved changes'
        : saveState === 'conflict'
          ? 'Conflict - reload required'
          : saveState === 'offline'
            ? 'Saved on this device - will sync'
            : saveState === 'error'
              ? 'Save failed'
              : 'All changes saved'
    : 'Read-only';

  const slideCount = currentItem?.slides.length ?? 0;

  return (
    <>
    <div className="print-sheet" aria-hidden="true">
      <h1>{service?.title}</h1>
      <p className="print-meta">{service ? `${formatDate(service.serviceDate)} at ${service.serviceTime}` : ''}</p>
      {service?.notes ? <p className="print-notes">{service.notes}</p> : null}
      {(['pre', 'warmup', 'service', 'post'] as const).map((section) => {
        const rows = items.filter((item) => item.section === section).sort((x, y) => x.position - y.position);
        if (rows.length === 0) return null;
        const label = { pre: 'Pre-service', warmup: 'Warm-up', service: 'Service', post: 'Post-service' }[section];
        return (
          <section key={section}>
            <h2>{label}</h2>
            <table>
              <thead><tr><th>#</th><th>Item</th><th>Type</th><th>Slides</th><th>Notes</th></tr></thead>
              <tbody>
                {rows.map((item, index) => (
                  <tr key={item.id}>
                    <td>{index + 1}</td>
                    <td>{item.title}</td>
                    <td>{item.type}</td>
                    <td>{item.slides.length}</td>
                    <td>{[item.notes, ...item.slides.map((slide) => slide.notes).filter(Boolean)].filter(Boolean).join(' / ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </div>
    <div className="editor-shell">
      <header className="editor-top">
        <Link to="/" className="icon-button" title="Back to services"><ArrowLeft size={19} /></Link>
        <div className="editor-title">
          <input
            className="title-input"
            value={service.title}
            onFocus={(event) => { titleFocusRef.current = event.target.value; }}
            onChange={(event) => setService({ ...service, title: event.target.value })}
            onBlur={() => {
              if (canEdit && service.title !== titleFocusRef.current) void patchService({ title: service.title });
            }}
            disabled={!canEdit}
            aria-label="Service title"
          />
          <div className="editor-subline">
            <input
              type="date"
              value={service.serviceDate}
              onChange={(event) => {
                setService({ ...service, serviceDate: event.target.value });
                void patchService({ serviceDate: event.target.value });
              }}
              disabled={!canEdit}
            />
            <input
              type="time"
              className="service-time-input"
              value={service.serviceTime}
              onChange={(event) => {
                setService({ ...service, serviceTime: event.target.value });
                void patchService({ serviceTime: event.target.value });
              }}
              disabled={!canEdit}
              title="Service start time"
            />
            <select
              value={service.status}
              onChange={(event) => {
                setService({ ...service, status: event.target.value as Service['status'] });
                void patchService({ status: event.target.value as Service['status'] });
              }}
              disabled={!canEdit}
            >
              <option value="draft">Draft</option>
              <option value="in_review">In review</option>
              <option value="ready">Ready</option>
            </select>
            {collaborators.length > 0 ? (
              <span className="presence-strip" title={collaborators.map((person) => person.name).join(', ')}>
                {collaborators.slice(0, 4).map((person) => (
                  <span className="presence-avatar" key={person.id}>{person.name.slice(0, 1).toUpperCase()}</span>
                ))}
                {collaborators.length > 1 ? <em>{collaborators.length} here</em> : <em>{collaborators[0]?.name}</em>}
              </span>
            ) : null}
            <span className={`save-state save-${saveState}`}>{saveLabel}</span>
            {service.version > (service.publishedVersion ?? 0) ? (
              <span className="unpublished-pill">Unpublished changes</span>
            ) : service.publishedVersion ? (
              <span className="published-pill">Published v{service.publishedVersion}</span>
            ) : null}
          </div>
        </div>

        <div className="editor-actions">
          <button type="button" className="button ghost comments-button" onClick={() => setCommentsOpen(true)}>
            <MessageSquare size={17} />
            Comments
            {unresolvedComments > 0 ? <span className="comment-count">{unresolvedComments}</span> : null}
          </button>
          <button type="button" className="button ghost" onClick={() => window.print()} title="Print the plan as a run sheet">
            <Printer size={16} /> Print
          </button>
          <button type="button" className="button ghost" onClick={() => void openHistory()} title="Published versions">
            <History size={17} /> History
          </button>
          {canEdit ? (
            <>
              <button type="button" className="button ghost" onClick={() => void openShare()} title="Share a read-only review link">
                <Share2 size={16} /> Share
              </button>
              <button type="button" className="button ghost" onClick={() => void openAudience()} title="Live audience lyrics and polls">
                <Users size={16} /> Audience
              </button>
              <button type="button" className="button ghost" onClick={() => void openSpotify()} title="Choose pre/post-service Spotify playlist">
                <Music2 size={16} /> Spotify
              </button>
              <button type="button" className="button ghost" onClick={() => void duplicateService()} disabled={duplicating}>
                <Copy size={16} /> {duplicating ? 'Duplicating…' : 'Duplicate'}
              </button>
              <button type="button" className="button ghost" onClick={() => void saveAsTemplate()} disabled={savingTemplate}>
                <Copy size={16} /> {savingTemplate ? 'Saving template…' : 'Template'}
              </button>
              <button type="button" className="button ghost" onClick={() => { saveErrorRef.current = false; void flushSave(); }} disabled={saveState === 'saving'}>
                <Save size={16} /> Save
              </button>
              <button type="button" className="button primary" onClick={() => setPublishOpen(true)} disabled={!currentItem}>
                <Send size={16} /> Publish
              </button>
            </>
          ) : null}
        </div>
      </header>

      {offlineMode ? (
        <div className="offline-banner">
          <span>Offline mode. Your draft is saved on this device and will sync when the server is reachable.</span>
          <button type="button" className="button small ghost" onClick={() => void syncPendingDrafts()}>
            Retry sync
          </button>
        </div>
      ) : null}

      <div className={`editor-body mobile-${mobilePanel}`}>
        <aside className="editor-left">
          <div className="editor-left-head">
            <div>
              <span className="eyebrow">Plan</span>
              <h2>Service order</h2>
            </div>
            {canEdit ? (
              <div className="editor-left-actions">
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf,.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importPresentation(file);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="icon-button"
                  title="Import PowerPoint or PDF slides (Keynote: export to PDF)"
                  onClick={() => pdfInputRef.current?.click()}
                  disabled={importingPdf}
                >
                  <Upload size={17} />
                </button>
                <button type="button" className="icon-button accent" title="Add item" onClick={() => setAddOpen(true)}>
                  <Plus size={18} />
                </button>
              </div>
            ) : null}
          </div>

          <div className="editor-left-tabs">
            <button type="button" className={leftTab === 'plan' ? 'active' : ''} onClick={() => setLeftTab('plan')}>
              Plan
            </button>
            <button type="button" className={leftTab === 'media' ? 'active' : ''} onClick={() => setLeftTab('media')}>
              Media bank
            </button>
          </div>

          {leftTab === 'media' ? (
            <div className="media-bank">
              <div className="media-bank-head">
                <strong>Drag a background</strong>
                <span>Drop on the canvas or a slide to set that slide. Drop on a service item to cover its whole slide group.</span>
              </div>
              <div className="search-box">
                <input
                  value={mediaBankSearch}
                  onChange={(event) => setMediaBankSearch(event.target.value)}
                  placeholder="Search media"
                />
              </div>
              <div className="media-bank-filter">
                <select value={mediaBankKind} onChange={(event) => setMediaBankKind(event.target.value as typeof mediaBankKind)}>
                  <option value="all">Images & video</option>
                  <option value="image">Images</option>
                  <option value="video">Videos</option>
                </select>
                <span>{mediaBankItems.length} files</span>
              </div>
              <div className="media-bank-grid">
                {mediaBankItems.map((item) => (
                  <div
                    className="media-bank-card"
                    key={item.id}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData('application/x-anthem-media', item.id);
                      event.dataTransfer.setData('text/plain', item.id);
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    title={`Drag ${item.originalName} onto a slide or item`}
                  >
                    <div className="media-bank-thumb">
                      {item.kind === 'image' || item.thumbFilename ? (
                        <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                      ) : (
                        <span>Video</span>
                      )}
                      {item.kind === 'video' ? <em>Video</em> : null}
                    </div>
                    <strong>{item.originalName}</strong>
                  </div>
                ))}
                {mediaBankItems.length === 0 ? <p className="empty-inline">No matching media.</p> : null}
              </div>
            </div>
          ) : (
            <>
          <div className="item-list">
            {sortedItems.length === 0 ? (
              <div className="empty-inline">Add a song, scripture, media, or blank slides to begin.</div>
            ) : (
              sortedItems.map((item) => (
                <div
                  className={item.id === currentItem?.id ? 'item-row active' : 'item-row'}
                  key={item.id}
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes('application/x-anthem-media')) event.preventDefault();
                  }}
                  onDrop={(event) => handleItemDrop(event, item)}
                >
                  <button type="button" className="item-main" onClick={() => chooseItem(item)}>
                    <span className="item-icon">{itemIcon(item.type)}</span>
                    <span className="item-copy">
                      <strong>{item.title}</strong>
                      <span>
                        {item.section === 'service' ? '' : `${item.section} · `}
                        {item.type}
                        {item.slides.length ? ` · ${item.slides.length} slide${item.slides.length === 1 ? '' : 's'}` : ''}
                      </span>
                    </span>
                  </button>
                  {canEdit ? (
                    <div className="item-actions">
                      {item.sourceId && (item.type === 'song' || item.type === 'media') ? (
                        <button
                          type="button"
                          className="tiny-button"
                          title="Refresh slides from the library"
                          onClick={() => void refreshItem(item)}
                          disabled={refreshingId === item.id}
                        >
                          <RefreshCw size={13} className={refreshingId === item.id ? 'spin' : ''} />
                        </button>
                      ) : null}
                      <button type="button" className="tiny-button" title="Move up" onClick={() => void moveItem(item, -1)} disabled={item.id === sortedItems[0]?.id}>
                        <ChevronUp size={13} />
                      </button>
                      <button type="button" className="tiny-button" title="Move down" onClick={() => void moveItem(item, 1)} disabled={item.id === sortedItems[sortedItems.length - 1]?.id}>
                        <ChevronDown size={13} />
                      </button>
                      <button type="button" className="tiny-button danger" title="Remove" onClick={() => void removeItem(item)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="service-notes">
            <label className="field-label">Service notes</label>
            <textarea
              value={service.notes}
              onFocus={(event) => { notesFocusRef.current = event.target.value; }}
              onChange={(event) => setService({ ...service, notes: event.target.value })}
              onBlur={() => {
                if (canEdit && service.notes !== notesFocusRef.current) void patchService({ notes: service.notes });
              }}
              rows={4}
              placeholder="Notes for the team…"
              disabled={!canEdit}
            />
          </div>
            </>
          )}
        </aside>

        <main className="editor-center">
          {!currentItem ? (
            <div className="editor-empty">
              <div className="empty-state">
                <h2>Start the service</h2>
                <p>Add a song, scripture, media, or a blank slide deck. Everything is editable here.</p>
                {canEdit ? (
                  <button type="button" className="button primary" onClick={() => setAddOpen(true)}>
                    <Plus size={17} /> Add the first item
                  </button>
                ) : null}
              </div>
            </div>
          ) : currentItem.type === 'note' ? (
            <div className="note-editor">
              <span className="eyebrow">Production note</span>
              <input
                value={currentItem.title}
                onChange={(event) => updateItemFields({ title: event.target.value })}
                disabled={!canEdit}
              />
              <textarea
                value={currentItem.notes}
                onChange={(event) => updateItemFields({ notes: event.target.value })}
                rows={16}
                placeholder="Notes for the team…"
                disabled={!canEdit}
              />
            </div>
          ) : (
            <>
              {saveState === 'conflict' ? (
                <div className="conflict-banner">
                  <span>This item changed somewhere else. Reload the latest version before editing further.</span>
                  <button type="button" className="button small" onClick={() => void reloadItem()}>Reload</button>
                </div>
              ) : saveState === 'error' ? (
                <div className="conflict-banner">
                  <span>We could not save your last change.</span>
                  <button type="button" className="button small" onClick={() => { saveErrorRef.current = false; void flushSave(); }}>Retry save</button>
                </div>
              ) : null}

              {currentItem.type === 'song' && currentItem.slides.length > 0 ? (
                <details className="item-arrangement" open>
                  <summary>
                    Arrangement · {itemArrangements(currentItem).find((entry) => entry.id === itemArrangementId(currentItem))?.name ?? 'Default'}
                  </summary>
                  <ArrangementEditor
                    compact
                    groups={itemGroups(currentItem)}
                    arrangements={itemArrangements(currentItem)}
                    activeId={itemArrangementId(currentItem)}
                    order={currentGroupOrder(currentItem.slides, itemGroups(currentItem))}
                    readOnly={!canEdit}
                    onOrder={(order) => applyItemArrangement(order)}
                    onSwitch={(id) => {
                      const target = itemArrangements(currentItem).find((entry) => entry.id === id);
                      if (target) applyItemArrangement(target.order, id);
                    }}
                    onCreate={(name, order) => applyItemArrangement(order, newId(), name)}
                    onRename={(id, name) =>
                      updateItemFields({
                        meta: { ...currentItem.meta, arrangements: itemArrangements(currentItem).map((entry) => (entry.id === id ? { ...entry, name } : entry)) },
                      })
                    }
                    onDelete={(id) => {
                      const remaining = itemArrangements(currentItem).filter((entry) => entry.id !== id);
                      const next = remaining[0];
                      if (next) applyItemArrangement(next.order, next.id, undefined, remaining);
                    }}
                  />
                  {typeof currentItem.meta?.songId === 'string' && canEdit ? (
                    <button type="button" className="button small ghost" onClick={() => void saveArrangementsToSong()}>
                      Save arrangements to the song library
                    </button>
                  ) : null}
                </details>
              ) : null}

              <div className="canvas-toolbar">
                <div className="tool-group">
                  <button
                    type="button"
                    className={!slideTextMode ? 'tool-button active' : 'tool-button'}
                    onClick={() => setSlideTextMode(false)}
                  >
                    Design
                  </button>
                  <button
                    type="button"
                    className={slideTextMode ? 'tool-button active' : 'tool-button'}
                    onClick={openPlainTextMode}
                  >
                    Text
                  </button>
                </div>
                <div className="tool-group">
                  <button type="button" className="tool-button" onClick={addText} disabled={!canEdit || !currentSlide || slideTextMode} title="Add text">
                    <Type size={16} /> Text
                  </button>
                  <button type="button" className="tool-button" onClick={() => setPicker('new-image')} disabled={!canEdit || !currentSlide} title="Add image">
                    <ImageIcon size={16} /> Image
                  </button>
                  <button type="button" className="tool-button" onClick={addShape} disabled={!canEdit || !currentSlide} title="Add shape">
                    <Square size={16} /> Shape
                  </button>
                </div>
                {currentItem.slides.length > 0 && slideStyles.length > 0 ? (
                  <div className="tool-group" title="Apply a saved theme or template">
                    <span className="tool-inline">Style</span>
                    <select value={styleChoice} onChange={(event) => setStyleChoice(event.target.value)} disabled={!canEdit}>
                      <optgroup label="Themes">
                        {slideStyles.filter((style) => style.kind === 'theme').map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
                      </optgroup>
                      {slideStyles.some((style) => style.kind === 'template') ? (
                        <optgroup label="Templates (keep background)">
                          {slideStyles.filter((style) => style.kind === 'template').map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
                        </optgroup>
                      ) : null}
                    </select>
                    <select value={styleScope} onChange={(event) => setStyleScope(event.target.value as typeof styleScope)} disabled={!canEdit}>
                      <option value="slide">to this slide</option>
                      <option value="item">to this item</option>
                      <option value="service">to the whole service</option>
                    </select>
                    <button
                      type="button"
                      className="tool-button"
                      disabled={!canEdit || !styleChoice}
                      onClick={() => {
                        if (styleScope === 'service' && !window.confirm('Apply this style to every item in the service?')) return;
                        void applyStyle(styleChoice, styleScope);
                      }}
                    >
                      Apply
                    </button>
                  </div>
                ) : null}
                {currentItem.slides.length > 0 ? (
                  <div className="tool-group" title="One background for every slide in this item. A slide's own background still wins.">
                    <span className="tool-inline">Item background</span>
                    <button
                      type="button"
                      className={itemBackground(currentItem.meta)?.type === 'media' ? 'tool-button active' : 'tool-button'}
                      onClick={() => setPicker('item-background')}
                      disabled={!canEdit}
                    >
                      <ImageIcon size={14} /> Media
                    </button>
                    <input
                      type="color"
                      className="tool-color"
                      value={itemBackground(currentItem.meta)?.type === 'color' ? (itemBackground(currentItem.meta) as { color: string }).color : '#0b1020'}
                      onChange={(event) => setItemBackground({ type: 'color', color: event.target.value })}
                      disabled={!canEdit}
                      title="Background color for the whole item"
                    />
                    {itemBackground(currentItem.meta) ? (
                      <button type="button" className="tool-button" onClick={() => setItemBackground(null)} disabled={!canEdit} title="Remove the item background">
                        Clear
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {currentItem.type === 'scripture' && currentSlide ? (
                  <div className="tool-group" title="Split the passage into slides of this many lines. Changing the size reflows it.">
                    <label className="tool-inline">
                      Lines
                      <select
                        value={typeof currentItem.meta?.linesPerSlide === 'number' ? currentItem.meta.linesPerSlide : 0}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (value > 0) reflowCurrentScripture(value);
                          else updateItemFields({ meta: { ...currentItem.meta, linesPerSlide: 0 } });
                        }}
                        disabled={!canEdit}
                      >
                        <option value={0}>Free</option>
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="tool-inline">
                      Size
                      <input
                        type="number"
                        min={20}
                        max={200}
                        step={2}
                        value={scriptureTextElement(currentSlide)?.fontSize ?? 72}
                        onChange={(event) => {
                          const size = Math.max(20, Math.min(200, Number(event.target.value) || 72));
                          const lines = typeof currentItem.meta?.linesPerSlide === 'number' && currentItem.meta.linesPerSlide > 0 ? currentItem.meta.linesPerSlide : 0;
                          if (lines > 0) reflowCurrentScripture(lines, size);
                          else {
                            const element = scriptureTextElement(currentSlide);
                            if (element) updateElement(element.id, { fontSize: size });
                          }
                        }}
                        disabled={!canEdit}
                        style={{ width: 60 }}
                      />
                    </label>
                  </div>
                ) : null}
                <div className="tool-group">
                  <button
                    type="button"
                    className={showGrid ? 'tool-button active' : 'tool-button'}
                    onClick={toggleGrid}
                    title="Show grid"
                  >
                    Grid
                  </button>
                  <button
                    type="button"
                    className={snapToGrid ? 'tool-button active' : 'tool-button'}
                    onClick={toggleSnap}
                    title="Snap to 10px grid"
                  >
                    Snap
                  </button>
                </div>
                <div className="tool-group">
                  <button type="button" className="icon-button" title="Undo" onClick={undo} disabled={!canEdit || !historyAvailable}>
                    <Undo2 size={16} />
                  </button>
                  <button type="button" className="icon-button" title="Redo" onClick={redo} disabled={!canEdit || !redoAvailable}>
                    <Redo2 size={16} />
                  </button>
                </div>
                {slideTextMode ? (
                  <div className="tool-group">
                    <button type="button" className="tool-button active" onClick={applyPlainTextMode} disabled={!canEdit}>
                      Apply text
                    </button>
                    {slideTextDirty ? <span className="plain-text-dirty">Unsaved text</span> : null}
                  </div>
                ) : null}
                <div className="tool-group canvas-meta">
                  <select
                    className="section-select"
                    value={currentItem.section}
                    onChange={(event) => updateItemFields({ section: event.target.value as ServiceItem['section'] })}
                    disabled={!canEdit}
                    title="Service section"
                  >
                    <option value="pre">Pre-service</option>
                    <option value="warmup">Warm-up</option>
                    <option value="service">Service</option>
                    <option value="post">Post-service</option>
                  </select>
                  <input
                    className="item-title-input"
                    value={currentItem.title}
                    onChange={(event) => updateItemFields({ title: event.target.value })}
                    disabled={!canEdit}
                    aria-label="Item title"
                  />
                  <span>{currentSlide?.label || `Slide ${Math.max(1, (currentItem.slides.findIndex((slide) => slide.id === currentSlide?.id) ?? 0) + 1)}`}</span>
                  <span className="muted">{slideCount} total</span>
                </div>
              </div>

              {slideTextMode ? (
                <div className="plain-text-editor">
                  <div className="plain-text-head">
                    <div>
                      <strong>{currentItem.type === 'song' ? 'Lyrics and slide breaks' : 'Plain-text slide editor'}</strong>
                      {currentItem.type === 'song' ? (
                        <span>
                          Each song component appears once, starting with its label like <code>[Verse 1]</code>. A blank
                          line starts a new slide. The order the song plays in is set in the Arrangement above, not here.
                          Removing a component here deletes it from this item.
                        </span>
                      ) : (
                        <span>
                          Separate slides with a blank line or a line containing <code>//</code>. Add a label with
                          <code>[Verse 1]</code> or <code>// Verse 1</code>. Design, images, and backgrounds are kept when
                          the slide count matches.
                        </span>
                      )}
                    </div>
                    <button type="button" className="button primary" onClick={applyPlainTextMode} disabled={!canEdit}>
                      Apply to slides
                    </button>
                  </div>
                  <textarea
                    value={slideTextDraft}
                    onChange={(event) => {
                      setSlideTextDraft(event.target.value);
                      setSlideTextDirty(true);
                    }}
                    spellCheck
                    placeholder={'[Verse 1]\nWrite the first slide here.\n\n[Chorus]\n// or use a marker\nWrite the next slide here.'}
                  />
                </div>
              ) : (
                <>
                  <div
                    className="canvas-stage"
                    onDragOver={(event) => {
                      if (event.dataTransfer.types.includes('application/x-anthem-media')) event.preventDefault();
                    }}
                    onDrop={handleSlideDrop}
                  >
                    {currentSlide ? (
                      <SlideCanvas
                        slide={displaySlide(currentSlide)}
                        selectedIds={selectedElementIds}
                        showGrid={showGrid}
                        snapToGrid={snapToGrid}
                        variables={{
                          clock: new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
                          date: new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
                          service: service.title,
                          item: currentItem.title,
                          slide: currentSlide?.label ?? '',
                          index: Math.max(1, (currentItem.slides.findIndex((slide) => slide.id === currentSlide?.id) ?? 0) + 1),
                          total: currentItem.slides.length,
                        }}
                        onSelect={selectElement}
                        onChangeElement={updateElement}
                        onChangeElements={updateElements}
                        onBeginChange={() => pushHistory(true)}
                        resolveMedia={resolveMedia}
                        resolveMediaKind={resolveMediaKind}
                        mediaTrim={mediaTrim}
                        readOnly={!canEdit || saveState === 'conflict'}
                      />
                    ) : (
                      <div className="empty-inline">This item has no slides yet. Add one below.</div>
                    )}
                  </div>

                  <Filmstrip
                    slides={currentItem.slides.map(displaySlide)}
                    selectedId={currentSlide?.id ?? null}
                    readOnly={!canEdit}
                    onSelect={(slideId) => {
                      setSelectedSlideId(slideId);
                      setSelectedElementId(null);
                    }}
                    onAdd={addSlide}
                    onDuplicate={duplicateSlide}
                    onDelete={deleteSlide}
                    onMove={moveSlide}
                    onDropMedia={handleFilmstripDrop}
                    resolveMedia={resolveMedia}
                    resolveMediaKind={resolveMediaKind}
                  />
                </>
              )}
            </>
          )}
        </main>

        <aside className="editor-right">
          {currentItem && currentItem.type !== 'note' && currentSlide ? (
            <Inspector
              slide={currentSlide}
              element={selectedElement}
              selectedElements={selectedElements}
              media={media}
              fonts={customFonts}
              readOnly={!canEdit || saveState === 'conflict'}
              onSlideChange={updateSlide}
              onElementChange={(patch) => {
                if (selectedElement) updateElement(selectedElement.id, patch);
              }}
              onDeleteElement={deleteElement}
              onDuplicateElement={duplicateElement}
              onAlignSelection={alignSelection}
              onDistributeSelection={distributeSelection}
              onDeleteSelection={deleteSelectedElements}
              onDuplicateSelection={duplicateSelectedElements}
              onGroupSelection={groupSelection}
              onUngroupSelection={ungroupSelection}
              onMoveLayer={moveLayer}
              onChooseImage={() => setPicker('image')}
              onChooseBackground={() => setPicker('background')}
              onApplyTheme={applyTheme}
            />
          ) : (
            <div className="inspector-empty">
              <Type size={22} />
              <h3>{currentItem?.type === 'note' ? 'Production note' : 'Select a slide'}</h3>
              <p>{currentItem?.type === 'note' ? 'Notes are visible to the team and stage display.' : 'Choose a slide to design it.'}</p>
            </div>
          )}
        </aside>
      </div>

      <nav className="editor-mobile-tabs">
        <button type="button" className={mobilePanel === 'items' ? 'active' : ''} onClick={() => setMobilePanel('items')}>
          <Music2 size={16} /> Plan
        </button>
        <button type="button" className={mobilePanel === 'canvas' ? 'active' : ''} onClick={() => setMobilePanel('canvas')}>
          <Square size={16} /> Canvas
        </button>
        <button type="button" className={mobilePanel === 'inspector' ? 'active' : ''} onClick={() => setMobilePanel('inspector')}>
          <SlidersHorizontal size={16} /> Design
        </button>
      </nav>

      <CommentsPanel
        open={commentsOpen}
        serviceId={service.id}
        itemId={currentItem?.id ?? null}
        itemTitle={currentItem?.title ?? ''}
        comments={comments}
        onClose={() => setCommentsOpen(false)}
        onAdded={(comment) => setComments((current) => [...current, comment])}
        onResolved={(commentId, resolved) =>
          setComments((current) => current.map((comment) => (comment.id === commentId ? { ...comment, resolved } : comment)))
        }
      />

      <AddItemDialog
        open={addOpen}
        serviceId={service.id}
        onClose={() => setAddOpen(false)}
        onAdded={(item, updatedService) => {
          const next = sortItems([...items, item]);
          setItems(next);
          setService(updatedService);
          setSelectedItemId(item.id);
          setSelectedSlideId(item.slides[0]?.id ?? null);
          setSelectedElementId(null);
          pastRef.current = [];
          futureRef.current = [];
          setHistoryVersion((value) => value + 1);
        }}
      />

      <MediaPicker
        open={Boolean(picker)}
        media={media}
        filter={picker === 'background' || picker === 'item-background' ? 'any' : 'image'}
        title={picker === 'item-background' ? 'Choose a background for this whole item' : picker === 'background' ? 'Choose a background' : 'Choose an image'}
        onSelect={handlePickedMedia}
        onClose={() => setPicker(null)}
      />

      <Modal
        open={publishOpen}
        title="Publish to the booth"
        onClose={() => setPublishOpen(false)}
        footer={
          <>
            <button type="button" className="button ghost" onClick={() => setPublishOpen(false)}>Cancel</button>
            <button type="button" className="button primary" onClick={() => void publish()} disabled={publishing}>
              {publishing ? 'Publishing…' : 'Publish service'}
            </button>
          </>
        }
      >
        <div className="ready-checklist-head">
          <div>
            <span className="eyebrow">Before publishing</span>
            <h3>Ready check</h3>
          </div>
          <span className="muted">
            {READY_CHECKS.filter((check) => service.checklist?.[check.id]).length} / {READY_CHECKS.length}
          </span>
        </div>
        <div className="ready-checklist">
          {READY_CHECKS.map((check) => {
            const checked = Boolean(service.checklist?.[check.id]);
            return (
              <button
                type="button"
                key={check.id}
                className={checked ? 'ready-check checked' : 'ready-check'}
                onClick={() => toggleReadyCheck(check.id)}
                disabled={!canEdit}
              >
                <span className="ready-check-box">{checked ? <Check size={13} /> : null}</span>
                <span>{check.label}</span>
              </button>
            );
          })}
        </div>

        <div className="signoff-head">
          <div>
            <span className="eyebrow">Team</span>
            <h3>Sign-off</h3>
          </div>
          <span className="muted">{approvals.length} approved</span>
        </div>
        <div className="signoff-list">
          {approvals.length === 0 ? (
            <p className="muted">No one has signed off on this service yet.</p>
          ) : (
            approvals.map((approval) => (
              <div className="signoff-row" key={approval.userId}>
                <span className="signoff-check">✓</span>
                <strong>{approval.userName}</strong>
                <span>{formatDateTime(approval.createdAt)}</span>
              </div>
            ))
          )}
          <button type="button" className="button small ghost" onClick={() => void toggleApproval()}>
            {approvals.some((approval) => approval.userId === user?.id) ? 'Remove my sign-off' : 'Approve this service'}
          </button>
        </div>

        <div className="publish-summary">
          <div className="publish-row"><span>Service</span><strong>{service.title}</strong></div>
          <div className="publish-row"><span>Date</span><strong>{formatDate(service.serviceDate, 'long')}</strong></div>
          <div className="publish-row"><span>Items</span><strong>{sortedItems.length}</strong></div>
          <div className="publish-row"><span>Slides</span><strong>{sortedItems.reduce((total, item) => total + item.slides.length, 0)}</strong></div>
          <div className="publish-row"><span>Unresolved comments</span><strong>{unresolvedComments}</strong></div>
        </div>
        <p className="muted">
          Publishing creates a frozen snapshot for the presentation app. Editing after publishing creates a new draft;
          the booth will show an update until you publish again.
        </p>
      </Modal>

      <Modal
        open={compareOpen}
        title={compareSnapshot ? `Compare v${compareSnapshot.version} with current` : 'Compare version'}
        onClose={() => setCompareOpen(false)}
        footer={<button type="button" className="button primary" onClick={() => setCompareOpen(false)}>Done</button>}
        wide
      >
        {compareSnapshot ? (
          <VersionCompare
            snapshot={compareSnapshot}
            currentService={service}
            currentItems={items}
          />
        ) : (
          <Spinner label="Loading version…" />
        )}
      </Modal>

      <Modal
        open={spotifyOpen}
        title="Spotify pre/post-service playlist"
        onClose={() => setSpotifyOpen(false)}
        footer={<button type="button" className="button primary" onClick={() => setSpotifyOpen(false)}>Done</button>}
      >
        {spotifyBusy ? (
          <Spinner label="Loading Spotify." />
        ) : !spotifyStatus?.configured ? (
          <p className="muted">Add Spotify app credentials in Settings first.</p>
        ) : !spotifyStatus.connected ? (
          <p className="muted">Connect Spotify in Settings, then choose a playlist here.</p>
        ) : (
          <div className="form-stack">
            <p className="muted">
              This playlist starts automatically during the pre-service and post-service slide loops, and pauses when
              the service starts.
            </p>
            <div className="spotify-current">
              <strong>Current playlist:</strong>{' '}
              {service.spotifyPlaylistName || 'None selected'}
              {service.spotifyPlaylistId ? (
                <button type="button" className="button small ghost" onClick={() => void clearSpotifyPlaylist()}>
                  Clear
                </button>
              ) : null}
            </div>
            <div className="search-box">
              <input
                value={spotifySearch}
                onChange={(event) => setSpotifySearch(event.target.value)}
                placeholder="Search your Spotify playlists"
              />
            </div>
            <div className="spotify-playlist-list">
              {spotifyPlaylists
                .filter((playlist) => playlist.name.toLowerCase().includes(spotifySearch.trim().toLowerCase()))
                .map((playlist) => (
                  <button
                    type="button"
                    className={playlist.id === service.spotifyPlaylistId ? 'spotify-playlist active' : 'spotify-playlist'}
                    key={playlist.id}
                    onClick={() => void chooseSpotifyPlaylist(playlist)}
                  >
                    <span>
                      <strong>{playlist.name}</strong>
                      <em>{playlist.owner} · {playlist.tracks} tracks</em>
                    </span>
                    <span>{playlist.id === service.spotifyPlaylistId ? 'Selected' : 'Choose'}</span>
                  </button>
                ))}
              {spotifyPlaylists.length === 0 ? <p className="empty-inline">No playlists found.</p> : null}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={audienceOpen}
        title="Live audience"
        onClose={() => setAudienceOpen(false)}
        footer={<button type="button" className="button primary" onClick={() => setAudienceOpen(false)}>Done</button>}
      >
        <p className="muted">
          Share a live page for phones: current and next lyrics follow the presenter, and the room can vote in polls.
          No account is required.
        </p>
        {audienceLoading ? (
          <Spinner label="Loading audience session." />
        ) : !audienceToken ? (
          <button type="button" className="button primary" onClick={() => void startAudience()} disabled={audienceBusy}>
            {audienceBusy ? 'Starting…' : 'Start audience link'}
          </button>
        ) : (
          <div className="form-stack">
            <div className="reset-link-row">
              <input readOnly value={audienceUrl} />
              <button
                type="button"
                className="button small primary"
                onClick={() => void navigator.clipboard.writeText(audienceUrl).then(() => notify('Audience link copied.', 'success'))}
              >
                Copy
              </button>
              <a className="button small ghost" href={audienceUrl} target="_blank" rel="noreferrer">Open</a>
              <button
                type="button"
                className="button small danger"
                onClick={async () => {
                  await api(`/api/services/${serviceId}/audience-session`, { method: 'DELETE' }).catch(() => undefined);
                  await loadAudience();
                  notify('Audience link closed.', 'success');
                }}
              >
                Stop
              </button>
            </div>
            <form className="form-stack audience-poll-form" onSubmit={createAudiencePoll}>
              <Field label="Poll question">
                <input value={audienceQuestion} onChange={(event) => setAudienceQuestion(event.target.value)} placeholder="Which song should we sing next?" />
              </Field>
              <Field label="Choices" hint="One choice per line.">
                <textarea value={audienceOptions} onChange={(event) => setAudienceOptions(event.target.value)} rows={3} />
              </Field>
              <button type="submit" className="button primary align-self-start" disabled={audienceBusy}>
                {audienceBusy ? 'Starting…' : 'Start poll'}
              </button>
            </form>
            <div className="button-row">
              <button type="button" className="button small ghost" onClick={() => void loadAudience()}>
                Refresh results
              </button>
            </div>
            <div className="audience-poll-list">
              <div className="audience-poll-head">
                <strong>Messages from phones</strong>
                <a className="button small ghost" href={`/api/services/${serviceId}/audience/submissions?format=csv`}>Download CSV</a>
              </div>
              {audienceMessages.length === 0 ? <p className="empty-inline">Prayer requests, connection cards and questions will appear here.</p> : null}
              {audienceMessages.map((item) => (
                <div className="audience-poll-card" key={item.id} style={item.handled ? { opacity: 0.55 } : undefined}>
                  <div className="audience-poll-head">
                    <strong>{{ prayer: 'Prayer request', connect: 'Connection card', question: 'Question' }[item.kind] ?? item.kind}{item.name ? ` · ${item.name}` : ''}</strong>
                    <span>{formatDateTime(item.createdAt)}</span>
                  </div>
                  {item.contact ? <em>{item.contact}</em> : null}
                  {item.message ? <p>{item.message}</p> : null}
                  <button type="button" className="button small ghost" onClick={() => void setMessageHandled(item.id, !item.handled)}>
                    {item.handled ? 'Mark new' : 'Mark handled'}
                  </button>
                </div>
              ))}
            </div>
            {audiencePolls.length === 0 ? (
              <p className="empty-inline">No polls yet.</p>
            ) : (
              <div className="audience-poll-list">
                {audiencePolls.map((poll) => (
                  <div className={poll.active ? 'audience-poll-card active' : 'audience-poll-card'} key={poll.id}>
                    <div className="audience-poll-head">
                      <strong>{poll.question}</strong>
                      <span>{poll.active ? 'Live' : 'Closed'} · {poll.total} vote{poll.total === 1 ? '' : 's'}</span>
                    </div>
                    {poll.options.map((option, index) => {
                      const count = poll.counts[index] ?? 0;
                      const percent = poll.total > 0 ? Math.round((count / poll.total) * 100) : 0;
                      return (
                        <div className="audience-poll-result" key={option}>
                          <span>{option}</span>
                          <div><i style={{ width: `${percent}%` }} /></div>
                          <em>{percent}% ({count})</em>
                        </div>
                      );
                    })}
                    {poll.active ? (
                      <button type="button" className="button small ghost" onClick={() => void closeAudiencePoll(poll.id)}>
                        Close poll
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={shareOpen}
        title="Share for review"
        onClose={() => setShareOpen(false)}
        footer={<button type="button" className="button primary" onClick={() => setShareOpen(false)}>Done</button>}
      >
        <p className="muted">
          Anyone with this link can view the plan, lyrics, and slides without signing in. They cannot edit or present.
          Turn the link off when the review is finished.
        </p>
        {shareLoading ? (
          <Spinner label="Loading share link…" />
        ) : shareToken ? (
          <div className="share-box">
            <div className="share-link-row">
              <Link2 size={16} />
              <code>{`${window.location.origin}/share/${shareToken}`}</code>
              <button type="button" className="button small primary" onClick={copyShareLink}>
                Copy
              </button>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="button small ghost"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(`${window.location.origin}/signage/${shareToken}`)
                    .then(() => notify('Lobby signage link copied.', 'success'))
                    .catch(() => notify('Could not copy the signage link.', 'error'));
                }}
              >
                Copy lobby signage link
              </button>
              <button type="button" className="button small ghost" onClick={() => void createShareLink(true)} disabled={shareBusy}>
                Replace link
              </button>
              <button type="button" className="button small danger" onClick={() => void revokeShareLink()} disabled={shareBusy}>
                Turn off sharing
              </button>
            </div>
            <p className="muted">
              Lobby signage loops the published slides fullscreen. Add <code>?interval=15</code> to change the slide
              delay or <code>?clock=0</code> to hide the clock.
            </p>
          </div>
        ) : (
          <button type="button" className="button primary align-self-start" onClick={() => void createShareLink(false)} disabled={shareBusy}>
            <Share2 size={16} /> {shareBusy ? 'Creating…' : 'Create share link'}
          </button>
        )}
      </Modal>

      <Modal
        open={historyOpen}
        title="Published versions"
        onClose={() => setHistoryOpen(false)}
        wide
      >
        <p className="muted">
          Every publish keeps a frozen copy. Restoring a version replaces the current draft; publish again to send it
          to the booth.
        </p>
        {versionsLoading ? (
          <Spinner label="Loading versions…" />
        ) : versions.length === 0 ? (
          <p className="empty-inline">This service has not been published yet.</p>
        ) : (
          <div className="version-list">
            {versions.map((version) => (
              <div className="version-row" key={version.id}>
                <div className="version-number">v{version.version}</div>
                <div className="version-copy">
                  <strong>
                    {version.itemCount} item{version.itemCount === 1 ? '' : 's'} · {version.slideCount} slide
                    {version.slideCount === 1 ? '' : 's'}
                  </strong>
                  <span>{formatDateTime(version.createdAt)}</span>
                </div>
                {service.publishedVersion === version.version ? (
                  <span className="published-pill">In booth</span>
                ) : null}
                <button
                  type="button"
                  className="button small ghost"
                  onClick={() => void openCompare(version.version)}
                  disabled={comparingVersion !== null}
                >
                  {comparingVersion === version.version ? 'Comparing…' : 'Compare'}
                </button>
                {canEdit ? (
                  <button
                    type="button"
                    className="button small ghost"
                    onClick={() => void restoreVersion(version.id, version.version)}
                    disabled={restoringId !== null}
                  >
                    {restoringId === version.id ? 'Restoring…' : 'Restore'}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
    </>
  );
}

function VersionCompare({
  snapshot,
  currentService,
  currentItems,
}: {
  snapshot: Snapshot;
  currentService: Service;
  currentItems: ServiceItem[];
}) {
  const before = snapshot.payload.items;
  const after = currentItems;
  const keyFor = (item: ServiceItem) => `${item.section}|${item.type}|${item.title}`;
  const beforeByKey = new Map(before.map((item) => [keyFor(item), item]));
  const afterByKey = new Map(after.map((item) => [keyFor(item), item]));
  const keys = [...new Set([...beforeByKey.keys(), ...afterByKey.keys()])];
  const rows = keys
    .map((key) => {
      const oldItem = beforeByKey.get(key);
      const newItem = afterByKey.get(key);
      if (!oldItem && newItem) return { key, status: 'added' as const, item: newItem, oldSlides: 0, newSlides: newItem.slides.length };
      if (oldItem && !newItem) return { key, status: 'removed' as const, item: oldItem, oldSlides: oldItem.slides.length, newSlides: 0 };
      if (!oldItem || !newItem) return null;
      const changed =
        JSON.stringify(oldItem.slides) !== JSON.stringify(newItem.slides) ||
        oldItem.notes !== newItem.notes;
      return {
        key,
        status: changed ? ('changed' as const) : ('same' as const),
        item: newItem,
        oldSlides: oldItem.slides.length,
        newSlides: newItem.slides.length,
      };
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .sort((a, b) => {
      const rank = { added: 0, removed: 1, changed: 2, same: 3 };
      return rank[a.status] - rank[b.status] || a.item.title.localeCompare(b.item.title);
    });

  const counts = {
    added: rows.filter((row) => row.status === 'added').length,
    removed: rows.filter((row) => row.status === 'removed').length,
    changed: rows.filter((row) => row.status === 'changed').length,
    same: rows.filter((row) => row.status === 'same').length,
  };
  const notesChanged = (snapshot.payload.service.notes ?? '') !== (currentService.notes ?? '');
  const dateChanged =
    snapshot.payload.service.serviceDate !== currentService.serviceDate ||
    snapshot.payload.service.serviceTime !== currentService.serviceTime;

  return (
    <div className="version-compare">
      <div className="version-compare-summary">
        <span><strong>{counts.added}</strong> added</span>
        <span><strong>{counts.removed}</strong> removed</span>
        <span><strong>{counts.changed}</strong> changed</span>
        <span><strong>{counts.same}</strong> unchanged</span>
        <span>{before.reduce((total, item) => total + item.slides.length, 0)} → {after.reduce((total, item) => total + item.slides.length, 0)} slides</span>
      </div>
      {notesChanged ? (
        <div className="version-compare-note">
          <strong>Service notes changed</strong>
          <p>{snapshot.payload.service.notes || 'No notes in the published version.'}</p>
        </div>
      ) : null}
      {dateChanged ? (
        <div className="version-compare-note">
          <strong>Date or time changed</strong>
          <p>
            {snapshot.payload.service.serviceDate} {snapshot.payload.service.serviceTime || ''} → {currentService.serviceDate}{' '}
            {currentService.serviceTime || ''}
          </p>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className="empty-inline">No item differences.</p>
      ) : (
        <div className="version-compare-list">
          {rows.map((row) => (
            <div className={`version-compare-row ${row.status}`} key={row.key}>
              <span className={`version-compare-status ${row.status}`}>{row.status}</span>
              <div>
                <strong>{row.item.title}</strong>
                <span>{row.item.section} · {row.item.type} · {row.item.slides.length} slide{row.item.slides.length === 1 ? '' : 's'}</span>
              </div>
              <span className="version-compare-count">{row.oldSlides} → {row.newSlides}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function sortItems(items: ServiceItem[]): ServiceItem[] {
  return items.slice().sort((a, b) => a.position - b.position);
}

function itemIcon(type: ServiceItem['type']) {
  if (type === 'song') return <Music2 size={16} />;
  if (type === 'scripture') return <FileText size={16} />;
  if (type === 'media') return <Film size={16} />;
  if (type === 'note') return <StickyNote size={16} />;
  return <Type size={16} />;
}

function cloneSlide(slide: Slide): Slide {
  const copy = structuredClone(slide);
  copy.id = newId();
  copy.elements = copy.elements.map((element) => ({ ...element, id: newId() }));
  return copy;
}

function contrastingText(slide: Slide): string {
  if (slide.background.type !== 'color') return '#ffffff';
  const hex = slide.background.color.replace('#', '');
  if (hex.length !== 6) return '#ffffff';
  const value = Number.parseInt(hex, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.6 ? '#0f172a' : '#ffffff';
}
