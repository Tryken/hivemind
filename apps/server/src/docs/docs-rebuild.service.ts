import { Injectable, Logger, Optional } from '@nestjs/common';
import { GithubRepoReader, RepoReadError } from '../github/github-repo-reader';
import { DEFAULT_AGENT_CONFIG, DocsCollectResultSchema, isSafeDesignPath, mergeAgentConfig, type DocsRebuildState } from '@ab/shared';
import { BoardService } from '../board/board.service';
import { MachinesService } from '../machines/machines.service';
import { DocsService } from './docs.service';
import { TicketDocService } from './ticket-doc.service';

export type RebuildState = DocsRebuildState;

const BATCH = 20;
const DOC_MAX_FILE_BYTES = 400_000;
const DOC_MAX_FILES = 300;
/** markdown only, same path rules as design files (no `..`, absolute, backslash) */
export const isDocPath = (rel: string): boolean => /\.md$/i.test(rel) && isSafeDesignPath(rel);
export const RESOLVE_WAIT_MS = 5000;
const MAX_WAIT_MS = 60 * 60_000;

/** HIVE-58: runs the one-off docs backfill in the background, one run per project, progress in memory. */
@Injectable()
export class DocsRebuildService {
  private readonly log = new Logger(DocsRebuildService.name);
  private readonly states = new Map<string, RebuildState>();
  /** tests shorten the wait for an offline machine */
  waitMs = RESOLVE_WAIT_MS;

  constructor(
    private readonly tickets: TicketDocService,
    private readonly docs: DocsService,
    private readonly board: BoardService,
    private readonly machines: MachinesService,
    @Optional() private readonly reader?: GithubRepoReader,
  ) {}

  /** HIVE-133: markdown of docs/ and documentation/ straight from GitHub (base branch). Throws RepoReadError. */
  async collectFromGithub(
    projectId: string,
    baseBranch: string,
  ): Promise<{ commit: string; files: { path: string; content: string }[] }> {
    if (!this.reader) throw new RepoReadError('GitHub-Leser nicht verfügbar');
    const files: { path: string; content: string }[] = [];
    let commit = '';
    for (const folder of ['docs/', 'documentation/']) {
      const snap = await this.reader.snapshot(projectId, baseBranch, folder, isDocPath, DOC_MAX_FILE_BYTES, DOC_MAX_FILES);
      commit = snap.commit;
      for (const f of snap.files) {
        if (files.length >= DOC_MAX_FILES) break;
        const data = await this.reader.blob(projectId, f.sha, DOC_MAX_FILE_BYTES);
        files.push({ path: `${folder}${f.path}`, content: data.toString('utf8') });
      }
    }
    return { commit, files };
  }

  state(projectId: string): RebuildState {
    return this.states.get(projectId) ?? { status: 'idle', done: 0, total: 0, repo: { status: 'idle', done: 0, total: 0 } };
  }

  start(projectId: string): RebuildState {
    const current = this.state(projectId);
    if (current.status === 'running') return current;
    const s: RebuildState = { status: 'running', done: 0, total: 0, repo: { status: 'idle', done: 0, total: 0 } };
    this.states.set(projectId, s);
    void this.run(projectId, s).then(
      () => {
        s.status = 'done';
      },
      (e: unknown) => {
        s.status = 'failed';
        s.error = e instanceof Error ? e.message : String(e);
        this.log.error(`Doku-Neuaufbau fehlgeschlagen (Projekt ${projectId}): ${s.error}`);
      },
    );
    return s;
  }

  private async run(projectId: string, s: RebuildState): Promise<void> {
    await this.tickets.rebuild(projectId, (done, total) => {
      s.done = done;
      s.total = total;
    });
    await this.repoDocs(projectId, s);
  }

  /** The repo docs live on the project's machine: the server asks it to read them and indexes the files. */
  private async repoDocs(projectId: string, s: RebuildState): Promise<void> {
    const p = await this.board.projectById(projectId);
    const baseBranch = mergeAgentConfig(DEFAULT_AGENT_CONFIG, (p.agentConfig ?? {}) as never).baseBranch;
    try {
      s.repo.status = 'running';
      const { commit, files } = await this.collectFromGithub(projectId, baseBranch);
      s.repo.total = files.length;
      for (let i = 0; i < files.length; i += BATCH) {
        await this.docs.index(projectId, files.slice(i, i + BATCH));
        s.repo.done = Math.min(files.length, i + BATCH);
        await new Promise((r) => setImmediate(r));
      }
      s.repo.status = 'done';
      s.repo.source = 'github';
      s.repo.ref = baseBranch;
      s.repo.commit = commit;
      return;
    } catch (e) {
      // GitHub failed (limit, network, no token/repo): the machine is the fallback
      const reason = e instanceof RepoReadError ? e.message : 'GitHub konnte nicht gelesen werden';
      if (!(e instanceof RepoReadError)) this.log.warn(`GitHub-Lesen der Doku fehlgeschlagen (Projekt ${projectId})`);
      s.repo.fallbackReason = reason;
      s.repo.done = 0;
      s.repo.total = 0;
    }
    if (!p.machineId || !p.repoPath) {
      s.repo.status = 'skipped';
      return;
    }
    s.repo.source = 'machine';
    s.repo.status = 'waiting';
    let waited = 0;
    while (!this.machines.hub.isOnline(p.machineId)) {
      if (waited >= MAX_WAIT_MS) throw new Error('Der Rechner des Projekts ist offline, Repo-Doku nicht gelesen');
      await new Promise((r) => setTimeout(r, this.waitMs));
      waited += this.waitMs;
    }
    s.repo.status = 'running';
    try {
      const raw = await this.machines.hub.call(
        p.machineId,
        'docs.collect',
        { repoPath: p.repoPath, baseBranch, force: true },
        120_000,
      );
      const { files } = DocsCollectResultSchema.parse(raw);
      s.repo.total = files.length;
      for (let i = 0; i < files.length; i += BATCH) {
        await this.docs.index(projectId, files.slice(i, i + BATCH));
        s.repo.done = Math.min(files.length, i + BATCH);
        await new Promise((r) => setImmediate(r));
      }
      s.repo.status = 'done';
    } catch (e) {
      s.repo.status = 'failed';
      throw e;
    }
  }
}
