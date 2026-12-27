import { EventEmitter } from 'node:events';
import * as https from 'node:https';
import { Readable } from 'node:stream';
import { fetchPublic } from './fetch-public';

jest.mock('node:https', () => ({
  Agent: jest.fn(),
  get: jest.fn(),
}));

/** Answers each request in turn, and remembers where it went. */
function answers(...list: { status: number; to?: string; body?: string }[]) {
  const asked: string[] = [];
  jest.mocked(https.get).mockImplementation(((
    url: URL,
    _options: unknown,
    done: (res: unknown) => void,
  ) => {
    asked.push(url.href);
    const { status, to, body = '' } = list[asked.length - 1] ?? list.at(-1)!;
    const res = Object.assign(Readable.from([Buffer.from(body)]), {
      statusCode: status,
      headers: { location: to },
    });
    process.nextTick(done, res);
    return new EventEmitter();
  }) as unknown as typeof https.get);
  return asked;
}

describe('following redirects to a logo', () => {
  const START = 'https://example.com/a.png';

  it('follows one to another public site', async () => {
    const asked = answers(
      { status: 302, to: 'https://cdn.example.com/b.png' },
      { status: 200, body: 'logo' },
    );
    expect((await fetchPublic(START, 100)).toString()).toBe('logo');
    expect(asked).toEqual([START, 'https://cdn.example.com/b.png']);
  });

  it('never follows one into our own network', async () => {
    for (const to of [
      'https://127.0.0.1/',
      'https://169.254.169.254/latest/meta-data/',
      'http://example.com/',
      '//10.0.0.1/',
    ]) {
      const asked = answers(
        { status: 302, to },
        { status: 200, body: 'secret' },
      );
      await expect(fetchPublic(START, 100)).rejects.toThrow(
        /Not (https|a public address)/,
      );
      expect(asked).toEqual([START]);
    }
  });

  it('gives up on endless redirects and oversized files', async () => {
    const asked = answers({ status: 302, to: START });
    await expect(fetchPublic(START, 100)).rejects.toThrow(/Too many/);
    expect(asked).toHaveLength(4);
    answers({ status: 200, body: 'x'.repeat(101) });
    await expect(fetchPublic(START, 100)).rejects.toThrow(/Too large/);
  });
});
