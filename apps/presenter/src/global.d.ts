import type { CachedService, DisplayInfo, PresentationState, ScreenAspect, ScreenFit } from '@anthem/shared';

export interface CachedSummary {
  serviceId: string;
  title: string;
  serviceDate: string;
  version: number;
  cachedAt: string;
}

export interface SyncProgress {
  phase: 'snapshot' | 'media' | 'done';
  message: string;
  current?: number;
  total?: number;
}

export interface OutputProfile {
  scale: number;
  offsetX: number;
  offsetY: number;
  safeArea: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  tintColor: string;
  tintOpacity: number;
  edgeBlendLeft: number;
  edgeBlendRight: number;
  edgeBlendTop: number;
  edgeBlendBottom: number;
  warpEnabled: boolean;
  warpTopLeftX: number;
  warpTopLeftY: number;
  warpTopRightX: number;
  warpTopRightY: number;
  warpBottomRightX: number;
  warpBottomRightY: number;
  warpBottomLeftX: number;
  warpBottomLeftY: number;
  /** Shape of this screen (Auto: from its resolution). */
  aspect?: ScreenAspect;
  /** How 16:9 slides fill a screen of another shape. */
  fit?: ScreenFit;
}

export interface OscConfig {
  enabled: boolean;
  port: number;
  allowedHosts: string[];
  status?: string;
}

export interface NdiConfig {
  enabled: boolean;
  sourceName: string;
  resolution: '720p' | '1080p' | '4k';
  frameRate: 25 | 30 | 50 | 60;
  /** No logo bug, ticker or lower third. */
  clean: boolean;
  /** Key + fill: transparent background with an alpha channel. */
  alpha: boolean;
}

export interface NdiStatus extends NdiConfig {
  state: 'off' | 'sending' | 'missing' | 'error';
  message: string;
  runtimeVersion: string;
  connections: number;
  frames: number;
  dropped: number;
  runtimeUrl: string;
}

export interface PendingRecording {
  id: string;
  file: string;
  size: number;
  createdAt: string;
}

export type RemoteCommand = string | { type: string; index?: number; text?: string };

export interface PresenterInfo {
  version: string;
  cacheRoot: string;
  assetBase: string;
  oscPort?: number;
  oscEnabled?: boolean;
  webPort?: number;
  bundledEditor?: boolean;
}

export interface AnthemApi {
  isElectron: boolean;
  getDisplays: () => Promise<DisplayInfo[]>;
  /** Moves the operator window onto a display. */
  moveControlWindow?: (displayId: number) => Promise<boolean>;
  /** Flashes a big number on each listed physical screen for a few seconds. */
  identifyDisplays?: (entries: Array<{ id: number; number: number; caption: string }>) => Promise<string[]>;
  /** The operator window was moved off a screen that now shows an audience window. */
  onControlMoved?: (callback: (payload: { displayId: number }) => void) => () => void;
  sendOsc: (target: { host: string; port: number; address: string; args?: Array<string | number> }) => Promise<boolean>;
  /** The saved sign-in (encrypted on disk by the OS), or null. */
  getStoredSession?: () => Promise<{ serverUrl: string; token: string; user: unknown } | null>;
  /** Saves (or with null, forgets) the sign-in. Returns false if the OS can't encrypt it. */
  setStoredSession?: (value: { serverUrl: string; token: string; user: unknown } | null) => Promise<boolean>;
  openOutputs: (
    displayIds: number[],
    cleanIds?: number[],
    profiles?: Record<string, OutputProfile>,
    soundId?: number | null,
  ) => Promise<number>;
  openStage: (displayId: number | null, options?: { aspect?: ScreenAspect }) => Promise<boolean>;
  openServiceEditor: (payload: {
    serverUrl: string;
    token: string;
    serviceId?: string | null;
    route?: string | null;
  }) => Promise<boolean>;
  closeServiceEditor: () => Promise<boolean>;
  closeOutputs: () => Promise<boolean>;
  closeStage: () => Promise<boolean>;
  openPreview: (displayId: number | null) => Promise<boolean>;
  closePreview: () => Promise<boolean>;
  onPreviewClosed: (callback: () => void) => () => void;
  sendState: (state: PresentationState) => Promise<boolean>;
  getState: () => Promise<PresentationState | null>;
  getPresenterStatus: () => Promise<{
    outputs: number;
    stage: boolean;
    preview?: boolean;
    wantedOutputs?: number[];
    wantedStage?: number | null;
    wantedPreview?: number | null;
  }>;
  getInfo: () => Promise<PresenterInfo>;
  getWebUrls: () => Promise<{ stageUrl: string; remoteUrl: string; key: string }>;
  getDiagnostics: () => Promise<Record<string, unknown>>;
  onRemoteCommand: (callback: (command: RemoteCommand) => void) => () => void;
  syncService: (payload: { serverUrl: string; token: string; serviceId: string }) => Promise<CachedService>;
  listCached: () => Promise<CachedSummary[]>;
  loadCached: (serviceId: string) => Promise<CachedService>;
  removeCached: (serviceId: string) => Promise<boolean>;
  onPresentationState: (callback: (state: PresentationState) => void) => () => void;
  onSyncProgress: (callback: (progress: SyncProgress) => void) => () => void;
  onPresenterState: (callback: (state: { outputs: number; stage: boolean }) => void) => () => void;
  onDisplaysChanged: (callback: () => void) => () => void;
  onVideoEnded: (callback: (mediaId: string) => void) => () => void;
  videoEnded: (mediaId: string) => Promise<boolean>;
  getOscConfig: () => Promise<OscConfig>;
  setOscConfig: (config: Partial<OscConfig>) => Promise<OscConfig>;
  getNdiConfig: () => Promise<NdiStatus>;
  setNdiConfig: (config: Partial<NdiConfig>) => Promise<NdiStatus>;
  openNdiDownload: () => Promise<void>;
  recordingStart: () => Promise<{ id: string; file: string }>;
  recordingChunk: (id: string, chunk: ArrayBuffer) => Promise<boolean>;
  recordingFinish: (id: string) => Promise<{ id: string; file: string; size: number } | null>;
  recordingList: () => Promise<PendingRecording[]>;
  recordingUpload: (payload: { serverUrl: string; token: string; id: string }) => Promise<unknown>;
  recordingReveal: () => Promise<string>;
}

declare global {
  interface Window {
    anthem: AnthemApi;
  }
}
