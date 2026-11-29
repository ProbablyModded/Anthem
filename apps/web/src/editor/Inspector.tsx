import type * as React from 'react';
import { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Trash2,
  Square,
} from 'lucide-react';
import type {
  CustomFont,
  ElementAnimation,
  ImageElement,
  Media,
  ShapeElement,
  Slide,
  SlideElement,
  TextElement,
} from '@anthem/shared';
import { Trash2 as TrashIcon } from 'lucide-react';
import { FONT_STACKS, LABEL_CORNERS, getBuiltInStyleState, getThemes, isSectionLabelElement, slideInheritsBackground } from '@anthem/shared';
import { mediaThumbUrl } from '../api';

interface InspectorProps {
  slide: Slide;
  element: SlideElement | null;
  media: Media[];
  fonts?: CustomFont[];
  readOnly?: boolean;
  onSlideChange: (patch: Partial<Slide>) => void;
  onElementChange: (patch: Partial<SlideElement>) => void;
  selectedElements: SlideElement[];
  onDeleteElement: () => void;
  onDuplicateElement: () => void;
  onAlignSelection: (edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onDistributeSelection: (axis: 'horizontal' | 'vertical') => void;
  onDeleteSelection: () => void;
  onDuplicateSelection: () => void;
  onGroupSelection: () => void;
  onUngroupSelection: () => void;
  onMoveLayer: (direction: 'up' | 'down') => void;
  onChooseImage: () => void;
  onChooseBackground: () => void;
  onApplyTheme: (themeId: string) => void;
}

export function Inspector({
  slide,
  element,
  media,
  fonts = [],
  readOnly,
  selectedElements,
  onSlideChange,
  onElementChange,
  onDeleteElement,
  onDuplicateElement,
  onAlignSelection,
  onDistributeSelection,
  onDeleteSelection,
  onDuplicateSelection,
  onGroupSelection,
  onUngroupSelection,
  onMoveLayer,
  onChooseImage,
  onChooseBackground,
  onApplyTheme,
}: InspectorProps) {
  if (selectedElements.length > 1) {
    return (
      <div className="inspector">
        <div className="inspector-heading">
          <div>
            <span className="eyebrow">Selection</span>
            <h3>{selectedElements.length} elements</h3>
          </div>
          <div className="layer-actions">
            <button type="button" className="icon-button" title="Duplicate selection" onClick={onDuplicateSelection} disabled={readOnly}>
              <Copy size={15} />
            </button>
            <button type="button" className="icon-button danger" title="Delete selection" onClick={onDeleteSelection} disabled={readOnly}>
              <Trash2 size={15} />
            </button>
          </div>
        </div>
        <div className="inspector-body">
          <InspectorSection title="Align">
            <div className="button-row">
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('left')} disabled={readOnly}>Left</button>
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('center')} disabled={readOnly}>Center</button>
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('right')} disabled={readOnly}>Right</button>
            </div>
            <div className="button-row">
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('top')} disabled={readOnly}>Top</button>
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('middle')} disabled={readOnly}>Middle</button>
              <button type="button" className="button small ghost" onClick={() => onAlignSelection('bottom')} disabled={readOnly}>Bottom</button>
            </div>
          </InspectorSection>
          <InspectorSection title="Distribute">
            <div className="button-row">
              <button type="button" className="button small ghost" onClick={() => onDistributeSelection('horizontal')} disabled={readOnly || selectedElements.length < 3}>
                Space horizontally
              </button>
              <button type="button" className="button small ghost" onClick={() => onDistributeSelection('vertical')} disabled={readOnly || selectedElements.length < 3}>
                Space vertically
              </button>
            </div>
          </InspectorSection>
          <InspectorSection title="Group">
            <div className="button-row">
              <button type="button" className="button small ghost" onClick={onGroupSelection} disabled={readOnly}>
                Group
              </button>
              <button type="button" className="button small ghost" onClick={onUngroupSelection} disabled={readOnly || selectedElements.every((element) => !element.groupId)}>
                Ungroup
              </button>
            </div>
            <p className="inspector-hint">Hold Shift while clicking elements to add or remove them. Clicking a grouped element selects the whole group.</p>
          </InspectorSection>
          <button type="button" className="button danger-ghost full" onClick={onDeleteSelection} disabled={readOnly}>
            <TrashIcon size={16} /> Delete selection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="inspector">
      <div className="inspector-heading">
        <div>
          <span className="eyebrow">{element ? element.type : 'Slide'}</span>
          <h3>{element ? elementName(element) : 'Design'}</h3>
        </div>
        {element ? (
          <div className="layer-actions">
            <button type="button" className="icon-button" title="Bring forward" onClick={() => onMoveLayer('up')} disabled={readOnly}>
              <ArrowUp size={15} />
            </button>
            <button type="button" className="icon-button" title="Send backward" onClick={() => onMoveLayer('down')} disabled={readOnly}>
              <ArrowDown size={15} />
            </button>
            <button type="button" className="icon-button" title="Duplicate" onClick={onDuplicateElement} disabled={readOnly}>
              <Copy size={15} />
            </button>
            <button type="button" className="icon-button danger" title="Delete" onClick={onDeleteElement} disabled={readOnly}>
              <Trash2 size={15} />
            </button>
          </div>
        ) : null}
      </div>

      {!element ? (
        <SlideSettings
          slide={slide}
          media={media}
          readOnly={readOnly}
          onSlideChange={onSlideChange}
          onChooseBackground={onChooseBackground}
          onApplyTheme={onApplyTheme}
        />
      ) : element.type === 'text' ? (
        <TextSettings
          element={element}
          fonts={fonts}
          readOnly={readOnly}
          onChange={onElementChange}
          onDelete={onDeleteElement}
        />
      ) : element.type === 'image' ? (
        <ImageSettings
          element={element}
          media={media}
          readOnly={readOnly}
          onChange={onElementChange}
          onChooseImage={onChooseImage}
        />
      ) : (
        <ShapeSettings element={element} readOnly={readOnly} onChange={onElementChange} />
      )}
    </div>
  );
}

function elementName(element: SlideElement): string {
  if (element.type === 'text') return element.text.trim().slice(0, 40) || 'Text';
  if (element.type === 'image') return 'Image';
  return element.shape === 'ellipse' ? 'Ellipse' : 'Rectangle';
}

function SlideSettings({
  slide,
  media,
  readOnly,
  onSlideChange,
  onChooseBackground,
  onApplyTheme,
}: {
  slide: Slide;
  media: Media[];
  readOnly?: boolean;
  onSlideChange: (patch: Partial<Slide>) => void;
  onChooseBackground: () => void;
  onApplyTheme: (themeId: string) => void;
}) {
  const background = slide.background;
  const gradientBackground = background.type === 'gradient' ? background : null;
  const mediaBackground = background.type === 'media' ? background : null;
  const backgroundMedia = mediaBackground ? media.find((item) => item.id === mediaBackground.mediaId) : null;

  return (
    <div className="inspector-body">
      <InspectorSection title="Background">
        <label className="toggle-row" title="Like ProPresenter: a slide without its own background keeps the item's background or the previous slide's.">
          <span>Carry over previous background</span>
          <input
            type="checkbox"
            checked={slideInheritsBackground(slide)}
            onChange={(event) => onSlideChange({ inheritBackground: event.target.checked })}
            disabled={readOnly}
          />
        </label>
        <div className="segmented">
          <button
            type="button"
            className={slide.background.type === 'color' ? 'active' : ''}
            onClick={() => onSlideChange({ background: { type: 'color', color: '#0b1020' } })}
            disabled={readOnly}
          >
            Color
          </button>
          <button
            type="button"
            className={slide.background.type === 'media' ? 'active' : ''}
            onClick={onChooseBackground}
            disabled={readOnly}
          >
            Image / video
          </button>
          <button
            type="button"
            className={slide.background.type === 'gradient' ? 'active' : ''}
            onClick={() =>
              onSlideChange({ background: { type: 'gradient', angle: 135, start: '#0b1020', end: '#1e293b' } })
            }
            disabled={readOnly}
          >
            Gradient
          </button>
        </div>

        {slide.background.type === 'color' ? (
          <ColorField
            label="Color"
            value={slide.background.color}
            onChange={(color) => onSlideChange({ background: { type: 'color', color } })}
            disabled={readOnly}
          />
        ) : gradientBackground ? (
          <>
            <div className="grid-2">
              <ColorField
                label="Start"
                value={gradientBackground.start}
                onChange={(start) => onSlideChange({ background: { ...gradientBackground, start } })}
                disabled={readOnly}
              />
              <ColorField
                label="End"
                value={gradientBackground.end}
                onChange={(end) => onSlideChange({ background: { ...gradientBackground, end } })}
                disabled={readOnly}
              />
            </div>
            <NumberField
              label="Angle"
              value={gradientBackground.angle}
              onChange={(angle) => onSlideChange({ background: { ...gradientBackground, angle } })}
              min={0}
              max={360}
              suffix="°"
              disabled={readOnly}
            />
          </>
        ) : mediaBackground ? (
          <>
            <div className="media-pick-row">
              {backgroundMedia ? (
                <img src={mediaThumbUrl(backgroundMedia.id)} alt="" className="media-pick-thumb" />
              ) : (
                <div className="media-pick-thumb placeholder"><ImageIcon size={20} /></div>
              )}
              <div>
                <strong>{backgroundMedia?.originalName ?? 'No media selected'}</strong>
                <span>{backgroundMedia?.kind ?? 'Choose an image or video'}</span>
              </div>
              <button type="button" className="button small ghost" onClick={onChooseBackground} disabled={readOnly}>
                Change
              </button>
            </div>
            <div className="grid-2">
              <SelectField
                label="Fit"
                value={mediaBackground.fit}
                onChange={(fit) => onSlideChange({ background: { ...mediaBackground, fit: fit as 'cover' | 'contain' } })}
                options={[['cover', 'Fill'], ['contain', 'Fit']]}
                disabled={readOnly}
              />
              <NumberField
                label="Overlay"
                value={Math.round((mediaBackground.overlayOpacity ?? 0) * 100)}
                onChange={(value) =>
                  onSlideChange({
                    background: { ...mediaBackground, overlayOpacity: Math.min(1, Math.max(0, value / 100)) },
                  })
                }
                suffix="%"
                disabled={readOnly}
              />
            </div>
            <ColorField
              label="Overlay color"
              value={mediaBackground.overlayColor ?? '#000000'}
              onChange={(value) => onSlideChange({ background: { ...mediaBackground, overlayColor: value } })}
              disabled={readOnly}
            />
            <ToggleField
              label="Chroma key background"
              checked={Boolean(mediaBackground.keyColor && mediaBackground.keyColor !== 'transparent')}
              onChange={(enabled) =>
                onSlideChange({
                  background: {
                    ...mediaBackground,
                    keyColor: enabled ? '#000000' : 'transparent',
                    keyTolerance: enabled ? mediaBackground.keyTolerance || 22 : 0,
                  },
                })
              }
              disabled={readOnly}
            />
            {mediaBackground.keyColor && mediaBackground.keyColor !== 'transparent' ? (
              <div className="grid-2">
                <ColorField
                  label="Key color"
                  value={mediaBackground.keyColor}
                  onChange={(keyColor) => onSlideChange({ background: { ...mediaBackground, keyColor } })}
                  disabled={readOnly}
                />
                <NumberField
                  label="Tolerance"
                  value={mediaBackground.keyTolerance ?? 0}
                  onChange={(keyTolerance) =>
                    onSlideChange({ background: { ...mediaBackground, keyTolerance } })
                  }
                  min={1}
                  max={100}
                  disabled={readOnly}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Theme">
        <div className="theme-row">
          {getThemes().filter((theme) => !getBuiltInStyleState().deleted.includes(theme.id)).map((theme) => (
            <button
              type="button"
              key={theme.id}
              className="theme-swatch"
              title={theme.name}
              onClick={() => onApplyTheme(theme.id)}
              disabled={readOnly}
            >
              <span style={{ background: theme.background }}>
                <i style={{ background: theme.accent }} />
              </span>
              {theme.name}
            </button>
          ))}
        </div>
        <p className="inspector-hint">Applies the theme's background and text styling to this slide.</p>
      </InspectorSection>

      <InspectorSection title="Slide">
        <Field label="Label">
          <input
            value={slide.label}
            onChange={(event) => onSlideChange({ label: event.target.value })}
            placeholder="e.g. Verse 1"
            disabled={readOnly}
          />
        </Field>
        {slide.elements.some((element) => isSectionLabelElement(slide, element)) ? (
          <Field label="Section label position">
            <div className="segmented label-corner-picker" role="group" aria-label="Section label corner">
              <button
                type="button"
                className={!slide.labelPosition ? 'active' : ''}
                onClick={() => onSlideChange({ labelPosition: undefined })}
                disabled={readOnly}
                title="Where it is now (drag it on the canvas)"
              >
                Free
              </button>
              <button
                type="button"
                className={slide.labelPosition === 'hidden' ? 'active' : ''}
                onClick={() => onSlideChange({ labelPosition: 'hidden' })}
                disabled={readOnly}
                title="Don't show the label on this slide (its text is kept)"
              >
                No label
              </button>
              {LABEL_CORNERS.map((corner) => (
                <button
                  type="button"
                  key={corner.id}
                  className={slide.labelPosition === corner.id ? 'active' : ''}
                  onClick={() => onSlideChange({ labelPosition: corner.id })}
                  disabled={readOnly}
                  title={corner.name}
                  aria-label={corner.name}
                >
                  {corner.id === 'top-left' ? '↖' : corner.id === 'top-right' ? '↗' : corner.id === 'bottom-left' ? '↙' : '↘'}
                </button>
              ))}
            </div>
          </Field>
        ) : null}
        <SelectField
          label="Transition"
          value={slide.transition}
          onChange={(value) => onSlideChange({ transition: value as Slide['transition'] })}
          options={[['fade', 'Fade'], ['cut', 'Cut'], ['slide', 'Slide left'], ['zoom', 'Zoom']]}
          disabled={readOnly}
        />
        {slide.transition !== 'cut' ? (
          <Field
            label={
              slide.transitionDuration === undefined
                ? 'Transition length (presenter default)'
                : `Transition length (${(slide.transitionDuration / 1000).toFixed(2)}s)`
            }
          >
            <div className="inline-controls">
              <input
                type="range"
                min={0}
                max={3000}
                step={50}
                value={slide.transitionDuration ?? 320}
                onChange={(event) => onSlideChange({ transitionDuration: Number(event.target.value) })}
                disabled={readOnly}
              />
              {slide.transitionDuration !== undefined ? (
                <button type="button" className="button small ghost" onClick={() => onSlideChange({ transitionDuration: undefined })} disabled={readOnly}>
                  Default
                </button>
              ) : null}
            </div>
          </Field>
        ) : null}
        <Field label="Auto-advance after (seconds, 0 = manual)">
          <input
            type="number"
            min={0}
            max={3600}
            value={slide.autoAdvanceSeconds ?? 0}
            onChange={(event) => {
              const value = Math.max(0, Math.min(3600, Number(event.target.value) || 0));
              onSlideChange({ autoAdvanceSeconds: value > 0 ? value : undefined });
            }}
            disabled={readOnly}
          />
        </Field>
        <Field label="Speaker / production notes">
          <textarea
            value={slide.notes}
            onChange={(event) => onSlideChange({ notes: event.target.value })}
            rows={3}
            placeholder="Visible on the stage display only"
            disabled={readOnly}
          />
        </Field>
      </InspectorSection>
    </div>
  );
}

function TextSettings({
  element,
  fonts,
  readOnly,
  onChange,
  onDelete,
}: {
  element: TextElement;
  fonts: CustomFont[];
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
  onDelete: () => void;
}) {
  const fontOptions = [
    ...FONT_STACKS.map((font) => [font.value, font.label] as [string, string]),
    ...fonts.map((font) => [`"${font.name}", sans-serif`, font.name] as [string, string]),
  ];
  return (
    <div className="inspector-body">
      <InspectorSection title="Content">
        <Field label="Text">
          <textarea
            value={element.text}
            onChange={(event) => onChange({ text: event.target.value })}
            rows={5}
            disabled={readOnly}
          />
        </Field>
        <div className="text-variable-row">
          <span>Insert</span>
          {[
            ['clock', 'Clock'],
            ['date', 'Date'],
            ['service', 'Service'],
            ['item', 'Item'],
            ['slide', 'Slide'],
            ['index', 'Slide #'],
            ['total', 'Total'],
          ].map(([variable, label]) => (
            <button
              type="button"
              key={variable}
              className="variable-chip"
              onClick={() => onChange({ text: `${element.text}${element.text && !element.text.endsWith(' ') ? ' ' : ''}{{${variable}}}` })}
              disabled={readOnly}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="inspector-hint">
          Variables update live on the output, stage, and signage. Use <code>{'{{countdown}}'}</code> for the service countdown.
        </p>
        <div className="grid-2">
          <SelectField
            label="Font"
            value={element.fontFamily}
            onChange={(fontFamily) => onChange({ fontFamily })}
            options={fontOptions}
            disabled={readOnly}
          />
          <SelectField
            label="Weight"
            value={String(element.fontWeight)}
            onChange={(fontWeight) => onChange({ fontWeight: Number(fontWeight) })}
            options={[['300', 'Light'], ['400', 'Regular'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Heavy'], ['900', 'Black']]}
            disabled={readOnly}
          />
        </div>
        <div className="grid-2">
          <NumberField label="Size" value={element.fontSize} onChange={(fontSize) => onChange({ fontSize })} min={10} disabled={readOnly} />
          <NumberField label="Line height" value={element.lineHeight} onChange={(lineHeight) => onChange({ lineHeight })} step={0.05} min={0.7} disabled={readOnly} />
        </div>
        <ColorField label="Color" value={element.color} onChange={(color) => onChange({ color })} disabled={readOnly} />
        <div className="button-row">
          <button type="button" className={element.italic ? 'toggle active' : 'toggle'} onClick={() => onChange({ italic: !element.italic })} disabled={readOnly}>
            <em>I</em>
          </button>
          <button type="button" className={element.underline ? 'toggle active' : 'toggle'} onClick={() => onChange({ underline: !element.underline })} disabled={readOnly}>
            <u>U</u>
          </button>
        </div>
        <div className="grid-2">
          <div>
            <span className="field-label">Horizontal</span>
            <div className="segmented compact">
              {(['left', 'center', 'right'] as const).map((align) => (
                <button
                  type="button"
                  key={align}
                  className={element.align === align ? 'active' : ''}
                  onClick={() => onChange({ align })}
                  disabled={readOnly}
                  title={align}
                >
                  {align === 'left' ? <AlignLeft size={14} /> : align === 'center' ? <AlignCenter size={14} /> : <AlignRight size={14} />}
                </button>
              ))}
            </div>
          </div>
          <SelectField
            label="Vertical"
            value={element.verticalAlign}
            onChange={(verticalAlign) => onChange({ verticalAlign: verticalAlign as TextElement['verticalAlign'] })}
            options={[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]}
            disabled={readOnly}
          />
        </div>
      </InspectorSection>

      <InspectorSection title="Effects">
        <div className="grid-2">
          <NumberField label="Outline" value={element.outlineWidth} onChange={(outlineWidth) => onChange({ outlineWidth })} min={0} disabled={readOnly} />
          <ColorField label="Outline color" value={element.outlineColor} onChange={(outlineColor) => onChange({ outlineColor })} disabled={readOnly} />
        </div>
        <div className="grid-2">
          <NumberField label="Shadow X" value={element.shadow.x} onChange={(x) => onChange({ shadow: { ...element.shadow, x } })} disabled={readOnly} />
          <NumberField label="Shadow Y" value={element.shadow.y} onChange={(y) => onChange({ shadow: { ...element.shadow, y } })} disabled={readOnly} />
          <NumberField label="Blur" value={element.shadow.blur} onChange={(blur) => onChange({ shadow: { ...element.shadow, blur } })} min={0} disabled={readOnly} />
          <ColorField label="Shadow color" value={element.shadow.color} onChange={(color) => onChange({ shadow: { ...element.shadow, color } })} disabled={readOnly} />
        </div>
        <div className="grid-2">
          <NumberField label="Letter spacing" value={element.letterSpacing} onChange={(letterSpacing) => onChange({ letterSpacing })} disabled={readOnly} />
          <NumberField label="Padding" value={element.padding} onChange={(padding) => onChange({ padding })} min={0} disabled={readOnly} />
        </div>
        <div className="grid-2">
          <ColorField label="Box color" value={element.backgroundColor} onChange={(backgroundColor) => onChange({ backgroundColor })} disabled={readOnly} />
          <NumberField label="Box radius" value={element.borderRadius} onChange={(borderRadius) => onChange({ borderRadius })} min={0} disabled={readOnly} />
        </div>
        <BlendField element={element} readOnly={readOnly} onChange={onChange} />
        <ToggleField
          label="Shrink text to fit"
          checked={element.autoFit}
          onChange={(autoFit) => onChange({ autoFit })}
          disabled={readOnly}
        />
      </InspectorSection>

      <AnimationSection element={element} readOnly={readOnly} onChange={onChange} />

      <GeometrySection element={element} readOnly={readOnly} onChange={onChange} />
      <button type="button" className="button danger-ghost full" onClick={onDelete} disabled={readOnly}>
        <Trash2 size={16} /> Delete text
      </button>
    </div>
  );
}

function ImageSettings({
  element,
  media,
  readOnly,
  onChange,
  onChooseImage,
}: {
  element: ImageElement;
  media: Media[];
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
  onChooseImage: () => void;
}) {
  const selected = media.find((item) => item.id === element.mediaId);
  return (
    <div className="inspector-body">
      <InspectorSection title="Image">
        <div className="media-pick-row">
          {selected ? (
            <img src={mediaThumbUrl(selected.id)} alt="" className="media-pick-thumb" />
          ) : (
            <div className="media-pick-thumb placeholder"><ImageIcon size={20} /></div>
          )}
          <div>
            <strong>{selected?.originalName ?? 'No image selected'}</strong>
            <span>{selected?.width ? `${selected.width}×${selected.height}` : 'Choose from the media library'}</span>
          </div>
          <button type="button" className="button small ghost" onClick={onChooseImage} disabled={readOnly}>
            Choose
          </button>
        </div>
        <div className="grid-2">
          <SelectField
            label="Fit"
            value={element.fit}
            onChange={(fit) => onChange({ fit: fit as 'cover' | 'contain' })}
            options={[['cover', 'Fill'], ['contain', 'Fit']]}
            disabled={readOnly}
          />
          <NumberField label="Radius" value={element.borderRadius} onChange={(borderRadius) => onChange({ borderRadius })} min={0} disabled={readOnly} />
        </div>
        <SelectField
          label="Mask"
          value={element.maskShape}
          onChange={(maskShape) => onChange({ maskShape: maskShape as ImageElement['maskShape'] })}
          options={[['none', 'None'], ['rounded', 'Rounded box'], ['circle', 'Circle']]}
          disabled={readOnly}
        />
        <ToggleField
          label="Chroma key"
          checked={element.keyColor !== 'transparent'}
          onChange={(enabled) =>
            onChange({ keyColor: enabled ? '#000000' : 'transparent', keyTolerance: enabled ? element.keyTolerance || 22 : 0 })
          }
          disabled={readOnly}
        />
        {element.keyColor !== 'transparent' ? (
          <div className="grid-2">
            <ColorField label="Key color" value={element.keyColor} onChange={(keyColor) => onChange({ keyColor })} disabled={readOnly} />
            <NumberField
              label="Tolerance"
              value={element.keyTolerance}
              onChange={(keyTolerance) => onChange({ keyTolerance })}
              min={1}
              max={100}
              disabled={readOnly}
            />
          </div>
        ) : null}
      </InspectorSection>

      <InspectorSection title="Adjustments">
        <div className="grid-2">
          <NumberField label="Brightness" value={element.brightness} onChange={(brightness) => onChange({ brightness })} min={0} max={200} suffix="%" disabled={readOnly} />
          <NumberField label="Contrast" value={element.contrast} onChange={(contrast) => onChange({ contrast })} min={0} max={200} suffix="%" disabled={readOnly} />
          <NumberField label="Saturation" value={element.saturation} onChange={(saturation) => onChange({ saturation })} min={0} max={200} suffix="%" disabled={readOnly} />
          <NumberField label="Hue" value={element.hueRotate} onChange={(hueRotate) => onChange({ hueRotate })} min={0} max={360} suffix="°" disabled={readOnly} />
          <NumberField label="Blur" value={element.blur} onChange={(blur) => onChange({ blur })} min={0} max={40} suffix="px" disabled={readOnly} />
          <NumberField label="Grayscale" value={element.grayscale} onChange={(grayscale) => onChange({ grayscale })} min={0} max={100} suffix="%" disabled={readOnly} />
        </div>
      </InspectorSection>

      <InspectorSection title="Crop">
        <div className="grid-2">
          <NumberField label="Top" value={element.cropTop} onChange={(cropTop) => onChange({ cropTop })} min={0} max={45} suffix="%" disabled={readOnly} />
          <NumberField label="Bottom" value={element.cropBottom} onChange={(cropBottom) => onChange({ cropBottom })} min={0} max={45} suffix="%" disabled={readOnly} />
          <NumberField label="Left" value={element.cropLeft} onChange={(cropLeft) => onChange({ cropLeft })} min={0} max={45} suffix="%" disabled={readOnly} />
          <NumberField label="Right" value={element.cropRight} onChange={(cropRight) => onChange({ cropRight })} min={0} max={45} suffix="%" disabled={readOnly} />
        </div>
        <BlendField element={element} readOnly={readOnly} onChange={onChange} />
      </InspectorSection>

      <AnimationSection element={element} readOnly={readOnly} onChange={onChange} />
      <GeometrySection element={element} readOnly={readOnly} onChange={onChange} />
    </div>
  );
}

function ShapeSettings({
  element,
  readOnly,
  onChange,
}: {
  element: ShapeElement;
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
}) {
  return (
    <div className="inspector-body">
      <InspectorSection title="Shape">
        <div className="segmented">
          <button type="button" className={element.shape === 'rect' ? 'active' : ''} onClick={() => onChange({ shape: 'rect' })} disabled={readOnly}>
            <Square size={14} /> Rectangle
          </button>
          <button type="button" className={element.shape === 'ellipse' ? 'active' : ''} onClick={() => onChange({ shape: 'ellipse' })} disabled={readOnly}>
            <span className="ellipse-icon" /> Ellipse
          </button>
        </div>
        <ColorField label="Fill" value={element.fill} onChange={(fill) => onChange({ fill })} disabled={readOnly} />
        <ColorField label="Stroke" value={element.stroke} onChange={(stroke) => onChange({ stroke })} disabled={readOnly} />
        <div className="grid-2">
          <NumberField label="Stroke width" value={element.strokeWidth} onChange={(strokeWidth) => onChange({ strokeWidth })} min={0} disabled={readOnly} />
          <NumberField label="Radius" value={element.borderRadius} onChange={(borderRadius) => onChange({ borderRadius })} min={0} disabled={readOnly} />
        </div>
        <BlendField element={element} readOnly={readOnly} onChange={onChange} />
      </InspectorSection>
      <AnimationSection element={element} readOnly={readOnly} onChange={onChange} />
      <GeometrySection element={element} readOnly={readOnly} onChange={onChange} />
    </div>
  );
}

function BlendField({
  element,
  readOnly,
  onChange,
}: {
  element: SlideElement;
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
}) {
  return (
    <SelectField
      label="Blend mode"
      value={element.blendMode ?? 'normal'}
      onChange={(blendMode) =>
        onChange({ blendMode: blendMode === 'normal' ? undefined : (blendMode as SlideElement['blendMode']) })
      }
      options={[
        ['normal', 'Normal'],
        ['multiply', 'Multiply'],
        ['screen', 'Screen'],
        ['overlay', 'Overlay'],
        ['darken', 'Darken'],
        ['lighten', 'Lighten'],
        ['color-dodge', 'Color dodge'],
        ['soft-light', 'Soft light'],
      ]}
      disabled={readOnly}
    />
  );
}

const ANIMATION_OPTIONS: Array<[ElementAnimation['type'], string]> = [
  ['none', 'None'],
  ['fade', 'Fade in'],
  ['slide-up', 'Slide up'],
  ['slide-down', 'Slide down'],
  ['slide-left', 'Slide from right'],
  ['slide-right', 'Slide from left'],
  ['zoom', 'Zoom in'],
];

function AnimationSection({
  element,
  readOnly,
  onChange,
}: {
  element: SlideElement;
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
}) {
  const animation = element.animation ?? { type: 'none' as const, duration: 700, delay: 0 };
  return (
    <InspectorSection title="Entrance animation">
      <SelectField
        label="Animation"
        value={animation.type}
        onChange={(type) =>
          onChange({
            animation:
              type === 'none'
                ? undefined
                : { ...animation, type: type as ElementAnimation['type'] },
          })
        }
        options={ANIMATION_OPTIONS}
        disabled={readOnly}
      />
      {animation.type !== 'none' ? (
        <div className="grid-2">
          <NumberField
            label="Duration"
            value={animation.duration}
            onChange={(duration) => onChange({ animation: { ...animation, duration } })}
            min={50}
            max={5000}
            suffix="ms"
            disabled={readOnly}
          />
          <NumberField
            label="Delay"
            value={animation.delay}
            onChange={(delay) => onChange({ animation: { ...animation, delay } })}
            min={0}
            max={5000}
            suffix="ms"
            disabled={readOnly}
          />
        </div>
      ) : null}
      <p className="inspector-hint">Plays when the slide goes live. The editor canvas shows the final state.</p>
    </InspectorSection>
  );
}

function GeometrySection({
  element,
  readOnly,
  onChange,
}: {
  element: SlideElement;
  readOnly?: boolean;
  onChange: (patch: Partial<SlideElement>) => void;
}) {
  return (
    <InspectorSection title="Position & opacity">
      <div className="grid-2">
        <NumberField label="X" value={element.x} onChange={(x) => onChange({ x })} disabled={readOnly} />
        <NumberField label="Y" value={element.y} onChange={(y) => onChange({ y })} disabled={readOnly} />
        <NumberField label="Width" value={element.width} onChange={(width) => onChange({ width })} min={20} disabled={readOnly} />
        <NumberField label="Height" value={element.height} onChange={(height) => onChange({ height })} min={20} disabled={readOnly} />
        <NumberField label="Rotation" value={element.rotation} onChange={(rotation) => onChange({ rotation })} disabled={readOnly} />
        <NumberField label="Opacity" value={Math.round(element.opacity * 100)} onChange={(opacity) => onChange({ opacity: Math.min(1, Math.max(0, opacity / 100)) })} suffix="%" min={0} max={100} disabled={readOnly} />
      </div>
      <div className="button-row">
        <button type="button" className="button small ghost" title="Align to left edge" onClick={() => onChange({ x: 0 })} disabled={readOnly}>Left</button>
        <button type="button" className="button small ghost" title="Align to top edge" onClick={() => onChange({ y: 0 })} disabled={readOnly}>Top</button>
        <button type="button" className="button small ghost" title="Align to right edge" onClick={() => onChange({ x: 1920 - element.width })} disabled={readOnly}>Right</button>
        <button type="button" className="button small ghost" title="Align to bottom edge" onClick={() => onChange({ y: 1080 - element.height })} disabled={readOnly}>Bottom</button>
      </div>
      <div className="button-row">
        <button type="button" className="button small ghost" onClick={() => onChange({ x: 960 - element.width / 2 })} disabled={readOnly}>Center H</button>
        <button type="button" className="button small ghost" onClick={() => onChange({ y: 540 - element.height / 2 })} disabled={readOnly}>Center V</button>
        <button type="button" className="button small ghost" title="Stretch to the full slide width" onClick={() => onChange({ x: 0, width: 1920 })} disabled={readOnly}>Fit width</button>
        <button type="button" className="button small ghost" title="Stretch to the full slide height" onClick={() => onChange({ y: 0, height: 1080 })} disabled={readOnly}>Fit height</button>
      </div>
      <ToggleField
        label="Lock element"
        checked={element.locked}
        onChange={(locked) => onChange({ locked })}
        disabled={readOnly}
      />
    </InspectorSection>
  );
}

const COLLAPSED_KEY = 'anthem.inspector.collapsed';

function readCollapsed(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

/** A titled inspector group; click the header to collapse or expand it (remembered per section). */
function InspectorSection({ title, children }: { title: string; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => Boolean(readCollapsed()[title]));
  const bodyId = `inspector-section-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      const saved = readCollapsed();
      if (next) saved[title] = true;
      else delete saved[title];
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(saved));
    } catch {
      // Not saved; the section still toggles for this session.
    }
  }
  return (
    <section className={collapsed ? 'inspector-section collapsed' : 'inspector-section'}>
      <h4>
        <button type="button" className="inspector-section-toggle" onClick={toggle} aria-expanded={!collapsed} aria-controls={bodyId}>
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          <span>{title}</span>
        </button>
      </h4>
      {collapsed ? null : (
        <div className="inspector-section-body" id={bodyId}>
          {children}
        </div>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step,
  suffix,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
}) {
  return (
    <label className="field compact-field">
      <span className="field-label">{label}</span>
      <div className="number-wrap">
        <input
          type="number"
          value={Number.isFinite(value) ? value : 0}
          min={min}
          max={max}
          step={step ?? 1}
          disabled={disabled}
          onChange={(event) => {
            const next = Number(event.target.value);
            onChange(Number.isFinite(next) ? next : 0);
          }}
        />
        {suffix ? <span>{suffix}</span> : null}
      </div>
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
  disabled?: boolean;
}) {
  return (
    <label className="field compact-field">
      <span className="field-label">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        {options.map(([optionValue, labelText]) => (
          <option value={optionValue} key={optionValue}>{labelText}</option>
        ))}
      </select>
    </label>
  );
}

function ColorField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000';
  return (
    <label className="field compact-field">
      <span className="field-label">{label}</span>
      <div className="color-wrap">
        <input
          type="color"
          value={hex}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-label={`${label} picker`}
        />
        <input value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} />
      </div>
    </label>
  );
}

function ToggleField({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />
    </label>
  );
}


