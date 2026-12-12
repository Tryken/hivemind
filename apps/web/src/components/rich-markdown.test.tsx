import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RichMarkdown, linkTicketRefs } from './RichMarkdown';

const render_ = vi.fn(async () => ({ svg: '<svg data-testid="diagram"></svg>' }));
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: (...a: unknown[]) => render_(...(a as [])) } }));

const wrap = (source: string, projectKey?: string) =>
  render(
    <MemoryRouter>
      <RichMarkdown source={source} projectKey={projectKey} />
    </MemoryRouter>,
  );

describe('RichMarkdown', () => {
  it('renders GFM tables', () => {
    wrap('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'a' })).toBeInTheDocument();
  });

  it('renders mermaid blocks as diagram', async () => {
    wrap('```mermaid\ngraph TD; A-->B\n```');
    expect(await screen.findByRole('img', { name: 'Diagramm' })).toBeInTheDocument();
  });

  it('does not load mermaid without a block', () => {
    render_.mockClear();
    wrap('```js\nconst a = 1\n```');
    expect(render_).not.toHaveBeenCalled();
    expect(screen.getByText('const a = 1')).toBeInTheDocument();
  });

  it('shows attachment images with caption and drops external ones', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    wrap(`![Login-Screen](attachment:HIVE-1/${id}) ![x](https://evil.example/a.png)`);
    const img = screen.getByAltText('Login-Screen');
    expect(img).toHaveAttribute('src', `/api/attachments/${id}`);
    expect(screen.getByText('Login-Screen', { selector: 'figcaption' })).toBeInTheDocument();
    expect(screen.queryByAltText('x')).toBeNull();
  });

  it('links ticket keys of the project', () => {
    wrap('Siehe HIVE-12 und `HIVE-13`', 'HIVE');
    expect(screen.getByRole('link', { name: 'HIVE-12' })).toHaveAttribute('href', '/p/HIVE/t/HIVE-12');
    expect(screen.queryByRole('link', { name: 'HIVE-13' })).toBeNull();
  });

  it('drops raw html', () => {
    wrap('<script>alert(1)</script>ok');
    expect(document.querySelector('script')).toBeNull();
  });

  it('linkTicketRefs leaves other projects and existing links alone', () => {
    expect(linkTicketRefs('ABC-1 [HIVE-2](/x)', 'HIVE')).toBe('ABC-1 [HIVE-2](/x)');
  });
});
