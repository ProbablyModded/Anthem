import { useMemo, useState } from 'react';
import { Film, Image as ImageIcon, Search, Video, X } from 'lucide-react';
import type { Media } from '@anthem/shared';
import { builtInBackgroundMedia } from '@anthem/shared';
import { mediaThumbUrl } from '../api';
import { Modal } from '../components/ui';
import {
  MEDIA_SORTS,
  NO_FOLDER,
  filterMedia,
  mediaFolders,
  mediaTags,
  readStoredChoice,
  storeChoice,
  type MediaSort,
} from '../mediaFilters';

type PickerType = 'all' | 'image' | 'video';
const BUILT_INS = builtInBackgroundMedia();
const SORT_VALUES = MEDIA_SORTS.map(([value]) => value);

export function MediaPicker({
  open,
  media,
  filter,
  title,
  showBuiltIns = false,
  onSelect,
  onClose,
}: {
  open: boolean;
  media: Media[];
  filter: 'image' | 'video' | 'any';
  title: string;
  /** Show the backgrounds that ship with Anthem (stills and motion loops) above the library. */
  showBuiltIns?: boolean;
  onSelect: (media: Media) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState<PickerType>('all');
  const [folder, setFolder] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [sort, setSort] = useState<MediaSort>(() => readStoredChoice('anthem.media.pickerSort', SORT_VALUES, 'newest'));

  // Only images and videos can be slide media.
  const usable = useMemo(
    () =>
      media.filter((item) =>
        filter === 'image' ? item.kind === 'image' : filter === 'video' ? item.kind === 'video' : item.kind === 'image' || item.kind === 'video',
      ),
    [media, filter],
  );
  const folders = useMemo(() => mediaFolders(usable), [usable]);
  const builtIns = useMemo(() => {
    if (!showBuiltIns) return [];
    const query = search.trim().toLowerCase();
    return BUILT_INS.filter(
      (item) =>
        (filter === 'any' ? type === 'all' || item.kind === type : item.kind === filter) &&
        (!query || item.originalName.toLowerCase().includes(query)),
    );
  }, [showBuiltIns, search, filter, type]);
  const tagList = useMemo(() => mediaTags(usable), [usable]);

  const filtered = useMemo(
    () =>
      filterMedia(usable, {
        search,
        type: filter === 'any' ? type : 'all',
        folder,
        tags,
        sort,
      }),
    [usable, search, type, filter, folder, tags, sort],
  );

  const toggleTag = (tag: string) =>
    setTags((current) =>
      current.some((value) => value.toLowerCase() === tag.toLowerCase())
        ? current.filter((value) => value.toLowerCase() !== tag.toLowerCase())
        : [...current, tag],
    );

  return (
    <Modal open={open} title={title} onClose={onClose} wide>
      <div className="media-filters">
        <div className="search-box">
          <Search size={17} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name"
            aria-label="Search media by name"
            autoFocus
          />
          {search ? (
            <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={14} />
            </button>
          ) : null}
        </div>
        {filter === 'any' ? (
          <div className="segmented media-type-filter" role="group" aria-label="Media type">
            {(['all', 'image', 'video'] as PickerType[]).map((value) => (
              <button
                type="button"
                key={value}
                className={type === value ? 'active' : ''}
                aria-pressed={type === value}
                onClick={() => setType(value)}
              >
                {value === 'all' ? 'All' : value === 'image' ? 'Images' : 'Videos'}
              </button>
            ))}
          </div>
        ) : null}
        {folders.length > 0 ? (
          <select value={folder} onChange={(event) => setFolder(event.target.value)} aria-label="Folder">
            <option value="">All folders</option>
            {folders.map((entry) => (
              <option value={entry.name} key={entry.name}>
                {entry.name} ({entry.count})
              </option>
            ))}
            <option value={NO_FOLDER}>No folder</option>
          </select>
        ) : null}
        <select
          value={sort}
          onChange={(event) => {
            const value = event.target.value as MediaSort;
            setSort(value);
            storeChoice('anthem.media.pickerSort', value);
          }}
          aria-label="Sort media"
        >
          {MEDIA_SORTS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </div>
      {tagList.length > 0 ? (
        <div className="media-chip-row picker-tags" aria-label="Tags">
          {tagList.map((tag) => {
            const active = tags.some((value) => value.toLowerCase() === tag.name.toLowerCase());
            return (
              <button
                type="button"
                key={tag.name}
                className={`media-chip tag ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleTag(tag.name)}
              >
                {tag.name} <span className="media-count">{tag.count}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {builtIns.length > 0 ? (
        <section className="media-picker-builtins" aria-label="Built-in backgrounds">
          {(['video', 'image'] as const).map((kind) => {
            const group = builtIns.filter((item) => item.kind === kind);
            if (group.length === 0) return null;
            return (
              <div key={kind}>
                <h4 className="media-picker-heading">Built-in {kind === 'video' ? 'motion' : 'images'}</h4>
                <div className="media-picker-grid">
                  {group.map((item) => (
                    <button type="button" className="media-picker-card" key={item.id} onClick={() => onSelect(item)} title={item.originalName}>
                      <div className="media-picker-thumb">
                        <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                        {item.kind === 'video' ? <span className="media-picker-badge">Motion</span> : null}
                      </div>
                      <strong>{item.originalName}</strong>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          <h4 className="media-picker-heading">Your media</h4>
        </section>
      ) : null}
      {filtered.length === 0 ? (
        <div className="empty-inline">
          {usable.length === 0 ? 'No media found. Upload files in the Media library first.' : 'No media matches these filters.'}
        </div>
      ) : (
        <div className="media-picker-grid">
          {filtered.map((item) => (
            <button type="button" className="media-picker-card" key={item.id} onClick={() => onSelect(item)} title={item.originalName}>
              <div className="media-picker-thumb">
                {item.kind === 'image' ? (
                  <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                ) : item.thumbFilename ? (
                  <img src={mediaThumbUrl(item.id)} alt="" loading="lazy" />
                ) : item.kind === 'video' ? (
                  <Video size={28} />
                ) : (
                  <Film size={28} />
                )}
                {item.kind === 'video' ? <span className="media-picker-badge">Video</span> : null}
              </div>
              <strong>{item.originalName}</strong>
            </button>
          ))}
        </div>
      )}
      <div className="picker-hint">
        <ImageIcon size={14} /> Only ready media is recommended for Sunday. Processing videos will finish on the server.
      </div>
    </Modal>
  );
}
