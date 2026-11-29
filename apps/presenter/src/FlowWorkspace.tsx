import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Clock,
  Image as ImageIcon,
  ListOrdered,
  LayoutGrid,
  Monitor,
  Music2,
  Rows3,
  Settings2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaKind, PresenterSlide } from '@anthem/shared';
import { BUILT_IN_BACKGROUNDS, DEFAULT_LYRIC_FLOW, groupColor, groupShortLabel, mainTextElement, mergeLyricFlow, slideText, type LyricFlowSettings, type Slide } from '@anthem/shared';
import { SlideView, backgroundMenuEntries, useContextMenu, type BackgroundChoice, type ContextMenuEntry } from '@anthem/renderer';
import { LogoScreen } from './Output';

/** Service sections, in the order and with the names the editor's Plan panel uses. */
const SECTION_CARDS: Array<{ section: 'pre' | 'warmup' | 'service' | 'post'; title: string; icon: ReactNode }> = [
  { section: 'pre', title: 'Pre-Service Loop', icon: <ImageIcon size={13} /> },
  { section: 'warmup', title: 'Pre-Service Countdown', icon: <Clock size={13} /> },
  { section: 'service', title: 'Service', icon: <ListOrdered size={13} /> },
  { section: 'post', title: 'Post-Service Loop', icon: <ImageIcon size={13} /> },
];

const ZOOM_MIN = 140;
const ZOOM_MAX = 520;
const ZOOM_STEP = 40;
const ZOOM_DEFAULT = 220;
const ZOOM_KEY = 'anthem.presenter.slideZoom';

function readZoom(): number {
  try {
    const value = Number(localStorage.getItem(ZOOM_KEY));
    if (Number.isFinite(value) && value >= ZOOM_MIN && value <= ZOOM_MAX) return value;
  } catch {
    // Storage unavailable: use the default size.
  }
  return ZOOM_DEFAULT;
}

type FlowLayout = 'flow' | 'single';
type FlowStyle = 'slides' | 'lyrics';

interface FlowItem {
  itemId: string;
  title: string;
  type: string;
  section: string;
  slides: Array<{ slide: PresenterSlide['slide']; index: number }>;
}

function backgroundKey(background: PresenterSlide['slide']['background'] | undefined): string {
  if (!background) return 'none';
  if (background.type === 'media') return `media:${background.mediaId}:${background.fit}`;
  if (background.type === 'gradient') return `gradient:${background.angle}:${background.start}:${background.end}`;
  return `color:${background.color}`;
}

function withoutElements(slide: PresenterSlide['slide'] | null) {
  if (!slide) return null;
  return { ...slide, elements: [], footer: undefined };
}

export function FlowWorkspace({
  slides,
  index,
  live,
  black,
  clear,
  logoScreen,
  logoImage,
  logoBackground,
  logoFallback,
  serviceTitle,
  countdownTo,
  resolver,
  kinds,
  mediaTrim,
  onSelect,
  onPrev,
  onNext,
  onBlack,
  onClear,
  onLogoScreen,
  onCustomizeLogo,
  onQuickEdit,
  onBackgroundCue,
  onLightingCue,
  onItemBackground,
  describeBackground,
  showPreview,
  onTogglePreview,
  liveTools,
  screenTransition,
  screenTransitionDuration = 500,
  lyricFlow,
  onScreenTransitionChange,
}: {
  slides: PresenterSlide[];
  index: number;
  live: boolean;
  black: boolean;
  clear: boolean;
  logoScreen: boolean;
  logoImage: string | null;
  logoBackground: string;
  logoFallback: string;
  serviceTitle?: string;
  countdownTo?: string | null;
  resolver: (id: string) => string | undefined;
  kinds: (id: string) => MediaKind | undefined;
  mediaTrim?: Record<string, { start: number; end: number }>;
  onSelect: (index: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onBlack: () => void;
  onClear: () => void;
  onLogoScreen: () => void;
  onCustomizeLogo: () => void;
  /** Right-click → Quick edit: fix a word on a slide during the show. */
  onQuickEdit?: (index: number, text: string) => void;
  /** Right-click → Add cue → background (a built-in background id, or null to carry over). */
  onBackgroundCue?: (index: number, mediaId: string | null) => void;
  /** Right-click → send this slide's lighting cue now (only when lighting cues are on). */
  onLightingCue?: (index: number) => void;
  /** Right-click an item → Set background for all slides (a background id). */
  onItemBackground?: (itemId: string, mediaId: string) => void;
  /** Backgrounds this show can display (built-in, or library media in the downloaded show). */
  describeBackground?: (mediaId: string) => BackgroundChoice | null;
  showPreview: boolean;
  onTogglePreview: () => void;
  /** Live tools (quick screen, lower third, Next Verse, video…) always in reach. */
  liveTools?: ReactNode;
  /** Screen controls: 'cut' swaps instantly, 'transition' crossfades. Unset = each slide's own transition. */
  screenTransition?: 'transition' | 'cut' | 'lyric-flow';
  lyricFlow?: Partial<LyricFlowSettings>;
  /** Crossfade length in ms. */
  screenTransitionDuration?: number;
  onScreenTransitionChange?: (patch: {
    screenTransition?: 'transition' | 'cut' | 'lyric-flow';
    screenTransitionDuration?: number;
    lyricFlow?: Partial<LyricFlowSettings>;
  }) => void;
}) {
  const [layout, setLayout] = useState<FlowLayout>(() => {
    const saved = localStorage.getItem('anthem.presenter.flowLayout');
    return saved === 'single' ? 'single' : 'flow';
  });
  const [style, setStyle] = useState<FlowStyle>(() => {
    const saved = localStorage.getItem('anthem.presenter.flowStyle');
    return saved === 'lyrics' ? 'lyrics' : 'slides';
  });
  const [zoom, setZoom] = useState<number>(readZoom);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const openMenu = useContextMenu();
  const [quickEdit, setQuickEdit] = useState<{ index: number; text: string; label: string } | null>(null);

  /** Right-click on a service item: give all its slides one background (recent, built-in). */
  function itemMenu(group: FlowItem): ContextMenuEntry[] {
    const first = group.slides[0]?.index ?? 0;
    return [
      { label: live ? 'Go to this item (on air)' : 'Select this item', onSelect: () => onSelect(first) },
      {
        label: 'Set background for all slides',
        disabled: !onItemBackground || !describeBackground || group.slides.length === 0 || group.type === 'note',
        submenu:
          onItemBackground && describeBackground
            ? backgroundMenuEntries({ describe: describeBackground, builtInThumb: (id) => describeBackground(id)?.thumb, onPick: (choice) => onItemBackground(group.itemId, choice.id) })
            : [],
      },
    ];
  }

  function cueMenu(slideIndex: number, slide: Slide): ContextMenuEntry[] {
    const text = mainTextElement(slide)?.text;
    return [
      { label: live ? 'Go to this slide (on air)' : 'Select this slide', onSelect: () => onSelect(slideIndex) },
      {
        label: 'Quick edit…',
        disabled: !onQuickEdit || text === undefined,
        onSelect: () => setQuickEdit({ index: slideIndex, text: text ?? '', label: slide.label || `Slide ${slideIndex + 1}` }),
      },
      {
        label: 'Add cue',
        submenu: [
          { heading: 'Background' },
          ...(onBackgroundCue && describeBackground ? backgroundMenuEntries({ describe: describeBackground, builtInThumb: (id) => describeBackground(id)?.thumb, onPick: (choice) => onBackgroundCue(slideIndex, choice.id) }) : []),
          { label: 'Carry over the previous background', disabled: !onBackgroundCue, onSelect: () => onBackgroundCue?.(slideIndex, null) },
          'separator',
          { heading: 'Lighting (OSC)' },
          onLightingCue
            ? { label: 'Send this slide\'s lighting cue now', hint: `/anthem/cue ${slideIndex}`, onSelect: () => onLightingCue(slideIndex) }
            : { label: 'Lighting cues are off (Settings → Lighting)', disabled: true },
        ],
      },
      'separator',
      { label: clear ? 'Show lyrics' : 'Clear lyrics', checked: clear, onSelect: onClear },
      { label: logoScreen ? 'Hide logo screen' : 'Logo screen', checked: logoScreen, onSelect: onLogoScreen },
      { label: black ? 'Leave black' : 'Black screen', checked: black, onSelect: onBlack },
    ];
  }

  function changeZoom(value: number) {
    const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(value)));
    setZoom(next);
    try {
      localStorage.setItem(ZOOM_KEY, String(next));
    } catch {
      // Not saved; the size still applies for this session.
    }
  }

  const groups = useMemo(() => {
    const map = new Map<string, FlowItem>();
    slides.forEach((entry, slideIndex) => {
      let group = map.get(entry.itemId);
      if (!group) {
        group = {
          itemId: entry.itemId,
          title: entry.itemTitle,
          type: entry.itemType,
          section: entry.itemSection,
          slides: [],
        };
        map.set(entry.itemId, group);
      }
      group.slides.push({ slide: entry.slide, index: slideIndex });
    });
    return [...map.values()];
  }, [slides]);

  // Background cues: a slide that sets a new background starts a cue; slides after it
  // without their own background carry it forward (resolved upstream by resolveSlideBackgrounds).
  const backgroundCues = useMemo(
    () =>
      slides.map((entry, slideIndex) => {
        if (entry.slide.inheritBackground) return 'inherited' as const;
        const previous = slides[slideIndex - 1];
        return !previous || backgroundKey(previous.slide.background) !== backgroundKey(entry.slide.background)
          ? ('cue' as const)
          : null;
      }),
    [slides],
  );

  const current = slides[index] ?? null;
  const next = slides[index + 1] ?? null;
  const currentItemId = current?.itemId ?? '';
  const activeGroup = groups.find((group) => group.itemId === currentItemId) ?? groups[0] ?? null;
  // Single item shows one item, but every item's deck stays mounted (hidden): switching items
  // then never remounts thumbnails, so their video backgrounds don't reload or flash black.
  const isHiddenGroup = (group: FlowItem) => layout === 'single' && activeGroup !== null && group.itemId !== activeGroup.itemId;
  const currentGroupIndex = groups.findIndex((group) => group.itemId === currentItemId);
  const onAir = live && !black && !logoScreen;

  const now = new Date();
  const countdownSeconds = countdownTo
    ? Math.max(0, Math.ceil((new Date(countdownTo).getTime() - now.getTime()) / 1000))
    : 0;
  const variables = {
    clock: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    service: serviceTitle ?? '',
    item: current?.itemTitle ?? '',
    slide: current?.slide.label ?? '',
    index: index + 1,
    total: slides.length,
    countdown:
      countdownSeconds > 0
        ? `${String(Math.floor(countdownSeconds / 60)).padStart(2, '0')}:${String(countdownSeconds % 60).padStart(2, '0')}`
        : '',
  };

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const active = container.querySelector('[data-flow-active="true"]');
    if (active instanceof HTMLElement) {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [index, layout, style]);

  function chooseLayout(value: FlowLayout) {
    setLayout(value);
    localStorage.setItem('anthem.presenter.flowLayout', value);
  }

  function chooseStyle(value: FlowStyle) {
    setStyle(value);
    localStorage.setItem('anthem.presenter.flowStyle', value);
  }

  function selectGroup(item: FlowItem) {
    const first = item.slides[0];
    if (first) onSelect(first.index);
  }

  const previewSlide = clear ? withoutElements(current?.slide ?? null) : current?.slide ?? null;
  const nextDescription = next
    ? `${next.itemTitle}${next.slide.label ? ` · ${next.slide.label}` : ''}`
    : '';

  return (
    <div className={`cue-layout ${showPreview ? '' : 'cue-layout-wide'}`}>
      <aside className="cue-service-order" aria-label="Service order">
        <div className="cue-eyebrow">Service order</div>
        <nav className="cue-service-list">
          {/* The four service sections as shaded cards, in the editor's order and look. */}
          {SECTION_CARDS.map((card) => {
            const sectionGroups = groups.filter((group) => (group.section ?? 'service') === card.section);
            const holdsLive = sectionGroups.some((group) => group.itemId === currentItemId && onAir);
            return (
              <section
                key={card.section}
                className={`cue-section-card section-${card.section} ${sectionGroups.length === 0 ? 'is-empty' : ''} ${holdsLive ? 'is-live' : ''}`}
                aria-label={card.title}
              >
                <header className="cue-section-card-head">
                  <span className="cue-section-card-icon">{card.icon}</span>
                  <span className="cue-section-card-title">{card.title}</span>
                  {sectionGroups.length > 0 ? <span className="cue-section-card-count">{sectionGroups.length}</span> : null}
                </header>
                {sectionGroups.length === 0 ? (
                  <p className="cue-section-card-empty">{card.section === 'service' ? 'No items' : 'Off or empty'}</p>
                ) : (
                  <div className="cue-section-card-body">
                    {sectionGroups.map((group) => {
                      const groupIndex = groups.indexOf(group);
                      const selected = group.itemId === currentItemId;
                      const groupLive = selected && onAir;
                      return (
                        <button
                          type="button"
                          key={group.itemId}
                          className={`cue-service-item ${selected ? 'selected' : ''}`}
                          onClick={() => selectGroup(group)}
                          onContextMenu={(event) => openMenu(event, () => itemMenu(group))}
                          aria-pressed={selected}
                        >
                          <span className="cue-index">{String(groupIndex + 1).padStart(2, '0')}</span>
                          <span className="cue-item-copy">
                            <strong>{group.title}</strong>
                            <span>{group.type}</span>
                            {groupLive ? <em>● ON AIR</em> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </nav>
      </aside>

      <main className="cue-workspace">
        <div className="cue-workspace-head">
          <div className="cue-workspace-title">
            <h1>{layout === 'flow' ? 'Full service flow' : activeGroup?.title || 'Service'}</h1>
            <p>
              {layout === 'flow'
                ? `${groups.length} items · ${slides.length} slides · ${serviceTitle ?? ''}`
                : `${activeGroup?.type ?? 'Service'} · ${activeGroup?.slides.length ?? 0} sections`}
            </p>
          </div>
          <div className="cue-switches">
            <div className="cue-switch-row">
              <span>Layout</span>
              <div className="cue-segmented" role="group" aria-label="Presentation layout">
                <button type="button" aria-pressed={layout === 'single'} onClick={() => chooseLayout('single')}>
                  Single item
                </button>
                <button type="button" aria-pressed={layout === 'flow'} onClick={() => chooseLayout('flow')}>
                  Flow
                </button>
              </div>
            </div>
            <div className="cue-switch-row">
              <span>View</span>
              <div className="cue-segmented" role="group" aria-label="Slide representation">
                <button type="button" aria-pressed={style === 'slides'} onClick={() => chooseStyle('slides')}>
                  <LayoutGrid size={13} /> Slides
                </button>
                <button type="button" aria-pressed={style === 'lyrics'} onClick={() => chooseStyle('lyrics')}>
                  <Rows3 size={13} /> Lyrics
                </button>
              </div>
            </div>
            {style === 'slides' ? (
              <div className="cue-switch-row">
                <span>Size</span>
                <div className="cue-zoom" role="group" aria-label="Slide preview size">
                  <button
                    type="button"
                    onClick={() => changeZoom(zoom - ZOOM_STEP)}
                    disabled={zoom <= ZOOM_MIN}
                    title="Smaller previews"
                    aria-label="Zoom out"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <input
                    type="range"
                    min={ZOOM_MIN}
                    max={ZOOM_MAX}
                    step={10}
                    value={zoom}
                    onChange={(event) => changeZoom(Number(event.target.value))}
                    onDoubleClick={() => changeZoom(ZOOM_DEFAULT)}
                    aria-label="Slide preview size"
                    title="Drag to resize previews. Double-click to reset."
                  />
                  <button
                    type="button"
                    onClick={() => changeZoom(zoom + ZOOM_STEP)}
                    disabled={zoom >= ZOOM_MAX}
                    title="Larger previews"
                    aria-label="Zoom in"
                  >
                    <ZoomIn size={14} />
                  </button>
                  <output>{Math.round((zoom / ZOOM_DEFAULT) * 100)}%</output>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="cue-helper">
          {layout === 'flow'
            ? `Flow + ${style === 'slides' ? 'slides' : 'lyrics'}: the next item follows the current one. Next advances across the whole service.`
            : `Single item + ${style === 'slides' ? 'slides' : 'lyrics'}: browse one item at a time. Use the service order to switch.`}
        </div>

        <div className="cue-deck-scroll" ref={scrollRef}>
          {groups.map((group) => {
            const selectedGroup = group.itemId === currentItemId;
            const groupOnAir = selectedGroup && onAir;
            return (
              <section
                className={`cue-song-group ${groupOnAir ? 'on-air' : ''} ${selectedGroup ? 'selected' : ''}`}
                key={group.itemId}
                hidden={isHiddenGroup(group)}
              >
                <div className="cue-song-head">
                  <span className="cue-song-number">
                    {String(groups.indexOf(group) + 1).padStart(2, '0')}
                  </span>
                  <span className="cue-song-name">{group.title}</span>
                  {groupOnAir ? (
                    <span className="cue-on-air">● ON AIR</span>
                  ) : (
                    <span className="cue-song-type">{group.type}</span>
                  )}
                </div>

                {style === 'slides' ? (
                  <div className="cue-slide-grid" style={{ ['--cue-slide-size' as string]: `${zoom}px` }}>
                    {group.slides.map((entry) => {
                      const active = entry.index === index;
                      return (
                        <button
                          type="button"
                          key={`${group.itemId}-${entry.slide.id}`}
                          className={`cue-slide ${active ? 'active' : ''}`}
                          data-flow-active={active ? 'true' : 'false'}
                          onClick={() => onSelect(entry.index)}
                          onContextMenu={(event) => openMenu(event, () => cueMenu(entry.index, entry.slide))}
                          aria-label={`Show ${group.title}: ${entry.slide.label}`}
                        >
                          {/* The section label sits above the slide: pastel by section kind for songs. */}
                          <span className="cue-slide-head">
                            <span
                              className={group.type === 'song' && entry.slide.label ? 'cue-section-tag has-color' : 'cue-section-tag'}
                              style={group.type === 'song' && entry.slide.label ? { ['--section-color' as string]: groupColor(entry.slide.label) } : undefined}
                            >
                              {group.type === 'song' && entry.slide.label ? <b>{groupShortLabel(entry.slide.label.replace(/\s*\(cont\.\)\s*$/i, ''))}</b> : null}
                              {entry.slide.label || `Slide ${entry.index + 1}`}
                            </span>
                          </span>
                          <span className="cue-slide-screen">
                            <span className="cue-slide-words">
                              <SlideView
                                slide={entry.slide}
                                resolveMedia={resolver}
                                resolveMediaKind={kinds}
                                mediaTrim={mediaTrim}
                                preview
                                variables={{ ...variables, item: group.title, slide: entry.slide.label }}
                              />
                            </span>
                          </span>
                          <span className="cue-slide-foot">
                            <span />
                            {backgroundCues[entry.index] === 'inherited' ? (
                              <span className="cue-bg-tag inherited" title="Background carried over from an earlier slide">
                                ↳ BG
                              </span>
                            ) : backgroundCues[entry.index] === 'cue' ? (
                              <span className="cue-bg-tag" title="Sets the background for this and following slides">
                                BG
                              </span>
                            ) : null}
                            <span>{active ? (onAir ? '● LIVE' : '● SELECTED') : entry.index + 1}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="cue-lyric-list">
                    {group.slides.map((entry) => {
                      const active = entry.index === index;
                      return (
                        <button
                          type="button"
                          key={`${group.itemId}-${entry.slide.id}`}
                          className={`cue-lyric-row ${active ? 'active' : ''}`}
                          onContextMenu={(event) => openMenu(event, () => cueMenu(entry.index, entry.slide))}
                          data-flow-active={active ? 'true' : 'false'}
                          onClick={() => onSelect(entry.index)}
                        >
                          <span
                            className={group.type === 'song' && entry.slide.label ? 'cue-lyric-label has-color' : 'cue-lyric-label'}
                            style={group.type === 'song' && entry.slide.label ? { ['--section-color' as string]: groupColor(entry.slide.label) } : undefined}
                          >
                            {group.type === 'song' && entry.slide.label ? <b>{groupShortLabel(entry.slide.label.replace(/\s*\(cont\.\)\s*$/i, ''))}</b> : null}
                            {entry.slide.label || `Slide ${entry.index + 1}`}
                          </span>
                          <span className="cue-lyric-text">{slideText(entry.slide) || '—'}</span>
                          <span className="cue-lyric-flag">{active ? (onAir ? '● LIVE' : '● SELECTED') : ''}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {!showPreview ? (
          <div className="cue-compact-controls">
            <button type="button" onClick={onPrev} disabled={index === 0}>
              <ArrowLeft size={16} /> Previous
            </button>
            <span className="cue-compact-now">
              <strong>{current?.itemTitle ?? 'Service'}</strong>
              <em>{current?.slide.label || `${index + 1} of ${slides.length}`}</em>
            </span>
            <button type="button" className="primary" onClick={onNext} disabled={index >= slides.length - 1}>
              Next <ArrowRight size={16} />
            </button>
            <button type="button" className={black ? 'active' : ''} onClick={onBlack} title="Black screen">
              {black ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
            <button type="button" className={clear ? 'active' : ''} onClick={onClear} title="Clear lyrics">
              Clear
            </button>
            <button type="button" className={logoScreen ? 'active' : ''} onClick={onLogoScreen} title="Logo screen">
              <ImageIcon size={16} /> Logo
            </button>
            <button type="button" onClick={onTogglePreview} title="Show audience preview">
              <Monitor size={16} /> Preview
            </button>
          </div>
        ) : null}
        {!showPreview && liveTools ? <div className="cue-live-tools compact">{liveTools}</div> : null}
      </main>

      {showPreview ? (
        <aside className="cue-output-panel" aria-label="Audience output controls">
          <div className="cue-output-heading">
            <span className="cue-eyebrow">Audience preview</span>
            <span className={`cue-live-dot ${onAir ? 'on' : ''}`} />
          </div>
          <div className={`cue-output-screen ${black ? 'black' : ''} ${clear ? 'clear' : ''}`}>
            {/* The real audience output in a frame, so the preview shows the same transitions. */}
            <iframe
              className="cue-output-frame"
              data-anthem-preview
              title="Audience preview"
              src={`${window.location.pathname}?mode=output&embedded=1`}
              tabIndex={-1}
            />
          </div>
          <div className="cue-output-name">{clear ? 'Lyrics cleared' : current?.itemTitle || 'Service'}</div>
          <div className="cue-output-meta">
            {current?.slide.label || '—'} · {index + 1} of {slides.length}
            {black ? ' · Black screen' : logoScreen ? ' · Logo screen' : clear ? ' · Clean background' : ''}
          </div>
          <div className="cue-nav-buttons">
            <button type="button" onClick={onPrev} disabled={index === 0}>
              ← Previous
            </button>
            <button type="button" className="primary" onClick={onNext} disabled={index >= slides.length - 1}>
              Next →
            </button>
          </div>
          <div className="cue-coming-next">
            {nextDescription ? (
              <><strong>Coming next:</strong> {nextDescription}</>
            ) : (
              <><strong>End of service</strong></>
            )}
          </div>
          <div className="cue-rule" />
          <div className="cue-eyebrow">Screen controls</div>
          <div className="cue-quick-actions">
            <button type="button" className={black ? 'active' : ''} onClick={onBlack}>
              <span className="cue-quick-icon">{black ? '◻' : '◼'}</span>
              <span>{black ? 'Restore screen' : 'Black screen'}</span>
            </button>
            <button type="button" className={clear ? 'active' : ''} onClick={onClear}>
              <span className="cue-quick-icon">▤</span>
              <span>{clear ? 'Restore lyrics' : 'Clear lyrics'}</span>
            </button>
            <button type="button" className={logoScreen ? 'active' : ''} onClick={onLogoScreen}>
              <span className="cue-quick-icon"><ImageIcon size={20} /></span>
              <span>{logoScreen ? 'Hide logo' : 'Logo screen'}</span>
            </button>
          </div>
          {onScreenTransitionChange ? (
            <div className="cue-transition-control">
              <div className="cue-switch-row">
                <span>Slide change</span>
                <div className="cue-segmented" role="group" aria-label="Slide change">
                  <button
                    type="button"
                    aria-pressed={screenTransition === 'transition'}
                    onClick={() => onScreenTransitionChange({ screenTransition: 'transition' })}
                    title="Crossfade between slides"
                  >
                    Transition
                  </button>
                  <button
                    type="button"
                    aria-pressed={screenTransition === 'cut'}
                    onClick={() => onScreenTransitionChange({ screenTransition: 'cut' })}
                    title="Swap slides instantly"
                  >
                    Cut
                  </button>
                  <button
                    type="button"
                    aria-pressed={screenTransition === 'lyric-flow'}
                    onClick={() => onScreenTransitionChange({ screenTransition: 'lyric-flow' })}
                    title="Lyrics: current lines on top, the next lines waiting below; advancing flows them up. Other slides crossfade."
                  >
                    Lyric Flow
                  </button>
                </div>
              </div>
              {screenTransition === 'lyric-flow' ? (
                <LyricFlowControls value={lyricFlow} onChange={(patch) => onScreenTransitionChange({ lyricFlow: { ...lyricFlow, ...patch } })} />
              ) : null}
              {screenTransition === 'transition' ? (
                <label className="cue-transition-duration">
                  <input
                    type="range"
                    min={0.1}
                    max={3}
                    step={0.1}
                    value={Math.round(screenTransitionDuration / 100) / 10}
                    onChange={(event) =>
                      onScreenTransitionChange({ screenTransitionDuration: Math.round(Number(event.target.value) * 1000) })
                    }
                    aria-label="Transition duration in seconds"
                  />
                  <output>{(screenTransitionDuration / 1000).toFixed(1)} s</output>
                </label>
              ) : !screenTransition ? (
                <p className="cue-transition-hint">Using each slide's own transition. Pick one to override.</p>
              ) : null}
            </div>
          ) : null}
          <button type="button" className="cue-logo-customize" onClick={onCustomizeLogo}>
            <Settings2 size={12} /> Customize logo screen
          </button>
          {liveTools ? (
            <>
              <div className="cue-rule" />
              <div className="cue-eyebrow">Live tools</div>
              <div className="cue-live-tools">{liveTools}</div>
            </>
          ) : null}
          <button type="button" className="cue-hide-preview" onClick={onTogglePreview}>
            <Monitor size={13} /> {showPreview ? 'Hide preview' : 'Show preview'}
          </button>
          <div className="cue-shortcuts">
            <strong>Keyboard shortcuts</strong>
            <span><kbd>←</kbd> <kbd>→</kbd> Previous / next</span>
            <span><kbd>B</kbd> Black screen</span>
            <span><kbd>C</kbd> Clear lyrics</span>
            <span><kbd>G</kbd> Logo screen</span>
            <span><kbd>Esc</kbd> Restore screen</span>
            <span><kbd>L</kbd> Go live · <kbd>Q</kbd> Quick screen · <kbd>V</kbd> Next verse</span>
            <span><kbd>P</kbd> Play/pause video · <kbd>R</kbd> Restart video</span>
            <span><Music2 size={12} /> {current?.itemType === 'song' ? 'Song item' : current?.itemType || 'Service'}</span>
          </div>
        </aside>
      ) : null}
      {quickEdit ? (
        <div className="cue-quick-edit" role="dialog" aria-label={`Quick edit ${quickEdit.label}`}>
          <strong>Quick edit · {quickEdit.label}</strong>
          <textarea
            value={quickEdit.text}
            autoFocus
            rows={Math.min(10, Math.max(3, quickEdit.text.split(String.fromCharCode(10)).length + 1))}
            onChange={(event) => setQuickEdit({ ...quickEdit, text: event.target.value })}
            onKeyDown={(event) => {
              // Keep the show's keyboard shortcuts (B, C, G, arrows…) out of the text box.
              event.stopPropagation();
              if (event.key === 'Escape') setQuickEdit(null);
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                onQuickEdit?.(quickEdit.index, quickEdit.text);
                setQuickEdit(null);
              }
            }}
            aria-label="Slide text"
          />
          <div className="cue-quick-edit-actions">
            <span>Ctrl+Enter saves · Esc cancels</span>
            <button type="button" className="p-button ghost" onClick={() => setQuickEdit(null)}>Cancel</button>
            <button
              type="button"
              className="p-button primary"
              onClick={() => {
                onQuickEdit?.(quickEdit.index, quickEdit.text);
                setQuickEdit(null);
              }}
            >
              Save
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Lyric Flow settings for the whole show (Screen controls). */
function LyricFlowControls({
  value,
  onChange,
}: {
  value?: Partial<LyricFlowSettings>;
  onChange: (patch: Partial<LyricFlowSettings>) => void;
}) {
  const settings = mergeLyricFlow(value);
  return (
    <details className="lyric-flow-controls">
      <summary>Lyric Flow settings</summary>
      <p className="lyric-flow-note">Fonts, sizes, colors and position come from each slide (its template or text box).</p>
      <div className="lyric-flow-grid">
        <label>
          Upcoming size ({Math.round(settings.upcomingScale * 100)}%)
          <input type="range" min={0.3} max={1} step={0.05} value={settings.upcomingScale} onChange={(event) => onChange({ upcomingScale: Number(event.target.value) })} />
        </label>
        <label>
          Upcoming opacity ({Math.round(settings.upcomingOpacity * 100)}%)
          <input type="range" min={0} max={1} step={0.05} value={settings.upcomingOpacity} onChange={(event) => onChange({ upcomingOpacity: Number(event.target.value) })} />
        </label>
        <label>
          Upcoming lines shown
          <select value={settings.upcomingLines} onChange={(event) => onChange({ upcomingLines: Number(event.target.value) })}>
            <option value={0}>None</option>
            <option value={1}>1</option>
            <option value={2}>2</option>
          </select>
        </label>
        <label>
          Spacing ({settings.gap}px)
          <input type="range" min={0} max={200} step={4} value={settings.gap} onChange={(event) => onChange({ gap: Number(event.target.value) })} />
        </label>
        <label>
          Duration ({(settings.duration / 1000).toFixed(2)} s)
          <input type="range" min={0} max={2000} step={50} value={settings.duration} onChange={(event) => onChange({ duration: Number(event.target.value) })} />
        </label>
        <label>
          Easing
          <select value={settings.easing} onChange={(event) => onChange({ easing: event.target.value as LyricFlowSettings['easing'] })}>
            <option value="ease-in-out">Ease in and out</option>
            <option value="ease-out">Ease out</option>
            <option value="ease-in">Ease in</option>
            <option value="linear">Linear</option>
          </select>
        </label>
        <label>
          Vertical
          <select value={settings.verticalAlign} onChange={(event) => onChange({ verticalAlign: event.target.value as LyricFlowSettings['verticalAlign'] })}>
            <option value="follow">Follow slide</option>
            <option value="top">Top</option>
            <option value="middle">Middle</option>
            <option value="bottom">Bottom</option>
          </select>
        </label>
        <button type="button" className="lyric-flow-reset" onClick={() => onChange({ ...DEFAULT_LYRIC_FLOW })}>
          Defaults
        </button>
      </div>
    </details>
  );
}
