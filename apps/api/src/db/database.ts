import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DB = Symbol('DB');

const SCHEMA = `
-- An ad is a free rectangle: box_* are its top-left and size in units of its home cell \`path\`
-- (see packages/shared/spot.ts). Several ads may share a home cell.
CREATE TABLE IF NOT EXISTS ads (
  id              TEXT PRIMARY KEY,
  path            TEXT NOT NULL,
  title           TEXT NOT NULL,
  first_letter    TEXT NOT NULL,
  description     TEXT NOT NULL,
  image_url       TEXT NOT NULL,
  link_url        TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  paypal_order_id TEXT UNIQUE,
  created_at      TEXT NOT NULL,
  hidden          INTEGER NOT NULL DEFAULT 0,
  box_x           REAL NOT NULL DEFAULT 0,
  box_y           REAL NOT NULL DEFAULT 0,
  box_w           REAL NOT NULL DEFAULT 1,
  box_h           REAL NOT NULL DEFAULT 1,
  -- 1: bigger than its price buys; full-price ads may go on top of it
  stretched       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ads_first_letter ON ads (first_letter);
CREATE INDEX IF NOT EXISTS ads_path ON ads (path);

-- A row per checkout attempt. A pending, unexpired row reserves its cell.
CREATE TABLE IF NOT EXISTS orders (
  id              TEXT PRIMARY KEY,
  paypal_order_id TEXT UNIQUE,
  path            TEXT NOT NULL,
  payload         TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  -- pending | completed | review | refunded | paid_conflict
  status          TEXT NOT NULL,
  capture_id      TEXT,
  created_at      TEXT NOT NULL,
  expires_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_path ON orders (path, status);
`;

/** Columns added after the first release; added to existing databases on start. */
const ADDED_COLUMNS: readonly { table: string; column: string; ddl: string }[] =
  [
    // Hidden by an admin: off the board and out of search, but still holding its spot.
    {
      table: 'ads',
      column: 'hidden',
      ddl: 'hidden INTEGER NOT NULL DEFAULT 0',
    },
    { table: 'orders', column: 'payer_email', ddl: 'payer_email TEXT' },
    // Salted hash of the buyer's IP (see common/client.ts), to cap one visitor's reservations.
    { table: 'orders', column: 'client_key', ddl: 'client_key TEXT' },
    // Set while PayPal may have taken the money but the ad is not published yet.
    {
      table: 'orders',
      column: 'capture_started_at',
      ddl: 'capture_started_at TEXT',
    },
    // When we last asked PayPal whether a finished payment was refunded.
    { table: 'orders', column: 'checked_at', ddl: 'checked_at TEXT' },
    {
      table: 'ads',
      column: 'stretched',
      ddl: 'stretched INTEGER NOT NULL DEFAULT 0',
    },
  ];

/**
 * Databases from before free placement keyed ads by a unique grid cell. Rebuild that table
 * without the unique key; each old ad keeps exactly its square (the whole cell: 0, 0, 1, 1).
 */
function freePlacement(db: DatabaseSync): void {
  const columns = db.prepare('PRAGMA table_info(ads)').all() as {
    name: string;
  }[];
  if (columns.some((c) => c.name === 'box_w')) return;
  db.exec(`
    BEGIN;
    ALTER TABLE ads RENAME TO ads_grid;
    DROP INDEX IF EXISTS ads_first_letter;
    DROP INDEX IF EXISTS ads_path;
    ${SCHEMA.slice(SCHEMA.indexOf('CREATE TABLE IF NOT EXISTS ads'), SCHEMA.indexOf('-- A row per checkout'))}
    INSERT INTO ads (id, path, title, first_letter, description, image_url, link_url, amount_cents, paypal_order_id, created_at, hidden)
      SELECT id, path, title, first_letter, description, image_url, link_url, amount_cents, paypal_order_id, created_at, hidden FROM ads_grid;
    DROP TABLE ads_grid;
    COMMIT;
  `);
}

function migrate(db: DatabaseSync): void {
  db.exec(SCHEMA);
  for (const { table, column, ddl } of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as {
      name: string;
    }[];
    if (!columns.some((c) => c.name === column))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
  freePlacement(db);
}

/** Runs `work` (synchronous) all or nothing. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Opens (and creates or upgrades, if needed) the SQLite database. Pass ':memory:' for tests. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // secure_delete: overwritten and deleted data is wiped, not just forgotten.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;');
  migrate(db);
  return db;
}
