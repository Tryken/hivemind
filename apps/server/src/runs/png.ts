import { deflateSync, inflateSync } from 'node:zlib';

/**
 * HIVE-256: minimal PNG resize without a new dependency. Reads 8-bit grey, grey+alpha, RGB and RGBA images
 * (what Playwright writes), not interlaced. Anything else throws; the caller treats the image as missing.
 */
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

export interface RawImage {
  width: number;
  height: number;
  channels: number;
  /** width × height × channels bytes */
  pixels: Buffer;
}

function header(png: Buffer) {
  if (png.length < 33 || !png.subarray(0, 8).equals(SIG)) throw new Error('Kein PNG');
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    depth: png[24]!,
    colorType: png[25]!,
    interlace: png[28]!,
  };
}

export function pngSize(png: Buffer): { width: number; height: number } {
  const { width, height } = header(png);
  return { width, height };
}

export function decodePng(png: Buffer): RawImage {
  const { width, height, depth, colorType, interlace } = header(png);
  const channels = CHANNELS[colorType];
  if (depth !== 8 || !channels || interlace !== 0) throw new Error('PNG-Format wird nicht unterstützt');
  const idat: Buffer[] = [];
  for (let p = 8; p + 12 <= png.length; ) {
    const len = png.readUInt32BE(p);
    const type = png.toString('ascii', p + 4, p + 8);
    if (type === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + len));
    if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG ist unvollständig');
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? pixels[row + i - channels]! : 0;
      const b = y > 0 ? pixels[row - stride + i]! : 0;
      const c = y > 0 && i >= channels ? pixels[row - stride + i - channels]! : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error('PNG-Filter unbekannt');
      pixels[row + i] = (raw[src + i]! + add) & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

export function encodePng(img: RawImage): Buffer {
  const { width, height, channels, pixels } = img;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = ({ 1: 0, 2: 4, 3: 2, 4: 6 } as Record<number, number>)[channels]!;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Longest edge at most `maxEdge`; smaller images stay byte-for-byte as they are. */
export function resizePng(png: Buffer, maxEdge: number): Buffer {
  const size = pngSize(png);
  const longest = Math.max(size.width, size.height);
  if (longest <= maxEdge) return png;
  const img = decodePng(png);
  const scale = maxEdge / longest;
  const nw = Math.max(1, Math.round(img.width * scale));
  const nh = Math.max(1, Math.round(img.height * scale));
  const { channels } = img;
  const out = Buffer.alloc(nw * nh * channels);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * img.height) / nh);
    const y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * img.height) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * img.width) / nw);
      const x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * img.width) / nw));
      for (let c = 0; c < channels; c++) {
        let sum = 0;
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) sum += img.pixels[(sy * img.width + sx) * channels + c]!;
        out[(y * nw + x) * channels + c] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
      }
    }
  }
  return encodePng({ width: nw, height: nh, channels, pixels: out });
}
