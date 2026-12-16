// HIVE-154: Diagnose. Vergleicht je fehlgeschlagenem Screenshot-Test erwartetes und tatsächliches Bild
// und gibt Bounding-Box, Zeilenbereiche und Spalten der Abweichung als Annotation aus.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

function decode(file) {
  const b = readFileSync(file);
  let p = 8;
  let w = 0;
  let h = 0;
  let ct = 6;
  const idat = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p);
    const type = b.toString('ascii', p + 4, p + 8);
    const d = b.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      ct = d[9];
    } else if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(w * h * bpp);
  const stride = w * bpp;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let r = v;
      if (f === 1) r = v + a;
      else if (f === 2) r = v + up;
      else if (f === 3) r = v + ((a + up) >> 1);
      else if (f === 4) {
        const pp = a + up - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - up);
        const pc = Math.abs(pp - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c);
      }
      out[y * stride + x] = r & 255;
    }
  }
  return { w, h, bpp, data: out };
}

function walk(dir, acc = []) {
  for (const n of readdirSync(dir)) {
    const f = join(dir, n);
    if (statSync(f).isDirectory()) walk(f, acc);
    else if (n.endsWith('-actual.png')) acc.push(f);
  }
  return acc;
}

let dir = 'test-results';
try {
  statSync(dir);
} catch {
  console.log('kein test-results');
  process.exit(0);
}
for (const actual of walk(dir)) {
  const expected = actual.replace('-actual.png', '-expected.png');
  const a = decode(actual);
  const e = decode(expected);
  if (a.w !== e.w || a.h !== e.h) {
    console.log(`::error::${actual}: Größe ${a.w}x${a.h} statt ${e.w}x${e.h}`);
    continue;
  }
  const rows = new Map();
  let minX = a.w;
  let maxX = 0;
  let count = 0;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const i = (y * a.w + x) * a.bpp;
      let d = 0;
      for (let k = 0; k < 3; k++) d += Math.abs(a.data[i + k] - e.data[i + k]);
      if (d > 12) {
        count++;
        rows.set(y, (rows.get(y) ?? 0) + 1);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
  }
  const ys = [...rows.keys()];
  const ranges = [];
  for (const y of ys) {
    const last = ranges[ranges.length - 1];
    if (last && y - last[1] <= 3) last[1] = y;
    else ranges.push([y, y]);
  }
  console.log(
    `::error::${actual} ${a.w}x${a.h}: ${count} Pixel, x ${minX}-${maxX}, y-Bereiche ${ranges.map((r) => r.join('-')).join(', ')}`,
  );
}
