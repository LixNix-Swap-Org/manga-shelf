// Covers bulk editing of volumes and its supporting hook.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../utils/offlineStore', () => ({
  loadMangaDetail: vi.fn(async () => null),
  updateCachedManga: vi.fn(async () => {}),
  syncOfflineCopy: vi.fn(async () => true)
}));

import MangaDetail from '../MangaDetail';
import { clearDataCache } from '../utils/dataCache';
import useVolumeSelection, { rangeBetween } from '../hooks/useVolumeSelection';
import useVolumeActions, { BULK_UNDO_MS } from '../hooks/useVolumeActions';
import BulkActionBar, { bulkDeleteConfirmText, bulkStatusLossText } from '../components/detail/BulkActionBar';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';

const vols = (...ids) => ids.map((id) => ({ id }));

describe('useVolumeSelection', () => {
  it('rangeBetween follows the visible order in both directions', () => {
    expect(rangeBetween([5, 3, 9, 1], 3, 1)).toEqual([3, 9, 1]);
    expect(rangeBetween([5, 3, 9, 1], 1, 5)).toEqual([5, 3, 9, 1]);
    expect(rangeBetween([5, 3], 7, 3)).toEqual([3]);
  });

  it('toggles single volumes, Shift selects the range since the last click, Shift on a selected one clears it', () => {
    const order = [10, 11, 12, 13, 14];
    const { result } = renderHook(() => useVolumeSelection({ volumes: vols(...order) }));
    act(() => result.current.toggleMode());
    expect(result.current.active).toBe(true);
    act(() => result.current.toggle(11, { orderedIds: order }));
    act(() => result.current.toggle(13, { range: true, orderedIds: order }));
    expect(result.current.ids.sort()).toEqual([11, 12, 13]);
    act(() => result.current.toggle(12, { range: true, orderedIds: order }));
    expect(result.current.ids).toEqual([11]);
    act(() => result.current.selectAll([10, 14]));
    expect(result.current.count).toBe(2);
    expect(result.current.isSelected(14)).toBe(true);
    act(() => result.current.toggleMode());
    expect([result.current.active, result.current.count]).toEqual([false, 0]);
  });

  it('drops ids of volumes that disappeared (deleted elsewhere or by the bulk edit)', () => {
    const { result, rerender } = renderHook(({ volumes }) => useVolumeSelection({ volumes }), { initialProps: { volumes: vols(1, 2, 3) } });
    act(() => result.current.selectAll([1, 2, 3]));
    rerender({ volumes: vols(1, 3) });
    expect(result.current.ids.sort()).toEqual([1, 3]);
  });
});

describe('BulkActionBar', () => {
  const props = (over = {}) => ({
    count: 3, visibleCount: 5, allVisibleSelected: false, onSelectAllVisible: vi.fn(), onClear: vi.fn(), onClose: vi.fn(),
    onApply: vi.fn(async () => true), userId: 4, readerId: 4, ...over
  });

  it('every button sends its change', async () => {
    const p = props({ readerId: 9 });
    render(<BulkActionBar {...p} />);
    expect(screen.getByText('3 Bände ausgewählt')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Im Besitz' }));
    expect(p.onApply.mock.calls[0][0]).toEqual({ owners: { add: [4] }, set: { purchase_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } });

    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    fireEvent.change(screen.getByLabelText('Neuer Status'), { target: { value: 'Vorbestellt' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith({ set: { status: 'Vorbestellt' } }, 'auf „Vorbestellt“ gesetzt');
    expect(screen.queryByLabelText('Neuer Status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Preis' }));
    fireEvent.change(screen.getByLabelText('Preis in €'), { target: { value: ' 7,50 ' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith({ set: { price: '7,50' } }, 'mit Preis 7,50 € gespeichert');

    fireEvent.click(screen.getByRole('button', { name: 'Kaufdatum' }));
    fireEvent.change(screen.getByLabelText('Kaufdatum'), { target: { value: '2024-05-01' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith({ set: { purchase_date: '2024-05-01' } }, 'mit neuem Kaufdatum gespeichert');

    fireEvent.click(screen.getByRole('button', { name: 'Gelesen' }));
    expect(p.onApply).toHaveBeenLastCalledWith({ read: { read: true, user_id: 9 } }, 'als gelesen markiert');
    fireEvent.click(screen.getByRole('button', { name: 'Ungelesen' }));
    expect(p.onApply).toHaveBeenLastCalledWith({ read: { read: false, user_id: 9 } }, 'als ungelesen markiert');
  });

  it('a status change that takes owned volumes out of "Im Besitz" asks first; no answer, no change', async () => {
    const owned = { id: 1, status: 'Vorhanden', copies: [{ id: 7, owner_user_id: null, price: 9.5, lent_to: 'Tom' }] };
    const placeholder = { id: 2, status: 'Vorhanden', copies: [{ id: 8, owner_user_id: null, price: null }] };
    const missing = { id: 3, status: 'Fehlt', copies: [] };
    expect(bulkStatusLossText('Vorhanden', [owned])).toBeNull();
    expect(bulkStatusLossText('Fehlt', [placeholder, missing])).toBeNull();
    expect(bulkStatusLossText('Fehlt', [owned, placeholder, missing])).toBe('1 ausgewählter Band ist im Besitz: Sein Exemplar wird entfernt, mit Besitzer, Kaufpreis, Kaufdatum, Zustand und Ausleihe. Direkt danach lässt sich das 30 Sekunden lang rückgängig machen.');
    expect(bulkStatusLossText('Fehlt', [owned, { ...owned, id: 4 }])).toMatch(/^2 ausgewählte Bände sind im Besitz/);

    const confirmStatus = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const p = props({ confirmStatus, selectedVolumes: [owned, missing] });
    render(<BulkActionBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    fireEvent.change(screen.getByLabelText('Neuer Status'), { target: { value: 'Fehlt' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(confirmStatus).toHaveBeenCalledWith(bulkStatusLossText('Fehlt', [owned]));
    expect(p.onApply).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenCalledWith({ set: { status: 'Fehlt' } }, 'auf „Fehlt noch“ gesetzt');
  });

  it('delete asks first; the visible-selection button switches to clearing', async () => {
    const confirmDelete = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const p = props({ confirmDelete });
    const { rerender } = render(<BulkActionBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(confirmDelete).toHaveBeenCalledWith(bulkDeleteConfirmText(3)));
    expect(p.onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(p.onApply).toHaveBeenCalledWith({ delete: true }, 'gelöscht'));

    fireEvent.click(screen.getByRole('button', { name: 'Alle sichtbaren (5)' }));
    expect(p.onSelectAllVisible).toHaveBeenCalled();
    rerender(<BulkActionBar {...p} allVisibleSelected />);
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl aufheben' }));
    expect(p.onClear).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl beenden' }));
    expect(p.onClose).toHaveBeenCalled();
  });

  it('actions are disabled without a selection', () => {
    render(<BulkActionBar {...props({ count: 0 })} />);
    expect(screen.getByText('Keine Bände ausgewählt')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Im Besitz' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Löschen' }).disabled).toBe(true);
  });

  it('without a selection a phone reads what to tap instead of nine dead tiles', () => {
    const { rerender } = render(<BulkActionBar {...props({ count: 0 })} />);
    const hint = screen.getByText('Tippe die Bände an, die du ändern willst.');
    expect(hint.className).toContain('sm:hidden');
    expect(document.querySelector('[data-bulk-actions]').className).toContain('max-sm:!hidden');
    rerender(<BulkActionBar {...props({ count: 1 })} />);
    expect(screen.queryByText('Tippe die Bände an, die du ändern willst.')).toBeNull();
    expect(document.querySelector('[data-bulk-actions]').className).not.toContain('max-sm:!hidden');
  });

  it('offers the Besitzer panel to admins when other shelf members can own volumes', async () => {
    const people = [
      { user_id: 4, username: 'Max', role: 'admin' },
      { user_id: 7, username: 'Felix', role: 'editor' },
      { user_id: 9, username: 'Gast', role: 'visitor' }
    ];
    const pEditor = props({ people, user: { id: 7, role: 'editor' }, userId: 7 });
    const { rerender } = render(<BulkActionBar {...pEditor} />);
    expect(screen.queryByRole('button', { name: 'Besitzer' })).toBeNull();

    const p = props({ people, user: { id: 4, role: 'admin' } });
    rerender(<BulkActionBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Besitzer' }));
    expect(screen.getByLabelText('Für wen?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Für wen?'), { target: { value: '7' } });
    // the action names what happens, not the toast that follows
    expect([...screen.getByLabelText('Besitzer').options].map((o) => o.textContent)).toEqual(['Nur diese Person', 'Hinzufügen', 'Entfernen']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith(
      { owners: { add: [7], remove: [4] }, set: { purchase_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } },
      'Besitzer: Felix'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Besitzer' }));
    fireEvent.change(screen.getByLabelText('Besitzer'), { target: { value: 'add' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith(
      { owners: { add: [7] }, set: { purchase_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } },
      'Felix als Besitzer eingetragen'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Besitzer' }));
    fireEvent.change(screen.getByLabelText('Besitzer'), { target: { value: 'remove' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith(
      { owners: { remove: [7] } },
      'Felix besitzt den Band nicht mehr'
    );
  });
});

describe('useVolumeActions.handleBulkEdit', () => {
  let toasts;
  beforeEach(() => { toasts = recordToasts(); });
  afterEach(() => {
    toasts.stop();
    vi.unstubAllGlobals();
  });

  const editor = { id: 4, username: 'ed', role: 'editor' };
  const setup = () => {
    const fetchManga = vi.fn(async () => {});
    const hook = renderHook(() => useVolumeActions({ id: '7', user: editor, canEdit: true, selectedReaderId: 4, fetchManga, volumes: [] }));
    return { fetchManga, hook };
  };
  const bodies = (fetchMock) => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

  it('sends one request, refetches once and offers a 10 s undo that sends the undo token back in one request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(fakeResponse(200, { success: true, updated: 2, ids: [1, 2], not_found: [], undo_token: 'tok-1' }))
      .mockResolvedValueOnce(fakeResponse(200, { success: true, restored: [1, 2], conflicts: [], not_found: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchManga, hook } = setup();

    let ok;
    await act(async () => { ok = await hook.result.current.handleBulkEdit([1, 2], { set: { status: 'Vorhanden' } }, 'auf „Vorhanden“ gesetzt'); });
    expect(ok).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/volumes/bulk');
    expect(bodies(fetchMock)[0]).toEqual({ ids: [1, 2], set: { status: 'Vorhanden' } });
    expect(fetchManga).toHaveBeenCalledTimes(1);
    const toast = toasts.last();
    expect(toast.message).toBe('2 Bände auf „Vorhanden“ gesetzt');
    expect(toast.duration).toBe(BULK_UNDO_MS);
    expect(BULK_UNDO_MS).toBe(30000);

    await act(async () => { await toast.action.onClick(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies(fetchMock)[1]).toEqual({ revert: 'tok-1' });
    expect(fetchManga).toHaveBeenCalledTimes(2);
    expect(toasts.messages('error')).toEqual([]);
  });

  it('offers no undo when the answer carries no token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { success: true, updated: 1, ids: [1], not_found: [] })));
    const { hook } = setup();
    await act(async () => { await hook.result.current.handleBulkEdit([1], { set: { priority: 1 } }, 'gespeichert'); });
    expect(toasts.last().action).toBeNull();
  });

  it('counts only the volumes actually marked read and names the skipped ones', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { success: true, updated: 6, ids: [1, 2, 3, 4, 5, 6], not_found: [], read_skipped: [6], undo_token: 't' })));
    const { hook } = setup();
    await act(async () => { await hook.result.current.handleBulkEdit([1, 2, 3, 4, 5, 6], { read: { read: true, user_id: 4 } }, 'als gelesen markiert'); });
    expect(toasts.last().message).toBe('5 Bände als gelesen markiert (1 Band nicht im Besitz übersprungen)');
  });

  it('reports the server error and does not refetch on a refused request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(400, { error: 'Ungültiger Preis', code: 'BULK_FIELD' })));
    const { fetchManga, hook } = setup();
    let ok;
    await act(async () => { ok = await hook.result.current.handleBulkEdit([1], { set: { price: 'x' } }, 'gespeichert'); });
    expect(ok).toBe(false);
    expect(toasts.messages('error')).toEqual(['Ungültiger Preis']);
    expect(fetchManga).not.toHaveBeenCalled();
  });

  it('an undo of deleted volumes reports the ones whose number was taken again', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(fakeResponse(200, { success: true, updated: 1, ids: [1], undo_token: 'tok-2', deleted: true }))
      .mockResolvedValueOnce(fakeResponse(409, {
        success: false, restored: [], not_found: [], error: 'Band 1 existiert bereits (Fehlt).', code: 'VOLUME_DUPLICATE',
        conflicts: [{ id: 1, status: 409, code: 'VOLUME_DUPLICATE', error: 'Band 1 existiert bereits (Fehlt).' }]
      }));
    vi.stubGlobal('fetch', fetchMock);
    const { hook } = setup();
    await act(async () => { await hook.result.current.handleBulkEdit([1], { delete: true }, 'gelöscht'); });
    expect(toasts.last().message).toBe('1 Band gelöscht');
    await act(async () => { await toasts.last().action.onClick(); });
    expect(bodies(fetchMock)[1]).toEqual({ revert: 'tok-2' });
    expect(toasts.messages('error')).toEqual(['1 Band konnte nicht wiederhergestellt werden: Band 1 existiert bereits (Fehlt).']);
  });

  it('an expired undo shows the server text; volumes deleted meanwhile are named', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(fakeResponse(200, { success: true, updated: 2, ids: [1, 2], undo_token: 'tok-3' }))
      .mockResolvedValueOnce(fakeResponse(410, { error: 'Rückgängig ist nicht mehr möglich (abgelaufen oder schon ausgeführt)', code: 'BULK_UNDO_EXPIRED' }))
      .mockResolvedValueOnce(fakeResponse(200, { success: true, updated: 2, ids: [1, 2], undo_token: 'tok-4' }))
      .mockResolvedValueOnce(fakeResponse(200, { success: true, restored: [1], conflicts: [], not_found: [2] }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchManga, hook } = setup();
    await act(async () => { await hook.result.current.handleBulkEdit([1, 2], { set: { priority: 1 } }, 'gespeichert'); });
    await act(async () => { await toasts.last().action.onClick(); });
    expect(toasts.messages('error')).toEqual(['Rückgängig ist nicht mehr möglich (abgelaufen oder schon ausgeführt)']);
    expect(fetchManga).toHaveBeenCalledTimes(2);

    await act(async () => { await hook.result.current.handleBulkEdit([1, 2], { set: { priority: 1 } }, 'gespeichert'); });
    await act(async () => { await toasts.last().action.onClick(); });
    expect(toasts.messages('info')).toEqual(['1 Band wurde inzwischen gelöscht und bleibt unverändert.']);
  });
});

describe('MangaDetail selection wiring', () => {
  const editor = { id: 2, username: 'ed', role: 'editor' };
  const volume = (id, number, status = 'Fehlt') => ({ id, volume_number: number, type: 'volume', status, owners: [], read_users: [] });
  const MANGA = {
    id: 5, title: 'Auswahl Reihe', status: 'Laufend', total_volumes: 3, reader_stats: [],
    volumes: [volume(51, '1'), volume(52, '2'), volume(53, '3')]
  };
  let toasts;
  beforeEach(() => {
    toasts = recordToasts();
    clearDataCache();
    localStorage.clear();
    localStorage.setItem('mangashelf_volume_view_mode', 'grid');
  });
  afterEach(() => {
    toasts.stop();
    vi.unstubAllGlobals();
  });

  it('Auswählen, Shift range over the visible order, one bulk request and one reload', async () => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push([url, init.method || 'GET', init.body ? JSON.parse(init.body) : null]);
      if (url === '/api/mangas/5') return fakeResponse(200, MANGA);
      if (url.startsWith('/api/mangas/5/gaps')) return fakeResponse(200, { matched: false, gaps: [] });
      if (url === '/api/volumes/bulk') return fakeResponse(200, { success: true, updated: 3, ids: [51, 52, 53], not_found: [], undo_token: 'tok' });
      return fakeResponse(404, {});
    }));
    render(
      <MemoryRouter initialEntries={['/manga/5']}>
        <Routes><Route path="/manga/:id" element={<MangaDetail user={editor} />} /></Routes>
      </MemoryRouter>
    );
    await screen.findByText('Auswahl Reihe');
    fireEvent.click(screen.getByRole('button', { name: 'Auswählen' }));
    expect(screen.getByRole('region', { name: 'Sammelbearbeitung' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Band 1 auswählen' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Band 3 auswählen' }), { shiftKey: true });
    expect(screen.getByText('3 Bände ausgewählt')).toBeTruthy();

    const loads = () => calls.filter(([url]) => url === '/api/mangas/5').length;
    const before = loads();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Im Besitz' })); });
    const bulk = calls.filter(([url]) => url === '/api/volumes/bulk');
    expect(bulk).toHaveLength(1);
    expect(bulk[0][2]).toMatchObject({ ids: [51, 52, 53], owners: { add: [2] } });
    expect(loads() - before).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Auswahl beenden' }));
    expect(screen.queryByRole('region', { name: 'Sammelbearbeitung' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Band 1 auswählen' })).toBeNull();
  });
});
