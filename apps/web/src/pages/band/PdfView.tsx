import { useEffect, useRef, useState } from 'react';

/**
 * Renders a PDF page by page onto canvases with pdf.js, so chord sheets show on every tablet
 * (Android's browser has no inline PDF viewer, and iPad Safari shows only the first page).
 * Files are kept in the browser's Cache Storage, so a sheet opened once still shows offline.
 */
const CACHE = 'anthem-band-pdfs-v1';

async function loadBytes(url: string): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try {
    cache = 'caches' in window ? await caches.open(CACHE) : null;
  } catch {
    cache = null;
  }
  try {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`The file could not be loaded (${response.status}).`);
    if (cache) await cache.put(url, response.clone()).catch(() => undefined);
    return await response.arrayBuffer();
  } catch (error) {
    const cached = cache ? await cache.match(url).catch(() => undefined) : undefined;
    if (cached) return cached.arrayBuffer();
    throw error;
  }
}

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
    return lib;
  });
  return pdfjsPromise;
}

export function PdfView({ url, zoom = 1 }: { url: string; zoom?: number }) {
  const host = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const container = host.current;
    if (!container) return;
    container.replaceChildren();
    setError('');
    setLoading(true);
    (async () => {
      const [lib, bytes] = await Promise.all([pdfjs(), loadBytes(url)]);
      if (cancelled) return;
      const task = lib.getDocument({ data: new Uint8Array(bytes) });
      const doc = await task.promise;
      const width = Math.max(320, container.clientWidth - 8);
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      for (let number = 1; number <= doc.numPages; number += 1) {
        if (cancelled) break;
        const page = await doc.getPage(number);
        const base = page.getViewport({ scale: 1 });
        const scale = (width / base.width) * zoom;
        const viewport = page.getViewport({ scale: scale * ratio });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
        canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
        canvas.className = 'band-pdf-page';
        container.appendChild(canvas);
        await page.render({ canvas, viewport }).promise;
      }
      void task.destroy();
    })()
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'The PDF could not be shown.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url, zoom]);

  return (
    <div className="band-pdf">
      {loading ? <p className="band-empty">Loading the sheet…</p> : null}
      {error ? <p className="band-empty">{error}</p> : null}
      <div ref={host} className="band-pdf-pages" />
    </div>
  );
}
