import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MediaKind, PresentationState, ScreenAspect, ScreenFit, Slide } from '@anthem/shared';
import { aspectRatioOf, containBox, isScreenAspect, isScreenFit, lyricFlowText, mainTextElement, mergeLyricFlow, resolveLyricFlowAlign, resolveTemplateVariables, slideText, slideTextAlign } from '@anthem/shared';
import { LyricFlowView, MediaPlaybackProvider, SlideBackgroundView, SlideView, type LyricFlowBlock } from '@anthem/renderer';
import { FontFaceStyles } from './FontFaceStyles';
import { LyricScroll, type LyricBlock } from './LyricScroll';

interface OutputProfile {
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
  aspect: ScreenAspect;
  fit: ScreenFit;
}

const DEFAULT_PROFILE: OutputProfile = {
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

function readProfile(params: URLSearchParams): OutputProfile {
  let parsed: Record<string, unknown> = {};
  try {
    const raw = params.get('profile');
    if (raw) parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const numeric = (key: keyof OutputProfile, fallback: number) =>
    typeof parsed[key] === 'number' && Number.isFinite(parsed[key]) ? (parsed[key] as number) : fallback;
  return {
    scale: Math.min(125, Math.max(50, numeric('scale', (Number(params.get('scale')) || 100)))),
    offsetX: Math.min(400, Math.max(-400, numeric('offsetX', Number(params.get('x')) || 0))),
    offsetY: Math.min(400, Math.max(-400, numeric('offsetY', Number(params.get('y')) || 0))),
    safeArea: params.get('safe') === '1' || parsed.safeArea === true,
    brightness: numeric('brightness', 100),
    contrast: numeric('contrast', 100),
    saturation: numeric('saturation', 100),
    hue: numeric('hue', 0),
    tintColor: typeof parsed.tintColor === 'string' ? parsed.tintColor : '#000000',
    tintOpacity: numeric('tintOpacity', 0),
    edgeBlendLeft: numeric('edgeBlendLeft', 0),
    edgeBlendRight: numeric('edgeBlendRight', 0),
    edgeBlendTop: numeric('edgeBlendTop', 0),
    edgeBlendBottom: numeric('edgeBlendBottom', 0),
    warpEnabled: parsed.warpEnabled === true,
    warpTopLeftX: numeric('warpTopLeftX', 0),
    warpTopLeftY: numeric('warpTopLeftY', 0),
    warpTopRightX: numeric('warpTopRightX', 0),
    warpTopRightY: numeric('warpTopRightY', 0),
    warpBottomRightX: numeric('warpBottomRightX', 0),
    warpBottomRightY: numeric('warpBottomRightY', 0),
    warpBottomLeftX: numeric('warpBottomLeftX', 0),
    warpBottomLeftY: numeric('warpBottomLeftY', 0),
    aspect: isScreenAspect(parsed.aspect) ? parsed.aspect : 'auto',
    fit: isScreenFit(parsed.fit) ? parsed.fit : 'smart',
  };
}

/** Maps the viewport rectangle onto a four-corner quad using a CSS matrix3d homography. */
function warpMatrix(profile: OutputProfile): string | undefined {
  if (!profile.warpEnabled) return undefined;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const point = (xPercent: number, yPercent: number) => ({
    x: (xPercent / 100) * width,
    y: (yPercent / 100) * height,
  });
  const tl = point(profile.warpTopLeftX, profile.warpTopLeftY);
  const tr = point(100 + profile.warpTopRightX, profile.warpTopRightY);
  const br = point(100 + profile.warpBottomRightX, 100 + profile.warpBottomRightY);
  const bl = point(profile.warpBottomLeftX, 100 + profile.warpBottomLeftY);

  const dx1 = tr.x - br.x;
  const dx2 = bl.x - br.x;
  const dx3 = tl.x - tr.x + br.x - bl.x;
  const dy1 = tr.y - br.y;
  const dy2 = bl.y - br.y;
  const dy3 = tl.y - tr.y + br.y - bl.y;
  const den = dx1 * dy2 - dx2 * dy1;
  if (!Number.isFinite(den) || Math.abs(den) < 0.000001) return undefined;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  const a = tr.x - tl.x + g * tr.x;
  const b = bl.x - tl.x + h * bl.x;
  const c = tl.x;
  const d = tr.y - tl.y + g * tr.y;
  const e = bl.y - tl.y + h * bl.y;
  const f = tl.y;

  const m11 = a / width;
  const m12 = b / height;
  const m13 = c;
  const m21 = d / width;
  const m22 = e / height;
  const m23 = f;
  const m31 = g / width;
  const m32 = h / height;

  return `matrix3d(${m11}, ${m21}, 0, ${m31}, ${m12}, ${m22}, 0, ${m32}, 0, 0, 1, 0, ${m13}, ${m23}, 0, 1)`;
}

export function OutputView() {
  const [state, setState] = useState<PresentationState | null>(null);
  const [now, setNow] = useState(() => new Date());
  const params = new URLSearchParams(window.location.search);
  const clean = params.get('clean') === '1';
  // NDI key + fill: the words only, over a transparent frame (slide backgrounds are left out).
  const alpha = params.get('alpha') === '1';
  // Exactly one output window plays sound, so mirrored projectors do not
  // double the audio.
  const withSound = params.get('audio') === '1';
  // Preview mode: the small audience preview (embedded in the control window) and the
  // optional preview monitor. It shows the selected slide even while off air.
  const embedded = params.get('embedded') === '1';
  const previewMode = embedded || params.get('preview') === '1';
  const profile = readProfile(params);
  const safeArea = profile.safeArea;
  const matrix = warpMatrix(profile);
  const profileStyle = matrix
    ? { transform: matrix, transformOrigin: '0 0' }
    : {
        transform: `translate(${profile.offsetX}px, ${profile.offsetY}px) scale(${profile.scale / 100})`,
        transformOrigin: 'center center',
      };
  const filter = [
    profile.brightness !== 100 ? `brightness(${profile.brightness}%)` : '',
    profile.contrast !== 100 ? `contrast(${profile.contrast}%)` : '',
    profile.saturation !== 100 ? `saturate(${profile.saturation}%)` : '',
    profile.hue !== 0 ? `hue-rotate(${profile.hue}deg)` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const outputStyle = { ...profileStyle, filter: filter || undefined };
  // The screen's shape: Auto is the window itself; a chosen ratio is the largest box of that shape.
  // Letterbox draws the 16:9 slide inside it with bars; Smart and Stretch fill it.
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const screenBox = containBox(viewport.width, viewport.height, aspectRatioOf(profile.aspect, viewport.width, viewport.height));
  const slideBox =
    profile.fit === 'letterbox'
      ? (() => {
          const inner = containBox(screenBox.width, screenBox.height, 16 / 9);
          return { ...inner, left: screenBox.left + inner.left, top: screenBox.top + inner.top };
        })()
      : screenBox;
  const slideFit = profile.fit === 'letterbox' ? 'contain' : profile.fit;
  const canvasStyle = {
    position: 'absolute' as const,
    left: slideBox.left,
    top: slideBox.top,
    width: slideBox.width,
    height: slideBox.height,
    overflow: 'hidden',
    // Makes this box the frame for the fixed-position layers inside it (logo, lower third, ticker…).
    transform: 'translateZ(0)',
  };

  useEffect(() => {
    if (!alpha) return;
    document.documentElement.classList.add('output-alpha');
    return () => document.documentElement.classList.remove('output-alpha');
  }, [alpha]);

  useEffect(() => {
    if (embedded) {
      // The control window posts its state into this frame.
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; state?: PresentationState } | null;
        if (data?.type === 'anthem-state' && data.state) setState(data.state);
      };
      window.addEventListener('message', onMessage);
      window.parent?.postMessage({ type: 'anthem-preview-ready' }, '*');
      const timer = window.setInterval(() => setNow(new Date()), 1000);
      return () => {
        window.removeEventListener('message', onMessage);
        window.clearInterval(timer);
      };
    }
    const api = window.anthem;
    if (!api) return;
    const off = api.onPresentationState(setState);
    void api.getState().then((value) => {
      if (value) setState(value);
    });
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, []);

  if (state?.testPattern) {
    return (
      <div className="output-root">
        <TestPattern kind={state.testPattern} />
        {safeArea ? <SafeAreaGuide /> : null}
      </div>
    );
  }

  const quick = state?.quickSlide ?? null;
  // Black always wins: it hides quick screens, Next Verse, and the countdown too.
  // The logo screen comes next: it replaces slides and quick screens until it is turned off.
  const logoScreen = Boolean(state && !state.black && state.logoScreen);
  const slide =
    state && !state.black && !logoScreen
      ? quick ?? (state.live || previewMode ? state.slides[state.index]?.slide ?? null : null)
      : null;
  const resolve = (id: string) => state?.assetUrls[id];
  const kind = (id: string): MediaKind | undefined => state?.mediaKinds?.[id];
  const currentSlide = state?.slides[state.index];
  const layout = state?.layout;
  const contentSlide = state?.clear && slide ? { ...slide, elements: [], footer: undefined } : slide;
  const background = slide?.background;
  const backgroundKey = background
    ? background.type === 'media'
      ? `media:${background.mediaId}:${background.fit}`
      : background.type === 'gradient'
        ? `gradient:${background.angle}:${background.start}:${background.end}`
        : `color:${background.color}`
    : 'none';
  // The operator's Screen controls choice (Transition / Cut / Lyric Flow) wins over everything else.
  // Lyric Flow only changes lyric slides; everything else then uses the normal transition.
  const screenTransition = layout?.screenTransition === 'lyric-flow' ? 'transition' : layout?.screenTransition;
  const effectiveTransition = screenTransition
    ? screenTransition === 'cut'
      ? 'cut'
      : 'fade'
    : layout?.enabled && layout.transition !== 'per-slide'
      ? layout.transition === 'crossfade'
        ? 'fade'
        : layout.transition === 'slide-left'
          ? 'slide'
          : layout.transition
      : slide?.transition ?? 'fade';
  // Screen controls first; then the override layout; then the slide's own duration; then the presenter's default.
  const transitionDuration = screenTransition
    ? screenTransition === 'cut'
      ? 0
      : Math.max(100, Math.min(3000, layout?.screenTransitionDuration ?? 500))
    : layout?.enabled
      ? layout.duration
      : quick
        ? layout?.defaultDuration ?? 320
        : slide?.transitionDuration ?? layout?.defaultDuration ?? 320;
  const backgroundDuration = screenTransition ? transitionDuration : Math.max(transitionDuration, 200);
  const countdownSeconds = state?.countdownTo
    ? Math.max(0, Math.ceil((new Date(state.countdownTo).getTime() - now.getTime()) / 1000))
    : 0;
  const variables = {
    clock: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    service: state?.serviceTitle ?? '',
    item: quick ? 'Quick Screen' : currentSlide?.itemTitle ?? state?.itemTitle ?? '',
    slide: quick?.label ?? currentSlide?.slide.label ?? '',
    index: state ? state.index + 1 : '',
    total: state?.total ?? '',
    countdown:
      countdownSeconds > 0
        ? `${String(Math.floor(countdownSeconds / 60)).padStart(2, '0')}:${String(countdownSeconds % 60).padStart(2, '0')}`
        : '',
  };

  // Lyric Flow: the whole show (Screen controls) or a theme's slides, for song lyrics and scripture.
  const lyricFlow = (() => {
    if (!state || quick || !slide || !currentSlide) return null;
    if (currentSlide.itemType !== 'song' && currentSlide.itemType !== 'scripture') return null;
    if (layout?.screenTransition !== 'lyric-flow' && !currentSlide.slide.lyricFlow) return null;
    const blocks: LyricFlowBlock[] = [];
    let current = 0;
    state.slides.forEach((entry, position) => {
      if (entry.itemId !== currentSlide.itemId) return;
      if (position === state.index) current = blocks.length;
      // Each block keeps its own slide's text styling (as the slide would show it, incl. the
      // presentation layout's font scale and alignment when that is on).
      const element = mainTextElement(entry.slide);
      const styled =
        element && layout?.enabled
          ? { ...element, fontSize: Math.max(6, element.fontSize * (layout.fontScale / 100)), align: layout.horizontalAlign }
          : element;
      blocks.push({ key: String(position), text: resolveTemplateVariables(lyricFlowText(entry.slide), variables), element: styled });
    });
    return {
      blocks,
      current,
      settings: resolveLyricFlowAlign(
        mergeLyricFlow(layout?.lyricFlow, currentSlide.slide.lyricFlow),
        layout?.enabled ? layout.verticalAlign : slideTextAlign(currentSlide.slide),
      ),
    };
  })();

  // Lyric scrolling applies to songs and scripture while no quick screen is up.
  const lyricScroll = (() => {
    if (lyricFlow) return null;
    if (!state || !layout?.lyricScroll || quick || !slide || !currentSlide) return null;
    if (currentSlide.itemType !== 'song' && currentSlide.itemType !== 'scripture') return null;
    const blocks: LyricBlock[] = [];
    let current = 0;
    state.slides.forEach((entry, position) => {
      if (entry.itemId !== currentSlide.itemId) return;
      if (position === state.index) current = blocks.length;
      blocks.push({ key: String(position), text: slideText(entry.slide) });
    });
    const textElement = currentSlide.slide.elements.find((element) => element.type === 'text');
    return {
      blocks,
      current,
      fontFamily: textElement?.type === 'text' ? textElement.fontFamily : undefined,
      color: textElement?.type === 'text' ? textElement.color : undefined,
    };
  })();

  const video = state?.video;
  const playback = {
    audio: withSound,
    loop: video?.loop ?? true,
    paused: video?.paused ?? false,
    restartKey: video?.restartKey ?? 0,
    volume: video?.volume ?? 1,
    onEnded: withSound ? (mediaId: string) => void window.anthem?.videoEnded(mediaId) : undefined,
  };

  return (
    <MediaPlaybackProvider value={playback}>
    <div className={`output-root ${alpha ? 'alpha' : ''}`}>
      {previewMode && !embedded ? (
        <div className={`output-preview-badge ${state?.live && !state.black ? 'on-air' : ''}`}>
          Audience preview · {state?.black ? 'Black' : state?.live ? 'On air' : 'Off air (showing selection)'}
        </div>
      ) : null}
      <FontFaceStyles faces={state?.fontFaces} />
      <div className="output-profile" style={outputStyle}>
        <div className="output-canvas" style={canvasStyle}>
        {slide ? (
          <>
            {/* Keyed on the effective background only: an inherited (carried-over) background,
                including a playing video, stays mounted across slide changes. */}
            {alpha ? null : <BackgroundStack
              backgroundKey={backgroundKey}
              slide={slide}
              cut={effectiveTransition === 'cut'}
              duration={backgroundDuration}
              render={(layerSlide) => (
                <SlideBackgroundView
                  slide={layerSlide}
                  resolveMedia={resolve}
                  resolveMediaKind={kind}
                  preview={false}
                  mediaTrim={state?.mediaTrim}
                />
              )}
            />}
            {lyricFlow ? (
              state?.clear ? null : (
                <LyricFlowView
                  blocks={lyricFlow.blocks}
                  current={lyricFlow.current}
                  settings={lyricFlow.settings}
                  style={{ zIndex: 10 }}
                  fit={slideFit}
                />
              )
            ) : lyricScroll ? (
              // Scrolling lyrics: they glide up; the next verse waits below, smaller and dimmer.
              state?.clear ? null : (
                <LyricScroll
                  blocks={lyricScroll.blocks}
                  current={lyricScroll.current}
                  fontFamily={lyricScroll.fontFamily}
                  color={lyricScroll.color}
                  align={layout?.enabled ? layout.horizontalAlign : 'center'}
                  scale={layout?.enabled ? layout.fontScale / 100 : 1}
                />
              )
            ) : (
              <ContentCrossfade
                contentKey={quick ? `quick-${quick.id}` : `${state?.index}-${slide.id}`}
                duration={screenTransition === 'transition' ? transitionDuration : 0}
              >
                <div
                  className={`output-fade transition-${effectiveTransition}`}
                  style={{ ['--output-transition-duration' as string]: `${transitionDuration}ms` }}
                >
                  <SlideView
                    slide={contentSlide ?? slide}
                    resolveMedia={resolve}
                    resolveMediaKind={kind}
                    variables={variables}
                    mediaTrim={state?.mediaTrim}
                    layout={layout}
                    background="transparent"
                    renderBackground={false}
                    fit={slideFit}
                    animate
                  />
                </div>
              </ContentCrossfade>
            )}
            {state?.logo?.startsWith('data:image') ? (
              <div className="logo-screen"><img src={state.logo} alt="" /></div>
            ) : null}
            {!clean && state?.logo && !state.logo.startsWith('data:image') ? <div className="logo-bug">{state.logo}</div> : null}
            {state?.alert ? <div className="alert-banner" role="alert">{state.alert}</div> : null}
            {!clean && state?.ticker ? (
              <div className="ticker">
                <div className="ticker-track">
                  <span>{state.ticker}</span>
                  <span aria-hidden="true">{state.ticker}</span>
                </div>
              </div>
            ) : null}
            {!clean && state?.overlay ? (
              <div className="lower-third">
                {state.overlay.title ? <strong>{state.overlay.title}</strong> : null}
                <span>{state.overlay.text}</span>
              </div>
            ) : null}
            {state?.countdownTo ? <Countdown target={state.countdownTo} /> : null}
          </>
        ) : alpha ? null : logoScreen ? (
          <LogoScreen
            image={state?.logoImage ?? null}
            background={state?.logoBackground}
            fallback={(state?.logo && !state.logo.startsWith('data:image') ? state.logo : '') || state?.serviceTitle || ''}
          />
        ) : (
          <div className="output-black" />
        )}
        </div>
        {profile.tintOpacity > 0 ? (
          <div
            className="output-tint"
            style={{ background: profile.tintColor, opacity: profile.tintOpacity }}
            aria-hidden="true"
          />
        ) : null}
        <EdgeBlend profile={profile} />
      </div>
      {safeArea ? <SafeAreaGuide /> : null}
    </div>
    </MediaPlaybackProvider>
  );
}

/**
 * The background layers. A background that doesn't change stays the same element (its video
 * keeps playing across slides and items). A new background is added on top, invisible until its
 * picture or first video frame is ready, then fades in over the old one, which is removed after
 * the fade, so a change never shows black in between.
 */
function BackgroundStack({
  backgroundKey,
  slide,
  cut,
  duration,
  render,
}: {
  backgroundKey: string;
  slide: Slide;
  cut: boolean;
  duration: number;
  render: (slide: Slide) => ReactNode;
}) {
  const [layers, setLayers] = useState<Array<{ key: string; slide: Slide; ready: boolean }>>(() => [{ key: backgroundKey, slide, ready: true }]);
  const refs = useRef(new Map<string, HTMLDivElement>());

  // Adjust state while rendering: a new key adds a layer; the same key just updates its slide.
  const top = layers[layers.length - 1]!;
  if (top.key !== backgroundKey) {
    const existing = layers.find((layer) => layer.key === backgroundKey);
    setLayers((current) => [
      // Going back to a background still fading out reuses that element.
      ...current.filter((layer) => layer.key !== backgroundKey),
      existing ? { ...existing, slide, ready: true } : { key: backgroundKey, slide, ready: cut },
    ]);
  } else if (top.slide !== slide) {
    setLayers((current) => current.map((layer) => (layer.key === backgroundKey ? { ...layer, slide } : layer)));
  }

  // Wait for the new top layer's media to have a frame (or 1.5 s at most), then reveal it.
  const pending = layers[layers.length - 1]!;
  useEffect(() => {
    if (pending.ready) return;
    const element = refs.current.get(pending.key);
    let done = false;
    const reveal = () => {
      if (done) return;
      done = true;
      setLayers((current) => current.map((layer) => (layer.key === pending.key ? { ...layer, ready: true } : layer)));
    };
    const video = element?.querySelector('video');
    const image = element?.querySelector('img');
    if (video) {
      if (video.readyState >= 2) reveal();
      else video.addEventListener('loadeddata', reveal, { once: true });
    } else if (image && !image.complete) {
      image.addEventListener('load', reveal, { once: true });
      image.addEventListener('error', reveal, { once: true });
    } else {
      reveal();
    }
    const timer = window.setTimeout(reveal, 1500);
    return () => {
      done = true;
      window.clearTimeout(timer);
      video?.removeEventListener('loadeddata', reveal);
    };
  }, [pending.key, pending.ready]);

  // Once the top layer is showing, drop the ones under it after the fade.
  useEffect(() => {
    if (layers.length < 2 || !layers[layers.length - 1]!.ready) return;
    const keep = layers[layers.length - 1]!.key;
    const timer = window.setTimeout(() => setLayers((current) => current.filter((layer) => layer.key === keep || current[current.length - 1]!.key !== keep)), cut ? 0 : duration + 50);
    return () => window.clearTimeout(timer);
  }, [layers, cut, duration]);

  return (
    <>
      {layers.map((layer, index) => {
        const isTop = index === layers.length - 1;
        return (
          <div
            key={layer.key}
            ref={(node) => {
              if (node) refs.current.set(layer.key, node);
              else refs.current.delete(layer.key);
            }}
            className={`output-background ${cut ? 'transition-cut' : ''} ${isTop && !layer.ready ? 'loading' : ''}`}
            style={{ ['--output-transition-duration' as string]: `${duration}ms` }}
          >
            {render(layer.slide)}
          </div>
        );
      })}
    </>
  );
}

/**
 * Renders the current slide content keyed by contentKey. With a duration, the previous
 * content stays on top of the incoming one and fades out, so the two crossfade.
 */
function ContentCrossfade({
  contentKey,
  duration,
  children,
}: {
  contentKey: string;
  duration: number;
  children: ReactNode;
}) {
  const [shownKey, setShownKey] = useState(contentKey);
  const [outgoing, setOutgoing] = useState<{ key: string; node: ReactNode } | null>(null);
  // The content from the last committed render, i.e. what is on screen right now.
  const committed = useRef<ReactNode>(children);
  useEffect(() => {
    committed.current = children;
  });

  // React's "adjust state while rendering" pattern: when the key changes, the old content becomes outgoing.
  if (shownKey !== contentKey) {
    setShownKey(contentKey);
    setOutgoing(duration > 0 ? { key: shownKey, node: committed.current } : null);
  }

  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(null), duration);
    return () => window.clearTimeout(timer);
  }, [outgoing, duration]);

  return (
    <>
      <div className="output-crossfade-layer" key={contentKey}>{children}</div>
      {outgoing && duration > 0 ? (
        <div
          className="output-crossfade-layer output-crossfade-out"
          key={`out-${outgoing.key}`}
          style={{ ['--output-transition-duration' as string]: `${duration}ms` }}
          aria-hidden="true"
        >
          {outgoing.node}
        </div>
      ) : null}
    </>
  );
}

export function LogoScreen({
  image,
  background,
  fallback,
}: {
  image: string | null;
  background?: string;
  fallback: string;
}) {
  return (
    <div className="output-logo-screen" style={{ background: background || '#000' }}>
      {image ? <img src={image} alt="" draggable={false} /> : <span>{fallback}</span>}
    </div>
  );
}

function EdgeBlend({ profile }: { profile: OutputProfile }) {
  return (
    <div className="edge-blend" aria-hidden="true">
      {profile.edgeBlendLeft > 0 ? (
        <div
          className="edge-blend-side left"
          style={{ width: `${profile.edgeBlendLeft}%`, background: 'linear-gradient(to right, #000, transparent)' }}
        />
      ) : null}
      {profile.edgeBlendRight > 0 ? (
        <div
          className="edge-blend-side right"
          style={{ width: `${profile.edgeBlendRight}%`, background: 'linear-gradient(to left, #000, transparent)' }}
        />
      ) : null}
      {profile.edgeBlendTop > 0 ? (
        <div
          className="edge-blend-side top"
          style={{ height: `${profile.edgeBlendTop}%`, background: 'linear-gradient(to bottom, #000, transparent)' }}
        />
      ) : null}
      {profile.edgeBlendBottom > 0 ? (
        <div
          className="edge-blend-side bottom"
          style={{ height: `${profile.edgeBlendBottom}%`, background: 'linear-gradient(to top, #000, transparent)' }}
        />
      ) : null}
    </div>
  );
}

function SafeAreaGuide() {
  return (
    <div className="safe-area-guide" aria-hidden="true">
      <div className="safe-area-line five" />
      <div className="safe-area-line ten" />
      <span>SAFE AREA</span>
    </div>
  );
}

function Countdown({ target }: { target: string }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, new Date(target).getTime() - Date.now()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemaining(Math.max(0, new Date(target).getTime() - Date.now()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [target]);

  if (remaining <= 0) return null;
  const totalSeconds = Math.ceil(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return (
    <div className="countdown-overlay">
      <span>Service starts in</span>
      <strong>
        {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
      </strong>
    </div>
  );
}

function TestPattern({ kind }: { kind: 'grid' | 'focus' | 'color' }) {
  if (kind === 'color') {
    const bars = ['#ffffff', '#ffff00', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#0000ff'];
    return (
      <div className="test-pattern color">
        <div className="color-bars">
          {bars.map((color) => <span key={color} style={{ background: color }} />)}
        </div>
        <div className="gray-bars">
          {[0, 16, 32, 48, 64, 80, 96, 112, 128, 144, 160, 176, 192, 208, 224, 240, 255].map((value) => (
            <span key={value} style={{ background: `rgb(${value},${value},${value})` }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`test-pattern ${kind}`}>
      <svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid meet" aria-label={`${kind} test pattern`}>
        <rect width="1920" height="1080" fill="#000000" />
        {kind === 'grid' ? (
          <g stroke="#22d3ee" strokeWidth="1" opacity="0.55">
            {Array.from({ length: 15 }, (_, index) => (
              <line key={`v${index}`} x1={index * 128} y1="0" x2={index * 128} y2="1080" />
            ))}
            {Array.from({ length: 9 }, (_, index) => (
              <line key={`h${index}`} x1="0" y1={index * 120} x2="1920" y2={index * 120} />
            ))}
            <rect x="96" y="54" width="1728" height="972" fill="none" stroke="#f0a35e" strokeWidth="3" />
            <line x1="960" y1="0" x2="960" y2="1080" stroke="#f0a35e" strokeWidth="3" />
            <line x1="0" y1="540" x2="1920" y2="540" stroke="#f0a35e" strokeWidth="3" />
          </g>
        ) : (
          <g fill="none" stroke="#f0a35e">
            <circle cx="960" cy="540" r="360" strokeWidth="3" />
            <circle cx="960" cy="540" r="220" strokeWidth="2" />
            <circle cx="960" cy="540" r="80" strokeWidth="2" />
            <line x1="960" y1="140" x2="960" y2="940" stroke="#ffffff" strokeWidth="2" />
            <line x1="440" y1="540" x2="1480" y2="540" stroke="#ffffff" strokeWidth="2" />
            <line x1="880" y1="540" x2="1040" y2="540" stroke="#22d3ee" strokeWidth="6" />
            <line x1="960" y1="460" x2="960" y2="620" stroke="#22d3ee" strokeWidth="6" />
          </g>
        )}
        <text x="960" y="1000" textAnchor="middle" fill="#ffffff" fontFamily="Segoe UI, sans-serif" fontSize="34" letterSpacing="4">
          ANTHEM · {kind === 'grid' ? 'ALIGNMENT GRID' : 'FOCUS / CENTER'}
        </text>
      </svg>
    </div>
  );
}
