'use strict';
const fs = require('fs');
const Database = require('better-sqlite3');
const cfg = require('./config');

for (const d of [cfg.DATA_DIR, cfg.UPLOAD_DIR, cfg.MEDIA_DIR, cfg.BACKUP_DIR]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

const db = new Database(cfg.DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('secure_delete = ON');
try { fs.chmodSync(cfg.DB_PATH, 0o600); } catch (e) { /* windows */ }

const DEFAULT_SCORING = {
  victoria_agresion: 10,          // ataque/agresión ganada a alianza enemiga
  victoria_ataque_prisma: 12,     // ataque a prisma enemigo ganado
  victoria_ataque_recaudador: 5,  // ataque a recaudador enemigo ganado
  multiplicador_focus: 2,         // si la alianza atacada es el focus principal
  por_eliminado_en_derrota: 2,    // cada enemigo eliminado cuando se pierde
  derrota_aplica_focus: true,     // el multiplicador focus también aplica a eliminados en derrota
  defensa_prisma: 30,             // máximo
  defensa_recaudador: 1,          // mínimo
  eliminados_en_victoria: 0,      // puntos extra por enemigo eliminado al ganar (0 = desactivado)
};

const DEFAULT_DRAFT_PRESET = [
  // Mapas (Koliseo)
  'A:ban:map', 'B:ban:map', 'A:ban:map', 'B:ban:map', 'B:pick:map',
  // Clases (orden oficial de 16 acciones)
  'A:ban:class', 'B:ban:class', 'A:ban:class', 'B:ban:class', 'A:pick:class', 'B:pick:class',
  'B:ban:class', 'A:ban:class', 'B:ban:class', 'A:ban:class', 'B:pick:class', 'A:pick:class',
  'A:ban:class', 'B:ban:class', 'A:pick:class', 'B:pick:class',
].join(',');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS guilds (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT NOT NULL DEFAULT '#d4a017',
  motto TEXT, captain_id INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  guild_id INTEGER REFERENCES guilds(id),
  guild_rank TEXT NOT NULL,
  team_id INTEGER REFERENCES teams(id),
  requested_team_id INTEGER REFERENCES teams(id),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','captain','admin','superadmin')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','banned')),
  totp_secret TEXT, totp_enabled INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  pw_changed_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_login INTEGER
);
CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, norm TEXT NOT NULL UNIQUE, class_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  ip TEXT, ua TEXT, totp_ok INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS alliances (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, tag TEXT, notes TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, icon TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS maps (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, image TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('pvp_puntos','torneo','otro')),
  description TEXT NOT NULL DEFAULT '', rules TEXT NOT NULL DEFAULT '', prizes TEXT NOT NULL DEFAULT '',
  start_at INTEGER NOT NULL, end_at INTEGER NOT NULL,
  scoring TEXT NOT NULL, restrictions TEXT NOT NULL DEFAULT '{}',
  focus_alliance_id INTEGER REFERENCES alliances(id),
  auto_approve INTEGER NOT NULL DEFAULT 1,
  published INTEGER NOT NULL DEFAULT 1,
  banner TEXT,
  created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_teams (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id),
  seed INTEGER, PRIMARY KEY (event_id, team_id)
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  team_id INTEGER REFERENCES teams(id),
  alliance_id INTEGER REFERENCES alliances(id),
  status TEXT NOT NULL CHECK (status IN ('approved','pending_review','rejected')),
  result TEXT, fight_type TEXT, enemies_killed INTEGER NOT NULL DEFAULT 0,
  is_focus INTEGER NOT NULL DEFAULT 0,
  points REAL NOT NULL DEFAULT 0, points_override REAL,
  fingerprint TEXT, duration TEXT, turns INTEGER,
  fight TEXT NOT NULL, flags TEXT NOT NULL DEFAULT '[]', errors TEXT NOT NULL DEFAULT '[]',
  comment TEXT, review_note TEXT, reviewed_by INTEGER, reviewed_at INTEGER,
  created_at INTEGER NOT NULL, ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sub_event ON submissions(event_id, status);
CREATE INDEX IF NOT EXISTS idx_sub_fp ON submissions(fingerprint);
CREATE TABLE IF NOT EXISTS submission_images (
  id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  file TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL, pixel_hash TEXT NOT NULL, dhash TEXT, signature TEXT, aspect REAL,
  width INTEGER, height INTEGER, analysis TEXT, forensic TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_img_sha ON submission_images(sha256);
CREATE INDEX IF NOT EXISTS idx_img_px ON submission_images(pixel_hash);
CREATE TABLE IF NOT EXISTS adjustments (
  id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id), team_id INTEGER NOT NULL REFERENCES teams(id),
  points REAL NOT NULL, reason TEXT NOT NULL, created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'playoffs', round INTEGER NOT NULL DEFAULT 1, slot INTEGER NOT NULL DEFAULT 1,
  team_a INTEGER REFERENCES teams(id), team_b INTEGER REFERENCES teams(id),
  score_a INTEGER NOT NULL DEFAULT 0, score_b INTEGER NOT NULL DEFAULT 0, winner INTEGER REFERENCES teams(id),
  scheduled_at INTEGER, status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','done')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE,
  event_id INTEGER REFERENCES events(id), match_id INTEGER REFERENCES matches(id),
  team_a INTEGER NOT NULL REFERENCES teams(id), team_b INTEGER NOT NULL REFERENCES teams(id),
  practice INTEGER NOT NULL DEFAULT 0, preset TEXT NOT NULL, seconds INTEGER NOT NULL DEFAULT 30,
  exclusive_picks INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','running','done','cancelled')),
  created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, username TEXT, ip TEXT,
  action TEXT NOT NULL, target TEXT, details TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log es inmutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log es inmutable'); END;
`);

// Migraciones: modo de pruebas (solo superadmin)
const addCol = (t, c, def) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('events', 'is_test', 'INTEGER NOT NULL DEFAULT 0');
addCol('teams', 'is_test', 'INTEGER NOT NULL DEFAULT 0');
addCol('drafts', 'is_test', 'INTEGER NOT NULL DEFAULT 0');

// Datos iniciales
const now = Date.now();
const setDefault = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
setDefault.run('banner', 'img/dofus-touch-2026.jpg');
setDefault.run('season_year', '2026');
setDefault.run('default_scoring', JSON.stringify(DEFAULT_SCORING));
setDefault.run('default_draft_preset', DEFAULT_DRAFT_PRESET);
setDefault.run('registration_open', '1');

if (db.prepare('SELECT COUNT(*) c FROM classes').get().c === 0) {
  const ins = db.prepare('INSERT INTO classes(name) VALUES (?)');
  for (const c of ['Feca', 'Osamodas', 'Anutrof', 'Sram', 'Xelor', 'Zurcarák', 'Aniripsa', 'Yopuka', 'Ocra', 'Sadida',
    'Sacrógrito', 'Pandawa', 'Tymador', 'Zobal', 'Steamer', 'Selotrop', 'Hipermago', 'Uginak', 'Forjalanza']) ins.run(c);
}

module.exports = { db, DEFAULT_SCORING, DEFAULT_DRAFT_PRESET, now };
