/** HIVE-126: PWA share target. The service worker turns the shared POST into GET /teilen?title=&text=&url=&file=1. */
export const SHARE_PATH = '/teilen';
export const SHARE_CACHE = 'hivemind-share';
export const SHARE_FILE_PREFIX = '/__share/file/';

export interface SharedContent {
  title: string;
  text: string;
  files: number;
}

/** Joins text and url (apps often share a link in `url`) and counts the stashed files. */
export function parseShare(search: string): SharedContent {
  const p = new URLSearchParams(search);
  const text = [p.get('text'), p.get('url')].filter((s): s is string => !!s && s.trim() !== '').join('\n\n');
  const files = Math.max(0, Math.min(10, Number(p.get('files') ?? (p.get('file') ? 1 : 0)) || 0));
  return { title: (p.get('title') ?? '').trim(), text, files };
}

/** Reads the images the service worker stashed in the cache and removes them. */
export async function takeSharedFiles(count: number): Promise<File[]> {
  if (count <= 0 || typeof caches === 'undefined') return [];
  const cache = await caches.open(SHARE_CACHE);
  const out: File[] = [];
  for (let i = 0; i < count; i++) {
    const req = `${SHARE_FILE_PREFIX}${i}`;
    const hit = await cache.match(req);
    if (!hit) continue;
    const blob = await hit.blob();
    const name = decodeURIComponent(hit.headers.get('x-file-name') ?? `geteilt-${i + 1}`);
    out.push(new File([blob], name, { type: blob.type }));
    await cache.delete(req);
  }
  return out;
}
