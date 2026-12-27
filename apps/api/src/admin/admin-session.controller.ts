import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { clientIp } from '../common/client';
import { parseOr400 } from '../common/parse';
import { RATES } from '../common/rate-limit';
import { AdminLoginSchema } from '../shared';
import {
  cookieOptions,
  requireAdminHeader,
  sessionCookie,
  sessionId,
} from './admin.guard';
import { AdminSessions, SESSION_MAX_MS } from './admin.sessions';

/** Signing in and out: the only admin routes that work without a session. */
@Controller('admin')
@Throttle(RATES.adminLogin)
export class AdminSessionController {
  constructor(private readonly sessions: AdminSessions) {}

  @Post('login')
  @HttpCode(204)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    requireAdminHeader(req);
    const { password, code } = parseOr400(AdminLoginSchema, body);
    const id = await this.sessions.signIn(password, clientIp(req), code);
    this.sessions.signOut(sessionId(req)); // replaced by the new one
    res.setHeader('Cache-Control', 'no-store');
    res.cookie(sessionCookie(req), id, {
      ...cookieOptions(req),
      maxAge: SESSION_MAX_MS,
    });
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): void {
    requireAdminHeader(req);
    this.sessions.signOut(sessionId(req));
    res.clearCookie(sessionCookie(req), cookieOptions(req));
  }
}
