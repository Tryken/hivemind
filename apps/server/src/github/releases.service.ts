import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNotNull } from 'drizzle-orm';
import {
  buildChangelog,
  changelogMarkdown,
  type ReleaseStep,
  type ReleasesOverview,
  type ReleaseVersion,
} from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { machines, projects, tickets } from '../db/schema';
import { GithubCiService, INPUT_VALUE_MAX, RELEASE_NAME, type CiActor, type CiRun } from './github-ci.service';

export const RELEASE_BRANCH = 'dev';
export const CI_WORKFLOW = 'CI';
const ACTIVE = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];

interface GhRelease {
  tag_name?: string;
  published_at?: string | null;
  prerelease?: boolean;
  draft?: boolean;
  body?: string | null;
}

/** HIVE-128: changelog from finished tickets, release status and the "Dev-Release erstellen" trigger. Uses only the project's linked GitHub account. */
@Injectable()
export class ReleasesService {
  private readonly log = new Logger('Releases');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly ci: GithubCiService,
  ) {}

  private async project(key: string) {
    const [p] = await this.db.select().from(projects).where(eq(projects.key, key));
    if (!p) throw new BadRequestException(`Projekt ${key} gibt es nicht`);
    return p;
  }

  private actor(projectId: string): CiActor {
    return { role: 'orchestrator', ticketKey: null, projectId };
  }

  private async versions(projectId: string): Promise<ReleaseVersion[]> {
    const body = (await this.ci.read(projectId, '/releases?per_page=30')) as GhRelease[] | null;
    return (Array.isArray(body) ? body : [])
      .filter((r) => !r.draft && typeof r.tag_name === 'string')
      .map((r) => ({
        tag: r.tag_name as string,
        date: r.published_at ?? null,
        prerelease: !!r.prerelease,
        notes: r.body ?? '',
      }));
  }

  private async changelogSince(projectId: string, projectKey: string, since: Date | null) {
    const rows = await this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.projectId, projectId), isNotNull(tickets.doneAt), since ? gt(tickets.doneAt, since) : undefined));
    const all = await this.db.select({ parentId: tickets.parentId }).from(tickets).where(eq(tickets.projectId, projectId));
    const parents = new Set(all.map((r) => r.parentId).filter((x): x is string => !!x));
    return buildChangelog(
      rows
        .sort((a, b) => a.number - b.number)
        .map((r) => ({
          key: `${projectKey}-${r.number}`,
          title: r.title,
          type: r.type === 'bug' ? 'bug' : 'story',
          storyPoints: r.storyPoints,
          umbrella: parents.has(r.id),
        })),
    );
  }

  private ciState(runs: CiRun[]): ReleasesOverview['ci'] {
    const run = runs.find((r) => r.name === CI_WORKFLOW);
    if (!run) return { state: 'unknown', reason: `Auf ${RELEASE_BRANCH} gibt es keinen CI-Lauf` };
    if (ACTIVE.includes(run.status)) return { state: 'running', reason: 'CI läuft noch auf dev' };
    if (run.conclusion === 'success') return { state: 'green', reason: null };
    if (run.conclusion === 'failure') return { state: 'red', reason: `CI auf dev ist rot${run.failedStep ? `: ${run.failedStep}` : ''}` };
    return { state: 'unknown', reason: 'Der CI-Status auf dev ist unklar' };
  }

  private running(runs: CiRun[], lastDate: string | null, lastTag: string | null, appVersions: (string | null)[]): ReleasesOverview['running'] {
    const run = runs.find((r) => r.name === RELEASE_NAME);
    if (!run) return null;
    const active = ACTIVE.includes(run.status);
    const failed = !active && run.conclusion !== null && run.conclusion !== 'success';
    const ok = !active && run.conclusion === 'success';
    const newer = !run.at || !lastDate || run.at >= lastDate;
    const version = lastTag?.replace(/^v/, '') ?? null;
    const serverDone = ok && version === this.config.version;
    const appDone = serverDone && appVersions.includes(version);
    if (!active && !failed && appDone) return null;
    if (!active && !failed && !newer) return null;
    const steps: ReleaseStep[] = [
      { id: 'built', label: 'Gebaut', state: active ? 'active' : failed ? 'failed' : 'done' },
      { id: 'published', label: 'Veröffentlicht', state: ok ? 'done' : 'pending' },
      { id: 'server', label: 'Server aktualisiert', state: serverDone ? 'done' : ok ? 'active' : 'pending' },
      { id: 'app', label: 'App aktualisiert', state: serverDone ? 'active' : 'pending' },
    ];
    return { steps, failed, url: run.url };
  }

  async overview(projectKey: string): Promise<ReleasesOverview> {
    const p = await this.project(projectKey);
    const versions = await this.versions(p.id);
    const last = versions[0] ?? null;
    const changelog = await this.changelogSince(p.id, p.key, last?.date ? new Date(last.date) : null);
    const { runs } = await this.ci.status(this.actor(p.id), RELEASE_BRANCH);
    const ci = this.ciState(runs);
    const apps = await this.db.select({ appVersion: machines.appVersion }).from(machines);
    const running = this.running(runs, last?.date ?? null, last?.tag ?? null, apps.map((m) => m.appVersion));
    const busy = running && !running.failed;
    const blocked: ReleasesOverview['blocked'] = busy
      ? { code: 'ci_running', reason: 'Ein Release läuft bereits' }
      : ci.state === 'green'
        ? null
        : {
            code: ci.state === 'red' ? 'ci_red' : ci.state === 'running' ? 'ci_running' : 'ci_unknown',
            reason: ci.reason as string,
          };
    return { lastTag: last?.tag ?? null, changelog, markdown: changelogMarkdown(changelog), versions, ci, blocked, running };
  }

  /** Needs the explicit confirmation flag; refuses unless CI on dev is green. Starts "Release" with bump=dev and the changelog as notes. */
  async createDev(projectKey: string, confirm: boolean): Promise<{ started: true }> {
    if (confirm !== true) throw new BadRequestException('Bestätige den Dev-Release ausdrücklich');
    const o = await this.overview(projectKey);
    if (o.blocked) throw new ConflictException(o.blocked.reason);
    const p = await this.project(projectKey);
    await this.ci.run(this.actor(p.id), RELEASE_NAME, RELEASE_BRANCH, true, { bump: 'dev', notes: o.markdown.slice(0, INPUT_VALUE_MAX) });
    this.log.log(`Dev-Release gestartet für ${projectKey} (${o.changelog.count} Tickets)`);
    return { started: true };
  }
}
