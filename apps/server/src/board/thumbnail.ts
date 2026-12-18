import { deflateSync, inflateSync } from 'node:zlib';

/** HIVE-179: thumbnails are at most this wide */
export const THUMB_MAX_WIDTH = 320;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer): number => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
};

/** Reads width/height of a PNG; null if it is not one. */
export const pngSize = (png: Buffer): { width: number; height: number } | null =>
  png.length >= 24 && png.subarray(0, 8).equals(SIGNATURE)
    ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
    : null;

/** Decodes to RGBA (8 bit). Supports non-interlaced 8-bit PNGs; anything else returns null. */
const decode = (png: Buffer): { width: number; height: number; rgba: Buffer } | null => {
  if (!png.subarray(0, 8).equals(SIGNATURE)) return null;
  let width = 0;
  let height = 0;
  let type = -1;
  let palette = Buffer.alloc(0);
  let trns = Buffer.alloc(0);
  const idat: Buffer[] = [];
  for (let p = 8; p + 8 <= png.length; ) {
    const len = png.readUInt32BE(p);
    const name = png.toString('ascii', p + 4, p + 8);
    const data = png.subarray(p + 8, p + 8 + len);
    if (name === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      type = data[9]!;
      if (data[8] !== 8 || data[12] !== 0) return null;
    } else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    p += 12 + len;
  }
  const ch = CHANNELS[type];
  if (!ch || !width || !height || !idat.length) return null;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = width * ch;
  if (raw.length < (stride + 1) * height) return null;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[dst + x - ch]! : 0;
      const b = y > 0 ? px[dst - stride + x]! : 0;
      const c = x >= ch && y > 0 ? px[dst - stride + x - ch]! : 0;
      let v = raw[src + x]!;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) return null;
      px[dst + x] = v & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (type === 6) px.copy(rgba, o, i * 4, i * 4 + 4);
    else if (type === 2) {
      px.copy(rgba, o, i * 3, i * 3 + 3);
      rgba[o + 3] = 255;
    } else if (type === 0) {
      rgba.fill(px[i]!, o, o + 3);
      rgba[o + 3] = 255;
    } else if (type === 4) {
      rgba.fill(px[i * 2]!, o, o + 3);
      rgba[o + 3] = px[i * 2 + 1]!;
    } else {
      const idx = px[i]!;
      palette.copy(rgba, o, idx * 3, idx * 3 + 3);
      rgba[o + 3] = idx < trns.length ? trns[idx]! : 255;
    }
  }
  return { width, height, rgba };
};

export const encode = (width: number, height: number, rgba: Buffer): Buffer => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

/**
 * Box-filter downscale of a PNG to at most `maxWidth` px. Returns null if the image is not a supported PNG,
 * already small enough, or the result would not be smaller than the original (caller then uses the original).
 */
export const makeThumbnail = (png: Buffer, maxWidth = THUMB_MAX_WIDTH): Buffer | null => {
  const img = decode(png);
  if (!img || img.width <= maxWidth) return null;
  const thumb = scale(img, maxWidth, Math.max(1, Math.round((img.height * maxWidth) / img.width)));
  return thumb.length < png.length ? thumb : null;
};

/** HIVE-241: longest edge limit for served images, and the smallest edge we shrink to */
export const IMAGE_DEFAULT_EDGE = 1024;
const MIN_EDGE = 32;

/**
 * Fits a PNG into `maxEdge` px (longest edge) and `maxBytes`: shrinks by 25 % until it fits.
 * null = not a supported PNG. The original is returned as is when it already fits.
 */
export const fitPng = (png: Buffer, maxEdge: number, maxBytes: number): Buffer | null => {
  const img = decode(png);
  if (!img) return null;
  const longest = Math.max(img.width, img.height);
  let edge = Math.min(maxEdge, longest);
  for (;;) {
    const out =
      edge >= longest
        ? png
        : scale(img, Math.max(1, Math.round((img.width * edge) / longest)), Math.max(1, Math.round((img.height * edge) / longest)));
    if (out.length <= maxBytes || edge <= MIN_EDGE) return out;
    edge = Math.max(MIN_EDGE, Math.floor(edge * 0.75));
  }
};

const scale = (img: { width: number; height: number; rgba: Buffer }, w: number, h: number): Buffer => {
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * img.width + xx) * 4;
          for (let c = 0; c < 4; c++) sum[c]! += img.rgba[i + c]!;
          n++;
        }
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / n);
    }
  }
  return encode(w, h, out);
};
