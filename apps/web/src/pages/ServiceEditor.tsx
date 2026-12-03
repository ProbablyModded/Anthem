import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlignLeft,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownRight,
  Ellipsis,
  Film,
  FileText,
  FileUp,
  Grid3x3,
  History,
  Image as ImageIcon,
  LayoutTemplate,
  Magnet,
  Maximize,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  ZoomIn,
  ZoomOut,
  Shapes,
  Wallpaper,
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
  Clock,
  ListOrdered,
  ChevronRight,
  Settings2,
  Video,
  X,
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
  DefaultContentTemplates,
  SlideStyle,
  TextElement,
  ServiceSection,
  ServiceSectionsConfig,
} from '@anthem/shared';
import {
  createImageElement,
  createShapeElement,
  createSlide,
  createTextElement,
  getTheme,
  newId,
  mergeServiceItem,
  personColor,
  reflowScriptureSlides,
  resolveSlideBackgrounds,
  slideInheritsBackground,
  arrangeSongSlides,
  currentGroupOrder,
  slideGroups,
  songItemFromText,
  songItemToText,
  applySlideStyle,
  resolveContentTemplateId,
  serviceContentTemplates,
  CONTENT_TEMPLATE_TYPES,
  serviceSectionsFor,
  countdownStart,
  formatClockDuration,
  DEFAULT_SECTION_SPOTIFY,
  BUILT_IN_BACKGROUNDS,
  mainTextElement,
  captureSlideStyle,
  isSectionLabelElement,
  positionSectionLabel,
  findSlideStyle,
  itemBackground,
  scriptureTextElement,
  slideText,
  filterMedia,
  flattenFolders,
  folderTree,
  mediaTags,
  NO_FOLDER,
} from '@anthem/shared';
import { api, ApiError, formatDate, formatDateTime, mediaFileUrl, mediaThumbUrl, uploadMedia, withBuiltInBackgrounds } from '../api';
import { SlideView, backgroundMenuEntries, rememberBackground, useContextMenu, type BackgroundChoice, type ContextMenuEntry } from '@anthem/renderer';
import { useAuth } from '../auth';
import { PersonAvatar } from '../components/PersonAvatar';
import { Field, Modal, Spinner, useToast } from '../components/ui';
import { SlideCanvas } from '../editor/SlideCanvas';
import { Inspector } from '../editor/Inspector';
import { Filmstrip } from '../editor/Filmstrip';
import { AddItemDialog } from '../editor/AddItemDialog';
import { MediaPicker } from '../editor/MediaPicker';
import { ArrangementEditor } from '../editor/ArrangementEditor';
import { ColumnResizeHandle, useColumnWidth } from '../editor/ColumnResize';
import { useSlideStyles } from '../slideStyles';
import { CommentsPanel } from '../editor/CommentsPanel';
import { useCustomFonts } from '../fonts';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict' | 'offline';
type PickerTarget = 'background' | 'item-background' | 'image' | 'new-image' | 'countdown' | 'loop-pre' | 'loop-post';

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

/** Whether a slide moves: a video background or video image, or any element entrance animation. */
function slideHasMotion(slide: Slide, kindOf: (mediaId: string) => string | undefined): boolean {
  if (slide.background.type === 'media' && kindOf(slide.background.mediaId) === 'video') return true;
  return slide.elements.some(
    (element) =>
      (element.animation && element.animation.type !== 'none') ||
      (element.type === 'image' && Boolean(element.mediaId) && kindOf(element.mediaId) === 'video'),
  );
}

interface Collaborator {
  id: string;
  name: string;
  focus?: { itemId: string | null; slideId: string | null; elementIds: string[] };
}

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

type StyleScope = 'slide' | 'item' | 'type' | 'service';
type TemplateItemType = 'song' | 'scripture' | 'slides' | 'media';
/** One undo step: the current item's slides, several items at once (with their meta when a restyle changed it), or the item order. */
type HistoryEntry =
  | Slide[]
  | { bulk: Record<string, Slide[]>; meta?: Record<string, ServiceItem['meta']> }
  | { order: Array<{ id: string; section: ServiceSection }> };

const TEMPLATE_TYPE_LABELS: Record<TemplateItemType, string> = {
  song: 'songs',
  scripture: 'scripture readings',
  slides: 'slide items',
  media: 'media items',
};

function templateTypeLabel(type: string): string {
  return TEMPLATE_TYPE_LABELS[type as TemplateItemType] ?? 'items';
}

/**
 * Moving or resizing a section label that is pinned to a corner takes it out of the corner:
 * the label keeps where it is drawn now and the slide's corner setting is cleared.
 */
function unpinMovedLabel(slide: Slide, patches: Map<string, Partial<SlideElement>>): Slide {
  if (!slide.labelPosition || slide.labelPosition === 'hidden') return slide;
  const geometry = ['x', 'y', 'width', 'height', 'align'];
  const movesLabel = slide.elements.some(
    (element) => isSectionLabelElement(slide, element) && Object.keys(patches.get(element.id) ?? {}).some((key) => geometry.includes(key)),
  );
  if (!movesLabel) return slide;
  const { labelPosition: _released, ...rest } = slide;
  return { ...rest, elements: positionSectionLabel(slide) };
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
  // Settings → "Require sign-off for changes". Off (the default) hides sign-off entirely.
  const [signoffRequired, setSignoffRequired] = useState(false);
  // Settings: the default content template for each item type (song, scripture…).
  const [defaultTemplates, setDefaultTemplates] = useState<DefaultContentTemplates>({});
  useEffect(() => {
    api<{ settings: { requireSignoff?: boolean; defaultContentTemplates?: DefaultContentTemplates } }>('/api/settings')
      .then((data) => {
        setSignoffRequired(Boolean(data.settings.requireSignoff));
        setDefaultTemplates(data.settings.defaultContentTemplates ?? {});
      })
      .catch(() => setSignoffRequired(false));
  }, []);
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
  // Which section the Add item dialog adds to (the + on a section card picks it).
  const [addSection, setAddSection] = useState<ServiceSection>('service');
  // Drag and drop of items between and within service sections.
  const [dragItemId, setDragItemId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ section: ServiceSection; beforeId: string | null } | null>(null);
  // + → Import media…: the hidden file input, the section it adds to, and upload progress.
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importSectionRef = useRef<ServiceSection>('service');
  const [uploads, setUploads] = useState<Array<{ key: string; name: string; percent: number; done?: boolean; error?: string }>>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { styles: slideStyles, reload: reloadSlideStyles } = useSlideStyles();
  const [styleChoice, setStyleChoice] = useState('midnight');
  const [styleScope, setStyleScope] = useState<StyleScope>('item');
  const openContextMenu = useContextMenu();
  // Right-click "Quick edit": one slide's main text in a small dialog.
  const [quickEdit, setQuickEdit] = useState<{ slideId: string; elementId: string; label: string; text: string } | null>(null);
  // Right-click "Copy style" / "Paste style" (a slide's look, or one text box's text style).
  const slideStyleClipboard = useRef<SlideStyle | null>(null);
  const elementStyleClipboard = useRef<Partial<TextElement> | null>(null);
  // "Save as template" form in the canvas menu.
  const [templateForm, setTemplateForm] = useState<{ name: string; itemType: TemplateItemType; withBackground: boolean } | null>(null);
  const [savingContentTemplate, setSavingContentTemplate] = useState(false);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  // Canvas zoom: null = fit the stage; otherwise a fraction of the real 1920px slide.
  const [canvasZoom, setCanvasZoom] = useState<number | null>(null);
  const [canvasScale, setCanvasScale] = useState(1);
  // Preview the slide on a 16:10 or 4:3 screen (read-only); 16:9 is the editing canvas.
  const [previewAspect, setPreviewAspect] = useState<'16:9' | '16:10' | '4:3'>('16:9');
  const [playMotion, setPlayMotion] = useState(() => {
    try {
      return localStorage.getItem('anthem.editor.playMotion') !== 'false';
    } catch {
      return true;
    }
  });
  function changePlayMotion(value: boolean) {
    setPlayMotion(value);
    try {
      localStorage.setItem('anthem.editor.playMotion', String(value));
    } catch {
      // Not saved; applies for this session.
    }
  }
  const zoomCanvasBy = (factor: number) =>
    setCanvasZoom((current) => Math.min(2, Math.max(0.1, Math.round((current ?? canvasScale) * factor * 100) / 100)));
  const zoomCanvasByRef = useRef(zoomCanvasBy);
  zoomCanvasByRef.current = zoomCanvasBy;
  // Ctrl/⌘ + wheel zooms the canvas. A native, non-passive listener so the browser's own page
  // zoom doesn't also kick in (React's onWheel is passive and can't prevent it).
  const stageWheelCleanup = useRef<(() => void) | null>(null);
  const canvasStageRef = useCallback((node: HTMLDivElement | null) => {
    stageWheelCleanup.current?.();
    stageWheelCleanup.current = null;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomCanvasByRef.current(event.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    stageWheelCleanup.current = () => node.removeEventListener('wheel', onWheel);
  }, []);
  // User-resizable side columns (null = the layout's default width).
  const [leftWidth, setLeftWidth] = useColumnWidth('anthem.editor.leftWidth', 200, 560);
  const [rightWidth, setRightWidth] = useColumnWidth('anthem.editor.inspectorWidth', 240, 600);
  const leftColumnRef = useRef<HTMLElement | null>(null);
  const rightColumnRef = useRef<HTMLElement | null>(null);
  const bgCueMenuRef = useRef<HTMLDetailsElement | null>(null);
  const closeBgCueMenu = () => bgCueMenuRef.current?.removeAttribute('open');
  // Toolbar dropdowns (<details>) close when clicking anywhere else.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      document.querySelectorAll('details.tool-menu-wrap[open]').forEach((menu) => {
        if (!menu.contains(event.target as Node)) menu.removeAttribute('open');
      });
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);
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
  const [collaborators, setCollaborators] = useState<Collaborator[]>([]);
  // This tab's presence connection (a person can have the service open in several tabs).
  const presenceConnection = useMemo(() => newId(), []);
  // The last version of each item this editor got from the server: the common base when merging
  // someone else's changes with unsaved ones here.
  const serverItemsRef = useRef(new Map<string, ServiceItem>());
  const [mobilePanel, setMobilePanel] = useState<'items' | 'canvas' | 'inspector'>('canvas');
  const [leftTab, setLeftTab] = useState<'plan' | 'media'>('plan');
  const [mediaBankSearch, setMediaBankSearch] = useState('');
  const [mediaBankKind, setMediaBankKind] = useState<'all' | 'image' | 'video'>('all');
  const [mediaBankFolder, setMediaBankFolder] = useState('');
  const [mediaBankTag, setMediaBankTag] = useState('');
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
  const currentSlideRef = useRef<Slide | null>(null);
  currentSlideRef.current = currentSlide;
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
  // Slides can use the built-in backgrounds too, so they resolve like library media.
  const mediaWithBuiltIns = useMemo(() => withBuiltInBackgrounds(media), [media]);
  const mediaById = useMemo(() => new Map(mediaWithBuiltIns.map((item) => [item.id, item])), [mediaWithBuiltIns]);
  // Backgrounds only (images and video), organized like the media library: folders (with their
  // subfolders), tags, and a search over name, tags and folder.
  const mediaBankPool = useMemo(() => media.filter((item) => item.kind === 'image' || item.kind === 'video'), [media]);
  const mediaBankFolders = useMemo(() => flattenFolders(folderTree(mediaBankPool)), [mediaBankPool]);
  const mediaBankTags = useMemo(() => mediaTags(mediaBankPool), [mediaBankPool]);
  const mediaBankItems = useMemo(
    () =>
      filterMedia(mediaBankPool, {
        search: mediaBankSearch,
        type: mediaBankKind,
        folder: mediaBankFolder,
        tags: mediaBankTag ? [mediaBankTag] : [],
        sort: 'name-asc',
      }),
    [mediaBankPool, mediaBankKind, mediaBankSearch, mediaBankFolder, mediaBankTag],
  );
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
  // This service's own content template per item type (services.meta); overrides the defaults.
  const serviceTemplates = useMemo(() => serviceContentTemplates(service?.meta), [service?.meta]);
  // The Style menu starts on the template new items of this type get: the service's own, else the default.
  // Picked once per item (after the styles load), so saving or applying never jumps the menu.
  const styleAutoPickRef = useRef('');
  useEffect(() => {
    if (!currentItem || currentItem.type === 'note' || slideStyles.length === 0) return;
    const pickKey = `${currentItem.id}|${JSON.stringify(defaultTemplates)}|${JSON.stringify(serviceTemplates)}`;
    if (styleAutoPickRef.current === pickKey) return;
    styleAutoPickRef.current = pickKey;
    const preferred = resolveContentTemplateId(currentItem.type, service?.meta, defaultTemplates) ?? '';
    if (preferred && slideStyles.some((style) => style.id === preferred)) setStyleChoice(preferred);
    setTemplateForm(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentItem?.id, defaultTemplates, serviceTemplates, slideStyles]);
  const pastRef = useRef<HistoryEntry[]>([]);
  const futureRef = useRef<HistoryEntry[]>([]);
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
        serverItemsRef.current = new Map(serviceData.items.map((item) => [item.id, item]));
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
    const source = new EventSource(`/api/services/${encodeURIComponent(id)}/presence/events?conn=${encodeURIComponent(presenceConnection)}`);
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          users?: Collaborator[];
          actorId?: string;
          actorName?: string;
          item?: ServiceItem;
          service?: Service;
        };
        if (Array.isArray(data.users)) setCollaborators(data.users);
        if (data.type === 'item-update' && data.item && data.actorId !== user.id) {
          const remote = data.item;
          const currentItem = currentItemRef.current;
          const base = serverItemsRef.current.get(remote.id);
          const baseTime = base ? new Date(base.updatedAt).getTime() : 0;
          if (new Date(remote.updatedAt).getTime() >= baseTime) serverItemsRef.current.set(remote.id, remote);
          if (currentItem?.id === remote.id) {
            const localTime = new Date(currentItem.updatedAt).getTime();
            const remoteTime = new Date(remote.updatedAt).getTime();
            if (dirtyRef.current || savingRef.current) {
              // Unsaved changes here: fold their edit in (both keep their work); the next save
              // goes on top of their version.
              if (remoteTime > localTime) mergeRemoteIntoCurrent(remote, base, data.actorName);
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

  // Tell the others where this editor is working (item, slide, selected elements).
  const focusKey = JSON.stringify([currentItem?.id ?? null, currentSlide?.id ?? null, selectedElementIds]);
  useEffect(() => {
    if (!id || !user) return;
    const timer = window.setTimeout(() => {
      void api(`/api/services/${encodeURIComponent(id)}/presence/focus`, {
        method: 'POST',
        body: { conn: presenceConnection, itemId: currentItem?.id ?? null, slideId: currentSlide?.id ?? null, elementIds: selectedElementIds },
      }).catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id, focusKey, collaborators.length]);

  // Setlist order changed elsewhere (a band tablet or another editor): follow it here too.
  useEffect(() => {
    if (!id || !user) return;
    const feed = new EventSource('/api/events');
    feed.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as { type?: string; id?: string; ids?: string[]; actorId?: string; actorName?: string };
        if (data.type !== 'service-order' || data.id !== id || data.actorId === user.id || !Array.isArray(data.ids)) return;
        const rank = new Map(data.ids.map((itemId, index) => [itemId, index]));
        setItems((current) =>
          current
            .slice()
            .sort((a, b) => (rank.get(a.id) ?? 9999) - (rank.get(b.id) ?? 9999))
            .map((entry) => ({ ...entry, position: rank.get(entry.id) ?? entry.position })),
        );
        notify(`${data.actorName ?? 'Someone'} changed the order of the service.`, 'info');
      } catch {
        // Ignore malformed frames.
      }
    };
    return () => feed.close();
  }, [id, user?.id]);

  useEffect(() => {
    setMultiSelection([]);
  }, [currentSlide?.id]);

  useEffect(() => {
    setSlideTextMode(false);
    setSlideTextDirty(false);
  }, [currentItem?.id]);

  // Text view edits apply automatically ~500ms after typing stops. The textarea shows the
  // draft (not text regenerated from the slides), so applying never moves the cursor.
  const pendingTextCommitRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!slideTextMode || !slideTextDirty) return;
    const timer = window.setTimeout(() => pendingTextCommitRef.current(), 500);
    return () => window.clearTimeout(timer);
  }, [slideTextDraft, slideTextDirty, slideTextMode]);

  useEffect(() => {
    return () => {
      // Leaving the page: apply unapplied text edits first, so the save below includes them.
      pendingTextCommitRef.current();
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

  const sections: ServiceSectionsConfig = useMemo(
    () => (service ? serviceSectionsFor(service, items) : serviceSectionsFor({}, items)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [service?.meta, service?.spotifyPlaylistId, items.length],
  );
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [openLoops, setOpenLoops] = useState<Record<string, boolean>>({});
  const [sectionSettings, setSectionSettings] = useState<'pre' | 'post' | null>(null);
  const [sectionPlaylists, setSectionPlaylists] = useState<Array<{ id: string; name: string }> | null>(null);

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
  // Sign-offs made after the latest change (only these count when sign-off is required).
  const freshApprovals = approvals.filter((approval) => approval.createdAt >= service.updatedAt);
  const sortedItems = sortItems(items);
  // What each slide really shows once carried-over and item backgrounds are applied.
  const resolvedBackgrounds = new Map<string, Slide['background']>();
  // Background cues, as in the presenter's cue deck: 'cue' starts a new background,
  // 'inherited' carries the current one forward.
  const backgroundCues = new Map<string, 'cue' | 'inherited' | null>();
  {
    let previousKey = '';
    for (const item of resolveSlideBackgrounds(sortedItems)) {
      for (const slide of item.slides) {
        const key = `${item.id}:${slide.id}`;
        const backgroundKey = JSON.stringify(slide.background);
        resolvedBackgrounds.set(key, slide.background);
        backgroundCues.set(key, slide.inheritBackground ? 'inherited' : backgroundKey !== previousKey ? 'cue' : null);
        previousKey = backgroundKey;
      }
    }
  }
  const displaySlide = (slide: Slide): Slide => {
    if (!slideInheritsBackground(slide) || !currentItem) return slide;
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

  /**
   * Another editor's newer version of the current item arrived while this editor has unsaved
   * changes: three-way merge (their changes and these both stay; only the very same property
   * changed by both keeps this editor's value), then save on top of their version.
   */
  function mergeRemoteIntoCurrent(remote: ServiceItem, base: ServiceItem | undefined, actorName: string | null | undefined) {
    const local = currentItemRef.current;
    if (!local || local.id !== remote.id) return;
    const { value, conflicts } = mergeServiceItem(base, local, remote);
    const merged: ServiceItem = { ...value, updatedAt: remote.updatedAt };
    currentItemRef.current = merged;
    setItems((current) => current.map((entry) => (entry.id === merged.id ? merged : entry)));
    if (conflicts.length > 0) {
      notify(`${actorName ?? 'Another editor'} changed the same ${conflicts.length === 1 ? 'thing' : 'things'} you did (${conflicts.slice(0, 2).join('; ')}); your version was kept.`, 'info');
    }
    dirtyRef.current = true;
    scheduleSave();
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

    // Meta travels too (item background, song groups, content template), not just the slides.
    const snapshot = { title: item.title, slides: item.slides, notes: item.notes, meta: item.meta };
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
              meta: item.meta,
              baseUpdatedAt: item.updatedAt,
            },
          },
        );
        setService(data.service);
        serverItemsRef.current.set(data.item.id, data.item);
        setItems((current) =>
          current.map((entry) => {
            if (entry.id !== item.id) return entry;
            const localKey = JSON.stringify({ title: entry.title, slides: entry.slides, notes: entry.notes, meta: entry.meta });
            if (localKey === snapshotKey) return data.item;
            return { ...entry, updatedAt: data.item.updatedAt };
          }),
        );
        removePendingDraft(serviceId, item.id);
        setOfflineMode(false);
        setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
      } catch (caught) {
        const theirs = caught instanceof ApiError && caught.status === 409 ? (caught.body as { item?: ServiceItem } | null)?.item : null;
        if (theirs && theirs.id === item.id) {
          // Someone saved this item first: merge both sets of changes and save again.
          const base = serverItemsRef.current.get(item.id);
          serverItemsRef.current.set(theirs.id, theirs);
          mergeRemoteIntoCurrent(theirs, base, null);
          dirtyRef.current = true;
        } else if (caught instanceof ApiError && caught.status === 409) {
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
              meta: draft.meta,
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
    if (background?.type === 'media') rememberBackground(background.mediaId);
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
    if (patch.background?.type === 'media') rememberBackground(patch.background.mediaId);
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
          ? (() => {
              const base = unpinMovedLabel(entry, new Map([[elementId, patch]]));
              return {
                ...base,
                elements: base.elements.map((element) =>
                  element.id === elementId ? ({ ...element, ...patch } as SlideElement) : element,
                ),
              };
            })()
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
          ? (() => {
              const base = unpinMovedLabel(entry, patches);
              return {
                ...base,
                elements: base.elements.map((element) => {
                  const patch = patches.get(element.id);
                  return patch ? ({ ...element, ...patch } as SlideElement) : element;
                }),
              };
            })()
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

  /** Steps one history entry back (undo) or forward (redo), recording the opposite step. */
  function stepHistory(from: HistoryEntry[], to: HistoryEntry[]) {
    const item = currentItemRef.current;
    const entry = from.pop();
    if (!item || !entry) return;
    if (!Array.isArray(entry) && 'order' in entry) {
      // Item order / sections (drag and drop, Move to section).
      to.push({ order: sortItems(items).map((existing) => ({ id: existing.id, section: existing.section })) });
      void saveItemOrder(entry.order);
      setHistoryVersion((value) => value + 1);
      return;
    }
    if (Array.isArray(entry)) {
      to.push(item.slides);
      setItems((current) => current.map((existing) => (existing.id === item.id ? { ...existing, slides: entry } : existing)));
      scheduleSave();
    } else {
      // A restyle across several items: put every one of them back in one step.
      const now: Record<string, Slide[]> = {};
      const nowMeta: Record<string, ServiceItem['meta']> = {};
      for (const existing of items) {
        if (!(existing.id in entry.bulk)) continue;
        const live = existing.id === item.id ? item : existing;
        now[existing.id] = live.slides;
        nowMeta[existing.id] = live.meta;
      }
      to.push(entry.meta ? { bulk: now, meta: nowMeta } : { bulk: now });
      const savedMeta = entry.meta;
      void writeItemSlides(entry.bulk, savedMeta ? (existing) => savedMeta[existing.id] ?? existing.meta : undefined);
    }
    setSelectedElementId(null);
    setHistoryVersion((value) => value + 1);
  }

  function undo() {
    stepHistory(pastRef.current, futureRef.current);
  }

  function redo() {
    stepHistory(futureRef.current, pastRef.current);
  }

  /**
   * Writes new slides (and optionally meta) to several items: the current item locally
   * (autosaved), the others straight to the server. Returns how many could not be saved.
   */
  async function writeItemSlides(
    slidesById: Record<string, Slide[]>,
    metaFor?: (item: ServiceItem) => ServiceItem['meta'],
  ): Promise<number> {
    const current = currentItemRef.current;
    const targets = items.filter((entry) => entry.id in slidesById);
    if (current && current.id in slidesById) {
      const slides = slidesById[current.id]!;
      const meta = metaFor ? metaFor(current) : current.meta;
      setItems((list) => list.map((entry) => (entry.id === current.id ? { ...entry, slides, meta } : entry)));
      currentItemRef.current = { ...current, slides, meta };
      scheduleSave();
    }
    let failed = 0;
    for (const entry of targets) {
      if (entry.id === current?.id) continue;
      try {
        const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items/${entry.id}`, {
          method: 'PATCH',
          body: { slides: slidesById[entry.id], ...(metaFor ? { meta: metaFor(entry) } : {}), baseUpdatedAt: entry.updatedAt },
        });
        setItems((list) => list.map((existing) => (existing.id === data.item.id ? data.item : existing)));
        setService(data.service);
      } catch {
        failed += 1;
      }
    }
    if (failed) notify(`${failed} item${failed === 1 ? '' : 's'} could not be updated. Reload and try again.`, 'error');
    return failed;
  }

  function chooseItem(item: ServiceItem) {
    commitPendingText();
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

  /** Saves an item order (and sections) in one request. Returns false when it failed. */
  async function saveItemOrder(order: Array<{ id: string; section: ServiceSection }>): Promise<boolean> {
    const known = new Map(items.map((entry) => [entry.id, entry.section]));
    const sectionsChanged: Record<string, ServiceSection> = {};
    for (const entry of order) if (known.get(entry.id) !== entry.section) sectionsChanged[entry.id] = entry.section;
    try {
      const data = await api<{ items: ServiceItem[]; service: Service }>(`/api/services/${serviceId}/items/order`, {
        method: 'PUT',
        body: { ids: order.map((entry) => entry.id), sections: sectionsChanged },
      });
      // Keep the current item's unsaved slides; take order and section from the server.
      const current = currentItemRef.current;
      const next = sortItems(data.items).map((entry) => (current && entry.id === current.id ? { ...current, section: entry.section, position: entry.position } : entry));
      setItems(next);
      if (current) {
        const updated = next.find((entry) => entry.id === current.id);
        if (updated) currentItemRef.current = updated;
      }
      setService(data.service);
      return true;
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not reorder the service.', 'error');
      return false;
    }
  }

  /**
   * Moves an item into a section, before `beforeId` (or to the end of that section). Used by drag
   * and drop and by the "Move to section" menu. One undo step.
   */
  async function placeItem(itemId: string, section: ServiceSection, beforeId: string | null) {
    if (beforeId === itemId) return;
    await flushSave();
    const sorted = sortItems(items);
    const moving = sorted.find((entry) => entry.id === itemId);
    if (!moving) return;
    const before = sorted.map((entry) => ({ id: entry.id, section: entry.section }));
    const rest = before.filter((entry) => entry.id !== itemId);
    let index = beforeId ? rest.findIndex((entry) => entry.id === beforeId) : -1;
    if (index < 0) {
      // End of the section: after its last item, or (empty section) where the section belongs.
      const order: ServiceSection[] = ['pre', 'warmup', 'service', 'post'];
      const lastInSection = rest.map((entry) => entry.section).lastIndexOf(section);
      index =
        lastInSection >= 0
          ? lastInSection + 1
          : (() => {
              const later = rest.findIndex((entry) => order.indexOf(entry.section) > order.indexOf(section));
              return later >= 0 ? later : rest.length;
            })();
    }
    const next = rest.slice();
    next.splice(index, 0, { id: itemId, section });
    if (next.every((entry, position) => entry.id === before[position]?.id && entry.section === before[position]?.section)) return;
    if (!(await saveItemOrder(next))) return;
    pastRef.current.push({ order: before });
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    lastHistoryAtRef.current = Date.now();
    setHistoryVersion((value) => value + 1);
  }

  /** Drag and drop: where an item dropped on `target` goes (before it, or after it on its lower half). */
  function dropPositionFor(event: ReactDragEvent, target: ServiceItem): { section: ServiceSection; beforeId: string | null } {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) return { section: target.section, beforeId: target.id };
    const inSection = sortItems(items).filter((entry) => entry.section === target.section && entry.id !== dragItemId);
    const index = inSection.findIndex((entry) => entry.id === target.id);
    return { section: target.section, beforeId: inSection[index + 1]?.id ?? null };
  }

  /** + on a loop section: add a picture or video (library or built-in) to that loop. */
  async function addMediaToSection(picked: Media, section: ServiceSection) {
    await flushSave();
    const builtIn = !media.some((entry) => entry.id === picked.id);
    try {
      const body = builtIn
        ? {
            type: 'slides',
            section,
            title: picked.originalName,
            themeId: 'midnight',
            contentTemplateId: null,
            slides: [createSlide('midnight', { background: backgroundForMedia(picked), elements: [] })],
          }
        : { type: 'media', section, sourceId: picked.id, themeId: 'midnight' };
      const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items`, { method: 'POST', body });
      setItems((list) => sortItems([...list, data.item]));
      setService(data.service);
      notify(`Added ${picked.originalName} to the ${section === 'pre' ? 'Pre-Service' : 'Post-Service'} loop.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not add the media.', 'error');
    }
  }

  /** + → Import media…: pick files for a section (countdown: one video). */
  function startImport(section: ServiceSection) {
    const input = importInputRef.current;
    if (!input) return;
    importSectionRef.current = section;
    input.accept = section === 'warmup' ? 'video/*' : 'image/*,video/*';
    input.multiple = section !== 'warmup';
    input.value = '';
    input.click();
  }

  /**
   * Uploads files through the normal media upload (originals kept, nothing re-compressed), adds them
   * to the media library and recent backgrounds, and puts each one at the end of the section.
   */
  async function importFiles(files: File[], section: ServiceSection) {
    const wanted = files.filter((file) => (section === 'warmup' ? file.type.startsWith('video/') : /^(image|video)\//.test(file.type)));
    if (wanted.length < files.length) notify(section === 'warmup' ? 'The countdown needs a video file.' : 'Only pictures and videos can be added here.', 'error');
    if (wanted.length === 0) return;
    await flushSave();
    for (const file of section === 'warmup' ? wanted.slice(0, 1) : wanted) {
      const key = `${file.name}-${file.size}-${Date.now()}`;
      setUploads((current) => [...current, { key, name: file.name, percent: 0 }]);
      try {
        const { media: uploaded } = await uploadMedia(file, (percent) =>
          setUploads((current) => current.map((entry) => (entry.key === key ? { ...entry, percent } : entry))),
        );
        setMedia((current) => [uploaded, ...current.filter((entry) => entry.id !== uploaded.id)]);
        rememberBackground(uploaded.id);
        if (section === 'warmup') {
          const seconds = uploaded.duration > 0 ? Math.round(uploaded.duration) : sections.countdown.seconds;
          saveSections({ ...sections, countdown: { ...sections.countdown, enabled: true, mediaId: uploaded.id, seconds } });
        } else {
          const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items`, {
            method: 'POST',
            body: { type: 'media', section, sourceId: uploaded.id, themeId: 'midnight' },
          });
          setItems((list) => sortItems([...list, data.item]));
          setService(data.service);
        }
        setUploads((current) => current.map((entry) => (entry.key === key ? { ...entry, percent: 100, done: true } : entry)));
        window.setTimeout(() => setUploads((current) => current.filter((entry) => entry.key !== key)), 2500);
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : 'Upload failed.';
        setUploads((current) => current.map((entry) => (entry.key === key ? { ...entry, error: message } : entry)));
      }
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

  /* ------------------------------------------------------------------ service sections */

  function saveSections(next: ServiceSectionsConfig) {
    if (!service) return;
    setService({ ...service, meta: { ...(service.meta ?? {}), sections: next } });
    void patchService({ sections: next } as unknown as Partial<Service>);
  }

  function openSectionSettings(kind: 'pre' | 'post') {
    setSectionSettings((current) => (current === kind ? null : kind));
    if (sectionPlaylists === null) {
      api<{ playlists: Array<{ id: string; name: string }> }>('/api/spotify/playlists')
        .then((data) => setSectionPlaylists(data.playlists ?? []))
        .catch(() => setSectionPlaylists([]));
    }
  }

  async function copyPreToPost() {
    try {
      const data = await api<{ items: ServiceItem[]; service: Service }>(`/api/services/${serviceId}/sections/copy-pre-to-post`, { method: 'POST' });
      setItems(sortItems(data.items));
      setService(data.service);
      notify('Copied the Pre-Service items into Post-Service.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not copy the Pre-Service items.', 'error');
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

  /* ------------------------------------------------------------------ plan: section cards */
  /** Other editors (not this person) whose selection is in an item. */
  function othersOn(itemId: string): Collaborator[] {
    return collaborators.filter((person) => person.id !== user?.id && person.focus?.itemId === itemId);
  }

  function renderItemRow(item: ServiceItem) {
    return (
      <div
        className={[
          'item-row',
          item.id === currentItem?.id ? 'active' : '',
          dragItemId === item.id ? 'is-dragging' : '',
          dragItemId && dropTarget?.beforeId === item.id ? 'drop-before' : '',
        ].filter(Boolean).join(' ')}
        key={item.id}
        data-item-id={item.id}
        draggable={canEdit}
        onDragStart={(event) => {
          if (!canEdit) return;
          event.dataTransfer.setData('application/x-anthem-item', item.id);
          event.dataTransfer.effectAllowed = 'move';
          setDragItemId(item.id);
        }}
        onDragEnd={() => {
          setDragItemId(null);
          setDropTarget(null);
        }}
        onContextMenu={(event) => openContextMenu(event, () => itemMenu(item))}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('application/x-anthem-item')) {
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'move';
            const next = dropPositionFor(event, item);
            if (next.section !== dropTarget?.section || next.beforeId !== dropTarget?.beforeId) setDropTarget(next);
            return;
          }
          if (event.dataTransfer.types.includes('application/x-anthem-media')) event.preventDefault();
        }}
        onDrop={(event) => {
          const draggedId = event.dataTransfer.getData('application/x-anthem-item');
          if (draggedId) {
            event.preventDefault();
            event.stopPropagation();
            const target = dropPositionFor(event, item);
            setDragItemId(null);
            setDropTarget(null);
            void placeItem(draggedId, target.section, target.beforeId);
            return;
          }
          handleItemDrop(event, item);
        }}
      >
        {othersOn(item.id).length > 0 ? (
          <span className="item-people">
            {othersOn(item.id).slice(0, 3).map((person) => (
              <PersonAvatar key={person.id} id={person.id} name={person.name} size={16} title={`${person.name} is working on this`} />
            ))}
          </span>
        ) : null}
        <button type="button" className="item-main" onClick={() => chooseItem(item)}>
          <span className="item-icon">{itemIcon(item.type)}</span>
          <span className="item-copy">
            <strong>{item.title}</strong>
            <span>
              {item.type.charAt(0).toUpperCase() + item.type.slice(1)}
              {item.slides.length ? ` · ${item.slides.length} Slide${item.slides.length === 1 ? '' : 's'}` : ''}
            </span>
          </span>
        </button>
        {canEdit ? (
          <div className="item-actions">
            {item.sourceId && (item.type === 'song' || item.type === 'media') ? (
              <button type="button" className="tiny-button" title="Refresh slides from the library" onClick={() => void refreshItem(item)} disabled={refreshingId === item.id}>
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
    );
  }

  /** Stacked thumbnails of a loop's first slides (as in the mockup). */
  function loopPreview(loopItems: ServiceItem[]) {
    const slides = loopItems.flatMap((item) => item.slides.map((slide) => displaySlide(slide))).slice(0, 3);
    return (
      <span className="loop-stack" aria-hidden="true">
        {slides.length === 0 ? <span className="loop-stack-empty"><ImageIcon size={14} /></span> : null}
        {slides.map((slide, index) => (
          <span className="loop-stack-card" key={slide.id} style={{ ['--stack' as string]: String(index) }}>
            <SlideView slide={slide} resolveMedia={resolveMedia} resolveMediaKind={resolveMediaKind} preview />
          </span>
        ))}
      </span>
    );
  }

  function sectionToggle(enabled: boolean, onChange: (value: boolean) => void, label: string) {
    return (
      <label className="section-switch" title={enabled ? `Turn ${label} off` : `Turn ${label} on`} onClick={(event) => event.stopPropagation()}>
        <input type="checkbox" checked={enabled} disabled={!canEdit} onChange={(event) => onChange(event.target.checked)} aria-label={`${label} on`} />
        <span />
      </label>
    );
  }

  function loopSettings(kind: 'pre' | 'post') {
    const loop = sections[kind];
    const music = loop.spotify;
    const setLoop = (patch: Partial<typeof loop>) => saveSections({ ...sections, [kind]: { ...sections[kind], ...patch } } as ServiceSectionsConfig);
    const setMusic = (patch: Partial<NonNullable<typeof music>>) =>
      setLoop({ spotify: { ...(music ?? { ...DEFAULT_SECTION_SPOTIFY }), ...patch } });
    return (
      <div className="section-settings">
        <label className="tool-inline">
          Seconds per slide
          <input className="tool-menu-input narrow" type="number" min={2} max={600} value={loop.advanceSeconds} onChange={(event) => setLoop({ advanceSeconds: Number(event.target.value) || 8 })} disabled={!canEdit} />
        </label>
        {kind === 'post' ? (
          <>
            <label className="tool-inline">
              <input type="checkbox" checked={sections.post.sameAsPre} onChange={(event) => saveSections({ ...sections, post: { ...sections.post, sameAsPre: event.target.checked } })} disabled={!canEdit} />
              Loop the Pre-Service slides
            </label>
            <button type="button" className="tool-button" onClick={() => void copyPreToPost()} disabled={!canEdit}>
              Duplicate from Pre-Service
            </button>
          </>
        ) : null}
        <div className="section-spotify">
          <span className="section-spotify-title">
            <Music2 size={13} /> Spotify
          </span>
          {sectionPlaylists === null ? (
            <span className="muted">Loading playlists…</span>
          ) : sectionPlaylists.length === 0 && !music ? (
            <span className="muted">Connect Spotify in Settings to fade in a playlist.</span>
          ) : (
            <>
              <select
                className="tool-menu-select"
                value={music?.playlistId ?? ''}
                disabled={!canEdit}
                onChange={(event) => {
                  const chosen = sectionPlaylists.find((entry) => entry.id === event.target.value);
                  setLoop({ spotify: chosen ? { ...(music ?? { ...DEFAULT_SECTION_SPOTIFY }), playlistId: chosen.id, playlistName: chosen.name } : null });
                }}
                aria-label="Spotify playlist"
              >
                <option value="">No music</option>
                {music && !sectionPlaylists.some((entry) => entry.id === music.playlistId) ? <option value={music.playlistId}>{music.playlistName || 'Current playlist'}</option> : null}
                {sectionPlaylists.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </select>
              {music ? (
                <span className="section-spotify-row">
                  <label className="tool-inline">
                    Fade in
                    <input className="tool-menu-input narrow" type="number" min={0} max={20} value={Math.round(music.fadeInMs / 1000)} onChange={(event) => setMusic({ fadeInMs: (Number(event.target.value) || 0) * 1000 })} disabled={!canEdit} /> s
                  </label>
                  <label className="tool-inline">
                    out
                    <input className="tool-menu-input narrow" type="number" min={0} max={20} value={Math.round(music.fadeOutMs / 1000)} onChange={(event) => setMusic({ fadeOutMs: (Number(event.target.value) || 0) * 1000 })} disabled={!canEdit} /> s
                  </label>
                  <label className="tool-inline">
                    Volume
                    <input className="tool-menu-input narrow" type="number" min={5} max={100} value={music.volume} onChange={(event) => setMusic({ volume: Number(event.target.value) || 70 })} disabled={!canEdit} /> %
                  </label>
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  }

  function renderSectionCard(kind: 'pre' | 'countdown' | 'service' | 'post') {
    const labels = { pre: 'Pre-Service Loop', countdown: 'Pre-Service Countdown', service: 'Service', post: 'Post-Service Loop' };
    const icons = { pre: <ImageIcon size={14} />, countdown: <Clock size={14} />, service: <ListOrdered size={14} />, post: <ImageIcon size={14} /> };
    const sectionOf = { pre: 'pre', countdown: 'warmup', service: 'service', post: 'post' } as const;
    const sectionItems = sortedItems.filter((item) => item.section === sectionOf[kind]);
    const enabled = kind === 'service' ? true : kind === 'countdown' ? sections.countdown.enabled : sections[kind].enabled;
    const collapsed = collapsedSections[kind] ?? false;
    const setEnabled = (value: boolean) => {
      if (kind === 'countdown') saveSections({ ...sections, countdown: { ...sections.countdown, enabled: value } });
      else if (kind === 'pre' || kind === 'post') saveSections({ ...sections, [kind]: { ...sections[kind], enabled: value } } as ServiceSectionsConfig);
    };
    const loopItems = kind === 'post' && sections.post.sameAsPre ? sortedItems.filter((item) => item.section === 'pre') : sectionItems;
    const slideCount = loopItems.reduce((total, item) => total + item.slides.length, 0);
    const countdownMedia = sections.countdown.mediaId ? mediaById.get(sections.countdown.mediaId) : null;
    const start = service ? countdownStart(service.serviceDate, service.serviceTime, sections.countdown.seconds) : null;
    return (
      <section
        className={[
          'section-card',
          `section-${kind}`,
          enabled ? '' : 'is-off',
          dragItemId && dropTarget?.section === sectionOf[kind] ? 'is-drop-target' : '',
          dragItemId && dropTarget?.section === sectionOf[kind] && dropTarget.beforeId === null ? 'drop-end' : '',
        ].filter(Boolean).join(' ')}
        key={kind}
        aria-label={labels[kind]}
        onDragOver={(event) => {
          // Files from the computer: imported into this section.
          if (canEdit && event.dataTransfer.types.includes('Files') && !event.dataTransfer.types.includes('application/x-anthem-media')) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
            return;
          }
          if (!event.dataTransfer.types.includes('application/x-anthem-item')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          // Over the card but not over an item: the end of this section.
          if (dropTarget?.section !== sectionOf[kind] || dropTarget.beforeId !== null) setDropTarget({ section: sectionOf[kind], beforeId: null });
        }}
        onDragLeave={(event) => {
          if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null) && dropTarget?.section === sectionOf[kind]) setDropTarget(null);
        }}
        onDrop={(event) => {
          const draggedId = event.dataTransfer.getData('application/x-anthem-item');
          if (!draggedId) {
            const files = Array.from(event.dataTransfer.files ?? []);
            if (canEdit && files.length > 0) {
              event.preventDefault();
              void importFiles(files, sectionOf[kind]);
            }
            return;
          }
          event.preventDefault();
          setDragItemId(null);
          setDropTarget(null);
          void placeItem(draggedId, sectionOf[kind], null);
        }}
      >
        <header className="section-card-head" onClick={() => setCollapsedSections((current) => ({ ...current, [kind]: !collapsed }))}>
          <span className="section-card-icon">{icons[kind]}</span>
          <span className="section-card-title">{labels[kind]}</span>
          {kind === 'pre' || kind === 'post' ? (
            <button
              type="button"
              className={`tiny-button ${sectionSettings === kind ? 'active' : ''}`}
              title="Loop and music settings"
              onClick={(event) => {
                event.stopPropagation();
                openSectionSettings(kind);
              }}
            >
              <Settings2 size={13} />
            </button>
          ) : null}
          {canEdit ? (
            <button
              type="button"
              className="tiny-button section-add"
              title={
                kind === 'countdown'
                  ? 'Choose the countdown video'
                  : kind === 'service'
                    ? 'Add an item to the service'
                    : `Add to the ${labels[kind]}`
              }
              aria-label={`Add to ${labels[kind]}`}
              onClick={(event) => {
                event.stopPropagation();
                const section = sectionOf[kind];
                openContextMenu(event, () =>
                  kind === 'countdown'
                    ? [
                        { label: 'Import a countdown video…', onSelect: () => startImport(section) },
                        { label: 'Choose from the media library…', onSelect: () => setPicker('countdown') },
                      ]
                    : [
                        { label: 'Import media…', hint: 'from this computer', onSelect: () => startImport(section) },
                        ...(kind === 'service'
                          ? []
                          : [{ label: 'Picture or video from the library…', onSelect: () => setPicker(kind === 'pre' ? 'loop-pre' : 'loop-post') }]),
                        {
                          label: kind === 'service' ? 'Add item…' : 'Slides, song or other item…',
                          onSelect: () => {
                            setAddSection(section);
                            setAddOpen(true);
                          },
                        },
                      ],
                );
              }}
            >
              <Plus size={13} />
            </button>
          ) : null}
          {kind !== 'service' ? sectionToggle(enabled, setEnabled, labels[kind]) : null}
          <ChevronDown size={14} className={`section-card-chevron ${collapsed ? 'collapsed' : ''}`} />
        </header>
        {!collapsed ? (
          <div className="section-card-body">
            {(kind === 'pre' || kind === 'post') && sectionSettings === kind ? loopSettings(kind) : null}
            {kind === 'pre' || kind === 'post' ? (
              <>
                <button type="button" className="loop-row" onClick={() => setOpenLoops((current) => ({ ...current, [kind]: !current[kind] }))} disabled={!enabled && !openLoops[kind]}>
                  {loopPreview(loopItems)}
                  <span className="loop-copy">
                    <strong>{kind === 'pre' ? 'Pre-Service Slideshow' : 'Post-Service Slideshow'}</strong>
                    <span>
                      {slideCount} slide{slideCount === 1 ? '' : 's'}
                      {sections[kind].spotify ? ` · ♫ ${sections[kind].spotify!.playlistName || 'Spotify'}` : ''}
                    </span>
                  </span>
                  <ChevronRight size={16} className={`loop-chevron ${openLoops[kind] ? 'open' : ''}`} />
                </button>
                {openLoops[kind] ? (
                  <div className="item-list nested">
                    {kind === 'post' && sections.post.sameAsPre ? <p className="empty-inline">Loops the Pre-Service items.</p> : null}
                    {sectionItems.map((item) => renderItemRow(item))}
                    {sectionItems.length === 0 && !(kind === 'post' && sections.post.sameAsPre) ? (
                      <p className="empty-inline">Add items here with + (choose {kind === 'pre' ? 'Pre-service' : 'Post-service'}), or right-click an item → Move to section.</p>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
            {kind === 'countdown' ? (
              <>
                <button type="button" className="countdown-row" onClick={() => setPicker('countdown')} disabled={!canEdit} title="Choose the countdown video">
                  <span className="countdown-icon"><Video size={16} /></span>
                  <span className="loop-copy">
                    <strong>{formatClockDuration(sections.countdown.seconds)} Countdown</strong>
                    <span>{countdownMedia ? `Video · ${formatClockDuration(sections.countdown.seconds)} · ${countdownMedia.originalName}` : 'Choose a countdown video'}</span>
                    {start ? (
                      <em className="countdown-start">
                        <Clock size={12} /> Auto-start {start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                      </em>
                    ) : (
                      <em className="countdown-start muted">Set a service time to auto-start</em>
                    )}
                  </span>
                </button>
                {sectionItems.length > 0 ? <div className="item-list nested">{sectionItems.map((item) => renderItemRow(item))}</div> : null}
              </>
            ) : null}
            {kind === 'service' ? (
              <div className="item-list nested">
                {sectionItems.length === 0 ? <div className="empty-inline">Add a song, scripture, media, or blank slides to begin.</div> : sectionItems.map((item) => renderItemRow(item))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  /* ------------------------------------------------------------------ right-click menus */
  // Menu actions run after a re-render (the menu stays open), so they work on ids and the
  // current-item ref, never on values captured when the menu opened.

  function editSlideById(slideId: string, change: (slide: Slide) => Slide) {
    const item = currentItemRef.current;
    if (!item || !canEdit || !item.slides.some((slide) => slide.id === slideId)) return;
    applySlides(
      item.slides.map((slide) => {
        if (slide.id !== slideId) return slide;
        const next = change(slide);
        if (next.background?.type === 'media' && next.background !== slide.background) rememberBackground(next.background.mediaId);
        return next;
      }),
    );
  }

  function editElementById(slideId: string, elementId: string, change: (elements: SlideElement[], index: number) => SlideElement[]) {
    editSlideById(slideId, (slide) => {
      const index = slide.elements.findIndex((element) => element.id === elementId);
      return index < 0 ? slide : { ...slide, elements: change(slide.elements.slice(), index) };
    });
  }

  function slideById(slideId: string) {
    return currentItemRef.current?.slides.find((slide) => slide.id === slideId) ?? null;
  }

  function openQuickEdit(slideId: string, elementId?: string) {
    const slide = slideById(slideId);
    if (!slide) return;
    const element =
      (elementId ? slide.elements.find((entry): entry is TextElement => entry.id === elementId && entry.type === 'text') : null) ?? mainTextElement(slide);
    if (!element) {
      notify('This slide has no text to edit.', 'info');
      return;
    }
    setQuickEdit({ slideId, elementId: element.id, label: slide.label || 'Slide', text: element.text });
  }

  function saveQuickEdit() {
    if (!quickEdit) return;
    editElementById(quickEdit.slideId, quickEdit.elementId, (elements, index) => {
      elements[index] = { ...(elements[index] as TextElement), text: quickEdit.text };
      return elements;
    });
    setQuickEdit(null);
  }

  /** "Add cue" for a slide: background changes (built-in library, media library, carry over). */
  /** A built-in or library background this editor can show, for the right-click menus. */
  function describeBackground(mediaId: string): BackgroundChoice | null {
    const media = mediaById.get(mediaId);
    if (!media || (media.kind !== 'image' && media.kind !== 'video') || media.status === 'error') return null;
    return { id: media.id, name: media.originalName, kind: media.kind, thumb: mediaThumbUrl(media.id) };
  }

  function mediaBackground(mediaId: string, kind: 'image' | 'video'): Slide['background'] {
    return { type: 'media', mediaId, fit: 'cover', overlayColor: '#000000', overlayOpacity: kind === 'video' ? 0.15 : 0 };
  }

  /** Recent backgrounds, then Built-in motion / images, then the media library. */
  function backgroundChoices(onPick: (choice: BackgroundChoice) => void, onLibrary: () => void): ContextMenuEntry[] {
    return backgroundMenuEntries({
      describe: describeBackground,
      builtInThumb: (mediaId) => mediaThumbUrl(mediaId),
      onPick,
      extra: [{ label: 'From the media library…', onSelect: onLibrary }],
    });
  }

  /**
   * Gives every slide of an item one background, as one undo step: the first slide sets it and
   * the rest carry it over (so a motion background plays straight through the item).
   */
  function setItemSlidesBackground(item: ServiceItem, background: Slide['background']) {
    const source = item.id === currentItemRef.current?.id ? currentItemRef.current : item;
    const slides = source.slides.map((slide, index) =>
      index === 0 ? { ...slide, background, inheritBackground: false } : { ...slide, background, inheritBackground: true },
    );
    if (source.id === currentItemRef.current?.id) {
      applySlides(slides);
      return;
    }
    pastRef.current.push({ bulk: { [source.id]: source.slides } });
    futureRef.current = [];
    setHistoryVersion((value) => value + 1);
    void writeItemSlides({ [source.id]: slides });
  }

  function cueMenu(slideId: string): ContextMenuEntry[] {
    const slide = slideById(slideId);
    return [
      { heading: 'Background cue' },
      ...backgroundChoices(
        (choice) =>
          editSlideById(slideId, (entry) => ({ ...entry, inheritBackground: false, background: mediaBackground(choice.id, choice.kind) })),
        () => {
          setSelectedSlideId(slideId);
          setPicker('background');
        },
      ),
      {
        label: 'Carry over the previous background',
        checked: Boolean(slide && slideInheritsBackground(slide)),
        onSelect: () => editSlideById(slideId, (entry) => ({ ...entry, inheritBackground: true })),
      },
      'separator',
      { heading: 'Lighting' },
      {
        label: 'Sent automatically: /anthem/cue + slide number',
        hint: 'OSC',
        disabled: true,
      },
    ];
  }

  function slideMenu(slideId: string): ContextMenuEntry[] {
    const item = currentItemRef.current;
    const slide = slideById(slideId);
    if (!item || !slide) return [];
    const index = item.slides.findIndex((entry) => entry.id === slideId);
    const templates = slideStyles.filter((style) => style.kind === 'template' || style.itemType);
    const transition = (value: Slide['transition'], label: string): ContextMenuEntry => ({
      label,
      checked: slide.transition === value,
      onSelect: () => editSlideById(slideId, (entry) => ({ ...entry, transition: value })),
    });
    return [
      { label: 'Quick edit…', hint: 'text', disabled: !canEdit, onSelect: () => openQuickEdit(slideId) },
      { label: 'Add cue', disabled: !canEdit, submenu: cueMenu(slideId) },
      'separator',
      {
        label: 'Apply content template',
        disabled: !canEdit || templates.length === 0,
        submenu: templates.map((style) => ({
          label: style.name,
          onSelect: () => editSlideById(slideId, (entry) => applySlideStyle(entry, style)),
        })),
      },
      {
        label: 'Transition',
        disabled: !canEdit,
        submenu: [transition('fade', 'Fade'), transition('cut', 'Cut'), transition('slide', 'Slide'), transition('zoom', 'Zoom')],
      },
      {
        label: 'Copy style',
        onSelect: () => {
          const captured = captureSlideStyle(slide, { name: 'Copied style', includeBackground: true });
          slideStyleClipboard.current = captured ? { ...captured, id: 'clipboard' } : null;
          notify(captured ? 'Slide style copied.' : 'This slide has no text style to copy.', captured ? 'success' : 'info');
        },
      },
      {
        label: 'Paste style',
        disabled: !canEdit || !slideStyleClipboard.current,
        onSelect: () => {
          const style = slideStyleClipboard.current;
          if (style) editSlideById(slideId, (entry) => applySlideStyle(entry, style));
        },
      },
      'separator',
      {
        label: 'Duplicate slide',
        disabled: !canEdit,
        onSelect: () => {
          const current = currentItemRef.current;
          const source = current?.slides.find((entry) => entry.id === slideId);
          if (!current || !source) return;
          const copy = cloneSlide(source);
          const at = current.slides.findIndex((entry) => entry.id === slideId);
          const next = current.slides.slice();
          next.splice(at + 1, 0, copy);
          applySlides(next);
          setSelectedSlideId(copy.id);
        },
      },
      {
        label: 'Delete slide',
        danger: true,
        disabled: !canEdit || item.slides.length <= 1,
        confirm: `Delete slide ${index + 1}${slide.label ? ` (${slide.label})` : ''}?`,
        onSelect: () => {
          const current = currentItemRef.current;
          if (!current || current.slides.length <= 1) return;
          const at = current.slides.findIndex((entry) => entry.id === slideId);
          const next = current.slides.filter((entry) => entry.id !== slideId);
          applySlides(next);
          setSelectedSlideId(next[Math.min(at, next.length - 1)]?.id ?? null);
          setSelectedElementId(null);
        },
      },
    ];
  }

  function elementMenu(slideId: string, elementId: string): ContextMenuEntry[] {
    const slide = slideById(slideId);
    const element = slide?.elements.find((entry) => entry.id === elementId);
    if (!slide || !element) return [];
    const last = slide.elements.length - 1;
    const at = slide.elements.findIndex((entry) => entry.id === elementId);
    const reorder = (to: number) =>
      editElementById(slideId, elementId, (elements, index) => {
        const [moved] = elements.splice(index, 1);
        elements.splice(Math.max(0, Math.min(elements.length, to)), 0, moved!);
        return elements;
      });
    const place = (patch: Partial<SlideElement>) =>
      editElementById(slideId, elementId, (elements, index) => {
        elements[index] = { ...elements[index]!, ...patch } as SlideElement;
        return elements;
      });
    const textStyleKeys = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'underline', 'color', 'align', 'verticalAlign', 'lineHeight', 'letterSpacing', 'outlineWidth', 'outlineColor', 'shadow', 'padding', 'backgroundColor', 'borderRadius'] as const;
    return [
      ...(element.type === 'text'
        ? ([{ label: 'Quick edit…', disabled: !canEdit, onSelect: () => openQuickEdit(slideId, elementId) }, 'separator'] as ContextMenuEntry[])
        : []),
      {
        label: 'Arrange',
        disabled: !canEdit || element.locked,
        submenu: [
          { label: 'Bring to front', disabled: at === last, onSelect: () => reorder(last) },
          { label: 'Bring forward', disabled: at === last, onSelect: () => reorder(at + 1) },
          { label: 'Send backward', disabled: at === 0, onSelect: () => reorder(at - 1) },
          { label: 'Send to back', disabled: at === 0, onSelect: () => reorder(0) },
        ],
      },
      {
        label: 'Align on slide',
        disabled: !canEdit || element.locked,
        submenu: [
          { label: 'Left', onSelect: () => place({ x: 0 }) },
          { label: 'Center', onSelect: () => place({ x: Math.round((1920 - element.width) / 2) }) },
          { label: 'Right', onSelect: () => place({ x: 1920 - element.width }) },
          'separator',
          { label: 'Top', onSelect: () => place({ y: 0 }) },
          { label: 'Middle', onSelect: () => place({ y: Math.round((1080 - element.height) / 2) }) },
          { label: 'Bottom', onSelect: () => place({ y: 1080 - element.height }) },
        ],
      },
      ...(element.type === 'text'
        ? ([
            {
              label: 'Copy text style',
              onSelect: () => {
                elementStyleClipboard.current = Object.fromEntries(textStyleKeys.map((key) => [key, element[key]])) as Partial<TextElement>;
                notify('Text style copied.', 'success');
              },
            },
            {
              label: 'Paste text style',
              disabled: !canEdit || !elementStyleClipboard.current,
              onSelect: () => elementStyleClipboard.current && place(elementStyleClipboard.current as Partial<SlideElement>),
            },
          ] as ContextMenuEntry[])
        : []),
      'separator',
      { label: element.locked ? 'Unlock' : 'Lock', disabled: !canEdit, onSelect: () => place({ locked: !element.locked }) },
      {
        label: 'Duplicate',
        disabled: !canEdit,
        onSelect: () =>
          editElementById(slideId, elementId, (elements, index) => {
            elements.splice(index + 1, 0, { ...elements[index]!, id: newId(), x: elements[index]!.x + 30, y: elements[index]!.y + 30 });
            return elements;
          }),
      },
      {
        label: 'Delete',
        danger: true,
        disabled: !canEdit || element.locked,
        onSelect: () => {
          editElementById(slideId, elementId, (elements, index) => {
            elements.splice(index, 1);
            return elements;
          });
          setSelectedElementId(null);
        },
      },
    ];
  }

  async function patchItem(item: ServiceItem, body: Record<string, unknown>) {
    try {
      const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items/${item.id}`, {
        method: 'PATCH',
        body: { ...body, baseUpdatedAt: item.updatedAt },
      });
      setItems((list) => list.map((entry) => (entry.id === data.item.id ? data.item : entry)));
      setService(data.service);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not update the item.', 'error');
    }
  }

  function itemMenu(item: ServiceItem): ContextMenuEntry[] {
    const isCurrent = item.id === currentItemRef.current?.id;
    const sections: Array<[ServiceItem['section'], string]> = [
      ['pre', 'Pre-service'],
      ['warmup', 'Countdown / warm-up'],
      ['service', 'Service'],
      ['post', 'Post-service'],
    ];
    const templates = slideStyles.filter((style) => style.kind === 'template' || style.itemType === item.type || style.kind === 'theme');
    return [
      {
        label: 'Rename…',
        disabled: !canEdit,
        onSelect: () => {
          const title = window.prompt('Item name', item.title)?.trim();
          if (!title || title === item.title) return;
          if (isCurrent) updateItemFields({ title });
          else void patchItem(item, { title });
        },
      },
      {
        label: 'Duplicate',
        disabled: !canEdit,
        onSelect: async () => {
          try {
            const source = item.id === currentItemRef.current?.id ? currentItemRef.current : item;
            const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items`, {
              method: 'POST',
              body: { type: source.type, title: `${source.title} (copy)`, sourceId: source.sourceId, section: source.section, slides: source.slides, meta: source.meta, contentTemplateId: null },
            });
            setItems((list) => sortItems([...list, data.item]));
            setService(data.service);
            notify(`Duplicated ${source.title}. The copy is at the end of its section.`, 'success');
          } catch (caught) {
            notify(caught instanceof Error ? caught.message : 'Could not duplicate the item.', 'error');
          }
        },
      },
      {
        label: 'Set background for all slides',
        disabled: !canEdit || item.type === 'note' || item.slides.length === 0,
        submenu: backgroundChoices(
          (choice) => setItemSlidesBackground(item, mediaBackground(choice.id, choice.kind)),
          () => {
            if (item.id !== currentItemRef.current?.id) chooseItem(item);
            setPicker('item-background');
          },
        ),
      },
      {
        label: 'Move to section',
        disabled: !canEdit,
        submenu: sections.map(([value, label]) => ({
          label,
          checked: item.section === value,
          onSelect: () => {
            if (item.section === value) return;
            // To the end of that section, as one undo step (the keyboard way to do drag and drop).
            void placeItem(item.id, value, null);
          },
        })),
      },
      {
        label: 'Apply style to every slide',
        disabled: !canEdit || item.type === 'note' || templates.length === 0,
        submenu: templates.map((style) => ({
          label: style.name,
          hint: style.kind === 'theme' ? 'theme' : undefined,
          onSelect: () => {
            const source = item.id === currentItemRef.current?.id ? currentItemRef.current : item;
            void writeItemSlides({ [item.id]: source.slides.map((slide) => applySlideStyle(slide, style)) });
          },
        })),
      },
      {
        label: 'Apply default template',
        hint: serviceTemplateFor(item)?.name,
        disabled: !canEdit || item.type === 'note' || item.slides.length === 0 || !serviceTemplateFor(item),
        onSelect: () => void reapplyServiceTemplate([item]),
      },
      ...(item.sourceId && (item.type === 'song' || item.type === 'media')
        ? ([{ label: 'Refresh from library', disabled: !canEdit, onSelect: () => void refreshItem(item) }] as ContextMenuEntry[])
        : []),
      'separator',
      { label: 'Remove from service', danger: true, disabled: !canEdit, onSelect: () => void removeItem(item) },
    ];
  }

  function mediaMenu(media: Media): ContextMenuEntry[] {
    const slideId = currentSlideRef.current?.id;
    return [
      {
        label: 'Set as background for this slide',
        disabled: !canEdit || !slideId,
        onSelect: () =>
          slideId &&
          editSlideById(slideId, (slide) => ({ ...slide, inheritBackground: false, background: backgroundForMedia(media) })),
      },
      { label: 'Set as background for this item', disabled: !canEdit || !currentItemRef.current, onSelect: () => setItemBackground(backgroundForMedia(media)) },
      'separator',
      { label: 'Preview', onSelect: () => window.open(mediaFileUrl(media.id), '_blank', 'noopener') },
    ];
  }

  /**
   * Applies a theme or content template to the current slide, every slide in the current item,
   * every item of the same type (song, scripture…) in the service, or every item. Only styling
   * changes, never the words, and it is one undo step. Applied to all items of a type or to the whole
   * service, it also becomes this service's template (new items use it); a slide or item is just restyled.
   */
  async function applyStyle(styleId: string, scope: StyleScope) {
    const style = findSlideStyle(styleId);
    const item = currentItemRef.current;
    if (!style || !item) return;
    const restyle = (slides: Slide[]) => slides.map((slide) => applySlideStyle(slide, style));
    if (scope === 'slide') {
      const slide = item.slides.find((entry) => entry.id === currentSlide?.id);
      if (!slide) return;
      applySlides(item.slides.map((entry) => (entry.id === slide.id ? applySlideStyle(entry, style) : entry)));
      return;
    }
    const targets =
      scope === 'item'
        ? [item].filter((entry) => entry.type !== 'note')
        : items.filter(
            (entry) =>
              entry.type !== 'note' &&
              entry.slides.length > 0 &&
              (scope === 'type'
                ? entry.type === item.type
                : // Whole service: media items keep their own picture backgrounds unless this is a template.
                  entry.id === item.id || style.kind === 'template' || entry.type !== 'media'),
          );
    if (targets.length === 0) return;
    const before: Record<string, Slide[]> = {};
    const after: Record<string, Slide[]> = {};
    for (const entry of targets) {
      const live = entry.id === item.id ? item : entry;
      before[entry.id] = live.slides;
      after[entry.id] = restyle(live.slides);
    }
    pastRef.current.push(scope === 'item' ? item.slides : { bulk: before });
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    lastHistoryAtRef.current = Date.now();
    setHistoryVersion((value) => value + 1);
    const failed = await writeItemSlides(after);
    if (failed) return;
    if (scope === 'type' || scope === 'service') {
      const next = { ...serviceTemplates };
      if (scope === 'type') next[item.type as TemplateItemType] = style.id;
      else {
        for (const type of CONTENT_TEMPLATE_TYPES) {
          // A theme would replace media items' own pictures, so media keep their template choice then.
          if (type !== 'media' || style.kind === 'template') next[type] = style.id;
        }
      }
      await saveServiceTemplates(next);
    }
    const where =
      scope === 'item'
        ? item.title || 'this item'
        : scope === 'type'
          ? `${targets.length} ${templateTypeLabel(item.type)} in this service`
          : 'the whole service';
    notify(`${style.name} applied to ${where}.`, 'success');
  }

  /**
   * The template an item of this type gets in this service: the service's own choice, else the
   * default from Settings (media: only a background-free template). Templates aren't stored on items.
   */
  function serviceTemplateFor(item: ServiceItem): SlideStyle | null {
    const id = resolveContentTemplateId(item.type, service?.meta, defaultTemplates);
    const style = id ? findSlideStyle(id) : undefined;
    if (!style) return null;
    return item.type === 'media' && style.kind !== 'template' ? null : style;
  }

  /** Saves this service's own templates per item type (empty = use the defaults everywhere). */
  async function saveServiceTemplates(next: DefaultContentTemplates) {
    try {
      const data = await api<{ service: Service }>(`/api/services/${serviceId}`, { method: 'PATCH', body: { contentTemplates: next } });
      setService(data.service);
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not save the service template.', 'error');
    }
  }

  /** "Use default": this service stops overriding the default template for a type. */
  async function resetServiceTemplate(type: TemplateItemType) {
    const next = { ...serviceTemplates };
    delete next[type];
    await saveServiceTemplates(next);
    const fallback = defaultTemplates[type] ? findSlideStyle(defaultTemplates[type]!) : undefined;
    notify(
      fallback
        ? `New ${templateTypeLabel(type)} in this service use the default, ${fallback.name}. Existing slides keep their look.`
        : `New ${templateTypeLabel(type)} in this service get no template. Existing slides keep their look.`,
      'success',
    );
  }

  /**
   * Re-applies the service template (service's own, else the default) to items, as one undo step.
   * Used by the item menu (one item) and "Re-apply service template" (every item).
   */
  async function reapplyServiceTemplate(targets: ServiceItem[]) {
    const current = currentItemRef.current;
    const before: Record<string, Slide[]> = {};
    const after: Record<string, Slide[]> = {};
    for (const entry of targets) {
      const live = current && entry.id === current.id ? current : entry;
      if (live.type === 'note' || live.slides.length === 0) continue;
      const style = serviceTemplateFor(live);
      if (!style) continue;
      before[live.id] = live.slides;
      after[live.id] = live.slides.map((slide) => applySlideStyle(slide, style));
    }
    const count = Object.keys(after).length;
    if (count === 0) {
      notify('No template applies. Choose one in the Style menu, or set a default with "Make default for…".', 'info');
      return;
    }
    pastRef.current.push({ bulk: before });
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    lastHistoryAtRef.current = Date.now();
    setHistoryVersion((value) => value + 1);
    const failed = await writeItemSlides(after);
    if (failed) return;
    notify(`Service template applied to ${count} item${count === 1 ? '' : 's'}.`, 'success');
  }

  /** Saves the current slide's text styling (and optionally its background) as a content template. */
  async function saveContentTemplate() {
    const item = currentItemRef.current;
    const slide = item?.slides.find((entry) => entry.id === currentSlide?.id);
    if (!item || !slide || !templateForm) return;
    const inherited = slideInheritsBackground(slide) ? itemBackground(item.meta) : null;
    const captured = captureSlideStyle(inherited ? { ...slide, background: inherited } : slide, {
      name: templateForm.name,
      itemType: templateForm.itemType,
      includeBackground: templateForm.withBackground,
      preferElementId: selectedElementId,
    });
    if (!captured) {
      notify('This slide has no text to save as a template.', 'error');
      return;
    }
    setSavingContentTemplate(true);
    try {
      const data = await api<{ style: { id: string; name: string } }>('/api/themes', { method: 'POST', body: captured });
      await reloadSlideStyles();
      setStyleChoice(data.style.id);
      setTemplateForm(null);
      notify(`Saved the template "${data.style.name}".`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not save the template.', 'error');
    } finally {
      setSavingContentTemplate(false);
    }
  }

  /** Admins: makes a template the default for new items of a type (or clears it). */
  async function setDefaultTemplate(type: TemplateItemType, styleId: string | null) {
    const next = { ...defaultTemplates };
    if (styleId) next[type] = styleId;
    else delete next[type];
    try {
      const data = await api<{ settings: { defaultContentTemplates?: DefaultContentTemplates } }>('/api/settings', {
        method: 'PUT',
        body: { defaultContentTemplates: next },
      });
      setDefaultTemplates(data.settings.defaultContentTemplates ?? next);
      notify(
        styleId
          ? `New ${templateTypeLabel(type)} will use ${findSlideStyle(styleId)?.name ?? 'this template'}.`
          : `New ${templateTypeLabel(type)} no longer get a default template.`,
        'success',
      );
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not change the default template.', 'error');
    }
  }
  function handlePickedMedia(item: Media) {
    if (!picker) return;
    if (picker === 'loop-pre' || picker === 'loop-post') {
      void addMediaToSection(item, picker === 'loop-pre' ? 'pre' : 'post');
      setPicker(null);
      return;
    }
    if (picker === 'countdown') {
      const seconds = item.duration > 0 ? Math.round(item.duration) : sections.countdown.seconds;
      saveSections({ ...sections, countdown: { ...sections.countdown, enabled: true, mediaId: item.id, seconds } });
      setPicker(null);
      return;
    }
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
      commitPendingText();
      await flushSave();
      const form = new FormData();
      form.append('file', file);
      const data = await api<{
        item: ServiceItem;
        service: Service;
        media?: Media[];
        pages: number;
        pictureSlides?: number;
        warnings?: string[];
      }>(
        isPptx ? `/api/services/${serviceId}/import/pptx` : `/api/services/${serviceId}/import/pdf`,
        { method: 'POST', body: form },
      );
      if (Array.isArray(data.media)) setMedia((current) => [...data.media!, ...current]);
      setItems((current) => sortItems([...current, data.item]));
      setSelectedItemId(data.item.id);
      setSelectedSlideId(data.item.slides[0]?.id ?? null);
      setSelectedElementId(null);
      setService(data.service);
      const pictures = isPptx && data.pictureSlides ? ` (${data.pictureSlides} as picture${data.pictureSlides === 1 ? '' : 's'})` : '';
      notify(
        `Imported ${data.pages} presentation slide${data.pages === 1 ? '' : 's'} from ${isPptx ? 'PowerPoint' : 'PDF'}${pictures}.`,
        'success',
      );
      if (data.warnings && data.warnings.length > 0) notify(data.warnings.join(' '), 'info');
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

  /** Opens the publish dialog; with sign-off required, first refresh which sign-offs are current. */
  async function openPublish() {
    setPublishOpen(true);
    if (!signoffRequired) return;
    try {
      const data = await api<ServiceResponse>(`/api/services/${serviceId}`);
      setService((current) => (current ? { ...current, updatedAt: data.service.updatedAt, version: data.service.version } : current));
      setApprovals(data.approvals ?? []);
    } catch {
      // Keep what we have; the server still checks sign-off when publishing.
    }
  }

  async function toggleApproval() {
    if (!user || !service) return;
    // A sign-off from before the latest changes doesn't count; pressing again renews it.
    const mine = approvals.find((approval) => approval.userId === user.id && approval.createdAt >= service.updatedAt);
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

  /**
   * Applies the text view's draft to the current item's slides, the same way the old
   * "Apply text" button did (same parsing, undo step, autosave). It runs automatically:
   * debounced while typing, and right away when leaving text view, switching items or
   * leaving the page. Empty text is never applied (the slides are left as they were).
   * Returns false when nothing was applied.
   */
  function commitPlainText(draft = slideTextDraft): boolean {
    const item = currentItemRef.current;
    if (!item || !canEdit) return false;
    // Keep the selected slide when it still exists; otherwise select the first one.
    const keepSelection = (slides: Slide[]) =>
      setSelectedSlideId((current) => (slides.some((slide) => slide.id === current) ? current : (slides[0]?.id ?? null)));
    if (item.type === 'song') {
      const result = songItemFromText(draft, item.slides, itemGroups(item));
      if (result.slides.length === 0) return false;
      pushHistory();
      const meta = { ...item.meta, songGroups: result.groups };
      setItems((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, slides: result.slides, meta: { ...entry.meta, songGroups: result.groups } } : entry)),
      );
      // Update the ref now so an immediate save (switching item, leaving the page) includes the edit.
      currentItemRef.current = { ...item, slides: result.slides, meta };
      keepSelection(result.slides);
      setSlideTextDirty(false);
      scheduleSave();
      return true;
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

    const blocks = parseBlocks(draft);
    if (blocks.length === 0) return false;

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
    currentItemRef.current = { ...item, slides: nextSlides };
    keepSelection(nextSlides);
    setSelectedElementId(null);
    setSlideTextDirty(false);
    return true;
  }

  /** Applies any unapplied text-view edits now (before leaving text view or the item). */
  function commitPendingText() {
    if (!slideTextMode || !slideTextDirty) return;
    if (!commitPlainText()) notify('The text view is empty, so the slides were left unchanged.', 'info');
  }

  /** Back to the slide (Design) view, keeping the text edits. */
  function leaveTextMode() {
    commitPendingText();
    setSlideTextMode(false);
  }
  // The debounce timer and page-unmount cleanup always call the latest version.
  pendingTextCommitRef.current = () => {
    if (slideTextMode && slideTextDirty) commitPlainText();
  };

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
                {collaborators.slice(0, 5).map((person) => (
                  <PersonAvatar
                    key={person.id}
                    id={person.id}
                    name={person.name}
                    title={`${person.name}${person.id === user?.id ? ' (you)' : ''}${person.focus?.itemId ? ` · on ${items.find((entry) => entry.id === person.focus?.itemId)?.title ?? 'an item'}` : ''}`}
                  />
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
          <button
            type="button"
            className="icon-button comments-button"
            onClick={() => setCommentsOpen(true)}
            title={unresolvedComments > 0 ? `Comments (${unresolvedComments} open)` : 'Comments'}
            aria-label="Comments"
          >
            <MessageSquare size={16} />
            {unresolvedComments > 0 ? <span className="comment-count">{unresolvedComments}</span> : null}
          </button>
          <button type="button" className="icon-button" onClick={() => window.print()} title="Print the plan as a run sheet" aria-label="Print">
            <Printer size={16} />
          </button>
          <button type="button" className="icon-button" onClick={() => void openHistory()} title="History: published versions" aria-label="History">
            <History size={16} />
          </button>
          {canEdit ? (
            <>
              <button type="button" className="icon-button" onClick={() => void openShare()} title="Share a read-only review link" aria-label="Share">
                <Share2 size={16} />
              </button>
              <button type="button" className="icon-button" onClick={() => void openAudience()} title="Audience: live lyrics and polls" aria-label="Audience">
                <Users size={16} />
              </button>
              <button type="button" className="icon-button" onClick={() => void openSpotify()} title="Spotify: pre/post-service playlist" aria-label="Spotify">
                <Music2 size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => void duplicateService()}
                disabled={duplicating}
                title={duplicating ? 'Duplicating…' : 'Duplicate this service'}
                aria-label="Duplicate"
              >
                <Copy size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => void saveAsTemplate()}
                disabled={savingTemplate}
                title={savingTemplate ? 'Saving template…' : 'Save as a template'}
                aria-label="Save as template"
              >
                <LayoutTemplate size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => { saveErrorRef.current = false; void flushSave(); }}
                disabled={saveState === 'saving'}
                title="Save now"
                aria-label="Save"
              >
                <Save size={16} />
              </button>
              <button type="button" className="button primary small" onClick={() => void openPublish()} disabled={!currentItem} title="Publish this service">
                <Send size={14} /> Publish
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

      <div
        className={`editor-body mobile-${mobilePanel}`}
        style={{
          ...(leftWidth !== null ? { ['--editor-left-w' as string]: `${leftWidth}px` } : {}),
          ...(rightWidth !== null ? { ['--editor-right-w' as string]: `${rightWidth}px` } : {}),
        }}
      >
        <aside className="editor-left" ref={leftColumnRef}>
          <ColumnResizeHandle
            side="right"
            label="Resize the service order column"
            width={() => leftColumnRef.current?.getBoundingClientRect().width ?? 276}
            min={200}
            max={560}
            onResize={setLeftWidth}
            onReset={() => setLeftWidth(null)}
          />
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
                  title={importingPdf ? 'Importing slides…' : 'Import slides from PowerPoint or PDF (Keynote: export to PDF first)'}
                  aria-label="Import slides from PowerPoint or PDF"
                  onClick={() => pdfInputRef.current?.click()}
                  disabled={importingPdf}
                >
                  <FileUp size={17} />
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
                  placeholder="Search name, tag or folder"
                />
              </div>
              {mediaBankFolders.length > 0 || mediaBankTags.length > 0 ? (
                <div className="media-bank-filter">
                  {mediaBankFolders.length > 0 ? (
                    <select value={mediaBankFolder} onChange={(event) => setMediaBankFolder(event.target.value)} aria-label="Folder">
                      <option value="">All folders</option>
                      {mediaBankFolders.map((folder) => (
                        <option value={folder.path} key={folder.path}>
                          {'\u00a0\u00a0'.repeat(folder.path.split('/').length - 1)}{folder.name} ({folder.count})
                        </option>
                      ))}
                      <option value={NO_FOLDER}>No folder</option>
                    </select>
                  ) : null}
                  {mediaBankTags.length > 0 ? (
                    <select value={mediaBankTag} onChange={(event) => setMediaBankTag(event.target.value)} aria-label="Tag">
                      <option value="">All tags</option>
                      {mediaBankTags.map((tag) => (
                        <option value={tag.name} key={tag.name}>#{tag.name} ({tag.count})</option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ) : null}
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
                    onContextMenu={(event) => openContextMenu(event, () => mediaMenu(item))}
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
          <div className="section-cards">
            {renderSectionCard('pre')}
            {renderSectionCard('countdown')}
            {renderSectionCard('service')}
            {renderSectionCard('post')}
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
                    actions={
                      typeof currentItem.meta?.songId === 'string' && canEdit ? (
                        <button
                          type="button"
                          className="button small ghost"
                          onClick={() => void saveArrangementsToSong()}
                          title="Save these arrangements to the song library"
                        >
                          <Save size={13} /> Save to song
                        </button>
                      ) : null
                    }
                  />
                </details>
              ) : null}

              <div className="canvas-toolbar" role="toolbar" aria-label="Slide tools">
                <div className="tool-group tool-segmented" role="group" aria-label="Editing mode">
                  <button
                    type="button"
                    className={!slideTextMode ? 'tool-button icon active' : 'tool-button icon'}
                    onClick={leaveTextMode}
                    title="Design: edit the slide visually"
                    aria-label="Design mode"
                    aria-pressed={!slideTextMode}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className={slideTextMode ? 'tool-button icon active' : 'tool-button icon'}
                    onClick={openPlainTextMode}
                    title="Text: edit all slides as plain text"
                    aria-label="Text mode"
                    aria-pressed={slideTextMode}
                  >
                    <AlignLeft size={13} />
                  </button>
                </div>
                {slideTextMode ? null : (
                  <div className="tool-group">
                    <button type="button" className="tool-button icon" onClick={addText} disabled={!canEdit || !currentSlide} title="Add text box" aria-label="Add text box">
                      <Type size={14} />
                    </button>
                    <button type="button" className="tool-button icon" onClick={() => setPicker('new-image')} disabled={!canEdit || !currentSlide} title="Add image" aria-label="Add image">
                      <ImageIcon size={14} />
                    </button>
                    <button type="button" className="tool-button icon" onClick={addShape} disabled={!canEdit || !currentSlide} title="Add shape" aria-label="Add shape">
                      <Shapes size={14} />
                    </button>
                  </div>
                )}
                {currentSlide && !slideTextMode ? (
                  <div className="tool-group bg-cue-control" role="group" aria-label="Slide background cue">
                    <span className="tool-micro" aria-hidden="true">BG</span>
                    <button
                      type="button"
                      className={slideInheritsBackground(currentSlide) ? 'tool-button icon active' : 'tool-button icon'}
                      onClick={() => updateSlide({ inheritBackground: true })}
                      disabled={!canEdit}
                      title="Background: carry over the current cue (the item's background or the last one before this slide)"
                      aria-label="Carry over background"
                      aria-pressed={slideInheritsBackground(currentSlide)}
                    >
                      <CornerDownRight size={14} />
                    </button>
                    <details className="tool-menu-wrap" ref={bgCueMenuRef}>
                      <summary
                        className={!slideInheritsBackground(currentSlide) ? 'tool-button icon wide active' : 'tool-button icon wide'}
                        title="Background: start a new cue on this slide (image/video, gradient or color). It carries to following slides until the next cue."
                        aria-label="New background cue"
                        aria-disabled={!canEdit}
                        onClick={(event) => { if (!canEdit) event.preventDefault(); }}
                      >
                        <Wallpaper size={14} /><ChevronDown size={10} />
                      </summary>
                      <div className="tool-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => { closeBgCueMenu(); setPicker('background'); }}>
                          <ImageIcon size={14} /> Image / video…
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            closeBgCueMenu();
                            updateSlide({ background: { type: 'gradient', angle: 135, start: '#0b1020', end: '#1e293b' } });
                          }}
                        >
                          <Square size={14} /> Gradient
                        </button>
                        <label className="tool-menu-color">
                          <input
                            type="color"
                            value={displaySlide(currentSlide).background.type === 'color' ? (displaySlide(currentSlide).background as { color: string }).color : '#0b1020'}
                            onChange={(event) => updateSlide({ background: { type: 'color', color: event.target.value } })}
                          />
                          Solid color
                        </label>
                        <p className="tool-menu-hint">Fine-tune the background in the Inspector on the right.</p>
                      </div>
                    </details>
                  </div>
                ) : null}
                <div className="tool-group">
                  <button
                    type="button"
                    className={showGrid ? 'tool-button icon active' : 'tool-button icon'}
                    onClick={toggleGrid}
                    title="Show grid"
                    aria-label="Show grid"
                    aria-pressed={showGrid}
                  >
                    <Grid3x3 size={14} />
                  </button>
                  <button
                    type="button"
                    className={snapToGrid ? 'tool-button icon active' : 'tool-button icon'}
                    onClick={toggleSnap}
                    title="Snap to 10px grid"
                    aria-label="Snap to grid"
                    aria-pressed={snapToGrid}
                  >
                    <Magnet size={14} />
                  </button>
                  <button type="button" className="tool-button icon" title="Undo" aria-label="Undo" onClick={undo} disabled={!canEdit || !historyAvailable}>
                    <Undo2 size={14} />
                  </button>
                  <button type="button" className="tool-button icon" title="Redo" aria-label="Redo" onClick={redo} disabled={!canEdit || !redoAvailable}>
                    <Redo2 size={14} />
                  </button>
                </div>
                <div className="tool-group">
                  <span
                    className="tool-counter"
                    title={`${currentItem.title} · ${currentSlide?.label || 'Slide'} · ${slideCount} slides in the service`}
                  >
                    {Math.max(1, currentItem.slides.findIndex((slide) => slide.id === currentSlide?.id) + 1)}/{currentItem.slides.length}
                  </span>
                  <details className="tool-menu-wrap tool-overflow">
                    <summary className="tool-button icon" title="More: item details, scripture lines, slide style, item background" aria-label="More tools">
                      <Ellipsis size={14} />
                    </summary>
                    <div className="tool-menu tool-menu-wide">
                      <div className="tool-menu-row" title="This item's title and service section">
                        <span className="tool-inline">Item</span>
                        <input
                          className="tool-menu-input"
                          value={currentItem.title}
                          onChange={(event) => updateItemFields({ title: event.target.value })}
                          disabled={!canEdit}
                          aria-label="Item title"
                        />
                        <select
                          className="tool-menu-select"
                          value={currentItem.section}
                          onChange={(event) => updateItemFields({ section: event.target.value as ServiceItem['section'] })}
                          disabled={!canEdit}
                          aria-label="Service section"
                        >
                          <option value="pre">Pre-service</option>
                          <option value="warmup">Warm-up</option>
                          <option value="service">Service</option>
                          <option value="post">Post-service</option>
                        </select>
                        <span className="tool-inline muted">{currentSlide?.label || 'Slide'} · {slideCount} total</span>
                      </div>
                      {currentItem.type === 'scripture' && currentSlide ? (
                        <div className="tool-menu-row" title="Split the passage into slides of this many lines. Changing the size reflows it.">
                          <span className="tool-inline">Scripture</span>
                          <label className="tool-inline">
                            Lines
                            <select
                              className="tool-menu-select"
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
                              className="tool-menu-input narrow"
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
                            />
                          </label>
                        </div>
                      ) : null}
                      {currentItem.slides.length > 0 && slideStyles.length > 0 ? (() => {
                        const type: TemplateItemType | null = currentItem.type;
                        const forType = slideStyles.filter((style) => type && style.itemType === type);
                        const rest = slideStyles.filter((style) => !forType.includes(style));
                        const defaultId = type ? defaultTemplates[type] : undefined;
                        const optionLabel = (style: (typeof slideStyles)[number]) => (style.id === defaultId ? `${style.name} (default)` : style.name);
                        return (
                          <>
                            <div className="tool-menu-row" title="Apply a content template or theme. Only the styling changes, never the words.">
                              <span className="tool-inline">Style</span>
                              <select className="tool-menu-select" value={styleChoice} onChange={(event) => setStyleChoice(event.target.value)} disabled={!canEdit}>
                                {forType.length > 0 && type ? (
                                  <optgroup label={`${templateTypeLabel(type).replace(/^./, (c) => c.toUpperCase())} templates`}>
                                    {forType.map((style) => <option key={style.id} value={style.id}>{optionLabel(style)}</option>)}
                                  </optgroup>
                                ) : null}
                                {rest.some((style) => style.kind === 'template') ? (
                                  <optgroup label="Templates (keep background)">
                                    {rest.filter((style) => style.kind === 'template').map((style) => <option key={style.id} value={style.id}>{optionLabel(style)}</option>)}
                                  </optgroup>
                                ) : null}
                                <optgroup label="Themes">
                                  {rest.filter((style) => style.kind === 'theme').map((style) => <option key={style.id} value={style.id}>{optionLabel(style)}</option>)}
                                </optgroup>
                              </select>
                              <select className="tool-menu-select" value={styleScope} onChange={(event) => setStyleScope(event.target.value as StyleScope)} disabled={!canEdit}>
                                <option value="slide">to this slide</option>
                                <option value="item">to all slides in this item</option>
                                {type ? <option value="type">to all {templateTypeLabel(type)} in this service</option> : null}
                                <option value="service">to every item in the service</option>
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
                            {type ? (
                              (() => {
                                const ownId = serviceTemplates[type];
                                const own = ownId ? findSlideStyle(ownId) : undefined;
                                const fallback = defaultTemplates[type] ? findSlideStyle(defaultTemplates[type]!) : undefined;
                                return (
                                  <div className="tool-menu-row service-template-row" title={`What new ${templateTypeLabel(type)} added to this service start with`}>
                                    <span className="tool-inline">Service template</span>
                                    <span className="service-template-value">
                                      {own ? (
                                        <>
                                          <strong>{own.name}</strong>
                                          <span className="muted"> (overrides default {fallback ? fallback.name : 'none'})</span>
                                        </>
                                      ) : fallback ? (
                                        <>
                                          <strong>{fallback.name}</strong>
                                          <span className="muted"> (default for {templateTypeLabel(type)})</span>
                                        </>
                                      ) : (
                                        <span className="muted">None: no default for {templateTypeLabel(type)}</span>
                                      )}
                                    </span>
                                    {own && canEdit ? (
                                      <button type="button" className="tool-button" onClick={() => void resetServiceTemplate(type)}>
                                        Use default
                                      </button>
                                    ) : null}
                                  </div>
                                );
                              })()
                            ) : null}
                            {type && canEdit ? (
                              <div className="tool-menu-row">
                                <button
                                  type="button"
                                  className={templateForm ? 'tool-button active' : 'tool-button'}
                                  onClick={() => setTemplateForm((current) => (current ? null : { name: `${currentItem.title || 'New'} style`.slice(0, 80), itemType: type, withBackground: false }))}
                                  title="Save this slide's text style (font, size, color, position, shadow) as a template"
                                >
                                  Save as content template…
                                </button>
                                <button
                                  type="button"
                                  className="tool-button"
                                  onClick={() => void reapplyServiceTemplate(items)}
                                  title="Restyle every item with this service's template for its type (or the default where the service has none). One undo step."
                                >
                                  Re-apply service template
                                </button>
                                {user?.role === 'admin' && styleChoice ? (
                                  defaultId === styleChoice ? (
                                    <button type="button" className="tool-button active" onClick={() => void setDefaultTemplate(type, null)} title={`New ${templateTypeLabel(type)} use this template. Click to stop.`}>
                                      Default for {templateTypeLabel(type)} ✓
                                    </button>
                                  ) : (
                                    <button type="button" className="tool-button" onClick={() => void setDefaultTemplate(type, styleChoice)} title={`New ${templateTypeLabel(type)} added to any service start with the selected style`}>
                                      Make default for {templateTypeLabel(type)}
                                    </button>
                                  )
                                ) : null}
                              </div>
                            ) : null}
                            {templateForm && type ? (
                              <form
                                className="tool-menu-row"
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  void saveContentTemplate();
                                }}
                              >
                                <input
                                  className="tool-menu-input"
                                  value={templateForm.name}
                                  maxLength={80}
                                  onChange={(event) => setTemplateForm({ ...templateForm, name: event.target.value })}
                                  aria-label="Template name"
                                  placeholder="Template name"
                                  autoFocus
                                />
                                <select
                                  className="tool-menu-select"
                                  value={templateForm.itemType}
                                  onChange={(event) => setTemplateForm({ ...templateForm, itemType: event.target.value as TemplateItemType })}
                                  aria-label="Use for"
                                >
                                  {(Object.keys(TEMPLATE_TYPE_LABELS) as TemplateItemType[]).map((value) => (
                                    <option key={value} value={value}>for {templateTypeLabel(value)}</option>
                                  ))}
                                </select>
                                <label className="tool-inline" title="Also save this slide's background with the template">
                                  <input
                                    type="checkbox"
                                    checked={templateForm.withBackground}
                                    onChange={(event) => setTemplateForm({ ...templateForm, withBackground: event.target.checked })}
                                  />
                                  Background
                                </label>
                                <button type="submit" className="tool-button" disabled={savingContentTemplate || !templateForm.name.trim()}>
                                  {savingContentTemplate ? 'Saving…' : 'Save template'}
                                </button>
                              </form>
                            ) : null}
                          </>
                        );
                      })() : null}
                      {currentItem.slides.length > 0 ? (
                        <div className="tool-menu-row" title="One background for every slide in this item. A slide's own background still wins.">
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
                    </div>
                  </details>
                </div>
              </div>

              {slideTextMode ? (
                <div className="plain-text-editor">
                  <div className="plain-text-head">
                    <div>
                      <strong>{currentItem.type === 'song' ? 'Lyrics and slide breaks' : 'Plain-text slide editor'}</strong>
                    </div>
                  </div>
                  <textarea
                    readOnly={!canEdit}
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
                  <div className="canvas-stage-wrap">
                  <div
                    className={canvasZoom ? 'canvas-stage zoomed' : 'canvas-stage'}
                    onDragOver={(event) => {
                      if (event.dataTransfer.types.includes('application/x-anthem-media')) event.preventDefault();
                    }}
                    onDrop={handleSlideDrop}
                    ref={canvasStageRef}
                  >
                    {currentSlide && previewAspect !== '16:9' ? (
                      // Read-only look at how a screen of another shape shows this slide (Smart fit).
                      <div className="canvas-frame canvas-aspect-preview" style={{ aspectRatio: previewAspect === '4:3' ? '4 / 3' : '16 / 10', width: `min(100%, calc((100vh - 320px) * ${previewAspect === '4:3' ? 1.3333 : 1.6}))` }}>
                        <SlideView slide={displaySlide(currentSlide)} resolveMedia={resolveMedia} resolveMediaKind={resolveMediaKind} mediaTrim={mediaTrim} preview fit="smart" />
                        <span className="canvas-aspect-note">{previewAspect} preview (Smart fit) · switch to 16:9 to edit</span>
                      </div>
                    ) : currentSlide ? (
                      <SlideCanvas
                        slide={displaySlide(currentSlide)}
                        onContextMenu={(event, elementId) => {
                          const slideId = currentSlide.id;
                          if (elementId) {
                            setSelectedElementId(elementId);
                            openContextMenu(event, () => elementMenu(slideId, elementId));
                          } else openContextMenu(event, () => slideMenu(slideId));
                        }}
                        selectedIds={selectedElementIds}
                        remoteSelections={othersOn(currentItem.id)
                          .filter((person) => person.focus?.slideId === currentSlide.id)
                          .flatMap((person) => (person.focus?.elementIds ?? []).map((elementId) => ({ elementId, name: person.name, color: personColor(person.id) })))}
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
                        zoom={canvasZoom}
                        playMotion={playMotion && slideHasMotion(displaySlide(currentSlide), resolveMediaKind)}
                        onScaleChange={setCanvasScale}
                      />
                    ) : (
                      <div className="empty-inline">This item has no slides yet. Add one below.</div>
                    )}
                  </div>
                  {currentSlide ? (
                    <div className="canvas-zoom-controls" role="group" aria-label="Canvas zoom">
                      {slideHasMotion(displaySlide(currentSlide), resolveMediaKind) ? (
                        <button
                          type="button"
                          className={playMotion ? 'active' : ''}
                          onClick={() => changePlayMotion(!playMotion)}
                          title={playMotion ? 'Pause motion (show a still frame while editing)' : 'Play motion (video backgrounds and animations)'}
                          aria-label={playMotion ? 'Pause motion' : 'Play motion'}
                          aria-pressed={playMotion}
                        >
                          {playMotion ? <Pause size={13} /> : <Play size={13} />}
                        </button>
                      ) : null}
                      {(['16:9', '16:10', '4:3'] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={previewAspect === value ? 'active' : ''}
                          onClick={() => setPreviewAspect(value)}
                          title={value === '16:9' ? 'Edit the 16:9 slide' : `Preview on a ${value} screen (Smart fit: text keeps its size and place)`}
                          aria-pressed={previewAspect === value}
                        >
                          {value}
                        </button>
                      ))}
                      <span className="canvas-zoom-divider" aria-hidden="true" />
                      <button type="button" onClick={() => zoomCanvasBy(1 / 1.25)} title="Zoom out (Ctrl + wheel)" aria-label="Zoom out">
                        <ZoomOut size={13} />
                      </button>
                      <button
                        type="button"
                        className="canvas-zoom-value"
                        onClick={() => setCanvasZoom(1)}
                        title="Actual size (100%)"
                        aria-label={`Zoom ${Math.round((canvasZoom ?? canvasScale) * 100)}%. Click for actual size.`}
                      >
                        {Math.round((canvasZoom ?? canvasScale) * 100)}%
                      </button>
                      <button type="button" onClick={() => zoomCanvasBy(1.25)} title="Zoom in (Ctrl + wheel)" aria-label="Zoom in">
                        <ZoomIn size={13} />
                      </button>
                      <button
                        type="button"
                        className={canvasZoom === null ? 'active' : ''}
                        onClick={() => setCanvasZoom(null)}
                        title="Fit the slide to the canvas"
                        aria-label="Fit"
                        aria-pressed={canvasZoom === null}
                      >
                        <Maximize size={13} />
                      </button>
                    </div>
                  ) : null}
                  </div>

                  <Filmstrip
                    people={Object.fromEntries(
                      currentItem.slides.map((slide) => [
                        slide.id,
                        othersOn(currentItem.id).filter((person) => person.focus?.slideId === slide.id),
                      ]),
                    )}
                    slides={currentItem.slides.map(displaySlide)}
                    backgroundCues={currentItem.slides.map((slide) => backgroundCues.get(`${currentItem.id}:${slide.id}`) ?? null)}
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
                    onSlideContextMenu={(event, slideId) => {
                      setSelectedSlideId(slideId);
                      setSelectedElementId(null);
                      openContextMenu(event, () => slideMenu(slideId));
                    }}
                    resolveMedia={resolveMedia}
                    resolveMediaKind={resolveMediaKind}
                  />
                </>
              )}
            </>
          )}
        </main>

        <aside className="editor-right" ref={rightColumnRef}>
          <ColumnResizeHandle
            side="left"
            label="Resize the inspector"
            width={() => rightColumnRef.current?.getBoundingClientRect().width ?? 316}
            min={240}
            max={600}
            onResize={setRightWidth}
            onReset={() => setRightWidth(null)}
          />
          {currentItem && currentItem.type !== 'note' && currentSlide ? (
            <Inspector
              slide={currentSlide}
              element={selectedElement}
              selectedElements={selectedElements}
              media={mediaWithBuiltIns}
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
        section={addSection}
        onClose={() => {
          setAddOpen(false);
          setAddSection('service');
        }}
        onAdded={(item, updatedService) => {
          // Keep text-view edits on the item being left, and save it before switching.
          commitPendingText();
          void flushSave();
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

      <Modal
        open={Boolean(quickEdit)}
        title={quickEdit ? `Quick edit: ${quickEdit.label}` : 'Quick edit'}
        onClose={() => setQuickEdit(null)}
        footer={
          <>
            <button type="button" className="button ghost" onClick={() => setQuickEdit(null)}>Cancel</button>
            <button type="button" className="button primary" onClick={saveQuickEdit}>Save</button>
          </>
        }
      >
        {quickEdit ? (
          <textarea
            className="quick-edit-text"
            value={quickEdit.text}
            autoFocus
            rows={Math.min(12, Math.max(3, quickEdit.text.split(String.fromCharCode(10)).length + 1))}
            onChange={(event) => setQuickEdit({ ...quickEdit, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                saveQuickEdit();
              }
            }}
            aria-label="Slide text"
          />
        ) : null}
        <p className="muted" style={{ fontSize: 11, margin: '6px 0 0' }}>Ctrl+Enter saves. Changes reach the booth when you publish.</p>
      </Modal>

      <input
        ref={importInputRef}
        type="file"
        hidden
        data-testid="section-import-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) void importFiles(files, importSectionRef.current);
        }}
      />
      {uploads.length > 0 ? (
        <div className="section-uploads" role="status" aria-live="polite">
          {uploads.map((entry) => (
            <div className={`section-upload ${entry.error ? 'has-error' : entry.done ? 'is-done' : ''}`} key={entry.key}>
              <span className="section-upload-name">{entry.name}</span>
              {entry.error ? (
                <>
                  <span className="section-upload-error">{entry.error}</span>
                  <button type="button" className="tiny-button" aria-label="Dismiss" onClick={() => setUploads((current) => current.filter((item) => item.key !== entry.key))}>
                    <X size={12} />
                  </button>
                </>
              ) : (
                <>
                  <span className="section-upload-bar"><span style={{ width: `${entry.percent}%` }} /></span>
                  <span className="section-upload-percent">{entry.done ? 'Added' : `${entry.percent}%`}</span>
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}

      <MediaPicker
        open={Boolean(picker)}
        media={media}
        filter={
          picker === 'countdown'
            ? 'video'
            : picker === 'background' || picker === 'item-background' || picker === 'loop-pre' || picker === 'loop-post'
              ? 'any'
              : 'image'
        }
        title={
          picker === 'item-background'
            ? 'Choose a background for this whole item'
            : picker === 'background'
              ? 'Choose a background'
              : picker === 'loop-pre' || picker === 'loop-post'
                ? `Add a picture or video to the ${picker === 'loop-pre' ? 'Pre-Service' : 'Post-Service'} loop`
                : picker === 'countdown'
                  ? 'Choose the countdown video'
                  : 'Choose an image'
        }
        showBuiltIns={picker === 'background' || picker === 'item-background' || picker === 'loop-pre' || picker === 'loop-post'}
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
            <button
              type="button"
              className="button primary"
              onClick={() => void publish()}
              disabled={publishing || (signoffRequired && freshApprovals.length === 0)}
              title={signoffRequired && freshApprovals.length === 0 ? 'Needs a sign-off after the latest changes' : undefined}
            >
              {publishing ? 'Publishing…' : 'Publish service'}
            </button>
          </>
        }
      >
        {signoffRequired ? (
          <>
            <div className="signoff-head">
              <div>
                <span className="eyebrow">Team</span>
                <h3>Sign-off</h3>
              </div>
              <span className="muted">{freshApprovals.length} for the latest changes</span>
            </div>
            <div className="signoff-list">
              {approvals.length === 0 ? (
                <p className="muted">No one has signed off on this service yet.</p>
              ) : (
                approvals.map((approval) => (
                  <div className="signoff-row" key={approval.userId}>
                    <span className="signoff-check">{approval.createdAt >= service.updatedAt ? '✓' : '○'}</span>
                    <strong>{approval.userName}</strong>
                    <span>
                      {formatDateTime(approval.createdAt)}
                      {approval.createdAt >= service.updatedAt ? '' : ' · before the latest changes'}
                    </span>
                  </div>
                ))
              )}
              {freshApprovals.length === 0 ? (
                <p className="muted">Publishing needs a sign-off made after the latest changes.</p>
              ) : null}
              <button type="button" className="button small ghost" onClick={() => void toggleApproval()}>
                {freshApprovals.some((approval) => approval.userId === user?.id) ? 'Remove my sign-off' : 'Approve this service'}
              </button>
            </div>
          </>
        ) : null}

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
