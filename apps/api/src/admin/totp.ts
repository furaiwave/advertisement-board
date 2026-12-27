import { createHmac, timingSafeEqual } from 'node:crypto';

/* One-time codes from an authenticator app (RFC 6238: SHA-1, 6 digits, a new one every 30 s). */

const STEP_MS = 30_000;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** The secret's bytes, or null if it is not base32. */
export function decodeBase32(text: string): Buffer | null {
  const bytes: number[] = [];
  let bits = 0;
  let held = 0;
  for (const c of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const value = ALPHABET.indexOf(c);
    if (value < 0) return null;
    held = (held << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((held >> bits) & 0xff);
      held &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

export function encodeBase32(bytes: Buffer): string {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let text = '';
  for (let i = 0; i < bits.length; i += 5)
    text += ALPHABET[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return text;
}

export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[mac.length - 1] & 0xf;
  const n = mac.readUInt32BE(at) & 0x7fffffff;
  return String(n % 1_000_000).padStart(6, '0');
}

/**
 * The time step `code` belongs to, or null if it is wrong. One step either way is fine (clocks
 * drift), but only steps after `lastUsed`: a code someone looked over your shoulder is spent.
 */
export function matchingStep(
  secret: Buffer,
  code: string,
  now: number,
  lastUsed: number,
): number | null {
  const current = Math.floor(now / STEP_MS);
  const given = Buffer.from(code.padEnd(6).slice(0, 6));
  let match: number | null = null;
  for (const step of [current - 1, current, current + 1])
    if (
      timingSafeEqual(Buffer.from(codeAt(secret, step)), given) &&
      step > lastUsed
    )
      match = step;
  return match;
}
