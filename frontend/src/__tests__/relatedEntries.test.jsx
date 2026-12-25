// The beta module "Dazu gehört" (entries on the page of a series) and the scroll position of that page when its tab changes.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import RelatedEntries, { relatedPath } from '../components/detail/RelatedEntries';
import { useDetailScroll } from '../components/detail/detailPage';
import { viewSearch } from '../components/dashboard/dashboardShell';

afterEach(() => { vi.unstubAllGlobals(); });

describe('RelatedEntries', () => {
  const items = [
    { module: 'anime', id: 4, kind: 'anime', title: 'Frieren', season_year: 2023, episodes: 28, my_status: 'Schaue', my_episodes: 5 },
    { module: 'films', id: 7, kind: 'movie', title: 'Frieren Film', season_year: 2025, episodes: 1, my_status: null, my_episodes: null, copies: ['uhd'] },
    { module: 'anime', id: 9, kind: 'anime', title: 'Frieren 2', season_year: 2026, episodes: null, my_status: null, my_episodes: null }
  ];

  it('lists every entry with the own progress, the owned formats and a link that opens it', () => {
    render(<MemoryRouter><RelatedEntries items={items} /></MemoryRouter>);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/?view=anime&entry=4', '/?view=films&entry=7', '/?view=anime&entry=9']);
    expect(within(links[0]).getByText('Schaue · 5 / 28')).toBeTruthy();
    expect(within(links[1]).getByText('In der Sammlung: 4K UHD')).toBeTruthy();
    expect(within(links[2]).getByText('Nicht auf deiner Liste')).toBeTruthy();
    expect(viewSearch(relatedPath(items[0]).slice(1), 'anime')).toBe('?view=anime');
  });

  it('the strip in the head shows two and leads to "Infos"', () => {
    const show = vi.fn();
    render(<MemoryRouter><RelatedEntries strip items={items} onShowInfo={show} /></MemoryRouter>);
    expect(screen.getAllByRole('link')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Alle 3 Einträge unter „Infos“' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dazu gehört: Anime, Film' }));
    expect(show).toHaveBeenCalledTimes(2);
  });
});

describe('scroll position of the series page', () => {
  const Page = () => {
    const navigate = useNavigate();
    useDetailScroll(true);
    return (
      <>
        <button onClick={() => navigate({ search: '?tab=infos' }, { replace: true })}>tab</button>
        <button onClick={() => navigate('/manga/2')}>other</button>
      </>
    );
  };

  it('a change of the tab keeps it, another series starts at the top', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.stubGlobal('scrollY', 500);
    render(<MemoryRouter initialEntries={['/manga/1']}><Page /></MemoryRouter>);
    scrollTo.mockClear();
    fireEvent.click(screen.getByText('tab'));
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('other'));
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockRestore();
  });
});
