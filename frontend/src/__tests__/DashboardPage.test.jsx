// Covers the dashboard page: loading, routing, scanner and offline behaviour.
import { rememberModules } from '../hooks/useModules';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';

const state = vi.hoisted(() => ({
  offline: false,
  scanCode: '9783551000001',
  mangaList: null,
  shopping: null,
  radar: null,
  shoppingCalls: [],
  radarCalls: [],
  shopScans: [],
  localHits: new Map()
}));

vi.mock('../utils/offlineStore', async (importOriginal) => ({
  ...(await importOriginal()),
  lookupLocalIsbn: vi.fn(async (isbn) => state.localHits.get(isbn) ?? null)
}));

vi.mock('../hooks/useMangaList', () => ({ default: () => state.mangaList }));
vi.mock('../hooks/useOfflineStatus', () => ({
  default: () => ({
    networkOffline: false, setNetworkOffline: vi.fn(), isOfflineMode: state.offline, offlineCopyAt: null,
    refreshingCopy: false, refreshError: null, handleRefreshOfflineCopy: vi.fn()
  })
}));
vi.mock('../hooks/useShoppingList', () => ({
  default: (args) => { state.shoppingCalls.push(args); return state.shopping; }
}));
vi.mock('../hooks/useReleaseRadar', () => ({
  default: (args) => { state.radarCalls.push(args); return state.radar; }
}));
vi.mock('../hooks/usePwaInstall', () => ({ default: () => ({ isInstallable: false, isInstalledApp: false, handleInstallClick: vi.fn() }) }));
vi.mock('../components/common/BarcodeScannerButton', () => ({
  default: ({ onDetected }) => <button type="button" onClick={() => onDetected(state.scanCode)}>Scan-Test</button>
}));
vi.mock('../components/modals/StatsPage', () => ({ default: ({ tab, onTab, onBack }) => (
  <div>Statistik-Seite {tab}<button type="button" onClick={() => onTab('lesen')}>Reiter Lesen</button><button type="button" onClick={onBack}>Zurück</button></div>
) }));
vi.mock('../components/modals/AddMangaModal', () => ({
  default: ({ isOpen, onClose, onSeriesCreated, prefill }) => (isOpen ? (
    <div>
      <span>Anlegen-Dialog {prefill ? `mit ${[prefill.form.title || '(leer)', prefill.volume?.isbn].filter(Boolean).join(' ')}` : 'leer'}</span>
      <button type="button" onClick={() => onSeriesCreated?.({ success: true, id: 42 })}>Nur Reihe angelegt</button>
      <button type="button" onClick={onClose}>Anlegen schließen</button>
    </div>
  ) : null)
}));
vi.mock('../components/modals/UserManagementModal', () => ({ default: () => null }));
vi.mock('../components/modals/ChangePasswordModal', () => ({ default: () => null }));
vi.mock('../components/modals/BackupRestoreModal', () => ({ default: () => null }));
vi.mock('../components/dashboard/ShoppingListView', () => ({
  default: ({ setActiveMainView, scanRef }) => {
    if (scanRef) scanRef.current = (code) => state.shopScans.push(code);
    return <button type="button" onClick={() => setActiveMainView('shelf')}>Zurück zum Regal</button>;
  }
}));
vi.mock('../components/dashboard/ReleaseRadarView', () => ({ default: () => <div>Radar-Ansicht</div> }));

import Dashboard, { ANIME_COUNT_DELAY_MS } from '../Dashboard';
import Toaster from '../components/common/Toaster';
import { fakeResponse, htmlResponse } from './fakeResponse';
import { buildShareLink, receiveDeepLink } from '../app/deepLink';
import { clearShelves } from '../utils/shelfScope';
import { readStoredSearch } from '../hooks/useCollectionFilters';

const json = (status, body) => fakeResponse(status, body);

let navigateTo = null;
function LocationProbe() {
  const location = useLocation();
  navigateTo = useNavigate();
  return <output data-testid="location" data-state={JSON.stringify(location.state ?? null)}>{location.pathname + location.search}</output>;
}

const renderDashboard = (url = '/', user = { id: 1, username: 'anna', role: 'editor' }) => render(
  <>
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/" element={<Dashboard user={user} onLogout={vi.fn()} />} />
        <Route path="/statistik/:tab?" element={<Dashboard user={user} onLogout={vi.fn()} />} />
        <Route path="/manga/:id" element={<div>Detailseite</div>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
    <Toaster />
  </>
);

const currentUrl = () => screen.getByTestId('location').textContent;

beforeEach(() => {
  state.offline = false;
  state.localHits.clear();
  state.shopScans = [];
  state.shoppingCalls = [];
  state.radarCalls = [];
  try { sessionStorage.clear(); localStorage.clear(); } catch (_) {}
  state.mangaList = {
    mangas: [{ id: 1, title: 'Naruto', status: 'Laufend', owned_volumes: 1, regular_owned: 1 }],
    loading: false, refreshing: false, error: null, fetchMangas: vi.fn()
  };
  state.shopping = {
    shoppingData: null, loadingShopping: false, shoppingPublisherFilter: 'ALL', setShoppingPublisherFilter: vi.fn(),
    shoppingSearch: '', setShoppingSearch: vi.fn(), buyingId: null, offlineLastUpdated: null, cacheWriteFailed: false,
    pendingPurchases: 0, failedPurchases: [], fetchShoppingList: vi.fn(), handleQuickBuy: vi.fn(), syncPendingPurchases: vi.fn()
  };
  state.radar = {
    radarData: null, loadingRadar: false, radarError: null, radarPublisherFilter: 'ALL', setRadarPublisherFilter: vi.fn(),
    radarStatusFilter: 'ALL', setRadarStatusFilter: vi.fn(), radarSearch: '', setRadarSearch: vi.fn(),
    markingDeliveredIds: new Set(), radarSubView: 'passion', setRadarSubView: vi.fn(), mpYear: 2026, setMpYear: vi.fn(),
    mpMonth: 10, setMpMonth: vi.fn(), mpData: null, loadingMp: false, mpError: null, mpSearch: '', setMpSearch: vi.fn(),
    mpPublisherFilter: 'ALL', setMpPublisherFilter: vi.fn(), mpPrintOnly: true, setMpPrintOnly: vi.fn(), mpMySeriesOnly: false,
    setMpMySeriesOnly: vi.fn(), importingMpIds: new Set(), fetchReleaseRadar: vi.fn(), handleMarkDelivered: vi.fn(),
    fetchMangaPassionReleases: vi.fn(), handlePrevMonth: vi.fn(), handleNextMonth: vi.fn(), handleCurrentMonth: vi.fn(),
    handleImportMangaPassion: vi.fn()
  };
});

// the bottom navigation stays mounted (hidden) above 640 px with its own scanner; the header's is the visible one
const headerScan = () => within(document.querySelector('header[data-sticky-header]')).getByText('Scan-Test');

// account menu, then "Verwaltung" (a lazy dialog)
const openAdmin = async () => {
  if (!document.getElementById('account-menu')) fireEvent.click(document.getElementById('btn-account-menu'));
  fireEvent.click(document.getElementById('btn-open-admin'));
  return screen.findByRole('dialog', { name: 'Verwaltung' });
};

describe('Dashboard', () => {
  it('the header stays sticky: no ancestor clips with overflow hidden, and it pads itself below the status bar', () => {
    renderDashboard('/');
    const header = document.querySelector('header[data-sticky-header]');
    expect(header.className).toMatch(/(^| )sticky( |$)/);
    expect(header.className).toContain('top-0');
    expect(header.className).toContain('pt-[max(0.75rem,env(safe-area-inset-top))]');
    for (let el = header.parentElement; el && el !== document.body; el = el.parentElement) {
      expect(el.className || '').not.toMatch(/overflow(-[xy])?-(hidden|auto|scroll)/);
    }
    expect(header.parentElement.className).toContain('overflow-x-clip');
  });

  it('?view=stats leads to the statistics page in place of the shelf', async () => {
    renderDashboard('/?view=stats');
    expect(await screen.findByText('Statistik-Seite ueberblick')).toBeTruthy();
    await waitFor(() => expect(currentUrl()).toBe('/statistik'));
    expect(document.getElementById('btn-nav-shelf')).toBeNull();
  });

  it('the statistics page: tabs change the address, a view leaves it, Zurück leads to the shelf', async () => {
    renderDashboard('/statistik/verlage');
    expect(await screen.findByText('Statistik-Seite verlage')).toBeTruthy();
    expect(document.title).toContain('Statistiken');
    fireEvent.click(screen.getByRole('button', { name: 'Reiter Lesen' }));
    await waitFor(() => expect(currentUrl()).toBe('/statistik/lesen'));
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(currentUrl()).toBe('/'));
    expect(screen.queryByText(/Statistik-Seite/)).toBeNull();
    expect(document.getElementById('btn-nav-shelf').getAttribute('aria-current')).toBe('page');
  });

  it('the browser Back leads to the statistics tab before', async () => {
    renderDashboard('/statistik/verlage');
    fireEvent.click(await screen.findByRole('button', { name: 'Reiter Lesen' }));
    await waitFor(() => expect(currentUrl()).toBe('/statistik/lesen'));
    // how many tabs "Zurück" of the page has to skip
    expect(JSON.parse(screen.getByTestId('location').dataset.state)).toEqual({ statsDepth: 1 });
    // the open tab again is no further step
    fireEvent.click(screen.getByRole('button', { name: 'Reiter Lesen' }));
    act(() => navigateTo(-1));
    await waitFor(() => expect(currentUrl()).toBe('/statistik/verlage'));
  });

  it('an unknown tab shows the overview', async () => {
    renderDashboard('/statistik/gibtsnicht');
    expect(await screen.findByText('Statistik-Seite ueberblick')).toBeTruthy();
  });

  it('?view=stats and /statistik do not open the statistics offline', async () => {
    state.offline = true;
    renderDashboard('/?view=stats', { id: 1, username: 'anna', role: 'visitor', realRole: 'editor', offline: true });
    await waitFor(() => expect(currentUrl()).toBe('/'));
    expect(screen.queryByText(/Statistik-Seite/)).toBeNull();
  });

  it('passes the user to the shopping hook (queue sync when offline mode ends) and the offline flag to the radar', () => {
    const user = { id: 5, username: 'anna', role: 'editor' };
    renderDashboard('/', user);
    expect(state.shoppingCalls.at(-1).user).toBe(user);
    expect(state.radarCalls.at(-1).offline).toBe(false);
  });

  it('every view change goes through the URL, also the back button of the shopping list', () => {
    renderDashboard('/');
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    expect(currentUrl()).toBe('/?view=shopping');
    expect(state.shopping.fetchShoppingList).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Zurück zum Regal'));
    expect(currentUrl()).toBe('/');

    fireEvent.click(document.getElementById('btn-nav-radar'));
    expect(currentUrl()).toBe('/?view=radar');
    expect(state.radar.fetchReleaseRadar).toHaveBeenCalled();
    expect(state.radar.fetchMangaPassionReleases).toHaveBeenCalledTimes(1);
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    expect(currentUrl()).toBe('/?view=shopping');
  });

  it('a view chosen in the app opens at its top; the shelf returns to its saved offset and Back keeps the browser\'s', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 600);
    try {
      renderDashboard('/');
      fireEvent.click(document.getElementById('btn-nav-shopping'));
      expect(currentUrl()).toBe('/?view=shopping');
      expect(scrollTo).toHaveBeenCalledWith(0, 0);

      scrollTo.mockClear();
      fireEvent.click(document.getElementById('btn-nav-shelf'));
      expect(currentUrl()).toBe('/');
      expect(scrollTo).not.toHaveBeenCalledWith(0, 0);
      expect(scrollTo).toHaveBeenCalledWith(0, 600);

      scrollTo.mockClear();
      fireEvent.click(document.getElementById('btn-nav-shelf'));
      expect(scrollTo).not.toHaveBeenCalled();

      fireEvent.click(document.getElementById('btn-nav-radar'));
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      scrollTo.mockClear();
      act(() => navigateTo(-1));
      expect(currentUrl()).toBe('/');
      expect(scrollTo).not.toHaveBeenCalledWith(0, 0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a scan with several similar series offers a choice instead of searching for the volume title', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, {
      found: true, isbn: state.scanCode, book: { title: 'Die Prophezeiung', series: 'Naruto' }, matched_manga: null,
      matched_candidates: [{ id: 1, title: 'Naruto Gaiden' }, { id: 2, title: 'Naruto Shippuden' }]
    })));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText('Mehrere Reihen passen – bitte auswählen')).toBeTruthy();
    expect(document.getElementById('main-search-input').value).toBe('');
    fireEvent.click(screen.getByText('Naruto Shippuden'));
    expect(currentUrl()).toBe('/manga/2');
  });

  it('choosing a series in the scan dialog replaces the dialog\'s history entry: one Back returns to the shelf', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, {
      found: true, isbn: state.scanCode, book: { title: 'Die Prophezeiung', series: 'Naruto' }, matched_manga: null,
      matched_candidates: [{ id: 1, title: 'Naruto Gaiden' }, { id: 2, title: 'Naruto Shippuden' }]
    })));
    window.history.replaceState(null, '', '/');
    const back = vi.spyOn(window.history, 'back');
    const length = window.history.length;
    render(
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Dashboard user={{ id: 1, username: 'anna', role: 'editor' }} onLogout={vi.fn()} />} />
          <Route path="/manga/:id" element={<div>Detailseite</div>} />
        </Routes>
      </BrowserRouter>
    );
    fireEvent.click(headerScan());
    await screen.findByText('Mehrere Reihen passen – bitte auswählen');
    // the lazy dialog writes its history entry in an effect after its chunk resolved
    await waitFor(() => expect(window.history.length).toBe(length + 1));
    fireEvent.click(screen.getByText('Naruto Shippuden'));
    expect(await screen.findByText('Detailseite')).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(window.location.pathname).toBe('/manga/2');
    expect(window.history.length).toBe(length + 1);
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });

  it('a scan that may fit one series asks and offers a new one, it does not open it unasked (issue 288)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, {
      found: true, isbn: state.scanCode, book: { title: 'Lycoris recoil - ganz normale Tage' }, matched_manga: null, matched_candidates: [{ id: 1, title: 'Lycoris Recoil' }]
    })));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText('Welche Reihe ist es?')).toBeTruthy();
    expect(screen.getByText('Gescannt: Lycoris recoil - ganz normale Tage')).toBeTruthy();
    expect(currentUrl()).toBe('/');
    // the row says which name the new series would get
    const dialog = screen.getByRole('dialog', { name: 'Welche Reihe ist es?' });
    expect(within(dialog).queryByRole('button', { name: 'Abbrechen' })).toBeNull();
    const create = within(dialog).getByRole('button', { name: /^Neue Reihe anlegen/ });
    expect(create.textContent).toContain('Lycoris recoil - ganz normale Tage');
    fireEvent.click(create);
    expect(await screen.findByText(`Anlegen-Dialog mit Lycoris recoil - ganz normale Tage ${state.scanCode}`)).toBeTruthy();
  });

  it('a reader finds another series of the collection by its title, but cannot create one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, {
      found: true, isbn: state.scanCode, book: { title: 'Lycoris recoil - ganz normale Tage' }, matched_manga: null, matched_candidates: [{ id: 9, title: 'Lycoris Recoil' }]
    })));
    renderDashboard('/', { id: 2, username: 'gast', role: 'reader' });
    fireEvent.click(headerScan());
    const dialog = await screen.findByRole('dialog', { name: 'Welche Reihe ist es?' });
    expect(within(dialog).queryByRole('button', { name: /^Neue Reihe anlegen/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Andere Reihe aus der Sammlung' }));
    fireEvent.change(within(dialog).getByLabelText('Reihe in der Sammlung suchen'), { target: { value: 'naru' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Naruto/ }));
    expect(currentUrl()).toBe('/manga/1');
  });

  it('an unknown ISBN shows the server message, keeps the digits out of the search and offers to add', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { found: false, isbn: state.scanCode, message: 'Keine Metadaten für diese ISBN gefunden.' })));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText('Keine Metadaten für diese ISBN gefunden.')).toBeTruthy();
    expect(document.getElementById('main-search-input').value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Reihe manuell anlegen' }));
    expect(await screen.findByText(`Anlegen-Dialog mit (leer) ${state.scanCode}`)).toBeTruthy();
    expect(screen.queryByText('Keine Metadaten für diese ISBN gefunden.')).toBeNull();
  });

  it('the scan messages share the toast stack: the busy message is replaced by the result', async () => {
    let answer;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText(`ISBN ${state.scanCode} wird gesucht...`)).toBeTruthy();
    await act(async () => { answer(json(200, { found: false, isbn: state.scanCode, message: 'Nichts gefunden.' })); });
    expect(await screen.findByText('Nichts gefunden.')).toBeTruthy();
    expect(screen.queryByText(/wird gesucht/)).toBeNull();
    expect(screen.getByText('Nichts gefunden.').closest('[role="status"]')).toBeTruthy();
  });

  it('a gateway error page and a network failure give a readable message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => htmlResponse(502)));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText(/ISBN-Suche fehlgeschlagen/)).toBeTruthy();
  });

  it('scanning offline says the lookup needs the server', async () => {
    state.offline = true;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderDashboard('/', { id: 1, username: 'anna', role: 'visitor', realRole: 'editor', offline: true });
    fireEvent.click(headerScan());
    expect(await screen.findByText(/braucht eine Verbindung/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a series created without its volume shows up in the list at once', async () => {
    renderDashboard('/');
    fireEvent.click(document.getElementById('btn-open-add-manga'));
    expect(await screen.findByText('Anlegen-Dialog leer')).toBeTruthy();
    state.mangaList.fetchMangas.mockClear();
    fireEvent.click(screen.getByText('Nur Reihe angelegt'));
    expect(state.mangaList.fetchMangas).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Anlegen schließen'));
    expect(screen.queryByText(/Anlegen-Dialog/)).toBeNull();
  });

  it('Escape closes the add dialog and drops a scan prefill; a manual open never carries one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, { found: true, isbn: state.scanCode, book: { title: 'Neu 1', series: 'Neu' } })));
    renderDashboard('/');
    fireEvent.click(headerScan());
    expect(await screen.findByText(`Anlegen-Dialog mit Neu ${state.scanCode}`)).toBeTruthy();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.queryByText(/Anlegen-Dialog/)).toBeNull();
    fireEvent.click(document.getElementById('btn-open-add-manga'));
    expect(await screen.findByText('Anlegen-Dialog leer')).toBeTruthy();
  });

  it('editors open the CSV dialog from Verwaltung; a closed dialog is not mounted', async () => {
    renderDashboard('/');
    expect(screen.queryByRole('dialog')).toBeNull();
    await openAdmin();
    fireEvent.click(document.getElementById('btn-admin-csv'));
    expect(await screen.findByRole('dialog', { name: /CSV-Export & Import/ })).toBeTruthy();
  });

  it('Back and Forward between views change the view and load its data', async () => {
    renderDashboard('/');
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    expect(currentUrl()).toBe('/?view=shopping');
    state.shopping.fetchShoppingList.mockClear();
    act(() => { navigateTo(-1); });
    expect(currentUrl()).toBe('/');
    expect(document.getElementById('btn-nav-shelf').getAttribute('aria-current')).toBe('page');
    act(() => { navigateTo(1); });
    expect(document.getElementById('btn-nav-shopping').getAttribute('aria-current')).toBe('page');
    expect(state.shopping.fetchShoppingList).toHaveBeenCalledTimes(1);
  });

  it('choosing the open view again reloads its data without a new history entry', () => {
    renderDashboard('/?view=shopping');
    state.shopping.fetchShoppingList.mockClear();
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    expect(state.shopping.fetchShoppingList).toHaveBeenCalledTimes(1);
    act(() => { navigateTo(-1); });
    expect(currentUrl()).toBe('/?view=shopping');
  });
});

describe('Dashboard: local scan and share target', () => {
  const localHit = { manga: { id: 4, title: 'Berserk' }, volume: { id: 9, status: 'Vorhanden' }, syncedAt: 1 };

  it('a volume of the offline copy opens its series without asking the server, also offline', async () => {
    state.localHits.set(state.scanCode, localHit);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderDashboard('/');
    fireEvent.click(headerScan());
    await waitFor(() => expect(currentUrl()).toBe('/manga/4'));
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/lookup/isbn'))).toBe(false);
    unmount();

    state.offline = true;
    renderDashboard('/', { id: 1, username: 'anna', role: 'visitor', realRole: 'editor', offline: true });
    fireEvent.click(headerScan());
    await waitFor(() => expect(currentUrl()).toBe('/manga/4'));
    expect(screen.queryByText(/braucht eine Verbindung/)).toBeNull();
  });

  it('a scan keeps the collection search and opens the series at the scanned volume', async () => {
    state.localHits.set(state.scanCode, localHit);
    vi.stubGlobal('fetch', vi.fn());
    renderDashboard('/');
    fireEvent.change(screen.getByRole('combobox', { name: 'Sammlung durchsuchen' }), { target: { value: 'Ber' } });
    fireEvent.click(headerScan());
    await waitFor(() => expect(currentUrl()).toBe('/manga/4'));
    expect(JSON.parse(screen.getByTestId('location').dataset.state)).toEqual({ scanVolume: 9 });
    expect(readStoredSearch(1)).toBe('Ber');
  });

  it('on the shopping list the header scan is a store scan: it stays there and asks nobody', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderDashboard('/?view=shopping');
    await screen.findByText('Zurück zum Regal');
    fireEvent.click(headerScan());
    await waitFor(() => expect(state.shopScans).toEqual([state.scanCode]));
    expect(currentUrl()).toBe('/?view=shopping');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/lookup/isbn'))).toBe(false);
  });

  it('a shared text with an ISBN is looked up like a scan and the share parameters leave the URL', async () => {
    state.localHits.set('9783551000002', localHit);
    vi.stubGlobal('fetch', vi.fn());
    renderDashboard('/?share_text=' + encodeURIComponent('Schau mal: ISBN 978-3-551-00000-2'));
    await waitFor(() => expect(currentUrl()).toBe('/manga/4'));
  });

  it('a shared text without an ISBN says so and the URL is cleaned; a Manga Passion link offers to add the series', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const { unmount } = renderDashboard('/?view=shopping&share_text=hallo');
    expect(await screen.findByText('Im geteilten Text wurde keine ISBN gefunden.')).toBeTruthy();
    expect(currentUrl()).toBe('/?view=shopping');
    unmount();

    renderDashboard('/?share_url=' + encodeURIComponent('https://www.manga-passion.de/editions/123/berserk'));
    expect(await screen.findByText(/Manga-Passion-Link erkannt/)).toBeTruthy();
    expect(currentUrl()).toBe('/');
    fireEvent.click(screen.getByRole('button', { name: 'Reihe anlegen' }));
    expect(await screen.findByText('Anlegen-Dialog leer')).toBeTruthy();
  });

  const CR_TEXT = 'Frieren E7 auf Crunchyroll https://www.crunchyroll.com/de/watch/GG1U2Q5MW/the-hero-party';
  const animeApi = (calls) => vi.fn(async (url, init = {}) => {
    calls.push(`${init.method || 'GET'} ${url}`);
    if (url === '/api/anime') return json(200, [{ id: 1, title: 'Frieren', episodes: 28, my_progress: { status: 'Schaue', episodes_watched: 6 }, progress_users: [] }]);
    if (url === '/api/anime/resolve-link') {
      return json(200, { service: 'crunchyroll', kind: 'episode', external_id: 'GG1U2Q5MW', series_id: null, series_title: 'Frieren', episode: 7, episode_source: 'text', anime_id: 1, match: 'title', candidates: [], url: 'https://www.crunchyroll.com/watch/GG1U2Q5MW/the-hero-party', page_checked: false });
    }
    return json(200, {});
  });

  it('a shared Crunchyroll link opens the anime tab and asks "Frieren, Folge 7 gesehen?" instead of looking for an ISBN', async () => {
    const calls = [];
    vi.stubGlobal('fetch', animeApi(calls));
    renderDashboard('/?share_text=' + encodeURIComponent(CR_TEXT));
    expect(await screen.findByRole('heading', { name: 'Frieren, Folge 7 gesehen?' })).toBeTruthy();
    expect(currentUrl()).toBe('/?view=anime');
    expect(calls).toContain('POST /api/anime/resolve-link');
    expect(screen.queryByText('Im geteilten Text wurde keine ISBN gefunden.')).toBeNull();
  });

  it('"Zur Liste hinzufügen" searches the series title; the added entry is then the one the episode is saved for', async () => {
    const calls = [];
    let list = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      const method = init.method || 'GET';
      calls.push(`${method} ${url}`);
      if (url === '/api/anime' && method === 'POST') {
        list = [{ id: 5, title: 'Frieren', episodes: 28, my_progress: null, progress_users: [] }];
        return json(200, { ...list[0], progress: [] });
      }
      if (url === '/api/anime') return json(200, list);
      if (url === '/api/anime/resolve-link') {
        return json(200, { service: 'crunchyroll', kind: 'episode', external_id: 'GG1U2Q5MW', series_id: 'GG5H5XQX4', series_title: 'Frieren', episode: 7, episode_source: 'text', anime_id: null, match: null, candidates: [], url: 'https://www.crunchyroll.com/watch/GG1U2Q5MW/the-hero-party', page_checked: false });
      }
      if (url.startsWith('/api/anime/search')) return json(200, { results: [{ anilist_id: 154587, mal_id: null, title: { preferred: 'Frieren' }, in_collection_id: null }], sources_used: ['anilist'], partial: false });
      if (url === '/api/anime/5/watched') return json(200, { anime_id: 5, progress: { status: 'Schaue', episodes_watched: 7, resume_url: null, resume_episode: 7 } });
      return json(200, {});
    }));
    renderDashboard('/?share_text=' + encodeURIComponent(CR_TEXT));
    fireEvent.click(await screen.findByRole('button', { name: /Zur Liste hinzufügen/ }));
    expect(await screen.findByDisplayValue('Frieren')).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET /api/anime/search?q=Frieren'))).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: /^Hinzufügen/ }));
    expect(await screen.findByRole('heading', { name: 'Frieren, Folge 7 gesehen?' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Anime hinzufügen/ })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Ja, gesehen' }));
    await waitFor(() => expect(calls).toContain('POST /api/anime/5/watched'));
  });

  it('visitors get a note for a shared streaming link and no request', async () => {
    const calls = [];
    vi.stubGlobal('fetch', animeApi(calls));
    renderDashboard('/?share_text=' + encodeURIComponent(CR_TEXT), { id: 3, username: 'vera', role: 'visitor' });
    expect(await screen.findByText('Nur Bearbeiter können ihren Fortschritt speichern.')).toBeTruthy();
    expect(calls).not.toContain('POST /api/anime/resolve-link');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the Anime tab count catches up without opening the tab: the list loads once in the background (Gemini audit BUG-09)', async () => {
    const calls = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('fetch', animeApi(calls));
    try {
      renderDashboard('/');
      const animeGets = () => calls.filter((c) => c === 'GET /api/anime').length;
      expect(animeGets()).toBe(0);
      expect(document.getElementById('btn-nav-anime').textContent).toBe('Anime');
      await act(async () => { vi.advanceTimersByTime(ANIME_COUNT_DELAY_MS - 1); });
      expect(animeGets()).toBe(0);
      await act(async () => { vi.advanceTimersByTime(1); });
      expect(animeGets()).toBe(1);
      vi.useRealTimers();
      await waitFor(() => expect(document.getElementById('btn-nav-anime').textContent).toBe('Anime1'));
      // opening the tab afterwards does not need a second background load
      expect(animeGets()).toBe(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('a share from the app shell (deep link) reaches the mounted dashboard; a share without a streaming link is read for an ISBN', async () => {
    const calls = [];
    vi.stubGlobal('fetch', animeApi(calls));
    renderDashboard('/');
    act(() => { receiveDeepLink(buildShareLink({ text: CR_TEXT })); });
    expect(await screen.findByRole('heading', { name: 'Frieren, Folge 7 gesehen?' })).toBeTruthy();
    expect(currentUrl()).toBe('/?view=anime');
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    act(() => { receiveDeepLink(buildShareLink({ text: 'Notiz ohne Nummer' })); });
    expect(await screen.findByText('Im geteilten Text wurde keine ISBN gefunden.')).toBeTruthy();
  });
});

describe('Dashboard: foreground refresh', () => {
  it('reloads the shelf when the app returns after more than a minute in the background, not after a short switch', () => {
    let t = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => t);
    const setVisibility = (value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      renderDashboard('/');
      state.mangaList.fetchMangas.mockClear();
      setVisibility('hidden');
      t += 5_000;
      setVisibility('visible');
      expect(state.mangaList.fetchMangas).not.toHaveBeenCalled();
      setVisibility('hidden');
      t += 61_000;
      setVisibility('visible');
      expect(state.mangaList.fetchMangas).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      delete document.visibilityState;
    }
  });
});

describe('Dashboard page structure', () => {
  it('starts with a skip link to the main region and names the tab after the view', async () => {
    renderDashboard('/');
    const skip = screen.getByRole('link', { name: 'Zum Inhalt springen' });
    expect(document.querySelector('a[href], button')).toBe(skip);
    expect(screen.getByRole('main').id).toBe(skip.getAttribute('href').slice(1));
    expect(document.title).toBe('Sammlung – Manga Shelf');
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    await waitFor(() => expect(document.title).toBe('Einkaufsliste – Manga Shelf'));
    fireEvent.click(document.getElementById('btn-nav-radar'));
    await waitFor(() => expect(document.title).toBe('Release-Radar – Manga Shelf'));
  });

  it.each([['films', 'Filme & Serien'], ['cards', 'Karten'], ['boardgames', 'Brettspiele'], ['filmdates', 'Film-Termine']])('names the tab after the module view %s', (view, title) => {
    const on = (id) => ({ id, name: id, beta: true, enabled: true, hidden: false, shown: true });
    rememberModules({ modules: ['anime', 'films', 'cards', 'boardgames'].map(on), can_manage: false });
    renderDashboard(`/?view=${view}`);
    expect(document.title).toBe(`${title} – Manga Shelf`);
  });

  it('the header reaches below the iOS status bar and names the app heading', () => {
    renderDashboard('/');
    expect(screen.getByRole('banner').className).toMatch(/pt-\[max\(0\.75rem,env\(safe-area-inset-top\)\)\]/);
    expect(screen.getByRole('heading', { level: 1 }).tabIndex).toBe(-1);
    expect(screen.getByRole('heading', { level: 2, name: 'Sammlung' })).toBeTruthy();
  });
});

describe('Dashboard: shelf filters in the URL', () => {
  const shelf = [
    { id: 1, title: 'Naruto', author: 'Masashi Kishimoto', publisher: 'Carlsen Manga', status: 'Laufend', owned_volumes: 1, regular_owned: 1, total_volumes: 72, missing_count: 2 },
    { id: 2, title: 'Death Note', author: 'Tsugumi Ohba, Takeshi Obata', publisher: 'Tokyopop', status: 'Abgeschlossen', owned_volumes: 12, regular_owned: 12, total_volumes: 12 },
    { id: 3, title: 'Bakuman', author: 'Tsugumi Ohba / Takeshi Obata', publisher: 'Tokyopop', status: 'Abgeschlossen', owned_volumes: 3, regular_owned: 3, total_volumes: 20, collecting: 'abgebrochen' }
  ];
  const titlesShown = () => ['Naruto', 'Death Note', 'Bakuman'].filter(t => screen.queryAllByText(t).length > 0);

  beforeEach(() => { state.mangaList = { ...state.mangaList, mangas: shelf }; });

  it('?author= and ?collect= of a link filter the shelf; the author chip clears its filter and the URL', async () => {
    renderDashboard('/?author=Tsugumi%20Ohba&collect=complete');
    expect(titlesShown()).toEqual(['Death Note']);
    expect(screen.getByLabelText('Sammelstand filtern').value).toBe('complete');
    fireEvent.click(screen.getByRole('button', { name: 'Autor-Filter „Tsugumi Ohba“ entfernen' }));
    await waitFor(() => expect(currentUrl()).toBe('/?collect=complete'));
    expect(titlesShown()).toEqual(['Death Note']);
  });

  it('a filter change replaces the history entry and keeps ?view=; localStorage stays the default without URL values', async () => {
    localStorage.setItem('mangashelf_collect_filter', 'gaps');
    renderDashboard('/');
    expect(titlesShown()).toEqual(['Naruto']);
    expect(currentUrl()).toBe('/');
    fireEvent.change(screen.getByLabelText('Sammelstand filtern'), { target: { value: 'abgebrochen' } });
    await waitFor(() => expect(currentUrl()).toBe('/?collect=abgebrochen'));
    expect(titlesShown()).toEqual(['Bakuman']);
    fireEvent.click(document.getElementById('btn-nav-shopping'));
    expect(currentUrl()).toBe('/?collect=abgebrochen&view=shopping');
    act(() => navigateTo(-1));
    expect(currentUrl()).toBe('/?collect=abgebrochen');
    expect(localStorage.getItem('mangashelf_collect_filter')).toBe('abgebrochen');
  });

  it('grouping by publisher shows a section heading per publisher with its count', async () => {
    renderDashboard('/?group=publisher');
    const sections = () => [...document.querySelectorAll('section[aria-labelledby^="shelf-group-"]')];
    expect(sections().map(s => s.querySelector('h3').textContent)).toEqual(['Carlsen Manga1 Reihe', 'TOKYOPOP2 Reihen']);
    expect(sections()[1].textContent).toContain('Death Note');
    fireEvent.change(screen.getByLabelText('Gruppieren'), { target: { value: 'none' } });
    await waitFor(() => expect(currentUrl()).toBe('/'));
    expect(sections()).toHaveLength(0);
  });
});

describe('Dashboard: shelves and the tools menu', () => {
  const rows = [
    { id: 1, title: 'Naruto', status: 'Laufend', owned_volumes: 1, regular_owned: 1, shelf_id: 1 },
    { id: 2, title: 'Dandadan', status: 'Laufend', owned_volumes: 1, regular_owned: 1, shelf_id: 3 }
  ];
  const shelvesAnswer = { shelves: [{ id: 1, name: 'Familie', role: 'owner', is_default: true }, { id: 3, name: 'Zweites', role: 'viewer', is_default: false }] };
  const quality = {
    generated_at: '2026-10-04T00:00:00Z', today: '2026-10-04', limit: 50,
    checks: [{ id: 'series_without_cover', count: 1, items: [{ id: 2, title: 'Dandadan', publisher: null }] }]
  };
  const shown = () => ['Naruto', 'Dandadan'].filter((title) => screen.queryAllByText(title).length > 0);

  beforeEach(() => {
    clearShelves();
    state.mangaList = { ...state.mangaList, mangas: rows };
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const path = String(url);
      if (path === '/api/shelves') return json(200, shelvesAnswer);
      if (path.endsWith('/api/maintenance/quality')) return json(200, quality);
      return json(404, { error: 'unbekannt' });
    }));
  });

  it('a series link in "Sammlung aufräumen" opened from Verwaltung closes the dialog and opens the series', async () => {
    renderDashboard('/');
    await openAdmin();
    fireEvent.click(document.getElementById('btn-admin-cleanup'));
    const dialog = await screen.findByRole('dialog', { name: /Sammlung aufräumen/ });
    fireEvent.click(within(dialog).getByRole('link', { name: 'Dandadan' }));
    await waitFor(() => expect(currentUrl()).toBe('/manga/2'));
    expect(screen.getByText('Detailseite')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /Sammlung aufräumen/ })).toBeNull();
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('dialog', { name: 'Verwaltung' }), 'a series opened from the tool stays open, no Verwaltung on top').toBeNull();
  });

  it('closing Einstellungen opened from Verwaltung leads back to Verwaltung', async () => {
    renderDashboard('/');
    await openAdmin();
    fireEvent.click(document.getElementById('btn-admin-account'));
    const settings = await screen.findByRole('dialog', { name: 'Einstellungen' });
    fireEvent.keyDown(settings, { key: 'Escape' });
    expect(await screen.findByRole('dialog', { name: 'Verwaltung' })).toBeTruthy();
  });

  it('closing a dialog opened from Verwaltung leads back to Verwaltung; closing Verwaltung itself ends there', async () => {
    renderDashboard('/');
    await openAdmin();
    fireEvent.click(document.getElementById('btn-admin-cleanup'));
    const dialog = await screen.findByRole('dialog', { name: /Sammlung aufräumen/ });
    expect(screen.queryByRole('dialog', { name: 'Verwaltung' })).toBeNull();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Schließen' })[0]);
    const hub = await screen.findByRole('dialog', { name: 'Verwaltung' });
    expect(screen.queryByRole('dialog', { name: /Sammlung aufräumen/ })).toBeNull();
    fireEvent.click(within(hub).getAllByRole('button', { name: 'Schließen' })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the shelf chip narrows the shelf and the lists; "Zurücksetzen" and a missing shelf go back to every shelf', async () => {
    renderDashboard('/');
    const chip = await screen.findByLabelText('Regal filtern');
    await waitFor(() => expect([...chip.options].map((o) => o.textContent)).toEqual(['Alle Regale', 'Familie (1)', 'Zweites (1)']));
    fireEvent.change(chip, { target: { value: '3' } });
    expect(shown()).toEqual(['Dandadan']);
    expect(state.shoppingCalls.at(-1).shelfFilter).toBe('3');
    expect(state.radarCalls.at(-1).shelfFilter).toBe('3');
    expect(state.shopping.fetchShoppingList).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Filter und Suche zurücksetzen' }));
    expect(screen.getByLabelText('Regal filtern').value).toBe('ALL');
    expect(shown()).toEqual(['Naruto', 'Dandadan']);

    fireEvent.change(screen.getByLabelText('Regal filtern'), { target: { value: '3' } });
    act(() => state.shoppingCalls.at(-1).onShelfMissing());
    expect(screen.getByLabelText('Regal filtern').value).toBe('ALL');
  });

  it('Escape closes the account menu, hands focus back and leaves the search alone', () => {
    renderDashboard('/');
    const search = document.getElementById('main-search-input');
    fireEvent.change(search, { target: { value: 'Nar' } });
    const account = document.getElementById('btn-account-menu');
    fireEvent.click(account);
    const item = document.getElementById('btn-open-admin');
    item.focus();
    expect(document.getElementById('account-menu').getAttribute('role')).toBeNull();
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(document.getElementById('account-menu')).toBeNull();
    expect(document.activeElement).toBe(account);
    expect(search.value).toBe('Nar');
  });
});
