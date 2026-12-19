import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { BackLink, Button } from './components';

describe('Button', () => {
  it('rendert Icon und Text in einer Zeile', () => {
    render(<Button icon={<svg data-testid="i" />}>Archivieren</Button>);
    const btn = screen.getByRole('button', { name: 'Archivieren' });
    expect(btn.className).toContain('inline-flex');
    expect(btn.className).toContain('items-center');
  });

  it('hat je Größe genau eine Höhe', () => {
    render(
      <>
        <Button>A</Button>
        <Button size="sm">B</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'A' }).className).toContain('h-8');
    expect(screen.getByRole('button', { name: 'B' }).className).toContain('h-[26px]');
  });

  it('nutzt für deaktivierte Primärknöpfe Tokens statt Orange mit Deckkraft', () => {
    render(
      <Button variant="primary" disabled>
        Bestanden
      </Button>,
    );
    const cls = screen.getByRole('button', { name: 'Bestanden' }).className;
    expect(cls).toContain('disabled:bg-surface-sunken');
    expect(cls).not.toContain('disabled:opacity-50');
  });
});

describe('BackLink', () => {
  it('zeigt Pfeil und Text', () => {
    render(
      <MemoryRouter>
        <BackLink to="/">Zurück zum Board</BackLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Zurück zum Board/ }).querySelector('svg')).not.toBeNull();
  });
});
