// Rasterises the geometry of public/icon.svg into the PNG icons (no image dependency).
// Run: node apps/web/scripts/make-icons.mjs
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

// Colours mirror icon.svg (accent dark = tokens.json "accent", bars = on-accent).
const BG = [0xff, 0x8a, 0x5c];
const FG = [0x1c, 0x0d, 0x06];
const BARS = [
  [12.5, 12.5, 10, 24],
  [27, 12.5, 10, 16],
  [41.5, 12.5, 10, 20],
];
const SAMPLES = 4;

function inside(px, py, x, y, w, h, r) {
  const dx = Math.max(x + r - px, 0, px - (x + w - r));
  const dy = Math.max(y + r - py, 0, py - (y + h - r));
  return px >= x && px <= x + w && py >= y && py <= y + h && dx * dx + dy * dy <= r * r;
}

function chunk(type, data) {
  const buf = Buffer.alloc(12 + data.length);
  buf.writeUInt32BE(data.length, 0);
  buf.write(type, 4, 'latin1');
  data.copy(buf, 8);
  buf.writeUInt32BE(crc32(buf.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return buf;
}

export function renderPng(size, corner) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let covered = 0;
      let bar = 0;
      for (let u = 0; u < SAMPLES; u++) {
        for (let v = 0; v < SAMPLES; v++) {
          const px = ((i + (u + 0.5) / SAMPLES) * 64) / size;
          const py = ((j + (v + 0.5) / SAMPLES) * 64) / size;
          if (!inside(px, py, 0, 0, 64, 64, corner)) continue;
          covered++;
          if (BARS.some((q) => inside(px, py, q[0], q[1], q[2], q[3], 3))) bar++;
        }
      }
      const k = covered ? bar / covered : 0;
      const o = j * stride + 1 + i * 4;
      for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] + (FG[c] - BG[c]) * k);
      raw[o + 3] = Math.round((255 * covered) / (SAMPLES * SAMPLES));
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head[8] = 8; // bit depth
  head[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = new URL('../public/', import.meta.url);
writeFileSync(new URL('icon-192.png', out), renderPng(192, 14));
writeFileSync(new URL('icon-512.png', out), renderPng(512, 14));
// iOS rounds the touch icon itself and fills transparency with black: full-bleed square.
writeFileSync(new URL('apple-touch-icon.png', out), renderPng(180, 0));
