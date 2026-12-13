export interface Embedder {
  /** `mode` matters for e5 models (query vs passage prefix); ignored by the hash embedder. */
  embed(text: string, mode?: 'query' | 'passage'): number[] | Promise<number[]>;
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

type Extractor = (
  text: string,
  opts: { pooling: 'mean'; normalize: boolean },
) => Promise<{ data: ArrayLike<number> }>;
export type ExtractorLoader = () => Promise<Extractor>;

/** Loads the local multilingual-e5-small (quantised) from `modelDir`; never touches the network. */
export function transformersLoader(modelDir: string, model = 'multilingual-e5-small'): ExtractorLoader {
  return async () => {
    const spec = '@huggingface/transformers';
    const tf = (await import(/* @vite-ignore */ spec)) as {
      env: { allowRemoteModels: boolean; allowLocalModels: boolean; localModelPath: string };
      pipeline: (task: string, model: string, opts: { dtype: string }) => Promise<Extractor>;
    };
    tf.env.allowRemoteModels = false;
    tf.env.allowLocalModels = true;
    tf.env.localModelPath = modelDir;
    return tf.pipeline('feature-extraction', model, { dtype: 'q8' });
  };
}

/**
 * Neural embedder (multilingual-e5-small, 384 dims). A load failure switches permanently to the hash
 * fallback with a warning, so one process never mixes both vector kinds. Rebuild the docs after a switch.
 */
export class NeuralEmbedder implements Embedder {
  private extractor: Promise<Extractor | null> | null = null;
  private readonly fallback = new HashEmbedder();
  constructor(
    private readonly load: ExtractorLoader,
    private readonly warn: (msg: string) => void = (m) => console.warn(m),
    private readonly loadTimeoutMs = 90_000,
  ) {}

  /** True when the neural model is in use (after the first embed call). */
  async isNeural(): Promise<boolean> {
    return (await this.get()) !== null;
  }

  private get(): Promise<Extractor | null> {
    if (!this.extractor) {
      const started = Date.now();
      let timer: NodeJS.Timeout;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Laden nach ${this.loadTimeoutMs} ms abgebrochen`)), this.loadTimeoutMs);
      });
      this.extractor = Promise.race([this.load(), timeout])
        .then((ex) => {
          this.warn(`Embedding-Modell geladen in ${Date.now() - started} ms`);
          return ex;
        })
        .catch((e: unknown) => {
          this.warn(`Embedding-Modell nicht ladbar, Fallback auf HashEmbedder: ${e instanceof Error ? e.message : String(e)}`);
          return null;
        })
        .finally(() => clearTimeout(timer));
    }
    return this.extractor;
  }

  async embed(text: string, mode: 'query' | 'passage' = 'passage'): Promise<number[]> {
    const ex = await this.get();
    if (!ex) return this.fallback.embed(text);
    const out = await ex(`${mode}: ${text.slice(0, 2000)}`, { pooling: 'mean', normalize: true });
    return Array.from(out.data);
  }
}

export function cosine(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}
