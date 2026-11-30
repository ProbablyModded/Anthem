import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Film, FileText, Loader2, Music2, Search, Sparkles, Video } from 'lucide-react';
import type { BiblePassage, BibleTranslation, Media, Service, ServiceItem, ServiceSection, Song } from '@anthem/shared';
import { getBuiltInStyleState, getThemes, searchSongs } from '@anthem/shared';
import { api, mediaThumbUrl } from '../api';
import { Field, Modal, Spinner, useToast } from '../components/ui';

type Tab = 'blank' | 'song' | 'scripture' | 'media' | 'note';

export function AddItemDialog({
  open,
  serviceId,
  section = 'service',
  onClose,
  onAdded,
}: {
  open: boolean;
  serviceId: string;
  /** The service section new items go into (the + on a section card). */
  section?: ServiceSection;
  onClose: () => void;
  onAdded: (item: ServiceItem, service: Service) => void;
}) {
  const { notify } = useToast();
  const [tab, setTab] = useState<Tab>('blank');
  const [songs, setSongs] = useState<Song[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [bibles, setBibles] = useState<BibleTranslation[]>([]);
  const [bibleId, setBibleId] = useState('');
  const [biblePassage, setBiblePassage] = useState<BiblePassage | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const [selectedMedia, setSelectedMedia] = useState<Media | null>(null);
  const [title, setTitle] = useState('New slides');
  const [themeId, setThemeId] = useState('midnight');
  const [maxLines, setMaxLines] = useState(4);
  const [verticalAlign, setVerticalAlign] = useState<'top' | 'middle' | 'bottom'>('middle');
  const [reference, setReference] = useState('');
  const [scripture, setScripture] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    Promise.all([api<{ songs: Song[] }>('/api/songs'), api<{ media: Media[] }>('/api/media')])
      .then(([songData, mediaData]) => {
        setSongs(songData.songs);
        setMedia(mediaData.media);
      })
      .catch((error) => notify(error.message, 'error'))
      .finally(() => setLoading(false));
    api<{ translations: BibleTranslation[] }>('/api/bibles')
      .then((data) => {
        setBibles(data.translations);
        setBibleId((current) => current || data.translations[0]?.id || '');
      })
      .catch(() => setBibles([]));
  }, [open, notify]);

  const filteredSongs = useMemo(() => {
    // Same search as the Songs page: title, author, CCLI number and lyrics, best match first.
    if (!search.trim()) return songs;
    return searchSongs(songs, search).map((entry) => entry.song);
  }, [songs, search]);

  const filteredMedia = useMemo(
    () => media.filter((item) => item.kind === 'image' || item.kind === 'video' || item.kind === 'audio'),
    [media],
  );

  const lookupScripture = async () => {
    if (!bibleId || !reference.trim()) return;
    setLookupLoading(true);
    setLookupError('');
    try {
      const data = await api<{ passage: BiblePassage }>(
        `/api/bibles/${bibleId}/passage?reference=${encodeURIComponent(reference)}`,
      );
      setBiblePassage(data.passage);
      setReference(data.passage.reference);
      setScripture(data.passage.verses.map((verse) => `${verse.verse} ${verse.text}`).join('\n'));
    } catch (error) {
      setBiblePassage(null);
      setLookupError(error instanceof Error ? error.message : 'Could not look up that passage.');
    } finally {
      setLookupLoading(false);
    }
  };

  const add = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { type: tab === 'note' ? 'note' : 'slides', themeId, section };
      if (tab === 'blank') {
        body.type = 'slides';
        body.title = title;
      } else if (tab === 'song') {
        if (!selectedSong) throw new Error('Choose a song first.');
        body.type = 'song';
        body.sourceId = selectedSong.id;
        body.maxLines = maxLines;
        body.verticalAlign = verticalAlign;
        body.meta = { maxLines, verticalAlign };
      } else if (tab === 'scripture') {
        if (!scripture.trim()) throw new Error('Type or paste the passage text first.');
        body.type = 'scripture';
        body.reference = reference || 'Scripture';
        body.text = scripture;
        body.maxLines = maxLines;
        body.verticalAlign = verticalAlign;
        body.meta = { scriptureText: scripture, linesPerSlide: maxLines, maxLines, verticalAlign };
        if (biblePassage?.verses.length) {
          const first = biblePassage.verses[0]!;
          const last = biblePassage.verses[biblePassage.verses.length - 1]!;
          body.meta = {
            translationId: biblePassage.translation.id,
            translation: biblePassage.translation.abbreviation,
            reference: biblePassage.reference,
            bookId: first.bookId,
            bookName: first.bookName,
            chapter: first.chapter,
            verseStart: first.verse,
            verseEnd: last.verse,
            scriptureText: scripture,
            linesPerSlide: maxLines,
            maxLines,
            verticalAlign,
          };
        }
      } else if (tab === 'media') {
        if (!selectedMedia) throw new Error('Choose an image or video first.');
        body.type = 'media';
        body.sourceId = selectedMedia.id;
      } else {
        body.type = 'note';
        body.title = title;
      }

      const data = await api<{ item: ServiceItem; service: Service }>(`/api/services/${serviceId}/items`, {
        method: 'POST',
        body,
      });
      onAdded(data.item, data.service);
      onClose();
      setTab('blank');
      setTitle('New slides');
      setSelectedSong(null);
      setSelectedMedia(null);
      setReference('');
      setScripture('');
      setBiblePassage(null);
      setLookupError('');
      setSearch('');
      setMaxLines(4);
      setVerticalAlign('middle');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not add the item.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const layoutOptions = (
    <div className="grid-2">
      <Field label="Max lines per slide" hint="Anthem paginates lyrics and scripture to this many lines.">
        <select value={maxLines} onChange={(event) => setMaxLines(Number(event.target.value))}>
          {[2, 3, 4, 5, 6, 7, 8].map((value) => (
            <option value={value} key={value}>{value} lines</option>
          ))}
        </select>
      </Field>
      <Field label="Text alignment">
        <select value={verticalAlign} onChange={(event) => setVerticalAlign(event.target.value as typeof verticalAlign)}>
          <option value="top">Top</option>
          <option value="middle">Middle</option>
          <option value="bottom">Bottom</option>
        </select>
      </Field>
    </div>
  );

  const themePicker = (
    <div className="field">
      <span className="field-label">Theme</span>
      <div className="theme-row">
        {getThemes().filter((theme) => !getBuiltInStyleState().deleted.includes(theme.id)).map((theme) => (
          <button
            type="button"
            key={theme.id}
            className={themeId === theme.id ? 'theme-swatch active' : 'theme-swatch'}
            onClick={() => setThemeId(theme.id)}
          >
            <span style={{ background: theme.background }}>
              <i style={{ background: theme.accent }} />
            </span>
            {theme.name}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      title={section === 'service' ? 'Add to service' : `Add to ${({ pre: 'Pre-Service Loop', warmup: 'Pre-Service Countdown', post: 'Post-Service Loop' } as const)[section]}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="button primary" onClick={add} disabled={busy || loading}>
            {busy ? 'Adding…' : 'Add to service'}
          </button>
        </>
      }
    >
      <div className="add-tabs">
        <button type="button" className={tab === 'blank' ? 'active' : ''} onClick={() => setTab('blank')}>
          <Sparkles size={16} /> Blank slides
        </button>
        <button type="button" className={tab === 'song' ? 'active' : ''} onClick={() => setTab('song')}>
          <Music2 size={16} /> Song
        </button>
        <button type="button" className={tab === 'scripture' ? 'active' : ''} onClick={() => setTab('scripture')}>
          <FileText size={16} /> Scripture
        </button>
        <button type="button" className={tab === 'media' ? 'active' : ''} onClick={() => setTab('media')}>
          <Film size={16} /> Media
        </button>
        <button type="button" className={tab === 'note' ? 'active' : ''} onClick={() => setTab('note')}>
          <FileText size={16} /> Note
        </button>
      </div>

      {loading ? <Spinner label="Loading library…" /> : null}

      {!loading && tab === 'blank' ? (
        <div className="form-stack">
          <Field label="Item title">
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Announcements" autoFocus />
          </Field>
          {themePicker}
          <p className="muted">Creates one blank 16:9 slide. Add text, images, and shapes in the editor.</p>
        </div>
      ) : null}

      {!loading && tab === 'song' ? (
        <div className="form-stack">
          <div className="search-box">
            <Search size={17} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search songs" autoFocus />
          </div>
          <div className="picker-list">
            {filteredSongs.length === 0 ? (
              <div className="empty-inline">No songs found. Add songs in the Songs library first.</div>
            ) : (
              filteredSongs.map((song) => (
                <button
                  type="button"
                  key={song.id}
                  className={selectedSong?.id === song.id ? 'picker-row active' : 'picker-row'}
                  onClick={() => setSelectedSong(song)}
                >
                  <Music2 size={17} />
                  <div>
                    <strong>{song.title}</strong>
                    <span>{song.author || 'Unknown author'}{song.songKey ? ` · ${song.songKey}` : ''}</span>
                  </div>
                  <span className="muted">{song.sections.length} sections</span>
                </button>
              ))
            )}
          </div>
          {layoutOptions}
          {themePicker}
        </div>
      ) : null}

      {!loading && tab === 'scripture' ? (
        <div className="form-stack">
          {bibles.length > 0 ? (
            <div className="bible-lookup-inline">
              <label className="field">
                <span className="field-label">Bible translation</span>
                <select value={bibleId} onChange={(event) => setBibleId(event.target.value)}>
                  {bibles.map((bible) => (
                    <option value={bible.id} key={bible.id}>
                      {bible.abbreviation} — {bible.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="bible-tool-row">
                <Field label="Reference">
                  <input
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void lookupScripture();
                      }
                    }}
                    placeholder="John 3:16-18"
                    autoFocus
                  />
                </Field>
                <button
                  type="button"
                  className="button primary"
                  onClick={() => void lookupScripture()}
                  disabled={lookupLoading || !reference.trim()}
                >
                  {lookupLoading ? <Loader2 className="spin" size={16} /> : <BookOpen size={16} />} Look up
                </button>
              </div>
              {lookupError ? <div className="form-error">{lookupError}</div> : null}
              {biblePassage ? (
                <div className="bible-lookup-result">
                  <BookOpen size={14} />
                  <span>
                    {biblePassage.translation.abbreviation} · {biblePassage.reference} · {biblePassage.verses.length} verse
                    {biblePassage.verses.length === 1 ? '' : 's'} placed below.
                  </span>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="muted">
              No Bible translation is imported yet. Paste the passage below, or import a JSON/XML Bible in the Bible library.
            </p>
          )}
          {bibles.length === 0 ? (
            <Field label="Reference">
              <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="John 3:16-18" />
            </Field>
          ) : null}
          <Field
            label="Passage text"
            hint="Look up a passage above, or paste text you are licensed to display. Anthem splits it into readable slides."
          >
            <textarea value={scripture} onChange={(event) => setScripture(event.target.value)} rows={10} placeholder="For God so loved the world…" />
          </Field>
          {layoutOptions}
          {themePicker}
        </div>
      ) : null}

      {!loading && tab === 'media' ? (
        <div className="form-stack">
          <div className="media-picker-grid compact-grid">
            {filteredMedia.length === 0 ? (
              <div className="empty-inline">No images, videos, or audio yet. Upload media first.</div>
            ) : (
              filteredMedia.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={selectedMedia?.id === item.id ? 'media-picker-card active' : 'media-picker-card'}
                  onClick={() => setSelectedMedia(item)}
                >
                  <div className="media-picker-thumb">
                    {item.kind === 'image' ? (
                      <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                    ) : item.thumbFilename ? (
                      <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                    ) : item.kind === 'audio' ? (
                      <Music2 size={28} />
                    ) : (
                      <Video size={28} />
                    )}
                  </div>
                  <strong>{item.originalName}</strong>
                </button>
              ))
            )}
          </div>
          {themePicker}
        </div>
      ) : null}

      {!loading && tab === 'note' ? (
        <div className="form-stack">
          <Field label="Note title">
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Production note" autoFocus />
          </Field>
          <p className="muted">Notes appear in the service plan and on the stage view, but not on the audience screen.</p>
        </div>
      ) : null}
    </Modal>
  );
}
