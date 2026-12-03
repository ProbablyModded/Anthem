import { useEffect, useMemo, useRef, useState } from 'react';
import { LogoScreen } from './Output';
import type * as React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BarChart3,
  Captions,
  Film,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ListOrdered,
  Loader2,
  Bell,
  LogOut,
  Monitor,
  MonitorCog,
  MonitorPlay,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Rss,
  Server,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Volume2,
  Wifi,
  WifiOff,
  X,
  Music2,
} from 'lucide-react';
import type {
  CachedService,
  DisplayInfo,
  MediaKind,
  PresentationLayout,
  PresentationState,
  PresenterSlide,
  Service,
  ServiceSection,
  Slide,
  TabletStageState,
  User,
  SongArrangement,
  SongGroup,
} from '@anthem/shared';
import {
  createSlide,
  createSlidesFromScripture,
  reflowScriptureSlides,
  resolveSlideBackgrounds,
  arrangeSongSlides,
  currentGroupOrder,
  slideGroups,
  createTextElement,
  getTheme,
  setThemeOverrides,
  setSectionColors,
  mainTextElement,
  serviceSectionsFor,
  countdownStart,
  formatClockDuration,
  BUILT_IN_BACKGROUNDS,
  slideText,
  describeDisplay,
  parseScreenSetup,
  rolesFromIds,
  resolveScreenSetup,
  sameScreenSetup,
  saveScreenSetup,
  bandChords,
} from '@anthem/shared';
import type { BandKeyRequest, SavedScreenSetup, ScreenAspect, ScreenFit, ScreenSetupIds, ThemeOverrides } from '@anthem/shared';
import { SlideView, rememberBackground, type BackgroundChoice } from '@anthem/renderer';
import QRCode from 'qrcode';
import { formatDate } from './format';
import { FlowWorkspace } from './FlowWorkspace';
import { AudiencePanel } from './AudiencePanel';
import { ScreensPanel, numberDisplays, roleLabel } from './ScreensPanel';
import { SongSelectPanel } from './SongSelectPanel';
import { FontFaceStyles } from './FontFaceStyles';
import { ApiError, getMe, getServices, login, normalizeServer, serverRequest, spotifyNowPlaying, spotifySectionResume, spotifySectionStart, spotifySectionStop, uploadAudio, watchServerChanges } from './api';
import { ArrangementPanel } from './ArrangementPanel';
import { flushShownSongs, noteShownSong } from './ccliShown';
import type { CachedSummary, NdiConfig, NdiStatus, OscConfig, OutputProfile, PendingRecording, RemoteCommand, SyncProgress } from './global';

type Tab = 'online' | 'cached';

const DEFAULT_OUTPUT_PROFILE: OutputProfile = {
  scale: 100,
  offsetX: 0,
  offsetY: 0,
  safeArea: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  hue: 0,
  tintColor: '#000000',
  tintOpacity: 0,
  edgeBlendLeft: 0,
  edgeBlendRight: 0,
  edgeBlendTop: 0,
  edgeBlendBottom: 0,
  warpEnabled: false,
  warpTopLeftX: 0,
  warpTopLeftY: 0,
  warpTopRightX: 0,
  warpTopRightY: 0,
  warpBottomRightX: 0,
  warpBottomRightY: 0,
  warpBottomLeftX: 0,
  warpBottomLeftY: 0,
  aspect: 'auto',
  fit: 'smart',
};

const MIDI_ACTIONS: Array<[string, string]> = [
  ['next', 'Next slide'],
  ['prev', 'Previous slide'],
  ['go-live', 'Go live'],
  ['black', 'Black toggle'],
  ['stop', 'Stop / off air'],
  ['clear-quick', 'Clear quick screen'],
  ['clear', 'Clear lyrics'],
  ['logo', 'Logo screen toggle'],
  ['next-verse', 'Next verse'],
  ['video-toggle', 'Play / pause video'],
  ['video-restart', 'Restart video'],
];

const DEFAULT_PRESENTATION_LAYOUT: PresentationLayout = {
  enabled: false,
  transition: 'per-slide',
  duration: 420,
  fontScale: 100,
  maxLines: 0,
  verticalAlign: 'middle',
  horizontalAlign: 'center',
};

const DEFAULT_STAGE_CONFIG = {
  showClock: true,
  showCountdown: true,
  showNotes: true,
  showChords: true,
};

try {
  const cachedThemes = localStorage.getItem('anthem.presenter.themes');
  if (cachedThemes) setThemeOverrides(JSON.parse(cachedThemes) as ThemeOverrides);
} catch {
  // Built-in themes are fine.
}
try {
  // The church's section colors (verse, chorus…), kept for offline use.
  const cachedSectionColors = localStorage.getItem('anthem.presenter.sectionColors');
  if (cachedSectionColors) setSectionColors(JSON.parse(cachedSectionColors) as Record<string, string>);
} catch {
  // The pastel defaults are fine.
}

export function Control() {
  const [serverUrl, setServerUrl] = useState(() => localStorage.getItem('anthem.presenter.server') ?? 'http://localhost:3000');
  // The session token lives in the OS-encrypted store (see restoreSession), not in localStorage.
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(() => readStoredUser());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [services, setServices] = useState<Service[]>([]);
  const [cached, setCached] = useState<CachedSummary[]>([]);
  const [tab, setTab] = useState<Tab>('online');
  const [loaded, setLoaded] = useState<CachedService | null>(null);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [previewMonitorId, setPreviewMonitorId] = useState<number | null>(() => {
    try {
      const value = localStorage.getItem('anthem.presenter.previewMonitor');
      return value ? Number(value) : null;
    } catch {
      return null;
    }
  });
  const [previewWindowOpen, setPreviewWindowOpen] = useState(false);
  const lastStateRef = useRef<PresentationState | null>(null);

  // The small audience preview is the real output page in a frame; feed it the same state.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | null;
      if (data?.type === 'anthem-preview-ready' && lastStateRef.current && event.source) {
        (event.source as Window).postMessage({ type: 'anthem-state', state: lastStateRef.current }, '*');
      }
    };
    window.addEventListener('message', onMessage);
    const offPreview = window.anthem?.onPreviewClosed?.(() => setPreviewWindowOpen(false));
    return () => {
      window.removeEventListener('message', onMessage);
      offPreview?.();
    };
  }, []);
  const [outputIds, setOutputIds] = useState<number[]>(() => readOutputIds());
  const [cleanOutputIds, setCleanOutputIds] = useState<number[]>(() => readCleanOutputIds());
  const [outputProfiles, setOutputProfiles] = useState<Record<string, OutputProfile>>(() => readOutputProfiles());
  const [profileDisplayId, setProfileDisplayId] = useState<number | null>(null);
  const [profileDraft, setProfileDraft] = useState<OutputProfile>(DEFAULT_OUTPUT_PROFILE);
  const [stageId, setStageId] = useState<number | null>(() => {
    const value = localStorage.getItem('anthem.presenter.stage');
    const parsed = value ? Number(value) : null;
    return parsed !== null && Number.isFinite(parsed) ? parsed : null;
  });
  const [index, setIndex] = useState(0);
  const [live, setLive] = useState(false);
  const [black, setBlack] = useState(false);
  const [clear, setClear] = useState(false);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [testPattern, setTestPattern] = useState<'grid' | 'focus' | 'color' | null>(null);
  const [flowPhase, setFlowPhase] = useState<ServiceSection | null>(null);
  // Seconds into the countdown video when the show reached it late.
  const [countdownOffset, setCountdownOffset] = useState(0);
  const [countdownTo, setCountdownTo] = useState<string | null>(null);
  const [quickSlide, setQuickSlide] = useState<Slide | null>(null);
  const [verseCatchUp, setVerseCatchUp] = useState<{
    itemId: string;
    translationId: string;
    bookName: string;
    chapter: number;
    verse: number;
  } | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickText, setQuickText] = useState('');
  const [overlay, setOverlay] = useState<{ title: string; text: string } | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayTitle, setOverlayTitle] = useState('');
  const [overlayText, setOverlayText] = useState('');
  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [stageMessageOpen, setStageMessageOpen] = useState(false);
  const [stageMessageText, setStageMessageText] = useState('');
  const [ticker, setTicker] = useState<string | null>(null);
  const [alertText, setAlertText] = useState<string | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertDraft, setAlertDraft] = useState('');
  const [alertSeconds, setAlertSeconds] = useState(30);
  const [tickerOpen, setTickerOpen] = useState(false);
  const [tickerText, setTickerText] = useState('');
  const [logo, setLogo] = useState<string | null>(null);
  const [logoOpen, setLogoOpen] = useState(false);
  const [logoText, setLogoText] = useState('');
  const [savedLogoImage, setSavedLogoImage] = useState<string | null>(() => {
    try {
      return localStorage.getItem('anthem.presenter.logoImage');
    } catch {
      return null;
    }
  });
  const [logoScreen, setLogoScreen] = useState(false);
  const [logoBackground, setLogoBackground] = useState<string>(() => {
    try {
      return localStorage.getItem('anthem.presenter.logoScreenBackground') || '#000000';
    } catch {
      return '#000000';
    }
  });
  const [logoScreenOpen, setLogoScreenOpen] = useState(false);
  const [stageLayout, setStageLayout] = useState<PresentationState['stageLayout']>(() => {
    const value = localStorage.getItem('anthem.presenter.stageLayout');
    return value === 'current' || value === 'next' || value === 'current-next' ? value : 'current-next';
  });
  const [stageConfig, setStageConfig] = useState(() => readStageConfig());
  const [presentationLayout, setPresentationLayout] = useState<PresentationLayout>(() => readPresentationLayout());
  const [webUrls, setWebUrls] = useState<{ stageUrl: string; remoteUrl: string; key: string } | null>(null);
  const [soundOutputId, setSoundOutputId] = useState<number | null>(() => {
    const value = Number(localStorage.getItem('anthem.presenter.soundOutput'));
    return Number.isFinite(value) && value !== 0 ? value : null;
  });
  const [videoLoopOverride, setVideoLoopOverride] = useState<boolean | null>(null);
  const [videoPaused, setVideoPaused] = useState(false);
  const [videoRestartKey, setVideoRestartKey] = useState(0);
  const [videoAutoAdvance, setVideoAutoAdvance] = useState(() => localStorage.getItem('anthem.presenter.videoAdvance') !== '0');
  const [loopSeconds, setLoopSeconds] = useState(() => {
    const saved = Number(localStorage.getItem('anthem.presenter.loopSeconds'));
    return Number.isFinite(saved) && saved >= 3 ? saved : 9;
  });
  const [restoring, setRestoring] = useState(true);
  const [syncError, setSyncError] = useState('');
  const [pendingRecordings, setPendingRecordings] = useState<PendingRecording[]>([]);
  const [uploadingRecording, setUploadingRecording] = useState<string | null>(null);
  const [oscConfig, setOscConfig] = useState<OscConfig | null>(null);
  const [oscPortDraft, setOscPortDraft] = useState('');
  const [oscHostsDraft, setOscHostsDraft] = useState('');
  const [ndiStatus, setNdiStatus] = useState<NdiStatus | null>(null);
  const [ndiNameDraft, setNdiNameDraft] = useState('');
  const [qrOpen, setQrOpen] = useState(false);
  const [qrImages, setQrImages] = useState<{ stage: string; remote: string } | null>(null);
  const [outputsOpen, setOutputsOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  /** The screen the operator (control) window belongs on; found again on launch and after hot-plug. */
  const [controlDisplayId, setControlDisplayId] = useState<number | null>(null);
  const [screensOpen, setScreensOpen] = useState(false);
  const [songSelectOpen, setSongSelectOpen] = useState(false);
  const [songSelectFocus, setSongSelectFocus] = useState<{ songId?: string; at: number } | null>(null);
  // Long-lived listeners call the latest changeMode through this ref.
  const changeModeRef = useRef<(next: 'presentation' | 'editor') => Promise<void>>(async () => undefined);
  const screenIds: ScreenSetupIds = {
    controlId: controlDisplayId,
    outputIds,
    cleanIds: cleanOutputIds,
    stageId,
    previewId: previewMonitorId,
  };
  // refreshDisplays runs from long-lived listeners, so it reads the current setup from here.
  const screenRef = useRef({ ids: screenIds, profiles: outputProfiles, soundOutputId, stageOpen, previewWindowOpen });
  screenRef.current = { ids: screenIds, profiles: outputProfiles, soundOutputId, stageOpen, previewWindowOpen };
  const screensReadyRef = useRef(false);
  // Remember changes made outside the Screens panel too (the outputs list, stage and preview pickers).
  useEffect(() => {
    if (!screensReadyRef.current || displays.length === 0) return;
    const previous = readScreenSetup() ?? legacyScreenSetup(screenRef.current.ids, displays);
    const next = saveScreenSetup(screenRef.current.ids, displays, previous);
    // The Control screen is chosen in the Screens panel; a stand-in used while it is unplugged isn't saved.
    next.control = previous.control ?? next.control;
    writeScreenSetup(next);
  }, [outputIds, cleanOutputIds, stageId, previewMonitorId, displays]);
  const [busyService, setBusyService] = useState<string | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [servicesOpen, setServicesOpen] = useState(false);
  const [mode, setMode] = useState<'presentation' | 'editor'>('presentation');
  const [showPreview, setShowPreview] = useState(() => localStorage.getItem('anthem.presenter.preview') !== '0');
  const [editorBusy, setEditorBusy] = useState(false);
  const [loadingServices, setLoadingServices] = useState(false);
  const [online, setOnline] = useState(false);
  const [autoStatus, setAutoStatus] = useState<'starting' | 'syncing' | 'watching' | 'offline'>('starting');
  const [pendingUpdate, setPendingUpdate] = useState<CachedService | null>(null);
  const pollNowRef = useRef<(() => void) | null>(null);
  /** Keys the band asked for on their tablets (fetched here through SongSelect). */
  const [keyRequests, setKeyRequests] = useState<BandKeyRequest[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const errorTimer = useRef<number | null>(null);
  const spotifyActiveRef = useRef(false);
  const loadedRef = useRef<CachedService | null>(null);
  const liveRef = useRef(false);
  const indexRef = useRef(0);
  // Live arrangement changes per song item, remembered per service on this computer.
  const [arrangementOverrides, setArrangementOverrides] = useState<Record<string, ArrangementOverride>>({});
  const [arrangementOpen, setArrangementOpen] = useState(false);
  const [arrangementSaving, setArrangementSaving] = useState(false);
  const keepSlideRef = useRef<string | null>(null);
  const pendingRef = useRef<CachedService | null>(null);
  const syncInFlightRef = useRef(false);
  const tabletStateRef = useRef<TabletStageState | null>(null);
  const tabletPushTimer = useRef<number | null>(null);
  const initialAutoRef = useRef(false);
  const cachedAutoRef = useRef(false);
  const autoSyncPausedRef = useRef(false);
  const audioARef = useRef<HTMLAudioElement | null>(null);
  const audioBRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioSlot = useRef<'a' | 'b'>('a');
  const audioFadeTimers = useRef<Map<HTMLAudioElement, number>>(new Map());
  const [audioId, setAudioId] = useState<string | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioVolume, setAudioVolume] = useState(0.8);
  const [audioLoop, setAudioLoop] = useState(false);
  const [midiEnabled, setMidiEnabled] = useState(() => localStorage.getItem('anthem.presenter.midi') === '1');
  const [midiStatus, setMidiStatus] = useState('Off');
  const [midiInputs, setMidiInputs] = useState<Array<{ id: string; name: string }>>([]);
  const [midiInputId, setMidiInputId] = useState(() => localStorage.getItem('anthem.presenter.midiInput') ?? '');
  const [midiLearning, setMidiLearning] = useState<string | null>(null);
  const [midiBindings, setMidiBindings] = useState<Record<string, string>>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('anthem.presenter.midiBindings') ?? '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  });
  const midiLearningRef = useRef<string | null>(null);
  const midiBindingsRef = useRef(midiBindings);
  midiBindingsRef.current = midiBindings;
  midiLearningRef.current = midiLearning;
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordingWritesRef = useRef<Promise<unknown>>(Promise.resolve());
  const recordingTimerRef = useRef<number | null>(null);
  const [lightingEnabled, setLightingEnabled] = useState(() => localStorage.getItem('anthem.presenter.lighting') === '1');
  const [lightingHost, setLightingHost] = useState(() => localStorage.getItem('anthem.presenter.lightingHost') ?? '127.0.0.1');
  const [lightingPort, setLightingPort] = useState(() => Number(localStorage.getItem('anthem.presenter.lightingPort')) || 9999);
  const lightingCueRef = useRef<string>('');
  const lightingLiveRef = useRef<boolean | null>(null);
  const lightingBlackRef = useRef<boolean | null>(null);
  const [audioDuckEnabled, setAudioDuckEnabled] = useState(() => localStorage.getItem('anthem.presenter.audioDuck') !== '0');
  const [audioDucked, setAudioDucked] = useState(false);
  const [audioDuckLevel, setAudioDuckLevel] = useState(() => {
    const saved = Number(localStorage.getItem('anthem.presenter.audioDuckLevel'));
    return Number.isFinite(saved) && saved > 0 && saved <= 1 ? saved : 0.35;
  });
  const [audioCrossfade, setAudioCrossfade] = useState(() => {
    const saved = Number(localStorage.getItem('anthem.presenter.audioCrossfade'));
    return Number.isFinite(saved) && saved >= 0 ? saved : 0.7;
  });

  const api = window.anthem;

  loadedRef.current = loaded;
  liveRef.current = live;
  indexRef.current = index;
  pendingRef.current = pendingUpdate;

  useEffect(() => {
    if (!qrOpen || !webUrls) return;
    let cancelled = false;
    setQrImages(null);
    Promise.all([
      QRCode.toDataURL(webUrls.stageUrl, { width: 340, margin: 1, color: { dark: '#0b0f16', light: '#ffffff' } }),
      QRCode.toDataURL(webUrls.remoteUrl, { width: 340, margin: 1, color: { dark: '#0b0f16', light: '#ffffff' } }),
    ])
      .then(([stage, remote]) => {
        if (!cancelled) setQrImages({ stage, remote });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [qrOpen, webUrls]);

  // While NDI is on, refresh how many receivers are watching.
  const ndiOn = Boolean(ndiStatus?.enabled);
  useEffect(() => {
    if (!api?.getNdiConfig || !ndiOn) return;
    const timer = window.setInterval(() => {
      void api.getNdiConfig().then(setNdiStatus).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [api, ndiOn]);

  function changeNdi(patch: Partial<NdiConfig>) {
    if (!api?.setNdiConfig) return;
    void api.setNdiConfig(patch).then((status) => {
      setNdiStatus(status);
      setNdiNameDraft(status.sourceName);
      if (status.state === 'sending' && patch.enabled) flash(`NDI source "${status.sourceName}" is on.`);
    });
  }

  useEffect(() => {
    if (!api) {
      setError('Open this window inside the Anthem Presenter app.');
      return;
    }
    void refreshDisplays();
    void refreshCached();
    void refreshRecordings();
    void api.getWebUrls().then(setWebUrls).catch(() => undefined);
    void api.getOscConfig().then((config) => {
      setOscConfig(config);
      setOscPortDraft(String(config.port));
      setOscHostsDraft(config.allowedHosts.join(', '));
    }).catch(() => undefined);
    void api.getNdiConfig?.().then((status) => {
      setNdiStatus(status);
      setNdiNameDraft(status.sourceName);
    }).catch(() => undefined);
    void restoreFromMain();
    const offSync = api.onSyncProgress((value) => setProgress(value));
    const offState = api.onPresenterState((value) => {
      setOutputsOpen(value.outputs > 0);
      setStageOpen(value.stage);
    });
    const offDisplays = api.onDisplaysChanged(() => void refreshDisplays());
    const offControlMoved = api.onControlMoved?.(() =>
      flash('A screen was unplugged, so the control window moved to a free screen.'),
    );
    // The Service Editor's Songs page asked for SongSelect: leave the editor and open the panel.
    const offOpenSongSelect = window.anthemSongSelect?.onOpenRequest?.((request) => {
      void changeModeRef.current('presentation');
      setSongSelectFocus({ songId: request?.songId, at: Date.now() });
      setSongSelectOpen(true);
    });
    return () => {
      offSync();
      offState();
      offDisplays();
      offControlMoved?.();
      offOpenSongSelect?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!token || !api) {
      setUser(null);
      setAutoStatus('offline');
      return;
    }
    let cancelled = false;
    setLoadingServices(true);
    getMe(serverUrl, token)
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        localStorage.setItem('anthem.presenter.user', JSON.stringify(data.user));
        setOnline(true);
        return getServices(serverUrl, token);
      })
      .then((data) => {
        if (!cancelled && data) {
          setServices(data.services);
          setOnline(true);
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        setOnline(false);
        if (caught instanceof ApiError && caught.status === 401) {
          // Revoked or expired: forget it and show the sign-in form.
          forgetSession();
          setUser(null);
          setToken(null);
        } else {
          setUser(readStoredUser());
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingServices(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl, token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const check = async () => {
      try {
        const base = normalizeServer(serverUrl);
        const response = await fetch(`${base}/api/health`);
        if (!cancelled) setOnline(response.ok);
      } catch {
        if (!cancelled) setOnline(false);
      }
    };
    const timer = window.setInterval(check, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [serverUrl, token]);

  // If a service is already on disk, show it immediately while the network is
  // checked. This is the "instant local copy" on launch.
  useEffect(() => {
    if (restoring || loaded || cachedAutoRef.current || cached.length === 0) return;
    cachedAutoRef.current = true;
    const savedId = localStorage.getItem('anthem.presenter.serviceId');
    const target = cached.find((item) => item.serviceId === savedId) ?? cached[0];
    if (target) void openCached(target.serviceId, { auto: true });
  }, [cached, loaded, restoring]);

  // Once signed in, choose the saved/next published service and prepare it
  // without waiting for an operator click.
  useEffect(() => {
    if (!user || !token || loadingServices || initialAutoRef.current) return;
    if (services.length === 0) return;
    const target = chooseAutoService(services);
    if (!target) return;
    initialAutoRef.current = true;
    const current = loadedRef.current;
    if (
      !current ||
      current.snapshot.service.id !== target.id ||
      current.version < (target.publishedVersion ?? 0)
    ) {
      void prepareService(target, {
        auto: true,
        initial: true,
        silent: Boolean(current),
      });
    }
  }, [user, token, loadingServices, services]);

  // Use the church's global slide themes (Settings → Themes) for quick screens
  // and Next Verse, and keep a copy for offline Sundays.
  // Bumped when the section colors load, so colored labels and chips re-render.
  const [, setSectionColorVersion] = useState(0);
  useEffect(() => {
    if (!token || !user) return;
    let base: string;
    try {
      base = normalizeServer(serverUrl);
    } catch {
      return;
    }
    void fetch(`${base}/api/settings`, { headers: { Authorization: `Bearer ${token}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { settings?: { themes?: ThemeOverrides; sectionColors?: Record<string, string> } } | null) => {
        if (data?.settings?.sectionColors) {
          setSectionColors(data.settings.sectionColors);
          localStorage.setItem('anthem.presenter.sectionColors', JSON.stringify(data.settings.sectionColors));
          setSectionColorVersion((value) => value + 1);
        }
        if (!data?.settings?.themes) return;
        setThemeOverrides(data.settings.themes);
        localStorage.setItem('anthem.presenter.themes', JSON.stringify(data.settings.themes));
      })
      .catch(() => undefined);
  }, [token, user, serverUrl]);

  // Upload any sermon recordings that were saved while the server was down.
  useEffect(() => {
    if (!online || !token || recording || uploadingRecording || pendingRecordings.length === 0) return;
    const next = pendingRecordings[0];
    if (next) void uploadRecording(next.id, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, token, recording, pendingRecordings.length]);

  // Watch the published service version. This is a tiny metadata request every
  // five seconds; media is downloaded only when the published version changes.
  useEffect(() => {
    if (!user || !token) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || syncInFlightRef.current) return;
      try {
        const data = await getServices(serverUrl, token);
        if (cancelled) return;
        setServices(data.services);
        setOnline(true);
        setAutoStatus('watching');
        const current = loadedRef.current;
        if (current) {
          const remote = data.services.find((item) => item.id === current.snapshot.service.id);
          const pendingVersion = pendingRef.current?.version ?? 0;
          if (remote?.publishedVersion && remote.publishedVersion > Math.max(current.version, pendingVersion)) {
            await prepareService(remote, { auto: true, silent: true });
          }
        } else if (!autoSyncPausedRef.current) {
          const target = chooseAutoService(data.services);
          if (target) {
            initialAutoRef.current = true;
            await prepareService(target, { auto: true, initial: true, silent: true });
          }
        }
      } catch (caught) {
        if (cancelled) return;
        setOnline(false);
        setAutoStatus('offline');
        if (caught instanceof ApiError && caught.status === 401) {
          forgetSession();
          setToken(null);
          setUser(null);
        }
      }
    };
    const timer = window.setInterval(() => void poll(), 5000);
    pollNowRef.current = () => void poll();
    return () => {
      cancelled = true;
      pollNowRef.current = null;
      window.clearInterval(timer);
    };
  }, [user, token, serverUrl]);

  // Live sync: the server's change feed says the moment a change is published (from the web
  // editor or a band tablet), so it downloads at once instead of on the next poll.
  useEffect(() => {
    if (!user || !token) return;
    const loadKeyRequests = () => {
      serverRequest<{ requests: BandKeyRequest[] }>(serverUrl, '/api/band/key-requests', token)
        .then((data) => setKeyRequests(data.requests))
        .catch(() => undefined);
    };
    loadKeyRequests();
    let timer: number | null = null;
    const stop = watchServerChanges(serverUrl, token, (change) => {
      if (change.type === 'key-requests' || change.type === 'hello') loadKeyRequests();
      if (change.type === 'published' || change.type === 'services' || change.type === 'service-deleted') {
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => pollNowRef.current?.(), 150);
      }
    });
    return () => {
      stop();
      if (timer) window.clearTimeout(timer);
    };
  }, [user, token, serverUrl]);

  // A downloaded update is applied automatically whenever the booth is off air.
  // While live it is staged so slides cannot change under the operator.
  useEffect(() => {
    if (!pendingUpdate || live) return;
    const result = pendingUpdate;
    setPendingUpdate(null);
    pendingRef.current = null;
    applyLoaded(result, { preserve: true, auto: true });
    flash(`Updated to v${result.version}.`);
  }, [pendingUpdate, live]);

  // Service sections: which parts are on, the countdown video, loop timing and music.
  const sectionConfig = useMemo(
    () => (loaded ? serviceSectionsFor(loaded.snapshot.service, loaded.snapshot.items) : null),
    [loaded],
  );
  const countdownStartsAt = useMemo(() => {
    if (!loaded || !sectionConfig?.countdown.enabled || !sectionConfig.countdown.mediaId) return null;
    return countdownStart(loaded.snapshot.service.serviceDate, loaded.snapshot.service.serviceTime, sectionConfig.countdown.seconds);
  }, [loaded, sectionConfig]);

  const slides: PresenterSlide[] = useMemo(() => {
    if (!loaded) return [];
    const sectionOrder: Record<ServiceSection, number> = { pre: 0, warmup: 1, service: 2, post: 3 };
    const config = sectionConfig;
    const on = (section: ServiceSection) =>
      !config || section === 'service' ? true : section === 'pre' ? config.pre.enabled : section === 'warmup' ? config.countdown.enabled : config.post.enabled;
    let sourceItems = loaded.snapshot.items.filter((item) => on(item.section ?? 'service'));
    // Post-Service can loop the Pre-Service items.
    if (config?.post.enabled && config.post.sameAsPre) {
      sourceItems = [
        ...sourceItems.filter((item) => item.section !== 'post'),
        ...loaded.snapshot.items.filter((item) => item.section === 'pre').map((item) => ({ ...item, id: `${item.id}~post`, section: 'post' as const })),
      ];
    }
    // The countdown video: one slide, first in the Countdown section, played once.
    if (config?.countdown.enabled && config.countdown.mediaId) {
      const countdownSlide = createSlide('midnight', {
        id: '__countdown-slide',
        label: 'Countdown',
        elements: [],
        background: { type: 'media', mediaId: config.countdown.mediaId, fit: 'cover', overlayColor: '#000000', overlayOpacity: 0 },
      });
      sourceItems = [
        ...sourceItems,
        {
          id: '__countdown',
          serviceId: loaded.snapshot.service.id,
          position: -1,
          section: 'warmup' as const,
          type: 'media' as const,
          title: `${formatClockDuration(config.countdown.seconds)} Countdown`,
          sourceId: null,
          slides: [countdownSlide],
          notes: '',
          meta: {},
          createdAt: '',
          updatedAt: '',
        },
      ];
    }
    const ordered = sourceItems
      .slice()
      .sort(
        (a, b) =>
          (sectionOrder[a.section] ?? sectionOrder.service) - (sectionOrder[b.section] ?? sectionOrder.service) ||
          a.position - b.position,
      )
      .map((item) => {
        const override = item.type === 'song' ? arrangementOverrides[item.id] : undefined;
        if (override) return { ...item, slides: arrangeSongSlides(item.slides, override.order, songGroupsOf(item)) };
        // Scripture can be re-split to a set number of lines at the current text size.
        const lines = presentationLayout.scriptureLines ?? 0;
        if (item.type !== 'scripture' || lines <= 0 || item.slides.length === 0) return item;
        return {
          ...item,
          slides: reflowScriptureSlides(item.slides, {
            linesPerSlide: lines,
            fontScale: presentationLayout.enabled ? presentationLayout.fontScale : 100,
            text: typeof item.meta?.scriptureText === 'string' ? item.meta.scriptureText : undefined,
          }),
        };
      });
    // Slides without their own background carry over the item's or the previous one.
    // The countdown video never carries over into the next section's slides.
    const countdownAt = ordered.findIndex((item) => item.id === '__countdown');
    const resolvedOthers = resolveSlideBackgrounds(ordered.filter((item) => item.id !== '__countdown'));
    const resolved = countdownAt >= 0 ? [...resolvedOthers.slice(0, countdownAt), ordered[countdownAt]!, ...resolvedOthers.slice(countdownAt)] : resolvedOthers;
    return resolved
      .flatMap((item) => {
        return item.slides.map((slide) => ({
          itemId: item.id,
          itemTitle: item.title,
          itemType: item.type,
          itemSection: item.section ?? 'service',
          itemNotes: item.notes,
          itemMeta: item.meta ?? {},
          slide,
        }));
      });
  }, [loaded, sectionConfig, presentationLayout.scriptureLines, presentationLayout.fontScale, presentationLayout.enabled, arrangementOverrides]);

  // Load this service's remembered arrangement changes.
  useEffect(() => {
    const serviceId = loaded?.snapshot.service.id;
    if (!serviceId) return;
    try {
      const saved = JSON.parse(localStorage.getItem(`anthem.presenter.arrangements.${serviceId}`) ?? '{}') as Record<string, ArrangementOverride>;
      setArrangementOverrides(saved && typeof saved === 'object' ? saved : {});
    } catch {
      setArrangementOverrides({});
    }
  }, [loaded?.snapshot.service.id]);

  // After an arrangement change, stay on the same slide if it still plays.
  useEffect(() => {
    const keep = keepSlideRef.current;
    if (!keep) return;
    keepSlideRef.current = null;
    const next = slides.findIndex((entry) => entry.slide.id === keep);
    if (next >= 0 && next !== index) {
      setIndex(next);
      indexRef.current = next;
    } else if (next < 0 && index >= slides.length) {
      setIndex(Math.max(0, slides.length - 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides]);

  const serviceTarget = useMemo(() => {
    const service = loaded?.snapshot.service;
    if (!service?.serviceTime) return null;
    const target = new Date(`${service.serviceDate}T${service.serviceTime}:00`);
    return Number.isNaN(target.getTime()) ? null : target;
  }, [loaded]);

  useEffect(() => {
    if (!live || !serviceTarget || (flowPhase !== 'pre' && flowPhase !== 'warmup')) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= serviceTarget.getTime()) {
        const firstService = slides.findIndex((slide) => slide.itemSection === 'service');
        if (firstService >= 0) {
          setIndex(firstService);
          setFlowPhase('service');
          setCountdownTo(null);
          setQuickSlide(null);
          flash('Service started.');
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [live, serviceTarget, flowPhase, slides]);

  const mediaKinds = useMemo(() => {
    const values: Record<string, MediaKind> = {};
    // Built-in backgrounds ship with the presenter; their files come from its local asset server.
    for (const background of BUILT_IN_BACKGROUNDS) values[background.id] = background.kind;
    for (const media of loaded?.snapshot.media ?? []) values[media.id] = media.kind;
    return values;
  }, [loaded]);

  const mediaTrim = useMemo(() => {
    const values: Record<string, { start: number; end: number }> = {};
    for (const media of loaded?.snapshot.media ?? []) {
      if (media.kind !== 'video') continue;
      if (media.trimStart > 0 || media.trimEnd > 0) {
        values[media.id] = { start: media.trimStart, end: media.trimEnd };
      }
    }
    // A countdown that started late begins part-way in, so it still ends at the service time.
    const countdownMedia = sectionConfig?.countdown.mediaId;
    if (countdownMedia && countdownOffset > 0.5 && flowPhase === 'warmup') values[countdownMedia] = { start: countdownOffset, end: 0 };
    return values;
  }, [loaded, sectionConfig, countdownOffset, flowPhase]);

  const fontFaces = useMemo(
    () =>
      (loaded?.snapshot.fonts ?? [])
        .map((font) => ({ name: font.name, url: loaded?.fontUrls?.[font.id] ?? '' }))
        .filter((font) => Boolean(font.url)),
    [loaded],
  );

  const audioTracks = useMemo(
    () =>
      (loaded?.snapshot.media ?? [])
        .filter((media) => media.kind === 'audio')
        .map((media) => ({
          id: media.id,
          name: media.originalName,
          url: loaded?.assetUrls[media.id] ?? '',
        }))
        .filter((track) => Boolean(track.url)),
    [loaded],
  );

  const current = slides[index] ?? null;
  const next = slides[index + 1] ?? null;
  const currentText = current ? slideText(current.slide) : '';
  const nextText = next ? slideText(next.slide) : '';
  const currentHasVideo = useMemo(() => {
    if (!current) return false;
    const ids = [
      ...(current.slide.background.type === 'media' ? [current.slide.background.mediaId] : []),
      ...current.slide.elements
        .filter((element) => element.type === 'image')
        .map((element) => element.mediaId),
    ];
    return ids.some((id) => mediaKinds[id] === 'video');
  }, [current, mediaKinds]);
  // A video service item (a full-screen video) plays once by default; motion
  // backgrounds behind lyrics and audio items keep looping.
  const currentIsVideoItem = Boolean(current && current.itemType === 'media' && currentHasVideo);
  const videoLoop = videoLoopOverride ?? !currentIsVideoItem;
  const duckActive = audioDuckEnabled && (audioDucked || (currentHasVideo && !videoPaused));
  const effectiveAudioVolume = Math.max(0, Math.min(1, audioVolume * (duckActive ? audioDuckLevel : 1)));

  const hasCountdownVideo = slides.some((slide) => slide.itemId === '__countdown');
  const loopIndexes = useMemo(() => {
    if (flowPhase === 'warmup' && hasCountdownVideo) return [] as number[];
    if (flowPhase === 'pre' || flowPhase === 'warmup') {
      return slides
        .map((slide, slideIndex) => ({ section: slide.itemSection, slideIndex, itemId: slide.itemId }))
        .filter((entry) => (entry.section === 'pre' || entry.section === 'warmup') && entry.itemId !== '__countdown')
        .map((entry) => entry.slideIndex);
    }
    if (flowPhase === 'post') {
      return slides
        .map((slide, slideIndex) => ({ section: slide.itemSection, slideIndex }))
        .filter((entry) => entry.section === 'post')
        .map((entry) => entry.slideIndex);
    }
    return [] as number[];
  }, [flowPhase, slides]);

  function advanceLoop() {
    setIndex((currentIndex) => {
      const position = loopIndexes.indexOf(currentIndex);
      if (position === -1) return currentIndex;
      return loopIndexes[(position + 1) % loopIndexes.length]!;
    });
  }

  // Pre-service, warm-up, and post-service content loops on its own. Image and
  // text slides hold for the loop interval; a video item plays to its end.
  useEffect(() => {
    if (!live || black || quickSlide || loopIndexes.length < 2 || currentIsVideoItem) return;
    // Each loop's own timing (Service sections settings), else the presenter's loop interval.
    const seconds = (flowPhase === 'post' ? sectionConfig?.post.advanceSeconds : sectionConfig?.pre.advanceSeconds) ?? loopSeconds;
    const slideSeconds = slides[index]?.slide.autoAdvanceSeconds;
    const timer = window.setTimeout(advanceLoop, (slideSeconds && slideSeconds > 0 ? slideSeconds : seconds) * 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, black, quickSlide, loopIndexes, loopSeconds, index, currentIsVideoItem, sectionConfig, flowPhase]);

  // Countdown: at its start time (service time minus its length) the show moves from the
  // Pre-Service loop to the countdown video, which ends exactly at the service time. Going
  // live late starts the video part-way through so it still ends on time.
  useEffect(() => {
    if (!live || !countdownStartsAt || flowPhase !== 'pre') return;
    const timer = window.setInterval(() => {
      if (Date.now() < countdownStartsAt.getTime()) return;
      const countdownIndex = slides.findIndex((slide) => slide.itemId === '__countdown');
      if (countdownIndex < 0) return;
      setCountdownOffset(Math.max(0, (Date.now() - countdownStartsAt.getTime()) / 1000));
      setFlowPhase('warmup');
      setIndex(countdownIndex);
      setCountdownTo(null);
      flash('Countdown started.');
    }, 500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, countdownStartsAt, flowPhase, slides]);

  // Per-slide auto-advance set in the editor.
  const slideAutoSeconds = current?.slide.autoAdvanceSeconds ?? 0;
  useEffect(() => {
    if (!live || black || quickSlide || slideAutoSeconds <= 0 || !next) return;
    if (loopIndexes.includes(index)) return;
    const timer = window.setTimeout(() => goNext(), slideAutoSeconds * 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, black, quickSlide, slideAutoSeconds, index, Boolean(next)]);

  // Reset video controls whenever the slide changes.
  useEffect(() => {
    setVideoPaused(false);
    setVideoLoopOverride(null);
  }, [index, loaded?.snapshot.service.id]);

  useEffect(() => {
    if (!api) return;
    return api.onVideoEnded(() => {
      if (!liveRef.current) return;
      if (loopIndexes.includes(indexRef.current) && loopIndexes.length > 1) {
        advanceLoop();
        return;
      }
      if (videoAutoAdvance) goNext();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });


  useEffect(() => {
    if (!api) return;
    if (!lightingEnabled) {
      lightingCueRef.current = '';
      lightingLiveRef.current = null;
      lightingBlackRef.current = null;
      return;
    }
    const target = { host: lightingHost, port: lightingPort };
    const cue = current ? `${current.itemId}:${index}` : '';
    if (cue && cue !== lightingCueRef.current) {
      lightingCueRef.current = cue;
      void api.sendOsc({ ...target, address: '/anthem/cue', args: [index] });
    }
    if (lightingLiveRef.current !== live) {
      lightingLiveRef.current = live;
      void api.sendOsc({ ...target, address: '/anthem/live', args: [live ? 1 : 0] });
    }
    if (lightingBlackRef.current !== black) {
      lightingBlackRef.current = black;
      void api.sendOsc({ ...target, address: '/anthem/black', args: [black ? 1 : 0] });
    }
  }, [api, lightingEnabled, lightingHost, lightingPort, current, index, live, black]);
  const cachedIds = useMemo(() => new Set(cached.map((item) => item.serviceId)), [cached]);
  // Services the top-bar switcher offers: published ones from the server, plus downloaded copies.
  const serviceOptions = useMemo(() => {
    const options = new Map<string, { id: string; title: string; date: string; source: 'online' | 'cached' }>();
    for (const entry of services) {
      if (entry.publishedVersion) options.set(entry.id, { id: entry.id, title: entry.title, date: entry.serviceDate, source: 'online' });
    }
    for (const entry of cached) {
      if (!options.has(entry.serviceId)) {
        options.set(entry.serviceId, { id: entry.serviceId, title: entry.title, date: entry.serviceDate, source: 'cached' });
      }
    }
    const current = loaded?.snapshot.service;
    if (current && !options.has(current.id)) {
      options.set(current.id, { id: current.id, title: current.title, date: current.serviceDate, source: 'cached' });
    }
    return [...options.values()];
  }, [services, cached, loaded]);

  useEffect(() => {
    if (!api || restoring || !loaded || slides.length === 0) return;
    const slide = slides[Math.min(index, slides.length - 1)]!;
    const following = slides[Math.min(index + 1, slides.length - 1)];
    const quickText = quickSlide ? slideText(quickSlide) : '';
    const state: PresentationState = {
      serviceTitle: loaded.snapshot.service.title,
      live,
      black,
      clear,
      layout: presentationLayout,
      index,
      total: slides.length,
      slides,
      assetUrls: loaded.assetUrls,
      mediaKinds,
      mediaTrim,
      currentText: quickText || slideText(slide.slide),
      nextText: quickSlide ? '' : following && following !== slide ? slideText(following.slide) : '',
      itemTitle: quickSlide ? quickTitle || 'Quick Screen' : slide.itemTitle,
      notes: quickSlide ? '' : slide.itemNotes || slide.slide.notes,
      startedAt,
      testPattern,
      countdownTo,
      quickSlide,
      flowPhase,
      overlay,
      stageMessage,
      stageLayout,
      stageConfig,
      ticker,
      alert: alertText,
      logo,
      arrangement:
        slide.itemType === 'song'
          ? (() => {
              const item = loaded.snapshot.items.find((entry) => entry.id === slide.itemId);
              if (!item) return null;
              const info = songArrangementsOf(item, arrangementOverrides[item.id]);
              return { itemId: item.id, activeId: info.activeId, options: info.list.map((entry) => ({ id: entry.id, name: entry.name })) };
            })()
          : null,
      logoScreen,
      logoImage: logoScreen ? savedLogoImage : null,
      logoBackground,
      fontFaces,
      serviceId: loaded.snapshot.service.id,
      quickTitle,
      video: {
        loop: videoLoop,
        paused: videoPaused,
        restartKey: videoRestartKey,
        volume: 1,
      },
    };
    void api.sendState(state);
    lastStateRef.current = state;
    // CCLI reporting: a song counts once its lyrics reach the audience screens.
    noteShownSong(
      {
        serviceId: loaded.snapshot.service.id,
        songId: !quickSlide && slide.itemType === 'song' && typeof slide.itemMeta?.songId === 'string' ? slide.itemMeta.songId : '',
        live,
        black: black || Boolean(clear),
      },
      token && serverUrl ? { serverUrl, token } : null,
    );
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[data-anthem-preview]')) {
      frame.contentWindow?.postMessage({ type: 'anthem-state', state }, '*');
    }

    if (token && serverUrl) {
      const meta = slide.itemMeta ?? {};
      const playing = bandChords(quickSlide ? '' : slide.slide.chords ?? '', meta);
      const nextPlaying = bandChords(quickSlide || !following || following === slide ? '' : following.slide.chords ?? '', following?.itemMeta);
      const tabletState: TabletStageState = {
        serviceId: loaded.snapshot.service.id,
        serviceTitle: loaded.snapshot.service.title,
        live,
        black,
        index,
        total: slides.length,
        itemTitle: state.itemTitle,
        nextItemTitle: quickSlide ? '' : following?.itemTitle ?? '',
        currentText: state.currentText,
        nextText: state.nextText,
        currentLabel: quickSlide ? quickTitle || 'Quick Screen' : slide.slide.label,
        nextLabel: quickSlide ? '' : following?.slide.label ?? '',
        currentNotes: state.notes,
        nextNotes:
          quickSlide || !following || following === slide
            ? ''
            : following.itemNotes || following.slide.notes || '',
        chords: playing.chords,
        nextChords: nextPlaying.chords,
        songId: typeof meta.songId === 'string' ? meta.songId : '',
        songKey: playing.key,
        originalKey: playing.from,
        tempo: typeof meta.tempo === 'string' ? meta.tempo : '',
        startedAt,
        countdownTo,
        overlay,
        stageMessage,
        stageLayout: stageLayout ?? 'current-next',
        stageConfig,
        updatedAt: new Date().toISOString(),
      };
      tabletStateRef.current = tabletState;
      pushTabletState(tabletState);
    }
  }, [
    api,
    loaded,
    slides,
    index,
    live,
    black,
    clear,
    presentationLayout,
    startedAt,
    mediaKinds,
    mediaTrim,
    testPattern,
    countdownTo,
    quickSlide,
    quickTitle,
    flowPhase,
    overlay,
    stageMessage,
    stageLayout,
    stageConfig,
    ticker,
    alertText,
    logo,
    logoScreen,
    savedLogoImage,
    logoBackground,
    arrangementOverrides,
    fontFaces,
    serverUrl,
    token,
    restoring,
    videoLoop,
    videoPaused,
    videoRestartKey,
  ]);

  useEffect(() => {
    const active = activeAudioSlot.current === 'a' ? audioARef.current : audioBRef.current;
    if (active && audioPlaying && !audioFadeTimers.current.has(active)) {
      fadeAudioElement(active, effectiveAudioVolume, 250);
    }
  }, [effectiveAudioVolume, audioPlaying]);

  useEffect(() => {
    if (audioARef.current) audioARef.current.loop = audioLoop;
    if (audioBRef.current) audioBRef.current.loop = audioLoop;
  }, [audioLoop]);

  function changeAudioCrossfade(value: number) {
    setAudioCrossfade(value);
    localStorage.setItem('anthem.presenter.audioCrossfade', String(value));
  }

  useEffect(() => {
    stopAudio();
    // Stop the previous service's music when a new service is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded?.snapshot.service.id]);

  useEffect(() => {
    if (!token || !serverUrl) return;
    const timer = window.setInterval(() => {
      const tabletState = tabletStateRef.current;
      if (tabletState) sendTabletState(tabletState);
    }, 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl, token]);

  useEffect(() => {
    if (!outputsOpen && live) {
      setLive(false);
      setBlack(true);
      setStartedAt(null);
    }
  }, [outputsOpen, live]);

  // Which section's music should be playing now (the countdown fades the Pre-Service music out).
  const musicSection: 'pre' | 'post' | null =
    live && flowPhase === 'pre' && sectionConfig?.pre.spotify ? 'pre' : live && flowPhase === 'post' && sectionConfig?.post.spotify ? 'post' : null;
  const [musicPaused, setMusicPaused] = useState(false);
  const [nowPlaying, setNowPlaying] = useState<{ isPlaying: boolean; track: string; artist: string } | null>(null);
  const musicActiveRef = useRef<'pre' | 'post' | null>(null);

  // A new section clears a manual pause.
  useEffect(() => {
    setMusicPaused(false);
  }, [flowPhase]);

  useEffect(() => {
    if (!loaded || !token || !online) return;
    const want = musicPaused ? null : musicSection;
    const active = musicActiveRef.current;
    if (want === active) return;
    const serviceId = loaded.snapshot.service.id;
    void (async () => {
      // Never blocks the slides: every Spotify problem is just a notice.
      try {
        if (active) {
          musicActiveRef.current = null;
          await spotifySectionStop(serverUrl, token, sectionConfig?.[active].spotify?.fadeOutMs ?? 4000);
        }
        if (want) {
          musicActiveRef.current = want;
          const data = await spotifySectionStart(serverUrl, token, serviceId, want);
          flash(`Spotify: ${data.playlist || 'playlist'} fading in${data.device ? ` on ${data.device}` : ''}.${data.note ? ` ${data.note}` : ''}`);
        }
      } catch (caught) {
        if (want) musicActiveRef.current = null;
        setNotice(`Spotify: ${caught instanceof Error ? caught.message : 'playback unavailable'}`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicSection, musicPaused, loaded, token, online, serverUrl]);

  // What's playing, while section music is on.
  useEffect(() => {
    if (!token || (!musicActiveRef.current && !musicPaused)) {
      setNowPlaying(null);
      return;
    }
    let cancelled = false;
    const poll = () =>
      void spotifyNowPlaying(serverUrl, token)
        .then((data) => !cancelled && setNowPlaying(data))
        .catch(() => undefined);
    poll();
    const timer = window.setInterval(poll, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [musicSection, musicPaused, token, serverUrl]);

  function toggleMusic() {
    if (!token) return;
    const section = musicSection;
    if (!musicPaused) {
      // Pause: quick fade out; the section won't restart it until Resume or the next section.
      setMusicPaused(true);
      musicActiveRef.current = null;
      void spotifySectionStop(serverUrl, token, 1200).catch((caught) => setNotice(`Spotify: ${caught instanceof Error ? caught.message : 'could not pause'}`));
    } else {
      setMusicPaused(false);
      musicActiveRef.current = section;
      void spotifySectionResume(serverUrl, token, 1500, (section && sectionConfig?.[section].spotify?.volume) || 70).catch((caught) =>
        setNotice(`Spotify: ${caught instanceof Error ? caught.message : 'could not resume'}`),
      );
    }
  }

  // Leaving the presenter: fade the music out.
  useEffect(() => {
    return () => {
      if (musicActiveRef.current && token) {
        musicActiveRef.current = null;
        void spotifySectionStop(serverUrl, token, 1500).catch(() => undefined);
      }
    };
  }, [serverUrl, token]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (!loaded) return;
      if (event.key === 'ArrowRight' || event.key === ' ') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key.toLowerCase() === 'b') {
        setBlack((value) => !value);
      } else if (event.key.toLowerCase() === 'c') {
        setClear((value) => !value);
      } else if (event.key.toLowerCase() === 'g') {
        toggleLogoScreen();
      } else if (event.key === 'Escape') {
        setBlack(false);
        setClear(false);
        setLogoScreen(false);
      } else if (event.key.toLowerCase() === 'l') {
        if (!live) {
          if (serviceTarget) startFlow();
          else goLive();
        }
      } else if (event.key.toLowerCase() === 'q') {
        event.preventDefault();
        openQuickScreen();
      } else if (event.key.toLowerCase() === 'v') {
        void showNextVerse();
      } else if (event.key.toLowerCase() === 'p') {
        if (currentHasVideo) setVideoPaused((value) => !value);
      } else if (event.key.toLowerCase() === 'r') {
        if (currentHasVideo) {
          setVideoPaused(false);
          setVideoRestartKey((value) => value + 1);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  function runRemoteCommand(input: RemoteCommand) {
    const command = typeof input === 'string' ? input : input.type;
    if (typeof input === 'object' && command === 'goto' && typeof input.index === 'number') {
      if (input.index >= 0 && input.index < slides.length) {
        setVerseCatchUp(null);
        setIndex(input.index);
      }
      return;
    }
    if (typeof input === 'object' && command === 'arrangement' && input.text) {
      // Switch the current song to another saved arrangement (from the web remote).
      if (currentSongItem && currentSongArrangements) {
        const target = currentSongArrangements.list.find((entry) => entry.id === input.text);
        if (target) applyArrangement(currentSongItem.id, target.order, target.id, currentSongArrangements.list);
      }
      return;
    }
    if (typeof input === 'object' && command === 'quick' && input.text) {
      if (!outputsOpen) return;
      setQuickSlide(quickScreenSlide(input.text));
      setQuickTitle('Quick Screen');
      return;
    }
    if (command === 'next-verse') {
      void showNextVerse();
      return;
    }
    if (command === 'video-toggle') {
      setVideoPaused((value) => !value);
      return;
    }
    if (command === 'video-restart') {
      setVideoPaused(false);
      setVideoRestartKey((value) => value + 1);
      return;
    }
    if (command === 'next') goNext();
    else if (command === 'prev') goPrev();
    else if (command === 'black') setBlack((value) => !value);
    else if (command === 'go-live') {
      if (!live) {
        if (serviceTarget) startFlow();
        else goLive();
      }
    } else if (command === 'stop') {
      setLive(false);
      setBlack(true);
      setStartedAt(null);
    } else if (command === 'clear-quick') {
      setQuickSlide(null);
    } else if (command === 'clear') {
      setClear((value) => !value);
    } else if (command === 'logo') {
      toggleLogoScreen();
    }
  }

  function toggleLogoScreen() {
    setLogoScreen((value) => {
      // Turning the logo on lifts Black, which would otherwise hide it.
      if (!value) setBlack(false);
      return !value;
    });
  }

  function changeLogoBackground(value: string) {
    setLogoBackground(value);
    try {
      localStorage.setItem('anthem.presenter.logoScreenBackground', value);
    } catch {
      // Not saved; still applies now.
    }
  }

  function removeSavedLogoImage() {
    setSavedLogoImage(null);
    if (logo?.startsWith('data:image')) setLogo(null);
    try {
      localStorage.removeItem('anthem.presenter.logoImage');
    } catch {
      // Nothing stored.
    }
  }

  useEffect(() => {
    if (!api) return;
    return api.onRemoteCommand(runRemoteCommand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  useEffect(() => {
    if (!midiEnabled) {
      setMidiStatus('Off');
      return;
    }
    const midiNavigator = navigator as unknown as {
      requestMIDIAccess?: () => Promise<{
        inputs: Map<string, { id: string; name: string; onmidimessage: ((event: { data: Uint8Array }) => void) | null }>;
        close?: () => void;
      }>;
    };
    if (!midiNavigator.requestMIDIAccess) {
      setMidiStatus('Web MIDI is not available');
      return;
    }
    let disposed = false;
    let access: Awaited<ReturnType<NonNullable<typeof midiNavigator.requestMIDIAccess>>> | null = null;
    void midiNavigator
      .requestMIDIAccess()
      .then((value) => {
        if (disposed) return;
        access = value;
        const inputs = [...value.inputs.values()].map((input) => ({ id: input.id, name: input.name || input.id }));
        setMidiInputs(inputs);
        const selected = value.inputs.get(midiInputId) ?? [...value.inputs.values()][0] ?? null;
        if (!selected) {
          setMidiStatus('No MIDI devices');
          return;
        }
        selected.onmidimessage = (event) => {
          const [status = 0, data1 = 0, data2 = 0] = event.data;
          const type = status & 0xf0;
          if (type !== 0x90 && type !== 0xb0) return;
          if (type === 0x90 && data2 === 0) return;
          const key = `${type}:${data1}`;
          const learning = midiLearningRef.current;
          if (learning) {
            setMidiBindings((current) => {
              const next = { ...current, [learning]: key };
              localStorage.setItem('anthem.presenter.midiBindings', JSON.stringify(next));
              return next;
            });
            setMidiLearning(null);
            return;
          }
          const action = Object.entries(midiBindingsRef.current).find(([, binding]) => binding === key)?.[0];
          if (action) runRemoteCommand(action);
        };
        setMidiStatus(`Connected: ${selected.name || selected.id}`);
      })
      .catch((error) => {
        if (!disposed) setMidiStatus(error instanceof Error ? error.message : 'MIDI permission denied');
      });
    return () => {
      disposed = true;
      if (access) {
        for (const input of access.inputs.values()) input.onmidimessage = null;
        access.close?.();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [midiEnabled, midiInputId]);

  if (!api) {
    return (
      <div className="presenter-fatal">
        <h1>Anthem Presenter</h1>
        <p>{error || 'This window must run inside the Anthem Presenter app.'}</p>
      </div>
    );
  }

  async function refreshDisplays() {
    let list: DisplayInfo[];
    try {
      list = await api.getDisplays();
    } catch {
      // screen information is optional until presenting
      return;
    }
    setDisplays(list);
    const now = screenRef.current;
    const first = !screensReadyRef.current;
    screensReadyRef.current = true;
    const stored = readScreenSetup();
    const saved = stored ?? legacyScreenSetup(now.ids, list);
    const renumbered = new Map<number, number>();
    const resolved = resolveScreenSetup(saved, list, renumbered);
    if (!sameScreenSetup(resolved, now.ids)) {
      const swap = (id: number) => renumbered.get(id) ?? id;
      const profiles: Record<string, OutputProfile> = {};
      for (const [key, value] of Object.entries(now.profiles)) profiles[String(swap(Number(key)))] = value;
      const sound = now.soundOutputId !== null ? swap(now.soundOutputId) : null;
      commitScreenIds(resolved, { profiles, sound });
      if (renumbered.size > 0) flash('Windows renumbered the screens; your screen setup was matched by name and size.');
      // Windows waiting for a screen that came back under a new id are opened there.
      if (!first) await restoreScreenWindows(now.ids, resolved, profiles, sound);
    }
    if (first) {
      if (stored && resolved.controlId !== null) {
        const target = list.find((display) => display.id === resolved.controlId);
        if (target && !target.control && api.moveControlWindow) {
          await api.moveControlWindow(target.id);
          void api.getDisplays().then(setDisplays).catch(() => undefined);
        }
      }
      if (list.length > 1 && !localStorage.getItem('anthem.presenter.screensOffered')) {
        localStorage.setItem('anthem.presenter.screensOffered', '1');
        setScreensOpen(true);
      }
    }
  }

  /** Put a screen setup into state (and the older per-role keys). */
  function commitScreenIds(
    ids: ScreenSetupIds,
    extra: { profiles?: Record<string, OutputProfile>; sound?: number | null } = {},
  ) {
    setControlDisplayId(ids.controlId);
    setOutputIds(ids.outputIds);
    setCleanOutputIds(ids.cleanIds);
    setStageId(ids.stageId);
    setPreviewMonitorId(ids.previewId);
    localStorage.setItem('anthem.presenter.outputs', JSON.stringify(ids.outputIds));
    localStorage.setItem('anthem.presenter.cleanOutputs', JSON.stringify(ids.cleanIds));
    if (ids.stageId !== null) localStorage.setItem('anthem.presenter.stage', String(ids.stageId));
    else localStorage.removeItem('anthem.presenter.stage');
    if (ids.previewId !== null) localStorage.setItem('anthem.presenter.previewMonitor', String(ids.previewId));
    else localStorage.removeItem('anthem.presenter.previewMonitor');
    if (extra.profiles) {
      setOutputProfiles(extra.profiles);
      localStorage.setItem('anthem.presenter.outputProfiles', JSON.stringify(extra.profiles));
    }
    if (extra.sound !== undefined) {
      setSoundOutputId(extra.sound);
      if (extra.sound !== null) localStorage.setItem('anthem.presenter.soundOutput', String(extra.sound));
    }
  }

  /** After a screen returns under a new id, reopen the windows that were waiting for it. */
  async function restoreScreenWindows(
    previous: ScreenSetupIds,
    next: ScreenSetupIds,
    profiles: Record<string, OutputProfile>,
    sound: number | null,
  ) {
    let status: Awaited<ReturnType<typeof api.getPresenterStatus>>;
    try {
      status = await api.getPresenterStatus();
    } catch {
      return;
    }
    const sameList = (a: number[], b: number[]) => [...a].sort().join(',') === [...b].sort().join(',');
    try {
      if ((status.wantedOutputs?.length ?? 0) > 0 && !sameList(previous.outputIds, next.outputIds)) {
        const count = await api.openOutputs(next.outputIds, next.cleanIds, profiles, sound);
        setOutputsOpen(count > 0);
      }
      if (status.wantedStage != null && next.stageId !== null && next.stageId !== previous.stageId) {
        await api.openStage(next.stageId, { aspect: profiles[String(next.stageId)]?.aspect ?? 'auto' });
      }
      if (status.wantedPreview != null && next.previewId !== null && next.previewId !== previous.previewId) {
        await api.openPreview(next.previewId);
        setPreviewWindowOpen(true);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not restore a screen.');
    }
  }

  /** The Screens panel: apply a new setup right away and remember it. */
  async function applyScreenSetup(next: ScreenSetupIds) {
    const previous = screenRef.current.ids;
    commitScreenIds(next);
    writeScreenSetup(saveScreenSetup(next, displays, readScreenSetup()));
    if (!api) return;
    const connected = new Set(displays.map((display) => display.id));
    try {
      // The operator window moves first, so an audience window never opens on top of it.
      if (next.controlId !== null && connected.has(next.controlId) && api.moveControlWindow) {
        await api.moveControlWindow(next.controlId);
      }
      const outputs = next.outputIds.filter((id) => connected.has(id));
      if (outputs.length > 0) {
        const count = await api.openOutputs(next.outputIds, next.cleanIds, outputProfiles, soundOutputId);
        setOutputsOpen(count > 0);
      } else if (outputsOpen || previous.outputIds.length > 0) {
        await api.closeOutputs();
        setOutputsOpen(false);
      }
      if (next.stageId !== null && connected.has(next.stageId)) {
        if (next.stageId !== previous.stageId || !screenRef.current.stageOpen) {
          await api.openStage(next.stageId, { aspect: outputProfiles[String(next.stageId)]?.aspect ?? 'auto' });
          setStageOpen(true);
        }
      } else if (previous.stageId !== null) {
        await api.closeStage();
        setStageOpen(false);
      }
      if (next.previewId !== null && connected.has(next.previewId)) {
        if (next.previewId !== previous.previewId || !screenRef.current.previewWindowOpen) {
          await api.openPreview(next.previewId);
          setPreviewWindowOpen(true);
        }
      } else if (previous.previewId !== null && screenRef.current.previewWindowOpen) {
        await api.closePreview();
        setPreviewWindowOpen(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not apply the screen setup.');
    }
    void api.getDisplays().then(setDisplays).catch(() => undefined);
  }

  /** Aspect ratio / fit of one screen: remembered with its output profile and applied right away. */
  async function updateScreenShape(displayId: number, patch: { aspect?: ScreenAspect; fit?: ScreenFit }) {
    const key = String(displayId);
    const next = { ...outputProfiles, [key]: { ...(outputProfiles[key] ?? DEFAULT_OUTPUT_PROFILE), ...patch } };
    setOutputProfiles(next);
    localStorage.setItem('anthem.presenter.outputProfiles', JSON.stringify(next));
    if (!api) return;
    try {
      // Only the window on this screen is rebuilt; the others stay on air.
      if (outputsOpen && outputIds.includes(displayId)) {
        const count = await api.openOutputs(outputIds, cleanOutputIds, next, soundOutputId);
        setOutputsOpen(count > 0);
      }
      if (stageOpen && stageId === displayId) await api.openStage(displayId, { aspect: next[key].aspect ?? 'auto' });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not apply the screen shape.');
    }
  }

  function identifyScreens() {
    if (!api?.identifyDisplays) return;
    const roles = rolesFromIds(screenRef.current.ids, displays);
    void api.identifyDisplays(
      numberDisplays(displays).map(({ display, number }) => ({
        id: display.id,
        number,
        caption: `${display.label} · ${roleLabel(roles[display.id] ?? 'none')}`,
      })),
    );
  }

  /**
   * The projector state lives in the main process. If this control window
   * crashed and reloaded, pick up exactly where the outputs are instead of
   * sending a fresh "off air" state that would blank the audience screen.
   */
  async function restoreFromMain() {
    try {
      const [state, status] = await Promise.all([api.getState(), api.getPresenterStatus()]);
      setOutputsOpen(status.outputs > 0);
      setStageOpen(status.stage);
      if (!state?.serviceId) return;
      const result = await api.loadCached(state.serviceId);
      cachedAutoRef.current = true;
      loadedRef.current = result;
      setLoaded(result);
      const restoredIndex = Math.max(0, Math.min(state.index, Math.max(0, state.total - 1)));
      setIndex(restoredIndex);
      indexRef.current = restoredIndex;
      setLive(Boolean(state.live) && status.outputs > 0);
      liveRef.current = Boolean(state.live) && status.outputs > 0;
      setBlack(Boolean(state.black));
      setClear(Boolean(state.clear));
      setLogoScreen(Boolean(state.logoScreen));
      setStartedAt(state.startedAt ?? null);
      setTestPattern(state.testPattern ?? null);
      setFlowPhase(state.flowPhase ?? null);
      setCountdownTo(state.countdownTo ?? null);
      setQuickSlide(state.quickSlide ?? null);
      setQuickTitle(state.quickTitle ?? '');
      setOverlay(state.overlay ?? null);
      setStageMessage(state.stageMessage ?? null);
      setTicker(state.ticker ?? null);
      setAlertText(state.alert ?? null);
      setLogo(state.logo ?? null);
      if (state.video) {
        setVideoPaused(state.video.paused);
        setVideoRestartKey(state.video.restartKey);
      }
      if (state.live) flash('Recovered the live presentation after a restart of this window.');
    } catch {
      // Nothing to restore; start normally.
    } finally {
      setRestoring(false);
    }
  }

  async function refreshCached() {
    try {
      setCached(await api.listCached());
    } catch {
      setCached([]);
    }
  }

  /**
   * A live fix from the cue deck (Quick edit, background cue). It changes this show right away
   * (and so the screens), then saves the same change to the server's draft if that slide is
   * still as it was published, so the next publish keeps it. Never blocks the show.
   */
  function editLiveSlide(slideIndex: number, change: (slide: Slide) => Slide, what: string) {
    const entry = slides[slideIndex];
    if (!entry || !loaded) return;
    const target = entry.slide;
    const targetText = slideText(target);
    // Arranged songs show copies of a group's slides: change every copy of this slide.
    const matches = (slide: Slide) => slide.id === target.id || (Boolean(target.sectionId) && slide.sectionId === target.sectionId && slideText(slide) === targetText);
    setLoaded((current) =>
      current
        ? {
            ...current,
            snapshot: {
              ...current.snapshot,
              items: current.snapshot.items.map((item) => (item.id === entry.itemId ? { ...item, slides: item.slides.map((slide) => (matches(slide) ? change(slide) : slide)) } : item)),
            },
          }
        : current,
    );
    const serviceId = loaded.snapshot.service.id;
    if (!online || !token) {
      flash(`${what} on screen now. You're offline: make the same change in the editor later.`);
      return;
    }
    void (async () => {
      try {
        const data = await serverRequest<{ items: Array<{ id: string; slides: Slide[]; updatedAt: string }> }>(serverUrl, `/api/services/${serviceId}`, token);
        const item = data.items.find((entry2) => entry2.id === entry.itemId);
        if (!item || !item.slides.some(matches)) {
          flash(`${what} on screen now. The editor's copy has changed since publishing, so fix it there too.`);
          return;
        }
        await serverRequest(serverUrl, `/api/services/${serviceId}/items/${item.id}`, token, {
          method: 'PATCH',
          body: JSON.stringify({ slides: item.slides.map((slide) => (matches(slide) ? change(slide) : slide)), baseUpdatedAt: item.updatedAt }),
        });
        flash(`${what}: on screen now and saved to the service (publish to keep it next time).`);
      } catch {
        flash(`${what} on screen now. It couldn't be saved to the server, so fix it in the editor too.`);
      }
    })();
  }

  function quickEditLiveSlide(slideIndex: number, text: string) {
    const source = slides[slideIndex]?.slide;
    const element = source ? mainTextElement(source) : null;
    if (!element) return;
    const oldText = element.text;
    editLiveSlide(
      slideIndex,
      (slide) => ({
        ...slide,
        elements: slide.elements.map((entry) => (entry.type === 'text' && (entry.id === element.id || entry.text === oldText) ? { ...entry, text } : entry)),
      }),
      'Text changed',
    );
  }

  /** Built-in backgrounds, and library media in this downloaded show, for the right-click menus. */
  function describeBackground(mediaId: string): BackgroundChoice | null {
    const url = loaded?.assetUrls[mediaId];
    const kind = mediaKinds[mediaId];
    if (!url || (kind !== 'image' && kind !== 'video')) return null;
    const builtIn = BUILT_IN_BACKGROUNDS.find((background) => background.id === mediaId);
    const media = loaded?.snapshot.media.find((entry) => entry.id === mediaId);
    return {
      id: mediaId,
      name: builtIn?.name ?? media?.originalName ?? 'Background',
      kind,
      // Built-ins ship a poster next to the file; library images are their own preview.
      thumb: builtIn ? url.replace(/\.(webm|png)$/i, '.jpg') : kind === 'image' ? url : undefined,
    };
  }

  /**
   * Right-click an item → one background for all its slides: the first slide sets it, the rest
   * carry it over. Live in this show at once, and saved to the service like a background cue.
   */
  function backgroundForLiveItem(itemId: string, mediaId: string) {
    const kind = mediaKinds[mediaId];
    const background = { type: 'media' as const, mediaId, fit: 'cover' as const, overlayColor: '#000000', overlayOpacity: kind === 'video' ? 0.15 : 0 };
    const restyle = (itemSlides: Slide[]) =>
      itemSlides.map((slide, index) => ({ ...slide, background, inheritBackground: index > 0 }));
    rememberBackground(mediaId);
    setLoaded((current) =>
      current
        ? { ...current, snapshot: { ...current.snapshot, items: current.snapshot.items.map((item) => (item.id === itemId ? { ...item, slides: restyle(item.slides) } : item)) } }
        : current,
    );
    if (!online || !token || !loaded) {
      flash("Background set on screen now. You're offline: set it in the editor later too.");
      return;
    }
    const serviceId = loaded.snapshot.service.id;
    void (async () => {
      try {
        const data = await serverRequest<{ items: Array<{ id: string; slides: Slide[]; updatedAt: string }> }>(serverUrl, `/api/services/${serviceId}`, token);
        const item = data.items.find((entry) => entry.id === itemId);
        if (!item) throw new Error('missing');
        await serverRequest(serverUrl, `/api/services/${serviceId}/items/${itemId}`, token, {
          method: 'PATCH',
          body: JSON.stringify({ slides: restyle(item.slides), baseUpdatedAt: item.updatedAt }),
        });
        flash('Background set for every slide: on screen now and saved to the service (publish to keep it next time).');
      } catch {
        flash("Background set on screen now. It couldn't be saved to the server, so set it in the editor too.");
      }
    })();
  }

  function backgroundCueLiveSlide(slideIndex: number, mediaId: string | null) {
    if (mediaId) rememberBackground(mediaId);
    const kind = mediaId ? mediaKinds[mediaId] : undefined;
    editLiveSlide(
      slideIndex,
      (slide) =>
        mediaId
          ? { ...slide, inheritBackground: false, background: { type: 'media', mediaId, fit: 'cover', overlayColor: '#000000', overlayOpacity: kind === 'video' ? 0.15 : 0 } }
          : { ...slide, inheritBackground: true },
      mediaId ? 'Background cue set' : 'Background carries over',
    );
  }

  function sendLightingCue(slideIndex: number) {
    if (!api || !lightingEnabled) return;
    void api.sendOsc({ host: lightingHost, port: lightingPort, address: '/anthem/cue', args: [slideIndex] });
    flash(`Lighting cue ${slideIndex} sent.`);
  }

  function flash(message: string) {
    setNotice(message);
    if (errorTimer.current) window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setNotice(''), 4000);
  }

  async function doLogin(event: React.FormEvent) {
    event.preventDefault();
    setLoggingIn(true);
    setError('');
    try {
      const result = await login(serverUrl, email, password, twoFactorCode || undefined);
      localStorage.setItem('anthem.presenter.server', normalizeServer(serverUrl));
      localStorage.setItem('anthem.presenter.user', JSON.stringify(result.user));
      // Stay signed in across restarts: the token is saved encrypted by the OS.
      const saved = (await api?.setStoredSession?.({ serverUrl: normalizeServer(serverUrl), token: result.token, user: result.user })) ?? false;
      if (!saved) flash("Signed in. This computer can't store the sign-in securely, so you'll sign in again next launch.");
      initialAutoRef.current = false;
      autoSyncPausedRef.current = false;
      setToken(result.token);
      setUser(result.user);
      setOnline(true);
      setEmail('');
      setPassword('');
      const data = await getServices(serverUrl, result.token);
      setServices(data.services);
      setTab('online');
      setTwoFactorCode('');
      setTwoFactorRequired(false);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401 && /authenticator/i.test(caught.message)) {
        setTwoFactorRequired(true);
      }
      setError(caught instanceof Error ? caught.message : 'Could not sign in.');
    } finally {
      setLoggingIn(false);
    }
  }

  function forgetSession() {
    localStorage.removeItem('anthem.presenter.token');
    void api?.setStoredSession?.(null);
  }

  // Launch: restore the saved sign-in. A token left in localStorage by older versions is moved
  // into the encrypted store and removed from localStorage.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const legacy = localStorage.getItem('anthem.presenter.token');
      let stored = (await api?.getStoredSession?.()) ?? null;
      if (!stored && legacy) {
        stored = { serverUrl: localStorage.getItem('anthem.presenter.server') ?? serverUrl, token: legacy, user: readStoredUser() };
        const saved = (await api?.setStoredSession?.(stored)) ?? false;
        if (!saved && !api?.setStoredSession) {
          // Not in Electron (no secure store): keep the old behaviour.
          if (!cancelled) setToken(legacy);
        }
      }
      if (legacy && api?.setStoredSession) localStorage.removeItem('anthem.presenter.token');
      if (cancelled) return;
      if (stored?.token) {
        if (stored.serverUrl) setServerUrl(stored.serverUrl);
        setToken(stored.token);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function doLogout() {
    void api?.closeServiceEditor();
    setMode('presentation');
    // End the session on the server too (best effort), then forget it here.
    if (token) {
      void serverRequest(serverUrl, '/api/auth/logout', token, { method: 'POST', body: '{}' }).catch(() => undefined);
    }
    forgetSession();
    localStorage.removeItem('anthem.presenter.user');
    initialAutoRef.current = false;
    autoSyncPausedRef.current = false;
    setToken(null);
    setUser(null);
    setServices([]);
    setOnline(false);
    setPendingUpdate(null);
    pendingRef.current = null;
  }

  async function prepareService(
    service: Service,
    options: { auto?: boolean; initial?: boolean; silent?: boolean } = {},
  ) {
    if (!token) {
      if (!options.silent) setError('Sign in to download the latest service.');
      return;
    }
    if (syncInFlightRef.current) return;

    autoSyncPausedRef.current = false;
    initialAutoRef.current = true;
    syncInFlightRef.current = true;
    setBusyService(service.id);
    if (!options.silent) setError('');
    setProgress({ phase: 'snapshot', message: 'Connecting…' });
    setAutoStatus('syncing');

    try {
      const result = await api.syncService({ serverUrl, token, serviceId: service.id });
      setLastSyncAt(new Date().toISOString());
      if (liveRef.current) {
        setPendingUpdate(result);
        pendingRef.current = result;
        flash(`v${result.version} downloaded. It will apply when you stop live.`);
      } else {
        applyLoaded(result, { preserve: Boolean(loadedRef.current), auto: true });
        flash(options.initial ? 'Service ready.' : `Service updated to v${result.version}.`);
      }
      setAutoStatus('watching');
      setSyncError('');
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not download the service.';
      const unreachable = caught instanceof TypeError || /fetch failed|ECONNREFUSED|ENOTFOUND|network/i.test(message);
      if (unreachable) {
        setAutoStatus('offline');
        setOnline(false);
        if (!options.auto && !options.silent) setError('The Anthem server is not reachable. Downloaded services still work.');
      } else {
        // The server answered but something in the service is wrong (for
        // example a missing media file). Say exactly what, once.
        setAutoStatus('watching');
        setSyncError(message);
        if (!options.auto && !options.silent) setError(message);
      }
    } finally {
      syncInFlightRef.current = false;
      setBusyService(null);
      setProgress(null);
      void refreshCached();
    }
  }

  async function openCached(serviceId: string, options: { auto?: boolean } = {}) {
    if (!options.auto) {
      setError('');
      autoSyncPausedRef.current = false;
      initialAutoRef.current = true;
    }
    try {
      const result = await api.loadCached(serviceId);
      applyLoaded(result, { preserve: false, auto: true });
      setTab('cached');
      if (!options.auto) flash('Loaded from this computer. You can present offline.');
    } catch (caught) {
      if (!options.auto) {
        setError(caught instanceof Error ? caught.message : 'Could not load the cached service.');
      }
    }
  }

  function applyLoaded(
    result: CachedService,
    options: { preserve?: boolean; auto?: boolean; keepLive?: boolean } = {},
  ) {
    const previous = loadedRef.current;
    let nextIndex = 0;

    if (options.preserve && previous) {
      const previousSlides = flattenCached(previous);
      const currentSlideId = previousSlides[indexRef.current]?.slide.id;
      const nextSlides = flattenCached(result);
      const found = currentSlideId ? nextSlides.findIndex((entry) => entry.slide.id === currentSlideId) : -1;
      nextIndex = found >= 0 ? found : Math.min(indexRef.current, Math.max(0, nextSlides.length - 1));
    }

    loadedRef.current = result;
    setLoaded(result);
    setIndex(nextIndex);
    indexRef.current = nextIndex;
    if (!options.keepLive) {
      setLive(false);
      liveRef.current = false;
      setBlack(false);
      setStartedAt(null);
      setTestPattern(null);
      setFlowPhase(null);
      setCountdownTo(null);
      setQuickSlide(null);
      setOverlay(null);
    }
    localStorage.setItem('anthem.presenter.serviceId', result.snapshot.service.id);
    setLastSyncAt(new Date().toISOString());
    if (pendingRef.current && pendingRef.current.version <= result.version) {
      pendingRef.current = null;
      setPendingUpdate(null);
    }
  }

  function applyPendingUpdate() {
    if (!pendingUpdate) return;
    if (live && !window.confirm('Apply the new version while live? The current slide will be preserved where possible.')) {
      return;
    }
    const result = pendingUpdate;
    pendingRef.current = null;
    setPendingUpdate(null);
    applyLoaded(result, { preserve: true, auto: true, keepLive: live });
    flash(`Updated to v${result.version}.`);
  }

  async function removeCached(serviceId: string) {
    if (!window.confirm('Remove this downloaded service from the presenter?')) return;
    await api.removeCached(serviceId);
    if (loaded?.snapshot.service.id === serviceId) {
      autoSyncPausedRef.current = true;
      setLoaded(null);
      setLive(false);
      setBlack(true);
      setPendingUpdate(null);
      pendingRef.current = null;
      await api.closeOutputs();
    }
    void refreshCached();
  }

  function goLive() {
    if (!loaded || slides.length === 0) return;
    if (!outputsOpen) {
      setError('Open an audience output before going live.');
      return;
    }
    setError('');
    setFlowPhase(null);
    setCountdownTo(null);
    setQuickSlide(null);
    setLive(true);
    setBlack(false);
    setStartedAt((value) => value ?? new Date().toISOString());
  }

  function startFlow() {
    if (!loaded || slides.length === 0) return;
    if (!outputsOpen) {
      setError('Open an audience output before starting the service flow.');
      return;
    }
    const countdownIndex = slides.findIndex((slide) => slide.itemId === '__countdown');
    const inCountdown = countdownIndex >= 0 && countdownStartsAt !== null && Date.now() >= countdownStartsAt.getTime();
    const preOnly = slides.findIndex((slide) => slide.itemSection === 'pre' || (slide.itemSection === 'warmup' && slide.itemId !== '__countdown'));
    const firstPre = inCountdown ? countdownIndex : preOnly;
    if (inCountdown && countdownStartsAt) setCountdownOffset(Math.max(0, (Date.now() - countdownStartsAt.getTime()) / 1000));
    const firstService = slides.findIndex((slide) => slide.itemSection === 'service');
    const beforeService = serviceTarget ? Date.now() < serviceTarget.getTime() : false;
    setError('');
    setLive(true);
    setBlack(false);
    setStartedAt((value) => value ?? new Date().toISOString());
    setQuickSlide(null);

    if (beforeService && serviceTarget) {
      setFlowPhase(firstPre >= 0 ? slides[firstPre]!.itemSection : 'warmup');
      setIndex(firstPre >= 0 ? firstPre : Math.max(0, firstService));
      setCountdownTo(serviceTarget.toISOString());
      if (firstPre < 0) {
        setQuickSlide(quickScreenSlide('Service begins soon'));
        setQuickTitle('Countdown');
      }
    } else {
      setFlowPhase('service');
      setIndex(firstService >= 0 ? firstService : 0);
      setCountdownTo(null);
    }
  }

  async function showNextVerse() {
    const item = current;
    if (!item || item.itemType !== 'scripture') {
      setError('Select a Bible passage first.');
      return;
    }
    if (!token) {
      setError('Sign in to use live Bible lookup.');
      return;
    }
    const meta = item.itemMeta ?? {};
    const translationId = typeof meta.translationId === 'string' ? meta.translationId : '';
    const bookName = typeof meta.bookName === 'string' ? meta.bookName : '';
    const chapter = Number(meta.chapter);
    const startVerse = Number(meta.verseEnd ?? meta.verseStart);
    if (!translationId || !bookName || !Number.isFinite(chapter) || !Number.isFinite(startVerse)) {
      setError('Re-add this passage from the Bible page to enable live verse lookup.');
      return;
    }

    const nextVerseNumber =
      verseCatchUp && verseCatchUp.itemId === item.itemId ? verseCatchUp.verse + 1 : startVerse + 1;
    // While a Next Verse slide is up, the item is still the scripture item.

    const fetchPassage = async (chapterNumber: number, verseNumber: number) => {
      const base = normalizeServer(serverUrl);
      const reference = `${bookName} ${chapterNumber}:${verseNumber}`;
      const response = await fetch(
        `${base}/api/bibles/${encodeURIComponent(translationId)}/passage?reference=${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        passage?: { reference: string; verses: Array<{ verse: number; text: string }> };
      };
      if (!response.ok || !payload.passage?.verses.length) {
        throw new Error(payload.error ?? 'That verse could not be loaded.');
      }
      return payload.passage;
    };

    const currentChapter = verseCatchUp && verseCatchUp.itemId === item.itemId ? verseCatchUp.chapter : chapter;
    try {
      let chapterNumber = currentChapter;
      let verseNumber = nextVerseNumber;
      let passage;
      try {
        passage = await fetchPassage(chapterNumber, verseNumber);
      } catch {
        // End of the chapter: carry on with verse 1 of the next chapter.
        chapterNumber += 1;
        verseNumber = 1;
        passage = await fetchPassage(chapterNumber, verseNumber);
      }
      const text = passage.verses.map((verse) => `${verse.verse} ${verse.text}`).join('\n');
      const slide = createSlidesFromScripture(passage.reference, text, 'midnight')[0];
      if (!slide) throw new Error('That verse produced no slide.');
      setQuickSlide(slide);
      setQuickTitle(`Next verse · ${passage.reference}`);
      setVerseCatchUp({
        itemId: item.itemId,
        translationId,
        bookName,
        chapter: chapterNumber,
        verse: verseNumber,
      });
      setError('');
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? 'Next Verse needs the Anthem server, which is not reachable right now.'
          : caught instanceof Error
            ? caught.message
            : 'Could not load the next verse.',
      );
    }
  }

  /** Plays a song item in a different order right away (and remembers it for this service). */
  function applyArrangement(itemId: string, order: string[], arrangementId: string, arrangements: SongArrangement[]) {
    keepSlideRef.current = slides[index]?.slide.id ?? null;
    setArrangementOverrides((current) => {
      const next = { ...current, [itemId]: { id: arrangementId, order, arrangements } };
      const serviceId = loaded?.snapshot.service.id;
      if (serviceId) {
        try {
          localStorage.setItem(`anthem.presenter.arrangements.${serviceId}`, JSON.stringify(next));
        } catch {
          // Still applies for this session.
        }
      }
      return next;
    });
  }

  /** Writes the current song's arrangement back to the service on the server. */
  async function saveArrangementToService(itemId: string) {
    const item = loaded?.snapshot.items.find((entry) => entry.id === itemId);
    const override = arrangementOverrides[itemId];
    if (!item || !override || !token || !serverUrl || !loaded) return;
    setArrangementSaving(true);
    try {
      const groups = songGroupsOf(item);
      await serverRequest(serverUrl, `/api/services/${loaded.snapshot.service.id}/items/${itemId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          slides: arrangeSongSlides(item.slides, override.order, groups),
          meta: { ...item.meta, songGroups: groups, arrangements: override.arrangements, arrangementId: override.id },
        }),
      });
      flash('Arrangement saved to the service. Publish or refresh to update other copies.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the arrangement.');
    } finally {
      setArrangementSaving(false);
    }
  }

  function goNext() {
    setVerseCatchUp(null);
    setIndex((value) => {
      if (slides.length === 0) return value;
      const next = value + 1;
      const firstPost = slides.findIndex((slide) => slide.itemSection === 'post');
      const firstPre = slides.findIndex((slide) => slide.itemSection === 'pre' || slide.itemSection === 'warmup');

      if (flowPhase === 'pre' || flowPhase === 'warmup') {
        const nextSection = slides[next]?.itemSection;
        if (next >= slides.length || nextSection === 'service' || nextSection === 'post') {
          if (countdownTo && new Date(countdownTo).getTime() > Date.now() && firstPre >= 0) return firstPre;
          setFlowPhase('service');
          const firstService = slides.findIndex((slide) => slide.itemSection === 'service');
          if (firstService >= 0) return firstService;
        }
      }

      if (flowPhase === 'service' && next < slides.length && slides[next]!.itemSection === 'post') {
        setFlowPhase('post');
        setCountdownTo(null);
        return next;
      }

      if (flowPhase === 'service' && next >= slides.length) {
        if (firstPost >= 0) {
          setFlowPhase('post');
          setCountdownTo(null);
          return firstPost;
        }
        return value;
      }

      if (flowPhase === 'post' && (next >= slides.length || slides[next]!.itemSection !== 'post')) {
        if (firstPost >= 0) return firstPost;
      }

      return Math.min(next, slides.length - 1);
    });
  }

  function goPrev() {
    setVerseCatchUp(null);
    setIndex((value) => Math.max(0, value - 1));
  }

  function fadeAudioElement(
    element: HTMLAudioElement,
    target: number,
    duration = 500,
    onDone?: () => void,
  ) {
    const existing = audioFadeTimers.current.get(element);
    if (existing) window.clearInterval(existing);
    const start = element.volume;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (Date.now() - started) / duration);
      element.volume = Math.max(0, Math.min(1, start + (target - start) * progress));
      if (progress >= 1) {
        window.clearInterval(timer);
        audioFadeTimers.current.delete(element);
        if (target === 0) element.pause();
        onDone?.();
      }
    }, 40);
    audioFadeTimers.current.set(element, timer);
  }

  function activeAudioElement(): HTMLAudioElement | null {
    return activeAudioSlot.current === 'a' ? audioARef.current : audioBRef.current;
  }

  function inactiveAudioElement(): HTMLAudioElement | null {
    return activeAudioSlot.current === 'a' ? audioBRef.current : audioARef.current;
  }

  function playAudioTrack(track: { id: string; name: string; url: string }) {
    const active = activeAudioElement();
    if (!active) return;
    if (audioId === track.id) {
      if (audioPlaying) {
        fadeAudioElement(active, 0, 400, () => setAudioPlaying(false));
      } else {
        active.volume = 0;
        fadeAudioElement(active, effectiveAudioVolume, 500);
        setAudioPlaying(true);
        void active.play().catch(() => setError(`Could not play ${track.name}.`));
      }
      return;
    }

    const incoming = inactiveAudioElement();
    if (!incoming) return;
    const outgoing = active;
    const previousSlot = activeAudioSlot.current;
    activeAudioSlot.current = previousSlot === 'a' ? 'b' : 'a';
    incoming.pause();
    incoming.src = track.url;
    incoming.loop = audioLoop;
    incoming.volume = 0;
    incoming.currentTime = 0;
    setAudioId(track.id);
    setAudioPlaying(true);
    const crossfadeMs = Math.max(0, Math.round(audioCrossfade * 1000));
    if (crossfadeMs === 0) {
      incoming.volume = effectiveAudioVolume;
      if (outgoing) {
        outgoing.pause();
        outgoing.removeAttribute('src');
        outgoing.load();
      }
    } else {
      fadeAudioElement(incoming, effectiveAudioVolume, crossfadeMs);
      if (outgoing && outgoing.src && !outgoing.paused) {
        fadeAudioElement(outgoing, 0, crossfadeMs, () => {
          outgoing.pause();
          outgoing.removeAttribute('src');
          outgoing.load();
        });
      } else if (outgoing && outgoing.src) {
        outgoing.removeAttribute('src');
        outgoing.load();
      }
    }

    void incoming.play().then(() => {
      setError('');
    }).catch(() => {
      activeAudioSlot.current = previousSlot;
      setAudioPlaying(false);
      setError(`Could not play ${track.name}.`);
    });
  }

  async function refreshRecordings() {
    try {
      setPendingRecordings(await api.recordingList());
    } catch {
      setPendingRecordings([]);
    }
  }

  async function uploadRecording(id: string, options: { silent?: boolean } = {}) {
    if (!token) {
      if (!options.silent) setError('Sign in to upload the recording. It is saved on this computer.');
      return false;
    }
    setUploadingRecording(id);
    try {
      const data = (await api.recordingUpload({ serverUrl, token, id })) as { media?: { originalName?: string } } | null;
      flash(`Recording uploaded to the media library${data?.media?.originalName ? `: ${data.media.originalName}` : ''}.`);
      return true;
    } catch (caught) {
      if (!options.silent) {
        setError(
          `${caught instanceof Error ? caught.message : 'Could not upload the recording.'} It is saved on this computer and will upload when the server is reachable.`,
        );
      }
      return false;
    } finally {
      setUploadingRecording(null);
      void refreshRecordings();
    }
  }

  async function startRecording() {
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm'].find((type) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type),
      );
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
      // Every second of audio is written to disk as it arrives, so a crash,
      // power cut, or failed upload never loses the sermon.
      const { id } = await api.recordingStart();
      recordingIdRef.current = id;
      recordingWritesRef.current = Promise.resolve();
      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        const blob = event.data;
        recordingWritesRef.current = recordingWritesRef.current
          .then(() => blob.arrayBuffer())
          .then((buffer) => api.recordingChunk(id, buffer))
          .catch(() => undefined);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
        setRecording(false);
        setRecordingBusy(true);
        try {
          await recordingWritesRef.current;
          const finished = await api.recordingFinish(id);
          recordingIdRef.current = null;
          if (!finished || finished.size === 0) {
            setError('The recording was empty. Check the microphone.');
            return;
          }
          flash('Recording saved on this computer. Uploading…');
          await uploadRecording(id);
        } finally {
          setRecordingBusy(false);
          void refreshRecordings();
        }
      };
      recorder.start(1000);
      recorderRef.current = recorder;
      setRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => setRecordingSeconds((value) => value + 1), 1000);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not access the microphone.');
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
  }

  function stopAudio() {
    const elements = [audioARef.current, audioBRef.current].filter(
      (element): element is HTMLAudioElement => Boolean(element),
    );
    if (elements.length === 0) return;
    for (const element of elements) {
      fadeAudioElement(element, 0, 400, () => {
        element.pause();
        element.currentTime = 0;
        element.removeAttribute('src');
        element.load();
      });
    }
    setAudioPlaying(false);
    setAudioId(null);
  }

  function handleAudioEnded(slot: 'a' | 'b') {
    if (activeAudioSlot.current !== slot) return;
    const currentIndex = audioTracks.findIndex((track) => track.id === audioId);
    const next = audioTracks[currentIndex + 1];
    if (next) playAudioTrack(next);
    else setAudioPlaying(false);
  }

  // Songs shown while offline go to the server for CCLI reporting once it can be reached.
  useEffect(() => {
    if (!token || !serverUrl) return;
    const server = { serverUrl, token };
    void flushShownSongs(server);
    const timer = window.setInterval(() => void flushShownSongs(server), 60_000);
    return () => window.clearInterval(timer);
  }, [token, serverUrl]);

  function pushTabletState(tabletState: TabletStageState) {
    if (!token || !serverUrl) return;
    tabletStateRef.current = tabletState;
    if (tabletPushTimer.current !== null) return;
    // Coalesce bursts (typing a quick screen, holding an arrow key) into one
    // request every 150 ms.
    tabletPushTimer.current = window.setTimeout(() => {
      tabletPushTimer.current = null;
      const latest = tabletStateRef.current;
      if (latest) sendTabletState(latest);
    }, 150);
  }

  function sendTabletState(tabletState: TabletStageState) {
    if (!token || !serverUrl) return;
    let base: string;
    try {
      base = normalizeServer(serverUrl);
    } catch {
      return;
    }
    void fetch(`${base}/api/live/${encodeURIComponent(tabletState.serviceId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(tabletState),
      keepalive: true,
    }).catch(() => undefined);
  }

  function openQuickScreen() {
    setQuickTitle('');
    setQuickText('');
    setQuickOpen(true);
  }

  function showQuickScreen() {
    if (!quickText.trim()) {
      setError('Type the quick-screen message first.');
      return;
    }
    if (!outputsOpen) {
      setError('Open an audience output before showing a quick screen.');
      return;
    }
    const slide = quickScreenSlide(quickText);
    setQuickSlide(slide);
    setQuickTitle(quickTitle || 'Quick Screen');
    setBlack(false);
    setQuickOpen(false);
    setError('');
  }

  function clearQuickScreen() {
    setQuickSlide(null);
    setQuickTitle('');
    setVerseCatchUp(null);
  }

  function openOverlay() {
    setOverlayTitle('');
    setOverlayText('');
    setOverlayOpen(true);
  }

  function showOverlay() {
    if (!overlayText.trim()) {
      setError('Type the lower-third message first.');
      return;
    }
    if (!outputsOpen) {
      setError('Open an audience output before showing a lower third.');
      return;
    }
    setOverlay({ title: overlayTitle.trim(), text: overlayText.trim() });
    setBlack(false);
    setOverlayOpen(false);
    setError('');
  }

  function clearOverlay() {
    setOverlay(null);
  }

  useEffect(() => {
    if (!alertText || alertSeconds <= 0) return;
    const timer = window.setTimeout(() => setAlertText(null), alertSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [alertText, alertSeconds]);

  function showAlert(text: string) {
    const value = text.trim();
    if (!value) return;
    if (!outputsOpen) {
      setError('Open an audience output before showing an alert.');
      return;
    }
    setAlertText(value);
    setAlertOpen(false);
    setError('');
  }

  function openTicker() {
    setTickerText(ticker ?? '');
    setTickerOpen(true);
  }

  function showTicker() {
    const text = tickerText.trim();
    if (!text) {
      setTicker(null);
      setTickerOpen(false);
      return;
    }
    if (!outputsOpen) {
      setError('Open an audience output before showing a ticker.');
      return;
    }
    setTicker(text);
    setBlack(false);
    setTickerOpen(false);
    setError('');
  }

  function openLogo() {
    setLogoText(logo && !logo.startsWith('data:image') ? logo : '');
    setLogoOpen(true);
  }

  async function pickLogoImage(file: File | undefined, showAsBug = true) {
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/png');
      try {
        localStorage.setItem('anthem.presenter.logoImage', url);
      } catch {
        // Too large to remember; still show it now.
      }
      setSavedLogoImage(url);
      if (showAsBug) {
        setLogo(url);
        setLogoOpen(false);
      }
    } catch {
      setError('That file could not be read as an image.');
    }
  }

  function showLogo() {
    setLogo(logoText.trim().slice(0, 80) || null);
    setLogoOpen(false);
  }

  function openStageMessage() {
    setStageMessageText(stageMessage ?? '');
    setStageMessageOpen(true);
  }

  function showStageMessage() {
    const text = stageMessageText.trim();
    setStageMessage(text || null);
    setStageMessageOpen(false);
  }

  function changeStageLayout(value: NonNullable<PresentationState['stageLayout']>) {
    setStageLayout(value);
    localStorage.setItem('anthem.presenter.stageLayout', value);
  }

  changeModeRef.current = (next) => changeMode(next);
  async function changeMode(next: 'presentation' | 'editor') {
    if (!api || next === mode) return;
    if (next === 'editor') {
      if (!token) {
        setError('Sign in to edit the service.');
        setServicesOpen(true);
        return;
      }
      setEditorBusy(true);
      try {
        await api.openServiceEditor({
          serverUrl,
          token,
          serviceId: loaded?.snapshot.service.id ?? null,
        });
        setMode('editor');
        setSettingsOpen(false);
        setServicesOpen(false);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'Could not open the service editor.');
        setServicesOpen(true);
      } finally {
        setEditorBusy(false);
      }
      return;
    }
    await api.closeServiceEditor().catch(() => undefined);
    setMode('presentation');
    setSettingsOpen(false);
    setServicesOpen(false);
  }

  async function openEditorRoute(route: string) {
    if (!api || !token) return;
    setEditorBusy(true);
    try {
      await api.openServiceEditor({ serverUrl, token, serviceId: loaded?.snapshot.service.id ?? null, route });
      setMode('editor');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open that page.');
    } finally {
      setEditorBusy(false);
    }
  }

  function togglePreview() {
    setShowPreview((current) => {
      localStorage.setItem('anthem.presenter.preview', current ? '0' : '1');
      return !current;
    });
  }

  useEffect(() => {
    return () => {
      void api?.closeServiceEditor();
    };
  }, [api]);

  function changePresentationLayout(patch: Partial<PresentationLayout>) {
    setPresentationLayout((current) => {
      const next = { ...current, ...patch };
      localStorage.setItem('anthem.presenter.presentationLayout', JSON.stringify(next));
      return next;
    });
  }

  function changeStageConfig(patch: Partial<typeof DEFAULT_STAGE_CONFIG>) {
    setStageConfig((current) => {
      const next = { ...current, ...patch };
      localStorage.setItem('anthem.presenter.stageConfig', JSON.stringify(next));
      return next;
    });
  }

  function toggleOutput(id: number) {
    setOutputIds((current) => {
      const nextValue = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
      localStorage.setItem('anthem.presenter.outputs', JSON.stringify(nextValue));
      if (!nextValue.includes(id)) {
        setCleanOutputIds((clean) => {
          const nextClean = clean.filter((value) => value !== id);
          localStorage.setItem('anthem.presenter.cleanOutputs', JSON.stringify(nextClean));
          return nextClean;
        });
      }
      return nextValue;
    });
  }

  function toggleCleanOutput(id: number) {
    setCleanOutputIds((current) => {
      const nextValue = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
      localStorage.setItem('anthem.presenter.cleanOutputs', JSON.stringify(nextValue));
      return nextValue;
    });
  }

  async function openOutputs() {
    if (outputIds.length === 0) {
      setError('Choose at least one projector or display.');
      return;
    }
    try {
      const count = await api.openOutputs(outputIds, cleanOutputIds, outputProfiles, soundOutputId);
      setOutputsOpen(count > 0);
      if (count === 0) setError('None of the selected displays are connected.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open the audience outputs.');
    }
  }

  async function copyDiagnostics() {
    if (!api) return;
    try {
      const data = await api.getDiagnostics();
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      flash('Diagnostics copied. Paste them into a support message.');
    } catch {
      setError('Could not collect diagnostics.');
    }
  }

  function openProfile(displayId: number) {
    setProfileDisplayId(displayId);
    setProfileDraft(outputProfiles[String(displayId)] ?? DEFAULT_OUTPUT_PROFILE);
  }

  async function saveProfile() {
    if (!api || profileDisplayId === null) return;
    const next = { ...outputProfiles, [String(profileDisplayId)]: profileDraft };
    setOutputProfiles(next);
    localStorage.setItem('anthem.presenter.outputProfiles', JSON.stringify(next));
    setProfileDisplayId(null);
    if (!outputsOpen) return;
    try {
      // Only the output whose profile changed is rebuilt; the others stay on air.
      const count = await api.openOutputs(outputIds, cleanOutputIds, next, soundOutputId);
      setOutputsOpen(count > 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not apply the output profile.');
    }
  }

  function resetProfile() {
    setProfileDraft(DEFAULT_OUTPUT_PROFILE);
  }

  async function openStage() {
    try {
      await api.openStage(stageId, { aspect: stageId !== null ? outputProfiles[String(stageId)]?.aspect ?? 'auto' : 'auto' });
      setStageOpen(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open the stage display.');
    }
  }

  function updateStage(value: string) {
    const nextValue = value ? Number(value) : null;
    setStageId(nextValue);
    if (nextValue) localStorage.setItem('anthem.presenter.stage', String(nextValue));
    else localStorage.removeItem('anthem.presenter.stage');
  }

  const currentSongItem =
    current?.itemType === 'song' ? loaded?.snapshot.items.find((item) => item.id === current.itemId) ?? null : null;
  const currentSongArrangements = currentSongItem
    ? songArrangementsOf(currentSongItem, arrangementOverrides[currentSongItem.id])
    : null;

  const musicControls =
    musicSection || musicPaused ? (
      <div className="music-controls" aria-label="Section music">
        <span className="music-state">
          <Music2 size={14} />
          <span>
            <strong>{musicPaused ? 'Music paused' : nowPlaying?.isPlaying ? 'Playing' : 'Starting music…'}</strong>
            {nowPlaying?.track ? <em>{nowPlaying.track}{nowPlaying.artist ? ` · ${nowPlaying.artist}` : ''}</em> : null}
          </span>
        </span>
        <button type="button" className={`p-button small ${musicPaused ? 'primary' : ''}`} onClick={toggleMusic} disabled={!token || !online}>
          {musicPaused ? 'Resume music' : 'Pause music'}
        </button>
      </div>
    ) : null;

  const liveTools = (
    <>
      {musicControls}
      <button type="button" className={quickSlide ? 'active' : ''} onClick={quickSlide ? clearQuickScreen : openQuickScreen}>
        <Sparkles size={14} /> {quickSlide ? 'Close quick screen' : 'Quick screen'}
      </button>
      {currentSongItem ? (
        <>
          <select
            className="arr-quick"
            value={currentSongArrangements!.activeId}
            onChange={(event) => {
              const target = currentSongArrangements!.list.find((entry) => entry.id === event.target.value);
              if (target) applyArrangement(currentSongItem.id, target.order, target.id, currentSongArrangements!.list);
            }}
            title="Switch this song's arrangement"
          >
            {currentSongArrangements!.list.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <button type="button" onClick={() => setArrangementOpen(true)} title="Change the order of this song">
            <ListOrdered size={14} /> Arrangement
          </button>
        </>
      ) : null}
      {current?.itemType === 'scripture' ? (
        <button type="button" onClick={() => void showNextVerse()} title="Show the next verse (V)">
          <BookOpen size={14} /> Next verse
        </button>
      ) : null}
      <button type="button" className={overlay ? 'active' : ''} onClick={overlay ? clearOverlay : openOverlay}>
        <Captions size={14} /> {overlay ? 'Clear lower third' : 'Lower third'}
      </button>
      <button type="button" className={ticker ? 'active' : ''} onClick={ticker ? () => setTicker(null) : openTicker}>
        <Rss size={14} /> {ticker ? 'Clear ticker' : 'Ticker'}
      </button>
      <button type="button" className={alertText ? 'active' : ''} onClick={alertText ? () => setAlertText(null) : () => { setAlertDraft(''); setAlertOpen(true); }} title="Nursery call or attention banner">
        <Bell size={14} /> {alertText ? 'Clear alert' : 'Alert'}
      </button>
      <button type="button" className={logo ? 'active' : ''} onClick={logo ? () => setLogo(null) : openLogo}>
        <Star size={14} /> {logo ? 'Clear logo' : 'Logo'}
      </button>
      <button type="button" className={stageMessage ? 'active' : ''} onClick={stageMessage ? () => setStageMessage(null) : openStageMessage}>
        <MonitorPlay size={14} /> {stageMessage ? 'Clear stage msg' : 'Stage message'}
      </button>
      <button type="button" onClick={() => setAudienceOpen(true)} title="Audience link and live polls">
        <BarChart3 size={14} /> Audience &amp; polls
      </button>
      {currentHasVideo ? (
        <>
          <button type="button" className={videoPaused ? 'active' : ''} onClick={() => setVideoPaused((value) => !value)} title="Play / pause video (P)">
            {videoPaused ? <Play size={14} /> : <Pause size={14} />} {videoPaused ? 'Play video' : 'Pause video'}
          </button>
          <button
            type="button"
            onClick={() => {
              setVideoPaused(false);
              setVideoRestartKey((value) => value + 1);
            }}
            title="Restart video (R)"
          >
            <RotateCcw size={14} /> Restart video
          </button>
          <button type="button" className={videoLoop ? 'active' : ''} onClick={() => setVideoLoopOverride(!videoLoop)} title="Loop this video">
            <Film size={14} /> {videoLoop ? 'Looping' : 'Plays once'}
          </button>
        </>
      ) : null}
    </>
  );

  const service = loaded?.snapshot.service;
  const serviceReady = loaded?.snapshot.service.status === 'ready';
  const currentResolve = (id: string) => loaded?.assetUrls[id];
  const currentKind = (id: string) => mediaKinds[id];

  return (
    <div
      className={`presenter-shell mode-${mode} ${settingsOpen ? 'settings-open' : ''} ${servicesOpen ? 'services-open' : ''} ${showPreview ? '' : 'preview-hidden'}`}
    >
      <FontFaceStyles faces={fontFaces} />
      <header className="presenter-top">
        <div className="presenter-brand">
          <div className="presenter-mark">A</div>
          <div className="brand-copy">
            <strong>Anthem</strong>
            <span>{mode === 'editor' ? 'Service Editor' : 'Presenter'}</span>
          </div>
          {service ? (
            <select
              className="presenter-service-title"
              value={service.id}
              disabled={live || Boolean(busyService)}
              title={live ? 'Stop live to switch services' : 'Switch service'}
              aria-label="Switch service"
              onChange={(event) => {
                const id = event.target.value;
                if (id === service.id) return;
                // Same flow as the Services drawer: download the latest published version
                // when signed in, otherwise open the copy on this computer.
                const online = services.find((entry) => entry.id === id && entry.publishedVersion);
                if (online && token) void prepareService(online);
                else if (cachedIds.has(id)) void openCached(id);
              }}
            >
              {serviceOptions.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title}
                  {entry.date ? ` · ${formatDate(entry.date)}` : ''}
                  {entry.source === 'cached' ? ' (downloaded)' : ''}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="mode-toggle" role="group" aria-label="Application mode">
          <button
            type="button"
            className={mode === 'presentation' ? 'active' : ''}
            onClick={() => void changeMode('presentation')}
          >
            <MonitorPlay size={14} /> Presentation
          </button>
          <button
            type="button"
            className={mode === 'editor' ? 'active' : ''}
            onClick={() => void changeMode('editor')}
            disabled={editorBusy}
          >
            <Pencil size={14} /> {editorBusy ? 'Opening…' : 'Service Editor'}
          </button>
        </div>

        <div className="top-status">
          <span className={online ? 'connection online' : 'connection'} title={online ? 'Server connected' : 'Offline'}>
            {online ? <Wifi size={13} /> : <WifiOff size={13} />}
          </span>
          <span className={`live-pill ${live && !black && !clear ? 'is-live' : ''}`}>
            <Circle size={8} fill="currentColor" />
            {live && !black && !clear ? 'On air' : black ? 'Black' : clear ? 'Clear' : 'Off air'}
          </span>
        </div>

        <div className="top-actions">
          {mode === 'presentation' ? (
            <>
              <button type="button" className="top-icon-button" title="Services" onClick={() => setServicesOpen(true)}>
                <Server size={16} />
              </button>
              <button
                type="button"
                className={showPreview ? 'top-icon-button active' : 'top-icon-button'}
                title={showPreview ? 'Hide audience preview' : 'Show audience preview'}
                onClick={togglePreview}
              >
                <Monitor size={16} />
              </button>
              {window.anthemSongSelect ? (
                <button type="button" className="top-icon-button" title="SongSelect: add songs from CCLI SongSelect" onClick={() => setSongSelectOpen(true)}>
                  <Music2 size={16} />
                </button>
              ) : null}
              <button type="button" className="top-icon-button" title="Screens: choose what each screen is for" onClick={() => setScreensOpen(true)}>
                <MonitorCog size={16} />
              </button>
              <button type="button" className="top-icon-button" title="Presenter settings" onClick={() => setSettingsOpen(true)}>
                <SlidersHorizontal size={16} />
              </button>
              {live ? (
                <button
                  type="button"
                  className="p-button danger"
                  onClick={() => {
                    setLive(false);
                    setBlack(true);
                    setStartedAt(null);
                  }}
                >
                  <EyeOff size={15} /> Stop
                </button>
              ) : (
                <button type="button" className="p-button primary" onClick={serviceTarget ? startFlow : goLive}>
                  <Play size={15} /> {serviceTarget ? 'Start flow' : 'Go live'}
                </button>
              )}
            </>
          ) : (
            <>
              <nav className="editor-routes" aria-label="Planning sections">
                {loaded ? (
                  <button type="button" onClick={() => void openEditorRoute(`/services/${loaded.snapshot.service.id}`)}>
                    This service
                  </button>
                ) : null}
                <button type="button" onClick={() => void openEditorRoute('/')}>Services</button>
                <button type="button" onClick={() => void openEditorRoute('/songs')}>Songs</button>
                <button type="button" onClick={() => void openEditorRoute('/media')}>Media</button>
                <button type="button" onClick={() => void openEditorRoute('/bible')}>Bible</button>
                <button type="button" onClick={() => void openEditorRoute('/signage')}>Signage</button>
                <button type="button" onClick={() => void openEditorRoute('/stage')}>Stage display</button>
                <button type="button" onClick={() => void openEditorRoute('/users')}>Team</button>
                <button type="button" onClick={() => void openEditorRoute('/settings')}>Settings</button>
              </nav>
              <button type="button" className="p-button ghost" onClick={() => void changeMode('presentation')}>
                <MonitorPlay size={14} /> Back to presentation
              </button>
            </>
          )}
        </div>
      </header>

      {settingsOpen ? <div className="sheet-backdrop" onClick={() => setSettingsOpen(false)} /> : null}
      {servicesOpen ? <div className="sheet-backdrop" onClick={() => setServicesOpen(false)} /> : null}
      {mode === 'editor' ? (
        <div className="editor-mode-placeholder">
          <Loader2 className="spin" size={20} />
          <span>Loading the service editor…</span>
        </div>
      ) : null}

      <div className="presenter-body">
        <aside className="presenter-side">
          <div className="sheet-head">
            <div>
              <span className="p-eyebrow">Booth library</span>
              <h2>Services</h2>
            </div>
            <button type="button" className="p-button ghost small" onClick={() => setServicesOpen(false)}>
              <X size={14} /> Close
            </button>
          </div>
          <div className="side-section">
            <div className="side-title"><Server size={14} /> Server</div>
            <input
              className="p-input"
              value={serverUrl}
              onChange={(event) => setServerUrl(event.target.value)}
              onBlur={() => localStorage.setItem('anthem.presenter.server', normalizeServer(serverUrl))}
              placeholder="http://localhost:3000"
              disabled={Boolean(user)}
            />
            {user ? (
              <div className="signed-in">
                <span><CheckCircle2 size={13} /> {user.email}</span>
                <button type="button" onClick={() => setSignOutConfirmOpen(true)}>Sign out</button>
              </div>
            ) : (
              <form className="login-stack" onSubmit={doLogin}>
                <input
                  className="p-input"
                  type="text"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="Email or username"
                  autoComplete="username"
                  required
                />
                <input
                  className="p-input"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Password"
                  autoComplete="current-password"
                  required
                />
                {twoFactorRequired ? (
                  <input
                    className="p-input"
                    value={twoFactorCode}
                    onChange={(event) => setTwoFactorCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Authenticator code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                  />
                ) : null}
                <button className="p-button primary" type="submit" disabled={loggingIn}>
                  {loggingIn ? <Loader2 className="spin" size={14} /> : <ChevronRight size={14} />}
                  {loggingIn ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            )}
          </div>

          <div className="side-tabs">
            <button type="button" className={tab === 'online' ? 'active' : ''} onClick={() => setTab('online')}>
              Services
            </button>
            <button type="button" className={tab === 'cached' ? 'active' : ''} onClick={() => setTab('cached')}>
              Downloaded
            </button>
          </div>

          <div className="service-scroll">
            {tab === 'online' ? (
              !user ? (
                <p className="side-empty">Sign in to list published services.</p>
              ) : loadingServices ? (
                <p className="side-empty"><Loader2 className="spin" size={14} /> Loading…</p>
              ) : services.length === 0 ? (
                <p className="side-empty">No services yet. Build one in Anthem on the web.</p>
              ) : (
                services.map((item) => (
                  <div className="service-choice" key={item.id}>
                    <div className="service-choice-copy">
                      <strong>{item.title}</strong>
                      <span>
                        {formatDate(item.serviceDate)} · {item.publishedVersion ? `published v${item.publishedVersion}` : 'not published'}
                      </span>
                      {!item.publishedVersion ? <em>Publish in Anthem to make it available</em> : null}
                    </div>
                    <button
                      type="button"
                      className="p-button small"
                      onClick={() => void prepareService(item)}
                      disabled={!item.publishedVersion || busyService === item.id}
                      title={item.publishedVersion ? 'Download the latest published version' : 'Publish this service in Anthem first'}
                    >
                      {busyService === item.id ? <Loader2 className="spin" size={13} /> : <ChevronRight size={13} />}
                      {cachedIds.has(item.id) ? 'Update' : 'Prepare'}
                    </button>
                  </div>
                ))
              )
            ) : cached.length === 0 ? (
              <p className="side-empty">No downloaded services. Use Prepare while connected.</p>
            ) : (
              cached.map((item) => (
                <div className="service-choice" key={item.serviceId}>
                  <div className="service-choice-copy">
                    <strong>{item.title}</strong>
                    <span>{formatDate(item.serviceDate)} · v{item.version}</span>
                    <em>Cached {new Date(item.cachedAt).toLocaleDateString()}</em>
                  </div>
                  <button type="button" className="p-button small" onClick={() => void openCached(item.serviceId)}>
                    Open
                  </button>
                  <button type="button" className="icon-only danger" title="Remove download" onClick={() => void removeCached(item.serviceId)}>
                    <X size={13} />
                  </button>
                </div>
              ))
            )}
          </div>

          {progress ? (
            <div className="sync-box">
              <span>{progress.message}</span>
              {progress.total ? <span>{progress.current ?? 0} / {progress.total}</span> : null}
              <div className="sync-bar"><span style={{ width: progress.total ? `${((progress.current ?? 0) / progress.total) * 100}%` : '20%' }} /></div>
            </div>
          ) : null}

          {error ? <div className="side-error">{error}</div> : null}
          {notice ? <div className="side-notice">{notice}</div> : null}
        </aside>

        <main className="presenter-main">
          {!loaded || !service ? (
            <div className="presenter-welcome">
              <div className="welcome-orbit"><Play size={30} /></div>
              <span className="p-eyebrow">Booth</span>
              <h1>Ready when you are.</h1>
              <p>Choose a prepared service to present, or open the Service Editor to build the plan and design slides.</p>
              <div className="welcome-actions">
                <button type="button" className="p-button primary" onClick={() => setServicesOpen(true)}>
                  <Server size={15} /> Choose service
                </button>
                <button type="button" className="p-button ghost" onClick={() => void changeMode('editor')} disabled={editorBusy}>
                  <Pencil size={15} /> Open Service Editor
                </button>
              </div>
              <div className="welcome-steps">
                <div><strong>01</strong><span>Choose the published service for this booth.</span></div>
                <div><strong>02</strong><span>Set projectors and routing in Settings.</span></div>
                <div><strong>03</strong><span>Go live, or use the Flow workspace to follow the plan.</span></div>
              </div>
            </div>
          ) : (
            <>
              {pendingUpdate ? (
                <div className="update-banner">
                  <div>
                    <RefreshCw size={16} />
                    <strong>Version {pendingUpdate.version} is downloaded.</strong>
                    <span>
                      {live
                        ? 'It will apply automatically when you go off air.'
                        : 'Applying the new version…'}
                    </span>
                  </div>
                  <button type="button" className="p-button small" onClick={applyPendingUpdate}>
                    Apply now
                  </button>
                </div>
              ) : null}
              {keyRequests.length > 0 && window.anthemSongSelect ? (
                <div className="update-banner">
                  <div>
                    <Music2 size={16} />
                    <strong>
                      The band asked for {keyRequests[0]!.songTitle} in {keyRequests[0]!.key}
                      {keyRequests.length > 1 ? ` (+${keyRequests.length - 1} more)` : ''}.
                    </strong>
                    <span>Get it from SongSelect and it appears on their tablets.</span>
                  </div>
                  <button
                    type="button"
                    className="p-button small"
                    onClick={() => {
                      setSongSelectFocus({ songId: keyRequests[0]!.songId, at: Date.now() });
                      setSongSelectOpen(true);
                    }}
                  >
                    Get {keyRequests[0]!.key}
                  </button>
                  <button
                    type="button"
                    className="p-button small ghost"
                    onClick={() => {
                      const request = keyRequests[0]!;
                      setKeyRequests((current) => current.filter((entry) => entry.id !== request.id));
                      void serverRequest(serverUrl, `/api/band/key-requests/${encodeURIComponent(request.id)}`, token, { method: 'DELETE' }).catch(() => undefined);
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
              <div className="presenter-service-head">
                <div>
                  <span className="p-eyebrow">{formatDate(service.serviceDate)}</span>
                  <h1>{service.title}</h1>
                  <p>
                    v{loaded.version} · {slides.length} slides
                    {serviceReady ? ' · Ready' : ''}
                    {lastSyncAt ? ` · synced ${new Date(lastSyncAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}
                  </p>
                </div>
                <div className="service-head-actions">
                  {live ? (
                    <button type="button" className="p-button danger" onClick={() => { setLive(false); setBlack(true); setStartedAt(null); }}>
                      <EyeOff size={15} /> Stop
                    </button>
                  ) : (
                    <button type="button" className="p-button primary" onClick={serviceTarget ? startFlow : goLive}>
                      <Play size={15} /> {serviceTarget ? 'Start flow' : 'Go live'}
                    </button>
                  )}
                  {quickSlide ? (
                    <button type="button" className="p-button" onClick={clearQuickScreen}>
                      <Sparkles size={15} /> Close quick screen
                    </button>
                  ) : null}
                  <button type="button" className={`p-button ${black ? 'primary' : 'ghost'}`} onClick={() => setBlack((value) => !value)}>
                    {black ? <Eye size={15} /> : <EyeOff size={15} />}
                    {black ? 'Show' : 'Black'}
                  </button>
                  <button
                    type="button"
                    className={`p-button ${logoScreen ? 'primary' : 'ghost'}`}
                    onClick={toggleLogoScreen}
                    title="Show the logo screen on the audience output (G)"
                  >
                    <ImageIcon size={15} />
                    {logoScreen ? 'Hide logo' : 'Logo'}
                  </button>
                </div>
              </div>

              {syncError ? (
                <div className="update-banner sync-error-banner">
                  <div>
                    <RefreshCw size={16} />
                    <strong>The latest published version could not be downloaded.</strong>
                    <span>{syncError} The version you have is still ready to present.</span>
                  </div>
                  <button type="button" className="p-button small" onClick={() => setSyncError('')}>
                    Dismiss
                  </button>
                </div>
              ) : null}
              <FlowWorkspace
                slides={slides}
                index={index}
                live={live}
                black={black}
                clear={clear}
                logoScreen={logoScreen}
                logoImage={savedLogoImage}
                logoBackground={logoBackground}
                logoFallback={(logo && !logo.startsWith('data:image') ? logo : '') || service.title || ''}
                onLogoScreen={toggleLogoScreen}
                onCustomizeLogo={() => setLogoScreenOpen(true)}
                countdownTo={countdownTo}
                serviceTitle={service.title}
                resolver={currentResolve}
                kinds={currentKind}
                mediaTrim={mediaTrim}
                showPreview={showPreview}
                onSelect={(value) => {
                  setVerseCatchUp(null);
                  setIndex(value);
                }}
                onPrev={goPrev}
                onNext={goNext}
                onBlack={() => setBlack((value) => !value)}
                onClear={() => setClear((value) => !value)}
                onQuickEdit={quickEditLiveSlide}
                onBackgroundCue={backgroundCueLiveSlide}
                onLightingCue={lightingEnabled ? sendLightingCue : undefined}
                onItemBackground={backgroundForLiveItem}
                describeBackground={describeBackground}
                onTogglePreview={togglePreview}
                liveTools={liveTools}
                screenTransition={presentationLayout.screenTransition}
                screenTransitionDuration={presentationLayout.screenTransitionDuration ?? 500}
                lyricFlow={presentationLayout.lyricFlow}
                onScreenTransitionChange={(patch) => changePresentationLayout(patch)}
              />
            </>
          )}
        </main>

        <aside className="presenter-setup">
          <div className="sheet-head">
            <div>
              <span className="p-eyebrow">Presenter</span>
              <h2>Settings</h2>
            </div>
            <button type="button" className="p-button ghost small" onClick={() => setSettingsOpen(false)}>
              <X size={14} /> Close
            </button>
          </div>
          {user ? (
            <div className="setup-section">
              <div className="side-title">Account</div>
              <p className="setup-hint">
                Signed in as <strong>{user.name}</strong> ({user.email}) on {serverUrl}.
              </p>
              <button type="button" className="p-button ghost" onClick={() => setSignOutConfirmOpen(true)}>
                <LogOut size={14} /> Sign out…
              </button>
            </div>
          ) : null}
          <div className="setup-section">
            <div className="side-title">Live tools</div>
            <p className="setup-hint">Overlays and spontaneous messages that change the audience output immediately.</p>
            <div className="live-tools-grid">
              <button type="button" className="p-button ghost" onClick={openQuickScreen}>
                <Sparkles size={14} /> Quick screen
              </button>
              <button type="button" className="p-button ghost" onClick={() => setAudienceOpen(true)} disabled={!token || !loaded}>
                <BarChart3 size={14} /> Audience &amp; polls
              </button>
              <button type="button" className="p-button ghost" onClick={overlay ? clearOverlay : openOverlay}>
                <Captions size={14} /> {overlay ? 'Clear lower third' : 'Lower third'}
              </button>
              <button type="button" className="p-button ghost" onClick={ticker ? () => setTicker(null) : openTicker}>
                <Rss size={14} /> {ticker ? 'Clear ticker' : 'Ticker'}
              </button>
              <button type="button" className="p-button ghost" onClick={logo ? () => setLogo(null) : openLogo}>
                <Star size={14} /> {logo ? 'Clear logo' : 'Logo'}
              </button>
              <button
                type="button"
                className={stageMessage ? 'p-button ghost active' : 'p-button ghost'}
                onClick={stageMessage ? () => setStageMessage(null) : openStageMessage}
              >
                <MonitorPlay size={14} /> {stageMessage ? 'Clear stage message' : 'Stage message'}
              </button>
            </div>
          </div>
          <div className="setup-section">
            <div className="side-title">Playback & layout</div>
            <p className="setup-hint">Optional overrides for the audience output. Leave off to use each slide's design.</p>
            <label className="field compact-field" title="How long fades and other transitions take. A slide's own setting (in the editor) wins.">
              <span className="field-label">Transition length ({((presentationLayout.defaultDuration ?? 320) / 1000).toFixed(2)}s)</span>
              <input
                type="range"
                min={0}
                max={3000}
                step={50}
                value={presentationLayout.defaultDuration ?? 320}
                onChange={(event) => changePresentationLayout({ defaultDuration: Number(event.target.value) })}
              />
            </label>
            <label className="field compact-field">
              <span className="field-label">Scripture lines per slide</span>
              <select
                value={presentationLayout.scriptureLines ?? 0}
                onChange={(event) => changePresentationLayout({ scriptureLines: Number(event.target.value) || 0 })}
                title="Re-splits every scripture passage into slides of this many lines. It reflows when the text size changes."
              >
                <option value={0}>As designed</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => (
                  <option key={value} value={value}>{value} line{value === 1 ? '' : 's'}</option>
                ))}
              </select>
            </label>
            <label className="toggle-row" title="Scrolling lyrics: the current lyric sits on top, the next verse waits below and glides up when you advance.">
              <span>Lyric scrolling on the audience output</span>
              <input
                type="checkbox"
                checked={Boolean(presentationLayout.lyricScroll)}
                onChange={(event) => changePresentationLayout({ lyricScroll: event.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>Lyric scrolling on the stage display</span>
              <input
                type="checkbox"
                checked={Boolean(presentationLayout.lyricScrollStage)}
                onChange={(event) => changePresentationLayout({ lyricScrollStage: event.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>Override slide layout</span>
              <input
                type="checkbox"
                checked={presentationLayout.enabled}
                onChange={(event) => changePresentationLayout({ enabled: event.target.checked })}
              />
            </label>
            <div className="grid-2">
              <label className="field compact-field">
                <span className="field-label">Transition</span>
                <select
                  value={presentationLayout.transition}
                  onChange={(event) => changePresentationLayout({ transition: event.target.value as PresentationLayout['transition'] })}
                >
                  <option value="per-slide">Per slide</option>
                  <option value="crossfade">Crossfade</option>
                  <option value="cut">Cut</option>
                  <option value="slide-left">Slide left</option>
                  <option value="zoom">Zoom</option>
                </select>
              </label>
              <label className="field compact-field">
                <span className="field-label">Duration ms</span>
                <input
                  className="p-input"
                  type="number"
                  min={0}
                  max={3000}
                  value={presentationLayout.duration}
                  onChange={(event) => changePresentationLayout({ duration: Number(event.target.value) || 0 })}
                />
              </label>
              <label className="field compact-field">
                <span className="field-label">Text size %</span>
                <input
                  className="p-input"
                  type="number"
                  min={50}
                  max={200}
                  value={presentationLayout.fontScale}
                  onChange={(event) => changePresentationLayout({ fontScale: Number(event.target.value) || 100 })}
                />
              </label>
              <label className="field compact-field">
                <span className="field-label">Max lines</span>
                <input
                  className="p-input"
                  type="number"
                  min={0}
                  max={20}
                  value={presentationLayout.maxLines}
                  onChange={(event) => changePresentationLayout({ maxLines: Number(event.target.value) || 0 })}
                  title="0 turns the line clamp off"
                />
              </label>
              <label className="field compact-field">
                <span className="field-label">Vertical</span>
                <select
                  value={presentationLayout.verticalAlign}
                  onChange={(event) => changePresentationLayout({ verticalAlign: event.target.value as PresentationLayout['verticalAlign'] })}
                >
                  <option value="top">Top</option>
                  <option value="middle">Middle</option>
                  <option value="bottom">Bottom</option>
                </select>
              </label>
              <label className="field compact-field">
                <span className="field-label">Horizontal</span>
                <select
                  value={presentationLayout.horizontalAlign}
                  onChange={(event) => changePresentationLayout({ horizontalAlign: event.target.value as PresentationLayout['horizontalAlign'] })}
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
            </div>
            <p className="setup-hint">Max lines clips overflowing text; use the Service Editor text mode or song options for true slide pagination.</p>
            <div className="grid-2">
              <label className="field compact-field">
                <span className="field-label">Loop slide seconds</span>
                <input
                  className="p-input"
                  type="number"
                  min={3}
                  max={120}
                  value={loopSeconds}
                  onChange={(event) => {
                    const value = Math.max(3, Math.min(120, Number(event.target.value) || 9));
                    setLoopSeconds(value);
                    localStorage.setItem('anthem.presenter.loopSeconds', String(value));
                  }}
                  title="How long each pre-service, warm-up, and post-service slide stays up. Videos play to the end."
                />
              </label>
              <label className="toggle-row">
                <span>Next slide when a video ends</span>
                <input
                  type="checkbox"
                  checked={videoAutoAdvance}
                  onChange={(event) => {
                    setVideoAutoAdvance(event.target.checked);
                    localStorage.setItem('anthem.presenter.videoAdvance', event.target.checked ? '1' : '0');
                  }}
                />
              </label>
            </div>
          </div>

          <div className="setup-section">
            <div className="side-title">Screens</div>
            <p className="setup-hint">Choose every display that should show the audience output. Select two for mirrored projectors.</p>
            <button type="button" className="p-button screens-open-button" onClick={() => setScreensOpen(true)}>
              <MonitorCog size={14} /> Set up screens…
            </button>
            <div className="display-list">
              {displays.length === 0 ? <p className="side-empty">No displays detected.</p> : null}
              {displays.map((display) => (
                <label className="display-row" key={display.id}>
                  <input
                    type="checkbox"
                    checked={outputIds.includes(display.id)}
                    onChange={() => toggleOutput(display.id)}
                  />
                  <span className="display-icon"><Monitor size={15} /></span>
                  <span>
                    <strong>{display.label}{display.control ? ' · control' : ''}</strong>
                    <em>{display.width}×{display.height}</em>
                  </span>
                  {outputIds.includes(display.id) ? (
                    <span className="display-actions">
                      <button
                        type="button"
                        className={cleanOutputIds.includes(display.id) ? 'role-chip active' : 'role-chip'}
                        title="Clean feed: hide lower thirds, ticker, and logo on this output"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          toggleCleanOutput(display.id);
                        }}
                      >
                        Clean
                      </button>
                      <button
                        type="button"
                        className={(soundOutputId ?? outputIds[0]) === display.id ? 'role-chip active' : 'role-chip'}
                        title="Sound: this output plays video and audio sound (only one output does, so mirrored projectors don't echo)"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setSoundOutputId(display.id);
                          localStorage.setItem('anthem.presenter.soundOutput', String(display.id));
                        }}
                      >
                        <Volume2 size={11} /> Sound
                      </button>
                      <button
                        type="button"
                        className="profile-chip"
                        title="Output scale, offset, and safe area"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          openProfile(display.id);
                        }}
                      >
                        <SlidersHorizontal size={12} />
                      </button>
                    </span>
                  ) : null}
                </label>
              ))}
            </div>
            <div className="setup-actions">
              <button type="button" className="p-button primary" onClick={() => void openOutputs()}>
                <MonitorPlay size={14} /> Open outputs
              </button>
              <button type="button" className="p-button ghost" onClick={() => void api.closeOutputs()}>
                <Square size={14} /> Close
              </button>
            </div>
            <label className="field compact-field">
              <span className="field-label">Test pattern</span>
              <select value={testPattern ?? ''} onChange={(event) => setTestPattern((event.target.value || null) as typeof testPattern)}>
                <option value="">Off</option>
                <option value="grid">Alignment grid</option>
                <option value="focus">Focus / center</option>
                <option value="color">Color bars</option>
              </select>
            </label>
          </div>

          <div className="setup-section">
            <div className="side-title">Stage</div>
            <p className="setup-hint">Current and next lyrics, clock, and production notes for the team.</p>
            <select
              className="p-input"
              value={stageId ?? ''}
              onChange={(event) => updateStage(event.target.value)}
            >
              <option value="">Window on this screen</option>
              {displays.map((display) => (
                <option value={display.id} key={display.id}>{display.label} ({display.width}×{display.height})</option>
              ))}
            </select>
            <div className="setup-actions">
              <button type="button" className="p-button" onClick={() => void openStage()}>Open stage</button>
              <button type="button" className="p-button ghost" onClick={() => void api.closeStage()}>Close</button>
            </div>
          </div>

          <div className="setup-section">
            <div className="side-title">Audience preview</div>
            <p className="setup-hint">
              For a two-monitor booth: show the audience output, with its transitions, full screen on another monitor
              instead of the small preview. It shows the selected slide even while off air, and never counts as an output.
            </p>
            <select
              className="p-input"
              value={previewMonitorId ?? ''}
              onChange={(event) => {
                const value = event.target.value ? Number(event.target.value) : null;
                setPreviewMonitorId(value);
                try {
                  if (value === null) localStorage.removeItem('anthem.presenter.previewMonitor');
                  else localStorage.setItem('anthem.presenter.previewMonitor', String(value));
                } catch {
                  // Not remembered.
                }
              }}
            >
              <option value="">Window on this screen</option>
              {displays.map((display) => (
                <option value={display.id} key={display.id}>{display.label} ({display.width}×{display.height})</option>
              ))}
            </select>
            <div className="setup-actions">
              <button
                type="button"
                className="p-button"
                onClick={() => {
                  void api?.openPreview(previewMonitorId).then(() => setPreviewWindowOpen(true));
                }}
              >
                {previewWindowOpen ? 'Move / reopen preview' : 'Open preview'}
              </button>
              <button
                type="button"
                className="p-button ghost"
                onClick={() => void api?.closePreview().then(() => setPreviewWindowOpen(false))}
                disabled={!previewWindowOpen}
              >
                Close
              </button>
            </div>
          </div>

          <div className="setup-section">
            <div className="side-title">Team devices</div>
            <p className="setup-hint">
              Stage and remote pages run from this computer over the church network. They keep working without internet.
            </p>
            {webUrls ? (
              <div className="device-links">
                <div>
                  <span>Stage</span>
                  <code>{webUrls.stageUrl}</code>
                  <button
                    type="button"
                    className="icon-only"
                    title="Copy stage URL"
                    onClick={() => void navigator.clipboard.writeText(webUrls.stageUrl).then(() => flash('Stage URL copied.'))}
                  >
                    <Copy size={13} />
                  </button>
                </div>
                <div>
                  <span>Remote</span>
                  <code>{webUrls.remoteUrl}</code>
                  <button
                    type="button"
                    className="icon-only"
                    title="Copy remote URL"
                    onClick={() => void navigator.clipboard.writeText(webUrls.remoteUrl).then(() => flash('Remote URL copied.'))}
                  >
                    <Copy size={13} />
                  </button>
                </div>
                <p className="setup-hint">Access key: {webUrls.key}</p>
              </div>
            ) : (
              <p className="side-empty">Starting the local stage server…</p>
            )}
            <label className="field">
              <span className="field-label">Stage layout</span>
              <select
                className="p-input"
                value={stageLayout}
                onChange={(event) => changeStageLayout(event.target.value as NonNullable<PresentationState['stageLayout']>)}
              >
                <option value="current-next">Current + next</option>
                <option value="current">Current only (large)</option>
                <option value="next">Next only (large)</option>
              </select>
            </label>
            <div className="stage-config">
              <span className="field-label">Stage contents</span>
              <div className="stage-config-grid">
                <label><input type="checkbox" checked={stageConfig.showClock} onChange={(event) => changeStageConfig({ showClock: event.target.checked })} /> Clock</label>
                <label><input type="checkbox" checked={stageConfig.showCountdown} onChange={(event) => changeStageConfig({ showCountdown: event.target.checked })} /> Countdown</label>
                <label><input type="checkbox" checked={stageConfig.showNotes} onChange={(event) => changeStageConfig({ showNotes: event.target.checked })} /> Notes</label>
                <label><input type="checkbox" checked={stageConfig.showChords} onChange={(event) => changeStageConfig({ showChords: event.target.checked })} /> Chords</label>
              </div>
            </div>
            <button type="button" className="p-button ghost" onClick={() => setQrOpen(true)} disabled={!webUrls}>
              Show pairing QR codes
            </button>
          </div>

          <div className="setup-section">
            <div className="side-title">Music</div>
            <p className="setup-hint">
              Play audio from this service's media library. Tracks fade in and out and can loop for pre-service.
            </p>
            {audioTracks.length === 0 ? (
              <p className="side-empty">No audio files in this service.</p>
            ) : (
              <div className="audio-list">
                {audioTracks.map((track) => {
                  const playing = audioId === track.id && audioPlaying;
                  return (
                    <div className={audioId === track.id ? 'audio-row active' : 'audio-row'} key={track.id}>
                      <button
                        type="button"
                        className="audio-play"
                        onClick={() => playAudioTrack(track)}
                        title={playing ? 'Pause' : 'Play'}
                      >
                        {playing ? <Pause size={13} /> : <Play size={13} />}
                      </button>
                      <span title={track.name}>{track.name}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="audio-controls">
              <Volume2 size={13} />
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(audioVolume * 100)}
                onChange={(event) => setAudioVolume(Number(event.target.value) / 100)}
                aria-label="Music volume"
              />
              <label><input type="checkbox" checked={audioLoop} onChange={(event) => setAudioLoop(event.target.checked)} /> Loop</label>
              <label>
                Crossfade
                <select
                  className="audio-crossfade"
                  value={audioCrossfade}
                  onChange={(event) => changeAudioCrossfade(Number(event.target.value))}
                >
                  <option value={0}>Off</option>
                  <option value={0.5}>0.5s</option>
                  <option value={0.7}>0.7s</option>
                  <option value={1}>1s</option>
                  <option value={2}>2s</option>
                  <option value={3}>3s</option>
                </select>
              </label>
              <label title="Lower the music while a video is playing or while the Duck button is held on">
                <input
                  type="checkbox"
                  checked={audioDuckEnabled}
                  onChange={(event) => {
                    setAudioDuckEnabled(event.target.checked);
                    localStorage.setItem('anthem.presenter.audioDuck', event.target.checked ? '1' : '0');
                  }}
                />{' '}
                Auto duck
              </label>
              <button
                type="button"
                className={duckActive ? 'p-button small primary' : 'p-button small ghost'}
                onClick={() => setAudioDucked((current) => !current)}
                disabled={!audioId}
              >
                Duck
              </button>
              <select
                className="audio-crossfade"
                value={audioDuckLevel}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setAudioDuckLevel(value);
                  localStorage.setItem('anthem.presenter.audioDuckLevel', String(value));
                }}
                title="Ducked music level"
              >
                <option value={0.15}>15%</option>
                <option value={0.25}>25%</option>
                <option value={0.35}>35%</option>
                <option value={0.5}>50%</option>
                <option value={0.65}>65%</option>
              </select>
              <button type="button" className="p-button small ghost" onClick={stopAudio} disabled={!audioId}>Stop</button>
            </div>
          </div>

          <div className="setup-section">
            <div className="side-title">Sermon recording</div>
            <p className="setup-hint">
              Record from the booth microphone and upload the audio to the media library as a sermon recording.
            </p>
            <div className="recording-row">
              <button
                type="button"
                className={recording ? 'p-button danger' : 'p-button primary'}
                onClick={() => (recording ? stopRecording() : void startRecording())}
                disabled={recordingBusy}
              >
                {recording ? <Square size={14} /> : <Circle size={14} />}
                {recording ? `Stop · ${String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:${String(recordingSeconds % 60).padStart(2, '0')}` : 'Record sermon'}
              </button>
              {recordingBusy ? <span className="setup-hint">Saving…</span> : null}
            </div>
            <p className="setup-hint">
              Audio is written to this computer every second, so a crash or network drop never loses it. It uploads when the server is reachable.
            </p>
            {pendingRecordings.length > 0 ? (
              <div className="pending-recordings">
                {pendingRecordings.map((item) => (
                  <div className="display-row" key={item.id}>
                    <span>
                      <strong>{new Date(item.createdAt).toLocaleString()}</strong>
                      <em>{(item.size / (1024 * 1024)).toFixed(1)} MB · waiting to upload</em>
                    </span>
                    <span className="display-actions">
                      <button
                        type="button"
                        className="p-button small"
                        onClick={() => void uploadRecording(item.id)}
                        disabled={uploadingRecording === item.id || !token}
                      >
                        {uploadingRecording === item.id ? 'Uploading…' : 'Upload now'}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            <button type="button" className="p-button ghost small" onClick={() => void api.recordingReveal()}>
              Open recordings folder
            </button>
          </div>

          <div className="setup-section">
            <div className="side-title">MIDI control</div>
            <p className="setup-hint">
              Map a MIDI note or control-change to presenter actions.
            </p>
            <label className="toggle-row">
              <span>Enable Web MIDI</span>
              <input
                type="checkbox"
                checked={midiEnabled}
                onChange={(event) => {
                  setMidiEnabled(event.target.checked);
                  localStorage.setItem('anthem.presenter.midi', event.target.checked ? '1' : '0');
                }}
              />
            </label>
            {midiEnabled ? (
              <>
                <label className="field compact-field">
                  <span className="field-label">MIDI input</span>
                  <select
                    value={midiInputId}
                    onChange={(event) => {
                      setMidiInputId(event.target.value);
                      localStorage.setItem('anthem.presenter.midiInput', event.target.value);
                    }}
                  >
                    <option value="">First available</option>
                    {midiInputs.map((input) => (
                      <option value={input.id} key={input.id}>{input.name}</option>
                    ))}
                  </select>
                </label>
                <p className="setup-hint">{midiStatus}</p>
                <div className="midi-map-list">
                  {MIDI_ACTIONS.map(([action, label]) => (
                    <div className="midi-map-row" key={action}>
                      <span>{label}</span>
                      <button
                        type="button"
                        className={midiLearning === action ? 'p-button small primary' : 'p-button small ghost'}
                        onClick={() => setMidiLearning(midiLearning === action ? null : action)}
                      >
                        {midiLearning === action ? 'Listening…' : midiBindings[action] ? 'Relearn' : 'Learn'}
                      </button>
                      <em>{midiBindings[action] ?? '—'}</em>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="p-button small ghost"
                  onClick={() => {
                    setMidiBindings({});
                    localStorage.removeItem('anthem.presenter.midiBindings');
                  }}
                >
                  Clear mappings
                </button>
              </>
            ) : null}
          </div>

          <div className="setup-section">
            <div className="side-title">OSC control input</div>
            <p className="setup-hint">
              Lets a console or Companion send <code>/anthem/next</code>, <code>prev</code>, <code>go</code>, <code>black</code>,{' '}
              <code>stop</code>, <code>clear</code> over UDP. Limit it to known addresses so other devices on the network cannot control the screen.
            </p>
            <label className="toggle-row">
              <span>Listen for OSC</span>
              <input
                type="checkbox"
                checked={oscConfig?.enabled ?? true}
                onChange={(event) =>
                  void api.setOscConfig({ enabled: event.target.checked }).then(setOscConfig)
                }
              />
            </label>
            <div className="grid-2">
              <label className="field compact-field">
                <span className="field-label">UDP port</span>
                <input className="p-input" value={oscPortDraft} onChange={(event) => setOscPortDraft(event.target.value.replace(/\D/g, ''))} />
              </label>
              <label className="field compact-field">
                <span className="field-label">Allowed senders</span>
                <input
                  className="p-input"
                  value={oscHostsDraft}
                  onChange={(event) => setOscHostsDraft(event.target.value)}
                  placeholder="Any (e.g. 192.168.1.40)"
                />
              </label>
            </div>
            <div className="setup-actions">
              <button
                type="button"
                className="p-button small"
                onClick={() =>
                  void api
                    .setOscConfig({
                      port: Number(oscPortDraft) || 9000,
                      allowedHosts: oscHostsDraft.split(/[\s,]+/).filter(Boolean),
                    })
                    .then((config) => {
                      setOscConfig(config);
                      flash(`OSC ${config.enabled ? `listening on UDP ${config.port}` : 'off'}.`);
                    })
                }
              >
                Save OSC settings
              </button>
              <span className="setup-hint">Status: {oscConfig?.status ?? '…'}</span>
            </div>
          </div>

          <div className="setup-section">
            <div className="side-title">NDI® output</div>
            <p className="setup-hint">
              Sends the audience output over the network as an NDI source, for OBS, vMix, Wirecast or a switcher. It works
              with or without a projector open. Needs the free NDI Runtime from{' '}
              <a href="#" onClick={(event) => { event.preventDefault(); void api?.openNdiDownload?.(); }}>ndi.video</a>.
            </p>
            <label className="toggle-row">
              <span>Send NDI</span>
              <input
                type="checkbox"
                checked={ndiStatus?.enabled ?? false}
                disabled={!ndiStatus}
                onChange={(event) => changeNdi({ enabled: event.target.checked })}
              />
            </label>
            <div className="grid-2">
              <label className="field compact-field">
                <span className="field-label">Source name</span>
                <input
                  className="p-input"
                  value={ndiNameDraft}
                  maxLength={63}
                  onChange={(event) => setNdiNameDraft(event.target.value)}
                  onBlur={() => {
                    if (ndiStatus && ndiNameDraft.trim() !== ndiStatus.sourceName) changeNdi({ sourceName: ndiNameDraft });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                  }}
                  placeholder="Anthem"
                />
              </label>
              <label className="field compact-field">
                <span className="field-label">Size and frame rate</span>
                <select
                  value={`${ndiStatus?.resolution ?? '1080p'}@${ndiStatus?.frameRate ?? 30}`}
                  disabled={!ndiStatus}
                  onChange={(event) => {
                    const [resolution, rate] = event.target.value.split('@');
                    changeNdi({ resolution: resolution as NdiConfig['resolution'], frameRate: Number(rate) as NdiConfig['frameRate'] });
                  }}
                >
                  {(['720p', '1080p', '4k'] as const).flatMap((resolution) =>
                    [25, 30, 50, 60].map((rate) => (
                      <option key={`${resolution}@${rate}`} value={`${resolution}@${rate}`}>
                        {resolution === '4k' ? '4K' : resolution} · {rate} fps
                      </option>
                    )),
                  )}
                </select>
              </label>
            </div>
            <label className="toggle-row">
              <span>Clean feed (no logo, ticker or lower third)</span>
              <input
                type="checkbox"
                checked={ndiStatus?.clean ?? false}
                disabled={!ndiStatus}
                onChange={(event) => changeNdi({ clean: event.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>Key + fill (transparent background, for words over a camera)</span>
              <input
                type="checkbox"
                checked={ndiStatus?.alpha ?? false}
                disabled={!ndiStatus}
                onChange={(event) => changeNdi({ alpha: event.target.checked })}
              />
            </label>
            {ndiStatus?.state === 'missing' ? (
              <div className="setup-actions">
                <span className="setup-hint screens-warning">NDI Runtime is not installed on this computer.</span>
                <button type="button" className="p-button small" onClick={() => void api?.openNdiDownload?.()}>
                  Get NDI Runtime
                </button>
                <button type="button" className="p-button small ghost" onClick={() => changeNdi({ enabled: true })}>
                  Try again
                </button>
              </div>
            ) : null}
            <span className="setup-hint">
              Status:{' '}
              {!ndiStatus
                ? '…'
                : ndiStatus.state === 'sending'
                  ? `sending "${ndiStatus.sourceName}" to ${ndiStatus.connections} receiver${ndiStatus.connections === 1 ? '' : 's'}`
                  : ndiStatus.state === 'off'
                    ? 'off'
                    : ndiStatus.message}
              {ndiStatus?.runtimeVersion ? ` · ${ndiStatus.runtimeVersion}` : ''}
            </span>
            <p className="setup-hint">NDI® is a registered trademark of Vizrt NDI AB.</p>
          </div>

          <div className="setup-section">
            <div className="side-title">Lighting (OSC)</div>
            <p className="setup-hint">
              Send cues to a lighting console that accepts OSC. Messages: <code>/anthem/cue</code> with the slide
              index, <code>/anthem/live</code> and <code>/anthem/black</code> with 1/0.
            </p>
            <label className="toggle-row">
              <span>Send lighting cues</span>
              <input
                type="checkbox"
                checked={lightingEnabled}
                onChange={(event) => {
                  setLightingEnabled(event.target.checked);
                  localStorage.setItem('anthem.presenter.lighting', event.target.checked ? '1' : '0');
                }}
              />
            </label>
            {lightingEnabled ? (
              <>
                <div className="grid-2">
                  <label className="field compact-field">
                    <span className="field-label">Host</span>
                    <input
                      className="p-input"
                      value={lightingHost}
                      onChange={(event) => {
                        setLightingHost(event.target.value);
                        localStorage.setItem('anthem.presenter.lightingHost', event.target.value);
                      }}
                    />
                  </label>
                  <label className="field compact-field">
                    <span className="field-label">Port</span>
                    <input
                      className="p-input"
                      type="number"
                      value={lightingPort}
                      onChange={(event) => {
                        const value = Number(event.target.value) || 9999;
                        setLightingPort(value);
                        localStorage.setItem('anthem.presenter.lightingPort', String(value));
                      }}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  className="p-button ghost"
                  onClick={() =>
                    void api.sendOsc({ host: lightingHost, port: lightingPort, address: '/anthem/test', args: [1] }).then((ok) => {
                      flash(ok ? 'OSC test cue sent.' : 'Could not send the OSC cue.');
                    })
                  }
                >
                  Send test cue
                </button>
              </>
            ) : null}
          </div>

          <div className="setup-section">
            <div className="side-title">Troubleshooting</div>
            <p className="setup-hint">
              Copy app, display, and crash-log details for support. The log lives in the presenter data folder.
            </p>
            <button type="button" className="p-button ghost" onClick={() => void copyDiagnostics()}>
              Copy diagnostics
            </button>
          </div>

          <div className="setup-section">
            <div className="side-title">Shortcuts</div>
            <div className="shortcut-list">
              <span><kbd>→</kbd> / <kbd>Space</kbd> next</span>
              <span><kbd>←</kbd> previous</span>
              <span><kbd>B</kbd> black</span>
              <span><kbd>L</kbd> go live</span>
            </div>
            <p className="setup-hint">For stacked projectors, a hardware HDMI splitter is still the most reliable way to keep both images in sync.</p>
          </div>
        </aside>
      </div>

      {audienceOpen && token && loaded ? (
        <AudiencePanel
          serverUrl={serverUrl}
          token={token}
          serviceId={loaded.snapshot.service.id}
          outputsOpen={outputsOpen}
          onClose={() => {
            setAudienceOpen(false);
          }}
          onError={setError}
          onShowSlide={(slide, title) => {
            setQuickSlide(slide);
            setQuickTitle(title);
            if (slide) setBlack(false);
          }}
        />
      ) : null}

      {signOutConfirmOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setSignOutConfirmOpen(false)}>
          <div
            className="quick-modal confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sign-out-confirm-title"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSignOutConfirmOpen(false);
            }}
          >
            <div>
              <span className="p-eyebrow">Account</span>
              <h2 id="sign-out-confirm-title">Are you sure you want to sign out?</h2>
              <p className="setup-hint">
                Downloaded services stay on this computer, but you'll need to sign in again to update services or open
                the Service Editor.
              </p>
            </div>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setSignOutConfirmOpen(false)} autoFocus>
                Cancel
              </button>
              <button
                type="button"
                className="p-button danger"
                onClick={() => {
                  setSignOutConfirmOpen(false);
                  setSettingsOpen(false);
                  doLogout();
                }}
              >
                <LogOut size={14} /> Sign out
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {quickOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setQuickOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">Spontaneous content</span>
              <h2>Quick screen</h2>
              <p className="setup-hint">Put a message on the audience screen immediately, without changing the service plan.</p>
            </div>
            <label className="field">
              <span className="field-label">Label</span>
              <input className="p-input" value={quickTitle} onChange={(event) => setQuickTitle(event.target.value)} placeholder="Announcement" autoFocus />
            </label>
            <label className="field">
              <span className="field-label">Message</span>
              <textarea
                className="p-input"
                value={quickText}
                onChange={(event) => setQuickText(event.target.value)}
                rows={6}
                placeholder="Welcome! Service begins in a few minutes."
              />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setQuickOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={showQuickScreen}>Show on screen</button>
            </div>
          </div>
        </div>
      ) : null}

      {overlayOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setOverlayOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">On-screen overlay</span>
              <h2>Lower third</h2>
              <p className="setup-hint">Show a name, scripture reference, or short message over the current slide.</p>
            </div>
            <label className="field">
              <span className="field-label">Title</span>
              <input className="p-input" value={overlayTitle} onChange={(event) => setOverlayTitle(event.target.value)} placeholder="Pastor name / reference" autoFocus />
            </label>
            <label className="field">
              <span className="field-label">Message</span>
              <textarea className="p-input" value={overlayText} onChange={(event) => setOverlayText(event.target.value)} rows={4} placeholder="Today's speaker: …" />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setOverlayOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={showOverlay}>Show lower third</button>
            </div>
          </div>
        </div>
      ) : null}

      {alertOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setAlertOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">On-screen graphic</span>
              <h2>Alert banner</h2>
              <p className="setup-hint">A banner across the top of the audience screens, for nursery calls and urgent notices. It clears itself.</p>
            </div>
            <div className="logo-picker">
              {['Nursery: please check your phone', 'Please move your vehicle', 'Medical help needed at the back'].map((preset) => (
                <button key={preset} type="button" className="p-button ghost" onClick={() => setAlertDraft(preset)}>{preset}</button>
              ))}
            </div>
            <label className="field">
              <span className="field-label">Message</span>
              <input
                className="p-input"
                value={alertDraft}
                onChange={(event) => setAlertDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') showAlert(alertDraft); }}
                placeholder="Nursery: parents of the child in room 3"
                maxLength={140}
                autoFocus
              />
            </label>
            <label className="field">
              <span className="field-label">Clear after (seconds, 0 = keep until cleared)</span>
              <input className="p-input" type="number" min={0} max={600} value={alertSeconds} onChange={(event) => setAlertSeconds(Math.max(0, Number(event.target.value) || 0))} />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setAlertOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={() => showAlert(alertDraft)}>Show alert</button>
            </div>
          </div>
        </div>
      ) : null}

      {tickerOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setTickerOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">On-screen graphic</span>
              <h2>Scrolling ticker</h2>
              <p className="setup-hint">Show a repeated message along the bottom of the audience screen.</p>
            </div>
            <label className="field">
              <span className="field-label">Ticker message</span>
              <textarea
                className="p-input"
                value={tickerText}
                onChange={(event) => setTickerText(event.target.value)}
                rows={3}
                placeholder="Welcome! Our service begins at 10:30. Please silence your phone."
                autoFocus
              />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setTickerOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={showTicker}>
                {tickerText.trim() ? 'Show ticker' : 'Clear ticker'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {arrangementOpen && currentSongItem && currentSongArrangements ? (
        <div className="quick-backdrop" onMouseDown={() => setArrangementOpen(false)}>
          <div className="quick-modal wide" onMouseDown={(event) => event.stopPropagation()}>
            <ArrangementPanel
              title={currentSongItem.title}
              groups={songGroupsOf(currentSongItem)}
              arrangements={currentSongArrangements.list}
              activeId={currentSongArrangements.activeId}
              order={currentSongArrangements.list.find((entry) => entry.id === currentSongArrangements.activeId)?.order ?? []}
              onApply={(order, id, list) => applyArrangement(currentSongItem.id, order, id, list)}
              onSaveToService={() => void saveArrangementToService(currentSongItem.id)}
              canSave={Boolean(token && serverUrl && arrangementOverrides[currentSongItem.id])}
              saving={arrangementSaving}
            />
            <div className="quick-actions">
              <button type="button" className="p-button primary" onClick={() => setArrangementOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      ) : null}

      {logoScreenOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setLogoScreenOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">Screen controls</span>
              <h2>Customize logo screen</h2>
              <p className="setup-hint">
                A full-screen logo for walk-in, breaks, and the end of service. Without an image it shows the logo
                text or the service name.
              </p>
            </div>
            <div className="logo-screen-preview">
              <LogoScreen
                image={savedLogoImage}
                background={logoBackground}
                fallback={(logo && !logo.startsWith('data:image') ? logo : '') || loaded?.snapshot.service.title || 'Anthem'}
              />
            </div>
            <div className="logo-screen-row">
              <label className="p-button">
                <ImageIcon size={14} /> {savedLogoImage ? 'Replace image' : 'Choose image'}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => {
                    void pickLogoImage(event.target.files?.[0], false);
                    event.target.value = '';
                  }}
                />
              </label>
              {savedLogoImage ? (
                <button type="button" className="p-button ghost" onClick={removeSavedLogoImage}>
                  Remove image
                </button>
              ) : null}
              <label className="logo-screen-row">
                <span className="field-label">Background</span>
                <input
                  type="color"
                  value={logoBackground}
                  onChange={(event) => changeLogoBackground(event.target.value)}
                  aria-label="Logo screen background color"
                />
              </label>
            </div>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setLogoScreenOpen(false)}>Done</button>
              <button
                type="button"
                className="p-button primary"
                onClick={() => {
                  if (!logoScreen) toggleLogoScreen();
                  setLogoScreenOpen(false);
                }}
              >
                Show logo screen
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {logoOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setLogoOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">On-screen graphic</span>
              <h2>Logo screen</h2>
              <p className="setup-hint">Show your church logo full screen. Choose an image (PNG with a transparent background works best), or use a short text mark in the corner instead.</p>
            </div>
            <div className="logo-picker">
              {savedLogoImage ? (
                <button type="button" className="logo-thumb" title="Show saved logo" onClick={() => { setLogo(savedLogoImage); setLogoOpen(false); }}>
                  <img src={savedLogoImage} alt="Saved logo" />
                  <span>Show saved logo</span>
                </button>
              ) : null}
              <label className="p-button primary logo-upload">
                Choose logo image…
                <input type="file" accept="image/*" hidden onChange={(event) => void pickLogoImage(event.target.files?.[0])} />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Or corner text mark</span>
              <input
                className="p-input"
                value={logoText}
                onChange={(event) => setLogoText(event.target.value)}
                placeholder="Anthem Church"
                maxLength={80}
                autoFocus
              />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setLogoOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={showLogo}>Show logo</button>
            </div>
          </div>
        </div>
      ) : null}

      {stageMessageOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setStageMessageOpen(false)}>
          <div className="quick-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">Team only</span>
              <h2>Stage message</h2>
              <p className="setup-hint">Show a note on the stage display and team phones. The audience will not see it.</p>
            </div>
            <label className="field">
              <span className="field-label">Message</span>
              <textarea
                className="p-input"
                value={stageMessageText}
                onChange={(event) => setStageMessageText(event.target.value)}
                rows={3}
                placeholder="Pastor is walking up — hold the next slide."
                autoFocus
              />
            </label>
            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={() => setStageMessageOpen(false)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={showStageMessage}>
                {stageMessageText.trim() ? 'Show on stage' : 'Clear message'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {songSelectOpen ? (
        <SongSelectPanel
          key={songSelectFocus?.at ?? 0}
          onClose={() => {
            setSongSelectOpen(false);
            setSongSelectFocus(null);
          }}
          notify={flash}
          focusSongId={songSelectFocus?.songId ?? null}
        />
      ) : null}

      {screensOpen ? (
        <ScreensPanel
          displays={displays}
          ids={screenIds}
          onApply={(next) => void applyScreenSetup(next)}
          onIdentify={identifyScreens}
          onClose={() => setScreensOpen(false)}
          stageUrl={webUrls?.stageUrl ?? null}
          remoteUrl={webUrls?.remoteUrl ?? null}
          shapes={outputProfiles}
          onShapeChange={(displayId, patch) => void updateScreenShape(displayId, patch)}
          onCopy={(text, what) => {
            void navigator.clipboard.writeText(text).then(
              () => flash(`${what} copied.`),
              () => setError('Could not copy to the clipboard.'),
            );
          }}
        />
      ) : null}

      {profileDisplayId !== null ? (
        <div className="quick-backdrop" onMouseDown={() => setProfileDisplayId(null)}>
          <div className="quick-modal profile-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">Output profile</span>
              <h2>{displays.find((display) => display.id === profileDisplayId)?.label ?? 'Display'}</h2>
              <p className="setup-hint">
                Adjust for projector overscan, then use the safe-area guide to confirm nothing important is clipped. Corner warp replaces scale and offset while it is on.
              </p>
            </div>
            <div className="profile-grid">
              <label className="field">
                <span className="field-label">Scale %</span>
                <input
                  className="p-input"
                  type="number"
                  min={50}
                  max={125}
                  value={profileDraft.scale}
                  onChange={(event) =>
                    setProfileDraft({ ...profileDraft, scale: Number(event.target.value) || 100 })
                  }
                />
              </label>
              <label className="field">
                <span className="field-label">Horizontal offset</span>
                <input
                  className="p-input"
                  type="number"
                  min={-400}
                  max={400}
                  value={profileDraft.offsetX}
                  onChange={(event) =>
                    setProfileDraft({ ...profileDraft, offsetX: Number(event.target.value) || 0 })
                  }
                />
              </label>
              <label className="field">
                <span className="field-label">Vertical offset</span>
                <input
                  className="p-input"
                  type="number"
                  min={-400}
                  max={400}
                  value={profileDraft.offsetY}
                  onChange={(event) =>
                    setProfileDraft({ ...profileDraft, offsetY: Number(event.target.value) || 0 })
                  }
                />
              </label>
              <label className="toggle-row">
                <span>Show safe-area guide</span>
                <input
                  type="checkbox"
                  checked={profileDraft.safeArea}
                  onChange={(event) => setProfileDraft({ ...profileDraft, safeArea: event.target.checked })}
                />
              </label>
            </div>

            <div className="profile-section-title">Color and brightness</div>
            <div className="profile-grid">
              {([
                ['brightness', 'Brightness %', 0, 200],
                ['contrast', 'Contrast %', 0, 200],
                ['saturation', 'Saturation %', 0, 200],
                ['hue', 'Hue °', 0, 360],
              ] as const).map(([key, label, min, max]) => (
                <label className="field" key={key}>
                  <span className="field-label">{label}</span>
                  <input
                    className="p-input"
                    type="number"
                    min={min}
                    max={max}
                    value={profileDraft[key]}
                    onChange={(event) =>
                      setProfileDraft({ ...profileDraft, [key]: Number(event.target.value) || 0 })
                    }
                  />
                </label>
              ))}
              <label className="field">
                <span className="field-label">Tint</span>
                <input
                  type="color"
                  value={profileDraft.tintColor}
                  onChange={(event) => setProfileDraft({ ...profileDraft, tintColor: event.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">Tint strength %</span>
                <input
                  className="p-input"
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round(profileDraft.tintOpacity * 100)}
                  onChange={(event) =>
                    setProfileDraft({ ...profileDraft, tintOpacity: Math.min(1, Math.max(0, Number(event.target.value) / 100)) })
                  }
                />
              </label>
            </div>

            <div className="profile-section-title">Edge blending</div>
            <div className="profile-grid">
              {([
                ['edgeBlendLeft', 'Left %'],
                ['edgeBlendRight', 'Right %'],
                ['edgeBlendTop', 'Top %'],
                ['edgeBlendBottom', 'Bottom %'],
              ] as const).map(([key, label]) => (
                <label className="field" key={key}>
                  <span className="field-label">{label}</span>
                  <input
                    className="p-input"
                    type="number"
                    min={0}
                    max={30}
                    value={profileDraft[key]}
                    onChange={(event) =>
                      setProfileDraft({ ...profileDraft, [key]: Math.min(30, Math.max(0, Number(event.target.value) || 0)) })
                    }
                  />
                </label>
              ))}
            </div>

            <label className="toggle-row">
              <span>Corner warp (keystone)</span>
              <input
                type="checkbox"
                checked={profileDraft.warpEnabled}
                onChange={(event) => setProfileDraft({ ...profileDraft, warpEnabled: event.target.checked })}
              />
            </label>
            {profileDraft.warpEnabled ? (
              <div className="profile-grid warp-grid">
                {([
                  ['warpTopLeftX', 'Top left X'],
                  ['warpTopLeftY', 'Top left Y'],
                  ['warpTopRightX', 'Top right X'],
                  ['warpTopRightY', 'Top right Y'],
                  ['warpBottomRightX', 'Bottom right X'],
                  ['warpBottomRightY', 'Bottom right Y'],
                  ['warpBottomLeftX', 'Bottom left X'],
                  ['warpBottomLeftY', 'Bottom left Y'],
                ] as const).map(([key, label]) => (
                  <label className="field" key={key}>
                    <span className="field-label">{label} %</span>
                    <input
                      className="p-input"
                      type="number"
                      min={-20}
                      max={20}
                      value={profileDraft[key]}
                      onChange={(event) =>
                        setProfileDraft({
                          ...profileDraft,
                          [key]: Math.min(20, Math.max(-20, Number(event.target.value) || 0)),
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            ) : null}

            <div className="quick-actions">
              <button type="button" className="p-button ghost" onClick={resetProfile}>Reset</button>
              <button type="button" className="p-button ghost" onClick={() => setProfileDisplayId(null)}>Cancel</button>
              <button type="button" className="p-button primary" onClick={() => void saveProfile()}>Save profile</button>
            </div>
          </div>
        </div>
      ) : null}

      {qrOpen ? (
        <div className="quick-backdrop" onMouseDown={() => setQrOpen(false)}>
          <div className="quick-modal qr-modal" onMouseDown={(event) => event.stopPropagation()}>
            <div>
              <span className="p-eyebrow">Team devices</span>
              <h2>Scan to join</h2>
              <p className="setup-hint">
                Put these on the same Wi-Fi as this computer. The access key is built into each link.
              </p>
            </div>
            <div className="qr-grid">
              <div className="qr-card">
                <span>Stage display</span>
                {qrImages ? <img src={qrImages.stage} alt="Stage display pairing QR code" /> : <div className="qr-loading">Generating…</div>}
                <code>{webUrls?.stageUrl}</code>
              </div>
              <div className="qr-card">
                <span>Phone remote</span>
                {qrImages ? <img src={qrImages.remote} alt="Phone remote pairing QR code" /> : <div className="qr-loading">Generating…</div>}
                <code>{webUrls?.remoteUrl}</code>
              </div>
            </div>
            <div className="quick-actions">
              <button type="button" className="p-button primary" onClick={() => setQrOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      ) : null}

      <audio ref={audioARef} hidden onEnded={() => handleAudioEnded('a')} />
      <audio ref={audioBRef} hidden onEnded={() => handleAudioEnded('b')} />

      {notice ? <div className="presenter-toast">{notice}</div> : null}
    </div>
  );
}

function readStoredUser(): User | null {
  try {
    const value = localStorage.getItem('anthem.presenter.user');
    if (!value) return null;
    const user = JSON.parse(value) as User;
    return user && typeof user.id === 'string' && typeof user.email === 'string' ? user : null;
  } catch {
    return null;
  }
}

function flattenCached(cache: CachedService): PresenterSlide[] {
  const sectionOrder: Record<ServiceSection, number> = { pre: 0, warmup: 1, service: 2, post: 3 };
  const ordered = cache.snapshot.items
    .slice()
    .sort(
      (a, b) =>
        (sectionOrder[a.section] ?? sectionOrder.service) - (sectionOrder[b.section] ?? sectionOrder.service) ||
        a.position - b.position,
    );
  return resolveSlideBackgrounds(ordered)
    .flatMap((item) =>
      item.slides.map((slide) => ({
        itemId: item.id,
        itemTitle: item.title,
        itemType: item.type,
        itemSection: item.section ?? 'service',
        itemNotes: item.notes,
        itemMeta: item.meta ?? {},
        slide,
      })),
    );
}

/** A spontaneous message slide in the church's default (Midnight) theme, as edited in Settings. */
function quickScreenSlide(text: string): Slide {
  const theme = getTheme('midnight');
  return createSlide('midnight', {
    elements: [
      createTextElement({
        x: 140,
        y: 220,
        width: 1640,
        height: 640,
        text,
        fontSize: 88,
        align: 'center',
        verticalAlign: 'middle',
        color: theme.textColor,
        fontFamily: theme.fontFamily,
      }),
    ],
  });
}

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function chooseAutoService(services: Service[]): Service | null {
  const published = services.filter((service) => Boolean(service.publishedVersion));
  if (published.length === 0) return null;

  // Dates are compared in the booth's local time, not UTC, so an evening
  // service is still "today".
  const today = localDateKey();
  const savedId = localStorage.getItem('anthem.presenter.serviceId');
  const saved = published.find((service) => service.id === savedId);
  // The last-used service wins only while it is still today or upcoming;
  // once its date has passed, move on to the next service automatically.
  if (saved && saved.serviceDate >= today) return saved;

  const upcoming = published
    .filter((service) => service.serviceDate >= today)
    .sort((a, b) => a.serviceDate.localeCompare(b.serviceDate) || a.createdAt.localeCompare(b.createdAt));
  if (upcoming[0]) return upcoming[0];
  if (saved) return saved;

  return published
    .slice()
    .sort((a, b) => b.serviceDate.localeCompare(a.serviceDate) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

interface DisplayDescriptor {
  label: string;
  width: number;
  height: number;
  x: number;
  y: number;
}

function readDisplayDescriptors(): Record<string, DisplayDescriptor> {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.displayDescriptors') ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * The remembered screen setup (which screen is Control, main output, confidence monitor, …), keyed by
 * display id with enough description to find each screen again when Windows renumbers it.
 */
function readScreenSetup(): SavedScreenSetup | null {
  try {
    const raw = localStorage.getItem('anthem.presenter.screenSetup');
    return raw ? parseScreenSetup(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeScreenSetup(setup: SavedScreenSetup) {
  try {
    localStorage.setItem('anthem.presenter.screenSetup', JSON.stringify(setup));
  } catch {
    // Not remembered.
  }
}

/** Before the Screens panel existed: build the setup from the older per-role keys. */
function legacyScreenSetup(ids: ScreenSetupIds, displays: DisplayInfo[]): SavedScreenSetup {
  const descriptors = readDisplayDescriptors();
  const control = displays.find((display) => display.control) ?? displays.find((display) => display.primary) ?? null;
  const setup = saveScreenSetup({ ...ids, controlId: control ? control.id : null }, displays, null);
  // Screens that are not connected right now are described by what was remembered about them.
  const describe = (id: number) => {
    const saved = descriptors[String(id)];
    return saved ? { id, ...saved } : { id, label: '', width: 0, height: 0, x: 0, y: 0 };
  };
  const connected = new Set(displays.map((display) => display.id));
  const missing = (list: number[]) => list.filter((id) => !connected.has(id)).map(describe);
  setup.main.push(...missing(ids.outputIds.filter((id) => !ids.cleanIds.includes(id))));
  setup.clean.push(...missing(ids.cleanIds.filter((id) => ids.outputIds.includes(id))));
  if (ids.stageId !== null && !connected.has(ids.stageId)) setup.stage = describe(ids.stageId);
  if (ids.previewId !== null && !connected.has(ids.previewId)) setup.preview = describe(ids.previewId);
  if (control) setup.control = describeDisplay(control);
  return setup;
}

function readOutputIds(): number[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.outputs') ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((value): value is number => typeof value === 'number') : [];
  } catch {
    return [];
  }
}

function readCleanOutputIds(): number[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.cleanOutputs') ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((value): value is number => typeof value === 'number') : [];
  } catch {
    return [];
  }
}

interface ArrangementOverride {
  id: string;
  order: string[];
  arrangements: SongArrangement[];
}

type SongLikeItem = { slides: Slide[]; meta?: Record<string, unknown> };

/** The labeled groups (Verse 1, Chorus…) of a song item. */
function songGroupsOf(item: SongLikeItem): SongGroup[] {
  const stored = Array.isArray(item.meta?.songGroups) ? (item.meta!.songGroups as SongGroup[]) : [];
  return slideGroups(item.slides, stored.filter((group) => group && typeof group.id === 'string'));
}

/** Saved arrangements of a song item, plus the active one. */
function songArrangementsOf(item: SongLikeItem, override?: ArrangementOverride): { list: SongArrangement[]; activeId: string } {
  if (override) return { list: override.arrangements, activeId: override.id };
  const stored = Array.isArray(item.meta?.arrangements) ? (item.meta!.arrangements as SongArrangement[]) : [];
  const current = currentGroupOrder(item.slides, songGroupsOf(item));
  if (stored.length === 0) return { list: [{ id: 'default', name: 'Default', order: current }], activeId: 'default' };
  const wanted = typeof item.meta?.arrangementId === 'string' ? item.meta.arrangementId : '';
  const activeId = stored.some((entry) => entry.id === wanted) ? wanted : stored[0]!.id;
  return { list: stored.map((entry) => (entry.id === activeId ? { ...entry, order: current } : entry)), activeId };
}

function readPresentationLayout(): PresentationLayout {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.presentationLayout') ?? 'null') as Partial<PresentationLayout> | null;
    return {
      ...DEFAULT_PRESENTATION_LAYOUT,
      ...(parsed ?? {}),
      enabled: Boolean(parsed?.enabled),
      duration: Math.max(0, Math.min(3000, Number(parsed?.duration) || DEFAULT_PRESENTATION_LAYOUT.duration)),
      fontScale: Math.max(50, Math.min(200, Number(parsed?.fontScale) || 100)),
      maxLines: Math.max(0, Math.min(20, Number(parsed?.maxLines) || 0)),
    };
  } catch {
    return DEFAULT_PRESENTATION_LAYOUT;
  }
}

function readStageConfig(): typeof DEFAULT_STAGE_CONFIG {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.stageConfig') ?? '{}') as Record<string, unknown>;
    return {
      showClock: parsed.showClock !== false,
      showCountdown: parsed.showCountdown !== false,
      showNotes: parsed.showNotes !== false,
      showChords: parsed.showChords !== false,
    };
  } catch {
    return DEFAULT_STAGE_CONFIG;
  }
}

function readOutputProfiles(): Record<string, OutputProfile> {
  try {
    const parsed = JSON.parse(localStorage.getItem('anthem.presenter.outputProfiles') ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, OutputProfile> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const profile = value as Record<string, unknown>;
      const numeric = (key: string, fallback: number, min: number, max: number) =>
        typeof profile[key] === 'number' ? Math.min(max, Math.max(min, profile[key])) : fallback;
      result[key] = {
        ...DEFAULT_OUTPUT_PROFILE,
        scale: numeric('scale', 100, 50, 125),
        offsetX: numeric('offsetX', 0, -400, 400),
        offsetY: numeric('offsetY', 0, -400, 400),
        safeArea: Boolean(profile.safeArea),
        brightness: numeric('brightness', 100, 0, 200),
        contrast: numeric('contrast', 100, 0, 200),
        saturation: numeric('saturation', 100, 0, 200),
        hue: numeric('hue', 0, 0, 360),
        tintColor: typeof profile.tintColor === 'string' ? profile.tintColor : '#000000',
        tintOpacity: numeric('tintOpacity', 0, 0, 1),
        edgeBlendLeft: numeric('edgeBlendLeft', 0, 0, 30),
        edgeBlendRight: numeric('edgeBlendRight', 0, 0, 30),
        edgeBlendTop: numeric('edgeBlendTop', 0, 0, 30),
        edgeBlendBottom: numeric('edgeBlendBottom', 0, 0, 30),
        warpEnabled: Boolean(profile.warpEnabled),
        warpTopLeftX: numeric('warpTopLeftX', 0, -20, 20),
        warpTopLeftY: numeric('warpTopLeftY', 0, -20, 20),
        warpTopRightX: numeric('warpTopRightX', 0, -20, 20),
        warpTopRightY: numeric('warpTopRightY', 0, -20, 20),
        warpBottomRightX: numeric('warpBottomRightX', 0, -20, 20),
        warpBottomRightY: numeric('warpBottomRightY', 0, -20, 20),
        warpBottomLeftX: numeric('warpBottomLeftX', 0, -20, 20),
        warpBottomLeftY: numeric('warpBottomLeftY', 0, -20, 20),
      };
    }
    return result;
  } catch {
    return {};
  }
}
