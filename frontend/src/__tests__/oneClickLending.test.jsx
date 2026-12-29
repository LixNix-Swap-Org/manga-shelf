// 1-click lending: "An <last person> verleihen" at the top of the owner menu, the people list in the order of the last
// lendings, "Verleihen" in the selection bar, and the 30 s undo of a lending.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act, within, waitFor } from '@testing-library/react';
import OwnerBadges, { lendEntries } from '../components/detail/OwnerBadges';
import BulkActionBar from '../components/detail/BulkActionBar';
import useVolumeActions, { LEND_UNDO_MS } from '../hooks/useVolumeActions';
import useLendRecent, { lendRecentSummary } from '../hooks/useLendRecent';
import { clearDataCache } from '../utils/dataCache';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearDataCache();
});

const people = [
  { user_id: 1, username: 'max', role: 'admin' },
  { user_id: 2, username: 'lena', role: 'editor' },
  { user_id: 3, username: 'lukas', role: 'editor' }
];
const mine = { id: 11, owner_user_id: 1, owner: 'max', lent_to: null };
const lenas = { id: 12, owner_user_id: 2, owner: 'lena', lent_to: null };
const vol = (copies, id = 5) => ({
  id,
  volume_number: String(id),
  owners: [...new Map(copies.map((c) => [c.owner_user_id, { user_id: c.owner_user_id, username: c.owner }])).values()],
  copies
});

describe('lendRecentSummary and lendEntries', () => {
  it('the newest person is the last one; up to three names without an account', () => {
    const items = [
      { user_id: null, name: 'Tom' }, { user_id: 2, name: 'lena' }, { user_id: null, name: 'Mia' },
      { user_id: null, name: 'Jan' }, { user_id: null, name: 'Ole' }
    ];
    expect(lendRecentSummary(items)).toEqual({ last: { user_id: null, name: 'Tom' }, names: ['Tom', 'Mia', 'Jan'] });
    expect(lendRecentSummary([])).toEqual({ last: null, names: [] });
    expect(lendRecentSummary(null)).toEqual({ last: null, names: [] });
  });

  it('orders the last person first, then names without an account, then the others; never the user', () => {
    const { entries, quick } = lendEntries({ userId: 1, people, recent: { last: { user_id: 3, name: 'lukas' }, names: ['Tom'] } });
    expect(entries.map((e) => [e.name, e.tag])).toEqual([['lukas', 'last'], ['Tom', 'noAccount'], ['lena', null]]);
    expect(quick).toEqual({ key: 'u3', name: 'lukas', lent: { user_id: 3 }, tag: 'last' });

    const named = lendEntries({ userId: 1, people, recent: { last: { user_id: null, name: 'Tom' }, names: ['Tom', 'Mia'] } });
    expect(named.entries.map((e) => [e.name, e.tag])).toEqual([['Tom', 'last'], ['Mia', 'noAccount'], ['lena', null], ['lukas', null]]);
    expect(named.quick.lent).toEqual({ name: 'Tom' });

    // an account outside the shelf keeps the name the server sent; the user never lends to themself
    expect(lendEntries({ userId: 1, people, recent: { last: { user_id: 9, name: 'nachbar' }, names: [] } }).quick.name).toBe('nachbar');
    expect(lendEntries({ userId: 1, people, recent: { last: { user_id: 1, name: 'max' }, names: [] } }).quick).toBeNull();
    expect(lendEntries({ userId: 1, people }).quick).toBeNull();
  });
});

describe('the owner menu', () => {
  const recent = { last: { user_id: 2, name: 'lena' }, names: ['Tom'] };

  it('puts "An lena verleihen" first; one tap lends the own free copy and closes the menu', () => {
    const onLend = vi.fn();
    const v = vol([mine, lenas]);
    render(<OwnerBadges vol={v} multiUser people={people} onToggleOwner={vi.fn()} lend={{ userId: 1, people, onLend, recent, reminderDays: 30 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Besitzer' }));
    const menu = screen.getByRole('dialog', { name: 'Besitzer' });
    const quick = within(menu).getByRole('button', { name: /An lena verleihen/ });
    expect(quick.textContent).toContain('ab heute · Erinnerung nach 30 Tagen');
    // above the owners list, and the first thing focused
    expect(menu.querySelectorAll('button')[0]).toBe(quick);
    expect(quick.hasAttribute('data-autofocus')).toBe(true);
    const list = menu.querySelector('[data-lend-menu]');
    expect([...list.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['lenazuletzt', 'Tomohne Konto', 'lukas', 'Andere Person …']);

    fireEvent.click(quick);
    expect(onLend).toHaveBeenCalledWith(v, mine, { user_id: 2 }, 'lena');
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Besitzer' }));
    fireEvent.click(screen.getByRole('button', { name: /^Tomohne Konto$/ }));
    expect(onLend).toHaveBeenLastCalledWith(v, mine, { name: 'Tom' }, 'Tom');
  });

  it('no button without a free own copy or without a last person; 90 days when the period is unknown', () => {
    const lent = { ...mine, lent_to: 'Oma' };
    const { unmount } = render(<OwnerBadges vol={vol([lent, lenas])} multiUser lend={{ userId: 1, people, onLend: vi.fn(), recent }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Besitzer und Verleihen' }));
    expect(screen.queryByRole('button', { name: /An lena verleihen/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Zurückbekommen von Oma' })).toBeTruthy();
    unmount();

    const second = render(<OwnerBadges vol={vol([mine, lenas])} multiUser lend={{ userId: 1, people, onLend: vi.fn() }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Besitzer und Verleihen' }));
    expect(screen.queryByRole('button', { name: /verleihen$/ })).toBeNull();
    second.unmount();

    render(<OwnerBadges vol={vol([mine, lenas])} multiUser lend={{ userId: 1, people, onLend: vi.fn(), recent }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Besitzer und Verleihen' }));
    expect(screen.getByRole('button', { name: /An lena verleihen/ }).textContent).toContain('Erinnerung nach 90 Tagen');
  });
});

describe('"Verleihen" in the selection bar', () => {
  const props = (over = {}) => ({
    count: 3, visibleCount: 5, allVisibleSelected: false, onSelectAllVisible: vi.fn(), onClear: vi.fn(), onClose: vi.fn(),
    onApply: vi.fn(async () => true), userId: 1, readerId: 1, people, user: { id: 1, role: 'editor' }, ...over
  });
  const selected = [vol([mine], 1), vol([{ ...mine, id: 21 }], 2), vol([lenas], 4)];

  it('picks the last person, says what is skipped and lends the rest in one change', async () => {
    const refresh = vi.fn();
    const p = props({ selectedVolumes: selected, lendRecent: { last: { user_id: 2, name: 'lena' }, names: ['Tom'], refresh } });
    render(<BulkActionBar {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Verleihen' }));
    const form = document.querySelector('[data-bulk-lend]');
    expect(within(form).getByRole('button', { name: /lena/, pressed: true })).toBeTruthy();
    expect(form.querySelector('[data-bulk-lend-skipped]').textContent).toBe('1 Band gehört dir nicht oder ist schon verliehen und wird übersprungen.');
    await act(async () => { fireEvent.click(within(form).getByRole('button', { name: '2 Bände an lena verleihen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith({ lend: { user_id: 2 } }, 'an lena verliehen');
    expect(refresh).toHaveBeenCalled();
    expect(document.querySelector('[data-bulk-lend]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Verleihen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Andere …' }));
    const submit = within(document.querySelector('[data-bulk-lend]')).getByRole('button', { name: 'Verleihen' });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Oma Helga ' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '2 Bände an Oma Helga verleihen' })); });
    expect(p.onApply).toHaveBeenLastCalledWith({ lend: { name: 'Oma Helga' } }, 'an Oma Helga verliehen');
  });

  it('nothing to lend: the button stays off; without the lending data there is no "Verleihen"', () => {
    const { unmount } = render(<BulkActionBar {...props({ count: 1, selectedVolumes: [vol([lenas], 4)], lendRecent: { last: null, names: [], refresh: vi.fn() } })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Verleihen' }));
    expect(screen.getByText('Keiner der ausgewählten Bände hat ein freies Exemplar von dir.')).toBeTruthy();
    expect(within(document.querySelector('[data-bulk-lend]')).getByRole('button', { name: 'Verleihen' }).disabled).toBe(true);
    unmount();
    render(<BulkActionBar {...props({ selectedVolumes: selected })} />);
    expect(screen.queryByRole('button', { name: 'Verleihen' })).toBeNull();
  });
});

describe('bulk lending toast and the last person from the server', () => {
  let toasts;
  beforeEach(() => { toasts = recordToasts(); });
  afterEach(() => { toasts.stop(); });

  it('names the lent and the skipped volumes and offers a 30 s undo', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(fakeResponse(200, { success: true, updated: 2, ids: [1, 2], not_found: [], lend_skipped: [4], undo_token: 'tok' }))
      .mockResolvedValueOnce(fakeResponse(200, { success: true, restored: [1], conflicts: [], not_found: [2] }));
    vi.stubGlobal('fetch', fetchMock);
    const fetchManga = vi.fn(async () => {});
    const hook = renderHook(() => useVolumeActions({ id: '7', user: { id: 1, role: 'editor' }, canEdit: true, selectedReaderId: 1, fetchManga, volumes: [] }));
    await act(async () => { await hook.result.current.handleBulkEdit([1, 2, 4], { lend: { user_id: 2 } }, 'an lena verliehen'); });
    const toast = toasts.last();
    expect(toast.message).toBe('2 Bände an lena verliehen (1 Band übersprungen)');
    expect(toast.duration).toBe(LEND_UNDO_MS);
    expect(LEND_UNDO_MS).toBe(30000);
    await act(async () => { await toast.action.onClick(); });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ revert: 'tok' });
    expect(toasts.last().message).toBe('1 Band wurde inzwischen geändert und bleibt, wie er ist.');
  });

  it('nothing lent: a hint, no undo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fakeResponse(200, { success: true, updated: 0, ids: [], not_found: [], lend_skipped: [4] })));
    const hook = renderHook(() => useVolumeActions({ id: '7', user: { id: 1, role: 'editor' }, canEdit: true, selectedReaderId: 1, fetchManga: vi.fn(async () => {}), volumes: [] }));
    await act(async () => { await hook.result.current.handleBulkEdit([4], { lend: { name: 'Tom' } }, 'an Tom verliehen'); });
    expect(toasts.last().message).toBe('Nichts verliehen: Keiner der Bände hat ein freies Exemplar von dir');
    expect(toasts.last().action).toBeNull();
  });

  it('useLendRecent asks once per session and again after refresh()', async () => {
    const fetchMock = vi.fn(async () => fakeResponse(200, { items: [{ user_id: 2, name: 'lena' }, { user_id: null, name: 'Tom' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const user = { id: 1 };
    const first = renderHook(() => useLendRecent(user));
    await waitFor(() => expect(first.result.current.last).toEqual({ user_id: 2, name: 'lena' }));
    expect(first.result.current.names).toEqual(['Tom']);
    const second = renderHook(() => useLendRecent(user));
    expect(second.result.current.last).toEqual({ user_id: 2, name: 'lena' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { await second.result.current.refresh(); });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // disabled (offline, read-only): no request
    clearDataCache();
    renderHook(() => useLendRecent({ id: 5 }, { enabled: false }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
