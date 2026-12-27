import { loadConfig } from './config';

describe('loadConfig', () => {
  it('refuses a short admin password', () => {
    expect(() => loadConfig({ ADMIN_TOKEN: 'admin' })).toThrow(/at least 16/);
    expect(
      loadConfig({ ADMIN_TOKEN: 'a-long-enough-password' }).adminToken,
    ).toBe('a-long-enough-password');
    expect(loadConfig({ ADMIN_TOKEN: '  ' }).adminToken).toBeNull();
  });

  it('refuses numbers that make no sense instead of running with NaN', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ ORDER_HOLD_MINUTES: '0' })).toThrow(
      /ORDER_HOLD_MINUTES/,
    );
    expect(loadConfig({}).port).toBe(3000);
  });

  it('refuses a guessable admin password and a mistyped PayPal mode', () => {
    expect(() => loadConfig({ ADMIN_TOKEN: 'a'.repeat(20) })).toThrow(/guess/);
    expect(() => loadConfig({ PAYPAL_ENV: 'live' })).toThrow(/PAYPAL_ENV/);
    expect(loadConfig({ PAYPAL_ENV: '' }).paypal).toBeNull();
  });

  it('takes only a real authenticator secret', () => {
    const load = (s: string) => loadConfig({ ADMIN_TOTP_SECRET: s });
    const real = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(() => load('short')).toThrow(/ADMIN_TOTP_SECRET/);
    expect(() => load('0189'.repeat(10))).toThrow(/base32/);
    expect(load(real).adminTotpSecret).toHaveLength(20);
    expect(load('').adminTotpSecret).toBeNull();
  });

  it('takes a password hash, but not a damaged one', () => {
    const hash = `scrypt:17:8:1:${'A'.repeat(22)}:${'A'.repeat(43)}`;
    expect(loadConfig({ ADMIN_TOKEN: hash }).adminToken).toBe(hash);
    expect(() => loadConfig({ ADMIN_TOKEN: hash.slice(0, -9) })).toThrow(
      /damaged/,
    );
  });

  it('takes only full-length data keys', () => {
    const [a, b] = [1, 2].map((n) => Buffer.alloc(32, n).toString('base64url'));
    const keys = (DATA_KEY: string) => loadConfig({ DATA_KEY }).dataKeys;
    expect(keys('')).toEqual([]);
    expect(keys(`${a}, ${b}`)).toEqual([
      Buffer.alloc(32, 1),
      Buffer.alloc(32, 2),
    ]);
    for (const bad of ['secret', a.slice(2), `${a},x`, `${a}!`])
      expect(() => keys(bad)).toThrow(/DATA_KEY/);
  });

  it('trusts no proxy unless told to', () => {
    expect(loadConfig({}).trustProxy).toBe(false);
    expect(() => loadConfig({ TRUST_PROXY: 'true' })).toThrow(/forge/);
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: 'loopback' }).trustProxy).toBe('loopback');
  });
});
