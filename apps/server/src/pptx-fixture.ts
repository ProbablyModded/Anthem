/**
 * Builds small .pptx files for the PowerPoint import tests: a 16:9 deck with a theme, one master,
 * one title layout, and whatever slides the test passes in (raw <p:spTree> content and extras).
 */
import AdmZip from 'adm-zip';

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface FixtureSlide {
  /** Shapes inside <p:spTree>. */
  shapes: string;
  /** Optional <p:bg> element. */
  background?: string;
  /** Optional <p:transition> element. */
  transition?: string;
  hidden?: boolean;
  notes?: string;
  /** Pictures: rId → file name in ppt/media. */
  media?: Record<string, string>;
}

export function tinyPng(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGOQWxAFRAwQCgAdvgRhKU0o6AAAAABJRU5ErkJggg==',
    'base64',
  );
}

function rels(entries: Array<[string, string, string]>): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;
}

const THEME = `<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Test"><a:themeElements>
<a:clrScheme name="Test"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="2E75B6"/></a:accent1>
<a:accent2><a:srgbClr val="C55A11"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4>
<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
<a:fontScheme name="Test"><a:majorFont><a:latin typeface="Montserrat"/></a:majorFont><a:minorFont><a:latin typeface="Open Sans"/></a:minorFont></a:fontScheme>
<a:fmtScheme name="Test"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
</a:themeElements></a:theme>`;

const MASTER = `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster ${NS}><p:cSld>
<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef></p:bg>
<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm></p:spPr>
<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:t>Click to edit title</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></a:xfrm></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Click to edit text</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="4" name="Logo bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="0" y="6658000"/><a:ext cx="12192000" cy="200000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>
</p:spTree></p:cSld>
<p:clrMap bg1="lt1" tx1="dk1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
<p:txStyles>
<p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>
<p:bodyStyle><a:lvl1pPr algn="l"><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr>
<a:lvl2pPr><a:buChar char="–"/><a:defRPr sz="2400"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl2pPr></p:bodyStyle>
<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle>
</p:txStyles></p:sldMaster>`;

const LAYOUT = `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout ${NS} type="obj"><p:cSld name="Title and Content"><p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Click to edit title</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Click to edit text</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

/** Builds a deck. `order` lists slide indexes in presentation order (defaults to as given). */
export function buildPptx(slides: FixtureSlide[], options: { order?: number[]; width?: number; height?: number } = {}): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string | Buffer) => zip.addFile(name, Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8'));
  const order = options.order ?? slides.map((_, index) => index);
  add('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]));
  add(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId100"/></p:sldMasterIdLst><p:sldIdLst>${order
      .map((index, position) => `<p:sldId id="${256 + position}" r:id="rId${index + 1}"/>`)
      .join('')}</p:sldIdLst><p:sldSz cx="${options.width ?? 12192000}" cy="${options.height ?? 6858000}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  add(
    'ppt/_rels/presentation.xml.rels',
    rels([
      ...slides.map((_, index): [string, string, string] => [`rId${index + 1}`, 'slide', `slides/slide${index + 1}.xml`]),
      ['rId100', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ['rId101', 'theme', 'theme/theme1.xml'],
    ]),
  );
  add('ppt/theme/theme1.xml', THEME);
  add('ppt/slideMasters/slideMaster1.xml', MASTER);
  add(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['rId2', 'theme', '../theme/theme1.xml'],
    ]),
  );
  add('ppt/slideLayouts/slideLayout1.xml', LAYOUT);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]));

  slides.forEach((slide, index) => {
    const number = index + 1;
    add(
      `ppt/slides/slide${number}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${NS}${slide.hidden ? ' show="0"' : ''}><p:cSld>${slide.background ?? ''}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${slide.shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${slide.transition ?? ''}</p:sld>`,
    );
    const slideRels: Array<[string, string, string]> = [['rIdLayout', 'slideLayout', '../slideLayouts/slideLayout1.xml']];
    for (const [rId, file] of Object.entries(slide.media ?? {})) {
      slideRels.push([rId, 'image', `../media/${file}`]);
      add(`ppt/media/${file}`, tinyPng());
    }
    if (slide.notes !== undefined) {
      slideRels.push(['rIdNotes', 'notesSlide', `../notesSlides/notesSlide${number}.xml`]);
      add(
        `ppt/notesSlides/notesSlide${number}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${slide.notes
          .split('\n')
          .map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`)
          .join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      );
    }
    add(`ppt/slides/_rels/slide${number}.xml.rels`, rels(slideRels));
  });
  const pml = 'application/vnd.openxmlformats-officedocument.presentationml';
  const overrides: Array<[string, string]> = [
    ['/ppt/presentation.xml', `${pml}.presentation.main+xml`],
    ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'],
    ['/ppt/slideMasters/slideMaster1.xml', `${pml}.slideMaster+xml`],
    ['/ppt/slideLayouts/slideLayout1.xml', `${pml}.slideLayout+xml`],
    ...slides.map((_, index): [string, string] => [`/ppt/slides/slide${index + 1}.xml`, `${pml}.slide+xml`]),
    ...slides.flatMap((slide, index): Array<[string, string]> =>
      slide.notes === undefined ? [] : [[`/ppt/notesSlides/notesSlide${index + 1}.xml`, `${pml}.notesSlide+xml`]],
    ),
  ];
  add(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/>${overrides
      .map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`)
      .join('')}</Types>`,
  );
  return zip.toBuffer();
}

/** A placeholder shape with paragraphs. */
export function placeholder(type: string, idx: string | null, paragraphs: string): string {
  const ph = idx === null ? `<p:ph type="${type}"/>` : type === 'body' ? `<p:ph idx="${idx}"/>` : `<p:ph type="${type}" idx="${idx}"/>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="10" name="${type}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`;
}

/** A free shape at EMU coordinates. */
export function shape(options: {
  x: number;
  y: number;
  cx: number;
  cy: number;
  geometry?: string;
  fill?: string;
  line?: string;
  body?: string;
  paragraphs?: string;
  rot?: number;
  textBox?: boolean;
}): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="20" name="Shape"/><p:cNvSpPr${options.textBox ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${
    options.rot ? ` rot="${options.rot}"` : ''
  }><a:off x="${options.x}" y="${options.y}"/><a:ext cx="${options.cx}" cy="${options.cy}"/></a:xfrm><a:prstGeom prst="${options.geometry ?? 'rect'}"><a:avLst/></a:prstGeom>${
    options.fill ?? '<a:noFill/>'
  }${options.line ?? '<a:ln><a:noFill/></a:ln>'}</p:spPr>${
    options.paragraphs ? `<p:txBody>${options.body ?? '<a:bodyPr/>'}<a:lstStyle/>${options.paragraphs}</p:txBody>` : ''
  }</p:sp>`;
}

export function picture(rId: string, x: number, y: number, cx: number, cy: number, srcRect = ''): string {
  return `<p:pic><p:nvPicPr><p:cNvPr id="30" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/>${srcRect}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

export function chartFrame(): string {
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="40" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1000000" y="2000000"/><a:ext cx="6000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></p:graphicFrame>`;
}
