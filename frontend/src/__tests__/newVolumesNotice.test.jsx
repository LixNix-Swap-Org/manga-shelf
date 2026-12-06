// The start page notice about volumes the daily check added or switched to "Fehlt": large after the first run, one line
// on later days, a list in two tabs, and closing it per account.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NewVolumesNotice from '../components/dashboard/NewVolumesNotice';
import { volumeRuns } from '../utils/newVolumesNotice';
import { fakeResponse } from './fakeResponse';

const SERIES = [
  { manga_id: 7, title: 'Kagurabachi', cover_image: null, volumes: [
    { id: 70, volume_number: '10', status: 'Erscheint bald', release_date: '2027-01-11' },
    { id: 71, volume_number: '11', status: 'Erscheint bald', release_date: '2027-03-23' },
    { id: 72, volume_number: '12', status: 'Erscheint bald', release_date: '2027-06-29' }
  ] },
  { manga_id: 8, title: 'Demon Slave', cover_image: null, volumes: [{ id: 80, volume_number: '20', status: 'Fehlt', release_date: '2026-12-04' }] }
];

let body;
let fetchMock;
beforeEach(() => {
  body = { run_id: 1765000000000, at: '2026-12-05T03:10:00.000Z', large: true, series: SERIES };
  fetchMock = vi.fn(async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${url}`;
    if (key === 'GET /api/new-volumes/notice') return fakeResponse(200, body);
    if (key === 'POST /api/new-volumes/notice/seen') return fakeResponse(200, { success: true });
    throw new Error(`unexpected request ${key}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const renderNotice = (props = {}) => render(<MemoryRouter><NewVolumesNotice {...props} /></MemoryRouter>);

describe('NewVolumesNotice', () => {
  it('large: counts per kind, the list in two tabs, and "Ausblenden" closes it on the server', async () => {
    const onShowShopping = vi.fn();
    renderNotice({ onShowShopping });
    expect(await screen.findByRole('heading', { name: '4 neue Bände sind von selbst dazugekommen' })).toBeTruthy();
    const text = document.getElementById('new-volumes-notice').textContent;
    expect(text).toContain('Aus 2 Reihen, von denen du Bände hast.');
    expect(text).toContain('1 ist schon erschienen und steht auf der Einkaufsliste.');
    expect(text).toContain('3 sind angekündigt und stehen im Radar.');
    fireEvent.click(screen.getByRole('button', { name: 'Einkaufsliste' }));
    expect(onShowShopping).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Neue Bände ansehen' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Erschienen (1)');
    expect(dialog.textContent).toContain('Demon Slave');
    fireEvent.click(screen.getByRole('tab', { name: 'Angekündigt (3)' }));
    expect(dialog.textContent).toContain('Kagurabachi');
    expect(dialog.textContent).toContain('Bände 10–12');
    expect(dialog.textContent).not.toContain('Demon Slave');
    fireEvent.click(screen.getAllByRole('button', { name: 'Schließen' })[0]);

    fireEvent.click(screen.getAllByRole('button', { name: 'Ausblenden' })[0]);
    await waitFor(() => expect(document.getElementById('new-volumes-notice')).toBeNull());
    const seen = fetchMock.mock.calls.find(([url, init]) => url === '/api/new-volumes/notice/seen' && init.method === 'POST');
    expect(JSON.parse(seen[1].body)).toEqual({ run_id: 1765000000000 });
  });

  it('small on later days: one line per kind with the titles', async () => {
    body = { ...body, large: false, series: [SERIES[1]] };
    renderNotice();
    expect(await screen.findByText('1 Band ist erschienen und steht jetzt auf der Einkaufsliste: Demon Slave 20')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('nothing new, or switched off: nothing shown and no request when off', async () => {
    body = { ...body, series: [] };
    const { container } = renderNotice();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    fetchMock.mockClear();
    renderNotice({ enabled: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a postponement: one line with the earlier date, its own tab, and it is no new volume', async () => {
    body = { ...body, large: false, series: [
      { manga_id: 9, title: 'Sakamoto Days', cover_image: null, volumes: [
        { id: 90, volume_number: '21', status: 'Vorbestellt', release_date: '2027-02-10', moved_from: '2026-12-20', moved_only: true }
      ] },
      SERIES[1]
    ] };
    renderNotice();
    expect(await screen.findByText('1 Termin hat sich verschoben: Sakamoto Days 21')).toBeTruthy();
    expect(screen.getByText('1 Band ist erschienen und steht jetzt auf der Einkaufsliste: Demon Slave 20')).toBeTruthy();
    expect(document.getElementById('new-volumes-notice').textContent).not.toContain('angekündigt');
    fireEvent.click(screen.getByRole('button', { name: 'Neue Bände ansehen' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('tab', { name: 'Verschoben (1)' }));
    expect(dialog.textContent).toContain('Sakamoto Days');
    expect(dialog.textContent).toContain('Band 21 · vom 20.12.2026 auf den 10.02.2027');
    expect(dialog.textContent).not.toContain('Demon Slave');
  });

  it('a month alone is written out, and "auf den" only before a day', async () => {
    body = { ...body, large: false, series: [
      { manga_id: 9, title: 'Kingdom', cover_image: null, volumes: [
        { id: 91, volume_number: '17', status: 'Erscheint bald', release_date: '2027-03', moved_from: '2027-02', moved_only: true },
        { id: 92, volume_number: '18', status: 'Erscheint bald', release_date: '2027-04', moved_from: '2026-12-20', moved_only: true },
        { id: 93, volume_number: '19', status: 'Erscheint bald', release_date: '2027-05-12', moved_from: '2027-04', moved_only: true }
      ] }
    ] };
    renderNotice();
    fireEvent.click(await screen.findByRole('button', { name: 'Verschobene Termine ansehen' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('tab', { name: 'Verschoben (3)' }));
    expect(dialog.textContent).toContain('Band 17 · vom Februar 2027 auf März 2027');
    expect(dialog.textContent).toContain('Band 18 · vom 20.12.2026 auf April 2027');
    expect(dialog.textContent).toContain('Band 19 · vom April 2027 auf den 12.05.2027');
    expect(dialog.textContent).not.toContain('02.2027');
  });

  it('large with postponements only: the heading counts the dates', async () => {
    body = { ...body, large: true, series: [{ manga_id: 9, title: 'Sakamoto Days', cover_image: null, volumes: Array.from({ length: 6 }, (_, i) => (
      { id: 90 + i, volume_number: String(21 + i), status: 'Erscheint bald', release_date: '2027-02-10', moved_from: '2026-12-20', moved_only: true }
    )) }] };
    renderNotice();
    expect(await screen.findByRole('heading', { name: '6 Termine haben sich verschoben' })).toBeTruthy();
  });

  it('volume numbers become short runs', () => {
    expect(volumeRuns(['9', '10', '11', '13', '14', 'Extra'])).toBe('9–11, 13, 14, Extra');
  });
});
