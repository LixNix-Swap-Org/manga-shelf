// "Zu erledigen" on the shelf: GET /api/todo as a short list with links to the series.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TodoList, { compactVolumes, splitTodo, todoText } from '../components/dashboard/TodoList';
import { recordToasts } from './toastLog';
import { fakeResponse } from './fakeResponse';

afterEach(() => { vi.unstubAllGlobals(); });

const items = [
  { kind: 'elsewhere', manga_id: 1, title: 'One Piece', count: 1, volumes: ['57'], shelf_name: 'Familie' },
  { kind: 'overdue', manga_id: 2, title: 'Frieren', count: 2, volumes: ['13', '14'] },
  { kind: 'gap', manga_id: 3, title: 'Blue Lock', count: 3, volumes: ['24', '25', '26'] },
  { kind: 'gap', manga_id: 4, title: 'Dandadan', count: 1, volumes: ['3'] }
];

describe('todoText', () => {
  it('names the volumes for each kind', () => {
    expect(todoText(items[0])).toBe('One Piece: Band 57 steht schon im Regal „Familie“');
    expect(todoText(items[1])).toBe('Frieren: Bände 13, 14 sollten erschienen sein');
    expect(todoText(items[2])).toBe('Blue Lock: 3 Bände fehlen (24–26)');
    expect(todoText(items[3])).toBe('Dandadan: Band 3 fehlt');
  });

  it('names the borrower and the months of a long lending', () => {
    expect(todoText({ kind: 'lent', manga_id: 5, title: 'Naruto', count: 1, volumes: ['4'], lent_to: 'Mia', days: 95 }))
      .toBe('Naruto: Band 4 seit 3 Monaten an Mia verliehen');
    expect(todoText({ kind: 'lent', manga_id: 5, title: 'Naruto', count: 3, volumes: ['4', '5', '6'], lent_to: 'Mia', days: 400 }))
      .toBe('Naruto: Bände 4–6 seit 13 Monaten an Mia verliehen');
  });

  it('counts weeks below a month (short loan periods)', () => {
    expect(todoText({ kind: 'lent', manga_id: 5, title: 'Naruto', count: 1, volumes: ['4'], lent_to: 'Mia', days: 15 }))
      .toBe('Naruto: Band 4 seit 2 Wochen an Mia verliehen');
    expect(todoText({ kind: 'lent', manga_id: 5, title: 'Naruto', count: 2, volumes: ['4', '5'], lent_to: 'Mia', days: 8 }))
      .toBe('Naruto: Bände 4, 5 seit 1 Woche an Mia verliehen');
    expect(todoText({ kind: 'lent', manga_id: 5, title: 'Naruto', count: 1, volumes: ['4'], lent_to: 'Mia', days: 31 }))
      .toBe('Naruto: Band 4 seit 1 Monat an Mia verliehen');
  });
});

describe('compactVolumes', () => {
  it('turns three or more consecutive numbers into a range and keeps the rest', () => {
    expect(compactVolumes(['21', '22', '23', '24', '113'])).toBe('21–24, 113');
    expect(compactVolumes(['6', '7'])).toBe('6, 7');
    expect(compactVolumes(['1', '2', '3', '12.5', '13', '14', '15'])).toBe('1–3, 12.5, 13–15');
    expect(compactVolumes([])).toBe('');
  });
});

describe('splitTodo', () => {
  it('keeps the tasks and counts the series that only have gaps', () => {
    expect(splitTodo({ total: 4, items })).toMatchObject({ taskCount: 2, gapSeries: 2 });
    expect(splitTodo({ total: 2, items: items.slice(0, 2) })).toMatchObject({ taskCount: 2, gapSeries: 0 });
    // more than 100 tasks: the answer holds no gap, every entry counts
    expect(splitTodo({ total: 140, items: items.slice(0, 2) })).toMatchObject({ taskCount: 140, gapSeries: 0 });
    expect(splitTodo({ total: 60, items: [items[0], ...Array.from({ length: 50 }, (_, i) => ({ ...items[2], manga_id: 100 + i }))] }))
      .toMatchObject({ taskCount: 1, gapSeries: 59 });
  });
});

describe('TodoList', () => {
  afterEach(() => { cleanupToasts?.(); cleanupToasts = null; });
  let cleanupToasts = null;

  it('shows the tasks, the gaps as one line with the shopping list, and counts only the tasks', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { total: 4, items }));
    vi.stubGlobal('fetch', fetchMock);
    const onCount = vi.fn();
    const onShowShopping = vi.fn();
    render(<MemoryRouter><TodoList shelfId="5" onCount={onCount} onShowShopping={onShowShopping} /></MemoryRouter>);
    const region = await screen.findByRole('region', { name: 'Zu erledigen (2)' });
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/todo?shelf_id=5');
    expect(onCount).toHaveBeenCalledWith(2);
    const rows = within(region).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[2].textContent).toContain('2 Reihen mit fehlenden Bänden');
    expect(within(region).getByRole('link', { name: '„One Piece“ öffnen' }).getAttribute('href')).toBe('/manga/1');
    fireEvent.click(within(region).getByRole('button', { name: 'Einkaufsliste öffnen' }));
    expect(onShowShopping).toHaveBeenCalledTimes(1);
    fireEvent.click(within(region).getByRole('button', { name: 'Alle 4 zeigen' }));
    expect(within(region).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('One Piece'), expect.stringContaining('Frieren'), expect.stringContaining('Blue Lock'), expect.stringContaining('Dandadan')
    ]);
    fireEvent.click(within(region).getByRole('button', { name: 'Weniger zeigen' }));
    expect(within(region).getAllByRole('listitem')).toHaveLength(3);
  });

  it('with only gaps the heading has no count and the menu gets none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { total: 2, items: items.slice(2) })));
    const onCount = vi.fn();
    render(<MemoryRouter><TodoList onCount={onCount} /></MemoryRouter>);
    const region = await screen.findByRole('region', { name: 'Zu erledigen' });
    expect(onCount).toHaveBeenLastCalledWith(0);
    expect(within(region).getAllByRole('listitem')).toHaveLength(1);
    expect(within(region).queryByRole('button', { name: 'Einkaufsliste öffnen' })).toBeNull();
  });

  it('gives a long lending back right in the list, with undo', async () => {
    const lent = {
      kind: 'lent', manga_id: 7, title: 'Naruto', count: 1, volumes: ['4'], lent_to: 'Mia', days: 120,
      copies: [{ volume_id: 70, copy_id: 700, lent: { name: 'Mia', at: '2026-08-01' } }]
    };
    let answers = [{ total: 1, items: [lent] }, { total: 0, items: [] }, { total: 1, items: [lent] }];
    const fetchMock = vi.fn(async (url, init = {}) => {
      if (String(url).startsWith('/api/todo')) return fakeResponse(200, answers.length > 1 ? answers.shift() : answers[0]);
      if (init.method === 'PUT') return fakeResponse(200, { success: true });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const toasts = recordToasts();
    cleanupToasts = toasts.stop;
    const onChanged = vi.fn();
    render(<MemoryRouter><TodoList canEdit onChanged={onChanged} /></MemoryRouter>);
    const button = await screen.findByRole('button', { name: 'Zurückbekommen: „Naruto“ von Mia' });
    expect(button.textContent).toBe('Zurückbekommen');
    fireEvent.click(button);
    await waitFor(() => expect(toasts.messages('success')).toEqual(['Naruto: Band 4 von Mia zurückbekommen']));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put[0]).toBe('/api/volumes/70/copies/700');
    expect(JSON.parse(put[1].body)).toEqual({ lent: null });
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());

    await act(async () => { await toasts.last().action.onClick(); });
    const undo = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')[1];
    expect(JSON.parse(undo[1].body)).toEqual({ lent: { name: 'Mia', at: '2026-08-01' } });
    await waitFor(() => expect(toasts.messages('info')).toEqual(['Rückgabe rückgängig gemacht']));
    expect(await screen.findByRole('button', { name: 'Zurückbekommen: „Naruto“ von Mia' })).toBeTruthy();
  });

  it('a lent disc of a module: no volumes in the text, its own PUT path and link', async () => {
    const disc = {
      kind: 'lent', module: 'films', anime_id: 9, title: 'Dune', count: 1, volumes: [], lent_to: 'Lea', days: 142, link: '/?view=films&tab=sammlung',
      copies: [{ copy_id: 31, path: '/api/films/copies/31', lent: { name: 'Lea', at: '2026-08-01' } }]
    };
    expect(todoText(disc)).toBe('Dune: seit 4 Monaten an Lea verliehen');
    expect(todoText({ ...disc, days: 20 })).toBe('Dune: seit 2 Wochen an Lea verliehen');
    let open = true;
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'PUT') { open = false; return fakeResponse(200, { copy: {} }); }
      return fakeResponse(200, open ? { total: 1, items: [disc] } : { total: 0, items: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const toasts = recordToasts();
    cleanupToasts = toasts.stop;
    render(<MemoryRouter><TodoList canEdit /></MemoryRouter>);
    expect((await screen.findByRole('link', { name: '„Dune“ öffnen' })).getAttribute('href')).toBe('/?view=films&tab=sammlung');
    fireEvent.click(screen.getByRole('button', { name: 'Zurückbekommen: „Dune“ von Lea' }));
    await waitFor(() => expect(toasts.messages('success')).toEqual(['Dune: von Lea zurückbekommen']));
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put[0]).toBe('/api/films/copies/31');
    expect(JSON.parse(put[1].body)).toEqual({ lent: null });
  });

  it('offers no giving back without edit rights or without copies', async () => {
    const lent = { kind: 'lent', manga_id: 7, title: 'Naruto', count: 1, volumes: ['4'], lent_to: 'Mia', days: 120 };
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { total: 1, items: [lent, { ...lent, manga_id: 8, title: 'Bleach', copies: [{ volume_id: 1, copy_id: 2, lent: { name: 'Mia', at: '2026-01-01' } }] }] })));
    render(<MemoryRouter><TodoList /></MemoryRouter>);
    await screen.findByRole('region');
    expect(screen.queryByRole('button', { name: /^Zurückbekommen/ })).toBeNull();
  });

  it('stays hidden offline, when nothing is open and on an error', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { total: 0, items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const off = render(<MemoryRouter><TodoList enabled={false} /></MemoryRouter>);
    expect(fetchMock).not.toHaveBeenCalled();
    off.unmount();
    render(<MemoryRouter><TodoList /></MemoryRouter>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region')).toBeNull();
  });
});
