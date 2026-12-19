import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { RunImage } from '@ab/shared';
import { GithubCiService } from '../github/github-ci.service';
import { MAX_IMAGE_EDGE, MAX_RELOADS, SCREENSHOT_DIR, isScreenshotName } from './context';
import { resizePng } from './png';

/**
 * HIVE-256: reference screenshots of the base branch for the designer (token stays on the server).
 * Images are scaled to MAX_IMAGE_EDGE; get_screenshot reloads are counted per run, here, not in the prompt.
 */
@Injectable()
export class ReferenceScreenshotsService {
  private readonly reloads = new Map<string, number>();

  constructor(private readonly ci: GithubCiService) {}

  private async shas(projectId: string, base: string): Promise<Map<string, string>> {
    const list = (await this.ci.read(projectId, `/contents/${SCREENSHOT_DIR}?ref=${encodeURIComponent(base)}`)) as
      | Array<{ name?: string; sha?: string }>
      | null;
    const out = new Map<string, string>();
    for (const f of Array.isArray(list) ? list : [])
      if (f.name?.endsWith('.png') && f.sha) out.set(f.name.slice(0, -4), f.sha);
    return out;
  }

  private async load(projectId: string, shas: Map<string, string>, name: string): Promise<RunImage | null> {
    const sha = isScreenshotName(name) ? shas.get(name) : undefined;
    if (!sha) return null;
    try {
      const blob = (await this.ci.read(projectId, `/git/blobs/${sha}`)) as { content?: string; encoding?: string } | null;
      if (!blob?.content || blob.encoding !== 'base64') return null;
      const png = resizePng(Buffer.from(blob.content, 'base64'), MAX_IMAGE_EDGE);
      return { name, mediaType: 'image/png', data: png.toString('base64') };
    } catch {
      return null; // unreadable or unsupported image = missing
    }
  }

  /** Images in the order of `names`; names without a usable reference (or an unreachable branch) are `missing`. */
  async forNames(projectId: string, base: string, names: string[]): Promise<{ images: RunImage[]; missing: string[] }> {
    if (!names.length) return { images: [], missing: [] };
    const shas = await this.shas(projectId, base).catch(() => new Map<string, string>());
    const images: RunImage[] = [];
    const missing: string[] = [];
    for (const n of names) {
      const img = await this.load(projectId, shas, n);
      if (img) images.push(img);
      else missing.push(n);
    }
    return { images, missing };
  }

  /** get_screenshot: at most MAX_RELOADS calls per run (the call that exceeds it is rejected). */
  async reload(runId: string, projectId: string, base: string, name: string): Promise<RunImage> {
    const used = (this.reloads.get(runId) ?? 0) + 1;
    if (used > MAX_RELOADS)
      throw new ForbiddenException(`Nachlade-Limit erreicht: höchstens ${MAX_RELOADS} Screenshots pro Lauf mit get_screenshot`);
    this.reloads.set(runId, used);
    const shas = await this.shas(projectId, base).catch(() => new Map<string, string>());
    const img = await this.load(projectId, shas, name);
    if (!img) throw new NotFoundException(`Für „${name}“ gibt es keine Referenz auf ${base}. Arbeite ohne Bild weiter.`);
    return img;
  }

  release(runId: string): void {
    this.reloads.delete(runId);
  }
}
