import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { DatabaseSync } from 'node:sqlite';
import { readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG, type AppConfig } from '../config';
import { DB } from '../db/database';

/** An upload nobody uses after this long is deleted. Gives a buyer time to finish checkout. */
export const UPLOAD_GRACE_MS = 24 * 60 * 60_000;
/** The same, once the disk quota is used up. */
export const UPLOAD_GRACE_FULL_MS = 60 * 60_000;
const SWEEP_EVERY_MS = 60 * 60_000;
const UPLOAD_NAME = /[0-9a-f-]{36}\.[a-z]+/g;

/**
 * Deletes uploaded logos that no ad and no live checkout refers to: abandoned uploads,
 * replaced logos, deleted ads. Keeps public uploads from filling the disk forever.
 */
@Injectable()
export class UploadsJanitor implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(UploadsJanitor.name);
  private timer: NodeJS.Timeout | null = null;
  /** Disk taken by uploads: counted by every sweep, kept up to date in between. */
  private bytes = 0;
  private lastFullSweep = 0;

  constructor(
    @Inject(DB) private readonly db: DatabaseSync,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.sweep();
    this.timer = setInterval(() => this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Counts `size` more bytes against the disk quota. False if they don't fit, even after
   * clearing out unused uploads sooner than usual.
   */
  reserve(size: number, now = Date.now()): boolean {
    const fits = () => this.bytes + size <= this.config.uploadsMaxBytes;
    // At most one such sweep a minute: it reads the whole folder.
    if (!fits() && now - this.lastFullSweep > 60_000) {
      this.lastFullSweep = now;
      this.sweep(now, UPLOAD_GRACE_FULL_MS);
      if (!fits())
        this.log.warn('Uploads are full: raise UPLOADS_MAX_MB or remove ads');
    }
    if (!fits()) return false;
    this.bytes += size;
    return true;
  }

  /** Returns how many files it deleted. */
  sweep(now = Date.now(), graceMs = UPLOAD_GRACE_MS): number {
    let files: string[];
    try {
      files = readdirSync(this.config.uploadsDir);
    } catch {
      return 0; // nothing uploaded yet
    }
    const used = this.referenced(now);
    let removed = 0;
    let kept = 0;
    for (const name of files) {
      if (!/^[0-9a-f-]{36}\.[a-z]+$/.test(name)) continue;
      const file = join(this.config.uploadsDir, name);
      try {
        const { mtimeMs, size } = statSync(file);
        if (used.has(name) || now - mtimeMs < graceMs) {
          kept += size;
          continue;
        }
        unlinkSync(file);
        removed++;
      } catch (err) {
        this.log.warn(`Could not remove ${name}: ${String(err)}`);
      }
    }
    this.bytes = kept;
    if (removed) this.log.log(`Removed ${removed} unused upload(s)`);
    return removed;
  }

  private referenced(now: number): Set<string> {
    const texts = [
      ...(
        this.db
          .prepare(
            `SELECT image_url AS t FROM ads WHERE image_url LIKE '/api/uploads/%'`,
          )
          .all() as { t: string }[]
      ).map((r) => r.t),
      ...(
        this.db
          .prepare(
            `SELECT payload AS t FROM orders WHERE status = 'review' OR (status = 'pending' AND (expires_at > ? OR capture_started_at IS NOT NULL))`,
          )
          .all(new Date(now - UPLOAD_GRACE_MS).toISOString()) as { t: string }[]
      ).map((r) => r.t),
    ];
    return new Set(texts.flatMap((t) => t.match(UPLOAD_NAME) ?? []));
  }
}
