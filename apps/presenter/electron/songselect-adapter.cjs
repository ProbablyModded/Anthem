'use strict';

/**
 * SongSelect page adapter: EVERY selector and every bit of page-reading/clicking logic for
 * songselect.ccli.com lives here, so a SongSelect layout change means editing only this file.
 *
 * Each entry is a list tried in order. Plain entries are CSS selectors; "text:…" matches a
 * button/link/menu item by its visible text, "aria:…" by its aria-label, "text-prefix:…" /
 * "text-contains:…" any short element by its text, and "heading-section:…" the content of the
 * section whose <h2>/<h3> heading has that text (SongSelect's song page uses those sections).
 *
 * The scripts below run inside the isolated SongSelect page (sandboxed, no preload) through
 * webContents.executeJavaScript. They only read the rendered page and click visible controls, as a
 * person would. They never call SongSelect's internal API routes and never read cookies, storage or
 * credentials.
 *
 * What is verified against the real site (2026-11-29, signed out): the song page URL layout and its
 * tabs (General / Lyrics / Chords / Lead / Vocal), the title <h1>, the "Authors" section with
 * a.authors links, and the "Copyrights" / "Administrators" sections (filled in after loading, and
 * only when signed in). The signed-in lyrics, chord and lead pages could not be seen from here: their
 * reading uses heuristics (section labels such as "Verse 1", key-like options, "Download" buttons)
 * with structured selectors first. snapshot() records the page structure (no lyric text) in the
 * SongSelect log when a step fails, so the selectors can be adjusted.
 */
const SELECTORS = {
  // Song page metadata
  title: ['[data-testid="song-title"]', 'h1 .song-title', 'h1'],
  ccliNumber: ['[data-testid="ccli-number"]', 'text-prefix:CCLI Song #', 'text-prefix:CCLI Song Number', 'text-prefix:CCLI #'],
  artist: ['[data-testid="song-artist"]', '.song-artist', 'heading-section:Artists', 'heading-section:Artist'],
  writers: ['[data-testid="song-writers"]', 'heading-section:Authors', 'heading-section:Writers', '.authors'],
  // The song page has no reliable key field ("Key: …" texts there belong to related videos); the key comes from the chord sheet's key selector.
  key: ['[data-testid="song-key"]', '.song-key', 'text-prefix:Original Key'],
  copyright: ['[data-testid="song-copyright"]', 'heading-section:Copyrights', 'heading-section:Copyright', '.copyright'],
  administrators: ['heading-section:Administrators'],
  // Lyrics page (structured first; readLyrics falls back to section-label heuristics)
  lyricsContainer: ['[data-testid="song-lyrics"]', '.song-viewer', '.lyrics', '[class*="lyrics" i]', '#lyrics'],
  lyricsSection: ['[data-testid="lyric-section"]', '.song-section', '.lyric-section'],
  lyricsSectionLabel: ['[data-testid="section-label"]', '.section-label', 'h3', 'h4'],
  lyricsLine: ['[data-testid="lyric-line"]', '.lyric-line', 'p'],
  // Key selector (chord / lead sheet pages)
  keySelector: ['[data-testid="key-select"]', 'select[aria-label*="key" i]', 'button[aria-label*="key" i]', '[role="combobox"][aria-label*="key" i]', 'select[name*="key" i]', '[id*="key" i] select'],
  keyOption: ['[data-testid="key-option"]', '[role="option"]', '[role="menuitem"]', '[role="menuitemradio"]', 'li'],
  currentKey: ['[data-testid="current-key"]', '[aria-selected="true"]'],
  // Export / download controls
  exportMenu: ['[data-testid="export-menu"]', 'aria:Export', 'text:Export', 'aria:Download', 'text:Download'],
  lyricsDownloadButton: ['#lyricsDownloadButton', '[data-testid="lyrics-download"]', 'aria:Download', 'text:Download', 'text:Download Lyrics'],
  chordSheetDownloadButton: ['#chordSheetDownloadButton', '[data-testid="chords-download-pdf"]', 'aria:Download PDF', 'text:Download PDF', 'text:PDF', 'text-prefix:Download PDF'],
  leadSheetDownloadButton: ['#leadSheetDownloadButton', '[data-testid="lead-download-pdf"]', 'aria:Download PDF', 'text:Download PDF', 'text:PDF', 'text-prefix:Download PDF'],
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

/** Shared helpers, inlined into every page script. */
const HELPERS = String.raw`
const __visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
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
      found = [...root.querySelectorAll('h2, h3')]
        .filter((h) => __norm(h.textContent) === want)
        .map((h) => {
          // The section's content: everything after the heading inside its section/parent.
          const box = document.createElement('div');
          let node = h.nextElementSibling;
          const parts = [];
          while (node) { parts.push(node); node = node.nextElementSibling; }
          box.__parts = parts;
          return parts[0] || null;
        })
        .filter(Boolean);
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
const __isKey = (text) => /^[A-G](#|b|♯|♭)?(m)?$/.test((text || '').trim());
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
  const copyrightEl = __one(S.copyright);
  const adminEl = __one(S.administrators);
  const lines = (el) => (el ? (el.innerText || '').split('\n').map((line) => line.trim()).filter(Boolean) : []);
  const copyrightLines = lines(copyrightEl);
  const adminLines = lines(adminEl);
  const loading = !!document.querySelector('section .placeholder');
  return {
    title: __text(S.title).split('\n')[0].trim(),
    ccliNumber: strip(__text(S.ccliNumber), ['CCLI Song Number', 'CCLI Song #', 'CCLI #', 'CCLI']).replace(/\D/g, ''),
    artist: strip(__text(S.artist), ['Artist', 'By']),
    writers: writerLinks.length ? writerLinks.join(', ') : strip(__text(S.writers), ['Writers', 'Authors', 'Written by']),
    key: strip(__text(S.key), ['Original Key', 'Key -', 'Key:', 'Key']).split(/[\s|]/)[0] || '',
    copyright: [...copyrightLines, ...(adminLines.length ? [`Admin. by ${adminLines.join(', ')}`] : [])].join('\n'),
    loading,
  };
}

/** Reads the rendered lyrics into sections (label + lines), keeping order and line breaks. */
function readLyricsScript(S) {
  const container = __one(S.lyricsContainer);
  if (container) {
    const structured = __all(S.lyricsSection, container).map((section) => {
      const labelEl = __one(S.lyricsSectionLabel, section);
      const label = labelEl ? (labelEl.textContent || '').trim() : '';
      const lines = __all(S.lyricsLine, section)
        .filter((line) => line !== labelEl)
        .map((line) => (line.innerText || line.textContent || '').replace(/ /g, ' ').replace(/\s+$/g, ''));
      return { label, text: lines.join('\n').trim() };
    }).filter((section) => section.text || section.label);
    if (structured.length) return { found: true, sections: structured, how: 'structured' };
  }
  // Heuristic: section labels ("Verse 1", "Chorus", …) on their own line, lyrics after them, until
  // the copyright / CCLI footer.
  const LABEL = /^(verse|chorus|pre-?chorus|bridge|tag|intro|outro|ending|interlude|instrumental|refrain|coda|vamp|turnaround|misc(ellaneous)?|channel|breakdown|hook|post-?chorus)( \d+[a-z]?)?$/i;
  const STOP = /^(ccli|©|copyright|for use solely|ccli song|ccli license|terms of use|note:)/i;
  const root = container || document.querySelector('main') || document.body;
  const lines = (root.innerText || '').split('\n').map((line) => line.replace(/ /g, ' ').replace(/\s+$/g, ''));
  const sections = [];
  let current = null;
  for (const raw of lines) {
    const line = raw.trim();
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
  const parsed = sections
    .map((section) => ({ label: section.label, text: section.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() }))
    .filter((section) => section.text);
  return { found: parsed.length > 0, sections: parsed, how: 'labels' };
}

/** Lists the keys offered by the visible key selector, the current key, and whether one exists. */
function readKeysScript(S) {
  const asKey = (text) => (text || '').replace(/\s+/g, ' ').trim().replace(/^key[:\s]*/i, '');
  let selector = __one(S.keySelector);
  // Heuristic: a <select> whose options all look like keys.
  if (!selector || (selector.tagName !== 'SELECT' && !selector.getAttribute('aria-haspopup') && !selector.getAttribute('aria-expanded'))) {
    const select = [...document.querySelectorAll('select')].find((el) => __visible(el) && [...el.options].length >= 6 && [...el.options].filter((o) => __isKey(o.textContent)).length >= 6);
    if (select) selector = select;
  }
  if (!selector) return { found: false, keys: [], current: '' };
  if (selector.tagName === 'SELECT') {
    const keys = [...selector.options].map((option) => asKey(option.textContent)).filter((text) => __isKey(text));
    return { found: true, keys, current: asKey(selector.selectedOptions[0]?.textContent) };
  }
  // Button + list: open it, read the key-like options, close it again.
  const wasOpen = selector.getAttribute('aria-expanded') === 'true';
  if (!wasOpen) selector.click();
  const keys = __all(S.keyOption).map((el) => asKey(el.textContent)).filter((text) => __isKey(text));
  const currentEl = __one(S.currentKey);
  const current = asKey(currentEl && __isKey(asKey(currentEl.textContent)) ? currentEl.textContent : selector.getAttribute('data-value') || selector.textContent);
  if (!wasOpen) {
    if (selector.getAttribute('aria-expanded') === 'true') selector.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  return { found: keys.length > 0, keys: [...new Set(keys)], current: __isKey(current) ? current : '' };
}

/** Picks a key in the visible key selector, the way a person would. */
function selectKeyScript(S, key) {
  let selector = __one(S.keySelector);
  if (!selector || (selector.tagName !== 'SELECT' && !selector.getAttribute('aria-haspopup') && !selector.getAttribute('aria-expanded'))) {
    const select = [...document.querySelectorAll('select')].find((el) => __visible(el) && [...el.options].filter((o) => __isKey(o.textContent)).length >= 6);
    if (select) selector = select;
  }
  if (!selector) return { ok: false, reason: 'no-key-selector' };
  if (selector.tagName === 'SELECT') {
    const option = [...selector.options].find((entry) => (entry.textContent || '').trim().replace(/^key[:\s]*/i, '') === key);
    if (!option) return { ok: false, reason: 'key-not-offered' };
    selector.focus();
    selector.value = option.value;
    selector.dispatchEvent(new Event('input', { bubbles: true }));
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }
  if (selector.getAttribute('aria-expanded') !== 'true') selector.click();
  const option = __all(S.keyOption).find((el) => (el.textContent || '').trim() === key);
  if (!option) return { ok: false, reason: 'key-not-offered' };
  option.click();
  return { ok: true };
}

/** Clicks Export/Download (when there is a menu) and then the given download control. */
function clickDownloadScript(S, buttonList) {
  let button = __one(S[buttonList]);
  if (!button) {
    const menu = __one(S.exportMenu);
    if (menu) {
      menu.click();
      button = __one(S[buttonList]);
    }
  }
  if (!button) return { ok: false, reason: 'no-download-button' };
  if (button.disabled || button.getAttribute('aria-disabled') === 'true') return { ok: false, reason: 'download-disabled' };
  button.click();
  return { ok: true };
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

/** Whether any of the listed selectors is on the page (for waiting until a page has rendered). */
function existsScript(S, names) {
  return names.some((name) => !!__one(S[name]));
}

/**
 * The page's structure for the SongSelect log: headings, buttons/links/inputs/selects with their
 * ids, classes, roles, aria-labels and short labels, and which adapter targets matched. No body
 * text (so no lyrics): only labels of 40 characters or less on controls and headings.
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
    el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : '',
    el.getAttribute('title') ? `[title="${el.getAttribute('title').slice(0, 40)}"]` : '',
  ].join('');
  const visible = (el) => el.getClientRects().length > 0 && !el.closest('#CybotCookiebotDialog');
  const controls = [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"], select, input, [role="combobox"], [role="listbox"], [aria-haspopup]')]
    .filter(visible)
    .slice(0, 120)
    .map((el) => `${describe(el)}${el.tagName === 'SELECT' ? ` options=${[...el.options].map((o) => o.textContent.trim()).slice(0, 24).join('|')}` : ''} "${label(el)}"`);
  const headings = [...document.querySelectorAll('h1, h2, h3, h4')].filter(visible).slice(0, 40).map((el) => `${describe(el)} "${label(el)}"`);
  // Containers that look like lyrics or sheets (class names only, child counts).
  const containers = [...document.querySelectorAll('main *')]
    .filter((el) => visible(el) && typeof el.className === 'string' && /(lyric|song|sheet|chord|viewer|stanza|verse|section)/i.test(el.className))
    .slice(0, 40)
    .map((el) => `${describe(el)} children=${el.childElementCount}`);
  const matched = Object.fromEntries(Object.keys(S).map((name) => [name, !!__one(S[name])]));
  return { url: location.pathname, title: document.title, headings, controls, containers, matched };
}

module.exports = {
  SELECTORS,
  readMetadata: () => script(readMetadataScript, SELECTORS),
  readLyrics: () => script(readLyricsScript, SELECTORS),
  readKeys: () => script(readKeysScript, SELECTORS),
  selectKey: (key) => script(selectKeyScript, SELECTORS, key),
  clickDownload: (which) => script(clickDownloadScript, SELECTORS, which),
  detectChallenge: () => script(detectChallengeScript, SELECTORS),
  detectSignIn: () => script(detectSignInScript, SELECTORS),
  exists: (names) => script(existsScript, SELECTORS, names),
  snapshot: () => script(snapshotScript, SELECTORS),
};
