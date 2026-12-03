/** `musician`: worship-team tablets (/band). Reads services and songs; can change song order, arrangements and charts. */
export type Role = 'admin' | 'editor' | 'viewer' | 'musician';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface AuthSession {
  token: string;
  user: User;
  expiresAt: string;
}

export interface SongSection {
  id: string;
  label: string;
  text: string;
  /** Optional chord chart for the band. Shown on stage, never on audience slides. */
  chords: string;
}

export interface Song {
  id: string;
  title: string;
  author: string;
  ccli: string;
  copyright: string;
  songKey: string;
  tempo: string;
  sections: SongSection[];
  /** Ordered section IDs. Repeated IDs are allowed. Empty means the natural section order. */
  arrangement: string[];
  /** Named arrangements (ProPresenter style). \rrangement\ mirrors the active one. */
  arrangements?: import('./arrangement.js').SongArrangement[];
  activeArrangementId?: string;
  /** Where the song was imported from (CCLI SongSelect), with its stored files. */
  source?: import('./songSource.js').SongSource | null;
  /** CCLI's own details for the song (writers, publishers, administrators…), from SongSelect or a song file. */
  ccliMeta?: import('./ccli.js').CcliSongMeta | null;
  createdAt: string;
  updatedAt: string;
}

export type MediaKind = 'image' | 'video' | 'audio' | 'other';
export type MediaStatus = 'processing' | 'ready' | 'error';

export interface Media {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  width: number;
  height: number;
  duration: number;
  status: MediaStatus;
  error: string | null;
  thumbFilename: string | null;
  tags: string[];
  folder: string;
  /** Seconds trimmed from the start when used as a video item. */
  trimStart: number;
  /** Seconds from the start where playback should stop; 0 means the full duration. */
  trimEnd: number;
  hasAlpha: boolean;
  createdAt: string;
}

export interface CustomFont {
  id: string;
  name: string;
  filename: string;
  mimeType: string;
  createdAt: string;
}

export type ServiceStatus = 'draft' | 'in_review' | 'ready' | 'archived';
export type ServiceItemType = 'song' | 'scripture' | 'media' | 'slides' | 'note';
export type ServiceSection = 'pre' | 'warmup' | 'service' | 'post';

export interface Service {
  id: string;
  title: string;
  serviceDate: string;
  serviceTime: string;
  status: ServiceStatus;
  notes: string;
  spotifyPlaylistId?: string;
  spotifyPlaylistName?: string;
  /** Per-service settings (JSON): `sections` = Pre-Service/Countdown/Service/Post-Service. */
  meta?: Record<string, unknown>;
  version: number;
  publishedVersion: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceItem {
  id: string;
  serviceId: string;
  position: number;
  section: ServiceSection;
  type: ServiceItemType;
  title: string;
  sourceId: string | null;
  slides: Slide[];
  notes: string;
  meta: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceApproval {
  userId: string;
  userName: string;
  note: string;
  createdAt: string;
}

export interface Comment {
  id: string;
  serviceId: string;
  itemId: string | null;
  userId: string;
  userName: string;
  body: string;
  resolved: boolean;
  createdAt: string;
}

export interface SnapshotPayload {
  service: Service;
  items: ServiceItem[];
  media: Media[];
  fonts?: CustomFont[];
  churchName: string;
  createdAt: string;
}

export interface Snapshot {
  id: string;
  serviceId: string;
  version: number;
  createdBy: string;
  createdAt: string;
  payload: SnapshotPayload;
}

export interface Settings {
  churchName: string;
}

export interface BibleTranslation {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  copyright: string;
  sourceFilename: string;
  verseCount: number;
  createdAt: string;
  /** 'api.bible' for a translation looked up live with the church's API.Bible key. */
  provider?: 'file' | 'api.bible';
}

export interface BibleVerse {
  bookId: string;
  bookName: string;
  testament: 'Old' | 'New';
  bookOrder: number;
  chapter: number;
  verse: number;
  text: string;
}

export interface BiblePassage {
  translation: BibleTranslation;
  reference: string;
  verses: BibleVerse[];
  text: string;
}

export interface BibleImportSummary {
  translation: BibleTranslation;
  books: number;
  chapters: number;
  verses: number;
  warnings: string[];
}

export type SlideBackground =
  | { type: 'color'; color: string }
  | {
      type: 'media';
      mediaId: string;
      fit: 'cover' | 'contain';
      overlayColor?: string;
      overlayOpacity?: number;
      keyColor?: string;
      keyTolerance?: number;
    }
  | {
      type: 'gradient';
      angle: number;
      start: string;
      end: string;
    };

export type ElementAnimationType =
  | 'none'
  | 'fade'
  | 'slide-up'
  | 'slide-down'
  | 'slide-left'
  | 'slide-right'
  | 'zoom';

export interface ElementAnimation {
  type: ElementAnimationType;
  /** Duration in milliseconds. */
  duration: number;
  /** Delay in milliseconds. */
  delay: number;
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'soft-light';

export interface ElementBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  locked: boolean;
  groupId?: string;
  blendMode?: BlendMode;
  animation?: ElementAnimation;
}

export interface TextShadow {
  x: number;
  y: number;
  blur: number;
  color: string;
}

export interface TextElement extends ElementBase {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  underline: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'middle' | 'bottom';
  lineHeight: number;
  letterSpacing: number;
  outlineWidth: number;
  outlineColor: string;
  shadow: TextShadow;
  padding: number;
  backgroundColor: string;
  borderRadius: number;
  autoFit: boolean;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  mediaId: string;
  fit: 'cover' | 'contain';
  borderRadius: number;
  /** Crop percentages (0–45). */
  cropTop: number;
  cropRight: number;
  cropBottom: number;
  cropLeft: number;
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
  grayscale: number;
  hueRotate: number;
  maskShape: 'none' | 'circle' | 'rounded';
  /** Chroma-key color for video/image keying, or 'transparent' to disable. */
  keyColor: string;
  /** 0–100 key tolerance. */
  keyTolerance: number;
}

export interface ShapeElement extends ElementBase {
  type: 'shape';
  shape: 'rect' | 'ellipse';
  fill: string;
  stroke: string;
  strokeWidth: number;
  borderRadius: number;
}

export type SlideElement = TextElement | ImageElement | ShapeElement;

export interface Slide {
  id: string;
  label: string;
  background: SlideBackground;
  elements: SlideElement[];
  transition: 'fade' | 'cut' | 'slide' | 'zoom';
  /** Transition length in ms for this slide (otherwise the presenter's default). */
  transitionDuration?: number;
  notes: string;
  /** When set, the presenter moves to the next slide after this many seconds. */
  autoAdvanceSeconds?: number;
  /** Optional licensing/copyright line rendered small at the bottom of the slide. */
  footer?: string;
  /**
   * No background of its own: the slide carries over the item's assigned background,
   * or the background of the nearest earlier slide (ProPresenter style).
   */
  inheritBackground?: boolean;
  /** The song group (Verse 1, Chorus…) this slide belongs to. */
  sectionId?: string;
  /** Chord chart carried through to the stage display. */
  chords?: string;
  /**
   * Pins the section label (VERSE 1, the scripture reference…) to a corner of the slide, or
   * 'hidden' to not show it (its text is kept, so it can be turned back on).
   */
  labelPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'hidden';
  /** Set by a theme that presents lyrics with Lyric Flow (its settings for this slide). */
  lyricFlow?: import('./lyricFlow.js').LyricFlowSettings;
}

export interface SnapshotAsset {
  media: Media;
  url: string;
}

export interface CachedService {
  snapshot: SnapshotPayload;
  assetUrls: Record<string, string>;
  fontUrls?: Record<string, string>;
  cachedAt: string;
  serverUrl: string;
  version: number;
}

export interface DisplayInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
  primary: boolean;
  /** The Anthem control window is on this display right now. */
  control?: boolean;
}

export interface PresenterSlide {
  itemId: string;
  itemTitle: string;
  itemType: ServiceItemType;
  itemSection: ServiceSection;
  itemNotes: string;
  itemMeta: Record<string, unknown>;
  slide: Slide;
  itemPosition?: number;
}

export type PresentationTransition = 'per-slide' | 'crossfade' | 'cut' | 'slide-left' | 'zoom';

export interface PresentationLayout {
  enabled: boolean;
  transition: PresentationTransition;
  duration: number;
  fontScale: number;
  maxLines: number;
  verticalAlign: 'top' | 'middle' | 'bottom';
  horizontalAlign: 'left' | 'center' | 'right';
  /** Scripture is re-split into slides of this many lines (0 keeps the designed slides). */
  scriptureLines?: number;
  /** Scrolling lyrics on the audience output (songs and scripture). */
  lyricScroll?: boolean;
  /** The same scrolling lyrics on the stage display / web stage. */
  lyricScrollStage?: boolean;
  /** Default transition length in ms when a slide doesn't set its own. */
  defaultDuration?: number;
  /**
   * Live screen-control choice from the operator. 'cut' swaps instantly; 'transition'
   * crossfades over screenTransitionDuration. Unset keeps each slide's own transition.
   */
  screenTransition?: 'transition' | 'cut' | 'lyric-flow';
  /** Crossfade length in ms for screenTransition 'transition' (100–3000). */
  screenTransitionDuration?: number;
  /** Lyric Flow look for the whole show (sizes, colors, spacing, timing); see lyricFlow.ts. */
  lyricFlow?: Partial<import('./lyricFlow.js').LyricFlowSettings>;
}

export interface PresentationState {
  serviceTitle?: string;
  live: boolean;
  black: boolean;
  clear?: boolean;
  layout?: PresentationLayout;
  index: number;
  total: number;
  slides: PresenterSlide[];
  assetUrls: Record<string, string>;
  mediaKinds: Record<string, MediaKind>;
  mediaTrim?: Record<string, { start: number; end: number }>;
  currentText: string;
  nextText: string;
  itemTitle: string;
  notes: string;
  startedAt: string | null;
  testPattern?: 'grid' | 'focus' | 'color' | null;
  countdownTo?: string | null;
  quickSlide?: Slide | null;
  flowPhase?: ServiceSection | null;
  overlay?: { title: string; text: string } | null;
  stageMessage?: string | null;
  stageLayout?: 'current-next' | 'current' | 'next';
  stageConfig?: {
    showClock: boolean;
    showCountdown: boolean;
    showNotes: boolean;
    showChords: boolean;
  };
  ticker?: string | null;
  /** Attention banner such as a nursery call; shown on audience outputs. */
  alert?: string | null;
  logo?: string | null;
  /** The current song's arrangements, so remotes can switch them. */
  arrangement?: { itemId: string; activeId: string; options: Array<{ id: string; name: string }> } | null;
  /** Full-screen logo instead of slides. Black still wins over it. */
  logoScreen?: boolean;
  /** Image for the logo screen as a data URL; null falls back to the church/service name. */
  logoImage?: string | null;
  /** Background color behind the logo screen image. */
  logoBackground?: string;
  fontFaces?: Array<{ name: string; url: string }>;
  /** Service being presented; lets a restarted control window resume. */
  serviceId?: string;
  quickTitle?: string;
  /** Video playback on the audience output. */
  video?: {
    loop: boolean;
    paused: boolean;
    restartKey: number;
    volume: number;
  };
}

/** Compact live state relayed from the presenter to server-connected tablets. */
export interface TabletStageState {
  serviceId: string;
  serviceTitle: string;
  live: boolean;
  black: boolean;
  index: number;
  total: number;
  itemTitle: string;
  nextItemTitle: string;
  currentText: string;
  nextText: string;
  currentLabel: string;
  nextLabel: string;
  currentNotes: string;
  nextNotes: string;
  chords: string;
  nextChords: string;
  songId: string;
  /** The key the chords are shown in (the service's band key when set, else the song's key). */
  songKey: string;
  /** The song's own key when the chords were moved into a band key ('' or absent otherwise). */
  originalKey?: string;
  tempo: string;
  startedAt: string | null;
  countdownTo: string | null;
  overlay: { title: string; text: string } | null;
  stageMessage: string | null;
  stageLayout: 'current-next' | 'current' | 'next';
  stageConfig: {
    showClock: boolean;
    showCountdown: boolean;
    showNotes: boolean;
    showChords: boolean;
  };
  updatedAt: string;
}
