import { Vault } from './vault';

const [K1, K2] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
const text = (v: Vault, stored: string, context = 'row/1') => {
  const opened = v.open(stored, context);
  return opened.ok ? opened.text : null;
};

describe('Vault', () => {
  const vault = new Vault([K1]);
  const sealed = vault.seal('buyer@example.com', 'row/1');

  it('gives back what it sealed, and never the same bytes twice', () => {
    expect(sealed).not.toContain('buyer');
    expect(text(vault, sealed)).toBe('buyer@example.com');
    expect(vault.seal('buyer@example.com', 'row/1')).not.toBe(sealed);
  });

  it('opens nothing that was changed, moved, cut short or sealed by others', () => {
    expect(text(vault, sealed, 'row/2')).toBeNull();
    expect(text(new Vault([K2]), sealed)).toBeNull();
    expect(text(new Vault([]), sealed)).toBeNull();
    const raw = Buffer.from(sealed.slice(5), 'base64url');
    for (let i = 0; i < raw.length; i++) {
      const bad = Buffer.from(raw);
      bad[i] ^= 1;
      expect(text(vault, `enc1:${bad.toString('base64url')}`)).toBeNull();
    }
    for (const n of [0, 5, 27])
      expect(
        text(vault, `enc1:${raw.subarray(0, n).toString('base64url')}`),
      ).toBeNull();
  });

  it('reads old keys and plain values, and says they need sealing again', () => {
    const next = new Vault([K2, K1]);
    expect(next.open(sealed, 'row/1')).toEqual({
      ok: true,
      text: 'buyer@example.com',
      stale: true,
    });
    expect(next.open('plain', 'row/1')).toMatchObject({ stale: true });
    expect(new Vault([]).open('plain', 'row/1')).toMatchObject({
      stale: false,
    });
    expect(new Vault([]).seal('plain', 'row/1')).toBe('plain');
  });
});
