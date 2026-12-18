import { BadGatewayException, BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { decrypt } from '../common/crypto';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { githubAccounts, projects } from '../db/schema';
import { GithubClient, GithubError, type GithubResponse } from './github.client';

export const CI_NOT_LINKED = 'GitHub nicht angebunden, in den Projekt-Einstellungen Account und Repository wählen';
export const CI_NO_ACTIONS_RIGHT = 'Dem GitHub-Account fehlt das Recht Actions: Schreiben';
export const RERUN_NAME = 'Läufe wiederholen';
export const RELEASE_NAME = 'Release';
export const SCREENSHOT_NAME = 'Update screenshots';
/** The only workflows agents (developer, reviewer, designer) may start. */
export const AGENT_WORKFLOWS = ['Update screenshots', 'CI'];
const INPUT_KEY = /^[A-Za-z0-9_-]{1,40}$/;
const INPUTS_MAX = 10;
/** HIVE-230: the release button sends the changelog as `notes`; 200 chars rejected it (GitHub allows far more). */
export const INPUT_VALUE_MAX = 10_000;
const AGENT_ROLES =['developer', 'reviewer', 'designer'];

/** Who asks: an agent run (role + own ticket) or the orchestrator / Hivemind connector (any branch of the project). */
export interface CiActor {
  role: string;
  ticketKey: string | null;
  projectId: string;
}

export interface CiRun {
  name: string;
  status: string;
  conclusion: string | null;
  at: string | null;
  url: string | null;
  failedStep?: string;
  /** HIVE-217: error messages of the failed jobs (newest red run only) */
  failures?: string[];
  failuresTruncated?: string;
  startedAt?: string;
}

const FAILURES_MAX = 10;
const FAILURE_LEN = 300;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Agents may only touch the branch of their own ticket (`HIVE-12` or `HIVE-12-…`). */
export const ownBranch = (ticketKey: string | null, branch: string): boolean =>
  !!ticketKey && /^HIVE-\d+/.test(branch) && (branch === ticketKey || branch.startsWith(`${ticketKey}-`));

/** The access rule for both tools; throws ForbiddenException with a plain German sentence. */
export function checkCiAccess(actor: CiActor, branch: string, workflow?: { name: string; explicit?: boolean }): void {
  if (actor.role === 'orchestrator') {
    if (workflow && same(workflow.name, RELEASE_NAME) && !workflow.explicit) {
      throw new ForbiddenException('Den Release-Workflow startest du nur auf ausdrückliche Anweisung des Nutzers');
    }
    return;
  }
  if (!AGENT_ROLES.includes(actor.role)) throw new ForbiddenException('Diese Rolle darf keine CI-Werkzeuge nutzen');
  if (!ownBranch(actor.ticketKey, branch)) {
    throw new ForbiddenException('Du darfst nur den Branch deines eigenen Tickets (HIVE-…) ansprechen');
  }
  if (workflow && !AGENT_WORKFLOWS.some((n) => same(n, workflow.name))) {
    throw new ForbiddenException('Du darfst nur „Update screenshots“ und „CI“ starten');
  }
}

/** HIVE-138: CI status and workflow start through the server; the token never leaves it. */
@Injectable()
export class GithubCiService {
  private readonly log = new Logger('GithubCi');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly client: GithubClient,
  ) {}

  /** Latest runs of a branch; failed runs name the failed step. */
  async status(actor: CiActor, branch: string): Promise<{ repo: string; branch: string; runs: CiRun[] }> {
    checkCiAccess(actor, branch);
    const { token, repo } = await this.link(actor.projectId);
    const res = await this.call(() => this.client.get(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=10`, token));
    this.expect(res, 'Die Läufe konnten nicht gelesen werden');
    const list = (res.body as { workflow_runs?: Array<Record<string, unknown>> } | null)?.workflow_runs ?? [];
    const runs: CiRun[] = [];
    let detailed = false;
    for (const r of list) {
      const run: CiRun = {
        name: String(r.name ?? ''),
        status: String(r.status ?? ''),
        conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
        at: typeof r.updated_at === 'string' ? r.updated_at : null,
        url: typeof r.html_url === 'string' ? r.html_url : null,
      };
      if (typeof r.run_started_at === 'string') run.startedAt = r.run_started_at;
      if (run.conclusion === 'failure') {
        // HIVE-217: error messages only for the newest red run, so the answer stays small
        const info = await this.failedStep(repo, token, r.id, !detailed);
        if (info.step !== undefined) run.failedStep = info.step;
        if (info.failures) {
          detailed = true;
          run.failures = info.failures;
          if (info.truncated) run.failuresTruncated = 'Meldungen gekürzt (Anzahl oder Länge begrenzt)';
        }
      }
      runs.push(run);
    }
    return { repo, branch, runs };
  }

  /** Starts a workflow by `workflow_dispatch`, or re-runs the failed jobs of the newest failed run ("Läufe wiederholen"). */
  async run(
    actor: CiActor,
    name: string,
    branch: string,
    explicit = false,
    inputs?: Record<string, string>,
  ): Promise<{ started: string; branch: string }> {
    checkCiAccess(actor, branch, { name, explicit });
    const keys = inputs ? Object.keys(inputs) : [];
    if (inputs) {
      // HIVE-142: inputs are for the orchestrator only; GitHub itself judges names and `choice` values (HTTP 422)
      if (actor.role !== 'orchestrator') throw new ForbiddenException('Eingaben darf nur der Orchestrator mitgeben');
      if (same(name, RERUN_NAME)) throw new BadRequestException('„Läufe wiederholen“ nimmt keine Eingaben');
      const ok =
        keys.length <= INPUTS_MAX &&
        keys.every((k) => INPUT_KEY.test(k) && typeof inputs[k] === 'string' && inputs[k]!.length <= INPUT_VALUE_MAX);
      if (!ok) {
        const bad = keys.filter((k) => !INPUT_KEY.test(k) || typeof inputs[k] !== 'string' || inputs[k]!.length > INPUT_VALUE_MAX);
        throw new BadRequestException(
          `Eingaben${bad.length ? ` (${bad.join(', ')})` : ''}: höchstens ${INPUTS_MAX} Einträge, Namen aus Buchstaben, Ziffern, _ und -, Werte als Text bis ${INPUT_VALUE_MAX} Zeichen`,
        );
      }
    }
    const { token, repo } = await this.link(actor.projectId);
    const shown = keys.length ? ` · Eingaben ${keys.map((k) => `${k}=${inputs![k]}`).join(', ')}` : '';
    this.log.log(`Start: ${actor.role} · ${actor.ticketKey ?? 'ohne Ticket'} · ${name} · ${branch}${shown}`);
    if (same(name, RERUN_NAME)) return this.rerun(actor, repo, token, branch);
    const list = await this.call(() => this.client.get(`/repos/${repo}/actions/workflows?per_page=100`, token));
    this.expect(list, 'Die Workflows konnten nicht gelesen werden');
    const flows = (list.body as { workflows?: Array<{ id?: number; name?: string }> } | null)?.workflows ?? [];
    const flow = flows.find((w) => typeof w.name === 'string' && same(w.name, name));
    if (!flow) throw new NotFoundException(`Workflow „${name}“ gibt es in ${repo} nicht`);
    // HIVE-192: the screenshot workflow always runs from dev with the ticket branch as input; old branches lack the current file (422)
    const fromDev = same(name, SCREENSHOT_NAME);
    const body = fromDev ? { ref: 'dev', inputs: { ...inputs, branch } } : keys.length ? { ref: branch, inputs } : { ref: branch };
    const res = await this.call(() => this.client.post(`/repos/${repo}/actions/workflows/${flow.id}/dispatches`, token, body));
    if (res.status === 403) throw new ForbiddenException(CI_NO_ACTIONS_RIGHT);
    if (res.status === 422 && fromDev) {
      throw new BadGatewayException(
        `„${name}“ lässt sich nicht starten: Der Workflow auf dev braucht den Trigger workflow_dispatch und den Eingabewert branch. Korrekter Aufruf: gh workflow run update-screenshots.yml --ref dev -f branch=${branch}`,
      );
    }
    if (res.status === 422 && keys.length) {
      throw new BadGatewayException(
        `Der Workflow kennt diese Eingabe nicht oder der Wert ist nicht erlaubt: ${keys.join(', ')}. Prüfe Namen und erlaubte Werte im Workflow „${name}“`,
      );
    }
    if (res.status === 422) throw new BadGatewayException(`„${name}“ lässt sich auf ${branch} nicht starten (Branch oder Trigger fehlt)`);
    this.expect(res, 'Der Workflow konnte nicht gestartet werden', 204);
    return { started: name, branch };
  }

  /** HIVE-128: read-only GET against the linked repository (`/repos/<repo>` is prepended); body of a 200 answer. */
  async read(projectId: string, path: string): Promise<unknown> {
    const { token, repo } = await this.link(projectId);
    const res = await this.call(() => this.client.get(`/repos/${repo}${path}`, token));
    this.expect(res, 'GitHub konnte nicht gelesen werden');
    return res.body;
  }

  private async rerun(actor: CiActor, repo: string, token: string, branch: string) {
    const res = await this.call(() => this.client.get(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=10`, token));
    this.expect(res, 'Die Läufe konnten nicht gelesen werden');
    const list = (res.body as { workflow_runs?: Array<{ id?: number; conclusion?: string }> } | null)?.workflow_runs ?? [];
    const failed = list.find((r) => r.conclusion === 'failure');
    if (!failed) throw new NotFoundException(`Auf ${branch} gibt es keinen fehlgeschlagenen Lauf zum Wiederholen`);
    const res2 = await this.call(() => this.client.post(`/repos/${repo}/actions/runs/${failed.id}/rerun-failed-jobs`, token));
    if (res2.status === 403) throw new ForbiddenException(CI_NO_ACTIONS_RIGHT);
    this.expect(res2, 'Der Lauf konnte nicht wiederholt werden', 201);
    return { started: RERUN_NAME, branch };
  }

  private async failedStep(repo: string, token: string, runId: unknown, withFailures = false): Promise<{ step?: string; failures?: string[]; truncated?: boolean }> {
    const res = await this.call(() => this.client.get(`/repos/${repo}/actions/runs/${runId}/jobs`, token));
    if (res.status !== 200) return {};
    const jobs =
      (res.body as { jobs?: Array<{ id?: number; name?: string; conclusion?: string; steps?: Array<{ name?: string; conclusion?: string }> }> } | null)?.jobs ?? [];
    const failed = jobs.filter((j) => j.conclusion === 'failure');
    const job = failed[0];
    if (!job) return {};
    const step = job.steps?.find((s) => s.conclusion === 'failure');
    const out: { step?: string; failures?: string[]; truncated?: boolean } = { step: step?.name ? `${job.name}: ${step.name}` : job.name };
    if (withFailures) Object.assign(out, await this.annotations(repo, token, failed));
    return out;
  }

  /** HIVE-217: error messages (annotations) of the failed jobs, capped in count and length. */
  private async annotations(repo: string, token: string, jobs: Array<{ id?: number; name?: string }>): Promise<{ failures?: string[]; truncated?: boolean }> {
    const lines: string[] = [];
    let truncated = false;
    for (const j of jobs) {
      if (typeof j.id !== 'number') continue;
      const res = await this.call(() => this.client.get(`/repos/${repo}/check-runs/${j.id}/annotations?per_page=${FAILURES_MAX + 1}`, token));
      if (!Array.isArray(res.body)) continue;
      for (const a of res.body as Array<Record<string, unknown>>) {
        if (a.annotation_level !== 'failure') continue;
        if (lines.length >= FAILURES_MAX) {
          truncated = true;
          break;
        }
        let msg = [j.name, `${a.path}:${a.start_line}`, a.title, a.message].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
        if (msg.length > FAILURE_LEN) {
          msg = `${msg.slice(0, FAILURE_LEN)}…`;
          truncated = true;
        }
        lines.push(msg);
      }
    }
    return lines.length ? { failures: lines, ...(truncated ? { truncated } : {}) } : {};
  }

  /** Project → decrypted token and repository; without a linked account the tools are locked. */
  private async link(projectId: string): Promise<{ token: string; repo: string }> {
    const [p] = await this.db.select().from(projects).where(eq(projects.id, projectId));
    if (!p?.githubAccountId || !p.githubRepo) throw new ForbiddenException(CI_NOT_LINKED);
    const [acc] = await this.db.select().from(githubAccounts).where(eq(githubAccounts.id, p.githubAccountId));
    if (!acc) throw new ForbiddenException(CI_NOT_LINKED);
    try {
      return { token: decrypt(acc.tokenEnc, this.config.appSecret), repo: p.githubRepo };
    } catch {
      throw new BadGatewayException('Der gespeicherte Token ist nicht lesbar (APP_SECRET geändert?). Konto neu anlegen');
    }
  }

  private expect(res: GithubResponse, message: string, status = 200): void {
    if (res.status !== status) throw new BadGatewayException(`${message} (GitHub ${res.status})`);
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GithubError) throw new BadGatewayException(e.message);
      throw e;
    }
  }
}
