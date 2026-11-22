import { useEffect, useState } from 'react';
import type { CustomFont } from '@anthem/shared';
import { api } from './api';

export function fontFileUrl(id: string): string {
  return `/api/fonts/${encodeURIComponent(id)}/file`;
}

function fontCss(fonts: CustomFont[]): string {
  return fonts
    .map(
      (font) => `@font-face {
  font-family: "${font.name.replaceAll('"', '')}";
  src: url("${fontFileUrl(font.id)}") format("${font.mimeType.includes('woff2') ? 'woff2' : font.mimeType.includes('woff') ? 'woff' : font.mimeType.includes('opentype') ? 'opentype' : 'truetype'}");
  font-display: swap;
}`,
    )
    .join('\n');
}

let cachedFonts: CustomFont[] = [];
let loadPromise: Promise<CustomFont[]> | null = null;
const FONT_EVENT = 'anthem:fonts-changed';

function fetchFonts(force = false): Promise<CustomFont[]> {
  if (!force && cachedFonts.length > 0) return Promise.resolve(cachedFonts);
  loadPromise = api<{ fonts: CustomFont[] }>('/api/fonts')
    .then((data) => {
      cachedFonts = data.fonts;
      return data.fonts;
    })
    .catch(() => []);
  return loadPromise;
}

export function useCustomFonts(): CustomFont[] {
  const [fonts, setFonts] = useState<CustomFont[]>(cachedFonts);

  useEffect(() => {
    let active = true;
    const load = (force = false) => {
      void fetchFonts(force).then((value) => {
        if (active) setFonts(value);
      });
    };
    load();
    const onChange = () => load(true);
    window.addEventListener(FONT_EVENT, onChange);
    return () => {
      active = false;
      window.removeEventListener(FONT_EVENT, onChange);
    };
  }, []);

  return fonts;
}

export function FontFaces() {
  const fonts = useCustomFonts();

  useEffect(() => {
    if (fonts.length === 0) return;
    let style = document.getElementById('anthem-custom-fonts') as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = 'anthem-custom-fonts';
      document.head.appendChild(style);
    }
    style.textContent = fontCss(fonts);
  }, [fonts]);

  return null;
}

export function invalidateFontCache(): void {
  cachedFonts = [];
  loadPromise = null;
  document.getElementById('anthem-custom-fonts')?.remove();
  window.dispatchEvent(new Event(FONT_EVENT));
}
