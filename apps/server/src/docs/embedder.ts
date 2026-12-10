export interface Embedder {
  embed(text: string): number[];
}
export const EMBEDDER = Symbol('EMBEDDER');

const DIMS = 384;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Local embedding without any external service or model download: hashed word and character-trigram
 * features, L2-normalised. Cheap and deterministic; replaceable behind `Embedder` by a neural model.
 */
export class HashEmbedder implements Embedder {
  embed(text: string): number[] {
    const v = new Array<number>(DIMS).fill(0);
    const words = text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
    for (const w of words) {
      v[hash(`w:${w}`) % DIMS]! += 2;
      const padded = `  ${w} `;
      for (let i = 0; i + 3 <= padded.length; i++) v[hash(`t:${padded.slice(i, i + 3)}`) % DIMS]! += 1;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    return norm === 0 ? v : v.map((x) => x / norm);
  }
}

export function cosine(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}
