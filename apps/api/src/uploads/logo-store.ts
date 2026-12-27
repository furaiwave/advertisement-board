import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail } from '../common/errors';
import { CONFIG, type AppConfig } from '../config';
import { LOGO_MAX_BYTES, LOGO_MAX_SIDE, UPLOAD_URL_PREFIX } from '../shared';
import { fetchPublic } from './fetch-public';
import { checkLogo, sniffLogo } from './sniff';
import { UploadsJanitor } from './uploads.janitor';

/** Links fetched at the same time, over all visitors: each may hold LOGO_MAX_BYTES in memory. */
const MAX_FETCHING = 6;

/** Logos one visitor may store in a day. Without this, one person could use up the room for all. */
export const CLIENT_DAILY_BYTES = 100 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60_000;

/** Every logo on the board is a checked file of our own, uploaded or copied from a link. */
@Injectable()
export class LogoStore {
  private readonly log = new Logger(LogoStore.name);
  private fetching = 0;
  /** Bytes stored today, by client key. */
  private stored = new Map<string, number>();
  private storedUntil = 0;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly janitor: UploadsJanitor,
  ) {}

  /**
   * Checks an image file and keeps it. Answers its URL. `client` is who sent it, null for an
   * admin, who has no daily limit.
   */
  save(file: Buffer, client: string | null, now = Date.now()): string {
    const ext = sniffLogo(file);
    const verdict = ext ? checkLogo(file, ext, LOGO_MAX_SIDE) : 'corrupt';
    switch (verdict) {
      case 'too_large':
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'UPLOAD_DIMENSIONS',
          `The logo is larger than ${LOGO_MAX_SIDE}×${LOGO_MAX_SIDE} pixels`,
        );
      case 'unsafe':
        throw fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'UPLOAD_UNSAFE',
          'This SVG contains active content or is far too complex',
        );
      case 'corrupt':
        throw fail(
          HttpStatus.UNSUPPORTED_MEDIA_TYPE,
          'UPLOAD_TYPE',
          'This file is not a supported image',
        );
      case 'ok':
        break;
    }
    if (this.storedUntil <= now) {
      this.stored.clear();
      this.storedUntil = now + DAY_MS;
    }
    const total = file.length + (client ? (this.stored.get(client) ?? 0) : 0);
    if (client && total > CLIENT_DAILY_BYTES)
      throw fail(
        HttpStatus.TOO_MANY_REQUESTS,
        'UPLOAD_DAILY_LIMIT',
        'You have stored a lot of logos today, come back tomorrow',
      );
    if (!this.janitor.reserve(file.length))
      throw fail(
        HttpStatus.SERVICE_UNAVAILABLE,
        'UPLOADS_FULL',
        'There is no room for new logos right now',
      );
    mkdirSync(this.config.uploadsDir, { recursive: true });
    const name = `${crypto.randomUUID()}.${ext}`;
    writeFileSync(join(this.config.uploadsDir, name), file);
    if (client) this.stored.set(client, total);
    return `${UPLOAD_URL_PREFIX}${name}`;
  }

  /**
   * The logo as a file of ours. A link is copied once, now: whoever runs that site can then
   * neither swap the picture later nor see who visits the board.
   */
  async keep(url: string, client: string | null): Promise<string> {
    if (url.startsWith(UPLOAD_URL_PREFIX)) {
      // Unused uploads get cleaned up: nobody should pay for an ad whose logo is gone.
      const name = url.slice(UPLOAD_URL_PREFIX.length);
      if (!existsSync(join(this.config.uploadsDir, name)))
        throw fail(
          HttpStatus.BAD_REQUEST,
          'UPLOAD_GONE',
          'The logo file is no longer on the server, please upload it again',
        );
      return url;
    }
    if (this.fetching >= MAX_FETCHING)
      throw fail(
        HttpStatus.SERVICE_UNAVAILABLE,
        'LOGO_LINK',
        'Could not load the logo from this link',
      );
    this.fetching++;
    let file: Buffer;
    try {
      file = await fetchPublic(url, LOGO_MAX_BYTES);
    } catch (err) {
      // One answer for every reason: the details would tell a stranger about our network.
      this.log.warn(`Logo link refused: ${String(err)}`);
      throw fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'LOGO_LINK',
        'Could not load the logo from this link',
      );
    } finally {
      this.fetching--;
    }
    return this.save(file, client);
  }
}
