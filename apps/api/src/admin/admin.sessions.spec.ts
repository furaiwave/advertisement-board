import { HttpException } from '@nestjs/common';
import type { AppConfig } from '../config';
import {
  AdminSessions,
  FAILURE_WINDOW_MS,
  MAX_CODE_FAILURES,
  MAX_FAILURES,
  MAX_TRACKED,
  MAX_WAITING,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
} from './admin.sessions';
import { hashPassword, isHashed, parseHash, passwordMatches } from './password';
import { codeAt, decodeBase32, encodeBase32 } from './totp';

const PASSWORD = 'correct-horse-battery-staple';
const IP = '203.0.113.7';

const codeOf = async (fn: () => unknown): Promise<string | undefined> => {
  try {
    await fn();
  } catch (err) {
    if (err instanceof HttpException)
      return (err.getResponse() as { code: string }).code;
    throw err;
  }
  return undefined;
};

describe('AdminSessions', () => {
  let sessions: AdminSessions;
  beforeEach(() => {
    sessions = new AdminSessions({ adminToken: PASSWORD } as AppConfig);
  });
  const guess = async (times: number, ip = IP, now?: number) => {
    for (let i = 0; i < times; i++)
      await codeOf(() => sessions.signIn(`guess-${i}`, ip, undefined, now));
  };

  it('swaps the right password for a session, and nothing else', async () => {
    const id = await sessions.signIn(PASSWORD, IP);
    expect(id).not.toContain(PASSWORD);
    expect(await codeOf(() => sessions.check(id))).toBeUndefined();
    expect(await codeOf(() => sessions.signIn('nope', IP))).toBe(
      'ADMIN_DENIED',
    );
    for (const bad of [null, '', PASSWORD, `${id}x`])
      expect(await codeOf(() => sessions.check(bad))).toBe('ADMIN_SIGNED_OUT');
  });

  it('ends a session on sign-out, when idle, and after its longest life', async () => {
    const out = await sessions.signIn(PASSWORD, IP);
    sessions.signOut(out);
    expect(await codeOf(() => sessions.check(out))).toBe('ADMIN_SIGNED_OUT');

    const idle = await sessions.signIn(PASSWORD, IP, undefined, 0);
    expect(await codeOf(() => sessions.check(idle, SESSION_IDLE_MS))).toBe(
      'ADMIN_SIGNED_OUT',
    );

    const busy = await sessions.signIn(PASSWORD, IP, undefined, 0);
    const step = SESSION_IDLE_MS - 1;
    for (let t = step; t < SESSION_MAX_MS; t += step)
      expect(await codeOf(() => sessions.check(busy, t))).toBeUndefined();
    expect(await codeOf(() => sessions.check(busy, SESSION_MAX_MS))).toBe(
      'ADMIN_SIGNED_OUT',
    );
  });

  it('locks an address out after too many wrong passwords, even with the right one', async () => {
    await guess(MAX_FAILURES, IP, 0);
    expect(
      await codeOf(() => sessions.signIn(PASSWORD, IP, undefined, 1)),
    ).toBe('RATE_LIMITED');
    // Other addresses are not affected, and the lock ends.
    expect(
      await codeOf(() =>
        sessions.signIn(PASSWORD, '198.51.100.1', undefined, 1),
      ),
    ).toBeUndefined();
    expect(
      await codeOf(() =>
        sessions.signIn(PASSWORD, IP, undefined, FAILURE_WINDOW_MS),
      ),
    ).toBeUndefined();
  });

  it('keeps recent lockouts when flooded from many addresses', async () => {
    for (let i = 0; i < MAX_TRACKED; i++) await guess(1, `flood-${i}`);
    await guess(MAX_FAILURES);
    await guess(1, 'one-more');
    expect(await codeOf(() => sessions.signIn(PASSWORD, IP))).toBe(
      'RATE_LIMITED',
    );
  });

  it('is off without a configured password', async () => {
    const off = new AdminSessions({ adminToken: null } as AppConfig);
    expect(await codeOf(() => off.signIn(PASSWORD, IP))).toBe('ADMIN_OFF');
    expect(await codeOf(() => off.check('x'))).toBe('ADMIN_OFF');
  });

  it('counts guesses that are sent all at once', async () => {
    const all = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        codeOf(() => sessions.signIn(`guess-${i}`, IP)),
      ),
    );
    expect(all.filter((c) => c === 'ADMIN_DENIED')).toHaveLength(MAX_FAILURES);
    expect(await codeOf(() => sessions.signIn(PASSWORD, IP))).toBe(
      'RATE_LIMITED',
    );
  });

  it('lets only a few password checks queue up', async () => {
    const all = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        codeOf(() => sessions.signIn('guess', `10.0.0.${i}`)),
      ),
    );
    expect(all.filter((c) => c === 'ADMIN_DENIED')).toHaveLength(MAX_WAITING);
    expect(await codeOf(() => sessions.signIn(PASSWORD, IP))).toBeUndefined();
  });

  describe('with a hashed password', () => {
    let hash: string;
    beforeAll(async () => {
      hash = await hashPassword('пароль-é-battery-staple');
    });

    it('lets in the password, not the hash', async () => {
      const hashed = new AdminSessions({ adminToken: hash } as AppConfig);
      expect(hash).not.toContain('battery');
      expect(await codeOf(() => hashed.signIn(hash, IP))).toBe('ADMIN_DENIED');
      // "é" typed as one character or as "e" plus an accent.
      for (const p of [
        'пароль-é-battery-staple',
        'пароль-e\u0301-battery-staple',
      ])
        expect(await codeOf(() => hashed.signIn(p, IP))).toBeUndefined();
    });

    it('salts every hash and refuses damaged or weak ones', async () => {
      expect(await hashPassword('x')).not.toBe(await hashPassword('x'));
      expect(isHashed(hash) && parseHash(hash)).toBeTruthy();
      for (const bad of [
        hash.slice(0, -4),
        hash.replace(':17:', ':10:'),
        hash.replace(':17:', ':31:'),
        'scrypt:17:8:1::',
        'scrypt:',
      ]) {
        expect(parseHash(bad)).toBeNull();
        expect(await passwordMatches('', bad)).toBe(false);
      }
    });
  });

  describe('with an authenticator app', () => {
    const secret = Buffer.from('12345678901234567890');
    const NOW = 1_800_000_000_000;
    const code = (at = NOW) => codeAt(secret, Math.floor(at / 30_000));
    beforeEach(() => {
      sessions = new AdminSessions({
        adminToken: PASSWORD,
        adminTotpSecret: secret,
      } as AppConfig);
    });
    const attempt = (c?: string, at = NOW, ip = IP, password = PASSWORD) =>
      codeOf(() => sessions.signIn(password, ip, c, at));

    it('computes the codes of the standard', () => {
      // RFC 6238, appendix B (last six digits).
      expect(codeAt(secret, 1)).toBe('287082');
      expect(codeAt(secret, 37037036)).toBe('081804');
      expect(decodeBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(secret);
      expect(encodeBase32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
      expect(decodeBase32('not base32!')).toBeNull();
    });

    it('needs both, and says nothing about the code without the password', async () => {
      expect(await attempt()).toBe('ADMIN_CODE_NEEDED');
      expect(await attempt(code(), NOW, IP, 'nope')).toBe('ADMIN_DENIED');
      expect(await attempt('000000')).toBe('ADMIN_CODE_WRONG');
      expect(await attempt(code())).toBeUndefined();
    });

    it('takes each code once, and only while it is fresh', async () => {
      expect(await attempt(code(NOW - 120_000))).toBe('ADMIN_CODE_WRONG');
      expect(await attempt(code())).toBeUndefined();
      expect(await attempt(code())).toBe('ADMIN_CODE_WRONG');
      expect(await attempt(code(NOW + 30_000), NOW + 30_000)).toBeUndefined();
    });

    it('stops guessing from many addresses', async () => {
      for (let i = 0; i < MAX_CODE_FAILURES; i++)
        await attempt('000000', NOW, `10.0.0.${i}`);
      expect(await attempt(code(), NOW, 'fresh')).toBe('RATE_LIMITED');
      const later = NOW + FAILURE_WINDOW_MS;
      expect(await attempt(code(later), later, 'fresh')).toBeUndefined();
    });
  });
});
