'use strict';

/**
 * SongSelect page adapter: EVERY selector and every bit of page-reading/clicking logic for
 * songselect.ccli.com lives here, so a SongSelect layout change means editing only this file.
 *
 * Each entry is a list tried in order. Plain entries are CSS selectors; "text:…" entries match a
 * button/link/menu item by its visible text, and "aria:…" by its aria-label (both case-insensitive).
 *
 * The scripts below run inside the isolated SongSelect page (sandboxed, no preload) through
 * webContents.executeJavaScript. They only read the rendered page and click visible controls, as a
 * person would. They never call SongSelect's internal API routes and never read cookies, storage or
 * credentials.
 *
 * NOTE: the real SongSelect selectors could not be verified from here (no account). The first entry
 * of each list matches the local test fixture; the fallbacks are written against SongSelect's
 * visible labels ("Export", "Download PDF", "Key", "CCLI Song #") and may need adjusting.
 */
const SELECTORS = {
  // Song page metadata
  title: ['[data-testid="song-title"]', 'h1.song-title', 'main h1', 'h1'],
  ccliNumber: ['[data-testid="ccli-number"]', '.song-ccli-number', 'text-prefix:CCLI Song #', 'text-prefix:CCLI #'],
  artist: ['[data-testid="song-artist"]', '.song-artist', '.artist'],
  writers: ['[data-testid="song-writers"]', '.song-authors', '.authors', '.song-writers'],
  key: ['[data-testid="song-key"]', '.song-key', 'text-prefix:Original Key', 'text-prefix:Key -'],
  copyright: ['[data-testid="song-copyright"]', '.song-copyright', '.copyright', 'footer .copyright'],
  // Lyrics page
  lyricsContainer: ['[data-testid="song-lyrics"]', '.song-viewer', '.lyrics', '#lyrics'],
  lyricsSection: ['[data-testid="lyric-section"]', '.song-section', '.lyric-section'],
  lyricsSectionLabel: ['[data-testid="section-label"]', '.section-label', 'h3', 'h4'],
  lyricsLine: ['[data-testid="lyric-line"]', '.lyric-line', 'p'],
  // Key selector (chord / lead sheet pages)
  keySelector: ['[data-testid="key-select"]', 'select[aria-label*="key" i]', 'button[aria-label*="key" i]', 'text:Key'],
  keyOption: ['[data-testid="key-option"]', '[role="option"]', '[role="menuitem"]', 'li'],
  currentKey: ['[data-testid="current-key"]', '[aria-label*="key" i] [aria-selected="true"]'],
  // Export / download controls
  exportMenu: ['[data-testid="export-menu"]', 'aria:Export', 'text:Export'],
  lyricsDownloadButton: ['#lyricsDownloadButton', '[data-testid="lyrics-download"]', 'aria:Download', 'text:Download'],
  chordSheetDownloadButton: ['#chordSheetDownloadButton', '[data-testid="chords-download-pdf"]', 'aria:Download PDF', 'text:Download PDF'],
  leadSheetDownloadButton: ['#leadSheetDownloadButton', '[data-testid="lead-download-pdf"]', 'aria:Download PDF', 'text:Download PDF'],
  // Pages SongSelect shows instead of the content (verification, limits, sign-in)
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
  signIn: ['[data-testid="sign-in"]', 'a[href*="signin" i]', 'a[href*="sign-in" i]', 'text:Sign In', 'text:Log In'],
};

/** Shared helpers, inlined into every page script. */
const HELPERS = String.raw`
const __visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const __clickable = () => [...document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="option"], li, summary, label')];
const __texty = () => [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 || el.childElementCount < 3);
function __all(list, root) {
  root = root || document;
  const out = [];
  for (const entry of list) {
    let found = [];
    if (entry.startsWith('text:')) {
      const want = entry.slice(5).trim().toLowerCase();
      found = __clickable().filter((el) => (el.textContent || '').trim().toLowerCase() === want);
    } else if (entry.startsWith('aria:')) {
      const want = entry.slice(5).trim().toLowerCase();
      found = [...root.querySelectorAll('[aria-label]')].filter((el) => el.getAttribute('aria-label').trim().toLowerCase() === want);
    } else if (entry.startsWith('text-prefix:')) {
      const want = entry.slice(12).trim().toLowerCase();
      found = __texty().filter((el) => (el.textContent || '').trim().toLowerCase().startsWith(want));
    } else if (entry.startsWith('text-contains:')) {
      const want = entry.slice(14).trim().toLowerCase();
      found = __texty().filter((el) => (el.textContent || '').toLowerCase().includes(want));
    } else {
      try { found = [...root.querySelectorAll(entry)]; } catch (e) { found = []; }
    }
    found = found.filter(__visible);
    if (found.length) return found;
  }
  return out;
}
const __one = (list, root) => __all(list, root)[0] || null;
const __text = (list) => { const el = __one(list); return el ? (el.innerText || el.textContent || '').trim() : ''; };
`;

/** Builds an executeJavaScript source: helpers + the function, called with JSON args. */
function script(fn, ...args) {
  return `(() => { ${HELPERS}\nreturn (${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(', ')}); })()`;
}

// --- page scripts (run in the SongSelect page) -----------------------------------------------------

/** Reads the visible song metadata. */
function readMetadataScript(S) {
  const strip = (value, prefixes) => {
    let text = (value || '').replace(/\s+/g, ' ').trim();
    for (const prefix of prefixes) if (text.toLowerCase().startsWith(prefix.toLowerCase())) text = text.slice(prefix.length).trim();
    return text.replace(/^[:#\-\s]+/, '').trim();
  };
  return {
    title: __text(S.title),
    ccliNumber: strip(__text(S.ccliNumber), ['CCLI Song #', 'CCLI #', 'CCLI']).replace(/\D/g, ''),
    artist: strip(__text(S.artist), ['Artist', 'By']),
    writers: strip(__text(S.writers), ['Writers', 'Authors', 'Written by']),
    key: strip(__text(S.key), ['Original Key', 'Key -', 'Key']),
    copyright: (__text(S.copyright) || '').replace(/\s+\n/g, '\n').trim(),
  };
}

/** Reads the rendered lyrics into sections (label + lines), keeping order and line breaks. */
function readLyricsScript(S) {
  const container = __one(S.lyricsContainer);
  if (!container) return { found: false, sections: [] };
  const sections = __all(S.lyricsSection, container).map((section) => {
    const labelEl = __one(S.lyricsSectionLabel, section);
    const label = labelEl ? (labelEl.textContent || '').trim() : '';
    const lines = __all(S.lyricsLine, section)
      .filter((line) => line !== labelEl)
      .map((line) => (line.innerText || line.textContent || '').replace(/ /g, ' ').replace(/\s+$/g, ''));
    return { label, text: lines.join('\n').trim() };
  });
  return { found: true, sections: sections.filter((section) => section.text || section.label) };
}

/** Lists the keys offered by the visible key selector, the current key, and whether one exists. */
function readKeysScript(S) {
  const selector = __one(S.keySelector);
  if (!selector) return { found: false, keys: [], current: '' };
  if (selector.tagName === 'SELECT') {
    const keys = [...selector.options].map((option) => (option.textContent || '').trim()).filter(Boolean);
    return { found: true, keys, current: (selector.selectedOptions[0]?.textContent || '').trim() };
  }
  // Button + list: open it, read the options, close it again.
  const wasOpen = selector.getAttribute('aria-expanded') === 'true';
  if (!wasOpen) selector.click();
  const keys = __all(S.keyOption).map((el) => (el.textContent || '').trim()).filter((text) => text && text.length <= 6);
  const currentEl = __one(S.currentKey);
  const current = (currentEl?.textContent || selector.getAttribute('data-value') || selector.textContent || '').replace(/^key[:\s]*/i, '').trim();
  if (!wasOpen) {
    if (selector.getAttribute('aria-expanded') === 'true') selector.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  return { found: true, keys: [...new Set(keys)], current };
}

/** Picks a key in the visible key selector, the way a person would. */
function selectKeyScript(S, key) {
  const selector = __one(S.keySelector);
  if (!selector) return { ok: false, reason: 'no-key-selector' };
  if (selector.tagName === 'SELECT') {
    const option = [...selector.options].find((entry) => (entry.textContent || '').trim() === key);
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

/** Clicks Export (when there is a menu) and then the given download control. */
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
};
