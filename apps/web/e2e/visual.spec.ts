import { expect, test, type Page } from '@playwright/test';
import { configSources, resolveAgentConfig } from '@ab/shared';

const now = '2026-12-01T10:00:00.000Z';
const project = {
  id: 'p1',
  key: 'HIVE',
  name: 'Hivemind',
  paused: false,
  machineId: null,
  repoPath: null,
  maxParallelAgents: 2,
  runLocation: 'machine',
  createdAt: now,
};
const columns = [
  { id: 'c1', projectId: 'p1', name: 'Bereit', position: 0, triggerRole: null },
  { id: 'c2', projectId: 'p1', name: 'In Arbeit', position: 1, triggerRole: 'developer' },
  { id: 'c3', projectId: 'p1', name: 'Fertig', position: 2, triggerRole: null },
];
const ticket = (n: number, columnId: string, title: string) => ({
  id: `t${n}`,
  projectId: 'p1',
  key: `HIVE-${n}`,
  number: n,
  columnId,
  position: n,
  title,
  description: 'Beschreibung des Tickets.',
  priority: 2,
  storyPoints: 3,
  assignedRole: null,
  commentCount: 0,
  tags: [],
  systemTags: [],
  createdAt: now,
  updatedAt: now,
});
const tickets = [ticket(1, 'c1', 'Login prüfen'), ticket(2, 'c2', 'Board gestalten'), ticket(3, 'c3', 'Tokens ergänzen')];

/** Mocks the API; everything unknown answers with an empty list so pages render their empty state. */
async function mockApi(page: Page, opts: { signedIn: boolean; mfa?: boolean }) {
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.route((u) => u.pathname.startsWith('/api/'), (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/auth/status') return json({ setupRequired: false });
    if (path === '/auth/me')
      return opts.signedIn
        ? json({ username: 'sven', totpEnabled: true, role: 'owner' })
        : json({ message: 'Nicht angemeldet' }, 401);
    if (path === '/auth/login') return json({ mfaRequired: opts.mfa ?? false });
    if (path === '/projects') return json([project]);
    if (path === '/projects/HIVE/board') return json({ project, columns, tickets });
    if (path === '/projects/HIVE/settings')
      return json({
        ...project,
        projectDoc: '',
        agentConfig: { effective: resolveAgentConfig(undefined, undefined), sources: configSources(undefined, undefined), file: null },
      });
    if (path === '/projects/HIVE/docs/rebuild')
      return json({ status: 'idle', done: 0, total: 0, repo: { status: 'idle', done: 0, total: 0 } });
    if (path === '/projects/HIVE/model-settings') {
      const role = { model: 'sonnet', modelTiers: [] };
      return json({ consultant: role, developer: role, reviewer: role, designer: role });
    }
    if (path === '/projects/HIVE/agent-settings') {
      const r = (triggerColumn: string | null, runLocation = 'local') => ({ enabled: true, runLocation, triggerColumn, maxTurns: 40, maxTokensPerTicket: 0 });
      return json({
        columns: columns.map((c) => c.name),
        roles: { orchestrator: r(null, 'server'), consultant: r('Neu'), developer: r('Bereit'), reviewer: r('Review'), designer: r('Design') },
      });
    }
    if (path === '/settings') return json({ archiveAfterDays: 14 });
    if (path === '/tickets/HIVE-1') return json({ ticket: tickets[0], comments: [], attachments: [], children: [], parentKey: null, usage: { tokensUsed: 42000, tokenBudget: 100000, agentRole: 'developer', agentStatus: 'running', branch: 'hive-1-login-pruefen' } });
    return json([]);
  });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
}

const shot = (page: Page, name: string) => expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });

test('Login', async ({ page }) => {
  await mockApi(page, { signedIn: false });
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  await shot(page, 'login');
});

test('2FA', async ({ page }) => {
  await mockApi(page, { signedIn: false, mfa: true });
  await page.goto('/login');
  await page.getByLabel('Benutzername').fill('sven');
  await page.getByLabel('Passwort').fill('geheimes-passwort');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByLabel('Sechsstelliger Code')).toBeVisible();
  await shot(page, 'login-2fa');
});

test('Board', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/p/HIVE');
  await expect(page.getByText('Board gestalten')).toBeVisible();
  await shot(page, 'board');
});

test('Einstellungen', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/p/HIVE/settings');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await shot(page, 'settings');
});

test('Rechner', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/machines');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await shot(page, 'machines');
});

test('Ticket-Detail',async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/p/HIVE/t/HIVE-1');
  await expect(page.getByText('Beschreibung des Tickets.').first()).toBeVisible();
  await shot(page, 'ticket-detail');
});
