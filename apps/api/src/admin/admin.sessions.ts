import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { fail } from '../common/errors';
import { CONFIG, type AppConfig } from '../config';
import { passwordMatches } from './password';
import { matchingStep } from './totp';

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Maps keep insertion order, so the first key is the oldest. */
const dropOldest = (map: Map<string, unknown>): void => {
  for (const key of map.keys()) {
    map.delete(key);
    return;
  }
};

/** Wrong passwords allowed per IP in one window, before that IP is locked out until it ends. */
export const MAX_FAILURES = 10;
export const FAILURE_WINDOW_MS = 15 * 60_000;
/**
 * Wrong codes allowed in one window from all addresses together. Someone trying codes already has
 * the password, so they may well have many addresses too.
 */
export const MAX_CODE_FAILURES = 20;
/** A session ends after this long without a request… */
export const SESSION_IDLE_MS = 30 * 60_000;
/** …and after this long in any case. */
export const SESSION_MAX_MS = 8 * 60 * 60_000;
/** Bounds memory if someone tries from very many addresses. */
export const MAX_TRACKED = 10_000;
const MAX_SESSIONS = 20;
/** Sign-ins waiting for their password check. Each check takes 128 MB, so they go one by one. */
export const MAX_WAITING = 10;

interface Session {
  readonly startedAt: number;
  seenAt: number;
}

/**
 * Admin sign-in. The password is checked once and swapped for a random session id, so the
 * browser never keeps the password. Only hashes of the ids are held, in memory: a restart signs
 * everyone out.
 */
@Injectable()
export class AdminSessions {
  private readonly log = new Logger(AdminSessions.name);
  private readonly sessions = new Map<string, Session>();
  private readonly failures = new Map<
    string,
    { count: number; until: number }
  >();

  private codeFailures = { count: 0, until: 0 };
  private lastCodeStep = 0;
  private waiting = 0;
  private checking: Promise<unknown> = Promise.resolve();

  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  /** Answers a new session id for the right password; slows guessing to a crawl. */
  async signIn(
    password: string,
    ip: string,
    code?: string,
    now = Date.now(),
  ): Promise<string> {
    const { adminToken } = this.config;
    if (!adminToken) throw this.off();

    const record = this.failures.get(ip);
    if (record && record.until <= now) this.failures.delete(ip);
    else if (record && record.count >= MAX_FAILURES)
      // Locked out: don't even look at the password, so guessing gains nothing.
      throw fail(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        `Too many wrong passwords, try again in ${Math.ceil((record.until - now) / 60_000)} min`,
      );

    if (this.waiting >= MAX_WAITING)
      throw fail(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        'Too many people are signing in, try again in a moment',
      );

    // Counted before the check, which takes a while: guesses sent all at once must count too.
    const attempt = this.count(ip, now);
    if (!(await this.matches(password, adminToken))) {
      this.log.warn(
        attempt.count === MAX_FAILURES
          ? `Admin locked out for ${FAILURE_WINDOW_MS / 60_000} min after ${MAX_FAILURES} wrong passwords`
          : 'Wrong admin password',
      );
      throw fail(
        HttpStatus.UNAUTHORIZED,
        'ADMIN_DENIED',
        'Wrong admin password',
      );
    }
    attempt.count--;
    this.checkCode(code, ip, now);
    this.failures.delete(ip);

    for (const [key, s] of this.sessions)
      if (this.ended(s, now)) this.sessions.delete(key);
    if (this.sessions.size >= MAX_SESSIONS) dropOldest(this.sessions);
    const id = randomBytes(32).toString('base64url');
    this.sessions.set(this.key(id), { startedAt: now, seenAt: now });
    this.log.log('Admin signed in');
    return id;
  }

  private matches(password: string, stored: string): Promise<boolean> {
    this.waiting++;
    const result = this.checking
      .then(() => passwordMatches(password, stored))
      .finally(() => this.waiting--);
    this.checking = result.catch(() => undefined);
    return result;
  }

  /** The second step, when set up: the authenticator app's code, each good for one sign-in. */
  private checkCode(code: string | undefined, ip: string, now: number): void {
    const secret = this.config.adminTotpSecret;
    if (!secret) return;
    if (code === undefined)
      throw fail(
        HttpStatus.UNAUTHORIZED,
        'ADMIN_CODE_NEEDED',
        'Enter the code from your authenticator app',
      );
    if (this.codeFailures.until <= now)
      this.codeFailures = { count: 0, until: now + FAILURE_WINDOW_MS };
    if (this.codeFailures.count >= MAX_CODE_FAILURES)
      throw fail(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        'Too many wrong codes, try again later',
      );
    const step = matchingStep(secret, code, now, this.lastCodeStep);
    if (step === null) {
      this.codeFailures.count++;
      this.count(ip, now);
      this.log.warn('Right admin password, wrong code');
      throw fail(HttpStatus.UNAUTHORIZED, 'ADMIN_CODE_WRONG', 'Wrong code');
    }
    this.lastCodeStep = step;
  }

  /** Throws unless `id` is a live session; using it keeps it alive. */
  check(id: string | null, now = Date.now()): void {
    if (!this.config.adminToken) throw this.off();
    const key = id ? this.key(id) : '';
    const session = this.sessions.get(key);
    if (!session || this.ended(session, now)) {
      this.sessions.delete(key);
      throw fail(
        HttpStatus.UNAUTHORIZED,
        'ADMIN_SIGNED_OUT',
        'Sign in to the admin panel',
      );
    }
    session.seenAt = now;
  }

  signOut(id: string | null): void {
    if (id && this.sessions.delete(this.key(id)))
      this.log.log('Admin signed out');
  }

  private ended(s: Session, now: number): boolean {
    return (
      now - s.seenAt >= SESSION_IDLE_MS || now - s.startedAt >= SESSION_MAX_MS
    );
  }

  private key(id: string): string {
    return digest(id).toString('hex');
  }

  private off() {
    return fail(
      HttpStatus.SERVICE_UNAVAILABLE,
      'ADMIN_OFF',
      'The admin panel is turned off (no ADMIN_TOKEN)',
    );
  }

  /** Notes a failed try from `ip`. */
  private count(ip: string, now: number): { count: number } {
    const r = this.failures.get(ip) ?? {
      count: 0,
      until: now + FAILURE_WINDOW_MS,
    };
    r.count++;
    this.failures.set(ip, r);
    // Drop only the oldest record, never all: a flood of addresses must not lift other lockouts.
    if (this.failures.size > MAX_TRACKED) dropOldest(this.failures);
    return r;
  }
}
