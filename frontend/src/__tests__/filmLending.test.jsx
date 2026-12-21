// The lending box of the copy dialog of "Filme & Serien": "Zuletzt" chips from GET /api/lend/recent and the shelf's
// people (never the owner), "Andere Person …" for a typed name, and giving a lent disc back.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import FilmCopyDialog, { lendChips } from '../components/films/FilmCopyDialog';
import { fakeResponse } from './fakeResponse';
import { clearDataCache } from '../utils/dataCache';

afterEach(() => { vi.unstubAllGlobals(); clearDataCache(); });

const user = { id: 1, username: 'max', role: 'editor' };
const shelves = [{ id: 1, name: 'Sammlung', role: 'owner', people: [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena' }] }];
const titles = [{ id: 5, title: 'Dune', kind: 'movie', season_year: 2024 }];

describe('lendChips', () => {
  it('puts the last borrower and the recent names first, then the other people, never the owner, at most five', () => {
    const recent = { last: { user_id: null, name: 'Felix' }, names: ['Felix', 'Sarah'] };
    expect(lendChips(recent, shelves[0].people, 1).map((c) => c.name)).toEqual(['Felix', 'Sarah', 'lena']);
    expect(lendChips({ last: { user_id: 2, name: 'lena' }, names: [] }, shelves[0].people, 2).map((c) => c.name)).toEqual(['max']);
    const many = { last: null, names: ['a', 'b', 'c', 'd', 'e', 'f'] };
    expect(lendChips(many, [], null)).toHaveLength(5);
  });
});

describe('FilmCopyDialog lending', () => {
  it('lends with one tap from "Zuletzt" and with a typed name', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      if (String(url).includes('/api/lend/recent')) return fakeResponse(200, { items: [{ user_id: null, name: 'Felix' }] });
      return fakeResponse(201, { copy: { id: 9 } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();
    render(<FilmCopyDialog titles={titles} shelves={shelves} user={user} onClose={() => {}} onSaved={onSaved} onRemoved={() => {}} />);
    fireEvent.change(screen.getByLabelText('Film oder Serie'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Blu-ray' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Felix' }));
    expect(screen.getByText('Wird an Felix verliehen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post[1].body).lent).toEqual({ name: 'Felix' });
  });

  it('gives a lent disc back, and "Andere Person …" sends the typed name', async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('/api/lend/recent')) return fakeResponse(200, { items: [] });
      return fakeResponse(200, { copy: { id: 9 } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const copy = { id: 9, anime_id: 5, shelf_id: 1, title: 'Dune', format: 'dvd', owner_user_id: 1, lent_to: 'Lea', lent_at: '2026-08-01' };
    const onSaved = vi.fn();
    const view = render(<FilmCopyDialog copy={copy} titles={titles} shelves={shelves} user={user} onClose={() => {}} onSaved={onSaved} onRemoved={() => {}} />);
    expect(screen.getByText(/Verliehen an Lea seit/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zurückbekommen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    let put = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1);
    expect(JSON.parse(put[1].body).lent).toBeNull();
    view.unmount();

    render(<FilmCopyDialog copy={{ ...copy, lent_to: null, lent_at: null }} titles={titles} shelves={shelves} user={user} onClose={() => {}} onSaved={onSaved} onRemoved={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Andere Person …' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Tom ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    put = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT').at(-1);
    expect(JSON.parse(put[1].body).lent).toEqual({ name: 'Tom' });
  });
});
