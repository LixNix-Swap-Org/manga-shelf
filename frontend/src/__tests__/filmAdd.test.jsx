// Adding from the tab "Filme & Serien": the dialog asks TMDB for films and shows only, says why it cannot search without
// a key, and creates a film by hand; the reasons of "Heute Abend" and "Jetzt schauen" on a title already seen.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddAnimeModal, { SOURCES_KEY, SEARCH_KIND_KEY } from '../components/modals/AddAnimeModal';
import TonightPanel from '../components/films/TonightPanel';
import { fakeResponse } from './fakeResponse';
import { clearDataCache } from '../utils/dataCache';

afterEach(() => { vi.unstubAllGlobals(); clearDataCache(); localStorage.clear(); });

const sources = (key) => ({ anilist: { enabled: true, available: true }, mal: { enabled: true, available: true }, tmdb: { enabled: true, available: key } });

describe('AddAnimeModal filmsOnly', () => {
  it('searches TMDB for films and shows and leaves the remembered anime choice alone', async () => {
    localStorage.setItem(SEARCH_KIND_KEY, 'anime');
    const search = vi.fn(async () => ({ results: [], sources_used: ['tmdb'], sources_available: ['tmdb'] }));
    render(<AddAnimeModal isOpen filmsOnly onClose={vi.fn()} search={search} onAdd={vi.fn()} sources={sources(true)} />);
    expect(screen.getByRole('heading', { name: 'Film oder Serie hinzufügen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'AniList' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Anime' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Titel suchen'), { target: { value: 'Dune' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    expect(search.mock.calls[0][1]).toMatchObject({ sources: ['tmdb'], kind: 'all' });
    fireEvent.click(screen.getByRole('button', { name: 'Filme' }));
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    expect(search.mock.calls[1][1]).toMatchObject({ sources: ['tmdb'], kind: 'movie' });
    expect(localStorage.getItem(SEARCH_KIND_KEY)).toBe('anime');
    expect(localStorage.getItem(SOURCES_KEY)).toBeNull();
  });

  it('explains the missing key and creates a film by hand', async () => {
    const onAdd = vi.fn(async () => ({ id: 3 }));
    render(<AddAnimeModal isOpen filmsOnly onClose={vi.fn()} search={vi.fn()} onAdd={onAdd} sources={sources(false)} />);
    expect(screen.getByTestId('film-search-no-key').textContent).toContain('TMDB');
    fireEvent.click(screen.getByRole('button', { name: 'Von Hand anlegen' }));
    expect(screen.getByLabelText('Art').value).toBe('movie');
    expect(screen.queryByLabelText('Folgen (optional)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Titel'), { target: { value: 'Dune' } });
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ title: 'Dune', episodes: null, kind: 'movie', manga_id: null }));
  });
});

describe('TonightPanel', () => {
  it('speaks to the reader and starts a title already seen again', async () => {
    const item = (id, title, reasons) => ({ anime_id: id, title, kind: 'movie', reasons: { wanted_by: [], seen_by: [], minutes: null, owned_format: null, ...reasons } });
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('/tonight')
      ? fakeResponse(200, { items: [item(1, 'Dune', { wanted_by_me: true, wanted_by: ['lena'], lent_out: true }), item(2, 'Inception', { seen_by_me: true, owned_format: 'bluray' })] })
      : fakeResponse(200, { shelves: [] }))));
    const onWatch = vi.fn();
    render(<TonightPanel user={{ id: 1 }} canEdit onWatch={onWatch} />);
    expect(await screen.findByText('Auf deiner Liste')).toBeTruthy();
    expect(screen.getByText('Auf der Liste von lena')).toBeTruthy();
    expect(screen.getByText('Euer Exemplar ist gerade verliehen')).toBeTruthy();
    expect(screen.getByText('In eurer Sammlung (Blu-ray)')).toBeTruthy();
    const [first, second] = screen.getAllByRole('button', { name: 'Jetzt schauen' });
    fireEvent.click(first);
    fireEvent.click(second);
    expect(onWatch.mock.calls).toEqual([[1, { again: false }], [2, { again: true }]]);
  });
});
