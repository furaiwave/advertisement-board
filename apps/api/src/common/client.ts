import { normalizeIp } from '@nestjs/throttler';
import type { Request } from 'express';
import { createHash, randomBytes } from 'node:crypto';

/** Fresh on every start: client keys can't be turned back into IPs, nor linked across restarts. */
const SALT = randomBytes(16);

/** The client's IP (IPv6 grouped by /64), as Express sees it after "trust proxy". */
export const clientIp = (req: Request): string =>
  normalizeIp(req.ip ?? req.socket.remoteAddress ?? 'unknown');

/** A salted hash of the client's IP: enough to count one visitor's reservations, without storing the IP. */
export const clientKey = (req: Request): string =>
  createHash('sha256')
    .update(SALT)
    .update(clientIp(req))
    .digest('hex')
    .slice(0, 32);
