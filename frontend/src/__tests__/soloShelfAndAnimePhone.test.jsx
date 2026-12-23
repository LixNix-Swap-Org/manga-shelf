// Boards of 2026-12-06 (Gemini audit BUG-06, BUG-08.2): lending on a shelf with one person (handshake button beside the
// pen, a "Verliehen" badge that opens the menu, people = recent names + visible accounts) and the phone layout of the
// anime tab (sorting in a box of its own, a short "Status" button over the native select).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SoloLendButton, soloLendKind } from '../components/detail/OwnerBadges';
import VolumeGridView from '../components/detail/VolumeGridView';
import VolumeListView from '../components/detail/VolumeListView';
import BulkActionBar from '../components/detail/BulkActionBar';
import AnimeCard from '../components/dashboard/AnimeCard';
import AnimeView from '../components/dashboard/AnimeView';
import useUserDirectory, { DIRECTORY_MAX_AGE_MS } from '../hooks/useUserDirectory';
import { clearDataCache } from '../utils/dataCache';
import { fakeResponse } from './fakeResponse';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearDataCache();
});

const me = { id: 1, username: 'max', role: 'editor' };
const free = { id: 11, owner_user_id: 1, owner: 'max', lent_to: null };
const lentToTom = { id: 12, owner_user_id: 1, owner: 'max', lent_to: 'Tom', lent_to_user_id: null };
const vol = (copies, over = {}) => ({
  id: 5, volume_number: '1', type: 'volume', status: 'Vorhanden', read_users: [],
  owners: copies.length ? [{ user_id: 1, username: 'max' }] : [], copies, ...over
});
// "Verleihen an" on a shelf with one person: the accounts GET /api/users/directory names (the user among them)
const directory = [{ id: 1, username: 'max' }, { id: 2, username: 'lena' }, { id: 7, username: 'nachbar' }];
const lendWith = (over = {}) => ({
  userId: 1, people: directory, recent: { last: { user_id: null, name: 'Tom' }, names: ['Tom', 'Mia'] }, reminderDays: 30, onLend: vi.fn(), ...over
});

describe('soloLendKind', () => {
  it('only on a shelf with one person and only for an own copy: icon while free, badge once lent', () => {
    const lend = lendWith();
    expect(soloLendKind(vol([free]), { multiUser: false, lend })).toBe('icon');
    expect(soloLendKind(vol([lentToTom]), { multiUser: false, lend })).toBe('badge');
    expect(soloLendKind(vol([free, lentToTom]), { multiUser: false, lend })).toBe('badge');
    // shared shelves keep the owner pill and its menu
    expect(soloLendKind(vol([free]), { multiUser: true, lend })).toBeNull();
    // read-only or offline (no lend), no own copy, a household copy
    expect(soloLendKind(vol([free]), { multiUser: false, lend: null })).toBeNull();
    expect(soloLendKind(vol([]), { multiUser: false, lend })).toBeNull();
    expect(soloLendKind(vol([{ id: 13, owner_user_id: null, lent_to: null }]), { multiUser: false, lend })).toBeNull();
  });
});

describe('SoloLendButton', () => {
  it('the handshake opens the lending menu without an owners part; people = recent names, then visible accounts', () => {
    const lend = lendWith();
    const v = vol([free]);
    render(<SoloLendButton vol={v} kind="icon" lend={lend} volumeLabel="Band 1" />);
    const button = screen.getByRole('button', { name: 'Band 1 verleihen' });
    expect(button.getAttribute('title')).toBe('Verleihen');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('dialog', { name: 'Verleihen' });
    expect(within(menu).queryByText('Besitzer')).toBeNull();
    const quick = within(menu).getByRole('button', { name: /An Tom verleihen/ });
    expect(quick.textContent).toContain('Erinnerung nach 30 Tagen');
    const list = menu.querySelector('[data-lend-menu]');
    expect([...list.querySelectorAll('button')].map((b) => b.textContent))
      .toEqual(['Tomzuletzt', 'Miaohne Konto', 'lena', 'nachbar', 'Andere Person …']);

    fireEvent.click(within(list).getByRole('button', { name: 'nachbar' }));
    expect(lend.onLend).toHaveBeenCalledWith(v, free, { user_id: 7 }, 'nachbar');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Verliehen" is a button: it names the borrower and takes the copy back; keeps compact single-line badge style', () => {
    const lend = lendWith();
    const v = vol([lentToTom]);
    render(<SoloLendButton vol={v} kind="badge" lend={lend} volumeLabel="Band 1" />);
    const badge = screen.getByRole('button', { name: 'Band 1: verliehen an Tom' });
    expect(badge.hasAttribute('data-lent')).toBe(true);
    expect(badge.getAttribute('title')).toBe('Ausgeliehen an: Tom');
    expect(badge.textContent).toBe('Verliehen');
    expect(badge.className).toContain('leading-none');
    expect(badge.className).toContain('whitespace-nowrap');
    fireEvent.click(badge);
    const menu = screen.getByRole('dialog', { name: 'Verleihen' });
    // no free copy: nothing to lend, only the way back
    expect(within(menu).queryByText('Verleihen an')).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: /Zurückbekommen von Tom/ }));
    expect(lend.onLend).toHaveBeenCalledWith(v, lentToTom, null, undefined);
  });

  it('renders nothing without lending data or an own copy', () => {
    const { container, rerender } = render(<SoloLendButton vol={vol([free])} kind="icon" lend={null} volumeLabel="Band 1" />);
    expect(container.innerHTML).toBe('');
    rerender(<SoloLendButton vol={vol([])} kind="icon" lend={lendWith()} volumeLabel="Band 1" />);
    expect(container.innerHTML).toBe('');
  });
});

describe('the volume views on a shelf with one person', () => {
  const manga = { id: 1, title: 'Punpun', publisher: 'Tokyopop', reader_stats: [{ user_id: 1, username: 'max' }] };
  const props = (items, over = {}) => ({
    canEdit: true, displayVolumeItems: items.map((v) => ({ isGap: false, volume: v })), handleDeleteVolume: vi.fn(),
    handleOpenEditVolume: vi.fn(), handleToggleVolume: vi.fn(), handleToggleVolumeRead: vi.fn(), manga, mpGapMap: new Map(),
    openVolumeGallery: vi.fn(), readers: manga.reader_stats, selectedReaderId: 1, setFillingGapNumber: vi.fn(), user: me,
    lendProps: lendWith(), ...over
  });
  const two = [vol([free]), vol([lentToTom], { id: 6, volume_number: '2' })];

  it('cards: the handshake sits before the pen, "Verliehen" opens the menu; no owner pill', () => {
    render(<VolumeGridView {...props(two)} />);
    const card1 = document.querySelector('[data-volume-id="5"]');
    const card2 = document.querySelector('[data-volume-id="6"]');
    const lendButton = within(card1).getByRole('button', { name: 'Band 1 verleihen' });
    const pen = within(card1).getByRole('button', { name: 'Band 1 bearbeiten' });
    expect(lendButton.compareDocumentPosition(pen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card2).queryByRole('button', { name: 'Band 2 verleihen' })).toBeNull();
    // no camera of its own beside the pen (both opened the same editor), so the title is not cut
    expect(within(card1).queryByRole('button', { name: 'Foto für Band 1 hochladen' })).toBeNull();
    expect(within(card2).queryByRole('button', { name: 'Foto für Band 2 hochladen' })).toBeNull();
    expect(within(card2).getByRole('button', { name: 'Band 2 bearbeiten' }).title).toBe('Band-Details & Fotos bearbeiten');
    const lentBadge = within(card2).getByRole('button', { name: 'Band 2: verliehen an Tom' });
    expect(lentBadge).toBeTruthy();
    expect(card2.firstElementChild.contains(lentBadge)).toBe(false);
    expect(document.querySelector('[data-owner-badges]')).toBeNull();
    fireEvent.click(lendButton);
    expect(screen.getByRole('dialog', { name: 'Verleihen' })).toBeTruthy();
  });

  it('list rows carry the same two triggers; actions column is sticky on small screens with keyboard-focusable scroll wrapper', () => {
    const { container } = render(<VolumeListView {...props(two)} />);
    const scrollWrapper = container.firstElementChild;
    expect(scrollWrapper.getAttribute('tabindex')).toBe('0');
    const actionHeader = screen.getByRole('columnheader', { name: 'Aktionen' });
    expect(actionHeader.className).toContain('sticky');
    expect(actionHeader.className).toContain('right-0');
    expect(actionHeader.className).toContain('bg-slate-900');
    expect(actionHeader.className).not.toContain('bg-slate-900/95');
    const rows = document.querySelectorAll('tbody tr');
    expect(within(rows[0]).getByRole('button', { name: 'Band 1 verleihen' })).toBeTruthy();
    const editBtn = within(rows[0]).getByRole('button', { name: 'Band 1 bearbeiten' });
    expect(editBtn.parentElement.className).toContain('[@media(pointer:coarse)]:gap-5');
    const actionCell = editBtn.closest('td');
    expect(actionCell.className).toContain('sticky');
    expect(actionCell.className).toContain('right-0');
    expect(actionCell.className).toContain('bg-slate-950');
    expect(actionCell.className).not.toContain('bg-slate-950/95');
    expect(within(rows[1]).getByRole('button', { name: 'Band 2: verliehen an Tom' })).toBeTruthy();
  });

  it('nothing changes for shared shelves, readers, or the selection mode', () => {
    const shared = { ...manga, reader_stats: [{ user_id: 1, username: 'max' }, { user_id: 2, username: 'lena' }] };
    const { unmount } = render(<VolumeGridView {...props(two, { manga: shared, readers: shared.reader_stats })} />);
    expect(screen.queryByRole('button', { name: 'Band 1 verleihen' })).toBeNull();
    expect(document.querySelectorAll('[data-owner-badges]').length).toBe(2);
    unmount();

    const { unmount: unmount2 } = render(<VolumeGridView {...props(two, { canEdit: false, lendProps: null })} />);
    expect(screen.queryByRole('button', { name: /verleihen|verliehen an/ })).toBeNull();
    // the plain badge stays for everyone
    expect(document.querySelector('span[data-lent]')).toBeTruthy();
    unmount2();

    render(<VolumeGridView {...props(two, { selectionMode: true, isSelected: () => false, onSelectVolume: vi.fn() })} />);
    expect(screen.queryByRole('button', { name: /verleihen|verliehen an/ })).toBeNull();
  });

  it('"Verleihen…" of the selection offers the same people', () => {
    render(
      <BulkActionBar
        count={1} visibleCount={2} onApply={vi.fn()} userId={1} user={me} people={manga.reader_stats}
        selectedVolumes={[vol([free])]} lendRecent={{ last: null, names: [] }} lendPeople={directory}
        onSelectAllVisible={vi.fn()} onClear={vi.fn()} onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Verleihen…' }));
    const form = document.querySelector('[data-bulk-lend]');
    expect(within(form).getByRole('button', { name: 'lena' })).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'nachbar' })).toBeTruthy();
    expect(within(form).queryByRole('button', { name: 'max' })).toBeNull();
  });
});

describe('useUserDirectory', () => {
  it('asks once per session, again only after DIRECTORY_MAX_AGE_MS; disabled asks nothing', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { users: directory }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useUserDirectory(me));
    await waitFor(() => expect(result.current).toEqual(directory));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/users/directory');
    unmount();

    const again = renderHook(() => useUserDirectory(me));
    expect(again.result.current).toEqual(directory);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    again.unmount();

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + DIRECTORY_MAX_AGE_MS + 1);
    const later = renderHook(() => useUserDirectory(me));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    later.unmount();

    const off = renderHook(() => useUserDirectory({ id: 2 }, { enabled: false }));
    expect(off.result.current).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a refused or failed request gives an empty list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(403, { error: 'nope' })));
    const { result } = renderHook(() => useUserDirectory(me));
    await waitFor(() => expect(result.current).toEqual([]));
  });
});

describe('the anime tab on phones', () => {
  const entry = { id: 1, title: 'Berserk', format: 'TV', season_year: 1997, episodes: 25, cover_image: null, manual: false, next_airing: null, my_progress: { status: 'Schaue', episodes_watched: 16 }, progress_users: [] };

  it('the sorting box shows its label; the buttons share the row below', () => {
    const base = { loaded: true, loading: false, error: null, fromCache: false, cacheAt: null, user: me, onAdd: vi.fn(), onOpen: vi.fn(), onPlusOne: vi.fn(), onStatusChange: vi.fn(), onRetry: vi.fn(), onRefresh: vi.fn(), onPasteLink: vi.fn() };
    render(<MemoryRouter><AnimeView {...base} list={[entry]} canEdit sources={null} /></MemoryRouter>);
    const box = document.querySelector('[data-anime-sort]');
    expect(box.className).toContain('max-sm:h-11');
    expect(within(box).getByText('Sortierung').className).not.toContain('sr-only');
    expect(within(box).getByLabelText('Sortierung').tagName).toBe('SELECT');
    // the buttons are no longer in the row of the select
    const add = document.getElementById('btn-add-anime');
    expect(box.contains(add)).toBe(false);
    expect(add.className).toContain('max-sm:flex-1');
    expect(add.parentElement).toBe(document.getElementById('btn-anime-refresh').parentElement);
  });

  it('the card keeps the native status select (labelled) and adds the visible "Status" face for phones and tablets', () => {
    const onStatusChange = vi.fn();
    render(<MemoryRouter><AnimeCard anime={entry} canEdit onOpen={vi.fn()} onPlusOne={vi.fn()} onStatusChange={onStatusChange} userId={1} /></MemoryRouter>);
    const select = screen.getByLabelText('Status für Berserk');
    expect(select.className).toContain('max-xl:opacity-0');
    expect(select.className).toContain('max-xl:absolute');
    const face = document.querySelector('[data-status-button]');
    expect(face.getAttribute('aria-hidden')).toBe('true');
    expect(face.textContent).toBe('Status');
    expect(face.className).toContain('xl:hidden');
    fireEvent.change(select, { target: { value: 'Pausiert' } });
    expect(onStatusChange).toHaveBeenCalledWith(entry, 'Pausiert');
  });
});
