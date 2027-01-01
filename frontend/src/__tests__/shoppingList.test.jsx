// ShoppingListView: list, purchases, ISBN scan flow, offline outbox and session expiry.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within, cleanup } from '@testing-library/react';
import { getOutbox } from '../utils/outbox';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import ShoppingListView from '../components/dashboard/ShoppingListView';
import { keepNumberWithWord } from '../utils/volumeHelpers';
import { SCAN_LIST_KEY } from '../utils/scanHelpers';
import { normalizePubName } from '../utils/volumeHelpers';
import { SESSION_EXPIRED_EVENT } from '../hooks/useMangaList';
import { runBeforeLogout } from '../appShell';
import { fakeResponse, htmlResponse } from './fakeResponse';
import Toaster from '../components/common/Toaster';
import { recordToasts } from './toastLog';
import { notify, UNDO_MS } from '../utils/notify';
import { outboxRequest } from '../utils/outbox';
import { patchVolume } from '../utils/volumePatch';

// The offline copy's ISBN index: `localHits` maps an ISBN to what lookupLocalIsbn answers
const localHits = vi.hoisted(() => new Map());
vi.mock('../utils/offlineStore', async (importOriginal) => ({
  ...(await importOriginal()),
  lookupLocalIsbn: vi.fn(async (isbn) => localHits.get(isbn) ?? null)
}));

// The real scanner needs a camera photo; the stub reports the ISBN stored in `nextScan`
let nextScan = '';
vi.mock('../components/common/BarcodeScannerButton', () => ({
  default: ({ onDetected, buttonText }) => (
    <button type="button" onClick={() => onDetected(nextScan)}>{buttonText}</button>
  )
}));

const row = (over = {}) => ({
  id: 1, manga_id: 9, volume_number: '1', isbn: '9783551000011', price: 7, status: 'Fehlt', type: 'volume', notes: null,
  priority: 0, target_price: null, manga_title: 'Berserk', manga_cover: null, effective_publisher: 'Carlsen Manga', ...over
});
const list = (items = [row(), row({ id: 2, volume_number: '2', isbn: '9783551000028' })], extra = {}) => ({
  total_missing: items.length, total_cost: 14,
  publishers: [{ publisher: 'Carlsen Manga', count: items.length, total_price: 14 }],
  items, others: [], ...extra
});
const response = (status, body) => fakeResponse(status, body);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function props(over = {}) {
  return {
    shoppingData: list(),
    loadingShopping: false,
    fetchShoppingList: vi.fn(),
    fetchMangas: vi.fn(),
    isOfflineMode: false,
    offlineLastUpdated: null,
    syncPendingPurchases: vi.fn(async () => null),
    shoppingSearch: '',
    setShoppingSearch: vi.fn(),
    shoppingPublisherFilter: 'ALL',
    setShoppingPublisherFilter: vi.fn(),
    normalizePubName,
    setActiveMainView: vi.fn(),
    canEdit: true,
    handleQuickBuy: vi.fn(async () => 'ok'),
    buyingId: null,
    ...over
  };
}

function MangaPage() {
  const location = useLocation();
  return <p data-testid="detail">{JSON.stringify(location.state)}</p>;
}

function SearchProbe() {
  return <p data-testid="search">{useLocation().search}</p>;
}

function renderView(p = props(), { path = '/' } = {}) {
  const ui = (q) => (
    <>
      <MemoryRouter initialEntries={[path]}>
        <SearchProbe />
        <Routes>
          <Route path="/" element={<ShoppingListView {...q} />} />
          <Route path="/manga/:id" element={<MangaPage />} />
        </Routes>
      </MemoryRouter>
      <Toaster />
    </>
  );
  const utils = render(ui(p));
  return { ...utils, props: p, rerenderWith: (q) => utils.rerender(ui(q)) };
}

const seedScans = (entries) => localStorage.setItem(SCAN_LIST_KEY, JSON.stringify({ savedAt: Date.now(), userId: null, entries }));
const scanEntries = () => Array.from(document.querySelectorAll('#shop-scan-list li'));
const scan = async (isbn) => {
  nextScan = isbn;
  fireEvent.click(screen.getByRole('button', { name: 'Laden-Scan' }));
  await flush();
  await flush();
};

let toasts;
beforeEach(() => {
  localStorage.clear();
  localHits.clear();
  toasts = recordToasts();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  toasts.stop();
  vi.useRealTimers();
});

describe('ShoppingListView scan list', () => {
  it('labels a scanned shopping-list volume with title and volume name', async () => {
    renderView();
    await scan('978-3-551-00001-1');
    expect(scanEntries()[0].textContent).toContain('Berserk Band 1');
    expect(scanEntries()[0].textContent).not.toContain('undefined');
  });

  it('books only successes and stops after a failure the hook already reported', async () => {
    seedScans([
      { isbn: '9783551000011', kind: 'buy', label: 'Berserk Band 1', itemId: 1 },
      { isbn: '9783551000028', kind: 'buy', label: 'Berserk Band 2', itemId: 2 }
    ]);
    const p = props({ handleQuickBuy: vi.fn(async (id) => (id === 1 ? 'failed' : 'ok')) });
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: '2 als gekauft abhaken' }));
    await flush();
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    const [first, second] = scanEntries();
    expect(first.textContent).toContain('nicht gebucht');
    expect(first.querySelector('.line-through')).toBeNull();
    expect(second.querySelector('.line-through')).toBeNull();
    expect(screen.getByText(/0 von 2 gebucht, 1 nicht versucht/)).toBeTruthy();
    // the failed entry can be retried
    expect(screen.getByRole('button', { name: '2 als gekauft abhaken' })).toBeTruthy();
  });

  it('batch mode: marks ok and queued done, keeps going after a conflict, refreshes once', async () => {
    seedScans([
      { isbn: '1', kind: 'buy', label: 'A', itemId: 1 },
      { isbn: '2', kind: 'buy', label: 'B', itemId: 2 },
      { isbn: '3', kind: 'buy', label: 'C', itemId: 3 }
    ]);
    const outcomes = { 1: { status: 'ok' }, 2: { status: 'failed', error: 'Konflikt', httpStatus: 409 }, 3: { status: 'queued' } };
    const items = [row({ id: 1 }), row({ id: 2 }), row({ id: 3 })];
    const p = props({ shoppingData: list(items), handleQuickBuy: vi.fn(async (id, opts) => (opts?.batch ? outcomes[id] : 'ok')) });
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: '3 als gekauft abhaken' }));
    await flush();
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(3);
    const [a, b, c] = scanEntries();
    expect(a.querySelector('.line-through')).not.toBeNull();
    expect(b.textContent).toContain('nicht gebucht: Konflikt');
    expect(c.textContent).toContain('(vorgemerkt)');
    expect(p.fetchShoppingList).toHaveBeenCalledTimes(1);
    expect(p.fetchMangas).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/2 von 3 gebucht, 1 vorgemerkt. Fehler: Konflikt/)).toBeTruthy();
  });

  it('basket: books volumes without a list entry by kind and shows the total', async () => {
    seedScans([
      { isbn: '1', kind: 'buy', label: 'Berserk Band 1', itemId: 1, price: 7, currency: 'EUR' },
      { isbn: '2', kind: 'claim', label: 'X Band 2 (Status Vorbestellt)', volumeId: 40, mangaId: 4, price: 8.5, currency: 'EUR' },
      { isbn: '3', kind: 'add', label: 'X Band 9: fehlt noch', mangaId: 4, price: 6, currency: 'USD', volume: { volume_number: '9', isbn: '3' } },
      { isbn: '4', kind: 'new', label: 'Neu: Reihe noch nicht in der Sammlung' }
    ]);
    const handleAddBought = vi.fn(async () => ({ status: 'ok' }));
    const p = props({ handleQuickBuy: vi.fn(async () => ({ status: 'ok' })), handleAddBought });
    renderView(p);
    expect(document.getElementById('shop-scan-total').textContent.replace(/\s/g, ' ')).toBe('Summe: 15,50 € + 6,00 $');
    expect(scanEntries()[2].textContent).toContain('(wird beim Buchen angelegt)');
    fireEvent.click(screen.getByRole('button', { name: '3 als gekauft abhaken' }));
    await flush();
    expect(p.handleQuickBuy.mock.calls).toEqual([[1, { batch: true }], [40, { batch: true, mangaId: 4 }]]);
    expect(handleAddBought).toHaveBeenCalledWith({ mangaId: 4, volume: { volume_number: '9', isbn: '3' } }, { batch: true });
    const rows = scanEntries();
    expect(rows.slice(0, 3).every((li) => li.querySelector('.line-through'))).toBe(true);
    expect(rows[3].querySelector('.line-through')).toBeNull();
    expect(p.fetchShoppingList).toHaveBeenCalledTimes(1);
  });

  it('basket: a volume to create is not bookable without handleAddBought; a scan can be removed', async () => {
    seedScans([
      { isbn: '3', kind: 'add', label: 'X Band 9', mangaId: 4, volume: { volume_number: '9' } },
      { isbn: '2', kind: 'claim', label: 'X Band 2', volumeId: 40, mangaId: 4 }
    ]);
    renderView();
    expect(screen.getByRole('button', { name: '1 als gekauft abhaken' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Scan entfernen: X Band 2' }));
    expect(scanEntries()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /als gekauft abhaken/ })).toBeNull();
  });

  it('basket: a scan of a series in a shelf the user only views stays a hint, never claim or add', async () => {
    const answers = {
      9783551758019: { found: true, matched_manga: { id: 4, title: 'Naruto' }, matched_volume: { id: 40, volume_number: '2', status: 'Vorbestellt', owned_by_me: false }, book: {} },
      9783551758026: { found: true, matched_manga: { id: 4, title: 'Naruto' }, matched_volume: null, book: { volume_number: '3', volume_number_known: true } },
      9783551758033: { found: true, matched_manga: { id: 5, title: 'Akira', can_edit: false }, matched_volume: { id: 50, volume_number: '1', status: 'Fehlt' }, book: {} }
    };
    vi.stubGlobal('fetch', vi.fn(async (url) => response(200, answers[new URL(url, 'http://x').searchParams.get('isbn')])));
    renderView(props({ readOnlySeries: new Set([4]), handleAddBought: vi.fn() }));
    for (const isbn of Object.keys(answers)) await scan(isbn);
    const entries = scanEntries();
    expect(entries.map((li) => li.dataset.kind)).toEqual(['check', 'check', 'check']);
    expect(entries.map((li) => li.textContent).join('|')).toMatch(/Akira Band 1: In diesem Regal bist du Leser.*Naruto Band 3: In diesem Regal bist du Leser.*Naruto Band 2: In diesem Regal bist du Leser/);
    expect(screen.queryByRole('button', { name: /als gekauft abhaken/ })).toBeNull();
  });

  it('basket: a 403 FORBIDDEN of one shelf skips that entry, a READ_ONLY account stops the batch', async () => {
    const forbidden = { status: 'failed', error: 'Keine ausreichende Berechtigung für dieses Regal', httpStatus: 403, code: 'FORBIDDEN' };
    const entries = [
      { isbn: '2', kind: 'claim', label: 'X Band 2', volumeId: 40, mangaId: 4 },
      { isbn: '1', kind: 'buy', label: 'Berserk Band 1', itemId: 1 }
    ];
    seedScans(entries);
    const p = props({ handleQuickBuy: vi.fn(async (id) => (id === 40 ? forbidden : { status: 'ok' })) });
    const view = renderView(p);
    fireEvent.click(screen.getByRole('button', { name: '2 als gekauft abhaken' }));
    await flush();
    expect(p.handleQuickBuy.mock.calls.map(([id]) => id)).toEqual([40, 1]);
    expect(screen.getByText('1 von 2 gebucht. Fehler: Keine ausreichende Berechtigung für dieses Regal')).toBeTruthy();
    view.unmount();

    localStorage.clear();
    seedScans(entries);
    const readOnly = props({ handleQuickBuy: vi.fn(async () => ({ status: 'failed', error: 'Nur Lesezugriff', httpStatus: 403, code: 'READ_ONLY' })) });
    renderView(readOnly);
    fireEvent.click(screen.getByRole('button', { name: '2 als gekauft abhaken' }));
    await flush();
    expect(readOnly.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/0 von 2 gebucht, 1 nicht versucht/)).toBeTruthy();
  });

  it('keeps the scan list across unmount and drops open entries no longer on the list', async () => {
    const first = renderView();
    await scan('9783551000011');
    await scan('9783551000028');
    expect(scanEntries()).toHaveLength(2);
    first.unmount();

    renderView(props({ shoppingData: list([row()]) }));
    await flush();
    const entries = scanEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].textContent).toContain('Berserk Band 1');
  });

  it('a failed lookup is offline-unchecked and can be rechecked once online', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(response(200, {
        found: true, matched_manga: { id: 4, title: 'Naruto' },
        matched_volume: { id: 40, volume_number: '3', status: 'Vorhanden', owned_by_me: true }, book: {}
      }));
    vi.stubGlobal('fetch', fetchMock);
    renderView();
    await scan('9783551762931');
    let [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('offline');
    expect(entry.textContent).toContain('offline, nicht geprüft');

    fireEvent.click(within(entry).getByRole('button', { name: 'Erneut prüfen' }));
    await flush();
    await flush();
    [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('owned');
    expect(entry.textContent).toContain('Naruto Band 3');
    expect(scanEntries()).toHaveLength(1);
  });

  it('treats a 503 as offline and a 400 as a misread barcode', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(503, { error: 'down' }))
      .mockResolvedValueOnce(response(400, { error: 'Ungültige Prüfziffer' }));
    vi.stubGlobal('fetch', fetchMock);
    renderView();
    await scan('9783551762931');
    expect(scanEntries()[0].dataset.kind).toBe('offline');
    expect(toasts.messages('error')).toEqual([]);
    await scan('9783551762948');
    expect(toasts.messages('error')).toEqual(['Ungültige Prüfziffer']);
    expect(screen.getByRole('alert').textContent).toContain('Ungültige Prüfziffer');
    expect(scanEntries()).toHaveLength(1);
  });

  it('a 401 ends the session instead of being shown as offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(401, { error: 'Nicht angemeldet', code: 'SESSION_INVALID' })));
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    renderView();
    await scan('9783551762931');
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(scanEntries()).toHaveLength(0);
    expect(toasts.messages('error')).toEqual([]);
  });

  it('a 401 the client did not announce (auth proxy) is reported instead of dropping the scan silently', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(401, { error: 'Anmeldung am Proxy erforderlich' }))
      .mockResolvedValueOnce(htmlResponse(401));
    vi.stubGlobal('fetch', fetchMock);
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    renderView();
    await scan('9783551762931');
    await scan('9783551762948');
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
    expect(expired).not.toHaveBeenCalled();
    expect(scanEntries()).toHaveLength(0);
    expect(toasts.messages('error')).toEqual(['Anmeldung am Proxy erforderlich', 'Sitzung abgelaufen – bitte neu anmelden.']);
  });

  it('online: a hit of the offline copy is shown at once as provisional and replaced by the server answer', async () => {
    localHits.set('9783551762931', {
      manga: { id: 4, title: 'Naruto' },
      volume: { id: 40, status: 'Fehlt', owned_by_me: false, owners: [], display_title: 'Band 3' },
      syncedAt: Date.now() - 3 * 60 * 1000
    });
    let answer;
    const fetchMock = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    renderView();
    await scan('9783551762931');
    let [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('claim');
    expect(entry.textContent).toContain('Naruto Band 3 (Status Fehlt noch) (Stand Offline-Kopie vor 3 Min.)');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await scan('9783551762931');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer(response(200, {
        found: true, matched_manga: { id: 4, title: 'Naruto' },
        matched_volume: { id: 40, volume_number: '3', status: 'Vorhanden', owned_by_me: true }, book: {}
      }));
    });
    await flush();
    [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('owned');
    expect(entry.textContent).not.toContain('Offline-Kopie');
    expect(within(entry).queryByRole('button', { name: 'Erneut prüfen' })).toBeNull();
  });

  it('offline: the offline copy answers alone', async () => {
    localHits.set('9783551762931', {
      manga: { id: 4, title: 'Naruto' },
      volume: { id: 40, status: 'Vorhanden', owned_by_me: true, owners: ['ed'], display_title: 'Band 3' },
      syncedAt: null
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      renderView();
      await scan('9783551762931');
    } finally {
      onLine.mockRestore();
    }
    const [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('owned');
    expect(entry.textContent).toContain('Naruto Band 3 (offline geprüft)');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a scan the server cannot answer falls back to the offline copy', async () => {
    localHits.set('9783551762931', {
      manga: { id: 4, title: 'Naruto' }, volume: { id: 40, status: 'Vorhanden', owned_by_me: true, display_title: 'Band 3' }, syncedAt: null
    });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    renderView();
    await scan('9783551762931');
    await flush();
    const [entry] = scanEntries();
    fireEvent.click(within(entry).getByRole('button', { name: 'Erneut prüfen' }));
    await flush();
    await flush();
    expect(scanEntries()[0].textContent).toContain('Naruto Band 3 (offline geprüft)');
  });

  it('keeps the scan list in localStorage, so it survives the app being killed', async () => {
    renderView();
    await scan('9783551000011');
    const saved = JSON.parse(localStorage.getItem(SCAN_LIST_KEY));
    expect(saved.entries.map((e) => e.isbn)).toEqual(['9783551000011']);
    expect(sessionStorage.getItem(SCAN_LIST_KEY)).toBeNull();
  });

  it('ignores a second scan of an ISBN that is still being looked up', async () => {
    let resolve;
    const fetchMock = vi.fn(() => new Promise((r) => { resolve = r; }));
    vi.stubGlobal('fetch', fetchMock);
    renderView();
    await scan('9783551762931');
    expect(scanEntries()[0].dataset.kind).toBe('pending');
    await scan('9783551762931');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(response(200, { found: false }));
    await flush();
    await flush();
    expect(scanEntries()[0].dataset.kind).toBe('unknown');
  });
});

describe('ShoppingListView app shortcut and foreground', () => {
  it('?scan=1 shows a big photo button that scans and can be closed', async () => {
    renderView(props(), { path: '/?view=shopping&scan=1' });
    expect(document.getElementById('shop-scan-start')).toBeTruthy();
    nextScan = '9783551000011';
    fireEvent.click(screen.getByRole('button', { name: 'Foto aufnehmen' }));
    await flush();
    expect(scanEntries()[0].textContent).toContain('Berserk Band 1');
    fireEvent.click(screen.getByRole('button', { name: 'Scan-Hinweis schließen' }));
    expect(document.getElementById('shop-scan-start')).toBeNull();
    expect(screen.getByTestId('search').textContent).toBe('?view=shopping');
  });

  it('a page left during the undo time books the purchases and hands them to the outbox', () => {
    vi.useFakeTimers();
    const p = props();
    renderView(p);
    const leave = vi.spyOn(getOutbox(), 'leave');
    const [first] = screen.getAllByRole('button', { name: /^Gekauft: / });
    fireEvent.click(first);
    expect(p.handleQuickBuy).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(p.handleQuickBuy.mock.invocationCallOrder[0]).toBeLessThan(leave.mock.invocationCallOrder[0]);
    leave.mockRestore();
  });

  it('reloads the list when the app returns after more than a minute in the background', () => {
    vi.useFakeTimers();
    const p = props();
    renderView(p);
    const setVisibility = (state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      setVisibility('hidden');
      vi.advanceTimersByTime(30 * 1000);
      setVisibility('visible');
      expect(p.fetchShoppingList).not.toHaveBeenCalled();
      setVisibility('hidden');
      vi.advanceTimersByTime(61 * 1000);
      setVisibility('visible');
      expect(p.fetchShoppingList).toHaveBeenCalledTimes(1);
    } finally {
      delete document.visibilityState;
    }
  });
});

describe('ShoppingListView states and filters', () => {
  it('the filter input fills the height of its box, the search icon lets taps through', () => {
    renderView();
    const input = screen.getByRole('textbox', { name: 'Einkaufsliste filtern' });
    expect(input.className.split(' ')).toEqual(expect.arrayContaining(['py-2', 'w-full']));
    expect(input.className.split(' ')).not.toContain('p-0');
    const box = input.parentElement;
    expect(box.className.split(' ')).toContain('relative');
    expect(box.className).not.toMatch(/\bpy-/);
    const icon = box.querySelector('svg');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.getAttribute('class').split(' ')).toEqual(expect.arrayContaining(['absolute', 'pointer-events-none']));
  });

  it('shows an error card, not "Alles komplett", when the first load failed', () => {
    const p = props({ shoppingData: null, shoppingError: 'server' });
    renderView(p);
    expect(screen.queryByText('Alles komplett im Regal!')).toBeNull();
    expect(screen.getByText('Einkaufsliste konnte nicht geladen werden')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(p.fetchShoppingList).toHaveBeenCalled();
  });

  it('shows the error card after a load without data even when the hook reports no error', () => {
    const p = props({ shoppingData: null, loadingShopping: true });
    const view = renderView(p);
    expect(screen.getByText('Einkaufsliste wird geladen...')).toBeTruthy();
    view.rerenderWith({ ...p, loadingShopping: false });
    expect(screen.getByText('Einkaufsliste konnte nicht geladen werden')).toBeTruthy();
    expect(screen.queryByText('Alles komplett im Regal!')).toBeNull();
  });

  it('shows "Alles komplett" only for a loaded empty list', () => {
    renderView(props({ shoppingData: list([]) }));
    expect(screen.getByText('Alles komplett im Regal!')).toBeTruthy();
  });

  it('shows a no-match card with a reset when the search hides every item', () => {
    const p = props({ shoppingSearch: 'zzzz' });
    renderView(p);
    expect(screen.getByText('Keine Treffer für diese Filter')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    expect(p.setShoppingSearch).toHaveBeenCalledWith('');
    expect(p.setShoppingPublisherFilter).toHaveBeenCalledWith('ALL');
  });

  it('falls back to all publishers when the selected chip is gone and recounts chips', () => {
    const data = list([row()], { publishers: [{ publisher: 'Carlsen Manga', count: 3 }, { publisher: 'Panini Verlags GmbH', count: 1 }] });
    const p = props({ shoppingData: data, shoppingPublisherFilter: 'Panini Verlags GmbH' });
    renderView(p);
    expect(p.setShoppingPublisherFilter).toHaveBeenCalledWith('ALL');
    expect(screen.getAllByText('Berserk').length).toBeGreaterThan(0);
    expect(screen.queryByText('Panini Verlags GmbH')).toBeNull();
    const chip = screen.getByRole('button', { name: /Carlsen Manga/ });
    expect(chip.textContent).toContain('1');
  });

  it('shows the day of an older offline copy', () => {
    const ts = new Date(2020, 0, 5, 9, 30).getTime();
    renderView(props({ isOfflineMode: true, offlineLastUpdated: ts }));
    expect(screen.getByText(/Stand: 05\.01\.2020, 09:30 Uhr/)).toBeTruthy();
  });

  it('links to the series with the shopping list as the way back', () => {
    renderView();
    fireEvent.click(screen.getAllByRole('link', { name: 'Berserk' })[0]);
    expect(screen.getByTestId('detail').textContent).toContain('/?view=shopping');
  });
});

describe('ShoppingListView quick buy', () => {
  it('undo inside the window sends nothing; otherwise the buy is sent after the window', async () => {
    vi.useFakeTimers();
    const p = props();
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    expect(screen.getByText(/„Berserk Band 1“ als gekauft markiert/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Gekauft/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /Gekauft/ })).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[1]);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(2);
  });

  it('five quick buys keep the three newest undos; the two oldest are bought at once', async () => {
    vi.useFakeTimers();
    const items = [1, 2, 3, 4, 5].map((id) => row({ id, volume_number: String(id), isbn: `978355100000${id}` }));
    const p = props({ shoppingData: list(items) });
    renderView(p);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getAllByRole('button', { name: /^Gekauft/ })[0]);
    act(() => { notify.error('Kein Barcode erkannt'); });
    expect(screen.getByRole('alert').textContent).toContain('Kein Barcode erkannt');
    expect(screen.getAllByRole('button', { name: 'Rückgängig' })).toHaveLength(3);
    expect(p.handleQuickBuy.mock.calls.map(([id]) => id)).toEqual([1, 2]);
    fireEvent.click(within(screen.getByText(/„Berserk Band 3“ als gekauft markiert/).closest('[data-toast]')).getByRole('button', { name: 'Rückgängig' }));
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy.mock.calls.map(([id]) => id)).toEqual([1, 2, 4, 5]);
  });

  it('the undo toast leaves once the buy is sent, even while the pointer rests on it', async () => {
    vi.useFakeTimers();
    const p = props();
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    const toast = screen.getByText(/„Berserk Band 1“ als gekauft markiert/).closest('[data-toast]');
    expect(toast.closest('[role="status"]')).toBeTruthy();
    fireEvent.mouseEnter(toast);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1);
    expect(screen.queryByText(/als gekauft markiert/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rückgängig' })).toBeNull();
  });

  it('a batch that stops early keeps the undo window of a later entry, which is then sent', async () => {
    vi.useFakeTimers();
    seedScans([
      { isbn: '9783551000011', kind: 'buy', label: 'Berserk Band 1', itemId: 1 },
      { isbn: '9783551000028', kind: 'buy', label: 'Berserk Band 2', itemId: 2 }
    ]);
    const p = props({
      handleQuickBuy: vi.fn(async (id, opts) => (opts?.batch ? { status: 'failed', error: 'weg', httpStatus: 403 } : 'ok'))
    });
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[1]);
    fireEvent.click(screen.getByRole('button', { name: '2 als gekauft abhaken' }));
    await act(async () => { await Promise.resolve(); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1, { batch: true });
    expect(screen.getByText(/„Berserk Band 2“ als gekauft markiert/)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(2);
    expect(p.handleQuickBuy).toHaveBeenLastCalledWith(2);
  });

  it('a batch reaching an entry with a pending tap books it once and cancels the tap', async () => {
    vi.useFakeTimers();
    seedScans([{ isbn: '9783551000011', kind: 'buy', label: 'Berserk Band 1', itemId: 1 }]);
    const p = props({ handleQuickBuy: vi.fn(async () => ({ status: 'ok' })) });
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: '1 als gekauft abhaken' }));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1, { batch: true });
  });

  it('a batch waits for a tap whose window already ended instead of buying twice', async () => {
    vi.useFakeTimers();
    seedScans([{ isbn: '9783551000011', kind: 'buy', label: 'Berserk Band 1', itemId: 1 }]);
    let finish;
    const p = props({ handleQuickBuy: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: '1 als gekauft abhaken' }));
    await act(async () => { finish('ok'); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
    expect(scanEntries()[0].querySelector('.line-through')).not.toBeNull();
  });

  it('before a logout, pending buys are sent and the logout waits for them', async () => {
    vi.useFakeTimers();
    let finish;
    const p = props({ handleQuickBuy: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    let done = false;
    let logout;
    act(() => { logout = runBeforeLogout().then(() => { done = true; }); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1);
    await act(async () => { await Promise.resolve(); });
    expect(done).toBe(false);
    await act(async () => { finish('ok'); await logout; });
    expect(done).toBe(true);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS + 1000); });
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
  });

  it('a logout also waits for a buy whose window already ended and is still running', async () => {
    vi.useFakeTimers();
    let finish;
    const p = props({ handleQuickBuy: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    await act(async () => { vi.advanceTimersByTime(UNDO_MS); });
    let done = false;
    let logout;
    act(() => { logout = runBeforeLogout().then(() => { done = true; }); });
    await act(async () => { await Promise.resolve(); });
    expect(done).toBe(false);
    await act(async () => { finish('ok'); await logout; });
    expect(done).toBe(true);
    expect(p.handleQuickBuy).toHaveBeenCalledTimes(1);
  });

  it('sends a pending buy right away when the view closes', () => {
    vi.useFakeTimers();
    const p = props();
    const view = renderView(p);
    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    view.unmount();
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1);
  });
});

describe('ShoppingListView "Ich habe ihn auch"', () => {
  const others = [{ id: 50, manga_id: 9, manga_title: 'Berserk', volume_number: '5', type: 'volume', notes: null, owned_by_others: 'ed' }];
  const unfold = () => fireEvent.click(screen.getByRole('button', { name: /Bei anderen vorhanden/ }));

  it('is folded, names its count and unfolds on a tap', () => {
    renderView(props({ shoppingData: list(undefined, { others }) }));
    const toggle = screen.getByRole('button', { name: /Bei anderen vorhanden/ });
    expect(toggle.textContent).toContain('1');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Ich habe ihn auch' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ich habe ihn auch' })).toBeTruthy();
  });

  it('shows the server error and stays usable', async () => {
    const fetchMock = vi.fn(async () => response(409, { error: 'Band wurde geändert' }));
    vi.stubGlobal('fetch', fetchMock);
    const p = props({ shoppingData: list(undefined, { others }) });
    renderView(p);
    unfold();
    const button = screen.getByRole('button', { name: 'Ich habe ihn auch' });
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    await flush();
    expect(screen.getByText('Band wurde geändert')).toBeTruthy();
    expect(button.disabled).toBe(false);
    expect(p.fetchShoppingList).not.toHaveBeenCalled();
  });

  it('refreshes list and collection on success and hides the entry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(200, { success: true })));
    const p = props({ shoppingData: list(undefined, { others }) });
    renderView(p);
    unfold();
    fireEvent.click(screen.getByRole('button', { name: 'Ich habe ihn auch' }));
    await flush();
    expect(p.fetchShoppingList).toHaveBeenCalled();
    expect(p.fetchMangas).toHaveBeenCalled();
    expect(screen.queryByText('Bei anderen vorhanden')).toBeNull();
  });

  it('is disabled offline', () => {
    renderView(props({ isOfflineMode: true, shoppingData: list(undefined, { others }) }));
    unfold();
    expect(screen.getByRole('button', { name: 'Ich habe ihn auch' }).disabled).toBe(true);
  });
});

describe('ShoppingListView wished series', () => {
  const wished = (over = {}) => ({
    id: 40, title: 'Vinland Saga', cover_image: null, publisher: 'Carlsen Manga', wish_priority: 3, total_volumes: 14,
    manga_passion_id: null, known_missing_count: 2, known_missing_cost: 30, ...over
  });
  const withWished = (series, items) => list(items, { wished_series: series, total_wished_series: series.length });

  it('shows the section above the volume cards with cover, publisher, priority and known cost', () => {
    renderView(props({ shoppingData: withWished([wished(), wished({ id: 41, title: 'Akira', wish_priority: 0, known_missing_count: 0, known_missing_cost: 0, publisher: 'Panini Verlags GmbH' })]) }));
    const section = document.getElementById('shop-wished-series');
    expect(within(section).getByRole('heading', { name: /Gewünschte Reihen/ })).toBeTruthy();
    const cards = within(section).getAllByRole('listitem');
    expect(cards.map((c) => within(c).getByText(/Vinland Saga|Akira/).textContent)).toEqual(['Akira', 'Vinland Saga']);
    expect(within(cards[1]).getByText('★★★ hoch')).toBeTruthy();
    expect(within(cards[1]).getByText(/2 Bände bekannt · 30,00\s€/)).toBeTruthy();
    expect(within(cards[0]).getByText('Noch keine Bände bekannt')).toBeTruthy();
    expect(section.compareDocumentPosition(screen.getAllByRole('button', { name: /^Gekauft/ })[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(section).getByRole('link', { name: 'Zur Reihe Vinland Saga' }).getAttribute('href')).toBe('/manga/40');
    // the pill in the head names both, so it adds up to the count of "Alle Verlage"
    expect(document.getElementById('shop-total-pill').textContent).toMatch(/^\d+ (Band|Bände) · 2 Wunschreihen$/);
  });

  it('"Wichtigste zuerst" sorts the section, publisher chips and search filter it, chips count wished series', () => {
    const data = withWished([wished({ id: 41, title: 'Akira', wish_priority: 1, publisher: 'Panini Verlags GmbH' }), wished()]);
    renderView(props({ shoppingData: data }));
    const titles = () => within(document.getElementById('shop-wished-series')).getAllByRole('listitem').map((c) => c.querySelector('p').textContent);
    expect(titles()).toEqual(['Akira', 'Vinland Saga']);
    fireEvent.click(screen.getByRole('button', { name: /Wichtigste zuerst/ }));
    expect(titles()).toEqual(['Vinland Saga', 'Akira']);
    expect(screen.getByRole('button', { name: /Panini Verlags GmbH/ }).textContent).toContain('1');
    expect(screen.getByRole('button', { name: /^Carlsen Manga/ }).textContent).toContain('3');
  });

  it('filters by the chosen publisher chip and the search', () => {
    const data = withWished([wished({ id: 41, title: 'Akira', wish_priority: 1, publisher: 'Panini Verlags GmbH' }), wished()]);
    const view = renderView(props({ shoppingData: data, shoppingPublisherFilter: 'Panini Verlags GmbH' }));
    expect(within(document.getElementById('shop-wished-series')).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Gekauft/ })).toBeNull();
    view.rerenderWith({ ...view.props, shoppingPublisherFilter: 'ALL', shoppingSearch: 'vinland' });
    expect(within(document.getElementById('shop-wished-series')).getAllByRole('listitem').map((c) => c.querySelector('p').textContent)).toEqual(['Vinland Saga']);
  });

  it('"Alle Verlage" counts what the publisher chips count (missing volumes plus wished series)', () => {
    renderView(props({ shoppingData: withWished([wished()], []) }));
    expect(screen.getByRole('button', { name: /^Alle Verlage/ }).textContent).toBe('Alle Verlage (1)');
    expect(screen.getByRole('button', { name: /^Carlsen Manga/ }).textContent).toContain('1');
    cleanup();
    renderView(props({ shoppingData: withWished([wished(), wished({ id: 41, title: 'Akira', publisher: 'Panini Verlags GmbH' })]) }));
    expect(screen.getByRole('button', { name: /^Alle Verlage/ }).textContent).toBe('Alle Verlage (4)');
  });

  it('only wished series: no "Alles komplett", the section is shown', () => {
    renderView(props({ shoppingData: withWished([wished()], []) }));
    expect(screen.queryByText('Alles komplett im Regal!')).toBeNull();
    expect(document.getElementById('shop-wished-series')).toBeTruthy();
  });

  it('"Von meiner Wunschliste" clears the own wish, hides the card and reloads list and collection', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true, my_wish: null, wish_priority: null, wishes: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const p = props({ shoppingData: withWished([wished()]) });
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: 'Vinland Saga von meiner Wunschliste nehmen' }));
    await flush();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/mangas/40/wish');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ priority: null });
    expect(document.getElementById('shop-wished-series')).toBeNull();
    expect(p.fetchShoppingList).toHaveBeenCalled();
    expect(p.fetchMangas).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('names who wishes a series; "Nur meine Wünsche" narrows to the own wishes; another\'s wish has no remove button', () => {
    const mine = wished({ id: 41, title: 'Meins', my_wish: 2, wishes: [{ user_id: 1, username: 'anna', priority: 2, mine: true }] });
    const theirs = wished({ id: 42, title: 'Fremd', my_wish: null, wishes: [{ user_id: 2, username: 'Felix', priority: 3, mine: false }] });
    renderView(props({ shoppingData: withWished([mine, theirs]) }));
    const wishers = [...document.querySelectorAll('[data-wishers]')].map((n) => n.textContent);
    expect(wishers).toEqual(expect.arrayContaining(['Gewünscht von anna (mittel)', 'Gewünscht von Felix (hoch)']));
    expect(screen.getByRole('button', { name: 'Meins von meiner Wunschliste nehmen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fremd von meiner Wunschliste nehmen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nur meine Wünsche' }));
    expect(screen.queryByText('Fremd')).toBeNull();
    expect(screen.getByText('Meins')).toBeTruthy();
  });

  it('"Meine Wunschliste teilen" shows the read-only link, creates one on demand; no button without own wishes', async () => {
    const path = '/api/wishlist/shared?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
    const fetchMock = vi.fn(async (url, init) => (init?.method === 'POST'
      ? response(200, { active: true, path, url: `http://x${path}`, last_used_at: null })
      : response(200, { active: false })));
    vi.stubGlobal('fetch', fetchMock);
    const theirs = wished({ id: 42, title: 'Fremd', my_wish: null, wishes: [{ user_id: 2, username: 'Felix', priority: 3, mine: false }] });
    renderView(props({ shoppingData: withWished([theirs]) }));
    expect(screen.queryByRole('button', { name: /Meine Wunschliste teilen/ })).toBeNull();
    cleanup();
    const mine = wished({ id: 41, title: 'Meins', my_wish: 2, wishes: [{ user_id: 1, username: 'anna', priority: 2, mine: true }] });
    renderView(props({ shoppingData: withWished([mine]) }));
    fireEvent.click(screen.getByRole('button', { name: /Meine Wunschliste teilen/ }));
    await flush();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/wishlist/share-token');
    fireEvent.click(screen.getByRole('button', { name: 'Link erzeugen' }));
    await flush();
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');
    expect(screen.getByLabelText('Link zur Wunschliste').value).toMatch(/\/api\/wishlist\/shared\?token=/);
    expect(screen.getByRole('button', { name: 'Nicht mehr teilen' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('a household wish nobody holds as their own gets "Haushalts-Wunsch entfernen"', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true, my_wish: null, wish_priority: null, wishes: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const old = wished({ id: 43, title: 'Alt', my_wish: null, wishes: [{ user_id: null, username: null, priority: 2, mine: false }] });
    renderView(props({ shoppingData: withWished([old]) }));
    expect(document.querySelector('[data-wishers]').textContent).toBe('Gewünscht von Haushalt (mittel)');
    fireEvent.click(screen.getByRole('button', { name: 'Haushalts-Wunsch für Alt entfernen' }));
    await flush();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ priority: null, household: true });
    vi.unstubAllGlobals();
  });

  it('visitors and offline mode get no remove button', () => {
    const view = renderView(props({ shoppingData: withWished([wished()]), canEdit: false }));
    expect(screen.queryByRole('button', { name: /von meiner Wunschliste nehmen/ })).toBeNull();
    view.rerenderWith({ ...view.props, canEdit: true, isOfflineMode: true });
    expect(screen.queryByRole('button', { name: /von meiner Wunschliste nehmen/ })).toBeNull();
  });
});

describe('ShoppingListView long lists', () => {
  it('renders 50 cards first with "Zeige N von M", more on demand; a broken cover falls back per card', () => {
    const items = Array.from({ length: 120 }, (_, i) => row({ id: i + 1, volume_number: String(i + 1), isbn: '', manga_cover: i === 0 ? '/uploads/kaputt.jpg' : null }));
    renderView(props({ shoppingData: list(items) }));
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(50);
    expect(screen.getByText('Zeige 50 von 120')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Weitere anzeigen' }));
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(100);
    const img = document.querySelector('img[src="/uploads/kaputt.jpg"]');
    fireEvent.error(img);
    expect(document.querySelector('img[src="/uploads/kaputt.jpg"]')).toBeNull();
  });
});

describe('ShoppingListView covers', () => {
  it('each card shows its own volume cover, the series cover only when the volume has none or its cover fails', () => {
    const items = [
      row({ id: 1, volume_number: '15', isbn: '', vol_cover: '/uploads/band-15.jpg', manga_cover: '/uploads/reihe.jpg' }),
      row({ id: 2, volume_number: '16', isbn: '', vol_cover: '/uploads/band-16.jpg', manga_cover: '/uploads/reihe.jpg' }),
      row({ id: 3, volume_number: '17', isbn: '', vol_cover: null, manga_cover: '/uploads/reihe.jpg' })
    ];
    renderView(props({ shoppingData: list(items) }));
    const srcs = () => Array.from(document.querySelectorAll('img')).map((img) => img.getAttribute('src'));
    expect(srcs()).toEqual(['/uploads/band-15.jpg', '/uploads/band-16.jpg', '/uploads/reihe.jpg']);
    fireEvent.error(document.querySelector('img[src="/uploads/band-16.jpg"]'));
    expect(srcs()).toEqual(['/uploads/band-15.jpg', '/uploads/reihe.jpg', '/uploads/reihe.jpg']);
  });

  it('the offline copy keeps the volume cover', async () => {
    const { slimShoppingList } = await import('../utils/offlineStore');
    const slim = slimShoppingList(list([row({ vol_cover: '/uploads/band-1.jpg', manga_cover: '/uploads/reihe.jpg' })]));
    expect(slim.items[0].vol_cover).toBe('/uploads/band-1.jpg');
    expect(slim.items[0].manga_cover).toBe('/uploads/reihe.jpg');
  });

  it('the offline copy keeps what stops a wrong purchase: read-only shelf, copy in another shelf, currency and language', async () => {
    const { slimShoppingList } = await import('../utils/offlineStore');
    const kept = { can_edit: false, owned_elsewhere: [{ shelf: 'Büro', status: 'Vorhanden' }], currency: 'JPY', language: 'ja' };
    expect(slimShoppingList(list([row(kept)])).items[0]).toMatchObject(kept);
  });

  it('the shop scan does not offer a volume of a shelf the caller only reads', async () => {
    const { classifyShopScan } = await import('../utils/scanHelpers');
    const items = [row({ id: 5, isbn: '9783551762511', can_edit: false })];
    expect(classifyShopScan('9783551762511', null, items).kind).toBe('check');
    expect(classifyShopScan('9783551762511', null, [{ ...items[0], can_edit: true }]).kind).toBe('buy');
  });

  it('a double tap on "Gekauft" does not buy the volume that moves into its place', () => {
    renderView(props({ shoppingData: list([row({ id: 1, volume_number: '1' }), row({ id: 2, volume_number: '2' })]) }));
    const tap = () => fireEvent.click(screen.getAllByRole('button', { name: /^Gekauft: / })[0], { detail: 1, clientX: 100, clientY: 300 });
    tap();
    expect(screen.getAllByRole('button', { name: /^Gekauft: / })).toHaveLength(1);
    tap();
    expect(screen.getAllByRole('button', { name: /^Gekauft: / })).toHaveLength(1);
  });
});

describe('ShoppingListView provisional scans', () => {
  it('a buy found only in the offline copy cannot be booked until the server answered', async () => {
    const item = row({ id: 40, isbn: null, manga_title: 'Naruto', volume_number: '3' });
    localHits.set('9783551762931', {
      manga: { id: 4, title: 'Naruto' }, volume: { id: 40, status: 'Fehlt', owned_by_me: false, owners: [], display_title: 'Band 3' }, syncedAt: null
    });
    let answer;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
    const p = props({ shoppingData: list([item]) });
    renderView(p);
    await scan('9783551762931');
    const [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('buy');
    expect(entry.textContent).toContain('Naruto Band 3 (Stand Offline-Kopie)');
    expect(screen.queryByRole('button', { name: /als gekauft abhaken/ })).toBeNull();

    await act(async () => {
      answer(response(200, {
        found: true, matched_manga: { id: 4, title: 'Naruto' }, matched_volume: { id: 40, volume_number: '3', status: 'Fehlt' }, book: {}
      }));
    });
    await flush();
    expect(scanEntries()[0].textContent).not.toContain('Offline-Kopie');
    fireEvent.click(screen.getByRole('button', { name: '1 als gekauft abhaken' }));
    await flush();
    expect(p.handleQuickBuy).toHaveBeenCalledWith(40, { batch: true });
  });
});

describe('ShoppingListView share and print', () => {
  const restore = [];
  const setNavigator = (key, value) => {
    const had = Object.prototype.hasOwnProperty.call(navigator, key);
    const old = navigator[key];
    Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
    restore.push(() => {
      if (had) Object.defineProperty(navigator, key, { value: old, configurable: true, writable: true });
      else delete navigator[key];
    });
  };
  afterEach(() => {
    while (restore.length) restore.pop()();
  });
  // formatEuro puts a no-break space before the euro sign
  const plain = (text) => text.replace(/\u00a0/g, ' ');

  const items = () => [
    row({ id: 1, manga_title: 'Berserk', volume_number: '41', price: 7.5, priority: 3, effective_publisher: 'Panini Verlags GmbH', isbn: null }),
    row({ id: 2, manga_title: 'Frieren', volume_number: '14', price: 7, effective_publisher: 'Egmont Manga', target_price: 6, isbn: '9783770400001' }),
    row({ id: 3, manga_title: 'Berserk', volume_number: '42', price: null, effective_publisher: 'Panini Verlags GmbH', isbn: null })
  ];
  const data = () => list(items(), {
    total_missing: 3,
    publishers: [{ publisher: 'Panini Verlags GmbH', count: 2 }, { publisher: 'Egmont Manga', count: 1 }],
    wished_series: [{ id: 50, title: 'Dandadan', publisher: 'Panini Verlags GmbH', wish_priority: 2, known_missing_count: 0 }]
  });

  it('copies the visible list as text grouped by publisher, with boxes, prices, priority and wished series', async () => {
    const writeText = vi.fn(async () => {});
    setNavigator('clipboard', { writeText });
    renderView(props({ shoppingData: data() }));
    expect(screen.queryByRole('button', { name: 'Liste teilen' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Liste als Text kopieren' }));
    await flush();
    const text = plain(writeText.mock.calls[0][0]);
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^Einkaufsliste – Manga Shelf \(\d{2}\.\d{2}\.\d{4}\)$/);
    expect(lines[1]).toBe('3 Bände · ca. 14,50 €');
    expect(text.indexOf('Egmont Manga')).toBeLessThan(text.indexOf('Panini Verlags GmbH\n'));
    expect(text).toContain('☐ Berserk Band 41 – 7,50 € · Prio hoch');
    expect(text).toContain('☐ Berserk Band 42\n');
    expect(text).toContain('☐ Frieren Band 14 – 7,00 € · max. 6,00 € · ISBN 9783770400001');
    expect(text).toContain('Gewünschte Reihen\n♡ Dandadan (Panini Verlags GmbH) · Prio mittel');
    expect(toasts.messages()).toContain('Einkaufsliste als Text kopiert');
  });

  it('respects the search filter and says so', async () => {
    const writeText = vi.fn(async () => {});
    setNavigator('clipboard', { writeText });
    renderView(props({ shoppingData: data(), shoppingSearch: 'Frieren' }));
    fireEvent.click(screen.getByRole('button', { name: 'Liste als Text kopieren' }));
    await flush();
    const text = writeText.mock.calls[0][0];
    expect(text.split('\n')[0]).toMatch(/, gefiltert$/);
    expect(text).toContain('Frieren Band 14');
    expect(text).not.toContain('Berserk');
    expect(text).not.toContain('Dandadan');
  });

  it('uses the share sheet when there is one; closing it is not an error', async () => {
    const share = vi.fn(async () => {});
    setNavigator('share', share);
    renderView(props({ shoppingData: data() }));
    fireEvent.click(screen.getByRole('button', { name: 'Liste teilen' }));
    await flush();
    expect(share).toHaveBeenCalledWith({ title: 'Einkaufsliste', text: expect.stringContaining('☐ Frieren Band 14') });

    share.mockImplementationOnce(async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); });
    const writeText = vi.fn(async () => {});
    setNavigator('clipboard', { writeText });
    fireEvent.click(screen.getByRole('button', { name: 'Liste teilen' }));
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(toasts.messages().some((m) => /kopiert|Textdatei|nicht weitergegeben/.test(m))).toBe(false);
  });

  it('falls back to a text file without clipboard access', async () => {
    setNavigator('clipboard', { writeText: vi.fn(async () => { throw new Error('denied'); }) });
    const created = vi.fn(() => 'blob:liste');
    const revoked = vi.fn();
    const oldCreate = URL.createObjectURL;
    const oldRevoke = URL.revokeObjectURL;
    URL.createObjectURL = created;
    URL.revokeObjectURL = revoked;
    restore.push(() => { URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; });
    const clicks = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicks.push(this.download); });
    restore.push(() => click.mockRestore());
    renderView(props({ shoppingData: data() }));
    fireEvent.click(screen.getByRole('button', { name: 'Liste als Text kopieren' }));
    await flush();
    expect(created).toHaveBeenCalled();
    expect(clicks).toEqual(['einkaufsliste.txt']);
    expect(toasts.messages()).toContain('Einkaufsliste als Textdatei gespeichert (einkaufsliste.txt)');
  });

  it('prints a sheet grouped by publisher and removes it after printing; the browser print command shows it too', async () => {
    const print = vi.fn();
    const oldPrint = window.print;
    window.print = print;
    restore.push(() => { window.print = oldPrint; });
    renderView(props({ shoppingData: data() }));
    expect(document.getElementById('shopping-print-sheet')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Liste drucken' }));
    await flush();
    const sheet = document.getElementById('shopping-print-sheet');
    expect(sheet).toBeTruthy();
    expect(sheet.parentElement).toBe(document.body);
    expect(print).toHaveBeenCalledTimes(1);
    expect([...sheet.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Egmont Manga', 'Panini Verlags GmbH', 'Gewünschte Reihen']);
    expect(plain(sheet.textContent)).toContain('☐ Berserk Band 41 – 7,50 € · Prio hoch');
    expect(sheet.querySelector('style').textContent).toContain('@media print');
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(document.getElementById('shopping-print-sheet')).toBeNull();

    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(document.getElementById('shopping-print-sheet')).toBeTruthy();
    await flush();
    expect(print).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(document.getElementById('shopping-print-sheet')).toBeNull();
  });

  it('disables share, copy and print while nothing is on the list', () => {
    renderView(props({ shoppingData: list([]) }));
    expect(screen.getByRole('button', { name: 'Liste als Text kopieren' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Liste drucken' }).disabled).toBe(true);
  });
});

describe('ShoppingListView layout', () => {
  it('item cards: the pills wrap as a whole, "Band 14" never splits and the title takes two lines first', () => {
    const long = 'Vom Landei zum Schwertheiligen – Ich bin nur ein alter Bauer';
    renderView(props({ shoppingData: list([row({ id: 1, manga_title: long, volume_number: '14', price: 13.5, priority: 2 })]) }));
    const volume = screen.getByText('Band 14');
    expect(volume.textContent).toBe('Band\u00a014');
    const pills = volume.parentElement;
    expect(pills.className).toContain('flex flex-wrap');
    expect(volume.className).toContain('max-w-full');
    const price = within(pills).getByText(/13,50/);
    expect(price.className).toContain('whitespace-nowrap');
    expect(within(pills).getByTitle('Wunsch-Priorität').className).toContain('whitespace-nowrap');
    const title = screen.getByRole('link', { name: long });
    expect(title.className).toContain('line-clamp-2');
    expect(title.className).not.toMatch(/(^|\s)truncate(\s|$)/);
  });

  it('keeps a number with the word before it and nothing else', () => {
    expect(keepNumberWithWord('Band 14')).toBe('Band\u00a014');
    expect(keepNumberWithWord('Band 1 (Special Edition)')).toBe('Band\u00a01 (Special Edition)');
    expect(keepNumberWithWord('Special Fanbook')).toBe('Special Fanbook');
    expect(keepNumberWithWord(null)).toBe('');
  });

  it('summary: the count pill never wraps, the actions show labels from sm on and keep their names below', () => {
    renderView(props({ shoppingData: list([row()], { total_missing: 170 }) }));
    const pill = document.getElementById('shop-total-pill');
    expect(pill.textContent).toBe('170 Bände');
    expect(pill.className).toContain('whitespace-nowrap');
    expect(pill.parentElement.className).toContain('flex-wrap');
    const expected = [['btn-shop-copy', 'Liste als Text kopieren', 'Kopieren'], ['btn-shop-print', 'Liste drucken', 'Drucken']];
    for (const [id, name, label] of expected) {
      const button = document.getElementById(id);
      expect(button.getAttribute('aria-label')).toBe(name);
      expect(name.toLowerCase()).toContain(label.toLowerCase());
      expect(within(button).getByText(label).className).toBe('hidden sm:inline');
    }
    const refresh = screen.getByRole('button', { name: 'Liste aktualisieren' });
    expect(within(refresh).getByText('Aktualisieren').className).toBe('hidden sm:inline');
    // refresh stays in one row with share, copy and print instead of wrapping on its own
    expect(refresh.parentElement).toBe(document.getElementById('btn-shop-copy').parentElement.parentElement);
  });

  it('the filter search keeps its width next to the publisher chips', () => {
    renderView();
    expect(screen.getByLabelText('Einkaufsliste filtern').parentElement.className).toContain('sm:w-72 sm:shrink-0');
  });
});


describe('ShoppingListView: owned in another own shelf', () => {
  const elsewhere = [
    { shelf_id: 2, shelf_name: 'Wohnzimmer', status: 'owned', owners: ['lena'] },
    { shelf_id: 3, shelf_name: 'Arbeitszimmer', status: 'ordered', owners: [] }
  ];
  const warning = 'Schon vorhanden in: Wohnzimmer (lena) · Schon bestellt in: Arbeitszimmer';

  afterEach(() => vi.unstubAllGlobals());

  it('warns on the card and on the scan of that volume, which stays bookable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(200, {
      isbn: '9783551000011', found: true, book: { title: 'Berserk', volume_number: '1', volume_number_known: true },
      matched_manga: { id: 9, title: 'Berserk' },
      matched_volume: { id: 1, manga_id: 9, volume_number: '1', status: 'Fehlt', owned_by_me: false, owners: [], owned_elsewhere: elsewhere }
    })));
    renderView(props({ shoppingData: list([row({ owned_elsewhere: elsewhere }), row({ id: 2, volume_number: '2', isbn: '9783551000028' })]) }));
    const notes = document.querySelectorAll('[data-elsewhere]');
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe(warning);

    await scan('9783551000011');
    const [entry] = scanEntries();
    expect(entry.dataset.kind).toBe('buy');
    expect(entry.querySelector('[data-elsewhere]').textContent).toBe(warning);
    expect(screen.getByRole('button', { name: '1 als gekauft abhaken' })).toBeTruthy();
  });
});

describe('ShoppingListView & ScanListPanel: "Für wen?" owner selection', () => {
  const people = [
    { user_id: 1, username: 'admin', role: 'admin' },
    { user_id: 2, username: 'anna', role: 'editor' }
  ];
  const adminUser = { id: 1, role: 'admin', username: 'admin' };

  afterEach(() => vi.unstubAllGlobals());

  it('passes targetUserId for another member or null for household purchases from list & scan panel', async () => {
    localStorage.removeItem(SCAN_LIST_KEY);
    vi.stubGlobal('fetch', vi.fn(async () => response(200, {
      isbn: '9783551000097', found: true, book: { title: 'Berserk', volume_number: '3', volume_number_known: true },
      matched_manga: { id: 9, title: 'Berserk' }, matched_volume: null
    })));
    const handleAddBought = vi.fn(async () => 'ok');
    const p = props({
      user: adminUser,
      people,
      handleAddBought,
      shoppingData: list([row({ id: 1 }), row({ id: 2, volume_number: '2', isbn: '9783551000028' })])
    });
    renderView(p);

    const listSelect = document.getElementById('shop-for-whom');
    expect(listSelect).toBeTruthy();
    // a visible label, not only "Für mich" without context
    expect(screen.getByLabelText('Für wen?', { selector: '#shop-for-whom' })).toBe(listSelect);
    expect(listSelect.closest('label').textContent).toMatch(/^Für wen\?/);
    fireEvent.change(listSelect, { target: { value: '2' } });

    await scan('9783551000097');
    const scanSelect = document.getElementById('shop-scan-for-whom');
    expect(scanSelect.value).toBe('2');

    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[0]);
    await act(async () => { await runBeforeLogout(); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(1, { targetUserId: 2 });

    fireEvent.change(scanSelect, { target: { value: 'nobody' } });
    expect(listSelect.value).toBe('nobody');

    fireEvent.click(screen.getAllByRole('button', { name: /Gekauft/ })[1]);
    await act(async () => { await runBeforeLogout(); });
    expect(p.handleQuickBuy).toHaveBeenCalledWith(2, { targetUserId: null });

    fireEvent.click(screen.getByRole('button', { name: '1 als gekauft abhaken' }));
    await flush();
    expect(handleAddBought).toHaveBeenCalledWith(
      expect.objectContaining({ mangaId: 9 }),
      { batch: true, owner_user_id: null }
    );
  });

  it('outboxRequest and patchVolume support household purchases (targetUserId: null)', () => {
    expect(outboxRequest({
      kind: 'purchase', volumeId: 7, userId: 1, targetUserId: null, value: true, purchase_date: '2026-11-15'
    })).toEqual({
      path: '/api/volumes/7',
      method: 'PUT',
      body: { status: 'Vorhanden', owner_user_id: null, purchase_date: '2026-11-15' }
    });
    const patched = patchVolume(
      { id: 7, status: 'Fehlt', owners: [], owned_by_me: false, purchase_date: null },
      { kind: 'purchase', targetUserId: null, purchase_date: '2026-11-15' },
      { detail: null, me: { id: 1 } }
    );
    expect(patched).toEqual({
      id: 7, status: 'Vorhanden', owners: [], owned_by_me: false, purchase_date: '2026-11-15'
    });
  });
});

describe('ShoppingListView "Nicht kaufen"', () => {
  const special = (over = {}) => row({ id: 3, volume_number: '1', type: 'special_edition', price: 45, isbn: null, ...over });
  const skipped = (over = {}) => ({
    id: 5, manga_id: 9, volume_number: '5', type: 'special_edition', notes: null, price: 16, currency: 'EUR', language: null,
    manga_title: 'Berserk', vol_cover: null, manga_cover: null, effective_publisher: 'Carlsen Manga', reason: 'manual', ...over
  });
  const sent = (fetchMock) => fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method, JSON.parse(init?.body ?? 'null')]);

  afterEach(() => vi.unstubAllGlobals());

  it('⊘ stores "skip" at once, hides the card, and the undo clears the choice and shows it again', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    const p = props();
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: 'Nicht kaufen: Berserk Band 1' }));
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(1);
    await flush();
    expect(sent(fetchMock)).toEqual([['/api/volumes/1/buy-choice', 'PUT', { choice: 'skip' }]]);
    expect(screen.getByText('„Berserk Band 1“ kommt nicht mehr auf die Einkaufsliste')).toBeTruthy();
    expect(p.fetchShoppingList).toHaveBeenCalled();
    expect(p.handleQuickBuy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await flush();
    expect(sent(fetchMock)[1]).toEqual(['/api/volumes/1/buy-choice', 'PUT', { choice: null }]);
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(2);
  });

  it('a refused choice brings the card back with the server text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(400, { error: 'Nur ein fehlender Band kann auf „Nicht kaufen“ stehen' })));
    const p = props();
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: 'Nicht kaufen: Berserk Band 2' }));
    await flush();
    expect(screen.getByText('Nur ein fehlender Band kann auf „Nicht kaufen“ stehen')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(2);
    expect(p.fetchShoppingList).not.toHaveBeenCalled();
  });

  it('sits in the row of "Gekauft" with a 50×48 px touch area, only for editors and only online', () => {
    const view = renderView();
    const skip = screen.getByRole('button', { name: 'Nicht kaufen: Berserk Band 1' });
    const buy = screen.getByRole('button', { name: 'Gekauft: Berserk Band 1' });
    expect(skip.parentElement).toBe(buy.parentElement);
    expect(skip.className.split(' ')).toEqual(expect.arrayContaining(['w-11', 'shrink-0', 'before:-top-[7px]', 'before:-bottom-[7px]', 'before:-right-[7px]', 'before:left-0']));
    expect(buy.className.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'hit-44', '[@media(pointer:coarse)]:h-9']));
    expect(skip.disabled).toBe(false);
    view.rerenderWith(props({ isOfflineMode: true }));
    expect(screen.getByRole('button', { name: 'Nicht kaufen: Berserk Band 1' }).disabled).toBe(true);
    view.rerenderWith(props({ canEdit: false }));
    expect(screen.queryByRole('button', { name: /^Nicht kaufen:/ })).toBeNull();
  });

  it('a special edition names its regular volume when that is on the list too', () => {
    renderView(props({ shoppingData: list([row(), special(), special({ id: 4, volume_number: '7' })]) }));
    const hints = Array.from(document.querySelectorAll('[data-regular-twin]')).map((n) => n.textContent);
    expect(hints).toEqual(['Band 1 steht auch normal auf der Liste']);
  });

  it('the folded section lists the skipped volumes; "Doch kaufen" clears the choice, or sets "buy" against a setting', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    const p = props({ shoppingData: list(undefined, { skipped: [skipped(), skipped({ id: 6, volume_number: '6', reason: 'setting' })] }) });
    renderView(p);
    const toggle = screen.getByRole('button', { name: /Nicht kaufen\s*\(2\)/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^Doch kaufen/ })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const row5 = screen.getByRole('button', { name: 'Doch kaufen: Berserk Band 5 (Special Edition)' }).closest('li');
    expect(row5.textContent).toContain('Carlsen Manga · 16,00');
    fireEvent.click(within(row5).getByRole('button'));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Doch kaufen: Berserk Band 6 (Special Edition)' }));
    await flush();
    expect(sent(fetchMock)).toEqual([
      ['/api/volumes/5/buy-choice', 'PUT', { choice: null }],
      ['/api/volumes/6/buy-choice', 'PUT', { choice: 'buy' }]
    ]);
    expect(p.fetchShoppingList).toHaveBeenCalledTimes(2);
    expect(p.fetchMangas).toHaveBeenCalledTimes(2);
  });

  it('no section without skipped volumes; "Doch kaufen" is disabled offline', () => {
    const view = renderView();
    expect(document.getElementById('shop-not-buying')).toBeNull();
    view.rerenderWith(props({ isOfflineMode: true, shoppingData: list(undefined, { skipped: [skipped()] }) }));
    fireEvent.click(screen.getByRole('button', { name: /Nicht kaufen\s*\(1\)/ }));
    expect(screen.getByRole('button', { name: /^Doch kaufen/ }).disabled).toBe(true);
  });

  it('special editions hidden by the setting carry the tag "Einstellung" and a note; "Doch kaufen" keeps a manual one with "buy" too', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    const p = props({ shoppingData: list(undefined, { special_editions: false, skipped: [skipped(), skipped({ id: 6, volume_number: '6', reason: 'setting' }), skipped({ id: 7, volume_number: '7', type: 'volume' })] }) });
    renderView(p);
    fireEvent.click(screen.getByRole('button', { name: /Nicht kaufen\s*\(3\)/ }));
    const tags = Array.from(document.querySelectorAll('[data-setting-tag]'));
    expect(tags.map((n) => [n.textContent, n.closest('li').textContent.includes('Band 6')])).toEqual([['Einstellung', true]]);
    expect(document.querySelector('[data-setting-note]').textContent).toBe('„Doch kaufen“ holt eine einzelne Sonderausgabe zurück auf die Liste, auch wenn der Haken in den Einstellungen aus bleibt.');
    for (const name of ['Doch kaufen: Berserk Band 5 (Special Edition)', 'Doch kaufen: Berserk Band 6 (Special Edition)', 'Doch kaufen: Berserk Band 7']) {
      fireEvent.click(screen.getByRole('button', { name }));
      await flush();
    }
    expect(sent(fetchMock).map(([url, , body]) => [url, body.choice])).toEqual([
      ['/api/volumes/5/buy-choice', 'buy'],
      ['/api/volumes/6/buy-choice', 'buy'],
      ['/api/volumes/7/buy-choice', null]
    ]);
  });

  it('with the setting off, the undo of ⊘ on a special edition keeps it with "buy"', async () => {
    const fetchMock = vi.fn(async () => response(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);
    renderView(props({ shoppingData: list([row(), special()], { special_editions: false }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Nicht kaufen: Berserk Band 1 (Special Edition)' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    await flush();
    expect(sent(fetchMock)).toEqual([['/api/volumes/3/buy-choice', 'PUT', { choice: 'skip' }], ['/api/volumes/3/buy-choice', 'PUT', { choice: 'buy' }]]);
    expect(document.querySelector('[data-setting-note]')).toBeNull();
  });
});

describe('ShoppingListView on a shelf the user only views', () => {
  it('shows no "Gekauft" or "Nicht kaufen" on entries the server marks can_edit false; the others keep them', () => {
    const p = props({ shoppingData: list([row(), row({ id: 2, volume_number: '2', isbn: '9783551000028', can_edit: false })]) });
    renderView(p);
    expect(screen.getAllByRole('button', { name: /^Gekauft/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Nicht kaufen/ })).toHaveLength(1);
    expect(screen.getByText(/Band 2/)).toBeTruthy();
    // the missing buttons are explained
    expect(screen.getAllByText('Nur Leserecht in diesem Regal')).toHaveLength(1);
  });
});

describe('ShoppingListView totals while a buy can be undone', () => {
  it('the header counts and sums without the pending buy at once, undo adds it back; onPendingBuys follows', async () => {
    vi.useFakeTimers();
    const onPendingBuys = vi.fn();
    const p = props({ onPendingBuys });
    renderView(p);
    expect(screen.getByText('2 Bände')).toBeTruthy();
    const allChip = () => screen.getByRole('button', { name: /^Alle Verlage/ }).textContent;
    const before = allChip();
    fireEvent.click(screen.getAllByRole('button', { name: /^Gekauft/ })[0]);
    expect(screen.getByText('1 Band')).toBeTruthy();
    // the publisher chips count without it too
    expect(Number(allChip().match(/\((\d+)\)/)[1])).toBe(Number(before.match(/\((\d+)\)/)[1]) - 1);
    expect(screen.getAllByText(/7,00\s€/).length).toBeGreaterThan(0);
    expect([...onPendingBuys.mock.calls.at(-1)[0]]).toEqual([1]);
    fireEvent.click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(screen.getByText('2 Bände')).toBeTruthy();
    expect([...onPendingBuys.mock.calls.at(-1)[0]]).toEqual([]);
  });
});
