import { assertPublicUrl, fetchPublic, isPublicAddress } from './fetch-public';

describe('copying logos from links', () => {
  it('knows the public internet from everything else', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111'])
      expect([ip, isPublicAddress(ip)]).toEqual([ip, true]);
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata: hands out server passwords
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      '2001:db8::1',
      'localhost',
    ])
      expect([ip, isPublicAddress(ip)]).toEqual([ip, false]);
  });

  it('refuses links to our own network, however they are written', () => {
    for (const link of [
      'http://example.com/a.png',
      'https://example.com:8443/a.png',
      'https://user:pw@example.com/a.png',
      'https://127.0.0.1/',
      'https://2130706433/',
      'https://0x7f.1/',
      'https://[::1]/',
      'https://[::ffff:10.0.0.1]/',
      'https://169.254.169.254/latest/meta-data/',
    ])
      expect(() => assertPublicUrl(new URL(link))).toThrow();
    expect(() =>
      assertPublicUrl(new URL('https://example.com/a.png')),
    ).not.toThrow();
  });

  it('checks where a name leads before connecting', async () => {
    await expect(fetchPublic('https://localhost/a.png', 1000)).rejects.toThrow(
      /not a public address/,
    );
  });
});
