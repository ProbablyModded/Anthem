import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { hashPassword } from './password.js';
import { seedPublicDomainHymns } from './hymns.js';

export const db = new DatabaseSync(config.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
`);

function migrate(): void {
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version ?? 0);

  if (version < 1) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS songs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      ccli TEXT NOT NULL DEFAULT '',
      song_key TEXT NOT NULL DEFAULT '',
      tempo TEXT NOT NULL DEFAULT '',
      sections TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_songs_title ON songs(title COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'other')),
      size INTEGER NOT NULL DEFAULT 0,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('processing', 'ready', 'error')),
      error TEXT,
      thumb_filename TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      service_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft', 'in_review', 'ready', 'archived')),
      notes TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      published_version INTEGER,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_services_date ON services(service_date);

    CREATE TABLE IF NOT EXISTS service_items (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('song', 'scripture', 'media', 'slides', 'note')),
      title TEXT NOT NULL,
      source_id TEXT,
      slides TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_service ON service_items(service_id, position);

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      item_id TEXT REFERENCES service_items(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comments_service ON comments(service_id);

    CREATE TABLE IF NOT EXISTS snapshots (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_snapshots_service ON snapshots(service_id, version);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    PRAGMA user_version = 1;
  `);
  }

  if (version < 2) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS bible_translations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        abbreviation TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'English',
        copyright TEXT NOT NULL DEFAULT '',
        source_filename TEXT NOT NULL DEFAULT '',
        verse_count INTEGER NOT NULL DEFAULT 0,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bible_translations_abbr ON bible_translations(abbreviation);

      CREATE TABLE IF NOT EXISTS bible_verses (
        translation_id TEXT NOT NULL REFERENCES bible_translations(id) ON DELETE CASCADE,
        book_id TEXT NOT NULL,
        book_name TEXT NOT NULL,
        testament TEXT NOT NULL,
        book_order INTEGER NOT NULL,
        chapter INTEGER NOT NULL,
        verse INTEGER NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (translation_id, book_id, chapter, verse)
      );
      CREATE INDEX IF NOT EXISTS idx_bible_verses_ref ON bible_verses(translation_id, book_order, chapter, verse);
      CREATE INDEX IF NOT EXISTS idx_bible_verses_text ON bible_verses(translation_id, text);

      PRAGMA user_version = 2;
    `);
  }

  if (version < 3) {
    db.exec(`
      ALTER TABLE services ADD COLUMN service_time TEXT NOT NULL DEFAULT '';
      ALTER TABLE service_items ADD COLUMN section TEXT NOT NULL DEFAULT 'service';
      PRAGMA user_version = 3;
    `);
  }

  if (version < 4) {
    db.exec(`
      ALTER TABLE songs ADD COLUMN arrangement TEXT NOT NULL DEFAULT '[]';
      PRAGMA user_version = 4;
    `);
  }

  if (version < 5) {
    db.exec(`
      ALTER TABLE service_items ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
      PRAGMA user_version = 5;
    `);
  }

  if (version < 6) {
    db.exec(`
      ALTER TABLE songs ADD COLUMN copyright TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS song_usage (
        id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL,
        service_date TEXT NOT NULL,
        service_title TEXT NOT NULL DEFAULT '',
        song_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        ccli TEXT NOT NULL DEFAULT '',
        used_at TEXT NOT NULL,
        UNIQUE (service_id, song_id)
      );
      CREATE INDEX IF NOT EXISTS idx_song_usage_date ON song_usage(service_date);
      PRAGMA user_version = 6;
    `);
  }

  if (version < 7) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS share_links (
        token TEXT PRIMARY KEY,
        service_id TEXT NOT NULL UNIQUE REFERENCES services(id) ON DELETE CASCADE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      PRAGMA user_version = 7;
    `);
  }

  if (version < 8) {
    db.exec(`
      ALTER TABLE services ADD COLUMN checklist TEXT NOT NULL DEFAULT '{}';
      PRAGMA user_version = 8;
    `);
  }

  if (version < 9) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS service_templates (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        items TEXT NOT NULL DEFAULT '[]',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      PRAGMA user_version = 9;
    `);
  }

  if (version < 10) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS service_approvals (
        id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE (service_id, user_id)
      );
      PRAGMA user_version = 10;
    `);
  }

  if (version < 11) {
    db.exec(`
      ALTER TABLE media ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
      PRAGMA user_version = 11;
    `);
  }

  if (version < 12) {
    db.exec(`
      ALTER TABLE media ADD COLUMN folder TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 12;
    `);
  }

  if (version < 13) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        user_name TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        status INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
      PRAGMA user_version = 13;
    `);
  }

  if (version < 14) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS fonts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      ALTER TABLE users ADD COLUMN totp_secret TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE media ADD COLUMN trim_start REAL NOT NULL DEFAULT 0;
      ALTER TABLE media ADD COLUMN trim_end REAL NOT NULL DEFAULT 0;
      ALTER TABLE media ADD COLUMN has_alpha INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'info',
        body TEXT NOT NULL,
        link TEXT NOT NULL DEFAULT '',
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at DESC);

      CREATE TABLE IF NOT EXISTS api_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL DEFAULT 'viewer',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL,
        secret TEXT NOT NULL DEFAULT '',
        events TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      PRAGMA user_version = 14;
    `);
  }

  if (version < 15) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS audience_sessions (
        id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audience_sessions_service ON audience_sessions(service_id);

      CREATE TABLE IF NOT EXISTS audience_polls (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES audience_sessions(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        options TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        closed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_audience_polls_session ON audience_polls(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS audience_votes (
        id TEXT PRIMARY KEY,
        poll_id TEXT NOT NULL REFERENCES audience_polls(id) ON DELETE CASCADE,
        option_index INTEGER NOT NULL,
        voter_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (poll_id, voter_key)
      );

      CREATE TABLE IF NOT EXISTS sermon_recordings (
        id TEXT PRIMARY KEY,
        media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        service_date TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sermon_recordings_date ON sermon_recordings(service_date DESC);

      PRAGMA user_version = 15;
    `);
  }

  if (version < 16) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS signage_screens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        pair_code TEXT NOT NULL UNIQUE,
        slides TEXT NOT NULL DEFAULT '[]',
        interval_seconds INTEGER NOT NULL DEFAULT 10,
        show_clock INTEGER NOT NULL DEFAULT 1,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      PRAGMA user_version = 16;
    `);
  }

  if (version < 17) {
    db.exec(`
      ALTER TABLE services ADD COLUMN spotify_playlist_id TEXT NOT NULL DEFAULT '';
      ALTER TABLE services ADD COLUMN spotify_playlist_name TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 17;
    `);
  }

  if (version < 18) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS audience_submissions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES audience_sessions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        contact TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        handled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audience_submissions_session ON audience_submissions(session_id, created_at DESC);
      PRAGMA user_version = 18;
    `);
  }

  if (version < 19) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS signage_layouts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signage_playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        items TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signage_signs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        layout_id TEXT REFERENCES signage_layouts(id) ON DELETE SET NULL,
        playlist_assignments TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signage_widget_cache (
        key TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        refreshed_at TEXT NOT NULL
      );
      ALTER TABLE signage_screens ADD COLUMN sign_id TEXT REFERENCES signage_signs(id) ON DELETE SET NULL;
      ALTER TABLE signage_screens ADD COLUMN last_seen_at TEXT;
      PRAGMA user_version = 19;
    `);
  }

  if (version < 20) {
    db.exec(`
      ALTER TABLE songs ADD COLUMN arrangements TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE songs ADD COLUMN active_arrangement TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 20;
    `);
  }

  if (version < 21) {
    // Per-service settings as JSON (service sections: enabled, countdown, loops, Spotify).
    db.exec(`
      ALTER TABLE services ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
      PRAGMA user_version = 21;
    `);
  }

  if (version < 22) {
    // Where a song was imported from (CCLI SongSelect): page URLs, offered keys, stored files (JSON).
    db.exec(`
      ALTER TABLE songs ADD COLUMN source TEXT NOT NULL DEFAULT '{}';
      PRAGMA user_version = 22;
    `);
  }

  if (version < 23) {
    // Bible translations looked up live from API.Bible (its Bible id; '' for imported files).
    db.exec(`
      ALTER TABLE bible_translations ADD COLUMN remote_id TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 23;
    `);
  }

  if (version < 24) {
    // Planning Center: the person an Anthem account is linked to (Sign in with Planning Center).
    db.exec(`
      ALTER TABLE users ADD COLUMN pco_person_id TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 24;
    `);
  }

  if (version < 25) {
    // CCLI reporting: CCLI's details on each song, the songs the presenter actually showed in a
    // service, and one report per service (see packages/shared/src/ccli.ts and src/ccli.ts).
    db.exec(`
      ALTER TABLE songs ADD COLUMN ccli_meta TEXT NOT NULL DEFAULT '{}';
      CREATE TABLE IF NOT EXISTS song_shown (
        service_id TEXT NOT NULL,
        song_id TEXT NOT NULL,
        service_date TEXT NOT NULL DEFAULT '',
        service_title TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL DEFAULT '',
        ccli TEXT NOT NULL DEFAULT '',
        copyright TEXT NOT NULL DEFAULT '',
        public_domain INTEGER NOT NULL DEFAULT 0,
        first_shown_at TEXT NOT NULL,
        last_shown_at TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'presenter',
        PRIMARY KEY (service_id, song_id)
      );
      CREATE INDEX IF NOT EXISTS idx_song_shown_date ON song_shown(service_date);
      CREATE TABLE IF NOT EXISTS ccli_reports (
        id TEXT PRIMARY KEY,
        service_id TEXT NOT NULL UNIQUE,
        service_date TEXT NOT NULL,
        service_title TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('waiting', 'ready', 'submitted', 'failed', 'skipped')),
        due_date TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '{}',
        edits TEXT NOT NULL DEFAULT '{}',
        adapter TEXT NOT NULL DEFAULT '',
        reference TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        submitted_at TEXT,
        submitted_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ccli_reports_date ON ccli_reports(service_date);
      PRAGMA user_version = 25;
    `);
  }
}

migrate();

/**
 * Lets users have the `musician` role (worship-team tablets). The users table's CHECK constraint
 * predates the role, and SQLite can't alter a CHECK, so the table is rebuilt once with every column
 * kept. Keyed on the stored table SQL rather than user_version, so it runs once on any install.
 */
function allowMusicianRole(): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { sql?: string } | undefined;
  const sql = row?.sql ?? '';
  if (!sql || sql.includes("'musician'")) return;
  const rebuilt = sql
    .replace(/CHECK\s*\(\s*role\s+IN\s*\(([^)]*)\)\s*\)/i, (_match, list: string) => `CHECK (role IN (${list.trim()}, 'musician'))`)
    .replace(/^CREATE TABLE\s+("?users"?|IF NOT EXISTS\s+"?users"?)/i, 'CREATE TABLE users_rebuild');
  if (!rebuilt.includes("'musician'") || !rebuilt.startsWith('CREATE TABLE users_rebuild')) return;
  // Foreign keys must be off (outside the transaction) so dropping the old table cascades nothing.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(rebuilt);
      db.exec('INSERT INTO users_rebuild SELECT * FROM users');
      db.exec('DROP TABLE users');
      db.exec('ALTER TABLE users_rebuild RENAME TO users');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

allowMusicianRole();

function getSetting(key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

function ensureDefaults(): void {
  if (!db.prepare('SELECT value FROM settings WHERE key = ?').get('churchName')) {
    setSetting('churchName', config.churchName);
  }

  const userCount = Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count);
  // A fresh install gets its first administrator from the /setup page, unless ANTHEM_ADMIN_PASSWORD
  // is set (scripted installs), in which case it is created here.
  if (userCount === 0 && config.adminPassword) {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(randomUUID(), config.adminEmail, 'Administrator', hashPassword(config.adminPassword), 'admin', now);
    console.log(`[anthem] Created first administrator: ${config.adminEmail}`);
    if (config.adminPassword === 'changeme-please' || config.adminPassword === 'change-this-password') {
      console.warn('[anthem] The example password is in use. Change it immediately in Settings → Account.');
    }
  }
}

ensureDefaults();

{
  const added = seedPublicDomainHymns(db, { get: getSetting, set: setSetting });
  if (added > 0) console.log(`[anthem] Added ${added} public domain hymns to the song library.`);
}

export const settings = { get: getSetting, set: setSetting };

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
