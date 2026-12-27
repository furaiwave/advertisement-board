import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto';

/*
 * The admin password as a scrypt hash: "scrypt:<log2 N>:<r>:<p>:<salt>:<hash>". Whoever reads the
 * settings file still can't sign in, and each guess at the password costs 128 MB and a good
 * fraction of a second. (No "$" in it: docker compose and shells would try to expand that.)
 */

const PREFIX = 'scrypt:';
/** OWASP's minimum for scrypt: N = 2^17, r = 8, p = 1. */
const COST = { logN: 17, r: 8, p: 1 };
const HASH_BYTES = 32;

interface Hash {
  readonly cost: typeof COST;
  readonly salt: Buffer;
  readonly hash: Buffer;
}

export const isHashed = (stored: string): boolean => stored.startsWith(PREFIX);

/** The parts of a stored hash, or null if it is damaged or weaker than we make them. */
export function parseHash(stored: string): Hash | null {
  const m = /^scrypt:(\d{2}):(\d{1,2}):(\d):([\w-]+):([\w-]+)$/.exec(stored);
  if (!m) return null;
  const cost = { logN: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  const salt = Buffer.from(m[4], 'base64url');
  const hash = Buffer.from(m[5], 'base64url');
  const sane =
    cost.logN >= COST.logN && cost.logN <= 20 && cost.r === 8 && cost.p >= 1;
  return sane && salt.length >= 16 && hash.length === HASH_BYTES
    ? { cost, salt, hash }
    : null;
}

function derive(
  password: string,
  salt: Buffer,
  { logN, r, p }: typeof COST,
): Promise<Buffer> {
  const N = 2 ** logN;
  const options: ScryptOptions = { N, r, p, maxmem: 256 * N * r };
  return new Promise((resolve, reject) =>
    // The same letters can be typed as different bytes on different systems: NFKC evens that out.
    scrypt(password.normalize('NFKC'), salt, HASH_BYTES, options, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, COST);
  const { logN, r, p } = COST;
  return `${PREFIX}${logN}:${r}:${p}:${salt.toString('base64url')}:${hash.toString('base64url')}`;
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** Whether `password` is the one in the settings, which hold its hash or (older setups) itself. */
export async function passwordMatches(
  password: string,
  stored: string,
): Promise<boolean> {
  // Compare digests: equal length, constant time, no hint about the password's length.
  if (!isHashed(stored))
    return timingSafeEqual(digest(password), digest(stored));
  const parts = parseHash(stored);
  if (!parts) return false;
  return timingSafeEqual(
    await derive(password, parts.salt, parts.cost),
    parts.hash,
  );
}
