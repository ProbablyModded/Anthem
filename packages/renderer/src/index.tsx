import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import type {
  MediaKind,
  PresentationLayout,
  Slide,
  SlideElement,
  TemplateVariables,
  TextElement,
} from '@anthem/shared';
import { SLIDE_HEIGHT, SLIDE_WIDTH, anchorBox, positionSectionLabel, resolveTemplateVariables, smartCanvas } from '@anthem/shared';

export type MediaResolver = (mediaId: string) => string | undefined;
export type MediaKindResolver = (mediaId: string) => MediaKind | undefined;

/**
 * Playback rules for video/audio media inside slides. The presenter output
 * provides this so exactly one output window plays sound, videos can play once
 * or loop, and the operator can pause/restart them. Without a provider, video
 * stays muted and looping (editor, thumbnails, signage) and slide audio plays
 * unless the view is a preview.
 */
export interface MediaPlayback {
  /** true: this surface plays sound; false: silent; undefined: legacy default. */
  audio?: boolean;
  volume: number;
  loop: boolean;
  paused: boolean;
  restartKey: number;
  onEnded?: (mediaId: string) => void;
}

const DEFAULT_PLAYBACK: MediaPlayback = { volume: 1, loop: true, paused: false, restartKey: 0 };

export const MediaPlaybackContext = createContext<MediaPlayback>(DEFAULT_PLAYBACK);

export function MediaPlaybackProvider({ value, children }: { value: Partial<MediaPlayback>; children: ReactNode }) {
  return <MediaPlaybackContext.Provider value={{ ...DEFAULT_PLAYBACK, ...value }}>{children}</MediaPlaybackContext.Provider>;
}

function usePlaybackControl(
  ref: RefObject<HTMLMediaElement | null>,
  mediaId: string,
  playback: MediaPlayback,
  enabled: boolean,
  trimStart = 0,
) {
  const { paused, restartKey, volume, onEnded, loop } = playback;
  const first = useRef(true);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    element.volume = Math.max(0, Math.min(1, volume));
    // React only applies `muted` on mount, so enforce it on the element too.
    if (element instanceof HTMLVideoElement) element.muted = playback.audio !== true;
  }, [ref, enabled, volume, playback.audio]);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    if (paused) element.pause();
    else void element.play().catch(() => undefined);
  }, [ref, enabled, paused]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const element = ref.current;
    if (!element || !enabled) return;
    element.currentTime = Math.max(0, trimStart);
    if (!paused) void element.play().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restartKey]);
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled || loop || !onEnded) return;
    const handler = () => onEnded(mediaId);
    element.addEventListener('ended', handler);
    return () => element.removeEventListener('ended', handler);
  }, [ref, enabled, loop, onEnded, mediaId]);
}

interface SlideViewProps {
  slide: Slide;
  resolveMedia?: MediaResolver;
  resolveMediaKind?: MediaKindResolver;
  className?: string;
  style?: CSSProperties;
  background?: string;
  preview?: boolean;
  animate?: boolean;
  showWarnings?: boolean;
  variables?: TemplateVariables;
  mediaTrim?: Record<string, { start: number; end: number }>;
  renderBackground?: boolean;
  layout?: PresentationLayout;
  /**
   * How the 16:9 slide fills a box of another shape. contain (default): letterboxed as designed.
   * smart: the slide canvas takes the box's shape and each element keeps its relative place at the
   * same size (see anchorBox). stretch: stretched to fill.
   */
  fit?: 'contain' | 'smart' | 'stretch';
}

function animationStyle(element: SlideElement, animate?: boolean): CSSProperties {
  const animation = element.animation;
  if (!animate || !animation || animation.type === 'none') return {};
  return {
    animation: `anthem-${animation.type} ${animation.duration}ms ease-out ${animation.delay}ms both`,
    ['--anthem-final-opacity' as string]: String(element.opacity),
  } as CSSProperties;
}

function AnimationKeyframes() {
  return (
    <style>
      {`
        @keyframes anthem-fade { from { opacity: 0; } to { opacity: var(--anthem-final-opacity, 1); } }
        @keyframes anthem-slide-up { from { opacity: 0; translate: 0 60px; } to { opacity: var(--anthem-final-opacity, 1); translate: 0 0; } }
        @keyframes anthem-slide-down { from { opacity: 0; translate: 0 -60px; } to { opacity: var(--anthem-final-opacity, 1); translate: 0 0; } }
        @keyframes anthem-slide-left { from { opacity: 0; translate: 60px 0; } to { opacity: var(--anthem-final-opacity, 1); translate: 0 0; } }
        @keyframes anthem-slide-right { from { opacity: 0; translate: -60px 0; } to { opacity: var(--anthem-final-opacity, 1); translate: 0 0; } }
        @keyframes anthem-zoom { from { opacity: 0; scale: .85; } to { opacity: var(--anthem-final-opacity, 1); scale: 1; } }
      `}
    </style>
  );
}

function useContainerSize(ref: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}

function parseKeyColor(value: string | undefined): { r: number; g: number; b: number } | null {
  if (!value || value === 'transparent') return null;
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const number = Number.parseInt(hex[1]!, 16);
    return { r: (number >> 16) & 255, g: (number >> 8) & 255, b: number & 255 };
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(value);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return null;
}

function crossOriginFor(url: string): 'anonymous' | undefined {
  try {
    const absolute = new URL(url, window.location.href);
    return absolute.origin === window.location.origin ? undefined : 'anonymous';
  } catch {
    return undefined;
  }
}

function applyChromaKey(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
  tolerance: number,
): void {
  if (width <= 0 || height <= 0) return;
  const scale = Math.min(1, 1280 / width);
  const drawWidth = Math.max(1, Math.round(width * scale));
  const drawHeight = Math.max(1, Math.round(height * scale));
  if (canvas.width !== drawWidth) canvas.width = drawWidth;
  if (canvas.height !== drawHeight) canvas.height = drawHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  context.clearRect(0, 0, drawWidth, drawHeight);
  context.drawImage(source, 0, 0, drawWidth, drawHeight);
  const frame = context.getImageData(0, 0, drawWidth, drawHeight);
  const data = frame.data;
  const threshold = (tolerance / 100) * 441.67;
  const soft = Math.max(12, threshold * 0.35);
  for (let index = 0; index < data.length; index += 4) {
    const dr = data[index]! - color.r;
    const dg = data[index + 1]! - color.g;
    const db = data[index + 2]! - color.b;
    const distance = Math.sqrt(dr * dr + dg * dg + db * db);
    if (distance <= threshold) {
      data[index + 3] = 0;
    } else if (distance < threshold + soft) {
      data[index + 3] = Math.round(((distance - threshold) / soft) * data[index + 3]!);
    }
  }
  context.putImageData(frame, 0, 0);
}

function KeyedImage({
  url,
  base,
  keyColor,
  keyTolerance,
}: {
  url: string;
  base: CSSProperties;
  keyColor: string;
  keyTolerance: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const color = parseKeyColor(keyColor);
    if (!color || keyTolerance <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const image = new Image();
    const crossOrigin = crossOriginFor(url);
    if (crossOrigin) image.crossOrigin = crossOrigin;
    image.onload = () => applyChromaKey(canvas, image, image.naturalWidth, image.naturalHeight, color, keyTolerance);
    image.src = url;
    return () => {
      image.onload = null;
    };
  }, [url, keyColor, keyTolerance]);
  return <canvas ref={canvasRef} style={base} />;
}

function KeyedVideo({
  url,
  base,
  keyColor,
  keyTolerance,
  trim,
  mediaId,
}: {
  url: string;
  base: CSSProperties;
  keyColor: string;
  keyTolerance: number;
  trim?: { start: number; end: number };
  mediaId: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playback = useContext(MediaPlaybackContext);
  const withSound = playback.audio === true;
  usePlaybackControl(videoRef, mediaId, playback, true, trim?.start ?? 0);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const color = parseKeyColor(keyColor);
    if (!video || !canvas || !color || keyTolerance <= 0) return;
    let cancelled = false;
    let frameRequest = 0;
    let raf = 0;
    const draw = () => {
      if (cancelled) return;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        applyChromaKey(canvas, video, video.videoWidth, video.videoHeight, color, keyTolerance);
      }
    };
    const schedule = () => {
      if (cancelled) return;
      draw();
      const withCallback = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (callback: () => void) => number;
      };
      if (withCallback.requestVideoFrameCallback) {
        frameRequest = withCallback.requestVideoFrameCallback(schedule);
      } else {
        raf = requestAnimationFrame(schedule);
      }
    };
    const start = Math.max(0, trim?.start ?? 0);
    const end = Math.max(0, trim?.end ?? 0);
    const onLoaded = () => {
      if (start > 0) video.currentTime = start;
      void video.play().catch(() => undefined);
      schedule();
    };
    const onTimeUpdate = () => {
      if (end > 0 && video.currentTime >= end) {
        if (video.loop) {
          video.currentTime = start;
          void video.play().catch(() => undefined);
        } else {
          video.pause();
          video.dispatchEvent(new Event('ended'));
        }
      }
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('timeupdate', onTimeUpdate);
    if (video.readyState >= 2) onLoaded();
    return () => {
      cancelled = true;
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('timeupdate', onTimeUpdate);
      if (frameRequest) {
        (video as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }).cancelVideoFrameCallback?.(
          frameRequest,
        );
      }
      if (raf) cancelAnimationFrame(raf);
    };
  }, [url, keyColor, keyTolerance, trim?.start, trim?.end]);

  return (
    <>
      <video
        ref={videoRef}
        src={url}
        crossOrigin={crossOriginFor(url)}
        autoPlay={!playback.paused}
        loop={playback.loop}
        muted={!withSound}
        playsInline
        preload="auto"
        style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
      />
      <canvas ref={canvasRef} style={base} />
    </>
  );
}

/**
 * Still frames of video backgrounds for previews (thumbnails, filmstrips, cue decks), by URL.
 * The first preview of a video grabs one frame; every later preview (another slide, another item,
 * a remount) shows that frame at once, so previews never flash black and don't hold a decoder.
 */
const previewFrames = new Map<string, string>();
const previewFrameListeners = new Map<string, Set<() => void>>();

function PreviewVideo({ url, style }: { url: string; style: CSSProperties }) {
  const [frame, setFrame] = useState(() => previewFrames.get(url) ?? null);
  useEffect(() => {
    setFrame(previewFrames.get(url) ?? null);
    const listeners = previewFrameListeners.get(url) ?? new Set();
    const update = () => setFrame(previewFrames.get(url) ?? null);
    listeners.add(update);
    previewFrameListeners.set(url, listeners);
    return () => {
      listeners.delete(update);
    };
  }, [url]);
  if (frame) return <img src={frame} alt="" style={style} draggable={false} />;
  return (
    <video
      key={url}
      src={url}
      style={style}
      muted
      playsInline
      preload="auto"
      crossOrigin={crossOriginFor(url)}
      onLoadedData={(event) => {
        const video = event.currentTarget;
        // Grab a frame a moment in (the very first frame of a loop is often dark).
        if (video.currentTime === 0 && video.duration > 1) {
          video.currentTime = Math.min(1, video.duration / 4);
          return;
        }
        captureFrame(video, url);
      }}
      onSeeked={(event) => captureFrame(event.currentTarget, url)}
    />
  );
}

function captureFrame(video: HTMLVideoElement, url: string) {
  if (previewFrames.has(url) || !video.videoWidth) return;
  try {
    const width = Math.min(640, video.videoWidth);
    const height = Math.round((width / video.videoWidth) * video.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(video, 0, 0, width, height);
    previewFrames.set(url, canvas.toDataURL('image/jpeg', 0.82));
    for (const listener of previewFrameListeners.get(url) ?? []) listener();
  } catch {
    // A video from another origin without CORS can't be captured; it keeps playing as a video.
  }
}

function MediaLayer({
  mediaId,
  fit,
  resolveMedia,
  resolveMediaKind,
  preview,
  style,
  trim,
  keyColor,
  keyTolerance,
}: {
  mediaId: string;
  fit: 'cover' | 'contain';
  resolveMedia?: MediaResolver;
  resolveMediaKind?: MediaKindResolver;
  preview?: boolean;
  style?: CSSProperties;
  trim?: { start: number; end: number };
  keyColor?: string;
  keyTolerance?: number;
}) {
  const url = resolveMedia?.(mediaId);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playback = useContext(MediaPlaybackContext);
  const kindForControl = resolveMediaKind?.(mediaId);
  usePlaybackControl(videoRef, mediaId, playback, !preview && kindForControl === 'video', trim?.start ?? 0);
  usePlaybackControl(audioRef, mediaId, playback, !preview && kindForControl === 'audio', trim?.start ?? 0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !trim) return;
    const start = Math.max(0, trim.start);
    const end = Math.max(0, trim.end);
    const applyStart = () => {
      if (start > 0 && Math.abs(video.currentTime - start) > 0.35) video.currentTime = start;
    };
    const onTimeUpdate = () => {
      if (end > 0 && video.currentTime >= end) {
        if (video.loop) {
          video.currentTime = start;
          void video.play().catch(() => undefined);
        } else {
          video.pause();
          video.dispatchEvent(new Event('ended'));
        }
      }
    };
    video.addEventListener('loadedmetadata', applyStart);
    video.addEventListener('timeupdate', onTimeUpdate);
    if (video.readyState >= 1) applyStart();
    return () => {
      video.removeEventListener('loadedmetadata', applyStart);
      video.removeEventListener('timeupdate', onTimeUpdate);
    };
  }, [trim?.start, trim?.end]);
  const kind = resolveMediaKind?.(mediaId);
  const base: CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: fit,
    ...style,
  };

  if (!url) {
    return (
      <div
        style={{
          ...base,
          display: 'grid',
          placeItems: 'center',
          background: '#111827',
          color: '#64748b',
          fontSize: 28,
          fontFamily: '"Segoe UI", system-ui, sans-serif',
        }}
      >
        Missing media
      </div>
    );
  }

  if (kind === 'video') {
    if (parseKeyColor(keyColor) && (keyTolerance ?? 0) > 0) {
      return (
        <KeyedVideo
          url={url}
          base={base}
          keyColor={keyColor ?? 'transparent'}
          keyTolerance={keyTolerance ?? 0}
          trim={trim}
          mediaId={mediaId}
        />
      );
    }
    if (preview) return <PreviewVideo url={url} style={base} />;
    return (
      <video
        key={url}
        ref={videoRef}
        src={url}
        style={base}
        autoPlay={!preview && !playback.paused}
        loop={preview || playback.loop}
        muted={preview || playback.audio !== true}
        playsInline
        preload={preview ? 'metadata' : 'auto'}
      />
    );
  }

  if (kind === 'audio') {
    return (
      <audio
        key={url}
        ref={audioRef}
        src={url}
        autoPlay={!preview && !playback.paused}
        loop={preview || playback.loop}
        muted={preview || playback.audio === false}
        preload={preview ? 'metadata' : 'auto'}
        style={{ display: 'none' }}
      />
    );
  }

  if (parseKeyColor(keyColor) && (keyTolerance ?? 0) > 0) {
    return <KeyedImage url={url} base={base} keyColor={keyColor ?? 'transparent'} keyTolerance={keyTolerance ?? 0} />;
  }

  return <img src={url} alt="" style={base} draggable={false} />;
}

function TextElementView({
  element,
  preview,
  animate,
  showWarnings,
  variables,
  layout,
}: {
  element: TextElement;
  preview?: boolean;
  animate?: boolean;
  showWarnings?: boolean;
  variables?: TemplateVariables;
  layout?: PresentationLayout;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const scaledFont = Math.max(6, element.fontSize * ((layout?.enabled ? layout.fontScale : 100) / 100));
  const [fontSize, setFontSize] = useState(scaledFont);
  const [overflow, setOverflow] = useState(false);

  useLayoutEffect(() => {
    setFontSize(scaledFont);
  }, [scaledFont, element.text, element.width, element.height, element.fontFamily]);

  useLayoutEffect(() => {
    if (!element.autoFit) return;
    const outer = ref.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    let cancelled = false;
    const fit = () => {
      if (cancelled) return;
      let size = scaledFont;
      inner.style.fontSize = `${size}px`;
      const maxWidth = outer.clientWidth;
      const maxHeight = outer.clientHeight;
      let guard = 0;
      while (guard < 80 && (inner.scrollWidth > maxWidth || inner.scrollHeight > maxHeight) && size > 10) {
        size -= Math.max(1, Math.round(size * 0.035));
        inner.style.fontSize = `${size}px`;
        guard += 1;
      }
      if (!cancelled) setFontSize(size);
    };

    const raf = requestAnimationFrame(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [element.autoFit, scaledFont, element.text, element.width, element.height, element.fontFamily]);

  useLayoutEffect(() => {
    if (!showWarnings) {
      setOverflow(false);
      return;
    }
    const outer = ref.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const check = () => {
      setOverflow(inner.scrollHeight > outer.clientHeight + 1 || inner.scrollWidth > outer.clientWidth + 1);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [showWarnings, fontSize, element.text, element.width, element.height, element.lineHeight, element.letterSpacing]);

  const effectiveVertical = layout?.enabled ? layout.verticalAlign : element.verticalAlign;
  const effectiveAlign = layout?.enabled ? layout.horizontalAlign : element.align;
  const maxLines = layout?.enabled ? layout.maxLines : 0;
  const textStyle: CSSProperties = {
    fontFamily: element.fontFamily,
    fontSize: `${fontSize}px`,
    fontWeight: element.fontWeight,
    fontStyle: element.italic ? 'italic' : 'normal',
    textDecoration: element.underline ? 'underline' : 'none',
    color: element.color,
    lineHeight: element.lineHeight,
    letterSpacing: `${element.letterSpacing}px`,
    textAlign: effectiveAlign,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    WebkitTextStroke: element.outlineWidth > 0 ? `${element.outlineWidth}px ${element.outlineColor}` : undefined,
    paintOrder: 'stroke fill',
    textShadow:
      element.shadow && element.shadow.color !== 'transparent'
        ? `${element.shadow.x}px ${element.shadow.y}px ${element.shadow.blur}px ${element.shadow.color}`
        : undefined,
    maxWidth: '100%',
    ...(maxLines > 0
      ? {
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: maxLines,
          overflow: 'hidden',
        }
      : {}),
  };

  return (
    <div
      ref={ref}
      style={{
        position: 'absolute',
        left: element.x,
        top: element.y,
        width: element.width,
        height: element.height,
        transform: `rotate(${element.rotation}deg)`,
        opacity: element.opacity,
        mixBlendMode: element.blendMode && element.blendMode !== 'normal' ? element.blendMode : undefined,
        ...animationStyle(element, animate),
        padding: element.padding,
        backgroundColor: element.backgroundColor,
        borderRadius: element.borderRadius,
        display: 'flex',
        alignItems:
          effectiveVertical === 'top' ? 'flex-start' : effectiveVertical === 'bottom' ? 'flex-end' : 'center',
        justifyContent:
          effectiveAlign === 'left' ? 'flex-start' : effectiveAlign === 'right' ? 'flex-end' : 'center',
        boxSizing: 'border-box',
        overflow: 'hidden',
        boxShadow: overflow && showWarnings ? 'inset 0 0 0 3px rgba(248, 113, 113, 0.85)' : undefined,
      }}
      title={overflow && showWarnings ? 'Text overflows this box. Reduce the text, enlarge the box, or enable shrink to fit.' : undefined}
    >
      <div ref={innerRef} style={textStyle}>
        {resolveTemplateVariables(element.text, variables) || (preview ? ' ' : '')}
      </div>
    </div>
  );
}

function ElementView({
  element,
  resolveMedia,
  resolveMediaKind,
  preview,
  animate,
  showWarnings,
  variables,
  mediaTrim,
  layout,
}: {
  element: SlideElement;
  resolveMedia?: MediaResolver;
  resolveMediaKind?: MediaKindResolver;
  preview?: boolean;
  animate?: boolean;
  showWarnings?: boolean;
  variables?: TemplateVariables;
  mediaTrim?: Record<string, { start: number; end: number }>;
  layout?: PresentationLayout;
}) {
  if (element.type === 'text') {
    return (
      <TextElementView
        element={element}
        preview={preview}
        animate={animate}
        showWarnings={showWarnings}
        variables={variables}
        layout={layout}
      />
    );
  }

  if (element.type === 'image') {
    const safeWidth = Math.max(1, 100 - element.cropLeft - element.cropRight) / 100;
    const safeHeight = Math.max(1, 100 - element.cropTop - element.cropBottom) / 100;
    const filter = [
      element.brightness !== 100 ? `brightness(${element.brightness}%)` : '',
      element.contrast !== 100 ? `contrast(${element.contrast}%)` : '',
      element.saturation !== 100 ? `saturate(${element.saturation}%)` : '',
      element.blur > 0 ? `blur(${element.blur}px)` : '',
      element.grayscale > 0 ? `grayscale(${element.grayscale}%)` : '',
      element.hueRotate > 0 ? `hue-rotate(${element.hueRotate}deg)` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <div
        style={{
          position: 'absolute',
          left: element.x,
          top: element.y,
          width: element.width,
          height: element.height,
          transform: `rotate(${element.rotation}deg)`,
          opacity: element.opacity,
          mixBlendMode: element.blendMode && element.blendMode !== 'normal' ? element.blendMode : undefined,
          ...animationStyle(element, animate),
          borderRadius: element.maskShape === 'circle' ? '50%' : element.borderRadius,
          overflow: 'hidden',
        }}
      >
        {element.cropTop || element.cropRight || element.cropBottom || element.cropLeft ? (
          <div
            style={{
              position: 'absolute',
              left: `${(-element.cropLeft / safeWidth)}%`,
              top: `${(-element.cropTop / safeHeight)}%`,
              width: `${100 / safeWidth}%`,
              height: `${100 / safeHeight}%`,
            }}
          >
            <MediaLayer
              mediaId={element.mediaId}
              fit={element.fit}
              resolveMedia={resolveMedia}
              resolveMediaKind={resolveMediaKind}
              preview={preview}
              style={{ filter }}
              trim={mediaTrim?.[element.mediaId]}
              keyColor={element.keyColor}
              keyTolerance={element.keyTolerance}
            />
          </div>
        ) : (
          <MediaLayer
            mediaId={element.mediaId}
            fit={element.fit}
            resolveMedia={resolveMedia}
            resolveMediaKind={resolveMediaKind}
            preview={preview}
            style={{ filter }}
            trim={mediaTrim?.[element.mediaId]}
            keyColor={element.keyColor}
            keyTolerance={element.keyTolerance}
          />
        )}
      </div>
    );
  }

  return (
    <div
      style={{
        position: 'absolute',
        left: element.x,
        top: element.y,
        width: element.width,
        height: element.height,
        transform: `rotate(${element.rotation}deg)`,
        opacity: element.opacity,
        mixBlendMode: element.blendMode && element.blendMode !== 'normal' ? element.blendMode : undefined,
        ...animationStyle(element, animate),
        background: element.fill,
        border: element.strokeWidth > 0 ? `${element.strokeWidth}px solid ${element.stroke}` : undefined,
        borderRadius: element.shape === 'ellipse' ? '50%' : element.borderRadius,
        boxSizing: 'border-box',
      }}
    />
  );
}

export function SlideBackgroundView({
  slide,
  resolveMedia,
  resolveMediaKind,
  preview,
  mediaTrim,
}: {
  slide: Slide;
  resolveMedia?: MediaResolver;
  resolveMediaKind?: MediaKindResolver;
  preview?: boolean;
  mediaTrim?: Record<string, { start: number; end: number }>;
}) {
  if (slide.background.type === 'media') {
    return (
      <>
        <MediaLayer
          mediaId={slide.background.mediaId}
          fit={slide.background.fit}
          resolveMedia={resolveMedia}
          resolveMediaKind={resolveMediaKind}
          preview={preview}
          trim={mediaTrim?.[slide.background.mediaId]}
          keyColor={slide.background.keyColor}
          keyTolerance={slide.background.keyTolerance}
        />
        {slide.background.overlayOpacity && slide.background.overlayOpacity > 0 ? (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: slide.background.overlayColor ?? '#000000',
              opacity: slide.background.overlayOpacity,
            }}
          />
        ) : null}
      </>
    );
  }

  if (slide.background.type === 'gradient') {
    return (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: `linear-gradient(${slide.background.angle}deg, ${slide.background.start}, ${slide.background.end})`,
        }}
      />
    );
  }

  return <div style={{ position: 'absolute', inset: 0, background: slide.background.color }} />;
}

export function SlideView({
  slide,
  resolveMedia,
  resolveMediaKind,
  className,
  style,
  background = '#000000',
  preview = false,
  animate = false,
  showWarnings = false,
  variables,
  mediaTrim,
  renderBackground = true,
  layout,
  fit = 'contain',
}: SlideViewProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { width, height } = useContainerSize(ref);
  const scale = width > 0 && height > 0 ? Math.min(width / SLIDE_WIDTH, height / SLIDE_HEIGHT) : 0;
  // Smart fit: a canvas of the box's shape (1920 wide or 1080 tall, the other side longer) at one scale.
  const canvas =
    fit === 'smart' && scale > 0 ? smartCanvas(width, height) : { scale, width: SLIDE_WIDTH, height: SLIDE_HEIGHT };
  const transform =
    fit === 'stretch' && scale > 0
      ? `scale(${width / SLIDE_WIDTH}, ${height / SLIDE_HEIGHT})`
      : `scale(${canvas.scale})`;
  const left = fit === 'contain' ? Math.max(0, (width - SLIDE_WIDTH * scale) / 2) : 0;
  const top = fit === 'contain' ? Math.max(0, (height - SLIDE_HEIGHT * scale) / 2) : 0;
  const elements = positionSectionLabel(slide);
  const placed =
    fit === 'smart' && (canvas.width !== SLIDE_WIDTH || canvas.height !== SLIDE_HEIGHT)
      ? elements.map((element) => ({ ...element, ...anchorBox(element, canvas.width, canvas.height) }))
      : elements;

  const backgroundNode: ReactNode = renderBackground ? (
    <SlideBackgroundView
      slide={slide}
      resolveMedia={resolveMedia}
      resolveMediaKind={resolveMediaKind}
      preview={preview}
      mediaTrim={mediaTrim}
    />
  ) : null;

  return (
    <div
      ref={ref}
      className={className}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background,
        ...style,
      }}
    >
      {scale > 0 ? (
        <div
          style={{
            position: 'absolute',
            left,
            top,
            width: canvas.width,
            height: canvas.height,
            transform,
            transformOrigin: 'top left',
            overflow: 'hidden',
            background: renderBackground ? '#000000' : 'transparent',
          }}
        >
          {backgroundNode}
          {animate ? <AnimationKeyframes /> : null}
          {placed.map((element) => (
            <ElementView
              key={element.id}
              element={element}
              resolveMedia={resolveMedia}
              resolveMediaKind={resolveMediaKind}
              preview={preview}
              animate={animate}
              showWarnings={showWarnings}
              variables={variables}
              mediaTrim={mediaTrim}
              layout={layout}
            />
          ))}
          {slide.footer ? (
            <div
              style={{
                position: 'absolute',
                right: 34,
                bottom: 26,
                maxWidth: 1100,
                padding: '8px 14px',
                borderRadius: 6,
                background: 'rgba(0, 0, 0, 0.55)',
                color: 'rgba(255, 255, 255, 0.88)',
                fontFamily: '"Segoe UI", system-ui, sans-serif',
                fontSize: 18,
                lineHeight: 1.25,
                textAlign: 'right',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {slide.footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function SlideThumbnail({
  slide,
  resolveMedia,
  resolveMediaKind,
  selected,
  onClick,
  label,
  labelColor,
  labelBadge,
  onLabelContextMenu,
}: {
  slide: Slide;
  resolveMedia?: MediaResolver;
  resolveMediaKind?: MediaKindResolver;
  selected?: boolean;
  onClick?: () => void;
  label?: string;
  /** Section color (song groups): the label shows as a colored chip. */
  labelColor?: string;
  /** Short tag shown in the colored label (e.g. "V1"). */
  labelBadge?: string;
  onLabelContextMenu?: (event: ReactMouseEvent) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={selected ? 'anthem-thumb is-selected' : 'anthem-thumb'}
      title={label}
    >
      {/* A section-colored label is a tag above the slide; a plain label stays below it. */}
      {label && labelColor ? (
        <span className="anthem-thumb-label has-color" style={{ ['--section-color' as string]: labelColor }} onContextMenu={onLabelContextMenu}>
          {labelBadge ? <b>{labelBadge}</b> : null}
          {label}
        </span>
      ) : null}
      <div className="anthem-thumb-frame">
        <SlideView slide={slide} resolveMedia={resolveMedia} resolveMediaKind={resolveMediaKind} preview />
      </div>
      {label && !labelColor ? (
        <span className="anthem-thumb-label" onContextMenu={onLabelContextMenu}>
          {label}
        </span>
      ) : null}
    </button>
  );
}
export { LyricFlowView, type LyricFlowBlock } from './LyricFlow';
export { CONTEXT_MENU_CSS, ContextMenuProvider, useContextMenu, type ContextMenuEntry, type ContextMenuItem } from './ContextMenu';
export { backgroundMenuEntries, recentBackgroundIds, rememberBackground, type BackgroundChoice } from './backgroundMenu';
