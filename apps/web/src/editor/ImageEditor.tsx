import { useEffect, useMemo, useRef, useState } from 'react';
import { FlipHorizontal, FlipVertical, RotateCcw, RotateCw } from 'lucide-react';
import type { Media } from '@anthem/shared';
import { mediaFileUrl, uploadMedia } from '../api';

interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 };
const ASPECTS: Array<[string, number | null]> = [
  ['Free', null],
  ['16:9', 16 / 9],
  ['4:3', 4 / 3],
  ['1:1', 1],
  ['9:16', 9 / 16],
];

/**
 * Basic image edits (rotate, flip, crop). Saving replaces the media file in
 * place, so every slide and sign that uses the image picks up the change.
 */
export function ImageEditor({
  media,
  onSaved,
  onCancel,
}: {
  media: Media;
  onSaved: (media: Media) => void;
  onCancel: () => void;
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState('');
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [crop, setCrop] = useState<Crop>(NO_CROP);
  const [saving, setSaving] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => setImage(img);
    img.onerror = () => setError('This image could not be loaded for editing.');
    img.src = `${mediaFileUrl(media.id)}?edit=${Date.now()}`;
  }, [media.id]);

  // Size of the image after rotation (before cropping).
  const rotated = useMemo(() => {
    if (!image) return { width: 0, height: 0 };
    const sideways = rotation % 180 !== 0;
    return sideways
      ? { width: image.naturalHeight, height: image.naturalWidth }
      : { width: image.naturalWidth, height: image.naturalHeight };
  }, [image, rotation]);

  const output = useMemo(
    () => ({
      x: Math.round((rotated.width * crop.left) / 100),
      y: Math.round((rotated.height * crop.top) / 100),
      width: Math.max(1, Math.round(rotated.width * (1 - (crop.left + crop.right) / 100))),
      height: Math.max(1, Math.round(rotated.height * (1 - (crop.top + crop.bottom) / 100))),
    }),
    [rotated, crop],
  );

  /** Draws the edited image at full resolution. */
  const render = (target: HTMLCanvasElement) => {
    if (!image) return;
    const full = document.createElement('canvas');
    full.width = rotated.width;
    full.height = rotated.height;
    const context = full.getContext('2d');
    if (!context) return;
    context.translate(rotated.width / 2, rotated.height / 2);
    context.rotate((rotation * Math.PI) / 180);
    context.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    target.width = output.width;
    target.height = output.height;
    target.getContext('2d')?.drawImage(full, output.x, output.y, output.width, output.height, 0, 0, output.width, output.height);
  };

  useEffect(() => {
    if (canvasRef.current) render(canvasRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, rotation, flipX, flipY, output]);

  const setAspect = (ratio: number | null) => {
    if (!ratio || !rotated.width) {
      setCrop(NO_CROP);
      return;
    }
    const current = rotated.width / rotated.height;
    if (current > ratio) {
      const keep = (ratio / current) * 100;
      setCrop({ left: (100 - keep) / 2, right: (100 - keep) / 2, top: 0, bottom: 0 });
    } else {
      const keep = (current / ratio) * 100;
      setCrop({ left: 0, right: 0, top: (100 - keep) / 2, bottom: (100 - keep) / 2 });
    }
  };

  const changeCrop = (key: keyof Crop, value: number) => {
    setCrop((current) => {
      const next = { ...current, [key]: value };
      // Always keep at least 5% of the image.
      if (next.left + next.right > 95) next[key] = 95 - (key === 'left' ? next.right : key === 'right' ? next.left : 0);
      if (next.top + next.bottom > 95) next[key] = 95 - (key === 'top' ? next.bottom : key === 'bottom' ? next.top : 0);
      return next;
    });
  };

  const save = async () => {
    if (!image) return;
    const canvas = document.createElement('canvas');
    render(canvas);
    const type = media.mimeType === 'image/jpeg' ? 'image/jpeg' : media.mimeType === 'image/webp' ? 'image/webp' : 'image/png';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
    if (!blob) {
      setError('The edited image could not be saved.');
      return;
    }
    const extension = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png';
    const base = media.originalName.replace(/\.[a-z0-9]+$/i, '');
    const file = new File([blob], `${base}.${extension}`, { type });
    setSaving(1);
    try {
      const result = await uploadMedia(file, (percent) => setSaving(Math.max(1, percent)), media.id);
      onSaved(result.media);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The edited image could not be saved.');
      setSaving(0);
    }
  };

  const changed = rotation !== 0 || flipX || flipY || crop.left + crop.right + crop.top + crop.bottom > 0;

  return (
    <div className="image-editor">
      <div className="image-editor-preview">
        {image ? <canvas ref={canvasRef} /> : <span className="muted">{error || 'Loading image…'}</span>}
      </div>
      <div className="image-editor-tools">
        <div className="button-row">
          <button type="button" className="button small ghost" onClick={() => setRotation((value) => (value + 270) % 360)} title="Rotate left">
            <RotateCcw size={14} /> Left
          </button>
          <button type="button" className="button small ghost" onClick={() => setRotation((value) => (value + 90) % 360)} title="Rotate right">
            <RotateCw size={14} /> Right
          </button>
          <button type="button" className={`button small ${flipX ? 'primary' : 'ghost'}`} onClick={() => setFlipX((value) => !value)}>
            <FlipHorizontal size={14} /> Flip
          </button>
          <button type="button" className={`button small ${flipY ? 'primary' : 'ghost'}`} onClick={() => setFlipY((value) => !value)}>
            <FlipVertical size={14} /> Flip
          </button>
        </div>
        <div className="segmented compact" role="group" aria-label="Crop shape">
          {ASPECTS.map(([label, ratio]) => (
            <button type="button" key={label} onClick={() => setAspect(ratio)}>
              {label}
            </button>
          ))}
        </div>
        <div className="image-editor-crop">
          {(['left', 'right', 'top', 'bottom'] as const).map((key) => (
            <label key={key} className="field compact-field">
              <span className="field-label">Crop {key} ({Math.round(crop[key])}%)</span>
              <input type="range" min={0} max={90} step={0.5} value={crop[key]} onChange={(event) => changeCrop(key, Number(event.target.value))} />
            </label>
          ))}
        </div>
        <span className="muted" style={{ fontSize: 11 }}>
          Result: {output.width} × {output.height}px. Saving replaces this image everywhere it's used.
        </span>
        {error && image ? <div className="form-error">{error}</div> : null}
        <div className="button-row">
          <button type="button" className="button ghost" onClick={onCancel} disabled={saving > 0}>Cancel</button>
          <button type="button" className="button primary" onClick={() => void save()} disabled={!changed || saving > 0 || !image}>
            {saving > 0 ? `Saving… ${saving}%` : 'Save edits'}
          </button>
        </div>
      </div>
    </div>
  );
}
