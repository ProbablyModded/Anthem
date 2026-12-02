import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Loader2, Search, Trash2, UploadCloud } from 'lucide-react';
import type { BibleImportSummary, BiblePassage, BibleTranslation, BibleVerse, Service } from '@anthem/shared';
import { api } from '../api';
import { PageHeader } from '../components/Shell';
import { EmptyState, Field, Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { ApiBiblePanel } from '../components/ApiBiblePanel';

interface SearchResponse {
  query: string;
  translation: BibleTranslation;
  verses: BibleVerse[];
}

export function Bible() {
  const { user } = useAuth();
  const { notify } = useToast();
  const canEdit = user?.role !== 'viewer';
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [translations, setTranslations] = useState<BibleTranslation[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<BibleImportSummary | null>(null);
  const [reference, setReference] = useState('John 3:16');
  const [passage, setPassage] = useState<BiblePassage | null>(null);
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState('');
  const [services, setServices] = useState<Service[]>([]);
  const [targetServiceId, setTargetServiceId] = useState('');
  const [adding, setAdding] = useState(false);

  const selected = useMemo(
    () => translations.find((translation) => translation.id === selectedId) ?? null,
    [translations, selectedId],
  );

  const load = async () => {
    setLoading(true);
    try {
      const data = await api<{ translations: BibleTranslation[] }>('/api/bibles');
      setTranslations(data.translations);
      setSelectedId((current) => current || data.translations[0]?.id || '');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load Bible translations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    api<{ services: Service[] }>('/api/services')
      .then((data) => {
        setServices(data.services);
        setTargetServiceId((current) => current || data.services[0]?.id || '');
      })
      .catch(() => undefined);
  }, []);

  const importFile = async (file: File) => {
    if (!canEdit) return;
    setImporting(true);
    setError('');
    setImportSummary(null);
    const form = new FormData();
    form.append('file', file);
    try {
      const response = await fetch('/api/bibles/import', { method: 'POST', body: form, credentials: 'include' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof payload.error === 'string' ? payload.error : `Import failed (${response.status}).`);
      }
      const summary = payload as BibleImportSummary & { replaced?: boolean };
      setImportSummary(summary);
      notify(
        `${summary.translation.abbreviation} imported: ${summary.verses.toLocaleString()} verses${summary.replaced ? ' (replaced)' : ''}.`,
        'success',
      );
      await load();
      setSelectedId(summary.translation.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not import the Bible file.');
    } finally {
      setImporting(false);
    }
  };

  const lookup = async () => {
    if (!selected || !reference.trim()) return;
    setLookingUp(true);
    setError('');
    setSearchResults(null);
    try {
      const data = await api<{ passage: BiblePassage }>(
        `/api/bibles/${selected.id}/passage?reference=${encodeURIComponent(reference)}`,
      );
      setPassage(data.passage);
    } catch (caught) {
      setPassage(null);
      setError(caught instanceof Error ? caught.message : 'Could not find that passage.');
    } finally {
      setLookingUp(false);
    }
  };

  const search = async () => {
    if (!selected || searchText.trim().length < 2) return;
    setLookingUp(true);
    setError('');
    setPassage(null);
    try {
      const data = await api<SearchResponse>(
        `/api/bibles/${selected.id}/search?q=${encodeURIComponent(searchText)}&limit=50`,
      );
      setSearchResults(data);
    } catch (caught) {
      setSearchResults(null);
      setError(caught instanceof Error ? caught.message : 'Could not search this translation.');
    } finally {
      setLookingUp(false);
    }
  };

  const addPassageToService = async () => {
    if (!passage || !targetServiceId) return;
    setAdding(true);
    try {
      await api(`/api/services/${targetServiceId}/items`, {
        method: 'POST',
        body: {
          type: 'scripture',
          reference: passage.reference,
          text: passage.verses.map((verse) => `${verse.verse} ${verse.text}`).join('\n'),
          themeId: 'midnight',
          meta: passage.verses.length
            ? {
                translationId: passage.translation.id,
                translation: passage.translation.abbreviation,
                reference: passage.reference,
                bookId: passage.verses[0]!.bookId,
                bookName: passage.verses[0]!.bookName,
                chapter: passage.verses[0]!.chapter,
                verseStart: passage.verses[0]!.verse,
                verseEnd: passage.verses[passage.verses.length - 1]!.verse,
              }
            : {},
        },
      });
      const service = services.find((item) => item.id === targetServiceId);
      notify(`Added ${passage.reference} to ${service?.title ?? 'the service'}.`, 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not add the passage to the service.', 'error');
    } finally {
      setAdding(false);
    }
  };

  const remove = async (translation: BibleTranslation) => {
    if (!window.confirm(`Delete ${translation.name} (${translation.abbreviation}) and all ${translation.verseCount.toLocaleString()} imported verses?`)) {
      return;
    }
    try {
      await api(`/api/bibles/${translation.id}`, { method: 'DELETE' });
      setTranslations((current) => current.filter((item) => item.id !== translation.id));
      if (selectedId === translation.id) {
        setSelectedId('');
        setPassage(null);
        setSearchResults(null);
      }
      notify('Bible translation deleted.', 'success');
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'Could not delete the translation.', 'error');
    }
  };

  return (
    <div className="page bible-page">
      <PageHeader
        eyebrow="Library"
        title="Bible"
        description="Import a licensed Bible translation, look up a reference, and send the passage into a service."
        actions={
          canEdit ? (
            <button type="button" className="button primary" onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Loader2 className="spin" size={17} /> : <UploadCloud size={17} />}
              {importing ? 'Importing…' : 'Import Bible'}
            </button>
          ) : null
        }
      />
      <input
        ref={fileRef}
        type="file"
        accept=".json,.xml,application/json,text/xml,application/xml"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = '';
        }}
      />

      <div className="bible-warning">
        <BookOpen size={17} />
        <span>
          Only import translations you are licensed to use. Anthem stores the translation's copyright text and displays
          it in the library; it does not grant rights to project copyrighted text.
        </span>
      </div>

      <div className="split-layout bible-layout">
        <section className="panel list-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">Translations</span>
              <h2>Available Bibles</h2>
            </div>
          </div>
          {loading ? (
            <Spinner label="Loading translations…" />
          ) : translations.length === 0 ? (
            <EmptyState
              title="No Bible translations yet"
              body="Import a JSON or XML Bible file. Anthem supports the common simple XML and nested JSON formats."
              action={
                canEdit ? (
                  <button type="button" className="button primary" onClick={() => fileRef.current?.click()}>
                    <UploadCloud size={16} /> Import Bible
                  </button>
                ) : null
              }
            />
          ) : (
            <div className="library-list">
              {translations.map((translation) => (
                <button
                  type="button"
                  className={translation.id === selectedId ? 'library-row active' : 'library-row'}
                  key={translation.id}
                  onClick={() => {
                    setSelectedId(translation.id);
                    setPassage(null);
                    setSearchResults(null);
                  }}
                >
                  <BookOpen size={17} />
                  <div>
                    <strong>{translation.name}</strong>
                    <span>
                      {translation.abbreviation} · {translation.language} ·{' '}
                      {translation.provider === 'api.bible' ? 'API.Bible' : `${translation.verseCount.toLocaleString()} verses`}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {canEdit ? (
            <ApiBiblePanel
              isAdmin={user?.role === 'admin'}
              translations={translations}
              onAdded={(translation) => {
                setTranslations((current) => (current.some((entry) => entry.id === translation.id) ? current : [...current, translation]));
                setSelectedId(translation.id);
              }}
            />
          ) : null}

          {importSummary ? (
            <div className="bible-import-summary">
              <strong>{importSummary.translation.abbreviation} imported</strong>
              <span>
                {importSummary.books} books · {importSummary.chapters.toLocaleString()} chapters ·{' '}
                {importSummary.verses.toLocaleString()} verses
              </span>
              {importSummary.warnings.map((warning) => <em key={warning}>{warning}</em>)}
            </div>
          ) : null}
        </section>

        <section className="panel detail-panel">
          {!selected ? (
            <EmptyState title="Choose a translation" body="Select a Bible from the library to look up a passage." />
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">{selected.abbreviation} · {selected.language}</span>
                  <h2>{selected.name}</h2>
                </div>
                {canEdit ? (
                  <button type="button" className="button danger-ghost" onClick={() => void remove(selected)}>
                    <Trash2 size={16} /> Delete
                  </button>
                ) : null}
              </div>

              {selected.copyright ? <p className="bible-copyright">{selected.copyright}</p> : null}

              <div className="bible-tools">
                <div className="bible-tool-row">
                  <Field label="Reference">
                    <input
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void lookup();
                        }
                      }}
                      placeholder="John 3:16-18"
                    />
                  </Field>
                  <button type="button" className="button primary" onClick={() => void lookup()} disabled={lookingUp}>
                    {lookingUp ? <Loader2 className="spin" size={16} /> : <BookOpen size={16} />} Look up
                  </button>
                </div>
                <div className="bible-tool-row">
                  <Field label="Search text">
                    <input
                      value={searchText}
                      onChange={(event) => setSearchText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void search();
                        }
                      }}
                      placeholder="everlasting life"
                    />
                  </Field>
                  <button type="button" className="button" onClick={() => void search()} disabled={lookingUp || searchText.trim().length < 2}>
                    <Search size={16} /> Search
                  </button>
                </div>
              </div>

              {error ? <div className="form-error">{error}</div> : null}

              {passage ? (
                <div className="bible-passage">
                  <div className="bible-passage-head">
                    <div>
                      <span className="eyebrow">{passage.translation.abbreviation}</span>
                      <h3>{passage.reference}</h3>
                    </div>
                    <span className="muted">{passage.verses.length} verse{passage.verses.length === 1 ? '' : 's'}</span>
                  </div>
                  {canEdit && services.length > 0 ? (
                    <div className="bible-add-row">
                      <select value={targetServiceId} onChange={(event) => setTargetServiceId(event.target.value)}>
                        {services.map((service) => (
                          <option value={service.id} key={service.id}>
                            {service.title} · {service.serviceDate}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="button primary" onClick={() => void addPassageToService()} disabled={adding}>
                        {adding ? <Loader2 className="spin" size={15} /> : <BookOpen size={15} />} Add to service
                      </button>
                    </div>
                  ) : null}
                  <div className="bible-verses">
                    {passage.verses.map((verse) => (
                      <p key={`${verse.bookId}-${verse.chapter}-${verse.verse}`}>
                        <sup>{verse.verse}</sup> {verse.text}
                      </p>
                    ))}
                  </div>
                </div>
              ) : null}

              {searchResults ? (
                <div className="bible-passage">
                  <div className="bible-passage-head">
                    <div>
                      <span className="eyebrow">{searchResults.translation.abbreviation}</span>
                      <h3>Search: “{searchResults.query}”</h3>
                    </div>
                    <span className="muted">{searchResults.verses.length} results</span>
                  </div>
                  <div className="bible-verses search">
                    {searchResults.verses.map((verse) => (
                      <p key={`${verse.bookId}-${verse.chapter}-${verse.verse}`}>
                        <strong>{verse.bookName} {verse.chapter}:{verse.verse}</strong> {verse.text}
                      </p>
                    ))}
                  </div>
                </div>
              ) : null}

              {!passage && !searchResults && !lookingUp ? (
                <div className="bible-empty">
                  <BookOpen size={28} />
                  <p>Enter a reference or search the text. Example references: “John 3:16”, “Psalm 23”, “Romans 8:28-39”.</p>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
