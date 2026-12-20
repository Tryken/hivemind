import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mock-api';

/**
 * HIVE-154: resolves when no element changed its scroll size for half a second (late blocks are in, fonts are applied).
 * Every screenshot waits for it, so a block that arrives a moment later cannot shift the picture from run to run.
 */
const settled = (page: Page) =>
  page.waitForFunction(
    () => {
      let size = 0;
      document.querySelectorAll('*').forEach((el) => (size += el.scrollHeight + el.scrollWidth));
      const w = window as unknown as { __size?: number; __same?: number };
      w.__same = w.__size === size ? (w.__same ?? 0) + 1 : 0;
      w.__size = size;
      return w.__same >= 5;
    },
    null,
    { polling: 100 },
  );

const shot = async (page: Page, name: string) => {
  await settled(page);
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
};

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

test.describe('Backlog (HIVE-131)', () => {
  test('Liste mit Auswahlleiste', async ({ page }) => {
    await mockApi(page, { signedIn: true, backlog: true });
    await page.goto('/p/HIVE/backlog');
    await expect(page.getByText('Export als CSV')).toBeVisible();
    await page.getByLabel('HIVE-22 auswählen').check();
    await expect(page.getByText('1 ausgewählt, 0 Punkte')).toBeVisible();
    await shot(page, 'backlog');
  });
  test('Leerzustand', async ({ page }) => {
    await mockApi(page, { signedIn: true, backlog: true, state: 'leer' });
    await page.goto('/p/HIVE/backlog');
    await expect(page.getByText('Der Backlog ist leer')).toBeVisible();
    await shot(page, 'backlog-leer');
  });
  test('Fehlerzustand', async ({ page }) => {
    await mockApi(page, { signedIn: true, backlog: true, state: 'fehler' });
    await page.goto('/p/HIVE/backlog');
    // the error state of the page appears after the query retries (several seconds), not the one of the sidebar
    await expect(page.getByRole('button', { name: /Erneut|Nochmal/ })).toBeVisible({ timeout: 30_000 });
    await shot(page, 'backlog-fehler');
  });
  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
    test('Liste', async ({ page }) => {
      await mockApi(page, { signedIn: true, backlog: true });
      await page.goto('/p/HIVE/backlog');
      await expect(page.getByText('Export als CSV')).toBeVisible();
      await shot(page, 'backlog-handy');
    });
  });
});

for (const theme of ['dark', 'light'] as const) {
  test(`Scrollbalken folgen dem Theme: ${theme} (HIVE-146)`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('ab-theme', t), theme);
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await expect(page.getByText('Board gestalten')).toBeVisible();
    const styles = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        theme: document.documentElement.dataset.theme,
        scheme: cs.colorScheme,
        width: cs.scrollbarWidth,
        color: cs.scrollbarColor,
      };
    });
    expect(styles.theme).toBe(theme);
    expect(styles.scheme).toBe(theme);
    expect(styles.width).toBe('thin');
    expect(styles.color).toMatch(/transparent|rgba\(0, 0, 0, 0\)/);
    expect(styles.color).not.toMatch(/^rgb\(255, 255, 255\)/);
  });
}

test.describe('Handy-Board (HIVE-100)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Board', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await expect(page.getByRole('tab', { name: /Bereit/ })).toBeVisible();
    await expect(page.getByText('Login prüfen')).toBeVisible();
    await shot(page, 'board-handy');
  });

  test('Board zweite Spalte', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('tab', { name: /In Arbeit/ }).click();
    await expect(page.getByText('Board gestalten')).toBeVisible();
    await shot(page, 'board-handy-spalte-2');
  });

  test('Board Kopfzeile Aktions-Blatt', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
    await expect(page.getByRole('dialog', { name: 'Weitere Aktionen' })).toBeVisible();
    await shot(page, 'board-handy-aktionen');
  });

  test('Board Spalte Bereit zum Testen', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('tab', { name: /Bereit/ }).click();
    await shot(page, 'board-handy-bereit');
  });

  test('Board Spalte Fertig', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('tab', { name: /Fertig/ }).click();
    await shot(page, 'board-handy-fertig');
  });

  test('Skeleton', async ({ page }) => {
    await mockApi(page, { signedIn: true, state: 'laden' });
    await page.goto('/p/HIVE');
    await expect(page.getByLabel('Board lädt')).toBeVisible();
    await shot(page, 'board-handy-laden');
  });

  test('Leer', async ({ page }) => {
    await mockApi(page, { signedIn: true, state: 'leer' });
    await page.goto('/p/HIVE');
    await expect(page.getByRole('tab', { name: /Bereit/ })).toBeVisible();
    await shot(page, 'board-handy-leer');
  });

  test('Fehler', async ({ page }) => {
    await mockApi(page, { signedIn: true, state: 'fehler' });
    await page.goto('/p/HIVE');
    await expect(page.getByText('Interner Fehler')).toBeVisible({ timeout: 30_000 });
    await shot(page, 'board-handy-fehler');
  });
});

test('Einstellungen', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/p/HIVE/settings');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await shot(page, 'settings');
});

// Je Abschnitt ein Desktop- und ein Handy-Bild; die CI erzeugt die Linux-Referenzen.
test.describe('Einstellungen Abschnitte (HIVE-111)', () => {
  for (const section of ['allgemein', 'agenten']) {
    test(`${section} Desktop`, async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto(`/p/HIVE/settings/${section}`);
      await expect(page).toHaveURL(new RegExp(`/settings/${section}$`));
      await expect(page.getByRole('heading').first()).toBeVisible();
      await shot(page, `settings-${section}`);
    });
  }

  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    for (const section of ['allgemein', 'agenten']) {
      test(`${section} Handy`, async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto(`/p/HIVE/settings/${section}`);
        await expect(page).toHaveURL(new RegExp(`/settings/${section}$`));
        await expect(page.getByRole('heading').first()).toBeVisible();
        await shot(page, `settings-${section}-handy`);
      });
    }
  });
});

// HIVE-139: GitHub-Accounts (Server) und Abschnitt GitHub (Projekt)
test.describe('GitHub-Einstellungen (HIVE-139)', () => {
  const views = [
    { name: 'server', url: '/settings/server', heading: 'GitHub-Accounts' },
    { name: 'projekt', url: '/p/HIVE/settings/github', heading: 'GitHub' },
  ];
  for (const v of views) {
    test(`${v.name} Desktop`, async ({ page }) => {
      await mockApi(page, { signedIn: true, admin: v.name === 'server' });
      await page.goto(v.url);
      await expect(page.getByRole('heading', { name: v.heading, exact: true })).toBeVisible();
      await shot(page, `github-${v.name}`);
    });

    test(`${v.name} Leer`, async ({ page }) => {
      await mockApi(page, { signedIn: true, state: 'leer', admin: v.name === 'server' });
      await page.goto(v.url);
      await expect(page.getByRole('heading', { name: v.heading, exact: true })).toBeVisible();
      await shot(page, `github-${v.name}-leer`);
    });
  }

  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    for (const v of views) {
      test(`${v.name} Handy`, async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: v.name === 'server' });
        await page.goto(v.url);
        await expect(page.getByRole('heading', { name: v.heading, exact: true })).toBeVisible();
        await shot(page, `github-${v.name}-handy`);
      });
    }

    // HIVE-141: Token läuft in 9 Tagen ab
    test('server Ablauf-Warnung Handy', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-12-15T10:00:00Z'));
      await mockApi(page, { signedIn: true, admin: true, tokenExpiresAt: '2026-12-24T12:00:00.000Z' });
      await page.goto('/settings/server');
      await expect(page.getByText('läuft am 24.12.2026 ab (noch 9 Tage)')).toBeVisible();
      await shot(page, 'github-server-ablauf-handy');
    });
  });
});

test('Rechner', async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/machines');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await shot(page, 'machines');
});

// HIVE-129: Rechner-Zustand aufgeklappt (Desktop und Handy)
// HIVE-266: „Zustand“ steckt im Aktionen-Menü der Zeile
const openHealth = async (page: Page) => {
  await page.getByRole('button', { name: 'Aktionen für Arbeitsrechner' }).click();
  await page.getByRole('menuitem', { name: 'Zustand anzeigen' }).click();
};
test('Rechner Zustand', async ({ page }) => {
  await mockApi(page, { signedIn: true, machines: true });
  await page.goto('/machines');
  await openHealth(page);
  await expect(page.getByText('Nur noch 8,0 GB frei')).toBeVisible();
  await shot(page, 'machines-zustand');
});

test.describe('Rechner Zustand Handy', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('aufgeklappt', async ({ page }) => {
    await mockApi(page, { signedIn: true, machines: true });
    await page.goto('/machines');
    await openHealth(page);
    await expect(page.getByText('Nur noch 8,0 GB frei')).toBeVisible();
    // HIVE-154: the click scrolls the wide table sideways to the button, by a few pixels more or less per run.
    // Scroll everything back to the left so the picture is the same every time.
    await page.evaluate(() => document.querySelectorAll('*').forEach((el) => void (el.scrollLeft = 0)));
    await shot(page, 'handy-machines-zustand');
  });
});

// HIVE-110: Seitenleiste (Desktop und eingeklappt)
test.describe('Seitenleiste', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('Desktop mit Gruppen', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
    await expect(nav.getByRole('button', { name: 'Arbeitsplatz' })).toBeVisible();
    await shot(page, 'seitenleiste-desktop');
  });

  test('eingeklappt', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Seitenleiste einklappen' }).click();
    await expect(page.getByRole('button', { name: 'Seitenleiste ausklappen' })).toBeVisible();
    await shot(page, 'seitenleiste-eingeklappt');
  });

  // HIVE-260: Fußbereich liegt bei 1280x800 vollständig im Viewport, die Leiste scrollt innen
  test('Fußbereich vollständig sichtbar', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    const footer = page.getByTestId('sidebar-footer');
    await expect(footer).toBeVisible();
    const box = await footer.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(800);
    const logout = await page.getByRole('button', { name: 'Abmelden' }).boundingBox();
    expect(logout).not.toBeNull();
    expect(logout!.y + logout!.height).toBeLessThanOrEqual(800);
    const nav = await page.getByRole('navigation', { name: 'Hauptnavigation' }).boundingBox();
    expect(nav!.y + nav!.height).toBeLessThanOrEqual(800);
  });

  // HIVE-260: eingeklappt überdeckt das Zähler-Badge das Icon nicht
  test('eingeklappt: Badge überlappt Icon nicht', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Seitenleiste einklappen' }).click();
    const link = page.getByRole('link', { name: /^Posteingang/ });
    await expect(link).toBeVisible();
    const badge = link.locator('span[aria-hidden]');
    if ((await badge.count()) === 0) return;
    const b = await badge.boundingBox();
    const i = await link.locator('svg').first().boundingBox();
    expect(b).not.toBeNull();
    expect(i).not.toBeNull();
    const overlap = b!.x < i!.x + i!.width && b!.x + b!.width > i!.x && b!.y < i!.y + i!.height && b!.y + b!.height > i!.y;
    expect(overlap).toBe(false);
  });
});

test.describe('Handy', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Navigation unten', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    // Handy-Board (HIVE-100) zeigt zuerst nur die Spalte „Bereit“.
    await expect(page.getByText('Login prüfen')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Hauptnavigation' }).getByText('Posteingang')).toBeVisible();
    await shot(page, 'handy-navigation');
  });

  test('Posteingang', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/posteingang');
    await expect(page.getByRole('region', { name: 'Rückfragen' })).toBeVisible();
    await shot(page, 'handy-posteingang');
  });

  test('Posteingang: Antwort und Fertig', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') posts.push(new URL(r.url()).pathname);
    });
    await page.goto('/posteingang');
    await expect(page.getByRole('region', { name: 'Rückfragen' })).toBeVisible();
    await page.getByRole('button', { name: 'Beantworten' }).click();
    await page.getByLabel('Antwort?').fill('Ja');
    await shot(page, 'handy-posteingang-antwort');
    await page.getByRole('button', { name: 'Antworten' }).click();
    await expect.poll(() => posts).toContain('/api/tickets/HIVE-1/comments/c1/answers');
    // HIVE-125: a ticket in "Bereit zum Testen" is finished with "Bestanden" (the acceptance replaced "Fertig")
    await page.getByRole('button', { name: 'Bestanden' }).click();
    await expect.poll(() => posts).toContain('/api/tickets/HIVE-3/move');
  });

  test('Mehr-Blatt', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Mehr' }).click();
    await expect(page.getByRole('dialog', { name: 'Mehr' })).toBeVisible();
    await shot(page, 'handy-mehr');
  });

  // HIVE-177: Handy-Fixes aus HIVE-164
  test('Ticket-Detail', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/t/HIVE-1');
    await expect(page.getByRole('tab', { name: 'Lauf', exact: true })).toBeVisible();
    await shot(page, 'handy-ticket-detail');
  });

  test('Orchestrator-Chat', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/chat');
    await page.waitForLoadState('networkidle');
    await shot(page, 'handy-orchestrator-chat');
  });

  test('Agenten-Seite', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/agents');
    await page.waitForLoadState('networkidle');
    await shot(page, 'handy-agenten');
  });
});

test.describe('Wartegrund (HIVE-124)', () => {
  test('Detail Desktop', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/t/HIVE-1');
    await expect(page.getByRole('region', { name: 'Wartegrund' })).toBeVisible();
    await shot(page, 'wartegrund-detail');
  });

  test('Verbrauchsseite', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE/usage');
    await expect(page.getByRole('heading', { name: 'Verbrauch' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Teuerste Tickets' })).toBeVisible();
    await shot(page, 'verbrauch-desktop');
  });

  test.describe('360 px', () => {
    test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

    test('Verbrauchsseite ohne Überlauf', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto('/p/HIVE/usage');
      await expect(page.getByRole('region', { name: 'Teuerste Tickets' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, 'verbrauch-360');
    });

    test('Board ohne Überlauf', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto('/p/HIVE');
      await expect(page.getByText('wartet auf HIVE-12').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, 'wartegrund-board-360');
    });

    test('Posteingang Hängt ohne Überlauf', async ({ page }) => {
      await mockApi(page, { signedIn: true });
      await page.goto('/posteingang');
      await expect(page.getByRole('region', { name: 'Hängende Tickets' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, 'wartegrund-posteingang-360');
    });
  });
});

/** HIVE-144: number of vertically scrolling elements (overflowing, scrollable) */
const scrollers = (page: Page) =>
  page.evaluate(() => {
    const own = [...document.querySelectorAll('*')].filter((el) => {
      const o = getComputedStyle(el).overflowY;
      if (el.closest('[data-testid="sidebar-scroll"]')) return false; // HIVE-260: Seitenleiste scrollt innen
      return (o === 'auto' || o === 'scroll') && el.scrollHeight > el.clientHeight + 1;
    });
    const doc = document.documentElement.scrollHeight > window.innerHeight ? 1 : 0;
    return { count: own.length + doc, doc };
  });

test.describe('Rückfrage im Ticket-Panel (HIVE-144)', () => {
  const open = async (page: Page, rueckfrage: 'normal' | 'hoch') => {
    await mockApi(page, { signedIn: true, rueckfrage });
    await page.goto('/p/HIVE/t/HIVE-1');
    const block = page.getByRole('region', { name: 'Offene Rückfrage' });
    await expect(block).toBeVisible();
    return block;
  };

  test('Desktop: gleiche Höhe in allen Tabs, ein Scrollbalken', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const block = await open(page, 'normal');
    const heights: number[] = [];
    for (const tab of ['Verlauf', 'Lauf', 'Anhänge']) {
      await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
      heights.push((await block.boundingBox())!.height);
    }
    expect(heights[1]).toBeCloseTo(heights[0]!, 0);
    expect(heights[2]).toBeCloseTo(heights[0]!, 0);
    expect(heights[0]).toBeGreaterThan(100);
    await page.getByRole('tab', { name: /^Verlauf/ }).click();
    const s = await scrollers(page);
    expect(s.doc).toBe(0);
    expect(s.count).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
    await shot(page, 'rueckfrage-verlauf-desktop');
  });

  test('Desktop: sehr hohe Rückfrage scrollt ab 60vh, Antwort erreichbar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const block = await open(page, 'hoch');
    expect((await block.boundingBox())!.height).toBeLessThanOrEqual(900 * 0.6 + 1);
    const send = block.getByRole('button').last();
    await send.scrollIntoViewIfNeeded();
    await expect(send).toBeInViewport();
  });

  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('Rückfrage lesbar, kein zweiter Scrollbalken', async ({ page }) => {
      const block = await open(page, 'normal');
      expect((await block.boundingBox())!.height).toBeGreaterThan(100);
      const s = await scrollers(page);
      expect(s.doc).toBe(0);
      expect(s.count).toBe(1);
      await shot(page, 'rueckfrage-verlauf-handy');
    });
  });
});

test.describe('Kommentar löschen (HIVE-153)', () => {
  const views = [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ];
  for (const v of views) {
    test.describe(v.name, () => {
      test.use({ viewport: v.viewport });
      const open = async (page: Page, kommentare: 'normal' | 'fehler') => {
        await mockApi(page, { signedIn: true, kommentare });
        await page.goto('/p/HIVE/t/HIVE-1');
        await expect(page.getByText('Bitte auch den Handy-Fall prüfen.')).toBeVisible();
        // HIVE-154: blocks of the panel arrive one after another and move the comments. A click in between scrolls the
        // panel by a different amount, so the same picture came out shifted. Wait until the layout stands still, then
        // bring the menu button to a fixed place ourselves: the click no longer scrolls.
        await expect(page.getByRole('button', { name: 'Trotzdem starten' })).toBeVisible();
        await settled(page);
        await page.getByRole('button', { name: 'Kommentar-Aktionen' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      };

      test('Menü', async ({ page }) => {
        await open(page, 'normal');
        await expect(page.getByRole('button', { name: 'Kommentar-Aktionen' })).toHaveCount(1);
        await page.getByRole('button', { name: 'Kommentar-Aktionen' }).click();
        await expect(page.getByRole('menuitem', { name: 'Löschen' })).toBeVisible();
        await shot(page, `kommentar-menue-${v.name}`);
      });

      test('Toast und Protokolleintrag', async ({ page }) => {
        await open(page, 'normal');
        await page.getByRole('button', { name: 'Kommentar-Aktionen' }).click();
        await page.getByRole('menuitem', { name: 'Löschen' }).click();
        await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
        await expect(page.getByText('Bitte auch den Handy-Fall prüfen.')).toHaveCount(0);
        await shot(page, `kommentar-entfernt-${v.name}`);
      });

      test('Fehlerzustand', async ({ page }) => {
        await open(page, 'fehler');
        await page.getByRole('button', { name: 'Kommentar-Aktionen' }).click();
        await page.getByRole('menuitem', { name: 'Löschen' }).click();
        await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
        await shot(page, `kommentar-fehler-${v.name}`);
      });
    });
  }
});

test.describe('Einrichtungs-Chat (HIVE-215)', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  for (const v of [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ]) {
    test.describe(v.name, () => {
      test.use({ viewport: v.viewport });
      test('Vorschlag mit Diff', async ({ page }) => {
        await mockApi(page, { signedIn: true, einrichtung: true });
        await page.goto(`/agents/${id}/einrichtung`);
        await expect(page.getByText('Vorschlag, noch nicht übernommen')).toBeVisible();
        await shot(page, `einrichtungs-chat-${v.name}`);
      });
    });
  }
});

test.describe('Abnahme (HIVE-125)', () => {
  const views = [
    { name: 'Desktop', viewport: { width: 1280, height: 800 } },
    { name: 'Handy', viewport: { width: 390, height: 844 } },
  ];
  for (const v of views) {
    test.describe(v.name, () => {
      test.use({ viewport: v.viewport });

      test('Ticket-Detail mit Checkliste', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true });
        await page.goto('/p/HIVE/t/HIVE-3');
        await expect(page.getByRole('region', { name: 'Abnahme' })).toBeVisible();
        await expect(page.getByLabel('Abnahme').getByText('Dunkles Theme passt')).toBeVisible();
        await shot(page, `abnahme-detail-${v.name.toLowerCase()}`);
      });

      test('Posteingang', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true });
        await page.goto('/posteingang');
        await expect(page.getByRole('region', { name: 'Abnahme' })).toBeVisible();
        await shot(page, `abnahme-posteingang-${v.name.toLowerCase()}`);
      });

      test('Posteingang leer', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true, state: 'leer' });
        await page.goto('/posteingang');
        await expect(page.getByRole('region', { name: 'Abnahme' })).toHaveCount(0);
        await shot(page, `abnahme-leer-${v.name.toLowerCase()}`);
      });

      test('Posteingang Fehler', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true, state: 'fehler' });
        await page.goto('/posteingang');
        await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 30_000 });
        await expect(page.getByRole('heading', { name: 'Posteingang' })).toBeVisible();
        await shot(page, `abnahme-fehler-${v.name.toLowerCase()}`);
      });

      test('Abnahme-Komponente Fehler', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true, abnahmeFehler: true });
        await page.goto('/posteingang');
        await expect(page.getByText('Abnahme konnte nicht geladen werden')).toBeVisible({ timeout: 30_000 });
        await shot(page, `abnahme-komponente-fehler-${v.name.toLowerCase()}`);
      });

      test('Posteingang Skeleton', async ({ page }) => {
        await mockApi(page, { signedIn: true, abnahme: true, state: 'laden' });
        await page.goto('/posteingang');
        await shot(page, `abnahme-skeleton-${v.name.toLowerCase()}`);
      });
    });
  }
});

test.describe('Agenten-Bibliothek (HIVE-212)', () => {
  const views = [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ];
  for (const v of views) {
    test.describe(v.name, () => {
      test.use({ viewport: v.viewport });

      test('Liste', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true });
        await page.goto('/agents/bibliothek');
        await expect(page.getByText('Doku-Pfleger')).toBeVisible();
        await shot(page, `agenten-bibliothek-liste-${v.name}`);
      });

      test('Leer', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true, state: 'leer' });
        await page.goto('/agents/bibliothek');
        await expect(page.getByText('Noch keine Agenten')).toBeVisible();
        await shot(page, `agenten-bibliothek-leer-${v.name}`);
      });

      test('Fehler', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true, state: 'fehler' });
        await page.goto('/agents/bibliothek');
        await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible({ timeout: 30_000 });
        await shot(page, `agenten-bibliothek-fehler-${v.name}`);
      });

      test('Anlegen', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true });
        await page.goto('/agents/bibliothek');
        await page.getByRole('button', { name: 'Agent anlegen' }).first().click();
        await expect(page.getByRole('dialog', { name: 'Agent anlegen' })).toBeVisible();
        await shot(page, `agenten-bibliothek-anlegen-${v.name}`);
      });
    });
  }
});

test.describe('Agenten-Seite (HIVE-213)', () => {
  for (const v of [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ]) {
    test.describe(v.name, () => {
      test.use({ viewport: v.viewport });

      test('Seite', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true });
        await page.goto('/agents/a1');
        await expect(page.getByRole('heading', { name: 'Entwickler' }).first()).toBeVisible();
        await shot(page, `agenten-seite-${v.name}`);
      });

      test('Zurücksetzen', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true });
        await page.goto('/agents/a1');
        await page.getByRole('button', { name: /^v1/ }).click();
        await page.getByRole('button', { name: /Zurücksetzen auf v1/ }).click();
        await expect(page.getByRole('alertdialog', { name: 'Zurücksetzen bestätigen' })).toBeVisible();
        await shot(page, `agenten-seite-zuruecksetzen-${v.name}`);
      });

      test('Fehler', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true, state: 'fehler' });
        await page.goto('/agents/a1');
        await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible({ timeout: 30_000 });
        await shot(page, `agenten-seite-fehler-${v.name}`);
      });

      test('Skeleton', async ({ page }) => {
        await mockApi(page, { signedIn: true, bibliothek: true, state: 'laden' });
        await page.goto('/agents/a1');
        await page.waitForTimeout(300);
        await shot(page, `agenten-seite-skeleton-${v.name}`);
      });
    });
  }
});

test.describe('CI-Anzeige (HIVE-132)', () => {
  const open = async (page: Page, ci: 'normal' | 'leer' | 'nicht-verbunden') => {
    await mockApi(page, { signedIn: true, ci });
    await page.goto('/p/HIVE/t/HIVE-1');
    await page.getByRole('tab', { name: 'Lauf', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Builds' })).toBeVisible();
    // HIVE-195: Code-Block ist im Lauf-Tab; erst Bild, wenn er geladen ist
    await expect(page.getByRole('region', { name: 'Code' })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Code lädt' })).toHaveCount(0);
  };

  test('Board mit CI-Symbolen', async ({ page }) => {
    await mockApi(page, { signedIn: true, ci: 'normal' });
    await page.goto('/p/HIVE');
    await expect(page.getByText('Login prüfen')).toBeVisible();
    await shot(page, 'ci-board');
  });

  for (const v of ['normal', 'leer', 'nicht-verbunden'] as const) {
    test(`Builds ${v} Desktop`, async ({ page }) => {
      await open(page, v);
      await shot(page, `ci-builds-${v}`);
    });
  }

  test('Builds mit reduzierter Bewegung', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, 'normal');
    await shot(page, 'ci-builds-reduced-motion');
  });

  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('Board mit CI-Symbolen', async ({ page }) => {
      await mockApi(page, { signedIn: true, ci: 'normal' });
      await page.goto('/p/HIVE');
      await expect(page.getByText('Login prüfen')).toBeVisible();
      await shot(page, 'ci-board-handy');
    });

    test('Builds Handy', async ({ page }) => {
      await open(page, 'normal');
      await shot(page, 'ci-builds-handy');
    });
  });

  test('Posteingang: CI rot bei Bereit zum Testen', async ({ page }) => {
    await mockApi(page, { signedIn: true, ci: 'normal' });
    await page.goto('/posteingang');
    await expect(page.getByText('Tokens ergänzen').first()).toBeVisible();
    await shot(page, 'ci-posteingang');
  });
});

test.describe('Code-Block (HIVE-195)', () => {
  const open = async (page: Page) => {
    await mockApi(page, { signedIn: true, ci: 'normal' });
    await page.goto('/p/HIVE/t/HIVE-1');
    await page.getByRole('tab', { name: 'Lauf', exact: true }).click();
    const code = page.getByRole('region', { name: 'Code' });
    await code.getByRole('button', { name: /Dateien geändert/ }).click();
    await expect(code.getByRole('link', { name: /Login\.tsx/ }).first()).toBeVisible();
  };

  test('Desktop', async ({ page }) => {
    await open(page);
    await shot(page, 'code-block-desktop');
  });

  test.describe('Handy', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('Handy', async ({ page }) => {
      await open(page);
      await shot(page, 'code-block-handy');
    });
  });
});

// HIVE-165: Design-Seite am Handy
test.describe('Design-Seite Handy (HIVE-165)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Liste', async ({ page }) => {
    await mockApi(page, { signedIn: true, design: 'liste' });
    await page.goto('/p/HIVE/design');
    await expect(page.getByRole('button', { name: /design-seite-handy/ })).toBeVisible();
    await shot(page, 'design-liste-handy');
  });

  test('Detail', async ({ page }) => {
    await mockApi(page, { signedIn: true, design: 'liste' });
    await page.goto('/p/HIVE/design');
    await page.getByRole('button', { name: /design-seite-handy/ }).click();
    await expect(page.getByRole('button', { name: 'Zurück zur Liste' })).toBeVisible();
    await shot(page, 'design-detail-handy');
  });

  test('Leerer Zustand', async ({ page }) => {
    await mockApi(page, { signedIn: true, design: 'leer' });
    await page.goto('/p/HIVE/design');
    await expect(page.getByText('Noch keine Entwürfe')).toBeVisible();
    await shot(page, 'design-leer-handy');
  });
});

test.describe('Neues Ticket (HIVE-126)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Plus in der Kopfzeile öffnet das Formular (Handy)', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/posteingang');
    await page.getByRole('button', { name: 'Neues Ticket' }).click();
    await expect(page.getByRole('dialog', { name: 'Neues Ticket' })).toBeVisible();
    await shot(page, 'neues-ticket-handy');
  });

  test('Fehler bei leerem Titel (Handy)', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Neues Ticket' }).click();
    await page.getByRole('button', { name: 'Ticket anlegen' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await shot(page, 'neues-ticket-fehler-handy');
  });

  test('Teilen-Ziel öffnet das Formular vorbefüllt (Handy)', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto('/teilen?title=Absturz%20beim%20Speichern&text=Siehe%20Screenshot');
    await expect(page.getByText('Aus anderer App geteilt')).toBeVisible();
    await expect(page.getByLabel('Titel')).toHaveValue('Absturz beim Speichern');
    await shot(page, 'neues-ticket-teilen-handy');
  });

  test('Rückgängig-Toast nach „Alle anhalten“ (Handy)', async ({ page }) => {
    await mockApi(page, { signedIn: true });
    page.once('dialog', (d) => void d.accept());
    await page.goto('/p/HIVE');
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
    await page
      .getByRole('dialog', { name: 'Weitere Aktionen' })
      .getByRole('button', { name: 'Alle anhalten' })
      .click();
    await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
    await shot(page, 'rueckgaengig-toast-handy');
  });
});


// HIVE-152: Archivieren (Menü, Toast, Dialog) und Archiv-Ansicht
test.describe('Archiv (HIVE-152)', () => {
  const sizes = [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ];
  for (const s of sizes) {
    test.describe(s.name, () => {
      test.use({ viewport: s.viewport });

      // on the phone the board shows one column at a time (HIVE-100): HIVE-2 lives in „In Arbeit“
      const openCard = async (page: import('@playwright/test').Page) => {
        if (s.name === 'handy') await page.getByRole('tab', { name: /In Arbeit/ }).click();
        await page.getByText('Board gestalten').click({ button: 'right' });
      };

      test('Karten-Menü', async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto('/p/HIVE');
        await openCard(page);
        await expect(page.getByRole('menuitem', { name: 'Archivieren' })).toBeVisible();
        await shot(page, `archiv-menue-${s.name}`);
      });

      test('Toast nach Archivieren', async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto('/p/HIVE');
        await openCard(page);
        await page.getByRole('menuitem', { name: 'Archivieren' }).click();
        await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeVisible();
        await shot(page, `archiv-toast-${s.name}`);
      });

      test('Dialog bei laufendem Agenten', async ({ page }) => {
        await mockApi(page, { signedIn: true });
        await page.goto('/p/HIVE');
        await page.getByText('Login prüfen').click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Archivieren' }).click();
        await expect(page.getByRole('alertdialog', { name: 'Agent läuft noch' })).toBeVisible();
        await shot(page, `archiv-dialog-${s.name}`);
      });

      for (const [zustand, opts] of [
        ['liste', { archiv: true }],
        ['leer', {}],
        ['fehler', { state: 'fehler' as const }],
        ['laden', { state: 'laden' as const }],
      ] as const) {
        test(`Archiv-Ansicht ${zustand}`, async ({ page }) => {
          await mockApi(page, { signedIn: true, ...opts });
          await page.goto('/p/HIVE/archive');
          await expect(page.getByRole('heading', { name: 'Archiv' })).toBeVisible();
          if (zustand === 'liste') await expect(page.getByRole('button', { name: 'Wiederherstellen' }).first()).toBeVisible();
          if (zustand === 'leer') await expect(page.getByText('Noch nichts archiviert')).toBeVisible();
          // HIVE-263: the error state appears only after the query retries; do not shoot the loading bar
          if (zustand === 'fehler') await expect(page.getByRole('button', { name: /Erneut|Nochmal/ })).toBeVisible({ timeout: 30_000 });
          await shot(page, `archiv-ansicht-${zustand}-${s.name}`);
        });
      }
    });
  }
});

// HIVE-187: Epic-Verwaltung, Desktop und Handy
test.describe('Epics (HIVE-187)', () => {
  const sizes = [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ];
  for (const s of sizes) {
    test.describe(s.name, () => {
      test.use({ viewport: s.viewport });
      for (const [zustand, opts] of [
        ['liste', {}],
        ['leer', { state: 'leer' as const }],
        ['fehler', { state: 'fehler' as const }],
        ['laden', { state: 'laden' as const }],
      ] as const) {
        test(`Epic-Ansicht ${zustand}`, async ({ page }) => {
          await mockApi(page, { signedIn: true, ...opts });
          await page.goto('/p/HIVE/epics');
          await expect(page.getByRole('heading', { name: 'Epics' })).toBeVisible();
          if (zustand === 'liste') await expect(page.getByRole('heading', { name: 'Board-Überarbeitung' })).toBeVisible();
          if (zustand === 'leer') await expect(page.getByText('Noch keine Epics')).toBeVisible();
          await shot(page, `epics-${zustand}-${s.name}`);
        });
      }
    });
  }
});

// HIVE-128: Releases-Seite, Desktop und Handy
test.describe('Releases (HIVE-128)', () => {
  const sizes = [
    { name: 'desktop', viewport: { width: 1280, height: 800 } },
    { name: 'handy', viewport: { width: 390, height: 844 } },
  ];
  for (const s of sizes) {
    test.describe(s.name, () => {
      test.use({ viewport: s.viewport });

      test('Liste', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true });
        await page.goto('/releases');
        await expect(page.getByText('v0.1.0-dev.6')).toBeVisible();
        await shot(page, `releases-liste-${s.name}`);
      });

      test('Blockiert und laufend', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true, releases: 'laeuft' });
        await page.goto('/releases');
        await expect(page.getByRole('region', { name: 'Release-Status' })).toBeVisible();
        await shot(page, `releases-laeuft-${s.name}`);
      });

      test('CI rot', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true, releases: 'blockiert' });
        await page.goto('/releases');
        await expect(page.getByText('CI auf dev ist rot: Typecheck')).toBeVisible();
        await shot(page, `releases-blockiert-${s.name}`);
      });

      test('Leer', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true, state: 'leer' });
        await page.goto('/releases');
        await expect(page.getByText('Noch kein Release')).toBeVisible();
        await shot(page, `releases-leer-${s.name}`);
      });

      test('Fehler', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true, state: 'fehler' });
        await page.goto('/releases');
        // Der App-QueryClient wiederholt fehlgeschlagene Abfragen, wie beim Board-Fehlertest oben
        await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
        await shot(page, `releases-fehler-${s.name}`);
      });

      test('Skeleton', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true, state: 'laden' });
        await page.goto('/releases');
        await expect(page.locator('[aria-busy="true"]')).toBeVisible();
        await shot(page, `releases-skeleton-${s.name}`);
      });

      test('Bestätigung', async ({ page }) => {
        await mockApi(page, { signedIn: true, admin: true });
        await page.goto('/releases');
        await page.getByRole('button', { name: 'Dev-Release erstellen' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await shot(page, `releases-bestaetigung-${s.name}`);
      });
    });
  }
});

// HIVE-191: image viewer over the whole window
for (const s of [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, touch: false },
  { name: 'handy', viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(`Bildbetrachter ${s.name}`, () => {
    test.use({ viewport: s.viewport, hasTouch: s.touch });

    const open = async (page: Page) => {
      await mockApi(page, { signedIn: true, bilder: true });
      await page.goto('/p/HIVE/t/HIVE-1');
      await page.getByRole('tab', { name: /Anhänge/ }).click();
      await page.getByRole('button', { name: 'login-1.png vergrößern' }).click();
      await expect(page.getByRole('dialog', { name: /Bildansicht/ })).toBeVisible();
    };

    test('ganz sichtbar', async ({ page }) => {
      await open(page);
      await shot(page, `bildbetrachter-${s.name}`);
    });

    test('Kopfleiste bleibt vollständig, Betrachter liegt außerhalb', async ({ page }) => {
      await open(page);
      const header = page.locator('header').first();
      await expect(header.getByRole('link', { name: 'HIVE', exact: true })).toBeVisible();
      await expect(header.getByRole('button', { name: 'Neues Ticket' })).toBeVisible();
      await expect(header.getByRole('button', { name: 'Suchen' })).toBeVisible();
      const dialog = page.getByRole('dialog', { name: /Bildansicht/ });
      await expect(header.getByRole('dialog')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Neues Ticket' })).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Suchen' })).toHaveCount(0);
    });

    test('Reduced Motion: keine Übergangsanimation am Bild', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page);
      // global reduce rule in index.css clamps durations to 1ms; poll, as a
      // theme-switch transition class may still be active right after load
      await expect
        .poll(async () => {
          const d = await page
            .getByTestId('viewer-image')
            .evaluate((e) => getComputedStyle(e).transitionDuration);
          return d.split(',').every((x) => parseFloat(x) <= 0.001);
        })
        .toBe(true);
    });

    test('Zoom, Verschieben, Zurücksetzen, Blättern', async ({ page }) => {
      await open(page);
      const img = page.getByTestId('viewer-image');
      const stage = page.getByTestId('viewer-stage');
      const zoom = page.getByTestId('viewer-zoom');
      if (s.touch) {
        // Handy: nur Icons (Zurück, Zähler, Weiter, Schließen), Zoom per Geste
        await expect(
          page.getByRole('dialog', { name: /Bildansicht/ }).getByRole('button', { name: 'Schließen', exact: true }),
        ).toBeVisible();
        await expect(page.getByRole('button', { name: 'Vergrößern', exact: true })).toBeHidden();
        await page.getByRole('button', { name: 'Weiter', exact: true }).click();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: /Bildansicht/ })).toHaveCount(0);
        return;
      }
      await page.getByRole('button', { name: 'Vergrößern', exact: true }).click();
      await page.getByRole('button', { name: 'Vergrößern', exact: true }).click();
      await expect(zoom).toHaveText('156 %');
      if (!s.touch) {
        const box = (await stage.boundingBox())!;
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.wheel(0, -100);
        await expect(zoom).not.toHaveText('156 %');
        const before = await img.evaluate((e) => (e as HTMLElement).style.transform);
        await page.mouse.down();
        await page.mouse.move(cx + 40, cy + 30, { steps: 4 });
        await page.mouse.up();
        await expect.poll(() => img.evaluate((e) => (e as HTMLElement).style.transform)).not.toBe(before);
        await shot(page, 'bildbetrachter-gezoomt-desktop');
      }
      await page.getByRole('button', { name: 'Zurücksetzen', exact: true }).click();
      await expect(zoom).toHaveText('100 %');
      await page.getByRole('button', { name: 'Vergrößern', exact: true }).click();
      await page.getByRole('button', { name: 'Weiter', exact: true }).click();
      await expect(zoom).toHaveText('100 %');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: /Bildansicht/ })).toHaveCount(0);
    });
  });
}

test('Ticket-Detail',async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto('/p/HIVE/t/HIVE-1');
  await expect(page.getByText('Beschreibung des Tickets.').first()).toBeVisible();
  await shot(page, 'ticket-detail');
});
