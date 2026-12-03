import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageElement, ShapeElement, TextElement } from '@anthem/shared';
import { cssColor, imageDimensions, parsePptx, parseXml, PptxImportError, PPTX_MEDIA_PREFIX, remapPptxMedia } from './pptx-import.js';
import { buildPptx, chartFrame, picture, placeholder, shape, tinyPng } from './pptx-fixture.js';

const texts = (elements: unknown[]) => elements.filter((element): element is TextElement => (element as TextElement).type === 'text');
const shapes = (elements: unknown[]) => elements.filter((element): element is ShapeElement => (element as ShapeElement).type === 'shape');
const images = (elements: unknown[]) => elements.filter((element): element is ImageElement => (element as ImageElement).type === 'image');

test('the XML reader keeps nesting, attributes and entities', () => {
  const root = parseXml('<?xml version="1.0"?><a:p x="1 &amp; 2"><a:r><a:t>Fish &amp; Loaves &#8212; &lt;5&gt;</a:t></a:r><a:br/></a:p>');
  const p = root.children[0]!;
  assert.equal(p.name, 'a:p');
  assert.equal(p.attrs.x, '1 & 2');
  assert.equal(p.children.length, 2);
  assert.equal(p.children[0]!.children[0]!.text, 'Fish & Loaves — <5>');
});

test('titles and bullets inherit fonts, sizes, colors and positions from the layout and master', () => {
  const deck = parsePptx(
    buildPptx([
      {
        shapes:
          placeholder('title', null, '<a:p><a:r><a:rPr lang="en-US"/><a:t>Announcements</a:t></a:r></a:p>') +
          placeholder(
            'body',
            '1',
            '<a:p><a:r><a:t>Youth group Friday</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Bring a friend</a:t></a:r></a:p><a:p><a:r><a:t>Christmas Eve</a:t></a:r></a:p>',
          ),
      },
    ]),
  );
  assert.equal(deck.slides.length, 1);
  const { slide } = deck.slides[0]!;
  assert.equal(slide.label, 'Announcements');
  // Master background: bgRef with bg2, which the master's color map points at dk2.
  assert.deepEqual(slide.background, { type: 'color', color: '#1f2a44' });
  assert.equal(slide.inheritBackground, false);

  const [title, body] = texts(slide.elements);
  assert.ok(title && body);
  assert.equal(title.text, 'Announcements');
  assert.equal(title.fontSize, 88); // 44 pt on a 13.33 in slide → 2 px per point
  assert.equal(title.fontWeight, 700);
  assert.match(title.fontFamily, /^"Montserrat"/);
  assert.equal(title.color, '#eeece1'); // tx2 → lt2
  assert.equal(title.align, 'center');
  assert.equal(title.verticalAlign, 'middle');
  assert.deepEqual([title.x, title.y, title.width, title.height], [132, 58, 1656, 209]);

  assert.equal(body.text, '• Youth group Friday\n    – Bring a friend\n• Christmas Eve');
  assert.equal(body.fontSize, 56);
  assert.match(body.fontFamily, /^"Open Sans"/);
  assert.equal(body.align, 'left');
  assert.equal(body.verticalAlign, 'top');
  assert.equal(body.shadow.color, 'transparent');

  // The master's accent bar shows on every slide, behind the content.
  const bar = shapes(slide.elements)[0];
  assert.ok(bar);
  assert.equal(bar.fill, '#2e75b6');
  assert.equal(slide.elements.indexOf(bar), 0);
});

test('designed slides keep text styling, shapes, backgrounds and pictures', () => {
  const deck = parsePptx(
    buildPptx([
      {
        background:
          '<p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="112233"/></a:gs><a:gs pos="100000"><a:srgbClr val="445566"/></a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill></p:bgPr></p:bg>',
        media: { rIdPic: 'image1.png' },
        shapes:
          shape({
            x: 1219200,
            y: 914400,
            cx: 9753600,
            cy: 1828800,
            textBox: true,
            body: '<a:bodyPr anchor="b"/>',
            paragraphs:
              '<a:p><a:pPr algn="r"/><a:r><a:rPr sz="6000" b="1" i="1"><a:solidFill><a:srgbClr val="FFD700"/></a:solidFill><a:latin typeface="Georgia"/></a:rPr><a:t>Grace Upon Grace</a:t></a:r></a:p>',
          }) +
          shape({
            x: 3657600,
            y: 3657600,
            cx: 4876800,
            cy: 1097280,
            geometry: 'roundRect',
            fill: '<a:solidFill><a:schemeClr val="accent2"><a:lumMod val="75000"/></a:schemeClr></a:solidFill>',
            paragraphs: '<a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2400"/><a:t>Join us</a:t></a:r></a:p>',
          }) +
          shape({ x: 457200, y: 5029200, cx: 1371600, cy: 1371600, geometry: 'ellipse', fill: '<a:solidFill><a:srgbClr val="EE4444"><a:alpha val="50000"/></a:srgbClr></a:solidFill>' }) +
          shape({ x: 914400, y: 3200400, cx: 10363200, cy: 0, geometry: 'line', line: '<a:ln w="38100"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln>' }) +
          picture('rIdPic', 2743200, 1828800, 5486400, 4114800, '<a:srcRect l="10000" b="20000"/>'),
        transition: '<p:transition spd="slow" advTm="8000"><p:push dir="l"/></p:transition>',
        notes: 'Greet everyone.\nMention the potluck.',
      },
    ]),
  );
  const result = deck.slides[0]!;
  const { slide } = result;
  assert.deepEqual(result.unsupported, []);
  assert.deepEqual(slide.background, { type: 'gradient', angle: 180, start: '#112233', end: '#445566' });
  assert.equal(slide.notes, 'Greet everyone.\nMention the potluck.');
  assert.equal(slide.transition, 'slide');
  assert.equal(slide.transitionDuration, 1000);
  assert.equal(slide.autoAdvanceSeconds, 8);

  const [heading, button] = texts(slide.elements);
  assert.ok(heading && button);
  assert.equal(heading.text, 'Grace Upon Grace');
  assert.equal(heading.fontSize, 120);
  assert.equal(heading.fontWeight, 700);
  assert.equal(heading.italic, true);
  assert.equal(heading.color, '#ffd700');
  assert.match(heading.fontFamily, /^"Georgia", .*serif$/);
  assert.equal(heading.align, 'right');
  assert.equal(heading.verticalAlign, 'bottom');
  assert.deepEqual([heading.x, heading.y, heading.width, heading.height], [192, 144, 1536, 288]);

  // Text in a filled rounded rectangle carries the fill itself.
  assert.equal(button.text, 'Join us');
  assert.equal(button.align, 'center');
  assert.equal(button.backgroundColor, '#94430d'); // accent2 at 75% luminance
  assert.ok(button.borderRadius > 0);

  const [circle, line] = shapes(slide.elements).slice(1);
  assert.ok(circle && line);
  assert.equal(circle.shape, 'ellipse');
  assert.equal(circle.fill, 'rgba(238, 68, 68, 0.5)');
  assert.equal(line.fill, '#ffffff');
  assert.equal(line.height, 6);

  const [photo] = images(slide.elements);
  assert.ok(photo);
  assert.equal(photo.mediaId, `${PPTX_MEDIA_PREFIX}ppt/media/image1.png`);
  assert.equal(photo.cropLeft, 10);
  assert.equal(photo.cropBottom, 20);
  assert.deepEqual([photo.x, photo.y, photo.width, photo.height], [432, 288, 864, 648]);
  assert.ok(deck.images.has('ppt/media/image1.png'));

  const remapped = remapPptxMedia(slide, new Map([['ppt/media/image1.png', 'media-1']]));
  assert.equal(images(remapped.elements)[0]!.mediaId, 'media-1');
});

test('slide order follows the deck, hidden slides are skipped, and unconvertible content is flagged', () => {
  const titled = (text: string) => placeholder('title', null, `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`);
  const deck = parsePptx(
    buildPptx(
      [
        { shapes: titled('One') },
        { shapes: titled('Two') + chartFrame() },
        { shapes: titled('Secret'), hidden: true },
        { shapes: titled('Four') },
      ],
      { order: [3, 0, 2, 1] },
    ),
  );
  assert.deepEqual(
    deck.slides.map((entry) => entry.slide.label),
    ['Four', 'One', 'Two'],
  );
  assert.deepEqual(
    deck.slides.map((entry) => entry.number),
    [1, 2, 4],
  );
  assert.equal(deck.hiddenSkipped, 1);
  assert.deepEqual(deck.slides[2]!.unsupported, ['a chart']);
  assert.equal(deck.slides[0]!.slide.transition, 'cut');
});

test('4:3 decks are centered on the 16:9 canvas', () => {
  const deck = parsePptx(
    buildPptx([{ shapes: shape({ x: 0, y: 0, cx: 9144000, cy: 6858000, fill: '<a:solidFill><a:srgbClr val="000000"/></a:solidFill>' }) }], {
      width: 9144000,
      height: 6858000,
    }),
  );
  const full = shapes(deck.slides[0]!.slide.elements).at(-1)!;
  assert.deepEqual([full.x, full.y, full.width, full.height], [240, 0, 1440, 1080]);
});

test('bad files get clear errors', () => {
  assert.throws(() => parsePptx(Buffer.from('not a zip')), PptxImportError);
  assert.throws(() => parsePptx(buildPptx([]).subarray(0, 10)), PptxImportError);
  assert.throws(() => parsePptx(buildPptx([])), /no slides/);
});

test('helpers', () => {
  assert.equal(cssColor({ r: 255, g: 0, b: 16, a: 1 }), '#ff0010');
  assert.deepEqual(imageDimensions(tinyPng()), { width: 2, height: 2 });
});
