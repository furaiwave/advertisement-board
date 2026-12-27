import type { LogoExtension } from '../shared';
import { safeSvg } from './svg';

const startsWith = (buf: Buffer, bytes: readonly number[], at = 0): boolean =>
  buf.length >= at + bytes.length && bytes.every((b, i) => buf[at + i] === b);

const ascii = (buf: Buffer, from: number, to: number): string =>
  buf.subarray(from, to).toString('latin1');

/**
 * The logo's real type, read from its first bytes. The file name and the browser's
 * Content-Type are ignored: they are whatever the uploader says.
 */
export function sniffLogo(buf: Buffer): LogoExtension | null {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpg';
  if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a')
    return 'gif';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP')
    return 'webp';
  if (
    ascii(buf, 4, 8) === 'ftyp' &&
    ['avif', 'avis'].includes(ascii(buf, 8, 12))
  )
    return 'avif';
  if (startsWith(buf, [0x42, 0x4d]) && buf.length > 26) return 'bmp';
  if (startsWith(buf, [0x00, 0x00, 0x01, 0x00])) return 'ico';

  // SVG is text: an <svg> root, after an optional BOM, XML declaration, comments or doctype.
  const head = buf
    .subarray(0, 4096)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  const root = head.replace(
    /^\s*(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*/i,
    '',
  );
  if (/^<svg[\s>]/i.test(root)) return 'svg';
  return null;
}

export const CONTENT_TYPES: Record<LogoExtension, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

/** Width and height from the file's header, or null if the header doesn't make sense. */
export function imageSize(
  buf: Buffer,
  ext: LogoExtension,
): { width: number; height: number } | null {
  try {
    switch (ext) {
      case 'png':
        return ascii(buf, 12, 16) === 'IHDR'
          ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
          : null;
      case 'gif':
        return gifSize(buf);
      case 'bmp':
        return {
          width: Math.abs(buf.readInt32LE(18)),
          height: Math.abs(buf.readInt32LE(22)),
        };
      case 'webp':
        return webpSize(buf);
      case 'jpg':
        return jpegSize(buf);
      case 'avif':
        return avifSize(buf);
      case 'ico':
        return icoSize(buf);
      case 'svg':
        return null; // vector: no pixel size
    }
  } catch {
    return null; // header shorter than it claims
  }
}

type Size = { width: number; height: number };
const larger = (a: Size | null, b: Size): Size => ({
  width: Math.max(a?.width ?? 0, b.width),
  height: Math.max(a?.height ?? 0, b.height),
});

/** The canvas or the first frame, whichever is larger: browsers grow the canvas to fit the frame. */
function gifSize(buf: Buffer): Size {
  const screen = { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  const flags = buf[10] ?? 0;
  let i = 13 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  while (buf[i] === 0x21) {
    i += 2; // extension: skip its data blocks
    while (buf[i]) i += buf[i] + 1;
    i++;
  }
  if (buf[i] !== 0x2c || i + 9 > buf.length) return screen;
  return larger(screen, {
    width: buf.readUInt16LE(i + 1) + buf.readUInt16LE(i + 5),
    height: buf.readUInt16LE(i + 3) + buf.readUInt16LE(i + 7),
  });
}

/** The largest size the file declares: a small thumbnail may come before a huge main image. */
function avifSize(buf: Buffer): Size | null {
  let size: Size | null = null;
  for (
    let at = buf.indexOf('ispe', 0, 'latin1');
    at >= 0 && at + 16 <= buf.length;
    at = buf.indexOf('ispe', at + 4, 'latin1')
  )
    size = larger(size, {
      width: buf.readUInt32BE(at + 8),
      height: buf.readUInt32BE(at + 12),
    });
  return size;
}

/** The largest icon inside. The directory says at most 256, but the PNG or BMP it points to may not agree. */
function icoSize(buf: Buffer): Size | null {
  let size: Size | null = null;
  for (let n = 0; n < buf.readUInt16LE(4); n++) {
    const entry = 6 + n * 16;
    const icon = buf.subarray(buf.readUInt32LE(entry + 12));
    size = larger(
      size,
      icon[0] === 0x89
        ? { width: icon.readUInt32BE(16), height: icon.readUInt32BE(20) }
        : {
            width: Math.abs(icon.readInt32LE(4)),
            height: Math.abs(icon.readInt32LE(8)) / 2, // colour and mask, stacked
          },
    );
  }
  return size;
}

function webpSize(buf: Buffer): { width: number; height: number } | null {
  const chunk = ascii(buf, 12, 16);
  if (chunk === 'VP8 ')
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X')
    return {
      width: 1 + buf.readUIntLE(24, 3),
      height: 1 + buf.readUIntLE(27, 3),
    };
  return null;
}

function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    // Start-of-frame markers carry the size (C4 = Huffman table, C8 = reserved, CC = arithmetic coding).
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    )
      return {
        height: buf.readUInt16BE(i + 5),
        width: buf.readUInt16BE(i + 7),
      };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      i += 2; // markers without a length
      continue;
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

export type LogoCheck = 'ok' | 'too_large' | 'unsafe' | 'corrupt';

/** Whether a sniffed logo may be stored: sane pixel size for rasters, no active content in SVG. */
export function checkLogo(
  buf: Buffer,
  ext: LogoExtension,
  maxSide: number,
): LogoCheck {
  if (ext === 'svg')
    return safeSvg(buf, maxSide * maxSide, (file) => {
      const inner = sniffLogo(file);
      if (!inner) return 0; // a font, or nothing a browser would draw
      if (inner === 'svg' || checkLogo(file, inner, maxSide) !== 'ok')
        return null;
      const { width, height } = imageSize(file, inner)!;
      return width * height;
    })
      ? 'ok'
      : 'unsafe';
  const size = imageSize(buf, ext);
  if (!size || size.width === 0 || size.height === 0) return 'corrupt';
  return size.width > maxSide || size.height > maxSide ? 'too_large' : 'ok';
}
