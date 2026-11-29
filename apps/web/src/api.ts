import type { Media } from '@anthem/shared';
import { builtInBackgroundMedia, builtInBackgroundUrl } from '@anthem/shared';

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown };

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, headers, ...rest } = options;
  const isForm = body instanceof FormData;
  const response = await fetch(path, {
    credentials: 'include',
    ...rest,
    headers: {
      ...(isForm ? {} : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
    body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  } else {
    payload = await response.text().catch(() => null);
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${response.status}).`;
    if (response.status === 401) window.dispatchEvent(new Event('anthem:unauthorized'));
    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}

export function mediaFileUrl(id: string): string {
  // Built-in backgrounds are static files shipped with the app, not library media.
  return builtInBackgroundUrl(id) ?? `/api/media/${encodeURIComponent(id)}/file`;
}

export function mediaThumbUrl(id: string): string {
  return builtInBackgroundUrl(id, { poster: true }) ?? `/api/media/${encodeURIComponent(id)}/thumb`;
}

/** Media-library items plus the built-in backgrounds (for resolving slide media). */
export function withBuiltInBackgrounds(media: Media[]): Media[] {
  return [...media, ...BUILT_IN_MEDIA];
}

const BUILT_IN_MEDIA = builtInBackgroundMedia();

export function uploadMedia(
  file: File,
  onProgress?: (percent: number) => void,
  /** Replace this existing media item's file instead of adding a new one. */
  replaceId?: string,
): Promise<{ media: import('@anthem/shared').Media }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', replaceId ? `/api/media/${encodeURIComponent(replaceId)}/replace` : '/api/media');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError('Upload failed. Check the server connection.', 0, null));
    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload as { media: import('@anthem/shared').Media });
      } else {
        const message =
          payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
            ? payload.error
            : `Upload failed (${xhr.status}).`;
        reject(new ApiError(message, xhr.status, payload));
      }
    };
    xhr.send(form);
  });
}

export function formatDate(value: string, style: 'short' | 'long' = 'long'): string {
  if (!value) return '';
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    weekday: style === 'long' ? 'long' : undefined,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatDuration(seconds: number): string {
  if (!seconds) return '';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
