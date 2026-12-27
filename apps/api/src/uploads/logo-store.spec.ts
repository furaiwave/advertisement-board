import { HttpException } from '@nestjs/common';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../config';
import { CLIENT_DAILY_BYTES, LogoStore } from './logo-store';
import type { UploadsJanitor } from './uploads.janitor';

const DAY = 24 * 60 * 60_000;
const png = Buffer.alloc(10 * 1024 * 1024);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
png.writeUInt32BE(13, 8);
png.write('IHDR', 12, 'latin1');
png.writeUInt32BE(16, 16);
png.writeUInt32BE(16, 20);

const codeOf = (err: unknown) =>
  ((err as HttpException).getResponse() as { code: string }).code;

describe('LogoStore', () => {
  let dir: string;
  let logos: LogoStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'logos-'));
    logos = new LogoStore(
      { uploadsDir: dir } as AppConfig,
      { reserve: () => true } as unknown as UploadsJanitor,
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lets one visitor store only so much a day, and leaves others alone', () => {
    const files = Math.floor(CLIENT_DAILY_BYTES / png.length);
    const save = (who: string | null, now = 0) => {
      try {
        return logos.save(png, who, now) && 'ok';
      } catch (err) {
        return codeOf(err);
      }
    };
    for (let i = 0; i < files; i++) expect(save('a')).toBe('ok');
    expect(save('a')).toBe('UPLOAD_DAILY_LIMIT');
    expect(readdirSync(dir)).toHaveLength(files);
    expect(save('b')).toBe('ok');
    expect(save(null)).toBe('ok');
    expect(save('a', DAY)).toBe('ok');
  });

  it('answers the same for every bad link, and for an upload that is gone', async () => {
    const refused = (url: string) => logos.keep(url, 'a').catch(codeOf);
    expect(await refused('https://127.0.0.1/a.png')).toBe('LOGO_LINK');
    expect(await refused('https://localhost/a.png')).toBe('LOGO_LINK');
    expect(await refused(`/api/uploads/${crypto.randomUUID()}.png`)).toBe(
      'UPLOAD_GONE',
    );
  });
});
