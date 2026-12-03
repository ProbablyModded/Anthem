import { useEffect, useMemo, useRef, useState } from 'react';
import type * as React from 'react';
import { ArrowDown, ArrowUp, GripVertical, Music2, Plus, RotateCcw, Search, Trash2, UploadCloud } from 'lucide-react';
import type { Song, SongArrangement, SongMatch, SongSection } from '@anthem/shared';
import {
  groupColor,
  groupShortLabel,
  newId,
  songArrangements,
  semitoneDistance,
  chordsInKey,
  keysLike,
  normalizeKeyName,
  sameKey,
} from '@anthem/shared';
import { api } from '../api';
import { songFromPlainText, songToPlainText } from '../songText';
import { ArrangementEditor } from '../editor/ArrangementEditor';
import { PageHeader } from '../components/Shell';
import { EmptyState, Field, Modal, Spinner, useToast } from '../components/ui';
import { SongSelectFiles } from '../components/SongSelectFiles';
import { CcliSongDetails } from '../components/CcliReporting';
import { SongFileImportButton } from '../components/SongImportSettings';
import { useAuth } from '../auth';
import { useSectionColors } from '../sectionColors';

/** All 12 keys in the song's mode, with the song's own spelling of its key (e.g. A# instead of Bb). */
function keyChoices(songKey: string): string[] {
  const own = normalizeKeyName(songKey);
  return keysLike(own).map((key) => (own && sameKey(key, own) ? own : key));
}

const newSection = (label = 'Verse 1'): SongSection => ({
  id: newId(),
  label,
  text: '',
  chords: '',
});

function normalizeArrangement(song: Song): string[] {
  const known = new Set(song.sections.map((section) => section.id));
  const arrangement = (song.arrangement ?? []).filter((id) => known.has(id));
  return arrangement.length > 0 ? arrangement : song.sections.map((section) => section.id);
}

function sectionKind(label: string): number {
  const value = label.toLowerCase().trim();
  if (/intro/.test(value)) return 0;
  if (/verse|^v\d/.test(value)) return 1;
  if (/pre[- ]?chorus/.test(value)) return 2;
  if (/chorus|^ch/.test(value)) return 3;
  if (/bridge|^br/.test(value)) return 4;
  if (/tag/.test(value)) return 5;
  if (/outro|ending/.test(value)) return 6;
  return 7;
}

export function Songs() {
  const { user } = useAuth();
  const { notify } = useToast();
  const sectionColors = useSectionColors();
  const [songs, setSongs] = useState<Song[]>([]);
  const [search, setSearch] = useState('');
  // While searching: how each song matched (title, author, CCLI number or a lyric line).
  const [matches, setMatches] = useState<Record<string, SongMatch>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Song | null>(null);
  const [draft, setDraft] = useState<Song | null>(null);
  const [saving, setSaving] = useState(false);
  const [lyricsMode, setLyricsMode] = useState<'sections' | 'text'>(() => {
    try {
      return localStorage.getItem('anthem.songs.lyricsMode') === 'text' ? 'text' : 'sections';
    } catch {
      return 'sections';
    }
  });
  const [plainText, setPlainText] = useState('');
  // View-only: show the chords in another key (the saved chords stay as they are).
  const [chordViewKey, setChordViewKey] = useState('');
  const [dragSection, setDragSection] = useState<number | null>(null);
  const [dropSection, setDropSection] = useState<number | null>(null);

  // Opening another song refreshes the plain-text view.
  useEffect(() => {
    if (draft) setPlainText(songToPlainText(draft));
    setChordViewKey('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id]);
  const canEdit = user?.role !== 'viewer';
  // SongSelect import runs in Anthem Presenter (its embedded browser). Inside the presenter this page
  // gets a small bridge; in a plain browser the button explains where to find it.
  const presenter = window.anthemPresenter;
  const [songSelectHelp, setSongSelectHelp] = useState<null | 'import' | 'key'>(null);
  const openSongSelect = (songId?: string) => {
    if (presenter) void presenter.openSongSelect(songId ? { songId } : {});
    else setSongSelectHelp(songId ? 'key' : 'import');
  };

  const load = async (query = '') => {
    setLoading(true);
    try {
      const data = await api<{ songs: Song[]; matches?: Record<string, SongMatch> }>(`/api/songs${query ? `?q=${encodeURIComponent(query)}` : ''}`);
      setSongs(data.songs);
      setMatches(query.trim() ? data.matches ?? {} : {});
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load songs.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  // Songs added in the presenter's SongSelect panel show up without a manual reload.
  const searchRef = useRef(search);
  searchRef.current = search;
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selected?.id ?? null;
  useEffect(() => {
    if (!presenter?.onSongsChanged) return;
    return presenter.onSongsChanged(() => {
      void load(searchRef.current);
      const id = selectedIdRef.current;
      if (id) {
        void api<{ song: Song }>(`/api/songs/${id}`)
          .then((data) => {
            // Only the SongSelect details change; unsaved edits to the song stay.
            setSelected((current) => (current?.id === id ? { ...current, source: data.song.source } : current));
            setDraft((current) => (current?.id === id ? { ...current, source: data.song.source } : current));
          })
          .catch(() => undefined);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const selectSong = (song: Song) => {
    setSelected(song);
    setDraft({ ...structuredClone(song), arrangement: normalizeArrangement(song) });
  };

  const startNew = () => {
    const now = new Date().toISOString();
    const sections = [newSection('Verse 1'), newSection('Chorus')];
    const song: Song = {
      id: '',
      title: '',
      author: '',
      ccli: '',
      copyright: '',
      songKey: '',
      tempo: '',
      sections,
      arrangement: sections.map((section) => section.id),
      createdAt: now,
      updatedAt: now,
    };
    setSelected(song);
    setDraft(song);
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.title.trim()) {
      notify('Give the song a title.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (draft.id) {
        // In plain-text mode, the typed lyrics win even if the box never lost focus.
        const lyrics = lyricsMode === 'text' ? songFromPlainText(plainText, draft) : { sections: draft.sections, arrangement: draft.arrangement };
        const saving = { ...draft, ...lyrics };
        const data = await api<{ song: Song; updatedItems?: number }>(`/api/songs/${draft.id}`, {
          method: 'PATCH',
          body: {
            title: draft.title,
            author: draft.author,
            ccli: draft.ccli,
            copyright: draft.copyright,
            songKey: draft.songKey,
            tempo: draft.tempo,
            sections: saving.sections,
            arrangement: normalizeArrangement(saving),
            arrangements: arrangementsOf(saving),
            activeArrangementId: draftActiveArrangement,
          },
        });
        setSelected(data.song);
        setDraft(data.song);
        setSongs((current) => current.map((song) => (song.id === data.song.id ? data.song : song)));
        notify(
          data.updatedItems
            ? `Song saved. Updated ${data.updatedItems} service item${data.updatedItems === 1 ? ' that uses' : 's that use'} it.`
            : 'Song saved.',
          'success',
        );
        setPlainText(songToPlainText(data.song));
      } else {
        const created = lyricsMode === 'text' ? { ...draft, ...songFromPlainText(plainText, draft) } : draft;
        const data = await api<{ song: Song }>('/api/songs', {
          method: 'POST',
          body: {
            title: draft.title,
            author: draft.author,
            ccli: draft.ccli,
            copyright: draft.copyright,
            songKey: draft.songKey,
            tempo: draft.tempo,
            sections: created.sections,
            arrangement: normalizeArrangement(created),
            arrangements: arrangementsOf(created),
            activeArrangementId: draftActiveArrangement,
          },
        });
        setSelected(data.song);
        setDraft(data.song);
        setSongs((current) => [data.song, ...current]);
        notify('Song created.', 'success');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the song.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!selected?.id) return;
    if (!window.confirm(`Delete “${selected.title}”? Services that already use it keep their slides.`)) return;
    try {
      await api(`/api/songs/${selected.id}`, { method: 'DELETE' });
      setSongs((current) => current.filter((song) => song.id !== selected.id));
      setSelected(null);
      setDraft(null);
      notify('Song deleted.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete the song.', 'error');
    }
  };

  const updateSection = (id: string, patch: Partial<SongSection>) => {
    setDraft((current) =>
      current
        ? { ...current, sections: current.sections.map((section) => (section.id === id ? { ...section, ...patch } : section)) }
        : current,
    );
  };

  const addSection = () => {
    setDraft((current) => {
      if (!current) return current;
      const section = newSection(`Section ${current.sections.length + 1}`);
      return {
        ...current,
        sections: [...current.sections, section],
        arrangement: [...current.arrangement, section.id],
      };
    });
  };


  const chooseLyricsMode = (mode: 'sections' | 'text') => {
    setLyricsMode(mode);
    try {
      localStorage.setItem('anthem.songs.lyricsMode', mode);
    } catch {
      // Not remembered.
    }
  };

  /** Turns the plain-text lyrics back into sections (keeping ids, chords and order). */
  const applyPlainText = () => {
    setDraft((current) => (current ? { ...current, ...songFromPlainText(plainText, current) } : current));
  };

  /** All arrangements, with the one being edited holding the current order. */
  const arrangementsOf = (song: Song): SongArrangement[] => {
    const list = songArrangements(song);
    const activeId = list.some((entry) => entry.id === song.activeArrangementId) ? song.activeArrangementId : list[0]!.id;
    return list.map((entry) => (entry.id === activeId ? { ...entry, order: song.arrangement } : entry));
  };
  const draftArrangements = draft ? arrangementsOf(draft) : [];
  const draftActiveArrangement =
    draft && draftArrangements.some((entry) => entry.id === draft.activeArrangementId)
      ? draft.activeArrangementId!
      : draftArrangements[0]?.id ?? 'default';

  const switchArrangement = (id: string) => {
    setDraft((current) => {
      if (!current) return current;
      const arrangements = arrangementsOf(current);
      const target = arrangements.find((entry) => entry.id === id);
      return target ? { ...current, arrangements, activeArrangementId: id, arrangement: target.order } : current;
    });
  };

  const createArrangement = (name: string, order: string[]) => {
    setDraft((current) => {
      if (!current) return current;
      const entry = { id: newId(), name, order };
      return { ...current, arrangements: [...arrangementsOf(current), entry], activeArrangementId: entry.id, arrangement: order };
    });
  };

  const deleteArrangement = (id: string) => {
    setDraft((current) => {
      if (!current) return current;
      const arrangements = arrangementsOf(current).filter((entry) => entry.id !== id);
      const next = arrangements[0];
      return next ? { ...current, arrangements, activeArrangementId: next.id, arrangement: next.order } : current;
    });
  };

  /** Moves a section card. If the song plays in its natural order, the order follows. */
  const moveSection = (from: number, to: number) => {
    setDraft((current) => {
      if (!current || from < 0 || from >= current.sections.length) return current;
      const target = Math.max(0, Math.min(current.sections.length, to));
      if (target === from || target === from + 1) return current;
      const sections = current.sections.slice();
      const [moved] = sections.splice(from, 1);
      sections.splice(from < target ? target - 1 : target, 0, moved!);
      const natural = current.sections.map((section) => section.id);
      const followsNatural = current.arrangement.join('|') === natural.join('|');
      return { ...current, sections, arrangement: followsNatural ? sections.map((section) => section.id) : current.arrangement };
    });
  };

  const useDefaultOrder = () => {
    setDraft((current) =>
      current ? { ...current, arrangement: current.sections.map((section) => section.id) } : current,
    );
  };

  const transposeSong = (targetKey: string) => {
    if (!draft) return;
    const fromKey = draft.songKey.trim();
    if (!fromKey) {
      notify('Set the song’s current key before transposing.', 'error');
      return;
    }
    const semitones = semitoneDistance(fromKey, targetKey);
    if (semitones === null) {
      notify('That current key could not be read. Use a key like G, Bb, or F#m.', 'error');
      return;
    }
    if (normalizeKeyName(fromKey) === normalizeKeyName(targetKey)) {
      notify(`The song is already in ${fromKey}.`, 'success');
      return;
    }
    const nextKey = normalizeKeyName(targetKey);
    const hasChords = draft.sections.some((section) => (section.chords ?? '').trim());
    setDraft({
      ...draft,
      songKey: nextKey,
      sections: draft.sections.map((section) => ({
        ...section,
        chords: chordsInKey(section.chords ?? '', fromKey, nextKey),
      })),
    });
    notify(
      hasChords
        ? `Transposed from ${fromKey} to ${nextKey}.`
        : `Key changed from ${fromKey} to ${nextKey}; add stage chords to transpose a chart.`,
      'success',
    );
  };

  const useGroupedOrder = () => {
    setDraft((current) => {
      if (!current) return current;
      const arrangement = current.sections
        .map((section, index) => ({ section, index }))
        .sort((a, b) => sectionKind(a.section.label) - sectionKind(b.section.label) || a.index - b.index)
        .map((entry) => entry.section.id);
      return { ...current, arrangement };
    });
  };

  // Search results keep the server's ranking (best match first); the library is alphabetical.
  const searching = search.trim().length > 0;
  const sortedSongs = useMemo(
    () => (searching ? songs : [...songs].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))),
    [songs, searching],
  );

  return (
    <div className="page songs-page">
      <PageHeader
        eyebrow="Library"
        title="Songs"
        description="Keep lyrics, keys, and CCLI details ready for the service."
        actions={
          canEdit ? (
            <div className="button-row">
              <button type="button" className="button ghost" onClick={() => openSongSelect()}>
                <UploadCloud size={17} /> Import from SongSelect
              </button>
              <button type="button" className="button primary" onClick={startNew}>
                <Plus size={17} /> New song
              </button>
            </div>
          ) : null
        }
      />

      <div className="split-layout">
        <section className="panel list-panel">
          <div className="search-box">
            <Search size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search title, lyrics, author or CCLI #"
              aria-label="Search songs by title, lyrics, author or CCLI number"
            />
          </div>
          {searching && !loading && sortedSongs.length > 0 ? (
            <p className="muted song-search-count">{`${sortedSongs.length} song${sortedSongs.length === 1 ? '' : 's'}`}</p>
          ) : null}
          {loading ? (
            <Spinner label="Loading songs…" />
          ) : sortedSongs.length === 0 ? (
            searching ? (
              <EmptyState title="No matching songs" body="Try fewer words, part of a lyric line, or the CCLI number." />
            ) : (
              <EmptyState title="No songs yet" body="Add your first song or import lyrics from your current software." />
            )
          ) : (
            <div className="library-list">
              {sortedSongs.map((song) => (
                <button
                  type="button"
                  key={song.id}
                  onClick={() => selectSong(song)}
                  className={selected?.id === song.id ? 'library-row active' : 'library-row'}
                >
                  <Music2 size={17} />
                  <div>
                    <strong>{song.title}</strong>
                    <span>{song.author || 'Unknown author'}{song.songKey ? ` · Key ${song.songKey}` : ''}</span>
                    {searching && matches[song.id]?.field === 'ccli' ? <span className="song-match">CCLI # {song.ccli}</span> : null}
                    {searching && matches[song.id]?.snippet ? (
                      <span className="song-match" title={matches[song.id]!.snippet}>
                        {matches[song.id]!.section ? <em>{matches[song.id]!.section}: </em> : null}“{matches[song.id]!.snippet}”
                      </span>
                    ) : null}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel detail-panel">
          {!draft ? (
            <EmptyState title="Select a song" body="Choose a song from the library to edit it, or create a new one." />
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">Song editor</span>
                  <h2>{draft.title || 'New song'}</h2>
                </div>
                <div className="button-row">
                  {draft.id ? (
                    <button type="button" className="button danger-ghost" onClick={remove} disabled={!canEdit}>
                      <Trash2 size={16} /> Delete
                    </button>
                  ) : null}
                  <button type="button" className="button primary" onClick={save} disabled={!canEdit || saving}>
                    {saving ? 'Saving…' : 'Save song'}
                  </button>
                </div>
              </div>

              <div className="grid-2">
                <Field label="Title">
                  <input
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    placeholder="Song title"
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="Author">
                  <input
                    value={draft.author}
                    onChange={(event) => setDraft({ ...draft, author: event.target.value })}
                    placeholder="Author or source"
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="Key">
                  <input
                    value={draft.songKey}
                    onChange={(event) => setDraft({ ...draft, songKey: event.target.value })}
                    placeholder="G"
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="Tempo">
                  <input
                    value={draft.tempo}
                    onChange={(event) => setDraft({ ...draft, tempo: event.target.value })}
                    placeholder="72"
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="CCLI number">
                  <input
                    value={draft.ccli}
                    onChange={(event) => setDraft({ ...draft, ccli: event.target.value })}
                    placeholder="1234567"
                    disabled={!canEdit}
                  />
                </Field>
                <Field label="Copyright" hint="Shown as a small footer on song slides.">
                  <input
                    value={draft.copyright}
                    onChange={(event) => setDraft({ ...draft, copyright: event.target.value })}
                    placeholder="© 2024 Publisher / author"
                    disabled={!canEdit}
                  />
                </Field>
              </div>

              {draft.ccliMeta ? <CcliSongDetails meta={draft.ccliMeta} /> : null}

              {draft.source && draft.id ? <SongSelectFiles song={draft} canEdit={canEdit} onGetAnotherKey={() => openSongSelect(draft.id)} /> : null}

              <div className="transpose-bar">
                <div>
                  <span className="eyebrow">Transpose</span>
                  <strong>{draft.songKey ? `Current key: ${draft.songKey}` : 'Set the current key first'}</strong>
                </div>
                <select
                  value=""
                  onChange={(event) => {
                    if (event.target.value) transposeSong(event.target.value);
                  }}
                  disabled={!canEdit || !draft.songKey.trim()}
                  title="Transpose the key and every stage chord chart"
                >
                  <option value="">Choose target key…</option>
                  {keysLike(draft.songKey).map((key) => (
                    <option value={key} key={key}>{key}</option>
                  ))}
                </select>
              </div>

              {draft.songKey.trim() && draft.sections.some((section) => (section.chords ?? '').trim()) ? (
                <div className="transpose-bar chords-view-bar" data-testid="chords-view-bar">
                  <div>
                    <span className="eyebrow">Show chords in</span>
                    <strong>
                      {chordViewKey && chordViewKey !== draft.songKey
                        ? `${chordViewKey}, from ${draft.songKey} (the saved chords stay in ${draft.songKey})`
                        : `${draft.songKey} (as saved)`}
                    </strong>
                  </div>
                  <select
                    value={chordViewKey || draft.songKey}
                    onChange={(event) => setChordViewKey(event.target.value === draft.songKey ? '' : event.target.value)}
                    aria-label="Show chords in key"
                    title="View the chords in another key without changing the song"
                  >
                    {keyChoices(draft.songKey).map((key) => (
                      <option value={key} key={key}>{key}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="arrangement-panel">
                <div className="arrangement-head">
                  <div>
                    <span className="eyebrow">Song order</span>
                    <h3>Arrangement</h3>
                  </div>
                  <div className="arrangement-presets">
                    <button type="button" className="button small ghost" onClick={useDefaultOrder} disabled={!canEdit}>
                      <RotateCcw size={13} /> Natural order
                    </button>
                    <button type="button" className="button small ghost" onClick={useGroupedOrder} disabled={!canEdit}>
                      Group verse / chorus / bridge
                    </button>
                  </div>
                </div>
                <ArrangementEditor
                  groups={draft.sections.map((section) => ({ id: section.id, label: section.label }))}
                  arrangements={draftArrangements}
                  activeId={draftActiveArrangement}
                  order={draft.arrangement}
                  readOnly={!canEdit}
                  onOrder={(order) => setDraft((current) => (current ? { ...current, arrangement: order } : current))}
                  onSwitch={switchArrangement}
                  onCreate={createArrangement}
                  onRename={(id, name) =>
                    setDraft((current) =>
                      current
                        ? { ...current, arrangements: arrangementsOf(current).map((entry) => (entry.id === id ? { ...entry, name } : entry)) }
                        : current,
                    )
                  }
                  onDelete={deleteArrangement}
                />
                <p className="arrangement-hint">
                  Click or drag a song component into the arrangement, drag chips to reorder, and use the chip buttons to
                  repeat or remove it from this arrangement. Removing a chip never deletes the section; to delete a
                  section for good, remove it in the Plain text editor. Add a section called “Blank Slide” for a clear screen. Keep several arrangements (for
                  example Sunday, Acoustic, Short) and pick one per service.
                </p>
              </div>
              <div className="section-heading">
                <h3>Lyrics</h3>
                <div className="button-row">
                  <div className="segmented compact" role="group" aria-label="Lyrics editor">
                    <button
                      type="button"
                      className={lyricsMode === 'sections' ? 'active' : ''}
                      onClick={() => {
                        if (lyricsMode === 'text') applyPlainText();
                        chooseLyricsMode('sections');
                      }}
                    >
                      Sections
                    </button>
                    <button
                      type="button"
                      className={lyricsMode === 'text' ? 'active' : ''}
                      onClick={() => {
                        setPlainText(songToPlainText(draft));
                        chooseLyricsMode('text');
                      }}
                    >
                      Plain text
                    </button>
                  </div>
                  {lyricsMode === 'sections' ? (
                    <button type="button" className="button small ghost" onClick={addSection} disabled={!canEdit}>
                      <Plus size={14} /> Add section
                    </button>
                  ) : null}
                </div>
              </div>

              {lyricsMode === 'text' ? (
                <div className="song-plain-text">
                  <textarea
                    value={plainText}
                    onChange={(event) => setPlainText(event.target.value)}
                    onBlur={applyPlainText}
                    rows={Math.min(40, Math.max(14, plainText.split('\n').length + 2))}
                    spellCheck
                    disabled={!canEdit}
                    placeholder={'[Verse 1]\nAmazing grace, how sweet the sound\nThat saved a wretch like me\n\n[Chorus]\n…'}
                  />
                  <p className="muted">
                    To drag sections into a new order, switch to <strong>Sections</strong>, or drag the chips in the
                    arrangement above. Start each section with its label in brackets, like <code>[Verse 1]</code> or <code>[Chorus]</code>.
                    Plain headings such as <code>Verse 2</code> or <code>Bridge</code> on their own line work too. Sections
                    keep their chords and their place in the arrangement when the label stays the same. Each section
                    appears once here; a blank line inside a section starts a new slide. The playing order lives in
                    the Arrangement.
                  </p>
                </div>
              ) : null}

              {lyricsMode === 'sections' ? (
                <p className="muted" style={{ fontSize: 12, margin: '0 0 6px' }}>
                  Drag the handle to reorder sections. To delete a section permanently, use the Plain text editor.
                </p>
              ) : null}
              <div className="song-sections" hidden={lyricsMode === 'text'}>
                {draft.sections.map((section, index) => (
                  <div
                    className={`song-section ${dragSection === index ? 'dragging' : ''} ${dropSection === index ? 'drop-before' : ''} ${dropSection === draft.sections.length && index === draft.sections.length - 1 ? 'drop-after' : ''}`}
                    key={section.id}
                    style={{ ['--group-color' as string]: groupColor(section.label) }}
                    draggable={canEdit && dragSection === index}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', section.label);
                    }}
                    onDragEnd={() => {
                      setDragSection(null);
                      setDropSection(null);
                    }}
                    onDragOver={(event) => {
                      if (dragSection === null) return;
                      event.preventDefault();
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropSection(event.clientY < bounds.top + bounds.height / 2 ? index : index + 1);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragSection !== null && dropSection !== null) moveSection(dragSection, dropSection);
                      setDragSection(null);
                      setDropSection(null);
                    }}
                  >
                    <div className="song-section-head">
                      <span
                        className="song-section-grip"
                        title="Drag to reorder"
                        onMouseDown={() => canEdit && setDragSection(index)}
                        onMouseUp={() => setDragSection(null)}
                      >
                        <GripVertical size={15} />
                      </span>
                      <span
                        className="song-section-chip"
                        title={`${section.label || 'Section'} (right-click to change the color)`}
                        onContextMenu={(event) => sectionColors.openMenu(event, section.label)}
                      >
                        {groupShortLabel(section.label || '?')}
                      </span>
                      <button type="button" className="tiny-button" title="Move up" onClick={() => moveSection(index, index - 1)} disabled={!canEdit || index === 0}>
                        <ArrowUp size={13} />
                      </button>
                      <button type="button" className="tiny-button" title="Move down" onClick={() => moveSection(index, index + 2)} disabled={!canEdit || index === draft.sections.length - 1}>
                        <ArrowDown size={13} />
                      </button>
                      <input
                        value={section.label}
                        onChange={(event) => updateSection(section.id, { label: event.target.value })}
                        placeholder={`Section ${index + 1}`}
                        disabled={!canEdit}
                      />

                    </div>
                    <textarea
                      value={section.text}
                      onChange={(event) => updateSection(section.id, { text: event.target.value })}
                      placeholder="Lyrics for this section…"
                      rows={5}
                      disabled={!canEdit}
                    />
                    <details className="chord-editor" open={Boolean(section.chords)}>
                      <summary>
                        Stage chords
                        {(section.chords ?? '').trim() ? <span className="chord-added">added</span> : null}
                      </summary>
                      <textarea
                        value={section.chords ?? ''}
                        onChange={(event) => updateSection(section.id, { chords: event.target.value })}
                        placeholder={'G       D/F#\nEm      C'}
                        rows={4}
                        disabled={!canEdit}
                      />
                      {chordViewKey && chordViewKey !== draft.songKey && (section.chords ?? '').trim() ? (
                        <div className="chords-in-key" data-testid="chords-in-key">
                          <span className="eyebrow">In {chordViewKey}</span>
                          <pre>{chordsInKey(section.chords ?? '', draft.songKey, chordViewKey)}</pre>
                        </div>
                      ) : null}
                      <p className="muted">
                        Chord lines for the band and stage display. Use one line per chord phrase, for example
                        {' '}<code>G  D/F#  Em  C</code>. Bracket chords like <code>[G]</code> work too.
                        Transposing the song updates these chords; audience slides stay lyrics-only.
                      </p>
                    </details>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
      <Modal
        open={songSelectHelp !== null}
        title={songSelectHelp === 'key' ? 'PDF in another key' : 'Import from SongSelect'}
        onClose={() => setSongSelectHelp(null)}
        footer={<button type="button" className="button primary" onClick={() => setSongSelectHelp(null)}>OK</button>}
      >
        <div className="songselect-help">
          <p>
            SongSelect import runs in <strong>Anthem Presenter</strong>, where CCLI SongSelect opens in its own window
            and you sign in with your CCLI account. A web browser can't do that part.
          </p>
          <ol>
            <li>Open Anthem Presenter on this computer or the booth computer.</li>
            <li>Click the music-note button (SongSelect) in its top bar.</li>
            <li>
              {songSelectHelp === 'key'
                ? 'Choose "Imported songs", then "PDF in another key…" for this song. (Optional: Anthem already shows the chords in all 12 keys.)'
                : 'Find a song and click "Add this song". Pick a key or keep the default.'}
            </li>
          </ol>
          <p className="muted">Imported songs, their chord and lead sheet PDFs and CCLI details show up here in Songs.</p>
          {songSelectHelp === 'import' && canEdit ? (
            <div className="songselect-help-files">
              <p>
                <strong>Or import files you downloaded from SongSelect</strong> (.usr, lyrics .txt, or ChordPro). Chords
                come in as the song's chord chart, in any key.
              </p>
              <SongFileImportButton
                className="button small"
                onImported={(imported) => {
                  setSongSelectHelp(null);
                  void load(search);
                  if (imported.length === 1) selectSong(imported[0]!);
                }}
              />
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
