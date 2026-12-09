// MangaDetail wiring of the extracted hooks, and ReaderBar.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const scan = vi.hoisted(() => ({ code: '' }));
vi.mock('../components/common/BarcodeScannerButton', () => ({
  default: ({ id, buttonText, onDetected, children }) => <button type="button" id={id} onClick={() => onDetected(scan.code)}>{children || buttonText}</button>
}));
vi.mock('../utils/offlineStore', async (importOriginal) => ({
  ...(await importOriginal()),
  loadMangaDetail: vi.fn(async () => null),
  updateCachedManga: vi.fn(async () => {}),
  patchCachedManga: vi.fn(async () => {}),
  syncOfflineCopy: vi.fn(async () => true)
}));

import MangaDetail from '../MangaDetail';
import ReaderBar from '../components/detail/ReaderBar';
import { localDateString } from '../hooks/useVolumeActions';
import { NARROW_QUERY } from '../components/common/BottomNav';
import { clearDataCache } from '../utils/dataCache';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';
import { noteCoverFill, resetCoverFills } from '../utils/coverFill';

const json = (status, body) => fakeResponse(status, body);
const editor = { id: 2, username: 'ed', role: 'editor' };
const visitor = { id: 3, username: 'gast', role: 'visitor' };
const VOLUMES = [
  { id: 51, manga_id: 5, volume_number: '1', type: 'volume', status: 'Vorhanden', isbn: '9783551000019', owners: [{ user_id: 2 }], read_users: [], read_by: [] }
];
const READERS = [{ user_id: 2, username: 'ed', read_count: 0, unread_count: 1, total_owned: 1 }];
const mangaWith = (extra = {}) => ({ id: 5, title: 'Server Titel', status: 'Laufend', total_volumes: 3, volumes: VOLUMES, reader_stats: READERS, ...extra });

function phone() {
  vi.stubGlobal('matchMedia', vi.fn((query) => ({ matches: query === NARROW_QUERY, media: query, addEventListener() {}, removeEventListener() {} })));
}

function serve({ manga = mangaWith(), lookup = () => json(404, {}), extra = () => undefined } = {}) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const custom = extra(url, init);
    if (custom) return custom;
    if (url === '/api/mangas/5') return json(200, manga);
    if (url.startsWith('/api/mangas/5/gaps')) return json(200, { matched: false, gaps: [] });
    if (url.startsWith('/api/lookup/isbn')) return lookup(url);
    return json(404, {});
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const bodiesOf = (fetchMock, url, method = 'POST') => fetchMock.mock.calls
  .filter(([u, i]) => u === url && (i?.method || 'GET') === method)
  .map(([, i]) => JSON.parse(i.body));

const renderPage = (user = editor) => render(
  <MemoryRouter initialEntries={['/manga/5']}>
    <Routes><Route path="/manga/:id" element={<MangaDetail user={user} />} /></Routes>
  </MemoryRouter>
);

let toasts;
beforeEach(() => {
  toasts = recordToasts();
  clearDataCache();
  localStorage.clear();
  localStorage.setItem('mangashelf_volume_view_mode', 'grid');
  scan.code = '';
});
afterEach(() => {
  toasts.stop();
  vi.unstubAllGlobals();
});

describe('MangaDetail wiring (round 5 hooks)', () => {
  it('a scanned ISBN this series lacks fills the add form with number, price and the ISBN, which the new volume keeps', async () => {
    phone();
    const fetchMock = serve({
      lookup: () => json(200, { isbn: '9783551000035', found: true, matched_manga: { id: 5 }, matched_volume: null, book: { volume_number: '3', volume_number_known: true, price: 7.5 } }),
      extra: (url, init) => (url === '/api/volumes' && init.method === 'POST' ? json(200, { id: 60 }) : undefined)
    });
    renderPage();
    await screen.findByText('Server Titel');
    scan.code = '978-3-551-00003-5';
    fireEvent.click(document.getElementById('btn-detail-scan'));
    expect(await screen.findByText('ISBN 9783551000035')).toBeTruthy();
    const number = document.getElementById('add-volume-number');
    expect(number.value).toBe('3');
    fireEvent.submit(number.closest('form'));
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/volumes')).toHaveLength(1));
    expect(bodiesOf(fetchMock, '/api/volumes')[0]).toMatchObject({ manga_id: '5', volume_number: '3', isbn: '9783551000035' });
    await waitFor(() => expect(screen.queryByText('ISBN 9783551000035')).toBeNull());
  });

  it('without an ISBN in the answer the scanned code is kept; the chip can be removed', async () => {
    phone();
    serve({ lookup: () => json(200, { found: true, matched_manga: { id: 5 }, matched_volume: null, book: { volume_number: '3', volume_number_known: true } }) });
    renderPage();
    await screen.findByText('Server Titel');
    scan.code = '3551000034';
    fireEvent.click(document.getElementById('btn-detail-scan'));
    expect(await screen.findByText('ISBN 9783551000033')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Gescannte ISBN entfernen' }));
    expect(screen.queryByText(/^ISBN /)).toBeNull();
  });

  it('a scanned ISBN on the series page also fetches cover and volume metadata via /api/volumes/lookup and sends them on add', async () => {
    phone();
    const fetchMock = serve({
      lookup: () => json(200, {
        isbn: '9783551000035',
        found: true,
        matched_manga: { id: 5 },
        matched_volume: null,
        book: { volume_number: '3', volume_number_known: true, price: 7.5, pages: 180 }
      }),
      extra: (url, init) => {
        if (url.startsWith('/api/volumes/lookup?')) {
          return json(200, {
            success: true,
            matched: true,
            data: {
              volume_number: '3',
              cover_image: '/uploads/mp-cover-3.jpg',
              release_date: '2024-05-01',
              release_year: 2024,
              pages: 192,
              publisher: 'Carlsen Manga',
              notes: 'Der dritte Band'
            }
          });
        }
        if (url === '/api/volumes' && init.method === 'POST') return json(200, { id: 60 });
        return undefined;
      }
    });
    renderPage();
    await screen.findByText('Server Titel');
    scan.code = '978-3-551-00003-5';
    fireEvent.click(document.getElementById('btn-detail-scan'));
    expect(await screen.findByText('ISBN 9783551000035')).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.startsWith('/api/volumes/lookup?'))).toBe(true));
    const number = document.getElementById('add-volume-number');
    fireEvent.submit(number.closest('form'));
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/volumes')).toHaveLength(1));
    expect(bodiesOf(fetchMock, '/api/volumes')[0]).toMatchObject({
      manga_id: '5',
      volume_number: '3',
      isbn: '9783551000035',
      cover_image: '/uploads/mp-cover-3.jpg',
      release_date: '2024-05-01',
      release_year: 2024,
      pages: 192,
      publisher: 'Carlsen Manga',
      notes: 'Der dritte Band'
    });
  });

  it('a scan sends the publisher only when it differs from the series publisher, and its details only for the scanned number', async () => {
    phone();
    const fetchMock = serve({
      manga: mangaWith({ publisher: 'Carlsen Manga' }),
      lookup: () => json(200, {
        isbn: '9783551000035',
        found: true,
        matched_manga: { id: 5 },
        matched_volume: null,
        book: { volume_number: '3', volume_number_known: true, pages: 180, publisher: 'Carlsen Manga', subtitle: 'Der dritte Band' }
      }),
      extra: (url, init) => {
        if (url.startsWith('/api/volumes/lookup?')) return json(200, { success: true, matched: true, data: { volume_number: '3', pages: 192, publisher: 'Carlsen Manga!' } });
        if (url === '/api/volumes' && init.method === 'POST') return json(200, { id: 61 });
        return undefined;
      }
    });
    renderPage();
    await screen.findByText('Server Titel');
    scan.code = '978-3-551-00003-5';
    fireEvent.click(document.getElementById('btn-detail-scan'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.startsWith('/api/volumes/lookup?'))).toBe(true));
    const number = document.getElementById('add-volume-number');
    await waitFor(() => expect(number.value).toBe('3'));
    // the same volume: pages and title of the scan, no volume publisher (it is the series')
    fireEvent.submit(number.closest('form'));
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/volumes')).toHaveLength(1));
    const first = bodiesOf(fetchMock, '/api/volumes')[0];
    expect(first).toMatchObject({ volume_number: '3', isbn: '9783551000035', pages: 192, notes: 'Der dritte Band' });
    expect(first).not.toHaveProperty('publisher');

    // a second scan, then another number typed by hand: the scanned details stay with the scanned volume
    fireEvent.click(document.getElementById('btn-detail-scan'));
    await waitFor(() => expect(number.value).toBe('3'));
    fireEvent.change(number, { target: { value: '4' } });
    fireEvent.submit(number.closest('form'));
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/volumes')).toHaveLength(2));
    const second = bodiesOf(fetchMock, '/api/volumes')[1];
    expect(second.volume_number).toBe('4');
    expect(second).not.toHaveProperty('pages');
    expect(second).not.toHaveProperty('notes');
  });

  it('scanning an ISBN inside the volume edit modal immediately triggers /api/volumes/lookup with that ISBN', async () => {
    const fetchMock = serve({
      extra: (url) => {
        if (url.startsWith('/api/volumes/lookup?')) {
          return json(200, {
            success: true,
            matched: true,
            data: {
              isbn: '9783551000019',
              cover_image: '/uploads/mp-vol1.jpg',
              release_date: '2020-01-15',
              release_year: 2020,
              pages: 208,
              publisher: 'Carlsen Manga',
              notes: 'Auftakt'
            }
          });
        }
        return undefined;
      }
    });
    renderPage();
    await screen.findByText('Server Titel');
    fireEvent.click(document.querySelector('[data-volume-id="51"]'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    scan.code = '9783551000019';
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Scannen' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u.startsWith('/api/volumes/lookup?') && u.includes('isbn=9783551000019'))).toBe(true));
    await waitFor(() => expect(screen.getByLabelText(/Seitenzahl/).value).toBe('208'));
    expect(screen.getByLabelText('Verlag').value).toBe('Carlsen Manga');
  });

  it('"Gelesen am" in the reader bar dates the next read toggle', async () => {
    const fetchMock = serve({ extra: (url, init) => (url === '/api/volumes/51/read' && init.method === 'POST' ? json(200, { success: true, is_read: true, read_by: [2], read_users: [] }) : undefined) });
    renderPage();
    const date = await screen.findByLabelText('Gelesen am');
    expect(date.getAttribute('type')).toBe('date');
    expect(date.value).toBe('');
    expect(date.getAttribute('max')).toBe(localDateString());
    fireEvent.change(date, { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByTitle('Lesestatus umschalten (Gelesen / Ungelesen)'));
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/volumes/51/read')).toHaveLength(1));
    const body = bodiesOf(fetchMock, '/api/volumes/51/read')[0];
    expect(body.read).toBe(true);
    expect(body.read_at).toBe(new Date('2026-09-01T12:00:00').toISOString().slice(0, 19).replace('T', ' '));
  });

  it('visitors get no date field', async () => {
    serve();
    renderPage(visitor);
    await screen.findByText('Server Titel');
    expect(screen.queryByLabelText('Gelesen am')).toBeNull();
  });

  it('"Genres nachladen" shows for a linked series without tags and asks the server for the tags only', async () => {
    let tags = '';
    const fetchMock = serve({
      extra: (url, init) => {
        if (url === '/api/mangas/5') return json(200, mangaWith({ manga_passion_id: 77, tags }));
        if (url === '/api/mangas/5/sync-edition' && init.method === 'POST') {
          tags = 'Action, Drama';
          return json(200, { success: true, updated: true, source: 'cache', tags });
        }
        return undefined;
      }
    });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Infos' }));
    const button = await screen.findByRole('button', { name: /Genres nachladen/ });
    expect(button.id).toBe('btn-fill-tags');
    fireEvent.click(button);
    await waitFor(() => expect(bodiesOf(fetchMock, '/api/mangas/5/sync-edition')).toEqual([{ tags_only: true }]));
    const list = await screen.findByRole('list', { name: 'Genres und Tags' });
    expect(within(list).getByText('Action')).toBeTruthy();
    expect(document.getElementById('btn-fill-tags')).toBeNull();
  });

  it('no "Genres nachladen" for visitors, unlinked series or series with tags', async () => {
    for (const [user, manga] of [[visitor, mangaWith({ manga_passion_id: 77 })], [editor, mangaWith()], [editor, mangaWith({ manga_passion_id: 77, tags: 'Action' })]]) {
      clearDataCache();
      serve({ manga });
      const view = renderPage(user);
      await screen.findByText('Server Titel');
      fireEvent.click(screen.getByRole('tab', { name: 'Infos' }));
      expect(document.getElementById('detail-info')).toBeTruthy();
      expect(document.getElementById('btn-fill-tags')).toBeNull();
      view.unmount();
    }
  });
});

describe('MangaDetail tabs (Bände, Edition & Abgleich, Infos)', () => {
  const VOLUMES_WITH_GAP = [
    ...VOLUMES,
    { id: 53, manga_id: 5, volume_number: '3', type: 'volume', status: 'Vorhanden', owners: [{ user_id: 2 }], read_users: [], read_by: [] }
  ];
  const renderAt = (url, user = editor) => render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/manga/:id" element={<><MangaDetail user={user} /><Where /></>} /></Routes>
    </MemoryRouter>
  );
  function Where() {
    const location = useLocation();
    return <output data-testid="where">{location.pathname + location.search}</output>;
  }

  it('the volumes come first; a tab is kept in the address and arrow keys move between tabs', async () => {
    serve({ manga: mangaWith({ volumes: VOLUMES_WITH_GAP, description: 'Klappentext' }) });
    renderAt('/manga/5');
    const volumesTab = await screen.findByRole('tab', { name: 'Bände (2)' });
    expect(volumesTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(volumesTab.id);
    expect(document.getElementById('volumes-heading')).toBeTruthy();
    // the head shows a short excerpt; the whole description is in "Infos"
    expect(document.getElementById('detail-description-excerpt').textContent).toContain('Klappentext');
    expect(document.getElementById('detail-info')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mehr unter „Infos“' }));
    expect(screen.getByTestId('where').textContent).toBe('/manga/5?tab=infos');
    expect(document.getElementById('detail-info').textContent).toContain('Klappentext');
    expect(document.getElementById('volumes-heading')).toBeNull();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Infos' }), { key: 'ArrowLeft' });
    expect(screen.getByTestId('where').textContent).toBe('/manga/5?tab=edition');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Edition & Abgleich' }));
  });

  it('Edition & Abgleich gathers gap detection, the Manga Passion check, the editions and other shelves', async () => {
    serve({ manga: mangaWith({ volumes: VOLUMES_WITH_GAP }) });
    renderAt('/manga/5?tab=edition');
    const gaps = await screen.findByRole('heading', { name: 'Lücken-Erkennung' });
    const card = gaps.closest('#edition-card-gaps');
    expect(within(card).getByText(/Nicht im Regal: 1 Band\./)).toBeTruthy();
    const toggle = within(card).getByRole('switch', { name: 'Lücken zeigen' });
    const before = toggle.getAttribute('aria-checked');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).not.toBe(before);
    expect(within(card).getByRole('button', { name: 'Lücken füllen' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Manga-Passion-Abgleich' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ausgabe wechseln' })).toBeTruthy();
    expect(document.getElementById('btn-add-edition-tab')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Bände aus anderem Regal' })).toBeTruthy();
  });

  it('readers get no fill button; an unknown tab shows the volumes', async () => {
    serve({ manga: mangaWith({ volumes: VOLUMES_WITH_GAP }) });
    const view = renderAt('/manga/5?tab=edition', visitor);
    await screen.findByRole('heading', { name: 'Lücken-Erkennung' });
    expect(screen.queryByRole('button', { name: 'Lücken füllen' })).toBeNull();
    view.unmount();
    clearDataCache();
    serve({ manga: mangaWith() });
    renderAt('/manga/5?tab=quatsch');
    expect((await screen.findByRole('tab', { name: 'Bände (1)' })).getAttribute('aria-selected')).toBe('true');
  });
});

describe('ReaderBar', () => {
  it('shows the date only with canToggle and setReadDate; an empty value stays possible', () => {
    const setReadDate = vi.fn();
    const props = { readers: READERS, selectedReaderId: 2, setSelectedReaderId: vi.fn(), user: editor, ownedCount: 1, currentReaderReadCount: 0, currentReaderUnreadCount: 1 };
    const { rerender } = render(<ReaderBar {...props} />);
    expect(screen.queryByLabelText('Gelesen am')).toBeNull();
    rerender(<ReaderBar {...props} canToggle readDate="2026-01-02" setReadDate={setReadDate} />);
    fireEvent.change(screen.getByLabelText('Gelesen am'), { target: { value: '' } });
    expect(setReadDate).toHaveBeenCalledWith('');
  });
});

describe('MangaDetail: a volume scanned on the dashboard', () => {
  function StateProbe() {
    const location = useLocation();
    return <output data-testid="state">{JSON.stringify(location.state ?? null)}</output>;
  }
  const openWith = (user, state) => render(
    <MemoryRouter initialEntries={[{ pathname: '/manga/5', state }]}>
      <Routes><Route path="/manga/:id" element={<><MangaDetail user={user} /><StateProbe /></>} /></Routes>
    </MemoryRouter>
  );

  it('opens the scanned volume once for an editor and drops the key from the history entry', async () => {
    serve();
    openWith(editor, { scanVolume: 51, from: '/?view=shopping' });
    expect(await screen.findByRole('dialog', { name: 'Band bearbeiten' })).toBeTruthy();
    await waitFor(() => expect(JSON.parse(screen.getByTestId('state').textContent)).toEqual({ from: '/?view=shopping' }));
  });

  it('a reader gets no editor; an unknown volume opens nothing', async () => {
    serve();
    const { unmount } = openWith(visitor, { scanVolume: 51 });
    await screen.findByRole('heading', { name: 'Server Titel' });
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('null'));
    expect(screen.queryByRole('dialog', { name: 'Band bearbeiten' })).toBeNull();
    unmount();
    openWith(editor, { scanVolume: 999 });
    await screen.findByRole('heading', { name: 'Server Titel' });
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('null'));
    expect(screen.queryByRole('dialog', { name: 'Band bearbeiten' })).toBeNull();
  });
});

describe('MangaDetail: covers still on their way', () => {
  afterEach(() => resetCoverFills());

  it('shows a quiet hint while the server fetches volume covers, none without a fill or when every volume has one', async () => {
    noteCoverFill(5, { covers_pending: 3 });
    serve();
    const { unmount } = renderPage();
    expect(await screen.findByText('Bandcover werden geladen…')).toBeTruthy();
    expect(screen.getByText('Bandcover werden geladen…').closest('[role="status"]')).toBeTruthy();
    unmount();

    serve({ manga: mangaWith({ volumes: [{ ...VOLUMES[0], cover_image: '/uploads/a.jpg' }] }) });
    const second = renderPage();
    await screen.findByRole('heading', { name: 'Server Titel' });
    expect(screen.queryByText('Bandcover werden geladen…')).toBeNull();
    second.unmount();

    resetCoverFills();
    serve();
    renderPage();
    await screen.findByRole('heading', { name: 'Server Titel' });
    expect(screen.queryByText('Bandcover werden geladen…')).toBeNull();
  });
});
