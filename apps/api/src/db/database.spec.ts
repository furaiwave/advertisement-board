import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database';

describe('openDatabase', () => {
  it('upgrades a grid-cell database to free placement, keeping every ad in its square', () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-db-'));
    const file = join(dir, 'board.sqlite');
    try {
      const old = new DatabaseSync(file);
      old.exec(`
        CREATE TABLE ads (
          id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, title TEXT NOT NULL, first_letter TEXT NOT NULL,
          description TEXT NOT NULL, image_url TEXT NOT NULL, link_url TEXT NOT NULL,
          amount_cents INTEGER NOT NULL, paypal_order_id TEXT UNIQUE, created_at TEXT NOT NULL);
        INSERT INTO ads VALUES ('a', '0123', 'Acme', 'A', '', 'https://example.com/a.png',
          'https://example.com', 200, NULL, '2026-01-01T00:00:00.000Z');`);
      old.close();

      const db = openDatabase(file);
      expect(
        db
          .prepare('SELECT path, box_x, box_y, box_w, box_h, hidden FROM ads')
          .all(),
      ).toEqual([
        { path: '0123', box_x: 0, box_y: 0, box_w: 1, box_h: 1, hidden: 0 },
      ]);
      // Two ads may now share a home cell.
      db.prepare(
        `INSERT INTO ads (id, path, title, first_letter, description, image_url, link_url, amount_cents, created_at)
         VALUES ('b', '0123', 'Bolt', 'B', '', 'https://example.com/b.png', 'https://example.com', 200, '2026-01-02')`,
      ).run();
      expect(
        (
          db
            .prepare(
              `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ads'`,
            )
            .all() as { name: string }[]
        )
          .map((r) => r.name)
          .filter((n) => !n.startsWith('sqlite_')),
      ).toEqual(expect.arrayContaining(['ads_first_letter', 'ads_path']));
      db.close();
      // Opening again changes nothing.
      openDatabase(file).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
