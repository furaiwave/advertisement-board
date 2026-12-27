import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import { Agent, get } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

/** IPv4 ranges that are not the public internet: our own machine, private networks, cloud metadata… */
const closed = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  closed.addSubnet(net, prefix, 'ipv4');
/** Public IPv6 is 2000::/3; inside it, these wrap an IPv4 address or are not real. */
const open6 = new BlockList();
open6.addSubnet('2000::', 3, 'ipv6');
const closed6 = new BlockList();
closed6.addSubnet('2001::', 23, 'ipv6');
closed6.addSubnet('2001:db8::', 32, 'ipv6');
closed6.addSubnet('2002::', 16, 'ipv6');
closed6.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  switch (isIP(ip)) {
    case 4:
      return !closed.check(ip, 'ipv4');
    case 6:
      return open6.check(ip, 'ipv6') && !closed6.check(ip, 'ipv6');
    default:
      return false;
  }
}

/**
 * DNS for the connection itself. Checking here, not before connecting, leaves no gap in which a
 * name could change from a public address to a private one.
 */
const publicLookup: LookupFunction = (host, options, done) => {
  dnsLookup(host, { ...options, all: true }, (err, found) => {
    const addresses = (found as LookupAddress[] | undefined) ?? [];
    if (err || addresses.length === 0)
      return done(err ?? new Error('No address'), '', 0);
    if (!addresses.every((a) => isPublicAddress(a.address)))
      return done(new Error(`${host} is not a public address`), '', 0);
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
};

/** Only plain https links to public hosts, on the usual port. */
export function assertPublicUrl(url: URL): void {
  if (url.protocol !== 'https:') throw new Error('Not https');
  if (url.port !== '') throw new Error('Unusual port');
  if (url.username || url.password) throw new Error('Has a password');
  // Addresses written out never reach the DNS lookup.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host))
    throw new Error('Not a public address');
}

/** Downloads a file from the public internet, and only from there. */
export async function fetchPublic(
  link: string,
  maxBytes: number,
): Promise<Buffer> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertPublicUrl(url);
    const res = await request(url, signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status !== 200) {
      res.destroy();
      throw new Error(`Answered ${status}`);
    }
    return read(res, maxBytes);
  }
  throw new Error('Too many redirects');
}

const request = (url: URL, signal: AbortSignal): Promise<IncomingMessage> =>
  new Promise((resolve, reject) => {
    get(
      url,
      {
        signal,
        lookup: publicLookup,
        // Its own connection: never one opened elsewhere without the check above.
        agent: new Agent({ keepAlive: false }),
        headers: {
          Accept: 'image/*',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mozilla/5.0 (compatible; LogoFetcher/1.0)',
        },
      },
      resolve,
    ).on('error', reject);
  });

async function read(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Leaving the loop closes the connection.
    if (size > maxBytes) throw new Error('Too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
