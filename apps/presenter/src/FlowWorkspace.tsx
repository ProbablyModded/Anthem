import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Image as ImageIcon,
  LayoutGrid,
  Monitor,
  Music2,
  Rows3,
  Settings2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { MediaKind, PresenterSlide } from '@anthem/shared';
import { groupColor, slideText } from '@anthem/shared';
import { SlideView } from '@anthem/renderer';
import { LogoScreen } from './Output';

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
  showPreview,
  onTogglePreview,
  liveTools,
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
  showPreview: boolean;
  onTogglePreview: () => void;
  /** Live tools (quick screen, lower third, Next Verse, video…) always in reach. */
  liveTools?: ReactNode;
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

  const current = slides[index] ?? null;
  const next = slides[index + 1] ?? null;
  const currentItemId = current?.itemId ?? '';
  const activeGroup = groups.find((group) => group.itemId === currentItemId) ?? groups[0] ?? null;
  const visibleGroups = layout === 'single' && activeGroup ? [activeGroup] : groups;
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
          {groups.map((group, groupIndex) => {
            const selected = group.itemId === currentItemId;
            const groupLive = group.itemId === currentItemId && onAir;
            return (
              <button
                type="button"
                key={group.itemId}
                className={`cue-service-item ${selected ? 'selected' : ''}`}
                onClick={() => selectGroup(group)}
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
        </nav>
        <div className="cue-side-note">
          Select an item to browse. Clicking a slide takes it to the audience output. Settings holds screen routing and
          booth tools.
        </div>
      </aside>

      <main className="cue-workspace">
        <div className="cue-workspace-head">
          <div>
            <div className="cue-eyebrow">Presentation workspace</div>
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
          {visibleGroups.map((group) => {
            const selectedGroup = group.itemId === currentItemId;
            const groupOnAir = selectedGroup && onAir;
            return (
              <section
                className={`cue-song-group ${groupOnAir ? 'on-air' : ''} ${selectedGroup ? 'selected' : ''}`}
                key={group.itemId}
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
                          aria-label={`Show ${group.title}: ${entry.slide.label}`}
                        >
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
                          <span
                            className="cue-slide-foot"
                            style={group.type === 'song' && entry.slide.label ? { boxShadow: `inset 4px 0 0 ${groupColor(entry.slide.label.replace(/\s*\(cont\.\)\s*$/i, ''))}` } : undefined}
                          >
                            <span>{entry.slide.label || `Slide ${entry.index + 1}`}</span>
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
                          data-flow-active={active ? 'true' : 'false'}
                          onClick={() => onSelect(entry.index)}
                        >
                          <span className="cue-lyric-label">{entry.slide.label || `Slide ${entry.index + 1}`}</span>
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
    </div>
  );
}
