import { useEffect, useMemo, useState } from 'react';
import type * as React from 'react';
import QRCode from 'qrcode';
import type {
  MediaKind,
  SignageElement,
  SignageLayout,
  SignagePlaylist,
  SignageWeather,
  SignageWidgetData,
} from '@anthem/shared';
import { SIGNAGE_ELEMENT_LABELS, wifiQrValue } from '@anthem/shared';

/**
 * Draws a sign: the layout's elements positioned as percentages of a 16:9
 * canvas. The same component powers the studio preview, the browser player,
 * and the Android TV player (which shows this page in a WebView).
 */
export function SignRenderer({
  layout,
  playlists,
  widgets,
  resolveMedia,
  mediaKind,
  churchName = '',
  editor,
  audio = false,
}: {
  layout: SignageLayout;
  /** Playlist element id → playlist. */
  playlists: Record<string, SignagePlaylist | undefined>;
  widgets: Record<string, SignageWidgetData | undefined>;
  resolveMedia: (mediaId: string) => string | undefined;
  mediaKind: (mediaId: string) => MediaKind | undefined;
  churchName?: string;
  editor?: { selectedId?: string; onSelect?: (id: string) => void };
  /** Only the real screen plays sound; previews stay muted. */
  audio?: boolean;
}) {
  const now = useNow(1000);
  return (
    <div className="sign-canvas" style={{ background: layout.backgroundColor }}>
      {layout.elements.map((element) => {
        const selected = editor?.selectedId === element.id;
        const style: React.CSSProperties = {
          left: `${element.x}%`,
          top: `${element.y}%`,
          width: `${element.width}%`,
          height: `${element.height}%`,
          background: element.backgroundColor,
          color: element.textColor,
          ['--sign-accent' as string]: element.accentColor,
          ['--sign-pad' as string]: `${element.padding}cqmin`,
          ['--sign-font' as string]: `${element.fontScale}cqh`,
          fontWeight: element.fontWeight,
          textAlign: element.textAlign,
          justifyContent: element.verticalAlign === 'top' ? 'flex-start' : element.verticalAlign === 'bottom' ? 'flex-end' : 'center',
        };
        return (
          <div
            key={element.id}
            className={`sign-element sign-${element.type} ${selected ? 'selected' : ''} ${editor?.onSelect ? 'editable' : ''}`}
            style={style}
            onClick={editor?.onSelect ? (event) => {
              event.stopPropagation();
              editor.onSelect?.(element.id);
            } : undefined}
            role={editor?.onSelect ? 'button' : undefined}
            aria-label={editor?.onSelect ? `Edit ${element.title || SIGNAGE_ELEMENT_LABELS[element.type]}` : undefined}
          >
            <ElementBody
              element={element}
              playlist={playlists[element.id]}
              widget={widgets[element.id]}
              resolveMedia={resolveMedia}
              mediaKind={mediaKind}
              now={now}
              churchName={churchName}
              audio={audio}
              editing={Boolean(editor)}
            />
          </div>
        );
      })}
    </div>
  );
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function ElementBody({
  element,
  playlist,
  widget,
  resolveMedia,
  mediaKind,
  now,
  churchName,
  audio,
  editing,
}: {
  element: SignageElement;
  playlist: SignagePlaylist | undefined;
  widget: SignageWidgetData | undefined;
  resolveMedia: (mediaId: string) => string | undefined;
  mediaKind: (mediaId: string) => MediaKind | undefined;
  now: Date;
  churchName: string;
  audio: boolean;
  editing: boolean;
}) {
  switch (element.type) {
    case 'playlist':
      return <PlaylistPlayer element={element} playlist={playlist} resolveMedia={resolveMedia} mediaKind={mediaKind} audio={audio} editing={editing} />;
    case 'text':
      return (
        <div className="sign-text">
          {element.title && element.content ? <small>{element.title}</small> : null}
          <span>{element.content || element.title}</span>
        </div>
      );
    case 'media': {
      const url = element.mediaId ? resolveMedia(element.mediaId) : undefined;
      if (!url) return editing ? <Placeholder label="Choose an image or logo" /> : null;
      return mediaKind(element.mediaId) === 'video' ? (
        <video className={`sign-media fit-${element.fit}`} src={url} autoPlay muted loop playsInline />
      ) : (
        <img className={`sign-media fit-${element.fit}`} src={url} alt="" draggable={false} />
      );
    }
    case 'qr':
    case 'wifi':
      return <QrElement element={element} />;
    case 'clock':
      return <ClockElement element={element} now={now} />;
    case 'weather':
      return <WeatherElement element={element} widget={widget} editing={editing} />;
    case 'calendar':
      return <CalendarElement element={element} widget={widget} editing={editing} />;
    case 'webpage':
      return element.sourceUrl ? (
        <iframe
          className="sign-web"
          src={element.sourceUrl}
          title={element.title || 'Web page'}
          sandbox="allow-scripts allow-same-origin"
          style={editing ? { pointerEvents: 'none' } : undefined}
        />
      ) : editing ? (
        <Placeholder label="Enter a web address" />
      ) : null;
    case 'empty':
    default:
      return editing ? <Placeholder label={churchName || 'Empty slot'} /> : null;
  }
}

function Placeholder({ label }: { label: string }) {
  return <div className="sign-placeholder">{label}</div>;
}

function PlaylistPlayer({
  element,
  playlist,
  resolveMedia,
  mediaKind,
  audio,
  editing,
}: {
  element: SignageElement;
  playlist: SignagePlaylist | undefined;
  resolveMedia: (mediaId: string) => string | undefined;
  mediaKind: (mediaId: string) => MediaKind | undefined;
  audio: boolean;
  editing: boolean;
}) {
  const items = useMemo(
    () => (playlist?.items ?? []).filter((item) => resolveMedia(item.mediaId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playlist],
  );
  const [index, setIndex] = useState(0);
  const signature = items.map((item) => `${item.id}:${item.durationSeconds}`).join('|');

  useEffect(() => setIndex(0), [signature]);

  useEffect(() => {
    if (items.length < 2) return;
    const item = items[index % items.length]!;
    // The playlist loops forever: the last item returns to the first.
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % items.length), item.durationSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [index, signature, items]);

  if (items.length === 0) {
    return editing ? <Placeholder label={playlist ? 'This playlist is empty' : 'Choose a playlist'} /> : null;
  }
  const item = items[index % items.length]!;
  const next = items[(index + 1) % items.length];
  const url = resolveMedia(item.mediaId)!;
  return (
    <div className="sign-playlist">
      <div className={`sign-playlist-item transition-${item.transition}`} key={`${item.id}-${index}`}>
        {mediaKind(item.mediaId) === 'video' ? (
          <video
            className={`sign-media fit-${item.fit}`}
            src={url}
            autoPlay
            muted={!audio || item.muted}
            loop={items.length === 1}
            playsInline
            ref={(video) => {
              if (video) video.volume = Math.max(0, Math.min(1, item.volume / 100));
            }}
          />
        ) : (
          <img className={`sign-media fit-${item.fit}`} src={url} alt="" draggable={false} />
        )}
      </div>
      {/* Warm the next image so the change is instant. */}
      {next && next !== item && mediaKind(next.mediaId) === 'image' ? (
        <link rel="preload" as="image" href={resolveMedia(next.mediaId)} />
      ) : null}
    </div>
  );
}

function QrElement({ element }: { element: SignageElement }) {
  const value = element.type === 'wifi' ? element.qrValue || wifiQrValue(element) : element.qrValue;
  const [svg, setSvg] = useState('');
  useEffect(() => {
    if (!value) {
      setSvg('');
      return;
    }
    let active = true;
    QRCode.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((markup) => {
        if (active) setSvg(markup);
      })
      .catch(() => {
        if (active) setSvg('');
      });
    return () => {
      active = false;
    };
  }, [value]);
  const label = element.qrLabel || (element.type === 'wifi' && element.wifiNetwork ? `Wi-Fi: ${element.wifiNetwork}` : '');
  return (
    <div className={`sign-qr place-${element.qrPlacement}`}>
      {svg ? <div className="sign-qr-code" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="sign-qr-code empty" />}
      {label || (element.type === 'wifi' && element.wifiNetwork) ? (
        <div className="sign-qr-label">
          {element.title ? <small>{element.title}</small> : null}
          <span>{label}</span>
          {element.type === 'wifi' && element.wifiNetwork && element.qrLabel ? <em>{element.wifiNetwork}</em> : null}
        </div>
      ) : null}
    </div>
  );
}

function ClockElement({ element, now }: { element: SignageElement; now: Date }) {
  const time = now.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    ...(element.clockSeconds ? { second: '2-digit' } : {}),
    hour12: element.clockFormat === '12h',
  });
  const date = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <div className="sign-clock">
      {element.clockDisplay !== 'date' ? <strong>{time}</strong> : null}
      {element.clockDisplay !== 'time' ? <span>{date}</span> : null}
    </div>
  );
}

const WEATHER_ICONS: Record<string, string> = {
  sun: '☀️',
  'cloud-sun': '⛅',
  cloud: '☁️',
  fog: '🌫️',
  drizzle: '🌦️',
  rain: '🌧️',
  snow: '❄️',
  storm: '⛈️',
};

function WeatherElement({ element, widget, editing }: { element: SignageElement; widget?: SignageWidgetData; editing: boolean }) {
  const weather: SignageWeather | undefined = widget?.weather;
  if (!weather) {
    if (!editing) return null;
    return <Placeholder label={widget?.error || (element.weatherLocation ? 'Loading weather…' : 'Add a location')} />;
  }
  const unit = weather.units === 'celsius' ? '°C' : '°F';
  const fields = new Set(element.weatherFields);
  const details = [
    fields.has('high') && weather.high !== null ? `High ${weather.high}°` : '',
    fields.has('low') && weather.low !== null ? `Low ${weather.low}°` : '',
    fields.has('precipitation') && weather.precipitation !== null ? `${weather.precipitation}% rain` : '',
    fields.has('humidity') && weather.humidity !== null ? `${weather.humidity}% humidity` : '',
    fields.has('wind') && weather.wind !== null ? `Wind ${weather.wind} ${weather.units === 'celsius' ? 'km/h' : 'mph'}` : '',
  ].filter(Boolean);
  return (
    <div className="sign-weather">
      {fields.has('icon') ? <div className="sign-weather-icon" aria-hidden="true">{WEATHER_ICONS[weather.icon] ?? '☁️'}</div> : null}
      <div className="sign-weather-copy">
        <small>{element.title || weather.location}</small>
        {fields.has('temperature') && weather.temperature !== null ? <strong>{weather.temperature}{unit}</strong> : null}
        {fields.has('conditions') ? <span>{weather.conditions}</span> : null}
        {details.length > 0 ? <em>{details.join(' · ')}</em> : null}
      </div>
    </div>
  );
}

function CalendarElement({ element, widget, editing }: { element: SignageElement; widget?: SignageWidgetData; editing: boolean }) {
  const events = (widget?.events ?? []).slice(0, element.calendarMaxItems);
  if (!widget?.events) {
    if (!editing) return null;
    return <Placeholder label={widget?.error || (element.sourceUrl ? 'Loading calendar…' : 'Add an iCal / Google Calendar address')} />;
  }
  return (
    <div className="sign-calendar">
      {element.title ? <small>{element.title}</small> : null}
      {events.length === 0 ? <span className="sign-calendar-empty">No upcoming events</span> : null}
      {events.map((event) => {
        const start = new Date(event.startsAt);
        return (
          <div className="sign-calendar-event" key={`${event.title}-${event.startsAt}`}>
            <b>
              {start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
              {event.allDay ? '' : ` · ${start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
            </b>
            <span>{event.title}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Keeps a 16:9 box fitted inside its parent (pure CSS, via container units). */
export function SignFrame({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`sign-frame ${className}`}>
      <div className="sign-frame-inner">{children}</div>
    </div>
  );
}
