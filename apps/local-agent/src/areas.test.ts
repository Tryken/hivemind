import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', 'static');
const html = readFileSync(join(dir, 'settings.html'), 'utf8');
const css = readFileSync(join(dir, 'settings.css'), 'utf8');
const js = readFileSync(join(dir, 'settings.js'), 'utf8');

const AREAS = ['status', 'agenten', 'werkzeuge', 'protokoll', 'einstellungen'];

/** inner markup of one area section */
function area(id: string): string {
  const m = new RegExp(`<section class="area" data-area="${id}"[\\s\\S]*?\\n        </section>`).exec(html);
  if (!m) throw new Error(`area ${id} missing`);
  return m[0];
}

describe('Bereichsnavigation', () => {
  it.each(AREAS)('Bereich %s hat Navigationspunkt und Inhalt', (id) => {
    expect(html).toContain(`data-nav="${id}"`);
    expect(area(id)).toContain('<h1');
    expect(js).toContain(`'${id}'`);
  });

  it('bisherige Funktionen bleiben erreichbar', () => {
    const where: Record<string, string> = {
      state: 'status', // Verbindung
      token: 'einstellungen',
      check: 'einstellungen', // Update
      install: 'einstellungen',
      form: 'einstellungen',
      prereq: 'werkzeuge',
      recheck: 'werkzeuge',
      'open-log': 'protokoll',
    };
    for (const [id, a] of Object.entries(where)) expect(area(a)).toContain(`id="${id}"`);
  });
});

describe('Kopfleiste und Scrollen (HIVE-233)', () => {
  it.each(AREAS)('Bereich %s nutzt die feste Kopfleiste', (id) => {
    expect(area(id)).toMatch(/<div class="area-head">[\s\S]*?<h1/);
  });

  it('Kopfleiste hat feste Höhe, nur der Inhalt scrollt senkrecht', () => {
    const head = /\.area-head\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(head).toMatch(/height:\s*48px/);
    expect(head).toMatch(/min-height:\s*48px/);
    expect(head).toMatch(/max-height:\s*48px/);
    expect(css).toMatch(/main\s*\{[^}]*overflow-y:\s*auto/);
    expect(css).toMatch(/grid-template-columns:\s*160px minmax\(0, 1fr\)/);
    expect(css).not.toMatch(/overflow-x:\s*hidden/);
  });

  it('Scrollbalken nutzt Tokens', () => {
    expect(css).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*var\(--control-border\)/);
    expect(css).toMatch(/scrollbar-color:\s*var\(--control-border\)/);
  });
});

describe('Protokoll-Fenster (HIVE-233)', () => {
  const logHtml = readFileSync(join(dir, 'log.html'), 'utf8');
  const logJs = readFileSync(join(dir, 'log.js'), 'utf8');

  it('Bereich Protokoll hat nur den Knopf, keine Liste', () => {
    const a = area('protokoll');
    expect(a).toContain('id="open-log"');
    expect(a).not.toContain('id="log-view"');
  });

  it('Fenster bietet Filter, Suche, Umbruch, Kopieren, Aktualisieren', () => {
    for (const id of ['log-errors', 'log-search', 'log-wrap', 'log-copy', 'log-refresh']) {
      expect(logHtml).toContain(`id="${id}"`);
      expect(logJs).toContain(`'${id}'`);
    }
  });

  it('mehrzeilige Einträge sind eingeklappt aufklappbar', () => {
    expect(logJs).toContain("createElement('details')");
    expect(logJs).toContain("createElement('summary')");
  });
});

describe('Themes', () => {
  const block = (sel: string) => new RegExp(`\\[data-theme='${sel}'\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  const bg = (b: string) => /--bg:\s*(#\w+)/.exec(b)?.[1];

  it('hell und dunkel definieren dieselben Tokens mit anderen Farben', () => {
    const dark = block('dark');
    const light = block('light');
    expect(bg(dark)).toBeDefined();
    expect(bg(light)).toBeDefined();
    expect(bg(dark)).not.toBe(bg(light));
    const names = (b: string) => [...b.matchAll(/(--[\w-]+):/g)].map((x) => x[1]);
    expect(names(light)).toEqual(names(dark));
  });

  it('Umschalter setzt data-theme', () => {
    expect(js).toContain('documentElement.dataset.theme = theme');
    expect(html).toContain('id="theme-toggle"');
  });
});
