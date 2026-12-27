import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const PREFIX = 'enc1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** What a sealed value turned out to be. `stale`: readable, but not sealed with the newest key. */
export type Opened =
  | { readonly ok: true; readonly text: string; readonly stale: boolean }
  | { readonly ok: false };

/**
 * Encrypts single database fields (AES-256-GCM), so a copied database or backup gives away nothing
 * without DATA_KEY. `context` names the exact field and row: a value moved elsewhere won't open.
 *
 * The first key seals; the others only open what they sealed before (to change keys). Without any
 * key, values are stored as they are.
 */
export class Vault {
  private readonly keys: Buffer[];

  constructor(masterKeys: readonly Buffer[]) {
    // One key per purpose: DATA_KEY itself never encrypts anything.
    this.keys = masterKeys.map((k) =>
      Buffer.from(hkdfSync('sha256', k, '', 'advertisement-board/fields', 32)),
    );
  }

  get enabled(): boolean {
    return this.keys.length > 0;
  }

  seal(text: string, context: string): string {
    if (!this.enabled) return text;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.keys[0], iv);
    cipher.setAAD(Buffer.from(context));
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return (
      PREFIX +
      Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url')
    );
  }

  open(stored: string, context: string): Opened {
    if (!stored.startsWith(PREFIX))
      return { ok: true, text: stored, stale: this.enabled };
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64url');
    if (raw.length < IV_BYTES + TAG_BYTES) return { ok: false };
    for (const [i, key] of this.keys.entries()) {
      try {
        const d = createDecipheriv(
          'aes-256-gcm',
          key,
          raw.subarray(0, IV_BYTES),
          { authTagLength: TAG_BYTES },
        );
        d.setAAD(Buffer.from(context));
        d.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        const text = Buffer.concat([
          d.update(raw.subarray(IV_BYTES + TAG_BYTES)),
          d.final(),
        ]);
        return { ok: true, text: text.toString('utf8'), stale: i > 0 };
      } catch {
        // Another key's, or changed by someone: try the next one.
      }
    }
    return { ok: false };
  }
}
