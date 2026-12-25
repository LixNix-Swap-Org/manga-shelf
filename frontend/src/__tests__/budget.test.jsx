// Module "Mein Budget": the panel in the radar, both dialogs, the figures in the statistics and the price really paid
// from the shopping list through the outbox to the server.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BudgetPanel from '../components/budget/BudgetPanel';
import BudgetStatsCard from '../components/budget/BudgetStatsCard';
import PaidPriceDialog from '../components/budget/PaidPriceDialog';
import { freeAfter } from '../components/budget/paidPrice';
import ShoppingListView from '../components/dashboard/ShoppingListView';
import ReleaseRadarView from '../components/dashboard/ReleaseRadarView';
import Toaster from '../components/common/Toaster';
import { normalizeOutboxEntry, outboxRequest } from '../utils/outbox';
import { patchVolume } from '../utils/volumePatch';
import { normalizePubName } from '../utils/volumeHelpers';
import { clearDataCache } from '../utils/dataCache';
import { UNDO_MS } from '../utils/notify';
import { fakeResponse } from './fakeResponse';

// amounts carry a no-break space; queries by text see it as a plain one
const plain = (el) => el?.textContent.replaceAll('\u00a0', ' ');
const month = (key, over = {}) => ({ month: key, spent: 0, bought: 0, expected: 0, volumes: 0, unpriced: 0, free: 90, ...over });
const HISTORY = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const budgetOf = (over = {}) => ({
  limit: 90,
  counts: { orders: true, upcoming: true, missing: true },
  months: [
    month('2026-12', { spent: 20, bought: 2, expected: 15, volumes: 2, free: 55 }),
    month('2027-01', { expected: 77, volumes: 6, free: 13 }),
    month('2027-02', { expected: 93, volumes: 7, free: -3 }),
    month('2027-03', { expected: 12, volumes: 2, unpriced: 1, free: 78 })
  ],
  expected_now: [{ id: 1, price: 7 }],
  past_orders: { volumes: 0, total: 0 },
  undated_orders: 0,
  history: HISTORY.map((m) => ({ month: m, spent: m === '2026-11' ? 120 : 10, volumes: 1 })),
  year: { year: 2026, spent: 230, volumes: 12 },
  average: 46.67,
  without_date: 0,
  other_currency: 0,
  ...over
});
const tile = (key) => document.querySelector(`[data-testid="budget-months"] [data-month="${key}"]`);

afterEach(() => {
  cleanup();
  clearDataCache();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BudgetPanel', () => {
  it('shows this month and the next three against the limit', () => {
    render(<BudgetPanel budget={budgetOf()} save={vi.fn()} onShowOldOrders={vi.fn()} />);
    expect(screen.getByText(`Limit 90,00 € pro Monat, nur für dich sichtbar`)).toBeTruthy();
    expect(plain(tile('2026-12'))).toContain(`20,00 € ausgegeben, 15,00 € erwartet`);
    expect(plain(tile('2026-12'))).toContain(`55,00 € frei`);
    expect(plain(tile('2027-02'))).toContain(`3,00 € über dem Limit`);
    expect(plain(tile('2027-03'))).toContain('1 Band ohne Preis');
    expect(screen.queryByText(/Schon angekommen/)).toBeNull();
  });

  it('without a limit it shows the sums only and offers to set one', () => {
    const months = budgetOf().months.map((m) => ({ ...m, free: null }));
    render(<BudgetPanel budget={budgetOf({ limit: null, months })} save={vi.fn()} />);
    expect(screen.getByText('Noch kein Limit, nur für dich sichtbar')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limit festlegen' })).toBeTruthy();
    expect(screen.queryByText(/ frei$/)).toBeNull();
    expect(screen.queryByText('über dem Limit')).toBeNull();
  });

  it('keeps old orders out and leads to them; names what it left out', () => {
    const onShowOldOrders = vi.fn();
    render(<BudgetPanel budget={budgetOf({ past_orders: { volumes: 11, total: 80 }, undated_orders: 1, other_currency: 2 })} save={vi.fn()} onShowOldOrders={onShowOldOrders} />);
    expect(screen.getByText('11 Bestellungen mit Termin in der Vergangenheit')).toBeTruthy();
    expect(screen.getByText('1 Bestellung ohne Termin zählt hier nicht mit. Bände in anderen Währungen zählen nicht mit.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Durchgehen' }));
    expect(onShowOldOrders).toHaveBeenCalledTimes(1);
  });

  it('the dialog checks the amount, stores limit and kinds, and switches the limit off', async () => {
    const save = vi.fn(async () => budgetOf());
    const { container } = render(<><BudgetPanel budget={budgetOf()} save={save} /><Toaster /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Limit ändern' }));
    const dialog = screen.getByRole('dialog', { name: 'Monatslimit' });
    expect(container.contains(dialog)).toBe(false); // in <body>, not inside the blurred panel
    const input = screen.getByLabelText('So viel möchte ich im Monat höchstens ausgeben');
    for (const bad of ['', '0', '10001', 'abc']) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
      expect(within(dialog).getByRole('alert').textContent).toContain('Bitte einen Betrag');
    }
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '75,50' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Fehlende Bände mit Termin/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).toHaveBeenCalledWith({ limit: 75.5, orders: true, upcoming: true, missing: false });
    expect(screen.getByText('Monatslimit gespeichert')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Limit ändern' }));
    fireEvent.click(screen.getByRole('button', { name: 'Limit ausschalten' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).toHaveBeenLastCalledWith({ limit: null });
  });

  it('the dialog reads "1.200" as twelve hundred', async () => {
    const save = vi.fn(async () => budgetOf());
    render(<BudgetPanel budget={budgetOf()} save={save} />);
    fireEvent.click(screen.getByRole('button', { name: 'Limit ändern' }));
    fireEvent.change(screen.getByLabelText('So viel möchte ich im Monat höchstens ausgeben'), { target: { value: '1.200 €' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ limit: 1200 })));
  });

  it('a failed save keeps the dialog and its input', async () => {
    const save = vi.fn(async () => { throw new Error('weg'); });
    render(<><BudgetPanel budget={budgetOf()} save={save} /><Toaster /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Limit ändern' }));
    fireEvent.change(screen.getByLabelText(/So viel möchte ich/), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Speichern' }).disabled).toBe(false));
    expect(screen.getByLabelText(/So viel möchte ich/).value).toBe('50');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('PaidPriceDialog', () => {
  const open = (over = {}) => {
    const props = { name: 'Berserk Band 1', price: 7, listPrice: 7, onSave: vi.fn(), onClose: vi.fn(), ...over };
    render(<PaidPriceDialog {...props} />);
    return props;
  };

  it('takes a German amount, the list price or 0', () => {
    const { onSave } = open({ price: 4.5 });
    expect(screen.getByText(`Berserk Band 1, Listenpreis 7,00 €`)).toBeTruthy();
    const input = screen.getByLabelText('Bezahlter Preis');
    expect(input.value).toBe('4,50');
    fireEvent.change(input, { target: { value: '3,99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    fireEvent.click(screen.getByRole('button', { name: 'Listenpreis' }));
    fireEvent.click(screen.getByRole('button', { name: /^Geschenkt \(0,00/ }));
    expect(onSave.mock.calls).toEqual([[3.99], [7], [0]]);
  });

  it('refuses an unreadable amount and has no list price button without one', () => {
    const { onSave } = open({ price: null, listPrice: null });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(screen.getByRole('alert').textContent).toContain('zwischen 0 und 10.000');
    expect(screen.queryByRole('button', { name: 'Listenpreis' })).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('freeAfter', () => {
  it('counts a volume expected this month only by the difference', () => {
    expect(freeAfter(null, new Map())).toBeNull();
    expect(freeAfter(budgetOf({ limit: null }), new Map())).toBeNull();
    expect(freeAfter(budgetOf(), new Map())).toBe(55);
    expect(freeAfter(budgetOf(), new Map([[1, 4.5]]))).toBe(57.5);
    expect(freeAfter(budgetOf(), new Map([[2, 8]]))).toBe(47);
  });
});

describe('BudgetStatsCard', () => {
  it('shows month, year and the limit line, and names months above it', () => {
    render(<BudgetStatsCard budget={budgetOf()} />);
    expect(screen.getByText(`von 90,00 €, dazu 15,00 € erwartet`)).toBeTruthy();
    expect(screen.getByText(`230,00 €`)).toBeTruthy();
    expect(screen.getByTestId('budget-limit-line')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Nov 2026: 120,00.*über dem Limit/ })).toBeTruthy();
    expect(screen.getByText('1 von 12 Monaten lag über dem Limit.')).toBeTruthy();
    expect(screen.queryByText(/kein Kaufdatum/)).toBeNull();
  });

  it('without a limit there is no line; copies without a date lead to the cleanup', () => {
    const onFixDates = vi.fn();
    render(<BudgetStatsCard budget={budgetOf({ limit: null, without_date: 3 })} onFixDates={onFixDates} />);
    expect(screen.queryByTestId('budget-limit-line')).toBeNull();
    expect(screen.queryByText(/von 12 Monaten/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kaufdaten nachtragen' }));
    expect(onFixDates).toHaveBeenCalledTimes(1);
  });
});

describe('the price paid on its way to the server', () => {
  const entry = { kind: 'purchase', volumeId: 5, userId: 1, serverId: 's', targetUserId: 1, value: true, purchase_date: '2026-12-23' };
  it('the outbox keeps it for purchases only and sends it with the ownership', () => {
    const paid = normalizeOutboxEntry({ ...entry, price: 0 });
    expect(paid.price).toBe(0);
    expect(outboxRequest(paid).body).toMatchObject({ owned: true, purchase_date: '2026-12-23', price: 0 });
    expect('price' in outboxRequest(normalizeOutboxEntry(entry)).body).toBe(false);
    expect(normalizeOutboxEntry({ ...entry, price: -1 }).price).toBeUndefined();
    expect(normalizeOutboxEntry({ ...entry, kind: 'owned', price: 3 }).price).toBeUndefined();
  });

  it('the page shows it at once', () => {
    const vol = { id: 5, status: 'Fehlt', price: 7, owners: [] };
    const change = { kind: 'purchase', value: true, targetUserId: 1, purchase_date: '2026-12-23' };
    const me = { id: 1, username: 'max' };
    expect(patchVolume(vol, { ...change, price: 4 }, { me }).owners[0].price).toBe(4);
    expect(patchVolume(vol, change, { me }).owners[0].price).toBe(7);
  });
});

const row = (over = {}) => ({
  id: 1, manga_id: 9, volume_number: '1', isbn: '9783551000011', price: 7, status: 'Fehlt', type: 'volume', notes: null,
  priority: 0, target_price: null, manga_title: 'Berserk', manga_cover: null, effective_publisher: 'Carlsen Manga', ...over
});
const list = { total_missing: 2, total_cost: 14, publishers: [{ publisher: 'Carlsen Manga', count: 2, total_price: 14 }], items: [row(), row({ id: 2, volume_number: '2', price: 8 })], others: [] };
const user = { id: 1, username: 'max', role: 'admin' };

describe('ShoppingListView with the budget', () => {
  let fetchMock;
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn(async () => fakeResponse(200, budgetOf()));
    vi.stubGlobal('fetch', fetchMock);
  });
  const open = async (over = {}) => {
    const props = {
      shoppingData: list, loadingShopping: false, fetchShoppingList: vi.fn(), fetchMangas: vi.fn(), isOfflineMode: false, offlineLastUpdated: null,
      syncPendingPurchases: vi.fn(async () => null), shoppingSearch: '', setShoppingSearch: vi.fn(), shoppingPublisherFilter: 'ALL',
      setShoppingPublisherFilter: vi.fn(), normalizePubName, setActiveMainView: vi.fn(), canEdit: true, handleQuickBuy: vi.fn(async () => 'ok'),
      buyingId: null, user, userId: 1, budgetOn: true, ...over
    };
    render(<MemoryRouter><ShoppingListView {...props} /><Toaster /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return props;
  };
  const free = () => plain(document.getElementById('shop-budget-free'));
  const buy = () => fireEvent.click(screen.getAllByRole('button', { name: /^Gekauft/ })[0]);

  it('asks for nothing and looks as before while the module is off', async () => {
    await open({ budgetOn: false });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/budget'))).toEqual([]);
    expect(free()).toBeUndefined();
    buy();
    expect(screen.getByText('„Berserk Band 1“ als gekauft markiert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preis ändern' })).toBeNull();
  });

  it('counts a buy at once, takes another price inside the undo time and sends it', async () => {
    const p = await open();
    expect(free()).toContain(`55,00 €`);
    buy();
    expect(free()).toContain(`55,00 €`); // was expected at the same price
    expect(screen.getByText(`„Berserk Band 1“ für 7,00 € als gekauft markiert`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Preis ändern' }));
    fireEvent.change(screen.getByLabelText('Bezahlter Preis'), { target: { value: '4,50' } });
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).not.toHaveBeenCalled(); // the undo time waits for the dialog
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(free()).toContain(`57,50 €`);
    expect(screen.getByText(`„Berserk Band 1“ für 4,50 € als gekauft markiert`)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1, { price: 4.5 });
  });

  it('a price changed after the buy went through reaches the copy of the person it was for', async () => {
    const people = [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'joerg' }];
    await open({ people });
    fireEvent.change(screen.getByLabelText('Für wen?'), { target: { value: '2' } });
    buy();
    fireEvent.click(screen.getByRole('button', { name: 'Preis ändern' }));
    fireEvent(window, new Event('pagehide')); // the app goes to the background: booked at the old price
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fireEvent.change(screen.getByLabelText('Bezahlter Preis'), { target: { value: '4,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const put = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/budget/purchases/1'));
    expect(JSON.parse(put[1].body)).toEqual({ price: 4.5, user_id: 2 });
  });

  it('closing the dialog keeps the buy; undo takes amount and buy back', async () => {
    const p = await open();
    buy();
    fireEvent.click(screen.getByRole('button', { name: 'Preis ändern' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByText(`„Berserk Band 1“ für 7,00 € als gekauft markiert`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(free()).toContain(`55,00 €`);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(2);
  });

  it('over the limit the tile says so', async () => {
    const months = budgetOf().months.map((m, i) => (i ? m : { ...m, free: -4 }));
    fetchMock.mockImplementation(async () => fakeResponse(200, budgetOf({ months })));
    await open();
    expect(free()).toMatch(/Im Dezember über dem Limit/);
    expect(free()).toContain(`4,00 €`);
  });
});

describe('ReleaseRadarView with the budget', () => {
  it('"Preis ändern" after "Geliefert" stores the price of the own copy', async () => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      calls.push([String(url), init?.method || 'GET', init?.body]);
      return fakeResponse(200, String(url).includes('/purchases/') ? { success: true } : budgetOf());
    }));
    const volume = { id: 5, manga_id: 9, manga_title: 'Berserk', volume_number: '42', type: 'volume', status: 'Vorbestellt', price: 10, release_date: '2027-01-08' };
    const radarData = { total_releases: 1, total_expected_cost: 10, count_vorbestellt: 1, publishers: [], groups: [{ key: '2027-01', label: 'Januar 2027', items: [volume] }] };
    render(
      <MemoryRouter>
        <ReleaseRadarView
          radarSubView="personal" setRadarSubView={vi.fn()} radarData={radarData} loadingRadar={false} fetchReleaseRadar={vi.fn()} mpData={null}
          radarSearch="" setRadarSearch={vi.fn()} radarStatusFilter="ALL" setRadarStatusFilter={vi.fn()} radarPublisherFilter="ALL" setRadarPublisherFilter={vi.fn()}
          radarFiltersActive={false} resetRadarFilters={vi.fn()} normalizePubName={normalizePubName} canEdit handleMarkDelivered={vi.fn(async () => true)}
          markingDeliveredIds={new Set()} setActiveMainView={vi.fn()} user={user} userId={1} budgetOn
        />
        <Toaster />
      </MemoryRouter>
    );
    expect(await screen.findByText('Mein Budget')).toBeTruthy();
    expect(screen.getByText(`Budget: 77,00 € von 90,00 €`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Geliefert/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Preis ändern' }));
    fireEvent.change(screen.getByLabelText('Bezahlter Preis'), { target: { value: '8,99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Kaufpreis gespeichert')).toBeTruthy();
    expect(calls).toContainEqual([expect.stringContaining('/api/budget/purchases/5'), 'PUT', JSON.stringify({ price: 8.99 })]);
  });
});
