import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Circle } from 'lucide-react';
import type { Media, Service, ServiceItem, SignageManifest, Slide } from '@anthem/shared';
import { builtInBackgroundUrl, findBuiltInBackground } from '@anthem/shared';
import { SlideView } from '@anthem/renderer';
import { useCustomFonts } from '../fonts';
import { SignFrame, SignRenderer } from '../signage/SignRenderer';
import '../signage/signage.css';

/** The Android TV signage app loads this page with ?tv=1: built-in motion uses its H.264 copy there. */
const ON_TV = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tv') === '1';

interface ScreenPayload {
  screen: {
    name: string;
    slides: Slide[];
    intervalSeconds: number;
    showClock: boolean;
  };
  media: Media[];
  churchName: string;
  manifest?: SignageManifest | null;
}

const OFFLINE_KEY = 'anthem.signage.manifest.';

function readOffline(token: string): ScreenPayload | null {
  try {
    const value = localStorage.getItem(OFFLINE_KEY + token);
    return value ? (JSON.parse(value) as ScreenPayload) : null;
  } catch {
    return null;
  }
}

function writeOffline(token: string, payload: ScreenPayload) {
  try {
    localStorage.setItem(OFFLINE_KEY + token, JSON.stringify(payload));
  } catch {
    // Storage full or unavailable: the sign still plays while online.
  }
}

/** Plays a sign (layout + playlists) assigned in the signage studio. */
function SignPlayer({ token, initial }: { token: string; initial: ScreenPayload }) {
  const [payload, setPayload] = useState(initial);
  const [offline, setOffline] = useState(false);
  const manifest = payload.manifest!;

  useEffect(() => {
    writeOffline(token, payload);
  }, [token, payload]);

  useEffect(() => {
    // Poll for changes; a new manifest version swaps in without a reload.
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/signage/public/${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        const next = (await response.json()) as ScreenPayload;
        setOffline(false);
        if (!next.manifest) {
          // The sign was unassigned: reload into the slide-rotation player.
          window.location.reload();
          return;
        }
        setPayload((current) =>
          current.manifest?.version === next.manifest?.version && JSON.stringify(current.manifest?.widgets) === JSON.stringify(next.manifest?.widgets)
            ? current
            : next,
        );
      } catch {
        // Keep playing the last downloaded sign through network outages.
        setOffline(true);
      }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [token]);

  const mediaById = useMemo(() => new Map(payload.media.map((item) => [item.id, item])), [payload.media]);
  const resolveMedia = (mediaId: string) =>
    builtInBackgroundUrl(mediaId, { tv: ON_TV }) ??
    (mediaById.has(mediaId) ? `/api/signage/public/${encodeURIComponent(token)}/media/${encodeURIComponent(mediaId)}` : undefined);

  return (
    <div className="sign-player">
      {manifest.layout ? (
        <SignFrame>
          <SignRenderer
            layout={manifest.layout}
            playlists={manifest.playlists}
            widgets={manifest.widgets}
            resolveMedia={resolveMedia}
            mediaKind={(mediaId) => mediaById.get(mediaId)?.kind ?? findBuiltInBackground(mediaId)?.kind}
            churchName={manifest.churchName}
            audio
          />
        </SignFrame>
      ) : (
        <div className="signage-empty">This sign has no layout yet. Choose one in Signage → Signs &amp; screens.</div>
      )}
      {offline ? <div className="sign-player-status">Offline · showing the last saved sign</div> : null}
    </div>
  );
}

interface LegacyPayload {
  service: Service;
  items: ServiceItem[];
  media: Media[];
  churchName: string;
}

interface SignageData {
  churchName: string;
  slides: Slide[];
  media: Media[];
  intervalSeconds: number;
  showClock: boolean;
  mode: 'signage' | 'share';
}

export function Signage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const [data, setData] = useState<SignageData | null>(null);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [signPayload, setSignPayload] = useState<ScreenPayload | null>(null);
  const customFonts = useCustomFonts();

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch(`/api/signage/public/${encodeURIComponent(token)}`).catch(() => null);
        if (!response) {
          // Started without a network: play the last sign this screen downloaded.
          const saved = readOffline(token);
          if (saved?.manifest) {
            if (active) setSignPayload(saved);
            return;
          }
          throw new Error('The Anthem server cannot be reached.');
        }
        if (response.ok) {
          const payload = (await response.json()) as ScreenPayload;
          if (!active) return;
          if (payload.manifest) {
            setSignPayload(payload);
            return;
          }
          setData({
            churchName: payload.churchName,
            slides: payload.screen.slides ?? [],
            media: payload.media ?? [],
            intervalSeconds: payload.screen.intervalSeconds ?? 10,
            showClock: payload.screen.showClock !== false,
            mode: 'signage',
          });
          return;
        }
        // Older service-share links still work as signage.
        const legacyResponse = await fetch(`/api/share/${encodeURIComponent(token)}`);
        if (!legacyResponse.ok) {
          const body = await legacyResponse.json().catch(() => ({}));
          throw new Error(typeof body.error === 'string' ? body.error : 'Signage is unavailable.');
        }
        const legacy = (await legacyResponse.json()) as LegacyPayload;
        if (!active) return;
        const slides = legacy.items
          .slice()
          .sort((a, b) => a.position - b.position)
          .flatMap((item) => item.slides.map((slide) => slide));
        setData({
          churchName: legacy.churchName,
          slides,
          media: legacy.media ?? [],
          intervalSeconds: 10,
          showClock: true,
          mode: 'share',
        });
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : 'Signage is unavailable.');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const intervalSeconds = Math.max(
    3,
    Math.min(300, Number(params.get('interval')) || data?.intervalSeconds || 10),
  );
  const showClock = params.get('clock') === '0' ? false : params.get('clock') === '1' ? true : data?.showClock !== false;

  useEffect(() => {
    if (!data || data.slides.length === 0) return;
    const count = data.slides.length;
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % count);
    }, intervalSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [data?.slides.length, intervalSeconds]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    // Keep the Android TV app and browsers in sync with edits made in the web designer.
    if (!data || data.mode !== 'signage') return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/signage/public/${encodeURIComponent(token)}`, { cache: 'no-store' });
        if (!response.ok) return;
        const payload = (await response.json()) as ScreenPayload;
        setData((current) => {
          if (!current) return current;
          return {
            ...current,
            slides: payload.screen.slides ?? [],
            media: payload.media ?? [],
            intervalSeconds: payload.screen.intervalSeconds ?? current.intervalSeconds,
            showClock: payload.screen.showClock !== false,
          };
        });
      } catch {
        // Keep looping the last downloaded play list through network hiccups.
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [data?.mode, token]);

  const mediaById = useMemo(() => new Map((data?.media ?? []).map((item) => [item.id, item])), [data]);
  const mediaBase =
    data?.mode === 'signage'
      ? `/api/signage/public/${encodeURIComponent(token)}/media`
      : `/api/share/${encodeURIComponent(token)}/media`;
  const resolveMedia = (mediaId: string) =>
    builtInBackgroundUrl(mediaId, { tv: ON_TV }) ?? (mediaById.has(mediaId) ? `${mediaBase}/${encodeURIComponent(mediaId)}` : undefined);
  const resolveMediaKind = (mediaId: string) => mediaById.get(mediaId)?.kind ?? findBuiltInBackground(mediaId)?.kind;
  const safeIndex = data && data.slides.length > 0 ? index % data.slides.length : 0;
  const current = data?.slides[safeIndex] ?? null;
  const variables = {
    clock: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    service: data?.churchName ?? '',
    item: '',
    slide: current?.label ?? '',
    index: safeIndex + 1,
    total: data?.slides.length ?? 0,
  };

  if (signPayload) return <SignPlayer token={token} initial={signPayload} />;

  if (error) {
    return (
      <div className="signage-page">
        <div className="signage-empty">
          <Circle size={12} />
          <h1>Signage unavailable</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="signage-page"><div className="signage-empty">Loading signage…</div></div>;
  }

  return (
    <div className="signage-page">
      {customFonts.length > 0 ? (
        <style>
          {customFonts
            .map(
              (font) => `@font-face { font-family: "${font.name.replaceAll('"', '')}"; src: url("/api/fonts/${font.id}/file"); font-display: swap; }`,
            )
            .join('\n')}
        </style>
      ) : null}
      {current ? (
        <>
          <div className="signage-slide" key={`${safeIndex}-${current.id}`}>
            <SlideView
              slide={current}
              resolveMedia={resolveMedia}
              resolveMediaKind={resolveMediaKind}
              variables={variables}
            />
          </div>
          <div className="signage-brand">{data.churchName}</div>
          {showClock ? (
            <div className="signage-clock">
              {now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
              {data.slides.length > 1 ? (
                <span className="signage-dots">
                  {data.slides.map((slide, dotIndex) => (
                    <i key={`${slide.id}-${dotIndex}`} className={dotIndex === safeIndex ? 'active' : ''} />
                  ))}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <div className="signage-empty">This signage screen has no slides yet.</div>
      )}
    </div>
  );
}
