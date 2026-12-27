import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { fail } from '../common/errors';
import { AdminSessions } from './admin.sessions';

/**
 * On https the name starts with "__Host-": browsers then refuse one set by another subdomain or
 * without https, so nobody can plant a session of their own in the admin's browser.
 */
export const sessionCookie = (req: Request): string =>
  isHttps(req) ? '__Host-board_admin' : 'board_admin';
/**
 * Every admin request must carry this header. Another site can make a browser send our cookie,
 * but not a custom header (that needs CORS, which this API never grants).
 */
export const ADMIN_HEADER = 'x-admin-request';

// A proxy's word is good enough here: claiming https only makes the cookie stricter.
const isHttps = (req: Request): boolean =>
  req.secure ||
  String(req.headers['x-forwarded-proto'] ?? '').startsWith('https');

/** Out of reach of page scripts, never sent from other sites, https-only when we are on https. */
export const cookieOptions = (req: Request): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: isHttps(req),
  path: isHttps(req) ? '/' : '/api/admin', // "__Host-" allows only "/"
});

export function sessionId(req: Request): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === sessionCookie(req) && value) return value;
  }
  return null;
}

export function requireAdminHeader(req: Request): void {
  if (req.headers[ADMIN_HEADER] !== '1')
    throw fail(
      HttpStatus.FORBIDDEN,
      'ADMIN_FORBIDDEN',
      'This request did not come from the admin panel',
    );
}

/** Lets a request through only from the admin panel, with a live session. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: AdminSessions) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    // Admin answers include payer emails: keep them out of every cache.
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store');
    requireAdminHeader(req);
    this.sessions.check(sessionId(req));
    return true;
  }
}
