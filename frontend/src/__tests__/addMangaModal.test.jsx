// Covers the add-manga modal: lookup, source labels and creation.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import AddMangaModal, { lookupSourceLabels } from '../components/modals/AddMangaModal';
import ConfirmHost from '../components/modals/askConfirm';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** routes: { 'POST /api/mangas': (url, init) => Response | Promise<Response> } */
function mockFetch(routes) {
  const fn = vi.fn(async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${String(url).split('?')[0]}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected request ${key}`);
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const callsTo = (fn, key) => fn.mock.calls.filter(([url, init = {}]) => `${init.method || 'GET'} ${String(url).split('?')[0]}` === key);
const bodyOf = (call) => JSON.parse(call[1].body);

const scanPrefill = (overrides = {}) => ({
  form: { title: 'Frieren', author: 'Kanehito Yamada', publisher: 'EMA', cover_image: '', ...overrides.form },
  volume: { enabled: true, volume_number: '3', status: 'Vorhanden', isbn: '9783770443096', price: '7.50', pages: '', release_year: '', publisher: 'EMA', ...overrides.volume }
});

const renderModal = (props = {}) => {
  const handlers = { onClose: vi.fn(), onSuccess: vi.fn(), onSeriesCreated: vi.fn() };
  const utils = render(<AddMangaModal isOpen {...handlers} {...props} />);
  return { ...handlers, ...utils };
};

const titleInput = () => screen.getByPlaceholderText(/One Piece/);
const coverInput = () => screen.getByPlaceholderText(/^https:\/\/example\.com\//);
const submitButton = () => document.querySelector('button[type="submit"]');

describe('AddMangaModal: lookup status and publisher', () => {
  it('keeps an AniList "Abgebrochen" status visible in the select and sends it', async () => {
    const fetchFn = mockFetch({
      'GET /api/lookup/manga': () => json(200, [{ id: 'al_1', source: 'anilist', title: 'Shaman King Flowers', status: 'Abgebrochen', cover_image: '' }]),
      'POST /api/mangas': () => json(200, { success: true, id: 7 })
    });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Shaman King' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(titleInput().value).toBe('Shaman King Flowers'));
    expect(screen.getByLabelText('Status').value).toBe('Abgebrochen');
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).status).toBe('Abgebrochen');
  });

  it('ignores "Unbekannt" status and publisher from Manga Passion', async () => {
    const fetchFn = mockFetch({
      'GET /api/lookup/manga': () => json(200, [{ id: 'mp_1', source: 'manga_passion', title: 'Blame!', status: 'Unbekannt', publisher: 'Unbekannt', manga_passion_id: 12 }]),
      'POST /api/mangas': () => json(200, { success: true, id: 8 })
    });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Blame' } });
    fireEvent.change(screen.getByPlaceholderText(/Carlsen/), { target: { value: 'Carlsen Manga' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Pausiert' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(titleInput().value).toBe('Blame!'));
    expect(screen.getByLabelText('Status').value).toBe('Pausiert');
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const body = bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]);
    expect(body.status).toBe('Pausiert');
    expect(body.publisher).toBe('Carlsen Manga');
    expect(body.manga_passion_id).toBe(12);
  });

  it('sends the tags of the picked hit and none for a manual series', async () => {
    const fetchFn = mockFetch({
      'GET /api/lookup/manga': () => json(200, [{ id: 'mp_269', source: 'manga_passion', title: 'Chainsaw Man', status: 'Laufend', manga_passion_id: 269, tags: 'Shounen, Action, Horror' }]),
      'POST /api/mangas': () => json(200, { success: true, id: 9 })
    });
    const picked = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Chainsaw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(titleInput().value).toBe('Chainsaw Man'));
    fireEvent.click(submitButton());
    await waitFor(() => expect(picked.onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).tags).toBe('Shounen, Action, Horror');
    picked.unmount();

    const manualFetch = mockFetch({ 'POST /api/mangas': () => json(200, { success: true, id: 10 }) });
    const manual = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Eigene Reihe' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(manual.onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(manualFetch, 'POST /api/mangas')[0]).tags).toBeNull();
  });

  it('a running hit names its released volumes in the empty total field; a finished one fills the total', async () => {
    const hits = {
      chainsaw: { id: 'mp_269', source: 'manga_passion', title: 'Chainsaw Man', status: 'Laufend', total_volumes: 22, manga_passion_id: 269 },
      monster: { id: 'mp_3', source: 'manga_passion', title: 'Monster', status: 'Abgeschlossen', total_volumes: 9, manga_passion_id: 3 }
    };
    mockFetch({ 'GET /api/lookup/manga': (url) => json(200, [new URL(url, 'http://x').searchParams.get('q') === 'Monster' ? hits.monster : hits.chainsaw]) });
    renderModal();
    const total = screen.getByLabelText('Geplante / Gesamtbände');
    expect(total.placeholder).toBe('z.B. 108');
    fireEvent.change(titleInput(), { target: { value: 'Chainsaw' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(total.placeholder).toBe('bisher 22 erschienen'));
    expect(total.value).toBe('');
    // a picked hit moves on to "Edition & Regal"; back in "Finden" the next search runs
    fireEvent.click(screen.getByRole('button', { name: /Finden/ }));
    fireEvent.change(titleInput(), { target: { value: 'Monster' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(total.value).toBe('9'));
    expect(total.placeholder).toBe('z.B. 108');
  });

  it('names every lookup source in the tooltip of "Suchen"', () => {
    renderModal();
    expect(screen.getByRole('button', { name: 'Suchen' }).title).toBe('Sucht in Manga Passion (deutsche Ausgaben), AniList und MyAnimeList');
  });
});

describe('AddMangaModal: series created, scanned volume failed', () => {
  it('a rejected volume request keeps the series; the retry only creates the volume', async () => {
    let volumeAttempts = 0;
    const fetchFn = mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 43 }),
      'POST /api/volumes': () => {
        volumeAttempts += 1;
        if (volumeAttempts === 1) throw new TypeError('Failed to fetch');
        return json(200, { id: 900 });
      }
    });
    const { onSuccess, onSeriesCreated, onClose } = renderModal({ prefill: scanPrefill() });
    fireEvent.click(submitButton());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/Die Reihe wurde angelegt, der Band aber nicht: Netzwerkfehler/);
    expect(screen.getByRole('alert').textContent).not.toMatch(/Failed to fetch/);
    expect(submitButton().textContent).toContain('Band anlegen');
    expect(onSeriesCreated).toHaveBeenCalledTimes(1);
    expect(onSeriesCreated.mock.calls[0][0].id).toBe(43);
    expect(titleInput().matches(':disabled')).toBe(true);
    // the step "Bände" shows the scanned volume; the series fields of "Finden" stay locked
    expect(screen.getByRole('button', { name: 'Suchen', hidden: true }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: /Bände/ }).getAttribute('aria-current')).toBe('step');

    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(callsTo(fetchFn, 'POST /api/mangas')).toHaveLength(1);
    const volumeCalls = callsTo(fetchFn, 'POST /api/volumes');
    expect(volumeCalls).toHaveLength(2);
    expect(bodyOf(volumeCalls[1]).manga_id).toBe(43);
    expect(onSuccess.mock.calls[0][0].id).toBe(43);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSeriesCreated).toHaveBeenCalledTimes(1);
  });

  it('a 409 with existing_id on the retry counts as created', async () => {
    let volumeAttempts = 0;
    mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 43 }),
      'POST /api/volumes': () => {
        volumeAttempts += 1;
        if (volumeAttempts === 1) throw new TypeError('Load failed');
        return json(409, { error: 'Band 3 existiert bereits', existing_id: 900 });
      }
    });
    const { onSuccess, onClose } = renderModal({ prefill: scanPrefill() });
    fireEvent.click(submitButton());
    await screen.findByRole('alert');
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 43 })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('after a volume 4xx, unticking the volume turns the button into "Fertig" without another request', async () => {
    const fetchFn = mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 5 }),
      'POST /api/volumes': () => json(400, { error: 'Ungültige Bandnummer' })
    });
    const { onSuccess, onSeriesCreated } = renderModal({ prefill: scanPrefill() });
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Ungültige Bandnummer/);
    expect(onSeriesCreated).toHaveBeenCalledTimes(1);
    expect(document.getElementById('btn-close-add-modal').textContent).toBe('Schließen');
    fireEvent.click(screen.getByLabelText(/Gescannten Band gleich anlegen/));
    expect(submitButton().textContent).toContain('Fertig');
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    // + GET /api/shelves
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('a non-JSON success answer does not report a created series', async () => {
    mockFetch({
      'POST /api/mangas': () => new Response('<html>proxy</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
    });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Dorohedoro' } });
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/eventuell trotzdem angelegt/);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(submitButton().textContent).toContain('Manga anlegen');
  });
});

describe('AddMangaModal: closing', () => {
  it('a drag that starts in a field and ends on the backdrop does not close', () => {
    const { onClose } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Berserk' } });
    fireEvent.pointerDown(titleInput());
    fireEvent.mouseDown(titleInput());
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput().value).toBe('Berserk');
  });

  it('a plain backdrop click closes once', () => {
    const { onClose } = renderModal();
    const overlay = screen.getByRole('dialog');
    fireEvent.pointerDown(overlay);
    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('backdrop, X and Escape do nothing while submitting', async () => {
    const pending = deferred();
    mockFetch({ 'POST /api/mangas': () => pending.promise });
    const { onClose } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Vagabond' } });
    fireEvent.click(submitButton());
    const overlay = screen.getByRole('dialog');
    await waitFor(() => expect(overlay.getAttribute('data-busy')).toBe('true'));
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    fireEvent.keyDown(overlay, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { pending.resolve(json(200, { success: true, id: 1 })); });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('badges each lookup hit with its own source; a hit found on both sources shows both', async () => {
    mockFetch({
      'GET /api/lookup/manga': () => json(200, [
        { id: 'mp_7', source: 'manga_passion', source_label: 'Manga Passion', title: 'Berserk (MP)', status: 'Laufend' },
        { id: 'mal_2', source: 'mal', source_label: 'MyAnimeList', title: 'Berserk (MAL)', status: 'Laufend' },
        { id: 'al_30002', source: 'anilist', title: 'Berserk', status: 'Laufend', also_on: ['mal'] },
        { id: 'al_9', source: 'anilist', source_label: 'AniList', title: 'Berserk: Prototype', status: 'Abgeschlossen' },
        { id: 'mp_8', source: 'manga_passion', source_label: 'Manga Passion', title: 'Berserk Deluxe', status: 'Laufend', also_on: ['anilist', 'mal', 'anilist'] }
      ])
    });
    renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Berserk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    const badges = async (title) => {
      const hit = (await screen.findByText(title)).closest('button');
      return [...hit.querySelectorAll('span')]
        .filter((el) => el.querySelector(':scope > svg[aria-hidden="true"].w-3.h-3'))
        .map((el) => el.textContent.trim());
    };
    expect(await badges('Berserk (MP)')).toEqual(['Manga Passion']);
    expect(await badges('Berserk (MAL)')).toEqual(['MyAnimeList']);
    expect(await badges('Berserk')).toEqual(['AniList', 'MyAnimeList']);
    expect(await badges('Berserk: Prototype')).toEqual(['AniList']);
    expect(await badges('Berserk Deluxe')).toEqual(['Manga Passion', 'AniList', 'MyAnimeList']);
    const mp = (await screen.findByText('Berserk (MP)')).closest('button');
    expect(mp.querySelector('svg.lucide-library')).toBeTruthy();
    expect(mp.querySelector('svg.lucide-globe')).toBeNull();
    const mal = (await screen.findByText('Berserk (MAL)')).closest('button');
    expect(mal.querySelector('svg.lucide-globe')).toBeTruthy();
  });

  it('lookupSourceLabels falls back to AniList only for AniList hits', () => {
    expect(lookupSourceLabels({ source: 'anilist' })).toEqual(['AniList']);
    expect(lookupSourceLabels({ source: 'mal' })).toEqual(['MyAnimeList']);
    expect(lookupSourceLabels({ source: 'other' })).toEqual([]);
    expect(lookupSourceLabels({ source: 'anilist', source_label: 'AniList', also_on: ['mal', 'mal', 'x'] })).toEqual(['AniList', 'MyAnimeList']);
  });

  it('Escape closes the result list first, then the dialog', async () => {
    mockFetch({
      'GET /api/lookup/manga': () => json(200, [
        { id: 'mp_1', source: 'manga_passion', title: 'Monster', status: 'Abgeschlossen' },
        { id: 'al_2', source: 'anilist', title: 'Monster (AniList)', status: 'Abgeschlossen' }
      ])
    });
    render(<ConfirmHost />);
    const { onClose } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Monster' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await screen.findByText('Monster (AniList)');
    const escape = fireEvent.keyDown(titleInput(), { key: 'Escape' });
    expect(escape).toBe(false);
    expect(screen.queryByText('Monster (AniList)')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // the typed title would be lost: the dialog asks first
    fireEvent.keyDown(titleInput(), { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('closing with typed input asks first: "Abbrechen" keeps the input, "Verwerfen" closes; untouched it closes at once', async () => {
    render(<ConfirmHost />);
    const { onClose, unmount } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Berserk' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Schließen' })[0]);
    expect(await screen.findByText('Ungespeicherte Änderungen verwerfen?')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-confirm] [data-confirm-action="cancel"]'));
    await waitFor(() => expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput().value).toBe('Berserk');

    fireEvent.click(document.getElementById('btn-close-add-modal'));
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    unmount();

    const fresh = renderModal();
    fireEvent.click(document.getElementById('btn-close-add-modal'));
    await waitFor(() => expect(fresh.onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull();
  });

  it('Back with typed input asks; "Abbrechen" keeps the dialog and its history entry, so Back asks again', async () => {
    // closing the dialogs of earlier tests went Back on its own: useDialogA11y ignores the next Back for up to 1 s
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    render(<ConfirmHost />);
    const { onClose } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Berserk' } });
    act(() => { window.history.back(); });
    expect(await screen.findByText('Ungespeicherte Änderungen verwerfen?')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-confirm] [data-confirm-action="cancel"]'));
    await waitFor(() => expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull());
    await new Promise((r) => setTimeout(r, 300));
    expect(onClose).not.toHaveBeenCalled();
    expect(titleInput().value).toBe('Berserk');
    act(() => { window.history.back(); });
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('an online search hit opens at "Edition & Regal", like a picked hit', async () => {
    const hit = { source: 'manga_passion', title: 'Baki The Grappler', publisher: 'Manga Cult', status: 'Laufend' };
    renderModal({ prefill: { form: { title: 'Baki The Grappler', publisher: 'Manga Cult' }, volume: null, hit } });
    await waitFor(() => expect(document.querySelector('[data-step="2"]').hidden).toBe(false));
    expect(document.querySelector('[data-step="1"]').hidden).toBe(true);
    expect(screen.queryByText('Ohne Vorlage weiter')).toBeNull();
    expect(titleInput().value).toBe('Baki The Grappler');
  });

  it('a prefill alone (scan) is not input: closing does not ask', async () => {
    render(<ConfirmHost />);
    const { onClose } = renderModal({ prefill: scanPrefill() });
    fireEvent.click(document.getElementById('btn-close-add-modal'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Ungespeicherte Änderungen verwerfen?')).toBeNull();
  });
});

describe('AddMangaModal: covers', () => {
  it('a submit while the scanned cover is still caching stores the local copy', async () => {
    const upload = deferred();
    const remote = 'https://covers.openlibrary.org/b/isbn/9783770443096-L.jpg?default=false';
    const fetchFn = mockFetch({
      'POST /api/upload-remote': () => upload.promise,
      'POST /api/mangas': () => json(200, { success: true, id: 11 }),
      'POST /api/volumes': () => json(200, { id: 1 })
    });
    const { onSuccess } = renderModal({ prefill: scanPrefill({ form: { cover_image: remote } }) });
    fireEvent.click(submitButton());
    await waitFor(() => expect(submitButton().textContent).toContain('Cover wird geladen'));
    expect(callsTo(fetchFn, 'POST /api/mangas')).toHaveLength(0);
    await act(async () => { upload.resolve(json(200, { url: '/uploads/scan.jpg' })); });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).cover_image).toBe('/uploads/scan.jpg');
    expect(callsTo(fetchFn, 'POST /api/upload-remote')).toHaveLength(1);
  });

  it('a scanned cover the catalogue does not have is saved as no cover', async () => {
    const upload = deferred();
    const fetchFn = mockFetch({
      'POST /api/upload-remote': () => upload.promise,
      'POST /api/mangas': () => json(200, { success: true, id: 12 }),
      'POST /api/volumes': () => json(200, { id: 1 })
    });
    const { onSuccess } = renderModal({ prefill: scanPrefill({ form: { cover_image: 'https://covers.openlibrary.org/b/isbn/1-L.jpg?default=false' } }) });
    fireEvent.click(submitButton());
    await act(async () => { upload.resolve(json(502, { error: 'Bild konnte nicht geladen werden' })); });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).cover_image).toBeNull();
  });

  it('a typed remote URL is cached on submit and kept as typed when the server cannot fetch it', async () => {
    let answer = json(200, { url: '/uploads/typed.jpg' });
    const fetchFn = mockFetch({
      'POST /api/upload-remote': () => answer,
      'POST /api/mangas': () => json(200, { success: true, id: 13 })
    });
    const first = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Akira' } });
    fireEvent.change(coverInput(), { target: { value: 'https://example.org/akira.jpg' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(first.onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).cover_image).toBe('/uploads/typed.jpg');
    first.unmount();

    answer = json(400, { error: 'Bild-URL nicht erreichbar oder nicht erlaubt' });
    const second = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Akira' } });
    fireEvent.change(coverInput(), { target: { value: 'https://example.org/akira.jpg' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(second.onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[1]).cover_image).toBe('https://example.org/akira.jpg');
  });
});

describe('AddMangaModal: choosing a lookup result', () => {
  const twoResults = () => json(200, [
    { id: 'mp_a', source: 'manga_passion', title: 'Result A', status: 'Laufend', cover_image: 'https://img.example/a.jpg' },
    { id: 'al_b', source: 'anilist', title: 'Result B', status: 'Laufend', cover_image: 'https://img.example/b.jpg' }
  ]);

  it('locks the list and submit while the chosen cover downloads', async () => {
    const coverA = deferred();
    mockFetch({
      'GET /api/lookup/manga': twoResults,
      'POST /api/upload-remote': () => coverA.promise
    });
    renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Result' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    const buttonA = (await screen.findByText('Result A')).closest('button');
    const buttonB = screen.getByText('Result B').closest('button');
    fireEvent.click(buttonA);
    await waitFor(() => expect(buttonB.disabled).toBe(true));
    expect(buttonA.disabled).toBe(true);
    expect(submitButton().disabled).toBe(true);
    expect(screen.getByText('Wird übernommen…')).toBeTruthy();
    fireEvent.click(buttonB);
    await act(async () => { coverA.resolve(json(200, { url: '/uploads/a.jpg' })); });
    await waitFor(() => expect(titleInput().value).toBe('Result A'));
    expect(coverInput().value).toBe('/uploads/a.jpg');
    expect(submitButton().disabled).toBe(false);
  });

  it('a pick that finishes after the dialog closed does not fill the next form', async () => {
    const coverA = deferred();
    mockFetch({
      'GET /api/lookup/manga': twoResults,
      'POST /api/upload-remote': () => coverA.promise
    });
    const props = { onClose: vi.fn(), onSuccess: vi.fn() };
    const { rerender } = render(<AddMangaModal isOpen {...props} />);
    fireEvent.change(titleInput(), { target: { value: 'Result' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    fireEvent.click((await screen.findByText('Result A')).closest('button'));
    fireEvent.click(document.getElementById('btn-close-add-modal'));
    rerender(<AddMangaModal isOpen={false} {...props} />);
    rerender(<AddMangaModal isOpen {...props} />);
    await act(async () => { coverA.resolve(json(200, { url: '/uploads/a.jpg' })); });
    expect(titleInput().value).toBe('');
    expect(coverInput().value).toBe('');
  });
});

describe('AddMangaModal: wishlist', () => {
  it('sends wish_priority (default mittel) only when "Auf die Wunschliste" is ticked', async () => {
    const fetchFn = mockFetch({ 'POST /api/mangas': () => json(200, { success: true, id: 9 }) });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Wunschreihe' } });
    const box = screen.getByLabelText('Auf die Wunschliste');
    expect(box.checked).toBe(false);
    expect(screen.queryByLabelText('Priorität')).toBeNull();
    fireEvent.click(box);
    const select = screen.getByLabelText('Priorität');
    expect(select.value).toBe('2');
    expect([...select.options].map(o => o.textContent)).toEqual(['Keine', 'Niedrig', 'Mittel', 'Hoch']);
    fireEvent.change(select, { target: { value: '3' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).wish_priority).toBe(3);
  });

  it('a series without the box ticked and a scan prefill send no wish', async () => {
    const fetchFn = mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 10 }),
      'POST /api/volumes': () => json(200, { success: true, id: 1 })
    });
    const { onSuccess } = renderModal({ prefill: scanPrefill() });
    expect(screen.getByLabelText('Auf die Wunschliste').checked).toBe(false);
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(bodyOf(callsTo(fetchFn, 'POST /api/mangas')[0]).wish_priority).toBeNull();
  });
});

describe('AddMangaModal: cover upload cancel', () => {
  it('"Upload abbrechen" stops the cover upload; no series is created and the form stays usable', async () => {
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = vi.fn(() => 'blob:cover');
    URL.revokeObjectURL = vi.fn();
    try {
      const fetchFn = mockFetch({
        'POST /api/upload': (url, init) => new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })
      });
      const { onSuccess } = renderModal();
      fireEvent.change(titleInput(), { target: { value: 'Frieren' } });
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'c.png', { type: 'image/png' })] } });
      fireEvent.click(submitButton());
      fireEvent.click(await screen.findByRole('button', { name: 'Upload abbrechen' }));
      expect(await screen.findByText('Upload abgebrochen')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Upload abbrechen' })).toBeNull();
      expect(submitButton().disabled).toBe(false);
      expect(callsTo(fetchFn, 'POST /api/mangas')).toHaveLength(0);
      expect(onSuccess).not.toHaveBeenCalled();
    } finally {
      Object.assign(URL, { createObjectURL, revokeObjectURL });
    }
  });
});

describe('AddMangaModal: phones', () => {
  it('uses the shared scrolling overlay, a compact header on short screens and a number pad for the volume count', () => {
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Neuen Manga anlegen' });
    expect(dialog.className).toMatch(/(^|\s)dialog-overlay(\s|$)/);
    expect(dialog.className).not.toMatch(/items-center|p-2|overflow-y-auto/);
    const box = dialog.firstElementChild;
    expect(box.className).toMatch(/(^|\s)dialog-box(\s|$)/);
    expect(box.className).toContain('short:p-4');
    expect(box.className).not.toMatch(/\bmy-/);
    expect(screen.getByText('Erfasse eine neue Reihe in deiner Sammlung').className).toContain('short:hidden');
    expect(screen.getByLabelText('Geplante / Gesamtbände').getAttribute('inputmode')).toBe('numeric');
    expect(document.getElementById('btn-close-add-modal-x').className).toContain('hit-44');
  });
});

describe('AddMangaModal: same title already in the collection', () => {
  const collection = [
    { id: 4, title: 'Berserk', alt_title: 'ベルセルク', language: 'de', format: 'print' },
    { id: 5, title: 'Solo Leveling', language: 'de', format: 'webtoon' },
    { id: 6, title: 'Frieren', language: 'en', format: 'print' }
  ];

  it('sameTitleSeries matches title or alternative title after folding, only in the same language and format', async () => {
    const { sameTitleSeries } = await import('../components/modals/AddMangaModal');
    const ids = (form) => sameTitleSeries(collection, { language: 'de', format: 'print', ...form }).map((m) => m.id);
    expect(ids({ title: '  berserk ' })).toEqual([4]);
    expect(ids({ title: 'ベルセルク' })).toEqual([4]);
    expect(ids({ title: 'Berserk Deluxe' })).toEqual([]);
    expect(ids({ title: 'Solo Leveling' })).toEqual([]);
    expect(ids({ title: 'Solo Leveling', format: 'webtoon' })).toEqual([5]);
    expect(ids({ title: 'Frieren' })).toEqual([]);
    expect(ids({ title: 'Frieren', language: 'en' })).toEqual([6]);
    expect(ids({ title: '' })).toEqual([]);
    expect(sameTitleSeries(null, { title: 'Berserk' })).toEqual([]);
  });

  it('shows a hint that leads to the series; creating stays possible; leaving asks about the typed input', async () => {
    mockFetch({});
    render(<ConfirmHost />);
    const onOpenExisting = vi.fn();
    const { onClose } = renderModal({ mangas: collection, onOpenExisting });
    expect(screen.queryByText(/steht schon in deiner Sammlung/)).toBeNull();
    fireEvent.change(titleInput(), { target: { value: 'Berserk' } });
    expect(screen.getByRole('status').textContent).toContain('„Berserk“ steht schon in deiner Sammlung.');
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Zur Reihe' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await waitFor(() => expect(onOpenExisting).toHaveBeenCalledWith(collection[0]));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('AddMangaModal: three steps', () => {
  const stepButton = (name) => screen.getByRole('button', { name: new RegExp(name) });

  it('starts in "Finden", asks for a title before moving on and keeps every field across the steps', () => {
    renderModal();
    expect(stepButton('Finden').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Ohne Vorlage weiter' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Bitte gib einen Titel ein/);
    expect(stepButton('Finden').getAttribute('aria-current')).toBe('step');

    fireEvent.change(titleInput(), { target: { value: 'Blame!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ohne Vorlage weiter' }));
    expect(stepButton('Edition & Regal').getAttribute('aria-current')).toBe('step');
    fireEvent.change(screen.getByRole('textbox', { name: 'Autor / Mangaka' }), { target: { value: 'Tsutomu Nihei' } });
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }));
    expect(stepButton('Bände').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByRole('textbox', { name: 'Autor / Mangaka' }).value).toBe('Tsutomu Nihei');
    // "Manga anlegen" is there in every step: a quick add needs no detour
    expect(submitButton().textContent).toContain('Manga anlegen');
  });

  it('"Suchen" without a title asks for one and puts the cursor there; typing takes the message away', () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Titel/);
    expect(document.activeElement).toBe(titleInput());
    fireEvent.change(titleInput(), { target: { value: 'M' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('no hit says what to do next; the message does not follow into step 2', async () => {
    mockFetch({ 'GET /api/lookup/manga': () => json(200, []) });
    renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Mosnter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    const message = 'Keine Treffer gefunden. Prüfe die Schreibweise oder mach ohne Vorlage weiter.';
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ohne Vorlage weiter' }));
    expect(screen.getByText(message).closest('[hidden]')).toBeTruthy();
  });

  it('a picked hit moves on to "Edition & Regal"', async () => {
    mockFetch({ 'GET /api/lookup/manga': () => json(200, [{ id: 'mp_9', source: 'manga_passion', title: 'Monster', status: 'Abgeschlossen', total_volumes: 9, manga_passion_id: 9 }]) });
    renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Monster' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(stepButton('Edition & Regal').getAttribute('aria-current')).toBe('step'));
    fireEvent.click(stepButton('Finden'));
    expect(screen.getByRole('button', { name: 'Weiter' })).toBeTruthy();
  });

  it('picked volumes are created as owned, the rest up to the count as "Fehlt"; Shift-click picks a range', async () => {
    const fetchFn = mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 51 }),
      'POST /api/volumes/batch': () => json(200, { success: true, created: 1, skipped: [] })
    });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Blame!' } });
    fireEvent.change(screen.getByLabelText('Geplante / Gesamtbände'), { target: { value: '5' } });
    fireEvent.click(stepButton('Bände'));
    expect(screen.getByText('Noch kein Band angetippt: Die Reihe wird ohne Bände angelegt.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Band 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Band 4' }), { shiftKey: true });
    expect(['Band 1', 'Band 2', 'Band 3', 'Band 4', 'Band 5'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-pressed')))
      .toEqual(['false', 'true', 'true', 'true', 'false']);
    expect(screen.getByText('3 Bände im Besitz · 2 Bände als „Fehlt“')).toBeTruthy();
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(callsTo(fetchFn, 'POST /api/volumes/batch').map((call) => {
      const { manga_id: id, from, to, status } = bodyOf(call);
      return [id, from, to, status];
    })).toEqual([[51, 1, 1, 'Fehlt'], [51, 2, 4, 'Vorhanden'], [51, 5, 5, 'Fehlt']]);
  });

  it('without a pick no volumes are created; a failed batch keeps the series and retries only the volumes', async () => {
    let batches = 0;
    const fetchFn = mockFetch({
      'POST /api/mangas': () => json(200, { success: true, id: 52 }),
      'POST /api/volumes/batch': () => {
        batches += 1;
        return batches === 1 ? json(500, { error: 'kaputt' }) : json(200, { success: true, created: 3, skipped: [] });
      }
    });
    const { onSuccess, onSeriesCreated } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Blame!' } });
    fireEvent.click(stepButton('Bände'));
    fireEvent.change(screen.getByLabelText('Erschienene Bände'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Alle' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Übrige Bände als „Fehlt“ anlegen' }));
    fireEvent.click(submitButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/die Bände aber nicht: kaputt/);
    expect(onSeriesCreated).toHaveBeenCalledTimes(1);
    expect(submitButton().textContent).toContain('Bände anlegen');
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(callsTo(fetchFn, 'POST /api/mangas')).toHaveLength(1);
    expect(callsTo(fetchFn, 'POST /api/volumes/batch').map((call) => bodyOf(call).status)).toEqual(['Vorhanden', 'Vorhanden']);

  });

  it('shows "Für wen?" in step "Bände" from shelf people and sends owner_user_id only for owned runs', async () => {
    const fetchFn = mockFetch({
      'GET /api/shelves': () => json(200, {
        shelves: [{
          id: 1, name: 'Sammlung', role: 'owner', is_default: true,
          people: [{ user_id: 1, username: 'admin', role: 'admin' }, { user_id: 2, username: 'anna', role: 'editor' }]
        }]
      }),
      'POST /api/mangas': () => json(200, { success: true, id: 55 }),
      'POST /api/volumes/batch': () => json(200, { success: true, created: 1, skipped: [] })
    });
    const { onSuccess } = renderModal({ user: { id: 1, role: 'admin', username: 'admin' } });
    fireEvent.change(titleInput(), { target: { value: 'Dandadan' } });
    fireEvent.click(stepButton('Bände'));
    fireEvent.change(screen.getByLabelText('Erschienene Bände'), { target: { value: '3' } });
    const select = await screen.findByLabelText('Für wen?');
    fireEvent.change(select, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Band 1' }));
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(callsTo(fetchFn, 'POST /api/volumes/batch').map(bodyOf)).toEqual([
      expect.objectContaining({ from: 1, to: 1, status: 'Vorhanden', owner_user_id: 2 }),
      { manga_id: 55, from: 2, to: 3, status: 'Fehlt', publisher: null }
    ]);
  });

  it('shows "Für wen?" for a prefilled scanned volume when no batch count is entered', async () => {
    const fetchFn = mockFetch({
      'GET /api/shelves': () => json(200, { shelves: [] }),
      'POST /api/mangas': () => json(200, { success: true, id: 56 }),
      'POST /api/volumes': () => json(200, { success: true, id: 101 })
    });
    const { onSuccess } = renderModal({
      prefill: scanPrefill(),
      user: { id: 1, role: 'admin', username: 'admin' },
      people: [{ user_id: 1, username: 'admin', role: 'admin' }, { user_id: 2, username: 'anna', role: 'editor' }]
    });
    fireEvent.click(stepButton('Bände'));
    const select = screen.getByLabelText('Für wen?');
    fireEvent.change(select, { target: { value: 'nobody' } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(bodyOf(callsTo(fetchFn, 'POST /api/volumes')[0])).toEqual(expect.objectContaining({
      manga_id: 56, volume_number: '3', status: 'Vorhanden', owner_user_id: null
    }));
  });
});

describe('AddMangaModal: Enter in the title field', () => {
  it('starts the lookup like "Suchen" and never creates a bare series', async () => {
    const fetchFn = mockFetch({
      'GET /api/lookup/manga': () => json(200, [{ id: 'mp_1', source: 'manga_passion', title: 'Blue Period', cover_image: '' }]),
      'POST /api/mangas': () => json(200, { success: true, id: 7 })
    });
    const { onSuccess } = renderModal();
    fireEvent.change(titleInput(), { target: { value: 'Blue Period' } });
    fireEvent.keyDown(titleInput(), { key: 'Enter' });
    await waitFor(() => expect(callsTo(fetchFn, 'GET /api/lookup/manga')).toHaveLength(1));
    expect(callsTo(fetchFn, 'POST /api/mangas')).toHaveLength(0);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
