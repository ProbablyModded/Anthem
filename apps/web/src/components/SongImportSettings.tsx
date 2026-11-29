import { useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import type { Song } from '@anthem/shared';
import { useToast } from './ui';

/** Settings → Import: ProPresenter song files (moved here from the Songs page). */
export function SongImportSettings({ canEdit }: { canEdit: boolean }) {
  const { notify } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importing, setImporting] = useState(false);

  const importProPresenter = async (file: File) => {
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/songs/import/propresenter', {
        method: 'POST',
        body: form,
        credentials: 'include',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof payload.error === 'string' ? payload.error : `Import failed (${response.status}).`);
      }
      const song = payload.song as Song;
      const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
      notify(
        `Imported “${song.title}” with ${song.sections.length} sections${warnings.length ? ` (${warnings.length} warnings)` : ''}. It's in Songs.`,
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
      <p className="muted">Bring songs in from ProPresenter (.pro, .pro6, .pro5, .pro4 files). Each file becomes a song in the library.</p>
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
        </div>
      ) : null}
    </section>
  );
}
