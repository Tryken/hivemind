import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ticketKey } from '@ab/shared';
import { AttachmentsService, SCREENSHOT_PREFIX } from '../board/attachments.service';
import { DB, type Db } from '../db/db';
import { attachments, projects, tickets } from '../db/schema';
import { GithubCiService } from '../github/github-ci.service';

export const SCREENSHOT_COMMIT = 'Update screenshots';
const MAX_FILES = 30;

interface PushPayload {
  ref?: string;
  after?: string;
  head_commit?: { message?: string } | null;
  repository?: { full_name?: string };
}

/** HIVE-168: PNGs changed by the "Update screenshots" commit become attachments of the ticket (token stays on the server). */
@Injectable()
export class ScreenshotAttachService {
  private readonly log = new Logger('ScreenshotAttach');

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ci: GithubCiService,
    private readonly files: AttachmentsService,
  ) {}

  /** Returns the number of new attachments. Same SHA twice: the file names already exist, nothing is added. */
  async onPush(p: PushPayload): Promise<number> {
    const branch = p.ref?.startsWith('refs/heads/') ? p.ref.slice('refs/heads/'.length) : null;
    const sha = p.after;
    if (!branch || !sha || !/^[0-9a-f]{40}$/.test(sha)) return 0;
    if (!(p.head_commit?.message ?? '').includes(SCREENSHOT_COMMIT)) return 0;
    const repo = p.repository?.full_name;
    if (!repo) return 0;
    const [row] = await this.db
      .select({ t: tickets, key: projects.key })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(and(eq(tickets.branch, branch), eq(projects.githubRepo, repo)));
    if (!row) return 0;
    const key = ticketKey(row.key, row.t.number);
    const commit = (await this.ci.read(row.t.projectId, `/commits/${sha}`)) as {
      files?: Array<{ filename?: string; status?: string; sha?: string }>;
    } | null;
    const changed = (commit?.files ?? [])
      .filter((f) => f.filename?.toLowerCase().endsWith('.png') && (f.status === 'added' || f.status === 'modified') && f.sha)
      .slice(0, MAX_FILES);
    const existing = new Set(
      (await this.db.select({ n: attachments.fileName }).from(attachments).where(eq(attachments.ticketId, row.t.id))).map((a) => a.n),
    );
    let added = 0;
    for (const f of changed) {
      const base = f.filename!.split('/').pop()!;
      const name = `${SCREENSHOT_PREFIX}${sha.slice(0, 7)}-${base}`;
      if (existing.has(name)) continue;
      try {
        const blob = (await this.ci.read(row.t.projectId, `/git/blobs/${f.sha}`)) as { content?: string; encoding?: string } | null;
        if (!blob?.content || blob.encoding !== 'base64') continue;
        await this.files.add(key, { fileName: name, mimeType: 'image/png', data: Buffer.from(blob.content, 'base64') });
        existing.add(name);
        added++;
      } catch (e) {
        this.log.warn(`Screenshot ${name} of ${key} not attached: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (added > 0) await this.files.notifyScreenshots(row.t.id, key, added);
    return added;
  }
}
