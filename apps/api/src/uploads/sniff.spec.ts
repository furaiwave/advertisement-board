import { checkLogo, imageSize, sniffLogo } from './sniff';
import { SVG_MAX_BYTES } from './svg';

const bytes = (...b: number[]) => Buffer.from(b);
const text = (s: string) => Buffer.from(s, 'utf8');

describe('sniffLogo', () => {
  it('recognises raster formats by their magic bytes', () => {
    expect(
      sniffLogo(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)),
    ).toBe('png');
    expect(sniffLogo(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpg');
    expect(sniffLogo(text('GIF89a....'))).toBe('gif');
    expect(
      sniffLogo(
        Buffer.concat([text('RIFF'), bytes(0, 0, 0, 0), text('WEBPVP8 ')]),
      ),
    ).toBe('webp');
    expect(
      sniffLogo(Buffer.concat([bytes(0, 0, 0, 0x1c), text('ftypavif')])),
    ).toBe('avif');
    expect(sniffLogo(bytes(0, 0, 1, 0, 1, 0))).toBe('ico');
  });

  it('recognises SVG, with or without an XML declaration or comments', () => {
    expect(
      sniffLogo(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>')),
    ).toBe('svg');
    expect(
      sniffLogo(
        text(
          '\uFEFF<?xml version="1.0"?>\n<!-- logo -->\n<svg viewBox="0 0 1 1"/>',
        ),
      ),
    ).toBe('svg');
  });

  it('rejects anything else, whatever it is called', () => {
    expect(
      sniffLogo(text('<html><script>alert(1)</script></html>')),
    ).toBeNull();
    expect(sniffLogo(text('%PDF-1.7'))).toBeNull();
    expect(sniffLogo(Buffer.alloc(0))).toBeNull();
  });
});

const png = (width: number, height: number) => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'latin1');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
};

describe('checkLogo', () => {
  it('reads pixel sizes from headers', () => {
    expect(imageSize(png(300, 90), 'png')).toEqual({ width: 300, height: 90 });
    const gif = Buffer.concat([
      text('GIF89a'),
      Buffer.from([0x40, 0x01, 0xc8, 0x00]),
    ]);
    expect(imageSize(gif, 'gif')).toEqual({ width: 320, height: 200 });
    // Baseline JPEG: SOI, then a SOF0 frame of 640×480.
    const jpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0,
      0, 0, 0, 0, 0,
    ]);
    expect(imageSize(jpg, 'jpg')).toEqual({ width: 640, height: 480 });
  });

  it('refuses decompression bombs: tiny files that unpack to huge images', () => {
    expect(checkLogo(png(512, 512), 'png', 8192)).toBe('ok');
    expect(checkLogo(png(50_000, 50_000), 'png', 8192)).toBe('too_large');
    expect(checkLogo(png(0, 10), 'png', 8192)).toBe('corrupt');
  });

  it('refuses SVGs with active content or entity bombs', () => {
    const ok = text(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    );
    expect(checkLogo(ok, 'svg', 8192)).toBe('ok');
    for (const bad of [
      '<svg><script>alert(1)</script></svg>',
      '<svg onload="alert(1)"></svg>',
      '<svg><a href="javascript:alert(1)"><rect/></a></svg>',
      '<svg><foreignObject><div/></foreignObject></svg>',
      '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>',
    ])
      expect(checkLogo(text(bad), 'svg', 8192)).toBe('unsafe');
  });

  it('finds the real size behind a small declared one (ICO, AVIF, GIF)', () => {
    const dir = Buffer.alloc(22);
    dir.writeUInt16LE(1, 2);
    dir.writeUInt16LE(1, 4);
    dir[6] = dir[7] = 16;
    dir.writeUInt32LE(22, 18);
    const ico = (side: number) => Buffer.concat([dir, png(side, side)]);
    expect(checkLogo(ico(256), 'ico', 8192)).toBe('ok');
    expect(checkLogo(ico(50_000), 'ico', 8192)).toBe('too_large');

    const ispe = (side: number) => {
      const b = Buffer.alloc(20);
      b.write('ispe', 4);
      b.writeUInt32BE(side, 12);
      b.writeUInt32BE(side, 16);
      return b;
    };
    const avif = Buffer.concat([ispe(8), ispe(60_000)]);
    expect(checkLogo(avif, 'avif', 8192)).toBe('too_large');

    const gif = Buffer.alloc(23);
    gif.write('GIF89a');
    gif.writeUInt16LE(10, 6);
    gif.writeUInt16LE(10, 8);
    gif[13] = 0x2c;
    gif.writeUInt16LE(60_000, 18);
    gif.writeUInt16LE(60_000, 20);
    expect(checkLogo(gif, 'gif', 8192)).toBe('too_large');
  });

  it('refuses script hidden by a namespace prefix or character codes', () => {
    for (const bad of [
      '<svg xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></svg>',
      '<svg><a href="&#106;avascript:alert(1)"/></svg>',
      '<svg><a href="&#x6A;avascript:alert(1)"/></svg>',
    ])
      expect(checkLogo(text(bad), 'svg', 8192)).toBe('unsafe');
  });

  it('refuses SVGs that draw billions of shapes, however they hide it', () => {
    const bomb = (link: (n: number) => string, decoy = '') => {
      let s = '<svg><g id="a0"><rect/></g>';
      for (let i = 1; i < 30; i++)
        s += `<g id="a${i}">${decoy}${link(i - 1)}${link(i - 1)}</g>`;
      return text(`${s}</svg>`);
    };
    const use = (n: number) => `<use href="#a${n}"/>`;
    expect(checkLogo(bomb(use), 'svg', 8192)).toBe('unsafe');
    expect(
      checkLogo(
        bomb((n) => `<rect fill="url(#a${n})"/>`),
        'svg',
        8192,
      ),
    ).toBe('unsafe');
    expect(checkLogo(bomb(use, '<!--</g>-->'), 'svg', 8192)).toBe('unsafe');
    expect(checkLogo(bomb(use, '<![CDATA[</g>]]>'), 'svg', 8192)).toBe(
      'unsafe',
    );
    // An ordinary sprite: one shape used many times.
    const sprite = `<svg><g id="a0"><rect/></g>${use(0).repeat(500)}</svg>`;
    expect(checkLogo(text(sprite), 'svg', 8192)).toBe('ok');
  });

  describe('things hidden inside an SVG', () => {
    const verdict = (s: string) => checkLogo(text(s), 'svg', 8192);
    const image = (mime: string, file: Buffer) =>
      `<image href="data:${mime};base64,${file.toString('base64')}"/>`;
    /** Each shape holds two links to the one before: 2^30 in all. */
    const nested = (tag: string, link: (i: number) => string) =>
      Array.from({ length: 30 }, (_, i) =>
        i === 0
          ? `<${tag} id="p0"><rect/></${tag}>`
          : `<${tag} id="p${i}">${link(i)}${link(i)}</${tag}>`,
      ).join('');

    it('allows ordinary embedded pictures and fonts', () => {
      expect(verdict(`<svg>${image('image/png', png(512, 512))}</svg>`)).toBe(
        'ok',
      );
      const font = 'data:font/woff2;base64,d09GMgAB';
      expect(
        verdict(`<svg><style>@font-face{src:url(${font})}</style></svg>`),
      ).toBe('ok');
    });

    it('refuses giant pictures, many big ones, and SVGs in SVGs', () => {
      const huge = image('image/png', png(50_000, 50_000));
      const big = image('image/png', png(8000, 8000));
      const svg = image('image/svg+xml', text('<svg/>'));
      const coded = huge.replace('data', 'd&#97;ta');
      for (const bad of [huge, big + big, svg, coded])
        expect(verdict(`<svg>${bad}</svg>`)).toBe('unsafe');
      expect(verdict(`<svg>${big}</svg>`)).toBe('ok');
      expect(
        verdict('<svg><style>@import url(data:text/css,a)</style></svg>'),
      ).toBe('unsafe');
    });

    it('follows links made by stylesheets, whichever way they are written', () => {
      const rules = Array.from(
        { length: 30 },
        (_, i) => `.c${i}{fill:url(#p${i - 1})}`,
      ).join('');
      const shapes = nested('pattern', (i) => `<rect class="x c${i}"/>`);
      for (const css of [rules, `<![CDATA[${rules}]]>`])
        expect(verdict(`<svg><style>${css}</style>${shapes}</svg>`)).toBe(
          'unsafe',
        );
      const escaped = nested('g', (i) => `<rect fill="u\\72l(#p${i - 1})"/>`);
      expect(verdict(`<svg>${escaped}</svg>`)).toBe('unsafe');
      expect(
        verdict('<svg><use><set attributeName="href" to="#a"/></use></svg>'),
      ).toBe('unsafe');
    });

    it('allows what drawing programs really write', () => {
      const illustrator = `<svg><!-- Generator --><defs><style>.cls-1{fill:url(#g1);}.cls-2,.cls-3{fill:#fff;}</style>
        <linearGradient id="g1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
        ${'<path class="cls-1" d="M0 0"/>'.repeat(2000)}</svg>`;
      expect(verdict(illustrator)).toBe('ok');
      const inkscape =
        '<svg inkscape:export-filename="C:\\Documents\\a.png"><path d="M0 0"/></svg>';
      expect(verdict(inkscape)).toBe('ok');
    });
  });

  it('checks the worst SVGs quickly', () => {
    const parts = ['<a ', '<!--', '<a "', '<a>', '<a/>', '&#97;', 'data:'];
    parts.push('<style ', 'a{b:url(#a)}', 'data:font/a,', 'url(', 'a,b ');
    parts.push('<a id="x" class="x" href="#x"/>');
    let slowest = 0;
    for (const part of parts)
      for (const head of ['<svg>', '<svg><style>']) {
        const svg = text(head + part.repeat(SVG_MAX_BYTES / part.length - 8));
        const started = performance.now();
        checkLogo(svg, 'svg', 8192);
        slowest = Math.max(slowest, performance.now() - started);
      }
    // It runs on the server's only thread: nobody else is served meanwhile.
    expect(slowest).toBeLessThan(1000);
    expect(checkLogo(Buffer.alloc(SVG_MAX_BYTES + 1), 'svg', 8192)).toBe(
      'unsafe',
    );
  });
});
