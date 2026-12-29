// The shopping list on a phone: boxes per series, "Rückgängig" in the row, one message when the list is left early.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ShoppingListView from '../components/dashboard/ShoppingListView';
import { groupBySeries, PhoneListHead } from '../components/dashboard/shopping/PhoneShoppingList';
import { NARROW_QUERY } from '../components/common/BottomNav';
import Toaster from '../components/common/Toaster';
import { PURCHASE_UNDONE_EVENT } from '../appShell';
import { getOutbox, outboxScope } from '../utils/outbox';
import { readShoppingCache, writeShoppingCache } from '../utils/offlineStore';
import { offerPurchaseUndo } from '../utils/purchaseUndo';
import { withVolumesBack, withoutVolumes } from '../utils/shoppingQueue';
import { normalizePubName } from '../utils/volumeHelpers';
import { UNDO_MS } from '../utils/notify';
import { fakeResponse } from './fakeResponse';

vi.mock('../components/common/BarcodeScannerButton', () => ({
  default: ({ buttonText }) => <button type="button">{buttonText}</button>
}));

const row = (over = {}) => ({
  id: 1, manga_id: 9, volume_number: '1', isbn: '9783551000011', price: 7, status: 'Fehlt', type: 'volume', notes: null,
  priority: 3, target_price: 8, manga_title: 'Berserk', manga_cover: null, effective_publisher: 'Panini Manga', ...over
});
const ITEMS = [
  row(), row({ id: 2, volume_number: '2', isbn: null }),
  row({ id: 3, manga_id: 10, manga_title: 'Vagabond', volume_number: '11', price: 12, priority: 0, target_price: null, effective_publisher: 'Egmont Manga' })
];
const list = (items = ITEMS, extra = {}) => ({
  total_missing: items.length, total_cost: items.reduce((sum, i) => sum + i.price, 0),
  publishers: [{ publisher: 'Panini Manga', count: 2 }, { publisher: 'Egmont Manga', count: 1 }],
  items, others: [], ...extra
});
const user = { id: 1, username: 'max', role: 'admin' };
const props = (over = {}) => ({
  shoppingData: list(), loadingShopping: false, fetchShoppingList: vi.fn(), fetchMangas: vi.fn(), isOfflineMode: false,
  shoppingSearch: '', setShoppingSearch: vi.fn(), shoppingPublisherFilter: 'ALL', setShoppingPublisherFilter: vi.fn(),
  normalizePubName, setActiveMainView: vi.fn(), canEdit: true, handleQuickBuy: vi.fn(async () => 'ok'), user, ...over
});
const renderView = (p = props()) => {
  const ui = (shown) => <><MemoryRouter>{shown && <ShoppingListView {...p} />}</MemoryRouter><Toaster /></>;
  const utils = render(ui(true));
  return { ...utils, props: p, leave: () => utils.rerender(ui(false)) };
};
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const buy = (name) => fireEvent.click(screen.getByRole('button', { name: `Gekauft: ${name}` }));
const boxes = () => [...document.querySelectorAll('[data-shop-series]')];
const bought = () => [...document.querySelectorAll('[data-bought]')];

let narrow;
let listeners;
const turn = (value) => act(() => { narrow = value; for (const fn of [...listeners]) fn(); });

beforeEach(() => {
  localStorage.clear();
  narrow = true;
  listeners = new Set();
  const media = {
    get matches() { return narrow; }, media: NARROW_QUERY,
    addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn)
  };
  vi.stubGlobal('matchMedia', vi.fn((query) => (query === NARROW_QUERY ? media : { matches: false, addEventListener() {}, removeEventListener() {} })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shopping list on a phone: head, filters, boxes', () => {
  it('one row with count, total and the buttons; no help text and no card per volume', () => {
    renderView();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Einkaufsliste');
    expect(document.getElementById('shop-total-pill').textContent).toMatch(/^3 Bände ·.*26,00\s€$/);
    for (const name of ['Liste als Text kopieren', 'Liste drucken', 'Liste aktualisieren']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByText(/sortiert nach Verlag/)).toBeNull();
    expect(document.querySelector('.shop-item-pills')).toBeNull();
  });

  it('the volumes of a series share a box: title, publisher and priority once, price and target price per volume', () => {
    renderView();
    expect(boxes()).toHaveLength(2);
    const [berserk, vagabond] = boxes();
    expect(within(berserk).getByRole('link').getAttribute('href')).toBe('/manga/9');
    expect(within(berserk).getAllByText('Panini Manga')).toHaveLength(1);
    expect(within(berserk).getAllByText('★★★ hoch')).toHaveLength(1);
    expect(berserk.querySelectorAll('[data-shop-item]')).toHaveLength(2);
    expect(within(berserk).getAllByText(/^max\. 8,00/)).toHaveLength(2);
    expect(within(berserk).getByText('ISBN: 9783551000011')).toBeTruthy();
    expect(within(vagabond).getByText('Band 11')).toBeTruthy(); // the space in between never breaks
  });

  it('a priority or publisher that differs inside a series stands at the volumes', () => {
    const [group] = groupBySeries([row(), row({ id: 2, priority: 1 })]);
    expect(group.shared).toEqual({ publisher: true, priority: false, language: true });
    renderView(props({ shoppingData: list([row(), row({ id: 2, volume_number: '2', priority: 1 })]) }));
    const rows = [...document.querySelectorAll('[data-shop-item]')];
    expect(within(rows[0]).getByText('★★★ hoch')).toBeTruthy();
    expect(within(rows[1]).getByText('★ niedrig')).toBeTruthy();
  });

  it('sorting and publishers are one row of chips', () => {
    const p = props();
    renderView(p);
    const sort = document.getElementById('btn-shop-priority-sort');
    const chip = screen.getByRole('button', { name: 'Egmont Manga 1' });
    expect(chip.parentElement).toBe(sort.parentElement);
    fireEvent.click(chip);
    expect(p.setShoppingPublisherFilter).toHaveBeenCalledWith('Egmont Manga');
    fireEvent.click(sort);
    expect(sort.getAttribute('aria-pressed')).toBe('true');
  });

  it('the wished series follow the volumes', () => {
    renderView(props({ shoppingData: list(ITEMS, { wished_series: [{ id: 20, title: 'Monster', publisher: 'Carlsen Manga', wish_priority: 2, known_missing_count: 0 }] }) }));
    const wished = document.getElementById('shop-wished-series');
    expect(boxes()[1].compareDocumentPosition(wished) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a shelf the user only views keeps its volumes without buttons', () => {
    renderView(props({ shoppingData: list([row({ can_edit: false }), ITEMS[2]]) }));
    expect(within(boxes()[0]).queryByRole('button')).toBeNull();
    expect(within(boxes()[1]).getByRole('button', { name: 'Gekauft: Vagabond Band 11' })).toBeTruthy();
  });

  it('what is left of the budget and the chosen shelf stay in the head', () => {
    const head = (over = {}) => (
      <PhoneListHead totals={{ total_missing: 1, total_cost: 7 }} freeNow={12.5} budgetMonth="Dezember" shelfName="Wohnzimmer" onClearShelf={vi.fn()} canHandOn onRefresh={vi.fn()} {...over} />
    );
    const { rerender } = render(head());
    expect(document.getElementById('shop-budget-free').textContent).toMatch(/^Im Dezember noch frei12,50/);
    expect(screen.getByText('Regal: Wohnzimmer')).toBeTruthy();
    rerender(head({ freeNow: -3 }));
    expect(document.getElementById('shop-budget-free').textContent).toMatch(/^Im Dezember über dem Limit3,00/);
    rerender(head({ freeNow: null }));
    expect(document.getElementById('shop-budget-free')).toBeNull();
  });

  it('"Für wen?" stands below the search on a shared shelf', () => {
    const people = [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena' }];
    renderView(props({ people }));
    const select = document.getElementById('shop-for-whom');
    fireEvent.change(select, { target: { value: '2' } });
    expect(select.value).toBe('2');
  });
});

describe('shopping list on a phone: "Gekauft"', () => {
  it('the volume keeps its place with "Rückgängig", without a message; the head counts at once', () => {
    vi.useFakeTimers();
    const p = props();
    renderView(p);
    buy('Berserk Band 1');
    const rows = [...boxes()[0].querySelectorAll('[data-shop-item]')].map((li) => li.dataset.shopItem);
    expect(rows).toEqual(['1', '2']);
    expect(bought()[0].textContent).toContain('Band\u00a01 gekauft');
    expect(document.querySelector('[data-toast]')).toBeNull();
    expect(screen.getAllByRole('status').some((el) => el.textContent === '„Berserk Band 1“ als gekauft markiert')).toBe(true);
    expect(document.getElementById('shop-total-pill').textContent).toMatch(/^2 Bände ·.*19,00\s€$/);
    const undo = screen.getByRole('button', { name: 'Rückgängig: Berserk Band 1' });
    expect(document.activeElement).toBe(undo);

    fireEvent.click(undo);
    expect(bought()).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Gekauft: Berserk Band 1' }));
    act(() => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).not.toHaveBeenCalled();
  });

  it('after 30 s the purchase is sent and the row closes', () => {
    vi.useFakeTimers();
    const p = props({ handleQuickBuy: vi.fn(() => new Promise(() => {})) });
    renderView(p);
    buy('Vagabond Band 11');
    act(() => { vi.advanceTimersByTime(UNDO_MS - 500); });
    expect(bought()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(3);
    expect(boxes()).toHaveLength(1);
  });

  it('a tap in the moment a row closes does not hit the one that moves up', () => {
    vi.useFakeTimers();
    renderView(props({ handleQuickBuy: vi.fn(() => new Promise(() => {})) }));
    buy('Berserk Band 1');
    act(() => { vi.advanceTimersByTime(UNDO_MS); });
    const next = screen.getByRole('button', { name: 'Gekauft: Berserk Band 2' });
    fireEvent.click(next, { detail: 1 });
    expect(bought()).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(400); });
    fireEvent.click(next, { detail: 1 });
    expect(bought()).toHaveLength(1);
  });

  it('with the budget module a tap on the price changes it, and the purchase carries it', () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(404, {})));
    const p = props({ budgetOn: true });
    renderView(p);
    buy('Berserk Band 1');
    fireEvent.click(screen.getByRole('button', { name: /^Preis ändern: Berserk Band 1, 7,00/ }));
    fireEvent.change(document.getElementById('paid-price-input'), { target: { value: '5,50' } });
    // the undo time stands still while the dialog is open
    act(() => { vi.advanceTimersByTime(UNDO_MS * 2); });
    expect(p.handleQuickBuy).not.toHaveBeenCalled();
    fireEvent.submit(document.getElementById('paid-price-input').closest('form'));
    expect(bought()[0].textContent).toMatch(/5,50/);
    act(() => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1, { price: 5.5 });
  });

  it('without the budget module the price is only shown', () => {
    renderView();
    buy('Berserk Band 1');
    expect(bought()[0].textContent).toMatch(/7,00/);
    expect(screen.queryByRole('button', { name: /^Preis ändern/ })).toBeNull();
  });

  it('turned to landscape the undo moves into a message, and back into the row', () => {
    renderView();
    buy('Berserk Band 1');
    turn(false);
    expect(document.querySelector('[data-toast]').textContent).toContain('„Berserk Band 1“ als gekauft markiert');
    turn(true);
    expect(document.querySelector('[data-toast]')).toBeNull();
    expect(bought()).toHaveLength(1);
  });
});

describe('leaving the list while purchases can be undone', () => {
  const calls = (fetchMock) => fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method, JSON.parse(init?.body ?? 'null')]);

  it('books them and offers one message for all; "Rückgängig" takes each back with what the server answered', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    const handleQuickBuy = vi.fn(async (id, { onAnswer }) => {
      onAnswer({ previous_status: 'Fehlt', previous_purchase_date: null, claimed_household: id === 3 });
      return 'ok';
    });
    const { leave } = renderView(props({ handleQuickBuy }));
    buy('Berserk Band 1');
    buy('Vagabond Band 11');
    const undone = vi.fn();
    window.addEventListener(PURCHASE_UNDONE_EVENT, undone);
    leave();
    expect(handleQuickBuy.mock.calls.map(([id]) => id)).toEqual([1, 3]);
    const messages = [...document.querySelectorAll('[data-toast]')];
    expect(messages).toHaveLength(1);
    expect(messages[0].textContent).toContain('2 Bände gekauft');

    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await flush();
    window.removeEventListener(PURCHASE_UNDONE_EVENT, undone);
    expect(calls(fetchMock)).toEqual([
      ['/api/volumes/1/owners', 'POST', { owned: false, previous_status: 'Fehlt', previous_purchase_date: null }],
      ['/api/volumes/3/owners', 'POST', { owned: false, previous_status: 'Fehlt', to_household: true, previous_purchase_date: null }]
    ]);
    expect([...undone.mock.calls[0][0].detail.volumeIds]).toEqual([1, 3]);
  });

  it('on a wide screen leaving sends them without a further message', () => {
    narrow = false;
    const { leave, props: p } = renderView();
    buy('Berserk Band 1');
    leave();
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1);
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  const bookedBuy = (over = {}) => ({ volumeId: 1, mangaId: 9, title: 'Berserk', volume: 'Band 1', targetUserId: undefined, answer: null, run: Promise.resolve('ok'), ...over });

  it('a purchase for the household goes back to "Fehlt", one for somebody else to that person', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(<Toaster />);
    act(() => { offerPurchaseUndo([bookedBuy({ targetUserId: null }), bookedBuy({ volumeId: 2, targetUserId: 7 })], { user, list: list() }); });
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await flush();
    expect(calls(fetchMock)).toEqual([
      ['/api/volumes/1', 'PUT', { status: 'Fehlt', purchase_date: null }],
      ['/api/volumes/2/owners', 'POST', { owned: false, user_id: 7, previous_status: 'Fehlt' }]
    ]);
  });

  it('one that still waits in the outbox leaves it, and the stored list has it again in its place', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('offline'); });
    vi.stubGlobal('fetch', fetchMock);
    render(<Toaster />);
    const scope = outboxScope(user.id);
    await getOutbox().add({ kind: 'purchase', volumeId: 1, value: true, userId: user.id, serverId: scope.serverId, deferred: true });
    writeShoppingCache(withoutVolumes(list(), new Set([1])));
    act(() => { offerPurchaseUndo([bookedBuy({ run: Promise.resolve('queued') })], { user, list: list() }); });
    expect(document.querySelector('[data-toast]').textContent).toContain('„Berserk Band 1“ als gekauft markiert');
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await flush();
    expect(getOutbox().count(scope)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readShoppingCache().items.map((i) => i.id)).toEqual([1, 2, 3]);
    expect(readShoppingCache().total_cost).toBe(26);
  });

  it('the message names what was really booked, and goes when nothing was', async () => {
    render(<Toaster />);
    act(() => { offerPurchaseUndo([bookedBuy(), bookedBuy({ volumeId: 2, volume: 'Band 2', run: Promise.resolve('failed') })], { user, list: list() }); });
    await flush();
    expect(document.querySelector('[data-toast]').textContent).toContain('„Berserk Band 1“ als gekauft markiert');
    fireEvent.click(screen.getByRole('button', { name: 'Meldung schließen' }));
    act(() => { offerPurchaseUndo([bookedBuy({ run: Promise.reject(new Error('x')) })], { user, list: list() }); });
    await flush();
    expect(document.querySelector('[data-toast]')).toBeNull();
  });

  it('withVolumesBack changes nothing for volumes that are listed or unknown', () => {
    const data = list();
    expect(withVolumesBack(data, data, new Set([1]))).toBe(data);
    expect(withVolumesBack(null, data, new Set([1]))).toBeNull();
    expect(withVolumesBack(data, data, new Set([99]))).toBe(data);
  });
});
