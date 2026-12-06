// The admin cards on the start page (backup problems, a new version; GET /api/system/notices) and the anime tab's notice
// of new seasons (GET /api/anime/new-seasons), and the push choice that only admins see.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminNotices from '../components/dashboard/AdminNotices';
import NewSeasonsNotice from '../components/dashboard/NewSeasonsNotice';
import { OPEN_SYSTEM_EVENT } from '../utils/adminNotices';
import { fakeResponse } from './fakeResponse';

let notices;
let seasons;
let fetchMock;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  notices = {
    backup: [
      { kind: 'daily_missing', at: '2026-12-01T03:00:00.000Z' },
      { kind: 'copy_failed', at: '2026-12-05T03:00:00.000Z', error: 'Der Ordner ist nicht erreichbar', error_msg: null },
      { kind: 'disk_low', free_bytes: 900 * 1024 * 1024, needed_bytes: 2 * 600 * 1024 * 1024 }
    ],
    update: { latest: '9.9.0', url: null }
  };
  seasons = {
    run_id: 1765000000000,
    seasons: [
      { anilist_id: 5001, mal_id: null, title: 'Frieren Season 2', base_id: 3, base_title: 'Frieren', status: 'NOT_YET_RELEASED', season_year: 2027, cover_url: null },
      { anilist_id: 5002, mal_id: null, title: null, base_id: 4, base_title: 'Dandadan', status: 'RELEASING', season_year: null, cover_url: null }
    ]
  };
  fetchMock = vi.fn(async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${url}`;
    if (key === 'GET /api/system/notices') return fakeResponse(200, notices);
    if (key === 'GET /api/anime/new-seasons') return fakeResponse(200, seasons);
    if (key === 'POST /api/anime/new-seasons/seen') return fakeResponse(200, { success: true });
    throw new Error(`unexpected request ${key}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('AdminNotices', () => {
  it('names each backup problem, opens the backups, "Später" hides it until another problem comes', async () => {
    const onOpenBackups = vi.fn();
    const view = render(<AdminNotices onOpenBackups={onOpenBackups} />);
    const card = await screen.findByTestId('admin-backup-notice');
    expect(card.textContent).toContain('Problem mit den Backups');
    expect(card.textContent).toContain('Das letzte geprüfte tägliche Backup ist vom');
    expect(card.textContent).toContain('Die Kopie an den zweiten Ort ist fehlgeschlagen: Der Ordner ist nicht erreichbar');
    expect(card.textContent).toContain('noch 900 MB frei, empfohlen sind mindestens 1,2 GB (ein Backup braucht etwa 600 MB)');
    fireEvent.click(screen.getByRole('button', { name: 'Backups öffnen' }));
    expect(onOpenBackups).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Später' }));
    expect(screen.queryByTestId('admin-backup-notice')).toBeNull();
    view.unmount();

    // the same problems stay hidden in this session; a new one shows the card again
    const again = render(<AdminNotices onOpenBackups={onOpenBackups} />);
    await screen.findByTestId('admin-update-notice');
    expect(screen.queryByTestId('admin-backup-notice')).toBeNull();
    again.unmount();
    notices.backup = [...notices.backup, { kind: 'daily_failed', at: null }];
    render(<AdminNotices onOpenBackups={onOpenBackups} />);
    expect((await screen.findByTestId('admin-backup-notice')).textContent).toContain('Das letzte tägliche Backup hat den Wiederherstellungstest nicht bestanden.');
  });

  it('a new version: "Ansehen" opens the system dialog, X hides it for that version only', async () => {
    notices.backup = [];
    const opened = vi.fn();
    window.addEventListener(OPEN_SYSTEM_EVENT, opened);
    const view = render(<AdminNotices />);
    const card = await screen.findByTestId('admin-update-notice');
    expect(card.textContent).toContain('Neue Version verfügbar: 9.9.0');
    fireEvent.click(screen.getByRole('button', { name: 'Update ansehen' }));
    expect(opened).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_SYSTEM_EVENT, opened);
    fireEvent.click(screen.getByRole('button', { name: 'Hinweis für diese Version ausblenden' }));
    expect(screen.queryByTestId('admin-update-notice')).toBeNull();
    view.unmount();
    notices.update = { latest: '9.10.0', url: null };
    render(<AdminNotices />);
    expect((await screen.findByTestId('admin-update-notice')).textContent).toContain('9.10.0');
  });

  it('asks nothing when switched off', () => {
    render(<AdminNotices enabled={false} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('NewSeasonsNotice', () => {
  it('lists the seasons, adds one to the list (including title_de), and closing marks it seen', async () => {
    seasons = {
      ...seasons,
      seasons: [
        { ...seasons.seasons[0], title_de: 'Frieren Staffel 2' },
        seasons.seasons[1]
      ]
    };
    const onAdd = vi.fn(async () => ({ id: 42 }));
    const onOpenId = vi.fn();
    render(<NewSeasonsNotice canEdit onAdd={onAdd} onOpenId={onOpenId} />);
    const card = await screen.findByTestId('new-seasons-notice');
    expect(card.textContent).toContain('2 neue Staffeln zu Anime, die du schaust oder gesehen hast');
    expect(card.textContent).toContain('Frieren Staffel 2');
    expect(card.textContent).toContain('Fortsetzung von Frieren · Angekündigt · 2027');
    expect(card.textContent).toContain('Neue Staffel von Dandadan');
    fireEvent.click(screen.getByRole('button', { name: 'Frieren Staffel 2 zur Liste hinzufügen' }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith({ anilist_id: 5001, mal_id: undefined, title_de: 'Frieren Staffel 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'In deiner Liste' }));
    expect(onOpenId).toHaveBeenCalledWith(42);
    fireEvent.click(screen.getByRole('button', { name: 'Hinweis schließen' }));
    await waitFor(() => expect(screen.queryByTestId('new-seasons-notice')).toBeNull());
    const seen = fetchMock.mock.calls.find(([url, init]) => url === '/api/anime/new-seasons/seen' && init.method === 'POST');
    expect(JSON.parse(seen[1].body)).toEqual({ run_id: 1765000000000 });
  });

  it('readers see the seasons without "Zur Liste"; nothing without seasons', async () => {
    const view = render(<NewSeasonsNotice canEdit={false} onAdd={vi.fn()} />);
    await screen.findByTestId('new-seasons-notice');
    expect(screen.queryByRole('button', { name: /zur Liste hinzufügen/ })).toBeNull();
    view.unmount();
    seasons = { run_id: 0, seasons: [] };
    render(<NewSeasonsNotice canEdit onAdd={vi.fn()} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('new-seasons-notice')).toBeNull();
  });
});
