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
