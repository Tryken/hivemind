import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  PayloadTooLargeException,
} from '@nestjs/common';
import { EventsService } from '../events/events.service';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  DESIGN_MAX_FILE_BYTES,
  DESIGN_MAX_SHOT_BYTES,
  DESIGN_MAX_SYNC_BYTES,
  DESIGN_SHOT_TYPES,
  DEFAULT_AGENT_CONFIG,
  mergeAgentConfig,
  isDoneColumn,
  type BoardEvent,
  DesignSyncSchema,
  DesignStandSchema,
  isSafeDesignPath,
  isSafeRef,
  parseDraftName,
  type DesignStand,
  type DesignDraft,
  type DesignList,
  type DesignTokens,
} from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { projects } from '../db/schema';
import { BoardService } from '../board/board.service';
import { DESIGN_FOLDER, GithubRepoReader, RepoReadError, designAccept } from '../github/github-repo-reader';
import { MachinesService } from '../machines/machines.service';
import { safeFileName } from '../board/attachments.service';
import { writeFailure } from '../fs-error';

const IMAGE_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const extOf = (p: string): string => p.slice(p.lastIndexOf('.') + 1).toLowerCase();
const SYNCED = '.synced';
const SYNC_ERROR = '.sync-error';
const STAND = '.stand.json';
const MANIFEST = '.gh-manifest.json';
const AUTO_SYNC_MS = 60_000;

/** HIVE-105: Windows paths compare without case, slash direction or a trailing separator. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const s = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[a-z]:/i.test(s) ? s.toLowerCase() : s;
  };
  return norm(a) === norm(b);
}

export { writeFailure }; // kept here for the existing imports; it lives in ../fs-error so attachments can use it without a cycle

/** Joins `rel` under `root`; throws when the result would leave `root` (defence in depth after the path whitelist). */
export function insideRoot(root: string, rel: string): string {
  if (!isSafeDesignPath(rel)) throw new BadRequestException('Ungültiger Design-Pfad');
  const full = resolve(root, rel);
  /* v8 ignore next -- unreachable after the whitelist, kept as defence in depth */
  if (!full.startsWith(root + sep)) throw new BadRequestException('Ungültiger Design-Pfad');
  return full;
}

/** Replaces `<link rel="stylesheet" href="x.css">` with the file's content, so the sandboxed draft needs no requests. */
export async function inlineStyles(html: string, dir: string, root: string): Promise<string> {
  const re = /<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(re)) {
    out += html.slice(last, m.index);
    last = m.index + m[0].length;
    const href = /\bhref=["']([^"']+)["']/i.exec(m[0])?.[1] ?? '';
    const rel = join(dir, href).split(sep).join('/');
    let css: string | null = null;
    if (!/^[a-z]+:|^\/\//i.test(href) && isSafeDesignPath(rel) && extOf(rel) === 'css') {
      css = await readFile(insideRoot(root, rel), 'utf8').catch(() => null);
    }
    out += css === null ? '' : `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`;
  }
  return out + html.slice(last);
}

@Injectable()
export class DesignService implements OnModuleInit {
  private readonly log = new Logger(DesignService.name);
  /** Last sync failure per project. Kept in memory too: the folder it would be written to may be the very thing that fails. */
  private readonly syncErrors = new Map<string, string>();
  private readonly lastAuto = new Map<string, number>();
  private readonly branchErrors = new Map<string, string>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly board: BoardService,
    private readonly machines: MachinesService,
    private readonly reader: GithubRepoReader,
    @Optional() private readonly events?: EventsService,
  ) {}

  /** HIVE-133: a ticket entering "Fertig" means the reviewer merged into the base branch: read the new state at once. */
  async onEvent(e: BoardEvent): Promise<void> {
    if (e.name !== 'ticket.entered') return;
    try {
      const col = (await this.board.columnsOf(e.data.projectId)).find((c) => c.id === e.data.columnId);
      if (!col || !isDoneColumn(col.name)) return;
      const p = await this.board.projectById(e.data.projectId);
      this.lastAuto.delete(`${p.id}#`);
      await this.autoSync(p, null);
    } catch (err) {
      this.log.warn(`Abgleich nach Merge fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  onModuleInit(): void {
    this.events?.subscribe((e) => void this.onEvent(e));
    this.machines.registerHandler('design.sync', (machineId, params) => this.sync(machineId, params));
    this.machines.registerHandler('design.repos', (machineId) => this.repos(machineId));
    this.machines.registerHandler('design.manifest', (machineId, params) => this.manifest(machineId, params));
    void this.probeDataDir();
  }

  /** Says loudly at start when the data folder is not writable (attachments, design drafts and server runs would all fail). */
  async probeDataDir(): Promise<boolean> {
    const dir = resolve(this.config.dataDir);
    const probe = join(dir, '.write-test');
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(probe, '');
      await rm(probe, { force: true });
      return true;
    } catch (e) {
      this.log.error(`Datenordner nicht beschreibbar: ${writeFailure(e, dir)} Anhänge, Design-Entwürfe und Server-Läufe schlagen fehl.`);
      return false;
    }
  }

  private async recordError(projectId: string, root: string, message: string): Promise<void> {
    this.syncErrors.set(projectId, message);
    await mkdir(root, { recursive: true })
      .then(() => writeFile(join(root, SYNC_ERROR), message))
      .catch(() => undefined); // best effort: the memory copy above is what counts
  }

  private async clearError(projectId: string, root: string): Promise<void> {
    this.syncErrors.delete(projectId);
    await rm(join(root, SYNC_ERROR), { force: true }).catch(() => undefined);
  }

  private async errorOf(projectId: string, root: string): Promise<string | null> {
    return this.syncErrors.get(projectId) ?? (await readFile(join(root, SYNC_ERROR), 'utf8').catch(() => null));
  }

  /** The project of this machine whose repo path matches (HIVE-105: tolerant to Windows spelling). */
  private async projectFor(machineId: string, repoPath: string): Promise<{ id: string }> {
    const rows = await this.db.select({ id: projects.id, repoPath: projects.repoPath }).from(projects).where(eq(projects.machineId, machineId));
    const hit = rows.find((r) => r.repoPath && samePath(r.repoPath, repoPath));
    if (!hit) throw new NotFoundException('Kein Projekt für diesen Rechner und Ordner');
    return { id: hit.id };
  }

  /** HIVE-105, tunnel `design.manifest`: what the server really has (path → sha256), so the app sends exactly the gap. */
  async manifest(machineId: string, params: unknown): Promise<{ files: Record<string, string> }> {
    const repoPath = (params as { repoPath?: unknown } | null)?.repoPath;
    if (typeof repoPath !== 'string' || !repoPath) throw new BadRequestException('repoPath fehlt');
    const root = this.root((await this.projectFor(machineId, repoPath)).id);
    const files: Record<string, string> = {};
    for (const path of await this.listFiles(root)) {
      files[path] = createHash('sha256').update(await readFile(insideRoot(root, path))).digest('hex');
    }
    return { files };
  }

  /** HIVE-105, tunnel `design.repos`: every project of this machine with its repo path and base branch, so the app syncs them all on connect. */
  async repos(machineId: string): Promise<{ repos: { repoPath: string; baseBranch: string }[] }> {
    const rows = await this.db
      .select({ repoPath: projects.repoPath, agentConfig: projects.agentConfig })
      .from(projects)
      .where(eq(projects.machineId, machineId));
    return {
      repos: rows
        .filter((r): r is typeof r & { repoPath: string } => !!r.repoPath)
        .map((r) => ({
          repoPath: r.repoPath,
          baseBranch: mergeAgentConfig(DEFAULT_AGENT_CONFIG, (r.agentConfig ?? {}) as never).baseBranch,
        })),
    };
  }

  /** HIVE-105: sync state of a project's design area (for the connector). */
  async status(projectKey: string): Promise<{ fileCount: number; syncedAt: string | null; syncError: string | null }> {
    const p = await this.board.projectByKey(projectKey);
    const root = this.root(p.id);
    return {
      fileCount: (await this.listFiles(root)).length,
      syncedAt: await readFile(join(root, SYNCED), 'utf8').catch(() => null),
      syncError: await this.errorOf(p.id, root),
    };
  }

  private root = (projectId: string, ref?: string) =>
    ref
      ? resolve(this.config.dataDir, 'design-branches', projectId, ref.replace(/\//g, '__'))
      : resolve(this.config.dataDir, 'design', projectId);

  private checkRef(ref?: string): string | undefined {
    if (ref === undefined || ref === '') return undefined;
    if (!isSafeRef(ref)) throw new BadRequestException('Ungültiger Branch-Name');
    return ref;
  }

  private async readStand(root: string): Promise<DesignStand | null> {
    const raw = await readFile(join(root, STAND), 'utf8').catch(() => null);
    if (!raw) return null;
    try {
      return DesignStandSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  private async writeStand(root: string, stand: DesignStand): Promise<void> {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, STAND), JSON.stringify(stand));
  }

  /**
   * HIVE-133: reads design/ of `ref` (base branch when null) straight from GitHub. Only files whose blob sha changed are
   * downloaded; at most DESIGN_MAX_SYNC_BYTES per run. Throws RepoReadError with a plain sentence.
   */
  async syncFromGithub(project: { id: string; agentConfig: unknown }, ref: string | null): Promise<{ written: number; removed: number; commit: string }> {
    const target = ref ?? mergeAgentConfig(DEFAULT_AGENT_CONFIG, (project.agentConfig ?? {}) as never).baseBranch;
    const root = this.root(project.id, ref ?? undefined);
    const snap = await this.reader.snapshot(project.id, target, DESIGN_FOLDER, designAccept);
    const manifest: Record<string, string> = JSON.parse((await readFile(join(root, MANIFEST), 'utf8').catch(() => '{}')) || '{}');
    const have = new Set(await this.listFiles(root));
    const next: Record<string, string> = {};
    let written = 0;
    let total = 0;
    try {
      for (const f of snap.files) {
        if (manifest[f.path] === f.sha && have.has(f.path)) {
          next[f.path] = f.sha;
          continue;
        }
        total += f.size;
        if (total > DESIGN_MAX_SYNC_BYTES) throw new RepoReadError('Der Stand ist zu groß für einen Abgleich, der nächste Abgleich lädt den Rest');
        const data = await this.reader.blob(project.id, f.sha, DESIGN_MAX_FILE_BYTES);
        const full = insideRoot(root, f.path);
        await mkdir(dirname(full), { recursive: true });
        await writeFile(full, data);
        next[f.path] = f.sha;
        written++;
      }
    } finally {
      // keep what was fetched so a partial run is continued, not repeated
      await mkdir(root, { recursive: true });
      await writeFile(join(root, MANIFEST), JSON.stringify({ ...manifest, ...next }));
    }
    const keep = new Set(snap.files.map((f) => f.path));
    let removed = 0;
    for (const existing of have) {
      if (keep.has(existing)) continue;
      await rm(insideRoot(root, existing), { force: true });
      removed++;
    }
    await writeFile(join(root, MANIFEST), JSON.stringify(next));
    await writeFile(join(root, SYNCED), new Date().toISOString());
    const prev = await this.readStand(root);
    await this.writeStand(root, {
      source: 'github',
      ref: target,
      commit: snap.commit,
      fallbackReason: null,
      ...(ref === null && prev?.machineDiffers !== undefined ? { machineDiffers: prev.machineDiffers } : {}),
    });
    return { written, removed, commit: snap.commit };
  }

  /** At most one automatic GitHub comparison per project and ref per minute; a failure only switches the stand to the machine. */
  private async autoSync(p: { id: string; agentConfig: unknown }, ref: string | null): Promise<void> {
    const key = `${p.id}#${ref ?? ''}`;
    const last = this.lastAuto.get(key) ?? 0;
    if (Date.now() - last < AUTO_SYNC_MS) return;
    this.lastAuto.set(key, Date.now());
    try {
      await this.syncFromGithub(p, ref);
    } catch (e) {
      const reason = e instanceof RepoReadError ? e.message : 'GitHub konnte nicht gelesen werden';
      if (!(e instanceof RepoReadError)) this.log.warn(`GitHub-Abgleich fehlgeschlagen: ${writeFailure(e, this.config.dataDir)}`);
      if (ref === null) {
        const root = this.root(p.id);
        const old = await this.readStand(root);
        await this.writeStand(root, { source: 'machine', ref: old?.ref ?? null, commit: old?.commit ?? null, fallbackReason: reason }).catch(
          () => undefined, // best effort: a failing disk is reported by the sync error, not here
        );
      } else {
        this.branchErrors.set(key, reason);
      }
    }
  }
  private shotsRoot = (projectId: string) => resolve(this.config.dataDir, 'design-shots', projectId);

  /** Tunnel `design.sync`: only a machine may write, and only to the project it is assigned to with that repo path. */
  async sync(machineId: string, params: unknown): Promise<{ written: number; removed: number }> {
    const parsed = DesignSyncSchema.safeParse(params);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    const { repoPath, files, present } = parsed.data;
    const project = await this.projectFor(machineId, repoPath);

    const root = this.root(project.id);
    // HIVE-133: while GitHub delivers the state, the machine is only the fallback and must not overwrite it
    const stand = await this.readStand(root);
    if (stand?.source === 'github') {
      // not silent: the notice in the UI tells when the machine's base branch is not what GitHub has
      const have = await this.listFiles(root);
      const present_ = new Set(present);
      const differs = files.length + have.filter((f) => !present_.has(f)).length;
      await this.writeStand(root, { ...stand, machineDiffers: differs }).catch(() => undefined);
      return { written: 0, removed: 0 };
    }
    const decoded = files.map((f) => ({ path: f.path, data: Buffer.from(f.data, f.encoding) }));
    let total = 0;
    for (const f of decoded) {
      if (f.data.length > DESIGN_MAX_FILE_BYTES) throw new PayloadTooLargeException(`Datei zu groß: ${f.path}`);
      total += f.data.length;
    }
    if (total > DESIGN_MAX_SYNC_BYTES) throw new PayloadTooLargeException('Sync-Paket zu groß');
    // validate every target before the first write
    const targets = decoded.map((f) => ({ full: insideRoot(root, f.path), data: f.data }));
    let removed = 0;
    try {
      for (const t of targets) {
        await mkdir(dirname(t.full), { recursive: true });
        await writeFile(t.full, t.data);
      }
      const keep = new Set(present);
      for (const existing of await this.listFiles(root)) {
        if (keep.has(existing)) continue;
        await rm(insideRoot(root, existing), { force: true });
        removed++;
      }
      await mkdir(root, { recursive: true });
      await writeFile(join(root, SYNCED), new Date().toISOString());
    } catch (e) {
      // the app only logs this; the design page shows it, so a failing server disk is not silent any more
      const message = writeFailure(e, this.config.dataDir);
      await this.recordError(project.id, root, message);
      throw new InternalServerErrorException(message);
    }
    await this.clearError(project.id, root);
    return { written: targets.length, removed };
  }

  /** HIVE-105 „Jetzt abgleichen“: asks the project's app to run the design sync (force); the reason of a failure stays visible. */
  async syncNow(projectKey: string): Promise<{ ok: boolean; error: string | null }> {
    const p = await this.board.projectByKey(projectKey);
    const root = this.root(p.id);
    const fail = async (error: string) => {
      await this.recordError(p.id, root, error);
      return { ok: false, error };
    };
    // HIVE-133: GitHub first, the machine only as fallback (reason stays visible in the stand line)
    let reason: string;
    try {
      await this.syncFromGithub(p, null);
      this.lastAuto.set(`${p.id}#`, Date.now());
      await this.clearError(p.id, root);
      return { ok: true, error: null };
    } catch (e) {
      reason = e instanceof RepoReadError ? e.message : 'GitHub konnte nicht gelesen werden';
    }
    const old = await this.readStand(root);
    await this.writeStand(root, { source: 'machine', ref: old?.ref ?? null, commit: old?.commit ?? null, fallbackReason: reason }).catch(
      () => undefined,
    );
    if (!p.machineId || !p.repoPath) return fail('Dem Projekt ist kein Rechner mit Ordner zugeordnet');
    if (!this.machines.hub.isOnline(p.machineId)) return fail('Der Rechner des Projekts ist offline');
    const baseBranch = mergeAgentConfig(DEFAULT_AGENT_CONFIG, (p.agentConfig ?? {}) as never).baseBranch;
    try {
      await this.machines.hub.call(p.machineId, 'design.collect', { repoPath: p.repoPath, baseBranch, force: true }, 120_000);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, SYNCED), new Date().toISOString());
      await this.clearError(p.id, root);
      return { ok: true, error: null };
    } catch (e) {
      return fail(writeFailure(e, this.config.dataDir));
    }
  }

  private async listFiles(root: string, rel = ''): Promise<string[]> {
    const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...(await this.listFiles(root, p)));
      else if (isSafeDesignPath(p)) out.push(p);
    }
    return out;
  }

  async list(projectKey: string, refParam?: string): Promise<DesignList> {
    const ref = this.checkRef(refParam) ?? null;
    const p = await this.board.projectByKey(projectKey);
    await this.autoSync(p, ref);
    const root = this.root(p.id, ref ?? undefined);
    const files = await this.listFiles(root);
    const syncedAt = await readFile(join(root, SYNCED), 'utf8').catch(() => null);
    const base = `/api/projects/${p.key}/design`;
    const q = ref ? `&ref=${encodeURIComponent(ref)}` : '';
    const drafts: DesignDraft[] = [];
    for (const path of files.filter((f) => extOf(f) === 'html').sort()) {
      const { id, name } = parseDraftName(path);
      const stem = path.replace(/\.html$/i, '');
      const img = files.find((f) => f.startsWith(`${stem}.`) && IMAGE_EXT[extOf(f)]);
      drafts.push({
        id,
        name,
        path,
        previewUrl: img ? `${base}/file?path=${encodeURIComponent(img)}${q}` : null,
        screenshots: await this.shots(p.id, p.key, id),
      });
    }
    const syncError = ref ? (this.branchErrors.get(`${p.id}#${ref}`) ?? null) : await this.errorOf(p.id, root);
    return { drafts, syncedAt, fileCount: files.length, syncError, stand: await this.readStand(root) };
  }

  private async shots(projectId: string, key: string, draftId: string) {
    const dir = join(this.shotsRoot(projectId), draftId);
    const names = await readdir(dir).catch(() => []);
    const out: { name: string; url: string; createdAt: string }[] = [];
    for (const name of names.sort()) {
      const s = await stat(join(dir, name));
      out.push({
        name: name.slice(37),
        url: `/api/projects/${key}/design/${encodeURIComponent(draftId)}/screenshots/${encodeURIComponent(name)}`,
        createdAt: s.mtime.toISOString(),
      });
    }
    return out;
  }

  /** HTML of a draft with local stylesheets inlined; shown in a sandboxed iframe via srcdoc. */
  async draftHtml(projectKey: string, path: string, refParam?: string): Promise<{ html: string }> {
    const p = await this.board.projectByKey(projectKey);
    const root = this.root(p.id, this.checkRef(refParam));
    if (extOf(path) !== 'html') throw new BadRequestException('Nur HTML-Entwürfe');
    const raw = await readFile(insideRoot(root, path), 'utf8').catch(() => {
      throw new NotFoundException('Entwurf nicht gefunden');
    });
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    return { html: await inlineStyles(raw, dir, root) };
  }

  /** Preview images only; anything else is not served raw. */
  async image(projectKey: string, path: string, refParam?: string): Promise<{ stream: ReadStream; mime: string }> {
    const p = await this.board.projectByKey(projectKey);
    const mime = IMAGE_EXT[extOf(path)];
    if (!mime) throw new BadRequestException('Kein Bild');
    const full = insideRoot(this.root(p.id, this.checkRef(refParam)), path);
    await stat(full).catch(() => {
      throw new NotFoundException('Datei nicht gefunden');
    });
    return { stream: createReadStream(full), mime };
  }

  /** Read only: there is no write endpoint for tokens. */
  async tokens(projectKey: string): Promise<DesignTokens> {
    const p = await this.board.projectByKey(projectKey);
    const root = this.root(p.id);
    const read = (f: string) => readFile(join(root, f), 'utf8').catch(() => null);
    return { json: await read('tokens.json'), css: await read('tokens.css') };
  }

  async addScreenshot(
    projectKey: string,
    draftId: string,
    file: { fileName: string; mimeType: string; data: Buffer },
  ): Promise<{ name: string }> {
    const p = await this.board.projectByKey(projectKey);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(draftId) || draftId.includes('..'))
      throw new BadRequestException('Ungültige Kennung');
    if (!(DESIGN_SHOT_TYPES as readonly string[]).includes(file.mimeType))
      throw new BadRequestException('Nur PNG, JPEG oder WebP');
    if (file.data.length > DESIGN_MAX_SHOT_BYTES) throw new PayloadTooLargeException('Datei ist größer als 10 MB');
    const dir = join(this.shotsRoot(p.id), draftId);
    await mkdir(dir, { recursive: true });
    const clean = safeFileName(file.fileName);
    const ext = file.mimeType.split('/')[1]!;
    const name = `${randomUUID()}-${IMAGE_EXT[extOf(clean)] ? clean : `${clean}.${ext}`}`;
    await writeFile(join(dir, name), file.data);
    return { name };
  }

  async openScreenshot(projectKey: string, draftId: string, name: string) {
    const p = await this.board.projectByKey(projectKey);
    const mime = IMAGE_EXT[extOf(name)];
    const root = this.shotsRoot(p.id);
    const full = resolve(root, draftId, name);
    if (!mime || !full.startsWith(root + sep) || name.includes('/') || name.includes('\\'))
      throw new NotFoundException('Screenshot nicht gefunden');
    await stat(full).catch(() => {
      throw new NotFoundException('Screenshot nicht gefunden');
    });
    return { stream: createReadStream(full), mime };
  }
}
