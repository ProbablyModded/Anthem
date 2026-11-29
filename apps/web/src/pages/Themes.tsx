import { useEffect, useMemo, useState } from 'react';
import { Copy, Image as ImageIcon, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { Media, Slide, SlideStyle, SlideStyleKind } from '@anthem/shared';
import {
  FONT_STACKS,
  TEXT_PLACEMENTS,
  applySlideStyle,
  createSlide,
  createTextElement,
  defaultStyleText,
  LABEL_CORNERS,
  mergeLyricFlow,
  resolveLyricFlowAlign,
} from '@anthem/shared';
import { LyricFlowView, SlideView } from '@anthem/renderer';
import { api, mediaFileUrl, mediaThumbUrl, withBuiltInBackgrounds } from '../api';
import { PageHeader } from '../components/Shell';
import { Field, Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { useCustomFonts } from '../fonts';
import { MediaPicker } from '../editor/MediaPicker';
import { useSlideStyles } from '../slideStyles';

type Draft = SlideStyle;

const SAMPLE_LINES = 'Amazing grace, how sweet the sound\nThat saved a wretch like me\nI once was lost, but now am found\nWas blind, but now I see';

function newStyle(kind: SlideStyleKind): Draft {
  return {
    id: '',
    name: kind === 'template' ? 'New template' : 'New theme',
    kind,
    background: kind === 'template' ? null : { type: 'color', color: '#0b1020' },
    transition: 'fade',
    accent: '#7dd3fc',
    showLabel: true,
    box: { ...TEXT_PLACEMENTS[0]!.box },
    text: defaultStyleText(),
  };
}

/** A sample lyric slide with this style applied, for the live preview. */
function sampleSlide(style: Draft): Slide {
  const base = createSlide('midnight', {
    label: 'Verse 1',
    // Templates have no background of their own: preview them over a neutral photo-like gradient.
    background: { type: 'gradient', angle: 135, start: '#334155', end: '#0f172a' },
    elements: [
      createTextElement({ x: 130, y: 82, width: 1200, height: 48, text: 'VERSE 1', fontSize: 24, fontWeight: 600, letterSpacing: 3, align: 'left', autoFit: false }),
      createTextElement({ text: SAMPLE_LINES, autoFit: false }),
    ],
  });
  return applySlideStyle(base, style);
}

export function Themes() {
  const { user } = useAuth();
  const { notify } = useToast();
  const canEdit = user?.role !== 'viewer';
  const { styles, loading, reload, builtInState } = useSlideStyles();
  const customFonts = useCustomFonts();
  const [kind, setKind] = useState<SlideStyleKind>('theme');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [media, setMedia] = useState<Media[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    api<{ media: Media[] }>('/api/media')
      .then((data) => setMedia(data.media))
      .catch(() => setMedia([]));
  }, []);

  const visible = styles.filter((style) => style.kind === kind);
  // Theme backgrounds can use library media or the built-in backgrounds.
  const mediaById = useMemo(() => new Map(withBuiltInBackgrounds(media).map((item) => [item.id, item])), [media]);

  useEffect(() => {
    if (!draft && visible[0]) setDraft(structuredClone(visible[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles, kind]);

  const edit = (patch: Partial<Draft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  };
  const editText = (patch: Partial<Draft['text']>) => {
    setDraft((current) => (current ? { ...current, text: { ...current.text, ...patch } } : current));
    setDirty(true);
  };

  const choose = (style: Draft) => {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    setDraft(structuredClone(style));
    setDirty(false);
  };

  const create = (fromKind: SlideStyleKind, copy?: Draft) => {
    if (dirty && !window.confirm('Discard your unsaved changes?')) return;
    const base = copy
      ? { ...structuredClone(copy), id: '', builtIn: false, name: `${copy.name} copy`, kind: fromKind, background: fromKind === 'template' ? null : copy.background }
      : newStyle(fromKind);
    setKind(fromKind);
    setDraft(base);
    setDirty(true);
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const data = draft.id
        ? await api<{ style: SlideStyle }>(`/api/themes/${draft.id}`, { method: 'PUT', body: draft })
        : await api<{ style: SlideStyle }>('/api/themes', { method: 'POST', body: draft });
      await reload();
      setDraft(data.style);
      setDirty(false);
      notify(`${data.style.kind === 'template' ? 'Template' : 'Theme'} saved.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const note = draft?.builtIn ? ' You can bring built-in themes back with “Restore built-in themes”.' : '';
    if (!draft?.id || !window.confirm(`Delete “${draft.name}”? Slides already styled with it keep their look.${note}`)) return;
    try {
      await api(`/api/themes/${draft.id}`, { method: 'DELETE' });
      const next = await reload();
      setDraft(structuredClone(next.find((style) => style.kind === kind) ?? null));
      setDirty(false);
      notify('Deleted.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not delete.', 'error');
    }
  };

  const restoreBuiltIns = async () => {
    if (!window.confirm('Restore the built-in themes as shipped? Your edits to them are undone and deleted ones come back.')) return;
    try {
      await api('/api/themes/restore-built-ins', { method: 'POST' });
      const next = await reload();
      if (draft?.builtIn) setDraft(structuredClone(next.find((style) => style.id === draft.id) ?? next[0] ?? null));
      setDirty(false);
      notify('Built-in themes restored.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not restore the built-in themes.', 'error');
    }
  };

  if (loading) return <div className="page"><Spinner label="Loading themes…" /></div>;

  const builtInsChanged = builtInState.deleted.length > 0 || Object.keys(builtInState.overrides).length > 0;
  const locked = !canEdit;
  const preview = draft ? sampleSlide(draft) : null;
  const fonts = [...FONT_STACKS, ...customFonts.map((font) => ({ label: font.name, value: `"${font.name}", sans-serif` }))];
  const background = draft?.background ?? null;

  return (
    <div className="page">
      <PageHeader
        eyebrow="Library"
        title="Themes & templates"
        description="A theme sets the background, transition, text placement and fonts. A template is the same without a background, so it restyles text over whatever background is already there. Apply them to a slide, an item, or a whole service in the editor."
        actions={
          canEdit ? (
            <div className="button-row">
              {builtInsChanged ? (
                <button type="button" className="button ghost" onClick={() => void restoreBuiltIns()} title="Undo edits to the built-in themes and bring deleted ones back">
                  <RotateCcw size={16} /> Restore built-in themes
                </button>
              ) : null}
              <button type="button" className="button ghost" onClick={() => create('template')}>
                <Plus size={16} /> New template
              </button>
              <button type="button" className="button primary" onClick={() => create('theme')}>
                <Plus size={16} /> New theme
              </button>
            </div>
          ) : null
        }
      />

      <div className="themes-layout">
        <aside className="panel themes-list">
          <div className="segmented" role="group" aria-label="Kind">
            {(['theme', 'template'] as const).map((value) => (
              <button
                type="button"
                key={value}
                className={kind === value ? 'active' : ''}
                onClick={() => {
                  setKind(value);
                  const first = styles.find((style) => style.kind === value);
                  if (!dirty || window.confirm('Discard your unsaved changes?')) {
                    setDraft(first ? structuredClone(first) : null);
                    setDirty(false);
                  }
                }}
              >
                {value === 'theme' ? 'Themes' : 'Templates'}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="muted" style={{ fontSize: 12 }}>
              {kind === 'template' ? 'No templates yet. Templates style text and layout without changing the background.' : 'No themes yet.'}
            </p>
          ) : null}
          {visible.map((style) => (
            <button
              type="button"
              key={style.id}
              className={`theme-list-row ${draft?.id === style.id ? 'active' : ''}`}
              onClick={() => choose(style)}
            >
              <span
                className="theme-list-swatch"
                style={{
                  background:
                    style.background?.type === 'color'
                      ? style.background.color
                      : style.background?.type === 'gradient'
                        ? `linear-gradient(${style.background.angle}deg, ${style.background.start}, ${style.background.end})`
                        : style.background?.type === 'media'
                          ? `#334155 url("${mediaThumbUrl(style.background.mediaId)}") center / cover`
                          : '#334155',
                }}
              >
                <i style={{ color: style.text.color, fontFamily: style.text.fontFamily }}>Aa</i>
              </span>
              <span>
                <strong>{style.name}</strong>
                <small>{style.builtIn ? (style.customized ? 'Built in (edited)' : 'Built in') : style.kind === 'template' ? 'Template' : style.background?.type === 'media' ? 'Image/video background' : 'Theme'}</small>
              </span>
            </button>
          ))}
        </aside>

        {draft && preview ? (
          <section className="panel themes-editor">
            <div className="themes-preview" style={{ position: 'relative' }}>
              {draft.lyricFlow?.enabled ? <LyricFlowPreview draft={draft} /> : null}
              <SlideView slide={draft.lyricFlow?.enabled ? { ...preview, elements: [] } : preview} resolveMedia={(id) => (mediaById.has(id) ? mediaFileUrl(id) : undefined)} resolveMediaKind={(id) => mediaById.get(id)?.kind} preview />
            </div>
            {draft.builtIn ? (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                Built-in theme{draft.customized ? ' (edited)' : ''}. Changes are saved for your church; “Restore built-in themes” puts it back as shipped.
              </p>
            ) : null}

            <fieldset disabled={locked} className="themes-form">
              <div className="grid-2">
                <Field label="Name">
                  <input value={draft.name} onChange={(event) => edit({ name: event.target.value })} />
                </Field>
                <Field label="Transition">
                  <select value={draft.transition} onChange={(event) => edit({ transition: event.target.value as Draft['transition'] })}>
                    <option value="fade">Fade</option>
                    <option value="cut">Cut</option>
                    <option value="slide">Slide</option>
                    <option value="zoom">Zoom</option>
                  </select>
                </Field>
                {draft.transition !== 'cut' ? (
                  <Field label={draft.transitionDuration === undefined ? 'Transition length (presenter default)' : `Transition length (${(draft.transitionDuration / 1000).toFixed(2)}s)`}>
                    <div className="inline-controls">
                      <input type="range" min={0} max={3000} step={50} value={draft.transitionDuration ?? 320} onChange={(event) => edit({ transitionDuration: Number(event.target.value) })} />
                      {draft.transitionDuration !== undefined ? (
                        <button type="button" className="button small ghost" onClick={() => edit({ transitionDuration: undefined })}>Default</button>
                      ) : null}
                    </div>
                  </Field>
                ) : null}
              </div>

              {draft.kind === 'theme' ? (
                <div className="themes-section">
                  <h3>Background</h3>
                  <div className="segmented">
                    {(['color', 'gradient', 'media'] as const).map((type) => (
                      <button
                        type="button"
                        key={type}
                        className={background?.type === type ? 'active' : ''}
                        onClick={() => {
                          if (type === 'media') setPickerOpen(true);
                          else if (type === 'color') edit({ background: { type: 'color', color: background?.type === 'color' ? background.color : '#0b1020' } });
                          else edit({ background: { type: 'gradient', angle: 135, start: '#1e293b', end: '#0b1020' } });
                        }}
                      >
                        {type === 'color' ? 'Color' : type === 'gradient' ? 'Gradient' : 'Image / video'}
                      </button>
                    ))}
                  </div>
                  {background?.type === 'color' ? (
                    <input type="color" value={background.color} onChange={(event) => edit({ background: { type: 'color', color: event.target.value } })} />
                  ) : null}
                  {background?.type === 'gradient' ? (
                    <div className="grid-3">
                      <Field label="Start"><input type="color" value={background.start} onChange={(event) => edit({ background: { ...background, start: event.target.value } })} /></Field>
                      <Field label="End"><input type="color" value={background.end} onChange={(event) => edit({ background: { ...background, end: event.target.value } })} /></Field>
                      <Field label={`Angle (${background.angle}°)`}><input type="range" min={0} max={360} value={background.angle} onChange={(event) => edit({ background: { ...background, angle: Number(event.target.value) } })} /></Field>
                    </div>
                  ) : null}
                  {background?.type === 'media' ? (
                    <div className="grid-2">
                      <button type="button" className="button small ghost" onClick={() => setPickerOpen(true)}>
                        <ImageIcon size={14} /> {mediaById.get(background.mediaId)?.originalName ?? 'Choose media'}
                      </button>
                      <Field label={`Darken (${Math.round((background.overlayOpacity ?? 0) * 100)}%)`}>
                        <input type="range" min={0} max={0.8} step={0.05} value={background.overlayOpacity ?? 0} onChange={(event) => edit({ background: { ...background, overlayOpacity: Number(event.target.value) } })} />
                      </Field>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="muted" style={{ fontSize: 12 }}>Templates keep each slide's existing background.</p>
              )}

              <div className="themes-section">
                <h3>Text placement</h3>
                <div className="segmented">
                  {TEXT_PLACEMENTS.map((placement) => (
                    <button
                      type="button"
                      key={placement.id}
                      className={draft.box.x === placement.box.x && draft.box.y === placement.box.y && draft.box.width === placement.box.width ? 'active' : ''}
                      onClick={() => {
                        edit({ box: { ...placement.box } });
                        editText({ verticalAlign: placement.verticalAlign });
                      }}
                    >
                      {placement.name}
                    </button>
                  ))}
                </div>
                <div className="grid-4">
                  {(['x', 'y', 'width', 'height'] as const).map((key) => (
                    <Field key={key} label={key === 'x' ? 'Left' : key === 'y' ? 'Top' : key === 'width' ? 'Width' : 'Height'}>
                      <input type="number" value={Math.round(draft.box[key])} onChange={(event) => edit({ box: { ...draft.box, [key]: Number(event.target.value) || 0 } })} />
                    </Field>
                  ))}
                </div>
                <div className="grid-2">
                  <Field label="Horizontal">
                    <select value={draft.text.align} onChange={(event) => editText({ align: event.target.value as Draft['text']['align'] })}>
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </Field>
                  <Field label="Vertical">
                    <select value={draft.text.verticalAlign} onChange={(event) => editText({ verticalAlign: event.target.value as Draft['text']['verticalAlign'] })}>
                      <option value="top">Top</option>
                      <option value="middle">Middle</option>
                      <option value="bottom">Bottom</option>
                    </select>
                  </Field>
                </div>
              </div>

              <div className="themes-section">
                <h3>Text</h3>
                <div className="grid-2">
                  <Field label="Font">
                    <select value={draft.text.fontFamily} onChange={(event) => editText({ fontFamily: event.target.value })}>
                      {fonts.some((font) => font.value === draft.text.fontFamily) ? null : <option value={draft.text.fontFamily}>{draft.text.fontFamily}</option>}
                      {fonts.map((font) => <option key={font.value} value={font.value}>{font.label}</option>)}
                    </select>
                  </Field>
                  <Field label={`Size (${draft.text.fontSize}px)`}>
                    <input type="range" min={24} max={180} value={draft.text.fontSize} onChange={(event) => editText({ fontSize: Number(event.target.value) })} />
                  </Field>
                  <Field label="Weight">
                    <select value={draft.text.fontWeight} onChange={(event) => editText({ fontWeight: Number(event.target.value) })}>
                      {[300, 400, 500, 600, 700, 800, 900].map((value) => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </Field>
                  <Field label="Color">
                    <input type="color" value={draft.text.color.startsWith('#') ? draft.text.color.slice(0, 7) : '#ffffff'} onChange={(event) => editText({ color: event.target.value })} />
                  </Field>
                  <Field label={`Line height (${draft.text.lineHeight.toFixed(2)})`}>
                    <input type="range" min={0.9} max={2} step={0.02} value={draft.text.lineHeight} onChange={(event) => editText({ lineHeight: Number(event.target.value) })} />
                  </Field>
                  <Field label={`Letter spacing (${draft.text.letterSpacing}px)`}>
                    <input type="range" min={-4} max={20} step={0.5} value={draft.text.letterSpacing} onChange={(event) => editText({ letterSpacing: Number(event.target.value) })} />
                  </Field>
                  <Field label={`Outline (${draft.text.outlineWidth}px)`}>
                    <div className="inline-controls">
                      <input type="range" min={0} max={12} value={draft.text.outlineWidth} onChange={(event) => editText({ outlineWidth: Number(event.target.value) })} />
                      <input type="color" value={draft.text.outlineColor.startsWith('#') ? draft.text.outlineColor.slice(0, 7) : '#000000'} onChange={(event) => editText({ outlineColor: event.target.value })} />
                    </div>
                  </Field>
                  <Field label={`Shadow blur (${draft.text.shadow.blur}px)`}>
                    <input type="range" min={0} max={60} value={draft.text.shadow.blur} onChange={(event) => editText({ shadow: { ...draft.text.shadow, blur: Number(event.target.value) } })} />
                  </Field>
                </div>
                <div className="themes-checks">
                  <label><input type="checkbox" checked={draft.text.italic} onChange={(event) => editText({ italic: event.target.checked })} /> Italic</label>
                  <label><input type="checkbox" checked={draft.text.uppercase} onChange={(event) => editText({ uppercase: event.target.checked })} /> ALL CAPS</label>
                  <label><input type="checkbox" checked={draft.showLabel} onChange={(event) => edit({ showLabel: event.target.checked })} /> Show section label</label>
                  <label title="Song lyrics and scripture show the current lines on top and the next lines below; advancing flows them up">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.lyricFlow?.enabled)}
                      onChange={(event) => edit({ lyricFlow: { ...mergeLyricFlow(draft.lyricFlow), enabled: event.target.checked } })}
                    />{' '}
                    Present lyrics with Lyric Flow
                  </label>
                  {draft.lyricFlow?.enabled ? (
                    <div className="grid-3">
                      <Field label={`Current size (${draft.lyricFlow.currentSize}px)`}>
                        <input type="range" min={40} max={140} value={draft.lyricFlow.currentSize} onChange={(event) => edit({ lyricFlow: { ...draft.lyricFlow!, currentSize: Number(event.target.value), upcomingSize: Math.min(draft.lyricFlow!.upcomingSize, Number(event.target.value)) } })} />
                      </Field>
                      <Field label={`Upcoming size (${Math.round((draft.lyricFlow.upcomingSize / draft.lyricFlow.currentSize) * 100)}%)`}>
                        <input type="range" min={20} max={draft.lyricFlow.currentSize} value={draft.lyricFlow.upcomingSize} onChange={(event) => edit({ lyricFlow: { ...draft.lyricFlow!, upcomingSize: Number(event.target.value) } })} />
                      </Field>
                      <Field label={`Upcoming opacity (${Math.round(draft.lyricFlow.upcomingOpacity * 100)}%)`}>
                        <input type="range" min={0.1} max={1} step={0.05} value={draft.lyricFlow.upcomingOpacity} onChange={(event) => edit({ lyricFlow: { ...draft.lyricFlow!, upcomingOpacity: Number(event.target.value) } })} />
                      </Field>
                    </div>
                  ) : null}
                  {draft.showLabel ? (
                    <label className="inline-controls" title="Where the section label (VERSE 1, the scripture reference) sits">
                      Label corner
                      <select value={draft.labelPosition ?? ''} onChange={(event) => edit({ labelPosition: (event.target.value || undefined) as Draft['labelPosition'] })}>
                        <option value="">Leave as is</option>
                        <option value="hidden">No label</option>
                        {LABEL_CORNERS.map((corner) => <option key={corner.id} value={corner.id}>{corner.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                  <label>
                    Label color <input type="color" value={draft.accent.startsWith('#') ? draft.accent.slice(0, 7) : '#7dd3fc'} onChange={(event) => edit({ accent: event.target.value })} />
                  </label>
                </div>
              </div>
            </fieldset>

            <div className="themes-actions">
              {draft.id && canEdit ? (
                <button type="button" className="button danger-ghost" onClick={() => void remove()}>
                  <Trash2 size={15} /> Delete
                </button>
              ) : null}
              {canEdit && draft.id ? (
                <button type="button" className="button ghost" onClick={() => create(draft.kind, draft)}>
                  <Copy size={15} /> Duplicate
                </button>
              ) : null}
              {canEdit ? (
                <button type="button" className="button primary" onClick={() => void save()} disabled={busy || !dirty}>
                  {busy ? 'Saving…' : dirty ? 'Save' : 'Saved'}
                </button>
              ) : null}
            </div>
          </section>
        ) : (
          <section className="panel themes-editor">
            <p className="muted">Choose a theme or template, or create a new one.</p>
          </section>
        )}
      </div>

      <MediaPicker
        open={pickerOpen}
        media={media}
        filter="any"
        showBuiltIns
        title="Choose a theme background"
        onClose={() => setPickerOpen(false)}
        onSelect={(item) => {
          edit({
            background: { type: 'media', mediaId: item.id, fit: 'cover', overlayColor: '#000000', overlayOpacity: item.kind === 'video' ? 0.2 : 0.1, keyColor: 'transparent', keyTolerance: 0 } as Draft['background'],
          });
          setPickerOpen(false);
        }}
      />
    </div>
  );
}

const PREVIEW_LYRICS = [
  ['Amazing grace, how sweet the sound', 'That saved a wretch like me'],
  ['I once was lost, but now am found', 'Was blind, but now I see'],
  ["'Twas grace that taught my heart to fear", 'And grace my fears relieved'],
  ['How precious did that grace appear', 'The hour I first believed'],
].map((lines) => lines.join(String.fromCharCode(10))).map((text, index) => ({ key: String(index), text }));

/** The theme's Lyric Flow, stepping through a sample song (same renderer as the presenter). */
function LyricFlowPreview({ draft }: { draft: SlideStyle }) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setCurrent((value) => (value + 1) % PREVIEW_LYRICS.length), 2200);
    return () => window.clearInterval(timer);
  }, []);
  const settings = useMemo(
    () => resolveLyricFlowAlign(mergeLyricFlow(draft.lyricFlow), draft.text.verticalAlign),
    [draft.lyricFlow, draft.text.verticalAlign],
  );
  return (
    <LyricFlowView
      blocks={PREVIEW_LYRICS}
      current={current}
      settings={settings}
      fontFamily={draft.text.fontFamily}
      fontWeight={draft.text.fontWeight}
      color={draft.text.color}
      style={{ zIndex: 2 }}
    />
  );
}
