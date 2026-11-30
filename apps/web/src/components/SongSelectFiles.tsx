import { Download, FileText, KeyRound } from 'lucide-react';
import type { Song, SongSourceFile } from '@anthem/shared';

/**
 * Present when this web app runs inside Anthem Presenter (its Service Editor view): a narrow bridge to
 * the presenter's SongSelect panel. Absent in a plain browser.
 */
export interface AnthemPresenterBridge {
  openSongSelect: (options?: { songId?: string }) => Promise<boolean>;
  onSongsChanged?: (callback: () => void) => () => void;
}

declare global {
  interface Window {
    anthemPresenter?: AnthemPresenterBridge;
  }
}

const fileUrl = (song: Song, file: SongSourceFile) => `/api/songs/${encodeURIComponent(song.id)}/files/${encodeURIComponent(file.id)}`;

/** A song's SongSelect details and imported files (lyrics file, chord and lead sheet PDFs and text chord charts by key). */
export function SongSelectFiles({ song, canEdit, onGetAnotherKey }: { song: Song; canEdit: boolean; onGetAnotherKey: () => void }) {
  const source = song.source;
  if (!source) return null;
  const byResource = (resource: SongSourceFile['resource'], format: SongSourceFile['format'] = '') =>
    source.files.filter((file) => file.resource === resource && (file.format || '') === format);
  const order = (files: SongSourceFile[]) =>
    [...files].sort((a, b) => {
      const ai = source.keys.indexOf(a.key);
      const bi = source.keys.indexOf(b.key);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.key.localeCompare(b.key);
    });
  const group = (title: string, files: SongSourceFile[]) => (
    <div className="songselect-group">
      <span className="songselect-group-title">{title}</span>
      {files.length === 0 ? (
        <span className="muted">None yet</span>
      ) : (
        <div className="songselect-files">
          {order(files).map((file) => (
            <a key={file.id} className="songselect-file" href={fileUrl(song, file)} target="_blank" rel="noreferrer" title={`${file.filename} · ${Math.max(1, Math.round(file.size / 1024))} KB`}>
              {file.key || <FileText size={12} />}
              <Download size={11} />
            </a>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <div className="songselect-card" data-testid="songselect-card">
      <div className="songselect-card-head">
        <div>
          <span className="eyebrow">From CCLI SongSelect</span>
          <strong>CCLI Song # {source.ccliId}</strong>
          {source.defaultKey ? <span className="muted"> · Default key {source.defaultKey}</span> : null}
        </div>
        {canEdit ? (
          <button type="button" className="button small ghost" onClick={onGetAnotherKey} disabled={source.keys.length === 0} title="Optional: the chords already show in all 12 keys. This downloads a printable PDF in another key.">
            <KeyRound size={14} /> PDF in another key…
          </button>
        ) : null}
      </div>
      {source.attribution ? <p className="songselect-attribution">{source.attribution}</p> : null}
      {group('Chord sheets', byResource('chords'))}
      {group('Chord charts (text)', byResource('chords', 'text'))}
      {group('Lead sheets', byResource('lead'))}
      {group('Lyrics file', byResource('lyrics'))}
      {source.songUrl ? (
        <a className="songselect-link muted" href={source.songUrl} target="_blank" rel="noreferrer">View on SongSelect</a>
      ) : null}
    </div>
  );
}
