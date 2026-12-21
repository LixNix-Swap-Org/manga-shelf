// "Filme & Serien": nothing is lost without a question or "Rückgängig" (restart, recap, franchise, copy dialog), lent
// discs in the statistics, the statistics tabs of the modules, and an open page that follows a module switch.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FilmExtras from '../components/films/FilmExtras';
import FilmCopyDialog from '../components/films/FilmCopyDialog';
import FranchisesPanel from '../components/films/FranchisesPanel';
import LentCard from '../components/modals/stats/LentCard';
import StatsPage from '../components/modals/StatsPage';
import useModules, { rememberModules } from '../hooks/useModules';
import { errorFromResponse } from '../utils/api';
import { subscribe } from '../utils/notify';
import { fakeResponse } from './fakeResponse';
import { clearDataCache } from '../utils/dataCache';

let toasts;
let stop;
beforeEach(() => { toasts = []; stop = subscribe((e) => { if (e.type === 'show') toasts.push(e.toast); }); });
afterEach(() => { stop(); vi.unstubAllGlobals(); vi.restoreAllMocks(); clearDataCache(); });

const moduleRow = (id, shown) => ({ id, name: id, beta: false, enabled: shown, hidden: false, shown });
const bodies = (fetchMock, method) => fetchMock.mock.calls.filter(([, init]) => init?.method === method).map(([url, init]) => [String(url), init.body ? JSON.parse(init.body) : null]);

describe('FilmExtras', () => {
  const entry = {
    on_list: true, rewatch_count: 1, dropped_season: null, dropped_episode: null, copies: [], franchises: [],
    recaps: [{ id: 3, season_number: 2, body: 'Was war', spoiler_free: false }]
  };
  const show = { id: 7, kind: 'tv', my_progress: { status: 'Schaue', episodes_watched: 8 } };
  const stub = () => {
    const mock = vi.fn(async (url, init) => {
      if (init?.method === 'POST' && String(url).endsWith('/rewatch')) return fakeResponse(200, { rewatch_count: 2, status: 'Schaue', undo_token: 'tok' });
      if (String(url).endsWith('/ratings')) return fakeResponse(200, { ratings: null });
      return fakeResponse(200, entry);
    });
    vi.stubGlobal('fetch', mock);
    return mock;
  };

  it('asks before a restart drops the counter, and the toast takes it back', async () => {
    const fetchMock = stub();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<FilmExtras anime={show} canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: 'Neu anfangen' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Dein Stand geht zurück auf Folge 0 (bisher 8 gesehen).'));
    expect(bodies(fetchMock, 'POST')).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Neu anfangen' }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    await act(async () => { await toasts[0].action.onClick(); });
    expect(bodies(fetchMock, 'POST').at(-1)).toEqual(['/api/films/entries/7/rewatch', { undo_token: 'tok' }]);
  });

  it('brings a deleted recap back with "Rückgängig"', async () => {
    const fetchMock = stub();
    render(<FilmExtras anime={show} canEdit />);
    fireEvent.click(await screen.findByRole('button', { name: 'Notiz löschen' }));
    await waitFor(() => expect(toasts.map((x) => x.message)).toEqual(['Notiz gelöscht']));
    await act(async () => { await toasts[0].action.onClick(); });
    expect(bodies(fetchMock, 'POST')).toEqual([['/api/films/entries/7/recaps', { season_number: 2, body: 'Was war', spoiler_free: false }]]);
  });
});

describe('FranchisesPanel', () => {
  it('puts a removed title back at its place', async () => {
    const item = (id, n) => ({ anime_id: id, title: `Teil ${id}`, kind: 'movie', entry_kind: 'movie', release_order: n, chronological_order: 3 - n });
    const franchise = { id: 1, name: 'Dune', default_order: 'release', items: [item(5, 1), item(6, 2)] };
    const fetchMock = vi.fn(async (url, init) => fakeResponse(200, init?.method === 'PUT' ? { franchise: { ...franchise, items: [item(6, 1)] } } : { items: [franchise] }));
    vi.stubGlobal('fetch', fetchMock);
    render(<FranchisesPanel entries={[]} canEdit />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Aus der Franchise nehmen' }))[0]);
    await waitFor(() => expect(toasts.map((x) => x.message)).toEqual(['Aus der Franchise genommen']));
    await act(async () => { await toasts[0].action.onClick(); });
    expect(bodies(fetchMock, 'PUT').map(([, body]) => body)).toEqual([
      { items: [{ anime_id: 6, entry_kind: 'movie' }], chronological: [6] },
      { items: [{ anime_id: 5, entry_kind: 'movie' }, { anime_id: 6, entry_kind: 'movie' }], chronological: [6, 5] }
    ]);
  });
});

describe('FilmCopyDialog', () => {
  it('asks before "Zurückbekommen" without "Speichern" is dropped, and closes at once when nothing changed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { items: [] })));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onClose = vi.fn();
    const copy = { id: 9, anime_id: 5, shelf_id: 1, title: 'Dune', format: 'dvd', owner_user_id: 1, price: 12.5, lent_to: 'Lea', lent_at: '2026-08-01' };
    render(<FilmCopyDialog copy={copy} titles={[]} shelves={[]} user={{ id: 1, role: 'editor' }} onClose={onClose} onSaved={() => {}} onRemoved={() => {}} />);
    expect(screen.getByLabelText('Preis').value).toBe('12,50');
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Zurückbekommen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
});

describe('statistics', () => {
  it('lists lent discs next to the manga', async () => {
    const disc = { copy_id: 1, title: 'Dune', format: 'bluray', shelf_name: 'Sammlung', lent_to: 'Lea', lent_at: '2026-08-01', link: '/?view=films&tab=sammlung' };
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { lent_out: [], borrowed: [], modules: { films: { lent_out: [disc], borrowed: [] } } })));
    render(<MemoryRouter><LentCard emptyText="leer" /></MemoryRouter>);
    expect((await screen.findByRole('link', { name: 'Dune (Blu-ray)' })).getAttribute('href')).toBe('/?view=films&tab=sammlung');
    expect(screen.getByText('an Lea seit 01.08.2026')).toBeTruthy();
    expect(screen.queryByText('leer')).toBeNull();
  });

  it('gives films their own tab and hides the tab of a module that is off', async () => {
    const list = { total: 4, by_kind: { anime: 0, tv: 1, movie: 3 }, watching: 1, completed: 2, planned: 1, per_user: [], insights: null };
    const films = { copies: 2, titles: 2, by_format: { bluray: 2 }, spent: 20, lent: 1, list };
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { summary: {}, publishers: [], user_reading_stats: [], modules: { films } })));
    rememberModules({ modules: [moduleRow('anime', false), moduleRow('films', true)] });
    const { container } = render(<MemoryRouter><StatsPage user={{ id: 1 }} tab="filme" /></MemoryRouter>);
    await waitFor(() => expect(container.querySelector('#stats-films-list')).toBeTruthy());
    expect(container.querySelector('#stats-films')).toBeTruthy();
    expect(container.querySelector('#stats-films-list').textContent).not.toContain('Anime');
    expect(screen.queryByText('Anime')).toBeNull();
    act(() => rememberModules({ modules: [moduleRow('anime', true), moduleRow('films', false)] }));
    expect(container.querySelector('#stats-films-list')).toBeNull();
    expect(screen.getByText('Anime')).toBeTruthy();
  });
});

describe('useModules({ watch })', () => {
  const Probe = () => <p>{useModules({ watch: true }).shown('films') ? 'an' : 'aus'}</p>;

  it('follows a switch made elsewhere: on focus and on MODULE_OFF; no answer keeps the last list', async () => {
    let answer = () => fakeResponse(200, { modules: [moduleRow('films', true)] });
    vi.stubGlobal('fetch', vi.fn(async () => answer()));
    render(<Probe />);
    expect(await screen.findByText('an')).toBeTruthy();
    answer = () => { throw new TypeError('offline'); };
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByText('an')).toBeTruthy();
    answer = () => fakeResponse(200, { modules: [moduleRow('films', false)] });
    await act(async () => { await errorFromResponse(fakeResponse(404, { error: 'Dieser Bereich ist ausgeschaltet', code: 'MODULE_OFF' })); });
    expect(await screen.findByText('aus')).toBeTruthy();
    answer = () => fakeResponse(200, { modules: [moduleRow('films', true)] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('an')).toBeTruthy();
  });
});
