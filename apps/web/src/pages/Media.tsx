import { useEffect, useMemo, useRef, useState } from 'react';
import type * as React from 'react';
import {
  Check,
  ChevronRight,
  Film,
  Folder,
  FolderPen,
  FolderInput,
  Music,
  Search,
  Tag,
  Trash2,
  UploadCloud,
  Video,
  X,
} from 'lucide-react';
import type { Media } from '@anthem/shared';
import { findFolder, folderName, folderSegments, folderTree, joinFolder, parentFolder } from '@anthem/shared';
import { api, formatBytes, formatDuration, mediaFileUrl, mediaThumbUrl, uploadMedia } from '../api';
import { PageHeader, StatusBadge } from '../components/Shell';
import { EmptyState, Field, Modal, Spinner, useToast } from '../components/ui';
import { ImageEditor } from '../editor/ImageEditor';
import { useAuth } from '../auth';
import {
  MEDIA_SORTS,
  MEDIA_TYPE_FILTERS,
  MEDIA_TYPE_LABELS,
  NO_FOLDER,
  filterMedia,
  mediaFolders,
  mediaTags,
  mediaTypeCounts,
  readStoredChoice,
  splitTags,
  storeChoice,
  type MediaSort,
  type MediaTypeFilter,
} from '../mediaFilters';

const TYPE_FILTERS: MediaTypeFilter[] = MEDIA_TYPE_FILTERS;
const MEDIA_DRAG = 'application/x-anthem-media';
const SORT_VALUES = MEDIA_SORTS.map(([value]) => value);

export function MediaLibrary() {
  const { user } = useAuth();
  const { notify } = useToast();
  const [media, setMedia] = useState<Media[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Media | null>(null);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<MediaTypeFilter>(() =>
    readStoredChoice('anthem.media.type', TYPE_FILTERS, 'all'),
  );
  const [sort, setSort] = useState<MediaSort>(() => readStoredChoice('anthem.media.sort', SORT_VALUES, 'newest'));
  const [folderFilter, setFolderFilter] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [folderDraft, setFolderDraft] = useState('');
  const [trimStartDraft, setTrimStartDraft] = useState(0);
  const [trimEndDraft, setTrimEndDraft] = useState(0);
  const [usage, setUsage] = useState<Array<{ id: string; title: string; serviceDate: string }>>([]);
  const [savingTags, setSavingTags] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [editingImage, setEditingImage] = useState(false);
  const [replacing, setReplacing] = useState(0);
  const replaceRef = useRef<HTMLInputElement | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [bulkFolder, setBulkFolder] = useState('');
  const [bulkAddTags, setBulkAddTags] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [folderNameDraft, setFolderNameDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const canEdit = user?.role !== 'viewer';
  const selecting = selected.length > 0;

  const load = async () => {
    try {
      const data = await api<{ media: Media[] }>('/api/media');
      setMedia(data.media);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load media.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    setTagDraft(preview?.tags.join(', ') ?? '');
    setNameDraft(preview?.originalName ?? '');
    setEditingImage(false);
    setFolderDraft(preview?.folder ?? '');
    setTrimStartDraft(preview?.trimStart ?? 0);
    setTrimEndDraft(preview?.trimEnd ?? 0);
    setUsage([]);
    if (!preview) return;
    api<{ services: Array<{ id: string; title: string; serviceDate: string }> }>(
      `/api/media/${preview.id}/usage`,
    )
      .then((data) => setUsage(data.services))
      .catch(() => setUsage([]));
  }, [preview?.id]);

  // Drop selections for items that no longer exist (deleted elsewhere or by a bulk delete).
  useEffect(() => {
    setSelected((current) => current.filter((id) => media.some((item) => item.id === id)));
  }, [media]);

  const folders = useMemo(() => mediaFolders(media), [media]);
  const tree = useMemo(() => folderTree(media), [media]);
  // The folder being browsed: its subfolders show as chips, its items (and its subfolders' items) below.
  const openFolder = folderFilter && folderFilter !== NO_FOLDER ? folderFilter : '';
  const subfolders = useMemo(() => (openFolder ? findFolder(tree, openFolder)?.children ?? [] : tree), [tree, openFolder]);
  const tags = useMemo(() => mediaTags(media), [media]);
  const typeCounts = useMemo(() => mediaTypeCounts(media), [media]);
  const unfiledCount = useMemo(() => media.filter((item) => !item.folder).length, [media]);

  const filteredMedia = useMemo(
    () => filterMedia(media, { search, type: typeFilter, folder: folderFilter, tags: tagFilter, sort }),
    [media, search, typeFilter, folderFilter, tagFilter, sort],
  );
  const filtersActive = Boolean(search.trim() || typeFilter !== 'all' || folderFilter || tagFilter.length > 0);
  const selectedTags = useMemo(
    () => mediaTags(media.filter((item) => selected.includes(item.id))),
    [media, selected],
  );
  const allVisibleSelected = filteredMedia.length > 0 && filteredMedia.every((item) => selected.includes(item.id));

  useEffect(() => {
    if (!media.some((item) => item.status === 'processing')) return;
    const timer = window.setInterval(() => {
      api<{ media: Media[] }>('/api/media')
        .then((data) => setMedia(data.media))
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [media]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (preview) return;
      if (event.key === 'Escape' && selected.length > 0) setSelected([]);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && canEdit) {
        event.preventDefault();
        setSelected(filteredMedia.map((item) => item.id));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview, selected.length, filteredMedia, canEdit]);

  const chooseType = (value: MediaTypeFilter) => {
    setTypeFilter(value);
    storeChoice('anthem.media.type', value);
  };

  const chooseSort = (value: MediaSort) => {
    setSort(value);
    storeChoice('anthem.media.sort', value);
  };

  const toggleTagFilter = (tag: string) => {
    setTagFilter((current) =>
      current.some((value) => value.toLowerCase() === tag.toLowerCase())
        ? current.filter((value) => value.toLowerCase() !== tag.toLowerCase())
        : [...current, tag],
    );
  };

  const clearFilters = () => {
    setSearch('');
    chooseType('all');
    setFolderFilter('');
    setTagFilter([]);
  };

  const uploadFiles = async (files: FileList | File[]) => {
    if (!canEdit) return;
    const list = Array.from(files);
    for (const file of list) {
      const key = `${file.name}-${file.size}`;
      setUploading((current) => ({ ...current, [key]: 0 }));
      try {
        const data = await uploadMedia(file, (percent) => {
          setUploading((current) => ({ ...current, [key]: percent }));
        });
        let uploaded = data.media;
        // Files dropped while a folder is open go into that folder.
        if (folderFilter && folderFilter !== NO_FOLDER) {
          const moved = await api<{ media: Media }>(`/api/media/${uploaded.id}`, {
            method: 'PATCH',
            body: { folder: folderFilter },
          }).catch(() => null);
          if (moved) uploaded = moved.media;
        }
        setMedia((current) => [uploaded, ...current]);
        notify(`${file.name} uploaded.`, 'success');
      } catch (error) {
        notify(error instanceof Error ? error.message : `Could not upload ${file.name}.`, 'error');
      } finally {
        setUploading((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
    }
  };

  const saveTags = async () => {
    if (!preview || !canEdit) return;
    setSavingTags(true);
    try {
      const data = await api<{ media: Media }>(`/api/media/${preview.id}`, {
        method: 'PATCH',
        body: {
          ...(nameDraft.trim() && nameDraft.trim() !== preview.originalName ? { name: nameDraft.trim() } : {}),
          tags: splitTags(tagDraft),
          folder: folderDraft,
          ...(preview.kind === 'video' ? { trimStart: trimStartDraft, trimEnd: trimEndDraft } : {}),
        },
      });
      setMedia((current) => current.map((item) => (item.id === data.media.id ? data.media : item)));
      setPreview(data.media);
      notify('Media details saved.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save tags.', 'error');
    } finally {
      setSavingTags(false);
    }
  };

  const onCardClick = (event: React.MouseEvent, item: Media) => {
    if (canEdit && event.shiftKey && anchorId) {
      const ids = filteredMedia.map((entry) => entry.id);
      const from = ids.indexOf(anchorId);
      const to = ids.indexOf(item.id);
      if (from !== -1 && to !== -1) {
        const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
        setSelected((current) => [...new Set([...current, ...range])]);
        return;
      }
    }
    if (canEdit && (selecting || event.ctrlKey || event.metaKey)) {
      toggleSelected(item.id);
      return;
    }
    setPreview(item);
  };

  const toggleSelected = (id: string) => {
    setAnchorId(id);
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  };

  const toggleAllVisible = () => {
    const visible = filteredMedia.map((item) => item.id);
    setSelected((current) =>
      allVisibleSelected ? current.filter((id) => !visible.includes(id)) : [...new Set([...current, ...visible])],
    );
  };

  const runBulk = async (body: Record<string, unknown>, message: string) => {
    if (selected.length === 0) return;
    setBulkBusy(true);
    try {
      const data = await api<{ media: Media[] }>('/api/media/bulk', {
        method: 'PATCH',
        body: { ids: selected, ...body },
      });
      const byId = new Map(data.media.map((item) => [item.id, item]));
      setMedia((current) => current.map((item) => byId.get(item.id) ?? item));
      notify(message, 'success');
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not update the selected media.', 'error');
      return false;
    } finally {
      setBulkBusy(false);
    }
  };

  const countLabel = (count: number) => `${count} item${count === 1 ? '' : 's'}`;

  /** Moves items into a folder ('' takes them out of every folder). */
  const moveItems = async (ids: string[], folder: string) => {
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const data = await api<{ media: Media[] }>('/api/media/bulk', { method: 'PATCH', body: { ids, folder } });
      const byId = new Map(data.media.map((item) => [item.id, item]));
      setMedia((current) => current.map((item) => byId.get(item.id) ?? item));
      notify(folder ? `Moved ${countLabel(ids.length)} to ${folder}.` : `Took ${countLabel(ids.length)} out of their folders.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not move the media.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  /** Drop target props for a folder chip: media cards dragged onto it move there. */
  const folderDrop = (folder: string) =>
    canEdit
      ? {
          onDragOver: (event: React.DragEvent) => {
            if (!event.dataTransfer.types.includes(MEDIA_DRAG)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setDropFolder(folder);
          },
          onDragLeave: () => setDropFolder((current) => (current === folder ? null : current)),
          onDrop: (event: React.DragEvent) => {
            const ids = event.dataTransfer.getData(MEDIA_DRAG).split(',').filter(Boolean);
            if (ids.length === 0) return;
            event.preventDefault();
            setDropFolder(null);
            void moveItems(ids, folder);
          },
        }
      : {};

  const renameFolder = async (from: string, name: string) => {
    const to = joinFolder(parentFolder(from), name.replace(/\//g, ' '));
    if (!to || to === from) {
      setRenamingFolder(null);
      return;
    }
    try {
      const data = await api<{ moved: number; folder: string }>('/api/media/folders/rename', { method: 'POST', body: { from, to } });
      await load();
      if (folderFilter === from || folderFilter.startsWith(`${from}/`)) setFolderFilter(`${data.folder}${folderFilter.slice(from.length)}`);
      notify(`Renamed ${folderName(from)} to ${folderName(data.folder)} (${countLabel(data.moved)}).`, 'success');
      setRenamingFolder(null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not rename the folder.', 'error');
    }
  };

  const ungroupFolder = async (folder: string) => {
    if (!window.confirm(`Remove the folder “${folderName(folder)}”? Its items (and subfolders) move up to ${parentFolder(folder) || 'no folder'}. Nothing is deleted.`)) return;
    try {
      const data = await api<{ moved: number }>('/api/media/folders/rename', { method: 'POST', body: { from: folder, to: '' } });
      await load();
      setFolderFilter(parentFolder(folder));
      notify(`Removed the folder ${folderName(folder)}; ${countLabel(data.moved)} moved up.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not remove the folder.', 'error');
    }
  };

  const moveSelected = async (folder: string) => {
    const ok = await runBulk(
      { folder },
      folder ? `Moved ${countLabel(selected.length)} to ${folder}.` : `Removed ${countLabel(selected.length)} from their folders.`,
    );
    if (ok) setBulkFolder('');
  };

  const addSelectedTags = async () => {
    const addTags = splitTags(bulkAddTags);
    if (addTags.length === 0) return;
    const ok = await runBulk({ addTags }, `Tagged ${countLabel(selected.length)} with ${addTags.join(', ')}.`);
    if (ok) setBulkAddTags('');
  };

  const removeSelectedTag = (tag: string) =>
    void runBulk({ removeTags: [tag] }, `Removed “${tag}” from ${countLabel(selected.length)}.`);

  const deleteSelected = async () => {
    if (selected.length === 0) return;
    if (!window.confirm(`Delete ${countLabel(selected.length)}? This can't be undone.`)) return;
    setBulkBusy(true);
    try {
      const data = await api<{ deleted: string[]; skipped: Array<{ id: string; name: string; reason: string }> }>(
        '/api/media/bulk-delete',
        { method: 'POST', body: { ids: selected } },
      );
      setMedia((current) => current.filter((item) => !data.deleted.includes(item.id)));
      setSelected(data.skipped.map((item) => item.id));
      if (data.skipped.length > 0) {
        notify(
          `Deleted ${countLabel(data.deleted.length)}. Kept ${data.skipped.length} that ${
            data.skipped.length === 1 ? 'is' : 'are'
          } used in a service: ${data.skipped.map((item) => item.name).join(', ')}.`,
          'error',
        );
      } else {
        notify(`Deleted ${countLabel(data.deleted.length)}.`, 'success');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete the selected media.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const applyUpdated = (updated: Media) => {
    setMedia((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    setPreview(updated);
  };

  const replaceFile = async (file: File | undefined) => {
    if (!file || !preview) return;
    setReplacing(1);
    try {
      const data = await uploadMedia(file, (percent) => setReplacing(Math.max(1, percent)), preview.id);
      applyUpdated(data.media);
      notify(`Replaced the file for ${data.media.originalName}. Everywhere it's used now shows the new file.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not replace the file.', 'error');
    } finally {
      setReplacing(0);
    }
  };

  const remove = async (item: Media) => {
    if (!window.confirm(`Delete “${item.originalName}”?`)) return;
    try {
      await api(`/api/media/${item.id}`, { method: 'DELETE' });
      setMedia((current) => current.filter((entry) => entry.id !== item.id));
      setPreview(null);
      notify('Media deleted.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete media.', 'error');
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Library"
        title="Media"
        description="Images, videos, and audio for backgrounds and slides. Videos are transcoded on the server."
        actions={
          canEdit ? (
            <button type="button" className="button primary" onClick={() => inputRef.current?.click()}>
              <UploadCloud size={17} /> Upload media
            </button>
          ) : null
        }
      />

      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*"
        hidden
        onChange={(event) => {
          if (event.target.files) void uploadFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {canEdit ? (
        <div
          className={dragging ? 'dropzone dragging' : 'dropzone'}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void uploadFiles(event.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
        >
          <UploadCloud size={26} />
          <div>
            <strong>Drop files here or click to upload</strong>
            <span>
              JPG, PNG, WebP, MP4, MOV, WebM, MP3 · videos are converted to 1080p H.264
              {folderFilter && folderFilter !== NO_FOLDER ? ` · uploads go into ${folderFilter}` : ''}
            </span>
          </div>
        </div>
      ) : null}

      {Object.entries(uploading).length > 0 ? (
        <div className="upload-queue">
          {Object.entries(uploading).map(([name, percent]) => (
            <div className="upload-row" key={name}>
              <span>{name.split('-').slice(0, -1).join('-')}</span>
              <div className="progress"><span style={{ width: `${percent}%` }} /></div>
              <span>{percent}%</span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="media-filters">
        <div className="search-box">
          <Search size={17} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, tag or folder"
            aria-label="Search media by name, tag or folder"
          />
          {search ? (
            <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={14} />
            </button>
          ) : null}
        </div>
        <div className="segmented media-type-filter" role="group" aria-label="Media type">
          {TYPE_FILTERS.filter((value) => value === 'all' || typeCounts[value] > 0 || typeFilter === value).map((value) => (
            <button
              type="button"
              key={value}
              className={typeFilter === value ? 'active' : ''}
              aria-pressed={typeFilter === value}
              onClick={() => chooseType(value)}
            >
              {MEDIA_TYPE_LABELS[value]} <span className="media-count">{typeCounts[value]}</span>
            </button>
          ))}
        </div>
        <select value={sort} onChange={(event) => chooseSort(event.target.value as MediaSort)} aria-label="Sort media">
          {MEDIA_SORTS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </div>

      <div className="media-chip-rows">
        <div className="media-chip-row" aria-label="Folders">
          <span className="media-chip-label"><Folder size={13} /> Folders</span>
          <nav className="media-breadcrumbs" aria-label="Folder path">
            <button
              type="button"
              className={`media-chip ${folderFilter === '' ? 'active' : ''} ${dropFolder === '' ? 'drop-target' : ''}`}
              onClick={() => setFolderFilter('')}
              title={canEdit ? 'All media. Drop items here to take them out of their folder.' : 'All media'}
              {...folderDrop('')}
            >
              All <span className="media-count">{media.length}</span>
            </button>
            {folderSegments(openFolder).map((segment, index, list) => {
              const path = list.slice(0, index + 1).join('/');
              const last = index === list.length - 1;
              return (
                <span className="media-breadcrumb" key={path}>
                  <ChevronRight size={13} className="muted" />
                  <button
                    type="button"
                    className={`media-chip ${last ? 'active' : ''} ${dropFolder === path ? 'drop-target' : ''}`}
                    onClick={() => setFolderFilter(path)}
                    {...folderDrop(path)}
                  >
                    {segment} <span className="media-count">{findFolder(tree, path)?.count ?? 0}</span>
                  </button>
                </span>
              );
            })}
          </nav>
          {subfolders.map((folder) => (
            <button
              type="button"
              key={folder.path}
              className={`media-chip folder ${dropFolder === folder.path ? 'drop-target' : ''}`}
              onClick={() => setFolderFilter(folder.path)}
              title={folder.children.length ? `${folder.path} (${folder.children.length} subfolder${folder.children.length === 1 ? '' : 's'})` : folder.path}
              {...folderDrop(folder.path)}
            >
              <Folder size={12} /> {folder.name} <span className="media-count">{folder.count}</span>
              {folder.children.length ? <ChevronRight size={11} /> : null}
            </button>
          ))}
          {!openFolder && folders.length > 0 && unfiledCount > 0 ? (
            <button
              type="button"
              className={`media-chip ${folderFilter === NO_FOLDER ? 'active' : ''}`}
              onClick={() => setFolderFilter(folderFilter === NO_FOLDER ? '' : NO_FOLDER)}
            >
              No folder <span className="media-count">{unfiledCount}</span>
            </button>
          ) : null}
          {openFolder && canEdit ? (
            renamingFolder === openFolder ? (
              <form
                className="media-folder-rename"
                onSubmit={(event) => {
                  event.preventDefault();
                  void renameFolder(openFolder, folderNameDraft);
                }}
              >
                <input value={folderNameDraft} onChange={(event) => setFolderNameDraft(event.target.value)} aria-label="Folder name" autoFocus />
                <button type="submit" className="button small primary" disabled={!folderNameDraft.trim()}>Rename</button>
                <button type="button" className="button small ghost" onClick={() => setRenamingFolder(null)}>Cancel</button>
              </form>
            ) : (
              <span className="media-folder-actions">
                <button
                  type="button"
                  className="button small ghost"
                  onClick={() => {
                    setRenamingFolder(openFolder);
                    setFolderNameDraft(folderName(openFolder));
                  }}
                >
                  <FolderPen size={13} /> Rename
                </button>
                <button type="button" className="button small ghost" onClick={() => void ungroupFolder(openFolder)}>
                  Remove folder
                </button>
              </span>
            )
          ) : null}
          {folders.length === 0 ? (
            <span className="muted media-chip-hint">Select items and use Move to folder to group them. Use “/” for folders inside folders (Backgrounds/Christmas).</span>
          ) : canEdit ? (
            <span className="muted media-chip-hint">Drag items onto a folder to move them.</span>
          ) : null}
        </div>
        {tags.length > 0 ? (
          <div className="media-chip-row" aria-label="Tags">
            <span className="media-chip-label"><Tag size={13} /> Tags</span>
            {tags.map((tag) => {
              const active = tagFilter.some((value) => value.toLowerCase() === tag.name.toLowerCase());
              return (
                <button
                  type="button"
                  key={tag.name}
                  className={`media-chip tag ${active ? 'active' : ''}`}
                  aria-pressed={active}
                  onClick={() => toggleTagFilter(tag.name)}
                >
                  {tag.name} <span className="media-count">{tag.count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="media-result-bar">
        <span className="muted">
          {filtersActive ? `${filteredMedia.length} of ${media.length} items` : `${media.length} items`}
          {tagFilter.length > 1 ? ' · showing items with all selected tags' : ''}
        </span>
        {filtersActive ? (
          <button type="button" className="button small ghost" onClick={clearFilters}>Clear filters</button>
        ) : null}
        {canEdit && filteredMedia.length > 0 ? (
          <button type="button" className="button small ghost" onClick={toggleAllVisible}>
            {allVisibleSelected ? 'Deselect all' : filtersActive ? 'Select all shown' : 'Select all'}
          </button>
        ) : null}
        {canEdit && !selecting ? (
          <span className="muted media-select-hint">Tip: Ctrl-click to select, Shift-click for a range</span>
        ) : null}
      </div>

      {selecting ? (
        <div className="bulk-bar" role="toolbar" aria-label="Selected media actions">
          <strong>{selected.length} selected</strong>
          <div className="bulk-group">
            <FolderInput size={14} />
            <input
              list="media-folder-options"
              value={bulkFolder}
              onChange={(event) => setBulkFolder(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && bulkFolder.trim()) void moveSelected(bulkFolder.trim());
              }}
              placeholder={openFolder ? `Move to folder… (e.g. ${openFolder}/New)` : 'Move to folder… (a/b for subfolders)'}
              aria-label="Folder name"
            />
            <datalist id="media-folder-options">
              {folders.map((folder) => <option value={folder.name} key={folder.name} />)}
            </datalist>
            <button
              type="button"
              className="button small primary"
              onClick={() => void moveSelected(bulkFolder.trim())}
              disabled={bulkBusy || !bulkFolder.trim()}
            >
              Move
            </button>
            <button type="button" className="button small ghost" onClick={() => void moveSelected('')} disabled={bulkBusy}>
              Remove from folder
            </button>
          </div>
          <div className="bulk-group">
            <Tag size={14} />
            <input
              list="media-tag-options"
              value={bulkAddTags}
              onChange={(event) => setBulkAddTags(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void addSelectedTags();
              }}
              placeholder="Add tags, comma separated"
              aria-label="Tags to add"
            />
            <datalist id="media-tag-options">
              {tags.map((tag) => <option value={tag.name} key={tag.name} />)}
            </datalist>
            <button
              type="button"
              className="button small primary"
              onClick={() => void addSelectedTags()}
              disabled={bulkBusy || splitTags(bulkAddTags).length === 0}
            >
              Add tags
            </button>
          </div>
          {selectedTags.length > 0 ? (
            <div className="bulk-group bulk-tags">
              <span className="muted">Remove:</span>
              {selectedTags.map((tag) => (
                <button
                  type="button"
                  key={tag.name}
                  className="media-chip tag removable"
                  onClick={() => removeSelectedTag(tag.name)}
                  disabled={bulkBusy}
                  title={`Remove “${tag.name}” from the selected items`}
                >
                  {tag.name} <X size={11} />
                </button>
              ))}
            </div>
          ) : null}
          <div className="bulk-group bulk-end">
            <button type="button" className="button small danger" onClick={() => void deleteSelected()} disabled={bulkBusy}>
              <Trash2 size={14} /> Delete
            </button>
            <button type="button" className="button small ghost" onClick={() => setSelected([])} disabled={bulkBusy}>
              Clear selection
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <Spinner label="Loading media…" />
      ) : media.length === 0 ? (
        <EmptyState title="No media yet" body="Upload a background image or video to get started." />
      ) : filteredMedia.length === 0 ? (
        <EmptyState title="No matching media" body="Try another name, type, folder, or tag." />
      ) : (
        <div className={`media-grid ${selecting ? 'selecting' : ''}`}>
          {filteredMedia.map((item) => {
            const isSelected = selected.includes(item.id);
            return (
              <div
                role="button"
                tabIndex={0}
                className={`media-card ${isSelected ? 'bulk-selected' : ''}`}
                key={item.id}
                draggable={canEdit}
                onDragStart={(event) => {
                  // Dragging a selected card moves the whole selection.
                  const ids = isSelected ? selected : [item.id];
                  event.dataTransfer.setData(MEDIA_DRAG, ids.join(','));
                  event.dataTransfer.setData('text/plain', item.originalName);
                  event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setDropFolder(null)}
                onClick={(event) => onCardClick(event, item)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') setPreview(item);
                  if (event.key === ' ' && canEdit) {
                    event.preventDefault();
                    toggleSelected(item.id);
                  }
                }}
                aria-pressed={canEdit ? isSelected : undefined}
              >
                {canEdit ? (
                  <button
                    type="button"
                    className="media-select-mark"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (event.shiftKey) onCardClick(event, item);
                      else toggleSelected(item.id);
                    }}
                    aria-label={isSelected ? `Deselect ${item.originalName}` : `Select ${item.originalName}`}
                  >
                    {isSelected ? <Check size={13} strokeWidth={3} /> : null}
                  </button>
                ) : null}
                <div className="media-thumb">
                  {item.kind === 'image' ? (
                    <img src={`${mediaThumbUrl(item.id)}?v=${encodeURIComponent(item.filename)}`} alt="" loading="lazy" />
                  ) : item.kind === 'video' ? (
                    item.thumbFilename ? (
                      <img src={`${mediaThumbUrl(item.id)}?v=${encodeURIComponent(item.filename)}`} alt="" loading="lazy" />
                    ) : (
                      <Video size={34} />
                    )
                  ) : item.kind === 'audio' ? (
                    <Music size={34} />
                  ) : (
                    <Film size={34} />
                  )}
                  <span className={`media-kind kind-${item.kind}`}>{item.kind}</span>
                </div>
                <div className="media-card-body">
                  <strong title={item.originalName}>{item.originalName}</strong>
                  <span>
                    {formatBytes(item.size)}
                    {item.duration ? ` · ${formatDuration(item.duration)}` : ''}
                  </span>
                  {item.folder || item.tags.length > 0 || item.hasAlpha ? (
                    <div className="media-tags">
                      {item.folder ? <span className="media-folder">{item.folder}</span> : null}
                      {item.hasAlpha ? <span className="media-alpha">Alpha</span> : null}
                      {item.tags.slice(0, 3).map((tag) => <span key={tag}>{tag}</span>)}
                      {item.tags.length > 3 ? <span>+{item.tags.length - 3}</span> : null}
                    </div>
                  ) : null}
                  <div className="media-card-status">
                    <StatusBadge status={item.status} />
                    {item.status === 'error' ? <span className="error-text" title={item.error ?? ''}>Transcode failed</span> : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(preview)}
        title={preview?.originalName ?? 'Media'}
        onClose={() => setPreview(null)}
        wide
        footer={
          preview ? (
            <>
              <span className="muted">
                {preview.kind} · {formatBytes(preview.size)}
                {preview.width ? ` · ${preview.width}×${preview.height}` : ''}
              </span>
              <button type="button" className="button danger-ghost" onClick={() => void remove(preview)} disabled={!canEdit}>
                <Trash2 size={16} /> Delete
              </button>
            </>
          ) : null
        }
      >
        {preview && editingImage ? (
          <ImageEditor
            media={preview}
            onCancel={() => setEditingImage(false)}
            onSaved={(updated) => {
              applyUpdated(updated);
              setEditingImage(false);
              notify('Image edits saved. Every slide and sign using it shows the new version.', 'success');
            }}
          />
        ) : preview ? (
          <div className="media-preview">
            {preview.kind === 'image' ? (
              <img src={`${mediaFileUrl(preview.id)}?v=${encodeURIComponent(preview.filename)}`} alt={preview.originalName} />
            ) : preview.kind === 'video' ? (
              <video src={`${mediaFileUrl(preview.id)}?v=${encodeURIComponent(preview.filename)}`} controls playsInline key={preview.filename} />
            ) : preview.kind === 'audio' ? (
              <audio src={`${mediaFileUrl(preview.id)}?v=${encodeURIComponent(preview.filename)}`} controls key={preview.filename} />
            ) : (
              <div className="empty-inline">No preview available.</div>
            )}
            {canEdit ? (
              <div className="button-row media-edit-actions">
                {preview.kind === 'image' ? (
                  <button type="button" className="button small ghost" onClick={() => setEditingImage(true)}>
                    Edit image (crop, rotate, flip)
                  </button>
                ) : null}
                <button type="button" className="button small ghost" onClick={() => replaceRef.current?.click()} disabled={replacing > 0}>
                  {replacing > 0 ? `Replacing… ${replacing}%` : 'Replace file…'}
                </button>
                <input
                  ref={replaceRef}
                  type="file"
                  hidden
                  accept={preview.kind === 'image' ? 'image/*' : preview.kind === 'video' ? 'video/*' : preview.kind === 'audio' ? 'audio/*' : '*/*'}
                  onChange={(event) => {
                    void replaceFile(event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
                <span className="muted" style={{ fontSize: 11 }}>Replacing keeps it in every slide, playlist and sign.</span>
              </div>
            ) : null}
            <Field label="Name">
              <input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} disabled={!canEdit} />
            </Field>
            {preview.status === 'error' ? <div className="form-error">{preview.error}</div> : null}
            {preview.kind === 'video' ? (
              <Field label="Trim points" hint="Seconds. Leave the out point at 0 to play to the end.">
                <div className="grid-2">
                  <label className="field compact-field">
                    <span className="field-label">In</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={trimStartDraft}
                      onChange={(event) => setTrimStartDraft(Math.max(0, Number(event.target.value) || 0))}
                      disabled={!canEdit}
                    />
                  </label>
                  <label className="field compact-field">
                    <span className="field-label">Out</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={trimEndDraft}
                      onChange={(event) => setTrimEndDraft(Math.max(0, Number(event.target.value) || 0))}
                      disabled={!canEdit}
                    />
                  </label>
                </div>
              </Field>
            ) : null}
            <Field label="Folder" hint="Optional group, for example: Backgrounds, Easter, Announcements.">
              <input
                list="media-preview-folders"
                value={folderDraft}
                onChange={(event) => setFolderDraft(event.target.value)}
                placeholder="Backgrounds"
                disabled={!canEdit}
              />
              <datalist id="media-preview-folders">
                {folders.map((folder) => <option value={folder.name} key={folder.name} />)}
              </datalist>
            </Field>
            <Field label="Tags" hint="Comma-separated, for example: background, Easter, loop">
              <div className="tag-edit-row">
                <input
                  value={tagDraft}
                  onChange={(event) => setTagDraft(event.target.value)}
                  placeholder="background, Easter, loop"
                  disabled={!canEdit}
                />
                <button type="button" className="button small ghost" onClick={() => void saveTags()} disabled={!canEdit || savingTags}>
                  {savingTags ? 'Saving…' : 'Save details'}
                </button>
              </div>
            </Field>
            <div className="media-usage">
              <strong>Used in</strong>
              {usage.length === 0 ? (
                <span>No service currently references this media.</span>
              ) : (
                usage.map((service) => (
                  <a key={service.id} href={`/services/${service.id}`} className="media-usage-row">
                    {service.title} · {service.serviceDate}
                  </a>
                ))
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
