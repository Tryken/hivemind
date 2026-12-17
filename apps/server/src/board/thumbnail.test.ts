import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { THUMB_MAX_WIDTH, encode, makeThumbnail, pngSize } from './thumbnail';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (t: string, d: Buffer) => {
  const body = Buffer.concat([Buffer.from(t), d]);
  const out = Buffer.alloc(12 + d.length);
  out.writeUInt32BE(d.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), 8 + d.length);
  return out;
};
/** RGB test image with a smooth gradient, filter "sub" on every row */
const png = (w: number, h: number): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    rows[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w * 3; x++) rows[y * (w * 3 + 1) + 1 + x] = (x * 7 + y * 3) & 0xff;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

describe('makeThumbnail', () => {
  it('scales to at most 320 px width and is smaller than the original', () => {
    const src = png(1000, 600);
    const thumb = makeThumbnail(src)!;
    expect(thumb).not.toBeNull();
    const size = pngSize(thumb)!;
    expect(size.width).toBeLessThanOrEqual(THUMB_MAX_WIDTH);
    expect(size).toEqual({ width: 320, height: 192 });
    expect(thumb.length).toBeLessThan(src.length);
  });

  it('handles RGBA noise (own encoder output)', () => {
    const rgba = Buffer.alloc(900 * 500 * 4);
    let seed = 12345;
    for (let i = 0; i < rgba.length; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      rgba[i] = (seed >> 16) & 255;
    }
    expect(makeThumbnail(encode(900, 500, rgba))).not.toBeNull();
  });

  it('returns null for small images and non-PNG data', () => {
    expect(makeThumbnail(png(100, 50))).toBeNull();
    expect(makeThumbnail(Buffer.from('kein bild'))).toBeNull();
    expect(pngSize(Buffer.from('x'))).toBeNull();
  });
});
