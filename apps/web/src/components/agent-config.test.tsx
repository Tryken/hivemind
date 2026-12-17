import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { configSources, resolveAgentConfig, type AgentConfigView } from '@ab/shared';
import { AgentConfigCard } from './AgentConfigCard';

const view = (projectCfg?: object): AgentConfigView => ({
  effective: resolveAgentConfig(undefined, projectCfg),
  sources: configSources(undefined, projectCfg),
});

describe('AgentConfigCard (HIVE-38)', () => {
  it('names only default and project settings as sources', () => {
    const { container } = render(<AgentConfigCard view={view()} />);
    expect(container.textContent).toContain('Standard, dann diese Projekteinstellungen');
    expect(container.textContent).not.toContain('agents.yaml');
  });

  it('badges every value with its source', () => {
    const { container } = render(<AgentConfigCard view={view({ developer: { model: 'sonnet', tools: [], commands: ['a'] } })} />);
    const badge = (label: string) => screen.getByText(label).closest('div')!.querySelector('[data-source]')!.getAttribute('data-source');
    expect(badge('Entwickler: Modell')).toBe('project');
    expect(badge('Reviewer: Modell')).toBe('default');
    expect(badge('Basis-Branch')).toBe('default');
    expect(container.textContent).toContain('keine'); // empty tools list
    expect(container.textContent).toContain('1 Einträge');
  });

  it('shortens long prompts and marks empty ones', () => {
    render(<AgentConfigCard view={view({ developer: { prompt: 'x'.repeat(60) } })} />);
    expect(screen.getByText(`${'x'.repeat(40)}…`)).toBeTruthy();
    expect(screen.getAllByText('leer').length).toBeGreaterThan(0);
  });
});
