import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { fail } from '../common/errors';
import { DB } from '../db/database';
import {
  AdDtoSchema,
  DATA_URL_PREFIX,
  firstLetter,
  nearby,
  repairText,
  type AdBox,
  type AdContent,
  type AdDto,
  type AdminAdDto,
  type AdminAdEdit,
  type AdminAdsQuery,
  type AdsSearch,
  type CellPath,
  type NearbyQuery,
  type Obstacle,
  type Page,
  type PlaceAd,
} from '../shared';

interface AdRow {
  id: string;
  path: string;
  title: string;
  description: string;
  image_url: string;
  link_url: string;
  created_at: string;
  amount_cents: number;
  hidden: number;
  paypal_order_id: string | null;
  box_x: number;
  box_y: number;
  box_w: number;
  box_h: number;
  stretched: number;
}

const COLUMNS =
  'id, path, title, description, image_url, link_url, created_at, amount_cents, hidden, paypal_order_id, box_x, box_y, box_w, box_h, stretched';

const boxOf = (
  r: Pick<AdRow, 'path' | 'box_x' | 'box_y' | 'box_w' | 'box_h'>,
): AdBox => ({
  path: r.path as CellPath,
  x: r.box_x,
  y: r.box_y,
  w: r.box_w,
  h: r.box_h,
});

/**
 * SQL for "home cell is one of `cells`, or lies under one of `prefixes`" (at most `maxDepth` deep).
 * Prefix ranges use the path index: every path under p sorts between p and p + '4'.
 */
export function nearbyWhere(
  q: NearbyQuery,
  maxDepth = Number.MAX_SAFE_INTEGER,
): { sql: string; params: SQLInputValue[] } {
  const parts: string[] = [];
  const params: SQLInputValue[] = [];
  if (q.cells.length) {
    parts.push(`path IN (${q.cells.map(() => '?').join(', ')})`);
    params.push(...q.cells);
  }
  for (const p of q.prefixes) {
    parts.push('(path >= ? AND path < ? AND length(path) <= ?)');
    params.push(p, `${p}4`, maxDepth);
  }
  return { sql: parts.length ? `(${parts.join(' OR ')})` : '0', params };
}

const log = new Logger('Ads');

/** The ad in a row, or null if it breaks the rules beyond repair (the site would refuse it). */
function toDto(r: AdRow): AdDto | null {
  const ad = AdDtoSchema.safeParse(
    repairText({
      id: r.id,
      box: boxOf(r),
      title: r.title,
      description: r.description,
      imageUrl: r.image_url,
      linkUrl: r.link_url,
      createdAt: r.created_at,
      stretched: r.stretched === 1,
    }),
  );
  if (ad.success) return ad.data;
  log.error(`Ad ${r.id} is not shown, its record is damaged`);
  return null;
}

function toAdminDto(r: AdRow): AdminAdDto | null {
  const ad = toDto(r);
  return (
    ad && {
      ...ad,
      amountCents: r.amount_cents,
      hidden: r.hidden === 1,
      paypalOrderId: r.paypal_order_id,
    }
  );
}

/** Every row that can be read: one damaged ad must not take the whole board down. */
const readable = <T>(rows: AdRow[], read: (r: AdRow) => T | null): T[] =>
  rows.map(read).filter((ad) => ad !== null);

/** Most ads one request answers with: keeps a crowded board from sending megabytes each time. */
export const MAX_LISTED = 2000;

const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Inline (data:) logos are for the in-browser demo only; the server stores uploads instead. */
export function assertStorableLogo(ad: Partial<AdContent>): void {
  if (ad.imageUrl?.startsWith(DATA_URL_PREFIX)) {
    throw fail(
      HttpStatus.BAD_REQUEST,
      'INVALID_INPUT',
      'Upload the logo file or give an https link',
    );
  }
}

@Injectable()
export class AdsRepository {
  constructor(@Inject(DB) private readonly db: DatabaseSync) {}

  /**
   * Visible ads that can show around the cell `under`: in it and its neighbours down to `depth`
   * levels below, and the bigger ones covering it. On a crowded board the biggest MAX_LISTED;
   * the browser asks again for a smaller area as you zoom in, which brings the rest.
   */
  list(under: CellPath, depth: number): AdDto[] {
    const { sql, params } = nearbyWhere(nearby(under), under.length + depth);
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM ads WHERE hidden = 0 AND ${sql}
         ORDER BY length(path), created_at DESC LIMIT ?`,
      )
      .all(...params, MAX_LISTED) as unknown as AdRow[];
    return readable(rows, toDto);
  }

  /** Every ad's rectangle that could touch a new ad (hidden ones too: they keep their spot). */
  obstacles(q: NearbyQuery): Obstacle[] {
    const { sql, params } = nearbyWhere(q);
    const rows = this.db
      .prepare(
        `SELECT path, box_x, box_y, box_w, box_h, stretched FROM ads WHERE ${sql}`,
      )
      .all(...params) as unknown as AdRow[];
    return rows.map((r) => ({ ...boxOf(r), stretched: r.stretched === 1 }));
  }

  /** Visible ads whose name contains `q` and starts with `letter`; biggest contributions first. */
  search({ q, letter, limit }: AdsSearch): AdDto[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM ads
         WHERE hidden = 0 AND title LIKE ? ESCAPE '\\' AND (? IS NULL OR first_letter = ?)
         ORDER BY amount_cents DESC, length(path), title LIMIT ?`,
      )
      .all(
        `%${likeEscape(q)}%`,
        letter ?? null,
        letter ?? null,
        limit,
      ) as unknown as AdRow[];
    return readable(rows, toDto);
  }

  byId(id: string): AdDto | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM ads WHERE id = ?`)
      .get(id) as AdRow | undefined;
    return row ? toDto(row) : null;
  }

  byOrder(paypalOrderId: string): AdDto | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM ads WHERE paypal_order_id = ?`)
      .get(paypalOrderId) as AdRow | undefined;
    return row ? toDto(row) : null;
  }

  insert(
    ad: PlaceAd,
    amountCents: number,
    paypalOrderId: string | null,
  ): AdminAdDto {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO ads (id, path, box_x, box_y, box_w, box_h, title, first_letter, description, image_url, link_url, amount_cents, paypal_order_id, created_at, stretched)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        ad.box.path,
        ad.box.x,
        ad.box.y,
        ad.box.w,
        ad.box.h,
        ad.title,
        firstLetter(ad.title),
        ad.description,
        ad.imageUrl,
        ad.linkUrl,
        amountCents,
        paypalOrderId,
        createdAt,
        ad.stretched ? 1 : 0,
      );
    return this.adminById(id)!;
  }

  // ── Admin ──────────────────────────────────────────────────────────────────

  adminList({ q, status, limit, offset }: AdminAdsQuery): Page<AdminAdDto> {
    const where = `title LIKE ? ESCAPE '\\' AND (? = 'all' OR (? = 'hidden') = (hidden = 1))`;
    const params: SQLInputValue[] = [`%${likeEscape(q)}%`, status, status];
    const total = (
      this.db
        .prepare(`SELECT count(*) AS n FROM ads WHERE ${where}`)
        .get(...params) as { n: number }
    ).n;
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM ads WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as AdRow[];
    return { items: readable(rows, toAdminDto), total };
  }

  adminById(id: string): AdminAdDto | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM ads WHERE id = ?`)
      .get(id) as AdRow | undefined;
    return row ? toAdminDto(row) : null;
  }

  update(id: string, edit: AdminAdEdit): AdminAdDto | null {
    const sets: string[] = [];
    const params: SQLInputValue[] = [];
    const set = (column: string, value: SQLInputValue) => {
      sets.push(`${column} = ?`);
      params.push(value);
    };
    if (edit.title !== undefined) {
      set('title', edit.title);
      set('first_letter', firstLetter(edit.title));
    }
    if (edit.description !== undefined) set('description', edit.description);
    if (edit.imageUrl !== undefined) set('image_url', edit.imageUrl);
    if (edit.linkUrl !== undefined) set('link_url', edit.linkUrl);
    if (edit.hidden !== undefined) set('hidden', edit.hidden ? 1 : 0);
    if (sets.length > 0)
      this.db
        .prepare(`UPDATE ads SET ${sets.join(', ')} WHERE id = ?`)
        .run(...params, id);
    return this.adminById(id);
  }

  delete(id: string): boolean {
    return (
      Number(this.db.prepare('DELETE FROM ads WHERE id = ?').run(id).changes) >
      0
    );
  }
}
