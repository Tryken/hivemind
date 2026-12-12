import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { configSources, resolveAgentConfig, type AgentConfigView } from '@ab/shared';
import { AgentConfigCard } from './AgentConfigCard';

const view = (file: AgentConfigView['file'], fileCfg?: object, projectCfg?: object): AgentConfigView => ({
  effective: resolveAgentConfig(fileCfg, projectCfg),
  sources: configSources(fileCfg, projectCfg),
  file,
});

describe('AgentConfigCard (HIVE-38)', () => {
  it('shows the empty state without a file', () => {
    render(<AgentConfigCard view={view(null)} />);
    expect(screen.getByText(/Keine agents\.yaml gefunden/)).toBeTruthy();
  });

  it('shows the empty state for a missing file', () => {
    render(<AgentConfigCard view={view({ status: 'missing', readAt: 'x' })} />);
    expect(screen.getByText(/Keine agents\.yaml gefunden/)).toBeTruthy();
  });

  it('shows the error of an invalid file', () => {
    render(<AgentConfigCard view={view({ status: 'invalid', error: 'agents.yaml, Zeile 4: Feld „developer.model“ fehlt', readAt: 'x' })} />);
    expect(screen.getByRole('alert').textContent).toContain('Zeile 4');
  });

  it('badges every value with its source', () => {
    const cfg = { developer: { model: 'opus', prompt: 'Datei' }, baseBranch: 'main' };
    const { container } = render(
      <AgentConfigCard view={view({ status: 'ok', config: cfg, readAt: 'x' }, cfg, { developer: { model: 'sonnet', tools: [], commands: ['a'] } })} />,
    );
    const badge = (label: string) => screen.getByText(label).closest('div')!.querySelector('[data-source]')!.getAttribute('data-source');
    expect(badge('Entwickler: Modell')).toBe('project');
    expect(badge('Entwickler: Prompt')).toBe('file');
    expect(badge('Reviewer: Modell')).toBe('default');
    expect(badge('Basis-Branch')).toBe('file');
    expect(container.textContent).toContain('agents.yaml wurde beim letzten Lauf gelesen');
    expect(container.textContent).toContain('keine'); // empty tools list
    expect(container.textContent).toContain('1 Einträge');
  });

  it('shortens long prompts and marks empty ones', () => {
    render(<AgentConfigCard view={view(null, { developer: { prompt: 'x'.repeat(60) } })} />);
    expect(screen.getByText(`${'x'.repeat(40)}…`)).toBeTruthy();
    expect(screen.getAllByText('leer').length).toBeGreaterThan(0);
  });
});
