import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientIp } from './client';
import { fail } from './errors';

/** Requests per IP per minute on any route without a tighter limit (the board loads ads as you pan). */
export const DEFAULT_RATE = { limit: 300, ttl: 60_000 };

/** Per-route limits, per IP. */
export const RATES = {
  /** Logo uploads: each one is a file on our disk. */
  upload: { default: { limit: 20, ttl: 10 * 60_000 } },
  /** New checkouts: each one opens a PayPal order and reserves a spot. */
  createOrder: { default: { limit: 10, ttl: 10 * 60_000 } },
  capture: { default: { limit: 30, ttl: 60_000 } },
  /** PayPal's messages. Each one that looks real costs us a call to PayPal. */
  webhook: { default: { limit: 60, ttl: 60_000 } },
  admin: { default: { limit: 120, ttl: 60_000 } },
  adminLogin: { default: { limit: 30, ttl: 60_000 } },
} as const;

/** Nest's throttler, answering in our error shape ({code, message}) so the site can translate it. */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, any>): Promise<string> {
    return Promise.resolve(clientIp(req as Request));
  }

  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw fail(
      HttpStatus.TOO_MANY_REQUESTS,
      'RATE_LIMITED',
      `Too many requests, try again in ${Math.ceil(detail.timeToBlockExpire || detail.timeToExpire)} s`,
    );
  }
}
