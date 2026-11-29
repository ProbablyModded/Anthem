import type { CSSProperties } from 'react';
import type { TextElement } from '@anthem/shared';

/**
 * The CSS for a text box's words: font, size, color, spacing, outline, shadow and alignment.
 * Shared by slides and Lyric Flow, so lyrics look the same in both.
 */
export function textElementCss(element: TextElement, fontSize: number, align: TextElement['align'] = element.align): CSSProperties {
  return {
    fontFamily: element.fontFamily,
    fontSize: `${fontSize}px`,
    fontWeight: element.fontWeight,
    fontStyle: element.italic ? 'italic' : 'normal',
    textDecoration: element.underline ? 'underline' : 'none',
    color: element.color,
    lineHeight: element.lineHeight,
    letterSpacing: `${element.letterSpacing}px`,
    textAlign: align,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    WebkitTextStroke: element.outlineWidth > 0 ? `${element.outlineWidth}px ${element.outlineColor}` : undefined,
    paintOrder: 'stroke fill',
    textShadow:
      element.shadow && element.shadow.color !== 'transparent'
        ? `${element.shadow.x}px ${element.shadow.y}px ${element.shadow.blur}px ${element.shadow.color}`
        : undefined,
  };
}
