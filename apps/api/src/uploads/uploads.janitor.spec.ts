import {
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config';
import { openDatabase } from '../db/database';
import { UPLOAD_GRACE_MS, UploadsJanitor } from './uploads.janitor';

const name = (n: number) =>
  `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000.png`;

describe('UploadsJanitor', () => {
  let dir: string;
  let db: DatabaseSync;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'janitor-'));
    db = openDatabase(':memory:');
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const file = (n: number, ageMs: number) => {
    const path = join(dir, name(n));
    writeFileSync(path, 'x');
    const t = (Date.now() - ageMs) / 1000;
    utimesSync(path, t, t);
  };

  it('deletes only old uploads that no ad or live checkout uses', () => {
    const old = UPLOAD_GRACE_MS + 60_000;
    file(1, old); // used by an ad
    file(2, old); // used by a checkout in progress
    file(3, old); // abandoned
    file(4, 1000); // fresh: the buyer may still be filling in the form
    writeFileSync(join(dir, 'README.txt'), 'not ours');

    db.prepare(
      `INSERT INTO ads (id, path, title, first_letter, description, image_url, link_url, amount_cents, created_at)
       VALUES ('a', '0', 'A', 'A', '', ?, 'https://example.com', 200, '2026-01-01')`,
    ).run(`/api/uploads/${name(1)}`);
    db.prepare(
      `INSERT INTO orders (id, path, payload, amount_cents, status, created_at, expires_at)
       VALUES ('o', '1', ?, 200, 'pending', '2026-01-01', ?)`,
    ).run(
      JSON.stringify({ imageUrl: `/api/uploads/${name(2)}` }),
      new Date(Date.now() + 60_000).toISOString(),
    );

    const janitor = new UploadsJanitor(db, { uploadsDir: dir } as AppConfig);
    expect(janitor.sweep()).toBe(1);
    expect(readdirSync(dir).sort()).toEqual(
      [name(1), name(2), name(4), 'README.txt'].sort(),
    );
  });

  it('keeps uploads within the disk quota, clearing unused ones first', () => {
    const janitor = new UploadsJanitor(db, {
      uploadsDir: dir,
      uploadsMaxBytes: 3,
    } as AppConfig);
    file(1, 2 * 60 * 60_000); // unused for two hours
    file(2, 1000);
    janitor.sweep();
    expect(janitor.reserve(1)).toBe(true);
    // Full: the two-hour-old file goes, the fresh one stays.
    expect(janitor.reserve(2)).toBe(true);
    expect(readdirSync(dir)).toEqual([name(2)]);
    expect(janitor.reserve(1)).toBe(false);
  });

  it('keeps the logo of a payment PayPal is still checking', () => {
    file(1, UPLOAD_GRACE_MS * 5);
    db.prepare(
      `INSERT INTO orders (id, path, payload, amount_cents, status, created_at, expires_at, capture_started_at)
       VALUES ('o', '1', ?, 200, 'pending', '2026-01-01', '2026-01-01', '2026-01-01')`,
    ).run(JSON.stringify({ imageUrl: `/api/uploads/${name(1)}` }));
    const janitor = new UploadsJanitor(db, { uploadsDir: dir } as AppConfig);
    expect(janitor.sweep()).toBe(0);
  });
});
