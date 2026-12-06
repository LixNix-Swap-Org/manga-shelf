// The start page banner for shelf invitations (migration 63): one in full, several as one line to the shelves dialog.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ShelfInvitesBanner from '../components/dashboard/ShelfInvitesBanner';
import { inviteRoleText, SHELF_INVITES_EVENT } from '../utils/shelfInvites';
import { fakeResponse } from './fakeResponse';
import { recordToasts } from './toastLog';

const INVITE = { id: 4, shelf_id: 9, shelf_name: 'Familie', color: '#38bdf8', role: 'viewer', invited_by: 'ed', series_count: 42 };

let toasts;
let invites;
let fetchMock;

beforeEach(() => {
  toasts = recordToasts();
  invites = [INVITE];
  fetchMock = vi.fn(async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${url}`;
    if (key === 'GET /api/shelves/invites') return fakeResponse(200, { invites: [...invites] });
    if (key === 'POST /api/shelves/invites/4/accept') {
      invites = [];
      return fakeResponse(200, { success: true, shelf: { id: 9 } });
    }
    if (key === 'DELETE /api/shelves/invites/4') {
      invites = [];
      return fakeResponse(200, { success: true });
    }
    throw new Error(`unexpected request ${key}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  toasts.stop();
  vi.unstubAllGlobals();
});

describe('ShelfInvitesBanner', () => {
  it('shows one invitation with what the role means; "Annehmen" joins and reports the change', async () => {
    const onChanged = vi.fn();
    const seen = vi.fn();
    window.addEventListener(SHELF_INVITES_EVENT, seen);
    render(<ShelfInvitesBanner onOpenShelves={vi.fn()} onChanged={onChanged} />);
    expect(await screen.findByRole('heading', { name: 'ed lädt dich in das Regal „Familie“ ein' })).toBeTruthy();
    expect(screen.getByText('Als Leser: du siehst die 42 Reihen dieses Regals. Die Mitglieder sehen dann deinen Lesestand bei diesen Reihen.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Annehmen' }));
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(toasts.messages('success')).toEqual(['Du bist jetzt im Regal „Familie“.']);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(seen).toHaveBeenCalled();
    window.removeEventListener(SHELF_INVITES_EVENT, seen);
  });

  it('"Ablehnen" drops it without joining', async () => {
    const onChanged = vi.fn();
    render(<ShelfInvitesBanner onOpenShelves={vi.fn()} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ablehnen' }));
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(fetchMock.mock.calls.some(([url, init]) => url === '/api/shelves/invites/4' && init?.method === 'DELETE')).toBe(true);
    expect(onChanged).not.toHaveBeenCalled();
    expect(toasts.messages('info')).toEqual(['Einladung abgelehnt']);
  });

  it('several invitations are one line that opens the shelves dialog; offline nothing is asked', async () => {
    invites = [INVITE, { ...INVITE, id: 5, shelf_id: 10, shelf_name: 'Büro' }];
    const onOpenShelves = vi.fn();
    const { unmount } = render(<ShelfInvitesBanner onOpenShelves={onOpenShelves} />);
    expect(await screen.findByRole('heading', { name: '2 Einladungen zu Regalen' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Regal-Einladungen ansehen' }));
    expect(onOpenShelves).toHaveBeenCalledTimes(1);
    unmount();

    fetchMock.mockClear();
    render(<ShelfInvitesBanner enabled={false} onOpenShelves={vi.fn()} />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an empty shelf is described without "0 Reihen"', () => {
    expect(inviteRoleText({ role: 'editor', series_count: 0 })).toBe('Als Bearbeiter: du kannst Reihen in dieses noch leere Regal legen. Die Mitglieder sehen dann deinen Lesestand bei seinen Reihen.');
    expect(inviteRoleText({ role: 'viewer', series_count: 1 })).toBe('Als Leser: du siehst die Reihe dieses Regals. Die Mitglieder sehen dann deinen Lesestand bei dieser Reihe.');
  });
});
