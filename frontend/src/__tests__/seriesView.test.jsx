// The series page, compact or classic per account: the two compact heads (phone, wider screens), their parts and the menu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MangaDetail from '../MangaDetail';
import useSeriesView, { SERIES_VIEW_PARTS, parseSeriesView, seriesViewKey } from '../hooks/useSeriesView';
import { resetViewPreferences } from '../utils/viewReset';
import { fakeResponse } from './fakeResponse';

const EDITOR = { id: 1, username: 'max', role: 'admin' };
const vol = (n, status = 'Vorhanden', read = false) => ({
  id: n, manga_id: 5, volume_number: String(n), type: 'volume', status, price: 8, is_read: read, read_by: read ? [{ user_id: 1, username: 'max' }] : [], copies: []
});
const SERIES = {
  id: 5, title: 'Billy Bat', alt_title: 'ビリーバット', author: 'Naoki Urasawa', publisher: 'Carlsen Manga', status: 'Abgeschlossen', language: 'en',
  collecting: 'aktiv', total_volumes: 5, description: 'Ein Zeichner und eine Fledermaus.', owned_volumes: 3, wishes: [], my_wish: null,
  volumes: [vol(1, 'Vorhanden', true), vol(2), vol(3), vol(4, 'Fehlt')],
  reader_stats: [{ user_id: 1, username: 'max', read_count: 1, unread_count: 2, total_owned: 3 }]
};

const phone = (matches = true) => vi.stubGlobal('matchMedia', (query) => ({
  matches: matches && String(query).includes('639.98'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
}));

let calls;
function open({ user = EDITOR, series = SERIES } = {}) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    calls.push([init.method || 'GET', path]);
    if (path === '/api/mangas/5' && (init.method || 'GET') === 'GET') return fakeResponse(200, series);
    if (path === '/api/shelves') return fakeResponse(200, []);
    return fakeResponse(200, {});
  }));
  return render(<MemoryRouter initialEntries={['/manga/5']}><MangaDetailAtRoute user={user} /></MemoryRouter>);
}
const MangaDetailAtRoute = ({ user }) => <Routes><Route path="/manga/:id" element={<MangaDetail user={user} onUnauthorized={() => {}} />} /></Routes>;

const head = () => document.getElementById('series-compact-head');
const loaded = () => screen.findByRole('heading', { level: 1, name: 'Billy Bat' });
const openMenu = async () => {
  await loaded();
  fireEvent.click(await screen.findByRole('button', { name: 'Menü der Reihe' }));
  return screen.getByRole('dialog', { name: 'Billy Bat' });
};
const openView = async () => {
  fireEvent.click(within(await openMenu()).getByRole('button', { name: 'Ansicht anpassen' }));
  // the dialog before closes with history.back(); when that is late, useDialogA11y goes on by itself after 1 s
  return screen.findByRole('dialog', { name: 'Ansicht anpassen' }, { timeout: 3000 });
};

const choose = (view, userId = EDITOR.id) => localStorage.setItem(seriesViewKey(userId), JSON.stringify(view));
beforeEach(() => { localStorage.clear(); phone(); choose({ style: 'compact' }); });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('stored choice', () => {
  it('starts classic, the compact parts without the description, and survives a damaged entry', () => {
    const start = parseSeriesView(null);
    expect(start.style).toBe('classic');
    expect(Object.keys(start.parts)).toEqual(SERIES_VIEW_PARTS.map((p) => p.id));
    expect(start.parts).toMatchObject({ value: true, actions: true, description: false });
    for (const raw of ['{', '5', 'null', '{"style":"x","parts":[1]}', '{"parts":{"value":"no"}}']) expect(parseSeriesView(raw)).toEqual(start);
    expect(parseSeriesView('{"style":"compact","parts":{"value":false,"gone":true}}')).toEqual({ style: 'compact', parts: { ...start.parts, value: false } });
  });

  it('belongs to one account, keeps the parts when the style changes, and "Ansicht zurücksetzen" clears it', () => {
    const max = renderHook(() => useSeriesView(1));
    const lukas = renderHook(() => useSeriesView(2));
    act(() => max.result.current.setPart('value', false));
    act(() => max.result.current.setStyle('classic'));
    expect(max.result.current).toMatchObject({ style: 'classic', compact: false, phone: true, parts: { value: false } });
    act(() => max.result.current.setStyle('compact'));
    expect(max.result.current).toMatchObject({ compact: true, parts: { value: false } });
    expect(lukas.result.current).toMatchObject({ style: 'classic', compact: false, parts: { value: true } });
    resetViewPreferences();
    expect(localStorage.getItem(seriesViewKey(1))).toBeNull();
  });

  it('counts on a wide screen as well, where classic is the default too', () => {
    phone(false);
    expect(renderHook(() => useSeriesView(1)).result.current).toMatchObject({ phone: false, compact: true });
    expect(renderHook(() => useSeriesView(2)).result.current).toMatchObject({ phone: false, compact: false });
  });
});

describe('series page', () => {
  it('a phone without a choice shows the classic head and the button to change that', async () => {
    localStorage.clear();
    open();
    await loaded();
    expect(head()).toBeNull();
    expect(document.getElementById('detail-hero-actions')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Ansicht anpassen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ansicht anpassen' });
    expect(within(dialog).getByLabelText('Klassisch').checked).toBe(true);
    expect(within(dialog).queryByRole('button', { name: 'Zurücksetzen' })).toBeNull();
    fireEvent.click(within(dialog).getByLabelText('Kompakt'));
    expect(head()).toBeTruthy();
  });

  it('a phone shows the numbers once and no edit or delete button in the open', async () => {
    open();
    await loaded();
    expect(document.getElementById('series-numbers').textContent).toMatch(/3 von 5 Bänden · 1 gelesen/);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Reihe löschen' })).toBeNull();
    expect(document.getElementById('btn-mark-next-read')).toBeNull();
    expect(document.getElementById('detail-description-excerpt')).toBeNull();
  });

  it('"Band 2 gelesen" marks the next volume for the own account', async () => {
    open();
    await loaded();
    fireEvent.click(within(head()).getByRole('button', { name: 'Band 2 gelesen' }));
    await waitFor(() => expect(calls.some(([method, path]) => method !== 'GET' && path.startsWith('/api/volumes/2/'))).toBe(true));
  });

  it('"N fehlen" counts missing volumes and gaps, filters the list and lets go again', async () => {
    open();
    await loaded();
    const button = within(head()).getByRole('button', { name: '2 fehlen' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-volume-id="1"]')).toBeNull();
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it('a webtoon without print volumes leaves the numbers to its chapter card', async () => {
    open({ series: { ...SERIES, format: 'webtoon', total_volumes: null, volumes: [], owned_volumes: 0, total_value: 0, chapters_total: 50, reader_stats: [] } });
    await loaded();
    expect(head()).toBeTruthy();
    expect(document.getElementById('series-numbers')).toBeNull();
  });

  it('a dropped series offers no "fehlen" button', async () => {
    open({ series: { ...SERIES, collecting: 'abgebrochen' } });
    await loaded();
    expect(document.getElementById('btn-compact-missing')).toBeNull();
  });

  it('the menu holds edit, cover, anime, edition and delete; delete still asks', async () => {
    open();
    const menu = await openMenu();
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Reihe bearbeiten', 'Cover ändern', 'Anime-Adaption suchen', 'Ausgabe anlegen oder verknüpfen', 'Ansicht anpassen', 'Reihe löschen', 'Abbrechen'
    ]);
    fireEvent.click(within(menu).getByRole('button', { name: 'Reihe löschen' }));
    const ask = await screen.findByRole('dialog', { name: 'Reihe löschen' });
    expect(document.getElementById('series-menu')).toBeNull();
    fireEvent.click(within(ask).getByRole('button', { name: 'Abbrechen' }));
    expect(calls.some(([method]) => method === 'DELETE')).toBe(false);
  });

  it('"Cover ändern" opens the file picker inside the tap', async () => {
    open();
    const menu = await openMenu();
    const picker = vi.spyOn(document.getElementById('cover-upload'), 'click').mockImplementation(() => {});
    fireEvent.click(within(menu).getByRole('button', { name: 'Cover ändern' }));
    expect(picker).toHaveBeenCalledTimes(1);
  });

  it('a guest has nothing to choose but the view, so the button opens it directly', async () => {
    choose({ style: 'compact' }, 9);
    open({ user: { id: 9, username: 'gast', role: 'guest' } });
    await loaded();
    expect(head().textContent).toMatch(/Nur Leseansicht \(Gast\)/);
    expect(document.querySelector('[data-testid="collecting-select"]')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Ansicht anpassen' }));
    expect(await screen.findByRole('dialog', { name: 'Ansicht anpassen' })).toBeTruthy();
    expect(document.getElementById('series-menu')).toBeNull();
  });

  it('has one "Zurück" (the bar at the bottom), no hint text, and the menu beside the title', async () => {
    open();
    await loaded();
    expect(screen.getAllByRole('link', { name: /Zurück/ }).map((l) => l.id)).toEqual(['btn-detail-back']);
    expect(document.body.textContent).not.toMatch(/Klicke auf das Häkchen/);
    expect(head().contains(await screen.findByRole('button', { name: 'Menü der Reihe' }))).toBe(true);
  });

  it('the big button names the shown reader when it is somebody else', async () => {
    const lena = { user_id: 2, username: 'lena', read_count: 0, unread_count: 3, total_owned: 3 };
    open({ series: { ...SERIES, reader_stats: [...SERIES.reader_stats, lena] } });
    await loaded();
    fireEvent.click(document.getElementById('btn-reader-chip'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Leser auswählen' })).getByRole('button', { name: /^lena/ }));
    expect(document.getElementById('btn-compact-read').textContent).toBe('lena: Band 1 gelesen');
  });

  it('a series without own volumes offers the wishlist in the open; once wished, taking it off is in the menu', async () => {
    const empty = { ...SERIES, volumes: [], owned_volumes: 0, total_volumes: null, reader_stats: [] };
    const page = open({ series: empty });
    await loaded();
    fireEvent.click(within(head()).getByRole('button', { name: 'Auf meine Wunschliste' }));
    await waitFor(() => expect(calls).toContainEqual(['PUT', '/api/mangas/5/wish']));
    page.unmount();
    open({ series: { ...empty, my_wish: 2, wish_priority: 2, wishes: [{ user_id: 1, username: 'max', priority: 2 }] } });
    const menu = await openMenu();
    expect(document.getElementById('btn-compact-wish')).toBeNull();
    expect(within(menu).getByRole('button', { name: 'Von meiner Wunschliste' })).toBeTruthy();
  });

  it('"N fehlen" shows the gaps also when the volumes were sorted by something else', async () => {
    open({ series: { ...SERIES, volumes: [vol(1), vol(2)] } });
    await loaded();
    const sort = [...document.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === 'number_asc'));
    fireEvent.change(sort, { target: { value: [...sort.options].find((o) => !o.value.startsWith('number')).value } });
    fireEvent.click(within(head()).getByRole('button', { name: '3 fehlen' }));
    expect(sort.value).toBe('number_asc');
    expect(document.body.textContent).toMatch(/Band 3 bis 5 fehlen/);
  });

  it('parts are switched one by one and show at once', async () => {
    open();
    const dialog = await openView();
    fireEvent.click(within(dialog).getByLabelText('Sammlungswert'));
    fireEvent.click(within(dialog).getByLabelText('Beschreibung'));
    expect(document.getElementById('series-numbers').textContent).not.toMatch(/€/);
    expect(document.getElementById('detail-description-excerpt').textContent).toMatch(/Fledermaus/);
    // without the big buttons and numbers the reader row has its own back
    fireEvent.click(within(dialog).getByLabelText('Große Knöpfe „gelesen“ und „fehlen“'));
    fireEvent.click(within(dialog).getByLabelText('Fortschritt'));
    expect(document.getElementById('btn-mark-next-read')).toBeTruthy();
    expect(document.getElementById('series-numbers')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurücksetzen' }));
    expect(document.getElementById('series-numbers').textContent).toMatch(/€/);
    expect(head()).toBeTruthy();
  });

  it('classic brings the old head back and the way to compact stays on the page', async () => {
    open();
    fireEvent.click(within(await openView()).getByLabelText('Klassisch'));
    expect(head()).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Ansicht anpassen' });
    expect(within(dialog).queryByLabelText('Sammlungswert')).toBeNull();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Schließen' })[0]);
    expect(document.getElementById('detail-hero-actions')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Ansicht anpassen' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Ansicht anpassen' })).getByLabelText('Kompakt'));
    expect(head()).toBeTruthy();
  });
});

describe('series page on a wide screen', () => {
  const wide = () => document.getElementById('series-wide-head');
  const row = () => document.getElementById('volume-control-row');
  beforeEach(() => phone(false));

  it('starts classic with everything in the open, and "Ansicht anpassen" switches to compact and back', async () => {
    localStorage.clear();
    open();
    await loaded();
    expect(wide()).toBeNull();
    expect(row()).toBeNull();
    expect(document.getElementById('detail-hero-actions')).toBeTruthy();
    expect(document.body.textContent).toMatch(/Klicke auf das Häkchen/);
    fireEvent.click(await screen.findByRole('button', { name: 'Ansicht anpassen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ansicht anpassen' });
    fireEvent.click(within(dialog).getByLabelText('Kompakt'));
    expect(wide()).toBeTruthy();
    expect(row()).toBeTruthy();
    expect(document.getElementById('detail-hero-actions')).toBeNull();
    fireEvent.click(within(dialog).getByLabelText('Klassisch'));
    expect(wide()).toBeNull();
  });

  it('compact shows the numbers once, keeps "Zurück zur Übersicht" and the names of both headings', async () => {
    open();
    await loaded();
    expect(head()).toBeNull();
    expect(document.getElementById('series-numbers').textContent).toMatch(/3 von 5 Bänden · 1 gelesen/);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Zurück zur Übersicht' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Bände-Checkliste' })).toBeTruthy();
    expect(within(wide()).getByRole('button', { name: 'Band 2 gelesen' })).toBeTruthy();
    expect(within(wide()).getByRole('button', { name: '2 fehlen' })).toBeTruthy();
  });

  it('the menu is a small list under its button; "Bearbeiten" stands beside it, Escape closes it', async () => {
    open();
    const menu = await openMenu();
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Cover ändern', 'Anime-Adaption suchen', 'Ausgabe anlegen oder verknüpfen', 'Ansicht anpassen', 'Reihe löschen'
    ]);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(document.getElementById('series-menu')).toBeNull());
    fireEvent.click(within(wide()).getByRole('button', { name: 'Bearbeiten' }));
    expect(await screen.findByLabelText(/Titel \*|^Titel/)).toBeTruthy();
  });

  it('one row holds reader, view, status and "+ Bände"; publisher, condition, sorting and search wait behind "Filter"', async () => {
    open();
    await loaded();
    expect(within(row()).getByRole('button', { name: /max liest/ })).toBeTruthy();
    expect(within(row()).getByRole('button', { name: 'Regal' })).toBeTruthy();
    expect(within(row()).getByRole('group', { name: 'Status-Filter' })).toBeTruthy();
    expect(screen.queryByPlaceholderText('Suchen...')).toBeNull();
    const filter = within(row()).getByRole('button', { name: /Filter/ });
    expect(filter.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(filter);
    expect(filter.getAttribute('aria-expanded')).toBe('true');
    fireEvent.change(screen.getByPlaceholderText('Suchen...'), { target: { value: '3' } });
    await waitFor(() => expect(document.querySelector('[data-volume-id="1"]')).toBeNull());
    expect(document.querySelector('[data-volume-id="3"]')).toBeTruthy();
    fireEvent.click(within(row()).getByRole('button', { name: 'Mehrere Bände anlegen' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('"Bis Band X als gelesen" is in the panel of the reader', async () => {
    open();
    await loaded();
    expect(screen.queryByRole('button', { name: /Bis Band X als gelesen/ })).toBeNull();
    fireEvent.click(document.getElementById('btn-reader-chip'));
    fireEvent.click(screen.getByRole('button', { name: /Bis Band X als gelesen/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Leser auswählen' })).toBeNull();
  });

  it('a guest sees the compact page without any button that changes something', async () => {
    choose({ style: 'compact' }, 9);
    open({ user: { id: 9, username: 'gast', role: 'guest' } });
    await loaded();
    expect(within(wide()).queryByRole('button', { name: 'Bearbeiten' })).toBeNull();
    expect(document.getElementById('btn-add-volumes')).toBeNull();
    expect(within(row()).queryByRole('button', { name: 'Auswählen' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Ansicht anpassen' }));
    expect(await screen.findByRole('dialog', { name: 'Ansicht anpassen' })).toBeTruthy();
  });
});
