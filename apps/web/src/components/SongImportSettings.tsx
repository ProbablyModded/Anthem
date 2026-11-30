import { useRef, useState } from 'react';
import { FileText, UploadCloud } from 'lucide-react';
import type { Song } from '@anthem/shared';
import { useToast } from './ui';

async function uploadSongFile(url: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch(url, { method: 'POST', body: form, credentials: 'include' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : `Import failed (${response.status}).`);
  return payload as { song: Song; updated?: boolean; filled?: string[]; warnings?: string[] };
}

const SONG_FILE_ACCEPT = '.usr,.txt,.cho,.chordpro,.chopro,.crd,text/plain';

/**
 * "Import song files": SongSelect .usr / lyrics .txt, ChordPro and chord-over-lyrics text, several
 * at once. A song already in the library (same CCLI number) gets its missing chords, key and
 * details filled in instead of a duplicate.
 */
export function SongFileImportButton({ onImported, className = 'button ghost' }: { onImported?: (songs: Song[]) => void; className?: string }) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const importFiles = async (files: File[]) => {
    setImporting(true);
    const songs: Song[] = [];
    const failed: string[] = [];
    let added = 0;
    let updated = 0;
    for (const file of files) {
      try {
        const result = await uploadSongFile('/api/songs/import/file', file);
        songs.push(result.song);
        if (result.updated) updated += 1;
        else added += 1;
        if (files.length === 1) {
          notify(
            result.updated
              ? result.filled?.length
                ? `“${result.song.title}” was already in Songs; added its ${result.filled.join(', ')}.`
                : `“${result.song.title}” is already in Songs with everything this file has.`
              : `Imported “${result.song.title}” with ${result.song.sections.length} sections${result.warnings?.length ? ` (${result.warnings.join(' ')})` : ''}.`,
            'success',
          );
        }
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : 'could not be read'}`);
      }
    }
    if (files.length > 1) {
      const parts = [added ? `${added} imported` : '', updated ? `${updated} already in Songs (filled in)` : ''].filter(Boolean);
      if (parts.length) notify(`Song files: ${parts.join(', ')}.`, 'success');
    }
    if (failed.length) notify(failed.slice(0, 3).join(' · ') + (failed.length > 3 ? ` · and ${failed.length - 3} more` : ''), 'error');
    setImporting(false);
    if (songs.length) onImported?.(songs);
  };

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={SONG_FILE_ACCEPT}
        hidden
        data-testid="song-file-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length) void importFiles(files);
          event.target.value = '';
        }}
      />
      <button type="button" className={className} onClick={() => fileRef.current?.click()} disabled={importing}>
        <FileText size={17} /> {importing ? 'Importing…' : 'Import song files'}
      </button>
    </>
  );
}

/** Settings → Import: ProPresenter song files and SongSelect / ChordPro song files. */
export function SongImportSettings({ canEdit }: { canEdit: boolean }) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const importProPresenter = async (file: File) => {
    setImporting(true);
    try {
      const payload = await uploadSongFile('/api/songs/import/propresenter', file);
      const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
      notify(
        `Imported “${payload.song.title}” with ${payload.song.sections.length} sections${warnings.length ? ` (${warnings.length} warnings)` : ''}. It's in Songs.`,
        'success',
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not import that ProPresenter file.', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="panel settings-wide">
      <div className="panel-heading">
        <div>
          <span className="eyebrow">Library</span>
          <h2>Import</h2>
        </div>
        <UploadCloud size={20} className="muted-icon" />
      </div>
      <p className="muted">
        Bring songs in from ProPresenter (.pro, .pro6, .pro5, .pro4 files), or from song files you downloaded yourself:
        SongSelect .usr or lyrics .txt, ChordPro (.cho, .chordpro) and chord charts as text. Chords come in as the
        song's chord chart, and Anthem shows them in any key. A song already in the library (same CCLI number) gets its
        missing chords and details filled in.
      </p>
      {canEdit ? (
        <div className="button-row">
          <input
            ref={fileRef}
            type="file"
            accept=".pro,.pro6,.pro5,.pro4,.pro6x,application/octet-stream,text/xml,application/xml"
            hidden
            data-testid="propresenter-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importProPresenter(file);
              event.target.value = '';
            }}
          />
          <button type="button" className="button ghost" onClick={() => fileRef.current?.click()} disabled={importing}>
            <UploadCloud size={17} /> {importing ? 'Importing…' : 'Import ProPresenter'}
          </button>
          <SongFileImportButton />
        </div>
      ) : null}
    </section>
  );
}
