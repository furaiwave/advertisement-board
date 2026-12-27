import { isHashed, parseHash } from './admin/password';
import { decodeBase32 } from './admin/totp';

export interface PayPalConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly environment: 'sandbox' | 'production';
  /** The webhook's id in the PayPal dashboard; null: PayPal can't tell us about refunds itself. */
  readonly webhookId: string | null;
}

export interface AppConfig {
  readonly port: number;
  /** Network address to listen on; undefined means all of them. */
  readonly host: string | undefined;
  readonly dbPath: string;
  /** null when PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET are not set: the board works, buying is off. */
  readonly paypal: PayPalConfig | null;
  /** How long a cell stays reserved for an unpaid order. */
  readonly holdMinutes: number;
  /** The admin password's hash (see admin/password.ts), or itself. null turns the admin API off. */
  readonly adminToken: string | null;
  /** Shared with an authenticator app: signing in then needs its code too. null: password only. */
  readonly adminTotpSecret: Buffer | null;
  /** Keys for personal data in the database (see common/vault.ts), newest first. */
  readonly dataKeys: readonly Buffer[];
  /** Where uploaded logos are stored. */
  readonly uploadsDir: string;
  /** All uploaded logos together may take this much disk; past it, uploads are refused. */
  readonly uploadsMaxBytes: number;
  /**
   * Express "trust proxy": which proxies may tell us the client's IP (X-Forwarded-For). Off by
   * default; set it when the API runs behind a reverse proxy, or every visitor looks the same.
   */
  readonly trustProxy: false | number | string;
}

/** Shorter admin passwords are refused: the panel can delete every ad. */
export const ADMIN_TOKEN_MIN_LENGTH = 16;

const int = (
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(
      `${name} must be a whole number from ${min} to ${max}, got "${raw}"`,
    );
  return n;
};

function trustProxy(raw: string | undefined): false | number | string {
  const v = raw?.trim();
  if (!v || v === 'false' || v === '0') return false;
  // Trusting every proxy lets any visitor forge an IP and slip past rate limits and lockouts.
  if (v === 'true')
    throw new Error(
      'TRUST_PROXY=true would let visitors forge their IP: give the number of proxies in front (usually 1) or "loopback"',
    );
  if (/^\d+$/.test(v)) return Number(v); // number of proxy hops
  return v; // e.g. "loopback" or a list of addresses
}

/** DATA_KEY: 32 random bytes as base64url, or several with commas between (to change keys). */
function dataKeys(raw: string | undefined): Buffer[] {
  const parts = (raw ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return parts.map((k) => {
    const key = Buffer.from(k, 'base64url');
    if (!/^[\w+/-]+=*$/.test(k) || key.length !== 32)
      throw new Error(
        'DATA_KEY must be 32 random bytes in base64url: make one with "npm run secrets"',
      );
    return key;
  });
}

export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const clientId = env.PAYPAL_CLIENT_ID?.trim();
  const clientSecret = env.PAYPAL_CLIENT_SECRET?.trim();
  const environment = env.PAYPAL_ENV?.trim() || 'sandbox';
  // A typo must not quietly take fake sandbox money for real ads.
  if (environment !== 'sandbox' && environment !== 'production')
    throw new Error(
      `PAYPAL_ENV must be "sandbox" or "production", got "${environment}"`,
    );
  const adminToken = env.ADMIN_TOKEN?.trim() || null;
  const hashed = adminToken !== null && isHashed(adminToken);
  if (hashed && !parseHash(adminToken))
    throw new Error(
      'ADMIN_TOKEN is a damaged password hash: make a new one with "npm run secrets"',
    );
  if (
    adminToken !== null &&
    !hashed &&
    adminToken.length < ADMIN_TOKEN_MIN_LENGTH
  )
    throw new Error(
      `ADMIN_TOKEN must be at least ${ADMIN_TOKEN_MIN_LENGTH} characters (a long random string), or unset to turn the admin panel off`,
    );
  if (adminToken !== null && !hashed && new Set(adminToken).size < 8)
    throw new Error('ADMIN_TOKEN is too easy to guess: use a random string');
  const totp = env.ADMIN_TOTP_SECRET?.trim();
  const adminTotpSecret = totp ? decodeBase32(totp) : null;
  if (totp && (!adminTotpSecret || adminTotpSecret.length < 16))
    throw new Error(
      'ADMIN_TOTP_SECRET must be base32 (letters A-Z and digits 2-7), at least 26 characters',
    );
  return {
    host: env.HOST?.trim() || undefined,
    port: int('PORT', env.PORT, 3000, 1, 65535),
    dbPath: env.DB_PATH ?? 'data/board.sqlite',
    paypal:
      clientId && clientSecret
        ? {
            clientId,
            clientSecret,
            environment,
            webhookId: env.PAYPAL_WEBHOOK_ID?.trim() || null,
          }
        : null,
    holdMinutes: int(
      'ORDER_HOLD_MINUTES',
      env.ORDER_HOLD_MINUTES,
      30,
      1,
      24 * 60,
    ),
    adminToken,
    adminTotpSecret,
    dataKeys: dataKeys(env.DATA_KEY),
    uploadsDir: env.UPLOADS_DIR ?? 'data/uploads',
    uploadsMaxBytes:
      int('UPLOADS_MAX_MB', env.UPLOADS_MAX_MB, 2048, 10, 1_000_000) *
      1024 *
      1024,
    trustProxy: trustProxy(env.TRUST_PROXY),
  };
}
