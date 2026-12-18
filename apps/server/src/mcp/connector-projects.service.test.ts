import { describe, expect, it, vi } from 'vitest';
import { CREATE_PROJECT_ASK_RULE, ConnectorProjectsService } from './connector-projects.service';

const M1 = '11111111-1111-4111-8111-111111111111';
const ACC = '22222222-2222-4222-8222-222222222222';

function setup(rows: Array<Record<string, unknown>> = []) {
  const db = { select: () => ({ from: () => ({ where: async () => rows }) }) };
  const project = { id: 'p1', key: 'NEW', machineId: null, repoPath: null, githubAccountId: null, githubRepo: null, githubBaseBranch: null };
  const board = {
    createProject: vi.fn(async () => project),
    updateProject: vi.fn(async () => project),
    projectByKey: vi.fn(async () => project),
    listProjects: vi.fn(async () => [project]),
  };
  const github = {
    repoLookup: vi.fn(async (_a: string, repo: string) => ({ exists: repo === 'me/there', defaultBranch: 'trunk' })),
    setProjectLink: vi.fn(async () => ({})),
  };
  const machines = {
    list: vi.fn(async () => [
      { id: M1, name: 'Büro', online: true, revokedAt: null },
      { id: 'm2', name: 'Alt', online: false, revokedAt: null },
      { id: 'm3', name: 'Weg', online: true, revokedAt: new Date() },
    ]),
  };
  const svc = new ConnectorProjectsService(db as never, board as never, github as never, machines as never);
  return { svc, board, github };
}

describe('ConnectorProjectsService', () => {
  it('creates with doc, pause, machine, folder and GitHub link (default branch from repo)', async () => {
    const { svc, board, github } = setup();
    await svc.create({ name: 'Neu', key: 'new', machine: 'büro', repoPath: 'C:/x', description: 'Doku', paused: true, githubAccountId: ACC, githubRepo: 'me/there', maxParallelAgents: 2 });
    expect(board.createProject).toHaveBeenCalledWith(expect.objectContaining({ key: 'NEW', machineId: M1, repoPath: 'C:/x', maxParallelAgents: 2 }));
    expect(board.updateProject).toHaveBeenCalledWith('NEW', { projectDoc: 'Doku', paused: true });
    expect(github.setProjectLink).toHaveBeenCalledWith('NEW', { githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'trunk' });
  });

  it('rejects invalid input per field and writes nothing', async () => {
    const { svc, board } = setup();
    await expect(svc.create({ name: ' ', key: 'NEW' })).rejects.toThrow('Projektnamen');
    await expect(svc.create({ name: 'A'.repeat(81), key: 'NEW' })).rejects.toThrow('80 Zeichen');
    await expect(svc.create({ name: 'A', key: '1x' })).rejects.toThrow('Kürzel');
    await expect(svc.create({ name: 'A', key: 'AB', maxParallelAgents: 9 })).rejects.toThrow('Höchstens 8');
    await expect(svc.create({ name: 'A', key: 'AB', repoPath: 'x'.repeat(501) })).rejects.toThrow('zu lang');
    await expect(svc.create({ name: 'A', key: 'AB', machine: 'Gibtsnicht' })).rejects.toThrow('gibt es nicht');
    await expect(svc.create({ name: 'A', key: 'AB', machine: 'Weg' })).rejects.toThrow('gibt es nicht');
    await expect(svc.create({ name: 'A', key: 'AB', githubRepo: 'nope', githubAccountId: ACC, baseBranch: 'main' })).rejects.toThrow('owner/repo');
    await expect(svc.create({ name: 'A', key: 'AB', githubRepo: 'me/there' })).rejects.toThrow('zusammen');
    await expect(svc.create({ name: 'A', key: 'AB', githubAccountId: ACC })).rejects.toThrow('zusammen');
    await expect(svc.create({ name: 'A', key: 'AB', githubRepo: 'me/gone', githubAccountId: ACC, baseBranch: 'main' })).rejects.toThrow('gibt es im GitHub-Konto nicht');
    expect(board.createProject).not.toHaveBeenCalled();
  });

  it('rejects a folder that is already taken on that machine', async () => {
    const { svc, board } = setup([{ id: 'other', key: 'OLD', repoPath: 'c:\\X\\', machineId: M1 }]);
    await expect(svc.create({ name: 'A', key: 'AB', machine: 'Büro', repoPath: 'C:/x' })).rejects.toThrow('von OLD belegt');
    expect(board.createProject).not.toHaveBeenCalled();
  });

  it('updates fields and validates them', async () => {
    const { svc, board, github } = setup();
    await svc.update('new', { name: 'Anders', description: 'D', runLocation: 'server', paused: false, baseBranch: 'dev' });
    expect(board.updateProject).toHaveBeenCalledWith('NEW', { projectDoc: 'D', runLocation: 'server', paused: false, name: 'Anders' });
    // a branch without account/repo is passed on; the GitHub service rejects the incomplete link
    expect(github.setProjectLink).toHaveBeenCalledWith('NEW', { githubAccountId: null, githubRepo: null, githubBaseBranch: 'dev' });
  });

  it('update: invalid values, empty change, link', async () => {
    const { svc, github } = setup();
    await expect(svc.update('new', { name: '' })).rejects.toThrow();
    await expect(svc.update('new', { maxParallelAgents: 0 })).rejects.toThrow();
    await expect(svc.update('new', { repoPath: 'x'.repeat(501) })).rejects.toThrow();
    await expect(svc.update('new', {})).rejects.toThrow('Nichts zu ändern');
    await svc.update('new', { githubAccountId: ACC, githubRepo: 'me/there', baseBranch: 'main' });
    expect(github.setProjectLink).toHaveBeenCalledWith('NEW', { githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'main' });
  });

  it('ignores projects without folder and the project itself when checking folders', async () => {
    const { svc, board } = setup([{ id: 'n', key: 'NOP', repoPath: null, machineId: M1 }, { id: 'p1', key: 'NEW', repoPath: '/own', machineId: M1 }]);
    await svc.update('new', { machine: 'Büro', repoPath: '/own' });
    expect(board.updateProject).toHaveBeenCalled();
  });

  it('update: folder clash with another project', async () => {
    const { svc } = setup([{ id: 'other', key: 'OLD', repoPath: '/a/b', machineId: M1 }]);
    await expect(svc.update('new', { machine: 'Büro', repoPath: '/a/b/' })).rejects.toThrow('belegt');
  });

  it('setupInfo: repo exists, online machines, used folders (fake data)', async () => {
    const { svc } = setup([{ id: 'x', key: 'OLD', repoPath: '/a', machineId: M1 }]);
    const info = await svc.setupInfo({ githubAccountId: ACC, githubRepo: 'me/there' });
    expect(info.repo).toEqual({ fullName: 'me/there', exists: true, defaultBranch: 'trunk' });
    expect(info.machines).toEqual([{ name: 'Büro', usedFolders: [{ path: '/a', project: 'OLD' }] }]);
    expect((await svc.setupInfo({ githubAccountId: ACC, githubRepo: 'me/gone' })).repo?.exists).toBe(false);
    expect((await svc.setupInfo({})).repo).toBeNull();
    expect((await svc.setupInfo({ githubAccountId: ACC })).repo).toBeNull();
    expect((await svc.setupInfo({ githubRepo: 'me/there' })).repo).toBeNull();
  });

  it('tool description carries the asking rule', () => {
    for (const w of ['zuerst den Nutzer', 'Ordner', 'Basis-Branch', 'Agenten', 'Budget', 'legt kein Git-Repository an']) {
      expect(CREATE_PROJECT_ASK_RULE).toContain(w);
    }
    expect(CREATE_PROJECT_ASK_RULE).not.toContain('öffentlich');
    expect(CREATE_PROJECT_ASK_RULE).not.toContain('Öffentlich');
  });

  it('update keeps existing link values; create falls back when the list lacks the project', async () => {
    const { svc, board, github } = setup();
    const linked = { id: 'p1', key: 'NEW', machineId: M1, repoPath: '/q', githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'old' };
    board.projectByKey.mockResolvedValueOnce(linked as never);
    await svc.update('new', { baseBranch: 'dev' });
    expect(github.setProjectLink).toHaveBeenLastCalledWith('NEW', { githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'dev' });
    board.projectByKey.mockResolvedValueOnce(linked as never);
    await svc.update('new', { githubRepo: 'me/there' });
    expect(github.setProjectLink).toHaveBeenLastCalledWith('NEW', { githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'old' });
    board.projectByKey.mockResolvedValueOnce({ ...linked, githubBaseBranch: null } as never);
    await svc.update('new', { githubRepo: 'me/there' });
    expect(github.setProjectLink).toHaveBeenLastCalledWith('NEW', { githubAccountId: ACC, githubRepo: 'me/there', githubBaseBranch: 'trunk' });
    board.projectByKey.mockResolvedValueOnce(linked as never);
    await svc.update('new', { name: 'N' });
    await svc.create({ name: 'A', key: 'AB', repoPath: '/no-machine' });
    await svc.update('new', { repoPath: '/no-machine' });
    await svc.update('new', { machine: null, repoPath: null });
    board.listProjects.mockResolvedValueOnce([]);
    expect((await svc.create({ name: 'A', key: 'AB' })).key).toBe('NEW');
  });

  it('update: machine by name or cleared, existing link values are kept', async () => {
    const { svc, board, github } = setup();
    await svc.update('new', { machine: 'Büro', repoPath: '/z' });
    expect(board.updateProject).toHaveBeenCalledWith('NEW', { machineId: M1, repoPath: '/z' });
    await svc.update('new', { machine: null });
    expect(board.updateProject).toHaveBeenCalledWith('NEW', { machineId: null });
    await svc.update('new', { baseBranch: 'x' });
    expect(github.setProjectLink).toHaveBeenLastCalledWith('NEW', { githubAccountId: null, githubRepo: null, githubBaseBranch: 'x' });
  });
});
