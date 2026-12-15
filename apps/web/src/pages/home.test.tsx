import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Home } from '../App';

vi.mock('./ProjectsPage', () => ({ ProjectsPage: () => <div>projektliste</div> }));

const stub = (matches: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches, media: q }));
const view = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/posteingang" element={<div>posteingang</div>} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => vi.unstubAllGlobals());

describe('Home', () => {
  it('redirects phones to the inbox', () => {
    stub(true);
    view();
    expect(screen.getByText('posteingang')).toBeTruthy();
  });

  it('keeps the project list on desktop', () => {
    stub(false);
    view();
    expect(screen.getByText('projektliste')).toBeTruthy();
  });
});
