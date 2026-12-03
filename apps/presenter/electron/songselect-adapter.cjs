'use strict';

/**
 * SongSelect page adapter: EVERY selector and every bit of page-reading/clicking logic for
 * songselect.ccli.com lives here, so a SongSelect layout change means editing only this file.
 *
 * Each entry is a list tried in order. Plain entries are CSS selectors; "text:…" matches a
 * button/link/menu item by its visible text, "aria:…" by its aria-label, "text-prefix:…" /
 * "text-contains:…" any short element by its text, and "heading-section:…" the content of the
 * section whose <h2>/<h3> heading has that text.
 *
 * The scripts below run inside the isolated SongSelect page (sandboxed, no preload) through
 * webContents.executeJavaScript. They only read the rendered page and click visible controls, as a
 * person would. They never call SongSelect's internal API routes and never read cookies, storage or
 * credentials.
 *
 * Verified against the real site (2026-11-29):
 * - Song page (signed out): title <h1>, tabs a.nav-product-link (General / Lyrics / Chords / Lead /
 *   Vocal), "Authors" section with a.authors links, "Copyrights" / "Administrators" sections that
 *   fill in after loading (signed in only). "Key: …" texts there belong to related videos.
 * - Lyrics page (signed in, from the SongSelect log): div.lyric-section > h3.heading-text (label) +
 *   div.lyrics-text (one per line); toolbar button[title="Export"]. Note the page also has an icon
 *   <i class="fa-ccli-lyrics">, so "any class containing 'lyrics'" is NOT a safe container selector.
 * - Chord / lead sheet pages (signed in): toolbar button[title="Transpose Key"] showing the current
 *   key, button[title="Export"], sheet in #ChordSheetViewerContainer.sheet-music-chords.
 * Not yet seen: the contents of the Transpose Key and Export menus. Those use the listed
 * selectors first and then "items that appeared after the click" with key-like / "PDF" text.
 * snapshot() records menus that are open, so the log shows them when a step fails.
 */
const SELECTORS = {
  // Song page metadata
  title: ['[data-testid="song-title"]', 'h1 .song-title', 'h1'],
  ccliNumber: ['[data-testid="ccli-number"]', 'text-prefix:CCLI Song #', 'text-prefix:CCLI Song Number', 'text-prefix:CCLI #'],
  artist: ['[data-testid="song-artist"]', '.song-artist', 'heading-section:Artists', 'heading-section:Artist'],
  writers: ['[data-testid="song-writers"]', 'heading-section:Authors', 'heading-section:Writers', '.authors'],
  // The song page has no reliable key field; the key comes from the chord sheet's key control.
  key: ['[data-testid="song-key"]', '.song-key', 'text-prefix:Original Key'],
  copyright: ['[data-testid="song-copyright"]', 'heading-section:Copyrights', 'heading-section:Copyright', '.copyright'],
  administrators: ['heading-section:Administrators'],
  // Lyrics page
  lyricsContainer: ['[data-testid="song-lyrics"]', '.music-sheet', '.sheet-container', '.song-viewer', 'div.lyrics', '#lyrics'],
  lyricsSection: ['[data-testid="lyric-section"]', '.lyric-section', '.song-section'],
  lyricsSectionLabel: ['[data-testid="section-label"]', '.heading-text', '.section-label', 'h3', 'h4'],
  lyricsLine: ['[data-testid="lyric-line"]', '.lyrics-text', '.lyric-line', 'p'],
  // Chord sheet text (chords over lyrics), read in the sheet's current key
  chordSheet: ['[data-testid="chord-sheet"]', '#ChordSheetViewerContainer', '.sheet-music-chords', '.chord-sheet'],
  // Key control (chord / lead sheet pages): a button that opens the list of keys, or a <select>
  keySelector: ['[data-testid="key-select"]', 'button[title="Transpose Key"]', 'button[title*="transpose" i]', 'select[aria-label*="key" i]', 'button[aria-label*="key" i]', '[role="combobox"][aria-label*="key" i]', 'select[name*="key" i]'],
  keyOption: ['[data-testid="key-option"]', '.dropdown-menu [role="menuitem"]', '[role="menu"] [role="menuitem"]', '[role="listbox"] [role="option"]', '[role="menuitemradio"]', '.dropdown-menu li', '.dropdown-menu a', '.dropdown-menu button', '.toolbar-button-dropdown-item'],
  // Export / download controls
  exportMenu: ['[data-testid="export-menu"]', 'button[title="Export"]', 'aria:Export', 'text:Export'],
  lyricsDownloadButton: ['#lyricsDownloadButton', '[data-testid="lyrics-download"]', 'text:Text File', 'text:Text', 'text:TXT', 'text-prefix:Download Lyrics'],
  chordSheetDownloadButton: ['#chordSheetDownloadButton', '[data-testid="chords-download-pdf"]', 'text:Download PDF', 'text:PDF', 'text-prefix:PDF', 'aria:Download PDF'],
  leadSheetDownloadButton: ['#leadSheetDownloadButton', '[data-testid="lead-download-pdf"]', 'text:Download PDF', 'text:PDF', 'text-prefix:PDF', 'aria:Download PDF'],
  // Second step some export menus show (a dialog with a final "Download" button)
  confirmDownload: ['[data-testid="confirm-download"]', '[role="dialog"] button[type="submit"]', 'text:Download'],
  // Pages SongSelect shows instead of the content (verification, limits)
  challenge: [
    '[data-testid="challenge"]',
    'iframe[src*="captcha" i]',
    'iframe[src*="challenge" i]',
    '#challenge-form',
    'text-contains:verify you are human',
    'text-contains:download limit',
    'text-contains:too many requests',
    'text-contains:temporarily blocked',
  ],
  signIn: ['[data-testid="sign-in"]', '.round-sign-in-btn', 'a[href*="signin" i]', 'a[href*="sign-in" i]', 'text:Sign In', 'text:Log In'],
};

/** Text that identifies the right menu item when the listed selectors don't match. */
const PATTERNS = {
  chordSheetDownloadButton: '\\bpdf\\b',
  leadSheetDownloadButton: '\\bpdf\\b',
  lyricsDownloadButton: '\\b(txt|text)\\b',
};

/**
 * Key names as SongSelect prints them: "Bb", "B♭", "F#/Gb", "Bb (Default)", "Key: Bb", "Gm".
 * keyName() gives the name in SongSelect's own spelling with ♭/♯ as b/# and extra words dropped
 * ('' when the text isn't a key); matchKey() finds a requested key among the offered ones, by
 * spelling first and then by pitch (so Bb picks A# only when A# is the spelling offered).
 * Plain functions: inlined into the page scripts and used by the importer and the unit tests.
 */
function keyName(value) {
  const text = String(value || '').replace(/♭/g, 'b').replace(/♯/g, '#').replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(key|original key|default key)\s*[:\-]?\s*/i, '').replace(/\s*\b(default|original|current|selected)\b\s*$/i, '').trim();
  const match = /^([A-Ga-g])\s*([#b]?)\s*(m(?!aj)|min)?(?:\s*\/\s*([A-Ga-g])\s*([#b]?)\s*(m(?!aj)|min)?)?$/.exec(text);
  if (!match) return '';
  const one = (letter, accidental, minor) => `${letter.toUpperCase()}${accidental}${minor ? 'm' : ''}`;
  return match[4] ? `${one(match[1], match[2], match[3])}/${one(match[4], match[5], match[6] || match[3])}` : one(match[1], match[2], match[3]);
}
function keyPitches(name) {
  const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  return String(name || '').split('/').map((part) => {
    const match = /^([A-G])([#b]?)(m?)$/.exec(part);
    if (!match) return null;
    return `${(BASE[match[1]] + (match[2] === '#' ? 1 : match[2] === 'b' ? 11 : 0)) % 12}${match[3]}`;
  }).filter(Boolean);
}
function matchKey(requested, offered) {
  const want = keyName(requested);
  if (!want) return '';
  const names = (offered || []).map(keyName).filter(Boolean);
  const exact = names.find((name) => name === want || name.split('/').includes(want));
  if (exact) return exact;
  const pitches = keyPitches(want);
  return names.find((name) => keyPitches(name).some((pitch) => pitches.includes(pitch))) || '';
}
const sameKey = (a, b) => !!keyName(a) && !!keyName(b) && matchKey(a, [b]) !== '';

/** Shared helpers, inlined into every page script. */
const HELPERS = `${keyName}
${keyPitches}
${matchKey}
const sameKey = ${sameKey};
` + String.raw`
const __wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const __visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('#CybotCookiebotDialog');
const __clickable = () => [...document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], li, summary, label')];
const __texty = () => [...document.querySelectorAll('body *')].filter((el) => el.childElementCount < 3 && !el.closest('#CybotCookiebotDialog'));
const __norm = (value) => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
function __all(list, root) {
  root = root || document;
  for (const entry of list) {
    let found = [];
    if (entry.startsWith('text:')) {
      const want = __norm(entry.slice(5));
      found = __clickable().filter((el) => __norm(el.textContent) === want || __norm(el.getAttribute('title')) === want);
    } else if (entry.startsWith('aria:')) {
      const want = __norm(entry.slice(5));
      found = [...root.querySelectorAll('[aria-label]')].filter((el) => __norm(el.getAttribute('aria-label')) === want);
    } else if (entry.startsWith('text-prefix:')) {
      const want = __norm(entry.slice(12));
      found = __texty().filter((el) => __norm(el.textContent).startsWith(want));
    } else if (entry.startsWith('text-contains:')) {
      const want = __norm(entry.slice(14));
      found = __texty().filter((el) => __norm(el.textContent).includes(want));
    } else if (entry.startsWith('heading-section:')) {
      const want = __norm(entry.slice(16));
      found = [...root.querySelectorAll('h2, h3')].filter((h) => __norm(h.textContent) === want).map((h) => h.nextElementSibling).filter(Boolean);
    } else {
      try { found = [...root.querySelectorAll(entry)]; } catch (e) { found = []; }
    }
    found = found.filter(__visible);
    if (found.length) return found;
  }
  return [];
}
const __one = (list, root) => __all(list, root)[0] || null;
const __text = (list) => { const el = __one(list); return el ? (el.innerText || el.textContent || '').trim() : ''; };
const __keyText = (value) => keyName(value);
const __isKey = (value) => !!keyName(value);
const __isDefault = (el) => /\bdefault\b/i.test(el.textContent || '') || /\bdefault\b/i.test(el.getAttribute('title') || '');
const __label = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30);
// Visible clickable leaves right now (to find what a click opened).
const __snapshotItems = () => new Set([...document.querySelectorAll('a, button, li, [role="menuitem"], [role="menuitemradio"], [role="option"], span, div')].filter((el) => el.childElementCount === 0 && __visible(el)));
const __newItems = (before) => [...__snapshotItems()].filter((el) => !before.has(el));
function __keyControl(S) {
  const control = __one(S.keySelector);
  if (control) return control;
  // A <select> whose options all look like keys.
  return [...document.querySelectorAll('select')].find((el) => __visible(el) && [...el.options].filter((o) => __isKey(o.textContent)).length >= 6) || null;
}
// The element a person would actually click for a matched item: the link/button inside or around it.
const __activator = (el) => (el && !/^(A|BUTTON)$/.test(el.tagName) ? el.querySelector("a, button") || el.closest("a, button, [role=\"menuitem\"], [role=\"option\"]") || el : el);
const __closeMenus = async () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await __wait(150);
};
`;

/** Builds an executeJavaScript source: helpers + the function, called with JSON args. */
function script(fn, ...args) {
  return `(() => { ${HELPERS}\nreturn (${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(', ')}); })()`;
}

// --- page scripts (run in the SongSelect page) -----------------------------------------------------

/** Reads the visible song metadata. `loading` is true while SongSelect still shows placeholders. */
function readMetadataScript(S) {
  const strip = (value, prefixes) => {
    let text = (value || '').replace(/[ \t]+/g, ' ').trim();
    for (const prefix of prefixes) if (text.toLowerCase().startsWith(prefix.toLowerCase())) text = text.slice(prefix.length).trim();
    return text.replace(/^[:#\-\s]+/, '').trim();
  };
  const writersEl = __one(S.writers);
  const writerLinks = writersEl ? [...writersEl.querySelectorAll('a')].map((a) => a.textContent.trim()).filter(Boolean) : [];
  const lines = (el) => (el ? (el.innerText || '').split('\n').map((line) => line.trim()).filter(Boolean) : []);
  const copyrightLines = lines(__one(S.copyright));
  const adminLines = lines(__one(S.administrators));
  return {
    title: __text(S.title).split('\n')[0].trim(),
    ccliNumber: strip(__text(S.ccliNumber), ['CCLI Song Number', 'CCLI Song #', 'CCLI #', 'CCLI']).replace(/\D/g, ''),
    artist: strip(__text(S.artist), ['Artist', 'By']),
    writers: writerLinks.length ? writerLinks.join(', ') : strip(__text(S.writers), ['Writers', 'Authors', 'Written by']),
    key: strip(__text(S.key), ['Original Key']).split(/[\s|]/)[0] || '',
    copyright: [...copyrightLines, ...(adminLines.length ? [`Admin. by ${adminLines.join(', ')}`] : [])].join('\n'),
    copyrights: copyrightLines,
    administrators: adminLines,
    loading: !!document.querySelector('section .placeholder'),
  };
}

/** Reads the rendered lyrics into sections (label + lines), keeping order and line breaks. */
function readLyricsScript(S) {
  const clean = (value) => (value || '').replace(/ /g, ' ').replace(/\s+$/g, '');
  const container = __one(S.lyricsContainer);
  // Sections inside the lyrics container, or anywhere on the page.
  const sectionEls = (container && __all(S.lyricsSection, container).length ? __all(S.lyricsSection, container) : __all(S.lyricsSection));
  const structured = sectionEls.map((section) => {
    const labelEl = __one(S.lyricsSectionLabel, section);
    const label = labelEl ? (labelEl.textContent || '').trim() : '';
    let lines = __all(S.lyricsLine, section).filter((line) => line !== labelEl && !labelEl?.contains(line)).map((line) => clean(line.innerText || line.textContent));
    if (!lines.length) {
      // No line elements: the section's own text minus its label.
      lines = (section.innerText || '').split('\n').map(clean).filter((line) => line && line.trim() !== label);
    }
    return { label, text: lines.filter((line) => line.trim()).join('\n').trim() };
  }).filter((section) => section.text);
  if (structured.length) return { found: true, sections: structured, how: 'structured' };
  // Heuristic: section labels ("Verse 1", "Chorus", …) on their own line, lyrics after them, until
  // the copyright / CCLI footer.
  const LABEL = /^(verse|chorus|pre-?chorus|bridge|tag|intro|outro|ending|interlude|instrumental|refrain|coda|vamp|turnaround|misc(ellaneous)?|channel|breakdown|hook|post-?chorus)( \d+[a-z]?)?$/i;
  const STOP = /^(ccli|©|copyright|for use solely|ccli song|ccli license|terms of use|note:)/i;
  const root = container || document.querySelector('main') || document.body;
  const sections = [];
  let current = null;
  for (const raw of (root.innerText || '').split('\n')) {
    const line = clean(raw).trim();
    if (LABEL.test(line)) {
      current = { label: line, lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    if (STOP.test(line)) break;
    // Blank lines inside a section come from paragraph spacing, not from the lyrics.
    if (line) current.lines.push(line);
  }
  const parsed = sections.map((section) => ({ label: section.label, text: section.lines.join('\n').trim() })).filter((section) => section.text);
  return { found: parsed.length > 0, sections: parsed, how: 'labels' };
}

/**
 * Reads the chord sheet as text in its current key: per section, the chord lines (lyric lines are
 * dropped; the lyrics come from the lyrics page). Used for Anthem's own transposing.
 */
function readChordSheetScript(S) {
  const container = __one(S.chordSheet);
  if (!container) return { found: false, sections: [], chart: [] };
  const CHORD = /^[([]*[A-G](#|b|♯|♭)?(m|maj|min|dim|aug|sus|add|M|\+|°|ø|\d|\(|\)|b|#|♭|♯|\/[A-G](#|b|♯|♭)?)*[)\]]*$/;
  const isChordLine = (line) => {
    const tokens = line.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    return tokens.filter((token) => CHORD.test(token) || /^[|%x\-–.:]+$/.test(token)).length / tokens.length >= 0.75 && tokens.some((token) => CHORD.test(token));
  };
  const LABEL = /^(verse|chorus|pre-?chorus|bridge|tag|intro|outro|ending|interlude|instrumental|refrain|coda|vamp|turnaround|misc(ellaneous)?|channel|breakdown|hook|post-?chorus)( \d+[a-z]?)?$/i;
  // The sheet's footer (copyright, CCLI numbers, usage notes) ends the chart.
  const FOOTER = /^(ccli|©|\(c\)|copyright|for use solely|note:|all rights reserved|words and music|admin\.? by|administered by)/i;
  const accidentals = (text) => text.replace(/♯/g, '#').replace(/♭/g, 'b');
  // Lines as drawn: the text pieces grouped by their position on the page (the sheet may be drawn
  // with positioned spans or SVG text, where innerText has no line breaks or no text at all).
  const drawnLines = () => {
    const pieces = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = (node.nodeValue || '').replace(/\u00a0/g, ' ');
      if (!value.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      let rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height && node.parentElement) rect = node.parentElement.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      pieces.push({ text: value.trim(), top: rect.top + rect.height / 2, left: rect.left, width: rect.width, height: rect.height || 10 });
    }
    pieces.sort((a, b) => a.top - b.top || a.left - b.left);
    const lines = [];
    for (const piece of pieces) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(piece.top - line.top) < Math.max(3, Math.min(piece.height, line.height) * 0.4)) line.pieces.push(piece);
      else lines.push({ top: piece.top, height: piece.height, pieces: [piece] });
    }
    const charWidths = pieces.map((piece) => piece.width / Math.max(1, piece.text.length)).filter((width) => width > 0).sort((a, b) => a - b);
    const charWidth = charWidths[Math.floor(charWidths.length / 2)] || 8;
    const left = container.getBoundingClientRect().left;
    // Positions become spaces (one column per average character), so chords stay over their words.
    // Pieces that touch (a word split around a chord) are joined without a space; two chords never are.
    return lines.map((line) => line.pieces.sort((a, b) => a.left - b.left).reduce((text, piece, index, all) => {
      const column = Math.max(0, Math.min(200, Math.round((piece.left - left) / charWidth)));
      if (!index) return ' '.repeat(column) + piece.text;
      const prev = all[index - 1];
      const apart = piece.left - (prev.left + prev.width) > charWidth * 0.3 || (CHORD.test(prev.text) && CHORD.test(piece.text));
      return text + ' '.repeat(Math.max(column - text.length, apart ? 1 : 0)) + piece.text;
    }, '')).map((text) => (isChordLine(text) ? text : text.replace(/(\S) {2,}(?=\S)/g, '$1 '))); // lyric lines keep their own word spacing
  };
  // Per section: the chord lines alone (Anthem's stage chords) and the chart (chord line over lyric line).
  const parse = (lines) => {
    const sections = [];
    let current = null;
    let pending = null;
    const flush = () => {
      if (current && pending !== null) current.lines.push({ chords: pending, lyrics: '' });
      pending = null;
    };
    for (const raw of lines) {
      const line = raw.replace(/\u00a0/g, ' ').replace(/\s+$/g, '');
      if (!line.trim()) continue;
      if (FOOTER.test(line.trim())) break;
      if (LABEL.test(line.trim())) {
        flush();
        current = { label: line.trim(), chords: [], lines: [] };
        sections.push(current);
        continue;
      }
      if (!current) continue;
      if (isChordLine(line)) {
        flush();
        current.chords.push(accidentals(line.trim()));
        pending = accidentals(line);
      } else {
        current.lines.push({ chords: pending || '', lyrics: line });
        pending = null;
      }
    }
    flush();
    return sections.map((section) => {
      // Drop the indentation the whole section shares, keeping chords aligned over the lyrics.
      const indents = section.lines.flatMap((entry) => [entry.chords, entry.lyrics]).filter((text) => text.trim()).map((text) => text.length - text.trimStart().length);
      const cut = indents.length ? Math.min(...indents) : 0;
      return {
        label: section.label,
        chords: section.chords.join('\n'),
        lines: section.lines.map((entry) => ({ chords: entry.chords.slice(cut).replace(/\s+$/, ''), lyrics: entry.lyrics.slice(cut).trim() })),
      };
    }).filter((section) => section.chords);
  };
  // Both readings; the drawn one wins when it found chords and kept them on fewer lines (SVG text
  // and positioned pieces come out of innerText one piece per line).
  const fromText = parse((container.innerText || '').split('\n'));
  const fromLayout = parse(drawnLines());
  const lineCount = (list) => list.reduce((sum, section) => sum + section.chords.split('\n').length, 0);
  const useLayout = fromLayout.length > 0 && (!fromText.length || lineCount(fromLayout) < lineCount(fromText));
  const parsed = useLayout ? fromLayout : fromText;
  const how = useLayout ? 'layout' : 'text';
  return {
    found: parsed.length > 0,
    sections: parsed.map((section) => ({ label: section.label, chords: section.chords })),
    chart: parsed.map((section) => ({ label: section.label, lines: section.lines })),
    how,
  };
}

/** The chord sheet's structure for the log: tag/class names and counts only, never its text. */
function chordSheetOutlineScript(S) {
  const container = __one(S.chordSheet);
  if (!container) return 'no chord sheet container';
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''}`;
  const walk = (el, depth) => {
    if (depth > 5) return '…';
    const groups = [];
    for (const kid of el.children) {
      const key = name(kid);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.count += 1; else groups.push({ key, el: kid, count: 1 });
    }
    return groups.slice(0, 8).map((group) => `${group.key}${group.count > 1 ? ' x' + group.count : ''}${group.el.children.length ? ' > [' + walk(group.el, depth + 1) + ']' : ''}`).join(', ') + (groups.length > 8 ? ', …' : '');
  };
  let textNodes = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if ((node.nodeValue || '').trim()) textNodes += 1;
  return `${name(container)} text-pieces=${textNodes} svg=${container.querySelectorAll('svg').length} canvas=${container.querySelectorAll('canvas').length} img=${container.querySelectorAll('img').length} iframe=${container.querySelectorAll('iframe').length}: [${walk(container, 0)}]`;
}

/** Lists the keys offered by the key control, and the current key. Opens and closes its menu. */
async function readKeysScript(S) {
  const control = __keyControl(S);
  if (!control) return { found: false, keys: [], current: '' };
  if (control.tagName === 'SELECT') {
    const options = [...control.options].filter((option) => __isKey(option.textContent));
    const keys = options.map((option) => __keyText(option.textContent));
    const byDefault = options.find(__isDefault);
    return { found: keys.length > 0, keys: [...new Set(keys)], current: __keyText(control.selectedOptions[0]?.textContent), defaultKey: byDefault ? __keyText(byDefault.textContent) : '', labels: [...control.options].map(__label) };
  }
  const currentText = __keyText(control.innerText || control.textContent || control.getAttribute('data-value'));
  const before = __snapshotItems();
  control.click();
  await __wait(400);
  let items = __all(S.keyOption).filter((el) => __isKey(el.textContent));
  if (!items.length) items = __newItems(before).filter((el) => __isKey(el.textContent));
  const keys = [...new Set(items.map((el) => __keyText(el.textContent)))];
  const marked = items.find((el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || /\b(active|selected|current)\b/.test(el.className || '') || /\b(active|selected|current)\b/.test(el.parentElement?.className || ''));
  const byDefault = items.find(__isDefault);
  const labels = items.map(__label);
  await __closeMenus();
  const current = __isKey(currentText) ? currentText : marked ? __keyText(marked.textContent) : '';
  return { found: keys.length > 0, keys, current, defaultKey: byDefault ? __keyText(byDefault.textContent) : '', labels };
}

/** Picks a key with the key control, the way a person would. */
async function selectKeyScript(S, key) {
  const control = __keyControl(S);
  if (!control) return { ok: false, reason: 'no-key-selector' };
  if (control.tagName === 'SELECT') {
    const wanted = matchKey(key, [...control.options].map((entry) => entry.textContent));
    const option = wanted ? [...control.options].find((entry) => __keyText(entry.textContent) === wanted) : null;
    if (!option) return { ok: false, reason: 'key-not-offered' };
    control.focus();
    control.value = option.value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }
  const before = __snapshotItems();
  control.click();
  await __wait(400);
  let items = __all(S.keyOption).filter((el) => __isKey(el.textContent));
  if (!items.length) items = __newItems(before).filter((el) => __isKey(el.textContent));
  const wanted = matchKey(key, items.map((el) => el.textContent));
  const item = wanted ? items.find((el) => __keyText(el.textContent) === wanted) : null;
  if (!item) {
    await __closeMenus();
    return { ok: false, reason: 'key-not-offered' };
  }
  __activator(item).click();
  return { ok: true, key: wanted };
}

/** The current key shown by the key control (no clicking). */
function currentKeyScript(S) {
  const control = __keyControl(S);
  if (!control) return '';
  if (control.tagName === 'SELECT') return __keyText(control.selectedOptions[0]?.textContent);
  const text = __keyText(control.innerText || control.textContent);
  return __isKey(text) ? text : '';
}

/**
 * Clicks the download control: directly when visible, otherwise through the Export menu (the item
 * from the list, or the newly shown item matching `pattern`), then a final "Download" when the menu
 * opens a dialog. Never clicks anything outside these.
 */
async function clickDownloadScript(S, buttonList, pattern) {
  let button = __one(S[buttonList]);
  if (!button) {
    const menu = __one(S.exportMenu);
    if (!menu) return { ok: false, reason: 'no-download-button' };
    const before = __snapshotItems();
    menu.click();
    await __wait(500);
    button = __one(S[buttonList]);
    if (!button && pattern) {
      const re = new RegExp(pattern, 'i');
      const candidates = __newItems(before).filter((el) => re.test(el.textContent || '') || re.test(el.getAttribute('title') || '') || re.test(el.getAttribute('aria-label') || ''));
      button = candidates[0] || null;
      // Prefer the clickable ancestor (a link/button) of a matching label.
      if (button && !/^(A|BUTTON)$/.test(button.tagName)) button = button.closest('a, button, [role="menuitem"], [role="option"], li') || button;
    }
    if (!button) {
      await __closeMenus();
      return { ok: false, reason: 'no-download-button' };
    }
  }
  button = __activator(button);
  if (button.disabled || button.getAttribute('aria-disabled') === 'true') return { ok: false, reason: 'download-disabled' };
  const before = __snapshotItems();
  button.click();
  await __wait(600);
  // Some export menus open a dialog with a final Download button.
  const confirm = __newItems(before).map((el) => el.closest('button, a') || el).find((el) => /^download$/i.test((el.textContent || '').trim()));
  if (confirm) confirm.click();
  return { ok: true, confirmed: !!confirm };
}

/** True when SongSelect shows a verification / limit / blocked page instead of content. */
function detectChallengeScript(S) {
  const hit = __one(S.challenge);
  return hit ? { blocked: true, what: (hit.textContent || hit.getAttribute('src') || 'challenge').trim().slice(0, 120) } : { blocked: false };
}

/** True when the page asks to sign in. */
function detectSignInScript(S) {
  return { signInShown: !!__one(S.signIn) };
}

/**
 * Whether a SongSelect page has finished drawing its content (it first shows an empty skeleton: the
 * same blocks with no text and no toolbar). kind: 'song' | 'lyrics' | 'sheet'.
 */
function readyScript(S, kind) {
  const text = (el) => ((el && (el.innerText || el.textContent)) || '').trim();
  if (kind === 'song') return !!text(__one(S.title));
  if (kind === 'lyrics') {
    return __all(S.lyricsSection).some((section) => text(__one(S.lyricsSectionLabel, section)) && __all(S.lyricsLine, section).some((line) => text(line)));
  }
  if (kind === 'sheet') {
    const control = __keyControl(S);
    const keyShown = !!control && (control.tagName === 'SELECT' || __isKey(control.innerText || control.textContent));
    const sheet = __one(S.chordSheet);
    const sheetDrawn = !sheet || sheet.childElementCount > 0 || !!text(sheet);
    const exportShown = __all(S.exportMenu).some((el) => __visible(el));
    return (keyShown || exportShown) && sheetDrawn;
  }
  return true;
}

/** Whether any of the listed selectors is on the page (for waiting until a page has rendered). */
function existsScript(S, names) {
  return names.some((name) => !!__one(S[name]));
}

/**
 * The page's structure for the SongSelect log: headings, controls (ids, classes, roles,
 * aria-labels, titles, short labels), open menus/dialogs and their items, and which adapter
 * targets matched. No body text (so no lyrics): only labels of 40 characters or less.
 */
function snapshotScript(S) {
  const label = (el) => {
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return text.length <= 40 ? text : `${text.slice(0, 20)}…(${text.length})`;
  };
  const describe = (el) => [
    el.tagName.toLowerCase(),
    el.id ? `#${el.id}` : '',
    typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 4).join('.')}` : '',
    el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : '',
    el.getAttribute('aria-label') ? `[aria-label="${el.getAttribute('aria-label')}"]` : '',
    el.getAttribute('aria-haspopup') ? '[aria-haspopup]' : '',
    el.getAttribute('aria-expanded') ? `[aria-expanded=${el.getAttribute('aria-expanded')}]` : '',
    el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : '',
    el.getAttribute('title') ? `[title="${el.getAttribute('title').slice(0, 40)}"]` : '',
  ].join('');
  const visible = (el) => el.getClientRects().length > 0 && !el.closest('#CybotCookiebotDialog');
  const controls = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"], select, input, [role="combobox"], [role="listbox"], [aria-haspopup]')]
    .filter((el) => visible(el) && !el.closest('nav, footer, .site-nav-section'))
    .slice(0, 100)
    .map((el) => `${describe(el)}${el.tagName === 'SELECT' ? ` options=${[...el.options].map((o) => o.textContent.trim()).slice(0, 24).join('|')}` : ''} "${label(el)}"`);
  const headings = [...document.querySelectorAll('h1, h2, h3, h4')].filter(visible).slice(0, 40).map((el) => `${describe(el)} "${label(el)}"`);
  const menus = [...document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"], .dropdown-menu, .popover, .modal, [class*="menu" i]')]
    .filter((el) => visible(el) && !el.closest('nav, footer, .site-nav-section'))
    .slice(0, 10)
    .map((el) => `${describe(el)} items=${[...el.querySelectorAll('a, button, li, [role="menuitem"], [role="option"]')].filter(visible).slice(0, 30).map((item) => `${describe(item)} "${label(item)}"`).join(' ; ')}`);
  const containers = [...document.querySelectorAll('main *')]
    .filter((el) => visible(el) && typeof el.className === 'string' && /(lyric|song|sheet|chord|viewer|stanza|verse|section)/i.test(el.className))
    .slice(0, 30)
    .map((el) => `${describe(el)} children=${el.childElementCount}`);
  const matched = Object.fromEntries(Object.keys(S).map((name) => [name, !!__one(S[name])]));
  return { url: location.pathname, title: document.title, headings, controls, menus, containers, matched };
}

/** Opens the given menu control, records the structure with the menu open, then closes it. */
async function snapshotMenuScript(S, which) {
  const control = which === 'key' ? __keyControl(S) : __one(S.exportMenu);
  if (!control || control.tagName === 'SELECT') return { opened: false };
  const before = __snapshotItems();
  control.click();
  await __wait(500);
  const label = (el) => {
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return text.length <= 40 ? text : `${text.slice(0, 20)}…(${text.length})`;
  };
  const items = __newItems(before).slice(0, 40).map((el) => {
    const parent = el.closest('a, button, li, [role="menuitem"], [role="option"]') || el;
    return `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} in ${parent.tagName.toLowerCase()}${parent.getAttribute('role') ? `[role=${parent.getAttribute('role')}]` : ''}${typeof parent.className === 'string' && parent.className.trim() ? '.' + parent.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} "${label(el)}"`;
  });
  await __closeMenus();
  return { opened: true, which, items };
}

module.exports = {
  SELECTORS,
  keyName,
  matchKey,
  sameKey,
  readMetadata: () => script(readMetadataScript, SELECTORS),
  readLyrics: () => script(readLyricsScript, SELECTORS),
  readChordSheet: () => script(readChordSheetScript, SELECTORS),
  chordSheetOutline: () => script(chordSheetOutlineScript, SELECTORS),
  readKeys: () => script(readKeysScript, SELECTORS),
  currentKey: () => script(currentKeyScript, SELECTORS),
  selectKey: (key) => script(selectKeyScript, SELECTORS, key),
  clickDownload: (which) => script(clickDownloadScript, SELECTORS, which, PATTERNS[which] ?? null),
  detectChallenge: () => script(detectChallengeScript, SELECTORS),
  detectSignIn: () => script(detectSignInScript, SELECTORS),
  exists: (names) => script(existsScript, SELECTORS, names),
  ready: (kind) => script(readyScript, SELECTORS, kind),
  snapshot: () => script(snapshotScript, SELECTORS),
  snapshotMenu: (which) => script(snapshotMenuScript, SELECTORS, which),
};
